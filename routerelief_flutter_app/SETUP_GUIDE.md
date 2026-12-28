# Setup Guide

## 1. Prerequisites

- Flutter stable (`>= 3.41`, Dart `>= 3.4`) — check with `flutter doctor`.
- Existing RouteRelief FastAPI backend running on port `8000`.
- For Chrome testing: Google Chrome installed.
- For Android builds: Android Studio + Android SDK + JDK.

## 2. Start the existing backend

From the repository root (`-RouteRelief/`), start `backend/` using the root `README.md` instructions. Verify it responds at:

- http://127.0.0.1:8000/api/health

> If the backend needs to be reachable from a physical Android phone on the same Wi-Fi, bind uvicorn to your LAN IP (or `0.0.0.0` on a private trusted network only) and allow TCP port `8000` in Windows Firewall for the **Private** profile only. Do not expose port `8000` publicly.

## 3. Run Flutter on Chrome (no phone needed)

Use port **`4173`** because the backend CORS allowlist already permits `http://127.0.0.1:4173` and `http://localhost:4173` (while the admin dashboard uses `5173`):

```powershell
cd routerelief_flutter_app
flutter pub get
flutter run -d chrome --web-port 4173 --web-hostname 127.0.0.1
```

In the app's **Profile & Settings**, keep Backend API Base URL as `http://127.0.0.1:8000`.

## 4. Run on Android Emulator

```powershell
cd routerelief_flutter_app
flutter pub get
flutter run
```

The emulator automatically uses `http://10.0.2.2:8000`.

## 5. Run on a Physical Android Phone

1. Run `ipconfig` on your PC and note the Wi-Fi IPv4 address (e.g. `192.168.1.10`).
2. Connect phone and PC to the same Wi-Fi.
3. Open **Profile & Settings** in the app and set Backend API Base URL to `http://192.168.1.10:8000`.
4. Tap **Save & test connection**.

## 6. Linking an active scenario ID

Because the backend has no `GET /api/scenarios` or `GET /api/active-scenario` endpoint yet:
1. Open the admin web dashboard (`http://127.0.0.1:5173`).
2. Copy the scenario ID from the URL (`scenario_id=...`) or DevTools → Application → Local Storage → `routerelief-live-scenario`.
3. Paste it into **Simulations → Link scenario ID** or **Profile & Settings → Active Scenario ID**.

## 7. Verify & Build

```powershell
flutter analyze
flutter test
flutter build web --release
flutter build apk --debug
```

Debug APK output path: `build\app\outputs\flutter-apk\app-debug.apk`.
