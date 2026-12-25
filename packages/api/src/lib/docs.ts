import { findModule } from "@resovia/core";
import { MODULE_DOCS, type ModuleDoc } from "../generated/module-docs";

/** The how-to guides people and Resovia AI may read: platform-only guides stay internal. */
export const PUBLIC_MODULE_DOCS: readonly ModuleDoc[] = MODULE_DOCS.filter(
  (d) => !findModule(d.id)?.platformOnly,
);

export const findModuleDoc = (id: string) => PUBLIC_MODULE_DOCS.find((d) => d.id === id) ?? null;
