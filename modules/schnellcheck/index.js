// M-I: Schnellcheck mit KI (up to 10 s recording -> spectrum snapshot + key values ->
// 1-tap Gemini 4 feedback with thinkingLevel MEDIUM + history).

import { hzToNoteInfo } from '../../core/constants.js';
import { appState } from '../../core/state.js';
import { audioEngine } from '../../core/audio/engine.js';
import { putBlob, putRecord, listRecords, getBlob, deleteRecord, deleteBlob } from '../../core/storage.js';
import { aiClient, blobToAudioPart } from '../../core/ai.js';
import {
  esc,
  formatDateShort,
  playAudioBlob,
  drawLtasCanvas,
  showToast,
} from '../../core/ui.js';

export const schnellcheckModule = {
  id: 'schnellcheck',
  code: 'M-I',
  title: 'Schnellcheck KI',
  shortTitle: 'KI-Check',
  icon: '✨',
  group: 'ai',

  async mount(container) {
    let recording = false;
    let countdown = 10;
    let recTimer = null;
    let activeRecId = null;
    let goalText = '';
    let aiBusy = false;

    const render = async () => {
      const p = appState.person;
      const g = appState.global;
      const history = await listRecords({ person: p.id, type: 'quick_check' });
      const activeRec = history.find((r) => r.id === activeRecId) || history[0] || null;

      container.innerHTML = `
        <h2 class="section-title">Schnellcheck mit KI (${esc(p.name)})</h2>

        <div class="card stack">
          <label class="field">Ziel heute (optional)
            <input type="text" id="qc-goal" placeholder="z. B. freier im Refrain, weniger Druck auf A4" value="${esc(goalText)}">
          </label>

          <button class="btn ${recording ? 'btn-danger' : 'btn-primary'} btn-block" id="btn-qc-rec" type="button">
            ${recording ? `⏹ Stopp (${countdown} s)` : '🎙 Aufnahme starten (max 10 s)'}
          </button>
          <div class="muted tiny">Zeichnet Rohaudio auf (48 kHz lokal, 16 kHz Mono für KI).</div>
        </div>

        ${activeRec ? `
          <div class="card stack">
            <div class="row-between">
              <h3>Ausgewählter Take</h3>
              <span class="muted tiny">${formatDateShort(activeRec.timestamp)}</span>
            </div>

            <canvas id="qc-spectrum" class="chart-canvas" width="350" height="145"></canvas>

            <div class="grid-2 small">
              <div><span class="muted">Median-Ton</span><br><strong>${esc(activeRec.values.medianNote)} (${activeRec.values.medianPitchHz} Hz)</strong></div>
              <div><span class="muted">Ring-Ratio</span><br><strong>${activeRec.values.ringRatioDb} dB</strong></div>
              <div><span class="muted">Helligkeit</span><br><strong>${activeRec.values.centroidHz} Hz</strong></div>
              <div><span class="muted">Stabilität SD</span><br><strong>${activeRec.values.pitchStabilityCentsSd} ct</strong></div>
            </div>

            <div class="grid-2">
              <button class="btn btn-ghost" id="btn-qc-play" type="button">▶ Anhören</button>
              <button class="btn btn-gold" id="btn-qc-ai" type="button" ${aiBusy ? 'disabled' : ''}>
                ${aiBusy ? 'KI hört zu …' : '✨ KI-Feedback'}
              </button>
            </div>

            ${activeRec.ai_feedback ? renderFeedbackBox(activeRec.ai_feedback) : ''}
          </div>
        ` : ''}

        <div class="card">
          <h3>Verlauf (${history.length})</h3>
          ${history.length === 0 ? '<p class="muted small">Noch keine Schnellchecks aufgenommen.</p>' : ''}
          ${history.slice(0, 15).map((r) => `
            <div class="list-item row-between small">
              <div style="cursor:pointer;flex:1;" data-pick-qc="${esc(r.id)}">
                <strong>${esc(r.values.medianNote)} · Ring ${r.values.ringRatioDb} dB</strong>
                ${r.ai_feedback ? '<span class="badge badge-ok">KI ✓</span>' : ''}
                <div class="muted tiny">${esc(r.values.goal || 'Ohne Ziel')} · ${formatDateShort(r.timestamp)}</div>
              </div>
              <button class="btn btn-sm btn-ghost" data-del-qc="${esc(r.id)}" type="button">✕</button>
            </div>
          `).join('')}
        </div>
      `;

      if (activeRec?.values?.ltasBandsDb) {
        drawLtasCanvas(container.querySelector('#qc-spectrum'), {
          liveBands: activeRec.values.ltasBandsDb,
          ringBand: [g.ringBandLow, g.ringBandHigh],
        });
      }

      container.querySelector('#qc-goal')?.addEventListener('input', (e) => {
        goalText = e.target.value;
      });

      const finishRecording = async (clip) => {
        clearInterval(recTimer);
        recording = false;
        if (!clip || clip.durationSec < 0.25) {
          showToast('Aufnahme zu kurz.', 'warn');
          render();
          return;
        }
        const savedBlob = await putBlob({
          person: p.id,
          blob: clip.wavBlob,
          blob16: clip.wav16Blob,
          sampleRate: clip.sampleRate,
          durationSec: clip.durationSec,
        });
        const noteInfo = hzToNoteInfo(clip.metrics.medianPitchHz);
        const rec = await putRecord({
          person: p.id,
          type: 'quick_check',
          module: 'M-I',
          values: {
            goal: goalText.trim(),
            durationSec: Math.round(clip.durationSec * 10) / 10,
            medianNote: noteInfo.note,
            medianPitchHz: clip.metrics.medianPitchHz,
            ringRatioDb: clip.metrics.ringRatioDb,
            centroidHz: clip.metrics.centroidHz,
            pitchStabilityCentsSd: clip.metrics.pitchStabilityCentsSd,
            ltasBandsDb: clip.metrics.ltasBandsDb,
          },
          files: [savedBlob.id],
        });
        activeRecId = rec.id;
        showToast(`Take gespeichert (${rec.values.durationSec} s).`, 'ok');
        render();
      };

      container.querySelector('#btn-qc-rec')?.addEventListener('click', async () => {
        if (recording) {
          const clip = audioEngine.stopRecording();
          await finishRecording(clip);
          return;
        }
        try {
          if (!audioEngine.running) await audioEngine.start();
          appState.acquireWakeLock();
          countdown = 10;
          recording = true;
          audioEngine.startRecording({
            maxSeconds: 10,
            preRollSeconds: 0.2,
            onAutoStop: (clip) => finishRecording(clip),
          });
          recTimer = setInterval(() => {
            countdown = Math.max(0, countdown - 1);
            const btn = container.querySelector('#btn-qc-rec');
            if (btn) btn.textContent = `⏹ Stopp (${countdown} s)`;
          }, 1000);
          render();
        } catch (err) {
          showToast(err.message, 'err');
        }
      });

      container.querySelector('#btn-qc-play')?.addEventListener('click', async () => {
        const entry = activeRec?.files?.[0] ? await getBlob(activeRec.files[0]) : null;
        if (entry?.blob) playAudioBlob(entry.blob);
      });

      container.querySelector('#btn-qc-ai')?.addEventListener('click', async () => {
        if (!activeRec?.files?.[0]) return;
        aiBusy = true;
        render();
        try {
          const entry = await getBlob(activeRec.files[0]);
          const audioPart = await blobToAudioPart(entry.blob16 || entry.blob);
          const payload = {
            person: p.name,
            ziel_heute: activeRec.values.goal || 'allgemeiner Klang-Check',
            referenz_ring_baseline_db: p.ringBaselineDb,
            messwerte: {
              dauer_sek: activeRec.values.durationSec,
              median_ton: activeRec.values.medianNote,
              median_hz: activeRec.values.medianPitchHz,
              ring_ratio_db: activeRec.values.ringRatioDb,
              centroid_hz: activeRec.values.centroidHz,
              tonhoehen_stabilitaet_sd_cent: activeRec.values.pitchStabilityCentsSd,
            },
          };

          const res = await aiClient.invoke({
            taskType: 'quick_check',
            variableText: `Messwerte & Ziel (JSON):\n${JSON.stringify(payload, null, 2)}`,
            audioParts: [audioPart],
            thinkingLevel: 'MEDIUM',
            personId: p.id,
            recordId: activeRec.id,
            blobIds: [activeRec.files[0]],
          });
          if (res.queued) {
            showToast(res.message, 'warn');
          } else {
            showToast(`KI-Feedback fertig ($${res.usage.costUsd.toFixed(4)}).`, 'ok');
          }
        } catch (err) {
          showToast(err.message, 'err', 4500);
        } finally {
          aiBusy = false;
          render();
        }
      });

      container.querySelectorAll('[data-pick-qc]').forEach((el) => {
        el.addEventListener('click', () => {
          activeRecId = el.dataset.pickQc;
          render();
        });
      });

      container.querySelectorAll('[data-del-qc]').forEach((b) => {
        b.addEventListener('click', async () => {
          const item = history.find((r) => r.id === b.dataset.delQc);
          if (item?.files?.[0]) await deleteBlob(item.files[0]);
          await deleteRecord(b.dataset.delQc);
          if (activeRecId === b.dataset.delQc) activeRecId = null;
          render();
        });
      });
    };

    await render();
    const unsubPerson = appState.on('person:change', () => {
      activeRecId = null;
      render();
    });

    return () => {
      clearInterval(recTimer);
      unsubPerson();
    };
  },
};

function renderFeedbackBox(fb) {
  return `
    <div class="ai-box stack" style="gap:5px;">
      <div class="row-between">
        <strong>KI-Feedback</strong>
        ${fb._meta ? `<span class="tiny muted">${esc(fb._meta.model)} · $${Number(fb._meta.costUsd || 0).toFixed(4)}</span>` : ''}
      </div>
      <p><strong>Gut:</strong> ${esc(fb.gut)}</p>
      <p><strong>Nächster Versuch:</strong> ${esc(fb.naechster_versuch)}</p>
      <p><strong>Cue:</strong> ${esc(fb.cue)}</p>
      <p><strong>Übung:</strong> ${esc(fb.uebung)}</p>
      ${Array.isArray(fb.zeitstempel) && fb.zeitstempel.length ? `
        <div class="tiny muted">Zeitstempel: ${fb.zeitstempel.map(esc).join(' · ')}</div>
      ` : ''}
    </div>
  `;
}
