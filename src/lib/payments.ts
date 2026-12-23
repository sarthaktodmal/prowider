import crypto from "node:crypto";
import { getCollections, getNextId, isDuplicateKeyError, withTransaction } from "./db";
import { bumpEventVersion, emitDashboardUpdate } from "./events";
import { webhookPayloadSchema } from "./validation";

const SUBSCRIPTION_AMOUNT = 999;
const SUBSCRIPTION_CURRENCY = "INR";
const RESET_MONTHLY_QUOTA = 10;

class PaymentNotFoundError extends Error {}

export function signWebhookPayload(rawBody: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
}

export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string
): boolean {
  if (!secret || !signatureHeader) return false;
  const expected = signWebhookPayload(rawBody, secret);
  const provided = signatureHeader.trim().toLowerCase();
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export async function createPendingPayment(providerId: number): Promise<
  | { ok: false; status: number; message: string }
  | {
      ok: true;
      payment: {
        id: number;
        orderId: string;
        providerId: number;
        providerName: string;
        amount: number;
        currency: string;
        status: "pending";
      };
    }
> {
  const { providers, payments } = await getCollections();
  const provider = await providers.findOne({ _id: providerId });

  if (!provider) {
    return { ok: false, status: 404, message: "Provider not found." };
  }

  const id = await getNextId("payments");
  const orderId = `ord_${crypto.randomUUID()}`;
  const now = new Date();

  await payments.insertOne({
    _id: id,
    providerId,
    orderId,
    amount: SUBSCRIPTION_AMOUNT,
    currency: SUBSCRIPTION_CURRENCY,
    status: "pending",
    quotaResetApplied: false,
    createdAt: now,
    updatedAt: now,
  });

  return {
    ok: true,
    payment: {
      id,
      orderId,
      providerId,
      providerName: provider.name,
      amount: SUBSCRIPTION_AMOUNT,
      currency: SUBSCRIPTION_CURRENCY,
      status: "pending",
    },
  };
}

export type WebhookResult = {
  httpStatus: number;
  ok: boolean;
  status:
    | "processed"
    | "failed"
    | "duplicate"
    | "invalid_signature"
    | "invalid_payload"
    | "payment_not_found"
    | "config_error";
  message: string;
  eventId?: string;
  orderId?: string;
};

export async function processPaymentWebhook(
  rawBody: string,
  signatureHeader: string | null
): Promise<WebhookResult> {
  const webhookSecret = process.env.WEBHOOK_SECRET;
  if (!webhookSecret) {
    return {
      httpStatus: 500,
      ok: false,
      status: "config_error",
      message: "WEBHOOK_SECRET is not configured on the server.",
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return {
      httpStatus: 400,
      ok: false,
      status: "invalid_payload",
      message: "Webhook body must be valid JSON.",
    };
  }

  const safeRecord =
    typeof parsedJson === "object" && parsedJson !== null
      ? (parsedJson as Record<string, unknown>)
      : {};
  const rawEventId = typeof safeRecord.eventId === "string" ? safeRecord.eventId : null;
  const rawOrderId = typeof safeRecord.orderId === "string" ? safeRecord.orderId : null;
  const rawEventType =
    typeof safeRecord.eventType === "string" ? safeRecord.eventType : "unknown";

  const { paymentEvents, processedEvents, payments, providers } = await getCollections();

  if (!verifyWebhookSignature(rawBody, signatureHeader, webhookSecret)) {
    await paymentEvents.insertOne({
      _id: await getNextId("payment_events"),
      eventId: rawEventId,
      orderId: rawOrderId,
      paymentId: null,
      eventType: rawEventType,
      signatureValid: false,
      processingStatus: "invalid_signature",
      message: "Rejected: invalid or missing webhook signature.",
      payload: safeRecord,
      receivedAt: new Date(),
    });
    const version = await bumpEventVersion();
    emitDashboardUpdate("webhook_rejected", version);
    return {
      httpStatus: 401,
      ok: false,
      status: "invalid_signature",
      message: "Invalid webhook signature.",
      eventId: rawEventId ?? undefined,
      orderId: rawOrderId ?? undefined,
    };
  }

  const validated = webhookPayloadSchema.safeParse(parsedJson);
  if (!validated.success) {
    return {
      httpStatus: 400,
      ok: false,
      status: "invalid_payload",
      message: validated.error.issues[0]?.message ?? "Invalid webhook payload.",
    };
  }

  const payload = validated.data;
  const eventLogId = await getNextId("payment_events");

  // separate collection so invalid signatures don't block real event ids
  let result: WebhookResult;
  try {
    result = await withTransaction(async (session) => {
      const now = new Date();

      await processedEvents.insertOne(
        {
          _id: payload.eventId,
          orderId: payload.orderId,
          eventType: payload.eventType,
          processedAt: now,
        },
        { session }
      );

      const payment = await payments.findOneAndUpdate(
        { orderId: payload.orderId },
        { $set: { updatedAt: now } },
        { session, returnDocument: "after" }
      );

      if (!payment) {
        throw new PaymentNotFoundError();
      }

      if (payload.eventType === "payment.failed") {
        if (payment.status === "pending") {
          await payments.updateOne(
            { _id: payment._id },
            { $set: { status: "failed", updatedAt: now } },
            { session }
          );
        }
        await paymentEvents.insertOne(
          {
            _id: eventLogId,
            eventId: payload.eventId,
            orderId: payload.orderId,
            paymentId: payment._id,
            eventType: payload.eventType,
            signatureValid: true,
            processingStatus: "failed",
            message: "Payment failed; subscription remains inactive and quota was not reset.",
            payload: safeRecord,
            receivedAt: now,
          },
          { session }
        );
        return {
          httpStatus: 200,
          ok: true,
          status: "failed",
          message: "Failed payment recorded. Quota was not reset.",
          eventId: payload.eventId,
          orderId: payload.orderId,
        };
      }

      if (payment.status === "succeeded" || payment.quotaResetApplied) {
        await paymentEvents.insertOne(
          {
            _id: eventLogId,
            eventId: payload.eventId,
            orderId: payload.orderId,
            paymentId: payment._id,
            eventType: payload.eventType,
            signatureValid: true,
            processingStatus: "duplicate",
            message: "Payment order was already settled; quota was not reset again.",
            payload: safeRecord,
            receivedAt: now,
          },
          { session }
        );
        return {
          httpStatus: 409,
          ok: false,
          status: "duplicate",
          message: "Payment order was already processed; quota was not reset again.",
          eventId: payload.eventId,
          orderId: payload.orderId,
        };
      }

      await payments.updateOne(
        { _id: payment._id },
        { $set: { status: "succeeded", quotaResetApplied: true, updatedAt: now } },
        { session }
      );

      await providers.updateOne(
        { _id: payment.providerId },
        {
          $set: {
            subscriptionStatus: "active",
            monthlyQuota: RESET_MONTHLY_QUOTA,
            usedQuota: 0,
            quotaResetAt: now,
            updatedAt: now,
          },
        },
        { session }
      );

      await paymentEvents.insertOne(
        {
          _id: eventLogId,
          eventId: payload.eventId,
          orderId: payload.orderId,
          paymentId: payment._id,
          eventType: payload.eventType,
          signatureValid: true,
          processingStatus: "processed",
          message: "Subscription activated and monthly quota reset to 10.",
          payload: safeRecord,
          receivedAt: now,
        },
        { session }
      );

      return {
        httpStatus: 200,
        ok: true,
        status: "processed",
        message: "Subscription activated and monthly quota reset to 10.",
        eventId: payload.eventId,
        orderId: payload.orderId,
      };
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      await paymentEvents.insertOne({
        _id: eventLogId,
        eventId: payload.eventId,
        orderId: payload.orderId,
        paymentId: null,
        eventType: payload.eventType,
        signatureValid: true,
        processingStatus: "duplicate",
        message: "Duplicate webhook event rejected; quota was not changed.",
        payload: safeRecord,
        receivedAt: new Date(),
      });
      const version = await bumpEventVersion();
      emitDashboardUpdate("webhook_duplicate", version);
      return {
        httpStatus: 409,
        ok: false,
        status: "duplicate",
        message: "Duplicate webhook event rejected; quota was not reset.",
        eventId: payload.eventId,
        orderId: payload.orderId,
      };
    }

    if (error instanceof PaymentNotFoundError) {
      await paymentEvents.insertOne({
        _id: eventLogId,
        eventId: payload.eventId,
        orderId: payload.orderId,
        paymentId: null,
        eventType: payload.eventType,
        signatureValid: true,
        processingStatus: "payment_not_found",
        message: "Payment order not found.",
        payload: safeRecord,
        receivedAt: new Date(),
      });
      const version = await bumpEventVersion();
      emitDashboardUpdate("webhook_not_found", version);
      return {
        httpStatus: 404,
        ok: false,
        status: "payment_not_found",
        message: `No payment found for order ${payload.orderId}.`,
        eventId: payload.eventId,
        orderId: payload.orderId,
      };
    }

    throw error;
  }

  const version = await bumpEventVersion();
  emitDashboardUpdate("payment_webhook", version);
  return result;
}
