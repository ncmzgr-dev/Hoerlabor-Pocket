# PLAN – Song-Karten (High Notes + Flow) (2026-11-27)

Datum: 2026-11-27  
Feature-Branch (Handy-Repo): `feature/songkarten`  
Zielversion: `1.2.0` (von `1.1.0`)  
KI-Kostenlimit für diesen Lauf: `$5.00` (Standardmodell `gemini-4-neon`)

---

## 1. Architekturüberblick

Die bestehende Zwei-Teile-Architektur (`Hoerlabor-PC` ↔ `Hoerlabor-Pocket` via ZIP über Google Drive `G:\Meine Ablage\Singen\Hoerlabor-Sync`) wird um **Song-Karten (High Notes + Flow)** erweitert:

1. **PC-Exporter (`C:\Users\Nico-\Documents\Hoerlabor-PC\`):**
   - Einstieg: `songkarten_bauen.cmd` → `python -m hoerlabor_pc.cli.songkarten_bauen` (bricht bei laufender `MelodyMania*.exe` vor schweren Audio-/AI-Schritten ab, außer `--force`).
   - Nutzt den bestehenden Parser `hoerlabor_pc/ultrastar.py` (unveränderte Tests grün halten) + neue Module:
     - `hoerlabor_pc/selection.py`: Song-Auswahl nach Priorität: (1) `--auswahl <csv/xlsx>` (Artist;Title; optional Mode/Favorit; `.xlsx` leichtgewichtig via Stdlib `zipfile`+XML), (2) Oracle/QDJ-Historie read-only aus `Melody Mania\queue_dj\stamm.txt` + `singartblaetter.txt` + `playlog.txt` (nach Spielhäufigkeit sortiert, inkl. Mode-Ableitung aus `singartblaetter.txt`), (3) Fallback: alle englischen Songs (`#LANGUAGE: English` oder englischer Stoppwort-Anteil) gedeckelt auf 150 Songs nach Kandidatenanzahl.
     - `hoerlabor_pc/songcards.py`:
       - Transposition (`--transponieren ±n` + `[transpositions]` pro Song in `config.toml`) vor dem Range-Filter.
       - Oktav-Prüfung (optional aus externer Oktav-Tabelle + bestehendem `check_octave_sanity` inkl. Stem-Autokorrelation; TXT-Dateien werden niemals verändert).
       - **High-Note-Kandidaten:** Gehaltene Wörter im Fokusbereich der Person (Nico G4–C5, Thomas F#4–B4 aus `config.toml`) mit Dauer ≥ 0,40 s (`--min-dur`, inkl. `~`-Melisma-Fortsetzung), wortweise zusammengeführt; Scoring `Dauer × Höhe` (+ Bonus für `*`-Golden-Notes); max. 8 Karten/Song/Person; Deduplizierung gleicher `(word, midi)` im Song; gemeinsame Kandidaten als `person: "beide"`.
       - **Flow-Kandidaten:** Silben/s pro Zeile; > 85. Perzentil des Songs oder > 6 Silben/s; Top 6 Zeilen/Song; nur für die Top 30 Songs nach Gesamtdichte (oder `--flow-songs <csv>`).
       - **Neon-Anreicherung (`hoerlabor_pc/gemini.py`):** 1 Request pro Song (beide Personen zusammen), resumierbar unter `out/songkarten/cache/<song-id>.json`, `thinkingLevel: MEDIUM`, `maxOutputTokens: 8192`. Statischer Prompt-Block vorn (Rolle, Regeln, alle 21 Vokal-IDs aus `Hoerlabor-Pocket/data/vowels.json`, 2 deutsche Beispiele) für Implicit Caching; unterstützt `--batch` (`v1beta/models/<model>:batchGenerateContent` mit Inline-Requests + Polling) und sequenziell mit Backoff. Kostenschätzung wird vor dem Lauf ausgegeben und gegen das Kostenlimit (`$5.00`) geprüft.
       - **Kontext-Snippets:** 2,5 s um jedes High-Note-Wort aus Vocal-Stem (falls vorhanden, gleiche Suche wie Looper) sonst Mix → Opus/OGG Mono 64 kbps, lautheitsnormalisiert (`loudnorm`).
       - **Paket:** `hoerlabor-songcards` v1 ZIP (`cards.json` + `audio/*.ogg`) → `Hoerlabor-PC\out\songkarten_<datum>.zip` + Kopie nach `G:\Meine Ablage\Singen\Hoerlabor-Sync` + Schema `schemas/songcards.schema.json` + `out/bericht_songkarten.md`.

2. **Handy-Modul `songkarten` (M-J, Gruppe `training` / „Song-Training“):**
   - `modules/songkarten/logic.js`: Reine, Node-testbare Logik für Leitner-Light (3 Boxen `neu` → `wackelt` → `sitzt`, Fälligkeitsreihenfolge `wackelt` zuerst, dann `neu`, `sitzt` jede ~5. Session), Tagesziel (Standard 10), Filter (Person, Mode, Vokal, Song), Pitch-Auswertung (±30 Cent → `getroffen ✓` / `zu tief` / `zu hoch`) + Ring-Delta vs. Baseline.
   - `modules/songkarten/index.js`:
     - Registry-Importer (`hoerlabor-songcards` v1 ZIP & JSON) → Karten als `type: 'song_card'` (`module: 'M-J'`), Audio-Snippets als Blobs; Re-Import aktualisiert Karten per `id` und behält den Fortschritt (`type: 'song_card_progress'`).
     - `exportTypes: ['song_card', 'song_card_progress']` → Trainingsfortschritt wird im Personen-ZIP mitexportiert.
     - 4 Ansichten: **Training** (Default, Tagesziel-Ring, Filter, fällige Karte), **Songs** (Suche → alle High- & Flow-Karten eines Songs), **Vokale** (gruppiert nach `vokal_id`, Direktlink in die Vokal-Map), **Vor dem Song** (große Offline-Flow-Karten mit Wake Lock).
     - **High-Card-Flow:** Riesiges Wort, Zeile mit markiertem Wort, Hinweiszeilen (Halte-Vokal, Diphthong-Split, Konsonant, Tipp), `▶ Kontext`, `🔊 Drone <Zielton>` (reuse `drone.js`), `🎙 Singen (5 s)` mit Live-Pitch-Punkt vs. Ziel (±30 Cent-Band) → automatische Wiedergabe + Mini-Ergebnis (`getroffen ✓ / zu tief / zu hoch`, Ring vs. Baseline) + Leitner-Bewertung (`Wackelt` / `Sitzt ✓`).
     - **Verknüpfungen:** `⭐ Gold speichern` (legt `gold_take` für `vokalmap` mit `vokal_id` + Zielton an), `🃏 Als A5-Challenge-Karte merken` (legt Challenge-Karte in `karten` an mit `cue = halte_vokal_hinweis`, `droneNote = target`), optionales **KI-Feedback zum Versuch** (`song_card_feedback`, `MEDIUM`, `{getroffen, vokal_ok, gehört, cue}` in `core/ai.js`).

---

## 2. Dateiliste

### `C:\Users\Nico-\Documents\Hoerlabor-PC\`
- `config.toml` (ergänzt um `qdj_dir`, `vowels_json_path`, `[transpositions]`)
- `songkarten_bauen.cmd`
- `schemas/songcards.schema.json`
- `hoerlabor_pc/config.py` (erweitert um optionale Song-Karten-Felder)
- `hoerlabor_pc/audio.py` (erweitert um `loudnorm`-Option in `cut_and_encode_opus`)
- `hoerlabor_pc/gemini.py` (erweitert um `enrich_song_cards` + optionalem Batch-Client `batch_enrich_song_cards`)
- `hoerlabor_pc/selection.py` (CSV/XLSX-Auswahl, QDJ-Historie, Englisch-Fallback)
- `hoerlabor_pc/songcards.py` (Kandidatenextraktion, Transposition, Oktav-Check, Snippets, Paketbau, Bericht)
- `hoerlabor_pc/cli/songkarten_bauen.py` (CLI-Einstieg)
- `tests/test_songcards.py` (Parser-Integrität, Melisma-Wortmerge, High/Flow-Auswahl, Transposition, Cache-Resume, Schema/Paketbau)

### `C:\Users\Nico-\Documents\Hoerlabor-Pocket\`
- `PLAN.md`, `DECISIONS.md`, `PROGRESS.md`, `CHANGELOG.md`, `README.md`, `BERICHT.md`
- `schemas/songcards.schema.json`
- `core/constants.js` (`APP_VERSION = '1.2.0'`)
- `core/ai.js` (neuer Task `song_card_feedback` in `STATIC_PROMPTS` + `RESPONSE_SCHEMAS`)
- `core/main.js` (`songkartenModule` registrieren)
- `modules/vokalmap/index.js` (unterstützt optionales `opts.vowelId` / `opts.pitchNote` beim Direkt-Sprung aus Song-Karten)
- `modules/songkarten/logic.js`
- `modules/songkarten/index.js`
- `css/app.css` (Styles für Song-Karten, großes Wort, Pitch-Band, Fortschrittsring, Flow-Vor-dem-Song-Ansicht)
- `sw.js` (`CACHE_NAME = 'hoerlabor-pocket-v3'` + neue Dateien)
- `tests/tests.js` (neue Unit-Tests für Leitner, Filter, Pitch-Auswertung, Registry `M-J`, `song_card_feedback` Schema)
- `tests/e2e/verify-all.mjs` (erweitert um Song-Karten Import → Training → Singen/Playback → Ergebnis → Gold in Vokal-Map → A5-Link → Re-Import behält Fortschritt → Offline + 390×844 Screenshots)

---

## 3. Datenverträge

- **Song-Karten-Paket ZIP (`hoerlabor-songcards` v1, validiert gegen `schemas/songcards.schema.json`):**
  `cards.json` + `audio/<id>.ogg` (Opus Mono 64 kbps, 2,5 s, lautheitsnormalisiert).
- **IndexedDB Records (kein DB-Version-Bump nötig):**
  - `type: 'song_card'`, `module: 'M-J'`, `id: 'sc_<person>_<cardId>'`, `files: [audioBlobId?]`, `values: { cardId, songId, artist, title, mode, oktave_pruefen, transpose, cardType, word, line, start_s, dur_s, midi, note, hints, audioBlobId, packageName }`.
  - `type: 'song_card_progress'`, `module: 'M-J'`, `id: 'scp_<person>_<cardId>'`, `files: []`, `values: { cardId, box: 'neu'|'wackelt'|'sitzt', attempts, lastAttemptAt, lastResult, nextDueSession, lastRating }`.
  - `kv: 'songkarten:meta:<person>'` (`{ sessionCount, dailyGoal, todayDate, todayDoneIds }`).
  - `type: 'gold_take'`, `module: 'M-F'` (identisch zu `vokalmap`).
  - `type: 'card'`, `module: 'M-G'` (A5-Challenge-Karte, identisch zu `karten`).

---

## 4. Verifikationsplan („Done when“)

1. **Parser & Oktav-Check:** `pytest` prüft normal, Duett, `#RELATIVE`, BOM/cp1252, Melisma-Wortmerge und Oktav-Warnungen (`test_ultrastar.py` + `test_songcards.py`).
2. **Dry-Run auf ~10 echte Songs:** Ausführung von `songkarten_bauen --dry-run --max-songs 10` → Liste sinnvoller High-/Flow-Kandidaten für den Augentest im Bericht.
3. **AI-Lauf auf 5 echte Songs + Resume:** Echter Gemini-4-Neon-Lauf auf 5 Songs → prüft deutsche Hinweise, Mapping auf `vowels.json`-IDs, und zweiten Lauf, der alle 5 Songs aus dem Cache überspringt (0 neue API-Calls).
4. **Voller Lauf im Kostenlimit ($5):** Kostenschätzung vorher ausgeben; Top-Songs (alle ausgewählten im Cap, sonst Top 60) anreichern, Snippets schneiden, ZIP in `out\` + Google Drive Sync ablegen, `bericht_songkarten.md` erzeugen.
5. **Handy-E2E:** Import → Training → Singen (Fake-Take A4) → automatische Wiedergabe → „getroffen ✓ / zu hoch / zu tief“ → Gold-Take in Vokal-Map sichtbar → Re-Import aktualisiert Karte und behält Leitner-Fortschritt.
6. **A5-Link, Offline & Regression:** A5-Challenge-Karte taucht in `karten` auf; Offline-SW-Reload zeigt importierte Song-Karten spielbar; 390×844 Screenshots der Hauptansichten; alle bestehenden Unit- & E2E-Tests bleiben grün.

---

## 5. Risiken & Fallbacks

- **Batch-API Wartezeit im autonomen Lauf:** Gemini `batchGenerateContent` ist asynchron (bis 24 h). Lösung: Batch-Modus via `--batch` implementieren, im autonomen Lauf aber sequenziell (mit Implicit Caching auf dem byte-identischen statischen Block + Retry/Backoff) laufen lassen, da 60 Songs mit Caching bei ~`$1.50–$2.50` deutlich unter `$5.00` und in wenigen Minuten fertig sind.
- **Loudnorm bei sehr kurzen (< 2,5 s) Clips:** Einpass-`loudnorm` in FFmpeg kann bei sehr stillen Stems Artefakte erzeugen → Fallback auf `-af loudnorm=I=-16:TP=-1.5:LRA=11:linear=true` bzw. bei FFmpeg-Fehler Fallback ohne Filter, damit kein Snippet abbricht.
- **OGG/Opus im Fake-E2E:** Browser (Chromium) dekodiert OGG/Opus nativ; im synthetischen E2E-Fixture nutzen wir WAV-Snippets (oder echte OGGs aus dem PC-Paket), sodass sowohl synthetisch als auch real getestet wird.

---

# PLAN – Hörlabor Pocket Stufe 3: Problemstellen-Looper + Ausbau

Datum: 2026-11-27  
Feature-Branch: `feature/stufe3-looper`  
Zielversion: `1.1.0` (von `1.0.0`)  
KI-Kostenlimit für diesen Lauf: `$2.00`

---

## 1. Architekturüberblick

Das System besteht aus zwei sauber getrennten Teilen, die über ZIP-Pakete (`hoerlabor-loops` v1) via Google Drive synchronisiert werden:

1. **PC-Paketbauer (`C:\Users\Nico-\Documents\Hoerlabor-PC\`):**
   - Python-3.11-Venv (`.venv`) mit `imageio-ffmpeg` (eingebettetes FFmpeg inkl. `libopus` – keine systemweite Installation), `soundfile`, `numpy`, `pytest`.
   - Liest UltraStar-/Melody-Mania-Songs aus den in `config.toml` konfigurierten Song-Ordnern (entdeckt aus Melody Mania `Settings.json` + `#UltrastarTXT\Input`), findet vorhandene Vocal-Stems (`#VOCALS`, Song-Ordner, Melody Mania `Generated\Songs\*.vocals.ogg`, `out\stems\`), schneidet Zeilen mit 1 Takt Pre-Roll + 0,5 s Post-Roll und kodiert Opus/OGG (Mix Stereo 96 kbps, Vocals Mono 64 kbps).
   - Optionaler KI-Flow-Tipp pro Zeile über Gemini REST (`thinkingLevel: LOW`, Schema `{atemzeichen, silben_gruppen, tipp}`), abschaltbar mit `--ohne-ki`.
   - Startbar per Doppelklick (`looper_packen.cmd`) als lokale Web-UI (`http://127.0.0.1:8766`, Auto-Stopp nach 30 Min Leerlauf) oder per CLI/CSV-Batch (`problemstellen.csv`).
   - Schwerer Batch-Schritt (`--stems-erzeugen` mit Demucs `htdemucs`) prüft vorab auf laufende `MelodyMania*.exe` (Abbruch mit Hinweis, außer `--force`).

2. **Handy-PWA (`C:\Users\Nico-\Documents\Hoerlabor-Pocket\`):**
   - Weiterhin reines HTML/CSS/JS ohne Build-Step und ohne Framework.
   - **Erweiterbare Registry & Export/Import:** Module deklarieren `exportTypes` und `importers`; `validateExportManifest` liest dynamisch aus der Registry; Universal-Importer verarbeitet JSON **und** ZIP-Pakete (`hoerlabor-loops` sowie Backup-ZIPs).
   - **Gruppierte Navigation:** 5 anpinnbare Haupttabs + „Mehr“-Bottom-Sheet nach Gruppen (*Abend, Messen, Archiv, Song-Training, Spiele, System*).
   - **Modul `looper` (M-K, Gruppe `training` / „Song-Training“):** Bibliothek pro Song mit Fortschritts-Badges, WSOLA-Time-Stretching (`core/audio/stretch.js`, 70–100 % in 5-%-Schritten, pitch-treu), Dual-Buffer-Sync (Mix + Guide), A–B-Handles, Count-in, Karaoke-Silben-Highlight + Piano-Roll-Streifen + Live-Pitch-Punkt, Aufnahme mit Latenz-Kompensation + Treffer-/Timing-Scoring + „Oktave egal“, Gold-Take-Verknüpfung in `vokalmap`, optionaler KI-Tipp (`thinkingLevel: MEDIUM`).
   - **Diagnose & Kalibrier-Assistent (`diagnose`, erreichbar aus Einstellungen & „Mehr“ → System):** Live-Systemstatus (Mikro-Filter, SampleRate, Latenz, Speicher, SW/Version, AI-Key ja/nein, Tageskosten), Round-Trip-Latenz-Test (5 Klicks + Onset-Erkennung → `kv: device:latencyMs`), geführter Ring-Kalibrier-Assistent gegen Desktop-Warmup-Trainer, „Diagnose kopieren“.

---

## 2. Dateiliste

### `C:\Users\Nico-\Documents\Hoerlabor-Pocket\`
- `PLAN.md`, `DECISIONS.md`, `PROGRESS.md` (aktualisiert), `CHANGELOG.md`, `README.md`, `BERICHT.md`
- `.gitignore`, `.nojekyll`, `package.json`
- `tests/e2e/make-fixture-wav.mjs`, `tests/e2e/verify-all.mjs`
- `core/constants.js` (`APP_VERSION = '1.1.0'`)
- `core/registry.js` (Helper `getExportTypes()`, `getModuleCodes()`, `getImporters()`)
- `core/export.js` (Registry-basierte Validierung, universeller JSON+ZIP-Importer `importPackageFile` + Rückwärtskompatibilität `importJsonFile`)
- `schemas/export.schema.json` (rückwärtskompatibel erweitert)
- `core/ai.js` (neuer Task `looper_tip` in `STATIC_PROMPTS` + `RESPONSE_SCHEMAS`)
- `core/main.js` (5 Favoriten-Tabs + „Mehr“-Sheet + `looperModule` + `diagnoseModule` registrieren)
- `core/audio/stretch.js` (reine WSOLA-Funktion, Node-testbar)
- `modules/looper/scoring.js` (reine Latenz-Kompensation, Onset- & Pitch-Bewertung, Node-testbar)
- `modules/looper/index.js` (M-K Looper-UI, Importer, Migration `custom:loop_packages`, Player, Karaoke, Aufnahme, Gold-Link, KI-Tipp)
- `modules/diagnose/logic.js` (reine Klick-Onset-Erkennung & Latenz-Median-Berechnung, Node-testbar)
- `modules/diagnose/index.js` (Diagnose-Status, Latenz-Test, Kalibrier-Assistent, Diagnose kopieren)
- `modules/settings/index.js` (Import-Button akzeptiert `.json,.zip`, Link-Button zu Diagnose & Kalibrier-Assistent)
- `css/app.css` (Styles für „Mehr“-Sheet, Looper-Karaoke/Piano-Roll, Diagnose/Wizard)
- `sw.js` (`CACHE_NAME = 'hoerlabor-pocket-v2'` + alle neuen Dateien)
- `tests/tests.js` (bestehende 9 Tests + neue Tests für WSOLA, Looper-Scoring, Latenz-Detektor, Registry-Export/Import, `looper_tip`-Schema)

### `C:\Users\Nico-\Documents\Hoerlabor-PC\`
- `config.toml`, `requirements.txt`, `looper_packen.cmd`, `README.md`
- `hoerlabor_pc/__init__.py`
- `hoerlabor_pc/config.py`
- `hoerlabor_pc/ultrastar.py`
- `hoerlabor_pc/audio.py`
- `hoerlabor_pc/gemini.py`
- `hoerlabor_pc/packer.py`
- `hoerlabor_pc/cli/__init__.py`, `hoerlabor_pc/cli/looper_packen.py`
- `tests/test_ultrastar.py`, `tests/test_packer.py`

---

## 3. Datenverträge

- **Loop-Paket ZIP (`hoerlabor-loops` v1):**
  `loops.json` + `audio/<id>_mix.ogg` (+ optional `audio/<id>_voc.ogg`). Alle Zeiten in `syllables` relativ zum Start des geschnittenen Audios. `preroll_s` markiert den Takt vor der ersten Note.
- **IndexedDB Records (kein DB-Version-Bump nötig):**
  - `type: 'loop'`, `module: 'M-K'`, `files: [mixBlobId, vocBlobId?]` (OGG-Blobs in `blobs`-Store), `values`: Loop-Metadaten, `mixBlobId`, `vocalsBlobId`, `packageName`, `syllables`, `flow_tip`.
  - `type: 'loop_attempt'`, `module: 'M-K'`, `files: [wavBlobId?]`, `values`: `loopId`, `tempoPct`, `hitPct`, `meanOffsetMs`, `octaveAgnostic`, `syllableResults`, `isBest`.
  - `type: 'gold_take'`, `module: 'M-F'` (aus Looper gespeichert, exakt im Format von `vokalmap`).
  - `kv: 'device:latencyMs'` (Zahl in ms), `kv: 'ui:pinnedNav'` (Array von 5 Modul-IDs).

---

## 4. Verifikationsplan ("Done when")

1. **Packer & Parser:** `pytest` prüft Duett (`P1`/`P2`), `#RELATIVE:yes`, Dezimalkomma-BPM, cp1252, Melisma `~`, Oktav-Plausibilität; realer CLI-Lauf baut Paket aus 2–3 echten Songs (mind. 1 mit vorhandenem Vocal-Stem aus Melody Mania `Generated\Songs`, 1 ohne Stem).
2. **Loop-Timing:** Synthetischer Test-Song mit bekannten Beat-Markern (Sinus-Bursts exakt auf Silbenzeiten) → Packer schneidet & kodiert → Prüfung im Test (±50 ms Toleranz).
3. **WSOLA 75 % Tempo:** Node-Unit-Test streckt 440-Hz-Sinus auf 75 % → YIN-Pitch bleibt ~440 Hz (< 15 Cent Abweichung), Dauer ~1,33×, keine Klick-Spitzen (max Sample-Sprung unter Schwelle).
4. **Aufnahme + Scoring:** Unit- & E2E-Test mit passendem Fake-Take (hoher Score ≥ 85 %) vs. verstimmtem Take (niedriger Score ≤ 25 %), plus „Oktave egal“-Toggle.
5. **Latenz-Test:** Unit-Test auf synthetischem 5-Klick-Signal mit bekannter Verzögerung (z. B. 120 ms) → erkennt Median ±10 ms; E2E-Test speichert `device:latencyMs` und prüft Verwendung im Looper.
6. **UI/Screenshots/Regression:** `npm run verify` (Node-Unit-Tests + Playwright 390×844 mit Fake-Audio) – 0 Konsolen-/Page-Fehler, Screenshots aller neuen und geänderten Ansichten in `docs/screenshots/`, alte 9 Tests & Alt-Export-Import weiterhin grün.
7. **Offline-Fähigkeit:** Playwright Offline-Test nach ZIP-Import im Looper: App lädt per SW, importierter Loop öffnet und startet Wiedergabe offline.
8. **Echte KI-Calls (< $2):** Falls `GEMINI_API_KEY` vorhanden: 1 echter Flow-Tipp-Call im PC-Packer (`LOW`) + 1 echter `looper_tip`-Call (`MEDIUM`), Kosten protokolliert.

---

## 5. Risiken & Fallbacks

- **Python 3.12 nicht installiert (vorhanden: Python 3.11.9):** `.venv` mit Python 3.11.9 anlegen (`tomllib` bereits in Stdlib); in `DECISIONS.md` dokumentiert.
- **OGG/Opus-Decoding in Headless Chromium:** Chromium unterstützt OGG/Opus nativ in `decodeAudioData`; falls `libopus` im gebündelten FFmpeg fehlt, Fallback auf `libvorbis` (OGG) und Notiz in `DECISIONS.md`.
- **Demucs optional:** Nicht standardmäßig ins `.venv` installieren (große PyTorch-Abhängigkeit); `--stems-erzeugen` prüft ob `demucs` installiert ist und gibt klaren 1-Zeilen-Installationshinweis für das `.venv` falls fehlend.
- **Gemini-JSON-Key mit Umlaut (`gehört`):** In `RESPONSE_SCHEMAS` testen; falls die API ASCII-Keys bevorzugt, sauber mappen und in `DECISIONS.md` festhalten.
