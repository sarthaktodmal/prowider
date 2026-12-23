import { NextRequest, NextResponse } from "next/server";
import { isRequestAuthorized } from "@/lib/auth";
import {
  retryAllFailedNotifications,
  retryFailedNotification,
} from "@/lib/notifications";

export async function POST(req: NextRequest) {
  if (!isRequestAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let body: { notificationId?: number } = {};
  try {
    const text = await req.text();
    if (text.trim()) {
      body = JSON.parse(text) as { notificationId?: number };
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  try {
    if (body.notificationId !== undefined) {
      const id = Number(body.notificationId);
      if (!Number.isInteger(id) || id <= 0) {
        return NextResponse.json({ error: "Invalid notification ID." }, { status: 400 });
      }
      const result = await retryFailedNotification(id);
      return NextResponse.json(result);
    }

    const summary = await retryAllFailedNotifications();
    return NextResponse.json(summary);
  } catch (error) {
    console.error("Failed to retry notifications:", error);
    return NextResponse.json(
      { error: "Unable to retry notifications." },
      { status: 500 }
    );
  }
}
