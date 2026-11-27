# PROGRESS – Hörlabor Pocket

## Duo-Spiele (2026-11-27) – Abgeschlossen ✅

### Done
- [x] **M1 Discovery & PLAN.md:** Repo (`v1.2.0`, 14/14 Unit-Tests grün, `looper` M-K & `songkarten` M-J installiert, Registry-Export/Import + Gruppierte Nav inkl. Gruppe `games`/„Spiele“ + E2E-Harness vorhanden, `GEMINI_API_KEY` gesetzt), Event-Stellen & offizielle Gemini-4-Doku geprüft; Feature-Branch `feature/duo-spiele` angelegt; `PLAN.md` & `DECISIONS.md` geschrieben.
- [x] **M2 Datenmodell, Decks & Session:** 5 deutsche Decks in `data/decks/` (`roulette`: 32, `regisseur`: 32, `joker`: 30, `bingo`: 32, `pausen`: 30 Karten), reine Spiellogik (`modules/duo/logic.js`), Deck-Speicher & Registry-Import/-Export (`modules/duo/decks.js`), gemeinsame Abend-Session + serialisierte Event-Brücke für Bingo-Auto-Ticks + 1-Tap-Übernahme ins M-C Tagesform-Log (`modules/duo/session.js`).
- [x] **M3–M8 Alle 8 Spiele, Deck-Editor & KI-Features:** Technik-Roulette (verdeckt), Sofa-Regisseur + Regie-Joker, Blind-A/B-Quiz (+ `duo_quiz_explain` `MEDIUM`), Echo-Battle Co-op (Komfort/Falsett, ±30 ct), Summ-Rätsel (+ `duo_hum_hint` `LOW`), Co-op-Abend-Bingo 3×3 (Auto-Ticks + Feier-Animation), Pausen-Spiele (+ Ampel-Hook `🎲 Pausen-Spiel` bei Gelb/Rot → `logAmpelReset()`), Song-Challenge (bedingt bei `songkarten`), Deck-Editor + KI-Kartengenerator (`duo_generate_cards` `LOW`) mit Vorschau.
- [x] **M9 Events, Export/Import, Offline, Version & Doku:** Chirurgische Event-Emits (`ampel:reset`, `ampel:level`, `gold:saved`, `loop:mastered`, `songcard:rated`), `APP_VERSION = '1.3.0'`, `package.json = 1.3.0`, `sw.js` `hoerlabor-pocket-v4`, `CHANGELOG.md`, `README.md`, `BERICHT.md`.
- [x] **M10 Verifikation, echte KI-Calls & Fresh-Eyes-Review:** Unabhängiger Fresh-Eyes-Review durchgeführt und alle 10 Punkte behoben (inkl. Mutex gegen Lost-Update-Race bei Bingo-Auto-Ticks); `npm run verify` (**16/16 Unit-Tests** Node & Browser + voller Abend-Smoke-E2E + Offline + 390×844 Screenshots `21`–`27`, 0 Konsolen-/Page-Fehler); 3 echte `gemini-4-neon`-Calls erfolgreich (Gesamtkosten **$0,0441** < $1,00).

---

## Song-Karten (High Notes + Flow) (2026-11-27) – Abgeschlossen ✅

### Done
- [x] **M1 Discovery & PLAN.md:** Repo (`1.1.0`), `Hoerlabor-PC` (`.venv`, 8/8 pytest), Melody-Mania-Bibliothek (571 Songs), QDJ-Spielhistorie (`stamm.txt`, `singartblaetter.txt`, `playlog.txt`, 521 zugeordnete Songs), `Song-Transponieren` und offizielle Gemini-4-API-Doku (`gemini-4-neon`, `thinkingLevel`, `batchGenerateContent`) geprüft; `PLAN.md`, `DECISIONS.md` & `schemas/songcards.schema.json` angelegt.
- [x] **M2–M5 PC-Exporter (`Hoerlabor-PC`):** UltraStar-Parser um nachgestellte Wort-Leerzeichen & `~s`-Melisma erweitert (`pytest` **14/14 grün**); `selection.py` (`--auswahl` CSV/XLSX → QDJ-Historie → Englisch-Fallback); `songcards.py` (Transposition, Oktav-Check & sichere Export-Korrektur, High-Note-Wortmerge ≥ 0,40 s, Flow-Top-30, 2,5-s-loudnorm-Opus-Snippets, deterministische Karten-IDs, `hoerlabor-songcards` v1 ZIP + Google-Drive-Sync + `bericht_songkarten.md`); `gemini.py` (`MEDIUM`, 21-Vokal-Mapping, resumierbarer Hash-Cache, `--batch` optional); `songkarten_bauen.cmd`.
- [x] **M6–M8 Handy-Modul `songkarten` (M-J, `v1.2.0`):** Registry-Importer (ZIP/JSON, Re-Import behält `song_card_progress`) & Registry-Export; 4 Ansichten (*Training*, *Songs*, *Vokale* mit Direkt-Sprung in `vokalmap`, *Vor dem Song* mit Wake Lock); High-Card-Flow (Kontext-Snippet, Drone, 5-s-Aufnahme + Live-Pitch-Band ±30 ct + Auto-Wiedergabe + `getroffen ✓ / zu tief / zu hoch` + Ring vs. Baseline); ⭐ Gold-Link in `vokalmap`; 🃏 A5-Challenge-Link in `karten`; ✨ `song_card_feedback` (`MEDIUM`) in `core/ai.js`; Leitner-Light + Tagesziel-Ring; `sw.js` `hoerlabor-pocket-v3`.
- [x] **M9 Real-Läufe im $5-Kostenlimit:** Dry-Run 10 Songs (`bericht_dryrun_10.md`), AI-Test 5 Songs + Resume (`bericht_test5.md`, 15/15 Vokal-IDs, Resume 0 neue Calls), Voll-Lauf Top 60 englische QDJ-Songs (55 Songs mit Karten, 307 High-Notes + 307 Snippets + 118 Flow-Karten, 300/307 Vokal-IDs, kumulierte KI-Gesamtkosten $3,03 < $5,00, `songkarten_2026-11-27.zip` in `out\` & Google Drive Sync).
- [x] **M10 Fresh-Eyes-Review, E2E, Screenshots & Doku:** Unabhängiger Code-Review + alle 11 Review-Punkte (7 Handy, 4 PC) behoben; `npm run verify` (**14/14 Unit-Tests** + Playwright-E2E + Offline + 390×844 Screenshots `16`–`20`, 0 Konsolen-/Page-Fehler) & `pytest` (**14/14**) grün; `BERICHT.md`, `README.md`, `CHANGELOG.md` aktualisiert; sauber auf `master` zusammengeführt.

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
