//
// Route Model
//
// Canonical types, limits, validation, and assembly for a GPX-derived route.
//
// A RouteProfile is the rich, self-describing structure consumed by the preview
// UI. It always keeps the RAW points (lat/lon/initial altitude/segment)
// consultable, plus the prepared (smoothed + segmented) view used for stats.
//
// `toCourseShape(profile)` adapts a valid profile to the EXACT data contract
// expected by the existing `src/course.js` virtual-advancement engine and by
// `courseToGraph` (the FIT-course renderer). It is not used at runtime in
// increment 1 (the trainer is not driven here); it exists to lock and verify
// that contract so increment 2 can wire the ride with no geometry surprises.
// It is covered by a dedicated unit test.
//

import { cumulativeDistance, degreesToSemicircles } from './route-geometry.js';
import { smoothElevation, elevationStats } from './elevation-processing.js';
import { segmentByDistance } from './route-segmentation.js';

const EPS = 1e-9;

// --- Safety limits (see doc/route-feature.md) ---
// MAX_POINTS bounds smoothing/segmentation work (both O(n)) against pathologically
// dense files. MAX_FILE_BYTES is checked before reading/parsing to keep the UI
// responsive on unusually large files (DOMParser is synchronous).
const MAX_POINTS = 100000;
const MAX_FILE_BYTES = 20 * 1024 * 1024; // 20 MB

const DEFAULT_SMOOTHING_WINDOW_M = 50;
const DEFAULT_SEGMENTATION_STEP_M = 20;

// --- Warning severity & codes ---
const WARNING = 'warning';
const ERROR = 'error';

const WarningCode = Object.freeze({
    NoPoints: 'no-points',
    SinglePoint: 'single-point',
    ZeroDistance: 'zero-distance',
    MissingElevation: 'missing-elevation',
    TooManyPoints: 'too-many-points',
    FileTooLarge: 'file-too-large',
    MultiSegment: 'multi-segment',
    ParseError: 'parse-error',
});

function warn(code, message) {
    return {level: WARNING, code, message};
}
function error(code, message) {
    return {level: ERROR, code, message};
}
function hasError(warnings) {
    return warnings.some(w => w.level === ERROR);
}

/**
 * Canonical empty/invalid profile, used for the UI empty and error states.
 */
function emptyRoute() {
    return {
        valid: false,
        meta: {
            name: '',
            fileName: '',
            importedAt: '',
            distance: 0,
            ascent: 0,
            descent: 0,
            minAltitude: 0,
            maxAltitude: 0,
            pointCount: 0,
            segmentCount: 0,
        },
        params: {
            smoothingWindowMeters: DEFAULT_SMOOTHING_WINDOW_M,
            segmentationStepMeters: DEFAULT_SEGMENTATION_STEP_M,
        },
        rawPoints: [],
        smoothedPoints: [],
        segments: [],
        warnings: [],
    };
}

/**
 * Build a RouteProfile from raw parsed points.
 *
 * rawPoints: [{lat, lon, ele, segment, time?}] (no distance yet).
 * Attaches cumulative `distance` to each raw point (gap between <trkseg>
 * contributes 0 m). On any error-level condition the profile is marked invalid
 * but raw points remain consultable for diagnostics.
 *
 * @param {Object} args
 * @returns {Object} RouteProfile
 */
