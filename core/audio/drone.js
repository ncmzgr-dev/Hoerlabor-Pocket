// Soft drone generator (sine + quiet 2nd harmonic, low-passed below 2 kHz
// so it never contaminates the 2.8-3.4 kHz ring band) + pattern player + haptic/click fallback.

import { midiToHz, noteNameToMidi } from '../constants.js';

class DronePlayer {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.lowpass = null;
    this.osc1 = null;
    this.osc2 = null;
    this.osc2Gain = null;
    this.volume = 0.25;
    this.currentMidi = null;
    this.isPlaying = false;
    this.patternTimer = null;
    this.listeners = new Set();
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.lowpass = this.ctx.createBiquadFilter();
      this.lowpass.type = 'lowpass';
      this.lowpass.frequency.value = 1800; // strictly below 2 kHz ring band
      this.lowpass.Q.value = 0.7;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0;

      this.lowpass.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    const state = { isPlaying: this.isPlaying, midi: this.currentMidi, volume: this.volume };
    for (const fn of this.listeners) fn(state);
  }

  setVolume(vol) {
    this.volume = Math.max(0, Math.min(1, Number(vol) || 0));
    if (this.ctx && this.masterGain && this.isPlaying) {
      this.masterGain.gain.setTargetAtTime(this.volume * 0.45, this.ctx.currentTime, 0.03);
    }
    this.emit();
  }

  start(noteOrMidi) {
    this.stopPattern();
    const midi = typeof noteOrMidi === 'number' ? noteOrMidi : noteNameToMidi(noteOrMidi);
    const hz = midiToHz(midi);
    const ctx = this.ensureContext();
    const now = ctx.currentTime;

    if (this.isPlaying && this.osc1 && this.osc2) {
      this.osc1.frequency.setTargetAtTime(hz, now, 0.03);
      this.osc2.frequency.setTargetAtTime(hz * 2, now, 0.03);
      this.currentMidi = midi;
      this.emit();
      return;
    }

    this.osc1 = ctx.createOscillator();
    this.osc1.type = 'sine';
    this.osc1.frequency.setValueAtTime(hz, now);

    this.osc2 = ctx.createOscillator();
    this.osc2.type = 'sine';
    this.osc2.frequency.setValueAtTime(hz * 2, now);

    this.osc2Gain = ctx.createGain();
    this.osc2Gain.gain.value = 0.12; // quiet 2nd harmonic (~-18 dB)

    this.osc1.connect(this.lowpass);
    this.osc2.connect(this.osc2Gain);
    this.osc2Gain.connect(this.lowpass);

    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(0.0001, now);
    this.masterGain.gain.linearRampToValueAtTime(this.volume * 0.45, now + 0.06);

    this.osc1.start(now);
    this.osc2.start(now);
    this.currentMidi = midi;
    this.isPlaying = true;
    this.emit();
  }

  stop() {
    this.stopPattern();
    if (!this.isPlaying || !this.ctx) {
      this.isPlaying = false;
      this.currentMidi = null;
      this.emit();
      return;
    }
    const now = this.ctx.currentTime;
    const o1 = this.osc1;
    const o2 = this.osc2;
    this.osc1 = null;
    this.osc2 = null;
    this.isPlaying = false;
    this.currentMidi = null;

    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setValueAtTime(this.masterGain.gain.value, now);
    this.masterGain.gain.linearRampToValueAtTime(0.0001, now + 0.06);
    setTimeout(() => {
      try { o1?.stop(); o1?.disconnect(); } catch {}
      try { o2?.stop(); o2?.disconnect(); } catch {}
    }, 90);
    this.emit();
  }

  toggle(noteOrMidi) {
    const midi = typeof noteOrMidi === 'number' ? noteOrMidi : noteNameToMidi(noteOrMidi);
    if (this.isPlaying && this.currentMidi === midi) {
      this.stop();
    } else {
      this.start(midi);
    }
  }

  stopPattern() {
    if (this.patternTimer) {
      clearTimeout(this.patternTimer);
      this.patternTimer = null;
    }
  }

  // Plays a guided sequence of segments: [{ fromMidi, toMidi, durSec, glide }]
  playPattern(segments, onStep, onDone) {
    this.stop();
    if (!segments || segments.length === 0) return;
    const ctx = this.ensureContext();
    let idx = 0;

    const runNext = () => {
      if (idx >= segments.length) {
        this.stop();
        if (onDone) onDone();
        return;
      }
      const seg = segments[idx];
      const fromHz = midiToHz(seg.fromMidi);
      const toHz = midiToHz(seg.toMidi ?? seg.fromMidi);
      const dur = Math.max(0.15, seg.durSec || 0.6);

      if (!this.isPlaying) {
        this.start(seg.fromMidi);
      }
      const now = ctx.currentTime;
      if (this.osc1 && this.osc2) {
        this.osc1.frequency.cancelScheduledValues(now);
        this.osc2.frequency.cancelScheduledValues(now);
        this.osc1.frequency.setValueAtTime(fromHz, now);
        this.osc2.frequency.setValueAtTime(fromHz * 2, now);
        if (seg.glide && fromHz !== toHz) {
          this.osc1.frequency.exponentialRampToValueAtTime(toHz, now + dur);
          this.osc2.frequency.exponentialRampToValueAtTime(toHz * 2, now + dur);
        }
      }
      this.currentMidi = seg.toMidi ?? seg.fromMidi;
      if (onStep) onStep(idx, seg);
      idx++;
      this.patternTimer = setTimeout(runNext, dur * 1000);
    };

    runNext();
  }

  // Short gentle click sound (fallback when navigator.vibrate is missing/disabled)
  playClick(freq = 760, durSec = 0.035) {
    try {
      const ctx = this.ensureContext();
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.16, now + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, now + durSec);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + durSec + 0.01);
    } catch {
      // Ignore autoplay errors before user gesture
    }
  }
}

export const drone = new DronePlayer();

// Haptic feedback with graceful acoustic click fallback when vibrate is unavailable.
export function cueFeedback(pattern = 40, fallbackFreq = 780) {
  const canVibrate = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  let vibrated = false;
  if (canVibrate) {
    try {
      vibrated = navigator.vibrate(pattern) === true;
    } catch {
      vibrated = false;
    }
  }
  if (!vibrated) {
    drone.playClick(fallbackFreq, 0.04);
  }
}
