import { NextRequest, NextResponse } from "next/server";
import { GoogleGenAI, Type } from "@google/genai";
import { supabase } from "@/lib/supabase";
import {
  computeTravelCorridor,
  getCityFuelAndFoodRecommendations,
} from "@/lib/corridor-engine";
import {
  buildVenueFuelKey,
  generateDynamicVenueFuel,
  saveVenueFuelToSupabase,
} from "@/lib/venue-fuel";
import { generateContentWithAutoModel } from "@/lib/gemini-model";
import { mergeAndDedupeGames, applyPartialTextPatchToGames, resolveVenueCity, inferCityFromContext } from "@/lib/parse-schedule";

export const maxDuration = 60;

export interface ExtractedGame {
  day: string;          // e.g. "Saturday, Oct 24"
  dateStr: string;      // e.g. "2026-10-24"
  tipOff: string;       // e.g. "3:45 PM" or "TBD (Tip-Off Pending)"
  arrivalCall: string;  // e.g. "3:15 PM" (30 min before tip) or "TBD"
  court: string;        // e.g. "Court 2" or "TBD"
  venueName: string;    // e.g. "St. Thomas Aquinas" or "TBD"
  venueAddress?: string;// e.g. "124 Dorval Dr, Oakville, ON"
  opponent: string;     // e.g. "Dragons de Gatineau - Gabriel" or "Game 1 - TBD (Tip-Off Pending)"
  jerseyColor: "White (Home)" | "Dark / Black (Away)";
  telemetryTag?: string;// e.g. "Home Opener" | "Back-to-Back" | "Morning Tip" | "Tip-Off Pending"
  isPlaceholder?: boolean;
}

const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "application/pdf",
]);

function buildUniqueSlug(tournamentName?: string, city?: string, teamName?: string): string {
  const cleanCity = (city || "").split(",")[0].trim();
  const parts = [tournamentName, cleanCity, teamName]
    .map((p) => (p || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""))
    .filter(Boolean);
  const combined = parts.join("-").replace(/-+/g, "-").replace(/^-+|-+$/g, "");
  return combined || "cybl-brampton-ottawa-elite";
}

function isGenericPlaceholderTeam(name?: string | null): boolean {
  if (!name) return true;
  const trimmed = name.trim();
  if (!trimmed) return true;
  return /^(test\s*team(\s*\d+)?|team\s*\d+|away\s*team|my\s*team)$/i.test(trimmed);
}

