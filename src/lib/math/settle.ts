import { SplitShare } from "./split";

export interface PayerShare {
  memberId: string;
  paidPaise: number;
}

export interface ExpenseRecord {
  id: string;
  amountPaise: number;
  paidByMemberId: string;
  payers?: PayerShare[] | null;
  splits: SplitShare[];
}

export interface MemberBalance {
  memberId: string;
  paidPaise: number;
  consumedPaise: number;
  netPaise: number; // > 0 creditor (is owed), < 0 debtor (owes)
}

export interface SettlementTransfer {
  fromMemberId: string;
  toMemberId: string;
  amountPaise: number;
}

export function computeBalances(
  memberIds: string[],
  expenses: ExpenseRecord[]
): MemberBalance[] {
  const paid = new Map<string, number>();
  const consumed = new Map<string, number>();

  for (const id of memberIds) {
    paid.set(id, 0);
    consumed.set(id, 0);
  }

  for (const exp of expenses) {
    const splitSum = exp.splits.reduce((acc, s) => acc + s.sharePaise, 0);
    if (splitSum !== exp.amountPaise) {
      throw new Error(
        `Expense ${exp.id} splits (${splitSum}) != amount (${exp.amountPaise})`
      );
    }

    if (exp.payers && exp.payers.length > 0) {
      const payerSum = exp.payers.reduce((acc, p) => acc + p.paidPaise, 0);
      if (payerSum !== exp.amountPaise) {
        throw new Error(
          `Expense ${exp.id} payers (${payerSum}) != amount (${exp.amountPaise})`
        );
      }
      for (const p of exp.payers) {
        if (p.paidPaise > 0) {
          paid.set(p.memberId, (paid.get(p.memberId) ?? 0) + p.paidPaise);
        }
      }
    } else {
      paid.set(
        exp.paidByMemberId,
        (paid.get(exp.paidByMemberId) ?? 0) + exp.amountPaise
      );
    }

    for (const s of exp.splits) {
      consumed.set(s.memberId, (consumed.get(s.memberId) ?? 0) + s.sharePaise);
    }
  }

  const allIds = Array.from(
    new Set([...memberIds, ...paid.keys(), ...consumed.keys()])
  ).sort();

  return allIds.map((memberId) => {
    const p = paid.get(memberId) ?? 0;
    const c = consumed.get(memberId) ?? 0;
    return {
      memberId,
      paidPaise: p,
      consumedPaise: c,
      netPaise: p - c,
    };
  });
}

function greedySettle(
  items: { memberId: string; netPaise: number }[]
): SettlementTransfer[] {
  const debtors = items
    .filter((x) => x.netPaise < 0)
    .map((x) => ({ memberId: x.memberId, amt: -x.netPaise }))
    .sort((a, b) => b.amt - a.amt || a.memberId.localeCompare(b.memberId));

  const creditors = items
    .filter((x) => x.netPaise > 0)
    .map((x) => ({ memberId: x.memberId, amt: x.netPaise }))
    .sort((a, b) => b.amt - a.amt || a.memberId.localeCompare(b.memberId));

  const transfers: SettlementTransfer[] = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const transferAmt = Math.min(debtors[i].amt, creditors[j].amt);
    if (transferAmt > 0) {
      transfers.push({
        fromMemberId: debtors[i].memberId,
        toMemberId: creditors[j].memberId,
        amountPaise: transferAmt,
      });
    }
    debtors[i].amt -= transferAmt;
    creditors[j].amt -= transferAmt;
    if (debtors[i].amt === 0) i++;
    if (creditors[j].amt === 0) j++;
  }

  return transfers;
}

/**
 * Exact minimum transactions via Bitmask DP (N <= 12) + Greedy fallback (N > 12).
 */
export function simplifyDebts(balances: MemberBalance[]): SettlementTransfer[] {
  const nonZero = balances
    .filter((b) => b.netPaise !== 0)
    .map((b) => ({ memberId: b.memberId, netPaise: b.netPaise }));

  if (nonZero.length <= 1) return [];

  const totalCheck = nonZero.reduce((acc, x) => acc + x.netPaise, 0);
  if (totalCheck !== 0) {
    throw new Error(`Balances do not sum to zero (drift: ${totalCheck} paise)`);
  }

  const n = nonZero.length;
  if (n > 12) {
    return greedySettle(nonZero);
  }

  const totalMasks = 1 << n;
  const subsetSum = new Float64Array(totalMasks);
  const dp = new Int8Array(totalMasks);
  const parentSub = new Int32Array(totalMasks);

  for (let mask = 1; mask < totalMasks; mask++) {
    const lsb = mask & -mask;
    const bitIdx = Math.clz32(lsb) ^ 31;
    subsetSum[mask] = subsetSum[mask ^ lsb] + nonZero[bitIdx].netPaise;
  }

  for (let mask = 1; mask < totalMasks; mask++) {
    if (subsetSum[mask] !== 0) continue;

    dp[mask] = 1;
    parentSub[mask] = mask;

    for (let sub = (mask - 1) & mask; sub > 0; sub = (sub - 1) & mask) {
      if (subsetSum[sub] === 0) {
        const comp = mask ^ sub;
        if (dp[sub] + dp[comp] > dp[mask]) {
          dp[mask] = dp[sub] + dp[comp];
          parentSub[mask] = sub;
        }
      }
    }
  }

  const partitions: number[] = [];
  const stack: number[] = [totalMasks - 1];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    const sub = parentSub[cur];
    if (sub === cur) {
      partitions.push(cur);
    } else {
      stack.push(sub);
      stack.push(cur ^ sub);
    }
  }

  const transfers: SettlementTransfer[] = [];
  for (const mask of partitions) {
    const group: { memberId: string; netPaise: number }[] = [];
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i)) group.push(nonZero[i]);
    }
    transfers.push(...greedySettle(group));
  }

  return transfers;
}