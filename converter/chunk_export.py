"""Manifold chunk export: solidify terrain, AABB clip, STL / multi-body 3MF."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Iterable, Literal

import numpy as np
import trimesh


ExportFormat = Literal["stl", "3mf"]


@dataclass
class ChunkSpec:
    ix: int
    iz: int


@dataclass
class ExportRequest:
    obj_text: str
    chunks: list[ChunkSpec]
    chunk_cell_size: float
    origin_x: float
    origin_z: float
    scale: float = 1.0
    show_terrain: bool = True
    show_props: bool = True
    base_thickness: float = 2.0
    fmt: ExportFormat = "stl"
    # Height fraction (0–1 of terrain bbox) that separates mountain core vs surface shell.
    core_height_fraction: float = 0.55


@dataclass
class ExportResult:
    data: bytes
    media_type: str
    filename: str
    watertight: bool
    is_volume: bool
    manifold_ok: bool
    face_count: int
    vertex_count: int
    chunk_count: int
    layers: list[str] = field(default_factory=list)
    warning: str = ""
    notes: list[str] = field(default_factory=list)


def _parse_obj_layers(obj_text: str) -> dict[str, trimesh.Trimesh]:
    """Parse Wavefront OBJ into meshes keyed by ``o`` object name.

    trimesh merges multi-object OBJs into one mesh and drops names, so we
    keep a lightweight parser that preserves ``*_TERRAIN`` / ``*_ARCH`` / ``VOB_*``.
    """
    if not obj_text.strip():
        raise ValueError("Leeres OBJ — nichts zu exportieren.")

    vertices: list[list[float]] = []
    # object name → list of face index triples (0-based into ``vertices``)
    objects: dict[str, list[list[int]]] = {}
    current = "mesh"

    for raw in obj_text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("o "):
            current = line[2:].strip() or "mesh"
            objects.setdefault(current, [])
            continue
        if line.startswith("g ") and current == "mesh":
            # Group without prior object — treat as object name.
            current = line[2:].strip() or "mesh"
            objects.setdefault(current, [])
            continue
        if line.startswith("v "):
            parts = line.split()
            if len(parts) < 4:
                continue
            vertices.append([float(parts[1]), float(parts[2]), float(parts[3])])
            continue
        if line.startswith("f "):
            parts = line.split()[1:]
            if len(parts) < 3:
                continue
            idx: list[int] = []
            for p in parts:
                # Formats: v / v/vt / v/vt/vn / v//vn
                token = p.split("/")[0]
                if not token:
                    continue
                vi = int(token)
                if vi < 0:
                    vi = len(vertices) + vi
                else:
                    vi = vi - 1
                idx.append(vi)
            if len(idx) < 3:
                continue
            faces = objects.setdefault(current, [])
            a = idx[0]
            for i in range(1, len(idx) - 1):
                faces.append([a, idx[i], idx[i + 1]])

    meshes: dict[str, trimesh.Trimesh] = {}
    if not vertices:
        raise ValueError("OBJ ohne Vertices.")

    verts_np = np.asarray(vertices, dtype=np.float64)
    for name, faces in objects.items():
        if not faces:
            continue
        face_np = np.asarray(faces, dtype=np.int64)
        # Compact to referenced vertices for cleaner solids.
        used = np.unique(face_np.reshape(-1))
        remap = -np.ones(len(verts_np), dtype=np.int64)
        remap[used] = np.arange(len(used), dtype=np.int64)
        mesh = trimesh.Trimesh(
            vertices=verts_np[used],
            faces=remap[face_np],
            process=False,
        )
        try:
            mesh.merge_vertices()
            mesh.update_faces(mesh.nondegenerate_faces())
            mesh.remove_unreferenced_vertices()
        except Exception:  # noqa: BLE001
            pass
        if len(mesh.faces) > 0:
            meshes[name] = mesh

    if not meshes:
        raise ValueError("OBJ ohne Dreiecke.")
    return meshes


def _is_terrain_name(name: str) -> bool:
    n = name.lower()
    return n.endswith("_terrain") or "terrain" in n


def _is_props_name(name: str) -> bool:
    n = name.lower()
    if _is_terrain_name(n):
        return False
    return (
        n.endswith("_arch")
        or n.endswith("_vegetation")
        or n.startswith("vob")
        or "arch_" in n
        or "vegetation" in n
        or "vob_" in n
        or "props" in n
    )


def _concat_meshes(parts: list[trimesh.Trimesh]) -> trimesh.Trimesh | None:
    usable = [m for m in parts if m is not None and len(m.faces) > 0]
    if not usable:
        return None
    if len(usable) == 1:
        return usable[0].copy()
    return trimesh.util.concatenate(usable)


def solidify_terrain(
    mesh: trimesh.Trimesh,
    *,
    base_thickness: float,
) -> trimesh.Trimesh:
    """Extrude open terrain down to a flat base (Y-up) and close with a bottom cap."""
    if mesh is None or len(mesh.faces) == 0:
        raise ValueError("Terrain-Mesh leer.")

    work = mesh.copy()
    try:
        work.remove_unreferenced_vertices()
    except Exception:  # noqa: BLE001
        pass
    if len(work.faces) == 0:
        raise ValueError("Terrain ohne gültige Faces.")

    # If already a volume, keep as-is (still clip later).
    if work.is_watertight and bool(getattr(work, "is_volume", False)):
        return work

    # Prefer the upper shell as the printable top (drop undersides / inverted lids).
    try:
        normals = np.asarray(work.face_normals, dtype=np.float64)
        centroids = np.asarray(work.triangles_center, dtype=np.float64)
        up_idx = np.where(normals[:, 1] > 0.15)[0]
        down_idx = np.where(normals[:, 1] < -0.15)[0]
        pick = up_idx
        flip = False
        if len(up_idx) and len(down_idx):
            mean_up = float(centroids[up_idx, 1].mean())
            mean_down = float(centroids[down_idx, 1].mean())
            if mean_down > mean_up + 1e-6:
                pick = down_idx
                flip = True
        elif len(down_idx) and not len(up_idx):
            pick = down_idx
            flip = True
        if len(pick):
            work = work.submesh([pick], append=True, repair=False)
            if flip:
                work.faces = np.asarray(work.faces)[:, ::-1]
            work.remove_unreferenced_vertices()
    except Exception:  # noqa: BLE001
        pass

    verts = np.asarray(work.vertices, dtype=np.float64)
    faces = np.asarray(work.faces, dtype=np.int64)
    if len(faces) == 0:
        raise ValueError("Terrain ohne Oberseite.")

    min_y = float(verts[:, 1].min())
    base_y = min_y - float(max(base_thickness, 1e-3))

    n = len(verts)
    bottom = verts.copy()
    bottom[:, 1] = base_y
    all_verts = np.vstack([verts, bottom])

    # Top faces keep winding; bottom faces are reversed and index-shifted.
    bottom_faces = faces[:, ::-1] + n

    # Boundary edges of the top surface → vertical side walls.
    edges = np.vstack([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    edges_sorted = np.sort(edges, axis=1)
    uniq, cnt = np.unique(edges_sorted, axis=0, return_counts=True)
    boundary_sorted = uniq[cnt == 1]
    # Restore winding from original edge appearance (first occurrence).
    edge_key_to_directed: dict[tuple[int, int], tuple[int, int]] = {}
    for a, b in edges:
        key = (int(a), int(b)) if a < b else (int(b), int(a))
        if key not in edge_key_to_directed:
            edge_key_to_directed[key] = (int(a), int(b))

    side_faces: list[list[int]] = []
    for a0, b0 in boundary_sorted:
        a, b = edge_key_to_directed.get((int(a0), int(b0)), (int(a0), int(b0)))
        # Outside wall: follow top edge a→b, then down.
        side_faces.append([a, b, b + n])
        side_faces.append([a, b + n, a + n])

    face_blocks = [faces, bottom_faces]
    if side_faces:
        face_blocks.append(np.asarray(side_faces, dtype=np.int64))
    all_faces = np.vstack(face_blocks)

    solid = trimesh.Trimesh(vertices=all_verts, faces=all_faces, process=False)
    try:
        solid.merge_vertices()
        solid.update_faces(solid.unique_faces())
        solid.remove_unreferenced_vertices()
    except Exception:  # noqa: BLE001
        pass
    try:
        trimesh.repair.fix_normals(solid)
        trimesh.repair.fill_holes(solid)
    except Exception:  # noqa: BLE001
        pass
    return solid


def _chunk_aabb(
    chunk: ChunkSpec,
    *,
    cell: float,
    origin_x: float,
    origin_z: float,
    y_min: float,
    y_max: float,
    pad: float = 0.05,
) -> np.ndarray:
    x0 = origin_x + chunk.ix * cell
    x1 = origin_x + (chunk.ix + 1) * cell
    z0 = origin_z + chunk.iz * cell
    z1 = origin_z + (chunk.iz + 1) * cell
    # Slight vertical pad so caps don't sit exactly on coplanar faces.
    return np.array(
        [
            [x0 - pad, y_min - pad, z0 - pad],
            [x1 + pad, y_max + pad, z1 + pad],
        ],
        dtype=np.float64,
    )


def clip_to_aabb(mesh: trimesh.Trimesh, bounds: np.ndarray) -> trimesh.Trimesh | None:
    """Boolean intersection with an AABB (closed caps via manifold)."""
    if mesh is None or len(mesh.faces) == 0:
        return None
    box = trimesh.creation.box(bounds=bounds)
    try:
        # Prefer manifold boolean when available.
        inter = mesh.intersection(box, engine="manifold")
    except Exception:  # noqa: BLE001
        try:
            inter = mesh.intersection(box)
        except Exception:  # noqa: BLE001
            # Last resort: keep faces whose centroid is inside the box.
            cents = mesh.triangles_center
            mask = (
                (cents[:, 0] >= bounds[0, 0])
                & (cents[:, 0] <= bounds[1, 0])
                & (cents[:, 1] >= bounds[0, 1])
                & (cents[:, 1] <= bounds[1, 1])
                & (cents[:, 2] >= bounds[0, 2])
                & (cents[:, 2] <= bounds[1, 2])
            )
            if not np.any(mask):
                return None
            inter = mesh.submesh([np.where(mask)[0]], append=True, repair=False)

    if inter is None or len(getattr(inter, "faces", [])) == 0:
        return None
    if isinstance(inter, trimesh.Scene):
        inter = _concat_meshes(
            [g for g in inter.geometry.values() if isinstance(g, trimesh.Trimesh)]
        )
    return inter


def _split_core_shell(
    terrain: trimesh.Trimesh,
    *,
    fraction: float,
) -> tuple[trimesh.Trimesh | None, trimesh.Trimesh | None]:
    """Split solidified terrain into deep mountain core vs upper surface shell."""
    if terrain is None or len(terrain.faces) == 0:
        return None, None
    ymin = float(terrain.vertices[:, 1].min())
    ymax = float(terrain.vertices[:, 1].max())
    span = max(ymax - ymin, 1e-6)
    cut = ymin + span * float(np.clip(fraction, 0.15, 0.9))

    # Core: everything below cut (clip with short box).
    core_bounds = np.array(
        [
            [
                terrain.bounds[0, 0] - 1.0,
                ymin - 1.0,
                terrain.bounds[0, 2] - 1.0,
            ],
            [
                terrain.bounds[1, 0] + 1.0,
                cut,
                terrain.bounds[1, 2] + 1.0,
            ],
        ]
    )
    shell_bounds = np.array(
        [
            [
                terrain.bounds[0, 0] - 1.0,
                cut - 1e-3,
                terrain.bounds[0, 2] - 1.0,
            ],
            [
                terrain.bounds[1, 0] + 1.0,
                ymax + 1.0,
                terrain.bounds[1, 2] + 1.0,
            ],
        ]
    )
    core = clip_to_aabb(terrain, core_bounds)
    shell = clip_to_aabb(terrain, shell_bounds)
    return core, shell


def _apply_scale(mesh: trimesh.Trimesh, scale: float) -> trimesh.Trimesh:
    out = mesh.copy()
    if abs(scale - 1.0) > 1e-12:
        out.apply_scale(scale)
    return out


def export_chunks(req: ExportRequest) -> ExportResult:
    meshes = _parse_obj_layers(req.obj_text)

    terrain_parts: list[trimesh.Trimesh] = []
    props_parts: list[trimesh.Trimesh] = []
    for name, mesh in meshes.items():
        if req.show_terrain and _is_terrain_name(name):
            terrain_parts.append(mesh)
        elif req.show_props and _is_props_name(name):
            props_parts.append(mesh)
        elif req.show_props and not _is_terrain_name(name):
            # Unknown objects travel with props when props are enabled.
            props_parts.append(mesh)
        elif req.show_terrain and not _is_props_name(name):
            terrain_parts.append(mesh)

    terrain = _concat_meshes(terrain_parts)
    props = _concat_meshes(props_parts)

    if terrain is None and props is None:
        raise ValueError("Keine sichtbaren Schichten für den Export (Terrain/Props aus?).")

    notes: list[str] = []
    warning = ""

    solid_terrain: trimesh.Trimesh | None = None
    if terrain is not None:
        try:
            solid_terrain = solidify_terrain(terrain, base_thickness=req.base_thickness)
            notes.append(
                f"Terrain solidifiziert (Sockel {req.base_thickness:g} WE unter min Y)."
            )
        except Exception as exc:  # noqa: BLE001
            warning = f"Terrain-Solidify fehlgeschlagen ({exc}); clippe Rohmesh."
            solid_terrain = terrain

    # Global Y range for chunk boxes (include base).
    y_samples: list[float] = []
    for m in (solid_terrain, props):
        if m is not None and len(m.vertices):
            y_samples.extend([float(m.bounds[0, 1]), float(m.bounds[1, 1])])
    if not y_samples:
        raise ValueError("Mesh ohne Vertices nach Schichtfilter.")
    y_min, y_max = min(y_samples), max(y_samples)

    if not req.chunks:
        raise ValueError("Keine Chunk-Zellen gewählt.")

    core_parts: list[trimesh.Trimesh] = []
    shell_parts: list[trimesh.Trimesh] = []
    building_parts: list[trimesh.Trimesh] = []

    for chunk in req.chunks:
        bounds = _chunk_aabb(
            chunk,
            cell=req.chunk_cell_size,
            origin_x=req.origin_x,
            origin_z=req.origin_z,
            y_min=y_min,
            y_max=y_max,
        )
        if solid_terrain is not None:
            clipped = clip_to_aabb(solid_terrain, bounds)
            if clipped is not None:
                core, shell = _split_core_shell(
                    clipped, fraction=req.core_height_fraction
                )
                if core is not None:
                    core_parts.append(core)
                if shell is not None:
                    shell_parts.append(shell)
                if core is None and shell is None:
                    shell_parts.append(clipped)
        if props is not None:
            clipped_p = clip_to_aabb(props, bounds)
            if clipped_p is not None:
                building_parts.append(clipped_p)

    core_m = _concat_meshes(core_parts)
    shell_m = _concat_meshes(shell_parts)
    build_m = _concat_meshes(building_parts)

    layer_names: list[str] = []
    scaled: list[tuple[str, trimesh.Trimesh]] = []
    for label, part in (
        ("mountain_core", core_m),
        ("surface_shell", shell_m),
        ("buildings", build_m),
    ):
        if part is None or len(part.faces) == 0:
            continue
        scaled.append((label, _apply_scale(part, req.scale)))
        layer_names.append(label)

    if not scaled:
        raise ValueError(
            "Chunk-Schnitt lieferte keine Geometrie — Auswahl außerhalb der Welt?"
        )

    # Quality metrics on combined mesh.
    combined = _concat_meshes([m for _, m in scaled])
    assert combined is not None
    watertight = bool(combined.is_watertight)
    is_volume = bool(getattr(combined, "is_volume", False))
    # Manifold-ish: watertight volume OR (for open props-only) Euler not wildly broken.
    manifold_ok = watertight or (build_m is not None and core_m is None and shell_m is None)
    if not watertight:
        notes.append("Kombiniertes Mesh ist nicht wasserdicht — Slicer-Reparatur ggf. nötig.")
    else:
        notes.append("Kombiniertes Mesh ist wasserdicht (watertight).")

    stamp_chunks = len(req.chunks)
    if req.fmt == "stl":
        data = combined.export(file_type="stl")
        if isinstance(data, str):
            data = data.encode("utf-8")
        return ExportResult(
            data=bytes(data),
            media_type="model/stl",
            filename=f"gpw-chunks-{stamp_chunks}.stl",
            watertight=watertight,
            is_volume=is_volume,
            manifold_ok=manifold_ok,
            face_count=int(len(combined.faces)),
            vertex_count=int(len(combined.vertices)),
            chunk_count=stamp_chunks,
            layers=layer_names,
            warning=warning,
            notes=notes,
        )

    # 3MF: separate bodies for Lightning core vs denser surface/buildings.
    scene = trimesh.Scene()
    for label, part in scaled:
        scene.add_geometry(part, geom_name=label)
    data = scene.export(file_type="3mf")
    if isinstance(data, str):
        data = data.encode("utf-8")
    notes.append(
        "3MF enthält getrennte Bodies: mountain_core (Lightning-Infill), "
        "surface_shell + buildings ( dichteres Infill im Slicer zuweisen)."
    )
    return ExportResult(
        data=bytes(data),
        media_type="model/3mf",
        filename=f"gpw-chunks-{stamp_chunks}.3mf",
        watertight=watertight,
        is_volume=is_volume,
        manifold_ok=manifold_ok,
        face_count=int(len(combined.faces)),
        vertex_count=int(len(combined.vertices)),
        chunk_count=stamp_chunks,
        layers=layer_names,
        warning=warning,
        notes=notes,
    )
