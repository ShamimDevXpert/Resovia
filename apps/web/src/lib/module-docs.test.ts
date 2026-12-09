import { MODULES } from "@resovia/core";
import { describe, expect, it } from "vitest";
import { docFile, llmsFullTxt, llmsTxt, moduleMarkdown } from "./module-docs";

describe("llms.txt", () => {
  it("starts with an H1 and a blockquote summary, and links every public module doc", () => {
    const txt = llmsTxt();
    expect(txt.startsWith("# Resovia\n\n> ")).toBe(true);
    for (const m of MODULES.filter((x) => !x.platformOnly))
      expect(txt).toContain(`/docs/modules/${m.id}.md`);
    expect(txt).not.toContain("/docs/modules/admin.md");
  });

  it("module docs list every tab and the cheapest plan", () => {
    const md = moduleMarkdown(MODULES.find((m) => m.id === "restaurant")!);
    expect(md).toContain("# Restaurant & Bar");
    expect(md).toContain("Business and above");
    expect(md).toContain("/restaurant/pos");
  });

  it("serves the written guide under the registry header, and guides with no module too", () => {
    const md = moduleMarkdown(MODULES.find((m) => m.id === "housekeeping")!);
    expect(md).not.toContain("A detailed guide is on the way");
    expect(md.match(/^# /gm)).toHaveLength(1);
    expect(docFile("marketplace")).toContain("# ");
    expect(docFile("admin")).toBeNull();
    expect(docFile("nope")).toBeNull();
    const full = llmsFullTxt();
    expect(full).toContain("/docs/modules/marketplace.md");
    expect(full).not.toContain("# Platform Admin");
  });
});
