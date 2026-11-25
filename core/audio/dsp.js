// Pure JS DSP functions: YIN pitch detection, radix-2 FFT, Hann window,
// ring ratio, spectral centroid, 1/3-octave LTAS, cosine similarity,
// downsampling (48 -> 16 kHz), and 16-bit mono WAV encoding/decoding.
// Zero DOM dependencies so it runs in AudioWorklet, browser, and Node tests.

import { DEFAULT_REF_BAND, DEFAULT_RING_BAND, THIRD_OCTAVE_CENTERS } from '../constants.js';

const hannCache = new Map();

export function getHannWindow(size) {
  let w = hannCache.get(size);
  if (w) return w;
  w = new Float32Array(size);
  const factor = (2 * Math.PI) / (size - 1);
  for (let i = 0; i < size; i++) {
    w[i] = 0.5 * (1 - Math.cos(factor * i));
  }
  hannCache.set(size, w);
  return w;
}

export function computeRms(samples) {
  if (!samples || samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

export function rmsToDb(rms) {
  return 20 * Math.log10(Math.max(rms, 1e-9));
}

// YIN fundamental frequency estimator with CMNDF and parabolic interpolation.
export function detectPitchYIN(frame, sampleRate, threshold = 0.15, minHz = 70, maxHz = 1150) {
  const n = frame.length;
  const half = n >> 1;
  const rms = computeRms(frame);
  if (rms < 0.004) {
    return { hz: 0, confidence: 0, rms };
  }

  const minTau = Math.max(2, Math.floor(sampleRate / maxHz));
  const maxTau = Math.min(half - 2, Math.ceil(sampleRate / minHz));
  if (maxTau <= minTau) {
    return { hz: 0, confidence: 0, rms };
  }

  const diff = new Float32Array(maxTau + 2);
  const cmndf = new Float32Array(maxTau + 2);

  // Difference function d(tau)
  for (let tau = 1; tau <= maxTau + 1; tau++) {
    let sum = 0;
    const limit = half;
    for (let i = 0; i < limit; i++) {
      const delta = frame[i] - frame[i + tau];
      sum += delta * delta;
    }
    diff[tau] = sum;
  }

  // Cumulative mean normalized difference function
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxTau + 1; tau++) {
    runningSum += diff[tau];
    cmndf[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
  }

  // Absolute threshold search (first local minimum below threshold)
  let bestTau = -1;
  for (let tau = minTau; tau <= maxTau; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 <= maxTau && cmndf[tau + 1] < cmndf[tau]) {
        tau++;
      }
      bestTau = tau;
      break;
    }
  }

  // Fallback: global minimum if slightly above threshold (low confidence)
  if (bestTau === -1) {
    let minVal = Infinity;
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (cmndf[tau] < minVal) {
        minVal = cmndf[tau];
        bestTau = tau;
      }
    }
    if (minVal > 0.45) {
      return { hz: 0, confidence: Math.max(0, 1 - minVal), rms };
    }
  }

  // Parabolic interpolation around bestTau
  let refinedTau = bestTau;
  if (bestTau > 1 && bestTau < maxTau) {
    const s0 = cmndf[bestTau - 1];
    const s1 = cmndf[bestTau];
    const s2 = cmndf[bestTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-12) {
      const shift = (s2 - s0) / denom;
      if (Math.abs(shift) < 1) {
        refinedTau = bestTau + shift;
      }
    }
  }

  const hz = sampleRate / refinedTau;
  const confidence = Math.max(0, Math.min(1, 1 - cmndf[bestTau]));
  if (hz < minHz || hz > maxHz) {
    return { hz: 0, confidence: 0, rms };
  }
  return { hz, confidence, rms };
}

export class MedianFilter {
  constructor(size = 5) {
    this.size = size;
    this.buf = [];
  }

  push(val) {
    if (!Number.isFinite(val) || val <= 0) {
      this.buf.shift();
      return 0;
    }
    this.buf.push(val);
    if (this.buf.length > this.size) this.buf.shift();
    const sorted = [...this.buf].sort((a, b) => a - b);
    const mid = sorted.length >> 1;
    return sorted.length % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
  }

