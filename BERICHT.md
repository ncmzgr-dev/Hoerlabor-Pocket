# BERICHT – Hörlabor Pocket (Projekt 01, Stufe 1 + 2)

## 1. Was wurde gebaut

In `C:\Users\Nico-\Documents\Hoerlabor-Pocket\` wurde eine eigenständige, installierbare PWA (**Hörlabor Pocket**) ohne Build-Step und ohne Framework (reines HTML/CSS/JS mit ES-Modulen) erstellt.

### Kernarchitektur (`/core`, `/data`, `/schemas`, `/vendor`)
- **App-Shell & Personen-Umschalter:** Mobile-First Dark-Theme (Touch-Targets ≥ 48 px, Hochformat), permanenter Umschalter **Nico / Thomas** im Header. Alle Messwerte, Profile, Gold-Takes, A5-Karten, Logs und KI-Auswertungen werden pro Person getrennt in **IndexedDB** (`hoerlabor-pocket-db`) gespeichert.
- **Audio-Engine (`/core/audio/`):**
  - `getUserMedia` mit `echoCancellation: false`, `noiseSuppression: false`, `autoGainControl: false`, `channelCount: 1` + **Mikro-Check**-Karte über `track.getSettings()` (Grün wenn alle 3 Filter aus, Gelb mit Hinweis sonst).
  - **`AudioWorkletProcessor`** (`worklet.js` + `dsp.js`): YIN-Tonhöhenerkennung (Fenster 2048 @ 48 kHz, Schwelle 0,15, Konfidenz, 5-Frame-Median), Toleranzband ±30 Cent („passt“); 4096-Punkt-Hann-FFT für **Ring-Ratio** (`RING_BAND` zentral standardmäßig **2,8–3,4 kHz** vs. 0,5–2,0 kHz, Glättung 400 ms konfigurierbar, Kalibrier-Offset in dB), Spektral-Centroid und 16 ISO-Terzbänder (0,2–6,3 kHz).
  - **Drone-Generator (`drone.js`):** Sanfter Sinus + leise 2. Harmonische, tiefpassgefiltert unter 2 kHz (verfälscht das Ring-Band nicht), Ein-/Ausblenden, Lautstärkeregler, Sequenzer für Sirenen/Läufe/Flips, Klick-Fallback falls `navigator.vibrate` fehlt.
  - **Recorder:** Roh-PCM aus dem Worklet → 16-Bit-Mono-WAV (48 kHz lokal + automatisch heruntergesampelte 16-kHz-Kopie für KI) inkl. 4-s-Pre-Roll-Ringpuffer für rückwirkendes „Gold speichern (3 s)“.
  - **Screen Wake Lock:** Aktiviert bei laufenden Modulen und erneuert sich nach `visibilitychange`.
- **PWA & Speicher:** `manifest.webmanifest`, Icons (`svg`, `180/192/512 png`), Cache-First-Service-Worker (`sw.js`, Gemini-API-Aufrufe nie gecacht), `navigator.storage.persist()` beim Erststart, Speicheranzeige, Backup-Erinnerung nach 14 Tagen.
- **Export / Import:** ZIP-Export (`export_<person>_<datum>.zip`) via vendored `fflate` v0.8.3 (MIT-Lizenz in `/vendor/`) mit Web Share API + Download-Fallback, dokumentiertes Schema in `schemas/export.schema.json`. Universal-JSON-Importer für Routinen, Reset-Regel, A5-Karten, Vokal-Map und vorbereitete Loop-Pakete.
- **Gemini-4-Client (`/core/ai.js`):** Direkt über REST (`v1beta/models/<model>:generateContent`, Header `x-goog-api-key`), Modell wählbar (`gemini-4-neon` Standard / `gemini-4-hydrogen`), `thinkingConfig.thinkingLevel` (`MEDIUM` / `HIGH`, kein `thinkingBudget`, kein `MINIMAL`, keine Sampling-Parameter), `responseMimeType: "application/json"` + `responseSchema`, `maxOutputTokens ≥ 8192`, byte-identischer statischer Coaching-Prompt immer vorn (Implicit Caching), automatischer 1× Retry bei ungültigem JSON, Offline-Warteschlange (*„offline – wird später gesendet“*), Token- & Kosten-Log mit konfigurierbarem Tageslimit (Standard 1 $/Tag).

### Module (`/modules/*`)
- **M-A Slot-Timer & Warmup-Coach (`modules/timer`):** 4 Standard-Routinen (*15 Min kompakt*, *30 Min voll*, *Reset 2 Min*, *Cooldown 5 Min*), Vibrations-/Klick-Atemtakt, Auto-Drone, großer Countdown, Vorschau nächster Schritt, separater Nebentätigkeit-Wecker (Standard 15 Min).
- **M-B Reset-Ampel (`modules/ampel`):** 1-Tap-Eingabe (`Leicht` / `Schwer` / `Falsett/Reset`), Song-Stoppuhr oder 3,5-Min-Schätzung, konfigurierbares Regelobjekt (`data/reset_rule.json`), große Ampel + Vibration + Direktlink zur 2-Min-Reset-Routine.
- **M-C Tagesform-Log (`modules/log`):** Stimmfrische 1–5, Singzeit automatisch aus M-B übernommen, Pausen, Notiz, optionale 20-s-Sprachnotiz, Verlaufschart und **Wochen-Auswertung (KI, `HIGH`)**.
- **M-D Live-Messung (`modules/live`):** Tonhöhe + Cent-Balken (±30 ct), Ring-Ratio-Balken mit Baseline-Markierung, Centroid, Drone-Leiste, rückwirkendes **⭐ Gold speichern (3 s)**.
- **M-E Falsett- & Flip-Trainer (`modules/falsett`):** Geführte Sirene (G4–D5), 5-Ton-Lauf und Flip-Übung (D4↔G4), ruhige 5-s-Tonkurve, Durchgangs-Auswertung (Trefferquote ±30 ct, höchster stabiler Ton ≥ 300 ms, Flip-Sprunggröße), 1-Tap-Selbstabhör-Aufnahme + Gold-Markierung.
- **M-F 2D-Vokal-Map + Gold-Archiv + Ghost-Modus (`modules/vokalmap`):** 21 Vokale aus dem lokalen `Vokaltrainer` (`data.js` + `CHART`-Koordinaten inkl. Diphthong-/R-Hinweisen), max. 3 Gold-Takes je Vokal × Tonhöhe × Person (⭐ Favorit), Tap spielt Gold-Take und startet danach automatisch den Drone; **Ghost-Modus** mit Terzband-LTAS-Overlay (0,2–6,3 kHz), Ähnlichkeit 1–5 kHz (0–100) und Δ Ring; optionaler **KI-Vergleich (`MEDIUM`)**.
- **M-G A5-Karten (`modules/karten`):** Deck pro Person (*Primer / Anker / Challenge*), vorinitialisiert mit eigenem Coaching-Vokabular (Magengrubenanker, verstärktes Falsett, Twang/Cry/Neutral), zufällig oder nach Typ ziehbar, editierbar, JSON-Export/-Import.
- **M-H Tagesform-Check 60 s (`modules/check`):** Geführter 3-Schritt-Check (20 s Sirene, 5 s gehaltener Referenzton mit Drone, optionale Phrase), Baseline-Vergleich gegen Median der letzten 10 Checks (Grün/Gelb/Rot + 1-Satz-Empfehlung), JSON-Export für Oracle.
- **M-I Schnellcheck mit KI (`modules/schnellcheck`):** Bis 10 s Aufnahme → Spektrum-Snapshot (Ring-Band markiert) + Kennwerte + optionales „Ziel heute“ → 1-Tap **KI-Feedback (`MEDIUM`)** + Verlauf.

---

## 2. Starten & Ausprobieren

Lokal am PC (ohne Build-Step):

```powershell
cd C:\Users\Nico-\Documents\Hoerlabor-Pocket
python -m http.server 8080
```

- App im Browser: `http://localhost:8080/`
- Browser-Unit-Tests: `http://localhost:8080/tests/index.html`
- Headless-Unit-Tests (Node): `node tests/run-node-tests.mjs`

Für das Handy: Repo auf GitHub pushen, GitHub Pages aktivieren und die HTTPS-URL in Android Chrome öffnen → Menü → **„App installieren“** (siehe `README.md`).

---

## 3. Verifikation & Testergebnisse

### Unit-Tests (Node & Chromium `/tests/index.html`: **9 / 9 bestanden**)
| Test | Ergebnis | Messwert |
|---|---|---|
| YIN auf Sinus (196, 392, 440, 523.25 Hz) | PASS | Fehler 0,01–0,07 Cent (< 5 ct) |
| YIN auf Sägezahn (220, 392, 440 Hz) | PASS | Fehler 0,00–0,03 Cent (kein Oktavfehler) |
| Ring-Ratio (+3,1 kHz Peak vs. Basis) | PASS | −21,8 dB → +0,2 dB (**Δ +21,9 dB**, ≥ 6 dB) |
| Ghost-Modus LTAS-Ähnlichkeit (1–5 kHz) | PASS | Identische Form = 100, verschieden = 3 |
| WAV 16-Bit Roundtrip + Downsampling 48→16 kHz | PASS | maxErr = 0,00004; 16-kHz-Pitch = 440,1 Hz |
| ZIP-Export (`fflate`) + Export-Schema | PASS | 3.688 B ZIP lesbar, WAV + Manifest valide |
| Reset-Ampel Regelwerk | PASS | Grün → Gelb (2×) → Rot (3× / 31 Min) → Reset (Grün) |
| Tagesform-Check Baseline & Clip-Analyse | PASS | Clip E4 = 329,63 Hz, Klassifikation Grün/Rot korrekt |
| Gemini-4-Payload, Schema & Kostenrechner | PASS | Keine verbotenen Parameter, Neon/Hydrogen-Preise exakt |

### E2E-Tests (Playwright + Chromium mit Fake-Audio-WAV A4 440 Hz + 3,1 kHz Peak, 390×844)
- **Konsolenfehler / Page-Errors:** **0 / 0**
- **M-D Live-Messung:** Erkannte live `A4`, `+0 ct`, `passt ✓`, Ring `-3.2 dB`, Centroid `1155 Hz`; rückwirkender 3-s-Gold-Take gespeichert.
- **M-A Timer:** Countdown läuft live (`01:59` nach 1 s).
- **M-B Reset-Ampel:** `GELB` nach 2× schwer → `ROT` nach 3× schwer → `GRÜN` nach `Falsett / Reset`.
- **M-C Log + M-F Ghost + M-I Schnellcheck (Mock-KI):** Alle 3 Flows erfolgreich; automatischer 1× Retry bei defektem JSON im Schnellcheck verifiziert (`2 Versuche → OK`); Ghost-Modus zeigte `98 / 100` Ähnlichkeit auf Live-Audio.
- **M-H Tagesform-Check:** Vollständig durchlaufen, erkannte höchsten sauberen Ton `A4` und gab Tagesform-Empfehlung aus.
- **Personen-Umschalter:** Wechsel Nico ↔ Thomas isoliert Einstellungen und Daten sauber.
- **Offline-Test:** Service Worker aktiv; Reload im Offline-Modus lädt die komplette App-Shell ohne Fehler; Offline-KI-Aufruf landet zuverlässig mit Meldung *„offline – wird später gesendet“* in der IndexedDB-Warteschlange.
- **Screenshots (390×844):** Alle 10 Ansichten unter `docs/screenshots/01-live.png` bis `10-settings.png` gespeichert und visuell geprüft.

### Lighthouse-Audit (Mobile 390×844)
- **Performance:** 91 / 100
- **Accessibility:** 100 / 100
- **Best Practices:** 100 / 100
- **PWA-Kriterien:** `swRegistered: true`, `manifestValid: true` (Name, `start_url`, `display: standalone`, Icons 192 & 512 px inkl. `maskable`). *(Hinweis: Lighthouse v12 hat die eigene PWA-Score-Kategorie entfernt; Service Worker, Manifest und Offline-Start wurden deshalb zusätzlich direkt im Chromium-Kontext verifiziert.)*

---

## 4. Echte Gemini-4-API-Tests & entstandene Kosten

Da `GEMINI_API_KEY` in der Umgebung gesetzt war, wurde genau **1 echter Live-Aufruf pro KI-Feature** gegen `gemini-4-neon` ausgeführt (alle 3 lieferten beim ersten Versuch valides strukturiertes JSON gemäß Schema):

| Feature | Modell / Thinking | Input-Tokens | Output + Thinking | Dauer | Geschätzte Kosten |
|---|---|---:|---:|---:|---:|
| M-I Schnellcheck (3 s 16-kHz-WAV) | `gemini-4-neon` / `MEDIUM` | 874 | 260 + 1.719 | 18,3 s | **$0,0323** |
| M-F KI-Vergleich (2× 3 s WAV) | `gemini-4-neon` / `MEDIUM` | 873 | 193 + 877 | 10,1 s | **$0,0187** |
| M-C Wochen-Auswertung (JSON-Logs) | `gemini-4-neon` / `HIGH` | 944 | 362 + 1.519 | 14,6 s | **$0,0310** |
| **Gesamt** | | **2.691** | **4.930** | | **$0,0820** |

Gesamtkosten lagen mit **~$0,082** deutlich unter dem Tageslimit von **$1,00**. Im Repository befinden sich keinerlei API-Keys oder persönliche Aufnahmen.

---

## 5. Bekannte Grenzen

- **Handy-Audio-Filter:** Manche Android-Geräte ignorieren `noiseSuppression: false` oder `autoGainControl: false` im Chrome-Browser trotz Anforderung. Die Mikro-Check-Karte erkennt das über `track.getSettings()` und warnt gelb.
- **Echte Mikrofon- & Android-Installationstests:** Fake-Audio-Capture, Service-Worker-Offline-Reload und Touch-Layout (390×844) wurden automatisiert in Chromium verifiziert; die echte GitHub-Pages-Installation inkl. Android-Vibration und Kalibrier-Abgleich gegen den Desktop Warmup Trainer muss einmalig direkt auf Nicos und Thomas' Handys erfolgen.
- **CORS/Key auf Mobilgeräten:** Der API-Key liegt rein lokal in IndexedDB des jeweiligen Handys. Wenn ein privates Google-AI-Studio-Limit gewünscht ist, empfiehlt sich dort zusätzlich ein HTTP-Referrer-Limit auf die eigene GitHub-Pages-URL.

---

## 6. Empfohlener nächster Schritt

1. Das lokale Git-Repo `C:\Users\Nico-\Documents\Hoerlabor-Pocket\` auf GitHub pushen und GitHub Pages für den `main`-Branch aktivieren.
2. App auf beiden Handys installieren, einmalig den **Kalibrier-Offset (dB)** gegen den Desktop Warmup Trainer messen und eintragen, und den Gemini API-Key lokal hinterlegen.
3. Optional danach Projekt 02/03 anschließen: Durch die modulare Registry (`core/registry.js`) und das stabile Export-Schema (`schemas/export.schema.json`) lassen sich PC-Auswertungen (neue `reset_rule.json`, Song-Karten, Loop-Pakete) direkt per JSON-Import ins Hörlabor Pocket einspielen.


---

# Stufe 3: Problemstellen-Looper + Ausbau (`v1.1.0`, 2026-11-27)

## 1. Was neu gebaut wurde

### PC-Paketbauer (`C:\Users\Nico-\Documents\Hoerlabor-PC\`)
- **Shared Python-Paket (`hoerlabor_pc/`):** Eigene Python-3.11-`.venv` (keine systemweite Installation; eingebettetes FFmpeg inkl. `libopus` via `imageio-ffmpeg`), `config.toml` mit den automatisch aus Melody Mania (`Settings.json`) erkannten Song-Ordnern (571 Songs), Stem-Ordnern (inkl. Melody Mania `Generated\Songs\*.vocals.ogg`), Google-Drive-Sync-Ordner (`G:\Meine Ablage\Singen\Hoerlabor-Sync`) und Fokusbereichen (Nico G4–C5, Thomas F#4–B4).
- **UltraStar-Parser (`ultrastar.py`):** Exakte Unterstützung für `#TITLE`, `#ARTIST`, `#LANGUAGE`, `#BPM` (inkl. Dezimalkomma), `#GAP`, `#MP3`/`#AUDIO`, `#VOCALS`, `#RELATIVE:yes`, Duette (`P1`/`P2`), UTF-8 mit/ohne BOM + `cp1252`-Fallback, `: * F R G - E`, Melisma (`~`) sowie automatische Oktav-Plausibilitätsprüfung (`oktave_pruefen`) gegen C3–A4 und optionalen Vocal-Stem. Original-TXT-Dateien werden niemals verändert.
- **Audio- & Stem-Pipeline (`audio.py`, `packer.py`):** Schneidet ausgewählte Zeilen mit 1 Takt Pre-Roll + 0,5 s Post-Roll und kodiert Opus/OGG (Mix Stereo 96 kbps, Vocals Mono 64 kbps). Nutzt vorhandene Stems automatisch; optionales `--stems-erzeugen` (Demucs `htdemucs` auf CPU) bricht mit Hinweis ab, solange `MelodyMania*.exe` läuft (außer `--force`), und schreibt Stems ausschließlich nach `Hoerlabor-PC\out\stems\`.
- **Lokale Web-UI & CLI (`looper_packen.cmd`, `cli/looper_packen.py`):** Minimaler Stdlib-Server unter `http://127.0.0.1:8766` (Auto-Stopp nach 30 Min Leerlauf), Fuzzy-Songsuche, Zeilentabelle (Index, Zeit, Text, Silben/s, höchste Note, gehaltene Noten ≥ Fokusbereich), Shortcuts (*„Alle Zeilen ≥ G4/F#4“*, *„Alle Flow-Zeilen“*), CSV-Batch (`problemstellen.csv`), optionaler Gemini-4-Flow-Tipp (`thinkingLevel: LOW`, Schema `{atemzeichen, silben_gruppen, tipp}`, `--ohne-ki` zum Überspringen). Paketformat `hoerlabor-loops` v1 als ZIP.

### Handy-PWA Ausbau (`C:\Users\Nico-\Documents\Hoerlabor-Pocket\`, Branch `feature/stufe3-looper`)
- **Problemstellen-Looper (`modules/looper/`, M-K, Gruppe „Song-Training“):**
  - Registry-Importer für `hoerlabor-loops` ZIP & JSON inkl. Einmal-Migration bestehender `custom:loop_packages`-Einträge.
  - Song-Bibliothek mit Fortschritts-Badges (Versuche, Bestwert, höchstes Tempo, **„sitzt ✓“**).
  - **WSOLA Time-Stretching (`core/audio/stretch.js`):** Reine, Node-testbare JS-Implementierung für 70–100 % Tempo in 5-%-Schritten ohne Tonhöhenänderung, In-Memory-Cache pro `(Loop, Tempo)` und sample-genaue Wiedergabe von Mix + Vocal-Guide über zwei synchron gestartete `AudioBufferSourceNode`s.
  - A–B-Bereichsregler, Einzähler (4 Klicks im Tempo), Mix↔Guide-Slider, Guide-Mute und „Guide stumm beim Aufnehmen“.
  - Karaoke-Silben-Highlight, Piano-Roll-Streifen (inkl. persönlichem Fokusbereich) und Live-Pitch-Punkt.
  - Durchgangs-Aufnahme mit Latenz-Kompensation (`device:latencyMs`), Scoring (`modules/looper/scoring.js`: Tonhöhen-Treffer ±50 Cent, Timing Ø in ms, Silben-Farbstreifen, Toggle **„Oktave egal“**), Aufbewahrung (bester Take + max. 5 letzte Versuche), **Gold-Take-Link** direkt in `vokalmap` und optionaler **KI-Tipp** (`looper_tip`, `MEDIUM`, Schema `{gehört:[{zeit,text}], deutung, cue, uebung}`).
- **Diagnose & Kalibrier-Assistent (`modules/diagnose/`, erreichbar über Einstellungen & „Mehr“ → System):**
  - Live-Systemstatus (Mikro-Filter, Sample-Rate, AudioContext-Latenz, persistenter Speicher, SW/Version `1.1.0`, API-Key ja/nein, heutige KI-Kosten) + „Diagnose kopieren“.
  - **5-Klick-Round-Trip-Latenztest** (`modules/diagnose/logic.js`) mit Onset-Erkennung → speichert `device:latencyMs` für den Looper.
  - Geführter **Ring-Kalibrier-Assistent** (5 s Messung auf Referenzton → Berechnung & Speichern von `calibrationOffsetDb`, mit Zurücksetzen).
- **App-Erweiterbarkeit & Wartung:**
  - Registry-basierte Export-/Import-Validierung (`core/registry.js`, `core/export.js`, `schemas/export.schema.json`), universeller JSON+ZIP-Importer (Alt-Backups v1.0.0 bleiben kompatibel).
  - Gruppierte Navigation: 5 anpinnbare Haupttabs + „Mehr“-Bottom-Sheet nach Gruppen (*Abend, Messen, Archiv, Song-Training, Spiele, System*).
  - `.nojekyll`, `APP_VERSION = 1.1.0`, Service Worker `hoerlabor-pocket-v2`, `CHANGELOG.md`, E2E-Harness im Repo (`npm run verify`).

---

## 2. Verifikation Stufe 3 („Done when“)

| # | Kriterium | Status | Evidenz |
|---|---|---|---|
| 1 | PC-Packer liest Duett/`#RELATIVE`/cp1252 & baut Paket aus 2–3 echten Songs (mit & ohne Stem) | ✅ | `pytest` 8/8 grün; `out\looper_real_3songs.zip` aus 3 echten Songs (Bon Jovi *It's My Life* + Backstreet Boys *Everybody* mit Vocal-Stems aus Melody Mania `Generated\Songs`, Bon Jovi *Bed Of Roses* ohne Stem → 6 Loops, 4 mit Guide); Web-UI-API (`/api/songs`, `/api/song`) mit 571 Songs verifiziert |
| 2 | Loop-Timing synchron (±50 ms) | ✅ | `test_packer_synthetic_timing_sync_within_50ms`: synthetischer Song mit Sinus-Bursts exakt auf Silbenzeiten geschnitten & Opus-kodiert → Onset-Abweichung < 50 ms |
| 3 | Tempo 75 % pitch-treu & klickfrei | ✅ | Node-Test `WSOLA 75 % Tempo`: 440 Hz → **440,0 Hz (0,1 Cent Abweichung)**, Dauer ×1,33, max. Sample-Sprung `0,035` (klickfrei) |
| 4 | Aufnahme + Scoring (hoch vs. verstimmt) | ✅ | Unit-Test (`Good=100 % (-10 ms)`, `Detuned=0 %`, `OktaveEgal=100 %`) + Playwright-E2E auf A4-Fake-Audio (`100 %` Treffer + Gold-Take in Vokal-Map) |
| 5 | Latenztest plausibel & im Looper genutzt | ✅ | Unit-Test 5-Klick-Detektor (120 ms Soll → **119 ms Median**, 5/5 Klicks) + E2E (`device:latencyMs = 95 ms` in Diagnose gespeichert und im Looper-Player aktiv angezeigt & genutzt) |
| 6 | Neue Nav, Looper, Diagnose, Kalibrierung (390×844), Alt-Tests & Alt-Exporte | ✅ | `npm run verify`: **13/13** Unit-Tests (Node + Browser), 0 Konsolen-/Page-Fehler, Alt-Export v1.0.0 ZIP importiert, Screenshots `11-more-sheet.png` bis `15-looper-scored.png` visuell geprüft |
| 7 | Looper funktioniert offline nach Import | ✅ | Playwright Offline-Test (`setOffline(true)` + SW Reload `#looper`): importierte Loops laden und spielen fehlerfrei offline |
| 8 | Echte KI-Calls nur wenn Key vorhanden (< $2) | ✅ | 2 echte Gemini-4-Neon-Calls verifiziert: PC Flow-Tipp (`LOW`, **$0,0137**) + Looper-Tipp (`MEDIUM`, **$0,0245**, Schema `{gehört, deutung, cue, uebung}` valide) → Gesamt **$0,0382** (< $2,00) |

## 3. Fresh-Eyes-Review & behobene Punkte
Vor Abschluss wurde ein unabhängiger Code- & Screenshot-Review durchgeführt und u. a. behoben: sauberer Aufnahme-/Timer-Abbruch inkl. WakeLock-Release in `looper`, Beseitigung eines +20-ms-Offsets im Latenztest + Unmount-Guards gegen Tab-Wechsel, konsistentes Favoriten-Lösen im „Mehr“-Sheet, Zeitstempel im Standard-ZIP-Namen der PC-Web-UI (kein Überschreiben mehrerer Songs am selben Tag), engeres Stem-Matching bei kurzen Namen, einzeilige 7-Spalten-Tempo-Leiste, worttreues Karaoke-Spacing ohne Innenlücken sowie Platzierung der Ergebnis-Karte direkt unter dem Player.


---

# Song-Karten: Englische High Notes + Flow (`v1.2.0`, 2026-11-27)

## 1. Was neu gebaut wurde

### PC-Exporter (`C:\Users\Nico-\Documents\Hoerlabor-PC\`)
- **Einstieg (`songkarten_bauen.cmd`, `hoerlabor_pc/cli/songkarten_bauen.py`):** Nutzt das bestehende Python-3.11-`.venv` und den erweiterten UltraStar-Parser (`hoerlabor_pc/ultrastar.py`: jetzt inkl. führender **und** nachgestellter Wort-Leerzeichen sowie `~s`/`~r`-Melisma-Endungen; Original-TXT-Dateien werden niemals verändert). Blockiert vor schweren Audio-/KI-Läufen solange `MelodyMania*.exe` läuft (außer `--force`).
- **Song-Auswahl (`hoerlabor_pc/selection.py`):** Priorität (1) `--auswahl <csv/xlsx>` (Stdlib-`.xlsx`-Leser ohne Zusatzpaket; Artist/Title/optional Mode & Favorit), (2) read-only Oracle/QDJ-Spielhistorie (`Melody Mania\queue_dj\stamm.txt`, `singartblaetter.txt`, `playlog.txt` – 521 zugeordnete Songs nach Spielhäufigkeit, inkl. Modus-Ableitung aus den Singartblättern), (3) Fallback alle englischen Songs (`#LANGUAGE: English` oder Stoppwort-Heuristik, max. 150).
- **Transposition, Oktav-Prüfung & Kandidaten (`hoerlabor_pc/songcards.py`):**
  - Globales `--transponieren ±n` + `[transpositions]` pro Song in `config.toml` vor dem Fokusbereich-Filter (Nico G4–C5, Thomas F#4–B4).
  - Oktav-Prüfung (optional aus externer Datei + Median-Check C3–A4 + Vocal-Stem-Autokorrelation); auffällige Songs werden mit `oktave_pruefen = true` markiert und nur in der exportierten Kopie um ±12 Halbtöne korrigiert.
  - **High-Note-Karten:** Wortweise zusammengeführte gehaltene Noten ≥ 0,40 s (inkl. `~`-Melisma mit ≥ 60 % Dauer im Fokusbereich), Ranking `Dauer × Höhe` (+ Golden-Note-Bonus), max. 8 Karten/Song/Person, Deduplizierung gleicher `(word, midi)`, deterministische inhaltsbasierte Karten-IDs (`<song>_h_<word>_<midi>`), gemeinsame Treffer als `person: "beide"`.
  - **Flow-Karten:** Dichte Zeilen (> 85. Perzentil des Songs oder > 6 Silben/s, Top 6/Song) für die Top 30 Songs nach Gesamtdichte (oder `--flow-songs <csv>`).
- **Gemini-4-Anreicherung (`hoerlabor_pc/gemini.py`):** 1 Request pro Song (`thinkingLevel: MEDIUM`, `maxOutputTokens: 8192`), byte-identischer statischer Prompt-Block mit allen 21 Vokal-IDs aus `data/vowels.json` + deutschen Beispielen (Implicit Caching), resumierbarer Disk-Cache mit Payload-Hash (`out/songkarten/cache/<song-id>.json`), sequenziell (4 Worker mit Kostenlimit-Schutz) oder optional `--batch` (`:batchGenerateContent`, 50 % Rabatt).
- **Snippets, Paket & Bericht:** 2,5-s-Kontext-Snippets um jedes High-Note-Wort (Vocal-Stem bevorzugt, sonst Mix) als lautheitsnormalisiertes Opus/OGG Mono 64 kbps (`loudnorm`). Export als `hoerlabor-songcards` v1 ZIP (`schemas/songcards.schema.json`) nach `Hoerlabor-PC\out\songkarten_<datum>.zip` + automatische Kopie nach `G:\Meine Ablage\Singen\Hoerlabor-Sync\`, plus `bericht_songkarten.md`.

### Handy-Modul `songkarten` (M-J, Gruppe „Song-Training“, `v1.2.0`)
- **Registry-Import & Export (`modules/songkarten/index.js`, `modules/songkarten/logic.js`):**
  - Importiert `hoerlabor-songcards` v1 ZIP & JSON über den universellen Importer (Karten als `type: "song_card"`, Audio-Snippets als Blobs). Re-Import aktualisiert Karten per `id` und behält den Leitner-Fortschritt (`type: "song_card_progress"`).
  - Trainingsfortschritt wird über Registry-`exportTypes: ['song_card', 'song_card_progress']` im Personen-ZIP mitgesichert.
- **4 Ansichten:**
  - **Training (Default):** Tagesziel-Fortschrittsring (Standard 10, einstellbar 5/10/15/20), Leitner-Box-Zähler (`Wackelt`, `Neu`, `Sitzt`), Filter (Modus, Vokal, Song, „Nur meine“).
  - **Songs:** Volltextsuche → Detailansicht aller High- & Flow-Karten eines Songs mit Direktstart ins Training oder in „Vor dem Song“.
  - **Vokale:** Gruppiert nach `vokal_id` (IPA + Beispielwort) mit Direkt-Sprung in die passende Zelle der 2D-Vokal-Map (`vokalmap` unterstützt jetzt `opts.vowelId` / `opts.pitchNote`).
  - **Vor dem Song:** Große, offline lesbare Flow-Karten (mit hervorgehobenen `|`-Atemzeichen, Silbengruppen, Aussprache-Badges und High-Note-Übersicht) bei aktivem Screen Wake Lock.
- **High-Card-Flow & Verknüpfungen:**
  - Riesiges Zielwort, Zeile mit markiertem Wort, Hinweiszeilen (Halte-Vokal, Diphthong, Konsonant, Tipp), `▶ Kontext (2,5 s)`, `🔊 Drone <Zielton>`, `🎙 Singen (5 s)` (450-ms-Drone-Referenzcue → saubere 5-s-Aufnahme ohne Lautsprecher-Übersprechen, Live-Pitch-Punkt im ±30-Cent-Band, automatische Wiedergabe) → Mini-Ergebnis (`getroffen ✓ / zu tief / zu hoch` + Ring vs. Baseline).
  - **⭐ Gold speichern** → legt `gold_take` direkt in der passenden `(vokal_id, Zielton)`-Zelle der Vokal-Map ab.
  - **🃏 Als A5-Challenge-Karte merken** → legt Challenge-Karte in `karten` (M-G) mit `cue = halte_vokal_hinweis` und `droneNote = Zielton` an (Seed-Karten von M-G bleiben per KV-Flag geschützt).
  - **✨ KI-Feedback zum Versuch** (`song_card_feedback`, `MEDIUM`, Schema `{getroffen, vokal_ok, gehört, cue}` in `core/ai.js`).
  - **Leitner-Light:** 3 Boxen (`Neu` → `Wackelt` → `Sitzt`), Fälligkeitsreihenfolge `Wackelt` → `Neu` → `Sitzt` alle ~5 Sessions.
- **PWA & Version:** `APP_VERSION = '1.2.0'`, `package.json = 1.2.0`, Service Worker `hoerlabor-pocket-v3` (alle neuen Dateien + `schemas/songcards.schema.json` offline gecacht).

---

## 2. Verifikation Song-Karten („Done when“)

| # | Kriterium | Status | Evidenz |
|---|---|---|---|
| 1 | Parser (normal, Duett, `#RELATIVE`, BOM/cp1252, Melisma) + Oktav-Warnung | ✅ | `pytest` **14/14 grün** (`test_ultrastar.py` + `test_songcards.py` + `test_packer.py`), inkl. führender & nachgestellter Wort-Leerzeichen, `~s`-Melisma & Vocal-Stem-Oktavprüfung |
| 2 | Dry-Run auf ~10 echte Songs (Augentest) | ✅ | `songkarten_bauen --dry-run --max-songs 10` (`out\bericht_dryrun_10.md`): 56 High-Notes & 39 Flow-Zeilen aus den meistgespielten QDJ-Songs (u. a. *Walkin' On The Sun*, *The Scientist*, *What's Up?*, *With Or Without You*) |
| 3 | AI-Lauf auf 5 echte Songs + Resume | ✅ | Lauf 1 (`bericht_test5.md`): 5 Songs mit `gemini-4-neon` (`MEDIUM`, **$0,2437**), **15/15 (100 %)** auf `vowels.json`-IDs gemappt; Lauf 2 (`bericht_test5_resume.md`): **0 neue KI-Calls / 5 aus Cache ($0,0000)** |
| 4 | Voll-Lauf innerhalb $5-Kostenlimit (Top 60 Songs) | ✅ | Top 60 englische QDJ-Songs → **55 Songs mit Karten**, **307 High-Notes** (307/307 loudnorm OGG-Snippets, 300/307 = 97,7 % auf `vowels.json`-IDs gemappt) + **118 Flow-Karten**; kumulierte KI-Gesamtkosten über alle Läufe **$3,03** (< $5,00 Limit); `songkarten_2026-11-27.zip` in `Hoerlabor-PC\out\` & `G:\Meine Ablage\Singen\Hoerlabor-Sync\` + `bericht_songkarten.md` |
| 5 | Handy: Import → Training → Singen → Playback → getroffen/zu tief → Gold in Vokal-Map → Re-Import behält Fortschritt | ✅ | `npm run verify`: **14/14 Unit-Tests** (Node + Browser) & Playwright-E2E auf 390×844 mit Fake-A4-Audio: Import, `getroffen ✓` (A4), `zu tief` (C5), Gold-Take in Vokal-Map (`aI @ A4`), Re-Import aktualisiert Tipps & behält `Sitzt: 1` |
| 6 | A5-Link, Offline nach Import, 390×844 Screenshots, Alt-Tests grün | ✅ | A5-Challenge-Karte in `karten` verifiziert; Offline-SW-Reload (`#songkarten`) zeigt importierte Karten; Screenshots `16-songkarten-training.png` bis `20-songkarten-flow.png` visuell geprüft; 0 Konsolen-/Page-Fehler; alle Alt-Tests & Alt-Exporte grün |

## 3. Fresh-Eyes-Review & behobene Punkte
Ein unabhängiger Fresh-Eyes-Review fand und behob vor Abschluss u. a.: Endlosschleife bei `⏭ Weiter` wenn alle Karten auf `Sitzt` stehen, echte Wirkung des „Nur meine“-Filters, Zähler-Stabilität (`Wackelt/Neu/Sitzt`) nach dem Bewerten, Race-Guard & 450-ms-Drone-Cue vor Mikro-Aufnahme gegen Lautsprecher-Übersprechen, Offline-Schutz bei KI-Feedback ohne leere Audio-Queue, KV-basiertes Seed-Flag in `karten` (damit ein A5-Link die Standardkarten nicht unterdrückt), Payload-Hash & Wortprüfung im PC-KI-Cache, deterministische inhaltsbasierte Karten-IDs für stabile Re-Imports, strenge ≥ 60-%-Fokusdauer-Prüfung bei Melismen sowie Budget-Begrenzung im `--batch`-Modus.


---

# Duo-Spiele (`v1.3.0`, 2026-11-27)

## 1. Was neu gebaut wurde

- **Modul `duo` (`M-L`, Gruppe `games` / „Spiele“, Branch `feature/duo-spiele`):**
  - Gemeinsamer Pass-the-Phone-Spieleabend für **Nico & Thomas** (plus optionale Gäste mit eigener Punktzählung), komplett offline spielbar und optimiert für abgedunkelte Wohnzimmer (High-Contrast Dark-Theme, große Flip-Karten, Privatsphäre-Screens, Einhand-Bedienung, Haptik mit Klick-Fallback).
  - **8 Spiele:**
    1. **Technik-Roulette (verdeckt):** Privatsphäre-Screen („Handy zu dir drehen“) → Flip-Karte (Modus, 1-Satz How-to, stimmschonende Alternative) → Partner rät aus 4 Optionen → Co-op-Punkte & Modus-Statistik (erkannt vs. gesungen).
    2. **Sofa-Regisseur + Regie-Joker:** Geheime Schauspiel-Karten mit Versteck-Schritt & „Zu anstrengend? → Falsett-/leise Variante“ + 1 Regie-Joker pro Person pro Abend.
    3. **Blind-A/B-Quiz:** Spielt zwei eigene Takes blind in zufälliger Reihenfolge (`gold_take`, `quick_check`, `loop_attempt`, `falsett_run`), smarte Paarauswahl (gleicher Vokal/Tonhöhe, früh vs. spät, mit/ohne „Anker“), Auflösung mit Metadaten + LTAS-Ähnlichkeit + Übereinstimmung + optionale **✨ KI-Begründung** (`duo_quiz_explain`, `MEDIUM`, Schema `{freier, gehört:[{take,zeit,text}], worauf_achten}`).
    4. **Echo-Battle (co-op):** Drone-Sequenzer spielt 3–5 Noten im Komfort- oder optionalen Falsett-Bereich (Level 1 Schritte → Level 2 Terzen → Level 3 Quinten/Flip); beide wiederholen nacheinander; Pitch-Engine bewertet ±30 Cent pro Note; Team-Punkte, Streak & Level-Up.
    5. **Summ-Rätsel:** 10-s-Aufnahme, Weitergabe-Screen, Replay, optionaler **✨ KI-Tipp** nach 2 Fehlversuchen (`duo_hum_hint`, `LOW`, Schema `{tipp}` – verrät nie den Titel), Auflösung über Titel-Eingabefeld.
    6. **Co-op-Abend-Bingo 3×3:** Editierbarer Pool, automatische Ticks aus App-Events (`ampel:reset`, `gold:saved`, `loop:mastered`, `songcard:rated`, Echo L3, Quiz, Roulette, Regisseur, Pausen-Spiel, Summ-Rätsel, Joker), manuelles Abhaken für den Rest, Feier-Banner & Haptik bei Linie/Vollkarte.
    7. **Pausen-Spiele:** 2–3 Min stimmschonende Aktivitäten inkl. Countdown & optionalem Live-Leise-Pegelmeter; Direkt-Button **„🎲 Pausen-Spiel“** erscheint chirurgisch in der Reset-Ampel bei Gelb/Rot und schreibt über `logAmpelReset()` den Reset direkt in M-B.
    8. **Song-Challenge (bedingt aktiv bei vorhandenem `songkarten`-Modul):** Zieht eine zufällige High-Note-Karte der aktiven Person mit Hinweis, Zielton-Drone, 5-s-Singen + Pitch-Engine-Urteil & Partner-Urteil (✓/✗).
  - **Abend-Session (`modules/duo/session.js`):** Starten/Beenden, Live-Scorebar, Highlights, 4–6-zeilige deutsche Zusammenfassung + 1-Tap **„📓 Ins Tagesform-Log übernehmen“** (schreibt `evening_log` für Nico & Thomas in M-C).
  - **5 deutsche Decks (`data/decks/*.json`, je ≥ 30 Karten):** `roulette.json` (32), `regisseur.json` (32), `joker.json` (30), `bingo.json` (32), `pausen.json` (30) + **Deck-Editor** (hinzufügen, bearbeiten, deaktivieren, JSON/ZIP-Export/-Import über Registry) + **✨ Neue Karten generieren** (`duo_generate_cards`, `LOW`) mit Vorschau zum Behalten/Verwerfen pro Karte.
  - **Chirurgische Erweiterungen bestehender Module:** Minimale `appState.emit(...)`-Aufrufe (`ampel:reset`, `ampel:level`, `gold:saved`, `loop:mastered`, `songcard:rated`) + Pausen-Spiel-Button bei gelber/roter Ampel; sonst unverändert.
  - **PWA & Version:** `APP_VERSION = '1.3.0'`, `package.json = 1.3.0`, Service Worker `hoerlabor-pocket-v4` (inkl. aller `data/decks/*.json` & `modules/duo/*.js`).

## 2. Verifikation Duo-Spiele („Done when“)

| # | Kriterium | Status | Evidenz |
|---|---|---|---|
| 1 | Kompletter Abend-Smoke-Lauf + Screenshots 390×844 | ✅ | `npm run verify`: Start (mit Gast Lisa) → Roulette → Regisseur + Joker → Echo-Battle (Fake-Audio, exakte Cent-Abweichung) → Blind-A/B-Quiz → Summ-Rätsel → Song-Challenge → Ampel Gelb → Pausen-Spiel → Reset geloggt (Ampel wieder Grün + Bingo-Feld „Reset eingehalten“ auto-ticked) → Bingo-Linie → Ende → Zusammenfassung im M-C Tagesform-Log; Screenshots `21-duo-hub.png` bis `27-duo-summary.png` (390×844) geprüft |
| 2 | Logik-Tests (kein Karten-Repeat, Bingo-Linien, Echo-Scoring) | ✅ | `npm test` + Browser `/tests/index.html`: **16/16 Tests grün** (Test 15 & 16 prüfen 10/10 Ziehungen ohne Repeat + Exhausted, Bingo 1/2/8 Linien + Auto-Tick, Echo Gut 100 % vs. Verstimmt 0 %, Quiz-Paarauswahl, Summary, Registry `M-L` & 3 neue KI-Schemas) |
| 3 | KI-Features mit Mock + je 1 echter Call (< $1) | ✅ | Alle 3 Features im E2E mit Mock verifiziert + 3 echte `gemini-4-neon`-Calls (alle im 1. Versuch valides Schema): `duo_quiz_explain` (`MEDIUM`, **$0,0206**), `duo_hum_hint` (`LOW`, **$0,0060**), `duo_generate_cards` (`LOW`, **$0,0175**) → Gesamt **$0,0441** (< $1,00) |
| 4 | Offline-Modus, chirurgische Alt-Modul-Änderungen & Regression | ✅ | Offline-SW-Reload auf `#duo`: Decks laden offline, KI-Button meldet *„Offline – später“*; Alt-Module nur mit Event-Emits & Ampel-Button erweitert; alle 14 Alt-Tests, Alt-Backups & E2E-Flows weiter grün (0 Konsolen-/Page-Fehler) |

## 3. Fresh-Eyes-Review & behobene Punkte
Ein unabhängiger Fresh-Eyes-Review fand und behob vor Abschluss u. a.: Serialisierungs-Mutex für `updateDuoSession` gegen Lost-Update-Races bei gleichzeitigen Bingo-Auto-Ticks (`ampel:reset` + `pauseGamesCompleted`), `await render()`-Reihenfolge & Drone-Stopp in Echo-Battle/Song-Challenge, WakeLock-Freigabe beim Beenden/Wechseln, Personen-Switch-Neuladen in Song-Challenge, Schutz gegen doppelte KI-Anfrage im Blind-Quiz & fehlende Audio-Blobs, idempotente Bingo-Linien-Wertung (`rewardedLines`) gegen Doppel-Punkte, Versteck-Schritt in Sofa-Regisseur, Umbruchschutz für lange Wörter im 3×3-Bingo-Raster bei 390 px, Scroll-to-Top bei der Abend-Zusammenfassung sowie Entfernung eines englischen Begriffs („Review“ → „Vorschau“).
