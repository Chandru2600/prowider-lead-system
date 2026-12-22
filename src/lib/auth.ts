import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/crypto";

export async function isTestToolsAuthenticated(): Promise<boolean> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}

export async function requireTestToolsAuth(): Promise<NextResponse | null> {
  const authed = await isTestToolsAuthenticated();
  if (!authed) {
    return NextResponse.json(
      { error: "Unauthorized. Please unlock /test-tools with the admin password." },
      { status: 401 }
    );
  }
  return null;
}
