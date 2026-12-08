import { apiApp } from "@/lib/api-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handler = (req: Request) => apiApp().fetch(req);

export {
  handler as DELETE,
  handler as GET,
  handler as OPTIONS,
  handler as PATCH,
  handler as POST,
  handler as PUT,
};
