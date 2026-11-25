// M-C: Tagesform-Log + Verlauf/Chart + Wochen-Auswertung (KI, thinkingLevel HIGH).

import { appState } from '../../core/state.js';
import { audioEngine } from '../../core/audio/engine.js';
import { putRecord, listRecords, putBlob, getBlob, deleteRecord } from '../../core/storage.js';
import { aiClient, blobToAudioPart } from '../../core/ai.js';
import { getTodayAmpelSummary } from '../ampel/index.js';
import { esc, formatDateShort, playAudioBlob, showToast } from '../../core/ui.js';

export const logModule = {
  id: 'log',
  code: 'M-C',
  title: 'Tagesform-Log',
  shortTitle: 'Log',
  icon: '📓',
  group: 'evening',

  async mount(container) {
    let freshness = 4;
    let voiceRec = null;
    let recordingVoice = false;
    let voiceCountdown = 20;
    let voiceTimer = null;
    let aiBusy = false;

    const drawChart = (canvas, logs) => {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#0b1218';
      ctx.fillRect(0, 0, w, h);

      const recent = [...logs].slice(0, 14).reverse();
      if (recent.length === 0) {
        ctx.fillStyle = '#93a8b8';
        ctx.font = '12px system-ui';
        ctx.fillText('Noch keine Einträge für das Diagramm.', 16, h / 2);
        return;
      }

      const padL = 28;
      const padR = 14;
      const padT = 16;
      const padB = 22;
      const pw = w - padL - padR;
      const ph = h - padT - padB;
      const maxMin = Math.max(40, ...recent.map((r) => Number(r.values?.singMinutes || 0)));

      // Bars for sing time
      const barW = Math.max(8, Math.min(24, (pw / recent.length) * 0.55));
      recent.forEach((r, i) => {
        const x = padL + ((i + 0.5) / recent.length) * pw;
        const mins = Number(r.values?.singMinutes || 0);
        const bh = (mins / maxMin) * ph;
        ctx.fillStyle = 'rgba(20, 184, 166, 0.28)';
        ctx.fillRect(x - barW / 2, padT + ph - bh, barW, bh);
      });

      // Line for freshness (1..5)
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      recent.forEach((r, i) => {
        const x = padL + ((i + 0.5) / recent.length) * pw;
        const f = Number(r.values?.freshness || 3);
        const y = padT + (1 - (f - 1) / 4) * ph;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      recent.forEach((r, i) => {
        const x = padL + ((i + 0.5) / recent.length) * pw;
        const f = Number(r.values?.freshness || 3);
        const y = padT + (1 - (f - 1) / 4) * ph;
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#93a8b8';
        ctx.font = '10px system-ui';
        const d = new Date(r.timestamp);
        ctx.fillText(`${d.getDate()}.${d.getMonth() + 1}`, x - 10, h - 6);
      });

      ctx.fillStyle = '#93a8b8';
      ctx.font = '10px system-ui';
      ctx.fillText('5', 8, padT + 6);
      ctx.fillText('1', 8, padT + ph);
    };

    const render = async () => {
      const p = appState.person;
      const ampel = await getTodayAmpelSummary(p.id);
      const logs = await listRecords({ person: p.id, type: 'evening_log' });
      const weeklyReports = await listRecords({ person: p.id, type: 'weekly_analysis' });
      const latestWeekly = weeklyReports[0] || null;

      container.innerHTML = `
        <h2 class="section-title">Tagesform-Log (${esc(p.name)})</h2>

        <div class="card stack">
          <h3>Abend abschließen</h3>
          <div class="small muted">Stimmfrische am Ende (1 = müde, 5 = topfrisch)</div>
          <div class="row-gap" id="freshness-btns">
            ${[1, 2, 3, 4, 5].map((n) => `
              <button class="btn ${freshness === n ? 'btn-gold' : ''}" data-fresh="${n}" type="button" style="flex:1;min-width:48px;">${n}</button>
            `).join('')}
          </div>

          <div class="grid-3">
            <label class="field">Singzeit (Min)
              <input type="number" step="0.5" id="log-sing-min" value="${ampel.eval.totalSingMin || 0}">
            </label>
            <label class="field">Pausen (Anz.)
              <input type="number" min="0" id="log-pause-cnt" value="${ampel.eval.resetCount || 0}">
            </label>
            <label class="field">Ø Pause (Min)
              <input type="number" min="0" id="log-pause-min" value="5">
            </label>
          </div>

          <label class="field">Kurze Notiz (optional)
            <textarea id="log-note" placeholder="Was lief gut? Wo wurde es eng?"></textarea>
          </label>

          <div class="row-between">
            <button class="btn ${recordingVoice ? 'btn-danger' : 'btn-ghost'}" id="btn-voice-memo" type="button">
              ${recordingVoice ? `Stopp (${voiceCountdown} s)` : (voiceRec ? 'Sprachnotiz neu (20 s)' : '🎙 Sprachnotiz (max 20 s)')}
            </button>
            ${voiceRec ? `<button class="btn btn-sm btn-ghost" id="btn-voice-play" type="button">▶ Anhören</button>` : ''}
          </div>

          <button class="btn btn-primary btn-block" id="btn-save-log" type="button">Tagesform speichern</button>
        </div>

        <div class="card stack">
          <div class="row-between">
            <h3>Verlauf &amp; Wochen-Auswertung</h3>
            <span class="muted tiny">Orange: Frische · Türkis: Min</span>
          </div>
          <canvas id="log-chart" class="chart-canvas" width="350" height="150"></canvas>
          <button class="btn btn-gold btn-block" id="btn-weekly-ai" type="button" ${aiBusy ? 'disabled' : ''}>
            ${aiBusy ? 'Analysiere 7–14 Tage …' : '✨ Wochen-Auswertung (KI)'}
          </button>
          ${latestWeekly ? renderWeeklyHtml(latestWeekly) : ''}
        </div>

        <div class="card">
          <h3>Letzte Einträge (${logs.length})</h3>
          ${logs.length === 0 ? '<p class="muted small">Noch keine Abend-Logs gespeichert.</p>' : ''}
          ${logs.slice(0, 14).map((l) => `
            <div class="list-item stack" style="gap:4px;">
              <div class="row-between">
                <div>
                  <span class="badge badge-accent">Frische ${l.values.freshness}/5</span>
                  <strong class="small">${l.values.singMinutes} Min</strong>
                  <span class="muted tiny">· ${l.values.pauseCount} Pausen (${l.values.pauseMinutes} Min)</span>
                </div>
                <span class="muted tiny">${formatDateShort(l.timestamp)}</span>
              </div>
              ${l.values.note ? `<div class="small">${esc(l.values.note)}</div>` : ''}
              <div class="row-gap">
                ${l.files?.[0] ? `<button class="btn btn-sm btn-ghost" data-play-blob="${esc(l.files[0])}" type="button">▶ Sprachnotiz</button>` : ''}
                <button class="btn btn-sm btn-ghost" data-del-log="${esc(l.id)}" type="button">Löschen</button>
              </div>
            </div>
          `).join('')}
        </div>
      `;

      drawChart(container.querySelector('#log-chart'), logs);

      container.querySelector('#freshness-btns')?.addEventListener('click', (e) => {
        const b = e.target.closest('[data-fresh]');
        if (!b) return;
        freshness = Number(b.dataset.fresh);
        render();
      });

      container.querySelector('#btn-voice-memo')?.addEventListener('click', async () => {
        if (recordingVoice) {
          clearInterval(voiceTimer);
          recordingVoice = false;
          voiceRec = audioEngine.stopRecording();
          showToast(`Sprachnotiz aufgenommen (${voiceRec.durationSec.toFixed(1)} s).`, 'ok');
          render();
          return;
        }
        try {
          if (!audioEngine.running) await audioEngine.start();
          voiceCountdown = 20;
          recordingVoice = true;
          audioEngine.startRecording({
            maxSeconds: 20,
            preRollSeconds: 0.2,
            onAutoStop: (res) => {
              clearInterval(voiceTimer);
              recordingVoice = false;
              voiceRec = res;
              showToast('20 s erreicht – Sprachnotiz bereit.', 'ok');
              render();
            },
          });
          voiceTimer = setInterval(() => {
            voiceCountdown = Math.max(0, voiceCountdown - 1);
            const btn = container.querySelector('#btn-voice-memo');
            if (btn) btn.textContent = `Stopp (${voiceCountdown} s)`;
          }, 1000);
          render();
        } catch (err) {
          showToast(err.message, 'err');
        }
      });

      container.querySelector('#btn-voice-play')?.addEventListener('click', () => {
        if (voiceRec?.wavBlob) playAudioBlob(voiceRec.wavBlob);
      });

      container.querySelector('#btn-save-log')?.addEventListener('click', async () => {
        const files = [];
        if (voiceRec) {
          const saved = await putBlob({
            person: p.id,
            blob: voiceRec.wavBlob,
            blob16: voiceRec.wav16Blob,
            sampleRate: voiceRec.sampleRate,
            durationSec: voiceRec.durationSec,
          });
          files.push(saved.id);
        }
        await putRecord({
          person: p.id,
          type: 'evening_log',
          module: 'M-C',
          values: {
            freshness,
            singMinutes: parseFloat(container.querySelector('#log-sing-min').value) || 0,
            pauseCount: parseInt(container.querySelector('#log-pause-cnt').value, 10) || 0,
            pauseMinutes: parseInt(container.querySelector('#log-pause-min').value, 10) || 0,
            note: container.querySelector('#log-note').value.trim(),
          },
          files,
        });
        voiceRec = null;
        showToast('Tagesform gespeichert.', 'ok');
        render();
      });

      container.querySelector('#btn-weekly-ai')?.addEventListener('click', async () => {
        const cutoff = Date.now() - 14 * 86400 * 1000;
        const recentLogs = logs.filter((l) => new Date(l.timestamp).getTime() >= cutoff);
        if (recentLogs.length === 0) {
          showToast('Mindestens 1 Eintrag aus den letzten 14 Tagen nötig.', 'warn');
          return;
        }
        aiBusy = true;
        render();
        try {
          const audioParts = [];
          const blobIds = [];
          for (const l of recentLogs) {
            if (audioParts.length >= 5) break;
            const bid = l.files?.[0];
            if (!bid) continue;
            const entry = await getBlob(bid);
            const b = entry?.blob16 || entry?.blob;
            if (b) {
              audioParts.push(await blobToAudioPart(b));
              blobIds.push(bid);
            }
          }
          const payload = {
            person: p.name,
            zeitraum_tage: 14,
            aktuelle_reset_regel: appState.resetRule,
            logs: recentLogs.map((l) => ({
              datum: l.timestamp,
              stimmfrische: l.values.freshness,
              singzeit_min: l.values.singMinutes,
              pausen_anzahl: l.values.pauseCount,
              pausen_min: l.values.pauseMinutes,
              notiz: l.values.note,
              hat_sprachnotiz: Boolean(l.files?.[0]),
            })),
          };
          const weeklyRec = await putRecord({
            person: p.id,
            type: 'weekly_analysis',
            module: 'M-C',
            values: { logCount: recentLogs.length, audioCount: audioParts.length },
          });
          const res = await aiClient.invoke({
            taskType: 'weekly_analysis',
            variableText: `Daten (JSON):\n${JSON.stringify(payload, null, 2)}`,
            audioParts,
            thinkingLevel: 'HIGH',
            maxOutputTokens: 16384,
            personId: p.id,
            recordId: weeklyRec.id,
            blobIds,
          });
          if (res.queued) {
            showToast(res.message, 'warn');
          } else {
            showToast(`Wochen-Auswertung fertig ($${res.usage.costUsd.toFixed(4)}).`, 'ok');
          }
        } catch (err) {
          showToast(err.message, 'err', 4500);
        } finally {
          aiBusy = false;
          render();
        }
      });

      container.querySelectorAll('[data-play-blob]').forEach((b) => {
        b.addEventListener('click', async () => {
          const entry = await getBlob(b.dataset.playBlob);
          if (entry?.blob) playAudioBlob(entry.blob);
        });
      });

      container.querySelectorAll('[data-del-log]').forEach((b) => {
        b.addEventListener('click', async () => {
          await deleteRecord(b.dataset.delLog);
          render();
        });
      });
    };

    await render();
    const unsubPerson = appState.on('person:change', render);
    return () => {
      clearInterval(voiceTimer);
      unsubPerson();
    };
  },
};

function renderWeeklyHtml(rec) {
  const fb = rec.ai_feedback;
  if (!fb) return '<div class="muted small">Wochen-Auswertung in Warteschlange (offline).</div>';
  return `
    <div class="ai-box stack" style="gap:6px;">
      <div class="row-between">
        <strong>Wochen-Auswertung (${formatDateShort(rec.timestamp)})</strong>
        ${fb._meta ? `<span class="muted tiny">$${Number(fb._meta.costUsd || 0).toFixed(4)}</span>` : ''}
      </div>
      <p><strong>Fazit:</strong> ${esc(fb.ein_satz_fazit)}</p>
      <p><strong>Muster:</strong> ${(fb.muster || []).map(esc).join(' · ')}</p>
      <p><strong>Was trägt:</strong> ${(fb.was_traegt || []).map(esc).join(' · ')}</p>
      <p><strong>Was belastet:</strong> ${(fb.was_belastet || []).map(esc).join(' · ')}</p>
      <p><strong>Regel-Vorschlag:</strong> ${esc(fb.vorschlag_regel)}</p>
    </div>
  `;
}
