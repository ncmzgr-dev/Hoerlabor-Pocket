// M-K: Problemstellen-Looper (group: "training" / Song-Training)
// Imports hoerlabor-loops v1 ZIP/JSON packages, plays A-B loops at 70-100% tempo via WSOLA
// without pitch shift, syncs mix + vocal guide, highlights karaoke syllables + piano-roll + live pitch,
// records latency-compensated attempts with scoring, saves sustained syllables as Gold-Takes in vokalmap,
// and requests optional Gemini 4 coaching tips (looper_tip, MEDIUM).

import { midiToNoteName, noteNameToMidi } from '../../core/constants.js';
import { appState } from '../../core/state.js';
import { audioEngine } from '../../core/audio/engine.js';
import { stretchAudioBuffer } from '../../core/audio/stretch.js';
import {
  analyzeAudioClip,
  decodeWAV16,
  downsamplePCM,
  encodeWAV16,
} from '../../core/audio/dsp.js';
import {
  cryptoId,
  deleteBlob,
  deleteRecord,
  getBlob,
  kvGet,
  kvSet,
  listRecords,
  putBlob,
  putRecord,
} from '../../core/storage.js';
import { importPackageFile } from '../../core/export.js';
import { aiClient, blobToAudioPart } from '../../core/ai.js';
import { esc, formatDateShort, playAudioBlob, showToast } from '../../core/ui.js';
import {
  isLoopMastered,
  scoreLoopAttempt,
  sliceSyllablePcm,
} from './scoring.js';

const TEMPO_STEPS = [70, 75, 80, 85, 90, 95, 100];

function guessAudioMime(pathStr) {
  const low = String(pathStr || '').toLowerCase();
  if (low.endsWith('.wav')) return 'audio/wav';
  if (low.endsWith('.mp3')) return 'audio/mpeg';
  return 'audio/ogg';
}

function targetPersonsForManifest(manifestPerson, fallbackPersonId) {
  const p = String(manifestPerson || '').trim().toLowerCase();
  if (p === 'beide' || p === 'both') return ['nico', 'thomas'];
  if (p === 'nico' || p === 'thomas') return [p];
  return [fallbackPersonId || 'nico'];
}

// Import `hoerlabor-loops` v1 manifest (+ optional ZIP entries) into IndexedDB.
async function storeLoopManifest(manifest, entries, fallbackPersonId, packageName = 'Loop-Paket') {
  const loops = Array.isArray(manifest?.loops) ? manifest.loops : [];
  if (loops.length === 0) {
    return { ok: false, kind: 'loop_package', message: 'Loop-Paket enthält keine Loops.' };
  }
  const persons = targetPersonsForManifest(manifest.person, fallbackPersonId);
  let storedCount = 0;

  for (const person of persons) {
    for (const lp of loops) {
      const loopKey = lp.id || `lp_${cryptoId()}`;
      const recordId = `loop_${person}_${loopKey}`;
      const fileIds = [];
      let mixBlobId = null;
      let vocalsBlobId = null;

      if (entries && lp.files?.mix && entries[lp.files.mix]) {
        mixBlobId = `loop_mix_${person}_${loopKey}`;
        const blob = new Blob([entries[lp.files.mix]], { type: guessAudioMime(lp.files.mix) });
        await putBlob({ id: mixBlobId, person, blob });
        fileIds.push(mixBlobId);
      }
      if (entries && lp.files?.vocals && entries[lp.files.vocals]) {
        vocalsBlobId = `loop_voc_${person}_${loopKey}`;
        const blob = new Blob([entries[lp.files.vocals]], { type: guessAudioMime(lp.files.vocals) });
        await putBlob({ id: vocalsBlobId, person, blob });
        fileIds.push(vocalsBlobId);
      }

      const durationS = lp.end_s != null && lp.start_s != null
        ? Math.max(0.5, Number(lp.end_s) - Number(lp.start_s))
        : Math.max(
          1.0,
          ...((lp.syllables || []).map((s) => (Number(s.start_s) || 0) + (Number(s.dur_s) || 0.2))),
        ) + 0.5;

      await putRecord({
        id: recordId,
        person,
        type: 'loop',
        module: 'M-K',
        timestamp: manifest.created || new Date().toISOString(),
        files: fileIds,
        values: {
          loopId: loopKey,
          artist: String(lp.artist || ''),
          title: String(lp.title || 'Unbekannter Song'),
          line_index: Number(lp.line_index ?? 0),
          line_text: String(lp.line_text || ''),
          start_s: Number(lp.start_s ?? 0),
          end_s: Number(lp.end_s ?? durationS),
          duration_s: Math.round(durationS * 1000) / 1000,
          preroll_s: Number(lp.preroll_s ?? 0),
          bpm: Number(lp.bpm ?? 120),
          oktave_pruefen: Boolean(lp.oktave_pruefen),
          syllables: Array.isArray(lp.syllables) ? lp.syllables : [],
          flow_tip: lp.flow_tip || { atemzeichen: '', silben_gruppen: '', tipp: '' },
          mixBlobId,
          vocalsBlobId,
          packageName,
        },
      });
      storedCount++;
    }
  }

  appState.emit('data:change', { kind: 'loops' });
  const personLabel = persons.length > 1 ? 'Nico & Thomas' : (appState.persons[persons[0]]?.name || persons[0]);
  return {
    ok: true,
    kind: 'loop_package',
    message: `${loops.length} Loop(s) für ${personLabel} importiert.`,
    count: storedCount,
  };
}

// One-time migration of legacy kv stub `custom:loop_packages` into `type: 'loop'` records.
async function migrateLegacyLoopPackages() {
  const legacy = await kvGet('custom:loop_packages', null);
  if (!Array.isArray(legacy) || legacy.length === 0) return 0;
  let migrated = 0;
  for (const pkg of legacy) {
    if (pkg && Array.isArray(pkg.loops) && pkg.loops.length > 0) {
      const res = await storeLoopManifest(pkg, null, appState.activePersonId, pkg.name || 'Migriertes Paket');
      if (res.ok) migrated += pkg.loops.length;
    }
  }
  await kvSet('custom:loop_packages', []);
  return migrated;
}

// Keep best attempt's WAV + cap non-best attempts to last 5 per loop.
async function pruneLoopAttempts(personId, loopRecordId) {
  const all = (await listRecords({ person: personId, type: 'loop_attempt' }))
    .filter((a) => a.values?.loopRecordId === loopRecordId);
  if (all.length === 0) return;

  // Determine best attempt by highest hitPct, tie-broken by highest tempoPct
  let best = all[0];
  for (const a of all) {
    const aHit = Number(a.values?.hitPct || 0);
    const bHit = Number(best.values?.hitPct || 0);
    if (aHit > bHit || (aHit === bHit && Number(a.values?.tempoPct || 0) > Number(best.values?.tempoPct || 0))) {
      best = a;
    }
  }

  // Mark isBest flag
  for (const a of all) {
    const shouldBest = a.id === best.id;
    if (Boolean(a.values?.isBest) !== shouldBest) {
      a.values.isBest = shouldBest;
      await putRecord(a);
    }
  }

  const others = all.filter((a) => a.id !== best.id); // already newest-first from listRecords
  const toDelete = others.slice(5);
  for (const old of toDelete) {
    for (const bid of old.files || []) {
      await deleteBlob(bid);
    }
    await deleteRecord(old.id);
  }
}

