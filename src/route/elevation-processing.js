//
// Elevation Processing
//
// Smoothing, slope, and cumulative gain/loss for a route's altitude series.
//
// All operations are segment-aware: they never span a <trkseg> break. A break
// is identified by a change in the `segment` index carried by each point. This
// matters because two points across a segment break may share the same
// cumulative distance (the gap contributes 0 m) but represent unrelated
// locations — interpolating or differencing across them would be wrong.
//
// Smoothing strategy: a centered moving average whose window is expressed in
// METERS (not in number of samples), so it behaves consistently on irregularly
// sampled GPX data. `windowMeters` is the full window width; each point is
// averaged with its same-segment neighbors within +/- windowMeters/2.
//

import { equals } from '../functions.js';

/**
 * Smooth an elevation series with a distance-based centered moving average.
 *
 * @param {Array<{distance: number, ele: number, segment: number}>} points
 * @param {{windowMeters?: number}} [opts]
 * @returns {Array<{distance: number, ele: number, segment: number}>} new array,
 *   same length/order, with `ele` replaced by the smoothed value. Never mutates
 *   the input. If windowMeters <= 0, elevation is returned unchanged.
 */
function smoothElevation(points, opts = {}) {
    const windowMeters = opts.windowMeters ?? 50;
    const halfWindow = windowMeters / 2;

    const out = new Array(points.length);

    let segStart = 0;
    for(let i = 0; i <= points.length; i++) {
        const isBreak = (i === points.length) ||
                        (i > 0 && points[i].segment !== points[i - 1].segment);
        if(!isBreak) continue;

        // points[segStart..i-1] form one contiguous segment.
        smoothRange(points, segStart, i, halfWindow, out);
        segStart = i;
    }

    return out;
}

// In-place (into `out`) centered moving average over [from, to). Distances are
// assumed non-decreasing within a segment (true for cumulative distance).
function smoothRange(points, from, to, halfWindow, out) {
    let left = from;
    let right = from;
    let sum = 0;
    let count = 0;

    for(let i = from; i < to; i++) {
        const d = points[i].distance;

        // Expand the right edge to include every same-segment neighbor within
        // +halfWindow. `right` only moves forward across i iterations.
        while(right < to && points[right].distance <= d + halfWindow) {
            sum += points[right].ele;
            count += 1;
            right += 1;
        }
        // Drop neighbors that fell off the left edge.
        while(left < right && points[left].distance < d - halfWindow) {
            sum -= points[left].ele;
            count -= 1;
            left += 1;
        }

        out[i] = {
            distance: points[i].distance,
            ele: count > 0 ? sum / count : points[i].ele,
            segment: points[i].segment,
        };
    }
}

/**
 * Slope (grade) between two points, in percent.
 *   slope = 100 * rise / run,  where run = horizontal distance.
 * Here `distance` is the along-ground cumulative distance; for the small angles
 * involved the difference between ground distance and horizontal distance is
 * negligible, so run ~= (b.distance - a.distance). Returns 0 when run == 0.
 *
 * @param {{distance: number, ele: number}} a
 * @param {{distance: number, ele: number}} b
 * @returns {number} percent grade
 */
function computeSlope(a, b) {
    const run = b.distance - a.distance;
    if(equals(run, 0)) return 0;
    const rise = b.ele - a.ele;
    return 100 * (rise / run);
}

/**
 * Cumulative elevation stats over a (typically smoothed) series, segment-aware.
 *
 * @param {Array<{distance: number, ele: number, segment: number}>} points
 * @returns {{ascent: number, descent: number, min: number, max: number}}
 *   ascent/descent in meters; min/max altitude in meters. Empty input yields
 *   zeros (and Infinity-safe defaults).
 */
function elevationStats(points) {
    if(points.length === 0) {
        return {ascent: 0, descent: 0, min: Infinity, max: -Infinity};
    }

    let ascent = 0;
    let descent = 0;
    let min = points[0].ele;
    let max = points[0].ele;

    for(let i = 1; i < points.length; i++) {
        const prev = points[i - 1];
        const cur = points[i];

        if(cur.ele < min) min = cur.ele;
        if(cur.ele > max) max = cur.ele;

        // Never difference altitude across a segment break.
        if(cur.segment !== prev.segment) continue;

        const delta = cur.ele - prev.ele;
        if(delta > 0) ascent += delta;
        else descent += -delta;
    }

    return {ascent, descent, min, max};
}

export {
    smoothElevation,
    computeSlope,
    elevationStats,
};
