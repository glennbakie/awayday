"use client";

import React, { useState, useEffect, useRef, useCallback, Suspense } from "react";
import { useSearchParams, useParams, useRouter, usePathname } from "next/navigation";
import { supabase } from "@/lib/supabase";
import {
  CORRIDOR_ROUTE_VERSION,
  CorridorDirection,
  DiningStyle,
  DynamicTravelRoutePayload,
  buildTravelRouteKey,
  getDynamicOriginPresets,
  computeTravelCorridor,
  getCityFuelAndFoodRecommendations,
  getGoogleMapsDirectionsUrl,
  getGoogleMapsSearchUrl,
  inferDiningStyle,
  sanitizeDynamicTravelRoute,
} from "@/lib/corridor-engine";
import { generateQrMatrix } from "@/lib/qr-svg";
import {
  mergeAndDedupeGames,
  dedupeAndCleanGames,
  compressImageForVision,
  sortGamesChronologically,
  resolveVenueCity,
  inferCityFromContext,
  applyPartialTextPatchToGames,
  normalizeDateKey,
} from "@/lib/parse-schedule";
import { 
  Clock, 
  Navigation, 
  Car, 
  AlertCircle, 
  Utensils, 
  Hotel, 
  Trophy, 
  Timer, 
  Plus, 
  X, 
  ThumbsUp, 
  CalendarClock,
  Coffee,
  Users,
  UserCheck,
  CheckCircle2,
  Lock,
  PhoneCall,
  Pizza,
  Sparkles,
  MapPin,
  Shield,
  Radio,
  SlidersHorizontal,
  Building2,
  CalendarDays,
  Zap,
  Salad,
  ChevronDown,
  ChevronRight,
  Bell,
  Settings,
  Shirt,
  Pencil,
  Lightbulb,
  Upload,
  Image as ImageIcon,
  Loader2,
  FileText,
  Share2,
  Trash2,
  Smartphone
} from "lucide-react";

interface VenueAlert {
  id: string;
  gameId: string;
  type: "parking" | "gate" | "concessions" | "note";
  title: string;
  content: string;
  author: string;
  upvotes: number;
}

type GameStatus = "Upcoming" | "Warmups" | "Live" | "Final" | "Delayed";
type JerseyColor = "White (Home)" | "Dark / Black (Away)" | "Dark / Away" | "Light / Home";

interface DowntimeWindow {
  duration: string;
  type: string;
  note: string;
}

interface Game {
  id: string;
  gameNumber?: number;
  dayLabel?: string;
  matchup?: string;
  opponent: string;
  tipOffMinutes: number;
  court: string;
  venueName: string;
  venueAddress: string;
  city: string;
  warmupBufferMin: number;
  hotelTravelMin: number;
  status?: GameStatus;
  teamScore?: number | null;
  opponentScore?: number | null;
  jerseyColor?: JerseyColor;
  telemetryFlag?: string;
  downtimeAfter?: DowntimeWindow;
  isPlaceholder?: boolean;
  isTbd?: boolean;
  round?: string;
}

interface SavedSquadSheet {
  slug: string;
  teamName: string;
  tournamentName: string;
  location: string;
  dates: string;
  nextGameTipOffMs: number | null;
  lastVisitedMs: number;
}

interface VisitedTournamentRecord {
  slug: string;
  teamName: string;
  tournamentName: string;
  city: string;
  dates?: string;
  startDate: string | null;
  endDate: string | null;
  updatedAt: number;
}

interface MealOption {
  id: string;
  name: string;
  type: string;
  diningStyle?: DiningStyle;
  totalSeats: number;
  playerCount: number;
  parentCount: number;
  votes: number;
  phone: string;
  address: string;
  isCustom?: boolean;
  isDelivery?: boolean;
  suggestedBy?: string;
}

const VINTAGE_PALETTES = [
  { bg: "bg-[#8B1E28]", text: "text-[#FBF9F4]", border: "border-[#6F141C]", accent: "text-[#E0A96D]" }, // Harvard / Crimson
  { bg: "bg-[#1B4332]", text: "text-[#F9F7F1]", border: "border-[#132E22]", accent: "text-[#D59B42]" }, // Ivy / Forest
  { bg: "bg-[#1B263B]", text: "text-[#F9F7F1]", border: "border-[#0D1522]", accent: "text-[#E0A96D]" }, // Varsity Navy
  { bg: "bg-[#9C4121]", text: "text-[#FFFDF9]", border: "border-[#782F15]", accent: "text-[#F4D06F]" }, // Burnt Ochre
  { bg: "bg-[#2B2D42]", text: "text-[#EDF2F4]", border: "border-[#1B1D2E]", accent: "text-[#D59B42]" }, // Heritage Slate
];

const KNOWN_TRICODES: Record<string, string> = {
  oakville: "OAK",
  mississauga: "MIS",
  burlington: "BUR",
  brampton: "BRA",
  ottawa: "OTT",
  toronto: "TOR",
  montreal: "MTL",
  gatineau: "GAT",
  hamilton: "HAM",
  kingston: "KGN",
  kitchener: "KIT",
  waterloo: "WAT",
  london: "LDN",
  markham: "MRK",
  vaughan: "VAU",
  richmond: "RMD",
  niagara: "NIA",
  oshawa: "OSH",
  whitby: "WHI",
  barrie: "BAR",
  renfrew: "REN",
  arnprior: "ARN",
  pembroke: "PEM",
  petawawa: "PET",
  belleville: "BEL",
  cornwall: "COR",
  brockville: "BRO",
  peterborough: "PTB",
  cobourg: "COB",
};

function getCityTriCode(cityRaw?: string): { code: string; full: string } {
  if (!cityRaw || /^(away|tbd|unknown|host city)$/i.test(cityRaw.trim())) {
    return { code: "AWY", full: "Host City" };
  }
  const primarySegment = cityRaw.split("/")[0].trim();
  const rawParts = primarySegment
    .split(/[•,]/)
    .map((p) => p.trim())
    .filter(Boolean);

  const isRegionOrPostal = (part: string) =>
    /^(ON|QC|BC|AB|MB|SK|NS|NB|PE|NL|YT|NT|NU|NY|OH|MI|PA|IL|IN|TX|FL|GA|NC|SC|VA|MD|MA|NJ|CT|WA|OR|CA|NV|AZ|CO|MN|WI|MO|TN|KY|AL|LA|OK|KS|IA|NE|UT|NM|ID|MT|WY|ND|SD|ME|NH|VT|RI|DE|DC|HI|AK|CANADA|USA|US)$/i.test(
      part
    ) ||
    /^[A-Z]\d[A-Z]\s*\d[A-Z]\d$/i.test(part) ||
    /^\d{5}(-\d{4})?$/.test(part);

  const isStreetAddress = (part: string) =>
    /^\d/.test(part) ||
    /\b(st|street|ave|avenue|blvd|boulevard|rd|road|dr|drive|ln|lane|ct|court|way|pkwy|parkway|cres|crescent|pl|place|hwy|highway)\b\.?$/i.test(
      part
    );

  const cityCandidates = rawParts.filter(
    (part) => !isStreetAddress(part) && !isRegionOrPostal(part) && /[a-zA-Z]{2,}/.test(part)
  );

  const knownMatch = cityCandidates.find((part) => KNOWN_TRICODES[part.toLowerCase()]);
  const chosenCity =
    knownMatch ||
    cityCandidates[cityCandidates.length - 1] ||
    rawParts.find((p) => !isRegionOrPostal(p) && /[a-zA-Z]{3,}/.test(p)) ||
    "Brampton";

  const lettersOnly = chosenCity.replace(/[^a-zA-Z]/g, "").toUpperCase();
  const code =
    KNOWN_TRICODES[chosenCity.toLowerCase()] ||
    (lettersOnly.length >= 3 ? lettersOnly.slice(0, 3) : (lettersOnly + "AWY").slice(0, 3));

  const regionPart = rawParts.find((p) => /^[A-Z]{2}$/i.test(p))?.toUpperCase() || "ON";
  const full = `${chosenCity}, ${regionPart}`;
  return { code, full };
}

function VintageCityBadge({ city = "Brampton, ON" }: { city?: string }) {
  const { code, full } = getCityTriCode(city);

  const hash = full.split("").reduce((acc, c) => acc + c.charCodeAt(0), 0);
  const palette = VINTAGE_PALETTES[Math.abs(hash) % VINTAGE_PALETTES.length];

  return (
    <div
      aria-hidden="true"
      className={`w-24 h-24 rounded-2xl ${palette.bg} ${palette.border} border-[2px] p-2 flex flex-col items-center justify-between shadow-sm relative overflow-hidden select-none shrink-0`}
    >
      {/* Vintage inner border stitching */}
      <div className="w-full h-full border border-white/20 rounded-xl flex flex-col items-center justify-between py-1.5 px-1 text-center">
        <span className={`text-[8px] font-black tracking-[0.2em] uppercase opacity-70 ${palette.text}`}>
          EST. 2026
        </span>

        {/* Center Tri-Code & City Lockup */}
        <div className="flex flex-col items-center justify-center my-auto">
          <span className={`text-2xl font-black font-serif tracking-widest ${palette.text} leading-none drop-shadow-xs`}>
            {code}
          </span>
          <span className={`text-[9px] font-bold tracking-tight opacity-90 ${palette.text} truncate max-w-[78px] mt-0.5`}>
            {full}
          </span>
        </div>

        {/* Footer Accent */}
        <div className="flex items-center gap-1 opacity-75">
          <span className="w-1 h-1 rounded-full bg-current" />
          <span className={`text-[8px] font-black uppercase tracking-widest ${palette.accent}`}>
            AWAY
          </span>
          <span className="w-1 h-1 rounded-full bg-current" />
        </div>
      </div>
    </div>
  );
}

function PassQrCodeSvg({ url }: { url: string }) {
  const matrix = React.useMemo(() => generateQrMatrix(url), [url]);
  const size = matrix.length;
  const quietZone = 3;
  const viewBoxSize = size + quietZone * 2;

  return (
    <svg
      width={200}
      height={200}
      viewBox={`0 0 ${viewBoxSize} ${viewBoxSize}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={`QR code for ${url}`}
      className="w-[200px] h-[200px] rounded-2xl bg-white border-[1.5px] border-[#DCE1E7] shadow-xs mx-auto block"
    >
      <rect width={viewBoxSize} height={viewBoxSize} fill="#FFFFFF" />
      {matrix.map((row, r) =>
        row.map((dark, c) =>
          dark ? (
            <rect
              key={`${r}-${c}`}
              x={c + quietZone}
              y={r + quietZone}
              width={1}
              height={1}
              fill="#0B192C"
            />
          ) : null
        )
      )}
    </svg>
  );
}

interface TournamentInfo {
  name: string;
  division: string;
  leagueName: string;
  teamName: string;
  dates: string;
  city: string;
  location?: string;
  primaryHub: string;
  primaryHubAddress: string;
  lastUpdatedText: string;
  contactInfo?: string;
  schedulePending?: boolean;
  is_archived?: boolean;
  hotel: {
    name: string;
    address: string;
    rate: string;
    breakfastHours: string;
    checkoutTime: string;
  };
}

interface VaultTournament {
  id?: string;
  slug: string;
  name: string;
  city: string;
  dates: string;
  is_archived: boolean;
  created_at: string;
}

function getDeletedSlugsSet(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem("awayday_deleted_slugs");
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map((s) => String(s))) : new Set();
  } catch {
    return new Set();
  }
}

function hasStoredAdminSlug(targetSlug: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (
      window.localStorage.getItem("awayday_admin") === "true" ||
      window.localStorage.getItem(`awayday_is_admin_${targetSlug}`) === "true"
    ) {
      return true;
    }
    const rawAdminSlugs = window.localStorage.getItem("awayday_admin_slugs");
    if (rawAdminSlugs) {
      const parsed = JSON.parse(rawAdminSlugs);
      if (Array.isArray(parsed) && parsed.includes(targetSlug)) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function RunSheetContent({
  initialSlug,
  seedTournament,
  initialAdmin = false,
}: {
  initialSlug?: string;
  seedTournament?: Partial<TournamentInfo>;
  initialAdmin?: boolean;
} = {}) {
  const searchParams = useSearchParams();
  const params = useParams();
  const router = useRouter();
  const pathname = usePathname();
  const rawSlug = initialSlug || (params?.slug as string) || "test-team";
  const cleanSlug = rawSlug.replace(/[\])}[{(]/g, "").trim() || "test-team";
  const slug = cleanSlug;
  const [isDeviceManager, setIsDeviceManager] = useState<boolean>(() => {
    if (initialAdmin) return true;
    const adminParam = searchParams.get("admin");
    const manageParam = searchParams.get("manage");
    const managerParam = searchParams.get("manager");
    if (
      adminParam === "true" ||
      adminParam === "1" ||
      manageParam === "1" ||
      managerParam === "1"
    ) {
      return true;
    }
    if (typeof window !== "undefined") {
      try {
        if (initialAdmin) return true;
        const sp = new URLSearchParams(window.location.search);
        const wAdmin = sp.get("admin");
        const wManage = sp.get("manage");
        const wManager = sp.get("manager");
        const isManagePath = window.location.pathname.replace(/\/+$/, "").endsWith("/manage");
        if (isManagePath || wAdmin === "true" || wAdmin === "1" || wManage === "1" || wManager === "1") {
          return true;
        }
        if (
          window.localStorage.getItem(`awayday_is_admin_${slug}`) === "true" ||
          window.localStorage.getItem(`awayday_manager_${slug}`) === "1" ||
          window.localStorage.getItem("awayday_manager_device") === "1"
        ) {
          return true;
        }
      } catch {
        // Ignore storage errors
      }
    }
    return false;
  });
  const [isAdmin, setIsAdmin] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      try {
        if (initialAdmin) return true;
        const sp = new URLSearchParams(window.location.search);
        const isManagePath = window.location.pathname.replace(/\/+$/, "").endsWith("/manage");
        const hasUrl =
          Boolean(initialAdmin) ||
          isManagePath ||
          sp.get("admin") === "true" ||
          sp.get("admin") === "1" ||
          sp.get("manage") === "1" ||
          sp.get("manager") === "1";
        if (!hasUrl && window.localStorage.getItem("awayday_manager_preview") === "1") {
          return false;
        }
      } catch {
        // Ignore storage errors
      }
    }
    return isDeviceManager;
  });
  const [isManagerToolsOpen, setIsManagerToolsOpen] = useState<boolean>(
    () => searchParams.get("openTools") === "true"
  );
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<any>(null);
  const [isStandalonePwa, setIsStandalonePwa] = useState<boolean>(false);
  const [showInstallGuideModal, setShowInstallGuideModal] = useState<boolean>(false);
  const [isIosChrome, setIsIosChrome] = useState<boolean>(false);
  const [selectedVaultTournament, setSelectedVaultTournament] = useState<VaultTournament | null>(null);
  const [pendingDeleteSlug, setPendingDeleteSlug] = useState<string | null>(null);
  const [showPassModal, setShowPassModal] = useState<boolean>(false);
  const [passCopied, setPassCopied] = useState<boolean>(false);
  const [passShareCopied, setPassShareCopied] = useState<boolean>(false);
  const [syncLinkCopied, setSyncLinkCopied] = useState<boolean>(false);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<"idle" | "syncing" | "synced" | "error">("idle");
  const [recentCloudSheets, setRecentCloudSheets] = useState<
    Array<{ slug: string; name: string; teamName: string; city: string; dates: string }>
  >([]);
  const [savedSheets, setSavedSheets] = useState<SavedSquadSheet[]>([]);
  const [visitedTournaments, setVisitedTournaments] = useState<VisitedTournamentRecord[]>([]);
  const [isSharingCoAdmin, setIsSharingCoAdmin] = useState<boolean>(false);
  const [coAdminShareToast, setCoAdminShareToast] = useState<string | null>(null);
  const cachedAdminKeyRef = useRef<string | null>(null);
  const [showSquadModal, setShowSquadModal] = useState<boolean>(false);
  const [addSquadInput, setAddSquadInput] = useState<string>("");
  const [addSquadError, setAddSquadError] = useState<string | null>(null);
  const [isAddingSquad, setIsAddingSquad] = useState<boolean>(false);
  const passDialogRef = useRef<HTMLDialogElement | null>(null);
  const [syncStatus, setSyncStatus] = useState<"connecting" | "live" | "degraded" | "offline">("connecting");
  const [isOffline, setIsOffline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine === false : false
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [isManualSyncing, setIsManualSyncing] = useState<boolean>(false);
  const [scheduleUpdateBanner, setScheduleUpdateBanner] = useState<{
    summary: string;
    updatedAt: string;
  } | null>(null);
  const realtimeChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const swRegistrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const lastSyncAttemptAtRef = useRef<number>(0);
  const syncInFlightRef = useRef<boolean>(false);

  // Register lightweight Service Worker for zero-service gym offline caching
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((reg) => {
        swRegistrationRef.current = reg;
      })
      .catch(() => {
        // Ignore registration errors in restricted/private contexts
      });
  }, []);

  useEffect(() => {
    if (searchParams.get("openTools") === "true") {
      setIsManagerToolsOpen(true);
    }
  }, [searchParams]);

  useEffect(() => {
    if (!isManagerToolsOpen) {
      setSelectedVaultTournament(null);
    }
  }, [isManagerToolsOpen]);

  // Step 1: Permit Manager Mode when ?admin=true, ?admin=1, ?manage=1, ?manager=1 is in URL OR device manager flag is stored
  useEffect(() => {
    let urlAdmin = searchParams.get("admin");
    let urlManage = searchParams.get("manage");
    let urlManager = searchParams.get("manager");
    if (typeof window !== "undefined" && !urlAdmin && !urlManage && !urlManager) {
      const sp = new URLSearchParams(window.location.search);
      urlAdmin = sp.get("admin");
      urlManage = sp.get("manage");
      urlManager = sp.get("manager");
    }
    const isManagePath =
      typeof window !== "undefined" &&
      window.location.pathname.replace(/\/+$/, "").endsWith("/manage");
    const hasUrlAdmin =
      Boolean(initialAdmin) ||
      isManagePath ||
      urlAdmin === "true" ||
      urlAdmin === "1" ||
      urlManage === "1" ||
      urlManager === "1";
    let hasLocalAdmin = false;
    let isPreviewMuted = false;
    if (typeof window !== "undefined") {
      try {
        hasLocalAdmin =
          window.localStorage.getItem(`awayday_is_admin_${slug}`) === "true" ||
          window.localStorage.getItem(`awayday_manager_${slug}`) === "1" ||
          window.localStorage.getItem("awayday_manager_device") === "1";
        isPreviewMuted = window.localStorage.getItem("awayday_manager_preview") === "1";
      } catch {
        // Ignore storage errors
      }
    }

    if (hasUrlAdmin || hasLocalAdmin) {
      setIsDeviceManager(true);
      if (hasUrlAdmin) {
        setIsAdmin(true);
        try {
          window.localStorage.removeItem("awayday_manager_preview");
          window.localStorage.setItem(`awayday_is_admin_${slug}`, "true");
          window.localStorage.setItem(`awayday_manager_${slug}`, "1");
          window.localStorage.setItem("awayday_manager_device", "1");
          const rawAdminSlugs = window.localStorage.getItem("awayday_admin_slugs");
          const parsedAdminSlugs = rawAdminSlugs ? JSON.parse(rawAdminSlugs) : [];
          const nextAdminSlugs = Array.isArray(parsedAdminSlugs)
            ? Array.from(new Set([...parsedAdminSlugs, slug]))
            : [slug];
          window.localStorage.setItem("awayday_admin_slugs", JSON.stringify(nextAdminSlugs));

          const deletedSet = getDeletedSlugsSet();
          if (deletedSet.has(slug)) {
            deletedSet.delete(slug);
            window.localStorage.setItem("awayday_deleted_slugs", JSON.stringify(Array.from(deletedSet)));
          }

          const rawArchived = window.localStorage.getItem("awayday_archived_slugs");
          if (rawArchived) {
            const archivedMap = JSON.parse(rawArchived) || {};
            if (archivedMap && typeof archivedMap === "object" && slug in archivedMap) {
              delete archivedMap[slug];
              window.localStorage.setItem("awayday_archived_slugs", JSON.stringify(archivedMap));
            }
          }

          const rawArchivedMeta = window.localStorage.getItem("awayday_archived_meta");
          if (rawArchivedMeta) {
            const metaMap = JSON.parse(rawArchivedMeta) || {};
            if (metaMap && typeof metaMap === "object" && slug in metaMap) {
              delete metaMap[slug];
              window.localStorage.setItem("awayday_archived_meta", JSON.stringify(metaMap));
            }
          }
        } catch {
          // Ignore storage errors
        }
      } else {
        setIsAdmin(!isPreviewMuted);
      }
    } else {
      setIsDeviceManager(false);
      setIsAdmin(false);
      setIsManagerToolsOpen(false);
    }

    // Co-Admin Invite Link Verification (?admin=<adminKey>)
    if (
      typeof window !== "undefined" &&
      urlAdmin &&
      urlAdmin !== "true" &&
      urlAdmin !== "1" &&
      urlAdmin.trim().length >= 12
    ) {
      let cancelled = false;
      const candidateKey = urlAdmin.trim();
      fetch(
        `/api/tournaments/${encodeURIComponent(slug)}/admin-key?verify=${encodeURIComponent(candidateKey)}`,
        { cache: "no-store" }
      )
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled) return;
          // Always strip ?admin=... from the URL so managers don't accidentally forward the admin link
          try {
            const cleanedUrl = new URL(window.location.href);
            cleanedUrl.searchParams.delete("admin");
            window.history.replaceState(
              null,
              "",
              cleanedUrl.pathname + cleanedUrl.search + cleanedUrl.hash
            );
          } catch {
            // Ignore history errors
          }

          if (data?.valid === true) {
            setIsDeviceManager(true);
            setIsAdmin(true);
            try {
              window.localStorage.removeItem("awayday_manager_preview");
              window.localStorage.setItem(`awayday_is_admin_${slug}`, "true");
              window.localStorage.setItem(`awayday_manager_${slug}`, "1");
              window.localStorage.setItem("awayday_manager_device", "1");
              const rawAdminSlugs = window.localStorage.getItem("awayday_admin_slugs");
              const parsedAdminSlugs = rawAdminSlugs ? JSON.parse(rawAdminSlugs) : [];
              const nextAdminSlugs = Array.isArray(parsedAdminSlugs)
                ? Array.from(new Set([...parsedAdminSlugs, slug]))
                : [slug];
              window.localStorage.setItem("awayday_admin_slugs", JSON.stringify(nextAdminSlugs));
            } catch {
              // Ignore storage errors
            }
            setManagerUnlockToast("Manager access unlocked!");
            window.setTimeout(() => setManagerUnlockToast(null), 4000);
          }
        })
        .catch(() => {
          // Ignore verification network errors
        });

      return () => {
        cancelled = true;
      };
    }
  }, [slug, searchParams, initialAdmin]);

  const handleToggleManagerPreview = () => {
    const nextAdmin = !isAdmin;
    setIsAdmin(nextAdmin);
    if (!nextAdmin) {
      setIsManagerToolsOpen(false);
    }
    try {
      if (nextAdmin) {
        window.localStorage.removeItem("awayday_manager_preview");
        window.localStorage.setItem(`awayday_is_admin_${slug}`, "true");
        window.localStorage.setItem(`awayday_manager_${slug}`, "1");
        window.localStorage.setItem("awayday_manager_device", "1");
      } else {
        window.localStorage.setItem("awayday_manager_preview", "1");
      }
    } catch {
      // Ignore storage errors
    }
  };

  // Persist last-visited non-demo run-sheet slug for Home Screen PWA launches
  useEffect(() => {
    if (slug && slug !== "test-team") {
      try {
        localStorage.setItem("awayday_last_slug", slug);
      } catch {
        // Ignore storage access errors
      }
    }
  }, [slug]);

  // PWA Install Prompt & Standalone Detection
  useEffect(() => {
    if (typeof window === "undefined") return;
    const standalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      (window.navigator as any).standalone === true;
    setIsStandalonePwa(Boolean(standalone));
    setIsIosChrome(/CriOS/i.test(window.navigator.userAgent || ""));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    const handleAppInstalled = () => {
      setDeferredInstallPrompt(null);
      setIsStandalonePwa(true);
      setShowInstallGuideModal(false);
    };
    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  const [managerUnlockToast, setManagerUnlockToast] = useState<string | null>(null);
  const footerTapTimestampsRef = useRef<number[]>([]);

  const handleFooterManagerTap = () => {
    const now = Date.now();
    const recent = [...footerTapTimestampsRef.current.filter((t) => now - t <= 2500), now];
    footerTapTimestampsRef.current = recent;
    if (recent.length >= 5) {
      footerTapTimestampsRef.current = [];
      setIsDeviceManager(true);
      setIsAdmin(true);
      try {
        window.localStorage.removeItem("awayday_manager_preview");
        window.localStorage.setItem("awayday_manager_device", "1");
        window.localStorage.setItem(`awayday_manager_${slug}`, "1");
        window.localStorage.setItem(`awayday_is_admin_${slug}`, "true");
      } catch {
        // Ignore storage errors
      }
      setManagerUnlockToast("Manager Mode unlocked on this device");
      if (typeof window !== "undefined") {
        window.setTimeout(() => setManagerUnlockToast(null), 3500);
      }
    }
  };

  const handleAddToHomeScreen = async () => {
    if (typeof window !== "undefined" && isAdmin && !window.location.pathname.endsWith("/manage")) {
      try {
        window.history.replaceState(null, "", `/t/${encodeURIComponent(slug)}/manage`);
      } catch {
        // Ignore history errors
      }
    }
    if (deferredInstallPrompt) {
      try {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice?.outcome === "accepted") {
          setDeferredInstallPrompt(null);
        }
      } catch {
        setShowInstallGuideModal(true);
      }
      return;
    }
    setShowInstallGuideModal(true);
  };

  // Load saved squads & visited tournaments from localStorage on mount
  useEffect(() => {
    try {
      const raw = localStorage.getItem("awayday_saved_sheets");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setSavedSheets(
            parsed.filter(
              (s: any) => s && typeof s.slug === "string" && s.slug.trim() && s.slug !== "test-team"
            )
          );
        }
      }
      const rawVisited = localStorage.getItem("awayday_visited_tournaments_v1");
      if (rawVisited) {
        const parsedVisited = JSON.parse(rawVisited);
        if (Array.isArray(parsedVisited)) {
          setVisitedTournaments(
            parsedVisited.filter(
              (v: any) => v && typeof v.slug === "string" && v.slug.trim() && v.slug !== "test-team"
            )
          );
        }
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  // Sync manager/team workspace slugs passed via ?sync_slugs=slug1,slug2
  useEffect(() => {
    const rawSyncSlugs = searchParams.get("sync_slugs");
    if (!rawSyncSlugs) return;

    const incomingSlugs = Array.from(
      new Set(
        rawSyncSlugs
          .split(",")
          .map((s) => s.trim())
          .filter((s) => s && s !== "test-team")
      )
    );
    if (incomingSlugs.length === 0) return;

    let cancelled = false;
    (async () => {
      try {
        const rawExisting = localStorage.getItem("awayday_saved_sheets");
        const existing: SavedSquadSheet[] = rawExisting ? JSON.parse(rawExisting) : [];
        const bySlug = new Map<string, SavedSquadSheet>();
        if (Array.isArray(existing)) {
          existing.forEach((s) => {
            if (s?.slug && s.slug !== "test-team") bySlug.set(s.slug, s);
          });
        }

        // Un-hide any synced slugs from local deleted list
        const deletedSet = getDeletedSlugsSet();
        incomingSlugs.forEach((s) => deletedSet.delete(s));
        localStorage.setItem("awayday_deleted_slugs", JSON.stringify(Array.from(deletedSet)));

        for (const targetSlug of incomingSlugs) {
          if (cancelled) return;
          if (!bySlug.has(targetSlug) || !localStorage.getItem(`awayday_cache_${targetSlug}`)) {
            try {
              const res = await fetch(`/api/tournaments/${encodeURIComponent(targetSlug)}`, {
                cache: "no-store",
              });
              if (res.ok) {
                const data = await res.json().catch(() => null);
                const t = data?.tournament || {};
                const tr = data?.trip || {};
                const entry: SavedSquadSheet = {
                  slug: targetSlug,
                  teamName: (tr.team_name || t.team_name || targetSlug).trim(),
                  tournamentName: (t.name || "Tournament Run-Sheet").trim(),
                  location: (t.city || tr.hotel_address || t.hotel_address || "").trim(),
                  dates: (t.dates || "").trim(),
                  nextGameTipOffMs: null,
                  lastVisitedMs: Date.now(),
                };
                bySlug.set(targetSlug, entry);
                localStorage.setItem(
                  `awayday_cache_${targetSlug}`,
                  JSON.stringify({
                    tournament: {
                      slug: targetSlug,
                      name: entry.tournamentName,
                      teamName: entry.teamName,
                      city: entry.location || "Brampton, ON",
                      dates: entry.dates,
                      is_archived: Boolean(t.is_archived),
                    },
                    games: Array.isArray(data?.games) ? data.games : [],
                  })
                );
              }
            } catch {
              // Ignore individual fetch errors
            }
          }
        }

        if (cancelled) return;
        const mergedList = Array.from(bySlug.values());
        localStorage.setItem("awayday_saved_sheets", JSON.stringify(mergedList));
        setSavedSheets(mergedList);
        await refreshVaultTournaments();
      } catch {
        // Ignore sync errors
      } finally {
        if (typeof window !== "undefined") {
          const nextUrl = new URL(window.location.href);
          nextUrl.searchParams.delete("sync_slugs");
          window.history.replaceState(null, "", nextUrl.pathname + nextUrl.search + nextUrl.hash);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [searchParams]);

  // Step 2: Any-City Travel Corridor Engine Origin & Direction State + Persistence
  const isDemoSlug = slug === "test-team";
  const [isLoadingSheet, setIsLoadingSheet] = useState<boolean>(() => !isDemoSlug);
  const [sheetNotFound, setSheetNotFound] = useState<boolean>(false);
  const [personalTrip, setPersonalTrip] = useState<{
    outbound?: { date?: string; time?: string; origin?: string; notes?: string };
    returnTrip?: { date?: string; time?: string; origin?: string; notes?: string };
  }>({});
  const [isEditingPersonalTrip, setIsEditingPersonalTrip] = useState(false);
  const [personalDateInput, setPersonalDateInput] = useState("");
  const [personalTimeInput, setPersonalTimeInput] = useState("");
  const [personalOriginInput, setPersonalOriginInput] = useState("");
  const [personalNotesInput, setPersonalNotesInput] = useState("");
  const teamHomeBase = "Ottawa, ON";
  const [departureOrigin, setDepartureOrigin] = useState<string>(teamHomeBase);
  const [originInputDraft, setOriginInputDraft] = useState<string>(teamHomeBase);
  const [dynamicTravelRoute, setDynamicTravelRoute] = useState<DynamicTravelRoutePayload | null>(null);
  const [isLoadingTravelRoute, setIsLoadingTravelRoute] = useState<boolean>(false);
  const [travelRouteError, setTravelRouteError] = useState<string | null>(null);
  const [corridorDirection, setCorridorDirection] = useState<CorridorDirection>("to_tournament");
  const [isOriginPopoverOpen, setIsOriginPopoverOpen] = useState<boolean>(false);
  const [isCustomOriginMode, setIsCustomOriginMode] = useState<boolean>(false);
  const [customOriginDraft, setCustomOriginDraft] = useState<string>("");

  useEffect(() => {
    if (!slug) return;
    try {
      const savedOrigin =
        window.localStorage.getItem("awayday_origin_location") ||
        window.localStorage.getItem(`awayday_origin_${slug}`);
      if (savedOrigin && savedOrigin.trim()) {
        const cleaned = savedOrigin.trim();
        setDepartureOrigin(cleaned);
        setOriginInputDraft(cleaned);
      }
      const savedDir = window.localStorage.getItem(`awayday_corridor_dir_${slug}`);
      if (savedDir === "to_tournament" || savedDir === "trip_home") {
        setCorridorDirection(savedDir);
      }
    } catch {
      // Ignore storage errors
    }
  }, [slug]);

  const handleSetCorridorDirection = (nextDir: CorridorDirection) => {
    setCorridorDirection(nextDir);
    try {
      window.localStorage.setItem(`awayday_corridor_dir_${slug}`, nextDir);
    } catch {
      // Ignore storage errors
    }
  };

  const handleApplyOriginLocation = (rawNextOrigin: string) => {
    const cleaned = rawNextOrigin.replace(/\s*\(Host City\)$/i, "").trim();
    if (!cleaned) return;
    setDepartureOrigin(cleaned);
    setOriginInputDraft(cleaned);
    setIsCustomOriginMode(false);
    setIsOriginPopoverOpen(false);
    try {
      window.localStorage.setItem("awayday_origin_location", cleaned);
      window.localStorage.setItem(`awayday_origin_${slug}`, cleaned);
    } catch {
      // Ignore storage errors
    }
  };

  const handleSelectOriginPreset = (preset: string) => {
    if (preset === "Custom City / Zip..." || preset === "Custom...") {
      setIsCustomOriginMode(true);
      setCustomOriginDraft(departureOrigin);
      return;
    }
    handleApplyOriginLocation(preset);
  };

  const handleApplyCustomOrigin = (e: React.FormEvent) => {
    e.preventDefault();
    handleApplyOriginLocation(customOriginDraft);
  };

  const [tournament, setTournament] = useState<TournamentInfo>(() =>
    isDemoSlug
      ? {
          name: seedTournament?.name || "NPH Session #1 - Oakville",
          division: seedTournament?.division || "Grade 11 Tier 2",
          leagueName: seedTournament?.leagueName || "Grade 11 Tier 2 • NPH Showcase",
          teamName: seedTournament?.teamName || "Ottawa Elite (U16)",
          dates: seedTournament?.dates || "Oct 24 - 25, 2026",
          city: seedTournament?.city || "Oakville / Burlington, ON",
          primaryHub: seedTournament?.primaryHub || "St. Thomas Aquinas & Notre Dame",
          primaryHubAddress: seedTournament?.primaryHubAddress || "124 Dorval Dr, Oakville, ON L6K 2W1",
          lastUpdatedText: seedTournament?.lastUpdatedText || "Official NPH Session #1 Weekend Run-Sheet",
          schedulePending: seedTournament?.schedulePending ?? false,
          hotel: {
            name: seedTournament?.hotel?.name || "Fairfield Inn Toronto Oakville",
            address: seedTournament?.hotel?.address || "2937 Sherwood Heights Dr, Oakville, ON L6J 7L3",
            rate: seedTournament?.hotel?.rate || "$169 / night (Ottawa Elite Room Block)",
            breakfastHours: seedTournament?.hotel?.breakfastHours || "6:30 AM - 9:30 AM (Included)",
            checkoutTime: seedTournament?.hotel?.checkoutTime || "12:00 PM"
          }
        }
      : {
          name: /\brenfrew\b/i.test(slug) ? "Renfrew Roundball Cup 2026" : "Weekend Tournament",
          division: "Varsity / Rep",
          leagueName: "Tournament",
          teamName: "My Team",
          dates: /\brenfrew\b/i.test(slug) ? "Fri, Nov 27, 2026" : "Tournament Dates TBD",
          city: /\brenfrew\b/i.test(slug) ? "Renfrew, ON" : "Host City",
          primaryHub: "",
          primaryHubAddress: "",
          lastUpdatedText: "Official Team Run-Sheet",
          schedulePending: true,
          hotel: {
            name: "",
            address: "",
            rate: "",
            breakfastHours: "",
            checkoutTime: ""
          }
        }
  );
  const originPresets = getDynamicOriginPresets(teamHomeBase, tournament.city || "Host City");
  const hasLoadedCacheRef = useRef<boolean>(false);

  // Sync native <dialog> showModal()/close() & light-dismiss fallback for Sideline Pass Modal
  useEffect(() => {
    const dialog = passDialogRef.current;
    if (!dialog) return;

    if (showPassModal) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }

    if (!("closedBy" in HTMLDialogElement.prototype)) {
      const handleBackdropClick = (event: MouseEvent) => {
        if (event.target !== dialog) return;
        const rect = dialog.getBoundingClientRect();
        const isDialogContent =
          rect.top <= event.clientY &&
          event.clientY <= rect.top + rect.height &&
          rect.left <= event.clientX &&
          event.clientX <= rect.left + rect.width;
        if (!isDialogContent) {
          dialog.close();
        }
      };
      dialog.addEventListener("click", handleBackdropClick);
      return () => dialog.removeEventListener("click", handleBackdropClick);
    }
  }, [showPassModal]);

  const [games, setGames] = useState<Game[]>(() =>
    isDemoSlug
      ? [
          {
            id: "g1",
            dayLabel: "Sat, Oct 24",
            matchup: "Ottawa Elite vs Dragons de Gatineau - Gabriel",
            opponent: "Dragons de Gatineau - Gabriel",
            tipOffMinutes: 945, // 3:45 PM
            court: "Court 2",
            venueName: "St. Thomas Aquinas",
            venueAddress: "124 Dorval Dr",
            city: "Oakville, ON L6K 2W1",
            warmupBufferMin: 30, // 3:15 PM arrival buffer (30m before tip)
            hotelTravelMin: 15,
            status: "Upcoming",
            jerseyColor: "White (Home)",
            telemetryFlag: "Home Opener",
            downtimeAfter: {
              duration: "1h 30m",
              type: "Quick Turnaround (Stay On-Site)",
              note: "Both games on Court 2. Fuel athletes with sideline snacks/hydration between games."
            }
          },
          {
            id: "g2",
            dayLabel: "Sat, Oct 24",
            matchup: "Ottawa Elite at MC Elite White",
            opponent: "MC Elite White",
            tipOffMinutes: 1095, // 6:15 PM
            court: "Court 2",
            venueName: "St. Thomas Aquinas",
            venueAddress: "124 Dorval Dr",
            city: "Oakville, ON L6K 2W1",
            warmupBufferMin: 30, // 5:45 PM arrival buffer (30m before tip)
            hotelTravelMin: 15,
            status: "Upcoming",
            jerseyColor: "Dark / Black (Away)",
            telemetryFlag: "Back-to-Back"
          },
          {
            id: "g3",
            dayLabel: "Sun, Oct 25",
            matchup: "Ottawa Elite at YASO Basketball Academy (Black)",
            opponent: "YASO Basketball Academy (Black)",
            tipOffMinutes: 645, // 10:45 AM
            court: "Court 1",
            venueName: "Notre Dame",
            venueAddress: "2333 Headon Forest Dr",
            city: "Burlington, ON L7M 3X6",
            warmupBufferMin: 30, // 10:15 AM arrival buffer (30m before tip)
            hotelTravelMin: 15,
            status: "Upcoming",
            jerseyColor: "Dark / Black (Away)",
            telemetryFlag: "Morning Tip",
            downtimeAfter: {
              duration: "2h 45m Window",
              type: "Athlete Lunch & Fuel Window",
              note: "Prime window for team lunch and rest before Game 4."
            }
          },
          {
            id: "g4",
            dayLabel: "Sun, Oct 25",
            matchup: "Ottawa Elite vs Kingston Impact",
            opponent: "Kingston Impact",
            tipOffMinutes: 870, // 2:30 PM
            court: "Court 1",
            venueName: "Notre Dame",
            venueAddress: "2333 Headon Forest Dr",
            city: "Burlington, ON L7M 3X6",
            warmupBufferMin: 30, // 2:00 PM arrival buffer (30m before tip)
            hotelTravelMin: 15,
            status: "Upcoming",
            jerseyColor: "White (Home)",
            telemetryFlag: "Session Finale"
          }
        ]
      : []
  );

  const DEMO_ALERT_IDS = new Set(["a1", "a2", "a3", "a4", "h1", "h2"]);
  const [alerts, setAlerts] = useState<VenueAlert[]>(() =>
    isDemoSlug
      ? [
          {
            id: "a1",
            gameId: "g1",
            type: "note",
            title: "Pre-Game Arrival Call: 3:15 PM",
            content: "Arrive 30 mins before tip-off at St. Thomas Aquinas (Court 2) in White (Home) jerseys.",
            author: "Team Manager",
            upvotes: 6
          },
          {
            id: "a2",
            gameId: "g2",
            type: "concessions",
            title: "1h 30m On-Site Turnaround",
            content: "Both Saturday games are on Court 2. Pack recovery snacks, electrolytes, and switch to Black (Away) jerseys.",
            author: "Team Manager",
            upvotes: 8
          },
          {
            id: "a3",
            gameId: "g3",
            type: "parking",
            title: "Notre Dame CSS Border Crossing (~15m)",
            content: "Right across the Oakville/Burlington border at 2333 Headon Forest Dr. Arrival call is 10:15 AM (30m before tip) on Court 1.",
            author: "Team Manager",
            upvotes: 5
          },
          {
            id: "a4",
            gameId: "g4",
            type: "concessions",
            title: "2h 45m Athlete Lunch Slot Before Finale",
            content: "Prime recovery and lunch window after the 10:45 AM game before the 2:30 PM Session Finale vs Kingston Impact.",
            author: "Team Manager",
            upvotes: 7
          },
          {
            id: "h1",
            gameId: "hotel",
            type: "concessions",
            title: "Early Grab-and-Go Breakfast",
            content: "Fairfield breakfast starts early; quick grab-and-go before Sunday morning tip-off.",
            author: "Ottawa Elite Block",
            upvotes: 9
          },
          {
            id: "h2",
            gameId: "hotel",
            type: "parking",
            title: "Surface Parking & Highway Access",
            content: "Free surface parking on-site with easy access to QEW/403.",
            author: "Ottawa Elite Block",
            upvotes: 7
          }
        ]
      : []
  );
  const [isNotificationsOpen, setIsNotificationsOpen] = useState<boolean>(false);
  const [readNotificationIds, setReadNotificationIds] = useState<string[]>([]);

  useEffect(() => {
    if (typeof window === "undefined" || !slug) return;
    try {
      const rawRead = window.localStorage.getItem(`awayday_read_notifications_${slug}`);
      const parsed = rawRead ? JSON.parse(rawRead) : [];
      setReadNotificationIds(Array.isArray(parsed) ? parsed.map(String) : []);
    } catch {
      setReadNotificationIds([]);
    }
  }, [slug]);

  const [activeModalGameId, setActiveModalGameId] = useState<string | null>(null);
  const [tipCategory, setTipCategory] = useState<"parking" | "gate" | "concessions" | "note">("parking");
  const [tipTitle, setTipTitle] = useState("");
  const [tipContent, setTipContent] = useState("");
  const [tipAuthor, setTipAuthor] = useState("");

  const [isRestaurantModalOpen, setIsRestaurantModalOpen] = useState(false);
  const [suggestName, setSuggestName] = useState("");
  const [suggestType, setSuggestType] = useState("Casual / Team Seating");
  const [suggestPhone, setSuggestPhone] = useState("");
  const [suggestAuthor, setSuggestAuthor] = useState("");

  const [isVoteLocked, setIsVoteLocked] = useState(false);
  const [userVotedOptionId, setUserVotedOptionId] = useState<string | null>(null);
  const [userParty, setUserParty] = useState({ players: 1, parents: 1 });
  const [userFinalAttendance, setUserFinalAttendance] = useState<"attending" | "declined" | null>(null);
  const [userRsvpSeats, setUserRsvpSeats] = useState<number>(0);
  const [isEditingRsvp, setIsEditingRsvp] = useState<boolean>(false);

  // Manual test override for Lunch vs. Dinner
  const [manualMealMode, setManualMealMode] = useState<"lunch" | "dinner" | "auto">("auto");

  // Live clock state for Hero Card auto-advance evaluation
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const refreshClock = () => setNowMs(Date.now());
    const timer = window.setInterval(refreshClock, 30000);
    const handleVisibility = () => {
      if (document.visibilityState === "visible") refreshClock();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", refreshClock);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", refreshClock);
    };
  }, []);

  // Manager Suite State: Quick-Edit Game Drawer & Schedule Ingestion Modal
  const [editingGame, setEditingGame] = useState<Game | null>(null);
  const [editTipOffTime, setEditTipOffTime] = useState("15:45");
  const [editCourtLocation, setEditCourtLocation] = useState("");
  const [editOpponent, setEditOpponent] = useState("");
  const [editStatus, setEditStatus] = useState<GameStatus>("Upcoming");
  const [editJerseyColor, setEditJerseyColor] = useState<JerseyColor>("White (Home)");
  const [editWarmupBuffer, setEditWarmupBuffer] = useState<number>(30);
  const [editingScoreGameId, setEditingScoreGameId] = useState<string | null>(null);
  const [openManageMenuGameId, setOpenManageMenuGameId] = useState<string | null>(null);
  const [scoreTeamInput, setScoreTeamInput] = useState<string>("");
  const [scoreOppInput, setScoreOppInput] = useState<string>("");
  const [scoreSaveFeedback, setScoreSaveFeedback] = useState<{
    gameId: string;
    status: "saving" | "saved" | "error";
    message?: string;
  } | null>(null);
  const lastLocalGamesMutationAtRef = useRef<number>(0);

  const [isIngestModalOpen, setIsIngestModalOpen] = useState(false);
  const [ingestModalMode, setIngestModalMode] = useState<"update" | "create">("update");
  const [newSheetName, setNewSheetName] = useState("");
  const [pendingCreateMeta, setPendingCreateMeta] = useState<any>(null);
  const [isCreatingSheet, setIsCreatingSheet] = useState(false);
  const [ingestMode, setIngestMode] = useState<"screenshots" | "text">("screenshots");
  const [ingestImages, setIngestImages] = useState<Array<{ id: string; file: File; previewUrl: string }>>([]);
  const [isAnalyzingScreenshots, setIsAnalyzingScreenshots] = useState(false);
  const [scanProgressText, setScanProgressText] = useState<string | null>(null);
  const [ingestError, setIngestError] = useState<string | null>(null);
  const [ingestRawText, setIngestRawText] = useState("");
  const [parsedPreviewGames, setParsedPreviewGames] = useState<Game[] | null>(null);
  const ingestFileInputRef = useRef<HTMLInputElement | null>(null);

  const appendIngestFiles = (files: FileList | File[]) => {
    const validFiles = Array.from(files).filter((f) => {
      const name = (f.name || "").toLowerCase();
      return (
        f.type.startsWith("image/") ||
        name.endsWith(".png") ||
        name.endsWith(".jpg") ||
        name.endsWith(".jpeg") ||
        name.endsWith(".webp") ||
        name.endsWith(".heic")
      );
    });
    if (validFiles.length === 0) return;
    setIngestError(null);
    const nextEntries = validFiles.map((file, idx) => ({
      id: `img-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    setIngestImages((prev) => [...prev, ...nextEntries]);
  };

  const removeIngestImage = (id: string) => {
    setIngestImages((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
  };

  // Global clipboard paste listener when the ingestion modal is open
  useEffect(() => {
    if (!isIngestModalOpen) return;

    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const pastedFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) pastedFiles.push(file);
        }
      }
      if (pastedFiles.length > 0) {
        e.preventDefault();
        setIngestMode("screenshots");
        appendIngestFiles(pastedFiles);
      }
    };

    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [isIngestModalOpen]);

  // Real-time synchronization for Meal Mode, Games & Dinner Poll via Supabase Realtime + Broadcast fallback
  useEffect(() => {
    if (!slug) return;

    const storageCacheKey = `awayday_cache_${slug}`;
    const storageOfflineSnapshotKey = `awayday_offline_snapshot_${slug}`;
    const storageMealKey = `awayday_meal_mode_${slug}`;
    const storageGamesKey = `awayday_games_sprint1_${slug}`;
    const storagePollOptionsKey = `awayday_poll_options_v2_${slug}`;
    const storageVotedOptionKey = `awayday_voted_opt_${slug}`;
    const storageRsvpKey = `awayday_rsvp_${slug}`;

    let loadedFromCache = false;
    // Load offline dead-zone cache (`awayday_offline_snapshot_${slug}` / `awayday_cache_${slug}`) immediately
    try {
      const rawSnapshot = window.localStorage.getItem(storageOfflineSnapshotKey);
      const rawLegacyCache = window.localStorage.getItem(storageCacheKey);
      const parsedSnapshot = rawSnapshot ? JSON.parse(rawSnapshot) : null;
      const parsedLegacy = rawLegacyCache ? JSON.parse(rawLegacyCache) : null;
      const parsedCache =
        parsedSnapshot && parsedLegacy
          ? (parsedSnapshot.updatedAt || 0) >= (parsedLegacy.updatedAt || 0)
            ? parsedSnapshot
            : parsedLegacy
          : parsedSnapshot || parsedLegacy;
      if (parsedCache && typeof parsedCache === "object") {
        {
          loadedFromCache = true;
          if (parsedCache.tournament && typeof parsedCache.tournament === "object") {
            const ct = parsedCache.tournament;
            const ch = ct.hotel || {};
            const isRenfrewSheet =
              /\brenfrew\b/i.test(`${slug} ${ct.name || ""}`) ||
              (Array.isArray(parsedCache.games) &&
                parsedCache.games.some((g: any) => /myfm|renfrew|\brci\b/i.test(g?.venueName || "")));
            const isGenericName = !ct.name || /test team|away weekend|tournament weekend/i.test(ct.name);
            const isGenericCity =
              !ct.city ||
              /^(away|tbd|unknown|host city)$/i.test(String(ct.city).trim()) ||
              (isRenfrewSheet && /brampton/i.test(String(ct.city)));
            const isGenericDates =
              !ct.dates ||
              /dates tbd/i.test(ct.dates) ||
              (isRenfrewSheet && /nov\s*21/i.test(String(ct.dates)));
            const isFakeBramptonHotel =
              !isDemoSlug &&
              !/brampton/i.test(ct.city || "") &&
              /fairfield.*brampton|150 westcreek/i.test(`${ch.name || ""} ${ch.address || ""}`);
            const isGenericHotelName = !ch.name || /team hotel/i.test(ch.name) || isFakeBramptonHotel;
            const isGenericHotelAddr =
              !ch.address ||
              /^(away|tbd)$/i.test(String(ch.address).trim()) ||
              isFakeBramptonHotel;
            const healedCity = isRenfrewSheet
              ? "Renfrew, ON"
              : isGenericCity
                ? "Host City"
                : ct.city;
            const healedDates = isRenfrewSheet
              ? "Fri, Nov 27, 2026"
              : isGenericDates
                ? (Array.isArray(parsedCache.games) && parsedCache.games[0]?.dayLabel) || "Tournament Dates TBD"
                : ct.dates;
            setTournament((prev) => ({
              ...prev,
              ...ct,
              name: isGenericName ? "Weekend Tournament" : ct.name,
              teamName: !ct.teamName || /test team/i.test(ct.teamName) ? "My Team" : ct.teamName,
              dates: healedDates,
              city: healedCity,
              primaryHubAddress: isFakeBramptonHotel ? "" : (ct.primaryHubAddress || ch.address || ""),
              hotel: {
                ...prev.hotel,
                ...ch,
                name: isGenericHotelName ? "" : ch.name,
                address: isGenericHotelAddr ? "" : ch.address,
              },
            }));
          }
          if (Array.isArray(parsedCache.games)) {
            setGames(sortGamesChronologically(parsedCache.games));
          }
          if (Array.isArray(parsedCache.alerts) && parsedCache.alerts.length > 0) {
            const scopedAlerts = isDemoSlug
              ? parsedCache.alerts
              : parsedCache.alerts.filter((a: any) => a?.id && !DEMO_ALERT_IDS.has(a.id));
            setAlerts(scopedAlerts);
          }
          const existingUserVote = window.localStorage.getItem(storageVotedOptionKey);
          const isStaleMockVotes = (arr: any[]) =>
            !existingUserVote &&
            arr.length >= 3 &&
            arr[0]?.votes === 8 &&
            arr[1]?.votes === 11 &&
            arr[2]?.votes === 4;
          const zeroOutOptions = (arr: any[]) =>
            arr.map((o: any) => ({
              ...o,
              votes: 0,
              totalSeats: 0,
              playerCount: 0,
              parentCount: 0,
            }));

          if (Array.isArray(parsedCache.options) && parsedCache.options.length > 0) {
            const hasStaleOakvilleOnNonDemo =
              !isDemoSlug && parsedCache.options.some((o: any) => /oakville/i.test(o?.name || "") || /oakville/i.test(o?.address || ""));
            if (!hasStaleOakvilleOnNonDemo) {
              setOptions(
                isStaleMockVotes(parsedCache.options)
                  ? zeroOutOptions(parsedCache.options)
                  : parsedCache.options
              );
            }
          }
          if (
            parsedCache.manualMealMode === "lunch" ||
            parsedCache.manualMealMode === "dinner" ||
            parsedCache.manualMealMode === "auto"
          ) {
            setManualMealMode(parsedCache.manualMealMode);
          }
        }
      }

      const savedMeal = window.localStorage.getItem(storageMealKey);
      if (savedMeal === "lunch" || savedMeal === "dinner" || savedMeal === "auto") {
        setManualMealMode(savedMeal);
      }
      const savedGames =
        window.localStorage.getItem(storageGamesKey) ||
        window.localStorage.getItem(`awayday_games_${slug}`);
      if (savedGames) {
        const parsed = JSON.parse(savedGames);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setGames(sortGamesChronologically(parsed));
          const hasRealCached = parsed.some(
            (g: any) => !g?.isPlaceholder && !/tbd|pending/i.test(String(g?.opponent || ""))
          );
          if (hasRealCached) {
            setTournament((prev) => ({ ...prev, schedulePending: false }));
          }
        }
      }
      const savedVotedId = window.localStorage.getItem(storageVotedOptionKey);
      if (savedVotedId) {
        setUserVotedOptionId(savedVotedId);
      }
      const savedPoll = window.localStorage.getItem(storagePollOptionsKey);
      if (savedPoll) {
        const parsedPoll = JSON.parse(savedPoll);
        if (Array.isArray(parsedPoll) && parsedPoll.length > 0) {
          const hasStaleOakvilleOnNonDemo =
            !isDemoSlug && parsedPoll.some((o: any) => /oakville/i.test(o?.name || "") || /oakville/i.test(o?.address || ""));
          const isStaleDefaultPoll =
            !savedVotedId &&
            parsedPoll.length >= 3 &&
            parsedPoll[0]?.votes === 8 &&
            parsedPoll[1]?.votes === 11 &&
            parsedPoll[2]?.votes === 4;
          if (!hasStaleOakvilleOnNonDemo) {
            setOptions(
              isStaleDefaultPoll
                ? parsedPoll.map((o: any) => ({
                    ...o,
                    votes: 0,
                    totalSeats: 0,
                    playerCount: 0,
                    parentCount: 0,
                  }))
                : parsedPoll
            );
          }
        }
      }
      const savedRsvp = window.localStorage.getItem(storageRsvpKey);
      if (savedRsvp !== null) {
        const parsedRsvp = parseInt(savedRsvp, 10);
        if (!isNaN(parsedRsvp) && parsedRsvp > 0) {
          setUserRsvpSeats(parsedRsvp);
          setUserFinalAttendance("attending");
        }
      }
      const savedPersonalTrip = window.localStorage.getItem(`awayday_personal_trip_${slug}`);
      if (savedPersonalTrip) {
        const parsedPersonal = JSON.parse(savedPersonalTrip);
        if (parsedPersonal && typeof parsedPersonal === "object") {
          if ("outbound" in parsedPersonal || "returnTrip" in parsedPersonal) {
            setPersonalTrip(parsedPersonal);
          } else if (parsedPersonal.departureTime || parsedPersonal.origin || parsedPersonal.notes) {
            setPersonalTrip({
              outbound: {
                time: parsedPersonal.departureTime,
                origin: parsedPersonal.origin,
                notes: parsedPersonal.notes,
              },
            });
          }
        }
      } else {
        setPersonalTrip({});
      }
    } catch {
      // Ignore storage access errors
    } finally {
      hasLoadedCacheRef.current = true;
      if (loadedFromCache) {
        setIsLoadingSheet(false);
      }
    }

    // 1. Initial data fetch from Supabase & `/api/tournaments/[slug]`
    async function fetchInitialMealMode() {
      const fetchStartedAt = Date.now();
      try {
        const apiRes = await fetch(`/api/tournaments/${encodeURIComponent(slug)}`, {
          cache: "no-store",
        }).catch(() => null);
        if (apiRes && apiRes.ok) {
          const apiData = await apiRes.json().catch(() => null);
          if (apiData) {
            setSheetNotFound(false);
            if (
              apiData.venueFuel &&
              Array.isArray(apiData.venueFuel.quickLunchSpots) &&
              apiData.venueFuel.quickLunchSpots.length > 0 &&
              Array.isArray(apiData.venueFuel.dinnerSpots) &&
              apiData.venueFuel.dinnerSpots.length > 0
            ) {
              const hydratedFuel = {
                key: String(apiData.venueFuel.key || ""),
                quickLunchSpots: apiData.venueFuel.quickLunchSpots,
                dinnerSpots: apiData.venueFuel.dinnerSpots,
                coffeeSpots: Array.isArray(apiData.venueFuel.coffeeSpots)
                  ? apiData.venueFuel.coffeeSpots
                  : [],
              };
              setDynamicFuel(hydratedFuel);
              try {
                if (hydratedFuel.key) {
                  window.localStorage.setItem(
                    `awayday_venue_fuel_v2_${hydratedFuel.key}`,
                    JSON.stringify(hydratedFuel)
                  );
                }
              } catch {
                // ignore storage quota errors
              }
            }
            const apiGames = Array.isArray(apiData.games) ? apiData.games : [];
            const hasRealApiGames = apiGames.some(
              (g: any) => !g?.isPlaceholder && !/tbd|pending/i.test(String(g?.opponent || ""))
            );
            const isStaleRelativeToLocalMutation =
              lastLocalGamesMutationAtRef.current > fetchStartedAt;
            if (
              apiGames.length > 0 &&
              (!loadedFromCache || hasRealApiGames) &&
              !isStaleRelativeToLocalMutation
            ) {
              setGames(sortGamesChronologically(apiGames));
            }
            if (!loadedFromCache && !isDemoSlug && (apiData.tournament || apiData.trip)) {
              const t = apiData.tournament || {};
              const tr = apiData.trip || {};
              const inferredCity =
                t.city ||
                (tr.hotel_address
                  ? tr.hotel_address.split(",").slice(-2).join(",").trim() || tr.hotel_address
                  : t.hotel_address
                    ? t.hotel_address.split(",").slice(-2).join(",").trim() || t.hotel_address
                    : "");
              setTournament((prev) => {
                const nextHotel =
                  t.hotel === null
                    ? { name: "", address: "", rate: "", breakfastHours: "", checkoutTime: "" }
                    : {
                        ...prev.hotel,
                        ...(t.hotel && typeof t.hotel === "object" ? t.hotel : {}),
                        name: t.hotel?.name || tr.hotel_name || t.hotel_name || "",
                        address: t.hotel?.address || tr.hotel_address || t.hotel_address || "",
                        breakfastHours:
                          t.hotel?.breakfastHours || t.hotel_breakfast_hours || "",
                        checkoutTime: t.hotel?.checkoutTime || t.hotel_checkout_time || "",
                      };
                return {
                  ...prev,
                  name: t.name || prev.name,
                  teamName: tr.team_name || t.team_name || prev.teamName,
                  city: inferredCity || prev.city,
                  dates: t.dates || prev.dates,
                  schedulePending: hasRealApiGames ? false : Boolean(apiData.schedulePending ?? prev.schedulePending),
                  primaryHub: apiGames[0]?.venueName || nextHotel.name || prev.primaryHub,
                  primaryHubAddress: apiGames[0]?.venueAddress || nextHotel.address || prev.primaryHubAddress,
                  hotel: nextHotel,
                };
              });
            } else if (hasRealApiGames) {
              setTournament((prev) => ({ ...prev, schedulePending: false }));
            }
            setLastSyncedAt(new Date());
            lastSyncAttemptAtRef.current = Date.now();
            try {
              const existingSnapRaw = window.localStorage.getItem(storageOfflineSnapshotKey);
              const existingSnap = existingSnapRaw ? JSON.parse(existingSnapRaw) : {};
              window.localStorage.setItem(
                storageOfflineSnapshotKey,
                JSON.stringify({
                  ...(existingSnap && typeof existingSnap === "object" ? existingSnap : {}),
                  tournament: apiData.tournament || existingSnap?.tournament,
                  games:
                    apiGames.length > 0 && !isStaleRelativeToLocalMutation
                      ? sortGamesChronologically(apiGames)
                      : existingSnap?.games,
                  apiPayload: apiData,
                  updatedAt: Date.now(),
                })
              );
            } catch {
              // Ignore storage quota errors
            }
          }
        } else if (apiRes && apiRes.status === 404 && !isDemoSlug) {
          if (loadedFromCache) {
            setSheetNotFound(false);
            try {
              const rawCached = window.localStorage.getItem(storageCacheKey);
              const parsedCached = rawCached ? JSON.parse(rawCached) : null;
              if (parsedCached?.tournament) {
                fetch(`/api/tournaments/${encodeURIComponent(slug)}`, {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    tournament: parsedCached.tournament,
                    games: Array.isArray(parsedCached.games) ? parsedCached.games : [],
                    schedule_pending: Boolean(parsedCached.tournament?.schedulePending),
                    is_archived: Boolean(parsedCached.tournament?.is_archived),
                  }),
                }).catch(() => {});
              }
            } catch {
              // Ignore auto-heal errors
            }
          } else {
            setSheetNotFound(true);
          }
        }

        const { data, error } = await supabase
          .from("team_trips")
          .select("active_meal_mode, team_name, hotel_name, hotel_address, tournaments(name)")
          .eq("share_slug", slug)
          .maybeSingle();

        if (!error && data) {
          if (data.active_meal_mode) {
            setManualMealMode(data.active_meal_mode as "lunch" | "dinner" | "auto");
          }
          if (!loadedFromCache && !isDemoSlug) {
            const dbTournamentName = Array.isArray((data as any).tournaments)
              ? (data as any).tournaments[0]?.name
              : (data as any).tournaments?.name;
            const inferredCity = data.hotel_address
              ? data.hotel_address.split(",").slice(-2).join(",").trim() || data.hotel_address
              : undefined;
            setTournament((prev) => ({
              ...prev,
              name: dbTournamentName || prev.name,
              teamName: data.team_name || prev.teamName,
              city: inferredCity || prev.city,
              primaryHubAddress: data.hotel_address || prev.primaryHubAddress,
              hotel: {
                ...prev.hotel,
                name: data.hotel_name || prev.hotel.name,
                address: data.hotel_address || prev.hotel.address,
              },
            }));
          }
        }
      } catch (err) {
        console.error("Error fetching initial meal mode:", err);
      } finally {
        setIsLoadingSheet(false);
      }
    }

    fetchInitialMealMode();

    // 2. Realtime channel subscription listening to postgres_changes AND broadcast events
    const channel = supabase
      .channel(`trip_${slug}`, {
        config: { broadcast: { self: false } }
      })
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "team_trips",
          filter: `share_slug=eq.${slug}`,
        },
        (payload: any) => {
          if (payload.new && payload.new.active_meal_mode) {
            setManualMealMode(payload.new.active_meal_mode as "lunch" | "dinner" | "auto");
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "tournaments",
          filter: `slug=eq.${slug}`,
        },
        () => {
          fetchInitialMealMode();
        }
      )
      .on("broadcast", { event: "meal_mode_sync" }, ({ payload }: any) => {
        const nextMode = payload?.mealMode || payload?.mealType;
        if (nextMode === "lunch" || nextMode === "dinner") {
          setManualMealMode(nextMode);
          try {
            window.localStorage.setItem(storageMealKey, nextMode);
          } catch {
            // Ignore local storage errors
          }
        }
      })
      .on("broadcast", { event: "MEAL_MODE_CHANGED" }, ({ payload }: any) => {
        const nextMode = payload?.mealMode || payload?.mealType;
        if (nextMode === "lunch" || nextMode === "dinner") {
          setManualMealMode(nextMode);
          try {
            window.localStorage.setItem(storageMealKey, nextMode);
          } catch {
            // Ignore local storage errors
          }
        }
      })
      .on("broadcast", { event: "games_sync" }, ({ payload }: any) => {
        if (Array.isArray(payload?.games)) {
          setGames(payload.games);
        }
      })
      .on("broadcast", { event: "poll_options_sync" }, ({ payload }: any) => {
        if (Array.isArray(payload?.options)) {
          setOptions(payload.options);
        }
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          setSyncStatus("live");
        } else if (status === "TIMED_OUT" || status === "CHANNEL_ERROR" || status === "CLOSED") {
          setSyncStatus(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "degraded");
        }
      });

    realtimeChannelRef.current = channel;

    const handleOnline = () => {
      setIsOffline(false);
      setSyncStatus((prev) => (prev === "offline" ? "live" : prev));
    };
    const handleOffline = () => {
      setIsOffline(true);
      setSyncStatus("offline");
    };
    if (typeof window !== "undefined") {
      if (navigator.onLine === false) {
        setIsOffline(true);
        setSyncStatus("offline");
      } else {
        setIsOffline(false);
      }
      window.ononline = handleOnline;
      window.onoffline = handleOffline;
      window.addEventListener("online", handleOnline);
      window.addEventListener("offline", handleOffline);
    }

    // 3. Browser BroadcastChannel + storage listener for instant cross-tab sync
    let bc: BroadcastChannel | null = null;
    if (typeof window !== "undefined" && "BroadcastChannel" in window) {
      bc = new BroadcastChannel(`awayday_sync_${slug}`);
      bc.onmessage = (ev) => {
        if (
          (ev.data?.type === "MEAL_MODE_CHANGED" || ev.data?.type === "meal_mode_sync") &&
          (ev.data.mealMode === "lunch" || ev.data.mealMode === "dinner" || ev.data.mealType === "lunch" || ev.data.mealType === "dinner")
        ) {
          const nextMode = (ev.data.mealMode || ev.data.mealType) as "lunch" | "dinner";
          setManualMealMode(nextMode);
        }
        if (ev.data?.type === "games_sync" && Array.isArray(ev.data.games)) {
          setGames(ev.data.games);
        }
        if (ev.data?.type === "poll_options_sync" && Array.isArray(ev.data.options)) {
          setOptions(ev.data.options);
        }
      };
    }

    const handleStorage = (e: StorageEvent) => {
      if (e.key === storageMealKey && (e.newValue === "lunch" || e.newValue === "dinner" || e.newValue === "auto")) {
        setManualMealMode(e.newValue);
      }
      if (e.key === storageGamesKey && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) setGames(parsed);
        } catch {
          // Ignore malformed storage payload
        }
      }
      if (e.key === storagePollOptionsKey && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) setOptions(parsed);
        } catch {
          // Ignore malformed storage payload
        }
      }
      if (e.key === storageVotedOptionKey) {
        setUserVotedOptionId(e.newValue);
      }
      if (e.key === storageRsvpKey) {
        const parsedRsvp = e.newValue ? parseInt(e.newValue, 10) : 0;
        setUserRsvpSeats(!isNaN(parsedRsvp) && parsedRsvp > 0 ? parsedRsvp : 0);
      }
    };
    window.addEventListener("storage", handleStorage);

    const handleVisibilityRefresh = () => {
      if (document.visibilityState === "visible") {
        fetchInitialMealMode();
      }
    };
    const handleFocusRefresh = () => {
      fetchInitialMealMode();
    };
    document.addEventListener("visibilitychange", handleVisibilityRefresh);
    window.addEventListener("focus", handleFocusRefresh);

    // 4. Clean up subscriptions on component unmount
    return () => {
      realtimeChannelRef.current = null;
      supabase.removeChannel(channel);
      if (bc) bc.close();
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      document.removeEventListener("visibilitychange", handleVisibilityRefresh);
      window.removeEventListener("focus", handleFocusRefresh);
    };
  }, [slug]);

  const satGames = games.filter((g) => /sat/i.test(g.dayLabel || "") && !g.isPlaceholder);
  const primarySatGame = satGames[0] || games.find((g) => !g.isPlaceholder) || games[0];
  const lastSatGame = satGames[satGames.length - 1] || primarySatGame;
  const primarySatVenueLabel = primarySatGame?.venueName || tournament.primaryHub || "Primary Gym";
  const trimmedHotelName = (tournament.hotel?.name || "").trim();
  const hasRealHotel =
    trimmedHotelName.length >= 3 &&
    !/^(tbd|none|n\/a|no hotel|day trip|team\s*hotel)$/i.test(trimmedHotelName) &&
    !(
      !isDemoSlug &&
      !/brampton|oakville/i.test(tournament.city || "") &&
      /fairfield\s*inn/i.test(trimmedHotelName)
    );
  const dinnerAnchorHotelName =
    tournament.hotel?.name && !/^team\s*hotel/i.test(tournament.hotel.name) && hasRealHotel
      ? tournament.hotel.name
      : lastSatGame?.venueName || "Team Hotel";
  const dinnerAnchorAddress = hasRealHotel
    ? tournament.hotel.address
    : lastSatGame?.venueAddress || lastSatGame?.city || tournament.city || "";

  const corridorFuel = getCityFuelAndFoodRecommendations(
    tournament.city || primarySatGame?.city || "Host City",
    dinnerAnchorAddress,
    {
      venueName: primarySatVenueLabel,
      venueAddress: primarySatGame?.venueAddress || tournament.primaryHubAddress,
      venueCity: primarySatGame?.city || tournament.city,
      hotelName: dinnerAnchorHotelName,
    }
  );

  const [dynamicFuel, setDynamicFuel] = useState<{
    key: string;
    quickLunchSpots: typeof corridorFuel.quickLunchSpots;
    dinnerSpots: typeof corridorFuel.dinnerSpots;
    coffeeSpots: typeof corridorFuel.coffeeSpots;
  } | null>(null);
  const [isLoadingDynamicFuel, setIsLoadingDynamicFuel] = useState(false);

  const fuelLookupKey = `${(tournament.city || primarySatGame?.city || "").trim()}|${primarySatVenueLabel.trim()}|${(dinnerAnchorAddress || primarySatGame?.venueAddress || tournament.primaryHubAddress || "").trim()}`.toLowerCase();

  useEffect(() => {
    const resolvedCity = (tournament.city || primarySatGame?.city || "").trim();
    const resolvedVenue = primarySatVenueLabel.trim();
    if (!resolvedCity && !resolvedVenue) return;
    if (
      dynamicFuel &&
      (dynamicFuel.key === fuelLookupKey || (!dynamicFuel.key && dynamicFuel.quickLunchSpots.length > 0))
    ) {
      return;
    }

    const storageKey = `awayday_venue_fuel_v2_${fuelLookupKey}`;
    try {
      const cached = window.localStorage.getItem(storageKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (
          Array.isArray(parsed?.quickLunchSpots) &&
          parsed.quickLunchSpots.length > 0 &&
          Array.isArray(parsed?.dinnerSpots) &&
          parsed.dinnerSpots.length > 0
        ) {
          setDynamicFuel({
            key: fuelLookupKey,
            quickLunchSpots: parsed.quickLunchSpots,
            dinnerSpots: parsed.dinnerSpots,
            coffeeSpots: Array.isArray(parsed.coffeeSpots) ? parsed.coffeeSpots : [],
          });
          return;
        }
      }
    } catch {
      // ignore storage errors
    }

    let cancelled = false;
    setIsLoadingDynamicFuel(true);
    fetch("/api/venue-fuel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        slug,
        city: resolvedCity,
        venueName: resolvedVenue,
        venueAddress: primarySatGame?.venueAddress || tournament.primaryHubAddress || "",
        hotelName: dinnerAnchorHotelName,
        hotelAddress: dinnerAnchorAddress,
      }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || !data?.success) return;
        const payload = {
          key: fuelLookupKey,
          quickLunchSpots: Array.isArray(data.quickLunchSpots) ? data.quickLunchSpots : [],
          dinnerSpots: Array.isArray(data.dinnerSpots) ? data.dinnerSpots : [],
          coffeeSpots: Array.isArray(data.coffeeSpots) ? data.coffeeSpots : [],
        };
        setDynamicFuel(payload);
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(payload));
        } catch {
          // ignore quota errors
        }
      })
      .catch(() => {
        // non-fatal
      })
      .finally(() => {
        if (!cancelled) setIsLoadingDynamicFuel(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    slug,
    fuelLookupKey,
    dynamicFuel,
    tournament.city,
    primarySatGame?.city,
    primarySatGame?.venueAddress,
    primarySatVenueLabel,
    tournament.primaryHubAddress,
    dinnerAnchorHotelName,
    dinnerAnchorAddress,
  ]);

  const activeDynamic =
    dynamicFuel &&
    (dynamicFuel.key === fuelLookupKey || !dynamicFuel.key)
      ? dynamicFuel
      : null;
  const cityFuel = {
    corridorFoodSpots: corridorFuel.corridorFoodSpots,
    quickLunchSpots: activeDynamic?.quickLunchSpots || [],
    dinnerSpots: activeDynamic?.dinnerSpots || [],
    coffeeSpots: activeDynamic?.coffeeSpots || [],
  };
  const coffeeSpots = cityFuel.coffeeSpots;
  const quickLunchSpots = cityFuel.quickLunchSpots;
  const corridorFoodSpots = cityFuel.corridorFoodSpots;

  const mapDinnerSpotsToMealOptions = (
    spots: ReturnType<typeof getCityFuelAndFoodRecommendations>["dinnerSpots"]
  ): MealOption[] => {
    return spots.map((spot, idx) => ({
      id: `p${idx + 1}`,
      name: spot.name,
      type: spot.type,
      diningStyle: inferDiningStyle(spot, "sit-down"),
      totalSeats: spot.seats ?? 0,
      playerCount: spot.players ?? 0,
      parentCount: spot.adults ?? 0,
      votes: spot.votes ?? 0,
      phone: spot.phone || "",
      address: spot.address,
    }));
  };

  const [options, setOptions] = useState<MealOption[]>(() =>
    mapDinnerSpotsToMealOptions(cityFuel.dinnerSpots)
  );

  // Sync dinner poll options when dynamic venue fuel loads or venue changes
  useEffect(() => {
    const recommendedDinner = mapDinnerSpotsToMealOptions(cityFuel.dinnerSpots);
    if (recommendedDinner.length === 0) return;
    setOptions((prev) => {
      if (
        prev.length === 0 ||
        (!prev.some((o) => o.isCustom) && prev[0]?.name !== recommendedDinner[0]?.name)
      ) {
        return recommendedDinner;
      }
      return prev;
    });
  }, [activeDynamic]);

  const [vaultTournaments, setVaultTournaments] = useState<VaultTournament[]>([]);

  const refreshVaultTournaments = useCallback(
    async (forceCurrentArchived?: boolean) => {
      const bySlug = new Map<string, VaultTournament>();
      const deletedSlugs = getDeletedSlugsSet();
      let archivedMap: Record<string, boolean> = {};

      if (typeof window !== "undefined") {
        try {
          const rawArchived = window.localStorage.getItem("awayday_archived_slugs");
          if (rawArchived) {
            archivedMap = JSON.parse(rawArchived) || {};
          }
        } catch {
          // Ignore storage parse errors
        }
      }

      try {
        const res = await fetch("/api/tournaments", { cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          const list: VaultTournament[] = Array.isArray(data)
            ? data
            : Array.isArray(data?.tournaments)
              ? data.tournaments
              : [];
          for (const item of list) {
            if (!item?.slug) continue;
            if (deletedSlugs.has(item.slug) || (item.id && deletedSlugs.has(item.id))) {
              continue;
            }
            bySlug.set(item.slug, {
              id: item.id,
              slug: item.slug,
              name: item.name || "Tournament Weekend",
              city: item.city || "Brampton, ON",
              dates: item.dates || "Nov 21–22, 2026",
              is_archived: Boolean(item.is_archived || archivedMap[item.slug]),
              created_at: item.created_at || new Date().toISOString(),
            });
          }
        }
      } catch {
        // Ignore network errors and fall back to local cache + seeds
      }

      if (typeof window !== "undefined") {
        try {
          for (let i = 0; i < window.localStorage.length; i++) {
            const key = window.localStorage.key(i);
            if (!key || !key.startsWith("awayday_cache_")) continue;
            const cachedSlug = key.replace(/^awayday_cache_/, "").trim();
            if (!cachedSlug || deletedSlugs.has(cachedSlug)) continue;
            const rawVal = window.localStorage.getItem(key);
            if (!rawVal) continue;
            const parsed = JSON.parse(rawVal);
            const ct = parsed?.tournament;
            if (!ct) continue;
            const existing = bySlug.get(cachedSlug);
            bySlug.set(cachedSlug, {
              id: existing?.id,
              slug: cachedSlug,
              name: ct.name || existing?.name || "CYBL Session",
              city: ct.city || existing?.city || "Brampton, ON",
              dates: ct.dates || existing?.dates || "Nov 21–22, 2026",
              is_archived: Boolean(
                ct.is_archived ?? archivedMap[cachedSlug] ?? existing?.is_archived ?? false
              ),
              created_at:
                existing?.created_at ||
                (parsed?.updatedAt ? new Date(parsed.updatedAt).toISOString() : new Date().toISOString()),
            });
          }
        } catch {
          // Ignore storage scan errors
        }
      }

      if (typeof window !== "undefined") {
        try {
          const rawSavedSheets = window.localStorage.getItem("awayday_saved_sheets");
          if (rawSavedSheets) {
            const parsedSavedSheets = JSON.parse(rawSavedSheets);
            if (Array.isArray(parsedSavedSheets)) {
              for (const s of parsedSavedSheets) {
                const sSlug = (s?.slug || "").trim();
                if (!sSlug || sSlug === "test-team" || deletedSlugs.has(sSlug)) continue;
                const existing = bySlug.get(sSlug);
                bySlug.set(sSlug, {
                  id: existing?.id,
                  slug: sSlug,
                  name: s.tournamentName || existing?.name || s.teamName || "Tournament Run-Sheet",
                  city: s.location || existing?.city || "Host City",
                  dates: s.dates || existing?.dates || "",
                  is_archived: Boolean(archivedMap[sSlug] ?? existing?.is_archived ?? false),
                  created_at:
                    existing?.created_at ||
                    (s.lastVisitedMs
                      ? new Date(s.lastVisitedMs).toISOString()
                      : new Date().toISOString()),
                });
              }
            }
          }
        } catch {
          // Ignore saved sheets parse errors
        }
      }

      if (slug && !deletedSlugs.has(slug)) {
        const currentExisting = bySlug.get(slug);
        bySlug.set(slug, {
          id: currentExisting?.id,
          slug,
          name: tournament.name || currentExisting?.name || "CYBL Session",
          city: tournament.city || currentExisting?.city || "Brampton, ON",
          dates: tournament.dates || currentExisting?.dates || "Nov 21–22, 2026",
          is_archived:
            forceCurrentArchived !== undefined
              ? forceCurrentArchived
              : Boolean(
                  tournament.is_archived ??
                    archivedMap[slug] ??
                    currentExisting?.is_archived ??
                    false
                ),
          created_at: currentExisting?.created_at || new Date().toISOString(),
        });
      }

      const sorted = Array.from(bySlug.values())
        .filter((t) => !deletedSlugs.has(t.slug) && !(t.id && deletedSlugs.has(t.id)))
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      setVaultTournaments(sorted);
    },
    [slug, tournament.name, tournament.city, tournament.dates, tournament.is_archived]
  );

  useEffect(() => {
    refreshVaultTournaments();
  }, [refreshVaultTournaments, isManagerToolsOpen, isIngestModalOpen, savedSheets.length]);

  const handleArchiveTournament = async (
    targetSlug: string = slug,
    nextArchived: boolean = true
  ) => {
    try {
      await fetch(`/api/tournaments/${targetSlug}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_archived: nextArchived }),
      });
    } catch (e) {
      console.error("Archive failed", e);
    }

    if (targetSlug === slug) {
      setTournament((prev) => ({ ...prev, is_archived: nextArchived }));
    }

    try {
      const rawArchived = window.localStorage.getItem("awayday_archived_slugs");
      const archivedMap = rawArchived ? JSON.parse(rawArchived) : {};
      if (nextArchived) {
        archivedMap[targetSlug] = true;

        const matchedVault = vaultTournaments.find((v) => v.slug === targetSlug);
        const matchedSaved = savedSheets.find((s) => s.slug === targetSlug);
        const rawArchivedMeta = window.localStorage.getItem("awayday_archived_meta");
        const archivedMeta: Record<string, any> = rawArchivedMeta ? JSON.parse(rawArchivedMeta) || {} : {};
        archivedMeta[targetSlug] = {
          slug: targetSlug,
          name:
            matchedVault?.name ||
            matchedSaved?.tournamentName ||
            (targetSlug === slug ? tournament.name : "") ||
            "Tournament Run-Sheet",
          teamName:
            matchedSaved?.teamName ||
            (targetSlug === slug ? tournament.teamName : "") ||
            "My Team",
          city:
            matchedVault?.city ||
            matchedSaved?.location ||
            (targetSlug === slug ? tournament.city : "") ||
            "Host City",
          dates:
            matchedVault?.dates ||
            matchedSaved?.dates ||
            (targetSlug === slug ? tournament.dates : "") ||
            "",
        };
        window.localStorage.setItem("awayday_archived_meta", JSON.stringify(archivedMeta));

        const rawSaved = window.localStorage.getItem("awayday_saved_sheets");
        if (rawSaved) {
          const parsedSaved = JSON.parse(rawSaved);
          if (Array.isArray(parsedSaved)) {
            const nextSaved = parsedSaved.filter((s: any) => s && s.slug !== targetSlug);
            window.localStorage.setItem("awayday_saved_sheets", JSON.stringify(nextSaved));
            setSavedSheets(nextSaved);
          }
        }
      } else {
        delete archivedMap[targetSlug];
        const deletedSet = getDeletedSlugsSet();
        if (deletedSet.has(targetSlug)) {
          deletedSet.delete(targetSlug);
          window.localStorage.setItem("awayday_deleted_slugs", JSON.stringify(Array.from(deletedSet)));
        }
        const rawArchivedMeta = window.localStorage.getItem("awayday_archived_meta");
        if (rawArchivedMeta) {
          const metaMap = JSON.parse(rawArchivedMeta) || {};
          if (metaMap && typeof metaMap === "object" && targetSlug in metaMap) {
            delete metaMap[targetSlug];
            window.localStorage.setItem("awayday_archived_meta", JSON.stringify(metaMap));
          }
        }
      }
      window.localStorage.setItem("awayday_archived_slugs", JSON.stringify(archivedMap));

      const rawCache = window.localStorage.getItem(`awayday_cache_${targetSlug}`);
      if (rawCache) {
        const parsed = JSON.parse(rawCache);
        parsed.tournament = { ...(parsed.tournament || {}), is_archived: nextArchived };
        window.localStorage.setItem(`awayday_cache_${targetSlug}`, JSON.stringify(parsed));
      }
    } catch {
      // Ignore storage errors
    }

    setVaultTournaments((prev) =>
      prev.map((v) => (v.slug === targetSlug ? { ...v, is_archived: nextArchived } : v))
    );
    setSelectedVaultTournament(null);

    if (nextArchived && targetSlug === slug) {
      const nextActive = vaultTournaments.find(
        (v) => !v.is_archived && v.slug !== targetSlug
      );
      if (nextActive) {
        window.location.href = `/t/${nextActive.slug}?admin=true&openTools=true`;
        return;
      }
    }

    await refreshVaultTournaments(targetSlug === slug ? nextArchived : undefined);
  };

  const handleRemoveVaultTournamentFromDevice = (target: VaultTournament) => {
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `Archive "${target.name || target.slug}" from this device's active tray? You can restore it anytime from Restore Saved Run-Sheets.`
      )
    ) {
      return;
    }

    const targetSlug = target.slug;
    const deletedSet = getDeletedSlugsSet();
    deletedSet.add(targetSlug);
    if (target.id) {
      deletedSet.add(target.id);
    }

    let nextSavedList: SavedSquadSheet[] = savedSheets;
    try {
      window.localStorage.setItem("awayday_deleted_slugs", JSON.stringify(Array.from(deletedSet)));
      window.localStorage.removeItem(`awayday_cache_${targetSlug}`);

      const matchedSaved = savedSheets.find((s) => s.slug === targetSlug);
      const rawArchivedMeta = window.localStorage.getItem("awayday_archived_meta");
      const archivedMeta: Record<string, any> = rawArchivedMeta ? JSON.parse(rawArchivedMeta) || {} : {};
      archivedMeta[targetSlug] = {
        slug: targetSlug,
        name: target.name || matchedSaved?.tournamentName || "Tournament Run-Sheet",
        teamName: matchedSaved?.teamName || "My Team",
        city: target.city || matchedSaved?.location || "Host City",
        dates: target.dates || matchedSaved?.dates || "",
      };
      window.localStorage.setItem("awayday_archived_meta", JSON.stringify(archivedMeta));

      const rawSaved = window.localStorage.getItem("awayday_saved_sheets");
      if (rawSaved) {
        const parsedSaved = JSON.parse(rawSaved);
        if (Array.isArray(parsedSaved)) {
          nextSavedList = parsedSaved.filter((s: any) => s && s.slug !== targetSlug);
          window.localStorage.setItem("awayday_saved_sheets", JSON.stringify(nextSavedList));
          setSavedSheets(nextSavedList);
        }
      }
    } catch {
      // Ignore storage errors
    }

    const remainingVault = vaultTournaments.filter(
      (t) => t.slug !== targetSlug && !(target.id && t.id === target.id)
    );
    setVaultTournaments(remainingVault);
    setSelectedVaultTournament(null);

    if (targetSlug === slug) {
      const nextActive =
        remainingVault.find((t) => !t.is_archived && t.slug !== targetSlug && !deletedSet.has(t.slug)) ||
        nextSavedList.find((s) => s.slug !== targetSlug && !deletedSet.has(s.slug));
      if (nextActive) {
        window.location.href = `/t/${encodeURIComponent(nextActive.slug)}?admin=true&openTools=true`;
      } else {
        window.location.href = "/claim?ref=ottawa-elite";
      }
    }
  };

  const handleCopyWorkspaceSyncLink = async () => {
    if (typeof window === "undefined") return;
    const slugs = Array.from(
      new Set(
        [slug, ...unifiedActiveTournaments.map((t) => t.slug)].filter(
          (s) => s && s !== "test-team"
        )
      )
    );
    const syncUrl = `${window.location.origin}/t/${encodeURIComponent(slug)}?admin=true&sync_slugs=${encodeURIComponent(slugs.join(","))}`;
    try {
      await navigator.clipboard.writeText(syncUrl);
      setSyncLinkCopied(true);
      window.setTimeout(() => setSyncLinkCopied(false), 2500);
    } catch {
      // Ignore clipboard errors
    }
  };

  const handleDeleteVaultTournament = async (
    target: VaultTournament,
    skipConfirm: boolean = false
  ) => {
    const targetSlug = target.slug;
    if (
      !skipConfirm &&
      !window.confirm(`Permanently delete "${target.name || targetSlug}"? This cannot be undone.`)
    ) {
      return;
    }
    setPendingDeleteSlug(null);

    const deletedSet = getDeletedSlugsSet();
    deletedSet.add(targetSlug);
    if (target.id) {
      deletedSet.add(target.id);
    }

    try {
      window.localStorage.setItem("awayday_deleted_slugs", JSON.stringify(Array.from(deletedSet)));
      window.localStorage.removeItem(`awayday_cache_${targetSlug}`);
      window.localStorage.removeItem(`awayday_poll_options_v2_${targetSlug}`);
      window.localStorage.removeItem(`awayday_games_sprint1_${targetSlug}`);
      window.localStorage.removeItem(`awayday_games_nph1_${targetSlug}`);
      window.localStorage.removeItem(`awayday_games_${targetSlug}`);
      window.localStorage.removeItem(`awayday_voted_opt_${targetSlug}`);
      window.localStorage.removeItem(`awayday_rsvp_${targetSlug}`);
      window.localStorage.removeItem(`awayday_meal_mode_${targetSlug}`);
      window.localStorage.removeItem(`awayday_manager_${targetSlug}`);
      window.localStorage.removeItem(`awayday_is_admin_${targetSlug}`);
      window.localStorage.removeItem(`awayday_read_notifications_${targetSlug}`);
      const rawArchived = window.localStorage.getItem("awayday_archived_slugs");
      if (rawArchived) {
        const archivedMap = JSON.parse(rawArchived) || {};
        if (archivedMap && typeof archivedMap === "object" && targetSlug in archivedMap) {
          delete archivedMap[targetSlug];
          window.localStorage.setItem("awayday_archived_slugs", JSON.stringify(archivedMap));
        }
      }
      const rawArchivedMeta = window.localStorage.getItem("awayday_archived_meta");
      if (rawArchivedMeta) {
        const metaMap = JSON.parse(rawArchivedMeta) || {};
        if (metaMap && typeof metaMap === "object" && targetSlug in metaMap) {
          delete metaMap[targetSlug];
          window.localStorage.setItem("awayday_archived_meta", JSON.stringify(metaMap));
        }
      }
      const rawSaved = window.localStorage.getItem("awayday_saved_sheets");
      if (rawSaved) {
        const parsedSaved = JSON.parse(rawSaved);
        if (Array.isArray(parsedSaved)) {
          const nextSaved = parsedSaved.filter((s: any) => s && s.slug !== targetSlug);
          window.localStorage.setItem("awayday_saved_sheets", JSON.stringify(nextSaved));
          setSavedSheets(nextSaved);
        }
      }
    } catch {
      // Ignore storage errors
    }

    setRecentCloudSheets((prev) => prev.filter((r) => r.slug !== targetSlug));

    try {
      await fetch(`/api/tournaments/${encodeURIComponent(targetSlug)}`, { method: "DELETE" });
      if (target.id && target.id !== targetSlug) {
        await fetch(`/api/tournaments/${encodeURIComponent(target.id)}`, { method: "DELETE" });
      }
    } catch (e) {
      console.error("Delete failed", e);
    }

    const remainingTournaments = vaultTournaments.filter(
      (t) => t.slug !== targetSlug && !deletedSet.has(t.slug) && !(t.id && deletedSet.has(t.id))
    );
    setVaultTournaments(remainingTournaments);

    if (targetSlug === slug) {
      const nextActive = remainingTournaments.find((t) => !t.is_archived) || remainingTournaments[0];
      if (nextActive) {
        window.location.href = `/t/${nextActive.slug}/manage?openTools=true`;
      } else {
        window.location.href = "/";
      }
      return;
    }

    setSelectedVaultTournament(null);
    await refreshVaultTournaments();
  };

  const deletedSlugsOnRender = getDeletedSlugsSet();
  const seenVaultSlugs = new Set<string>();
  const seenVaultTitleDates = new Set<string>();
  const sortedVaultForDedupe = [...vaultTournaments].sort((a, b) => {
    if (a.slug === slug && b.slug !== slug) return -1;
    if (b.slug === slug && a.slug !== slug) return 1;
    return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
  });
  const visibleVaultTournaments = sortedVaultForDedupe.filter((t) => {
    if (!t?.slug || deletedSlugsOnRender.has(t.slug) || (t.id && deletedSlugsOnRender.has(t.id))) {
      return false;
    }
    if (seenVaultSlugs.has(t.slug)) return false;
    seenVaultSlugs.add(t.slug);
    const titleKey = `${(t.name || "").trim().toLowerCase()}||${(t.dates || "").trim().toLowerCase()}`;
    if ((t.name || "").trim() && (t.dates || "").trim()) {
      if (seenVaultTitleDates.has(titleKey)) return false;
      seenVaultTitleDates.add(titleKey);
    }
    return true;
  });
  const activeVaultTournaments = visibleVaultTournaments.filter((t) => !t.is_archived);
  const archivedVaultTournaments = visibleVaultTournaments.filter((t) => t.is_archived);

  const isTripEndedOver7DaysAgo = (endDate?: string | null, datesLabel?: string): boolean => {
    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    if (endDate) {
      const parsed = Date.parse(`${endDate}T23:59:59`);
      if (!Number.isNaN(parsed)) {
        return now - parsed > SEVEN_DAYS_MS;
      }
    }
    if (datesLabel) {
      const yearMatch = datesLabel.match(/\b(20\d{2})\b/);
      const fallbackYear = yearMatch ? parseInt(yearMatch[1], 10) : new Date().getFullYear();
      const monthMatches = Array.from(
        datesLabel.matchAll(
          /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:\s*[-–]\s*(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+)?(\d{1,2}))?/gi
        )
      );
      const lastMatch = monthMatches[monthMatches.length - 1];
      if (lastMatch) {
        const monthMap: Record<string, number> = {
          jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
          jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
        };
        const monthIdx = monthMap[lastMatch[1].slice(0, 3).toLowerCase()];
        const endDay = parseInt(lastMatch[3] || lastMatch[2], 10);
        if (monthIdx !== undefined && !Number.isNaN(endDay)) {
          const endMs = new Date(fallbackYear, monthIdx, endDay, 23, 59, 59, 999).getTime();
          return now - endMs > SEVEN_DAYS_MS;
        }
      }
    }
    return false;
  };

  // Single unified active squad/tournament array shared by top MY TEAMS bar and Manager Tools ACTIVE TOURNAMENTS
  const unifiedActiveTournaments = (() => {
    const savedBySlug = new Map(savedSheets.map((s) => [s.slug, s]));
    const visitedBySlug = new Map(visitedTournaments.map((v) => [v.slug, v]));
    const archivedSlugsSet = new Set<string>();
    if (typeof window !== "undefined") {
      try {
        const rawArch = window.localStorage.getItem("awayday_archived_slugs");
        const parsedArch = rawArch ? JSON.parse(rawArch) : null;
        if (parsedArch && typeof parsedArch === "object") {
          for (const [k, v] of Object.entries(parsedArch)) {
            if (v) archivedSlugsSet.add(k);
          }
        }
      } catch {
        // Ignore storage errors
      }
    }

    const candidates: Array<
      VaultTournament & { teamName: string; endDate?: string | null }
    > = [];
    for (const v of activeVaultTournaments) {
      if (!v?.slug || v.slug === "test-team" || deletedSlugsOnRender.has(v.slug) || archivedSlugsSet.has(v.slug)) {
        continue;
      }
      // In read-only parent view, only show sheets the parent actually visited/saved (never inject unvisited cloud/demo sheets)
      if (!isAdmin && !savedBySlug.has(v.slug) && !visitedBySlug.has(v.slug) && v.slug !== slug) {
        continue;
      }
      const saved = savedBySlug.get(v.slug);
      const visited = visitedBySlug.get(v.slug);
      candidates.push({
        ...v,
        teamName:
          (v.slug === slug ? tournament.teamName : undefined) ||
          visited?.teamName ||
          saved?.teamName ||
          v.name,
        city: visited?.city || v.city || saved?.location || "Host City",
        endDate: visited?.endDate || null,
      });
    }
    for (const v of visitedTournaments) {
      if (!v?.slug || v.slug === "test-team" || deletedSlugsOnRender.has(v.slug) || archivedSlugsSet.has(v.slug)) {
        continue;
      }
      if (candidates.some((c) => c.slug === v.slug)) continue;
      candidates.push({
        slug: v.slug,
        name: v.tournamentName || v.teamName || "Tournament Run-Sheet",
        teamName: v.teamName || v.tournamentName || "My Team",
        city: v.city || "Host City",
        dates: v.dates || "",
        endDate: v.endDate,
        is_archived: false,
        created_at: v.updatedAt
          ? new Date(v.updatedAt).toISOString()
          : new Date().toISOString(),
      });
    }
    for (const s of savedSheets) {
      if (!s?.slug || s.slug === "test-team" || deletedSlugsOnRender.has(s.slug) || archivedSlugsSet.has(s.slug)) {
        continue;
      }
      if (candidates.some((c) => c.slug === s.slug)) continue;
      candidates.push({
        slug: s.slug,
        name: s.tournamentName || s.teamName || "Tournament Run-Sheet",
        teamName: s.teamName || s.tournamentName || "My Team",
        city: s.location || "Host City",
        dates: s.dates || "",
        is_archived: false,
        created_at: s.lastVisitedMs
          ? new Date(s.lastVisitedMs).toISOString()
          : new Date().toISOString(),
      });
    }

    candidates.sort((a, b) => {
      if (a.slug === slug && b.slug !== slug) return -1;
      if (b.slug === slug && a.slug !== slug) return 1;
      return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
    });

    const seenSlugs = new Set<string>();
    return candidates.filter((item) => {
      if (seenSlugs.has(item.slug)) return false;
      seenSlugs.add(item.slug);
      // Exclude trips whose endDate is more than 7 days in the past (always keep currently viewed sheet)
      if (item.slug !== slug && isTripEndedOver7DaysAgo(item.endDate, item.dates)) {
        return false;
      }
      return true;
    });
  })();

  // Persist current tournament payload under awayday_cache_${slug} for offline gym dead-zones
  useEffect(() => {
    if (!slug || !hasLoadedCacheRef.current || getDeletedSlugsSet().has(slug)) return;
    try {
      const payload = {
        tournament,
        games,
        alerts,
        options,
        manualMealMode,
        updatedAt: Date.now(),
      };
      const serializedPayload = JSON.stringify(payload);
      window.localStorage.setItem(`awayday_cache_${slug}`, serializedPayload);
      window.localStorage.setItem(`awayday_offline_snapshot_${slug}`, serializedPayload);
    } catch {
      // Ignore storage quota / access errors
    }
  }, [slug, tournament, games, alerts, options, manualMealMode]);

  const formatTime = (totalMinutes: number) => {
    const normalized = ((totalMinutes % 1440) + 1440) % 1440;
    const hours24 = Math.floor(normalized / 60);
    const mins = normalized % 60;
    const ampm = hours24 >= 12 ? "PM" : "AM";
    const hours12 = hours24 % 12 || 12;
    return `${hours12}:${mins < 10 ? "0" : ""}${mins} ${ampm}`;
  };

  const getMapsUrl = (address: string) => {
    const destinationQuery = encodeURIComponent(address);
    return `https://www.google.com/maps/dir/?api=1&destination=${destinationQuery}&travelmode=driving&avoid=tolls`;
  };

  const persistGamesToSupabase = async (
    updatedGames: Game[]
  ): Promise<{ ok: boolean; error?: string }> => {
    lastLocalGamesMutationAtRef.current = Date.now();
    try {
      const cacheKey = `awayday_cache_${slug}`;
      const snapshotKey = `awayday_offline_snapshot_${slug}`;
      const rawCache =
        window.localStorage.getItem(snapshotKey) || window.localStorage.getItem(cacheKey);
      const parsedCache = rawCache ? JSON.parse(rawCache) : {};
      const nextSerialized = JSON.stringify({
        ...(parsedCache && typeof parsedCache === "object" ? parsedCache : {}),
        tournament,
        games: updatedGames,
        updatedAt: Date.now(),
      });
      window.localStorage.setItem(cacheKey, nextSerialized);
      window.localStorage.setItem(snapshotKey, nextSerialized);
    } catch {
      // Ignore local cache write errors
    }

    await broadcastGamesSync(updatedGames);
    if (isDemoSlug) return { ok: true };
    try {
      const res = await fetch(`/api/tournaments/${encodeURIComponent(slug)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tournament,
          games: updatedGames,
          schedule_pending: Boolean(tournament.schedulePending),
          is_archived: Boolean(tournament.is_archived),
        }),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        let errMessage = `Save failed (${res.status})`;
        try {
          const parsedErr = JSON.parse(errText);
          if (parsedErr?.error) errMessage = `${res.status}: ${parsedErr.error}`;
        } catch {
          if (errText) errMessage = `${res.status}: ${errText}`;
        }
        console.error(`PATCH /api/tournaments/${slug} failed:`, errMessage);
        return { ok: false, error: errMessage };
      }
      return { ok: true };
    } catch (err: any) {
      const msg = err?.message || "Network error saving to server";
      console.error("PATCH /api/tournaments/[slug] games sync error:", err);
      return { ok: false, error: msg };
    }
  };

  const handleManualCloudSync = async () => {
    if (isDemoSlug) return;
    setCloudSyncStatus("syncing");
    try {
      const res = await fetch(`/api/tournaments/${encodeURIComponent(slug)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tournament,
          games,
          schedule_pending: Boolean(tournament.schedulePending),
          is_archived: Boolean(tournament.is_archived),
        }),
      });
      if (res.ok) {
        setCloudSyncStatus("synced");
        await refreshVaultTournaments();
        window.setTimeout(() => setCloudSyncStatus("idle"), 2500);
      } else {
        setCloudSyncStatus("error");
        window.setTimeout(() => setCloudSyncStatus("idle"), 3000);
      }
    } catch {
      setCloudSyncStatus("error");
      window.setTimeout(() => setCloudSyncStatus("idle"), 3000);
    }
  };

  const [shiftUndoToast, setShiftUndoToast] = useState<{
    gameId: string;
    gameLabel: string;
    deltaLabel: string;
    prevTipOffMinutes: number;
  } | null>(null);
  const shiftToastTimerRef = useRef<number | null>(null);

  const shiftGameTime = (gameId: string, deltaMinutes: number) => {
    setGames((prev) => {
      const targetIdx = prev.findIndex((g) => g.id === gameId);
      const targetGame = targetIdx >= 0 ? prev[targetIdx] : null;
      if (targetGame) {
        const gameLabel = `Game ${targetGame.gameNumber || targetIdx + 1}`;
        const deltaLabel = deltaMinutes > 0 ? `+${deltaMinutes}m` : `${deltaMinutes}m`;
        const prevTipOffMinutes = targetGame.tipOffMinutes;
        setShiftUndoToast({
          gameId,
          gameLabel,
          deltaLabel,
          prevTipOffMinutes,
        });
        if (typeof window !== "undefined") {
          if (shiftToastTimerRef.current) {
            window.clearTimeout(shiftToastTimerRef.current);
          }
          shiftToastTimerRef.current = window.setTimeout(() => {
            setShiftUndoToast(null);
          }, 6000);
        }
      }
      const updated = prev.map((g) => {
        if (g.id !== gameId) return g;
        return { ...g, tipOffMinutes: g.tipOffMinutes + deltaMinutes };
      });
      void persistGamesToSupabase(updated);
      return updated;
    });
  };

  const handleUndoQuickShift = () => {
    if (!shiftUndoToast) return;
    const { gameId, prevTipOffMinutes } = shiftUndoToast;
    setGames((prev) => {
      const updated = prev.map((g) =>
        g.id === gameId ? { ...g, tipOffMinutes: prevTipOffMinutes } : g
      );
      void persistGamesToSupabase(updated);
      return updated;
    });
    setShiftUndoToast(null);
  };

  const minutesToTimeInput = (totalMinutes: number) => {
    const normalized = (totalMinutes + 1440) % 1440;
    const hours24 = Math.floor(normalized / 60);
    const mins = normalized % 60;
    return `${hours24 < 10 ? "0" : ""}${hours24}:${mins < 10 ? "0" : ""}${mins}`;
  };

  const timeInputToMinutes = (timeStr: string) => {
    const [hStr, mStr] = timeStr.split(":");
    const h = parseInt(hStr || "0", 10);
    const m = parseInt(mStr || "0", 10);
    if (isNaN(h) || isNaN(m)) return 600;
    return h * 60 + m;
  };

  const getArrivalCallMinutes = (tipOffTime: number, bufferMinutes = 30) => {
    const arrivalCallTime = tipOffTime - (bufferMinutes || 30);
    return arrivalCallTime;
  };

  const broadcastGamesSync = async (updatedGames: Game[]) => {
    try {
      const serialized = JSON.stringify(updatedGames);
      window.localStorage.setItem(`awayday_games_nph1_${slug}`, serialized);
      window.localStorage.setItem(`awayday_games_sprint1_${slug}`, serialized);
      if (typeof window !== "undefined" && "BroadcastChannel" in window) {
        const bc = new BroadcastChannel(`awayday_sync_${slug}`);
        bc.postMessage({ type: "games_sync", games: updatedGames });
        bc.close();
      }
      const ch = realtimeChannelRef.current || supabase.channel(`trip_${slug}`);
      await ch.send({
        type: "broadcast",
        event: "games_sync",
        payload: { games: updatedGames }
      });
    } catch (err) {
      console.error("Failed to broadcast games update:", err);
    }
  };

  const broadcastPollOptionsSync = async (updatedOptions: MealOption[], nextVotedId?: string | null) => {
    try {
      window.localStorage.setItem(`awayday_poll_options_v2_${slug}`, JSON.stringify(updatedOptions));
      if (nextVotedId !== undefined) {
        if (nextVotedId) {
          window.localStorage.setItem(`awayday_voted_opt_${slug}`, nextVotedId);
        } else {
          window.localStorage.removeItem(`awayday_voted_opt_${slug}`);
        }
      }
      if (typeof window !== "undefined" && "BroadcastChannel" in window) {
        const bc = new BroadcastChannel(`awayday_sync_${slug}`);
        bc.postMessage({ type: "poll_options_sync", options: updatedOptions });
        bc.close();
      }
      const ch = realtimeChannelRef.current || supabase.channel(`trip_${slug}`);
      await ch.send({
        type: "broadcast",
        event: "poll_options_sync",
        payload: { options: updatedOptions }
      });
    } catch (err) {
      console.error("Failed to broadcast poll options update:", err);
    }
  };

  const parseGameCalendarDate = (
    dayLabel: string | undefined,
    fallbackYear: number
  ): { year: number; monthIndex: number; day: number } | null => {
    const raw = (dayLabel || "").trim();
    if (!raw) return null;

    const isoMatch = raw.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (isoMatch) {
      return {
        year: parseInt(isoMatch[1], 10),
        monthIndex: parseInt(isoMatch[2], 10) - 1,
        day: parseInt(isoMatch[3], 10),
      };
    }

    const monthMap: Record<string, number> = {
      jan: 0, january: 0,
      feb: 1, february: 1,
      mar: 2, march: 2,
      apr: 3, april: 3,
      may: 4,
      jun: 5, june: 5,
      jul: 6, july: 6,
      aug: 7, august: 7,
      sep: 8, sept: 8, september: 8,
      oct: 9, october: 9,
      nov: 10, november: 10,
      dec: 11, december: 11,
    };

    const mMatch = raw.match(/\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:,?\s+(\d{4}))?/i);
    if (!mMatch) return null;

    const monthIndex = monthMap[mMatch[1].toLowerCase()];
    const day = parseInt(mMatch[2], 10);
    const yearMatch = mMatch[3] || (tournament.dates || "").match(/\b(20\d{2})\b/)?.[1];
    const year = yearMatch ? parseInt(yearMatch, 10) : fallbackYear;

    if (monthIndex === undefined || isNaN(day)) return null;
    return { year, monthIndex, day };
  };

  const isGameElapsedByClock = (game: Game, currentMs: number) => {
    if (game.status === "Final" || Boolean((game as any).isFinished)) return true;

    const nowDate = new Date(currentMs);
    const parsed = parseGameCalendarDate(game.dayLabel, nowDate.getFullYear());
    if (!parsed) return false;

    const tipHours = Math.floor(game.tipOffMinutes / 60);
    const tipMins = game.tipOffMinutes % 60;
    const gameStartMs = new Date(
      parsed.year,
      parsed.monthIndex,
      parsed.day,
      tipHours,
      tipMins,
      0,
      0
    ).getTime();
    const gameEndMs = gameStartMs + 75 * 60 * 1000;
    return currentMs >= gameEndMs;
  };

  // Auto-upsert current valid run-sheet into "awayday_saved_sheets" AND "awayday_visited_tournaments_v1"
  useEffect(() => {
    if (!slug || slug === "test-team" || isLoadingSheet || sheetNotFound || !tournament.name) {
      return;
    }
    const nextUnfinished = games.find((g) => !g.isPlaceholder && !isGameElapsedByClock(g, nowMs));
    let nextGameTipOffMs: number | null = null;
    if (nextUnfinished) {
      const parsedDate = parseGameCalendarDate(nextUnfinished.dayLabel, new Date(nowMs).getFullYear());
      if (parsedDate) {
        nextGameTipOffMs = new Date(
          parsedDate.year,
          parsedDate.monthIndex,
          parsedDate.day,
          Math.floor(nextUnfinished.tipOffMinutes / 60),
          nextUnfinished.tipOffMinutes % 60,
          0,
          0
        ).getTime();
      }
    }

    // Derive ISO startDate / endDate from games or tournament.dates
    const refYear = new Date(nowMs).getFullYear();
    const gameIsoDates = games
      .map((g) => parseGameCalendarDate(g.dayLabel, refYear))
      .filter((d): d is { year: number; monthIndex: number; day: number } => Boolean(d))
      .map(
        (d) =>
          `${d.year}-${String(d.monthIndex + 1).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`
      )
      .sort();
    const derivedStartDate = gameIsoDates[0] || null;
    const derivedEndDate = gameIsoDates[gameIsoDates.length - 1] || derivedStartDate || null;

    const entry: SavedSquadSheet = {
      slug,
      teamName: (tournament.teamName || "My Team").trim(),
      tournamentName: tournament.name.trim(),
      location: (tournament.city || tournament.location || "").trim(),
      dates: (tournament.dates || "").trim(),
      nextGameTipOffMs,
      lastVisitedMs: Date.now(),
    };

    const visitedEntry: VisitedTournamentRecord = {
      slug,
      teamName: entry.teamName,
      tournamentName: entry.tournamentName,
      city: entry.location || "Host City",
      dates: entry.dates,
      startDate: derivedStartDate,
      endDate: derivedEndDate,
      updatedAt: Date.now(),
    };

    try {
      const raw = localStorage.getItem("awayday_saved_sheets");
      const existing: SavedSquadSheet[] = raw ? JSON.parse(raw) : [];
      const combined = [
        entry,
        ...(Array.isArray(existing)
          ? existing.filter((s) => s && s.slug && s.slug !== "test-team" && s.slug !== slug)
          : []),
      ];
      const seenSlugs = new Set<string>();
      const nextList = combined.filter((s) => {
        if (seenSlugs.has(s.slug)) return false;
        seenSlugs.add(s.slug);
        return true;
      });
      localStorage.setItem("awayday_saved_sheets", JSON.stringify(nextList));
      setSavedSheets(nextList);

      const rawVisited = localStorage.getItem("awayday_visited_tournaments_v1");
      const existingVisited: VisitedTournamentRecord[] = rawVisited ? JSON.parse(rawVisited) : [];
      const nextVisited = [
        visitedEntry,
        ...(Array.isArray(existingVisited)
          ? existingVisited.filter(
              (v) => v && typeof v.slug === "string" && v.slug !== "test-team" && v.slug !== slug
            )
          : []),
      ];
      localStorage.setItem("awayday_visited_tournaments_v1", JSON.stringify(nextVisited));
      setVisitedTournaments(nextVisited);
    } catch {
      // Ignore storage access errors
    }
  }, [slug, isLoadingSheet, sheetNotFound, tournament.name, tournament.teamName, tournament.city, tournament.location, tournament.dates, games, nowMs]);

  const handleAddSquadLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = addSquadInput.trim();
    if (!raw) return;
    setAddSquadError(null);

    let extractedSlug = "";
    const urlMatch = raw.match(/\/t\/([^/?#\s]+)/i);
    if (urlMatch?.[1]) {
      extractedSlug = decodeURIComponent(urlMatch[1]).replace(/[\])}[{(]/g, "").trim();
    } else if (/^[a-z0-9-]+$/i.test(raw)) {
      extractedSlug = raw;
    }

    if (!extractedSlug || extractedSlug === "test-team") {
      setAddSquadError("Paste a valid AwayDay /t/... team link.");
      return;
    }

    setIsAddingSquad(true);
    try {
      const res = await fetch(`/api/tournaments/${encodeURIComponent(extractedSlug)}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        setAddSquadError("Could not find a run-sheet for that link.");
        setIsAddingSquad(false);
        return;
      }
      const data = await res.json().catch(() => null);
      const t = data?.tournament || {};
      const tr = data?.trip || {};
      const newEntry: SavedSquadSheet = {
        slug: extractedSlug,
        teamName: (tr.team_name || t.team_name || extractedSlug).trim(),
        tournamentName: (t.name || "Tournament Run-Sheet").trim(),
        location: (t.city || tr.hotel_address || t.hotel_address || "").trim(),
        dates: (t.dates || "").trim(),
        nextGameTipOffMs: null,
        lastVisitedMs: Date.now(),
      };
      const rawExisting = localStorage.getItem("awayday_saved_sheets");
      const existing: SavedSquadSheet[] = rawExisting ? JSON.parse(rawExisting) : [];
      const filtered = Array.isArray(existing)
        ? existing.filter((s) => s && s.slug && s.slug !== "test-team" && s.slug !== extractedSlug)
        : [];
      const nextList = [newEntry, ...filtered];
      localStorage.setItem("awayday_saved_sheets", JSON.stringify(nextList));
      setSavedSheets(nextList);
      setAddSquadInput("");
      setShowSquadModal(false);
      router.push(`/t/${encodeURIComponent(extractedSlug)}`);
    } catch {
      setAddSquadError("Network error checking that team link.");
    } finally {
      setIsAddingSquad(false);
    }
  };

  const handleRemoveSavedSquad = (targetSlug: string) => {
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        "Remove this tournament from this device's list? The shared link itself will remain active."
      )
    ) {
      return;
    }
    try {
      const targetSquad = savedSheets.find((s) => s.slug === targetSlug);
      if (targetSquad) {
        const rawArchivedMeta = window.localStorage.getItem("awayday_archived_meta");
        const archivedMeta: Record<string, any> = rawArchivedMeta ? JSON.parse(rawArchivedMeta) || {} : {};
        archivedMeta[targetSlug] = {
          slug: targetSlug,
          name: targetSquad.tournamentName || "Tournament Run-Sheet",
          teamName: targetSquad.teamName || "My Team",
          city: targetSquad.location || "Host City",
          dates: targetSquad.dates || "",
        };
        window.localStorage.setItem("awayday_archived_meta", JSON.stringify(archivedMeta));
      }
      const deletedSet = getDeletedSlugsSet();
      deletedSet.add(targetSlug);
      window.localStorage.setItem("awayday_deleted_slugs", JSON.stringify(Array.from(deletedSet)));

      const nextList = savedSheets.filter((s) => s.slug !== targetSlug);
      localStorage.setItem("awayday_saved_sheets", JSON.stringify(nextList));
      setSavedSheets(nextList);
    } catch {
      // Ignore storage access errors
    }
  };

  useEffect(() => {
    if (!isAdmin || !isManagerToolsOpen) return;
    let cancelled = false;
    fetch("/api/tournaments?list=recent", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && Array.isArray(data?.tournaments)) {
          setRecentCloudSheets(data.tournaments);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAdmin, isManagerToolsOpen]);

  const handleRestoreCloudSheet = (item: {
    slug: string;
    name: string;
    teamName: string;
    city: string;
    dates: string;
  }) => {
    try {
      const deletedSet = getDeletedSlugsSet();
      deletedSet.delete(item.slug);
      localStorage.setItem("awayday_deleted_slugs", JSON.stringify(Array.from(deletedSet)));
      localStorage.setItem(`awayday_is_admin_${item.slug}`, "true");
      const rawAdminSlugs = localStorage.getItem("awayday_admin_slugs");
      const parsedAdminSlugs = rawAdminSlugs ? JSON.parse(rawAdminSlugs) : [];
      const nextAdminSlugs = Array.isArray(parsedAdminSlugs)
        ? Array.from(new Set([...parsedAdminSlugs, item.slug]))
        : [item.slug];
      localStorage.setItem("awayday_admin_slugs", JSON.stringify(nextAdminSlugs));

      const rawExisting = localStorage.getItem("awayday_saved_sheets");
      const existing: SavedSquadSheet[] = rawExisting ? JSON.parse(rawExisting) : [];
      const filtered = Array.isArray(existing)
        ? existing.filter((s) => s && s.slug !== item.slug && s.slug !== "test-team")
        : [];
      const restoredEntry: SavedSquadSheet = {
        slug: item.slug,
        teamName: item.teamName || "My Team",
        tournamentName: item.name || "Tournament Run-Sheet",
        location: item.city || "Host City",
        dates: item.dates || "",
        nextGameTipOffMs: null,
        lastVisitedMs: Date.now(),
      };
      const nextList = [restoredEntry, ...filtered];
      localStorage.setItem("awayday_saved_sheets", JSON.stringify(nextList));
      setSavedSheets(nextList);

      const rawArchived = localStorage.getItem("awayday_archived_slugs");
      if (rawArchived) {
        const archivedMap = JSON.parse(rawArchived) || {};
        if (archivedMap && typeof archivedMap === "object" && item.slug in archivedMap) {
          delete archivedMap[item.slug];
          localStorage.setItem("awayday_archived_slugs", JSON.stringify(archivedMap));
        }
      }
      const rawArchivedMeta = localStorage.getItem("awayday_archived_meta");
      if (rawArchivedMeta) {
        const metaMap = JSON.parse(rawArchivedMeta) || {};
        if (metaMap && typeof metaMap === "object" && item.slug in metaMap) {
          delete metaMap[item.slug];
          localStorage.setItem("awayday_archived_meta", JSON.stringify(metaMap));
        }
      }
    } catch {
      // Ignore storage access errors
    }
    router.push(`/t/${encodeURIComponent(item.slug)}?admin=true`);
  };

  const handlePermanentDeleteCloudSheet = async (item: { slug: string; name: string }) => {
    if (
      typeof window !== "undefined" &&
      !window.confirm("Permanently delete this run-sheet from the cloud? This cannot be undone.")
    ) {
      return;
    }

    try {
      await fetch(`/api/tournaments/${encodeURIComponent(item.slug)}`, {
        method: "DELETE",
      });
    } catch (e) {
      console.error("Permanent cloud delete failed", e);
    }

    setRecentCloudSheets((prev) => prev.filter((r) => r.slug !== item.slug));
    setVaultTournaments((prev) => prev.filter((v) => v.slug !== item.slug));
    try {
      const deletedSet = getDeletedSlugsSet();
      deletedSet.add(item.slug);
      window.localStorage.setItem("awayday_deleted_slugs", JSON.stringify(Array.from(deletedSet)));
      window.localStorage.removeItem(`awayday_cache_${item.slug}`);
      const rawArchivedMeta = window.localStorage.getItem("awayday_archived_meta");
      if (rawArchivedMeta) {
        const metaMap = JSON.parse(rawArchivedMeta) || {};
        if (metaMap && typeof metaMap === "object" && item.slug in metaMap) {
          delete metaMap[item.slug];
          window.localStorage.setItem("awayday_archived_meta", JSON.stringify(metaMap));
        }
      }
    } catch {
      // Ignore storage access errors
    }
  };

  const isSameCalendarDay = (a?: Game, b?: Game) => {
    if (!a || !b) return false;
    const dsA = ((a as any)?.dateStr || "").trim();
    const dsB = ((b as any)?.dateStr || "").trim();
    if (dsA && dsB) return dsA === dsB;
    const labelA = (a.dayLabel || "").trim().toLowerCase().replace(/[·,]/g, " ").replace(/\s+/g, " ");
    const labelB = (b.dayLabel || "").trim().toLowerCase().replace(/[·,]/g, " ").replace(/\s+/g, " ");
    if (labelA && labelB && labelA === labelB) return true;
    const dateA = parseGameCalendarDate(a.dayLabel, new Date().getFullYear());
    const dateB = parseGameCalendarDate(b.dayLabel, new Date().getFullYear());
    if (!dateA || !dateB) return false;
    return dateA.year === dateB.year && dateA.monthIndex === dateB.monthIndex && dateA.day === dateB.day;
  };

  const formatDowntimeDuration = (minutes: number) => {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h > 0 && m > 0) return `${h}h ${m}m`;
    if (h > 0) return `${h}h`;
    return `${m}m`;
  };

  const getInterGameDowntime = (
    currentGame: Game,
    nextGameInList?: Game,
    nextGameDisplayNum?: number
  ) => {
    if (
      !currentGame ||
      !nextGameInList ||
      currentGame.isPlaceholder ||
      nextGameInList.isPlaceholder ||
      !isSameCalendarDay(currentGame, nextGameInList)
    ) {
      return null;
    }
    const prevGameEndMinutes = currentGame.tipOffMinutes + 60;
    const arrivalBufferMinutes = nextGameInList.warmupBufferMin || 30;
    const nextArriveByMinutes = nextGameInList.tipOffMinutes - arrivalBufferMinutes;
    const downtimeMinutes = nextArriveByMinutes - prevGameEndMinutes;
    if (downtimeMinutes <= 0) return null;

    const duration = formatDowntimeDuration(downtimeMinutes);
    const isShort = downtimeMinutes < 90;
    const targetLabel = nextGameDisplayNum ? `Game ${nextGameDisplayNum}` : "next game";

    return {
      downtimeMinutes,
      duration,
      label: `${duration} downtime`,
      isShort,
      type: isShort ? "Quick Turnaround" : "Lunch & Recovery Break",
      note: isShort
        ? `Quick court-side snack, hydration & stretch before ${targetLabel}.`
        : `Full meal & rest window near ${currentGame.venueName || "the gym"} before ${targetLabel}.`,
    };
  };

  const handleMarkFinalAndAdvance = async (gameId: string) => {
    const updatedGames = games.map((g) =>
      g.id === gameId ? { ...g, status: "Final" as GameStatus } : g
    );
    setGames(updatedGames);
    await persistGamesToSupabase(updatedGames);
  };

  const handleToggleGameFinished = async (gameId: string) => {
    const updatedGames = games.map((g) => {
      if (g.id !== gameId) return g;
      const nextStatus: GameStatus = g.status === "Final" ? "Upcoming" : "Final";
      return { ...g, status: nextStatus };
    });
    setGames(updatedGames);
    await persistGamesToSupabase(updatedGames);
  };

  const isGameTbdPlaceholder = (g: Game): boolean => {
    const opp = (g.opponent || "").trim();
    const round = (g.round || "").trim();
    const matchup = (g.matchup || "").trim();
    const hasExplicitTbdFlag = g.isPlaceholder === true || g.isTbd === true;
    const looksLikeRealConfirmedOpponent =
      opp.length > 0 &&
      !/\b(tbd|pending|unknown|opponent|pool\s*placement|crossover|semi[- ]?final|quarter[- ]?final|finals?|championship|consolation|playoff|bracket|winner|loser|seed|place\s*game|1st|2nd|3rd|4th)\b/i.test(
        opp
      ) &&
      !/\btbd\b/i.test(round);

    // NEVER classify a confirmed game (real opponent, not TBD) as a TBD placeholder
    if (looksLikeRealConfirmedOpponent) {
      return false;
    }

    if (hasExplicitTbdFlag) {
      return true;
    }

    return (
      /\btbd\b/i.test(opp) ||
      /\btbd\b/i.test(round) ||
      /\btbd\b/i.test(matchup) ||
      /^(?:semi[- ]?final|quarter[- ]?final|finals?|consolation|bracket|pool\s*placement|3rd\s*place|championship|crossover|winner\s+of|loser\s+of|seed)/i.test(
        opp
      )
    );
  };

  const getBracketStageRank = (g: Game): number | null => {
    const text = `${g.round || ""} ${g.opponent || ""} ${g.matchup || ""} ${g.telemetryFlag || ""}`;
    if (/\bquarter[- ]?final/i.test(text)) return 1;
    if (/\b(semi[- ]?final|consolation|crossover)\b/i.test(text)) return 2;
    if (/\b(championship|gold|3rd\s*place|bronze|finals?)\b/i.test(text)) return 3;
    return null;
  };

  const gamesRef = useRef<Game[]>(games);
  useEffect(() => {
    gamesRef.current = games;
  }, [games]);

  const formatSyncClock = (date: Date): string =>
    date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

  const summarizeScheduleChanges = (prevGames: Game[], nextGames: Game[]): string | null => {
    if (!Array.isArray(prevGames) || prevGames.length === 0 || !Array.isArray(nextGames)) {
      return null;
    }

    const prevById = new Map<string, Game>();
    prevGames.forEach((g) => prevById.set(g.id, g));

    const changes: string[] = [];
    const norm = (val?: string) => (val || "").trim().toLowerCase();

    nextGames.forEach((next, idx) => {
      const prev =
        prevById.get(next.id) ||
        prevGames.find(
          (pg) =>
            typeof pg.gameNumber === "number" &&
            typeof next.gameNumber === "number" &&
            pg.gameNumber === next.gameNumber
        ) ||
        prevGames[idx];

      if (!prev) return;

      const gameLabel = `Game ${next.gameNumber || idx + 1}`;
      const wasTbd = isGameTbdPlaceholder(prev);
      const isNowTbd = isGameTbdPlaceholder(next);

      if (wasTbd && !isNowTbd) {
        const opp = (next.opponent || "").trim();
        changes.push(opp ? `Playoff matchup confirmed: vs ${opp}` : `${gameLabel} matchup confirmed`);
        return;
      }

      const timeChanged = prev.tipOffMinutes !== next.tipOffMinutes;
      const dayChanged = norm(prev.dayLabel) !== norm(next.dayLabel);
      const courtChanged = norm(prev.court) !== norm(next.court);
      const venueChanged = norm(prev.venueName) !== norm(next.venueName);
      const opponentChanged = norm(prev.opponent) !== norm(next.opponent);

      if (timeChanged || dayChanged || courtChanged) {
        const parts: string[] = [];
        if (dayChanged && next.dayLabel) parts.push(next.dayLabel);
        if (timeChanged || dayChanged) parts.push(formatTime(next.tipOffMinutes));
        if (courtChanged && next.court) {
          const courtText = /^(court|rink|field|pad|pitch|diamond|gym|surface)\b/i.test(
            next.court.trim()
          )
            ? next.court.trim()
            : `Court ${next.court.trim()}`;
          parts.push(courtText);
        }
        changes.push(`${gameLabel} moved to ${parts.join(" • ")}`);
      } else if (venueChanged && next.venueName) {
        changes.push(`${gameLabel} moved to ${next.venueName}`);
      } else if (opponentChanged && next.opponent) {
        changes.push(`${gameLabel} opponent updated to ${next.opponent}`);
      }
    });

    if (changes.length === 0 && prevGames.length !== nextGames.length) {
      const diff = nextGames.length - prevGames.length;
      if (diff > 0) {
        changes.push(`${diff} new game${diff > 1 ? "s" : ""} added to schedule`);
      } else {
        changes.push(`Schedule updated (${nextGames.length} games)`);
      }
    }

    if (changes.length === 0) return null;
    if (changes.length <= 2) return changes.join(" • ");
    return `${changes.slice(0, 2).join(" • ")} (+${changes.length - 2} more)`;
  };

  const syncLatestRunSheet = useCallback(
    async ({ manual = false }: { manual?: boolean } = {}) => {
      if (!slug) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        setIsOffline(true);
        setSyncStatus("offline");
        return;
      }

      const now = Date.now();
      if (!manual && now - lastSyncAttemptAtRef.current < 15_000) {
        return;
      }
      if (syncInFlightRef.current) return;

      lastSyncAttemptAtRef.current = now;
      syncInFlightRef.current = true;
      if (manual) {
        setIsManualSyncing(true);
      }

      // Check for new Vercel deploy Service Worker on resume/manual refresh (same cooldown)
      if (swRegistrationRef.current) {
        swRegistrationRef.current.update().catch(() => {});
      }

      if (isDemoSlug) {
        setLastSyncedAt(new Date());
        setSyncStatus("live");
        setIsOffline(false);
        syncInFlightRef.current = false;
        if (manual) setIsManualSyncing(false);
        return;
      }

      const fetchStartedAt = Date.now();
      try {
        const apiRes = await fetch(`/api/tournaments/${encodeURIComponent(slug)}`, {
          cache: "no-store",
        }).catch(() => null);

        if (apiRes && apiRes.ok) {
          const apiData = await apiRes.json().catch(() => null);
          if (apiData) {
            setSheetNotFound(false);
            setIsOffline(false);
            setSyncStatus("live");

            if (
              apiData.venueFuel &&
              Array.isArray(apiData.venueFuel.quickLunchSpots) &&
              apiData.venueFuel.quickLunchSpots.length > 0 &&
              Array.isArray(apiData.venueFuel.dinnerSpots) &&
              apiData.venueFuel.dinnerSpots.length > 0
            ) {
              const hydratedFuel = {
                key: String(apiData.venueFuel.key || ""),
                quickLunchSpots: apiData.venueFuel.quickLunchSpots,
                dinnerSpots: apiData.venueFuel.dinnerSpots,
                coffeeSpots: Array.isArray(apiData.venueFuel.coffeeSpots)
                  ? apiData.venueFuel.coffeeSpots
                  : [],
              };
              setDynamicFuel(hydratedFuel);
            }

            const apiGames = Array.isArray(apiData.games) ? apiData.games : [];
            const isStaleRelativeToLocalMutation =
              lastLocalGamesMutationAtRef.current > fetchStartedAt;

            let latestGames = gamesRef.current;
            if (apiGames.length > 0 && !isStaleRelativeToLocalMutation) {
              const sortedIncoming = sortGamesChronologically(apiGames as Game[]) as Game[];
              const changeSummary = summarizeScheduleChanges(gamesRef.current, sortedIncoming);
              latestGames = sortedIncoming;

              if (changeSummary || gamesRef.current.length === 0) {
                setGames(sortedIncoming);
              }
              if (changeSummary) {
                setScheduleUpdateBanner({
                  summary: changeSummary,
                  updatedAt: formatSyncClock(new Date()),
                });
              }

              const hasRealIncoming = sortedIncoming.some(
                (g: any) => !g?.isPlaceholder && !/tbd|pending/i.test(String(g?.opponent || ""))
              );
              if (hasRealIncoming) {
                setTournament((prev) =>
                  prev.schedulePending ? { ...prev, schedulePending: false } : prev
                );
              }
            }

            if (apiData.tournament || apiData.trip) {
              const t = apiData.tournament || {};
              const tr = apiData.trip || {};
              setTournament((prev) => ({
                ...prev,
                name: t.name || prev.name,
                teamName: tr.team_name || t.team_name || prev.teamName,
                city: t.city || prev.city,
                dates: t.dates || prev.dates,
                hotel:
                  t.hotel === null
                    ? { name: "", address: "", rate: "", breakfastHours: "", checkoutTime: "" }
                    : {
                        ...prev.hotel,
                        ...(t.hotel && typeof t.hotel === "object" ? t.hotel : {}),
                        name: t.hotel?.name || tr.hotel_name || t.hotel_name || prev.hotel.name,
                        address:
                          t.hotel?.address ||
                          tr.hotel_address ||
                          t.hotel_address ||
                          prev.hotel.address,
                        breakfastHours:
                          t.hotel?.breakfastHours ||
                          t.hotel_breakfast_hours ||
                          prev.hotel.breakfastHours,
                        checkoutTime:
                          t.hotel?.checkoutTime ||
                          t.hotel_checkout_time ||
                          prev.hotel.checkoutTime,
                      },
              }));
            }

            const syncedNow = new Date();
            setLastSyncedAt(syncedNow);

            try {
              const snapshotKey = `awayday_offline_snapshot_${slug}`;
              const cacheKey = `awayday_cache_${slug}`;
              const existingRaw =
                window.localStorage.getItem(snapshotKey) || window.localStorage.getItem(cacheKey);
              const existingSnap = existingRaw ? JSON.parse(existingRaw) : {};
              const serialized = JSON.stringify({
                ...(existingSnap && typeof existingSnap === "object" ? existingSnap : {}),
                tournament: apiData.tournament || existingSnap?.tournament,
                games: latestGames,
                apiPayload: apiData,
                updatedAt: syncedNow.getTime(),
              });
              window.localStorage.setItem(snapshotKey, serialized);
              window.localStorage.setItem(cacheKey, serialized);
            } catch {
              // Ignore storage quota errors
            }
          }
        }

        const { data: tripMealData } = await supabase
          .from("team_trips")
          .select("active_meal_mode")
          .eq("share_slug", slug)
          .maybeSingle();
        if (
          tripMealData?.active_meal_mode === "lunch" ||
          tripMealData?.active_meal_mode === "dinner" ||
          tripMealData?.active_meal_mode === "auto"
        ) {
          setManualMealMode(tripMealData.active_meal_mode);
        }
      } catch {
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          setIsOffline(true);
          setSyncStatus("offline");
        }
      } finally {
        syncInFlightRef.current = false;
        if (manual) {
          setIsManualSyncing(false);
        }
      }
    },
    [slug, isDemoSlug]
  );

  // Foreground resume (iOS Home Screen PWA thaw) + 3-minute active poll while visible & online
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === "visible" && navigator.onLine !== false) {
        syncLatestRunSheet();
      }
    };

    const handleResumeOnline = () => {
      setIsOffline(false);
      syncLatestRunSheet();
    };

    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
    window.addEventListener("focus", handleVisibilityOrFocus);
    window.addEventListener("online", handleResumeOnline);

    const pollIntervalId = window.setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine !== false) {
        syncLatestRunSheet();
      }
    }, 180_000);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
      window.removeEventListener("focus", handleVisibilityOrFocus);
      window.removeEventListener("online", handleResumeOnline);
      window.clearInterval(pollIntervalId);
    };
  }, [syncLatestRunSheet]);

  const handleConfirmPlaceholderSlot = async (targetGame: Game) => {
    if (typeof window === "undefined") return;
    const oppInput = window.prompt("Confirm opponent team name for this slot:", "");
    if (!oppInput || !oppInput.trim()) return;
    const cleanOpp = oppInput.trim();
    const jerseyInput = window.prompt(
      "Home/Away & Jersey? (Type 'Away' or 'Black' for Dark Away, or leave blank for White Home)",
      "White (Home)"
    );
    if (jerseyInput === null) return;
    const isAway = /\b(away|black|dark)\b/i.test(jerseyInput);
    const resolvedJersey: "White (Home)" | "Dark / Black (Away)" = isAway
      ? "Dark / Black (Away)"
      : "White (Home)";
    const targetDateKey = normalizeDateKey((targetGame as any).dateStr, targetGame.dayLabel);
    const targetStageRank = getBracketStageRank(targetGame);

    const nextGames = games
      .filter((g) => {
        if (g.id === targetGame.id) return true;
        // NEVER delete any confirmed game
        if (!isGameTbdPlaceholder(g)) return true;

        const dk = normalizeDateKey((g as any).dateStr, g.dayLabel);
        if (!targetDateKey || dk !== targetDateKey) {
          return true;
        }

        // Keep later sequential bracket rounds (e.g. confirming a Semi-Final keeps a Final TBD)
        const otherStageRank = getBracketStageRank(g);
        if (
          targetStageRank !== null &&
          otherStageRank !== null &&
          otherStageRank !== targetStageRank
        ) {
          return true;
        }

        // Remove unselected alternative TBD placeholder in the same day/bracket stage
        return false;
      })
      .map((g, idx) => {
        if (g.id !== targetGame.id) {
          return { ...g, gameNumber: idx + 1 };
        }
        return {
          ...g,
          gameNumber: idx + 1,
          opponent: cleanOpp,
          matchup: `${tournament.teamName || "Our Team"} ${isAway ? "at" : "vs"} ${cleanOpp}`,
          jerseyColor: resolvedJersey,
          isPlaceholder: false,
          isTbd: false,
          telemetryFlag: undefined,
        };
      });

    setGames(nextGames);
    try {
      const serialized = JSON.stringify(nextGames);
      window.localStorage.setItem(`awayday_games_${slug}`, serialized);
      window.localStorage.setItem(`awayday_games_sprint1_${slug}`, serialized);
    } catch {
      // Ignore storage errors
    }
    await broadcastGamesSync(nextGames);
    await persistGamesToSupabase(nextGames);
  };

  const handleRemovePlaceholderGame = async (targetGame: Game) => {
    if (typeof window === "undefined") return;
    if (!isGameTbdPlaceholder(targetGame)) return;
    const label = (targetGame.opponent || targetGame.matchup || "TBD slot").trim();
    if (!window.confirm(`Remove "${label}" from the schedule?`)) return;

    const nextGames = games
      .filter((g) => g.id !== targetGame.id)
      .map((g, idx) => ({ ...g, gameNumber: idx + 1 }));

    setGames(nextGames);
    try {
      const serialized = JSON.stringify(nextGames);
      window.localStorage.setItem(`awayday_games_${slug}`, serialized);
      window.localStorage.setItem(`awayday_games_sprint1_${slug}`, serialized);
    } catch {
      // Ignore storage errors
    }
    await broadcastGamesSync(nextGames);
    await persistGamesToSupabase(nextGames);
  };

  const getTeamMonogram = (name?: string, isPlaceholder?: boolean): string => {
    const raw = (name || "").trim();
    if (
      isPlaceholder ||
      /\b(tbd|pool\s*placement|crossover|semifinal|semi-final|final|championship|playoff|round\s*robin|seeded|winner|loser|place\s*game)\b/i.test(
        raw
      )
    ) {
      return "TBD";
    }
    const BLOCKED_MONOGRAMS = new Set(["POO", "ASS", "CUM", "FUK", "SEX", "TIT"]);
    const cleaned = raw
      .replace(/^(the|a|an)\s+/i, "")
      .replace(/^\d+\s+/, "");
    const words = cleaned.split(/\s+/).filter(Boolean);
    const wordInitials = words
      .map((w) => w.replace(/[^a-zA-Z]/g, "").charAt(0).toUpperCase())
      .filter(Boolean)
      .join("");

    let candidate = "";
    for (const word of words) {
      const letters = word.replace(/[^a-zA-Z]/g, "").toUpperCase();
      if (letters.length >= 3) {
        candidate = letters.slice(0, 3);
        break;
      }
    }
    if (!candidate) {
      const allLetters = cleaned.replace(/[^a-zA-Z]/g, "").toUpperCase();
      candidate = allLetters.length >= 3 ? allLetters.slice(0, 3) : (allLetters + "AWY").slice(0, 3);
    }

    if (BLOCKED_MONOGRAMS.has(candidate)) {
      if (wordInitials.length >= 2 && !BLOCKED_MONOGRAMS.has(wordInitials.slice(0, 3))) {
        return wordInitials.slice(0, 3);
      }
      return "OPP";
    }
    return candidate;
  };

  const formatVenueSubAddress = (venueAddress?: string, city?: string) => {
    const rawParts = [venueAddress, city]
      .filter(Boolean)
      .join(",")
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    const deduped: string[] = [];
    const seen = new Set<string>();
    for (const part of rawParts) {
      const key = part.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push(part);
      }
    }
    return deduped.join(", ");
  };

  const getScoreBadgeMeta = (game: Game) => {
    if (typeof game.teamScore !== "number" || typeof game.opponentScore !== "number") {
      return null;
    }
    if (game.teamScore > game.opponentScore) {
      return {
        label: `W ${game.teamScore}–${game.opponentScore}`,
        className: "bg-[#DCFCE7] text-[#15803D]",
      };
    }
    if (game.teamScore < game.opponentScore) {
      return {
        label: `L ${game.teamScore}–${game.opponentScore}`,
        className: "bg-[#EFECE6] text-[#4B5563]",
      };
    }
    return {
      label: `T ${game.teamScore}–${game.opponentScore}`,
      className: "bg-[#EFECE6] text-[#4B5563]",
    };
  };

  const openScoreEditor = (game: Game) => {
    setEditingScoreGameId(game.id);
    setScoreTeamInput(typeof game.teamScore === "number" ? String(game.teamScore) : "");
    setScoreOppInput(typeof game.opponentScore === "number" ? String(game.opponentScore) : "");
  };

  const handleSaveGameScore = async (gameId: string) => {
    const teamScore = parseInt(scoreTeamInput.trim(), 10);
    const opponentScore = parseInt(scoreOppInput.trim(), 10);
    if (isNaN(teamScore) || teamScore < 0 || isNaN(opponentScore) || opponentScore < 0) {
      return;
    }
    const nextGames = games.map((g) =>
      g.id === gameId
        ? { ...g, teamScore, opponentScore, status: "Final" as GameStatus }
        : g
    );
    setGames(nextGames);
    setScoreSaveFeedback({ gameId, status: "saving" });
    const result = await persistGamesToSupabase(nextGames);
    if (result.ok) {
      setEditingScoreGameId(null);
      setScoreSaveFeedback({ gameId, status: "saved" });
      window.setTimeout(() => {
        setScoreSaveFeedback((prev) => (prev?.gameId === gameId && prev.status === "saved" ? null : prev));
      }, 2500);
    } else {
      setScoreSaveFeedback({
        gameId,
        status: "error",
        message: result.error || "Failed to save score",
      });
    }
  };

  const handleClearGameScore = async (gameId: string) => {
    const nextGames = games.map((g) =>
      g.id === gameId ? { ...g, teamScore: null, opponentScore: null } : g
    );
    setGames(nextGames);
    setScoreSaveFeedback({ gameId, status: "saving" });
    const result = await persistGamesToSupabase(nextGames);
    if (result.ok) {
      setEditingScoreGameId(null);
      setScoreSaveFeedback({ gameId, status: "saved" });
      window.setTimeout(() => {
        setScoreSaveFeedback((prev) => (prev?.gameId === gameId && prev.status === "saved" ? null : prev));
      }, 2500);
    } else {
      setScoreSaveFeedback({
        gameId,
        status: "error",
        message: result.error || "Failed to clear score",
      });
    }
  };

  const handleResetGamesStatus = async () => {
    const updatedGames = games.map((g) => ({ ...g, status: "Upcoming" as GameStatus }));
    setGames(updatedGames);
    await persistGamesToSupabase(updatedGames);
  };

  const openEditDrawer = (game: Game) => {
    setEditingGame(game);
    setEditTipOffTime(minutesToTimeInput(game.tipOffMinutes));
    setEditCourtLocation(`${game.court} • ${game.venueName}`);
    setEditOpponent(game.opponent);
    setEditStatus(game.status || "Upcoming");
    setEditJerseyColor(game.jerseyColor || "White (Home)");
    setEditWarmupBuffer(game.warmupBufferMin || 30);
  };

  const handleSaveGameEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGame) return;

    const parts = editCourtLocation.split("•").map(s => s.trim());
    const nextCourt = parts[0] || editingGame.court;
    const nextVenue = parts[1] || editingGame.venueName;
    const nextTipOff = timeInputToMinutes(editTipOffTime);
    const nextOpponent = editOpponent.trim() || editingGame.opponent;

    const updatedGames = games.map(g => {
      if (g.id !== editingGame.id) return g;
      const isAway = editJerseyColor.toLowerCase().includes("black") || editJerseyColor.toLowerCase().includes("away");
      return {
        ...g,
        tipOffMinutes: nextTipOff,
        warmupBufferMin: editWarmupBuffer,
        court: nextCourt,
        venueName: nextVenue,
        opponent: nextOpponent,
        matchup: `Ottawa Elite ${isAway ? "at" : "vs"} ${nextOpponent}`,
        status: editStatus,
        jerseyColor: editJerseyColor
      };
    });

    setGames(updatedGames);
    setEditingGame(null);
    await persistGamesToSupabase(updatedGames);
  };

  const handleParseSchedule = async () => {
    const trimmedText = ingestRawText.trim();
    if (!trimmedText) {
      setIngestError("Please paste schedule text before parsing.");
      return;
    }

    setIngestError(null);

    const isUpdatingExistingSheet =
      ingestModalMode === "update" && !isSchedulePendingState && games.length > 0;

    if (isUpdatingExistingSheet && ingestImages.length === 0) {
      const localPatch = applyPartialTextPatchToGames(trimmedText, games);
      if (localPatch && localPatch.length > 0) {
        setParsedPreviewGames(localPatch);
        return;
      }
    }

    setIsAnalyzingScreenshots(true);

    try {
      const CHUNK_SIZE = 3;
      const compressedAll =
        ingestImages.length > 0
          ? await Promise.all(
              ingestImages.map((item) => compressImageForVision(item.file, 1400, 0.78))
            )
          : [];

      const chunks: File[][] =
        compressedAll.length > 0
          ? Array.from(
              { length: Math.ceil(compressedAll.length / CHUNK_SIZE) },
              (_, idx) => compressedAll.slice(idx * CHUNK_SIZE, (idx + 1) * CHUNK_SIZE)
            )
          : [[]];

      let activeSlug = ingestModalMode === "create" ? "" : slug;
      let activeTournamentName =
        ingestModalMode === "create" ? newSheetName.trim() : tournament.name;
      let activeTeamName =
        ingestModalMode === "create" ? newSheetName.trim() : tournament.teamName;
      let accumulatedGames: any[] = isUpdatingExistingSheet ? [...games] : [];
      let mergedData: any = null;
      const allExtracted: any[] = [];

      for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx++) {
        const chunkFiles = chunks[chunkIdx];
        if (chunks.length > 1) {
          setScanProgressText(`Scanning batch ${chunkIdx + 1} of ${chunks.length}...`);
        } else {
          setScanProgressText("Scanning schedule...");
        }

        const formData = new FormData();
        if (chunkIdx === 0 && trimmedText) {
          formData.append("text", trimmedText);
        }
        chunkFiles.forEach((f) => formData.append("images", f));
        if (activeSlug) {
          formData.append("slug", activeSlug);
        }
        if (activeTournamentName) {
          formData.append("tournamentName", activeTournamentName);
        }
        if (activeTeamName) {
          formData.append("teamName", activeTeamName);
        }
        if (accumulatedGames.length > 0 && (isUpdatingExistingSheet || chunkIdx > 0)) {
          formData.append("existingGames", JSON.stringify(accumulatedGames));
        }

        const res = await fetch("/api/ingest-schedule", {
          method: "POST",
          body: formData,
        });
        const rawBody = await res.text().catch(() => "");
        let data: any = null;
        try {
          data = rawBody ? JSON.parse(rawBody) : null;
        } catch {
          data = null;
        }

        if (!res.ok || !data?.success) {
          if (ingestImages.length > 0 && !trimmedText) {
            const serverDetail =
              data?.error ||
              (res.status === 413
                ? "Upload payload exceeded 4.5 MB server limit (HTTP 413)."
                : res.status === 504
                  ? `Server timed out on batch ${chunkIdx + 1} of ${chunks.length} (HTTP 504).`
                  : rawBody.trim().slice(0, 220) || `HTTP ${res.status} ${res.statusText}`);
            setIngestError(serverDetail);
            return;
          }
          break;
        }

        if (!activeSlug && data.slug) activeSlug = data.slug;
        if (!activeTournamentName && data.tournamentName) activeTournamentName = data.tournamentName;
        if (!activeTeamName && data.teamName) activeTeamName = data.teamName;

        if (!mergedData) {
          mergedData = { ...data };
        } else {
          mergedData = {
            ...mergedData,
            slug: activeSlug || mergedData.slug,
            tournamentName: mergedData.tournamentName || data.tournamentName,
            teamName: mergedData.teamName || data.teamName,
            city: mergedData.city || data.city,
            dates: mergedData.dates || data.dates,
            hotel: mergedData.hotel?.name ? mergedData.hotel : data.hotel || mergedData.hotel,
          };
        }

        if (Array.isArray(data.games) && data.games.length > 0) {
          allExtracted.push(...data.games);
          accumulatedGames = dedupeAndCleanGames(allExtracted);
        }
      }

      const finalGames = dedupeAndCleanGames(allExtracted);
      if (mergedData && finalGames.length > 0) {
        const hasRealApiGames = finalGames.some(
          (g: any) => !g?.isPlaceholder && !/tbd|pending/i.test(String(g?.opponent || ""))
        );
        if (ingestModalMode === "create") {
          setPendingCreateMeta({ ...mergedData, games: finalGames });
        } else if (!isUpdatingExistingSheet) {
          applyExtractedTournamentFromApi({ ...mergedData, games: finalGames });
        }

        if (isUpdatingExistingSheet && !hasRealApiGames) {
          const fallbackPatch = applyPartialTextPatchToGames(trimmedText, games);
          if (fallbackPatch && fallbackPatch.length > 0) {
            setParsedPreviewGames(fallbackPatch);
            return;
          }
          setIngestError("Could not match that update to an existing game. Try e.g. 'Game 1 white jerseys' or 'Game 2 Court 3'.");
          return;
        }

        const mapped = mapExtractedGamesFromApi(finalGames, mergedData);
        setParsedPreviewGames(mapped);
        return;
      }
    } catch (err: any) {
      if (ingestImages.length > 0 && !trimmedText) {
        setIngestError(err?.message || "Network error while uploading schedule screenshots.");
        return;
      }
      // Fallback to local line parser if API call fails on raw text
    } finally {
      setIsAnalyzingScreenshots(false);
      setScanProgressText(null);
    }

    const lines = trimmedText
      .split("\n")
      .map(l => l.trim())
      .filter(Boolean);

    const customLabel = newSheetName.trim();
    const targetHub = ingestModalMode === "create"
      ? customLabel || "Tournament Venue"
      : tournament.primaryHub;
    const targetCity = ingestModalMode === "create" ? "Brampton, ON" : tournament.city;

    const parsed: Game[] = lines.map((line, idx) => {
      const timeMatch = line.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
      let mins = 600 + idx * 240;
      if (timeMatch) {
        let h = parseInt(timeMatch[1], 10);
        const m = parseInt(timeMatch[2], 10);
        const mer = (timeMatch[3] || "").toUpperCase();
        if (mer === "PM" && h < 12) h += 12;
        if (mer === "AM" && h === 12) h = 0;
        mins = h * 60 + m;
      }

      const courtMatch = line.match(/Court\s*\d+/i);
      const court = courtMatch ? courtMatch[0] : `Court ${idx + 1}`;

      const vsMatch = line.match(/(?:vs\.?|versus|-)\s*([^,|•]+)/i);
      const opponent = vsMatch ? vsMatch[1].trim() : line.replace(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i, "").replace(/Court\s*\d+/i, "").replace(/[-|,•]/g, " ").trim() || `Opponent ${idx + 1}`;

      return {
        id: `ingested-${Date.now()}-${idx}`,
        opponent,
        tipOffMinutes: mins,
        court,
        venueName: targetHub,
        venueAddress: ingestModalMode === "create" ? targetCity : (tournament.primaryHubAddress || tournament.city),
        city: targetCity,
        warmupBufferMin: 30,
        hotelTravelMin: 15,
        status: "Upcoming",
        jerseyColor: idx % 2 === 0 ? "Dark / Away" : "Light / Home"
      };
    });

    if (ingestModalMode === "create") {
      setPendingCreateMeta({
        tournamentName: customLabel || "New Tournament Run Sheet",
        teamName: customLabel || "My Team",
        city: targetCity,
        dates: "Nov 21–22, 2026",
      });
    }

    setParsedPreviewGames(sortGamesChronologically(parsed));
  };

  const parseTimeStringToMinutes = (timeStr: string, fallbackMinutes = 600) => {
    const timeMatch = (timeStr || "").match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
    if (!timeMatch) return fallbackMinutes;
    let h = parseInt(timeMatch[1], 10);
    const m = parseInt(timeMatch[2], 10);
    const mer = (timeMatch[3] || "").toUpperCase();
    if (mer === "PM" && h < 12) h += 12;
    if (mer === "AM" && h === 12) h = 0;
    return h * 60 + m;
  };

  const mapExtractedGamesFromApi = (extracted: any[], data: any): Game[] => {
    const resolvedCity = data?.city || data?.tournament?.city || tournament.city || "Brampton, ON";
    const resolvedDates = data?.dates || data?.tournament?.dates || tournament.dates || "Dates TBD";
    const resolvedTeamName = data?.teamName || data?.tournament?.teamName || tournament.teamName || "Ottawa Elite";
    const isPending = Boolean(data?.schedulePending || data?.tournament?.schedulePending);

    const mapped = extracted.map((eg: any, idx: number) => {
      const isPlaceholder =
        Boolean(eg.isPlaceholder) ||
        isPending ||
        /tbd|pending/i.test(String(eg.tipOff || "")) ||
        /tbd|pending/i.test(String(eg.opponent || ""));
      const tipMins = parseTimeStringToMinutes(eg.tipOff, 600 + idx * 180);
      const jersey: JerseyColor =
        eg.jerseyColor === "Dark / Black (Away)" ? "Dark / Black (Away)" : "White (Home)";
      const isAway = jersey.toLowerCase().includes("black") || jersey.toLowerCase().includes("away");
      const opponent = (eg.opponent || (isPlaceholder ? `Game ${idx + 1} - TBD` : `Opponent ${idx + 1}`)).trim();
      const venueName = (eg.venueName || (isPlaceholder ? `${resolvedCity} Facility TBD` : tournament.primaryHub)).trim();
      const venueAddress = (eg.venueAddress || resolvedCity).trim();
      const gameCity = resolveVenueCity(venueName, venueAddress, resolvedCity);

      return {
        id: `ai-game-${Date.now()}-${idx}`,
        gameNumber: idx + 1,
        dayLabel: eg.day || resolvedDates,
        dateStr: eg.dateStr,
        matchup: isPlaceholder
          ? opponent
          : `${resolvedTeamName.replace(/\s*\(.*?\)\s*/g, "")} ${isAway ? "at" : "vs"} ${opponent}`,
        opponent,
        tipOffMinutes: tipMins,
        court: eg.court || (isPlaceholder ? "SURFACE TBD" : `Court ${idx + 1}`),
        venueName,
        venueAddress,
        city: gameCity,
        warmupBufferMin: 30,
        hotelTravelMin: 15,
        status: "Upcoming" as GameStatus,
        jerseyColor: jersey,
        telemetryFlag: eg.telemetryTag || (isPlaceholder ? "Tip-Off Pending" : undefined),
        isPlaceholder,
      };
    });

    const sorted = sortGamesChronologically(mapped);
    return sorted.map((g, idx) => ({
      ...g,
      gameNumber: idx + 1,
      telemetryFlag: g.telemetryFlag || (!g.isPlaceholder && idx === 0 ? "Home Opener" : undefined),
    }));
  };

  const applyExtractedTournamentFromApi = (data: any) => {
    if (!data) return;
    const apiTournament = data.tournament || {};
    const apiHotel = data.hotel || apiTournament.hotel || {};
    const nextPending = Boolean(data.schedulePending ?? apiTournament.schedulePending);
    setTournament((prev) => ({
      ...prev,
      name: data.tournamentName || apiTournament.name || prev.name,
      teamName: data.teamName || apiTournament.teamName || prev.teamName,
      city: data.city || apiTournament.city || prev.city,
      dates: data.dates || apiTournament.dates || prev.dates,
      primaryHub: apiTournament.primaryHub || prev.primaryHub,
      primaryHubAddress:
        apiTournament.primaryHubAddress || apiHotel.address || data.city || prev.primaryHubAddress,
      schedulePending: nextPending,
      lastUpdatedText: nextPending
        ? "Pre-Schedule Logistics & Hotel Locked"
        : `Official ${data.tournamentName || apiTournament.name || prev.name} Weekend Run-Sheet`,
      hotel: {
        ...prev.hotel,
        name: apiHotel.name || prev.hotel.name,
        address: apiHotel.address || prev.hotel.address,
        rate: apiHotel.rate || prev.hotel.rate,
        breakfastHours: apiHotel.breakfastHours || prev.hotel.breakfastHours,
        checkoutTime: apiHotel.checkoutTime || prev.hotel.checkoutTime,
      },
    }));
  };

  const handleScheduleUpdate = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    setIsAnalyzingScreenshots(true);
    setIngestError(null);

    try {
      const compressed = await Promise.all(
        Array.from(files).map((file) => compressImageForVision(file, 1400, 0.78))
      );
      const CHUNK_SIZE = 3;
      const chunks: File[][] = [];
      for (let i = 0; i < compressed.length; i += CHUNK_SIZE) {
        chunks.push(compressed.slice(i, i + CHUNK_SIZE));
      }

      let activeSlug = slug;
      let mergedData: any = null;
      const allExtracted: any[] = [];

      for (let idx = 0; idx < chunks.length; idx++) {
        setScanProgressText(
          chunks.length > 1
            ? `Scanning batch ${idx + 1} of ${chunks.length}...`
            : "Scanning schedule..."
        );
        const formData = new FormData();
        chunks[idx].forEach((file) => {
          formData.append("images", file);
        });
        if (activeSlug) formData.append("slug", activeSlug);
        formData.append("teamName", tournament.teamName);
        formData.append("tournamentName", tournament.name);
        if (allExtracted.length > 0) {
          formData.append("existingGames", JSON.stringify(dedupeAndCleanGames(allExtracted)));
        }

        const res = await fetch("/api/ingest-schedule", {
          method: "POST",
          body: formData,
        });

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
                ? `Server timed out on batch ${idx + 1} of ${chunks.length} (HTTP 504).`
                : rawBody.trim().slice(0, 220) || `Failed to analyze uploaded schedule (HTTP ${res.status}).`);
          throw new Error(detail);
        }

        if (!activeSlug && data.slug) activeSlug = data.slug;
        if (!mergedData) {
          mergedData = { ...data };
        } else {
          mergedData = {
            ...mergedData,
            slug: activeSlug || mergedData.slug,
            city: mergedData.city || data.city,
            dates: mergedData.dates || data.dates,
            hotel: mergedData.hotel?.name ? mergedData.hotel : data.hotel || mergedData.hotel,
          };
        }
        if (Array.isArray(data.games)) {
          allExtracted.push(...data.games);
        }
      }

      if (mergedData) {
        applyExtractedTournamentFromApi(mergedData);
        const deduped = dedupeAndCleanGames(allExtracted);
        const mappedGames = mapExtractedGamesFromApi(deduped, mergedData);
        setGames(mappedGames);
        await broadcastGamesSync(mappedGames);
      }
    } catch (err: any) {
      console.error("Schedule upload error:", err);
      setIngestError(err?.message || "Failed to process uploaded schedule.");
    } finally {
      setIsAnalyzingScreenshots(false);
      setScanProgressText(null);
      e.target.value = "";
    }
  };

  const handleAnalyzeScreenshots = async () => {
    if (ingestImages.length === 0) {
      setIngestError("Please drop, paste, or select at least one tournament screenshot first.");
      return;
    }

    setIsAnalyzingScreenshots(true);
    setIngestError(null);

    try {
      let activeSlug = ingestModalMode === "create" ? "" : slug;
      let activeTournamentName =
        ingestModalMode === "create" ? newSheetName.trim() : tournament.name;
      let activeTeamName =
        ingestModalMode === "create" ? newSheetName.trim() : tournament.teamName;
      let accumulatedGames: any[] =
        ingestModalMode !== "create" && !isSchedulePendingState && games.length > 0
          ? [...games]
          : [];

      const sendBatch = async (
        batchFiles: File[],
        batchIndex: number,
        totalBatches: number
      ): Promise<any[]> => {
        if (totalBatches > 1) {
          setScanProgressText(`Scanning batch ${batchIndex + 1} of ${totalBatches}...`);
        } else {
          setScanProgressText("Scanning schedule...");
        }

        const formData = new FormData();
        batchFiles.forEach((file) => {
          formData.append("images", file);
        });
        if (batchIndex === 0 && ingestRawText.trim()) {
          formData.append("text", ingestRawText.trim());
        }
        if (activeSlug) {
          formData.append("slug", activeSlug);
        }
        if (activeTournamentName) {
          formData.append("tournamentName", activeTournamentName);
        }
        if (activeTeamName) {
          formData.append("teamName", activeTeamName);
        }
        if (accumulatedGames.length > 0) {
          formData.append("existingGames", JSON.stringify(accumulatedGames));
        }

        const res = await fetch("/api/ingest-schedule", {
          method: "POST",
          body: formData,
        });

        if (!res.ok && batchFiles.length > 1) {
          const mid = Math.ceil(batchFiles.length / 2);
          const left = await sendBatch(batchFiles.slice(0, mid), batchIndex, totalBatches);
          const right = await sendBatch(batchFiles.slice(mid), batchIndex, totalBatches);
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
                : rawBody.trim().slice(0, 220) || `Failed to analyze schedule screenshots (HTTP ${res.status}).`);
          throw new Error(detail);
        }

        if (!activeSlug && data.slug) activeSlug = data.slug;
        if (!activeTournamentName && data.tournamentName) activeTournamentName = data.tournamentName;
        if (!activeTeamName && data.teamName) activeTeamName = data.teamName;
        if (Array.isArray(data.games) && data.games.length > 0) {
          accumulatedGames = dedupeAndCleanGames([...accumulatedGames, ...data.games]);
        }

        return [data];
      };

      const compressedFiles = await Promise.all(
        ingestImages.map((item) => compressImageForVision(item.file, 1400, 0.78))
      );

      const BATCH_SIZE = 3;
      const batches: File[][] = [];
      for (let i = 0; i < compressedFiles.length; i += BATCH_SIZE) {
        batches.push(compressedFiles.slice(i, i + BATCH_SIZE));
      }

      // Send chunks sequentially so Chunk 1 initializes the slug and each
      // subsequent chunk merges into the same run-sheet without hitting 504 timeouts.
      const allBatchResponses: any[] = [];
      for (let i = 0; i < batches.length; i++) {
        const batchResults = await sendBatch(batches[i], i, batches.length);
        allBatchResponses.push(...batchResults);
      }

      const allExtracted: any[] = [];
      let mergedData: any = null;
      for (const data of allBatchResponses) {
        if (!mergedData) {
          mergedData = { ...data };
        } else {
          mergedData.tournamentName = mergedData.tournamentName || data.tournamentName;
          mergedData.teamName = mergedData.teamName || data.teamName;
          mergedData.city = mergedData.city || data.city;
          mergedData.dates = mergedData.dates || data.dates;
          mergedData.hotel = mergedData.hotel?.name ? mergedData.hotel : data.hotel;
          mergedData.schedulePending = Boolean(mergedData.schedulePending && data.schedulePending);
        }
        if (Array.isArray(data.games)) {
          allExtracted.push(...data.games);
        }
      }

      const finalExtracted = dedupeAndCleanGames(allExtracted);
      const realExtracted = finalExtracted.filter(
        (g) =>
          !g.isPlaceholder &&
          !/tbd|pending/i.test(String(g.tipOff || "")) &&
          !/game\s*\d+\s*-\s*tbd|tip-off pending/i.test(String(g.opponent || ""))
      );
      if (mergedData) {
        mergedData.games = finalExtracted;
        mergedData.schedulePending = realExtracted.length === 0 && Boolean(mergedData.schedulePending);
      }

      if (ingestModalMode === "create") {
        setPendingCreateMeta(mergedData);
      } else if (isSchedulePendingState || games.length === 0) {
        applyExtractedTournamentFromApi(mergedData);
      }
      if (finalExtracted.length === 0 && !mergedData?.schedulePending) {
        setIngestError("No games were detected in the uploaded screenshot(s). Try a clearer image or use Raw Text.");
        setIsAnalyzingScreenshots(false);
        return;
      }

      const mappedGames = mapExtractedGamesFromApi(finalExtracted, mergedData);
      setParsedPreviewGames(mappedGames);
    } catch (err: any) {
      console.error("Screenshot ingestion error:", err);
      setIngestError(err?.message || "Failed to analyze schedule screenshots.");
    } finally {
      setIsAnalyzingScreenshots(false);
      setScanProgressText(null);
    }
  };

  const updatePreviewGame = (gameId: string, patch: Partial<Pick<Game, "opponent" | "court">>) => {
    setParsedPreviewGames((prev) => {
      if (!prev) return prev;
      return prev.map((g) => {
        if (g.id !== gameId) return g;
        const nextOpponent = patch.opponent !== undefined ? patch.opponent : g.opponent;
        const nextCourt = patch.court !== undefined ? patch.court : g.court;
        const isAway = (g.jerseyColor || "").toLowerCase().includes("black") || (g.jerseyColor || "").toLowerCase().includes("away");
        return {
          ...g,
          opponent: nextOpponent,
          court: nextCourt,
          matchup: `Ottawa Elite ${isAway ? "at" : "vs"} ${nextOpponent}`,
        };
      });
    });
  };

  const handleApplyIngestedSchedule = async () => {
    if (!parsedPreviewGames || parsedPreviewGames.length === 0) return;

    if (ingestModalMode === "create") {
      setIsCreatingSheet(true);
      setIngestError(null);
      try {
        const meta = pendingCreateMeta || {};
        const apiTourney = meta.tournament || {};
        const apiHotel = meta.hotel || apiTourney.hotel || {};
        const customName = newSheetName.trim();
        const resolvedName = customName || meta.tournamentName || apiTourney.name || "Tournament Run Sheet";
        const resolvedTeam = customName || meta.teamName || apiTourney.teamName || "My Team";
        const resolvedCity = meta.city || apiTourney.city || "Brampton, ON";
        const resolvedDates = meta.dates || apiTourney.dates || "Nov 21–22, 2026";
        const resolvedHotel = {
          name: apiHotel.name || "Team Hotel",
          address: apiHotel.address || resolvedCity,
          rate: apiHotel.rate || `Team Room Block (${resolvedTeam})`,
          breakfastHours: apiHotel.breakfastHours || "6:30 AM - 9:30 AM (Included)",
          checkoutTime: apiHotel.checkoutTime || "12:00 PM",
        };

        const createRes = await fetch("/api/tournaments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            slug: meta.slug && meta.slug !== slug ? meta.slug : undefined,
            name: resolvedName,
            teamName: resolvedTeam,
            city: resolvedCity,
            dates: resolvedDates,
            hotel: resolvedHotel,
            games: parsedPreviewGames,
            schedulePending: Boolean(meta.schedulePending),
          }),
        });
        const createData = await createRes.json().catch(() => ({}));
        if (!createRes.ok || createData?.success === false) {
          throw new Error(createData?.error || "Failed to create new run sheet in Supabase.");
        }

        const newSlug = (createData?.slug || "").trim();
        if (!newSlug) {
          throw new Error("Server did not return a slug for the new run sheet.");
        }

        const hasRealNewGames = parsedPreviewGames.some(
          (g) => !g.isPlaceholder && !/tbd|pending/i.test(String(g.opponent || ""))
        );
        const newTournamentPayload = {
          name: resolvedName,
          division: "Varsity / Club Division",
          leagueName: resolvedName,
          teamName: resolvedTeam,
          dates: resolvedDates,
          city: resolvedCity,
          schedulePending: hasRealNewGames ? false : Boolean(meta.schedulePending),
          primaryHub: parsedPreviewGames[0]?.venueName || resolvedHotel.name,
          primaryHubAddress: parsedPreviewGames[0]?.venueAddress || resolvedHotel.address,
          lastUpdatedText: "Official Team Weekend Run-Sheet",
          hotel: resolvedHotel,
        };

        try {
          const serializedGames = JSON.stringify(parsedPreviewGames);
          window.localStorage.setItem(`awayday_games_${newSlug}`, serializedGames);
          window.localStorage.setItem(`awayday_games_sprint1_${newSlug}`, serializedGames);
          window.localStorage.setItem(`awayday_games_nph1_${newSlug}`, serializedGames);
          window.localStorage.setItem(
            `awayday_cache_${newSlug}`,
            JSON.stringify({
              tournament: newTournamentPayload,
              games: parsedPreviewGames,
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
          // Ignore storage errors
        }

        window.location.href = `/t/${newSlug}?admin=true`;
        return;
      } catch (err: any) {
        setIngestError(err?.message || "Failed to create new run sheet.");
        return;
      } finally {
        setIsCreatingSheet(false);
      }
    }

    if (parsedPreviewGames.length === 0) {
      setParsedPreviewGames(null);
      setIsIngestModalOpen(false);
      return;
    }

    const hasExistingRealGames = !isSchedulePendingState && games.length > 0;
    const validIncomingGames = parsedPreviewGames.filter(
      (g) => Boolean((g.opponent || "").trim()) && Boolean(g.dayLabel || (g as any).dateStr)
    );
    const incomingDateKeys = new Set(
      validIncomingGames
        .map((g) => normalizeDateKey((g as any).dateStr, g.dayLabel))
        .filter(Boolean)
    );
    const preservedOtherDayGames = hasExistingRealGames
      ? games.filter((g) => {
          const dk = normalizeDateKey((g as any).dateStr, g.dayLabel);
          return Boolean(dk && incomingDateKeys.size > 0 && !incomingDateKeys.has(dk));
        })
      : [];
    const isStalePlaceholder = (g: Game) =>
      Boolean(g.isPlaceholder) ||
      /seeding\s*tbd|tip-?off\s*pending/i.test(g.telemetryFlag || "") ||
      /\btbd\b/i.test(g.opponent || "");

    const sameDayExistingGames = hasExistingRealGames
      ? games.filter((g) => {
          const dk = normalizeDateKey((g as any).dateStr, g.dayLabel);
          if (dk && incomingDateKeys.has(dk) && validIncomingGames.length > 0 && isStalePlaceholder(g)) {
            return false;
          }
          return !dk || incomingDateKeys.size === 0 || incomingDateKeys.has(dk);
        })
      : [];
    const finalMergedGames = hasExistingRealGames
      ? sortGamesChronologically([
          ...preservedOtherDayGames,
          ...mergeAndDedupeGames([...sameDayExistingGames, ...parsedPreviewGames], {
            preferIncoming: true,
          }),
        ]).map((g, idx) => ({
          ...g,
          gameNumber: idx + 1,
        }))
      : sortGamesChronologically(parsedPreviewGames);

    const hasRealFinalGames = finalMergedGames.some(
      (g) => !g.isPlaceholder && !/tbd|pending/i.test(String(g.opponent || ""))
    );

    setGames(finalMergedGames);
    if (hasRealFinalGames) {
      setTournament((prev) => ({ ...prev, schedulePending: false }));
    }
    try {
      const serialized = JSON.stringify(finalMergedGames);
      window.localStorage.setItem("awayday_active_slug", slug);
      window.localStorage.setItem(`awayday_games_${slug}`, serialized);
      window.localStorage.setItem(`awayday_games_sprint1_${slug}`, serialized);
    } catch {
      // Ignore storage errors
    }
    await broadcastGamesSync(finalMergedGames);
    try {
      await fetch(`/api/tournaments/${encodeURIComponent(slug)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          games: finalMergedGames,
          schedule_pending: !hasRealFinalGames,
        }),
      });
    } catch (patchErr) {
      console.warn("PATCH /api/tournaments/[slug] warning (non-fatal):", patchErr);
    }

    setParsedPreviewGames(null);
    setIngestRawText("");
    ingestImages.forEach((item) => URL.revokeObjectURL(item.previewUrl));
    setIngestImages([]);
    setIngestError(null);
    setIsIngestModalOpen(false);
  };

  const [activeTab, setActiveTab] = useState<"schedule" | "fuel" | "travel" | "hotel">("schedule");
  const [fuelPaceFilter, setFuelPaceFilter] = useState<"all" | "quick" | "sit-down">("all");
  const [openTipsGameId, setOpenTipsGameId] = useState<string | null>(null);
  const [heroTipsManualState, setHeroTipsManualState] = useState<Record<string, boolean>>({});

  // Backwards-compatibility: map URL hash or query param 'hotel' / 'travel' to 'travel'
  useEffect(() => {
    const tabParam = (searchParams.get("tab") || "").toLowerCase();
    const hashVal = typeof window !== "undefined" ? window.location.hash.replace(/^#/, "").toLowerCase() : "";
    if (tabParam === "hotel" || tabParam === "travel" || hashVal === "hotel" || hashVal === "travel" || hashVal === "section-hotel") {
      setActiveTab("travel");
    } else if (tabParam === "fuel" || hashVal === "fuel") {
      setActiveTab("fuel");
    }
  }, [searchParams]);

  // Reset scroll to the top of the screen whenever the tab changes (no anchor scrolling)
  useEffect(() => {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, [activeTab]);

  // Dynamic same-day downtime calculations (never wrap across overnight calendar breaks)
  const realGamesList = games.filter((g) => !g.isPlaceholder);
  const findSameDayPair = (list: Game[]): [Game, Game] | null => {
    for (let i = 0; i < list.length - 1; i++) {
      const a = list[i];
      const b = list[i + 1];
      if (!isSameCalendarDay(a, b)) continue;
      const arrivalBufferMinutes = b.warmupBufferMin || 30;
      const gap = ((b.tipOffMinutes ?? 0) - arrivalBufferMinutes) - ((a.tipOffMinutes ?? 0) + 60);
      if (gap > 0) return [a, b];
    }
    return null;
  };

  const sameDayPair = findSameDayPair(realGamesList) || findSameDayPair(games);
  const hasSameDayBackToBack = Boolean(sameDayPair);

  const firstGameRef = realGamesList[0] || games[0];
  const firstDateKey = (firstGameRef as any)?.dateStr || "";
  const firstDayKey = (firstGameRef?.dayLabel || "").trim().toLowerCase();
  const day1Matches = realGamesList.filter((g) => {
    if (firstDateKey && (g as any)?.dateStr) {
      return (g as any).dateStr === firstDateKey;
    }
    if (firstDayKey && g.dayLabel) {
      return g.dayLabel.trim().toLowerCase() === firstDayKey;
    }
    return true;
  });
  const day1GamesSorted = (day1Matches.length > 0 ? day1Matches : games)
    .slice()
    .sort((a, b) => (a.tipOffMinutes ?? 0) - (b.tipOffMinutes ?? 0));

  const lunchGameStart = sameDayPair ? sameDayPair[0] : (day1GamesSorted[0] || { tipOffMinutes: 720 });
  const lunchGameNext = sameDayPair ? sameDayPair[1] : (day1GamesSorted[1] || day1GamesSorted[0] || { tipOffMinutes: 900, warmupBufferMin: 30 });
  const lastDay1Game = day1GamesSorted[day1GamesSorted.length - 1] || lunchGameStart;
  const overnightNextGame = !hasSameDayBackToBack
    ? games.find((g, idx) => idx > 0 && !isSameCalendarDay(games[0], g))
    : undefined;

  const game1EndMinutes = ((lunchGameStart.tipOffMinutes ?? 720) + 60) % 1440;
  const game2WarmupMinutes = hasSameDayBackToBack
    ? Math.max(
        game1EndMinutes,
        ((lunchGameNext.tipOffMinutes ?? 900) - (lunchGameNext.warmupBufferMin || 30)) % 1440
      )
    : game1EndMinutes;
  // Post-final-game pack-up buffer (+30m after ~60m game) and 2.5h (150m) sit-down team dinner window
  const lastGameEndMinutes = (lastDay1Game.tipOffMinutes ?? 1080) + 60;
  const dinnerStartMinutes = lastGameEndMinutes + 30;
  const eveningEndMinutes = dinnerStartMinutes + 150;

  // LUNCH vs DINNER DETERMINATION
  const gapMidpointMinutes = Math.floor((game1EndMinutes + game2WarmupMinutes) / 2);
  const autoIsLunch = hasSameDayBackToBack && gapMidpointMinutes >= 690 && gapMidpointMinutes <= 960;
  const isLunch = manualMealMode === "auto" ? autoIsLunch : manualMealMode === "lunch";

  // Context-aware downtime calculations based on mode:
  const activeWindowStart = isLunch ? game1EndMinutes : dinnerStartMinutes;
  const activeWindowEnd = isLunch ? game2WarmupMinutes : eveningEndMinutes;
  const totalWindowMinutes = Math.max(0, activeWindowEnd - activeWindowStart);
  const windowHours = Math.floor(totalWindowMinutes / 60);
  const windowRemainingMins = totalWindowMinutes % 60;
  const downtimeWindowLabel =
    isLunch && !hasSameDayBackToBack
      ? `Pre-Game / Post-Game Fuel Near ${primarySatVenueLabel}`
      : activeWindowStart < 690
        ? "Morning Recovery Window"
        : activeWindowStart <= 960
          ? "Midday / Lunch Downtime Window"
          : "Dinner / Evening Downtime Window";

  // Vote closing time: for lunch it's 30m before Game 1 ends; for dinner 30m before final Day-1 tip-off
  const voteClosingMinutes = isLunch
    ? game1EndMinutes - 30
    : (lastDay1Game.tipOffMinutes ?? 1080) - 30;

  // Evaluate Poll Lock & Lock-Soon state from Live Clock
  const liveClockDate = new Date(nowMs);
  const liveClockMinutes = liveClockDate.getHours() * 60 + liveClockDate.getMinutes();
  const isTournamentWeekendDay =
    liveClockDate.getMonth() === 9 && (liveClockDate.getDate() === 24 || liveClockDate.getDate() === 25);
  const liveClockLocked = isVoteLocked || (isTournamentWeekendDay && liveClockMinutes >= voteClosingMinutes);
  const liveClockLockSoon =
    !liveClockLocked &&
    (!isTournamentWeekendDay || (liveClockMinutes >= voteClosingMinutes - 90 && liveClockMinutes < voteClosingMinutes));

  const isPollLocked = liveClockLocked;
  const isPollLockSoon = liveClockLockSoon;

  const handleVote = (targetId: string) => {
    if (isPollLocked) return;
    // Prevent spamming votes on the already-selected option
    if (userVotedOptionId === targetId) return;

    const total = userParty.players + userParty.parents;
    const previousVotedId = userVotedOptionId;

    const updatedOptions = options.map(opt => {
      if (previousVotedId && opt.id === previousVotedId) {
        return {
          ...opt,
          votes: Math.max(0, opt.votes - 1),
          totalSeats: Math.max(0, opt.totalSeats - total),
          playerCount: Math.max(0, opt.playerCount - userParty.players),
          parentCount: Math.max(0, opt.parentCount - userParty.parents)
        };
      }
      if (opt.id === targetId) {
        return {
          ...opt,
          votes: opt.votes + 1,
          totalSeats: opt.totalSeats + total,
          playerCount: opt.playerCount + userParty.players,
          parentCount: opt.parentCount + userParty.parents
        };
      }
      return opt;
    });

    setOptions(updatedOptions);
    setUserVotedOptionId(targetId);
    broadcastPollOptionsSync(updatedOptions, targetId);
  };

  const handleSelectOption = handleVote;

  const handleAddCustomRestaurant = (e: React.FormEvent) => {
    e.preventDefault();
    if (!suggestName.trim()) return;

    const newId = `custom-${Date.now()}`;
    const userTotal = userParty.players + userParty.parents;

    const newOption: MealOption = {
      id: newId,
      name: suggestName.trim(),
      type: suggestType,
      totalSeats: userTotal,
      playerCount: userParty.players,
      parentCount: userParty.parents,
      votes: 1,
      phone: suggestPhone.trim() || "(905) 555-0100",
      address: "Oakville, ON",
      isCustom: true,
      suggestedBy: suggestAuthor.trim() || "Parent"
    };

    const cleaned = options.map(opt => {
      if (opt.id === userVotedOptionId) {
        return {
          ...opt,
          votes: Math.max(0, opt.votes - 1),
          totalSeats: Math.max(0, opt.totalSeats - userTotal),
          playerCount: Math.max(0, opt.playerCount - userParty.players),
          parentCount: Math.max(0, opt.parentCount - userParty.parents)
        };
      }
      return opt;
    });
    const updatedOptions = [...cleaned, newOption];

    setOptions(updatedOptions);
    setUserVotedOptionId(newId);
    broadcastPollOptionsSync(updatedOptions, newId);
    setIsRestaurantModalOpen(false);
    setSuggestName("");
    setSuggestPhone("");
    setSuggestAuthor("");
  };

  const handleAddHotelPizzaPreset = () => {
    const pizzaId = "hotel-pizza";
    const existing = options.find(o => o.id === pizzaId);
    const userTotal = userParty.players + userParty.parents;

    if (!existing) {
      const pizzaOption: MealOption = {
        id: pizzaId,
        name: "🍕 Pizzaville Oakville (Delivered to Lobby)",
        type: "Hotel Lobby Delivery",
        totalSeats: userTotal,
        playerCount: userParty.players,
        parentCount: userParty.parents,
        votes: 1,
        phone: "(905) 844-7777",
        address: tournament.hotel.address,
        isCustom: true,
        isDelivery: true,
        suggestedBy: "Quick Pivot"
      };

      const cleaned = options.map(opt => {
        if (opt.id === userVotedOptionId) {
          return {
            ...opt,
            votes: Math.max(0, opt.votes - 1),
            totalSeats: Math.max(0, opt.totalSeats - userTotal),
            playerCount: Math.max(0, opt.playerCount - userParty.players),
            parentCount: Math.max(0, opt.parentCount - userParty.parents)
          };
        }
        return opt;
      });
      const updatedOptions = [...cleaned, pizzaOption];

      setOptions(updatedOptions);
      setUserVotedOptionId(pizzaId);
      broadcastPollOptionsSync(updatedOptions, pizzaId);
    } else {
      handleVote(pizzaId);
    }
  };

  const updatePartyCounts = (playersDelta: number, parentsDelta: number) => {
    const nextPlayers = Math.max(1, userParty.players + playersDelta);
    const nextParents = Math.max(0, userParty.parents + parentsDelta);
    const diffPlayers = nextPlayers - userParty.players;
    const diffParents = nextParents - userParty.parents;
    const diffTotal = diffPlayers + diffParents;

    setUserParty({ players: nextPlayers, parents: nextParents });

    if (userVotedOptionId && !isPollLocked) {
      const updatedOptions = options.map(opt => {
        if (opt.id !== userVotedOptionId) return opt;
        return {
          ...opt,
          totalSeats: Math.max(0, opt.totalSeats + diffTotal),
          playerCount: Math.max(0, opt.playerCount + diffPlayers),
          parentCount: Math.max(0, opt.parentCount + diffParents)
        };
      });
      setOptions(updatedOptions);
      broadcastPollOptionsSync(updatedOptions);
    }
  };

  const upvoteAlert = (id: string) => {
    setAlerts(prev => prev.map(a => a.id === id ? { ...a, upvotes: a.upvotes + 1 } : a));
  };

  const handleAddTip = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tipTitle.trim() || !tipContent.trim() || !activeModalGameId) return;

    const newAlert: VenueAlert = {
      id: Date.now().toString(),
      gameId: activeModalGameId,
      type: tipCategory,
      title: tipTitle.trim(),
      content: tipContent.trim(),
      author: tipAuthor.trim() || "Team Parent",
      upvotes: 1
    };

    setAlerts(prev => [newAlert, ...prev]);
    setActiveModalGameId(null);
    setTipTitle("");
    setTipContent("");
    setTipAuthor("");
  };

  const totalPollVotes = options.reduce((sum, o) => sum + o.votes, 0);
  const totalVotesCast = totalPollVotes;
  const highestVotes = Math.max(...options.map(o => o.votes), 0);
  const winningOption = highestVotes > 0
    ? [...options].sort((a, b) => (b.votes - a.votes) || (b.totalSeats - a.totalSeats))[0]
    : undefined;
  const winningOptionPercent =
    winningOption && totalVotesCast > 0 ? Math.round((winningOption.votes / totalVotesCast) * 100) : 0;

  const isVoterOfWinner = winningOption && userVotedOptionId === winningOption.id;
  const isJoiningWinner = userFinalAttendance === "attending" || userRsvpSeats > 0;
  const userPartyTotal = userParty.players + userParty.parents;

  // Post-lock RSVP handlers ("Count Us In" & seat stepper) — explicitly enabled even when isPollLocked === true
  const handleCountUsIn = (customSeats?: number) => {
    if (!winningOption) return;
    const targetSeats = customSeats !== undefined ? customSeats : Math.max(2, userPartyTotal);
    const deltaSeats = targetSeats - userRsvpSeats;

    setUserFinalAttendance("attending");
    setUserRsvpSeats(targetSeats);
    setIsEditingRsvp(false);

    try {
      window.localStorage.setItem(`awayday_rsvp_${slug}`, String(targetSeats));
    } catch {
      // Ignore storage errors
    }

    if (deltaSeats !== 0) {
      const updatedOptions = options.map((opt) => {
        if (opt.id !== winningOption.id) return opt;
        const baseSeats = opt.totalSeats || opt.votes * 2;
        const nextTotalSeats = Math.max(0, baseSeats + deltaSeats);
        const addPlayers = deltaSeats > 0 ? Math.min(deltaSeats, userParty.players || 1) : 0;
        const addParents = deltaSeats > 0 ? Math.max(0, deltaSeats - addPlayers) : deltaSeats;
        return {
          ...opt,
          totalSeats: nextTotalSeats,
          playerCount: Math.max(0, opt.playerCount + addPlayers),
          parentCount: Math.max(0, opt.parentCount + addParents),
        };
      });
      setOptions(updatedOptions);
      broadcastPollOptionsSync(updatedOptions);
    }
  };

  const handleAdjustRsvpSeats = (delta: number) => {
    if (!winningOption) return;
    const baseRsvp = userRsvpSeats > 0 ? userRsvpSeats : (isVoterOfWinner ? userPartyTotal : 0);
    const nextRsvp = Math.max(0, baseRsvp + delta);
    const diff = nextRsvp - baseRsvp;
    if (diff === 0) return;

    setUserRsvpSeats(nextRsvp);
    setUserFinalAttendance(nextRsvp > 0 ? "attending" : "declined");

    try {
      if (nextRsvp > 0) {
        window.localStorage.setItem(`awayday_rsvp_${slug}`, String(nextRsvp));
      } else {
        window.localStorage.removeItem(`awayday_rsvp_${slug}`);
      }
    } catch {
      // Ignore storage errors
    }

    const updatedOptions = options.map((opt) => {
      if (opt.id !== winningOption.id) return opt;
      const currentSeats = opt.totalSeats || opt.votes * 2;
      return {
        ...opt,
        totalSeats: Math.max(0, currentSeats + diff),
        parentCount: Math.max(0, opt.parentCount + diff),
      };
    });
    setOptions(updatedOptions);
    broadcastPollOptionsSync(updatedOptions);
  };

  const handleSplitOff = () => {
    if (!winningOption) return;
    const seatsToRemove = userRsvpSeats;
    setUserFinalAttendance("declined");
    setUserRsvpSeats(0);
    setIsEditingRsvp(false);

    try {
      window.localStorage.removeItem(`awayday_rsvp_${slug}`);
    } catch {
      // Ignore storage errors
    }

    if (seatsToRemove > 0) {
      const updatedOptions = options.map((opt) => {
        if (opt.id !== winningOption.id) return opt;
        const currentSeats = opt.totalSeats || opt.votes * 2;
        return {
          ...opt,
          totalSeats: Math.max(0, currentSeats - seatsToRemove),
          parentCount: Math.max(0, opt.parentCount - seatsToRemove),
        };
      });
      setOptions(updatedOptions);
      broadcastPollOptionsSync(updatedOptions);
    }
  };

  const confirmedReservationSeats = winningOption
    ? (winningOption.totalSeats || winningOption.votes * 2)
    : 0;

  const confirmedPlayers = winningOption ? winningOption.playerCount : 0;

  const confirmedParents = winningOption ? winningOption.parentCount : 0;

  const estimatedPizzas = Math.ceil(confirmedReservationSeats / 2.5);

  const handleSetMealMode = async (nextMode: "lunch" | "dinner") => {
    setManualMealMode(nextMode);

    // 1. Sync to localStorage & BroadcastChannel immediately for instant cross-tab reactivity
    try {
      window.localStorage.setItem(`awayday_meal_mode_${slug}`, nextMode);
      if (typeof window !== "undefined" && "BroadcastChannel" in window) {
        const bc = new BroadcastChannel(`awayday_sync_${slug}`);
        bc.postMessage({ type: "MEAL_MODE_CHANGED", mealMode: nextMode, mealType: nextMode });
        bc.close();
      }
    } catch {
      // Ignore local storage errors
    }

    // 2. Broadcast over active Supabase Realtime channel (`trip_${slug}`) + persist to team_trips table
    try {
      const ch = realtimeChannelRef.current || supabase.channel(`trip_${slug}`);
      await ch.send({
        type: "broadcast",
        event: "meal_mode_sync",
        payload: { mealMode: nextMode, mealType: nextMode }
      });

      const { error } = await supabase
        .from("team_trips")
        .update({ active_meal_mode: nextMode })
        .eq("share_slug", slug);

      if (error) {
        console.error("Error updating active_meal_mode:", error);
      }
    } catch (err) {
      console.error("Failed to persist meal mode to Supabase:", err);
    }
  };

  const handleToggleMealMode = async () => {
    const nextMode = isLunch ? "dinner" : "lunch";
    await handleSetMealMode(nextMode);
  };

  // Compute Travel Corridor Plan based on departureOrigin, direction, first game, and final game
  const firstGame = games[0];
  const finalGame = games[games.length - 1] || games[0];
  const firstEventArrivalMins = firstGame
    ? getArrivalCallMinutes(firstGame.tipOffMinutes, firstGame.warmupBufferMin || 30)
    : 915;
  const firstEventDayLabel = firstGame?.dayLabel || (isDemoSlug ? "Sat, Oct 24" : "Sat, Nov 21");
  const isSchedulePendingState =
    Boolean(tournament.schedulePending) ||
    games.length === 0 ||
    games.every((g) => g.isPlaceholder || /tbd|pending/i.test(g.opponent));
  const effectiveTournamentCity =
    inferCityFromContext(tournament.city || tournament.location, {
      teamName: tournament.teamName,
      venueName: tournament.primaryHub || primarySatGame?.venueName,
      venueAddress: tournament.primaryHubAddress || primarySatGame?.venueAddress,
      tournamentName: tournament.name,
    }) || "Ottawa, ON";
  const normalizeCityToken = (c?: string) => (c || "").split(",")[0].trim().toLowerCase();
  const isLocalHomeTournament =
    Boolean(normalizeCityToken(departureOrigin)) &&
    normalizeCityToken(departureOrigin) === normalizeCityToken(effectiveTournamentCity);
  const corridorDestinationVenue = hasRealHotel
    ? tournament.hotel.name
    : primarySatVenueLabel || effectiveTournamentCity || "Tournament Venue";
  const corridorDestinationAddress = hasRealHotel
    ? tournament.hotel.address
    : primarySatGame?.venueAddress || tournament.primaryHubAddress || effectiveTournamentCity || "";
  const routeDestinationQuery = (() => {
    const addr = (corridorDestinationAddress || "").trim();
    const city = (effectiveTournamentCity || "").trim();
    if (!addr || /^(tbd|away|unknown|host city)$/i.test(addr)) return city;
    const cityToken = city.split(",")[0].trim().toLowerCase();
    if (cityToken && !addr.toLowerCase().includes(cityToken)) {
      return `${addr}, ${city}`;
    }
    return addr;
  })();
  const activeTravelRouteKey = buildTravelRouteKey(departureOrigin, routeDestinationQuery);
  const matchedDynamicRoute =
    dynamicTravelRoute && dynamicTravelRoute.key === activeTravelRouteKey
      ? dynamicTravelRoute
      : null;

  useEffect(() => {
    if (
      isLoadingSheet ||
      isLocalHomeTournament ||
      !departureOrigin.trim() ||
      !routeDestinationQuery.trim() ||
      /^(host city|tbd|away|unknown)$/i.test(routeDestinationQuery.trim())
    ) {
      setIsLoadingTravelRoute(false);
      setTravelRouteError(null);
      return;
    }

    const storageKey = `awayday_travel_route_v${CORRIDOR_ROUTE_VERSION}_${activeTravelRouteKey}`;
    try {
      const cachedRaw = window.localStorage.getItem(storageKey);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw) as DynamicTravelRoutePayload;
        if (
          parsed &&
          typeof parsed.routeSummary === "string" &&
          Number.isFinite(parsed.distanceKm) &&
          parsed.distanceKm > 0 &&
          Number.isFinite(parsed.durationMinutes) &&
          parsed.durationMinutes > 0
        ) {
          setDynamicTravelRoute(
            sanitizeDynamicTravelRoute({ ...parsed, key: activeTravelRouteKey })
          );
          setIsLoadingTravelRoute(false);
          setTravelRouteError(null);
          return;
        }
      }
    } catch {
      // Ignore malformed localStorage cache
    }

    const controller = new AbortController();
    setIsLoadingTravelRoute(true);
    setTravelRouteError(null);

    (async () => {
      try {
        const res = await fetch("/api/travel-route", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            origin: departureOrigin,
            destination: routeDestinationQuery,
            destinationName: corridorDestinationVenue,
            slug,
          }),
        });
        if (!res.ok) {
          throw new Error(`Route request failed (${res.status})`);
        }
        const data = (await res.json()) as {
          success?: boolean;
          route?: DynamicTravelRoutePayload;
          error?: string;
        };
        if (controller.signal.aborted) return;
        if (data?.success && data.route) {
          const normalizedRoute: DynamicTravelRoutePayload = sanitizeDynamicTravelRoute({
            ...data.route,
            key: activeTravelRouteKey,
          });
          setDynamicTravelRoute(normalizedRoute);
          try {
            window.localStorage.setItem(storageKey, JSON.stringify(normalizedRoute));
          } catch {
            // Ignore storage quota errors
          }
        } else {
          setTravelRouteError(data?.error || "Unable to load live driving route.");
        }
      } catch (err: unknown) {
        if (controller.signal.aborted) return;
        setTravelRouteError(
          err instanceof Error ? err.message : "Unable to load live driving route."
        );
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingTravelRoute(false);
        }
      }
    })();

    return () => {
      controller.abort();
    };
  }, [
    activeTravelRouteKey,
    corridorDestinationVenue,
    departureOrigin,
    isLoadingSheet,
    isLocalHomeTournament,
    routeDestinationQuery,
    slug,
  ]);

  const corridorPlan = computeTravelCorridor(
    departureOrigin,
    effectiveTournamentCity,
    corridorDestinationVenue,
    firstEventArrivalMins,
    firstEventDayLabel,
    {
      direction: corridorDirection,
      teamHomeBase,
      finalGameTipOffMinutes: finalGame?.tipOffMinutes ?? 870,
      finalGameDayLabel: finalGame?.dayLabel || tournament.dates || (isDemoSlug ? "Sun, Oct 25" : "Tournament Day"),
      finalGameVenue: finalGame?.venueName || corridorDestinationVenue,
      destinationAddress: routeDestinationQuery || corridorDestinationAddress,
      schedulePending: isSchedulePendingState,
      dynamicRoute: matchedDynamicRoute,
    }
  );

  const activeTournamentAlerts = alerts.filter((a) => {
    if (!a?.id) return false;
    if (!isDemoSlug && DEMO_ALERT_IDS.has(a.id)) return false;
    return true;
  });
  const unreadNotificationsCount = activeTournamentAlerts.filter(
    (a) => !readNotificationIds.includes(a.id)
  ).length;

  const markAllNotificationsRead = useCallback(() => {
    if (!slug) return;
    const nextIds = Array.from(
      new Set([...readNotificationIds, ...activeTournamentAlerts.map((a) => a.id)])
    );
    setReadNotificationIds(nextIds);
    try {
      window.localStorage.setItem(
        `awayday_read_notifications_${slug}`,
        JSON.stringify(nextIds)
      );
    } catch {
      // Ignore storage errors
    }
  }, [slug, readNotificationIds, activeTournamentAlerts]);

  const syncPillMeta =
    syncStatus === "connecting"
      ? {
          label: "connecting",
          dotClass: "bg-emerald-500 animate-pulse",
        }
      : syncStatus === "offline"
        ? {
            label: "offline",
            dotClass: "bg-[#D59B42]",
          }
        : {
            label: "live",
            dotClass: "bg-emerald-500 animate-pulse",
          };

  const teamReferralSlug =
    (tournament.teamName || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") ||
    slug ||
    "test-team";
  const shareUrl = `https://awayday-omega.vercel.app/claim?ref=${encodeURIComponent(teamReferralSlug)}`;
  const shareText = `Check out AwayDay — we use it to organize our tournament schedules, arrival times, gym directions, and food stops in one mobile link: ${shareUrl}`;

  const [broadcastCopyToast, setBroadcastCopyToast] = useState<string | null>(null);
  const [quickShareToast, setQuickShareToast] = useState<string | null>(null);

  const triggerQuickShareToast = (msg: string) => {
    setQuickShareToast(msg);
    if (typeof window !== "undefined") {
      window.setTimeout(() => setQuickShareToast(null), 3000);
    }
  };

  const buildTeamShareMessage = (
    t: {
      teamName?: string;
      name?: string;
      dates?: string;
      city?: string;
      hotel?: { name?: string };
      schedulePending?: boolean;
    },
    shareUrl: string
  ): string => {
    const team = t.teamName || "Our Team";
    const tourney = t.name || "Away Weekend";
    const dates = t.dates || "Upcoming";
    const location = t.city || t.hotel?.name || "Tournament Venue";
    const hotelLine =
      t.hotel?.name && location !== t.hotel.name ? `\n🏨 Hotel: ${t.hotel.name}` : "";

    if (t.schedulePending) {
      return `🏀 ${team} – ${tourney} (${dates})\n📍 Location: ${location}${hotelLine}\n\nHere is our live AwayDay run-sheet. Hotel details and GPS directions are locked. Game times and court arrivals will sync here automatically once released:\n👉 ${shareUrl}`;
    }

    return `🏀 ${team} – ${tourney} (${dates})\n📍 Location: ${location}${hotelLine}\n\nHere is our live AwayDay run-sheet with gym arrival buffers, schedule, and team dining:\n👉 ${shareUrl}`;
  };

  const handlePassToMyTeam = async () => {
    const cleanUrl = getCleanTeamUrl();
    if (!cleanUrl) return;
    const fullMessage = buildTeamShareMessage(tournament, cleanUrl);
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({
          title: `${tournament.teamName || "Team"} – ${tournament.name || "AwayDay"}`,
          text: fullMessage,
        });
        triggerQuickShareToast("Shared team run-sheet!");
        return;
      }
    } catch (err: any) {
      if (err?.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(fullMessage);
      triggerQuickShareToast("Copied team run-sheet message!");
    } catch {
      // Ignore clipboard error
    }
  };

  const handleShareWithAnotherSquad = async () => {
    if (typeof window === "undefined") return;
    const homeUrl = `${window.location.origin}/?new=1`;
    const pitchCopy =
      "Check out AwayDay — we use it to organize our tournament schedules, arrival times, gym directions, and food stops in one mobile link:";
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({
          title: "AwayDay — Team Tournament Planner",
          text: pitchCopy,
          url: homeUrl,
        });
        triggerQuickShareToast("Copied AwayDay invite link!");
        return;
      }
    } catch (err: any) {
      if (err?.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(`${pitchCopy} ${homeUrl}`);
      triggerQuickShareToast("Copied AwayDay invite link!");
    } catch {
      // Ignore clipboard error
    }
  };

  const formatSquadPillLabel = (raw?: string): string => {
    let label = (raw || "").trim();
    if (!label) return "My Team";
    label = label
      .replace(/\s*\/\s*Grade\s*\d+.*$/i, "")
      .replace(/\s+\b(?:Varsity|Junior|Senior|Jr\.?|Sr\.?)?\s*(?:Boys|Girls|Co-?ed)\b.*$/i, "")
      .replace(/\s+\bDivision\s*[A-Z0-9]+\b.*$/i, "")
      .trim();
    return label || (raw || "").trim();
  };

  const getCleanTeamUrl = () => {
    if (typeof window === "undefined") return "";
    return `${window.location.origin}/t/${slug}`;
  };

  const getShareBroadcastText = () => {
    return buildTeamShareMessage(tournament, getCleanTeamUrl());
  };

  const handleCopyBroadcast = async () => {
    try {
      await navigator.clipboard.writeText(getShareBroadcastText());
      setBroadcastCopyToast("Copied to clipboard! Ready to paste into TeamSnap/chat");
      window.setTimeout(() => setBroadcastCopyToast(null), 3000);
    } catch (err) {
      console.error("Failed to copy broadcast text:", err);
    }
  };

  const handleShareCoAdminAccess = async () => {
    if (typeof window === "undefined" || !slug || isSharingCoAdmin) return;
    setIsSharingCoAdmin(true);
    try {
      let adminKey = cachedAdminKeyRef.current;
      if (!adminKey) {
        const res = await fetch(
          `/api/tournaments/${encodeURIComponent(slug)}/admin-key`,
          { cache: "no-store" }
        );
        if (res.ok) {
          const data = await res.json().catch(() => null);
          if (data?.adminKey) {
            adminKey = String(data.adminKey);
            cachedAdminKeyRef.current = adminKey;
          }
        }
      }
      if (!adminKey) {
        setCoAdminShareToast("Could not generate Co-Admin link — try again.");
        window.setTimeout(() => setCoAdminShareToast(null), 3500);
        return;
      }

      const inviteUrl = `${window.location.origin}/t/${encodeURIComponent(slug)}?admin=${encodeURIComponent(adminKey)}`;
      const teamLabel = (tournament.teamName || "Our Team").trim();
      const tourneyLabel = (tournament.name || "AwayDay Run-Sheet").trim();
      const inviteMessage = `Tap to unlock Manager Tools for ${teamLabel} – ${tourneyLabel}:\n${inviteUrl}`;

      try {
        if (typeof navigator !== "undefined" && navigator.share) {
          await navigator.share({
            title: `Co-Admin Invite • ${teamLabel}`,
            text: `Tap to unlock Manager Tools for ${teamLabel} – ${tourneyLabel}`,
            url: inviteUrl,
          });
          setCoAdminShareToast("Co-Admin invite shared!");
          window.setTimeout(() => setCoAdminShareToast(null), 3500);
          return;
        }
      } catch (err: any) {
        if (err?.name === "AbortError") return;
      }

      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(inviteMessage);
        setCoAdminShareToast("Co-Admin invite link copied!");
        window.setTimeout(() => setCoAdminShareToast(null), 3500);
      }
    } catch {
      setCoAdminShareToast("Could not copy Co-Admin link.");
      window.setTimeout(() => setCoAdminShareToast(null), 3500);
    } finally {
      setIsSharingCoAdmin(false);
    }
  };

  const handleShareToSquad = async () => {
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        const cleanUrl = getCleanTeamUrl();
        const fullMessage = buildTeamShareMessage(tournament, cleanUrl);
        await navigator.share({
          title: `${tournament.teamName || "Team"} – ${tournament.name || "AwayDay"}`,
          text: fullMessage,
        });
        return;
      }
    } catch (err: any) {
      if (err?.name === "AbortError") return;
    }
    await handleCopyBroadcast();
  };

  if (isLoadingSheet && !isDemoSlug) {
    return (
      <div className="min-h-screen font-sans bg-[#F8F7F3] text-[#1D2935] flex flex-col items-center justify-center px-4">
        <div className="bg-white rounded-[26px] border-[1.5px] border-[#CFC7B8] shadow-[0_2px_0_0_rgba(15,30,54,0.08)] p-6 max-w-sm w-full text-center space-y-3">
          <Loader2 className="w-6 h-6 text-[#0F2942] animate-spin mx-auto" />
          <p className="text-sm font-black text-[#0B192C]">Loading AwayDay Run-Sheet...</p>
          <p className="text-xs font-medium text-[#5C6B7B]">Syncing games, gyms, and team logistics</p>
        </div>
      </div>
    );
  }

  if (sheetNotFound && !isDemoSlug) {
    return (
      <div className="min-h-screen font-sans bg-[#F8F7F3] text-[#1D2935] flex flex-col items-center justify-center px-4">
        <div className="bg-white rounded-[26px] border-[1.5px] border-[#CFC7B8] shadow-[0_2px_0_0_rgba(15,30,54,0.08)] p-6 max-w-sm w-full text-center space-y-4">
          <div className="text-2xl font-black italic tracking-tight text-[#0B192C]">
            Away<span className="text-[#D59B42]">Day.</span>
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-black text-[#0B192C]">Run-sheet not found</h1>
            <p className="text-xs font-medium text-[#5C6B7B]">
              This tournament link hasn&apos;t been saved yet or was deleted.
            </p>
          </div>
          <a
            href="/claim"
            className="inline-flex items-center justify-center w-full min-h-[44px] rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-sm border border-emerald-500 transition-colors px-4 py-2.5"
          >
            + Create New Run Sheet
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="stadium-canvas font-sans bg-[#F8F7F3] text-[#1D2935] w-full overflow-x-hidden pb-28">
      {/* Top Application Header */}
      <header className="sticky top-0 z-30 bg-[#F8F7F3]/90 backdrop-blur-md px-4 py-3">
        <div className="overflow-x-hidden w-full max-w-md mx-auto">
          {/* Top Row: AwayDay. Logo on Left, LIVE SYNC + Notification Bell on Right */}
          <div className="flex items-center justify-between w-full">
            <button
              type="button"
              onClick={() => {
                setActiveTab("schedule");
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              className="flex items-baseline select-none tracking-tight shrink-0 cursor-pointer"
              aria-label="Back to top of Schedule"
            >
              <span className="text-xl font-black italic tracking-tight text-[#0B192C]">
                Away<span className="text-[#C2A26F]">Day.</span>
              </span>
            </button>
            <div className="flex items-center gap-2">
              {isOffline ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200/80 select-none pointer-events-none"
                >
                  <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-[#D59B42]" />
                  <span className="whitespace-nowrap text-[10px] sm:text-[11px] font-bold text-amber-800">
                    Offline • Showing last saved sheet
                  </span>
                </div>
              ) : (
                <button
                  type="button"
                  role="status"
                  aria-live="polite"
                  onClick={() => syncLatestRunSheet({ manual: true })}
                  disabled={isManualSyncing}
                  title="Tap to refresh latest schedule"
                  className="flex items-center gap-1.5 px-2 py-1 rounded-full hover:bg-white/80 active:scale-[0.97] border border-transparent hover:border-[#E9E5DE] transition-all cursor-pointer select-none"
                >
                  {isManualSyncing ? (
                    <Loader2 className="w-3 h-3 text-emerald-600 animate-spin shrink-0" aria-hidden="true" />
                  ) : (
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${syncPillMeta.dotClass}`} />
                  )}
                  <span className="whitespace-nowrap text-[11px] font-medium text-slate-600 tabular-nums">
                    {isManualSyncing
                      ? "Syncing…"
                      : lastSyncedAt
                        ? `Synced at ${formatSyncClock(lastSyncedAt)}`
                        : syncPillMeta.label}
                  </span>
                </button>
              )}
              <button
                type="button"
                aria-label="Notifications and hub tips"
                aria-expanded={isNotificationsOpen}
                onClick={() => {
                  setIsNotificationsOpen((prev) => {
                    const next = !prev;
                    if (next) {
                      markAllNotificationsRead();
                    }
                    return next;
                  });
                }}
                className="w-8 h-8 rounded-full bg-white border border-[#E9E5DE] shadow-xs flex items-center justify-center relative text-[#1D2935] cursor-pointer hover:bg-slate-50 transition-colors shrink-0"
              >
                <Bell className="w-4 h-4" aria-hidden="true" />
                {unreadNotificationsCount > 0 && (
                  <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[#C2A26F]" />
                )}
              </button>
            </div>
          </div>

          {isNotificationsOpen && (
            <div className="w-full mt-2 bg-white border border-[#CFC7B8] rounded-2xl p-3 shadow-md space-y-2 animate-in fade-in-50 slide-in-from-top-1 duration-150">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <span className="text-[11px] font-black uppercase tracking-wider text-[#0F1E36]">
                  Notifications ({activeTournamentAlerts.length})
                </span>
                <div className="flex items-center gap-2">
                  {unreadNotificationsCount > 0 && (
                    <button
                      type="button"
                      onClick={markAllNotificationsRead}
                      className="text-[11px] font-bold text-[#0F1E36] hover:underline cursor-pointer"
                    >
                      Mark all as read
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsNotificationsOpen(false)}
                    aria-label="Close notifications"
                    className="p-1 rounded-lg text-slate-400 hover:text-[#0F1E36] hover:bg-slate-100 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
              {activeTournamentAlerts.length === 0 ? (
                <p className="text-xs text-slate-500 font-medium py-2 text-center">
                  No new updates for this tournament yet.
                </p>
              ) : (
                <div className="space-y-1.5 max-h-56 overflow-y-auto">
                  {activeTournamentAlerts.map((alert) => (
                    <button
                      key={alert.id}
                      type="button"
                      onClick={() => {
                        setIsNotificationsOpen(false);
                        if (activeTab !== "schedule") {
                          setActiveTab("schedule");
                        }
                        window.setTimeout(() => {
                          const el =
                            document.getElementById(`game-card-${alert.gameId}`) ||
                            document.getElementById("section-hub-tips") ||
                            document.getElementById("section-games");
                          el?.scrollIntoView({ behavior: "smooth", block: "center" });
                        }, 60);
                      }}
                      className="w-full text-left p-2.5 rounded-xl bg-[#F7F6F2] hover:bg-[#EFEFEA] border border-[#E6E0D6] transition-colors cursor-pointer"
                    >
                      <div className="text-xs font-bold text-[#0F1E36]">{alert.title}</div>
                      <div className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                        {alert.content}
                      </div>
                      <div className="text-[10px] text-slate-400 font-semibold mt-1">
                        {alert.author}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      <main className="max-w-md mx-auto w-full px-3 sm:px-4 pb-32 pt-1">
        {scheduleUpdateBanner && (
          <div
            role="status"
            aria-live="polite"
            className="mb-3 rounded-2xl bg-[#0F1E36] text-white border border-[#1E3A5F] px-3.5 py-2.5 shadow-sm flex items-start justify-between gap-2.5 animate-in fade-in-50 slide-in-from-top-1 duration-200"
          >
            <div className="flex items-start gap-2 min-w-0">
              <span className="mt-0.5 p-1 rounded-lg bg-[#D59B42]/20 text-[#F4D06F] shrink-0">
                <Bell className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-black uppercase tracking-wider text-[#F4D06F]">
                    Schedule Updated
                  </span>
                  <span className="text-[10px] font-semibold text-slate-300 tabular-nums">
                    • {scheduleUpdateBanner.updatedAt}
                  </span>
                </div>
                <p className="text-xs font-semibold text-white/95 leading-snug mt-0.5">
                  {scheduleUpdateBanner.summary}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setScheduleUpdateBanner(null)}
              aria-label="Dismiss schedule update banner"
              className="p-1 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
        {activeTab === "schedule" && (
          <div key="schedule" className="animate-in fade-in-50 duration-200 ease-out">
        {unifiedActiveTournaments.length > 1 && (
          <section aria-label="My Teams" className="mb-3">
            <div className="flex items-center justify-between px-1 mb-1.5">
              <span className="text-[10px] font-black uppercase tracking-wider text-[#5C6B7B]">
                My Teams
              </span>
              <span className="text-[10px] font-bold text-[#5C6B7B]">
                {unifiedActiveTournaments.length} Teams
              </span>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {unifiedActiveTournaments.map((sheet) => {
                const isActive = sheet.slug === slug;
                const resolvedSheetCity =
                  inferCityFromContext(sheet.city, {
                    teamName: sheet.teamName,
                    tournamentName: sheet.name,
                  }) || sheet.city;
                const shortCity =
                  resolvedSheetCity && !/^host\s*city$/i.test(resolvedSheetCity.trim())
                    ? resolvedSheetCity.split(",")[0].trim()
                    : "";
                return (
                  <button
                    key={sheet.slug}
                    type="button"
                    onClick={() => {
                      if (!isActive) {
                        const targetIsManaged = hasStoredAdminSlug(sheet.slug);
                        router.push(`/t/${encodeURIComponent(sheet.slug)}${targetIsManaged ? "/manage" : ""}`);
                      }
                    }}
                    className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold border-[1.5px] transition-all cursor-pointer active:scale-[0.98] flex items-center gap-1.5 ${
                      isActive
                        ? "bg-[#0F1E36] text-white border-[#0F1E36] shadow-[0_2px_0_0_rgba(15,30,54,0.2)]"
                        : "bg-white hover:bg-[#F7F6F2] text-[#0F1E36] border-[#CFC7B8] shadow-[0_2px_0_0_rgba(15,30,54,0.06)]"
                    }`}
                  >
                    <span className="truncate max-w-[185px]">{formatSquadPillLabel(sheet.teamName || sheet.name)}</span>
                    {shortCity && (
                      <span className={`text-[10px] font-semibold ${isActive ? "text-slate-300" : "text-[#5C6B7B]"}`}>
                        • {shortCity}
                      </span>
                    )}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setAddSquadError(null);
                  setShowSquadModal(true);
                }}
                className="shrink-0 rounded-full px-3 py-1.5 text-xs font-bold bg-[#F7F6F2] hover:bg-[#EFEFEA] text-[#0F1E36] border-[1.5px] border-[#CFC7B8] transition-colors cursor-pointer inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Add Team</span>
              </button>
            </div>
          </section>
        )}

        {/* Tournament Header Card ("YOUR NEXT AWAY DAY") */}
        <section className="bg-white rounded-[26px] p-4 border-[1.5px] border-[#CFC7B8] shadow-[0_2px_0_0_rgba(15,30,54,0.08)] mb-3">
          <div className="flex items-center gap-3.5">
            {/* Left: Vintage collegiate city badge */}
            <VintageCityBadge
              city={
                inferCityFromContext(tournament.city || tournament.location, {
                  teamName: tournament.teamName,
                  venueName: tournament.primaryHub || games[0]?.venueName,
                  venueAddress: tournament.primaryHubAddress || games[0]?.venueAddress,
                  tournamentName: tournament.name,
                }) ||
                tournament.city ||
                tournament.location
              }
            />

            {/* Right: Tournament metadata & Manager Tools trigger */}
            <div className="flex-1 min-w-0">
              <div className="text-[11px] font-black tracking-wider text-slate-500 uppercase">
                YOUR NEXT AWAY DAY
              </div>
              <div className="flex items-start justify-between gap-2 mt-0.5">
                <h1 className="text-base font-extrabold text-[#0B192C] leading-tight line-clamp-3">
                  {(() => {
                    let displayTitle = (tournament.name || "").replace(/\s+/g, " ").trim();
                    if (/schedule\s*analysis|combined\s*pool|note\s*:/i.test(displayTitle) || displayTitle.length > 70) {
                      displayTitle = displayTitle
                        .replace(/\s*(?:[–-]\s*)?(?:Schedule Analysis|Combined Pool|Note\s*:).*$/i, "")
                        .trim();
                      if (displayTitle.length > 70) {
                        const sep = displayTitle.match(/^(.{4,65}?)\s+[–-]\s+/);
                        if (sep?.[1]) {
                          displayTitle = sep[1].trim();
                        } else {
                          displayTitle = `${displayTitle.slice(0, 67).trim()}...`;
                        }
                      }
                    }
                    return displayTitle;
                  })()}
                </h1>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => setIsManagerToolsOpen((prev) => !prev)}
                    aria-expanded={isManagerToolsOpen}
                    className="shrink-0 flex items-center gap-1 px-2 py-0.5 rounded-lg border border-[#D1D5DB] bg-[#EFEFEA] hover:bg-[#E5E5DF] text-[#0B192C] text-[10px] font-black leading-tight text-left transition-colors cursor-pointer"
                  >
                    <Settings className="w-3 h-3 shrink-0 text-[#0B192C]" aria-hidden="true" />
                    <span>
                      MANAGER
                      <br />
                      TOOLS
                    </span>
                  </button>
                )}
              </div>

              {(() => {
                const firstRealGame = games.find((g) => !g.isPlaceholder) || games[0];
                const headerHubName = (tournament.primaryHub || firstRealGame?.venueName || "").trim();
                const headerHubAddress = (tournament.primaryHubAddress || firstRealGame?.venueAddress || "").trim();
                const hasDistinctAddress =
                  Boolean(headerHubAddress) &&
                  !/^(tbd|away|pending)$/i.test(headerHubAddress) &&
                  headerHubAddress.toLowerCase() !== headerHubName.toLowerCase();
                let headerLocationLabel = effectiveTournamentCity || "";
                if (headerHubName && hasDistinctAddress) {
                  headerLocationLabel = headerHubAddress.toLowerCase().includes(headerHubName.toLowerCase())
                    ? headerHubAddress
                    : `${headerHubName} • ${headerHubAddress}`;
                } else if (hasDistinctAddress) {
                  headerLocationLabel = headerHubAddress;
                } else if (headerHubName) {
                  headerLocationLabel = effectiveTournamentCity && !headerHubName.toLowerCase().includes(effectiveTournamentCity.toLowerCase())
                    ? `${headerHubName} • ${effectiveTournamentCity}`
                    : headerHubName;
                }
                const headerMapsQuery = headerHubAddress || headerLocationLabel || effectiveTournamentCity;
                return (
                  <a
                    href={getMapsUrl(headerMapsQuery)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-start gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#0F2942] transition-colors mt-1"
                  >
                    <svg
                      aria-hidden="true"
                      className="w-3.5 h-3.5 text-[#0F2942] fill-current shrink-0 mt-0.5"
                      viewBox="0 0 24 24"
                    >
                      <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
                    </svg>
                    <span className="leading-snug break-words">{headerLocationLabel}</span>
                  </a>
                );
              })()}

              <div className="flex items-center gap-1.5 text-xs font-medium text-[#5C6B7B] mt-0.5">
                <CalendarDays className="w-3.5 h-3.5 text-[#0F2942] shrink-0" aria-hidden="true" />
                <span>{tournament.dates}</span>
              </div>
            </div>
          </div>

          {isAdmin && isManagerToolsOpen && (
            <div className="mt-3 pt-2.5 border-t border-[#DCE1E7] space-y-3">
              {/* Share Run-Sheet with Team */}
              <div className="rounded-2xl bg-[#F7F6F2] border border-[#DCE1E7] p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black uppercase tracking-wider text-[#0B192C]">
                    📢 Share Run-Sheet with Team
                  </span>
                  <span className="text-[10px] text-slate-500 font-mono">Read-Only</span>
                </div>
                <p className="text-xs text-[#5A6E7C]">
                  Send this clean, read-only link to parents and players.
                </p>
                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={handleShareToSquad}
                    className="py-2 px-3 rounded-xl bg-[#0B192C] hover:bg-[#132843] text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <span>📤 Share with Team</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyBroadcast}
                    className="py-2 px-3 rounded-xl bg-[#F0EFE6] hover:bg-[#E5E3D7] border-[1.5px] border-[#0B192C] text-[#0B192C] font-black text-xs flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <span>📋 Copy Team Text</span>
                  </button>
                </div>
                {broadcastCopyToast && (
                  <div className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 text-center">
                    ✓ {broadcastCopyToast}
                  </div>
                )}
                <div className="pt-2 mt-1 border-t border-[#E4DEC9] space-y-1.5">
                  <button
                    type="button"
                    onClick={handleShareCoAdminAccess}
                    disabled={isSharingCoAdmin}
                    className="w-full py-2 px-3 rounded-xl bg-white hover:bg-[#EFECE6] border-[1.5px] border-[#CFC7B8] text-[#0F1E36] font-bold text-xs flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    <Shield className="w-3.5 h-3.5 text-[#0F1E36]" aria-hidden="true" />
                    <span>{isSharingCoAdmin ? "Preparing Invite…" : "Share Co-Admin Access"}</span>
                  </button>
                  <p className="text-[10px] text-[#5A6E7C] text-center">
                    Unlocks Manager Tools for another coach or team manager (link auto-cleans after opening).
                  </p>
                  {coAdminShareToast && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 text-center"
                    >
                      ✓ {coAdminShareToast}
                    </div>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setIngestModalMode("update");
                  setParsedPreviewGames(null);
                  setIngestError(null);
                  setIsIngestModalOpen(true);
                }}
                className="w-full flex flex-col items-center justify-center gap-0.5 px-4 py-2.5 rounded-xl bg-[#0F2942] text-white text-xs font-bold cursor-pointer hover:bg-[#1A3D5D] transition-colors text-center"
              >
                <span>
                  {isAnalyzingScreenshots
                    ? "⏳ Analyzing Schedule..."
                    : !isSchedulePendingState && games.length > 0
                      ? "🔄 Update / Add Schedule Info"
                      : "📄 Upload Schedule When Released"}
                </span>
                {!isSchedulePendingState && games.length > 0 && !isAnalyzingScreenshots && (
                  <span className="text-[10px] font-medium text-slate-300">
                    Paste a coach text or drop bracket/court screenshots to update this live sheet
                  </span>
                )}
              </button>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Manager Actions
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIngestModalMode("create");
                      setNewSheetName("");
                      setPendingCreateMeta(null);
                      setParsedPreviewGames(null);
                      setIngestError(null);
                      setIsIngestModalOpen(true);
                    }}
                    className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold shadow-sm border border-emerald-500 transition-colors text-xs px-3 py-1.5 rounded-full cursor-pointer"
                  >
                    + Create New Run Sheet
                  </button>
                </div>
              </div>

              <div className="pt-4 mt-4 border-t border-slate-200 space-y-3">
                {selectedVaultTournament ? (
                  <div className="rounded-2xl border border-[#DCE1E7] bg-[#F7F6F2] p-3.5 space-y-3">
                    <button
                      type="button"
                      onClick={() => setSelectedVaultTournament(null)}
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0F2942] hover:text-[#0B192C] cursor-pointer"
                    >
                      <span>← Back to Vault</span>
                    </button>

                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="shrink-0 inline-flex items-center justify-center w-8 h-6 rounded-md bg-[#0B192C] text-[#F9F7F1] text-[10px] font-black tracking-wider">
                          {getCityTriCode(selectedVaultTournament.city).code}
                        </span>
                        <h4 className="text-sm font-black text-[#0B192C] truncate">
                          {selectedVaultTournament.name}
                        </h4>
                      </div>
                      <p className="text-xs font-medium text-[#5C6B7B]">
                        {selectedVaultTournament.city} • {selectedVaultTournament.dates}
                      </p>
                    </div>

                    {selectedVaultTournament.slug !== slug ? (
                      <button
                        type="button"
                        onClick={async () => {
                          if (selectedVaultTournament.is_archived) {
                            await handleArchiveTournament(selectedVaultTournament.slug, false);
                          }
                          window.location.href = `/t/${selectedVaultTournament.slug}?admin=true&openTools=true`;
                        }}
                        className="w-full py-2.5 px-3 rounded-xl bg-[#0B192C] hover:bg-[#132843] text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-all cursor-pointer"
                      >
                        <span>⭐ Make Current &amp; Open Sheet</span>
                      </button>
                    ) : (
                      <div className="w-full py-2 px-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 font-black text-xs flex items-center justify-center">
                        Currently Viewing
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          handleArchiveTournament(
                            selectedVaultTournament.slug,
                            !selectedVaultTournament.is_archived
                          )
                        }
                        className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 active:scale-[0.98] transition-all cursor-pointer"
                      >
                        <span>
                          {selectedVaultTournament.is_archived ? "📤 Unarchive" : "🗄️ Archive"}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteVaultTournament(selectedVaultTournament)}
                        className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-red-200 bg-red-50/70 hover:bg-red-100/70 text-xs font-bold text-red-600 active:scale-[0.98] transition-all cursor-pointer"
                      >
                        <span>🗑️ Delete</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-black uppercase tracking-wider text-slate-400">
                        Active Tournaments ({unifiedActiveTournaments.length})
                      </div>
                      <div className="space-y-1.5">
                        {unifiedActiveTournaments.map((t) => {
                          const tri = getCityTriCode(t.city);
                          const isCurrent = t.slug === slug;
                          return (
                            <div
                              key={t.slug}
                              className={`w-full flex items-center justify-between gap-1.5 px-3 py-2 rounded-xl border text-xs transition-all ${
                                isCurrent
                                  ? "border-[#0B192C] bg-[#F7F6F2] font-bold text-[#0B192C]"
                                  : "border-slate-200 bg-white hover:bg-slate-50 text-[#1D2935]"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (t.slug !== slug) {
                                    window.localStorage.setItem("awayday_active_slug", t.slug);
                                    router.push(`/t/${t.slug}?admin=true`);
                                  } else {
                                    setSelectedVaultTournament(t);
                                  }
                                }}
                                className="flex-1 min-w-0 text-left flex items-center gap-2.5 cursor-pointer"
                              >
                                <span className="shrink-0 inline-flex items-center justify-center w-8 h-6 rounded-md bg-[#0B192C] text-[#F9F7F1] text-[10px] font-black tracking-wider">
                                  {tri.code}
                                </span>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-bold text-[#0B192C] truncate">{t.name}</span>
                                    {isCurrent && (
                                      <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 shrink-0">
                                        Current
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[11px] text-slate-500 font-medium block truncate">
                                    {t.dates} • {tri.full}
                                  </span>
                                </div>
                              </button>
                              <div className="flex items-center gap-1 shrink-0">
                                {pendingDeleteSlug === t.slug ? (
                                  <div className="flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">
                                    <span className="text-[10px] font-bold text-rose-700">Delete permanently?</span>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleDeleteVaultTournament(t, true);
                                      }}
                                      className="rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold px-1.5 py-0.5 cursor-pointer"
                                    >
                                      Yes
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setPendingDeleteSlug(null);
                                      }}
                                      className="rounded bg-white border border-slate-200 text-slate-600 text-[10px] font-bold px-1.5 py-0.5 cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <>
                                    {isCurrent ? (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleRemoveVaultTournamentFromDevice(t);
                                        }}
                                        className="rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[#0B192C] text-[10px] font-bold px-2 py-1 transition-colors cursor-pointer"
                                      >
                                        Archive Tournament
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleRemoveVaultTournamentFromDevice(t);
                                        }}
                                        aria-label={`Archive ${t.name}`}
                                        title={`Archive ${t.name}`}
                                        className="p-2 rounded-lg text-slate-400 hover:text-amber-700 hover:bg-amber-50 transition-colors cursor-pointer"
                                      >
                                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setPendingDeleteSlug(t.slug);
                                      }}
                                      aria-label={`Delete ${t.name}`}
                                      title={`Permanently delete ${t.name}`}
                                      className="p-1.5 rounded-lg text-rose-500 hover:text-rose-700 hover:bg-rose-50 border border-rose-200/70 transition-colors cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <button
                        type="button"
                        onClick={handleCopyWorkspaceSyncLink}
                        className="w-full min-h-[38px] mt-1.5 rounded-xl bg-[#F7F6F2] hover:bg-[#EFEFEA] border border-[#CFC7B8] text-[#0F1E36] text-xs font-bold px-3 py-2 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        {syncLinkCopied ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                            <span>Sync link copied!</span>
                          </>
                        ) : (
                          <>
                            <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Copy Sync Link for Mobile/Desktop</span>
                          </>
                        )}
                      </button>
                      {!isStandalonePwa && (
                        <button
                          type="button"
                          onClick={handleAddToHomeScreen}
                          className="w-full min-h-[38px] mt-1.5 rounded-xl bg-[#0F1E36] hover:bg-[#1A365D] text-white text-xs font-bold px-3 py-2 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Add to Home Screen</span>
                        </button>
                      )}
                      {!isDemoSlug && (
                        <button
                          type="button"
                          onClick={handleManualCloudSync}
                          disabled={cloudSyncStatus === "syncing"}
                          className="w-full min-h-[38px] mt-1.5 rounded-xl bg-white hover:bg-slate-50 border border-[#CFC7B8] text-[#0F1E36] text-xs font-bold px-3 py-2 flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                        >
                          {cloudSyncStatus === "syncing" ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                              <span>Syncing Sheet to Cloud...</span>
                            </>
                          ) : cloudSyncStatus === "synced" ? (
                            <>
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                              <span>Synced to Cloud!</span>
                            </>
                          ) : cloudSyncStatus === "error" ? (
                            <span>Sync failed — Retry</span>
                          ) : (
                            <span>Sync Sheet to Cloud</span>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleToggleManagerPreview}
                        className="w-full min-h-[36px] mt-1.5 rounded-xl bg-[#FAF8F5] hover:bg-[#EFECE6] border border-[#E2DCD0] text-slate-600 text-xs font-semibold px-3 py-1.5 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <span>Exit Manager View (Preview Parent View)</span>
                      </button>
                      {!isDemoSlug && (
                        <button
                          type="button"
                          onClick={() =>
                            handleDeleteVaultTournament({
                              slug,
                              name: tournament.name || slug,
                              city: tournament.city || "",
                              dates: tournament.dates || "",
                              is_archived: false,
                              created_at: new Date().toISOString(),
                            })
                          }
                          className="w-full min-h-[36px] mt-1.5 rounded-xl bg-rose-50/70 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold px-3 py-1.5 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Delete Run-Sheet</span>
                        </button>
                      )}
                      {(() => {
                        const savedSlugSet = new Set(unifiedActiveTournaments.map((s) => s.slug));
                        const mergedBySlug = new Map<
                          string,
                          { slug: string; name: string; teamName: string; city: string; dates: string }
                        >();
                        for (const item of recentCloudSheets) {
                          if (item?.slug) mergedBySlug.set(item.slug, item);
                        }
                        for (const v of archivedVaultTournaments) {
                          if (v?.slug && !mergedBySlug.has(v.slug)) {
                            mergedBySlug.set(v.slug, {
                              slug: v.slug,
                              name: v.name,
                              teamName: "My Team",
                              city: v.city,
                              dates: v.dates,
                            });
                          }
                        }
                        if (typeof window !== "undefined") {
                          try {
                            const rawMeta = window.localStorage.getItem("awayday_archived_meta");
                            const parsedMeta = rawMeta ? JSON.parse(rawMeta) : null;
                            if (parsedMeta && typeof parsedMeta === "object") {
                              for (const m of Object.values(parsedMeta) as any[]) {
                                if (m?.slug && !mergedBySlug.has(m.slug)) {
                                  mergedBySlug.set(m.slug, {
                                    slug: m.slug,
                                    name: m.name || "Tournament Run-Sheet",
                                    teamName: m.teamName || "My Team",
                                    city: m.city || "Host City",
                                    dates: m.dates || "",
                                  });
                                }
                              }
                            }
                            const deletedSet = getDeletedSlugsSet();
                            const rawArchived = window.localStorage.getItem("awayday_archived_slugs");
                            const parsedArchived = rawArchived ? JSON.parse(rawArchived) || {} : {};
                            const seededRestoreList = [
                              {
                                slug: "cybl-mississauga-ottawa-elite-u16",
                                name: "CYBL Session #1 - Mississauga",
                                teamName: "Ottawa Elite U16",
                                city: "Mississauga, ON",
                                dates: "Nov 21–22, 2026",
                              },
                            ];
                            for (const seed of seededRestoreList) {
                              if (
                                (deletedSet.has(seed.slug) || parsedArchived[seed.slug]) &&
                                !mergedBySlug.has(seed.slug)
                              ) {
                                mergedBySlug.set(seed.slug, seed);
                              }
                            }
                          } catch {
                            // Ignore storage parse errors
                          }
                        }
                        const restorable = Array.from(mergedBySlug.values()).filter(
                          (item) => item.slug !== slug && !savedSlugSet.has(item.slug)
                        );
                        if (restorable.length === 0) return null;
                        return (
                          <div className="pt-2 mt-2 border-t border-slate-100 space-y-1.5">
                            <div className="text-[11px] font-black uppercase tracking-wider text-slate-400">
                              Restore Saved Run-Sheets ({restorable.length})
                            </div>
                            <div className="space-y-1.5 max-h-44 overflow-y-auto">
                              {restorable.map((item) => (
                                <div
                                  key={item.slug}
                                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                                >
                                  <div className="min-w-0">
                                    <div className="font-bold text-[#0F1E36] truncate">
                                      {item.name}
                                    </div>
                                    <div className="text-[11px] text-slate-500 font-medium truncate">
                                      {item.teamName} • {item.city}
                                    </div>
                                  </div>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => handleRestoreCloudSheet(item)}
                                      className="shrink-0 rounded-lg bg-[#0F1E36] hover:bg-[#1A365D] text-white text-[11px] font-bold px-2.5 py-1 transition-colors cursor-pointer"
                                    >
                                      Restore
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handlePermanentDeleteCloudSheet(item)}
                                      aria-label={`Permanently delete ${item.name}`}
                                      title="Permanently delete from cloud"
                                      className="p-1.5 rounded-lg text-rose-500 hover:text-rose-700 hover:bg-rose-50 border border-rose-200/80 transition-colors cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    {archivedVaultTournaments.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-slate-100">
                        <div className="text-[11px] font-black uppercase tracking-wider text-slate-400">
                          Past / Archived AwayDays ({archivedVaultTournaments.length})
                        </div>
                        <div className="space-y-1.5">
                          {archivedVaultTournaments.map((t) => {
                            const tri = getCityTriCode(t.city);
                            const isCurrent = t.slug === slug;
                            return (
                              <div
                                key={t.slug}
                                className="w-full flex items-center justify-between gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-100/70 text-xs text-slate-600 transition-all"
                              >
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSelectedVaultTournament(t);
                                  }}
                                  className="flex-1 min-w-0 text-left flex items-center gap-2.5 cursor-pointer"
                                >
                                  <span className="shrink-0 inline-flex items-center justify-center w-8 h-6 rounded-md bg-slate-200 text-slate-700 text-[10px] font-black tracking-wider">
                                    {tri.code}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                      <span className="font-bold text-slate-700 truncate">{t.name}</span>
                                      {isCurrent && (
                                        <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 shrink-0">
                                          Current
                                        </span>
                                      )}
                                    </div>
                                    <span className="text-[11px] text-slate-400 font-medium block truncate">
                                      {t.dates} • {tri.full}
                                    </span>
                                  </div>
                                </button>
                                <div className="flex items-center shrink-0">
                                  {!isCurrent && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleRemoveVaultTournamentFromDevice(t);
                                      }}
                                      aria-label={`Remove ${t.name}`}
                                      title={`Remove ${t.name}`}
                                      className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                                    >
                                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </section>

        {/* Active Hero Game Card, Unified Hub Tips & Following Game Preview */}
        {(() => {
          const isSchedulePending =
            Boolean(tournament.schedulePending) ||
            games.length === 0 ||
            games.every((g) => g.isPlaceholder || /tbd|pending/i.test(g.opponent));

          if (isSchedulePending) {
            const hotelMapsDirectUrl = getGoogleMapsSearchUrl(
              tournament.hotel.address || "150 Westcreek Blvd, Brampton, ON"
            );
            return (
              <>
                <div className="bg-white border-2 border-dashed border-[#C2A26F]/60 rounded-2xl p-6 text-center mb-3">
                  <span className="text-2xl">⏳</span>
                  <h3 className="font-serif font-black text-lg text-[#0B192C] mt-2">
                    Schedule &amp; Bracket Pending
                  </h3>
                  <p className="text-xs text-[#5A6E7C] max-w-xs mx-auto mt-1">
                    {tournament.name || "Tournament"} organizers have not released tip-offs yet. Hotel details and travel routes are locked below.
                  </p>
                </div>

                {/* Prominent Locked Hotel Base Camp Card with Direct Google Maps Deep-Link */}
                <section className="bg-white rounded-[26px] p-4 border-[1.5px] border-[#CFC7B8] shadow-[0_2px_0_0_rgba(15,30,54,0.08)] mb-3 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C] text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5">
                        <Hotel className="w-3 h-3 text-[#C2A26F]" aria-hidden="true" /> Locked Team Hotel
                      </span>
                      <h3 className="text-base font-extrabold text-[#0B192C] mt-1.5 leading-snug">
                        {tournament.hotel.name}
                      </h3>
                      <p className="text-xs font-medium text-[#5C6B7B] mt-0.5">
                        {tournament.hotel.address}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-xl bg-[#F7F6F2] border border-[#DCE1E7] p-2.5">
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-[#5C6B7B]">
                        Breakfast
                      </span>
                      <span className="font-bold text-[#0B192C] mt-0.5 block">
                        {tournament.hotel.breakfastHours || "6:30 AM - 9:30 AM"}
                      </span>
                    </div>
                    <div className="rounded-xl bg-[#F7F6F2] border border-[#DCE1E7] p-2.5">
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-[#5C6B7B]">
                        Room Block
                      </span>
                      <span className="font-bold text-[#0B192C] mt-0.5 block truncate">
                        {tournament.hotel.rate || "Team Group Block"}
                      </span>
                    </div>
                  </div>

                  <a
                    href={hotelMapsDirectUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] flex items-center justify-center gap-2 w-full py-2.5 px-4 rounded-xl bg-[#0F2942] text-white text-xs font-bold hover:bg-[#1A365D] transition-colors shadow-xs"
                  >
                    <svg aria-hidden="true" className="w-4 h-4 fill-current shrink-0" viewBox="0 0 24 24">
                      <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
                    </svg>
                    <span>Open Hotel in Google Maps</span>
                  </a>
                </section>
              </>
            );
          }

          const nextGameIndex = games.findIndex((g) => !isGameElapsedByClock(g, nowMs));
          const nextGame = nextGameIndex >= 0 ? games[nextGameIndex] : undefined;
          if (!nextGame) {
            return (
              <section className="bg-white rounded-[26px] p-4 border-[1.5px] border-[#CFC7B8] shadow-[0_2px_0_0_rgba(15,30,54,0.08)] mb-3 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/60 text-[11px] font-bold uppercase tracking-wider px-2.5 py-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981]" aria-hidden="true" /> Session Wrap
                  </span>
                  <span className="bg-[#F1F3F5] text-[#5C6B7B] text-[11px] font-bold px-3 py-1 rounded-full">
                    {games.length} / {games.length} Final
                  </span>
                </div>
                <h2 className="text-lg font-bold tracking-tight text-[#0F2942]">
                  Tournament Schedule Complete
                </h2>
                <p className="text-xs text-slate-600 font-medium leading-relaxed">
                  All {games.length} scheduled matchups for {tournament.name} have concluded. Safe travels home!
                </p>
                {isAdmin && (
                  <div className="pt-2.5 border-t border-[#DCE1E7] flex items-center justify-end">
                    <button
                      type="button"
                      onClick={handleResetGamesStatus}
                      className="text-xs font-semibold text-[#0F2942] bg-[#F1F3F5] border border-[#DCE1E7] hover:bg-[#E2E8F0] px-2.5 py-1 rounded-lg transition-colors cursor-pointer"
                    >
                      Reset Schedule Status
                    </button>
                  </div>
                )}
              </section>
            );
          }

          const bufferMins = nextGame.warmupBufferMin || 30;
          const nextArrival = getArrivalCallMinutes(nextGame.tipOffMinutes, bufferMins);
          // nextDepart removed
          const isAwayHero =
            (nextGame.jerseyColor || "").toLowerCase().includes("away") ||
            (nextGame.jerseyColor || "").toLowerCase().includes("black") ||
            (nextGame.matchup || "").includes(" at ");
          const heroJerseyShort =
            (nextGame.jerseyColor || "").replace(/\s*\((Home|Away)\)/i, "").trim() ||
            (isAwayHero ? "Dark" : "White");
          const heroCourtRaw = (nextGame.court || "").trim();
          const heroCourtLabel =
            !heroCourtRaw || /^(tbd|court\s*tbd|surface\s*tbd|pending)$/i.test(heroCourtRaw)
              ? "SURFACE TBD"
              : /^(court|rink|field|pad|pitch|diamond|gym|surface)\b/i.test(heroCourtRaw)
                ? heroCourtRaw
                : `Court ${heroCourtRaw}`;
          const heroVenueMapsQuery =
            [nextGame.venueName, nextGame.venueAddress, nextGame.city].filter(Boolean).join(", ") ||
            nextGame.venueAddress ||
            nextGame.venueName;

          const followingGame = games[nextGameIndex + 1];
          const followingSameDayGame =
            followingGame && followingGame.dayLabel === nextGame.dayLabel
              ? followingGame
              : undefined;

          const heroGameAlerts = alerts.filter((a) => a.gameId === nextGame.id);
          const activeHeroTips: Array<{
            id: string;
            tag?: string;
            durationBadge?: string;
            title: string;
            content: string;
            author?: string;
            upvotes?: number;
            alertId?: string;
            isQuickTurnaround?: boolean;
          }> = [];

          // Inject dynamic inter-game downtime window as the top featured tip inside Hub Tips
          const heroDynamicDowntime = getInterGameDowntime(
            nextGame,
            followingSameDayGame,
            followingSameDayGame?.gameNumber || nextGameIndex + 2
          );
          if (heroDynamicDowntime) {
            activeHeroTips.push({
              id: `turnaround-${nextGame.id}`,
              tag: heroDynamicDowntime.isShort ? "QUICK TURNAROUND" : "FUEL WINDOW",
              durationBadge: heroDynamicDowntime.duration,
              title: heroDynamicDowntime.isShort
                ? "Quick Turnaround — Stay On-Site"
                : `${heroDynamicDowntime.duration} — ${heroDynamicDowntime.type}`,
              content: heroDynamicDowntime.note,
              isQuickTurnaround: heroDynamicDowntime.isShort,
            });
          } else if (nextGame.downtimeAfter) {
            const isQuickTurnaroundWindow = /quick turnaround|stay on-site/i.test(
              `${nextGame.downtimeAfter.type} ${nextGame.downtimeAfter.note}`
            );
            activeHeroTips.push({
              id: `turnaround-${nextGame.id}`,
              tag: isQuickTurnaroundWindow ? "QUICK TURNAROUND" : "FUEL WINDOW",
              durationBadge: nextGame.downtimeAfter.duration,
              title: isQuickTurnaroundWindow
                ? "Quick Turnaround — Stay On-Site"
                : `${nextGame.downtimeAfter.duration} — ${nextGame.downtimeAfter.type}`,
              content: nextGame.downtimeAfter.note,
              isQuickTurnaround: isQuickTurnaroundWindow,
            });
          }

          if (
            followingSameDayGame &&
            followingSameDayGame.jerseyColor &&
            followingSameDayGame.jerseyColor !== nextGame.jerseyColor &&
            !heroGameAlerts.some((a) => /jersey|switch/i.test(`${a.title} ${a.content}`))
          ) {
            activeHeroTips.push({
              id: `jersey-${nextGame.id}`,
              tag: "JERSEY CHANGE",
              title: `Pack ${followingSameDayGame.jerseyColor} for Next Game`,
              content: `Same-day matchup at ${formatTime(followingSameDayGame.tipOffMinutes)} (${followingSameDayGame.venueName} • ${followingSameDayGame.court}).`,
            });
          }

          heroGameAlerts.forEach((a) => {
            const isTurnaroundAlert = /turnaround/i.test(`${a.title} ${a.content}`);
            const inferredTag = isTurnaroundAlert
              ? "QUICK TURNAROUND"
              : /urgent/i.test(`${a.title} ${a.content}`)
                ? "URGENT"
                : a.type.toUpperCase();
            activeHeroTips.push({
              id: a.id,
              tag: inferredTag,
              title: a.title,
              content: a.content,
              author: a.author,
              upvotes: a.upvotes,
              alertId: a.id,
              isQuickTurnaround: isTurnaroundAlert,
            });
          });

          const hasAutoExpandTag = activeHeroTips.some(
            (tip) => tip.isQuickTurnaround || tip.tag === "QUICK TURNAROUND" || tip.tag === "URGENT"
          );
          const isHeroTipsOpen =
            heroTipsManualState[nextGame.id] !== undefined
              ? heroTipsManualState[nextGame.id]
              : hasAutoExpandTag;

          return (
            <>
              {/* Active Hero Game Card (Crisp White Surface, Neutral Depth & Sport-Neutral Monogram) */}
              <section className="hero-card-bloom relative rounded-[28px] bg-white border-2 border-[#0F1E36] p-4 shadow-[0_3px_0_0_#0F1E36] mb-3">
                {/* Top Row (Pill Badge) */}
                <div className="flex items-center justify-between gap-2 mb-3.5">
                  <span className="bg-[#EFEFEA] border border-[#D1D5DB] text-[11px] font-black tracking-wide text-[#0B192C] uppercase px-3 py-1 rounded-full">
                    {nextGame.status === "Live" ? "LIVE GAME" : "NEXT GAME"}
                  </span>
                </div>

                {/* Matchup & Time Hero (Sport-Neutral G1 Monogram & Elevated Venue Surface Badge) */}
                <div className="flex items-start gap-4">
                  <div className="w-12 h-12 rounded-2xl bg-[#0F2942] text-white flex items-center justify-center shrink-0 shadow-sm border border-white/20">
                    <span className="text-base sm:text-lg font-black tracking-tighter tabular-nums">
                      G{nextGame.gameNumber || nextGameIndex + 1}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 mt-0.5">
                      <span className="text-3xl sm:text-4xl font-black text-[#0F2942] tracking-tight leading-none tabular-nums">
                        {formatTime(nextGame.tipOffMinutes)}
                      </span>
                      <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-[#0F2942] text-white text-xs font-black tracking-wide uppercase shadow-xs">
                        {heroCourtLabel}
                      </span>
                    </div>
                    <h2 className="text-base sm:text-lg font-extrabold text-[#0F2942] mt-1 leading-snug">
                      vs {nextGame.opponent}
                    </h2>
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 mt-1">
                      <svg
                        aria-hidden="true"
                        className="w-3.5 h-3.5 text-[#0F2942] fill-current shrink-0"
                        viewBox="0 0 24 24"
                      >
                        <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
                      </svg>
                      <span className="truncate">{nextGame.venueName}</span>
                    </div>
                  </div>
                </div>

                {(() => {
                  const splitHeroTime = (mins: number) => {
                    const formatted = formatTime(mins);
                    const match = formatted.match(/^(\d{1,2}:\d{2})\s*(AM|PM)$/i);
                    return match
                      ? { time: match[1], meridiem: match[2].toUpperCase() }
                      : { time: formatted, meridiem: "" };
                  };
                  const heroArriveParts = splitHeroTime(nextArrival);
                  const heroTipParts = splitHeroTime(nextGame.tipOffMinutes);
                  return (
                    <>
                      {/* Unified 2-Column Timing Strip (ARRIVE & TIP-OFF only) */}
                      <div className="border-y border-[#E6E0D6] py-4 my-3.5 grid grid-cols-2 text-center">

                        <div className="px-1 flex flex-col items-center">
                          <div className="flex items-center gap-1 text-[11px] font-bold tracking-wider text-[#6B7280] uppercase">
                            <MapPin className="w-4 h-4 text-[#6B7280]" strokeWidth={2} aria-hidden="true" />
                            <span>ARRIVE</span>
                          </div>
                          <span className="text-2xl font-black text-[#0F1E36] tracking-tight tabular-nums mt-1 leading-none">
                            {tournament.schedulePending ? "TBD" : heroArriveParts.time}
                          </span>
                          <span className="bg-[#EFECE6] text-[#4B5563] text-[10px] font-bold px-2 py-0.5 rounded-md mt-1">
                            {bufferMins}m buffer
                          </span>
                        </div>

                        <div className="px-1 flex flex-col items-center">
                          <div className="flex items-center gap-1 text-[11px] font-bold tracking-wider text-[#6B7280] uppercase">
                            <Timer className="w-4 h-4 text-[#C58B2A]" strokeWidth={2} aria-hidden="true" />
                            <span>TIP-OFF</span>
                          </div>
                          <span className="text-2xl font-black text-[#0F1E36] tracking-tight tabular-nums mt-1 leading-none">
                            {tournament.schedulePending ? "Pending" : heroTipParts.time}
                          </span>
                          {!tournament.schedulePending && heroTipParts.meridiem && (
                            <span className="text-[11px] font-semibold text-[#6B7280] mt-1">
                              {heroTipParts.meridiem}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Integrated Nested Travel Footnote */}
                      {hasRealHotel && (
                        <div className="mt-2 flex items-center justify-between gap-2 text-xs text-[#6B7280] font-medium">
                          <span className="font-bold text-[#0F1E36] shrink-0 tabular-nums">
                            {nextGame.hotelTravelMin || 15} min drive
                          </span>
                          <a
                            href={getMapsUrl(heroVenueMapsQuery)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#d6d3cd] bg-[#f7f5f0] px-3 py-1 text-xs font-semibold text-[#1e293b] shadow-2xs transition hover:bg-[#efece4] active:scale-[0.98] shrink-0"
                          >
                            <Navigation className="h-3.5 w-3.5 text-[#475569]" aria-hidden="true" />
                            <span>Check live traffic</span>
                          </a>
                        </div>
                      )}
                    </>
                  );
                })()}

                {/* Bottom Metadata Strip (Jersey Indicator) */}
                <div className="mt-2.5 pt-2.5 border-t border-[#E9ECEF] flex items-center text-xs font-semibold text-[#2A435E]">
                  <div className="flex items-center gap-2">
                    <svg
                      aria-hidden="true"
                      className="w-5 h-5 text-[#0B192C] fill-current shrink-0"
                      viewBox="0 0 24 24"
                    >
                      <path d="M16.5 3c-1.1 1.35-2.68 2.2-4.5 2.2S8.6 4.35 7.5 3L2 5.5l2.2 4.4 2.8-1.1V21h10V8.8l2.8 1.1L22 5.5 16.5 3z" />
                    </svg>
                    <span>Jerseys: {heroJerseyShort || "White"}</span>
                  </div>
                </div>

                {/* Dedicated Full-Width Google Maps Action Button (44px Accessible Tap Height) */}
                {(() => {
                  const destinationQuery = encodeURIComponent(
                    [nextGame.venueName, nextGame.venueAddress, nextGame.city].filter(Boolean).join(", ")
                  );
                  const mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${destinationQuery}&travelmode=driving&avoid=tolls`;
                  return (
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-3 min-h-[44px] flex items-center justify-center gap-2 w-full py-2.5 px-4 rounded-xl bg-[#0F2942] text-white text-xs font-bold hover:bg-[#1A365D] transition-colors shadow-xs"
                    >
                      <svg aria-hidden="true" className="w-4 h-4 fill-current shrink-0" viewBox="0 0 24 24">
                        <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
                      </svg>
                      <span>Open Directions in Google Maps</span>
                    </a>
                  );
                })()}
              </section>

              {/* Unified Hub Tips Collapsible Drawer (Consolidating Quick Turnaround & Facility Alerts) */}
              <section id="section-hub-tips" aria-label="Hub Tips">
                <button
                  type="button"
                  aria-expanded={isHeroTipsOpen}
                  aria-controls="hero-hub-tips-list"
                  onClick={() =>
                    setHeroTipsManualState((prev) => ({
                      ...prev,
                      [nextGame.id]: !isHeroTipsOpen,
                    }))
                  }
                  className="w-full bg-white border-[1.5px] border-[#DCE1E7] rounded-2xl p-3 flex items-center justify-between cursor-pointer hover:bg-slate-50 transition-colors shadow-xs mb-3 text-left"
                >
                  <span className="flex items-center gap-2">
                    <Lightbulb className="w-4 h-4 text-[#0F2942] shrink-0" aria-hidden="true" />
                    <span className="font-extrabold text-xs tracking-wider uppercase text-[#0F2942]">
                      HUB TIPS
                    </span>
                    <span className="bg-[#E2E8F0] text-[#0F2942] font-black text-xs px-2 py-0.5 rounded-full tabular-nums leading-none">
                      {activeHeroTips.length}
                    </span>
                  </span>
                  <ChevronDown
                    aria-hidden="true"
                    className={`w-4 h-4 text-[#5C6B7B] transition-transform duration-200 ${
                      isHeroTipsOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {isHeroTipsOpen && (
                  <div
                    id="hero-hub-tips-list"
                    className="-mt-1.5 mb-3 bg-white border-[1.5px] border-[#DCE1E7] rounded-2xl p-3 space-y-2 shadow-xs animate-in fade-in-50 slide-in-from-top-1 duration-150"
                  >
                    {activeHeroTips.length === 0 ? (
                      <div className="bg-[#F1F3F5] border border-[#DCE1E7] rounded-xl p-3 text-xs text-slate-500 italic">
                        No facility or turnaround tips posted yet for this matchup.
                      </div>
                    ) : (
                      activeHeroTips.map((tip) => {
                        const isAlertCard =
                          tip.isQuickTurnaround ||
                          tip.tag === "QUICK TURNAROUND" ||
                          tip.tag === "URGENT";

                        if (isAlertCard) {
                          return (
                            <div
                              key={tip.id}
                              className="bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] rounded-2xl p-4 space-y-2"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-sm font-black text-[#0B192C] flex items-center gap-1.5">
                                  <Clock className="w-4 h-4 text-[#0B192C] shrink-0" aria-hidden="true" />
                                  {tip.title}
                                </span>
                                <span className="inline-flex items-center gap-1 rounded-full bg-white border border-[#D1D5DB] px-2.5 py-0.5 text-[11px] font-black tracking-wide text-[#0B192C] uppercase">
                                  {tip.durationBadge ? `${tip.durationBadge} • ${tip.tag}` : tip.tag}
                                </span>
                              </div>
                              <p className="text-xs font-semibold text-[#1D2935] leading-relaxed">{tip.content}</p>
                              {tip.id.startsWith("turnaround-") && (
                                <div className="pt-1 flex justify-end">
                                  <button
                                    type="button"
                                    onClick={() => setActiveTab("fuel")}
                                    className="inline-flex items-center gap-1 text-xs font-bold text-[#0B192C] hover:text-[#D59B42] transition-colors cursor-pointer"
                                  >
                                    <span>View Sideline Fuel Options</span>
                                    <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              )}
                              {tip.alertId && (
                                <div className="flex items-center justify-between pt-2 border-t border-[#DCE1E7] text-[11px] text-slate-600 font-medium">
                                  <span>By {tip.author}</span>
                                  <button
                                    type="button"
                                    onClick={() => upvoteAlert(tip.alertId!)}
                                    className="inline-flex items-center gap-1 font-bold text-[11px] bg-white hover:bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C] px-2.5 py-0.5 rounded-md cursor-pointer transition-colors"
                                  >
                                    <ThumbsUp className="w-3 h-3 text-[#0B192C]" aria-hidden="true" /> Helpful ({tip.upvotes})
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        }

                        return (
                          <div
                            key={tip.id}
                            className="bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] rounded-2xl p-4 space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <h4 className="text-sm font-black tracking-tight text-[#0B192C]">
                                {tip.title}
                              </h4>
                              {tip.tag && (
                                <span className="inline-flex items-center rounded-full bg-white border border-[#D1D5DB] px-2.5 py-0.5 text-[11px] font-black tracking-wide text-[#0B192C] uppercase">
                                  {tip.tag}
                                </span>
                              )}
                            </div>
                            <p className="text-xs font-semibold text-[#1D2935] leading-relaxed">{tip.content}</p>
                            {tip.alertId && (
                              <div className="flex items-center justify-between pt-2 border-t border-[#DCE1E7] text-[11px] text-slate-600 font-medium">
                                <span>By {tip.author}</span>
                                <button
                                  type="button"
                                  onClick={() => upvoteAlert(tip.alertId!)}
                                  className="inline-flex items-center gap-1 font-bold text-[11px] bg-white hover:bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C] px-2.5 py-0.5 rounded-md cursor-pointer transition-colors"
                                >
                                  <ThumbsUp className="w-3 h-3 text-[#0B192C]" aria-hidden="true" /> Helpful ({tip.upvotes})
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}

                    <button
                      type="button"
                      onClick={() => setActiveModalGameId(nextGame.id)}
                      className="w-full inline-flex items-center justify-center gap-1 bg-[#F1F3F5] hover:bg-[#E2E8F0]/80 border border-[#DCE1E7] rounded-xl py-2 px-3 text-xs font-bold text-[#0F2942] transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#0F2942]" aria-hidden="true" /> Add Hub Tip
                    </button>
                  </div>
                )}
              </section>

              {/* Following Game Preview Card (Clean White + Crisp Stone Border + Sport-Neutral G2 Monogram) */}
              {followingGame && (
                <button
                  type="button"
                  onClick={() => {
                    const cardEl = document.getElementById(`game-card-${followingGame.id}`);
                    cardEl?.scrollIntoView({ behavior: "smooth", block: "center" });
                  }}
                  className="w-full text-left bg-white rounded-[26px] p-4 border-[1.5px] border-[#CFC7B8] shadow-[0_2px_0_0_rgba(15,30,54,0.08)] mb-3 flex items-center justify-between cursor-pointer hover:border-[#0F2942]/30 active:scale-[0.99] transition-all"
                >
                  <div className="flex items-center gap-3 min-w-0 pr-2">
                    <div className="w-10 h-10 rounded-xl bg-[#F1F3F5] border border-[#DCE1E7] text-[#0F2942] flex items-center justify-center shrink-0">
                      <span className="text-sm font-black tracking-tight tabular-nums">
                        G{followingGame.gameNumber || nextGameIndex + 2}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="inline-block bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C] font-black text-[11px] px-2.5 py-0.5 rounded-full uppercase tracking-wide">
                        FOLLOWING GAME
                      </span>
                      <div className="text-sm font-extrabold text-[#0B192C] mt-1 truncate">
                        vs. {followingGame.opponent}
                      </div>
                      <div className="text-[11px] font-medium text-[#5C6B7B]">
                        View time, venue and travel details
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-5 h-5 text-[#5C6B7B] shrink-0" aria-hidden="true" />
                </button>
              )}

              {isAdmin && (
                <section
                  aria-label="Manager Quick-Shift Schedule Controls"
                  className="bg-white border-[1.5px] border-[#DCE1E7] rounded-2xl shadow-xs p-3 mb-3 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-[#5C6B7B] uppercase">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-[#0F2942]" aria-hidden="true" />
                      MANAGER QUICK-SHIFT
                    </span>
                    <button
                      type="button"
                      onClick={() => handleMarkFinalAndAdvance(nextGame.id)}
                      className="inline-flex items-center gap-1 border border-[#DCE1E7] bg-[#F1F3F5] hover:bg-[#E2E8F0] text-[#0F2942] rounded-lg px-2 py-0.5 text-[11px] font-bold transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-3 h-3 text-[#10B981]" aria-hidden="true" /> Mark Final
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-2">
                    <button
                      type="button"
                      onClick={() => shiftGameTime(nextGame.id, -30)}
                      className="bg-white border border-[#DCE1E7] text-[#0F2942] hover:bg-slate-50 font-bold rounded-lg py-1.5 px-3 text-xs shadow-xs active:scale-[0.97] transition-all cursor-pointer tabular-nums"
                    >
                      -30m
                    </button>
                    <button
                      type="button"
                      onClick={() => shiftGameTime(nextGame.id, -15)}
                      className="bg-white border border-[#DCE1E7] text-[#0F2942] hover:bg-slate-50 font-bold rounded-lg py-1.5 px-3 text-xs shadow-xs active:scale-[0.97] transition-all cursor-pointer tabular-nums"
                    >
                      -15m
                    </button>
                    <button
                      type="button"
                      onClick={() => shiftGameTime(nextGame.id, 15)}
                      className="bg-[#F1F3F5] border border-[#DCE1E7] text-[#0F2942] hover:bg-[#E2E8F0] font-bold rounded-lg py-1.5 px-3 text-xs shadow-xs active:scale-[0.97] transition-all cursor-pointer tabular-nums"
                    >
                      +15m
                    </button>
                    <button
                      type="button"
                      onClick={() => shiftGameTime(nextGame.id, 30)}
                      className="bg-[#F1F3F5] border border-[#DCE1E7] text-[#0F2942] hover:bg-[#E2E8F0] font-bold rounded-lg py-1.5 px-3 text-xs shadow-xs active:scale-[0.97] transition-all cursor-pointer tabular-nums"
                    >
                      +30m
                    </button>
                  </div>
                </section>
              )}
            </>
          );
        })()}

        {/* Compact Share the Weekend Strip (Directly Below Hero) */}
        <section aria-label="Share the Weekend" className="bg-white rounded-[22px] border-[1.5px] border-[#CFC7B8] shadow-[0_2px_0_0_rgba(15,30,54,0.06)] px-3.5 py-3 mb-3 space-y-2">
          <div className="flex items-baseline justify-between gap-2 px-0.5">
            <span className="text-[10px] font-black uppercase tracking-wider text-[#0F2942]">
              Share the Weekend
            </span>
            <span className="text-[11px] font-medium text-[#5C6B7B] truncate">
              Bring your team and families into AwayDay.
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleShareToSquad}
              className="min-h-[40px] rounded-xl bg-[#0F1E36] hover:bg-[#1A365D] text-white text-xs font-bold px-3 py-2 flex items-center justify-center gap-1.5 shadow-xs active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Pass to my team</span>
            </button>
            <button
              type="button"
              onClick={handleShareWithAnotherSquad}
              className="min-h-[40px] rounded-xl bg-[#F7F3EA] hover:bg-[#EFE8D8] border-[1.5px] border-[#C5B198] text-[#0F1E36] text-xs font-bold px-3 py-2 flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Share with a Squad</span>
            </button>
          </div>
          {quickShareToast && (
            <div
              role="status"
              aria-live="polite"
              className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1 text-center"
            >
              ✓ {quickShareToast}
            </div>
          )}
        </section>

        {/* Weekend Run-Sheet */}
        <section id="section-games" className="space-y-3 pt-1">
          <div className="flex items-center justify-between px-1 gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="p-1 rounded-md bg-white border border-[#DCE1E7] text-[#0F2942] shadow-2xs shrink-0">
                <CalendarDays className="w-3.5 h-3.5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h3 className="text-xs font-extrabold tracking-tight uppercase text-[#0F2942] leading-tight">Weekend Run-Sheet</h3>
                <p className="text-[11px] font-medium text-[#5C6B7B] leading-tight">All games, venues and travel details below</p>
              </div>
            </div>
            <span className="text-[#5C6B7B] text-xs font-semibold tracking-tight tabular-nums shrink-0">{games.length} Games Scheduled</span>
          </div>

          {games.map((game, index) => {
            const isPlaceholderGame = isGameTbdPlaceholder(game);
            const resolvedGameCity =
              inferCityFromContext(game.city, {
                venueName: game.venueName,
                venueAddress: game.venueAddress,
                teamName: tournament.teamName,
              }) || effectiveTournamentCity;
            const bufferMins = game.warmupBufferMin || 30;
            const arrivalMinutes = getArrivalCallMinutes(game.tipOffMinutes, bufferMins);
            // departMinutes removed
            const gameAlerts = alerts.filter(a => a.gameId === game.id);
            const showDayHeader = index === 0 || game.dayLabel !== games[index - 1]?.dayLabel;
            const isAwayCard =
              (game.jerseyColor || "").toLowerCase().includes("away") ||
              (game.jerseyColor || "").toLowerCase().includes("black") ||
              (game.matchup || "").includes(" at ");
            const cardJerseyShort =
              (game.jerseyColor || "").replace(/\s*\((Home|Away)\)/i, "").trim() ||
              (isAwayCard ? "Dark" : "White");
            const cardCourtRaw = (game.court || "").trim();
            const cardCourtLabel =
              !cardCourtRaw || /^(tbd|court\s*tbd|surface\s*tbd|pending)$/i.test(cardCourtRaw)
                ? "SURFACE TBD"
                : /^(court|rink|field|pad|pitch|diamond|gym|surface)\b/i.test(cardCourtRaw)
                  ? cardCourtRaw
                  : `Court ${cardCourtRaw}`;
            const cardVenueMapsQuery =
              [game.venueName, game.venueAddress, resolvedGameCity].filter(Boolean).join(", ") ||
              game.venueAddress ||
              game.venueName;

            const isElapsed = isGameElapsedByClock(game, nowMs);
            const effectiveStatus: GameStatus | undefined = isElapsed ? "Final" : game.status;
            const isFinalCard = effectiveStatus === "Final";
            const scoreBadge = getScoreBadgeMeta(game);
            const hasSavedScore = Boolean(scoreBadge);
            const isEditingThisScore = isAdmin && editingScoreGameId === game.id;
            const isManageMenuOpen = isAdmin && openManageMenuGameId === game.id;
            const interGameDowntime = getInterGameDowntime(
              game,
              games[index + 1],
              games[index + 1]?.gameNumber || index + 2
            );

            return (
              <React.Fragment key={game.id}>
                {showDayHeader && game.dayLabel && (
                  <div className="flex items-center justify-between gap-2 px-1 pt-1">
                    <span className="inline-flex items-center gap-1.5 border-l-2 border-l-[#0F2942] bg-white border border-[#DCE1E7] text-[#0F2942] text-xs font-bold tracking-tight px-2.5 py-1 rounded-r shadow-2xs">
                      <CalendarClock className="w-3.5 h-3.5 text-[#0F2942]" aria-hidden="true" />
                      {game.dayLabel === "Sat, Oct 24" ? "Saturday, Oct 24" : game.dayLabel === "Sun, Oct 25" ? "Sunday, Oct 25" : game.dayLabel}
                    </span>
                    <span className="text-[11px] font-medium text-[#5C6B7B] truncate">
                      {game.venueName}
                    </span>
                  </div>
                )}
              <div
                id={`game-card-${game.id}`}
                className={`rounded-2xl p-4 border-2 overflow-hidden scroll-mt-20 ${
                  isPlaceholderGame
                    ? "border-dashed border-amber-300/80 bg-[#FDF9F0]"
                    : "border-[#0F1E36] bg-white"
                }`}
              >
                <div className="space-y-2.5">
                  {/* Top Row: GAME N + Day Label on Left, Status Pill + Manage on Right */}
                  <div className="w-full flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-black uppercase tracking-wider text-[#0F1E36]">
                        GAME {game.gameNumber || index + 1}
                      </div>
                      {game.dayLabel && (
                        <div className="text-xs font-medium text-[#7A8494] mt-0.5">
                          {game.dayLabel.replace(/,\s*/g, " · ")}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {effectiveStatus && (
                        <span
                          className={`inline-flex items-center rounded-md text-[11px] font-bold uppercase tracking-wide px-2.5 py-1 ${
                            effectiveStatus === "Final"
                              ? "bg-[#EFECE6] text-[#4B5563]"
                              : effectiveStatus === "Live"
                                ? "bg-[#2563EB]/10 text-[#2563EB]"
                                : "bg-[#EFECE6] text-[#4B5563]"
                          }`}
                        >
                          {effectiveStatus}
                        </span>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() =>
                            setOpenManageMenuGameId(isManageMenuOpen ? null : game.id)
                          }
                          aria-expanded={isManageMenuOpen}
                          className="border-[1.5px] border-[#CFC7B8] bg-white hover:bg-[#F7F4EF] text-[#0F1E36] text-xs font-bold px-2.5 py-1 rounded-lg inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                        >
                          <span>Manage</span>
                          <ChevronDown
                            className={`w-3.5 h-3.5 transition-transform duration-150 ${
                              isManageMenuOpen ? "rotate-180" : ""
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      )}
                    </div>
                  </div>

                  {isManageMenuOpen && (
                    <div className="rounded-xl border-[1.5px] border-[#CFC7B8] bg-[#F7F4EF] p-2 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setOpenManageMenuGameId(null);
                          if (isEditingThisScore) {
                            setEditingScoreGameId(null);
                          } else {
                            openScoreEditor(game);
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold border border-[#CFC7B8] bg-white hover:bg-[#FAF8F5] text-[#0F1E36] transition-colors cursor-pointer"
                      >
                        <Trophy className="w-3 h-3" aria-hidden="true" />
                        <span>{hasSavedScore ? "Edit Score" : "Log Score"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenManageMenuGameId(null);
                          handleToggleGameFinished(game.id);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold border border-[#CFC7B8] bg-white hover:bg-[#FAF8F5] text-[#0F1E36] transition-colors cursor-pointer"
                      >
                        <CheckCircle2 className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                        <span>{game.status === "Final" ? "Reopen" : "Mark Final"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOpenManageMenuGameId(null);
                          openEditDrawer(game);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold border border-[#CFC7B8] bg-white hover:bg-[#FAF8F5] text-[#0F1E36] transition-colors cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" aria-hidden="true" />
                        <span>Edit Game Details</span>
                      </button>
                    </div>
                  )}

                  {/* Second Row: Unified Low-Profile Pills */}
                  <div className="w-full flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center rounded-md bg-[#EFECE6] text-[#4B5563] text-[11px] font-bold uppercase tracking-wide px-2.5 py-1">
                      {cardCourtLabel}
                    </span>
                    {scoreBadge && (
                      <span
                        className={`inline-flex items-center rounded-md text-[11px] font-bold uppercase tracking-wide px-2.5 py-1 tabular-nums ${scoreBadge.className}`}
                      >
                        {scoreBadge.label}
                      </span>
                    )}
                    {(game.telemetryFlag || game.isPlaceholder) && (
                      <span className="inline-flex items-center rounded-md bg-[#FEF3C7] text-[#92400E] text-[11px] font-bold uppercase tracking-wide px-2.5 py-1">
                        {game.telemetryFlag || "SEEDING TBD"}
                      </span>
                    )}
                    {isAdmin && isPlaceholderGame && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleConfirmPlaceholderSlot(game)}
                          className="inline-flex items-center gap-1 rounded-md bg-[#0F1E36] hover:bg-[#1A365D] text-white text-[11px] font-bold px-2.5 py-1 transition-colors cursor-pointer"
                        >
                          <CheckCircle2 className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                          <span>Confirm Slot</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemovePlaceholderGame(game)}
                          aria-label={`Remove ${game.opponent || "TBD"} placeholder`}
                          title="Remove TBD placeholder"
                          className="inline-flex items-center gap-1 rounded-md bg-white hover:bg-red-50 text-red-700 border border-red-200 text-[11px] font-bold px-2 py-1 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      </>
                    )}
                    {game.jerseyColor && !isPlaceholderGame && (
                      <span className="inline-flex items-center rounded-md bg-[#EFECE6] text-[#4B5563] text-[11px] font-bold uppercase tracking-wide px-2.5 py-1">
                        {isAwayCard ? "AWAY" : "HOME"} · {cardJerseyShort}
                      </span>
                    )}
                  </div>

                  {/* Varsity Matchup Block with HOME / AWAY Sub-Labels */}
                  {(() => {
                    const rawMatchup = (game.matchup || "").trim();
                    const rawOpp = (game.opponent || "").trim();
                    const isBracketPlaceholderText =
                      isPlaceholderGame ||
                      /seeding\s*tbd|tip-?off\s*pending/i.test(game.telemetryFlag || "") ||
                      /^(?:semi[- ]?final|quarter[- ]?final|finals?|consolation|bracket|pool\s*placement|3rd\s*place|championship)\b/i.test(
                        rawOpp || rawMatchup
                      ) ||
                      /\b(?:pool\s+[a-z]|winner\s+of)\b/i.test(rawOpp || rawMatchup);
                    const splitMatch = !isBracketPlaceholderText
                      ? rawMatchup.match(/^(.*?)\s+(vs\.?|at)\s+(.*)$/i)
                      : null;
                    const ourTeamName = (splitMatch?.[1]?.trim() || tournament.teamName || "Our Team").trim();
                    const oppTeamName = (
                      splitMatch?.[3]?.trim() ||
                      rawOpp ||
                      rawMatchup ||
                      "Opponent TBD"
                    ).trim();
                    const ourRoleLabel = isAwayCard ? "AWAY" : "HOME";
                    const oppRoleLabel = isAwayCard ? "HOME" : "AWAY";
                    return (
                      <div className="w-full pt-1 space-y-2.5">
                        <div className="flex items-center gap-3">
                          <span
                            aria-hidden="true"
                            className="w-11 h-11 rounded-xl bg-[#4A5568] text-white font-black text-xs tracking-widest flex items-center justify-center shrink-0"
                          >
                            {getTeamMonogram(ourTeamName)}
                          </span>
                          <div className="min-w-0">
                            <div className="text-[18px] font-extrabold text-[#0F1E36] leading-tight">
                              {ourTeamName}
                            </div>
                            <div className="text-[11px] font-bold tracking-wider text-[#8C95A4] mt-0.5">
                              {ourRoleLabel}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-3">
                          <span
                            aria-hidden="true"
                            className="w-11 h-11 rounded-xl bg-[#F3EFEA] text-[#4B5563] font-black text-xs tracking-widest flex items-center justify-center shrink-0"
                          >
                            {getTeamMonogram(oppTeamName, isPlaceholderGame)}
                          </span>
                          <div className="min-w-0">
                            <h3 className="text-[18px] font-extrabold text-[#0F1E36] leading-tight">
                              {oppTeamName}
                            </h3>
                            <div className="text-[11px] font-bold tracking-wider text-[#8C95A4] mt-0.5">
                              {oppRoleLabel}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {isEditingThisScore && (
                  <div className="mt-3 rounded-2xl bg-[#F7F6F2] border border-[#CFC7B8] p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-black uppercase tracking-wider text-[#0F2942]">
                        Final Score
                      </span>
                      <button
                        type="button"
                        onClick={() => setEditingScoreGameId(null)}
                        className="text-[11px] font-bold text-[#5C6B7B] hover:text-[#0F2942] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                    <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
                      <label className="block min-w-0">
                        <span className="block text-[10px] font-bold text-[#5C6B7B] uppercase truncate mb-1">
                          {tournament.teamName || "Us"}
                        </span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={scoreTeamInput}
                          onChange={(e) => setScoreTeamInput(e.target.value)}
                          placeholder="0"
                          className="w-full rounded-xl bg-white border border-[#CFC7B8] px-2.5 py-1.5 text-sm font-black text-center text-[#0F2942] tabular-nums focus:border-[#0F2942] focus:outline-none"
                        />
                      </label>
                      <span className="pb-2 text-xs font-black text-[#5C6B7B]">vs</span>
                      <label className="block min-w-0">
                        <span className="block text-[10px] font-bold text-[#5C6B7B] uppercase truncate mb-1">
                          {game.opponent || "Opponent"}
                        </span>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={scoreOppInput}
                          onChange={(e) => setScoreOppInput(e.target.value)}
                          placeholder="0"
                          className="w-full rounded-xl bg-white border border-[#CFC7B8] px-2.5 py-1.5 text-sm font-black text-center text-[#0F2942] tabular-nums focus:border-[#0F2942] focus:outline-none"
                        />
                      </label>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      {hasSavedScore && (
                        <button
                          type="button"
                          onClick={() => handleClearGameScore(game.id)}
                          className="rounded-xl bg-white hover:bg-slate-50 border border-[#CFC7B8] text-[#5C6B7B] text-xs font-bold px-3 py-1.5 transition-colors cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleSaveGameScore(game.id)}
                        disabled={
                          (scoreSaveFeedback?.gameId === game.id && scoreSaveFeedback.status === "saving") ||
                          scoreTeamInput.trim() === "" ||
                          scoreOppInput.trim() === "" ||
                          isNaN(parseInt(scoreTeamInput, 10)) ||
                          isNaN(parseInt(scoreOppInput, 10))
                        }
                        className="rounded-xl bg-[#0F2942] hover:bg-[#1A365D] disabled:opacity-50 text-white text-xs font-bold px-3.5 py-1.5 transition-colors cursor-pointer"
                      >
                        {scoreSaveFeedback?.gameId === game.id && scoreSaveFeedback.status === "saving"
                          ? "Saving..."
                          : "Save"}
                      </button>
                    </div>
                  </div>
                )}

                {isAdmin && scoreSaveFeedback?.gameId === game.id && scoreSaveFeedback.status !== "saving" && (
                  <div
                    className={`mt-2.5 rounded-xl px-3 py-1.5 text-xs font-bold flex items-center gap-1.5 ${
                      scoreSaveFeedback.status === "saved"
                        ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                        : "bg-rose-50 text-rose-700 border border-rose-200"
                    }`}
                  >
                    {scoreSaveFeedback.status === "saved" ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                        <span>Score saved</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" aria-hidden="true" />
                        <span>{scoreSaveFeedback.message || "Failed to save score"}</span>
                      </>
                    )}
                  </div>
                )}

                {(() => {
                  const splitFormattedTime = (mins: number) => {
                    const formatted = formatTime(mins);
                    const match = formatted.match(/^(\d{1,2}:\d{2})\s*(AM|PM)$/i);
                    return match
                      ? { time: match[1], meridiem: match[2].toUpperCase() }
                      : { time: formatted, meridiem: "" };
                  };
                  const arriveParts = splitFormattedTime(arrivalMinutes);
                  const tipParts = splitFormattedTime(game.tipOffMinutes);
                  const destinationQuery = encodeURIComponent(
                    [game.venueName, game.venueAddress, game.city].filter(Boolean).join(", ")
                  );
                  const mapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${destinationQuery}&travelmode=driving&avoid=tolls`;

                  return (
                    <>
                      {/* Full 2-Column Time Grid (ARRIVE & TIP-OFF only) */}
                      <div className="border-y border-[#E6E0D6] py-4 my-4 grid grid-cols-2 text-center">

                        <div className="px-1 flex flex-col items-center">
                          <div className="flex items-center gap-1 text-[11px] font-bold tracking-wider text-[#6B7280] uppercase">
                            <MapPin className="w-4 h-4 text-[#6B7280]" strokeWidth={2} aria-hidden="true" />
                            <span>ARRIVE</span>
                          </div>
                          <span className="text-2xl font-black text-[#0F1E36] tracking-tight tabular-nums mt-1 leading-none">
                            {tournament.schedulePending ? "TBD" : arriveParts.time}
                          </span>
                          <span className="bg-[#EFECE6] text-[#4B5563] text-[10px] font-bold px-2 py-0.5 rounded-md mt-1">
                            {bufferMins}m buffer
                          </span>
                        </div>

                        <div className="px-1 flex flex-col items-center">
                          <div className="flex items-center gap-1 text-[11px] font-bold tracking-wider text-[#6B7280] uppercase">
                            <Timer className="w-4 h-4 text-[#C58B2A]" strokeWidth={2} aria-hidden="true" />
                            <span>TIP-OFF</span>
                          </div>
                          <span className="text-2xl font-black text-[#0F1E36] tracking-tight tabular-nums mt-1 leading-none">
                            {tournament.schedulePending ? "Pending" : tipParts.time}
                          </span>
                          {!tournament.schedulePending && tipParts.meridiem && (
                            <span className="text-[11px] font-semibold text-[#6B7280] mt-1">
                              {tipParts.meridiem}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Drive Strip */}
                      {hasRealHotel && (
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-[#0F1E36] tabular-nums">
                            {game.hotelTravelMin || 15} min drive
                          </span>
                          <a
                            href={mapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-full border border-[#d6d3cd] bg-[#f7f5f0] px-3 py-1 text-xs font-semibold text-[#1e293b] shadow-2xs transition hover:bg-[#efece4] active:scale-[0.98] shrink-0"
                          >
                            <Navigation className="h-3.5 w-3.5 text-[#475569]" aria-hidden="true" />
                            <span>Check live traffic</span>
                          </a>
                        </div>
                      )}

                      {/* Clean Venue Card */}
                      <div className="mt-3 bg-[#F7F5F0] border border-[#E2DCD0] rounded-xl p-3.5">
                        <div className="flex items-start gap-2">
                          <MapPin className="w-4 h-4 text-[#0F1E36] shrink-0 mt-0.5" aria-hidden="true" />
                          <div className="min-w-0">
                            <div className="font-extrabold text-[#0F1E36] text-[15px] leading-snug">
                              {game.venueName}
                            </div>
                            <div className="text-xs text-[#6B7280] mt-0.5 mb-3">
                              {formatVenueSubAddress(game.venueAddress, resolvedGameCity)}
                            </div>
                          </div>
                        </div>
                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block w-full py-2.5 rounded-lg bg-[#475569] hover:bg-[#334155] text-white font-bold text-sm text-center transition-colors"
                        >
                          Open in Google Maps ↗
                        </a>
                      </div>
                    </>
                  );
                })()}

                <div className="border-t border-[#E4DEC9] mt-3 pt-3 text-xs">
                  <button
                    type="button"
                    onClick={() => setOpenTipsGameId(openTipsGameId === game.id ? null : game.id)}
                    aria-expanded={openTipsGameId === game.id}
                    className="w-full flex items-center justify-between gap-2 active:scale-[0.99] transition-transform duration-100 ease-out cursor-pointer"
                  >
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#0F2942] flex items-center gap-1.5">
                      <Lightbulb className="w-3.5 h-3.5 text-[#0F2942]" aria-hidden="true" /> HUB TIPS
                      <span className="bg-[#E2E8F0] text-[#0F2942] font-black text-xs px-2 py-0.5 rounded-full tabular-nums">
                        {gameAlerts.length + (game.downtimeAfter ? 1 : 0)}
                      </span>
                    </span>
                    <ChevronDown className={`w-4 h-4 text-[#5C6B7B] transition-transform duration-200 ${openTipsGameId === game.id ? "rotate-180" : ""}`} />
                  </button>

                  {openTipsGameId === game.id && (
                    <div className="mt-3 space-y-2.5 animate-in fade-in-50 slide-in-from-top-1 duration-200 ease-out">
                      {game.downtimeAfter && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab("fuel");
                            if (typeof window !== "undefined") {
                              window.scrollTo({ top: 0, behavior: "smooth" });
                            }
                          }}
                          className="w-full text-left bg-[#F7F6F2] hover:bg-[#EFECE4] active:scale-[0.99] border-[1.5px] border-[#DCE1E7] rounded-2xl p-4 space-y-2 transition-all cursor-pointer"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm font-black text-[#0B192C]">
                              {game.downtimeAfter.type}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-white border border-[#D1D5DB] px-2.5 py-0.5 text-[11px] font-black tracking-wide text-[#0B192C] uppercase">
                              {game.downtimeAfter.duration}
                            </span>
                          </div>
                          <p className="text-xs font-semibold text-[#1D2935] leading-relaxed">{game.downtimeAfter.note}</p>
                          <div className="pt-0.5 text-[11px] font-bold text-[#0F2942]">
                            See all Fuel options →
                          </div>
                        </button>
                      )}
                      {gameAlerts.length === 0 && !game.downtimeAfter ? (
                        <p className="text-[11px] text-slate-500 font-medium italic">No facility tips posted yet for this gym.</p>
                      ) : (
                        <div className="space-y-2">
                          {gameAlerts.map(alert => (
                            <div key={alert.id} className="bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] rounded-2xl p-4 space-y-2">
                              <div>
                                <h4 className="text-sm font-black text-[#0B192C]">{alert.title}</h4>
                                <p className="text-xs font-semibold text-[#1D2935] leading-relaxed mt-1">{alert.content}</p>
                              </div>
                              <div className="flex items-center justify-between border-t border-[#DCE1E7] pt-2 text-[11px] text-slate-600 font-medium">
                                <span>By {alert.author}</span>
                                <button
                                  type="button"
                                  onClick={() => upvoteAlert(alert.id)}
                                  className="flex items-center gap-1.5 font-bold text-[11px] bg-white border border-[#D1D5DB] hover:bg-[#EFEFEA] text-[#0B192C] px-2.5 py-1 rounded-md active:scale-[0.97] transition-all cursor-pointer"
                                >
                                  <ThumbsUp className="w-3 h-3 text-[#0B192C]" /> Helpful ({alert.upvotes})
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => setActiveModalGameId(game.id)}
                        className="w-full flex items-center justify-center gap-1 text-xs font-bold text-[#0F2942] bg-[#F1F3F5] hover:bg-[#E2E8F0] px-2.5 py-2 rounded-xl border border-[#DCE1E7] active:scale-[0.98] transition-all cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5 text-[#0F2942]" /> Add Tip
                      </button>
                    </div>
                  )}
                </div>

                {isAdmin && (
                  <div className="border-t border-[#E4DEC9] bg-[#F7F4EF] -mx-4 -mb-4 mt-3 px-4 py-3 flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 font-bold tracking-wider uppercase text-[#5C6B7B]">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-[#0F1E36]" />
                      <span>Quick-Shift</span>
                    </div>
                    <div className="flex gap-1.5">
                      <button 
                        type="button"
                        onClick={() => shiftGameTime(game.id, -30)} 
                        className="bg-white border border-[#CFC7B8] text-[#0F1E36] hover:bg-[#FAF8F5] font-bold rounded-lg py-1.5 px-2.5 text-xs active:scale-[0.96] transition-all cursor-pointer tabular-nums"
                      >
                        -30m
                      </button>
                      <button 
                        type="button"
                        onClick={() => shiftGameTime(game.id, -15)} 
                        className="bg-white border border-[#CFC7B8] text-[#0F1E36] hover:bg-[#FAF8F5] font-bold rounded-lg py-1.5 px-2.5 text-xs active:scale-[0.96] transition-all cursor-pointer tabular-nums"
                      >
                        -15m
                      </button>
                      <button 
                        type="button"
                        onClick={() => shiftGameTime(game.id, 15)} 
                        className="bg-white border border-[#CFC7B8] text-[#0F1E36] hover:bg-[#FAF8F5] font-bold rounded-lg py-1.5 px-2.5 text-xs active:scale-[0.96] transition-all cursor-pointer tabular-nums"
                      >
                        +15m
                      </button>
                      <button 
                        type="button"
                        onClick={() => shiftGameTime(game.id, 30)} 
                        className="bg-white border border-[#CFC7B8] text-[#0F1E36] hover:bg-[#FAF8F5] font-bold rounded-lg py-1.5 px-2.5 text-xs active:scale-[0.96] transition-all cursor-pointer tabular-nums"
                      >
                        +30m
                      </button>
                    </div>
                  </div>
                )}
              </div>
              {interGameDowntime && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab("fuel");
                    if (typeof window !== "undefined") {
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }
                  }}
                  className="w-full text-left rounded-2xl bg-[#F7F6F2] hover:bg-[#EFECE4] active:scale-[0.99] border-[1.5px] border-[#CFC7B8] px-3.5 py-2.5 shadow-[0_2px_0_0_rgba(15,30,54,0.06)] flex items-start gap-2.5 transition-all cursor-pointer"
                >
                  <span className="mt-0.5 p-1 rounded-lg bg-white border border-[#CFC7B8] text-[#0F2942] shrink-0">
                    {interGameDowntime.isShort ? (
                      <Timer className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <Utensils className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center rounded-full bg-[#0F1E36] text-white text-[10px] font-black tracking-wide uppercase px-2 py-0.5 tabular-nums">
                        {interGameDowntime.label}
                      </span>
                      <span className="text-[11px] font-extrabold text-[#0F2942] uppercase tracking-wide">
                        {interGameDowntime.type}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-[#5C6B7B] leading-snug mt-1">
                      {interGameDowntime.note}
                    </p>
                    <div className="mt-1.5 text-[11px] font-bold text-[#0F2942]">
                      See all Fuel options →
                    </div>
                  </div>
                </button>
              )}
              </React.Fragment>
            );
          })}
        </section>

          </div>
        )}

        {activeTab === "fuel" && (() => {
          const normalizedQuickSpots = quickLunchSpots
            .map((spot) => ({
              ...spot,
              diningStyle: inferDiningStyle(spot, "quick"),
            }))
            .filter(
              (spot) => fuelPaceFilter === "all" || spot.diningStyle === fuelPaceFilter
            );
          const normalizedDinnerOptions = options
            .map((option) => ({
              ...option,
              diningStyle: inferDiningStyle(option, "sit-down"),
            }))
            .filter(
              (option) => fuelPaceFilter === "all" || option.diningStyle === fuelPaceFilter
            );
          const normalizedCoffeeSpots = coffeeSpots
            .map((spot) => ({
              ...spot,
              diningStyle: inferDiningStyle(spot, "quick"),
            }))
            .filter(
              (spot) => fuelPaceFilter === "all" || spot.diningStyle === fuelPaceFilter
            );

          const renderPaceBadge = (style: DiningStyle) =>
            style === "quick" ? (
              <span className="inline-flex items-center rounded-full bg-amber-50 border border-amber-200/80 text-amber-800 text-[10px] font-bold tracking-wide uppercase px-2 py-0.5">
                Grab &amp; Go
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-slate-100 border border-slate-200/80 text-[#0F1E36] text-[10px] font-bold tracking-wide uppercase px-2 py-0.5">
                Sit-Down
              </span>
            );

          const showQuickCard =
            fuelPaceFilter === "quick" ||
            (fuelPaceFilter === "all" && (isLunch || normalizedQuickSpots.length > 0));
          const showDinnerCard =
            fuelPaceFilter === "sit-down" ||
            (fuelPaceFilter === "all" && !isLunch) ||
            (fuelPaceFilter === "quick" && normalizedDinnerOptions.length > 0);
          const showCoffeeCard =
            fuelPaceFilter !== "sit-down" || normalizedCoffeeSpots.length > 0;

          const quickSectionNode = showQuickCard ? (
            <div className="bg-white rounded-[26px] border-[1.5px] border-[#CFC7B8] shadow-[0_2px_0_0_rgba(15,30,54,0.08)] p-4 transition-all duration-300 ease-out animate-in fade-in-50 slide-in-from-bottom-2 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-black tracking-tight uppercase text-[#0B192C] flex items-center gap-1.5">
                    <Zap className="w-4 h-4 text-[#0B192C]" /> Fast Athlete Fuel Near Venue
                  </h4>
                  <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                    Near {primarySatVenueLabel} — quick wraps, subs, burritos, &amp; light carbs
                  </p>
                </div>
                <span className="inline-flex items-center rounded-full bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black tracking-wide uppercase px-2.5 py-0.5 shrink-0">
                  Quick Turnaround
                </span>
              </div>

              <div className="space-y-2 pt-0.5">
                {normalizedQuickSpots.length > 0 ? (
                  normalizedQuickSpots.map((spot, i) => (
                    <div key={i} className="p-3.5 rounded-2xl bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] hover:border-[#0B192C]/30 text-xs flex items-center justify-between gap-2 transition-colors">
                      <div className="pr-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-black tracking-tight text-[#0B192C]">{spot.name}</span>
                          {renderPaceBadge(spot.diningStyle)}
                          <span className="inline-flex items-center rounded-full bg-white border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black tracking-wide uppercase px-2 py-0.5">
                            {spot.type}
                          </span>
                        </div>
                        <span className="text-xs text-[#1D2935] block mt-1 font-semibold leading-relaxed">
                          {spot.distance} • <span className="text-slate-600 font-medium">{spot.note}</span>
                        </span>
                      </div>

                      <a
                        href={getGoogleMapsSearchUrl(`${spot.name.split(" (")[0]}, ${spot.address}`)}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 bg-[#0B192C] hover:bg-[#1A365D] text-white px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer"
                      >
                        <Navigation className="w-3.5 h-3.5 text-white" /> Map
                      </a>
                    </div>
                  ))
                ) : isLoadingDynamicFuel ? (
                  <div className="space-y-2" aria-label="Loading quick-lunch spots">
                    {[0, 1, 2, 3].map((idx) => (
                      <div key={idx} className="p-3.5 rounded-2xl bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] flex items-center justify-between gap-3 animate-pulse">
                        <div className="space-y-2 flex-1 min-w-0">
                          <div className="h-3.5 w-44 rounded bg-[#E6E0D6]" />
                          <div className="h-3 w-64 max-w-full rounded bg-[#EFECE6]" />
                        </div>
                        <div className="h-7 w-14 rounded-lg bg-[#E6E0D6] shrink-0" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] text-xs text-slate-600 font-semibold">
                    No Grab &amp; Go spots loaded yet for {primarySatVenueLabel}.
                  </div>
                )}
              </div>
            </div>
          ) : null;

          return (
          <div key="fuel" className="space-y-3 animate-in fade-in-50 duration-200 ease-out">
        {/* Compact 3-Pill Pace Segmented Toggle */}
        <div
          role="tablist"
          aria-label="Filter Fuel options by dining pace"
          className="bg-[#EFECE6] p-1 rounded-2xl border border-[#CFC7B8] grid grid-cols-3 gap-1"
        >
          {(
            [
              { id: "all", label: "All" },
              { id: "quick", label: "Quick / Grab & Go" },
              { id: "sit-down", label: "Sit-Down" },
            ] as const
          ).map((pill) => {
            const isSelected = fuelPaceFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setFuelPaceFilter(pill.id)}
                className={`rounded-xl px-2 py-2 text-[11px] font-extrabold tracking-tight transition-all cursor-pointer whitespace-nowrap ${
                  isSelected
                    ? "bg-[#0F1E36] text-white shadow-xs"
                    : "text-[#4B5563] hover:text-[#0F1E36]"
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
        {/* =========================================================
            MEAL INFO SECTION (Dynamically Computed Timestamps)
        ========================================================= */}
        <section id="section-meals" className="space-y-3 pt-1">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-1.5">
              <span className="p-1 rounded-md bg-white border border-[#DCE1E7] text-[#0B192C] shadow-2xs">
                <Utensils className="w-3.5 h-3.5" />
              </span>
              <h3 className="text-xs font-black tracking-tight uppercase text-[#0B192C]">
                {isLunch
                  ? "Midday Fuel (Grab & Go)"
                  : hasRealHotel
                    ? "Team Dinner & Reservation"
                    : "Post-Tournament Team Meal"}
              </h3>
            </div>

            {isAdmin && (
              <button
                type="button"
                onClick={handleToggleMealMode}
                className="px-2.5 py-1 rounded-full font-black text-[11px] tracking-wide uppercase text-[#0B192C] bg-[#EFEFEA] hover:bg-[#E5E5DF] border border-[#D1D5DB] active:scale-[0.97] transition-all cursor-pointer"
              >
                Admin Toggle: {isLunch ? "🌙 Show Dinner" : "🥪 Show Lunch"}
              </button>
            )}
          </div>

          {/* Downtime Window Card with Corrected Timestamps */}
          <div className="bg-white rounded-[26px] border-[1.5px] border-[#CFC7B8] shadow-[0_2px_0_0_rgba(15,30,54,0.08)] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-black tracking-tight uppercase text-[#0B192C] flex items-center gap-1.5">
                {isLunch ? <Salad className="w-4 h-4 text-[#0B192C]" /> : <Utensils className="w-4 h-4 text-[#0B192C]" />}
                {downtimeWindowLabel}
              </span>
              <span className="inline-flex items-center rounded-full bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black tracking-wide uppercase px-2.5 py-0.5 tabular-nums">
                {isSchedulePendingState
                  ? "TBD"
                  : isLunch && !hasSameDayBackToBack
                    ? "Overnight Break"
                    : `${windowHours}h ${windowRemainingMins}m Window`}
              </span>
            </div>
            
            <div className="mt-3 flex items-baseline justify-between border-t border-[#DCE1E7] pt-3">
              <div>
                <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                  {isLunch && !hasSameDayBackToBack ? "Schedule Status" : "Available Downtime"}
                </p>
                <p className="text-base font-black text-[#0B192C] tracking-tight mt-0.5 tabular-nums">
                  {isSchedulePendingState
                    ? "Schedule Pending"
                    : isLunch && !hasSameDayBackToBack
                      ? `Overnight Break — Next Tip-Off ${
                          overnightNextGame
                            ? `${overnightNextGame.dayLabel ? `${overnightNextGame.dayLabel}, ` : ""}${formatTime(overnightNextGame.tipOffMinutes)}`
                            : "TBD"
                        }`
                      : `${formatTime(activeWindowStart)} – ${formatTime(activeWindowEnd)}`}
                </p>
              </div>
              <div className="text-right">
                <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                  {isLunch
                    ? hasSameDayBackToBack
                      ? `Game ${lunchGameNext.gameNumber || 2} Arrival`
                      : "Next Venue Fuel"
                    : hasRealHotel
                      ? "Evening Wind-Down"
                      : "Post-Game Meal"}
                </p>
                <p className="text-sm font-black text-[#0B192C] mt-0.5 tabular-nums">
                  {isSchedulePendingState
                    ? "Updates once tip-offs drop"
                    : isLunch
                      ? hasSameDayBackToBack
                        ? `Arrive at venue by ${formatTime(activeWindowEnd)}`
                        : `Near ${overnightNextGame?.venueName || primarySatVenueLabel}`
                      : hasRealHotel
                        ? `Back at hotel by ${formatTime(activeWindowEnd)}`
                        : `Wrap up by ${formatTime(activeWindowEnd)}`}
                </p>
              </div>
            </div>
          </div>

          {/* Primary & Filtered Fuel Sections */}
          {isLunch && quickSectionNode}

          {showDinnerCard && (
            /* DINNER: FORMAL CONSENSUS & RESERVATION POLL */
            <div className="bg-white rounded-[26px] border-[1.5px] border-[#CFC7B8] shadow-[0_2px_0_0_rgba(15,30,54,0.08)] p-4 transition-all duration-300 ease-out animate-in fade-in-50 slide-in-from-bottom-2 space-y-3.5">

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black tracking-tight uppercase text-[#0B192C] flex items-center gap-1.5">
                  {isPollLocked ? <Lock className="w-3.5 h-3.5 text-[#10B981]" /> : <Timer className="w-3.5 h-3.5 text-[#0B192C]" />}
                  {isPollLocked ? "Confirmed Team Dinner Reservation" : "Team Dinner Reservation Poll"}
                </span>
                <span className="inline-flex items-center rounded-full bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black tracking-wide uppercase px-2.5 py-0.5 shrink-0 tabular-nums">
                  {totalVotesCast} votes cast
                </span>
              </div>

              {winningOption && (
                <div className="bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] rounded-2xl p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-black tracking-tight text-[#0B192C]">
                      🏆 CURRENT LEADER: {winningOption.name}
                    </span>
                    {isPollLocked && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/70 text-[11px] font-black uppercase tracking-wide px-2.5 py-0.5">
                        🎉 TEAM RESERVATION LOCKED
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-[#DCE1E7]">
                    <span className="text-xs font-black text-[#0B192C] tabular-nums">
                      Reservation Target: {winningOption.totalSeats || winningOption.votes * 2} Seats ({winningOptionPercent}%)
                    </span>
                    <span className="text-[11px] font-semibold text-[#1D2935] tabular-nums">
                      {confirmedPlayers} Players • {confirmedParents} Parents
                    </span>
                  </div>

                  {winningOption.isDelivery && (
                    <div className="text-[11px] text-[#1D2935] bg-white border border-[#DCE1E7] rounded-lg p-2.5 flex items-center justify-between font-semibold">
                      <span>Target Order: <strong className="font-black text-[#0B192C]">~{estimatedPizzas} Large Pizzas</strong></span>
                      <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">1 pie per 2.5 people</span>
                    </div>
                  )}

                  {isPollLocked && (
                    <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#DCE1E7]">
                      <span className="text-[11px] text-[#0B192C] flex items-center gap-1.5 font-bold tabular-nums">
                        <PhoneCall className="w-3.5 h-3.5 text-[#10B981]" /> {winningOption.phone}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <a
                          href={`tel:${winningOption.phone.replace(/[^0-9]/g, "")}`}
                          className="text-xs font-bold bg-[#0B192C] hover:bg-[#1A365D] text-white px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer"
                        >
                          <PhoneCall className="w-3 h-3 text-white" /> Call Restaurant
                        </a>
                        <a
                          href={getMapsUrl(`${winningOption.name} ${winningOption.address}`)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs font-bold bg-white hover:bg-[#EFEFEA] text-[#0B192C] border border-[#D1D5DB] px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer"
                        >
                          <Navigation className="w-3 h-3 text-[#0B192C]" /> Open in Maps
                        </a>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {isPollLocked && winningOption && !isVoterOfWinner && (
                <div className="bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] rounded-2xl p-4 space-y-2.5 animate-in fade-in duration-200 pointer-events-auto">
                  <div>
                    <span className="text-sm font-black text-[#0B192C] block">
                      {winningOption.name} won the vote!
                    </span>
                    <p className="text-xs text-[#1D2935] font-semibold mt-0.5 leading-relaxed">
                      You previously picked {options.find(o => o.id === userVotedOptionId)?.name || "another spot"}. Are you joining the team table?
                    </p>
                  </div>

                  {userRsvpSeats > 0 && !isEditingRsvp ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#DCE1E7]">
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200/70 text-xs font-bold px-2.5 py-1">
                        ✓ Your Party: {userRsvpSeats} Seats Added
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleAdjustRsvpSeats(-1)}
                          aria-label="Remove 1 RSVP seat"
                          className="w-7 h-7 flex items-center justify-center rounded-md bg-white hover:bg-slate-50 border border-[#D1D5DB] text-[#0B192C] font-bold text-xs active:scale-[0.95] transition-all cursor-pointer"
                        >
                          -
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAdjustRsvpSeats(1)}
                          aria-label="Add 1 RSVP seat"
                          className="w-7 h-7 flex items-center justify-center rounded-md bg-white hover:bg-slate-50 border border-[#D1D5DB] text-[#0B192C] font-bold text-xs active:scale-[0.95] transition-all cursor-pointer"
                        >
                          +
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsEditingRsvp(true)}
                          className="px-2.5 py-1 rounded-md bg-white hover:bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C] text-[11px] font-bold active:scale-[0.96] transition-all cursor-pointer"
                        >
                          Edit
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => handleCountUsIn(Math.max(2, userPartyTotal))}
                        className="flex-1 py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer bg-[#10B981] hover:bg-emerald-600 text-white shadow-xs"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Count Us In (+{Math.max(2, userPartyTotal)} seats)
                      </button>

                      <button
                        type="button"
                        onClick={handleSplitOff}
                        className={`py-2 px-3 rounded-lg text-xs font-semibold active:scale-[0.97] transition-all cursor-pointer ${
                          userFinalAttendance === "declined"
                            ? "bg-white text-[#0B192C] border border-[#D1D5DB]"
                            : "bg-transparent text-slate-600 hover:bg-white/70"
                        }`}
                      >
                        Splitting Off
                      </button>
                    </div>
                  )}
                </div>
              )}

              {isPollLocked && winningOption && isVoterOfWinner && (
                <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900 pointer-events-auto">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
                    <span className="font-bold text-[#1D2935]">
                      ✓ Your Party: {userRsvpSeats > 0 ? userRsvpSeats : userPartyTotal} Seats Added
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleAdjustRsvpSeats(-1)}
                      aria-label="Decrease seats"
                      className="w-7 h-7 flex items-center justify-center rounded-md bg-white hover:bg-slate-50 border border-[#E9E5DE] text-[#1D2935] font-bold text-xs active:scale-[0.95] transition-all cursor-pointer"
                    >
                      -
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAdjustRsvpSeats(1)}
                      aria-label="Increase seats"
                      className="w-7 h-7 flex items-center justify-center rounded-md bg-white hover:bg-slate-50 border border-[#E9E5DE] text-[#1D2935] font-bold text-xs active:scale-[0.95] transition-all cursor-pointer"
                    >
                      +
                    </button>
                    <span className="inline-flex items-center rounded-md bg-white border border-emerald-200 text-emerald-700 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5">
                      Confirmed
                    </span>
                  </div>
                </div>
              )}

              {!isPollLocked && (
                <div className="bg-[#F7F6F2] border border-[#DCE1E7] rounded-2xl p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black tracking-tight uppercase text-[#0B192C] flex items-center gap-1.5">
                      <UserCheck className="w-3.5 h-3.5 text-[#0B192C]" /> Your Family Count
                    </span>
                    <span className="inline-flex items-center rounded-full bg-white border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black tracking-wide uppercase px-2.5 py-0.5 tabular-nums">
                      {userPartyTotal} Seat{userPartyTotal > 1 ? "s" : ""}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="flex items-center justify-between bg-white border border-[#DCE1E7] rounded-lg px-2.5 py-1.5">
                      <span className="text-slate-600 font-bold text-[11px] uppercase">Players</span>
                      <div className="flex items-center gap-2 font-bold">
                        <button 
                          type="button"
                          onClick={() => updatePartyCounts(-1, 0)}
                          className="w-6 h-6 flex items-center justify-center rounded-md bg-[#F7F6F2] hover:bg-[#EFEFEA] border border-[#D1D5DB] active:scale-[0.96] text-[#0B192C] transition-all cursor-pointer"
                        >-</button>
                        <span className="w-4 text-center tabular-nums text-sm font-black text-[#0B192C]">{userParty.players}</span>
                        <button 
                          type="button"
                          onClick={() => updatePartyCounts(1, 0)}
                          className="w-6 h-6 flex items-center justify-center rounded-md bg-[#F7F6F2] hover:bg-[#EFEFEA] border border-[#D1D5DB] active:scale-[0.96] text-[#0B192C] transition-all cursor-pointer"
                        >+</button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between bg-white border border-[#DCE1E7] rounded-lg px-2.5 py-1.5">
                      <span className="text-slate-600 font-bold text-[11px] uppercase">Parents</span>
                      <div className="flex items-center gap-2 font-bold">
                        <button 
                          type="button"
                          onClick={() => updatePartyCounts(0, -1)}
                          className="w-6 h-6 flex items-center justify-center rounded-md bg-[#F7F6F2] hover:bg-[#EFEFEA] border border-[#D1D5DB] active:scale-[0.96] text-[#0B192C] transition-all cursor-pointer"
                        >-</button>
                        <span className="w-4 text-center tabular-nums text-sm font-black text-[#0B192C]">{userParty.parents}</span>
                        <button 
                          type="button"
                          onClick={() => updatePartyCounts(0, 1)}
                          className="w-6 h-6 flex items-center justify-center rounded-md bg-[#F7F6F2] hover:bg-[#EFEFEA] border border-[#D1D5DB] active:scale-[0.96] text-[#0B192C] transition-all cursor-pointer"
                        >+</button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {!isPollLocked && (
                <div className="grid grid-cols-2 gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setIsRestaurantModalOpen(true)}
                    className="py-2 px-3 rounded-lg bg-[#0B192C] hover:bg-[#1A365D] text-white text-xs font-bold flex items-center justify-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer shadow-xs"
                  >
                    <Plus className="w-3.5 h-3.5 text-white" /> Suggest a Spot
                  </button>

                  <button
                    type="button"
                    onClick={handleAddHotelPizzaPreset}
                    className="py-2 px-3 rounded-lg border border-[#D1D5DB] bg-[#EFEFEA] hover:bg-[#E5E5DF] text-xs font-bold text-[#0B192C] flex items-center justify-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer shadow-2xs"
                  >
                    <Pizza className="w-3.5 h-3.5 text-[#0B192C]" /> Lobby Pizza Pivot
                  </button>
                </div>
              )}

              {!isPollLocked && (
                <div className="bg-[#F7F6F2] border border-[#DCE1E7] rounded-xl p-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CalendarClock className="w-4 h-4 text-[#0B192C] shrink-0" />
                    <div>
                      <span className="text-xs font-black text-[#0B192C] block leading-tight">
                        Vote closes at {formatTime(voteClosingMinutes)}
                      </span>
                      <span className="text-[11px] font-medium text-slate-600 block leading-tight mt-0.5">
                        Manager will finalize reservation before tip-off
                      </span>
                    </div>
                  </div>
                  {isPollLockSoon ? (
                    <span className="inline-flex items-center rounded-full bg-white border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black tracking-wide uppercase px-2.5 py-0.5 shrink-0">
                      Locks Soon
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200/70 text-emerald-700 text-[11px] font-black tracking-wide uppercase px-2.5 py-0.5 shrink-0">
                      Poll Open
                    </span>
                  )}
                </div>
              )}

              <div className="space-y-2.5 pt-0.5">
                {normalizedDinnerOptions.length === 0 ? (
                  isLoadingDynamicFuel ? (
                    <div className="space-y-2.5" aria-label="Loading team dinner spots">
                      {[0, 1, 2, 3].map((idx) => (
                        <div key={idx} className="p-4 rounded-2xl bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] flex items-center justify-between gap-3 animate-pulse">
                          <div className="space-y-2 flex-1 min-w-0">
                            <div className="h-4 w-48 rounded bg-[#E6E0D6]" />
                            <div className="h-3 w-60 max-w-full rounded bg-[#EFECE6]" />
                          </div>
                          <div className="h-8 w-20 rounded-lg bg-[#E6E0D6] shrink-0" />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="p-4 rounded-2xl bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] text-xs text-slate-600 font-semibold">
                      No {fuelPaceFilter === "sit-down" ? "Sit-Down" : "team dinner"} spots loaded yet for {primarySatVenueLabel}.
                    </div>
                  )
                ) : normalizedDinnerOptions.map(option => {
                  const totalVotes = totalPollVotes;
                  const isWinner = totalVotes > 0 && winningOption?.id === option.id;
                  const isUserPick = userVotedOptionId === option.id;
                  const votePercent = totalVotes > 0 ? Math.round((option.votes / totalVotes) * 100) : 0;
                  const optionSeats = totalVotes > 0 ? (option.totalSeats || option.votes * 2) : 0;

                  if (isPollLocked && isWinner) {
                    return (
                      <div
                        key={option.id}
                        className="w-full p-4 rounded-xl border-2 border-emerald-500 bg-white text-left text-xs shadow-sm space-y-3 pointer-events-auto opacity-100"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="pr-2 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 mb-1">
                              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200/70 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5">
                                🎉 TEAM RESERVATION LOCKED
                              </span>
                              {renderPaceBadge(option.diningStyle)}
                              {isUserPick && (
                                <span className="inline-flex items-center rounded-full bg-[#EFEFEA] text-[#0B192C] border border-[#D1D5DB] text-[11px] font-black tracking-wide uppercase px-2.5 py-0.5">
                                  Your Vote
                                </span>
                              )}
                            </div>
                            <span className="text-base font-black tracking-tight block text-[#0B192C]">
                              {option.name}
                            </span>
                            <span className="text-[11px] text-slate-500 block mt-0.5 font-medium">
                              {option.type} • <span className="font-bold text-[#1D2935]">{option.playerCount}p + {option.parentCount} adults</span>
                            </span>
                          </div>

                          <div className="shrink-0 text-right pl-2">
                            <span className="font-bold px-2.5 py-1 rounded-md text-xs block tabular-nums bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                              {optionSeats} seats confirmed
                            </span>
                            <span className="text-[10px] text-slate-500 block mt-1 uppercase tracking-wider tabular-nums font-bold">
                              {option.votes} votes ({votePercent}%)
                            </span>
                          </div>
                        </div>

                        <div className="h-1.5 w-full bg-[#F7F6F2] border border-[#DCE1E7] rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#0B192C] transition-all duration-300"
                            style={{ width: `${totalVotes > 0 ? votePercent : 0}%` }}
                          />
                        </div>

                        {/* Interactive Post-Lock Headcount RSVP Bar on Winning Card */}
                        <div className="bg-[#F7F6F2] border border-emerald-500/35 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2">
                          {userRsvpSeats > 0 ? (
                            <>
                              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0B192C]">
                                <CheckCircle2 className="w-3.5 h-3.5 text-[#10B981]" />
                                Your Party: {userRsvpSeats} Seats Added
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleAdjustRsvpSeats(-1)}
                                  className="w-7 h-7 flex items-center justify-center rounded-md bg-white hover:bg-slate-50 border border-[#D1D5DB] text-[#0B192C] font-bold text-xs active:scale-[0.95] transition-all cursor-pointer"
                                >
                                  -
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleAdjustRsvpSeats(1)}
                                  className="w-7 h-7 flex items-center justify-center rounded-md bg-white hover:bg-slate-50 border border-[#D1D5DB] text-[#0B192C] font-bold text-xs active:scale-[0.95] transition-all cursor-pointer"
                                >
                                  +
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setIsEditingRsvp((prev) => !prev)}
                                  className="px-2 py-1 rounded-md bg-white hover:bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C] text-[10px] font-bold uppercase cursor-pointer"
                                >
                                  Edit
                                </button>
                              </div>
                            </>
                          ) : (
                            <>
                              <span className="text-xs font-semibold text-[#1D2935]">
                                Joining the winning team table?
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCountUsIn(Math.max(2, userPartyTotal))}
                                className="bg-[#10B981] hover:bg-emerald-600 text-white font-bold text-xs px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer shadow-2xs"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" /> Count Us In (+{Math.max(2, userPartyTotal)} Seats)
                              </button>
                            </>
                          )}
                        </div>

                        <div className="pt-2 flex items-center justify-end gap-2 border-t border-[#DCE1E7]">
                          <a
                            href={`tel:${option.phone.replace(/[^0-9]/g, "")}`}
                            className="bg-[#0B192C] hover:bg-[#1A365D] text-white font-bold text-xs px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer"
                          >
                            <PhoneCall className="w-3 h-3 text-white" /> Call Restaurant
                          </a>
                          <a
                            href={getMapsUrl(`${option.name} ${option.address}`)}
                            target="_blank"
                            rel="noreferrer"
                            className="bg-[#EFEFEA] hover:bg-[#E5E5DF] text-[#0B192C] border border-[#D1D5DB] font-bold text-xs px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer"
                          >
                            <Navigation className="w-3 h-3 text-[#0B192C]" /> Open in Maps
                          </a>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <button
                      key={option.id}
                      type="button"
                      disabled={isPollLocked}
                      onClick={() => handleVote(option.id)}
                      className={`w-full p-3.5 rounded-2xl border text-left flex items-center justify-between text-xs transition-all duration-150 ease-out relative ${
                        isPollLocked
                          ? "bg-[#F7F6F2] border-[#DCE1E7] opacity-55 pointer-events-none cursor-default"
                          : isUserPick
                            ? "bg-[#F7F6F2] border-2 border-[#0B192C] shadow-xs cursor-pointer active:scale-[0.98]"
                            : totalVotes > 0 && isWinner
                              ? "bg-white border-[1.5px] border-[#0B192C]/40 shadow-xs cursor-pointer active:scale-[0.98]"
                              : "bg-white border-[#DCE1E7] hover:border-[#0B192C]/35 shadow-2xs cursor-pointer active:scale-[0.98]"
                      }`}
                    >
                      <div className="pr-2 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-black tracking-tight block text-[#0B192C]">
                            {option.name}
                          </span>
                          {renderPaceBadge(option.diningStyle)}
                          {totalVotes > 0 && isWinner && !isPollLocked && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black tracking-wide uppercase px-2.5 py-0.5">
                              <Trophy className="w-2.5 h-2.5 text-[#0B192C]" /> Leading
                            </span>
                          )}
                          {isUserPick && (
                            <span className="inline-flex items-center rounded-full bg-white border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black tracking-wide uppercase px-2.5 py-0.5">
                              Your Vote
                            </span>
                          )}
                          {option.isCustom && !(totalVotes > 0 && isWinner) && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black tracking-wide uppercase px-2.5 py-0.5">
                              <Sparkles className="w-2.5 h-2.5 text-[#0B192C]" /> Parent Pick
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-500 block mt-0.5 font-medium">
                          {option.type} • <span className="font-semibold text-[#1D2935]">{option.playerCount}p + {option.parentCount} adults</span>
                        </span>
                        <div className="mt-2 h-1.5 w-full bg-[#F1F3F5] border border-[#DCE1E7] rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#0B192C] transition-all duration-300"
                            style={{ width: `${totalVotes > 0 ? votePercent : 0}%` }}
                          />
                        </div>
                      </div>

                      <div className="shrink-0 text-right pl-2">
                        {isPollLocked ? (
                          <span className="inline-flex items-center gap-1 bg-white text-slate-500 border border-[#D1D5DB] px-2.5 py-1 rounded-md text-[11px] font-semibold">
                            🔒 Closed
                          </span>
                        ) : (
                          <span className={`font-black px-2.5 py-1 rounded-lg text-xs block tabular-nums ${
                            totalVotes > 0 && isWinner 
                              ? "bg-[#EFEFEA] text-[#0B192C] border border-[#D1D5DB]" 
                              : isUserPick
                                ? "bg-[#0B192C] text-white"
                                : "bg-[#F7F6F2] text-[#0B192C] border border-[#D1D5DB]"
                          }`}>
                            {option.votes} votes ({optionSeats} seats)
                          </span>
                        )}
                        <span className="text-[10px] font-semibold text-slate-500 block mt-1 uppercase tracking-wider tabular-nums">
                          {isPollLocked ? `${option.votes} votes (${optionSeats} seats)` : `${votePercent}% of vote`}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {!isLunch && quickSectionNode}
        </section>

        {/* Sideline Fuel / Coffee Radar */}
        {showCoffeeCard && (
        <section id="section-coffee" className="bg-white rounded-[26px] p-4 shadow-[0_2px_0_0_rgba(15,30,54,0.08)] border-[1.5px] border-[#CFC7B8] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C]">
                <Coffee className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-xs font-black tracking-tight uppercase text-[#0B192C]">
                  Sideline Fuel
                </h3>
                <span className="text-[11px] text-slate-500 font-medium">
                  Coffee Radar &amp; Parent Pit Stops near {primarySatVenueLabel}
                </span>
              </div>
            </div>
            <span className="inline-flex items-center rounded-full bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black tracking-wide uppercase px-2.5 py-0.5">
              Near Venue
            </span>
          </div>

          <div className="space-y-2">
            {normalizedCoffeeSpots.length > 0 ? (
              normalizedCoffeeSpots.map((spot, i) => (
                <div key={i} className="flex items-center justify-between gap-2 p-3.5 rounded-2xl bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] hover:border-[#0B192C]/30 text-xs transition-colors">
                  <div className="pr-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-black tracking-tight text-[#0B192C]">{spot.name}</span>
                      {renderPaceBadge(spot.diningStyle)}
                      <span className="inline-flex items-center rounded-full bg-white border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black tracking-wide uppercase px-2 py-0.5">
                        {spot.type}
                      </span>
                    </div>
                    <span className="text-xs text-[#1D2935] block mt-1 font-semibold leading-relaxed">
                      {spot.distance} • <span className="text-slate-600 font-medium">{spot.note}</span>
                    </span>
                  </div>
                  <a 
                    href={getGoogleMapsSearchUrl(`${spot.name.split(" (")[0]}, ${spot.address}`)} 
                    target="_blank" 
                    rel="noreferrer"
                    className="shrink-0 bg-[#0B192C] hover:bg-[#1A365D] text-white px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer"
                  >
                    <Navigation className="w-3.5 h-3.5 text-white" /> Map
                  </a>
                </div>
              ))
            ) : isLoadingDynamicFuel ? (
              <div className="space-y-2" aria-label="Loading coffee spots">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="p-3.5 rounded-2xl bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] flex items-center justify-between gap-3 animate-pulse">
                    <div className="space-y-2 flex-1 min-w-0">
                      <div className="h-3.5 w-40 rounded bg-[#E6E0D6]" />
                      <div className="h-3 w-56 max-w-full rounded bg-[#EFECE6]" />
                    </div>
                    <div className="h-7 w-14 rounded-lg bg-[#E6E0D6] shrink-0" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] space-y-2.5">
                <div className="text-xs text-slate-600 font-semibold">
                  No coffee spots loaded yet for {primarySatVenueLabel}.
                </div>
                <button
                  type="button"
                  onClick={() => setIsRestaurantModalOpen(true)}
                  className="w-full rounded-xl bg-[#0F1E36] hover:bg-[#1A365D] text-white text-xs font-bold px-3 py-2 transition-colors cursor-pointer"
                >
                  + Suggest a Spot
                </button>
              </div>
            )}
          </div>
        </section>
        )}

        {/* Hwy 401 Corridor Team Food Stops (hidden for short-haul <90m drives) */}
        {(() => {
          const filteredCorridorSpots = corridorFoodSpots
            .map((spot) => ({
              ...spot,
              diningStyle: inferDiningStyle(
                {
                  name: spot.title,
                  type: spot.milestoneTag,
                  note: spot.fuelAndCoffeeOptions,
                },
                "quick"
              ),
            }))
            .filter(
              (spot) => fuelPaceFilter === "all" || spot.diningStyle === fuelPaceFilter
            );
          if (filteredCorridorSpots.length === 0) return null;
          return (
        <section id="section-corridor-food" className="bg-white rounded-[26px] p-4 shadow-[0_2px_0_0_rgba(15,30,54,0.08)] border-[1.5px] border-[#CFC7B8] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C]">
                <Car className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-xs font-black tracking-tight uppercase text-[#0B192C]">
                  Hwy 401 Corridor Team Food Stops
                </h3>
                <span className="text-[11px] text-slate-500 font-medium">En-Route Fuel Along Ottawa ➔ {tournament.city.split(",")[0]} Drive</span>
              </div>
            </div>
            <span className="inline-flex items-center rounded-full bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black tracking-wide uppercase px-2.5 py-0.5">
              401 Corridor
            </span>
          </div>

          <div className="space-y-2">
            {filteredCorridorSpots.map((spot) => (
              <div key={spot.id} className="flex items-center justify-between gap-2 p-3.5 rounded-2xl bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] hover:border-[#0B192C]/30 text-xs transition-colors">
                <div className="pr-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-black tracking-tight text-[#0B192C]">{spot.title}</span>
                    {renderPaceBadge(spot.diningStyle)}
                    <span className="inline-flex items-center rounded-full bg-white border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black tracking-wide uppercase px-2 py-0.5">
                      {spot.milestoneTag}
                    </span>
                  </div>
                  <span className="text-xs text-[#1D2935] block mt-1 font-semibold leading-relaxed">
                    {spot.elapsedDriveLabel} • <span className="text-slate-600 font-medium">{spot.fuelAndCoffeeOptions}</span>
                  </span>
                </div>
                <a
                  href={spot.googleMapsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="shrink-0 bg-[#0B192C] hover:bg-[#1A365D] text-white px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer"
                >
                  <Navigation className="w-3.5 h-3.5 text-white" /> Map
                </a>
              </div>
            ))}
          </div>
        </section>
          );
        })()}

        {/* Dual Prominent Share Buttons (Bottom of Fuel Tab) */}
        <div className="space-y-1.5 pt-1">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handlePassToMyTeam}
              className="min-h-[40px] rounded-xl bg-[#0F1E36] hover:bg-[#1A365D] text-white text-xs font-bold px-3 py-2 flex items-center justify-center gap-1.5 shadow-xs active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Pass to my team</span>
            </button>
            <button
              type="button"
              onClick={handleShareWithAnotherSquad}
              className="min-h-[40px] rounded-xl bg-[#F7F3EA] hover:bg-[#EFE8D8] border-[1.5px] border-[#C5B198] text-[#0F1E36] text-xs font-bold px-3 py-2 flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Share with a Squad</span>
            </button>
          </div>
          {quickShareToast && (
            <div
              role="status"
              aria-live="polite"
              className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1 text-center"
            >
              ✓ {quickShareToast}
            </div>
          )}
        </div>

          </div>
          );
        })()}

        {(activeTab === "travel" || activeTab === "hotel") && (() => {
          const hotelAlerts = alerts.filter(a => a.gameId === "hotel");
          return (
          <div key="travel" className="space-y-3 animate-in fade-in-50 duration-200 ease-out">
        {/* =========================================================
            ANY-CITY TRAVEL CORRIDOR & HIGHWAY PIT STOPS ENGINE
        ========================================================= */}
        <section id="section-corridor" className="space-y-2.5 pt-1">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-1.5">
              <span className="p-1 rounded-md bg-white border border-[#DCE1E7] text-[#0B192C] shadow-2xs">
                <Car className="w-3.5 h-3.5" />
              </span>
              <h3 className="text-xs font-black tracking-tight uppercase text-[#0B192C]">
                {isLocalHomeTournament
                  ? "Local Venue & Arrival Logistics"
                  : "Travel Corridor & Highway Pit Stops"}
              </h3>
            </div>
            {!isLocalHomeTournament && (
              <span className="inline-flex items-center rounded-full bg-white border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black tracking-wide uppercase px-2.5 py-0.5 tabular-nums">
                {isLoadingTravelRoute && !corridorPlan.isDynamicRoute
                  ? "Mapping Route..."
                  : `${corridorPlan.stops.length} ${corridorPlan.stops.length === 1 ? "Stop" : "Stops"} Mapped`}
              </span>
            )}
          </div>

          <div className="bg-white rounded-[26px] border-[1.5px] border-[#CFC7B8] shadow-[0_2px_0_0_rgba(15,30,54,0.08)] p-4 space-y-3.5">
            {/* Compact Editable Starting Location Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleApplyOriginLocation(originInputDraft);
              }}
              className="bg-[#F7F6F2] border border-[#DCE1E7] rounded-2xl p-2.5 space-y-1.5"
            >
              <label
                htmlFor="travel-starting-from-input"
                className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-slate-600 px-0.5"
              >
                <MapPin className="w-3 h-3 text-[#0F2942]" aria-hidden="true" />
                <span>Starting From</span>
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="travel-starting-from-input"
                  type="text"
                  value={originInputDraft}
                  onChange={(e) => setOriginInputDraft(e.target.value)}
                  placeholder="City, Province/State or Address (e.g., Kanata, ON)"
                  className="flex-1 min-w-0 bg-white border border-[#D1D5DB] rounded-xl px-3 py-2 text-xs font-bold text-[#0B192C] placeholder:text-slate-400 focus:border-[#0F2942] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isLoadingTravelRoute || !originInputDraft.trim()}
                  className="shrink-0 bg-[#0F2942] hover:bg-[#1A365D] disabled:opacity-60 text-white text-xs font-bold px-3.5 py-2 rounded-xl transition-all active:scale-[0.98] cursor-pointer whitespace-nowrap"
                >
                  {isLoadingTravelRoute ? "Routing..." : "Update Route"}
                </button>
              </div>
            </form>

            {!isLocalHomeTournament && (
              /* Inline 2-Way Direction Segmented Control: [ ➔ To Tournament | ↺ Trip Home ] */
              <div className="grid grid-cols-2 gap-1 bg-[#F7F6F2] border border-[#DCE1E7] p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => handleSetCorridorDirection("to_tournament")}
                  className={`py-1.5 px-3 rounded-lg text-xs tracking-tight flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-[0.98] ${
                    corridorDirection === "to_tournament"
                      ? "bg-white text-[#0B192C] font-black border border-[#D1D5DB] shadow-2xs"
                      : "text-slate-500 hover:text-[#0B192C] font-medium border border-transparent"
                  }`}
                >
                  <span>➔ To Tournament</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSetCorridorDirection("trip_home")}
                  className={`py-1.5 px-3 rounded-lg text-xs tracking-tight flex items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-[0.98] ${
                    corridorDirection === "trip_home"
                      ? "bg-white text-[#0B192C] font-black border border-[#D1D5DB] shadow-2xs"
                      : "text-slate-500 hover:text-[#0B192C] font-medium border border-transparent"
                  }`}
                >
                  <span>↺ Trip Home</span>
                </button>
              </div>
            )}

            {/* Route Header & Origin Quick Selector Popover */}
            <div className="relative">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  {isLoadingTravelRoute && !corridorPlan.isDynamicRoute && !isLocalHomeTournament ? (
                    <div className="h-5 w-52 max-w-full rounded-full bg-slate-200 animate-pulse" />
                  ) : (
                    <span className="inline-flex items-center rounded-full bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C] text-[11px] font-black tracking-wide uppercase px-2.5 py-0.5">
                      {isLocalHomeTournament
                        ? "HOME TOURNAMENT • LOCAL VENUE"
                        : corridorPlan.highwayRouteSummary}
                    </span>
                  )}
                  {isLocalHomeTournament ? (
                    <>
                      <h4 className="text-base sm:text-lg font-black text-[#0B192C] tracking-tight mt-1.5">
                        {corridorDestinationVenue}
                      </h4>
                      <p className="text-xs text-slate-600 font-semibold mt-0.5">
                        {corridorDestinationAddress || effectiveTournamentCity}
                      </p>
                    </>
                  ) : (
                    <>
                      <h4 className="text-base sm:text-lg font-black text-[#0B192C] tracking-tight mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span>{corridorPlan.origin}</span>
                        <span className="text-slate-400">➔</span>
                        <span>{corridorPlan.destination}</span>
                      </h4>
                      <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                        {corridorDirection === "trip_home" ? "Return Target:" : "Target Base Camp:"}{" "}
                        <span className="text-[#1D2935] font-semibold">{corridorPlan.destinationVenue}</span>
                      </p>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setIsOriginPopoverOpen((prev) => !prev);
                    setIsCustomOriginMode(false);
                  }}
                  aria-expanded={isOriginPopoverOpen}
                  className="shrink-0 bg-[#EFEFEA] hover:bg-[#E5E5DF] text-[#0B192C] border border-[#D1D5DB] px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 active:scale-[0.97] transition-all cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5 text-[#0B192C]" />
                  <span>{corridorDirection === "trip_home" ? "Home City" : "Origin"}</span>
                  <ChevronDown className={`w-3.5 h-3.5 text-slate-500 transition-transform ${isOriginPopoverOpen ? "rotate-180" : ""}`} />
                </button>
              </div>

              {/* Quick Origin Selector Popover */}
              {isOriginPopoverOpen && (
                <div className="mt-3 bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] rounded-2xl p-3.5 space-y-2.5 shadow-sm animate-in fade-in-50 slide-in-from-top-1 duration-150">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] uppercase tracking-wider text-slate-500 font-bold">
                      Select Home / Departure Origin (North America)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setIsOriginPopoverOpen(false);
                        setIsCustomOriginMode(false);
                      }}
                      className="text-slate-500 hover:text-[#0B192C] p-0.5 rounded cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    {originPresets.map((preset) => {
                      const isCustomOption = preset === "Custom..." || preset === "Custom City / Zip...";
                      const isSelected = isCustomOption
                        ? isCustomOriginMode
                        : !isCustomOriginMode && departureOrigin.toLowerCase() === preset.toLowerCase();
                      return (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => handleSelectOriginPreset(preset)}
                          className={`py-2 px-2.5 rounded-lg text-left text-xs border transition-all cursor-pointer active:scale-[0.98] truncate ${
                            isSelected
                              ? "bg-[#EFEFEA] text-[#0B192C] font-black border-[#0B192C]"
                              : "bg-white text-[#1D2935] font-medium border-[#D1D5DB] hover:border-[#0B192C]/45"
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    })}
                  </div>

                  {isCustomOriginMode && (
                    <form onSubmit={handleApplyCustomOrigin} className="pt-1 flex items-center gap-2">
                      <input
                        type="text"
                        value={customOriginDraft}
                        onChange={(e) => setCustomOriginDraft(e.target.value)}
                        placeholder="Enter any North American city or postal/zip code..."
                        autoFocus
                        className="flex-1 bg-white border border-[#D1D5DB] rounded-lg px-2.5 py-1.5 text-xs text-[#1D2935] placeholder:text-slate-400 focus:border-[#0B192C] focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="bg-[#0B192C] hover:bg-[#1A365D] text-white text-xs font-bold px-3 py-1.5 rounded-lg transition-all cursor-pointer shrink-0"
                      >
                        Set Route
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>

            {isLocalHomeTournament ? (
              <div className="space-y-3 border-t border-[#DCE1E7] pt-3">
                <div className="text-xs text-[#1D2935] font-semibold leading-relaxed bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] rounded-2xl p-3.5 flex items-center gap-2.5">
                  <Clock className="w-4 h-4 text-[#0B192C] shrink-0" />
                  <span>
                    Local venue in {effectiveTournamentCity}. Arrive 30 min prior to tip-off for warm-up and check-in.
                  </span>
                </div>

                <a
                  href={
                    corridorPlan.destinationMapsUrl ||
                    getGoogleMapsSearchUrl(
                      corridorDestinationAddress || corridorDestinationVenue || effectiveTournamentCity
                    )
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] flex items-center justify-center gap-2 w-full py-2.5 px-4 rounded-xl bg-[#0F2942] text-white text-xs font-bold hover:bg-[#1A365D] transition-colors shadow-xs"
                >
                  <svg aria-hidden="true" className="w-4 h-4 fill-current shrink-0" viewBox="0 0 24 24">
                    <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
                  </svg>
                  <span>Open Venue in Google Maps</span>
                </a>
              </div>
            ) : (
            <>
            {/* Telemetry Summary: Drive Duration & Recommended Departure Call */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-[#DCE1E7] pt-3">
              <div className="bg-[#F7F6F2] border border-[#DCE1E7] rounded-xl p-2.5">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                  Est. Drive Time &amp; Distance
                </span>
                {isLoadingTravelRoute && !corridorPlan.isDynamicRoute ? (
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="h-5 w-20 rounded-md bg-slate-200 animate-pulse" />
                    <div className="h-4 w-16 rounded-md bg-slate-200 animate-pulse" />
                  </div>
                ) : (
                  <>
                    <div className="mt-1 flex flex-wrap items-baseline gap-1.5">
                      <span className="text-sm sm:text-base font-black text-[#0B192C] tabular-nums">
                        {corridorPlan.durationLabel}
                      </span>
                      {corridorPlan.distanceKm > 0 && (
                        <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                          ({corridorPlan.distanceKm} km road)
                        </span>
                      )}
                    </div>
                    {corridorPlan.isDynamicRoute && corridorPlan.pitStopBufferMinutes > 0 && (
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-white border border-[#DCE1E7] text-[10px] font-semibold text-slate-600 tabular-nums">
                          {corridorPlan.totalDurationLabel} total
                          {corridorPlan.stops.length > 0
                            ? ` w/ ${corridorPlan.stops.length} ${corridorPlan.stops.length === 1 ? "stop" : "stops"}`
                            : ` (+${corridorPlan.pitStopBufferMinutes}m buffer)`}
                        </span>
                        {corridorPlan.stops.length > 0 && (
                          <span className="text-[10px] text-slate-500 tabular-nums">
                            +{corridorPlan.pitStopBufferMinutes}m pit stops
                          </span>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>

              {(() => {
                const activeLegKey = corridorDirection === "trip_home" ? "returnTrip" : "outbound";
                const legOverride = personalTrip[activeLegKey] || {};
                const hasLegOverride = Boolean(
                  legOverride.date || legOverride.time || legOverride.origin || legOverride.notes
                );
                const defaultLegDate =
                  activeLegKey === "returnTrip"
                    ? (games[games.length - 1] as any)?.dateStr || "2026-11-22"
                    : (games[0] as any)?.dateStr || "2026-11-21";

                const formatLegDisplay = () => {
                  const parts: string[] = [];
                  if (legOverride.date) {
                    const d = new Date(`${legOverride.date}T12:00:00`);
                    if (!Number.isNaN(d.getTime())) {
                      parts.push(
                        new Intl.DateTimeFormat("en-US", {
                          weekday: "short",
                          month: "short",
                          day: "numeric",
                        }).format(d)
                      );
                    } else {
                      parts.push(legOverride.date);
                    }
                  }
                  if (legOverride.time) {
                    const tm = legOverride.time.match(/^(\d{1,2}):(\d{2})$/);
                    if (tm) {
                      const h24 = parseInt(tm[1], 10);
                      const m = tm[2];
                      const mer = h24 >= 12 ? "PM" : "AM";
                      const h12 = h24 % 12 || 12;
                      parts.push(`${h12}:${m} ${mer}`);
                    } else {
                      parts.push(legOverride.time);
                    }
                  }
                  return parts.join(" • ");
                };

                const formattedOverride = formatLegDisplay();

                return (
                  <div className="bg-[#F7F6F2] border border-[#DCE1E7] rounded-xl p-3 space-y-2 min-w-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                        <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                          {hasLegOverride
                            ? activeLegKey === "returnTrip"
                              ? "MY RETURN DEPARTURE"
                              : "MY DEPARTURE PLAN"
                            : corridorPlan.recommendedDepartureTitle}
                        </span>
                        {hasLegOverride && (
                          <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[9px] font-black uppercase tracking-wider px-2 py-0.5">
                            Saved to your device
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setPersonalDateInput(legOverride.date || defaultLegDate);
                          setPersonalTimeInput(legOverride.time || "");
                          setPersonalOriginInput(legOverride.origin || "");
                          setPersonalNotesInput(legOverride.notes || "");
                          setIsEditingPersonalTrip((prev) => !prev);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0F2942] hover:text-[#1A365D] bg-white border border-[#DCE1E7] rounded-lg px-2 py-1 shadow-2xs cursor-pointer shrink-0"
                      >
                        <Pencil className="w-3 h-3" aria-hidden="true" />
                        <span>Edit My Trip</span>
                      </button>
                    </div>

                    {!isEditingPersonalTrip ? (
                      <div className="space-y-1">
                        <span className="text-sm sm:text-base font-black text-[#0B192C] block tabular-nums">
                          {formattedOverride || corridorPlan.recommendedDepartureLabel}
                        </span>
                        {legOverride.origin && (
                          <span className="text-xs font-semibold text-[#0F2942] block">
                            Starting from: {legOverride.origin}
                          </span>
                        )}
                        {legOverride.notes && (
                          <span className="text-xs font-medium text-[#5C6B7B] block">
                            {legOverride.notes}
                          </span>
                        )}
                      </div>
                    ) : (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const nextLeg = {
                            date: personalDateInput.trim() || undefined,
                            time: personalTimeInput.trim() || undefined,
                            origin:
                              activeLegKey === "outbound"
                                ? personalOriginInput.trim() || undefined
                                : undefined,
                            notes: personalNotesInput.trim() || undefined,
                          };
                          const hasAny = Boolean(
                            nextLeg.date || nextLeg.time || nextLeg.origin || nextLeg.notes
                          );
                          const updatedTrip = { ...personalTrip };
                          if (hasAny) {
                            updatedTrip[activeLegKey] = nextLeg;
                          } else {
                            delete updatedTrip[activeLegKey];
                          }
                          try {
                            if (updatedTrip.outbound || updatedTrip.returnTrip) {
                              window.localStorage.setItem(
                                `awayday_personal_trip_${slug}`,
                                JSON.stringify(updatedTrip)
                              );
                            } else {
                              window.localStorage.removeItem(`awayday_personal_trip_${slug}`);
                            }
                            setPersonalTrip(updatedTrip);
                          } catch {
                            // Ignore storage errors
                          }
                          setIsEditingPersonalTrip(false);
                        }}
                        className="space-y-2.5 pt-1"
                      >
                        <div className="grid grid-cols-2 gap-2">
                          <div className="min-w-0">
                            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                              Departure Date
                            </label>
                            <input
                              type="date"
                              value={personalDateInput}
                              onChange={(e) => setPersonalDateInput(e.target.value)}
                              className="w-full rounded-lg bg-white border border-[#DCE1E7] px-2 py-1.5 text-xs font-bold text-[#0B192C] focus:border-[#0F2942] focus:outline-none"
                            />
                          </div>
                          <div className="min-w-0">
                            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                              Departure Time
                            </label>
                            <input
                              type="time"
                              value={personalTimeInput}
                              onChange={(e) => setPersonalTimeInput(e.target.value)}
                              className="w-full rounded-lg bg-white border border-[#DCE1E7] px-2 py-1.5 text-xs font-bold text-[#0B192C] focus:border-[#0F2942] focus:outline-none"
                            />
                          </div>
                        </div>
                        {activeLegKey === "outbound" && (
                          <div>
                            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                              Starting From (Optional)
                            </label>
                            <input
                              type="text"
                              value={personalOriginInput}
                              onChange={(e) => setPersonalOriginInput(e.target.value)}
                              placeholder={departureOrigin}
                              className="w-full rounded-lg bg-white border border-[#DCE1E7] px-2.5 py-1.5 text-xs font-semibold text-[#0B192C] focus:border-[#0F2942] focus:outline-none"
                            />
                          </div>
                        )}
                        <div>
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                            Notes (Optional)
                          </label>
                          <input
                            type="text"
                            value={personalNotesInput}
                            onChange={(e) => setPersonalNotesInput(e.target.value)}
                            placeholder="e.g., Arriving Friday night / leaving Monday AM"
                            className="w-full rounded-lg bg-white border border-[#DCE1E7] px-2.5 py-1.5 text-xs font-medium text-[#0B192C] focus:border-[#0F2942] focus:outline-none"
                          />
                        </div>
                        <p className="text-[10px] font-medium text-slate-500">
                          Saved to your device — does not change the shared team schedule.
                        </p>
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <button
                            type="submit"
                            className="rounded-lg bg-[#0F2942] hover:bg-[#1A365D] text-white text-xs font-bold px-3 py-1.5 cursor-pointer transition-colors"
                          >
                            Save
                          </button>
                          {hasLegOverride && (
                            <button
                              type="button"
                              onClick={() => {
                                const updatedTrip = { ...personalTrip };
                                delete updatedTrip[activeLegKey];
                                try {
                                  if (updatedTrip.outbound || updatedTrip.returnTrip) {
                                    window.localStorage.setItem(
                                      `awayday_personal_trip_${slug}`,
                                      JSON.stringify(updatedTrip)
                                    );
                                  } else {
                                    window.localStorage.removeItem(`awayday_personal_trip_${slug}`);
                                  }
                                } catch {
                                  // Ignore storage errors
                                }
                                setPersonalTrip(updatedTrip);
                                setPersonalDateInput("");
                                setPersonalTimeInput("");
                                setPersonalOriginInput("");
                                setPersonalNotesInput("");
                                setIsEditingPersonalTrip(false);
                              }}
                              className="text-xs font-bold text-[#0F2942] hover:underline px-2 py-1.5 cursor-pointer"
                            >
                              Reset to team default
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setIsEditingPersonalTrip(false)}
                            className="text-xs font-semibold text-slate-500 hover:text-[#0B192C] px-2 py-1.5 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })()}
            </div>

            {(() => {
              const isTripHome = corridorDirection === "trip_home";
              const activeOverride = isTripHome ? personalTrip.returnTrip : personalTrip.outbound;
              const hasActiveOverride = Boolean(
                activeOverride?.date || activeOverride?.time || activeOverride?.origin || activeOverride?.notes
              );
              const homeDestination = (personalTrip.outbound?.origin || departureOrigin || "Ottawa, ON").trim();
              const returnOrigin =
                games[games.length - 1]?.venueAddress ||
                tournament.hotel.address ||
                tournament.city ||
                "Brampton, ON";

              let contextNoteText = corridorPlan.departureContextNote;
              if (hasActiveOverride) {
                if (isTripHome) {
                  let etaLabel = "";
                  if (activeOverride?.time) {
                    const tm = activeOverride.time.match(/^(\d{1,2}):(\d{2})$/);
                    if (tm) {
                      const depMins = parseInt(tm[1], 10) * 60 + parseInt(tm[2], 10);
                      const etaTotal = (depMins + (corridorPlan.durationMinutes || 260)) % 1440;
                      const etaH24 = Math.floor(etaTotal / 60);
                      const etaM = String(etaTotal % 60).padStart(2, "0");
                      const etaMer = etaH24 >= 12 ? "PM" : "AM";
                      const etaH12 = etaH24 % 12 || 12;
                      etaLabel = ` • Est. Home ETA ~${etaH12}:${etaM} ${etaMer}`;
                    }
                  }
                  contextNoteText = `Custom return schedule saved to your device (${corridorPlan.durationLabel} drive to ${homeDestination})${etaLabel}`;
                } else {
                  const startNote = activeOverride?.origin ? ` from ${activeOverride.origin}` : "";
                  contextNoteText = `Custom outbound departure${startNote} saved to your device (${corridorPlan.durationLabel} drive)`;
                }
              }

              const outboundDestinationLabel =
                (hasRealHotel ? tournament.hotel.name : "") ||
                primarySatGame?.venueName ||
                tournament.primaryHub ||
                tournament.city ||
                "Tournament Venue";

              const effectiveOutboundOrigin = (
                personalTrip.outbound?.origin ||
                departureOrigin ||
                "Ottawa, ON"
              ).trim();
              const effectiveOutboundDest =
                routeDestinationQuery || corridorDestinationAddress || outboundDestinationLabel;

              const mapsHref = isTripHome
                ? getGoogleMapsDirectionsUrl(returnOrigin, homeDestination)
                : getGoogleMapsDirectionsUrl(effectiveOutboundOrigin, effectiveOutboundDest);

              const mapsLabel = isTripHome
                ? `Route Home to ${homeDestination} in Google Maps`
                : `Open Route in Google Maps`;

              return (
                <>
                  <div className="text-xs text-[#1D2935] font-semibold leading-relaxed bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] rounded-2xl p-4 flex items-center gap-2.5">
                    <Clock className="w-4 h-4 text-[#0B192C] shrink-0" />
                    <span>{contextNoteText}</span>
                  </div>

                  <a
                    href={mapsHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] flex items-center justify-center gap-2 w-full py-2.5 px-4 rounded-xl bg-[#0F2942] text-white text-xs font-bold hover:bg-[#1A365D] transition-colors shadow-xs"
                  >
                    <svg aria-hidden="true" className="w-4 h-4 fill-current shrink-0" viewBox="0 0 24 24">
                      <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
                    </svg>
                    <span>{mapsLabel}</span>
                  </a>
                </>
              );
            })()}

            {/* Live Traffic & Weather Disclaimer */}
            <div className="text-[11px] text-slate-600 italic bg-[#F7F6F2] border border-[#DCE1E7] rounded-xl px-3 py-2 flex items-start gap-2">
              <AlertCircle className="w-3.5 h-3.5 text-[#0B192C] shrink-0 mt-0.5" />
              <span>
                Times are standard distance estimates. Check live Maps before departure for real-time traffic and weather delays.
              </span>
            </div>

            {/* Strategic Highway Pit-Stop Waypoint Cards */}
            <div className="space-y-2.5 pt-0.5">
              {isLoadingTravelRoute && !corridorPlan.isDynamicRoute ? (
                <>
                  {[0, 1, 2].map((skeletonIdx) => (
                    <div
                      key={`corridor-skeleton-${skeletonIdx}`}
                      className="bg-[#F1F3F5] border border-[#DCE1E7] rounded-2xl p-3 space-y-2.5 animate-pulse"
                    >
                      <div className="flex items-center gap-2">
                        <div className="h-4 w-28 rounded-md bg-slate-200" />
                        <div className="h-4 w-24 rounded-md bg-slate-200" />
                      </div>
                      <div className="h-4 w-3/4 rounded-md bg-slate-200" />
                      <div className="h-3 w-5/6 rounded-md bg-slate-200" />
                      <div className="h-10 w-full rounded-xl bg-slate-200" />
                    </div>
                  ))}
                </>
              ) : travelRouteError && corridorPlan.stops.length === 0 ? (
                <div className="bg-[#F7F6F2] border border-[#DCE1E7] rounded-2xl p-3.5 text-xs text-slate-600 font-medium">
                  Live highway pit stops could not be loaded right now. Tap <span className="font-bold text-[#0F2942]">Open Route in Google Maps</span> above for live turn-by-turn directions.
                </div>
              ) : (
                corridorPlan.stops.map((stop, idx) => (
                  <div
                    key={stop.id}
                    className="bg-[#F1F3F5] border border-[#DCE1E7] rounded-2xl p-3 space-y-2 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center rounded-md bg-white border border-[#DCE1E7] text-[#0F2942] text-[10px] font-bold uppercase tracking-wider px-2 py-0.5">
                            Stop #{idx + 1} • {stop.milestoneTag}
                          </span>
                          <span className="inline-flex items-center rounded-md bg-white border border-[#DCE1E7] text-[#5C6B7B] text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5">
                            {stop.elapsedDriveLabel}
                          </span>
                        </div>
                        <h5 className="text-sm font-bold tracking-tight text-[#0F2942] mt-1.5 leading-snug">
                          {stop.title}
                        </h5>
                      </div>
                    </div>

                    <p className="text-xs text-slate-600 font-medium leading-snug">
                      <span className="text-[#0F2942] text-[11px] uppercase tracking-wider font-bold mr-1">
                        Athlete Fuel &amp; Coffee:
                      </span>
                      {stop.fuelAndCoffeeOptions}
                    </p>

                    <a
                      href={stop.googleMapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 min-h-[44px] flex items-center justify-center gap-2 w-full py-2.5 px-4 rounded-xl bg-[#0F2942] text-white text-xs font-bold hover:bg-[#1A365D] transition-colors shadow-xs"
                    >
                      <svg aria-hidden="true" className="w-4 h-4 fill-current shrink-0" viewBox="0 0 24 24">
                        <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
                      </svg>
                      <span>Open Directions in Google Maps</span>
                    </a>
                  </div>
                ))
              )}
            </div>
            </>
            )}
          </div>
        </section>

        {/* Hotel Base Camp (hidden for day-trip tournaments without a hotel) */}
        {hasRealHotel && (
        <section id="section-hotel" className="bg-white rounded-[26px] p-4 shadow-[0_2px_0_0_rgba(15,30,54,0.08)] border-[1.5px] border-[#CFC7B8] space-y-3">
          <div>
            <span className="inline-flex items-center gap-1 rounded-full bg-[#F1F3F5] text-[#5C6B7B] text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5">
              <Hotel className="w-3 h-3 text-[#0F2942]" aria-hidden="true" /> Team Hotel Base Camp
            </span>
            <h2 className="text-lg font-extrabold text-[#0F2942] tracking-tight mt-1.5 leading-snug">
              {tournament.hotel.name}
            </h2>
            <p className="text-xs text-slate-600 font-semibold mt-0.5 flex items-center gap-1">
              <svg aria-hidden="true" className="w-3.5 h-3.5 text-[#0F2942] fill-current shrink-0" viewBox="0 0 24 24">
                <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
              </svg>
              <span className="truncate">{tournament.hotel.address}</span>
            </p>
            <a
              href={getGoogleMapsSearchUrl(tournament.hotel.address || "150 Westcreek Blvd, Brampton, ON")}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-3 min-h-[44px] flex items-center justify-center gap-2 w-full py-2.5 px-4 rounded-xl bg-[#0F2942] text-white text-xs font-bold hover:bg-[#1A365D] transition-colors shadow-xs"
            >
              <svg aria-hidden="true" className="w-4 h-4 fill-current shrink-0" viewBox="0 0 24 24">
                <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
              </svg>
              <span>Open Directions in Google Maps</span>
            </a>
          </div>

          <div className="bg-[#F1F3F5] border border-[#DCE1E7] rounded-xl p-2.5 flex items-center justify-between gap-2 text-xs">
            <span className="text-[#5C6B7B] text-[10px] font-bold uppercase tracking-wider">Team Room Block Rate</span>
            <span className="font-bold text-[#0F2942] text-xs">{tournament.hotel.rate}</span>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs border-t border-[#DCE1E7] pt-3">
            <div className="bg-[#F1F3F5] p-2.5 rounded-xl border border-[#DCE1E7]">
              <span className="text-[#5C6B7B] font-bold block text-[10px] uppercase tracking-wider">Breakfast</span>
              <span className="font-bold text-[#0F2942] text-xs sm:text-sm mt-0.5 block">{tournament.hotel.breakfastHours}</span>
            </div>
            <div className="bg-[#F1F3F5] p-2.5 rounded-xl border border-[#DCE1E7]">
              <span className="text-[#5C6B7B] font-bold block text-[10px] uppercase tracking-wider">Checkout</span>
              <span className="font-bold text-[#0F2942] text-xs sm:text-sm mt-0.5 block">{tournament.hotel.checkoutTime}</span>
            </div>
          </div>

          {/* Hub Tips Collapsible Accordion */}
          <div className="border-t border-[#DCE1E7] pt-3">
            <button
              type="button"
              onClick={() => setOpenTipsGameId(openTipsGameId === "hotel" ? null : "hotel")}
              aria-expanded={openTipsGameId === "hotel"}
              className="w-full flex items-center justify-between gap-2 active:scale-[0.99] transition-transform duration-100 ease-out cursor-pointer"
            >
              <span className="text-xs font-extrabold uppercase tracking-wider text-[#0F2942] flex items-center gap-1.5">
                <Lightbulb className="w-3.5 h-3.5 text-[#0F2942]" aria-hidden="true" /> HUB TIPS
                <span className="bg-[#E2E8F0] text-[#0F2942] font-black text-xs px-2 py-0.5 rounded-full tabular-nums leading-none">
                  {hotelAlerts.length}
                </span>
              </span>
              <ChevronDown className={`w-4 h-4 text-[#5C6B7B] transition-transform duration-200 ${openTipsGameId === "hotel" ? "rotate-180" : ""}`} />
            </button>

            {openTipsGameId === "hotel" && (
              <div className="mt-3 space-y-2 animate-in fade-in-50 slide-in-from-top-1 duration-200 ease-out">
                {hotelAlerts.length === 0 ? (
                  <p className="text-[11px] text-slate-500 font-medium italic">No hotel tips posted yet.</p>
                ) : (
                  <div className="space-y-2">
                    {hotelAlerts.map(alert => (
                      <div key={alert.id} className="bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] rounded-2xl p-4 space-y-2">
                        <div>
                          <h4 className="text-sm font-black tracking-tight text-[#0B192C]">{alert.title}</h4>
                          <p className="text-xs font-semibold text-[#1D2935] leading-relaxed mt-1">{alert.content}</p>
                        </div>
                        <div className="flex items-center justify-between border-t border-[#DCE1E7] pt-2 text-[11px] text-slate-600 font-medium">
                          <span>By {alert.author}</span>
                          <button
                            type="button"
                            onClick={() => upvoteAlert(alert.id)}
                            className="inline-flex items-center gap-1 font-bold text-[11px] bg-white border border-[#D1D5DB] hover:bg-[#EFEFEA] text-[#0B192C] px-2.5 py-0.5 rounded-md active:scale-[0.97] transition-all cursor-pointer"
                          >
                            <ThumbsUp className="w-3 h-3 text-[#0B192C]" /> Helpful ({alert.upvotes})
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setActiveModalGameId("hotel")}
                  className="w-full flex items-center justify-center gap-1 text-xs font-bold text-[#0B192C] bg-[#EFEFEA] hover:bg-[#E5E5DF] px-2.5 py-2 rounded-xl border border-[#D1D5DB] active:scale-[0.98] transition-all cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-[#0B192C]" /> Add Tip
                </button>
              </div>
            )}
          </div>
        </section>
        )}

        {/* Dual Prominent Share Buttons (Bottom of Travel Tab) */}
        <div className="space-y-1.5 pt-1">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handlePassToMyTeam}
              className="min-h-[40px] rounded-xl bg-[#0F1E36] hover:bg-[#1A365D] text-white text-xs font-bold px-3 py-2 flex items-center justify-center gap-1.5 shadow-xs active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Pass to my team</span>
            </button>
            <button
              type="button"
              onClick={handleShareWithAnotherSquad}
              className="min-h-[40px] rounded-xl bg-[#F7F3EA] hover:bg-[#EFE8D8] border-[1.5px] border-[#C5B198] text-[#0F1E36] text-xs font-bold px-3 py-2 flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer whitespace-nowrap"
            >
              <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Share with a Squad</span>
            </button>
          </div>
          {quickShareToast && (
            <div
              role="status"
              aria-live="polite"
              className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1 text-center"
            >
              ✓ {quickShareToast}
            </div>
          )}
        </div>

          </div>
          );
        })()}

        {/* Bottom Utility Strip: Share with Teammate & Add to Home Screen */}
        <div className="mt-4 flex flex-col items-center gap-1.5">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={handleShareToSquad}
              className="inline-flex items-center justify-center gap-1.5 py-2 px-4 rounded-full bg-white hover:bg-[#F7F6F2] border border-[#DCE1E7] text-[#0B192C] text-xs font-bold shadow-2xs active:scale-[0.98] transition-all cursor-pointer"
              aria-label="Share this run-sheet with a teammate"
            >
              <span>📤 Share with Teammate</span>
            </button>
            {!isStandalonePwa && (
              <button
                type="button"
                onClick={handleAddToHomeScreen}
                className="inline-flex items-center justify-center gap-1.5 py-2 px-4 rounded-full bg-[#0F1E36] hover:bg-[#1A365D] border border-[#0F1E36] text-white text-xs font-bold shadow-2xs active:scale-[0.98] transition-all cursor-pointer"
                aria-label="Add AwayDay to Home Screen"
              >
                <Smartphone className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Add to Home Screen</span>
              </button>
            )}
          </div>
          {broadcastCopyToast && !isManagerToolsOpen && (
            <div
              role="status"
              aria-live="polite"
              className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 text-center"
            >
              ✓ {broadcastCopyToast}
            </div>
          )}
        </div>

        {/* Subtle Branded Footer (5-tap unlocks Manager Mode on this device) */}
        <footer className="mt-6 pb-8 flex flex-col items-center gap-2.5">
          <button
            type="button"
            onClick={handleFooterManagerTap}
            className="inline-flex items-center gap-2 text-xs font-semibold text-[#5C6B7B] opacity-75 hover:opacity-100 transition-opacity cursor-pointer select-none"
          >
            <img src="/awayday-icon.png" alt="AwayDay" className="w-5 h-5 rounded-md" />
            <span>AwayDay • Your Team&apos;s Travel Planner</span>
          </button>
          {managerUnlockToast && (
            <div
              role="status"
              aria-live="polite"
              className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1 text-center"
            >
              ✓ {managerUnlockToast}
            </div>
          )}
          {isDeviceManager && (
            <button
              type="button"
              onClick={handleToggleManagerPreview}
              className="rounded-full px-3 py-1 text-[11px] font-bold border border-[#CFC7B8] bg-white/80 hover:bg-white text-[#5C6B7B] hover:text-[#0F1E36] transition-colors cursor-pointer"
            >
              {isAdmin ? "Exit Manager View" : "Manager Mode"}
            </button>
          )}
        </footer>

        {/* Smart iOS / Mobile Add to Home Screen Guide Modal */}
        {showInstallGuideModal && (
          <div
            className="fixed inset-0 z-50 bg-[#0B192C]/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-in fade-in-50 duration-150"
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-guide-title"
            onClick={() => setShowInstallGuideModal(false)}
          >
            <div
              className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl border-t sm:border border-[#CFC7B8] p-5 space-y-4 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#0F1E36] text-white flex items-center justify-center shrink-0">
                    <Smartphone className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div>
                    <h3 id="install-guide-title" className="text-sm font-black text-[#0F1E36]">
                      Add AwayDay to Home Screen
                    </h3>
                    <p className="text-[11px] font-semibold text-slate-500">
                      {isIosChrome ? "iOS Chrome Quick Guide" : "iOS Safari Quick Guide"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowInstallGuideModal(false)}
                  aria-label="Close Add to Home Screen guide"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-[#0F1E36] hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-start gap-3 p-3 rounded-2xl bg-[#F7F6F2] border border-[#E6E0D6]">
                  <span className="w-6 h-6 rounded-full bg-[#0F1E36] text-white text-xs font-black flex items-center justify-center shrink-0">
                    1
                  </span>
                  <div className="text-xs font-bold text-[#0F1E36] leading-snug pt-0.5">
                    {isIosChrome
                      ? "Tap the Share icon (top-right next to the address bar)"
                      : "Tap the Share icon (bottom toolbar)"}
                  </div>
                </div>

                <div className="flex items-start gap-3 p-3 rounded-2xl bg-[#F7F6F2] border border-[#E6E0D6]">
                  <span className="w-6 h-6 rounded-full bg-[#0F1E36] text-white text-xs font-black flex items-center justify-center shrink-0">
                    2
                  </span>
                  <div className="text-xs font-bold text-[#0F1E36] leading-snug pt-0.5">
                    Scroll down and tap &ldquo;Add to Home Screen&rdquo;
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-slate-500 font-medium italic text-center">
                Opens full-screen like an app with all your team&apos;s run-sheets saved.
              </p>

              <button
                type="button"
                onClick={() => setShowInstallGuideModal(false)}
                className="w-full min-h-[42px] rounded-xl bg-[#0F1E36] hover:bg-[#1A365D] text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Floating Quick-Shift Undo Toast */}
      {shiftUndoToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-sm bg-[#0F1E36] text-white rounded-2xl px-4 py-2.5 shadow-lg border border-white/15 flex items-center justify-between gap-3 animate-in fade-in-50 slide-in-from-bottom-2 duration-150"
        >
          <span className="text-xs font-bold truncate">
            Shifted {shiftUndoToast.gameLabel} by {shiftUndoToast.deltaLabel}
          </span>
          <button
            type="button"
            onClick={handleUndoQuickShift}
            className="shrink-0 rounded-lg bg-[#D49A2A] hover:bg-[#C58B2A] text-[#0F1E36] text-xs font-black px-3 py-1 transition-colors cursor-pointer"
          >
            Undo
          </button>
        </div>
      )}

      {/* Light editorial bottom navigation bar */}
      <div className="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#DCE1E7] shadow-sm pb-[env(safe-area-inset-bottom)]">
        <nav
          aria-label="Primary tournament navigation"
          className="mx-auto w-full max-w-md px-4 py-2 grid grid-cols-3 gap-2 items-center"
        >
          {([
            { id: "schedule", label: "Schedule", Icon: CalendarDays },
            { id: "fuel", label: "Fuel", Icon: Utensils },
            { id: "travel", label: "Travel", Icon: Car },
          ] as const).map(({ id, label, Icon }) => {
            const isTabActive = id === "travel" ? (activeTab === "travel" || activeTab === "hotel") : activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                aria-current={isTabActive ? "page" : undefined}
                className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 px-3 text-xs tracking-tight active:scale-[0.97] transition-all duration-150 cursor-pointer ${
                  isTabActive
                    ? "text-[#0B192C] font-black bg-[#F7F6F2] border border-[#D1D5DB] shadow-2xs"
                    : "text-slate-500 hover:text-[#0B192C] font-medium border border-transparent"
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isTabActive ? "text-[#0B192C] stroke-[2.25]" : "text-current stroke-[1.9]"
                  }`}
                />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Suggest a Restaurant Modal */}
      {isRestaurantModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-[#111827] rounded-t-2xl sm:rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl border border-slate-800/90">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-black text-white">Suggest a Spot</h3>
                <p className="text-xs text-slate-300 font-medium">Know a great place for the team table?</p>
              </div>
              <button 
                onClick={() => setIsRestaurantModalOpen(false)}
                className="p-1 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddCustomRestaurant} className="space-y-3.5">
              <div>
                <label className="block text-slate-400 font-mono text-xs uppercase tracking-wider mb-1">Restaurant Name</label>
                <input 
                  type="text" 
                  required
                  placeholder="e.g. The Cheshire Cat Pub, East Side Mario's" 
                  value={suggestName}
                  onChange={e => setSuggestName(e.target.value)}
                  className="w-full text-xs font-semibold px-3 py-2.5 rounded-xl border border-slate-800 bg-slate-900 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>

              <div>
                <label className="block text-slate-400 font-mono text-xs uppercase tracking-wider mb-1.5">Vibe / Why this spot?</label>
                <div className="grid grid-cols-2 gap-1.5 text-xs font-semibold">
                  {[
                    "Casual / Team Seating",
                    "Takes Large Groups",
                    "Fast / Healthy",
                    "Near Hotel"
                  ].map(cat => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSuggestType(cat)}
                      className={`py-2 px-2 rounded-xl text-center border text-[11px] font-bold active:scale-[0.96] transition-transform duration-100 ease-out cursor-pointer ${
                        suggestType === cat 
                          ? "bg-amber-400 text-slate-950 border-amber-400 shadow-sm" 
                          : "bg-slate-900 text-slate-300 border-slate-800 hover:bg-slate-800"
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-slate-400 font-mono text-xs uppercase tracking-wider mb-1">Phone Number (Optional)</label>
                <input 
                  type="tel" 
                  placeholder="e.g. (613) 555-0199" 
                  value={suggestPhone}
                  onChange={e => setSuggestPhone(e.target.value)}
                  className="w-full text-xs px-3 py-2 rounded-xl border border-slate-800 bg-slate-900 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>

              <div>
                <label className="block text-slate-400 font-mono text-xs uppercase tracking-wider mb-1">Your Name / Tag</label>
                <input 
                  type="text" 
                  placeholder="e.g. Kelly (#7 Mom)" 
                  value={suggestAuthor}
                  onChange={e => setSuggestAuthor(e.target.value)}
                  className="w-full text-xs px-3 py-2 rounded-xl border border-slate-800 bg-slate-900 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>

              <div className="pt-2 flex gap-2">
                <button 
                  type="button"
                  onClick={() => setIsRestaurantModalOpen(false)}
                  className="w-1/2 py-2.5 rounded-xl border border-slate-700 text-slate-300 text-xs font-bold hover:bg-slate-800 active:scale-[0.96] transition-transform duration-100 ease-out cursor-pointer"
                >
                  Cancel
                </button>
                <button 
                  type="submit"
                  className="w-1/2 py-2.5 rounded-xl bg-amber-400 text-slate-950 text-xs font-black hover:bg-amber-300 shadow-sm active:scale-[0.96] transition-transform duration-100 ease-out cursor-pointer"
                >
                  Add & Vote
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Parent Hub Tip Modal */}
      {activeModalGameId && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-[#111827] rounded-t-2xl sm:rounded-2xl w-full max-w-md p-5 space-y-4 shadow-2xl border border-slate-800/90">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-black text-white">
                  Add Hub Tip
                </h3>
                <p className="text-xs text-slate-300 font-medium">
                  For {activeModalGameId === "hotel" ? tournament.hotel.name : (games.find(g => g.id === activeModalGameId)?.venueName || "this gym")}
                </p>
              </div>
              <button 
                onClick={() => setActiveModalGameId(null)}
                className="p-1 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddTip} className="space-y-3.5">
              <div>
                <label className="block text-slate-400 font-mono text-xs uppercase tracking-wider mb-1.5">Category</label>
                <div className="grid grid-cols-4 gap-1.5 text-xs font-semibold">
                  {[
                    { id: "parking", label: "🅿️ Parking" },
                    { id: "gate", label: "🎟️ Gate" },
                    { id: "concessions", label: "☕ Food" },
                    { id: "note", label: "📌 Note" }
                  ].map(cat => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setTipCategory(cat.id as any)}
                      className={`py-2 px-1 rounded-xl text-center border active:scale-[0.96] transition-transform duration-100 ease-out cursor-pointer ${
                        tipCategory === cat.id 
                          ? "bg-amber-400 text-slate-950 border-amber-400 shadow-sm font-black" 
                          : "bg-slate-900 text-slate-300 border-slate-800 hover:bg-slate-800"
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-slate-400 font-mono text-xs uppercase tracking-wider mb-1">Headline</label>
                <input 
                  type="text" 
                  required
                  placeholder="e.g. Bring cash for gate" 
                  value={tipTitle}
                  onChange={e => setTipTitle(e.target.value)}
                  className="w-full text-xs font-semibold px-3 py-2.5 rounded-xl border border-slate-800 bg-slate-900 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>

              <div>
                <label className="block text-slate-400 font-mono text-xs uppercase tracking-wider mb-1">What should parents know?</label>
                <textarea 
                  required
                  rows={2}
                  maxLength={140}
                  placeholder="e.g. Lot P5 is full. Gate entry is around the back entrance." 
                  value={tipContent}
                  onChange={e => setTipContent(e.target.value)}
                  className="w-full text-xs px-3 py-2 rounded-xl border border-slate-800 bg-slate-900 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400 resize-none"
                />
              </div>

              <div>
                <label className="block text-slate-400 font-mono text-xs uppercase tracking-wider mb-1">Your Name / Tag (Optional)</label>
                <input 
                  type="text" 
                  placeholder="e.g. Dave (#14 Dad)" 
                  value={tipAuthor}
                  onChange={e => setTipAuthor(e.target.value)}
                  className="w-full text-xs px-3 py-2 rounded-xl border border-slate-800 bg-slate-900 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-400"
                />
              </div>

              <div className="pt-2 flex gap-2">
                <button 
                  type="button"
                  onClick={() => setActiveModalGameId(null)}
                  className="w-1/2 py-2.5 rounded-xl border border-slate-700 text-slate-300 text-xs font-bold hover:bg-slate-800 active:scale-[0.96] transition-transform duration-100 ease-out cursor-pointer"
                >
                  Cancel
                </button>
                <button 
                  type="submit"
                  className="w-1/2 py-2.5 rounded-xl bg-amber-400 text-slate-950 text-xs font-black hover:bg-amber-300 shadow-sm active:scale-[0.96] transition-transform duration-100 ease-out cursor-pointer"
                >
                  Post Tip
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick-Edit Game Drawer (Bottom Slide-Up Sheet) */}
      {editingGame && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50"
          onClick={() => setEditingGame(null)}
        >
          <div
            className="fixed bottom-0 inset-x-0 bg-[#111827] border-t border-slate-800 shadow-2xl rounded-t-3xl p-6 max-w-lg mx-auto z-50 animate-in slide-in-from-bottom duration-200 text-white max-h-[85dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 bg-slate-700 rounded-full mx-auto mb-4" />
            <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
              <div>
                <span className="bg-amber-500 text-slate-950 text-[10px] font-mono font-bold px-2 py-0.5 rounded tracking-widest uppercase">
                  MANAGER QUICK-EDIT
                </span>
                <h3 className="text-base font-black text-white mt-1.5">
                  Edit Game {games.findIndex((g) => g.id === editingGame.id) + 1}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingGame(null)}
                className="p-1.5 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveGameEdit} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 font-mono text-xs uppercase tracking-wider mb-1.5">
                    Tip-Off Time
                  </label>
                  <input
                    type="time"
                    value={editTipOffTime}
                    onChange={(e) => setEditTipOffTime(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2 font-mono text-sm focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 font-mono text-xs uppercase tracking-wider mb-1.5">
                    Game Status
                  </label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as GameStatus)}
                    className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2 font-mono text-sm focus:border-amber-500 focus:outline-none"
                  >
                    <option value="Upcoming">Upcoming</option>
                    <option value="Warmups">Warmups</option>
                    <option value="Live">Live</option>
                    <option value="Final">Final</option>
                    <option value="Delayed">Delayed</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-slate-400 font-mono text-xs uppercase tracking-wider mb-1.5">
                  Court / Gym Location
                </label>
                <input
                  type="text"
                  value={editCourtLocation}
                  onChange={(e) => setEditCourtLocation(e.target.value)}
                  placeholder="e.g. Rim Park — Court 3"
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2 text-sm focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-400 font-mono text-xs uppercase tracking-wider mb-1.5">
                  Opponent Name
                </label>
                <input
                  type="text"
                  value={editOpponent}
                  onChange={(e) => setEditOpponent(e.target.value)}
                  placeholder="e.g. London Ramblers"
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-lg p-2 text-sm focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-400 font-mono text-xs uppercase tracking-wider mb-1.5">
                  Arrival Buffer (Before Tip-Off)
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[30, 45, 60].map((buf) => (
                    <button
                      key={buf}
                      type="button"
                      onClick={() => setEditWarmupBuffer(buf)}
                      className={`py-2 px-3 rounded-lg border font-mono text-xs font-bold transition-all cursor-pointer ${
                        editWarmupBuffer === buf
                          ? "bg-amber-500 text-slate-950 border-amber-400 shadow-sm"
                          : "bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800"
                      }`}
                    >
                      {buf}m
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-slate-400 font-mono text-xs uppercase tracking-wider mb-1.5">
                  Jersey Color
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(["White (Home)", "Dark / Black (Away)"] as JerseyColor[]).map((jersey) => (
                    <button
                      key={jersey}
                      type="button"
                      onClick={() => setEditJerseyColor(jersey)}
                      className={`py-2.5 px-3 rounded-lg border font-mono text-xs font-bold transition-all cursor-pointer ${
                        editJerseyColor === jersey
                          ? "bg-amber-500 text-slate-950 border-amber-400 shadow-sm"
                          : "bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800"
                      }`}
                    >
                      {jersey}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2 flex gap-2.5">
                <button
                  type="button"
                  onClick={() => setEditingGame(null)}
                  className="w-1/2 py-2.5 rounded-xl border border-slate-700 text-slate-300 text-xs font-bold uppercase tracking-wider hover:bg-slate-800 transition-all cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="w-1/2 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold uppercase tracking-wider transition-all cursor-pointer"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Schedule Ingestion Launcher Modal */}
      {isIngestModalOpen && (
        <div
          className="fixed inset-0 bg-black/70 backdrop-blur-xs z-50 flex items-center justify-center p-4"
          onClick={() => setIsIngestModalOpen(false)}
        >
          <div
            className="bg-[#111827] border border-slate-800 rounded-2xl p-6 max-w-md w-full shadow-2xl text-white space-y-4 max-h-[90dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <span className="bg-amber-500 text-slate-950 text-[10px] font-mono font-bold px-2 py-0.5 rounded tracking-widest uppercase">
                  MANAGER SUITE • SCHEDULE IMPORT
                </span>
                <h3 className="text-base font-black text-white mt-1.5">
                  {ingestModalMode === "create"
                    ? "Create New Run Sheet"
                    : !isSchedulePendingState && games.length > 0
                      ? "Update Live Run Sheet"
                      : "Update Run Sheet"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsIngestModalOpen(false)}
                className="p-1 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {ingestModalMode === "create" && (
              <div>
                <label
                  htmlFor="new-sheet-name-input"
                  className="block text-slate-400 font-mono text-[10px] uppercase tracking-wider mb-1.5"
                >
                  Tournament / Team Name (Optional)
                </label>
                <input
                  id="new-sheet-name-input"
                  type="text"
                  value={newSheetName}
                  onChange={(e) => setNewSheetName(e.target.value)}
                  placeholder="e.g., NPH Showcase — Ottawa Elite U16"
                  className="w-full bg-slate-900 border border-slate-700 text-white rounded-xl px-3 py-2 text-xs font-bold placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                />
              </div>
            )}

            {/* Quick Team Share Actions */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleShareToSquad}
                className="py-2 px-3 rounded-xl bg-[#0B192C] hover:bg-[#132843] border border-slate-700 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] transition-all cursor-pointer"
              >
                <span>📤 Share with Team</span>
              </button>
              <button
                type="button"
                onClick={handleCopyBroadcast}
                className="py-2 px-3 rounded-xl bg-[#F0EFE6] hover:bg-[#E5E3D7] border-[1.5px] border-[#0B192C] text-[#0B192C] font-black text-xs flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all cursor-pointer"
              >
                <span>📋 Copy Team Text</span>
              </button>
            </div>

            {/* Ingestion Mode Switcher: AI Screenshot Vision vs Raw Text Fallback */}
            <div className="grid grid-cols-2 gap-1.5 bg-slate-900 p-1 rounded-xl border border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setIngestMode("screenshots");
                  setIngestError(null);
                }}
                className={`py-2 px-3 rounded-lg text-xs font-mono font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  ingestMode === "screenshots"
                    ? "bg-amber-500 text-slate-950 shadow-xs"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" /> Screenshots
              </button>
              <button
                type="button"
                onClick={() => {
                  setIngestMode("text");
                  setIngestError(null);
                }}
                className={`py-2 px-3 rounded-lg text-xs font-mono font-bold uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  ingestMode === "text"
                    ? "bg-amber-500 text-slate-950 shadow-xs"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                <FileText className="w-3.5 h-3.5" /> Raw Text
              </button>
            </div>

            {ingestMode === "screenshots" ? (
              <div className="space-y-3">
                <input
                  ref={ingestFileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) {
                      appendIngestFiles(e.target.files);
                      e.target.value = "";
                    }
                  }}
                />

                {/* Dashed Dropzone Area */}
                <div
                  onClick={() => ingestFileInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                      appendIngestFiles(e.dataTransfer.files);
                    }
                  }}
                  className="border-2 border-dashed border-slate-700 hover:border-amber-400/70 bg-slate-900/70 hover:bg-slate-900 rounded-xl p-5 text-center transition-all cursor-pointer group"
                >
                  <div className="w-10 h-10 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mx-auto mb-2.5 group-hover:scale-105 transition-transform">
                    <Upload className="w-5 h-5 text-amber-400" />
                  </div>
                  <p className="text-xs font-extrabold text-white">
                    Drop tournament screenshots here, or click to browse
                  </p>
                  <p className="text-[11px] text-slate-400 font-mono mt-1">
                    Supports PNG, JPG, WebP • Or press Cmd/Ctrl+V to paste from clipboard
                  </p>
                </div>

                {/* Compact Thumbnail Previews with Badge Count & Remove (X) */}
                {ingestImages.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 border-l-2 border-l-amber-400 bg-amber-400/10 text-amber-300 font-mono text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-r">
                        Attached Screenshots ({ingestImages.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          ingestImages.forEach((item) => URL.revokeObjectURL(item.previewUrl));
                          setIngestImages([]);
                        }}
                        className="text-[10px] font-mono text-slate-400 hover:text-slate-200 underline cursor-pointer"
                      >
                        Clear all
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {ingestImages.map((img, i) => (
                        <div
                          key={img.id}
                          className="relative group rounded-xl overflow-hidden border border-slate-700 bg-slate-900 aspect-video"
                        >
                          <img
                            src={img.previewUrl}
                            alt={`Schedule screenshot ${i + 1}`}
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute bottom-1 left-1 bg-slate-950/85 text-amber-300 font-mono text-[9px] font-bold px-1.5 py-0.5 rounded">
                            #{i + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeIngestImage(img.id)}
                            aria-label={`Remove screenshot ${i + 1}`}
                            className="absolute top-1 right-1 p-1 rounded-full bg-slate-950/85 hover:bg-red-500 text-white transition-colors cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Loading / Progress State */}
                {isAnalyzingScreenshots && (
                  <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3.5 flex items-center gap-3">
                    <Loader2 className="w-5 h-5 text-amber-400 animate-spin shrink-0" />
                    <div className="text-xs">
                      <span className="font-black text-amber-300 block">
                        Extracting game times, gyms, and jersey assignments...
                      </span>
                      <span className="text-[11px] text-slate-300 font-mono">
                        {scanProgressText || "Parsing your schedule screenshot(s)..."}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div>
                <label className="block text-slate-400 font-mono text-xs uppercase tracking-wider mb-1.5">
                  Paste Raw Schedule / Bracket Text or URL
                </label>
                <textarea
                  value={ingestRawText}
                  onChange={(e) => setIngestRawText(e.target.value)}
                  placeholder={"10:30 AM | vs London Ramblers | Rim Park — Court 3\n4:00 PM | vs Burlington Force | Rim Park — Court 1"}
                  className="w-full bg-slate-900 border border-slate-700 text-slate-200 rounded-xl p-3 text-sm font-mono focus:border-amber-500 focus:outline-none min-h-[140px]"
                />
              </div>
            )}

            {ingestError && (
              <div className="bg-red-950/50 border border-red-500/40 rounded-xl p-3 text-xs text-red-200 font-medium">
                {ingestError}
              </div>
            )}

            {/* Parse & Preview Drawer with Inline Editing */}
            {parsedPreviewGames && parsedPreviewGames.length > 0 && (
              <div className="bg-slate-900/95 border border-slate-800 rounded-xl p-3.5 space-y-3 max-h-64 overflow-y-auto">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-amber-400">
                    Parsed Preview ({parsedPreviewGames.length} Games)
                  </span>
                  <button
                    type="button"
                    disabled={isCreatingSheet}
                    onClick={handleApplyIngestedSchedule}
                    className="text-[11px] font-mono font-bold bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 px-3 py-1.5 rounded-lg transition-all cursor-pointer shadow-sm active:scale-95"
                  >
                    {ingestModalMode === "create"
                      ? isCreatingSheet
                        ? "Creating..."
                        : "Create Run Sheet"
                      : !isSchedulePendingState && games.length > 0
                        ? "Merge Schedule Updates"
                        : "Apply to Run Sheet"}
                  </button>
                </div>

                {parsedPreviewGames.map((g, idx) => {
                  const bufMins = g.warmupBufferMin || 30;
                  const arrivalMins = getArrivalCallMinutes(g.tipOffMinutes, bufMins);
                  return (
                    <div
                      key={g.id}
                      className="text-xs border-t border-slate-800 pt-2.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-amber-300 font-black">
                            {g.dayLabel ? `${g.dayLabel} • ` : ""}{formatTime(g.tipOffMinutes)}
                          </span>
                          <span className="inline-flex items-center border-l-2 border-l-amber-400 bg-amber-400/10 text-amber-300 font-mono text-[10px] px-1.5 py-0.5 rounded-r">
                            Arrive {formatTime(arrivalMins)} (30m)
                          </span>
                        </div>
                        <span className="inline-flex items-center border-l-2 border-l-slate-400 bg-slate-800 text-slate-300 font-mono text-[10px] uppercase px-1.5 py-0.5 rounded-r">
                          {g.jerseyColor || "White (Home)"}
                        </span>
                      </div>

                      <div className="text-[11px] text-slate-400 font-mono truncate">
                        Venue: <span className="text-slate-200 font-semibold">{g.venueName}</span>
                      </div>

                      {/* Quick Inline Editing for Opponent Name and Court Number */}
                      <div className="grid grid-cols-3 gap-2">
                        <div className="col-span-2">
                          <label className="block text-[10px] font-mono text-slate-400 uppercase mb-0.5">
                            Opponent #{idx + 1}
                          </label>
                          <input
                            type="text"
                            value={g.opponent}
                            onChange={(e) => updatePreviewGame(g.id, { opponent: e.target.value })}
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs text-white focus:border-amber-400 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-mono text-slate-400 uppercase mb-0.5">
                            Court
                          </label>
                          <input
                            type="text"
                            value={g.court}
                            onChange={(e) => updatePreviewGame(g.id, { court: e.target.value })}
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2 py-1 text-xs font-mono text-white focus:border-amber-400 focus:outline-none"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  setIsIngestModalOpen(false);
                  setParsedPreviewGames(null);
                  setIngestError(null);
                }}
                className="py-2.5 px-4 rounded-xl border border-slate-700 text-slate-300 text-xs font-bold uppercase tracking-wider hover:bg-slate-800 transition-all cursor-pointer"
              >
                Close
              </button>
              {ingestMode === "screenshots" ? (
                <button
                  type="button"
                  disabled={isAnalyzingScreenshots}
                  onClick={handleAnalyzeScreenshots}
                  className="bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-bold text-xs uppercase tracking-wider py-2.5 px-4 rounded-xl flex items-center gap-1.5 transition-all cursor-pointer"
                >
                  {isAnalyzingScreenshots ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> {scanProgressText || "Analyzing..."}
                    </>
                  ) : (
                    <>
                      ⚡ EXTRACT SCHEDULE
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleParseSchedule}
                  className="bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs uppercase tracking-wider py-2.5 px-4 rounded-xl transition-all cursor-pointer"
                >
                  Parse &amp; Preview
                </button>
              )}
            </div>

            <div className="pt-4 mt-4 border-t border-slate-200 space-y-3">
              <div className="space-y-1.5">
                <div className="text-[11px] font-black uppercase tracking-wider text-slate-400">
                  Active Tournaments ({unifiedActiveTournaments.length})
                </div>
                <div className="space-y-1.5">
                  {unifiedActiveTournaments.map((t) => {
                    const tri = getCityTriCode(t.city);
                    const isCurrent = t.slug === slug;
                    return (
                      <div
                        key={t.slug}
                        className="flex items-center justify-between gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs text-slate-800 transition-all"
                      >
                        <a
                          href={`/t/${t.slug}?admin=true`}
                          className="flex-1 min-w-0 flex items-center gap-2.5"
                        >
                          <span className="shrink-0 inline-flex items-center justify-center w-8 h-6 rounded-md bg-[#0B192C] text-[#F9F7F1] text-[10px] font-black tracking-wider">
                            {tri.code}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-[#0B192C] truncate">{t.name}</span>
                              {isCurrent && (
                                <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 shrink-0">
                                  Current
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-slate-500 font-medium block truncate">
                              {t.dates} • {tri.full}
                            </span>
                          </div>
                        </a>
                        <div className="flex items-center gap-1 shrink-0">
                          {pendingDeleteSlug === t.slug ? (
                            <div className="flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-lg px-2 py-1">
                              <span className="text-[10px] font-bold text-rose-700">Delete?</span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleDeleteVaultTournament(t, true);
                                }}
                                className="rounded bg-rose-600 text-white text-[10px] font-bold px-1.5 py-0.5 cursor-pointer"
                              >
                                Yes
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPendingDeleteSlug(null);
                                }}
                                className="rounded bg-white border border-slate-200 text-slate-600 text-[10px] font-bold px-1.5 py-0.5 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <>
                              {isCurrent ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleRemoveVaultTournamentFromDevice(t);
                                  }}
                                  className="rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-[#0B192C] text-[10px] font-bold px-2 py-1 transition-colors cursor-pointer"
                                >
                                  Archive Tournament
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleRemoveVaultTournamentFromDevice(t);
                                  }}
                                  aria-label={`Archive ${t.name}`}
                                  title={`Archive ${t.name}`}
                                  className="p-2 rounded-lg text-slate-400 hover:text-amber-700 hover:bg-amber-50 transition-colors cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPendingDeleteSlug(t.slug);
                                }}
                                aria-label={`Delete ${t.name}`}
                                title={`Permanently delete ${t.name}`}
                                className="p-1.5 rounded-lg text-rose-500 hover:text-rose-700 hover:bg-rose-50 border border-rose-200/70 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={handleCopyWorkspaceSyncLink}
                  className="w-full min-h-[38px] mt-1.5 rounded-xl bg-[#F7F6F2] hover:bg-[#EFEFEA] border border-[#CFC7B8] text-[#0F1E36] text-xs font-bold px-3 py-2 flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                >
                  {syncLinkCopied ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                      <span>Sync link copied!</span>
                    </>
                  ) : (
                    <>
                      <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Copy Sync Link for Mobile/Desktop</span>
                    </>
                  )}
                </button>
                {!isDemoSlug && (
                  <button
                    type="button"
                    onClick={handleManualCloudSync}
                    disabled={cloudSyncStatus === "syncing"}
                    className="w-full min-h-[38px] mt-1.5 rounded-xl bg-white hover:bg-slate-50 border border-[#CFC7B8] text-[#0F1E36] text-xs font-bold px-3 py-2 flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {cloudSyncStatus === "syncing" ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        <span>Syncing Sheet to Cloud...</span>
                      </>
                    ) : cloudSyncStatus === "synced" ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                        <span>Synced to Cloud!</span>
                      </>
                    ) : cloudSyncStatus === "error" ? (
                      <span>Sync failed — Retry</span>
                    ) : (
                      <span>Sync Sheet to Cloud</span>
                    )}
                  </button>
                )}
              </div>

              {archivedVaultTournaments.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-800">
                  <div className="text-[11px] font-black uppercase tracking-wider text-slate-400">
                    Past / Archived AwayDays ({archivedVaultTournaments.length})
                  </div>
                  <div className="space-y-1.5">
                    {archivedVaultTournaments.map((t) => {
                      const tri = getCityTriCode(t.city);
                      const isCurrent = t.slug === slug;
                      return (
                        <div
                          key={t.slug}
                          className="flex items-center justify-between gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs text-slate-600 transition-all"
                        >
                          <a
                            href={`/t/${t.slug}?admin=true`}
                            className="flex-1 min-w-0 flex items-center gap-2.5"
                          >
                            <span className="shrink-0 inline-flex items-center justify-center w-8 h-6 rounded-md bg-slate-200 text-slate-700 text-[10px] font-black tracking-wider">
                              {tri.code}
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-slate-700 truncate">{t.name}</span>
                                {isCurrent && (
                                  <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 shrink-0">
                                    Current
                                  </span>
                                )}
                              </div>
                              <span className="text-[11px] text-slate-400 font-medium block truncate">
                                {t.dates} • {tri.full}
                              </span>
                            </div>
                          </a>
                          <div className="flex items-center shrink-0">
                            {!isCurrent && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleRemoveVaultTournamentFromDevice(t);
                                }}
                                aria-label={`Remove ${t.name}`}
                                title={`Remove ${t.name}`}
                                className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Sideline Pass to Another Club Modal (<dialog> with closedby="any" + light-dismiss fallback) */}
      <dialog
        ref={passDialogRef}
        {...({ closedby: "any" } as any)}
        aria-labelledby="pass-modal-title"
        onClose={() => setShowPassModal(false)}
        className="backdrop:bg-black/60 backdrop:backdrop-blur-xs bg-transparent p-4 m-auto max-w-md w-full rounded-[26px] open:animate-in open:fade-in-50 open:zoom-in-95 duration-150 focus:outline-none"
      >
        <div className="bg-white border-[1.5px] border-[#DCE1E7] rounded-[26px] p-5 shadow-tactile text-[#1D2935] space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#FFF9F0] border border-[#D59B42] text-[#0B192C] text-[10px] font-black uppercase tracking-wider">
                <span aria-hidden="true">🎁</span> Sideline Club Pass
              </span>
              <h2
                id="pass-modal-title"
                className="text-lg font-black text-[#0B192C] tracking-tight leading-snug mt-2"
              >
                Traveling with another team this weekend?
              </h2>
            </div>
            <button
              type="button"
              onClick={() => setShowPassModal(false)}
              aria-label="Close pass modal"
              className="p-1.5 rounded-full bg-[#F1F3F5] hover:bg-[#E2E8F0] text-[#0B192C] transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <p className="text-xs font-semibold text-[#1D2935] leading-relaxed">
            We know how much work goes into away weekends. AwayDay organizes schedules, arrival times, gym directions, and food stops in one mobile link.
          </p>

          <div className="bg-[#F7F6F2] border-[1.5px] border-[#DCE1E7] rounded-2xl p-3 text-center">
            <span className="text-[11px] font-black text-[#0B192C] tracking-wide uppercase block">
              READY IN 30 SECONDS — Works directly in your mobile browser. No app store downloads.
            </span>
          </div>

          <div className="py-1 text-center space-y-2">
            <PassQrCodeSvg url={shareUrl} />
            <p className="text-[11px] font-semibold text-[#5C6B7B]">
              Have another manager or coach scan with their phone camera
            </p>
          </div>

          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={async () => {
                const passShareUrl = shareUrl;
                const passShareText = shareText
                  .replace(passShareUrl, "")
                  .replace(/\s+\n/g, "\n")
                  .trim();

                if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
                  try {
                    await navigator.share({
                      title: "AwayDay Club Pass",
                      text: passShareText,
                      url: passShareUrl,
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
                    await navigator.clipboard.writeText(`${passShareText}\n${passShareUrl}`);
                    setPassShareCopied(true);
                    window.setTimeout(() => setPassShareCopied(false), 2500);
                  } catch {
                    // Ignore clipboard errors
                  }
                }
              }}
              className="min-h-[48px] w-full rounded-xl bg-[#0F2942] hover:bg-[#1A365D] text-white font-bold text-xs flex items-center justify-center gap-2 px-4 py-3 shadow-xs transition-colors cursor-pointer active:scale-[0.99]"
            >
              {passShareCopied ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />
                  <span>Pass link copied!</span>
                </>
              ) : (
                <>
                  <Share2 className="w-4 h-4" aria-hidden="true" />
                  <span>Share AwayDay with Another Team</span>
                </>
              )}
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    if (typeof navigator !== "undefined" && navigator.share) {
                      const passTextWithoutUrl = shareText
                        .replace(shareUrl, "")
                        .replace(/\s+\n/g, "\n")
                        .trim();
                      await navigator.share({
                        title: "AwayDay Tournament Pass",
                        text: passTextWithoutUrl,
                        url: shareUrl,
                      });
                      return;
                    }
                  } catch {
                    // Fall back to clipboard copy
                  }
                  try {
                    await navigator.clipboard.writeText(shareText);
                    setPassCopied(true);
                    window.setTimeout(() => setPassCopied(false), 2500);
                  } catch {
                    // Ignore clipboard errors
                  }
                }}
                className="min-h-[44px] rounded-xl bg-[#F7F6F2] hover:bg-[#EFEFEA] border border-[#D1D5DB] text-[#0B192C] text-xs font-bold px-3 py-2 transition-colors cursor-pointer"
              >
                {passCopied ? "✓ Pass Copied" : "Copy Pass Message"}
              </button>

              <a
                href={`/claim?ref=${encodeURIComponent(teamReferralSlug)}`}
                className="min-h-[44px] rounded-xl bg-white hover:bg-slate-50 border border-[#DCE1E7] text-[#0F2942] text-xs font-bold px-3 py-2 flex items-center justify-center transition-colors"
              >
                Preview Claim Page →
              </a>
            </div>
          </div>
        </div>
      </dialog>

      {showSquadModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="my-squads-modal-title"
          onClick={() => setShowSquadModal(false)}
        >
          <div
            className="bg-white border-[1.5px] border-[#CFC7B8] rounded-[26px] p-5 shadow-tactile max-w-md w-full text-[#1D2935] space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="text-[10px] font-black uppercase tracking-wider text-[#5C6B7B]">
                  Multi-Team Switcher
                </span>
                <h2 id="my-squads-modal-title" className="text-lg font-black text-[#0F1E36] leading-tight">
                  My Teams
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowSquadModal(false)}
                aria-label="Close My Teams"
                className="p-1.5 rounded-full bg-[#F1F3F5] hover:bg-[#E2E8F0] text-[#0B192C] transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleAddSquadLink} className="space-y-2">
              <label className="block text-xs font-bold text-[#0F1E36]">
                Paste another team&apos;s AwayDay link
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={addSquadInput}
                  onChange={(e) => setAddSquadInput(e.target.value)}
                  placeholder="https://awayday-omega.vercel.app/t/..."
                  className="flex-1 min-w-0 rounded-xl bg-[#F7F6F2] border-[1.5px] border-[#CFC7B8] px-3 py-2 text-xs font-semibold text-[#0F1E36] placeholder:text-slate-400 focus:border-[#0F1E36] focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={isAddingSquad || !addSquadInput.trim()}
                  className="rounded-xl bg-[#0F1E36] hover:bg-[#1A365D] disabled:opacity-50 text-white text-xs font-bold px-3.5 py-2 transition-colors cursor-pointer shrink-0"
                >
                  {isAddingSquad ? "Adding..." : "Add"}
                </button>
              </div>
              {addSquadError && (
                <p className="text-[11px] font-semibold text-rose-600">{addSquadError}</p>
              )}
            </form>

            <div className="space-y-2 max-h-60 overflow-y-auto pt-1 border-t border-[#DCE1E7]">
              {savedSheets.map((sheet) => (
                <div
                  key={sheet.slug}
                  className="flex items-center justify-between gap-2 rounded-2xl bg-[#F7F6F2] border border-[#CFC7B8] px-3 py-2.5"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setShowSquadModal(false);
                      if (sheet.slug !== slug) {
                        router.push(`/t/${encodeURIComponent(sheet.slug)}`);
                      }
                    }}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                  >
                    <div className="text-xs font-black text-[#0F1E36] truncate">
                      {sheet.teamName || sheet.tournamentName}
                      {sheet.slug === slug && (
                        <span className="ml-1.5 text-[10px] font-bold text-emerald-700">• Active</span>
                      )}
                    </div>
                    <div className="text-[11px] font-medium text-[#5C6B7B] truncate">
                      {sheet.tournamentName}{sheet.location ? ` • ${sheet.location}` : ""}
                    </div>
                  </button>
                  {sheet.slug !== slug && (
                    <button
                      type="button"
                      onClick={() => handleRemoveSavedSquad(sheet.slug)}
                      aria-label={`Remove ${sheet.teamName || sheet.slug}`}
                      className="text-[11px] font-bold text-[#5C6B7B] hover:text-rose-600 px-2 py-1 rounded-lg hover:bg-white transition-colors cursor-pointer shrink-0"
                    >
                      Remove
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default RunSheetContent;
