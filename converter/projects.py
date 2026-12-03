"""Persistent named projects — cache converted meshes under /data/projects/<slug>/."""

from __future__ import annotations

import json
import os
import re
import shutil
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


PROJECT_SCHEMA = 1
SAFE_MESH_ID = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$")
SAFE_SLUG = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")


def _utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def data_root() -> Path:
    """Docker: /data (compose volume). Local: GPW_DATA_DIR or ./data next to repo."""
    env = os.environ.get("GPW_DATA_DIR")
    if env:
        return Path(env)
    docker = Path("/data")
    if docker.is_dir() and os.access(docker, os.W_OK):
        return docker
    # converter/ sits at <repo>/converter — use <repo>/data
    return Path(__file__).resolve().parents[1] / "data"


def projects_root() -> Path:
    root = data_root() / "projects"
    root.mkdir(parents=True, exist_ok=True)
    return root


def slugify(name: str) -> str:
    raw = (name or "").strip()
    if not raw:
        return "projekt"
    norm = unicodedata.normalize("NFKD", raw)
    ascii_only = "".join(c for c in norm if not unicodedata.combining(c))
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", ascii_only.lower()).strip("-")
    slug = re.sub(r"-{2,}", "-", slug)[:64].strip("-")
    return slug or "projekt"


def ensure_slug(slug: str) -> str:
    cleaned = slugify(slug)
    if not SAFE_SLUG.match(cleaned):
        raise ValueError(f"Ungültiger Projekt-Slug: {slug!r}")
    return cleaned


def project_dir(slug: str) -> Path:
    return projects_root() / ensure_slug(slug)


def _mesh_dir(slug: str) -> Path:
    return project_dir(slug) / "meshes"


def _project_json_path(slug: str) -> Path:
    return project_dir(slug) / "project.json"


