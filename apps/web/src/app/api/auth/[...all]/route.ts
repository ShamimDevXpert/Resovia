import { getAuth } from "@resovia/api";
import { toNextJsHandler } from "better-auth/next-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const handlers = toNextJsHandler((req: Request) => getAuth().handler(req));
export const { GET, POST } = handlers;
