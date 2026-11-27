# PROGRESS – Hörlabor Pocket

## Song-Karten (High Notes + Flow) (2026-11-27) – In Arbeit

### Done
- [x] **M1 Discovery & PLAN.md:** Repo (`1.1.0`), `Hoerlabor-PC` (`.venv`, 8/8 pytest), Melody-Mania-Bibliothek (571 Songs), QDJ-Spielhistorie (`stamm.txt`, `singartblaetter.txt`, `playlog.txt`), `Song-Transponieren` und offizielle Gemini-4-API-Doku (`gemini-4-neon`, `thinkingLevel`, `batchGenerateContent`) geprüft; Branch `feature/songkarten` erstellt; `PLAN.md` & `DECISIONS.md` aktualisiert.

### In Progress
- [ ] **M2–M5 PC-Exporter (`Hoerlabor-PC`):** Parser-Erweiterung, Song-Auswahl, Transposition/Oktav-Check, High/Flow-Kandidaten, Neon-Anreicherung, Snippets, ZIP-Paket & Schema.

### Next
- [ ] **M6–M8 Handy-Modul `songkarten` (M-J):** Importer, 4 Ansichten, High-Card-Flow (Kontext, Drone, 5-s-Aufnahme + Auto-Playback + Pitch-Band + Ring), Gold/A5-Links, KI-Feedback, Leitner-Training & Export.
- [ ] **M9 Real-Lauf im $5-Kostenlimit:** Dry-Run (~10 Songs), AI-Test + Resume (5 Songs), Voll-Lauf innerhalb $5 + `bericht_songkarten.md`.
- [ ] **M10 Fresh-Eyes-Review, E2E, Screenshots, Doku & Abschluss.**

---

## Stufe 3: Problemstellen-Looper + Ausbau (2026-11-27) – Abgeschlossen ✅

