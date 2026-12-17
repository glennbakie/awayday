"use client";

import React, { useState, useEffect, useRef, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Upload, CheckCircle2, FileText, Loader2, X, CalendarDays, MapPin, Share2 } from "lucide-react";
import {
  mergeAndDedupeGames,
  compressImageForVision,
  sortGamesChronologically,
  resolveVenueCity,
  inferCityFromContext,
} from "@/lib/parse-schedule";

interface ExtractedClaimGame {
  day: string;
  dateStr: string;
  tipOff: string;
  arrivalCall: string;
  court: string;
  venueName: string;
  venueAddress?: string;
  opponent: string;
  jerseyColor: "White (Home)" | "Dark / Black (Away)";
  telemetryTag?: string;
  isPlaceholder?: boolean;
}

function parseTimeStringToMinutes(timeStr: string, fallbackMinutes = 600): number {
  const timeMatch = (timeStr || "").match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!timeMatch) return fallbackMinutes;
  let h = parseInt(timeMatch[1], 10);
  const m = parseInt(timeMatch[2], 10);
  const mer = (timeMatch[3] || "").toUpperCase();
  if (mer === "PM" && h < 12) h += 12;
  if (mer === "AM" && h === 12) h = 0;
  return h * 60 + m;
}

function formatSlug(rawTeamName: string): string {
  const cleaned = rawTeamName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "ottawa-elite-u16";
}

