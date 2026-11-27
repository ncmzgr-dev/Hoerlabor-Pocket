// M-B: Reset-Ampel for the karaoke evening (per person).
// Rule schema documented in data/reset_rule.json and importable via Settings.

import { appState } from '../../core/state.js';
import { putRecord, listRecords, deleteRecord } from '../../core/storage.js';
import { cueFeedback } from '../../core/audio/drone.js';
import { esc, formatDateShort, formatTimeSec, showToast } from '../../core/ui.js';

// Pure rule evaluator (exported for unit tests).
export function evaluateResetRule(eventsAsc, rule) {
  const r = {
    yellow_heavy_streak: 2,
    red_heavy_streak: 3,
    yellow_sing_minutes: 20,
    red_sing_minutes: 30,
    suggestion_yellow: 'Achtung: Als Nächstes lieber einen leichten Song oder kurzes Summen einbauen.',
    suggestion_red: 'Reset-Song: verstärktes Falsett oder leichter Song + 2 Min Reset-Routine',
    ...(rule || {}),
  };

  let heavyStreak = 0;
  let singMinSinceReset = 0;
  let totalSingMin = 0;
  let resetCount = 0;

  for (const ev of eventsAsc) {
    const kind = ev.values?.kind || ev.kind;
    const mins = Number(ev.values?.durationMin ?? ev.durationMin ?? 0);
    totalSingMin += mins;

    if (kind === 'reset') {
      heavyStreak = 0;
      singMinSinceReset = 0;
      resetCount++;
    } else if (kind === 'heavy') {
      heavyStreak++;
      singMinSinceReset += mins;
    } else {
      // light song breaks consecutive heavy streak, still adds sing time
      heavyStreak = 0;
      singMinSinceReset += mins;
    }
  }

  let status = 'green';
  let suggestion = 'Alles entspannt – Stimme im grünen Bereich.';
  if (heavyStreak >= r.red_heavy_streak || singMinSinceReset >= r.red_sing_minutes) {
    status = 'red';
    suggestion = r.suggestion_red || r.suggestion || 'Reset-Song: verstärktes Falsett oder leichter Song + 2 Min Reset-Routine';
  } else if (heavyStreak >= r.yellow_heavy_streak || singMinSinceReset >= r.yellow_sing_minutes) {
    status = 'yellow';
    suggestion = r.suggestion_yellow || 'Als Nächstes einen leichten Song oder kurzen Reset einplanen.';
  }

  return {
    status,
    heavyStreak,
    singMinSinceReset: Math.round(singMinSinceReset * 10) / 10,
    totalSingMin: Math.round(totalSingMin * 10) / 10,
    resetCount,
    suggestion,
  };
}

export async function getTodayAmpelSummary(personId) {
  const all = await listRecords({ person: personId, type: 'ampel_event' });
  // Consider last 14 hours as "current karaoke evening"
  const cutoff = Date.now() - 14 * 3600 * 1000;
  const evening = all
    .filter((e) => new Date(e.timestamp).getTime() >= cutoff)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  return {
    events: evening,
    eval: evaluateResetRule(evening, appState.resetRule),
  };
}

// Shared helper so Pausen-Spiele logs a reset identically to the Ampel reset button.
export async function logAmpelReset({ personId = appState.activePersonId, song = 'Pausen-Spiel', durationMin = 2.0 } = {}) {
  const rec = await putRecord({
    person: personId,
    type: 'ampel_event',
    module: 'M-B',
    values: { kind: 'reset', song, durationMin },
  });
  appState.emit('ampel:reset', { person: personId, song, durationMin, recordId: rec.id });
  const summary = await getTodayAmpelSummary(personId);
  appState.emit('ampel:level', { person: personId, status: summary.eval.status, eval: summary.eval });
  return { record: rec, summary };
}

