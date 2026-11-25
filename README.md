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

## 3. Handy-Kalibrierung gegen den Desktop Warmup Trainer

Jedes Handy-Mikrofon hat einen leicht anderen Frequenzgang im Bereich 2,8–3,4 kHz. So gleichst du den Ring-Wert einmalig an den Desktop-Warmup-Trainer an:

1. Desktop **Warmup Trainer** am Mini-PC starten und **Hörlabor Pocket → Live** auf dem Handy öffnen (Mikro starten, idealerweise Mikro-Check grün).
2. Beide Mikrofone etwa im gleichen Abstand (ca. 30–40 cm) positionieren.
3. Einen gleichmäßigen, gehaltenen Vokal (z. B. „ä“ oder „a“ auf E4) für 4–5 Sekunden gleichzeitig in beide Geräte singen.
4. Beide angezeigten Ring-Ratio-Werte (dB) vergleichen:
   - Beispiel: Desktop zeigt **−14,0 dB**, Handy zeigt **−17,5 dB** → Differenz = **+3,5 dB**.
5. In **⚙ Einstellungen → Audio & Kalibrierung** den Wert **`+3.5`** als **Kalibrier-Offset (dB)** eintragen und speichern.

*Tipp für den Drone:* Kabelkopfhörer oder Handylautsprecher nutzen – Bluetooth-Kopfhörer erzeugen 150–250 ms Verzögerung.

---

## 4. Export nach Google Drive & Backup

1. **⚙ Einstellungen → Speicher & Datensicherung → „ZIP exportieren“**.
2. Auf Android öffnet sich automatisch das Teilen-Menü (**Web Share API**): dort direkt **Google Drive** (z. B. deinen Synchronisations-Ordner) auswählen. Falls Teilen nicht verfügbar ist, wird die Datei `export_<person>_<datum>.zip` normal heruntergeladen.
3. Inhalt des ZIPs: `session.json` (Schema dokumentiert in [schemas/export.schema.json](./schemas/export.schema.json)) plus alle WAV-Aufnahmen im Unterordner `audio/`. **API-Keys werden niemals exportiert.**
4. Nach 14 Tagen ohne Export erinnert ein dezentes Banner oben in der App an die Sicherung.

---

## 5. Lokal entwickeln & Tests ausführen

Kein Build-Step, kein Framework. Einfach einen lokalen HTTP-Server im Repo-Ordner starten:

```powershell
python -m http.server 8080
```

- App öffnen: `http://localhost:8080/`
- Browser-Unit-Tests öffnen: `http://localhost:8080/tests/index.html`
- Headless-Unit-Tests (Node): `node tests/run-node-tests.mjs`

## Verwendete Drittanbieter-Bibliotheken

- `fflate` v0.8.3 (MIT-Lizenz, liegt lokal unter `/vendor/fflate.esm.js` und `/vendor/LICENSE-fflate.txt`) für ZIP-Export/-Import.
