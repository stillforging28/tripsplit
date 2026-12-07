export type ToneMode = "pro" | "bakchod";

export const TONE_COPY = {
  pro: {
    toggleLabel: "Pro Mode 👔",
    settlementTitle: "Minimized Settlement Plan",
    settlementSubtitle: "Optimal transfers computed via deterministic debt simplification",
    allSettled: "All balances are completely settled — ₹0 pending!",
    payLine: (from: string, to: string, amt: string) =>
      `${from} pays ${to} ${amt}`,
    copyMsg: (from: string, to: string, amt: string, tripName: string) =>
      `TripSplit Settlement (${tripName}): ${from} owes ${to} ${amt}.`,
    closeCta: "Close Trip & Lock Final Settlement",
    closedBanner: "Trip is closed. All routes, members, and expenses are permanently locked.",
    previewBanner: "Live Preview — Close the trip when done to lock edits and finalize settlements.",
    awards: {
      topSpender: "Highest Contributor",
      topConsumer: "Highest Consumption",
      mostTransactions: "Most Frequent Payer",
    },
  },
  bakchod: {
    toggleLabel: "Bakchod Mode 😎",
    settlementTitle: "Hisaab-Kitaab Finale 💸",
    settlementSubtitle: "Zero drama, minimum UPI transfers — ab koi bahaana nahi chalega!",
    allSettled: "Sab barabar bhai! Koi kisi ka ek rupaya nahi deta 🎉",
    payLine: (from: string, to: string, amt: string) =>
      `${from} bhai, ${to} ko ${amt} UPI maar de jaldi!`,
    copyMsg: (from: string, to: string, amt: string, tripName: string) =>
      `Oye ${from}! ${tripName} ka hisaab clear kar — ${to} ko ${amt} bhej de warna agli trip pe cancel 😂💸`,
    closeCta: "Trip Khatam! Lock Karo & Final Hisaab Nikalo 🔒",
    closedBanner: "Trip lock ho chuki hai! Ab koi chupke se chai ka bill nahi ghusa sakta 😎",
    previewBanner: "Live Preview chal raha hai — trip khatam hote hi Admin lock karke final settlement nikalega!",
    awards: {
      topSpender: "Ambani of the Trip 💸",
      topConsumer: "Full Paisa Vasool King 👑",
      mostTransactions: "Group ka Official ATM 🏧",
    },
  },
} as const;