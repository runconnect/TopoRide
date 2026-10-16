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
- `package-lock.json` was generated by `npm install` during development and is
  currently untracked. It is not committed with this feature; consider committing
  it separately to improve build reproducibility (the project had no lockfile).
