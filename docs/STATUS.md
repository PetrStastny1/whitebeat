# Status — Whitebeat prototype

- Goal: 2–3 day prototype of one sprint race on one stadium loop, with kill criteria measured (spec /home/claude/research/biatlon.md).
- Branches: `prototype` → `look` → `assets` → `athletes` (main has only the initial commit). Local repo, no remote, nothing pushed or deployed.
- Checks (2026-12-20): lint OK, typecheck OK, unit tests 16/16, build OK, e2e 2/2 on E2E_PORT 49617.

## Branch `look` (2026-12-20): the reference look

- One look as close as practical to Petr's reference picture (LOG "Look: the reference frame"): procedural
  mountains and sky, snow-laden spruce forest, corduroy track with classic grooves, red course flags, rocks,
  stadium with ~1 000 spectators, screen, floodlights, flags, boards; athlete with suit panels, bibs, rifle on the
  back, skating pose; post chain (MSAA, bloom, ACES, grade, vignette); reference-style HUD (EN/CS, landscape and
  portrait); adaptive quality 3→0 saved per device, `?q=` pins it.
- Frames: `/mnt/user-data/outputs/whitebeat-look-ref-1..3.jpg` (1672×941), `whitebeat-look-ref-portrait.jpg`
  (390×844), `whitebeat-look-vs-ref.jpg` (reference | game). Capture: `node tools/capture/look.ts <url> <out> w h q name:s…`.
- Checks: lint, typecheck, unit 16/16, build OK (dist 1.3 MB, JS 207 kB gzip), e2e 2/2 (e2e pins `q=0` and waits up
  to 25 s for the range: software GL is slow with the new scene).
- Perf (`tools/capture/perf.ts`, software GL, dev build, stadium approach; few frames, so ±50 %): game JS per frame
  1× ≈ 2–6 ms, 4× CPU ≈ 6–38 ms (phone viewport, level 3, worst); draw calls 85–147; triangles incl. shadow pass
  ≈ 500–590 k at level 3, 350–410 k at level 0. **Over the budgets** (phone 120 / 250 k, desktop 150 / 400 k):
  next cuts are a mountain LOD, an impostor for far trees, and the crowd as camera-facing cards.
- Gaps vs the reference: no photo/HDRI/PBR assets (Poly Haven blocked by the network allow-list), stylised
  low-poly athlete and crowd, trees read as stylised, the scope view is plain, real GPU fps unmeasured.

## Branch `assets` (2026-12-20): real assets

- Local branch from `look`, nothing pushed or deployed. Frames: `/mnt/user-data/outputs/whitebeat-assets-1..3.jpg`
  (1672×941: skiing like the reference, stadium approach, range), `whitebeat-assets-portrait.jpg` (390×844 @2×),
  `whitebeat-assets-vs-ref.jpg`. Capture: `node tools/capture/look.ts <url> <out> w h 3 1:236 2:278 setup:range`
  (now draws only the last 3 frames and waits for the full-size pictures: ~10 s a shot instead of ~3 min).
- Scene: owner's AI mountain panorama in the sky dome (mirrored band, top blended into the sky), two treeline card
  rings, every spruce a camera-facing sprite card that casts its silhouette shadow, 16-fan sprite crowd that bobs,
  banner atlas on all boards and stand fronts, HDRI (Poly Haven Horn-Koppe) sky light as SH light probe + its 28°
  sun direction (blue shade), generated corduroy normal map with classic grooves and skate scuffs, sparkle only in
  sunlight, depth fog 45–520 m, snow berm on the range.
- Assets: `npm run assets` (tools/assets.py) → `public/assets/*.webp`: boot set (`-lo`) 120 kB, full set 874 kB
  fetched after the scene is up and swapped in. dist 2.3 MB (JS 207 kB gzip, athlete 0.42 MB).
