"use client";
import { cn } from "@resovia/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@resovia/ui/primitives/dropdown-menu";
import { ChevronDownIcon } from "lucide-react";
import Link from "next/link";

const MAIN = ["overview", "people", "attendance", "schedule"];

type Tab = { slug: string; label: string; count?: number };

const tabClass = (active: boolean) =>
  cn(
    "inline-flex items-center gap-1.5 border-b-2 px-3 pt-1 pb-2.5 text-sm font-medium whitespace-nowrap transition-colors",
    active
      ? "border-primary text-foreground"
      : "border-transparent text-muted-foreground hover:text-foreground",
  );

const Count = ({ n }: { n?: number }) =>
  n ? <span className="tabular text-xs text-muted-foreground">({n})</span> : null;

/** Overview · People · Attendance · Schedule · More ▾ (Leave, Payroll export, Departments, Roles). */
export function StaffTabs({
  active,
  tabs,
  moreLabel,
  moreCount,
}: {
  active: string;
  tabs: Tab[];
  moreLabel: string;
  moreCount: number;
}) {
  const main = tabs.filter((t) => MAIN.includes(t.slug));
  const more = tabs.filter((t) => !MAIN.includes(t.slug));
  const activeMore = more.find((t) => t.slug === active);
  const leavePending = more.find((t) => t.slug === "leave")?.count ?? 0;
  return (
    <nav aria-label="Sections" className="-mb-px flex gap-1 overflow-x-auto border-b">
      {main.map((tab) => (
        <Link
          key={tab.slug}
          href={`/staff/${tab.slug}`}
          aria-current={tab.slug === active ? "page" : undefined}
          className={tabClass(tab.slug === active)}
        >
          {tab.label}
          <Count n={tab.count} />
        </Link>
      ))}
      <DropdownMenu>
        <DropdownMenuTrigger className={tabClass(Boolean(activeMore))} data-testid="staff-more">
          {activeMore ? activeMore.label : moreLabel}
          {!activeMore && moreCount > 0 && leavePending > 0 && <Count n={leavePending} />}
          <ChevronDownIcon className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {more.map((tab) => (
            <DropdownMenuItem key={tab.slug} asChild>
              <Link
                href={`/staff/${tab.slug}`}
                aria-current={tab.slug === active ? "page" : undefined}
              >
                {tab.label}
                <Count n={tab.count} />
              </Link>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </nav>
  );
}
