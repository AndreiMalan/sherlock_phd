"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Tab definitions, in display order (spec §7). */
export const TABS = [
  { href: "/", label: "Home" },
  { href: "/papers", label: "Papers" },
  { href: "/gaps", label: "Gaps" },
  { href: "/ideas", label: "Ideas" },
  { href: "/radar", label: "Radar" },
  { href: "/library", label: "Library" },
  { href: "/settings", label: "Settings" },
] as const;

/** Apple-style segmented navigation; highlights the active section. */
export function TopTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="Sections" className="flex gap-0.5 overflow-x-auto rounded-[10px] bg-soft p-[3px] text-[13.5px]">
      {TABS.map((t) => {
        const active = t.href === "/" ? pathname === "/" : pathname.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={`whitespace-nowrap rounded-lg px-3.5 py-1.5 transition-colors ${
              active ? "bg-card font-semibold text-ink shadow-sm" : "text-mute hover:text-ink"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