export const ampelModule = {
  id: 'ampel',
  code: 'M-B',
  title: 'Reset-Ampel',
  shortTitle: 'Ampel',
  icon: '🚦',
  group: 'evening',

  async mount(container, { navigate } = {}) {
    let songRunning = false;
    let songStartMs = 0;
    let songElapsedSec = 0;
    let songTimer = null;
    let lastStatus = 'green';

    const render = async () => {
      const p = appState.person;
      const { events, eval: res } = await getTodayAmpelSummary(p.id);
      if (res.status !== lastStatus) {
        if (res.status === 'red') cueFeedback([140, 80, 140], 440);
        else if (res.status === 'yellow') cueFeedback(90, 620);
        else cueFeedback(40, 840);
        lastStatus = res.status;
        appState.emit('ampel:level', { person: p.id, status: res.status, eval: res });
      }

      const labelMap = { green: 'GRÜN', yellow: 'GELB', red: 'ROT' };
      const autoMin = Number(p.autoSingMinutesPerSong || 3.5);

      container.innerHTML = `
        <h2 class="section-title">Reset-Ampel (${esc(p.name)})</h2>

        <div class="card" style="text-align:center;">
          <div class="ampel-light ampel-${res.status}" id="ampel-circle">${labelMap[res.status]}</div>
          <p style="margin:8px 0 6px;font-weight:600;" id="ampel-suggestion">${esc(res.suggestion)}</p>
          <div class="grid-3 small muted" style="margin-top:8px;">
            <div><strong>${res.heavyStreak}</strong><br>Schwer i. Folge</div>
            <div><strong>${res.singMinSinceReset} Min</strong><br>Seit Reset</div>
            <div><strong>${res.totalSingMin} Min</strong><br>Abend gesamt</div>
          </div>
          ${res.status !== 'green' ? `
            <div class="grid-2" style="margin-top:10px;">
              <button class="btn btn-gold" id="btn-open-reset-routine" type="button">
                2 Min Reset-Routine
              </button>
              <button class="btn btn-primary" id="btn-open-pause-game" type="button">
                🎲 Pausen-Spiel
              </button>
            </div>
          ` : ''}
        </div>

        <div class="card stack">
          <h3>Song eintragen (1 Tap)</h3>
          <input type="text" id="ampel-song-name" placeholder="Optional: Songtitel">

          <div class="row-between small">
            <span>Song-Stoppuhr: <strong id="song-timer-display">${formatTimeSec(songElapsedSec)}</strong></span>
            <button class="btn btn-sm ${songRunning ? 'btn-danger' : 'btn-ghost'}" id="btn-song-watch" type="button">
              ${songRunning ? 'Stoppuhr anhalten' : 'Song starten'}
            </button>
          </div>
          <div class="muted tiny">Ohne Stoppuhr werden automatisch ${autoMin} Min pro Song gezählt.</div>

          <div class="grid-3">
            <button class="btn btn-ok" data-log-kind="light" type="button">Leicht</button>
            <button class="btn btn-danger" data-log-kind="heavy" type="button">Schwer</button>
            <button class="btn btn-primary" data-log-kind="reset" type="button">Falsett / Reset</button>
          </div>
        </div>

        <div class="card">
          <div class="row-between">
            <h3>Heute geloggt (${events.length})</h3>
            ${events.length > 0 ? `<button class="btn btn-sm btn-ghost" id="btn-ampel-clear" type="button">Abend leeren</button>` : ''}
          </div>
          ${events.length === 0 ? '<p class="muted small">Noch keine Songs in dieser Session.</p>' : ''}
          ${[...events].reverse().map((ev) => {
            const k = ev.values.kind;
            const badgeCls = k === 'heavy' ? 'badge-err' : k === 'reset' ? 'badge-accent' : 'badge-ok';
            const kText = k === 'heavy' ? 'Schwer' : k === 'reset' ? 'Falsett/Reset' : 'Leicht';
            return `
              <div class="list-item row-between small">
                <div>
                  <span class="badge ${badgeCls}">${kText}</span>
                  <strong>${esc(ev.values.song || 'Song')}</strong>
                  <span class="muted">· ${ev.values.durationMin} Min</span>
                </div>
                <span class="muted tiny">${formatDateShort(ev.timestamp)}</span>
              </div>
            `;
          }).join('')}
        </div>

        <div class="card small muted">
          <strong>Aktive Regel:</strong> Gelb ab ${appState.resetRule?.yellow_heavy_streak ?? 2}× schwer oder ${appState.resetRule?.yellow_sing_minutes ?? 20} Min ·
          Rot ab ${appState.resetRule?.red_heavy_streak ?? 3}× schwer oder ${appState.resetRule?.red_sing_minutes ?? 30} Min.
        </div>
      `;

      container.querySelector('#btn-open-reset-routine')?.addEventListener('click', () => {
        if (navigate) navigate('timer', { routineId: 'reset-2' });
      });

      container.querySelector('#btn-open-pause-game')?.addEventListener('click', () => {
        if (navigate) navigate('duo', { game: 'pausen' });
      });

      container.querySelector('#btn-song-watch')?.addEventListener('click', () => {
        if (songRunning) {
          songRunning = false;
          clearInterval(songTimer);
          songTimer = null;
        } else {
          songRunning = true;
          songStartMs = Date.now() - songElapsedSec * 1000;
          songTimer = setInterval(() => {
            songElapsedSec = Math.round((Date.now() - songStartMs) / 1000);
            const el = container.querySelector('#song-timer-display');
            if (el) el.textContent = formatTimeSec(songElapsedSec);
          }, 500);
        }
        render();
      });

      container.querySelectorAll('[data-log-kind]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const kind = btn.dataset.logKind;
          const song = container.querySelector('#ampel-song-name')?.value.trim() || '';
          const durationMin = songElapsedSec >= 20
            ? Math.round((songElapsedSec / 60) * 10) / 10
            : (kind === 'reset' ? 2.0 : autoMin);

          if (songRunning) {
            songRunning = false;
            clearInterval(songTimer);
            songTimer = null;
          }
          songElapsedSec = 0;

          await putRecord({
            person: appState.activePersonId,
            type: 'ampel_event',
            module: 'M-B',
            values: { kind, song, durationMin },
          });
          if (kind === 'reset') {
            appState.emit('ampel:reset', { person: appState.activePersonId, song, durationMin });
          }
          showToast(`Eingetragen: ${kind === 'heavy' ? 'Schwer' : kind === 'reset' ? 'Falsett/Reset' : 'Leicht'}`, 'ok');
          render();
        });
      });

      container.querySelector('#btn-ampel-clear')?.addEventListener('click', async () => {
        for (const ev of events) await deleteRecord(ev.id);
        showToast('Abend-Einträge gelöscht.', 'info');
        render();
      });
    };

    await render();
    const unsubPerson = appState.on('person:change', render);
    const unsubData = appState.on('data:change', render);
    return () => {
      clearInterval(songTimer);
      unsubPerson();
      unsubData();
    };
  },
};
