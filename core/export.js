// ZIP export (using vendored fflate), Web Share API with download fallback,
// registry-driven export schema validation, and universal JSON + ZIP importer.

import { zipSync, unzipSync, strToU8, strFromU8 } from '../vendor/fflate.esm.js';
import { APP_ID, APP_VERSION } from './constants.js';
import { registry } from './registry.js';
import { listRecords, getBlob, putBlob, putRecord, kvGet, kvSet } from './storage.js';
import { appState } from './state.js';

export function getValidItemTypes() {
  return registry.getExportTypes();
}

export function getValidModules() {
  return registry.getModuleCodes();
}

// Validate session.json against schemas/export.schema.json + dynamically registered modules.
export function validateExportManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object') {
    return { valid: false, errors: ['Manifest ist kein Objekt'] };
  }
  if (manifest.app !== APP_ID) errors.push(`app muss "${APP_ID}" sein`);
  if (!/^\d+\.\d+\.\d+$/.test(String(manifest.version || ''))) errors.push('version muss SemVer sein');
  if (!manifest.person || typeof manifest.person !== 'string') errors.push('person fehlt');
  if (!manifest.created || Number.isNaN(Date.parse(manifest.created))) errors.push('created ist kein gültiger Zeitstempel');

  const validTypes = getValidItemTypes();
  const validModules = getValidModules();

  if (!Array.isArray(manifest.items)) {
    errors.push('items muss ein Array sein');
  } else {
    manifest.items.forEach((it, idx) => {
      if (!validTypes.has(it.type)) errors.push(`items[${idx}].type ungültig: ${it.type}`);
      if (!validModules.has(it.module)) errors.push(`items[${idx}].module ungültig: ${it.module}`);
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

// Parse a ZIP Uint8Array back into { manifest, entries } (testable in Node & browser).
export function readExportZipBytes(zipBytes) {
  const entries = unzipSync(zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes));
  if (!entries['session.json']) {
    throw new Error('session.json fehlt im ZIP-Archiv');
  }
  const manifest = JSON.parse(strFromU8(entries['session.json']));
  return { manifest, entries };
}

function guessBlobExt(blob) {
  const t = String(blob?.type || '').toLowerCase();
  if (t.includes('ogg') || t.includes('opus')) return 'ogg';
  if (t.includes('mpeg') || t.includes('mp3')) return 'mp3';
  return 'wav';
}

function guessMimeFromName(name) {
  const low = String(name || '').toLowerCase();
  if (low.endsWith('.ogg') || low.endsWith('.opus')) return 'audio/ogg';
  if (low.endsWith('.mp3')) return 'audio/mpeg';
  return 'audio/wav';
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
        const ext = guessBlobExt(entry.blob);
        const fname = `audio/${blobId}.${ext}`;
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

function isZipBytes(bytes, fileName = '') {
  if (bytes && bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    return true;
  }
  return String(fileName || '').toLowerCase().endsWith('.zip');
}

async function importSessionBackup(manifest, entries, fallbackPersonId) {
  const check = validateExportManifest(manifest);
  if (!check.valid) {
    return { ok: false, kind: 'session_backup', message: `Ungültiges Backup-Manifest: ${check.errors[0]}` };
  }
  const targetPerson = manifest.person || fallbackPersonId;
  let importedItems = 0;
  let importedBlobs = 0;

  for (const it of manifest.items || []) {
    const restoredFileIds = [];
    for (const relPath of it.files || []) {
      const bytes = entries?.[relPath];
      const base = String(relPath).split('/').pop() || '';
      const blobId = base.replace(/\.[^.]+$/, '');
      if (bytes && blobId) {
        const blob = new Blob([bytes], { type: guessMimeFromName(relPath) });
        await putBlob({ id: blobId, person: targetPerson, blob });
        restoredFileIds.push(blobId);
        importedBlobs++;
      } else if (blobId) {
        restoredFileIds.push(blobId);
      }
    }
    await putRecord({
      id: it.id,
      person: targetPerson,
      type: it.type,
      module: it.module || 'core',
      timestamp: it.timestamp,
      values: it.values || {},
      files: restoredFileIds,
      ai_feedback: it.ai_feedback ?? null,
    });
    importedItems++;
  }

  appState.emit('data:change', { kind: 'session_backup', person: targetPerson });
  return {
    ok: true,
    kind: 'session_backup',
    message: `Backup importiert (${importedItems} Einträge, ${importedBlobs} Audios für ${targetPerson}).`,
  };
}

// Universal package importer: handles both ZIP archives (via registry importers + session.json backup)
// and JSON files (via registry importers + built-in formats).
export async function importPackageFile(file, personId = appState.activePersonId) {
  const fileName = file?.name || 'import';
  const arrBuf = await file.arrayBuffer();
  const bytes = new Uint8Array(arrBuf);

  // Branch A: ZIP archive
  if (isZipBytes(bytes, fileName)) {
    let entries;
    try {
      entries = unzipSync(bytes);
    } catch {
      return { ok: false, kind: 'zip_error', message: 'ZIP-Datei konnte nicht entpackt werden.' };
    }

    // 1. Registry-driven ZIP importers (e.g. looper packages)
    for (const imp of registry.getImporters()) {
      try {
        const ctx = { kind: 'zip', entries, fileName, personId, strFromU8 };
        if (imp.detect(ctx)) {
          return await imp.import(ctx);
        }
      } catch (err) {
        return { ok: false, kind: imp.moduleId || 'importer', message: `Import-Fehler: ${err.message}` };
      }
    }

    // 2. Built-in session.json backup ZIP
    if (entries['session.json']) {
      try {
        const manifest = JSON.parse(strFromU8(entries['session.json']));
        return await importSessionBackup(manifest, entries, personId);
      } catch (err) {
        return { ok: false, kind: 'session_backup', message: `Backup-ZIP fehlerhaft: ${err.message}` };
      }
    }

    return {
      ok: false,
      kind: 'unknown_zip',
      message: 'Unbekanntes ZIP-Paket (weder Loop-Paket, Song-Karten-Paket noch Hörlabor-Backup gefunden).',
    };
  }

  // Branch B: JSON file
  const text = strFromU8(bytes);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, kind: 'parse_error', message: 'Datei ist weder gültiges JSON noch ein ZIP-Paket.' };
  }

  // 0. Registry-driven JSON importers first
  for (const imp of registry.getImporters()) {
    try {
      const ctx = { kind: 'json', data, fileName, personId };
      if (imp.detect(ctx)) {
        return await imp.import(ctx);
      }
    } catch (err) {
      return { ok: false, kind: imp.moduleId || 'importer', message: `Import-Fehler: ${err.message}` };
    }
  }

  // 1. Session backup JSON (without audio blobs)
  if (data && typeof data === 'object' && data.app === APP_ID && Array.isArray(data.items)) {
    return await importSessionBackup(data, null, personId);
  }

  // 2. Reset rule
  if (data && typeof data === 'object' && ('yellow_heavy_streak' in data || 'red_heavy_streak' in data)) {
    await appState.saveCustomResetRule(data);
    return { ok: true, kind: 'reset_rule', message: 'Reset-Ampel-Regel importiert.' };
  }

  // 3. Single routine or array of routines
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

  // 4. A5 Cards (either { cards: [...] } or array with type Primer/Anker/Challenge)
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

  // 5. Vowel map (array with ipa + x/y)
  const vowelList = Array.isArray(data?.vowels) ? data.vowels : Array.isArray(data) ? data : null;
  if (vowelList && vowelList.length > 0 && vowelList[0]?.ipa && typeof vowelList[0]?.x === 'number') {
    await appState.saveCustomVowels(vowelList);
    return { ok: true, kind: 'vowels', message: `Vokal-Map (${vowelList.length} Vokale) importiert.` };
  }

  // 6. Legacy fallback for loop JSON if looper module is not registered
  if (data && typeof data === 'object' && Array.isArray(data.loops)) {
    const existing = await kvGet('custom:loop_packages', []);
    existing.push({ importedAt: new Date().toISOString(), name: fileName, ...data });
    await kvSet('custom:loop_packages', existing);
    return { ok: true, kind: 'loop_package', message: `Loop-Paket (${data.loops.length} Loops) gespeichert.` };
  }

  return {
    ok: false,
    kind: 'unknown',
    message: 'Unbekanntes Datenformat – wurde ignoriert. Unterstützt: Loop- & Song-Karten-Pakete (ZIP/JSON), Backups, Routinen, Reset-Regel, A5-Karten, Vokal-Map.',
  };
}

// Backward-compatible alias for existing callers
export const importJsonFile = importPackageFile;
