"use client";
import { hardNavigate } from "@/lib/navigation";
import { Avatar, AvatarFallback, initials } from "@resovia/ui/primitives/avatar";
import { Button } from "@resovia/ui/primitives/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@resovia/ui/primitives/dropdown-menu";
import { Sheet, SheetContent, SheetTitle } from "@resovia/ui/primitives/sheet";
import {
  BellIcon,
  Building2,
  Check,
  ChevronsUpDown,
  LanguagesIcon,
  LogOut,
  Menu,
  Moon,
  Sun,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useLocale, useT } from "@/i18n/client";
import { setLocale, setProperty, setTenant } from "@/lib/actions";
import { authClient } from "@/lib/auth-client";
import { Breadcrumbs } from "./breadcrumbs";
import { CommandMenu } from "./command-menu";
import type { NavGroup } from "./nav";
import { Logo, SidebarNav } from "./sidebar";

export type TopbarProps = {
  groups: NavGroup[];
  user: { name: string; email: string; phoneNumber: string | null };
  role: string;
  tenants: { tenantId: string; tenantName: string }[];
  currentTenantId: string;
  properties: { id: string; name: string }[];
  currentPropertyId: string | null;
};

export function Topbar(props: TopbarProps) {
  const t = useT();
  const [mobileOpen, setMobileOpen] = useState(false);
  return (
    <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur lg:px-6">
      <Button
        variant="ghost"
        size="icon-sm"
        className="lg:hidden"
        aria-label={t("shell.menu")}
        onClick={() => setMobileOpen(true)}
      >
        <Menu />
      </Button>
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left">
          <SheetTitle className="sr-only">{t("shell.menu")}</SheetTitle>
          <div className="flex h-16 items-center border-b px-4">
            <Logo />
          </div>
          <div className="flex-1 overflow-y-auto">
            <SidebarNav
              groups={props.groups}
              collapsed={false}
              mode="expandable"
              onNavigate={() => setMobileOpen(false)}
            />
          </div>
        </SheetContent>
      </Sheet>

      <div className="hidden min-w-0 md:block">
        <Breadcrumbs groups={props.groups} />
      </div>
      <div className="flex flex-1 justify-end md:justify-center">
        <CommandMenu groups={props.groups} />
      </div>
      <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
        <PropertySwitcher {...props} />
        <LocaleSwitch />
        <ThemeToggle />
        <Notifications />
        <UserMenu user={props.user} role={props.role} />
      </div>
    </header>
  );
}

function PropertySwitcher({
  tenants,
  currentTenantId,
  properties,
  currentPropertyId,
}: TopbarProps) {
  const t = useT();
  const router = useRouter();
  const [pending, start] = useTransition();
  const current = properties.find((p) => p.id === currentPropertyId) ?? properties[0];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="max-w-32 gap-2 sm:max-w-56"
          disabled={pending}
          data-testid="property-switcher"
        >
          <Building2 />
          <span className="truncate">{current?.name ?? "—"}</span>
          <ChevronsUpDown className="opacity-50" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel>{t("shell.property")}</DropdownMenuLabel>
        {properties.map((p) => (
          <DropdownMenuItem
            key={p.id}
            onSelect={() =>
              start(async () => {
                await setProperty(p.id);
                router.refresh();
              })
            }
          >
            <span className="flex-1 truncate">{p.name}</span>
            {p.id === current?.id && <Check />}
          </DropdownMenuItem>
        ))}
        {tenants.length > 1 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t("shell.business")}</DropdownMenuLabel>
            {tenants.map((tn) => (
              <DropdownMenuItem
                key={tn.tenantId}
                onSelect={() =>
                  start(async () => {
                    await setTenant(tn.tenantId);
                    router.refresh();
                  })
                }
              >
                <span className="flex-1 truncate">{tn.tenantName}</span>
                {tn.tenantId === currentTenantId && <Check />}
              </DropdownMenuItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LocaleSwitch() {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={t("shell.language")}
          disabled={pending}
          data-testid="locale-switch"
        >
          <LanguagesIcon />
          <span className="hidden text-xs font-semibold uppercase sm:inline">
            {locale === "bn" ? "বাং" : "EN"}
          </span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={locale}
          onValueChange={(v) =>
            start(async () => {
              await setLocale(v);
              router.refresh();
            })
          }
        >
          <DropdownMenuRadioItem value="en">English</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="bn">বাংলা</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ThemeToggle() {
  const t = useT();
  const toggle = () => {
    const dark = document.documentElement.classList.toggle("dark");
    localStorage.theme = dark ? "dark" : "light";
  };
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="hidden sm:inline-flex"
      aria-label={t("shell.theme")}
      onClick={toggle}
    >
      <Sun className="dark:hidden" />
      <Moon className="hidden dark:block" />
    </Button>
  );
}

function Notifications() {
  const t = useT();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={t("shell.notifications")}>
          <BellIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>{t("shell.notifications")}</DropdownMenuLabel>
        <div className="px-2 py-6 text-center text-sm text-muted-foreground">
          {t("shell.noNotifications")}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function UserMenu({ user, role }: { user: TopbarProps["user"]; role: string }) {
  const t = useT();
  const router = useRouter();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="ml-1 rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          aria-label={user.name}
          data-testid="user-menu"
        >
          <Avatar className="size-8">
            <AvatarFallback>{initials(user.name)}</AvatarFallback>
          </Avatar>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <div className="px-2 py-1.5">
          <div className="truncate text-sm font-medium">{user.name}</div>
          <div className="truncate text-xs text-muted-foreground">
            {user.phoneNumber ?? user.email}
          </div>
          <div className="mt-1 text-xs text-muted-foreground capitalize">
            {role.replace("_", " ")}
          </div>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => router.push("/settings/team")}>
          {t("shell.profile")}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={async () => {
            await authClient.signOut();
            hardNavigate("/sign-in");
          }}
        >
          <LogOut />
          {t("shell.signOut")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
