import { GoogleGenAI, Type } from "@google/genai";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { inferDiningStyle, type CityDiningSpot } from "@/lib/corridor-engine";
import { generateContentWithAutoModel } from "@/lib/gemini-model";

export interface DynamicVenueFuelInput {
  venueName?: string;
  venueAddress?: string;
  city: string;
  hotelName?: string;
  hotelAddress?: string;
}

export interface DynamicVenueFuelResult {
  quickLunchSpots: CityDiningSpot[];
  dinnerSpots: CityDiningSpot[];
  coffeeSpots: CityDiningSpot[];
}

export interface CachedVenueFuelPayload extends DynamicVenueFuelResult {
  key: string;
  updatedAt?: string;
}

export function buildVenueFuelKey(input: {
  city?: string;
  venueName?: string;
  hotelAddress?: string;
  venueAddress?: string;
}): string {
  const city = (input.city || "").trim().toLowerCase();
  const venue = (input.venueName || "").trim().toLowerCase();
  const anchor = (input.hotelAddress || input.venueAddress || "").trim().toLowerCase();
  return `${city}|${venue}|${anchor}`;
}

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

export async function readCachedVenueFuelFromSupabase(
  slug: string,
  expectedKey?: string
): Promise<CachedVenueFuelPayload | null> {
  try {
    const dbClient = getSupabaseServerClient();
    if (!dbClient) return null;

    const tournamentId = await resolveTournamentIdBySlug(dbClient, slug);
    if (!tournamentId) return null;

    const { data: fuelRow } = await dbClient
      .from("venue_alerts")
      .select("content")
      .eq("tournament_id", tournamentId)
      .eq("title", "__awayday_venue_fuel__")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!fuelRow?.content) return null;
    const parsed = JSON.parse(fuelRow.content) as Partial<CachedVenueFuelPayload>;

    if (
      !Array.isArray(parsed.quickLunchSpots) ||
      parsed.quickLunchSpots.length === 0 ||
      !Array.isArray(parsed.dinnerSpots) ||
      parsed.dinnerSpots.length === 0
    ) {
      return null;
    }

    if (expectedKey && parsed.key && parsed.key !== expectedKey) {
      return null;
    }

    return {
      key: parsed.key || expectedKey || "",
      quickLunchSpots: parsed.quickLunchSpots,
      dinnerSpots: parsed.dinnerSpots,
      coffeeSpots: Array.isArray(parsed.coffeeSpots) ? parsed.coffeeSpots : [],
      updatedAt: parsed.updatedAt,
    };
  } catch {
    return null;
  }
}

export async function saveVenueFuelToSupabase(
  slug: string,
  fuelKey: string,
  payload: DynamicVenueFuelResult,
  explicitTournamentId?: string
): Promise<boolean> {
  try {
    const dbClient = getSupabaseServerClient();
    if (!dbClient) return false;

    const tournamentId =
      explicitTournamentId || (await resolveTournamentIdBySlug(dbClient, slug));
    if (!tournamentId) return false;

    await dbClient
      .from("venue_alerts")
      .delete()
      .eq("tournament_id", tournamentId)
      .eq("title", "__awayday_venue_fuel__");

    const record: CachedVenueFuelPayload = {
      key: fuelKey,
      quickLunchSpots: payload.quickLunchSpots,
      dinnerSpots: payload.dinnerSpots,
      coffeeSpots: payload.coffeeSpots,
      updatedAt: new Date().toISOString(),
    };

    const { error } = await dbClient.from("venue_alerts").insert({
      tournament_id: tournamentId,
      alert_type: "note",
      title: "__awayday_venue_fuel__",
      content: JSON.stringify(record),
      author: "system",
      upvotes: 0,
    });

    return !error;
  } catch {
    return false;
  }
}

