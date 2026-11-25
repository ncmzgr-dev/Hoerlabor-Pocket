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
