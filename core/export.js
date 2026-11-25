// ZIP export (using vendored fflate), Web Share API with download fallback,
// export schema validation, and universal JSON/ZIP importer.

import { zipSync, unzipSync, strToU8, strFromU8 } from '../vendor/fflate.esm.js';
import { APP_ID, APP_VERSION } from './constants.js';
import { listRecords, getBlob, putRecord, kvGet, kvSet } from './storage.js';
import { appState } from './state.js';

const VALID_ITEM_TYPES = new Set([
  'evening_log',
  'ampel_event',
  'day_check',
  'gold_take',
  'falsett_run',
  'quick_check',
  'weekly_analysis',
  'card',
  'routine',
  'reset_rule',
]);

const VALID_MODULES = new Set([
  'M-A', 'M-B', 'M-C', 'M-D', 'M-E', 'M-F', 'M-G', 'M-H', 'M-I', 'core',
]);

// Validate session.json against schemas/export.schema.json constraints.
export function validateExportManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object') {
    return { valid: false, errors: ['Manifest ist kein Objekt'] };
  }
  if (manifest.app !== APP_ID) errors.push(`app muss "${APP_ID}" sein`);
  if (!/^\d+\.\d+\.\d+$/.test(String(manifest.version || ''))) errors.push('version muss SemVer sein');
  if (!manifest.person || typeof manifest.person !== 'string') errors.push('person fehlt');
  if (!manifest.created || Number.isNaN(Date.parse(manifest.created))) errors.push('created ist kein gültiger Zeitstempel');
  if (!Array.isArray(manifest.items)) {
    errors.push('items muss ein Array sein');
  } else {
    manifest.items.forEach((it, idx) => {
      if (!VALID_ITEM_TYPES.has(it.type)) errors.push(`items[${idx}].type ungültig: ${it.type}`);
      if (!VALID_MODULES.has(it.module)) errors.push(`items[${idx}].module ungültig: ${it.module}`);
      if (!it.timestamp || Number.isNaN(Date.parse(it.timestamp))) errors.push(`items[${idx}].timestamp ungültig`);
      if (!it.values || typeof it.values !== 'object') errors.push(`items[${idx}].values muss ein Objekt sein`);
      if (!Array.isArray(it.files)) errors.push(`items[${idx}].files muss ein Array sein`);
    });
  }
  return { valid: errors.length === 0, errors };
}

// Build a ZIP Uint8Array from manifest + map of filename -> Uint8Array (pure, testable in Node & browser).
export function buildExportZipBytes(manifest, binaryFiles = {}) {
  const check = validateExportManifest(manifest);
  if (!check.valid) {
    throw new Error(`Ungültiges Export-Schema: ${check.errors.join('; ')}`);
  }
  const files = {
    'session.json': strToU8(JSON.stringify(manifest, null, 2)),
  };
  for (const [name, bytes] of Object.entries(binaryFiles)) {
    files[name] = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  }
  return zipSync(files, { level: 6 });
}

// Parse a ZIP Uint8Array back into { manifest, files } (testable in Node & browser).
export function readExportZipBytes(zipBytes) {
  const entries = unzipSync(zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes));
  if (!entries['session.json']) {
    throw new Error('session.json fehlt im ZIP-Archiv');
  }
  const manifest = JSON.parse(strFromU8(entries['session.json']));
  return { manifest, entries };
}

export async function exportPersonZip(personId = appState.activePersonId) {
  const personObj = appState.persons[personId] || appState.person;
  const records = await listRecords({ person: personId });
  const binaryFiles = {};
  const items = [];

  for (const rec of records) {
    const fileNames = [];
    for (const fileRef of rec.files || []) {
      const blobId = typeof fileRef === 'string' ? fileRef : fileRef.blobId;
      if (!blobId) continue;
      const entry = await getBlob(blobId);
      if (entry && entry.blob) {
        const fname = `audio/${blobId}.wav`;
        const arrBuf = await entry.blob.arrayBuffer();
        binaryFiles[fname] = new Uint8Array(arrBuf);
        fileNames.push(fname);
      }
    }
    items.push({
      id: rec.id,
      type: rec.type,
      module: rec.module || 'core',
      timestamp: rec.timestamp,
      values: rec.values || {},
      files: fileNames,
      ai_feedback: rec.ai_feedback ?? null,
    });
  }

  const manifest = {
    app: APP_ID,
    version: APP_VERSION,
    person: personObj.id,
    created: new Date().toISOString(),
    settings_snapshot: {
      ring_band_hz: [appState.global.ringBandLow, appState.global.ringBandHigh],
      calibration_offset_db: appState.global.calibrationOffsetDb,
      reference_note: personObj.referenceNote,
      ring_baseline_db: personObj.ringBaselineDb,
    },
    items,
  };

  const zipBytes = buildExportZipBytes(manifest, binaryFiles);
  const dateStr = new Date().toISOString().slice(0, 10);
  const filename = `export_${personObj.id}_${dateStr}.zip`;
  const zipBlob = new Blob([zipBytes], { type: 'application/zip' });

  await appState.updateGlobal({ lastExportAt: new Date().toISOString() });

  // Try Web Share API first (ideal on Android for sharing to Google Drive), fallback to download
  const file = new File([zipBlob], filename, { type: 'application/zip' });
  if (typeof navigator !== 'undefined' && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({
        title: `Hörlabor Pocket Export (${personObj.name})`,
        text: `Export vom ${dateStr} (${items.length} Einträge)`,
        files: [file],
      });
      return { filename, method: 'share', itemCount: items.length, bytes: zipBytes.byteLength };
    } catch (err) {
      if (err?.name === 'AbortError') {
        return { filename, method: 'cancelled', itemCount: items.length, bytes: zipBytes.byteLength };
      }
    }
  }

  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { filename, method: 'download', itemCount: items.length, bytes: zipBytes.byteLength };
}

