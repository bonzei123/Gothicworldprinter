"""Gothic Print Worlds — native ZEN/MSH/MRM/VDF converter API (ZenKit)."""

from __future__ import annotations

import json
import traceback
from typing import Annotated, Any

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse, Response

from chunk_export import ChunkSpec, ExportRequest, export_chunks
from gothic_to_obj import (
    convert_bytes,
    convert_vdf_entry,
    list_vdf_entries,
)
from projects import (
    MeshPayload,
    delete_project,
    get_project,
    list_projects,
    projects_root,
    read_mesh_obj,
    save_project,
    slugify,
)

app = FastAPI(title="Gothic Print Worlds Converter", version="1.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=[
        "X-GPW-Format",
        "X-GPW-Vertices",
        "X-GPW-Faces",
        "X-GPW-Terrain-Faces",
        "X-GPW-Props-Faces",
        "X-GPW-Arch-Faces",
        "X-GPW-Vegetation-Faces",
        "X-GPW-Unresolved-Vobs",
        "X-GPW-Warning",
        "X-GPW-BBox",
        "X-GPW-Source",
        "X-GPW-Watertight",
        "X-GPW-Manifold",
        "X-GPW-Is-Volume",
        "X-GPW-Export-Layers",
        "X-GPW-Chunk-Count",
        "X-GPW-Layer",
        "Content-Disposition",
    ],
)

MAX_UPLOAD_BYTES = 512 * 1024 * 1024  # 512 MiB


def _obj_response(result, source_name: str) -> Response:
    bbox = ",".join(
        f"{v:.4f}"
        for v in (*result.bbox_min, *result.bbox_max)
    )
    headers = {
        "X-GPW-Format": result.source_format,
        "X-GPW-Vertices": str(result.vertex_count),
        "X-GPW-Faces": str(result.face_count),
        "X-GPW-Terrain-Faces": str(getattr(result, "terrain_faces", 0)),
        "X-GPW-Props-Faces": str(getattr(result, "props_faces", 0)),
        "X-GPW-Arch-Faces": str(getattr(result, "arch_faces", 0)),
        "X-GPW-Vegetation-Faces": str(getattr(result, "vegetation_faces", 0)),
        "X-GPW-Unresolved-Vobs": str(getattr(result, "unresolved_vobs", 0)),
        "X-GPW-BBox": bbox,
        "X-GPW-Source": source_name,
        "Content-Disposition": f'attachment; filename="{source_name.rsplit(".", 1)[0]}.obj"',
    }
    warning = getattr(result, "warning", "") or ""
    if warning:
        # Keep header Latin-1 safe for Starlette; full text also in JSON-ish trailer note.
        headers["X-GPW-Warning"] = warning.encode("ascii", "replace").decode("ascii")
    notes = getattr(result, "notes", None) or []
    if notes and not warning:
        headers["X-GPW-Warning"] = "; ".join(notes)[:500].encode("ascii", "replace").decode(
            "ascii"
        )
    return PlainTextResponse(
        content=result.obj_text,
        media_type="model/obj",
        headers=headers,
    )


@app.get("/api/health")
def health() -> dict:
    root = projects_root()
    return {
        "ok": True,
        "engine": "zenkit",
        "export": "chunks-v1",
        "projects": "v1",
        "projectsRoot": str(root),
    }


@app.get("/api/projects")
def projects_list() -> JSONResponse:
    return JSONResponse({"projects": list_projects(), "root": str(projects_root())})


@app.get("/api/projects/{slug}")
def projects_get(slug: str) -> JSONResponse:
    try:
        return JSONResponse(get_project(slug))
    except FileNotFoundError as exc:
        raise HTTPException(404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, detail=str(exc)) from exc


@app.get("/api/projects/{slug}/meshes/{mesh_id}")
def projects_mesh(slug: str, mesh_id: str) -> Response:
    try:
        obj_text, mesh_meta = read_mesh_obj(slug, mesh_id)
    except FileNotFoundError as exc:
        raise HTTPException(404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, detail=str(exc)) from exc

    source = mesh_meta.get("sourceName") or mesh_meta.get("name") or mesh_id
    headers = {
        "X-GPW-Format": "obj",
        "X-GPW-Source": str(source),
        "X-GPW-Layer": str(mesh_meta.get("layer") or "unknown"),
        "Content-Disposition": f'attachment; filename="{mesh_id}.obj"',
    }
    if mesh_meta.get("vertices") is not None:
        headers["X-GPW-Vertices"] = str(mesh_meta["vertices"])
    if mesh_meta.get("faces") is not None:
        headers["X-GPW-Faces"] = str(mesh_meta["faces"])
    return PlainTextResponse(content=obj_text, media_type="model/obj", headers=headers)


@app.delete("/api/projects/{slug}")
def projects_delete(slug: str) -> JSONResponse:
    try:
        delete_project(slug)
    except FileNotFoundError as exc:
        raise HTTPException(404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, detail=str(exc)) from exc
    return JSONResponse({"ok": True, "slug": slug})


