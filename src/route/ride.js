//
// Route → Course ride bridge
//
// Connects an imported RouteProfile (db.route) to the existing FIT-course
// workflow used by src/course.js and the session UI.
//
// Safety scope (increment 2):
//   - A route is rideable only if it is VALID and has EXACTLY ONE GPX segment.
//     Multi-segment routes are blocked (decision A): the existing engine cannot
//     represent a discontinuity, and we refuse to silently concatenate segments
//     or inject fictitious distance.
//   - Riding a route sets db.workout only on explicit user action, navigates to
//     the session screen, and sends NO trainer command and does NOT start the
//     timer. Only the existing Start button starts the ride.
//

import { toCourseShape } from './route-model.js';

/**
 * @param {object|null|undefined} profile RouteProfile
 * @returns {boolean}
 */
function isRideable(profile) {
    return !!(
        profile &&
        profile.valid &&
        profile.meta &&
        profile.meta.segmentCount === 1 &&
        Array.isArray(profile.segments) &&
        profile.segments.length > 0
    );
}

/**
 * Convert a rideable RouteProfile to the FIT-course shape consumed by the
 * existing course engine. Returns null for non-rideable profiles (invalid or
 * multi-segment).
 * @param {object|null|undefined} profile RouteProfile
 * @returns {object|null}
 */
function routeToCourse(profile) {
    if(!isRideable(profile)) return null;
    return toCourseShape(profile);
}

/**
 * Build the `ui:route:ride` handler bound to the given xf. Sets db.workout to
 * the course shape and navigates to the session screen. Reads db.route and
 * leaves it intact (used for display/status). Pure with respect to the store:
 * the caller (db.js) registers it with xf.reg, which passes the proxied store.
 *
 * @param {object} xf
 * @returns {(value: any, db: object) => void}
 */
function createRideHandler(xf) {
    return function rideHandler(_value, db) {
        const course = routeToCourse(db.route);
        if(!course) return;
        db.workout = course;
        xf.dispatch('ui:page-set', 'home');
    };
}

export {
    isRideable,
    routeToCourse,
    createRideHandler,
};
