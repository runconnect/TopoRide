//
// GPX Parser
//
// Reads a GPX 1.x document (XML text) and extracts raw track points, preserving
// <trkseg> structure via a `segment` index on each point. No distance, slope, or
// smoothing is computed here — that is the route-model's job.
//
// Altitude policy (increment 1): every <trkpt> MUST carry a numeric <ele>. If any
// point is missing or has a non-numeric elevation, the WHOLE file is rejected
// with a MissingElevation error — we never silently interpolate or forward-fill.
// A GPX with no usable elevation at all is the same error.
//

import { MAX_POINTS, WarningCode, ERROR } from './route-model.js';

/**
 * Parse a GPX XML string into raw points.
 *
 * @param {string} xmlString
 * @param {string} [fileName]
 * @param {{maxPoints?: number}} [opts]  maxPoints overrides MAX_POINTS (for tests)
 * @returns {{rawPoints: Array, gpxSegmentCount: number, warnings: Array, name: string, fileName: string}}
 */
function parseGpx(xmlString, fileName = '', opts = {}) {
    const maxPoints = opts.maxPoints ?? MAX_POINTS;
    const warnings = [];

    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlString, 'text/xml');

    const parserError = doc.getElementsByTagName('parsererror')[0];
    if(parserError) {
        warnings.push(mkError(WarningCode.ParseError,
            'Invalid GPX/XML: the file could not be parsed.'));
        return {rawPoints: [], gpxSegmentCount: 0, warnings, name: '', fileName};
    }

    const trksegs = Array.from(doc.getElementsByTagName('trkseg'));
    const allTrkpts = Array.from(doc.getElementsByTagName('trkpt'));
    const gpxSegmentCount = trksegs.length > 0
        ? trksegs.length
        : (allTrkpts.length > 0 ? 1 : 0);
    const name = nameOf(doc, fileName);

    if(allTrkpts.length > maxPoints) {
        warnings.push(mkError(WarningCode.TooManyPoints,
            `Too many points (${allTrkpts.length}); the limit is ${maxPoints}.`));
        return {rawPoints: [], gpxSegmentCount, warnings, name, fileName};
    }

    if(allTrkpts.length === 0) {
        warnings.push(mkError(WarningCode.NoPoints,
            'No track points (<trkpt>) found.'));
        return {rawPoints: [], gpxSegmentCount: 0, warnings, name, fileName};
    }

    const rawPoints = [];
    let missingElevation = 0;
    let badCoord = 0;

    trksegs.forEach((segEl, segIdx) => {
        const trkpts = Array.from(segEl.getElementsByTagName('trkpt'));
        for(const ptEl of trkpts) {
            const lat = parseFloat(ptEl.getAttribute('lat'));
            const lon = parseFloat(ptEl.getAttribute('lon'));
            const eleText = textOf(ptEl, 'ele');
            const ele = eleText === null ? NaN : parseFloat(eleText);
            const time = textOf(ptEl, 'time') ?? undefined;

            if(!Number.isFinite(lat) || !Number.isFinite(lon)) badCoord += 1;
            if(!Number.isFinite(ele)) missingElevation += 1;

            rawPoints.push({lat, lon, ele, segment: segIdx, time});
        }
    });

    if(badCoord > 0) {
        warnings.push(mkError(WarningCode.ParseError,
            `${badCoord} point(s) with invalid lat/lon coordinates.`));
        return {rawPoints, gpxSegmentCount, warnings, name, fileName};
    }

    if(missingElevation > 0) {
        warnings.push(mkError(WarningCode.MissingElevation,
            `${missingElevation} point(s) with missing or invalid elevation; ` +
            `the GPX is rejected (no silent interpolation in this increment).`));
        return {rawPoints, gpxSegmentCount, warnings, name, fileName};
    }

    return {rawPoints, gpxSegmentCount, warnings, name, fileName};
}

function mkError(code, message) {
    return {level: ERROR, code, message};
}

function textOf(parent, tag) {
    const el = parent.getElementsByTagName(tag)[0];
    const t = el && el.textContent;
    return (t !== undefined && t !== null && String(t).trim() !== '')
        ? String(t).trim()
        : null;
}

function nameOf(doc, fileName) {
    const n = textOf(doc, 'name');
    if(n) return n;
    return fileName.replace(/\.gpx$/i, '').replace(/[_-]+/g, ' ').trim();
}

export {
    parseGpx,
};
