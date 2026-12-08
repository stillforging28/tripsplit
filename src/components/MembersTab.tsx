"use client";

import { useMemo, useState } from "react";
import { UserPlus, Wallet, Calendar, Shield } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { formatMoney, getTripCurrency } from "@/lib/math/currency";
import type { MemberBalance } from "@/lib/math/settle";
import type { Trip, TripMember } from "@/types/database";

function sanitizeIntegerInput(raw: string): string {
  return raw.replace(/[^0-9]/g, "");
}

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

interface MembersTabProps {
  trip: Trip;
  members: TripMember[];
  balances: MemberBalance[];
  currentUserId: string | null;
  isAdmin: boolean;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export default function MembersTab({
  trip,
  members,
  balances,
  currentUserId,
  isAdmin,
  onRefresh,
  onToast,
}: MembersTabProps) {
  const supabase = useMemo(() => createClient(), []);
  const isClosed = trip.status === "closed";
  const currency = getTripCurrency(trip);
  const fmt = (paise: number) => formatMoney(paise, currency);

  const balanceMap = useMemo(() => {
    const map = new Map<string, MemberBalance>();
    balances.forEach((b) => map.set(b.memberId, b));
    return map;
  }, [balances]);

  const myMember = useMemo(
    () => members.find((m) => m.user_id === currentUserId) || members[0],
    [members, currentUserId]
  );

  // Derived from myMember + draft overrides (zero setState-in-effect!)
  const [upiDraft, setUpiDraft] = useState<string | null>(null);
  const [cashDraft, setCashDraft] = useState<string | null>(null);
  const [savingBudget, setSavingBudget] = useState(false);

  const myUpi =
    upiDraft ??
    (myMember ? String(Math.round(Number(myMember.budget_upi_paise || 0) / 100)) : "0");
  const myCash =
    cashDraft ??
    (myMember ? String(Math.round(Number(myMember.budget_cash_paise || 0) / 100)) : "0");

  // Add Friend Manually (defaults to today clamped inside trip dates)
  const [newName, setNewName] = useState("");
  const [newJoinDate, setNewJoinDate] = useState(() =>
    getClampedToday(trip.start_date, trip.end_date)
  );
  const [addingFriend, setAddingFriend] = useState(false);

  async function handleSaveMyBudget(e: React.FormEvent) {
    e.preventDefault();
    if (isClosed) return;
    setSavingBudget(true);

    const upiMajor = Math.max(0, parseInt(sanitizeIntegerInput(myUpi) || "0", 10));
    const cashMajor = Math.max(0, parseInt(sanitizeIntegerInput(myCash) || "0", 10));

    try {
      const { error } = await supabase.rpc("update_my_budget", {
        p_trip_id: trip.id,
        p_upi_paise: upiMajor * 100,
        p_cash_paise: cashMajor * 100,
      });
      if (error) throw error;
      setUpiDraft(null);
      setCashDraft(null);
      onToast(
        `Updated your pool: UPI ${fmt(upiMajor * 100)} • Cash ${fmt(cashMajor * 100)}!`
      );
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to update budget");
    } finally {
      setSavingBudget(false);
    }
  }

  async function handleAddManualMember(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim() || !isAdmin || isClosed) return;
    setAddingFriend(true);
    try {
      const { error } = await supabase.rpc("add_manual_member", {
        p_trip_id: trip.id,
        p_display_name: newName.trim(),
        p_joined_date: newJoinDate,
      });
      if (error) throw error;
      onToast(`Added "${newName.trim()}" to the squad!`);
      setNewName("");
      setNewJoinDate(getClampedToday(trip.start_date, trip.end_date));
      await onRefresh();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Failed to add member");
    } finally {
      setAddingFriend(false);
    }
  }

  async function handleDateChange(
    memberId: string,
    field: "joined_date" | "left_date",
    value: string | null
  ) {
    if (!isAdmin || isClosed) return;
    const { error } = await supabase
      .from("trip_members")
      .update({ [field]: value || null })
      .eq("id", memberId);

    if (error) {
      onToast(error.message);
      return;
    }
    onToast(`Updated member ${field === "joined_date" ? "join" : "leave"} date!`);
    await onRefresh();
  }

