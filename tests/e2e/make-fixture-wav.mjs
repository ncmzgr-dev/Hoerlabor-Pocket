// Generates deterministic WAV audio fixtures for Playwright fake-audio-capture E2E tests.

import fs from 'node:fs';
import path from 'node:path';
import { encodeWAV16 } from '../../core/audio/dsp.js';

export function generateA4RingWav(durationSec = 6, sampleRate = 48000) {
  const len = Math.round(durationSec * sampleRate);
  const pcm = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    // Harmonic A4 (440 Hz) + singer's formant resonance peak at 3100 Hz
    let v = 0;
    for (let h = 1; h <= 5; h++) {
      v += (0.28 / h) * Math.sin(2 * Math.PI * 440 * h * t);
    }
    v += 0.14 * Math.sin(2 * Math.PI * 3100 * t);
    pcm[i] = Math.max(-0.95, Math.min(0.95, v));
  }
  return Buffer.from(encodeWAV16(pcm, sampleRate));
}

export function ensureFixtures(outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const a4Path = path.join(outDir, 'fake-a4-ring.wav');
  fs.writeFileSync(a4Path, generateA4RingWav(6, 48000));
  return { a4Path };
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}`) {
  const dir = path.resolve(process.cwd(), 'tests/e2e/.tmp');
  const out = ensureFixtures(dir);
  console.log('Generated fixtures:', out);
}
