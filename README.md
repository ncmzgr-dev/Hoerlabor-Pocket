# Hörlabor Pocket

Mobiles Gesangslabor als installierbare Web-App (PWA) für kurze Übe-Slots (10–30 Min), den Karaoke-Abend und schnelles KI-Feedback – direkt im Chrome-Browser auf dem Android-Handy, vollständig offline nutzbar (außer KI-Funktionen).

## Module im Überblick

- **⏱ Timer (M-A):** Warmup- & Slot-Timer (*15 Min kompakt*, *30 Min voll*, *Reset 2 Min*, *Cooldown 5 Min*), Atem-Takt per Vibration (oder Klick-Fallback), automatischer Drone und separater 15-Min-Nebentätigkeit-Wecker.
- **🚦 Ampel (M-B):** Karaoke-Abend Reset-Ampel mit 1-Tap-Eingabe (`Leicht` / `Schwer` / `Falsett/Reset`), Stoppuhr oder 3,5-Min-Schätzung, konfigurierbarer Regel (`reset_rule.json`) und Direktstart für die 2-Min-Reset-Routine.
- **📓 Log (M-C):** Tagesform-Log (Stimmfrische 1–5, Singzeit aus M-B vorausgefüllt, Pausen, Notiz, optionale 20-s-Sprachnotiz), Verlaufsdiagramm und **Wochen-Auswertung (KI)**.
- **🎙 Live (M-D):** Echtzeit-Tonhöhe (YIN, Toleranzband ±30 Cent „passt“), Ring-Ratio (**2,8–3,4 kHz** vs. 0,5–2,0 kHz) mit persönlicher Baseline, Helligkeit (Centroid), Drone und **⭐ Gold speichern** (fängt die letzten 3 s rückwirkend ein).
- **🌊 Falsett (M-E):** Geführte Falsett-Sirenen, 5-Ton-Läufe und Flip-Übungen (D4↔G4) mit ruhiger 5-s-Tonkurve, Trefferquote, höchstem stabilem Ton, Flip-Sprung-Bewertung und Selbstabhör-Aufnahme.
- **🗺 Vokale (M-F):** Interaktive 2D-Vokal-Map (aus dem Vokaltrainer übernommen), bis zu 3 Gold-Takes je Vokal × Tonhöhe × Person, **Ghost-Modus** (1/3-Oktav-LTAS-Kurven + Ähnlichkeit 1–5 kHz) und **KI-Vergleich**.
- **🃏 Karten (M-G):** A5-Referenzkarten (*Primer / Anker / Challenge*) pro Person, zufällig oder nach Typ ziehbar, mit Drone- & Gold-Take-Verknüpfung.
- **🩺 Check (M-H):** Geführter 60-s-Tagesform-Check (Sirene, 5 s Referenzton, kurze Phrase) mit Baseline-Vergleich (Grün/Gelb/Rot) und JSON-Export für Oracle.
- **✨ KI-Check (M-I):** 10-s-Schnellcheck mit Spektrum-Snapshot, Kennwerten und strukturiertem Gemini-4-Feedback.
- **🔁 Looper (M-K):** Problemstellen-Looper für schwierige Songzeilen aus UltraStar/Melody Mania (70–100 % Tempo ohne Tonhöhenänderung via WSOLA, Mix↔Vocal-Guide, Karaoke-Silben & Piano-Roll, Aufnahme + Scoring + Gold-Link in die Vokal-Map + optionaler KI-Tipp).
- **🎵 Song-Karten (M-J):** Englische High-Note- & Flow-Karten aus eurer UltraStar-Bibliothek mit Leitner-Light-Training (`neu` → `wackelt` → `sitzt`), Tagesziel-Ring, 2,5-s-Kontext-Snippet, Zielton-Drone, 5-s-Aufnahme + Live-Pitch-Band (±30 Cent) + Auto-Wiedergabe, **⭐ Gold-Take-Link** in die Vokal-Map, **🃏 A5-Challenge-Link**, optionalem KI-Feedback (`MEDIUM`) und großer Offline-Ansicht **„Vor dem Song“** (Bildschirm bleibt an).
- **🎲 Duo-Spiele (M-L):** Pass-the-Phone-Spieleabend für Nico & Thomas (+ optionale Gäste) – komplett offline: *Technik-Roulette (verdeckt)*, *Sofa-Regisseur + Regie-Joker*, *Blind-A/B-Quiz* aus eigenen Takes (+ optionaler KI-Begründung), *Echo-Battle (Co-op)*, *Summ-Rätsel* (+ optionalem KI-Tipp), *Co-op-Abend-Bingo 3×3* mit Auto-Ticks, *Pausen-Spiele* (direkt aus gelber/roter Ampel startbar → loggt Reset), *Song-Challenge* aus Song-Karten, 5 editierbare Decks (≥ 30 Karten) inkl. KI-Kartengenerator und 1-Tap-Abendzusammenfassung ins Tagesform-Log.
- **🔧 Diagnose & Kalibrierung:** Live-Systemstatus (Mikro-Filter, Latenz, Speicher, Version, KI-Kosten), 5-Klick-Round-Trip-Latenztest und geführter Ring-Kalibrier-Assistent gegen den Desktop Warmup Trainer.

