import { GoogleGenAI, Type } from "@google/genai";
import type { CityDiningSpot } from "@/lib/corridor-engine";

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
Generate REAL, SPECIFIC, NAMED restaurants near the tournament venue and hotel.
NEVER return generic placeholders or search categories — every entry must be a real, well-known restaurant or cafe actually located in or near that city/area.

Tournament City: ${input.city}
Primary Game Venue: ${venueLocation}
Team Dinner Anchor (Hotel/Venue): ${dinnerLocation}

Return JSON with:
1. quickLunchSpots: 4 to 5 real, named quick-lunch / grab-and-go spots near ${venueLabel} (wraps, subs, bowls, smoothies, fast-casual). Include realistic drive time in "distance" (e.g., "4 min drive near ${venueLabel}"), short cuisine tag in "type", concise athlete-focused rationale in "note", and street/city in "address".
2. dinnerSpots: 4 to 5 real, named sit-down, large-group-friendly team dinner restaurants near ${input.hotelName || venueLabel} in ${input.city} (e.g., Boston Pizza, East Side Mario's, Jack Astor's, Montana's, Scaddabush, local roadhouses/Italian spots). Include drive time in "distance", group-seating tag in "type", concise rationale in "note", and street/city in "address".
3. coffeeSpots: 3 to 4 real, named coffee & drive-thru spots near ${venueLabel} (Tim Hortons, Starbucks, local specialty cafes). Include drive time in "distance", "type", "note", and "address".`;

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

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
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
