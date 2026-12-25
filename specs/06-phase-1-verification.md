# 06 — Phase 1 Verification

## Goal

Prove the offline application is type-safe, tested, production-buildable and free of legacy vanilla assets before starting the backend.

## Checklist

1. `npm install` (or `npm ci`) completes; no peer dependency errors.
2. `npm run typecheck` — `tsc -b` passes for app, node and worker projects.
3. `npm run test:unit` — Vitest unit suites pass (`tests/unit/**/*.test.ts`):
   - `engine.test.ts`: rules, Snake Eyes, doubles, bust, hold/win, timeout, undo snapshot, configs, dice bounds.
   - `ai.test.ts`: difficulty thresholds and legal/deterministic choices.
   - `localGame.test.ts`: reducer, undo limits, timer/pause/timeout, AI mode, persistent settings.
   - `storage.test.ts`: v4 round trip/sanitization, v3 migration, legacy stats, corrupt data.
   - `protocol.test.ts`: code/guest validation, client/server message parsing, config requests, summary helper.
4. `npm run build` — TypeScript passes and Vite emits `dist/index.html` plus hashed JS/CSS.
5. Legacy files (`script.js`, `style.css`, unused `dice-*.png`) are removed after the React port is confirmed so only one implementation remains.
6. `npm run dev` serves the built React app at `http://localhost:5173` and proxies `/api` to port 8787 for the next phase.

## Expected evidence

- Unit suite summary: 5 files, 50 tests passing.
- Vite build output lists `dist/index.html`, one CSS bundle and one JS bundle.
- No browser console errors on load; local, vs-AI and settings interactions operate without network calls.
