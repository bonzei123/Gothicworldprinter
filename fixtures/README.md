# Test fixtures

Tiny ZenGin samples for converter smoke tests (from [GothicKit/ZenKit](https://github.com/GothicKit/ZenKit) MIT samples).

| File | Purpose |
| --- | --- |
| `mesh0.mrm` | Small MultiResolutionMesh → OBJ |
| `fixture.vdf` | VDF containing `MESH0.MRM` |

Full worlds (`WORLD.ZEN` / `NEWWORLD.ZEN`) come from your game’s `Worlds.vdf` — not shipped here.

| `large-world-proxy.obj` | Synthetic terrain at Gothic world-unit scale (~12k–18k) — camera-fit / scale regression |

| `world-terrain-props.obj` | Synthetic WORLD-style OBJ with `WORLD_TERRAIN` + `VOB_*` — layer split / missing-terrain regression |
