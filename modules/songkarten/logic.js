// Pure, Node-testable logic for Song-Karten (M-J):
// Leitner-light spaced repetition (neu -> wackelt -> sitzt), due queue ordering,
// pitch target evaluation (±30 ct), ring delta, filtering, and package validation.

import { PITCH_TOLERANCE_CENTS, centsBetween, midiToHz } from '../../core/constants.js';

export const LEITNER_BOXES = ['neu', 'wackelt', 'sitzt'];
export const DEFAULT_DAILY_GOAL = 10;
export const SITZT_SESSION_INTERVAL = 5;

export function validateSongcardsPackage(data) {
  if (!data || typeof data !== 'object') return false;
  if (data.format !== 'hoerlabor-songcards') return false;
  if (Number(data.version) !== 1) return false;
  if (!Array.isArray(data.songs)) return false;
  return true;
}

export function getCardBox(progressRecord) {
  const b = progressRecord?.values?.box;
  return LEITNER_BOXES.includes(b) ? b : 'neu';
}

// Compute updated Leitner progress values after a rating ('wackelt' | 'sitzt').
export function computeNextLeitnerState(prevValues = {}, rating, sessionIndex = 1, lastResult = null) {
  const attempts = Number(prevValues.attempts || 0) + 1;
  const nowIso = new Date().toISOString();
  const isSitzt = rating === 'sitzt';
  const box = isSitzt ? 'sitzt' : 'wackelt';
  const nextDueSession = isSitzt ? Number(sessionIndex || 1) + SITZT_SESSION_INTERVAL : Number(sessionIndex || 1);

  return {
    ...prevValues,
    box,
    attempts,
    lastAttemptAt: nowIso,
    lastRating: box,
    lastResult: lastResult || prevValues.lastResult || null,
    nextDueSession,
  };
}

// Filter and order cards for Leitner-light training:
// 1. 'wackelt' first (oldest attempted first)
// 2. 'neu' next
// 3. 'sitzt' due when nextDueSession <= sessionIndex (every ~5th session)
export function selectDueCards(cardRecords, progressByCardId, sessionIndex = 1, filters = {}) {
  const {
    cardType = 'high',
    mode = 'ALL',
    vowelId = 'ALL',
    songId = 'ALL',
    personOnly = false,
    activePersonId = 'nico',
    excludeIds = new Set(),
  } = filters;

  const filteredAll = (cardRecords || []).filter((rec) => {
    const v = rec.values || {};
    if (cardType && cardType !== 'ALL' && v.cardType !== cardType) return false;
    if (mode && mode !== 'ALL' && (v.mode || '') !== mode) return false;
    if (vowelId && vowelId !== 'ALL' && (v.hints?.vokal_id || '') !== vowelId) return false;
    if (songId && songId !== 'ALL' && v.songId !== songId) return false;
    if (personOnly && v.origPerson && v.origPerson !== activePersonId) return false;
    return true;
  });

  // Tally box counts across all matching cards (before excluding skipped cards in this pass)
  let totalWackelt = 0;
  let totalNeu = 0;
  let totalSitzt = 0;
  for (const rec of filteredAll) {
    const box = getCardBox(progressByCardId.get(rec.values?.cardId) || null);
    if (box === 'wackelt') totalWackelt++;
    else if (box === 'sitzt') totalSitzt++;
    else totalNeu++;
  }

  const filtered = filteredAll.filter((rec) => !(excludeIds && excludeIds.has(rec.values?.cardId)));

  const wackelt = [];
  const neu = [];
  const sitztDue = [];
  const sitztLater = [];

  for (const rec of filtered) {
    const cid = rec.values?.cardId;
    const prog = progressByCardId.get(cid) || null;
    const box = getCardBox(prog);
    const lastAt = prog?.values?.lastAttemptAt ? Date.parse(prog.values.lastAttemptAt) : 0;
    const nextDue = Number(prog?.values?.nextDueSession ?? 0);

    if (box === 'wackelt') {
      wackelt.push({ rec, prog, box, lastAt });
    } else if (box === 'neu') {
      neu.push({ rec, prog, box, lastAt });
    } else if (nextDue <= Number(sessionIndex || 1)) {
      sitztDue.push({ rec, prog, box, lastAt });
    } else {
      sitztLater.push({ rec, prog, box, lastAt });
    }
  }

  wackelt.sort((a, b) => a.lastAt - b.lastAt);
  sitztDue.sort((a, b) => a.lastAt - b.lastAt);
  sitztLater.sort((a, b) => a.lastAt - b.lastAt);

  const due = [...wackelt, ...neu, ...sitztDue];
  return {
    due: due.map((x) => x.rec),
    allFiltered: [...due, ...sitztLater].map((x) => x.rec),
    counts: {
      total: filteredAll.length,
      wackelt: totalWackelt,
      neu: totalNeu,
      sitzt: totalSitzt,
      dueCount: due.length,
    },
  };
}

