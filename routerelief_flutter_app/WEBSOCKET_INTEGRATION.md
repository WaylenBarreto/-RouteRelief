# WebSocket Integration Reference

Both WebSocket endpoints are live in `backend/backend/app.py` and automatically derived by the Flutter app from the configured Backend API Base URL (`http://` → `ws://`, `https://` → `wss://`).

## 1. Scenario Discovery & Live Updates — `WS /ws/events`

- On connect, the server sends:
  ```json
  {
    "type": "connected",
    "active_scenario_id": "SCN-...",
    "scenarios": [...],
    "timestamp": "ISO-8601 UTC"
  }
  ```
- Whenever the admin dashboard creates, updates, undoes, resets, clears debris, approves a plan, or triggers a facility incident, the backend updates `active_scenario_id` in SQLite and broadcasts:
  ```json
  {
    "type": "scenario_created" | "scenario_updated",
    "scenario_id": "SCN-...",
    "active_scenario_id": "SCN-...",
    "revision": 2,
    "phase": "disrupted",
    "snapshot_id": "SNAP-...",
    "timestamp": "ISO-8601 UTC"
  }
  ```
- Keepalive: client sends `{"type":"ping"}`, server replies `{"type":"pong"}`.
- The Flutter app keeps REST polling as a fallback if the WebSocket drops.

## 2. Multi-User Community Group Chat — `WS /ws/community`

- Connect with `ws://<host>:8000/ws/community?display_name=<url-encoded>`.
- Messages are persisted in SQLite (`community_chat_messages` table).
- On connect, server sends recent history and broadcasts presence:
  - `{"type":"history","messages":[...],"online_count":N}`
  - `{"type":"presence","online_count":N}`
- Client → Server:
  - `{"type":"send","text":"Road near Patto is flooded"}` (max 1000 chars)
  - `{"type":"typing"}`
- Server → Clients:
  - `{"type":"message","id":"MSG-...","sender":"Alice","text":"...","created_at":"ISO-8601 UTC"}`
  - `{"type":"typing","sender":"Alice"}` (sent to other clients)

> Note: The backend has no user authentication, so `display_name` is self-reported. Keep the server on your trusted local LAN.
