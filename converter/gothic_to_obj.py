"""Convert Gothic ZenGin mesh formats (ZEN / MSH / MRM) to Wavefront OBJ.

Outdoor WORLD.ZEN geometry lives in World.mesh (compiled with BSP leaf polys).
ZenKit already leaf-filters that mesh on load — do **not** drop `is_lod` faces
afterwards or terrain vanishes and only a few building shells remain.

``world.mesh`` also bakes buildings / rocks / static trees. We split by material
keywords + topology into ``*_TERRAIN``, ``*_ARCH`` / ``ARCH_NNN``, ``*_VEGETATION``.
VOBs resolve from a mounted VFS (Meshes.vdf) as ``VOB_*`` objects.
"""

from __future__ import annotations

import os
import re
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable, Sequence

from zenkit import (
    Mesh,
    MultiResolutionMesh,
    Vfs,
    VfsOverwriteBehavior,
    VisualType,
    VobType,
    World,
)
from zenkit.vob import VirtualObject

from mesh_layers import classify_compiled_mesh

NATIVE_MESH_SUFFIXES = {".zen", ".msh", ".mrm"}

# Sidecar archives auto-mounted from GOTHIC_DATA_DIR (game Data folder).
_MESH_VDF_STEM = re.compile(r"^meshes(_addon)?$", re.IGNORECASE)
_TEXTURE_VDF_STEM = re.compile(r"^textures(_addon)?$", re.IGNORECASE)
_PATCH_TEXTURE_STEM = re.compile(r"^textures_.+", re.IGNORECASE)

# Visuals we can turn into printable triangles when the file is in the VFS.
_RESOLVABLE_VISUALS = {
    VisualType.MESH,
    VisualType.MULTI_RESOLUTION_MESH,
    VisualType.MORPH_MESH,
}

# Skip LevelCompo (world mesh carrier) and non-geometry VOB types.
_SKIP_VOB_TYPES = {
    VobType.zCVobLevelCompo,
    VobType.zCVobLight,
    VobType.zCVobSound,
    VobType.zCVobSoundDaytime,
    VobType.zCVobSpot,
    VobType.zCVobStartpoint,
    VobType.zCZoneZFog,
    VobType.zCZoneZFogDefault,
    VobType.zCZoneVobFarPlane,
    VobType.zCZoneVobFarPlaneDefault,
    VobType.oCZoneMusic,
    VobType.oCZoneMusicDefault,
    VobType.zCTrigger,
    VobType.zCTriggerList,
    VobType.zCTriggerUntouch,
    VobType.zCTriggerWorldStart,
    VobType.oCTriggerScript,
    VobType.oCTriggerChangeLevel,
    VobType.oCCSTrigger,
    VobType.zCMessageFilter,
    VobType.zCCodeMaster,
    VobType.zCMoverController,
    VobType.zCPFXController,
    VobType.zCCSCamera,
    VobType.zCCamTrj_KeyFrame,
    VobType.zCEarthquake,
    VobType.zCVobScreenFX,
    VobType.zCVobLensFlare,
    VobType.ignored,
    VobType.unknown,
}


@dataclass
class ConvertResult:
    obj_text: str
    source_format: str
    vertex_count: int
    face_count: int
    bbox_min: tuple[float, float, float]
    bbox_max: tuple[float, float, float]
    terrain_faces: int = 0
    props_faces: int = 0
    arch_faces: int = 0
    vegetation_faces: int = 0
    unresolved_vobs: int = 0
    warning: str = ""
    notes: list[str] = field(default_factory=list)
    mounted_archives: list[str] = field(default_factory=list)


ArchiveInput = Path | tuple[str, bytes]


def _vec3(p) -> tuple[float, float, float]:
    return (float(p.x), float(p.y), float(p.z))


def _bbox_from_xyz(points: list[tuple[float, float, float]]) -> tuple[
    tuple[float, float, float], tuple[float, float, float]
]:
    if not points:
        return (0.0, 0.0, 0.0), (0.0, 0.0, 0.0)
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    zs = [p[2] for p in points]
    return (min(xs), min(ys), min(zs)), (max(xs), max(ys), max(zs))


def _bbox_from_positions(positions: Iterable) -> tuple[
    tuple[float, float, float], tuple[float, float, float]
]:
    return _bbox_from_xyz([_vec3(p) for p in positions])


