import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { generateContentWithAutoModel } from "@/lib/gemini-model";
import {
  buildTravelRouteKey,
  calibrateHighwayDurationMinutes,
  CORRIDOR_ROUTE_VERSION,
  formatDurationMinutes,
  resolveCanonicalCorridor,
  sanitizeDynamicTravelRoute,
  type DynamicPitStop,
  type DynamicTravelRoutePayload,
} from "@/lib/corridor-engine";

export const maxDuration = 60;

const TRAVEL_ROUTE_ALERT_TITLE = "__awayday_travel_route__";
const NOMINATIM_USER_AGENT = "AwayDay-Travel-Planner/1.0";

function getSupabaseServerClient() {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const supabaseUrl = rawUrl.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    "";
  if (!supabaseUrl || !key) return null;
  return createClient(supabaseUrl, key, { auth: { persistSession: false } });
}

async function resolveTournamentIdBySlug(
  dbClient: SupabaseClient<any>,
  slug: string
): Promise<string | null> {
  const cleanSlug = slug.trim();
  if (!cleanSlug) return null;

  const { data: shareRow } = await dbClient
    .from("tournaments")
    .select("id")
    .eq("share_slug", cleanSlug)
    .maybeSingle();
  if (shareRow?.id) return String(shareRow.id);

  const { data: slugRow } = await dbClient
    .from("tournaments")
    .select("id")
    .eq("slug", cleanSlug)
    .maybeSingle();
  if (slugRow?.id) return String(slugRow.id);

  const { data: tripRow } = await dbClient
    .from("team_trips")
    .select("tournament_id")
    .eq("share_slug", cleanSlug)
    .maybeSingle();
  if (tripRow?.tournament_id) return String(tripRow.tournament_id);

  return null;
}

interface StoredTravelRoutesMap {
  routes: Record<string, DynamicTravelRoutePayload>;
}

async function readCachedTravelRouteFromSupabase(
  slug: string,
  routeKey: string
): Promise<DynamicTravelRoutePayload | null> {
  try {
    const dbClient = getSupabaseServerClient();
    if (!dbClient) return null;

    const tournamentId = await resolveTournamentIdBySlug(dbClient, slug);
    if (!tournamentId) return null;

    const { data: row } = await dbClient
      .from("venue_alerts")
      .select("content")
      .eq("tournament_id", tournamentId)
      .eq("title", TRAVEL_ROUTE_ALERT_TITLE)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!row?.content) return null;
    const parsed = JSON.parse(row.content) as Partial<StoredTravelRoutesMap> &
      Partial<DynamicTravelRoutePayload>;

    const candidate =
      parsed.routes && typeof parsed.routes === "object"
        ? parsed.routes[routeKey]
        : parsed.key === routeKey
          ? (parsed as DynamicTravelRoutePayload)
          : null;

    if (
      candidate &&
      typeof candidate.routeSummary === "string" &&
      candidate.routeSummary.trim() &&
      Number.isFinite(candidate.distanceKm) &&
      candidate.distanceKm > 0 &&
      Number.isFinite(candidate.durationMinutes) &&
      candidate.durationMinutes > 0
    ) {
      return candidate;
    }

    return null;
  } catch {
    return null;
  }
}

