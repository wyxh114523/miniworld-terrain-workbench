/* ============================================================================
 * 沙盒地形工作台 · AI 3D 建模与体素化核心 SDK（Node.js 零依赖）
 *
 * 供任何 AI Agent / 脚本 / server.js / CLI 直接调用：
 *   1. 直接操作迷你世界 888 种官方真实方块 ID（读取 data/迷你世界方块ID表.csv）
 *   2. 无对应颜色时自动或手动使用 667 上色水泥块（"667:#RRGGBB" / color667()）
 *   3. 丰富 3D 建模原语 + OBJ/三角网格体素化 + SDF 隐式建模 + 模块化复用
 *   4. 直接读写 v3 精简工程格式（saves/<工程名>.sandbox.json），支持热重载预览
 * ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_CSV = path.join(ROOT, 'data', '迷你世界方块ID表.csv');
const DEFAULT_SAVES = path.join(ROOT, 'saves');

const APP_FORMAT = 'sandbox-workbench';
const FORMAT_VERSION = 3;
const COLOR_BLOCK_ID = 667;
const CHUNK = 16;
const Y_MIN = 0;
const Y_MAX = 255;

/* 默认平坦世界地层（官方真实 ID）：Y0=1, Y1-3=104, Y4-5=101, Y6=100, Y7+=0 */
function defaultRealIdAt(y) {
  if (y === 0) return 1;
  if (y >= 1 && y <= 3) return 104;
  if (y >= 4 && y <= 5) return 101;
  if (y === 6) return 100;
  return 0;
}

/* ------------------------------ 基础工具 ------------------------------ */

function normalizeHex(hex) {
  if (typeof hex !== 'string') return null;
  let s = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(s)) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
  if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
  return '#' + s.toUpperCase();
}

function hexToRgb(hex) {
  const h = normalizeHex(hex) || '#8E8E96';
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/* 感知加权 RGB 距离（Redmean 近似，比纯欧氏距离更贴合人眼色差） */
function colorDist(rgbA, rgbB) {
  const rMean = (rgbA[0] + rgbB[0]) * 0.5;
  const dr = rgbA[0] - rgbB[0];
  const dg = rgbA[1] - rgbB[1];
  const db = rgbA[2] - rgbB[2];
  return Math.sqrt(((512 + rMean) * dr * dr) / 256 + 4 * dg * dg + ((767 - rMean) * db * db) / 256);
}

function sanitizeName(name) {
  let s = String(name == null ? '' : name).trim();
  s = s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').replace(/^\.+|\.+$/g, '');
  if (s.length > 60) s = s.slice(0, 60).trim();
  return s || 'AI建筑';
}

function parseCsv(text) {
  const s = String(text || '').replace(/^\ufeff/, '');
  const rows = [];
  let row = [], field = '', i = 0, inQ = false;
  while (i < s.length) {
    const ch = s[i];
    if (inQ) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQ = false; i++; continue;
      }
      field += ch; i++; continue;
    }
    if (ch === '"') { inQ = true; i++; continue; }
    if (ch === ',') { row.push(field); field = ''; i++; continue; }
    if (ch === '\r') { i++; continue; }
    if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; continue; }
    field += ch; i++;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.length && !(r.length === 1 && r[0].trim() === ''));
}

/* 确定性伪随机（供风化/石砖纹理混排使用） */
function mulberry32(seed) {
  let a = (seed >>> 0) || 123456789;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------ 官方方块目录 ------------------------------ */

class Catalog {
  constructor(csvPath = DEFAULT_CSV) {
    this.csvPath = csvPath;
    this.blocks = [];
    this.byId = new Map();
    this.byName = new Map();
    this.categories = new Map();
    this._load();
  }

  _load() {
    const raw = fs.readFileSync(this.csvPath, 'utf8');
    const rows = parseCsv(raw);
    const head = rows[0].map(h => h.trim().toLowerCase());
    const cId = head.indexOf('id');
    const cName = head.indexOf('name');
    const cCat = head.indexOf('category');
    const cCol = head.indexOf('color');
    const cAlp = head.indexOf('alpha');
    const cDat = head.indexOf('data');
    const cNote = head.indexOf('note');

    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const id = Number(r[cId]);
      if (!Number.isInteger(id) || id <= 0 || this.byId.has(id)) continue;
      const color = normalizeHex(cCol >= 0 ? r[cCol] : '') || '#8E8E96';
      const entry = {
        id,
        name: String((cName >= 0 ? r[cName] : '') || ('方块#' + id)).trim(),
        category: String((cCat >= 0 ? r[cCat] : '') || '基础方块').trim(),
        color,
        rgb: hexToRgb(color),
        alpha: cAlp >= 0 && r[cAlp] !== '' ? Number(r[cAlp]) : 1,
        data: cDat >= 0 && r[cDat] !== '' ? Number(r[cDat]) : 0,
        note: cNote >= 0 ? String(r[cNote] || '').trim() : ''
      };
      this.blocks.push(entry);
      this.byId.set(id, entry);
      if (!this.byName.has(entry.name)) this.byName.set(entry.name, entry);
      this.categories.set(entry.category, (this.categories.get(entry.category) || 0) + 1);
    }
  }

  get(id) {
    return this.byId.get(Number(id)) || null;
  }

  id(nameOrId) {
    if (typeof nameOrId === 'number') {
      if (nameOrId === 0) return 0;
      if (this.byId.has(nameOrId)) return nameOrId;
      throw new Error('未知的官方方块 ID：' + nameOrId);
    }
    const s = String(nameOrId || '').trim();
    if (s === '0' || s.toLowerCase() === 'air' || s === '空气') return 0;
    if (/^\d+$/.test(s)) {
      const n = Number(s);
      if (this.byId.has(n)) return n;
      throw new Error('未知的官方方块 ID：' + n);
    }
    const exact = this.byName.get(s);
    if (exact) return exact.id;
    const hit = this.blocks.find(b => b.name.includes(s));
    if (hit) return hit.id;
    throw new Error('找不到名为「' + s + '」的官方方块');
  }

  search(query = '', opts = {}) {
    const q = String(query || '').trim().toLowerCase();
    const cat = opts.category ? String(opts.category).trim() : '';
    const limit = Math.max(1, Math.min(200, Number(opts.limit) || 30));
    const res = [];
    for (const b of this.blocks) {
      if (cat && cat !== 'all' && b.category !== cat) continue;
      if (q) {
        const hay = (b.name + ' ' + b.id + ' ' + b.category + ' ' + b.note).toLowerCase();
        if (!hay.includes(q)) continue;
      }
      res.push({ id: b.id, name: b.name, category: b.category, color: b.color, alpha: b.alpha, data: b.data });
      if (res.length >= limit) break;
    }
    return res;
  }

  /* 按目标十六进制色值匹配最接近的官方方块；色差超过 maxDist 时自动回退 667 上色方块 */
  nearestBlock(hex, opts = {}) {
    const targetHex = normalizeHex(hex);
    if (!targetHex) throw new Error('无效的颜色值：' + hex);
    const targetRgb = hexToRgb(targetHex);
    const maxDist = opts.maxDist != null ? Number(opts.maxDist) : 45;
    const cat = opts.category ? String(opts.category).trim() : '';
    const opaqueOnly = opts.opaqueOnly !== false;

    let best = null, bestD = Infinity;
    for (const b of this.blocks) {
      if (b.id === COLOR_BLOCK_ID) continue;
      if (opaqueOnly && b.alpha < 1) continue;
      if (cat && b.category !== cat) continue;
      const d = colorDist(targetRgb, b.rgb);
      if (d < bestD) { bestD = d; best = b; }
    }

    if (best && bestD <= maxDist) {
      return {
        id: best.id,
        name: best.name,
        category: best.category,
        color: best.color,
        dist: Math.round(bestD * 10) / 10,
        fallback667: false,
        spec: best.id
      };
    }

    const label = opts.name || ('667色块 ' + targetHex);
    return {
      id: COLOR_BLOCK_ID,
      name: label,
      category: '667色块',
      color: targetHex,
      dist: best ? Math.round(bestD * 10) / 10 : 999,
      fallback667: true,
      spec: { id: COLOR_BLOCK_ID, color: targetHex, name: label }
    };
  }
}

