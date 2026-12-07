import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function GET() {
  try {
    const supabase = await createServerSupabaseClient();
    // Lightweight query to keep Supabase free-tier DB warm
    await supabase.from("safety_cache").select("id").limit(1);
    return NextResponse.json({
      status: "ok",
      service: "tripsplit-buddy",
      timestamp: new Date().toISOString(),
    });
  } catch {
    return NextResponse.json({ status: "degraded" }, { status: 503 });
  }
}