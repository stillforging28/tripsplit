"use client";

import { useMemo, useState } from "react";
import {
  Plus,
  Receipt,
  Trash2,
  Wallet,
  ShieldCheck,
  AlertTriangle,
  Lock,
  Users,
  Info,
  Edit3,
  CheckCircle2,
  RotateCcw,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  computeEqualSplit,
  evaluateMemberEligibility,
  rupeesToPaise,
  validateExactSplit,
} from "@/lib/math/split";
import {
  formatMoney,
  getTripCurrency,
  type TripSettlement,
} from "@/lib/math/currency";
import type { MemberBalance } from "@/lib/math/settle";
import type {
  Expense,
  ExpenseCategory,
  PaymentMode,
  SplitType,
  Trip,
  TripMember,
} from "@/types/database";

const CATEGORIES: { value: ExpenseCategory; label: string; emoji: string }[] = [
  { value: "food", label: "Food", emoji: "🍛" },
  { value: "stay", label: "Stay", emoji: "🏨" },
  { value: "transport", label: "Transport", emoji: "🚕" },
  { value: "activities", label: "Activities", emoji: "🎟️" },
  { value: "shopping", label: "Shopping", emoji: "🛍️" },
  { value: "other", label: "Other", emoji: "📦" },
];

function getLocalTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getClampedToday(startDate: string, endDate: string): string {
  const today = getLocalTodayISO();
  if (startDate && today < startDate) return startDate;
  if (endDate && today > endDate) return endDate;
  return today;
}

