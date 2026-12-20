# Decisions

Prototype decisions taken without Petr (rules: "Rozhodování bez Petra"). None is hard to reverse; all are
prototype scope. "k potvrzení" = Petr should confirm before v1.

## 2026-12-20 — Skiing control: hold to ski, rhythm taps as the bonus (kill criterion 1)

- **Question:** constant rhythm tapping, or hold-to-ski with rhythm bonus taps?
- **Measured** (`npm run sim -- 16`, human-like thumb: taps 90 ms, timing SD 45 ms, 4 % lapses, 16 seeds):
  rhythm on every stride 77 taps/min, ~1.3 taps/s for 103 s of skiing, place 1.1; hold with rhythm taps only on
  the climbs and the final sprint (hybrid) 46 taps/min, place 1.5; hold only 7 taps/min, place 2.2; mashing
  279 taps/min, place 5.0 (worst of all who move). Rhythm is 11 % faster than holding on the skis.
- **Decision:** one control that does both. Holding the finger skis by itself (auto stride at 66 % push,
  automatic tuck on descents); a press on the closing ring is a push judged early / good / perfect, and a run
  of perfect pushes builds a bonus (+6 % per push, up to +24 %). Mashing never pays (presses in the first
  36 % of the ring are slips that cost heart rate). The HUD teaches tap first, then hold on the first descent.
- **Why:** criterion 1 says "fun, not tedious": holding keeps the tap count near zero for anyone, rhythm is a
  skill bonus worth ~1 place, and the critic's limits hold (≤ 2 taps/s, a miss in rhythm only slows, desktop
  can hold a key). **k potvrzení** by playing: whether the rhythm bonus feels worth tapping.

## 2026-12-20 — Mass start instead of an interval sprint

- Real sprints start at intervals; the prototype starts all six together, the player at the back of a staggered
  grid, so drafting and overtaking happen on screen. Places are finish order. Ghost/interval start can return
  in v1's "Sprint" format.

## 2026-12-20 — Nobody is ever held up

- First version blocked a faster skier behind a slower one in the same groove. With three grooves and five
  rivals the player was boxed for most of lap 1 (sim: lap 43 s). Now there is no blocking: drafting stays
  (5 % speed, 28 % less heart load within 0.9–7.5 m behind in a groove) and an assist steps the skier into a
  free groove when closing in. Swipes / A,D still change grooves by hand.

## 2026-12-20 — Shooting: press = hold the breath, release = fire, drag = sight correction

- The brief said "tap to fire"; the design said "hold = breath, release = fire". Both work: a quick tap fires
  at once, a hold calms the sway for ~3.6 s (then it grows again). Dragging while holding moves the sight
  (kept between targets like sight clicks) to correct for wind. The rifle settles on the next target by itself
  (no aiming from target to target on a phone).
- Prone sway is 0.32 of standing (spec said half); with half, a first-timer's quick tap hit only 28 % at
  150 bpm, too harsh for "the first bout goes clean". Now 80 % (patient 100 %); standing quick taps hit ~20 %
  (patient 100 % at ≤ 150 bpm, 74 % at 170). The difference teaches "calm down" in the second bout.
- The heartbeat kicks the sight; each beat also flashes the scope rim, so the cause is visible without sound.
- Targets are round discs on a white plate; a hit flips a white flap over the disc. No figures behind the berm.

## 2026-12-20 — Visual approach

- Stylised low-poly 3D in the browser, no post-processing chain: ACES tone mapping, one shadow-casting sun
  (1024 map following the player), cold hemisphere fill for blue shadows, a sky shader with a warm horizon at
  the sun, sprite sun glow, snow sparkle in the snow shader, groomed track ribbon with three groove pairs and
  corduroy, instanced spruces (near ones cast shadows), faceted mountains, GPU snowfall, CPU spray/breath pool.
- Athlete: Quaternius CC0 humanoid (the same processed file as Homeward Flock's shepherd), recoloured, posed
  procedurally (no CC0 skiing or shooting animation exists). The file's feet are IK targets, so ankles are
  placed by hand from the shin each frame.
- Spectators are the same model baked into static posed meshes (three instanced looks, no shadows).

## 2026-12-20 — Range layout and transitions

- The range lies just past the arch (mats at x = 6.4 …), the penalty oval south-west of it. Jumps in the logic
  path (lap end → mat, penalty end → lap start) glide out over ~0.5 s instead of teleporting.

## 2026-12-20 — Look: the reference frame (branch `look`)

- **Question:** Petr: "fun with rewards and daily challenges, but not in this look". First brief was two art
  directions (A golden hour, B TV broadcast); it was dropped mid-way for one direction as close as possible to
  Petr's reference picture (AI-generated, semi-photoreal: close third-person skier, snowy spruces, red course
  flags, stadium with stands, screen and light towers, mountains, navy/cyan TV HUD).
