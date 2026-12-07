export interface MemberWindow {
  id: string;
  displayName: string;
  joinedDate: string;      // YYYY-MM-DD
  leftDate: string | null; // YYYY-MM-DD
}

export interface MemberEligibility {
  memberId: string;
  displayName: string;
  eligible: boolean;
  excludedTag: string | null;
}

export interface SplitShare {
  memberId: string;
  sharePaise: number;
}

export function rupeesToPaise(amountRupees: number): number {
  if (!Number.isFinite(amountRupees) || amountRupees < 0) {
    throw new Error("Amount must be a non-negative finite number");
  }
  return Math.round(amountRupees * 100);
}

export function paiseToRupees(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${sign}${rupees}.${rem.toString().padStart(2, "0")}`;
}

export function formatINR(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(paise));
  const rupees = abs / 100;
  return `${sign}₹${rupees.toLocaleString("en-IN", {
    minimumFractionDigits: abs % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * Pure YYYY-MM-DD date comparison (no timezone bugs).
 * - Upfront fixed costs bind to creator's explicit participant list.
 * - Regular expenses auto-exclude late joiners & early leavers (Admin can override in UI).
 */
export function evaluateMemberEligibility(
  members: MemberWindow[],
  expenseDate: string,
  isFixedUpfront: boolean
): MemberEligibility[] {
  return members.map((m) => {
    if (isFixedUpfront) {
      return {
        memberId: m.id,
        displayName: m.displayName,
        eligible: true,
        excludedTag: null,
      };
    }

    if (m.joinedDate > expenseDate) {
      return {
        memberId: m.id,
        displayName: m.displayName,
        eligible: false,
        excludedTag: `Excluded (Joined ${m.joinedDate})`,
      };
    }

    if (m.leftDate !== null && m.leftDate < expenseDate) {
      return {
        memberId: m.id,
        displayName: m.displayName,
        eligible: false,
        excludedTag: `Excluded (Left ${m.leftDate})`,
      };
    }

    return {
      memberId: m.id,
      displayName: m.displayName,
      eligible: true,
      excludedTag: null,
    };
  });
}

/**
 * Equal split in integer paise using Hamilton (largest remainder) method.
 * Guaranteed: sum(sharePaise) === totalPaise.
 */
export function computeEqualSplit(
  totalPaise: number,
  participantIds: string[]
): SplitShare[] {
  if (!Number.isInteger(totalPaise) || totalPaise <= 0) {
    throw new Error("totalPaise must be a positive integer");
  }

  const uniqueSorted = Array.from(new Set(participantIds)).sort();
  if (uniqueSorted.length === 0) {
    throw new Error("At least one participant is required");
  }

  const count = uniqueSorted.length;
  const baseShare = Math.floor(totalPaise / count);
  const remainder = totalPaise % count;

  return uniqueSorted.map((memberId, idx) => ({
    memberId,
    sharePaise: baseShare + (idx < remainder ? 1 : 0),
  }));
}

/**
 * Validates exact per-person shares in integer paise.
 */
export function validateExactSplit(
  totalPaise: number,
  shares: SplitShare[]
): SplitShare[] {
  if (!Number.isInteger(totalPaise) || totalPaise <= 0) {
    throw new Error("totalPaise must be a positive integer");
  }
  if (shares.length === 0) {
    throw new Error("At least one split share is required");
  }

  const seen = new Set<string>();
  let sum = 0;

  for (const s of shares) {
    if (seen.has(s.memberId)) {
      throw new Error(`Duplicate member in split: ${s.memberId}`);
    }
    if (!Number.isInteger(s.sharePaise) || s.sharePaise < 0) {
      throw new Error("Each sharePaise must be a non-negative integer");
    }
    seen.add(s.memberId);
    sum += s.sharePaise;
  }

  if (sum !== totalPaise) {
    throw new Error(
      `Exact split mismatch: shares sum to ${sum} paise, expected ${totalPaise} paise`
    );
  }

  return shares.filter((s) => s.sharePaise > 0);
}