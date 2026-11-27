# Changelog – Hörlabor Pocket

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