// Universal JSON importer: auto-detects routine, cards, reset_rule, vowel map, or loop package.
export async function importJsonFile(file, personId = appState.activePersonId) {
  const text = await file.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, message: 'Datei ist kein gültiges JSON.' };
  }

  // 1. Reset rule
  if (data && typeof data === 'object' && ('yellow_heavy_streak' in data || 'red_heavy_streak' in data)) {
    await appState.saveCustomResetRule(data);
    return { ok: true, kind: 'reset_rule', message: 'Reset-Ampel-Regel importiert.' };
  }

  // 2. Single routine or array of routines
  if (data && typeof data === 'object' && Array.isArray(data.steps) && data.name) {
    const r = { id: data.id || `custom_${Date.now()}`, ...data };
    await appState.saveCustomRoutine(r);
    return { ok: true, kind: 'routine', message: `Routine „${r.name}“ importiert.` };
  }
  if (Array.isArray(data) && data.length > 0 && data[0]?.steps && data[0]?.name) {
    for (const item of data) {
      await appState.saveCustomRoutine({ id: item.id || `custom_${Date.now()}`, ...item });
    }
    return { ok: true, kind: 'routines', message: `${data.length} Routinen importiert.` };
  }

  // 3. A5 Cards (either { cards: [...] } or array with type Primer/Anker/Challenge)
  const cardList = Array.isArray(data?.cards) ? data.cards : Array.isArray(data) ? data : null;
  if (cardList && cardList.length > 0 && cardList[0]?.title && (cardList[0]?.cue || cardList[0]?.type)) {
    const validCardTypes = new Set(['Primer', 'Anker', 'Challenge']);
    if (validCardTypes.has(cardList[0].type)) {
      for (const c of cardList) {
        await putRecord({
          person: personId,
          type: 'card',
          module: 'M-G',
          values: {
            cardType: validCardTypes.has(c.type) ? c.type : 'Anker',
            title: String(c.title || 'Karte'),
            cue: String(c.cue || ''),
            droneNote: c.droneNote || '',
            goldTakeId: c.goldTakeId || '',
            routineStep: c.routineStep || '',
          },
        });
      }
      return { ok: true, kind: 'cards', message: `${cardList.length} A5-Karten für ${appState.persons[personId]?.name || personId} importiert.` };
    }
  }

  // 4. Vowel map (array with ipa + x/y)
  const vowelList = Array.isArray(data?.vowels) ? data.vowels : Array.isArray(data) ? data : null;
  if (vowelList && vowelList.length > 0 && vowelList[0]?.ipa && typeof vowelList[0]?.x === 'number') {
    await appState.saveCustomVowels(vowelList);
    return { ok: true, kind: 'vowels', message: `Vokal-Map (${vowelList.length} Vokale) importiert.` };
  }

  // 5. Prepared for later projects: loop packages (stored in kv for future looper module)
  if (data && typeof data === 'object' && Array.isArray(data.loops)) {
    const existing = await kvGet('custom:loop_packages', []);
    existing.push({ importedAt: new Date().toISOString(), name: file.name, ...data });
    await kvSet('custom:loop_packages', existing);
    return { ok: true, kind: 'loop_package', message: `Loop-Paket (${data.loops.length} Loops) gespeichert.` };
  }

  return {
    ok: false,
    kind: 'unknown',
    message: 'Unbekanntes Datenformat – wurde ignoriert. Unterstützt: Routinen, Reset-Regel, A5-Karten, Vokal-Map, Loop-Pakete.',
  };
}