export async function generateDynamicVenueFuel(
  input: DynamicVenueFuelInput
): Promise<DynamicVenueFuelResult | null> {
  const apiKey =
    process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;
  if (!apiKey) {
    return null;
  }

  const venueLabel = input.venueName || input.city;
  const venueLocation = [input.venueName, input.venueAddress, input.city]
    .filter(Boolean)
    .join(", ");
  const dinnerLocation = [
    input.hotelName,
    input.hotelAddress,
    input.venueName,
    input.city,
  ]
    .filter(Boolean)
    .join(", ");

  const prompt = `You are a local sports travel concierge for a youth/varsity basketball team.
Generate REAL, SPECIFIC, NAMED restaurants near the exact tournament venue and hotel below.
NEVER return generic placeholders or search categories — every entry must be a real, well-known restaurant or cafe actually located near that exact street address/city.

Tournament City: ${input.city}
Primary Game Venue: ${venueLocation}
Team Dinner Anchor (Hotel/Venue): ${dinnerLocation}

Return JSON with:
1. quickLunchSpots: 4 to 5 real, specific, named quick-lunch / grab-and-go spots near ${venueLabel} (wraps, subs, bowls, smoothies, fast-casual). Include realistic drive time from the venue in "distance" (e.g., "4 min drive near ${venueLabel}"), short cuisine tag in "type", concise athlete-focused rationale in "note", and real street address + city in "address".
2. dinnerSpots: 4 to 5 real, specific, named sit-down, large-group-friendly team dinner restaurants near ${input.hotelName || venueLabel} in ${input.city} (e.g., Boston Pizza, East Side Mario's, Jack Astor's, Montana's, Scaddabush, local roadhouses/Italian spots). Include drive time in "distance", group-seating tag in "type", concise rationale in "note", and real street address + city in "address".
3. coffeeSpots: 3 to 4 real, specific, named coffee & drive-thru spots near ${venueLabel} (Tim Hortons, Starbucks, local specialty cafes). Include drive time in "distance", "type", "note", and real street address + city in "address".`;

  try {
    const ai = new GoogleGenAI({ apiKey });
    const spotSchema = {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING },
        type: { type: Type.STRING },
        distance: { type: Type.STRING },
        note: { type: Type.STRING },
        address: { type: Type.STRING },
        phone: { type: Type.STRING, nullable: true },
      },
      required: ["name", "type", "distance", "note", "address"],
    };

    const response = await generateContentWithAutoModel(ai, {
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            quickLunchSpots: { type: Type.ARRAY, items: spotSchema },
            dinnerSpots: { type: Type.ARRAY, items: spotSchema },
            coffeeSpots: { type: Type.ARRAY, items: spotSchema },
          },
          required: ["quickLunchSpots", "dinnerSpots", "coffeeSpots"],
        },
      },
    });

    const rawText = response.text;
    if (!rawText) return null;
    const parsed = JSON.parse(rawText) as {
      quickLunchSpots?: CityDiningSpot[];
      dinnerSpots?: CityDiningSpot[];
      coffeeSpots?: CityDiningSpot[];
    };

    const normalize = (spots?: CityDiningSpot[], isDinner = false): CityDiningSpot[] =>
      (Array.isArray(spots) ? spots : [])
        .filter((s) => s && typeof s.name === "string" && s.name.trim().length > 0)
        .slice(0, 5)
        .map((s) => ({
          name: s.name.trim(),
          type: (s.type || "Local Spot").trim(),
          diningStyle: inferDiningStyle(s, isDinner ? "sit-down" : "quick"),
          distance: (s.distance || `5 min drive near ${venueLabel}`).trim(),
          note: (s.note || "Verified nearby team option").trim(),
          address: (s.address || input.city).trim(),
          phone: s.phone ? String(s.phone).trim() : "",
          ...(isDinner
            ? {
                votes: 0,
                seats: 0,
                players: 0,
                adults: 0,
                percentage: 0,
                isLeading: false,
              }
            : {}),
        }));

    return {
      quickLunchSpots: normalize(parsed.quickLunchSpots, false),
      dinnerSpots: normalize(parsed.dinnerSpots, true),
      coffeeSpots: normalize(parsed.coffeeSpots, false).slice(0, 4),
    };
  } catch (err) {
    console.warn("generateDynamicVenueFuel failed:", err);
    return null;
  }
}