- Perf (`tools/capture/perf.ts`, software GL, dev build, stadium approach): desktop q3 102 draw calls / 168 k
  triangles (all passes), phone q3 65 / 165 k, phone q0 82 / 153 k; capture views max 117 / 168 k. **Under the
  budgets** (desktop 150 / 400 k, phone 120 / 250 k; before: 158 / 590 k). Game JS 0.9–1.6 ms per frame at 1× CPU.
  Real GPU fps still unmeasured (no GPU here).
- Checks: lint, typecheck, unit 16/16, build, e2e 2/2 (E2E_PORT 49617).
- Gaps vs the reference: low-poly athlete and rivals (Mixamo pending), sprite trees turn with the camera and have
  no depth up close, stands/roofs/gantry still plain boxes, no rocky banks or snow-laden bank detail as in the
  reference, the track is wider and straighter (no curving corduroy into the stadium), sky a bit hazy above the
  panorama, the scope view is unchanged.

## v3: steering + sprint, forest corridor (branch `athletes`, 2026-12-20)

- **Controls** (Petr: no tapping, no hold/release): the skier runs by itself at a sustainable pace that follows the
  terrain (tuck downhill). Swipe (default): drag anywhere to move the line across the track; SPRINT button (bottom
  right, its ring = energy) held = more pace for energy and heart. Joystick (Settings): a floating stick, x steers,
  up = analogue sprint. Keys A/D/arrows + Space/W; gamepad left stick + A/RT. Rivals on your line block you (bump
  −4 %), the inside of a curve is shorter, drafting shows a cone behind rivals and a badge; a faint racing line.
  Running the tank dry: no sprint and a slower cruise until 40 % energy.
- Sim (`node tools/sim.ts 60`): smart (steers, drafts, inside line, sprints climbs, eases before the range) wins
  48 % with patient shooting / 32 % naive; sprint-everywhere 12–13 %; cruise and idle 0 %. Unit 18/18.
- Coach: touch to start → swipe round a rival → hold SPRINT on the first climb → let go before the range → tap on
  a target.
- **Look:** a forest corridor of fixed crossed cards (owner's forest-wall and hero spruce) 3–8 m off the track on
  both sides (fade when edge-on), the stadium backdrop band (mountains + far stadium), grandstand picture cards
  instead of box stands, the owner's corduroy texture on the track, flags every 10 m on both edges, camera low and
  close (skier right of centre, ~half the frame), sharpen + vibrance + S-curve, lighter bloom, smooth suit panels,
  slimmer rifle.
- Perf (software GL): capture views 71–134 calls / 164–250 k triangles; phone q0 96 / 212 k. Within budgets.
- Frames: `/mnt/user-data/outputs/whitebeat-v3-1..3.jpg`, `-portrait.jpg`, `-vs-ref.jpg`, `-controls-*.jpg`.
- Gaps: the course is a short loop, so the reference's long view to a far stadium is approximated by the painted
  backdrop; tree shadow stripes are lighter than in the reference; the athlete is still a male Mixamo figure in a
  skating pose; corridor cards can read flat from some angles.

## Navigation and settings (branch `athletes`, 2026-12-20)

- Title menu (Race, How to play = tutorial replay, Settings, language globe), settings gear and back arrow in the
  same top bar on every screen; round pause button (56 px) in the race; Esc/P pause, auto-pause on tab hide.
- Pause: Continue, Restart race, Settings, Quit (with confirmation). Results: Next race (career placeholder: a new
  seed), Race again (same seed), Menu. Settings: sound, music and effects volume (synthesised pad + effects),
  graphics Auto/Low/Medium/High (Auto = adaptive; the others pin levels 0/2/3), CS/EN, vibration (where the device
  has it), tutorial hints, reset progress with confirmation; saved in the v1 save (new fields default on load).
- Navy glass panels, white bold italic, cyan primary buttons, ≥ 52 px targets, visible focus rings. e2e 3/3 (new:
  pause → settings → back → continue, Esc, quit confirm → title, title gear → settings → back).
- Screens: `/mnt/user-data/outputs/whitebeat-ui-{desktop,phone}-1..6-*.jpg` (`node tools/capture/ui.ts`).

## Branch `athletes` (2026-12-20): controls, range view, Mixamo athletes, PBR snow, rocky banks

- Local branch from `assets`; nothing pushed or deployed. Petr's feedback first ("I can't see the targets",
  "I didn't understand the controls", "the tapping annoys me"), then the graphics.
