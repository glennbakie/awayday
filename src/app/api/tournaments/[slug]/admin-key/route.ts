import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import {
  deriveTournamentAdminKey,
  verifyTournamentAdminKey,
} from "@/lib/admin-key";

async function resolveTournamentIdentifier(slug: string): Promise<string> {
  const rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
  const supabaseUrl = rawUrl.replace(/\/rest\/v1\/?$/, "").replace(/\/+$/, "");
  const serviceOrAnonKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    "";
  const dbClient =
    supabaseUrl && serviceOrAnonKey
      ? createClient(supabaseUrl, serviceOrAnonKey, {
          auth: { persistSession: false },
        })
      : supabase;

  try {
    const { data: shareRow } = await dbClient
      .from("tournaments")
      .select("id")
      .eq("share_slug", slug)
      .maybeSingle();
    if (shareRow?.id) return String(shareRow.id);

    const { data: slugRow } = await dbClient
      .from("tournaments")
      .select("id")
      .eq("slug", slug)
      .maybeSingle();
    if (slugRow?.id) return String(slugRow.id);

    const { data: tripRow } = await dbClient
      .from("team_trips")
      .select("tournament_id")
      .eq("share_slug", slug)
      .maybeSingle();
    if (tripRow?.tournament_id) return String(tripRow.tournament_id);
  } catch {
    // Fall back to slug when DB lookup fails
  }
  return slug;
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const resolvedParams = await Promise.resolve(context.params);
    const slug = (resolvedParams?.slug || "").trim();
    if (!slug) {
      return NextResponse.json({ error: "Missing slug" }, { status: 400 });
    }

    const tournamentIdOrSlug = await resolveTournamentIdentifier(slug);
    const verifyCandidate = req.nextUrl.searchParams.get("verify");

    if (verifyCandidate !== null) {
      const valid = verifyTournamentAdminKey(
        verifyCandidate,
        tournamentIdOrSlug,
        slug
      );
      return NextResponse.json(
        { valid },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const adminKey = deriveTournamentAdminKey(tournamentIdOrSlug, slug);
    return NextResponse.json(
      { adminKey },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to handle admin key";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
