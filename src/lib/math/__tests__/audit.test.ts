import { describe, expect, it } from "vitest";
import {
  computeEqualSplit,
  evaluateMemberEligibility,
  validateExactSplit,
} from "../split";
import { computeBalances, simplifyDebts } from "../settle";
import { applySettlements, formatMoney } from "../currency";

describe("TripSplit Financial Engine — Full Audit Suite", () => {
  it("1. splits ₹0.01 (1 paise) among 3 people with zero rounding drift", () => {
    const splits = computeEqualSplit(1, ["m1", "m2", "m3"]);
    const sum = splits.reduce((acc, s) => acc + s.sharePaise, 0);
    expect(sum).toBe(1);
    expect(splits.map((s) => s.sharePaise)).toEqual([1, 0, 0]);
  });

  it("2. enforces leave-date boundary (eligible ON left_date, excluded AFTER left_date)", () => {
    const members = [
      { id: "a", displayName: "Aman", joinedDate: "2026-12-07", leftDate: null },
      { id: "b", displayName: "Neha", joinedDate: "2026-12-09", leftDate: "2026-12-10" },
    ];

    const beforeJoin = evaluateMemberEligibility(members, "2026-12-08", false);
    expect(beforeJoin.find((m) => m.memberId === "b")?.eligible).toBe(false);

    const onLeaveDay = evaluateMemberEligibility(members, "2026-12-10", false);
    expect(onLeaveDay.find((m) => m.memberId === "b")?.eligible).toBe(true);

    const afterLeaveDay = evaluateMemberEligibility(members, "2026-12-11", false);
    expect(afterLeaveDay.find((m) => m.memberId === "b")?.eligible).toBe(false);
  });

  it("3. accurately calculates multi-payer expenses (Aman ₹200 + Neha ₹600 = ₹800)", () => {
    const balances = computeBalances(
      ["aman", "neha", "kabir", "riya"],
      [
        {
          id: "exp-multi",
          amountPaise: 80000,
          paidByMemberId: "aman",
          payers: [
            { memberId: "aman", paidPaise: 20000 },
            { memberId: "neha", paidPaise: 60000 },
          ],
          splits: computeEqualSplit(80000, ["aman", "neha", "kabir", "riya"]),
        },
      ]
    );

    const byId = Object.fromEntries(balances.map((b) => [b.memberId, b.netPaise]));
    expect(byId.aman).toBe(0);
    expect(byId.neha).toBe(40000);
    expect(byId.kabir).toBe(-20000);
    expect(byId.riya).toBe(-20000);

    const transfers = simplifyDebts(balances);
    expect(transfers).toHaveLength(2);
    expect(transfers.every((t) => t.toMemberId === "neha" && t.amountPaise === 20000)).toBe(true);
  });

  it("4. handles 13+ members via deterministic greedy fallback without hanging", () => {
    const ids = Array.from({ length: 15 }, (_, i) => `u${i + 1}`);
    const balances = computeBalances(ids, [
      {
        id: "big-bill",
        amountPaise: 150000,
        paidByMemberId: "u1",
        splits: computeEqualSplit(150000, ids),
      },
    ]);

    const transfers = simplifyDebts(balances);
    expect(transfers).toHaveLength(14);
    const totalSettled = transfers.reduce((s, t) => s + t.amountPaise, 0);
    expect(totalSettled).toBe(140000);
  });

  it("5. rejects exact splits that do not sum to the total or contain negatives", () => {
    expect(() =>
      validateExactSplit(50000, [
        { memberId: "a", sharePaise: 30000 },
        { memberId: "b", sharePaise: 10000 },
      ])
    ).toThrow();

    expect(() =>
      validateExactSplit(50000, [
        { memberId: "a", sharePaise: 60000 },
        { memberId: "b", sharePaise: -10000 },
      ])
    ).toThrow();
  });

  it("6. verifies Rajasthan-style late-joiner scenario & live settlement payments", () => {
    const members = ["aman", "neha", "kabir"];
    const rawBalances = computeBalances(members, [
      {
        id: "d1",
        amountPaise: 300000,
        paidByMemberId: "aman",
        splits: computeEqualSplit(300000, ["aman", "neha"]),
      },
      {
        id: "d3",
        amountPaise: 150000,
        paidByMemberId: "neha",
        splits: computeEqualSplit(150000, ["aman", "neha", "kabir"]),
      },
    ]);

    const initialTransfers = simplifyDebts(rawBalances);
    expect(initialTransfers).toHaveLength(2);
    expect(initialTransfers.reduce((s, t) => s + t.amountPaise, 0)).toBe(100000);

    const afterOnePaid = applySettlements(rawBalances, [
      {
        id: "settle-1",
        trip_id: "t1",
        from_member_id: "kabir",
        to_member_id: "aman",
        amount_paise: 50000,
        recorded_by: null,
        created_at: new Date().toISOString(),
      },
    ]);

    const afterMap = Object.fromEntries(afterOnePaid.map((b) => [b.memberId, b.netPaise]));
    expect(afterMap.kabir).toBe(0);
    expect(afterMap.aman).toBe(50000);
    expect(afterMap.neha).toBe(-50000);

    const remainingTransfers = simplifyDebts(afterOnePaid);
    expect(remainingTransfers).toEqual([
      { fromMemberId: "neha", toMemberId: "aman", amountPaise: 50000 },
    ]);
  });

  it("7. formats dynamic trip currencies cleanly", () => {
    expect(formatMoney(125000, "INR")).toContain("1,250");
    expect(formatMoney(125050, "USD")).toBe("$1,250.50");
    expect(formatMoney(0, "EUR")).toContain("0");
  });
});