// Evaluate a 5-s singing attempt against target MIDI (±30 cents band) and person's ring baseline.
export function evaluateHighNoteAttempt({
  medianPitchHz,
  targetMidi,
  ringRatioDb = null,
  ringBaselineDb = null,
  toleranceCents = PITCH_TOLERANCE_CENTS,
}) {
  const ringDeltaDb = (ringRatioDb != null && Number.isFinite(ringRatioDb) && ringBaselineDb != null && Number.isFinite(ringBaselineDb))
    ? Math.round((ringRatioDb - ringBaselineDb) * 10) / 10
    : null;

  if (!medianPitchHz || !Number.isFinite(medianPitchHz) || medianPitchHz <= 0 || !Number.isFinite(targetMidi)) {
    return {
      verdict: 'none',
      hit: false,
      label: 'Kein stabiler Ton erkannt',
      status: 'warn',
      centsDiff: null,
      ringRatioDb: ringRatioDb != null && Number.isFinite(ringRatioDb) ? Math.round(ringRatioDb * 10) / 10 : null,
      ringDeltaDb,
    };
  }

  const targetHz = midiToHz(targetMidi);
  const centsDiff = Math.round(centsBetween(medianPitchHz, targetHz));

  if (Math.abs(centsDiff) <= toleranceCents) {
    return {
      verdict: 'hit',
      hit: true,
      label: 'getroffen ✓',
      status: 'ok',
      centsDiff,
      ringRatioDb: ringRatioDb != null && Number.isFinite(ringRatioDb) ? Math.round(ringRatioDb * 10) / 10 : null,
      ringDeltaDb,
    };
  }
  if (centsDiff < -toleranceCents) {
    return {
      verdict: 'low',
      hit: false,
      label: 'zu tief',
      status: 'warn',
      centsDiff,
      ringRatioDb: ringRatioDb != null && Number.isFinite(ringRatioDb) ? Math.round(ringRatioDb * 10) / 10 : null,
      ringDeltaDb,
    };
  }
  return {
    verdict: 'high',
    hit: false,
    label: 'zu hoch',
    status: 'warn',
    centsDiff,
    ringRatioDb: ringRatioDb != null && Number.isFinite(ringRatioDb) ? Math.round(ringRatioDb * 10) / 10 : null,
    ringDeltaDb,
  };
}

// Compute normalized horizontal position (0..100%) for a live pitch dot on a ±100 cent bar.
export function pitchDotPercent(centsDiff, maxRangeCents = 100) {
  if (centsDiff == null || !Number.isFinite(centsDiff)) return 50;
  const clamped = Math.max(-maxRangeCents, Math.min(maxRangeCents, centsDiff));
  return Math.round(((clamped + maxRangeCents) / (2 * maxRangeCents)) * 1000) / 10;
}

// Safely escape and highlight the first occurrence of `word` inside `line`.
export function highlightWordHtml(line, word, escFn) {
  const rawLine = String(line || '');
  const rawWord = String(word || '').trim();
  if (!rawWord) return escFn(rawLine);
  const idx = rawLine.toLowerCase().indexOf(rawWord.toLowerCase());
  if (idx < 0) return escFn(rawLine);
  const before = rawLine.slice(0, idx);
  const match = rawLine.slice(idx, idx + rawWord.length);
  const after = rawLine.slice(idx + rawWord.length);
  return `${escFn(before)}<mark class="sc-word-mark">${escFn(match)}</mark>${escFn(after)}`;
}
