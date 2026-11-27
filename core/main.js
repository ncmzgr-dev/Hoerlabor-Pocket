// Application bootstrap: registers all modules, grouped navigation (5 pinned tabs + "Mehr" sheet),
// mounts active tab, manages header, person switch, offline/backup banners, and service worker.

import { appState } from './state.js';
import { registry } from './registry.js';
import { audioEngine } from './audio/engine.js';
import { kvGet, kvSet, listAiQueue } from './storage.js';
import { aiClient } from './ai.js';
import { exportPersonZip } from './export.js';
import { showToast, esc } from './ui.js';

import { timerModule } from '../modules/timer/index.js';
import { ampelModule } from '../modules/ampel/index.js';
import { logModule } from '../modules/log/index.js';
import { liveModule } from '../modules/live/index.js';
import { falsettModule } from '../modules/falsett/index.js';
import { vokalmapModule } from '../modules/vokalmap/index.js';
import { kartenModule } from '../modules/karten/index.js';
import { checkModule } from '../modules/check/index.js';
import { schnellcheckModule } from '../modules/schnellcheck/index.js';
import { looperModule } from '../modules/looper/index.js';
import { songkartenModule } from '../modules/songkarten/index.js';
import { duoModule } from '../modules/duo/index.js';
import { initDuoEventListeners } from '../modules/duo/session.js';
import { diagnoseModule } from '../modules/diagnose/index.js';
import { settingsModule } from '../modules/settings/index.js';

// Register all modules via the central registry
[
  timerModule,
  ampelModule,
  logModule,
  liveModule,
  falsettModule,
  vokalmapModule,
  kartenModule,
  checkModule,
  schnellcheckModule,
  looperModule,
  songkartenModule,
  duoModule,
  diagnoseModule,
  settingsModule,
].forEach((m) => registry.register(m));

initDuoEventListeners();

const DEFAULT_PINNED_NAV = ['live', 'looper', 'timer', 'ampel', 'vokalmap'];
const NAV_GROUPS = [
  { key: 'evening', label: 'Abend', matches: (g) => g === 'evening' },
  { key: 'measure', label: 'Messen', matches: (g) => g === 'measure' || g === 'ai' },
  { key: 'archive', label: 'Archiv', matches: (g) => g === 'archive' },
  { key: 'training', label: 'Song-Training', matches: (g) => g === 'training' },
  { key: 'games', label: 'Spiele', matches: (g) => g === 'games' },
  { key: 'system', label: 'System', matches: (g) => g === 'system' },
];

let currentModuleId = 'live';
let currentUnmount = null;
let pinnedNavIds = [...DEFAULT_PINNED_NAV];
let moreSheetOpen = false;

function getEffectivePinnedModules() {
  const valid = pinnedNavIds
    .map((id) => registry.get(id))
    .filter((m) => m && !m.hiddenFromNav);
  if (valid.length === 0) {
    const first = registry.list().find((m) => !m.hiddenFromNav);
    if (first) valid.push(first);
  }
  return valid.slice(0, 5);
}

async function togglePin(moduleId) {
  const mod = registry.get(moduleId);
  if (!mod || mod.hiddenFromNav) return;
  const idx = pinnedNavIds.indexOf(moduleId);
  if (idx >= 0) {
    if (pinnedNavIds.length <= 1) {
      showToast('Mindestens 1 Favorit muss angepinnt bleiben.', 'warn', 2000);
      return;
    }
    pinnedNavIds.splice(idx, 1);
    showToast(`${mod.shortTitle || mod.title} aus Leiste entfernt.`, 'info', 1800);
  } else {
    if (pinnedNavIds.length >= 5) {
      pinnedNavIds = [...pinnedNavIds.slice(0, 4), moduleId];
    } else {
      pinnedNavIds.push(moduleId);
    }
    showToast(`${mod.shortTitle || mod.title} angepinnt ★`, 'ok', 1800);
  }
  await kvSet('ui:pinnedNav', pinnedNavIds);
  renderNav();
  if (moreSheetOpen) renderMoreSheet();
}

function closeMoreSheet() {
  moreSheetOpen = false;
  const sheet = document.getElementById('more-sheet');
  if (sheet) sheet.classList.add('hidden');
  document.getElementById('btn-nav-more')?.classList.remove('active');
}

