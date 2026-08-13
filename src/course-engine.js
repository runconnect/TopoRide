//
// Course Engine (pure)
//
// Pure state machine that drives virtual progression along a course, extracted
// from src/course.js so the safety-critical behavior is unit-testable without
// xf/DOM. The singleton in src/course.js wires these functions to the event bus.
//
// Safety contract (increment 2):
//   - Progression uses a local distance OFFSET captured at start
//     (progression = clamp(db.distance - startDistance, 0, total)). We never
//     touch the global db.distance reset.
//   - The position/index modulo logic of the old engine is GONE: distance is
//     clamped to [0, total]; there is no loop.
//   - End of route emits 'course:done' EXACTLY ONCE, positions the last valid
//     point, requests a NEUTRAL slope (0) once, and stops all progression.
//   - Stop / workout-change of a LIVE course requests a neutral slope once.
//   - Degenerate courses (no usable points) never enter the active state.
//
// Each function returns an array of [eventType, value] tuples for the singleton
// to dispatch (kept decoupled from xf here).
//
// Slope deduplication: segment slope commands are only (re)sent when the target
// grade changes by at least SLOPE_EPSILON (0.5 %). This matches the practical
// resolution of consumer smart trainers (FTMS grade is 0.01 % on the wire but
// ~0.5 % in real response) and avoids command spam on near-constant grades. The
// end-of-route and stop neutralizations are single-shot (guarded by state flags)
// and are NOT subject to this threshold — they always fire exactly once.
//

const SLOPE_EPSILON = 0.5;   // percent

function isUsableCourse(workout) {
    return !!(
        workout &&
        Array.isArray(workout.points) && workout.points.length >= 2 &&
        Array.isArray(workout.pointsSimplified) && workout.pointsSimplified.length >= 1 &&
        workout.meta && Number.isFinite(workout.meta.distance) && workout.meta.distance > 0
    );
}

function createState() {
    return {
        active: false,      // a usable course is loaded
        started: false,     // ride started (engine is driving progression)
        done: false,        // course finished
        startDistance: 0,   // db.distance offset captured at start
        pointIndex: 0,
        index: 0,
        slope: 0,
        lastSlope: NaN,     // last slope actually dispatched (for dedup)
        total: 0,
        points: [],
        simplified: [],
        disconnected: false,          // trainer currently unreachable
        neutralizeOnReconnect: false, // a neutral slope is owed on reconnect
    };
}

function resetProgression(state) {
    state.started = false;
    state.done = false;
    state.startDistance = 0;
    state.pointIndex = 0;
    state.index = 0;
    state.neutralizeOnReconnect = false;   // ride over: nothing owed on reconnect
}

// Select a course (db:workout). If a course ride was live, neutralize the
// outgoing course first. Loads + validates the new course.
function load(state, workout) {
    const events = [];
    const wasStarted = state.started;
    Object.assign(state, createState());

    if(wasStarted) {
        events.push(['ui:slope-target-set', 0]);   // safe handoff for outgoing course
    }

    if(isUsableCourse(workout)) {
        state.active = true;
        state.points = workout.points;
        state.simplified = workout.pointsSimplified;
        state.total = workout.meta.distance;
        state.index = 0;
        state.slope = segSlope(workout.pointsSimplified[0]);
        events.push(['altitude', workout.points[0].y]);
    }
    return events;
}

// Start the ride (ui:workoutStart / ui:watchStart). Captures the distance offset,
// initializes progression, emits the first altitude + first segment slope + sim.
// No-op if no usable course, or if already running.
function startRide(state, currentDistance) {
    if(!state.active) return [];
    if(state.started && !state.done) return [];

    state.started = true;
    state.done = false;
    state.startDistance = Number.isFinite(currentDistance) ? currentDistance : 0;
    state.pointIndex = 0;
    state.index = 0;
    state.slope = segSlope(state.simplified[0]);
    state.lastSlope = state.slope;

    return [
        ['altitude', state.points[0].y],
        ['ui:slope-target-set', state.slope],
        ['ui:mode-set', 'sim'],
    ];
}

