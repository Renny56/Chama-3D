# Chama 3D Command Center

Interactive **3D Chama & Asset Command Center** (`Baraka Umoja Chama & Investment`) with global lookups (`Ctrl+K`), M-Pesa Daraja 2.0 callbacks, eSMS/Africa's Talking DLR tracking, Supabase Realtime sync, RBAC permissions, and a deploy-ready Express webhook server.

## Structure
- `index.html` — Full standalone 3D frontend (Three.js + OrbitControls + Tailwind + Supabase JS v2).
- `server.js` — Production Express server exposing M-Pesa Daraja STK/C2B/B2C, eSMS DLR, and HMAC-verified MMF yield webhook callbacks.
- `api/index.js` — Vercel serverless wrapper exporting `server.js` for `/api/*` and `/webhooks/*`.
- `supabase/schema.sql` — Ready-to-run PostgreSQL / Supabase schema (`chama_snapshots`, `members`, `contributions`, `payouts`, `occasional_functions`, `assets`, `meetings`, `esms_notifications`, `callback_logs`, `admin_permissions`).
- `vercel.json` — Serverless routing config for Vercel deployment.
- `.env.example` — Environment variables template (copy to `.env`, never commit secrets).

## 1. Database Setup (Supabase)
1. Create a new Supabase project.
2. Open **SQL Editor** and run `supabase/schema.sql`.
3. Copy your **Project URL** and **Anon Key** into the app's **Integrations Hub → Supabase Cloud Sync** panel.
4. For production, replace the demo RLS policy on `chama_snapshots` with authenticated `auth.uid()` policies.

## 2. Run Locally
```bash
cp .env.example .env
npm install
npm start
```
Open `http://localhost:3000`.

## 3. Deploy
- **GitHub Pages (Frontend only):** Enable Pages on branch `main` root folder (`index.html`).
- **Vercel (Frontend + Callback API):** Import the Git repo, set the `.env` variables in Vercel Project Settings, and deploy. Point Daraja & eSMS callback URLs to `https://<your-app>.vercel.app/webhooks/...`.
- **Render / Railway:** Connect repo, start command `npm start`, add env vars from `.env.example`.

Developed by **Renson**.