let _sharedCatalog = null;
function getCatalog(csvPath) {
  if (!csvPath && _sharedCatalog) return _sharedCatalog;
  const c = new Catalog(csvPath || DEFAULT_CSV);
  if (!csvPath) _sharedCatalog = c;
  return c;
}

/* ------------------------------ 3D 建模与体素化引擎 ------------------------------ */

const SPEC_667_RE = /^667\s*:\s*#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})(?:\s*:\s*(.*))?$/;

class VoxelBuilder {
  constructor(opts = {}) {
    this.catalog = opts.catalog || getCatalog(opts.csvPath);
    this.materials = Object.create(null);    // 自定义材质别名 → canonical key
    this._keyToSpec = new Map();             // canonical key → spec (number | {id:667,color,name?})
    this._keyToMeta = new Map();             // canonical key → { id, name, color, is667 }
    this._voxels = new Map();                // "x,y,z" → canonical key
    this.description = opts.description || '';
    this.generator = opts.generator || 'ai-voxel-builder';
    this._registerSpec(0);
  }

  _registerSpec(spec) {
    if (spec === 0) {
      if (!this._keyToSpec.has('0')) {
        this._keyToSpec.set('0', 0);
        this._keyToMeta.set('0', { id: 0, name: '空气', color: '#000000', is667: false });
      }
      return '0';
    }
    if (typeof spec === 'number') {
      const b = this.catalog.get(spec);
      if (!b) throw new Error('未知的官方方块 ID：' + spec);
      const k = String(b.id);
      if (!this._keyToSpec.has(k)) {
        this._keyToSpec.set(k, b.id);
        this._keyToMeta.set(k, { id: b.id, name: b.name, color: b.color, is667: false });
      }
      return k;
    }
    if (spec && typeof spec === 'object' && Number(spec.id) === COLOR_BLOCK_ID && spec.color) {
      const hex = normalizeHex(spec.color);
      if (!hex) throw new Error('无效的 667 颜色值：' + spec.color);
      const k = '667:' + hex;
      const nm = spec.name ? String(spec.name).trim().slice(0, 32) : ('667色块 ' + hex);
      if (!this._keyToSpec.has(k)) {
        const entry = nm !== ('667色块 ' + hex) ? { id: COLOR_BLOCK_ID, color: hex, name: nm } : { id: COLOR_BLOCK_ID, color: hex };
        this._keyToSpec.set(k, entry);
        this._keyToMeta.set(k, { id: COLOR_BLOCK_ID, name: nm, color: hex, is667: true });
      } else if (spec.name && this._keyToMeta.get(k).name === ('667色块 ' + hex)) {
        this._keyToSpec.set(k, { id: COLOR_BLOCK_ID, color: hex, name: nm });
        this._keyToMeta.get(k).name = nm;
      }
      return k;
    }
    throw new Error('无法解析的方块规格：' + JSON.stringify(spec));
  }

  /* 解析任意材质表达：别名 / 官方整数ID / 中文名 / "667:#RRGGBB[:名称]" / {id:667,color} / {nearColor} */
  resolve(mat) {
    if (mat === 0 || mat === '0' || mat === 'air' || mat === '空气') return this._registerSpec(0);
    if (typeof mat === 'string' && this.materials[mat]) return this.materials[mat];
    if (typeof mat === 'number') return this._registerSpec(mat);
    if (typeof mat === 'string') {
      const s = mat.trim();
      const m = SPEC_667_RE.exec(s);
      if (m) {
        const hex = normalizeHex('#' + m[1]);
        return this._registerSpec({ id: COLOR_BLOCK_ID, color: hex, name: m[2] ? m[2].trim() : '' });
      }
      if (/^#[0-9a-fA-F]{3,6}$/.test(s)) {
        const near = this.catalog.nearestBlock(s);
        return this._registerSpec(near.spec);
      }
      return this._registerSpec(this.catalog.id(s));
    }
    if (mat && typeof mat === 'object') {
      if (mat.nearColor) {
        const near = this.catalog.nearestBlock(mat.nearColor, mat);
        return this._registerSpec(near.spec);
      }
      if (Number(mat.id) === COLOR_BLOCK_ID && mat.color) {
        return this._registerSpec(mat);
      }
      if (mat.id != null) return this._registerSpec(Number(mat.id));
    }
    throw new Error('无效材质参数：' + JSON.stringify(mat));
  }

  color667(hex, name) {
    const h = normalizeHex(hex);
    if (!h) throw new Error('无效十六进制色值：' + hex);
    const spec = name ? { id: COLOR_BLOCK_ID, color: h, name } : { id: COLOR_BLOCK_ID, color: h };
    this._registerSpec(spec);
    return spec;
  }

  defineMaterials(map) {
    for (const [alias, spec] of Object.entries(map || {})) {
      this.materials[alias] = this.resolve(spec);
    }
    return this;
  }

  /* ------------------------------ 基础读写 ------------------------------ */

