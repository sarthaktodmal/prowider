import { NextRequest, NextResponse } from "next/server";
import { createPendingPayment } from "@/lib/payments";
import { subscribeInputSchema } from "@/lib/validation";

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = subscribeInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid provider ID." },
      { status: 400 }
    );
  }

  try {
    const result = await createPendingPayment(parsed.data.providerId);
    if (!result.ok) {
      return NextResponse.json({ error: result.message }, { status: result.status });
    }
    return NextResponse.json({
      payment: result.payment,
      message: "Pending payment created. Subscription activates only after a valid payment webhook.",
    }, { status: 201 });
  } catch (error) {
    console.error("Failed to create subscription payment:", error);
    return NextResponse.json(
      { error: "Unable to create subscription payment." },
      { status: 500 }
    );
  }
}