// Drive progression from raw db.distance. Applies the offset and clamps.
function update(state, rawDistance) {
    if(!state.active || !state.started || state.done) return [];

    const base = Number.isFinite(rawDistance) ? rawDistance : 0;
    const d = clamp(base - state.startDistance, 0, state.total);
    const events = [];

    // End of route: position the last point, emit done + neutral once, stop.
    if(d >= state.total) {
        state.done = true;
        state.pointIndex = state.points.length - 1;
        state.index = state.simplified.length - 1;
        state.neutralizeOnReconnect = false;   // course over: nothing owed
        events.push(['course:position', pos(state.points[state.points.length - 1])]);
        events.push(['course:index', state.index]);
        events.push(['course:done', undefined]);
        if(!state.disconnected) {
            events.push(['ui:slope-target-set', 0]);
            state.lastSlope = 0;
        }
        return events;
    }

    // Nearest point (no modulo / no wrap).
    state.pointIndex = nearestIndex(state.points, d);
    events.push(['course:position', pos(state.points[state.pointIndex])]);

    // Segment selection (no modulo). Graph progress always advances; the slope
    // command is suppressed while the trainer is disconnected (no command loop,
    // and we cannot deliver it anyway).
    const seg = segmentForDistance(state.simplified, d);
    if(seg && seg.index !== state.index) {
        state.index = seg.index;
        state.slope = Number.isFinite(seg.slope) ? seg.slope : 0;
        events.push(['course:index', state.index]);
        if(!state.disconnected && Math.abs(state.slope - state.lastSlope) >= SLOPE_EPSILON) {
            state.lastSlope = state.slope;
            events.push(['ui:slope-target-set', state.slope]);
        }
    }
    return events;
}

// Trainer disconnect during a ride. We cannot change the grade of a device that
// is unreachable, so we send NOTHING and do not pretend it was neutralized: we
// only record that a neutralization is owed, to be attempted ONCE on reconnect
// (and only if the ride is still active). No command loop is produced while the
// trainer is away (update() suppresses slope commands while disconnected).
function onTrainerDisconnect(state) {
    if(state.started && !state.done) {
        state.disconnected = true;
        state.neutralizeOnReconnect = true;
    }
    return [];
}

// Trainer reconnect. If a neutralization was owed and the ride is still active,
// request neutral slope exactly once, then clear the flag. Otherwise just clear
// the flag and emit nothing (the ride ended/stopped meanwhile, or nothing owed).
function onTrainerReconnect(state) {
    state.disconnected = false;
    const owed = state.neutralizeOnReconnect && state.started && !state.done;
    state.neutralizeOnReconnect = false;   // cleared after the attempt decision
    if(owed) {
        state.lastSlope = 0;
        return [['ui:slope-target-set', 0]];
    }
    return [];
}

// Stop the ride (watch:stopped). Neutral slope once for a live course, then reset
// internal progression so a later restart begins fresh.
function stopRide(state) {
    const events = [];
    if(state.started && !state.done) {
        events.push(['ui:slope-target-set', 0]);  // neutral, once
        state.lastSlope = 0;
    }
    resetProgression(state);
    return events;
}

// --- helpers ---
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function pos(p) { return {position_lat: p.position_lat, position_long: p.position_long}; }
function segSlope(s) { return (s && Number.isFinite(s.slope)) ? s.slope : 0; }

// Largest i with points[i].distance <= d, tie-broken to the nearer neighbor.
function nearestIndex(points, d) {
    const last = points.length - 1;
    if(d <= points[0].distance) return 0;
    if(d >= points[last].distance) return last;

    let lo = 0, hi = last;
    while(lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if(points[mid].distance <= d) lo = mid; else hi = mid - 1;
    }
    if(lo < last) {
        const a = Math.abs(points[lo].distance - d);
        const b = Math.abs(points[lo + 1].distance - d);
        if(b < a) lo = lo + 1;
    }
    return lo;
}

// Segment whose [distance, distance + r) covers d, else the last segment.
function segmentForDistance(simplified, d) {
    for(let i = 0; i < simplified.length; i++) {
        const start = simplified[i].distance;
        const len = Number.isFinite(simplified[i].r) ? simplified[i].r : 0;
        if(d < start + len) return {index: i, slope: simplified[i].slope};
    }
    const last = simplified.length - 1;
    return {index: last, slope: simplified[last].slope};
}

export {
    isUsableCourse,
    createState,
    load,
    startRide,
    update,
    stopRide,
    onTrainerDisconnect,
    onTrainerReconnect,
};
