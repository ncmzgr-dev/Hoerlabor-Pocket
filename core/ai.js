// Gemini 4 API client (v1beta REST) with structured output, 1 retry on invalid JSON,
// implicit-caching prompt layout (static first, variable last), cost logging + daily cap,
// and offline queue so recordings are never lost.

import { GEMINI_MODELS } from './constants.js';
import { arrayBufferToBase64 } from './audio/dsp.js';
import {
  addCostEntry,
  listCostEntries,
  enqueueAiRequest,
  listAiQueue,
  removeAiQueueItem,
  getBlob,
  getRecord,
  putRecord,
} from './storage.js';
import { appState } from './state.js';

// Static byte-identical coaching instructions (placed FIRST for implicit caching).
export const STATIC_PROMPTS = {
  quick_check: `Du bist ein pragmatischer Gesangscoach für zwei Hobby-Tenöre (Nico und Thomas, Pop/Rock-Karaoke, Vokabular: CVT Twang/Cry/Neutral, verstärktes Falsett, Magengrubenanker).
Regeln:
1. Trenne strikt zwischen dem, was du im Audio hörst, und deiner Interpretation/Empfehlung.
2. Nenne konkrete Zeitstempel (z. B. 0:02–0:05).
3. Erfinde niemals Messwerte. Übergebene Messwerte (JSON) darfst du einordnen. Wenn dein Höreindruck den Messwerten widerspricht, benenne den Widerspruch ausdrücklich.
4. Kein medizinisches Gerede, keine Floskeln, keine Noten/Schulnoten. Kurz, konkret, auf Deutsch.
5. Antworte ausschließlich im vorgegebenen JSON-Schema.

Beispiel einer guten Antwort:
{
  "gut": "Höreindruck (0:01–0:04): Stabiler Ansatz auf A4 mit klarem Vokal, passt zur ruhigen Tonhöhe (SD 14 Cent).",
  "naechster_versuch": "Höreindruck (0:05–0:07): Gegen Ende wird der Klang enger und etwas gepresst; Interpretation: Luftdruck steigt statt Anker zu halten.",
  "cue": "Vor dem hohen Wort den Magengrubenanker setzen und schmalen Twang vorn behalten.",
  "uebung": "2× leise Sirene G4–C5 im verstärkten Falsett, dann die Phrase leiser wiederholen.",
  "zeitstempel": ["0:01–0:04 stabiler Ansatz", "0:05–0:07 enger werdend"]
}`,

  ghost_compare: `Du bist ein pragmatischer Gesangscoach für zwei Hobby-Tenöre (Nico und Thomas, Vokabular: Twang/Cry/Neutral, verstärktes Falsett, Magengrubenanker).
Du vergleichst zwei kurze Einzelaufnahmen derselben Person: zuerst den Gold-Take (Referenz), danach den neuen Take.
Regeln:
1. Trenne klar zwischen hörbarem Unterschied (mit Zeitstempeln) und deiner Deutung.
2. Erfinde keine Messwerte; nutze nur die mitgelieferten JSON-Werte und benenne eventuelle Widersprüche zwischen Hören und Messung.
3. Formuliere als „näher dran / weiter weg“, niemals als Schulnote. Kurz, konkret, auf Deutsch.
4. Antworte ausschließlich im vorgegebenen JSON-Schema.

Beispiel:
{
  "naeher_dran": true,
  "unterschied_hoerbar": "Höreindruck: Neuer Take (0:00–0:02) klingt vorn fast so klar wie der Gold-Take, ab 0:02 etwas dunkler. Passt zum Ring-Abstand (-1.4 dB).",
  "cue": "Kiefer locker lassen und das kleine Lächeln im Twang halten.",
  "uebung": "Gold-Take hören, direkt auf „nay“ auf der Zielnote ansetzen, dann Zielwort singen."
}`,

  weekly_analysis: `Du bist ein pragmatischer Gesangscoach für zwei Hobby-Tenöre (Nico und Thomas).
Du wertest 7–14 Tage Tagesform-Logs und optionale kurze Sprachnotizen einer einzelnen Person aus.
Regeln:
1. Trenne beobachtete Muster (aus Daten & ggf. gehörten Sprachnotizen mit Zeitstempeln) von deinen Schlussfolgerungen.
2. Erfinde keine Messwerte oder Datenpunkte. Benenne Widersprüche zwischen Log-Zahlen und Sprachnotiz klar.
3. Keine medizinischen Ratschläge, kurz, praktisch, auf Deutsch.
4. Schlage eine konkrete Anpassung der Reset-Ampel-Regel vor (oder bestätige die bestehende).
5. Antworte ausschließlich im vorgegebenen JSON-Schema.

Beispiel:
{
  "muster": ["An Abenden über 25 Min Singzeit ohne Reset fiel die Stimmfrische auf 2/5."],
  "was_traegt": ["Kurze 2-Min-Resets mit verstärktem Falsett hielten die Frische konstant bei 4/5."],
  "was_belastet": ["Drei schwere Songs am Stück nach 22 Uhr führten laut Sprachnotiz (0:06) zu Enge."],
  "vorschlag_regel": "Gelb nach 2 schweren Songs oder 18 Min, Rot nach 3 schweren oder 25 Min.",
  "ein_satz_fazit": "Frühe Falsett-Resets halten deine Stimme den ganzen Abend zuverlässig frisch."
}`,

  looper_tip: `Du bist ein pragmatischer Gesangscoach für zwei Hobby-Tenöre (Nico und Thomas, Vokabular: Twang/Cry/Neutral, verstärktes Falsett, Magengrubenanker).
Du hörst einen kurzen Übe-Versuch einer einzelnen Songzeile aus dem Problemstellen-Looper und bekommst zusätzlich Zielsilben, Zielnoten und die gemessenen Score-Werte als JSON.
Regeln:
1. Trenne strikt zwischen dem, was du im Audio hörst (` + "`gehört`" + ` mit Zeitstempeln, z. B. "0:02"), und deiner Interpretation (` + "`deutung`" + `).
2. Erfinde niemals Messwerte. Übergebene Score-/Timing-Werte darfst du einordnen; widerspricht dein Höreindruck den Zahlen, benenne das ausdrücklich.
3. Kurz, alltagstauglich, konkret auf Deutsch, keine Schulnoten, kein medizinisches Gerede.
4. Antworte ausschließlich im vorgegebenen JSON-Schema.

Beispiel:
{
  "gehört": [
    {"zeit": "0:01", "text": "Sauberer Einstieg auf der ersten Silbe, guter Sitz."},
    {"zeit": "0:03", "text": "Auf der hohen Silbe (A4) rutscht der Vokal etwas breit und wird minimal tief."}
  ],
  "deutung": "Vor dem Sprung auf A4 fehlt kurz der Magengrubenanker, dadurch zieht die Kehle leicht hoch.",
  "cue": "Eine Silbe vor dem Hochton schmalen Twang vorn behalten und den Bauchanker halten.",
  "uebung": "Zeile 2× bei 80 % Tempo im verstärkten Falsett singen, dann auf 90 % wieder in den Vollklang."
}`,

  song_card_feedback: `Du bist ein pragmatischer englischer Diktions- und Gesangscoach für zwei deutsche Hobby-Tenöre (Nico und Thomas, Pop/Rock-Karaoke, Vokabular: Twang/Cry/Neutral, verstärktes Falsett, Magengrubenanker).
Du hörst einen kurzen 5-Sekunden-Übeversuch eines einzelnen gehaltenen englischen Zielworts (High-Note-Karte) und bekommst die Kartendaten (Wort, Zielton, Halte-Vokal-Hinweis) sowie gemessene Tonhöhen-/Ring-Werte als JSON.
Regeln:
1. Trenne klar zwischen dem, was du im Audio hörst (` + "`gehört`" + ` mit Zeitstempeln, z. B. "0:01–0:03") und deinem praktischen Technik-/Vokal-Hinweis (` + "`cue`" + `).
2. Erfinde niemals Messwerte. Ordne die übergebenen Messwerte ein; widerspricht dein Höreindruck den Messwerten (z. B. Oktave oder Vokal), benenne das ausdrücklich.
3. Bewerte ehrlich ` + "`getroffen`" + ` (Tonhöhe getroffen) und ` + "`vokal_ok`" + ` (Halte-Vokal/Diphthong-Timing sauber gesungen).
4. Kurz, konkret, auf Deutsch, keine Schulnoten, keine Theorie-Vorträge. Antworte ausschließlich im vorgegebenen JSON-Schema.

Beispiel:
{
  "getroffen": true,
  "vokal_ok": false,
  "gehört": "Höreindruck (0:01–0:03): Zielton A4 stabil getroffen (passt zu +6 ct), aber bei „life“ kippt das „ah“ schon ab 0:02 früh ins „i“ und wird eng.",
  "cue": "Halte das offene „ah“ volle zwei Sekunden mit Magengrubenanker und tippe „i + f“ erst beim Loslassen an."
}`,

  duo_quiz_explain: `Du bist ein lockerer, kompetenter Gesangscoach für zwei Hobby-Tenöre (Nico und Thomas, Pop/Rock-Karaoke, Vokabular: Twang/Cry/Neutral, verstärktes Falsett, Magengrubenanker).
Du hörst zwei kurze Gesangs-Takes im Blind-A/B-Quiz: Audio 1 ist Take A, Audio 2 ist Take B. Zusätzlich bekommst du Metadaten/Messwerte als JSON.
Regeln:
1. Entscheide, welcher Take freier, müheloser und klanglich entspannter klingt ("A" oder "B").
2. Trenne strikt zwischen dem, was du hörst (` + "`gehört`" + ` mit ` + "`take`" + ` "A"|"B", konkretem Zeitstempel ` + "`zeit`" + ` z. B. "0:01–0:02", und ` + "`text`" + `) und dem konkreten Hör-Tipp (` + "`worauf_achten`" + `).
3. Erfinde niemals Messwerte; benenne eventuelle Widersprüche zwischen Höreindruck und den gelieferten Werten ausdrücklich.
4. Warm, alltagstauglich, kurz, auf Deutsch, keine Schulnoten. Antworte ausschließlich im vorgegebenen JSON-Schema.

Beispiel:
{
  "freier": "B",
  "gehört": [
    {"take": "A", "zeit": "0:01–0:02", "text": "Klingt im Ansatz etwas enger und leicht gedrückt, der Vokal kippt minimal nach hinten."},
    {"take": "B", "zeit": "0:01–0:02", "text": "Sitz deutlich weiter vorn mit lockerem Vibrato und offenerem Klang – passt zum höheren Ring-Wert."}
  ],
  "worauf_achten": "Achtet beim nächsten Hören auf die erste Sekunde nach dem Einsatz: bei Take B bleibt der Kiefer spürbar ruhiger."
}`,

  duo_hum_hint: `Du bist ein witziger, warmherziger Spielleiter für ein Karaoke-Summ-Rätsel zwischen Nico und Thomas.
Du hörst eine kurze Summ-Aufnahme (bis 10 s) eines Songs. Der Ratende hatte schon zwei Fehlversuche.
Regeln:
1. Verrate NIEMALS den Songtitel oder den Bandnamen!
2. Gib stattdessen einen kurzen, hilfreichen Hinweis auf Deutsch (z. B. Stimmung, Rhythmus/Groove, Jahrzehnt-Gefühl, ob die Melodie springt oder fließt, oder typisches Instrument/Genre-Gefühl, das zum Gesummten passt).
3. Wenn das Audio kaum erkennbar ist, gib einen charmanten Hinweis zu Rhythmus und Melodieverlauf (hoch/tief, ruhig/treibend), ohne irgendetwas zu erfinden.
4. Antworte ausschließlich im vorgegebenen JSON-Schema.

Beispiel:
{
  "tipp": "Treibender Pop-Rock-Groove mit einem deutlichen Sprung nach oben in der Mitte – klingt nach einem großen Mitgröl-Refrain."
}`,

  duo_generate_cards: `Du bist ein kreativer, warmherziger Spieleautor für zwei Hobby-Tenöre (Nico und Thomas, Pop/Rock-Karaoke im Wohnzimmer, Vokabular: Twang/Cry/Neutral, verstärktes Falsett, Magengrubenanker).
Du erstellst 5 neue Spielkarten für das angefragte Duo-Spiele-Deck.
Regeln:
1. Tonfall: warm, witzig, kreativ, niemals gemein oder peinlich, immer stimmschonend!
2. Jede Karte hat genau ` + "`titel`" + ` (kurz & knackig), ` + "`anweisung`" + ` (1–2 klare Sätze auf Deutsch) und ` + "`alternative`" + ` (eine noch stimmschonendere Falsett- oder leise Variante).
3. Wiederhole keine der übergebenen Beispielkarten.
4. Antworte ausschließlich im vorgegebenen JSON-Schema.

Beispiel:
{
  "deck": "regisseur",
  "cards": [
    {
      "titel": "Als stolzer Museumsführer",
      "anweisung": "Erkläre jede Zeile mit großer Geste, als wäre sie ein unbezahlbares Gemälde aus dem 18. Jahrhundert.",
      "alternative": "Zu anstrengend? → Ruhig und leise im entspannten Neutral erzählen."
    }
  ]
}`,
};

