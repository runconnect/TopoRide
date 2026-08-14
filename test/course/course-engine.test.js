/**
 * Unit tests for the pure course engine (src/course-engine.js).
 * No xf, no DOM — direct state/function calls.
 */

import {
    isUsableCourse,
    createState,
    load,
    startRide,
    update,
    stopRide,
    onTrainerDisconnect,
    onTrainerReconnect,
} from '../../src/course-engine.js';

// 40 m total, segments: [0..15) 5%, [15..30) 8%, [30..40] 3%.
function fixture() {
    return {
        meta: {distance: 40},
        points: [
            {position_lat: 1, position_long: 10, distance: 0,  y: 100},
            {position_lat: 2, position_long: 20, distance: 10, y: 101},
            {position_lat: 3, position_long: 30, distance: 20, y: 102},
            {position_lat: 4, position_long: 40, distance: 30, y: 103},
            {position_lat: 5, position_long: 50, distance: 40, y: 104},
        ],
        pointsSimplified: [
            {distance: 0,  r: 15, slope: 5},
            {distance: 15, r: 15, slope: 8},
            {distance: 30, r: 10, slope: 3},
        ],
    };
}

// Variant where two consecutive segments differ by less than the 0.5% dedup
// threshold (5.0% then 5.2%).
function nearEqualFixture() {
    return {
        meta: {distance: 40},
        points: [
            {position_lat: 1, position_long: 10, distance: 0,  y: 100},
            {position_lat: 2, position_long: 20, distance: 20, y: 101},
            {position_lat: 3, position_long: 30, distance: 40, y: 102},
        ],
        pointsSimplified: [
            {distance: 0,  r: 20, slope: 5.0},
            {distance: 20, r: 20, slope: 5.2},
        ],
    };
}

function slopesFrom(events) { return events.filter(e => e[0] === 'ui:slope-target-set').map(e => e[1]); }
function indexesFrom(events) { return events.filter(e => e[0] === 'course:index').map(e => e[1]); }
function hasDone(events) { return events.some(e => e[0] === 'course:done'); }

describe('course-engine — validation', () => {
    test('isUsableCourse rejects degenerate inputs', () => {
        expect(isUsableCourse(null)).toBe(false);
        expect(isUsableCourse({})).toBe(false);
        expect(isUsableCourse({meta: {distance: 40}, points: [], pointsSimplified: []})).toBe(false);
        expect(isUsableCourse({meta: {distance: 0}, points: [{}, {}], pointsSimplified: [{}]})).toBe(false);
        expect(isUsableCourse(fixture())).toBe(true);
    });

    test('load of a degenerate course never activates the engine', () => {
        const s = createState();
        const events = load(s, {meta: {distance: 0}, points: [], pointsSimplified: []});
        expect(s.active).toBe(false);
        expect(events).toEqual([]);   // no altitude, no command
    });
});

describe('course-engine — start & first slope', () => {
    test('start captures the distance offset and emits segment-0 slope + sim', () => {
        const s = createState();
        load(s, fixture());
        const events = startRide(s, 0);
        expect(s.started).toBe(true);
        expect(s.startDistance).toBe(0);
        expect(slopesFrom(events)).toEqual([5]);
        expect(events.some(e => e[0] === 'ui:mode-set' && e[1] === 'sim')).toBe(true);
    });

    test('start with a non-zero current distance records the offset', () => {
        const s = createState();
        load(s, fixture());
        startRide(s, 1000);
        expect(s.startDistance).toBe(1000);
    });

    test('start is a no-op without a usable course', () => {
        const s = createState();
        expect(startRide(s, 0)).toEqual([]);
        expect(s.started).toBe(false);
    });
});

describe('course-engine — progression (offset + clamp, no loop)', () => {
    test('distance 0 keeps segment 0 (no spurious command)', () => {
        const s = createState();
        load(s, fixture());
        startRide(s, 0);
        const events = update(s, 0);
        expect(slopesFrom(events)).toEqual([]);   // seg 0 already set at start
        expect(s.index).toBe(0);
        expect(s.done).toBe(false);
    });

    test('mid-course distance selects the expected segment slope', () => {
        const s = createState();
        load(s, fixture());
        startRide(s, 0);
        const events = update(s, 16);             // into segment 1
        expect(indexesFrom(events)).toEqual([1]);
        expect(slopesFrom(events)).toEqual([8]);
    });

    test('progression uses the start offset', () => {
        const s = createState();
        load(s, fixture());
        startRide(s, 1000);
        expect(slopesFrom(update(s, 1000))).toEqual([]);   // d = 1000-1000 = 0 -> seg0 (current)
        expect(slopesFrom(update(s, 1016))).toEqual([8]);  // d = 16 -> seg1
        expect(slopesFrom(update(s, 1031))).toEqual([3]);  // d = 31 -> seg2
        expect(s.index).toBe(2);
    });

    test('distance beyond total is clamped (no index out of bounds, no throw)', () => {
        const s = createState();
        load(s, fixture());
        startRide(s, 0);
        expect(() => update(s, 1e9)).not.toThrow();
        expect(s.done).toBe(true);
        expect(s.pointIndex).toBe(s.points.length - 1);
    });

    test('slope commands below the 0.5% dedup threshold are not re-sent (index still advances)', () => {
        const s = createState();
        load(s, nearEqualFixture());   // seg0 5.0%, seg1 5.2%
        startRide(s, 0);               // slope 5.0 dispatched, lastSlope = 5.0
        expect(slopesFrom(update(s, 10))).toEqual([]);   // still seg0 -> no change
        const into2 = update(s, 25);                     // seg1, slope 5.2 (delta 0.2)
        expect(indexesFrom(into2)).toEqual([1]);         // graph progress advances
        expect(slopesFrom(into2)).toEqual([]);           // but no redundant slope command
    });
});

