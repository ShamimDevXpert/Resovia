"use client";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@resovia/ui/primitives/command";
import { LockIcon, SearchIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useT } from "@/i18n/client";
import { ModuleIcon } from "../icon";
import type { NavGroup } from "./nav";

/** Global ⌘K / Ctrl+K search over modules and their tabs. */
export function CommandMenu({ groups }: { groups: NavGroup[] }) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-9 w-9 shrink-0 items-center justify-center gap-2 rounded-lg border bg-card px-0 sm:w-full sm:max-w-md sm:justify-start sm:px-3 text-sm text-muted-foreground shadow-xs hover:bg-muted"
        aria-label={t("shell.search")}
      >
        <SearchIcon className="size-4" />
        <span className="hidden flex-1 text-left sm:inline">{t("shell.searchPlaceholder")}</span>
        <kbd className="hidden rounded border bg-muted px-1.5 font-mono text-[10px] sm:inline">
          ⌘K
        </kbd>
      </button>
      <CommandDialog open={open} onOpenChange={setOpen} title={t("shell.search")}>
        <CommandInput placeholder={t("shell.searchPlaceholder")} />
        <CommandList>
          <CommandEmpty>{t("shell.noResults")}</CommandEmpty>
          {groups.map((g) => (
            <CommandGroup key={g.id} heading={g.label}>
              {g.items.flatMap((item) => [
                <CommandItem
                  key={item.id}
                  value={`${item.label} ${item.id}`}
                  onSelect={() => go(item.href)}
                >
                  <ModuleIcon name={item.icon} />
                  {item.label}
                  {item.locked && (
                    <CommandShortcut className="flex items-center gap-1 tracking-normal">
                      <LockIcon className="size-3" />
                      {item.lockPlan}
                    </CommandShortcut>
                  )}
                </CommandItem>,
                ...(item.locked
                  ? []
                  : item.tabs.map((tab) => (
                      <CommandItem
                        key={tab.href}
                        value={`${item.label} ${tab.label} ${tab.slug}`}
                        onSelect={() => go(tab.href)}
                        className="pl-8 text-muted-foreground"
                      >
                        {item.label} › {tab.label}
                      </CommandItem>
                    ))),
              ])}
            </CommandGroup>
          ))}
        </CommandList>
      </CommandDialog>
    </>
  );
}