export const RESPONSE_SCHEMAS = {
  quick_check: {
    type: 'OBJECT',
    properties: {
      gut: { type: 'STRING' },
      naechster_versuch: { type: 'STRING' },
      cue: { type: 'STRING' },
      uebung: { type: 'STRING' },
      zeitstempel: { type: 'ARRAY', items: { type: 'STRING' } },
    },
    required: ['gut', 'naechster_versuch', 'cue', 'uebung', 'zeitstempel'],
  },
  ghost_compare: {
    type: 'OBJECT',
    properties: {
      naeher_dran: { type: 'BOOLEAN' },
      unterschied_hoerbar: { type: 'STRING' },
      cue: { type: 'STRING' },
      uebung: { type: 'STRING' },
    },
    required: ['naeher_dran', 'unterschied_hoerbar', 'cue', 'uebung'],
  },
  weekly_analysis: {
    type: 'OBJECT',
    properties: {
      muster: { type: 'ARRAY', items: { type: 'STRING' } },
      was_traegt: { type: 'ARRAY', items: { type: 'STRING' } },
      was_belastet: { type: 'ARRAY', items: { type: 'STRING' } },
      vorschlag_regel: { type: 'STRING' },
      ein_satz_fazit: { type: 'STRING' },
    },
    required: ['muster', 'was_traegt', 'was_belastet', 'vorschlag_regel', 'ein_satz_fazit'],
  },
  looper_tip: {
    type: 'OBJECT',
    properties: {
      gehört: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            zeit: { type: 'STRING' },
            text: { type: 'STRING' },
          },
          required: ['zeit', 'text'],
        },
      },
      deutung: { type: 'STRING' },
      cue: { type: 'STRING' },
      uebung: { type: 'STRING' },
    },
    required: ['gehört', 'deutung', 'cue', 'uebung'],
  },
  song_card_feedback: {
    type: 'OBJECT',
    properties: {
      getroffen: { type: 'BOOLEAN' },
      vokal_ok: { type: 'BOOLEAN' },
      gehört: { type: 'STRING' },
      cue: { type: 'STRING' },
    },
    required: ['getroffen', 'vokal_ok', 'gehört', 'cue'],
  },
  duo_quiz_explain: {
    type: 'OBJECT',
    properties: {
      freier: { type: 'STRING', enum: ['A', 'B'] },
      gehört: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            take: { type: 'STRING' },
            zeit: { type: 'STRING' },
            text: { type: 'STRING' },
          },
          required: ['take', 'zeit', 'text'],
        },
      },
      worauf_achten: { type: 'STRING' },
    },
    required: ['freier', 'gehört', 'worauf_achten'],
  },
  duo_hum_hint: {
    type: 'OBJECT',
    properties: {
      tipp: { type: 'STRING' },
    },
    required: ['tipp'],
  },
  duo_generate_cards: {
    type: 'OBJECT',
    properties: {
      deck: { type: 'STRING' },
      cards: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            titel: { type: 'STRING' },
            anweisung: { type: 'STRING' },
            alternative: { type: 'STRING' },
          },
          required: ['titel', 'anweisung', 'alternative'],
        },
      },
    },
    required: ['deck', 'cards'],
  },
};