- **Decision:** one look, built procedurally in three.js (all assets made in code, plus the CC0 athlete):
  - Sky shader (deep blue, wisps), a ring of ridged-noise mountains with CPU-marched sun shadows baked per vertex
    and per-pixel snow/rock/snowy-forest with distance haze (`scenery.ts`).
  - Snow terrain with a noise micro-normal and sun glints; a wider groomed track (corduroy, skate marks, classic
    groove pairs at both edges); red course flags waving in one draw call; rocky banks (`world.ts`, `forest.ts`).
  - Snow-laden spruces (smooth-shaded drooping tiers, clumped snow in the shader) instanced in 42 m chunks:
    frustum-culled, detailed + shadow-casting near the camera, cheap far (`forest.ts`).
  - Stadium: three stands with ~1 000 instanced spectators bobbing in the vertex shader, a big screen, floodlight
    towers, national flags (NOR, GER, FRA, CZE, SWE, ITA, AUT, FIN), blue sponsor boards with invented marks,
    start/finish gantry (`stadium.ts`). Range: red mats, target bank with numbered faces.
  - Athlete: race suit coloured per bone (base, shoulder/arm and knee panels, gloves, boots), bibs front and back
    with the racer's number, rifle on the back across the spine, skating skis in a V, V2 skating pose
    (`skate()` in poses.ts) instead of the classic stride.
  - Post chain (`post.ts`): MSAA HDR target, quarter/eighth-res bloom, ACES, grade, vignette, scope lens fringe.
  - HUD rebuilt like the reference: discipline/time/place, course map + elevation profile, speed gauge, energy
    and heart bars, distance + shooting rows, in-world "STŘELNICE x m" marker; Barlow Condensed (OFL, bundled).
    Portrait phones get the same cards rearranged. Camera: close behind and above, looking along the course.
- **Adaptive quality** (Petr: phones should get the high look where they can): every device starts at level 3;
  after 1.5 s of a race, each 2.5 s window under 52 fps steps down one level (3 full → 2 pixel ratio ×0.75, no
  bloom → 1 1024 shadows, no tree shadows, 70 % crowd → 0 no post, ×0.65, 45 % crowd). The level is saved
  (`save.quality`); `?q=0…3` pins it (captures use 3, e2e uses 0 so software GL keeps the clock moving).
- **HUD distances** are shown on the sprint scale: the 900 m race reads as 7.5 km (×8.33), heights in the
  profile use the same factor so gradients stay true; the range marker uses it too. Speed is the real m/s × 3.6.
- **Not possible here:** Poly Haven / ambientCG (HDRI, photo backdrop, PBR snow, scanned trees) are blocked by
  this session's network allow-list (api.polyhaven.com refused), so no photo assets: everything is procedural.
  No better CC0 athlete was found in the reachable Quaternius/Kenney mirror (same-era low-poly figures).
- **Measured** (`tools/capture/perf.ts`, software GL, stadium approach on lap 2, dev build): see STATUS.

## 2026-12-20 — Assets (branch `assets`)

- **Question:** the `look` pass hit a ceiling with procedural/low-poly assets; Petr supplied Poly Haven CC0 HDRIs
  and his own ChatGPT pictures (panorama, treeline, spruce sheet, crowd sheet, banners).
