"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Award,
  Check,
  CheckCircle2,
  Copy,
  Lock,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { createClient } from "@/lib/supabase/client";
import { formatINR } from "@/lib/math/split";
import { simplifyDebts, type MemberBalance } from "@/lib/math/settle";
import { TONE_COPY, type ToneMode } from "@/lib/copy/tone";
import TripReportCard from "@/components/TripReportCard";
import type { Expense, ExpenseCategory, Stop, Trip, TripMember } from "@/types/database";

const CATEGORY_META: Record<ExpenseCategory, { label: string; color: string }> = {
  stay: { label: "Stay", color: "#7c3aed" },
  food: { label: "Food", color: "#ff6b35" },
  transport: { label: "Transport", color: "#2563eb" },
  activities: { label: "Activities", color: "#10b981" },
  shopping: { label: "Shopping", color: "#f43f5e" },
  other: { label: "Other", color: "#64748b" },
};

interface SettleTabProps {
  trip: Trip;
  stops: Stop[];
  members: TripMember[];
  expenses: Expense[];
  balances: MemberBalance[];
  isAdmin: boolean;
  tone: ToneMode;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export default function SettleTab({
  trip,
  stops,
  members,
  expenses,
  balances,
  isAdmin,
  tone,
  onRefresh,
  onToast,
}: SettleTabProps) {
  const supabase = useMemo(() => createClient(), []);
  const copy = TONE_COPY[tone];
  const isClosed = trip.status === "closed";
  const paidStorageKey = `tripsplit_paid_${trip.id}`;

  const [closing, setClosing] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [justClosed, setJustClosed] = useState(false);
  const [markedDone, setMarkedDone] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Hydrate persisted "Mark Paid" state across refreshes
  useEffect(() => {
    try {
      const raw = localStorage.getItem(paidStorageKey);
      setMarkedDone(raw ? JSON.parse(raw) : {});
    } catch {
      setMarkedDone({});
    }
  }, [paidStorageKey]);

  function toggleMarkedPaid(key: string) {
    setMarkedDone((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try {
        localStorage.setItem(paidStorageKey, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }

  const memberMap = useMemo(() => {
    const map = new Map<string, TripMember>();
    members.forEach((m) => map.set(m.id, m));
    return map;
  }, [members]);

  const totalCostPaise = useMemo(
    () => expenses.reduce((sum, e) => sum + Number(e.amount_paise), 0),
    [expenses]
  );

  const perPersonAvgPaise = useMemo(
    () => (members.length > 0 ? Math.round(totalCostPaise / members.length) : 0),
    [totalCostPaise, members.length]
  );

  const rawDebtEdges = useMemo(() => {
    let count = 0;
    for (const exp of expenses) {
      for (const s of exp.expense_splits || []) {
        if (s.member_id !== exp.paid_by_member_id && Number(s.share_paise) > 0) {
          count++;
        }
      }
    }
    return count;
  }, [expenses]);

  const transfers = useMemo(() => {
    try {
      return simplifyDebts(balances);
    } catch {
      return [];
    }
  }, [balances]);

  const categoryData = useMemo(() => {
    const totals = new Map<ExpenseCategory, number>();
    for (const e of expenses) {
      totals.set(e.category, (totals.get(e.category) ?? 0) + Number(e.amount_paise));
    }
    return Array.from(totals.entries())
      .map(([cat, paise]) => ({
        category: cat,
        label: CATEGORY_META[cat]?.label || cat,
        color: CATEGORY_META[cat]?.color || "#64748b",
        amountPaise: paise,
        amountRupees: Number((paise / 100).toFixed(2)),
      }))
      .sort((a, b) => b.amountPaise - a.amountPaise);
  }, [expenses]);

  const dayWiseData = useMemo(() => {
    const totals = new Map<string, number>();
    for (const e of expenses) {
      totals.set(e.expense_date, (totals.get(e.expense_date) ?? 0) + Number(e.amount_paise));
    }
    return Array.from(totals.entries())
      .sort(([d1], [d2]) => d1.localeCompare(d2))
      .map(([date, paise]) => ({
        date,
        shortDate: date.slice(5),
        amountPaise: paise,
        amountRupees: Number((paise / 100).toFixed(2)),
      }));
  }, [expenses]);

  const paidVsConsumedData = useMemo(() => {
    return balances
      .map((b) => {
        const m = memberMap.get(b.memberId);
        if (!m) return null;
        return {
          memberId: b.memberId,
          name: m.display_name,
          paidPaise: b.paidPaise,
          consumedPaise: b.consumedPaise,
          netPaise: b.netPaise,
          paidRupees: Number((b.paidPaise / 100).toFixed(2)),
          consumedRupees: Number((b.consumedPaise / 100).toFixed(2)),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [balances, memberMap]);

  const awards = useMemo(() => {
    if (expenses.length === 0 || paidVsConsumedData.length === 0) return [];

    const topPayer = [...paidVsConsumedData].sort((a, b) => b.paidPaise - a.paidPaise)[0];
    const topConsumer = [...paidVsConsumedData].sort(
      (a, b) => b.consumedPaise - a.consumedPaise
    )[0];

    const payCount = new Map<string, number>();
    expenses.forEach((e) => {
      if (e.payers && e.payers.length > 0) {
        e.payers.forEach((p) =>
          payCount.set(p.memberId, (payCount.get(p.memberId) ?? 0) + 1)
        );
      } else {
        payCount.set(e.paid_by_member_id, (payCount.get(e.paid_by_member_id) ?? 0) + 1);
      }
    });
    const mostFrequentEntry = Array.from(payCount.entries()).sort((a, b) => b[1] - a[1])[0];
    const mostFrequentMember = mostFrequentEntry
      ? memberMap.get(mostFrequentEntry[0])
      : null;

    const list: { title: string; winner: string; detail: string }[] = [];
    if (topPayer && topPayer.paidPaise > 0) {
      list.push({
        title: copy.awards.topSpender,
        winner: topPayer.name,
        detail: `Paid ${formatINR(topPayer.paidPaise)} upfront`,
      });
    }
    if (topConsumer && topConsumer.consumedPaise > 0) {
      list.push({
        title: copy.awards.topConsumer,
        winner: topConsumer.name,
        detail: `Total share ${formatINR(topConsumer.consumedPaise)}`,
      });
    }
    if (mostFrequentMember && mostFrequentEntry) {
      list.push({
        title: copy.awards.mostTransactions,
        winner: mostFrequentMember.display_name,
        detail: `Paid ${mostFrequentEntry[1]} expense${mostFrequentEntry[1] > 1 ? "s" : ""}`,
      });
    }
    return list;
  }, [expenses, paidVsConsumedData, memberMap, copy]);

  async function handleCloseTrip() {
    if (!isAdmin || isClosed) return;
    setClosing(true);
    try {
      const { error } = await supabase
        .from("trips")
        .update({ status: "closed", version: trip.version + 1 })
        .eq("id", trip.id)
        .eq("status", "active");

      if (error) throw error;

      setConfirmClose(false);
      setJustClosed(true);
      onToast("Trip closed! Downloading your Final PDF Report... 🔒📄");
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to close trip");
    } finally {
      setClosing(false);
    }
  }

  async function handleCopyReminder(
    key: string,
    fromName: string,
    toName: string,
    amountPaise: number
  ) {
    const msg = copy.copyMsg(fromName, toName, formatINR(amountPaise), trip.name);
    await navigator.clipboard.writeText(msg);
    setCopiedKey(key);
    onToast("Copied payment reminder!");
    setTimeout(() => setCopiedKey(null), 2000);
  }

  return (
    <div className="space-y-5">
      {/* Status Banner + Close Trip Action */}
      <div
        className={`nb-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
          isClosed ? "bg-emerald-50" : "bg-amber-50"
        }`}
      >
        <div className="flex items-start gap-2.5">
          {isClosed ? (
            <Lock className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          ) : (
            <Sparkles className="w-5 h-5 text-[#ff6b35] shrink-0 mt-0.5" />
          )}
          <div>
            <h2 className="font-extrabold text-sm sm:text-base">
              {isClosed ? "Final Settlement Report (Locked)" : "Trip Settlement Preview"}
            </h2>
            <p className="text-xs text-slate-700 font-medium mt-0.5">
              {isClosed ? copy.closedBanner : copy.previewBanner}
            </p>
          </div>
        </div>

        {!isClosed && isAdmin && (
          <div className="shrink-0">
            {!confirmClose ? (
              <button
                onClick={() => setConfirmClose(true)}
                className="nb-btn bg-slate-900 text-white px-4 py-2 text-xs sm:text-sm inline-flex items-center gap-1.5"
              >
                <Lock className="w-4 h-4" />
                {copy.closeCta}
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  onClick={handleCloseTrip}
                  disabled={closing}
                  className="nb-btn bg-rose-600 text-white px-3.5 py-2 text-xs"
                >
                  {closing ? "Locking..." : "Confirm Lock & Download PDF"}
                </button>
                <button
                  onClick={() => setConfirmClose(false)}
                  className="text-xs font-bold underline text-slate-600 px-2"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* AUTO-GENERATED FINAL REPORT */}
      {isClosed && (
        <TripReportCard
          trip={trip}
          stops={stops}
          members={members}
          expenses={expenses}
          balances={balances}
          transfers={transfers}
          autoDownloadOnMount={justClosed}
        />
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="nb-card p-4">
          <p className="text-xs font-bold text-slate-500 uppercase">Total Trip Cost</p>
          <p className="text-2xl font-black font-mono mt-1 text-slate-900">
            {formatINR(totalCostPaise)}
          </p>
          <p className="text-[11px] font-semibold text-slate-600 mt-1">
            Across {expenses.length} expense{expenses.length === 1 ? "" : "s"}
          </p>
        </div>

        <div className="nb-card p-4">
          <p className="text-xs font-bold text-slate-500 uppercase">Avg Per Person</p>
          <p className="text-2xl font-black font-mono mt-1 text-[#ff6b35]">
            {formatINR(perPersonAvgPaise)}
          </p>
          <p className="text-[11px] font-semibold text-slate-600 mt-1">
            {members.length} member{members.length === 1 ? "" : "s"} (late joiners pay actual share)
          </p>
        </div>

        <div className="nb-card p-4 bg-violet-50/60">
          <p className="text-xs font-bold text-violet-700 uppercase">Optimal Transfers</p>
          <p className="text-2xl font-black font-mono mt-1 text-violet-900">
            {transfers.length}{" "}
            <span className="text-xs font-sans font-bold text-slate-600">
              {rawDebtEdges > transfers.length
                ? `(down from ${rawDebtEdges} split IOUs!)`
                : "payments"}
            </span>
          </p>
          <p className="text-[11px] font-semibold text-violet-800 mt-1">
            Exact Bitmask DP debt simplification
          </p>
        </div>
      </div>

      {/* Minimized Settlement Plan */}
      <div className="nb-card p-4 sm:p-5 space-y-3">
        <div>
          <h3 className="text-lg font-extrabold">{copy.settlementTitle}</h3>
          <p className="text-xs text-slate-600 font-medium">{copy.settlementSubtitle}</p>
        </div>

        {transfers.length === 0 ? (
          <div className="rounded-xl border-2 border-emerald-600 bg-emerald-50 p-5 text-center font-extrabold text-emerald-800 text-sm">
            {copy.allSettled}
          </div>
        ) : (
          <div className="space-y-2.5">
            {transfers.map((t) => {
              const fromName = memberMap.get(t.fromMemberId)?.display_name || "Member";
              const toName = memberMap.get(t.toMemberId)?.display_name || "Member";
              const key = `${t.fromMemberId}-${t.toMemberId}`;
              const done = Boolean(markedDone[key]);

              return (
                <div
                  key={key}
                  className={`rounded-xl border-2 border-slate-900 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition ${
                    done ? "bg-emerald-50 opacity-75" : "bg-white"
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 font-extrabold text-sm sm:text-base">
                      <span className="px-2.5 py-0.5 rounded-lg bg-rose-100 text-rose-800 border border-rose-400">
                        {fromName}
                      </span>
                      <ArrowRight className="w-4 h-4 text-slate-500" />
                      <span className="px-2.5 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-400">
                        {toName}
                      </span>
                      <span className="font-mono font-black text-lg ml-1">
                        {formatINR(t.amountPaise)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 font-semibold">
                      {copy.payLine(fromName, toName, formatINR(t.amountPaise))}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() =>
                        handleCopyReminder(key, fromName, toName, t.amountPaise)
                      }
                      className="nb-btn bg-amber-100 px-3 py-1.5 text-xs inline-flex items-center gap-1"
                    >
                      {copiedKey === key ? (
                        <Check className="w-3.5 h-3.5 text-emerald-700" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      Copy Text
                    </button>

                    <button
                      onClick={() => toggleMarkedPaid(key)}
                      className={`nb-btn px-3 py-1.5 text-xs inline-flex items-center gap-1 ${
                        done
                          ? "bg-emerald-500 text-white"
                          : "bg-white text-slate-800"
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {done ? "Paid ✓" : "Mark Paid"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Charts Section */}
      {expenses.length > 0 && (
        <>
          <div className="grid md:grid-cols-2 gap-5">
            <div className="nb-card p-4 space-y-2">
              <h3 className="font-extrabold text-sm">Category-wise Breakdown 🍩</h3>
              <div className="w-full h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={categoryData}
                      dataKey="amountRupees"
                      nameKey="label"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={86}
                      paddingAngle={3}
                      stroke="#1e293b"
                      strokeWidth={2}
                    >
                      {categoryData.map((entry) => (
                        <Cell key={entry.category} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val) => formatINR(Math.round(Number(val ?? 0) * 100))}
                    />
                    <Legend wrapperStyle={{ fontSize: "12px", fontWeight: 700 }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="nb-card p-4 space-y-2">
              <h3 className="font-extrabold text-sm flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4 text-[#ff6b35]" /> Day-wise Spending Trend 📅
              </h3>
              <div className="w-full h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dayWiseData} margin={{ top: 10, right: 10, left: 0, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" />
                    <XAxis dataKey="shortDate" tick={{ fontSize: 12, fontWeight: 700 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip
                      formatter={(val) => formatINR(Math.round(Number(val ?? 0) * 100))}
                      labelFormatter={(label) => `Date: ${label}`}
                    />
                    <Bar
                      dataKey="amountRupees"
                      name="Spent (₹)"
                      fill="#ff6b35"
                      stroke="#1e293b"
                      strokeWidth={2}
                      radius={[6, 6, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          <div className="nb-card p-4 space-y-4">
            <div>
              <h3 className="font-extrabold text-base">
                Who Paid vs. Actual Consumption ⚖️
              </h3>
              <p className="text-xs text-slate-600">
                Exact comparison proving late-joiner &amp; multi-payer fairness
              </p>
            </div>

            <div className="w-full h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={paidVsConsumedData}
                  margin={{ top: 10, right: 10, left: 0, bottom: 5 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#cbd5e1" />
                  <XAxis dataKey="name" tick={{ fontSize: 12, fontWeight: 700 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip
                    formatter={(val) => formatINR(Math.round(Number(val ?? 0) * 100))}
                  />
                  <Legend wrapperStyle={{ fontSize: "12px", fontWeight: 700 }} />
                  <Bar
                    dataKey="paidRupees"
                    name="Paid (₹)"
                    fill="#10b981"
                    stroke="#1e293b"
                    strokeWidth={2}
                    radius={[6, 6, 0, 0]}
                  />
                  <Bar
                    dataKey="consumedRupees"
                    name="Consumed (₹)"
                    fill="#7c3aed"
                    stroke="#1e293b"
                    strokeWidth={2}
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm border-collapse">
                <thead>
                  <tr className="border-b-2 border-slate-900 text-left">
                    <th className="py-2 pr-3 font-extrabold">Member</th>
                    <th className="py-2 px-3 font-extrabold text-right">Paid</th>
                    <th className="py-2 px-3 font-extrabold text-right">Consumed</th>
                    <th className="py-2 pl-3 font-extrabold text-right">Net Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {paidVsConsumedData.map((row) => (
                    <tr key={row.memberId} className="border-b border-slate-200">
                      <td className="py-2 pr-3 font-bold">{row.name}</td>
                      <td className="py-2 px-3 font-mono text-right">
                        {formatINR(row.paidPaise)}
                      </td>
                      <td className="py-2 px-3 font-mono text-right">
                        {formatINR(row.consumedPaise)}
                      </td>
                      <td
                        className={`py-2 pl-3 font-mono font-black text-right ${
                          row.netPaise > 0
                            ? "text-emerald-700"
                            : row.netPaise < 0
                            ? "text-rose-600"
                            : "text-slate-500"
                        }`}
                      >
                        {row.netPaise > 0 ? "+" : ""}
                        {formatINR(row.netPaise)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {awards.length > 0 && (
            <div className="grid sm:grid-cols-3 gap-3">
              {awards.map((a) => (
                <div
                  key={a.title}
                  className="nb-card p-3.5 bg-gradient-to-br from-amber-50 to-orange-50 flex items-start gap-2.5"
                >
                  <Award className="w-5 h-5 text-[#ff6b35] shrink-0 mt-0.5" />
                  <div>
                    <p className="text-[11px] font-extrabold uppercase text-slate-600">
                      {a.title}
                    </p>
                    <p className="font-black text-sm mt-0.5">{a.winner}</p>
                    <p className="text-xs text-slate-600 font-semibold">{a.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}