  reset() {
    this.buf.length = 0;
  }
}

// In-place iterative radix-2 Cooley-Tukey FFT.
export function fftRadix2(re, im) {
  const n = re.length;
  // Bit-reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) {
      j ^= bit;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wLenRe = Math.cos(angle);
    const wLenIm = Math.sin(angle);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uRe = re[i + j];
        const uIm = im[i + j];
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm;
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + half] = uRe - vRe;
        im[i + j + half] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }
}

// Computes ring ratio (dB), spectral centroid (Hz), 1/3-octave band levels (dB),
// and compact spectrum snapshot from a 4096-sample frame.
export function computeSpectrumMetrics(
  frame,
  sampleRate,
  ringBand = DEFAULT_RING_BAND,
  refBand = DEFAULT_REF_BAND,
  calibrationOffsetDb = 0
) {
  const n = frame.length;
  const win = getHannWindow(n);
  const re = new Float32Array(n);
  const im = new Float32Array(n);

  let rmsAcc = 0;
  for (let i = 0; i < n; i++) {
    const s = frame[i];
    rmsAcc += s * s;
    re[i] = s * win[i];
  }
  const rms = Math.sqrt(rmsAcc / n);
  const rmsDb = rmsToDb(rms);

  fftRadix2(re, im);

  const half = n >> 1;
  const binHz = sampleRate / n;
  const power = new Float32Array(half);
  const mag = new Float32Array(half);

  let ringEnergy = 0;
  let refEnergy = 0;
  let centroidNum = 0;
  let centroidDen = 0;

  const ringLo = ringBand[0];
  const ringHi = ringBand[1];
  const refLo = refBand[0];
  const refHi = refBand[1];

  for (let k = 1; k < half; k++) {
    const f = k * binHz;
    const p = re[k] * re[k] + im[k] * im[k];
    const m = Math.sqrt(p);
    power[k] = p;
    mag[k] = m;

    if (f >= ringLo && f <= ringHi) ringEnergy += p;
    if (f >= refLo && f <= refHi) refEnergy += p;
    if (f >= 80 && f <= 8000) {
      centroidNum += f * m;
      centroidDen += m;
    }
  }

  const ringRatioDb = 10 * Math.log10((ringEnergy + 1e-18) / (refEnergy + 1e-18)) + calibrationOffsetDb;
  const centroidHz = centroidDen > 1e-9 ? centroidNum / centroidDen : 0;

  // 1/3-octave band power in dB (0.2 - 6.3 kHz)
  const factor = Math.pow(2, 1 / 6);
  const ltasBandsDb = new Float32Array(THIRD_OCTAVE_CENTERS.length);
  for (let b = 0; b < THIRD_OCTAVE_CENTERS.length; b++) {
    const fc = THIRD_OCTAVE_CENTERS[b];
    const kLo = Math.max(1, Math.floor((fc / factor) / binHz));
    const kHi = Math.min(half - 1, Math.ceil((fc * factor) / binHz));
    let sumP = 0;
    let count = 0;
    for (let k = kLo; k <= kHi; k++) {
      sumP += power[k];
      count++;
    }
    const avgP = count > 0 ? sumP / count : 0;
    // Normalize relative to FFT length so dB is comparable across captures
    ltasBandsDb[b] = 10 * Math.log10((avgP / (n * n)) + 1e-15);
  }

  return {
    ringRatioDb,
    centroidHz,
    rms,
    rmsDb,
    ltasBandsDb,
  };
}

