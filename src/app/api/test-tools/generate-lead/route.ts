import { NextRequest, NextResponse } from "next/server";
import { isRequestAuthorized } from "@/lib/auth";
import { createAndDistributeLead } from "@/lib/distribution";
import { leadInputSchema } from "@/lib/validation";

export async function POST(req: NextRequest) {
  if (!isRequestAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = leadInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid lead data." },
      { status: 400 }
    );
  }

  const simulateEmailFailure = body.simulateEmailFailure === true;

  try {
    const result = await createAndDistributeLead(parsed.data, { simulateEmailFailure });
    if (result.kind === "duplicate") {
      return NextResponse.json({ error: result.message }, { status: 409 });
    }
    if (result.kind === "invalid_service") {
      return NextResponse.json({ error: result.message }, { status: 400 });
    }
    return NextResponse.json(
      {
        leadId: result.leadId,
        serviceName: result.serviceName,
        allocationStatus: result.allocationStatus,
        pendingReason: result.pendingReason,
        assignedProviders: result.assignedProviders,
        notifications: result.notifications,
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Test lead generation failed:", error);
    return NextResponse.json(
      { error: "Failed to generate test lead." },
      { status: 500 }
    );
  }
}
