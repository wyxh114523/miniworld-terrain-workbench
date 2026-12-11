# 沙盒地形工作台 · AI 3D 建模接入指南

本工作台为外部 AI（Claude / Gemini / GPT / Codex / 本地 Agent 或自动化脚本）提供**直接操作迷你世界 888 种官方真实方块 ID + 667 自定义颜色方块**的 3D 建模与体素化能力，并直接产出 v3 工程文件（`saves/<工程名>.sandbox.json`），支持在运行中的工作台自动热重载预览，以及一键导出迷你世界 2.0 Lua 建图脚本。

---

## 1. 核心约定（AI 必读）

- **坐标系**：右手整数网格 `(x, y, z)`；`x / z` 无限延伸（含负数），`y ∈ [0, 255]`。
- **默认平坦地层**（无需手动铺地）：
  - `Y = 0`：`1`（地心基石）
  - `Y = 1..3`：`104`（岩石）
  - `Y = 4..5`：`101`（土块）
  - `Y = 6`：`100`（长草土块，默认地表）
  - `Y >= 7`：`0`（空气）—— **所有建筑请从 `Y = 7` 起建**（若挖护城河/地下室，向下写 `0` 或 `3` 静态水即可）。
- **材质规范（直接面向真实 ID，而非像素）**：
  1. **优先使用官方真实方块 ID**：完整 888 种方块定义在 `data/迷你世界方块ID表.csv`，可通过 CLI 或 HTTP API 实时检索。
  2. **无对应颜色时无缝混用 667 自定义色块**：
     - 字符串写法：`"667:#253B5E:皇家蓝瓦顶"` 或 `"667:#B91C1C:绯红王旗"`
     - 对象写法：`{ id: 667, color: "#E0B13B", name: "鎏金尖顶" }`
     - 自动匹配写法：`{ nearColor: "#B91C1C", maxDist: 40 }`（优先匹配最接近的官方方块，若无匹配则自动生成 667 自定义色块）
     - 导出 Lua 时，普通官方方块生成 `F,...,id;`（走 `Block:setBlockAll`），667 自定义色块生成 `C,...,slot;`（即使在「原生方块」模式下也精准走 `Block:replaceBlock(667, ..., "0xRRGGBB")`）。

---

## 2. 常用官方建筑方块速查

| 用途 | 推荐官方 ID 与名称 | 备注 |
| --- | --- | --- |
| 墙体/城砖 | `422` 粗制石砖 · `501` 精制石砖 · `502` 裂纹石砖 · `503` 青石砖 · `504` 花纹岩石砖 · `505` 碎石块 · `8` 雕纹砖块 | 搭配 `weather()` 混排更自然 |
| 砖瓦/土墙 | `421` 土砖 · `423` 粗制黄砖 · `424` 精制黄砖 · `425` 釉面砖 · `108` 素纹黄砖 | 暖色建筑/中式墙体 |
| 木构/地板 | `200` 樱桃木 · `201` 落叶松木 · `205` 核桃木 · `206` 木板 · `208` 象牙白木板 · `211` 深栗红木板 | 梁柱、阁楼、大门、吊桥 |
| 门窗/铁艺 | `526` 铸铁栅栏 · `411` 铁块 · `814` 铁门 · `551` 粗制石砖围栏 · `632` 透明玻璃块 · `556` 玻璃窗 | 闸门、栏杆、采光窗 |
| 照明/装饰 | `862` 象牙白玻璃灯 · `687` 香薰宫灯 · `861` 木纹灯 · `863` 朱砂橙玻璃灯 | 暖色发光点缀 |
| 水体/绿化 | `3` 静态水 · `100` 长草土块 · `218` 樱桃木树叶 · `219` 落叶松树叶 · `222` 楠木树叶 | 护城河、庭院树木 |
| 特殊色块 | `667:#RRGGBB:标签`（上色水泥块） | 皇家蓝屋顶、绯红旗帜、鎏金装饰等官方表缺色部位 |

检索全部 888 种官方方块：
```bash
node ai/cli.js catalog --q 石砖
node ai/cli.js catalog --cat 建材 --limit 40
node ai/cli.js catalog --near "#253B5E"
```

---

## 3. 四种接入方式

### 方式 A：Node.js 3D 建模 SDK（推荐，零依赖，`ai/builder.js`）

```js
const { VoxelBuilder } = require('./ai/builder');

const b = new VoxelBuilder({ description: '我的建筑' });
b.defineMaterials({
  wall: 422,                       // 粗制石砖（官方真实 ID）
  trim: 503,                       // 青石砖
  wood: 206,                       // 木板
  roof: '667:#253B5E:皇家蓝瓦顶',   // 667 自定义色块
  gold: '667:#E0B13B:鎏金饰顶'
});

// 3D 建模原语 → 自动体素化
b.box(-6, 7, -6, 6, 14, 6, 'wall', { wallsOnly: true });
b.arch(0, 7, 6, 4, 4, 3, 'z', 'trim', { pointed: true, carveInterior: true });
b.gableRoof(-6, 15, -6, 6, 6, 5, 'x', 'roof', { overhang: 1, gableMat: 'wall', ridgeMat: 'gold' });
b.weather(null, 'wall', [501, 502, 505], { ratio: 0.2, seed: 42 });

// 无视觉自检轮廓 + 直接写入 saves/我的建筑.sandbox.json
console.log(b.renderAscii({ mode: 'front' }));
console.log(b.saveProject('我的建筑'));
```

