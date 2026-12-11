/* ============================================================================
 * 沙盒地形工作台 · 造型几何
 *
 * 全部是纯函数：给定包围盒 min / max（含端点）与参数，返回要填充的格子列表。
 * 坐标都是整数方块格；包围盒尺寸 = max - min + 1。
 * ========================================================================== */
(function (SBW) {
  'use strict';

  var SHAPES = [
    { id: 'cylinder', name: '圆柱', axis: true },
    { id: 'sphere',   name: '球体' },
    { id: 'cone',     name: '圆锥', axis: true },
    { id: 'pyramid',  name: '金字塔' },
    { id: 'ramp',     name: '斜坡', dir: true },
    { id: 'stairs',   name: '楼梯', dir: true },
    { id: 'gable',    name: '双坡屋顶' },
    { id: 'arch',     name: '拱门' }
  ];

  var DIRS = [
    { id: '+x', name: '+X' },
    { id: '-x', name: '-X' },
    { id: '+z', name: '+Z' },
    { id: '-z', name: '-Z' }
  ];

  var AXES = [
    { id: 'y', name: '竖直 Y' },
    { id: 'x', name: 'X 向' },
    { id: 'z', name: 'Z 向' }
  ];

  function size(min, max) {
    return { x: max.x - min.x + 1, y: max.y - min.y + 1, z: max.z - min.z + 1 };
  }

  /* 归一化：保证 min ≤ max */
  function normBox(a, b) {
    return {
      min: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), z: Math.min(a.z, b.z) },
      max: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y), z: Math.max(a.z, b.z) }
    };
  }

  /* 椭圆 / 圆截面判定：u、v 是该格中心相对截面中心的归一化偏移 */
  function inEllipse(u, v) { return u * u + v * v <= 1.0000001; }

  /*
   * 生成造型格子。
   * @param {string} shape  SHAPES 里的 id
   * @param {{x,y,z}} a     第一个点
   * @param {{x,y,z}} b     第二个点
   * @param {object} [opt]  { axis: 'x'|'y'|'z', dir: '+x'|'-x'|'+z'|'-z', hollow: bool }
   * @returns {Array<{x,y,z}>}
   */
  function generate(shape, a, b, opt) {
    opt = opt || {};
    var box = normBox(a, b);
    var min = box.min, max = box.max;
    var s = size(min, max);
    var cells = [];
    var x, y, z, i;

    /* 三向通用：把 (u, v, w) 映射回 x/y/z，w 为"轴向" */
    function emit(u, v, w) {
      if (opt.axis === 'x') cells.push({ x: min.x + w, y: min.y + u, z: min.z + v });
      else if (opt.axis === 'z') cells.push({ x: min.x + u, y: min.y + v, z: min.z + w });
      else cells.push({ x: min.x + u, y: min.y + w, z: min.z + v });
    }
    function dims() {
      if (opt.axis === 'x') return { su: s.y, sv: s.z, sw: s.x };
      if (opt.axis === 'z') return { su: s.x, sv: s.y, sw: s.z };
      return { su: s.x, sv: s.z, sw: s.y };
    }

    switch (shape) {
      case 'cylinder': {
        var d = dims();
        var cu = d.su / 2, cv = d.sv / 2;
        for (var w = 0; w < d.sw; w++) {
          for (var u = 0; u < d.su; u++) {
            for (var v = 0; v < d.sv; v++) {
              var fu = (u + 0.5 - cu) / cu, fv = (v + 0.5 - cv) / cv;
              if (!inEllipse(fu, fv)) continue;
              if (opt.hollow) {
                /* 只留外壳：往外一格就出界 */
                var ou = (u + 1.5 - cu) / cu, ov = (v + 1.5 - cv) / cv;
                var iu = (u - 0.5 - cu) / cu, iv = (v - 0.5 - cv) / cv;
                var edge = !inEllipse(ou, fv) || !inEllipse(iu, fv) || !inEllipse(fu, ov) || !inEllipse(fu, iv);
                if (!edge) continue;
              }
              emit(u, v, w);
            }
          }
        }
        break;
      }

      case 'sphere': {
        var cx = s.x / 2, cy = s.y / 2, cz = s.z / 2;
        for (y = 0; y < s.y; y++) {
          for (z = 0; z < s.z; z++) {
            for (x = 0; x < s.x; x++) {
              var px = (x + 0.5 - cx) / cx, py = (y + 0.5 - cy) / cy, pz = (z + 0.5 - cz) / cz;
              var inside = px * px + py * py + pz * pz <= 1.0000001;
              if (!inside) continue;
              if (opt.hollow) {
                var qx = (x + 1.5 - cx) / cx, qy = (y + 1.5 - cy) / cy, qz = (z + 1.5 - cz) / cz;
                var rx = (x - 0.5 - cx) / cx, ry = (y - 0.5 - cy) / cy, rz = (z - 0.5 - cz) / cz;
                var shell = !(qx * qx + py * py + pz * pz <= 1.0000001) ||
                            !(rx * rx + py * py + pz * pz <= 1.0000001) ||
                            !(px * px + qy * qy + pz * pz <= 1.0000001) ||
                            !(px * px + ry * ry + pz * pz <= 1.0000001) ||
                            !(px * px + py * py + qz * qz <= 1.0000001) ||
                            !(px * px + py * py + rz * rz <= 1.0000001);
                if (!shell) continue;
              }
              cells.push({ x: min.x + x, y: min.y + y, z: min.z + z });
            }
          }
        }
        break;
      }

      case 'cone':
      case 'pyramid': {
        var dd = dims();
        var round = shape === 'cone';
        for (var w2 = 0; w2 < dd.sw; w2++) {
          /* 越往上半径越小；最高一层收成一个点 */
          var k = dd.sw > 1 ? 1 - w2 / dd.sw : 1;
          var hu = dd.su / 2 * k, hv = dd.sv / 2 * k;
          var c2u = dd.su / 2, c2v = dd.sv / 2;
          if (hu <= 0 || hv <= 0) {
            /* 收顶：只放中心一格 */
            emit(Math.floor(c2u), Math.floor(c2v), w2);
            continue;
          }
          for (var u2 = 0; u2 < dd.su; u2++) {
            for (var v2 = 0; v2 < dd.sv; v2++) {
              var a2 = Math.abs(u2 + 0.5 - c2u), b2 = Math.abs(v2 + 0.5 - c2v);
              var ok = round ? inEllipse(a2 / hu, b2 / hv) : (a2 <= hu && b2 <= hv);
              if (ok) emit(u2, v2, w2);
            }
          }
        }
        break;
      }

      case 'ramp':
      case 'stairs': {
        var dir = opt.dir || '+x';
        var alongX = dir === '+x' || dir === '-x';
        var len = alongX ? s.x : s.z;
        var wid = alongX ? s.z : s.x;
        var rise = s.y;
        var steps = shape === 'stairs' ? Math.max(1, Math.min(len, rise)) : len;
        for (i = 0; i < len; i++) {
          var t = (i + 1) / len;
          var h = shape === 'stairs'
            ? Math.min(rise, Math.floor(t * steps + 0.999999) * Math.max(1, Math.floor(rise / steps)))
            : Math.max(1, Math.round(t * rise));
          if (h > rise) h = rise;
          var pos = (dir === '+x' || dir === '+z') ? i : (len - 1 - i);
          for (var ww = 0; ww < wid; ww++) {
            for (var hh = 0; hh < h; hh++) {
              if (opt.hollow && hh < h - 1 && ww > 0 && ww < wid - 1 && i > 0 && i < len - 1) continue;
              if (alongX) cells.push({ x: min.x + pos, y: min.y + hh, z: min.z + ww });
              else cells.push({ x: min.x + ww, y: min.y + hh, z: min.z + pos });
            }
          }
        }
        break;
      }

      case 'gable': {
        /* 屋脊沿较长的水平方向；另一水平方向从两侧向中间升高 */
        var ridgeX = s.x >= s.z;
        var span = ridgeX ? s.z : s.x;
        var length = ridgeX ? s.x : s.z;
        var half = Math.ceil(span / 2);
        for (i = 0; i < length; i++) {
          for (var j = 0; j < span; j++) {
            var dist = Math.min(j, span - 1 - j);
            var top = Math.min(s.y, dist + 1);
            for (var gy = 0; gy < top; gy++) {
              if (opt.hollow && gy < top - 1 && dist > 0 && i > 0 && i < length - 1) continue;
              if (ridgeX) cells.push({ x: min.x + i, y: min.y + gy, z: min.z + j });
              else cells.push({ x: min.x + j, y: min.y + gy, z: min.z + i });
            }
          }
        }
        void half;
        break;
      }

      case 'arch': {
        /* 整块墙 − 底部居中的半圆柱洞；洞沿较薄的水平方向贯通 */
        var thinX = s.x <= s.z;
        var spanA = thinX ? s.z : s.x;          // 墙宽
        var thick = thinX ? s.x : s.z;          // 墙厚
        var r = Math.min(spanA / 2, s.y);       // 洞半径
        var midA = spanA / 2;
        for (var ax = 0; ax < spanA; ax++) {
          for (var ay = 0; ay < s.y; ay++) {
            for (var at = 0; at < thick; at++) {
              var da = ax + 0.5 - midA, dy = ay + 0.5;
              var inHole = dy <= r && (da * da + dy * dy) <= r * r;
              if (inHole) continue;
              if (thinX) cells.push({ x: min.x + at, y: min.y + ay, z: min.z + ax });
              else cells.push({ x: min.x + ax, y: min.y + ay, z: min.z + at });
            }
          }
        }
        break;
      }

      default:
        /* 未知造型：退化成实心盒 */
        for (y = 0; y < s.y; y++) {
          for (z = 0; z < s.z; z++) {
            for (x = 0; x < s.x; x++) cells.push({ x: min.x + x, y: min.y + y, z: min.z + z });
          }
        }
    }

    return cells;
  }

  /* 造型说明（给界面提示用） */
  function hint(shape) {
    switch (shape) {
      case 'cylinder': return '三步定包围盒（起点 → 对角 → 高度），圆柱沿轴向拉伸；可设轴向与空心。';
      case 'sphere':   return '三步定包围盒（起点 → 对角 → 高度），球体内接于该盒；可设空心。';
      case 'cone':     return '底面在包围盒底部，向上收成一点；可设轴向。';
      case 'pyramid':  return '底面在包围盒底部，向上收成一点（四棱锥）。';
      case 'ramp':     return '沿所选方向从低到高铺满包围盒。';
      case 'stairs':   return '沿所选方向生成台阶，每级 1 格高。';
      case 'gable':    return '屋脊沿较长的水平方向，两侧向中间升高。';
      case 'arch':     return '一堵墙，底部居中开一个半圆洞，洞沿较薄方向贯通。';
      default:         return '';
    }
  }

  SBW.Shapes = {
    SHAPES: SHAPES,
    DIRS: DIRS,
    AXES: AXES,
    generate: generate,
    normBox: normBox,
    size: size,
    hint: hint
  };
})(window.SBW = window.SBW || {});
