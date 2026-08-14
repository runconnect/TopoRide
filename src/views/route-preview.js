//
// Route Preview
//
// <route-preview> renders the in-memory GPX route stored in db.route.
//
// States:
//   - empty  : db.route === null            -> "import a .gpx" prompt
//   - error  : profile.valid === false      -> lists error-level warnings
//   - valid  : profile.valid === true       -> stats + SVG elevation profile
//
// Increment 2 adds the "Ride this route" action. That action (only on explicit
// click, only for a valid single-segment route) sets db.workout to the course
// shape and navigates to the session screen. It sends NO trainer command and
// does NOT start the timer — only the existing Start button does.
//

import { xf } from '../functions.js';
import { isRideable } from '../route/ride.js';
import { deriveRideStatus } from '../route/ride-status.js';

const SVG_W = 320;
const SVG_H = 90;
const SVG_PAD = 6;

class RoutePreview extends HTMLElement {
    constructor() {
        super();
        this.profile = null;
        this.watchStatus = 'stopped';
        this.courseDone = false;
        this.trainerConnected = false;
    }

    connectedCallback() {
        this.abortController = new AbortController();
        const signal = {signal: this.abortController.signal};

        this.innerHTML = `
            <div class="route-preview">
                <div class="route-preview--bar">
                    <label class="file-btn">
                        <span class="route-preview--import-label">Import a GPX route</span>
                        <input class="route-preview--file"
                               type="file"
                               accept=".gpx,application/gpx+xml,text/xml"
                               value="" />
                    </label>
                    <button class="route-preview--clear" type="button">Remove route</button>
                </div>
                <div class="route-preview--status"></div>
                <div class="route-preview--content"></div>
            </div>
        `;

        this.$content = this.querySelector('.route-preview--content');
        this.$status = this.querySelector('.route-preview--status');
        this.$file = this.querySelector('.route-preview--file');
        this.$clear = this.querySelector('.route-preview--clear');

        this.$file.addEventListener('change', this.onFile.bind(this), signal);
        this.$clear.addEventListener('pointerup', this.onClear.bind(this), signal);
        // Delegated click for the "Ride this route" button, which is re-rendered
        // inside $content on every route change.
        this.$content.addEventListener('click', this.onContentClick.bind(this), signal);

        xf.sub('db:route', this.onRoute.bind(this), signal);
        xf.sub('db:watchStatus', this.onWatchStatus.bind(this), signal);
        xf.sub('db:courseDone', this.onCourseDone.bind(this), signal);
        xf.sub('db:trainerConnected', this.onTrainerConnected.bind(this), signal);
        this.render();
    }

    disconnectedCallback() {
        if(this.abortController) this.abortController.abort();
    }

    onFile(e) {
        const file = this.$file.files && this.$file.files[0];
        if(file) xf.dispatch('ui:route:upload', file);
        this.$file.value = '';  // allow re-selecting the same file
    }

    onClear(e) {
        if(this.$clear.disabled) return;
        xf.dispatch('ui:route:clear');
    }

    onContentClick(e) {
        const rideBtn = e.target.closest('.route-preview--ride');
        if(!rideBtn || rideBtn.disabled) return;
        xf.dispatch('ui:route:ride');
    }

    onRoute(profile) {
        this.profile = profile;
        this.render();
    }

    onWatchStatus(status) {
        this.watchStatus = status;
        this.applyClearState();
        this.renderStatus();
    }

    // The "Remove route" action is disabled while a session is active: a route
    // that became the current workout must not have its source data removed
    // silently mid-ride. (Matches the app convention of gating controls during
    // activity.)
    applyClearState() {
        if(!this.$clear) return;
        const active = this.watchStatus === 'started' || this.watchStatus === 'paused';
        this.$clear.disabled = active;
        this.$clear.title = active
            ? 'Removal unavailable during a ride'
            : '';
    }

    onCourseDone(value) {
        this.courseDone = value === true;
        this.renderStatus();
    }

    onTrainerConnected(value) {
        this.trainerConnected = value === true;
        this.renderStatus();
    }

    // Lightweight, localized ride status (Route tab). Derives a single
    // actionable line from db.route + watch status + courseDone + trainer
    // connection. See src/route/ride-status.js for the (tested) rules.
    renderStatus() {
        if(!this.$status) return;
        const {key, message} = deriveRideStatus({
            hasRoute: !!(this.profile && this.profile.valid),
            courseDone: this.courseDone,
            watchStatus: this.watchStatus,
            trainerConnected: this.trainerConnected,
        });
        this.$status.textContent = message;
        this.$status.setAttribute('data-status', key);
        this.$status.style.display = message ? '' : 'none';
    }

    render() {
        const profile = this.profile;
        if(!profile) {
            this.$content.innerHTML = this.renderEmpty();
        } else if(!profile.valid) {
            this.$content.innerHTML = this.renderError(profile);
        } else {
            this.$content.innerHTML = this.renderValid(profile);
        }
        this.applyClearState();
        this.renderStatus();
    }

    renderEmpty() {
        return `
            <div class="route-preview--empty">
                <p>No route imported.</p>
                <p class="route-preview--hint">Import a <code>.gpx</code> file to preview its distance, elevation and grade profile. Nothing is uploaded: the file stays in your browser.</p>
            </div>
        `;
    }

