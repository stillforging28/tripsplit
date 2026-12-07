import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { GoogleGenAI } from "@google/genai";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  evaluateStaticHazards,
  MONTH_NAMES,
  type SafetyAdvisory,
} from "@/lib/buddy/hazards";

const SafetyRequestSchema = z.object({
  locationName: z.string().trim().min(2).max(80),
  travelMonth: z.number().int().min(1).max(12),
});

const GeminiSafetyOutputSchema = z.object({
  riskLevel: z.enum(["high", "moderate", "low"]),
  headline: z.string().min(3).max(120),
  alerts: z.array(z.string()).max(4),
  tips: z.array(z.string()).max(4),
});

// Bounded in-memory caches (OOM-proof even under 200k+ traffic spikes)
const MAX_CACHE_ENTRIES = 500;
const MAX_RATE_KEYS = 2000;
const memCache = new Map<string, SafetyAdvisory>();
const rateHits = new Map<string, number[]>();

function setBoundedCache(key: string, val: SafetyAdvisory) {
  if (memCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = memCache.keys().next().value;
    if (oldestKey) memCache.delete(oldestKey);
  }
  memCache.set(key, val);
}

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const windowMs = 60_000;

  if (rateHits.size >= MAX_RATE_KEYS && !rateHits.has(key)) {
    const oldestKey = rateHits.keys().next().value;
    if (oldestKey) rateHits.delete(oldestKey);
  }

  const recent = (rateHits.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= 15) return true;
  recent.push(now);
  rateHits.set(key, recent);
  return false;
}

export async function POST(req: NextRequest) {
  try {
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
    if (isRateLimited(ip)) {
      return NextResponse.json(
        { error: "Buddy is catching a breath — try again in a minute!" },
        { status: 429 }
      );
    }

    const body = await req.json();
    const parsed = SafetyRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid location or travel month" },
        { status: 400 }
      );
    }

    const { locationName, travelMonth } = parsed.data;
    const cacheKey = `${locationName.toLowerCase()}::${travelMonth}`;

    // 1. Check bounded in-memory cache
    const memHit = memCache.get(cacheKey);
    if (memHit) {
      return NextResponse.json({ ...memHit, source: "cache" });
    }

    // 2. Check shared Postgres safety_cache (1 hit serves 200k users!)
    const supabase = await createServerSupabaseClient();
    const { data: dbHit } = await supabase
      .from("safety_cache")
      .select("advisory_json")
      .eq("normalized_location", locationName.toLowerCase())
      .eq("travel_month", travelMonth)
      .maybeSingle();

    if (dbHit?.advisory_json) {
      const cached = {
        ...(dbHit.advisory_json as SafetyAdvisory),
        source: "cache" as const,
      };
      setBoundedCache(cacheKey, cached);
      return NextResponse.json(cached);
    }

    // 3. Deterministic Layer-1 baseline
    const baseline = evaluateStaticHazards(locationName, travelMonth);
    const apiKey = process.env.GEMINI_API_KEY?.trim();

    if (!apiKey) {
      setBoundedCache(cacheKey, baseline);
      return NextResponse.json(baseline);
    }

    // 4. Optional Gemini enrichment (STRICTLY location + month ONLY — zero PII)
    try {
      const ai = new GoogleGenAI({ apiKey });
      const monthName = MONTH_NAMES[travelMonth - 1];

      const prompt = `You are a concise Indian travel safety advisor.
Location: "${locationName}"
Travel Month: "${monthName}"

Provide practical seasonal travel safety alerts (closures, weather, landslides, extreme heat/cold, road conditions) and local tips.
Rules:
- Never invent exact opening/closing dates; say "typically" and remind to verify locally.
- Return ONLY valid JSON matching:
{"riskLevel":"high|moderate|low","headline":"short title","alerts":["point 1","point 2"],"tips":["tip 1","tip 2"]}`;

      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          temperature: 0.2,
        },
      });

      const rawText = response.text || "";
      const aiJson = GeminiSafetyOutputSchema.safeParse(JSON.parse(rawText));

      if (aiJson.success) {
        const merged: SafetyAdvisory = {
          location: locationName,
          month: travelMonth,
          riskLevel:
            baseline.riskLevel === "high" ? "high" : aiJson.data.riskLevel,
          headline:
            baseline.riskLevel === "high"
              ? baseline.headline
              : aiJson.data.headline,
          alerts: Array.from(
            new Set([
              ...(baseline.riskLevel !== "low" ? baseline.alerts : []),
              ...aiJson.data.alerts,
            ])
          ).slice(0, 4),
          tips: Array.from(
            new Set([...aiJson.data.tips, ...baseline.tips])
          ).slice(0, 4),
          disclaimer: baseline.disclaimer,
          source: "gemini+rules",
        };

        setBoundedCache(cacheKey, merged);
        await supabase.rpc("upsert_safety_cache", {
          p_location: locationName.toLowerCase(),
          p_month: travelMonth,
          p_advisory: merged,
        });

        return NextResponse.json(merged);
      }
    } catch {
      // Graceful fallback to Layer-1 deterministic rules
    }

    setBoundedCache(cacheKey, baseline);
    return NextResponse.json(baseline);
  } catch {
    return NextResponse.json(
      { error: "Unable to fetch safety advisory right now." },
      { status: 500 }
    );
  }
}