import { NextResponse, type NextRequest } from "next/server";
import { gate, lockConfig } from "@/lib/auth/session";
import { AUTH } from "@/lib/config/auth";

/**
 * Password lock in front of every route (spec C6). Off when APP_PASSWORD is unset (local use).
 * Pages without a valid unlock cookie go to the unlock page; API routes get 401.
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const cfg = lockConfig({ APP_PASSWORD: process.env.APP_PASSWORD, SESSION_SECRET: process.env.SESSION_SECRET });
  const decision = await gate(pathname, request.cookies.get(AUTH.cookie)?.value, cfg, new Date());
  if (decision === "allow") return NextResponse.next();
  if (decision === "unauthorized") return Response.json({ error: "Locked" }, { status: 401 });
  if (decision === "misconfigured") {
    return new Response("Sherlock is locked but not configured: set SESSION_SECRET (see the README, Deploy).", { status: 503 });
  }
  const url = new URL(AUTH.unlockPath, request.url);
  url.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(url);
}

export const config = {
  // Everything except Next's static files and public assets.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
