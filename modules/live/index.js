// M-D: Live-Messung (Ring & Helligkeit) + Drone + retroactive 3 s "Gold speichern".

import { PITCH_TOLERANCE_CENTS, midiToNoteName } from '../../core/constants.js';
import { appState } from '../../core/state.js';
import { audioEngine } from '../../core/audio/engine.js';
import { drone } from '../../core/audio/drone.js';
import { putBlob, putRecord, listRecords } from '../../core/storage.js';
import { esc, mountDroneBar, renderMicCheckHtml, showToast } from '../../core/ui.js';

export const liveModule = {
  id: 'live',
  code: 'M-D',
  title: 'Live-Messung',
  shortTitle: 'Live',
  icon: '🎙',
  group: 'measure',

  async mount(container, { navigate } = {}) {
    let droneBar = null;
    let lastValidNote = appState.person.focusLow || 'A4';
    let selectedVowelId = appState.vowels[0]?.id || 'a';
    let goldTag = 'mit Magengrubenanker';

    const ringToPct = (db) => {
      // Display range -35 dB .. 0 dB mapped to 0..100%
      if (db == null || !Number.isFinite(db)) return 0;
      return Math.max(0, Math.min(100, ((db + 35) / 35) * 100));
    };

    const render = () => {
      const p = appState.person;
      const g = appState.global;
      const basePct = ringToPct(p.ringBaselineDb);

      container.innerHTML = `
        <h2 class="section-title">Live: Ring &amp; Helligkeit (${esc(p.name)})</h2>

        <div class="row-gap" style="margin-bottom:10px;">
          <button class="btn ${audioEngine.running ? 'btn-danger' : 'btn-primary'}" id="btn-live-mic" type="button" style="flex:1;">
            ${audioEngine.running ? 'Mikro stoppen' : 'Mikro starten'}
          </button>
          <button class="btn btn-gold" id="btn-save-gold" type="button" ${audioEngine.running ? '' : 'disabled'}>
            ⭐ Gold speichern (3 s)
          </button>
        </div>

        <div id="live-mic-check">
          ${audioEngine.micCheck.checked ? renderMicCheckHtml(audioEngine.micCheck) : ''}
        </div>

        <div class="card">
          <div class="row-between">
            <div>
              <div class="muted tiny">Tonhöhe (YIN)</div>
              <div class="big-readout" id="live-note">–</div>
            </div>
            <div style="text-align:right;">
              <div class="med-readout" id="live-cents">0 ct</div>
              <div id="live-fit" class="badge">Warte auf Ton</div>
            </div>
          </div>
          <div class="cents-bar" aria-label="Intonation ±50 Cent">
            <div class="cents-zone" title="Toleranz ±30 Cent"></div>
            <div class="cents-needle" id="live-needle"></div>
          </div>
          <div class="row-between muted tiny" style="margin-top:4px;">
            <span>−50 ct</span>
            <span>±${PITCH_TOLERANCE_CENTS} ct (passt)</span>
            <span>+50 ct</span>
          </div>
        </div>

        <div class="card stack">
          <div class="row-between">
            <div>
              <strong>Ring-Ratio (${g.ringBandLow}–${g.ringBandHigh} Hz)</strong>
              <div class="muted tiny">Baseline ${esc(p.name)}: ${p.ringBaselineDb} dB (weißer Strich)</div>
            </div>
            <div class="med-readout" id="live-ring">– dB</div>
          </div>
          <div class="meter-track">
            <div class="meter-fill" id="live-ring-fill" style="width:0%"></div>
            <div class="meter-marker" style="left:${basePct}%" title="Baseline ${p.ringBaselineDb} dB"></div>
          </div>

          <div class="row-between" style="margin-top:6px;">
            <div>
              <strong>Helligkeit (Centroid)</strong>
              <div class="muted tiny">Spektraler Schwerpunkt (geglättet ${g.smoothingMs} ms)</div>
            </div>
            <div class="med-readout" id="live-centroid">– Hz</div>
          </div>
        </div>

        <div class="card stack">
          <h3>Tags für „Gold speichern“</h3>
          <div class="grid-2">
            <label class="field">Vokal (für Vokal-Map)
              <select id="live-gold-vowel">
                ${appState.vowels.map((v) => `
                  <option value="${esc(v.id)}" ${v.id === selectedVowelId ? 'selected' : ''}>${esc(v.ipa)} – ${esc(v.word)}</option>
                `).join('')}
              </select>
            </label>
            <label class="field">Tag / Notiz
              <input type="text" id="live-gold-tag" value="${esc(goldTag)}" placeholder="z. B. mit Magengrubenanker">
            </label>
          </div>
        </div>

        <div id="live-drone-slot"></div>
      `;

      droneBar?.destroy();
      droneBar = mountDroneBar(container.querySelector('#live-drone-slot'), {
        lowNote: p.focusLow || 'G4',
        highNote: p.focusHigh || 'C5',
      });

      container.querySelector('#live-gold-vowel')?.addEventListener('change', (e) => {
        selectedVowelId = e.target.value;
      });
      container.querySelector('#live-gold-tag')?.addEventListener('input', (e) => {
        goldTag = e.target.value;
      });

      container.querySelector('#btn-live-mic')?.addEventListener('click', async () => {
        try {
          if (audioEngine.running) {
            await audioEngine.stop();
          } else {
            await audioEngine.start();
            appState.acquireWakeLock();
          }
          render();
        } catch (err) {
          showToast(err.message, 'err');
          render();
        }
      });

      container.querySelector('#btn-save-gold')?.addEventListener('click', async () => {
        if (!audioEngine.running) {
          showToast('Bitte zuerst Mikro starten.', 'warn');
          return;
        }
        const clip = audioEngine.captureRetroactiveClip(3.0);
        if (clip.durationSec < 0.3) {
          showToast('Noch zu wenig Audio im Puffer – kurz singen und erneut tippen.', 'warn');
          return;
        }

        const pitchNote = drone.isPlaying && drone.currentMidi != null
          ? midiToNoteName(drone.currentMidi)
          : (clip.metrics.medianPitchHz > 0 ? lastValidNote : (p.focusLow || 'A4'));

        // Enforce max 3 gold takes per vowel x pitch x person (drop oldest non-starred if full)
        const existing = (await listRecords({ person: p.id, type: 'gold_take' }))
          .filter((r) => r.values?.vowelId === selectedVowelId && r.values?.pitchNote === pitchNote);

        if (existing.length >= 3) {
          showToast(`Zelle ${selectedVowelId} @ ${pitchNote} hat bereits 3 Gold-Takes (altes in Vokal-Map löschen).`, 'warn', 4500);
          return;
        }

        const savedBlob = await putBlob({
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
            vowelId: selectedVowelId,
            pitchNote,
            tag: goldTag || 'Gold-Take',
            starred: existing.length === 0,
            ringRatioDb: clip.metrics.ringRatioDb,
            centroidHz: clip.metrics.centroidHz,
            medianPitchHz: clip.metrics.medianPitchHz,
            ltasBandsDb: clip.metrics.ltasBandsDb,
            durationSec: Math.round(clip.durationSec * 10) / 10,
          },
          files: [savedBlob.id],
        });
        appState.emit('gold:saved', { person: p.id, vowelId: selectedVowelId, pitchNote });

        showToast(`Gold-Take gespeichert (${pitchNote}, Ring ${clip.metrics.ringRatioDb} dB) → Vokal-Map`, 'ok', 3800);
        if (navigate && false) navigate('vokalmap');
      });
    };

    const onFrame = (f) => {
      const noteEl = container.querySelector('#live-note');
      if (!noteEl) return;

      if (f.hz > 0 && f.confidence >= 0.55) {
        lastValidNote = f.note;
        noteEl.textContent = f.note;
        const centsEl = container.querySelector('#live-cents');
        if (centsEl) centsEl.textContent = `${f.cents >= 0 ? '+' : ''}${f.cents} ct`;
        const fitEl = container.querySelector('#live-fit');
        const fits = Math.abs(f.cents) <= PITCH_TOLERANCE_CENTS;
        if (fitEl) {
          fitEl.textContent = fits ? 'passt ✓' : (f.cents > 0 ? 'etwas hoch' : 'etwas tief');
          fitEl.className = `badge ${fits ? 'badge-ok' : 'badge-warn'}`;
        }
        const needle = container.querySelector('#live-needle');
        if (needle) {
          const clamped = Math.max(-50, Math.min(50, f.cents));
          needle.style.left = `${50 + clamped}%`;
        }
      } else {
        noteEl.textContent = '–';
        const fitEl = container.querySelector('#live-fit');
        if (fitEl) {
          fitEl.textContent = 'Leise';
          fitEl.className = 'badge';
        }
      }

      if (f.ringRatioDb != null) {
        const ringEl = container.querySelector('#live-ring');
        if (ringEl) ringEl.textContent = `${f.ringRatioDb.toFixed(1)} dB`;
        const fillEl = container.querySelector('#live-ring-fill');
        if (fillEl) fillEl.style.width = `${ringToPct(f.ringRatioDb)}%`;
      }
      if (f.centroidHz != null) {
        const cEl = container.querySelector('#live-centroid');
        if (cEl) cEl.textContent = `${Math.round(f.centroidHz)} Hz`;
      }
    };

    render();
    const unsubFrame = audioEngine.onFrame(onFrame);
    const unsubPerson = appState.on('person:change', render);
    return () => {
      unsubFrame();
      unsubPerson();
      droneBar?.destroy();
    };
  },
};
