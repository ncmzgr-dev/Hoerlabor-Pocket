// Diagnose & Kalibrier-Assistent (module: 'diagnose', group: 'system', hiddenFromNav: true)
// Live audio/PWA status, 5-click round-trip latency test -> kv `device:latencyMs`,
// guided ring-offset calibration wizard vs. desktop Warmup Trainer, and copyable report.

import { APP_VERSION } from '../../core/constants.js';
import { appState } from '../../core/state.js';
import { audioEngine } from '../../core/audio/engine.js';
import { drone } from '../../core/audio/drone.js';
import { median } from '../../core/audio/dsp.js';
import { getStorageInfo, kvGet, kvSet } from '../../core/storage.js';
import { aiClient } from '../../core/ai.js';
import { esc, formatBytes, renderMicCheckHtml, showToast } from '../../core/ui.js';
import {
  computeRingCalibrationOffset,
  detectLatencyClicksMs,
} from './logic.js';

function scheduleDiagnosticClick(ctx, whenSec) {
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = 'square';
  osc.frequency.setValueAtTime(2400, whenSec);
  g.gain.setValueAtTime(0.0001, whenSec);
  g.gain.linearRampToValueAtTime(0.45, whenSec + 0.0015);
  g.gain.exponentialRampToValueAtTime(0.0001, whenSec + 0.014);
  osc.connect(g);
  g.connect(ctx.destination);
  osc.start(whenSec);
  osc.stop(whenSec + 0.02);
}

