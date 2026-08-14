# GPX Route Feature — Increment 1 (Local Pipeline & Preview)

Status: **increment 1 — import, local processing, and preview only.**
The trainer is **not** driven in this increment; no command is sent, simulation
mode is never triggered, and `db.workout` / `course.js` are left untouched.

## Scope (what is wired)

- Import a `.gpx` file from the browser (File API). The file never leaves the device.
- Parse `<gpx>/<trk>/<trkseg>/<trkpt>` (lat, lon, ele, optional time).
- Compute cumulative geodesic distance, smooth the elevation, and derive
  D+/D−, min/max altitude, and a fixed-distance segmented profile.
- Preview the route under a new **Route** sub-tab in the Workouts page:
  filename, distance, ascent/descent, min/max altitude, point count, number of
  GPX segments, applied parameters (smoothing window, segmentation step), a
  self-contained SVG elevation profile, and a list of quality warnings.
- Empty state and explicit error state.
- Remove the imported route (in-memory only — nothing is persisted).

## Module layout (`src/route/`)

| Module | Responsibility |
|---|---|
| `route-geometry.js` | Haversine distance, azimuth, segment-aware cumulative distance, `degreesToSemicircles`. Pure, no DOM deps. |
| `elevation-processing.js` | Distance-window centered moving average, slope (%), and segment-aware D+/D−/min/max stats. |
| `route-segmentation.js` | Fixed-distance re-sampling (default 20 m) with linear interpolation; segment-aware. |
| `route-model.js` | Types (JSDoc), safety limits, validation, `buildRouteProfile`, `emptyRoute`, `toCourseShape`, warning codes. |
| `gpx-parser.js` | XML read + extraction + strict altitude validation. Needs DOMParser (browser/jsdom). |
| `gpx-route.js` | Orchestrator: `readGpxToRoute(xml, fileName, opts)` → `RouteProfile`. |

Application wiring:

- `src/file.js` — `.gpx` is now read as text.
- `src/db.js` — new `db.route` store key + `ui:route:upload` / `ui:route:clear`
  handlers. Reads via the existing `fileHandler` and stores a `RouteProfile` in
  `db.route` **only**. Includes a file-size anti-freeze guard (`MAX_FILE_BYTES`).
- `src/views/route-preview.js` — `<route-preview>` Web Component.
- `src/views/data-views.js`, `src/views/views.js`, `src/index.html` — Route sub-tab.

## Data flow

```
File (input) --ui:route:upload--> db.js handler
  --> fileHandler.read (.gpx -> text)
  --> readGpxToRoute -> parseGpx -> buildRouteProfile (distance, smooth, stats, segment)
  --> db.route = RouteProfile   --db:route--> <route-preview> renders
```

Nothing else subscribes to `db:route` today, so importing/removing a route has
no effect on the ride, the workout library, or the trainer.

## Algorithm choices

- **Distance — Haversine**, spherical Earth (R = 6 371 000 m). The ~0.3 %
  ellipsoid error is well below GPS/barometric noise; Vincenty is not worth the
  cost here.
- **Smoothing — centered moving average** with a window expressed in **meters**
  (default 50 m, configurable), not in samples. This stays consistent on
  irregularly sampled GPX data. Implemented with an O(n) two-pointer per
  segment. Raw values are preserved (`rawPoints`); only stats and the prepared
  profile use the smoothed series.
- **Slope — `100 * rise / run`** between consecutive points (percent). `run` uses
  the along-ground distance; for the angles involved the horizontal/ground
  difference is negligible.
- **D+/D−** — cumulative sum of positive / |negative| altitude deltas on the
  smoothed series.
- **Segmentation — fixed step (default 20 m, configurable).** Boundaries are
  placed at `dStart, dStart+step, ...` per GPX segment, with the final boundary
  pinned to the segment end (the last segment may be shorter than `step`).
  Altitude and lat/lon are linearly interpolated at each boundary. O(n).

### Segment-awareness (multi-segment GPX)

A GPX may contain several `<trkseg>`. Each raw point carries a `segment` index,
and **no distance, slope, smoothing, or interpolation ever crosses a segment
break**. The inter-segment gap contributes 0 m to the cumulative distance
(two points across a break may share the same cumulative distance but are
treated as unrelated). A multi-segment file imports successfully but raises a
non-blocking warning visible in the preview.

### Altitude policy

Every `<trkpt>` **must** carry a numeric `<ele>`. If any elevation is missing or
non-numeric, the **whole file is rejected** with a `missing-elevation` error —
there is **no silent interpolation or forward-fill** in this increment. A GPX
with no usable elevation at all is the same error. (This intentionally differs
from the FIT-course path, which forward-fills.)

## Safety limits

- `MAX_FILE_BYTES = 20 MB` — checked **before** reading/parsing in `db.js`, so an
  unusually large file is refused without blocking the UI (DOMParser is
  synchronous). Produces a `file-too-large` error.
- `MAX_POINTS = 100 000` — bounds the O(n) smoothing/segmentation work against
  pathologically dense files. Checked in `parseGpx` (before building the raw
  points array). Produces a `too-many-points` error.