def _safe_group_name(name: str) -> str:
    cleaned = "".join(ch if ch.isalnum() or ch in "._-" else "_" for ch in name.strip())
    return cleaned or "mesh"


def _poly_skip_helpers(poly) -> bool:
    """Match ZenKit Mesh::triangulate helper exclusions."""
    return bool(poly.is_portal or poly.is_ghost_occluder or poly.is_outdoor)


def _emit_mesh_faces(
    mesh: Mesh,
    *,
    skip_lod: bool,
    index_offset: int = 0,
    allowed_indices: set[int] | None = None,
) -> tuple[list[str], int]:
    """Triangulate mesh polygons into OBJ face lines. Returns (lines, face_count)."""
    lines: list[str] = []
    face_count = 0
    for pi, poly in enumerate(mesh.polygons):
        if allowed_indices is not None and pi not in allowed_indices:
            continue
        if _poly_skip_helpers(poly):
            continue
        if skip_lod and poly.is_lod:
            continue
        idx = poly.position_indices
        if len(idx) < 3:
            continue
        a = idx[0] + 1 + index_offset
        for i in range(1, len(idx) - 1):
            b = idx[i] + 1 + index_offset
            c = idx[i + 1] + 1 + index_offset
            lines.append(f"f {a} {b} {c}")
            face_count += 1
    return lines, face_count


def _leaf_index_set(world: World) -> set[int] | None:
    """Unique BSP leaf polygon indices; None if tree has none (use all)."""
    try:
        leaves = world.bsp_tree.leaf_polygon_indices
    except Exception:  # noqa: BLE001 — some archives lack a usable tree
        return None
    if not leaves:
        return None
    return {int(i) for i in leaves}


def _emit_layer_objects(
    lines: list[str],
    *,
    object_stem: str,
    positions: list[tuple[float, float, float]],
    terrain_faces: list[tuple[int, int, int]],
    arch_groups: list[list[tuple[int, int, int]]],
    vegetation_faces: list[tuple[int, int, int]],
    index_offset: int = 0,
) -> tuple[int, int, int, int]:
    """Append shared vertices + TERRAIN / ARCH_* / VEGETATION objects.

    Returns (new_offset, terrain_face_count, arch_face_count, veg_face_count).
    """
    stem = _safe_group_name(object_stem)
    for x, y, z in positions:
        lines.append(f"v {x:.6f} {y:.6f} {z:.6f}")

    def _faces(tris: list[tuple[int, int, int]]) -> int:
        count = 0
        for a, b, c in tris:
            lines.append(
                f"f {a + 1 + index_offset} {b + 1 + index_offset} {c + 1 + index_offset}"
            )
            count += 1
        return count

    terrain_count = 0
    if terrain_faces:
        lines.append(f"o {stem}_TERRAIN")
        terrain_count = _faces(terrain_faces)

    arch_count = 0
    if arch_groups:
        lines.append(f"o {stem}_ARCH")
        for gi, group in enumerate(arch_groups, start=1):
            lines.append(f"g ARCH_{gi:03d}")
            arch_count += _faces(group)

    veg_count = 0
    if vegetation_faces:
        lines.append(f"o {stem}_VEGETATION")
        veg_count = _faces(vegetation_faces)

    return index_offset + len(positions), terrain_count, arch_count, veg_count


