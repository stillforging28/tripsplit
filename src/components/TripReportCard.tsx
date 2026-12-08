"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import { Download, FileDown, FileText, MapPin } from "lucide-react";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { formatMoney, getTripCurrency } from "@/lib/math/currency";
import type { MemberBalance, SettlementTransfer } from "@/lib/math/settle";
import type { Expense, Stop, Trip, TripMember } from "@/types/database";

// ASCII-safe currency formatting for jsPDF standard Helvetica font (supports any ISO currency)
function formatPdfMoney(paise: number, currency: string): string {
  const code = (currency || "INR").toUpperCase();
  const sign = paise < 0 ? "-" : "";
  const absMajor = Math.abs(paise) / 100;
  const formatted = absMajor.toLocaleString(code === "INR" ? "en-IN" : "en-US", {
    minimumFractionDigits: absMajor % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${sign}${code} ${formatted}`;
}

function buildSafeFilename(tripName: string, ext: "pdf" | "csv"): string {
  const today = new Date().toISOString().slice(0, 10);
  const cleanName = tripName.replace(/[\\/:*?"<>|]+/g, "").trim() || "Trip";
  return `TripSplit - ${cleanName} - ${today}.${ext}`;
}

interface TripReportCardProps {
  trip: Trip;
  stops: Stop[];
  members: TripMember[];
  expenses: Expense[];
  balances: MemberBalance[];
  transfers: SettlementTransfer[];
  autoDownloadOnMount?: boolean;
}

export default function TripReportCard({
  trip,
  stops,
  members,
  expenses,
  balances,
  transfers,
  autoDownloadOnMount = false,
}: TripReportCardProps) {
  const autoDownloadedRef = useRef(false);
  const currency = getTripCurrency(trip);

  const memberMap = useMemo(() => {
    const map = new Map<string, TripMember>();
    members.forEach((m) => map.set(m.id, m));
    return map;
  }, [members]);

  const totalCostPaise = useMemo(
    () => expenses.reduce((s, e) => s + Number(e.amount_paise), 0),
    [expenses]
  );

  const formatPayersLabel = useCallback(
    (exp: Expense, forPdf = false): string => {
      const fmt = forPdf
        ? (p: number) => formatPdfMoney(p, currency)
        : (p: number) => formatMoney(p, currency);
      if (exp.payers && exp.payers.length > 0) {
        return exp.payers
          .map(
            (p) =>
              `${memberMap.get(p.memberId)?.display_name || "Member"} (${fmt(
                p.paidPaise
              )})`
          )
          .join(" + ");
      }
      return memberMap.get(exp.paid_by_member_id)?.display_name || "Member";
    },
    [memberMap, currency]
  );

  const handleDownloadPDF = useCallback(() => {
    const doc = new jsPDF({ unit: "pt", format: "a4" });
    const getLastY = (fallback: number) =>
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
        ?.finalY ?? fallback;

    // Header Banner
    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.text(`TripSplit — ${trip.name}`, 40, 46);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(80);
    doc.text(
      `Route: ${trip.origin} to ${trip.destination}   |   Dates: ${trip.start_date} to ${trip.end_date}   |   Status: ${trip.status.toUpperCase()}`,
      40,
      64
    );
    doc.text(
      `Total Cost: ${formatPdfMoney(totalCostPaise, currency)}   |   Places Visited: ${stops.length}   |   Squad: ${members.length} Members   |   Optimal Transfers: ${transfers.length}`,
      40,
      80
    );
    doc.setTextColor(20);

    // 1. Places Visited
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.text("1. Places Visited (Itinerary)", 40, 108);

    autoTable(doc, {
      startY: 116,
      head: [["#", "Location", "Travel Mode", "Notes"]],
      body:
        stops.length > 0
          ? stops.map((s, i) => [
              String(i + 1),
              s.name,
              s.travel_mode_from_prev.toUpperCase(),
              s.notes || "-",
            ])
          : [["-", "No stops logged", "-", "-"]],
      styles: { fontSize: 9, cellPadding: 5 },
      headStyles: { fillColor: [30, 41, 59] },
      margin: { left: 40, right: 40 },
    });

    // 2. Final Minimized Settlement Plan
    let y = getLastY(160) + 22;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.text("2. Final Minimized Settlement Plan", 40, y);

    autoTable(doc, {
      startY: y + 8,
      head: [["From (Payer)", "To (Receiver)", "Amount"]],
      body:
        transfers.length > 0
          ? transfers.map((t) => [
              memberMap.get(t.fromMemberId)?.display_name || "Member",
              memberMap.get(t.toMemberId)?.display_name || "Member",
              formatPdfMoney(t.amountPaise, currency),
            ])
          : [["All Settled", "Everyone is square!", formatPdfMoney(0, currency)]],
      styles: { fontSize: 9, cellPadding: 5 },
      headStyles: { fillColor: [16, 185, 129] },
      margin: { left: 40, right: 40 },
    });

    // 3. Member-Wise Summary
    y = getLastY(y + 60) + 22;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.text("3. Member-Wise Summary", 40, y);

    autoTable(doc, {
      startY: y + 8,
      head: [["Member", "Paid", "Consumed", "Net Balance"]],
      body: balances.map((b) => [
        memberMap.get(b.memberId)?.display_name || "Member",
        formatPdfMoney(b.paidPaise, currency),
        formatPdfMoney(b.consumedPaise, currency),
        `${b.netPaise > 0 ? "+" : ""}${formatPdfMoney(b.netPaise, currency)}`,
      ]),
      styles: { fontSize: 9, cellPadding: 5 },
      headStyles: { fillColor: [124, 58, 237] },
      margin: { left: 40, right: 40 },
    });

    // 4. Complete Expense Ledger
    y = getLastY(y + 60) + 22;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.text(`4. Complete Expense Ledger (${expenses.length} items)`, 40, y);

    autoTable(doc, {
      startY: y + 8,
      head: [["Date", "Item", "Category", "Paid By", "Mode", "Amount"]],
      body:
        expenses.length > 0
          ? expenses.map((e) => [
              e.expense_date,
              e.title,
              e.category.toUpperCase(),
              formatPayersLabel(e, true),
              e.payment_mode.toUpperCase(),
              formatPdfMoney(e.amount_paise, currency),
            ])
          : [["-", "No expenses logged", "-", "-", "-", formatPdfMoney(0, currency)]],
      styles: { fontSize: 8.5, cellPadding: 4.5 },
      headStyles: { fillColor: [255, 107, 53] },
      margin: { left: 40, right: 40 },
    });

    // Footer
    const finalY = getLastY(y + 60) + 20;
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8.5);
    doc.setTextColor(110);
    doc.text(
      `Generated 100% locally by TripSplit x Buddy on ${new Date().toLocaleString("en-IN")} (Zero external financial sharing)`,
      40,
      Math.min(finalY, 800)
    );

    doc.save(buildSafeFilename(trip.name, "pdf"));
  }, [
    trip,
    stops,
    members.length,
    expenses,
    balances,
    transfers,
    totalCostPaise,
    currency,
    memberMap,
    formatPayersLabel,
  ]);

  // Auto-download PDF immediately when trip is closed!
  useEffect(() => {
    if (autoDownloadOnMount && !autoDownloadedRef.current) {
      autoDownloadedRef.current = true;
      handleDownloadPDF();
    }
  }, [autoDownloadOnMount, handleDownloadPDF]);

  function handleDownloadCSV() {
    const header = [
      "Date",
      "Title",
      "Category",
      "Paid By",
      "Mode",
      `Amount (${currency})`,
    ];
    const rows = expenses.map((e) => [
      e.expense_date,
      `"${e.title.replace(/"/g, '""')}"`,
      e.category,
      `"${formatPayersLabel(e, true).replace(/"/g, '""')}"`,
      e.payment_mode.toUpperCase(),
      (Number(e.amount_paise) / 100).toFixed(2),
    ]);
    const csv = [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = buildSafeFilename(trip.name, "csv");
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="nb-card p-4 sm:p-5 bg-gradient-to-br from-emerald-50 via-white to-amber-50 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <FileText className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
          <div>
            <h3 className="font-black text-base">
              Auto-Generated Final Trip &amp; Expense Report 📄
            </h3>
            <p className="text-xs text-slate-600 font-semibold">
              Direct download as <code>{buildSafeFilename(trip.name, "pdf")}</code> — 100% local &amp; private!
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleDownloadPDF}
            className="nb-btn bg-slate-900 text-white px-3.5 py-2 text-xs inline-flex items-center gap-1.5"
          >
            <FileDown className="w-3.5 h-3.5" /> Download PDF Report
          </button>
          <button
            type="button"
            onClick={handleDownloadCSV}
            className="nb-btn bg-white text-slate-900 px-3.5 py-2 text-xs inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
        </div>
      </div>

      {/* Places Visited Pill Trail */}
      <div className="space-y-1.5">
        <p className="text-xs font-extrabold text-slate-700 inline-flex items-center gap-1">
          <MapPin className="w-3.5 h-3.5 text-[#ff6b35]" /> Places Visited ({stops.length}):
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {stops.map((s, idx) => (
            <span
              key={s.id}
              className="text-xs font-bold px-2.5 py-1 rounded-full bg-white border-2 border-slate-900"
            >
              {idx + 1}. {s.name}
            </span>
          ))}
        </div>
      </div>

      {/* Compact Expense Summary */}
      <div className="grid sm:grid-cols-3 gap-2.5 text-xs pt-2 border-t border-slate-200">
        <div className="bg-white rounded-xl border border-slate-300 p-2.5">
          <span className="text-slate-500 font-bold block">Total Trip Spend</span>
          <span className="font-mono font-black text-base">
            {formatMoney(totalCostPaise, currency)}
          </span>
        </div>
        <div className="bg-white rounded-xl border border-slate-300 p-2.5">
          <span className="text-slate-500 font-bold block">Expenses Logged</span>
          <span className="font-mono font-black text-base">{expenses.length} bills</span>
        </div>
        <div className="bg-white rounded-xl border border-slate-300 p-2.5">
          <span className="text-slate-500 font-bold block">Settlement Payments</span>
          <span className="font-mono font-black text-base">
            {transfers.length} transfer{transfers.length === 1 ? "" : "s"}
          </span>
        </div>
      </div>
    </div>
  );
}