import fs from "node:fs";
import path from "node:path";
import { MongoClient } from "mongodb";

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex === -1) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(path.resolve(".env.local"));
loadEnvFile(path.resolve(".env"));

const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error("MONGODB_URI is not set. Add it to .env.local or your environment.");
  process.exit(1);
}

const dbName = process.env.MONGODB_DB_NAME || "prowider";

const SERVICES = [
  { _id: 1, code: "service_1", name: "Service 1" },
  { _id: 2, code: "service_2", name: "Service 2" },
  { _id: 3, code: "service_3", name: "Service 3" },
];

const PROVIDERS = [
  { _id: 1, name: "Provider 1", email: "provider1@prowider.local", serviceIds: [1, 3] },
  { _id: 2, name: "Provider 2", email: "provider2@prowider.local", serviceIds: [1, 3] },
  { _id: 3, name: "Provider 3", email: "provider3@prowider.local", serviceIds: [1, 3] },
  { _id: 4, name: "Provider 4", email: "provider4@prowider.local", serviceIds: [1, 3] },
  { _id: 5, name: "Provider 5", email: "provider5@prowider.local", serviceIds: [2, 3] },
  { _id: 6, name: "Provider 6", email: "provider6@prowider.local", serviceIds: [2, 3] },
  { _id: 7, name: "Provider 7", email: "provider7@prowider.local", serviceIds: [2, 3] },
  { _id: 8, name: "Provider 8", email: "provider8@prowider.local", serviceIds: [2, 3] },
];

const RULES = [
  {
    _id: 1,
    serviceId: 1,
    mandatoryProviderIds: [1],
    poolProviderIds: [2, 3, 4],
    poolPickCount: 2,
  },
  {
    _id: 2,
    serviceId: 2,
    mandatoryProviderIds: [5],
    poolProviderIds: [6, 7, 8],
    poolPickCount: 2,
  },
  {
    _id: 3,
    serviceId: 3,
    mandatoryProviderIds: [1, 4],
    poolProviderIds: [2, 3, 5, 6, 7, 8],
    poolPickCount: 1,
  },
];

async function ensureCollectionWithValidator(db, name, validator) {
  const existing = await db.listCollections({ name }).toArray();
  if (existing.length === 0) {
    await db.createCollection(name, { validator });
  } else {
    await db.command({ collMod: name, validator });
  }
}

async function main() {
  const client = new MongoClient(uri);
  await client.connect();

  try {
    const db = client.db(dbName);
    const now = new Date();

    await ensureCollectionWithValidator(db, "providers", {
      $expr: {
        $and: [
          { $gte: ["$monthlyQuota", 0] },
          { $gte: ["$usedQuota", 0] },
          { $lte: ["$usedQuota", "$monthlyQuota"] },
        ],
      },
    });

    await db.collection("services").createIndex({ code: 1 }, { unique: true });
    await db.collection("providers").createIndex({ name: 1 }, { unique: true });
    await db.collection("distribution_rules").createIndex({ serviceId: 1 }, { unique: true });
    await db.collection("leads").createIndex({ mobileNumber: 1, serviceId: 1 }, { unique: true });
    await db.collection("leads").createIndex({ allocationStatus: 1, createdAt: 1 });
    await db.collection("lead_assignments").createIndex({ leadId: 1, providerId: 1 }, { unique: true });
    await db
      .collection("lead_assignments")
      .createIndex({ providerId: 1, assignedAt: -1, _id: -1 });
    await db.collection("notifications").createIndex({ leadAssignmentId: 1 }, { unique: true });
    await db.collection("notifications").createIndex({ status: 1, createdAt: 1 });
    await db.collection("notifications").createIndex({ leadId: 1, _id: 1 });
    await db.collection("payments").createIndex({ orderId: 1 }, { unique: true });
    await db.collection("payment_events").createIndex({ receivedAt: -1, _id: -1 });

    await db.collection("app_state").updateOne(
      { _id: 1 },
      { $setOnInsert: { eventVersion: 0, updatedAt: now } },
      { upsert: true }
    );

    const counterNames = [
      "leads",
      "lead_assignments",
      "notifications",
      "payments",
      "payment_events",
    ];
    for (const name of counterNames) {
      await db.collection("counters").updateOne(
        { _id: name },
        { $setOnInsert: { seq: 0 } },
        { upsert: true }
      );
    }

    for (const service of SERVICES) {
      await db.collection("services").updateOne(
        { _id: service._id },
        {
          $set: { code: service.code, name: service.name },
          $setOnInsert: { createdAt: now },
        },
        { upsert: true }
      );
    }

    for (const provider of PROVIDERS) {
      await db.collection("providers").updateOne(
        { _id: provider._id },
        {
          $set: { name: provider.name, email: provider.email, serviceIds: provider.serviceIds },
          $setOnInsert: {
            isActive: true,
            subscriptionStatus: "inactive",
            monthlyQuota: 10,
            usedQuota: 0,
            quotaResetAt: now,
            createdAt: now,
            updatedAt: now,
          },
        },
        { upsert: true }
      );
    }

    for (const rule of RULES) {
      await db.collection("distribution_rules").updateOne(
        { _id: rule._id },
        {
          $setOnInsert: {
            serviceId: rule.serviceId,
            mandatoryProviderIds: rule.mandatoryProviderIds,
            poolProviderIds: rule.poolProviderIds,
            poolPickCount: rule.poolPickCount,
            rotationCursor: 0,
            updatedAt: now,
          },
        },
        { upsert: true }
      );
    }

    console.log(`MongoDB database "${dbName}" collections, indexes, and seed data are ready.`);
  } finally {
    await client.close();
  }
}

main().catch((error) => {
  console.error("Failed to set up MongoDB:", error);
  process.exit(1);
});
