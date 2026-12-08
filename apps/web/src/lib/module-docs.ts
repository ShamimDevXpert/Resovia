import {
  cheapestPlanFor,
  MODULE_GROUPS,
  MODULES,
  PLAN_LABELS,
  type ModuleDef,
} from "@resovia/core";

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

/** Markdown for one module, generated from the module registry. */
export function moduleMarkdown(m: ModuleDef): string {
  const group = MODULE_GROUPS.find((g) => g.id === m.group)!;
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
    "## Status",
    "",
    "Navigation, permissions and plan checks are live. Detailed how-to guides are added when the module ships.",
    "",
  ].join("\n");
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
  return [llmsTxt(), ...publicModules().map(moduleMarkdown)].join("\n---\n\n");
}
