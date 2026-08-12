/**
 * @jest-environment jsdom
 */

import { readFileSync } from 'fs';
import { parseGpx } from '../../src/route/gpx-parser.js';
import { readGpxToRoute } from '../../src/route/gpx-route.js';
import { WarningCode } from '../../src/route/route-model.js';

const fixture = (file) => readFileSync(`test/route/fixtures/${file}`, 'utf8');

describe('GPX Parser', () => {

    describe('valid files', () => {
        test('flat route parses 8 points with constant elevation', () => {
            const res = parseGpx(fixture('flat.gpx'), 'flat.gpx');
            expect(res.warnings).toEqual([]);
            expect(res.gpxSegmentCount).toBe(1);
            expect(res.rawPoints).toHaveLength(8);
            expect(res.rawPoints.every(p => p.ele === 200)).toBe(true);
            expect(res.rawPoints.every(p => Number.isFinite(p.lat) && Number.isFinite(p.lon))).toBe(true);
            expect(res.rawPoints[0].time).toMatch(/^2024-01-01/);
        });

        test('steady climb exposes increasing elevation', () => {
            const res = parseGpx(fixture('steady-climb.gpx'), 'climb.gpx');
            expect(res.name).toBe('Steady Climb');
            expect(res.rawPoints.map(p => p.ele)).toEqual([200, 202, 204, 206, 208, 210, 212, 214]);
        });

        test('noisy profile parses without rejection', () => {
            const res = parseGpx(fixture('noisy.gpx'), 'noisy.gpx');
            expect(res.rawPoints).toHaveLength(8);
            expect(res.warnings).toEqual([]);
        });

        test('multi-segment: keeps segment index and count', () => {
            const res = parseGpx(fixture('multi-segment.gpx'), 'multi.gpx');
            expect(res.gpxSegmentCount).toBe(2);
            expect(res.rawPoints).toHaveLength(6);
            expect(res.rawPoints[0].segment).toBe(0);
            expect(res.rawPoints[2].segment).toBe(0);
            expect(res.rawPoints[3].segment).toBe(1);
            expect(res.rawPoints[5].segment).toBe(1);
        });
    });

    describe('invalid / incomplete files', () => {
        test('malformed XML yields a parse error and no points', () => {
            const res = parseGpx(fixture('malformed.gpx'), 'bad.gpx');
            expect(res.rawPoints).toEqual([]);
            expect(res.warnings.find(w => w.code === WarningCode.ParseError)).toBeTruthy();
        });

        test('missing elevation is rejected explicitly (no interpolation)', () => {
            const res = parseGpx(fixture('no-elevation.gpx'), 'noelev.gpx');
            // rawPoints are returned for diagnostics, but a blocking error is set.
            expect(res.rawPoints.length).toBeGreaterThan(0);
            const err = res.warnings.find(w => w.code === WarningCode.MissingElevation);
            expect(err).toBeTruthy();
            expect(err.message).toMatch(/no silent interpolation/);
        });

        test('empty document yields no-points', () => {
            const empty = `<?xml version="1.0"?><gpx xmlns="http://www.topografix.com/GPX/1/1"></gpx>`;
            const res = parseGpx(empty, 'empty.gpx');
            expect(res.rawPoints).toEqual([]);
            expect(res.warnings.find(w => w.code === WarningCode.NoPoints)).toBeTruthy();
        });
    });

    describe('safety limit', () => {
        test('too many points is rejected before building raw points', () => {
            // Build a GPX with 5 points but force a low limit of 3.
            const xml = `<?xml version="1.0"?>
<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><trkseg>
  <trkpt lat="0" lon="0"><ele>10</ele></trkpt>
  <trkpt lat="0" lon="1"><ele>10</ele></trkpt>
  <trkpt lat="0" lon="2"><ele>10</ele></trkpt>
  <trkpt lat="0" lon="3"><ele>10</ele></trkpt>
  <trkpt lat="0" lon="4"><ele>10</ele></trkpt>
</trkseg></trk></gpx>`;
            const res = parseGpx(xml, 'big.gpx', {maxPoints: 3});
            expect(res.rawPoints).toEqual([]);
            expect(res.warnings.find(w => w.code === WarningCode.TooManyPoints)).toBeTruthy();
        });
    });
});

describe('GPX -> RouteProfile orchestrator', () => {

    test('valid GPX produces a valid profile end-to-end', () => {
        const profile = readGpxToRoute(fixture('steady-climb.gpx'), 'steady-climb.gpx');
        expect(profile.valid).toBe(true);
        expect(profile.meta.fileName).toBe('steady-climb.gpx');
        expect(profile.meta.pointCount).toBe(8);
        expect(profile.meta.ascent).toBeCloseTo(14, 6); // 200 -> 214
        expect(profile.meta.distance).toBeGreaterThan(0);
        expect(profile.segments.length).toBeGreaterThan(0);
    });

    test('missing-elevation GPX produces an invalid profile with the error', () => {
        const profile = readGpxToRoute(fixture('no-elevation.gpx'), 'no-elevation.gpx');
        expect(profile.valid).toBe(false);
        expect(profile.warnings.find(w => w.code === WarningCode.MissingElevation)).toBeTruthy();
    });

    test('multi-segment GPX is valid but carries a multi-segment warning', () => {
        const profile = readGpxToRoute(fixture('multi-segment.gpx'), 'multi-segment.gpx');
        expect(profile.valid).toBe(true);
        const w = profile.warnings.find(w => w.code === WarningCode.MultiSegment);
        expect(w).toBeTruthy();
        expect(w.level).toBe('warning');
    });
});
