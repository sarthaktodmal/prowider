import { NextRequest, NextResponse } from "next/server";
import { isRequestAuthorized } from "@/lib/auth";
import { getCollections } from "@/lib/db";
import { bumpEventVersion, emitDashboardUpdate } from "@/lib/events";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!isRequestAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  const { id } = await context.params;
  const providerId = Number(id);
  if (!Number.isInteger(providerId) || providerId <= 0) {
    return NextResponse.json({ error: "Invalid provider ID." }, { status: 400 });
  }

  let body: { isActive?: unknown };
  try {
    body = (await req.json()) as { isActive?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (typeof body.isActive !== "boolean") {
    return NextResponse.json({ error: "isActive must be a boolean." }, { status: 400 });
  }

  try {
    const { providers } = await getCollections();
    const updated = await providers.findOneAndUpdate(
      { _id: providerId },
      { $set: { isActive: body.isActive, updatedAt: new Date() } },
      { returnDocument: "after" }
    );

    if (!updated) {
      return NextResponse.json({ error: "Provider not found." }, { status: 404 });
    }

    const version = await bumpEventVersion();
    emitDashboardUpdate("provider_status_changed", version);

    return NextResponse.json({
      provider: {
        id: updated._id,
        name: updated.name,
        isActive: updated.isActive,
      },
    });
  } catch (error) {
    console.error("Failed to toggle provider status:", error);
    return NextResponse.json(
      { error: "Unable to update provider status." },
      { status: 500 }
    );
  }
}
