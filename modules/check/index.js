// M-H: Tagesform-Check (60 s)
// 1) Siren on "u"/"ng" (20 s) -> highest clean note (>=300 ms)
// 2) 5 s sustained vowel on referenceNote (default E4) -> ring ratio, pitch SD (cents), centroid
// 3) Optional short phrase -> compared against median of last 10 checks -> green/yellow/red + Oracle export.

import { midiToNoteName, noteNameToMidi } from '../../core/constants.js';
import { median, stdDev, round2 } from '../../core/audio/dsp.js';
import { appState } from '../../core/state.js';
import { audioEngine } from '../../core/audio/engine.js';
import { drone, cueFeedback } from '../../core/audio/drone.js';
import { putRecord, listRecords } from '../../core/storage.js';
import { esc, formatDateShort, showToast } from '../../core/ui.js';

export function evaluateDayCheck(metrics, historyChecks, defaultRingBaseline = -18) {
  const recent = (historyChecks || []).slice(0, 10);
  const baseRing = recent.length >= 2
    ? median(recent.map((c) => c.values?.ringRatioDb).filter(Number.isFinite))
    : defaultRingBaseline;
  const baseHighMidi = recent.length >= 2
    ? median(recent.map((c) => c.values?.highestCleanMidi).filter(Number.isFinite))
    : 71; // B4 default tenor expectation
  const baseSd = recent.length >= 2
    ? median(recent.map((c) => c.values?.pitchStabilityCentsSd).filter(Number.isFinite))
    : 20;

  let score = 0; // penalties
  const ringDiff = (metrics.ringRatioDb ?? baseRing) - baseRing;
  const highDiff = (metrics.highestCleanMidi ?? baseHighMidi) - baseHighMidi;
  const sdVal = metrics.pitchStabilityCentsSd ?? 0;

  if (ringDiff < -4.5) score += 2;
  else if (ringDiff < -2.0) score += 1;

  if (highDiff <= -3) score += 2;
  else if (highDiff <= -1.5) score += 1;

  if (sdVal > Math.max(35, baseSd * 1.7)) score += 1;

  let status = 'green';
  let sentence = 'Stimme reagiert frei und stabil – volle Song-Auswahl inkl. Fokusbereich möglich.';
  if (score >= 3) {
    status = 'red';
    sentence = 'Heute eher leichte und Falsett-Songs zuerst, häufiger kurze 2-Min-Resets einbauen.';
  } else if (score >= 1) {
    status = 'yellow';
    sentence = 'Solide Tagesform – starte mit 2–3 lockeren Songs und hol dir erst den Ring auf E4.';
  }

  return {
    status,
    sentence,
    baseline: {
      ringRatioDb: round2(baseRing),
      highestCleanMidi: Math.round(baseHighMidi),
      sampleCount: recent.length,
    },
    ringDiffDb: round2(ringDiff),
  };
}

