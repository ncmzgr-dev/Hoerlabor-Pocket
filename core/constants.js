// Central constants, musical note helpers, and defaults for Hoerlabor Pocket.

export const APP_ID = 'hoerlabor-pocket';
export const APP_VERSION = '1.3.0';

// Single central constant for the singer's-formant ring band (matches desktop Warmup Trainer).
export const DEFAULT_RING_BAND = [2800, 3400];
export const DEFAULT_REF_BAND = [500, 2000];
export const PITCH_TOLERANCE_CENTS = 30;

// ISO 1/3-octave band center frequencies (0.2 - 6.3 kHz) for Ghost-Modus LTAS.
export const THIRD_OCTAVE_CENTERS = [
  200, 250, 315, 400, 500, 630, 800,
  1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300,
];

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const GEMINI_MODELS = {
  'gemini-4-neon': {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon (Standard)',
    inputPerMillionUsd: 3.0,
    cachedInputPerMillionUsd: 0.15,
    outputPerMillionUsd: 15.0,
  },
  'gemini-4-hydrogen': {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen (schneller / günstiger)',
    inputPerMillionUsd: 1.5,
    cachedInputPerMillionUsd: 0.075,
    outputPerMillionUsd: 7.5,
  },
};

export const DEFAULT_GLOBAL_SETTINGS = {
  ringBandLow: DEFAULT_RING_BAND[0],
  ringBandHigh: DEFAULT_RING_BAND[1],
  smoothingMs: 400,
  calibrationOffsetDb: 0,
  aiEnabled: true,
  aiModel: 'gemini-4-neon',
  apiKey: '',
  dailyCostCapUsd: 1.0,
  activePersonId: 'nico',
  lastExportAt: null,
};

export const DEFAULT_PERSONS = {
  nico: {
    id: 'nico',
    name: 'Nico',
    comfortableLow: 'C3',
    comfortableHigh: 'G4',
    focusLow: 'G4',
    focusHigh: 'C5',
    referenceNote: 'E4',
    ringBaselineDb: -18,
    falsettoLow: 'G4',
    falsettoHigh: 'D5',
    flipLow: 'D4',
    flipHigh: 'G4',
    autoSingMinutesPerSong: 3.5,
  },
  thomas: {
    id: 'thomas',
    name: 'Thomas',
    comfortableLow: 'C3',
    comfortableHigh: 'F#4',
    focusLow: 'F#4',
    focusHigh: 'B4',
    referenceNote: 'E4',
    ringBaselineDb: -18,
    falsettoLow: 'F#4',
    falsettoHigh: 'C#5',
    flipLow: 'D4',
    flipHigh: 'G4',
    autoSingMinutesPerSong: 3.5,
  },
};

export function hzToMidi(hz) {
  if (!hz || hz <= 0) return null;
  return 69 + 12 * Math.log2(hz / 440);
}

export function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToNoteName(midi) {
  if (midi == null || !Number.isFinite(midi)) return '–';
  const rounded = Math.round(midi);
  const name = NOTE_NAMES[((rounded % 12) + 12) % 12];
  const octave = Math.floor(rounded / 12) - 1;
  return `${name}${octave}`;
}

export function noteNameToMidi(noteStr) {
  if (typeof noteStr === 'number') return noteStr;
  if (!noteStr || typeof noteStr !== 'string') return 64;
  const m = noteStr.trim().match(/^([A-Ga-g])([#b]?)(-?\d)$/);
  if (!m) return 64;
  const baseMap = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let semitone = baseMap[m[1].toUpperCase()];
  if (m[2] === '#') semitone += 1;
  if (m[2] === 'b') semitone -= 1;
  const octave = parseInt(m[3], 10);
  return (octave + 1) * 12 + semitone;
}

export function hzToNoteInfo(hz) {
  if (!hz || hz <= 0) {
    return { hz: 0, midi: null, nearestMidi: null, note: '–', cents: 0 };
  }
  const midi = hzToMidi(hz);
  const nearestMidi = Math.round(midi);
  const cents = Math.round((midi - nearestMidi) * 100);
  return {
    hz,
    midi,
    nearestMidi,
    note: midiToNoteName(nearestMidi),
    cents,
  };
}

export function centsBetween(hzA, hzB) {
  if (!hzA || !hzB || hzA <= 0 || hzB <= 0) return 0;
  return 1200 * Math.log2(hzA / hzB);
}

export function listNotesInRange(lowNote, highNote) {
  const lo = noteNameToMidi(lowNote);
  const hi = noteNameToMidi(highNote);
  const out = [];
  for (let m = Math.min(lo, hi); m <= Math.max(lo, hi); m++) {
    out.push({ midi: m, name: midiToNoteName(m), hz: midiToHz(m) });
  }
  return out;
}
