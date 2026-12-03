# Gothic Print Worlds

**Die Mine der Kolonie — als Tischwelt, nicht als Remake.**

Desktop-first Web-Werkstatt: Gothic-1/2-Weltmeshes (nach Offline-Export als GLTF/OBJ/STL) im Browser kartieren, in Chunks zerlegen und für den 3D-Druck vorbereiten.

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

Stoppen: `Ctrl+C` bzw. `docker compose down`

`docker-compose.yml` nutzt `network_mode: bridge` (Docker-Default-Bridge), damit Compose **kein** neues Projekt-Netzwerk aus den knappen Default-IPAM-Pools anlegt — wichtig auf Synology NAS.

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

---

## Lokal mit npm (Entwicklung)

Voraussetzung: Node.js 20+ (empfohlen 22).

```bash
git clone https://github.com/bonzei123/Gothicworldprinter.git
cd Gothicworldprinter
npm install
npm run dev
```

Vite zeigt die lokale URL (meist `http://localhost:5173`).

Produktionsbuild ohne Docker:

```bash
npm run build
npm run preview
```

---

## Was kann v1?

| Feature | Status |
| --- | --- |
| Workshop-Shell (Atlas + Werkzeugkasten), DE-UI | umgesetzt |
| Drag & Drop / Dateiwahl: GLTF, GLB, OBJ, STL | umgesetzt |
| Import-Liste mit Schicht-Tags | umgesetzt |
| OrbitControls, Welt einpassen, Bodenraster | umgesetzt |
| Terrain vs. Props (Heuristik + manuell) | umgesetzt |
| Chunk Grid, Zellengröße, Mehrfachwahl | umgesetzt |
| Scale / Zoll-Presets | umgesetzt |
| Peel Mode (visuelles Abheben) | Stub |
| Export OBJ/STL | Stub (Platzhalter-Download) |
| Print-Ready-Checkliste | UI-Warnungen |
| Gothic-nativ (.ZEN/.MSH) | Offline-Anleitung (KrxImpExp / Phoenix zmodel / BZen) |

---

## Gothic → GLTF (offline)

1. Optional: aus VDF extrahieren (`zvdfs` / Phoenix).
2. **KrxImpExp** (Blender), **Phoenix `zmodel`**, oder **BZen** → GLTF/OBJ.
3. Datei in die Schmiede ziehen.

In der App: Button **Gothic → GLTF**.

---

## Lizenz / Hinweis

Fan-Werkzeug für Maker. Kein offizielles Gothic-Produkt. Nutze nur Assets, zu deren Verwendung du berechtigt bist.