function openMoreSheet() {
  moreSheetOpen = true;
  renderMoreSheet();
  const sheet = document.getElementById('more-sheet');
  if (sheet) sheet.classList.remove('hidden');
  document.getElementById('btn-nav-more')?.classList.add('active');
}

function renderMoreSheet() {
  let sheet = document.getElementById('more-sheet');
  if (!sheet) {
    sheet = document.createElement('div');
    sheet.id = 'more-sheet';
    sheet.className = 'more-sheet-backdrop hidden';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', 'Alle Module');
    document.body.appendChild(sheet);

    sheet.addEventListener('click', (e) => {
      if (e.target === sheet || e.target.closest('#btn-close-more')) {
        closeMoreSheet();
        return;
      }
      const pinBtn = e.target.closest('[data-pin-mod]');
      if (pinBtn) {
        e.stopPropagation();
        togglePin(pinBtn.dataset.pinMod);
        return;
      }
      const modBtn = e.target.closest('[data-sheet-mod]');
      if (modBtn) {
        closeMoreSheet();
        navigate(modBtn.dataset.sheetMod);
      }
    });
  }

  const allMods = registry.list();
  const pinnedSet = new Set(getEffectivePinnedModules().map((m) => m.id));

  const sectionsHtml = NAV_GROUPS.map((grp) => {
    const mods = allMods.filter((m) => grp.matches(m.group));
    if (mods.length === 0) return '';
    return `
      <div class="sheet-group">
        <div class="sheet-group-title">${esc(grp.label)}</div>
        <div class="sheet-grid">
          ${mods.map((m) => `
            <div class="sheet-tile ${m.id === currentModuleId ? 'active' : ''}">
              <button class="sheet-tile-main" data-sheet-mod="${esc(m.id)}" type="button">
                <span class="sheet-tile-icon" aria-hidden="true">${m.icon}</span>
                <span>${esc(m.shortTitle || m.title)}</span>
              </button>
              ${!m.hiddenFromNav ? `
                <button class="sheet-pin-btn ${pinnedSet.has(m.id) ? 'pinned' : ''}" data-pin-mod="${esc(m.id)}" type="button" title="${pinnedSet.has(m.id) ? 'Aus Leiste lösen' : 'In Leiste anpinnen'}" aria-label="Anpinnen">
                  ${pinnedSet.has(m.id) ? '★' : '☆'}
                </button>
              ` : ''}
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }).join('');

  sheet.innerHTML = `
    <div class="more-sheet-panel">
      <div class="row-between" style="margin-bottom:8px;">
        <strong>Alle Module (★ anpinnen für Leiste)</strong>
        <button id="btn-close-more" class="btn btn-sm btn-ghost" type="button">Schließen</button>
      </div>
      ${sectionsHtml}
    </div>
  `;
}

async function navigate(moduleId, opts = {}) {
  closeMoreSheet();
  const mod = registry.get(moduleId) || registry.get('live');
  if (!mod) return;

  if (typeof currentUnmount === 'function') {
    try { currentUnmount(); } catch {}
    currentUnmount = null;
  }

  currentModuleId = mod.id;
  if (location.hash !== `#${mod.id}`) {
    history.replaceState(null, '', `#${mod.id}`);
  }

  const mainEl = document.getElementById('app-main');
  mainEl.innerHTML = '';
  currentUnmount = await mod.mount(mainEl, { ...opts, navigate });

  updateNavActiveState();
}

function updateNavActiveState() {
  const pinnedIds = new Set(getEffectivePinnedModules().map((m) => m.id));
  document.querySelectorAll('.nav-item[data-mod]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mod === currentModuleId);
  });
  const moreBtn = document.getElementById('btn-nav-more');
  if (moreBtn) {
    moreBtn.classList.toggle('active', moreSheetOpen || (!pinnedIds.has(currentModuleId) && currentModuleId !== 'settings'));
  }
  document.getElementById('btn-settings')?.classList.toggle('active', currentModuleId === 'settings');
}