// Compute long-term average spectrum (1/3-octave bands) + summary metrics over a full PCM clip.
export function analyzeAudioClip(
  samples,
  sampleRate,
  ringBand = DEFAULT_RING_BAND,
  refBand = DEFAULT_REF_BAND,
  calibrationOffsetDb = 0
) {
  const fftSize = 4096;
  const hop = 2048;
  const yinSize = 2048;

  const bandPowerSum = new Float64Array(THIRD_OCTAVE_CENTERS.length);
  const ringRatios = [];
  const centroids = [];
  const pitchesHz = [];
  const pitchCents = [];
  let specFrames = 0;

  // Pitch track
  const med = new MedianFilter(5);
  for (let off = 0; off + yinSize <= samples.length; off += 1024) {
    const slice = samples.subarray(off, off + yinSize);
    const res = detectPitchYIN(slice, sampleRate, 0.15);
    if (res.hz > 0 && res.confidence >= 0.7) {
      const smoothed = med.push(res.hz);
      if (smoothed > 0) pitchesHz.push(smoothed);
    }
  }

  // Spectrum frames
  for (let off = 0; off + fftSize <= samples.length; off += hop) {
    const slice = samples.subarray(off, off + fftSize);
    const rms = computeRms(slice);
    if (rms < 0.008) continue;
    const m = computeSpectrumMetrics(slice, sampleRate, ringBand, refBand, calibrationOffsetDb);
    ringRatios.push(m.ringRatioDb);
    centroids.push(m.centroidHz);
    for (let b = 0; b < m.ltasBandsDb.length; b++) {
      bandPowerSum[b] += Math.pow(10, m.ltasBandsDb[b] / 10);
    }
    specFrames++;
  }

  // Fallback if clip is shorter than 4096 samples
  if (specFrames === 0 && samples.length > 0) {
    const padded = new Float32Array(fftSize);
    padded.set(samples.subarray(0, Math.min(samples.length, fftSize)));
    const m = computeSpectrumMetrics(padded, sampleRate, ringBand, refBand, calibrationOffsetDb);
    ringRatios.push(m.ringRatioDb);
    centroids.push(m.centroidHz);
    for (let b = 0; b < m.ltasBandsDb.length; b++) {
      bandPowerSum[b] += Math.pow(10, m.ltasBandsDb[b] / 10);
    }
    specFrames = 1;
  }

  const ltasBandsDb = Array.from(bandPowerSum, (p) => 10 * Math.log10((p / Math.max(1, specFrames)) + 1e-15));
  const medianPitchHz = median(pitchesHz);
  const medianRingRatioDb = median(ringRatios);
  const medianCentroidHz = median(centroids);

  let pitchStabilityCentsSd = 0;
  if (pitchesHz.length >= 2 && medianPitchHz > 0) {
    for (const hz of pitchesHz) {
      pitchCents.push(1200 * Math.log2(hz / medianPitchHz));
    }
    pitchStabilityCentsSd = stdDev(pitchCents);
  }

  return {
    durationSec: samples.length / sampleRate,
    medianPitchHz: round2(medianPitchHz),
    ringRatioDb: round2(medianRingRatioDb),
    centroidHz: Math.round(medianCentroidHz),
    pitchStabilityCentsSd: round2(pitchStabilityCentsSd),
    voicedFrames: pitchesHz.length,
    ltasBandsDb: ltasBandsDb.map(round2),
  };
}

// Cosine similarity of 1/3-octave dB bands in 1-5 kHz (level-normalized to shape, 0..100).
export function computeGhostSimilarity(bandsA, bandsB, minHz = 1000, maxHz = 5000) {
  if (!bandsA || !bandsB || bandsA.length !== bandsB.length) return 0;
  const idx = [];
  for (let i = 0; i < THIRD_OCTAVE_CENTERS.length; i++) {
    const fc = THIRD_OCTAVE_CENTERS[i];
    if (fc >= minHz && fc <= maxHz) idx.push(i);
  }
  if (idx.length === 0) return 0;

  // Shift both curves so their own mean in 1-5 kHz is 0 (invariant to mic gain)
  // plus add a small positive pedestal so cosine reflects envelope alignment smoothly.
  let meanA = 0;
  let meanB = 0;
  for (const i of idx) {
    meanA += bandsA[i];
    meanB += bandsB[i];
  }
  meanA /= idx.length;
  meanB /= idx.length;

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const i of idx) {
    const a = bandsA[i] - meanA;
    const b = bandsB[i] - meanB;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  if (normA < 1e-9 || normB < 1e-9) return 100;
  const cos = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  // Map [-1, 1] -> [0, 100]
  return Math.round(Math.max(0, Math.min(100, (cos + 1) * 50)));
}

