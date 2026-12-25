# 01 — Project Foundation

## Goal

Replace the single-file vanilla frontend with a typed React + Vite application that keeps the existing Pig Game behaviour and visual language while preparing a shared rules layer for a live multiplayer backend.

## Scope

- Root `package.json` with scripts:
  - `dev` — Vite on `http://localhost:5173` with `/api` proxied (HTTP + WebSocket) to `http://127.0.0.1:8787`.
  - `build` — `tsc -b && vite build`, emitting static assets to `dist/`.
  - `typecheck` — `tsc -b` across app, node and worker projects.
  - `test`, `test:unit`, `test:worker` — Vitest suites.
  - `worker:dev` — build the frontend, then `wrangler dev --port 8787`.
  - `worker:serve` — run Wrangler without rebuilding (fast backend iteration).
  - `deploy` — build, then `wrangler deploy`.
- Runtime dependencies: React 19, Radix-backed shadcn/ui primitives (Button, Input, Switch, Select, Dialog, AlertDialog, Popover, Tabs, Sonner), `lucide-react`, Tailwind CSS v4, `tw-animate-css`, `sonner`.
- Project references: `tsconfig.app.json` (browser code + `shared`), `tsconfig.node.json` (Vite/Vitest configs), `tsconfig.worker.json` (worker, shared code and tests). Strict mode, `noUnusedLocals`, `noUnusedParameters`, `verbatimModuleSyntax`, `erasableSyntaxOnly`.
- Vite aliases `@` → `src/` and `@shared` → `shared/`.
- `index.html` mounts `#root` and loads `src/main.tsx`. No React `StrictMode` (avoids double WebSocket auto-join effects).
- `src/index.css` establishes Tailwind v4 tokens, shadcn CSS variables, light/dark palettes, the four accent palettes (Rose, Zinc, Blue, Emerald) and the Pig-specific component stylesheet derived from the previous design.

## Acceptance criteria

- `npm run typecheck` and `npm run build` succeed from a clean install.
- The built `dist/` contains only the React application shell, hashed CSS/JS assets, and has no references to legacy `script.js`, `style.css` or PNG dice.
- Light/dark and all four accent palettes can be switched at runtime via classes/data attributes on `<html>`.
- Every visible control uses a shared primitive or a documented Pig CSS class.

## Verification

Covered by `npm run build` in spec 06.