function formatNameList(names: string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

function buildExpenseExplanation(
  exp: Expense,
  memberMap: Map<string, TripMember>,
  paidHereMap: Map<string, number>,
  excludedMembers: TripMember[],
  currency: string
): { mainLine: string; excludedLine: string | null } {
  const fmt = (p: number) => formatMoney(p, currency);
  const splits = exp.expense_splits || [];
  const total = Number(exp.amount_paise);
  const hasMultiPayers = Array.isArray(exp.payers) && exp.payers.length > 0;

  const shareHereMap = new Map<string, number>();
  splits.forEach((s) => shareHereMap.set(s.member_id, Number(s.share_paise)));

  const involvedIds = Array.from(
    new Set([...paidHereMap.keys(), ...shareHereMap.keys()])
  );

  const creditors: { name: string; amt: number }[] = [];
  const debtors: { name: string; amt: number }[] = [];

  for (const id of involvedIds) {
    const net = (paidHereMap.get(id) ?? 0) - (shareHereMap.get(id) ?? 0);
    const name = memberMap.get(id)?.display_name || "Member";
    if (net > 0) creditors.push({ name, amt: net });
    else if (net < 0) debtors.push({ name, amt: -net });
  }

  let mainLine = "";

  if (!hasMultiPayers) {
    const payerName = memberMap.get(exp.paid_by_member_id)?.display_name || "Member";
    const payerShare = shareHereMap.get(exp.paid_by_member_id) ?? 0;
    const getsBack = total - payerShare;

    if (debtors.length === 0) {
      mainLine = `${payerName} paid ${fmt(total)} for their own share only — no one else owes anything here.`;
    } else {
      const allDebtorsEqual = debtors.every((d) => d.amt === debtors[0].amt);
      const owesPart = allDebtorsEqual
        ? `${formatNameList(debtors.map((d) => d.name))} ${
            debtors.length === 1 ? "owes" : "owe"
          } ${fmt(debtors[0].amt)}${debtors.length > 1 ? " each" : ""}`
        : debtors.map((d) => `${d.name} owes ${fmt(d.amt)}`).join(", ");

      const ownPart =
        payerShare > 0
          ? `own share ${fmt(payerShare)}`
          : "not in this split";

      mainLine = `${payerName} paid ${fmt(total)} (${ownPart}), so ${payerName} gets back ${fmt(
        getsBack
      )} — ${owesPart}.`;
    }
  } else {
    const credText =
      creditors.length > 0
        ? creditors.map((c) => `${c.name} gets back ${fmt(c.amt)}`).join(", ")
        : "Everyone covered their own share";
    const debtText =
      debtors.length > 0
        ? ` • ${debtors.map((d) => `${d.name} owes ${fmt(d.amt)}`).join(", ")}`
        : "";
    mainLine = `Multi-payer bill of ${fmt(total)}: ${credText}${debtText}.`;
  }

  const excludedLine =
    excludedMembers.length > 0
      ? `${formatNameList(excludedMembers.map((m) => m.display_name))} ${
          excludedMembers.length === 1 ? "wasn't" : "weren't"
        } part of this split (${fmt(0)} charged).`
      : null;

  return { mainLine, excludedLine };
}

interface ExpensesTabProps {
  trip: Trip;
  members: TripMember[];
  expenses: Expense[];
  balances: MemberBalance[];
  settlements: TripSettlement[];
  currentUserId: string | null;
  isAdmin: boolean;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export default function ExpensesTab({
  trip,
  members,
  expenses,
  balances,
  settlements,
  currentUserId,
  isAdmin,
  onRefresh,
  onToast,
}: ExpensesTabProps) {
  const supabase = useMemo(() => createClient(), []);
  const isClosed = trip.status === "closed";
  const currency = getTripCurrency(trip);
  const fmt = (paise: number) => formatMoney(paise, currency);

  const memberMap = useMemo(() => {
    const m = new Map<string, TripMember>();
    members.forEach((x) => m.set(x.id, x));
    return m;
  }, [members]);

  const balanceMap = useMemo(() => {
    const map = new Map<string, MemberBalance>();
    balances.forEach((b) => map.set(b.memberId, b));
    return map;
  }, [balances]);

  const myMember = useMemo(
    () => members.find((m) => m.user_id === currentUserId) || members[0],
    [members, currentUserId]
  );

  const poolStats = useMemo(() => {
    const totalUpiBudget = members.reduce((s, m) => s + Number(m.budget_upi_paise || 0), 0);
    const totalCashBudget = members.reduce((s, m) => s + Number(m.budget_cash_paise || 0), 0);
    const totalPool = totalUpiBudget + totalCashBudget;

    const spentUpi = expenses
      .filter((e) => e.payment_mode === "upi")
      .reduce((s, e) => s + Number(e.amount_paise), 0);
    const spentCash = expenses
      .filter((e) => e.payment_mode === "cash")
      .reduce((s, e) => s + Number(e.amount_paise), 0);
    const totalSpent = spentUpi + spentCash;

    const reserve15 = Math.round(totalPool * 0.15);
    const safeSpendable = Math.max(0, totalPool - reserve15);
    const pctUsed = totalPool > 0 ? Math.min(100, Math.round((totalSpent / totalPool) * 100)) : 0;

    return {
      totalUpiBudget,
      totalCashBudget,
      totalPool,
      spentUpi,
      spentCash,
      totalSpent,
      reserve15,
      safeSpendable,
      pctUsed,
      dippingIntoBuffer: totalPool > 0 && totalSpent > safeSpendable,
    };
  }, [members, expenses]);

  // Add / Edit Expense Form State
  const [formOpen, setFormOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [title, setTitle] = useState("");
  const [amountStr, setAmountStr] = useState("");
  const [category, setCategory] = useState<ExpenseCategory>("food");
  const [expenseDate, setExpenseDate] = useState(() =>
    getClampedToday(trip.start_date, trip.end_date)
  );

  const [multiPayer, setMultiPayer] = useState(false);
  const [paidById, setPaidById] = useState("");
  const [multiPayerIds, setMultiPayerIds] = useState<string[]>([]);
  const [payerAmounts, setPayerAmounts] = useState<Record<string, string>>({});

  const [paymentMode, setPaymentMode] = useState<PaymentMode>("upi");
  const [isFixedUpfront, setIsFixedUpfront] = useState(false);
  const [splitType, setSplitType] = useState<SplitType>("equal");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exactInputs, setExactInputs] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  const eligibilityList = useMemo(
    () =>
      evaluateMemberEligibility(
        members.map((m) => ({
          id: m.id,
          displayName: m.display_name,
          joinedDate: m.joined_date,
          leftDate: m.left_date,
        })),
        expenseDate,
        isFixedUpfront
      ),
    [members, expenseDate, isFixedUpfront]
  );

  function computeEligibleIdsFor(dateVal: string, upfrontVal: boolean): string[] {
    return evaluateMemberEligibility(
      members.map((m) => ({
        id: m.id,
        displayName: m.display_name,
        joinedDate: m.joined_date,
        leftDate: m.left_date,
      })),
      dateVal,
      upfrontVal
    )
      .filter((e) => e.eligible)
      .map((e) => e.memberId);
  }

  function openAddModal() {
    const defDate = getClampedToday(trip.start_date, trip.end_date);
    setEditingExpense(null);
    setTitle("");
    setAmountStr("");
    setCategory("food");
    setExpenseDate(defDate);
    setPaidById(myMember?.id || members[0]?.id || "");
    setMultiPayer(false);
    setMultiPayerIds([]);
    setPayerAmounts({});
    setPaymentMode("upi");
    setIsFixedUpfront(false);
    setSplitType("equal");
    setExactInputs({});
    setSelectedIds(computeEligibleIdsFor(defDate, false));
    setFormOpen(true);
  }

  function openEditModal(exp: Expense) {
    setEditingExpense(exp);
    setTitle(exp.title);
    setAmountStr(String(Number(exp.amount_paise) / 100));
    setCategory(exp.category);
    setExpenseDate(exp.expense_date);
    setPaymentMode(exp.payment_mode);
    setIsFixedUpfront(exp.is_fixed_upfront);
    setSplitType(exp.split_type);

    const hasMulti = Array.isArray(exp.payers) && exp.payers.length > 0;
    setMultiPayer(hasMulti);
    if (hasMulti) {
      setMultiPayerIds(exp.payers!.map((p) => p.memberId));
      const pMap: Record<string, string> = {};
      exp.payers!.forEach((p) => {
        pMap[p.memberId] = String(Number(p.paidPaise) / 100);
      });
      setPayerAmounts(pMap);
      setPaidById(exp.paid_by_member_id);
    } else {
      setPaidById(exp.paid_by_member_id);
      setMultiPayerIds([]);
      setPayerAmounts({});
    }

    const splits = exp.expense_splits || [];
    setSelectedIds(splits.map((s) => s.member_id));
    const exMap: Record<string, string> = {};
    splits.forEach((s) => {
      exMap[s.member_id] = String(Number(s.share_paise) / 100);
    });
    setExactInputs(exMap);
    setFormOpen(true);
  }

  function handleDateInputChange(nextDate: string) {
    setExpenseDate(nextDate);
    if (!editingExpense) {
      setSelectedIds(computeEligibleIdsFor(nextDate, isFixedUpfront));
    }
  }

  function handleUpfrontToggle(nextUpfront: boolean) {
    setIsFixedUpfront(nextUpfront);
    if (!editingExpense) {
      setSelectedIds(computeEligibleIdsFor(expenseDate, nextUpfront));
    }
  }

  function toggleParticipant(memberId: string, eligible: boolean) {
    if (!eligible && !isAdmin) return;
    setSelectedIds((prev) =>
      prev.includes(memberId)
        ? prev.filter((id) => id !== memberId)
        : [...prev, memberId]
    );
  }

  function toggleMultiPayer(memberId: string) {
    setMultiPayerIds((prev) =>
      prev.includes(memberId)
        ? prev.filter((id) => id !== memberId)
        : [...prev, memberId]
    );
  }

  const parsedTotalPaise = useMemo(() => {
    const n = Number(amountStr);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return rupeesToPaise(n);
  }, [amountStr]);

  const exactSumPaise = useMemo(() => {
    return selectedIds.reduce((sum, id) => {
      const val = Number(exactInputs[id] || "0");
      return sum + (Number.isFinite(val) && val > 0 ? rupeesToPaise(val) : 0);
    }, 0);
  }, [selectedIds, exactInputs]);

  const multiPayerSumPaise = useMemo(() => {
    return multiPayerIds.reduce((sum, id) => {
      const val = Number(payerAmounts[id] || "0");
      return sum + (Number.isFinite(val) && val > 0 ? rupeesToPaise(val) : 0);
    }, 0);
  }, [multiPayerIds, payerAmounts]);

  async function handleSaveExpense(e: React.FormEvent) {
    e.preventDefault();
    if (isClosed) return;

    if (!title.trim() || parsedTotalPaise <= 0) {
      onToast("Enter a valid title and amount > 0");
      return;
    }

    let payersPayload: { memberId: string; paidPaise: number }[] | null = null;
    let primaryPayerId = paidById;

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
      if (multiPayerSumPaise !== parsedTotalPaise) {
        onToast(
          `Payers total (${fmt(multiPayerSumPaise)}) must equal bill (${fmt(
            parsedTotalPaise
          )})!`
        );
        return;
      }
      payersPayload = validPayers;
      primaryPayerId = validPayers[0].memberId;
    } else if (!primaryPayerId) {
      onToast("Select who paid for this expense");
      return;
    }

    if (selectedIds.length === 0) {
      onToast("Select at least 1 person to split with");
      return;
    }

    let splits;
    try {
      if (splitType === "equal") {
        splits = computeEqualSplit(parsedTotalPaise, selectedIds);
      } else {
        const rawShares = selectedIds.map((id) => ({
          memberId: id,
          sharePaise: rupeesToPaise(Number(exactInputs[id] || "0")),
        }));
        splits = validateExactSplit(parsedTotalPaise, rawShares);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Invalid split amounts");
      return;
    }

    setSaving(true);
    try {
      if (editingExpense) {
        const { error } = await supabase.rpc("update_expense_with_splits", {
          p_expense_id: editingExpense.id,
          p_trip_id: trip.id,
          p_title: title.trim(),
          p_amount_paise: parsedTotalPaise,
          p_category: category,
          p_expense_date: expenseDate,
          p_paid_by_member_id: primaryPayerId,
          p_split_type: splitType,
          p_is_fixed_upfront: isFixedUpfront,
          p_payment_mode: paymentMode,
          p_splits: splits,
          p_payers: payersPayload,
        });
        if (error) throw error;
        onToast(`Updated "${title.trim()}" (${fmt(parsedTotalPaise)})!`);
      } else {
        const { error } = await supabase.rpc("create_expense_with_splits", {
          p_trip_id: trip.id,
          p_title: title.trim(),
          p_amount_paise: parsedTotalPaise,
          p_category: category,
          p_expense_date: expenseDate,
          p_paid_by_member_id: primaryPayerId,
          p_split_type: splitType,
          p_is_fixed_upfront: isFixedUpfront,
          p_payment_mode: paymentMode,
          p_splits: splits,
          p_payers: payersPayload,
        });
        if (error) throw error;
        onToast(`Added "${title.trim()}" (${fmt(parsedTotalPaise)})!`);
      }

      setFormOpen(false);
      setEditingExpense(null);
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to save expense");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteExpense(exp: Expense) {
    if (isClosed) return;
    const { error } = await supabase.from("expenses").delete().eq("id", exp.id);
    if (error) {
      onToast(error.message);
      return;
    }
    onToast(`Deleted "${exp.title}"`);
    await onRefresh();
  }

  async function handleUndoSettlement(s: TripSettlement) {
    const { error } = await supabase.from("trip_settlements").delete().eq("id", s.id);
    if (error) {
      onToast(error.message);
      return;
    }
    onToast("Undid settlement payment — balances restored!");
    await onRefresh();
  }

  return (
    <div className="space-y-5">
      {/* 1. Live Running Net Balances Strip (Auto-updated when Mark Paid is ticked!) */}
      <div className="nb-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-base font-extrabold">Live Net Balances ⚖️</h2>
            <p className="text-xs text-slate-600">
              Remaining balance after expenses &amp; recorded settlements (Green = gets back • Red = owes)
            </p>
          </div>
          {!isClosed && (
            <button
              onClick={openAddModal}
              className="nb-btn bg-[#ff6b35] text-white px-3.5 py-2 text-sm inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> Add Expense
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {balances.map((b) => {
            const m = memberMap.get(b.memberId);
            if (!m) return null;
            const isPos = b.netPaise > 0;
            const isNeg = b.netPaise < 0;
            return (
              <div
                key={b.memberId}
                className={`rounded-xl border-2 border-slate-900 p-2.5 space-y-0.5 ${
                  isPos
                    ? "bg-emerald-50"
                    : isNeg
                    ? "bg-rose-50"
                    : "bg-emerald-50/40"
                }`}
              >
                <p className="text-xs font-extrabold truncate">{m.display_name}</p>
                <p
                  className={`text-base font-black font-mono ${
                    isPos
                      ? "text-emerald-700"
                      : isNeg
                      ? "text-rose-600"
                      : "text-emerald-700"
                  }`}
                >
                  {isPos ? "+" : ""}
                  {fmt(b.netPaise)}
                </p>
                <p className="text-[10px] text-slate-600 font-semibold leading-tight">
                  Paid {fmt(b.paidPaise)} − Share {fmt(b.consumedPaise)}
                </p>
                <p
                  className={`text-[10px] font-extrabold ${
                    isPos
                      ? "text-emerald-700"
                      : isNeg
                      ? "text-rose-600"
                      : "text-emerald-700"
                  }`}
                >
                  {isPos
                    ? `Gets back ${fmt(b.netPaise)}`
                    : isNeg
                    ? `Still owes ${fmt(-b.netPaise)}`
                    : "All settled ✓"}
                </p>
              </div>
            );
          })}
        </div>

        {/* Recorded Settlements Strip (Synced live from Settle & Report!) */}
        {settlements.length > 0 && (
          <div className="mt-3 pt-3 border-t border-slate-200 space-y-1.5">
            <p className="text-[11px] font-extrabold text-emerald-800 inline-flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" /> Settlements Marked Paid ({settlements.length}):
            </p>
            <div className="flex flex-wrap gap-2">
              {settlements.map((s) => {
                const fromName = memberMap.get(s.from_member_id)?.display_name || "Member";
                const toName = memberMap.get(s.to_member_id)?.display_name || "Member";
                return (
                  <span
                    key={s.id}
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold bg-emerald-100 text-emerald-950 border border-emerald-500 px-2.5 py-1 rounded-full"
                  >
                    ✅ {fromName} paid {toName} {fmt(s.amount_paise)}
                    <button
                      type="button"
                      title="Undo this settlement payment"
                      onClick={() => handleUndoSettlement(s)}
                      className="text-emerald-800 hover:text-rose-700 ml-0.5"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 2. Cash + UPI Group Planning Pool */}
      <div className="nb-card p-4 bg-amber-50/50 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wallet className="w-4 h-4 text-[#ff6b35]" />
            <h3 className="text-sm font-extrabold">
              Cash + UPI Group Pool{" "}
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white border border-slate-400 text-slate-600 ml-1">
                Planning Heuristic
              </span>
            </h3>
          </div>
          <span className="text-xs font-mono font-extrabold">
            Spent {fmt(poolStats.totalSpent)} / Pool {fmt(poolStats.totalPool)}
          </span>
        </div>

        <div className="w-full h-3.5 bg-white border-2 border-slate-900 rounded-full overflow-hidden relative">
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-slate-900 z-10"
            style={{ left: "85%" }}
            title="15% Emergency Buffer Line"
          />
          <div
            className={`h-full transition-all ${
              poolStats.dippingIntoBuffer ? "bg-rose-500" : "bg-emerald-500"
            }`}
            style={{ width: `${poolStats.pctUsed}%` }}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-700">
          <span>
            UPI: {fmt(poolStats.spentUpi)} / {fmt(poolStats.totalUpiBudget)} •
            Cash: {fmt(poolStats.spentCash)} / {fmt(poolStats.totalCashBudget)}
          </span>
          {poolStats.totalPool === 0 ? (
            <span className="text-slate-500">
              Set your Cash/UPI budget in the Members tab!
            </span>
          ) : poolStats.dippingIntoBuffer ? (
            <span className="text-rose-700 font-extrabold inline-flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" /> Dipping into 15% emergency buffer ({fmt(poolStats.reserve15)})!
            </span>
          ) : (
            <span className="text-emerald-700 font-bold inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" /> 15% Buffer intact ({fmt(poolStats.reserve15)} safe)
            </span>
          )}
        </div>
      </div>

      {/* 3. Add / Edit Expense Form */}
      {formOpen && !isClosed && (
        <form onSubmit={handleSaveExpense} className="nb-card p-4 bg-white space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-extrabold text-base">
              {editingExpense ? `Edit Expense: ${editingExpense.title} ✏️` : "Add Shared Expense 💸"}
            </h3>
            <button
              type="button"
              onClick={() => {
                setFormOpen(false);
                setEditingExpense(null);
              }}
              className="text-xs font-bold underline text-slate-600"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold mb-1">
                Total Bill ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                className="nb-input w-full text-base font-mono font-bold"
                placeholder="800"
                value={amountStr}
                onChange={(e) => setAmountStr(e.target.value)}
                required
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold mb-1">What was it for?</label>
              <input
                className="nb-input w-full text-sm"
                placeholder="e.g., Biryani Dinner, Jaipur Hotel, Auto..."
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold mb-1.5">Category</label>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => setCategory(c.value)}
                  className={`px-3 py-1 rounded-full text-xs font-extrabold border-2 border-slate-900 ${
                    category === c.value
                      ? "bg-[#ff6b35] text-white"
                      : "bg-amber-50 text-slate-800 hover:bg-orange-100"
                  }`}
                >
                  {c.emoji} {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold mb-1">Expense Date</label>
              <input
                type="date"
                className="nb-input w-full text-sm"
                value={expenseDate}
                onChange={(e) => handleDateInputChange(e.target.value)}
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold mb-1">Payment Mode</label>
              <div className="grid grid-cols-2 gap-1.5">
                {(["upi", "cash"] as PaymentMode[]).map((pm) => (
                  <button
                    key={pm}
                    type="button"
                    onClick={() => setPaymentMode(pm)}
                    className={`py-2 rounded-lg text-xs font-extrabold uppercase border-2 border-slate-900 ${
                      paymentMode === pm ? "bg-slate-900 text-white" : "bg-white"
                    }`}
                  >
                    {pm}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Single vs Multi-Payer Section */}
          <div className="p-3 rounded-xl bg-violet-50/70 border-2 border-slate-900 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-extrabold inline-flex items-center gap-1.5">
                <Users className="w-4 h-4 text-[#7c3aed]" /> Who Paid the Bill?
              </label>
              <button
                type="button"
                onClick={() => setMultiPayer((v) => !v)}
                className={`text-[11px] font-extrabold px-2.5 py-1 rounded-full border-2 border-slate-900 ${
                  multiPayer ? "bg-[#7c3aed] text-white" : "bg-white text-slate-900"
                }`}
              >
                {multiPayer ? "Multiple Payers Active ✓" : "+ Multiple People Paid"}
              </button>
            </div>

            {!multiPayer ? (
              <select
                className="nb-input w-full text-sm font-bold"
                value={paidById}
                onChange={(e) => setPaidById(e.target.value)}
                required
              >
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name}
                  </option>
                ))}
              </select>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-mono font-bold">
                  <span className="text-slate-600">Select payers &amp; exact amount paid:</span>
                  <span
                    className={
                      multiPayerSumPaise === parsedTotalPaise && parsedTotalPaise > 0
                        ? "text-emerald-700"
                        : "text-rose-600"
                    }
                  >
                    {fmt(multiPayerSumPaise)} / {fmt(parsedTotalPaise)}
                  </span>
                </div>
                <div className="grid sm:grid-cols-2 gap-2">
                  {members.map((m) => {
                    const checked = multiPayerIds.includes(m.id);
                    return (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-2 bg-white p-2 rounded-lg border border-slate-300"
                      >
                        <label className="inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleMultiPayer(m.id)}
                            className="w-4 h-4 accent-[#7c3aed]"
                          />
                          {m.display_name}
                        </label>
                        {checked && (
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            placeholder="0"
                            className="nb-input w-24 py-1 text-xs font-mono text-right"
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
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-200">
            <label className="inline-flex items-center gap-2 text-xs font-bold cursor-pointer">
              <input
                type="checkbox"
                checked={isFixedUpfront}
                onChange={(e) => handleUpfrontToggle(e.target.checked)}
                className="w-4 h-4 accent-[#ff6b35]"
              />
              Upfront Fixed Cost (hotel/tickets — uses explicit list below)
            </label>

            <div className="inline-flex rounded-lg border-2 border-slate-900 overflow-hidden">
              {(["equal", "exact"] as SplitType[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setSplitType(st)}
                  className={`px-3 py-1 text-xs font-extrabold capitalize ${
                    splitType === st ? "bg-[#7c3aed] text-white" : "bg-white"
                  }`}
                >
                  {st} Split
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-extrabold">
                Split Among ({selectedIds.length} selected)
              </label>
              {splitType === "exact" && parsedTotalPaise > 0 && (
                <span
                  className={`text-xs font-mono font-extrabold ${
                    exactSumPaise === parsedTotalPaise
                      ? "text-emerald-700"
                      : "text-rose-600"
                  }`}
                >
                  Assigned: {fmt(exactSumPaise)} / {fmt(parsedTotalPaise)}
                </span>
              )}
            </div>

            <div className="grid sm:grid-cols-2 gap-2">
              {eligibilityList.map((item) => {
                const checked = selectedIds.includes(item.memberId);
                const lockedOut = !item.eligible && !isAdmin;
                return (
                  <div
                    key={item.memberId}
                    className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border-2 ${
                      checked
                        ? "border-slate-900 bg-emerald-50/70"
                        : "border-slate-300 bg-slate-50"
                    }`}
                  >
                    <label
                      className={`flex items-center gap-2 text-xs font-bold ${
                        lockedOut ? "opacity-60 cursor-not-allowed" : "cursor-pointer"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={lockedOut}
                        onChange={() => toggleParticipant(item.memberId, item.eligible)}
                        className="w-4 h-4 accent-emerald-600"
                      />
                      <span>{item.displayName}</span>
                      {item.excludedTag && (
                        <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-200 text-amber-950 border border-amber-500">
                          {item.excludedTag}
                          {isAdmin && checked ? " • Admin Override" : ""}
                        </span>
                      )}
                    </label>

                    {splitType === "exact" && checked && (
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0"
                        className="nb-input w-24 py-1 text-xs font-mono text-right"
                        value={exactInputs[item.memberId] || ""}
                        onChange={(e) =>
                          setExactInputs((prev) => ({
                            ...prev,
                            [item.memberId]: e.target.value,
                          }))
                        }
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="nb-btn bg-emerald-500 text-white px-5 py-2 text-sm"
            >
              {saving
                ? "Saving..."
                : editingExpense
                ? "Update Expense ✓"
                : "Save Expense ✓"}
            </button>
          </div>
        </form>
      )}

      {/* 4. Expenses Feed (with Green Tick Settled Indicator!) */}
      <div className="space-y-3">
        {expenses.length === 0 ? (
          <div className="nb-card p-8 text-center text-slate-600">
            <Receipt className="w-8 h-8 mx-auto mb-2 text-[#ff6b35]" />
            <p className="font-bold">No expenses logged yet!</p>
            <p className="text-xs mt-1">
              Click &quot;Add Expense&quot; above — supports single &amp; multi-payer bills!
            </p>
          </div>
        ) : (
          expenses.map((exp) => {
            const payer = memberMap.get(exp.paid_by_member_id);
            const cat = CATEGORIES.find((c) => c.value === exp.category);
            const canModify =
              !isClosed && (isAdmin || exp.created_by === currentUserId);
            const splits = exp.expense_splits || [];
            const hasMultiPayers = Array.isArray(exp.payers) && exp.payers.length > 0;

            const paidHereMap = new Map<string, number>();
            if (hasMultiPayers) {
              exp.payers!.forEach((p) =>
                paidHereMap.set(
                  p.memberId,
                  (paidHereMap.get(p.memberId) ?? 0) + Number(p.paidPaise)
                )
              );
            } else {
              paidHereMap.set(exp.paid_by_member_id, Number(exp.amount_paise));
            }

            // Check if every debtor on this expense is now settled (live netPaise >= 0)
            const debtorsOnExpense = splits.filter(
              (s) => (paidHereMap.get(s.member_id) ?? 0) < Number(s.share_paise)
            );
            const isExpenseFullySettled =
              debtorsOnExpense.length === 0 ||
              debtorsOnExpense.every(
                (s) => (balanceMap.get(s.member_id)?.netPaise ?? 0) >= 0
              );

            const splitIds = new Set(splits.map((s) => s.member_id));
            const excludedMembers = members.filter((m) => !splitIds.has(m.id));
            const { mainLine, excludedLine } = buildExpenseExplanation(
              exp,
              memberMap,
              paidHereMap,
              excludedMembers,
              currency
            );

            return (
              <div
                key={exp.id}
                className={`nb-card p-3.5 space-y-2.5 transition ${
                  isExpenseFullySettled ? "bg-emerald-50/40 border-emerald-700" : ""
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-extrabold">
                        {cat?.emoji} {exp.title}
                      </span>

                      {isExpenseFullySettled && (
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-600 text-white border border-slate-900 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" /> Settled
                        </span>
                      )}

                      <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-slate-100 border border-slate-400">
                        {exp.payment_mode}
                      </span>
                      {hasMultiPayers && (
                        <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-violet-100 text-violet-900 border border-violet-400">
                          Multi-Payer
                        </span>
                      )}
                      {exp.is_fixed_upfront && (
                        <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-400 inline-flex items-center gap-0.5">
                          <Lock className="w-2.5 h-2.5" /> Fixed Upfront
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-600 font-semibold">
                      Paid by{" "}
                      <strong>
                        {hasMultiPayers
                          ? exp.payers!
                              .map(
                                (p) =>
                                  `${memberMap.get(p.memberId)?.display_name || "?"} (${fmt(
                                    p.paidPaise
                                  )})`
                              )
                              .join(" + ")
                          : payer?.display_name || "Member"}
                      </strong>{" "}
                      • {exp.expense_date} • {exp.split_type === "equal" ? "Equal" : "Exact"} split
                    </p>

                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {splits.map((s) => {
                        const name = memberMap.get(s.member_id)?.display_name || "?";
                        const share = Number(s.share_paise);
                        const paidHere = paidHereMap.get(s.member_id) ?? 0;
                        const coveredOwn = paidHere >= share;
                        const memberClearedDues =
                          (balanceMap.get(s.member_id)?.netPaise ?? 0) >= 0;
                        const partialShortfall =
                          paidHere > 0 && paidHere < share ? share - paidHere : 0;

                        const isGreen = coveredOwn || memberClearedDues;

                        return (
                          <span
                            key={s.id}
                            className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-md border ${
                              isGreen
                                ? "bg-emerald-50 text-emerald-900 border-emerald-400"
                                : "bg-amber-50 text-amber-950 border-amber-400"
                            }`}
                          >
                            {name}: {fmt(share)}{" "}
                            <span className="font-sans font-extrabold">
                              {coveredOwn
                                ? "(Own share ✓)"
                                : memberClearedDues
                                ? "(Paid ✓)"
                                : partialShortfall > 0
                                ? `(Owes ${fmt(partialShortfall)})`
                                : "(Owes)"}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                    <span className="text-lg font-black font-mono mr-1">
                      {fmt(exp.amount_paise)}
                    </span>
                    {canModify && (
                      <>
                        <button
                          title="Edit Expense"
                          onClick={() => openEditModal(exp)}
                          className="p-1.5 rounded-lg border border-slate-300 hover:bg-amber-100"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          title="Delete Expense"
                          onClick={() => handleDeleteExpense(exp)}
                          className="p-1.5 rounded-lg border border-slate-300 hover:bg-rose-100 text-rose-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 flex items-start gap-2 text-[11px] text-slate-700 leading-relaxed">
                  <Info className="w-3.5 h-3.5 text-[#7c3aed] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-slate-800">{mainLine}</p>
                    {excludedLine && (
                      <p className="text-slate-500 font-medium mt-0.5">{excludedLine}</p>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}