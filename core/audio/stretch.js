// Pure-JS WSOLA (Waveform Similarity Overlap-Add) pitch-preserving time stretcher.
// Zero DOM dependencies so it runs cleanly in both browser and Node unit tests.
// Designed for 70-100% tempo practice in the Problemstellen-Looper.

import { getHannWindow } from './dsp.js';

/**
 * Time-stretch an array of channel Float32Arrays (mono or stereo) without changing pitch.
 * Computes the similarity lag on a mono mixdown so stereo channels stay phase-aligned.
 *
 * @param {Float32Array[]} channels - Array of equal-length Float32Arrays (1 = mono, 2 = stereo)
 * @param {number} tempo - Playback speed ratio in [0.5, 1.5], e.g. 0.75 for 75% tempo
 * @param {number} sampleRate - Sample rate in Hz (e.g. 48000)
 * @returns {Float32Array[]} Stretched channel buffers
 */
export function wsolaStretchChannels(channels, tempo = 1.0, sampleRate = 48000) {
  if (!Array.isArray(channels) || channels.length === 0) return [];
  const inLen = channels[0].length;
  if (inLen === 0) return channels.map(() => new Float32Array(0));

  const clampedTempo = Math.max(0.5, Math.min(1.5, Number(tempo) || 1.0));
  if (Math.abs(clampedTempo - 1.0) < 1e-4) {
    return channels.map((ch) => new Float32Array(ch));
  }

  // Mono reference for cross-correlation lag search
  const numCh = channels.length;
  let ref;
  if (numCh === 1) {
    ref = channels[0];
  } else {
    ref = new Float32Array(inLen);
    const inv = 1 / numCh;
    for (let i = 0; i < inLen; i++) {
      let s = 0;
      for (let c = 0; c < numCh; c++) s += channels[c][i];
      ref[i] = s * inv;
    }
  }

  // Frame parameters scaled gently to sampleRate (~42 ms Hann window, 50% synthesis overlap)
  const winSize = sampleRate >= 40000 ? 2048 : 1024;
  const hs = winSize >> 1; // 50% overlap -> Hann COLA = 1.0
  const searchMax = Math.max(64, Math.round(0.012 * sampleRate)); // ±12 ms covers down to ~83 Hz
  const cmpLen = hs; // Compare overlap region (half window)
  const hann = getHannWindow(winSize);

  const outLen = Math.max(winSize, Math.round(inLen / clampedTempo));
  const outChannels = channels.map(() => new Float32Array(outLen + winSize));
  const norm = new Float32Array(outLen + winSize);

  // Copy initial frame (m = 0)
  const firstN = Math.min(winSize, inLen);
  for (let i = 0; i < firstN; i++) {
    const w = hann[i];
    norm[i] += w;
    for (let c = 0; c < numCh; c++) {
      outChannels[c][i] += channels[c][i] * w;
    }
  }

  let prevInputPos = 0;
  const maxFrames = Math.ceil((outLen - winSize) / hs) + 1;

  for (let m = 1; m <= maxFrames; m++) {
    const outPos = m * hs;
    if (outPos >= outLen) break;

    const nominalPos = Math.round(outPos * clampedTempo);
    const naturalPos = prevInputPos + hs;

    // Bounds for candidate analysis positions
    const minPos = Math.max(0, nominalPos - searchMax);
    const maxPos = Math.min(inLen - winSize, nominalPos + searchMax);

    let bestPos;
    if (maxPos <= minPos) {
      bestPos = Math.max(0, Math.min(inLen - winSize, nominalPos));
    } else if (naturalPos + cmpLen > inLen) {
      bestPos = Math.max(0, Math.min(inLen - winSize, nominalPos));
    } else {
      // Coarse search (step 4 samples, stride 4 in correlation) for mobile speed
      let bestScore = -Infinity;
      let coarsePos = Math.max(minPos, Math.min(maxPos, nominalPos));

      // Precompute natural segment energy (stride 4)
      let natEnergy = 1e-12;
      for (let i = 0; i < cmpLen; i += 4) {
        const v = ref[naturalPos + i];
        natEnergy += v * v;
      }

      for (let cand = minPos; cand <= maxPos; cand += 4) {
        let dot = 0;
        let candEnergy = 1e-12;
        for (let i = 0; i < cmpLen; i += 4) {
          const a = ref[naturalPos + i];
          const b = ref[cand + i];
          dot += a * b;
          candEnergy += b * b;
        }
        const score = dot / Math.sqrt(natEnergy * candEnergy);
        if (score > bestScore) {
          bestScore = score;
          coarsePos = cand;
        }
      }

      // Fine refinement (±4 samples, full resolution)
      const refLo = Math.max(minPos, coarsePos - 4);
      const refHi = Math.min(maxPos, coarsePos + 4);
      let fineScore = -Infinity;
      bestPos = coarsePos;
      let natEnergyFull = 1e-12;
      for (let i = 0; i < cmpLen; i += 2) {
        const v = ref[naturalPos + i];
        natEnergyFull += v * v;
      }
      for (let cand = refLo; cand <= refHi; cand++) {
        let dot = 0;
        let candEnergy = 1e-12;
        for (let i = 0; i < cmpLen; i += 2) {
          const a = ref[naturalPos + i];
          const b = ref[cand + i];
          dot += a * b;
          candEnergy += b * b;
        }
        const score = dot / Math.sqrt(natEnergyFull * candEnergy);
        if (score > fineScore) {
          fineScore = score;
          bestPos = cand;
        }
      }
    }

    // Overlap-add Hann-windowed frame across all channels
    const avail = Math.min(winSize, inLen - bestPos);
    for (let i = 0; i < avail; i++) {
      const w = hann[i];
      norm[outPos + i] += w;
      for (let c = 0; c < numCh; c++) {
        outChannels[c][outPos + i] += channels[c][bestPos + i] * w;
      }
    }

    prevInputPos = bestPos;
  }

  // Normalize by accumulated Hann envelope and trim to exact outLen
  return outChannels.map((buf) => {
    const trimmed = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const n = norm[i];
      trimmed[i] = n > 1e-3 ? Math.max(-1, Math.min(1, buf[i] / n)) : 0;
    }
    return trimmed;
  });
}

/**
 * Convenience mono wrapper for unit tests and single-channel buffers.
 */
export function wsolaStretch(samples, tempo = 1.0, sampleRate = 48000) {
  const res = wsolaStretchChannels([samples], tempo, sampleRate);
  return res[0] || new Float32Array(0);
}

/**
 * Stretch a WebAudio AudioBuffer offline via WSOLA (returns a new AudioBuffer).
 */
export function stretchAudioBuffer(audioCtx, buffer, tempo) {
  if (!buffer) return null;
  if (Math.abs(tempo - 1.0) < 1e-4) return buffer;
  const channels = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }
  const stretched = wsolaStretchChannels(channels, tempo, buffer.sampleRate);
  const outBuf = audioCtx.createBuffer(
    stretched.length,
    Math.max(1, stretched[0].length),
    buffer.sampleRate
  );
  for (let c = 0; c < stretched.length; c++) {
    outBuf.copyToChannel(stretched[c], c);
  }
  return outBuf;
}
