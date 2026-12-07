export interface SafetyAdvisory {
  location: string;
  month: number;
  riskLevel: "high" | "moderate" | "low";
  headline: string;
  alerts: string[];
  tips: string[];
  disclaimer: string;
  source: "rules" | "cache" | "gemini+rules";
}

interface HazardRule {
  keywords: string[];
  months: number[]; // 1 = Jan ... 12 = Dec
  riskLevel: "high" | "moderate";
  headline: string;
  alerts: string[];
  tips: string[];
}

const HAZARD_RULES: HazardRule[] = [
  {
    keywords: ["kedarnath", "badrinath", "gangotri", "yamunotri", "char dham"],
    months: [11, 12, 1, 2, 3, 4],
    riskLevel: "high",
    headline: "Winter Closure & Heavy Snowfall Risk",
    alerts: [
      "Kedarnath & Char Dham shrines are typically closed from Nov to Apr due to heavy snow and sub-zero temperatures (exact opening/closing dates vary yearly — verify locally).",
      "High risk of snow-blocked approach roads, black ice, and avalanches in upper Garhwal.",
    ],
    tips: [
      "Verify official BKTC temple opening dates before booking hotels or helicopter tickets.",
      "If travelling in winter, consider lower-altitude alternatives like Rishikesh, Haridwar, or Auli.",
    ],
  },
  {
    keywords: ["kedarnath", "rishikesh", "manali", "shimla", "mussoorie", "nainital", "uttarakhand", "himachal"],
    months: [7, 8, 9],
    riskLevel: "high",
    headline: "Monsoon Landslide & Roadblock Window",
    alerts: [
      "July–September brings heavy Himalayan monsoon rains with frequent highway landslides and flash floods.",
      "Travel times can double unexpectedly due to BRO/NH clearance operations.",
    ],
    tips: [
      "Keep a 1-day buffer in your itinerary and avoid night driving on hill roads.",
      "Check live IMD weather alerts and local traffic police advisories before starting each leg.",
    ],
  },
  {
    keywords: ["leh", "ladakh", "spiti", "kaza", "rohtang", "manali-leh"],
    months: [11, 12, 1, 2, 3, 4],
    riskLevel: "high",
    headline: "High-Altitude Pass Closure Season",
    alerts: [
      "Major mountain passes (Manali–Leh, Zoji La, Kunzum Pass) are typically closed Nov–Apr due to snowpack (exact dates vary yearly — verify locally).",
      "Extreme cold and limited medical/ATM access outside Leh town.",
    ],
    tips: [
      "Fly directly into Leh if travelling in winter and allow 48 hours for AMS acclimatization.",
      "Carry sufficient cash as remote UPI/mobile networks frequently drop.",
    ],
  },
  {
    keywords: ["jaipur", "jaisalmer", "jodhpur", "udaipur", "pushkar", "ajmer", "rajasthan"],
    months: [4, 5, 6],
    riskLevel: "moderate",
    headline: "Peak Summer Heatwave Advisory",
    alerts: [
      "Daytime temperatures in Rajasthan frequently cross 42–46°C during Apr–Jun.",
      "Outdoor fort walks between 12 PM and 4 PM carry dehydration/heatstroke risk.",
    ],
    tips: [
      "Plan sightseeing early morning (6–10 AM) and post-sunset.",
      "Book AC transit for intercity legs and carry ORS/electrolytes.",
    ],
  },
  {
    keywords: ["goa", "konkan", "mumbai", "gokarna", "kerala", "munnar"],
    months: [6, 7, 8, 9],
    riskLevel: "moderate",
    headline: "Heavy Coastal Monsoon & Rough Seas",
    alerts: [
      "Beach shacks and water sports are typically shut during monsoon, with red-flag swimming bans due to rip currents.",
      "Heavy coastal showers can delay trains and highway drives.",
    ],
    tips: [
      "Focus on waterfalls, spice plantations, and cafes instead of beach swimming.",
      "Pack waterproof rain gear and keep extra transit buffer.",
    ],
  },
];

export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function evaluateStaticHazards(
  location: string,
  month: number
): SafetyAdvisory {
  const lower = location.toLowerCase();
  const matched = HAZARD_RULES.filter(
    (r) => r.months.includes(month) && r.keywords.some((k) => lower.includes(k))
  );

  const monthLabel = MONTH_NAMES[month - 1] || `Month ${month}`;
  const disclaimer =
    "Seasonal advisory for planning only — road, weather, and temple dates change yearly. Always verify locally before departure.";

  if (matched.length > 0) {
    const isHigh = matched.some((m) => m.riskLevel === "high");
    return {
      location,
      month,
      riskLevel: isHigh ? "high" : "moderate",
      headline: matched[0].headline,
      alerts: Array.from(new Set(matched.flatMap((m) => m.alerts))),
      tips: Array.from(new Set(matched.flatMap((m) => m.tips))),
      disclaimer,
      source: "rules",
    };
  }

  return {
    location,
    month,
    riskLevel: "low",
    headline: `No Major Seasonal Closure Flagged for ${monthLabel}`,
    alerts: [
      `${location} has no major recurring seasonal closure in our baseline rule table for ${monthLabel}.`,
    ],
    tips: [
      "Check live Google Maps traffic and local IMD weather forecast 24 hours before departure.",
      "Carry some backup cash alongside UPI for remote stretches or highway tolls.",
    ],
    disclaimer,
    source: "rules",
  };
}