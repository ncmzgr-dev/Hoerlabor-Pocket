// Shared UI helpers, audio playback, canvas visualizations, and common widgets.

import { THIRD_OCTAVE_CENTERS, listNotesInRange, midiToNoteName } from './constants.js';
import { drone } from './audio/drone.js';
import { audioEngine } from './audio/engine.js';

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatTimeSec(sec) {
  const s = Math.max(0, Math.round(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function formatDateShort(iso) {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  return d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) +
    ' ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

export function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

let toastTimer = null;
export function showToast(msg, kind = 'info', durationMs = 3200) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.className = `toast show toast-${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
  }, durationMs);
}

let activeAudioEl = null;
let activeAudioUrl = null;
export function playAudioBlob(blob, onEnded = null) {
  stopAudioPlayback();
  if (!blob) return;
  activeAudioUrl = URL.createObjectURL(blob);
  activeAudioEl = new Audio(activeAudioUrl);
  activeAudioEl.onended = () => {
    stopAudioPlayback();
    if (onEnded) onEnded();
  };
  activeAudioEl.play().catch((err) => {
    showToast(`Wiedergabe fehlgeschlagen: ${err.message}`, 'warn');
  });
}

export function stopAudioPlayback() {
  if (activeAudioEl) {
    try { activeAudioEl.pause(); } catch {}
    activeAudioEl = null;
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
}

// Render Mikro-Check card HTML
export function renderMicCheckHtml(micCheck) {
  const status = micCheck?.status || 'untested';
  const badge = status === 'green'
    ? '<span class="badge badge-ok">Rohsignal OK</span>'
    : status === 'yellow'
      ? '<span class="badge badge-warn">Filter aktiv</span>'
      : status === 'error'
        ? '<span class="badge badge-err">Fehler</span>'
        : '<span class="badge">Ungeprüft</span>';

  const s = micCheck?.settings;
  const detail = s
    ? `<div class="muted small">Echo: ${fmtFlag(s.echoCancellation)} · Rauschen: ${fmtFlag(s.noiseSuppression)} · AGC: ${fmtFlag(s.autoGainControl)} · ${s.sampleRate || audioEngine.sampleRate} Hz</div>`
    : '';

  return `
    <div class="card mic-check-card status-${status}">
      <div class="row-between">
        <strong>Mikro-Check</strong>
        ${badge}
      </div>
      <p class="small">${esc(micCheck?.message || 'Noch nicht geprüft.')}</p>
      ${detail}
    </div>
  `;
}

function fmtFlag(v) {
  if (v === false) return 'Aus ✓';
  if (v === true) return 'An ⚠';
  return 'Unbekannt';
}

// Reusable drone selector bar (range buttons + stop + volume + Bluetooth hint)
export function mountDroneBar(container, { lowNote = 'C4', highNote = 'C5', selectedNote = null, onSelect = null } = {}) {
  const notes = listNotesInRange(lowNote, highNote);
  let activeMidi = selectedNote ? null : drone.currentMidi;

  container.innerHTML = `
    <div class="drone-bar card">
      <div class="row-between">
        <strong>Drone</strong>
        <button class="btn btn-sm btn-ghost" data-drone-stop>Stopp</button>
      </div>
      <div class="note-strip" data-note-strip>
        ${notes.map((n) => `
          <button class="note-pill ${drone.isPlaying && drone.currentMidi === n.midi ? 'active' : ''}" data-midi="${n.midi}">
            ${esc(n.name)}
          </button>
        `).join('')}
      </div>
      <div class="row-gap small">
        <label for="drone-vol-${container.id || 'x'}">Lautstärke</label>
        <input id="drone-vol-${container.id || 'x'}" type="range" min="0" max="1" step="0.05" value="${drone.volume}" data-drone-vol style="flex:1">
      </div>
      <div class="muted tiny">Hinweis: Kabelkopfhörer oder Handylautsprecher nutzen – Bluetooth hat 150–250 ms Latenz.</div>
    </div>
  `;

  const updateActive = () => {
    container.querySelectorAll('[data-midi]').forEach((btn) => {
      const m = Number(btn.dataset.midi);
      btn.classList.toggle('active', drone.isPlaying && drone.currentMidi === m);
    });
  };

  container.querySelector('[data-note-strip]')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-midi]');
    if (!btn) return;
    const midi = Number(btn.dataset.midi);
    activeMidi = midi;
    drone.toggle(midi);
    updateActive();
    if (onSelect) onSelect(midi, midiToNoteName(midi));
  });

  container.querySelector('[data-drone-stop]')?.addEventListener('click', () => {
    drone.stop();
    updateActive();
  });

  container.querySelector('[data-drone-vol]')?.addEventListener('input', (e) => {
    drone.setVolume(parseFloat(e.target.value));
  });

  const unsub = drone.onChange(updateActive);
  return {
    destroy: unsub,
    getSelectedMidi: () => activeMidi,
  };
}

// Draw 1/3-octave LTAS curve(s) on canvas with highlighted ring band (2.8-3.4 kHz).
export function drawLtasCanvas(canvas, { goldBands = null, liveBands = null, ringBand = [2800, 3400] } = {}) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Background
  ctx.fillStyle = '#0b1218';
  ctx.fillRect(0, 0, w, h);

  const padL = 32;
  const padR = 10;
  const padT = 12;
  const padB = 22;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const n = THIRD_OCTAVE_CENTERS.length;
  const xForIdx = (i) => padL + (i / (n - 1)) * plotW;

  // Highlight ring band region
  let ringX1 = null;
  let ringX2 = null;
  for (let i = 0; i < n; i++) {
    const fc = THIRD_OCTAVE_CENTERS[i];
    if (fc >= ringBand[0] * 0.88 && ringX1 === null) ringX1 = xForIdx(Math.max(0, i - 0.3));
    if (fc <= ringBand[1] * 1.12) ringX2 = xForIdx(Math.min(n - 1, i + 0.3));
  }
  if (ringX1 !== null && ringX2 !== null && ringX2 > ringX1) {
    ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
    ctx.fillRect(ringX1, padT, ringX2 - ringX1, plotH);
    ctx.fillStyle = '#f59e0b';
    ctx.font = '10px system-ui, sans-serif';
    ctx.fillText('Ring', ringX1 + 4, padT + 11);
  }

  // Grid lines
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1;
  for (let g = 0; g <= 4; g++) {
    const y = padT + (g / 4) * plotH;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
  }

  // Auto-normalize curves to shared dynamic range for readable comparison
  const allVals = [...(goldBands || []), ...(liveBands || [])].filter(Number.isFinite);
  const maxDb = allVals.length ? Math.max(-10, Math.max(...allVals) + 4) : -10;
  const minDb = Math.max(-95, maxDb - 60);
  const yForDb = (db) => {
    const t = Math.max(0, Math.min(1, (db - minDb) / (maxDb - minDb)));
    return padT + (1 - t) * plotH;
  };

  const drawCurve = (bands, color, dashed = false) => {
    if (!bands || bands.length !== n) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    if (dashed) ctx.setLineDash([5, 4]);
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = xForIdx(i);
      const y = yForDb(bands[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
  };

  if (goldBands) drawCurve(goldBands, '#f59e0b', true);
  if (liveBands) drawCurve(liveBands, '#14b8a6', false);

  // X-axis labels
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px system-ui, sans-serif';
  const labelIndices = [0, 4, 7, 10, 12, 14, 15];
  for (const idx of labelIndices) {
    const fc = THIRD_OCTAVE_CENTERS[idx];
    const lbl = fc >= 1000 ? `${(fc / 1000).toFixed(fc % 1000 === 0 ? 0 : 1)}k` : `${fc}`;
    ctx.fillText(lbl, xForIdx(idx) - 8, h - 6);
  }
}
