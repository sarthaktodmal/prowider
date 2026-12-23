import { NextRequest, NextResponse } from "next/server";
import { processPaymentWebhook } from "@/lib/payments";

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const signature = req.headers.get("x-webhook-signature");

  try {
    const result = await processPaymentWebhook(rawBody, signature);
    return NextResponse.json(
      {
        ok: result.ok,
        status: result.status,
        message: result.message,
        eventId: result.eventId,
        orderId: result.orderId,
      },
      { status: result.httpStatus }
    );
  } catch (error) {
    console.error("Webhook processing error:", error);
    return NextResponse.json(
      { ok: false, error: "Webhook processing failed." },
      { status: 500 }
    );
  }
}
