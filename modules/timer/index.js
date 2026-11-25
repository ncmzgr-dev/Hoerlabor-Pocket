// M-A: Slot-Timer & Warmup-Coach + 15-min Nebentaetigkeit-Wecker.

import { appState } from '../../core/state.js';
import { drone, cueFeedback } from '../../core/audio/drone.js';
import { esc, formatTimeSec, showToast } from '../../core/ui.js';

export const timerModule = {
  id: 'timer',
  code: 'M-A',
  title: 'Slot-Timer & Warmup',
  shortTitle: 'Timer',
  icon: '⏱',
  group: 'evening',

  async mount(container, opts = {}) {
    let selectedId = opts.routineId || appState.routines[0]?.id || 'kompakt-15';
    let stepIdx = 0;
    let remainingSec = 0;
    let running = false;
    let autoDrone = true;
    let tickInterval = null;
    let breathPhase = '';
    let breathCounter = 0;

    // Separate side-task alarm ("Nebentaetigkeit-Wecker")
    let alarmMinutes = 15;
    let alarmRemainingSec = 15 * 60;
    let alarmRunning = false;
    let alarmInterval = null;

    const getRoutine = () => appState.routines.find((r) => r.id === selectedId) || appState.routines[0];

    const loadStep = (idx, startDroneIfRunning = false) => {
      const r = getRoutine();
      if (!r || !r.steps?.length) return;
      stepIdx = Math.max(0, Math.min(idx, r.steps.length - 1));
      const st = r.steps[stepIdx];
      remainingSec = st.durationSec || 60;
      breathCounter = 0;
      breathPhase = st.breathing ? 'Einatmen' : '';
      if (startDroneIfRunning && autoDrone && st.droneNote) {
        drone.start(st.droneNote);
      } else if (!st.droneNote) {
        drone.stop();
      }
    };

    const stopRoutineTimer = () => {
      running = false;
      clearInterval(tickInterval);
      tickInterval = null;
      drone.stop();
    };

    const handleBreathCue = (st) => {
      if (!st.breathing) {
        breathPhase = '';
        return;
      }
      const { inSec = 4, holdSec = 2, outSec = 6 } = st.breathing;
      const cycle = inSec + holdSec + outSec;
      const pos = breathCounter % cycle;
      if (pos === 0) {
        breathPhase = `Einatmen (${inSec} s)`;
        cueFeedback(60, 620);
      } else if (holdSec > 0 && pos === inSec) {
        breathPhase = `Halten (${holdSec} s)`;
        cueFeedback([35, 50, 35], 760);
      } else if (pos === inSec + holdSec) {
        breathPhase = `Ausatmen (${outSec} s)`;
        cueFeedback(110, 500);
      }
      breathCounter++;
    };

    const tick = () => {
      const r = getRoutine();
      if (!r) return;
      const st = r.steps[stepIdx];
      if (!st) return;

      handleBreathCue(st);
      remainingSec--;

      if (remainingSec <= 0) {
        cueFeedback([90, 60, 90], 880);
        if (stepIdx + 1 < r.steps.length) {
          loadStep(stepIdx + 1, true);
        } else {
          stopRoutineTimer();
          showToast(`Routine „${r.name}“ abgeschlossen!`, 'ok', 4000);
        }
      }
      updateDisplay();
    };

    loadStep(0, false);

    const render = () => {
      const r = getRoutine();
      const st = r?.steps?.[stepIdx];
      const nextSt = r?.steps?.[stepIdx + 1];
      const totalDur = (r?.steps || []).reduce((s, x) => s + (x.durationSec || 0), 0);

      container.innerHTML = `
        <h2 class="section-title">Slot-Timer &amp; Warmup-Coach</h2>

        <div class="subtabs" id="routine-tabs">
          ${appState.routines.map((rt) => `
            <button class="subtab ${rt.id === selectedId ? 'active' : ''}" data-rid="${esc(rt.id)}" type="button">
              ${esc(rt.name)}
            </button>
          `).join('')}
        </div>

        ${r && st ? `
          <div class="card stack">
            <div class="row-between">
              <span class="badge badge-accent">Schritt ${stepIdx + 1} / ${r.steps.length}</span>
              <span class="muted small">Gesamt ${formatTimeSec(totalDur)}</span>
            </div>
            <h3 style="font-size:1.15rem;margin:0;" id="step-name">${esc(st.name)}</h3>
            <p class="small" id="step-instr" style="margin:0;">${esc(st.instruction)}</p>

            <div style="text-align:center;padding:8px 0;">
              <div class="big-readout" id="step-countdown">${formatTimeSec(remainingSec)}</div>
              <div class="muted small" id="breath-indicator" style="min-height:22px;margin-top:4px;">
                ${breathPhase ? `Atemtakt: ${esc(breathPhase)}` : (st.droneNote ? `Drone: ${esc(st.droneNote)}` : '')}
              </div>
            </div>

            <div class="grid-3">
              <button class="btn btn-primary" id="btn-timer-toggle" type="button">${running ? 'Pause' : 'Start'}</button>
              <button class="btn" id="btn-timer-skip" type="button">Weiter ⏭</button>
              <button class="btn btn-ghost" id="btn-timer-reset" type="button">Reset</button>
            </div>

            <div class="row-between small" style="margin-top:4px;">
              <label class="row-gap">
                <input type="checkbox" id="chk-auto-drone" ${autoDrone ? 'checked' : ''} style="width:20px;height:20px;">
                <span>Drone automatisch (${esc(st.droneNote || '–')})</span>
              </label>
              ${st.droneNote ? `<button class="btn btn-sm btn-ghost" id="btn-step-drone" type="button">Ton ${esc(st.droneNote)}</button>` : ''}
            </div>

            ${nextSt ? `
              <div class="muted small" style="border-top:1px solid var(--border);padding-top:8px;">
                <strong>Nächster Schritt:</strong> ${esc(nextSt.name)} (${formatTimeSec(nextSt.durationSec)})
              </div>
            ` : `
              <div class="muted small" style="border-top:1px solid var(--border);padding-top:8px;">
                Letzter Schritt dieser Routine.
              </div>
            `}
          </div>

          <div class="card">
            <h3>Ablauf: ${esc(r.name)}</h3>
            ${r.steps.map((s, i) => `
              <div class="list-item row-between small" style="cursor:pointer;${i === stepIdx ? 'color:var(--accent);font-weight:700;' : ''}" data-jump-step="${i}">
                <span>${i + 1}. ${esc(s.name)}</span>
                <span class="muted">${formatTimeSec(s.durationSec)}${s.droneNote ? ` · ${esc(s.droneNote)}` : ''}</span>
              </div>
            `).join('')}
          </div>
        ` : '<div class="card">Keine Routine geladen.</div>'}

        <div class="card stack">
          <div class="row-between">
            <h3>Nebentätigkeit-Wecker</h3>
            <span class="med-readout" id="alarm-readout">${formatTimeSec(alarmRemainingSec)}</span>
          </div>
          <div class="row-gap">
            <label class="small" for="alarm-min-inp">Minuten:</label>
            <input id="alarm-min-inp" type="number" min="1" max="90" value="${alarmMinutes}" style="width:84px;">
            <button class="btn btn-sm ${alarmRunning ? 'btn-danger' : 'btn-gold'}" id="btn-alarm-toggle" type="button" style="flex:1;">
              ${alarmRunning ? 'Wecker stoppen' : 'Wecker starten'}
            </button>
          </div>
        </div>
      `;

      container.querySelector('#routine-tabs')?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-rid]');
        if (!btn) return;
        stopRoutineTimer();
        selectedId = btn.dataset.rid;
        loadStep(0, false);
        render();
      });

      container.querySelector('#btn-timer-toggle')?.addEventListener('click', () => {
        if (running) {
          stopRoutineTimer();
        } else {
          running = true;
          appState.acquireWakeLock();
          const cur = getRoutine()?.steps?.[stepIdx];
          if (autoDrone && cur?.droneNote) drone.start(cur.droneNote);
          cueFeedback(45, 720);
          tickInterval = setInterval(tick, 1000);
        }
        render();
      });

      container.querySelector('#btn-timer-skip')?.addEventListener('click', () => {
        const rNow = getRoutine();
        if (stepIdx + 1 < rNow.steps.length) {
          loadStep(stepIdx + 1, running);
          cueFeedback(40, 760);
        } else {
          stopRoutineTimer();
          loadStep(0, false);
        }
        render();
      });

      container.querySelector('#btn-timer-reset')?.addEventListener('click', () => {
        stopRoutineTimer();
        loadStep(0, false);
        render();
      });

      container.querySelector('#chk-auto-drone')?.addEventListener('change', (e) => {
        autoDrone = e.target.checked;
        if (!autoDrone) drone.stop();
      });

      container.querySelector('#btn-step-drone')?.addEventListener('click', () => {
        const cur = getRoutine()?.steps?.[stepIdx];
        if (cur?.droneNote) drone.toggle(cur.droneNote);
      });

      container.querySelectorAll('[data-jump-step]').forEach((el) => {
        el.addEventListener('click', () => {
          loadStep(Number(el.dataset.jumpStep), running);
          render();
        });
      });

      container.querySelector('#alarm-min-inp')?.addEventListener('change', (e) => {
        alarmMinutes = Math.max(1, Math.min(90, parseInt(e.target.value, 10) || 15));
        if (!alarmRunning) {
          alarmRemainingSec = alarmMinutes * 60;
          const rEl = container.querySelector('#alarm-readout');
          if (rEl) rEl.textContent = formatTimeSec(alarmRemainingSec);
        }
      });

      container.querySelector('#btn-alarm-toggle')?.addEventListener('click', () => {
        if (alarmRunning) {
          alarmRunning = false;
          clearInterval(alarmInterval);
          alarmInterval = null;
          alarmRemainingSec = alarmMinutes * 60;
        } else {
          alarmRemainingSec = alarmMinutes * 60;
          alarmRunning = true;
          alarmInterval = setInterval(() => {
            alarmRemainingSec--;
            const rEl = container.querySelector('#alarm-readout');
            if (rEl) rEl.textContent = formatTimeSec(alarmRemainingSec);
            if (alarmRemainingSec <= 0) {
              clearInterval(alarmInterval);
              alarmInterval = null;
              alarmRunning = false;
              cueFeedback([150, 80, 150, 80, 200], 920);
              showToast('Nebentätigkeit-Wecker abgelaufen!', 'warn', 5000);
              render();
            }
          }, 1000);
        }
        render();
      });
    };

    const updateDisplay = () => {
      const r = getRoutine();
      const st = r?.steps?.[stepIdx];
      const cd = container.querySelector('#step-countdown');
      if (cd) cd.textContent = formatTimeSec(remainingSec);
      const bi = container.querySelector('#breath-indicator');
      if (bi && st) {
        bi.textContent = breathPhase
          ? `Atemtakt: ${breathPhase}`
          : (st.droneNote ? `Drone: ${st.droneNote}` : '');
      }
      const sn = container.querySelector('#step-name');
      if (sn && st && sn.textContent !== st.name) {
        render();
      }
    };

    render();
    const unsubData = appState.on('data:change', render);
    return () => {
      stopRoutineTimer();
      clearInterval(alarmInterval);
      unsubData();
    };
  },
};
