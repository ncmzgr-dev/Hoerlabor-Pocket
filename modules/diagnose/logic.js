// Pure-JS logic for Diagnose & Kalibrier-Assistent:
// - 5-click round-trip latency onset detector
// - Ring calibration offset calculator
// Zero DOM dependencies -> unit-testable in Node.

import { median } from '../../core/audio/dsp.js';

/**
 * Detect round-trip audio latency in ms from a recording of N short playback clicks.
 *
 * @param {object} opts
 * @param {Float32Array} opts.pcm - Recorded microphone PCM starting at t=0
 * @param {number} opts.sampleRate
 * @param {number[]} opts.clickTimesSec - Scheduled playback times of the clicks (relative to recording start)
 * @param {number} [opts.minDelayMs=10]
 * @param {number} [opts.maxDelayMs=450]
 */
export function detectLatencyClicksMs({
  pcm,
  sampleRate,
  clickTimesSec = [],
  minDelayMs = 10,
  maxDelayMs = 450,
}) {
  if (!pcm || pcm.length < 256 || !clickTimesSec.length) {
    return { delaysMs: [], medianMs: null, detectedCount: 0, totalClicks: clickTimesSec.length, reliable: false };
  }

  // First-order high-pass filter to highlight sharp click transients over low-frequency room noise
  const hp = new Float32Array(pcm.length);
  hp[0] = pcm[0];
  for (let i = 1; i < pcm.length; i++) {
    hp[i] = pcm[i] - 0.92 * pcm[i - 1];
  }

  // Short-time energy envelope (1 ms hop, 2 ms window)
  const hop = Math.max(1, Math.round(0.001 * sampleRate));
  const win = Math.max(2, Math.round(0.002 * sampleRate));
  const envLen = Math.floor((hp.length - win) / hop);
  const env = new Float32Array(Math.max(0, envLen));
  for (let k = 0; k < envLen; k++) {
    const start = k * hop;
    let sum = 0;
    for (let j = 0; j < win; j++) {
      const v = hp[start + j];
      sum += v * v;
    }
    env[k] = Math.sqrt(sum / win);
  }

  const delaysMs = [];
  const msPerFrame = (hop / sampleRate) * 1000;

  for (const tClick of clickTimesSec) {
    const loIdx = Math.max(0, Math.floor(((tClick + minDelayMs / 1000) * sampleRate) / hop));
    const hiIdx = Math.min(envLen - 1, Math.ceil(((tClick + maxDelayMs / 1000) * sampleRate) / hop));
    if (hiIdx <= loIdx + 4) continue;

    // Local noise floor from window values
    const sliceVals = [];
    let peakVal = 0;
    let peakIdx = loIdx;
    for (let k = loIdx; k <= hiIdx; k++) {
      const v = env[k];
      sliceVals.push(v);
      if (v > peakVal) {
        peakVal = v;
        peakIdx = k;
      }
    }
    const floor = median(sliceVals);
    if (peakVal < 0.012 || peakVal < floor * 3.5) {
      continue;
    }

    // Walk back up to 15 ms from peak to find leading edge (35% of peak above floor)
    const edgeThresh = floor + (peakVal - floor) * 0.35;
    let onsetIdx = peakIdx;
    const backLimit = Math.max(loIdx, peakIdx - Math.round(15 / msPerFrame));
    for (let k = peakIdx; k >= backLimit; k--) {
      if (env[k] >= edgeThresh) {
        onsetIdx = k;
      } else {
        break;
      }
    }

    const detectedSec = (onsetIdx * hop) / sampleRate;
    const delayMs = Math.round((detectedSec - tClick) * 1000);
    if (delayMs >= minDelayMs && delayMs <= maxDelayMs) {
      delaysMs.push(delayMs);
    }
  }

  const med = delaysMs.length > 0 ? Math.round(median(delaysMs)) : null;
  return {
    delaysMs,
    medianMs: med,
    detectedCount: delaysMs.length,
    totalClicks: clickTimesSec.length,
    reliable: delaysMs.length >= 3,
  };
}

/**
 * Calculate calibration offset (dB) so phone ring ratio matches desktop Warmup Trainer.
 * offset = desktopDb - phoneRawDb
 */
export function computeRingCalibrationOffset(desktopDb, phoneRawDb) {
  const d = Number(desktopDb);
  const p = Number(phoneRawDb);
  if (!Number.isFinite(d) || !Number.isFinite(p)) return 0;
  return Math.round((d - p) * 10) / 10;
}