  set(x, y, z, mat, opts = null) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    if (iy < Y_MIN || iy > Y_MAX) return false;
    const key = this.resolve(mat);
    const ck = ix + ',' + iy + ',' + iz;
    if (opts) {
      if (opts.replaceAirOnly && this._voxels.has(ck) && this._voxels.get(ck) !== '0') return false;
      if (opts.onlyReplace != null) {
        const target = this.resolve(opts.onlyReplace);
        if (this._voxels.get(ck) !== target) return false;
      }
    }
    this._voxels.set(ck, key);
    return true;
  }

  get(x, y, z) {
    const ck = Math.round(x) + ',' + Math.round(y) + ',' + Math.round(z);
    const k = this._voxels.get(ck);
    return k ? this._keyToSpec.get(k) : null;
  }

  clear(x, y, z) {
    return this.set(x, y, z, 0);
  }

  /* ------------------------------ 3D 几何与建筑原语 ------------------------------ */

  box(x0, y0, z0, x1, y1, z1, mat, opts = {}) {
    const ax = Math.min(Math.round(x0), Math.round(x1)), bx = Math.max(Math.round(x0), Math.round(x1));
    const ay = Math.max(Y_MIN, Math.min(Math.round(y0), Math.round(y1)));
    const by = Math.min(Y_MAX, Math.max(Math.round(y0), Math.round(y1)));
    const az = Math.min(Math.round(z0), Math.round(z1)), bz = Math.max(Math.round(z0), Math.round(z1));
    const key = this.resolve(mat);
    const hollow = !!opts.hollow;
    const wallsOnly = !!opts.wallsOnly;
    const t = Math.max(1, Math.round(opts.thickness || 1));

    for (let y = ay; y <= by; y++) {
      for (let z = az; z <= bz; z++) {
        for (let x = ax; x <= bx; x++) {
          if (wallsOnly) {
            const onWall = (x - ax < t || bx - x < t || z - az < t || bz - z < t);
            if (!onWall) continue;
          } else if (hollow) {
            const onShell = (x - ax < t || bx - x < t || z - az < t || bz - z < t || y - ay < t || by - y < t);
            if (!onShell) continue;
          }
          this._setKey(x, y, z, key, opts);
        }
      }
    }
    return this;
  }

  carveBox(x0, y0, z0, x1, y1, z1) {
    return this.box(x0, y0, z0, x1, y1, z1, 0);
  }

  _setKey(x, y, z, key, opts) {
    if (y < Y_MIN || y > Y_MAX) return;
    const ck = x + ',' + y + ',' + z;
    if (opts && opts.replaceAirOnly && this._voxels.has(ck) && this._voxels.get(ck) !== '0') return;
    if (opts && opts.onlyReplaceKey && this._voxels.get(ck) !== opts.onlyReplaceKey) return;
    this._voxels.set(ck, key);
  }

  cylinder(cx, y0, cz, r, h, mat, opts = {}) {
    const key = this.resolve(mat);
    const rx = Math.max(0.5, Number(r));
    const rz = Math.max(0.5, Number(opts.rz != null ? opts.rz : rx));
    const hollow = !!opts.hollow;
    const t = Math.max(1, Number(opts.thickness || 1));
    const irx = Math.max(0, rx - t), irz = Math.max(0, rz - t);
    const yStart = Math.max(Y_MIN, Math.round(y0));
    const yEnd = Math.min(Y_MAX, yStart + Math.max(1, Math.round(h)) - 1);
    const x0 = Math.floor(cx - rx), x1 = Math.ceil(cx + rx);
    const z0 = Math.floor(cz - rz), z1 = Math.ceil(cz + rz);

    for (let y = yStart; y <= yEnd; y++) {
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const nx = (x - cx) / rx, nz = (z - cz) / rz;
          const d = nx * nx + nz * nz;
          if (d > 1.0001) continue;
          if (hollow && irx > 0 && irz > 0) {
            const inx = (x - cx) / irx, inz = (z - cz) / irz;
            if (inx * inx + inz * inz < 1) continue;
          }
          this._setKey(x, y, z, key, opts);
        }
      }
    }
    return this;
  }

  carveCylinder(cx, y0, cz, r, h, opts = {}) {
    return this.cylinder(cx, y0, cz, r, h, 0, opts);
  }

  /* 圆锥 / 尖塔屋顶 / 棱台 */
  cone(cx, y0, cz, rBottom, rTop, h, mat, opts = {}) {
    const key = this.resolve(mat);
    const height = Math.max(1, Math.round(h));
    const hollow = !!opts.hollow;
    const t = Math.max(1, Number(opts.thickness || 1));
    const yStart = Math.round(y0);

    for (let dy = 0; dy < height; dy++) {
      const y = yStart + dy;
      if (y < Y_MIN || y > Y_MAX) continue;
      const frac = height === 1 ? 0 : dy / (height - 1);
      const rx = rBottom + (rTop - rBottom) * frac;
      const rz = (opts.rzBottom != null ? opts.rzBottom : rBottom) +
                 ((opts.rzTop != null ? opts.rzTop : rTop) - (opts.rzBottom != null ? opts.rzBottom : rBottom)) * frac;
      if (rx < 0.45 && rz < 0.45) {
        this._setKey(Math.round(cx), y, Math.round(cz), key, opts);
        continue;
      }
      const erx = Math.max(0.5, rx), erz = Math.max(0.5, rz);
      const irx = Math.max(0, erx - t), irz = Math.max(0, erz - t);
      const x0 = Math.floor(cx - erx), x1 = Math.ceil(cx + erx);
      const z0 = Math.floor(cz - erz), z1 = Math.ceil(cz + erz);
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const nx = (x - cx) / erx, nz = (z - cz) / erz;
          if (nx * nx + nz * nz > 1.02) continue;
          if (hollow && irx > 0.4 && irz > 0.4 && dy < height - 1) {
            const inx = (x - cx) / irx, inz = (z - cz) / irz;
            if (inx * inx + inz * inz < 1) continue;
          }
          this._setKey(x, y, z, key, opts);
        }
      }
    }
    return this;
  }

  sphere(cx, cy, cz, rx, ry, rz, mat, opts = {}) {
    const key = this.resolve(mat);
    const rX = Math.max(0.5, Number(rx));
    const rY = Math.max(0.5, Number(ry != null ? ry : rX));
    const rZ = Math.max(0.5, Number(rz != null ? rz : rX));
    const hollow = !!opts.hollow;
    const t = Math.max(1, Number(opts.thickness || 1));
    const hemi = opts.hemi || null; // 'top' | 'bottom'
    const x0 = Math.floor(cx - rX), x1 = Math.ceil(cx + rX);
    const y0 = Math.max(Y_MIN, Math.floor(cy - rY)), y1 = Math.min(Y_MAX, Math.ceil(cy + rY));
    const z0 = Math.floor(cz - rZ), z1 = Math.ceil(cz + rZ);

    for (let y = y0; y <= y1; y++) {
      if (hemi === 'top' && y < cy) continue;
      if (hemi === 'bottom' && y > cy) continue;
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          const nx = (x - cx) / rX, ny = (y - cy) / rY, nz = (z - cz) / rZ;
          if (nx * nx + ny * ny + nz * nz > 1.0001) continue;
          if (hollow && rX > t && rY > t && rZ > t) {
            const ix = (x - cx) / (rX - t), iy = (y - cy) / (rY - t), iz = (z - cz) / (rZ - t);
            if (ix * ix + iy * iy + iz * iz < 1) continue;
          }
          this._setKey(x, y, z, key, opts);
        }
      }
    }
    return this;
  }

  dome(cx, y0, cz, r, h, mat, opts = {}) {
    return this.sphere(cx, y0, cz, r, h != null ? h : r, r, mat, Object.assign({}, opts, { hemi: 'top' }));
  }

  /* 双坡人字屋顶（带山墙填充、出檐与屋脊饰条） */
  gableRoof(x0, y0, z0, x1, z1, peakH, axis, mat, opts = {}) {
    const ax = Math.min(Math.round(x0), Math.round(x1)), bx = Math.max(Math.round(x0), Math.round(x1));
    const az = Math.min(Math.round(z0), Math.round(z1)), bz = Math.max(Math.round(z0), Math.round(z1));
    const ov = Math.max(0, Math.round(opts.overhang || 0));
    const roofKey = this.resolve(mat);
    const gableKey = opts.gableMat != null ? this.resolve(opts.gableMat) : null;
    const ridgeKey = opts.ridgeMat != null ? this.resolve(opts.ridgeMat) : roofKey;
    const hollow = opts.hollow !== false;
    const hMax = Math.max(1, Math.round(peakH));

    const rx0 = ax - ov, rx1 = bx + ov, rz0 = az - ov, rz1 = bz + ov;
    const alongX = (axis === 'x' || axis === 'X'); // 屋脊沿 X，则坡面沿 Z 展开

    if (alongX) {
      const halfSpan = Math.max(0.5, (rz1 - rz0) / 2);
      const midZ = (rz0 + rz1) / 2;
      for (let z = rz0; z <= rz1; z++) {
        const dist = Math.abs(z - midZ);
        const topDy = Math.round((1 - dist / halfSpan) * hMax);
        const isRidge = dist <= 0.6;
        for (let x = rx0; x <= rx1; x++) {
          const isGableFace = (x === ax || x === bx);
          for (let dy = 0; dy <= topDy; dy++) {
            const y = Math.round(y0) + dy;
            if (dy === topDy) {
              this._setKey(x, y, z, isRidge ? ridgeKey : roofKey, opts);
            } else if (gableKey && isGableFace && z >= az && z <= bz) {
              this._setKey(x, y, z, gableKey, opts);
            } else if (!hollow) {
              this._setKey(x, y, z, roofKey, opts);
            }
          }
        }
      }
    } else {
      const halfSpan = Math.max(0.5, (rx1 - rx0) / 2);
      const midX = (rx0 + rx1) / 2;
      for (let x = rx0; x <= rx1; x++) {
        const dist = Math.abs(x - midX);
        const topDy = Math.round((1 - dist / halfSpan) * hMax);
        const isRidge = dist <= 0.6;
        for (let z = rz0; z <= rz1; z++) {
          const isGableFace = (z === az || z === bz);
          for (let dy = 0; dy <= topDy; dy++) {
            const y = Math.round(y0) + dy;
            if (dy === topDy) {
              this._setKey(x, y, z, isRidge ? ridgeKey : roofKey, opts);
            } else if (gableKey && isGableFace && x >= ax && x <= bx) {
              this._setKey(x, y, z, gableKey, opts);
            } else if (!hollow) {
              this._setKey(x, y, z, roofKey, opts);
            }
          }
        }
      }
    }
    return this;
  }

  /* 四坡攒尖/庑殿屋顶 */
  hipRoof(x0, y0, z0, x1, z1, peakH, mat, opts = {}) {
    const ov = Math.max(0, Math.round(opts.overhang || 0));
    const ax = Math.min(Math.round(x0), Math.round(x1)) - ov;
    const bx = Math.max(Math.round(x0), Math.round(x1)) + ov;
    const az = Math.min(Math.round(z0), Math.round(z1)) - ov;
    const bz = Math.max(Math.round(z0), Math.round(z1)) + ov;
    const key = this.resolve(mat);
    const hollow = opts.hollow !== false;
    const hMax = Math.max(1, Math.round(peakH));
    const halfMin = Math.max(0.5, Math.min(bx - ax, bz - az) / 2);

    for (let z = az; z <= bz; z++) {
      for (let x = ax; x <= bx; x++) {
        const edgeDist = Math.min(x - ax, bx - x, z - az, bz - z);
        const topDy = Math.min(hMax, Math.round((edgeDist / halfMin) * hMax));
        for (let dy = hollow ? topDy : 0; dy <= topDy; dy++) {
          this._setKey(x, Math.round(y0) + dy, z, key, opts);
        }
      }
    }
    return this;
  }

  /* 拱门 / 桥拱（支持半圆拱与哥特尖拱，并可自动挖通内部门洞） */
  arch(cx, y0, cz, span, rise, depth, axis, mat, opts = {}) {
    const key = this.resolve(mat);
    const halfSpan = Math.max(1, span / 2);
    const rY = Math.max(1, rise);
    const thick = Math.max(1, Number(opts.thickness || 1.2));
    const carve = opts.carveInterior !== false;
    const pointed = !!opts.pointed;
    const d0 = -Math.floor((depth - 1) / 2), d1 = d0 + Math.max(1, Math.round(depth)) - 1;
    const alongZ = (axis === 'z' || axis === 'Z'); // 通道沿 Z 方向穿过，拱跨度在 X 上

    const u0 = -Math.ceil(halfSpan + thick), u1 = Math.ceil(halfSpan + thick);
    const vMax = Math.ceil(rY + thick);

    for (let du = u0; du <= u1; du++) {
      const au = Math.abs(du);
      let innerY;
      if (au > halfSpan) {
        innerY = -1;
      } else if (pointed) {
        innerY = rY * (1 - Math.pow(au / halfSpan, 1.55));
      } else {
        innerY = rY * Math.sqrt(Math.max(0, 1 - (au / halfSpan) * (au / halfSpan)));
      }
      const outerSpan = halfSpan + thick;
      const outerRise = rY + thick;
      let outerY = -1;
      if (au <= outerSpan) {
        outerY = pointed
          ? outerRise * (1 - Math.pow(au / outerSpan, 1.55))
          : outerRise * Math.sqrt(Math.max(0, 1 - (au / outerSpan) * (au / outerSpan)));
      }

      for (let dv = 0; dv <= vMax; dv++) {
        for (let dd = d0; dd <= d1; dd++) {
          const wx = alongZ ? Math.round(cx + du) : Math.round(cx + dd);
          const wz = alongZ ? Math.round(cz + dd) : Math.round(cz + du);
          const wy = Math.round(y0 + dv);
          if (dv <= innerY) {
            if (carve) this._setKey(wx, wy, wz, '0', null);
          } else if (dv <= outerY) {
            this._setKey(wx, wy, wz, key, opts);
          }
        }
      }
    }
    return this;
  }

  /* 阶梯 */
  stairs(x0, y0, z0, steps, width, dir, mat, opts = {}) {
    const key = this.resolve(mat);
    const railKey = opts.railingMat != null ? this.resolve(opts.railingMat) : null;
    const solid = opts.solidUnder !== false;
    const n = Math.max(1, Math.round(steps));
    const w = Math.max(1, Math.round(width));
    const dx = dir === '+x' ? 1 : (dir === '-x' ? -1 : 0);
    const dz = dir === '+z' ? 1 : (dir === '-z' ? -1 : 0);
    const px = dz !== 0 ? 1 : 0;
    const pz = dx !== 0 ? 1 : 0;

    for (let s = 0; s < n; s++) {
      for (let t = 0; t < w; t++) {
        const wx = Math.round(x0) + dx * s + px * t;
        const wz = Math.round(z0) + dz * s + pz * t;
        const topY = Math.round(y0) + s;
        for (let y = solid ? Math.round(y0) : topY; y <= topY; y++) {
          this._setKey(wx, y, wz, key, opts);
        }
        if (railKey && (t === 0 || t === w - 1)) {
          this._setKey(wx, topY + 1, wz, railKey, opts);
        }
      }
    }
    return this;
  }

  /* 螺旋楼梯（适合塔楼内部） */
  spiralStairs(cx, y0, cz, r, h, mat, opts = {}) {
    const key = this.resolve(mat);
    const pillarKey = opts.pillarMat != null ? this.resolve(opts.pillarMat) : key;
    const dir = opts.clockwise === false ? -1 : 1;
    const radius = Math.max(2, Math.round(r));
    const height = Math.max(1, Math.round(h));

    for (let dy = 0; dy < height; dy++) {
      const y = Math.round(y0) + dy;
      this._setKey(Math.round(cx), y, Math.round(cz), pillarKey, opts);
      const a0 = dir * dy * (Math.PI / 4);
      const a1 = a0 + dir * (Math.PI / 5);
      for (let step = 0; step <= 4; step++) {
        const a = a0 + (a1 - a0) * (step / 4);
        for (let rr = 1; rr <= radius; rr += 0.5) {
          this._setKey(Math.round(cx + Math.cos(a) * rr), y, Math.round(cz + Math.sin(a) * rr), key, opts);
        }
      }
    }
    return this;
  }

  /* 城垛 / 女儿墙垛口（沿矩形外圈自动布置凹凸垛口） */
  crenellations(x0, y, z0, x1, z1, mat, opts = {}) {
    const ax = Math.min(Math.round(x0), Math.round(x1)), bx = Math.max(Math.round(x0), Math.round(x1));
    const az = Math.min(Math.round(z0), Math.round(z1)), bz = Math.max(Math.round(z0), Math.round(z1));
    const key = this.resolve(mat);
    const step = Math.max(2, Math.round(opts.step || 2));
    const h = Math.max(1, Math.round(opts.height || 1));
    const wy = Math.round(y);

    const put = (x, z, idx) => {
      const isCorner = (x === ax || x === bx) && (z === az || z === bz);
      if (isCorner || (idx % step === 0)) {
        for (let dy = 0; dy < h; dy++) this._setKey(x, wy + dy, z, key, opts);
      }
    };
    for (let x = ax; x <= bx; x++) {
      put(x, az, x - ax);
      if (bz !== az) put(x, bz, x - ax);
    }
    for (let z = az + 1; z < bz; z++) {
      put(ax, z, z - az);
      if (bx !== ax) put(bx, z, z - az);
    }
    return this;
  }

  /* 3D 线段 / 粗梁 */
  line3d(p0, p1, mat, opts = {}) {
    const key = this.resolve(mat);
    const r = Math.max(0, Number(opts.radius || 0));
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], dz = p1[2] - p0[2];
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy, dz) * 2));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cx = p0[0] + dx * t, cy = p0[1] + dy * t, cz = p0[2] + dz * t;
      if (r <= 0.4) {
        this._setKey(Math.round(cx), Math.round(cy), Math.round(cz), key, opts);
      } else {
        const ri = Math.ceil(r);
        for (let oz = -ri; oz <= ri; oz++) {
          for (let oy = -ri; oy <= ri; oy++) {
            for (let ox = -ri; ox <= ri; ox++) {
              if (ox * ox + oy * oy + oz * oz <= r * r + 0.2) {
                this._setKey(Math.round(cx + ox), Math.round(cy + oy), Math.round(cz + oz), key, opts);
              }
            }
          }
        }
      }
    }
    return this;
  }

  /* 三次贝塞尔曲线（飞扶壁、吊桥索、有机拱梁） */
  bezier(p0, p1, p2, p3, mat, opts = {}) {
    const steps = Math.max(8, Math.round(opts.steps || 32));
    let prev = p0;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, u = 1 - t;
      const pt = [
        u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
        u * u * u * p0[2] + 3 * u * u * t * p1[2] + 3 * u * t * t * p2[2] + t * t * t * p3[2]
      ];
      this.line3d(prev, pt, mat, opts);
      prev = pt;
    }
    return this;
  }

  /* 任意 2D 多边形拉伸（六边形/八边形塔楼、星形棱堡、斜墙） */
  polygonExtrude(points2d, y0, y1, mat, opts = {}) {
    if (!Array.isArray(points2d) || points2d.length < 3) return this;
    const key = this.resolve(mat);
    const ay = Math.max(Y_MIN, Math.min(Math.round(y0), Math.round(y1)));
    const by = Math.min(Y_MAX, Math.max(Math.round(y0), Math.round(y1)));
    const hollow = !!opts.hollow;
    const thick = Math.max(1, Number(opts.thickness || 1));

    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of points2d) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minZ) minZ = p[1];
      if (p[1] > maxZ) maxZ = p[1];
    }

    function pointInPoly(px, pz) {
      let inside = false;
      for (let i = 0, j = points2d.length - 1; i < points2d.length; j = i++) {
        const xi = points2d[i][0], zi = points2d[i][1];
        const xj = points2d[j][0], zj = points2d[j][1];
        if (((zi > pz) !== (zj > pz)) && (px < (xj - xi) * (pz - zi) / (zj - zi) + xi)) inside = !inside;
      }
      return inside;
    }

    function distToEdges(px, pz) {
      let best = Infinity;
      for (let i = 0, j = points2d.length - 1; i < points2d.length; j = i++) {
        const x1 = points2d[j][0], z1 = points2d[j][1];
        const x2 = points2d[i][0], z2 = points2d[i][1];
        const dx = x2 - x1, dz = z2 - z1;
        const len2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((px - x1) * dx + (pz - z1) * dz) / len2));
        const d = Math.hypot(px - (x1 + t * dx), pz - (z1 + t * dz));
        if (d < best) best = d;
      }
      return best;
    }

    for (let z = Math.floor(minZ); z <= Math.ceil(maxZ); z++) {
      for (let x = Math.floor(minX); x <= Math.ceil(maxX); x++) {
        const inside = pointInPoly(x, z);
        const edgeD = distToEdges(x, z);
        if (!inside && edgeD > 0.55) continue;
        if (hollow && edgeD > thick) continue;
        for (let y = ay; y <= by; y++) this._setKey(x, y, z, key, opts);
      }
    }
    return this;
  }

  /* ------------------------------ 真 3D 网格 / OBJ / SDF 体素化 ------------------------------ */

  /* 三角网格体素化（自适应致密面采样 + 可选内部实心填充） */
  voxelizeMesh(vertices, triangles, mat, opts = {}) {
    const key = this.resolve(mat);
    const scale = Number(opts.scale != null ? opts.scale : 1);
    const off = opts.offset || [0, 7, 0];
    const rad = ((Number(opts.rotateY || 0)) * Math.PI) / 180;
    const cosR = Math.cos(rad), sinR = Math.sin(rad);

    const xform = (v) => {
      const sx = v[0] * scale, sy = v[1] * scale, sz = v[2] * scale;
      return [
        sx * cosR - sz * sinR + off[0],
        sy + off[1],
        sx * sinR + sz * cosR + off[2]
      ];
    };

    const pts = vertices.map(xform);
    const surfaceSet = new Set();

    for (const tri of triangles) {
      const a = pts[tri[0]], b = pts[tri[1]], c = pts[tri[2]];
      if (!a || !b || !c) continue;
      const ab = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const ac = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
      const bc = Math.hypot(c[0] - b[0], c[1] - b[1], c[2] - b[2]);
      const steps = Math.max(1, Math.ceil(Math.max(ab, ac, bc) * 2.2));
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const maxJ = steps - i;
        for (let j = 0; j <= maxJ; j++) {
          const v = j / steps;
          const w = 1 - u - v;
          const vx = Math.round(a[0] * w + b[0] * u + c[0] * v);
          const vy = Math.round(a[1] * w + b[1] * u + c[1] * v);
          const vz = Math.round(a[2] * w + b[2] * u + c[2] * v);
          if (vy < Y_MIN || vy > Y_MAX) continue;
          const ck = vx + ',' + vy + ',' + vz;
          surfaceSet.add(ck);
          this._setKey(vx, vy, vz, key, opts);
        }
      }
    }

    /* 可选实心填充：按 Y 切片用扫描线填充封闭体素壳体内部 */
    if (opts.solidFill && surfaceSet.size > 0) {
      const byYZ = new Map();
      for (const ck of surfaceSet) {
        const [x, y, z] = ck.split(',').map(Number);
        const rowKey = y + ',' + z;
        let arr = byYZ.get(rowKey);
        if (!arr) { arr = []; byYZ.set(rowKey, arr); }
        arr.push(x);
      }
      for (const [rowKey, xs] of byYZ.entries()) {
        if (xs.length < 2) continue;
        xs.sort((p, q) => p - q);
        const [y, z] = rowKey.split(',').map(Number);
        const minX = xs[0], maxX = xs[xs.length - 1];
        for (let x = minX + 1; x < maxX; x++) {
          this._setKey(x, y, z, key, opts);
        }
      }
    }
    return this;
  }

  /* 解析标准 Wavefront .obj 并按分组/材质名映射到真实方块 ID 或 667 颜色方块 */
  voxelizeObj(objText, matOrGroupMap = 422, opts = {}) {
    const verts = [];
    const groups = new Map(); // groupName → [[i0,i1,i2], ...]
    let curGroup = 'default';

    const lines = String(objText || '').split(/\r?\n/);
    for (const raw of lines) {
      const ln = raw.trim();
      if (!ln || ln[0] === '#') continue;
      const parts = ln.split(/\s+/);
      const tag = parts[0];
      if (tag === 'v' && parts.length >= 4) {
        verts.push([Number(parts[1]), Number(parts[2]), Number(parts[3])]);
      } else if ((tag === 'g' || tag === 'o' || tag === 'usemtl') && parts[1]) {
        curGroup = parts.slice(1).join(' ');
      } else if (tag === 'f' && parts.length >= 4) {
        const idxs = [];
        for (let i = 1; i < parts.length; i++) {
          const vi = parseInt(parts[i].split('/')[0], 10);
          if (!Number.isInteger(vi)) continue;
          idxs.push(vi > 0 ? vi - 1 : verts.length + vi);
        }
        if (idxs.length >= 3) {
          let list = groups.get(curGroup);
          if (!list) { list = []; groups.set(curGroup, list); }
          for (let i = 1; i + 1 < idxs.length; i++) {
            list.push([idxs[0], idxs[i], idxs[i + 1]]);
          }
        }
      }
    }

    if (!verts.length) return this;

    /* 若指定 targetSize 或 autoGroundY，自动归一化比例并贴地放置到 Y=7 */
    let scale = Number(opts.scale || 1);
    let offset = opts.offset ? opts.offset.slice() : [0, 7, 0];
    if (opts.targetSize || opts.autoGroundY != null) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const v of verts) {
        if (v[0] < x0) x0 = v[0]; if (v[0] > x1) x1 = v[0];
        if (v[1] < y0) y0 = v[1]; if (v[1] > y1) y1 = v[1];
        if (v[2] < z0) z0 = v[2]; if (v[2] > z1) z1 = v[2];
      }
      const span = Math.max(x1 - x0, y1 - y0, z1 - z0, 0.001);
      if (opts.targetSize) scale = Number(opts.targetSize) / span;
      const cx = (x0 + x1) * 0.5, cz = (z0 + z1) * 0.5;
      const groundY = opts.autoGroundY != null ? Number(opts.autoGroundY) : 7;
      if (!opts.offset) offset = [-cx * scale, groundY - y0 * scale, -cz * scale];
    }

    const isMap = matOrGroupMap && typeof matOrGroupMap === 'object' &&
      matOrGroupMap.id == null && matOrGroupMap.nearColor == null;
    for (const [grp, tris] of groups.entries()) {
      const m = isMap
        ? (matOrGroupMap[grp] !== undefined ? matOrGroupMap[grp] : (matOrGroupMap.default !== undefined ? matOrGroupMap.default : 422))
        : matOrGroupMap;
      this.voxelizeMesh(verts, tris, m, Object.assign({}, opts, { scale, offset }));
    }
    return this;
  }

  /* SDF 隐式 3D 建模体素化（sdfFn(x,y,z) <= 0 时写入对应方块 ID） */
  voxelizeSDF(bounds, sdfFn, matOrFn) {
    const ax = Math.min(Math.round(bounds.x0), Math.round(bounds.x1));
    const bx = Math.max(Math.round(bounds.x0), Math.round(bounds.x1));
    const ay = Math.max(Y_MIN, Math.min(Math.round(bounds.y0), Math.round(bounds.y1)));
    const by = Math.min(Y_MAX, Math.max(Math.round(bounds.y0), Math.round(bounds.y1)));
    const az = Math.min(Math.round(bounds.z0), Math.round(bounds.z1));
    const bz = Math.max(Math.round(bounds.z0), Math.round(bounds.z1));
    const fixedKey = typeof matOrFn === 'function' ? null : this.resolve(matOrFn);

    for (let y = ay; y <= by; y++) {
      for (let z = az; z <= bz; z++) {
        for (let x = ax; x <= bx; x++) {
          const d = sdfFn(x, y, z);
          if (d <= 0) {
            const m = fixedKey || this.resolve(matOrFn(x, y, z, d));
            if (m) this._voxels.set(x + ',' + y + ',' + z, m);
          }
        }
      }
    }
    return this;
  }

  /* ------------------------------ 模块化组合、镜像与风化 ------------------------------ */

  sub() {
    const child = new VoxelBuilder({ catalog: this.catalog });
    child.materials = Object.assign(Object.create(null), this.materials);
    this._keyToSpec.forEach((v, k) => child._keyToSpec.set(k, v));
    this._keyToMeta.forEach((v, k) => child._keyToMeta.set(k, Object.assign({}, v)));
    return child;
  }

  stamp(subBuilder, ox = 0, oy = 0, oz = 0, opts = {}) {
    const rot = (((Math.round((opts.rotY || 0) / 90)) % 4) + 4) % 4;
    const mx = !!opts.mirrorX, mz = !!opts.mirrorZ;
    const skipAir = !!opts.skipAir;

    for (const [ck, k] of subBuilder._voxels.entries()) {
      if (skipAir && k === '0') continue;
      const spec = subBuilder._keyToSpec.get(k);
      const localKey = this._registerSpec(spec);
      let [x, y, z] = ck.split(',').map(Number);
      if (mx) x = -x;
      if (mz) z = -z;
      let rx = x, rz = z;
      if (rot === 1) { rx = -z; rz = x; }
      else if (rot === 2) { rx = -x; rz = -z; }
      else if (rot === 3) { rx = z; rz = -x; }
      const wy = Math.round(oy) + y;
      if (wy < Y_MIN || wy > Y_MAX) continue;
      this._voxels.set((Math.round(ox) + rx) + ',' + wy + ',' + (Math.round(oz) + rz), localKey);
    }
    return this;
  }

  mirror(axis = 'x', plane = 0, bounds = null) {
    const entries = Array.from(this._voxels.entries());
    const p2 = Math.round(plane) * 2;
    for (const [ck, k] of entries) {
      const [x, y, z] = ck.split(',').map(Number);
      if (bounds) {
        if (x < bounds.x0 || x > bounds.x1 || y < bounds.y0 || y > bounds.y1 || z < bounds.z0 || z > bounds.z1) continue;
      }
      const nx = (axis === 'x' || axis === 'X') ? (p2 - x) : x;
      const nz = (axis === 'z' || axis === 'Z') ? (p2 - z) : z;
      this._voxels.set(nx + ',' + y + ',' + nz, k);
    }
    return this;
  }

  /* 建筑石材/木质自然风化混排（消除纯色呆板感） */
  weather(bounds, targetMat, variants, opts = {}) {
    const targetKey = this.resolve(targetMat);
    const varKeys = (variants || []).map(v => this.resolve(v));
    if (!varKeys.length) return this;
    const ratio = opts.ratio != null ? Number(opts.ratio) : 0.18;
    const rand = mulberry32(opts.seed || 2026);
    const ax = bounds ? Math.min(bounds.x0, bounds.x1) : -1e9;
    const bx = bounds ? Math.max(bounds.x0, bounds.x1) : 1e9;
    const ay = bounds ? Math.min(bounds.y0, bounds.y1) : Y_MIN;
    const by = bounds ? Math.max(bounds.y0, bounds.y1) : Y_MAX;
    const az = bounds ? Math.min(bounds.z0, bounds.z1) : -1e9;
    const bz = bounds ? Math.max(bounds.z0, bounds.z1) : 1e9;

    for (const [ck, k] of this._voxels.entries()) {
      if (k !== targetKey) continue;
      const [x, y, z] = ck.split(',').map(Number);
      if (x < ax || x > bx || y < ay || y > by || z < az || z > bz) continue;
      if (rand() < ratio) {
        const pick = varKeys[Math.floor(rand() * varKeys.length)];
        this._voxels.set(ck, pick);
      }
    }
    return this;
  }

  /* ------------------------------ 声明式 JSON 建模计划执行器 ------------------------------ */

  runPlan(plan) {
    if (!plan || typeof plan !== 'object') throw new Error('建模计划必须是 JSON 对象');
    if (plan.description) this.description = String(plan.description);
    if (plan.materials) this.defineMaterials(plan.materials);
    const ops = Array.isArray(plan.ops) ? plan.ops : (Array.isArray(plan.operations) ? plan.operations : []);

    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      if (!op || !op.type) continue;
      switch (op.type) {
        case 'box':
          this.box(op.x0, op.y0, op.z0, op.x1, op.y1, op.z1, op.mat, op);
          break;
        case 'carveBox':
          this.carveBox(op.x0, op.y0, op.z0, op.x1, op.y1, op.z1);
          break;
        case 'cylinder':
          this.cylinder(op.cx, op.y0, op.cz, op.r, op.h, op.mat, op);
          break;
        case 'carveCylinder':
          this.carveCylinder(op.cx, op.y0, op.cz, op.r, op.h, op);
          break;
        case 'cone':
          this.cone(op.cx, op.y0, op.cz, op.rBottom, op.rTop != null ? op.rTop : 0, op.h, op.mat, op);
          break;
        case 'sphere':
          this.sphere(op.cx, op.cy, op.cz, op.rx, op.ry, op.rz, op.mat, op);
          break;
        case 'dome':
          this.dome(op.cx, op.y0, op.cz, op.r, op.h, op.mat, op);
          break;
        case 'gableRoof':
          this.gableRoof(op.x0, op.y0, op.z0, op.x1, op.z1, op.peakH, op.axis || 'x', op.mat, op);
          break;
        case 'hipRoof':
          this.hipRoof(op.x0, op.y0, op.z0, op.x1, op.z1, op.peakH, op.mat, op);
          break;
        case 'arch':
          this.arch(op.cx, op.y0, op.cz, op.span, op.rise, op.depth || 1, op.axis || 'z', op.mat, op);
          break;
        case 'stairs':
          this.stairs(op.x0, op.y0, op.z0, op.steps, op.width || 1, op.dir || '+x', op.mat, op);
          break;
        case 'spiralStairs':
          this.spiralStairs(op.cx, op.y0, op.cz, op.r || 3, op.h || 8, op.mat, op);
          break;
        case 'crenellations':
          this.crenellations(op.x0, op.y, op.z0, op.x1, op.z1, op.mat, op);
          break;
        case 'line3d':
          this.line3d(op.p0, op.p1, op.mat, op);
          break;
        case 'bezier':
          this.bezier(op.p0, op.p1, op.p2, op.p3, op.mat, op);
          break;
        case 'polygonExtrude':
          this.polygonExtrude(op.points, op.y0, op.y1, op.mat, op);
          break;
        case 'voxelizeMesh':
          this.voxelizeMesh(op.vertices, op.triangles, op.mat, op);
          break;
        case 'voxelizeObj':
          this.voxelizeObj(op.obj, op.mat != null ? op.mat : op.groupMap, op);
          break;
        case 'mirror':
          this.mirror(op.axis || 'x', op.plane || 0, op.bounds || null);
          break;
        case 'weather':
          this.weather(op.bounds || null, op.target, op.variants, op);
          break;
        case 'voxels':
          if (Array.isArray(op.cells)) {
            for (const c of op.cells) this.set(c[0], c[1], c[2], c[3] != null ? c[3] : op.mat);
          }
          break;
        default:
          throw new Error('未知建模原语类型（第 ' + (i + 1) + ' 项）：' + op.type);
      }
    }
    return this;
  }

  /* ------------------------------ 自检与 ASCII 视图 ------------------------------ */

  stats() {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    const counts = new Map();
    let total = 0, solidCount = 0;

    for (const [ck, k] of this._voxels.entries()) {
      const [x, y, z] = ck.split(',').map(Number);
      const spec = this._keyToSpec.get(k);
      const def = defaultRealIdAt(y);
      if (typeof spec === 'number' && spec === def) continue;
      total++;
      if (k !== '0') solidCount++;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
      counts.set(k, (counts.get(k) || 0) + 1);
    }

    const paletteBreakdown = [];
    for (const [k, count] of counts.entries()) {
      const meta = this._keyToMeta.get(k);
      paletteBreakdown.push({
        key: k,
        id: meta.id,
        name: meta.name,
        color: meta.color,
        is667: meta.is667,
        count
      });
    }
    paletteBreakdown.sort((a, b) => b.count - a.count);

    return {
      modified: total,
      solid: solidCount,
      bounds: total ? { x0, x1, y0, y1, z0, z1, sx: x1 - x0 + 1, sy: y1 - y0 + 1, sz: z1 - z0 + 1 } : null,
      officialTypes: paletteBreakdown.filter(p => !p.is667 && p.id !== 0).length,
      custom667Types: paletteBreakdown.filter(p => p.is667).length,
      materials: paletteBreakdown
    };
  }

  /* 供无视觉 AI 自检建筑轮廓的 ASCII 视图（top / front / side / slice） */
  renderAscii(opts = {}) {
    const mode = opts.mode || 'top';
    const st = this.stats();
    if (!st.bounds) return '(空场景)';
    const b = st.bounds;
    const chars = '#@%*=+:-.';
    const keyChar = new Map();
    let ci = 0;
    for (const m of st.materials) {
      if (m.id === 0) continue;
      keyChar.set(m.key, chars[ci % chars.length]);
      ci++;
    }

    const lines = [];
    if (mode === 'top') {
      lines.push(`=== 俯视图 (X ${b.x0}..${b.x1}, Z ${b.z0}..${b.z1}) ===`);
      for (let z = b.z0; z <= b.z1; z++) {
        let row = '';
        for (let x = b.x0; x <= b.x1; x++) {
          let ch = ' ';
          for (let y = b.y1; y >= b.y0; y--) {
            const k = this._voxels.get(x + ',' + y + ',' + z);
            if (k && k !== '0') { ch = keyChar.get(k) || '#'; break; }
          }
          row += ch;
        }
        lines.push(row);
      }
    } else if (mode === 'front') {
      lines.push(`=== 正视图 (X ${b.x0}..${b.x1}, Y ${b.y1}..${b.y0}) ===`);
      for (let y = b.y1; y >= b.y0; y--) {
        let row = '';
        for (let x = b.x0; x <= b.x1; x++) {
          let ch = ' ';
          for (let z = b.z1; z >= b.z0; z--) {
            const k = this._voxels.get(x + ',' + y + ',' + z);
            if (k && k !== '0') { ch = keyChar.get(k) || '#'; break; }
          }
          row += ch;
        }
        lines.push(String(y).padStart(3) + ' |' + row);
      }
    } else if (mode === 'slice') {
      const y = opts.y != null ? Math.round(opts.y) : b.y0;
      lines.push(`=== 水平切片 Y=${y} ===`);
      for (let z = b.z0; z <= b.z1; z++) {
        let row = '';
        for (let x = b.x0; x <= b.x1; x++) {
          const k = this._voxels.get(x + ',' + y + ',' + z);
          row += (k && k !== '0') ? (keyChar.get(k) || '#') : ' ';
        }
        lines.push(row);
      }
    }
    const legend = st.materials.filter(m => m.id !== 0).slice(0, 9)
      .map(m => `${keyChar.get(m.key)}=${m.name}(${m.is667 ? '667:' + m.color : '#' + m.id})`).join('  ');
    lines.push('图例: ' + legend);
    return lines.join('\n');
  }

  /* ------------------------------ v3 工程序列化与加载 ------------------------------ */

  toProjectDoc(name, opts = {}) {
    const projName = sanitizeName(name);
    const now = new Date().toISOString();

    /* 1. 分组到 16×16 区块，剔除等于默认地层的冗余格 */
    const chunkMap = new Map(); // "cx,cz" → Map(idx → pIdx)
    const palette = [];
    const keyToPal = new Map();

    const palOf = (k) => {
      let p = keyToPal.get(k);
      if (p) return p;
      palette.push(this._keyToSpec.get(k));
      p = palette.length; // 1-based
      keyToPal.set(k, p);
      return p;
    };

    let modified = 0;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;

    for (const [ck, k] of this._voxels.entries()) {
      const [x, y, z] = ck.split(',').map(Number);
      if (y < Y_MIN || y > Y_MAX) continue;
      const spec = this._keyToSpec.get(k);
      if (typeof spec === 'number' && spec === defaultRealIdAt(y)) continue;

      const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
      const lx = x - cx * CHUNK, lz = z - cz * CHUNK;
      const cKey = cx + ',' + cz;
      let ch = chunkMap.get(cKey);
      if (!ch) {
        ch = { cx, cz, cells: new Map(), minY: 256, maxY: -1, lx0: 16, lx1: -1, lz0: 16, lz1: -1 };
        chunkMap.set(cKey, ch);
      }
      ch.cells.set((y << 8) | (lz << 4) | lx, palOf(k));
      if (y < ch.minY) ch.minY = y;
      if (y > ch.maxY) ch.maxY = y;
      if (lx < ch.lx0) ch.lx0 = lx;
      if (lx > ch.lx1) ch.lx1 = lx;
      if (lz < ch.lz0) ch.lz0 = lz;
      if (lz > ch.lz1) ch.lz1 = lz;

      modified++;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }

    /* 2. 对每个区块执行与前端一致的 3D 长方体贪心压缩 */
    const chunks = {};
    for (const [cKey, ch] of chunkMap.entries()) {
      const H = ch.maxY - ch.minY + 1;
      const grid = new Uint16Array(H * 256);
      const used = new Uint8Array(H * 256);
      for (const [idx, pIdx] of ch.cells.entries()) {
        const y = idx >> 8;
        const off = ((y - ch.minY) << 8) | (idx & 255);
        grid[off] = pIdx;
      }
      const at = (lx, y, lz) => ((y - ch.minY) << 8) | (lz << 4) | lx;
      const boxes = [];

      for (let lz = ch.lz0; lz <= ch.lz1; lz++) {
        for (let lx = ch.lx0; lx <= ch.lx1; lx++) {
          for (let y = ch.minY; y <= ch.maxY; y++) {
            const o = at(lx, y, lz);
            const v = grid[o];
            if (!v || used[o]) continue;

            let yEnd = y;
            while (yEnd + 1 <= ch.maxY && !used[at(lx, yEnd + 1, lz)] && grid[at(lx, yEnd + 1, lz)] === v) yEnd++;

            let xEnd = lx;
            growX: while (xEnd + 1 <= ch.lx1) {
              for (let yy = y; yy <= yEnd; yy++) {
                const o2 = at(xEnd + 1, yy, lz);
                if (used[o2] || grid[o2] !== v) break growX;
              }
              xEnd++;
            }

            let zEnd = lz;
            growZ: while (zEnd + 1 <= ch.lz1) {
              for (let xx = lx; xx <= xEnd; xx++) {
                for (let yy = y; yy <= yEnd; yy++) {
                  const o3 = at(xx, yy, zEnd + 1);
                  if (used[o3] || grid[o3] !== v) break growZ;
                }
              }
              zEnd++;
            }

            for (let zz = lz; zz <= zEnd; zz++) {
              for (let xx = lx; xx <= xEnd; xx++) {
                for (let yy = y; yy <= yEnd; yy++) used[at(xx, yy, zz)] = 1;
              }
            }
            boxes.push([lx, y, lz, xEnd - lx + 1, yEnd - y + 1, zEnd - lz + 1, v]);
          }
        }
      }
      if (boxes.length) chunks[cKey] = boxes;
    }

    const bounds = modified ? { x0, x1, y0, y1, z0, z1 } : null;

    /* 3. 自动计算最佳 3/4 等轴测相机视角，打开工作台即完美居中展示整个建筑 */
    let camera = opts.camera || null;
    if (!camera && bounds) {
      const cx = (bounds.x0 + bounds.x1 + 1) * 0.5;
      const cy = bounds.y0 + (bounds.y1 - bounds.y0 + 1) * 0.42;
      const cz = (bounds.z0 + bounds.z1 + 1) * 0.5;
      const diag = Math.hypot(bounds.x1 - bounds.x0 + 1, bounds.y1 - bounds.y0 + 1, bounds.z1 - bounds.z0 + 1);
      camera = {
        target: [Math.round(cx * 10) / 10, Math.round(cy * 10) / 10, Math.round(cz * 10) / 10],
        yaw: 0.72,
        pitch: 0.48,
        dist: Math.max(18, Math.round(diag * 1.18))
      };
    }

    return {
      format: APP_FORMAT,
      version: FORMAT_VERSION,
      catalog: 'miniworld-csv',
      name: projName,
      createdAt: opts.createdAt || now,
      savedAt: now,
      meta: {
        modified,
        chunkCount: Object.keys(chunks).length,
        bounds,
        generator: opts.generator || this.generator,
        description: opts.description || this.description || ''
      },
      world: {
        yMin: Y_MIN, yMax: Y_MAX,
        origin: [0, 7, 0],
        anchorBlock: [0, 6, 0]
      },
      palette,
      blockOverrides: [],
      chunks,
      view: camera ? { camera } : {}
    };
  }

  saveProject(name, opts = {}) {
    const savesDir = opts.savesDir || DEFAULT_SAVES;
    const doc = this.toProjectDoc(name, opts);
    fs.mkdirSync(savesDir, { recursive: true });
    const file = path.join(savesDir, doc.name + '.sandbox.json');
    const tmp = file + '.tmp';
    const json = JSON.stringify(doc);
    fs.writeFileSync(tmp, json, 'utf8');
    if (fs.existsSync(file)) {
      const bakDir = path.join(savesDir, '.backup');
      try {
        fs.mkdirSync(bakDir, { recursive: true });
        fs.copyFileSync(file, path.join(bakDir, doc.name + '.sandbox.bak'));
      } catch (e) { /* 备份失败不阻断 */ }
    }
    fs.renameSync(tmp, file);
    return {
      file,
      name: doc.name,
      bytes: Buffer.byteLength(json),
      savedAt: doc.savedAt,
      meta: doc.meta,
      stats: this.stats()
    };
  }

  static fromProjectDoc(doc, opts = {}) {
    const b = new VoxelBuilder(opts);
    if (!doc || doc.format !== APP_FORMAT || Number(doc.version) !== FORMAT_VERSION) {
      throw new Error('不是有效的 v3 沙盒工程文档');
    }
    if (doc.meta && doc.meta.description) b.description = doc.meta.description;
    const pKeys = [];
    for (const spec of (doc.palette || [])) pKeys.push(b._registerSpec(spec));

    for (const [cKey, boxes] of Object.entries(doc.chunks || {})) {
      const m = /^(-?\d+),(-?\d+)$/.exec(cKey);
      if (!m || !Array.isArray(boxes)) continue;
      const bx = parseInt(m[1], 10) * CHUNK, bz = parseInt(m[2], 10) * CHUNK;
      for (const box of boxes) {
        if (!Array.isArray(box) || box.length < 7) continue;
        const [lx, y0, lz, sx, sy, sz, pIdx] = box;
        const k = pKeys[pIdx - 1];
        if (!k) continue;
        for (let z = 0; z < sz; z++) {
          for (let y = 0; y < sy; y++) {
            for (let x = 0; x < sx; x++) {
              b._voxels.set((bx + lx + x) + ',' + (y0 + y) + ',' + (bz + lz + z), k);
            }
          }
        }
      }
    }
    return b;
  }

  static loadProject(name, opts = {}) {
    const savesDir = opts.savesDir || DEFAULT_SAVES;
    const file = path.join(savesDir, sanitizeName(name) + '.sandbox.json');
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    return VoxelBuilder.fromProjectDoc(doc, opts);
  }
}

module.exports = {
  ROOT,
  DEFAULT_CSV,
  DEFAULT_SAVES,
  APP_FORMAT,
  FORMAT_VERSION,
  COLOR_BLOCK_ID,
  Catalog,
  VoxelBuilder,
  getCatalog,
  normalizeHex,
  sanitizeName
};
