/**
 * @jest-environment jsdom
 *
 * Integration: route → "Ride this route" → course → progression → end, driven
 * purely by xf events (no real trainer). Exercises ride.js (createRideHandler),
 * the course.js singleton, and the course engine, sharing one xf + one proxied
 * store — the same wiring db.js sets up in production.
 */

const fnsPath   = '../../src/functions.js';
const coursePath = '../../src/course.js';
const ridePath  = '../../src/route/ride.js';
const gpxPath   = '../../src/route/gpx-route.js';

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

function inIso(cb) {
    jest.isolateModules(() => cb(require(fnsPath).xf));
}

const monoGpx = `<?xml version="1.0"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><trkseg>
    <trkpt lat="45.0000" lon="5.0000"><ele>100</ele></trkpt>
    <trkpt lat="45.0010" lon="5.0000"><ele>110</ele></trkpt>
    <trkpt lat="45.0020" lon="5.0000"><ele>120</ele></trkpt>
    <trkpt lat="45.0030" lon="5.0000"><ele>130</ele></trkpt>
  </trkseg></trk>
</gpx>`;

describe('integration — ride a route end-to-end (no trainer)', () => {

    test('riding loads a course but sends NO slope before Start', () => {
        inIso(xf => {
            const { readGpxToRoute } = require(gpxPath);
            const { createRideHandler } = require(ridePath);
            require(coursePath);

            const profile = readGpxToRoute(monoGpx, 'mono.gpx');
            const store = {route: profile, workout: null, distance: 0};
            xf.create(store);
            xf.reg('ui:route:ride', createRideHandler(xf));

            const slopes = []; xf.sub('ui:slope-target-set', v => slopes.push(v));
            const modes = [];   xf.sub('ui:mode-set',         v => modes.push(v));
            const alt = [];     xf.sub('altitude',            v => alt.push(v));

            xf.dispatch('ui:route:ride', null);     // explicit ride action
            expect(store.workout).toBeTruthy();            // course is now the workout
            expect(store.workout.pointsSimplified.length).toBeGreaterThan(0);
            expect(slopes).toEqual([]);                   // NO trainer command before Start
            expect(modes).toEqual([]);
            expect(alt.length).toBeGreaterThan(0);        // course loaded -> altitude

            xf.dispatch('ui:workoutStart', null);         // Start
            expect(slopes).toHaveLength(1);               // first segment slope only
            expect(slopes[0]).toBeCloseTo(store.workout.pointsSimplified[0].slope, 5);
            expect(modes).toContain('sim');
        });
    });

    test('progression advances with distance and ends cleanly at the total', () => {
        inIso(xf => {
            const { readGpxToRoute } = require(gpxPath);
            const { createRideHandler } = require(ridePath);
            require(coursePath);

            const profile = readGpxToRoute(monoGpx, 'mono.gpx');
            const total = profile.meta.distance;
            const store = {route: profile, workout: null, distance: 0};
            xf.create(store);
            xf.reg('ui:route:ride', createRideHandler(xf));

            const slopes = [];  xf.sub('ui:slope-target-set', v => slopes.push(v));
            const positions = []; xf.sub('course:position',   v => positions.push(v));
            const dones = [];   xf.sub('course:done',         () => dones.push(true));

            xf.dispatch('ui:route:ride', null);
            xf.dispatch('ui:workoutStart', null);

            xf.dispatch('db:distance', {distance: total / 2});   // mid -> progression
            expect(positions.length).toBeGreaterThan(0);
            expect(dones).toEqual([]);

            xf.dispatch('db:distance', {distance: total});       // end
            expect(dones).toHaveLength(1);
            expect(slopes[slopes.length - 1]).toBe(0);           // neutral at end

            xf.dispatch('db:distance', {distance: total * 2});   // beyond -> no re-emit
            expect(dones).toHaveLength(1);
        });
    });

    test('stopping a live ride neutralizes the slope once', () => {
        inIso(xf => {
            const { readGpxToRoute } = require(gpxPath);
            const { createRideHandler } = require(ridePath);
            require(coursePath);

            const profile = readGpxToRoute(monoGpx, 'mono.gpx');
            const store = {route: profile, workout: null, distance: 0};
            xf.create(store);
            xf.reg('ui:route:ride', createRideHandler(xf));
            const slopes = []; xf.sub('ui:slope-target-set', v => slopes.push(v));

            xf.dispatch('ui:route:ride', null);
            xf.dispatch('ui:workoutStart', null);     // slope seg0
            const before = slopes.length;
            xf.dispatch('watch:stopped');            // stop -> neutral once
            expect(slopes.length).toBe(before + 1);
            expect(slopes[slopes.length - 1]).toBe(0);
        });
    });

    test('a ZWO-style workout (no points) never activates the course', () => {
        inIso(xf => {
            require(coursePath);
            const store = {workout: null};
            xf.create(store);
            const slopes = []; xf.sub('ui:slope-target-set', v => slopes.push(v));
            const alt = [];     xf.sub('altitude',            v => alt.push(v));

            const zwo = {
                meta: {name: 'ZWO', duration: 600},
                intervals: [{duration: 600, steps: [{duration: 600, power: 0.8}]}],
            };
            xf.dispatch('db:workout', {workout: zwo});   // no points -> not a course
            expect(alt).toEqual([]);                     // no altitude
            xf.dispatch('ui:workoutStart', null);
            expect(slopes).toEqual([]);                  // course inactive -> no slope, no sim
        });
    });

    test('trainer disconnect then reconnect: no command during outage, one neutral after', () => {
        inIso(xf => {
            const { readGpxToRoute } = require(gpxPath);
            const { createRideHandler } = require(ridePath);
            require(coursePath);

            const profile = readGpxToRoute(monoGpx, 'mono.gpx');
            const total = profile.meta.distance;
            const store = {route: profile, workout: null, distance: 0};
            xf.create(store);
            xf.reg('ui:route:ride', createRideHandler(xf));
            const slopes = []; xf.sub('ui:slope-target-set', v => slopes.push(v));

            xf.dispatch('ui:route:ride', null);
            xf.dispatch('ui:workoutStart', null);          // seg0 slope
            const before = slopes.length;

            xf.dispatch('ble:controllable:disconnected');  // mid-ride outage
            xf.dispatch('db:distance', {distance: total / 2}); // progression, NO slope command
            expect(slopes.length).toBe(before);            // nothing sent while disconnected

            xf.dispatch('ble:controllable:connected');     // reconnect
            expect(slopes.length).toBe(before + 1);        // exactly one neutral
            expect(slopes[slopes.length - 1]).toBe(0);

            xf.dispatch('ble:controllable:connected');     // second reconnect -> nothing more
            expect(slopes.length).toBe(before + 1);
        });
    });
});
