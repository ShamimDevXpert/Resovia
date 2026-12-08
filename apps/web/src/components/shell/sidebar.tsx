"use client";
import { cn } from "@resovia/ui";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@resovia/ui/primitives/tooltip";
import {
  ChevronDown,
  ListTree,
  LockIcon,
  PanelLeftClose,
  PanelLeftOpen,
  Rows3,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useT } from "@/i18n/client";
import { ModuleIcon } from "../icon";
import type { NavGroup, NavItem } from "./nav";

export type SidebarMode = "flat" | "expandable";

function usePersisted<T extends string>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    const stored = localStorage.getItem(key) as T | null;
    if (stored) setValue(stored);
  }, [key]);
  return [
    value,
    (v: T) => {
      setValue(v);
      localStorage.setItem(key, v);
    },
  ];
}

export function SidebarNav({
  groups,
  collapsed,
  mode,
  onNavigate,
}: {
  groups: NavGroup[];
  collapsed: boolean;
  mode: SidebarMode;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  return (
    <TooltipProvider delayDuration={200}>
      <nav aria-label="Modules" className="flex flex-col gap-4 px-2 py-3">
        {groups.map((g) => (
          <div key={g.id} className="flex flex-col gap-0.5">
            {!collapsed && (
              <div className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
                {g.label}
              </div>
            )}
            {g.items.map((item) => (
              <NavLink
                key={item.id}
                item={item}
                collapsed={collapsed}
                mode={mode}
                pathname={pathname}
                onNavigate={onNavigate}
              />
            ))}
          </div>
        ))}
      </nav>
    </TooltipProvider>
  );
}

function NavLink({
  item,
  collapsed,
  mode,
  pathname,
  onNavigate,
}: {
  item: NavItem;
  collapsed: boolean;
  mode: SidebarMode;
  pathname: string;
  onNavigate?: () => void;
}) {
  const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
  const [open, setOpen] = useState(active);
  const showChildren = mode === "expandable" && !collapsed && item.tabs.length > 1 && !item.locked;

  const link = (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      data-locked={item.locked || undefined}
      className={cn(
        "group flex h-9 items-center gap-2.5 rounded-lg px-2 text-sm font-medium transition-colors",
        active
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : "text-sidebar-foreground hover:bg-muted",
        item.locked && "text-muted-foreground",
        collapsed && "justify-center px-0",
      )}
    >
      <ModuleIcon name={item.icon} className="size-[18px] shrink-0" />
      {!collapsed && <span className="truncate">{item.label}</span>}
      {!collapsed && item.locked && (
        <span className="ml-auto inline-flex items-center gap-1 rounded-md bg-accent/25 px-1.5 py-0.5 text-[10px] font-semibold text-accent-foreground dark:text-accent">
          <LockIcon className="size-2.5" />
          {item.lockPlan}
        </span>
      )}
    </Link>
  );

  return (
    <div>
      <div className="flex items-center">
        <div className="min-w-0 flex-1">
          {collapsed ? (
            <Tooltip>
              <TooltipTrigger asChild>{link}</TooltipTrigger>
              <TooltipContent side="right">
                {item.label}
                {item.locked && ` · ${item.lockPlan}`}
              </TooltipContent>
            </Tooltip>
          ) : (
            link
          )}
        </div>
        {showChildren && (
          <button
            type="button"
            aria-label={`${open ? "Collapse" : "Expand"} ${item.label}`}
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="ml-0.5 rounded-md p-1.5 text-muted-foreground hover:bg-muted"
          >
            <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
          </button>
        )}
      </div>
      {showChildren && open && (
        <div className="mt-0.5 ml-[22px] flex flex-col border-l pl-2">
          {item.tabs.map((tab) => {
            const tabActive = pathname === tab.href;
            return (
              <Link
                key={tab.slug}
                href={tab.href}
                onClick={onNavigate}
                aria-current={tabActive ? "page" : undefined}
                className={cn(
                  "rounded-md px-2 py-1.5 text-[13px] hover:bg-muted",
                  tabActive ? "font-medium text-foreground" : "text-muted-foreground",
                )}
              >
                {tab.label}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function Sidebar({ groups }: { groups: NavGroup[] }) {
  const t = useT();
  const [collapsed, setCollapsed] = usePersisted<"0" | "1">("sidebar.collapsed", "0");
  const [mode, setMode] = usePersisted<SidebarMode>("sidebar.mode", "flat");
  const isCollapsed = collapsed === "1";
  return (
    <aside
      data-collapsed={isCollapsed}
      className={cn(
        "sticky top-0 hidden h-dvh shrink-0 flex-col border-r bg-sidebar transition-[width] lg:flex",
        isCollapsed ? "w-[68px]" : "w-64",
      )}
    >
      <div
        className={cn(
          "flex h-16 items-center gap-2 border-b px-4",
          isCollapsed && "justify-center px-0",
        )}
      >
        <Logo compact={isCollapsed} />
      </div>
      <div className="flex-1 overflow-y-auto">
        <SidebarNav groups={groups} collapsed={isCollapsed} mode={mode} />
      </div>
      <div className={cn("flex items-center gap-1 border-t p-2", isCollapsed && "flex-col")}>
        {!isCollapsed && (
          <div
            className="flex flex-1 rounded-lg bg-muted p-0.5 text-xs"
            role="group"
            aria-label="Sidebar style"
          >
            {(["flat", "expandable"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className={cn(
                  "flex flex-1 items-center justify-center gap-1 rounded-md py-1.5",
                  mode === m ? "bg-card font-medium shadow-xs" : "text-muted-foreground",
                )}
              >
                {m === "flat" ? <Rows3 className="size-3.5" /> : <ListTree className="size-3.5" />}
                {m === "flat" ? t("shell.flat") : t("shell.expandable")}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          onClick={() => setCollapsed(isCollapsed ? "0" : "1")}
          aria-label={isCollapsed ? t("shell.expand") : t("shell.collapse")}
          className="rounded-lg p-2 text-muted-foreground hover:bg-muted"
        >
          {isCollapsed ? (
            <PanelLeftOpen className="size-4" />
          ) : (
            <PanelLeftClose className="size-4" />
          )}
        </button>
      </div>
    </aside>
  );
}

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/dashboard" className="flex items-center gap-2 font-semibold tracking-tight">
      <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <svg
          viewBox="0 0 24 24"
          className="size-4.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          aria-hidden
        >
          <path d="M6 19V5h6.5a4 4 0 0 1 0 8H6m6.5 0L18 19" />
        </svg>
      </span>
      {!compact && <span className="text-lg">Resovia</span>}
    </Link>
  );
}