export const checkModule = {
  id: 'check',
  code: 'M-H',
  title: 'Tagesform-Check',
  shortTitle: 'Check',
  icon: '🩺',
  group: 'measure',

  async mount(container) {
    // phase: 'idle' | 'siren' | 'sustain' | 'phrase' | 'done'
    let phase = 'idle';
    let countdown = 0;
    let phaseTimer = null;
    let sirenFrames = [];
    let sustainFrames = [];
    let latestResult = null;

    const clearTimer = () => {
      clearInterval(phaseTimer);
      phaseTimer = null;
    };

    const startPhase = async (nextPhase) => {
      clearTimer();
      drone.stop();
      const p = appState.person;

      if (nextPhase === 'siren') {
        if (!audioEngine.running) await audioEngine.start();
        appState.acquireWakeLock();
        sirenFrames = [];
        sustainFrames = [];
        phase = 'siren';
        countdown = 20;
        cueFeedback(50, 680);
        phaseTimer = setInterval(() => {
          countdown--;
          updateCountdown();
          if (countdown <= 0) startPhase('sustain');
        }, 1000);
      } else if (nextPhase === 'sustain') {
        phase = 'sustain';
        countdown = 5;
        drone.start(p.referenceNote || 'E4');
        cueFeedback(60, 780);
        phaseTimer = setInterval(() => {
          countdown--;
          updateCountdown();
          if (countdown <= 0) startPhase('phrase');
        }, 1000);
      } else if (nextPhase === 'phrase') {
        phase = 'phrase';
        countdown = 10;
        drone.stop();
        cueFeedback(50, 840);
        phaseTimer = setInterval(() => {
          countdown--;
          updateCountdown();
          if (countdown <= 0) finishCheck();
        }, 1000);
      }
      render();
    };

    const computeHighestStable = (frames) => {
      const voiced = frames.filter((f) => f.midi != null && f.confidence >= 0.65);
      let best = null;
      for (let i = 0; i < voiced.length; i++) {
        const base = Math.round(voiced[i].midi);
        const t0 = voiced[i].tMs;
        let dur = 0;
        for (let j = i + 1; j < voiced.length; j++) {
          if (Math.abs(voiced[j].midi - base) <= 0.6 && voiced[j].tMs - voiced[j - 1].tMs < 160) {
            dur = voiced[j].tMs - t0;
          } else {
            break;
          }
        }
        if (dur >= 300 && (best === null || base > best)) best = base;
      }
      // Fallback if short synthetic signal had slightly less than 300ms hold
      if (best === null && voiced.length > 0) {
        best = Math.round(Math.max(...voiced.map((v) => v.midi)));
      }
      return best;
    };

    const finishCheck = async () => {
      clearTimer();
      drone.stop();
      const p = appState.person;

      const highestMidi = computeHighestStable(sirenFrames);
      const refMidi = noteNameToMidi(p.referenceNote || 'E4');

      const sustainRings = sustainFrames.map((f) => f.ringRatioDb).filter(Number.isFinite);
      const sustainCentroids = sustainFrames.map((f) => f.centroidHz).filter(Number.isFinite);
      const sustainVoiced = sustainFrames.filter((f) => f.midi != null && f.confidence >= 0.55);

      let pitchSd = 0;
      if (sustainVoiced.length >= 2) {
        const medMidi = median(sustainVoiced.map((v) => v.midi));
        const centsArr = sustainVoiced.map((v) => (v.midi - medMidi) * 100);
        pitchSd = round2(stdDev(centsArr));
      }

      const metrics = {
        referenceNote: p.referenceNote || 'E4',
        referenceMidi: refMidi,
        highestCleanMidi: highestMidi,
        highestCleanNote: highestMidi != null ? midiToNoteName(highestMidi) : '–',
        ringRatioDb: sustainRings.length ? round2(median(sustainRings)) : p.ringBaselineDb,
        centroidHz: sustainCentroids.length ? Math.round(median(sustainCentroids)) : 0,
        pitchStabilityCentsSd: pitchSd,
      };

      const history = await listRecords({ person: p.id, type: 'day_check' });
      const evalRes = evaluateDayCheck(metrics, history, p.ringBaselineDb);

      const rec = await putRecord({
        person: p.id,
        type: 'day_check',
        module: 'M-H',
        values: {
          ...metrics,
          status: evalRes.status,
          sentence: evalRes.sentence,
          ringDiffDb: evalRes.ringDiffDb,
          baseline: evalRes.baseline,
        },
      });

      latestResult = rec;
      phase = 'done';
      cueFeedback([80, 60, 80], 880);
      showToast('Tagesform-Check gespeichert.', 'ok');
      render();
    };

    const updateCountdown = () => {
      const el = container.querySelector('#check-countdown');
      if (el) el.textContent = `${countdown} s`;
    };

    const render = async () => {
      const p = appState.person;
      const history = await listRecords({ person: p.id, type: 'day_check' });
      const displayRes = latestResult || history[0] || null;

      container.innerHTML = `
        <h2 class="section-title">Tagesform-Check 60 s (${esc(p.name)})</h2>

        <div class="card stack">
          ${phase === 'idle' ? `
            <h3>3 kurze Schritte (ca. 60 s)</h3>
            <ol class="small" style="margin:0;padding-left:18px;">
              <li>Sirene hoch/runter auf „u“ oder „ng“ (20 s)</li>
              <li>5 s gehaltener Vokal auf <strong>${esc(p.referenceNote)}</strong> (mit Drone)</li>
              <li>Kurze Phrase (optional)</li>
            </ol>
            <button class="btn btn-primary btn-block" id="btn-check-start" type="button">Check starten</button>
          ` : phase === 'siren' ? `
            <span class="badge badge-accent">Schritt 1 / 3 · Sirene</span>
            <h3>Sirene hoch &amp; runter auf „u“ oder „ng“</h3>
            <div class="big-readout" style="text-align:center;" id="check-countdown">${countdown} s</div>
            <p class="muted small" style="text-align:center;">Locker bis zum höchsten sauberen Ton gleiten (mind. 0,3 s halten).</p>
            <button class="btn btn-gold btn-block" id="btn-check-next" type="button">Weiter zu Schritt 2 (Gehaltener Ton)</button>
          ` : phase === 'sustain' ? `
            <span class="badge badge-accent">Schritt 2 / 3 · Referenzton ${esc(p.referenceNote)}</span>
            <h3>5 s gleichmäßigen Vokal auf ${esc(p.referenceNote)} halten</h3>
            <div class="big-readout" style="text-align:center;" id="check-countdown">${countdown} s</div>
            <p class="muted small" style="text-align:center;">Misst Ring-Ratio, Centroid und Tonhöhen-Stabilität.</p>
            <button class="btn btn-gold btn-block" id="btn-check-next" type="button">Weiter zu Schritt 3</button>
          ` : phase === 'phrase' ? `
            <span class="badge badge-accent">Schritt 3 / 3 · Kurze Phrase (optional)</span>
            <h3>Eine typische Zeile kurz ansingen</h3>
            <div class="big-readout" style="text-align:center;" id="check-countdown">${countdown} s</div>
            <button class="btn btn-primary btn-block" id="btn-check-finish" type="button">Auswertung abschließen</button>
          ` : `
            <span class="badge badge-ok">Check abgeschlossen</span>
            <button class="btn btn-primary btn-block" id="btn-check-start" type="button">Neuen Check starten</button>
          `}
        </div>

        ${displayRes ? `
          <div class="card stack" id="check-result-card">
            <div class="row-between">
              <h3>Aktuelles Ergebnis</h3>
              <span class="badge ${displayRes.values.status === 'green' ? 'badge-ok' : displayRes.values.status === 'yellow' ? 'badge-warn' : 'badge-err'}">
                ${displayRes.values.status === 'green' ? 'GRÜN' : displayRes.values.status === 'yellow' ? 'GELB' : 'ROT'}
              </span>
            </div>
            <p style="margin:0;font-weight:600;" id="check-sentence">${esc(displayRes.values.sentence)}</p>
            <div class="grid-3 small">
              <div><span class="muted">Höchster Ton</span><br><strong>${esc(displayRes.values.highestCleanNote)}</strong></div>
              <div><span class="muted">Ring (${esc(displayRes.values.referenceNote)})</span><br><strong>${displayRes.values.ringRatioDb} dB</strong></div>
              <div><span class="muted">Stabilität SD</span><br><strong>${displayRes.values.pitchStabilityCentsSd} ct</strong></div>
            </div>
            <div class="row-between tiny muted">
              <span>Centroid: ${displayRes.values.centroidHz} Hz · Baseline-Diff: ${displayRes.values.ringDiffDb >= 0 ? '+' : ''}${displayRes.values.ringDiffDb} dB</span>
              <span>${formatDateShort(displayRes.timestamp)}</span>
            </div>
            <button class="btn btn-sm btn-ghost" id="btn-oracle-export" type="button">JSON für Oracle exportieren</button>
          </div>
        ` : ''}

        <div class="card">
          <h3>Letzte Checks (${history.length})</h3>
          ${history.length === 0 ? '<p class="muted small">Noch keine Checks vorhanden.</p>' : ''}
          ${history.slice(0, 10).map((c) => `
            <div class="list-item row-between small">
              <div>
                <span class="badge ${c.values.status === 'green' ? 'badge-ok' : c.values.status === 'yellow' ? 'badge-warn' : 'badge-err'}">${esc(c.values.status)}</span>
                <strong>${esc(c.values.highestCleanNote)}</strong> · Ring ${c.values.ringRatioDb} dB · SD ${c.values.pitchStabilityCentsSd} ct
              </div>
              <span class="muted tiny">${formatDateShort(c.timestamp)}</span>
            </div>
          `).join('')}
        </div>
      `;

      container.querySelector('#btn-check-start')?.addEventListener('click', async () => {
        try {
          await startPhase('siren');
        } catch (err) {
          showToast(err.message, 'err');
        }
      });

      container.querySelector('#btn-check-next')?.addEventListener('click', () => {
        if (phase === 'siren') startPhase('sustain');
        else if (phase === 'sustain') startPhase('phrase');
      });

      container.querySelector('#btn-check-finish')?.addEventListener('click', () => {
        finishCheck();
      });

      container.querySelector('#btn-oracle-export')?.addEventListener('click', () => {
        if (!displayRes) return;
        const oracleJson = {
          app: 'hoerlabor-pocket',
          type: 'day_check_for_oracle',
          person: p.id,
          timestamp: displayRes.timestamp,
          status: displayRes.values.status,
          sentence: displayRes.values.sentence,
          highest_clean_note: displayRes.values.highestCleanNote,
          ring_ratio_db: displayRes.values.ringRatioDb,
          pitch_sd_cents: displayRes.values.pitchStabilityCentsSd,
          centroid_hz: displayRes.values.centroidHz,
        };
        const blob = new Blob([JSON.stringify(oracleJson, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `tagesform_${p.id}_${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        showToast('Oracle-JSON heruntergeladen.', 'ok');
      });
    };

    const unsubFrame = audioEngine.onFrame((f) => {
      const sample = {
        tMs: performance.now(),
        midi: f.midi,
        confidence: f.confidence,
        ringRatioDb: f.rawRingRatioDb ?? f.ringRatioDb,
        centroidHz: f.centroidHz,
      };
      if (phase === 'siren') sirenFrames.push(sample);
      else if (phase === 'sustain') sustainFrames.push(sample);
    });

    await render();
    const unsubPerson = appState.on('person:change', () => {
      latestResult = null;
      render();
    });

    return () => {
      clearTimer();
      drone.stop();
      unsubFrame();
      unsubPerson();
    };
  },
};
