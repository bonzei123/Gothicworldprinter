"""Material + topology classification for ZenGin compiled meshes.

Gothic outdoor worlds bake buildings, rocks and trees into ``world.mesh``.
Polygons are separated into TERRAIN / ARCH / VEGETATION by material name/texture
keywords, then topology (face adjacency + upward normals) reassigns floating
vertical islands from terrain to architecture.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Iterable, Literal

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

LayerKind = Literal["terrain", "arch", "vegetation", "skip"]

# Material keywords (matched as substrings, case-insensitive).
_TERRAIN_KEYS = (
    "GRASS",
    "GROUND",
    "EARTH",
    "SAND",
    "MUD",
    "ROCK",
    "STONE_FLOOR",
    "PATH",
    "ROAD",
    "WATER",
    "SNOW",
    "ICE",
)
# If present with a terrain key, prefer architecture (walls/floors that share rock-ish names).
_TERRAIN_EXCLUDE = ("WALL", "BRICK", "TILE", "PLANK", "ROOF")

_VEG_KEYS = (
    "LEAF",
    "BRANCH",
    "BUSH",
    "FERN",
    "IVY",
    "BARK",
    "TRUNK",
    "WOOD_TREE",
)
# Alpha card foliage — zero thickness; strip for print rather than keep as sheets.
_VEG_STRIP = ("LEAF", "FERN", "IVY", "BUSH")

_ARCH_KEYS = (
    "WALL",
    "ROOF",
    "PLANK",
    "TIMBER",
    "BRICK",
    "WINDOW",
    "DOOR",
    "METAL",
    "IRON",
    "TILE",
)

# Gothic / Three.js atlas uses Y-up (X/Z ground plane).
_UP_AXIS = 1
_UP_NORMAL_MIN = 0.25
# Isolated terrain components smaller than this face count → ARCH.
_SMALL_ISLAND_FACES = 48


@dataclass
class ClassifiedTriangles:
    """Triangulated world mesh split into printable layers."""

    positions: list[tuple[float, float, float]]
    terrain_faces: list[tuple[int, int, int]] = field(default_factory=list)
    arch_faces: list[tuple[int, int, int]] = field(default_factory=list)
    # Separate arch islands for OBJ groups ARCH_001 …
    arch_groups: list[list[tuple[int, int, int]]] = field(default_factory=list)
    vegetation_faces: list[tuple[int, int, int]] = field(default_factory=list)
    skipped_foliage: int = 0
    notes: list[str] = field(default_factory=list)


def _haystack(mat) -> str:
    name = (getattr(mat, "name", None) or "") if mat is not None else ""
    tex = (getattr(mat, "texture", None) or "") if mat is not None else ""
    return f"{name} {tex}".upper()


def _has_any(text: str, keys: Iterable[str]) -> bool:
    return any(k in text for k in keys)


def classify_material(mat) -> LayerKind:
    """Map a ZenKit material to terrain / vegetation / arch / skip."""
    text = _haystack(mat)
    if not text.strip():
        return "arch"  # unmatched → architecture per product rule

    if _has_any(text, _VEG_KEYS):
        if _has_any(text, _VEG_STRIP):
            return "skip"
        return "vegetation"

    if _has_any(text, _ARCH_KEYS):
        return "arch"

    if _has_any(text, _TERRAIN_KEYS):
        if _has_any(text, _TERRAIN_EXCLUDE):
            return "arch"
        return "terrain"

    # Unmatched materials (unknown textures, misc) → architecture.
    return "arch"


def _poly_helper(poly) -> bool:
    return bool(
        getattr(poly, "is_portal", False)
        or getattr(poly, "is_ghost_occluder", False)
        or getattr(poly, "is_outdoor", False)
    )


def _triangulate_indices(idx: list[int]) -> list[tuple[int, int, int]]:
    if len(idx) < 3:
        return []
    a = int(idx[0])
    out: list[tuple[int, int, int]] = []
    for i in range(1, len(idx) - 1):
        out.append((a, int(idx[i]), int(idx[i + 1])))
    return out


def _face_normal(positions: np.ndarray, face: tuple[int, int, int]) -> np.ndarray:
    a, b, c = positions[face[0]], positions[face[1]], positions[face[2]]
    n = np.cross(b - a, c - a)
    norm = np.linalg.norm(n)
    if norm < 1e-12:
        return np.zeros(3, dtype=np.float64)
    return n / norm


def _face_adjacency(faces: list[tuple[int, int, int]]) -> list[list[int]]:
    """Undirected adjacency via shared undirected edges."""
    edge_to_faces: dict[tuple[int, int], list[int]] = {}
    for fi, (a, b, c) in enumerate(faces):
        for e in ((a, b), (b, c), (c, a)):
            key = (e[0], e[1]) if e[0] < e[1] else (e[1], e[0])
            edge_to_faces.setdefault(key, []).append(fi)

    adj: list[set[int]] = [set() for _ in faces]
    for owners in edge_to_faces.values():
        if len(owners) < 2:
            continue
        for i in range(len(owners)):
            for j in range(i + 1, len(owners)):
                adj[owners[i]].add(owners[j])
                adj[owners[j]].add(owners[i])
    return [sorted(s) for s in adj]


def _connected_labels(adj: list[list[int]]) -> np.ndarray:
    n = len(adj)
    if n == 0:
        return np.zeros(0, dtype=np.int32)
    rows: list[int] = []
    cols: list[int] = []
    for i, nbrs in enumerate(adj):
        for j in nbrs:
            rows.append(i)
            cols.append(j)
    if not rows:
        return np.arange(n, dtype=np.int32)
    data = np.ones(len(rows), dtype=np.float64)
    mat = coo_matrix((data, (rows, cols)), shape=(n, n)).tocsr()
    _n_comp, labels = connected_components(mat, directed=False, return_labels=True)
    return labels.astype(np.int32)


def topology_filter_terrain(
    positions: np.ndarray,
    terrain_faces: list[tuple[int, int, int]],
) -> tuple[list[tuple[int, int, int]], list[tuple[int, int, int]]]:
    """Keep ground-connected / upward faces as terrain; islands → arch."""
    if not terrain_faces:
        return [], []

    adj = _face_adjacency(terrain_faces)
    labels = _connected_labels(adj)
    normals = [_face_normal(positions, f) for f in terrain_faces]
    up_mask = np.array([n[_UP_AXIS] > _UP_NORMAL_MIN for n in normals], dtype=bool)

    # Main ground: largest connected component that contains at least one upward face.
    main_label = -1
    main_size = -1
    for lab in np.unique(labels):
        members = np.where(labels == lab)[0]
        if not np.any(up_mask[members]):
            continue
        if members.size > main_size:
            main_size = int(members.size)
            main_label = int(lab)

    if main_label < 0 and len(terrain_faces) > 0:
        # No upward faces — keep the largest component as terrain, rest → arch.
        counts = np.bincount(labels)
        main_label = int(np.argmax(counts))

    keep: list[tuple[int, int, int]] = []
    to_arch: list[tuple[int, int, int]] = []
    for fi, face in enumerate(terrain_faces):
        lab = int(labels[fi])
        members = np.where(labels == lab)[0]
        size = int(members.size)
        is_up = bool(up_mask[fi])
        in_main = lab == main_label
        mean_up = float(np.mean([normals[j][_UP_AXIS] for j in members])) if size else 0.0

        if in_main or is_up:
            # Small floating flat patches stay terrain only if reasonably large or upward-dominant.
            if (not in_main) and size < _SMALL_ISLAND_FACES and mean_up < 0.5:
                to_arch.append(face)
            else:
                keep.append(face)
        else:
            # Floating / vertical rock-wall islands → architecture.
            to_arch.append(face)

    return keep, to_arch


def group_arch_components(
    positions: np.ndarray,
    arch_faces: list[tuple[int, int, int]],
) -> list[list[tuple[int, int, int]]]:
    """Split architecture into connected components for OBJ groups."""
    if not arch_faces:
        return []
    adj = _face_adjacency(arch_faces)
    labels = _connected_labels(adj)
    groups: dict[int, list[tuple[int, int, int]]] = {}
    for fi, face in enumerate(arch_faces):
        groups.setdefault(int(labels[fi]), []).append(face)
    # Largest first for stable ARCH_001 = primary structure.
    ordered = sorted(groups.values(), key=len, reverse=True)
    return ordered


def classify_compiled_mesh(
    mesh,
    *,
    allowed_indices: set[int] | None = None,
    skip_lod: bool = False,
) -> ClassifiedTriangles:
    """Inspect ``mesh.materials`` / ``poly.material_index`` and split triangles."""
    positions_raw = list(mesh.positions)
    positions = [ (float(p.x), float(p.y), float(p.z)) for p in positions_raw ]
    pos_np = np.asarray(positions, dtype=np.float64) if positions else np.zeros((0, 3))

    materials = list(getattr(mesh, "materials", None) or [])

    terrain_tris: list[tuple[int, int, int]] = []
    arch_tris: list[tuple[int, int, int]] = []
    veg_tris: list[tuple[int, int, int]] = []
    skipped = 0

    for pi, poly in enumerate(mesh.polygons):
        if allowed_indices is not None and pi not in allowed_indices:
            continue
        if _poly_helper(poly):
            continue
        if skip_lod and getattr(poly, "is_lod", False):
            continue

        mat = None
        try:
            mi = int(poly.material_index)
            if 0 <= mi < len(materials):
                mat = materials[mi]
        except Exception:  # noqa: BLE001
            mat = None

        kind = classify_material(mat)
        tris = _triangulate_indices(list(poly.position_indices))
        if not tris:
            continue
        if kind == "skip":
            skipped += len(tris)
            continue
        if kind == "terrain":
            terrain_tris.extend(tris)
        elif kind == "vegetation":
            veg_tris.extend(tris)
        else:
            arch_tris.extend(tris)

    # If materials were missing/empty and everything landed in arch with zero terrain,
    # fall back: treat all non-veg as terrain so outdoor worlds still print.
    if not terrain_tris and arch_tris and not materials:
        terrain_tris, arch_tris = arch_tris, []

    kept_terrain, reassigned = topology_filter_terrain(pos_np, terrain_tris)
    arch_tris.extend(reassigned)
    arch_groups = group_arch_components(pos_np, arch_tris)

    notes: list[str] = []
    if skipped:
        notes.append(
            f"{skipped} alpha-foliage Dreiecke (LEAF/FERN/IVY/BUSH) für Druck entfernt."
        )
    if reassigned:
        notes.append(
            f"{len(reassigned)} Terrain-Inseln/Wände per Topologie nach ARCH verschoben."
        )

    return ClassifiedTriangles(
        positions=positions,
        terrain_faces=kept_terrain,
        arch_faces=arch_tris,
        arch_groups=arch_groups,
        vegetation_faces=veg_tris,
        skipped_foliage=skipped,
        notes=notes,
    )
