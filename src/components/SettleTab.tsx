"use client";

import { useMemo, useState } from "react";
import {
  ArrowRight,
  Award,
  Check,
  CheckCircle2,
  Copy,
  Lock,
  RotateCcw,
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
import {
  formatMoney,
  getTripCurrency,
  type TripSettlement,
} from "@/lib/math/currency";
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

interface PaidVsConsumedRow {
  memberId: string;
  name: string;
  paidPaise: number;
  consumedPaise: number;
  netPaise: number;
  paidMajor: number;
  consumedMajor: number;
}

function computeAwards(
  expenses: Expense[],
  paidVsConsumedData: PaidVsConsumedRow[],
  memberMap: Map<string, TripMember>,
  copy: (typeof TONE_COPY)[ToneMode],
  currency: string
): { title: string; winner: string; detail: string }[] {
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
      detail: `Paid ${formatMoney(topPayer.paidPaise, currency)} upfront`,
    });
  }
  if (topConsumer && topConsumer.consumedPaise > 0) {
    list.push({
      title: copy.awards.topConsumer,
      winner: topConsumer.name,
      detail: `Total share ${formatMoney(topConsumer.consumedPaise, currency)}`,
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
}

interface SettleTabProps {
  trip: Trip;
  stops: Stop[];
  members: TripMember[];
  expenses: Expense[];
  balances: MemberBalance[];
  settlements: TripSettlement[];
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
  settlements,
  isAdmin,
  tone,
  onRefresh,
  onToast,
}: SettleTabProps) {
  const supabase = useMemo(() => createClient(), []);
  const copy = TONE_COPY[tone];
  const isClosed = trip.status === "closed";
  const currency = getTripCurrency(trip);
  const fmt = (paise: number) => formatMoney(paise, currency);

  const [closing, setClosing] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [justClosed, setJustClosed] = useState(false);
  const [recordingKey, setRecordingKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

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
        amountMajor: Number((paise / 100).toFixed(2)),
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
        amountMajor: Number((paise / 100).toFixed(2)),
      }));
  }, [expenses]);

  const paidVsConsumedData = useMemo<PaidVsConsumedRow[]>(() => {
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
          paidMajor: Number((b.paidPaise / 100).toFixed(2)),
          consumedMajor: Number((b.consumedPaise / 100).toFixed(2)),
        };
      })
      .filter((x): x is PaidVsConsumedRow => x !== null);
  }, [balances, memberMap]);

  const awards = computeAwards(
    expenses,
    paidVsConsumedData,
    memberMap,
    copy,
    currency
  );

  async function handleRecordPaid(
    key: string,
    fromMemberId: string,
    toMemberId: string,
    amountPaise: number
  ) {
    setRecordingKey(key);
    try {
      const { error } = await supabase.from("trip_settlements").insert({
        trip_id: trip.id,
        from_member_id: fromMemberId,
        to_member_id: toMemberId,
        amount_paise: amountPaise,
      });
      if (error) throw error;

      const fromName = memberMap.get(fromMemberId)?.display_name || "Member";
      const toName = memberMap.get(toMemberId)?.display_name || "Member";
      onToast(
        `Recorded ${fromName} → ${toName} (${fmt(amountPaise)})! Expenses & balances updated ✅`
      );
      await onRefresh();
    } catch (err) {
      onToast(
        err instanceof Error
          ? err.message
          : "Could not record payment — ensure 02_complete_migrations.sql was run!"
      );
    } finally {
      setRecordingKey(null);
    }
  }

  async function handleUndoSettlement(s: TripSettlement) {
    const { error } = await supabase.from("trip_settlements").delete().eq("id", s.id);
    if (error) {
      onToast(error.message);
      return;
    }
    onToast("Settlement payment undone — pending transfer restored!");
    await onRefresh();
  }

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
    const msg = copy.copyMsg(fromName, toName, fmt(amountPaise), trip.name);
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
            {fmt(totalCostPaise)}
          </p>
          <p className="text-[11px] font-semibold text-slate-600 mt-1">
            Across {expenses.length} expense{expenses.length === 1 ? "" : "s"} ({currency})
          </p>
        </div>

        <div className="nb-card p-4">
          <p className="text-xs font-bold text-slate-500 uppercase">Avg Per Person</p>
          <p className="text-2xl font-black font-mono mt-1 text-[#ff6b35]">
            {fmt(perPersonAvgPaise)}
          </p>
          <p className="text-[11px] font-semibold text-slate-600 mt-1">
            {members.length} member{members.length === 1 ? "" : "s"} (late joiners pay actual share)
          </p>
        </div>

        <div className="nb-card p-4 bg-violet-50/60">
          <p className="text-xs font-bold text-violet-700 uppercase">Remaining Transfers</p>
          <p className="text-2xl font-black font-mono mt-1 text-violet-900">
            {transfers.length}{" "}
            <span className="text-xs font-sans font-bold text-slate-600">
              {rawDebtEdges > transfers.length
                ? `(down from ${rawDebtEdges} split IOUs!)`
                : "pending"}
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
          <p className="text-xs text-slate-600 font-medium">
            {copy.settlementSubtitle} — clicking <strong>Mark Paid</strong> saves to DB and updates balances &amp; green ticks in Expenses!
          </p>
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

              return (
                <div
                  key={key}
                  className="rounded-xl border-2 border-slate-900 p-3.5 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3"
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
                        {fmt(t.amountPaise)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 font-semibold">
                      {copy.payLine(fromName, toName, fmt(t.amountPaise))}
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
                      disabled={recordingKey === key}
                      onClick={() =>
                        handleRecordPaid(key, t.fromMemberId, t.toMemberId, t.amountPaise)
                      }
                      className="nb-btn bg-emerald-600 text-white px-3 py-1.5 text-xs inline-flex items-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {recordingKey === key ? "Saving..." : "Mark Paid ✓"}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Completed Settlements Log */}
        {settlements.length > 0 && (
          <div className="pt-3 border-t-2 border-slate-200 space-y-2">
            <h4 className="text-xs font-black uppercase text-emerald-800">
              Completed Payments ({settlements.length}) ✅
            </h4>
            <div className="space-y-1.5">
              {settlements.map((s) => {
                const fromName = memberMap.get(s.from_member_id)?.display_name || "Member";
                const toName = memberMap.get(s.to_member_id)?.display_name || "Member";
                return (
                  <div
                    key={s.id}
                    className="rounded-xl border border-emerald-500 bg-emerald-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-bold text-emerald-950">
                      ✅ <strong>{fromName}</strong> paid <strong>{toName}</strong>{" "}
                      <span className="font-mono font-black">{fmt(s.amount_paise)}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleUndoSettlement(s)}
                      className="text-[11px] font-bold text-slate-700 hover:text-rose-700 inline-flex items-center gap-1 underline"
                    >
                      <RotateCcw className="w-3 h-3" /> Undo
                    </button>
                  </div>
                );
              })}
            </div>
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
                      dataKey="amountMajor"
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
                      formatter={(val) => fmt(Math.round(Number(val ?? 0) * 100))}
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
                      formatter={(val) => fmt(Math.round(Number(val ?? 0) * 100))}
                      labelFormatter={(label) => `Date: ${label}`}
                    />
                    <Bar
                      dataKey="amountMajor"
                      name={`Spent (${currency})`}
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
                Exact comparison proving late-joiner &amp; multi-payer fairness (Net Balance reflects recorded settlements)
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
                    formatter={(val) => fmt(Math.round(Number(val ?? 0) * 100))}
                  />
                  <Legend wrapperStyle={{ fontSize: "12px", fontWeight: 700 }} />
                  <Bar
                    dataKey="paidMajor"
                    name={`Paid (${currency})`}
                    fill="#10b981"
                    stroke="#1e293b"
                    strokeWidth={2}
                    radius={[6, 6, 0, 0]}
                  />
                  <Bar
                    dataKey="consumedMajor"
                    name={`Consumed (${currency})`}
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
                    <th className="py-2 pl-3 font-extrabold text-right">Remaining Net</th>
                  </tr>
                </thead>
                <tbody>
                  {paidVsConsumedData.map((row) => (
                    <tr key={row.memberId} className="border-b border-slate-200">
                      <td className="py-2 pr-3 font-bold">{row.name}</td>
                      <td className="py-2 px-3 font-mono text-right">
                        {fmt(row.paidPaise)}
                      </td>
                      <td className="py-2 px-3 font-mono text-right">
                        {fmt(row.consumedPaise)}
                      </td>
                      <td
                        className={`py-2 pl-3 font-mono font-black text-right ${
                          row.netPaise > 0
                            ? "text-emerald-700"
                            : row.netPaise < 0
                            ? "text-rose-600"
                            : "text-emerald-700"
                        }`}
                      >
                        {row.netPaise > 0 ? "+" : ""}
                        {fmt(row.netPaise)}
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