### 方式 B：Python 3D 建模 SDK（纯标准库，`ai/builder.py`）

```python
from ai.builder import VoxelBuilder

b = VoxelBuilder(description="Python 建模示例")
b.define_materials({
    "wall": 422,
    "roof": "667:#253B5E:皇家蓝瓦顶",
    "banner": "667:#B91C1C:绯红王旗",
})
b.cylinder(0, 7, 0, 5, 14, "wall", hollow=True, thickness=1.5)
b.cone(0, 21, 0, 6.2, 0.4, 9, "roof", hollow=True)
b.save_project("Python塔楼")
```

### 方式 C：CLI 命令行（支持声明式 JSON 与 `.obj` 3D 模型体素化）

```bash
# 执行声明式 JSON 建模计划
node ai/cli.js build plan.json --name 我的建筑 --ascii

# 将任意 Wavefront .obj 3D 模型体素化为真实方块工程
node ai/cli.js obj statue.obj --name 雕像 --size 32 --mat 501 --solid --ascii

# 查看已有工程的包围盒、材料清单与 ASCII 视图
node ai/cli.js inspect 中世纪小城堡 --ascii
```

### 方式 D：本地 HTTP API（工作台运行于 `http://127.0.0.1:7788` 时可用）

- `GET  /api/ai/info` — 查询能力清单、v3 工程规范与接口列表
- `GET  /api/blocks?q=石砖&cat=建材&near=#253B5E&limit=30` — 实时搜索 888 种官方方块或最近色匹配
- `POST /api/ai/build` — 提交 `{ name, description, materials, ops }` 声明式建模计划，服务端自动体素化并落盘为 v3 工程（浏览器工作台会自动热重载显示！）
- `POST /api/ai/voxelize-obj` — 提交 `{ name, obj, mat, groupMap, targetSize, solidFill }`，服务端直接体素化 `.obj`
- `GET  /api/projects/:name/summary` — 获取工程包围盒与各方块 ID 用量摘要

---

## 4. 可用 3D 建模原语一览（`ai/builder.js`）

| 类别 | 方法 | 说明 |
| --- | --- | --- |
| 基础体素 | `set` / `get` / `clear` / `box` / `carveBox` | 实心/空心/四壁盒体与布尔挖空 |
| 曲面几何 | `cylinder` / `carveCylinder` / `cone` / `sphere` / `dome` | 圆柱/椭圆塔、圆锥尖顶、球体/穹顶 |
| 建筑构件 | `gableRoof` / `hipRoof` / `arch` / `stairs` / `spiralStairs` / `crenellations` | 双坡顶、四坡顶、半圆/哥特尖拱、阶梯、螺旋梯、城垛 |
| 曲线多边形 | `line3d` / `bezier` / `polygonExtrude` | 3D 梁索、三次贝塞尔飞扶壁、八边形/星形棱堡 |
| 真 3D 网格 | `voxelizeMesh` / `voxelizeObj` / `voxelizeSDF` | 三角网格、`.obj` 分组映射体素化、隐式 SDF 函数建模 |
| 复用与细节 | `sub` / `stamp` / `mirror` / `weather` | 模块化组装（支持 90° 旋转/镜像）、对称复制、石材风化 |
| 读改与自检 | `VoxelBuilder.loadProject` / `stats` / `renderAscii` | 载入已有工程二次扩建、统计报告、俯视/正视/切片 ASCII 图 |

---

## 5. v3 工程文件格式（`saves/<工程名>.sandbox.json`）

```json
{
  "format": "sandbox-workbench",
  "version": 3,
  "catalog": "miniworld-csv",
  "name": "中世纪小城堡",
  "createdAt": "2026-12-10T06:00:00.000Z",
  "savedAt": "2026-12-10T06:00:00.000Z",
  "meta": {
    "modified": 4820,
    "chunkCount": 9,
    "bounds": { "x0": -16, "x1": 16, "y0": 5, "y1": 35, "z0": -16, "z1": 19 },
    "generator": "ai-voxel-builder",
    "description": "中世纪石砖小城堡"
  },
  "palette": [
    422,
    503,
    { "id": 667, "color": "#253B5E", "name": "皇家蓝瓦顶" }
  ],
  "blockOverrides": [],
  "chunks": {
    "0,0": [[0, 7, 0, 12, 8, 1, 1]]
  },
  "view": { "camera": { "target": [0, 16, 0], "yaw": 0.72, "pitch": 0.48, "dist": 52 } }
}
```

- `palette` 为 1-based 数组：官方方块直接写整数 ID，667 自定义色块写 `{ id: 667, color: "#RRGGBB", name? }`。
- `chunks["cx,cz"]` 为 16×16 区块内的 3D 长方体数组：`[lx, y, lz, sx, sy, sz, paletteIndex]`，零二进制编码，体积精简且人类/AI 直接可读。
- 旧版自动备份统一放在 `saves/.backup/`，不再污染 `saves/` 目录。
