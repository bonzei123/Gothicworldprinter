# Gothic Print Worlds

**Die Mine der Kolonie — als Tischwelt, nicht als Remake.**

Desktop-first Web-Werkstatt: Gothic-1/2-Weltmeshes (**nativ** `.ZEN` / `.MSH` / `.MRM` / `.VDF`, oder GLTF/OBJ/STL) im Browser kartieren, in Chunks zerlegen und für den 3D-Druck vorbereiten.

Metaphern: **Atlas** · **Peel Mode** · **Chunk Grid** · **Druckschmiede**

Repo: [bonzei123/Gothicworldprinter](https://github.com/bonzei123/Gothicworldprinter)

---

## Schnellstart mit Docker

Voraussetzung: Docker + Docker Compose.

```bash
git clone https://github.com/bonzei123/Gothicworldprinter.git
cd Gothicworldprinter
docker compose up --build
```

Im Browser öffnen: **http://localhost:7654**

Health-Check: `http://localhost:7654/healthz` → `ok`  
Converter-API: `http://localhost:7654/api/health` → `{"ok":true,…,"projects":"v1"}`  
Projekte: `http://localhost:7654/api/projects`

Stoppen: `Ctrl+C` bzw. `docker compose down`

Ein Container: **nginx** (UI) + **ZenKit-Konverter** (FastAPI). `docker-compose.yml` nutzt `network_mode: bridge` (Docker-Default-Bridge), damit Compose **kein** neues Projekt-Netzwerk aus den knappen Default-IPAM-Pools anlegt — wichtig auf Synology NAS.

Persistente Projekte/Karten liegen unter **`/data/projects/<slug>/`** im Container (Compose-Volume `gothic-print-worlds-data`). So importierst du z. B. G1/G2 einmal und öffnest später den Cache ohne Neu-Konvertierung.

### Synology: Daten-Volume mounten

Standard ist ein benanntes Docker-Volume. Für einen sichtbaren DSM-Ordner in `docker-compose.yml` den Bind-Mount setzen:

```yaml
services:
  gothic-print-worlds:
    # …
    network_mode: bridge
    ports:
      - "7654:80"
    volumes:
      # DSM-Freigabe anpassen — Ordner vorher in File Station anlegen
      - /volume1/docker/gothic-print-worlds/data:/data
    environment:
      GPW_DATA_DIR: /data
```

Dann:

```bash
mkdir -p /volume1/docker/gothic-print-worlds/data
docker compose up --build -d
```

Struktur auf dem NAS:

```text
…/data/projects/
  g1-kolonie/
    project.json          # Name, Layer-Tags, optionale Meshes.VDF-Mount-Refs
    meshes/
      mesh-001.obj        # gecachte konvertierte Geometrie
      …
```

In der UI: nach dem Import **Als Projekt speichern**, später unter **Projekte / Karten** → **Öffnen**.

### Troubleshooting: kein freier IPv4-Pool

Fehler z. B.:

```text
failed to create network …_default: could not find an available,
non-overlapping IPv4 address pool among the defaults to assign to the network
```

1. Neueste `docker-compose.yml` von `main` pullen (`network_mode: bridge`).
2. Alternativ ohne Compose-Netzwerk, nach erfolgreichem Build:

```bash
docker build -t gothic-print-worlds:v1 .
docker run -d --name gothic-print-worlds --restart unless-stopped -p 7654:80 gothic-print-worlds:v1
```

3. Optional: altes Compose-Netzwerk entfernen (`docker network ls`, dann `docker network rm …`), wenn es hängt.

### Troubleshooting: `GLIBCXX_3.4.32' not found` (ZenKit)

Der Konverter braucht `libstdc++` mit **GLIBCXX_3.4.32+** (Debian **trixie** / GCC 14). Ältere Images auf Bookworm crashen beim Import von `zenkit/native/linux-x64.so`. Neueste `Dockerfile` von `main` pullen und neu bauen:

```bash
docker compose up --build -d
```

Im Image prüft der Build `strings …/libstdc++.so.6 | grep GLIBCXX_3.4.32`.

---

## Nativer Gothic-Import (kein Blender)

1. Aus dem Spiel `Data/Worlds.vdf` (o. ä.) die Welt extrahieren **oder** die VDF direkt in die Schmiede ziehen.
2. **Meshes.vdf** aus demselben `Data`-Ordner mitgeben (UI-Button, zweiter Drop, oder Data-Volume — siehe unten). Ohne Mesh-Archiv bleiben ~tausende VOB-Visuals ungelöst.
3. `WORLD.ZEN` / `NEWWORLD.ZEN` (Gothic 1 / 2) — oder `.MSH` / `.MRM` — per Drag & Drop in den Atlas.
4. Der Container wandelt per **ZenKit** → OBJ und lädt das Mesh. Statuszeile zeigt Vertices/Faces, **ungelöste VOBs** und gemountete VDFs.

Smoke-Test ohne Spiel-Assets:

- http://localhost:7654/fixtures/mesh0.mrm herunterladen und reinziehen
- oder http://localhost:7654/fixtures/fixture.vdf (enthält `MESH0.MRM`)

CLI-Check:

```bash
curl -sS -F "file=@fixtures/mesh0.mrm" -D - -o /tmp/mesh0.obj \
  http://localhost:7654/api/convert | head
# → X-GPW-Format: mrm, X-GPW-Vertices, X-GPW-Faces, X-GPW-BBox
```

Welt + Meshes (VOB-Auflösung):

```bash
curl -sS -D - -o /tmp/WORLD.obj \
  -F "file=@/path/to/WORLD.ZEN" \
  -F "meshes=@/path/to/meshes.VDF" \
  http://localhost:7654/api/convert
# → X-GPW-Unresolved-Vobs sollte stark fallen (G1 WORLD: ~7378 → ~164)
# → X-GPW-Mounted-Vdfs: meshes.VDF
```

GLTF/GLB, OBJ und STL bleiben unverändert nutzbar (ohne Konverter).

### Docker: Spiel-`Data` mounten (NAS)

Port **7654**, `network_mode: bridge` bleiben unverändert. Für automatisches Co-Mount von `meshes*.vdf`:

```bash
# Synology / NAS — Host-Pfad anpassen
export GOTHIC_DATA_DIR=/gothic-data
docker compose -f docker-compose.yml -f docker-compose.gothic-data.example.yml up --build -d
```

Oder `docker-compose.gothic-data.example.yml` nach `docker-compose.override.yml` kopieren und den Volume-Pfad setzen:

```yaml
volumes:
  - /volume1/games/Gothic/Data:/gothic-data:ro
environment:
  GOTHIC_DATA_DIR: /gothic-data
```

`GET /api/health` meldet dann `gothicDataDir` und gefundene `sidecarVdfs`. Ohne Volume einfach `meshes.VDF` im Browser mit der Welt droppen.

---

## Lokal mit npm (Entwicklung)

Voraussetzung: Node.js 20+ (empfohlen 22) und Python 3.12+ für den Konverter.

```bash
git clone https://github.com/bonzei123/Gothicworldprinter.git
cd Gothicworldprinter
npm install
# Terminal 1 — Konverter
pip install -r converter/requirements.txt
uvicorn app:app --app-dir converter --host 127.0.0.1 --port 8080
# Terminal 2 — UI (proxied /api → :8080)
npm run dev
```

Vite zeigt die lokale URL (meist `http://localhost:5173`).

Produktionsbuild ohne Docker:

```bash
npm run build
npm run preview
```

(`preview` ohne Konverter — Native-Import braucht Docker oder den lokalen uvicorn.)

---

## Was kann v1?

| Feature | Status |
| --- | --- |
| Workshop-Shell (Atlas + Werkzeugkasten), DE-UI | umgesetzt |
| Drag & Drop: ZEN, MSH, MRM, VDF (+ GLTF/OBJ/STL) | umgesetzt |
| Multi-VDF / Meshes.vdf Co-Mount (VOB-Auflösung) | umgesetzt |
| ZenKit-Konverter im Docker (→ OBJ → Atlas) | umgesetzt |
| Import-Liste mit Schicht-Tags | umgesetzt |
| OrbitControls, Welt einpassen, Bodenraster | umgesetzt |
| Terrain vs. Props (Heuristik + manuell) | umgesetzt |
| Chunk Grid, Zellengröße, Mehrfachwahl | umgesetzt |
| Scale / Zoll-Presets | umgesetzt |
| Peel Mode (hebt ARCH / Vegetation / VOBs) | umgesetzt |
| World.mesh → Terrain / ARCH / Vegetation (Material + Topologie) | umgesetzt |
| Chunk-Export STL / 3MF (Sockel, AABB-Clip, multi-body Infill) | umgesetzt |
| Print-Ready-Checkliste | Backend Watertight/Manifold |
| Persistente Projekte / Karten (`/data/projects`, DE-UI) | umgesetzt |
| Projekt öffnen ohne Neu-Konvertierung (OBJ-Cache) | umgesetzt |

---

## Lizenz / Hinweis

Fan-Werkzeug für Maker. Kein offizielles Gothic-Produkt. Nutze nur Assets, zu deren Verwendung du berechtigt bist. ZenKit / Sample-Fixtures: MIT (GothicKit).
