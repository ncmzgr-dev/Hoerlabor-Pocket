// Settings, Mikro-Check, Storage/Persistence, Export/Import, and Gemini AI Cost Center.

import { GEMINI_MODELS } from '../../core/constants.js';
import { appState } from '../../core/state.js';
import { audioEngine } from '../../core/audio/engine.js';
import { getStorageInfo, listAiQueue } from '../../core/storage.js';
import { exportPersonZip, importPackageFile } from '../../core/export.js';
import { aiClient } from '../../core/ai.js';
import { esc, formatBytes, formatDateShort, renderMicCheckHtml, showToast } from '../../core/ui.js';

export const settingsModule = {
  id: 'settings',
  code: 'core',
  title: 'Einstellungen',
  shortTitle: 'Setup',
  icon: '⚙',
  group: 'system',
  hiddenFromNav: true,

  async mount(container, { navigate } = {}) {
    const render = async () => {
      const g = appState.global;
      const p = appState.person;
      const storage = await getStorageInfo();
      const costStats = await aiClient.getAllCostStats();
      const queue = await listAiQueue();
      const daysAgo = appState.daysSinceLastExport();

      container.innerHTML = `
        <h2 class="section-title">Einstellungen (${esc(p.name)})</h2>

        <div id="settings-mic-wrap">
          ${renderMicCheckHtml(audioEngine.micCheck)}
        </div>
        <div class="row-gap" style="margin-bottom:12px;">
          <button class="btn btn-primary" id="btn-mic-test" type="button">
            ${audioEngine.running ? 'Mikro stoppen' : 'Mikro testen'}
          </button>
          <span class="muted small">Prüft Echo-, Rausch- &amp; Auto-Gain-Filter.</span>
        </div>

        <div class="card stack">
          <h3>Profil: ${esc(p.name)}</h3>
          <div class="grid-2">
            <label class="field">Bequeme Tiefe
              <input type="text" id="p-comf-low" value="${esc(p.comfortableLow)}">
            </label>
            <label class="field">Bequeme Höhe
              <input type="text" id="p-comf-high" value="${esc(p.comfortableHigh)}">
            </label>
            <label class="field">Fokusbereich tief
              <input type="text" id="p-focus-low" value="${esc(p.focusLow)}">
            </label>
            <label class="field">Fokusbereich hoch
              <input type="text" id="p-focus-high" value="${esc(p.focusHigh)}">
            </label>
            <label class="field">Referenzton (Check)
              <input type="text" id="p-ref-note" value="${esc(p.referenceNote)}">
            </label>
            <label class="field">Ring-Baseline (dB)
              <input type="number" step="0.5" id="p-ring-base" value="${esc(p.ringBaselineDb)}">
            </label>
          </div>
          <button class="btn btn-primary" id="btn-save-person" type="button">Profil speichern</button>
        </div>

        <div class="card stack">
          <h3>Audio &amp; Kalibrierung (Gerät)</h3>
          <div class="grid-2">
            <label class="field">Ring-Band ab (Hz)
              <input type="number" step="50" id="g-ring-lo" value="${esc(g.ringBandLow)}">
            </label>
            <label class="field">Ring-Band bis (Hz)
              <input type="number" step="50" id="g-ring-hi" value="${esc(g.ringBandHigh)}">
            </label>
            <label class="field">Glättung (ms)
              <input type="number" step="50" min="150" max="1000" id="g-smooth" value="${esc(g.smoothingMs)}">
            </label>
            <label class="field">Kalibrier-Offset (dB)
              <input type="number" step="0.5" id="g-cal" value="${esc(g.calibrationOffsetDb)}">
            </label>
          </div>
          <p class="muted tiny">Offset: Gleichen Vokal gleichzeitig in Handy und Desktop-Warmup-Trainer singen oder den Assistenten nutzen.</p>
          <div class="grid-2">
            <button class="btn btn-primary" id="btn-save-audio" type="button">Audio speichern</button>
            <button class="btn btn-ghost" id="btn-open-diagnose" type="button">🔧 Diagnose &amp; Kalibrierung</button>
          </div>
        </div>

        <div class="card stack">
          <div class="row-between">
            <h3>Gemini KI &amp; Kosten</h3>
            <span class="badge ${g.aiEnabled ? 'badge-ok' : ''}">${g.aiEnabled ? 'Aktiv' : 'Aus'}</span>
          </div>
          <label class="row-gap small">
            <input type="checkbox" id="g-ai-on" ${g.aiEnabled ? 'checked' : ''} style="width:22px;height:22px;">
            <span>KI-Funktionen aktivieren</span>
          </label>
          <label class="field">Modell
            <select id="g-ai-model">
              ${Object.values(GEMINI_MODELS).map((m) => `
                <option value="${esc(m.id)}" ${g.aiModel === m.id ? 'selected' : ''}>${esc(m.label)}</option>
              `).join('')}
            </select>
          </label>
          <label class="field">Gemini API-Key (nur lokal auf diesem Gerät)
            <input type="password" id="g-api-key" autocomplete="off" placeholder="AIza…" value="${esc(g.apiKey)}">
          </label>
          <label class="field">Tageslimit (USD / Tag)
            <input type="number" step="0.1" min="0.1" max="20" id="g-cost-cap" value="${esc(g.dailyCostCapUsd)}">
          </label>
          <div class="row-between small">
            <span>Heute: <strong>$${costStats.todayUsd.toFixed(4)}</strong> (${costStats.todayCalls} Aufrufe)</span>
            <span>Gesamt: <strong>$${costStats.totalUsd.toFixed(4)}</strong></span>
          </div>
          ${queue.length > 0 ? `
            <div class="row-between small">
              <span class="badge badge-warn">${queue.length} offline in Warteschlange</span>
              <button class="btn btn-sm btn-gold" id="btn-flush-queue" type="button">Jetzt senden</button>
            </div>
          ` : ''}
          <button class="btn btn-primary" id="btn-save-ai" type="button">KI-Einstellungen speichern</button>
        </div>

        <div class="card stack">
          <h3>Speicher &amp; Datensicherung</h3>
          <div class="row-between small">
            <span>Persistenter Speicher:</span>
            <span class="badge ${storage.persisted ? 'badge-ok' : 'badge-warn'}">${storage.persisted ? 'Geschützt ✓' : 'Nicht dauerhaft'}</span>
          </div>
          <div class="row-between small">
            <span>Belegt:</span>
            <span>${formatBytes(storage.usageBytes)} ${storage.quotaBytes ? `/ ${formatBytes(storage.quotaBytes)}` : ''}</span>
          </div>
          <div class="row-between small">
            <span>Letzter Export:</span>
            <span>${g.lastExportAt ? `${formatDateShort(g.lastExportAt)} (${daysAgo} d)` : 'Noch keiner'}</span>
          </div>
          <div class="grid-2">
            <button class="btn btn-gold" id="btn-export-zip" type="button">ZIP exportieren</button>
            <label class="btn btn-ghost" style="cursor:pointer;">
              Paket / JSON importieren
              <input type="file" id="inp-import-json" accept=".json,.zip,application/json,application/zip" style="display:none;">
            </label>
          </div>
          <p class="muted tiny">Exportiert Daten &amp; Audios für ${esc(p.name)} als ZIP (ohne API-Key). Import unterstützt Loop-Pakete (ZIP/JSON), Backups, Routinen, Reset-Regel, A5-Karten &amp; Vokal-Map.</p>
        </div>
      `;

      container.querySelector('#btn-mic-test')?.addEventListener('click', async () => {
        try {
          if (audioEngine.running) {
            await audioEngine.stop();
          } else {
            await audioEngine.start();
          }
          render();
        } catch (err) {
          showToast(err.message, 'err');
          render();
        }
      });

      container.querySelector('#btn-save-person')?.addEventListener('click', async () => {
        await appState.updatePerson({
          comfortableLow: container.querySelector('#p-comf-low').value.trim() || p.comfortableLow,
          comfortableHigh: container.querySelector('#p-comf-high').value.trim() || p.comfortableHigh,
          focusLow: container.querySelector('#p-focus-low').value.trim() || p.focusLow,
          focusHigh: container.querySelector('#p-focus-high').value.trim() || p.focusHigh,
          referenceNote: container.querySelector('#p-ref-note').value.trim() || p.referenceNote,
          ringBaselineDb: parseFloat(container.querySelector('#p-ring-base').value) || -18,
        });
        showToast(`Profil ${p.name} gespeichert.`, 'ok');
      });

      container.querySelector('#btn-save-audio')?.addEventListener('click', async () => {
        await appState.updateGlobal({
          ringBandLow: parseInt(container.querySelector('#g-ring-lo').value, 10) || 2800,
          ringBandHigh: parseInt(container.querySelector('#g-ring-hi').value, 10) || 3400,
          smoothingMs: parseInt(container.querySelector('#g-smooth').value, 10) || 400,
          calibrationOffsetDb: parseFloat(container.querySelector('#g-cal').value) || 0,
        });
        showToast('Audio-Einstellungen gespeichert.', 'ok');
      });

      container.querySelector('#btn-open-diagnose')?.addEventListener('click', () => {
        if (navigate) navigate('diagnose');
      });

      container.querySelector('#btn-save-ai')?.addEventListener('click', async () => {
        await appState.updateGlobal({
          aiEnabled: container.querySelector('#g-ai-on').checked,
          aiModel: container.querySelector('#g-ai-model').value,
          apiKey: container.querySelector('#g-api-key').value.trim(),
          dailyCostCapUsd: parseFloat(container.querySelector('#g-cost-cap').value) || 1.0,
        });
        showToast('KI-Einstellungen lokal gespeichert.', 'ok');
        render();
      });

      container.querySelector('#btn-flush-queue')?.addEventListener('click', async () => {
        showToast('Sende Warteschlange …', 'info');
        const res = await aiClient.flushQueue();
        showToast(`Gesendet: ${res.sent}/${res.total}`, res.failed ? 'warn' : 'ok');
        render();
      });

      container.querySelector('#btn-export-zip')?.addEventListener('click', async () => {
        try {
          const res = await exportPersonZip(appState.activePersonId);
          showToast(`Exportiert: ${res.filename} (${res.itemCount} Einträge)`, 'ok');
          render();
        } catch (err) {
          showToast(`Export-Fehler: ${err.message}`, 'err');
        }
      });

      container.querySelector('#inp-import-json')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const res = await importPackageFile(file, appState.activePersonId);
        showToast(res.message, res.ok ? 'ok' : 'warn', 4200);
        e.target.value = '';
      });
    };

    await render();
    const unsubStatus = audioEngine.onStatus(() => {
      const wrap = container.querySelector('#settings-mic-wrap');
      if (wrap) wrap.innerHTML = renderMicCheckHtml(audioEngine.micCheck);
    });
    const unsubPerson = appState.on('person:change', render);
    return () => {
      unsubStatus();
      unsubPerson();
    };
  },
};