def mesh_to_obj(
    mesh: Mesh,
    *,
    object_name: str = "LEVEL",
    skip_lod: bool = True,
    allowed_indices: set[int] | None = None,
    already_leaf_filtered: bool = False,
) -> ConvertResult:
    """Export a ZenGin world/compiled Mesh (.MSH / world.mesh) to layered OBJ."""
    use_skip_lod = skip_lod and not already_leaf_filtered
    classified = classify_compiled_mesh(
        mesh,
        allowed_indices=allowed_indices,
        skip_lod=use_skip_lod,
    )
    # Standalone MSH: if LOD filter wiped everything, retry with helpers only.
    if (
        not classified.terrain_faces
        and not classified.arch_faces
        and not classified.vegetation_faces
        and len(classified.positions) > 0
        and use_skip_lod
    ):
        classified = classify_compiled_mesh(
            mesh,
            allowed_indices=allowed_indices,
            skip_lod=False,
        )

    if (
        not classified.terrain_faces
        and not classified.arch_faces
        and not classified.vegetation_faces
    ):
        raise ValueError(
            "Keine druckbare Geometrie gefunden (nur Portale/Ghost oder leeres Mesh)."
        )

    lines: list[str] = [
        "# Gothic Print Worlds — ZenKit Mesh → OBJ (layered)",
        "# Objects: *_TERRAIN, *_ARCH (+ g ARCH_NNN), *_VEGETATION",
    ]
    _offset, terrain_n, arch_n, veg_n = _emit_layer_objects(
        lines,
        object_stem=object_name,
        positions=classified.positions,
        terrain_faces=classified.terrain_faces,
        arch_groups=classified.arch_groups
        or ([classified.arch_faces] if classified.arch_faces else []),
        vegetation_faces=classified.vegetation_faces,
    )
    props_n = arch_n + veg_n
    bbox_min, bbox_max = _bbox_from_xyz(classified.positions)
    return ConvertResult(
        obj_text="\n".join(lines) + "\n",
        source_format="msh",
        vertex_count=len(classified.positions),
        face_count=terrain_n + props_n,
        bbox_min=bbox_min,
        bbox_max=bbox_max,
        terrain_faces=terrain_n,
        props_faces=props_n,
        arch_faces=arch_n,
        vegetation_faces=veg_n,
        notes=list(classified.notes),
    )


def mrm_to_obj(mrm: MultiResolutionMesh, *, object_name: str = "MRM") -> ConvertResult:
    """Export a MultiResolutionMesh (.MRM) to OBJ."""
    lines: list[str] = [
        "# Gothic Print Worlds — ZenKit MultiResolutionMesh → OBJ",
        f"o {_safe_group_name(object_name)}",
    ]

    positions = mrm.positions
    for p in positions:
        lines.append(f"v {p.x:.6f} {p.y:.6f} {p.z:.6f}")

    face_count = 0
    for si, sm in enumerate(mrm.submeshes):
        mat_name = getattr(getattr(sm, "material", None), "name", None) or f"sub_{si}"
        lines.append(f"g {_safe_group_name(mat_name)}")
        wedges = sm.wedges
        for tri in sm.triangles:
            w0, w1, w2 = tri.wedges
            i0 = wedges[w0].index + 1
            i1 = wedges[w1].index + 1
            i2 = wedges[w2].index + 1
            lines.append(f"f {i0} {i1} {i2}")
            face_count += 1

    if face_count == 0 or len(positions) == 0:
        raise ValueError("MRM enthält keine Vertices/Dreiecke.")

    bbox_min, bbox_max = _bbox_from_positions(positions)
    return ConvertResult(
        obj_text="\n".join(lines) + "\n",
        source_format="mrm",
        vertex_count=len(positions),
        face_count=face_count,
        bbox_min=bbox_min,
        bbox_max=bbox_max,
        terrain_faces=0,
        props_faces=face_count,
    )


def _transform_point(
    x: float, y: float, z: float, rotation, translation
) -> tuple[float, float, float]:
    """Apply VOB rotation (column-major 3×3) + translation."""
    cols = rotation.columns
    rx = cols[0].x * x + cols[1].x * y + cols[2].x * z + float(translation.x)
    ry = cols[0].y * x + cols[1].y * y + cols[2].y * z + float(translation.y)
    rz = cols[0].z * x + cols[1].z * y + cols[2].z * z + float(translation.z)
    return (rx, ry, rz)


def _vfs_find_bytes(vfs: Vfs | None, visual_name: str) -> tuple[bytes, str] | None:
    if vfs is None or not visual_name:
        return None
    stem = Path(visual_name).stem
    candidates = [
        visual_name,
        stem,
        f"{stem}.MRM",
        f"{stem}.mrm",
        f"{stem}.MSH",
        f"{stem}.msh",
        f"{stem}.MMB",
        f"{stem}.mmb",
        f"{stem}.MDL",
        f"{stem}.mdl",
        f"{stem}.MDM",
        f"{stem}.mdm",
    ]
    seen: set[str] = set()
    for name in candidates:
        key = name.lower()
        if key in seen:
            continue
        seen.add(key)
        node = vfs.find(name)
        if node is not None and node.is_file():
            return bytes(node.data), name
    return None


