import { docFile, docFileIds } from "@/lib/module-docs";

export const dynamic = "force-static";

export function generateStaticParams() {
  return docFileIds().map((id) => ({ file: `${id}.md` }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  const md = file.endsWith(".md") ? docFile(file.replace(/\.md$/, "")) : null;
  if (!md) return new Response("Not found", { status: 404 });
  return new Response(md, { headers: { "content-type": "text/markdown; charset=utf-8" } });
}
