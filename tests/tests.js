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

  return results;
}
