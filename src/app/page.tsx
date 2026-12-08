"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Compass,
  Sparkles,
  Users,
  PlusCircle,
  ArrowRight,
  Trash2,
  HelpCircle,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  ensureAnonymousSession,
  getSavedDisplayName,
  saveDisplayName,
} from "@/lib/supabase/auth";
import { matchPresetCity } from "@/lib/geo/presets";
import { getTripCurrency } from "@/lib/math/currency";
import GameTour, { type TourStep } from "@/components/GameTour";
import type { Trip } from "@/types/database";

const CURRENCIES = [
  { code: "INR", label: "INR (₹) — Indian Rupee" },
  { code: "USD", label: "USD ($) — US Dollar" },
  { code: "EUR", label: "EUR (€) — Euro" },
  { code: "GBP", label: "GBP (£) — British Pound" },
  { code: "AED", label: "AED (د.إ) — UAE Dirham" },
  { code: "THB", label: "THB (฿) — Thai Baht" },
  { code: "SGD", label: "SGD (S$) — Singapore Dollar" },
  { code: "JPY", label: "JPY (¥) — Japanese Yen" },
];

const HOME_TOUR_STEPS: TourStep[] = [
  {
    target: "home-name",
    title: "Step 1: Enter Your Name 👤",
    description:
      "Type your name here — no signup or password needed! Your friends will see this name in routes, expenses & encrypted chat.",
  },
  {
    target: "home-demo",
    title: "Step 2: Try 1-Click Live Demo 🚀",
    description:
      "Want to see everything working instantly? Tap here to launch a private Rajasthan sandbox with stops, expenses & late-joiner math!",
  },
  {
    target: "home-create",
    title: "Step 3: Create or Join a Trip 🎒",
    description:
      "Start a fresh group trip on the left, or paste your friend's 6-character code / invite link on the right to jump straight in.",
  },
];

const emptySubscribe = () => () => {};

function getSavedNameSnapshot(): string {
  return getSavedDisplayName() || "";
}

