// M-E: Falsett- & Flip-Trainer (sirens, 5-tone scales, flip D4-G4, 5 s pitch line,
// per-run summary, 1-tap self-listen recording + mark as gold).

import {
  PITCH_TOLERANCE_CENTS,
  midiToNoteName,
  noteNameToMidi,
} from '../../core/constants.js';
import { appState } from '../../core/state.js';
import { audioEngine } from '../../core/audio/engine.js';
import { drone } from '../../core/audio/drone.js';
import { putBlob, putRecord } from '../../core/storage.js';
import { esc, playAudioBlob, showToast } from '../../core/ui.js';

export const falsettModule = {
  id: 'falsett',
  code: 'M-E',
  title: 'Falsett & Flip',
  shortTitle: 'Falsett',
  icon: '🌊',
  group: 'measure',

  async mount(container) {
    let mode = 'siren'; // 'siren' | 'five' | 'flip'
    let running = false;
    let pitchHistory = []; // { tMs, midi, confidence }
    let runFrames = [];
    let lastRunClip = null;
    let lastSummary = null;
    let rafId = null;

    const getTargets = () => {
      const p = appState.person;
      const fLo = noteNameToMidi(p.falsettoLow || 'G4');
      const fHi = noteNameToMidi(p.falsettoHigh || 'D5');
      const flipLo = noteNameToMidi(p.flipLow || 'D4');
      const flipHi = noteNameToMidi(p.flipHigh || 'G4');

      if (mode === 'siren') {
        return {
          title: `Falsett-Sirene (${midiToNoteName(fLo)}–${midiToNoteName(fHi)})`,
          hint: 'Weich im verstärkten Falsett hoch und runter gleiten – ohne Druck.',
          minMidi: fLo - 2,
          maxMidi: fHi + 2,
          targetMidis: [fLo, fHi],
          segments: [
            { fromMidi: fLo, toMidi: fHi, durSec: 2.8, glide: true },
            { fromMidi: fHi, toMidi: fLo, durSec: 2.8, glide: true },
          ],
        };
      }
      if (mode === 'five') {
        const base = fLo - 2;
        const notes = [0, 2, 4, 5, 7, 5, 4, 2, 0].map((o) => base + o);
        return {
          title: `5-Ton-Lauf (${midiToNoteName(base)}–${midiToNoteName(base + 7)})`,
          hint: 'Fünf Töne locker auf „u“ oder „gug“ hinauf und zurück.',
          minMidi: base - 2,
          maxMidi: base + 9,
          targetMidis: [base, base + 4, base + 7],
          segments: notes.map((m) => ({ fromMidi: m, toMidi: m, durSec: 0.55, glide: false })),
        };
      }
      return {
        title: `Flip-Übung (${midiToNoteName(flipLo)} ↔ ${midiToNoteName(flipHi)})`,
        hint: 'Bruststimme auf tiefem Ton, weicher Übergang ins Falsett auf hohem Ton und zurück.',
        minMidi: flipLo - 2,
        maxMidi: flipHi + 3,
        targetMidis: [flipLo, flipHi],
        segments: [
          { fromMidi: flipLo, toMidi: flipLo, durSec: 1.2, glide: false },
          { fromMidi: flipHi, toMidi: flipHi, durSec: 1.4, glide: false },
          { fromMidi: flipLo, toMidi: flipLo, durSec: 1.2, glide: false },
          { fromMidi: flipHi, toMidi: flipHi, durSec: 1.4, glide: false },
        ],
      };
    };

    const computeRunSummary = (frames, targets) => {
      const voiced = frames.filter((f) => f.midi != null && f.confidence >= 0.6);
      if (voiced.length === 0) {
        return {
          hitRatePct: 0,
          highestStableNote: '–',
          highestStableMidi: null,
          maxJumpSemitones: 0,
          smoothnessLabel: 'Zu wenig Signal',
        };
      }

      // Hit rate within ±30 cent of nearest target (or nearest semitone for siren)
      let hits = 0;
      for (const f of voiced) {
        if (mode === 'siren') {
          const inSpan = f.midi >= targets.targetMidis[0] - 0.3 && f.midi <= targets.targetMidis[1] + 0.3;
          if (inSpan) hits++;
        } else {
          const minDistCents = Math.min(...targets.targetMidis.map((tm) => Math.abs((f.midi - tm) * 100)));
          if (minDistCents <= PITCH_TOLERANCE_CENTS || Math.abs((f.midi - Math.round(f.midi)) * 100) <= PITCH_TOLERANCE_CENTS) {
            hits++;
          }
        }
      }
      const hitRatePct = Math.round((hits / voiced.length) * 100);

      // Highest stable note (≥ 300 ms within ±0.5 semitone)
      let highestStableMidi = null;
      for (let i = 0; i < voiced.length; i++) {
        const startT = voiced[i].tMs;
        const baseMidi = Math.round(voiced[i].midi);
        let stableMs = 0;
        for (let j = i + 1; j < voiced.length; j++) {
          if (Math.abs(voiced[j].midi - baseMidi) <= 0.5 && voiced[j].tMs - voiced[j - 1].tMs < 150) {
            stableMs = voiced[j].tMs - startT;
          } else {
            break;
          }
        }
        if (stableMs >= 300) {
          if (highestStableMidi === null || baseMidi > highestStableMidi) {
            highestStableMidi = baseMidi;
          }
        }
      }

      // Flip smoothness: largest adjacent jump (when consecutive voiced frames < 120 ms apart)
      let maxJump = 0;
      for (let i = 1; i < voiced.length; i++) {
        if (voiced[i].tMs - voiced[i - 1].tMs < 120) {
          const jump = Math.abs(voiced[i].midi - voiced[i - 1].midi);
          if (jump > maxJump) maxJump = jump;
        }
      }
      const maxJumpSemitones = Math.round(maxJump * 10) / 10;
      const smoothnessLabel = maxJumpSemitones <= 1.5
        ? 'Sehr weich'
        : maxJumpSemitones <= 3.5
          ? 'Kontrolliert'
          : 'Deutlicher Sprung';

      return {
        hitRatePct,
        highestStableNote: highestStableMidi != null ? midiToNoteName(highestStableMidi) : '–',
        highestStableMidi,
        maxJumpSemitones,
        smoothnessLabel,
      };
    };

    const drawPitchCanvas = () => {
      const canvas = container.querySelector('#falsett-canvas');
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      const w = canvas.width;
      const h = canvas.height;
      const targets = getTargets();

      ctx.fillStyle = '#0b1218';
      ctx.fillRect(0, 0, w, h);

      const padL = 36;
      const padR = 8;
      const padT = 12;
      const padB = 12;
      const pw = w - padL - padR;
      const ph = h - padT - padB;
      const yForMidi = (m) => {
        const t = (m - targets.minMidi) / Math.max(1, targets.maxMidi - targets.minMidi);
        return padT + (1 - Math.max(0, Math.min(1, t))) * ph;
      };

      // Target reference bands (±30 cent)
      for (const tm of targets.targetMidis) {
        const y = yForMidi(tm);
        ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
        ctx.fillRect(padL, y - 6, pw, 12);
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.55)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(w - padR, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#fcd34d';
        ctx.font = '11px system-ui';
        ctx.fillText(midiToNoteName(tm), 4, y + 4);
      }

      // Draw last 5 seconds pitch line
      const now = performance.now();
      const windowMs = 5000;
      const pts = pitchHistory.filter((pt) => now - pt.tMs <= windowMs);
      ctx.strokeStyle = '#14b8a6';
      ctx.lineWidth = 3;
      ctx.beginPath();
      let penDown = false;
      for (const pt of pts) {
        if (pt.midi == null || pt.confidence < 0.55) {
          penDown = false;
          continue;
        }
        const x = padL + (1 - (now - pt.tMs) / windowMs) * pw;
        const y = yForMidi(pt.midi);
        if (!penDown) {
          ctx.moveTo(x, y);
          penDown = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();

      rafId = requestAnimationFrame(drawPitchCanvas);
    };

    const render = () => {
      const p = appState.person;
      const targets = getTargets();

      container.innerHTML = `
        <h2 class="section-title">Falsett- &amp; Flip-Trainer (${esc(p.name)})</h2>

        <div class="subtabs" id="falsett-tabs">
          <button class="subtab ${mode === 'siren' ? 'active' : ''}" data-mode="siren" type="button">Sirene</button>
          <button class="subtab ${mode === 'five' ? 'active' : ''}" data-mode="five" type="button">5-Ton-Lauf</button>
          <button class="subtab ${mode === 'flip' ? 'active' : ''}" data-mode="flip" type="button">Flip D4↔G4</button>
        </div>

        <div class="card stack">
          <div class="row-between">
            <strong>${esc(targets.title)}</strong>
            <span class="badge ${running ? 'badge-warn' : ''}">${running ? 'Läuft …' : 'Bereit'}</span>
          </div>
          <p class="muted small" style="margin:0;">${esc(targets.hint)}</p>

          <canvas id="falsett-canvas" class="chart-canvas" width="350" height="175"></canvas>

          <div class="grid-2">
            <button class="btn ${running ? 'btn-danger' : 'btn-primary'}" id="btn-falsett-run" type="button">
              ${running ? 'Durchgang stoppen' : '▶ Durchgang + Aufnahme'}
            </button>
            <button class="btn btn-ghost" id="btn-falsett-preview" type="button">Muster vorhören</button>
          </div>
        </div>

        ${lastSummary ? `
          <div class="card stack">
            <h3>Auswertung letzter Durchgang</h3>
            <div class="grid-3 small">
              <div><span class="muted">Treffer ±30 ct</span><br><strong>${lastSummary.hitRatePct} %</strong></div>
              <div><span class="muted">Höchster stabil</span><br><strong>${esc(lastSummary.highestStableNote)}</strong></div>
              <div><span class="muted">Flip-Sprung</span><br><strong>${lastSummary.maxJumpSemitones} HT</strong><br><span class="tiny muted">${esc(lastSummary.smoothnessLabel)}</span></div>
            </div>
            ${lastRunClip ? `
              <div class="grid-2">
                <button class="btn btn-ghost" id="btn-falsett-listen" type="button">▶ Selbst anhören</button>
                <button class="btn btn-gold" id="btn-falsett-gold" type="button">⭐ Als Gold merken</button>
              </div>
            ` : ''}
          </div>
        ` : ''}
      `;

      container.querySelector('#falsett-tabs')?.addEventListener('click', (e) => {
        const b = e.target.closest('[data-mode]');
        if (!b || running) return;
        mode = b.dataset.mode;
        render();
      });

      container.querySelector('#btn-falsett-preview')?.addEventListener('click', () => {
        drone.playPattern(targets.segments);
      });

      container.querySelector('#btn-falsett-run')?.addEventListener('click', async () => {
        if (running) {
          finishRun();
          return;
        }
        try {
          if (!audioEngine.running) await audioEngine.start();
          appState.acquireWakeLock();
          runFrames = [];
          running = true;
          audioEngine.startRecording({ maxSeconds: 15, preRollSeconds: 0.3 });
          drone.playPattern(targets.segments, null, () => {
            if (running) finishRun();
          });
          render();
        } catch (err) {
          showToast(err.message, 'err');
        }
      });

      container.querySelector('#btn-falsett-listen')?.addEventListener('click', () => {
        if (lastRunClip?.wavBlob) playAudioBlob(lastRunClip.wavBlob);
      });

      container.querySelector('#btn-falsett-gold')?.addEventListener('click', async () => {
        if (!lastRunClip) return;
        const saved = await putBlob({
          person: p.id,
          blob: lastRunClip.wavBlob,
          blob16: lastRunClip.wav16Blob,
          sampleRate: lastRunClip.sampleRate,
          durationSec: lastRunClip.durationSec,
        });
        const pitchNote = lastSummary?.highestStableNote !== '–' ? lastSummary.highestStableNote : p.falsettoLow;
        await putRecord({
          person: p.id,
          type: 'gold_take',
          module: 'M-F',
          values: {
            vowelId: 'u',
            pitchNote,
            tag: `Falsett-${mode} (${lastSummary.smoothnessLabel})`,
            starred: false,
            ringRatioDb: lastRunClip.metrics.ringRatioDb,
            centroidHz: lastRunClip.metrics.centroidHz,
            medianPitchHz: lastRunClip.metrics.medianPitchHz,
            ltasBandsDb: lastRunClip.metrics.ltasBandsDb,
            durationSec: Math.round(lastRunClip.durationSec * 10) / 10,
          },
          files: [saved.id],
        });
        appState.emit('gold:saved', { person: p.id, vowelId: 'u', pitchNote });
        showToast(`Als Gold-Take auf u @ ${pitchNote} gespeichert.`, 'ok');
      });
    };

    const finishRun = async () => {
      running = false;
      drone.stop();
      lastRunClip = audioEngine.stopRecording();
      const targets = getTargets();
      lastSummary = computeRunSummary(runFrames, targets);
      await putRecord({
        person: appState.activePersonId,
        type: 'falsett_run',
        module: 'M-E',
        values: { mode, ...lastSummary },
      });
      render();
    };

    const unsubFrame = audioEngine.onFrame((f) => {
      const pt = { tMs: performance.now(), midi: f.midi, confidence: f.confidence };
      pitchHistory.push(pt);
      if (pitchHistory.length > 400) pitchHistory.shift();
      if (running) runFrames.push(pt);
    });

    render();
    rafId = requestAnimationFrame(drawPitchCanvas);
    const unsubPerson = appState.on('person:change', render);

    return () => {
      cancelAnimationFrame(rafId);
      if (running) {
        drone.stop();
        audioEngine.stopRecording();
      }
      unsubFrame();
      unsubPerson();
    };
  },
};
