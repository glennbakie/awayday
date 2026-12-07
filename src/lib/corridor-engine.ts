export type CorridorDirection = "to_tournament" | "trip_home";

export interface CorridorStop {
  id: string;
  title: string;
  highwayExit: string;
  elapsedDriveLabel: string;
  milestoneTag: string;
  fuelAndCoffeeOptions: string;
  addressQuery: string;
  googleMapsUrl: string;
}

export interface TravelCorridorPlan {
  direction: CorridorDirection;
  origin: string;
  destination: string;
  destinationVenue: string;
  destinationAddress?: string;
  destinationMapsUrl: string;
  highwayRouteSummary: string;
  distanceKm: number;
  durationMinutes: number;
  durationLabel: string;
  recommendedDepartureTitle: string;
  recommendedDepartureLabel: string;
  departureContextNote: string;
  stops: CorridorStop[];
}

export interface CityDiningSpot {
  name: string;
  type: string;
  distance: string;
  note: string;
  address: string;
  phone?: string;
  votes?: number;
  seats?: number;
  players?: number;
  adults?: number;
  percentage?: number;
  isLeading?: boolean;
}

export interface CityFuelRecommendations {
  corridorFoodSpots: CorridorStop[];
  dinnerSpots: CityDiningSpot[];
  quickLunchSpots: CityDiningSpot[];
  coffeeSpots: CityDiningSpot[];
}

export function getDynamicOriginPresets(
  teamHomeBase = "Ottawa, ON",
  hostTournamentCity = "Oakville, ON"
): string[] {
  const cleanHome = (teamHomeBase || "Ottawa, ON").trim();
  const baseCityName = cleanHome.split(",")[0].trim() || "Home";
  const normHome = cleanHome.toLowerCase();

  const westSuburb = normHome.includes("ottawa")
    ? `${baseCityName} West (Kanata)`
    : `${baseCityName} West Suburbs`;
  const eastSuburb = normHome.includes("ottawa")
    ? `${baseCityName} East (Orleans)`
    : `${baseCityName} East Suburbs`;

  const cleanHost = (hostTournamentCity || "Oakville, ON")
    .replace(/\s*\/.*$/, "")
    .trim();

  return [
    cleanHome,
    westSuburb,
    eastSuburb,
    `${cleanHost} (Host City)`,
    "Custom City / Zip...",
  ];
}

export const CORRIDOR_ORIGIN_PRESETS = getDynamicOriginPresets("Ottawa, ON", "Oakville, ON");

export function getGoogleMapsDeepLink(address: string): string {
  const destinationQuery = encodeURIComponent(address);
  return `https://www.google.com/maps/dir/?api=1&destination=${destinationQuery}&travelmode=driving`;
}

export function getGoogleMapsSearchUrl(address: string): string {
  const raw = (address || "").trim();
  const withProvince = /\b(ON|QC|BC|AB|MB|NS|NB|NY|MI|OH|PA|IL|MA)\b/i.test(raw) ? raw : `${raw} ON`;
  const tokens = withProvince
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map(encodeURIComponent);
  return `https://www.google.com/maps/search/?api=1&query=${tokens.join("+")}`;
}

