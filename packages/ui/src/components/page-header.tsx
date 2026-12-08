import * as React from "react";
import { cn } from "../lib/utils";

export type PageTab = { href: string; label: React.ReactNode; active?: boolean; count?: number };

export type LinkLike = React.ComponentType<{
  href: string;
  className?: string;
  children: React.ReactNode;
  "aria-current"?: "page";
}>;

export type PageHeaderProps = {
  title: React.ReactNode;
  /** Property name or context line. */
  subtitle?: React.ReactNode;
  /** Right-side actions. Keep at most one primary button. */
  actions?: React.ReactNode;
  tabs?: PageTab[];
  /** Router link component (Next's Link). Defaults to <a>. */
  linkComponent?: LinkLike;
  className?: string;
};

const DefaultLink: LinkLike = ({ href, className, children, ...rest }) => (
  <a href={href} className={className} {...rest}>
    {children}
  </a>
);

/** Title, subtitle, underline tabs and actions: the top of every module page. */
export function PageHeader({
  title,
  subtitle,
  actions,
  tabs,
  linkComponent: Link = DefaultLink,
  className,
}: PageHeaderProps) {
  return (
    <header className={cn("flex flex-col gap-4", className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {tabs && tabs.length > 0 && (
        <nav aria-label="Sections" className="-mb-px flex gap-1 overflow-x-auto border-b">
          {tabs.map((tab) => (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={tab.active ? "page" : undefined}
              className={cn(
                "inline-flex items-center gap-1.5 border-b-2 px-3 pt-1 pb-2.5 text-sm font-medium whitespace-nowrap transition-colors",
                tab.active
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {tab.label}
              {tab.count != null && (
                <span className="tabular text-xs text-muted-foreground">({tab.count})</span>
              )}
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}