export const diagnoseModule = {
  id: 'diagnose',
  code: 'core',
  title: 'Diagnose & Kalibrierung',
  shortTitle: 'Diagnose',
  icon: '🔧',
  group: 'system',
  hiddenFromNav: true,

  async mount(container, { navigate } = {}) {
    let unmounted = false;
    let latencyBusy = false;
    let lastLatencyRes = null;

    let calBusy = false;
    let calCountdown = 0;
    let calPhoneRawDb = null;
    let calDesktopInput = '';
    let calSamples = [];
    let calTimer = null;

    const getSwStatus = async () => {
      if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return 'Nicht unterstützt';
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg) return 'Nicht registriert';
        if (reg.active) return 'Aktiv ✓';
        if (reg.installing) return 'Installiert …';
        return 'Bereit';
      } catch {
        return 'Unbekannt';
      }
    };

    const buildReportText = async () => {
      const g = appState.global;
      const p = appState.person;
      const storage = await getStorageInfo();
      const costStats = await aiClient.getAllCostStats();
      const savedLat = Number(await kvGet('device:latencyMs', 0)) || 0;
      const swState = await getSwStatus();
      const s = audioEngine.micCheck?.settings || {};
      const latInfo = audioEngine.getLatencyInfo();

      return [
        `Hörlabor Pocket Diagnose (v${APP_VERSION})`,
        `Zeit: ${new Date().toISOString()}`,
        `Person: ${p.name} (Referenzton ${p.referenceNote}, Fokus ${p.focusLow}–${p.focusHigh})`,
        `Mikro-Check: ${audioEngine.micCheck?.status || 'untested'} | EC=${String(s.echoCancellation ?? 'n/a')} NS=${String(s.noiseSuppression ?? 'n/a')} AGC=${String(s.autoGainControl ?? 'n/a')}`,
        `Audio: sampleRate=${audioEngine.sampleRate} Hz | baseLatency=${latInfo.baseLatencyMs ?? 'n/a'} ms | outputLatency=${latInfo.outputLatencyMs ?? 'n/a'} ms`,
        `Round-Trip-Latenz (gespeichert): ${savedLat} ms`,
        `Kalibrier-Offset: ${g.calibrationOffsetDb} dB | Ring-Band: ${g.ringBandLow}–${g.ringBandHigh} Hz`,
        `Speicher: persisted=${storage.persisted} | belegt=${formatBytes(storage.usageBytes)} / ${formatBytes(storage.quotaBytes)}`,
        `Service Worker: ${swState}`,
        `KI: Key vorhanden=${Boolean((g.apiKey || '').trim()) ? 'Ja' : 'Nein'} | Modell=${g.aiModel} | Kosten heute=$${costStats.todayUsd.toFixed(4)} (${costStats.todayCalls} Calls)`,
      ].join('\n');
    };

    const render = async () => {
      if (unmounted) return;
      const g = appState.global;
      const p = appState.person;
      const storage = await getStorageInfo();
      const costStats = await aiClient.getAllCostStats();
      const savedLatencyMs = Number(await kvGet('device:latencyMs', 0)) || 0;
      const swState = await getSwStatus();
      const latInfo = audioEngine.getLatencyInfo();
      const hasKey = Boolean((g.apiKey || '').trim());
      const previewOffset = (calPhoneRawDb != null && calDesktopInput !== '' && Number.isFinite(Number(calDesktopInput)))
        ? computeRingCalibrationOffset(Number(calDesktopInput), calPhoneRawDb)
        : null;

      container.innerHTML = `
        <div class="row-between" style="margin-bottom:8px;">
          <h2 class="section-title" style="margin:0;">Diagnose &amp; Kalibrierung</h2>
          <button class="btn btn-sm btn-ghost" id="btn-diag-settings" type="button">⚙ Setup</button>
        </div>

        <div id="diag-mic-wrap">${renderMicCheckHtml(audioEngine.micCheck)}</div>

        <div class="card stack" style="gap:6px;">
          <div class="row-between">
            <h3>Systemstatus</h3>
            <button class="btn btn-sm btn-primary" id="btn-diag-mic" type="button">${audioEngine.running ? 'Mikro stoppen' : 'Mikro prüfen'}</button>
          </div>
          <div class="row-between small"><span>App-Version / SW:</span><strong>v${esc(APP_VERSION)} · ${esc(swState)}</strong></div>
          <div class="row-between small"><span>Sample-Rate:</span><strong>${audioEngine.sampleRate} Hz</strong></div>
          <div class="row-between small"><span>AudioContext Latenz (Basis / Ausgabe):</span><strong>${latInfo.baseLatencyMs != null ? `${latInfo.baseLatencyMs} ms` : '–'} / ${latInfo.outputLatencyMs != null ? `${latInfo.outputLatencyMs} ms` : '–'}</strong></div>
          <div class="row-between small"><span>Speicher (persistent):</span><strong>${storage.persisted ? 'Ja ✓' : 'Nein ⚠'} · ${formatBytes(storage.usageBytes)}</strong></div>
          <div class="row-between small"><span>Gemini API-Key hinterlegt:</span><span class="badge ${hasKey ? 'badge-ok' : ''}">${hasKey ? 'Ja ✓' : 'Nein'}</span></div>
          <div class="row-between small"><span>KI-Kosten heute:</span><strong>$${costStats.todayUsd.toFixed(4)} (${costStats.todayCalls} Aufrufe)</strong></div>
          <button class="btn btn-ghost btn-sm" id="btn-diag-copy" type="button">📋 Diagnose kopieren</button>
        </div>

        <div class="card stack" style="gap:8px;">
          <div class="row-between">
            <h3>Round-Trip-Latenztest</h3>
            <span class="badge badge-accent" id="diag-lat-badge">${savedLatencyMs} ms gespeichert</span>
          </div>
          <p class="small muted" style="margin:0;">Spielt 5 kurze Klicks ab und misst die Verzögerung bis zum Mikrofon. Der Looper gleicht diesen Wert automatisch aus.</p>
          <button class="btn btn-primary" id="btn-lat-test" type="button" ${latencyBusy ? 'disabled' : ''}>
            ${latencyBusy ? 'Messe 5 Klicks …' : '▶ 5-Klick-Latenztest starten'}
          </button>
          ${lastLatencyRes ? `
            <div class="small ${lastLatencyRes.reliable ? 'badge-ok' : 'badge-warn'}" style="padding:8px;border-radius:10px;">
              Erkannt: ${lastLatencyRes.detectedCount}/${lastLatencyRes.totalClicks} Klicks
              ${lastLatencyRes.medianMs != null ? ` · Median: <strong>${lastLatencyRes.medianMs} ms</strong> (${lastLatencyRes.delaysMs.join(', ')} ms)` : ' · Zu leise – Lautstärke etwas erhöhen und erneut testen.'}
            </div>
          ` : ''}
          <div class="row-gap">
            <label class="field" style="flex:1;">Manuell anpassen (ms)
              <input type="number" id="inp-lat-manual" min="0" max="500" step="5" value="${savedLatencyMs}">
            </label>
            <button class="btn btn-sm btn-ghost" id="btn-lat-save" type="button" style="align-self:flex-end;">Speichern</button>
            <button class="btn btn-sm btn-ghost" id="btn-lat-reset" type="button" style="align-self:flex-end;">0 ms</button>
          </div>
        </div>

        <div class="card stack" style="gap:8px;">
          <div class="row-between">
            <h3>Ring-Kalibrier-Assistent</h3>
            <span class="badge badge-accent">Offset: ${g.calibrationOffsetDb >= 0 ? '+' : ''}${g.calibrationOffsetDb} dB</span>
          </div>
          <ol class="small muted" style="margin:0;padding-left:18px;">
            <li>Desktop <strong>Warmup Trainer</strong> am Mini-PC starten (Abstand ca. 30–40 cm).</li>
            <li>Unten starten und 5 s gleichmäßig einen Vokal („ä“ oder „a“) auf <strong>${esc(p.referenceNote)}</strong> halten.</li>
            <li>Den angezeigten Desktop-Ring-Wert (dB) unten eintragen und speichern.</li>
          </ol>

          <button class="btn btn-gold" id="btn-cal-measure" type="button" ${calBusy ? 'disabled' : ''}>
            ${calBusy ? `Messe auf ${esc(p.referenceNote)} … (${calCountdown} s)` : `🎙 5 s auf ${esc(p.referenceNote)} messen`}
          </button>

          ${calPhoneRawDb != null ? `
            <div class="small">Handy-Rohwert (ohne Offset): <strong>${calPhoneRawDb.toFixed(1)} dB</strong></div>
          ` : ''}

          <div class="grid-2">
            <label class="field">Desktop-Wert (dB)
              <input type="number" step="0.1" id="inp-cal-desktop" placeholder="z. B. -14.0" value="${esc(calDesktopInput)}">
            </label>
            <div class="field">
              <span>Berechneter Offset</span>
              <div class="med-readout" style="font-size:1.25rem;padding-top:8px;" id="cal-offset-preview">
                ${previewOffset != null ? `${previewOffset >= 0 ? '+' : ''}${previewOffset.toFixed(1)} dB` : '–'}
              </div>
            </div>
          </div>

          <div class="grid-2">
            <button class="btn btn-primary btn-sm" id="btn-cal-apply" type="button" ${previewOffset == null ? 'disabled' : ''}>Offset speichern</button>
            <button class="btn btn-ghost btn-sm" id="btn-cal-reset" type="button">Zurücksetzen (0 dB)</button>
          </div>
        </div>
      `;

      container.querySelector('#btn-diag-settings')?.addEventListener('click', () => {
        if (navigate) navigate('settings');
      });

      container.querySelector('#btn-diag-mic')?.addEventListener('click', async () => {
        try {
          if (audioEngine.running) await audioEngine.stop();
          else await audioEngine.start();
          render();
        } catch (err) {
          showToast(err.message, 'err');
        }
      });

      container.querySelector('#btn-diag-copy')?.addEventListener('click', async () => {
        const text = await buildReportText();
        try {
          await navigator.clipboard.writeText(text);
          showToast('Diagnose in Zwischenablage kopiert ✓', 'ok');
        } catch {
          showToast('Diagnose erstellt (Zwischenablage blockiert).', 'info');
        }
      });

      container.querySelector('#btn-lat-test')?.addEventListener('click', async () => {
        latencyBusy = true;
        lastLatencyRes = null;
        render();
        try {
          if (!audioEngine.running) await audioEngine.start();
          const ctx = drone.ensureContext();
          if (ctx.state === 'suspended') await ctx.resume();
          const leadSec = 0.02;
          const clickTimesSec = [0.4, 1.0, 1.6, 2.2, 2.8];
          const actualClickTimesSec = clickTimesSec.map((t) => t + leadSec);
          audioEngine.startRecording({ maxSeconds: 3.6, preRollSeconds: 0 });
          const baseT = ctx.currentTime;
          for (const t of actualClickTimesSec) {
            scheduleDiagnosticClick(ctx, baseT + t);
          }
          await new Promise((r) => setTimeout(r, 3500));
          if (unmounted) {
            if (audioEngine.isRecording) audioEngine.stopRecording();
            return;
          }
          const clip = audioEngine.isRecording ? audioEngine.stopRecording() : null;
          if (clip?.pcm) {
            lastLatencyRes = detectLatencyClicksMs({
              pcm: clip.pcm,
              sampleRate: clip.sampleRate,
              clickTimesSec: actualClickTimesSec,
            });
            if (lastLatencyRes.medianMs != null) {
              await kvSet('device:latencyMs', lastLatencyRes.medianMs);
              showToast(`Latenz gemessen & gespeichert: ${lastLatencyRes.medianMs} ms`, 'ok');
            } else {
              showToast('Keine Klicks erkannt – Lautstärke erhöhen oder manuell setzen.', 'warn');
            }
          }
        } catch (err) {
          if (!unmounted) showToast(`Latenztest fehlgeschlagen: ${err.message}`, 'err');
        } finally {
          latencyBusy = false;
          if (!unmounted) render();
        }
      });

      container.querySelector('#btn-lat-save')?.addEventListener('click', async () => {
        const val = Math.max(0, Math.min(500, Math.round(Number(container.querySelector('#inp-lat-manual')?.value) || 0)));
        await kvSet('device:latencyMs', val);
        showToast(`Latenz gespeichert: ${val} ms`, 'ok');
        render();
      });

      container.querySelector('#btn-lat-reset')?.addEventListener('click', async () => {
        await kvSet('device:latencyMs', 0);
        showToast('Latenz auf 0 ms zurückgesetzt.', 'info');
        render();
      });

      container.querySelector('#btn-cal-measure')?.addEventListener('click', async () => {
        try {
          if (!audioEngine.running) await audioEngine.start();
          calBusy = true;
          calCountdown = 5;
          calSamples = [];
          drone.start(p.referenceNote);
          render();

          calTimer = setInterval(() => {
            calCountdown--;
            if (calCountdown <= 0) {
              clearInterval(calTimer);
              calTimer = null;
              calBusy = false;
              drone.stop();
              if (calSamples.length > 0) {
                calPhoneRawDb = Math.round(median(calSamples) * 10) / 10;
                showToast(`Handy-Rohwert: ${calPhoneRawDb.toFixed(1)} dB`, 'ok');
              } else {
                showToast('Zu leises Signal – bitte 5 s kräftig auf dem Referenzton singen.', 'warn');
              }
              render();
            } else {
              const btn = container.querySelector('#btn-cal-measure');
              if (btn) btn.textContent = `Messe auf ${p.referenceNote} … (${calCountdown} s)`;
            }
          }, 1000);
        } catch (err) {
          calBusy = false;
          showToast(err.message, 'err');
          render();
        }
      });

      container.querySelector('#inp-cal-desktop')?.addEventListener('input', (e) => {
        calDesktopInput = e.target.value;
        const off = (calPhoneRawDb != null && calDesktopInput !== '' && Number.isFinite(Number(calDesktopInput)))
          ? computeRingCalibrationOffset(Number(calDesktopInput), calPhoneRawDb)
          : null;
        const prev = container.querySelector('#cal-offset-preview');
        const applyBtn = container.querySelector('#btn-cal-apply');
        if (prev) prev.textContent = off != null ? `${off >= 0 ? '+' : ''}${off.toFixed(1)} dB` : '–';
        if (applyBtn) applyBtn.disabled = off == null;
      });

      container.querySelector('#btn-cal-apply')?.addEventListener('click', async () => {
        if (calPhoneRawDb == null || calDesktopInput === '') return;
        const offset = computeRingCalibrationOffset(Number(calDesktopInput), calPhoneRawDb);
        await appState.updateGlobal({ calibrationOffsetDb: offset });
        showToast(`Kalibrier-Offset gespeichert: ${offset >= 0 ? '+' : ''}${offset.toFixed(1)} dB`, 'ok');
        render();
      });

      container.querySelector('#btn-cal-reset')?.addEventListener('click', async () => {
        calPhoneRawDb = null;
        calDesktopInput = '';
        await appState.updateGlobal({ calibrationOffsetDb: 0 });
        showToast('Kalibrier-Offset auf 0 dB zurückgesetzt.', 'info');
        render();
      });
    };

    const unsubFrame = audioEngine.onFrame((f) => {
      if (!calBusy) return;
      if (f.rawRingRatioDb != null && Number.isFinite(f.rawRingRatioDb) && f.rms > 0.008) {
        // Subtract currently applied offset to get pure hardware raw ring value
        calSamples.push(f.rawRingRatioDb - (appState.global.calibrationOffsetDb || 0));
      }
    });

    const unsubStatus = audioEngine.onStatus(() => {
      const wrap = container.querySelector('#diag-mic-wrap');
      if (wrap) wrap.innerHTML = renderMicCheckHtml(audioEngine.micCheck);
    });
    const unsubPerson = appState.on('person:change', render);

    await render();

    return () => {
      unmounted = true;
      if (calTimer) clearInterval(calTimer);
      drone.stop();
      unsubFrame();
      unsubStatus();
      unsubPerson();
    };
  },
};
