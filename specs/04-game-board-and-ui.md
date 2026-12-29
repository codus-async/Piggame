# 04 — Game Board and Core UI

## Goal

Recreate the two-panel Pig board as reusable React components with shadcn/ui primitives and the original visual identity.

## Components

- `src/components/Die.tsx` + `src/components/Dice3DStage.tsx` — the dice stage lazy-loads a Three.js scene (`src/three/diceScene.ts`) backed by the `cannon-es` rigid-body simulation in `src/three/dicePhysics.ts`. Flicks launch the dice in the pointer direction; they tumble and bounce off the felt, tray walls and each other before a short guided landing onto the authoritative face. `rollSeq` starts a physics roll for every throw (local human/AI and online own/opponent). The SVG dice remain in the DOM for accessibility (1 pip highlighted in the accent colour) and as the fallback when WebGL is unavailable or reduced motion is preferred.
- `src/components/PlayerPanel.tsx` — one half of the board:
  - Editable inline name (Enter/blur commits, Escape reverts, sanitized by the engine); AI seats, opponents and offline states are not editable.
  - Presence dot when supplied (online seat available/offline/waiting).
  - Large banked score with subtle 3 px progress tracks toward the target; turn-current points with a bump animation when they change.
  - Active/winner/thinking visual states and accessible labels; no pill clutter.
- `src/components/CenterControls.tsx` — floating stack centred over the 1 px seam:
  - Reserved timer slot showing whole seconds and a hairline progress track when the timer is enabled (never shifts layout).
  - Dice row (two slots only when two dice are configured), Roll and Hold actions with keyboard hints, and a reserved Undo slot that is invisible/disabled online.
- `src/components/Header.tsx` — Pig brand, interactive centre caption (settings summary locally, room code/status online) and only the corner controls: New game (turns into Leave room in an online room), Activity, Mute, Settings.
- `src/App.tsx` — orchestrates hooks, theme application, views, dialogs and shortcuts:
  - Local vs online view selection; online snapshot fully replaces the local board while in a room.
  - Light/dark class, `data-accent`, `color-scheme` and `theme-color` meta run from UI preferences.
  - Online countdown uses `turnEndsAt`, the server clock offset and a 200 ms visual interval; warning tick sounds for the final seconds.
  - Keyboard shortcuts ignore inputs/selects/modifiers/repeats and native button activation:
    - `R` / `Space` roll, `H` / `Enter` hold, `U` undo (local only), `N` new game (local only), `S` toggles settings when no modal is open, `M` toggles mute. `Esc` is owned by Radix overlays.
  - New game asks for confirmation only when a local match has points on the board; leaving an online room always confirms.
  - Layout: app shell with max width, board using `1fr 1fr` columns, 1 px seam, responsive stacking/narrow layout rules.

## Acceptance criteria

- Board components render solely from props, with no direct game-state reads.
- Center controls stay centred on the seam on desktop and within the screen on mobile; the timer and undo areas are always reserved.
- In online rooms the Undo affordance is hidden/disabled, and controls reflect only the local seat's permissions.

## Verification

Type-checked and bundled by `npm run build`; exercised by the online smoke test in spec 11.
