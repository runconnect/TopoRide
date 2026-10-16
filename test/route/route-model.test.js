import {
    MAX_POINTS,
    MAX_FILE_BYTES,
    DEFAULT_SMOOTHING_WINDOW_M,
    DEFAULT_SEGMENTATION_STEP_M,
    WarningCode,
    emptyRoute,
    buildRouteProfile,
    toCourseShape,
    hasError,
} from '../../src/route/route-model.js';

// Helper: points along the equator so distances are predictable (~111 km per
// degree of longitude). ele is set explicitly.
const climb = (gpxSegmentCount = 1) => [
    {lat: 0, lon: 0.000, ele: 100, segment: 0},
    {lat: 0, lon: 0.001, ele: 110, segment: 0},
    {lat: 0, lon: 0.002, ele: 120, segment: 0},
];

describe('Route Model', () => {

    describe('limits & defaults', () => {
        test('exposes documented safety limits and defaults', () => {
            expect(MAX_POINTS).toBeGreaterThan(0);
            expect(MAX_FILE_BYTES).toBeGreaterThan(0);
            expect(DEFAULT_SMOOTHING_WINDOW_M).toBe(50);
            expect(DEFAULT_SEGMENTATION_STEP_M).toBe(20);
        });
    });

    describe('emptyRoute', () => {
        test('has the canonical shape with valid=false and empty collections', () => {
            const e = emptyRoute();
            expect(e.valid).toBe(false);
            expect(e.rawPoints).toEqual([]);
            expect(e.smoothedPoints).toEqual([]);
            expect(e.segments).toEqual([]);
            expect(e.warnings).toEqual([]);
            expect(e.meta).toMatchObject({
                distance: 0, ascent: 0, descent: 0,
                minAltitude: 0, maxAltitude: 0,
                pointCount: 0, segmentCount: 0,
            });
            expect(e.params).toMatchObject({
                smoothingWindowMeters: DEFAULT_SMOOTHING_WINDOW_M,
                segmentationStepMeters: DEFAULT_SEGMENTATION_STEP_M,
            });
        });
    });

    describe('buildRouteProfile (valid)', () => {
        const profile = buildRouteProfile({rawPoints: climb(), name: 'Alpe', fileName: 'alpe.gpx'});

        test('is valid and has no error-level warnings', () => {
            expect(profile.valid).toBe(true);
            expect(hasError(profile.warnings)).toBe(false);
        });

        test('carries identity metadata', () => {
            expect(profile.meta.name).toBe('Alpe');
            expect(profile.meta.fileName).toBe('alpe.gpx');
            expect(profile.meta.importedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
            expect(profile.meta.segmentCount).toBe(1);
        });

        test('attaches cumulative distance to raw points and computes total', () => {
            expect(profile.rawPoints[0].distance).toBe(0);
            expect(profile.rawPoints[2].distance).toBeGreaterThan(200);
            expect(profile.meta.distance).toBeCloseTo(profile.rawPoints[2].distance, 6);
        });

        test('keeps raw altitude consultable and computes stats on smoothed', () => {
            // linear climb -> smoothing is identity -> stats are exact
            expect(profile.rawPoints[2].ele).toBe(120);
            expect(profile.smoothedPoints.length).toBe(profile.rawPoints.length);
            expect(profile.meta.ascent).toBeCloseTo(20, 6);
            expect(profile.meta.descent).toBe(0);
            expect(profile.meta.minAltitude).toBeCloseTo(100, 6);
            expect(profile.meta.maxAltitude).toBeCloseTo(120, 6);
        });

        test('produces fixed-distance segments', () => {
            expect(profile.segments.length).toBeGreaterThanOrEqual(10);
            expect(profile.segments.every(s => s.length <= DEFAULT_SEGMENTATION_STEP_M + 1e-6)).toBe(true);
        });
    });

    describe('buildRouteProfile (rejections)', () => {
        test('no points', () => {
            const p = buildRouteProfile({rawPoints: []});
            expect(p.valid).toBe(false);
            expect(p.warnings.find(w => w.code === WarningCode.NoPoints)).toBeTruthy();
        });

        test('single point', () => {
            const p = buildRouteProfile({rawPoints: [{lat: 0, lon: 0, ele: 100, segment: 0}]});
            expect(p.valid).toBe(false);
            expect(p.warnings.find(w => w.code === WarningCode.SinglePoint)).toBeTruthy();
        });

        test('zero distance (coincident points)', () => {
            const p = buildRouteProfile({
                rawPoints: [
                    {lat: 0, lon: 0, ele: 100, segment: 0},
                    {lat: 0, lon: 0, ele: 110, segment: 0},
                ],
            });
            expect(p.valid).toBe(false);
            expect(p.warnings.find(w => w.code === WarningCode.ZeroDistance)).toBeTruthy();
        });
    });

    describe('buildRouteProfile (multi-segment)', () => {
        test('multiple GPX segments are allowed but warned', () => {
            const rawPoints = [
                {lat: 0, lon: 0.000, ele: 100, segment: 0},
                {lat: 0, lon: 0.001, ele: 110, segment: 0},
                {lat: 0, lon: 0.001, ele: 200, segment: 1},
                {lat: 0, lon: 0.002, ele: 210, segment: 1},
            ];
            const p = buildRouteProfile({rawPoints, gpxSegmentCount: 2});
            expect(p.valid).toBe(true);
            const msg = p.warnings.find(w => w.code === WarningCode.MultiSegment);
            expect(msg).toBeTruthy();
            expect(msg.level).toBe('warning'); // non-blocking
        });
    });

    describe('toCourseShape (FIT-course contract)', () => {
        const profile = buildRouteProfile({rawPoints: climb(), name: 'Alpe'});
        const course = toCourseShape(profile);

        test('returns an object with meta/points/pointsSimplified', () => {
            expect(course).toBeTruthy();
            expect(course.meta).toMatchObject({
                name: 'Alpe', author: 'n/a', category: 'Course', description: '',
            });
            expect(course.meta.distance).toBeCloseTo(profile.meta.distance, 6);
            expect(Array.isArray(course.points)).toBe(true);
            expect(Array.isArray(course.pointsSimplified)).toBe(true);
            expect(course.points.length).toBe(profile.smoothedPoints.length);
            expect(course.pointsSimplified.length).toBe(profile.segments.length);
        });

        test('every point carries the exact course-point fields', () => {
            const keys = ['x', 'y', 'distance', 'slope', 'r', 'position_lat', 'position_long'];
            for(const p of course.points) {
                for(const k of keys) expect(p).toHaveProperty(k);
                expect(Number.isFinite(p.x)).toBe(true);
                expect(Number.isInteger(p.position_lat)).toBe(true); // semicircles
                expect(Number.isInteger(p.position_long)).toBe(true);
            }
            for(const p of course.pointsSimplified) {
                for(const k of keys) expect(p).toHaveProperty(k);
                expect(p.r).toBeGreaterThan(0);
                expect(Number.isFinite(p.slope)).toBe(true);
            }
        });

        test('returns null for an invalid profile', () => {
            expect(toCourseShape(emptyRoute())).toBeNull();
            expect(toCourseShape(buildRouteProfile({rawPoints: []}))).toBeNull();
            expect(toCourseShape(null)).toBeNull();
        });
    });
});