export function getCityFuelAndFoodRecommendations(
  cityRaw = "Brampton, ON",
  hotelAddress = "",
  venueContext?: {
    venueName?: string;
    venueAddress?: string;
    venueCity?: string;
    hotelName?: string;
  }
): CityFuelRecommendations {
  const venueCityText = (venueContext?.venueCity || venueContext?.venueAddress || venueContext?.venueName || cityRaw || "").toLowerCase();
  const hotelCityText = (hotelAddress || cityRaw || "").toLowerCase();

  const destLower = `${cityRaw} ${hotelCityText} ${venueCityText}`.toLowerCase();
  const isShortHaulFromOttawa =
    /\b(renfrew|arnprior|pembroke|petawawa|carleton\s*place|smiths\s*falls|perth|kemptville|ottawa|kanata|gatineau|cornwall|brockville|kingston|myfm\s*cent(?:re|er)|rci)\b/i.test(
      destLower
    );

  const s1Addr = "1200 Division St, Kingston, ON K7K 6X4";
  const s2Addr = "Port Hope ONroute Westbound, Hwy 401, Port Hope, ON";
  const corridorFoodSpots: CorridorStop[] = isShortHaulFromOttawa
    ? []
    : [
        {
          id: "corridor-food-kingston",
          title: "Kingston — Division St Hub & ONroute (Hwy 401 Exit 617)",
          highwayExit: "Hwy 401 Exit 617",
          elapsedDriveLabel: "~2h 05m into drive • Halfway Team Meal Stop",
          milestoneTag: "Hwy 401 Corridor • Halfway Stop",
          fuelAndCoffeeOptions: "Chipotle, Panera Bread, Starbucks, Harper's Burger Bar, Shell Gas",
          addressQuery: s1Addr,
          googleMapsUrl: getGoogleMapsDeepLink(s1Addr),
        },
        {
          id: "corridor-food-porthope",
          title: "Port Hope ONroute / Cobourg (Hwy 401 Exit 472)",
          highwayExit: "Hwy 401 Exit 472",
          elapsedDriveLabel: "~3h 15m into drive • Pre-GTA Stretch & Fuel",
          milestoneTag: "Hwy 401 Corridor • 75% Mark",
          fuelAndCoffeeOptions: "Starbucks, Tim Hortons, Pur & Simple, Subway, Esso Gas",
          addressQuery: s2Addr,
          googleMapsUrl: getGoogleMapsDeepLink(s2Addr),
        },
      ];

  // All venue lunch, team dinner, and coffee recommendations are generated dynamically
  // via generateDynamicVenueFuel (POST /api/venue-fuel & /api/ingest-schedule) and cached
  // per-venue in Supabase + localStorage. No static per-city restaurant dictionaries.
  return {
    corridorFoodSpots,
    dinnerSpots: [],
    quickLunchSpots: [],
    coffeeSpots: [],
  };
}

