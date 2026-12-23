import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";

export const TEST_SESSION_COOKIE = "prowider_test_session";
const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function getSessionSecret(): string | null {
  const configured = process.env.SESSION_SECRET;
  if (configured && configured.length > 0) return configured;
  const fallback = process.env.TEST_TOOLS_PASSWORD;
  if (!fallback || fallback.length === 0) return null;
  return crypto.createHash("sha256").update(`session:${fallback}`).digest("hex");
}

function digestEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(b, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function verifyTestToolsPassword(password: string): boolean {
  const expected = process.env.TEST_TOOLS_PASSWORD;
  if (!expected || expected.length === 0) return false;
  return digestEqual(password, expected);
}

export function createTestToolsSessionToken(): string {
  const secret = getSessionSecret();
  if (!secret) {
    throw new Error("TEST_TOOLS_PASSWORD or SESSION_SECRET must be set.");
  }
  const expiresAt = String(Date.now() + SESSION_MAX_AGE_MS);
  const sig = crypto.createHmac("sha256", secret).update(expiresAt, "utf8").digest("hex");
  return `${expiresAt}.${sig}`;
}

export function verifyTestToolsSessionToken(token: string | undefined): boolean {
  if (!token) return false;
  const secret = getSessionSecret();
  if (!secret) return false;

  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [expiresAtStr, sig] = parts;
  const expiresAt = Number(expiresAtStr);
  if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(expiresAtStr, "utf8")
    .digest("hex");

  const sigBuf = Buffer.from(sig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expectedBuf);
}

export function isRequestAuthorized(req: NextRequest): boolean {
  const token = req.cookies.get(TEST_SESSION_COOKIE)?.value;
  return verifyTestToolsSessionToken(token);
}

export async function isServerSessionAuthorized(): Promise<boolean> {
  const store = await cookies();
  const token = store.get(TEST_SESSION_COOKIE)?.value;
  return verifyTestToolsSessionToken(token);
}
