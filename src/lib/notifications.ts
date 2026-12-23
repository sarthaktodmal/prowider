import { getCollections, type NotificationDoc } from "./db";
import { bumpEventVersion, emitDashboardUpdate } from "./events";

type DeliveryResult =
  | { ok: true }
  | { ok: false; error: string };

async function deliverEmail(
  recipient: string,
  subject: string,
  simulateFailure: boolean
): Promise<DeliveryResult> {
  if (simulateFailure) {
    return {
      ok: false,
      error: `Simulated email delivery failure to ${recipient} (SMTP 550)`,
    };
  }
  void subject;
  return { ok: true };
}

export async function dispatchLeadNotifications(
  leadId: number,
  options?: { simulateFailure?: boolean }
): Promise<{
  sent: number;
  failed: number;
  results: Array<{ id: number; status: string; error: string | null }>;
}> {
  const simulateFailure = Boolean(options?.simulateFailure);
  const { notifications, leads } = await getCollections();

  const [lead, pendingRows] = await Promise.all([
    leads.findOne({ _id: leadId }),
    notifications.find({ leadId, status: "pending" }).sort({ _id: 1 }).toArray(),
  ]);

  let sent = 0;
  let failed = 0;
  const results: Array<{ id: number; status: string; error: string | null }> = [];

  for (const row of pendingRows) {
    const outcome = await deliverEmail(
      row.recipient,
      `New ${lead?.serviceName ?? "service"} lead: ${lead?.customerName ?? ""}`,
      simulateFailure
    );
    const now = new Date();

    if (outcome.ok) {
      await notifications.updateOne(
        { _id: row._id },
        {
          $set: { status: "sent", lastError: null, sentAt: now, updatedAt: now },
          $inc: { attemptCount: 1 },
        }
      );
      sent += 1;
      results.push({ id: row._id, status: "sent", error: null });
    } else {
      await notifications.updateOne(
        { _id: row._id },
        {
          $set: { status: "failed", lastError: outcome.error, updatedAt: now },
          $inc: { attemptCount: 1 },
        }
      );
      failed += 1;
      results.push({ id: row._id, status: "failed", error: outcome.error });
    }
  }

  return { sent, failed, results };
}

async function claimFailedNotification(notificationId: number): Promise<NotificationDoc | null> {
  const { notifications } = await getCollections();
  return notifications.findOneAndUpdate(
    { _id: notificationId, status: "failed" },
    { $set: { status: "pending", updatedAt: new Date() } },
    { returnDocument: "after" }
  );
}

export async function retryFailedNotification(notificationId: number): Promise<{
  id: number;
  status: "sent" | "failed" | "skipped";
  error: string | null;
}> {
  const claimed = await claimFailedNotification(notificationId);
  if (!claimed) {
    return {
      id: notificationId,
      status: "skipped",
      error: "Notification is not in failed state.",
    };
  }

  const { notifications, leads } = await getCollections();
  const lead = await leads.findOne({ _id: claimed.leadId });
  const outcome = await deliverEmail(
    claimed.recipient,
    `Retry: ${lead?.serviceName ?? "service"} lead for ${lead?.customerName ?? ""}`,
    false
  );
  const now = new Date();

  if (outcome.ok) {
    await notifications.updateOne(
      { _id: claimed._id },
      {
        $set: { status: "sent", lastError: null, sentAt: now, updatedAt: now },
        $inc: { attemptCount: 1 },
      }
    );
  } else {
    await notifications.updateOne(
      { _id: claimed._id },
      {
        $set: { status: "failed", lastError: outcome.error, updatedAt: now },
        $inc: { attemptCount: 1 },
      }
    );
  }

  const version = await bumpEventVersion();
  emitDashboardUpdate("notification_retried", version);

  return outcome.ok
    ? { id: claimed._id, status: "sent", error: null }
    : { id: claimed._id, status: "failed", error: outcome.error };
}

export async function retryAllFailedNotifications(): Promise<{
  total: number;
  sent: number;
  failed: number;
  skipped: number;
}> {
  const { notifications } = await getCollections();
  const rows = await notifications
    .find({ status: "failed" }, { projection: { _id: 1 } })
    .sort({ _id: 1 })
    .toArray();

  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const row of rows) {
    const result = await retryFailedNotification(row._id);
    if (result.status === "sent") sent += 1;
    else if (result.status === "failed") failed += 1;
    else skipped += 1;
  }

  return { total: rows.length, sent, failed, skipped };
}
