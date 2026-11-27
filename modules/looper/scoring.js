// Pure-JS Looper attempt scoring, latency compensation, syllable slicing (Gold link),
// and mastery badge logic. Zero DOM dependencies -> unit-testable in Node.

import { centsBetween, midiToHz } from '../../core/constants.js';
import { computeRms, detectPitchYIN, median } from '../../core/audio/dsp.js';

export const PITCH_HIT_TOLERANCE_CENTS = 50;

/**
 * Align recorded PCM with playback timeline by compensating round-trip latency (ms).
 * Positive latencyMs means the recording arrived later than playback -> shift left by latencySamples.
 */
export function compensateLatency(pcm, sampleRate, latencyMs = 0) {
  if (!pcm || pcm.length === 0) return new Float32Array(0);
  const shift = Math.round(((Number(latencyMs) || 0) / 1000) * sampleRate);
  if (shift === 0) return pcm;
  if (shift > 0) {
    if (shift >= pcm.length) return new Float32Array(0);
    return pcm.subarray(shift);
  }
  // Negative shift (prepend silence)
  const pad = Math.abs(shift);
  const out = new Float32Array(pad + pcm.length);
  out.set(pcm, pad);
  return out;
}

/**
 * Score a recorded vocal take against loop syllables.
 *
 * @param {object} opts
 * @param {Float32Array} opts.pcm - Mono recorded samples (starting at playback t=0 of loop region)
 * @param {number} opts.sampleRate
 * @param {Array} opts.syllables - Loop syllables [{ text, start_s, dur_s, midi, golden, word_start }]
 * @param {number} [opts.tempo=1.0] - Tempo ratio (0.70..1.00)
 * @param {number} [opts.regionStartS=0] - Loop A-handle offset in original loop seconds
 * @param {number} [opts.latencyMs=0] - Round-trip device latency in ms
 * @param {boolean} [opts.octaveAgnostic=false] - "Oktave egal" for falsetto practice
 */
