//
// Route Geometry
//
// Geodesic helpers for GPX route processing. Pure functions, no DOM dependency,
// so they are trivially unit-testable in a plain Node/Jest environment.
//
// Design choices (see doc/route-feature.md):
//   - Distance: Haversine on a spherical Earth model (mean radius 6,371,000 m).
//     The ~0.3% ellipsoid error is well below typical GPS/barometric noise and
//     is acceptable for slope simulation. Vincenty would add cost for no practical
//     gain here.
//   - Segment awareness: a GPX file may contain several <trkseg> elements. A break
//     between two segments is NEVER bridged: no distance, slope, or interpolation
//     is computed between the last point of a segment and the first point of the
//     next. Callers pass a `segment` index per point; this module honors it.
//

import { equals } from '../functions.js';

const EARTH_RADIUS_M = 6371000;                  // mean spherical Earth radius
const SEMICIRCLES_PER_DEG = Math.pow(2, 31) / 180; // Garmin FIT sint32 semicircle unit

function toRad(deg) {
    return deg * Math.PI / 180;
}

/**
 * Haversine great-circle distance between two {lat, lon} points (degrees).
 * @param {{lat: number, lon: number}} a
 * @param {{lat: number, lon: number}} b
 * @returns {number} distance in meters (>= 0)
 */
function haversine(a, b) {
    if(equals(a.lat, b.lat) && equals(a.lon, b.lon)) return 0;

    const dLat = toRad(b.lat - a.lat);
    const dLon = toRad(b.lon - a.lon);
    const lat1 = toRad(a.lat);
    const lat2 = toRad(b.lat);

    const sinDLat = Math.sin(dLat / 2);
    const sinDLon = Math.sin(dLon / 2);
    const h = sinDLat * sinDLat +
              Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
    const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));

    return EARTH_RADIUS_M * c;
}

/**
 * Initial bearing (azimuth) from a to b.
 * @returns {number} degrees in [0, 360)
 */
function azimuth(a, b) {
    const lat1 = toRad(a.lat);
    const lat2 = toRad(b.lat);
    const dLon = toRad(b.lon - a.lon);

    const y = Math.sin(dLon) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) -
              Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);

    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

/**
 * Cumulative distance along a route, segment-aware.
 *
 * points: [{lat, lon, segment}] where `segment` is the 0-based <trkseg> index.
 * Returns a Float array of cumulative distances in meters, aligned with `points`.
 *
 * The first point of the route is 0 m. The first point of each subsequent
 * segment keeps the same cumulative distance as the last point of the previous
 * segment: the inter-segment gap contributes 0 m by design (it is not a real
 * rideable distance).
 *
 * @param {Array<{lat: number, lon: number, segment: number}>} points
 * @returns {number[]}
 */
function cumulativeDistance(points) {
    const out = new Array(points.length);
    let acc = 0;

    for(let i = 0; i < points.length; i++) {
        if(i === 0) {
            out[i] = 0;
        } else if(points[i].segment !== points[i - 1].segment) {
            // Segment break: never bridge the gap. Cumulative is unchanged.
            out[i] = acc;
        } else {
            acc += haversine(points[i - 1], points[i]);
            out[i] = acc;
        }
    }

    return out;
}

/**
 * Convert WGS84 degrees to Garmin FIT semicircles (sint32).
 * Reimplemented locally because utils.js does not export its version; keeping
 * the route module dependency-free makes it trivially testable.
 * @param {number} degrees
 * @returns {number} semicircles (integer)
 */
function degreesToSemicircles(degrees) {
    return Math.round(degrees * SEMICIRCLES_PER_DEG);
}

export {
    EARTH_RADIUS_M,
    SEMICIRCLES_PER_DEG,
    haversine,
    azimuth,
    cumulativeDistance,
    degreesToSemicircles,
};
