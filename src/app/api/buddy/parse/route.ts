import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { GoogleGenAI } from "@google/genai";

const ParseRequestSchema = z.object({
  text: z.string().trim().min(2).max(240),
});

const ExpenseDraftSchema = z.object({
  title: z.string().min(1).max(80),
  amountRupees: z.number().positive().max(10_000_000),
  category: z.enum(["stay", "food", "transport", "activities", "shopping", "other"]),
  paymentMode: z.enum(["upi", "cash"]),
});

type ExpenseDraft = z.infer<typeof ExpenseDraftSchema>;

function fallbackRegexParse(text: string): ExpenseDraft | null {
  const amtMatch = text.match(/(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d{1,2})?)/i);
  if (!amtMatch) return null;

  const amountRupees = Number(amtMatch[1]);
  if (!Number.isFinite(amountRupees) || amountRupees <= 0) return null;

  const lower = text.toLowerCase();
  let category: ExpenseDraft["category"] = "other";
  if (/(biryani|dinner|lunch|breakfast|food|chai|coffee|pizza|cafe|meal|thali|snacks)/.test(lower)) {
    category = "food";
  } else if (/(hotel|hostel|stay|room|resort|airbnb|homestay)/.test(lower)) {
    category = "stay";
  } else if (/(cab|taxi|auto|uber|ola|bus|train|flight|scooter|petrol|fuel|ticket|metro)/.test(lower)) {
    category = "transport";
  } else if (/(boating|rafting|safari|entry|museum|fort|trek|activity|show)/.test(lower)) {
    category = "activities";
  } else if (/(shop|souvenir|clothes|market|gift)/.test(lower)) {
    category = "shopping";
  }

  const paymentMode: ExpenseDraft["paymentMode"] = /\bcash\b/i.test(lower)
    ? "cash"
    : "upi";

  const cleanedTitle = text
    .replace(/(?:₹|rs\.?|inr)?\s*\d+(?:\.\d{1,2})?/gi, "")
    .replace(/\b(add|expense|paid|by|for|rupees|cash|upi|split|new|contribution)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  return {
    title: cleanedTitle ? cleanedTitle.slice(0, 60) : "Shared Expense",
    amountRupees,
    category,
    paymentMode,
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = ParseRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Please speak or type an expense like 'Biryani 500 cash'" },
        { status: 400 }
      );
    }

    const { text } = parsed.data;
    const apiKey = process.env.GEMINI_API_KEY?.trim();

    if (apiKey) {
      try {
        const ai = new GoogleGenAI({ apiKey });
        const prompt = `Extract a single expense draft from this short English/Hinglish note. Do NOT calculate splits or balances.
Note: "${text}"
Return ONLY valid JSON:
{"title":"short item name","amountRupees":500,"category":"stay|food|transport|activities|shopping|other","paymentMode":"upi|cash"}`;

        const res = await ai.models.generateContent({
          model: "gemini-2.5-flash",
          contents: prompt,
          config: { responseMimeType: "application/json", temperature: 0 },
        });

        const draft = ExpenseDraftSchema.safeParse(JSON.parse(res.text || "{}"));
        if (draft.success) {
          return NextResponse.json({ draft: draft.data, source: "gemini" });
        }
      } catch {
        // Fall through cleanly to deterministic regex parser
      }
    }

    const fallback = fallbackRegexParse(text);
    if (!fallback) {
      return NextResponse.json(
        { error: "Couldn't spot an amount — try e.g. 'Biryani 500' or 'Cab 850 cash'." },
        { status: 422 }
      );
    }

    return NextResponse.json({ draft: fallback, source: "local-parser" });
  } catch {
    return NextResponse.json(
      { error: "Could not parse expense right now." },
      { status: 500 }
    );
  }
}