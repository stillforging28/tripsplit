# TripSplit × Buddy 🧭💸🔒

**Plan Multi-Stop Trips. Split Costs Without Drama. Keep Every Penny & Chat 100% Private.**

TripSplit × Buddy is a privacy-first, real-time collaborative trip planning and expense management web application built for group travel—zero signup required.

---

## ✨ Core Features

### 1. Collaborative Multi-Stop Itinerary & Google Maps Integration 🗺️
- Build, reorder, edit, and insert mid-route stops in real time with optimistic concurrency control.
- Assign travel modes per leg (`Car`, `Train`, `Bus`, `Flight`, `Bike`, `Walk`), stay durations, arrival/departure timestamps, and stop notes.
- One-click **Full Multi-Stop Route** and **Per-Leg Directions** launchers directly in official Google Maps (live traffic, satellite view, and turn-by-turn navigation).

### 2. Zero-Drift Financial Engine & Multi-Payer Splitting ⚖️
- **Integer Paise Arithmetic:** All amounts are stored and calculated in integer paise (`1 INR = 100 paise`) to eliminate floating-point rounding drift.
- **Single & Multi-Payer Support:** Split bills paid jointly by multiple members (e.g., *Aman ₹200 + Neha ₹600 = ₹800*) across equal or exact shares.
- **Late-Joiner & Early-Leaver Fairness:** Automatically filters expense eligibility based on each member's `joined_date` and `left_date`, with an *Upfront Fixed Cost* toggle and admin override badges.
- **Plain-English Split Explanations:** Every expense card auto-generates a crisp 1–2 line summary explaining who paid, who gets back, and who owes.
- **Optimal Debt Simplification:** Uses **Exact Bitmask DP** ($N \le 12$) with a deterministic Greedy fallback ($N > 12$) to minimize total settlement transfers.

### 3. Zero-Leak Privacy Architecture 🔐
- **End-to-End Encrypted Group Chat & 1-on-1 DMs:** Messages are encrypted client-side in the browser using **Web Crypto API (`PBKDF2` + `AES-256-GCM`)** before hitting Supabase. Each 1-on-1 DM derives an isolated pairwise key—even the database admin or group leader cannot read DMs. Includes a live **"Peek Raw DB Ciphertext"** verifier.
- **Zero-Penny External AI Leak:** Expense parsing, debt settlement, payment reminders, and PDF/CSV report generation execute **100% on-device**. Financial data never leaves the user's browser to any external LLM.
- **Local-Only Trip Camera & Auto-Folder Vault:** Capture photos via mobile rear camera or live webcam directly into an auto-created device folder (`TripSplit - <TripName>`) using the File System Access API, backed by local `IndexedDB` and 1-click `.zip` folder export—zero cloud image uploads.

### 4. Buddy AI, Auto-Reminders & Auto-PDF Reports 🤖📄
- **Scoped Route Safety Advisor:** Strictly sends only `(locationName, travelMonth)` to evaluate seasonal travel hazards (monsoon landslides, winter closures like Kedarnath in December) using Layer-1 deterministic rules + shared Postgres caching + optional Gemini enrichment.
- **Auto Payment Reminders:** Configurable `Off` / `Daily` / `Weekly` local encrypted reminders posted to Group Chat or private 1-on-1 DM nudges.
- **Automatic PDF & CSV Report on Trip Close:** Locking a trip freezes edits and immediately auto-downloads `TripSplit - <TripName> - <Date>.pdf` containing the itinerary, minimized settlement plan, member summary, and complete ledger.
- **Pro vs. Bakchod Tone Mode & Interactive Game Tour:** Switch between crisp professional copy and Indian gang banter, plus a one-time skippable bouncing-arrow onboarding walkthrough.

---

## 🛠️ Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | Next.js (App Router), React, TypeScript, Tailwind CSS, Lucide Icons, Recharts |
| **Backend & Realtime** | Supabase (PostgreSQL, Row-Level Security, Anonymous Auth, Realtime Sync, RPCs) |
| **Security & Privacy** | Browser Web Crypto API (`AES-256-GCM`, `PBKDF2-SHA256`), Local `IndexedDB` |
| **Exports & Utilities** | `jspdf`, `jspdf-autotable`, `jszip`, File System Access API, Zod |
| **Testing** | Vitest (unit tests for split fairness, integer paise math & Bitmask DP) |

---

## 🚀 Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   Create `.env.local` in the project root:
   ```env
   NEXT_PUBLIC_SUPABASE_URL=your_supabase_project_url
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
   # Optional: enriches seasonal route safety (never receives financial/PII data)
   GEMINI_API_KEY=your_gemini_api_key
   ```

3. **Run database setup:**
   Execute your SQL setup & migration scripts in the Supabase SQL Editor (tables, RLS policies, RPCs, composite indexes, and Realtime publication). Ensure **Anonymous Sign-Ins** are enabled under *Supabase → Authentication → Providers*.

4. **Verify tests & start dev server:**
   ```bash
   npm test
   npm run dev
   ```

---

## 📈 Production & Scaling Readiness
- **Client-Offloaded Compute:** E2EE cryptography, PDF/ZIP generation, photo storage, and expense parsing run on-device, keeping server CPU/RAM minimal.
- **Database & Realtime Hardening:** Composite indexes on hot RLS paths, self-cleaning rate-limit tables, bounded in-memory API caches, and debounced/deduplicated Realtime refreshes.
- **Graceful Resilience:** Global React Error Boundary prevents white-screen crashes on transient network errors.