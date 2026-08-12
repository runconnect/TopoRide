import { segmentByDistance } from '../../src/route/route-segmentation.js';

const pt = (distance, ele, segment = 0, lat, lon) => ({distance, ele, segment, lat, lon});

describe('Route Segmentation', () => {

    test('regular step over a steady climb', () => {
        // 200 m, +20 m, steady 10% — step 100 m -> 2 segments
        const points = [pt(0, 100), pt(100, 110), pt(200, 120)];
        const segs = segmentByDistance(points, {stepMeters: 100});

        expect(segs).toHaveLength(2);
        expect(segs[0]).toMatchObject({distance: 0, length: 100, eleStart: 100, eleEnd: 110, slope: 10});
        expect(segs[1]).toMatchObject({distance: 100, length: 100, eleStart: 110, eleEnd: 120, slope: 10});
    });

    test('interpolates altitude at boundaries that fall between points', () => {
        // Only two raw points (0->100m, 100->120m). step 100 m forces a boundary
        // at d=100, whose altitude must be interpolated to 110.
        const points = [pt(0, 100), pt(200, 120)];
        const segs = segmentByDistance(points, {stepMeters: 100});

        expect(segs).toHaveLength(2);
        expect(segs[0].eleStart).toBeCloseTo(100, 6);
        expect(segs[0].eleEnd).toBeCloseTo(110, 6);
        expect(segs[1].eleStart).toBeCloseTo(110, 6);
        expect(segs[1].eleEnd).toBeCloseTo(120, 6);
    });

    test('last segment per GPX segment may be shorter than the step', () => {
        // 200 m at step 50 -> boundaries 0,50,100,150,200 -> 4 segments
        const points = [pt(0, 100), pt(100, 110), pt(200, 120)];
        const segs = segmentByDistance(points, {stepMeters: 50});

        expect(segs).toHaveLength(4);
        expect(segs.map(s => s.length)).toEqual([50, 50, 50, 50]);
        // steady 10% everywhere
        expect(segs.every(s => Math.abs(s.slope - 10) < 1e-9)).toBe(true);
    });

    test('short GPX segment (< step) yields one partial segment', () => {
        const points = [pt(0, 100), pt(5, 101)]; // 5 m only
        const segs = segmentByDistance(points, {stepMeters: 20});
        expect(segs).toHaveLength(1);
        expect(segs[0].length).toBeCloseTo(5, 6);
    });

    test('does NOT place a segment across a GPX segment break', () => {
        // seg0: 0..100 m, seg1: 100..200 m (different segment index). The altitude
        // jump (110 -> 200) must never become a segment.
        const points = [
            pt(0, 100, 0), pt(100, 110, 0),
            pt(100, 200, 1), pt(200, 210, 1),
        ];
        const segs = segmentByDistance(points, {stepMeters: 50});

        expect(segs).toHaveLength(4);
        expect(segs.map(s => s.segment)).toEqual([0, 0, 1, 1]);
        // no segment bridges the break: slopes stay ~10% (no 90% spike)
        expect(segs.every(s => Math.abs(s.slope - 10) < 1e-9)).toBe(true);
    });

    test('interpolates lat/lon at segment starts when present', () => {
        const points = [
            pt(0, 100, 0, 45.000, 5.000),
            pt(100, 110, 0, 45.001, 5.001),
        ];
        const segs = segmentByDistance(points, {stepMeters: 50});
        expect(segs[0].lat).toBeCloseTo(45.000, 6);
        expect(segs[0].lon).toBeCloseTo(5.000, 6);
        expect(segs[1].lat).toBeCloseTo(45.0005, 6);
        expect(segs[1].lon).toBeCloseTo(5.0005, 6);
    });

    test('omits lat/lon cleanly when not provided', () => {
        const points = [pt(0, 100), pt(100, 110)];
        const segs = segmentByDistance(points, {stepMeters: 100});
        expect(segs[0].lat).toBeUndefined();
        expect(segs[0].lon).toBeUndefined();
    });

    test('empty or zero-distance input yields no segments', () => {
        expect(segmentByDistance([], {stepMeters: 20})).toEqual([]);
        expect(segmentByDistance([pt(0, 100)], {stepMeters: 20})).toEqual([]);
        expect(segmentByDistance([pt(0, 100), pt(0, 100)], {stepMeters: 20})).toEqual([]);
    });
});
