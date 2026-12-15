import crypto from "crypto";

function getAdminKeySecret(): string {
  return (
    process.env.AWAYDAY_ADMIN_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    "awayday-co-admin-fallback-secret"
  );
}

export function deriveTournamentAdminKey(
  tournamentIdOrSlug: string,
  slug: string
): string {
  const hmac = crypto
    .createHmac("sha256", getAdminKeySecret())
    .update(`awayday-admin:${tournamentIdOrSlug}:${slug.toLowerCase().trim()}`)
    .digest("base64url");
  return hmac.slice(0, 22);
}

export function verifyTournamentAdminKey(
  candidate: string,
  tournamentIdOrSlug: string,
  slug: string
): boolean {
  const cleanCandidate = (candidate || "").trim();
  if (!cleanCandidate || cleanCandidate.length < 12) return false;
  const expected = deriveTournamentAdminKey(tournamentIdOrSlug, slug);
  const a = Buffer.from(cleanCandidate);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