- **Controls:** no taps at all. HOLD = push (a stride every period), RELEASE = glide (no pushes, the heart
  recovers; tuck by itself on descents). Rivals ease off before the red zone. Sim (`npm run sim -- 80`, human thumb
  with 0.25 s ± 0.08 reactions): smart hold/release 21–45 % wins (patient / naive shooter), podium 76–91 %; glide
  on descents only 11–25 %; hold all the way 6–8 % (24–28 s in the red); idle never finishes in the top 5.
- **First race coach** (save.races = 0, or `?tutorial`; `?notutorial` skips): the race waits on the line with a
  big ghost hand holding; a one-time "release · glide" hand on the first descent; "tap on a target" over the
  reticle in the first bout; "calm heart · steady aim" pointing at the heart dial before the range; a push/glide
  pictogram all race. **Heart dial** (calm/race/red zones, needle, bpm, a sight icon that wobbles as much as the
  rifle would).
- **Range:** the view cuts into the scope 0.9 s after arriving: the whole plate (five 115 mm black discs on white,
  numbers, lane board) fills the lens; the reticle (posts, hairs, red ring aperture, breath ring) moves over it;
  a hit flips the disc white with a flash and a green pop ring, a miss leaves a red cross and a red row dot.
  Prone hit zone (45 mm) shown as a grey ring in the black.
- **Athletes:** Mixamo Remy (`npm run athletes`, tools/athletes.ts): clips retargeted from the Kaya skeleton,
  clothes shrink-wrapped into a race suit, ~9.3 k triangles, one shared geometry, kit colours per racer in the
  shader (navy/red/white panels, black gloves and boots, the face from the body texture, body normal map),
  white caps, bibs, rifle on the back / in the hands, skis and poles. Procedural stride/double-pole/tuck on the
  Mixamo skeleton; Mixamo clips for start (breathing idle), prone + prone fire, standing aim, cheer and victory.
  Rivals beyond 30 m switch to the old low-poly LOD.
- **Scene:** PBR snow (Poly Haven snow_02 normal/roughness/albedo detail, two scales, over the corduroy, sparkle
  kept); rocky snow-covered banks from the Poly Haven boulder (462 triangles) with triplanar rock_face and a
  world-up snow cap, chunked; near-track firs as fixed crossed cards (parallax, shadows).
- **Perf** (`tools/capture/perf.ts`, software GL, stadium approach): desktop q3 114 calls / 242 k triangles; phone
  q0 93 / 197 k, phone q3 72 / 224 k; capture views max 133 / 261 k. **Within** the budgets (desktop 150 / 400 k,
  phone low 120 / 250 k). Game JS 1.7–1.9 ms/frame at 1× CPU. Real GPU fps unmeasured.
- **Download:** boot ≈ 0.97 MB gzip (JS+CSS 216 kB, fonts 56 kB, lo textures 138 kB, models 563 kB gzip:
  racer.glb 552 kB, LOD athlete.glb 421 kB, props 3 kB); hi textures 1.2 MB lazy. dist 3.2 MB.
- Frames: `/mnt/user-data/outputs/whitebeat-athletes-1..3.jpg`, `-portrait.jpg`, `-range.jpg`,
  `-tutorial-1..3.jpg`, `-vs-ref.jpg`. Capture: `URL_EXTRA=&notutorial node tools/capture/look.ts <url> <out> 1672
  941 3 a1:236 a3:finish` (`EVAL="whitebeat.view.forceShoulder = true"` for the prone shot), `node
  tools/capture/tutorial.ts <url> <out> 1672 941`.
