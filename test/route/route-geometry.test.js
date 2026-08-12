import {
    EARTH_RADIUS_M,
    haversine,
    azimuth,
    cumulativeDistance,
    degreesToSemicircles,
} from '../../src/route/route-geometry.js';

describe('Route Geometry', () => {

    describe('haversine', () => {
        test('distance between identical points is 0', () => {
            const p = {lat: 45.0, lon: 5.0};
            expect(haversine(p, p)).toBe(0);
        });

        test('1 degree of longitude at the equator is ~111.195 km', () => {
            const a = {lat: 0, lon: 0};
            const b = {lat: 0, lon: 1};
            const expected = (Math.PI * EARTH_RADIUS_M) / 180; // ~111194.93 m
            expect(haversine(a, b)).toBeCloseTo(expected, -2); // within ~1 m
        });

        test('is symmetric', () => {
            const a = {lat: 45.18, lon: 5.72};
            const b = {lat: 45.20, lon: 5.80};
            expect(haversine(a, b)).toBeCloseTo(haversine(b, a), -6);
        });

        test('is always non-negative', () => {
            expect(haversine({lat: -10, lon: -10}, {lat: 10, lon: 10})).toBeGreaterThanOrEqual(0);
        });
    });

    describe('azimuth', () => {
        test('due east is ~90 deg', () => {
            const a = {lat: 0, lon: 0};
            const b = {lat: 0, lon: 1};
            expect(azimuth(a, b)).toBeCloseTo(90, 0);
        });

        test('due north is ~0 deg', () => {
            const a = {lat: 0, lon: 0};
            const b = {lat: 1, lon: 0};
            expect(azimuth(a, b)).toBeCloseTo(0, 0);
        });

        test('result is in [0, 360)', () => {
            const a = {lat: 45, lon: 5};
            const b = {lat: 44, lon: 3};
            const bearing = azimuth(a, b);
            expect(bearing).toBeGreaterThanOrEqual(0);
            expect(bearing).toBeLessThan(360);
        });
    });

    describe('cumulativeDistance', () => {
        test('single point yields [0]', () => {
            expect(cumulativeDistance([{lat: 0, lon: 0, segment: 0}])).toEqual([0]);
        });

        test('is monotonically non-decreasing within a single segment', () => {
            const points = [
                {lat: 0, lon: 0, segment: 0},
                {lat: 0, lon: 0.001, segment: 0},
                {lat: 0, lon: 0.002, segment: 0},
            ];
            const d = cumulativeDistance(points);
            expect(d[0]).toBe(0);
            expect(d[1]).toBeGreaterThan(0);
            expect(d[2]).toBeGreaterThanOrEqual(d[1]);
        });

        test('does NOT add distance across a segment break', () => {
            // Two segments, each with two points. The geographic gap between the
            // end of segment 0 and the start of segment 1 must contribute 0 m.
            const points = [
                {lat: 0, lon: 0, segment: 0},
                {lat: 0, lon: 0.01, segment: 0},   // ~1112 m
                {lat: 45, lon: 45, segment: 1},    // huge geographic jump, ignored
                {lat: 45, lon: 45.01, segment: 1}, // ~784 m
            ];
            const d = cumulativeDistance(points);

            // First point of segment 1 keeps the cumulative value of the last
            // point of segment 0 (gap = 0 m).
            expect(d[2]).toBeCloseTo(d[1], -6);
            // Then segment 1 accumulates its own internal distance.
            expect(d[3]).toBeGreaterThan(d[2]);
        });
    });

    describe('degreesToSemicircles', () => {
        test('0 deg -> 0 semicircles', () => {
            expect(degreesToSemicircles(0)).toBe(0);
        });

        test('1 deg -> round(2^31 / 180)', () => {
            const expected = Math.round(Math.pow(2, 31) / 180);
            expect(degreesToSemicircles(1)).toBe(expected);
        });

        test('negative degrees stay negative', () => {
            expect(degreesToSemicircles(-1)).toBe(-Math.round(Math.pow(2, 31) / 180));
        });
    });
});