function formatReferralTeamName(rawRef: string): string {
  const cleaned = rawRef.trim();
  if (!cleaned || /^(test-team|awayday)$/i.test(cleaned)) {
    return "AwayDay";
  }
  const lower = cleaned.toLowerCase();
  if (lower.includes("ottawa-elite") || lower.includes("ottawa elite")) {
    return "Ottawa Elite";
  }
  const stripped = cleaned.replace(/^(cybl|oba|aau|eybl|hgsl)-[a-z0-9]+-/i, "");
  const words = stripped
    .replace(/[-_]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "AwayDay";
  return words
    .map((w) => (/^u\d{1,2}$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
    .join(" ");
}

function ClaimPageContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const rawRef = (searchParams.get("ref") || "").trim();
  const ref = rawRef || "AwayDay";
  const formattedTeamName = formatReferralTeamName(rawRef);

  const [files, setFiles] = useState<File[]>([]);
  const [inputMode, setInputMode] = useState<"upload" | "text">("upload");
  const [rawText, setRawText] = useState("");
  const [isParsing, setIsParsing] = useState(false);
  const [scanProgressText, setScanProgressText] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [extractedGames, setExtractedGames] = useState<ExtractedClaimGame[] | null>(null);
  const [extractedMeta, setExtractedMeta] = useState<{
    slug?: string;
    schedulePending?: boolean;
    tournamentName?: string;
    teamName?: string;
    city?: string;
    dates?: string;
    hotel?: {
      name?: string;
      address?: string;
      rate?: string;
      breakfastHours?: string;
      checkoutTime?: string;
    };
  }>({});

  const [teamName, setTeamName] = useState("");
  const [contactInfo, setContactInfo] = useState("");
  const [passCopied, setPassCopied] = useState(false);
  const [showPwaOpenSheetCard, setShowPwaOpenSheetCard] = useState(false);
  const [openSheetInput, setOpenSheetInput] = useState("");
  const [openSheetError, setOpenSheetError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    try {
      const isStandalonePwa =
        window.matchMedia("(display-mode: standalone)").matches ||
        (window.navigator as Navigator & { standalone?: boolean }).standalone === true ||
        searchParams.get("source") === "pwa";

      if (!isStandalonePwa) {
        setShowPwaOpenSheetCard(false);
        return;
      }

      const hasCookieSlug = Boolean(
        document.cookie.match(/(?:^|;\s*)awayday_last_slug=([^;]+)/)?.[1]
      );
      const hasLocalLast = Boolean(localStorage.getItem("awayday_last_slug")?.trim());
      let hasLocalLists = false;
      try {
        const visited = JSON.parse(localStorage.getItem("awayday_visited_tournaments_v1") || "[]");
        const saved = JSON.parse(localStorage.getItem("awayday_saved_sheets") || "[]");
        hasLocalLists =
          (Array.isArray(visited) && visited.length > 0) ||
          (Array.isArray(saved) && saved.length > 0);
      } catch {
        hasLocalLists = false;
      }

      setShowPwaOpenSheetCard(!hasCookieSlug && !hasLocalLast && !hasLocalLists);
    } catch {
      setShowPwaOpenSheetCard(false);
    }
  }, [searchParams]);

  const handleOpenExistingRunSheet = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = openSheetInput.trim();
    if (!raw) {
      setOpenSheetError("Paste your team's /t/... link or tournament code.");
      return;
    }

    let extractedSlug = "";
    const urlMatch = raw.match(/\/t\/([^/?#\s]+)/i);
    if (urlMatch?.[1]) {
      extractedSlug = decodeURIComponent(urlMatch[1]).replace(/[\])}[{(]/g, "").trim();
    } else if (!/\s/.test(raw) && !raw.includes("://")) {
      extractedSlug = raw.replace(/^\/+/, "").replace(/[\])}[{(]/g, "").trim();
    }

    if (!extractedSlug) {
      setOpenSheetError("Enter a valid AwayDay /t/... link or tournament slug.");
      return;
    }

    setOpenSheetError(null);
    try {
      localStorage.setItem("awayday_last_slug", extractedSlug);
    } catch {
      // Ignore storage access errors
    }
    try {
      document.cookie = `awayday_last_slug=${encodeURIComponent(extractedSlug)}; path=/; max-age=2592000; SameSite=Lax`;
    } catch {
      // Ignore cookie errors
    }
    router.replace(`/t/${encodeURIComponent(extractedSlug)}`);
  };

  const runScheduleExtraction = async (selectedFiles: File[], targetTeam: string) => {
    if (selectedFiles.length === 0) return null;
    setIsParsing(true);
    setParseError(null);

    try {
      let activeSlug = "";
      let activeTournamentName = "";
      let activeTeamName = targetTeam.trim();
      let accumulatedGames: any[] = [];

      const sendBatch = async (
        batch: File[],
        batchIndex: number,
        totalBatches: number
      ): Promise<any[]> => {
        setScanProgressText(
          totalBatches > 1
            ? `Scanning batch ${batchIndex + 1} of ${totalBatches}...`
            : "Reading game schedule, surfaces, and venues..."
        );

        const formData = new FormData();
        batch.forEach((f) => formData.append("images", f));
        if (activeSlug) formData.append("slug", activeSlug);
        if (activeTournamentName) formData.append("tournamentName", activeTournamentName);
        if (activeTeamName) formData.append("teamName", activeTeamName);
        if (accumulatedGames.length > 0) {
          formData.append("existingGames", JSON.stringify(accumulatedGames));
        }

        const res = await fetch("/api/ingest-schedule", {
          method: "POST",
          body: formData,
        });

        if (!res.ok && batch.length > 1) {
          const mid = Math.ceil(batch.length / 2);
          const left = await sendBatch(batch.slice(0, mid), batchIndex, totalBatches);
          const right = await sendBatch(batch.slice(mid), batchIndex, totalBatches);
          return [...left, ...right];
        }

        const rawBody = await res.text().catch(() => "");
        let data: any = null;
        try {
          data = rawBody ? JSON.parse(rawBody) : null;
        } catch {
          data = null;
        }
        if (!res.ok || !data?.success) {
          const detail =
            data?.error ||
            (res.status === 413
              ? "Upload payload exceeded 4.5 MB server limit (HTTP 413)."
              : res.status === 504
                ? `Server timed out on batch ${batchIndex + 1} of ${totalBatches} (HTTP 504).`
                : rawBody.trim().slice(0, 220) || `Could not read schedule file (HTTP ${res.status}).`);
          throw new Error(detail);
        }

        if (!activeSlug && data.slug) activeSlug = data.slug;
        if (!activeTournamentName && data.tournamentName) activeTournamentName = data.tournamentName;
        if (!activeTeamName && data.teamName) activeTeamName = data.teamName;
        if (Array.isArray(data.games) && data.games.length > 0) {
          accumulatedGames = [...accumulatedGames, ...data.games];
        }
        return [data];
      };

      const compressedFiles = await Promise.all(
        selectedFiles.map((f) => compressImageForVision(f, 1400, 0.78))
      );

      const BATCH_SIZE = 3;
      const batches: File[][] = [];
      for (let i = 0; i < compressedFiles.length; i += BATCH_SIZE) {
        batches.push(compressedFiles.slice(i, i + BATCH_SIZE));
      }

      const allBatchResponses: any[] = [];
      for (let i = 0; i < batches.length; i++) {
        const batchResults = await sendBatch(batches[i], i, batches.length);
        allBatchResponses.push(...batchResults);
      }

      const allGames: ExtractedClaimGame[] = [];
      let mergedMeta: any = null;
      for (const data of allBatchResponses) {
        if (!mergedMeta) {
          mergedMeta = { ...data };
        } else {
          mergedMeta.tournamentName = mergedMeta.tournamentName || data.tournamentName;
          mergedMeta.teamName = mergedMeta.teamName || data.teamName;
          mergedMeta.city = mergedMeta.city || data.city;
          mergedMeta.dates = mergedMeta.dates || data.dates;
          mergedMeta.hotel = mergedMeta.hotel?.name ? mergedMeta.hotel : data.hotel;
          mergedMeta.schedulePending = Boolean(mergedMeta.schedulePending && data.schedulePending);
        }
        if (Array.isArray(data.games)) {
          allGames.push(...data.games);
        }
      }

      const gamesList = mergeAndDedupeGames(allGames);
      const realGames = gamesList.filter(
        (g) =>
          !(g as any).isPlaceholder &&
          !/tbd|pending/i.test(String(g.tipOff || "")) &&
          !/game\s*\d+\s*-\s*tbd|tip-off pending/i.test(String(g.opponent || ""))
      );
      const isPending = realGames.length === 0 && Boolean(mergedMeta?.schedulePending);

      setExtractedGames(gamesList);
      setExtractedMeta({
        slug: mergedMeta?.slug,
        schedulePending: isPending,
        tournamentName: mergedMeta?.tournamentName,
        teamName: mergedMeta?.teamName,
        city: mergedMeta?.city,
        dates: mergedMeta?.dates,
        hotel: mergedMeta?.hotel,
      });
      if (mergedMeta?.teamName && (!targetTeam.trim() || /^(test\s*team(\s*\d+)?|team\s*\d+)$/i.test(targetTeam.trim()))) {
        setTeamName(mergedMeta.teamName);
      }
      return {
        slug: mergedMeta?.slug as string | undefined,
        schedulePending: isPending,
        games: gamesList,
        tournamentName: mergedMeta?.tournamentName as string | undefined,
        teamName: mergedMeta?.teamName as string | undefined,
        city: mergedMeta?.city as string | undefined,
        dates: mergedMeta?.dates as string | undefined,
        hotel: mergedMeta?.hotel as
          | {
              name?: string;
              address?: string;
              rate?: string;
              breakfastHours?: string;
              checkoutTime?: string;
            }
          | undefined,
      };
    } catch (err: any) {
      setParseError(err?.message || "Unable to read the uploaded schedule file.");
      return null;
    } finally {
      setIsParsing(false);
      setScanProgressText(null);
    }
  };

  const handleFilesSelected = async (incomingList: FileList | File[]) => {
    const valid = Array.from(incomingList).filter((f) => {
      const name = (f.name || "").toLowerCase();
      return (
        f.type.startsWith("image/") ||
        f.type === "application/pdf" ||
        name.endsWith(".png") ||
        name.endsWith(".jpg") ||
        name.endsWith(".jpeg") ||
        name.endsWith(".webp") ||
        name.endsWith(".pdf")
      );
    });
    if (valid.length === 0) {
      setParseError("Please select a PNG, JPG, WebP screenshot, or PDF schedule.");
      return;
    }
    setFiles(valid);
    await runScheduleExtraction(valid, teamName);
  };

  const handleBuildRunSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setParseError(null);
    setError(null);

    try {
      const rawTypedTeam = teamName.trim();
      const isGenericTeamInput = !rawTypedTeam || /^(test\s*team(\s*\d+)?|team\s*\d+|my\s*team)$/i.test(rawTypedTeam);

      let currentGames = extractedGames;
      let currentMeta = extractedMeta;

      if (inputMode === "text" && rawText.trim()) {
        setIsParsing(true);
        try {
          const formData = new FormData();
          formData.append("text", rawText.trim());
          if (!isGenericTeamInput) {
            formData.append("teamName", rawTypedTeam);
          }
          const res = await fetch("/api/ingest-schedule", {
            method: "POST",
            body: formData,
          });
          const data = await res.json();
          if (!res.ok || !data?.success) {
            throw new Error(data?.error || "Could not parse schedule text.");
          }
          currentGames = Array.isArray(data.games) ? data.games : [];
          currentMeta = {
            slug: data.slug,
            schedulePending: Boolean(data.schedulePending),
            tournamentName: data.tournamentName,
            teamName: data.teamName,
            city: data.city,
            dates: data.dates,
            hotel: data.hotel,
          };
          setExtractedGames(currentGames);
          setExtractedMeta(currentMeta);
        } finally {
          setIsParsing(false);
        }
      } else if ((!currentGames || currentGames.length === 0) && files.length > 0) {
        const result = await runScheduleExtraction(files, isGenericTeamInput ? "" : rawTypedTeam);
        if (!result) {
          throw new Error("Could not extract schedule from the uploaded file. Please try again or paste raw text.");
        }
        currentGames = result.games;
        currentMeta = {
          slug: result.slug,
          schedulePending: result.schedulePending,
          tournamentName: result.tournamentName,
          teamName: result.teamName,
          city: (result as any).hostCity || result.city,
          dates: (result as any).dateRange || result.dates,
          hotel: result.hotel,
        };
      }

      const resolvedTeamName = !isGenericTeamInput
        ? rawTypedTeam
        : currentMeta.teamName?.trim() || "My Team";

    const isPending = Boolean(
      currentMeta.schedulePending ||
        !currentGames ||
        currentGames.length === 0 ||
        currentGames.every(
          (g: any) =>
            g.isPlaceholder === true ||
            /tbd|pending/i.test(g.tipOff || "") ||
            /game\s*\d+\s*-\s*tbd|tip-off pending/i.test(g.opponent || "")
        )
    );

    const firstGame = currentGames?.[0];
    const resolvedCity =
      inferCityFromContext(currentMeta.city, {
        teamName: resolvedTeamName,
        venueName: firstGame?.venueName,
        venueAddress: firstGame?.venueAddress,
        tournamentName: currentMeta.tournamentName,
        rawText,
      }) || "Ottawa, ON";
    const sanitizeTournamentTitle = (raw?: string): string => {
      let cleaned = (raw || "").replace(/\s+/g, " ").trim();
      if (!cleaned) return "";
      cleaned = cleaned
        .replace(/\s*(?:[–-]\s*)?(?:Schedule Analysis|Combined Pool|Note\s*:).*$/i, "")
        .trim();
      if (cleaned.length > 65) {
        const sepMatch = cleaned.match(/^(.{4,60}?)\s+[–-]\s+/);
        if (sepMatch?.[1]) cleaned = sepMatch[1].trim();
      }
      if (cleaned.length > 60) {
        const sliced = cleaned.slice(0, 60);
        const lastSpace = sliced.lastIndexOf(" ");
        cleaned = (lastSpace > 20 ? sliced.slice(0, lastSpace) : sliced).trim();
      }
      return cleaned;
    };
    const cleanedMetaTournamentName = sanitizeTournamentTitle(currentMeta.tournamentName);
    const resolvedTournamentName =
      cleanedMetaTournamentName && !/away\s*weekend|test\s*team/i.test(cleanedMetaTournamentName)
        ? cleanedMetaTournamentName
        : "Weekend Tournament";
    const slug =
      currentMeta.slug ||
      formatSlug(`${resolvedTournamentName}-${resolvedCity.split(",")[0].trim()}-${resolvedTeamName}`);

    const mappedGames =
      !isPending && currentGames && currentGames.length > 0
        ? sortGamesChronologically(
            currentGames.map((eg, idx) => {
              const tipOffMinutes = parseTimeStringToMinutes(eg.tipOff, 585 + idx * 180);
              const jerseyColor =
                eg.jerseyColor === "Dark / Black (Away)" ? "Dark / Black (Away)" : "White (Home)";
              const isAway = jerseyColor.toLowerCase().includes("away");
              const opponent = (eg.opponent || `Opponent ${idx + 1}`).trim();
              const venueName = (eg.venueName || "Main Tournament Centre").trim();
              const venueAddress = (eg.venueAddress || resolvedCity).trim();
              const gameCity = resolveVenueCity(venueName, venueAddress, resolvedCity);

              return {
                id: `claim-g-${Date.now()}-${idx}`,
                gameNumber: idx + 1,
                dayLabel: eg.day || currentMeta.dates || "Day 1",
                dateStr: eg.dateStr,
                matchup: `${resolvedTeamName} ${isAway ? "at" : "vs"} ${opponent}`,
                opponent,
                tipOffMinutes,
                court: eg.court || `Court ${idx + 1}`,
                venueName,
                venueAddress,
                city: gameCity,
                warmupBufferMin: 30,
                hotelTravelMin: 15,
                status: "Upcoming" as const,
                jerseyColor,
                telemetryFlag: eg.telemetryTag || (eg.isPlaceholder ? "SEEDING TBD" : undefined),
                isPlaceholder: Boolean(eg.isPlaceholder),
              };
            })
          ).map((g, idx) => ({
            ...g,
            gameNumber: idx + 1,
            telemetryFlag: g.telemetryFlag || (idx === 0 ? "Home Opener" : undefined),
          }))
        : [
            {
              id: `pending-g-${Date.now()}-1`,
              gameNumber: 1,
              dayLabel: currentMeta.dates || "Nov 21–22, 2026",
              matchup: "Game 1 - TBD (Tip-Off Pending)",
              opponent: "Game 1 - TBD (Tip-Off Pending)",
              tipOffMinutes: 600,
              court: "TBD",
              venueName: `${resolvedCity.split(",")[0].trim()} Area Venue (TBD)`,
              venueAddress: resolvedCity,
              city: resolvedCity,
              warmupBufferMin: 30,
              hotelTravelMin: 15,
              status: "Upcoming" as const,
              jerseyColor: "White (Home)" as const,
              telemetryFlag: "Tip-Off Pending",
              isPlaceholder: true,
            },
            {
              id: `pending-g-${Date.now()}-2`,
              gameNumber: 2,
              dayLabel: currentMeta.dates || "Nov 21–22, 2026",
              matchup: "Game 2 - TBD",
              opponent: "Game 2 - TBD",
              tipOffMinutes: 780,
              court: "TBD",
              venueName: `${resolvedCity.split(",")[0].trim()} Area Venue (TBD)`,
              venueAddress: resolvedCity,
              city: resolvedCity,
              warmupBufferMin: 30,
              hotelTravelMin: 15,
              status: "Upcoming" as const,
              jerseyColor: "Dark / Black (Away)" as const,
              telemetryFlag: "Tip-Off Pending",
              isPlaceholder: true,
            },
          ];

    const rawHotelName = (currentMeta.hotel?.name || "").trim();
    const isGenericHotel = !rawHotelName || /^team\s*hotel(\s*\(.*\)|\s*tbd)?$/i.test(rawHotelName);
    const hotelName = !isGenericHotel ? rawHotelName : "";
    const rawHotelAddress = (currentMeta.hotel?.address || "").trim();
    const hotelAddress =
      rawHotelAddress && !/^(tbd|away)$/i.test(rawHotelAddress) ? rawHotelAddress : "";
    const firstVenue = !isPending && mappedGames[0]?.venueName ? mappedGames[0].venueName : hotelName || resolvedCity;
    const firstAddress = !isPending && mappedGames[0]?.venueAddress ? mappedGames[0].venueAddress : hotelAddress || resolvedCity;

    const tournamentPayload = {
      name: resolvedTournamentName,
      division: "Varsity / Club Division",
      leagueName: resolvedTournamentName,
      teamName: resolvedTeamName,
      dates: currentMeta.dates || currentGames?.[0]?.day || "Tournament Dates TBD",
      city: resolvedCity,
      schedulePending: isPending,
      primaryHub: firstVenue,
      primaryHubAddress: firstAddress,
      lastUpdatedText: isPending
        ? "Logistics Locked • Schedule Pending"
        : "Official Team Run-Sheet",
      contactInfo: contactInfo.trim() || undefined,
      hotel: {
        name: hotelName,
        address: hotelAddress,
        rate: hotelName ? currentMeta.hotel?.rate || `Team Room Block (${resolvedTeamName})` : "",
        breakfastHours: hotelName ? currentMeta.hotel?.breakfastHours || "6:30 AM - 9:30 AM (Included)" : "",
        checkoutTime: hotelName ? currentMeta.hotel?.checkoutTime || "12:00 PM" : "",
      },
    };

      const createRes = await fetch("/api/tournaments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slug,
          name: tournamentPayload.name,
          teamName: tournamentPayload.teamName,
          city: tournamentPayload.city,
          dates: tournamentPayload.dates,
          hotel: tournamentPayload.hotel,
          games: mappedGames,
          contactInfo: tournamentPayload.contactInfo,
          schedulePending: tournamentPayload.schedulePending,
        }),
      });
      const createData = await createRes.json().catch(() => ({}));
      if (!createRes.ok || createData?.success === false || !createData?.slug) {
        throw new Error(createData?.error || "Failed to save tournament run sheet to Supabase.");
      }
      const newSlug = String(createData.slug).trim();

      try {
        const serializedGames = JSON.stringify(mappedGames);
        window.localStorage.setItem(`awayday_games_${newSlug}`, serializedGames);
        window.localStorage.setItem(`awayday_games_sprint1_${newSlug}`, serializedGames);
        window.localStorage.setItem(`awayday_games_nph1_${newSlug}`, serializedGames);
        window.localStorage.setItem(
          `awayday_cache_${newSlug}`,
          JSON.stringify({
            tournament: tournamentPayload,
            games: mappedGames,
            updatedAt: Date.now(),
          })
        );
        window.localStorage.setItem(`awayday_is_admin_${newSlug}`, "true");
        const rawAdminSlugs = window.localStorage.getItem("awayday_admin_slugs");
        const adminSlugs: string[] = rawAdminSlugs ? JSON.parse(rawAdminSlugs) : [];
        if (Array.isArray(adminSlugs) && !adminSlugs.includes(newSlug)) {
          adminSlugs.push(newSlug);
          window.localStorage.setItem("awayday_admin_slugs", JSON.stringify(adminSlugs));
        } else if (!Array.isArray(adminSlugs)) {
          window.localStorage.setItem("awayday_admin_slugs", JSON.stringify([newSlug]));
        }
      } catch {
        // Ignore storage access errors
      }

      router.push(`/t/${newSlug}?admin=true`);
    } catch (err: any) {
      setError(err?.message || "Failed to build run sheet. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSharePassWithManager = async () => {
    const shareUrl =
      typeof window !== "undefined"
        ? window.location.href
        : `https://awayday-omega.vercel.app/claim?ref=${encodeURIComponent(ref)}`;
    const shareMessage =
      "Hey Coach / Manager! Another team passed us a free AwayDay pass for our next two away tournaments. Drop our schedule screenshot or PDF here to set up our team run-sheet:";

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: "AwayDay Team Pass",
          text: shareMessage,
          url: shareUrl,
        });
        return;
      } catch (err: any) {
        if (err?.name === "AbortError") {
          return;
        }
      }
    }

    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(`${shareMessage}\n${shareUrl}`);
        setPassCopied(true);
        setTimeout(() => setPassCopied(false), 2500);
      } catch {
        // Ignore clipboard write errors
      }
    }
  };

  return (
    <div className="min-h-screen font-sans bg-[#F8F7F3] text-[#1D2935] pb-16">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 bg-[#F8F7F3]/90 backdrop-blur-md px-4 py-3 border-b border-[#DCE1E7]/60">
        <div className="max-w-md mx-auto flex items-center justify-between">
          <Link href="/claim" className="flex items-baseline select-none tracking-tight">
            <span className="text-[28px] leading-none font-black italic text-[#0B192C] tracking-tight pr-0.5 [-webkit-text-stroke:0.45px_#0B192C]">
              Away
            </span>
            <span className="text-[28px] leading-none font-black italic text-[#D59B42] tracking-tight [-webkit-text-stroke:0.45px_#D59B42]">
              Day.
            </span>
          </Link>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FFF9F0] border border-[#D59B42] text-[#0B192C] text-[11px] font-black tracking-tight">
            <span aria-hidden="true">🎁</span> Club Pass Active
          </span>
        </div>
      </header>

      <main className="max-w-md mx-auto px-4 pt-4 space-y-4">
        {showPwaOpenSheetCard && (
          <section className="bg-white rounded-[26px] p-5 border-[1.5px] border-[#0F1E36] shadow-[0_2px_0_0_rgba(15,30,54,0.1)] space-y-3">
            <div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#F7F6F2] border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black uppercase tracking-wider">
                Open Your Active Tournament
              </span>
              <h2 className="text-base font-black text-[#0B192C] tracking-tight mt-2">
                Already have a team link?
              </h2>
              <p className="text-xs font-semibold text-[#5C6B7B] mt-0.5 leading-relaxed">
                Paste your team&apos;s AwayDay link or tournament code once to connect this Home Screen icon.
              </p>
            </div>
            <form onSubmit={handleOpenExistingRunSheet} className="space-y-2">
              <input
                type="text"
                value={openSheetInput}
                onChange={(e) => {
                  setOpenSheetInput(e.target.value);
                  if (openSheetError) setOpenSheetError(null);
                }}
                placeholder="Paste /t/... link or tournament slug"
                autoCapitalize="none"
                autoCorrect="off"
                className="w-full rounded-xl bg-[#F7F6F2] border border-[#CFC7B8] px-3.5 py-2.5 text-sm font-semibold text-[#0B192C] placeholder:text-slate-400 focus:bg-white focus:border-[#0F1E36] focus:outline-none"
              />
              {openSheetError && (
                <p className="text-xs font-bold text-red-600">{openSheetError}</p>
              )}
              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-[#0F1E36] hover:bg-[#1A365D] text-white text-sm font-black px-4 py-2.5 shadow-xs active:scale-[0.98] transition-all cursor-pointer"
              >
                Open Run-Sheet
              </button>
            </form>
          </section>
        )}

        <div className="w-full rounded-2xl bg-[#D8C7B1] border-[1.5px] border-[#C5B198] px-5 py-3 text-center shadow-tactile-sm">
          <p className="text-balance text-sm sm:text-base font-bold leading-snug text-[#0F1E36]">
            All your team&apos;s tournament travel info in one place.
          </p>
        </div>

        {/* 1. Header Card */}
        <section className="bg-white rounded-[26px] p-5 border-[1.5px] border-[#CFC7B8] shadow-[0_2px_0_0_rgba(15,30,54,0.08)] space-y-2.5">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F7F6F2] border border-[#D1D5DB] text-[#0B192C] text-xs font-black tracking-tight">
            From the {formattedTeamName} Fam
          </span>

          <h1 className="text-2xl font-black text-[#0B192C] tracking-tight leading-tight">
            {formattedTeamName !== "AwayDay"
              ? `Build a live run-sheet for ${formattedTeamName}.`
              : "Build your team\u2019s tournament run-sheet."}
          </h1>

          <p className="text-xs sm:text-sm font-semibold text-[#5C6B7B] leading-relaxed">
            Organize tournament schedules, arrival times, venue directions, and food stops in one mobile link. No app store downloads.
          </p>
        </section>

        {/* 2. Upload Schedule Box & 3. Minimal Team Details Form */}
        <form onSubmit={handleBuildRunSheet} className="space-y-4">
          <section className="bg-white rounded-[26px] p-5 border-[1.5px] border-[#CFC7B8] shadow-[0_2px_0_0_rgba(15,30,54,0.08)] space-y-3.5">
            <div>
              <h2 className="text-base font-black text-[#0B192C] tracking-tight">
                Set Up Your Weekend Run-Sheet
              </h2>
              <p className="text-xs font-semibold text-[#5C6B7B] mt-1 leading-relaxed">
                Upload your tournament schedule, bracket screenshot, PDF, or paste raw schedule text. We&apos;ll extract your games, surfaces, and venues automatically.
              </p>
            </div>

            <div>
              <label
                htmlFor="claim-team-name"
                className="block text-xs font-black uppercase tracking-wider text-[#0B192C] mb-1.5"
              >
                Team Name <span className="text-[#5C6B7B] font-semibold normal-case">(Optional)</span>
              </label>
              <input
                id="claim-team-name"
                type="text"
                placeholder="e.g., Ottawa Elite U16"
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                autoComplete="organization"
                className="w-full min-h-[44px] rounded-xl bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] px-3.5 py-2.5 text-sm font-bold text-[#0B192C] placeholder:text-slate-400 focus:border-[#0F2942] focus:bg-white focus:outline-none transition-colors"
              />
            </div>

            <div>
              <label
                htmlFor="claim-contact-info"
                className="block text-xs font-black uppercase tracking-wider text-[#0B192C] mb-1.5"
              >
                Contact Email or Phone <span className="text-[#5C6B7B] font-semibold normal-case">(Optional)</span>
              </label>
              <input
                id="claim-contact-info"
                type="text"
                placeholder="manager@club.ca or (613) 555-0199"
                value={contactInfo}
                onChange={(e) => setContactInfo(e.target.value)}
                autoComplete="email"
                className="w-full min-h-[44px] rounded-xl bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] px-3.5 py-2.5 text-sm font-bold text-[#0B192C] placeholder:text-slate-400 focus:border-[#0F2942] focus:bg-white focus:outline-none transition-colors"
              />
            </div>

            <div className="grid grid-cols-2 gap-1.5 bg-[#F7F6F2] p-1 rounded-xl border border-[#DCE1E7]">
              <button
                type="button"
                onClick={() => {
                  setInputMode("upload");
                  setError(null);
                }}
                className={`py-2 px-3 rounded-lg text-xs font-black transition-all cursor-pointer ${
                  inputMode === "upload"
                    ? "bg-[#0F2942] text-white shadow-xs"
                    : "text-[#5C6B7B] hover:text-[#0B192C]"
                }`}
              >
                Screenshot / PDF
              </button>
              <button
                type="button"
                onClick={() => {
                  setInputMode("text");
                  setError(null);
                }}
                className={`py-2 px-3 rounded-lg text-xs font-black transition-all cursor-pointer ${
                  inputMode === "text"
                    ? "bg-[#0F2942] text-white shadow-xs"
                    : "text-[#5C6B7B] hover:text-[#0B192C]"
                }`}
              >
                Raw Text
              </button>
            </div>

            {inputMode === "upload" ? (
              <>

            <input
              ref={fileInputRef}
              id="schedule-file-upload"
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  handleFilesSelected(e.target.files);
                  e.target.value = "";
                }
              }}
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  handleFilesSelected(e.dataTransfer.files);
                }
              }}
              className="w-full border-2 border-dashed border-[#D1D5DB] hover:border-[#0F2942] bg-[#F7F6F2] hover:bg-[#EFEFEA]/70 rounded-2xl p-6 text-center transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0F2942]"
            >
              <div className="w-12 h-12 rounded-2xl bg-[#0F2942] text-white flex items-center justify-center mx-auto mb-3 shadow-xs">
                <Upload className="w-5 h-5" aria-hidden="true" />
              </div>
              <span className="block text-xs sm:text-sm font-black text-[#0B192C]">
                {files.length > 0
                  ? `${files.length} schedule file${files.length > 1 ? "s" : ""} attached`
                  : "Tap to upload schedule screenshot or PDF"}
              </span>
              <span className="block text-[11px] font-semibold text-[#5C6B7B] mt-1">
                Accepts PNG, JPG, WebP, or PDF
              </span>
            </button>

            {files.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#F7F6F2] border border-[#DCE1E7] rounded-xl px-3 py-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="w-4 h-4 text-[#0F2942] shrink-0" aria-hidden="true" />
                  <span className="font-bold text-[#0B192C] truncate">
                    {files.map((f) => f.name).join(", ")}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setFiles([]);
                    setExtractedGames(null);
                    setParseError(null);
                  }}
                  aria-label="Remove uploaded schedule file"
                  className="p-1 rounded-full hover:bg-[#E2E8F0] text-[#5C6B7B] hover:text-[#0B192C] cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
              </>
            ) : (
              <div>
                <label
                  htmlFor="claim-raw-text"
                  className="block text-[11px] font-black uppercase tracking-wider text-[#0B192C] mb-1.5"
                >
                  Paste Schedule, Hotel, or Coach Message
                </label>
                <textarea
                  id="claim-raw-text"
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder={"10:30 AM | vs London Ramblers | Rim Park — Court 3\n4:00 PM | vs Burlington Force | Rim Park — Court 1"}
                  rows={5}
                  className="w-full rounded-xl bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] px-3.5 py-2.5 text-xs font-mono text-[#0B192C] placeholder:text-slate-400 focus:border-[#0F2942] focus:bg-white focus:outline-none transition-colors"
                />
              </div>
            )}

            {/* Processing Indicator */}
            {isParsing && (
              <div
                role="status"
                aria-live="polite"
                className="bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] rounded-2xl p-3.5 flex items-center gap-3"
              >
                <Loader2 className="w-5 h-5 text-[#0F2942] animate-spin shrink-0" aria-hidden="true" />
                <span className="text-xs font-extrabold text-[#0B192C]">
                  {scanProgressText || "Reading game schedule, surfaces, and venues..."}
                </span>
              </div>
            )}

            {parseError && (
              <div
                role="alert"
                className="bg-[#FFF9F0] border border-[#D59B42] rounded-2xl p-3 text-xs font-semibold text-[#0B192C]"
              >
                {parseError}
              </div>
            )}

            {/* Extracted Games / Hotel Logistics Preview */}
            {extractedGames && extractedGames.length > 0 && !isParsing && (
              <div className="bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] rounded-2xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-black text-[#0B192C]">
                    <CheckCircle2 className="w-4 h-4 text-[#10B981]" aria-hidden="true" />
                    {extractedMeta.schedulePending
                      ? "Hotel & Logistics Extracted (Schedule Pending)"
                      : `${extractedGames.length} Game${extractedGames.length > 1 ? "s" : ""} Extracted`}
                  </span>
                  {extractedMeta.city && (
                    <span className="text-[11px] font-bold text-[#5C6B7B]">
                      {extractedMeta.city}
                    </span>
                  )}
                </div>
                {extractedMeta.hotel?.name && (
                  <div className="bg-white border border-[#DCE1E7] rounded-xl p-2.5 text-xs">
                    <div className="font-black text-[#0F2942] truncate">
                      🏨 {extractedMeta.hotel.name}
                    </div>
                    {extractedMeta.hotel.address && (
                      <div className="text-[11px] font-semibold text-[#5C6B7B] truncate mt-0.5">
                        {extractedMeta.hotel.address}
                      </div>
                    )}
                  </div>
                )}
                <div className="space-y-1.5">
                  {extractedGames.map((g, i) => (
                    <div
                      key={i}
                      className="bg-white border border-[#DCE1E7] rounded-xl p-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-black text-[#0F2942] truncate">
                            {extractedMeta.schedulePending
                              ? g.opponent
                              : `G${i + 1}: ${g.tipOff} vs ${g.opponent}`}
                          </span>
                          {(g.isPlaceholder || g.telemetryTag) && (
                            <span className="inline-flex items-center rounded-md bg-[#FEF3C7] text-[#92400E] text-[10px] font-black uppercase tracking-wide px-2 py-0.5 shrink-0">
                              {g.telemetryTag || "SEEDING TBD"}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-semibold text-[#5C6B7B] flex items-center gap-2 mt-0.5 truncate">
                          <span className="inline-flex items-center gap-1">
                            <CalendarDays className="w-3 h-3 text-[#0F2942]" aria-hidden="true" />
                            {g.day || extractedMeta.dates || "Weekend"}
                          </span>
                          <span>•</span>
                          <span className="inline-flex items-center gap-1 truncate">
                            <MapPin className="w-3 h-3 text-[#0F2942]" aria-hidden="true" />
                            {g.venueName} ({g.court})
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {(isSubmitting || isParsing) && (
              <div
                role="status"
                aria-live="polite"
                className="bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] rounded-xl p-3 flex items-center gap-2.5 text-xs font-bold text-[#0B192C]"
              >
                <Loader2 className="w-4 h-4 text-[#0F2942] animate-spin shrink-0" aria-hidden="true" />
                <span>Creating your AwayDay run-sheet...</span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="bg-red-50 border border-red-300 rounded-xl p-3 text-xs font-bold text-red-800"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={isParsing || isSubmitting}
              className="min-h-[48px] bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white font-semibold shadow-sm border border-emerald-500 transition-colors text-sm rounded-xl w-full flex items-center justify-center gap-2 active:scale-[0.99] cursor-pointer"
            >
              {isSubmitting || isParsing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Building Team Run-Sheet...</span>
                </>
              ) : (
                <span>Build Team Run-Sheet →</span>
              )}
            </button>
          </section>
        </form>

        {/* 4. Parent Option ("Pass to Manager") */}
        <section className="bg-[#F7F6F2] rounded-[26px] p-5 border-[1.5px] border-[#CFC7B8] shadow-[0_2px_0_0_rgba(15,30,54,0.08)] space-y-3">
          <p className="text-xs font-semibold text-[#1D2935] leading-relaxed">
            Not the team manager? Send this pass to your manager or head coach so they can upload the schedule for the team.
          </p>
          <button
            type="button"
            onClick={handleSharePassWithManager}
            className="min-h-[44px] w-full rounded-xl bg-white hover:bg-[#EFEFEA] border-[1.5px] border-[#D1D5DB] text-[#0B192C] font-black text-xs flex items-center justify-center gap-2 px-4 py-2.5 transition-colors shadow-2xs cursor-pointer active:scale-[0.99]"
          >
            {passCopied ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-emerald-600" aria-hidden="true" />
                <span>Pass link copied!</span>
              </>
            ) : (
              <>
                <Share2 className="w-4 h-4" aria-hidden="true" />
                <span>Share Pass with Team Manager</span>
              </>
            )}
          </button>
        </section>

        {/* Subtle Branded Footer */}
        <footer className="pt-4 pb-6 flex justify-center">
          <Link
            href="/claim"
            className="inline-flex items-center gap-2 text-xs font-semibold text-[#5C6B7B] opacity-75 hover:opacity-100 transition-opacity"
          >
            <img src="/awayday-icon.png" alt="AwayDay" className="w-5 h-5 rounded-md" />
            <span>AwayDay • Your Team&apos;s Travel Planner</span>
          </Link>
        </footer>
      </main>
    </div>
  );
}

export default function ClaimPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F8F7F3] text-[#0B192C] flex items-center justify-center text-xs font-black">
          Loading Club Pass...
        </div>
      }
    >
      <ClaimPageContent />
    </Suspense>
  );
}
