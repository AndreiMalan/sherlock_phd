import { eq } from "drizzle-orm";
import type { ThemeId } from "@/lib/config/themes";
import type { Db } from "@/lib/db/client";
import { themeProfiles } from "@/lib/db/schema";
import { addOverride, applyOverrides, type ProfileOverride } from "./overrides";
import { ThemeProfileSchema, type ThemeProfile } from "./schema";

/** A stored profile: the effective version plus the parts it is made of. */
export type StoredProfile = {
  /** Base with the user's edits applied: what the rest of Sherlock uses. */
  profile: ThemeProfile;
  base: ThemeProfile;
  overrides: ProfileOverride[];
  source: "live" | "fixture";
  builtAt: Date;
};

/** The profile for `theme`, or null if none has been built yet. */
export async function getProfile(db: Db, theme: ThemeId): Promise<StoredProfile | null> {
  const [row] = await db.select().from(themeProfiles).where(eq(themeProfiles.theme, theme));
  if (!row) return null;
  const base = ThemeProfileSchema.parse(row.base);
  const overrides = row.overrides as ProfileOverride[];
  return {
    profile: applyOverrides(base, overrides),
    base,
    overrides,
    source: row.source as StoredProfile["source"],
    builtAt: row.builtAt,
  };
}

/** Store a freshly built base profile. The user's existing edits are kept and re-applied. */
export async function saveBaseProfile(db: Db, profile: ThemeProfile, source: StoredProfile["source"]): Promise<void> {
  const base = ThemeProfileSchema.parse(profile);
  const now = new Date();
  await db
    .insert(themeProfiles)
    .values({ theme: base.theme, base, overrides: [], source, builtAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: themeProfiles.theme, set: { base, source, builtAt: now, updatedAt: now } });
}

/**
 * Record one user edit for `theme`. Throws if the theme has no profile yet.
 * Read-modify-write runs in a transaction with the row locked, so edits that arrive
 * at the same time (quick clicks on several chips) are applied one after another, none lost.
 */
export async function editProfile(db: Db, theme: ThemeId, override: ProfileOverride): Promise<StoredProfile> {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ overrides: themeProfiles.overrides })
      .from(themeProfiles)
      .where(eq(themeProfiles.theme, theme))
      .for("update");
    if (!row) throw new Error(`No profile for "${theme}" yet. Build profiles first.`);
    await tx
      .update(themeProfiles)
      .set({ overrides: addOverride(row.overrides as ProfileOverride[], override), updatedAt: new Date() })
      .where(eq(themeProfiles.theme, theme));
  });
  return (await getProfile(db, theme))!;
}
