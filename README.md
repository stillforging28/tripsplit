# TripSplit × Buddy 🧭💸🔒

**Plan Multi-Stop Trips. Split Costs Without Drama. Collaborate Live With Zero Signup.**

🔗 **Live Demo:** [https://tripsplit-vert.vercel.app/](https://tripsplit-vert.vercel.app/)  
*(No login required — click **Try Live Rajasthan Demo** on the home page, or open the 6-character Join Code on a second device/incognito tab to test live Realtime sync!)*

---

## 📸 Screenshots

| Live Balances & Plain-English Splits | Encrypted Chat (Stickers, GIFs & Ciphertext Peek) |
| :---: | :---: |
| ![Expenses & Split Breakdown](public/screenshots/expenses.png) | ![Encrypted Chat](public/screenshots/chat.png) |

| Shared Squad Photo Vault & Camera | Optimal Settlement & Analytics |
| :---: | :---: |
| ![Shared Photo Vault](public/screenshots/photos.png) | ![Settlement & Charts](public/screenshots/settle.png) |

---

## ✨ Core Features

- **Multi-Stop Collaborative Itinerary & Google Maps:** Add, reorder, edit, and insert mid-route stops with travel modes and notes, plus 1-click full multi-stop and per-leg Google Maps navigation links.
- **Zero-Drift Multi-Payer Expense Engine:** Supports single and multi-payer bills (*e.g., Aman ₹200 + Neha ₹600 = ₹800*), Equal & Exact splits, selectable trip base currency, Cash/UPI budget pool with a 15% safety buffer, and auto-generated plain-English split explanations.
- **Encrypted Trip Chat (Group & 1-on-1 DMs):** Client-side **Web Crypto API (`PBKDF2` + `AES-256-GCM`)** encryption for text, custom trip stickers, and GIFs before saving to Supabase, with live Group vs. DM unread badges, notifications, and a *"Peek Raw DB Ciphertext"* inspector.
- **Shared Squad Camera & Auto-Folder Sync:** Real-time shared trip photo album synced across all squad devices via Supabase Realtime, with live camera Flip/Rotate controls, auto-mirroring & synced deletion to a local device folder (Chrome/Edge File System Access API), and 1-click `.zip` folder export.
- **Buddy AI (Privacy-Scoped) & Auto-PDF Reports:** Route safety checks strictly transmit only `(locationName, travelMonth)` to evaluate seasonal hazards (deterministic rules + shared DB cache + optional Gemini enrichment). Expense drafting, payment reminders, and closing PDF/CSV reports run **100% on-device**.

---

## 🧮 How Late-Joiner & Settlement Logic Works

1. **Integer Subunit Arithmetic (Zero Rounding Drift):**
   Every expense is converted to integer paise/subunits (`100` units = `1.00`) before splitting. Equal splits distribute remainders deterministically (`+1` subunit to the first $R$ participants) so $\sum \text{shares} = \text{total}$ always holds with zero floating-point drift.
2. **Late-Joiner & Early-Leaver Eligibility:**
   For any non-fixed expense on date $D$, a member is automatically eligible if and only if:
   $$\text{joined\_date} \le D \quad \text{and} \quad (\text{left\_date is null} \lor D \le \text{left\_date})$$
   Members outside this window are excluded (`₹0` charged) unless an admin toggles **Upfront Fixed Cost** (e.g., pre-booked hotel/tickets) or applies an explicit admin override.
3. **Optimal Debt Simplification (Bitmask DP + Greedy Fallback):**
   Each member's net balance is computed as $\text{net}_i = \text{paid}_i - \text{consumed}_i$ (with $\sum \text{net}_i = 0$).
   - For $N \le 12$ non-zero balances, an exact **Bitmask Dynamic Programming** solver ($O(N \cdot 2^N)$) finds the maximum number of disjoint zero-sum subsets $k$, reducing total settlement transfers to the theoretical minimum $N - k$.
   - For $N > 12$, a deterministic **Greedy Matcher** pairs largest debtors with largest creditors in $O(N \log N)$.

---

## 🛠️ Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | Next.js (App Router), React, TypeScript, Tailwind CSS, Lucide Icons, Recharts |
| **Backend & Realtime** | Supabase (PostgreSQL, Row-Level Security, Anonymous Auth, Realtime Sync, RPCs) |
| **Client-Side Security** | Web Crypto API (`AES-256-GCM`, `PBKDF2-SHA256`) |
| **Exports & Media** | `jspdf`, `jspdf-autotable`, `jszip`, File System Access API |
| **Testing** | Vitest (unit tests for split fairness, integer math & Bitmask DP) |

---

## 🚀 Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment variables:**
   Copy `.env.example` to `.env.local` and fill in your keys:
   ```bash
   cp .env.example .env.local
   ```
3. **Initialize Supabase Database:**
   Run the SQL files inside `supabase/` in order in the Supabase SQL Editor, and enable **Anonymous Sign-Ins** under *Authentication → Providers*.
4. **Test & Run:**
   ```bash
   npm test
   npm run dev
   ```