// Downsample Float32 PCM (e.g. 48 kHz -> 16 kHz) with box/triangular anti-aliasing filter.
export function downsamplePCM(samples, fromRate, toRate = 16000) {
  if (!samples || samples.length === 0) return new Float32Array(0);
  if (fromRate === toRate) return new Float32Array(samples);
  const ratio = fromRate / toRate;
  const outLen = Math.max(1, Math.floor(samples.length / ratio));
  const out = new Float32Array(outLen);
  const radius = Math.max(1, Math.ceil(ratio));

  for (let i = 0; i < outLen; i++) {
    const center = i * ratio;
    const start = Math.max(0, Math.floor(center - radius));
    const end = Math.min(samples.length - 1, Math.ceil(center + radius));
    let sum = 0;
    let wSum = 0;
    for (let j = start; j <= end; j++) {
      const dist = Math.abs(j - center) / radius;
      const w = Math.max(0, 1 - dist);
      sum += samples[j] * w;
      wSum += w;
    }
    out[i] = wSum > 0 ? sum / wSum : samples[Math.min(samples.length - 1, Math.round(center))];
  }
  return out;
}

// Encode Float32 mono PCM [-1, 1] into 16-bit little-endian WAV ArrayBuffer.
export function encodeWAV16(samples, sampleRate) {
  const numSamples = samples.length;
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true);  // PCM format
  view.setUint16(22, 1, true);  // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true);  // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    view.setInt16(offset, int16, true);
    offset += 2;
  }
  return buffer;
}

// Decode 16-bit PCM WAV ArrayBuffer back to { samples: Float32Array, sampleRate, channels }.
export function decodeWAV16(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  if (readAscii(view, 0, 4) !== 'RIFF' || readAscii(view, 8, 4) !== 'WAVE') {
    throw new Error('Ungültige WAV-Datei');
  }
  let pos = 12;
  let sampleRate = 48000;
  let channels = 1;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataLength = 0;

  while (pos + 8 <= view.byteLength) {
    const id = readAscii(view, pos, 4);
    const size = view.getUint32(pos + 4, true);
    if (id === 'fmt ') {
      channels = view.getUint16(pos + 10, true);
      sampleRate = view.getUint32(pos + 12, true);
      bitsPerSample = view.getUint16(pos + 22, true);
    } else if (id === 'data') {
      dataOffset = pos + 8;
      dataLength = Math.min(size, view.byteLength - dataOffset);
      break;
    }
    pos += 8 + size + (size % 2);
  }

  if (dataOffset < 0 || bitsPerSample !== 16) {
    throw new Error('Nur 16-Bit PCM WAV wird unterstützt');
  }
  const frameCount = Math.floor(dataLength / (2 * channels));
  const samples = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    let acc = 0;
    for (let ch = 0; ch < channels; ch++) {
      acc += view.getInt16(dataOffset + (i * channels + ch) * 2, true) / 32768;
    }
    samples[i] = acc / channels;
  }
  return { samples, sampleRate, channels };
}

function writeAscii(view, offset, str) {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function readAscii(view, offset, len) {
  let s = '';
  for (let i = 0; i < len; i++) {
    s += String.fromCharCode(view.getUint8(offset + i));
  }
  return s;
}

export function median(arr) {
  if (!arr || arr.length === 0) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m] : 0.5 * (s[m - 1] + s[m]);
}

export function stdDev(arr) {
  if (!arr || arr.length < 2) return 0;
  const avg = arr.reduce((a, b) => a + b, 0) / arr.length;
  const variance = arr.reduce((acc, v) => acc + (v - avg) * (v - avg), 0) / arr.length;
  return Math.sqrt(variance);
}

export function round2(v) {
  return Math.round(v * 100) / 100;
}

export function arrayBufferToBase64(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
