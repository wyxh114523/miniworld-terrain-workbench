# -*- coding: utf-8 -*-
"""
沙盒地形工作台 · Python 3D 建模与体素化 SDK（纯标准库、零第三方依赖）

方便任何支持 Python 的 AI Agent（Claude / Gemini / GPT / Codex / 本地脚本）直接：
  1. 检索并使用迷你世界 888 种官方真实方块 ID（读取 data/迷你世界方块ID表.csv）
  2. 无对应颜色时自动或手动使用 667 颜色方块（"667:#RRGGBB" / color667()）
  3. 使用 3D 几何原语 / OBJ 网格体素化 / SDF 隐式函数生成建筑
  4. 直接写入 v3 工程文件 saves/<工程名>.sandbox.json 或推送到运行中的工作台
"""
from __future__ import annotations

import csv
import json
import math
import os
import random
import re
import shutil
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Tuple, Union

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CSV = ROOT / "data" / "迷你世界方块ID表.csv"
DEFAULT_SAVES = ROOT / "saves"

APP_FORMAT = "sandbox-workbench"
FORMAT_VERSION = 3
COLOR_BLOCK_ID = 667
CHUNK = 16
Y_MIN = 0
Y_MAX = 255

_HEX_RE = re.compile(r"^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")
_SPEC_667_RE = re.compile(r"^667\s*:\s*#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})(?:\s*:\s*(.*))?$")


def default_real_id_at(y: int) -> int:
    if y == 0:
        return 1
    if 1 <= y <= 3:
        return 104
    if 4 <= y <= 5:
        return 101
    if y == 6:
        return 100
    return 0


def normalize_hex(hex_str: str) -> Optional[str]:
    if not isinstance(hex_str, str):
        return None
    m = _HEX_RE.match(hex_str.strip())
    if not m:
        return None
    h = m.group(1)
    if len(h) == 3:
        h = h[0] * 2 + h[1] * 2 + h[2] * 2
    return "#" + h.upper()


def hex_to_rgb(hex_str: str) -> Tuple[int, int, int]:
    h = normalize_hex(hex_str) or "#8E8E96"
    v = int(h[1:], 16)
    return ((v >> 16) & 255, (v >> 8) & 255, v & 255)


def color_dist(a: Tuple[int, int, int], b: Tuple[int, int, int]) -> float:
    rmean = (a[0] + b[0]) * 0.5
    dr, dg, db = a[0] - b[0], a[1] - b[1], a[2] - b[2]
    return math.sqrt(((512 + rmean) * dr * dr) / 256.0 + 4.0 * dg * dg + ((767 - rmean) * db * db) / 256.0)


def sanitize_name(name: str) -> str:
    s = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", str(name or "").strip())
    s = re.sub(r"\s+", " ", s).strip(".")
    return (s[:60].strip()) or "AI建筑"


