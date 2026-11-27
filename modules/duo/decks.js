// Deck loader, local customization store (kv: duo:custom_decks), and export/import helpers.

import { kvGet, kvSet, cryptoId } from '../../core/storage.js';
import { appState } from '../../core/state.js';
import { DECK_IDS, validateDuoDecksPackage } from './logic.js';

export const DECK_META = {
  roulette: { id: 'roulette', title: 'Technik-Roulette', icon: '🎰', hint: 'Geheime Stimm-Modi & Genres' },
  regisseur: { id: 'regisseur', title: 'Sofa-Regisseur', icon: '🎬', hint: 'Emotion, Charakter & Szene' },
  joker: { id: 'joker', title: 'Regie-Joker', icon: '🃏', hint: '1× pro Person pro Abend' },
  bingo: { id: 'bingo', title: 'Abend-Bingo Pool', icon: '🎯', hint: 'Pool für das 3×3 Co-op-Bingo' },
  pausen: { id: 'pausen', title: 'Pausen-Spiele', icon: '🧘', hint: '2–3 Min stimmschonende Resets' },
};

const builtinCache = new Map();

async function fetchBuiltinDeck(deckId) {
  if (builtinCache.has(deckId)) return structuredClone(builtinCache.get(deckId));
  try {
    const res = await fetch(`./data/decks/${deckId}.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const cards = Array.isArray(json.cards) ? json.cards : [];
    builtinCache.set(deckId, cards);
    return structuredClone(cards);
  } catch {
    return [];
  }
}

export async function getCustomDecksState() {
  const raw = await kvGet('duo:custom_decks', null);
  if (!raw || typeof raw !== 'object') return {};
  return raw;
}

async function saveCustomDecksState(state) {
  await kvSet('duo:custom_decks', state);
  appState.emit('data:change', { kind: 'duo_decks' });
}

// Merge built-in JSON deck with user edits, additions, and disabled flags.
export async function loadDeck(deckId) {
  if (!DECK_IDS.includes(deckId)) return [];
  const base = await fetchBuiltinDeck(deckId);
  const customAll = await getCustomDecksState();
  const custom = customAll[deckId] || { overrides: {}, added: [], disabledIds: [] };
  const disabledSet = new Set(custom.disabledIds || []);

  const merged = base.map((c) => {
    const ov = custom.overrides?.[c.id];
    const next = ov ? { ...c, ...ov, id: c.id } : { ...c };
    next.disabled = disabledSet.has(c.id);
    next.isBuiltin = true;
    return next;
  });

  for (const extra of custom.added || []) {
    if (!extra || !extra.id) continue;
    merged.push({
      ...extra,
      disabled: disabledSet.has(extra.id),
      isBuiltin: false,
    });
  }
  return merged;
}

export async function loadAllDecks() {
  const out = {};
  for (const id of DECK_IDS) {
    out[id] = await loadDeck(id);
  }
  return out;
}

export async function addCardToDeck(deckId, cardInput) {
  const customAll = await getCustomDecksState();
  const cur = customAll[deckId] || { overrides: {}, added: [], disabledIds: [] };
  const card = {
    id: cardInput.id || `${deckId.slice(0, 3)}_usr_${cryptoId()}`,
    titel: String(cardInput.titel || '').trim(),
    anweisung: String(cardInput.anweisung || '').trim(),
    alternative: String(cardInput.alternative || '').trim(),
    ...(cardInput.modus_tag ? { modus_tag: String(cardInput.modus_tag).trim() } : {}),
    ...(cardInput.autoEvent ? { autoEvent: String(cardInput.autoEvent).trim() } : {}),
    ...(cardInput.dauer_sek ? { dauer_sek: Number(cardInput.dauer_sek) || 90 } : {}),
    ...(cardInput.useQuietMeter ? { useQuietMeter: true } : {}),
  };
  if (!card.titel) throw new Error('Kartentitel fehlt.');
  cur.added = [...(cur.added || []), card];
  customAll[deckId] = cur;
  await saveCustomDecksState(customAll);
  return card;
}

export async function updateCardInDeck(deckId, cardId, patch) {
  const customAll = await getCustomDecksState();
  const cur = customAll[deckId] || { overrides: {}, added: [], disabledIds: [] };
  const addedIdx = (cur.added || []).findIndex((c) => c.id === cardId);
  if (addedIdx >= 0) {
    cur.added[addedIdx] = { ...cur.added[addedIdx], ...patch, id: cardId };
  } else {
    cur.overrides = { ...(cur.overrides || {}), [cardId]: { ...(cur.overrides?.[cardId] || {}), ...patch } };
  }
  customAll[deckId] = cur;
  await saveCustomDecksState(customAll);
}

export async function toggleCardDisabled(deckId, cardId) {
  const customAll = await getCustomDecksState();
  const cur = customAll[deckId] || { overrides: {}, added: [], disabledIds: [] };
  const set = new Set(cur.disabledIds || []);
  if (set.has(cardId)) set.delete(cardId);
  else set.add(cardId);
  cur.disabledIds = [...set];
  customAll[deckId] = cur;
  await saveCustomDecksState(customAll);
  return set.has(cardId);
}

export async function exportDeckBundleJson(deckId = null) {
  if (deckId && DECK_IDS.includes(deckId)) {
    const cards = await loadDeck(deckId);
    return {
      format: 'hoerlabor-duo-deck',
      version: 1,
      deck: deckId,
      title: DECK_META[deckId]?.title || deckId,
      exportedAt: new Date().toISOString(),
      cards: cards.map(({ isBuiltin, ...rest }) => rest),
    };
  }
  const all = await loadAllDecks();
  const decks = {};
  for (const id of DECK_IDS) {
    decks[id] = all[id].map(({ isBuiltin, ...rest }) => rest);
  }
  return {
    format: 'hoerlabor-duo-decks',
    version: 1,
    exportedAt: new Date().toISOString(),
    decks,
  };
}

// Import single deck or full deck bundle via Registry importer.
export async function importDuoDecksData(data) {
  if (!validateDuoDecksPackage(data)) {
    return { ok: false, kind: 'duo_decks', message: 'Ungültiges Duo-Spiele-Deck-Format.' };
  }

  const incomingByDeck = data.format === 'hoerlabor-duo-deck'
    ? { [data.deck]: data.cards }
    : data.decks;

  const customAll = await getCustomDecksState();
  let importedCount = 0;

  for (const [deckId, cards] of Object.entries(incomingByDeck || {})) {
    if (!DECK_IDS.includes(deckId) || !Array.isArray(cards)) continue;
    const base = await fetchBuiltinDeck(deckId);
    const baseIds = new Set(base.map((c) => c.id));
    const cur = customAll[deckId] || { overrides: {}, added: [], disabledIds: [] };
    const disabledSet = new Set(cur.disabledIds || []);
    const addedMap = new Map((cur.added || []).map((c) => [c.id, c]));

    for (const raw of cards) {
      if (!raw || !raw.titel) continue;
      const cid = raw.id || `${deckId.slice(0, 3)}_imp_${cryptoId()}`;
      const clean = {
        id: cid,
        titel: String(raw.titel).trim(),
        anweisung: String(raw.anweisung || '').trim(),
        alternative: String(raw.alternative || '').trim(),
        ...(raw.modus_tag ? { modus_tag: String(raw.modus_tag) } : {}),
        ...(raw.autoEvent ? { autoEvent: String(raw.autoEvent) } : {}),
        ...(raw.dauer_sek ? { dauer_sek: Number(raw.dauer_sek) } : {}),
        ...(raw.useQuietMeter ? { useQuietMeter: true } : {}),
      };

      if (baseIds.has(cid)) {
        cur.overrides = { ...(cur.overrides || {}), [cid]: clean };
      } else {
        addedMap.set(cid, clean);
      }
      if (raw.disabled) disabledSet.add(cid);
      else disabledSet.delete(cid);
      importedCount++;
    }

    cur.added = [...addedMap.values()];
    cur.disabledIds = [...disabledSet];
    customAll[deckId] = cur;
  }

  await saveCustomDecksState(customAll);
  return {
    ok: true,
    kind: 'duo_decks',
    message: `Duo-Deck importiert (${importedCount} Karten aktualisiert/hinzugefügt).`,
    count: importedCount,
  };
}
