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
  const venueLabel = (venueContext?.venueName || "").trim() || "Primary Gym";
  const venueAddr = (venueContext?.venueAddress || "").trim();
  const venueCityText = (venueContext?.venueCity || venueAddr || venueLabel || cityRaw || "").toLowerCase();

  const hotelLabel = (venueContext?.hotelName || "").trim() || (hotelAddress || "").trim() || "Team Hotel";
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

  // 1. Midday Fuel & Coffee — anchored to Primary Saturday Game Venue
  const isVenueOakville = venueCityText.includes("oakville") || venueCityText.includes("burlington");
  const isVenueMississauga =
    venueCityText.includes("mississauga") ||
    venueCityText.includes("rick hansen") ||
    venueCityText.includes("meadowvale") ||
    venueCityText.includes("erin mills");
  const isVenueBrampton =
    venueCityText.includes("brampton") ||
    venueCityText.includes("central peel") ||
    venueCityText.includes("westcreek");
  const isVenueRenfrew =
    venueCityText.includes("renfrew") ||
    venueCityText.includes("myfm") ||
    /\brci\b/i.test(venueCityText);
  const isVenueRichmondHill =
    venueCityText.includes("richmond hill") ||
    venueCityText.includes("holy trinity") ||
    venueCityText.includes("bayview");
  const isVenueNorthBay =
    venueCityText.includes("north bay") ||
    venueCityText.includes("nipissing") ||
    venueCityText.includes("canadore") ||
    venueCityText.includes("chippewa") ||
    venueCityText.includes("west ferris");

  let quickLunchSpots: CityDiningSpot[];
  let coffeeSpots: CityDiningSpot[];

  if (isVenueOakville) {
    quickLunchSpots = [
      {
        name: "Fortinos Hot Bar & Panini Counter",
        type: "Deli Wraps, Pasta & Salad Bar",
        distance: `4 min drive near ${venueLabel}`,
        note: "Huge fresh hot bar, grilled paninis, fruit & hydration — ideal between weekend games.",
        address: "Upper Middle Rd, Burlington, ON",
      },
      {
        name: "Firehouse Subs (Burlington / Oakville)",
        type: "Hot & Cold Subs",
        distance: `5 min drive near ${venueLabel}`,
        note: "Quick hearty subs, easy seating for athletes & parents between games.",
        address: "Burlington, ON",
      },
      {
        name: "Freshii (Dorval Crossing)",
        type: "Smoothies & Bowls",
        distance: `3 min drive near ${venueLabel}`,
        note: "Fast wraps, protein bowls, energizing smoothies. Order ahead on app.",
        address: "Dorval Dr, Oakville, ON",
      },
      {
        name: "Booster Juice",
        type: "Smoothies & Paninis",
        distance: `3 min drive near ${venueLabel}`,
        note: "Quick athlete fuel & hydration between back-to-back games.",
        address: "Oakville, ON",
      },
    ];
    coffeeSpots = [
      {
        name: "Tribeca Coffee Co. (Oakville)",
        distance: `4 min drive near ${venueLabel}`,
        type: "Sit Down & Wi-Fi",
        note: "Craft espresso, warm pastries, great parent lounge spot near Dorval",
        address: "Oakville, ON",
      },
      {
        name: "Tim Hortons (Dorval Crossing)",
        distance: `2 min drive near ${venueLabel}`,
        type: "Drive-Thru",
        note: "Right off Dorval Dr & QEW — fast mobile order pickup before tip-off",
        address: "Dorval Dr, Oakville, ON",
      },
      {
        name: "Peach Coffee Co. (Burlington)",
        distance: `5 min drive near ${venueLabel}`,
        type: "Specialty / Fast",
        note: "Close to Notre Dame CSS for Sunday morning coffee run",
        address: "Burlington, ON",
      },
    ];
  } else if (isVenueMississauga) {
    quickLunchSpots = [
      {
        name: "Osmow's Shawarma & Grill (Mississauga)",
        type: "Protein Bowls & Wraps",
        distance: `5 min drive near ${venueLabel}`,
        note: "Fast chicken/rice bowls & wraps between Saturday games.",
        address: "Hurontario St & Matheson Blvd, Mississauga, ON",
      },
      {
        name: "Freshii & Subway (Heartland / Mississauga)",
        type: "Wraps, Smoothies & Sub Platters",
        distance: `6 min drive near ${venueLabel}`,
        note: "Quick healthy wraps, smoothies, and team sub platters near the gym.",
        address: "Mavis Rd & Britannia Rd, Mississauga, ON",
      },
      {
        name: "Booster Juice & Panera Bread (Heartland)",
        type: "Smoothies, Soups & Half-Sandwiches",
        distance: `6 min drive near ${venueLabel}`,
        note: "Light athlete fuel, fruit smoothies & hydration between tip-offs.",
        address: "Heartland Town Centre, Mississauga, ON",
      },
      {
        name: "Longo's / Whole Foods Hot Bar (Mississauga)",
        type: "Deli Wraps, Pasta & Salad Bar",
        distance: `7 min drive near ${venueLabel}`,
        note: "Fresh pasta bar, sandwiches, fruit cups, and sports drinks.",
        address: "Mississauga, ON",
      },
    ];
    coffeeSpots = [
      {
        name: "Tim Hortons (Mississauga — Near Venue)",
        distance: `3 min drive near ${venueLabel}`,
        type: "Drive-Thru & Mobile Pickup",
        note: "Fast morning coffee & breakfast run right near the gym.",
        address: venueAddr || "Mississauga, ON",
      },
      {
        name: "Starbucks (Heartland / Matheson — Mississauga)",
        distance: `5 min drive near ${venueLabel}`,
        type: "Sit Down, Wi-Fi & Mobile Order",
        note: "Easy espresso pickup and parent lounge between games.",
        address: "Matheson Blvd W, Mississauga, ON",
      },
      {
        name: "Second Cup Café (Mississauga)",
        distance: `6 min drive near ${venueLabel}`,
        type: "Specialty Espresso & Pastries",
        note: "Warm pastries and coffee close to the tournament courts.",
        address: "Mississauga, ON",
      },
    ];
  } else if (isVenueBrampton) {
    quickLunchSpots = [
      {
        name: "Osmow's Shawarma & Grill (Brampton)",
        type: "Protein Bowls & Wraps",
        distance: `4 min drive near ${venueLabel}`,
        note: "Fast chicken/rice bowls between games.",
        address: "70 Biscayne Crescent, Brampton, ON",
      },
      {
        name: "Freshii & Subway (Orion Gate Plaza — Brampton)",
        type: "Wraps, Smoothies & Sub Platters",
        distance: `5 min drive near ${venueLabel}`,
        note: "Quick healthy wraps, energizing smoothies, and pre-game sub trays.",
        address: "20 Biscayne Crescent, Brampton, ON",
      },
      {
        name: "Fortinos Hot Bar & Panini Counter (Brampton)",
        type: "Deli Wraps, Pasta & Salad Bar",
        distance: `6 min drive near ${venueLabel}`,
        note: "Full hot pasta bar, grilled paninis, fruit & Gatorade cases.",
        address: "55 Mountainash Rd, Brampton, ON",
      },
      {
        name: "Booster Juice & Panera Bread (Bramalea)",
        type: "Smoothies, Soups & Half-Sandwiches",
        distance: `7 min drive near ${venueLabel}`,
        note: "Ideal light athlete fuel & hydration between back-to-back games.",
        address: "25 Peel Centre Dr, Brampton, ON",
      },
    ];
    coffeeSpots = [
      {
        name: "Tim Hortons (Brampton — Near Venue)",
        distance: `3 min drive near ${venueLabel}`,
        type: "Drive-Thru & Mobile Pickup",
        note: "Fast morning coffee run near the gym.",
        address: venueAddr || "Brampton, ON",
      },
      {
        name: "Starbucks (Orion Gate / Biscayne Cres — Brampton)",
        distance: `5 min drive near ${venueLabel}`,
        type: "Sit Down, Wi-Fi & Mobile Order",
        note: "Great parent lounge and espresso stop between games.",
        address: "10 Biscayne Crescent, Brampton, ON",
      },
      {
        name: "Second Cup Café (Brampton — Queen & 410)",
        distance: `7 min drive near ${venueLabel}`,
        type: "Specialty Espresso & Pastries",
        note: "Warm pastries and coffee close to the tournament courts.",
        address: "25 Peel Centre Dr, Brampton, ON",
      },
    ];
  } else if (isVenueRenfrew) {
    quickLunchSpots = [
      {
        name: "Stacked Pancake & Breakfast House",
        type: "Breakfast & Lunch",
        distance: "~4 min from myFM Centre",
        note: "Close to myFM Centre — hearty breakfast, sandwiches & quick sit-down lunch.",
        address: "640 O'Brien Rd, Renfrew, ON",
      },
      {
        name: "Karras' Way",
        type: "Pizza, Subs & Group Takeout",
        distance: "~5 min from myFM Centre",
        note: "Fast pizza, hot subs & easy group takeout between games.",
        address: "194 Raglan St S, Renfrew, ON",
      },
      {
        name: "Ottawa Valley Coffee",
        type: "Sandwiches & Baked Goods",
        distance: "~5 min from myFM Centre",
        note: "Fresh breakfast sandwiches, wraps & baked goods.",
        address: "239 Raglan St S, Renfrew, ON",
      },
      {
        name: "Subway (Renfrew — O'Brien Rd)",
        type: "Subs & Wraps",
        distance: "~3 min from myFM Centre",
        note: "Quick custom subs and wraps for between-game turnaround.",
        address: "680 O'Brien Rd, Renfrew, ON",
      },
    ];
    coffeeSpots = [
      {
        name: "Tim Hortons",
        distance: "~3 min from myFM Centre",
        type: "Drive-Thru & Mobile Order",
        note: "Fast morning coffee, bagels & mobile pickup on O'Brien Rd.",
        address: "780 O'Brien Rd, Renfrew, ON",
      },
      {
        name: "Ottawa Valley Coffee",
        distance: "~5 min from myFM Centre",
        type: "Local Specialty Coffee",
        note: "Local specialty coffee, breakfast sandwiches & baked goods.",
        address: "239 Raglan St S, Renfrew, ON",
      },
      {
        name: "Bonnechere Bakery & Bistro",
        distance: "~5 min from myFM Centre",
        type: "Bakery & Bistro",
        note: "Fresh sandwiches, soup & pastries downtown Renfrew.",
        address: "Bonnechere Bakery & Bistro, Renfrew, ON",
      },
    ];
  } else if (isVenueRichmondHill) {
    quickLunchSpots = [
      {
        name: "Pita Pit (Bayview & Elgin Mills)",
        type: "Pita Wraps & Protein Bowls",
        distance: `3 min drive near ${venueLabel}`,
        note: "Custom pita wraps & protein bowls; fast counter service between games.",
        address: "10815 Bayview Ave, Richmond Hill, ON",
      },
      {
        name: "Osmow's Shawarma (Richmond Hill)",
        type: "Chicken & Rice Bowls",
        distance: `3 min drive near ${venueLabel}`,
        note: "Fast chicken/rice bowls & wraps right down Bayview Ave.",
        address: "10815 Bayview Ave, Richmond Hill, ON",
      },
      {
        name: "Freshii (Richmond Hill — Yonge & Elgin Mills)",
        type: "Wraps, Bowls & Smoothies",
        distance: `5 min drive near ${venueLabel}`,
        note: "Energizing wraps, warm bowls & smoothies; mobile order ahead.",
        address: "10720 Yonge St, Richmond Hill, ON",
      },
      {
        name: "Firehouse Subs (Richmond Hill)",
        type: "Hot & Cold Subs",
        distance: `5 min drive near ${venueLabel}`,
        note: "Hearty hot & cold subs with quick seating for athletes and parents.",
        address: "10720 Yonge St, Richmond Hill, ON",
      },
      {
        name: "Booster Juice (Richmond Hill)",
        type: "Smoothies & Paninis",
        distance: `4 min drive near ${venueLabel}`,
        note: "Quick athlete smoothies & grilled paninis between tip-offs.",
        address: "1070 Major Mackenzie Dr E, Richmond Hill, ON",
      },
    ];
    coffeeSpots = [
      {
        name: "Tim Hortons (Bayview & Elgin Mills)",
        distance: `3 min drive near ${venueLabel}`,
        type: "Drive-Thru & Mobile Pickup",
        note: "Fast drive-thru & mobile order pickup right down Bayview Ave.",
        address: "10815 Bayview Ave, Richmond Hill, ON",
      },
      {
        name: "Starbucks (Bayview & Elgin Mills)",
        distance: `3 min drive near ${venueLabel}`,
        type: "Espresso & Mobile Order",
        note: "Espresso, breakfast sandwiches & mobile ahead order 3 mins from gym.",
        address: "10815 Bayview Ave, Richmond Hill, ON",
      },
      {
        name: "Aroma Espresso Bar (Richmond Hill)",
        distance: `5 min drive near ${venueLabel}`,
        type: "Sit Down & Wi-Fi",
        note: "Sit-down espresso, fresh pastries & Wi-Fi for parents between games.",
        address: "10720 Yonge St, Richmond Hill, ON",
      },
      {
        name: "COBS Bread (Elgin Mills)",
        distance: `3 min drive near ${venueLabel}`,
        type: "Bakery & Morning Fuel",
        note: "Fresh bagels, scones & baked goods for early morning tip-offs.",
        address: "10815 Bayview Ave, Richmond Hill, ON",
      },
    ];
  } else if (isVenueNorthBay) {
    quickLunchSpots = [
      {
        name: "Pita Pit (North Bay — McKeown Ave)",
        type: "Pita Wraps & Protein Bowls",
        distance: `4 min drive near ${venueLabel}`,
        note: "Fresh pita wraps & protein bowls; fast team takeout between games.",
        address: "955 McKeown Ave, North Bay, ON",
      },
      {
        name: "Quesada Burritos & Tacos (North Bay)",
        type: "Burritos & Rice Bowls",
        distance: `4 min drive near ${venueLabel}`,
        note: "Fast burritos, bowls & tacos right off McKeown Ave.",
        address: "945 McKeown Ave, North Bay, ON",
      },
      {
        name: "Subway (North Bay — McKeown Ave)",
        type: "Subs & Wraps",
        distance: `4 min drive near ${venueLabel}`,
        note: "Quick custom subs and wraps for fast between-game turnaround.",
        address: "915 McKeown Ave, North Bay, ON",
      },
      {
        name: "Stacked Pancake & Breakfast House (North Bay)",
        type: "Breakfast & Lunch",
        distance: `4 min drive near ${venueLabel}`,
        note: "Hearty breakfast, sandwiches & quick sit-down lunch.",
        address: "935 McKeown Ave, North Bay, ON",
      },
      {
        name: "Booster Juice (North Bay)",
        type: "Smoothies & Paninis",
        distance: `5 min drive near ${venueLabel}`,
        note: "Quick smoothies & paninis for athlete hydration between games.",
        address: "1500 Fisher St, North Bay, ON",
      },
    ];
    coffeeSpots = [
      {
        name: "Tim Hortons (McKeown Ave, North Bay)",
        distance: `3 min drive near ${venueLabel}`,
        type: "Drive-Thru & Mobile Pickup",
        note: "Fast drive-thru & mobile order pickup before morning tip-off.",
        address: "915 McKeown Ave, North Bay, ON",
      },
      {
        name: "Starbucks (McKeown Ave, North Bay)",
        distance: `4 min drive near ${venueLabel}`,
        type: "Espresso & Mobile Order",
        note: "Espresso, breakfast sandwiches & mobile order ahead.",
        address: "955 McKeown Ave, North Bay, ON",
      },
      {
        name: "Twiggs Coffee Roasters (North Bay)",
        distance: `5 min drive near ${venueLabel}`,
        type: "Local Specialty Coffee",
        note: "Local specialty coffee, fresh baked goods & sit-down lounge.",
        address: "473 Fraser St, North Bay, ON",
      },
      {
        name: "McDonald's / McCafé (McKeown Ave)",
        distance: `4 min drive near ${venueLabel}`,
        type: "Drive-Thru",
        note: "Quick drive-thru coffee & breakfast sandwiches.",
        address: "940 McKeown Ave, North Bay, ON",
      },
    ];
  } else {
    quickLunchSpots = [];
    coffeeSpots = [];
  }

  // 2. Team Dinner — anchored to Team Hotel (falling back to last Saturday game venue / city)
  const isHotelOakville = hotelCityText.includes("oakville") || hotelCityText.includes("burlington");
  const isHotelMississauga = hotelCityText.includes("mississauga");
  const isHotelBrampton = hotelCityText.includes("brampton") || hotelCityText.includes("westcreek");
  const isHotelRenfrew = hotelCityText.includes("renfrew") || isVenueRenfrew;
  const isHotelRichmondHill = hotelCityText.includes("richmond hill") || isVenueRichmondHill;
  const isHotelNorthBay = hotelCityText.includes("north bay") || isVenueNorthBay;

  let dinnerSpots: CityDiningSpot[];
  if (isHotelOakville) {
    dinnerSpots = [
      {
        name: "Beertown Public House (Oakville)",
        type: "Team Sit-Down",
        distance: `6 min drive from ${hotelLabel}`,
        note: "Large group tables and athlete-friendly menu",
        phone: "(905) 849-8696",
        address: "271 Cornwall Rd, Oakville, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Scaddabush Italian Kitchen (Oakville)",
        type: "Pasta & Team Tables",
        distance: `5 min drive from ${hotelLabel}`,
        note: "Pre-game pasta bowls & shareable team platters",
        phone: "(905) 829-0070",
        address: "2095 Winston Park Dr, Oakville, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "State & Main Kitchen (Oakville)",
        type: "Casual / Group Seating",
        distance: `8 min drive from ${hotelLabel}`,
        note: "Easy group seating for parents & players",
        phone: "(289) 291-0022",
        address: "478 Dundas St W, Oakville, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Boston Pizza (Oakville — Dorval)",
        type: "Pasta, Pizza & Team Tables",
        distance: `4 min drive from ${hotelLabel}`,
        note: "Classic team carb-load spot with easy large group reservations.",
        phone: "(905) 338-0001",
        address: "2011 Winston Park Dr, Oakville, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
    ];
  } else if (isHotelMississauga) {
    dinnerSpots = [
      {
        name: "Jack Astor's Bar & Grill (Mississauga — Heartland)",
        type: "Team Sit-Down & Large Groups",
        distance: `5 min drive from ${hotelLabel}`,
        note: "Accommodates 20+ player & parent tables right in Heartland Town Centre.",
        phone: "(905) 568-3343",
        address: "5960 Mavis Rd, Mississauga, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Scaddabush Italian Kitchen (Square One / Mississauga)",
        type: "Pasta & Team Tables",
        distance: `6 min drive from ${hotelLabel}`,
        note: "Fresh pasta bowls & shareable team platters near the hotel.",
        phone: "(905) 277-4600",
        address: "209 Rathburn Rd W, Mississauga, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Boston Pizza (Mississauga — Hurontario)",
        type: "Pasta, Pizza & Team Tables",
        distance: `5 min drive from ${hotelLabel}`,
        note: "Classic team carb-load spot with easy group reservations.",
        phone: "(905) 890-2222",
        address: "5065 Hurontario St, Mississauga, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Beertown Public House (Mississauga)",
        type: "Team Sit-Down & Large Groups",
        distance: `6 min drive from ${hotelLabel}`,
        note: "Large group tables and athlete-friendly menu near Square One.",
        phone: "(905) 277-2337",
        address: "100 City Centre Dr, Mississauga, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
    ];
  } else if (isHotelBrampton) {
    dinnerSpots = [
      {
        name: "Jack Astor's Bar & Grill (Brampton — Orion Gate)",
        type: "Team Sit-Down & Large Groups",
        distance: `4 min drive from ${hotelLabel}`,
        note: "Right across Steeles Ave near Hwy 410 — accommodates 20+ player & parent tables.",
        phone: "(905) 455-5225",
        address: "20 Biscayne Crescent, Brampton, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Boston Pizza (Brampton — Steeles & Great Lakes)",
        type: "Pasta, Pizza & Team Tables",
        distance: `5 min drive from ${hotelLabel}`,
        note: "Classic team carb-load spot with easy group seating.",
        phone: "(905) 459-0990",
        address: "80 Great Lakes Dr, Brampton, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Lone Star Texas Grill / Chuck's Roadhouse (Brampton)",
        type: "Casual / Group Seating",
        distance: `6 min drive from ${hotelLabel}`,
        note: "Fast group seating off Hurontario & County Court Blvd.",
        phone: "(905) 454-0150",
        address: "200 County Ct Blvd, Brampton, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Scaddabush / East Side Mario's (Brampton)",
        type: "Pasta & Team Tables",
        distance: `6 min drive from ${hotelLabel}`,
        note: "Hearty pasta, salad & bread for hungry teams.",
        phone: "(905) 458-9200",
        address: "10020 Hurontario St, Brampton, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
    ];
  } else if (isHotelRenfrew) {
    dinnerSpots = [
      {
        name: "Finnigan's Roadhouse",
        type: "Team Sit-Down & Large Groups",
        distance: "~5 min from myFM Centre",
        note: "Spacious casual dining for players, coaches & families.",
        phone: "",
        address: "302 Raglan St S, Renfrew, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Stacked Pancake & Breakfast House",
        type: "Breakfast & Lunch • Close to myFM Centre",
        distance: "~4 min from myFM Centre",
        note: "Hearty meals and quick group seating near the rink/gym.",
        phone: "",
        address: "640 O'Brien Rd, Renfrew, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Karras' Way",
        type: "Pizza, Subs & Group Takeout",
        distance: "~5 min from myFM Centre",
        note: "Easy team pizza, pasta & sub takeout.",
        phone: "",
        address: "194 Raglan St S, Renfrew, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Boston Pizza (Renfrew)",
        type: "Pasta, Pizza & Team Tables",
        distance: "~4 min from myFM Centre",
        note: "Team pasta, pizza & group seating on O'Brien Rd.",
        phone: "",
        address: "640 O'Brien Rd, Renfrew, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
    ];
  } else if (isHotelRichmondHill) {
    dinnerSpots = [
      {
        name: "Boston Pizza (Richmond Hill — Yonge & Major Mackenzie)",
        type: "Pasta, Pizza & Team Tables",
        distance: `6 min drive from ${hotelLabel}`,
        note: "Classic team carb-load spot with pasta, pizza & easy large group reservations.",
        phone: "(905) 780-2222",
        address: "10060 Yonge St, Richmond Hill, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "East Side Mario's (Richmond Hill — Yonge St)",
        type: "Pasta & Team Tables",
        distance: `5 min drive from ${hotelLabel}`,
        note: "All-you-can-eat soup, salad, bread & hearty pasta plates for hungry teams.",
        phone: "(905) 737-4444",
        address: "10909 Yonge St, Richmond Hill, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Jack Astor's Bar & Grill (Richmond Hill — Hwy 7)",
        type: "Team Sit-Down & Large Groups",
        distance: `9 min drive from ${hotelLabel}`,
        note: "Accommodates 20+ player & parent tables with high-energy group seating.",
        phone: "(905) 881-5225",
        address: "155 East Beaver Creek Rd, Richmond Hill, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Scaddabush Italian Kitchen & Bar (Richmond Hill)",
        type: "Pasta & Shareable Platters",
        distance: `10 min drive from ${hotelLabel}`,
        note: "Fresh pasta bowls & shareable team platters; great for team dinners.",
        phone: "(905) 597-2874",
        address: "155 York Blvd, Richmond Hill, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Lone Star Texas Grill (Richmond Hill — Hwy 7)",
        type: "Casual / Group Seating",
        distance: `10 min drive from ${hotelLabel}`,
        note: "Spacious booths & group tables for players, coaches, and families.",
        phone: "(905) 709-3331",
        address: "125 York Blvd, Richmond Hill, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
    ];
  } else if (isHotelNorthBay) {
    dinnerSpots = [
      {
        name: "Boston Pizza (North Bay — Lakeshore Dr)",
        type: "Pasta, Pizza & Team Tables",
        distance: `7 min drive from ${hotelLabel}`,
        note: "Team favorite for pasta, pizza & large group tables.",
        phone: "(705) 495-2222",
        address: "770 Lakeshore Dr, North Bay, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "East Side Mario's (North Bay — McKeown Ave)",
        type: "Pasta & Team Tables",
        distance: `4 min drive from ${hotelLabel}`,
        note: "Hearty pasta, pizza & unlimited salad/bread for large team groups.",
        phone: "(705) 474-6666",
        address: "955 McKeown Ave, North Bay, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Cecil's Brewhouse & Kitchen (North Bay)",
        type: "Team Sit-Down & Large Groups",
        distance: `6 min drive from ${hotelLabel}`,
        note: "Spacious downtown sit-down dining for players, coaches & families.",
        phone: "(705) 472-8600",
        address: "300 Wyld St, North Bay, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "Montana's BBQ & Bar (North Bay — McKeown Ave)",
        type: "Casual / Group Seating",
        distance: `4 min drive from ${hotelLabel}`,
        note: "Large booths & group-friendly menu close to hotels and gyms.",
        phone: "(705) 495-4999",
        address: "960 McKeown Ave, North Bay, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
      {
        name: "The Station Tap House & Steak Co. (North Bay)",
        type: "Team Sit-Down",
        distance: `6 min drive from ${hotelLabel}`,
        note: "Accommodates larger team & parent groups with varied menu.",
        phone: "(705) 476-5400",
        address: "603 Oak St E, North Bay, ON",
        votes: 0,
        seats: 0,
        players: 0,
        adults: 0,
        percentage: 0,
        isLeading: false,
      },
    ];
  } else {
    dinnerSpots = [];
  }

  return {
    corridorFoodSpots,
    dinnerSpots,
    quickLunchSpots,
    coffeeSpots,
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