def _read_json(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def _write_json(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


def _dir_size(path: Path) -> int:
    total = 0
    if not path.is_dir():
        return 0
    for p in path.rglob("*"):
        if p.is_file():
            total += p.stat().st_size
    return total


@dataclass
class MeshPayload:
    id: str
    name: str
    layer: str
    format: str
    source_name: str
    size_bytes: int
    obj_text: str
    vertices: int | None = None
    faces: int | None = None


def list_projects() -> list[dict[str, Any]]:
    root = projects_root()
    items: list[dict[str, Any]] = []
    for child in sorted(root.iterdir(), key=lambda p: p.name):
        meta_path = child / "project.json"
        if not child.is_dir() or not meta_path.is_file():
            continue
        try:
            meta = _read_json(meta_path)
        except (OSError, json.JSONDecodeError):
            continue
        meshes = meta.get("meshes") or []
        items.append(
            {
                "slug": meta.get("slug") or child.name,
                "name": meta.get("name") or child.name,
                "createdAt": meta.get("createdAt"),
                "updatedAt": meta.get("updatedAt"),
                "meshCount": len(meshes),
                "sizeBytes": _dir_size(child),
                "sourceHint": meta.get("sourceHint") or "",
                "meshesMount": meta.get("meshesMount"),
            }
        )
    items.sort(key=lambda x: x.get("updatedAt") or "", reverse=True)
    return items


def get_project(slug: str) -> dict[str, Any]:
    path = _project_json_path(slug)
    if not path.is_file():
        raise FileNotFoundError(f"Projekt nicht gefunden: {ensure_slug(slug)}")
    meta = _read_json(path)
    meta["sizeBytes"] = _dir_size(project_dir(slug))
    return meta


def read_mesh_obj(slug: str, mesh_id: str) -> tuple[str, dict[str, Any]]:
    if not SAFE_MESH_ID.match(mesh_id):
        raise ValueError(f"Ungültige Mesh-ID: {mesh_id!r}")
    meta = get_project(slug)
    mesh_meta = next((m for m in meta.get("meshes") or [] if m.get("id") == mesh_id), None)
    if not mesh_meta:
        raise FileNotFoundError(f"Mesh {mesh_id} fehlt in Projekt {ensure_slug(slug)}")
    obj_path = _mesh_dir(slug) / f"{mesh_id}.obj"
    if not obj_path.is_file():
        raise FileNotFoundError(f"Cache-Datei fehlt: {obj_path.name}")
    return obj_path.read_text(encoding="utf-8", errors="replace"), mesh_meta


def delete_project(slug: str) -> None:
    path = project_dir(slug)
    if not path.is_dir():
        raise FileNotFoundError(f"Projekt nicht gefunden: {ensure_slug(slug)}")
    shutil.rmtree(path)


def save_project(
    *,
    name: str,
    meshes: list[MeshPayload],
    slug: str | None = None,
    source_hint: str = "",
    meshes_mount: dict[str, Any] | None = None,
    workshop: dict[str, Any] | None = None,
    overwrite: bool = True,
) -> dict[str, Any]:
    if not name.strip():
        raise ValueError("Projektname fehlt.")
    if not meshes:
        raise ValueError("Kein Mesh zum Speichern.")

    target_slug = ensure_slug(slug or name)
    dest = project_dir(target_slug)
    meta_path = _project_json_path(target_slug)

    if dest.exists() and not overwrite:
        raise FileExistsError(f"Projekt existiert bereits: {target_slug}")

    created_at = _utc_now()
    if meta_path.is_file():
        try:
            prev = _read_json(meta_path)
            created_at = prev.get("createdAt") or created_at
        except (OSError, json.JSONDecodeError):
            pass

    # Fresh mesh cache (atomic-ish: write to temp dir then swap)
    staging = dest.with_name(f".{dest.name}.staging")
    if staging.exists():
        shutil.rmtree(staging)
    mesh_out = staging / "meshes"
    mesh_out.mkdir(parents=True, exist_ok=True)

    mesh_metas: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for i, mesh in enumerate(meshes):
        mid = mesh.id.strip() or f"mesh-{i + 1:03d}"
        if not SAFE_MESH_ID.match(mid):
            mid = f"mesh-{i + 1:03d}"
        # Deduplicate ids
        base = mid
        n = 2
        while mid in seen_ids:
            mid = f"{base}-{n}"
            n += 1
        seen_ids.add(mid)

        obj_text = mesh.obj_text if mesh.obj_text.endswith("\n") else mesh.obj_text + "\n"
        (mesh_out / f"{mid}.obj").write_text(obj_text, encoding="utf-8")
        mesh_metas.append(
            {
                "id": mid,
                "name": mesh.name,
                "layer": mesh.layer if mesh.layer in ("terrain", "props", "unknown") else "unknown",
                "format": mesh.format or "obj",
                "sourceName": mesh.source_name or mesh.name,
                "file": f"meshes/{mid}.obj",
                "sizeBytes": len(obj_text.encode("utf-8")),
                "vertices": mesh.vertices,
                "faces": mesh.faces,
            }
        )

    meta: dict[str, Any] = {
        "schema": PROJECT_SCHEMA,
        "slug": target_slug,
        "name": name.strip(),
        "createdAt": created_at,
        "updatedAt": _utc_now(),
        "sourceHint": source_hint or "",
        "meshes": mesh_metas,
        "workshop": workshop or {},
    }
    if meshes_mount:
        meta["meshesMount"] = meshes_mount

    _write_json(staging / "project.json", meta)

    if dest.exists():
        backup = dest.with_name(f".{dest.name}.bak")
        if backup.exists():
            shutil.rmtree(backup)
        dest.rename(backup)
        try:
            staging.rename(dest)
            shutil.rmtree(backup)
        except Exception:
            if not dest.exists() and backup.exists():
                backup.rename(dest)
            raise
    else:
        staging.rename(dest)

    meta["sizeBytes"] = _dir_size(dest)
    return meta
