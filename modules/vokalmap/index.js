// M-F: 2D-Vokal-Map + Gold-Archiv (up to 3 takes per vowel x pitch x person) +
// Ghost-Modus (1/3-octave LTAS overlay + 1-5 kHz cosine similarity) + KI-Vergleich (MEDIUM).

import { listNotesInRange } from '../../core/constants.js';
import { computeGhostSimilarity } from '../../core/audio/dsp.js';
import { appState } from '../../core/state.js';
import { audioEngine } from '../../core/audio/engine.js';
import { drone } from '../../core/audio/drone.js';
import {
  listRecords,
  putRecord,
  deleteRecord,
  putBlob,
  getBlob,
  deleteBlob,
} from '../../core/storage.js';
import { aiClient, blobToAudioPart } from '../../core/ai.js';
import {
  esc,
  formatDateShort,
  playAudioBlob,
  drawLtasCanvas,
  showToast,
} from '../../core/ui.js';

export const vokalmapModule = {
  id: 'vokalmap',
  code: 'M-F',
  title: 'Vokal-Map & Ghost',
  shortTitle: 'Vokale',
  icon: '🗺',
  group: 'archive',

  async mount(container, opts = {}) {
    const initialVowel = opts?.vowelId && appState.vowels.find((v) => v.id === opts.vowelId);
    let groupFilter = initialVowel ? initialVowel.group : 'mono'; // 'mono' | 'diph' | 'r' | 'all'
    let selectedVowelId = initialVowel ? initialVowel.id : (appState.vowels[0]?.id || 'i');
    let selectedPitch = opts?.pitchNote || appState.person.focusLow || 'A4';
    let ghostActive = false;
    let aiBusy = false;
    let lastAiCompare = null;
    let lastNewTakeClip = null;
    let recordingGold = false;

    const getVowel = () => appState.vowels.find((v) => v.id === selectedVowelId) || appState.vowels[0];

    const getCellTakes = (allTakes, vowelId, pitchNote) =>
      allTakes
        .filter((t) => t.values?.vowelId === vowelId && t.values?.pitchNote === pitchNote)
        .sort((a, b) => Number(Boolean(b.values?.starred)) - Number(Boolean(a.values?.starred)));

    const render = async () => {
      const p = appState.person;
      const g = appState.global;
      const allTakes = await listRecords({ person: p.id, type: 'gold_take' });
      const vowels = groupFilter === 'all'
        ? appState.vowels
        : appState.vowels.filter((v) => v.group === groupFilter);
      const curVowel = getVowel();
      const cellTakes = curVowel ? getCellTakes(allTakes, curVowel.id, selectedPitch) : [];
      const bestTake = cellTakes.find((t) => t.values?.starred) || cellTakes[0] || null;
      const notes = listNotesInRange('E4', 'D5');

      container.innerHTML = `
        <h2 class="section-title">2D-Vokal-Map &amp; Ghost (${esc(p.name)})</h2>

        <div class="row-between" style="margin-bottom:8px;">
          <div class="subtabs" id="vmap-groups" style="margin:0;">
            <button class="subtab ${groupFilter === 'all' ? 'active' : ''}" data-grp="all" type="button">Alle</button>
            <button class="subtab ${groupFilter === 'mono' ? 'active' : ''}" data-grp="mono" type="button">Einzel</button>
            <button class="subtab ${groupFilter === 'diph' ? 'active' : ''}" data-grp="diph" type="button">Diphthonge</button>
            <button class="subtab ${groupFilter === 'r' ? 'active' : ''}" data-grp="r" type="button">R-Laute</button>
          </div>
          <select id="vmap-pitch" style="width:86px;min-height:40px;">
            ${notes.map((n) => `<option value="${esc(n.name)}" ${n.name === selectedPitch ? 'selected' : ''}>${esc(n.name)}</option>`).join('')}
          </select>
        </div>

        <div class="card" style="padding:10px;">
          <div class="row-between muted tiny" style="margin-bottom:4px;">
            <span>← vorn (geschlossen oben)</span>
            <span>hinten (offen unten) →</span>
          </div>
          <div class="vowel-map-wrap" id="vmap-canvas">
            ${vowels.map((v) => {
              const hasGold = getCellTakes(allTakes, v.id, selectedPitch).length > 0;
              const leftPct = 8 + v.x * 84;
              const topPct = 10 + v.y * 80;
              return `
                <button
                  type="button"
                  class="vowel-dot ${v.id === selectedVowelId ? 'active' : ''} ${hasGold ? 'has-gold' : ''}"
                  data-vid="${esc(v.id)}"
                  style="left:${leftPct}%;top:${topPct}%;"
                  title="${esc(v.ipa)} – ${esc(v.word)}"
                >
                  <span>${esc(v.ipa)}</span>
                  <small>${esc(v.word)}</small>
                </button>
              `;
            }).join('')}
          </div>
        </div>

        ${curVowel ? `
          <div class="card stack">
            <div class="row-between">
              <div>
                <strong style="font-size:1.1rem;">${esc(curVowel.ipa)} · „${esc(curVowel.word)}“</strong>
                <span class="muted small">(${esc(curVowel.deWord || '')}) @ ${esc(selectedPitch)}</span>
              </div>
              <span class="badge badge-accent">${cellTakes.length} / 3 Gold</span>
            </div>
            <p class="small muted" style="margin:0;">${esc(curVowel.note || '')}</p>

            <div class="grid-2">
              <button class="btn btn-primary" id="btn-cell-practice" type="button">
                ${bestTake ? '▶ Gold → Drone starten' : `🔊 Drone ${esc(selectedPitch)}`}
              </button>
              <button class="btn btn-gold" id="btn-cell-record" type="button" ${cellTakes.length >= 3 && !recordingGold ? 'disabled' : ''}>
                ${recordingGold ? '⏹ Aufnahme stoppen' : '🎙 Gold aufnehmen (3 s)'}
              </button>
            </div>

            <input type="text" id="vmap-tag-inp" placeholder="Tag, z. B. mit Magengrubenanker" value="mit Magengrubenanker">

            ${cellTakes.length > 0 ? `
              <div>
                ${cellTakes.map((t) => `
                  <div class="list-item row-between small">
                    <div>
                      <button class="btn btn-sm btn-ghost" data-star="${esc(t.id)}" type="button" title="Als Besten markieren">${t.values.starred ? '⭐' : '☆'}</button>
                      <strong>${esc(t.values.tag || 'Take')}</strong>
                      <div class="muted tiny">Ring ${t.values.ringRatioDb} dB · ${t.values.centroidHz} Hz · ${formatDateShort(t.timestamp)}</div>
                    </div>
                    <div class="row-gap">
                      <button class="btn btn-sm btn-ghost" data-play-take="${esc(t.id)}" type="button">▶</button>
                      <button class="btn btn-sm btn-ghost" data-del-take="${esc(t.id)}" type="button">✕</button>
                    </div>
                  </div>
                `).join('')}
              </div>
            ` : '<p class="muted small" style="margin:0;">Noch kein Gold-Take für diese Zelle. Aufnehmen oder aus „Live“ speichern.</p>'}
          </div>

          <div class="card stack">
            <div class="row-between">
              <h3>Ghost-Modus (LTAS 0,2–6 kHz)</h3>
              <button class="btn btn-sm ${ghostActive ? 'btn-danger' : 'btn-primary'}" id="btn-ghost-toggle" type="button" ${bestTake ? '' : 'disabled'}>
                ${ghostActive ? 'Ghost stoppen' : 'Ghost starten'}
              </button>
            </div>
            ${bestTake ? `
              <div class="row-between small">
                <span>Ähnlichkeit (1–5 kHz): <strong id="ghost-sim">–</strong></span>
                <span>Δ Ring: <strong id="ghost-ring-diff">– dB</strong></span>
              </div>
              <div class="muted tiny" id="ghost-phrase">Gestrichelt orange = Gold-Take · Türkis = Live-Stimme</div>
              <canvas id="ghost-canvas" class="chart-canvas" width="350" height="160"></canvas>

              <div class="grid-2">
                <button class="btn btn-ghost" id="btn-ghost-capture" type="button">Neuen Take fangen (3 s)</button>
                <button class="btn btn-gold" id="btn-ghost-ai" type="button" ${aiBusy ? 'disabled' : ''}>
                  ${aiBusy ? 'Vergleiche …' : '✨ KI-Vergleich'}
                </button>
              </div>
              ${lastNewTakeClip ? `<div class="tiny muted">Vergleichs-Take bereit (${lastNewTakeClip.durationSec.toFixed(1)} s, Ring ${lastNewTakeClip.metrics.ringRatioDb} dB).</div>` : ''}
              ${lastAiCompare ? `
                <div class="ai-box stack" style="gap:4px;">
                  <div class="row-between">
                    <strong>${lastAiCompare.naeher_dran ? 'Näher am Gold-Take ✓' : 'Noch weiter weg vom Gold-Take'}</strong>
                    ${lastAiCompare._costUsd != null ? `<span class="tiny muted">$${lastAiCompare._costUsd.toFixed(4)}</span>` : ''}
                  </div>
                  <p><strong>Höreindruck:</strong> ${esc(lastAiCompare.unterschied_hoerbar)}</p>
                  <p><strong>Cue:</strong> ${esc(lastAiCompare.cue)}</p>
                  <p><strong>Übung:</strong> ${esc(lastAiCompare.uebung)}</p>
                </div>
              ` : ''}
            ` : '<p class="muted small" style="margin:0;">Für den Ghost-Modus erst einen Gold-Take in dieser Zelle speichern.</p>'}
          </div>
        ` : ''}
      `;

      // Initial LTAS plot for Gold-Take
      if (bestTake?.values?.ltasBandsDb) {
        drawLtasCanvas(container.querySelector('#ghost-canvas'), {
          goldBands: bestTake.values.ltasBandsDb,
          liveBands: null,
          ringBand: [g.ringBandLow, g.ringBandHigh],
        });
      }

      container.querySelector('#vmap-groups')?.addEventListener('click', (e) => {
        const b = e.target.closest('[data-grp]');
        if (!b) return;
        groupFilter = b.dataset.grp;
        render();
      });

      container.querySelector('#vmap-pitch')?.addEventListener('change', (e) => {
        selectedPitch = e.target.value;
        lastAiCompare = null;
        render();
      });

      container.querySelector('#vmap-canvas')?.addEventListener('click', async (e) => {
        const dot = e.target.closest('[data-vid]');
        if (!dot) return;
        selectedVowelId = dot.dataset.vid;
        lastAiCompare = null;
        await render();

        // Tap cell -> if gold take exists, play it then start drone automatically
        const updatedTakes = getCellTakes(await listRecords({ person: p.id, type: 'gold_take' }), selectedVowelId, selectedPitch);
        const star = updatedTakes.find((t) => t.values?.starred) || updatedTakes[0];
        if (star?.files?.[0]) {
          const b = await getBlob(star.files[0]);
          if (b?.blob) {
            playAudioBlob(b.blob, () => drone.start(selectedPitch));
            return;
          }
        }
        drone.start(selectedPitch);
      });

      container.querySelector('#btn-cell-practice')?.addEventListener('click', async () => {
        if (bestTake?.files?.[0]) {
          const b = await getBlob(bestTake.files[0]);
          if (b?.blob) {
            playAudioBlob(b.blob, () => drone.start(selectedPitch));
            return;
          }
        }
        drone.toggle(selectedPitch);
      });

      container.querySelector('#btn-cell-record')?.addEventListener('click', async () => {
        if (recordingGold) {
          recordingGold = false;
          const clip = audioEngine.stopRecording();
          await saveGoldClip(clip);
          return;
        }
        try {
          if (!audioEngine.running) await audioEngine.start();
          recordingGold = true;
          drone.start(selectedPitch);
          audioEngine.startRecording({
            maxSeconds: 3.2,
            preRollSeconds: 0.2,
            onAutoStop: async (clip) => {
              recordingGold = false;
              drone.stop();
              await saveGoldClip(clip);
            },
          });
          render();
        } catch (err) {
          showToast(err.message, 'err');
        }
      });

      const saveGoldClip = async (clip) => {
        if (!clip || !curVowel) return;
        const tag = container.querySelector('#vmap-tag-inp')?.value.trim() || 'Gold-Take';
        const saved = await putBlob({
          person: p.id,
          blob: clip.wavBlob,
          blob16: clip.wav16Blob,
          sampleRate: clip.sampleRate,
          durationSec: clip.durationSec,
        });
        await putRecord({
          person: p.id,
          type: 'gold_take',
          module: 'M-F',
          values: {
            vowelId: curVowel.id,
            pitchNote: selectedPitch,
            tag,
            starred: cellTakes.length === 0,
            ringRatioDb: clip.metrics.ringRatioDb,
            centroidHz: clip.metrics.centroidHz,
            medianPitchHz: clip.metrics.medianPitchHz,
            ltasBandsDb: clip.metrics.ltasBandsDb,
            durationSec: Math.round(clip.durationSec * 10) / 10,
          },
          files: [saved.id],
        });
        appState.emit('gold:saved', { person: p.id, vowelId: curVowel.id, pitchNote: selectedPitch });
        showToast('Gold-Take gespeichert.', 'ok');
        render();
      };

      container.querySelectorAll('[data-play-take]').forEach((b) => {
        b.addEventListener('click', async () => {
          const take = cellTakes.find((t) => t.id === b.dataset.playTake);
          const entry = take?.files?.[0] ? await getBlob(take.files[0]) : null;
          if (entry?.blob) playAudioBlob(entry.blob);
        });
      });

      container.querySelectorAll('[data-star]').forEach((b) => {
        b.addEventListener('click', async () => {
          const targetId = b.dataset.star;
          for (const t of cellTakes) {
            t.values.starred = t.id === targetId;
            await putRecord(t);
          }
          render();
        });
      });

      container.querySelectorAll('[data-del-take]').forEach((b) => {
        b.addEventListener('click', async () => {
          const take = cellTakes.find((t) => t.id === b.dataset.delTake);
          if (take?.files?.[0]) await deleteBlob(take.files[0]);
          await deleteRecord(b.dataset.delTake);
          render();
        });
      });

      container.querySelector('#btn-ghost-toggle')?.addEventListener('click', async () => {
        if (ghostActive) {
          ghostActive = false;
          render();
          return;
        }
        try {
          if (!audioEngine.running) await audioEngine.start();
          appState.acquireWakeLock();
          ghostActive = true;
          render();
        } catch (err) {
          showToast(err.message, 'err');
        }
      });

      container.querySelector('#btn-ghost-capture')?.addEventListener('click', async () => {
        try {
          if (!audioEngine.running) {
            await audioEngine.start();
            showToast('Mikro gestartet – kurz 3 s singen und erneut tippen.', 'info');
            return;
          }
          lastNewTakeClip = audioEngine.captureRetroactiveClip(3.0);
          showToast(`Vergleichs-Take erfasst (${lastNewTakeClip.durationSec.toFixed(1)} s).`, 'ok');
          render();
        } catch (err) {
          showToast(err.message, 'err');
        }
      });

      container.querySelector('#btn-ghost-ai')?.addEventListener('click', async () => {
        if (!bestTake?.files?.[0]) return;
        if (!lastNewTakeClip && audioEngine.running) {
          lastNewTakeClip = audioEngine.captureRetroactiveClip(3.0);
        }
        if (!lastNewTakeClip) {
          showToast('Erst „Neuen Take fangen (3 s)“ oder Ghost-Modus starten.', 'warn');
          return;
        }
        aiBusy = true;
        render();
        try {
          const goldBlobEntry = await getBlob(bestTake.files[0]);
          const goldAudio = await blobToAudioPart(goldBlobEntry.blob16 || goldBlobEntry.blob);
          const newAudio = await blobToAudioPart(lastNewTakeClip.wav16Blob);
          const sim = computeGhostSimilarity(bestTake.values.ltasBandsDb, lastNewTakeClip.metrics.ltasBandsDb);
          const payload = {
            person: p.name,
            vokal: curVowel.ipa,
            beispielwort: curVowel.word,
            zielton: selectedPitch,
            gold_take: {
              tag: bestTake.values.tag,
              ring_ratio_db: bestTake.values.ringRatioDb,
              centroid_hz: bestTake.values.centroidHz,
            },
            neuer_take: {
              ring_ratio_db: lastNewTakeClip.metrics.ringRatioDb,
              centroid_hz: lastNewTakeClip.metrics.centroidHz,
              median_pitch_hz: lastNewTakeClip.metrics.medianPitchHz,
            },
            ghost_aehnlichkeit_0_100: sim,
            ring_diff_db: Math.round((lastNewTakeClip.metrics.ringRatioDb - bestTake.values.ringRatioDb) * 10) / 10,
          };

          const res = await aiClient.invoke({
            taskType: 'ghost_compare',
            variableText: `Messwerte (JSON). Audio 1 = Gold-Take, Audio 2 = Neuer Take:\n${JSON.stringify(payload, null, 2)}`,
            audioParts: [goldAudio, newAudio],
            thinkingLevel: 'MEDIUM',
            personId: p.id,
          });
          if (res.queued) {
            showToast(res.message, 'warn');
          } else {
            lastAiCompare = { ...res.data, _costUsd: res.usage.costUsd };
            showToast(`KI-Vergleich fertig ($${res.usage.costUsd.toFixed(4)}).`, 'ok');
          }
        } catch (err) {
          showToast(err.message, 'err', 4500);
        } finally {
          aiBusy = false;
          render();
        }
      });

      // Keep reference to active bestTake for live Ghost frames
      container._bestTake = bestTake;
    };

    const unsubFrame = audioEngine.onFrame((f) => {
      if (!ghostActive || !f.ltasBandsDb) return;
      const best = container._bestTake;
      if (!best?.values?.ltasBandsDb) return;

      const g = appState.global;
      drawLtasCanvas(container.querySelector('#ghost-canvas'), {
        goldBands: best.values.ltasBandsDb,
        liveBands: f.ltasBandsDb,
        ringBand: [g.ringBandLow, g.ringBandHigh],
      });

      const sim = computeGhostSimilarity(best.values.ltasBandsDb, f.ltasBandsDb);
      const diff = (f.ringRatioDb ?? 0) - (best.values.ringRatioDb ?? 0);
      const simEl = container.querySelector('#ghost-sim');
      const diffEl = container.querySelector('#ghost-ring-diff');
      const phrEl = container.querySelector('#ghost-phrase');
      if (simEl) simEl.textContent = `${sim} / 100`;
      if (diffEl) diffEl.textContent = `${diff >= 0 ? '+' : ''}${diff.toFixed(1)} dB`;
      if (phrEl) {
        phrEl.textContent = sim >= 80
          ? 'Sehr nah am Gold-Take – genau da bleiben.'
          : sim >= 60
            ? 'Schon näher dran – Vokal/Twang feinjustieren.'
            : 'Noch weiter weg – kurz Gold-Take hören und neu ansetzen.';
      }
    });

    await render();
    const unsubPerson = appState.on('person:change', () => {
      selectedPitch = appState.person.focusLow || 'A4';
      lastAiCompare = null;
      render();
    });
    const unsubData = appState.on('data:change', render);

    return () => {
      ghostActive = false;
      drone.stop();
      unsubFrame();
      unsubPerson();
      unsubData();
    };
  },
};
