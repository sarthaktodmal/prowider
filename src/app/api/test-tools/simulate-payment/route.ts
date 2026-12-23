import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isRequestAuthorized } from "@/lib/auth";
import {
  createPendingPayment,
  processPaymentWebhook,
  signWebhookPayload,
} from "@/lib/payments";

const actionSchema = z.object({
  action: z.enum(["success", "failed", "duplicate", "invalid_signature"]),
  providerId: z.coerce.number().int().positive().optional(),
  eventId: z.string().trim().min(1).optional(),
  orderId: z.string().trim().min(1).optional(),
});

export async function POST(req: NextRequest) {
  if (!isRequestAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const webhookSecret = process.env.WEBHOOK_SECRET;
  if (!webhookSecret) {
    return NextResponse.json(
      { error: "WEBHOOK_SECRET is not configured on the server." },
      { status: 500 }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = actionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid simulation request." },
      { status: 400 }
    );
  }

  const { action, providerId } = parsed.data;

  try {
    if (action === "duplicate") {
      if (!parsed.data.eventId || !parsed.data.orderId) {
        return NextResponse.json(
          { error: "Simulate a successful or failed payment first so there is an event to replay." },
          { status: 400 }
        );
      }

      const payload = {
        eventId: parsed.data.eventId,
        orderId: parsed.data.orderId,
        eventType: "payment.succeeded",
        timestamp: new Date().toISOString(),
      };
      const rawBody = JSON.stringify(payload);
      const signature = signWebhookPayload(rawBody, webhookSecret);
      const result = await processPaymentWebhook(rawBody, signature);

      return NextResponse.json(
        { action, webhook: result, eventId: payload.eventId, orderId: payload.orderId },
        { status: result.httpStatus }
      );
    }

    if (!providerId) {
      return NextResponse.json({ error: "Select a provider." }, { status: 400 });
    }

    const pending = await createPendingPayment(providerId);
    if (!pending.ok) {
      return NextResponse.json({ error: pending.message }, { status: pending.status });
    }

    const eventId = `evt_${crypto.randomUUID()}`;
    const eventType = action === "failed" ? "payment.failed" : "payment.succeeded";
    const payload = {
      eventId,
      orderId: pending.payment.orderId,
      eventType,
      amount: pending.payment.amount,
      currency: pending.payment.currency,
      timestamp: new Date().toISOString(),
    };
    const rawBody = JSON.stringify(payload);
    const signature =
      action === "invalid_signature"
        ? signWebhookPayload(rawBody, "wrong-secret")
        : signWebhookPayload(rawBody, webhookSecret);

    const result = await processPaymentWebhook(rawBody, signature);

    return NextResponse.json(
      {
        action,
        payment: pending.payment,
        eventId,
        orderId: pending.payment.orderId,
        webhook: result,
      },
      { status: result.httpStatus }
    );
  } catch (error) {
    console.error("Payment simulation failed:", error);
    return NextResponse.json(
      { error: "Failed to simulate payment webhook." },
      { status: 500 }
    );
  }
}
