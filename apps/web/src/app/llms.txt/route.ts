import { llmsTxt } from "@/lib/module-docs";

export const dynamic = "force-static";

export function GET() {
  return new Response(llmsTxt(), { headers: { "content-type": "text/markdown; charset=utf-8" } });
}
