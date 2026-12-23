import type { ClientSession } from "mongodb";
import {
  getCollections,
  getNextId,
  getNextIds,
  isDuplicateKeyError,
  withTransaction,
} from "./db";
import { bumpEventVersion, emitDashboardUpdate } from "./events";
import { dispatchLeadNotifications } from "./notifications";
import {
  selectProvidersForRule,
  type DistributionRule,
  type RuleCandidate,
  type SelectionResult,
} from "./selection";

export { selectProvidersForRule, type DistributionRule, type RuleCandidate, type SelectionResult };

type AllocationOutcome =
  | { status: "assigned"; reason: null; providers: Array<{ id: number; name: string }> }
  | { status: "pending_allocation"; reason: string; providers: [] };

async function allocateLeadInSession(
  session: ClientSession,
  leadId: number,
  serviceId: number,
  assignmentIds: number[],
  notificationIds: number[]
): Promise<AllocationOutcome> {
  const { rules, providers, leads, assignments, notifications } = await getCollections();
  const now = new Date();

  // touch rule doc to serialize rotationCursor updates
  const ruleDoc = await rules.findOneAndUpdate(
    { _id: serviceId },
    { $set: { updatedAt: now } },
    { session, returnDocument: "after" }
  );

  if (!ruleDoc) {
    const reason = "No distribution rule configured for this service.";
    await leads.updateOne(
      { _id: leadId },
      { $set: { allocationStatus: "pending_allocation", pendingReason: reason } },
      { session }
    );
    return { status: "pending_allocation", reason, providers: [] };
  }

  const candidateIds = Array.from(
    new Set([...ruleDoc.mandatoryProviderIds, ...ruleDoc.poolProviderIds])
  ).sort((a, b) => a - b);

  const providerDocs = await providers
    .find({ _id: { $in: candidateIds } }, { session })
    .sort({ _id: 1 })
    .toArray();

  const providerMap = new Map<number, RuleCandidate>();
  for (const doc of providerDocs) {
    providerMap.set(doc._id, {
      id: doc._id,
      name: doc.name,
      email: doc.email,
      isActive: doc.isActive,
      monthlyQuota: doc.monthlyQuota,
      usedQuota: doc.usedQuota,
    });
  }

  const selection = selectProvidersForRule(
    {
      mandatoryProviderIds: ruleDoc.mandatoryProviderIds,
      poolProviderIds: ruleDoc.poolProviderIds,
      poolPickCount: ruleDoc.poolPickCount,
      rotationCursor: ruleDoc.rotationCursor,
    },
    providerMap
  );

  if (!selection.ok) {
    await leads.updateOne(
      { _id: leadId },
      { $set: { allocationStatus: "pending_allocation", pendingReason: selection.reason } },
      { session }
    );
    return { status: "pending_allocation", reason: selection.reason, providers: [] };
  }

  const orderedIds = [...selection.providerIds].sort((a, b) => a - b);
  for (const providerId of orderedIds) {
    const updated = await providers.updateOne(
      {
        _id: providerId,
        isActive: true,
        $expr: { $lt: ["$usedQuota", "$monthlyQuota"] },
      },
      { $inc: { usedQuota: 1 }, $set: { updatedAt: now } },
      { session }
    );
    if (updated.modifiedCount !== 1) {
      throw new Error(`Failed atomic quota update for provider #${providerId}`);
    }
  }

  await rules.updateOne(
    { _id: serviceId },
    { $set: { rotationCursor: selection.nextCursor, updatedAt: now } },
    { session }
  );

  const assignedProviders: Array<{ id: number; name: string }> = [];
  for (let i = 0; i < selection.providerIds.length; i += 1) {
    const providerId = selection.providerIds[i];
    const provider = providerMap.get(providerId)!;
    const assignmentId = assignmentIds[i];
    const notificationId = notificationIds[i];

    await assignments.insertOne(
      {
        _id: assignmentId,
        leadId,
        providerId,
        assignedAt: now,
      },
      { session }
    );

    await notifications.insertOne(
      {
        _id: notificationId,
        leadAssignmentId: assignmentId,
        leadId,
        providerId,
        recipient: provider.email,
        status: "pending",
        attemptCount: 0,
        lastError: null,
        sentAt: null,
        createdAt: now,
        updatedAt: now,
      },
      { session }
    );

    assignedProviders.push({ id: provider.id, name: provider.name });
  }

  await leads.updateOne(
    { _id: leadId },
    {
      $set: {
        allocationStatus: "assigned",
        pendingReason: null,
        allocatedAt: now,
      },
    },
    { session }
  );

  return { status: "assigned", reason: null, providers: assignedProviders };
}

