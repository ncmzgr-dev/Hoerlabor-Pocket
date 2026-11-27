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
