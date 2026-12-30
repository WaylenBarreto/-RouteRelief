# RouteRelief Deployment Guide (Render + Vercel)

This project runs identically both **locally on your PC** (no `.env` files needed) and **in production** with:

- **Backend API + 3D City Simulation + WebSockets** → **Render** (`render.yaml` + `backend/Dockerfile`)
- **Operations Dashboard** → **Vercel** (`dashboard/vercel.json`)
- **Flutter Companion App** → Android APK (and optionally Flutter Web on Vercel)

---

## 1. Local PC Development (Unchanged)

No environment variables are required locally — all defaults stay identical (`127.0.0.1:8000`, `127.0.0.1:5173`, `127.0.0.1:4173`):

```powershell
# Terminal 1: Backend & 3D simulation (use 0.0.0.0 so phones on Wi-Fi can connect)
cd .\backend
.\.venv\Scripts\python.exe -m uvicorn backend.app:app --host 0.0.0.0 --port 8000

# Terminal 2: Operations dashboard
cd .\dashboard
npm run dev -- --host 127.0.0.1 --port 5173
```

---

## 2. Deploy Backend + 3D Simulation on Render

1. Push your latest commit to GitHub (`origin`).
2. In **Render Dashboard → New → Blueprint**, select your GitHub repository (`WaylenBarreto/-RouteRelief`). Render reads [`render.yaml`](render.yaml) automatically.
3. During Blueprint setup, Render will ask for 3 environment variables (you can update them after Vercel gives you the dashboard URL):
   - `CORS_ORIGINS` = `http://127.0.0.1:5173,http://localhost:5173` *(update in Step 4 after deploying Vercel)*
   - `CORS_ORIGIN_REGEX` = *(leave blank, or `https://.*\.vercel\.app` to allow preview URLs)*
   - `VITE_DASHBOARD_URL` = `http://127.0.0.1:5173/` *(update in Step 4 after deploying Vercel)*
   - `ROUTERELIEF_AUTO_SEED` is already set to `1` so a fresh/restarted Render Free container automatically creates a clean Panjim showcase scenario.
4. Wait for the Docker build to finish and copy your live backend URL, e.g.:
   `https://routerelief-backend.onrender.com`
5. Verify: open `https://routerelief-backend.onrender.com/api/health` → expect `{"status":"ok","service":"RouteRelief","local_only":false}` (once `CORS_ORIGINS` is set).

> **Upgrading to persistent storage later (optional):** If you switch Render from `free` to `starter`, attach a **1 GB Persistent Disk** mounted at `/data` and set `ROUTERELIEF_DATA_DIR=/data`. Git-tracked Panjim fixtures remain safely in the image.

---

## 3. Deploy Operations Dashboard on Vercel

1. In **Vercel Dashboard → Add New → Project**, import the same GitHub repository.
2. Configure:
   - **Root Directory:** `dashboard`
   - **Framework Preset:** Vite *(auto-detected from [`dashboard/vercel.json`](dashboard/vercel.json))*
3. Add **Environment Variables** (Production & Preview):
   - `VITE_API_BASE_URL` = `https://routerelief-backend.onrender.com` *(no trailing slash)*
   - `VITE_SIMULATION_URL` = `https://routerelief-backend.onrender.com/` *(with trailing slash)*
4. Click **Deploy** and copy your Vercel URL, e.g.:
   `https://routerelief.vercel.app`

---

## 4. Wire Render Back to Vercel (Required for CORS & Return Link)

Back in **Render → routerelief-backend → Environment**:

1. Set `CORS_ORIGINS` (comma-separated, **no trailing slashes**):
   ```text
   https://routerelief.vercel.app,http://127.0.0.1:5173,http://127.0.0.1:4173
   ```
   *(If you also deploy Flutter Web on Vercel, append `,https://your-flutter-web.vercel.app`.)*
2. Set `VITE_DASHBOARD_URL` (**with trailing slash**):
   ```text
   https://routerelief.vercel.app/
   ```
3. Save changes and trigger **Manual Deploy → Clear build cache & deploy** so `VITE_DASHBOARD_URL` is baked into the 3D simulation frontend and `CORS_ORIGINS` takes effect.

---

## 5. Keep Render Free Awake for 6 Days of Judging

1. Sign up for free at **UptimeRobot** (or **cron-job.org** / **Better Stack**).
2. Create an **HTTP(s)** monitor:
   - **URL:** `https://routerelief-backend.onrender.com/api/health`
   - **Interval:** **5 minutes** *(under Render's 15-minute idle sleep threshold)*
   - Enable email alerts so you know immediately if the backend ever restarts or goes down.

> **Important caveat on Render Free:** Keeping the service pinged avoids the 15-minute idle spin-down, **but** Render Free still uses an ephemeral filesystem — any redeploy or platform restart wipes `routerelief.sqlite` (chat messages & user-created scenarios). Thanks to `ROUTERELIEF_AUTO_SEED=1`, the Panjim showcase scenario will always reappear automatically on restart. For guaranteed zero-wipe persistence across 6 days, switch the Render plan to **Starter** with a 1 GB disk at `/data`.

---

## 6. Build the Production Flutter App (HTTPS)

Once Render is live, rebuild the APK pointing to your HTTPS backend (automatically uses `wss://` for WebSockets and embeds the `?readonly=1` 3D view over HTTPS — works on **any** Wi-Fi or mobile network without your PC):

```powershell
cd .\routerelief_flutter_app
flutter build apk --release --dart-define=ROUTERELIEF_API_BASE_URL=https://routerelief-backend.onrender.com
```

Output: `routerelief_flutter_app\build\app\outputs\flutter-apk\app-release.apk`.

*(Optional)* Build Flutter Web to host on Vercel/Cloudflare Pages:
```powershell
flutter build web --release --dart-define=ROUTERELIEF_API_BASE_URL=https://routerelief-backend.onrender.com
```

*(If you already installed the older APK on your phone, update **Profile & Settings → Backend API Base URL** to `https://routerelief-backend.onrender.com` and tap **Save & test connection**.)*

---

## 7. Pre-Judging Smoke Test Checklist

- [ ] `https://<render-url>/api/health` returns `{"status":"ok",...}`
- [ ] `https://<vercel-url>` loads Panjim dataset with zero browser CORS errors
- [ ] **New simulation** opens `https://<render-url>/?scenario_id=...` with working 3D WebGL & PMTiles
- [ ] **Dashboard** button inside the 3D view returns to `https://<vercel-url>/`
- [ ] PDF/CSV/GeoJSON report downloads succeed from the dashboard
- [ ] Flutter APK connects over **mobile data** (Wi-Fi off): Home KPIs, Live 2D Map, 3D View, Alerts, and Community Chat (`wss://`) all work
- [ ] UptimeRobot 5-minute monitor is green
