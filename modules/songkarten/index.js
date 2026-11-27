// M-J: Song-Karten (High Notes + Flow, group: "training" / Song-Training)
// Imports hoerlabor-songcards v1 ZIP/JSON packages, updates cards by ID while keeping Leitner progress,
// provides 4 views (Training, Songs, Vokale, Vor dem Song with Wake Lock),
// High-Note practice flow (context snippet, target drone, 5-s recording + live ±30 ct pitch dot +
// auto-playback + getroffen/zu tief/zu hoch + ring vs. baseline), Gold-Take link into vokalmap,
// A5 Challenge card link into karten, optional Gemini 4 feedback (MEDIUM), and registry export.

import { PITCH_TOLERANCE_CENTS, centsBetween, midiToHz } from '../../core/constants.js';
import { appState } from '../../core/state.js';
import { audioEngine } from '../../core/audio/engine.js';
import { drone } from '../../core/audio/drone.js';
import {
  cryptoId,
  getBlob,
  kvGet,
  kvSet,
  listRecords,
  putBlob,
  putRecord,
} from '../../core/storage.js';
import { importPackageFile } from '../../core/export.js';
import { aiClient, blobToAudioPart } from '../../core/ai.js';
import { esc, playAudioBlob, showToast, stopAudioPlayback } from '../../core/ui.js';
import {
  DEFAULT_DAILY_GOAL,
  computeNextLeitnerState,
  evaluateHighNoteAttempt,
  getCardBox,
  highlightWordHtml,
  pitchDotPercent,
  selectDueCards,
  validateSongcardsPackage,
} from './logic.js';

function guessAudioMime(pathStr) {
  const low = String(pathStr || '').toLowerCase();
  if (low.endsWith('.wav')) return 'audio/wav';
  if (low.endsWith('.mp3')) return 'audio/mpeg';
  return 'audio/ogg';
}

function targetPersonsForCard(cardPerson, fallbackPersonId) {
  const p = String(cardPerson || '').trim().toLowerCase();
  if (p === 'beide' || p === 'both') return ['nico', 'thomas'];
  if (p === 'nico' || p === 'thomas') return [p];
  return [fallbackPersonId || 'nico'];
}

// Import `hoerlabor-songcards` v1 manifest (+ optional ZIP audio entries) into IndexedDB.
// Updates `song_card` records by deterministic ID and NEVER touches `song_card_progress` records.
export async function storeSongcardsManifest(manifest, entries, fallbackPersonId, packageName = 'Song-Karten-Paket') {
  if (!validateSongcardsPackage(manifest)) {
    return { ok: false, kind: 'songcards_package', message: 'Ungültiges Song-Karten-Paket.' };
  }

  let totalStored = 0;
  let highCount = 0;
  let flowCount = 0;
  const touchedPersons = new Set();

  for (const song of manifest.songs || []) {
    const songId = String(song.song_id || `song_${cryptoId()}`);
    const artist = String(song.artist || '');
    const title = String(song.title || 'Unbekannter Song');
    const mode = String(song.mode || '');
    const oktavePruefen = Boolean(song.oktave_pruefen);
    const transpose = Number(song.transpose || 0);

    for (const card of song.cards || []) {
      const cardId = String(card.id || `${songId}_${cryptoId()}`);
      const cardType = card.type === 'flow' ? 'flow' : 'high';
      const origPerson = String(card.person || 'beide').toLowerCase();
      const persons = targetPersonsForCard(origPerson, fallbackPersonId);

      if (cardType === 'high') highCount++;
      else flowCount++;

      for (const person of persons) {
        touchedPersons.add(person);
        const recordId = `sc_${person}_${cardId}`;
        const fileIds = [];
        let audioBlobId = null;

        if (entries && card.audio && entries[card.audio]) {
          audioBlobId = `sc_audio_${person}_${cardId}`;
          const blob = new Blob([entries[card.audio]], { type: guessAudioMime(card.audio) });
          await putBlob({ id: audioBlobId, person, blob });
          fileIds.push(audioBlobId);
        }

        await putRecord({
          id: recordId,
          person,
          type: 'song_card',
          module: 'M-J',
          timestamp: manifest.created || new Date().toISOString(),
          files: fileIds,
          values: {
            cardId,
            songId,
            artist,
            title,
            mode,
            oktave_pruefen: oktavePruefen,
            transpose,
            cardType,
            origPerson,
            word: String(card.word || ''),
            line: String(card.line || ''),
            start_s: Number(card.start_s || 0),
            dur_s: Number(card.dur_s || 0),
            midi: Number(card.midi || 0),
            note: String(card.note || ''),
            hints: card.hints && typeof card.hints === 'object' ? card.hints : {},
            audioBlobId,
            packageName,
          },
        });
        totalStored++;
      }
    }
  }

  appState.emit('data:change', { kind: 'song_cards' });
  const songCount = (manifest.songs || []).length;
  const songLabel = songCount === 1 ? '1 Song' : `${songCount} Songs`;
  return {
    ok: true,
    kind: 'songcards_package',
    message: `Song-Karten importiert: ${songLabel} (${highCount} High-Notes, ${flowCount} Flow).`,
    count: totalStored,
    highCount,
    flowCount,
    persons: [...touchedPersons],
  };
}

function todayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

async function loadPersonMeta(personId) {
  const key = `songkarten:meta:${personId}`;
  const today = todayIsoDate();
  const def = { sessionCount: 1, dailyGoal: DEFAULT_DAILY_GOAL, todayDate: today, todayDoneIds: [] };
  const raw = await kvGet(key, null);
  if (!raw || typeof raw !== 'object') {
    await kvSet(key, def);
    return def;
  }
  const meta = { ...def, ...raw };
  if (meta.todayDate !== today) {
    meta.todayDate = today;
    meta.todayDoneIds = [];
    meta.sessionCount = Number(meta.sessionCount || 1) + 1;
    await kvSet(key, meta);
  }
  return meta;
}

async function savePersonMeta(personId, meta) {
  await kvSet(`songkarten:meta:${personId}`, meta);
}

function renderProgressRingSvg(done, goal) {
  const pct = Math.max(0, Math.min(1, goal > 0 ? done / goal : 0));
  const r = 22;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - pct);
  const strokeColor = pct >= 1 ? 'var(--ok)' : 'var(--accent)';
  return `
    <div class="sc-ring-wrap" aria-label="Tagesziel ${done} von ${goal} Karten">
      <svg width="56" height="56" viewBox="0 0 56 56">
        <circle cx="28" cy="28" r="${r}" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="5"></circle>
        <circle cx="28" cy="28" r="${r}" fill="none" stroke="${strokeColor}" stroke-width="5"
          stroke-linecap="round" stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"
          transform="rotate(-90 28 28)"></circle>
      </svg>
      <div class="sc-ring-text"><strong>${done}</strong><span>/${goal}</span></div>
    </div>
  `;
}