@app.post("/api/projects")
async def projects_save(
    name: Annotated[str, Form(...)],
    meshes_meta: Annotated[str, Form(...)],
    files: Annotated[list[UploadFile], File()],
    slug: Annotated[str | None, Form()] = None,
    source_hint: Annotated[str, Form()] = "",
    meshes_mount: Annotated[str | None, Form()] = None,
    workshop: Annotated[str | None, Form()] = None,
    overwrite: Annotated[bool, Form()] = True,
) -> JSONResponse:
    """Save a named project with cached OBJ meshes under /data/projects/<slug>/."""
    try:
        meta_list = json.loads(meshes_meta)
        if not isinstance(meta_list, list) or not meta_list:
            raise ValueError("meshes_meta muss eine nicht-leere JSON-Liste sein.")
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(400, detail=f"Ungültige meshes_meta: {exc}") from exc

    uploads = list(files)
    if len(uploads) != len(meta_list):
        raise HTTPException(
            400,
            detail=f"Anzahl Dateien ({len(uploads)}) ≠ meshes_meta ({len(meta_list)}).",
        )

    mount_obj: dict[str, Any] | None = None
    if meshes_mount and meshes_mount.strip():
        try:
            parsed = json.loads(meshes_mount)
            if parsed is not None and not isinstance(parsed, dict):
                raise ValueError("meshes_mount muss ein JSON-Objekt sein.")
            mount_obj = parsed
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(400, detail=f"Ungültiges meshes_mount: {exc}") from exc

    workshop_obj: dict[str, Any] | None = None
    if workshop and workshop.strip():
        try:
            parsed = json.loads(workshop)
            if parsed is not None and not isinstance(parsed, dict):
                raise ValueError("workshop muss ein JSON-Objekt sein.")
            workshop_obj = parsed
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(400, detail=f"Ungültiges workshop: {exc}") from exc

    payloads: list[MeshPayload] = []
    for i, (entry, upload) in enumerate(zip(meta_list, uploads, strict=True)):
        if not isinstance(entry, dict):
            raise HTTPException(400, detail=f"meshes_meta[{i}] ist kein Objekt.")
        raw = await upload.read()
        if not raw:
            raise HTTPException(400, detail=f"Leere Mesh-Datei an Index {i}.")
        if len(raw) > MAX_UPLOAD_BYTES:
            raise HTTPException(413, detail=f"Mesh {i} zu groß (max. 512 MiB).")
        try:
            obj_text = raw.decode("utf-8", errors="replace")
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(400, detail=f"OBJ Encoding Index {i}: {exc}") from exc

        payloads.append(
            MeshPayload(
                id=str(entry.get("id") or f"mesh-{i + 1:03d}"),
                name=str(entry.get("name") or upload.filename or f"mesh-{i + 1}"),
                layer=str(entry.get("layer") or "unknown"),
                format=str(entry.get("format") or "obj"),
                source_name=str(entry.get("sourceName") or entry.get("name") or ""),
                size_bytes=len(raw),
                obj_text=obj_text,
                vertices=entry.get("vertices"),
                faces=entry.get("faces"),
            )
        )

    try:
        saved = save_project(
            name=name,
            slug=slug or slugify(name),
            meshes=payloads,
            source_hint=source_hint or "",
            meshes_mount=mount_obj,
            workshop=workshop_obj,
            overwrite=bool(overwrite),
        )
    except FileExistsError as exc:
        raise HTTPException(409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(400, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        tb = traceback.format_exc(limit=3)
        raise HTTPException(500, detail=f"Projekt speichern fehlgeschlagen: {exc}\n{tb}") from exc

    return JSONResponse(saved)


@app.post("/api/convert")
async def convert(
    file: Annotated[UploadFile, File(...)],
) -> Response:
    name = file.filename or "upload.bin"
    data = await file.read()
    if not data:
        raise HTTPException(400, detail="Leere Datei.")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, detail="Datei zu groß (max. 512 MiB).")

    lower = name.lower()
    if not lower.endswith((".zen", ".msh", ".mrm")):
        raise HTTPException(
            400,
            detail="Nur .zen, .msh oder .mrm — für .vdf bitte /api/vdf/list bzw. /api/vdf/convert.",
        )

    try:
        result = convert_bytes(data, name)
    except ValueError as exc:
        raise HTTPException(422, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001 — surface parse errors to UI
        raise HTTPException(
            500,
            detail=f"Konvertierung fehlgeschlagen: {exc}",
        ) from exc

    return _obj_response(result, name)


@app.post("/api/vdf/list")
async def vdf_list(file: Annotated[UploadFile, File(...)]) -> JSONResponse:
    name = file.filename or "archive.vdf"
    if not name.lower().endswith(".vdf"):
        raise HTTPException(400, detail="Erwarte eine .vdf-Datei.")
    data = await file.read()
    if not data:
        raise HTTPException(400, detail="Leere VDF.")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, detail="VDF zu groß (max. 512 MiB).")

    try:
        entries = list_vdf_entries(data)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(500, detail=f"VDF konnte nicht gelesen werden: {exc}") from exc

    convertible = [e for e in entries if e["convertible"]]
    return JSONResponse(
        {
            "archive": name,
            "total": len(entries),
            "convertibleCount": len(convertible),
            "entries": convertible if convertible else entries[:100],
            "hint": (
                "Konvertierbare Einträge (.zen/.msh/.mrm)."
                if convertible
                else "Keine .zen/.msh/.mrm in dieser VDF — ggf. Worlds.vdf prüfen."
            ),
        }
    )


@app.post("/api/vdf/convert")
async def vdf_convert(
    file: Annotated[UploadFile, File(...)],
    entry: Annotated[str, Form(...)],
) -> Response:
    name = file.filename or "archive.vdf"
    data = await file.read()
    if not data:
        raise HTTPException(400, detail="Leere VDF.")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, detail="VDF zu groß (max. 512 MiB).")
    if not entry.strip():
        raise HTTPException(400, detail="Parameter entry fehlt.")

    try:
        result = convert_vdf_entry(data, entry.strip())
    except FileNotFoundError as exc:
        raise HTTPException(404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        tb = traceback.format_exc(limit=3)
        raise HTTPException(
            500,
            detail=f"VDF-Eintrag konnte nicht konvertiert werden: {exc}\n{tb}",
        ) from exc

    source = entry.strip().split("/")[-1]
    return _obj_response(result, source)


@app.post("/api/export/chunks")
async def export_chunk_mesh(
    file: Annotated[UploadFile, File(...)],
    chunks: Annotated[str, Form(...)],
    chunk_cell_size: Annotated[float, Form()] = 20.0,
    origin_x: Annotated[float, Form()] = 0.0,
    origin_z: Annotated[float, Form()] = 0.0,
    scale: Annotated[float, Form()] = 1.0,
    show_terrain: Annotated[bool, Form()] = True,
    show_props: Annotated[bool, Form()] = True,
    base_thickness: Annotated[float, Form()] = 2.0,
    format: Annotated[str, Form()] = "stl",
) -> Response:
    """Solidify terrain, clip selected chunks, export real STL or multi-body 3MF."""
    raw = await file.read()
    if not raw:
        raise HTTPException(400, detail="Leeres Mesh (OBJ) für Export.")
    if len(raw) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, detail="Mesh zu groß (max. 512 MiB).")

    try:
        obj_text = raw.decode("utf-8", errors="replace")
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(400, detail=f"OBJ Encoding: {exc}") from exc

    try:
        parsed = json.loads(chunks)
        if not isinstance(parsed, list) or not parsed:
            raise ValueError("chunks muss eine nicht-leere JSON-Liste sein.")
        chunk_specs = [
            ChunkSpec(ix=int(c["ix"]), iz=int(c["iz"]))
            for c in parsed
        ]
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(400, detail=f"Ungültige chunks JSON: {exc}") from exc

    fmt = (format or "stl").strip().lower()
    if fmt not in ("stl", "3mf"):
        raise HTTPException(400, detail="format muss stl oder 3mf sein.")

    try:
        result = export_chunks(
            ExportRequest(
                obj_text=obj_text,
                chunks=chunk_specs,
                chunk_cell_size=float(chunk_cell_size),
                origin_x=float(origin_x),
                origin_z=float(origin_z),
                scale=float(scale),
                show_terrain=bool(show_terrain),
                show_props=bool(show_props),
                base_thickness=float(base_thickness),
                fmt=fmt,  # type: ignore[arg-type]
            )
        )
    except ValueError as exc:
        raise HTTPException(422, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        tb = traceback.format_exc(limit=4)
        raise HTTPException(
            500,
            detail=f"Chunk-Export fehlgeschlagen: {exc}\n{tb}",
        ) from exc

    headers = {
        "X-GPW-Format": fmt,
        "X-GPW-Vertices": str(result.vertex_count),
        "X-GPW-Faces": str(result.face_count),
        "X-GPW-Watertight": "1" if result.watertight else "0",
        "X-GPW-Manifold": "1" if result.manifold_ok else "0",
        "X-GPW-Is-Volume": "1" if result.is_volume else "0",
        "X-GPW-Export-Layers": ",".join(result.layers),
        "X-GPW-Chunk-Count": str(result.chunk_count),
        "Content-Disposition": f'attachment; filename="{result.filename}"',
    }
    warn = result.warning or ""
    if not warn and result.notes:
        warn = "; ".join(result.notes)[:500]
    if warn:
        headers["X-GPW-Warning"] = warn.encode("ascii", "replace").decode("ascii")

    return Response(content=result.data, media_type=result.media_type, headers=headers)
