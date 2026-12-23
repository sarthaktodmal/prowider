import { NextRequest, NextResponse } from "next/server";
import { isRequestAuthorized } from "@/lib/auth";
import { retryPendingAllocations } from "@/lib/distribution";

export async function POST(req: NextRequest) {
  if (!isRequestAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const result = await retryPendingAllocations();
    return NextResponse.json(result);
  } catch (error) {
    console.error("Failed to retry pending allocations:", error);
    return NextResponse.json(
      { error: "Unable to retry pending allocations." },
      { status: 500 }
    );
  }
}