  return (
    <div className="space-y-5">
      <div className="grid md:grid-cols-2 gap-4">
        {myMember && !isClosed && (
          <form onSubmit={handleSaveMyBudget} className="nb-card p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Wallet className="w-4 h-4 text-[#ff6b35]" />
              <h3 className="font-extrabold text-sm">
                My Planned Budget ({myMember.display_name})
              </h3>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold mb-1">
                  UPI Budget ({currency})
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  className="nb-input w-full text-sm font-mono font-bold"
                  value={myUpi}
                  onChange={(e) => setUpiDraft(sanitizeIntegerInput(e.target.value))}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">
                  Cash Budget ({currency})
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  className="nb-input w-full text-sm font-mono font-bold"
                  value={myCash}
                  onChange={(e) => setCashDraft(sanitizeIntegerInput(e.target.value))}
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={savingBudget}
              className="nb-btn bg-slate-900 text-white px-4 py-1.5 text-xs"
            >
              {savingBudget ? "Saving..." : "Update My Pool"}
            </button>
          </form>
        )}

        {isAdmin && !isClosed && (
          <form onSubmit={handleAddManualMember} className="nb-card p-4 space-y-3 bg-amber-50/50">
            <div className="flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-emerald-600" />
              <h3 className="font-extrabold text-sm">Add Friend Manually (Admin)</h3>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold mb-1">Friend&apos;s Name</label>
                <input
                  className="nb-input w-full text-sm"
                  placeholder="e.g., Rahul"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold mb-1">Joined Date</label>
                <input
                  type="date"
                  className="nb-input w-full text-xs"
                  value={newJoinDate}
                  onChange={(e) => setNewJoinDate(e.target.value)}
                  required
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={addingFriend}
              className="nb-btn bg-emerald-500 text-white px-4 py-1.5 text-xs"
            >
              {addingFriend ? "Adding..." : "+ Add to Squad"}
            </button>
          </form>
        )}
      </div>

      <div className="nb-card p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-extrabold text-base">Trip Squad ({members.length}) 👥</h2>
          {isAdmin && !isClosed && (
            <span className="text-[11px] font-bold text-slate-600 inline-flex items-center gap-1">
              <Shield className="w-3.5 h-3.5 text-violet-600" /> Admin can edit Join/Leave dates
            </span>
          )}
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          {members.map((m) => {
            const bal = balanceMap.get(m.id);
            const net = bal?.netPaise ?? 0;

            return (
              <div
                key={m.id}
                className="border-2 border-slate-900 rounded-xl p-3.5 bg-white space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <p className="font-extrabold text-sm">{m.display_name}</p>
                      <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-amber-100 border border-slate-900">
                        {m.role}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 font-semibold mt-0.5">
                      Pool: UPI {fmt(m.budget_upi_paise)} • Cash {fmt(m.budget_cash_paise)}
                    </p>
                  </div>

                  <span
                    className={`text-sm font-black font-mono ${
                      net > 0
                        ? "text-emerald-700"
                        : net < 0
                        ? "text-rose-600"
                        : "text-emerald-700"
                    }`}
                  >
                    {net > 0 ? "+" : ""}
                    {fmt(net)}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 text-xs">
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 flex items-center gap-1 mb-0.5">
                      <Calendar className="w-3 h-3" /> Joined Date
                    </label>
                    {isAdmin && !isClosed ? (
                      <input
                        type="date"
                        className="nb-input w-full py-1 px-2 text-xs"
                        value={m.joined_date}
                        onChange={(e) =>
                          handleDateChange(m.id, "joined_date", e.target.value)
                        }
                      />
                    ) : (
                      <p className="font-mono font-bold">{m.joined_date}</p>
                    )}
                  </div>

                  <div>
                    <label className="text-[10px] font-bold text-slate-500 flex items-center justify-between mb-0.5">
                      <span>Left Date</span>
                      {isAdmin && !isClosed && m.left_date && (
                        <button
                          type="button"
                          onClick={() => handleDateChange(m.id, "left_date", null)}
                          className="text-rose-600 underline text-[10px]"
                        >
                          Clear
                        </button>
                      )}
                    </label>
                    {isAdmin && !isClosed ? (
                      <input
                        type="date"
                        className="nb-input w-full py-1 px-2 text-xs"
                        value={m.left_date || ""}
                        onChange={(e) =>
                          handleDateChange(m.id, "left_date", e.target.value || null)
                        }
                      />
                    ) : (
                      <p className="font-mono font-bold">
                        {m.left_date || "Active"}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}