let navClickBound = false;
function renderNav() {
  const nav = document.getElementById('app-nav');
  if (!nav) return;
  const primary = getEffectivePinnedModules();
  nav.innerHTML = `
    ${primary.map((m) => `
      <button class="nav-item ${m.id === currentModuleId ? 'active' : ''}" data-mod="${esc(m.id)}" type="button">
        <span class="nav-icon" aria-hidden="true">${m.icon}</span>
        <span>${esc(m.shortTitle || m.title)}</span>
      </button>
    `).join('')}
    <button id="btn-nav-more" class="nav-item" type="button" aria-haspopup="dialog" aria-expanded="${moreSheetOpen ? 'true' : 'false'}">
      <span class="nav-icon" aria-hidden="true">⋯</span>
      <span>Mehr</span>
    </button>
  `;

  if (!navClickBound) {
    navClickBound = true;
    nav.addEventListener('click', (e) => {
      if (e.target.closest('#btn-nav-more')) {
        if (moreSheetOpen) closeMoreSheet();
        else openMoreSheet();
        return;
      }
      const btn = e.target.closest('[data-mod]');
      if (!btn) return;
      navigate(btn.dataset.mod);
    });
  }
  updateNavActiveState();
}

function updatePersonButtons() {
  const active = appState.activePersonId;
  document.querySelectorAll('.person-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.person === active);
    btn.setAttribute('aria-pressed', btn.dataset.person === active ? 'true' : 'false');
  });
}

async function updateStatusBanner() {
  const banner = document.getElementById('status-banner');
  const text = document.getElementById('status-banner-text');
  const action = document.getElementById('status-banner-action');
  if (!banner || !text || !action) return;

  const queue = await listAiQueue();
  if (queue.length > 0 && navigator.onLine) {
    banner.classList.remove('hidden');
    text.textContent = `${queue.length} KI-Anfrage(n) aus Offline-Modus warten.`;
    action.textContent = 'Jetzt senden';
    action.onclick = async () => {
      const res = await aiClient.flushQueue();
      showToast(`Warteschlange gesendet: ${res.sent}/${res.total}`, 'ok');
      updateStatusBanner();
    };
    return;
  }

  if (appState.isBackupOverdue()) {
    banner.classList.remove('hidden');
    text.textContent = `Letztes Backup ist ${appState.daysSinceLastExport()} Tage alt.`;
    action.textContent = 'ZIP sichern';
    action.onclick = async () => {
      await exportPersonZip(appState.activePersonId);
      updateStatusBanner();
    };
    return;
  }

  banner.classList.add('hidden');
}

async function boot() {
  await appState.init();

  const savedPinned = await kvGet('ui:pinnedNav', null);
  if (Array.isArray(savedPinned) && savedPinned.length > 0) {
    pinnedNavIds = savedPinned;
  }

  renderNav();
  updatePersonButtons();

  // Person switch
  document.querySelectorAll('.person-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await appState.setActivePerson(btn.dataset.person);
      updatePersonButtons();
      showToast(`Aktive Person: ${appState.person.name}`, 'info', 1800);
    });
  });

  document.getElementById('btn-settings')?.addEventListener('click', () => {
    navigate(currentModuleId === 'settings' ? 'live' : 'settings');
  });

  window.addEventListener('hashchange', () => {
    const target = location.hash.replace(/^#/, '');
    if (target && target !== currentModuleId && registry.get(target)) {
      navigate(target);
    }
  });

  // Mic status dot
  audioEngine.onStatus(({ running }) => {
    document.getElementById('mic-dot')?.classList.toggle('mic-on', running);
  });

  // Online queue auto-check
  window.addEventListener('online', () => {
    showToast('Wieder online.', 'ok', 2000);
    updateStatusBanner();
  });

  // Initial route from hash or default to live
  const hashMod = location.hash.replace(/^#/, '');
  const startMod = registry.get(hashMod) ? hashMod : 'live';
  await navigate(startMod);
  await updateStatusBanner();

  // Register Service Worker for offline PWA capability
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

// Expose minimal test/debug handle on window (no secrets)
window.__HOERLABOR__ = {
  navigate,
  openMoreSheet,
  closeMoreSheet,
  appState,
  audioEngine,
  registry,
  aiClient,
};

boot().catch((err) => {
  console.error('Boot error:', err);
  const main = document.getElementById('app-main');
  if (main) main.innerHTML = `<div class="card">Startfehler: ${esc(err.message)}</div>`;
});