describe('course-engine — end of route', () => {
    test('reaching the total emits course:done exactly once + a single neutral slope', () => {
        const s = createState();
        load(s, fixture());
        startRide(s, 0);
        const end = update(s, 40);                 // exactly total
        expect(hasDone(end)).toBe(true);
        expect(slopesFrom(end)).toEqual([0]);      // neutral, once
        expect(s.done).toBe(true);

        // Further updates must do nothing (no loop, no re-emit).
        const again = update(s, 80);
        expect(again).toEqual([]);
        expect(s.done).toBe(true);
    });

    test('never auto-restarts at the first position after ending', () => {
        const s = createState();
        load(s, fixture());
        startRide(s, 0);
        update(s, 40);
        update(s, 80);                             // well beyond
        update(s, 5);                              // a "wrapped" distance must NOT restart
        expect(s.done).toBe(true);
        expect(s.pointIndex).toBe(s.points.length - 1);   // still parked at the end
    });
});

describe('course-engine — stop & neutralization', () => {
    test('stop on a live course requests neutral slope once and resets progression', () => {
        const s = createState();
        load(s, fixture());
        startRide(s, 0);
        update(s, 16);
        const events = stopRide(s);
        expect(slopesFrom(events)).toEqual([0]);
        expect(s.started).toBe(false);
    });

    test('stop after the course is done does not re-neutralize', () => {
        const s = createState();
        load(s, fixture());
        startRide(s, 0);
        update(s, 40);                             // done (already neutralized at end)
        const events = stopRide(s);
        expect(slopesFrom(events)).toEqual([]);
    });

    test('stop with no course started emits nothing', () => {
        const s = createState();
        expect(stopRide(s)).toEqual([]);
    });

    test('changing the workout mid-ride neutralizes the outgoing course', () => {
        const s = createState();
        load(s, fixture());
        startRide(s, 0);
        const events = load(s, {meta: {name: 'other'}, intervals: []});   // not a course
        expect(slopesFrom(events)).toEqual([0]);   // neutral handoff
        expect(s.active).toBe(false);              // new workout is not a course
    });
});

describe('course-engine — trainer disconnect / reconnect', () => {
    test('a disconnect during an active ride sets the neutralization flag and sends nothing', () => {
        const s = createState();
        load(s, fixture());
        startRide(s, 0);
        const events = onTrainerDisconnect(s);
        expect(s.disconnected).toBe(true);
        expect(s.neutralizeOnReconnect).toBe(true);
        expect(events).toEqual([]);                // no command while disconnected
    });

    test('no slope command is emitted while the trainer is disconnected', () => {
        const s = createState();
        load(s, fixture());
        startRide(s, 0);                           // lastSlope = seg0 (5)
        onTrainerDisconnect(s);
        const events = update(s, 16);              // would normally advance to seg1 (8)
        expect(indexesFrom(events)).toEqual([1]);  // graph progress still advances
        expect(slopesFrom(events)).toEqual([]);    // but NO slope command
    });

    test('reconnect requests a single neutralization while the ride is still active', () => {
        const s = createState();
        load(s, fixture());
        startRide(s, 0);
        onTrainerDisconnect(s);

        const reconnect = onTrainerReconnect(s);
        expect(slopesFrom(reconnect)).toEqual([0]); // exactly one neutral
        expect(s.disconnected).toBe(false);
        expect(s.neutralizeOnReconnect).toBe(false);

        const again = onTrainerReconnect(s);        // not owed a second time
        expect(slopesFrom(again)).toEqual([]);
    });

    test('reconnect does NOT neutralize if the ride was stopped meanwhile', () => {
        const s = createState();
        load(s, fixture());
        startRide(s, 0);
        onTrainerDisconnect(s);
        stopRide(s);                                // ride ended during the outage

        const reconnect = onTrainerReconnect(s);
        expect(slopesFrom(reconnect)).toEqual([]);  // no neutral (course no longer active)
        expect(s.neutralizeOnReconnect).toBe(false);
    });

    test('a disconnect with no active ride sets no flag', () => {
        const s = createState();
        load(s, fixture());                         // loaded but not started
        onTrainerDisconnect(s);
        expect(s.disconnected).toBe(false);
        expect(s.neutralizeOnReconnect).toBe(false);
    });
});
