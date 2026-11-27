// M-L: Duo-Spiele (group: "games" / Spiele)
// Pass-the-phone karaoke evening games for Nico & Thomas (plus optional guests):
// 1. Technik-Roulette (verdeckt)
// 2. Sofa-Regisseur + Regie-Joker
// 3. Blind-A/B-Quiz (+ optional Gemini 4 KI-Begründung, MEDIUM)
// 4. Echo-Battle (co-op, Drone-Sequenzer + Pitch-Engine ±30 ct, Komfort/Falsett)
// 5. Summ-Rätsel (10 s Aufnahme + optional KI-Tipp nach 2 Fehlversuchen, LOW)
// 6. Co-op-Abend-Bingo 3x3 (Auto-Ticks aus App-Events + manuell + Feier-Animation)
// 7. Pausen-Spiele (2-3 Min stimmschonend, Hook aus gelber/roter Ampel → Reset geloggt)
// 8. Song-Challenge (bedingt aktiv wenn `songkarten` registriert ist)
// Plus Deck-Editor, Registry-Import/-Export und KI-Kartengenerator (LOW).

import { PITCH_TOLERANCE_CENTS, midiToNoteName } from '../../core/constants.js';
import { appState } from '../../core/state.js';
import { registry } from '../../core/registry.js';
import { audioEngine } from '../../core/audio/engine.js';
import { drone, cueFeedback } from '../../core/audio/drone.js';
import { getBlob, listRecords, putBlob, putRecord } from '../../core/storage.js';
import { importPackageFile } from '../../core/export.js';
import { aiClient, blobToAudioPart } from '../../core/ai.js';
import {
  esc,
  formatDateShort,
  formatTimeSec,
  playAudioBlob,
  showToast,
  stopAudioPlayback,
} from '../../core/ui.js';
import { logAmpelReset } from '../ampel/index.js';
import { evaluateHighNoteAttempt, highlightWordHtml } from '../songkarten/logic.js';
import {
  DECK_IDS,
  buildRouletteChoices,
  detectBingoLines,
  drawCardWithoutRepeat,
  generateBingoBoard,
  generateEchoPattern,
  scoreEchoAttempt,
  selectQuizPairs,
  validateDuoDecksPackage,
} from './logic.js';
import {
  DECK_META,
  addCardToDeck,
  exportDeckBundleJson,
  importDuoDecksData,
  loadDeck,
  toggleCardDisabled,
  updateCardInDeck,
} from './decks.js';
import {
  addGuestToSession,
  copySummaryToEveningLog,
  endDuoSession,
  getActiveDuoSession,
  listPastDuoSessions,
  startDuoSession,
  syncBingoProgress,
  updateDuoSession,
} from './session.js';

function triggerDownloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// Collect all playable own takes across both persons for Blind-A/B-Quiz.
async function loadQuizCandidateTakes() {
  const out = [];
  const personName = (id) => appState.persons[id]?.name || id;
  const vowelMap = new Map((appState.vowels || []).map((v) => [v.id, v]));

  for (const type of ['gold_take', 'quick_check', 'loop_attempt', 'falsett_run']) {
    const recs = await listRecords({ type });
    for (const r of recs) {
      const blobId = r.files?.[0];
      if (!blobId) continue;
      const v = r.values || {};
      const vo = v.vowelId ? vowelMap.get(v.vowelId) : null;
      const srcLabel = type === 'gold_take'
        ? `Gold-Take${vo ? ` /${vo.ipa}/` : ''}${v.pitchNote ? ` @ ${v.pitchNote}` : ''}`
        : type === 'quick_check'
          ? `Schnellcheck${v.medianNote ? ` (${v.medianNote})` : ''}`
          : type === 'loop_attempt'
            ? `Looper (${v.hitPct ?? '–'} %)`
            : 'Falsett-Lauf';
      out.push({
        id: r.id,
        person: r.person,
        personName: personName(r.person),
        type,
        sourceLabel: srcLabel,
        timestamp: r.timestamp,
        vowelId: v.vowelId || '',
        pitchNote: v.pitchNote || v.medianNote || '',
        tag: v.tag || v.goal || '',
        ringRatioDb: v.ringRatioDb ?? null,
        centroidHz: v.centroidHz ?? null,
        ltasBandsDb: v.ltasBandsDb || null,
        blobId,
      });
    }
  }
  return out;
}

