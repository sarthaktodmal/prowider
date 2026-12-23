import { NextRequest, NextResponse } from "next/server";
import { isRequestAuthorized } from "@/lib/auth";
import {
  getFailedNotifications,
  getPaymentEvents,
  getPendingLeads,
  getProviderSummaries,
  getServices,
} from "@/lib/dashboard";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!isRequestAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  try {
    const [providers, services, pendingLeads, failedNotifications, paymentEvents] =
      await Promise.all([
        getProviderSummaries(),
        getServices(),
        getPendingLeads(),
        getFailedNotifications(),
        getPaymentEvents(30),
      ]);

    return NextResponse.json({
      providers,
      services,
      pendingLeads,
      failedNotifications,
      paymentEvents,
    });
  } catch (error) {
    console.error("Failed to load test tools status:", error);
    return NextResponse.json(
      { error: "Unable to load testing data." },
      { status: 500 }
    );
  }
}