function buildRouteProfile(args = {}) {
    const {
        rawPoints = [],
        name = 'Route',
        fileName = '',
        gpxSegmentCount = 1,
        warnings = [],
        smoothingWindowMeters = DEFAULT_SMOOTHING_WINDOW_M,
        segmentationStepMeters = DEFAULT_SEGMENTATION_STEP_M,
    } = args;

    const profile = emptyRoute();
    profile.meta.name = name;
    profile.meta.fileName = fileName;
    profile.meta.importedAt = new Date().toISOString();
    profile.meta.segmentCount = gpxSegmentCount;
    profile.meta.pointCount = rawPoints.length;
    profile.params = {smoothingWindowMeters, segmentationStepMeters};
    profile.rawPoints = rawPoints;
    profile.warnings = [...warnings];

    // Non-blocking notice: multiple GPX segments.
    if(gpxSegmentCount > 1) {
        profile.warnings.push(warn(
            WarningCode.MultiSegment,
            `${gpxSegmentCount} GPX segments detected; gaps between segments are never bridged.`
        ));
    }

    // Defensive bound (parser also bails, this is belt-and-suspenders).
    if(rawPoints.length > MAX_POINTS) {
        profile.warnings.push(error(
            WarningCode.TooManyPoints,
            `Too many points (${rawPoints.length}); limit is ${MAX_POINTS}.`
        ));
    }

    // Structural sufficiency. Suppress the generic "no points" notice when an
    // error already explains why there are no processable points (e.g. file too
    // large, too many points, parse error) so the UI shows a single, precise cause.
    if(rawPoints.length === 0 && !hasError(profile.warnings)) {
        profile.warnings.push(error(WarningCode.NoPoints, 'No track points found.'));
    } else if(rawPoints.length === 1) {
        profile.warnings.push(error(WarningCode.SinglePoint, 'Only one track point: cannot build a route.'));
    }

    // Distances (only meaningful with >= 2 points).
    if(rawPoints.length >= 2) {
        const distances = cumulativeDistance(rawPoints);
        for(let i = 0; i < rawPoints.length; i++) rawPoints[i].distance = distances[i];

        const total = distances[distances.length - 1];
        if(total <= EPS) {
            profile.warnings.push(error(WarningCode.ZeroDistance, 'Total route distance is zero.'));
        }
    }

    profile.valid = !hasError(profile.warnings);

    if(profile.valid) {
        const smoothedInput = rawPoints.map(p => ({
            distance: p.distance, ele: p.ele, segment: p.segment,
        }));
        const smoothed = smoothElevation(smoothedInput, {windowMeters: smoothingWindowMeters});
        profile.smoothedPoints = smoothed;

        const stats = elevationStats(smoothed);
        profile.meta.distance = rawPoints[rawPoints.length - 1].distance;
        profile.meta.ascent = stats.ascent;
        profile.meta.descent = stats.descent;
        profile.meta.minAltitude = stats.min;
        profile.meta.maxAltitude = stats.max;

        // Segments read smoothed altitude but also need lat/lon for the contract.
        const segInput = smoothed.map((p, i) => ({
            ...p, lat: rawPoints[i].lat, lon: rawPoints[i].lon,
        }));
        profile.segments = segmentByDistance(segInput, {stepMeters: segmentationStepMeters});
    }

    return profile;
}

/**
 * Adapt a valid RouteProfile to the FIT-course data contract consumed by
 * `src/course.js` and `courseToGraph`:
 *   {meta:{name,author,category,description,distance},
 *    points:[{x,y,r,slope,distance,position_lat,position_long}],
 *    pointsSimplified:[same shape, one per segment]}
 *
 * `position_lat/long` are in Garmin semicircles (sint32). On `points`, x is a
 * running horizontal distance, r is the ground delta to the next point; on
 * `pointsSimplified`, r is the 3D segment length (hypotenuse), matching the
 * existing FIT-course behavior.
 *
 * @param {Object} profile
 * @returns {(Object|null)} null when the profile is invalid or has no segments.
 */
function toCourseShape(profile) {
    if(!profile || !profile.valid || profile.segments.length === 0) return null;

    const points = [];
    let x = 0;
    for(let i = 0; i < profile.smoothedPoints.length; i++) {
        const cur = profile.smoothedPoints[i];
        const raw = profile.rawPoints[i];
        const next = profile.smoothedPoints[i + 1];
        const sameSeg = next && next.segment === cur.segment;

        const run = sameSeg ? (next.distance - cur.distance) : 0;
        const slope = sameSeg && run > EPS ? 100 * (next.ele - cur.ele) / run : 0;

        points.push({
            x,
            y: cur.ele,
            distance: cur.distance,
            slope,
            r: run,
            position_lat: degreesToSemicircles(raw.lat),
            position_long: degreesToSemicircles(raw.lon),
        });

        if(sameSeg) x += run;
    }

    const pointsSimplified = profile.segments.map(s => {
        const rise = s.eleEnd - s.eleStart;
        const r = Math.sqrt(s.length * s.length + rise * rise); // 3D segment length
        return {
            x: s.distance,
            y: s.eleStart,
            distance: s.distance,
            slope: s.slope,
            r,
            position_lat: hasNum(s.lat) ? degreesToSemicircles(s.lat) : 0,
            position_long: hasNum(s.lon) ? degreesToSemicircles(s.lon) : 0,
        };
    });

    return {
        meta: {
            name: profile.meta.name,
            author: 'n/a',
            category: 'Course',
            description: '',
            distance: profile.meta.distance,
        },
        points,
        pointsSimplified,
    };
}

function hasNum(v) {
    return typeof v === 'number' && Number.isFinite(v);
}

export {
    MAX_POINTS,
    MAX_FILE_BYTES,
    DEFAULT_SMOOTHING_WINDOW_M,
    DEFAULT_SEGMENTATION_STEP_M,
    WARNING,
    ERROR,
    WarningCode,
    emptyRoute,
    buildRouteProfile,
    toCourseShape,
    hasError,
};
