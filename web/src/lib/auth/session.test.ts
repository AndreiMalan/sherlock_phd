import { describe, it, expect } from "vitest";
import { AUTH } from "@/lib/config/auth";
import { gate, isPublicPath, lockConfig, passwordMatches, safeEqual, safeNext, signSession, verifySession } from "./session";

const SECRET = "s".repeat(AUTH.minSecretChars);
const cfg = { password: "correct horse", secret: SECRET };
const now = new Date("2026-12-24T12:00:00Z");

describe("lock config", () => {
  it("is off without a password, misconfigured with a short secret, on otherwise", () => {
    expect(lockConfig({})).toEqual({ on: false });
    expect(lockConfig({ APP_PASSWORD: "  " })).toEqual({ on: false });
    expect(lockConfig({ APP_PASSWORD: "pw" })).toMatchObject({ on: true, misconfigured: expect.stringContaining("SESSION_SECRET") });
    expect(lockConfig({ APP_PASSWORD: "pw", SESSION_SECRET: "short" })).toHaveProperty("misconfigured");
    expect(lockConfig({ APP_PASSWORD: "pw", SESSION_SECRET: SECRET })).toEqual({ on: true, password: "pw", secret: SECRET });
  });
});

describe("session token", () => {
  it("verifies its own token until it expires", async () => {
    const t = await signSession(cfg, now);
    expect(await verifySession(t, cfg, now)).toBe(true);
    const later = new Date(now.getTime() + AUTH.sessionDays * 86_400_000 + 1);
    expect(await verifySession(t, cfg, later)).toBe(false);
  });

  it("rejects tampering, another secret, a changed password and junk", async () => {
    const t = await signSession(cfg, now);
    const [exp, sig] = t.split(".");
    expect(await verifySession(`${Number(exp) + 1000}.${sig}`, cfg, now)).toBe(false);
    expect(await verifySession(`${exp}.${sig.slice(0, -1)}${sig.endsWith("A") ? "B" : "A"}`, cfg, now)).toBe(false);
    expect(await verifySession(t, { ...cfg, secret: "x".repeat(40) }, now)).toBe(false);
    expect(await verifySession(t, { ...cfg, password: "new password" }, now)).toBe(false);
    for (const junk of [undefined, "", ".", "abc", "12.", ".sig", "NaN.sig", "1e999.sig"]) expect(await verifySession(junk, cfg, now)).toBe(false);
  });

  it("compares passwords and strings safely", async () => {
    expect(await passwordMatches("correct horse", "correct horse")).toBe(true);
    expect(await passwordMatches("correct hors", "correct horse")).toBe(false);
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("gate", () => {
  const on = lockConfig({ APP_PASSWORD: "correct horse", SESSION_SECRET: SECRET });

  it("lets everything through when the lock is off", async () => {
    expect(await gate("/", undefined, { on: false }, now)).toBe("allow");
  });

  it("redirects pages and refuses API calls without a valid cookie", async () => {
    expect(await gate("/", undefined, on, now)).toBe("redirect");
    expect(await gate("/papers/3", "bad.token", on, now)).toBe("redirect");
    expect(await gate("/api/runs/abc", undefined, on, now)).toBe("unauthorized");
    expect(await gate("/", await signSession(cfg, now), on, now)).toBe("allow");
  });

  it("keeps the unlock page and the Cron route public, but nothing that only looks like them", async () => {
    expect(isPublicPath("/unlock")).toBe(true);
    expect(isPublicPath("/api/cron/weekly")).toBe(true);
    expect(isPublicPath("/unlocked")).toBe(false);
    expect(isPublicPath("/api/cronx")).toBe(false);
    expect(await gate("/unlock", undefined, on, now)).toBe("allow");
  });

  it("blocks everything but public paths when misconfigured", async () => {
    const bad = lockConfig({ APP_PASSWORD: "pw" });
    expect(await gate("/", undefined, bad, now)).toBe("misconfigured");
    expect(await gate("/unlock", undefined, bad, now)).toBe("allow");
  });
});

describe("safeNext", () => {
  it("keeps same-site paths and drops other origins", () => {
    expect(safeNext("/papers?run=1")).toBe("/papers?run=1");
    for (const bad of [null, undefined, "", "https://evil.example", "//evil.example", "/\\evil.example", "/unlock?next=/x", "papers"]) {
      expect(safeNext(bad)).toBe("/");
    }
  });
});