def _append_mrm_transformed(
    lines: list[str],
    mrm: MultiResolutionMesh,
    *,
    object_name: str,
    index_offset: int,
    rotation,
    translation,
) -> tuple[int, int, list[tuple[float, float, float]]]:
    lines.append(f"o {_safe_group_name(object_name)}")
    points: list[tuple[float, float, float]] = []
    for p in mrm.positions:
        xyz = _transform_point(float(p.x), float(p.y), float(p.z), rotation, translation)
        points.append(xyz)
        lines.append(f"v {xyz[0]:.6f} {xyz[1]:.6f} {xyz[2]:.6f}")

    faces = 0
    for si, sm in enumerate(mrm.submeshes):
        mat_name = getattr(getattr(sm, "material", None), "name", None) or f"sub_{si}"
        lines.append(f"g {_safe_group_name(mat_name)}")
        wedges = sm.wedges
        for tri in sm.triangles:
            w0, w1, w2 = tri.wedges
            i0 = wedges[w0].index + 1 + index_offset
            i1 = wedges[w1].index + 1 + index_offset
            i2 = wedges[w2].index + 1 + index_offset
            lines.append(f"f {i0} {i1} {i2}")
            faces += 1
    return index_offset + len(points), faces, points


def _append_mesh_transformed(
    lines: list[str],
    mesh: Mesh,
    *,
    object_name: str,
    index_offset: int,
    rotation,
    translation,
) -> tuple[int, int, list[tuple[float, float, float]]]:
    lines.append(f"o {_safe_group_name(object_name)}")
    points: list[tuple[float, float, float]] = []
    local = list(mesh.positions)
    for p in local:
        xyz = _transform_point(float(p.x), float(p.y), float(p.z), rotation, translation)
        points.append(xyz)
        lines.append(f"v {xyz[0]:.6f} {xyz[1]:.6f} {xyz[2]:.6f}")

    face_lines, faces = _emit_mesh_faces(mesh, skip_lod=False, index_offset=index_offset)
    lines.extend(face_lines)
    return index_offset + len(points), faces, points


def _iter_vobs(roots: list[VirtualObject]) -> Iterable[VirtualObject]:
    stack = list(roots)
    while stack:
        vob = stack.pop()
        yield vob
        try:
            children = vob.children
        except Exception:  # noqa: BLE001
            children = []
        for child in reversed(list(children or [])):
            stack.append(child)


def _export_vob_visuals(
    lines: list[str],
    roots: list[VirtualObject],
    *,
    vfs: Vfs | None,
    index_offset: int,
) -> tuple[int, int, int, list[tuple[float, float, float]]]:
    """Append resolvable VOB meshes. Returns (offset, faces, unresolved, points)."""
    faces_total = 0
    unresolved = 0
    all_points: list[tuple[float, float, float]] = []
    offset = index_offset
    mesh_cache: dict[str, tuple[str, object]] = {}

    for vob in _iter_vobs(roots):
        try:
            vtype = vob.type
        except Exception:  # noqa: BLE001
            continue
        if vtype in _SKIP_VOB_TYPES:
            continue

        visual = None
        try:
            visual = vob.visual
        except Exception:  # noqa: BLE001
            visual = None
        if visual is None:
            continue
        try:
            vis_type = visual.type
            vis_name = visual.name or ""
        except Exception:  # noqa: BLE001
            continue
        if vis_type not in _RESOLVABLE_VISUALS or not vis_name:
            continue
        if not getattr(vob, "show_visual", True):
            continue

        found = _vfs_find_bytes(vfs, vis_name)
        if found is None:
            unresolved += 1
            continue

        payload, resolved_name = found
        cache_key = resolved_name.lower()
        if cache_key not in mesh_cache:
            lower = resolved_name.lower()
            try:
                if lower.endswith(".mrm"):
                    mesh_cache[cache_key] = ("mrm", MultiResolutionMesh.load(payload))
                elif lower.endswith(".msh"):
                    mesh_cache[cache_key] = ("msh", Mesh.load(payload))
                else:
                    # Try MRM first (most static props), then Mesh.
                    try:
                        mesh_cache[cache_key] = ("mrm", MultiResolutionMesh.load(payload))
                    except Exception:  # noqa: BLE001
                        mesh_cache[cache_key] = ("msh", Mesh.load(payload))
            except Exception:  # noqa: BLE001
                unresolved += 1
                continue

        kind, geom = mesh_cache[cache_key]
        vob_name = getattr(vob, "name", None) or Path(vis_name).stem or "vob"
        obj_name = f"VOB_{_safe_group_name(vob_name)}"
        try:
            rotation = vob.rotation
            translation = vob.position
        except Exception:  # noqa: BLE001
            unresolved += 1
            continue

        if kind == "mrm":
            offset, faces, pts = _append_mrm_transformed(
                lines,
                geom,  # type: ignore[arg-type]
                object_name=obj_name,
                index_offset=offset,
                rotation=rotation,
                translation=translation,
            )
        else:
            offset, faces, pts = _append_mesh_transformed(
                lines,
                geom,  # type: ignore[arg-type]
                object_name=obj_name,
                index_offset=offset,
                rotation=rotation,
                translation=translation,
            )
        faces_total += faces
        all_points.extend(pts)

    return offset, faces_total, unresolved, all_points