async function saveTravelRouteToSupabase(
  slug: string,
  routeKey: string,
  payload: DynamicTravelRoutePayload
): Promise<boolean> {
  try {
    const dbClient = getSupabaseServerClient();
    if (!dbClient) return false;

    const tournamentId = await resolveTournamentIdBySlug(dbClient, slug);
    if (!tournamentId) return false;

    let existingRoutes: Record<string, DynamicTravelRoutePayload> = {};
    const { data: existingRow } = await dbClient
      .from("venue_alerts")
      .select("content")
      .eq("tournament_id", tournamentId)
      .eq("title", TRAVEL_ROUTE_ALERT_TITLE)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existingRow?.content) {
      try {
        const parsed = JSON.parse(existingRow.content) as Partial<StoredTravelRoutesMap>;
        if (parsed.routes && typeof parsed.routes === "object") {
          existingRoutes = parsed.routes;
        }
      } catch {
        // Ignore malformed cache row
      }
    }

    const mergedRoutes: Record<string, DynamicTravelRoutePayload> = {
      ...existingRoutes,
      [routeKey]: payload,
    };

    // Keep the 25 most recently updated routes per tournament slug
    const entries = Object.entries(mergedRoutes).sort((a, b) =>
      String(b[1]?.updatedAt || "").localeCompare(String(a[1]?.updatedAt || ""))
    );
    const trimmedRoutes = Object.fromEntries(entries.slice(0, 25));

    await dbClient
      .from("venue_alerts")
      .delete()
      .eq("tournament_id", tournamentId)
      .eq("title", TRAVEL_ROUTE_ALERT_TITLE);

    const { error } = await dbClient.from("venue_alerts").insert({
      tournament_id: tournamentId,
      alert_type: "note",
      title: TRAVEL_ROUTE_ALERT_TITLE,
      content: JSON.stringify({ routes: trimmedRoutes } satisfies StoredTravelRoutesMap),
      author: "system",
      upvotes: 0,
    });

    return !error;
  } catch {
    return false;
  }
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 7000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

interface GeoCoords {
  lat: number;
  lon: number;
  displayName: string;
}

