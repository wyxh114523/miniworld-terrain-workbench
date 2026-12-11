#!/usr/bin/env node
/* ============================================================================
 * 沙盒地形工作台 · AI 3D 建模：天空之城（复刻参考图）
 *
 * 分区：
 *   1. 底层基座 + 中层台地（带拱廊崖壁）
 *   2. 中央环形广场 + 水晶圣塔 + 金色光环 + 四面符文法牌
 *   3. 迷宫花园（左后）
 *   4. 阶梯水池与瀑布（左前）
 *   5. 紫色法阵平台（右）
 *   6. 圣殿大门与符文圆台（右上）
 *   7. 拱廊塔楼群 + 高空连廊
 *   8. 前缘梯台：运河、金栏桥、悬晶亭、暖金大厅
 *
 * 运行：node ai/examples/build_sky_city.js
 * ========================================================================== */
'use strict';

const { VoxelBuilder } = require('../builder');

function buildSkyCity() {
  const b = new VoxelBuilder({
    generator: 'ai-sky-city',
    description: '天空之城：中央水晶圣塔与金色光环、环形广场、拱廊塔楼群、迷宫花园、阶梯水池瀑布、紫色法阵平台、圣殿大门'
  });

  /* ---------------- 材质：官方真实 ID 优先，缺色部位用 667 自定义色块 ---------------- */
  b.defineMaterials({
    white:   962,                        // 白色基石（主石材）
    ivory:   208,                        // 象牙白木板（浅色铺装）
    stone:   501,                        // 精制石砖
    rough:   422,                        // 粗制石砖
    crack:   502,                        // 裂纹石砖
    blue:    503,                        // 青石砖（勒脚/拱券/纹饰）
    carved:  504,                        // 花纹岩石砖
    cobble:  505,                        // 碎石块
    gold:    10007,                      // 纯金块（鎏金装饰）
    water:   41,                         // 静态星辉水（池水/瀑布）
    glass:   632,                        // 透明玻璃块
    fence:   551,                        // 粗制石砖围栏
    leaf:    222,                        // 楠木树叶
    leaf2:   218,                        // 樱桃木树叶
    lamp:    862,                        // 象牙白玻璃灯
    /* 官方表缺色：水晶、光柱、符文蓝、紫法阵、暖金厅灯 */
    crystal:      '667:#5FE3FF:天青水晶',
    crystalDeep:  '667:#2BA8E8:深蓝水晶',
    beam:         '667:#C8F6FF:圣光柱',
    rune:         '667:#2F6FE0:符文法牌',
    purple:       '667:#C56BFF:紫法阵',
    purpleLight:  '667:#E89BFF:紫光束',
    warm:         '667:#F2B85A:暖金厅灯'
  });

  /* ---------------- 复用构件 ---------------- */

  // 地面菱形符文砖（嵌在铺装层）
  function runeTile(x, y, z) {
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        const m = Math.abs(dx) + Math.abs(dz);
        if (m === 0) b.set(x + dx, y, z + dz, 'crystal');
        else if (m === 1) b.set(x + dx, y, z + dz, 'crystalDeep');
        else if (m === 2) b.set(x + dx, y, z + dz, 'blue');
        else if (m === 3 && (dx === 0 || dz === 0)) b.set(x + dx, y, z + dz, 'gold');
      }
    }
  }

  // 小水晶灯（塔顶/栏杆点缀）
  function crystalLamp(x, y, z, h = 5, mat = 'crystal') {
    b.set(x, y, z, 'gold');
    b.cone(x, y + 1, z, 1.4, 0.2, h, mat);
    b.set(x, y + 1 + h, z, 'beam');
  }

  // 双锥水晶
  function bigCrystal(x, y, z, r, h, mat) {
    const low = Math.max(2, Math.round(h * 0.28));
    b.cone(x, y, z, r * 0.4, r, low, mat);
    b.cone(x, y + low, z, r, 0.2, h - low, mat);
  }

  // 沿 X 展开的拱廊（墙面法线为 Z）
  function arcadeX(z, xs, y0, span, rise, depth, mat, opts = {}) {
    for (const x of xs) b.arch(x, y0, z, span, rise, depth, 'z', mat, opts);
  }
  // 沿 Z 展开的拱廊（墙面法线为 X）
  function arcadeZ(x, zs, y0, span, rise, depth, mat, opts = {}) {
    for (const z of zs) b.arch(x, y0, z, span, rise, depth, 'x', mat, opts);
  }

  // 拱廊塔楼（局部坐标：底面中心为原点，Y=0 为塔基）
  function makeTower(h, o = {}) {
    const w = o.w || 4;
    const t = b.sub();
    t.box(-w - 1, 0, -w - 1, w + 1, 1, w + 1, 'blue');                        // 勒脚
    t.box(-w, 2, -w, w, h - 7, w, 'white', { wallsOnly: true });              // 塔身
    for (const [sx, sz] of [[-w, -w], [w, -w], [-w, w], [w, w]]) {
      t.box(sx, 2, sz, sx, h - 7, sz, 'stone');                               // 转角石棱
    }
    const mid = Math.round(h / 2);
    t.box(-w - 1, mid, -w - 1, w + 1, mid, w + 1, 'gold', { wallsOnly: true }); // 鎏金腰带
    const span = Math.max(3, w * 2 - 4);
    const rise = Math.min(6, w + 2);
    t.arch(0, 2, w, span, rise, 3, 'z', 'stone', { thickness: 1, pointed: true });
    t.arch(0, 2, -w, span, rise, 3, 'z', 'stone', { thickness: 1, pointed: true });
    t.arch(w, 2, 0, span, rise, 3, 'x', 'stone', { thickness: 1, pointed: true });
    t.arch(-w, 2, 0, span, rise, 3, 'x', 'stone', { thickness: 1, pointed: true });
    /* 门洞内的蓝色符文门（贴合尖拱轮廓） */
    const halfSpan = span / 2;
    for (let du = -Math.floor(halfSpan); du <= Math.floor(halfSpan); du++) {
      const iy = rise * (1 - Math.pow(Math.abs(du) / halfSpan, 1.55));
      const top = 2 + Math.floor(iy);
      t.box(du, 2, w - 1, du, top, w - 1, 'rune');
      t.box(du, 2, -w + 1, du, top, -w + 1, 'rune');
      t.box(w - 1, 2, du, w - 1, top, du, 'rune');
      t.box(-w + 1, 2, du, -w + 1, top, du, 'rune');
    }
    const eye = 2 + Math.max(1, Math.round(rise * 0.4));
    t.set(0, eye, w - 1, 'crystal'); t.set(0, eye, -w + 1, 'crystal');
    t.set(w - 1, eye, 0, 'crystal'); t.set(-w + 1, eye, 0, 'crystal');
    /* 高塔中层拱窗 */
    if (h >= 34) {
      const ay = mid + 2;
      t.arch(0, ay, w, span, 4, 3, 'z', 'stone', { thickness: 1 });
      t.arch(0, ay, -w, span, 4, 3, 'z', 'stone', { thickness: 1 });
      t.arch(w, ay, 0, span, 4, 3, 'x', 'stone', { thickness: 1 });
      t.arch(-w, ay, 0, span, 4, 3, 'x', 'stone', { thickness: 1 });
    }
    if (h >= 22) {                                                            // 水晶竖窗
      for (const yy of [h - 13, h - 10]) {
        t.box(0, yy, w, 0, yy + 1, w, 'crystalDeep');
        t.box(0, yy, -w, 0, yy + 1, -w, 'crystalDeep');
        t.box(w, yy, 0, w, yy + 1, 0, 'crystalDeep');
        t.box(-w, yy, 0, -w, yy + 1, 0, 'crystalDeep');
      }
    }
    t.box(-w - 1, h - 6, -w - 1, w + 1, h - 6, w + 1, 'gold', { wallsOnly: true }); // 檐口
    t.box(-w, h - 5, -w, w, h - 1, w, 'white', { wallsOnly: true });          // 钟楼层
    const bSpan = Math.max(3, w * 2 - 3);
    t.arch(0, h - 5, w, bSpan, 3, 3, 'z', 'stone', { thickness: 1 });
    t.arch(0, h - 5, -w, bSpan, 3, 3, 'z', 'stone', { thickness: 1 });
    t.arch(w, h - 5, 0, bSpan, 3, 3, 'x', 'stone', { thickness: 1 });
    t.arch(-w, h - 5, 0, bSpan, 3, 3, 'x', 'stone', { thickness: 1 });
    t.box(-w - 1, h, -w - 1, w + 1, h, w + 1, 'white');                       // 顶层平台
    t.crenellations(-w - 1, h + 1, -w - 1, w + 1, w + 1, 'stone', { step: 2, height: 1 });
    for (const [sx, sz] of [[-w - 1, -w - 1], [w + 1, -w - 1], [-w - 1, w + 1], [w + 1, w + 1]]) {
      t.box(sx, h + 1, sz, sx, h + 3, sz, 'gold');                            // 角部鎏金尖
    }
    t.box(-1, h + 1, -1, 1, h + 1, 1, 'gold');
    t.cone(0, h + 2, 0, Math.min(2.2, w * 0.6), 0.2, 6, o.crystal || 'crystal');
    t.set(0, h + 8, 0, 'beam');
    return t;
  }

  const towers = [];
  function placeTower(x, z, y, h, o = {}) {
    b.stamp(makeTower(h, o), x, y, z, { skipAir: true });
    towers.push({ x, z, y, h, top: y + h });
  }

  // 高空连廊（沿 X），下方带拱券
  function viaductX(xa, xb, z, yDeck, baseY = null) {
    const a = Math.min(xa, xb), c = Math.max(xa, xb);
    b.box(a, yDeck, z - 2, c, yDeck, z + 2, 'white');
    b.box(a, yDeck + 1, z - 2, c, yDeck + 1, z - 2, 'gold');
    b.box(a, yDeck + 1, z + 2, c, yDeck + 1, z + 2, 'gold');
    for (let x = a + 4; x + 4 <= c; x += 8) {
      b.arch(x, yDeck - 6, z, 6, 4, 5, 'z', 'stone', { thickness: 1 });
      if (baseY != null) {
        b.box(x - 4, baseY, z - 2, x - 4, yDeck - 7, z + 2, 'stone');
        b.box(x + 4, baseY, z - 2, x + 4, yDeck - 7, z + 2, 'stone');
      }
    }
  }
  // 高空连廊（沿 Z）
  function viaductZ(za, zb, x, yDeck, baseY = null) {
    const a = Math.min(za, zb), c = Math.max(za, zb);
    b.box(x - 2, yDeck, a, x + 2, yDeck, c, 'white');
    b.box(x - 2, yDeck + 1, a, x - 2, yDeck + 1, c, 'gold');
    b.box(x + 2, yDeck + 1, a, x + 2, yDeck + 1, c, 'gold');
    for (let z = a + 4; z + 4 <= c; z += 8) {
      b.arch(x, yDeck - 6, z, 6, 4, 5, 'x', 'stone', { thickness: 1 });
      if (baseY != null) {
        b.box(x - 2, baseY, z - 4, x + 2, yDeck - 7, z - 4, 'stone');
        b.box(x - 2, baseY, z + 4, x + 2, yDeck - 7, z + 4, 'stone');
      }
    }
  }

  /* ================= 1. 底层基座与中层台地 ================= */
  b.box(-96, 7, -96, 96, 7, 96, 'rough');                       // 基座底层
  b.box(-96, 8, -96, 96, 8, 96, 'white');                       // 底层铺装
  for (let i = -96; i <= 96; i += 8) {                          // 铺装分格线
    b.box(i, 8, -96, i, 8, 96, 'stone');
    b.box(-96, 8, i, 96, 8, i, 'stone');
  }
  b.box(-96, 9, -96, 96, 9, 96, 'white', { wallsOnly: true });  // 外圈女儿墙
  b.crenellations(-96, 10, -96, 96, 96, 'stone', { step: 4, height: 1 });

  b.box(-96, 9, -96, 96, 15, 44, 'stone', { wallsOnly: true, thickness: 2 }); // 台地崖壁
  b.box(-96, 16, -96, 96, 16, 44, 'white');                     // 台地顶面
  for (let i = -96; i <= 96; i += 8) {
    b.box(i, 16, -96, i, 16, 44, 'stone');
    b.box(-96, 16, i, 96, 16, i, 'stone');
  }
  b.box(-96, 16, 44, 96, 16, 45, 'gold');                       // 台地前缘金边
  arcadeX(44, [-88, -72, -56, -40, -24, -8, 8, 24, 40, 56, 72, 88], 9, 8, 5, 3, 'blue', { thickness: 1 });
  // 崖壁水晶灯
  for (const x of [-80, -48, -16, 16, 48, 80]) crystalLamp(x, 17, 44, 4);

  // 台地 → 底层 的两座阶梯
  b.stairs(-42, 9, 52, 8, 5, '-z', 'white', { solidUnder: true, railingMat: 'gold' });
  b.stairs(38, 9, 52, 8, 5, '-z', 'white', { solidUnder: true, railingMat: 'gold' });

  /* ================= 2. 中央环形广场与水晶圣塔 ================= */
  const PX = 0, PZ = -12;
  b.cylinder(PX, 17, PZ, 34, 5, 'stone', { hollow: true, thickness: 2 });
  b.cylinder(PX, 22, PZ, 34, 1, 'white');
  b.cylinder(PX, 22, PZ, 34.6, 1, 'gold', { hollow: true, thickness: 1.2 });   // 外圈金边
  b.cylinder(PX, 22, PZ, 30, 1, 'blue', { hollow: true, thickness: 3 });       // 蓝色纹饰环
  b.cylinder(PX, 23, PZ, 26, 1, 'white', { hollow: true, thickness: 6 });      // 内层抬升环
  b.cylinder(PX, 23, PZ, 26.6, 1, 'gold', { hollow: true, thickness: 1 });
  b.cylinder(PX, 22, PZ, 20, 1, 'water');                                     // 环形水池
  b.cylinder(PX, 23, PZ, 11, 3, 'white');                                      // 中心高台
  b.cylinder(PX, 23, PZ, 11.6, 3, 'gold', { hollow: true, thickness: 1.2 });
  b.cylinder(PX, 26, PZ, 8, 1, 'blue');
  // 四向放射阶梯
  b.stairs(PX - 4, 16, PZ + 40, 6, 9, '-z', 'white', { solidUnder: true, railingMat: 'gold' });
  b.stairs(PX - 4, 16, PZ - 40, 6, 9, '+z', 'white', { solidUnder: true, railingMat: 'gold' });
  b.stairs(PX + 40, 16, PZ - 4, 6, 9, '-x', 'white', { solidUnder: true, railingMat: 'gold' });
  b.stairs(PX - 40, 16, PZ - 4, 6, 9, '+x', 'white', { solidUnder: true, railingMat: 'gold' });

  // 四面符文法牌（对角位）
  function banner(cx, y0, cz) {
    b.box(cx - 4, y0, cz - 1, cx + 4, y0, cz + 1, 'stone');
    b.box(cx - 4, y0 + 1, cz, cx + 4, y0 + 13, cz, 'gold');
    b.box(cx - 3, y0 + 2, cz, cx + 3, y0 + 12, cz, 'rune');
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        if (Math.abs(dx) + Math.abs(dy) <= 2) b.set(cx + dx, y0 + 7 + dy, cz, 'crystal');
      }
    }
    b.set(cx - 4, y0 + 14, cz, 'gold');
    b.set(cx + 4, y0 + 14, cz, 'gold');
  }
  banner(PX - 21, 23, PZ - 21);
  banner(PX + 21, 23, PZ - 21);
  banner(PX - 21, 23, PZ + 21);
  banner(PX + 21, 23, PZ + 21);

  // 水晶簇基座
  const shards = [
    [0, 0, 4, 11], [-5, 2, 3, 8], [5, -2, 3, 9], [2, 5, 2.6, 7], [-3, -5, 3, 8],
    [6, 4, 2, 6], [-6, -1, 2, 6], [0, -6, 2.6, 7], [4, -5, 2, 5], [-2, 6, 2, 6]
  ];
  for (const [dx, dz, r, h] of shards) b.cone(PX + dx, 26, PZ + dz, r, 0.3, h, 'crystal');
  // 圣塔塔身
  b.cylinder(PX, 26, PZ, 5, 21, 'white', { hollow: true, thickness: 1.5 });    // Y26..46
  b.cylinder(PX, 30, PZ, 5.6, 1, 'gold', { hollow: true, thickness: 1.2 });
  b.cylinder(PX, 38, PZ, 5.6, 1, 'gold', { hollow: true, thickness: 1.2 });
  b.cylinder(PX, 47, PZ, 6.4, 1, 'gold', { hollow: true, thickness: 1.6 });
  for (const [dx, dz] of [[0, 5], [0, -5], [5, 0], [-5, 0]]) {
    b.box(PX + dx, 28, PZ + dz, PX + dx, 45, PZ + dz, 'crystalDeep');
  }
  b.cone(PX, 48, PZ, 4.6, 1.2, 18, 'crystal', { hollow: true, thickness: 1.2 }); // Y48..65
  b.cone(PX, 66, PZ, 1.8, 0.4, 10, 'crystalDeep');                             // Y66..75
  // 圣光柱（向上渐细）
  b.cone(PX, 76, PZ, 1.9, 0.6, 44, 'beam');
  b.box(PX, 120, PZ, PX, 175, PZ, 'beam');
  // 悬浮金色光环
  b.cylinder(PX, 60, PZ, 14, 2, 'gold', { hollow: true, thickness: 2 });
  b.cylinder(PX, 59, PZ, 12, 1, 'gold', { hollow: true, thickness: 1 });
  b.cylinder(PX, 62, PZ, 14.6, 1, 'gold', { hollow: true, thickness: 1 });
  for (let k = 0; k < 8; k++) {
    const a = k * Math.PI / 4;
    const ox = Math.round(Math.cos(a) * 13.2), oz = Math.round(Math.sin(a) * 13.2);
    b.set(PX + ox, 63, PZ + oz, 'crystal');
    b.set(PX + ox, 58, PZ + oz, 'crystalDeep');
  }
  // 广场前缘金栏矮墙
  b.box(-14, 17, 40, 14, 18, 40, 'white');
  b.box(-14, 19, 40, 14, 19, 40, 'gold');
  for (const x of [-14, -5, 5, 14]) crystalLamp(x, 20, 40, 3);

  /* ================= 3. 迷宫花园（左后） ================= */
  b.box(-92, 17, -56, -56, 25, -16, 'stone', { wallsOnly: true, thickness: 2 });
  b.box(-92, 26, -56, -56, 26, -16, 'white');
  b.box(-89, 26, -54, -59, 26, -19, 'stone');                     // 迷宫地面（深一档，衬出墙线）
  b.box(-93, 26, -57, -55, 26, -15, 'gold', { wallsOnly: true });
  arcadeX(-16, [-86, -74, -62], 17, 6, 6, 3, 'blue', { thickness: 1 });
  arcadeX(-56, [-86, -74, -62], 17, 6, 6, 3, 'blue', { thickness: 1 });
  arcadeZ(-56, [-50, -38, -26], 17, 6, 6, 3, 'blue', { thickness: 1 });
  arcadeZ(-92, [-50, -38, -26], 17, 6, 6, 3, 'blue', { thickness: 1 });
  for (const [cx, cz] of [[-90, -54], [-58, -54], [-90, -18], [-58, -18]]) {
    b.box(cx - 2, 17, cz - 2, cx + 2, 30, cz + 2, 'white', { wallsOnly: true });
    b.box(cx - 3, 31, cz - 3, cx + 3, 31, cz + 3, 'white');
    b.crenellations(cx - 3, 32, cz - 3, cx + 3, cz + 3, 'stone', { step: 2, height: 1 });
    crystalLamp(cx, 32, cz, 5);
  }
  // 迷宫（深度优先生成）
  (function maze() {
    const nx = 6, nz = 7, cell = 5, X0 = -89, Z0 = -54;
    const hWall = Array.from({ length: nz + 1 }, () => Array(nx).fill(true));   // 横墙（沿 X）
    const vWall = Array.from({ length: nz }, () => Array(nx + 1).fill(true));   // 竖墙（沿 Z）
    const seen = Array.from({ length: nz }, () => Array(nx).fill(false));
    const stack = [[0, 0]];
    seen[0][0] = true;
    let seed = 20261210;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    while (stack.length) {
      const [i, j] = stack[stack.length - 1];
      const opts = [];
      if (i > 0 && !seen[j][i - 1]) opts.push(['W', i - 1, j]);
      if (i < nx - 1 && !seen[j][i + 1]) opts.push(['E', i + 1, j]);
      if (j > 0 && !seen[j - 1][i]) opts.push(['N', i, j - 1]);
      if (j < nz - 1 && !seen[j + 1][i]) opts.push(['S', i, j + 1]);
      if (!opts.length) { stack.pop(); continue; }
      const [dir, ni, nj] = opts[Math.floor(rnd() * opts.length)];
      if (dir === 'W') vWall[j][i] = false;
      else if (dir === 'E') vWall[j][i + 1] = false;
      else if (dir === 'N') hWall[j][i] = false;
      else hWall[j + 1][i] = false;
      seen[nj][ni] = true;
      stack.push([ni, nj]);
    }
    const wallMat = 'white';
    for (let j = 0; j <= nz; j++) {
      for (let i = 0; i < nx; i++) {
        if (!hWall[j][i]) continue;
        const x = X0 + i * cell, z = Z0 + j * cell;
        b.box(x, 27, z, x + cell - 1, 29, z, wallMat);
        if ((i + j) % 3 === 0) b.set(x + 2, 30, z, 'gold');
      }
    }
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i <= nx; i++) {
        if (!vWall[j][i]) continue;
        const x = X0 + i * cell, z = Z0 + j * cell;
        b.box(x, 27, z, x, 29, z + cell - 1, wallMat);
        if ((i + j) % 3 === 1) b.set(x, 30, z + 2, 'gold');
      }
    }
    // 迷宫中心水晶
    b.box(-76, 27, -37, -72, 27, -33, 'blue');
    bigCrystal(-74, 28, -35, 2.4, 8, 'crystal');
  })();

  /* ================= 4. 阶梯水池与瀑布（左前） ================= */
  // T1 高位水池
  b.box(-92, 17, -10, -64, 22, 10, 'stone', { wallsOnly: true, thickness: 2 });
  b.box(-92, 22, -10, -64, 22, 10, 'white');
  b.box(-91, 23, -9, -65, 23, 9, 'water');
  b.box(-92, 23, -10, -64, 24, 10, 'white', { wallsOnly: true });
  b.box(-93, 24, -11, -63, 24, 11, 'gold', { wallsOnly: true });
  // T2 中位水池
  b.box(-90, 17, 14, -46, 17, 36, 'white');
  b.box(-89, 18, 15, -47, 18, 35, 'water');
  b.box(-90, 18, 14, -46, 19, 36, 'white', { wallsOnly: true });
  b.box(-91, 19, 13, -45, 19, 37, 'gold', { wallsOnly: true });
  // T1 → T2 跌水
  b.box(-80, 23, 9, -74, 23, 13, 'water');
  b.box(-80, 18, 14, -74, 23, 14, 'water');
  b.box(-80, 18, 15, -74, 18, 15, 'beam');
  // T2 → 底层 瀑布（沿台地前缘，三道宽瀑）
  for (const cx of [-82, -68, -56]) {
    const x0 = cx - 4, x1 = cx + 4;
    b.box(x0, 18, 36, x1, 18, 36, 'water');
    b.box(x0, 17, 37, x1, 17, 44, 'water');
    b.box(x0, 8, 45, x1, 17, 46, 'water');
    b.box(x0, 8, 47, x1, 9, 48, 'beam');          // 落水白沫
    b.box(x0 - 1, 17, 44, x1 + 1, 17, 45, 'gold'); // 瀑口金边
  }
  // 池中喷泉岛
  b.box(-73, 18, 20, -63, 19, 30, 'white', { wallsOnly: true });
  b.cylinder(-68, 19, 25, 4, 1, 'gold', { hollow: true, thickness: 1.2 });
  b.cylinder(-68, 19, 25, 2.5, 1, 'crystal');
  b.box(-68, 20, 25, -68, 27, 25, 'beam');
  // 底层水潭
  b.box(-90, 9, 46, -50, 9, 58, 'white', { wallsOnly: true });
  b.box(-89, 8, 47, -51, 8, 57, 'water');
  b.box(-91, 9, 45, -49, 9, 59, 'gold', { wallsOnly: true });
  // 鎏金圆台喷泉（底层左前）
  b.cylinder(-76, 9, 72, 5, 12, 'stone', { hollow: true, thickness: 1.5 });
  b.cylinder(-76, 12, 72, 5.6, 1, 'gold', { hollow: true, thickness: 1.2 });
  b.cylinder(-76, 17, 72, 5.6, 1, 'gold', { hollow: true, thickness: 1.2 });
  b.cylinder(-76, 21, 72, 9, 1, 'gold', { hollow: true, thickness: 2 });
  b.cylinder(-76, 21, 72, 7, 1, 'white');
  b.cylinder(-76, 22, 72, 7.6, 1, 'gold', { hollow: true, thickness: 1 });
  b.cylinder(-76, 21, 72, 3, 1, 'crystal');
  b.box(-76, 22, 72, -76, 30, 72, 'beam');

  /* ================= 5. 紫色法阵平台（右） ================= */
  b.box(44, 17, 2, 88, 20, 42, 'stone', { wallsOnly: true, thickness: 2 });
  b.box(44, 21, 2, 88, 21, 42, 'white');
  b.box(43, 21, 1, 89, 21, 43, 'gold', { wallsOnly: true });
  b.box(48, 21, 6, 84, 21, 38, 'purple', { wallsOnly: true, thickness: 2 });  // 紫色方形符文框
  b.cylinder(66, 21, 22, 14, 1, 'purple', { hollow: true, thickness: 1.5 });
  b.cylinder(66, 21, 22, 10, 1, 'crystalDeep', { hollow: true, thickness: 1.2 });
  for (let k = 0; k < 12; k++) {
    const a = k * Math.PI / 6;
    b.set(66 + Math.round(Math.cos(a) * 12), 21, 22 + Math.round(Math.sin(a) * 12), 'crystal');
  }
  b.cylinder(66, 21, 22, 5, 1, 'crystalDeep');
  bigCrystal(66, 22, 22, 3.5, 14, 'crystal');
  const sigilCorners = [[48, 6], [84, 6], [48, 38], [84, 38]];
  for (const [x, z] of sigilCorners) {
    b.box(x - 1, 22, z - 1, x + 1, 22, z + 1, 'gold');
    b.cone(x, 23, z, 1.5, 0.2, 6, 'purpleLight');
  }

  /* ================= 6. 圣殿大门（右上） ================= */
  b.box(34, 17, -96, 96, 31, -50, 'stone', { wallsOnly: true, thickness: 2 });
  b.box(34, 32, -96, 96, 32, -50, 'white');
  b.box(33, 32, -96, 96, 32, -49, 'gold', { wallsOnly: true });
  arcadeX(-50, [40, 50, 80, 90], 17, 6, 8, 3, 'blue', { thickness: 1 });
  arcadeZ(34, [-90, -80, -70, -60], 17, 6, 8, 3, 'blue', { thickness: 1 });
  // 圣殿主楼
  b.box(46, 33, -94, 82, 68, -78, 'white', { wallsOnly: true, thickness: 2 });
  b.arch(64, 33, -78, 12, 18, 5, 'z', 'stone', { thickness: 1.6, pointed: true });
  b.box(58, 33, -80, 70, 51, -80, 'rune');
  b.box(63, 33, -80, 65, 50, -80, 'crystal');
  b.box(63, 32, -77, 65, 36, -76, 'crystal');                                  // 能量流
  // 星芒徽记
  (function starEmblem(cx, cy, z) {
    for (let dx = -9; dx <= 9; dx++) {
      for (let dy = -9; dy <= 9; dy++) {
        const d = Math.hypot(dx, dy), m = Math.abs(dx) + Math.abs(dy);
        let mat = null;
        if (m <= 4) mat = 'crystal';
        else if ((dx === 0 || dy === 0) && d <= 9) mat = 'crystal';
        else if (d <= 7.2) mat = 'rune';
        else if (d <= 8.6) mat = 'gold';
        if (mat) b.set(cx + dx, cy + dy, z, mat);
      }
    }
  })(64, 60, -76);
  b.gableRoof(46, 69, -94, 82, -78, 10, 'z', 'ivory', { overhang: 1, gableMat: 'white', ridgeMat: 'gold' });
  b.crenellations(45, 69, -95, 83, -77, 'stone', { step: 2, height: 1 });
  // 符文圆台
  b.cylinder(64, 32, -64, 12, 1, 'gold', { hollow: true, thickness: 1.2 });
  b.cylinder(64, 32, -64, 10, 1, 'crystalDeep', { hollow: true, thickness: 1.5 });
  b.cylinder(64, 32, -64, 6, 1, 'rune');
  b.cylinder(64, 32, -64, 3, 1, 'crystal');
  // 大阶梯
  b.stairs(59, 16, -34, 16, 11, '-z', 'white', { solidUnder: true, railingMat: 'gold' });
  // 圣殿侧塔
  placeTower(44, -86, 33, 44, { w: 4 });
  placeTower(84, -86, 33, 44, { w: 4 });
  placeTower(52, -79, 33, 34, { w: 2 });
  placeTower(76, -79, 33, 34, { w: 2 });

  /* ================= 7. 拱廊塔楼群与高空连廊 ================= */
  // 后排高塔
  placeTower(-88, -88, 17, 42);
  placeTower(-60, -88, 17, 38);
  placeTower(-32, -88, 17, 44);
  placeTower(-4, -88, 17, 40);
  placeTower(24, -88, 17, 36);
  viaductX(-83, -65, -88, 43);
  viaductX(-55, -37, -88, 43);
  viaductX(-27, -9, -88, 43);
  viaductX(1, 19, -88, 43);
  // 左后
  placeTower(-74, -72, 17, 32);
  viaductZ(-74, -68, -74, 41, 17);
  // 广场内环四角
  placeTower(-31, -43, 17, 30);
  placeTower(31, -43, 17, 30);
  placeTower(-31, 19, 17, 28);
  placeTower(31, 19, 17, 28);
  viaductZ(-83, -48, -31, 37);
  // 右侧
  placeTower(48, -38, 17, 34);
  placeTower(80, -38, 17, 34);
  viaductX(53, 75, -38, 41);
  placeTower(90, -24, 17, 30);
  placeTower(90, -4, 17, 28);
  viaductZ(-19, -9, 90, 37);
  // 前缘
  placeTower(-38, 34, 17, 26);
  placeTower(38, 36, 17, 26);
  // 加密：左中、左后、右后、右中、前缘两侧
  placeTower(-48, -2, 17, 26);
  placeTower(-46, -34, 17, 30);
  placeTower(-46, -70, 17, 34);
  placeTower(16, -70, 17, 34);
  placeTower(60, -20, 17, 30);
  placeTower(20, 38, 17, 24);
  placeTower(-18, 38, 17, 24);
  // 底层四角
  placeTower(-90, 88, 9, 30);
  placeTower(-34, 90, 9, 24);
  placeTower(14, 90, 9, 24);
  placeTower(90, 90, 9, 30);
  placeTower(56, 90, 9, 22);
  placeTower(-60, 90, 9, 22);

  /* ================= 8. 前缘梯台 ================= */
  // 运河与金栏桥
  b.box(-40, 8, 62, 40, 8, 66, 'water');
  b.box(-40, 8, 61, 40, 8, 61, 'blue');
  b.box(-40, 8, 67, 40, 8, 67, 'blue');
  for (const x of [-24, 0, 24]) {
    b.box(x - 3, 9, 59, x + 3, 9, 69, 'white');
    b.box(x - 3, 10, 59, x - 3, 10, 69, 'gold');
    b.box(x + 3, 10, 59, x + 3, 10, 69, 'gold');
  }
  // 金栏步道
  b.box(-36, 9, 53, 36, 9, 59, 'white');
  b.box(-36, 10, 53, 36, 10, 53, 'gold');
  b.box(-36, 10, 59, 36, 10, 59, 'gold');
  for (const x of [-30, -15, 0, 15, 30]) runeTile(x, 9, 56);
  for (const z of [48, 74, 84]) runeTile(0, 8, z);
  runeTile(-60, 8, 80);
  runeTile(60, 8, 50);
  runeTile(-20, 16, 30);
  runeTile(20, 16, 30);
  runeTile(-44, 16, -8);
  runeTile(40, 16, -8);

  // 悬晶亭（底层右前）
  b.box(42, 9, 70, 54, 9, 82, 'blue', { wallsOnly: true });
  b.box(43, 8, 71, 53, 8, 81, 'water');
  for (const [x, z] of [[42, 70], [54, 70], [42, 82], [54, 82]]) b.box(x, 9, z, x, 22, z, 'gold');
  b.box(42, 23, 70, 54, 23, 82, 'gold', { wallsOnly: true });
  b.box(43, 23, 71, 53, 23, 81, 'blue');
  b.box(47, 22, 76, 49, 22, 76, 'gold');
  bigCrystal(48, 12, 76, 2.6, 10, 'crystal');
  b.cone(48, 24, 76, 2.8, 0.2, 7, 'crystal');

  // 暖金大厅（底层最右）
  b.box(68, 9, 56, 92, 9, 84, 'warm');
  b.box(68, 10, 56, 92, 20, 84, 'white', { wallsOnly: true });
  b.arch(80, 10, 84, 10, 8, 3, 'z', 'stone', { thickness: 1.2 });
  b.arch(80, 10, 56, 10, 8, 3, 'z', 'stone', { thickness: 1.2 });
  b.arch(68, 10, 70, 10, 8, 3, 'x', 'stone', { thickness: 1.2 });
  b.arch(92, 10, 70, 10, 8, 3, 'x', 'stone', { thickness: 1.2 });
  b.box(67, 21, 55, 93, 21, 85, 'gold', { wallsOnly: true });
  b.box(68, 21, 56, 92, 21, 84, 'white');
  b.crenellations(68, 22, 56, 92, 84, 'stone', { step: 2, height: 1 });
  for (const [x, z] of [[74, 62], [86, 62], [74, 78], [86, 78], [80, 70]]) b.set(x, 20, z, 'lamp');

  /* ================= 9. 紫光束（法阵 → 周边塔楼） ================= */
  const laserTargets = [[48, -38], [80, -38], [90, -4], [38, 36]];
  sigilCorners.forEach(([x, z], i) => {
    const [tx, tz] = laserTargets[i];
    const t = towers.find(q => q.x === tx && q.z === tz);
    if (t) b.line3d([x, 29, z], [tx, t.top + 2, tz], 'purpleLight');
  });

  /* ================= 10. 绿化与风化 ================= */
  const hedges = [[-20, 30], [20, 30], [-44, 8], [40, -30], [-50, -8], [20, -60], [-10, -70], [60, -20], [-60, 42]];
  for (const [x, z] of hedges) {
    b.box(x, 17, z, x + 3, 18, z + 1, 'leaf');
    b.box(x + 1, 17, z + 2, x + 2, 17, z + 2, 'leaf2');
  }
  b.weather(null, 'white', ['ivory'], { ratio: 0.24, seed: 20261210 });
  b.weather(null, 'stone', ['rough', 'crack', 'carved'], { ratio: 0.12, seed: 777 });

  return b;
}