export type CreateLeadInput = {
  customerName: string;
  mobileNumber: string;
  city: string;
  serviceCode: "service_1" | "service_2" | "service_3";
  description: string;
};

export type CreateLeadResult =
  | { kind: "duplicate"; message: string }
  | { kind: "invalid_service"; message: string }
  | {
      kind: "created";
      leadId: number;
      serviceName: string;
      allocationStatus: "assigned" | "pending_allocation";
      pendingReason: string | null;
      assignedProviders: Array<{ id: number; name: string }>;
      notifications: { sent: number; failed: number };
    };

export async function createAndDistributeLead(
  input: CreateLeadInput,
  options?: { simulateEmailFailure?: boolean }
): Promise<CreateLeadResult> {
  const { services, leads } = await getCollections();
  const service = await services.findOne({ code: input.serviceCode });

  if (!service) {
    return { kind: "invalid_service", message: "Selected service does not exist." };
  }

  // grab ids before transaction to avoid counter conflicts
  const [leadId, assignmentIds, notificationIds] = await Promise.all([
    getNextId("leads"),
    getNextIds("lead_assignments", 3),
    getNextIds("notifications", 3),
  ]);

  let allocation: AllocationOutcome;
  try {
    allocation = await withTransaction(async (session) => {
      await leads.insertOne(
        {
          _id: leadId,
          customerName: input.customerName,
          mobileNumber: input.mobileNumber,
          city: input.city,
          serviceId: service._id,
          serviceCode: service.code,
          serviceName: service.name,
          description: input.description,
          allocationStatus: "pending_allocation",
          pendingReason: null,
          allocatedAt: null,
          createdAt: new Date(),
        },
        { session }
      );

      return allocateLeadInSession(
        session,
        leadId,
        service._id,
        assignmentIds,
        notificationIds
      );
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return {
        kind: "duplicate",
        message: `An enquiry from ${input.mobileNumber} for ${service.name} already exists.`,
      };
    }
    throw error;
  }

  let notifications = { sent: 0, failed: 0 };
  if (allocation.status === "assigned") {
    const dispatch = await dispatchLeadNotifications(leadId, {
      simulateFailure: options?.simulateEmailFailure,
    });
    notifications = { sent: dispatch.sent, failed: dispatch.failed };
    const version = await bumpEventVersion();
    emitDashboardUpdate("lead_created", version);
  } else {
    const version = await bumpEventVersion();
    emitDashboardUpdate("lead_pending", version);
  }

  return {
    kind: "created",
    leadId,
    serviceName: service.name,
    allocationStatus: allocation.status,
    pendingReason: allocation.reason,
    assignedProviders: allocation.providers,
    notifications,
  };
}

export async function retryPendingAllocations(): Promise<{
  total: number;
  assigned: number;
  stillPending: number;
  details: Array<{ leadId: number; status: string; reason: string | null }>;
}> {
  const { leads } = await getCollections();
  const pendingDocs = await leads
    .find({ allocationStatus: "pending_allocation" }, { projection: { _id: 1, serviceId: 1 } })
    .sort({ _id: 1 })
    .toArray();

  let assigned = 0;
  let stillPending = 0;
  const details: Array<{ leadId: number; status: string; reason: string | null }> = [];
  let changed = false;

  for (const row of pendingDocs) {
    const [assignmentIds, notificationIds] = await Promise.all([
      getNextIds("lead_assignments", 3),
      getNextIds("notifications", 3),
    ]);

    const allocation = await withTransaction(async (session) => {
      const locked = await leads.findOneAndUpdate(
        { _id: row._id, allocationStatus: "pending_allocation" },
        { $set: { pendingReason: null } },
        { session, returnDocument: "after" }
      );
      if (!locked) return null;

      return allocateLeadInSession(
        session,
        row._id,
        locked.serviceId,
        assignmentIds,
        notificationIds
      );
    });

    if (!allocation) continue;
    changed = true;

    if (allocation.status === "assigned") {
      assigned += 1;
      await dispatchLeadNotifications(row._id, { simulateFailure: false });
      details.push({ leadId: row._id, status: "assigned", reason: null });
    } else {
      stillPending += 1;
      details.push({
        leadId: row._id,
        status: "pending_allocation",
        reason: allocation.reason,
      });
    }
  }

  if (changed) {
    const version = await bumpEventVersion();
    emitDashboardUpdate("pending_retried", version);
  }

  return {
    total: pendingDocs.length,
    assigned,
    stillPending,
    details,
  };
}