function formatDurationMinutes(totalMins: number): string {
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

function formatClockFromMinutes(totalMinutes: number): string {
  const normalized = ((totalMinutes % 1440) + 1440) % 1440;
  const hours24 = Math.floor(normalized / 60);
  const mins = normalized % 60;
  const ampm = hours24 >= 12 ? "PM" : "AM";
  const hours12 = hours24 % 12 || 12;
  return `${hours12}:${mins < 10 ? "0" : ""}${mins} ${ampm}`;
}

export interface CorridorComputeOptions {
  direction?: CorridorDirection;
  teamHomeBase?: string;
  finalGameTipOffMinutes?: number;
  finalGameDayLabel?: string;
  finalGameVenue?: string;
  destinationAddress?: string;
  schedulePending?: boolean;
}

export function computeTravelCorridor(
  rawOrigin: string,
  destinationCity = "Host City",
  destinationVenue = "Tournament Venue",
  firstEventArrivalMinutes = 915, // Default 3:15 PM arrival call for 3:45 PM Game 1
  firstEventDayLabel = "Sat, Nov 21",
  options: CorridorComputeOptions = {}
): TravelCorridorPlan {
  const direction: CorridorDirection = options.direction || "to_tournament";
  const teamHomeBase = (options.teamHomeBase || "Ottawa, ON").trim();
  const userOrigin = (rawOrigin || teamHomeBase).replace(/\s*\(Host City\)$/i, "").trim() || teamHomeBase;
  const norm = userOrigin.toLowerCase();
  const destNorm = `${destinationCity} ${destinationVenue} ${options.destinationAddress || ""}`.toLowerCase();
  const isBramptonDest = destNorm.includes("brampton") || destNorm.includes("westcreek");
  const isMississaugaDest = destNorm.includes("mississauga");
  const isOakvilleDest = destNorm.includes("oakville") || destNorm.includes("burlington");
  const isRenfrewDest = /\b(renfrew|arnprior|myfm\s*cent(?:re|er)|rci)\b/i.test(destNorm);
  const isPembrokeDest = /\b(pembroke|petawawa)\b/i.test(destNorm);
  const isGtaDest = isBramptonDest || isMississaugaDest || isOakvilleDest || destNorm.includes("toronto");
  const finalApproachOut = isBramptonDest
    ? "Hwy 410 N (Brampton)"
    : isMississaugaDest
      ? "Hwy 403 / Hwy 410 (Mississauga)"
      : isOakvilleDest
        ? "Hwy 403 W (Oakville)"
        : destinationCity;
  const finalApproachRet = isBramptonDest
    ? "Hwy 410 S"
    : isMississaugaDest
      ? "Hwy 403 / Hwy 410"
      : isOakvilleDest
        ? "Hwy 403 E"
        : destinationCity;

  let durationMinutes = isRenfrewDest
    ? 65
    : isPembrokeDest
      ? 100
      : isBramptonDest
        ? 260
        : isGtaDest
          ? 270
          : 150;
  let distanceKm = isRenfrewDest
    ? 95
    : isPembrokeDest
      ? 150
      : isBramptonDest
        ? 435
        : isGtaDest
          ? 445
          : 210;
  let outboundHighway = isRenfrewDest
    ? `Hwy 417 W (Trans-Canada) ➔ ${destinationCity}`
    : isPembrokeDest
      ? `Hwy 417 W ➔ ${destinationCity}`
      : isGtaDest
        ? `Hwy 417 / Hwy 416 S ➔ Hwy 401 W ➔ ${finalApproachOut}`
        : `${userOrigin} ➔ ${destinationCity}`;
  let returnHighway = isRenfrewDest
    ? `Hwy 417 E (Trans-Canada) ➔ ${userOrigin}`
    : isPembrokeDest
      ? `Hwy 417 E ➔ ${userOrigin}`
      : isGtaDest
        ? `${finalApproachRet} ➔ Hwy 401 E ➔ Hwy 416 N / Hwy 417`
        : `${destinationCity} ➔ ${userOrigin}`;

  if (isRenfrewDest) {
    if (norm.includes("kanata") || norm.includes("stittsville") || norm.includes("nepean") || /^k2/i.test(norm)) {
      durationMinutes = 50;
      distanceKm = 75;
      outboundHighway = `Hwy 417 W ➔ ${destinationCity}`;
      returnHighway = `Hwy 417 E ➔ ${userOrigin}`;
    } else if (norm.includes("orleans") || norm.includes("orléans") || norm.includes("east") || norm.includes("gatineau") || /^k1|^k4|^j8/i.test(norm)) {
      durationMinutes = 75;
      distanceKm = 110;
      outboundHighway = `Hwy 417 W (Trans-Canada) ➔ ${destinationCity}`;
      returnHighway = `Hwy 417 E (Trans-Canada) ➔ ${userOrigin}`;
    } else if (!norm.includes("ottawa")) {
      durationMinutes = 90;
      distanceKm = 130;
    }
  } else if (norm.includes("kanata") || norm.includes("west") || norm.includes("stittsville") || norm.includes("nepean") || /^k2/i.test(norm)) {
    durationMinutes = isBramptonDest ? 245 : isGtaDest ? 255 : 140;
    distanceKm = isBramptonDest ? 415 : isGtaDest ? 425 : 195;
    outboundHighway = isGtaDest
      ? `Hwy 7 W / Hwy 416 S ➔ Hwy 401 W ➔ ${finalApproachOut}`
      : `${userOrigin} ➔ ${destinationCity}`;
    returnHighway = isGtaDest
      ? `${finalApproachRet} ➔ Hwy 401 E ➔ Hwy 416 N / Hwy 7 E`
      : `${destinationCity} ➔ ${userOrigin}`;
  } else if (norm.includes("orleans") || norm.includes("orléans") || norm.includes("east") || norm.includes("gatineau") || /^k1|^k4|^j8/i.test(norm)) {
    durationMinutes = isBramptonDest ? 275 : isGtaDest ? 285 : 165;
    distanceKm = isBramptonDest ? 455 : isGtaDest ? 465 : 225;
    outboundHighway = isGtaDest
      ? `Hwy 417 W ➔ Hwy 416 S ➔ Hwy 401 W ➔ ${finalApproachOut}`
      : `${userOrigin} ➔ ${destinationCity}`;
    returnHighway = isGtaDest
      ? `${finalApproachRet} ➔ Hwy 401 E ➔ Hwy 416 N ➔ Hwy 417 E`
      : `${destinationCity} ➔ ${userOrigin}`;
  } else if (norm.includes("montreal") || norm.includes("montréal") || norm.includes("laval") || norm.includes("brossard") || /^h[1-9]/i.test(norm)) {
    durationMinutes = isGtaDest ? 340 : 210;
    distanceKm = isGtaDest ? 575 : 320;
    outboundHighway = isGtaDest
      ? `A-20 O ➔ Hwy 401 W ➔ ${finalApproachOut}`
      : `A-40 O / Hwy 417 W ➔ ${destinationCity}`;
    returnHighway = isGtaDest
      ? `${finalApproachRet} ➔ Hwy 401 E ➔ A-20 E`
      : `${destinationCity} ➔ Hwy 417 E / A-40 E`;
  } else if (norm.includes("kingston") || norm.includes("belleville") || norm.includes("brockville") || /^k7/i.test(norm)) {
    durationMinutes = 175;
    distanceKm = 290;
    outboundHighway = isGtaDest ? `Hwy 401 W ➔ Hwy 407 / ${finalApproachOut}` : `${userOrigin} ➔ ${destinationCity}`;
    returnHighway = isGtaDest ? `${finalApproachRet} / Hwy 407 ➔ Hwy 401 E` : `${destinationCity} ➔ ${userOrigin}`;
  } else if (
    norm.includes("peterborough") ||
    norm.includes("oshawa") ||
    norm.includes("barrie") ||
    norm.includes("london") ||
    norm.includes("kitchener") ||
    norm.includes("waterloo") ||
    norm.includes("buffalo") ||
    norm.includes("rochester") ||
    /^l1|^l4|^n[1-6]|^14[0-6]/i.test(norm)
  ) {
    durationMinutes = 130;
    distanceKm = 185;
    outboundHighway = isGtaDest ? `Regional Corridor ➔ Hwy 401 / ${finalApproachOut}` : `${userOrigin} ➔ ${destinationCity}`;
    returnHighway = isGtaDest ? `${finalApproachRet} / Hwy 401 ➔ Regional Corridor` : `${destinationCity} ➔ ${userOrigin}`;
  } else if (
    norm.includes("oakville") ||
    norm.includes("burlington") ||
    norm.includes("toronto") ||
    norm.includes("mississauga") ||
    norm.includes("brampton") ||
    norm.includes("hamilton") ||
    norm.includes("markham") ||
    norm.includes("vaughan") ||
    /^l[5-9]|^m[1-9]/i.test(norm)
  ) {
    durationMinutes = 30;
    distanceKm = 32;
    outboundHighway = isBramptonDest
      ? "Hwy 401 / Hwy 410 Local Corridor ➔ Steeles Ave E (Westcreek Blvd)"
      : isOakvilleDest
        ? "QEW / Hwy 403 Local Corridor ➔ Dorval Dr"
        : `${userOrigin} Local Corridor ➔ ${destinationCity}`;
    returnHighway = isBramptonDest
      ? "Steeles Ave E ➔ Hwy 410 / Hwy 401 Local Corridor"
      : isOakvilleDest
        ? "Dorval Dr ➔ QEW / Hwy 403 Local Corridor"
        : `${destinationCity} Local Corridor ➔ ${userOrigin}`;
  } else if (!norm.includes("ottawa")) {
    const isLongHaul =
      norm.includes("sudbury") ||
      norm.includes("north bay") ||
      norm.includes("windsor") ||
      norm.includes("detroit") ||
      norm.includes("quebec") ||
      norm.includes("boston") ||
      norm.includes("new york") ||
      norm.includes("chicago") ||
      norm.includes("cleveland") ||
      norm.includes("pittsburgh") ||
      /^\d{5}/.test(norm);
    durationMinutes = isLongHaul ? 260 : 170;
    distanceKm = isLongHaul ? 430 : 275;
    outboundHighway = `${userOrigin} Express Corridor ➔ ${destinationCity}`;
    returnHighway = `${destinationCity} ➔ ${userOrigin} Express Corridor`;
  }

  const durationHours = durationMinutes / 60;
  let stops: CorridorStop[] = [];

  if (durationHours >= 3.5) {
    if (direction === "to_tournament") {
      // Outbound: Stop 1 @ ~48% (Kingston ~2h 10m), Stop 2 @ ~75% (Port Hope ~3h 25m)
      const stop1Elapsed = Math.round((durationMinutes * 0.48) / 5) * 5;
      const stop2Elapsed = Math.round((durationMinutes * 0.75) / 5) * 5;
      const s1Addr = "1200 Division St, Kingston, ON K7K 6X4";
      const s2Addr = "Port Hope ONroute Westbound, Hwy 401, Port Hope, ON";
      stops = [
        {
          id: "corridor-stop-outbound-1",
          title: "Kingston — Division St Hub (Hwy 401 Exit 617)",
          highwayExit: "Hwy 401 Exit 617",
          elapsedDriveLabel: `${formatDurationMinutes(stop1Elapsed)} into drive • Halfway Point`,
          milestoneTag: "50% • Halfway Meal Stop",
          fuelAndCoffeeOptions: "Chipotle, Panera Bread, Starbucks, Shell Gas, Clean Restrooms",
          addressQuery: s1Addr,
          googleMapsUrl: getGoogleMapsDeepLink(s1Addr),
        },
        {
          id: "corridor-stop-outbound-2",
          title: "Port Hope ONroute / Cobourg (Hwy 401 Exit 472)",
          highwayExit: "Hwy 401 Exit 472",
          elapsedDriveLabel: `${formatDurationMinutes(stop2Elapsed)} into drive • 75% Mark`,
          milestoneTag: "75% • Quick Stretch / Coffee",
          fuelAndCoffeeOptions: "Starbucks, Tim Hortons, Pur & Simple, Esso / Canadian Tire Gas, Clean Restrooms",
          addressQuery: s2Addr,
          googleMapsUrl: getGoogleMapsDeepLink(s2Addr),
        },
      ];
    } else {
      // Return Trip Home (Reverse chronological order & recalculated elapsed times):
      // Stop 1 @ ~1h 15m (Port Hope / Cobourg), Stop 2 @ ~2h 20m (Kingston Division St Hub)
      const stop1Elapsed = Math.max(65, Math.round((durationMinutes * 0.28) / 5) * 5); // ~1h 15m for 4h 30m drive
      const stop2Elapsed = Math.max(130, Math.round((durationMinutes * 0.52) / 5) * 5); // ~2h 20m for 4h 30m drive
      const s1Addr = "Port Hope / Cobourg ONroute Eastbound, Hwy 401, Port Hope, ON";
      const s2Addr = "1200 Division St, Kingston, ON K7K 6X4";
      stops = [
        {
          id: "corridor-stop-home-1",
          title: "Port Hope / Cobourg Hub (Hwy 401 Exit 472 Eastbound)",
          highwayExit: "Hwy 401 Exit 472",
          elapsedDriveLabel: `${formatDurationMinutes(stop1Elapsed)} into drive • Post-GTA Clearout`,
          milestoneTag: "Stop 1 • Post-GTA Coffee & Fuel",
          fuelAndCoffeeOptions: "Starbucks, Tim Hortons, Subway, Esso / Petro-Canada, Clean Restrooms",
          addressQuery: s1Addr,
          googleMapsUrl: getGoogleMapsDeepLink(s1Addr),
        },
        {
          id: "corridor-stop-home-2",
          title: "Kingston — Division St Hub (Hwy 401 Exit 617)",
          highwayExit: "Hwy 401 Exit 617",
          elapsedDriveLabel: `${formatDurationMinutes(stop2Elapsed)} into drive • Halfway Recovery Meal`,
          milestoneTag: "Stop 2 • Halfway Team Recovery Dinner",
          fuelAndCoffeeOptions: "Chipotle, Panera Bread, Starbucks, Harper's Burger Bar, Shell Gas, Clean Restrooms",
          addressQuery: s2Addr,
          googleMapsUrl: getGoogleMapsDeepLink(s2Addr),
        },
      ];
    }
  } else if (durationHours >= 2) {
    const halfwayMins = Math.round((durationMinutes * 0.5) / 5) * 5;
    const stopAddr = `Port Hope / Bowmanville Hwy 401 Exit 464, ON`;
    stops = [
      {
        id: `corridor-stop-mid-${direction}`,
        title: `Port Hope / Bowmanville Hub (Hwy 401 Exit 464)`,
        highwayExit: "Hwy 401 Exit 464",
        elapsedDriveLabel: `${formatDurationMinutes(halfwayMins)} into drive • Halfway Point`,
        milestoneTag: "50% • Primary Halfway Stop",
        fuelAndCoffeeOptions: "Starbucks, Panera Bread, Booster Juice, Tim Hortons, Shell Gas, Clean Restrooms",
        addressQuery: stopAddr,
        googleMapsUrl: getGoogleMapsDeepLink(stopAddr),
      },
    ];
  } else if (durationMinutes >= 90 && (isBramptonDest || isOakvilleDest)) {
    const quickMins = Math.max(15, Math.round((durationMinutes * 0.5) / 5) * 5);
    const stopAddr = isBramptonDest
      ? "Orion Gate Plaza, Steeles Ave E & Hwy 410, Brampton, ON"
      : "Dorval Crossing, Dorval Dr & QEW, Oakville, ON";
    stops = [
      {
        id: `corridor-stop-quick-${direction}`,
        title: isBramptonDest
          ? "Brampton — Orion Gate / Steeles Ave Hub (Hwy 410 Exit)"
          : "Oakville — Dorval Crossing Plaza (QEW Exit 118)",
        highwayExit: isBramptonDest ? "Hwy 410 Exit (Steeles Ave E)" : "QEW Exit 118 (Dorval Dr)",
        elapsedDriveLabel: `${formatDurationMinutes(quickMins)} into drive • Quick Fuel & Coffee`,
        milestoneTag: "Optional Quick Stop",
        fuelAndCoffeeOptions: isBramptonDest
          ? "Tim Hortons, Starbucks, Freshii, Osmow's, Esso Gas, Clean Restrooms"
          : "Tim Hortons, Freshii, Tribeca Coffee, Booster Juice, Petro-Canada, Clean Restrooms",
        addressQuery: stopAddr,
        googleMapsUrl: getGoogleMapsDeepLink(stopAddr),
      },
    ];
  } else {
    // Drives under 90 minutes (e.g. Ottawa -> Renfrew) don't need en-route highway pit stops
    stops = [];
  }

  const pitStopBufferMins = durationHours >= 3.5 ? 30 : durationHours >= 2 ? 20 : 10;
  const destAddr = options.destinationAddress || destinationCity;
  const destinationMapsUrl = getGoogleMapsSearchUrl(destAddr);

  if (direction === "trip_home") {
    const finalTipOff = options.finalGameTipOffMinutes ?? 870; // Default 2:30 PM Sunday
    const finalDay = options.finalGameDayLabel || "Sun, Oct 25";
    const finalVenueName = options.finalGameVenue || destinationVenue;
    const returnDepartMins = finalTipOff + 75 + 30;
    const estHomeArrivalMins = returnDepartMins + durationMinutes + pitStopBufferMins;

    return {
      direction,
      origin: `${destinationCity} (${finalVenueName})`,
      destination: userOrigin,
      destinationVenue: `${userOrigin} (Home Base)`,
      destinationAddress: userOrigin,
      destinationMapsUrl: getGoogleMapsDeepLink(userOrigin),
      highwayRouteSummary: returnHighway,
      distanceKm,
      durationMinutes,
      durationLabel: `~${formatDurationMinutes(durationMinutes)}`,
      recommendedDepartureTitle: "Recommended Return Departure",
      recommendedDepartureLabel: options.schedulePending
        ? `Post-Finale (${finalDay})`
        : `${formatClockFromMinutes(returnDepartMins)} (${finalDay})`,
      departureContextNote: options.schedulePending
        ? `Return route locked via ${returnHighway} • Final departure time updates automatically once bracket tip-offs drop`
        : `Post-finale departure (Tip + 75m game + 30m buffer) • Est. Home ETA ~${formatClockFromMinutes(estHomeArrivalMins)}`,
      stops,
    };
  }

  const recommendedDepartureMinutes = firstEventArrivalMinutes - durationMinutes - pitStopBufferMins;
  const recommendedDepartureLabel = options.schedulePending
    ? `Target 3:00 PM Check-In (${firstEventDayLabel})`
    : `${formatClockFromMinutes(recommendedDepartureMinutes)} (${firstEventDayLabel})`;

  return {
    direction,
    origin: userOrigin,
    destination: destinationCity,
    destinationVenue,
    destinationAddress: destAddr,
    destinationMapsUrl,
    highwayRouteSummary: outboundHighway,
    distanceKm,
    durationMinutes,
    durationLabel: `~${formatDurationMinutes(durationMinutes)}`,
    recommendedDepartureTitle: options.schedulePending
      ? "Hotel Base Camp Check-In Target"
      : "Recommended Departure Call",
    recommendedDepartureLabel,
    departureContextNote: options.schedulePending
      ? `Route locked to ${destinationVenue} (${destAddr}) • Includes ${pitStopBufferMins}m Hwy 401 pit-stop buffer`
      : `Includes ${pitStopBufferMins}m pit-stop buffer to make ${formatClockFromMinutes(firstEventArrivalMinutes)} arrival call`,
    stops,
  };
}
