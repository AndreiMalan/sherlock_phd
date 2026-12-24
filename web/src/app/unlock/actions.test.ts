import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { AUTH } from "@/lib/config/auth";
import { verifySession } from "@/lib/auth/session";

const jar = new Map<string, { value: string; opts: Record<string, unknown> }>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    set: (name: string, value: string, opts: Record<string, unknown>) => jar.set(name, { value, opts }),
    delete: (name: string) => jar.delete(name),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

const { lockAction, unlockAction } = await import("./actions");
const SECRET = "z".repeat(AUTH.minSecretChars);

/** Form data with a password and a return path. */
function form(password: string, next = "/papers") {
  const f = new FormData();
  f.set("password", password);
  f.set("next", next);
  return f;
}

beforeEach(() => {
  jar.clear();
  process.env.APP_PASSWORD = "pw";
  process.env.SESSION_SECRET = SECRET;
});
afterEach(() => {
  delete process.env.APP_PASSWORD;
  delete process.env.SESSION_SECRET;
});

describe("unlock actions", () => {
  it("sets a valid HttpOnly cookie and returns to a safe path", async () => {
    await expect(unlockAction(null, form("pw", "/ideas"))).rejects.toThrow("REDIRECT:/ideas");
    const c = jar.get(AUTH.cookie)!;
    expect(c.opts).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    expect(await verifySession(c.value, { password: "pw", secret: SECRET }, new Date())).toBe(true);
  });

  it("never redirects to another site", async () => {
    await expect(unlockAction(null, form("pw", "https://evil.example"))).rejects.toThrow("REDIRECT:/");
  });

  it("waits and refuses a wrong password, without a cookie", async () => {
    const t0 = Date.now();
    expect(await unlockAction(null, form("nope"))).toEqual({ ok: false, message: "That password is not right." });
    expect(jar.size).toBe(0);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(AUTH.failDelayMs - 50);
  });

  it("explains a missing secret instead of unlocking", async () => {
    delete process.env.SESSION_SECRET;
    expect(await unlockAction(null, form("pw"))).toMatchObject({ ok: false, message: expect.stringContaining("SESSION_SECRET") });
  });

  it("locks again", async () => {
    jar.set(AUTH.cookie, { value: "x", opts: {} });
    await expect(lockAction()).rejects.toThrow(`REDIRECT:${AUTH.unlockPath}`);
    expect(jar.size).toBe(0);
  });
});
