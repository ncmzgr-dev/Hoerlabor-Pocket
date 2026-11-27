# Changelog – Hörlabor Pocket

## [1.2.0] – 2026-11-27 (Song-Karten: High Notes + Flow)

### Neu
- **Song-Karten-Modul (M-J, Gruppe „Song-Training“):**
  - Registry-Importer für `hoerlabor-songcards` v1 ZIP-/JSON-Pakete (`schemas/songcards.schema.json`); Re-Import aktualisiert Karten per `id` und behält den persönlichen Leitner-Fortschritt (`song_card_progress`).
  - 4 Ansichten: **Training** (Leitner-Light `neu` → `wackelt` → `sitzt`, Tagesziel-Fortschrittsring, Filter nach Modus/Vokal/Song/Eigene), **Songs** (Suche + alle High- & Flow-Karten eines Songs), **Vokale** (gruppiert nach `vokal_id` mit Direkt-Sprung in die 2D-Vokal-Map) und **Vor dem Song** (große Offline-Flow-Karten mit aktivem Wake Lock).
  - High-Note-Übe-Flow: großes Zielwort, Zeile mit markiertem Wort, Diktions-/Vokal-Hinweise (Halte-Vokal, Diphthong-Split, Konsonant, Tipp), `▶ Kontext` (2,5-s-Snippet), `🔊 Drone` auf Zielton, `🎙 Singen (5 s)` mit Live-Pitch-Punkt im ±30-Cent-Band + sofortiger Auto-Wiedergabe + Ergebnis (`getroffen ✓ / zu tief / zu hoch`) & Ring-Abstand zur Baseline.
  - Verknüpfungen: **⭐ Gold speichern** direkt in die passende Zelle der Vokal-Map, **🃏 Als A5-Challenge-Karte merken** in M-G und optionales **✨ KI-Feedback zum Versuch** (`song_card_feedback`, `MEDIUM`, `{getroffen, vokal_ok, gehört, cue}`).
  - Trainingsfortschritt wird über Registry-`exportTypes` im Personen-ZIP mitgesichert.
- **PC-Exporter (`Hoerlabor-PC\songkarten_bauen.cmd`):**
  - Automatische Song-Auswahl (`--auswahl <csv/xlsx>` → Oracle/QDJ-Historie → Englisch-Fallback), Transposition vor dem Range-Filter, Oktav-Plausibilitätsprüfung (inkl. sicherer Oktav-Korrektur nur im Export), wortweise Melisma-Zusammenführung (`~` & Leerzeichen am Silbenanfang/-ende), Top-High-Notes (≥ 0,40 s) & Top-30-Flow-Songs.
  - Resumierbare Gemini-4-Anreicherung (`MEDIUM`, 21-Vokal-Mapping, Cache unter `out/songkarten/cache/`, optionales `--batch`), lautheitsnormalisierte 2,5-s-Opus-Snippets (Vocal-Stem bevorzugt, sonst Mix) und `bericht_songkarten.md`.

### Geändert / Wartung
- `APP_VERSION` auf `1.2.0` und Service-Worker-Cache auf `hoerlabor-pocket-v3` angehoben.
- `vokalmap` unterstützt Direkt-Sprung auf eine bestimmte `(vowelId, pitchNote)`-Zelle.

---

## [1.1.0] – 2026-11-27 (Stufe 3: Problemstellen-Looper + Ausbau)

### Neu
- **Problemstellen-Looper (M-K, Gruppe „Song-Training“):**
  - Importiert `hoerlabor-loops` v1 ZIP-/JSON-Pakete vom PC-Packer (`Hoerlabor-PC`) inkl. automatischer Migration älterer `custom:loop_packages`-Einträge.
  - Bibliothek pro Song mit Fortschritts-Badges (Versuche, Bestwert, höchstes Tempo, **„sitzt ✓“**).
  - Pitch-treues Time-Stretching (70–100 % in 5-%-Schritten) per **WSOLA** (`core/audio/stretch.js`) mit In-Memory-Cache und sample-genauem Mix/Guide-Sync.
  - A–B-Bereichsregler, Einzähler (4 Klicks im Tempo), Mix↔Guide-Balance, Guide-Stummschaltung und „Guide stumm beim Aufnehmen“.
  - Karaoke-Silben-Highlight, Piano-Roll-Streifen (inkl. persönlichem Fokusbereich) und Live-Pitch-Punkt.
  - Durchgangs-Aufnahme mit Latenz-Ausgleich (`device:latencyMs`), Bewertung (Tonhöhen-Treffer ±50 Cent + Timing Ø in ms + Silben-Farbstreifen), Toggle **„Oktave egal“**, Verlauf (Bester + max. 5 letzte Versuche) und **Gold-Take-Verknüpfung** direkt in die Vokal-Map.
  - Optionaler **KI-Tipp** (`looper_tip`, `MEDIUM`, Gemini 4) mit strikter Trennung *Gehört* vs. *Deutung*.
- **Diagnose & Kalibrier-Assistent (`diagnose`, erreichbar über Einstellungen & „Mehr“ → System):**
  - Live-Systemstatus (Mikro-Filter, Sample-Rate, AudioContext-Latenz, Speicher/Persistenz, SW/Version, AI-Key ja/nein, Tageskosten) + „Diagnose kopieren“.
  - **5-Klick-Round-Trip-Latenztest** mit Onset-Erkennung → speichert `device:latencyMs` pro Gerät für den Looper.
  - Geführter **Ring-Kalibrier-Assistent** gegen den Desktop Warmup Trainer (5 s Messung auf Referenzton + Offset-Berechnung).
- **Gruppierte Navigation:** 5 anpinnbare Haupttabs + „Mehr“-Bottom-Sheet nach Gruppen (*Abend, Messen, Archiv, Song-Training, Spiele, System*).
- **Registry-basierte Export-/Import-Erweiterung:** Module melden eigene `exportTypes` und `importers` (JSON + ZIP); Alt-Exporte (v1.0.0) bleiben vollständig kompatibel.
- **PC-Werkzeug (`Hoerlabor-PC`):** UltraStar-Parser (Duette, `#RELATIVE`, Dezimalkomma-BPM, cp1252, Oktav-Prüfung), Opus/OGG-Cutter inkl. automatischer Stem-Erkennung (Melody Mania `Generated\Songs`), optionale KI-Flow-Tipps (`LOW`), lokale Web-UI (`looper_packen.cmd`, Port 8766) & CSV-Batch.

### Geändert / Wartung
- `APP_VERSION` auf `1.1.0` und Service-Worker-Cache auf `hoerlabor-pocket-v2` angehoben.
- `.nojekyll` für GitHub Pages hinzugefügt.
- E2E-Test-Harness (`tests/e2e/verify-all.mjs`, `npm run verify`) ins Repository aufgenommen.

---

## [1.0.0] – 2026-10 (Stufe 1 + 2)
- Erstveröffentlichung: Module M-A bis M-I, AudioWorklet-DSP, Drone, Vokal-Map + Ghost-Modus, Gemini-4-Client, Offline-PWA, ZIP-Export.