### Done
- [x] **M1 Discovery & PLAN.md:** Repo (`1.0.0`), Melody-Mania-Songordner (571 Songs), Vocal-Stems (`Generated\Songs\*.vocals.ogg`) & Google Drive (`G:\Meine Ablage`) entdeckt; `PLAN.md` & `DECISIONS.md` geschrieben; Branch `feature/stufe3-looper` angelegt.
- [x] **E2E-Harness (idempotent):** `package.json`, `tests/e2e/verify-all.mjs` & Fixture-Generator angelegt, gegen unveränderte App grün verifiziert und committet.
- [x] **M2–M3 PC-Packer (`C:\Users\Nico-\Documents\Hoerlabor-PC\`):** Python-3.11-`.venv` (`imageio-ffmpeg` inkl. `libopus`, `soundfile`, `numpy`, `pytest`), UltraStar-Parser (Duett, `#RELATIVE`, Dezimalkomma, cp1252, Melisma, Oktav-Check), Opus/OGG-Cutter + Stem-Erkennung + Melody-Mania-Guard, Gemini-Flow-Tipps (`LOW`), lokale Web-UI (`looper_packen.cmd`, Port 8766, 30-Min-Idle) & CSV-Batch. `pytest` **8/8 grün**; Paket aus 3 echten Songs (mit & ohne Stem) + 1 realer Flow-Tipp ($0,0137) + Web-UI-API verifiziert.
- [x] **M4 Registry Export/Import & Navigation:** Dynamische Registry (`exportTypes`, `importers`), universeller JSON+ZIP-Importer (Alt-Backups v1.0.0 kompatibel), `schemas/export.schema.json` erweitert; 5 anpinnbare Haupttabs + „Mehr“-Bottom-Sheet nach Gruppen.
- [x] **M5–M6 WSOLA & Problemstellen-Looper (M-K):** `core/audio/stretch.js` (75 %: 440,0 Hz / 0,1 ct, klickfrei), Dual-Buffer-Sync (Mix + Guide), A–B-Handles, Einzähler, Karaoke-Silben + Piano-Roll + Live-Pitch, Aufnahme + Latenz-Ausgleich + Scoring + „Oktave egal“, Fortschritt + „sitzt ✓“, Gold-Take-Link in `vokalmap`, Migration `custom:loop_packages`.
- [x] **M7 Diagnose & Kalibrier-Assistent:** Systemstatus + „Diagnose kopieren“, 5-Klick-Round-Trip-Latenztest (`device:latencyMs`), Ring-Kalibrier-Assistent gegen Desktop Warmup Trainer.
- [x] **M8–M9 KI-Tipps, PWA, Version & Doku:** `looper_tip` (`MEDIUM`, 1 realer Gemini-4-Neon-Call $0,0245, Gesamtkosten $0,0382), `.nojekyll`, `APP_VERSION = 1.1.0`, `sw.js` `hoerlabor-pocket-v2`, `CHANGELOG.md`, `README.md`, `BERICHT.md`.
- [x] **M10 Fresh-Eyes-Review & Abschlussverifikation:** Review- & Screenshot-Fixes eingearbeitet (Aufnahme-Abbruch/WakeLock, +20-ms-Latenztest-Offset, Unmount-Guards, Tab-Pinning, PC-ZIP-Zeitstempel, Stem-Längen-Guard, Tempo-Grid & Karaoke-Spacing), danach `npm run verify` (13/13 Unit-Tests + E2E + Offline) und `pytest` (8/8) grün.

---

## Stufe 1 + 2 (Archiv – abgeschlossen)

### Done
- [x] Umgebung & offizielle Gemini-4-Dokumentation geprüft (`gemini-4-neon`, `gemini-4-hydrogen`, `thinkingConfig.thinkingLevel`, `responseSchema`, `inlineData`, `x-goog-api-key`)
- [x] Vokal-Map (21 Vokale inkl. 2D-Koordinaten & deutscher Klanghilfen) aus lokalem `Vokaltrainer` übernommen
- [x] **Milestone 1 (Core):** App-Shell, Personen-Switch (Nico/Thomas), Einstellungen, IndexedDB-Storage + Persistenz, AudioWorklet-DSP (YIN, 4096-Hann-FFT Ring-Ratio, Centroid, LTAS), Drone (<2 kHz Tiefpass), Recorder (48k + 16k + 3s Pre-Roll), Mikro-Check, ZIP-Export (`fflate`, MIT) + Schema + Universal-Importer
- [x] **Milestone 2 (Abend-Module):** M-A Slot-Timer & Warmup-Coach (+ 15-Min-Wecker), M-B Reset-Ampel (`reset_rule.json`), M-C Tagesform-Log + Verlaufsdiagramm
- [x] **Milestone 3 (Mess-Module):** M-D Live-Messung + rückwirkendes Gold-Speichern, M-E Falsett- & Flip-Trainer, M-H Tagesform-Check (60 s + Oracle-Export)
- [x] **Milestone 4 (Archiv & Karten):** M-F 2D-Vokal-Map + Gold-Archiv + Ghost-Modus, M-G A5-Karten (Primer/Anker/Challenge)
- [x] **Milestone 5 (KI):** Gemini-4-Client (`core/ai.js`), Kostenrechner + Tageslimit, Offline-Warteschlange, M-I Schnellcheck (`MEDIUM`), M-F KI-Vergleich (`MEDIUM`), M-C Wochen-Auswertung (`HIGH`)
- [x] **Milestone 6 (Verifikation & Doku):**
  - 9/9 Unit-Tests grün (Node + Browser `/tests/index.html`)
  - Playwright-E2E mit Fake-Audio (A4 + 3,1 kHz Ring) grün, 0 Konsolen-/Page-Fehler
  - 10 Mobile-Screenshots (390×844) unter `docs/screenshots/` erstellt & visuell geprüft
  - Offline-SW-Reload & Offline-KI-Queue verifiziert
  - Lighthouse Mobile: Performance 91, Accessibility 100, Best Practices 100, SW & Manifest valide
  - 3 echte Gemini-4-Neon-Calls verifiziert (Gesamtkosten ~$0,082)
  - `README.md` und `BERICHT.md` auf Deutsch erstellt
