import {
    smoothElevation,
    computeSlope,
    elevationStats,
} from '../../src/route/elevation-processing.js';

const seg = (distance, ele, segment = 0) => ({distance, ele, segment});

describe('Elevation Processing', () => {

    describe('smoothElevation', () => {
        test('windowMeters <= 0 returns elevation unchanged', () => {
            const points = [seg(0, 100), seg(10, 110), seg(20, 90)];
            const out = smoothElevation(points, {windowMeters: 0});
            expect(out.map(p => p.ele)).toEqual([100, 110, 90]);
        });

        test('flat elevation is unchanged', () => {
            const points = [seg(0, 100), seg(50, 100), seg(100, 100)];
            const out = smoothElevation(points, {windowMeters: 40});
            expect(out.map(p => p.ele)).toEqual([100, 100, 100]);
        });

        test('centered moving average over a distance window', () => {
            // distances 0..40, ele noisy around 100, full window = 40 m (+/-20 m)
            const points = [
                seg(0, 100), seg(10, 110), seg(20, 90), seg(30, 110), seg(40, 100),
            ];
            const out = smoothElevation(points, {windowMeters: 40});
            // Hand-computed: edges stay 100, fully-centered middle is the mean (102),
            // intermediate points are 102.5.
            expect(out.map(p => p.ele)).toEqual([100, 102.5, 102, 102.5, 100]);
        });

        test('does NOT smooth across a segment break', () => {
            // seg0 ends at 110, seg1 starts at 200 (same cumulative distance 10).
            // The 200 must not bleed into seg0's last point.
            const points = [
                seg(0, 100, 0), seg(10, 110, 0),
                seg(10, 200, 1), seg(20, 210, 1),
            ];
            const out = smoothElevation(points, {windowMeters: 40});
            // seg0 window covers both points -> 105; seg1 -> 205
            expect(out[1].ele).toBe(105);
            expect(out[2].ele).toBe(205);
        });

        test('does not mutate the input', () => {
            const points = [seg(0, 100), seg(10, 110)];
            const snapshot = points.map(p => ({...p}));
            smoothElevation(points, {windowMeters: 40});
            expect(points).toEqual(snapshot);
        });
    });

    describe('computeSlope', () => {
        test('1 m rise over 100 m is 1%', () => {
            expect(computeSlope({distance: 0, ele: 100}, {distance: 100, ele: 101})).toBeCloseTo(1, 6);
        });

        test('negative slope', () => {
            expect(computeSlope({distance: 0, ele: 100}, {distance: 100, ele: 99})).toBeCloseTo(-1, 6);
        });

        test('zero run yields 0 (no division by zero)', () => {
            expect(computeSlope({distance: 50, ele: 100}, {distance: 50, ele: 200})).toBe(0);
        });
    });

    describe('elevationStats', () => {
        test('steady climb: ascent only', () => {
            const points = [seg(0, 100), seg(100, 110), seg(200, 120)];
            const stats = elevationStats(points);
            expect(stats.ascent).toBeCloseTo(20, 6);
            expect(stats.descent).toBe(0);
            expect(stats.min).toBe(100);
            expect(stats.max).toBe(120);
        });

        test('mixed ascent and descent', () => {
            const points = [seg(0, 100), seg(100, 150), seg(200, 130)];
            const stats = elevationStats(points);
            expect(stats.ascent).toBeCloseTo(50, 6);
            expect(stats.descent).toBeCloseTo(20, 6);
            expect(stats.min).toBe(100);
            expect(stats.max).toBe(150);
        });

        test('does NOT count altitude jumps across a segment break', () => {
            const points = [
                seg(0, 100, 0), seg(10, 110, 0),   // +10 within seg0
                seg(10, 200, 1), seg(20, 210, 1),  // +10 within seg1; 110->200 ignored
            ];
            const stats = elevationStats(points);
            expect(stats.ascent).toBeCloseTo(20, 6);
            expect(stats.descent).toBe(0);
            expect(stats.min).toBe(100);
            expect(stats.max).toBe(210);
        });

        test('empty input yields zero/Infinity-safe stats', () => {
            const stats = elevationStats([]);
            expect(stats.ascent).toBe(0);
            expect(stats.descent).toBe(0);
            expect(stats.min).toBe(Infinity);
            expect(stats.max).toBe(-Infinity);
        });
    });
});
