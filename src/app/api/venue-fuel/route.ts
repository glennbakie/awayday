import { NextRequest, NextResponse } from "next/server";
import { getCityFuelAndFoodRecommendations } from "@/lib/corridor-engine";
import {
  buildVenueFuelKey,
  generateDynamicVenueFuel,
  readCachedVenueFuelFromSupabase,
  saveVenueFuelToSupabase,
} from "@/lib/venue-fuel";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const slug = String(body?.slug || "").trim();
    const city = String(body?.city || "").trim();
    const venueName = String(body?.venueName || "").trim();
    const venueAddress = String(body?.venueAddress || "").trim();
    const hotelName = String(body?.hotelName || "").trim();
    const hotelAddress = String(body?.hotelAddress || "").trim();
    const forceRefresh = Boolean(body?.forceRefresh);

    if (!city && !venueName && !venueAddress) {
      return NextResponse.json(
        { success: false, error: "city or venueName is required" },
        { status: 400 }
      );
    }

    const corridor = getCityFuelAndFoodRecommendations(
      city || venueName,
      hotelAddress || venueAddress,
      {
        venueName,
        venueAddress,
        venueCity: city,
        hotelName,
      }
    );

    const fuelKey = buildVenueFuelKey({
      city: city || venueName,
      venueName,
      hotelAddress,
      venueAddress,
    });

    // 1. Check Supabase cache first so every parent/subsequent visit is instant
    if (slug && !forceRefresh) {
      const cached = await readCachedVenueFuelFromSupabase(slug, fuelKey);
      if (cached) {
        return NextResponse.json({
          success: true,
          source: "supabase-cache",
          key: cached.key,
          corridorFoodSpots: corridor.corridorFoodSpots,
          quickLunchSpots: cached.quickLunchSpots,
          dinnerSpots: cached.dinnerSpots,
          coffeeSpots: cached.coffeeSpots,
        });
      }
    }

    // 2. Generate dynamically via active discovered Gemini models (single source of truth)
    const dynamic = await generateDynamicVenueFuel({
      venueName,
      venueAddress,
      city: city || venueName,
      hotelName,
      hotelAddress,
    });

    if (!dynamic) {
      return NextResponse.json(
        {
          success: false,
          error: "Could not generate dynamic venue fuel",
          corridorFoodSpots: corridor.corridorFoodSpots,
          quickLunchSpots: [],
          dinnerSpots: [],
          coffeeSpots: [],
        },
        { status: 500 }
      );
    }

    // 3. Persist in Supabase best-effort for instant subsequent loads across all devices
    if (slug) {
      await saveVenueFuelToSupabase(slug, fuelKey, dynamic);
    }

    return NextResponse.json({
      success: true,
      source: "dynamic",
      key: fuelKey,
      corridorFoodSpots: corridor.corridorFoodSpots,
      quickLunchSpots: dynamic.quickLunchSpots,
      dinnerSpots: dynamic.dinnerSpots,
      coffeeSpots: dynamic.coffeeSpots,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to load venue fuel";
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
