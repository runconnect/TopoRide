//
// Course (singleton wiring)
//
// Drives virtual progression along a course (FIT course or, since increment 2,
// a GPX route converted to the course shape) based on db.distance, and sends the
// matching slope to the trainer through the existing ui:slope-target-set /
// ControlMode.sim chain.
//
// All progression logic lives in the pure, unit-tested ./course-engine.js.
// This file only wires engine events to the xf bus and owns ONE piece of mutable
// state that the engine must not own: the latest db.distance, captured so the
// engine can record a distance OFFSET at start (progression starts at 0 without
// altering the global db.distance reset).
//
// Safety (increment 2): slope commands are produced ONLY by the engine — i.e.
// only once a course ride has started — and only for the course path. Stopping
// an ERG workout that never started a course produces no simulation command.
//

import { xf } from './functions.js';
import * as engine from './course-engine.js';

function Course() {

    const abortController = new AbortController();
    const signal = {signal: abortController.signal};

    const state = engine.createState();
    let currentDistance = 0;   // latest db.distance, used as the start offset

    xf.sub('db:workout',    (workout) => emit(engine.load(state, workout)), signal);
    xf.sub('db:distance',   (value)   => { currentDistance = value; emit(engine.update(state, value)); }, signal);
    xf.sub('ui:workoutStart', ()      => emit(engine.startRide(state, currentDistance)), signal);
    xf.sub('ui:watchStart',   ()      => emit(engine.startRide(state, currentDistance)), signal);
    xf.sub('watch:stopped',   ()      => emit(engine.stopRide(state)), signal);
    // Trainer connection: on a disconnect during an active ride, record that a
    // neutralization is owed (no command is sent while unreachable); on reconnect,
    // if the ride is still active, request neutral slope exactly once.
    xf.sub('ble:controllable:disconnected', () => emit(engine.onTrainerDisconnect(state)), signal);
    xf.sub('ble:controllable:connected',    () => emit(engine.onTrainerReconnect(state)), signal);

    function emit(events) {
        for(const [type, value] of events) {
            xf.dispatch(type, value);
        }
    }

    return Object.freeze({
        isStarted: () => state.started,
        isDone:    () => state.done,
        isActive:  () => state.active,
    });
}

const course = Course();

export { course };
