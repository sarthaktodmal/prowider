import { NextRequest, NextResponse } from "next/server";
import { createAndDistributeLead } from "@/lib/distribution";
import { leadInputSchema } from "@/lib/validation";

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = leadInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid enquiry details.",
        issues: parsed.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400 }
    );
  }

  try {
    const result = await createAndDistributeLead(parsed.data);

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
    console.error("Lead submission failed:", error);
    return NextResponse.json(
      { error: "Could not save enquiry. Please try again." },
      { status: 500 }
    );
  }
}
