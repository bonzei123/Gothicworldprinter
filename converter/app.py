"""Gothic Print Worlds — native ZEN/MSH/MRM/VDF converter API (ZenKit)."""

from __future__ import annotations

import traceback
from typing import Annotated

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse, Response

from gothic_to_obj import (
    convert_bytes,
    convert_vdf_entry,
    list_vdf_entries,
)

app = FastAPI(title="Gothic Print Worlds Converter", version="1.0.0")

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
        "X-GPW-Unresolved-Vobs",
        "X-GPW-Warning",
        "X-GPW-BBox",
        "X-GPW-Source",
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
    return {"ok": True, "engine": "zenkit"}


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
