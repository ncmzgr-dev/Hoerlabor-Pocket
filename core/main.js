// Application bootstrap: registers all modules, mounts active tab, manages header,
// person switch, offline/backup banners, and service worker registration.

import { appState } from './state.js';
import { registry } from './registry.js';
import { audioEngine } from './audio/engine.js';
import { listAiQueue } from './storage.js';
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
  settingsModule,
].forEach((m) => registry.register(m));

let currentModuleId = 'live';
let currentUnmount = null;

async function navigate(moduleId, opts = {}) {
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

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mod === mod.id);
  });
  document.getElementById('btn-settings')?.classList.toggle('active', mod.id === 'settings');
}

function renderNav() {
  const nav = document.getElementById('app-nav');
  const mods = registry.list().filter((m) => !m.hiddenFromNav);
  nav.innerHTML = mods.map((m) => `
    <button class="nav-item ${m.id === currentModuleId ? 'active' : ''}" data-mod="${esc(m.id)}" type="button">
      <span class="nav-icon" aria-hidden="true">${m.icon}</span>
      <span>${esc(m.shortTitle || m.title)}</span>
    </button>
  `).join('');

  nav.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mod]');
    if (!btn) return;
    navigate(btn.dataset.mod);
  });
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

  // Mic status dot
  audioEngine.onStatus(({ running }) => {
    document.getElementById('mic-dot')?.classList.toggle('mic-on', running);
  });

  // Online queue auto-check
  window.addEventListener('online', () => {
    showToast('Wieder online.', 'ok', 2000);
    updateStatusBanner();
  });

  // Initial route from hash or default to timer/live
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