class Catalog:
    def __init__(self, csv_path: Union[str, Path] = DEFAULT_CSV):
        self.csv_path = Path(csv_path)
        self.blocks: List[Dict[str, Any]] = []
        self.by_id: Dict[int, Dict[str, Any]] = {}
        self.by_name: Dict[str, Dict[str, Any]] = {}
        self._load()

    def _load(self) -> None:
        with self.csv_path.open("r", encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            for r in reader:
                try:
                    rid = int(r["id"])
                except (KeyError, ValueError, TypeError):
                    continue
                if rid <= 0 or rid in self.by_id:
                    continue
                col = normalize_hex(r.get("color", "")) or "#8E8E96"
                entry = {
                    "id": rid,
                    "name": (r.get("name") or f"方块#{rid}").strip(),
                    "category": (r.get("category") or "基础方块").strip(),
                    "color": col,
                    "rgb": hex_to_rgb(col),
                    "alpha": float(r.get("alpha") or 1),
                    "data": int(r.get("data") or 0),
                    "note": (r.get("note") or "").strip(),
                }
                self.blocks.append(entry)
                self.by_id[rid] = entry
                self.by_name.setdefault(entry["name"], entry)

    def get(self, rid: int) -> Optional[Dict[str, Any]]:
        return self.by_id.get(int(rid))

    def id(self, name_or_id: Union[int, str]) -> int:
        if isinstance(name_or_id, int):
            if name_or_id == 0:
                return 0
            if name_or_id in self.by_id:
                return name_or_id
            raise KeyError(f"未知的官方方块 ID: {name_or_id}")
        s = str(name_or_id).strip()
        if s in ("0", "air", "AIR", "空气"):
            return 0
        if s.isdigit():
            return self.id(int(s))
        if s in self.by_name:
            return self.by_name[s]["id"]
        for b in self.blocks:
            if s in b["name"]:
                return b["id"]
        raise KeyError(f"找不到官方方块: {s}")

    def search(self, query: str = "", category: str = "", limit: int = 30) -> List[Dict[str, Any]]:
        q = query.strip().lower()
        out = []
        for b in self.blocks:
            if category and category != "all" and b["category"] != category:
                continue
            if q and q not in f"{b['name']} {b['id']} {b['category']} {b['note']}".lower():
                continue
            out.append({k: b[k] for k in ("id", "name", "category", "color", "alpha", "data")})
            if len(out) >= limit:
                break
        return out

    def nearest_block(
        self,
        hex_str: str,
        category: str = "",
        max_dist: float = 45.0,
        opaque_only: bool = True,
        name: str = "",
    ) -> Dict[str, Any]:
        h = normalize_hex(hex_str)
        if not h:
            raise ValueError(f"无效颜色值: {hex_str}")
        target = hex_to_rgb(h)
        best, best_d = None, 1e9
        for b in self.blocks:
            if b["id"] == COLOR_BLOCK_ID:
                continue
            if opaque_only and b["alpha"] < 1.0:
                continue
            if category and b["category"] != category:
                continue
            d = color_dist(target, b["rgb"])
            if d < best_d:
                best, best_d = b, d
        if best and best_d <= max_dist:
            return {
                "id": best["id"],
                "name": best["name"],
                "color": best["color"],
                "dist": round(best_d, 1),
                "fallback667": False,
                "spec": best["id"],
            }
        lbl = name or f"667色块 {h}"
        return {
            "id": COLOR_BLOCK_ID,
            "name": lbl,
            "color": h,
            "dist": round(best_d, 1) if best else 999.0,
            "fallback667": True,
            "spec": {"id": COLOR_BLOCK_ID, "color": h, "name": lbl},
        }


class VoxelBuilder:
    """3D 建筑建模与体素化构建器（直接输出 v3 .sandbox.json）"""

    def __init__(self, catalog: Optional[Catalog] = None, description: str = "", generator: str = "ai-python-builder"):
        self.catalog = catalog or Catalog()
        self.materials: Dict[str, str] = {}
        self._key_to_spec: Dict[str, Any] = {}
        self._key_to_meta: Dict[str, Dict[str, Any]] = {}
        self._voxels: Dict[Tuple[int, int, int], str] = {}
        self.description = description
        self.generator = generator
        self._register_spec(0)

    def _register_spec(self, spec: Any) -> str:
        if spec == 0:
            self._key_to_spec.setdefault("0", 0)
            self._key_to_meta.setdefault("0", {"id": 0, "name": "空气", "color": "#000000", "is667": False})
            return "0"
        if isinstance(spec, int):
            b = self.catalog.get(spec)
            if not b:
                raise ValueError(f"未知的官方方块 ID: {spec}")
            k = str(b["id"])
            if k not in self._key_to_spec:
                self._key_to_spec[k] = b["id"]
                self._key_to_meta[k] = {"id": b["id"], "name": b["name"], "color": b["color"], "is667": False}
            return k
        if isinstance(spec, dict) and int(spec.get("id", -1)) == COLOR_BLOCK_ID and spec.get("color"):
            h = normalize_hex(str(spec["color"]))
            if not h:
                raise ValueError(f"无效的 667 色值: {spec['color']}")
            k = f"667:{h}"
            nm = str(spec.get("name") or f"667色块 {h}").strip()[:32]
            if k not in self._key_to_spec:
                entry = {"id": COLOR_BLOCK_ID, "color": h}
                if nm != f"667色块 {h}":
                    entry["name"] = nm
                self._key_to_spec[k] = entry
                self._key_to_meta[k] = {"id": COLOR_BLOCK_ID, "name": nm, "color": h, "is667": True}
            return k
        raise ValueError(f"无法解析方块规格: {spec!r}")

    def resolve(self, mat: Any) -> str:
        if mat in (0, "0", "air", "空气"):
            return self._register_spec(0)
        if isinstance(mat, str) and mat in self.materials:
            return self.materials[mat]
        if isinstance(mat, int):
            return self._register_spec(mat)
        if isinstance(mat, str):
            s = mat.strip()
            m = _SPEC_667_RE.match(s)
            if m:
                h = normalize_hex("#" + m.group(1))
                return self._register_spec({"id": COLOR_BLOCK_ID, "color": h, "name": (m.group(2) or "").strip()})
            if s.startswith("#") and normalize_hex(s):
                return self._register_spec(self.catalog.nearest_block(s)["spec"])
            return self._register_spec(self.catalog.id(s))
        if isinstance(mat, dict):
            if "nearColor" in mat:
                near = self.catalog.nearest_block(mat["nearColor"], category=mat.get("category", ""), max_dist=float(mat.get("maxDist", 45)))
                return self._register_spec(near["spec"])
            if int(mat.get("id", -1)) == COLOR_BLOCK_ID and mat.get("color"):
                return self._register_spec(mat)
            if "id" in mat:
                return self._register_spec(int(mat["id"]))
        raise ValueError(f"无效材质: {mat!r}")

    def color667(self, hex_str: str, name: str = "") -> Dict[str, Any]:
        h = normalize_hex(hex_str)
        if not h:
            raise ValueError(f"无效色值: {hex_str}")
        spec = {"id": COLOR_BLOCK_ID, "color": h}
        if name:
            spec["name"] = name
        self._register_spec(spec)
        return spec

    def define_materials(self, mapping: Dict[str, Any]) -> "VoxelBuilder":
        for alias, spec in mapping.items():
            self.materials[alias] = self.resolve(spec)
        return self

    def set(self, x: float, y: float, z: float, mat: Any, replace_air_only: bool = False) -> bool:
        ix, iy, iz = round(x), round(y), round(z)
        if iy < Y_MIN or iy > Y_MAX:
            return False
        key = self.resolve(mat)
        pos = (ix, iy, iz)
        if replace_air_only and pos in self._voxels and self._voxels[pos] != "0":
            return False
        self._voxels[pos] = key
        return True

    def clear(self, x: float, y: float, z: float) -> bool:
        return self.set(x, y, z, 0)

    def box(
        self, x0: int, y0: int, z0: int, x1: int, y1: int, z1: int, mat: Any,
        hollow: bool = False, walls_only: bool = False, thickness: int = 1, replace_air_only: bool = False
    ) -> "VoxelBuilder":
        ax, bx = min(round(x0), round(x1)), max(round(x0), round(x1))
        ay, by = max(Y_MIN, min(round(y0), round(y1))), min(Y_MAX, max(round(y0), round(y1)))
        az, bz = min(round(z0), round(z1)), max(round(z0), round(z1))
        key = self.resolve(mat)
        t = max(1, int(thickness))
        for y in range(ay, by + 1):
            for z in range(az, bz + 1):
                for x in range(ax, bx + 1):
                    if walls_only and not (x - ax < t or bx - x < t or z - az < t or bz - z < t):
                        continue
                    if hollow and not walls_only and not (
                        x - ax < t or bx - x < t or z - az < t or bz - z < t or y - ay < t or by - y < t
                    ):
                        continue
                    pos = (x, y, z)
                    if replace_air_only and pos in self._voxels and self._voxels[pos] != "0":
                        continue
                    self._voxels[pos] = key
        return self

    def carve_box(self, x0: int, y0: int, z0: int, x1: int, y1: int, z1: int) -> "VoxelBuilder":
        return self.box(x0, y0, z0, x1, y1, z1, 0)

    def cylinder(
        self, cx: float, y0: int, cz: float, r: float, h: int, mat: Any,
        rz: Optional[float] = None, hollow: bool = False, thickness: float = 1.0
    ) -> "VoxelBuilder":
        key = self.resolve(mat)
        rx = max(0.5, float(r))
        r_z = max(0.5, float(rz if rz is not None else rx))
        irx, irz = max(0.0, rx - thickness), max(0.0, r_z - thickness)
        for y in range(max(Y_MIN, round(y0)), min(Y_MAX, round(y0) + max(1, round(h)) - 1) + 1):
            for z in range(math.floor(cz - r_z), math.ceil(cz + r_z) + 1):
                for x in range(math.floor(cx - rx), math.ceil(cx + rx) + 1):
                    if ((x - cx) / rx) ** 2 + ((z - cz) / r_z) ** 2 > 1.0001:
                        continue
                    if hollow and irx > 0 and irz > 0 and ((x - cx) / irx) ** 2 + ((z - cz) / irz) ** 2 < 1.0:
                        continue
                    self._voxels[(x, y, z)] = key
        return self

    def cone(
        self, cx: float, y0: int, cz: float, r_bottom: float, r_top: float, h: int, mat: Any,
        hollow: bool = False, thickness: float = 1.0
    ) -> "VoxelBuilder":
        key = self.resolve(mat)
        height = max(1, round(h))
        for dy in range(height):
            y = round(y0) + dy
            if y < Y_MIN or y > Y_MAX:
                continue
            frac = 0.0 if height == 1 else dy / (height - 1)
            rr = r_bottom + (r_top - r_bottom) * frac
            if rr < 0.45:
                self._voxels[(round(cx), y, round(cz))] = key
                continue
            er = max(0.5, rr)
            ir = max(0.0, er - thickness)
            for z in range(math.floor(cz - er), math.ceil(cz + er) + 1):
                for x in range(math.floor(cx - er), math.ceil(cx + er) + 1):
                    if ((x - cx) / er) ** 2 + ((z - cz) / er) ** 2 > 1.02:
                        continue
                    if hollow and ir > 0.4 and dy < height - 1 and ((x - cx) / ir) ** 2 + ((z - cz) / ir) ** 2 < 1.0:
                        continue
                    self._voxels[(x, y, z)] = key
        return self

    def dome(self, cx: float, y0: int, cz: float, r: float, h: Optional[float], mat: Any, hollow: bool = False, thickness: float = 1.0) -> "VoxelBuilder":
        key = self.resolve(mat)
        rx = max(0.5, float(r))
        ry = max(0.5, float(h if h is not None else rx))
        for y in range(max(Y_MIN, round(y0)), min(Y_MAX, math.ceil(y0 + ry)) + 1):
            for z in range(math.floor(cz - rx), math.ceil(cz + rx) + 1):
                for x in range(math.floor(cx - rx), math.ceil(cx + rx) + 1):
                    if ((x - cx) / rx) ** 2 + ((y - y0) / ry) ** 2 + ((z - cz) / rx) ** 2 > 1.0001:
                        continue
                    if hollow and rx > thickness and ry > thickness:
                        if ((x - cx) / (rx - thickness)) ** 2 + ((y - y0) / (ry - thickness)) ** 2 + ((z - cz) / (rx - thickness)) ** 2 < 1.0:
                            continue
                    self._voxels[(x, y, z)] = key
        return self

    def arch(
        self, cx: float, y0: int, cz: float, span: float, rise: float, depth: int, axis: str, mat: Any,
        thickness: float = 1.2, carve_interior: bool = True, pointed: bool = False
    ) -> "VoxelBuilder":
        key = self.resolve(mat)
        hs, ry = max(1.0, span / 2.0), max(1.0, float(rise))
        d0 = -((max(1, depth) - 1) // 2)
        d1 = d0 + max(1, depth) - 1
        along_z = axis.lower() == "z"
        for du in range(-math.ceil(hs + thickness), math.ceil(hs + thickness) + 1):
            au = abs(du)
            if au > hs:
                iy = -1.0
            elif pointed:
                iy = ry * (1.0 - (au / hs) ** 1.55)
            else:
                iy = ry * math.sqrt(max(0.0, 1.0 - (au / hs) ** 2))
            os_, or_ = hs + thickness, ry + thickness
            oy = -1.0
            if au <= os_:
                oy = or_ * (1.0 - (au / os_) ** 1.55) if pointed else or_ * math.sqrt(max(0.0, 1.0 - (au / os_) ** 2))
            for dv in range(0, math.ceil(ry + thickness) + 1):
                for dd in range(d0, d1 + 1):
                    wx = round(cx + du) if along_z else round(cx + dd)
                    wz = round(cz + dd) if along_z else round(cz + du)
                    wy = round(y0 + dv)
                    if Y_MIN <= wy <= Y_MAX:
                        if dv <= iy and carve_interior:
                            self._voxels[(wx, wy, wz)] = "0"
                        elif iy < dv <= oy:
                            self._voxels[(wx, wy, wz)] = key
        return self

    def crenellations(self, x0: int, y: int, z0: int, x1: int, z1: int, mat: Any, step: int = 2, height: int = 1) -> "VoxelBuilder":
        ax, bx = min(round(x0), round(x1)), max(round(x0), round(x1))
        az, bz = min(round(z0), round(z1)), max(round(z0), round(z1))
        key = self.resolve(mat)
        st = max(2, int(step))
        def put(x: int, z: int, idx: int) -> None:
            if ((x in (ax, bx)) and (z in (az, bz))) or (idx % st == 0):
                for dy in range(max(1, int(height))):
                    if Y_MIN <= y + dy <= Y_MAX:
                        self._voxels[(x, y + dy, z)] = key
        for x in range(ax, bx + 1):
            put(x, az, x - ax)
            if bz != az:
                put(x, bz, x - ax)
        for z in range(az + 1, bz):
            put(ax, z, z - az)
            if bx != ax:
                put(bx, z, z - az)
        return self

    def voxelize_sdf(self, bounds: Dict[str, int], sdf_fn: Callable[[int, int, int], float], mat_or_fn: Any) -> "VoxelBuilder":
        fixed = None if callable(mat_or_fn) else self.resolve(mat_or_fn)
        for y in range(max(Y_MIN, bounds["y0"]), min(Y_MAX, bounds["y1"]) + 1):
            for z in range(bounds["z0"], bounds["z1"] + 1):
                for x in range(bounds["x0"], bounds["x1"] + 1):
                    d = sdf_fn(x, y, z)
                    if d <= 0:
                        k = fixed if fixed is not None else self.resolve(mat_or_fn(x, y, z, d))
                        self._voxels[(x, y, z)] = k
        return self

    def voxelize_mesh(
        self, vertices: Sequence[Sequence[float]], triangles: Sequence[Sequence[int]], mat: Any,
        scale: float = 1.0, offset: Tuple[float, float, float] = (0.0, 7.0, 0.0), rotate_y: float = 0.0, solid_fill: bool = False
    ) -> "VoxelBuilder":
        key = self.resolve(mat)
        rad = math.radians(rotate_y)
        cr, sr = math.cos(rad), math.sin(rad)
        pts = [(v[0] * scale * cr - v[2] * scale * sr + offset[0], v[1] * scale + offset[1], v[0] * scale * sr + v[2] * scale * cr + offset[2]) for v in vertices]
        surf = set()
        for t in triangles:
            a, b, c = pts[t[0]], pts[t[1]], pts[t[2]]
            edge = max(math.dist(a, b), math.dist(a, c), math.dist(b, c))
            steps = max(1, math.ceil(edge * 2.2))
            for i in range(steps + 1):
                u = i / steps
                for j in range(steps - i + 1):
                    v = j / steps
                    w = 1.0 - u - v
                    vx, vy, vz = round(a[0] * w + b[0] * u + c[0] * v), round(a[1] * w + b[1] * u + c[1] * v), round(a[2] * w + b[2] * u + c[2] * v)
                    if Y_MIN <= vy <= Y_MAX:
                        surf.add((vx, vy, vz))
                        self._voxels[(vx, vy, vz)] = key
        if solid_fill and surf:
            rows: Dict[Tuple[int, int], List[int]] = {}
            for vx, vy, vz in surf:
                rows.setdefault((vy, vz), []).append(vx)
            for (vy, vz), xs in rows.items():
                if len(xs) >= 2:
                    for vx in range(min(xs) + 1, max(xs)):
                        self._voxels[(vx, vy, vz)] = key
        return self

    def voxelize_obj(
        self, obj_text: str, mat_or_map: Any = 422, target_size: Optional[float] = 28.0,
        scale: Optional[float] = None, offset: Optional[Tuple[float, float, float]] = None,
        rotate_y: float = 0.0, solid_fill: bool = False, auto_ground_y: float = 7.0
    ) -> "VoxelBuilder":
        verts: List[Tuple[float, float, float]] = []
        groups: Dict[str, List[Tuple[int, int, int]]] = {}
        cur = "default"
        for raw in obj_text.splitlines():
            ln = raw.strip()
            if not ln or ln.startswith("#"):
                continue
            parts = ln.split()
            tag = parts[0]
            if tag == "v" and len(parts) >= 4:
                verts.append((float(parts[1]), float(parts[2]), float(parts[3])))
            elif tag in ("g", "o", "usemtl") and len(parts) >= 2:
                cur = " ".join(parts[1:])
            elif tag == "f" and len(parts) >= 4:
                idxs = []
                for p in parts[1:]:
                    vi = int(p.split("/")[0])
                    idxs.append(vi - 1 if vi > 0 else len(verts) + vi)
                for i in range(1, len(idxs) - 1):
                    groups.setdefault(cur, []).append((idxs[0], idxs[i], idxs[i + 1]))
        if not verts:
            return self
        xs, ys, zs = [v[0] for v in verts], [v[1] for v in verts], [v[2] for v in verts]
        span = max(max(xs) - min(xs), max(ys) - min(ys), max(zs) - min(zs), 1e-3)
        sc = float(scale) if scale is not None else (float(target_size) / span if target_size else 1.0)
        off = offset if offset is not None else (-((min(xs) + max(xs)) * 0.5) * sc, auto_ground_y - min(ys) * sc, -((min(zs) + max(zs)) * 0.5) * sc)
        is_map = isinstance(mat_or_map, dict) and "id" not in mat_or_map and "nearColor" not in mat_or_map
        for grp, tris in groups.items():
            m = mat_or_map.get(grp, mat_or_map.get("default", 422)) if is_map else mat_or_map
            self.voxelize_mesh(verts, tris, m, scale=sc, offset=off, rotate_y=rotate_y, solid_fill=solid_fill)
        return self

    def weather(self, target_mat: Any, variants: Sequence[Any], ratio: float = 0.18, seed: int = 2026) -> "VoxelBuilder":
        tk = self.resolve(target_mat)
        vks = [self.resolve(v) for v in variants]
        if not vks:
            return self
        rng = random.Random(seed)
        for pos in list(self._voxels.keys()):
            if self._voxels[pos] == tk and rng.random() < ratio:
                self._voxels[pos] = rng.choice(vks)
        return self

    def to_project_doc(self, name: str, description: str = "") -> Dict[str, Any]:
        proj = sanitize_name(name)
        now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
        palette: List[Any] = []
        key_to_pal: Dict[str, int] = {}
        chunk_cells: Dict[Tuple[int, int], Dict[Tuple[int, int, int], int]] = {}
        modified = 0
        x0 = y0 = z0 = 10**9
        x1 = y1 = z1 = -10**9

        def pal_of(k: str) -> int:
            if k not in key_to_pal:
                palette.append(self._key_to_spec[k])
                key_to_pal[k] = len(palette)
            return key_to_pal[k]

        for (x, y, z), k in self._voxels.items():
            if not (Y_MIN <= y <= Y_MAX):
                continue
            spec = self._key_to_spec[k]
            if isinstance(spec, int) and spec == default_real_id_at(y):
                continue
            cx, cz = math.floor(x / CHUNK), math.floor(z / CHUNK)
            lx, lz = x - cx * CHUNK, z - cz * CHUNK
            chunk_cells.setdefault((cx, cz), {})[(lx, y, lz)] = pal_of(k)
            modified += 1
            x0, x1 = min(x0, x), max(x1, x)
            y0, y1 = min(y0, y), max(y1, y)
            z0, z1 = min(z0, z), max(z1, z)

        chunks: Dict[str, List[List[int]]] = {}
        for (cx, cz), cells in chunk_cells.items():
            used = set()
            boxes: List[List[int]] = []
            for lx, y, lz in sorted(cells.keys(), key=lambda p: (p[2], p[0], p[1])):
                if (lx, y, lz) in used:
                    continue
                v = cells[(lx, y, lz)]
                ye = y
                while (lx, ye + 1, lz) in cells and (lx, ye + 1, lz) not in used and cells[(lx, ye + 1, lz)] == v:
                    ye += 1
                xe = lx
                while xe + 1 < CHUNK and all(
                    (xe + 1, yy, lz) in cells and (xe + 1, yy, lz) not in used and cells[(xe + 1, yy, lz)] == v
                    for yy in range(y, ye + 1)
                ):
                    xe += 1
                ze = lz
                while ze + 1 < CHUNK and all(
                    (xx, yy, ze + 1) in cells and (xx, yy, ze + 1) not in used and cells[(xx, yy, ze + 1)] == v
                    for xx in range(lx, xe + 1) for yy in range(y, ye + 1)
                ):
                    ze += 1
                for zz in range(lz, ze + 1):
                    for xx in range(lx, xe + 1):
                        for yy in range(y, ye + 1):
                            used.add((xx, yy, zz))
                boxes.append([lx, y, lz, xe - lx + 1, ye - y + 1, ze - lz + 1, v])
            if boxes:
                chunks[f"{cx},{cz}"] = boxes

        bounds = {"x0": x0, "x1": x1, "y0": y0, "y1": y1, "z0": z0, "z1": z1} if modified else None
        view: Dict[str, Any] = {}
        if bounds:
            cx_f = round((x0 + x1 + 1) * 0.5, 1)
            cy_f = round(y0 + (y1 - y0 + 1) * 0.42, 1)
            cz_f = round((z0 + z1 + 1) * 0.5, 1)
            diag = math.sqrt((x1 - x0 + 1) ** 2 + (y1 - y0 + 1) ** 2 + (z1 - z0 + 1) ** 2)
            view["camera"] = {"target": [cx_f, cy_f, cz_f], "yaw": 0.72, "pitch": 0.48, "dist": max(18, round(diag * 1.18))}

        return {
            "format": APP_FORMAT,
            "version": FORMAT_VERSION,
            "catalog": "miniworld-csv",
            "name": proj,
            "createdAt": now,
            "savedAt": now,
            "meta": {
                "modified": modified,
                "chunkCount": len(chunks),
                "bounds": bounds,
                "generator": self.generator,
                "description": description or self.description,
            },
            "world": {"yMin": Y_MIN, "yMax": Y_MAX, "origin": [0, 7, 0], "anchorBlock": [0, 6, 0]},
            "palette": palette,
            "blockOverrides": [],
            "chunks": chunks,
            "view": view,
        }

    def save_project(self, name: str, saves_dir: Union[str, Path] = DEFAULT_SAVES, description: str = "") -> Dict[str, Any]:
        doc = self.to_project_doc(name, description=description)
        out_dir = Path(saves_dir)
        out_dir.mkdir(parents=True, exist_ok=True)
        target = out_dir / f"{doc['name']}.sandbox.json"
        tmp = out_dir / f"{doc['name']}.sandbox.json.tmp"
        raw = json.dumps(doc, ensure_ascii=False, separators=(",", ":"))
        tmp.write_text(raw, encoding="utf-8")
        if target.exists():
            bak_dir = out_dir / ".backup"
            bak_dir.mkdir(parents=True, exist_ok=True)
            shutil.copy2(target, bak_dir / f"{doc['name']}.sandbox.bak")
        os.replace(tmp, target)
        return {"file": str(target), "name": doc["name"], "bytes": len(raw.encode("utf-8")), "meta": doc["meta"]}

    def push_to_server(self, name: str, base_url: str = "http://127.0.0.1:7788", description: str = "") -> Dict[str, Any]:
        doc = self.to_project_doc(name, description=description)
        url = f"{base_url.rstrip('/')}/api/projects/{urllib.request.quote(doc['name'])}"
        req = urllib.request.Request(
            url,
            data=json.dumps(doc, ensure_ascii=False).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))
