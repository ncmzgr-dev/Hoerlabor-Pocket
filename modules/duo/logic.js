// Pure, Node-testable game logic for Duo-Spiele (M-L):
// - Non-repeating evening deck draws & multiple-choice builder
// - 3x3 Co-op-Abend-Bingo board generation, line/full-card detection & auto-tick matching
// - Echo-Battle pattern generation (comfortable / falsetto range, L1..L3) & ±30 ct pitch scoring
// - Blind-A/B-Quiz smart pair selection
// - Evening summary generator (4-6 German lines for M-C Tagesform-Log)
// - Deck package validation

import {
  PITCH_TOLERANCE_CENTS,
  midiToHz,
  midiToNoteName,
  noteNameToMidi,
  hzToMidi,
} from '../../core/constants.js';
import { computeGhostSimilarity, median } from '../../core/audio/dsp.js';

export const DECK_IDS = ['roulette', 'regisseur', 'joker', 'bingo', 'pausen'];

export const BINGO_LINES = [
  [0, 1, 2], // rows
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6], // cols
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8], // diagonals
  [2, 4, 6],
];

function shuffleWith(arr, rng = Math.random) {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Draw a random enabled card without repeating any card in usedIds within the evening.
export function drawCardWithoutRepeat(cards = [], usedIds = [], rng = Math.random) {
  const enabled = cards.filter((c) => c && c.id && !c.disabled);
  const usedSet = new Set(usedIds || []);
  const remaining = enabled.filter((c) => !usedSet.has(c.id));

  if (remaining.length === 0) {
    return {
      card: null,
      exhausted: true,
      remainingCount: 0,
      totalEnabled: enabled.length,
      nextUsedIds: [...usedSet],
    };
  }

  const pickIdx = Math.floor(rng() * remaining.length);
  const card = remaining[Math.max(0, Math.min(remaining.length - 1, pickIdx))];
  const nextUsedIds = [...usedSet, card.id];
  return {
    card,
    exhausted: false,
    remainingCount: remaining.length - 1,
    totalEnabled: enabled.length,
    nextUsedIds,
  };
}

// Build 4 shuffled multiple-choice options for Technik-Roulette.
export function buildRouletteChoices(targetCard, allCards = [], count = 4, rng = Math.random) {
  if (!targetCard) return [];
  const enabled = allCards.filter((c) => c && c.id !== targetCard.id && !c.disabled && c.titel !== targetCard.titel);
  const distractors = shuffleWith(enabled, rng).slice(0, Math.max(0, count - 1));
  return shuffleWith([targetCard, ...distractors], rng).map((c) => ({
    id: c.id,
    titel: c.titel,
    modus_tag: c.modus_tag || '',
  }));
}

// Generate a 3x3 Bingo board from the editable pool, mixing auto-event & manual tiles.
export function generateBingoBoard(poolCards = [], rng = Math.random) {
  const enabled = poolCards.filter((c) => c && !c.disabled);
  const autoCards = enabled.filter((c) => Boolean(c.autoEvent));
  const manualCards = enabled.filter((c) => !c.autoEvent);

  // Ensure key evening auto-events appear often while keeping variety
  const priorityEvents = ['ampel:reset', 'gold:saved', 'duo:quiz_played', 'duo:echo_l3'];
  const picked = [];
  const pickedIds = new Set();

  for (const ev of priorityEvents) {
    const match = autoCards.find((c) => c.autoEvent === ev && !pickedIds.has(c.id));
    if (match && picked.length < 4) {
      picked.push(match);
      pickedIds.add(match.id);
    }
  }

  const extraAuto = shuffleWith(autoCards.filter((c) => !pickedIds.has(c.id)), rng);
  while (picked.length < 5 && extraAuto.length > 0) {
    const next = extraAuto.shift();
    picked.push(next);
    pickedIds.add(next.id);
  }

  const extraManual = shuffleWith(manualCards.filter((c) => !pickedIds.has(c.id)), rng);
  while (picked.length < 9 && extraManual.length > 0) {
    const next = extraManual.shift();
    picked.push(next);
    pickedIds.add(next.id);
  }

  // Fallback if pool has < 9 cards or mostly auto cards
  const leftover = shuffleWith(enabled.filter((c) => !pickedIds.has(c.id)), rng);
  while (picked.length < 9 && leftover.length > 0) {
    const next = leftover.shift();
    picked.push(next);
    pickedIds.add(next.id);
  }

  return shuffleWith(picked, rng).slice(0, 9).map((c, idx) => ({
    index: idx,
    cardId: c.id,
    titel: c.titel,
    anweisung: c.anweisung || '',
    autoEvent: c.autoEvent || null,
    checked: false,
    autoTicked: false,
    tickedAt: null,
  }));
}

// Detect completed rows, columns, diagonals and full card on a 9-cell 3x3 Bingo board.
export function detectBingoLines(cells = []) {
  if (!Array.isArray(cells) || cells.length < 9) {
    return { lines: [], lineCount: 0, fullCard: false, checkedCount: 0 };
  }
  const lines = [];
  for (const line of BINGO_LINES) {
    if (line.every((idx) => Boolean(cells[idx]?.checked))) {
      lines.push(line);
    }
  }
  const checkedCount = cells.slice(0, 9).filter((c) => Boolean(c?.checked)).length;
  return {
    lines,
    lineCount: lines.length,
    fullCard: checkedCount === 9,
    checkedCount,
  };
}

// Find first unchecked cell matching an app/game event key.
export function matchBingoEventToCell(cells = [], eventKey) {
  if (!eventKey || !Array.isArray(cells)) return -1;
  return cells.findIndex((c) => c && !c.checked && c.autoEvent === eventKey);
}

// Generate an Echo-Battle note pattern inside the player's comfortable (or falsetto) range.
export function generateEchoPattern(person = {}, level = 1, { falsetto = false, rng = Math.random } = {}) {
  const lvl = Math.max(1, Math.min(3, Number(level) || 1));

  let loMidi;
  let hiMidi;
  if (falsetto) {
    loMidi = noteNameToMidi(person.falsettoLow || 'G4');
    hiMidi = noteNameToMidi(person.falsettoHigh || 'D5');
  } else {
    const rawLo = noteNameToMidi(person.comfortableLow || 'C3');
    const rawHi = noteNameToMidi(person.comfortableHigh || 'G4');
    // Keep melodies in the pleasant upper-middle comfortable window (avoid super-low rumble)
    loMidi = Math.max(rawLo + 5, 53); // >= F3
    hiMidi = Math.max(loMidi + 7, rawHi);
  }
  if (hiMidi - loMidi < 5) hiMidi = loMidi + 7;

  let noteCount = 3;
  let stepChoices = [-2, -1, 1, 2];
  let durSec = 0.72;
  let label = 'Level 1 · Schritte';

  if (lvl === 2) {
    noteCount = 4;
    stepChoices = [-4, -3, -2, 2, 3, 4];
    durSec = 0.65;
    label = 'Level 2 · Terzen';
  } else if (lvl === 3) {
    noteCount = 5;
    stepChoices = [-7, -5, -4, 4, 5, 7];
    durSec = 0.6;
    label = falsetto ? 'Level 3 · Falsett-Sprünge' : 'Level 3 · Quinten & Flip';
  }

  // Pick a comfortable starting note near the center of the range
  const midLo = Math.floor(loMidi + (hiMidi - loMidi) * 0.25);
  const midHi = Math.ceil(loMidi + (hiMidi - loMidi) * 0.75);
  const startMidi = midLo + Math.floor(rng() * Math.max(1, midHi - midLo + 1));

  const midis = [startMidi];

  if (lvl === 3 && !falsetto && person.flipLow && person.flipHigh) {
    // Include at least one musical flip interval around flipLow <-> flipHigh
    const flipLo = noteNameToMidi(person.flipLow);
    const flipHi = noteNameToMidi(person.flipHigh);
    if (flipLo >= loMidi - 2 && flipHi <= hiMidi + 2) {
      midis[0] = flipLo;
      midis.push(flipLo + 2);
      midis.push(flipHi);
      midis.push(flipHi - 2);
      midis.push(flipLo);
    }
  }

  while (midis.length < noteCount) {
    const prev = midis[midis.length - 1];
    const valid = stepChoices
      .map((d) => prev + d)
      .filter((m) => m >= loMidi && m <= hiMidi);
    const pool = valid.length > 0 ? valid : [Math.max(loMidi, Math.min(hiMidi, prev + 2))];
    const next = pool[Math.floor(rng() * pool.length)];
    midis.push(next);
  }

  const notes = midis.map((midi) => ({
    midi,
    name: midiToNoteName(midi),
    hz: Math.round(midiToHz(midi) * 10) / 10,
  }));

  const segments = notes.map((n) => ({
    fromMidi: n.midi,
    toMidi: n.midi,
    durSec,
    glide: false,
  }));

  return {
    level: lvl,
    falsetto: Boolean(falsetto),
    label: falsetto ? `${label} (Falsett)` : label,
    notes,
    segments,
  };
}

// Score an Echo-Battle attempt against targetMidis (±30 cent tolerance per note).
export function scoreEchoAttempt(frames = [], targetMidis = [], { toleranceCents = PITCH_TOLERANCE_CENTS } = {}) {
  const targets = Array.isArray(targetMidis) ? targetMidis : [];
  if (targets.length === 0) {
    return { totalNotes: 0, hitCount: 0, pct: 0, noteResults: [], passed: false };
  }

  const voiced = (frames || [])
    .map((f, idx) => {
      const m = f.midi != null ? f.midi : (f.hz > 0 ? hzToMidi(f.hz) : null);
      return {
        tMs: Number.isFinite(f.tMs) ? f.tMs : idx * 42,
        midi: m,
        confidence: f.confidence ?? 1,
      };
    })
    .filter((f) => f.midi != null && Number.isFinite(f.midi) && f.confidence >= 0.55);

  if (voiced.length === 0) {
    return {
      totalNotes: targets.length,
      hitCount: 0,
      pct: 0,
      noteResults: targets.map((tm) => ({
        targetMidi: tm,
        targetName: midiToNoteName(tm),
        sungMidi: null,
        sungNote: '–',
        centsDiff: null,
        hit: false,
      })),
      passed: false,
    };
  }

  const t0 = voiced[0].tMs;
  const t1 = voiced[voiced.length - 1].tMs;
  const span = t1 - t0;
  const n = targets.length;

  const noteResults = [];
  let hitCount = 0;

  for (let i = 0; i < n; i++) {
    let segFrames;
    if (span > 120) {
      const segStart = t0 + (i / n) * span;
      const segEnd = t0 + ((i + 1) / n) * span;
      // Trim outer 10% transition edges when enough frames exist
      const margin = (segEnd - segStart) * 0.1;
      const inner = voiced.filter((f) => f.tMs >= segStart + margin && f.tMs <= segEnd - margin);
      segFrames = inner.length > 0
        ? inner
        : voiced.filter((f) => f.tMs >= segStart && (i === n - 1 ? f.tMs <= segEnd : f.tMs < segEnd));
    } else {
      const i0 = Math.floor((i / n) * voiced.length);
      const i1 = Math.max(i0 + 1, Math.floor(((i + 1) / n) * voiced.length));
      segFrames = voiced.slice(i0, i1);
    }

    const tm = targets[i];
    if (segFrames.length === 0) {
      noteResults.push({
        targetMidi: tm,
        targetName: midiToNoteName(tm),
        sungMidi: null,
        sungNote: '–',
        centsDiff: null,
        hit: false,
      });
      continue;
    }

    const medMidi = median(segFrames.map((f) => f.midi));
    const centsDiff = Math.round((medMidi - tm) * 100);
    const hit = Math.abs(centsDiff) <= toleranceCents;
    if (hit) hitCount++;

    noteResults.push({
      targetMidi: tm,
      targetName: midiToNoteName(tm),
      sungMidi: Math.round(medMidi * 100) / 100,
      sungNote: midiToNoteName(medMidi),
      centsDiff,
      hit,
    });
  }

  const pct = Math.round((hitCount / n) * 100);
  const passed = hitCount >= Math.ceil(n * 0.6);
  return { totalNotes: n, hitCount, pct, noteResults, passed };
}

// Select a sensible Blind-A/B-Quiz pair from available own takes with audio blobs.
export function selectQuizPairs(takes = [], usedPairKeys = [], rng = Math.random) {
  const valid = (takes || []).filter((t) => t && t.id && t.blobId);
  if (valid.length < 2) return null;

  const usedSet = new Set(usedPairKeys || []);
  const candidates = [];

  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      const a = valid[i];
      const b = valid[j];
      const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
      if (usedSet.has(pairKey)) continue;

      let score = 5;
      const reasons = [];

      const samePerson = a.person && a.person === b.person;
      if (samePerson) score += 10;

      if (samePerson && a.vowelId && b.vowelId && a.vowelId === b.vowelId && a.pitchNote && a.pitchNote === b.pitchNote) {
        score += 50;
        reasons.push(`Gleicher Vokal & Ton (${a.pitchNote})`);
      } else if (samePerson && a.pitchNote && b.pitchNote && a.pitchNote === b.pitchNote) {
        score += 35;
        reasons.push(`Gleiche Tonhöhe (${a.pitchNote})`);
      } else if (samePerson && a.vowelId && b.vowelId && a.vowelId === b.vowelId) {
        score += 30;
        reasons.push('Gleicher Vokal');
      }

      const tagA = String(a.tag || '').toLowerCase();
      const tagB = String(b.tag || '').toLowerCase();
      if (samePerson && tagA.includes('anker') !== tagB.includes('anker')) {
        score += 25;
        reasons.push('Mit vs. ohne „Anker“');
      }

      const tA = Date.parse(a.timestamp || 0);
      const tB = Date.parse(b.timestamp || 0);
      if (samePerson && Number.isFinite(tA) && Number.isFinite(tB) && Math.abs(tA - tB) >= 20 * 60 * 1000) {
        score += 20;
        reasons.push('Früh vs. spät');
      }

      if (reasons.length === 0) {
        reasons.push(samePerson ? 'Zwei eigene Takes derselben Person' : 'Zwei Takes aus eurer Sammlung');
      }

      // Small random jitter among equally-scored pairs for variety
      candidates.push({
        a,
        b,
        pairKey,
        score: score + rng() * 3,
        reason: reasons.slice(0, 2).join(' · '),
      });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((x, y) => y.score - x.score);
  const best = candidates[0];

  // Randomize A/B playback order
  const flip = rng() >= 0.5;
  const takeA = flip ? best.b : best.a;
  const takeB = flip ? best.a : best.b;

  let similarity = null;
  if (Array.isArray(takeA.ltasBandsDb) && Array.isArray(takeB.ltasBandsDb)) {
    similarity = computeGhostSimilarity(takeA.ltasBandsDb, takeB.ltasBandsDb);
  }

  return {
    pair: [takeA, takeB],
    pairKey: best.pairKey,
    reason: best.reason,
    similarity,
  };
}

// Build a warm 4-6 line German evening summary for the summary card & M-C Tagesform-Log.
export function buildEveningSummary(session = {}) {
  const players = (session.players || [{ name: 'Nico' }, { name: 'Thomas' }]).map((p) => p.name).join(', ');
  const teamScore = Number(session.teamScore || 0);
  const startMs = Date.parse(session.startedAt || '');
  const endMs = Date.parse(session.endedAt || new Date().toISOString());
  const durMin = Number.isFinite(startMs) && Number.isFinite(endMs)
    ? Math.max(1, Math.round((endMs - startMs) / 60000))
    : 0;

  const bingo = detectBingoLines(session.bingo?.cells || []);
  const echoBestLevel = session.echoState?.bestLevel || 1;
  const echoBestStreak = session.echoState?.bestStreak || 0;
  const quizRounds = session.quizStats?.rounds || 0;
  const quizAgree = session.quizStats?.agreeDuo || 0;
  const quizAiAgree = session.quizStats?.agreeAi || 0;
  const pauseCount = Number(session.pauseGamesCompleted || 0);

  const lines = [
    `🎲 Duo-Spiele-Abend (${players}) · ${teamScore} Team-Punkte${durMin ? ` · ${durMin} Min` : ''}.`,
    `🎯 Bingo: ${bingo.checkedCount}/9 Felder${bingo.fullCard ? ' (Volle Karte! 🎉)' : bingo.lineCount > 0 ? ` (${bingo.lineCount} Linie${bingo.lineCount > 1 ? 'n' : ''} ✓)` : ''}.`,
  ];

  const gameHighlights = [];
  if (session.rouletteRounds > 0) {
    gameHighlights.push(`Roulette ${session.rouletteHits || 0}/${session.rouletteRounds} erraten`);
  }
  if (session.regisseurRounds > 0) {
    gameHighlights.push(`Regisseur ${session.regisseurRounds}×`);
  }
  if (echoBestStreak > 0 || session.echoRounds > 0) {
    gameHighlights.push(`Echo-Battle Level ${echoBestLevel} (Best-Streak ${echoBestStreak})`);
  }
  if (quizRounds > 0) {
    const aiPart = session.quizStats?.aiRounds > 0 ? `, KI-Einigkeit ${quizAiAgree}/${session.quizStats.aiRounds}` : '';
    gameHighlights.push(`Blind-Quiz ${quizAgree}/${quizRounds} einig${aiPart}`);
  }
  if (session.summRounds > 0) {
    gameHighlights.push(`Summ-Rätsel ${session.summHits || 0}/${session.summRounds}`);
  }
  if (session.songChallengeRounds > 0) {
    gameHighlights.push(`Song-Challenge ${session.songChallengeHits || 0}/${session.songChallengeRounds}`);
  }

  if (gameHighlights.length > 0) {
    lines.push(`✨ Runden: ${gameHighlights.join(' · ')}.`);
  } else {
    lines.push('✨ Gemütlicher Einstiegsabend ohne Stress.');
  }

  lines.push(
    pauseCount > 0
      ? `🚦 Stimm-Pflege: ${pauseCount} Pausen-Spiel${pauseCount > 1 ? 'e' : ''} mit Reset geloggt.`
      : '🚦 Stimm-Pflege: Locker durch den Abend gesungen.'
  );

  if (Array.isArray(session.highlights) && session.highlights.length > 0) {
    lines.push(`🏆 Highlight: ${session.highlights[session.highlights.length - 1]}`);
  }

  return lines.slice(0, 6).join('\n');
}

// Validate a single deck or multi-deck bundle for Registry import.
export function validateDuoDecksPackage(data) {
  if (!data || typeof data !== 'object') return false;
  if (data.format === 'hoerlabor-duo-deck') {
    return DECK_IDS.includes(data.deck) && Array.isArray(data.cards);
  }
  if (data.format === 'hoerlabor-duo-decks') {
    return Boolean(data.decks && typeof data.decks === 'object');
  }
  return false;
}
