# Whitebeat (prototype)

Use the user's development rules. Standalone TypeScript + Vite + three.js HTML5 biathlon arcade, no backend, accounts or database. This is the 2–3 day PROTOTYPE of one sprint race on one stadium loop (spec: /home/claude/research/biatlon.md, designer section and critic conditions). State: docs/STATUS.md, decisions: docs/LOG.md.

## Structure

- `src/game/logic/`: pure deterministic rules: the loop's gradient and plan (`track.ts`), skiing physics and heart rate (`skier.ts`), the shooting bout (`shooting.ts`), the race with rivals, drafting, range and penalty loops (`race.ts`), the one-thumb bot (`bot.ts`), tuning (`config.ts`). No DOM, no `Date.now()`, no `Math.random()`, no storage. Fixed 60 Hz step.
- `src/game/render3d/`: three.js stadium and forest (`world.ts`, `layout.ts`, `stadium.ts` with the sprite crowd and banner boards, `forest.ts` with the sprite trees), sky with the mountain panorama and treeline rings (`scenery.ts`), snow and the corduroy course (`snow.ts`), the picture assets with lazy full-size upgrade (`assets.ts`, files in `public/assets/`), HDRI light (`environment.json`, generated), the CC0 athlete with procedural poses (`athlete.ts`, `poses.ts`, model in `public/models/`, see THIRD_PARTY_NOTICES.md), particles (`effects.ts`), the race view and cameras (`view.ts`). Reads the race state, never changes it.
- `tools/athletes.ts` (`npm run athletes`): Mixamo FBX (outside the repo, never committed raw) → `public/models/racer.glb` + `public/assets/athlete*.webp`. `tools/props.ts` (`npm run props`): Poly Haven boulder → `public/models/props.glb`. Never edit those outputs by hand.
- `src/game/storage/`: versioned save in localStorage. `src/game/feedback/`: synthesised Web Audio.
- `src/ui/`: HUD (`hud.ts`) and DOM screens (`screens.ts`). `src/i18n/en.json`, `cs.json`: player-facing text, English default.
- `src/styles/tokens.css`: the only source of colours, type, spacing and motion.
- `tools/assets.py` (`npm run assets`, Python 3 + numpy + Pillow): rebuilds `public/assets/*.webp` and `environment.json` from the sources outside the repo (owner's AI pictures, Poly Haven HDRI); never edit those outputs by hand.
- `tools/sim.ts`: logic-only kill-criteria simulation. `tools/capture/`: screenshots, stepped-clock video, CPU perf. `rig.html` + `tools/rig-debug.ts`: dev-only pose check (not in the build).

Generated paths (leave out of review diffs): `package-lock.json`, `dist/`, `test-results/`, `public/assets/`, `public/models/racer.glb`, `public/models/props.glb`, `src/game/render3d/environment.json`.

Run npm run lint, npm run typecheck, npm test, npm run build and npm run test:e2e before handoff. E2E port comes from `E2E_PORT` (default 49617); Chrome from `CHROME_PATH` (default /usr/bin/google-chrome).