def world_to_obj(
    world: World,
    *,
    object_name: str = "LEVEL",
    vfs: Vfs | None = None,
) -> ConvertResult:
    """Export World.mesh (layered) + resolvable VOB visuals to one OBJ."""
    mesh = world.mesh
    if mesh is None or len(mesh.positions) == 0:
        raise ValueError(
            "ZEN geladen, aber ohne Weltmesh — keine Geometrie zum Drucken. "
            "Tipp: WORLD.ZEN / NEWWORLD.ZEN aus Worlds.vdf (kompiliertes Mesh), "
            "nicht nur VOB-Instanzen."
        )

    lines: list[str] = [
        "# Gothic Print Worlds — ZenKit World (mesh + VOBs) → OBJ",
        "# Layers: *_TERRAIN, *_ARCH (g ARCH_NNN), *_VEGETATION, VOB_*",
    ]

    # World.load leaf-filters via BSP. If the poly list still looks unfiltered
    # (leaf count << poly count), restrict to leaf indices ourselves. Never skip
    # is_lod here — that deletes outdoor terrain and leaves sparse building shells.
    leaf_set = _leaf_index_set(world)
    poly_count = len(mesh.polygons)
    allowed: set[int] | None = None
    if leaf_set is not None and poly_count > 0 and len(leaf_set) < poly_count * 0.98:
        allowed = leaf_set

    classified = classify_compiled_mesh(mesh, allowed_indices=allowed, skip_lod=False)
    if (
        not classified.terrain_faces
        and not classified.arch_faces
        and not classified.vegetation_faces
        and poly_count > 0
        and allowed is not None
    ):
        # Leaf allow-list empty/mismatched — classify full helper-filtered mesh.
        classified = classify_compiled_mesh(mesh, allowed_indices=None, skip_lod=False)

    offset, terrain_faces, arch_faces, veg_faces = _emit_layer_objects(
        lines,
        object_stem=object_name,
        positions=classified.positions,
        terrain_faces=classified.terrain_faces,
        arch_groups=classified.arch_groups
        or ([classified.arch_faces] if classified.arch_faces else []),
        vegetation_faces=classified.vegetation_faces,
    )
    terrain_pts = list(classified.positions)

    offset, vob_faces, unresolved, vob_pts = _export_vob_visuals(
        lines,
        list(world.root_objects or []),
        vfs=vfs,
        index_offset=offset,
    )
    baked_props = arch_faces + veg_faces
    props_faces = baked_props + vob_faces
    all_points = terrain_pts + vob_pts

    if terrain_faces == 0 and props_faces == 0:
        raise ValueError(
            "ZEN ohne druckbare Terrain- oder Prop-Geometrie "
            "(Weltmesh leer und keine auflösbaren VOB-Meshes)."
        )

    warning = ""
    notes: list[str] = list(classified.notes)
    if terrain_faces == 0 and props_faces > 0:
        warning = (
            "Nur Props/ARCH/VOB-Meshes exportiert — gefiltertes Terrain fehlt. "
            "Schichten-Toggle kann das Gelände nicht herbeizaubern. "
            "Bitte WORLD.ZEN mit kompiliertem Mesh nutzen; VOB-only ZEN reicht nicht."
        )
        notes.append(warning)
    elif unresolved > 0:
        notes.append(
            f"{unresolved} VOB-Visuals ohne Mesh in der VFS "
            "(Meshes.vdf / _work/data mitgeben für Gebäude-Props)."
        )
    if vob_faces == 0 and unresolved > 0:
        notes.append(
            "Terrain/ARCH aus World.mesh exportiert; VOB-Props fehlen ohne Mesh-Archiv."
        )
    if arch_faces or veg_faces:
        notes.append(
            f"World.mesh Split: Terrain {terrain_faces}, ARCH {arch_faces}, "
            f"Vegetation {veg_faces}, VOB {vob_faces}."
        )

    bbox_min, bbox_max = _bbox_from_xyz(all_points)
    return ConvertResult(
        obj_text="\n".join(lines) + "\n",
        source_format="zen",
        vertex_count=len(all_points),
        face_count=terrain_faces + props_faces,
        bbox_min=bbox_min,
        bbox_max=bbox_max,
        terrain_faces=terrain_faces,
        props_faces=props_faces,
        arch_faces=arch_faces,
        vegetation_faces=veg_faces,
        unresolved_vobs=unresolved,
        warning=warning,
        notes=notes,
    )


