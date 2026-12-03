"""Gothic Print Worlds — native ZEN/MSH/MRM/VDF converter API (ZenKit)."""

from __future__ import annotations

import json
import traceback
from typing import Annotated

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse, Response

from chunk_export import ChunkSpec, ExportRequest, export_chunks
from gothic_to_obj import (
    convert_bytes,
    convert_vdf_entry,
    list_vdf_entries,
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
    return {"ok": True, "engine": "zenkit", "export": "chunks-v1"}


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
