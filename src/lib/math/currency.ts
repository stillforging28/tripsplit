import type { MemberBalance } from "./settle";

export interface TripSettlement {
  id: string;
  trip_id: string;
  from_member_id: string;
  to_member_id: string;
  amount_paise: number;
  recorded_by: string | null;
  created_at: string;
}

export function getTripCurrency(
  trip: { currency?: string; base_currency?: string } | null | undefined
): string {
  return (trip?.base_currency || trip?.currency || "INR").toUpperCase();
}

export function formatMoney(subunits: number, currency = "INR"): string {
  const code = (currency || "INR").toUpperCase();
  const isNeg = subunits < 0;
  const absVal = Math.abs(subunits) / 100;
  const hasDecimals = Math.abs(subunits) % 100 !== 0;

  try {
    const formatted = new Intl.NumberFormat(code === "INR" ? "en-IN" : "en-US", {
      style: "currency",
      currency: code,
      minimumFractionDigits: hasDecimals ? 2 : 0,
      maximumFractionDigits: 2,
    }).format(absVal);
    return isNeg ? `-${formatted}` : formatted;
  } catch {
    return `${isNeg ? "-" : ""}${code} ${absVal.toFixed(hasDecimals ? 2 : 0)}`;
  }
}

/**
 * Applies recorded settlement transfers onto raw expense balances.
 * Keeps paidPaise & consumedPaise intact for spending charts,
 * while reducing netPaise (remaining dues) cleanly with zero-sum invariant preserved.
 */
export function applySettlements(
  rawBalances: MemberBalance[],
  settlements: TripSettlement[]
): MemberBalance[] {
  const map = new Map<string, MemberBalance>();
  for (const b of rawBalances) {
    map.set(b.memberId, { ...b });
  }

  for (const s of settlements) {
    const amt = Math.round(Number(s.amount_paise) || 0);
    if (amt <= 0) continue;
    const from = map.get(s.from_member_id);
    const to = map.get(s.to_member_id);
    if (from && to) {
      from.netPaise += amt;
      to.netPaise -= amt;
    }
  }

  return Array.from(map.values());
}