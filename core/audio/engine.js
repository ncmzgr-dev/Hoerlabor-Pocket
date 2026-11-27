// Live microphone audio engine: AudioContext + AudioWorklet + Mikro-Check +
// EMA smoothing + rolling 4 s pre-roll buffer (for retroactive 3 s Gold capture) + WAV recorder.

import {
  DEFAULT_RING_BAND,
  hzToNoteInfo,
  THIRD_OCTAVE_CENTERS,
} from '../constants.js';
import {
  downsamplePCM,
  encodeWAV16,
  analyzeAudioClip,
} from './dsp.js';

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.stream = null;
    this.source = null;
    this.worklet = null;
    this.silentGain = null;
    this.running = false;
    this.sampleRate = 48000;

    // Config
    this.ringBand = [...DEFAULT_RING_BAND];
    this.calibrationOffsetDb = 0;
    this.smoothingMs = 400;

    // Mikro-Check report
    this.micCheck = {
      checked: false,
      ok: false,
      status: 'untested', // 'green' | 'yellow' | 'error' | 'untested'
      settings: null,
      message: 'Noch nicht geprüft. Tippe auf „Mikro starten“.',
    };

    // Smoothed live telemetry
    this.smoothedRingDb = null;
    this.smoothedCentroidHz = null;
    this.smoothedLtas = null;
    this.lastFrame = {
      hz: 0,
      midi: null,
      note: '–',
      cents: 0,
      confidence: 0,
      rms: 0,
      rmsDb: -90,
      ringRatioDb: null,
      centroidHz: null,
      ltasBandsDb: null,
    };

    // Rolling pre-roll buffer (4 seconds at device rate) for retroactive 3s Gold capture & 1s pre-roll
    this.preRollSec = 4.0;
    this.preRollBuf = new Float32Array(48000 * 4);
    this.preRollWrite = 0;
    this.preRollFilled = 0;

    // Active recording state
    this.isRecording = false;
    this.recordChunks = [];
    this.recordSamples = 0;
    this.recordMaxSamples = 0;
    this.recordStopCallback = null;

    this.listeners = new Set();
    this.statusListeners = new Set();
  }

  configure({ ringBand, calibrationOffsetDb, smoothingMs } = {}) {
    if (Array.isArray(ringBand) && ringBand.length === 2) {
      this.ringBand = [Number(ringBand[0]), Number(ringBand[1])];
    }
    if (typeof calibrationOffsetDb === 'number') {
      this.calibrationOffsetDb = calibrationOffsetDb;
    }
    if (typeof smoothingMs === 'number') {
      this.smoothingMs = Math.max(100, Math.min(1500, smoothingMs));
    }
    if (this.worklet) {
      this.worklet.port.postMessage({
        type: 'config',
        ringBand: this.ringBand,
        calibrationOffsetDb: this.calibrationOffsetDb,
      });
    }
  }

  onFrame(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  onStatus(fn) {
    this.statusListeners.add(fn);
    return () => this.statusListeners.delete(fn);
  }

  emitStatus() {
    const info = {
      running: this.running,
      isRecording: this.isRecording,
      sampleRate: this.sampleRate,
      micCheck: this.micCheck,
    };
    for (const fn of this.statusListeners) fn(info);
  }

  async start() {
    if (this.running) return this.micCheck;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.micCheck = {
        checked: true,
        ok: false,
        status: 'error',
        settings: null,
        message: 'Kein Mikrofonzugriff verfügbar (HTTPS oder localhost erforderlich).',
      };
      this.emitStatus();
      throw new Error(this.micCheck.message);
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
        video: false,
      });
    } catch (err) {
      this.micCheck = {
        checked: true,
        ok: false,
        status: 'error',
        settings: null,
        message: `Mikrofon abgelehnt oder nicht gefunden: ${err.message}`,
      };
      this.emitStatus();
      throw err;
    }

    // Mikro-Check: inspect actual track settings
    const track = this.stream.getAudioTracks()[0];
    const s = track && typeof track.getSettings === 'function' ? track.getSettings() : {};
    const ecOff = s.echoCancellation === false;
    const nsOff = s.noiseSuppression === false;
    const agcOff = s.autoGainControl === false;
    const allOff = ecOff && nsOff && agcOff;

    const warnings = [];
    if (!ecOff) warnings.push(`Echo-Unterdrückung (${String(s.echoCancellation ?? 'unbekannt')})`);
    if (!nsOff) warnings.push(`Rauschunterdrückung (${String(s.noiseSuppression ?? 'unbekannt')})`);
    if (!agcOff) warnings.push(`Auto-Gain (${String(s.autoGainControl ?? 'unbekannt')})`);

    this.micCheck = {
      checked: true,
      ok: allOff,
      status: allOff ? 'green' : 'yellow',
      settings: {
        echoCancellation: s.echoCancellation,
        noiseSuppression: s.noiseSuppression,
        autoGainControl: s.autoGainControl,
        sampleRate: s.sampleRate,
        channelCount: s.channelCount,
        label: track?.label || 'Mikrofon',
      },
      message: allOff
        ? 'Alle drei Klangfilter sind aus (Rohsignal aktiv).'
        : `Hinweis: Gerät meldet nicht alle Filter als aus (${warnings.join(', ')}). Messwerte können leicht geglättet sein.`,
    };

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.sampleRate = this.ctx.sampleRate;

    // Resize pre-roll ring buffer to match actual device sample rate
    const preRollLen = Math.round(this.sampleRate * this.preRollSec);
    this.preRollBuf = new Float32Array(preRollLen);
    this.preRollWrite = 0;
    this.preRollFilled = 0;

    const workletUrl = new URL('./worklet.js', import.meta.url);
    await this.ctx.audioWorklet.addModule(workletUrl.href);

    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.worklet = new AudioWorkletNode(this.ctx, 'vocal-analyzer-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      processorOptions: {
        ringBand: this.ringBand,
        calibrationOffsetDb: this.calibrationOffsetDb,
      },
    });

    // Connect through zero-gain sink so AudioWorklet keeps pulling audio without feedback
    this.silentGain = this.ctx.createGain();
    this.silentGain.gain.value = 0;
    this.source.connect(this.worklet);
    this.worklet.connect(this.silentGain);
    this.silentGain.connect(this.ctx.destination);

    this.worklet.port.onmessage = (event) => this.handleWorkletMessage(event.data);

    this.running = true;
    this.smoothedRingDb = null;
    this.smoothedCentroidHz = null;
    this.smoothedLtas = null;
    this.emitStatus();
    return this.micCheck;
  }

  async stop() {
    if (this.isRecording) {
      this.stopRecording();
    }
    this.running = false;
    try { this.source?.disconnect(); } catch {}
    try { this.worklet?.disconnect(); } catch {}
    try { this.silentGain?.disconnect(); } catch {}
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
    }
    if (this.ctx) {
      try { await this.ctx.close(); } catch {}
    }
    this.source = null;
    this.worklet = null;
    this.silentGain = null;
    this.stream = null;
    this.ctx = null;
    this.emitStatus();
  }

  handleWorkletMessage(msg) {
    if (!msg) return;
    if (msg.type === 'pcm') {
      const chunk = msg.samples;
      this.appendPreRoll(chunk);
      if (this.isRecording) {
        this.recordChunks.push(chunk);
        this.recordSamples += chunk.length;
        if (this.recordMaxSamples > 0 && this.recordSamples >= this.recordMaxSamples) {
          const cb = this.recordStopCallback;
          const result = this.stopRecording();
          if (cb) cb(result);
        }
      }
      return;
    }

    if (msg.type === 'analysis') {
      const noteInfo = hzToNoteInfo(msg.hz);
      const dtMs = (2048 / this.sampleRate) * 1000;
      const alpha = 1 - Math.exp(-dtMs / Math.max(80, this.smoothingMs));

      if (msg.ringRatioDb !== null && msg.rms > 0.005) {
        this.smoothedRingDb = this.smoothedRingDb === null
          ? msg.ringRatioDb
          : this.smoothedRingDb + alpha * (msg.ringRatioDb - this.smoothedRingDb);
      }
      if (msg.centroidHz !== null && msg.rms > 0.005) {
        this.smoothedCentroidHz = this.smoothedCentroidHz === null
          ? msg.centroidHz
          : this.smoothedCentroidHz + alpha * (msg.centroidHz - this.smoothedCentroidHz);
      }
      if (msg.ltasBandsDb && msg.rms > 0.005) {
        if (!this.smoothedLtas) {
          this.smoothedLtas = [...msg.ltasBandsDb];
        } else {
          for (let i = 0; i < THIRD_OCTAVE_CENTERS.length; i++) {
            this.smoothedLtas[i] += alpha * (msg.ltasBandsDb[i] - this.smoothedLtas[i]);
          }
        }
      }

      this.lastFrame = {
        time: msg.time,
        hz: msg.hz,
        rawHz: msg.rawHz,
        midi: noteInfo.midi,
        nearestMidi: noteInfo.nearestMidi,
        note: noteInfo.note,
        cents: noteInfo.cents,
        confidence: msg.confidence,
        rms: msg.rms,
        rmsDb: msg.rmsDb ?? this.lastFrame.rmsDb,
        ringRatioDb: this.smoothedRingDb,
        rawRingRatioDb: msg.ringRatioDb,
        centroidHz: this.smoothedCentroidHz,
        ltasBandsDb: this.smoothedLtas ? [...this.smoothedLtas] : null,
      };

      for (const fn of this.listeners) fn(this.lastFrame);
    }
  }

  appendPreRoll(chunk) {
    const buf = this.preRollBuf;
    const len = buf.length;
    for (let i = 0; i < chunk.length; i++) {
      buf[this.preRollWrite] = chunk[i];
      this.preRollWrite = (this.preRollWrite + 1) % len;
      if (this.preRollFilled < len) this.preRollFilled++;
    }
  }

  // Extract last N seconds from pre-roll buffer (e.g. 3 s for "Gold speichern" or 1 s pre-roll).
  getPreRollSamples(seconds = 3.0) {
    const wanted = Math.min(this.preRollFilled, Math.round(seconds * this.sampleRate));
    if (wanted <= 0) return new Float32Array(0);
    const out = new Float32Array(wanted);
    const len = this.preRollBuf.length;
    const start = (this.preRollWrite - wanted + len) % len;
    const first = Math.min(wanted, len - start);
    out.set(this.preRollBuf.subarray(start, start + first), 0);
    if (first < wanted) {
      out.set(this.preRollBuf.subarray(0, wanted - first), first);
    }
    return out;
  }

  // Capture last 3 seconds retroactively as archive WAV (device rate) + 16 kHz AI WAV + metrics.
  captureRetroactiveClip(seconds = 3.0) {
    const pcm = this.getPreRollSamples(seconds);
    return this.packageRecording(pcm);
  }

  startRecording({ maxSeconds = 20, preRollSeconds = 1.0, onAutoStop = null } = {}) {
    if (!this.running) {
      throw new Error('Mikrofon ist nicht aktiv.');
    }
    const pre = preRollSeconds > 0 ? this.getPreRollSamples(preRollSeconds) : new Float32Array(0);
    this.recordChunks = pre.length > 0 ? [pre] : [];
    this.recordSamples = pre.length;
    this.recordMaxSamples = maxSeconds > 0 ? Math.round((maxSeconds + preRollSeconds) * this.sampleRate) : 0;
    this.recordStopCallback = onAutoStop;
    this.isRecording = true;
    this.emitStatus();
  }

  stopRecording() {
    if (!this.isRecording) return null;
    this.isRecording = false;
    const total = this.recordSamples;
    const merged = new Float32Array(total);
    let offset = 0;
    for (const c of this.recordChunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    this.recordChunks = [];
    this.recordSamples = 0;
    this.recordMaxSamples = 0;
    this.recordStopCallback = null;
    this.emitStatus();
    return this.packageRecording(merged);
  }

  packageRecording(pcm) {
    const wav48Buf = encodeWAV16(pcm, this.sampleRate);
    const pcm16 = downsamplePCM(pcm, this.sampleRate, 16000);
    const wav16Buf = encodeWAV16(pcm16, 16000);
    const metrics = analyzeAudioClip(
      pcm,
      this.sampleRate,
      this.ringBand,
      undefined,
      this.calibrationOffsetDb
    );
    return {
      sampleRate: this.sampleRate,
      durationSec: pcm.length / this.sampleRate,
      pcm,
      wavBlob: new Blob([wav48Buf], { type: 'audio/wav' }),
      wav16Blob: new Blob([wav16Buf], { type: 'audio/wav' }),
      wav16Buffer: wav16Buf,
      metrics,
    };
  }

  getLatencyInfo() {
    if (!this.ctx) return { baseLatencyMs: null, outputLatencyMs: null };
    return {
      baseLatencyMs: typeof this.ctx.baseLatency === 'number' ? Math.round(this.ctx.baseLatency * 1000 * 10) / 10 : null,
      outputLatencyMs: typeof this.ctx.outputLatency === 'number' ? Math.round(this.ctx.outputLatency * 1000 * 10) / 10 : null,
    };
  }
}

export const audioEngine = new AudioEngine();
