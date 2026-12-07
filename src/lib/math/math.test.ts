import { describe, expect, it } from "vitest";
import {
  computeEqualSplit,
  evaluateMemberEligibility,
  paiseToRupees,
  rupeesToPaise,
  validateExactSplit,
} from "./split";
import { computeBalances, simplifyDebts } from "./settle";

describe("TripSplit Deterministic Math Engine", () => {
  it("EC-06: uneven split sums to exact paisa via Hamilton rounding", () => {
    const splits = computeEqualSplit(rupeesToPaise(100), ["u3", "u1", "u2"]);
    expect(splits).toEqual([
      { memberId: "u1", sharePaise: 3334 },
      { memberId: "u2", sharePaise: 3333 },
      { memberId: "u3", sharePaise: 3333 },
    ]);
    const total = splits.reduce((acc, s) => acc + s.sharePaise, 0);
    expect(total).toBe(10000);
    expect(paiseToRupees(total)).toBe("100.00");
  });

  it("EC-01 & EC-02: pure DATE late-joiner & early-leaver exclusion tags", () => {
    const members = [
      { id: "aman", displayName: "Aman", joinedDate: "2026-12-01", leftDate: null },
      { id: "neha", displayName: "Neha", joinedDate: "2026-12-04", leftDate: null },
      { id: "karan", displayName: "Karan", joinedDate: "2026-12-01", leftDate: "2026-12-03" },
    ];

    const day2 = evaluateMemberEligibility(members, "2026-12-02", false);
    expect(day2.find((m) => m.memberId === "neha")?.eligible).toBe(false);
    expect(day2.find((m) => m.memberId === "neha")?.excludedTag).toBe("Excluded (Joined 2026-12-04)");
    expect(day2.find((m) => m.memberId === "karan")?.eligible).toBe(true);

    const day5 = evaluateMemberEligibility(members, "2026-12-05", false);
    expect(day5.find((m) => m.memberId === "karan")?.eligible).toBe(false);
    expect(day5.find((m) => m.memberId === "karan")?.excludedTag).toBe("Excluded (Left 2026-12-03)");
    expect(day5.find((m) => m.memberId === "neha")?.eligible).toBe(true);
  });

  it("EC-03: upfront fixed cost leaves selection explicit (no date auto-exclude)", () => {
    const members = [
      { id: "aman", displayName: "Aman", joinedDate: "2026-12-01", leftDate: null },
      { id: "neha", displayName: "Neha", joinedDate: "2026-12-04", leftDate: null },
    ];
    const upfront = evaluateMemberEligibility(members, "2026-12-01", true);
    expect(upfront.every((m) => m.eligible && m.excludedTag === null)).toBe(true);
  });

  it("EC-04 & EC-05: partial split & payer self-share cancel cleanly", () => {
    const balances = computeBalances(["aman", "riya", "karan"], [
      {
        id: "e1",
        amountPaise: 120000,
        paidByMemberId: "aman",
        splits: computeEqualSplit(120000, ["aman", "riya"]), // karan excluded
      },
    ]);
    expect(balances.find((b) => b.memberId === "karan")?.netPaise).toBe(0);
    expect(simplifyDebts(balances)).toEqual([
      { fromMemberId: "riya", toMemberId: "aman", amountPaise: 60000 },
    ]);
  });

  it("EC-07: eliminates circular debts completely (A -> B -> C -> A = 0 transfers)", () => {
    const balances = computeBalances(["A", "B", "C"], [
      { id: "e1", amountPaise: 10000, paidByMemberId: "A", splits: [{ memberId: "B", sharePaise: 10000 }] },
      { id: "e2", amountPaise: 10000, paidByMemberId: "B", splits: [{ memberId: "C", sharePaise: 10000 }] },
      { id: "e3", amountPaise: 10000, paidByMemberId: "C", splits: [{ memberId: "A", sharePaise: 10000 }] },
    ]);
    expect(simplifyDebts(balances)).toEqual([]);
  });

  it("finds mathematically minimal transfers via Exact Bitmask DP", () => {
    const transfers = simplifyDebts([
      { memberId: "A", paidPaise: 10000, consumedPaise: 0, netPaise: 10000 },
      { memberId: "B", paidPaise: 0, consumedPaise: 10000, netPaise: -10000 },
      { memberId: "C", paidPaise: 5000, consumedPaise: 0, netPaise: 5000 },
      { memberId: "D", paidPaise: 0, consumedPaise: 5000, netPaise: -5000 },
    ]);
    expect(transfers.length).toBe(2);
  });

  it("rejects exact splits that do not sum to expense total", () => {
    expect(() =>
      validateExactSplit(10000, [
        { memberId: "A", sharePaise: 6000 },
        { memberId: "B", sharePaise: 3000 },
      ])
    ).toThrow(/mismatch/i);
  });
});