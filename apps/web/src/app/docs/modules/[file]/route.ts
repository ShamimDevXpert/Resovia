import { findModule } from "@resovia/core";
import { moduleMarkdown, publicModules } from "@/lib/module-docs";

export const dynamic = "force-static";

export function generateStaticParams() {
  return publicModules().map((m) => ({ file: `${m.id}.md` }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const mod = findModule(file.replace(/\.md$/, ""));
  if (!mod || mod.platformOnly || !file.endsWith(".md"))
    return new Response("Not found", { status: 404 });
  return new Response(moduleMarkdown(mod), {
    headers: { "content-type": "text/markdown; charset=utf-8" },
  });
}
