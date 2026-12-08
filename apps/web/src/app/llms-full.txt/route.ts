import { llmsFullTxt } from "@/lib/module-docs";

export const dynamic = "force-static";

export function GET() {
  return new Response(llmsFullTxt(), {
    headers: { "content-type": "text/markdown; charset=utf-8" },
  });
}