Both are exposed from `route-model.js` and documented here.

## RouteProfile shape (summary)

```
{
  valid: boolean,
  meta:   { name, fileName, importedAt, distance, ascent, descent,
            minAltitude, maxAltitude, pointCount, segmentCount },
  params: { smoothingWindowMeters, segmentationStepMeters },
  rawPoints:      [{ lat, lon, ele, segment, distance, time? }], // initial altitude kept
  smoothedPoints: [{ distance, ele, segment }],
  segments:       [{ distance, length, eleStart, eleEnd, slope, segment, lat, lon }],
  warnings:       [{ level: 'error'|'warning', code, message }],
}
```

## FIT-course contract (for increment 2)

`route-model.js#toCourseShape(profile)` adapts a valid profile to the **exact**
shape consumed by the existing `src/course.js` engine and `courseToGraph`:

```
{ meta:{name, author, category, description, distance},
  points:        [{x, y, distance, slope, r, position_lat, position_long}],
  pointsSimplified: [same shape, one per segment] }
```

- `position_lat/long` are Garmin **semicircles** (sint32), matching FIT semantics.
- On `points`, `x` is a running distance and `r` is the ground delta to the next
  point; on `pointsSimplified`, `r` is the 3D segment length (hypotenuse),
  matching `fit/local-course.js`.

It is **not used at runtime in increment 1** (the trainer is not driven); it
exists to lock and unit-test the contract so increment 2 can wire the ride with
no geometry surprises.

## Known limitations (increment 1)

- Haversine spherical model (~0.3 %).
- No map and no turn detection (deferred, per spec).
- Route is in-memory only; not persisted across reloads.
- Only `<trk>/<trkseg>/<trkpt>` are parsed. `<rte>`/waypoints are ignored.
- `<time>` is extracted but not used (progress is distance-based).
- Altitude rejection is strict (any missing `<ele>` rejects the file).
- The SVG profile is a lightweight inline visualization, not a map.

## Proposal for increment 2

1. Set `db.workout = toCourseShape(profile)` from a "Ride this route" action, so
   the **existing** `course.js` advances the virtual position from `db:distance`
   and dispatches `ui:slope-target-set` + `ui:mode-set(sim)` → real trainer grade
   control. Because the shape conforms, this should be a thin wiring plus
   validation, not a rewrite.
2. Harden `course.js` end-of-route behavior and confirm it works with fixed-20 m
   segments (it currently consumes `pointsSimplified[].r` as the advance
   threshold and `points[].distance` for position lookup).
3. Confirm the distance source for virtual progress (power-based `VirtualState`
   vs trainer-speed `SpeedState`) is the right one for route rides.
4. Surface trainer errors to the UI (FTMS control-point response codes and/or
   the `fitness-machine-status` characteristic, currently silent).

## Technical debt

- **`src/file.js` typo**: the method is defined as `unsupporedFormat` (line 41)
  but called as `unsupportedFormat` (line 52, default branch). This is **not**
  fixed in increment 1: adding the `case 'gpx'` short-circuits the default
  branch for GPX, so the typo does not affect the new feature. It should be
  fixed in a separate corrective commit (left isolated on purpose).
