// AudioWorkletProcessor for real-time YIN pitch, 4096-point Hann FFT ring ratio,
// spectral centroid, 1/3-octave LTAS bands, and raw PCM streaming for recording.

import {
  detectPitchYIN,
  computeSpectrumMetrics,
  MedianFilter,
} from './dsp.js';
import { DEFAULT_RING_BAND, DEFAULT_REF_BAND } from '../constants.js';

class VocalAnalyzerProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = options?.processorOptions || {};
    this.ringBand = opts.ringBand || [...DEFAULT_RING_BAND];
    this.refBand = opts.refBand || [...DEFAULT_REF_BAND];
    this.calibrationOffsetDb = opts.calibrationOffsetDb || 0;
    this.yinThreshold = opts.yinThreshold || 0.15;

    this.fftSize = 4096;
    this.yinSize = 2048;
    this.hopSize = 1024; // ~21 ms @ 48 kHz

    this.ringBuf = new Float32Array(this.fftSize);
    this.writeIdx = 0;
    this.filled = 0;
    this.sinceAnalysis = 0;
    this.frameCounter = 0;

    this.medianPitch = new MedianFilter(5);
    this.pcmBatch = new Float32Array(2048);
    this.pcmBatchIdx = 0;

    this.port.onmessage = (event) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'config') {
        if (Array.isArray(msg.ringBand) && msg.ringBand.length === 2) {
          this.ringBand = msg.ringBand;
        }
        if (typeof msg.calibrationOffsetDb === 'number') {
          this.calibrationOffsetDb = msg.calibrationOffsetDb;
        }
      }
    };
  }

  readLatest(size) {
    const out = new Float32Array(size);
    const start = (this.writeIdx - size + this.fftSize) % this.fftSize;
    const firstPart = Math.min(size, this.fftSize - start);
    out.set(this.ringBuf.subarray(start, start + firstPart), 0);
    if (firstPart < size) {
      out.set(this.ringBuf.subarray(0, size - firstPart), firstPart);
    }
    return out;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const ch = input[0];

    for (let i = 0; i < ch.length; i++) {
      const sample = ch[i];
      this.ringBuf[this.writeIdx] = sample;
      this.writeIdx = (this.writeIdx + 1) % this.fftSize;
      if (this.filled < this.fftSize) this.filled++;

      this.pcmBatch[this.pcmBatchIdx++] = sample;
      if (this.pcmBatchIdx >= this.pcmBatch.length) {
        const copy = this.pcmBatch.slice();
        this.port.postMessage({ type: 'pcm', samples: copy }, [copy.buffer]);
        this.pcmBatchIdx = 0;
      }
    }

    this.sinceAnalysis += ch.length;
    if (this.sinceAnalysis >= this.hopSize && this.filled >= this.yinSize) {
      this.sinceAnalysis = 0;
      this.frameCounter++;

      const yinFrame = this.readLatest(this.yinSize);
      const pitchRes = detectPitchYIN(yinFrame, sampleRate, this.yinThreshold);
      const smoothedHz = pitchRes.hz > 0 && pitchRes.confidence >= 0.55
        ? this.medianPitch.push(pitchRes.hz)
        : this.medianPitch.push(0);

      let spec = null;
      // Compute 4096 FFT every 2nd hop (~42 ms) once buffer is full
      if (this.filled >= this.fftSize && this.frameCounter % 2 === 0) {
        const fftFrame = this.readLatest(this.fftSize);
        spec = computeSpectrumMetrics(
          fftFrame,
          sampleRate,
          this.ringBand,
          this.refBand,
          this.calibrationOffsetDb
        );
      }

      this.port.postMessage({
        type: 'analysis',
        time: currentTime,
        hz: smoothedHz,
        rawHz: pitchRes.hz,
        confidence: pitchRes.confidence,
        rms: pitchRes.rms,
        ringRatioDb: spec ? spec.ringRatioDb : null,
        centroidHz: spec ? spec.centroidHz : null,
        rmsDb: spec ? spec.rmsDb : null,
        ltasBandsDb: spec ? Array.from(spec.ltasBandsDb) : null,
      });
    }

    return true;
  }
}

registerProcessor('vocal-analyzer-processor', VocalAnalyzerProcessor);
