//
// GPX -> RouteProfile pipeline (orchestrator)
//
// Wires the GPX parser to the route model. This is the single entry point used
// by the application to turn an imported .gpx file into a RouteProfile for the
// preview UI. Returns a RouteProfile (valid or not); it never throws on bad
// input — failures surface as error-level warnings on the profile.
//

import { parseGpx } from './gpx-parser.js';
import { buildRouteProfile } from './route-model.js';

/**
 * @param {string} xmlString
 * @param {string} [fileName]
 * @param {{smoothingWindowMeters?: number, segmentationStepMeters?: number, maxPoints?: number}} [opts]
 * @returns {object} RouteProfile
 */
function readGpxToRoute(xmlString, fileName = '', opts = {}) {
    const parsed = parseGpx(xmlString, fileName, {maxPoints: opts.maxPoints});

    return buildRouteProfile({
        rawPoints: parsed.rawPoints,
        name: parsed.name || fileName || 'Route',
        fileName: parsed.fileName || fileName,
        gpxSegmentCount: parsed.gpxSegmentCount,
        warnings: parsed.warnings,
        smoothingWindowMeters: opts.smoothingWindowMeters,
        segmentationStepMeters: opts.segmentationStepMeters,
    });
}

export {
    readGpxToRoute,
};
