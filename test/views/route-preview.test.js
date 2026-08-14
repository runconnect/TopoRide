/**
 * @jest-environment jsdom
 *
 * DOM tests for <route-preview> (increment 2): the "Ride this route" action and
 * the "Remove route" gating during an active session.
 */

import { xf } from '../../src/functions.js';
import '../../src/views/route-preview.js';
import { readGpxToRoute } from '../../src/route/gpx-route.js';

const monoGpx = `<?xml version="1.0"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><trkseg>
    <trkpt lat="45.0000" lon="5.0000"><ele>100</ele></trkpt>
    <trkpt lat="45.0010" lon="5.0000"><ele>110</ele></trkpt>
    <trkpt lat="45.0020" lon="5.0000"><ele>120</ele></trkpt>
    <trkpt lat="45.0030" lon="5.0000"><ele>130</ele></trkpt>
  </trkseg></trk>
</gpx>`;

const multiGpx = `<?xml version="1.0"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>
    <trkseg>
      <trkpt lat="45.0000" lon="5.0000"><ele>100</ele></trkpt>
      <trkpt lat="45.0010" lon="5.0000"><ele>110</ele></trkpt>
    </trkseg>
    <trkseg>
      <trkpt lat="46.0000" lon="6.0000"><ele>200</ele></trkpt>
      <trkpt lat="46.0010" lon="6.0000"><ele>210</ele></trkpt>
    </trkseg>
  </trk>
</gpx>`;

const monoProfile  = readGpxToRoute(monoGpx, 'mono.gpx');
const multiProfile = readGpxToRoute(multiGpx, 'multi.gpx');

let ac;

beforeEach(() => {
    ac = new AbortController();
});
afterEach(() => {
    ac.abort();
    document.body.innerHTML = '';
});

async function mount() {
    document.body.innerHTML = '<route-preview></route-preview>';
    // custom-element upgrade/connectedCallback may be queued
    await new Promise(r => setTimeout(r, 0));
    return document.querySelector('route-preview');
}
function setRoute(profile) {
    xf.dispatch('db:route', {route: profile});
}
function setWatchStatus(status) {
    xf.dispatch('db:watchStatus', {watchStatus: status});
}
function observe(event) {
    const seen = [];
    xf.sub(event, v => seen.push(v), {signal: ac.signal});
    return seen;
}

describe('<route-preview> — Ride action', () => {

    test('ride button is enabled for a valid single-segment route and dispatches ui:route:ride on click', async () => {
        const el = await mount();
        setRoute(monoProfile);

        const ride = el.querySelector('.route-preview--ride');
        expect(ride).not.toBeNull();
        expect(ride.disabled).toBe(false);

        const rides = observe('ui:route:ride');
        ride.click();
        expect(rides).toHaveLength(1);
    });

    test('ride button is disabled for a multi-segment route and does not dispatch', async () => {
        const el = await mount();
        setRoute(multiProfile);

        const ride = el.querySelector('.route-preview--ride');
        expect(ride.disabled).toBe(true);

        const rides = observe('ui:route:ride');
        ride.click();
        expect(rides).toHaveLength(0);
    });

    test('a multi-segment route shows the explicit blocking message', async () => {
        const el = await mount();
        setRoute(multiProfile);
        const blocked = el.querySelector('.route-preview--ride-blocked');
        expect(blocked).not.toBeNull();
        expect(blocked.textContent).toMatch(/plusieurs segments GPX/);
        expect(blocked.textContent).toMatch(/simulation/);
    });

    test('no ride button is shown when there is no route (empty state)', async () => {
        const el = await mount();
        expect(el.querySelector('.route-preview--ride')).toBeNull();
    });

    test('a valid single-segment route shows the Simulation control-mode note', async () => {
        const el = await mount();
        setRoute(monoProfile);
        const note = el.querySelector('.route-preview--mode-note');
        expect(note).not.toBeNull();
        expect(note.textContent).toMatch(/Simulation/i);
    });
});

describe('<route-preview> — Remove gating during a session', () => {

    test('Remove route is enabled when stopped, disabled while riding/paused', async () => {
        const el = await mount();
        setRoute(monoProfile);
        const clear = el.querySelector('.route-preview--clear');

        expect(clear.disabled).toBe(false);      // stopped
        setWatchStatus('started');
        expect(clear.disabled).toBe(true);       // riding
        setWatchStatus('paused');
        expect(clear.disabled).toBe(true);       // paused
        setWatchStatus('stopped');
        expect(clear.disabled).toBe(false);      // back to stopped
    });

    test('a disabled Remove button does not clear the route', async () => {
        const el = await mount();
        setRoute(monoProfile);
        const clear = el.querySelector('.route-preview--clear');
        setWatchStatus('started');
        expect(clear.disabled).toBe(true);

        const clears = observe('ui:route:clear');
        clear.click();
        expect(clears).toHaveLength(0);
    });
});

describe('<route-preview> — ride status line', () => {

    test('shows the finished status when the course is done', async () => {
        const el = await mount();
        setRoute(monoProfile);
        xf.dispatch('db:courseDone', {courseDone: true});

        const status = el.querySelector('.route-preview--status');
        expect(status.getAttribute('data-status')).toBe('finished');
        expect(status.textContent).toMatch(/finished/i);
        expect(status.textContent).toMatch(/neutral/i);
    });

    test('shows trainer-disconnected during an active ride without a trainer', async () => {
        const el = await mount();
        setRoute(monoProfile);
        setWatchStatus('started');
        xf.dispatch('db:trainerConnected', {trainerConnected: false});

        const status = el.querySelector('.route-preview--status');
        expect(status.getAttribute('data-status')).toBe('trainer-disconnected');
        expect(status.textContent).toMatch(/disconnect|unreachable/i);
    });

    test('shows riding when active with a trainer connected', async () => {
        const el = await mount();
        setRoute(monoProfile);
        setWatchStatus('started');
        xf.dispatch('db:trainerConnected', {trainerConnected: true});

        const status = el.querySelector('.route-preview--status');
        expect(status.getAttribute('data-status')).toBe('riding');
    });
});