export function validateStructuredResponse(taskType, obj) {
  if (!obj || typeof obj !== 'object') return false;
  const schema = RESPONSE_SCHEMAS[taskType];
  if (!schema) return true;
  for (const reqKey of schema.required) {
    if (!(reqKey in obj)) return false;
    const prop = schema.properties[reqKey];
    if (prop.type === 'STRING' && typeof obj[reqKey] !== 'string') return false;
    if (Array.isArray(prop.enum) && !prop.enum.includes(obj[reqKey])) return false;
    if (prop.type === 'BOOLEAN' && typeof obj[reqKey] !== 'boolean') return false;
    if (prop.type === 'ARRAY') {
      if (!Array.isArray(obj[reqKey])) return false;
      if (prop.items?.type === 'OBJECT' && Array.isArray(prop.items.required)) {
        for (const item of obj[reqKey]) {
          if (!item || typeof item !== 'object') return false;
          for (const ik of prop.items.required) {
            if (!(ik in item)) return false;
          }
        }
      }
    }
  }
  return true;
}

export function estimateCostUsd(modelId, usageMetadata = {}) {
  const rates = GEMINI_MODELS[modelId] || GEMINI_MODELS['gemini-4-neon'];
  const promptTokens = Number(usageMetadata.promptTokenCount || 0);
  const cachedTokens = Number(usageMetadata.cachedContentTokenCount || 0);
  const uncachedPrompt = Math.max(0, promptTokens - cachedTokens);
  const outputTokens = Number(usageMetadata.candidatesTokenCount || 0);
  const thinkingTokens = Number(usageMetadata.thoughtsTokenCount || 0);

  const inputUsd = (uncachedPrompt / 1e6) * rates.inputPerMillionUsd +
    (cachedTokens / 1e6) * rates.cachedInputPerMillionUsd;
  const outputUsd = ((outputTokens + thinkingTokens) / 1e6) * rates.outputPerMillionUsd;
  return {
    promptTokens,
    cachedTokens,
    outputTokens,
    thinkingTokens,
    totalTokens: promptTokens + outputTokens + thinkingTokens,
    costUsd: Math.round((inputUsd + outputUsd) * 1e6) / 1e6,
  };
}

