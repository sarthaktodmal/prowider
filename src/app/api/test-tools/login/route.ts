import { NextRequest, NextResponse } from "next/server";
import {
  createTestToolsSessionToken,
  TEST_SESSION_COOKIE,
  verifyTestToolsPassword,
} from "@/lib/auth";

export async function POST(req: NextRequest) {
  if (!process.env.TEST_TOOLS_PASSWORD) {
    return NextResponse.json(
      { error: "TEST_TOOLS_PASSWORD is not configured on the server." },
      { status: 500 }
    );
  }

  let body: { password?: string };
  try {
    body = (await req.json()) as { password?: string };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (typeof body.password !== "string" || !verifyTestToolsPassword(body.password)) {
    return NextResponse.json({ error: "Invalid password." }, { status: 401 });
  }

  const isHttps =
    req.nextUrl.protocol === "https:" ||
    req.headers.get("x-forwarded-proto") === "https";

  const token = createTestToolsSessionToken();
  const res = NextResponse.json({ ok: true });
  res.cookies.set(TEST_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: isHttps,
    path: "/",
    maxAge: 60 * 60 * 24,
  });
  return res;
}
