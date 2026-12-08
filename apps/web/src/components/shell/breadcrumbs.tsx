"use client";
import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useT } from "@/i18n/client";
import type { NavGroup } from "./nav";

export function Breadcrumbs({ groups }: { groups: NavGroup[] }) {
  const t = useT();
  const pathname = usePathname();
  const items = groups.flatMap((g) => g.items.map((i) => ({ ...i, groupLabel: g.label })));
  const mod = items.find((i) => pathname === i.href || pathname.startsWith(`${i.href}/`));
  const tab =
    mod?.tabs.find((tb) => pathname === tb.href || pathname.startsWith(`${tb.href}/`)) ??
    mod?.tabs[0];
  const crumbs = [
    { label: t("shell.home"), href: "/dashboard" },
    ...(mod
      ? [
          { label: mod.groupLabel, href: undefined },
          { label: mod.label, href: mod.href },
        ]
      : []),
    ...(mod && tab ? [{ label: tab.label, href: undefined }] : []),
  ];
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex items-center gap-1 text-sm text-muted-foreground">
        {crumbs.map((c, i) => (
          <li key={i} className="flex items-center gap-1 whitespace-nowrap">
            {i > 0 && <ChevronRight className="size-3.5" />}
            {c.href && i < crumbs.length - 1 ? (
              <Link href={c.href} className="hover:text-foreground">
                {c.label}
              </Link>
            ) : (
              <span className={i === crumbs.length - 1 ? "font-medium text-foreground" : undefined}>
                {c.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
