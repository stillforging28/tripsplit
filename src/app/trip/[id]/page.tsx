"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  Compass,
  Copy,
  Link2,
  Receipt,
  Users,
  BarChart3,
  Lock,
  MessageSquareLock,
  HelpCircle,
  Camera,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { ensureAnonymousSession } from "@/lib/supabase/auth";
import { computeBalances } from "@/lib/math/settle";
import { TONE_COPY, type ToneMode } from "@/lib/copy/tone";
import RouteTab from "@/components/RouteTab";
import ExpensesTab from "@/components/ExpensesTab";
import MembersTab from "@/components/MembersTab";
import SettleTab from "@/components/SettleTab";
import ChatTab from "@/components/ChatTab";
import MemoriesTab from "@/components/MemoriesTab";
import BuddyDrawer from "@/components/BuddyDrawer";
import GameTour, { type TourStep } from "@/components/GameTour";
import type { Expense, Stop, Trip, TripMember } from "@/types/database";

type TabId = "route" | "expenses" | "members" | "chat" | "photos" | "settle";

function TripWorkspaceContent() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const tripId = typeof params?.id === "string" ? params.id : "";
  const supabase = useMemo(() => createClient(), []);

  const [tab, setTab] = useState<TabId>("route");
  const [tone, setTone] = useState<ToneMode>("pro");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [copiedType, setCopiedType] = useState<"code" | "link" | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [tourReplay, setTourReplay] = useState(0);

  const [trip, setTrip] = useState<Trip | null>(null);
  const [members, setMembers] = useState<TripMember[]>([]);
  const [stops, setStops] = useState<Stop[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);

  // High-concurrency guards: prevent overlapping fetches & Realtime storms
  const inFlightRef = useRef(false);
  const queuedRef = useRef(false);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFetchedAtRef = useRef(0);

  // Full 9-step interactive walkthrough — auto-switches tabs as you tap Next!
  const workspaceTourSteps = useMemo<TourStep[]>(
    () => [
      {
        target: "ws-tab-route",
        title: "1. Multi-Stop Route & Google Maps 🧭",
        description:
          "Add stops, reorder legs, insert mid-route detours, and scroll down to launch the complete multi-stop journey directly in Google Maps!",
        onEnter: () => setTab("route"),
      },
      {
        target: "ws-tab-expenses",
        title: "2. Live Balances & Multi-Payer Bills 💸",
        description:
          "Log single or multi-payer expenses (e.g., Aman ₹200 + Neha ₹600 = ₹800), read plain-English split explanations, and track your 15% safety pool!",
        onEnter: () => setTab("expenses"),
      },
      {
        target: "ws-tab-members",
        title: "3. Squad, Budgets & Join/Leave Dates 👥",
        description:
          "Set your Cash & UPI budget, add friends manually, or edit Join/Leave dates so late joiners never pay for days they missed.",
        onEnter: () => setTab("members"),
      },
      {
        target: "ws-tab-chat",
        title: "4. AES-256 Encrypted Chat & Auto Reminders 🔒",
        description:
          "Chat in the Group or private 1-on-1 DMs — encrypted in your browser before saving! Even set Daily/Weekly/Off payment reminders locally.",
        onEnter: () => setTab("chat"),
      },
      {
        target: "ws-tab-photos",
        title: "5. Trip Camera & Auto-Folder Vault 📸",
        description:
          "Click photos straight into an auto-created Trip Folder on your device (or download as .zip) — 100% private on-device storage, zero cloud uploads!",
        onEnter: () => setTab("photos"),
      },
      {
        target: "ws-tab-settle",
        title: "6. Optimal Settlement, Charts & Auto-PDF 📊",
        description:
          "See minimized Bitmask DP transfers, 3 visual spending graphs, and lock the trip when done to auto-download a clean PDF expense report!",
        onEnter: () => setTab("settle"),
      },
      {
        target: "ws-share",
        title: "7. Invite Friends Live 🔗",
        description:
          "Copy the 6-char Join Code or Share Link so friends join from their phones — every edit syncs live across the whole squad!",
        onEnter: () => setTab("route"),
      },
      {
        target: "ws-tone",
        title: "8. Pro vs Bakchod Mode 😎",
        description:
          "Flip between crisp corporate English and fun Indian gang banter for settlement reminders and trip awards.",
      },
      {
        target: "ws-buddy",
        title: "9. Ask Buddy AI (Zero-Leak Privacy) ✨",
        description:
          "Check seasonal route safety (try Kedarnath in Dec!) or speak/type private expense drafts — 100% on-device so not a single penny leaks out!",
      },
    ],
    []
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3500);
  }, []);

  const fetchAll = useCallback(async () => {
    if (!tripId) return;

    if (inFlightRef.current) {
      queuedRef.current = true;
      return;
    }

    inFlightRef.current = true;
    try {
      const uid = await ensureAnonymousSession();
      setCurrentUserId(uid);

      const [tripRes, membersRes, stopsRes, expRes] = await Promise.all([
        supabase.from("trips").select("*").eq("id", tripId).maybeSingle(),
        supabase
          .from("trip_members")
          .select("*")
          .eq("trip_id", tripId)
          .order("joined_date", { ascending: true })
          .order("created_at", { ascending: true })
          .limit(100),
        supabase
          .from("stops")
          .select("*")
          .eq("trip_id", tripId)
          .order("order_index", { ascending: true })
          .order("id", { ascending: true })
          .limit(100),
        supabase
          .from("expenses")
          .select("*, expense_splits(*)")
          .eq("trip_id", tripId)
          .order("expense_date", { ascending: false })
          .order("created_at", { ascending: false })
          .limit(300),
      ]);

      if (tripRes.error) {
        setError(`Supabase error: ${tripRes.error.message} (${tripRes.error.code})`);
        return;
      }

      if (!tripRes.data) {
        setError("Trip not found or you don't have access. Join using the trip code!");
        return;
      }

      setTrip(tripRes.data as Trip);
      setMembers((membersRes.data as TripMember[]) || []);
      setStops((stopsRes.data as Stop[]) || []);
      setExpenses((expRes.data as Expense[]) || []);
      setError(null);
      lastFetchedAtRef.current = Date.now();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load trip");
    } finally {
      setLoading(false);
      inFlightRef.current = false;
      if (queuedRef.current) {
        queuedRef.current = false;
        fetchAll();
      }
    }
  }, [supabase, tripId]);

  const scheduleRealtimeRefresh = useCallback(() => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      fetchAll();
    }, 450);
  }, [fetchAll]);

  useEffect(() => {
    if (!tripId) return;
    fetchAll();

    const onFocus = () => {
      if (Date.now() - lastFetchedAtRef.current > 3000) {
        fetchAll();
      }
    };
    window.addEventListener("focus", onFocus);

    const channel = supabase
      .channel(`trip-sync-${tripId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "trips", filter: `id=eq.${tripId}` },
        scheduleRealtimeRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "trip_members", filter: `trip_id=eq.${tripId}` },
        scheduleRealtimeRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "stops", filter: `trip_id=eq.${tripId}` },
        scheduleRealtimeRefresh
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "expenses", filter: `trip_id=eq.${tripId}` },
        scheduleRealtimeRefresh
      )
      .subscribe();

    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      window.removeEventListener("focus", onFocus);
      supabase.removeChannel(channel);
    };
  }, [fetchAll, scheduleRealtimeRefresh, supabase, tripId]);

  const balances = useMemo(() => {
    try {
      return computeBalances(
        members.map((m) => m.id),
        expenses.map((e) => ({
          id: e.id,
          amountPaise: Number(e.amount_paise),
          paidByMemberId: e.paid_by_member_id,
          payers: e.payers ?? null,
          splits: (e.expense_splits || []).map((s) => ({
            memberId: s.member_id,
            sharePaise: Number(s.share_paise),
          })),
        }))
      );
    } catch {
      return members.map((m) => ({
        memberId: m.id,
        paidPaise: 0,
        consumedPaise: 0,
        netPaise: 0,
      }));
    }
  }, [members, expenses]);

  const isAdmin = useMemo(
    () =>
      members.some(
        (m) => m.user_id === currentUserId && m.role === "admin"
      ),
    [members, currentUserId]
  );

  async function copyCode() {
    if (!trip) return;
    await navigator.clipboard.writeText(trip.join_code);
    setCopiedType("code");
    showToast(`Copied join code: ${trip.join_code}`);
    setTimeout(() => setCopiedType(null), 2000);
  }

  async function copyInviteLink() {
    if (!trip) return;
    const shareUrl = `${window.location.origin}/?join=${trip.join_code}`;
    await navigator.clipboard.writeText(shareUrl);
    setCopiedType("link");
    showToast("Copied shareable invite link!");
    setTimeout(() => setCopiedType(null), 2000);
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="nb-card px-6 py-4 font-extrabold">
          Loading your trip workspace... 🧭
        </div>
      </div>
    );
  }

  if (error || !trip) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6">
        <div className="nb-card p-6 max-w-md text-center space-y-4">
          <p className="font-extrabold text-rose-600 text-sm break-words">
            {error || "Trip unavailable"}
          </p>
          <button
            onClick={() => router.push("/")}
            className="nb-btn bg-[#ff6b35] text-white px-4 py-2 text-sm"
          >
            Back to Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-24">
      <header className="sticky top-0 z-30 bg-[#fffbf5]/95 backdrop-blur border-b-2 border-slate-900">
        <div className="max-w-5xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="p-2 rounded-lg border-2 border-slate-900 bg-white hover:bg-slate-100"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-extrabold text-lg sm:text-xl leading-tight">
                  {trip.name}
                </h1>
                {trip.status === "closed" && (
                  <span className="text-[11px] font-extrabold bg-slate-900 text-white px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                    <Lock className="w-3 h-3" /> Closed
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 font-semibold">
                {trip.origin} → {trip.destination} • {trip.start_date} to {trip.end_date}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setTourReplay((n) => n + 1)}
              title="Replay Quick Guide"
              className="nb-btn bg-white px-2.5 py-1.5 text-xs inline-flex items-center gap-1"
            >
              <HelpCircle className="w-3.5 h-3.5 text-[#ff6b35]" /> Guide
            </button>

            <button
              data-tour="ws-tone"
              onClick={() => setTone((t) => (t === "pro" ? "bakchod" : "pro"))}
              title="Switch UI Tone"
              className={`nb-btn px-3 py-1.5 text-xs ${
                tone === "bakchod"
                  ? "bg-[#7c3aed] text-white"
                  : "bg-slate-100 text-slate-900"
              }`}
            >
              {TONE_COPY[tone].toggleLabel}
            </button>

            <div data-tour="ws-share" className="flex items-center gap-2">
              <button
                onClick={copyCode}
                title="Copy 6-char Join Code"
                className="nb-btn bg-amber-200 px-3 py-1.5 text-xs inline-flex items-center gap-1.5 font-mono"
              >
                {copiedType === "code" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {trip.join_code}
              </button>

              <button
                onClick={copyInviteLink}
                title="Copy Shareable Invite Link"
                className="nb-btn bg-white px-3 py-1.5 text-xs inline-flex items-center gap-1.5"
              >
                {copiedType === "link" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                ) : (
                  <Link2 className="w-3.5 h-3.5" />
                )}
                Share Link
              </button>
            </div>
          </div>
        </div>

        <div className="max-w-5xl mx-auto px-4 flex gap-2 pb-2 overflow-x-auto">
          {[
            { id: "route", label: `Route (${stops.length})`, icon: <Compass className="w-4 h-4" /> },
            { id: "expenses", label: `Expenses (${expenses.length})`, icon: <Receipt className="w-4 h-4" /> },
            { id: "members", label: `Members (${members.length})`, icon: <Users className="w-4 h-4" /> },
            { id: "chat", label: "Encrypted Chat", icon: <MessageSquareLock className="w-4 h-4" /> },
            { id: "photos", label: "Photos", icon: <Camera className="w-4 h-4" /> },
            { id: "settle", label: "Settle & Report", icon: <BarChart3 className="w-4 h-4" /> },
          ].map((t) => (
            <button
              key={t.id}
              data-tour={`ws-tab-${t.id}`}
              onClick={() => setTab(t.id as TabId)}
              className={`px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-extrabold border-2 border-slate-900 inline-flex items-center gap-1.5 whitespace-nowrap ${
                tab === t.id
                  ? "bg-[#ff6b35] text-white shadow-[2px_2px_0px_#1e293b]"
                  : "bg-white text-slate-800 hover:bg-orange-50"
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </header>

      {toast && (
        <div className="fixed top-20 right-4 z-[1000] nb-card bg-slate-900 text-white px-4 py-2.5 text-xs font-bold">
          {toast}
        </div>
      )}

      <main className="max-w-5xl mx-auto px-4 py-5">
        {tab === "route" && (
          <RouteTab
            tripId={trip.id}
            tripStatus={trip.status}
            stops={stops}
            onRefresh={fetchAll}
            onToast={showToast}
          />
        )}

        {tab === "expenses" && (
          <ExpensesTab
            trip={trip}
            members={members}
            expenses={expenses}
            balances={balances}
            currentUserId={currentUserId}
            isAdmin={isAdmin}
            onRefresh={fetchAll}
            onToast={showToast}
          />
        )}

        {tab === "members" && (
          <MembersTab
            trip={trip}
            members={members}
            balances={balances}
            currentUserId={currentUserId}
            isAdmin={isAdmin}
            onRefresh={fetchAll}
            onToast={showToast}
          />
        )}

        {tab === "chat" && (
          <ChatTab
            trip={trip}
            members={members}
            balances={balances}
            currentUserId={currentUserId}
            isAdmin={isAdmin}
            tone={tone}
            onRefresh={fetchAll}
            onToast={showToast}
          />
        )}

        {tab === "photos" && (
          <MemoriesTab trip={trip} stops={stops} onToast={showToast} />
        )}

        {tab === "settle" && (
          <SettleTab
            trip={trip}
            stops={stops}
            members={members}
            expenses={expenses}
            balances={balances}
            isAdmin={isAdmin}
            tone={tone}
            onRefresh={fetchAll}
            onToast={showToast}
          />
        )}
      </main>

      <BuddyDrawer
        trip={trip}
        stops={stops}
        members={members}
        currentUserId={currentUserId}
        onExpenseCreated={fetchAll}
        onToast={showToast}
      />

      <GameTour
        storageKey="tripsplit_tour_workspace_v2"
        steps={workspaceTourSteps}
        forceRunToken={tourReplay}
      />
    </div>
  );
}

export default function TripWorkspacePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center p-6">
          <div className="nb-card px-6 py-4 font-extrabold">
            Opening Trip Workspace... 🧭
          </div>
        </div>
      }
    >
      <TripWorkspaceContent />
    </Suspense>
  );
}