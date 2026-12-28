import { cn } from "@resovia/ui";

/** Filter pills linking to ?filter=… */
export function FilterPills({
  options,
  active,
  hrefFor,
}: {
  options: { value: string; label: string; count?: number }[];
  active: string;
  hrefFor: (value: string) => string;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <a
          key={o.value}
          href={hrefFor(o.value)}
          aria-current={o.value === active ? "page" : undefined}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors",
            o.value === active
              ? "border-primary bg-primary/10 text-primary"
              : "bg-card text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
          {o.count !== undefined && <span className="tabular text-xs">{o.count}</span>}
        </a>
      ))}
    </div>
  );
}
