import { type ClientSession, type Collection, type Db, MongoClient } from "mongodb";

export type ServiceDoc = {
  _id: number;
  code: string;
  name: string;
  createdAt: Date;
};

export type ProviderDoc = {
  _id: number;
  name: string;
  email: string;
  serviceIds: number[];
  isActive: boolean;
  subscriptionStatus: "inactive" | "active";
  monthlyQuota: number;
  usedQuota: number;
  quotaResetAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

export type DistributionRuleDoc = {
  _id: number;
  serviceId: number;
  mandatoryProviderIds: number[];
  poolProviderIds: number[];
  poolPickCount: number;
  rotationCursor: number;
  updatedAt: Date;
};

export type LeadDoc = {
  _id: number;
  customerName: string;
  mobileNumber: string;
  city: string;
  serviceId: number;
  serviceCode: string;
  serviceName: string;
  description: string;
  allocationStatus: "assigned" | "pending_allocation";
  pendingReason: string | null;
  allocatedAt: Date | null;
  createdAt: Date;
};

export type LeadAssignmentDoc = {
  _id: number;
  leadId: number;
  providerId: number;
  assignedAt: Date;
};

export type NotificationDoc = {
  _id: number;
  leadAssignmentId: number;
  leadId: number;
  providerId: number;
  recipient: string;
  status: "pending" | "sent" | "failed";
  attemptCount: number;
  lastError: string | null;
  sentAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type PaymentDoc = {
  _id: number;
  providerId: number;
  orderId: string;
  amount: number;
  currency: string;
  status: "pending" | "succeeded" | "failed";
  quotaResetApplied: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type ProcessedWebhookEventDoc = {
  _id: string;
  orderId: string;
  eventType: string;
  processedAt: Date;
};

export type PaymentEventDoc = {
  _id: number;
  eventId: string | null;
  orderId: string | null;
  paymentId: number | null;
  eventType: string;
  signatureValid: boolean;
  processingStatus: string;
  message: string | null;
  payload: Record<string, unknown>;
  receivedAt: Date;
};

export type CounterDoc = {
  _id: string;
  seq: number;
};

export type AppStateDoc = {
  _id: number;
  eventVersion: number;
  updatedAt: Date;
};

declare global {
  var __prowiderMongoClientPromise: Promise<MongoClient> | undefined;
}

export async function getMongoClient(): Promise<MongoClient> {
  if (!globalThis.__prowiderMongoClientPromise) {
    const uri = process.env.MONGODB_URI;
    if (!uri) {
      throw new Error("MONGODB_URI is not configured");
    }

    const maxPoolSize = Number(process.env.MONGODB_MAX_POOL_SIZE ?? 20);
    const client = new MongoClient(uri, {
      maxPoolSize: Number.isFinite(maxPoolSize) && maxPoolSize > 0 ? maxPoolSize : 20,
      serverSelectionTimeoutMS: 10_000,
    });
    globalThis.__prowiderMongoClientPromise = client.connect().catch((error) => {
      globalThis.__prowiderMongoClientPromise = undefined;
      throw error;
    });
  }

  return globalThis.__prowiderMongoClientPromise;
}

export async function getDb(): Promise<Db> {
  const client = await getMongoClient();
  return client.db(process.env.MONGODB_DB_NAME || "prowider");
}

export async function getCollections() {
  const db = await getDb();
  return {
    db,
    services: db.collection<ServiceDoc>("services") as Collection<ServiceDoc>,
    providers: db.collection<ProviderDoc>("providers") as Collection<ProviderDoc>,
    rules: db.collection<DistributionRuleDoc>("distribution_rules") as Collection<DistributionRuleDoc>,
    leads: db.collection<LeadDoc>("leads") as Collection<LeadDoc>,
    assignments: db.collection<LeadAssignmentDoc>("lead_assignments") as Collection<LeadAssignmentDoc>,
    notifications: db.collection<NotificationDoc>("notifications") as Collection<NotificationDoc>,
    payments: db.collection<PaymentDoc>("payments") as Collection<PaymentDoc>,
    processedEvents: db.collection<ProcessedWebhookEventDoc>(
      "processed_webhook_events"
    ) as Collection<ProcessedWebhookEventDoc>,
    paymentEvents: db.collection<PaymentEventDoc>("payment_events") as Collection<PaymentEventDoc>,
    counters: db.collection<CounterDoc>("counters") as Collection<CounterDoc>,
    appState: db.collection<AppStateDoc>("app_state") as Collection<AppStateDoc>,
  };
}

export async function getNextIds(name: string, count = 1): Promise<number[]> {
  const { counters } = await getCollections();
  const doc = await counters.findOneAndUpdate(
    { _id: name },
    { $inc: { seq: count } },
    { upsert: true, returnDocument: "after" }
  );
  if (!doc) {
    throw new Error(`Failed to allocate ID sequence for ${name}`);
  }
  const start = doc.seq - count + 1;
  return Array.from({ length: count }, (_, idx) => start + idx);
}

export async function getNextId(name: string): Promise<number> {
  const [id] = await getNextIds(name, 1);
  return id;
}

export async function withTransaction<T>(
  fn: (session: ClientSession) => Promise<T>
): Promise<T> {
  const client = await getMongoClient();
  const session = client.startSession();
  let output!: T;

  try {
    await session.withTransaction(
      async () => {
        output = await fn(session);
      },
      {
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
      }
    );
    return output;
  } finally {
    await session.endSession();
  }
}

export function isDuplicateKeyError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const err = error as { code?: unknown; errorResponse?: { code?: unknown } };
  return err.code === 11000 || err.errorResponse?.code === 11000;
}
