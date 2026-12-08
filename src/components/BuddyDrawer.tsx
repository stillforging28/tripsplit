"use client";

import { useMemo, useRef, useState } from "react";
import {
  Bot,
  Check,
  Lock,
  Mic,
  MicOff,
  Receipt,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  computeEqualSplit,
  evaluateMemberEligibility,
  rupeesToPaise,
} from "@/lib/math/split";
import { formatMoney, getTripCurrency } from "@/lib/math/currency";
import { MONTH_NAMES, type SafetyAdvisory } from "@/lib/buddy/hazards";
import type {
  ExpenseCategory,
  PaymentMode,
  Stop,
  Trip,
  TripMember,
} from "@/types/database";

interface ExpenseDraft {
  title: string;
  amountMajor: number;
  category: ExpenseCategory;
  paymentMode: PaymentMode;
}

interface BuddyDrawerProps {
  trip: Trip;
  stops: Stop[];
  members: TripMember[];
  currentUserId: string | null;
  onExpenseCreated: () => Promise<void>;
  onToast: (msg: string) => void;
}

function getClampedToday(startDate: string, endDate: string): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  const today = `${y}-${m}-${d}`;
  if (startDate && today < startDate) return startDate;
  if (endDate && today > endDate) return endDate;
  return today;
}

// 100% ON-DEVICE LOCAL PARSER — ZERO PENNIES EVER LEAVE YOUR BROWSER!
function parseExpenseLocally(text: string): ExpenseDraft | null {
  const amtMatch = text.match(
    /(?:₹|\$|€|£|rs\.?|inr|usd|eur|gbp|aed|thb|sgd|jpy)?\s*(\d+(?:\.\d{1,2})?)/i
  );
  if (!amtMatch) return null;

  const amountMajor = Number(amtMatch[1]);
  if (!Number.isFinite(amountMajor) || amountMajor <= 0) return null;

  const lower = text.toLowerCase();
  let category: ExpenseCategory = "other";
  if (
    /(biryani|dinner|lunch|breakfast|food|chai|coffee|pizza|cafe|meal|thali|snacks|chat|chaat)/.test(
      lower
    )
  ) {
    category = "food";
  } else if (/(hotel|hostel|stay|room|resort|airbnb|homestay)/.test(lower)) {
    category = "stay";
  } else if (
    /(cab|taxi|auto|uber|ola|bus|train|flight|scooter|petrol|fuel|ticket|metro)/.test(
      lower
    )
  ) {
    category = "transport";
  } else if (
    /(boating|rafting|safari|entry|museum|fort|trek|activity|show)/.test(lower)
  ) {
    category = "activities";
  } else if (/(shop|souvenir|clothes|market|gift)/.test(lower)) {
    category = "shopping";
  }

  const paymentMode: PaymentMode = /\bcash\b/i.test(lower) ? "cash" : "upi";

  const cleanedTitle = text
    .replace(
      /(?:₹|\$|€|£|rs\.?|inr|usd|eur|gbp|aed|thb|sgd|jpy)?\s*\d+(?:\.\d{1,2})?/gi,
      ""
    )
    .replace(
      /\b(add|expense|paid|by|for|rupees|dollars|euros|cash|upi|split|new|contribution)\b/gi,
      ""
    )
    .replace(/\s+/g, " ")
    .trim();

  return {
    title: cleanedTitle ? cleanedTitle.slice(0, 60) : "Shared Expense",
    amountMajor,
    category,
    paymentMode,
  };
}

