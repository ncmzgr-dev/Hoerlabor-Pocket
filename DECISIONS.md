# DECISIONS – Hörlabor Pocket

## Stufe 3 – Problemstellen-Looper + Ausbau (2026-11-27)

- **Python 3.11.9 statt 3.12 für `Hoerlabor-PC\.venv`:** Auf dem Mini-PC ist Python 3.11.9 installiert (kein 3.12); `tomllib` ist ab 3.11 in der Standardbibliothek, alle Pakete sind kompatibel. *Änderbar:* `.venv` jederzeit mit `py -3.12 -m venv .venv` neu anlegen.
- **Song-Ordner aus Melody Mania `Settings.json` übernommen:** Aktivierte Ordner (`#Songordner Mania`, `Ausrotiert 07.03.26`, `Best of Rotation`, `Neu Erstellt`, `songs`, `Youtube-Übungen`) plus `#UltrastarTXT\Input` sowie Melody Mania `Generated\Songs` als Stem-Ordner in `Hoerlabor-PC\config.toml` eingetragen. *Änderbar:* Pfade in `config.toml` anpassen.
- **Google-Drive-Sync-Ordner `G:\Meine Ablage\Singen\Hoerlabor-Sync`:** Google Drive ist unter `G:\Meine Ablage` eingebunden (mit vorhandenem Ordner `Singen`), ein eigener Sync-Unterordner existierte noch nicht → `Hoerlabor-Sync` als Standard in `config.toml` gesetzt (wird beim Export angelegt). *Änderbar:* `drive_sync_dir` in `config.toml` ändern.
- **Kein IndexedDB-Versions-Bump nötig:** Neue Daten nutzen bestehende Stores (`records` mit `type: "loop"` / `"loop_attempt"`, `blobs` für OGG/WAV, `kv` für `device:latencyMs` und `ui:pinnedNav`). *Änderbar:* DB-Migration erst einführen, wenn ein neuer Store zwingend wird.
- **Standard-Favoriten in Bottom-Nav (5 Tabs + „Mehr“):** `live`, `looper`, `timer`, `ampel`, `vokalmap` als Start-Favoriten; alle anderen Module sind 1 Tap entfernt im „Mehr“-Sheet und jederzeit anpinnbar. *Änderbar:* Pin-Stern im „Mehr“-Sheet.
- **„Sitzt ✓“-Badge im Looper:** Wird vergeben, sobald ein Versuch ≥ 80 % Treffer bei ≥ 95 % Tempo (oder ≥ 85 % bei ≥ 90 % Tempo) erreicht. *Änderbar:* Konstante `isLoopMastered()` in `modules/looper/scoring.js`.
- **Demucs optional (nicht vorinstalliert):** PyTorch + Demucs sind > 2 GB; `--stems-erzeugen` prüft auf vorhandenes `demucs` im `.venv` (oder `PATH`) und zeigt den exakten Installationsbefehl statt das `.venv` ungefragt aufzublähen. Vorhandene Melody-Mania-Stems (`Generated\Songs\*.vocals.ogg`) werden automatisch genutzt. *Änderbar:* `.\.venv\Scripts\pip install demucs` ausführen.
- **Opus/OGG via `imageio-ffmpeg`:** Vermeidet systemweite FFmpeg-Installation und liefert `libopus` projektlokal im `.venv`. *Änderbar:* System-FFmpeg über `ffmpeg_path` in `config.toml` überschreibbar.
