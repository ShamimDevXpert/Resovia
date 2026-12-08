import { ApiError } from "./errors";

type PgLike = { code?: string; constraint?: string; message?: string };

/** Drizzle wraps driver errors; the Postgres error is on `cause`. */
export function pgErrorOf(err: unknown): PgLike | null {
  const outer = err as { cause?: PgLike } & PgLike;
  const inner = outer?.cause ?? outer;
  return inner && typeof inner.code === "string" ? inner : null;
}

/**
 * Turns known constraint violations into API errors. `messages` maps a
 * constraint name to [status, code, message]; anything else is rethrown.
 */
export async function mapConstraintErrors<T>(
  run: () => Promise<T>,
  messages: Record<string, [409 | 422, string, string]>,
): Promise<T> {
  try {
    return await run();
  } catch (err) {
    const pg = pgErrorOf(err);
    const known = pg?.constraint ? messages[pg.constraint] : undefined;
    if (known) throw new ApiError(known[0], known[1], known[2]);
    if (pg?.code === "23503") {
      throw new ApiError(422, "invalid_reference", "A linked record does not exist.");
    }
    throw err;
  }
}
