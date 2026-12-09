import {
  cheapestPlanFor,
  findModule,
  MODULE_GROUPS,
  MODULES,
  PLAN_LABELS,
  type ModuleDef,
} from "@resovia/core";
import { findModuleDoc, PUBLIC_MODULE_DOCS } from "@resovia/api";

export const appUrl = () => process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";

export function publicModules(): ModuleDef[] {
  return MODULES.filter((m) => !m.platformOnly);
}

export function moduleDocUrl(m: ModuleDef) {
  return `${appUrl()}/docs/modules/${m.id}.md`;
}

function planLine(m: ModuleDef) {
  return m.feature ? `${PLAN_LABELS[cheapestPlanFor(m.feature)].en} and above` : "Every plan";
}

/** The guide's body without its own H1 (the registry header supplies the title). */
const guideBody = (markdown: string) => markdown.replace(/^# .*\n+/, "").trim();

/**
 * Markdown for one module: the registry header (plan, sections, links), then
 * the how-to guide from docs/modules/<id>.md when there is one. The same
 * guides feed Resovia AI's docs help, so people and the assistant read one text.
 */
export function moduleMarkdown(m: ModuleDef): string {
  const group = MODULE_GROUPS.find((g) => g.id === m.group)!;
  const guide = findModuleDoc(m.id);
  return [
    `# ${m.label.en} (${m.label.bn})`,
    "",
    `> ${m.description}`,
    "",
    `- Group: ${group.label.en}`,
    `- Available on: ${planLine(m)}`,
    `- Open in Resovia: ${appUrl()}${m.href}`,
    "",
    "## Sections",
    "",
    ...m.tabs.map((t) => `- **${t.label.en}** (${t.label.bn}): ${appUrl()}${m.href}/${t.slug}`),
    "",
    ...(guide
      ? [guideBody(guide.markdown), ""]
      : [
          "## Status",
          "",
          "Navigation, permissions and plan checks are live. A detailed guide is on the way.",
          "",
        ]),
  ].join("\n");
}

/** Guides that aren't a module in the app's navigation (marketplace, staff app). */
export function extraGuides() {
  return PUBLIC_MODULE_DOCS.filter((d) => !findModule(d.id));
}

/** Markdown served at /docs/modules/<id>.md, or null. */
export function docFile(id: string): string | null {
  const mod = findModule(id);
  if (mod) return mod.platformOnly ? null : moduleMarkdown(mod);
  const guide = findModuleDoc(id);
  return guide ? `${guide.markdown.trim()}\n` : null;
}

export function docFileIds(): string[] {
  return [...publicModules().map((m) => m.id), ...extraGuides().map((d) => d.id)];
}

/** /llms.txt per https://llmstxt.org: a short index pointing to Markdown docs. */
export function llmsTxt(): string {
  const lines = [
    "# Resovia",
    "",
    "> Every Stay. Every Service. One Platform. Resovia runs hotels, resorts, guesthouses and restaurants in Bangladesh from one platform: HMS web, staff app, guest app, AI assistant and a booking website per property. Money is in Bangladeshi Taka (৳); the app speaks Bangla and English.",
    "",
    "Use these docs to answer questions about Resovia or to help a hotel team fix an issue.",
    "",
  ];
  for (const g of MODULE_GROUPS) {
    const mods = publicModules().filter((m) => m.group === g.id);
    if (!mods.length) continue;
    lines.push(`## ${g.label.en}`, "");
    for (const m of mods) lines.push(`- [${m.label.en}](${moduleDocUrl(m)}): ${m.description}`);
    lines.push("");
  }
  const extra = extraGuides();
  if (extra.length) {
    lines.push("## Guides", "");
    for (const d of extra) {
      const title = d.markdown.match(/^# (.+)$/m)?.[1] ?? d.id;
      lines.push(`- [${title}](${appUrl()}/docs/modules/${d.id}.md)`);
    }
    lines.push("");
  }
  lines.push(
    "## Optional",
    "",
    `- [All module docs in one file](${appUrl()}/llms-full.txt)`,
    `- [API reference (OpenAPI 3.1)](${appUrl()}/api/v1/openapi.json)`,
    "",
  );
  return lines.join("\n");
}

export function llmsFullTxt(): string {
  return [
    llmsTxt(),
    ...publicModules().map(moduleMarkdown),
    ...extraGuides().map((d) => `${d.markdown.trim()}\n`),
  ].join("\n---\n\n");
}
