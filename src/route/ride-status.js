//
// Ride status (pure)
//
// Derives a single, actionable ride status from observable signals, for a
// lightweight, localized status line (Route tab / session screen). Kept pure so
// it is fully unit-testable.
//
// Increment-2 scope (only what is testable without trainer hardware):
//   - idle / ready / riding / finished / trainer-disconnected
// Deferred to a later lot (cannot be established or tested here):
//   - "simulation incompatible"  (needs the FTMS supported-ranges capability read)
//   - "simulation command refused" (needs fitness-machine-status / resultCode,
//     currently unused and not wired — see doc/route-feature.md)
//

const RideStatus = Object.freeze({
    Idle: 'idle',
    Ready: 'ready',
    Riding: 'riding',
    Finished: 'finished',
    TrainerDisconnected: 'trainer-disconnected',
});

const MESSAGES = Object.freeze({
    idle: '',
    ready: 'Route ready.',
    riding: 'Route in progress — Simulation (slope) mode.',
    finished: 'Route finished — slope returned to neutral.',
    'trainer-disconnected': 'Trainer disconnected: the grade cannot be changed while the trainer is unreachable.',
});

/**
 * @param {object} s
 * @param {boolean} s.hasRoute
 * @param {boolean} s.courseDone
 * @param {('stopped'|'started'|'paused')} s.watchStatus
 * @param {boolean} s.trainerConnected
 * @returns {{key: string, message: string}}
 */
function deriveRideStatus({hasRoute, courseDone, watchStatus, trainerConnected}) {
    if(courseDone) {
        return {key: RideStatus.Finished, message: MESSAGES[RideStatus.Finished]};
    }
    if(!hasRoute) {
        return {key: RideStatus.Idle, message: MESSAGES[RideStatus.Idle]};
    }
    const active = watchStatus === 'started' || watchStatus === 'paused';
    if(active && trainerConnected === false) {
        return {key: RideStatus.TrainerDisconnected, message: MESSAGES[RideStatus.TrainerDisconnected]};
    }
    if(active) {
        return {key: RideStatus.Riding, message: MESSAGES[RideStatus.Riding]};
    }
    return {key: RideStatus.Ready, message: MESSAGES[RideStatus.Ready]};
}

export {
    RideStatus,
    MESSAGES,
    deriveRideStatus,
};
