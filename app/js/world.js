/* ============================================================================
 * 沙盒地形工作台 · 无限世界数据（v3 长方体压缩 + 按块脏缓存）
 *
 * - 坐标：X / Z 整数、无限（支持负数）；Y 为 0–255。
 * - 默认地层是纯函数 defaultBlock(y)，不占存储；世界只记录「被改动过的格子」。
 * - 区块 16 × 16 × 256，Uint16Array，索引 (y << 8) | (z << 4) | x。
 * - 存储值 0 = 未改动（默认地层）；非 0 = 内部类槽位 classId。
 * - v3 持久化格式：
 *     palette: [官方真实ID 或 { id:667, color:"#RRGGBB", name? }, ...]（1-based 索引）
 *     chunks : { "cx,cz": [[lx, y, lz, sx, sy, sz, pIdx], ...] }
 *   体积小、零二进制编码、人类与 AI 可直接读写，且按区块缓存脏标记、增量保存极速。
 * ========================================================================== */
(function (SBW) {
  'use strict';

  var W = SBW.CONFIG.WORLD;
  var CS = W.CHUNK;
  var LAYER = CS * CS;
  var YMIN = W.Y_MIN, YMAX = W.Y_MAX;
  var VOL = LAYER * (YMAX + 1);
  var LIMIT = W.COORD_LIMIT;

  function Chunk(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.data = null;        // Uint16Array(VOL)，首次改动时才分配
    this.modCount = 0;       // 已改动格数
    this.maxY = 0;           // 本区块最高非零层
    this._boxes = null;      // 缓存压缩后的局部长方体：[[lx,y,lz,sx,sy,sz,classId], ...]
    this._bounds = null;     // 缓存局部非零包围盒：[lx0,lx1,y0,y1,lz0,lz1]
  }

  /* ------------------------------ v3 区块长方体编解码 ------------------------------ */

  function encodeChunkBoxes(ch) {
    if (!ch || !ch.data || ch.modCount <= 0) return [];
    if (ch._boxes) return ch._boxes;

    var d = ch.data;
    var yTop = Math.min(YMAX, ch.maxY);
    var minY = 256, maxY = -1;
    var lx0 = 16, lx1 = -1, lz0 = 16, lz1 = -1;
    var y, lz, lx, idx;

    for (y = 0; y <= yTop; y++) {
      var yo = y << 8;
      for (lz = 0; lz < CS; lz++) {
        var zo = yo | (lz << 4);
        for (lx = 0; lx < CS; lx++) {
          if (!d[zo | lx]) continue;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          if (lx < lx0) lx0 = lx;
          if (lx > lx1) lx1 = lx;
          if (lz < lz0) lz0 = lz;
          if (lz > lz1) lz1 = lz;
        }
      }
    }

    if (maxY < minY) {
      ch._boxes = [];
      ch._bounds = null;
      return ch._boxes;
    }

    var H = maxY - minY + 1;
    var used = new Uint8Array(H * LAYER);
    var boxes = [];

    function uAt(x, yy, z) { return ((yy - minY) << 8) | (z << 4) | x; }
    function dAt(x, yy, z) { return (yy << 8) | (z << 4) | x; }

    for (lz = lz0; lz <= lz1; lz++) {
      for (lx = lx0; lx <= lx1; lx++) {
        for (y = minY; y <= maxY; y++) {
          idx = dAt(lx, y, lz);
          var v = d[idx];
          if (!v || used[uAt(lx, y, lz)]) continue;

          var y1 = y;
          while (y1 + 1 <= maxY && !used[uAt(lx, y1 + 1, lz)] && d[dAt(lx, y1 + 1, lz)] === v) y1++;

          var x1 = lx;
          growX: while (x1 + 1 <= lx1) {
            for (var yy = y; yy <= y1; yy++) {
              if (used[uAt(x1 + 1, yy, lz)] || d[dAt(x1 + 1, yy, lz)] !== v) break growX;
            }
            x1++;
          }

          var z1 = lz;
          growZ: while (z1 + 1 <= lz1) {
            for (var xx = lx; xx <= x1; xx++) {
              for (var y2 = y; y2 <= y1; y2++) {
                if (used[uAt(xx, y2, z1 + 1)] || d[dAt(xx, y2, z1 + 1)] !== v) break growZ;
              }
            }
            z1++;
          }

          for (var zz = lz; zz <= z1; zz++) {
            for (var xxx = lx; xxx <= x1; xxx++) {
              for (var yyy = y; yyy <= y1; yyy++) {
                used[uAt(xxx, yyy, zz)] = 1;
              }
            }
          }

          boxes.push([lx, y, lz, x1 - lx + 1, y1 - y + 1, z1 - lz + 1, v]);
        }
      }
    }

    ch._boxes = boxes;
    ch._bounds = [lx0, lx1, minY, maxY, lz0, lz1];
    return boxes;
  }

  function decodeChunkBoxes(list, slotMap, known) {
    if (!Array.isArray(list) || !list.length) return null;
    var data = new Uint16Array(VOL);
    var mod = 0, maxY = 0;

    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      if (!Array.isArray(b) || b.length < 7) continue;
      var lx = b[0] | 0, y0 = b[1] | 0, lz = b[2] | 0;
      var sx = b[3] | 0, sy = b[4] | 0, sz = b[5] | 0;
      var pIdx = b[6] | 0;
      if (sx < 1 || sy < 1 || sz < 1) continue;
      if (lx < 0 || lz < 0 || y0 < YMIN || lx + sx > CS || lz + sz > CS || y0 + sy - 1 > YMAX) continue;
      var cid = slotMap ? (slotMap[pIdx] || 0) : pIdx;
      if (!cid || (known && !known[cid])) continue;

      for (var z = lz; z < lz + sz; z++) {
        for (var y = y0; y < y0 + sy; y++) {
          var row = (y << 8) | (z << 4);
          for (var x = lx; x < lx + sx; x++) {
            var idx = row | x;
            if (!data[idx]) mod++;
            data[idx] = cid;
          }
          if (y > maxY) maxY = y;
        }
      }
    }

    if (!mod) return null;
    return { data: data, modCount: mod, maxY: maxY };
  }

  function parseKey(key) {
    var m = /^(-?\d+),(-?\d+)$/.exec(key);
    if (!m) return null;
    var cx = parseInt(m[1], 10), cz = parseInt(m[2], 10);
    if (!isFinite(cx) || !isFinite(cz)) return null;
    if (Math.abs(cx) > LIMIT / CS || Math.abs(cz) > LIMIT / CS) return null;
    return [cx, cz];
  }

  /* --------------------------------- 世界 --------------------------------- */

  var World = {
    chunks: new Map(),                       // "cx,cz" → Chunk（只含被改动过的区块）
    defaultLut: new Uint16Array(YMAX + 1),   // y → 默认类 ID
    defaultTopY: 0,                          // 默认地层最高层
    origin: { x: W.ORIGIN.x, y: W.ORIGIN.y, z: W.ORIGIN.z }, // 当前工程基准点（始终对齐为 0, y, 0）
    modified: 0,                             // 已改动格总数
    onDirty: null,                           // function (Set<"cx,cz">) 网格需要重建
    _lk: null, _lc: undefined,

    resetOrigin: function () {
      this.origin = { x: W.ORIGIN.x, y: W.ORIGIN.y, z: W.ORIGIN.z };
    },

    setOriginY: function (y) {
      var ny = Math.max(YMIN, Math.min(YMAX, Math.round(Number(y))));
      if (!isFinite(ny)) ny = W.ORIGIN.y;
      this.origin = { x: 0, y: ny, z: 0 };
      return this.origin;
    },

    /* 整体水平平移所有改动格 (dx, 0, dz)：用于将任意点重定为 (0, y, 0) */
    shiftXZ: function (dx, dz) {
      dx = Math.round(dx) || 0;
      dz = Math.round(dz) || 0;
      if (dx === 0 && dz === 0) return 0;

      var moved = [];
      this.chunks.forEach(function (ch) {
        if (!ch.data || ch.modCount <= 0) return;
        var d = ch.data;
        var bx = ch.cx * CS, bz = ch.cz * CS;
        var top = Math.min(YMAX, ch.maxY);
        for (var y = 0; y <= top; y++) {
          var yo = y << 8;
          for (var lz = 0; lz < CS; lz++) {
            var zo = yo | (lz << 4);
            for (var lx = 0; lx < CS; lx++) {
              var v = d[zo | lx];
              if (!v) continue;
              moved.push([bx + lx + dx, y, bz + lz + dz, v]);
            }
          }
        }
      });

      this.clear();
      var dirty = new Set();
      for (var i = 0; i < moved.length; i++) {
        var m = moved[i];
        this._set(m[0], m[1], m[2], m[3], dirty);
      }
      return moved.length;
    },

    chunkKey: function (cx, cz) { return cx + ',' + cz; },

    rebuildDefaultLut: function () {
      var B = SBW.Blocks, air = B.airId(), y;
      for (y = YMIN; y <= YMAX; y++) this.defaultLut[y] = air;
      var top = 0;
      for (var i = 0; i < W.STRATA.length; i++) {
        var s = W.STRATA[i];
        var id = B.BLOCK[s.key];
        if (!id) continue;
        for (y = Math.max(YMIN, s.from); y <= Math.min(YMAX, s.to); y++) {
          this.defaultLut[y] = id;
          if (y > top) top = y;
        }
      }
      this.defaultTopY = top;
      this._lk = null;
    },

    defaultBlock: function (y) {
      if (y < YMIN || y > YMAX) return SBW.Blocks.airId();
      return this.defaultLut[y];
    },

    isValidCell: function (x, y, z) {
      return Number.isInteger(x) && Number.isInteger(y) && Number.isInteger(z) &&
        x >= -LIMIT && x <= LIMIT && z >= -LIMIT && z <= LIMIT &&
        y >= YMIN && y <= YMAX;
    },

    getChunk: function (cx, cz) {
      var key = cx + ',' + cz;
      if (key === this._lk) return this._lc;
      var ch = this.chunks.get(key);
      this._lk = key; this._lc = ch;
      return ch;
    },

    ensureChunk: function (cx, cz) {
      var key = cx + ',' + cz;
      var ch = this.chunks.get(key);
      if (!ch) {
        ch = new Chunk(cx, cz);
        this.chunks.set(key, ch);
      }
      this._lk = key; this._lc = ch;
      return ch;
    },

    getBlock: function (x, y, z) {
      if (y < YMIN || y > YMAX) return SBW.Blocks.airId();
      var cx = Math.floor(x / CS), cz = Math.floor(z / CS);
      var ch = this.getChunk(cx, cz);
      if (ch && ch.data) {
        var v = ch.data[(y * LAYER) + (z - cz * CS) * CS + (x - cx * CS)];
        if (v) return v;
      }
      return this.defaultLut[y];
    },

    getStored: function (x, y, z) {
      if (y < YMIN || y > YMAX) return 0;
      var cx = Math.floor(x / CS), cz = Math.floor(z / CS);
      var ch = this.getChunk(cx, cz);
      if (ch && ch.data) return ch.data[(y * LAYER) + (z - cz * CS) * CS + (x - cx * CS)];
      return 0;
    },

    _set: function (x, y, z, id, dirty) {
      if (!this.isValidCell(x, y, z)) return { changed: false, before: 0, after: 0, reason: 'range' };
      id = Number(id);
      if (!isFinite(id) || id < 0 || id > 65535) return { changed: false, before: 0, after: 0, reason: 'id' };

      var cx = Math.floor(x / CS), cz = Math.floor(z / CS);
      var lx = x - cx * CS, lz = z - cz * CS;
      var idx = (y * LAYER) + lz * CS + lx;
      var before = this.getBlock(x, y, z);
      var store = (id === this.defaultLut[y]) ? 0 : id;
      var ch = this.getChunk(cx, cz);

      if (store === 0) {
        if (!ch || !ch.data || ch.data[idx] === 0) {
          return { changed: false, before: before, after: before };
        }
        ch.data[idx] = 0;
        ch.modCount--;
        this.modified--;
        ch._boxes = null;
        ch._bounds = null;
        if (ch.modCount <= 0) {
          ch.data = null;
          ch.modCount = 0;
          ch.maxY = 0;
        }
      } else {
        if (!ch) ch = this.ensureChunk(cx, cz);
        if (!ch.data) ch.data = new Uint16Array(VOL);
        var cur = ch.data[idx];
        if (cur === store) return { changed: false, before: before, after: before };
        ch.data[idx] = store;
        if (cur === 0) { ch.modCount++; this.modified++; }
        if (y > ch.maxY) ch.maxY = y;
        ch._boxes = null;
        ch._bounds = null;
      }

      function mark(nx, nz) { dirty.add(nx + ',' + nz); }
      mark(cx, cz);
      var ex = lx === 0 ? -1 : (lx === CS - 1 ? 1 : 0);
      var ez = lz === 0 ? -1 : (lz === CS - 1 ? 1 : 0);
      if (ex) mark(cx + ex, cz);
      if (ez) mark(cx, cz + ez);
      if (ex && ez) mark(cx + ex, cz + ez);

      return { changed: true, before: before, after: store === 0 ? this.defaultLut[y] : store };
    },

    setBlock: function (x, y, z, id) {
      var dirty = new Set();
      var r = this._set(x, y, z, id, dirty);
      if (r.changed && this.onDirty) this.onDirty(dirty);
      return r;
    },

    apply: function (changes) {
      var dirty = new Set(), n = 0;
      for (var i = 0; i < changes.length; i++) {
        var c = changes[i];
        var r = this._set(c.x, c.y, c.z, c.id, dirty);
        if (r.changed) n++;
      }
      if (n && this.onDirty) this.onDirty(dirty);
      return n;
    },

    clear: function () {
      this.chunks.clear();
      this.modified = 0;
      this._lk = null; this._lc = undefined;
    },

    /* ------------------------------ v3 工程序列化 ------------------------------ */

    /* 返回 { palette, chunks, meta }；未改动的区块直接命中缓存，保存极速 */
    serializeV3: function () {
      var B = SBW.Blocks;
      var palette = [];
      var cidToPal = Object.create(null);
      var chunks = {};
      var chunkCount = 0;
      var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;

      function palOf(cid) {
        var p = cidToPal[cid];
        if (p) return p;
        palette.push(B.specOf(cid));
        p = palette.length;       // 1-based
        cidToPal[cid] = p;
        return p;
      }

      this.chunks.forEach(function (ch, key) {
        if (!ch.data || ch.modCount <= 0) return;
        var rawBoxes = encodeChunkBoxes(ch);
        if (!rawBoxes.length) return;
        var outBoxes = new Array(rawBoxes.length);
        for (var i = 0; i < rawBoxes.length; i++) {
          var r = rawBoxes[i];
          outBoxes[i] = [r[0], r[1], r[2], r[3], r[4], r[5], palOf(r[6])];
        }
        chunks[key] = outBoxes;
        chunkCount++;
        if (ch._bounds) {
          var bx = ch.cx * CS, bz = ch.cz * CS, b = ch._bounds;
          if (bx + b[0] < x0) x0 = bx + b[0];
          if (bx + b[1] > x1) x1 = bx + b[1];
          if (b[2] < y0) y0 = b[2];
          if (b[3] > y1) y1 = b[3];
          if (bz + b[4] < z0) z0 = bz + b[4];
          if (bz + b[5] > z1) z1 = bz + b[5];
        }
      });

      var bounds = chunkCount ? { x0: x0, x1: x1, y0: y0, y1: y1, z0: z0, z1: z1 } : null;
      return {
        palette: palette,
        chunks: chunks,
        meta: {
          modified: this.modified,
          chunkCount: chunkCount,
          bounds: bounds
        }
      };
    },

    deserializeV3: function (doc) {
      this.clear();
      if (!doc || typeof doc !== 'object') return 0;
      var B = SBW.Blocks;
      var slotMap = Object.create(null);
      if (Array.isArray(doc.palette)) {
        for (var i = 0; i < doc.palette.length; i++) {
          var cid = B.resolveSpec(doc.palette[i]);
          if (cid) slotMap[i + 1] = cid;
        }
      }
      var chunks = doc.chunks;
      if (!chunks || typeof chunks !== 'object') return 0;
      var n = 0;
      for (var key in chunks) {
        if (!Object.prototype.hasOwnProperty.call(chunks, key)) continue;
        var pos = parseKey(key);
        if (!pos) continue;
        var dec = decodeChunkBoxes(chunks[key], slotMap, B.known);
        if (!dec) continue;
        var ch = this.ensureChunk(pos[0], pos[1]);
        ch.data = dec.data;
        ch.modCount = dec.modCount;
        ch.maxY = dec.maxY;
        this.modified += dec.modCount;
        n++;
      }
      this._lk = null;
      return n;
    },

    serializeChunks: function () {
      return this.serializeV3().chunks;
    }
  };

  World.encodeChunkBoxes = encodeChunkBoxes;
  World.decodeChunkBoxes = decodeChunkBoxes;
  SBW.World = World;
})(window.SBW = window.SBW || {});
