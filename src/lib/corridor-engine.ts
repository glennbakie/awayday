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

export interface DynamicPitStop {
  town: string;
  highwayExit: string;
  driveTimeFromOrigin: string;
  category: string;
  fuelAndCoffeeOptions?: string;
  addressQuery?: string;
}

export const CORRIDOR_ROUTE_VERSION = 3;

export interface DynamicTravelRoutePayload {
  key: string;
  origin: string;
  destination: string;
  destinationName?: string;
  routeSummary: string;
  distanceKm: number;
  durationMinutes: number;
  pitStops: DynamicPitStop[];
  source?: string;
  updatedAt?: string;
  corridorVersion?: number;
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
  pitStopBufferMinutes: number;
  totalDurationMinutes: number;
  totalDurationLabel: string;
  recommendedDepartureTitle: string;
  recommendedDepartureLabel: string;
  departureContextNote: string;
  stops: CorridorStop[];
  isDynamicRoute: boolean;
}

export type DiningStyle = "quick" | "sit-down";

export function inferDiningStyle(
  spot: {
    diningStyle?: DiningStyle;
    name?: string;
    type?: string;
    note?: string;
    isDelivery?: boolean;
  },
  fallback: DiningStyle = "sit-down"
): DiningStyle {
  if (spot.diningStyle === "quick" || spot.diningStyle === "sit-down") {
    return spot.diningStyle;
  }
  if (spot.isDelivery) {
    return "quick";
  }
  const text = `${spot.name || ""} ${spot.type || ""} ${spot.note || ""}`;
  const isSitDownChainOrVenue =
    /\b(sit[- ]?down|pub|tavern|roadhouse|steakhouse|bistro|bar\s*&?\s*grill|bar\s+and\s+grill|boston\s*pizza|east\s*side\s*mario|jack\s*astor|montana'?s|scaddabush|kelsey'?s|moxie'?s|milestones|earls|joey|swiss\s*chalet|lone\s*star|chuck'?s|shoeless\s*joe|wild\s*wing|st\.?\s*louis|beertown|brewery|trattoria|osteria|family\s*dining|casual\s*dining|team\s*dinner|large\s*group|banquet|reservation|full[- ]?service)\b/i.test(
      text
    );
  const isQuickSpot =
    /\b(sub|subs|subway|firehouse|jersey\s*mike|mr\.?\s*sub|burrito|quesada|chipotle|barburrito|mucho\s*burrito|shawarma|osmow|tahini|pita|wrap|wraps|pizza|domino|little\s*caesars|pizzeria|cafe|café|coffee|tim\s*hortons|starbucks|second\s*cup|smoothie|booster\s*juice|bowl|bowls|poke|freshii|panera|grab\s*&?\s*go|fast[- ]?casual|counter|drive[- ]?thru|takeout|take-out|quick|deli|bakery|bagel|sandwich|sandwiches|taco|tacos|five\s*guys|wendy|mcdonald|harvey|a&w|mary\s*brown|popeyes|chick-fil-a|kfc|express)\b/i.test(
      text
    );

  if (isSitDownChainOrVenue && !/\b(grab\s*&?\s*go|fast[- ]?casual|drive[- ]?thru|counter)\b/i.test(text)) {
    return "sit-down";
  }
  if (isQuickSpot) {
    return "quick";
  }
  return fallback;
}