Über die untere Leiste erreichst du deine **5 angepinnten Favoriten** sowie über **⋯ Mehr** alle Module nach Gruppen (*Abend, Messen, Archiv, Song-Training, Spiele, System*) – dort lassen sich Favoriten mit ★ jederzeit umstellen.

---

## 1. Installation auf Android (Chrome)

1. Projekt über **GitHub Pages** (HTTPS) öffnen – Mikrofonzugriff und PWA-Installation benötigen HTTPS.
2. In Chrome rechts oben auf das **Dreipunkt-Menü (⋮)** tippen → **„App installieren“** (oder **„Zum Startbildschirm hinzufügen“**).
3. Danach startet *Hörlabor Pocket* im Vollbildmodus ohne Adressleiste und funktioniert auch ohne WLAN/Mobilfunk.
4. Oben in der Leiste jederzeit zwischen **Nico** und **Thomas** umschalten – alle Werte, Gold-Takes, Karten und Logs sind strikt pro Person getrennt.

---

## 2. Gemini API-Key eintragen (optional für KI)

Der API-Key wird **ausschließlich lokal auf dem jeweiligen Handy** in IndexedDB gespeichert – niemals im Code, im Git-Repo oder im ZIP-Export.

1. Oben rechts auf **⚙ (Einstellungen)** tippen.
2. Im Abschnitt **Gemini KI & Kosten** den eigenen Google-AI-Studio-Key (`AIza…`) einfügen.
3. Modell wählen: Standard ist **`gemini-4-neon`**, schneller/günstiger ist **`gemini-4-hydrogen`**.
4. Tageslimit prüfen (Standard **1,00 $/Tag**). Jede Anfrage zeigt die geschätzten Token-Kosten.
5. **Offline-Verhalten:** Fällt das Netz aus, wird die KI-Anfrage lokal in die Warteschlange gelegt (*„offline – wird später gesendet“*) – Aufnahmen gehen nie verloren.

---

## 3. Diagnose, Latenztest & Handy-Kalibrierung

Unter **⚙ Einstellungen → 🔧 Diagnose & Kalibrierung** (oder **⋯ Mehr → System → Diagnose**) findest du alle Geräte-Checks an einem Ort:

- **Systemstatus & „Diagnose kopieren“:** Zeigt Mikro-Filter (Echo/Rauschen/AGC), Sample-Rate, AudioContext-Latenz, persistenten Speicher, Service-Worker/Version, AI-Key-Status (ohne Key-Anzeige) und heutige KI-Kosten.
- **5-Klick-Round-Trip-Latenztest:** Spielt 5 kurze Klicks ab, misst deren Verzögerung über das Mikrofon und speichert den Median pro Gerät (`device:latencyMs`). Der **Problemstellen-Looper** gleicht diesen Wert bei Aufnahmen automatisch aus.
- **Ring-Kalibrier-Assistent (gegen Desktop Warmup Trainer):**
  1. Desktop **Warmup Trainer** am Mini-PC starten und Handy im gleichen Abstand (ca. 30–40 cm) halten.
  2. Im Assistenten **„🎙 5 s auf Referenzton messen“** tippen und einen gleichmäßigen Vokal („ä“ oder „a“) halten.
  3. Den angezeigten Desktop-Ring-Wert (dB) eintragen → der Assistent berechnet `Offset = Desktop − Handy` und speichert ihn direkt (jederzeit mit **„Zurücksetzen (0 dB)“** löschbar).

*Tipp für Drone & Looper:* Kabelkopfhörer oder Handylautsprecher nutzen – Bluetooth-Kopfhörer erzeugen 150–250 ms Verzögerung.

---

