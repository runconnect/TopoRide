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
// Scope (increment 1): the route lives only in db.route. Importing or removing
// a route never touches db.workout, the workout library, course.js, or the
// trainer.
//

import { xf } from '../functions.js';

const SVG_W = 320;
const SVG_H = 90;
const SVG_PAD = 6;

class RoutePreview extends HTMLElement {
    constructor() {
        super();
        this.profile = null;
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
                <div class="route-preview--content"></div>
            </div>
        `;

        this.$content = this.querySelector('.route-preview--content');
        this.$file = this.querySelector('.route-preview--file');
        this.$clear = this.querySelector('.route-preview--clear');

        this.$file.addEventListener('change', this.onFile.bind(this), signal);
        this.$clear.addEventListener('pointerup', this.onClear.bind(this), signal);

        xf.sub('db:route', this.onRoute.bind(this), signal);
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
        xf.dispatch('ui:route:clear');
    }

    onRoute(profile) {
        this.profile = profile;
        this.render();
    }

    render() {
        const profile = this.profile;
        if(!profile) {
            this.$content.innerHTML = this.renderEmpty();
            return;
        }
        if(!profile.valid) {
            this.$content.innerHTML = this.renderError(profile);
            return;
        }
        this.$content.innerHTML = this.renderValid(profile);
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
