import { NextRequest, NextResponse } from "next/server";
import { getCityFuelAndFoodRecommendations } from "@/lib/corridor-engine";
import { generateDynamicVenueFuel } from "@/lib/venue-fuel";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const city = String(body?.city || "").trim();
    const venueName = String(body?.venueName || "").trim();
    const venueAddress = String(body?.venueAddress || "").trim();
    const hotelName = String(body?.hotelName || "").trim();
    const hotelAddress = String(body?.hotelAddress || "").trim();

    if (!city && !venueName && !venueAddress) {
      return NextResponse.json(
        { success: false, error: "city or venueName is required" },
        { status: 400 }
      );
    }

    const staticFuel = getCityFuelAndFoodRecommendations(
      city || venueName,
      hotelAddress || venueAddress,
      {
        venueName,
        venueAddress,
        venueCity: city,
        hotelName,
      }
    );

    if (
      staticFuel.quickLunchSpots.length >= 3 &&
      staticFuel.dinnerSpots.length >= 3 &&
      staticFuel.coffeeSpots.length >= 3
    ) {
      return NextResponse.json({
        success: true,
        source: "curated",
        ...staticFuel,
      });
    }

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
          ...staticFuel,
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      source: "dynamic",
      corridorFoodSpots: staticFuel.corridorFoodSpots,
      quickLunchSpots:
        staticFuel.quickLunchSpots.length > 0
          ? staticFuel.quickLunchSpots
          : dynamic.quickLunchSpots,
      dinnerSpots:
        staticFuel.dinnerSpots.length > 0
          ? staticFuel.dinnerSpots
          : dynamic.dinnerSpots,
      coffeeSpots:
        staticFuel.coffeeSpots.length > 0
          ? staticFuel.coffeeSpots
          : dynamic.coffeeSpots,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to load venue fuel";
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