- **Decisions:**
  - Pictures are processed offline by `tools/assets.py` (Python, numpy + Pillow; no new npm dependency): resize,
    cut sheets into atlases, remove the AI cut-outs' coloured edge halos (core colours bled outwards), WebP.
    KTX2/Basis was not used: no encoder here and WebP already gives 120 kB boot / 874 kB full. Two sizes per
    picture; the full one loads in the background and replaces the texture in place.
  - HDRI used for light only: SH9 of horn-koppe_snow_2k with the sun removed → `LightProbe` (Lambert materials
    take it), turned so its sun sits at the scene's sun azimuth; its 28° elevation becomes SUN_DIR. Saturation
    of the sky light kept at 75 % (the full deep-sky blue read violet). No HDRI pixels ship.
  - Panorama inside the sky shader (no extra draw): mirrored band 84° wide, 0.5°–25° elevation; above it the
    band's own top colour fades into the sky gradient. The procedural mountain mesh (42 k triangles) is gone.
  - **All spruces are sprite cards, also near the track** (deviation from "3D trees only near the track"): side
    by side, the low-poly 3D spruces looked like toys next to the photographic cards and broke the frame more than
    turning cards do. The cards turn to the camera and, in the shadow pass, to the sun, so they cast their
    silhouette (needs `shadowSide = DoubleSide`). 6 500 trees = 1 draw call, 13 k triangles. Near-track density
    lowered so sun reaches the course between shadows.
  - Crowd: 1 instanced draw of camera-facing cards, fan picked per instance in the shader (was ~1 000 posed
    low-poly people). Boards: banner atlas panels on both sides of free-standing boards and on stand fronts.
  - Snow: corduroy normal map generated at load (ridges 3.75 cm, U grooves 4 cm deep with lips, skate scuffs),
    groove colour map from the same heights; sparkle in 1.2 cm cells, only where direct sun is the main light.
  - Captures draw only the last frames (`captureFrame(ms, draw)`), so a shot takes ~10 s on software GL.
- **Measured:** see STATUS (budgets met on all measured views).

## 2026-12-20 — Controls, range view, athletes (branch `athletes`)

- **Question:** Petr played the `assets` build: "at the shooting I don't see the targets", "I didn't understand how
  to control the skier", then "the tapping annoys me".
- **Decisions:**
  - **No taps while skiing.** Hold = push one stride per period at full power, release = glide; a press cannot
    push faster than a stride. Downhill, a released skier tucks. Skill = when to push and when to save heart (the
    red zone gives acid after 2 s, the push drops to 50 %; arrival bpm sets the sway, now steeper: (hr−90)/60).
    Rivals ease to 75 % effort above red−5 bpm and their paces were raised (×1.565) so smart play wins ~1 in 3.
  - **First race coach** instead of text: the race clock holds at the gun until the first hold (logic
    `waitForHold`); ghost-hand steps; a push/glide pictogram. Most players mute sound, so everything is visual.
  - **Scope = the whole plate,** camera still, reticle moving (not the world): the five targets are always in view
    and a hit/miss lands visibly. Discs drawn at the 115 mm black for both postures; prone hit zone as a ring.
  - **Athletes:** the file named kaya.fbx is a cartoon (big hat, short legs); Remy is used for everyone. His body
    mesh has holes under the clothes, so the T-shirt and shorts are pulled in towards the bone axes (×0.78 /
    ×0.64) to become the suit. One shared skinned geometry: meshopt quantisation folds a per-mesh scale into each
    skin's inverse bind matrices, so the merge moves every part into the body's frame first. Clips retargeted in
    world space (bone rotation away from T-pose) from Kaya to Remy, hips scaled by hip height.
  - **Firs:** Poly Haven fir_sapling decimated from 157 k to ~2.3 k triangles (normal and sloppy) read as bare
    twigs; replaced by fixed crossed cards of the spruce sprites near the track (real parallax and shadows).
  - Textures stay WebP (no KTX2 encoder here); normals packed RG + roughness B for snow and rock.
- **Measured:** see STATUS.

## 2026-12-20 — v3: auto-run, steering and sprint; the forest corridor

- **Question:** Petr: hold/release also not fun; chose "auto-run + steering + sprint", joystick as an option. And
  the graphics still far from the reference (wb-reference.png).
- **Decisions:**
  - Logic: player effort follows a pacing target (cruise 0.69, sprint 1.21) like the rivals; energy (drain 9 s at
    full sprint, faster uphill, refills cruising/tucking/on the mat); exhaustion state; continuous line
    (±1.35 grooves) moved by drag (steerBy) or rate (keys/stick); a racer on your line within 1.25 m holds you to
    their speed (bump −4 %); progress along the centre line / (1 − κ·offset) so the inside of curves is shorter.
    Rivals' paces back to their base (RIVAL_PACE 1.4); the player no longer gets the auto-overtake assist.
  - Look: the reference is a narrow trail in a forest corridor: fixed crossed cards close to the track (no
    camera-facing turn), the camera low and close, a crisper grade. The backdrop band's top row (peaks) smeared up
    into the sky as streaks: the band now fades into the sky gradient instead.
- **Measured:** see STATUS.

## Open (for v1)

- Rival pacing is a simple effort profile; the player wins most races with good play (sim: hold+patient 2.2,
  rhythm+patient 1.1). Needs tuning per difficulty.
- The approach to the range uses a quadratic curve and rivals can overlap on the mats' approach.