function formatBreathLineHtml(text) {
  return esc(text || '').replace(/\|/g, '<span class="sc-breath-sep"> | </span>');
}

const BOX_LABELS = { neu: 'Neu', wackelt: 'Wackelt', sitzt: 'Sitzt' };
function formatBoxLabel(box) {
  return BOX_LABELS[box] || 'Neu';
}

export const songkartenModule = {
  id: 'songkarten',
  code: 'M-J',
  title: 'Song-Karten',
  shortTitle: 'Song-Karten',
  icon: '🎵',
  group: 'training',
  exportTypes: ['song_card', 'song_card_progress'],
  importers: [
    {
      id: 'songcards-zip',
      detect: ({ kind, entries, strFromU8 }) => {
        if (kind !== 'zip' || !entries?.['cards.json']) return false;
        try {
          const parsed = JSON.parse(strFromU8(entries['cards.json']));
          return validateSongcardsPackage(parsed);
        } catch {
          return false;
        }
      },
      import: async ({ entries, fileName, personId, strFromU8 }) => {
        const manifest = JSON.parse(strFromU8(entries['cards.json']));
        return storeSongcardsManifest(manifest, entries, personId, fileName);
      },
    },
    {
      id: 'songcards-json',
      detect: ({ kind, data }) => kind === 'json' && validateSongcardsPackage(data),
      import: async ({ data, fileName, personId }) => {
        return storeSongcardsManifest(data, null, personId, fileName);
      },
    },
  ],

  async mount(container, { navigate } = {}) {
    let unmounted = false;
    let activeTab = 'training'; // 'training' | 'songs' | 'vokale' | 'vor_dem_song'
    let filterMode = 'ALL';
    let filterVowel = 'ALL';
    let filterSongId = 'ALL';
    let filterPersonOnly = false;
    let songSearchQuery = '';
    let selectedSongDetailId = null;
    let flowSongId = null;
    let pinnedCardId = null; // explicitly chosen card to practice
    const skippedCardIds = new Set();

    // Active attempt state for current High-Note card
    let recordingActive = false;
    let recordingSecondsLeft = 0;
    let recordingCountdownTimer = null;
    let cueDelayTimer = null;
    let lastAttemptClip = null;
    let lastAttemptEval = null;
    let lastAttemptCardId = null;
    let lastSavedGoldId = '';
    let aiBusy = false;
    let lastAiFeedback = null;
    let fallbackVowelId = appState.vowels[0]?.id || 'aI';

    let unsubFrame = null;

    const cleanupAudio = () => {
      if (cueDelayTimer) {
        clearTimeout(cueDelayTimer);
        cueDelayTimer = null;
      }
      if (recordingCountdownTimer) {
        clearInterval(recordingCountdownTimer);
        recordingCountdownTimer = null;
      }
      if (recordingActive && audioEngine.isRecording) {
        try { audioEngine.stopRecording(); } catch {}
      }
      recordingActive = false;
      drone.stop();
      stopAudioPlayback();
    };

    const resetAttemptState = (newCardId = null) => {
      if (newCardId !== lastAttemptCardId) {
        lastAttemptClip = null;
        lastAttemptEval = null;
        lastAttemptCardId = newCardId;
        lastSavedGoldId = '';
        lastAiFeedback = null;
        aiBusy = false;
      }
    };

    const syncWakeLock = () => {
      if (activeTab === 'vor_dem_song' || recordingActive) {
        appState.acquireWakeLock();
      } else {
        appState.releaseWakeLock();
      }
    };

    const updateLivePitchUi = (frame, targetMidi) => {
      const dot = container.querySelector('#sc-pitch-dot');
      const liveLbl = container.querySelector('#sc-live-pitch-lbl');
      if (!dot || !liveLbl || !Number.isFinite(targetMidi) || targetMidi <= 0) return;

      if (!frame || !frame.hz || frame.hz <= 0 || (frame.rms || 0) < 0.008) {
        liveLbl.textContent = 'Live: –';
        dot.classList.remove('in-band', 'out-band');
        return;
      }
      const targetHz = midiToHz(targetMidi);
      const cents = Math.round(centsBetween(frame.hz, targetHz));
      const pct = pitchDotPercent(cents, 100);
      dot.style.left = `${pct}%`;
      const inBand = Math.abs(cents) <= PITCH_TOLERANCE_CENTS;
      dot.classList.toggle('in-band', inBand);
      dot.classList.toggle('out-band', !inBand);
      const sign = cents >= 0 ? '+' : '';
      liveLbl.textContent = `Live: ${frame.note} (${sign}${cents} ct)${inBand ? ' ✓' : ''}`;
    };

    const render = async () => {
      if (unmounted) return;
      const p = appState.person;
      const allCards = await listRecords({ person: p.id, type: 'song_card' });
      const allProgress = await listRecords({ person: p.id, type: 'song_card_progress' });
      const meta = await loadPersonMeta(p.id);
      if (unmounted) return;

      const progressByCardId = new Map();
      for (const pr of allProgress) {
        if (pr.values?.cardId) progressByCardId.set(pr.values.cardId, pr);
      }

      // Build song index from imported cards
      const songsMap = new Map();
      for (const rec of allCards) {
        const v = rec.values || {};
        if (!songsMap.has(v.songId)) {
          songsMap.set(v.songId, {
            songId: v.songId,
            artist: v.artist,
            title: v.title,
            mode: v.mode || '',
            oktave_pruefen: Boolean(v.oktave_pruefen),
            transpose: Number(v.transpose || 0),
            highCards: [],
            flowCards: [],
          });
        }
        const entry = songsMap.get(v.songId);
        if (v.cardType === 'flow') entry.flowCards.push(rec);
        else entry.highCards.push(rec);
      }
      const songsList = [...songsMap.values()].sort((a, b) =>
        `${a.artist} ${a.title}`.localeCompare(`${b.artist} ${b.title}`, 'de')
      );

      // Default flow song selection (first song that has flow cards, else first song)
      if (!flowSongId || !songsMap.has(flowSongId)) {
        const firstFlowSong = songsList.find((s) => s.flowCards.length > 0) || songsList[0];
        flowSongId = firstFlowSong ? firstFlowSong.songId : null;
      }

      const vowelLabelMap = new Map(appState.vowels.map((v) => [v.id, v]));
      const usedVowelIds = [...new Set(
        allCards
          .filter((c) => c.values?.cardType === 'high' && c.values?.hints?.vokal_id)
          .map((c) => c.values.hints.vokal_id)
      )];

      syncWakeLock();

      let bodyHtml = '';

      if (allCards.length === 0) {
        bodyHtml = `
          <div class="card stack" style="text-align:center;padding:24px 16px;">
            <div style="font-size:2.4rem;">🎵</div>
            <h3 style="margin:0;">Noch keine Song-Karten importiert</h3>
            <p class="muted small" style="margin:0;">
              Erstelle am Mini-PC mit <code>songkarten_bauen.cmd</code> ein <code>songkarten_*.zip</code>
              und importiere es hier (oder in den Einstellungen). Danach funktioniert alles komplett offline.
            </p>
            <button class="btn btn-primary btn-block" id="btn-sc-import-empty" type="button">📦 Song-Karten-Paket (ZIP/JSON) importieren</button>
          </div>
        `;
      } else if (activeTab === 'training') {
        const dueInfo = selectDueCards(allCards, progressByCardId, meta.sessionCount, {
          cardType: 'high',
          mode: filterMode,
          vowelId: filterVowel,
          songId: filterSongId,
          personOnly: filterPersonOnly,
          activePersonId: p.id,
          excludeIds: skippedCardIds,
        });

        let activeCardRec = null;
        if (pinnedCardId) {
          activeCardRec = allCards.find((c) => c.values?.cardId === pinnedCardId) || null;
        }
        if (!activeCardRec) {
          activeCardRec = dueInfo.due[0] || dueInfo.allFiltered[0] || null;
        }

        const c = activeCardRec?.values || null;
        const cardProgress = c ? progressByCardId.get(c.cardId) : null;
        const cardBox = getCardBox(cardProgress);
        if (c) {
          resetAttemptState(c.cardId);
          if (c.hints?.vokal_id && vowelLabelMap.has(c.hints.vokal_id)) {
            fallbackVowelId = c.hints.vokal_id;
          }
        }

        const vObj = c?.hints?.vokal_id ? vowelLabelMap.get(c.hints.vokal_id) : null;
        const doneToday = (meta.todayDoneIds || []).length;

        bodyHtml = `
          <div class="card sc-goal-bar">
            ${renderProgressRingSvg(doneToday, meta.dailyGoal)}
            <div style="flex:1;min-width:0;">
              <div class="row-between">
                <strong>Tagesziel (${doneToday}/${meta.dailyGoal})</strong>
                <select id="sc-goal-select" aria-label="Tagesziel" style="width:auto;min-height:32px;padding:2px 6px;font-size:0.8rem;">
                  ${[5, 10, 15, 20].map((g) => `<option value="${g}" ${meta.dailyGoal === g ? 'selected' : ''}>Ziel: ${g}</option>`).join('')}
                </select>
              </div>
              <div class="row-gap tiny muted" style="margin-top:4px;flex-wrap:wrap;">
                <span class="badge badge-warn">Wackelt: ${dueInfo.counts.wackelt}</span>
                <span class="badge">Neu: ${dueInfo.counts.neu}</span>
                <span class="badge badge-ok">Sitzt: ${dueInfo.counts.sitzt}</span>
              </div>
            </div>
          </div>

          <div class="card sc-filter-card stack" style="gap:8px;padding:10px 12px;">
            <div class="grid-2" style="gap:6px;">
              <select id="sc-filter-mode" aria-label="Modus-Filter" style="min-height:38px;font-size:0.85rem;">
                <option value="ALL" ${filterMode === 'ALL' ? 'selected' : ''}>Modus: Alle</option>
                ${['Twang', 'Cry', 'Neutral'].map((m) => `<option value="${m}" ${filterMode === m ? 'selected' : ''}>${m}</option>`).join('')}
              </select>
              <select id="sc-filter-vowel" aria-label="Vokal-Filter" style="min-height:38px;font-size:0.85rem;">
                <option value="ALL" ${filterVowel === 'ALL' ? 'selected' : ''}>Vokal: Alle</option>
                ${usedVowelIds.map((vid) => {
                  const vo = vowelLabelMap.get(vid);
                  const lbl = vo ? `${vo.ipa} (${vo.word})` : vid;
                  return `<option value="${esc(vid)}" ${filterVowel === vid ? 'selected' : ''}>${esc(lbl)}</option>`;
                }).join('')}
              </select>
            </div>
            <div class="row-between" style="gap:8px;">
              <select id="sc-filter-song" aria-label="Song-Filter" style="flex:1;min-height:38px;font-size:0.85rem;">
                <option value="ALL" ${filterSongId === 'ALL' ? 'selected' : ''}>Song: Alle (${songsList.length})</option>
                ${songsList.map((s) => `<option value="${esc(s.songId)}" ${filterSongId === s.songId ? 'selected' : ''}>${esc(s.artist ? `${s.artist} – ${s.title}` : s.title)}</option>`).join('')}
              </select>
              <label class="tiny muted" style="display:flex;align-items:center;gap:4px;white-space:nowrap;" title="Nur exklusive Karten meines Fokusbereichs">
                <input type="checkbox" id="sc-filter-own" ${filterPersonOnly ? 'checked' : ''}> Nur meine
              </label>
            </div>
          </div>

          ${c ? `
            <div class="card sc-high-card stack" id="sc-active-card">
              <div class="row-between" style="flex-wrap:wrap;gap:4px;">
                <div class="small muted" style="font-weight:600;">
                  ${esc(c.artist ? `${c.artist} – ${c.title}` : c.title)}
                </div>
                <div class="row-gap" style="gap:4px;">
                  ${c.mode ? `<span class="badge badge-accent">${esc(c.mode)}</span>` : ''}
                  <span class="badge ${cardBox === 'sitzt' ? 'badge-ok' : cardBox === 'wackelt' ? 'badge-warn' : ''}">${esc(formatBoxLabel(cardBox))}</span>
                  ${c.oktave_pruefen ? '<span class="badge badge-warn" title="Oktave im Export prüfen">⚠ Oktave</span>' : ''}
                </div>
              </div>

              <div class="sc-big-word-box">
                <div class="sc-big-word" id="sc-card-word">${esc(c.word)}</div>
                <div class="row-gap" style="justify-content:center;flex-wrap:wrap;margin-top:4px;">
                  <span class="badge badge-accent" style="font-size:0.9rem;">🎯 ${esc(c.note)} · ${Number(c.dur_s || 0).toFixed(2)} s</span>
                  ${vObj ? `<span class="badge">/${esc(vObj.ipa)}/ · ${esc(vObj.word)} (${esc(vObj.deWord)})</span>` : (c.hints?.held_vowel_ipa ? `<span class="badge">/${esc(c.hints.held_vowel_ipa)}/</span>` : '')}
                  ${c.transpose ? `<span class="badge">${c.transpose > 0 ? '+' : ''}${c.transpose} HT</span>` : ''}
                </div>
              </div>

              <div class="sc-line-box">${highlightWordHtml(c.line, c.word, esc)}</div>

              <div class="sc-hints-box stack" style="gap:6px;">
                ${c.hints?.halte_vokal_hinweis ? `<div class="sc-hint-row"><span class="sc-hint-k">Halte-Vokal</span><span>${esc(c.hints.halte_vokal_hinweis)}</span></div>` : ''}
                ${c.hints?.diphthong_split ? `<div class="sc-hint-row"><span class="sc-hint-k">Diphthong</span><span>${esc(c.hints.diphthong_split)}</span></div>` : ''}
                ${c.hints?.konsonant_hinweis ? `<div class="sc-hint-row"><span class="sc-hint-k">Konsonant</span><span>${esc(c.hints.konsonant_hinweis)}</span></div>` : ''}
                ${c.hints?.tipp ? `<div class="sc-hint-row"><span class="sc-hint-k">Tipp</span><span>${esc(c.hints.tipp)}</span></div>` : ''}
                ${(!c.hints?.halte_vokal_hinweis && !c.hints?.tipp) ? '<div class="muted tiny">Keine KI-Hinweise hinterlegt – nutze Kontext-Snippet, Drone und Tonhöhen-Band.</div>' : ''}
              </div>

              <div class="grid-2" style="gap:8px;">
                <button class="btn btn-ghost" id="btn-sc-snippet" type="button" ${c.audioBlobId ? '' : 'disabled'}>
                  ▶ Kontext (2,5 s)
                </button>
                <button class="btn btn-primary" id="btn-sc-drone" type="button">
                  ${drone.isPlaying && drone.currentMidi === c.midi ? `⏹ Drone ${esc(c.note)}` : `🔊 Drone ${esc(c.note)}`}
                </button>
              </div>

              <button class="btn ${recordingActive ? 'btn-danger' : 'btn-gold'} btn-block" id="btn-sc-sing" type="button">
                ${recordingActive ? `⏹ Aufnahme läuft (${recordingSecondsLeft} s) …` : `🎙 Singen (5 s) → Auto-Wiedergabe`}
              </button>

              <div class="sc-pitch-meter">
                <div class="row-between tiny muted" style="margin-bottom:4px;">
                  <span>-100 ct</span>
                  <strong id="sc-live-pitch-lbl">Ziel: ${esc(c.note)} (±${PITCH_TOLERANCE_CENTS} ct)</strong>
                  <span>+100 ct</span>
                </div>
                <div class="sc-pitch-track">
                  <div class="sc-pitch-zone"></div>
                  <div class="sc-pitch-center"></div>
                  <div class="sc-pitch-dot" id="sc-pitch-dot" style="left:50%;"></div>
                </div>
              </div>

              ${lastAttemptEval ? `
                <div class="sc-result-box status-${esc(lastAttemptEval.status)} stack" id="sc-result-box" style="gap:8px;">
                  <div class="row-between">
                    <strong style="font-size:1.08rem;">Ergebnis: ${esc(lastAttemptEval.label)}</strong>
                    ${lastAttemptEval.centsDiff != null ? `<span class="badge ${lastAttemptEval.hit ? 'badge-ok' : 'badge-warn'}">${lastAttemptEval.centsDiff >= 0 ? '+' : ''}${lastAttemptEval.centsDiff} ct</span>` : ''}
                  </div>
                  <div class="small muted">
                    Ring: <strong>${lastAttemptEval.ringRatioDb != null ? `${lastAttemptEval.ringRatioDb} dB` : '–'}</strong>
                    ${lastAttemptEval.ringDeltaDb != null ? ` (vs. Baseline ${p.ringBaselineDb} dB: <strong>${lastAttemptEval.ringDeltaDb >= 0 ? '+' : ''}${lastAttemptEval.ringDeltaDb} dB</strong>)` : ''}
                  </div>

                  <div class="row-gap" style="flex-wrap:wrap;">
                    <button class="btn btn-sm btn-ghost" id="btn-sc-replay" type="button">▶ Nochmal hören</button>
                    <button class="btn btn-sm btn-gold" id="btn-sc-gold" type="button">⭐ Gold speichern</button>
                    <button class="btn btn-sm btn-primary" id="btn-sc-ai" type="button" ${aiBusy ? 'disabled' : ''}>
                      ${aiBusy ? 'KI prüft …' : '✨ KI-Feedback'}
                    </button>
                  </div>

                  ${!c.hints?.vokal_id ? `
                    <label class="tiny muted row-gap">
                      Vokal für Gold-Map:
                      <select id="sc-fallback-vowel" style="min-height:30px;padding:2px 6px;width:auto;">
                        ${appState.vowels.map((v) => `<option value="${esc(v.id)}" ${v.id === fallbackVowelId ? 'selected' : ''}>${esc(v.ipa)} (${esc(v.word)})</option>`).join('')}
                      </select>
                    </label>
                  ` : ''}

                  ${lastAiFeedback ? `
                    <div class="ai-box stack" style="gap:4px;">
                      <div class="row-between">
                        <strong>${lastAiFeedback.getroffen ? 'Ton ✓' : 'Ton ⚠'} · ${lastAiFeedback.vokal_ok ? 'Vokal ✓' : 'Vokal ⚠'}</strong>
                        ${lastAiFeedback._costUsd != null ? `<span class="tiny muted">$${lastAiFeedback._costUsd.toFixed(4)}</span>` : ''}
                      </div>
                      <p><strong>Gehört:</strong> ${esc(lastAiFeedback.gehört)}</p>
                      <p><strong>Cue:</strong> ${esc(lastAiFeedback.cue)}</p>
                    </div>
                  ` : ''}
                </div>
              ` : ''}

              <div class="sc-rating-row">
                <button class="btn btn-ghost" id="btn-sc-rate-wackelt" type="button">🔄 Wackelt</button>
                <button class="btn btn-primary" id="btn-sc-rate-sitzt" type="button">✅ Sitzt</button>
                <button class="btn btn-ghost" id="btn-sc-skip" type="button">⏭ Weiter</button>
              </div>

              <button class="btn btn-sm btn-ghost btn-block" id="btn-sc-a5-link" type="button">
                🃏 Als A5-Challenge-Karte merken
              </button>
            </div>
          ` : `
            <div class="card stack" style="text-align:center;">
              <p class="muted">Keine High-Note-Karten für die aktuellen Filter gefunden.</p>
              <button class="btn btn-ghost" id="btn-sc-reset-filters" type="button">Filter &amp; Übersprungen zurücksetzen</button>
            </div>
          `}
        `;
      } else if (activeTab === 'songs') {
        const q = songSearchQuery.trim().toLowerCase();
        const filteredSongs = q
          ? songsList.filter((s) => `${s.artist} ${s.title}`.toLowerCase().includes(q))
          : songsList;

        const detailSong = selectedSongDetailId ? songsMap.get(selectedSongDetailId) : null;

        if (detailSong) {
          bodyHtml = `
            <div class="row-between" style="margin-bottom:8px;">
              <button class="btn btn-sm btn-ghost" id="btn-sc-back-songs" type="button">← Alle Songs</button>
              <button class="btn btn-sm btn-gold" id="btn-sc-open-flow-song" type="button">🎤 Vor dem Song</button>
            </div>
            <div class="card stack">
              <div class="row-between">
                <div>
                  <h3 style="margin:0;">${esc(detailSong.title)}</h3>
                  <div class="muted small">${esc(detailSong.artist)}</div>
                </div>
                <div class="row-gap">
                  ${detailSong.mode ? `<span class="badge badge-accent">${esc(detailSong.mode)}</span>` : ''}
                  ${detailSong.oktave_pruefen ? '<span class="badge badge-warn">⚠ Oktave</span>' : ''}
                </div>
              </div>
              <div class="muted tiny">${detailSong.highCards.length} High-Notes · ${detailSong.flowCards.length} Flow-Karten</div>
            </div>

            ${detailSong.highCards.length > 0 ? `
              <div class="card stack">
                <h3>High-Note-Karten (antippen zum Üben)</h3>
                ${detailSong.highCards.map((rec) => {
                  const cv = rec.values;
                  const bx = getCardBox(progressByCardId.get(cv.cardId));
                  return `
                    <button class="sc-song-card-row" data-practice-card="${esc(cv.cardId)}" type="button">
                      <div>
                        <strong>${esc(cv.word)}</strong>
                        <span class="badge badge-accent">${esc(cv.note)}</span>
                        ${cv.hints?.vokal_id ? `<span class="badge">/${esc(cv.hints.held_vowel_ipa || cv.hints.vokal_id)}/</span>` : ''}
                        <div class="muted tiny">${esc(cv.hints?.halte_vokal_hinweis || cv.line)}</div>
                      </div>
                      <span class="badge ${bx === 'sitzt' ? 'badge-ok' : bx === 'wackelt' ? 'badge-warn' : ''}">${esc(formatBoxLabel(bx))}</span>
                    </button>
                  `;
                }).join('')}
              </div>
            ` : ''}

            ${detailSong.flowCards.length > 0 ? `
              <div class="card stack">
                <h3>Flow-Karten</h3>
                ${detailSong.flowCards.map((rec) => {
                  const cv = rec.values;
                  return `
                    <div class="list-item stack" style="gap:4px;">
                      <div><strong>${formatBreathLineHtml(cv.hints?.atemzeichen || cv.line)}</strong></div>
                      ${cv.hints?.silben_gruppen ? `<div class="small muted">${esc(cv.hints.silben_gruppen)}</div>` : ''}
                      ${cv.hints?.tipp ? `<div class="tiny muted">💡 ${esc(cv.hints.tipp)}</div>` : ''}
                    </div>
                  `;
                }).join('')}
              </div>
            ` : ''}
          `;
        } else {
          bodyHtml = `
            <div class="card stack" style="gap:8px;">
              <input type="search" id="sc-song-search" placeholder="Song oder Interpret suchen …" value="${esc(songSearchQuery)}">
              <div class="muted tiny">${filteredSongs.length} von ${songsList.length} Songs</div>
            </div>
            <div class="card stack" style="gap:4px;">
              ${filteredSongs.map((s) => `
                <button class="sc-song-card-row" data-open-song="${esc(s.songId)}" type="button">
                  <div style="text-align:left;">
                    <strong>${esc(s.title)}</strong>
                    <div class="muted tiny">${esc(s.artist)}</div>
                  </div>
                  <div class="row-gap" style="gap:4px;">
                    ${s.mode ? `<span class="badge badge-accent">${esc(s.mode)}</span>` : ''}
                    <span class="badge">${s.highCards.length} H</span>
                    ${s.flowCards.length > 0 ? `<span class="badge badge-ok">${s.flowCards.length} F</span>` : ''}
                  </div>
                </button>
              `).join('')}
            </div>
          `;
        }
      } else if (activeTab === 'vokale') {
        const grouped = new Map();
        const unmapped = [];
        for (const rec of allCards) {
          if (rec.values?.cardType !== 'high') continue;
          const vid = rec.values?.hints?.vokal_id || '';
          if (vid && vowelLabelMap.has(vid)) {
            if (!grouped.has(vid)) grouped.set(vid, []);
            grouped.get(vid).push(rec);
          } else {
            unmapped.push(rec);
          }
        }
        const orderedVowels = appState.vowels.filter((v) => grouped.has(v.id));

        bodyHtml = `
          <div class="card muted small">
            High-Note-Karten nach Vokal gruppiert – tippe auf ein Wort zum Üben oder springe direkt in die 2D-Vokal-Map.
          </div>
          ${orderedVowels.map((v) => {
            const list = grouped.get(v.id) || [];
            const topNote = list[0]?.values?.note || p.focusLow;
            return `
              <div class="card stack" style="gap:8px;">
                <div class="row-between">
                  <div>
                    <strong style="font-size:1.1rem;">/${esc(v.ipa)}/ · „${esc(v.word)}“</strong>
                    <span class="muted small">(${esc(v.deWord)}) · ${list.length} ${list.length === 1 ? 'Karte' : 'Karten'}</span>
                  </div>
                  <button class="btn btn-sm btn-primary" data-jump-vmap="${esc(v.id)}" data-jump-pitch="${esc(topNote)}" type="button">
                    🗺 Vokal-Map
                  </button>
                </div>
                <div class="row-gap" style="flex-wrap:wrap;gap:6px;">
                  ${list.slice(0, 14).map((rec) => `
                    <button class="note-pill" data-practice-card="${esc(rec.values.cardId)}" type="button">
                      ${esc(rec.values.word)} <small class="muted">${esc(rec.values.note)}</small>
                    </button>
                  `).join('')}
                  ${list.length > 14 ? `<span class="tiny muted">+${list.length - 14} weitere</span>` : ''}
                </div>
              </div>
            `;
          }).join('')}
          ${unmapped.length > 0 ? `
            <div class="card stack" style="gap:6px;">
              <strong>Ohne Vokal-Zuordnung (${unmapped.length})</strong>
              <div class="row-gap" style="flex-wrap:wrap;gap:6px;">
                ${unmapped.slice(0, 12).map((rec) => `
                  <button class="note-pill" data-practice-card="${esc(rec.values.cardId)}" type="button">
                    ${esc(rec.values.word)} <small class="muted">${esc(rec.values.note)}</small>
                  </button>
                `).join('')}
              </div>
            </div>
          ` : ''}
        `;
      } else if (activeTab === 'vor_dem_song') {
        const curFlowSong = flowSongId ? songsMap.get(flowSongId) : null;
        bodyHtml = `
          <div class="card stack" style="gap:8px;">
            <div class="row-between">
              <strong>Vor dem Song · Bildschirm an</strong>
              ${curFlowSong?.mode ? `<span class="badge badge-accent">${esc(curFlowSong.mode)}</span>` : ''}
            </div>
            <select id="sc-flow-song-select" aria-label="Song wählen">
              ${songsList.map((s) => `
                <option value="${esc(s.songId)}" ${s.songId === flowSongId ? 'selected' : ''}>
                  ${esc(s.artist ? `${s.artist} – ${s.title}` : s.title)} (${s.flowCards.length} Flow / ${s.highCards.length} High)
                </option>
              `).join('')}
            </select>
          </div>

          ${curFlowSong && curFlowSong.flowCards.length > 0 ? curFlowSong.flowCards.map((rec, idx) => {
            const cv = rec.values;
            const h = cv.hints || {};
            const aus = Array.isArray(h.aussprache) ? h.aussprache : [];
            return `
              <div class="card sc-flow-glance stack" style="gap:10px;">
                <div class="row-between tiny muted">
                  <span>Flow-Zeile ${idx + 1}</span>
                  <span>${Number(cv.dur_s || 0).toFixed(1)} s</span>
                </div>
                <div class="sc-flow-line">${formatBreathLineHtml(h.atemzeichen || cv.line)}</div>
                ${h.silben_gruppen ? `<div class="sc-flow-groups">${esc(h.silben_gruppen)}</div>` : ''}
                ${aus.length > 0 ? `
                  <div class="row-gap" style="flex-wrap:wrap;gap:6px;">
                    ${aus.map((a) => `<span class="badge badge-accent" style="font-size:0.88rem;">${esc(a)}</span>`).join('')}
                  </div>
                ` : ''}
                ${h.tipp ? `<div class="sc-flow-tip">💡 ${esc(h.tipp)}</div>` : ''}
              </div>
            `;
          }).join('') : `
            <div class="card muted small">Für diesen Song gibt es keine Flow-Karten – wähle oben einen Song mit Flow-Karten oder schau auf die High-Notes darunter.</div>
          `}

          ${curFlowSong && curFlowSong.highCards.length > 0 ? `
            <div class="card stack" style="gap:8px;">
              <h3>High-Notes im Überblick</h3>
              ${curFlowSong.highCards.map((rec) => {
                const cv = rec.values;
                return `
                  <div class="list-item">
                    <div class="row-between">
                      <strong style="font-size:1.12rem;">${esc(cv.word)}</strong>
                      <span class="badge badge-accent">${esc(cv.note)}</span>
                    </div>
                    <div class="small muted">${esc(cv.hints?.halte_vokal_hinweis || cv.line)}</div>
                  </div>
                `;
              }).join('')}
            </div>
          ` : ''}
        `;
      }

      container.innerHTML = `
        <div class="row-between" style="margin-bottom:8px;">
          <h2 class="section-title" style="margin:0;">Song-Karten (${esc(p.name)})</h2>
          <label class="btn btn-sm btn-ghost" style="cursor:pointer;">
            📦 Import
            <input type="file" id="sc-import-file" accept=".zip,.json" hidden>
          </label>
        </div>

        <div class="subtabs" id="sc-main-tabs">
          <button class="subtab ${activeTab === 'training' ? 'active' : ''}" data-sctab="training" type="button">Training</button>
          <button class="subtab ${activeTab === 'songs' ? 'active' : ''}" data-sctab="songs" type="button">Songs</button>
          <button class="subtab ${activeTab === 'vokale' ? 'active' : ''}" data-sctab="vokale" type="button">Vokale</button>
          <button class="subtab ${activeTab === 'vor_dem_song' ? 'active' : ''}" data-sctab="vor_dem_song" type="button">Vor dem Song</button>
        </div>

        ${bodyHtml}
      `;

      // Bind global header import + tab switch
      const bindImportInput = (el) => {
        el?.addEventListener('change', async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const res = await importPackageFile(f, appState.activePersonId);
          showToast(res.message, res.ok ? 'ok' : 'err', 3800);
          e.target.value = '';
          if (res.ok) {
            pinnedCardId = null;
            skippedCardIds.clear();
            await render();
          }
        });
      };
      bindImportInput(container.querySelector('#sc-import-file'));
      container.querySelector('#btn-sc-import-empty')?.addEventListener('click', () => {
        container.querySelector('#sc-import-file')?.click();
      });

      container.querySelector('#sc-main-tabs')?.addEventListener('click', (e) => {
        const b = e.target.closest('[data-sctab]');
        if (!b) return;
        cleanupAudio();
        activeTab = b.dataset.sctab;
        render();
      });

      // Bind Training view handlers
      if (activeTab === 'training' && allCards.length > 0) {
        container.querySelector('#sc-goal-select')?.addEventListener('change', async (e) => {
          meta.dailyGoal = Number(e.target.value) || DEFAULT_DAILY_GOAL;
          await savePersonMeta(p.id, meta);
          render();
        });
        container.querySelector('#sc-filter-mode')?.addEventListener('change', (e) => {
          filterMode = e.target.value;
          pinnedCardId = null;
          render();
        });
        container.querySelector('#sc-filter-vowel')?.addEventListener('change', (e) => {
          filterVowel = e.target.value;
          pinnedCardId = null;
          render();
        });
        container.querySelector('#sc-filter-song')?.addEventListener('change', (e) => {
          filterSongId = e.target.value;
          pinnedCardId = null;
          render();
        });
        container.querySelector('#sc-filter-own')?.addEventListener('change', (e) => {
          filterPersonOnly = e.target.checked;
          pinnedCardId = null;
          render();
        });
        container.querySelector('#btn-sc-reset-filters')?.addEventListener('click', () => {
          filterMode = 'ALL';
          filterVowel = 'ALL';
          filterSongId = 'ALL';
          filterPersonOnly = false;
          pinnedCardId = null;
          skippedCardIds.clear();
          render();
        });

        const dueInfo = selectDueCards(allCards, progressByCardId, meta.sessionCount, {
          cardType: 'high',
          mode: filterMode,
          vowelId: filterVowel,
          songId: filterSongId,
          personOnly: filterPersonOnly,
          activePersonId: p.id,
          excludeIds: skippedCardIds,
        });
        const activeCardRec = (pinnedCardId && allCards.find((x) => x.values?.cardId === pinnedCardId))
          || dueInfo.due[0] || dueInfo.allFiltered[0] || null;
        const c = activeCardRec?.values || null;

        if (unsubFrame) {
          unsubFrame();
          unsubFrame = null;
        }
        if (c) {
          unsubFrame = audioEngine.onFrame((frame) => {
            if (!unmounted && activeTab === 'training') {
              updateLivePitchUi(frame, c.midi);
            }
          });

          container.querySelector('#btn-sc-snippet')?.addEventListener('click', async () => {
            if (!c.audioBlobId) return;
            drone.stop();
            const entry = await getBlob(c.audioBlobId);
            if (entry?.blob) {
              playAudioBlob(entry.blob);
            } else {
              showToast('Audio-Snippet nicht gefunden.', 'warn');
            }
          });

          container.querySelector('#btn-sc-drone')?.addEventListener('click', () => {
            stopAudioPlayback();
            drone.toggle(c.midi || c.note);
            render();
          });

          const finishRecording = (clip) => {
            if (recordingCountdownTimer) {
              clearInterval(recordingCountdownTimer);
              recordingCountdownTimer = null;
            }
            recordingActive = false;
            drone.stop();
            syncWakeLock();
            if (unmounted || !clip) return;

            lastAttemptClip = clip;
            lastAttemptCardId = c.cardId;
            lastAiFeedback = null;
            lastAttemptEval = evaluateHighNoteAttempt({
              medianPitchHz: clip.metrics?.medianPitchHz,
              targetMidi: c.midi,
              ringRatioDb: clip.metrics?.ringRatioDb,
              ringBaselineDb: p.ringBaselineDb,
              toleranceCents: PITCH_TOLERANCE_CENTS,
            });
            // Instant auto-playback of the 5-s recording
            if (clip.wavBlob) {
              playAudioBlob(clip.wavBlob);
            }
            render();
          };

          container.querySelector('#btn-sc-sing')?.addEventListener('click', async () => {
            if (recordingActive) {
              if (cueDelayTimer) {
                clearTimeout(cueDelayTimer);
                cueDelayTimer = null;
              }
              const clip = audioEngine.isRecording ? audioEngine.stopRecording() : null;
              finishRecording(clip);
              return;
            }
            try {
              stopAudioPlayback();
              await audioEngine.start();
              if (unmounted || activeTab !== 'training') return;

              // Short 450 ms reference drone cue, then stop drone before mic capture to prevent speaker bleed
              drone.start(c.midi || c.note);
              recordingActive = true;
              recordingSecondsLeft = 5;
              syncWakeLock();
              render();

              cueDelayTimer = setTimeout(() => {
                cueDelayTimer = null;
                drone.stop();
                if (unmounted || activeTab !== 'training' || !recordingActive) return;

                audioEngine.startRecording({
                  maxSeconds: 5,
                  preRollSeconds: 0,
                  onAutoStop: (clip) => finishRecording(clip),
                });

                recordingCountdownTimer = setInterval(() => {
                  recordingSecondsLeft = Math.max(0, recordingSecondsLeft - 1);
                  const btn = container.querySelector('#btn-sc-sing');
                  if (btn && recordingActive) {
                    btn.textContent = `⏹ Aufnahme läuft (${recordingSecondsLeft} s) …`;
                  }
                }, 1000);
              }, 450);
            } catch (err) {
              recordingActive = false;
              drone.stop();
              showToast(`Mikrofonfehler: ${err.message}`, 'err');
            }
          });

          container.querySelector('#btn-sc-replay')?.addEventListener('click', () => {
            if (lastAttemptClip?.wavBlob) {
              drone.stop();
              playAudioBlob(lastAttemptClip.wavBlob);
            }
          });

          container.querySelector('#sc-fallback-vowel')?.addEventListener('change', (e) => {
            fallbackVowelId = e.target.value;
          });

          container.querySelector('#btn-sc-gold')?.addEventListener('click', async () => {
            if (!lastAttemptClip) return;
            const vowelId = (c.hints?.vokal_id && vowelLabelMap.has(c.hints.vokal_id))
              ? c.hints.vokal_id
              : fallbackVowelId;
            const vo = vowelLabelMap.get(vowelId);
            const pitchNote = c.note || p.focusLow;
            const existingGold = (await listRecords({ person: p.id, type: 'gold_take' }))
              .filter((t) => t.values?.vowelId === vowelId && t.values?.pitchNote === pitchNote);
            if (existingGold.length >= 3) {
              showToast(`In der Vokal-Map (/${vo ? vo.ipa : vowelId}/ @ ${pitchNote}) liegen schon 3 Gold-Takes.`, 'warn', 3500);
              return;
            }
            const blobId = `gold_${cryptoId()}`;
            await putBlob({
              id: blobId,
              person: p.id,
              blob: lastAttemptClip.wavBlob,
              blob16: lastAttemptClip.wav16Blob,
            });
            const rec = await putRecord({
              person: p.id,
              type: 'gold_take',
              module: 'M-F',
              files: [blobId],
              values: {
                vowelId,
                pitchNote,
                tag: `Song-Karte: ${c.word} (${c.title})`,
                starred: existingGold.length === 0,
                ringRatioDb: lastAttemptClip.metrics?.ringRatioDb ?? 0,
                centroidHz: lastAttemptClip.metrics?.centroidHz ?? 0,
                ltasBandsDb: lastAttemptClip.metrics?.ltasBandsDb ?? [],
                medianPitchHz: lastAttemptClip.metrics?.medianPitchHz ?? 0,
              },
            });
            lastSavedGoldId = rec.id;
            appState.emit('gold:saved', { person: p.id, vowelId, pitchNote });
            showToast(`⭐ Gold-Take in Vokal-Map gespeichert (/${vo ? vo.ipa : vowelId}/ @ ${pitchNote}).`, 'ok', 3500);
          });

          container.querySelector('#btn-sc-ai')?.addEventListener('click', async () => {
            if (!lastAttemptClip || aiBusy) return;
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
              showToast('Offline – KI-Feedback benötigt Internet (Üben & Bewertung laufen komplett offline).', 'warn', 3500);
              return;
            }
            aiBusy = true;
            render();
            try {
              const audioPart = await blobToAudioPart(lastAttemptClip.wav16Blob);
              const payload = {
                person: p.name,
                song: `${c.artist} – ${c.title}`,
                word: c.word,
                line: c.line,
                targetNote: c.note,
                targetMidi: c.midi,
                hints: c.hints,
                measured: {
                  verdict: lastAttemptEval?.label,
                  centsDiff: lastAttemptEval?.centsDiff,
                  medianPitchHz: lastAttemptClip.metrics?.medianPitchHz,
                  ringRatioDb: lastAttemptEval?.ringRatioDb,
                  ringBaselineDb: p.ringBaselineDb,
                  ringDeltaDb: lastAttemptEval?.ringDeltaDb,
                },
              };
              const res = await aiClient.invoke({
                taskType: 'song_card_feedback',
                variableText: `Versuch auf High-Note-Karte (JSON):\n${JSON.stringify(payload, null, 2)}`,
                audioParts: [audioPart],
                thinkingLevel: 'MEDIUM',
                personId: p.id,
                allowQueue: false,
              });
              if (res.queued) {
                showToast(res.message, 'warn');
              } else {
                lastAiFeedback = { ...res.data, _costUsd: res.usage?.costUsd };
              }
            } catch (err) {
              showToast(err.message, 'err', 4000);
            } finally {
              aiBusy = false;
              if (!unmounted) render();
            }
          });

          const advancePool = () => {
            const poolLen = dueInfo.due.length > 0 ? dueInfo.due.length : dueInfo.allFiltered.length;
            if (poolLen <= 1) skippedCardIds.clear();
          };

          const rateCard = async (rating) => {
            cleanupAudio();
            const prevRec = progressByCardId.get(c.cardId);
            const nextVals = computeNextLeitnerState(
              { cardId: c.cardId, ...(prevRec?.values || {}) },
              rating,
              meta.sessionCount,
              lastAttemptEval ? { verdict: lastAttemptEval.verdict, centsDiff: lastAttemptEval.centsDiff } : null
            );
            await putRecord({
              id: `scp_${p.id}_${c.cardId}`,
              person: p.id,
              type: 'song_card_progress',
              module: 'M-J',
              files: [],
              values: nextVals,
            });
            appState.emit('songcard:rated', { person: p.id, cardId: c.cardId, rating });
            if (!meta.todayDoneIds.includes(c.cardId)) {
              meta.todayDoneIds.push(c.cardId);
              await savePersonMeta(p.id, meta);
            }
            pinnedCardId = null;
            skippedCardIds.add(c.cardId);
            advancePool();
            resetAttemptState(null);
            showToast(rating === 'sitzt' ? '✅ Als „Sitzt“ markiert (kommt in ~5 Sessions wieder).' : '🔄 Als „Wackelt“ markiert (kommt bald wieder).', 'ok', 2200);
            render();
          };

          container.querySelector('#btn-sc-rate-wackelt')?.addEventListener('click', () => rateCard('wackelt'));
          container.querySelector('#btn-sc-rate-sitzt')?.addEventListener('click', () => rateCard('sitzt'));
          container.querySelector('#btn-sc-skip')?.addEventListener('click', () => {
            cleanupAudio();
            skippedCardIds.add(c.cardId);
            advancePool();
            pinnedCardId = null;
            resetAttemptState(null);
            render();
          });

          container.querySelector('#btn-sc-a5-link')?.addEventListener('click', async () => {
            const cueText = c.hints?.halte_vokal_hinweis || c.hints?.tipp || c.line || `Wort „${c.word}“ auf ${c.note} frei halten.`;
            await putRecord({
              person: p.id,
              type: 'card',
              module: 'M-G',
              files: [],
              values: {
                cardType: 'Challenge',
                title: `${c.word} (${c.note}) – ${c.title}`,
                cue: cueText,
                droneNote: c.note || '',
                goldTakeId: lastSavedGoldId || '',
                routineStep: 'Song-Karten',
              },
            });
            showToast(`🃏 A5-Challenge-Karte „${c.word} (${c.note})“ angelegt.`, 'ok', 3200);
          });
        }
      }

      // Bind Songs view handlers
      if (activeTab === 'songs') {
        const searchInp = container.querySelector('#sc-song-search');
        searchInp?.addEventListener('input', (e) => {
          songSearchQuery = e.target.value;
          const pos = e.target.selectionStart;
          render().then(() => {
            const el = container.querySelector('#sc-song-search');
            if (el) {
              el.focus();
              if (pos != null) el.setSelectionRange(pos, pos);
            }
          });
        });

        container.querySelectorAll('[data-open-song]').forEach((btn) => {
          btn.addEventListener('click', () => {
            selectedSongDetailId = btn.dataset.openSong;
            render();
          });
        });

        container.querySelector('#btn-sc-back-songs')?.addEventListener('click', () => {
          selectedSongDetailId = null;
          render();
        });

        container.querySelector('#btn-sc-open-flow-song')?.addEventListener('click', () => {
          if (selectedSongDetailId) {
            flowSongId = selectedSongDetailId;
            activeTab = 'vor_dem_song';
            render();
          }
        });
      }

      // Bind Vokale & Song-detail practice jump buttons
      container.querySelectorAll('[data-practice-card]').forEach((btn) => {
        btn.addEventListener('click', () => {
          pinnedCardId = btn.dataset.practiceCard;
          skippedCardIds.delete(pinnedCardId);
          activeTab = 'training';
          render();
        });
      });

      container.querySelectorAll('[data-jump-vmap]').forEach((btn) => {
        btn.addEventListener('click', () => {
          navigate('vokalmap', {
            vowelId: btn.dataset.jumpVmap,
            pitchNote: btn.dataset.jumpPitch || p.focusLow,
          });
        });
      });

      // Bind Vor dem Song selector
      container.querySelector('#sc-flow-song-select')?.addEventListener('change', (e) => {
        flowSongId = e.target.value;
        render();
      });
    };

    await render();

    const unsubPerson = appState.on('person:change', () => {
      cleanupAudio();
      pinnedCardId = null;
      skippedCardIds.clear();
      resetAttemptState(null);
      render();
    });
    const unsubData = appState.on('data:change', (ev) => {
      if (ev?.kind === 'song_cards' || ev?.kind === 'session_backup') {
        render();
      }
    });

    return () => {
      unmounted = true;
      cleanupAudio();
      appState.releaseWakeLock();
      if (unsubFrame) unsubFrame();
      unsubPerson();
      unsubData();
    };
  },
};