- Checks: lint, typecheck, unit 17/17, build, e2e 2/2 (E2E_PORT 49617).
- Gaps vs the reference: the athlete is a male Mixamo figure with blotchy vertex-painted panels (no braid, no
  sewn-in seams), skating not classic stride; the track is still wide and straight with faint grooves; stands,
  roof and gantry are plain boxes; near firs are cards (the decimated fir_sapling read as bare twigs); no KTX2
  (WebP only, no encoder here); results-screen capture shows a 0:01 time (capture jump, not the game).

## Done

- Race logic (pure, deterministic, 60 Hz): 300 m loop with climbs/descents, 3 laps, prone + standing bouts, penalty loop 48 m per miss, 5 AI rivals with pacing and shooting %, drafting, lane assist, split gap, results and coins.
- Controls: hold = ski by itself (auto stride, auto tuck downhill); press on the closing ring = judged push with a perfect-streak bonus; swipe / A,D = change groove. Range: press = hold breath, drag = sight correction, release = fire; P = pause.
- Heart rate rises with effort (more uphill), falls in the tuck and on the mat; red zone > 3 s = weaker pushes. Sight sways with breath, kicks on each heartbeat, shrinks while the breath is held; wind in clicks.
- Scene: stylised three.js snow valley with low sun, sky shader, glow, cold shadows, sparkle, groomed track with grooves, instanced forest with long tree shadows, mountains, falling snow, spray and breath puffs, stadium (arch, banners, waving flags, stands with crowd), range (mats, berm, boards with flipping white flaps, wind flags), penalty oval. Athlete = CC0 Quaternius humanoid with procedural stride / tuck / prone / standing / cheer poses, skis, poles, rifle, hat, goggles.
- HUD (no sound needed): pulsing heart with bpm and zone band (red also hatched + shake), clock, lap/range marks, place and split gap, stride ring under the skier, Perfect/Good/Slip popups, tuck chevrons, penalty flags, scope with beat-flash rim, breath arc, target pips, wind arrow; hand hints. EN/CS. Results: time, place, hits per bout, coins, best.

## Kill criteria (measured)

1. **Skiing on touch** (`npm run sim -- 16`, thumb: 90 ms taps, 45 ms SD, 4 % lapses): rhythm every stride 77–78 taps/min (≈1.3/s), place 1.1; hold + rhythm on climbs/sprint 46 taps/min, place 1.5; hold only 7 taps/min, place 2.2; mashing 279/min, place 5.0; no input still finishes (6th). Timing SD 30/60/90 ms → 94/92/79 % perfect. Picked: hold-to-ski + rhythm bonus taps (LOG). Whether it is *fun* cannot be measured by a bot.
2. **Shooting in ≤ 10 s without text**: not testable without people. Proxies: first prone tap without any technique hits 80 % at 150 bpm (95 % at 130), so the first tap is usually rewarded with a white flap; standing quick taps ~20 %, patient 100 % at ≤ 150 bpm / 74 % at 170. Cues are visual (hand hint, beat flash, breath arc, pips, penalty flags). Needs the critic's test with 3–5 new players.
3. **60 fps feasibility** (`tools/capture/perf.ts`, start grid = heaviest scene): game JS 1.2 ms/frame phone viewport, 0.9 ms desktop; with 4× CPU throttle 6.5 / 4.6 ms; renderer.render submission 2.1 ms (11.8 ms at 4×). 66–71 draw calls, ~211 k triangles incl. the shadow pass (budget 120 calls / 250 k mobile). No real GPU here: fps on a phone/Chromebook is not measured.

## Deliverables

- `dist/` (relative base): index.html, assets/index-*.js (742 kB, 194 kB gzip), assets/index-*.css, models/athlete.glb (0.42 MB); 1.2 MB total.
- `/mnt/user-data/outputs/whitebeat-01…10-*.jpg` (phone 390×844), `/mnt/user-data/outputs/whitebeat.mp4` (≈52 s, stepped clock, CS).

## Open (minor)

- Fun not verified by a human; rivals beatable too easily with good play; desktop screenshots not taken.
- app.css still has a few raw rgba values outside tokens.css; countdown "Go" contrast on snow; approach curve can overlap rivals at the mats.
- No auto-pause on tab hide, no CrazyGames SDK (out of prototype scope).