async function geocodeNominatim(rawQuery: string): Promise<GeoCoords | null> {
  const cleaned = rawQuery.trim();
  if (!cleaned) return null;

  const tryQuery = async (q: string): Promise<GeoCoords | null> => {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`;
      const res = await fetchWithTimeout(
        url,
        {
          headers: {
            "User-Agent": NOMINATIM_USER_AGENT,
            Accept: "application/json",
          },
          cache: "no-store",
        },
        6000
      );
      if (!res.ok) return null;
      const data = (await res.json()) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
      }>;
      const first = Array.isArray(data) ? data[0] : null;
      if (!first?.lat || !first?.lon) return null;
      const lat = Number.parseFloat(first.lat);
      const lon = Number.parseFloat(first.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
      return { lat, lon, displayName: first.display_name || q };
    } catch {
      return null;
    }
  };

  const direct = await tryQuery(cleaned);
  if (direct) return direct;

  // Fallback: if a venue name or street prefix failed to geocode, retry with the city/region portion
  const parts = cleaned
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    const cityFallback = parts.slice(-2).join(", ");
    if (cityFallback.toLowerCase() !== cleaned.toLowerCase()) {
      return await tryQuery(cityFallback);
    }
  }
  return null;
}

interface OsrmMetrics {
  distanceKm: number;
  durationMinutes: number;
}

async function fetchOsrmDrivingRoute(
  origin: GeoCoords,
  destination: GeoCoords
): Promise<OsrmMetrics | null> {
  const baseUrl = `https://router.project-osrm.org/route/v1/driving/${origin.lon},${origin.lat};${destination.lon},${destination.lat}`;
  const candidateUrls = [
    `${baseUrl}?overview=false&alternatives=false&exclude=toll`,
    `${baseUrl}?overview=false&alternatives=false`,
  ];

  for (const url of candidateUrls) {
    try {
      const res = await fetchWithTimeout(
        url,
        {
          headers: {
            "User-Agent": NOMINATIM_USER_AGENT,
            Accept: "application/json",
          },
          cache: "no-store",
        },
        7500
      );
      if (!res.ok) continue;
      const data = (await res.json()) as {
        code?: string;
        routes?: Array<{ distance?: number; duration?: number }>;
      };
      if (data?.code && data.code !== "Ok") continue;
      const validRoutes = (Array.isArray(data?.routes) ? data.routes : []).filter(
        (r) =>
          typeof r?.distance === "number" &&
          typeof r?.duration === "number" &&
          r.distance > 0 &&
          r.duration > 0
      );
      if (validRoutes.length === 0) continue;

      // Always pick the fastest direct primary motorway route (shortest duration)
      const fastestRoute = validRoutes.sort(
        (a, b) => (a.duration ?? Infinity) - (b.duration ?? Infinity)
      )[0];
      const distanceKm = Math.max(1, Math.round((fastestRoute.distance ?? 0) / 1000));
      const rawDurationMinutes = Math.max(5, Math.round((fastestRoute.duration ?? 0) / 60));
      return {
        distanceKm,
        durationMinutes: calibrateHighwayDurationMinutes(distanceKm, rawDurationMinutes),
      };
    } catch {
      continue;
    }
  }
  return null;
}

async function generateCorridorWithGemini(params: {
  origin: string;
  destination: string;
  destinationName?: string;
  osrm: OsrmMetrics | null;
}): Promise<{
  routeSummary: string;
  distanceKm: number;
  durationMinutes: number;
  pitStops: DynamicPitStop[];
} | null> {
  const apiKey =
    process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) return null;

  const { origin, destination, destinationName, osrm } = params;
  const canonicalCorridor = resolveCanonicalCorridor(origin, destination);
  const durationContext = osrm
    ? `Exact real-world driving distance: ${osrm.distanceKm} km. Exact real-world driving duration: ${osrm.durationMinutes} minutes.`
    : `OSRM routing was unavailable — provide an accurate real-world driving distanceKm (in kilometers) and durationMinutes (in minutes) for standard toll-free primary highway driving between origin and destination.`;

  const stopCountGuidance =
    osrm && osrm.durationMinutes < 75
      ? "Because this is a short drive under 75 minutes, return 0 to 1 optional quick coffee/fuel pit stop."
      : osrm && osrm.durationMinutes < 135
        ? "Because this is a 1.5–2 hour drive, return 1 to 2 real midpoint highway pit stops."
        : "Return 3 to 4 real, geographically well-spaced highway rest/coffee/food/gas pit stops along the ACTUAL direct toll-free primary highway route in chronological order from origin to destination.";

  const canonicalGuidance = canonicalCorridor
    ? `- MANDATORY PRIMARY CORRIDOR: You MUST use "${canonicalCorridor.routeSummary}" as the routeSummary and ONLY select pit stops located directly on this primary toll-free highway corridor. NEVER route via secondary rural/county roads or toll roads.`
    : "";

  const prompt = `You are a North American sports-team travel corridor planner (Canada & USA).
Generate the fastest, most direct TOLL-FREE primary highway driving corridor plan for a youth/varsity sports team traveling by car/SUV.

Origin: ${origin}
Destination: ${destination}${destinationName ? ` (${destinationName})` : ""}
${durationContext}

CRITICAL RULES:
- ALWAYS use the fastest, most direct TOLL-FREE primary motorway/highway corridor between ${origin} and ${destination}.
- NEVER route via toll highways (such as Hwy 407 ETR or Autoroute 30 toll bridge) and NEVER detour onto secondary rural roads or off-corridor towns (for example: Ottawa ↔ Montreal MUST use "Hwy 417 E → A-40 E" / "A-40 W → Hwy 417 W", NEVER A-20 E or Vankleek Hill; Toronto/GTA ↔ Ottawa MUST use "Hwy 401 E → Hwy 416 N" / "Hwy 416 S → Hwy 401 W", NEVER Hwy 407 ETR).
${canonicalGuidance}
- routeSummary: concise primary toll-free highway route summary (e.g., "Hwy 417 E → A-40 E", "Hwy 401 E → Hwy 416 N", "Trans-Canada Hwy 17 W").
- distanceKm: ${osrm ? `MUST be ${osrm.distanceKm}` : "accurate real driving distance in km (integer)"}.
- durationMinutes: ${osrm ? `MUST be ${osrm.durationMinutes}` : "accurate real driving duration in minutes (integer)"}.
- pitStops: ${stopCountGuidance}
  Each pit stop MUST be a REAL service plaza or primary highway exit directly on this exact toll-free motorway (without detouring into small off-highway towns), with:
  - town: Town/city or plaza name (e.g., "Casselman, ON", "Rigaud, QC", "Trenton, ON", "Mallorytown, ON")
  - highwayExit: Real highway number, exit, or service plaza (e.g., "Hwy 417 Exit 66", "A-40 Exit 12", "ONroute Trenton North (Hwy 401 E)")
  - driveTimeFromOrigin: Approximate elapsed drive time from ${origin} (e.g., "~45m", "~1h 20m", "~2h 35m")
  - category: Short stop category tag (e.g., "Coffee & Fuel", "Halfway Meal & Fuel", "Quick Stretch & Coffee", "Final Fuel & Restrooms")
  - fuelAndCoffeeOptions: Real chains/amenities available at that exit/plaza (e.g., "Tim Hortons, Starbucks, Shell Gas, Clean Restrooms")
  - addressQuery: Clean Google Maps search address for that stop (e.g., "Hwy 417 Exit 66, Casselman, ON")`;

  try {
    const ai = new GoogleGenAI({ apiKey });
    const response = await generateContentWithAutoModel(
      ai,
      {
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              routeSummary: { type: Type.STRING },
              distanceKm: { type: Type.INTEGER },
              durationMinutes: { type: Type.INTEGER },
              pitStops: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    town: { type: Type.STRING },
                    highwayExit: { type: Type.STRING },
                    driveTimeFromOrigin: { type: Type.STRING },
                    category: { type: Type.STRING },
                    fuelAndCoffeeOptions: { type: Type.STRING },
                    addressQuery: { type: Type.STRING },
                  },
                  required: [
                    "town",
                    "highwayExit",
                    "driveTimeFromOrigin",
                    "category",
                    "fuelAndCoffeeOptions",
                    "addressQuery",
                  ],
                },
              },
            },
            required: ["routeSummary", "distanceKm", "durationMinutes", "pitStops"],
          },
        },
      },
      { timeoutMs: 25000 }
    );

    const rawText = response.text;
    if (!rawText) return null;
    const parsed = JSON.parse(rawText) as {
      routeSummary?: string;
      distanceKm?: number;
      durationMinutes?: number;
      pitStops?: DynamicPitStop[];
    };

    const resolvedDistanceKm = osrm
      ? osrm.distanceKm
      : Math.max(1, Math.round(Number(parsed.distanceKm) || 0));
    const rawGeminiDurationMinutes = osrm
      ? osrm.durationMinutes
      : Math.max(5, Math.round(Number(parsed.durationMinutes) || 0));
    const resolvedDurationMinutes = osrm
      ? osrm.durationMinutes
      : calibrateHighwayDurationMinutes(resolvedDistanceKm, rawGeminiDurationMinutes);

    if (resolvedDistanceKm <= 0 || resolvedDurationMinutes <= 0) return null;

    const scaleFactor =
      !osrm && rawGeminiDurationMinutes > 0 && resolvedDurationMinutes !== rawGeminiDurationMinutes
        ? resolvedDurationMinutes / rawGeminiDurationMinutes
        : 1;

    const normalizedStops: DynamicPitStop[] = (
      Array.isArray(parsed.pitStops) ? parsed.pitStops : []
    )
      .filter((s) => s && typeof s.town === "string" && s.town.trim().length > 0)
      .slice(0, 4)
      .map((s) => {
        let driveTimeFromOrigin = (s.driveTimeFromOrigin || "").trim();
        if (scaleFactor !== 1 && driveTimeFromOrigin) {
          const hMatch = driveTimeFromOrigin.match(/(\d+)\s*h/i);
          const mMatch = driveTimeFromOrigin.match(/(\d+)\s*m/i);
          const parsedMins =
            (hMatch ? parseInt(hMatch[1], 10) * 60 : 0) +
            (mMatch ? parseInt(mMatch[1], 10) : 0);
          if (parsedMins > 0) {
            const scaledMins = Math.max(10, Math.round((parsedMins * scaleFactor) / 5) * 5);
            driveTimeFromOrigin = `~${formatDurationMinutes(scaledMins)}`;
          }
        }
        return {
          town: s.town.trim(),
          highwayExit: (s.highwayExit || "Main Highway Corridor").trim(),
          driveTimeFromOrigin,
          category: (s.category || "Fuel & Coffee").trim(),
          fuelAndCoffeeOptions: (s.fuelAndCoffeeOptions || "").trim(),
          addressQuery: (s.addressQuery || `${s.town.trim()}, ${s.highwayExit || ""}`).trim(),
        };
      });

    return {
      routeSummary:
        (parsed.routeSummary || "").trim() || `${origin} ➔ ${destination}`,
      distanceKm: resolvedDistanceKm,
      durationMinutes: resolvedDurationMinutes,
      pitStops: normalizedStops,
    };
  } catch (err) {
    console.warn("generateCorridorWithGemini failed:", err);
    return null;
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const origin = String(body?.origin || "").trim();
    const destination = String(body?.destination || "").trim();
    const destinationName = String(body?.destinationName || "").trim();
    const slug = String(body?.slug || "").trim();
    const forceRefresh = Boolean(body?.forceRefresh);

    if (!origin || !destination) {
      return NextResponse.json(
        { success: false, error: "Both origin and destination are required." },
        { status: 400 }
      );
    }

    const routeKey = buildTravelRouteKey(origin, destination);

    // 1. Check Supabase cache first so repeated views load instantaneously
    //    (bypass stale pre-v3 routes, slow intercity routes, or off-corridor/toll routes)
    if (slug && !forceRefresh) {
      const cached = await readCachedTravelRouteFromSupabase(slug, routeKey);
      const isStaleVersion =
        cached && (cached.corridorVersion ?? 0) < CORRIDOR_ROUTE_VERSION;
      const isStaleSlowIntercity =
        cached &&
        cached.distanceKm >= 80 &&
        cached.durationMinutes > 0 &&
        cached.distanceKm / (cached.durationMinutes / 60) < 85;
      const canonicalCheck = resolveCanonicalCorridor(origin, destination);
      const isInvalidCanonicalCache = Boolean(
        cached &&
          canonicalCheck &&
          (cached.routeSummary !== canonicalCheck.routeSummary ||
            canonicalCheck.disallowedPattern.test(cached.routeSummary) ||
            (Array.isArray(cached.pitStops) &&
              cached.pitStops.some((stop) =>
                canonicalCheck.disallowedPattern.test(
                  `${stop.town || ""} ${stop.highwayExit || ""} ${stop.addressQuery || ""}`
                )
              )))
      );
      if (cached && !isStaleVersion && !isStaleSlowIntercity && !isInvalidCanonicalCache) {
        return NextResponse.json({
          success: true,
          source: "supabase-cache",
          route: sanitizeDynamicTravelRoute(cached),
        });
      }
    }

    // 2. Geocode origin & destination via Nominatim and query OSRM driving router
    const [originCoords, destCoords] = await Promise.all([
      geocodeNominatim(origin),
      geocodeNominatim(destination),
    ]);

    const osrmMetrics =
      originCoords && destCoords
        ? await fetchOsrmDrivingRoute(originCoords, destCoords)
        : null;

    // 3. Enrich with Gemini corridor highway summary & real pit stops (or full fallback if OSRM unreachable)
    const geminiCorridor = await generateCorridorWithGemini({
      origin,
      destination,
      destinationName,
      osrm: osrmMetrics,
    });

    if (!geminiCorridor && !osrmMetrics) {
      return NextResponse.json(
        {
          success: false,
          error: "Could not calculate driving route for this origin and destination.",
        },
        { status: 502 }
      );
    }

    const rawRoutePayload: DynamicTravelRoutePayload = {
      key: routeKey,
      origin,
      destination,
      destinationName: destinationName || undefined,
      routeSummary:
        geminiCorridor?.routeSummary || `${origin} ➔ ${destination}`,
      distanceKm: osrmMetrics?.distanceKm ?? geminiCorridor!.distanceKm,
      durationMinutes:
        osrmMetrics?.durationMinutes ?? geminiCorridor!.durationMinutes,
      pitStops: geminiCorridor?.pitStops || [],
      source: osrmMetrics
        ? geminiCorridor
          ? "osrm+gemini"
          : "osrm-only"
        : "gemini-fallback",
      updatedAt: new Date().toISOString(),
      corridorVersion: CORRIDOR_ROUTE_VERSION,
    };
    const routePayload = sanitizeDynamicTravelRoute(rawRoutePayload);

    // 4. Persist in Supabase cache best-effort
    if (slug) {
      await saveTravelRouteToSupabase(slug, routeKey, routePayload);
    }

    return NextResponse.json({
      success: true,
      source: routePayload.source,
      route: routePayload,
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to calculate travel route";
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}