def convert_bytes(
    data: bytes,
    filename: str,
    *,
    vfs: Vfs | None = None,
    companion_archives: Sequence[ArchiveInput] | None = None,
    data_dir: str | Path | None = None,
    include_textures: bool = False,
) -> ConvertResult:
    """Detect format from filename and convert bytes to OBJ.

    For ``.zen``, companion Meshes.vdf uploads and/or ``GOTHIC_DATA_DIR`` are
    mounted so VOB visuals resolve to printable geometry.
    """
    lower = filename.lower()
    stem = Path(filename).stem

    if lower.endswith(".mrm"):
        mrm = MultiResolutionMesh.load(data)
        return mrm_to_obj(mrm, object_name=stem)

    if lower.endswith(".msh"):
        mesh = Mesh.load(data)
        result = mesh_to_obj(mesh, object_name=stem, skip_lod=True)
        result.source_format = "msh"
        return result

    if lower.endswith(".zen"):
        mounted: list[str] = []
        active_vfs = vfs
        if active_vfs is None and (companion_archives or data_dir or gothic_data_dir()):
            active_vfs, mounted = build_vfs(
                companion_archives,
                data_dir=data_dir,
                include_textures=include_textures,
            )
        world = World.load(data)
        result = world_to_obj(world, object_name=stem or "LEVEL", vfs=active_vfs)
        result.source_format = "zen"
        if mounted:
            result.mounted_archives = mounted
            result.notes.append("VFS: " + ", ".join(mounted))
        return result

    raise ValueError(f"Unbekanntes Format: {filename} (erwartet .zen / .msh / .mrm)")


def convert_path(path: str | Path, **kwargs) -> ConvertResult:
    path = Path(path)
    return convert_bytes(path.read_bytes(), path.name, **kwargs)


def gothic_data_dir() -> Path | None:
    """Optional game ``Data`` folder (Docker volume or host path)."""
    raw = (os.environ.get("GOTHIC_DATA_DIR") or "").strip()
    if not raw:
        return None
    path = Path(raw)
    return path if path.is_dir() else None


def discover_sidecar_vdfs(
    data_dir: str | Path,
    *,
    include_textures: bool = False,
) -> list[Path]:
    """Find meshes*.vdf (+ optional textures*) inside a Gothic Data directory."""
    root = Path(data_dir)
    if not root.is_dir():
        return []
    found: list[Path] = []
    for path in sorted(root.iterdir(), key=lambda p: p.name.lower()):
        if not path.is_file() or path.suffix.lower() != ".vdf":
            continue
        stem = path.stem
        if _MESH_VDF_STEM.match(stem):
            found.append(path)
            continue
        if include_textures and (
            _TEXTURE_VDF_STEM.match(stem) or _PATCH_TEXTURE_STEM.match(stem)
        ):
            found.append(path)
    return found


def is_mesh_sidecar_name(name: str) -> bool:
    stem = Path(name).stem
    return bool(_MESH_VDF_STEM.match(stem))


def is_texture_sidecar_name(name: str) -> bool:
    stem = Path(name).stem
    return bool(_TEXTURE_VDF_STEM.match(stem) or _PATCH_TEXTURE_STEM.match(stem))


def _archive_label(item: ArchiveInput) -> str:
    if isinstance(item, Path):
        return item.name
    return Path(item[0]).name or "upload.vdf"


def _materialize_archive(item: ArchiveInput, dest_dir: Path, index: int) -> Path:
    if isinstance(item, Path):
        if not item.is_file():
            raise FileNotFoundError(f"VDF nicht gefunden: {item}")
        return item
    name, data = item
    safe = Path(name).name or f"archive{index}.vdf"
    path = dest_dir / f"{index:02d}_{safe}"
    path.write_bytes(data)
    return path