- `package-lock.json` — RESOLVED. The lockfile is now versioned (decision A,
  PR #2 merged to `master`); `package-lock.json` was removed from `.gitignore`.
  See `doc/package-lock-policy.md`.

---

# GPX Route Feature — Increment 2 (Ride on a smart trainer)

Status: **implemented, awaiting manual QA on hardware.** A prepared route can be
ridden: "Ride this route" converts the `RouteProfile` to the FIT-course shape and
sets it as `db.workout`; the course engine drives virtual progression from
`db.distance` and sends the matching slope to the trainer through the existing
`ui:slope-target-set` + `ControlMode.sim` chain. No Bluetooth/FTMS/FE-C/WCPS
code was rewritten.

## Architecture changes

- **`src/course-engine.js`** (new, pure): the progression state machine,
  extracted from `course.js` so the safety-critical behavior is unit-testable.
  Exports `isUsableCourse`, `createState`, `load`, `startRide`, `update`,
  `stopRide`; each returns `[eventType, value]` tuples.
- **`src/course.js`** (rewritten as a thin xf singleton over the engine): owns
  the only mutable state the engine must not own — the latest `db.distance`,
  captured as a start OFFSET. Subscribes `db:workout` / `db:distance` /
  `ui:workoutStart` / `ui:watchStart` / `watch:stopped`.
- **`src/route/ride.js`** (new): `isRideable` (valid + single segment),
  `routeToCourse` (→ course shape via `toCourseShape`), `createRideHandler`
  (`ui:route:ride` → `db.workout` + navigate home; sends NO command, does NOT
  start the timer).
- **`src/route/ride-status.js`** (new, pure): `deriveRideStatus`.
- **`src/db.js`**: `ui:route:ride` handler; `courseDone` + `trainerConnected`
  signals; `course:done` / `db:workout` / `ble:controllable:connected|disconnected`.
- **`src/views/route-preview.js`**: "Ride this route" action (+ Simulation note,
  multi-segment blocking message), session-aware Remove gating, ride-status line.

## Distance source (verified)

`db.distance` comes from `VirtualState` (power → physics, default) or
`SpeedState` (trainer speed), written only while `watchStatus==='started'`. The
slope target feeds the virtual-speed model (`db.slopeTarget/100`), so there is a
physics loop slope→speed→distance→position→slope. We did **not** alter the global
`db.distance` reset; the engine captures a local OFFSET at start, so progression
= `clamp(db.distance - startDistance, 0, total)`.

## Engine behavior (replaces the old modulo loop)

- Distance offset + clamp to `[0, total]`; no index/position wrap; no
  out-of-bounds on overshoot.
- End of route: emits `course:done` **exactly once**, parks at the last valid
  point, requests a single neutral slope (0), stops progression, never
  auto-restarts.
- Stop / workout-change of a LIVE course requests a neutral slope once;
  stopping an ERG workout that never started a course issues no simulation
  command.
- Degenerate courses (no usable points) never activate.
- **Slope deduplication**: segment slope commands are re-sent only when the
  target grade changes by ≥ 0.5 % (`SLOPE_EPSILON`), matching consumer-trainer
  practical resolution (FTMS grade is 0.01 % on the wire but ~0.5 % in real
  response). The segment index (graph progress) still advances on every segment
  change. End/stop neutralizations are single-shot and bypass the threshold.

## Multi-segment (decision A: block)

A route with more than one `<trkseg>` can be imported and previewed, but "Ride
this route" is disabled with an explicit message. The engine cannot represent a
discontinuity; we refuse to silently concatenate segments or inject fictitious
distance. (The 0-distance-gap representation from increment 1 makes an
instantaneous slope switch the only alternative, which we explicitly do NOT ship
in this increment.)

## Ride status (increment-2 scope)

Lightweight status line in `<route-preview>`, derived from `db.route` + watch
status + `courseDone` + trainer connection: **ready / riding / finished /
trainer-disconnected**.

- **Deferred** (not testable without hardware): "simulation incompatible" (needs
  the FTMS supported-ranges capability read) and "simulation command refused"
  (needs `fitness-machine-status` / `resultCode`, currently unused and unwired).
- **Trainer reconnect (implemented)**: on a disconnect during an active ride the
  engine sets `neutralizeOnReconnect` and sends NO command while the trainer is
  unreachable (no command loop, no false claim that it was neutralized); slope
  commands are suppressed in `update()` for the duration. On reconnect, if the
  ride is still active, the engine requests neutral slope **exactly once** then
  clears the flag; if the ride ended/stopped meanwhile, no reconnect
  neutralization is sent.
- **Hardware limit**: the app cannot guarantee a grade change on equipment that
  is momentarily disconnected — it only records the disconnect status and
  attempts the single neutral on reconnect.

## Safety

- No slope command before Start (selecting a route only emits altitude).
- No slope command unless a course ride has started (ERG workouts unaffected).
- Neutral slope on: manual stop, end of route, workout change mid-ride.
- On trainer disconnect during a ride: NO command while unreachable; a single
  neutral slope is requested on reconnect, only if the ride is still active.
- No command loop after stop/end; engine flags prevent repeats.
- UI components issue NO direct Bluetooth calls — only `ui:route:*` /
  `ui:page-set` intents.

## Manual QA checklist (increment 2)

Without trainer:
- import a GPX → Route tab → "Ride this route" → navigates to the ride screen,
  current workout is the route (course), Simulation mode indicated, NO command
  sent, timer NOT started.
- press Start (no trainer) → no error; slope tile shows the first segment grade;
  virtual progress advances with distance; reaching the total shows "finished" +
  neutral slope; Stop returns to neutral.
- import a multi-segment GPX → "Ride this route" disabled + blocking message.
- Remove disabled during an active ride.

With trainer:
- connect trainer → ride a flat route → grade ~0; a climb → grade rises; a
  descent → grade drops; verify against the profile.
- Stop mid-ride → trainer returns to neutral; end of route → neutral; Bluetooth
  cut during a ride → "trainer disconnected" status, no command loop.

## Tests added (increment 2)

- `test/course/course.test.js` — singleton characterization (incl. fixed end).
- `test/course/course-engine.test.js` — pure engine (start, offset, clamp,
  end-once, stop-neutralize, dedup, degenerate).
- `test/course/course-integration.test.js` — route→ride→course→progression→end
  via xf (no trainer); ZWO non-interference.
- `test/route/ride.test.js`, `test/route/ride-status.test.js`,
  `test/views/route-preview.test.js`.

## Residual risks / limits

- Trainer disconnect/reconnect neutralize-on-reconnect: **IMPLEMENTED** (single
  neutral on reconnect if the ride is still active; no command during the
  outage). Only the inherent inability to guarantee a hardware change *during*
  the outage itself is unavoidable.
- Detailed protocol error surfacing (FTMS `resultCode` /
  `fitness-machine-status`) and "simulation incompatible" detection: deferred
  (not testable without hardware).
- Green build/tests do **not** validate real trainer behavior — hardware QA is
  required before merge.