function getLocalDateISO(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function extractJoinCode(raw: string): string {
  const trimmed = raw.trim();
  const urlMatch = trimmed.match(/[?&]join=([A-Za-z0-9]{6})/i);
  if (urlMatch) return urlMatch[1].toUpperCase();
  return trimmed.replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase();
}

function HomeContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createClient(), []);

  const savedName = useSyncExternalStore(
    emptySubscribe,
    getSavedNameSnapshot,
    () => ""
  );
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const displayName = nameDraft ?? savedName;

  const urlJoinParam = searchParams.get("join");
  const [joinCodeDraft, setJoinCodeDraft] = useState<string | null>(null);
  const joinCode =
    joinCodeDraft ?? (urlJoinParam ? extractJoinCode(urlJoinParam) : "");

  const [recentTrips, setRecentTrips] = useState<Trip[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tourReplay, setTourReplay] = useState(0);

  const [tripName, setTripName] = useState("");
  const [origin, setOrigin] = useState("Delhi");
  const [destination, setDestination] = useState("Udaipur");
  const [baseCurrency, setBaseCurrency] = useState("INR");
  const [startDate, setStartDate] = useState(() => getLocalDateISO(0));
  const [endDate, setEndDate] = useState(() => getLocalDateISO(5));
  const [joinDate, setJoinDate] = useState(() => getLocalDateISO(0));

  const loadRecentTrips = useCallback(async () => {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) return;
      const { data } = await supabase
        .from("trips")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(20);
      if (data) setRecentTrips(data as Trip[]);
    } catch {
      // Ignore on initial load
    }
  }, [supabase]);

  useEffect(() => {
    void Promise.resolve().then(loadRecentTrips);

    const onFocus = () => {
      setBusy(null);
      void loadRecentTrips();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadRecentTrips]);

  async function handleLaunchDemo() {
    setError(null);
    setBusy("demo");
    try {
      const name = displayName.trim() || "Aman (You)";
      saveDisplayName(name);
      await ensureAnonymousSession();

      const { data: tripId, error: rpcErr } = await supabase.rpc("clone_demo_trip", {
        p_display_name: name,
      });
      if (rpcErr || !tripId) throw new Error(rpcErr?.message || "Failed to clone demo trip");

      router.push(`/trip/${tripId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not launch demo");
      setBusy(null);
    }
  }

  async function handleCreateTrip(e: React.FormEvent) {
    e.preventDefault();
    if (!tripName.trim() || !origin.trim() || !destination.trim()) return;
    setError(null);
    setBusy("create");
    try {
      const name = displayName.trim() || "Trip Leader";
      saveDisplayName(name);
      await ensureAnonymousSession();

      const { data: tripId, error: rpcErr } = await supabase.rpc("create_trip", {
        p_name: tripName.trim(),
        p_origin: origin.trim(),
        p_destination: destination.trim(),
        p_start_date: startDate,
        p_end_date: endDate,
        p_currency: baseCurrency,
        p_display_name: name,
      });
      if (rpcErr || !tripId) throw new Error(rpcErr?.message || "Failed to create trip");

      const oPin = matchPresetCity(origin);
      const dPin = matchPresetCity(destination);
      await supabase.from("stops").insert([
        {
          trip_id: tripId,
          name: origin.trim(),
          lat: oPin?.lat ?? null,
          lng: oPin?.lng ?? null,
          order_index: 1000,
          travel_mode_from_prev: "car",
          notes: "Trip start point",
        },
        {
          trip_id: tripId,
          name: destination.trim(),
          lat: dPin?.lat ?? null,
          lng: dPin?.lng ?? null,
          order_index: 2000,
          travel_mode_from_prev: "train",
          notes: "Final destination",
        },
      ]);

      router.push(`/trip/${tripId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create trip");
      setBusy(null);
    }
  }

  async function handleJoinTrip(e: React.FormEvent) {
    e.preventDefault();
    const cleanCode = extractJoinCode(joinCode);
    if (cleanCode.length !== 6) {
      setError("Please enter a valid 6-character join code (or paste an invite link).");
      return;
    }
    setError(null);
    setBusy("join");
    try {
      const name = displayName.trim() || "Friend";
      saveDisplayName(name);
      await ensureAnonymousSession();

      const { data: tripId, error: rpcErr } = await supabase.rpc("join_trip_by_code", {
        p_join_code: cleanCode,
        p_display_name: name,
        p_joined_date: joinDate,
      });
      if (rpcErr || !tripId) throw new Error(rpcErr?.message || "Invalid join code");

      router.push(`/trip/${tripId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not join trip");
      setBusy(null);
    }
  }

  async function handleDeleteTrip(e: React.MouseEvent, tripToDelete: Trip) {
    e.preventDefault();
    e.stopPropagation();

    const confirmed = window.confirm(
      `Delete "${tripToDelete.name}" permanently? All stops, expenses, chat & photos in this trip will be removed.`
    );
    if (!confirmed) return;

    const { error: delErr } = await supabase
      .from("trips")
      .delete()
      .eq("id", tripToDelete.id);
    if (delErr) {
      setError(delErr.message);
      return;
    }
    setRecentTrips((prev) => prev.filter((t) => t.id !== tripToDelete.id));
  }

  return (
    <div className="min-h-screen px-4 py-8 md:py-12 max-w-5xl mx-auto space-y-8">
      <section className="nb-card p-6 md:p-8 bg-gradient-to-br from-amber-50 to-orange-100">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-3 max-w-xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide bg-slate-900 text-white px-3 py-1 rounded-full">
                <Compass className="w-3.5 h-3.5 text-[#ff6b35]" /> TripSplit × Buddy
              </span>
              <button
                type="button"
                onClick={() => setTourReplay((n) => n + 1)}
                className="text-xs font-extrabold bg-white border-2 border-slate-900 px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 hover:bg-amber-100 cursor-pointer"
              >
                <HelpCircle className="w-3.5 h-3.5 text-[#ff6b35]" /> How it works
              </button>
            </div>
            <h1 className="text-3xl md:text-4xl font-black tracking-tight leading-tight">
              Plan Multi-Stop Trips. Split Costs Without Drama. 💸🗺️
            </h1>
            <p className="text-sm md:text-base text-slate-700 font-medium">
              Collaborative routes, multi-payer splitting, automatic late-joiner fairness,
              encrypted chat &amp; auto-PDF reports — zero signup required!
            </p>
          </div>

          <div className="nb-card p-4 bg-white w-full md:w-80 space-y-3">
            <div data-tour="home-name">
              <label className="block text-xs font-extrabold mb-1">
                Your Name (for this trip)
              </label>
              <input
                className="nb-input w-full text-sm font-bold"
                value={displayName}
                onChange={(e) => setNameDraft(e.target.value)}
                placeholder="e.g., Aman"
              />
            </div>

            <button
              data-tour="home-demo"
              onClick={handleLaunchDemo}
              disabled={busy !== null}
              className="nb-btn w-full bg-[#7c3aed] text-white py-2.5 px-4 text-sm inline-flex items-center justify-center gap-2"
            >
              <Sparkles className="w-4 h-4" />
              {busy === "demo"
                ? "Spinning up Demo..."
                : "Try Live Rajasthan Demo 🚀"}
            </button>
            <p className="text-[11px] text-slate-500 text-center">
              Creates a fresh, private sandbox with late joiner &amp; multi-stop itinerary!
            </p>
          </div>
        </div>

        {error && (
          <div className="mt-4 p-3 rounded-xl bg-rose-100 border-2 border-rose-600 text-rose-900 text-xs font-bold">
            ⚠️ {error}
          </div>
        )}
      </section>

      <section data-tour="home-create" className="grid md:grid-cols-2 gap-6">
        <form onSubmit={handleCreateTrip} className="nb-card p-5 space-y-3">
          <div className="flex items-center gap-2">
            <PlusCircle className="w-5 h-5 text-[#ff6b35]" />
            <h2 className="font-extrabold text-lg">Start a New Trip</h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold mb-1">Trip Name</label>
              <input
                className="nb-input w-full text-sm"
                placeholder="e.g., Goa Gang 2026 / Kedarnath Yatra"
                value={tripName}
                onChange={(e) => setTripName(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Base Currency</label>
              <select
                className="nb-input w-full text-sm font-bold"
                value={baseCurrency}
                onChange={(e) => setBaseCurrency(e.target.value)}
              >
                {CURRENCIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.code}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-bold mb-1">Origin</label>
              <input
                className="nb-input w-full text-sm"
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">Destination</label>
              <input
                className="nb-input w-full text-sm"
                value={destination}
                onChange={(e) => setDestination(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-bold mb-1">Start Date</label>
              <input
                type="date"
                className="nb-input w-full text-sm"
                value={startDate}
                onChange={(e) => {
                  const nextStart = e.target.value;
                  setStartDate(nextStart);
                  if (endDate && nextStart > endDate) setEndDate(nextStart);
                }}
                required
              />
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">End Date</label>
              <input
                type="date"
                className="nb-input w-full text-sm"
                value={endDate}
                min={startDate}
                onChange={(e) => setEndDate(e.target.value)}
                required
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy !== null}
            className="nb-btn w-full bg-[#ff6b35] text-white py-2.5 text-sm"
          >
            {busy === "create" ? "Creating Trip..." : "Create Trip & Plan Route →"}
          </button>
        </form>

        <form onSubmit={handleJoinTrip} className="nb-card p-5 space-y-3 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Users className="w-5 h-5 text-emerald-600" />
              <h2 className="font-extrabold text-lg">Join Friends&apos; Trip</h2>
            </div>

            <div>
              <label className="block text-xs font-bold mb-1">
                6-Char Join Code (or paste Invite Link)
              </label>
              <input
                className="nb-input w-full text-base font-mono uppercase tracking-widest"
                placeholder="e.g., 826647"
                value={joinCode}
                onChange={(e) => setJoinCodeDraft(extractJoinCode(e.target.value))}
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold mb-1">
                Joining Date (determines expense eligibility)
              </label>
              <input
                type="date"
                className="nb-input w-full text-sm"
                value={joinDate}
                onChange={(e) => setJoinDate(e.target.value)}
                required
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy !== null}
            className="nb-btn w-full bg-emerald-500 text-white py-2.5 text-sm mt-4"
          >
            {busy === "join" ? "Joining..." : "Join Trip Now →"}
          </button>
        </form>
      </section>

      {recentTrips.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-extrabold text-lg">Your Trips ({recentTrips.length}) 🎒</h2>
          <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-4">
            {recentTrips.map((t) => (
              <Link
                key={t.id}
                href={`/trip/${t.id}`}
                className="nb-card p-4 hover:bg-orange-50 transition flex flex-col justify-between gap-2 relative"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-extrabold text-base">{t.name}</p>
                    <p className="text-xs text-slate-600 font-semibold">
                      {t.origin} → {t.destination}
                    </p>
                  </div>
                  <button
                    type="button"
                    title="Delete Trip"
                    onClick={(e) => handleDeleteTrip(e, t)}
                    className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-rose-100 text-rose-600 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center justify-between text-xs font-mono pt-2 border-t border-slate-200">
                  <div className="flex items-center gap-1.5">
                    <span>{t.join_code}</span>
                    <span className="text-[10px] font-bold bg-amber-100 border border-slate-400 px-1.5 py-0.5 rounded">
                      {getTripCurrency(t)}
                    </span>
                    {t.status === "closed" && (
                      <span className="font-sans text-[10px] font-extrabold bg-slate-900 text-white px-2 py-0.5 rounded-full">
                        🔒 Closed
                      </span>
                    )}
                  </div>
                  <span className="inline-flex items-center gap-1 font-sans font-bold text-[#ff6b35]">
                    {t.status === "closed" ? "View Report" : "Open"}{" "}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      <GameTour
        storageKey="tripsplit_tour_home_v1"
        steps={HOME_TOUR_STEPS}
        forceRunToken={tourReplay}
      />
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center font-bold">
          Loading TripSplit...
        </div>
      }
    >
      <HomeContent />
    </Suspense>
  );
}