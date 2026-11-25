// Global & per-person application state, wake lock, default data loader, and event bus.

import {
  DEFAULT_GLOBAL_SETTINGS,
  DEFAULT_PERSONS,
} from './constants.js';
import {
  kvGet,
  kvSet,
  requestPersistentStorage,
} from './storage.js';
import { audioEngine } from './audio/engine.js';

class AppState {
  constructor() {
    this.global = { ...DEFAULT_GLOBAL_SETTINGS };
    this.persons = structuredClone(DEFAULT_PERSONS);
    this.routines = [];
    this.resetRule = null;
    this.vowels = [];
    this.defaultCards = [];
    this.listeners = new Map();
    this.wakeLock = null;
    this.wakeLockWanted = false;
    this.persistence = null;
    this.initialized = false;
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.listeners.get(event)?.delete(fn);
  }

  emit(event, payload) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) fn(payload);
  }

  get activePersonId() {
    return this.global.activePersonId || 'nico';
  }

  get person() {
    return this.persons[this.activePersonId] || this.persons.nico;
  }

  async init() {
    if (this.initialized) return;
    this.persistence = await requestPersistentStorage();

    const savedGlobal = await kvGet('settings:global', null);
    if (savedGlobal) {
      this.global = { ...DEFAULT_GLOBAL_SETTINGS, ...savedGlobal };
    }
    const savedPersons = await kvGet('settings:persons', null);
    if (savedPersons) {
      this.persons = {
        nico: { ...DEFAULT_PERSONS.nico, ...(savedPersons.nico || {}) },
        thomas: { ...DEFAULT_PERSONS.thomas, ...(savedPersons.thomas || {}) },
      };
    }

    await this.loadStaticDatasets();
    this.syncAudioConfig();
    this.setupWakeLockListener();
    this.initialized = true;
    this.emit('init', this);
  }

  async loadStaticDatasets() {
    const fetchJson = async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return res.json();
    };

    // Load default routines + any user-imported routines
    const routineFiles = [
      './data/routines/kompakt-15.json',
      './data/routines/voll-30.json',
      './data/routines/reset-2.json',
      './data/routines/cooldown-5.json',
    ];
    const defaults = [];
    for (const f of routineFiles) {
      try { defaults.push(await fetchJson(f)); } catch {}
    }
    const customRoutines = await kvGet('custom:routines', []);
    this.routines = mergeById(defaults, customRoutines);

    // Reset rule (global or per-person override)
    const defaultRule = await fetchJson('./data/reset_rule.json').catch(() => ({
      version: '1.0',
      yellow_heavy_streak: 2,
      red_heavy_streak: 3,
      yellow_sing_minutes: 20,
      red_sing_minutes: 30,
      suggestion: 'Reset-Song: verstärktes Falsett oder leichter Song + 2 Min Reset-Routine',
    }));
    const customRule = await kvGet('custom:reset_rule', null);
    this.resetRule = customRule || defaultRule;

    // Vowel map (imported from Vokaltrainer or custom imported)
    const defaultVowels = await fetchJson('./data/vowels.json').catch(() => []);
    const customVowels = await kvGet('custom:vowels', null);
    this.vowels = Array.isArray(customVowels) && customVowels.length > 0 ? customVowels : defaultVowels;

    // Default cards
    this.defaultCards = await fetchJson('./data/default_cards.json').catch(() => []);
  }

  syncAudioConfig() {
    audioEngine.configure({
      ringBand: [this.global.ringBandLow, this.global.ringBandHigh],
      calibrationOffsetDb: this.global.calibrationOffsetDb,
      smoothingMs: this.global.smoothingMs,
    });
  }

  async setActivePerson(personId) {
    if (!this.persons[personId]) return;
    if (this.global.activePersonId === personId) return;
    this.global.activePersonId = personId;
    await kvSet('settings:global', this.global);
    this.emit('person:change', this.person);
  }

  async updateGlobal(patch) {
    this.global = { ...this.global, ...patch };
    await kvSet('settings:global', this.global);
    this.syncAudioConfig();
    this.emit('settings:change', { global: this.global, person: this.person });
  }

  async updatePerson(patch, personId = this.activePersonId) {
    if (!this.persons[personId]) return;
    this.persons[personId] = { ...this.persons[personId], ...patch };
    await kvSet('settings:persons', this.persons);
    this.emit('settings:change', { global: this.global, person: this.person });
  }

  async saveCustomRoutine(routine) {
    const custom = await kvGet('custom:routines', []);
    const next = mergeById(custom, [routine]);
    await kvSet('custom:routines', next);
    this.routines = mergeById(this.routines, [routine]);
    this.emit('data:change', { kind: 'routines' });
  }

  async saveCustomResetRule(rule) {
    await kvSet('custom:reset_rule', rule);
    this.resetRule = rule;
    this.emit('data:change', { kind: 'reset_rule' });
  }

  async saveCustomVowels(vowels) {
    await kvSet('custom:vowels', vowels);
    this.vowels = vowels;
    this.emit('data:change', { kind: 'vowels' });
  }

  isBackupOverdue() {
    if (!this.global.lastExportAt) return false;
    const days = (Date.now() - new Date(this.global.lastExportAt).getTime()) / (1000 * 60 * 60 * 24);
    return days >= 14;
  }

  daysSinceLastExport() {
    if (!this.global.lastExportAt) return null;
    return Math.floor((Date.now() - new Date(this.global.lastExportAt).getTime()) / (1000 * 60 * 60 * 24));
  }

  setupWakeLockListener() {
    if (typeof document === 'undefined') return;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.wakeLockWanted) {
        this.acquireWakeLock();
      }
    });
  }

  async acquireWakeLock() {
    this.wakeLockWanted = true;
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return false;
    try {
      if (this.wakeLock && !this.wakeLock.released) return true;
      this.wakeLock = await navigator.wakeLock.request('screen');
      this.wakeLock.addEventListener('release', () => {
        this.wakeLock = null;
      });
      return true;
    } catch {
      return false;
    }
  }

  async releaseWakeLock() {
    this.wakeLockWanted = false;
    if (this.wakeLock) {
      try { await this.wakeLock.release(); } catch {}
      this.wakeLock = null;
    }
  }
}

function mergeById(base, incoming) {
  const map = new Map();
  for (const item of base) {
    if (item && item.id) map.set(item.id, item);
  }
  for (const item of incoming) {
    if (item && item.id) map.set(item.id, item);
  }
  return Array.from(map.values());
}

export const appState = new AppState();