function normalizeCityLabel(cityRaw?: string | null): string {
  const cleaned = (cityRaw || "").trim();
  if (!cleaned || /^(tbd|away|unknown|null)$/i.test(cleaned)) {
    return "";
  }
  if (/,/.test(cleaned)) return cleaned;
  return `${cleaned}, ON`;
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const rawImages = formData.getAll("images");
    const singleFile = formData.get("file");
    const rawText = (formData.get("text") as string | null)?.trim() || "";
    const allInputs = singleFile ? [...rawImages, singleFile] : rawImages;
    const rawTeamNameInput = (formData.get("teamName") as string | null)?.trim() || "";
    const teamName = isGenericPlaceholderTeam(rawTeamNameInput) ? "Ottawa Elite U16" : rawTeamNameInput;
    const tournamentNameInput = (formData.get("tournamentName") as string | null)?.trim() || "";
    const requestedSlug = (formData.get("slug") as string | null)?.trim() || "";
    const existingGamesRaw = (formData.get("existingGames") as string | null)?.trim() || "";
    let existingGamesContext: any[] = [];
    if (existingGamesRaw) {
      try {
        const parsedExisting = JSON.parse(existingGamesRaw);
        if (Array.isArray(parsedExisting)) {
          existingGamesContext = parsedExisting;
        }
      } catch {
        // Ignore malformed existingGames JSON
      }
    }

    const imageFiles = allInputs.filter((item): item is File => item instanceof File && item.size > 0);

    if (imageFiles.length === 0 && !rawText) {
      return NextResponse.json(
        { success: false, error: "Please attach at least one tournament screenshot, PDF, or text announcement." },
        { status: 400 }
      );
    }

    const inlineParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];

    for (const file of imageFiles) {
      const lowerName = (file.name || "").toLowerCase();
      const inferredMime =
        file.type ||
        (lowerName.endsWith(".pdf")
          ? "application/pdf"
          : lowerName.endsWith(".webp")
            ? "image/webp"
            : lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg")
              ? "image/jpeg"
              : "image/png");
      if (!ALLOWED_MIME_TYPES.has(inferredMime)) {
        return NextResponse.json(
          { success: false, error: `Unsupported file type "${inferredMime}". Please upload PNG, JPG, WebP, or PDF files.` },
          { status: 400 }
        );
      }

      const arrayBuffer = await file.arrayBuffer();
      const base64Data = Buffer.from(arrayBuffer).toString("base64");
      inlineParts.push({
        inlineData: {
          mimeType: inferredMime === "image/jpg" ? "image/jpeg" : inferredMime,
          data: base64Data,
        },
      });
    }

    const systemInstruction = [
      "You are an expert sports tournament schedule and team logistics parser. Analyze the attached screenshot(s), PDF, or team chat/hotel announcement.",
      "CRITICAL GROUND-TRUTH RULE: Extract ONLY games, dates, and tip-off times explicitly visible in the provided image(s) or text. NEVER invent, estimate, or guess times for subsequent days (such as Sunday playoffs or finals) if they are not explicitly shown in the source.",
      "CRITICAL — MOBILE MESSAGING & CHAT SCREENSHOT RECOGNITION (TeamSnap, WhatsApp, iMessage, SportsEngine, TeamLinkt, SMS):",
      "1. Explicitly recognize mobile messaging / chat screenshots AND single-game mobile event screens (TeamLinkt, SportsEngine, GameChanger) in addition to bracket PDFs:",
      "   - TEAMLINKT / MOBILE EVENT SCREENSHOTS: When an image is a single-game event card with a top team header (e.g. 'Ottawa Elite U16/Grade 10 Boys'), a matchup line like 'at [Opponent]' or 'vs [Opponent]', an event date/time range like 'Sun Dec 6, 2026 1:00 PM - 2:30 PM', and 'Additional information -> Uniform: Black / White':",
      "     - Extract `teamName` from the top header.",
      "     - If matchup starts with 'at [Opponent]', set `opponent: '[Opponent]'` (strip 'at ') and `jerseyColor: 'Dark / Black (Away)'` (unless Uniform says White). If 'vs [Opponent]', set `opponent: '[Opponent]'` (strip 'vs ') and `jerseyColor: 'White (Home)'` (unless Uniform says Black/Dark).",
      "     - Extract `tipOff` as the event START time (e.g. '1:00 PM' from '1:00 PM - 2:30 PM'), `arrivalCall` as 30 minutes prior ('12:30 PM'), `day` as e.g. 'Sun, Dec 6', and `dateStr` as '2026-12-06'.",
      "     - If `Additional information` specifies `Uniform: Black` or `Uniform: White`, set `jerseyColor` accordingly ('Dark / Black (Away)' or 'White (Home)') and `isPlaceholder: false`.",
      "2. When text is structured as a chat message or coach/manager announcement:",
      "   - Search specifically for city names following words like 'in the [City] area', 'location: [City]', or 'in [City]' (e.g., 'games will be in the Brampton area' -> city: 'Brampton, ON').",
      "   - Search specifically for hotel blocks marked with 'Proposed hotel:', 'Hotel:', or lodging addresses (e.g., 'Fairfield Inn & Suites Toronto Brampton, 150 Westcreek Blvd, Brampton' -> hotel.name: 'Fairfield Inn & Suites Toronto Brampton', hotel.address: '150 Westcreek Blvd, Brampton').",
      "   - Extract dates from date ranges like 'Nov 21–22' or 'Nov 21-22' (default year to 2026, e.g. 'Nov 21–22, 2026').",
      "   - Extract team name if visible in the chat header or message sign-off (e.g., 'Ottawa Elite U16' or 'Ottawa Elite').",
      "   - Extract tournament or league name if mentioned (e.g., 'CYBL', 'CYBL Session', 'NPH Showcase').",
      "   - NEVER return generic fallback defaults like 'Test Team 1' or 'Team Hotel (Away)' when actual text is readable in the image.",
      "3. PRE-SCHEDULE / CHAT ANNOUNCEMENT HANDLING:",
      "   - Chat / team announcements like 'Hello team! The CYBL schedule is out... our first game is at noon on Saturday' are for travel/hotel/metadata notes ONLY — NEVER emit a standalone game entry when the opponent is unknown/TBD and actual game cards or schedules are present.",
      "   - ONLY if NO specific game cards/opponents exist anywhere in any attached image or text:",
      "     - Do NOT throw an error and NEVER invent or return mock Oakville data.",
      "     - Set schedulePending: true.",
      "     - Return placeholder weekend cards in `games`: Game 1 ('Game 1 - TBD (Tip-Off Pending)') and Game 2 ('Game 2 - TBD') with isPlaceholder: true.",
      "4. CONFIRMED SCHEDULE HANDLING:",
      "   - If actual game times and opponents ARE present in the input, set schedulePending: false and extract each game with 30-minute arrivalCall buffer and home/away jerseyColor ('White (Home)' vs 'Dark / Black (Away)').",
      "5. AFTERNOON ROUND-ROBIN / PLAYOFF & CONDITIONAL POOL-FINISH PLACEHOLDER DETECTION (MANDATORY):",
      "   - Whenever an uploaded schedule image contains an afternoon round-robin, playoff, or championship table (e.g., 'All Games at RCI for Final 2 Round Robin and Playoffs', '12:00PM', '2:40PM C Championship', '4:00PM B Championship', '5:20PM A Championship'), you MUST append a placeholder game entry to `games` even if the user's team name is NOT printed on those seeded lines:",
      "     - opponent: 'Afternoon Round Robin / Playoff TBD (Seeded from Pool Play)'",
      "     - tipOff: earliest afternoon playoff or round-robin time (e.g., '12:00 PM' or '2:40 PM')",
      "     - venueName: secondary gym if specified (e.g., 'RCI (Renfrew Collegiate Institute)')",
      "     - court: 'TBD'",
      "     - telemetryTag: 'SEEDING TBD'",
      "     - isPlaceholder: true",
      "   - ONLY extract conditional/bracket games that are EXPLICITLY printed in the uploaded image(s) or text with their stated day/time:",
      "     - First, if the schedule defines pools (e.g., 'POOL B: OTTAWA ELITE, GATINEAU DRAGONS, OTTAWA PHOENIX' or 'POOL D: ...'), identify which pool the target team belongs to (e.g., Pool B or Pool D).",
      "     - Extract EVERY bracket, placement, consolation, or elimination game explicitly shown that references that pool — including phrasing variations like '1ST IN POOL B', '2ND POOL B', '3RD POOL B', '1ST POOL D', '2ND POOL D', '3RD POOL D', '3RD PLACE GAME', and 'CHAMPIONSHIP GAME'.",
      "     - PARALLEL / IDENTICAL TIP-OFF TIME BRACKET PATHS (CRITICAL): When a bracket sheet shows BOTH a 1st-place and a 2nd-place semi-final (or placement game) for the target team's pool at the EXACT SAME tip-off time (for example, 'JA2: 1st Pool C vs. 1st Pool D' at 8:00 AM and 'JB2: 2nd Pool C vs. 2nd Pool D' at 8:00 AM), NEVER drop or omit the 1st-place path — instead, emit a SINGLE combined placeholder at that tip-off time with a combined `opponent` label that names both seeds and any printed bracket game codes, e.g.: 'Semi-Final (1st or 2nd in Pool D — JA2 / JB2)' (with `telemetryTag: 'SEEDING TBD'`, `isPlaceholder: true`, and `court: 'TBD'` or both venues/courts if shown).",
      "     - DIFFERENT TIP-OFF TIMES: When conditional games for the target team's pool are at DIFFERENT tip-off times on the same day (e.g., '5:00 PM — 1ST POOL A VS 2ND POOL B (SEMI-FINAL 1)' and '7:00 PM — 1ST IN POOL B VS 2ND POOL A (SEMI-FINAL 2)'), do NOT collapse them — emit EACH explicitly shown conditional slot as its own `isPlaceholder: true` entry.",
      "     - EXACT POOL CROSS-OVER FOR CONSOLATION: For Consolation / 3rd-place games, match the EXACT printed pool cross-over for the target team's pool (e.g., if the bracket prints '3rd Pool C vs. 3rd Pool D', label `opponent` as 'Consolation (3rd Pool C vs. 3rd Pool D)' or include the game code if printed) — never substitute a different pool letter.",
      "     - Give every conditional game a clear, human-readable `opponent` condition label, e.g.: 'Semi-Final (1st or 2nd in Pool D — JA2 / JB2)', 'Semi-Final 1 (If 2nd in Pool B)', 'Semi-Final 2 (If 1st in Pool B)', 'Consolation (3rd Pool C vs. 3rd Pool D)', '3rd Place Game (If Semifinal Loss)', or 'Championship Game (If Semifinal Win)', with `telemetryTag: 'SEEDING TBD'` and `isPlaceholder: true`.",
      "     - If the uploaded screenshot is a single-game update (e.g., just Saturday's 7:00 PM Semi-Final card), extract ONLY that game — NEVER invent or synthesize Sunday games.",
      "   - CITY RESOLUTION: Always resolve the real municipality/province for well-known venues (e.g., 'St. Pius X High School' -> 'Ottawa, ON'), or infer the city from the team's home city (e.g., 'Ottawa Elite' -> 'Ottawa, ON') when a local venue has no explicit city printed. NEVER output 'Host City' as `city` or `hostCity`.",
      "6. MULTI-SCREENSHOT EXHAUSTIVE EXTRACTION & SMART DEDUPLICATION:",
      "   - You may receive 10 to 15+ separate screenshots or PDF pages in a single request (e.g., individual game cards, scrolled schedule views, or multiple days).",
      "   - Inspect EVERY SINGLE attached image from first to last and extract EVERY distinct game shown across ALL images without dropping distinct opponents, dates, or times.",
      "   - If the exact same game (same date, tip-off time, and opponent) appears in two overlapping screenshots, emit it once with the richest venue/court/jersey details.",
    ].join("\n");

    const existingSummary =
      existingGamesContext.length > 0
        ? `Existing Scheduled Games (match by Game # / ordinal like "game one" / "first game", date, time, or opponent if the new text/screenshots update an existing game, e.g. 'game one is now white jerseys' or 'Game 2 moved to Court 3' — preserve the existing opponent/venue/date/time for any unchanged fields and set isPlaceholder: false):\n${existingGamesContext
            .map(
              (g: any, idx: number) =>
                `Game ${g.gameNumber ?? idx + 1}: ${g.dayLabel || g.day || ""} | ${g.opponent || "TBD"} | ${g.court || "TBD"} | ${g.venueName || ""} | ${g.jerseyColor || ""}`
            )
            .join("\n")}`
        : "";

    const userPrompt = [
      rawTeamNameInput && !isGenericPlaceholderTeam(rawTeamNameInput)
        ? `Target Team Context (override if chat header shows a specific team name): ${rawTeamNameInput}`
        : "Extract the team name from the chat header or schedule (e.g., 'Ottawa Elite U16').",
      tournamentNameInput ? `Tournament Context: ${tournamentNameInput}` : "",
      existingSummary,
      rawText ? `Additional Text / Announcement:\n${rawText}` : "",
      inlineParts.length > 1
        ? `CRITICAL: ${inlineParts.length} images are attached. Inspect ALL ${inlineParts.length} images and extract EVERY SINGLE game shown across all of them without skipping or deduplicating distinct opponents, dates, or times.`
        : "",
      "Extract all tournament metadata (tournamentName, teamName, city, dates), hotel details (name, address, rate, breakfastHours, checkoutTime), and every scheduled game (or schedulePending: true with placeholder games if tip-offs are not released yet).",
    ]
      .filter(Boolean)
      .join("\n");

    type ParsedSchedulePayload = {
      success: boolean;
      schedulePending?: boolean;
      tournamentName?: string;
      teamName?: string;
      city?: string;
      hostCity?: string;
      dates?: string;
      dateRange?: string;
      isSingleDay?: boolean;
      ocrSummary?: string;
      hotel?: {
        name?: string;
        address?: string;
        rate?: string;
        breakfastHours?: string;
        checkoutTime?: string;
      };
      games: ExtractedGame[];
    };

    let parsed: ParsedSchedulePayload | null = null;

    const candidateKeys = [
      process.env.GEMINI_API_KEY,
      process.env.GOOGLE_GENERATIVE_AI_API_KEY,
      process.env.GOOGLE_MAPS_API_KEY,
    ].filter((k): k is string => Boolean(k && k.trim()));

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        success: { type: Type.BOOLEAN },
        schedulePending: { type: Type.BOOLEAN },
        tournamentName: { type: Type.STRING, nullable: true, description: 'Short, clean tournament/event title ONLY (max 60 characters, e.g., "Renfrew Roundball Cup 2026"). NEVER include schedule analysis, summaries, or notes.' },
        teamName: { type: Type.STRING, nullable: true },
        city: { type: Type.STRING, nullable: true },
        hostCity: { type: Type.STRING, nullable: true, description: 'Host city and province/state, e.g. "Renfrew, ON" or "Mississauga, ON". Never default to Brampton unless Brampton is in the text/image.' },
        dates: { type: Type.STRING, nullable: true },
        dateRange: { type: Type.STRING, nullable: true, description: 'Formatted tournament date(s), e.g. "Fri, Nov 27, 2026" for a 1-day tournament or "Nov 21–22, 2026" for multi-day.' },
        isSingleDay: { type: Type.BOOLEAN, nullable: true, description: 'True when all games occur on the same calendar date.' },
        ocrSummary: { type: Type.STRING, nullable: true, description: 'Brief verbatim summary of section headers, secondary venue notes, and afternoon playoff/round-robin/championship schedules visible in the image(s).' },
        hotel: {
          type: Type.OBJECT,
          nullable: true,
          properties: {
            name: { type: Type.STRING, nullable: true },
            address: { type: Type.STRING, nullable: true },
            rate: { type: Type.STRING, nullable: true },
            breakfastHours: { type: Type.STRING, nullable: true },
            checkoutTime: { type: Type.STRING, nullable: true },
          },
        },
        games: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              day: { type: Type.STRING, description: 'e.g. "Sat, Nov 21" or "Saturday, Nov 21"' },
              dateStr: { type: Type.STRING, description: 'YYYY-MM-DD, e.g. "2026-11-21"' },
              tipOff: { type: Type.STRING, description: '12-hour time string, e.g. "3:45 PM", or "TBD (Tip-Off Pending)"' },
              arrivalCall: { type: Type.STRING, description: '30 minutes before tipOff, e.g. "3:15 PM", or "TBD"' },
              court: { type: Type.STRING, description: 'e.g. "Court 2" or "TBD"' },
              venueName: { type: Type.STRING, description: 'e.g. "Brampton Soccer Centre" or "TBD"' },
              venueAddress: { type: Type.STRING, nullable: true, description: 'Street address or city if shown' },
              opponent: { type: Type.STRING, description: 'Opponent team name, or "Game 1 - TBD (Tip-Off Pending)"' },
              jerseyColor: {
                type: Type.STRING,
                enum: ["White (Home)", "Dark / Black (Away)"],
              },
              telemetryTag: {
                type: Type.STRING,
                nullable: true,
                description: 'Optional contextual tag such as "Home Opener", "Back-to-Back", or "Tip-Off Pending"',
              },
              isPlaceholder: {
                type: Type.BOOLEAN,
                nullable: true,
              },
            },
            required: [
              "day",
              "dateStr",
              "tipOff",
              "arrivalCall",
              "court",
              "venueName",
              "opponent",
              "jerseyColor",
            ],
          },
        },
      },
      required: ["success", "schedulePending", "games"],
    };

    const BATCH_SIZE = 4;
    const imageBatches: Array<Array<{ inlineData: { mimeType: string; data: string } }>> = [];
    if (inlineParts.length === 0) {
      imageBatches.push([]);
    } else {
      for (let i = 0; i < inlineParts.length; i += BATCH_SIZE) {
        imageBatches.push(inlineParts.slice(i, i + BATCH_SIZE));
      }
    }

    let lastGeminiError: string | null = null;

    const isBusyOrRateLimitedError = (rawErr: string | null): boolean =>
      /429|503|RESOURCE_EXHAUSTED|UNAVAILABLE|high demand|quota|rate limit|timeout|aborted/i.test(
        String(rawErr || "")
      );

    const formatFriendlyVisionError = (rawErr: string | null): string => {
      const msg = String(rawErr || "").trim();
      if (/413|payload too large|entity too large/i.test(msg)) {
        return `Upload too large for server limit (${msg}). Try fewer screenshots at once.`;
      }
      if (/timeout|aborted|504/i.test(msg)) {
        return `Schedule scanner timed out while reading screenshots (${msg}). Please try again or upload in smaller batches.`;
      }
      if (isBusyOrRateLimitedError(msg)) {
        return `The schedule scanner is temporarily busy (${msg}). Please wait 30 seconds and try again.`;
      }
      if (/401|403|PERMISSION_DENIED|API key/i.test(msg)) {
        return `AI vision service authentication failed (${msg}).`;
      }
      return msg
        ? `Schedule scan failed: ${msg}`
        : "Schedule scan failed with an unknown error. Please try again or paste raw schedule text.";
    };

    const callOpenAiFallback = async (
      batchPrompt: string,
      batchParts: Array<{ inlineData: { mimeType: string; data: string } }>
    ): Promise<ParsedSchedulePayload | null> => {
      const openAiKey = (process.env.OPENAI_API_KEY || "").trim();
      if (!openAiKey) return null;
      const content: any[] = [
        {
          type: "text",
          text: `${systemInstruction}\n\n${batchPrompt}\n\nReturn ONLY a valid JSON object matching { success: boolean, schedulePending: boolean, tournamentName?: string, teamName?: string, city?: string, dates?: string, hotel?: { name?: string, address?: string, rate?: string, breakfastHours?: string, checkoutTime?: string }, games: Array<{ day, dateStr, tipOff, arrivalCall, court, venueName, venueAddress?, opponent, jerseyColor, telemetryTag?, isPlaceholder? }> }.`,
        },
        ...batchParts
          .filter((p) => p.inlineData.mimeType.startsWith("image/"))
          .map((p) => ({
            type: "image_url",
            image_url: {
              url: `data:${p.inlineData.mimeType};base64,${p.inlineData.data}`,
            },
          })),
      ];
      const openAiController = new AbortController();
      const openAiTimer = setTimeout(() => openAiController.abort(), 25000);
      let res: Response;
      try {
        res = await fetch("https://api.openai.com/v1/chat/completions", {
          method: "POST",
          signal: openAiController.signal,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${openAiKey}`,
          },
          body: JSON.stringify({
            model: "gpt-4o-mini",
            response_format: { type: "json_object" },
            max_tokens: 4096,
            messages: [{ role: "user", content }],
          }),
        });
      } finally {
        clearTimeout(openAiTimer);
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`OpenAI fallback failed (${res.status}): ${errText.slice(0, 200)}`);
      }
      const json = await res.json();
      const rawContent = json?.choices?.[0]?.message?.content;
      return rawContent ? (JSON.parse(rawContent) as ParsedSchedulePayload) : null;
    };

    const callAnthropicFallback = async (
      batchPrompt: string,
      batchParts: Array<{ inlineData: { mimeType: string; data: string } }>
    ): Promise<ParsedSchedulePayload | null> => {
      const anthropicKey = (process.env.ANTHROPIC_API_KEY || "").trim();
      if (!anthropicKey) return null;
      const content: any[] = [
        ...batchParts
          .filter((p) => p.inlineData.mimeType.startsWith("image/"))
          .map((p) => ({
            type: "image",
            source: {
              type: "base64",
              media_type: p.inlineData.mimeType,
              data: p.inlineData.data,
            },
          })),
        {
          type: "text",
          text: `${systemInstruction}\n\n${batchPrompt}\n\nReturn ONLY raw JSON (no markdown fences) matching { success: boolean, schedulePending: boolean, tournamentName?: string, teamName?: string, city?: string, dates?: string, hotel?: { name?: string, address?: string, rate?: string, breakfastHours?: string, checkoutTime?: string }, games: Array<{ day, dateStr, tipOff, arrivalCall, court, venueName, venueAddress?, opponent, jerseyColor, telemetryTag?, isPlaceholder? }> }.`,
        },
      ];
      const anthropicController = new AbortController();
      const anthropicTimer = setTimeout(() => anthropicController.abort(), 25000);
      let res: Response;
      try {
        res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          signal: anthropicController.signal,
          headers: {
            "Content-Type": "application/json",
            "x-api-key": anthropicKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify({
            model: "claude-3-5-sonnet-latest",
            max_tokens: 4096,
            messages: [{ role: "user", content }],
          }),
        });
      } finally {
        clearTimeout(anthropicTimer);
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(`Anthropic fallback failed (${res.status}): ${errText.slice(0, 200)}`);
      }
      const json = await res.json();
      const rawTextBlock = json?.content?.find((b: any) => b?.type === "text")?.text || "";
      const cleaned = rawTextBlock.replace(/^```json\s*/i, "").replace(/```\s*$/, "").trim();
      return cleaned ? (JSON.parse(cleaned) as ParsedSchedulePayload) : null;
    };

    const extractBatch = async (batchParts: Array<{ inlineData: { mimeType: string; data: string } }>) => {
      const batchPrompt =
        batchParts.length > 1
          ? `${userPrompt}\n\nBATCH INSTRUCTION: This batch contains ${batchParts.length} images. Extract EVERY SINGLE game shown in these ${batchParts.length} images without skipping or deduplicating distinct opponents/times.`
          : userPrompt;

      let sawTransient = false;

      const tryKey = async (candidateKey: string) => {
        try {
          const ai = new GoogleGenAI({ apiKey: candidateKey });
          const response = await generateContentWithAutoModel(
            ai,
            {
              contents: [
                {
                  role: "user",
                  parts: [{ text: batchPrompt }, ...batchParts],
                },
              ],
              config: {
                systemInstruction,
                maxOutputTokens: 8192,
                responseMimeType: "application/json",
                responseSchema,
              },
            },
            { timeoutMs: 45000 }
          );

          if (response.text) {
            return JSON.parse(response.text) as ParsedSchedulePayload;
          }
        } catch (innerErr: any) {
          const errMsg = innerErr?.message || String(innerErr);
          if (/503|429|500|UNAVAILABLE|high demand|timeout|aborted/i.test(errMsg)) {
            sawTransient = true;
          }
          if (!lastGeminiError || !/PERMISSION_DENIED.*Permission denied on the service/i.test(errMsg)) {
            lastGeminiError = errMsg;
          }
          console.warn("Gemini auto-model attempt failed, failing over:", errMsg.slice(0, 180));
        }
        return null;
      };

      for (const candidateKey of candidateKeys) {
        const result = await tryKey(candidateKey);
        if (result) return result;
      }

      if (sawTransient && candidateKeys[0]) {
        await new Promise((r) => setTimeout(r, 500));
        const retryResult = await tryKey(candidateKeys[0]);
        if (retryResult) return retryResult;
      }

      try {
        const openAiParsed = await callOpenAiFallback(batchPrompt, batchParts);
        if (openAiParsed) return openAiParsed;
      } catch (openAiErr: any) {
        lastGeminiError = openAiErr?.message || lastGeminiError;
      }

      try {
        const anthropicParsed = await callAnthropicFallback(batchPrompt, batchParts);
        if (anthropicParsed) return anthropicParsed;
      } catch (anthropicErr: any) {
        lastGeminiError = anthropicErr?.message || lastGeminiError;
      }

      return null;
    };

    const batchResults = (await Promise.all(imageBatches.map(extractBatch))).filter(
      (r): r is ParsedSchedulePayload => Boolean(r)
    );

    if (inlineParts.length > 0 && batchResults.length === 0 && !rawText) {
      const status = isBusyOrRateLimitedError(lastGeminiError) ? 429 : 502;
      return NextResponse.json(
        {
          success: false,
          error: formatFriendlyVisionError(lastGeminiError),
        },
        { status }
      );
    }

    if (batchResults.length > 0) {
      const rawCombinedGames: ExtractedGame[] = [];
      for (const res of batchResults) {
        if (Array.isArray(res.games)) {
          rawCombinedGames.push(...res.games);
        }
      }

      const finalMergedGames = mergeAndDedupeGames(rawCombinedGames);
      const realMergedGames = finalMergedGames.filter(
        (g) =>
          !g.isPlaceholder &&
          !/tbd|pending/i.test(g.tipOff || "") &&
          !/game\s*\d+\s*-\s*tbd|tip-off pending/i.test(g.opponent || "")
      );

      const firstNonEmpty = <T,>(getter: (r: ParsedSchedulePayload) => T | undefined): T | undefined => {
        for (const r of batchResults) {
          const val = getter(r);
          if (val !== undefined && val !== null && String(val).trim() !== "") return val;
        }
        return undefined;
      };

      parsed = {
        success: true,
        schedulePending: realMergedGames.length === 0 && batchResults.every((r) => Boolean(r.schedulePending)),
        tournamentName: firstNonEmpty((r) => r.tournamentName),
        teamName: firstNonEmpty((r) => r.teamName),
        city: firstNonEmpty((r) => r.city),
        hostCity: firstNonEmpty((r) => r.hostCity),
        dates: firstNonEmpty((r) => r.dates),
        dateRange: firstNonEmpty((r) => r.dateRange),
        isSingleDay: firstNonEmpty((r) => r.isSingleDay),
        ocrSummary: batchResults.map((r) => r.ocrSummary).filter(Boolean).join(" ") || undefined,
        hotel: firstNonEmpty((r) => (r.hotel?.name ? r.hotel : undefined)) || batchResults[0].hotel,
        games: finalMergedGames,
      };
    }

    // Regex & chat-text heuristic extraction if rawText is provided or if upstream vision key failed
    if (!parsed) {
      const cityMatch = rawText.match(/(?:in\s+the\s+|location:\s*|-\s*)([A-Za-z\s]+?)(?:\s+area|[.,\n]|$)/i);
      const hotelMatch = rawText.match(/(?:Proposed\s+hotel|Hotel)\s*:\s*([^\n.]+)/i);
      const dateMatch = rawText.match(/((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:\s*[-–]\s*\d{1,2})?(?:,?\s*\d{4})?)/i);
      const extractedCity =
        /\brenfrew\b|myfm\s*cent(?:re|er)|\brci\b/i.test(`${rawText} ${tournamentNameInput}`)
          ? "Renfrew, ON"
          : cityMatch?.[1]?.trim() || "";
      const rawHotelLine = hotelMatch?.[1]?.trim() || "";
      const hotelParts = rawHotelLine.split(",").map((s) => s.trim()).filter(Boolean);
      const fallbackHotelName = hotelParts[0] || "";
      const fallbackHotelAddr = hotelParts.length > 1 ? hotelParts.slice(1).join(", ") : "";

      // TeamLinkt / single-event text fallback
      const tlMatchup = rawText.match(/(?:^|\n)\s*(at|vs\.?)\s+([^\n]+?)(?:\n|$)/i);
      const tlDateTime = rawText.match(
        /\b((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,?\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:,?\s*\d{4})?)\s+(\d{1,2}:\d{2}\s*(?:AM|PM))(?:\s*[-–]\s*\d{1,2}:\d{2}\s*(?:AM|PM))?/i
      );
      const tlUniform = rawText.match(/Uniform\s*:\s*([^\n]+)/i);
      const fallbackGames: ExtractedGame[] =
        tlMatchup && tlDateTime
          ? [
              {
                day: tlDateTime[1].replace(/,?\s*\d{4}$/, "").trim(),
                dateStr: "",
                tipOff: tlDateTime[2].toUpperCase(),
                arrivalCall: "",
                court: "TBD",
                venueName: /renfrew/i.test(extractedCity) ? "myFM Centre" : "Tournament Venue",
                venueAddress: normalizeCityLabel(extractedCity),
                opponent: tlMatchup[2].trim(),
                jerseyColor:
                  /black|dark|away/i.test(tlUniform?.[1] || "") || /^at$/i.test(tlMatchup[1])
                    ? "Dark / Black (Away)"
                    : "White (Home)",
                isPlaceholder: false,
              },
            ]
          : [];

      parsed = {
        success: true,
        schedulePending: fallbackGames.length === 0,
        tournamentName: tournamentNameInput || "Weekend Tournament",
        teamName,
        city: normalizeCityLabel(extractedCity),
        hostCity: normalizeCityLabel(extractedCity),
        dates: dateMatch?.[1]
          ? /\d{4}/.test(dateMatch[1])
            ? dateMatch[1]
            : `${dateMatch[1]}, 2026`
          : "",
        hotel: {
          name: fallbackHotelName,
          address: fallbackHotelAddr,
          rate: `Team Room Block (${teamName})`,
          breakfastHours: "6:30 AM - 9:30 AM (Included)",
          checkoutTime: "12:00 PM",
        },
        games: fallbackGames,
      };
    }

    const sanitizeTournamentName = (raw?: string): string => {
      let cleaned = (raw || "").replace(/\s+/g, " ").trim();
      if (!cleaned) return "";
      cleaned = cleaned
        .replace(/\s*(?:[–-]\s*)?(?:Schedule Analysis|Combined Pool|Note\s*:).*$/i, "")
        .trim();
      if (cleaned.length > 65) {
        const sepMatch = cleaned.match(/^(.{4,60}?)\s+[–-]\s+/);
        if (sepMatch?.[1]) {
          cleaned = sepMatch[1].trim();
        }
      }
      if (cleaned.length > 60) {
        const sliced = cleaned.slice(0, 60);
        const lastSpace = sliced.lastIndexOf(" ");
        cleaned = (lastSpace > 20 ? sliced.slice(0, lastSpace) : sliced).trim();
      }
      return cleaned;
    };

    const parsedTournamentRaw = sanitizeTournamentName(parsed.tournamentName);
    const resolvedTournamentName =
      parsedTournamentRaw && !/away\s*weekend|test\s*team/i.test(parsedTournamentRaw)
        ? parsedTournamentRaw
        : sanitizeTournamentName(tournamentNameInput) || "Weekend Tournament";

    const parsedTeamClean = (parsed.teamName || "").trim();
    const resolvedTeamName =
      !isGenericPlaceholderTeam(parsedTeamClean)
        ? parsedTeamClean
        : teamName;

    const rawGames = Array.isArray(parsed.games) ? parsed.games : [];
    const partialTextPatch =
      existingGamesContext.length > 0 && rawText
        ? applyPartialTextPatchToGames(rawText, existingGamesContext)
        : null;

    const effectiveRawGames =
      partialTextPatch &&
      (rawGames.length === 0 ||
        rawGames.every(
          (g) =>
            g.isPlaceholder === true ||
            /tbd|pending/i.test(g.tipOff || "") ||
            /game\s*\d+\s*-\s*tbd|tip-off pending/i.test(g.opponent || "")
        ))
        ? partialTextPatch.map((pg: any) => ({
            day: pg.dayLabel || pg.day || "Tournament Day",
            dateStr: pg.dateStr || "",
            tipOff:
              pg.tipOff ||
              (typeof pg.tipOffMinutes === "number"
                ? `${Math.floor(pg.tipOffMinutes / 60) % 12 || 12}:${String(pg.tipOffMinutes % 60).padStart(2, "0")} ${pg.tipOffMinutes >= 720 ? "PM" : "AM"}`
                : "12:00 PM"),
            arrivalCall: pg.arrivalCall || "",
            court: pg.court || "TBD",
            venueName: pg.venueName || "Tournament Venue",
            venueAddress: pg.venueAddress || "",
            opponent: pg.opponent || "Opponent",
            jerseyColor: (pg.jerseyColor === "Dark / Black (Away)" ? "Dark / Black (Away)" : "White (Home)") as "White (Home)" | "Dark / Black (Away)",
            telemetryTag: pg.telemetryTag,
            isPlaceholder: false,
          }))
        : rawGames;

    const firstRealExtracted = effectiveRawGames.find((g) => !g.isPlaceholder) || effectiveRawGames[0];
    const resolvedCity =
      inferCityFromContext(parsed.hostCity || parsed.city, {
        teamName: resolvedTeamName,
        venueName: firstRealExtracted?.venueName,
        venueAddress: firstRealExtracted?.venueAddress,
        tournamentName: resolvedTournamentName,
        rawText,
      }) ||
      normalizeCityLabel(parsed.hostCity || parsed.city) ||
      "Ottawa, ON";

    const uniqueGameDays = Array.from(
      new Set(
        effectiveRawGames
          .map((g) => (g.dateStr || g.day || "").trim())
          .filter(Boolean)
      )
    );
    const isSingleDay =
      typeof parsed.isSingleDay === "boolean"
        ? parsed.isSingleDay
        : uniqueGameDays.length === 1;

    const rawDates = (parsed.dateRange || parsed.dates || "").trim();
    const derivedSingleDayLabel =
      effectiveRawGames[0]?.day && effectiveRawGames[0].day.trim()
        ? /\d{4}/.test(effectiveRawGames[0].day)
          ? effectiveRawGames[0].day.trim()
          : `${effectiveRawGames[0].day.trim()}, 2026`
        : "";
    const resolvedDates =
      rawDates && !/^dates\s*tbd$/i.test(rawDates)
        ? /\d{4}/.test(rawDates)
          ? rawDates
          : `${rawDates}, 2026`
        : derivedSingleDayLabel || "Tournament Dates TBD";

    const hasOnlyPlaceholders =
      effectiveRawGames.length === 0 ||
      effectiveRawGames.every(
        (g) =>
          g.isPlaceholder === true ||
          /tbd|pending/i.test(g.tipOff || "") ||
          /game\s*\d+\s*-\s*tbd|tip-off pending/i.test(g.opponent || "")
      );
    const isSchedulePending =
      existingGamesContext.length > 0 && hasOnlyPlaceholders
        ? false
        : Boolean(parsed.schedulePending || hasOnlyPlaceholders);

    const shortCity = resolvedCity.split(",")[0].trim() || "Host City";
    const gamesOut: ExtractedGame[] =
      isSchedulePending && effectiveRawGames.length === 0
        ? [
            {
              day: resolvedDates.split(/[-–]/)[0]?.trim() || "Day 1",
              dateStr: "",
              tipOff: "TBD (Tip-Off Pending)",
              arrivalCall: "TBD",
              court: "TBD",
              venueName: `${shortCity} Area Gym (TBD)`,
              venueAddress: resolvedCity,
              opponent: "Game 1 - TBD (Tip-Off Pending)",
              jerseyColor: "White (Home)",
              telemetryTag: "Tip-Off Pending",
              isPlaceholder: true,
            },
            {
              day: resolvedDates,
              dateStr: "",
              tipOff: "TBD (Tip-Off Pending)",
              arrivalCall: "TBD",
              court: "TBD",
              venueName: `${shortCity} Area Gym (TBD)`,
              venueAddress: resolvedCity,
              opponent: "Game 2 - TBD",
              jerseyColor: "Dark / Black (Away)",
              telemetryTag: "Tip-Off Pending",
              isPlaceholder: true,
            },
          ]
        : effectiveRawGames;

    // Deterministic post-processing fallback for afternoon playoff / round-robin sessions
    const parseTipOffMinutes = (timeStr?: string): number | null => {
      if (!timeStr) return null;
      const m = timeStr.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
      if (!m) return null;
      let hrs = parseInt(m[1], 10);
      const mins = parseInt(m[2], 10);
      const meridiem = m[3].toUpperCase();
      if (meridiem === "PM" && hrs < 12) hrs += 12;
      if (meridiem === "AM" && hrs === 12) hrs = 0;
      return hrs * 60 + mins;
    };

    const formatMinutes12h = (totalMinutes: number): string => {
      const norm = ((totalMinutes % 1440) + 1440) % 1440;
      const h24 = Math.floor(norm / 60);
      const mins = norm % 60;
      const meridiem = h24 >= 12 ? "PM" : "AM";
      const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
      return `${h12}:${String(mins).padStart(2, "0")} ${meridiem}`;
    };

    const combinedSignalText = [
      rawText,
      parsed.ocrSummary,
      parsed.tournamentName,
      JSON.stringify(parsed),
      ...gamesOut.map((g) => `${g.venueName || ""} ${g.opponent || ""} ${g.telemetryTag || ""}`),
    ]
      .filter(Boolean)
      .join(" ");

    const hasExistingPlaceholder = gamesOut.some((g) => g.isPlaceholder === true);
    const hasConditionalOrPlayoffSignal =
      /playoff|championship|round\s*robin|final\s*2|semifinal|semi-final|semi[- ]?final\s*[12]?|finals?\b|1st\s*place|2nd\s*place|3rd\s*place|\b(?:1st|2nd|3rd)\s+(?:in\s+)?pool\s+[a-z]\b|consolation|pool\s*finish|where\s*we\s*finish|\brci\b/i.test(
        combinedSignalText
      );

    if (
      existingGamesContext.length === 0 &&
      !isSchedulePending &&
      gamesOut.length > 0 &&
      hasConditionalOrPlayoffSignal &&
      !hasExistingPlaceholder
    ) {
      const poolSeedMatches = Array.from(
        combinedSignalText.matchAll(
          /\b(\d{1,2}:[0-5]\d\s*(?:AM|PM))?[^\n.;]{0,60}\b(1st|2nd|3rd)\s+(?:in\s+)?pool\s+([a-z])\b[^\n.;]{0,60}/gi
        )
      );
      const isConditionalPoolFinish =
        poolSeedMatches.length > 0 ||
        /1st\s*place|2nd\s*place|3rd\s*place|pool\s*finish|where\s*we\s*finish/i.test(
          combinedSignalText
        );
      const hasSemifinalOrFinalSignal = /semifinal|semi-final|finals?\b/i.test(combinedSignalText);

      if (isConditionalPoolFinish) {
        const satDayMatch = combinedSignalText.match(/\b((?:Sat(?:urday)?|Fri(?:day)?),?\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2})\b/i);
        const sunDayMatch = combinedSignalText.match(/\b(Sun(?:day)?,?\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2})\b/i);
        const placementDay =
          satDayMatch?.[1] ||
          gamesOut[gamesOut.length - 1]?.day ||
          resolvedDates.split(/[-–]/)[0]?.trim() ||
          "Day 2";
        const placementTimeMatch = combinedSignalText.match(/\b((?:5|6|7|8|9):[0-5]\d\s*pm)\b/i);
        const placementMins = parseTipOffMinutes(placementTimeMatch?.[1] || "5:00 PM") ?? 17 * 60;

        gamesOut.push({
          day: placementDay,
          dateStr: gamesOut[gamesOut.length - 1]?.dateStr || "",
          tipOff: formatMinutes12h(placementMins),
          arrivalCall: formatMinutes12h(placementMins - 30),
          court: "TBD",
          venueName: gamesOut[0]?.venueName || `${shortCity} Area Gym`,
          venueAddress: gamesOut[0]?.venueAddress || resolvedCity,
          opponent: "Pool Placement / Crossover TBD (Seeded from Pool Play)",
          jerseyColor: "White (Home)",
          telemetryTag: "SEEDING TBD",
          isPlaceholder: true,
        });

        if (hasSemifinalOrFinalSignal) {
          const semiMatch = combinedSignalText.match(/semifinals?\s*(?:at|@)?\s*((?:1[0-2]|[1-9]):[0-5]\d\s*(?:am|pm))/i);
          const semiMins = parseTipOffMinutes(semiMatch?.[1] || "11:00 AM") ?? 11 * 60;
          gamesOut.push({
            day: sunDayMatch?.[1] || placementDay,
            dateStr: "",
            tipOff: formatMinutes12h(semiMins),
            arrivalCall: formatMinutes12h(semiMins - 30),
            court: "TBD",
            venueName: gamesOut[0]?.venueName || `${shortCity} Area Gym`,
            venueAddress: gamesOut[0]?.venueAddress || resolvedCity,
            opponent: "Semifinal / Final TBD (Elimination Round)",
            jerseyColor: "Dark / Black (Away)",
            telemetryTag: "SEEDING TBD",
            isPlaceholder: true,
          });
        }
      } else {
        const pmMatches = Array.from(
          combinedSignalText.matchAll(/\b((?:1[0-2]|[1-9]):[0-5]\d\s*PM)\b/gi)
        );
        let earliestAfternoonMins: number | null = null;
        let detectedPlayoffTime = "2:40 PM";
        for (const match of pmMatches) {
          const mins = parseTipOffMinutes(match[1]);
          if (mins !== null && mins > 12 * 60 && (earliestAfternoonMins === null || mins < earliestAfternoonMins)) {
            earliestAfternoonMins = mins;
            detectedPlayoffTime = formatMinutes12h(mins);
          }
        }
        const detectedArrivalCall = formatMinutes12h((earliestAfternoonMins ?? 14 * 60 + 40) - 30);
        const detectedSecondaryVenue = /\brci\b|renfrew\s+collegiate/i.test(combinedSignalText)
          ? "RCI (Renfrew Collegiate Institute)"
          : gamesOut[0]?.venueName || `${shortCity} Area Gym`;

        gamesOut.push({
          day: gamesOut[0]?.day || resolvedDates.split(/[-–]/)[0]?.trim() || "Day 1",
          dateStr: gamesOut[0]?.dateStr || "",
          tipOff: detectedPlayoffTime,
          arrivalCall: detectedArrivalCall,
          court: "TBD",
          venueName: detectedSecondaryVenue,
          venueAddress: /\brci\b|renfrew\s+collegiate/i.test(detectedSecondaryVenue)
            ? "184 Bonnechere St S, Renfrew, ON"
            : gamesOut[0]?.venueAddress || resolvedCity,
          opponent: "Afternoon Round Robin / Playoff TBD (Seeded from Pool Play)",
          jerseyColor: "White (Home)",
          telemetryTag: "SEEDING TBD",
          isPlaceholder: true,
        });
      }
    }

    const rawHotelName = (parsed.hotel?.name || "").trim();
    const rawHotelAddress = (parsed.hotel?.address || "").trim();
    const isGenericHotelName =
      !rawHotelName || /^team\s*hotel(\s*\(.*\)|\s*tbd)?$/i.test(rawHotelName);

    const hotelPayload = {
      name: !isGenericHotelName ? rawHotelName : "",
      address:
        rawHotelAddress && !/^(tbd|away)$/i.test(rawHotelAddress)
          ? rawHotelAddress
          : "",
      rate: parsed.hotel?.rate?.trim() || "",
      breakfastHours: parsed.hotel?.breakfastHours?.trim() || "",
      checkoutTime: parsed.hotel?.checkoutTime?.trim() || "",
    };

    const slug = requestedSlug || buildUniqueSlug(resolvedTournamentName, shortCity, resolvedTeamName);

    const corridorPlan = computeTravelCorridor(
      "Ottawa, ON",
      resolvedCity,
      hotelPayload.name || gamesOut[0]?.venueName || resolvedCity,
      900,
      gamesOut[0]?.day || resolvedDates,
      {
        direction: "to_tournament",
        teamHomeBase: "Ottawa, ON",
        destinationAddress: hotelPayload.address || gamesOut[0]?.venueAddress || resolvedCity,
        schedulePending: isSchedulePending,
      }
    );

    const corridorFuel = getCityFuelAndFoodRecommendations(
      resolvedCity,
      hotelPayload.address,
      {
        venueName: gamesOut[0]?.venueName,
        venueAddress: gamesOut[0]?.venueAddress,
        venueCity: resolvedCity,
        hotelName: hotelPayload.name,
      }
    );

    // Do NOT block multi-image schedule extraction waiting on dynamic venue fuel —
    // the run-sheet page fetches and caches /api/venue-fuel asynchronously on mount.
    const dynamicFuel =
      imageFiles.length <= 1
        ? await generateDynamicVenueFuel({
            venueName: gamesOut[0]?.venueName,
            venueAddress: gamesOut[0]?.venueAddress,
            city: resolvedCity,
            hotelName: hotelPayload.name,
            hotelAddress: hotelPayload.address,
          })
        : null;

    const fuelRecommendations = {
      corridorFoodSpots: corridorFuel.corridorFoodSpots,
      quickLunchSpots: dynamicFuel?.quickLunchSpots || [],
      dinnerSpots: dynamicFuel?.dinnerSpots || [],
      coffeeSpots: dynamicFuel?.coffeeSpots || [],
    };

    const tournamentObject = {
      name: resolvedTournamentName,
      division: "Varsity / Club Division",
      leagueName: resolvedTournamentName,
      teamName: resolvedTeamName,
      dates: resolvedDates,
      city: resolvedCity,
      schedulePending: isSchedulePending,
      primaryHub:
        !isSchedulePending && gamesOut[0]?.venueName
          ? gamesOut[0].venueName
          : hotelPayload.name,
      primaryHubAddress:
        !isSchedulePending && gamesOut[0]?.venueAddress
          ? gamesOut[0].venueAddress
          : hotelPayload.address || resolvedCity,
      lastUpdatedText: isSchedulePending
        ? "Hotel & Logistics Locked • Schedule Pending"
        : `Official ${resolvedTournamentName} Run-Sheet`,
      hotel: hotelPayload,
    };

    // Persist payload to Supabase database & broadcast channel best-effort so `/t/${slug}` resolves across devices
    try {
      const { data: tourneyRow } = await supabase
        .from("tournaments")
        .upsert({ name: resolvedTournamentName }, { onConflict: "name" })
        .select("id")
        .maybeSingle();

      if (tourneyRow?.id) {
        await supabase.from("team_trips").upsert(
          {
            tournament_id: tourneyRow.id,
            team_name: resolvedTeamName,
            hotel_name: hotelPayload.name,
            hotel_address: hotelPayload.address,
            share_slug: slug,
          },
          { onConflict: "share_slug" }
        );

        if (dynamicFuel) {
          const fuelKey = buildVenueFuelKey({
            city: resolvedCity,
            venueName: gamesOut[0]?.venueName,
            hotelAddress: hotelPayload.address,
            venueAddress: gamesOut[0]?.venueAddress,
          });
          await saveVenueFuelToSupabase(slug, fuelKey, dynamicFuel, String(tourneyRow.id));
        }
      }
    } catch (dbErr) {
      console.warn("Supabase persistence fallback (non-fatal):", dbErr);
    }

    return NextResponse.json({
      success: true,
      slug,
      schedulePending: isSchedulePending,
      tournamentName: resolvedTournamentName,
      teamName: resolvedTeamName,
      city: resolvedCity,
      hostCity: resolvedCity,
      dates: resolvedDates,
      dateRange: resolvedDates,
      isSingleDay,
      hotel: hotelPayload,
      tournament: tournamentObject,
      corridorPlan,
      fuelRecommendations,
      games: gamesOut,
    });
  } catch (err: any) {
    console.error("Error in /api/ingest-schedule:", err);
    return NextResponse.json(
      {
        success: false,
        error: err?.message || "Failed to analyze schedule file.",
      },
      { status: 500 }
    );
  }
}
