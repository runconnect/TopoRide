//
// Route Segmentation
//
// Re-samples a (typically smoothed) series into regular distance-based segments.
// The target step is expressed in meters (default 20 m, configurable).
//
// Segment-aware: each GPX <trkseg> is re-sampled independently. We never place a
// segment boundary on, nor interpolate across, a segment break. Boundaries are
// generated per GPX segment at dStart, dStart+step, dStart+2*step, ... and the
// final boundary is always the segment's own end distance (so the last segment
// of a GPX segment may be shorter than `step` rather than being dropped).
//
// Altitude is linearly interpolated at each boundary from the smoothed series.
// Lat/lon, when present on the input points, are interpolated too, so each
// output segment carries the geographic position of its start.
//

const EPS = 1e-9; // float guard for distance comparisons

/**
 * @typedef {Object} RouteSeg
 * @property {number} distance  cumulative start distance of the segment (m)
 * @property {number} length    segment length (m), <= step except possibly the last per GPX seg
 * @property {number} eleStart  smoothed altitude at start (m)
 * @property {number} eleEnd    smoothed altitude at end (m)
 * @property {number} slope     grade over the segment (%)
 * @property {number} segment   source GPX <trkseg> index
 * @property {(number|undefined)} lat  interpolated latitude at start (degrees), if provided
 * @property {(number|undefined)} lon  interpolated longitude at start (degrees), if provided
 */

/**
 * Re-sample a route into fixed-distance segments.
 *
 * @param {Array<{distance: number, ele: number, segment: number, lat?: number, lon?: number}>} points
 * @param {{stepMeters?: number}} [opts]
 * @returns {RouteSeg[]}
 */
function segmentByDistance(points, opts = {}) {
    const step = opts.stepMeters ?? 20;
    const out = [];

    let segStart = 0;
    for(let i = 0; i <= points.length; i++) {
        const isBreak = (i === points.length) ||
                        (i > 0 && points[i].segment !== points[i - 1].segment);
        if(!isBreak) continue;

        segmentRange(points, segStart, i, step, out);
        segStart = i;
    }

    return out;
}

function segmentRange(pts, from, to, step, out) {
    if(to - from < 2) return;             // need >= 2 points to span any distance
    const first = pts[from];
    const last = pts[to - 1];
    const dStart = first.distance;
    const dEnd = last.distance;
    if(dEnd - dStart <= EPS) return;      // no rideable distance in this GPX segment

    const boundaries = [];
    for(let b = dStart; b < dEnd - EPS; b += step) boundaries.push(b);
    if(boundaries.length === 0 || boundaries[boundaries.length - 1] < dEnd - EPS) {
        boundaries.push(dEnd);
    }

    // Walking cursor: pts distances are non-decreasing within a segment, and
    // boundaries are sorted, so interpolation is O(boundaries + points).
    let cursor = from;

    for(let i = 0; i < boundaries.length - 1; i++) {
        const b0 = boundaries[i];
        const b1 = boundaries[i + 1];

        const s0 = interpolate(pts, cursor, b0);
        // advance cursor past b0's right edge for the next iteration
        while(cursor < to - 2 && pts[cursor + 1].distance <= b0 + EPS) cursor++;

        const s1 = interpolate(pts, cursor, b1);

        const length = b1 - b0;
        const slope = length <= EPS ? 0 : 100 * (s1.ele - s0.ele) / length;

        out.push({
            distance: b0,
            length,
            eleStart: s0.ele,
            eleEnd: s1.ele,
            slope,
            segment: first.segment,
            lat: s0.lat,
            lon: s0.lon,
        });
    }
}

function interpolate(pts, from, target) {
    // Advance so that pts[cursor] <= target <= pts[cursor+1] (within the segment).
    let cursor = from;
    const last = pts.length - 1;
    while(cursor < last - 1 && pts[cursor + 1].distance < target) cursor++;

    const p0 = pts[cursor];
    const p1 = pts[cursor + 1] ?? pts[cursor];
    const span = p1.distance - p0.distance;
    const t = span <= EPS ? 0 : (target - p0.distance) / span;

    return {
        ele: p0.ele + (p1.ele - p0.ele) * t,
        lat: hasNum(p0.lat) && hasNum(p1.lat) ? p0.lat + (p1.lat - p0.lat) * t : undefined,
        lon: hasNum(p0.lon) && hasNum(p1.lon) ? p0.lon + (p1.lon - p0.lon) * t : undefined,
    };
}

function hasNum(x) {
    return typeof x === 'number' && Number.isFinite(x);
}

export {
    segmentByDistance,
};
