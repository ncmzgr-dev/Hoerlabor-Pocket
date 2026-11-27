// Shared evening session state (duo_session record in IndexedDB) +
// global event bridge for automatic Co-op-Abend-Bingo ticks across modules +
// 1-tap summary transfer into M-C Tagesform-Log for both Nico and Thomas.

import { appState } from '../../core/state.js';
import { listRecords, putRecord, cryptoId } from '../../core/storage.js';
import { cueFeedback } from '../../core/audio/drone.js';
import { showToast } from '../../core/ui.js';
import { getTodayAmpelSummary } from '../ampel/index.js';
import {
  buildEveningSummary,
  detectBingoLines,
  generateBingoBoard,
  matchBingoEventToCell,
} from './logic.js';
import { loadDeck } from './decks.js';

const SHARED_SESSION_OWNER = 'nico';

export async function getActiveDuoSession() {
  const all = await listRecords({ type: 'duo_session' });
  return all.find((r) => r.values?.active === true) || null;
}

export async function listPastDuoSessions() {
  const all = await listRecords({ type: 'duo_session' });
  return all.filter((r) => r.values?.active !== true).slice(0, 10);
}

export async function startDuoSession({ guestNames = [] } = {}) {
  const existing = await getActiveDuoSession();
  if (existing) return existing;

  const bingoPool = await loadDeck('bingo');
  const boardCells = generateBingoBoard(bingoPool);

  const players = [
    { id: 'nico', name: appState.persons.nico?.name || 'Nico', isGuest: false },
    { id: 'thomas', name: appState.persons.thomas?.name || 'Thomas', isGuest: false },
    ...guestNames
      .map((n) => String(n || '').trim())
      .filter(Boolean)
      .map((name, i) => ({ id: `guest_${i + 1}_${cryptoId().slice(0, 4)}`, name, isGuest: true })),
  ];

  const rec = await putRecord({
    id: `duo_${cryptoId()}`,
    person: SHARED_SESSION_OWNER,
    type: 'duo_session',
    module: 'M-L',
    files: [],
    values: {
      active: true,
      startedAt: new Date().toISOString(),
      endedAt: null,
      players,
      teamScore: 0,
      playerScores: Object.fromEntries(players.map((p) => [p.id, 0])),
      usedCards: {
        roulette: [],
        regisseur: [],
        joker: [],
        pausen: [],
        songchallenge: [],
      },
      usedQuizPairs: [],
      jokersUsed: {},
      rouletteRounds: 0,
      rouletteHits: 0,
      rouletteStats: {}, // { [titel]: { sung: n, recognized: n } }
      regisseurRounds: 0,
      echoRounds: 0,
      echoState: { level: 1, bestLevel: 1, streak: 0, bestStreak: 0, falsettoMode: false },
      quizStats: { rounds: 0, agreeDuo: 0, aiRounds: 0, agreeAi: 0 },
      summRounds: 0,
      summHits: 0,
      pauseGamesCompleted: 0,
      songChallengeRounds: 0,
      songChallengeHits: 0,
      bingo: {
        cells: boardCells,
        linesCompleted: 0,
        fullCard: false,
        rewardedLines: [],
        fullCardRewarded: false,
      },
      highlights: [],
      summaryText: '',
      loggedToEveningLog: false,
    },
  });

  appState.emit('duo:session_change', rec);
  return rec;
}

let sessionWriteQueue = Promise.resolve();

export function updateDuoSession(mutator) {
  const run = async () => {
    const session = await getActiveDuoSession();
    if (!session) return null;
    const copy = structuredClone(session);
    await mutator(copy.values, copy);
    await putRecord(copy);
    appState.emit('duo:session_change', copy);
    return copy;
  };
  const next = sessionWriteQueue.then(run, run);
  sessionWriteQueue = next.catch(() => {});
  return next;
}

export async function addGuestToSession(guestName) {
  const clean = String(guestName || '').trim();
  if (!clean) return null;
  return updateDuoSession((v) => {
    if (v.players.some((p) => p.name.toLowerCase() === clean.toLowerCase())) return;
    const id = `guest_${cryptoId().slice(0, 6)}`;
    v.players.push({ id, name: clean, isGuest: true });
    v.playerScores[id] = 0;
  });
}

