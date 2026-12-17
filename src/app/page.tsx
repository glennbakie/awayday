"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

interface VisitedTournamentRecord {
  slug: string;
  teamName?: string;
  tournamentName?: string;
  city?: string;
  dates?: string;
  startDate?: string | null;
  endDate?: string | null;
  updatedAt?: number;
}

interface SavedSquadSheet {
  slug: string;
  teamName?: string;
  tournamentName?: string;
  location?: string;
  dates?: string;
  nextGameTipOffMs?: number | null;
  lastVisitedMs?: number;
}

interface CandidateTournament {
  slug: string;
  startMs: number | null;
  endMs: number | null;
  nextGameTipOffMs: number | null;
  updatedAt: number;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

function parseIsoDayStartMs(iso?: string | null): number | null {
  if (!iso || typeof iso !== "string") return null;
  const trimmed = iso.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const ms = new Date(`${trimmed}T00:00:00`).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function parseIsoDayEndMs(iso?: string | null): number | null {
  if (!iso || typeof iso !== "string") return null;
  const trimmed = iso.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const ms = new Date(`${trimmed}T23:59:59`).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function readDeletedAndArchivedSlugs(): Set<string> {
  const excluded = new Set<string>(["test-team"]);
  try {
    const rawDeleted = localStorage.getItem("awayday_deleted_slugs");
    if (rawDeleted) {
      const parsed = JSON.parse(rawDeleted);
      if (Array.isArray(parsed)) {
        for (const s of parsed) {
          if (typeof s === "string" && s.trim()) excluded.add(s.trim());
        }
      }
    }
  } catch {
    // Ignore malformed deleted list
  }
  try {
    const rawArchived = localStorage.getItem("awayday_archived_slugs");
    if (rawArchived) {
      const parsed = JSON.parse(rawArchived);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [slug, val] of Object.entries(parsed)) {
          if (val) excluded.add(slug.trim());
        }
      }
    }
  } catch {
    // Ignore malformed archived map
  }
  return excluded;
}

function readLastSlugCookie(excluded: Set<string>): string | null {
  try {
    const match = document.cookie.match(/(?:^|;\s*)awayday_last_slug=([^;]+)/);
    if (!match?.[1]) return null;
    const decoded = decodeURIComponent(match[1]).trim();
    if (!decoded || excluded.has(decoded)) return null;
    return decoded;
  } catch {
    return null;
  }
}

function resolveBestActiveTournamentSlug(now: number): string | null {
  const excluded = readDeletedAndArchivedSlugs();
  const bySlug = new Map<string, CandidateTournament>();

  const upsert = (slug: string, partial: Partial<CandidateTournament>) => {
    const clean = slug.trim();
    if (!clean || excluded.has(clean)) return;
    const prev = bySlug.get(clean);
    bySlug.set(clean, {
      slug: clean,
      startMs: partial.startMs ?? prev?.startMs ?? null,
      endMs: partial.endMs ?? prev?.endMs ?? null,
      nextGameTipOffMs: partial.nextGameTipOffMs ?? prev?.nextGameTipOffMs ?? null,
      updatedAt: Math.max(partial.updatedAt ?? 0, prev?.updatedAt ?? 0),
    });
  };

  // 1. Primary source: awayday_visited_tournaments_v1
  try {
    const rawVisited = localStorage.getItem("awayday_visited_tournaments_v1");
    if (rawVisited) {
      const parsed = JSON.parse(rawVisited);
      if (Array.isArray(parsed)) {
        for (const item of parsed as VisitedTournamentRecord[]) {
          if (!item || typeof item.slug !== "string") continue;
          upsert(item.slug, {
            startMs: parseIsoDayStartMs(item.startDate),
            endMs: parseIsoDayEndMs(item.endDate || item.startDate),
            updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : 0,
          });
        }
      }
    }
  } catch {
    // Ignore malformed visited list
  }

  // 2. Saved sheets (includes nextGameTipOffMs and lastVisitedMs)
  try {
    const rawSheets = localStorage.getItem("awayday_saved_sheets");
    if (rawSheets) {
      const parsed = JSON.parse(rawSheets);
      if (Array.isArray(parsed)) {
        for (const sheet of parsed as SavedSquadSheet[]) {
          if (!sheet || typeof sheet.slug !== "string") continue;
          upsert(sheet.slug, {
            nextGameTipOffMs:
              typeof sheet.nextGameTipOffMs === "number" ? sheet.nextGameTipOffMs : null,
            updatedAt: typeof sheet.lastVisitedMs === "number" ? sheet.lastVisitedMs : 0,
          });
        }
      }
    }
  } catch {
    // Ignore malformed saved sheets
  }

  // 3. Locally owned / created tournaments (awayday_admin_slugs)
  try {
    const rawAdminSlugs = localStorage.getItem("awayday_admin_slugs");
    if (rawAdminSlugs) {
      const parsed = JSON.parse(rawAdminSlugs);
      if (Array.isArray(parsed)) {
        for (const slug of parsed) {
          if (typeof slug === "string" && slug.trim()) {
            upsert(slug, { updatedAt: 1 });
          }
        }
      }
    }
  } catch {
    // Ignore malformed admin slugs
  }

  const expiryCutoff = now - SEVEN_DAYS_MS;

  // Filter out expired trips where endDate is more than 7 days in the past
  const activeCandidates = Array.from(bySlug.values()).filter((item) => {
    if (item.endMs !== null && item.endMs < expiryCutoff) {
      return false;
    }
    return true;
  });

  if (activeCandidates.length === 0) {
    // Fallback to awayday_last_slug in localStorage, then first-party cookie (for isolated iOS PWA storage)
    try {
      const localLast = localStorage.getItem("awayday_last_slug")?.trim();
      if (localLast && !excluded.has(localLast)) {
        return localLast;
      }
    } catch {
      // Ignore storage access errors
    }
    return readLastSlugCookie(excluded);
  }

  // Sort by closest active/upcoming tournament (startDate / nextGameTipOffMs), then most recently updated
  activeCandidates.sort((a, b) => {
    const aStart = a.startMs ?? a.nextGameTipOffMs;
    const bStart = b.startMs ?? b.nextGameTipOffMs;

    const aIsActiveOrUpcoming =
      (a.endMs !== null && a.endMs >= now) ||
      (aStart !== null && aStart >= now - ONE_DAY_MS);
    const bIsActiveOrUpcoming =
      (b.endMs !== null && b.endMs >= now) ||
      (bStart !== null && bStart >= now - ONE_DAY_MS);

    if (aIsActiveOrUpcoming !== bIsActiveOrUpcoming) {
      return aIsActiveOrUpcoming ? -1 : 1;
    }

    if (aIsActiveOrUpcoming && bIsActiveOrUpcoming && aStart !== null && bStart !== null) {
      const aDist = Math.abs(aStart - now);
      const bDist = Math.abs(bStart - now);
      if (aDist !== bDist) return aDist - bDist;
    }

    return b.updatedAt - a.updatedAt;
  });

  return activeCandidates[0]?.slug || null;
}

export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    try {
      const sp = new URLSearchParams(window.location.search);

      // Explicit home/create navigation bypasses PWA auto-redirect
      if (sp.get("home") === "1" || sp.get("new") === "1") {
        router.replace("/claim");
        return;
      }

      const isStandalonePwa =
        window.matchMedia("(display-mode: standalone)").matches ||
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true ||
        sp.get("source") === "pwa";

      if (isStandalonePwa) {
        const targetSlug = resolveBestActiveTournamentSlug(Date.now());
        if (targetSlug) {
          router.replace(`/t/${encodeURIComponent(targetSlug)}`);
          return;
        }
        router.replace("/claim?source=pwa");
        return;
      }
    } catch {
      // Ignore storage / matchMedia errors
    }

    router.replace("/claim");
  }, [router]);

  return (
    <div className="min-h-screen bg-[#F8F7F3] text-[#0B192C] flex items-center justify-center text-xs font-black">
      Loading AwayDay...
    </div>
  );
}
