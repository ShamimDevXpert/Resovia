"use client";
import { Input } from "@resovia/ui";
import { FileText, Search } from "lucide-react";
import * as React from "react";
import { useT } from "@/i18n/client";

type Hit = { module: string; title: string; href: string; excerpt: string };

/** Search the guides as you type (the same index Resovia AI uses for "how do I…"). */
export function DocsSearch() {
  const t = useT();
  const [q, setQ] = React.useState("");
  const [hits, setHits] = React.useState<Hit[] | null>(null);
  React.useEffect(() => {
    const query = q.trim();
    if (query.length < 2) return setHits(null);
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/v1/help/docs/search?q=${encodeURIComponent(query)}`, {
          signal: ctrl.signal,
        });
        if (res.ok) setHits(((await res.json()) as { results: Hit[] }).results);
      } catch {
        /* typing again retries */
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [q]);
  return (
    <div className="flex flex-col gap-3">
      <label className="relative block">
        <span className="sr-only">{t("helpDocs.search")}</span>
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("helpDocs.placeholder")}
          className="pl-9"
        />
      </label>
      {hits && (
        <ul
          className="flex flex-col divide-y rounded-2xl border bg-card"
          data-testid="docs-results"
        >
          {hits.length === 0 ? (
            <li className="p-4 text-sm text-muted-foreground">{t("helpDocs.noResults")}</li>
          ) : (
            hits.map((h) => (
              <li key={h.href}>
                <a
                  href={h.href}
                  target="_blank"
                  rel="noreferrer"
                  className="flex gap-3 p-4 hover:bg-muted/50"
                >
                  <FileText className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="text-sm font-medium">{h.title}</span>
                    <span className="line-clamp-2 text-sm text-muted-foreground">{h.excerpt}</span>
                  </span>
                </a>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
