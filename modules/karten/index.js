// M-G: A5-Karten (Primer / Anker / Challenge) per person, draw random or by type,
// editable, linked drone / gold take / routine step, JSON import/export.

import { appState } from '../../core/state.js';
import { listRecords, putRecord, deleteRecord, getBlob, kvGet, kvSet } from '../../core/storage.js';
import { drone } from '../../core/audio/drone.js';
import { esc, playAudioBlob, showToast } from '../../core/ui.js';

export const kartenModule = {
  id: 'karten',
  code: 'M-G',
  title: 'A5-Karten',
  shortTitle: 'Karten',
  icon: '🃏',
  group: 'archive',

  async mount(container) {
    let filterType = 'ALL'; // 'ALL' | 'Primer' | 'Anker' | 'Challenge'
    let drawnCardId = null;
    let editingId = null;

    const ensureSeedCards = async (personId) => {
      const existing = await listRecords({ person: personId, type: 'card' });
      const seedKey = `karten:seeded:${personId}`;
      const alreadySeeded = await kvGet(seedKey, false);
      if (alreadySeeded) return existing;
      if (existing.length >= appState.defaultCards.length) {
        await kvSet(seedKey, true);
        return existing;
      }
      const existingTitles = new Set(existing.map((c) => c.values?.title));
      const seeded = [...existing];
      for (const c of appState.defaultCards) {
        if (existingTitles.has(c.title)) continue;
        const rec = await putRecord({
          person: personId,
          type: 'card',
          module: 'M-G',
          values: {
            cardType: c.cardType || 'Anker',
            title: c.title,
            cue: c.cue,
            droneNote: c.droneNote || '',
            goldTakeId: '',
            routineStep: c.routineStep || '',
          },
        });
        seeded.push(rec);
      }
      await kvSet(seedKey, true);
      return seeded;
    };

    const render = async () => {
      const p = appState.person;
      const cards = await ensureSeedCards(p.id);
      const goldTakes = await listRecords({ person: p.id, type: 'gold_take' });
      const filtered = filterType === 'ALL'
        ? cards
        : cards.filter((c) => c.values.cardType === filterType);

      let drawn = cards.find((c) => c.id === drawnCardId) || filtered[0] || cards[0] || null;
      const editCard = editingId ? cards.find((c) => c.id === editingId) : null;

      container.innerHTML = `
        <h2 class="section-title">A5-Karten (${esc(p.name)})</h2>

        <div class="subtabs" id="card-filter-tabs">
          ${['ALL', 'Primer', 'Anker', 'Challenge'].map((t) => `
            <button class="subtab ${filterType === t ? 'active' : ''}" data-ctype="${t}" type="button">
              ${t === 'ALL' ? 'Alle' : t}
            </button>
          `).join('')}
        </div>

        <button class="btn btn-gold btn-block" id="btn-draw-card" type="button" style="margin-bottom:12px;">
          🎲 Karte ziehen vor dem Song
        </button>

        ${drawn ? `
          <div class="a5-card type-${esc(drawn.values.cardType)} stack" style="margin-bottom:12px;">
            <div class="row-between">
              <span class="badge badge-accent">${esc(drawn.values.cardType)}</span>
              ${drawn.values.droneNote ? `<span class="badge">Drone ${esc(drawn.values.droneNote)}</span>` : ''}
            </div>
            <h3 style="margin:0;font-size:1.25rem;">${esc(drawn.values.title)}</h3>
            <p style="margin:0;font-size:1.05rem;">${esc(drawn.values.cue)}</p>
            ${drawn.values.routineStep ? `<div class="muted small">Routine: ${esc(drawn.values.routineStep)}</div>` : ''}
            <div class="row-gap">
              ${drawn.values.droneNote ? `<button class="btn btn-sm btn-primary" id="btn-card-drone" type="button">🔊 Drone ${esc(drawn.values.droneNote)}</button>` : ''}
              ${drawn.values.goldTakeId ? `<button class="btn btn-sm btn-gold" id="btn-card-gold" type="button">▶ Gold-Take</button>` : ''}
              <button class="btn btn-sm btn-ghost" id="btn-card-edit-drawn" type="button">Bearbeiten</button>
            </div>
          </div>
        ` : ''}

        <div class="card stack">
          <h3>${editCard ? 'Karte bearbeiten' : 'Neue Karte anlegen'}</h3>
          <div class="grid-2">
            <label class="field">Typ
              <select id="card-type">
                ${['Primer', 'Anker', 'Challenge'].map((t) => `
                  <option value="${t}" ${(editCard?.values?.cardType || 'Anker') === t ? 'selected' : ''}>${t}</option>
                `).join('')}
              </select>
            </label>
            <label class="field">Drone-Ton (optional)
              <input type="text" id="card-drone" placeholder="z. B. G4" value="${esc(editCard?.values?.droneNote || '')}">
            </label>
          </div>
          <label class="field">Titel
            <input type="text" id="card-title" placeholder="z. B. Magengrubenanker" value="${esc(editCard?.values?.title || '')}">
          </label>
          <label class="field">Cue-Text (1–2 kurze Sätze)
            <textarea id="card-cue" placeholder="Konkreter Hinweis direkt vor dem Song">${esc(editCard?.values?.cue || '')}</textarea>
          </label>
          <div class="grid-2">
            <label class="field">Verknüpfter Gold-Take
              <select id="card-gold">
                <option value="">– keiner –</option>
                ${goldTakes.map((g) => `
                  <option value="${esc(g.id)}" ${editCard?.values?.goldTakeId === g.id ? 'selected' : ''}>
                    ${esc(g.values.vowelId)} @ ${esc(g.values.pitchNote)} (${esc(g.values.tag)})
                  </option>
                `).join('')}
              </select>
            </label>
            <label class="field">Routine-Schritt (optional)
              <input type="text" id="card-routine" placeholder="z. B. Reset 2 Min" value="${esc(editCard?.values?.routineStep || '')}">
            </label>
          </div>
          <div class="row-gap">
            <button class="btn btn-primary" id="btn-save-card" type="button" style="flex:1;">${editCard ? 'Änderungen speichern' : 'Karte hinzufügen'}</button>
            ${editCard ? `<button class="btn btn-ghost" id="btn-cancel-edit" type="button">Abbrechen</button>` : ''}
          </div>
        </div>

        <div class="card">
          <div class="row-between">
            <h3>Karten-Deck (${filtered.length})</h3>
            <button class="btn btn-sm btn-ghost" id="btn-export-cards" type="button">JSON Export</button>
          </div>
          ${filtered.map((c) => `
            <div class="list-item row-between small">
              <div style="cursor:pointer;flex:1;" data-select-card="${esc(c.id)}">
                <span class="badge">${esc(c.values.cardType)}</span>
                <strong>${esc(c.values.title)}</strong>
                <div class="muted tiny">${esc(c.values.cue)}</div>
              </div>
              <button class="btn btn-sm btn-ghost" data-del-card="${esc(c.id)}" type="button">✕</button>
            </div>
          `).join('')}
        </div>
      `;

      container.querySelector('#card-filter-tabs')?.addEventListener('click', (e) => {
        const b = e.target.closest('[data-ctype]');
        if (!b) return;
        filterType = b.dataset.ctype;
        render();
      });

      container.querySelector('#btn-draw-card')?.addEventListener('click', () => {
        const pool = filtered.length > 0 ? filtered : cards;
        if (pool.length === 0) return;
        let pick = pool[Math.floor(Math.random() * pool.length)];
        if (pool.length > 1 && pick.id === drawnCardId) {
          pick = pool[(pool.indexOf(pick) + 1) % pool.length];
        }
        drawnCardId = pick.id;
        render();
      });

      container.querySelector('#btn-card-drone')?.addEventListener('click', () => {
        if (drawn?.values?.droneNote) drone.toggle(drawn.values.droneNote);
      });

      container.querySelector('#btn-card-gold')?.addEventListener('click', async () => {
        const gt = goldTakes.find((g) => g.id === drawn?.values?.goldTakeId);
        const entry = gt?.files?.[0] ? await getBlob(gt.files[0]) : null;
        if (entry?.blob) playAudioBlob(entry.blob);
      });

      container.querySelector('#btn-card-edit-drawn')?.addEventListener('click', () => {
        if (drawn) {
          editingId = drawn.id;
          render();
        }
      });

      container.querySelector('#btn-cancel-edit')?.addEventListener('click', () => {
        editingId = null;
        render();
      });

      container.querySelector('#btn-save-card')?.addEventListener('click', async () => {
        const title = container.querySelector('#card-title').value.trim();
        const cue = container.querySelector('#card-cue').value.trim();
        if (!title || !cue) {
          showToast('Bitte Titel und Cue-Text ausfüllen.', 'warn');
          return;
        }
        await putRecord({
          id: editingId || undefined,
          person: p.id,
          type: 'card',
          module: 'M-G',
          values: {
            cardType: container.querySelector('#card-type').value,
            title,
            cue,
            droneNote: container.querySelector('#card-drone').value.trim(),
            goldTakeId: container.querySelector('#card-gold').value,
            routineStep: container.querySelector('#card-routine').value.trim(),
          },
        });
        editingId = null;
        showToast('Karte gespeichert.', 'ok');
        render();
      });

      container.querySelectorAll('[data-select-card]').forEach((el) => {
        el.addEventListener('click', () => {
          drawnCardId = el.dataset.selectCard;
          render();
        });
      });

      container.querySelectorAll('[data-del-card]').forEach((b) => {
        b.addEventListener('click', async () => {
          await deleteRecord(b.dataset.delCard);
          if (drawnCardId === b.dataset.delCard) drawnCardId = null;
          render();
        });
      });

      container.querySelector('#btn-export-cards')?.addEventListener('click', () => {
        const out = {
          cards: cards.map((c) => ({
            type: c.values.cardType,
            title: c.values.title,
            cue: c.values.cue,
            droneNote: c.values.droneNote,
            routineStep: c.values.routineStep,
          })),
        };
        const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `karten_${p.id}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      });
    };

    await render();
    const unsubPerson = appState.on('person:change', () => {
      drawnCardId = null;
      editingId = null;
      render();
    });
    return () => {
      drone.stop();
      unsubPerson();
    };
  },
};