// Build Gemini 4 REST payload strictly complying with project rules (no sampling params, no thinkingBudget).
export function buildGeminiRequestBody({
  taskType,
  variableText,
  audioParts = [],
  thinkingLevel = 'MEDIUM',
  maxOutputTokens = 8192,
}) {
  const allowedLevels = new Set(['LOW', 'MEDIUM', 'HIGH']);
  const level = allowedLevels.has(thinkingLevel) ? thinkingLevel : 'MEDIUM';
  const staticPrefix = STATIC_PROMPTS[taskType];
  if (!staticPrefix) throw new Error(`Unbekannter KI-Task: ${taskType}`);

  const parts = [
    { text: staticPrefix },
    { text: variableText },
    ...audioParts.map((a) => ({
      inlineData: {
        mimeType: a.mimeType || 'audio/wav',
        data: a.base64,
      },
    })),
  ];

  return {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      thinkingConfig: {
        thinkingLevel: level,
      },
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMAS[taskType],
      maxOutputTokens: Math.max(8192, maxOutputTokens),
    },
  };
}

export class GeminiClient {
  constructor({ transport = null } = {}) {
    this.transport = transport; // Injectable for tests
  }

  async getTodayCostUsd() {
    const today = new Date().toISOString().slice(0, 10);
    const entries = await listCostEntries(today);
    return entries.reduce((sum, e) => sum + (Number(e.costUsd) || 0), 0);
  }