export const duoModule = {
  id: 'duo',
  code: 'M-L',
  title: 'Duo-Spiele',
  shortTitle: 'Spiele',
  icon: '🎲',
  group: 'games',
  exportTypes: ['duo_session', 'duo_deck'],
  importers: [
    {
      id: 'duo-decks-json',
      detect: ({ kind, data }) => kind === 'json' && validateDuoDecksPackage(data),
      import: async ({ data }) => importDuoDecksData(data),
    },
    {
      id: 'duo-decks-zip',
      detect: ({ kind, entries, strFromU8 }) => {
        if (kind !== 'zip') return false;
        const key = entries?.['duo_decks.json'] ? 'duo_decks.json' : (entries?.['decks.json'] ? 'decks.json' : null);
        if (!key) return false;
        try {
          return validateDuoDecksPackage(JSON.parse(strFromU8(entries[key])));
        } catch {
          return false;
        }
      },
      import: async ({ entries, strFromU8 }) => {
        const key = entries['duo_decks.json'] ? 'duo_decks.json' : 'decks.json';
        return importDuoDecksData(JSON.parse(strFromU8(entries[key])));
      },
    },
  ],

  async mount(container, opts = {}) {
    let unmounted = false;
    let activeView = opts?.game || 'hub'; // 'hub'|'roulette'|'regisseur'|'quiz'|'echo'|'summ'|'bingo'|'pausen'|'songchallenge'|'decks'
    let lastEndedSession = null;
    let guestInput = '';

    // --- Game states ---
    // 1. Technik-Roulette
    let roul = {
      phase: 'pick', // 'pick'|'privacy'|'card'|'guess'|'reveal'
      singerId: 'nico',
      card: null,
      choices: [],
      guessedId: null,
      flipped: false,
      exhausted: false,
    };

    // 2. Sofa-Regisseur + Joker
    let reg = {
      phase: 'pick', // 'pick'|'privacy'|'card'|'done'
      singerId: 'nico',
      card: null,
      flipped: false,
      activeJokerCard: null,
      exhausted: false,
    };

    // 3. Blind-A/B-Quiz
    let quiz = {
      pairInfo: null, // { pair: [A, B], pairKey, reason, similarity }
      nicoPick: null, // 'A' | 'B'
      thomasPick: null, // 'A' | 'B'
      revealed: false,
      aiBusy: false,
      aiResult: null,
      aiOfflineMsg: '',
      loading: false,
      recordingDemo: false,
    };

    // 4. Echo-Battle
    let echo = {
      pattern: null,
      phase: 'ready', // 'ready'|'listening'|'singing'|'result'
      activeTurnIdx: 0, // 0 = first player, 1 = second player
      turnResults: [], // [{ playerName, score }]
      frames: [],
      recTimer: null,
      lastTeamPassed: null,
    };

    // 5. Summ-Rätsel
    let summ = {
      phase: 'record', // 'record'|'pass'|'guess'|'reveal'
      hummerId: 'nico',
      recording: false,
      countdown: 10,
      recTimer: null,
      clip: null,
      wrongGuesses: 0,
      aiHintBusy: false,
      aiHint: '',
      aiOfflineMsg: '',
      revealTitle: '',
      solved: false,
    };

    // 6. Bingo celebration flag
    let bingoCelebrate = false;

    // 7. Pausen-Spiele
    let pausen = {
      card: null,
      secondsLeft: 90,
      running: false,
      timer: null,
      quietMeterOn: false,
      currentDb: -60,
      peakDb: -60,
      resetDone: false,
    };

    // 8. Song-Challenge
    let sc = {
      card: null,
      recording: false,
      secondsLeft: 5,
      recTimer: null,
      cueTimer: null,
      clip: null,
      evalRes: null,
      partnerVerdict: null, // 'ok' | 'miss' | null
    };

    // 9. Deck-Editor + AI card generator
    let deckEd = {
      deckId: 'roulette',
      editingCardId: null,
      adding: false,
      aiBusy: false,
      aiOfflineMsg: '',
      generatedCards: null, // [{ titel, anweisung, alternative, keep: true }]
    };

    const cleanupAudioAndTimers = () => {
      drone.stop();
      stopAudioPlayback();
      clearTimeout(echo.recTimer);
      echo.recTimer = null;
      clearInterval(summ.recTimer);
      summ.recTimer = null;
      clearInterval(pausen.timer);
      pausen.timer = null;
      pausen.running = false;
      clearInterval(sc.recTimer);
      sc.recTimer = null;
      clearTimeout(sc.cueTimer);
      sc.cueTimer = null;
      if (audioEngine.isRecording) {
        try { audioEngine.stopRecording(); } catch {}
      }
      summ.recording = false;
      sc.recording = false;
      quiz.recordingDemo = false;
      if (echo.phase === 'singing' || echo.phase === 'listening') {
        echo.phase = 'ready';
      }
      appState.releaseWakeLock();
    };

    const ensureSession = async () => {
      let s = await getActiveDuoSession();
      if (!s) s = await startDuoSession();
      return s;
    };

    const hasSongkarten = () => Boolean(registry.get('songkarten'));

    // Subscribe to live mic frames for Echo-Battle and Pausen-Spiele quiet meter
    const unsubFrame = audioEngine.onFrame((f) => {
      if (unmounted) return;
      if (activeView === 'echo' && echo.phase === 'singing') {
        echo.frames.push({ tMs: performance.now(), midi: f.midi, confidence: f.confidence });
        const noteEl = container.querySelector('#echo-live-note');
        if (noteEl) {
          noteEl.textContent = f.hz > 0 && f.confidence >= 0.55 ? `${f.note} (${f.cents >= 0 ? '+' : ''}${f.cents} ct)` : '…';
        }
      }
      if (activeView === 'pausen' && pausen.quietMeterOn) {
        const db = Number.isFinite(f.rmsDb) ? Math.round(f.rmsDb) : -60;
        pausen.currentDb = db;
        if (db > pausen.peakDb) pausen.peakDb = db;
        const bar = container.querySelector('#pausen-quiet-fill');
        const lbl = container.querySelector('#pausen-quiet-val');
        if (bar) {
          const pct = Math.max(0, Math.min(100, ((db + 65) / 55) * 100));
          bar.style.width = `${pct}%`;
          bar.style.background = db <= -24 ? 'var(--ok)' : db <= -15 ? 'var(--warn)' : 'var(--err)';
        }
        if (lbl) {
          lbl.textContent = `${db} dB ${db <= -24 ? '(schön leise ✓)' : db <= -15 ? '(mittel)' : '(etwas laut!)'}`;
        }
      }
    });

    // Helper: pick a fresh Pausen-Spiel card when entering pausen view
    const preparePausenCard = async () => {
      const session = await getActiveDuoSession();
      const deck = await loadDeck('pausen');
      const used = session?.values?.usedCards?.pausen || [];
      let draw = drawCardWithoutRepeat(deck, used);
      if (draw.exhausted && deck.length > 0) {
        draw = drawCardWithoutRepeat(deck, []);
      }
      pausen.card = draw.card;
      pausen.secondsLeft = Number(draw.card?.dauer_sek || 90);
      pausen.running = false;
      pausen.quietMeterOn = false;
      pausen.peakDb = -60;
      pausen.resetDone = false;
      if (session && draw.card) {
        await updateDuoSession((v) => {
          v.usedCards.pausen = draw.nextUsedIds;
        });
      }
    };

    const loadNextQuizPair = async () => {
      quiz.loading = true;
      quiz.nicoPick = null;
      quiz.thomasPick = null;
      quiz.revealed = false;
      quiz.aiResult = null;
      quiz.aiOfflineMsg = '';
      const session = await getActiveDuoSession();
      const takes = await loadQuizCandidateTakes();
      const usedPairs = session?.values?.usedQuizPairs || [];
      let picked = selectQuizPairs(takes, usedPairs);
      if (!picked && takes.length >= 2) {
        // All pairs already played tonight -> allow fresh pairs
        picked = selectQuizPairs(takes, []);
      }
      quiz.pairInfo = picked;
      quiz.loading = false;
    };

    const drawNextSongChallenge = async () => {
      const p = appState.person;
      const cards = (await listRecords({ person: p.id, type: 'song_card' }))
        .filter((r) => r.values?.cardType === 'high' && r.values?.midi > 0);
      const session = await getActiveDuoSession();
      const used = session?.values?.usedCards?.songchallenge || [];
      const unused = cards.filter((c) => !used.includes(c.id));
      const pool = unused.length > 0 ? unused : cards;
      sc.card = pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : null;
      sc.clip = null;
      sc.evalRes = null;
      sc.partnerVerdict = null;
      if (session && sc.card) {
        await updateDuoSession((v) => {
          if (!v.usedCards.songchallenge) v.usedCards.songchallenge = [];
          if (!v.usedCards.songchallenge.includes(sc.card.id)) v.usedCards.songchallenge.push(sc.card.id);
        });
      }
    };

    const switchView = async (view) => {
      cleanupAudioAndTimers();
      activeView = view;
      if (view === 'pausen' && !pausen.card) {
        await preparePausenCard();
      } else if (view === 'quiz' && !quiz.pairInfo) {
        await loadNextQuizPair();
      } else if (view === 'songchallenge' && !sc.card) {
        await drawNextSongChallenge();
      }
      await render();
    };

    if (activeView === 'pausen') {
      await preparePausenCard();
    }

    let renderSeq = 0;

    // =========================================================================
    // MAIN RENDER
    // =========================================================================
    const render = async () => {
      if (unmounted) return;
      const mySeq = ++renderSeq;
      const session = await getActiveDuoSession();
      if (unmounted || mySeq !== renderSeq) return;
      const sv = session?.values || null;
      const players = sv?.players || [
        { id: 'nico', name: appState.persons.nico?.name || 'Nico', isGuest: false },
        { id: 'thomas', name: appState.persons.thomas?.name || 'Thomas', isGuest: false },
      ];
      const bingoInfo = sv ? detectBingoLines(sv.bingo?.cells || []) : null;

      let bodyHtml = '';
      if (activeView === 'hub') bodyHtml = await renderHubHtml(session, lastEndedSession, players, bingoInfo);
      else if (activeView === 'roulette') bodyHtml = renderRouletteHtml(sv, players);
      else if (activeView === 'regisseur') bodyHtml = renderRegisseurHtml(sv, players);
      else if (activeView === 'quiz') bodyHtml = renderQuizHtml(sv);
      else if (activeView === 'echo') bodyHtml = renderEchoHtml(sv, players);
      else if (activeView === 'summ') bodyHtml = renderSummHtml(sv, players);
      else if (activeView === 'bingo') bodyHtml = renderBingoHtml(sv, bingoInfo);
      else if (activeView === 'pausen') bodyHtml = renderPausenHtml(sv);
      else if (activeView === 'songchallenge') bodyHtml = renderSongChallengeHtml(sv);
      else if (activeView === 'decks') bodyHtml = await renderDeckEditorHtml();
      if (unmounted || mySeq !== renderSeq) return;

      container.innerHTML = `
        <div class="row-between" style="margin-bottom:8px;">
          <h2 class="section-title" style="margin:0;">🎲 Duo-Spiele</h2>
          ${activeView !== 'hub'
            ? `<button class="btn btn-sm btn-ghost" id="btn-duo-back" type="button">← Übersicht</button>`
            : `<button class="btn btn-sm btn-ghost" id="btn-duo-decks" type="button">🃏 Decks</button>`}
        </div>
        ${sv ? `
          <div class="duo-scorebar">
            <span>🏆 <strong>${sv.teamScore}</strong> Pkt</span>
            <span>🎯 Bingo ${bingoInfo.checkedCount}/9${bingoInfo.lineCount > 0 ? ` (${bingoInfo.lineCount}×✓)` : ''}</span>
            <span>👥 ${players.map((p) => esc(p.name)).join(' · ')}</span>
          </div>
        ` : ''}
        ${bodyHtml}
      `;

      bindEvents(session, players);
    };

    // -------------------------------------------------------------------------
    // HUB VIEW
    // -------------------------------------------------------------------------
    async function renderHubHtml(session, endedSession, players, bingoInfo) {
      const sv = session?.values;
      const past = await listPastDuoSessions();

      const endedCardHtml = endedSession ? `
        <div class="card duo-summary-card stack" id="duo-summary-card">
          <div class="row-between">
            <h3>🏁 Abend-Zusammenfassung</h3>
            <span class="badge badge-ok">${endedSession.values.teamScore} Pkt</span>
          </div>
          <pre class="duo-summary-text">${esc(endedSession.values.summaryText)}</pre>
          <div class="grid-2">
            <button class="btn btn-gold" id="btn-duo-copy-log" type="button" ${endedSession.values.loggedToEveningLog ? 'disabled' : ''}>
              ${endedSession.values.loggedToEveningLog ? '✓ Im Tagesform-Log' : '📓 Ins Tagesform-Log übernehmen'}
            </button>
            <button class="btn btn-ghost" id="btn-duo-dismiss-summary" type="button">Schließen</button>
          </div>
        </div>
      ` : '';

      if (!sv) {
        return `
          ${endedCardHtml}
          <div class="card duo-hero stack">
            <h3>Bereit für den Karaoke-Abend?</h3>
            <p class="small muted" style="margin:0;">
              Ein Handy, zu zweit (oder mit Gästen), komplett offline – macht den Abend abwechslungsreicher und trainiert nebenbei Gehör &amp; Technik.
            </p>
            <label class="field">Optionale Gäste heute Abend (kommagetrennt, nur Punkte)
              <input type="text" id="inp-duo-guests" placeholder="z. B. Lisa, Max" value="${esc(guestInput)}">
            </label>
            <button class="btn btn-primary btn-block duo-big-btn" id="btn-duo-start-evening" type="button">
              🎉 Abend starten
            </button>
          </div>

          <div class="card stack">
            <div class="row-between">
              <h3>Schnellstart (startet Abend automatisch)</h3>
            </div>
            ${renderGameGridHtml()}
          </div>

          ${past.length > 0 ? `
            <div class="card">
              <h3>Letzte Abende (${past.length})</h3>
              ${past.slice(0, 4).map((s) => `
                <div class="list-item small">
                  <div class="row-between">
                    <strong>${formatDateShort(s.values.startedAt)}</strong>
                    <span class="badge badge-accent">${s.values.teamScore || 0} Pkt</span>
                  </div>
                  <div class="muted tiny" style="white-space:pre-line;margin-top:4px;">${esc((s.values.summaryText || '').split('\n').slice(0, 2).join('\n'))}</div>
                </div>
              `).join('')}
            </div>
          ` : ''}
        `;
      }

      return `
        ${endedCardHtml}
        <div class="card stack">
          <div class="row-between">
            <h3>Spiele wählen</h3>
            <span class="badge badge-ok">Abend läuft</span>
          </div>
          ${renderGameGridHtml()}
        </div>

        <div class="card stack">
          <div class="row-between">
            <h3>Abend-Stand &amp; Highlights</h3>
            <span class="muted tiny">Start ${formatDateShort(sv.startedAt)}</span>
          </div>
          <div class="grid-3 small" style="text-align:center;">
            <div class="duo-stat-box"><strong>${sv.teamScore}</strong><div class="tiny muted">Team-Punkte</div></div>
            <div class="duo-stat-box"><strong>${sv.echoState?.bestStreak || 0}</strong><div class="tiny muted">Echo-Streak</div></div>
            <div class="duo-stat-box"><strong>${sv.quizStats?.rounds ? `${sv.quizStats.agreeDuo}/${sv.quizStats.rounds}` : '–'}</strong><div class="tiny muted">Quiz einig</div></div>
          </div>

          ${sv.highlights?.length ? `
            <div class="small">
              <div class="muted tiny" style="margin-bottom:4px;">Beste Momente:</div>
              ${sv.highlights.slice(-4).reverse().map((h) => `<div class="tiny">⭐ ${esc(h)}</div>`).join('')}
            </div>
          ` : ''}

          <div class="row-gap">
            <input type="text" id="inp-add-guest" placeholder="Gast hinzufügen …" style="flex:1;min-height:40px;">
            <button class="btn btn-sm btn-ghost" id="btn-add-guest" type="button">+ Gast</button>
          </div>

          <button class="btn btn-danger btn-block" id="btn-duo-end-evening" type="button">
            🏁 Abend beenden &amp; Zusammenfassung
          </button>
        </div>
      `;
    }

    function renderGameGridHtml() {
      const tiles = [
        { id: 'roulette', icon: '🎰', name: 'Technik-Roulette', sub: 'Geheimer Modus + Raten' },
        { id: 'regisseur', icon: '🎬', name: 'Sofa-Regisseur', sub: 'Schauspiel + Joker' },
        { id: 'quiz', icon: '🎧', name: 'Blind-A/B-Quiz', sub: 'Eigene Takes + KI' },
        { id: 'echo', icon: '🎵', name: 'Echo-Battle', sub: 'Co-op Pitch ±30 ct' },
        { id: 'summ', icon: '🐝', name: 'Summ-Rätsel', sub: '10 s Summen + KI-Tipp' },
        { id: 'bingo', icon: '🎯', name: 'Abend-Bingo 3×3', sub: 'Auto-Ticks & Co-op' },
        { id: 'pausen', icon: '🧘', name: 'Pausen-Spiele', sub: '2–3 Min Stimm-Reset' },
      ];
      if (hasSongkarten()) {
        tiles.push({ id: 'songchallenge', icon: '🌟', name: 'Song-Challenge', sub: 'High-Note aus Song-Karten' });
      }
      return `
        <div class="duo-game-grid">
          ${tiles.map((t) => `
            <button class="duo-game-tile" data-duo-game="${esc(t.id)}" type="button">
              <span class="duo-game-icon" aria-hidden="true">${t.icon}</span>
              <strong>${esc(t.name)}</strong>
              <span class="tiny muted">${esc(t.sub)}</span>
            </button>
          `).join('')}
        </div>
      `;
    }

    // -------------------------------------------------------------------------
    // 1. TECHNIK-ROULETTE
    // -------------------------------------------------------------------------
    function renderRouletteHtml(sv, players) {
      const singer = players.find((p) => p.id === roul.singerId) || players[0];
      const statsEntries = Object.entries(sv?.rouletteStats || {});

      let stage = '';
      if (roul.phase === 'pick') {
        stage = `
          <div class="card stack">
            <h3>🎰 Technik-Roulette (verdeckt)</h3>
            <p class="small muted" style="margin:0;">Wer singt den nächsten Song oder Refrain? Die Karte bleibt geheim – danach rät der andere!</p>
            <div class="row-gap">
              ${players.map((p) => `
                <button class="btn ${p.id === roul.singerId ? 'btn-primary' : 'btn-ghost'}" data-roul-singer="${esc(p.id)}" type="button" style="flex:1;">
                  ${esc(p.name)}
                </button>
              `).join('')}
            </div>
            ${roul.exhausted ? `<div class="badge badge-warn">Alle Karten heute gespielt – Deck neu mischen?</div>` : ''}
            <button class="btn btn-gold btn-block duo-big-btn" id="btn-roul-draw" type="button">
              🎤 Ich bin dran (${esc(singer.name)})
            </button>
          </div>
        `;
      } else if (roul.phase === 'privacy') {
        stage = `
          <div class="card duo-privacy-card stack" id="roul-privacy">
            <div class="duo-privacy-icon">🙈</div>
            <h3>Handy zu ${esc(singer.name)} drehen!</h3>
            <p class="small muted">Alle anderen kurz wegschauen – gleich erscheint dein geheimer Modus.</p>
            <button class="btn btn-primary btn-block duo-big-btn" id="btn-roul-show-card" type="button">
              👁 Karte aufdecken
            </button>
          </div>
        `;
      } else if (roul.phase === 'card' && roul.card) {
        stage = `
          <div class="duo-flip-scene ${roul.flipped ? 'is-flipped' : ''}">
            <div class="duo-flip-card">
              <div class="duo-flip-face duo-flip-front">
                <span class="badge badge-accent">Geheime Karte für ${esc(singer.name)}</span>
                <div class="duo-card-title">${esc(roul.card.titel)}</div>
                <p class="duo-card-body">${esc(roul.card.anweisung)}</p>
                <div class="duo-alt-box">
                  <strong>💡 Stimmschonende Alternative:</strong> ${esc(roul.card.alternative)}
                </div>
              </div>
            </div>
          </div>
          <button class="btn btn-gold btn-block duo-big-btn" id="btn-roul-hide" type="button" style="margin-top:10px;">
            🔒 Karte verstecken &amp; singen → Raten
          </button>
        `;
      } else if (roul.phase === 'guess' && roul.card) {
        stage = `
          <div class="card stack">
            <h3>🤔 Welcher Modus war das?</h3>
            <p class="small muted" style="margin:0;">${esc(singer.name)} hat gesungen – jetzt ratet gemeinsam aus 4 Optionen:</p>
            <div class="stack">
              ${roul.choices.map((ch) => `
                <button class="btn btn-ghost btn-block duo-choice-btn" data-roul-guess="${esc(ch.id)}" type="button">
                  ${esc(ch.titel)}
                </button>
              `).join('')}
            </div>
          </div>
        `;
      } else if (roul.phase === 'reveal' && roul.card) {
        const hit = roul.guessedId === roul.card.id;
        stage = `
          <div class="card stack ${hit ? 'duo-result-ok' : 'duo-result-warn'}">
            <div class="row-between">
              <h3>${hit ? '🎉 Volltreffer! (+10 Team-Pkt)' : '😄 Knapp vorbei! (+5 Team-Pkt fürs Probieren)'}</h3>
            </div>
            <div class="duo-card-title" style="font-size:1.5rem;">${esc(roul.card.titel)}</div>
            <p class="small" style="margin:0;">${esc(roul.card.anweisung)}</p>
            <button class="btn btn-primary btn-block" id="btn-roul-next" type="button">Nächste Runde →</button>
          </div>
        `;
      }

      const statsHtml = statsEntries.length > 0 ? `
        <div class="card">
          <h3>Modus-Statistik heute</h3>
          ${statsEntries.map(([titel, st]) => `
            <div class="list-item row-between small">
              <strong>${esc(titel)}</strong>
              <span class="badge ${st.recognized > 0 ? 'badge-ok' : 'badge-accent'}">${st.recognized}/${st.sung} erkannt</span>
            </div>
          `).join('')}
        </div>
      ` : '';

      return stage + statsHtml;
    }

    // -------------------------------------------------------------------------
    // 2. SOFA-REGISSEUR + REGIE-JOKER
    // -------------------------------------------------------------------------
    function renderRegisseurHtml(sv, players) {
      const singer = players.find((p) => p.id === reg.singerId) || players[0];
      const jokerUsedBy = sv?.jokersUsed || {};

      let mainCard = '';
      if (reg.phase === 'pick') {
        mainCard = `
          <div class="card stack">
            <h3>🎬 Sofa-Regisseur</h3>
            <p class="small muted" style="margin:0;">Geheime Schauspiel-Regieanweisung für Emotion, Charakter oder Szene – immer mit stimmschonender Variante.</p>
            <div class="row-gap">
              ${players.map((p) => `
                <button class="btn ${p.id === reg.singerId ? 'btn-primary' : 'btn-ghost'}" data-reg-singer="${esc(p.id)}" type="button" style="flex:1;">
                  ${esc(p.name)}
                </button>
              `).join('')}
            </div>
            <button class="btn btn-gold btn-block duo-big-btn" id="btn-reg-draw" type="button">
              🎬 Regie-Karte für ${esc(singer.name)} ziehen
            </button>
          </div>
        `;
      } else if (reg.phase === 'privacy') {
        mainCard = `
          <div class="card duo-privacy-card stack">
            <div class="duo-privacy-icon">🎭</div>
            <h3>Handy zu ${esc(singer.name)} drehen!</h3>
            <p class="small muted">Nur du siehst deine Szene – der andere darf nach dem Song raten, was du gespielt hast.</p>
            <button class="btn btn-primary btn-block duo-big-btn" id="btn-reg-show" type="button">
              👁 Szene aufdecken
            </button>
          </div>
        `;
      } else if (reg.phase === 'card' && reg.card) {
        mainCard = `
          <div class="duo-flip-scene is-flipped">
            <div class="duo-flip-card">
              <div class="duo-flip-face duo-flip-front duo-card-regisseur">
                <span class="badge badge-warn">Regie-Karte · ${esc(singer.name)}</span>
                <div class="duo-card-title">${esc(reg.card.titel)}</div>
                <p class="duo-card-body">${esc(reg.card.anweisung)}</p>
                <div class="duo-alt-box">
                  <strong>🌿 ${esc(reg.card.alternative)}</strong>
                </div>
              </div>
            </div>
          </div>
          <button class="btn btn-gold btn-block duo-big-btn" id="btn-reg-hide" type="button" style="margin-top:10px;">
            🔒 Karte verstecken &amp; spielen
          </button>
        `;
      } else if (reg.phase === 'hidden' && reg.card) {
        mainCard = `
          <div class="card duo-privacy-card stack">
            <div class="duo-privacy-icon">🎬</div>
            <h3>Szene läuft (${esc(singer.name)})</h3>
            <p class="small muted">Karte ist sicher versteckt. Nach dem Song auflösen &amp; Punkte holen!</p>
            <div class="grid-2">
              <button class="btn btn-ok" id="btn-reg-done-hit" type="button">🎭 Erraten! (+10 Pkt)</button>
              <button class="btn btn-primary" id="btn-reg-done-fun" type="button">👏 Großes Kino (+6 Pkt)</button>
            </div>
          </div>
        `;
      }

      const jokerBox = `
        <div class="card stack">
          <div class="row-between">
            <h3>🃏 Regie-Joker (1× pro Person/Abend)</h3>
          </div>
          <p class="tiny muted" style="margin:0;">Zücke deinen Abend-Joker für den nächsten Song (z. B. „Refrain im Falsett“, „Oktave tiefer“, „Nur geflüstert“).</p>
          <div class="grid-2">
            ${players.map((p) => {
              const used = Boolean(jokerUsedBy[p.id]);
              return `
                <button class="btn ${used ? 'btn-ghost' : 'btn-gold'}" data-use-joker="${esc(p.id)}" type="button" ${used ? 'disabled' : ''}>
                  ${used ? `✓ ${esc(p.name)} (genutzt)` : `🃏 Joker: ${esc(p.name)}`}
                </button>
              `;
            }).join('')}
          </div>
          ${reg.activeJokerCard ? `
            <div class="duo-alt-box" id="duo-joker-reveal">
              <strong style="font-size:1.05rem;">🃏 ${esc(reg.activeJokerCard.titel)}</strong>
              <p class="small" style="margin:4px 0;">${esc(reg.activeJokerCard.anweisung)}</p>
              <div class="tiny muted">${esc(reg.activeJokerCard.alternative)}</div>
            </div>
          ` : ''}
        </div>
      `;

      return mainCard + jokerBox;
    }

    // -------------------------------------------------------------------------
    // 3. BLIND-A/B-QUIZ
    // -------------------------------------------------------------------------
    function renderQuizHtml(sv) {
      if (quiz.loading) {
        return `<div class="card"><p class="muted">Suche passendes Take-Paar …</p></div>`;
      }
      if (!quiz.pairInfo) {
        return `
          <div class="card stack">
            <h3>🎧 Blind-A/B-Quiz</h3>
            <p class="small muted">Für das Blind-Quiz braucht ihr mindestens 2 eigene Audio-Takes (z. B. Gold-Takes, Schnellchecks oder Looper-Versuche).</p>
            <button class="btn btn-primary btn-block" id="btn-quiz-quick-rec" type="button" ${quiz.recordingDemo ? 'disabled' : ''}>
              ${quiz.recordingDemo ? '🎙 Nehme 2 s Take auf …' : '🎙 Kurz-Take für Quiz aufnehmen (2 s)'}
            </button>
            <button class="btn btn-ghost btn-block" id="btn-quiz-reload" type="button">🔄 Takes neu laden</button>
          </div>
        `;
      }

      const [tA, tB] = quiz.pairInfo.pair;
      const bothPicked = Boolean(quiz.nicoPick && quiz.thomasPick);
      const duoAgreed = bothPicked && quiz.nicoPick === quiz.thomasPick;
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;

      return `
        <div class="card stack">
          <div class="row-between">
            <h3>🎧 Blind-A/B-Quiz</h3>
            <span class="badge badge-accent">${esc(quiz.pairInfo.reason)}</span>
          </div>
          <p class="small muted" style="margin:0;">Hört beide Takes blind an – welcher klingt <strong>freier &amp; müheloser</strong>?</p>

          <div class="grid-2">
            <button class="btn btn-primary duo-big-btn" id="btn-quiz-play-a" type="button">▶ Take A</button>
            <button class="btn btn-primary duo-big-btn" id="btn-quiz-play-b" type="button">▶ Take B</button>
          </div>

          ${!quiz.revealed ? `
            <div class="stack" style="gap:8px;">
              <div class="row-between small">
                <strong>${esc(appState.persons.nico?.name || 'Nico')} tippt:</strong>
                <div class="row-gap">
                  <button class="btn btn-sm ${quiz.nicoPick === 'A' ? 'btn-gold' : 'btn-ghost'}" data-quiz-pick="nico:A" type="button">A freier</button>
                  <button class="btn btn-sm ${quiz.nicoPick === 'B' ? 'btn-gold' : 'btn-ghost'}" data-quiz-pick="nico:B" type="button">B freier</button>
                </div>
              </div>
              <div class="row-between small">
                <strong>${esc(appState.persons.thomas?.name || 'Thomas')} tippt:</strong>
                <div class="row-gap">
                  <button class="btn btn-sm ${quiz.thomasPick === 'A' ? 'btn-gold' : 'btn-ghost'}" data-quiz-pick="thomas:A" type="button">A freier</button>
                  <button class="btn btn-sm ${quiz.thomasPick === 'B' ? 'btn-gold' : 'btn-ghost'}" data-quiz-pick="thomas:B" type="button">B freier</button>
                </div>
              </div>
              <button class="btn btn-gold btn-block duo-big-btn" id="btn-quiz-reveal" type="button" ${bothPicked ? '' : 'disabled'}>
                🔓 Auflösen
              </button>
            </div>
          ` : `
            <div class="duo-result-box stack" id="quiz-reveal-box">
              <div class="row-between">
                <strong>${duoAgreed ? `🤝 Ihr seid euch einig (Take ${quiz.nicoPick})! +10 Pkt` : '🗣️ Unterschiedlicher Eindruck – spannend! +6 Pkt'}</strong>
                ${quiz.pairInfo.similarity != null ? `<span class="badge badge-accent">Ähnlichkeit ${quiz.pairInfo.similarity}/100</span>` : ''}
              </div>
              <div class="grid-2 small">
                <div class="duo-meta-card">
                  <strong>Take A · ${esc(tA.personName)}</strong>
                  <div class="tiny muted">${esc(tA.sourceLabel)}</div>
                  <div class="tiny muted">${formatDateShort(tA.timestamp)}</div>
                  ${tA.tag ? `<div class="tiny">Tag: ${esc(tA.tag)}</div>` : ''}
                  ${tA.ringRatioDb != null ? `<div class="tiny">Ring: <strong>${tA.ringRatioDb} dB</strong></div>` : ''}
                </div>
                <div class="duo-meta-card">
                  <strong>Take B · ${esc(tB.personName)}</strong>
                  <div class="tiny muted">${esc(tB.sourceLabel)}</div>
                  <div class="tiny muted">${formatDateShort(tB.timestamp)}</div>
                  ${tB.tag ? `<div class="tiny">Tag: ${esc(tB.tag)}</div>` : ''}
                  ${tB.ringRatioDb != null ? `<div class="tiny">Ring: <strong>${tB.ringRatioDb} dB</strong></div>` : ''}
                </div>
              </div>

              ${!quiz.aiResult ? `
                <button class="btn btn-gold btn-block" id="btn-quiz-ai" type="button" ${quiz.aiBusy ? 'disabled' : ''}>
                  ${quiz.aiBusy ? '✨ KI hört beide Takes …' : (offline ? '✨ KI-Begründung (offline – später)' : '✨ KI-Begründung anfordern')}
                </button>
              ` : ''}

              ${quiz.aiOfflineMsg ? `<div class="badge badge-warn">${esc(quiz.aiOfflineMsg)}</div>` : ''}

              ${quiz.aiResult ? `
                <div class="ai-box stack" id="quiz-ai-box" style="gap:5px;">
                  <div class="row-between">
                    <strong>✨ KI findet Take ${esc(quiz.aiResult.freier)} freier</strong>
                    ${quiz.aiResult._costUsd != null ? `<span class="tiny muted">$${Number(quiz.aiResult._costUsd).toFixed(4)}</span>` : ''}
                  </div>
                  ${(quiz.aiResult.gehört || []).map((g) => `
                    <p><strong>Take ${esc(g.take)} (${esc(g.zeit)}):</strong> ${esc(g.text)}</p>
                  `).join('')}
                  <p><strong>Worauf achten:</strong> ${esc(quiz.aiResult.worauf_achten)}</p>
                </div>
              ` : ''}

              <button class="btn btn-primary btn-block" id="btn-quiz-next" type="button">Nächstes Paar →</button>
            </div>
          `}
        </div>

        ${sv?.quizStats?.rounds > 0 ? `
          <div class="card row-between small">
            <span>Quiz-Einigkeit heute: <strong>${sv.quizStats.agreeDuo}/${sv.quizStats.rounds}</strong></span>
            <span>Mit KI einig: <strong>${sv.quizStats.agreeAi}/${sv.quizStats.aiRounds || 0}</strong></span>
          </div>
        ` : ''}
      `;
    }

    // -------------------------------------------------------------------------
    // 4. ECHO-BATTLE (CO-OP)
    // -------------------------------------------------------------------------
    function renderEchoHtml(sv, players) {
      const es = sv?.echoState || { level: 1, bestLevel: 1, streak: 0, bestStreak: 0, falsettoMode: false };
      const pairPlayers = players.slice(0, 2);
      const curPlayer = pairPlayers[echo.activeTurnIdx] || pairPlayers[0];

      return `
        <div class="card stack">
          <div class="row-between">
            <h3>🎵 Echo-Battle (Co-op)</h3>
            <span class="badge badge-accent">Level ${es.level} · Streak ${es.streak}</span>
          </div>
          <p class="small muted" style="margin:0;">
            Die App spielt 3–5 Töne mit dem Drone-Sequenzer – beide wiederholen nacheinander (±${PITCH_TOLERANCE_CENTS} ct pro Ton).
          </p>

          <div class="row-between small">
            <div class="row-gap">
              ${[1, 2, 3].map((l) => `
                <button class="btn btn-sm ${es.level === l ? 'btn-primary' : 'btn-ghost'}" data-echo-level="${l}" type="button">L${l}</button>
              `).join('')}
            </div>
            <label class="row-gap tiny" style="cursor:pointer;">
              <input type="checkbox" id="chk-echo-falsetto" ${es.falsettoMode ? 'checked' : ''}>
              <span>Falsett-Level</span>
            </label>
          </div>

          ${echo.pattern ? `
            <div class="duo-note-row">
              ${echo.pattern.notes.map((n, i) => `
                <div class="duo-note-chip" data-echo-note="${i}">${esc(n.name)}</div>
              `).join('')}
            </div>
            <div class="tiny muted" style="text-align:center;">${esc(echo.pattern.label)}</div>
          ` : ''}

          ${echo.phase === 'ready' ? `
            <button class="btn btn-gold btn-block duo-big-btn" id="btn-echo-play" type="button">
              ${echo.pattern ? '🔊 Muster nochmal abspielen' : '▶ Neues Muster abspielen'}
            </button>
            ${echo.pattern ? `
              <button class="btn btn-primary btn-block duo-big-btn" id="btn-echo-sing" type="button">
                🎙 ${esc(curPlayer.name)} wiederholt jetzt
              </button>
            ` : ''}
          ` : ''}

          ${echo.phase === 'listening' ? `
            <div class="duo-status-box">🔊 Hör genau hin – Muster läuft …</div>
          ` : ''}

          ${echo.phase === 'singing' ? `
            <div class="duo-status-box stack" style="gap:6px;">
              <div>🎙 <strong>${esc(curPlayer.name)}</strong> singt nach …</div>
              <div class="med-readout" id="echo-live-note">…</div>
              <button class="btn btn-danger btn-block" id="btn-echo-stop-sing" type="button">⏹ Fertig &amp; bewerten</button>
            </div>
          ` : ''}

          ${echo.turnResults.length > 0 ? `
            <div class="stack" style="gap:6px;" id="echo-results-box">
              ${echo.turnResults.map((tr) => `
                <div class="duo-meta-card">
                  <div class="row-between small">
                    <strong>${esc(tr.playerName)}</strong>
                    <span class="badge ${tr.score.passed ? 'badge-ok' : 'badge-warn'}">${tr.score.hitCount}/${tr.score.totalNotes} (${tr.score.pct} %)</span>
                  </div>
                  <div class="row-gap" style="margin-top:4px;">
                    ${tr.score.noteResults.map((nr) => `
                      <span class="syl-chip ${nr.hit ? 'status-hit' : 'status-miss'}">
                        ${esc(nr.targetName)} ${nr.centsDiff != null ? `${nr.centsDiff >= 0 ? '+' : ''}${nr.centsDiff}ct` : '–'}
                      </span>
                    `).join('')}
                  </div>
                </div>
              `).join('')}
            </div>
          ` : ''}

          ${echo.phase === 'result' ? `
            <div class="duo-result-box ${echo.lastTeamPassed ? 'duo-result-ok' : 'duo-result-warn'}">
              <strong>${echo.lastTeamPassed ? '🎉 Team-Runde geschafft! Streak +1' : '🔁 Gute Übung – direkt nochmal versuchen!'}</strong>
            </div>
            <button class="btn btn-primary btn-block duo-big-btn" id="btn-echo-next" type="button">
              Nächste Echo-Runde →
            </button>
          ` : ''}
        </div>
      `;
    }

    // -------------------------------------------------------------------------
    // 5. SUMM-RÄTSEL
    // -------------------------------------------------------------------------
    function renderSummHtml(sv, players) {
      const hummer = players.find((p) => p.id === summ.hummerId) || players[0];
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;

      if (summ.phase === 'record') {
        return `
          <div class="card stack">
            <h3>🐝 Summ-Rätsel</h3>
            <p class="small muted" style="margin:0;">Einer summt eine bekannte Song-Phrase (bis 10 s), gibt das Handy weiter, der andere rät!</p>
            <div class="row-gap">
              ${players.map((p) => `
                <button class="btn ${p.id === summ.hummerId ? 'btn-primary' : 'btn-ghost'}" data-summ-hummer="${esc(p.id)}" type="button" style="flex:1;">
                  ${esc(p.name)} summt
                </button>
              `).join('')}
            </div>
            <button class="btn ${summ.recording ? 'btn-danger' : 'btn-gold'} btn-block duo-big-btn" id="btn-summ-rec" type="button">
              ${summ.recording ? `⏹ Stopp (${summ.countdown} s)` : '🎙 Summen aufnehmen (max 10 s)'}
            </button>
          </div>
        `;
      }

      if (summ.phase === 'pass') {
        return `
          <div class="card duo-privacy-card stack">
            <div class="duo-privacy-icon">📱</div>
            <h3>Handy weitergeben!</h3>
            <p class="small muted">${esc(hummer.name)} hat ${summ.clip?.durationSec.toFixed(1)} s gesummt. Jetzt darf geraten werden!</p>
            <button class="btn btn-primary btn-block duo-big-btn" id="btn-summ-to-guess" type="button">
              🎧 Bereit zum Anhören
            </button>
          </div>
        `;
      }

      if (summ.phase === 'guess') {
        return `
          <div class="card stack">
            <div class="row-between">
              <h3>🐝 Welcher Song ist das?</h3>
              <span class="badge ${summ.wrongGuesses >= 2 ? 'badge-warn' : ''}">Fehlversuche: ${summ.wrongGuesses}</span>
            </div>
            <button class="btn btn-primary btn-block duo-big-btn" id="btn-summ-play" type="button">
              ▶ Gesummtes abspielen (${summ.clip?.durationSec.toFixed(1) || 0} s)
            </button>

            <div class="grid-2">
              <button class="btn btn-ghost" id="btn-summ-wrong" type="button">❌ Daneben (+1)</button>
              <button class="btn btn-ok" id="btn-summ-to-reveal" type="button">✅ Auflösen</button>
            </div>

            ${summ.wrongGuesses >= 2 ? `
              <button class="btn btn-gold btn-block" id="btn-summ-ai-hint" type="button" ${summ.aiHintBusy ? 'disabled' : ''}>
                ${summ.aiHintBusy ? '✨ KI überlegt einen Tipp …' : (offline ? '✨ KI-Tipp (offline – später)' : '✨ KI-Tipp (ohne Titel zu verraten)')}
              </button>
            ` : `<div class="tiny muted">Nach 2 Fehlversuchen wird optional ein KI-Tipp freigeschaltet.</div>`}

            ${summ.aiOfflineMsg ? `<div class="badge badge-warn">${esc(summ.aiOfflineMsg)}</div>` : ''}
            ${summ.aiHint ? `
              <div class="ai-box" id="summ-ai-hint-box">
                <strong>✨ KI-Tipp:</strong> ${esc(summ.aiHint)}
              </div>
            ` : ''}
          </div>
        `;
      }

      return `
        <div class="card stack">
          <h3>🔓 Auflösung</h3>
          <label class="field">Welcher Song war es? (Titel eintragen)
            <input type="text" id="inp-summ-title" placeholder="z. B. Wonderwall" value="${esc(summ.revealTitle)}">
          </label>
          <div class="grid-2">
            <button class="btn btn-ok" id="btn-summ-finish-hit" type="button">🎉 Erraten! (+10 Pkt)</button>
            <button class="btn btn-ghost" id="btn-summ-finish-miss" type="button">😄 Aufgelöst (+3 Pkt)</button>
          </div>
        </div>
      `;
    }

    // -------------------------------------------------------------------------
    // 6. CO-OP-ABEND-BINGO 3x3
    // -------------------------------------------------------------------------
    function renderBingoHtml(sv, bingoInfo) {
      const cells = sv?.bingo?.cells || [];
      const lineCellSet = new Set((bingoInfo?.lines || []).flat());

      return `
        <div class="card stack">
          <div class="row-between">
            <h3>🎯 Co-op-Abend-Bingo 3×3</h3>
            <span class="badge ${bingoInfo?.lineCount > 0 ? 'badge-ok' : 'badge-accent'}">
              ${bingoInfo?.checkedCount || 0}/9 · ${bingoInfo?.lineCount || 0} Linie${bingoInfo?.lineCount === 1 ? '' : 'n'}
            </span>
          </div>
          <p class="tiny muted" style="margin:0;">
            Felder mit ⚡ haken sich automatisch ab (Ampel-Reset, Gold-Take, Quiz, Echo L3, Looper „sitzt“) – alle anderen per Tippen abhaken.
          </p>

          ${(bingoInfo?.fullCard || bingoInfo?.lineCount > 0) ? `
            <div class="duo-bingo-banner ${bingoCelebrate ? 'celebrate' : ''}" id="duo-bingo-celebration">
              ${bingoInfo?.fullCard ? '🎉 VOLLE KARTE! Ihr seid der Wahnsinn! 🎉' : `🎉 BINGO! ${bingoInfo.lineCount} Linie${bingoInfo.lineCount > 1 ? 'n' : ''} geschafft!`}
            </div>
          ` : ''}

          <div class="duo-bingo-grid" id="duo-bingo-grid">
            ${cells.map((c, idx) => `
              <button
                type="button"
                class="duo-bingo-cell ${c.checked ? 'checked' : ''} ${lineCellSet.has(idx) ? 'in-line' : ''}"
                data-bingo-idx="${idx}"
              >
                <span class="duo-bingo-badge">${c.checked ? '✓' : (c.autoEvent ? '⚡' : '○')}</span>
                <span class="duo-bingo-title">${esc(c.titel)}</span>
              </button>
            `).join('')}
          </div>

          <button class="btn btn-sm btn-ghost" id="btn-bingo-reroll" type="button">🔀 Neues 3×3-Brett ziehen</button>
        </div>
      `;
    }

    // -------------------------------------------------------------------------
    // 7. PAUSEN-SPIELE
    // -------------------------------------------------------------------------
    function renderPausenHtml() {
      const card = pausen.card;
      return `
        <div class="card stack">
          <div class="row-between">
            <h3>🧘 Pausen-Spiel (2–3 Min)</h3>
            <button class="btn btn-sm btn-ghost" id="btn-pausen-other" type="button">🔀 Anderes Spiel</button>
          </div>

          ${card ? `
            <div class="duo-flip-face duo-flip-front duo-card-pause">
              <span class="badge badge-ok">Stimmschonender Reset</span>
              <div class="duo-card-title">${esc(card.titel)}</div>
              <p class="duo-card-body">${esc(card.anweisung)}</p>
              <div class="duo-alt-box">💡 ${esc(card.alternative)}</div>
            </div>

            <div class="card" style="text-align:center;margin:0;">
              <div class="big-readout" id="pausen-timer-display">${formatTimeSec(pausen.secondsLeft)}</div>
              <div class="grid-2" style="margin-top:8px;">
                <button class="btn ${pausen.running ? 'btn-danger' : 'btn-primary'}" id="btn-pausen-timer" type="button">
                  ${pausen.running ? '⏸ Pause' : '▶ Timer starten'}
                </button>
                <button class="btn btn-ghost" id="btn-pausen-reset-timer" type="button">↺ Zurücksetzen</button>
              </div>
            </div>

            ${card.useQuietMeter ? `
              <div class="card stack" style="margin:0;">
                <div class="row-between small">
                  <strong>🤫 Leise-Pegelmeter</strong>
                  <span id="pausen-quiet-val">${pausen.quietMeterOn ? `${pausen.currentDb} dB` : 'Aus'}</span>
                </div>
                <div class="meter-track">
                  <div class="meter-fill" id="pausen-quiet-fill" style="width:0%"></div>
                </div>
                <button class="btn btn-sm ${pausen.quietMeterOn ? 'btn-danger' : 'btn-ghost'}" id="btn-pausen-quiet" type="button">
                  ${pausen.quietMeterOn ? 'Mikro-Pegel stoppen' : '🎙 Leise-Pegel aktivieren'}
                </button>
              </div>
            ` : ''}

            <button class="btn btn-ok btn-block duo-big-btn" id="btn-pausen-log-reset" type="button" ${pausen.resetDone ? 'disabled' : ''}>
              ${pausen.resetDone ? '✓ Reset in Ampel geloggt!' : '✅ Fertig – Reset geloggt (Ampel → Grün)'}
            </button>
          ` : '<p class="muted">Keine Pausen-Spiele gefunden.</p>'}
        </div>
      `;
    }

    // -------------------------------------------------------------------------
    // 8. SONG-CHALLENGE (CONDITIONAL ON `songkarten`)
    // -------------------------------------------------------------------------
    function renderSongChallengeHtml() {
      const p = appState.person;
      if (!sc.card) {
        return `
          <div class="card stack">
            <h3>🌟 Song-Challenge (${esc(p.name)})</h3>
            <p class="small muted">Noch keine High-Note-Song-Karten für ${esc(p.name)} importiert. Importiere ein Song-Karten-Paket in 🎵 Song-Karten.</p>
            <button class="btn btn-primary btn-block" id="btn-sc-goto-mod" type="button">🎵 Zu Song-Karten wechseln</button>
          </div>
        `;
      }
      const c = sc.card.values;
      return `
        <div class="card stack">
          <div class="row-between">
            <h3>🌟 Song-Challenge (${esc(p.name)})</h3>
            <span class="badge badge-gold">${esc(c.note)}</span>
          </div>
          <div class="tiny muted">${esc(c.artist)} – ${esc(c.title)}</div>

          <div class="sc-big-word-box">
            <div class="sc-big-word">${esc(c.word)}</div>
          </div>
          <div class="sc-line-box">${highlightWordHtml(c.line, c.word, esc)}</div>
          ${c.hints?.halte_vokal_hinweis ? `
            <div class="duo-alt-box">💡 ${esc(c.hints.halte_vokal_hinweis)}</div>
          ` : ''}

          <div class="grid-2">
            <button class="btn btn-ghost" id="btn-duosc-drone" type="button">🔊 Drone ${esc(c.note)}</button>
            <button class="btn ${sc.recording ? 'btn-danger' : 'btn-primary'}" id="btn-duosc-sing" type="button">
              ${sc.recording ? `⏹ Stopp (${sc.secondsLeft} s)` : '🎙 Singen (5 s)'}
            </button>
          </div>

          ${sc.evalRes ? `
            <div class="sc-result-box ${sc.evalRes.verdict === 'hit' ? 'status-ok' : 'status-warn'}">
              <div class="row-between">
                <strong>Pitch-Engine: ${esc(sc.evalRes.label)}</strong>
                <span class="small">${sc.evalRes.centsDiff != null ? `${sc.evalRes.centsDiff >= 0 ? '+' : ''}${sc.evalRes.centsDiff} ct` : '–'}</span>
              </div>
            </div>
          ` : ''}

          <div class="small muted">Partner-Urteil:</div>
          <div class="grid-2">
            <button class="btn btn-ok" id="btn-duosc-ok" type="button">✓ Gesessen! (+10 Pkt)</button>
            <button class="btn btn-ghost" id="btn-duosc-miss" type="button">✗ Nächstes Mal (+4 Pkt)</button>
          </div>
        </div>
      `;
    }

    // -------------------------------------------------------------------------
    // DECK EDITOR + AI CARD GENERATOR
    // -------------------------------------------------------------------------
    async function renderDeckEditorHtml() {
      const cards = await loadDeck(deckEd.deckId);
      const enabledCount = cards.filter((c) => !c.disabled).length;
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;

      return `
        <div class="card stack">
          <div class="row-between">
            <h3>🃏 Decks &amp; Editor</h3>
            <span class="badge badge-accent">${enabledCount}/${cards.length} aktiv</span>
          </div>

          <div class="subtabs" id="deck-tabs">
            ${DECK_IDS.map((id) => `
              <button class="subtab ${deckEd.deckId === id ? 'active' : ''}" data-deck-tab="${id}" type="button">
                ${DECK_META[id].icon} ${esc(DECK_META[id].title.split(' ')[0])}
              </button>
            `).join('')}
          </div>

          <div class="grid-2">
            <button class="btn btn-primary btn-sm" id="btn-deck-add-toggle" type="button">+ Karte hinzufügen</button>
            <button class="btn btn-gold btn-sm" id="btn-deck-ai-gen" type="button" ${deckEd.aiBusy ? 'disabled' : ''}>
              ${deckEd.aiBusy ? '✨ Generiere …' : (offline ? '✨ KI-Karten (offline)' : '✨ Neue Karten generieren')}
            </button>
          </div>

          <div class="grid-2">
            <button class="btn btn-ghost btn-sm" id="btn-deck-export" type="button">⬇ Deck exportieren</button>
            <label class="btn btn-ghost btn-sm" style="margin:0;cursor:pointer;">
              ⬆ Deck importieren
              <input type="file" id="inp-deck-import" accept=".json,.zip" style="display:none;">
            </label>
          </div>

          ${deckEd.aiOfflineMsg ? `<div class="badge badge-warn">${esc(deckEd.aiOfflineMsg)}</div>` : ''}

          ${Array.isArray(deckEd.generatedCards) ? `
            <div class="ai-box stack" id="duo-ai-review" style="gap:8px;">
              <strong>✨ Vorschau: Neue Karten für „${esc(DECK_META[deckEd.deckId].title)}“</strong>
              ${deckEd.generatedCards.map((gc, i) => `
                <label class="duo-meta-card row-gap" style="align-items:flex-start;cursor:pointer;">
                  <input type="checkbox" data-gen-keep="${i}" ${gc.keep ? 'checked' : ''} style="margin-top:4px;">
                  <div style="flex:1;">
                    <strong>${esc(gc.titel)}</strong>
                    <div class="tiny">${esc(gc.anweisung)}</div>
                    <div class="tiny muted">💡 ${esc(gc.alternative)}</div>
                  </div>
                </label>
              `).join('')}
              <div class="grid-2">
                <button class="btn btn-ok btn-sm" id="btn-gen-commit" type="button">Ausgewählte übernehmen</button>
                <button class="btn btn-ghost btn-sm" id="btn-gen-discard" type="button">Verwerfen</button>
              </div>
            </div>
          ` : ''}

          ${deckEd.adding ? `
            <div class="duo-meta-card stack" style="gap:6px;">
              <strong>Neue Karte anlegen</strong>
              <input type="text" id="new-card-titel" placeholder="Titel">
              <textarea id="new-card-anweisung" placeholder="Anweisung (1–2 Sätze)"></textarea>
              <input type="text" id="new-card-alt" placeholder="Stimmschonende Alternative">
              <div class="grid-2">
                <button class="btn btn-primary btn-sm" id="btn-save-new-card" type="button">Speichern</button>
                <button class="btn btn-ghost btn-sm" id="btn-cancel-new-card" type="button">Abbrechen</button>
              </div>
            </div>
          ` : ''}
        </div>

        <div class="card">
          <h3>Karten in „${esc(DECK_META[deckEd.deckId].title)}“ (${cards.length})</h3>
          ${cards.map((c) => {
            if (deckEd.editingCardId === c.id) {
              return `
                <div class="list-item stack" style="gap:6px;">
                  <input type="text" id="edit-card-titel" value="${esc(c.titel)}">
                  <textarea id="edit-card-anweisung">${esc(c.anweisung || '')}</textarea>
                  <input type="text" id="edit-card-alt" value="${esc(c.alternative || '')}">
                  <div class="grid-2">
                    <button class="btn btn-primary btn-sm" data-save-edit="${esc(c.id)}" type="button">Speichern</button>
                    <button class="btn btn-ghost btn-sm" id="btn-cancel-edit" type="button">Abbrechen</button>
                  </div>
                </div>
              `;
            }
            return `
              <div class="list-item row-between small" style="${c.disabled ? 'opacity:0.45;' : ''}">
                <div style="flex:1;min-width:0;">
                  <strong>${esc(c.titel)}</strong> ${c.autoEvent ? '<span class="badge badge-accent">⚡ Auto</span>' : ''}
                  <div class="tiny muted">${esc(c.anweisung)}</div>
                </div>
                <div class="row-gap" style="flex-shrink:0;">
                  <button class="btn btn-sm btn-ghost" data-edit-card="${esc(c.id)}" type="button" title="Bearbeiten">✎</button>
                  <button class="btn btn-sm btn-ghost" data-toggle-card="${esc(c.id)}" type="button" title="${c.disabled ? 'Aktivieren' : 'Deaktivieren'}">
                    ${c.disabled ? 'Ein' : 'Aus'}
                  </button>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      `;
    }

    // =========================================================================
    // EVENT BINDINGS
    // =========================================================================
    function bindEvents(session, players) {
      container.querySelector('#btn-duo-back')?.addEventListener('click', () => switchView('hub'));
      container.querySelector('#btn-duo-decks')?.addEventListener('click', () => switchView('decks'));

      // --- HUB ---
      container.querySelector('#inp-duo-guests')?.addEventListener('input', (e) => {
        guestInput = e.target.value;
      });
      container.querySelector('#btn-duo-start-evening')?.addEventListener('click', async () => {
        const guests = guestInput.split(',').map((s) => s.trim()).filter(Boolean);
        lastEndedSession = null;
        await startDuoSession({ guestNames: guests });
        guestInput = '';
        cueFeedback(50, 820);
        showToast('🎉 Duo-Abend gestartet! Viel Spaß euch!', 'ok');
        render();
      });

      container.querySelectorAll('[data-duo-game]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await ensureSession();
          await switchView(btn.dataset.duoGame);
        });
      });

      container.querySelector('#btn-add-guest')?.addEventListener('click', async () => {
        const inp = container.querySelector('#inp-add-guest');
        const name = inp?.value.trim();
        if (!name) return;
        await addGuestToSession(name);
        showToast(`Gast „${name}“ dabei!`, 'ok');
        render();
      });

      container.querySelector('#btn-duo-end-evening')?.addEventListener('click', async () => {
        const ended = await endDuoSession();
        lastEndedSession = ended;
        cueFeedback([60, 40, 100], 780);
        showToast('Abend beendet – Zusammenfassung bereit!', 'ok');
        await render();
        if (typeof window !== 'undefined' && window.scrollTo) window.scrollTo(0, 0);
      });

      container.querySelector('#btn-duo-copy-log')?.addEventListener('click', async () => {
        if (!lastEndedSession) return;
        await copySummaryToEveningLog(lastEndedSession);
        lastEndedSession = { ...lastEndedSession, values: { ...lastEndedSession.values, loggedToEveningLog: true } };
        showToast('📓 Für Nico & Thomas ins Tagesform-Log übernommen ✓', 'ok', 3500);
        render();
      });

      container.querySelector('#btn-duo-dismiss-summary')?.addEventListener('click', () => {
        lastEndedSession = null;
        render();
      });

      // --- 1. ROULETTE ---
      container.querySelectorAll('[data-roul-singer]').forEach((b) => {
        b.addEventListener('click', () => {
          roul.singerId = b.dataset.roulSinger;
          render();
        });
      });

      container.querySelector('#btn-roul-draw')?.addEventListener('click', async () => {
        const s = await ensureSession();
        const deck = await loadDeck('roulette');
        let draw = drawCardWithoutRepeat(deck, s.values.usedCards.roulette);
        if (draw.exhausted) {
          roul.exhausted = true;
          await updateDuoSession((v) => { v.usedCards.roulette = []; });
          draw = drawCardWithoutRepeat(deck, []);
        } else {
          roul.exhausted = false;
        }
        if (!draw.card) {
          showToast('Keine aktiven Roulette-Karten im Deck.', 'warn');
          return;
        }
        await updateDuoSession((v) => {
          v.usedCards.roulette = draw.nextUsedIds;
        });
        roul.card = draw.card;
        roul.choices = buildRouletteChoices(draw.card, deck, 4);
        roul.guessedId = null;
        roul.flipped = false;
        roul.phase = 'privacy';
        cueFeedback(40, 740);
        render();
      });

      container.querySelector('#btn-roul-show-card')?.addEventListener('click', () => {
        roul.phase = 'card';
        roul.flipped = true;
        cueFeedback(35, 860);
        render();
      });

      container.querySelector('#btn-roul-hide')?.addEventListener('click', () => {
        roul.phase = 'guess';
        render();
      });

      container.querySelectorAll('[data-roul-guess]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          roul.guessedId = btn.dataset.roulGuess;
          const hit = roul.guessedId === roul.card.id;
          await updateDuoSession((v) => {
            v.rouletteRounds = (v.rouletteRounds || 0) + 1;
            const titel = roul.card.titel;
            if (!v.rouletteStats[titel]) v.rouletteStats[titel] = { sung: 0, recognized: 0 };
            v.rouletteStats[titel].sung += 1;
            if (hit) {
              v.rouletteHits = (v.rouletteHits || 0) + 1;
              v.rouletteStats[titel].recognized += 1;
              v.teamScore += 10;
              v.highlights.push(`Technik-Roulette: „${titel}“ sofort erkannt (+10 Pkt)`);
            } else {
              v.teamScore += 5;
            }
          });
          if (hit) {
            cueFeedback([50, 40, 90], 920);
            appState.emit('duo:roulette_hit', { titel: roul.card.titel });
          } else {
            cueFeedback(45, 520);
          }
          roul.phase = 'reveal';
          render();
        });
      });

      container.querySelector('#btn-roul-next')?.addEventListener('click', () => {
        const idx = players.findIndex((p) => p.id === roul.singerId);
        roul.singerId = players[(idx + 1) % players.length]?.id || 'nico';
        roul.phase = 'pick';
        roul.card = null;
        render();
      });

      // --- 2. SOFA-REGISSEUR + JOKER ---
      container.querySelectorAll('[data-reg-singer]').forEach((b) => {
        b.addEventListener('click', () => {
          reg.singerId = b.dataset.regSinger;
          render();
        });
      });

      container.querySelector('#btn-reg-draw')?.addEventListener('click', async () => {
        const s = await ensureSession();
        const deck = await loadDeck('regisseur');
        let draw = drawCardWithoutRepeat(deck, s.values.usedCards.regisseur);
        if (draw.exhausted) {
          await updateDuoSession((v) => { v.usedCards.regisseur = []; });
          draw = drawCardWithoutRepeat(deck, []);
        }
        if (!draw.card) {
          showToast('Keine aktiven Regisseur-Karten im Deck.', 'warn');
          return;
        }
        await updateDuoSession((v) => { v.usedCards.regisseur = draw.nextUsedIds; });
        reg.card = draw.card;
        reg.phase = 'privacy';
        cueFeedback(40, 760);
        render();
      });

      container.querySelector('#btn-reg-show')?.addEventListener('click', () => {
        reg.phase = 'card';
        cueFeedback(35, 860);
        render();
      });

      container.querySelector('#btn-reg-hide')?.addEventListener('click', () => {
        reg.phase = 'hidden';
        cueFeedback(30, 740);
        render();
      });

      const finishRegisseur = async (pts, label) => {
        await updateDuoSession((v) => {
          v.regisseurRounds = (v.regisseurRounds || 0) + 1;
          v.teamScore += pts;
          v.highlights.push(`Sofa-Regisseur: „${reg.card?.titel}“ (${label})`);
        });
        appState.emit('duo:regisseur_played', { titel: reg.card?.titel });
        cueFeedback(60, 880);
        const idx = players.findIndex((p) => p.id === reg.singerId);
        reg.singerId = players[(idx + 1) % players.length]?.id || 'nico';
        reg.phase = 'pick';
        reg.card = null;
        showToast(`🎬 ${label} (+${pts} Pkt)`, 'ok');
        render();
      };
      container.querySelector('#btn-reg-done-hit')?.addEventListener('click', () => finishRegisseur(10, 'Szene erraten'));
      container.querySelector('#btn-reg-done-fun')?.addEventListener('click', () => finishRegisseur(6, 'Großes Kino'));

      container.querySelectorAll('[data-use-joker]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const pid = btn.dataset.useJoker;
          const s = await ensureSession();
          const deck = await loadDeck('joker');
          let draw = drawCardWithoutRepeat(deck, s.values.usedCards.joker);
          if (draw.exhausted) draw = drawCardWithoutRepeat(deck, []);
          if (!draw.card) {
            showToast('Keine aktiven Joker-Karten im Deck.', 'warn');
            return;
          }
          await updateDuoSession((v) => {
            v.jokersUsed[pid] = draw.card.titel;
            v.usedCards.joker = draw.nextUsedIds;
            v.teamScore += 5;
          });
          reg.activeJokerCard = draw.card;
          appState.emit('duo:joker_used', { playerId: pid, titel: draw.card.titel });
          cueFeedback([50, 40, 80], 900);
          showToast(`🃏 Regie-Joker gezückt: ${draw.card.titel}!`, 'ok');
          render();
        });
      });

      // --- 3. BLIND-A/B-QUIZ ---
      container.querySelector('#btn-quiz-quick-rec')?.addEventListener('click', async () => {
        try {
          if (!audioEngine.running) await audioEngine.start();
          quiz.recordingDemo = true;
          render();
          audioEngine.startRecording({
            maxSeconds: 2.0,
            preRollSeconds: 0.1,
            onAutoStop: async (clip) => {
              quiz.recordingDemo = false;
              if (clip && clip.durationSec >= 0.3) {
                const p = appState.person;
                const saved = await putBlob({
                  person: p.id,
                  blob: clip.wavBlob,
                  blob16: clip.wav16Blob,
                  sampleRate: clip.sampleRate,
                  durationSec: clip.durationSec,
                });
                await putRecord({
                  person: p.id,
                  type: 'quick_check',
                  module: 'M-I',
                  files: [saved.id],
                  values: {
                    goal: 'Quiz-Take',
                    durationSec: Math.round(clip.durationSec * 10) / 10,
                    medianNote: midiToNoteName(clip.metrics.medianPitchHz ? 69 + 12 * Math.log2(clip.metrics.medianPitchHz / 440) : 69),
                    medianPitchHz: clip.metrics.medianPitchHz,
                    ringRatioDb: clip.metrics.ringRatioDb,
                    centroidHz: clip.metrics.centroidHz,
                    ltasBandsDb: clip.metrics.ltasBandsDb,
                  },
                });
                showToast('Take gespeichert ✓', 'ok');
                await loadNextQuizPair();
              }
              if (!unmounted) render();
            },
          });
        } catch (err) {
          quiz.recordingDemo = false;
          showToast(err.message, 'err');
          render();
        }
      });

      container.querySelector('#btn-quiz-reload')?.addEventListener('click', async () => {
        await loadNextQuizPair();
        render();
      });

      container.querySelector('#btn-quiz-play-a')?.addEventListener('click', async () => {
        const entry = await getBlob(quiz.pairInfo?.pair?.[0]?.blobId);
        if (entry?.blob) playAudioBlob(entry.blob);
      });

      container.querySelector('#btn-quiz-play-b')?.addEventListener('click', async () => {
        const entry = await getBlob(quiz.pairInfo?.pair?.[1]?.blobId);
        if (entry?.blob) playAudioBlob(entry.blob);
      });

      container.querySelectorAll('[data-quiz-pick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const [who, pick] = btn.dataset.quizPick.split(':');
          if (who === 'nico') quiz.nicoPick = pick;
          if (who === 'thomas') quiz.thomasPick = pick;
          render();
        });
      });

      container.querySelector('#btn-quiz-reveal')?.addEventListener('click', async () => {
        if (!quiz.nicoPick || !quiz.thomasPick) return;
        quiz.revealed = true;
        const agreed = quiz.nicoPick === quiz.thomasPick;
        await ensureSession();
        await updateDuoSession((v) => {
          v.quizStats.rounds = (v.quizStats.rounds || 0) + 1;
          if (agreed) {
            v.quizStats.agreeDuo = (v.quizStats.agreeDuo || 0) + 1;
            v.teamScore += 10;
          } else {
            v.teamScore += 6;
          }
          if (quiz.pairInfo?.pairKey && !v.usedQuizPairs.includes(quiz.pairInfo.pairKey)) {
            v.usedQuizPairs.push(quiz.pairInfo.pairKey);
          }
        });
        appState.emit('duo:quiz_played', { agreed });
        cueFeedback(50, 840);
        render();
      });

      container.querySelector('#btn-quiz-ai')?.addEventListener('click', async () => {
        if (quiz.aiBusy || quiz.aiResult || !quiz.pairInfo) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false && !aiClient.transport) {
          quiz.aiOfflineMsg = 'Offline – KI-Begründung später wenn wieder Netz da ist.';
          showToast('Offline – später', 'warn');
          render();
          return;
        }
        quiz.aiBusy = true;
        quiz.aiOfflineMsg = '';
        render();
        try {
          const [tA, tB] = quiz.pairInfo.pair;
          const bA = await getBlob(tA.blobId);
          const bB = await getBlob(tB.blobId);
          const audioParts = [];
          if (bA?.blob16 || bA?.blob) audioParts.push(await blobToAudioPart(bA.blob16 || bA.blob));
          if (bB?.blob16 || bB?.blob) audioParts.push(await blobToAudioPart(bB.blob16 || bB.blob));
          if (audioParts.length < 2) {
            showToast('Mindestens eine Aufnahme dieses Paars fehlt lokal – bitte nächstes Paar laden.', 'warn', 3500);
            return;
          }

          const payload = {
            vergleichsgrund: quiz.pairInfo.reason,
            ltas_aehnlichkeit: quiz.pairInfo.similarity,
            tipp_nico: quiz.nicoPick,
            tipp_thomas: quiz.thomasPick,
            take_a: {
              person: tA.personName,
              quelle: tA.sourceLabel,
              tag: tA.tag,
              ring_ratio_db: tA.ringRatioDb,
              centroid_hz: tA.centroidHz,
            },
            take_b: {
              person: tB.personName,
              quelle: tB.sourceLabel,
              tag: tB.tag,
              ring_ratio_db: tB.ringRatioDb,
              centroid_hz: tB.centroidHz,
            },
          };

          const res = await aiClient.invoke({
            taskType: 'duo_quiz_explain',
            variableText: `Metadaten (JSON). Audio 1 = Take A, Audio 2 = Take B:\n${JSON.stringify(payload, null, 2)}`,
            audioParts,
            thinkingLevel: 'MEDIUM',
            personId: appState.activePersonId,
            allowQueue: false,
          });
          if (res.queued) {
            quiz.aiOfflineMsg = 'Offline – später';
          } else {
            quiz.aiResult = { ...res.data, _costUsd: res.usage?.costUsd };
            const duoPick = quiz.nicoPick === quiz.thomasPick ? quiz.nicoPick : null;
            await updateDuoSession((v) => {
              v.quizStats.aiRounds = (v.quizStats.aiRounds || 0) + 1;
              if (duoPick && duoPick === res.data.freier) {
                v.quizStats.agreeAi = (v.quizStats.agreeAi || 0) + 1;
                v.teamScore += 5;
              }
            });
            showToast(`✨ KI-Begründung fertig ($${Number(res.usage?.costUsd || 0).toFixed(4)})`, 'ok');
          }
        } catch (err) {
          showToast(err.message, 'err', 4000);
        } finally {
          quiz.aiBusy = false;
          if (!unmounted) render();
        }
      });

      container.querySelector('#btn-quiz-next')?.addEventListener('click', async () => {
        await loadNextQuizPair();
        render();
      });

      // --- 4. ECHO-BATTLE ---
      container.querySelectorAll('[data-echo-level]').forEach((b) => {
        b.addEventListener('click', async () => {
          drone.stop();
          const lvl = Number(b.dataset.echoLevel);
          await ensureSession();
          await updateDuoSession((v) => { v.echoState.level = lvl; });
          echo.pattern = null;
          echo.phase = 'ready';
          echo.turnResults = [];
          echo.activeTurnIdx = 0;
          render();
        });
      });

      container.querySelector('#chk-echo-falsetto')?.addEventListener('change', async (e) => {
        drone.stop();
        await ensureSession();
        await updateDuoSession((v) => { v.echoState.falsettoMode = e.target.checked; });
        echo.pattern = null;
        echo.phase = 'ready';
        echo.turnResults = [];
        render();
      });

      container.querySelector('#btn-echo-play')?.addEventListener('click', async () => {
        const s = await ensureSession();
        const es = s.values.echoState;
        if (!echo.pattern) {
          echo.pattern = generateEchoPattern(appState.person, es.level, { falsetto: es.falsettoMode });
          echo.activeTurnIdx = 0;
          echo.turnResults = [];
        }
        echo.phase = 'listening';
        await render();
        if (unmounted || activeView !== 'echo') return;
        drone.playPattern(
          echo.pattern.segments,
          (idx) => {
            container.querySelectorAll('[data-echo-note]').forEach((el) => {
              el.classList.toggle('active', Number(el.dataset.echoNote) === idx);
            });
          },
          () => {
            if (unmounted) return;
            echo.phase = 'ready';
            render();
          }
        );
      });

      const finishEchoTurn = async () => {
        clearTimeout(echo.recTimer);
        echo.recTimer = null;
        if (echo.phase !== 'singing') return;
        const pairPlayers = players.slice(0, 2);
        const curPlayer = pairPlayers[echo.activeTurnIdx] || pairPlayers[0];
        const targetMidis = (echo.pattern?.notes || []).map((n) => n.midi);
        const score = scoreEchoAttempt(echo.frames, targetMidis);
        echo.turnResults.push({ playerName: curPlayer.name, score });

        if (echo.activeTurnIdx < pairPlayers.length - 1) {
          echo.activeTurnIdx++;
          echo.phase = 'ready';
          cueFeedback(45, 760);
          showToast(`${curPlayer.name}: ${score.pct} % – jetzt ${pairPlayers[echo.activeTurnIdx].name}!`, 'info');
          render();
        } else {
          // Both repeated! Evaluate team round
          const avgPct = Math.round(echo.turnResults.reduce((s, r) => s + r.score.pct, 0) / echo.turnResults.length);
          const teamPassed = avgPct >= 50 || echo.turnResults.some((r) => r.score.passed);
          echo.lastTeamPassed = teamPassed;
          echo.phase = 'result';

          let reachedLevel3 = false;
          await updateDuoSession((v) => {
            v.echoRounds = (v.echoRounds || 0) + 1;
            const pts = Math.max(4, Math.round(avgPct / 10) + (teamPassed ? 5 : 0));
            v.teamScore += pts;
            if (teamPassed) {
              v.echoState.streak = (v.echoState.streak || 0) + 1;
              v.echoState.bestStreak = Math.max(v.echoState.bestStreak || 0, v.echoState.streak);
              if (v.echoState.level < 3 && v.echoState.streak % 2 === 0) {
                v.echoState.level += 1;
              }
              v.echoState.bestLevel = Math.max(v.echoState.bestLevel || 1, v.echoState.level);
              if (v.echoState.level >= 3 || echo.pattern?.level >= 3) reachedLevel3 = true;
              if (v.echoState.streak >= 2) {
                v.highlights.push(`Echo-Battle Streak ${v.echoState.streak} (Level ${v.echoState.level})`);
              }
            } else {
              v.echoState.streak = 0;
            }
          });
          if (reachedLevel3) appState.emit('duo:echo_l3', { level: 3 });
          cueFeedback(teamPassed ? [50, 40, 100] : 50, teamPassed ? 900 : 500);
          render();
        }
      };

      container.querySelector('#btn-echo-sing')?.addEventListener('click', async () => {
        try {
          if (!audioEngine.running) await audioEngine.start();
          appState.acquireWakeLock();
          echo.frames = [];
          echo.phase = 'singing';
          render();
          const maxMs = Math.max(3000, (echo.pattern?.notes?.length || 3) * 1100 + 1200);
          echo.recTimer = setTimeout(() => {
            if (!unmounted && echo.phase === 'singing') finishEchoTurn();
          }, maxMs);
        } catch (err) {
          showToast(err.message, 'err');
        }
      });

      container.querySelector('#btn-echo-stop-sing')?.addEventListener('click', finishEchoTurn);

      container.querySelector('#btn-echo-next')?.addEventListener('click', () => {
        echo.pattern = null;
        echo.turnResults = [];
        echo.activeTurnIdx = 0;
        echo.phase = 'ready';
        render();
      });

      // --- 5. SUMM-RÄTSEL ---
      container.querySelectorAll('[data-summ-hummer]').forEach((b) => {
        b.addEventListener('click', () => {
          summ.hummerId = b.dataset.summHummer;
          render();
        });
      });

      const stopSummRec = (clip) => {
        clearInterval(summ.recTimer);
        summ.recTimer = null;
        summ.recording = false;
        if (!clip || clip.durationSec < 0.3) {
          showToast('Aufnahme zu kurz.', 'warn');
          render();
          return;
        }
        summ.clip = clip;
        summ.wrongGuesses = 0;
        summ.aiHint = '';
        summ.aiOfflineMsg = '';
        summ.revealTitle = '';
        summ.phase = 'pass';
        cueFeedback(45, 780);
        render();
      };

      container.querySelector('#btn-summ-rec')?.addEventListener('click', async () => {
        if (summ.recording) {
          stopSummRec(audioEngine.stopRecording());
          return;
        }
        try {
          if (!audioEngine.running) await audioEngine.start();
          summ.countdown = 10;
          summ.recording = true;
          audioEngine.startRecording({
            maxSeconds: 10,
            preRollSeconds: 0.1,
            onAutoStop: (clip) => { if (!unmounted) stopSummRec(clip); },
          });
          summ.recTimer = setInterval(() => {
            summ.countdown = Math.max(0, summ.countdown - 1);
            const btn = container.querySelector('#btn-summ-rec');
            if (btn) btn.textContent = `⏹ Stopp (${summ.countdown} s)`;
          }, 1000);
          render();
        } catch (err) {
          showToast(err.message, 'err');
        }
      });

      container.querySelector('#btn-summ-to-guess')?.addEventListener('click', () => {
        summ.phase = 'guess';
        render();
      });

      container.querySelector('#btn-summ-play')?.addEventListener('click', () => {
        if (summ.clip?.wavBlob) playAudioBlob(summ.clip.wavBlob);
      });

      container.querySelector('#btn-summ-wrong')?.addEventListener('click', () => {
        summ.wrongGuesses += 1;
        cueFeedback(40, 460);
        render();
      });

      container.querySelector('#btn-summ-to-reveal')?.addEventListener('click', () => {
        summ.phase = 'reveal';
        render();
      });

      container.querySelector('#btn-summ-ai-hint')?.addEventListener('click', async () => {
        if (summ.aiHintBusy || !summ.clip) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false && !aiClient.transport) {
          summ.aiOfflineMsg = 'Offline – KI-Tipp später wenn wieder Netz da ist.';
          showToast('Offline – später', 'warn');
          render();
          return;
        }
        summ.aiHintBusy = true;
        summ.aiOfflineMsg = '';
        render();
        try {
          const audioPart = await blobToAudioPart(summ.clip.wav16Blob);
          const res = await aiClient.invoke({
            taskType: 'duo_hum_hint',
            variableText: `Summ-Aufnahme (${summ.clip.durationSec.toFixed(1)} s). Der Ratende hatte ${summ.wrongGuesses} Fehlversuche. Gib einen Tipp ohne Titel oder Band zu verraten.`,
            audioParts: [audioPart],
            thinkingLevel: 'LOW',
            personId: appState.activePersonId,
            allowQueue: false,
          });
          if (res.queued) {
            summ.aiOfflineMsg = 'Offline – später';
          } else {
            summ.aiHint = res.data.tipp;
            showToast(`✨ KI-Tipp bereit ($${Number(res.usage?.costUsd || 0).toFixed(4)})`, 'ok');
          }
        } catch (err) {
          showToast(err.message, 'err', 4000);
        } finally {
          summ.aiHintBusy = false;
          if (!unmounted) render();
        }
      });

      container.querySelector('#inp-summ-title')?.addEventListener('input', (e) => {
        summ.revealTitle = e.target.value;
      });

      const finishSumm = async (hit) => {
        const title = summ.revealTitle.trim() || 'Gesummter Song';
        await ensureSession();
        await updateDuoSession((v) => {
          v.summRounds = (v.summRounds || 0) + 1;
          if (hit) {
            v.summHits = (v.summHits || 0) + 1;
            v.teamScore += 10;
            v.highlights.push(`Summ-Rätsel: „${title}“ erraten (+10 Pkt)`);
          } else {
            v.teamScore += 3;
          }
        });
        if (hit) appState.emit('duo:summ_hit', { title });
        cueFeedback(hit ? [50, 40, 90] : 40, hit ? 900 : 540);
        showToast(hit ? `🎉 „${title}“ erraten (+10 Pkt)!` : `Auflösung: „${title}“ (+3 Pkt)`, 'ok');
        const idx = players.findIndex((p) => p.id === summ.hummerId);
        summ.hummerId = players[(idx + 1) % players.length]?.id || 'nico';
        summ.phase = 'record';
        summ.clip = null;
        render();
      };
      container.querySelector('#btn-summ-finish-hit')?.addEventListener('click', () => finishSumm(true));
      container.querySelector('#btn-summ-finish-miss')?.addEventListener('click', () => finishSumm(false));

      // --- 6. BINGO ---
      container.querySelectorAll('[data-bingo-idx]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const idx = Number(btn.dataset.bingoIdx);
          let newLine = false;
          let justFull = false;
          let lineCountNow = 0;
          await ensureSession();
          await updateDuoSession((v) => {
            const cell = v.bingo.cells[idx];
            if (!cell) return;
            cell.checked = !cell.checked;
            cell.tickedAt = cell.checked ? new Date().toISOString() : null;
            const res = syncBingoProgress(v);
            newLine = res.newLine;
            justFull = res.justFull;
            lineCountNow = res.info.lineCount;
          });
          if (justFull || newLine) {
            bingoCelebrate = true;
            cueFeedback(justFull ? [100, 60, 100, 60, 180] : [80, 50, 120], 920);
            showToast(justFull ? '🎉 VOLLE BINGO-KARTE! (+30 Pkt)' : '🎉 BINGO-LINIE! (+15 Pkt)', 'ok', 3500);
          } else {
            if (lineCountNow === 0) bingoCelebrate = false;
            cueFeedback(30, 740);
          }
          render();
        });
      });

      container.querySelector('#btn-bingo-reroll')?.addEventListener('click', async () => {
        const pool = await loadDeck('bingo');
        const nextBoard = generateBingoBoard(pool);
        bingoCelebrate = false;
        await ensureSession();
        await updateDuoSession((v) => {
          v.bingo = { cells: nextBoard, linesCompleted: 0, fullCard: false, rewardedLines: [], fullCardRewarded: false };
        });
        showToast('Neues 3×3-Bingo-Brett gezogen!', 'info');
        render();
      });

      // --- 7. PAUSEN-SPIELE ---
      container.querySelector('#btn-pausen-other')?.addEventListener('click', async () => {
        clearInterval(pausen.timer);
        pausen.timer = null;
        await preparePausenCard();
        render();
      });

      container.querySelector('#btn-pausen-timer')?.addEventListener('click', () => {
        if (pausen.running) {
          clearInterval(pausen.timer);
          pausen.timer = null;
          pausen.running = false;
          render();
          return;
        }
        pausen.running = true;
        appState.acquireWakeLock();
        pausen.timer = setInterval(() => {
          pausen.secondsLeft = Math.max(0, pausen.secondsLeft - 1);
          const el = container.querySelector('#pausen-timer-display');
          if (el) el.textContent = formatTimeSec(pausen.secondsLeft);
          if (pausen.secondsLeft <= 0) {
            clearInterval(pausen.timer);
            pausen.timer = null;
            pausen.running = false;
            cueFeedback([80, 60, 120], 860);
            showToast('Pause geschafft! Jetzt „Reset geloggt“ tippen.', 'ok');
            render();
          }
        }, 1000);
        render();
      });

      container.querySelector('#btn-pausen-reset-timer')?.addEventListener('click', () => {
        clearInterval(pausen.timer);
        pausen.timer = null;
        pausen.running = false;
        pausen.secondsLeft = Number(pausen.card?.dauer_sek || 90);
        render();
      });

      container.querySelector('#btn-pausen-quiet')?.addEventListener('click', async () => {
        if (pausen.quietMeterOn) {
          pausen.quietMeterOn = false;
          render();
          return;
        }
        try {
          if (!audioEngine.running) await audioEngine.start();
          pausen.quietMeterOn = true;
          pausen.peakDb = -60;
          render();
        } catch (err) {
          showToast(err.message, 'err');
        }
      });

      container.querySelector('#btn-pausen-log-reset')?.addEventListener('click', async () => {
        clearInterval(pausen.timer);
        pausen.timer = null;
        pausen.running = false;
        const durMin = Math.max(1.5, Math.round(((Number(pausen.card?.dauer_sek || 120)) / 60) * 10) / 10);
        await ensureSession();
        await logAmpelReset({
          personId: appState.activePersonId,
          song: `Pausen-Spiel: ${pausen.card?.titel || 'Reset'}`,
          durationMin: durMin,
        });
        await updateDuoSession((v) => {
          v.pauseGamesCompleted = (v.pauseGamesCompleted || 0) + 1;
          v.teamScore += 10;
          v.highlights.push(`Pausen-Spiel „${pausen.card?.titel || 'Reset'}“ → Ampel wieder grün`);
        });
        appState.emit('duo:pause_done', { titel: pausen.card?.titel });
        pausen.resetDone = true;
        cueFeedback([60, 40, 100], 880);
        showToast('✅ Reset in der Ampel geloggt (+10 Pkt)!', 'ok', 3200);
        render();
      });

      // --- 8. SONG-CHALLENGE ---
      container.querySelector('#btn-sc-goto-mod')?.addEventListener('click', () => {
        if (opts?.navigate) opts.navigate('songkarten');
      });

      container.querySelector('#btn-duosc-drone')?.addEventListener('click', () => {
        if (sc.card?.values?.midi) drone.toggle(sc.card.values.midi);
      });

      const finishSongChallengeRec = (clip) => {
        clearInterval(sc.recTimer);
        sc.recTimer = null;
        clearTimeout(sc.cueTimer);
        sc.cueTimer = null;
        sc.recording = false;
        drone.stop();
        if (!clip || clip.durationSec < 0.25) {
          render();
          return;
        }
        sc.clip = clip;
        sc.evalRes = evaluateHighNoteAttempt({
          medianPitchHz: clip.metrics?.medianPitchHz,
          targetMidi: sc.card.values.midi,
          ringRatioDb: clip.metrics?.ringRatioDb,
          ringBaselineDb: appState.person.ringBaselineDb,
        });
        render();
      };

      container.querySelector('#btn-duosc-sing')?.addEventListener('click', async () => {
        if (sc.recording) {
          finishSongChallengeRec(audioEngine.stopRecording());
          return;
        }
        try {
          if (!audioEngine.running) await audioEngine.start();
          sc.recording = true;
          sc.secondsLeft = 5;
          drone.start(sc.card.values.midi);
          render();
          sc.cueTimer = setTimeout(() => {
            if (unmounted || !sc.recording) return;
            drone.stop();
            audioEngine.startRecording({
              maxSeconds: 5,
              preRollSeconds: 0.1,
              onAutoStop: (clip) => { if (!unmounted) finishSongChallengeRec(clip); },
            });
            sc.recTimer = setInterval(() => {
              sc.secondsLeft = Math.max(0, sc.secondsLeft - 1);
              const b = container.querySelector('#btn-duosc-sing');
              if (b) b.textContent = `⏹ Stopp (${sc.secondsLeft} s)`;
            }, 1000);
          }, 400);
        } catch (err) {
          sc.recording = false;
          showToast(err.message, 'err');
          render();
        }
      });

      const judgeSongChallenge = async (ok) => {
        cleanupAudioAndTimers();
        const word = sc.card?.values?.word || 'High Note';
        await ensureSession();
        await updateDuoSession((v) => {
          v.songChallengeRounds = (v.songChallengeRounds || 0) + 1;
          if (ok) {
            v.songChallengeHits = (v.songChallengeHits || 0) + 1;
            v.teamScore += 10;
            v.highlights.push(`Song-Challenge „${word}“ gemeistert (+10 Pkt)`);
          } else {
            v.teamScore += 4;
          }
        });
        appState.emit('songcard:rated', { person: appState.activePersonId, cardId: sc.card?.values?.cardId, rating: ok ? 'sitzt' : 'wackelt' });
        cueFeedback(ok ? [50, 40, 90] : 40, ok ? 900 : 520);
        await drawNextSongChallenge();
        render();
      };
      container.querySelector('#btn-duosc-ok')?.addEventListener('click', () => judgeSongChallenge(true));
      container.querySelector('#btn-duosc-miss')?.addEventListener('click', () => judgeSongChallenge(false));

      // --- DECK EDITOR & AI GENERATOR ---
      container.querySelectorAll('[data-deck-tab]').forEach((b) => {
        b.addEventListener('click', () => {
          deckEd.deckId = b.dataset.deckTab;
          deckEd.editingCardId = null;
          deckEd.adding = false;
          deckEd.generatedCards = null;
          deckEd.aiOfflineMsg = '';
          render();
        });
      });

      container.querySelector('#btn-deck-add-toggle')?.addEventListener('click', () => {
        deckEd.adding = !deckEd.adding;
        render();
      });

      container.querySelector('#btn-cancel-new-card')?.addEventListener('click', () => {
        deckEd.adding = false;
        render();
      });

      container.querySelector('#btn-save-new-card')?.addEventListener('click', async () => {
        const titel = container.querySelector('#new-card-titel')?.value.trim();
        const anweisung = container.querySelector('#new-card-anweisung')?.value.trim();
        const alternative = container.querySelector('#new-card-alt')?.value.trim();
        if (!titel) {
          showToast('Bitte einen Titel eingeben.', 'warn');
          return;
        }
        await addCardToDeck(deckEd.deckId, { titel, anweisung, alternative });
        deckEd.adding = false;
        showToast(`Karte „${titel}“ hinzugefügt ✓`, 'ok');
        render();
      });

      container.querySelectorAll('[data-edit-card]').forEach((b) => {
        b.addEventListener('click', () => {
          deckEd.editingCardId = b.dataset.editCard;
          render();
        });
      });

      container.querySelector('#btn-cancel-edit')?.addEventListener('click', () => {
        deckEd.editingCardId = null;
        render();
      });

      container.querySelectorAll('[data-save-edit]').forEach((b) => {
        b.addEventListener('click', async () => {
          const cid = b.dataset.saveEdit;
          const titel = container.querySelector('#edit-card-titel')?.value.trim();
          const anweisung = container.querySelector('#edit-card-anweisung')?.value.trim();
          const alternative = container.querySelector('#edit-card-alt')?.value.trim();
          if (!titel) return;
          await updateCardInDeck(deckEd.deckId, cid, { titel, anweisung, alternative });
          deckEd.editingCardId = null;
          showToast('Karte aktualisiert ✓', 'ok');
          render();
        });
      });

      container.querySelectorAll('[data-toggle-card]').forEach((b) => {
        b.addEventListener('click', async () => {
          const nowDisabled = await toggleCardDisabled(deckEd.deckId, b.dataset.toggleCard);
          showToast(nowDisabled ? 'Karte deaktiviert.' : 'Karte aktiviert ✓', 'info', 1600);
          render();
        });
      });

      container.querySelector('#btn-deck-export')?.addEventListener('click', async () => {
        const bundle = await exportDeckBundleJson(deckEd.deckId);
        const dateStr = new Date().toISOString().slice(0, 10);
        triggerDownloadJson(bundle, `duo_deck_${deckEd.deckId}_${dateStr}.json`);
        showToast(`Deck „${DECK_META[deckEd.deckId].title}“ exportiert.`, 'ok');
      });

      container.querySelector('#inp-deck-import')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const res = await importPackageFile(file, appState.activePersonId);
        showToast(res.message, res.ok ? 'ok' : 'err', 3500);
        e.target.value = '';
        render();
      });

      container.querySelector('#btn-deck-ai-gen')?.addEventListener('click', async () => {
        if (deckEd.aiBusy) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false && !aiClient.transport) {
          deckEd.aiOfflineMsg = 'Offline – Kartengenerierung später wenn wieder Netz da ist.';
          showToast('Offline – später', 'warn');
          render();
          return;
        }
        deckEd.aiBusy = true;
        deckEd.aiOfflineMsg = '';
        render();
        try {
          const existing = await loadDeck(deckEd.deckId);
          const examples = existing.slice(0, 3).map(({ titel, anweisung, alternative }) => ({ titel, anweisung, alternative }));
          const existingTitles = existing.map((c) => c.titel);
          const payload = {
            deck: deckEd.deckId,
            deck_name: DECK_META[deckEd.deckId].title,
            beschreibung: DECK_META[deckEd.deckId].hint,
            beispiele: examples,
            bereits_vorhanden: existingTitles.slice(0, 25),
          };
          const res = await aiClient.invoke({
            taskType: 'duo_generate_cards',
            variableText: `Erstelle 5 neue Karten für dieses Deck (JSON-Kontext):\n${JSON.stringify(payload, null, 2)}`,
            thinkingLevel: 'LOW',
            personId: appState.activePersonId,
            allowQueue: false,
          });
          if (res.queued) {
            deckEd.aiOfflineMsg = 'Offline – später';
          } else {
            deckEd.generatedCards = (res.data.cards || []).map((c) => ({ ...c, keep: true }));
            showToast(`✨ ${deckEd.generatedCards.length} neue Karten vorgeschlagen ($${Number(res.usage?.costUsd || 0).toFixed(4)})`, 'ok');
          }
        } catch (err) {
          showToast(err.message, 'err', 4000);
        } finally {
          deckEd.aiBusy = false;
          if (!unmounted) render();
        }
      });

      container.querySelectorAll('[data-gen-keep]').forEach((chk) => {
        chk.addEventListener('change', (e) => {
          const idx = Number(chk.dataset.genKeep);
          if (deckEd.generatedCards?.[idx]) deckEd.generatedCards[idx].keep = e.target.checked;
        });
      });

      container.querySelector('#btn-gen-commit')?.addEventListener('click', async () => {
        const chosen = (deckEd.generatedCards || []).filter((c) => c.keep);
        for (const c of chosen) {
          await addCardToDeck(deckEd.deckId, { titel: c.titel, anweisung: c.anweisung, alternative: c.alternative });
        }
        deckEd.generatedCards = null;
        showToast(`${chosen.length} Karte(n) ins Deck übernommen ✓`, 'ok');
        render();
      });

      container.querySelector('#btn-gen-discard')?.addEventListener('click', () => {
        deckEd.generatedCards = null;
        render();
      });
    }

    await render();
    const unsubSession = appState.on('duo:session_change', () => {
      if (!unmounted && (activeView === 'hub' || activeView === 'bingo')) render();
    });
    const unsubPerson = appState.on('person:change', async () => {
      if (unmounted) return;
      if (activeView === 'songchallenge') {
        cleanupAudioAndTimers();
        sc.card = null;
        await drawNextSongChallenge();
        render();
      } else if (activeView === 'echo') {
        render();
      }
    });

    return () => {
      unmounted = true;
      cleanupAudioAndTimers();
      unsubFrame();
      unsubSession();
      unsubPerson();
    };
  },
};
