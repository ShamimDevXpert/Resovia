import type { Dashboard } from "@resovia/db";

/** The dashboard API response (GET /properties/:id/dashboard). */
export type DashboardData = Dashboard & { user: { name: string } };
