// Unit test suite for Hoerlabor Pocket (runs in both browser /tests/index.html and headless Node).

import { centsBetween, APP_ID, APP_VERSION } from '../core/constants.js';
import {
  detectPitchYIN,
  computeSpectrumMetrics,
  computeGhostSimilarity,
  downsamplePCM,
  encodeWAV16,
  decodeWAV16,
  analyzeAudioClip,
} from '../core/audio/dsp.js';
import { wsolaStretch } from '../core/audio/stretch.js';
import { registry } from '../core/registry.js';
import {
  buildExportZipBytes,
  readExportZipBytes,
  validateExportManifest,
} from '../core/export.js';
import {
  buildGeminiRequestBody,
  validateStructuredResponse,
  estimateCostUsd,
  STATIC_PROMPTS,
} from '../core/ai.js';
import { evaluateResetRule } from '../modules/ampel/index.js';
import { evaluateDayCheck } from '../modules/check/index.js';
import { scoreLoopAttempt, isLoopMastered } from '../modules/looper/scoring.js';
import { detectLatencyClicksMs, computeRingCalibrationOffset } from '../modules/diagnose/logic.js';
import {
  computeNextLeitnerState,
  selectDueCards,
  evaluateHighNoteAttempt,
  validateSongcardsPackage,
} from '../modules/songkarten/logic.js';
import {
  drawCardWithoutRepeat,
  buildRouletteChoices,
  generateBingoBoard,
  detectBingoLines,
  matchBingoEventToCell,
  generateEchoPattern,
  scoreEchoAttempt,
  selectQuizPairs,
  buildEveningSummary,
  validateDuoDecksPackage,
} from '../modules/duo/logic.js';

function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'Assertion failed');
}

function makeSine(freq, sampleRate, len, amp = 0.6) {
  const buf = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    buf[i] = amp * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }
  return buf;
}

function makeSawtooth(freq, sampleRate, len, amp = 0.5) {
  const buf = new Float32Array(len);
  // Band-limited additive sawtooth (up to 16 harmonics below Nyquist)
  for (let i = 0; i < len; i++) {
    let v = 0;
    for (let h = 1; h <= 16; h++) {
      if (freq * h >= sampleRate * 0.45) break;
      v += (1 / h) * Math.sin((2 * Math.PI * freq * h * i) / sampleRate);
    }
    buf[i] = amp * (2 / Math.PI) * v;
  }
  return buf;
}