if (require.main === module) {
  const t0 = Date.now();
  const city = buildSkyCity();
  const saved = city.saveProject('天空之城', {
    // 光柱很高（Y=175），把镜头中心压到城体中部，打开即看到整座城
    camera: { target: [0, 32, 0], yaw: 0.72, pitch: 0.48, dist: 379 }
  });
  console.log('=== 天空之城建模完成 ===');
  console.log('文件   :', saved.file);
  console.log('大小   :', (saved.bytes / 1024).toFixed(1) + ' KB（v3 长方体压缩）');
  console.log('体素   :', saved.stats.modified + ' 格（实体 ' + saved.stats.solid + ' 格）');
  console.log('范围   :', JSON.stringify(saved.stats.bounds));
  console.log('官方ID :', saved.stats.officialTypes + ' 种 · 667自定义色块:', saved.stats.custom667Types + ' 种');
  console.log('耗时   :', ((Date.now() - t0) / 1000).toFixed(1) + ' s');
  console.log('\n材料明细:');
  for (const m of saved.stats.materials) {
    const tag = m.is667 ? `667:${m.color}` : `#${m.id}`;
    console.log(`  ${tag.padEnd(14)} ${String(m.name).padEnd(14)} ${String(m.count).padStart(7)} 格`);
  }
}

module.exports = { buildSkyCity };
