"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { lockConfig, passwordMatches, safeNext, signSession } from "@/lib/auth/session";
import { AUTH } from "@/lib/config/auth";
import { loadEnv } from "@/lib/config/env";

/** Result shown under the unlock form. */
export type UnlockResult = { ok: false; message: string } | null;

/** Check the password; on success set the unlock cookie and go back where the user was. */
export async function unlockAction(_prev: UnlockResult, form: FormData): Promise<UnlockResult> {
  const cfg = lockConfig(loadEnv());
  if (!cfg.on) redirect("/");
  if ("misconfigured" in cfg) return { ok: false, message: cfg.misconfigured };
  const typed = String(form.get("password") ?? "");
  if (!(await passwordMatches(typed, cfg.password))) {
    await new Promise((r) => setTimeout(r, AUTH.failDelayMs));
    return { ok: false, message: "That password is not right." };
  }
  const store = await cookies();
  store.set(AUTH.cookie, await signSession(cfg, new Date()), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: AUTH.sessionDays * 86_400,
  });
  redirect(safeNext(String(form.get("next") ?? "/")));
}

/** Sign this browser out (Settings → Lock Sherlock). */
export async function lockAction(): Promise<void> {
  (await cookies()).delete(AUTH.cookie);
  redirect(AUTH.unlockPath);
}
