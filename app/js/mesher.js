/* ============================================================================
 * 沙盒地形工作台 · 区块网格生成
 *
 * 对一个 16 × 16 × H 的区块做面剔除 + 顶点 AO，输出不透明 / 半透明两套几何数据。
 * 顶点坐标是区块局部坐标（x,z ∈ [0,16]，y ∈ [0,256]），区块位置由网格对象承担，
 * 这样世界坐标再大也不会有浮点抖动。
 * ========================================================================== */
(function (SBW) {
  'use strict';

  var CS = SBW.CONFIG.WORLD.CHUNK;
  var LAYER = CS * CS;
  var PAD = CS + 2;                    // 带一圈邻居的填充宽度
  var PX = 1, PZ = PAD, PY = PAD * PAD;
  var YMAX = SBW.CONFIG.WORLD.Y_MAX;
  var MAX_CELLS = PAD * PAD * (YMAX + 3);

  var P = new Uint16Array(MAX_CELLS);  // 填充区：y ∈ [-1, H+1]，x/z ∈ [-1, 16]
  var MAGENTA = [1, 0, 1, 1];

  /* 六个面：法线 + 逆时针四角（从外侧看） */
  var FACE_DEF = [
    { n: [1, 0, 0],  c: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]] },
    { n: [-1, 0, 0], c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
    { n: [0, 1, 0],  c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
    { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
    { n: [0, 0, 1],  c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
    { n: [0, 0, -1], c: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] }
  ];

  var FACES = FACE_DEF.map(function (d) {
    var n = d.n;
    var axis = n[0] !== 0 ? 0 : (n[1] !== 0 ? 1 : 2);
    var u = axis === 0 ? 2 : 0;        // 切向轴
    var v = axis === 1 ? 2 : 1;
    var offs = [0, 0, 0];
    offs[axis] = n[axis] > 0 ? 1 : -1;
    var f = {
      nx: n[0], ny: n[1], nz: n[2],
      no: offs[0] * PX + offs[1] * PY + offs[2] * PZ,
      uo: (u === 0 ? PX : (u === 1 ? PY : PZ)),
      vo: (v === 0 ? PX : (v === 1 ? PY : PZ)),
      cx: [], cy: [], cz: [], du: [], dv: []
    };
    for (var i = 0; i < 4; i++) {
      var c = d.c[i];
      f.cx.push(c[0]); f.cy.push(c[1]); f.cz.push(c[2]);
      f.du.push(c[u] ? 1 : -1);
      f.dv.push(c[v] ? 1 : -1);
    }
    return f;
  });

  /* ------------------------------ 可增长缓冲 ------------------------------ */

  function Builder() {
    this.cap = 2048;
    this.nv = 0;
    this.ni = 0;
    this.pos = new Float32Array(this.cap * 3);
    this.nor = new Float32Array(this.cap * 3);
    this.col = new Float32Array(this.cap * 4);
    this.ao = new Float32Array(this.cap);
    this.idx = new Uint32Array(this.cap * 1.5);
    this.minY = 1e9;
    this.maxY = -1e9;
  }

  Builder.prototype.reset = function () {
    this.nv = 0; this.ni = 0;
    this.minY = 1e9; this.maxY = -1e9;
  };

  Builder.prototype.grow = function () {
    var cap = this.cap * 2;
    function g(a, k) { var b = new Float32Array(cap * k); b.set(a); return b; }
    this.pos = g(this.pos, 3);
    this.nor = g(this.nor, 3);
    this.col = g(this.col, 4);
    this.ao = g(this.ao, 1);
    var ni = new Uint32Array(cap * 1.5);
    ni.set(this.idx);
    this.idx = ni;
    this.cap = cap;
  };

  Builder.prototype.finish = function () {
    if (!this.nv) return null;
    return {
      pos: this.pos.slice(0, this.nv * 3),
      nor: this.nor.slice(0, this.nv * 3),
      col: this.col.slice(0, this.nv * 4),
      ao: this.ao.slice(0, this.nv),
      idx: this.idx.slice(0, this.ni),
      minY: this.minY,
      maxY: this.maxY
    };
  };

  var BO = new Builder();   // 不透明
  var BT = new Builder();   // 半透明

  /* --------------------------------- 生成 --------------------------------- */

  var Mesher = {
    lastQuads: 0,

    /* 返回 { opaque, trans }，各为 null 或几何数据 */
    build: function (cx, cz) {
      var world = SBW.World, B = SBW.Blocks;
      var OPAQUE = B.opaque, RGBA = B._rgba;
      var AIR = B.airId(), BEDROCK = B.bedrockId();
      var lut = world.defaultLut;
      var AO = SBW.CONFIG.RENDER.AO_LEVELS;

      // 1) 需要扫描到的高度：9 个区块里最高的非空气层
      var H = world.defaultTopY, dx, dz, lx, lz, y;
      for (dz = -1; dz <= 1; dz++) {
        for (dx = -1; dx <= 1; dx++) {
          var ch0 = world.getChunk(cx + dx, cz + dz);
          if (ch0 && ch0.maxY > H) H = ch0.maxY;
        }
      }
      if (H > YMAX) H = YMAX;

      // 2) 填充区：y=-1 层填基岩（让底面被剔除），其余按世界数据 / 默认地层填
      P.fill(BEDROCK, 0, PY);
      for (dz = -1; dz <= 1; dz++) {
        var z0 = dz < 0 ? CS - 1 : 0, z1 = dz > 0 ? 0 : CS - 1;
        for (dx = -1; dx <= 1; dx++) {
          var x0 = dx < 0 ? CS - 1 : 0, x1 = dx > 0 ? 0 : CS - 1;
          var ch = world.getChunk(cx + dx, cz + dz);
          var data = ch && ch.data ? ch.data : null;
          for (lz = z0; lz <= z1; lz++) {
            var pz = (lz + dz * CS + 1) * PZ;
            for (lx = x0; lx <= x1; lx++) {
              var base = PY + pz + (lx + dx * CS + 1) * PX;
              if (data) {
                var col = lz * CS + lx;
                for (y = 0; y <= H; y++) {
                  var v = data[y * LAYER + col];
                  P[base + y * PY] = v ? v : lut[y];
                }
              } else {
                for (y = 0; y <= H; y++) P[base + y * PY] = lut[y];
              }
              P[base + (H + 1) * PY] = AIR;
            }
          }
        }
      }

      // 3) 逐格生成可见面
      BO.reset(); BT.reset();
      var quads = 0;
      var a0, a1, a2, a3;

      for (y = 0; y <= H; y++) {
        var yb = (y + 1) * PY;
        for (var z = 0; z < CS; z++) {
          var zb = yb + (z + 1) * PZ + 1;
          for (var x = 0; x < CS; x++) {
            var i = zb + x;
            var id = P[i];
            if (id === AIR) continue;

            var colr = RGBA[id];
            var op;
            if (colr === undefined) { colr = MAGENTA; op = 1; }   // 未登记类型：品红占位
            else op = OPAQUE[id];

            var b = op ? BO : BT;
            var r = colr[0], g = colr[1], bl = colr[2], al = colr[3];

            for (var f = 0; f < 6; f++) {
              var F = FACES[f];
              var nb = P[i + F.no];
              if (op) {
                if (OPAQUE[nb]) continue;
              } else {
                if (OPAQUE[nb] || nb === id) continue;
              }

              if (b.nv + 4 > b.cap) b.grow();
              var o = i + F.no;

              for (var k = 0; k < 4; k++) {
                var vi = b.nv + k;
                var py = y + F.cy[k];
                b.pos[vi * 3] = x + F.cx[k];
                b.pos[vi * 3 + 1] = py;
                b.pos[vi * 3 + 2] = z + F.cz[k];
                b.nor[vi * 3] = F.nx;
                b.nor[vi * 3 + 1] = F.ny;
                b.nor[vi * 3 + 2] = F.nz;
                b.col[vi * 4] = r;
                b.col[vi * 4 + 1] = g;
                b.col[vi * 4 + 2] = bl;
                b.col[vi * 4 + 3] = al;
                if (py < b.minY) b.minY = py;
                if (py > b.maxY) b.maxY = py;

                if (op) {
                  var du = F.du[k] * F.uo, dv = F.dv[k] * F.vo;
                  var s1 = OPAQUE[P[o + du]], s2 = OPAQUE[P[o + dv]];
                  var ao = (s1 && s2) ? 0 : 3 - (s1 + s2 + OPAQUE[P[o + du + dv]]);
                  b.ao[vi] = AO[ao];
                  if (k === 0) a0 = ao; else if (k === 1) a1 = ao; else if (k === 2) a2 = ao; else a3 = ao;
                } else {
                  b.ao[vi] = 1;
                }
              }

              var q = b.nv, ni = b.ni;
              if (op && (a0 + a2 > a1 + a3)) {      // 翻转对角线，避免 AO 各向异性
                b.idx[ni] = q + 1; b.idx[ni + 1] = q + 2; b.idx[ni + 2] = q + 3;
                b.idx[ni + 3] = q + 1; b.idx[ni + 4] = q + 3; b.idx[ni + 5] = q;
              } else {
                b.idx[ni] = q; b.idx[ni + 1] = q + 1; b.idx[ni + 2] = q + 2;
                b.idx[ni + 3] = q; b.idx[ni + 4] = q + 2; b.idx[ni + 5] = q + 3;
              }
              b.nv += 4;
              b.ni += 6;
              quads++;
            }
          }
        }
      }

      this.lastQuads = quads;
      return { opaque: BO.finish(), trans: BT.finish() };
    }
  };

  SBW.Mesher = Mesher;
})(window.SBW = window.SBW || {});
