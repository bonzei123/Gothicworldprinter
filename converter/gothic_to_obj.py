"""Convert Gothic ZenGin mesh formats (ZEN / MSH / MRM) to Wavefront OBJ."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

from zenkit import Mesh, MultiResolutionMesh, Vfs, VfsOverwriteBehavior, World


NATIVE_MESH_SUFFIXES = {".zen", ".msh", ".mrm"}


@dataclass
class ConvertResult:
    obj_text: str
    source_format: str
    vertex_count: int
    face_count: int
    bbox_min: tuple[float, float, float]
    bbox_max: tuple[float, float, float]


def _vec3(p) -> tuple[float, float, float]:
    return (float(p.x), float(p.y), float(p.z))


def _bbox_from_positions(positions: Iterable) -> tuple[tuple[float, float, float], tuple[float, float, float]]:
    pts = list(positions)
    if not pts:
        return (0.0, 0.0, 0.0), (0.0, 0.0, 0.0)
    xs = [float(p.x) for p in pts]
    ys = [float(p.y) for p in pts]
    zs = [float(p.z) for p in pts]
    return (min(xs), min(ys), min(zs)), (max(xs), max(ys), max(zs))


def _safe_group_name(name: str) -> str:
    cleaned = "".join(ch if ch.isalnum() or ch in "._-" else "_" for ch in name.strip())
    return cleaned or "mesh"


def _emit_mesh_faces(mesh: Mesh, *, skip_lod: bool) -> tuple[list[str], int]:
    """Triangulate mesh polygons into OBJ face lines. Returns (lines, face_count)."""
    lines: list[str] = []
    face_count = 0
    for poly in mesh.polygons:
        # Skip non-geometry helpers that bloat outdoor worlds
        if poly.is_portal or poly.is_ghost_occluder:
            continue
        if skip_lod and poly.is_lod:
            continue
        idx = poly.position_indices
        if len(idx) < 3:
            continue
        # Fan triangulation for n-gons (1-based OBJ indices)
        a = idx[0] + 1
        for i in range(1, len(idx) - 1):
            b = idx[i] + 1
            c = idx[i + 1] + 1
            lines.append(f"f {a} {b} {c}")
            face_count += 1
    return lines, face_count


def mesh_to_obj(mesh: Mesh, *, object_name: str = "LEVEL") -> ConvertResult:
    """Export a ZenGin world/compiled Mesh (.MSH / world.mesh) to OBJ."""
    header: list[str] = [
        "# Gothic Print Worlds — ZenKit Mesh → OBJ",
        f"o {_safe_group_name(object_name)}",
    ]

    positions = mesh.positions
    for p in positions:
        header.append(f"v {p.x:.6f} {p.y:.6f} {p.z:.6f}")

    face_lines, face_count = _emit_mesh_faces(mesh, skip_lod=True)
    # Some outdoor LODs mark almost every poly as LOD — fall back so WORLD.ZEN
    # still yields printable geometry instead of an empty OBJ.
    if face_count == 0 and len(positions) > 0:
        face_lines, face_count = _emit_mesh_faces(mesh, skip_lod=False)

    if face_count == 0:
        raise ValueError(
            "Keine druckbare Geometrie gefunden (nur Portale/Ghost oder leeres Mesh)."
        )

    bbox_min, bbox_max = _bbox_from_positions(positions)
    return ConvertResult(
        obj_text="\n".join(header + face_lines) + "\n",
        source_format="msh",
        vertex_count=len(positions),
        face_count=face_count,
        bbox_min=bbox_min,
        bbox_max=bbox_max,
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
    )


def convert_bytes(data: bytes, filename: str) -> ConvertResult:
    """Detect format from filename and convert bytes to OBJ."""
    lower = filename.lower()
    stem = Path(filename).stem

    if lower.endswith(".mrm"):
        mrm = MultiResolutionMesh.load(data)
        return mrm_to_obj(mrm, object_name=stem)

    if lower.endswith(".msh"):
        mesh = Mesh.load(data)
        result = mesh_to_obj(mesh, object_name=stem)
        result.source_format = "msh"
        return result

    if lower.endswith(".zen"):
        world = World.load(data)
        mesh = world.mesh
        if mesh is None or len(mesh.positions) == 0:
            raise ValueError(
                "ZEN geladen, aber ohne Weltmesh — keine Geometrie zum Drucken."
            )
        result = mesh_to_obj(mesh, object_name=stem or "LEVEL")
        result.source_format = "zen"
        return result

    raise ValueError(f"Unbekanntes Format: {filename} (erwartet .zen / .msh / .mrm)")


def convert_path(path: str | Path) -> ConvertResult:
    path = Path(path)
    return convert_bytes(path.read_bytes(), path.name)


def list_vdf_entries(data: bytes) -> list[dict]:
    """List files inside a VDF; mark mesh-like entries."""
    tmp = Path("/tmp/gpw-upload.vdf")
    tmp.write_bytes(data)
    vfs = Vfs()
    vfs.mount_disk(str(tmp), clobber=VfsOverwriteBehavior.OLDER)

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
    tmp = Path("/tmp/gpw-upload.vdf")
    tmp.write_bytes(data)
    vfs = Vfs()
    vfs.mount_disk(str(tmp), clobber=VfsOverwriteBehavior.OLDER)

    # Try full path, then basename
    node = vfs.find(entry_path) or vfs.find(Path(entry_path).name)
    if node is None or not node.is_file():
        raise FileNotFoundError(f"Eintrag nicht gefunden in VDF: {entry_path}")
    return bytes(node.data)


def convert_vdf_entry(data: bytes, entry_path: str) -> ConvertResult:
    payload = extract_vdf_entry(data, entry_path)
    return convert_bytes(payload, Path(entry_path).name)