export function scoreLoopAttempt({
  pcm,
  sampleRate,
  syllables = [],
  tempo = 1.0,
  regionStartS = 0,
  latencyMs = 0,
  octaveAgnostic = false,
}) {
  const aligned = compensateLatency(pcm, sampleRate, latencyMs);
  const safeTempo = Math.max(0.5, Math.min(1.5, Number(tempo) || 1.0));

  // Build pitch & RMS frames every 15 ms
  const hopSec = 0.015;
  const hopSamples = Math.max(128, Math.round(hopSec * sampleRate));
  const yinSize = sampleRate >= 40000 ? 2048 : 1024;
  const frames = [];

  for (let off = 0; off + yinSize <= aligned.length; off += hopSamples) {
    const slice = aligned.subarray(off, off + yinSize);
    const rms = computeRms(slice);
    let hz = 0;
    let conf = 0;
    if (rms >= 0.008) {
      const y = detectPitchYIN(slice, sampleRate, 0.18, 80, 1100);
      if (y.hz > 0 && y.confidence >= 0.65) {
        hz = y.hz;
        conf = y.confidence;
      }
    }
    const centerSec = (off + yinSize * 0.5) / sampleRate;
    frames.push({ t: centerSec, rms, hz, conf });
  }

  // Fine RMS envelope (5 ms hop) for onset offset estimation
  const envHop = Math.max(64, Math.round(0.005 * sampleRate));
  const envWin = Math.max(128, Math.round(0.015 * sampleRate));
  const env = [];
  for (let off = 0; off + envWin <= aligned.length; off += envHop) {
    env.push({
      t: off / sampleRate,
      rms: computeRms(aligned.subarray(off, off + envWin)),
    });
  }

  const syllableResults = [];
  let pitchedCount = 0;
  let hitCount = 0;
  const onsetOffsetsMs = [];

  for (let idx = 0; idx < syllables.length; idx++) {
    const s = syllables[idx];
    const playStart = (s.start_s - regionStartS) / safeTempo;
    const playDur = Math.max(0.05, (s.dur_s || 0.15) / safeTempo);
    const playEnd = playStart + playDur;

    // Skip syllables outside recorded A-B region
    if (playEnd < 0 || playStart > aligned.length / sampleRate + 0.15) {
      syllableResults.push({
        index: idx,
        text: s.text,
        midi: s.midi ?? null,
        status: 'skipped',
        centsError: null,
        onsetOffsetMs: null,
      });
      continue;
    }

    if (s.midi == null) {
      syllableResults.push({
        index: idx,
        text: s.text,
        midi: null,
        status: 'unpitched',
        centsError: null,
        onsetOffsetMs: null,
      });
      continue;
    }

    pitchedCount++;
    const targetHz = midiToHz(s.midi);

    // Collect voiced pitch frames inside syllable window (slight inset for cleaner steady-state pitch)
    const inset = Math.min(0.035, playDur * 0.15);
    const voiced = frames
      .filter((f) => f.hz > 0 && f.t >= playStart + inset && f.t <= playEnd - inset * 0.5)
      .map((f) => f.hz);

    // Fallback to full syllable window if inset yielded no frames
    const fallbackVoiced = voiced.length > 0
      ? voiced
      : frames.filter((f) => f.hz > 0 && f.t >= playStart - 0.02 && f.t <= playEnd + 0.02).map((f) => f.hz);

    let status = 'unvoiced';
    let centsError = null;
    if (fallbackVoiced.length > 0) {
      const medHz = median(fallbackVoiced);
      let err = centsBetween(medHz, targetHz);
      if (octaveAgnostic) {
        // Fold into [-600, +600] cents (octave-invariant)
        err = ((((err + 600) % 1200) + 1200) % 1200) - 600;
      }
      centsError = Math.round(err);
      if (Math.abs(centsError) <= PITCH_HIT_TOLERANCE_CENTS) {
        status = 'hit';
        hitCount++;
      } else if (Math.abs(centsError) <= 100) {
        status = 'close';
      } else {
        status = 'miss';
      }
    }

    // Onset offset detection in [playStart - 0.18s, playStart + min(0.25s, playDur)]
    let onsetOffsetMs = null;
    const winLo = Math.max(0, playStart - 0.18);
    const winHi = playStart + Math.min(0.25, playDur);
    const localEnv = env.filter((e) => e.t >= winLo && e.t <= winHi);
    if (localEnv.length >= 3) {
      let peakRms = 0;
      let minRms = Infinity;
      for (const e of localEnv) {
        if (e.rms > peakRms) peakRms = e.rms;
        if (e.rms < minRms) minRms = e.rms;
      }
      // Only detect an onset if there is an actual rise into the syllable (not flat continuous noise)
      if (peakRms >= 0.015 && peakRms > minRms * 1.6) {
        const thresh = minRms + (peakRms - minRms) * 0.35;
        for (let k = 1; k < localEnv.length; k++) {
          if (localEnv[k].rms >= thresh && localEnv[k - 1].rms < thresh) {
            onsetOffsetMs = Math.round((localEnv[k].t - playStart) * 1000);
            onsetOffsetsMs.push(onsetOffsetMs);
            break;
          }
        }
      }
    }

    syllableResults.push({
      index: idx,
      text: s.text,
      midi: s.midi,
      status,
      centsError,
      onsetOffsetMs,
    });
  }

  const hitPct = pitchedCount > 0 ? Math.round((hitCount / pitchedCount) * 100) : 0;
  const meanOffsetMs = onsetOffsetsMs.length > 0
    ? Math.round(onsetOffsetsMs.reduce((a, b) => a + b, 0) / onsetOffsetsMs.length)
    : 0;

  return {
    hitPct,
    hitCount,
    pitchedCount,
    meanOffsetMs,
    octaveAgnostic: Boolean(octaveAgnostic),
    syllableResults,
  };
}

/**
 * Extract the PCM slice of a sustained syllable from a recorded attempt (for Gold-Take export to vokalmap).
 */
export function sliceSyllablePcm(pcm, sampleRate, syllable, tempo = 1.0, regionStartS = 0, latencyMs = 0) {
  const aligned = compensateLatency(pcm, sampleRate, latencyMs);
  const safeTempo = Math.max(0.5, Math.min(1.5, Number(tempo) || 1.0));
  const startS = Math.max(0, (syllable.start_s - regionStartS) / safeTempo - 0.08);
  const endS = Math.min(aligned.length / sampleRate, (syllable.start_s + Math.max(0.4, syllable.dur_s) - regionStartS) / safeTempo + 0.12);
  const i0 = Math.max(0, Math.floor(startS * sampleRate));
  const i1 = Math.min(aligned.length, Math.ceil(endS * sampleRate));
  if (i1 <= i0) return new Float32Array(0);
  return aligned.slice(i0, i1);
}

/**
 * Determine whether a loop deserves the "sitzt ✓" mastery badge.
 */
export function isLoopMastered(attempts = []) {
  return attempts.some((a) => {
    const score = Number(a?.values?.hitPct ?? a?.hitPct ?? 0);
    const tempoPct = Number(a?.values?.tempoPct ?? a?.tempoPct ?? 100);
    return (score >= 80 && tempoPct >= 95) || (score >= 85 && tempoPct >= 90);
  });
}
