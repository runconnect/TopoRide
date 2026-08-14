/**
 * @jest-environment jsdom
 *
 * Characterization tests for src/course.js — these capture the CURRENT behavior
 * of the (unchanged) course engine, as a safety net before increment 2 changes it.
 *
 * course.js builds a stateful singleton that subscribes to `xf` (window events)
 * on import and exposes no reset. To keep tests independent we:
 *   - run each test in jest.isolateModules (fresh xf + fresh course singleton),
 *   - instrument window.addEventListener to remove every listener after each test.
 *
 * NOTE: these tests run against the course SINGLETON via xf. The pure engine
 * logic is covered directly in course-engine.test.js. The "no end / loop" gap
 * captured originally is now FIXED (course.js delegates to course-engine.js);
 * the test below was updated to assert the corrected end-of-route behavior. The
 * "empty points" guard is covered in course-engine.test.js (isUsableCourse).
 */

const fnsPath = '../../src/functions.js';
const coursePath = '../../src/course.js';

let tracked = [];

beforeEach(() => {
    tracked = [];
    const real = window.addEventListener.bind(window);
    jest.spyOn(window, 'addEventListener').mockImplementation((type, fn, opts) => {
        tracked.push({type, fn, opts});
        return real(type, fn, opts);
    });
});

afterEach(() => {
    for(const {type, fn, opts} of tracked) {
        window.removeEventListener(type, fn, opts);
    }
    tracked = [];
    jest.restoreAllMocks();
    jest.resetModules();
});

function inIsolatedCourse(cb) {
    jest.isolateModules(() => {
        const { xf } = require(fnsPath);
        require(coursePath); // side effect: constructs the course singleton + xf subs
        cb(xf);
    });
}

// Deterministic synthetic course: 40 m total, 3 simplified segments.
// Segments: [0..15m) slope 5%, [15..30m) slope 8%, [30..40m] slope 3%.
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
            {distance: 0,  r: 15, slope: 5, position_lat: 1, position_long: 10},
            {distance: 15, r: 15, slope: 8, position_lat: 3, position_long: 30},
            {distance: 30, r: 10, slope: 3, position_lat: 5, position_long: 50},
        ],
    };
}

describe('course.js — characterization (current behavior, code unchanged)', () => {

    test('start applies the first segment slope and Simulation mode', () => {
        inIsolatedCourse(xf => {
            const slopes = [];
            const modes = [];
            xf.sub('ui:slope-target-set', v => slopes.push(v));
            xf.sub('ui:mode-set',         v => modes.push(v));

            xf.dispatch('db:workout', {workout: fixture()});
            xf.dispatch('ui:workoutStart', null);

            expect(slopes).toEqual([5]);
            expect(modes).toEqual(['sim']);
        });
    });

    test('selecting a course emits altitude but no slope command (nothing before Start)', () => {
        inIsolatedCourse(xf => {
            const slopes = [];
            const alt = [];
            xf.sub('ui:slope-target-set', v => slopes.push(v));
            xf.sub('altitude',            v => alt.push(v));

            xf.dispatch('db:workout', {workout: fixture()});

            expect(slopes).toEqual([]);   // no trainer command just from selecting
            expect(alt).toEqual([100]);   // first point altitude
        });
    });

    test('distance crossing the first segment boundary advances to segment 1', () => {
        inIsolatedCourse(xf => {
            const slopes = [];
            const indexes = [];
            xf.sub('ui:slope-target-set', v => slopes.push(v));
            xf.sub('course:index',        v => indexes.push(v));

            xf.dispatch('db:workout', {workout: fixture()});
            xf.dispatch('ui:workoutStart', null);
            xf.dispatch('db:distance', {distance: 16});

            expect(slopes).toEqual([5, 8]); // seg0 at start, seg8 after boundary
            expect(indexes).toEqual([1]);
        });
    });

    test('distance emits a course position (nearest point lat/long)', () => {
        inIsolatedCourse(xf => {
            const positions = [];
            xf.sub('course:position', v => positions.push(v));

            xf.dispatch('db:workout', {workout: fixture()});
            xf.dispatch('ui:workoutStart', null);
            xf.dispatch('db:distance', {distance: 10});

            expect(positions.length).toBe(1);
            expect(positions[0]).toMatchObject({
                position_lat: expect.any(Number),
                position_long: expect.any(Number),
            });
        });
    });

    test('FIXED: reaching the end emits course:done once and stops (no loop)', () => {
        inIsolatedCourse(xf => {
            const done = [];
            xf.sub('course:done', () => done.push(true));

            xf.dispatch('db:workout', {workout: fixture()});
            xf.dispatch('ui:workoutStart', null);
            xf.dispatch('db:distance', {distance: 40});   // total -> end
            expect(done).toHaveLength(1);

            xf.dispatch('db:distance', {distance: 80});   // beyond -> no re-emit
            xf.dispatch('db:distance', {distance: 5});    // would have wrapped before
            expect(done).toHaveLength(1);
        });
    });

    // NOTE: the "empty points" gap (course.js#onWorkout reads first([]).y and is
    // unguarded) is not exercised here — under jsdom dispatchEvent reports the
    // listener error as "Uncaught" and jest fails the test regardless of try/catch.
    // That guard is covered directly in step 4 via the engine's pure functions.
});