export async function runAllTests() {
  const results = [];
  const test = async (name, fn) => {
    const t0 = performance.now();
    try {
      const detail = await fn();
      results.push({ name, ok: true, ms: Math.round(performance.now() - t0), detail: detail || 'OK' });
    } catch (err) {
      results.push({ name, ok: false, ms: Math.round(performance.now() - t0), detail: err.message });
    }
  };

  // 1. YIN on synthetic sines (196, 392, 440, 523.25 Hz) -> error < 5 cents
  await test('YIN: Sinus-Signale (196, 392, 440, 523.25 Hz) < 5 Cent', () => {
    const sr = 48000;
    const freqs = [196, 392, 440, 523.25];
    const diffs = [];
    for (const f of freqs) {
      const sig = makeSine(f, sr, 2048);
      const res = detectPitchYIN(sig, sr, 0.15);
      const errCents = Math.abs(centsBetween(res.hz, f));
      assert(res.confidence > 0.9, `Zu niedrige Konfidenz bei ${f} Hz: ${res.confidence}`);
      assert(errCents < 5, `Fehler bei ${f} Hz zu groß: ${errCents.toFixed(2)} ct (erkannt ${res.hz.toFixed(2)} Hz)`);
      diffs.push(`${f}Hz:${errCents.toFixed(2)}ct`);
    }
    return diffs.join(', ');
  });

  // 2. YIN on sawtooth -> correct fundamental (no octave error)
  await test('YIN: Sägezahn-Signale (220, 392, 440 Hz) erkennen Grundton', () => {
    const sr = 48000;
    const freqs = [220, 392, 440];
    const diffs = [];
    for (const f of freqs) {
      const sig = makeSawtooth(f, sr, 2048);
      const res = detectPitchYIN(sig, sr, 0.15);
      const errCents = Math.abs(centsBetween(res.hz, f));
      assert(errCents < 5, `Sägezahn ${f} Hz falsch erkannt: ${res.hz.toFixed(2)} Hz (${errCents.toFixed(2)} ct)`);
      diffs.push(`${f}Hz:${errCents.toFixed(2)}ct`);
    }
    return diffs.join(', ');
  });

  // 3. Ring ratio: added 3.1 kHz resonance peak -> >= 6 dB higher
  await test('Ring-Ratio: Resonanz-Peak bei 3,1 kHz liefert ≥ 6 dB höheres Verhältnis', () => {
    const sr = 48000;
    const n = 4096;
    const base = new Float32Array(n);
    const withRing = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      // Harmonic vocal-like signal in 0.5-2 kHz (f0 = 330 Hz)
      let v = 0;
      for (let h = 1; h <= 6; h++) {
        v += (0.35 / h) * Math.sin((2 * Math.PI * 330 * h * i) / sr);
      }
      // Subtle floor at 3.1 kHz in base, strong resonance peak in withRing
      base[i] = v + 0.02 * Math.sin((2 * Math.PI * 3100 * i) / sr);
      withRing[i] = v + 0.25 * Math.sin((2 * Math.PI * 3100 * i) / sr);
    }
    const mBase = computeSpectrumMetrics(base, sr, [2800, 3400], [500, 2000], 0);
    const mRing = computeSpectrumMetrics(withRing, sr, [2800, 3400], [500, 2000], 0);
    const delta = mRing.ringRatioDb - mBase.ringRatioDb;
    assert(delta >= 6, `Ring-Delta nur ${delta.toFixed(2)} dB (erwartet ≥ 6 dB)`);
    return `Base ${mBase.ringRatioDb.toFixed(1)} dB → Ring ${mRing.ringRatioDb.toFixed(1)} dB (Δ +${delta.toFixed(1)} dB)`;
  });

  // 4. Ghost similarity (1-5 kHz cosine)
  await test('Ghost-Modus: LTAS-Ähnlichkeit (identisch = 100, verschieden < 70)', () => {
    const a = [-40, -38, -35, -30, -25, -22, -20, -18, -22, -28, -32, -24, -14, -20, -35, -45];
    const b = [-30, -28, -25, -20, -15, -12, -10, -8, -12, -18, -22, -14, -4, -10, -25, -35]; // +10 dB louder, same shape
    const c = [-40, -38, -35, -30, -25, -22, -20, -45, -42, -38, -25, -35, -50, -48, -18, -15]; // inverted high bands
    const simSame = computeGhostSimilarity(a, b);
    const simDiff = computeGhostSimilarity(a, c);
    assert(simSame === 100, `Identische Form ergab ${simSame} statt 100`);
    assert(simDiff < 70, `Unterschiedliche Form ergab ${simDiff} (erwartet < 70)`);
    return `Gleich=${simSame}, Verschieden=${simDiff}`;
  });

  // 5. WAV 16-bit round-trip & 48->16 kHz downsample
  await test('WAV-Writer Roundtrip + Downsampling 48→16 kHz', () => {
    const sr = 48000;
    const orig = makeSine(440, sr, 4800, 0.7);
    const wavBuf = encodeWAV16(orig, sr);
    const dec = decodeWAV16(wavBuf);
    assert(dec.sampleRate === sr, `SampleRate mismatch: ${dec.sampleRate}`);
    assert(dec.samples.length === orig.length, `Länge mismatch: ${dec.samples.length}`);
    let maxErr = 0;
    for (let i = 0; i < orig.length; i++) {
      maxErr = Math.max(maxErr, Math.abs(orig[i] - dec.samples[i]));
    }
    assert(maxErr < 0.0002, `Quantisierungsfehler zu groß: ${maxErr}`);

    const ds = downsamplePCM(orig, 48000, 16000);
    assert(ds.length === 1600, `Downsample-Länge ${ds.length} statt 1600`);
    const pitch16 = detectPitchYIN(ds.subarray(0, 1024), 16000, 0.15);
    assert(Math.abs(centsBetween(pitch16.hz, 440)) < 10, `Downsampled pitch falsch: ${pitch16.hz}`);
    return `maxErr=${maxErr.toFixed(5)}, 16kHz pitch=${pitch16.hz.toFixed(1)} Hz`;
  });

  // 6. Export ZIP readable + schema validation
  await test('ZIP-Export (fflate) Roundtrip + Schema-Validierung', () => {
    const wavBytes = new Uint8Array(encodeWAV16(makeSine(392, 16000, 1600), 16000));
    const manifest = {
      app: APP_ID,
      version: APP_VERSION,
      person: 'nico',
      created: new Date().toISOString(),
      items: [
        {
          id: 't1',
          type: 'quick_check',
          module: 'M-I',
          timestamp: new Date().toISOString(),
          values: { medianPitchHz: 392, ringRatioDb: -14.2 },
          files: ['audio/t1.wav'],
          ai_feedback: null,
        },
      ],
    };
    const validRes = validateExportManifest(manifest);
    assert(validRes.valid, `Valides Manifest abgelehnt: ${validRes.errors.join(', ')}`);

    const badRes = validateExportManifest({ app: 'other', items: 'nope' });
    assert(!badRes.valid, 'Ungültiges Manifest wurde nicht abgelehnt');

    const zipBytes = buildExportZipBytes(manifest, { 'audio/t1.wav': wavBytes });
    const parsed = readExportZipBytes(zipBytes);
    assert(parsed.manifest.person === 'nico', 'Person aus ZIP falsch');
    assert(parsed.entries['audio/t1.wav'].length === wavBytes.length, 'WAV-Größe im ZIP falsch');
    return `ZIP=${zipBytes.length} B, 1 Item + WAV verifiziert`;
  });

  // 7. Reset-Ampel rule evaluator
  await test('Reset-Ampel Regelwerk (Gelb/Rot/Reset)', () => {
    const rule = { yellow_heavy_streak: 2, red_heavy_streak: 3, yellow_sing_minutes: 20, red_sing_minutes: 30 };
    const r1 = evaluateResetRule([{ kind: 'heavy', durationMin: 3.5 }], rule);
    assert(r1.status === 'green', '1 schwer sollte grün sein');
    const r2 = evaluateResetRule([{ kind: 'heavy', durationMin: 3.5 }, { kind: 'heavy', durationMin: 3.5 }], rule);
    assert(r2.status === 'yellow', '2 schwer sollten gelb sein');
    const r3 = evaluateResetRule([
      { kind: 'heavy', durationMin: 3.5 },
      { kind: 'heavy', durationMin: 3.5 },
      { kind: 'heavy', durationMin: 3.5 },
    ], rule);
    assert(r3.status === 'red', '3 schwer sollten rot sein');
    const r4 = evaluateResetRule([
      { kind: 'heavy', durationMin: 3.5 },
      { kind: 'heavy', durationMin: 3.5 },
      { kind: 'heavy', durationMin: 3.5 },
      { kind: 'reset', durationMin: 2.0 },
    ], rule);
    assert(r4.status === 'green' && r4.heavyStreak === 0 && r4.singMinSinceReset === 0, 'Reset muss Ampel auf grün setzen');
    const r5 = evaluateResetRule([{ kind: 'light', durationMin: 31 }], rule);
    assert(r5.status === 'red', '31 Min ohne Reset müssen rot sein');
    return 'Grün → Gelb (2×) → Rot (3× / 31m) → Reset (Grün)';
  });

  // 8. Tagesform-Check evaluator + Clip analyzer
  await test('Tagesform-Check Baseline-Vergleich & Clip-Analyse', () => {
    const clip = makeSine(329.63, 48000, 48000, 0.5); // 1 s E4
    const m = analyzeAudioClip(clip, 48000);
    assert(Math.abs(centsBetween(m.medianPitchHz, 329.63)) < 5, `Clip-Median falsch: ${m.medianPitchHz}`);
    const hist = [
      { values: { ringRatioDb: -16, highestCleanMidi: 72, pitchStabilityCentsSd: 15 } },
      { values: { ringRatioDb: -15, highestCleanMidi: 72, pitchStabilityCentsSd: 14 } },
    ];
    const good = evaluateDayCheck({ ringRatioDb: -15.5, highestCleanMidi: 72, pitchStabilityCentsSd: 14 }, hist);
    const bad = evaluateDayCheck({ ringRatioDb: -22, highestCleanMidi: 68, pitchStabilityCentsSd: 42 }, hist);
    assert(good.status === 'green', `Guter Tag war ${good.status}`);
    assert(bad.status === 'red', `Schlechter Tag war ${bad.status}`);
    return `Clip E4=${m.medianPitchHz} Hz, good=${good.status}, bad=${bad.status}`;
  });

  // 9. Gemini 4 request builder, schema validator, and cost estimator
  await test('Gemini 4 API-Payload, Schema-Validierung & Kostenrechner', () => {
    const body = buildGeminiRequestBody({
      taskType: 'quick_check',
      variableText: '{"ziel":"freier"}',
      audioParts: [{ mimeType: 'audio/wav', base64: 'AAAA' }],
      thinkingLevel: 'MEDIUM',
    });
    const gc = body.generationConfig;
    assert(gc.thinkingConfig.thinkingLevel === 'MEDIUM', 'thinkingLevel falsch');
    assert(!('thinkingBudget' in gc.thinkingConfig), 'thinkingBudget darf nicht gesendet werden');
    assert(!('temperature' in gc) && !('topP' in gc) && !('topK' in gc), 'Sampling-Parameter dürfen nicht gesendet werden');
    assert(gc.maxOutputTokens >= 8192, 'maxOutputTokens muss >= 8192 sein');
    assert(gc.responseMimeType === 'application/json', 'responseMimeType fehlt');
    assert(body.contents[0].parts[0].text === STATIC_PROMPTS.quick_check, 'Statischer Prompt muss zuerst stehen (Caching)');

    assert(validateStructuredResponse('quick_check', {
      gut: 'a', naechster_versuch: 'b', cue: 'c', uebung: 'd', zeitstempel: ['0:01'],
    }), 'Valides quick_check Schema abgelehnt');
    assert(!validateStructuredResponse('quick_check', { gut: 'nur eins' }), 'Unvollständige Antwort akzeptiert');

    const costNeon = estimateCostUsd('gemini-4-neon', {
      promptTokenCount: 1000,
      cachedContentTokenCount: 500,
      candidatesTokenCount: 200,
      thoughtsTokenCount: 800,
    });
    // Uncached 500 * 3/1e6 = 0.0015, cached 500 * 0.15/1e6 = 0.000075, out+think 1000 * 15/1e6 = 0.015 => 0.016575
    assert(Math.abs(costNeon.costUsd - 0.016575) < 1e-6, `Neon-Kosten falsch: ${costNeon.costUsd}`);
    const costH = estimateCostUsd('gemini-4-hydrogen', {
      promptTokenCount: 1000,
      candidatesTokenCount: 500,
      thoughtsTokenCount: 500,
    });
    assert(Math.abs(costH.costUsd - 0.009) < 1e-6, `Hydrogen-Kosten falsch: ${costH.costUsd}`);
    return `Payload OK, Neon=$${costNeon.costUsd}, Hydrogen=$${costH.costUsd}`;
  });

  // 10. WSOLA time-stretch at 75% preserves pitch (440 Hz stays ~440 Hz, smooth waveform)
  await test('WSOLA 75 % Tempo: 440 Hz bleibt ~440 Hz ohne Klicks', () => {
    const sr = 48000;
    const orig = makeSine(440, sr, Math.round(1.0 * sr), 0.6);
    const stretched = wsolaStretch(orig, 0.75, sr);
    const ratio = stretched.length / orig.length;
    assert(Math.abs(ratio - (1 / 0.75)) < 0.05, `Dauer-Verhältnis falsch: ${ratio.toFixed(3)}`);

    const mid = Math.floor(stretched.length * 0.4);
    const pitch = detectPitchYIN(stretched.subarray(mid, mid + 2048), sr, 0.15);
    const errCents = Math.abs(centsBetween(pitch.hz, 440));
    assert(errCents < 15, `Pitch nach WSOLA verrutscht: ${pitch.hz.toFixed(2)} Hz (${errCents.toFixed(1)} ct)`);

    // Check smoothness (no hard clicks) across interior
    let maxStep = 0;
    for (let i = 2048; i < stretched.length - 2048; i++) {
      maxStep = Math.max(maxStep, Math.abs(stretched[i] - stretched[i - 1]));
    }
    assert(maxStep < 0.12, `Klick-Sprung im WSOLA-Signal entdeckt: maxStep=${maxStep.toFixed(4)}`);
    return `Dauer ×${ratio.toFixed(2)}, Pitch ${pitch.hz.toFixed(1)} Hz (${errCents.toFixed(1)} ct), maxStep=${maxStep.toFixed(3)}`;
  });

  // 11. Looper scoring: matching take high, detuned low, latency compensated, "Oktave egal"
  await test('Looper-Scoring: Treffer, Verstimmt, Latenz-Ausgleich & Oktave egal', () => {
    const sr = 16000;
    const syllables = [
      { text: 'One', start_s: 0.5, dur_s: 0.45, midi: 67, golden: false, word_start: true },  // G4 = 392 Hz
      { text: 'two', start_s: 1.0, dur_s: 0.45, midi: 69, golden: false, word_start: true },  // A4 = 440 Hz
      { text: 'three', start_s: 1.5, dur_s: 0.45, midi: 71, golden: true, word_start: true }, // B4 = 493.88 Hz
      { text: 'four', start_s: 2.0, dur_s: 0.45, midi: 72, golden: false, word_start: true }, // C5 = 523.25 Hz
    ];
    const synthTake = (midiShift, delayMs = 110) => {
      const len = Math.round(3.2 * sr);
      const pcm = new Float32Array(len);
      const delayS = delayMs / 1000;
      for (const s of syllables) {
        const hz = 440 * Math.pow(2, (s.midi + midiShift - 69) / 12);
        const i0 = Math.round((s.start_s + delayS) * sr);
        const i1 = Math.min(len, Math.round((s.start_s + s.dur_s + delayS) * sr));
        for (let i = i0; i < i1; i++) {
          pcm[i] = 0.5 * Math.sin((2 * Math.PI * hz * (i - i0)) / sr);
        }
      }
      return pcm;
    };

    const good = scoreLoopAttempt({ pcm: synthTake(0, 110), sampleRate: sr, syllables, tempo: 1.0, latencyMs: 110 });
    assert(good.hitPct === 100, `Passender Take ergab nur ${good.hitPct}%`);
    assert(Math.abs(good.meanOffsetMs) <= 35, `Latenz-kompensiertes Timing zu groß: ${good.meanOffsetMs} ms`);

    const detuned = scoreLoopAttempt({ pcm: synthTake(2, 110), sampleRate: sr, syllables, tempo: 1.0, latencyMs: 110 });
    assert(detuned.hitPct <= 25, `Verstimmter Take (+200 ct) ergab ${detuned.hitPct}%`);

    const octUpStrict = scoreLoopAttempt({ pcm: synthTake(12, 110), sampleRate: sr, syllables, tempo: 1.0, latencyMs: 110, octaveAgnostic: false });
    const octUpFree = scoreLoopAttempt({ pcm: synthTake(12, 110), sampleRate: sr, syllables, tempo: 1.0, latencyMs: 110, octaveAgnostic: true });
    assert(octUpStrict.hitPct === 0 && octUpFree.hitPct === 100, `Oktave-egal fehlgeschlagen: strict=${octUpStrict.hitPct}%, free=${octUpFree.hitPct}%`);
    assert(isLoopMastered([{ values: { hitPct: 85, tempoPct: 95 } }]) === true, 'isLoopMastered false');
    assert(isLoopMastered([{ values: { hitPct: 70, tempoPct: 80 } }]) === false, 'isLoopMastered false positive');
    return `Good=${good.hitPct}% (${good.meanOffsetMs}ms), Detuned=${detuned.hitPct}%, OktaveEgal=${octUpFree.hitPct}%`;
  });

  // 12. Diagnose 5-click latency detector & ring calibration offset
  await test('Diagnose: 5-Klick-Latenztest (~120 ms) & Ring-Kalibrier-Offset', () => {
    const sr = 48000;
    const clickTimesSec = [0.4, 1.0, 1.6, 2.2, 2.8];
    const trueDelayMs = 120;
    const pcm = new Float32Array(Math.round(3.6 * sr));
    // Subtle background noise
    for (let i = 0; i < pcm.length; i++) pcm[i] = 0.002 * Math.sin(i * 0.03);
    // Inject 5 sharp high-frequency bursts at t + 120 ms
    for (const tc of clickTimesSec) {
      const start = Math.round((tc + trueDelayMs / 1000) * sr);
      const dur = Math.round(0.012 * sr);
      for (let j = 0; j < dur && start + j < pcm.length; j++) {
        const env = Math.exp(-j / (0.004 * sr));
        pcm[start + j] += 0.55 * env * Math.sin((2 * Math.PI * 2400 * j) / sr);
      }
    }
    const res = detectLatencyClicksMs({ pcm, sampleRate: sr, clickTimesSec });
    assert(res.detectedCount === 5 && res.reliable, `Nur ${res.detectedCount}/5 Klicks erkannt`);
    assert(Math.abs(res.medianMs - trueDelayMs) <= 8, `Median-Latenz ${res.medianMs} ms (erwartet ~120 ms)`);

    const off = computeRingCalibrationOffset(-14.0, -17.5);
    assert(off === 3.5, `Kalibrier-Offset falsch: ${off}`);
    return `5/5 Klicks, Median=${res.medianMs} ms, Offset=+${off} dB`;
  });

  // 13. Registry-driven export validation + looper_tip AI schema
  await test('Registry Export-Erweiterung (M-K / loop) & looper_tip KI-Schema', () => {
    registry.register({
      id: 'looper',
      code: 'M-K',
      title: 'Looper',
      exportTypes: ['loop', 'loop_attempt'],
    });
    const manifest = {
      app: APP_ID,
      version: APP_VERSION,
      person: 'nico',
      created: new Date().toISOString(),
      items: [
        { id: 'old1', type: 'quick_check', module: 'M-I', timestamp: new Date().toISOString(), values: {}, files: [] },
        { id: 'lp1', type: 'loop', module: 'M-K', timestamp: new Date().toISOString(), values: { title: 'Test' }, files: ['audio/lp1.ogg'] },
        { id: 'att1', type: 'loop_attempt', module: 'M-K', timestamp: new Date().toISOString(), values: { hitPct: 90 }, files: [] },
      ],
    };
    const chk = validateExportManifest(manifest);
    assert(chk.valid, `Erweitertes Manifest abgelehnt: ${chk.errors.join(', ')}`);

    const body = buildGeminiRequestBody({
      taskType: 'looper_tip',
      variableText: '{"zeile":"test"}',
      thinkingLevel: 'MEDIUM',
    });
    assert(body.contents[0].parts[0].text === STATIC_PROMPTS.looper_tip, 'looper_tip Prompt nicht statisch vorn');
    assert(validateStructuredResponse('looper_tip', {
      gehört: [{ zeit: '0:01', text: 'Sauberer Einsatz' }],
      deutung: 'Guter Anker',
      cue: 'Schmal bleiben',
      uebung: '80 % Tempo',
    }), 'Valides looper_tip Schema abgelehnt');
    assert(!validateStructuredResponse('looper_tip', { gehört: [{}], deutung: 'x', cue: 'y', uebung: 'z' }), 'Defektes gehört-Item akzeptiert');
    return 'Registry M-K/loop valide, looper_tip Schema OK';
  });

  // 14. Song-Karten (M-J): Leitner-light due order, pitch target evaluation, Registry M-J & song_card_feedback schema
  await test('Song-Karten (M-J): Leitner-Reihenfolge, Pitch-Bewertung & KI-Schema', () => {
    assert(validateSongcardsPackage({ format: 'hoerlabor-songcards', version: 1, songs: [] }), 'Valides Song-Karten-Paket abgelehnt');
    assert(!validateSongcardsPackage({ format: 'other', version: 1, songs: [] }), 'Falsches Format akzeptiert');

    const cards = [
      { id: 'sc_nico_c1', values: { cardId: 'c1', cardType: 'high', mode: 'Twang', songId: 's1', hints: { vokal_id: 'aI' } } },
      { id: 'sc_nico_c2', values: { cardId: 'c2', cardType: 'high', mode: 'Twang', songId: 's1', hints: { vokal_id: 'eI' } } },
      { id: 'sc_nico_c3', values: { cardId: 'c3', cardType: 'high', mode: 'Cry', songId: 's2', hints: { vokal_id: 'aI' } } },
    ];
    const pWackelt = computeNextLeitnerState({ cardId: 'c2' }, 'wackelt', 1);
    const pSitzt = computeNextLeitnerState({ cardId: 'c3' }, 'sitzt', 1);
    assert(pWackelt.box === 'wackelt' && pSitzt.box === 'sitzt' && pSitzt.nextDueSession === 6, 'Leitner-Box/Intervall falsch');

    const progMap = new Map([
      ['c2', { values: pWackelt }],
      ['c3', { values: pSitzt }],
    ]);
    // Session 2: wackelt (c2) first, then neu (c1); sitzt (c3, due session 6) not due yet
    const s2 = selectDueCards(cards, progMap, 2);
    assert(s2.due.length === 2 && s2.due[0].values.cardId === 'c2' && s2.due[1].values.cardId === 'c1', 'Session-2-Reihenfolge falsch');
    // Session 6: c3 becomes due again!
    const s6 = selectDueCards(cards, progMap, 6);
    assert(s6.due.length === 3 && s6.due[2].values.cardId === 'c3', 'Sitzt-Karte nach 5 Sessions nicht fällig');

    // Pitch evaluation vs A4 (MIDI 69 = 440 Hz)
    const hit = evaluateHighNoteAttempt({ medianPitchHz: 442, targetMidi: 69, ringRatioDb: -15, ringBaselineDb: -18 });
    const low = evaluateHighNoteAttempt({ medianPitchHz: 415, targetMidi: 69, ringRatioDb: -20, ringBaselineDb: -18 });
    const high = evaluateHighNoteAttempt({ medianPitchHz: 466, targetMidi: 69 });
    assert(hit.verdict === 'hit' && hit.ringDeltaDb === 3, `Hit falsch: ${JSON.stringify(hit)}`);
    assert(low.verdict === 'low' && high.verdict === 'high', 'Zu tief / zu hoch falsch');

    // Registry M-J export + song_card_feedback AI schema
    registry.register({
      id: 'songkarten',
      code: 'M-J',
      title: 'Song-Karten',
      exportTypes: ['song_card', 'song_card_progress'],
    });
    const expChk = validateExportManifest({
      app: APP_ID,
      version: APP_VERSION,
      person: 'nico',
      created: new Date().toISOString(),
      items: [
        { id: 'scp_nico_c1', type: 'song_card_progress', module: 'M-J', timestamp: new Date().toISOString(), values: { box: 'sitzt' }, files: [] },
      ],
    });
    assert(expChk.valid, `M-J Export abgelehnt: ${expChk.errors.join(', ')}`);

    const aiBody = buildGeminiRequestBody({
      taskType: 'song_card_feedback',
      variableText: '{"word":"life"}',
      thinkingLevel: 'MEDIUM',
    });
    assert(aiBody.contents[0].parts[0].text === STATIC_PROMPTS.song_card_feedback, 'song_card_feedback Prompt nicht statisch vorn');
    assert(validateStructuredResponse('song_card_feedback', {
      getroffen: true,
      vokal_ok: true,
      gehört: '0:01–0:03 stabil auf A4',
      cue: 'Weiter so im schmalen Twang.',
    }), 'Valides song_card_feedback Schema abgelehnt');
    assert(!validateStructuredResponse('song_card_feedback', { getroffen: 'yes', vokal_ok: true, gehört: 'x', cue: 'y' }), 'Falscher Typ akzeptiert');
    return `Leitner OK (S2: ${s2.due.length}, S6: ${s6.due.length}), Pitch ${hit.label}/${low.label}/${high.label}, M-J & AI-Schema OK`;
  });

  // 15. Duo-Spiele (M-L): no card repeats within an evening, Bingo line/full detection & auto-tick, Echo-Battle scoring
  await test('Duo-Spiele (M-L): Kein Karten-Repeat, Bingo-Linien & Echo-Battle-Scoring', () => {
    // No repeats within an evening (10 enabled cards + 1 disabled card)
    const deck = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, titel: `Karte ${i}`, anweisung: 'Test', alternative: 'Leise' }));
    deck.push({ id: 'c_off', titel: 'Aus', anweisung: '', alternative: '', disabled: true });
    let used = [];
    const seen = new Set();
    for (let i = 0; i < 10; i++) {
      const d = drawCardWithoutRepeat(deck, used);
      assert(!d.exhausted && d.card, `Draw ${i} unerwartet leer`);
      assert(!seen.has(d.card.id), `Doppelte Karte im Abend gezogen: ${d.card.id}`);
      assert(d.card.id !== 'c_off', 'Deaktivierte Karte wurde gezogen');
      seen.add(d.card.id);
      used = d.nextUsedIds;
    }
    const exhausted = drawCardWithoutRepeat(deck, used);
    assert(exhausted.exhausted && exhausted.card === null, 'Nach allen Karten muss exhausted=true sein');

    const choices = buildRouletteChoices(deck[0], deck, 4);
    assert(choices.length === 4 && choices.some((c) => c.id === 'c0'), 'Roulette-Multiple-Choice fehlerhaft');

    // Bingo 3x3 board & line detection
    const pool = Array.from({ length: 12 }, (_, i) => ({
      id: `b${i}`,
      titel: `Feld ${i}`,
      autoEvent: i === 0 ? 'ampel:reset' : (i === 1 ? 'gold:saved' : null),
    }));
    const board = generateBingoBoard(pool);
    assert(board.length === 9, `Bingo-Brett hat ${board.length} statt 9 Felder`);
    const resetIdx = matchBingoEventToCell(board, 'ampel:reset');
    assert(resetIdx >= 0, 'ampel:reset Auto-Tick-Feld nicht gefunden');

    // Check row, diagonal, full card
    const cells = Array.from({ length: 9 }, (_, i) => ({ checked: false, index: i }));
    assert(detectBingoLines(cells).lineCount === 0, 'Leeres Brett hatte Linien');
    cells[0].checked = cells[1].checked = cells[2].checked = true; // top row
    const rowRes = detectBingoLines(cells);
    assert(rowRes.lineCount === 1 && !rowRes.fullCard, `Reihe nicht erkannt: ${JSON.stringify(rowRes)}`);
    cells[4].checked = cells[8].checked = true; // main diagonal [0,4,8]
    const diagRes = detectBingoLines(cells);
    assert(diagRes.lineCount === 2, `Diagonale nicht erkannt: ${diagRes.lineCount}`);
    cells.forEach((c) => { c.checked = true; });
    const fullRes = detectBingoLines(cells);
    assert(fullRes.fullCard && fullRes.lineCount === 8, `Volle Karte falsch: ${JSON.stringify(fullRes)}`);

    // Echo-Battle pattern & ±30 ct scoring
    const nico = { comfortableLow: 'C3', comfortableHigh: 'G4', falsettoLow: 'G4', falsettoHigh: 'D5', flipLow: 'D4', flipHigh: 'G4' };
    const pat1 = generateEchoPattern(nico, 1, { falsetto: false });
    const pat3 = generateEchoPattern(nico, 3, { falsetto: false });
    const patFal = generateEchoPattern(nico, 2, { falsetto: true });
    assert(pat1.notes.length === 3 && pat3.notes.length === 5 && patFal.notes.length === 4, 'Echo-Muster-Längen falsch');
    assert(patFal.notes.every((n) => n.midi >= 67 && n.midi <= 74), 'Falsett-Muster außerhalb G4–D5');

    const targets = [64, 66, 67]; // E4, F#4, G4
    const goodFrames = [
      { tMs: 0, midi: 64.1, confidence: 0.95 }, { tMs: 200, midi: 63.95, confidence: 0.95 },
      { tMs: 400, midi: 66.05, confidence: 0.95 }, { tMs: 600, midi: 66.0, confidence: 0.95 },
      { tMs: 800, midi: 67.15, confidence: 0.95 }, { tMs: 1000, midi: 66.9, confidence: 0.95 },
    ];
    const badFrames = goodFrames.map((f) => ({ ...f, midi: f.midi + 1.5 })); // +150 ct off
    const sGood = scoreEchoAttempt(goodFrames, targets);
    const sBad = scoreEchoAttempt(badFrames, targets);
    assert(sGood.hitCount === 3 && sGood.pct === 100 && sGood.passed, `Echo gut falsch: ${JSON.stringify(sGood)}`);
    assert(sBad.hitCount === 0 && sBad.pct === 0 && !sBad.passed, `Echo verstimmt falsch: ${JSON.stringify(sBad)}`);
    return `10/10 ohne Repeat, Bingo (1/2/8 Linien), Echo Gut=${sGood.pct}% vs Verstimmt=${sBad.pct}%`;
  });

  // 16. Duo-Spiele (M-L): Quiz pair selection, Evening summary, Registry M-L & 3 AI schemas
  await test('Duo-Spiele (M-L): Quiz-Paarauswahl, Summary, Registry M-L & 3 KI-Schemas', () => {
    const takes = [
      { id: 't1', person: 'nico', vowelId: 'a', pitchNote: 'A4', tag: 'mit Anker', timestamp: '2026-11-27T20:00:00Z', blobId: 'b1' },
      { id: 't2', person: 'nico', vowelId: 'a', pitchNote: 'A4', tag: 'ohne', timestamp: '2026-11-27T21:00:00Z', blobId: 'b2' },
      { id: 't3', person: 'thomas', vowelId: 'i', pitchNote: 'F#4', tag: 'test', timestamp: '2026-11-27T20:05:00Z', blobId: 'b3' },
    ];
    const picked = selectQuizPairs(takes, []);
    assert(picked && picked.pairKey === 't1|t2', `Quiz hätte t1|t2 bevorzugen müssen, bekam ${picked?.pairKey}`);
    const picked2 = selectQuizPairs(takes, ['t1|t2']);
    assert(picked2 && picked2.pairKey !== 't1|t2', 'Bereits gespieltes Paar wurde wiederholt');

    const summary = buildEveningSummary({
      players: [{ name: 'Nico' }, { name: 'Thomas' }],
      teamScore: 65,
      startedAt: '2026-11-27T20:00:00Z',
      endedAt: '2026-11-27T21:30:00Z',
      bingo: { cells: Array.from({ length: 9 }, (_, i) => ({ checked: i < 3 })) },
      rouletteRounds: 2,
      rouletteHits: 2,
      pauseGamesCompleted: 1,
      highlights: ['Bingo-Linie geschafft!'],
    });
    const lineCnt = summary.split('\n').length;
    assert(lineCnt >= 4 && lineCnt <= 6 && summary.includes('65 Team-Punkte'), `Summary-Format unerwartet (${lineCnt} Zeilen)`);

    assert(validateDuoDecksPackage({ format: 'hoerlabor-duo-deck', deck: 'roulette', cards: [] }), 'Deck-Format abgelehnt');
    assert(!validateDuoDecksPackage({ format: 'hoerlabor-duo-deck', deck: 'invalid', cards: [] }), 'Ungültiges Deck akzeptiert');

    registry.register({
      id: 'duo',
      code: 'M-L',
      title: 'Duo-Spiele',
      exportTypes: ['duo_session', 'duo_deck'],
    });
    const expChk = validateExportManifest({
      app: APP_ID,
      version: APP_VERSION,
      person: 'nico',
      created: new Date().toISOString(),
      items: [
        { id: 'duo_1', type: 'duo_session', module: 'M-L', timestamp: new Date().toISOString(), values: { teamScore: 65 }, files: [] },
      ],
    });
    assert(expChk.valid, `M-L Export abgelehnt: ${expChk.errors.join(', ')}`);

    // 3 new AI tasks
    for (const [task, level] of [['duo_quiz_explain', 'MEDIUM'], ['duo_hum_hint', 'LOW'], ['duo_generate_cards', 'LOW']]) {
      const body = buildGeminiRequestBody({ taskType: task, variableText: '{}', thinkingLevel: level });
      assert(body.contents[0].parts[0].text === STATIC_PROMPTS[task], `${task} Prompt nicht vorn`);
      assert(body.generationConfig.thinkingConfig.thinkingLevel === level, `${task} thinkingLevel falsch`);
    }
    assert(validateStructuredResponse('duo_quiz_explain', {
      freier: 'A',
      gehört: [{ take: 'A', zeit: '0:01', text: 'Freier Klang' }],
      worauf_achten: 'Kiefer locker',
    }), 'duo_quiz_explain Schema abgelehnt');
    assert(!validateStructuredResponse('duo_quiz_explain', {
      freier: 'C',
      gehört: [{ take: 'A', zeit: '0:01', text: 'x' }],
      worauf_achten: 'y',
    }), 'Ungültiges freier="C" akzeptiert');
    assert(validateStructuredResponse('duo_hum_hint', { tipp: 'Treibender Pop-Beat' }), 'duo_hum_hint abgelehnt');
    assert(validateStructuredResponse('duo_generate_cards', {
      deck: 'regisseur',
      cards: [{ titel: 'T', anweisung: 'A', alternative: 'Alt' }],
    }), 'duo_generate_cards abgelehnt');

    return `Quiz=${picked.pairKey}, Summary=${lineCnt} Zeilen, M-L & 3 KI-Schemas OK`;
  });

  return results;
}
