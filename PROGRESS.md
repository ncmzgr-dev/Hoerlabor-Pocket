# PROGRESS – Hörlabor Pocket

## Status: Abgeschlossen (alle 6 Milestones verifiziert)

## Done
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

## Open Questions / Next (für Nico)
- Repo auf GitHub pushen & GitHub Pages aktivieren (bewusst nicht automatisch gepusht).
- Einmalige Handy-Kalibrierung gegen den Desktop Warmup Trainer durchführen (Anleitung in `README.md`).
