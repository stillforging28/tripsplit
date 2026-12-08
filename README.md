# TripSplit × Buddy 🧭💸🔒

**Plan Multi-Stop Trips. Split Costs Without Drama. Collaborate Live With Zero Signup.**

🔗 **Live Demo:** [https://tripsplit-vert.vercel.app/](https://tripsplit-vert.vercel.app/)  
*(No login required — click **Try Live Rajasthan Demo** on the home page, or open the 6-character Join Code in an incognito tab or phone to test real-time sync!)*

---

## 📸 Screenshots

| Live Balances, Edit Bills & Split Breakdown | Encrypted Chat (Stickers, GIFs & Buddy Reminders) |
| :---: | :---: |
| ![Expenses & Split Breakdown](public/screenshots/expenses.png) | ![Encrypted Chat](public/screenshots/chat.png) |

| Shared Squad Photo Vault & Auto-Folder | Optimal Settlement & Analytics |
| :---: | :---: |
| ![Shared Photo Vault](public/screenshots/photos.png) | ![Settlement & Charts](public/screenshots/settle.png) |

---

## ✨ Core Features

- **Multi-Stop Collaborative Itinerary & Google Maps:** Add, edit, reorder, and insert mid-route stops with optimistic concurrency (`version` locking), plus 1-click full multi-stop and per-leg Google Maps navigation links.
- **Zero-Drift Multi-Payer Expense Engine:** Add & edit single or multi-payer expenses (*e.g., Aman ₹200 + Neha ₹600 = ₹800*), Equal & Exact splits, selectable base currency (`INR`, `USD`, `EUR`, `GBP`, etc.) formatted via `Intl.NumberFormat`, Cash/UPI planning pool with a 15% buffer, and plain-English split explanations.
- **Live Settlement Sync ("Mark Paid"):** Marking a transfer as paid records a persisted row in `trip_settlements`, immediately updating Live Net Balances across all devices and automatically marking cleared expenses with a green **`Settled ✓`** badge.
- **Encrypted-at-Rest Chat (Group & 1-on-1 DMs):** Messages, trip stickers, and GIFs are encrypted client-side using Web Crypto API (`PBKDF2` + `AES-256-GCM`) before storage, backed by **DM-isolated & anti-spoofing PostgreSQL RLS** so other group members cannot query private DMs or spoof senders.
- **Shared Squad Camera & Auto-Folder Sync:** Real-time shared photo album synced via Supabase Realtime (with `< 400KB` payload constraint and automatic client compression), live camera Flip/Rotate controls, local device folder auto-mirroring & synced deletion (Chrome/Edge File System Access API), and 1-click `.zip` export.
- **Privacy-Scoped Buddy AI & Auto-PDF Reports:** Seasonal route safety checks transmit only `(locationName, travelMonth)` (deterministic rules + shared DB cache + optional Gemini enrichment). Expense drafting, payment reminders, and closing PDF/CSV reports run **100% on-device**.

---

## 🧮 How Late-Joiner & Settlement Logic Works

1. **Integer Subunit Arithmetic:** All monetary values are stored as integer subunits (`100` paise/cents = `1.00`) to prevent floating-point drift. Equal splits distribute remainders deterministically (`+1` subunit to the first $R$ participants) so $\sum \text{shares} = \text{total}$ always holds.
2. **Late-Joiner & Early-Leaver Window:** Join and leave bounds are modeled at **date granularity** (`YYYY-MM-DD`, inclusive) for clean UX on group trips without timezone ambiguity. For non-fixed expenses on date $D$, eligibility is evaluated in the UI as:
   $$\text{joined\_date} \le D \quad \text{and} \quad (\text{left\_date is null} \lor D \le \text{left\_date})$$
   *(Note: Date eligibility filtering is enforced in the UI with explicit admin overrides and an "Upfront Fixed Cost" toggle; database RPCs enforce membership, non-negative shares, and exact sum invariants.)*
3. **Optimal Debt Simplification ($O(3^N)$ Bitmask DP + Greedy Fallback):**
   Net balances $\text{net}_i = \text{paid}_i - \text{consumed}_i$ (adjusted by recorded `trip_settlements`) always satisfy $\sum \text{net}_i = 0$.
   - For $N \le 12$ non-zero balances, an exact **Bitmask DP** solver ($O(3^N)$ submask enumeration) finds the maximum number of disjoint zero-sum subsets $k$, minimizing total transfers to $N - k$.
   - For $N > 12$, a deterministic **Greedy Matcher** settles largest debtors against largest creditors in $O(N \log N)$.

---

## 🧪 Edge-Case Coverage Matrix

| # | Edge Case | How TripSplit Handles It | Test Coverage |
| :---: | :--- | :--- | :--- |
| 1 | **1 paise / ₹0.01 split among 3** | Deterministic integer remainder distribution (`[1, 0, 0]`), zero drift | `audit.test.ts` #1 |
| 2 | **Late joiner before `joined_date`** | Automatically excluded (`₹0`) from prior daily expenses | `audit.test.ts` #2, #6 |
| 3 | **Early leaver (`left_date` boundary)** | Eligible **on** `left_date`, excluded strictly **after** `left_date` | `audit.test.ts` #2 |
| 4 | **Upfront fixed cost (hotel/tickets)** | Toggle bypasses date filter; uses explicit member selection | `ExpensesTab.tsx` |
| 5 | **Multi-payer single bill** | Stores `payers` JSONB; credits each payer & validates sum in RPC | `audit.test.ts` #3 |
| 6 | **Negative or mismatched exact shares** | Rejected in both client `validateExactSplit` and Postgres RPC | `audit.test.ts` #5 |
| 7 | **Large squad ($N > 12$ members)** | Automatically switches from $O(3^N)$ DP to $O(N \log N)$ greedy | `audit.test.ts` #4 |
| 8 | **Concurrent stop edits / reorders** | Optimistic locking via `version` column + reload toast | `RouteTab.tsx` |
| 9 | **Partial / full settlement payments** | Persisted in `trip_settlements`; adjusts live balances & ticks | `audit.test.ts` #6 |

---

## 🛠️ Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | Next.js (App Router), React, TypeScript, Tailwind CSS, Lucide Icons, Recharts |
| **Backend & Realtime** | Supabase (PostgreSQL, Row-Level Security, Anonymous Auth, Realtime Sync, RPCs) |
| **Client-Side Security** | Web Crypto API (`AES-256-GCM`, `PBKDF2-SHA256`) |
| **Exports & Media** | `jspdf`, `jspdf-autotable`, `jszip`, File System Access API |
| **Testing** | Vitest (14 automated unit tests covering split fairness, integer math, Bitmask DP & settlements) |

---

## 🚀 Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment variables:**
   ```bash
   cp .env.example .env.local
   ```
   Fill in `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and optionally `GEMINI_API_KEY`.
3. **Initialize Supabase Database (Exact Order):**
   - Run **`supabase/master_setup.sql`** in the Supabase SQL Editor.
   - Then run **`supabase/02_complete_migrations.sql`** in the Supabase SQL Editor.
   - Enable **Anonymous Sign-Ins** under *Supabase → Authentication → Providers*.
4. **Verify tests, lint & run:**
   ```bash
   npm test
   npm run lint
   npm run build
   npm run dev
   ```

---

## 🙏 Credits & Acknowledgments

- **Open-Source Libraries:** Next.js, React, Tailwind CSS, Supabase JS, Lucide React, Recharts, jsPDF (`jspdf-autotable`), JSZip, Zod, Vitest.
- **AI Assistance:** Architecture iteration, edge-case testing, and code audits were assisted by Gemini & Claude.