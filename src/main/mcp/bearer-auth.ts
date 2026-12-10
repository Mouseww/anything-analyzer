import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Check an `Authorization` header against the configured MCP token without
 * leaking, through response timing, how many leading characters matched.
 * Both sides are hashed first so the comparison is fixed-length.
 */
export function isValidBearer(
  authHeader: string | undefined,
  authToken: string,
): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(
    digest(authHeader ?? ""),
    digest(`Bearer ${authToken}`),
  );
}