export const looperModule = {
  id: 'looper',
  code: 'M-K',
  title: 'Problemstellen-Looper',
  shortTitle: 'Looper',
  icon: '🔁',
  group: 'training',
  exportTypes: ['loop', 'loop_attempt'],
  importers: [
    {
      id: 'hoerlabor-loops-zip',
      detect(ctx) {
        if (ctx.kind !== 'zip' || !ctx.entries?.['loops.json']) return false;
        try {
          const m = JSON.parse(ctx.strFromU8(ctx.entries['loops.json']));
          return m?.format === 'hoerlabor-loops' || Array.isArray(m?.loops);
        } catch {
          return false;
        }
      },
      async import(ctx) {
        const manifest = JSON.parse(ctx.strFromU8(ctx.entries['loops.json']));
        return storeLoopManifest(manifest, ctx.entries, ctx.personId, ctx.fileName);
      },
    },
    {
      id: 'hoerlabor-loops-json',
      detect(ctx) {
        return ctx.kind === 'json' && ctx.data && (ctx.data.format === 'hoerlabor-loops' || Array.isArray(ctx.data.loops));
      },
      async import(ctx) {
        return storeLoopManifest(ctx.data, null, ctx.personId, ctx.fileName);
      },
    },
  ],

  async mount(container) {
    await migrateLegacyLoopPackages();

    let unmounted = false;
    let activeLoopId = null; // record.id when in player view, null for library view
    let tempoPct = 100;
    let mixBalance = 0.5; // 0 = mix only, 1 = guide only
    let guideMuted = false;
    let muteGuideOnRec = true;
    let countInEnabled = true;
    let octaveAgnostic = false;
    let regionA = 0;
    let regionB = 0;

    let isPlaying = false;
    let isRecordingPass = false;
    let loopCount = 0;
    let stretchBusy = false;
    let aiBusy = false;

    // Last attempt state for current loop
    let lastAttemptRec = null;
    let lastAttemptPcm = null;
    let lastAttemptSampleRate = 48000;
    let selectedGoldSylIdx = 0;
    let selectedGoldVowelId = appState.vowels[0]?.id || 'a';

    // Playback audio graph & WSOLA cache
    let playCtx = null;
    let decodedMix = null;
    let decodedVoc = null;
    let decodedLoopId = null;
    const stretchCache = new Map(); // `${loopRecordId}:${tempoPct}` -> { mix, voc }

    let mixSrcNode = null;
    let vocSrcNode = null;
    let mixGainNode = null;
    let vocGainNode = null;
    let rafId = null;
    let passTimer = null;
    let recStartTimer = null;
    let passStartCtxTime = 0;
    let passDurationSec = 0;
    let passOriginalStart = 0;
    let passTempoRatio = 1.0;
    let livePitchMidi = null;
    let currentSyllableIdx = -1;

    function ensurePlayContext() {
      if (!playCtx || playCtx.state === 'closed') {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        playCtx = new AudioCtx();
      }
      if (playCtx.state === 'suspended') {
        playCtx.resume().catch(() => {});
      }
      return playCtx;
    }

    function applyMixGains(forRecording = false) {
      if (!mixGainNode) return;
      const effectiveMute = guideMuted || (forRecording && muteGuideOnRec) || !decodedVoc;
      if (effectiveMute) {
        mixGainNode.gain.value = 1.0;
        if (vocGainNode) vocGainNode.gain.value = 0.0;
      } else {
        // Equal-power-like blend around 0.5 so both are audible at middle position
        mixGainNode.gain.value = Math.min(1.0, (1 - mixBalance) * 1.4 + 0.15);
        if (vocGainNode) vocGainNode.gain.value = Math.min(1.0, mixBalance * 1.4 + 0.15);
      }
    }

    function stopPlayback({ abortRecording = true } = {}) {
      isPlaying = false;
      isRecordingPass = false;
      clearTimeout(passTimer);
      passTimer = null;
      clearTimeout(recStartTimer);
      recStartTimer = null;
      if (abortRecording && audioEngine.isRecording) {
        try { audioEngine.stopRecording(); } catch {}
      }
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      try { mixSrcNode?.stop(); mixSrcNode?.disconnect(); } catch {}
      try { vocSrcNode?.stop(); vocSrcNode?.disconnect(); } catch {}
      mixSrcNode = null;
      vocSrcNode = null;
      currentSyllableIdx = -1;
      appState.releaseWakeLock();
    }

    function scheduleClick(ctx, whenSec, accented = false) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(accented ? 1100 : 780, whenSec);
      g.gain.setValueAtTime(0.0001, whenSec);
      g.gain.linearRampToValueAtTime(accented ? 0.24 : 0.15, whenSec + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, whenSec + 0.04);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(whenSec);
      osc.stop(whenSec + 0.05);
    }

    async function ensureBuffersForLoop(loopRec) {
      const ctx = ensurePlayContext();
      if (decodedLoopId !== loopRec.id) {
        decodedMix = null;
        decodedVoc = null;
        decodedLoopId = loopRec.id;

        if (loopRec.values?.mixBlobId) {
          const entry = await getBlob(loopRec.values.mixBlobId);
          if (entry?.blob) {
            const buf = await entry.blob.arrayBuffer();
            decodedMix = await ctx.decodeAudioData(buf.slice(0));
          }
        }
        if (loopRec.values?.vocalsBlobId) {
          const entry = await getBlob(loopRec.values.vocalsBlobId);
          if (entry?.blob) {
            const buf = await entry.blob.arrayBuffer();
            decodedVoc = await ctx.decodeAudioData(buf.slice(0));
          }
        }
      }

      const key = `${loopRec.id}:${tempoPct}`;
      if (!stretchCache.has(key)) {
        const tempoRatio = tempoPct / 100;
        stretchBusy = true;
        updateStretchBanner(true);
        // Yield a tick so the UI shows "Rechne Tempo …" before heavy WSOLA loop
        await new Promise((r) => setTimeout(r, 16));
        try {
          const mixBuf = decodedMix ? stretchAudioBuffer(ctx, decodedMix, tempoRatio) : null;
          const vocBuf = decodedVoc ? stretchAudioBuffer(ctx, decodedVoc, tempoRatio) : null;
          stretchCache.set(key, { mix: mixBuf, voc: vocBuf });
        } finally {
          stretchBusy = false;
          updateStretchBanner(false);
        }
      }
      return stretchCache.get(key);
    }

    function updateStretchBanner(busy) {
      const el = container.querySelector('#looper-stretch-note');
      if (el) el.style.display = busy ? '' : 'none';
    }

    function drawPianoRoll(loopRec, playheadOrigS) {
      const canvas = container.querySelector('#looper-piano-canvas');
      if (!canvas) return;
      const ctx2d = canvas.getContext('2d');
      const w = canvas.width;
      const h = canvas.height;
      ctx2d.clearRect(0, 0, w, h);

      ctx2d.fillStyle = '#0b1218';
      ctx2d.fillRect(0, 0, w, h);

      const syls = loopRec.values?.syllables || [];
      const dur = Math.max(0.5, regionB - regionA);
      const pitchedMidis = syls.map((s) => s.midi).filter((m) => m != null);
      const focusLo = noteNameToMidi(appState.person.focusLow || 'G4');
      const focusHi = noteNameToMidi(appState.person.focusHigh || 'C5');

      const minMidi = Math.min(focusLo - 3, ...(pitchedMidis.length ? pitchedMidis : [60])) - 2;
      const maxMidi = Math.max(focusHi + 2, ...(pitchedMidis.length ? pitchedMidis : [72])) + 2;
      const spanMidi = Math.max(8, maxMidi - minMidi);

      const padL = 34;
      const padR = 8;
      const padT = 8;
      const padB = 10;
      const plotW = w - padL - padR;
      const plotH = h - padT - padB;

      const xForT = (tOrig) => padL + ((tOrig - regionA) / dur) * plotW;
      const yForMidi = (m) => padT + (1 - (m - minMidi) / spanMidi) * plotH;

      // Shade person's focus range
      const yHi = yForMidi(focusHi);
      const yLo = yForMidi(focusLo);
      ctx2d.fillStyle = 'rgba(245, 158, 11, 0.13)';
      ctx2d.fillRect(padL, yHi, plotW, Math.max(4, yLo - yHi));
      ctx2d.fillStyle = '#f59e0b';
      ctx2d.font = '10px system-ui, sans-serif';
      ctx2d.fillText(`${appState.person.focusLow}–${appState.person.focusHigh}`, 3, Math.max(12, yHi + 10));

      // Reference horizontal note grid lines every 3 semitones
      ctx2d.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx2d.lineWidth = 1;
      for (let m = Math.ceil(minMidi / 3) * 3; m <= maxMidi; m += 3) {
        const y = yForMidi(m);
        ctx2d.beginPath();
        ctx2d.moveTo(padL, y);
        ctx2d.lineTo(w - padR, y);
        ctx2d.stroke();
      }

      // Draw target note bars
      const noteH = Math.max(6, Math.min(12, plotH / spanMidi));
      syls.forEach((s, idx) => {
        if (s.midi == null) return;
        const x1 = xForT(s.start_s);
        const x2 = xForT(s.start_s + (s.dur_s || 0.15));
        if (x2 < padL || x1 > w - padR) return;
        const y = yForMidi(s.midi) - noteH / 2;
        const active = idx === currentSyllableIdx;
        ctx2d.fillStyle = active ? '#22c55e' : (s.golden ? '#f59e0b' : '#14b8a6');
        ctx2d.fillRect(Math.max(padL, x1), y, Math.max(4, x2 - x1), noteH);
      });

      // Playhead
      if (playheadOrigS != null && playheadOrigS >= regionA && playheadOrigS <= regionB) {
        const px = xForT(playheadOrigS);
        ctx2d.strokeStyle = '#ffffff';
        ctx2d.lineWidth = 2;
        ctx2d.beginPath();
        ctx2d.moveTo(px, padT);
        ctx2d.lineTo(px, h - padB);
        ctx2d.stroke();

        // Live pitch dot on playhead
        if (livePitchMidi != null && Number.isFinite(livePitchMidi)) {
          const py = Math.max(padT, Math.min(h - padB, yForMidi(livePitchMidi)));
          ctx2d.fillStyle = '#38bdf8';
          ctx2d.beginPath();
          ctx2d.arc(px, py, 5.5, 0, Math.PI * 2);
          ctx2d.fill();
          ctx2d.strokeStyle = '#ffffff';
          ctx2d.lineWidth = 1.5;
          ctx2d.stroke();
        }
      } else if (livePitchMidi != null && Number.isFinite(livePitchMidi)) {
        // Show live pitch dot on right edge when mic active while paused
        const py = Math.max(padT, Math.min(h - padB, yForMidi(livePitchMidi)));
        ctx2d.fillStyle = '#38bdf8';
        ctx2d.beginPath();
        ctx2d.arc(padL + 10, py, 5, 0, Math.PI * 2);
        ctx2d.fill();
      }
    }

    function updateKaraokeHighlight(loopRec, playheadOrigS) {
      const syls = loopRec.values?.syllables || [];
      let active = -1;
      if (playheadOrigS != null) {
        for (let i = 0; i < syls.length; i++) {
          const s = syls[i];
          if (playheadOrigS >= s.start_s && playheadOrigS <= s.start_s + (s.dur_s || 0.15) + 0.04) {
            active = i;
            break;
          }
        }
      }
      if (active !== currentSyllableIdx) {
        currentSyllableIdx = active;
        container.querySelectorAll('[data-syl-idx]').forEach((el) => {
          el.classList.toggle('active', Number(el.dataset.sylIdx) === active);
        });
      }
    }

    async function startPass(loopRec, { recordOnce = false } = {}) {
      stopPlayback();
      const ctx = ensurePlayContext();
      const buffers = await ensureBuffersForLoop(loopRec);
      const tempoRatio = tempoPct / 100;
      const origDur = Math.max(0.4, regionB - regionA);
      const stretchedOffset = regionA / tempoRatio;
      const stretchedDur = origDur / tempoRatio;

      // Count-in: 4 clicks at BPM * tempoRatio
      const rawBpm = Number(loopRec.values?.bpm || 120);
      const effBpm = rawBpm > 180 ? rawBpm / 2 : rawBpm;
      const beatSec = 60 / (effBpm * tempoRatio);
      const countInDur = countInEnabled ? beatSec * 4 : 0.04;
      const now = ctx.currentTime + 0.03;
      const startAt = now + countInDur;

      if (countInEnabled) {
        for (let b = 0; b < 4; b++) {
          scheduleClick(ctx, now + b * beatSec, b === 0);
        }
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try { navigator.vibrate(30); } catch {}
        }
      }

      mixGainNode = ctx.createGain();
      vocGainNode = ctx.createGain();
      mixGainNode.connect(ctx.destination);
      vocGainNode.connect(ctx.destination);
      applyMixGains(recordOnce);

      if (buffers.mix) {
        mixSrcNode = ctx.createBufferSource();
        mixSrcNode.buffer = buffers.mix;
        mixSrcNode.connect(mixGainNode);
        const maxDur = Math.max(0.05, buffers.mix.duration - stretchedOffset);
        mixSrcNode.start(startAt, Math.min(stretchedOffset, buffers.mix.duration), Math.min(stretchedDur, maxDur));
      }
      if (buffers.voc) {
        vocSrcNode = ctx.createBufferSource();
        vocSrcNode.buffer = buffers.voc;
        vocSrcNode.connect(vocGainNode);
        const maxDur = Math.max(0.05, buffers.voc.duration - stretchedOffset);
        vocSrcNode.start(startAt, Math.min(stretchedOffset, buffers.voc.duration), Math.min(stretchedDur, maxDur));
      }

      isPlaying = true;
      isRecordingPass = recordOnce;
      loopCount++;
      passStartCtxTime = startAt;
      passDurationSec = stretchedDur;
      passOriginalStart = regionA;
      passTempoRatio = tempoRatio;

      const countEl = container.querySelector('#looper-pass-count');
      if (countEl) countEl.textContent = `Durchgang #${loopCount}`;
      const playBtn = container.querySelector('#btn-looper-play');
      if (playBtn) playBtn.textContent = '⏹ Stopp';
      const recBtn = container.querySelector('#btn-looper-rec');
      if (recBtn) recBtn.textContent = recordOnce ? '⏹ Aufnahme läuft …' : '🎙 Durchgang aufnehmen';

      // Start mic recording right when playback pass starts (accounting for count-in)
      clearTimeout(recStartTimer);
      recStartTimer = null;
      if (recordOnce) {
        const delayMs = Math.max(0, Math.round((startAt - ctx.currentTime) * 1000));
        recStartTimer = setTimeout(() => {
          recStartTimer = null;
          if (!isRecordingPass || unmounted) return;
          try {
            audioEngine.startRecording({
              maxSeconds: stretchedDur + 0.45,
              preRollSeconds: 0,
            });
          } catch {}
        }, delayMs);
      }

      const tick = () => {
        if (!isPlaying || !playCtx) return;
        const elapsed = playCtx.currentTime - passStartCtxTime;
        const origPos = elapsed >= 0 ? passOriginalStart + elapsed * passTempoRatio : null;
        updateKaraokeHighlight(loopRec, origPos);
        drawPianoRoll(loopRec, origPos);
        const countBadge = container.querySelector('#looper-countin-badge');
        if (countBadge) {
          if (elapsed < 0) {
            const beatLeft = Math.min(4, Math.max(1, Math.ceil(-elapsed / beatSec)));
            countBadge.textContent = `Einzähler: ${5 - beatLeft}`;
            countBadge.style.display = '';
          } else {
            countBadge.style.display = 'none';
          }
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);

      const totalMs = Math.round((countInDur + stretchedDur + (recordOnce ? 0.30 : 0.04)) * 1000);
      passTimer = setTimeout(async () => {
        clearTimeout(recStartTimer);
        recStartTimer = null;
        if (!isPlaying || unmounted) return;
        if (recordOnce) {
          const clip = audioEngine.isRecording ? audioEngine.stopRecording() : null;
          stopPlayback({ abortRecording: false });
          if (clip) {
            await finalizeRecordedAttempt(loopRec, clip);
          } else {
            await render();
          }
        } else {
          // Seamless next loop pass
          startPass(loopRec, { recordOnce: false });
        }
      }, totalMs);
    }

    async function finalizeRecordedAttempt(loopRec, clip) {
      const p = appState.person;
      const latencyMs = Number(await kvGet('device:latencyMs', 0)) || 0;
      const score = scoreLoopAttempt({
        pcm: clip.pcm,
        sampleRate: clip.sampleRate,
        syllables: loopRec.values?.syllables || [],
        tempo: tempoPct / 100,
        regionStartS: regionA,
        latencyMs,
        octaveAgnostic,
      });

      const savedBlob = await putBlob({
        person: p.id,
        blob: clip.wavBlob,
        blob16: clip.wav16Blob,
        sampleRate: clip.sampleRate,
        durationSec: clip.durationSec,
      });

      const rec = await putRecord({
        person: p.id,
        type: 'loop_attempt',
        module: 'M-K',
        files: [savedBlob.id],
        values: {
          loopRecordId: loopRec.id,
          loopId: loopRec.values.loopId,
          tempoPct,
          regionA,
          regionB,
          latencyMs,
          ...score,
          isBest: false,
        },
      });

      await pruneLoopAttempts(p.id, loopRec.id);
      if (isLoopMastered([rec])) {
        appState.emit('loop:mastered', { person: p.id, loopId: loopRec.values.loopId, title: loopRec.values.title });
      }
      lastAttemptRec = rec;
      lastAttemptPcm = clip.pcm;
      lastAttemptSampleRate = clip.sampleRate;
      showToast(`Versuch bewertet: ${score.hitPct} % Treffer (${score.meanOffsetMs >= 0 ? '+' : ''}${score.meanOffsetMs} ms)`, score.hitPct >= 75 ? 'ok' : 'info');
      await render();
    }

    async function rescoreLastAttempt(loopRec) {
      if (!lastAttemptRec) return;
      if (!lastAttemptPcm && lastAttemptRec.files?.[0]) {
        const entry = await getBlob(lastAttemptRec.files[0]);
        if (entry?.blob) {
          const dec = decodeWAV16(await entry.blob.arrayBuffer());
          lastAttemptPcm = dec.samples;
          lastAttemptSampleRate = dec.sampleRate;
        }
      }
      if (!lastAttemptPcm) return;
      const score = scoreLoopAttempt({
        pcm: lastAttemptPcm,
        sampleRate: lastAttemptSampleRate,
        syllables: loopRec.values?.syllables || [],
        tempo: (lastAttemptRec.values?.tempoPct || tempoPct) / 100,
        regionStartS: lastAttemptRec.values?.regionA ?? regionA,
        latencyMs: lastAttemptRec.values?.latencyMs ?? 0,
        octaveAgnostic,
      });
      lastAttemptRec.values = { ...lastAttemptRec.values, ...score };
      await putRecord(lastAttemptRec);
      await render();
    }

    const renderLibrary = async () => {
      const p = appState.person;
      const loops = await listRecords({ person: p.id, type: 'loop' });
      const attempts = await listRecords({ person: p.id, type: 'loop_attempt' });

      const attemptsByLoop = new Map();
      for (const a of attempts) {
        const k = a.values?.loopRecordId;
        if (!attemptsByLoop.has(k)) attemptsByLoop.set(k, []);
        attemptsByLoop.get(k).push(a);
      }

      // Group loops by song (artist + title)
      const songs = new Map();
      for (const lp of loops) {
        const key = `${lp.values?.artist || ''}|||${lp.values?.title || 'Unbekannt'}`;
        if (!songs.has(key)) songs.set(key, { artist: lp.values?.artist || '', title: lp.values?.title || 'Unbekannt', items: [] });
        songs.get(key).items.push(lp);
      }

      for (const grp of songs.values()) {
        grp.items.sort((a, b) => (a.values?.line_index ?? 0) - (b.values?.line_index ?? 0));
      }

      container.innerHTML = `
        <div class="row-between" style="margin-bottom:10px;">
          <h2 class="section-title" style="margin:0;">Problemstellen-Looper (${esc(p.name)})</h2>
          <label class="btn btn-sm btn-gold" style="cursor:pointer;">
            📦 Paket importieren
            <input type="file" id="looper-import-file" accept=".zip,.json,application/zip,application/json" style="display:none;">
          </label>
        </div>

        ${loops.length === 0 ? `
          <div class="card stack">
            <h3>Noch keine Loops geladen</h3>
            <p class="small muted" style="margin:0;">Erzeuge am Mini-PC mit <code>looper_packen.cmd</code> ein Loop-Paket (ZIP) und importiere es hier oder in den Einstellungen.</p>
          </div>
        ` : Array.from(songs.values()).map((grp) => `
          <div class="card stack" style="gap:8px;">
            <div class="row-between">
              <div>
                <strong>${esc(grp.artist ? `${grp.artist} – ${grp.title}` : grp.title)}</strong>
              </div>
              <span class="badge">${grp.items.length} Zeile(n)</span>
            </div>
            ${grp.items.map((lp) => {
              const lAtts = attemptsByLoop.get(lp.id) || [];
              const bestHit = lAtts.length ? Math.max(...lAtts.map((a) => Number(a.values?.hitPct || 0))) : null;
              const maxTempo = lAtts.length ? Math.max(...lAtts.map((a) => Number(a.values?.tempoPct || 0))) : null;
              const mastered = isLoopMastered(lAtts);
              return `
                <div class="list-item stack" style="gap:6px;">
                  <div class="row-between">
                    <button class="btn btn-ghost btn-sm" data-open-loop="${esc(lp.id)}" type="button" style="flex:1;justify-content:flex-start;text-align:left;height:auto;padding:8px 10px;">
                      <span>#${lp.values.line_index} · ${esc(lp.values.line_text || '(Zeile)')}</span>
                    </button>
                    <button class="btn btn-sm btn-ghost" data-del-loop="${esc(lp.id)}" type="button" title="Loop löschen">✕</button>
                  </div>
                  <div class="row-gap tiny">
                    <span class="badge">${Math.round(lp.values.bpm || 120)} BPM</span>
                    ${lp.values.vocalsBlobId ? '<span class="badge badge-accent">Guide ✓</span>' : '<span class="badge">Nur Mix</span>'}
                    ${lp.values.oktave_pruefen ? '<span class="badge badge-warn">Oktave prüfen</span>' : ''}
                    ${lAtts.length > 0 ? `<span class="badge">${lAtts.length} Versuche · Bestwert ${bestHit} % · max ${maxTempo} %</span>` : '<span class="muted">Noch nicht geübt</span>'}
                    ${mastered ? '<span class="badge badge-ok">sitzt ✓</span>' : ''}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `).join('')}
      `;

      container.querySelector('#looper-import-file')?.addEventListener('change', async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        const res = await importPackageFile(f, appState.activePersonId);
        showToast(res.message, res.ok ? 'ok' : 'warn', 4000);
        e.target.value = '';
        render();
      });

      container.querySelectorAll('[data-open-loop]').forEach((b) => {
        b.addEventListener('click', async () => {
          activeLoopId = b.dataset.openLoop;
          tempoPct = 100;
          loopCount = 0;
          lastAttemptRec = null;
          lastAttemptPcm = null;
          const lp = loops.find((x) => x.id === activeLoopId);
          regionA = 0;
          regionB = lp?.values?.duration_s || 4;
          const firstPitched = (lp?.values?.syllables || []).findIndex((s) => s.midi != null);
          selectedGoldSylIdx = firstPitched >= 0 ? firstPitched : 0;
          const lAtts = attemptsByLoop.get(activeLoopId) || [];
          if (lAtts.length > 0) {
            lastAttemptRec = lAtts[0];
            octaveAgnostic = Boolean(lAtts[0].values?.octaveAgnostic);
          } else {
            octaveAgnostic = false;
          }
          await render();
        });
      });

      container.querySelectorAll('[data-del-loop]').forEach((b) => {
        b.addEventListener('click', async () => {
          const targetId = b.dataset.delLoop;
          const lp = loops.find((x) => x.id === targetId);
          if (lp) {
            for (const bid of lp.files || []) await deleteBlob(bid);
            const lAtts = attemptsByLoop.get(targetId) || [];
            for (const a of lAtts) {
              for (const bid of a.files || []) await deleteBlob(bid);
              await deleteRecord(a.id);
            }
            await deleteRecord(targetId);
            showToast('Loop gelöscht.', 'info');
            render();
          }
        });
      });
    };

    const renderPlayer = async () => {
      const p = appState.person;
      const loops = await listRecords({ person: p.id, type: 'loop' });
      const loopRec = loops.find((x) => x.id === activeLoopId);
      if (!loopRec) {
        activeLoopId = null;
        return renderLibrary();
      }

      const v = loopRec.values;
      const maxDur = Math.max(0.5, Number(v.duration_s || 4));
      if (regionB <= regionA || regionB > maxDur + 0.05) {
        regionA = 0;
        regionB = maxDur;
      }
      const hasGuide = Boolean(v.vocalsBlobId);
      const latencyMs = Number(await kvGet('device:latencyMs', 0)) || 0;
      const attempts = (await listRecords({ person: p.id, type: 'loop_attempt' }))
        .filter((a) => a.values?.loopRecordId === loopRec.id);
      const mastered = isLoopMastered(attempts);
      const flowTip = v.flow_tip || {};
      const hasFlowTip = Boolean(flowTip.atemzeichen || flowTip.silben_gruppen || flowTip.tipp);
      const syls = v.syllables || [];
      const pitchedSyls = syls.map((s, i) => ({ ...s, idx: i })).filter((s) => s.midi != null);
      if (pitchedSyls.length > 0 && !pitchedSyls.some((s) => s.idx === selectedGoldSylIdx)) {
        selectedGoldSylIdx = pitchedSyls[0].idx;
      }
      const statusLabelDe = {
        hit: 'getroffen',
        close: 'knapp',
        miss: 'daneben',
        unvoiced: 'nicht erkannt',
        unpitched: 'ohne Tonhöhe',
        skipped: 'außerhalb A–B',
      };
      const karaokeHtml = syls
        .map((s, idx) => `${s.word_start && idx > 0 ? ' ' : ''}<span class="karaoke-syl ${s.golden ? 'golden' : ''} ${idx === currentSyllableIdx ? 'active' : ''}" data-syl-idx="${idx}">${esc(s.text)}</span>`)
        .join('');

      container.innerHTML = `
        <div class="row-between" style="margin-bottom:8px;">
          <button class="btn btn-sm btn-ghost" id="btn-looper-back" type="button">← Alle Loops</button>
          <div class="row-gap">
            ${mastered ? '<span class="badge badge-ok">sitzt ✓</span>' : ''}
            <span class="badge" id="looper-pass-count">Durchgang #${loopCount}</span>
          </div>
        </div>

        <div class="card stack" style="gap:8px;">
          <div class="row-between">
            <div>
              <strong>${esc(v.artist ? `${v.artist} – ${v.title}` : v.title)}</strong>
              <div class="muted tiny">Zeile #${v.line_index} · ${Math.round(v.bpm || 120)} BPM · Pre-Roll ${(v.preroll_s || 0).toFixed(1)} s</div>
            </div>
            <span class="badge badge-warn" id="looper-countin-badge" style="display:none;">Einzähler</span>
          </div>
          ${v.oktave_pruefen ? '<div class="badge badge-warn">Hinweis: Oktavlage der TXT-Noten prüfen (ggf. „Oktave egal“ nutzen)</div>' : ''}

          <div class="karaoke-strip" id="looper-karaoke">${karaokeHtml}</div>

          <canvas id="looper-piano-canvas" class="chart-canvas" width="350" height="130"></canvas>
          <div id="looper-stretch-note" class="tiny muted" style="display:none;">Rechne Tempo (WSOLA) …</div>

          <div class="tempo-grid" id="looper-tempo-strip">
            ${TEMPO_STEPS.map((t) => `
              <button class="btn btn-sm ${tempoPct === t ? 'btn-primary' : 'btn-ghost'}" data-tempo="${t}" type="button" style="padding:0 2px;font-size:0.78rem;">${t}%</button>
            `).join('')}
          </div>

          <div class="grid-2">
            <button class="btn btn-primary" id="btn-looper-play" type="button">${isPlaying ? '⏹ Stopp' : '▶ Loop starten'}</button>
            <button class="btn btn-gold" id="btn-looper-rec" type="button">${isRecordingPass ? '⏹ Aufnahme läuft …' : '🎙 Durchgang aufnehmen'}</button>
          </div>
          <div class="muted tiny">🎧 Kopfhörer empfohlen – Lautsprecher-Wiedergabe blutet ins Mikro. Latenz-Ausgleich: <strong>${latencyMs} ms</strong>.</div>
        </div>

        ${lastAttemptRec ? `
          <div class="card stack" style="gap:8px;">
            <div class="row-between">
              <h3>Letzter Versuch (${lastAttemptRec.values.tempoPct} %)</h3>
              <label class="row-gap tiny">
                <input type="checkbox" id="chk-octave-any" ${octaveAgnostic ? 'checked' : ''} style="width:18px;height:18px;">
                <span>Oktave egal</span>
              </label>
            </div>
            <div class="grid-2" style="text-align:center;">
              <div class="card" style="margin:0;padding:10px;">
                <div class="muted tiny">Tonhöhe (±50 ct)</div>
                <div class="big-readout" style="font-size:2.1rem;color:${lastAttemptRec.values.hitPct >= 80 ? 'var(--ok)' : (lastAttemptRec.values.hitPct >= 55 ? 'var(--warn)' : 'var(--err)')};">${lastAttemptRec.values.hitPct} %</div>
                <div class="tiny muted">${lastAttemptRec.values.hitCount} / ${lastAttemptRec.values.pitchedCount} Silben</div>
              </div>
              <div class="card" style="margin:0;padding:10px;">
                <div class="muted tiny">Timing Ø</div>
                <div class="big-readout" style="font-size:2.1rem;">${lastAttemptRec.values.meanOffsetMs >= 0 ? '+' : ''}${lastAttemptRec.values.meanOffsetMs} ms</div>
                <div class="tiny muted">${lastAttemptRec.values.meanOffsetMs < -25 ? 'eher früh' : (lastAttemptRec.values.meanOffsetMs > 25 ? 'eher spät' : 'im Timing')}</div>
              </div>
            </div>

            <div class="syl-score-strip">
              ${(lastAttemptRec.values.syllableResults || []).map((sr) => `
                <span class="syl-chip status-${esc(sr.status)}" title="${sr.centsError != null ? `${sr.centsError > 0 ? '+' : ''}${sr.centsError} ct` : (statusLabelDe[sr.status] || sr.status)}">
                  ${esc(sr.text || '·')}
                </span>
              `).join('')}
            </div>

            <div class="grid-2">
              <button class="btn btn-ghost btn-sm" id="btn-play-attempt" type="button">▶ Anhören</button>
              <button class="btn btn-gold btn-sm" id="btn-attempt-ai" type="button" ${aiBusy ? 'disabled' : ''}>
                ${aiBusy ? 'KI analysiert …' : '✨ KI-Tipp'}
              </button>
            </div>

            ${lastAttemptRec.ai_feedback ? `
              <div class="ai-box stack" style="gap:4px;">
                <strong>KI-Coaching zum Versuch</strong>
                ${Array.isArray(lastAttemptRec.ai_feedback.gehört) ? `
                  <div>
                    <div class="tiny muted">Gehört:</div>
                    ${lastAttemptRec.ai_feedback.gehört.map((h) => `<p>• <strong>${esc(h.zeit)}</strong> ${esc(h.text)}</p>`).join('')}
                  </div>
                ` : ''}
                <p><strong>Deutung:</strong> ${esc(lastAttemptRec.ai_feedback.deutung)}</p>
                <p><strong>Cue:</strong> ${esc(lastAttemptRec.ai_feedback.cue)}</p>
                <p><strong>Übung:</strong> ${esc(lastAttemptRec.ai_feedback.uebung)}</p>
              </div>
            ` : ''}

            ${pitchedSyls.length > 0 ? `
              <div class="stack" style="border-top:1px solid var(--border);padding-top:8px;gap:6px;">
                <div class="small"><strong>⭐ Silbe als Gold-Take in Vokal-Map speichern</strong></div>
                <div class="grid-2">
                  <select id="sel-gold-syl">
                    ${pitchedSyls.map((s) => `<option value="${s.idx}" ${s.idx === selectedGoldSylIdx ? 'selected' : ''}>„${esc(s.text)}“ (${midiToNoteName(s.midi)})</option>`).join('')}
                  </select>
                  <select id="sel-gold-vowel">
                    ${appState.vowels.map((vw) => `<option value="${esc(vw.id)}" ${vw.id === selectedGoldVowelId ? 'selected' : ''}>${esc(vw.ipa)} – ${esc(vw.word)}</option>`).join('')}
                  </select>
                </div>
                <button class="btn btn-ok btn-sm" id="btn-save-gold-syl" type="button">⭐ In Vokal-Map speichern</button>
              </div>
            ` : ''}
          </div>
        ` : ''}

        <div class="card stack" style="gap:8px;">
          <div class="row-between">
            <strong>A–B Bereich &amp; Mix</strong>
            <button class="btn btn-sm btn-ghost" id="btn-ab-reset" type="button">A–B Reset</button>
          </div>
          <div class="grid-2 small">
            <label class="field">Start A: <strong id="lbl-a">${regionA.toFixed(2)} s</strong>
              <input type="range" id="inp-a" min="0" max="${Math.max(0.2, maxDur - 0.4).toFixed(2)}" step="0.05" value="${regionA.toFixed(2)}">
            </label>
            <label class="field">Ende B: <strong id="lbl-b">${regionB.toFixed(2)} s</strong>
              <input type="range" id="inp-b" min="0.4" max="${maxDur.toFixed(2)}" step="0.05" value="${regionB.toFixed(2)}">
            </label>
          </div>
          <label class="row-gap small">
            <input type="checkbox" id="chk-countin" ${countInEnabled ? 'checked' : ''} style="width:20px;height:20px;">
            <span>Einzähler (4 Klicks im Tempo)</span>
          </label>
          ${hasGuide ? `
            <div class="stack" style="gap:6px;">
              <div class="row-between small">
                <span>Mix ↔ Vocal-Guide</span>
                <button class="btn btn-sm ${guideMuted ? 'btn-danger' : 'btn-ghost'}" id="btn-guide-mute" type="button">${guideMuted ? 'Guide stumm' : 'Guide aktiv'}</button>
              </div>
              <input type="range" id="inp-balance" min="0" max="1" step="0.05" value="${mixBalance}">
              <label class="row-gap small">
                <input type="checkbox" id="chk-mute-rec" ${muteGuideOnRec ? 'checked' : ''} style="width:20px;height:20px;">
                <span>Guide stumm beim Aufnehmen</span>
              </label>
            </div>
          ` : ''}
        </div>

        ${hasFlowTip ? `
          <div class="card ai-box stack" style="gap:4px;">
            <strong>PC Flow-Tipp</strong>
            ${flowTip.atemzeichen ? `<p><strong>Atem:</strong> ${esc(flowTip.atemzeichen)}</p>` : ''}
            ${flowTip.silben_gruppen ? `<p><strong>Gruppen:</strong> ${esc(flowTip.silben_gruppen)}</p>` : ''}
            ${flowTip.tipp ? `<p><strong>Tipp:</strong> ${esc(flowTip.tipp)}</p>` : ''}
          </div>
        ` : ''}

        ${attempts.length > 0 ? `
          <div class="card stack" style="gap:4px;">
            <h3>Verlauf (${attempts.length} gespeicherte Versuche)</h3>
            ${attempts.map((a) => `
              <div class="list-item row-between small">
                <span>${a.values.isBest ? '⭐ ' : ''}${a.values.tempoPct}% · <strong>${a.values.hitPct}%</strong> · ${a.values.meanOffsetMs >= 0 ? '+' : ''}${a.values.meanOffsetMs} ms</span>
                <span class="muted tiny">${formatDateShort(a.timestamp)}</span>
              </div>
            `).join('')}
          </div>
        ` : ''}
      `;

      drawPianoRoll(loopRec, null);

      container.querySelector('#btn-looper-back')?.addEventListener('click', () => {
        stopPlayback();
        activeLoopId = null;
        render();
      });

      container.querySelector('#looper-tempo-strip')?.addEventListener('click', (e) => {
        const b = e.target.closest('[data-tempo]');
        if (!b) return;
        tempoPct = Number(b.dataset.tempo);
        const wasPlaying = isPlaying;
        if (wasPlaying) stopPlayback();
        render().then(() => {
          if (wasPlaying) startPass(loopRec, { recordOnce: false });
        });
      });

      container.querySelector('#btn-looper-play')?.addEventListener('click', async () => {
        if (isPlaying) {
          stopPlayback();
          render();
          return;
        }
        try {
          appState.acquireWakeLock();
          await startPass(loopRec, { recordOnce: false });
        } catch (err) {
          showToast(`Wiedergabe fehlgeschlagen: ${err.message}`, 'err');
        }
      });

      container.querySelector('#btn-looper-rec')?.addEventListener('click', async () => {
        if (isRecordingPass) {
          isRecordingPass = false;
          stopPlayback();
          const clip = audioEngine.isRecording ? audioEngine.stopRecording() : null;
          if (clip) await finalizeRecordedAttempt(loopRec, clip);
          else await render();
          return;
        }
        try {
          if (!audioEngine.running) await audioEngine.start();
          appState.acquireWakeLock();
          await startPass(loopRec, { recordOnce: true });
        } catch (err) {
          showToast(`Aufnahme fehlgeschlagen: ${err.message}`, 'err');
        }
      });

      container.querySelector('#inp-a')?.addEventListener('input', (e) => {
        regionA = Math.min(parseFloat(e.target.value), regionB - 0.35);
        const lbl = container.querySelector('#lbl-a');
        if (lbl) lbl.textContent = `${regionA.toFixed(2)} s`;
        drawPianoRoll(loopRec, null);
      });

      container.querySelector('#inp-b')?.addEventListener('input', (e) => {
        regionB = Math.max(parseFloat(e.target.value), regionA + 0.35);
        const lbl = container.querySelector('#lbl-b');
        if (lbl) lbl.textContent = `${regionB.toFixed(2)} s`;
        drawPianoRoll(loopRec, null);
      });

      container.querySelector('#btn-ab-reset')?.addEventListener('click', () => {
        regionA = 0;
        regionB = maxDur;
        render();
      });

      container.querySelector('#chk-countin')?.addEventListener('change', (e) => {
        countInEnabled = e.target.checked;
      });

      container.querySelector('#inp-balance')?.addEventListener('input', (e) => {
        mixBalance = parseFloat(e.target.value);
        applyMixGains(isRecordingPass);
      });

      container.querySelector('#btn-guide-mute')?.addEventListener('click', () => {
        guideMuted = !guideMuted;
        applyMixGains(isRecordingPass);
        render();
      });

      container.querySelector('#chk-mute-rec')?.addEventListener('change', (e) => {
        muteGuideOnRec = e.target.checked;
      });

      container.querySelector('#chk-octave-any')?.addEventListener('change', async (e) => {
        octaveAgnostic = e.target.checked;
        await rescoreLastAttempt(loopRec);
      });

      container.querySelector('#btn-play-attempt')?.addEventListener('click', async () => {
        const bid = lastAttemptRec?.files?.[0];
        if (!bid) return;
        const entry = await getBlob(bid);
        if (entry?.blob) playAudioBlob(entry.blob);
      });

      container.querySelector('#sel-gold-syl')?.addEventListener('change', (e) => {
        selectedGoldSylIdx = Number(e.target.value);
      });

      container.querySelector('#sel-gold-vowel')?.addEventListener('change', (e) => {
        selectedGoldVowelId = e.target.value;
      });

      container.querySelector('#btn-save-gold-syl')?.addEventListener('click', async () => {
        if (!lastAttemptRec) return;
        let pcm = lastAttemptPcm;
        let sr = lastAttemptSampleRate;
        if (!pcm && lastAttemptRec.files?.[0]) {
          const entry = await getBlob(lastAttemptRec.files[0]);
          if (entry?.blob) {
            const dec = decodeWAV16(await entry.blob.arrayBuffer());
            pcm = dec.samples;
            sr = dec.sampleRate;
          }
        }
        if (!pcm || pcm.length === 0) {
          showToast('Kein Audio für diesen Versuch gefunden.', 'warn');
          return;
        }
        const domSylIdx = Number(container.querySelector('#sel-gold-syl')?.value);
        const domVowelId = container.querySelector('#sel-gold-vowel')?.value || selectedGoldVowelId;
        const syl = (Number.isFinite(domSylIdx) ? syls[domSylIdx] : null) || pitchedSyls[0];
        if (!syl) return;
        selectedGoldSylIdx = Number.isFinite(domSylIdx) ? domSylIdx : pitchedSyls[0].idx;
        selectedGoldVowelId = domVowelId;
        const sliced = sliceSyllablePcm(
          pcm,
          sr,
          syl,
          (lastAttemptRec.values?.tempoPct || 100) / 100,
          lastAttemptRec.values?.regionA ?? 0,
          lastAttemptRec.values?.latencyMs ?? 0,
        );
        const clipPcm = sliced.length >= 2048 ? sliced : pcm;
        const wav48 = encodeWAV16(clipPcm, sr);
        const wav16 = encodeWAV16(downsamplePCM(clipPcm, sr, 16000), 16000);
        const metrics = analyzeAudioClip(
          clipPcm,
          sr,
          [appState.global.ringBandLow, appState.global.ringBandHigh],
          undefined,
          appState.global.calibrationOffsetDb,
        );
        const pitchNote = midiToNoteName(syl.midi);
        const saved = await putBlob({
          person: p.id,
          blob: new Blob([wav48], { type: 'audio/wav' }),
          blob16: new Blob([wav16], { type: 'audio/wav' }),
          sampleRate: sr,
          durationSec: clipPcm.length / sr,
        });
        await putRecord({
          person: p.id,
          type: 'gold_take',
          module: 'M-F',
          values: {
            vowelId: selectedGoldVowelId,
            pitchNote,
            tag: `Looper: ${v.title} („${syl.text}“)`,
            starred: false,
            ringRatioDb: metrics.ringRatioDb,
            centroidHz: metrics.centroidHz,
            medianPitchHz: metrics.medianPitchHz,
            ltasBandsDb: metrics.ltasBandsDb,
            durationSec: Math.round((clipPcm.length / sr) * 10) / 10,
          },
          files: [saved.id],
        });
        appState.emit('gold:saved', { person: p.id, vowelId: selectedGoldVowelId, pitchNote });
        showToast(`Gold-Take (${pitchNote}) in Vokal-Map gespeichert ✓`, 'ok');
      });

      container.querySelector('#btn-attempt-ai')?.addEventListener('click', async () => {
        if (!lastAttemptRec?.files?.[0]) return;
        aiBusy = true;
        render();
        try {
          const blobEntry = await getBlob(lastAttemptRec.files[0]);
          const wavBlob = blobEntry?.blob16 || blobEntry?.blob;
          const audioPart = wavBlob ? await blobToAudioPart(wavBlob) : null;
          const payload = {
            person: p.name,
            song: `${v.artist} – ${v.title}`,
            zeile: v.line_text,
            tempo_prozent: lastAttemptRec.values.tempoPct,
            score: {
              treffer_prozent: lastAttemptRec.values.hitPct,
              timing_offset_ms: lastAttemptRec.values.meanOffsetMs,
              oktave_egal: lastAttemptRec.values.octaveAgnostic,
            },
            silben: (lastAttemptRec.values.syllableResults || []).map((sr) => ({
              text: sr.text,
              ziel: sr.midi != null ? midiToNoteName(sr.midi) : null,
              status: sr.status,
              cent_abweichung: sr.centsError,
              timing_ms: sr.onsetOffsetMs,
            })),
          };
          const res = await aiClient.invoke({
            taskType: 'looper_tip',
            variableText: `Übe-Versuch (JSON):\n${JSON.stringify(payload, null, 2)}`,
            audioParts: audioPart ? [audioPart] : [],
            thinkingLevel: 'MEDIUM',
            personId: p.id,
            recordId: lastAttemptRec.id,
            blobIds: lastAttemptRec.files || [],
          });
          if (res.queued) {
            showToast(res.message, 'warn');
          } else {
            lastAttemptRec.ai_feedback = res.data;
            showToast(`KI-Tipp fertig ($${res.usage.costUsd.toFixed(4)}).`, 'ok');
          }
        } catch (err) {
          showToast(err.message, 'err', 4500);
        } finally {
          aiBusy = false;
          render();
        }
      });
    };

    const render = async () => {
      if (unmounted) return;
      if (activeLoopId) return renderPlayer();
      return renderLibrary();
    };

    const unsubFrame = audioEngine.onFrame((f) => {
      livePitchMidi = f.midi && f.confidence >= 0.6 ? f.midi : null;
      if (activeLoopId && !isPlaying) {
        // Light update when mic runs without playback
        const canvas = container.querySelector('#looper-piano-canvas');
        if (canvas && decodedLoopId === activeLoopId) {
          // Redraw handled cleanly on playback or live frames
        }
      }
    });

    const unsubPerson = appState.on('person:change', () => {
      stopPlayback();
      activeLoopId = null;
      lastAttemptRec = null;
      lastAttemptPcm = null;
      render();
    });
    const unsubData = appState.on('data:change', (d) => {
      if (!activeLoopId || d?.kind === 'loops') render();
    });

    await render();

    return () => {
      unmounted = true;
      stopPlayback();
      if (playCtx && playCtx.state !== 'closed') {
        try { playCtx.close(); } catch {}
      }
      playCtx = null;
      stretchCache.clear();
      unsubFrame();
      unsubPerson();
      unsubData();
    };
  },
};