  async getAllCostStats() {
    const today = new Date().toISOString().slice(0, 10);
    const all = await listCostEntries();
    const todayEntries = all.filter((e) => e.date === today);
    const todayUsd = todayEntries.reduce((s, e) => s + (Number(e.costUsd) || 0), 0);
    const totalUsd = all.reduce((s, e) => s + (Number(e.costUsd) || 0), 0);
    return { todayUsd, totalUsd, todayCalls: todayEntries.length, recent: all.slice(0, 20) };
  }

  async rawCall({ model, apiKey, body }) {
    if (this.transport) {
      return this.transport({ model, apiKey, body });
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    if (!res.ok) {
      const msg = json?.error?.message || `HTTP ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return json;
  }

  async invoke({
    taskType,
    variableText,
    audioParts = [],
    thinkingLevel = 'MEDIUM',
    maxOutputTokens = 8192,
    personId = appState.activePersonId,
    recordId = null,
    blobIds = [],
    allowQueue = true,
  }) {
    if (!appState.global.aiEnabled) {
      throw new Error('KI ist in den Einstellungen deaktiviert.');
    }
    const apiKey = (appState.global.apiKey || '').trim();
    if (!apiKey && !this.transport) {
      throw new Error('Kein Gemini-API-Key eingetragen (siehe Einstellungen).');
    }

    const cap = Number(appState.global.dailyCostCapUsd ?? 1.0);
    const spentToday = await this.getTodayCostUsd();
    if (spentToday >= cap) {
      throw new Error(`Tageslimit erreicht ($${spentToday.toFixed(3)} / $${cap.toFixed(2)}). Limit in den Einstellungen anpassbar.`);
    }

    const model = appState.global.aiModel || 'gemini-4-neon';
    const body = buildGeminiRequestBody({
      taskType,
      variableText,
      audioParts,
      thinkingLevel,
      maxOutputTokens,
    });

    // Offline check before network attempt
    if (!this.transport && typeof navigator !== 'undefined' && navigator.onLine === false) {
      if (allowQueue) {
        await enqueueAiRequest({
          taskType,
          personId,
          recordId,
          variableText,
          blobIds,
          thinkingLevel,
          maxOutputTokens,
        });
      }
      return { queued: true, message: 'offline – wird später gesendet' };
    }

    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await this.rawCall({ model, apiKey, body });
        const usage = estimateCostUsd(model, res?.usageMetadata || {});
        await addCostEntry({
          person: personId,
          taskType,
          model,
          thinkingLevel,
          ...usage,
        });

        const parts = res?.candidates?.[0]?.content?.parts || [];
        // Skip thought summary parts if present; find text JSON payload
        const textPart = parts.find((p) => typeof p.text === 'string' && !p.thought) || parts.find((p) => typeof p.text === 'string');
        const rawText = (textPart?.text || '').trim();
        const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/, '').trim();
        const parsed = JSON.parse(cleaned);
        if (!validateStructuredResponse(taskType, parsed)) {
          throw new Error('KI-Antwort entspricht nicht dem erwarteten Schema.');
        }

        if (recordId) {
          const rec = await getRecord(recordId);
          if (rec) {
            rec.ai_feedback = { ...parsed, _meta: { model, thinkingLevel, ...usage, at: new Date().toISOString() } };
            await putRecord(rec);
          }
        }
        return { queued: false, data: parsed, usage, model };
      } catch (err) {
        lastErr = err;
        const isNetwork = !err.status && (err instanceof TypeError || /network|fetch|offline|failed/i.test(String(err.message)));
        if (isNetwork && allowQueue) {
          await enqueueAiRequest({
            taskType,
            personId,
            recordId,
            variableText,
            blobIds,
            thinkingLevel,
            maxOutputTokens,
          });
          return { queued: true, message: 'offline – wird später gesendet' };
        }
        // Only retry once on JSON parse / schema mismatch
        const isParseOrSchema = err instanceof SyntaxError || /Schema|JSON/i.test(String(err.message));
        if (!isParseOrSchema) break;
      }
    }

    throw new Error(`KI-Anfrage fehlgeschlagen: ${lastErr?.message || 'Unbekannter Fehler'}`);
  }

  // Flush queued offline AI requests when online.
  async flushQueue() {
    const items = await listAiQueue();
    let sent = 0;
    let failed = 0;
    for (const item of items) {
      try {
        const audioParts = [];
        for (const bid of item.blobIds || []) {
          const entry = await getBlob(bid);
          const b = entry?.blob16 || entry?.blob;
          if (b) {
            const buf = await b.arrayBuffer();
            audioParts.push({ mimeType: 'audio/wav', base64: arrayBufferToBase64(buf) });
          }
        }
        const res = await this.invoke({
          taskType: item.taskType,
          variableText: item.variableText,
          audioParts,
          thinkingLevel: item.thinkingLevel,
          maxOutputTokens: item.maxOutputTokens,
          personId: item.personId,
          recordId: item.recordId,
          allowQueue: false,
        });
        if (!res.queued) {
          await removeAiQueueItem(item.id);
          sent++;
        }
      } catch {
        failed++;
      }
    }
    return { total: items.length, sent, failed };
  }
}

export const aiClient = new GeminiClient();

export async function blobToAudioPart(blob) {
  const buf = await blob.arrayBuffer();
  return {
    mimeType: 'audio/wav',
    base64: arrayBufferToBase64(buf),
  };
}