export default function BuddyDrawer({
  trip,
  stops,
  members,
  currentUserId,
  onExpenseCreated,
  onToast,
}: BuddyDrawerProps) {
  const supabase = useMemo(() => createClient(), []);
  const isClosed = trip.status === "closed";
  const currency = getTripCurrency(trip);
  const fmt = (paise: number) => formatMoney(paise, currency);

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"safety" | "expense">("safety");

  // Safety Check State
  const defaultMonth = Number(trip.start_date.slice(5, 7)) || 12;
  const [locationInput, setLocationInput] = useState(
    stops[stops.length - 1]?.name || trip.destination
  );
  const [travelMonth, setTravelMonth] = useState<number>(defaultMonth);
  const [safetyLoading, setSafetyLoading] = useState(false);
  const [advisory, setAdvisory] = useState<SafetyAdvisory | null>(null);
  const [safetyErr, setSafetyErr] = useState<string | null>(null);

  // Voice / Local Expense Draft State
  const [voiceText, setVoiceText] = useState("");
  const [listening, setListening] = useState(false);
  const [micHint, setMicHint] = useState<string | null>(null);
  const [parseErr, setParseErr] = useState<string | null>(null);
  const [draft, setDraft] = useState<ExpenseDraft | null>(null);
  const [draftDate, setDraftDate] = useState(() =>
    getClampedToday(trip.start_date, trip.end_date)
  );

  const defaultPayer =
    members.find((m) => m.user_id === currentUserId)?.id || members[0]?.id || "";
  const [multiPayer, setMultiPayer] = useState(false);
  const [draftPayerId, setDraftPayerId] = useState(defaultPayer);
  const [multiPayerIds, setMultiPayerIds] = useState<string[]>([]);
  const [payerAmounts, setPayerAmounts] = useState<Record<string, string>>({});
  const [savingDraft, setSavingDraft] = useState(false);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recognitionRef = useRef<any>(null);

  async function runSafetyCheck(loc?: string, mo?: number) {
    const targetLoc = (loc ?? locationInput).trim();
    const targetMo = mo ?? travelMonth;
    if (!targetLoc) return;

    setLocationInput(targetLoc);
    setSafetyLoading(true);
    setSafetyErr(null);

    try {
      const res = await fetch("/api/buddy/safety", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locationName: targetLoc, travelMonth: targetMo }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Safety check failed");
      setAdvisory(data as SafetyAdvisory);
    } catch (err) {
      setSafetyErr(err instanceof Error ? err.message : "Could not check safety");
    } finally {
      setSafetyLoading(false);
    }
  }

  function startPushToTalk() {
    if (typeof window === "undefined") return;
    setMicHint(null);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRec) {
      setMicHint("Voice API unavailable in this browser — use Google Chrome or type below.");
      return;
    }

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const rec = new SpeechRec();
    rec.lang = "en-IN";
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      setListening(true);
      setMicHint("Listening... speak e.g. 'Biryani 800 cash'");
    };
    rec.onend = () => setListening(false);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rec.onerror = (e: any) => {
      setListening(false);
      const code = e?.error || "unknown";
      if (code === "not-allowed" || code === "service-not-allowed") {
        setMicHint("Mic permission blocked! Click the lock/mic icon in your browser address bar to allow.");
      } else if (code === "network") {
        setMicHint("Browser blocked cloud speech (common in Brave/Firefox). Use Google Chrome or type below!");
      } else if (code === "audio-capture") {
        setMicHint("No microphone detected on this device.");
      } else if (code === "no-speech") {
        setMicHint("Didn't hear voice — try speaking closer to the mic or type below.");
      } else {
        setMicHint(`Voice error (${code}) — type your expense below.`);
      }
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rec.onresult = (event: any) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript;
      }
      setVoiceText(transcript);
      const liveParsed = parseExpenseLocally(transcript);
      if (liveParsed) {
        setDraft(liveParsed);
        setParseErr(null);
      }
      if (event.results[event.results.length - 1].isFinal) {
        setMicHint(null);
        handleParseExpense(transcript);
      }
    };

    recognitionRef.current = rec;
    rec.start();
  }

  function handleVoiceTextChange(val: string) {
    setVoiceText(val);
    if (draft) {
      const updated = parseExpenseLocally(val);
      if (updated) {
        setDraft(updated);
        setParseErr(null);
      }
    }
  }

  function handleParseExpense(overrideText?: string) {
    const input = (overrideText ?? voiceText).trim();
    if (!input) return;

    setParseErr(null);
    const localDraft = parseExpenseLocally(input);
    if (!localDraft) {
      setDraft(null);
      setParseErr("Couldn't find an amount — try e.g. 'Biryani 800 cash'.");
      return;
    }

    setDraft(localDraft);
    if (!draftPayerId) setDraftPayerId(defaultPayer);
  }

  function toggleMultiPayerMember(memberId: string) {
    setMultiPayerIds((prev) =>
      prev.includes(memberId)
        ? prev.filter((id) => id !== memberId)
        : [...prev, memberId]
    );
  }

  const draftTotalPaise = draft ? rupeesToPaise(draft.amountMajor) : 0;
  const multiPayerSumPaise = useMemo(() => {
    return multiPayerIds.reduce((sum, id) => {
      const n = Number(payerAmounts[id] || "0");
      return sum + (Number.isFinite(n) && n > 0 ? rupeesToPaise(n) : 0);
    }, 0);
  }, [multiPayerIds, payerAmounts]);

  async function handleConfirmDraft() {
    if (!draft || isClosed || draftTotalPaise <= 0) return;

    let payersPayload: { memberId: string; paidPaise: number }[] | null = null;
    let primaryPayerId = draftPayerId || members[0]?.id;

    if (multiPayer) {
      const validPayers = multiPayerIds
        .map((id) => ({
          memberId: id,
          paidPaise: rupeesToPaise(Number(payerAmounts[id] || "0")),
        }))
        .filter((p) => p.paidPaise > 0);

      if (validPayers.length === 0) {
        onToast("Select at least 1 payer and enter how much they paid.");
        return;
      }
      if (multiPayerSumPaise !== draftTotalPaise) {
        onToast(
          `Payers total (${fmt(multiPayerSumPaise)}) must equal bill (${fmt(
            draftTotalPaise
          )})!`
        );
        return;
      }
      payersPayload = validPayers;
      primaryPayerId = validPayers[0].memberId;
    }

    setSavingDraft(true);
    try {
      const eligibility = evaluateMemberEligibility(
        members.map((m) => ({
          id: m.id,
          displayName: m.display_name,
          joinedDate: m.joined_date,
          leftDate: m.left_date,
        })),
        draftDate,
        false
      );
      const eligibleIds = eligibility.filter((e) => e.eligible).map((e) => e.memberId);
      const targetIds = eligibleIds.length > 0 ? eligibleIds : members.map((m) => m.id);
      const splits = computeEqualSplit(draftTotalPaise, targetIds);

      const { error } = await supabase.rpc("create_expense_with_splits", {
        p_trip_id: trip.id,
        p_title: draft.title.trim(),
        p_amount_paise: draftTotalPaise,
        p_category: draft.category,
        p_expense_date: draftDate,
        p_paid_by_member_id: primaryPayerId,
        p_split_type: "equal",
        p_is_fixed_upfront: false,
        p_payment_mode: draft.paymentMode,
        p_splits: splits,
        p_payers: payersPayload,
      });

      if (error) throw error;

      onToast(
        `Saved "${draft.title}" (${fmt(draftTotalPaise)}) • 100% private local math!`
      );
      setDraft(null);
      setVoiceText("");
      setMultiPayer(false);
      await onExpenseCreated();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to save draft");
    } finally {
      setSavingDraft(false);
    }
  }

  return (
    <>
      <button
        data-tour="ws-buddy"
        onClick={() => setOpen(true)}
        className="fixed bottom-5 right-5 z-40 nb-btn bg-[#7c3aed] text-white px-4 py-3 rounded-full inline-flex items-center gap-2 text-sm shadow-[4px_4px_0px_#1e293b]"
      >
        <Bot className="w-4 h-4" />
        Ask Buddy ✨
      </button>

      {open && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex justify-end">
          <div className="w-full max-w-md bg-[#fffbf5] h-full border-l-2 border-slate-900 flex flex-col">
            <div className="p-4 border-b-2 border-slate-900 bg-violet-100 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-[#7c3aed] text-white flex items-center justify-center border-2 border-slate-900">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-black text-base leading-tight">Buddy AI</h2>
                  <p className="text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1">
                    <Lock className="w-3 h-3 text-emerald-700" /> Zero-Penny External Leak Guarantee
                  </p>
                </div>
              </div>
              <button
                onClick={() => setOpen(false)}
                className="p-1.5 rounded-lg border-2 border-slate-900 bg-white hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-200 grid grid-cols-2 gap-2">
              <button
                onClick={() => setMode("safety")}
                className={`py-2 px-3 rounded-xl text-xs font-extrabold border-2 border-slate-900 inline-flex items-center justify-center gap-1.5 ${
                  mode === "safety" ? "bg-[#7c3aed] text-white" : "bg-white"
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5" /> Route Safety
              </button>
              <button
                onClick={() => setMode("expense")}
                className={`py-2 px-3 rounded-xl text-xs font-extrabold border-2 border-slate-900 inline-flex items-center justify-center gap-1.5 ${
                  mode === "expense" ? "bg-[#ff6b35] text-white" : "bg-white"
                }`}
              >
                <Receipt className="w-3.5 h-3.5" /> Expense Draft
              </button>
            </div>

            <div className="p-4 flex-1 overflow-y-auto space-y-4">
              {mode === "safety" ? (
                <>
                  <div className="space-y-2">
                    <label className="block text-xs font-extrabold">
                      Quick Check Any Stop in This Trip:
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {stops.map((s) => (
                        <button
                          key={s.id}
                          onClick={() => runSafetyCheck(s.name, travelMonth)}
                          className="text-xs font-bold px-2.5 py-1 rounded-full bg-white border-2 border-slate-900 hover:bg-violet-100"
                        >
                          📍 {s.name}
                        </button>
                      ))}
                      <button
                        onClick={() => runSafetyCheck("Kedarnath", 12)}
                        className="text-xs font-bold px-2.5 py-1 rounded-full bg-rose-100 text-rose-900 border-2 border-rose-500 hover:bg-rose-200"
                      >
                        ❄️ Test Kedarnath (Dec)
                      </button>
                    </div>
                  </div>

                  <div className="nb-card p-3 space-y-2.5">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="col-span-2">
                        <label className="block text-[11px] font-bold mb-1">
                          Location (Only City + Month sent)
                        </label>
                        <input
                          className="nb-input w-full text-sm"
                          value={locationInput}
                          onChange={(e) => setLocationInput(e.target.value)}
                          placeholder="e.g., Kedarnath, Leh, Goa"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold mb-1">Month</label>
                        <select
                          className="nb-input w-full text-xs font-bold"
                          value={travelMonth}
                          onChange={(e) => setTravelMonth(Number(e.target.value))}
                        >
                          {MONTH_NAMES.map((m, i) => (
                            <option key={m} value={i + 1}>
                              {m.slice(0, 3)}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <button
                      onClick={() => runSafetyCheck()}
                      disabled={safetyLoading}
                      className="nb-btn w-full bg-slate-900 text-white py-2 text-xs inline-flex items-center justify-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {safetyLoading ? "Checking..." : "Check Route Safety"}
                    </button>
                  </div>

                  {safetyErr && (
                    <div className="p-3 rounded-xl bg-rose-100 border-2 border-rose-600 text-xs font-bold text-rose-900">
                      {safetyErr}
                    </div>
                  )}

                  {advisory && (
                    <div
                      className={`nb-card p-4 space-y-3 ${
                        advisory.riskLevel === "high"
                          ? "bg-rose-50"
                          : advisory.riskLevel === "moderate"
                          ? "bg-amber-50"
                          : "bg-emerald-50"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {advisory.riskLevel === "low" ? (
                            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
                          ) : (
                            <ShieldAlert className="w-5 h-5 text-rose-600 shrink-0" />
                          )}
                          <div>
                            <p className="text-[11px] font-extrabold uppercase tracking-wide text-slate-600">
                              {advisory.location} • {MONTH_NAMES[advisory.month - 1]}
                            </p>
                            <h3 className="font-black text-sm">{advisory.headline}</h3>
                          </div>
                        </div>
                        <span
                          className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full border border-slate-900 ${
                            advisory.riskLevel === "high"
                              ? "bg-rose-500 text-white"
                              : advisory.riskLevel === "moderate"
                              ? "bg-amber-300 text-slate-900"
                              : "bg-emerald-400 text-slate-900"
                          }`}
                        >
                          {advisory.riskLevel} Risk
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        <p className="text-xs font-extrabold">Key Alerts:</p>
                        <ul className="list-disc pl-4 space-y-1 text-xs text-slate-800 font-medium">
                          {advisory.alerts.map((a, idx) => (
                            <li key={idx}>{a}</li>
                          ))}
                        </ul>
                      </div>

                      <div className="space-y-1.5">
                        <p className="text-xs font-extrabold">Buddy Tips:</p>
                        <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700">
                          {advisory.tips.map((t, idx) => (
                            <li key={idx}>{t}</li>
                          ))}
                        </ul>
                      </div>

                      <p className="text-[10px] text-slate-500 border-t border-slate-300 pt-2">
                        ⚠️ {advisory.disclaimer}
                      </p>
                    </div>
                  )}
                </>
              ) : (
                <>
                  {isClosed ? (
                    <div className="nb-card p-4 bg-slate-100 text-xs font-bold text-slate-700">
                      This trip is closed &amp; locked — new expense drafts are disabled.
                    </div>
                  ) : (
                    <>
                      <div className="nb-card p-3 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <label className="block text-xs font-extrabold">
                            Speak or type (e.g. &quot;Dinner 800 cash&quot;)
                          </label>
                          <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                            100% On-Device 🔒
                          </span>
                        </div>
                        <div className="flex gap-2">
                          <input
                            className="nb-input w-full text-sm"
                            placeholder="e.g., Biryani 800 upi"
                            value={voiceText}
                            onChange={(e) => handleVoiceTextChange(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleParseExpense();
                              }
                            }}
                          />
                          <button
                            type="button"
                            onClick={startPushToTalk}
                            title="Voice Input (Chrome/Edge)"
                            className={`nb-btn px-3 text-xs ${
                              listening
                                ? "bg-rose-600 text-white animate-pulse"
                                : "bg-violet-100 text-violet-900"
                            }`}
                          >
                            {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                          </button>
                        </div>

                        {micHint && (
                          <p className="text-[11px] font-semibold text-violet-800 bg-violet-50 border border-violet-300 rounded-lg px-2.5 py-1.5">
                            🎙️ {micHint}
                          </p>
                        )}

                        <button
                          onClick={() => handleParseExpense()}
                          disabled={!voiceText.trim()}
                          className="nb-btn w-full bg-[#ff6b35] text-white py-2 text-xs"
                        >
                          Create Private Expense Draft ✨
                        </button>
                      </div>

                      {parseErr && (
                        <div className="p-3 rounded-xl bg-rose-100 border-2 border-rose-600 text-xs font-bold text-rose-900">
                          {parseErr}
                        </div>
                      )}

                      {draft && (
                        <div className="nb-card p-4 bg-emerald-50 space-y-3">
                          <div className="flex items-center justify-between">
                            <h3 className="font-extrabold text-sm">
                              Review Draft (Live-Synced)
                            </h3>
                            <span className="text-[10px] font-bold bg-white px-2 py-0.5 rounded-full border border-slate-400">
                              Editable
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <div className="col-span-2">
                              <label className="block text-[11px] font-bold mb-0.5">Title</label>
                              <input
                                className="nb-input w-full text-xs font-bold"
                                value={draft.title}
                                onChange={(e) =>
                                  setDraft({ ...draft, title: e.target.value })
                                }
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-bold mb-0.5">
                                Total Bill ({currency})
                              </label>
                              <input
                                type="number"
                                step="0.01"
                                className="nb-input w-full text-xs font-mono font-bold"
                                value={draft.amountMajor}
                                onChange={(e) =>
                                  setDraft({
                                    ...draft,
                                    amountMajor: Number(e.target.value) || 0,
                                  })
                                }
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-bold mb-0.5">Date</label>
                              <input
                                type="date"
                                className="nb-input w-full text-xs"
                                value={draftDate}
                                onChange={(e) => setDraftDate(e.target.value)}
                              />
                            </div>
                            <div className="col-span-2">
                              <label className="block text-[11px] font-bold mb-0.5">Mode</label>
                              <select
                                className="nb-input w-full text-xs font-bold uppercase"
                                value={draft.paymentMode}
                                onChange={(e) =>
                                  setDraft({
                                    ...draft,
                                    paymentMode: e.target.value as PaymentMode,
                                  })
                                }
                              >
                                <option value="upi">UPI</option>
                                <option value="cash">Cash</option>
                              </select>
                            </div>
                          </div>

                          {/* Single vs Multi-Payer Switch */}
                          <div className="pt-2 border-t border-emerald-300 space-y-2">
                            <div className="flex items-center justify-between">
                              <label className="text-[11px] font-extrabold inline-flex items-center gap-1">
                                <Users className="w-3.5 h-3.5" /> Who Paid?
                              </label>
                              <button
                                type="button"
                                onClick={() => setMultiPayer((v) => !v)}
                                className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border border-slate-900 ${
                                  multiPayer
                                    ? "bg-[#7c3aed] text-white"
                                    : "bg-white text-slate-800"
                                }`}
                              >
                                {multiPayer ? "Multiple Payers ✓" : "+ Split Among Multiple Payers"}
                              </button>
                            </div>

                            {!multiPayer ? (
                              <select
                                className="nb-input w-full text-xs font-bold"
                                value={draftPayerId}
                                onChange={(e) => setDraftPayerId(e.target.value)}
                              >
                                {members.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.display_name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <div className="space-y-1.5 bg-white p-2.5 rounded-xl border-2 border-slate-900">
                                <div className="flex items-center justify-between text-[11px] font-mono font-bold">
                                  <span>Enter each payer&apos;s {currency}:</span>
                                  <span
                                    className={
                                      multiPayerSumPaise === draftTotalPaise
                                        ? "text-emerald-700"
                                        : "text-rose-600"
                                    }
                                  >
                                    {fmt(multiPayerSumPaise)} / {fmt(draftTotalPaise)}
                                  </span>
                                </div>
                                {members.map((m) => {
                                  const checked = multiPayerIds.includes(m.id);
                                  return (
                                    <div
                                      key={m.id}
                                      className="flex items-center justify-between gap-2 text-xs"
                                    >
                                      <label className="inline-flex items-center gap-1.5 font-bold cursor-pointer">
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={() => toggleMultiPayerMember(m.id)}
                                          className="w-3.5 h-3.5 accent-[#7c3aed]"
                                        />
                                        {m.display_name}
                                      </label>
                                      {checked && (
                                        <input
                                          type="number"
                                          min="0"
                                          step="0.01"
                                          placeholder="0"
                                          className="nb-input w-24 py-0.5 px-2 text-xs font-mono text-right"
                                          value={payerAmounts[m.id] || ""}
                                          onChange={(e) =>
                                            setPayerAmounts((prev) => ({
                                              ...prev,
                                              [m.id]: e.target.value,
                                            }))
                                          }
                                        />
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          <button
                            onClick={handleConfirmDraft}
                            disabled={
                              savingDraft ||
                              draftTotalPaise <= 0 ||
                              (multiPayer && multiPayerSumPaise !== draftTotalPaise)
                            }
                            className="nb-btn w-full bg-emerald-600 text-white py-2 text-xs inline-flex items-center justify-center gap-1.5"
                          >
                            <Check className="w-4 h-4" />
                            {savingDraft
                              ? "Saving..."
                              : `Confirm & Save ${fmt(draftTotalPaise)}`}
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}