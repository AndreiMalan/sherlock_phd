import { afterEach, describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { signSession } from "@/lib/auth/session";
import { AUTH } from "@/lib/config/auth";
import { proxy } from "./proxy";

const SECRET = "k".repeat(AUTH.minSecretChars);
const saved = { p: process.env.APP_PASSWORD, s: process.env.SESSION_SECRET };

/** A request to `path` on a test origin, optionally with the unlock cookie. */
function req(path: string, cookie?: string) {
  return new NextRequest(`https://sherlock.test${path}`, cookie ? { headers: { cookie: `${AUTH.cookie}=${cookie}` } } : undefined);
}

afterEach(() => {
  process.env.APP_PASSWORD = saved.p;
  process.env.SESSION_SECRET = saved.s;
  if (saved.p === undefined) delete process.env.APP_PASSWORD;
  if (saved.s === undefined) delete process.env.SESSION_SECRET;
});

describe("proxy (password lock)", () => {
  it("passes everything when no password is set", async () => {
    delete process.env.APP_PASSWORD;
    const r = await proxy(req("/papers"));
    expect(r.headers.get("x-middleware-next")).toBe("1");
  });

  it("sends locked pages to /unlock with the way back, and refuses API calls", async () => {
    process.env.APP_PASSWORD = "pw";
    process.env.SESSION_SECRET = SECRET;
    const page = await proxy(req("/papers?run=7"));
    expect(page.status).toBe(307);
    const to = new URL(page.headers.get("location")!);
    expect(to.pathname).toBe("/unlock");
    expect(to.searchParams.get("next")).toBe("/papers?run=7");
    expect((await proxy(req("/api/runs/x"))).status).toBe(401);
    expect((await proxy(req("/api/cron/weekly"))).headers.get("x-middleware-next")).toBe("1");
  });

  it("lets an unlocked browser through", async () => {
    process.env.APP_PASSWORD = "pw";
    process.env.SESSION_SECRET = SECRET;
    const token = await signSession({ password: "pw", secret: SECRET }, new Date());
    expect((await proxy(req("/", token))).headers.get("x-middleware-next")).toBe("1");
  });

  it("refuses to run open when the secret is missing", async () => {
    process.env.APP_PASSWORD = "pw";
    delete process.env.SESSION_SECRET;
    expect((await proxy(req("/"))).status).toBe(503);
  });
});