export interface CityDiningSpot {
  name: string;
  type: string;
  diningStyle?: DiningStyle;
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

export function buildTravelRouteKey(origin: string, destination: string): string {
  const normOrigin = (origin || "").trim().toLowerCase().replace(/\s+/g, " ");
  const normDest = (destination || "").trim().toLowerCase().replace(/\s+/g, " ");
  return `${normOrigin}|${normDest}`;
}

export function getDynamicOriginPresets(
  teamHomeBase = "Ottawa, ON",
  hostTournamentCity = "Host City"
): string[] {
  const cleanHome = (teamHomeBase || "Ottawa, ON").trim();
  const baseCityName = cleanHome.split(",")[0].trim() || "Home";
  const normHome = cleanHome.toLowerCase();

  const westSuburb = normHome.includes("ottawa")
    ? "Kanata, ON"
    : `${baseCityName} West`;
  const eastSuburb = normHome.includes("ottawa")
    ? "Orléans, ON"
    : `${baseCityName} East`;

  const cleanHost = (hostTournamentCity || "Host City")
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

export const CORRIDOR_ORIGIN_PRESETS = getDynamicOriginPresets("Ottawa, ON", "Host City");

export function getGoogleMapsDirectionsUrl(origin: string, destination: string): string {
  const cleanOrigin = (origin || "").trim();
  const cleanDest = (destination || "").trim();
  const params = new URLSearchParams({
    api: "1",
    destination: cleanDest,
    travelmode: "driving",
    avoid: "tolls",
  });
  if (cleanOrigin) {
    params.set("origin", cleanOrigin);
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export interface CanonicalCorridorSpec {
  id: string;
  routeSummary: string;
  returnRouteSummary: string;
  disallowedPattern: RegExp;
  canonicalPitStops: DynamicPitStop[];
}

function normalizeCorridorGeo(value: string): string {
  return (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

const OTTAWA_METRO_RE =
  /\b(ottawa|kanata|orleans|nepean|barrhaven|stittsville|gloucester|vanier|manotick|gatineau|hull|aylmer)\b/i;
const MONTREAL_METRO_RE =
  /\b(montreal|laval|longueuil|brossard|pointe[- ]claire|dorval|saint[- ]laurent|st\.?\s*laurent|kirkland|beaconsfield|dollard[- ]des[- ]ormeaux|westmount|verdun|lasalle|lachine|anjou|boucherville|saint[- ]hubert|terrebonne|repentigny|blainville|vaudreuil)\b/i;
const TORONTO_GTA_RE =
  /\b(toronto|mississauga|brampton|vaughan|markham|oakville|burlington|richmond\s*hill|scarborough|etobicoke|north\s*york|east\s*york|pickering|ajax|whitby|oshawa|milton|newmarket|aurora|thornhill|woodbridge|concord|gta|greater\s*toronto)\b/i;

const OTTAWA_MTL_DISALLOWED_RE =
  /\b(vankleek|a-?20|20\s*e|20\s*w|autoroute\s*20|hwy\s*34|route\s*34|a-?30|autoroute\s*30|407|etr)\b/i;
const TORONTO_OTT_DISALLOWED_RE = /\b(407|etr|hwy\s*7|highway\s*7)\b/i;

export function resolveCanonicalCorridor(
  origin: string,
  destination: string
): CanonicalCorridorSpec | null {
  const normOrigin = normalizeCorridorGeo(origin);
  const normDest = normalizeCorridorGeo(destination);
  if (!normOrigin || !normDest) return null;

  const originOttawa = OTTAWA_METRO_RE.test(normOrigin);
  const destOttawa = OTTAWA_METRO_RE.test(normDest);
  const originMontreal = MONTREAL_METRO_RE.test(normOrigin);
  const destMontreal = MONTREAL_METRO_RE.test(normDest);
  const originGta = TORONTO_GTA_RE.test(normOrigin);
  const destGta = TORONTO_GTA_RE.test(normDest);

  if (originOttawa && destMontreal) {
    return {
      id: "ottawa-to-montreal",
      routeSummary: "Hwy 417 E → A-40 E",
      returnRouteSummary: "A-40 W → Hwy 417 W",
      disallowedPattern: OTTAWA_MTL_DISALLOWED_RE,
      canonicalPitStops: [
        {
          town: "Casselman, ON",
          highwayExit: "Hwy 417 Exit 66",
          driveTimeFromOrigin: "~45m",
          category: "Coffee & Fuel",
          fuelAndCoffeeOptions: "Tim Hortons, McDonald's, Esso, Petro-Canada, Clean Restrooms",
          addressQuery: "Hwy 417 Exit 66, Casselman, ON",
        },
        {
          town: "Rigaud, QC",
          highwayExit: "A-40 Exit 12 / 17",
          driveTimeFromOrigin: "~1h 20m",
          category: "Halfway Fuel & Restrooms",
          fuelAndCoffeeOptions: "Tim Hortons, Ultramar, Shell, Clean Restrooms",
          addressQuery: "Autoroute 40 Exit 12, Rigaud, QC",
        },
      ],
    };
  }

  if (originMontreal && destOttawa) {
    return {
      id: "montreal-to-ottawa",
      routeSummary: "A-40 W → Hwy 417 W",
      returnRouteSummary: "Hwy 417 E → A-40 E",
      disallowedPattern: OTTAWA_MTL_DISALLOWED_RE,
      canonicalPitStops: [
        {
          town: "Rigaud, QC",
          highwayExit: "A-40 Exit 12 / 17",
          driveTimeFromOrigin: "~50m",
          category: "Coffee & Fuel",
          fuelAndCoffeeOptions: "Tim Hortons, Ultramar, Shell, Clean Restrooms",
          addressQuery: "Autoroute 40 Exit 12, Rigaud, QC",
        },
        {
          town: "Casselman, ON",
          highwayExit: "Hwy 417 Exit 66",
          driveTimeFromOrigin: "~1h 25m",
          category: "Final Fuel & Restrooms",
          fuelAndCoffeeOptions: "Tim Hortons, McDonald's, Esso, Petro-Canada, Clean Restrooms",
          addressQuery: "Hwy 417 Exit 66, Casselman, ON",
        },
      ],
    };
  }

  if (originGta && destOttawa) {
    return {
      id: "gta-to-ottawa",
      routeSummary: "Hwy 401 E → Hwy 416 N",
      returnRouteSummary: "Hwy 416 S → Hwy 401 W",
      disallowedPattern: TORONTO_OTT_DISALLOWED_RE,
      canonicalPitStops: [
        {
          town: "Port Hope, ON",
          highwayExit: "ONroute Port Hope (Hwy 401 E)",
          driveTimeFromOrigin: "~1h 05m",
          category: "Coffee & Fuel",
          fuelAndCoffeeOptions: "Tim Hortons, Starbucks, Wendy's, Canadian Tire Gas+, Clean Restrooms",
          addressQuery: "ONroute Port Hope, Hwy 401 Eastbound, Port Hope, ON",
        },
        {
          town: "Trenton, ON",
          highwayExit: "ONroute Trenton North (Hwy 401 E)",
          driveTimeFromOrigin: "~1h 50m",
          category: "Halfway Meal & Fuel",
          fuelAndCoffeeOptions: "Tim Hortons, Burger King, Popeyes, Esso, Clean Restrooms",
          addressQuery: "ONroute Trenton North, Hwy 401 Eastbound, Trenton, ON",
        },
        {
          town: "Odessa / Kingston, ON",
          highwayExit: "ONroute Odessa (Hwy 401 E)",
          driveTimeFromOrigin: "~2h 40m",
          category: "Quick Stretch & Coffee",
          fuelAndCoffeeOptions: "Tim Hortons, A&W, Shell, Clean Restrooms",
          addressQuery: "ONroute Odessa, Hwy 401 Eastbound, Odessa, ON",
        },
        {
          town: "Mallorytown, ON",
          highwayExit: "ONroute Mallorytown North (Hwy 401 E)",
          driveTimeFromOrigin: "~3h 15m",
          category: "Final Fuel & Restrooms",
          fuelAndCoffeeOptions: "Tim Hortons, Burger King, Esso, Clean Restrooms",
          addressQuery: "ONroute Mallorytown North, Hwy 401 Eastbound, Mallorytown, ON",
        },
      ],
    };
  }

  if (originOttawa && destGta) {
    return {
      id: "ottawa-to-gta",
      routeSummary: "Hwy 416 S → Hwy 401 W",
      returnRouteSummary: "Hwy 401 E → Hwy 416 N",
      disallowedPattern: TORONTO_OTT_DISALLOWED_RE,
      canonicalPitStops: [
        {
          town: "Mallorytown, ON",
          highwayExit: "ONroute Mallorytown South (Hwy 401 W)",
          driveTimeFromOrigin: "~1h 15m",
          category: "Coffee & Fuel",
          fuelAndCoffeeOptions: "Tim Hortons, Burger King, Esso, Clean Restrooms",
          addressQuery: "ONroute Mallorytown South, Hwy 401 Westbound, Mallorytown, ON",
        },
        {
          town: "Napanee, ON",
          highwayExit: "ONroute Napanee (Hwy 401 W)",
          driveTimeFromOrigin: "~2h 00m",
          category: "Halfway Meal & Fuel",
          fuelAndCoffeeOptions: "Tim Hortons, Harvey's, Swiss Chalet, Esso, Clean Restrooms",
          addressQuery: "ONroute Napanee, Hwy 401 Westbound, Napanee, ON",
        },
        {
          town: "Trenton, ON",
          highwayExit: "ONroute Trenton South (Hwy 401 W)",
          driveTimeFromOrigin: "~2h 40m",
          category: "Quick Stretch & Coffee",
          fuelAndCoffeeOptions: "Tim Hortons, Burger King, Esso, Clean Restrooms",
          addressQuery: "ONroute Trenton South, Hwy 401 Westbound, Trenton, ON",
        },
        {
          town: "Newcastle, ON",
          highwayExit: "ONroute Newcastle (Hwy 401 W)",
          driveTimeFromOrigin: "~3h 30m",
          category: "Final Fuel & Restrooms",
          fuelAndCoffeeOptions: "Tim Hortons, Starbucks, Wendy's, Canadian Tire Gas+, Clean Restrooms",
          addressQuery: "ONroute Newcastle, Hwy 401 Westbound, Newcastle, ON",
        },
      ],
    };
  }

  return null;
}

export function sanitizeDynamicTravelRoute(
  route: DynamicTravelRoutePayload
): DynamicTravelRoutePayload {
  const canonical = resolveCanonicalCorridor(route.origin, route.destination);
  if (!canonical) {
    return {
      ...route,
      corridorVersion: route.corridorVersion ?? CORRIDOR_ROUTE_VERSION,
    };
  }

  const existingStops = Array.isArray(route.pitStops) ? route.pitStops : [];
  const hasDisallowedStop = existingStops.some((stop) => {
    const combined = `${stop.town || ""} ${stop.highwayExit || ""} ${stop.addressQuery || ""}`;
    return canonical.disallowedPattern.test(combined);
  });

  return {
    ...route,
    routeSummary: canonical.routeSummary,
    pitStops:
      existingStops.length > 0 && !hasDisallowedStop
        ? existingStops
        : canonical.canonicalPitStops,
    corridorVersion: CORRIDOR_ROUTE_VERSION,
  };
}

export function getGoogleMapsDeepLink(address: string, origin?: string): string {
  return getGoogleMapsDirectionsUrl(origin || "", address);
}

export function getGoogleMapsSearchUrl(address: string): string {
  const raw = (address || "").trim();
  const tokens = raw
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map(encodeURIComponent);
  return `https://www.google.com/maps/search/?api=1&query=${tokens.join("+")}`;
}

export function getCityFuelAndFoodRecommendations(
  _cityRaw = "",
  _hotelAddress = "",
  _venueContext?: {
    venueName?: string;
    venueAddress?: string;
    venueCity?: string;
    hotelName?: string;
  }
): CityFuelRecommendations {
  // All corridor stops and venue fuel recommendations are generated dynamically
  // via POST /api/travel-route and POST /api/venue-fuel and cached in Supabase + localStorage.
  // Zero hardcoded highway corridors or static city dictionaries.
  return {
    corridorFoodSpots: [],
    dinnerSpots: [],
    quickLunchSpots: [],
    coffeeSpots: [],
  };
}

export function calibrateHighwayDurationMinutes(
  distanceKm: number,
  rawDurationMinutes: number
): number {
  if (!Number.isFinite(rawDurationMinutes) || rawDurationMinutes <= 0) return 0;
  const roundedRaw = Math.round(rawDurationMinutes);
  if (!Number.isFinite(distanceKm) || distanceKm < 80) {
    return roundedRaw;
  }
  const impliedSpeedKmh = distanceKm / (roundedRaw / 60);
  if (impliedSpeedKmh < 88) {
    return Math.max(5, Math.round((distanceKm / 92) * 60));
  }
  return roundedRaw;
}

export function formatDurationMinutes(totalMins: number): string {
  if (!Number.isFinite(totalMins) || totalMins <= 0) return "Calculating...";
  const rounded = Math.round(totalMins);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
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

function parseDriveTimeLabelToMinutes(label?: string): number | null {
  if (!label) return null;
  const hMatch = label.match(/(\d+)\s*h/i);
  const mMatch = label.match(/(\d+)\s*m/i);
  const hours = hMatch ? parseInt(hMatch[1], 10) : 0;
  const mins = mMatch ? parseInt(mMatch[1], 10) : 0;
  const total = hours * 60 + mins;
  return total > 0 ? total : null;
}

export interface CorridorComputeOptions {
  direction?: CorridorDirection;
  teamHomeBase?: string;
  finalGameTipOffMinutes?: number;
  finalGameDayLabel?: string;
  finalGameVenue?: string;
  destinationAddress?: string;
  schedulePending?: boolean;
  dynamicRoute?: DynamicTravelRoutePayload | null;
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
  const userOrigin =
    (rawOrigin || teamHomeBase).replace(/\s*\(Host City\)$/i, "").trim() || teamHomeBase;
  const destAddr = (options.destinationAddress || destinationCity || "").trim();
  const dynamicRoute = options.dynamicRoute || null;

  const hasDynamicRoute = Boolean(
    dynamicRoute &&
      Number.isFinite(dynamicRoute.distanceKm) &&
      dynamicRoute.distanceKm > 0 &&
      Number.isFinite(dynamicRoute.durationMinutes) &&
      dynamicRoute.durationMinutes > 0
  );

  const distanceKm = hasDynamicRoute ? Math.round(dynamicRoute!.distanceKm) : 0;
  const rawDurationMinutes = hasDynamicRoute ? Math.round(dynamicRoute!.durationMinutes) : 0;
  const durationMinutes = hasDynamicRoute
    ? calibrateHighwayDurationMinutes(distanceKm, rawDurationMinutes)
    : 0;
  const durationScaleFactor =
    rawDurationMinutes > 0 && durationMinutes > 0 && durationMinutes !== rawDurationMinutes
      ? durationMinutes / rawDurationMinutes
      : 1;
  const durationHours = durationMinutes / 60;

  const outboundCanonical = resolveCanonicalCorridor(userOrigin, destAddr || destinationCity);
  const returnCanonical = resolveCanonicalCorridor(destAddr || destinationCity, userOrigin);

  const outboundHighway = outboundCanonical
    ? outboundCanonical.routeSummary
    : hasDynamicRoute
      ? dynamicRoute!.routeSummary || `${userOrigin} ➔ ${destinationCity}`
      : `${userOrigin} ➔ ${destinationCity}`;
  const returnHighway = returnCanonical
    ? returnCanonical.routeSummary
    : hasDynamicRoute
      ? `Return via ${dynamicRoute!.routeSummary || `${destinationCity} ➔ ${userOrigin}`}`
      : `${destinationCity} ➔ ${userOrigin}`;

  const dynamicPitStops: DynamicPitStop[] =
    hasDynamicRoute && Array.isArray(dynamicRoute!.pitStops)
      ? dynamicRoute!.pitStops
      : [];
  const hasDisallowedDynamicStop = Boolean(
    outboundCanonical &&
      dynamicPitStops.some((stop) => {
        const combined = `${stop.town || ""} ${stop.highwayExit || ""} ${stop.addressQuery || ""}`;
        return outboundCanonical.disallowedPattern.test(combined);
      })
  );
  const rawPitStops: DynamicPitStop[] =
    outboundCanonical && (dynamicPitStops.length === 0 || hasDisallowedDynamicStop)
      ? outboundCanonical.canonicalPitStops
      : dynamicPitStops;

  const orderedPitStops =
    direction === "trip_home" ? [...rawPitStops].reverse() : rawPitStops;

  const routeOriginForStops =
    direction === "trip_home" ? destAddr || destinationCity : userOrigin;

  const stops: CorridorStop[] = orderedPitStops.map((stop, index) => {
    const town = (stop.town || "Highway Stop").trim();
    const highwayExit = (stop.highwayExit || "Main Highway Corridor").trim();
    const category = (stop.category || "Fuel & Coffee").trim();
    const addressQuery = (stop.addressQuery || `${town}, ${highwayExit}`).trim();

    let elapsedDriveLabel = (stop.driveTimeFromOrigin || "").trim();
    const rawStopMins = parseDriveTimeLabelToMinutes(stop.driveTimeFromOrigin);
    const scaledStopMins =
      rawStopMins !== null && durationScaleFactor !== 1
        ? Math.max(10, Math.round((rawStopMins * durationScaleFactor) / 5) * 5)
        : rawStopMins;

    if (direction === "trip_home" && durationMinutes > 0) {
      if (scaledStopMins !== null && scaledStopMins < durationMinutes) {
        const returnMins = Math.max(15, Math.round((durationMinutes - scaledStopMins) / 5) * 5);
        elapsedDriveLabel = `~${formatDurationMinutes(returnMins)} into return drive`;
      } else {
        const frac = (index + 1) / (orderedPitStops.length + 1);
        const estMins = Math.max(15, Math.round((durationMinutes * frac) / 5) * 5);
        elapsedDriveLabel = `~${formatDurationMinutes(estMins)} into return drive`;
      }
    } else if (scaledStopMins !== null && durationScaleFactor !== 1) {
      elapsedDriveLabel = `~${formatDurationMinutes(scaledStopMins)} into drive`;
    } else if (elapsedDriveLabel && !/drive/i.test(elapsedDriveLabel)) {
      elapsedDriveLabel = `${elapsedDriveLabel} into drive`;
    } else if (!elapsedDriveLabel && durationMinutes > 0) {
      const frac = (index + 1) / (orderedPitStops.length + 1);
      const estMins = Math.max(15, Math.round((durationMinutes * frac) / 5) * 5);
      elapsedDriveLabel = `~${formatDurationMinutes(estMins)} into drive`;
    }

    return {
      id: `corridor-stop-${direction}-${index + 1}`,
      title: highwayExit && !town.toLowerCase().includes(highwayExit.toLowerCase())
        ? `${town} — ${highwayExit}`
        : town,
      highwayExit,
      elapsedDriveLabel: elapsedDriveLabel || "Along route",
      milestoneTag: category,
      fuelAndCoffeeOptions:
        (stop.fuelAndCoffeeOptions || "").trim() ||
        `${category} • Fuel, coffee & restrooms along route`,
      addressQuery,
      googleMapsUrl: getGoogleMapsDirectionsUrl(routeOriginForStops, addressQuery),
    };
  });

  const pitStopBufferMins =
    durationHours >= 3.5 ? 30 : durationHours >= 2 ? 20 : durationHours > 0 ? 10 : 15;

  if (direction === "trip_home") {
    const finalTipOff = options.finalGameTipOffMinutes ?? 870; // Default 2:30 PM Sunday
    const finalDay = options.finalGameDayLabel || "Final Day";
    const finalVenueName = options.finalGameVenue || destinationVenue;
    const returnDepartMins = finalTipOff + 75 + 30;
    const estHomeArrivalMins = returnDepartMins + durationMinutes + pitStopBufferMins;

    return {
      direction,
      origin: `${destinationCity} (${finalVenueName})`,
      destination: userOrigin,
      destinationVenue: `${userOrigin} (Home Base)`,
      destinationAddress: userOrigin,
      destinationMapsUrl: getGoogleMapsDirectionsUrl(destAddr || destinationCity, userOrigin),
      highwayRouteSummary: returnHighway,
      distanceKm,
      durationMinutes,
      durationLabel: hasDynamicRoute ? `~${formatDurationMinutes(durationMinutes)}` : "Calculating...",
      pitStopBufferMinutes: hasDynamicRoute ? pitStopBufferMins : 0,
      totalDurationMinutes: hasDynamicRoute ? durationMinutes + pitStopBufferMins : 0,
      totalDurationLabel: hasDynamicRoute
        ? `~${formatDurationMinutes(durationMinutes + pitStopBufferMins)}`
        : "Calculating...",
      recommendedDepartureTitle: "Recommended Return Departure",
      recommendedDepartureLabel: options.schedulePending
        ? `Post-Finale (${finalDay})`
        : `${formatClockFromMinutes(returnDepartMins)} (${finalDay})`,
      departureContextNote: !hasDynamicRoute
        ? `Calculating live driving route from ${destinationCity} back to ${userOrigin}...`
        : options.schedulePending
          ? `Return route mapped via ${returnHighway} • Final departure time updates automatically once bracket tip-offs drop`
          : `Post-finale departure (Tip + 75m game + 30m buffer) • Est. Home ETA ~${formatClockFromMinutes(estHomeArrivalMins)}`,
      stops,
      isDynamicRoute: hasDynamicRoute,
    };
  }

  const recommendedDepartureMinutes =
    firstEventArrivalMinutes - durationMinutes - pitStopBufferMins;
  const recommendedDepartureLabel = !hasDynamicRoute
    ? options.schedulePending
      ? `Target 3:00 PM Check-In (${firstEventDayLabel})`
      : "Calculating..."
    : options.schedulePending
      ? `Target 3:00 PM Check-In (${firstEventDayLabel})`
      : `${formatClockFromMinutes(recommendedDepartureMinutes)} (${firstEventDayLabel})`;

  return {
    direction,
    origin: userOrigin,
    destination: destinationCity,
    destinationVenue,
    destinationAddress: destAddr,
    destinationMapsUrl: getGoogleMapsDirectionsUrl(userOrigin, destAddr || destinationCity),
    highwayRouteSummary: outboundHighway,
    distanceKm,
    durationMinutes,
    durationLabel: hasDynamicRoute ? `~${formatDurationMinutes(durationMinutes)}` : "Calculating...",
    pitStopBufferMinutes: hasDynamicRoute ? pitStopBufferMins : 0,
    totalDurationMinutes: hasDynamicRoute ? durationMinutes + pitStopBufferMins : 0,
    totalDurationLabel: hasDynamicRoute
      ? `~${formatDurationMinutes(durationMinutes + pitStopBufferMins)}`
      : "Calculating...",
    recommendedDepartureTitle: options.schedulePending
      ? "Hotel Base Camp Check-In Target"
      : "Recommended Departure Call",
    recommendedDepartureLabel,
    departureContextNote: !hasDynamicRoute
      ? `Calculating live driving route from ${userOrigin} to ${destinationVenue}...`
      : options.schedulePending
        ? `Route mapped to ${destinationVenue} (${destAddr}) • Includes ${pitStopBufferMins}m pit-stop buffer`
        : `Includes ${pitStopBufferMins}m pit-stop buffer to make ${formatClockFromMinutes(firstEventArrivalMinutes)} arrival call`,
    stops,
    isDynamicRoute: hasDynamicRoute,
  };
}