def mount_archives(
    archives: Sequence[ArchiveInput],
    *,
    vfs: Vfs | None = None,
) -> tuple[Vfs, list[str]]:
    """Mount one or more VDF disks into a single VFS (world + meshes + …)."""
    if not archives:
        raise ValueError("Keine VDF zum Mounten.")
    active = vfs or Vfs()
    # Persist upload buffers under a unique temp dir for this mount set.
    tmp = Path(tempfile.mkdtemp(prefix="gpw-vfs-"))
    labels: list[str] = []
    for i, item in enumerate(archives):
        path = _materialize_archive(item, tmp, i)
        active.mount_disk(str(path), clobber=VfsOverwriteBehavior.OLDER)
        labels.append(_archive_label(item))
    return active, labels


def build_vfs(
    companion_archives: Sequence[ArchiveInput] | None = None,
    *,
    data_dir: str | Path | None = None,
    include_textures: bool = False,
    primary: ArchiveInput | None = None,
) -> tuple[Vfs | None, list[str]]:
    """Assemble VFS from explicit uploads + optional game Data directory."""
    mounts: list[ArchiveInput] = []
    if primary is not None:
        mounts.append(primary)
    if companion_archives:
        mounts.extend(companion_archives)

    root = Path(data_dir) if data_dir else gothic_data_dir()
    if root is not None:
        for path in discover_sidecar_vdfs(root, include_textures=include_textures):
            # Skip duplicates already provided as uploads (by basename).
            names = {_archive_label(m).lower() for m in mounts}
            if path.name.lower() not in names:
                mounts.append(path)

    if not mounts:
        return None, []
    return mount_archives(mounts)


def _mount_vdf(data: bytes, *, filename: str = "gpw-upload.vdf") -> Vfs:
    vfs, _labels = mount_archives([(filename, data)])
    return vfs


def list_vdf_entries(data: bytes) -> list[dict]:
    """List files inside a VDF; mark mesh-like entries."""
    vfs = _mount_vdf(data)
    entries: list[dict] = []

    def walk(node, prefix: str = "") -> None:
        name = node.name or ""
        if name in ("", "/"):
            path = prefix
        else:
            path = f"{prefix}/{name}".strip("/") if prefix else name

        if node.is_dir():
            for child in node.children:
                walk(child, path)
            return

        if not node.is_file():
            return

        lower = name.lower()
        kind = None
        if lower.endswith(".zen"):
            kind = "zen"
        elif lower.endswith(".msh"):
            kind = "msh"
        elif lower.endswith(".mrm"):
            kind = "mrm"

        size = len(node.data)
        entries.append(
            {
                "path": path,
                "name": name,
                "size": size,
                "convertible": kind is not None,
                "format": kind,
            }
        )

    walk(vfs.root)
    entries.sort(key=lambda e: e["path"].lower())
    return entries


def extract_vdf_entry(data: bytes, entry_path: str) -> bytes:
    vfs = _mount_vdf(data)
    node = vfs.find(entry_path) or vfs.find(Path(entry_path).name)
    if node is None or not node.is_file():
        raise FileNotFoundError(f"Eintrag nicht gefunden in VDF: {entry_path}")
    return bytes(node.data)


def convert_vdf_entry(
    data: bytes,
    entry_path: str,
    *,
    companion_archives: Sequence[ArchiveInput] | None = None,
    data_dir: str | Path | None = None,
    include_textures: bool = False,
    archive_name: str = "world.vdf",
) -> ConvertResult:
    """Convert a ZEN/MSH/MRM inside a Worlds VDF, co-mounting Meshes.vdf when given."""
    vfs, labels = build_vfs(
        companion_archives,
        data_dir=data_dir,
        include_textures=include_textures,
        primary=(archive_name, data),
    )
    assert vfs is not None
    node = vfs.find(entry_path) or vfs.find(Path(entry_path).name)
    if node is None or not node.is_file():
        raise FileNotFoundError(f"Eintrag nicht gefunden in VDF: {entry_path}")
    payload = bytes(node.data)
    result = convert_bytes(payload, Path(entry_path).name, vfs=vfs)
    result.mounted_archives = labels
    if labels:
        result.notes.append("VFS: " + ", ".join(labels))
    return result
