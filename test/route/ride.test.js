/**
 * @jest-environment jsdom
 *
 * Route → Course selection cycle (no start, no trainer command).
 * Covers src/route/ride.js: isRideable, routeToCourse, createRideHandler.
 */

import { isRideable, routeToCourse, createRideHandler } from '../../src/route/ride.js';
import { readGpxToRoute } from '../../src/route/gpx-route.js';

const monoGpx = `<?xml version="1.0"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><trkseg>
    <trkpt lat="45.0000" lon="5.0000"><ele>100</ele></trkpt>
    <trkpt lat="45.0010" lon="5.0000"><ele>110</ele></trkpt>
    <trkpt lat="45.0020" lon="5.0000"><ele>120</ele></trkpt>
    <trkpt lat="45.0030" lon="5.0000"><ele>130</ele></trkpt>
  </trkseg></trk>
</gpx>`;

const multiGpx = `<?xml version="1.0"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <trkseg>
      <trkpt lat="45.0000" lon="5.0000"><ele>100</ele></trkpt>
      <trkpt lat="45.0010" lon="5.0000"><ele>110</ele></trkpt>
    </trkseg>
    <trkseg>
      <trkpt lat="46.0000" lon="6.0000"><ele>200</ele></trkpt>
      <trkpt lat="46.0010" lon="6.0000"><ele>210</ele></trkpt>
    </trkseg>
  </trk>
</gpx>`;

const monoProfile  = readGpxToRoute(monoGpx, 'mono.gpx');
const multiProfile = readGpxToRoute(multiGpx, 'multi.gpx');

// --- window-listener isolation for tests that use xf ---
const fnsPath = '../../src/functions.js';
const ridePath = '../../src/route/ride.js';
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
    for(const {type, fn, opts} of tracked) window.removeEventListener(type, fn, opts);
    tracked = [];
    jest.restoreAllMocks();
    jest.resetModules();
});

describe('isRideable', () => {
    test('valid mono-segment route is rideable', () => {
        expect(isRideable(monoProfile)).toBe(true);
    });

    test('multi-segment route is NOT rideable (blocked)', () => {
        expect(isRideable(multiProfile)).toBe(false);
    });

    test('invalid / null / empty profiles are not rideable', () => {
        expect(isRideable(null)).toBe(false);
        expect(isRideable(undefined)).toBe(false);
        expect(isRideable({})).toBe(false);
        expect(isRideable({...monoProfile, valid: false})).toBe(false);
    });
});

describe('routeToCourse', () => {
    test('returns a course conforming to the FIT-course contract for a rideable route', () => {
        const course = routeToCourse(monoProfile);
        expect(course).toBeTruthy();
        expect(course.meta).toMatchObject({name: expect.any(String), distance: expect.any(Number)});
        expect(Array.isArray(course.points)).toBe(true);
        expect(course.points.length).toBeGreaterThan(0);
        expect(Array.isArray(course.pointsSimplified)).toBe(true);
        expect(course.pointsSimplified.length).toBeGreaterThan(0);
        // every course point carries the contract fields
        for(const p of course.pointsSimplified) {
            expect(p).toHaveProperty('slope');
            expect(p).toHaveProperty('distance');
            expect(p).toHaveProperty('position_lat');
            expect(p).toHaveProperty('position_long');
        }
    });

    test('returns null for multi-segment and invalid routes', () => {
        expect(routeToCourse(multiProfile)).toBeNull();
        expect(routeToCourse({...monoProfile, valid: false})).toBeNull();
        expect(routeToCourse(null)).toBeNull();
    });
});

describe('createRideHandler (ui:route:ride)', () => {
    function runRide(store) {
        let xf;
        const observed = {pages: [], slopes: [], modes: [], starts: [], workouts: []};
        jest.isolateModules(() => {
            const mod = require(fnsPath);
            xf = mod.xf;
            const { createRideHandler } = require(ridePath);
            xf.create(store);
            xf.reg('ui:route:ride', createRideHandler(xf));
            xf.sub('ui:page-set',        v => observed.pages.push(v));
            xf.sub('ui:slope-target-set', v => observed.slopes.push(v));
            xf.sub('ui:mode-set',         v => observed.modes.push(v));
            xf.sub('ui:watchStart',       v => observed.starts.push(v));
            xf.sub('db:workout',          v => observed.workouts.push(v));
            xf.dispatch('ui:route:ride', null);
        });
        return observed;
    }

    test('riding a valid mono route sets db.workout, navigates home, sends no command and does not start', () => {
        const store = {route: monoProfile, workout: null};
        const obs = runRide(store);

        expect(store.workout).toBeTruthy();                 // course assigned to workout slot
        expect(store.workout.pointsSimplified.length).toBeGreaterThan(0);
        expect(store.route).toBe(monoProfile);              // route preserved for display/status
        expect(obs.pages).toEqual(['home']);                // navigate to session screen
        expect(obs.slopes).toEqual([]);                     // NO trainer command
        expect(obs.modes).toEqual([]);                      // NO mode change
        expect(obs.starts).toEqual([]);                     // NO auto-start (only Start button starts)
    });

    test('riding a multi-segment route is a no-op (blocked, current workout untouched)', () => {
        const previous = {meta: {name: 'previous'}, intervals: []};
        const store = {route: multiProfile, workout: previous};
        const obs = runRide(store);

        expect(store.workout).toBe(previous);               // unchanged
        expect(obs.pages).toEqual([]);
        expect(obs.slopes).toEqual([]);
    });

    test('riding with no route is a no-op', () => {
        const previous = {meta: {name: 'previous'}, intervals: []};
        const store = {route: null, workout: previous};
        const obs = runRide(store);

        expect(store.workout).toBe(previous);
        expect(obs.pages).toEqual([]);
    });
});