export async function endDuoSession() {
  const session = await getActiveDuoSession();
  if (!session) return null;
  const copy = structuredClone(session);
  copy.values.active = false;
  copy.values.endedAt = new Date().toISOString();
  copy.values.summaryText = buildEveningSummary(copy.values);
  await putRecord(copy);
  appState.emit('duo:session_change', copy);
  return copy;
}

// Write evening summary into M-C Tagesform-Log for both Nico and Thomas.
export async function copySummaryToEveningLog(sessionRec) {
  if (!sessionRec?.values) return false;
  const summary = sessionRec.values.summaryText || buildEveningSummary(sessionRec.values);
  for (const personId of ['nico', 'thomas']) {
    const ampel = await getTodayAmpelSummary(personId);
    await putRecord({
      person: personId,
      type: 'evening_log',
      module: 'M-C',
      files: [],
      values: {
        freshness: 4,
        singMinutes: ampel.eval.totalSingMin || 0,
        pauseCount: Math.max(ampel.eval.resetCount || 0, sessionRec.values.pauseGamesCompleted || 0),
        pauseMinutes: 3,
        note: summary,
      },
    });
  }
  const updated = structuredClone(sessionRec);
  updated.values.loggedToEveningLog = true;
  await putRecord(updated);
  appState.emit('duo:session_change', updated);
  return true;
}

// Apply Bingo line/full-card scoring idempotently (no double rewards on re-toggle).
export function syncBingoProgress(v) {
  if (!v.bingo) return { newLine: false, justFull: false, info: detectBingoLines([]) };
  const info = detectBingoLines(v.bingo.cells);
  v.bingo.linesCompleted = info.lineCount;
  v.bingo.fullCard = info.fullCard;
  if (!Array.isArray(v.bingo.rewardedLines)) v.bingo.rewardedLines = [];

  let newLine = false;
  for (const line of info.lines) {
    const key = line.join('-');
    if (!v.bingo.rewardedLines.includes(key)) {
      v.bingo.rewardedLines.push(key);
      v.teamScore = (v.teamScore || 0) + 15;
      v.highlights.push('Bingo-Linie komplett (+15 Pkt)!');
      newLine = true;
    }
  }

  let justFull = false;
  if (info.fullCard && !v.bingo.fullCardRewarded) {
    v.bingo.fullCardRewarded = true;
    v.teamScore = (v.teamScore || 0) + 30;
    v.highlights.push('Volle 3×3 Bingo-Karte geschafft! 🎉');
    justFull = true;
  }
  return { newLine, justFull, info };
}

// Auto-tick a Bingo cell on the active session when an app/game event fires.
export async function triggerBingoAutoTick(eventKey) {
  let result = { ticked: false, cellTitle: '', newLine: false, fullCard: false };
  await updateDuoSession((v) => {
    if (!v?.bingo?.cells) return;
    const idx = matchBingoEventToCell(v.bingo.cells, eventKey);
    if (idx < 0) return;
    const cell = v.bingo.cells[idx];
    if (!cell || cell.checked) return;
    cell.checked = true;
    cell.autoTicked = true;
    cell.tickedAt = new Date().toISOString();

    const { newLine, justFull } = syncBingoProgress(v);
    result = { ticked: true, cellTitle: cell.titel, newLine, fullCard: justFull };
  });

  if (result.ticked) {
    if (result.fullCard) {
      cueFeedback([100, 60, 100, 60, 180], 980);
      showToast(`🎉 Volle Bingo-Karte! („${result.cellTitle}“) +30 Pkt`, 'ok', 4000);
    } else if (result.newLine) {
      cueFeedback([80, 50, 120], 880);
      showToast(`🎉 Bingo-Linie! Feld „${result.cellTitle}“ abgehakt (+15 Pkt)`, 'ok', 3600);
    } else {
      cueFeedback(45, 760);
      showToast(`🎯 Bingo-Auto-Tick: „${result.cellTitle}“ ✓`, 'ok', 2500);
    }
  }
  return result;
}

let listenersInitialized = false;
export function initDuoEventListeners() {
  if (listenersInitialized) return;
  listenersInitialized = true;

  const events = [
    'ampel:reset',
    'gold:saved',
    'loop:mastered',
    'songcard:rated',
    'duo:echo_l3',
    'duo:quiz_played',
    'duo:roulette_hit',
    'duo:regisseur_played',
    'duo:pause_done',
    'duo:summ_hit',
    'duo:joker_used',
  ];

  for (const ev of events) {
    appState.on(ev, () => {
      triggerBingoAutoTick(ev).catch(() => {});
    });
  }
}