## 4. Problemstellen-Looper & Paket-Import (PC ↔ Handy)

1. Am Mini-PC im Ordner `Hoerlabor-PC\` **`looper_packen.cmd`** per Doppelklick starten → öffnet die lokale Web-UI unter `http://127.0.0.1:8766` (stoppt nach 30 Min Leerlauf automatisch).
2. Person wählen (**Nico** / **Thomas** / **Beide**), Song suchen, Problemzeilen auswählen (oder Shortcuts **„Alle Zeilen ≥ G4/F#4“** / **„Alle Flow-Zeilen“**) und **„Paket bauen“** klicken.
3. Das ZIP (`hoerlabor-loops` v1) landet unter `Hoerlabor-PC\out\looper_<datum>.zip` und wird in den konfigurierten Google-Drive-Sync-Ordner kopiert.
4. Auf dem Handy in **🔁 Looper → „📦 Paket importieren“** oder **⚙ Einstellungen → „Paket / JSON importieren“** das ZIP auswählen. Danach funktioniert der Looper komplett **offline**.
5. Im Player lässt sich das Tempo in **5-%-Schritten (70–100 %)** pitch-treu absenken, Mix & Vocal-Guide mischen, ein Durchgang mit Kopfhörern aufnehmen & bewerten (inkl. **„Oktave egal“** für Falsett-Übungen) und jede gehaltene Silbe direkt als **⭐ Gold-Take** in die **Vokal-Map** übernehmen.

### Song-Karten (High Notes + Flow) bauen & importieren

1. Am Mini-PC im Ordner `Hoerlabor-PC\` **`songkarten_bauen.cmd`** starten → erzeugt `out\songkarten_<datum>.zip` (inkl. 2,5-s-Kontext-Snippets und deutscher Diktions-/Vokal-Hinweise) sowie `out\bericht_songkarten.md` und kopiert das ZIP in den Google-Drive-Sync-Ordner.
2. Auf dem Handy über **⋯ Mehr → Song-Training → 🎵 Song-Karten → 📦 Import** (oder **⚙ Einstellungen → Paket / JSON importieren**) das ZIP einspielen. Ein späterer Re-Import aktualisiert die Karten und behält deinen Leitner-Fortschritt.
3. Im Tab **Training** die fälligen High-Notes mit Kontext-Snippet, Drone und 5-s-Aufnahme üben; im Tab **Vor dem Song** vor dem Singen kurz die großen Flow-Karten überfliegen (Wake Lock aktiv, komplett offline).

---

## 5. Export nach Google Drive & Backup

1. **⚙ Einstellungen → Speicher & Datensicherung → „ZIP exportieren“**.
2. Auf Android öffnet sich automatisch das Teilen-Menü (**Web Share API**): dort direkt **Google Drive** (z. B. deinen Synchronisations-Ordner) auswählen. Falls Teilen nicht verfügbar ist, wird die Datei `export_<person>_<datum>.zip` normal heruntergeladen.
3. Inhalt des ZIPs: `session.json` (Schema dokumentiert in [schemas/export.schema.json](./schemas/export.schema.json)) plus alle Audio-Aufnahmen im Unterordner `audio/`. **API-Keys werden niemals exportiert.**
4. Nach 14 Tagen ohne Export erinnert ein dezentes Banner oben in der App an die Sicherung.
5. **Universeller Import:** Über **„Paket / JSON importieren“** lassen sich sowohl Loop-Pakete (ZIP/JSON) als auch ältere Session-Backups (ZIP/JSON), Routinen, Reset-Regeln, A5-Karten und Vokal-Maps einspielen.

---

## 6. Lokal entwickeln & Tests ausführen

Kein Build-Step, kein Framework. Einfach einen lokalen HTTP-Server im Repo-Ordner starten:

```powershell
python -m http.server 8080
```

- App öffnen: `http://localhost:8080/`
- Browser-Unit-Tests öffnen: `http://localhost:8080/tests/index.html`
- Headless-Unit-Tests (Node): `npm test` (bzw. `node tests/run-node-tests.mjs`)
- Komplett-Verifikation (Unit-Tests + Playwright-E2E + Mobile-Screenshots 390×844): `npm run verify`

## Verwendete Drittanbieter-Bibliotheken

- `fflate` v0.8.3 (MIT-Lizenz, liegt lokal unter `/vendor/fflate.esm.js` und `/vendor/LICENSE-fflate.txt`) für ZIP-Export/-Import.
