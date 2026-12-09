import { functions, inngest } from "@resovia/api/jobs";
import { serve } from "inngest/next";

/**
 * Inngest calls this endpoint to run background jobs (night audit scheduler and
 * per-property audits). In production every request is signed with
 * INNGEST_SIGNING_KEY; locally the Inngest dev server calls it (INNGEST_DEV=1).
 */
export const { GET, POST, PUT } = serve({ client: inngest, functions });

// A night audit for a large property can take a while.
export const maxDuration = 300;