    renderError(profile) {
        const errs = profile.warnings.filter(w => w.level === 'error');
        const others = profile.warnings.filter(w => w.level !== 'error');
        const li = (w) => `<li>${escapeHtml(w.message)}</li>`;
        return `
            <div class="route-preview--error">
                <h3 class="route-preview--title">Could not import route</h3>
                ${profile.meta.fileName ? `<p class="route-preview--filename">${escapeHtml(profile.meta.fileName)}</p>` : ''}
                <ul class="route-preview--warnings error">${errs.map(li).join('')}</ul>
                ${others.length ? `<ul class="route-preview--warnings">${others.map(li).join('')}</ul>` : ''}
            </div>
        `;
    }

    renderValid(profile) {
        const m = profile.meta;
        const p = profile.params;
        const others = profile.warnings; // non-blocking (e.g. multi-segment)
        const canRide = isRideable(profile);
        const multiSegment = m.segmentCount > 1;

        const rideNote = canRide
            ? '<p class="route-preview--mode-note">Control mode for this ride: <strong>Simulation (slope)</strong>. Use the Start button on the ride screen to begin.</p>'
            : (multiSegment
                ? '<p class="route-preview--ride-blocked">Ce parcours contient plusieurs segments GPX. Il peut être prévisualisé, mais le mode simulation n\'est pas encore disponible afin d\'éviter une transition de pente imprévisible entre segments.</p>'
                : '');

        return `
            <div class="route-preview--valid">
                <h3 class="route-preview--title">${escapeHtml(m.name || 'Route')}</h3>
                ${m.fileName ? `<p class="route-preview--filename">${escapeHtml(m.fileName)}</p>` : ''}

                <div class="route-preview--stats">
                    <div><span class="route-preview--k">Distance</span><span class="route-preview--v">${fmtDistance(m.distance)}</span></div>
                    <div><span class="route-preview--k">Ascent</span><span class="route-preview--v">${fmtAlt(m.ascent)}</span></div>
                    <div><span class="route-preview--k">Descent</span><span class="route-preview--v">${fmtAlt(m.descent)}</span></div>
                    <div><span class="route-preview--k">Min alt.</span><span class="route-preview--v">${fmtAlt(m.minAltitude)}</span></div>
                    <div><span class="route-preview--k">Max alt.</span><span class="route-preview--v">${fmtAlt(m.maxAltitude)}</span></div>
                    <div><span class="route-preview--k">Points</span><span class="route-preview--v">${m.pointCount}</span></div>
                    <div><span class="route-preview--k">GPX segments</span><span class="route-preview--v">${m.segmentCount}</span></div>
                </div>

                <div class="route-preview--params">
                    <span>Smoothing: ${fmtAlt(p.smoothingWindowMeters)}</span>
                    <span>Step: ${fmtAlt(p.segmentationStepMeters)}</span>
                </div>

                <div class="route-preview--graph">${elevationSvg(profile)}</div>

                <div class="route-preview--actions">
                    <button class="route-preview--ride" type="button" ${canRide ? '' : 'disabled'}>
                        Ride this route
                    </button>
                    ${rideNote}
                </div>

                ${others.length ? `<ul class="route-preview--warnings">${others.map(w => `<li>${escapeHtml(w.message)}</li>`).join('')}</ul>` : ''}
            </div>
        `;
    }
}

// Centered, scaled polyline of the smoothed elevation series.
function elevationSvg(profile) {
    const pts = profile.smoothedPoints;
    if(!pts || pts.length < 2) return '';

    const distMax = profile.meta.distance || pts[pts.length - 1].distance || 1;
    let minE = Infinity, maxE = -Infinity;
    for(const p of pts) {
        if(!Number.isFinite(p.ele)) continue;
        if(p.ele < minE) minE = p.ele;
        if(p.ele > maxE) maxE = p.ele;
    }
    if(!Number.isFinite(minE) || !Number.isFinite(maxE)) return '';
    const span = (maxE - minE) || 1;

    const x = (d) => (SVG_PAD + (d / distMax) * (SVG_W - 2 * SVG_PAD)).toFixed(1);
    const y = (e) => (SVG_PAD + (1 - (e - minE) / span) * (SVG_H - 2 * SVG_PAD)).toFixed(1);

    const line = pts.map(p => `${x(p.distance)},${y(p.ele)}`).join(' ');
    const area = `${SVG_PAD},${SVG_H - SVG_PAD} ${line} ${SVG_W - SVG_PAD},${SVG_H - SVG_PAD}`;

    return `
        <svg class="route-elevation" viewBox="0 0 ${SVG_W} ${SVG_H}" preserveAspectRatio="none" role="img" aria-label="Elevation profile">
            <polygon points="${area}" fill="rgba(87,192,87,0.18)"/>
            <polyline points="${line}" fill="none" stroke="#57C057" stroke-width="1.5" vector-effect="non-scaling-stroke"/>
        </svg>
    `;
}

function fmtDistance(m) {
    if(!Number.isFinite(m)) return '–';
    return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${m.toFixed(0)} m`;
}
function fmtAlt(m) {
    if(!Number.isFinite(m)) return '–';
    return `${m.toFixed(0)} m`;
}
function escapeHtml(s) {
    return String(s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

customElements.define('route-preview', RoutePreview);

export { RoutePreview };
