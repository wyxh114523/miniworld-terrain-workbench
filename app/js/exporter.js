/* ============================================================================
 * 沙盒地形工作台 · 迷你世界 2.0 建图脚本导出
 *
 * 特性：
 *   1. 直接使用官方固定真实 ID（888 种方块，零映射直出）
 *   2. 纯 .lua 导出：不生成额外报告/分析附件，全部分析数据由软件界面直接展示
 *   3. 灵活文件组织：
 *        - single（默认）：整合为 1 个独立建图脚本（<工程名>_建图.lua）
 *        - split ：主控（00_主控_建图.lua）+ 按拆分基数合并的数据脚本（01_数据.lua…）
 *        - master：仅导出主控脚本（00_主控_建图.lua）
 *        - data  ：仅导出按拆分基数合并的数据脚本（01_数据.lua…）
 *   4. 双建造模式（导出脚本同时内置两种能力，游戏内可随时聊天切换）：
 *        - native   ：原生官方方块（Block:setBlockAll）
 *        - color667 ：667 颜色方块像素上色（Block:replaceBlock(667, ..., "0xRRGGBB")）
 * ========================================================================== */
(function (SBW) {
  'use strict';

  var C = SBW.CONFIG, W = C.WORLD;
  var CS = W.CHUNK;
  var YMIN = W.Y_MIN, YMAX = W.Y_MAX;

  var SCOPES = {
    modified: '仅改动',
    shell: '改动 + 壳体',
    full: '完整矩形'
  };
  var SCOPE_DESC = {
    modified: '只导出你改动过的格子（挖空空气默认跳过），适合把建筑落到游戏已有地形上。',
    shell: '每列从地表向下补到四邻最低地表形成封闭崖壁，适合展示沙盘，体积小。',
    full: '范围内每列从 Y 下限填到地表，完全实心，体积最大。'
  };

  var BUILD_MODES = {
    native: '原生方块',
    color667: '667 颜色方块'
  };
  var BUILD_MODE_DESC = {
    native: '按官方真实 ID 生成；说「建图」直接生成，也可说「色块建图」切 667 上色。',
    color667: '仅生成 667 颜色方块并附色值；说「建图」直接生成，也可说「原生建图」切回。'
  };

  var FILE_MODES = {
    single: '单文件',
    split: '主控 + 数据',
    master: '仅主控',
    data: '仅数据'
  };
  var FILE_MODE_DESC = {
    single: '推荐：主控与数据整合为 1 个 .lua 文件，导入即用。',
    split: '1 个主控 + 按基数合并的数据卷；未超基数仅生成 1 个数据文件。',
    master: '仅导出 00_主控_建图.lua，改参数时单独覆盖主控。',
    data: '仅导出 01_数据.lua…，改地形时单独覆盖数据。'
  };

  var PLACE_MODES = {
    player: '玩家脚下',
    fixed: '固定坐标'
  };

  /* --------------------------------- 默认参数 --------------------------------- */

  function defaults() {
    return {
      project: SBW.Project ? SBW.Project.name : '默认世界',
      buildMode: 'native',          // native | color667
      fileMode: 'single',           // single | split | master | data
      splitThreshold: 5000,         // 数据文件拆分基数（压缩长方体条数/文件）
      colorBlockId: 667,            // 颜色方块 ID（迷你世界 2.0 上色水泥块）
      hexPrefix: '0x',              // 十六进制色值前缀："0x" → "0xRRGGBB"（迷你世界 2.0 默认格式）
      scope: 'modified',            // modified | shell | full
      range: 'auto',                // auto | manual
      x0: 0, x1: 0, z0: 0, z1: 0,
      yRange: 'auto',               // auto | manual
      yMin: YMIN, yMax: YMAX,
      tile: 64,                     // 内部空间分块边长（用于传送加载与非负局部坐标）
      placeMode: 'player',          // player = 相对玩家位置；fixed = 固定世界坐标 BASE
      origin: (SBW.World && SBW.World.origin)
        ? { x: SBW.World.origin.x, y: SBW.World.origin.y, z: SBW.World.origin.z }
        : { x: W.ORIGIN.x, y: W.ORIGIN.y, z: W.ORIGIN.z },
      base: { x: 0, y: 0, z: 0 },   // placeMode='player' 时为相对玩家偏移；fixed 时为世界基准点
      exportCleared: false,
      clearId: 0,
      gameYMax: 255,
      dryRun: false
    };
  }

  function merge(base, patch) {
    var o = {}, k;
    for (k in base) o[k] = base[k];
    if (patch) for (k in patch) if (patch[k] !== undefined) o[k] = patch[k];
    return o;
  }

  function int(v, fallback) {
    v = Number(v);
    return isFinite(v) ? Math.round(v) : fallback;
  }

  function pad2(n) { return n < 10 ? '0' + n : '' + n; }

  function padNum(n, total) {
    var w = total >= 100 ? 3 : 2;
    var s = String(n);
    while (s.length < w) s = '0' + s;
    return s;
  }

  function safeProjectName(name) {
    if (SBW.util && SBW.util.sanitizeName) return SBW.util.sanitizeName(name);
    var s = String(name == null ? '' : name).trim().replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
    return s || '默认世界';
  }

  function normHex(hex) {
    var s = String(hex || '#9C9C96').trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$/.test(s)) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    if (!/^[0-9a-fA-F]{6}$/.test(s)) return '#9C9C96';
    return '#' + s.toUpperCase();
  }

  /* ------------------------------ 改动范围扫描 ------------------------------ */

  function scanChunk(ch) {
    var d = ch.data, bx = ch.cx * CS, bz = ch.cz * CS;
    var b = { x0: 1e9, x1: -1e9, z0: 1e9, z1: -1e9, y0: 1e9, y1: -1e9, n: 0 };
    var top = Math.min(YMAX, ch.maxY);
    for (var y = 0; y <= top; y++) {
      var yo = y << 8;
      for (var lz = 0; lz < CS; lz++) {
        var zo = yo | (lz << 4);
        for (var lx = 0; lx < CS; lx++) {
          if (!d[zo | lx]) continue;
          b.n++;
          var x = bx + lx, z = bz + lz;
          if (x < b.x0) b.x0 = x;
          if (x > b.x1) b.x1 = x;
          if (z < b.z0) b.z0 = z;
          if (z > b.z1) b.z1 = z;
          if (y < b.y0) b.y0 = y;
          if (y > b.y1) b.y1 = y;
        }
      }
    }
    return b;
  }

  function modifiedBounds() {
    var World = SBW.World, out = null;
    World.chunks.forEach(function (ch) {
      if (!ch.data || ch.modCount <= 0) return;
      var b = scanChunk(ch);
      if (!b.n) return;
      if (!out) { out = b; return; }
      if (b.x0 < out.x0) out.x0 = b.x0;
      if (b.x1 > out.x1) out.x1 = b.x1;
      if (b.z0 < out.z0) out.z0 = b.z0;
      if (b.z1 > out.z1) out.z1 = b.z1;
      if (b.y0 < out.y0) out.y0 = b.y0;
      if (b.y1 > out.y1) out.y1 = b.y1;
      out.n += b.n;
    });
    return out;
  }

  /* ------------------------------ 官方 ID + 667 色块解析 ------------------------------ */

  var COLOR_TAG = 10000000;

  function buildResolver() {
    var B = SBW.Blocks;
    var lut = new Int32Array(65536);
    for (var i = 0; i < 65536; i++) lut[i] = -1;
    var dataOf = Object.create(null);
    var color667OfSlot = Object.create(null);
    var slotOfClass = Object.create(null);
    var nextSlot = 1;

    B.types.forEach(function (t) {
      if (t.key === 'AIR') return;
      if (t.customColor667) {
        var slot = nextSlot++;
        lut[t.classId] = COLOR_TAG + slot;
        color667OfSlot[slot] = { hex: normHex(t.customColor667), name: t.name, classId: t.classId };
        slotOfClass[t.classId] = slot;
        return;
      }
      var rid = Number(t.realId);
      if (!isFinite(rid) || rid < 0) return;
      lut[t.classId] = rid;
      var data = t.realData == null ? 0 : Number(t.realData);
      dataOf[rid] = isFinite(data) ? data : 0;
    });

    return { lut: lut, dataOf: dataOf, color667OfSlot: color667OfSlot, slotOfClass: slotOfClass };
  }

  /* ------------------------------ 分块单元格填充 ------------------------------ */

  function surfaceOf(World, air, x, z, top, bottom) {
    for (var y = top; y >= bottom; y--) {
      if (World.getBlock(x, y, z) !== air) return y;
    }
    return -1;
  }

  function fillTile(opts, res, tx0, tz0, tw, th, yLo, yHi) {
    var World = SBW.World, B = SBW.Blocks;
    var air = B.airId();
    var H = yHi - yLo + 1;
    var ids = new Int32Array(tw * th * H);
    for (var i = 0; i < ids.length; i++) ids[i] = -1;
    var used = Object.create(null), seen = Object.create(null), cells = 0;
    var lut = res.lut;

    function put(lx, lz, y, classId) {
      seen[classId] = (seen[classId] || 0) + 1;
      var rid = lut[classId];
      if (rid < 0) return;
      var idx = ((y - yLo) * th + lz) * tw + lx;
      if (ids[idx] >= 0) return;
      ids[idx] = rid;
      used[classId] = (used[classId] || 0) + 1;
      cells++;
    }

    if (opts.scope === 'modified') {
      for (var cx = Math.floor(tx0 / CS); cx <= Math.floor((tx0 + tw - 1) / CS); cx++) {
        for (var cz = Math.floor(tz0 / CS); cz <= Math.floor((tz0 + th - 1) / CS); cz++) {
          var ch = World.getChunk(cx, cz);
          if (!ch || !ch.data || ch.modCount <= 0) continue;
          var d = ch.data;
          var bx = cx * CS, bz = cz * CS;
          var top = Math.min(yHi, ch.maxY);
          for (var y = yLo; y <= top; y++) {
            for (var lz = 0; lz < CS; lz++) {
              var z = bz + lz;
              if (z < tz0 || z >= tz0 + th) continue;
              for (var lx = 0; lx < CS; lx++) {
                var x = bx + lx;
                if (x < tx0 || x >= tx0 + tw) continue;
                var v = d[(y << 8) | (lz << 4) | lx];
                if (!v) continue;
                if (v === air) {
                  if (opts.exportCleared) {
                    var idx = ((y - yLo) * th + (z - tz0)) * tw + (x - tx0);
                    if (ids[idx] < 0) { ids[idx] = opts.clearId; cells++; }
                  }
                  continue;
                }
                put(x - tx0, z - tz0, y, v);
              }
            }
          }
        }
      }
      return { ids: ids, cells: cells, used: used, seen: seen, H: H };
    }

    var top = yHi, bottom = yLo;
    var hmap = new Int16Array((tw + 2) * (th + 2));
    var x, z, y;
    for (z = -1; z <= th; z++) {
      for (x = -1; x <= tw; x++) {
        hmap[(z + 1) * (tw + 2) + (x + 1)] = surfaceOf(World, air, tx0 + x, tz0 + z, top, bottom);
      }
    }
    for (z = 0; z < th; z++) {
      for (x = 0; x < tw; x++) {
        var s = hmap[(z + 1) * (tw + 2) + (x + 1)];
        if (s < 0) continue;
        var from;
        if (opts.scope === 'full') {
          from = yLo;
        } else {
          var mn = s;
          var n1 = hmap[(z + 1) * (tw + 2) + x];
          var n2 = hmap[(z + 1) * (tw + 2) + (x + 2)];
          var n3 = hmap[z * (tw + 2) + (x + 1)];
          var n4 = hmap[(z + 2) * (tw + 2) + (x + 1)];
          if (n1 >= 0 && n1 < mn) mn = n1;
          if (n2 >= 0 && n2 < mn) mn = n2;
          if (n3 >= 0 && n3 < mn) mn = n3;
          if (n4 >= 0 && n4 < mn) mn = n4;
          from = Math.max(yLo, mn + 1);
          if (from > s) from = s;
        }
        for (y = from; y <= s; y++) {
          var id = World.getBlock(tx0 + x, y, tz0 + z);
          if (id === air) continue;
          put(x, z, y, id);
        }
      }
    }
    return { ids: ids, cells: cells, used: used, seen: seen, H: H };
  }

  /* ------------------------------ 长方体压缩 ------------------------------ */

  function compress(ids, tw, th, H) {
    var used = new Uint8Array(ids.length);
    var recs = [];
    function at(x, y, z) { return (y * th + z) * tw + x; }

    for (var z = 0; z < th; z++) {
      for (var x = 0; x < tw; x++) {
        for (var y = 0; y < H; y++) {
          var i0 = at(x, y, z);
          if (used[i0]) continue;
          var v = ids[i0];
          if (v < 0) continue;

          var y1 = y;
          while (y1 + 1 < H && !used[at(x, y1 + 1, z)] && ids[at(x, y1 + 1, z)] === v) y1++;

          var x1 = x;
          growX: while (x1 + 1 < tw) {
            for (var yy = y; yy <= y1; yy++) {
              var j = at(x1 + 1, yy, z);
              if (used[j] || ids[j] !== v) break growX;
            }
            x1++;
          }

          var z1 = z;
          growZ: while (z1 + 1 < th) {
            for (var xx = x; xx <= x1; xx++) {
              for (var y2 = y; y2 <= y1; y2++) {
                var k = at(xx, y2, z1 + 1);
                if (used[k] || ids[k] !== v) break growZ;
              }
            }
            z1++;
          }

          var vol = 0;
          for (var zz = z; zz <= z1; zz++) {
            for (var xxx = x; xxx <= x1; xxx++) {
              for (var yyy = y; yyy <= y1; yyy++) {
                used[at(xxx, yyy, zz)] = 1;
                vol++;
              }
            }
          }
          recs.push([x, y, z, x1 - x + 1, y1 - y + 1, z1 - z + 1, v, vol]);
        }
      }
    }
    return recs;
  }

  function recordsToText(recs) {
    var parts = new Array(recs.length);
    for (var i = 0; i < recs.length; i++) {
      var r = recs[i];
      if (r[6] >= COLOR_TAG) {
        parts[i] = 'C,' + r[0] + ',' + r[1] + ',' + r[2] + ',' + r[3] + ',' + r[4] + ',' + r[5] + ',' + (r[6] - COLOR_TAG) + ';';
      } else {
        parts[i] = 'F,' + r[0] + ',' + r[1] + ',' + r[2] + ',' + r[3] + ',' + r[4] + ',' + r[5] + ',' + r[6] + ';';
      }
    }
    return parts.join('');
  }

  function verifyTile(recs, ids, tw, th, H) {
    var cover = new Uint8Array(ids.length);
    var total = 0, i;
    for (i = 0; i < recs.length; i++) {
      var r = recs[i];
      if (r[0] < 0 || r[1] < 0 || r[2] < 0 || r[3] < 1 || r[4] < 1 || r[5] < 1) {
        return { ok: false, reason: '第 ' + (i + 1) + ' 条记录出现负坐标或零尺寸' };
      }
      if (r[0] + r[3] > tw || r[1] + r[4] > H || r[2] + r[5] > th) {
        return { ok: false, reason: '第 ' + (i + 1) + ' 条记录越出分块边界' };
      }
      for (var z = r[2]; z < r[2] + r[5]; z++) {
        for (var y = r[1]; y < r[1] + r[4]; y++) {
          for (var x = r[0]; x < r[0] + r[3]; x++) {
            var idx = (y * th + z) * tw + x;
            if (cover[idx]) return { ok: false, reason: '第 ' + (i + 1) + ' 条记录与其它记录重叠' };
            if (ids[idx] !== r[6]) return { ok: false, reason: '第 ' + (i + 1) + ' 条记录的 ID 与网格不一致' };
            cover[idx] = 1;
            total++;
          }
        }
      }
    }
    var expect = 0;
    for (i = 0; i < ids.length; i++) if (ids[i] >= 0) expect++;
    if (total !== expect) return { ok: false, reason: '展开格数 ' + total + ' ≠ 应有格数 ' + expect };
    return { ok: true, cells: total };
  }

  /* ------------------------------ 按拆分基数打包数据 ------------------------------ */

  /*
   * 将空间分块按「拆分基数（最大长方体条数/数据文件）」打包：
   *   - 单文件模式不做基数切分，所有空间分块直接写入同一文件
   *   - 分文件模式（split / master / data）：
   *       若单个空间分块本身超过 threshold，先切片为连续子块以严格遵守基数；
   *       然后顺序装包，未达基数时合并到同一数据文件，超过基数才开新文件。
   */
  function packTiles(tiles, fileMode, threshold) {
    var outTiles = [];
    var limit = Math.max(1, int(threshold, 5000));
    var doSlice = fileMode !== 'single';

    tiles.forEach(function (t) {
      if (doSlice && t.recs.length > limit) {
        for (var off = 0; off < t.recs.length; off += limit) {
          var subRecs = t.recs.slice(off, off + limit);
          var subCells = 0;
          for (var k = 0; k < subRecs.length; k++) subCells += subRecs[k][7];
          outTiles.push({
            index: outTiles.length + 1,
            ox: t.ox, oz: t.oz, w: t.w, d: t.d,
            n: subRecs.length,
            cells: subCells,
            text: recordsToText(subRecs)
          });
        }
      } else {
        outTiles.push({
          index: outTiles.length + 1,
          ox: t.ox, oz: t.oz, w: t.w, d: t.d,
          n: t.n,
          cells: t.cells,
          text: t.text
        });
      }
    });

    var batches = [];
    var cur = null;
    for (var i = 0; i < outTiles.length; i++) {
      var tile = outTiles[i];
      if (!cur || (cur.tiles.length > 0 && cur.rects + tile.n > limit)) {
        cur = { index: batches.length + 1, tiles: [], rects: 0, cells: 0 };
        batches.push(cur);
      }
      cur.tiles.push(tile);
      cur.rects += tile.n;
      cur.cells += tile.cells;
    }

    var totalBatches = batches.length;
    batches.forEach(function (b) {
      b.name = padNum(b.index, totalBatches) + '_数据.lua';
      b.tileStart = b.tiles[0].index;
      b.tileEnd = b.tiles[b.tiles.length - 1].index;
    });

    return { tiles: outTiles, batches: batches, limit: limit };
  }

  /* ------------------------------ Lua 代码生成 ------------------------------ */

  function luaTileLiteral(t) {
    return '{ ox=' + t.ox + ', oz=' + t.oz + ', w=' + t.w + ', d=' + t.d +
      ', n=' + t.n + ', cells=' + t.cells + ', data=[[' + t.text + ']] }';
  }

  /* 把若干分块写入目标 Lua 表（超过 12 块时自动包进局部加载函数，避免 Lua 常量表溢出） */
  function luaFillTable(varName, tileList, isLocal) {
    var lines = [];
    if (isLocal) {
      lines.push('local ' + varName + ' = {}');
    } else {
      lines.push(varName + ' = ' + varName + ' or {}');
    }
    var CHUNK = 12;
    if (tileList.length <= CHUNK) {
      tileList.forEach(function (t) {
        lines.push(varName + '[' + t.index + '] = ' + luaTileLiteral(t));
      });
    } else {
      var bn = 0;
      for (var i = 0; i < tileList.length; i += CHUNK) {
        bn++;
        lines.push('local function _b' + bn + '()');
        var end = Math.min(tileList.length, i + CHUNK);
        for (var j = i; j < end; j++) {
          var t = tileList[j];
          lines.push('  ' + varName + '[' + t.index + '] = ' + luaTileLiteral(t));
        }
        lines.push('end');
        lines.push('_b' + bn + '()');
      }
    }
    return lines.join('\n');
  }

  function luaHeader(opts, info, inline) {
    var modeName = BUILD_MODES[opts.buildMode] || BUILD_MODES.native;
    var placeDesc = opts.placeMode === 'fixed'
      ? '固定世界坐标 (' + opts.base.x + ',' + opts.base.y + ',' + opts.base.z + ')'
      : '玩家位置 + 偏移(' + opts.base.x + ',' + opts.base.y + ',' + opts.base.z + ')';
    var importStep = inline
      ? '--   1. 将本 .lua 文件直接导入迷你世界 2.0 开发者脚本即可（单文件免拆包）'
      : '--   1. 将 00_主控_建图.lua 与全部数据脚本（共 ' + info.dataFiles + ' 个数据文件）一起导入迷你世界 2.0 开发者脚本（顺序任意）';
    return [
      '-- =====================================================================',
      '-- 沙盒地形工作台 · 迷你世界 2.0 建图脚本（原生方块 + 667 颜色方块双模式）',
      '-- 工程     : ' + info.project,
      '-- 生成时间 : ' + info.generatedAt,
      '-- 默认模式 : ' + modeName + '（游戏内随时可用聊天命令切换）',
      '-- 范围     : X ' + info.range.x0 + '..' + info.range.x1 + ' · Y ' + info.range.y0 + '..' + info.range.y1 + ' · Z ' + info.range.z0 + '..' + info.range.z1,
      '-- 体积     : ' + info.cells + ' 格 → ' + info.rects + ' 个长方体（压缩率 ' + info.ratio + '）· 共 ' + info.tiles + ' 块',
      '-- 落点     : 工作台基准 (' + opts.origin.x + ',' + opts.origin.y + ',' + opts.origin.z + ') → ' + placeDesc,
      '--',
      '-- 使用方法：',
      importStep,
      '--   2. 站到目标位置，在聊天框输入「建图」即可按默认模式开始生成：',
      '--        建图 / 1     : 按当前默认模式开始/继续自动建图',
      '--        原生建图     : 立即切换为【原生官方方块】并开始建图',
      '--        色块建图     : 立即切换为【667 颜色方块上色】并开始建图（同 667建图）',
      '--        切材质       : 仅切换建造模式（原生方块 ⇄ 667 颜色方块）',
      '--        测色         : 在前方放置 4 块 667 颜色测试块，验证色值格式',
      '--        停 / 0       : 暂停建图（保留断点进度）',
      '--        查 / 重来 / 跳 N / 帮助',
      '--   3. 也可手持任意道具「使用」一次 = 按当前模式手动放置一块',
      '-- =====================================================================',
      ''
    ].join('\n');
  }

  function luaConfig(opts, info) {
    var lines = [];
    var useColor = opts.buildMode === 'color667';
    var usePlayer = opts.placeMode !== 'fixed';
    var hexPre = String(opts.hexPrefix).replace(/"/g, '');
    function fmtOutHex(h) { return hexPre + String(h || '#9C9C96').replace(/^#/, '').toUpperCase(); }
    lines.push('local CFG = {');
    lines.push('  USE_COLOR_BLOCK = ' + (useColor ? 'true' : 'false') + ',  -- false=原生官方方块 | true=667颜色方块上色');
    lines.push('  COLOR_BLOCK_ID  = ' + opts.colorBlockId + ',   -- 颜色方块 ID（迷你世界 2.0 上色水泥块）');
    lines.push('  HEX_PREFIX      = "' + hexPre + '",  -- 色值前缀："0x"→"0xRRGGBB"（迷你世界 2.0 默认；如需其他格式可改 "#" 或 ""）');
    lines.push('  USE_PLAYER_POS  = ' + (usePlayer ? 'true' : 'false') + ',  -- true=玩家脚下+BASE | false=固定世界坐标BASE');
    lines.push('  START_TILE      = 1,      -- 起始分块序号（断了可改这里续建）');
    lines.push('  BASE_X          = ' + opts.base.x + ',');
    lines.push('  BASE_Y          = ' + opts.base.y + ',');
    lines.push('  BASE_Z          = ' + opts.base.z + ',');
    lines.push('  OY              = ' + info.oy + ',      -- 记录里 y=0 相对工作台基准点的高度偏移');
    lines.push('  BATCH_OPS       = 120,    -- 每帧最多放置方块数（卡顿可改小如 60）');
    lines.push('  WAIT_STEP       = 0,      -- threadpool:wait(0) = 等 1 帧');
    lines.push('  TP_FRAMES       = 3,      -- 移动到相邻分块后等待帧数');
    lines.push('  FAR_TP_FRAMES   = 6,      -- 远距离传送后等待帧数');
    lines.push('  PLAYER_Y_PAD    = 12,     -- 自动模式玩家悬浮在最高点上方格数');
    lines.push('  PLAYER_Y_MAX    = 125,    -- 玩家传送高度上限');
    lines.push('  AUTO_TP         = true,   -- 自动模式是否自动将玩家传到分块上方');
    lines.push('}');
    lines.push('');

    var dataKeys = Object.keys(info.dataOf).filter(function (k) { return info.dataOf[k] !== 0; });
    if (dataKeys.length) {
      lines.push('-- 需附带 data 朝向/状态值的方块');
      lines.push('local BLOCK_DATA = {');
      dataKeys.forEach(function (k) { lines.push('  [' + k + '] = ' + info.dataOf[k] + ','); });
      lines.push('}');
    } else {
      lines.push('local BLOCK_DATA = {}');
    }
    lines.push('');

    lines.push('-- 官方真实 ID → 名称');
    lines.push('local PALETTE = {');
    Object.keys(info.palette).forEach(function (k) {
      lines.push('  [' + k + '] = "' + String(info.palette[k]).replace(/"/g, "'") + '",');
    });
    lines.push('}');
    lines.push('');

    lines.push('-- 官方真实 ID → 667 颜色方块色值（' + hexPre + 'RRGGBB）');
    lines.push('local PALETTE_HEX = {');
    Object.keys(info.paletteHex).forEach(function (k) {
      lines.push('  [' + k + '] = "' + fmtOutHex(info.paletteHex[k]) + '",');
    });
    lines.push('}');
    lines.push('');

    var c667Keys = Object.keys(info.color667 || {});
    if (c667Keys.length) {
      lines.push('-- 自定义 667 颜色方块槽位（原生模式下同样按 667 精准上色）');
      lines.push('local COLOR667 = {');
      c667Keys.forEach(function (k) {
        var item = info.color667[k];
        lines.push('  [' + k + '] = "' + fmtOutHex(item.hex) + '",  -- ' + String(item.name || '').replace(/[\r\n]/g, ' '));
      });
      lines.push('}');
    } else {
      lines.push('local COLOR667 = {}');
    }
    lines.push('');
    return lines.join('\n');
  }

  function luaBody(info, inline) {
    return [
      inline ? '-- 分块数据已内嵌于本文件的 TILES 表中' : 'SBW_TILES = SBW_TILES or {}',
      inline ? '' : 'local TILES = SBW_TILES',
      'local TOTAL = ' + info.tiles,
      '',
      'local state = {',
      '  inited = false,',
      '  index  = CFG.START_TILE,',
      '  px = 0, py = 0, pz = 0,',
      '  placed = 0,',
      '  running = false,',
      '  paused  = false,',
      '  lastPx = nil, lastPz = nil,',
      '}',
      '',
      'local function msg(text, uid)',
      '  if uid ~= nil then',
      '    Chat:sendSystemMsg("[沙盒工作台] " .. tostring(text), uid)',
      '  else',
      '    Chat:sendSystemMsg("[沙盒工作台] " .. tostring(text))',
      '  end',
      'end',
      '',
      'local function waitFrames(n)',
      '  for _ = 1, (n or 1) do',
      '    threadpool:wait(CFG.WAIT_STEP)',
      '  end',
      'end',
      '',
      'local function fmtHex(hex)',
      '  local s = tostring(hex or "0x9C9C96")',
      '  s = string.gsub(s, "^#", "")',
      '  s = string.gsub(s, "^0[xX]", "")',
      '  if not string.match(s, "^[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]$") then s = "9C9C96" end',
      '  return CFG.HEX_PREFIX .. string.upper(s)',
      'end',
      '',
      'local function modeLabel()',
      '  if CFG.USE_COLOR_BLOCK then',
      '    return tostring(CFG.COLOR_BLOCK_ID) .. "颜色方块(" .. CFG.HEX_PREFIX .. "RRGGBB)"',
      '  end',
      '  return "原生官方方块"',
      'end',
      '',
      'local function countLoaded()',
      '  local c = 0',
      '  for i = 1, TOTAL do',
      '    if TILES[i] ~= nil then c = c + 1 end',
      '  end',
      '  return c',
      'end',
      '',
      'local function getPlayerPos(uid)',
      '  local ok, px, py, pz',
      '  if Player and Player.getPosition then',
      '    ok, px, py, pz = Player:getPosition(uid)',
      '  end',
      '  if (ok ~= 0 or px == nil) and Actor and Actor.getPosition then',
      '    ok, px, py, pz = Actor:getPosition(uid)',
      '  end',
      '  if ok ~= 0 or px == nil then return nil end',
      '  return math.floor(px), math.floor(py), math.floor(pz)',
      'end',
      '',
      'local function initOrigin(uid)',
      '  if state.inited then return true end',
      '  if not CFG.USE_PLAYER_POS then',
      '    state.px, state.py, state.pz = 0, 0, 0',
      '    state.inited = true',
      '    msg("固定落点 (" .. CFG.BASE_X .. ", " .. CFG.BASE_Y .. ", " .. CFG.BASE_Z .. ") · 模式：" .. modeLabel(), uid)',
      '    return true',
      '  end',
      '  local px, py, pz = getPlayerPos(uid)',
      '  if px == nil then',
      '    msg("取不到玩家位置，无法记录原点", uid)',
      '    return false',
      '  end',
      '  state.px, state.py, state.pz = px, py, pz',
      '  state.inited = true',
      '  msg("原点已记录 (" .. (px + CFG.BASE_X) .. ", " .. (py + CFG.BASE_Y) .. ", " .. (pz + CFG.BASE_Z) .. ") · 模式：" .. modeLabel(), uid)',
      '  return true',
      'end',
      '',
      'local function originX()',
      '  if CFG.USE_PLAYER_POS and state.inited then return state.px + CFG.BASE_X end',
      '  return CFG.BASE_X',
      'end',
      'local function originY()',
      '  if CFG.USE_PLAYER_POS and state.inited then return state.py + CFG.BASE_Y end',
      '  return CFG.BASE_Y',
      'end',
      'local function originZ()',
      '  if CFG.USE_PLAYER_POS and state.inited then return state.pz + CFG.BASE_Z end',
      '  return CFG.BASE_Z',
      'end',
      '',
      'local function maxYOf(t)',
      '  local m = 0',
      '  for _, _, ry, _, _, rsy in string.gmatch(t.data, "([FC]),(%d+),(%d+),(%d+),(%d+),(%d+),(%d+),(%d+);") do',
      '    local top = tonumber(ry) + tonumber(rsy)',
      '    if top > m then m = top end',
      '  end',
      '  return m',
      'end',
      '',
      '-- 放置一个分块：F 记录按 CFG.USE_COLOR_BLOCK 走原生或 667 色块；C 记录恒按 667 自定义颜色上色',
      'local function placeTile(t, tick)',
      '  local bx = originX() + (t.ox or 0)',
      '  local by = originY() + CFG.OY',
      '  local bz = originZ() + (t.oz or 0)',
      '  local placed = 0',
      '  local useColor = CFG.USE_COLOR_BLOCK',
      '  local colorId = CFG.COLOR_BLOCK_ID',
      '  for kind, rx, ry, rz, rsx, rsy, rsz, rid in string.gmatch(t.data, "([FC]),(%d+),(%d+),(%d+),(%d+),(%d+),(%d+),(%d+);") do',
      '    local x, y, z = tonumber(rx), tonumber(ry), tonumber(rz)',
      '    local sx, sy, sz = tonumber(rsx), tonumber(rsy), tonumber(rsz)',
      '    local id = tonumber(rid)',
      '    if kind == "C" then',
      '      local hex = fmtHex(COLOR667[id] or "0x9C9C96")',
      '      for dx = 0, sx - 1 do',
      '        for dz = 0, sz - 1 do',
      '          for dy = 0, sy - 1 do',
      '            Block:replaceBlock(colorId, bx + x + dx, by + y + dy, bz + z + dz, 0, hex)',
      '            placed = placed + 1',
      '            if tick and not tick() then return placed, false end',
      '          end',
      '        end',
      '      end',
      '    elseif useColor and id ~= 0 then',
      '      local hex = fmtHex(PALETTE_HEX[id] or "0x9C9C96")',
      '      for dx = 0, sx - 1 do',
      '        for dz = 0, sz - 1 do',
      '          for dy = 0, sy - 1 do',
      '            Block:replaceBlock(colorId, bx + x + dx, by + y + dy, bz + z + dz, 0, hex)',
      '            placed = placed + 1',
      '            if tick and not tick() then return placed, false end',
      '          end',
      '        end',
      '      end',
      '    else',
      '      local data = BLOCK_DATA[id] or 0',
      '      for dx = 0, sx - 1 do',
      '        for dz = 0, sz - 1 do',
      '          for dy = 0, sy - 1 do',
      '            Block:setBlockAll(bx + x + dx, by + y + dy, bz + z + dz, id, data)',
      '            placed = placed + 1',
      '            if tick and not tick() then return placed, false end',
      '          end',
      '        end',
      '      end',
      '    end',
      '  end',
      '  return placed, true',
      'end',
      '',
      'local function movePlayerTo(uid, t)',
      '  if not CFG.AUTO_TP then return end',
      '  local px = originX() + (t.ox or 0) + math.floor((t.w or 0) / 2)',
      '  local pz = originZ() + (t.oz or 0) + math.floor((t.d or 0) / 2)',
      '  local py = originY() + CFG.OY + maxYOf(t) + CFG.PLAYER_Y_PAD',
      '  if py > CFG.PLAYER_Y_MAX then py = CFG.PLAYER_Y_MAX end',
      '  local far = true',
      '  if state.lastPx and state.lastPz then',
      '    if math.abs(px - state.lastPx) <= 64 and math.abs(pz - state.lastPz) <= 64 then far = false end',
      '  end',
      '  if far then',
      '    Player:reviveToPos(uid, px, py, pz)',
      '    waitFrames(CFG.FAR_TP_FRAMES)',
      '    Player:setPosition(uid, px, py, pz)',
      '  else',
      '    Player:setPosition(uid, px, py, pz)',
      '    waitFrames(CFG.TP_FRAMES)',
      '  end',
      '  state.lastPx, state.lastPz = px, pz',
      'end',
      '',
      '-- 手持道具使用一次 = 按当前模式放置一块',
      'local function onUseItem(event)',
      '  local uid = event.eventobjid',
      '  if state.running then',
      '    msg("自动建图进行中，输入 停 可暂停", uid)',
      '    return',
      '  end',
      '  if countLoaded() == 0 then',
      '    msg("未检测到数据脚本，请确认数据 .lua 已一并导入", uid)',
      '    return',
      '  end',
      '  if not initOrigin(uid) then return end',
      '  local t = TILES[state.index]',
      '  if t == nil then',
      '    msg("已全部放完（" .. TOTAL .. " 块）。输入 重来 或 原生建图 / 色块建图 可重新生成", uid)',
      '    return',
      '  end',
      '  local n = placeTile(t, nil)',
      '  state.placed = state.placed + n',
      '  msg(string.format("[%s] 第 %d/%d 块完成，本块 %d 格，累计 %d 格", modeLabel(), state.index, TOTAL, n, state.placed), uid)',
      '  state.index = state.index + 1',
      'end',
      '',
      '-- 聊天命令自动连续建图',
      'local function runAuto(uid)',
      '  if state.running then',
      '    msg("正在建图中（" .. state.index .. "/" .. TOTAL .. "），输入 停 可暂停", uid)',
      '    return',
      '  end',
      '  local loaded = countLoaded()',
      '  if TOTAL == 0 or loaded == 0 then',
      '    msg("未检测到数据，请确认数据脚本已导入迷你世界 2.0", uid)',
      '    return',
      '  end',
      '  if loaded < TOTAL then',
      '    msg("提醒：当前仅载入 " .. loaded .. "/" .. TOTAL .. " 块数据，缺失分块将被跳过", uid)',
      '  end',
      '  if state.index > TOTAL then',
      '    msg("已全部建图完成。输入 重来 可清空进度，或输入 原生建图 / 色块建图 切换模式重建", uid)',
      '    return',
      '  end',
      '  if not initOrigin(uid) then return end',
      '  state.running = true',
      '  state.paused = false',
      '  msg("开始建图【" .. modeLabel() .. "】共 " .. TOTAL .. " 块，从第 " .. state.index .. " 块开始", uid)',
      '  local ops = 0',
      '  local function tick()',
      '    ops = ops + 1',
      '    if ops >= CFG.BATCH_OPS then',
      '      ops = 0',
      '      waitFrames(1)',
      '      if state.paused then return false end',
      '    end',
      '    return true',
      '  end',
      '  while state.index <= TOTAL do',
      '    if state.paused then break end',
      '    local t = TILES[state.index]',
      '    if t then',
      '      movePlayerTo(uid, t)',
      '      if state.paused then break end',
      '      local n, ok = placeTile(t, tick)',
      '      state.placed = state.placed + n',
      '      if not ok then break end',
      '      msg(string.format("第 %d/%d 块完成 · 本块 %d 格 · 累计 %d 格", state.index, TOTAL, n, state.placed), uid)',
      '    end',
      '    state.index = state.index + 1',
      '    waitFrames(1)',
      '  end',
      '  state.running = false',
      '  if state.paused then',
      '    msg("已暂停于第 " .. state.index .. "/" .. TOTAL .. " 块，输入 建图 继续", uid)',
      '  else',
      '    msg("全部建图完成【" .. modeLabel() .. "】共 " .. TOTAL .. " 块，累计 " .. state.placed .. " 格", uid)',
      '  end',
      'end',
      '',
      'local function startInMode(uid, useColor)',
      '  if state.running then',
      '    msg("请先输入 停 暂停当前建图，再切换模式", uid)',
      '    return',
      '  end',
      '  CFG.USE_COLOR_BLOCK = useColor',
      '  if state.index > TOTAL then',
      '    state.index = 1',
      '    state.placed = 0',
      '    state.lastPx, state.lastPz = nil, nil',
      '  end',
      '  runAuto(uid)',
      'end',
      '',
      'local function showHelp(uid)',
      '  msg("默认模式：" .. modeLabel() .. " | 命令：建图(1) · 原生建图 · 色块建图(667) · 切材质 · 测色 · 停(0) · 查 · 重来 · 跳 N", uid)',
      'end',
      '',
      'local function onChat(event)',
      '  local uid = event.eventobjid',
      '  local cmd = string.gsub(event.content or "", "^%s*(.-)%s*$", "%1")',
      '  local low = string.lower(cmd)',
      '  if cmd == "建图" or cmd == "1" or cmd == "开始" or cmd == "续" or low == "go" then',
      '    runAuto(uid)',
      '  elseif cmd == "原生建图" or cmd == "原生" or cmd == "方块建图" then',
      '    startInMode(uid, false)',
      '  elseif cmd == "色块建图" or cmd == "667建图" or cmd == "颜色建图" or cmd == "667" then',
      '    startInMode(uid, true)',
      '  elseif cmd == "切材质" or cmd == "切模式" then',
      '    CFG.USE_COLOR_BLOCK = not CFG.USE_COLOR_BLOCK',
      '    msg("已切换建造模式为：" .. modeLabel() .. "（输入 建图 开始生成）", uid)',
      '  elseif cmd == "测色" then',
      '    local px, py, pz = getPlayerPos(uid)',
      '    if px == nil then msg("取不到玩家位置", uid); return end',
      '    Block:replaceBlock(CFG.COLOR_BLOCK_ID, px + 2, py, pz, 0, fmtHex("0x2A7294"))',
      '    Block:replaceBlock(CFG.COLOR_BLOCK_ID, px + 3, py, pz, 0, fmtHex("0x6F8F4A"))',
      '    Block:replaceBlock(CFG.COLOR_BLOCK_ID, px + 4, py, pz, 0, fmtHex("0xE8581C"))',
      '    Block:replaceBlock(CFG.COLOR_BLOCK_ID, px + 5, py, pz, 0, fmtHex("0xEEF3F7"))',
      '    msg("已在前方放置 4 块 667 颜色测试块（蓝/绿/橙/白），色值格式：" .. fmtHex("0x2A7294"), uid)',
      '  elseif cmd == "停" or cmd == "0" or cmd == "暂停" or low == "stop" then',
      '    if state.running then',
      '      state.paused = true',
      '      msg("正在暂停…", uid)',
      '    else',
      '      msg("当前没有在建图", uid)',
      '    end',
      '  elseif cmd == "查" or low == "st" then',
      '    local st = state.running and "运行中" or (state.paused and "已暂停" or "待命")',
      '    msg("状态：" .. st .. " · 模式：" .. modeLabel() .. " · 进度：" .. state.index .. "/" .. TOTAL .. " · 数据：" .. countLoaded() .. "/" .. TOTAL .. " · 已放 " .. state.placed .. " 格", uid)',
      '  elseif cmd == "重来" or low == "reset" then',
      '    state.paused = true',
      '    state.inited = false',
      '    state.index = 1',
      '    state.placed = 0',
      '    state.lastPx, state.lastPz = nil, nil',
      '    msg("已重置进度与原点，输入 建图 重新开始", uid)',
      '  elseif cmd == "帮助" or low == "help" then',
      '    showHelp(uid)',
      '  else',
      '    local n = string.match(cmd, "^跳%s*(%d+)$")',
      '    if n then',
      '      local idx = tonumber(n)',
      '      if idx and idx >= 1 and idx <= TOTAL then',
      '        state.paused = true',
      '        state.index = idx',
      '        state.lastPx, state.lastPz = nil, nil',
      '        waitFrames(2)',
      '        runAuto(uid)',
      '      else',
      '        msg("分块范围：跳 1 ~ 跳 " .. TOTAL, uid)',
      '      end',
      '    end',
      '  end',
      'end',
      '',
      'ScriptSupportEvent:registerEvent([=[Player.UseItem]=], onUseItem)',
      'ScriptSupportEvent:registerEvent([=[Player.NewInputContent]=], onChat)',
      'ScriptSupportEvent:registerEvent([=[Game.Start]=], function()',
      '  showHelp(nil)',
      'end)',
      ''
    ].join('\n');
  }

  function luaDataBatchFile(batch, totalBatches, totalTiles, project) {
    return [
      '-- 沙盒地形工作台 · 建图数据卷 ' + batch.index + '/' + totalBatches + '（工程：' + project + '）',
      '-- 包含第 ' + batch.tileStart + ' ~ ' + batch.tileEnd + ' 块（共 ' + batch.tiles.length + ' 块 / ' + batch.rects + ' 条长方体 / ' + batch.cells + ' 格，全图共 ' + totalTiles + ' 块）',
      '-- 与 00_主控_建图.lua 一起导入迷你世界 2.0 开发者脚本即可，加载顺序任意',
      luaFillTable('SBW_TILES', batch.tiles, false),
      ''
    ].join('\n');
  }

  /* ------------------------------ 工具 ------------------------------ */

  function stamp(d) {
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '_' +
      pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
  }

  function parseCsv(text) {
    var s = String(text).replace(/^\ufeff/, '');
    var rows = [], row = [], field = '', i = 0, inQ = false;
    while (i < s.length) {
      var ch = s[i];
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
    return rows.filter(function (r) { return r.length && !(r.length === 1 && r[0].trim() === ''); });
  }

  function normRealId(v) { return SBW.Blocks.normRealId(v); }
  function normRealData(v) { return SBW.Blocks.normRealData(v); }
  function mappingStatus() { return SBW.Blocks.mappingStatus(); }

  /* --------------------------------- 主流程 --------------------------------- */

  function generate(patch) {
    var opts = merge(defaults(), patch);
    var World = SBW.World, B = SBW.Blocks;
    var warnings = [];
    var T = Math.max(8, Math.min(256, int(opts.tile, 64)));

    if (!SCOPES[opts.scope]) opts.scope = 'modified';
    if (!BUILD_MODES[opts.buildMode]) opts.buildMode = 'native';
    if (!FILE_MODES[opts.fileMode]) opts.fileMode = 'single';
    if (!PLACE_MODES[opts.placeMode]) opts.placeMode = 'player';

    opts.splitThreshold = Math.max(1, int(opts.splitThreshold, 5000));
    opts.colorBlockId = Math.max(1, int(opts.colorBlockId, 667));
    opts.hexPrefix = typeof opts.hexPrefix === 'string' ? opts.hexPrefix : '0x';
    var defOrigin = (World && World.origin) ? World.origin : W.ORIGIN;
    opts.origin = {
      x: int(opts.origin && opts.origin.x, defOrigin.x),
      y: int(opts.origin && opts.origin.y, defOrigin.y),
      z: int(opts.origin && opts.origin.z, defOrigin.z)
    };
    opts.base = {
      x: int(opts.base && opts.base.x, 0),
      y: int(opts.base && opts.base.y, 0),
      z: int(opts.base && opts.base.z, 0)
    };
    opts.clearId = Math.max(0, int(opts.clearId, 0));
    opts.gameYMax = int(opts.gameYMax, 255);
    if (opts.exportCleared) {
      warnings.push('已开启导出挖空格：被挖空的格子将按 ID ' + opts.clearId + ' 覆盖。');
    }

    /* ---- 范围 ---- */
    var mb = modifiedBounds();
    var range;
    if (opts.range === 'manual') {
      var x0 = int(opts.x0, 0), x1 = int(opts.x1, 0), z0 = int(opts.z0, 0), z1 = int(opts.z1, 0);
      if (x0 > x1) { var t = x0; x0 = x1; x1 = t; }
      if (z0 > z1) { var t2 = z0; z0 = z1; z1 = t2; }
      range = { x0: x0, x1: x1, z0: z0, z1: z1 };
    } else if (mb) {
      range = { x0: mb.x0, x1: mb.x1, z0: mb.z0, z1: mb.z1 };
    } else {
      range = { x0: opts.origin.x, x1: opts.origin.x, z0: opts.origin.z, z1: opts.origin.z };
      warnings.push('世界里没有任何改动，导出范围退化为基准点一格。');
    }

    var yLo, yHi;
    if (opts.yRange === 'manual') {
      yLo = Math.max(YMIN, Math.min(YMAX, int(opts.yMin, YMIN)));
      yHi = Math.max(YMIN, Math.min(YMAX, int(opts.yMax, YMAX)));
      if (yLo > yHi) { var t3 = yLo; yLo = yHi; yHi = t3; }
    } else if (opts.yRange === 'anchor') {
      yLo = Math.max(YMIN, Math.min(YMAX, opts.origin.y));
      yHi = Math.max(yLo, mb ? mb.y1 : yLo);
    } else if (opts.scope === 'modified') {
      yLo = mb ? mb.y0 : opts.origin.y;
      yHi = mb ? mb.y1 : Math.max(World.defaultTopY, opts.origin.y);
    } else {
      yLo = YMIN;
      yHi = Math.max(World.defaultTopY, mb ? mb.y1 : World.defaultTopY);
    }

    var res = buildResolver();

    /* ---- 逐块填充 + 长方体压缩 + 反向校验 ---- */
    var rawTiles = [];
    var usedGlobal = Object.create(null);
    var seenGlobal = Object.create(null);
    var totalCells = 0, totalRects = 0;
    var verify = { ok: true, reason: '' };
    var tx, tz;
    var MAX_TILES = 4000;

    var tileKeys = [];
    if (opts.scope === 'modified' && opts.range === 'auto') {
      var seenTile = Object.create(null);
      World.chunks.forEach(function (ch) {
        if (!ch.data || ch.modCount <= 0) return;
        var cx0 = ch.cx * CS, cz0 = ch.cz * CS;
        var ta = Math.floor(cx0 / T), tb = Math.floor((cx0 + CS - 1) / T);
        var tc = Math.floor(cz0 / T), td = Math.floor((cz0 + CS - 1) / T);
        for (var a = ta; a <= tb; a++) {
          for (var b = tc; b <= td; b++) {
            var k = a + ',' + b;
            if (!seenTile[k]) { seenTile[k] = 1; tileKeys.push([a, b]); }
          }
        }
      });
      tileKeys.sort(function (p, q) { return p[1] - q[1] || p[0] - q[0]; });
    } else {
      var txStart = Math.floor(range.x0 / T), txEnd = Math.floor(range.x1 / T);
      var tzStart = Math.floor(range.z0 / T), tzEnd = Math.floor(range.z1 / T);
      var tileTotal = (txEnd - txStart + 1) * (tzEnd - tzStart + 1);
      if (tileTotal > MAX_TILES) {
        return {
          ok: false, files: [], report: null,
          error: '分块数 ' + tileTotal + ' 过多（超过 ' + MAX_TILES + '）。请缩小手动范围，或改用「仅改动」模式。'
        };
      }
      for (tz = tzStart; tz <= tzEnd; tz++) {
        for (tx = txStart; tx <= txEnd; tx++) tileKeys.push([tx, tz]);
      }
    }
    if (tileKeys.length > MAX_TILES) {
      return {
        ok: false, files: [], report: null,
        error: '有改动的分块共 ' + tileKeys.length + ' 个，超过 ' + MAX_TILES + ' 上限；请改用手动范围分批导出。'
      };
    }

    var ax0 = 1e9, ax1 = -1e9, az0 = 1e9, az1 = -1e9;
    for (var ti = 0; ti < tileKeys.length; ti++) {
      tx = tileKeys[ti][0];
      tz = tileKeys[ti][1];
      var tx0 = Math.max(range.x0, tx * T), tx1 = Math.min(range.x1, tx * T + T - 1);
      var tz0 = Math.max(range.z0, tz * T), tz1 = Math.min(range.z1, tz * T + T - 1);
      var tw = tx1 - tx0 + 1, th = tz1 - tz0 + 1;
      if (tw <= 0 || th <= 0) continue;

      var filled = fillTile(opts, res, tx0, tz0, tw, th, yLo, yHi);
      for (var sid in filled.seen) seenGlobal[sid] = (seenGlobal[sid] || 0) + filled.seen[sid];
      if (!filled.cells) continue;

      var recs = compress(filled.ids, tw, th, filled.H);
      var v = verifyTile(recs, filled.ids, tw, th, filled.H);
      if (!v.ok) { verify = { ok: false, reason: '分块 (' + tx + ',' + tz + ')：' + v.reason }; break; }
      if (v.cells !== filled.cells) {
        verify = { ok: false, reason: '分块 (' + tx + ',' + tz + ')：格数不一致 ' + v.cells + ' / ' + filled.cells };
        break;
      }

      var rects = recs.length, vol = 0;
      for (var i = 0; i < recs.length; i++) vol += recs[i][7];
      totalRects += rects;
      totalCells += vol;

      for (var cid in filled.used) usedGlobal[cid] = (usedGlobal[cid] || 0) + filled.used[cid];

      if (tx0 < ax0) ax0 = tx0;
      if (tx1 > ax1) ax1 = tx1;
      if (tz0 < az0) az0 = tz0;
      if (tz1 > az1) az1 = tz1;

      rawTiles.push({
        ox: tx0 - opts.origin.x,
        oz: tz0 - opts.origin.z,
        w: tw,
        d: th,
        n: rects,
        cells: vol,
        text: recordsToText(recs),
        recs: recs
      });
    }

    if (rawTiles.length) range = { x0: ax0, x1: ax1, z0: az0, z1: az1 };

    /* ---- 按拆分基数打包分块 ---- */
    var packed = packTiles(rawTiles, opts.fileMode, opts.splitThreshold);
    var tiles = packed.tiles;
    var batches = packed.batches;

    /* ---- 用到的官方方块统计（按数量降序，供界面直接展示） ---- */
    var usedTypes = [];
    Object.keys(seenGlobal).forEach(function (cid) {
      var bt = B.byId[cid];
      if (!bt) return;
      usedTypes.push({
        classId: bt.classId,
        key: bt.key,
        name: bt.name,
        category: bt.category || '',
        color: normHex(bt.color),
        customColor667: bt.customColor667 || null,
        realId: Number(bt.realId),
        realData: bt.realData == null ? 0 : Number(bt.realData),
        count: seenGlobal[cid],
        exported: usedGlobal[cid] || 0
      });
    });
    usedTypes.sort(function (a, b) { return b.count - a.count || a.realId - b.realId; });

    /* ---- 游戏内 Y 范围估算 ---- */
    var baseYRef = opts.placeMode === 'fixed' ? opts.base.y : (W.ORIGIN.y + opts.base.y);
    var gyMin = baseYRef + (yLo - opts.origin.y);
    var gyMax = baseYRef + (yHi - opts.origin.y);
    var gameY = { min: gyMin, max: gyMax, warn: gyMin < 0 || gyMax > opts.gameYMax };
    if (gyMin < 0) warnings.push('预计游戏内最低 Y = ' + gyMin + '（低于 0 的方块无法放置），建议调高偏移 BASE_Y 或 Y 下限。');
    if (gyMax > opts.gameYMax) warnings.push('预计游戏内最高 Y = ' + gyMax + '（超出上限 ' + opts.gameYMax + '），请确认目标地图高度限制。');

    var singleFileName = safeProjectName(opts.project) + '_建图.lua';
    var plannedFiles = [];
    if (tiles.length) {
      if (opts.fileMode === 'single') {
        plannedFiles.push({ name: singleFileName, role: 'single', tiles: tiles.length, rects: totalRects, cells: totalCells });
      } else {
        if (opts.fileMode === 'split' || opts.fileMode === 'master') {
          plannedFiles.push({ name: '00_主控_建图.lua', role: 'master', tiles: tiles.length, rects: 0, cells: 0 });
        }
        if (opts.fileMode === 'split' || opts.fileMode === 'data') {
          batches.forEach(function (b) {
            plannedFiles.push({
              name: b.name, role: 'data',
              batchIndex: b.index, batchTotal: batches.length,
              tiles: b.tiles.length, rects: b.rects, cells: b.cells
            });
          });
        }
      }
    }

    var generatedAt = new Date();
    var report = {
      project: opts.project,
      generatedAt: generatedAt.toISOString(),
      options: JSON.parse(JSON.stringify(opts)),
      range: { x0: range.x0, x1: range.x1, z0: range.z0, z1: range.z1, y0: yLo, y1: yHi },
      oy: yLo - opts.origin.y,
      cells: totalCells,
      rects: totalRects,
      ratio: totalCells ? (Math.round(totalRects / totalCells * 1000) / 10) + '%' : '—',
      tiles: tiles.map(function (t) { return { index: t.index, ox: t.ox, oz: t.oz, w: t.w, d: t.d, n: t.n, cells: t.cells }; }),
      dataBatches: batches.map(function (b) {
        return { index: b.index, name: b.name, tileStart: b.tileStart, tileEnd: b.tileEnd, tiles: b.tiles.length, rects: b.rects, cells: b.cells };
      }),
      plannedFiles: plannedFiles,
      verify: verify,
      warnings: warnings,
      usedTypes: usedTypes,
      gameY: gameY,
      files: []
    };

    if (!verify.ok) {
      return { ok: false, files: [], report: report, error: '导出校验失败：' + verify.reason };
    }
    if (!tiles.length) {
      return { ok: false, files: [], report: report, error: '选定范围内没有可导出的方块。' };
    }
    if (opts.dryRun) {
      return { ok: true, files: [], report: report, error: null };
    }

    /* ---- 仅生成纯 .lua 脚本文件（不生成任何报告/CSV 附件） ---- */
    var info = {
      project: opts.project,
      generatedAt: report.generatedAt,
      range: report.range,
      tiles: tiles.length,
      dataFiles: batches.length,
      cells: totalCells,
      rects: totalRects,
      ratio: report.ratio,
      oy: report.oy,
      dataOf: {},
      palette: {},
      paletteHex: {},
      color667: {}
    };
    usedTypes.forEach(function (u) {
      if (u.exported > 0) {
        if (u.customColor667) {
          var slot = res.slotOfClass[u.classId];
          if (slot) info.color667[slot] = { hex: u.color, name: u.name };
        } else {
          info.palette[u.realId] = u.name;
          info.paletteHex[u.realId] = u.color;
          if (u.realData) info.dataOf[u.realId] = u.realData;
        }
      }
    });

    var files = [];
    if (opts.fileMode === 'single') {
      var singleContent = luaHeader(opts, info, true) + luaConfig(opts, info) +
        luaFillTable('TILES', tiles, true) + '\n\n' + luaBody(info, true);
      files.push({ name: singleFileName, role: 'single', content: singleContent });
    } else {
      if (opts.fileMode === 'split' || opts.fileMode === 'master') {
        var masterContent = luaHeader(opts, info, false) + luaConfig(opts, info) + luaBody(info, false);
        files.push({ name: '00_主控_建图.lua', role: 'master', content: masterContent });
      }
      if (opts.fileMode === 'split' || opts.fileMode === 'data') {
        batches.forEach(function (b) {
          files.push({
            name: b.name,
            role: 'data',
            content: luaDataBatchFile(b, batches.length, tiles.length, opts.project)
          });
        });
      }
    }

    report.files = files.map(function (f) {
      return { name: f.name, role: f.role, bytes: f.content.length };
    });

    return { ok: true, files: files, report: report, error: null };
  }

  function plan(patch) {
    var p = merge(patch || {}, { dryRun: true });
    return generate(p);
  }

  SBW.Exporter = {
    SCOPES: SCOPES,
    SCOPE_DESC: SCOPE_DESC,
    BUILD_MODES: BUILD_MODES,
    BUILD_MODE_DESC: BUILD_MODE_DESC,
    FILE_MODES: FILE_MODES,
    FILE_MODE_DESC: FILE_MODE_DESC,
    PLACE_MODES: PLACE_MODES,
    defaults: defaults,
    generate: generate,
    plan: plan,
    modifiedBounds: modifiedBounds,
    buildResolver: buildResolver,
    compress: compress,
    verifyTile: verifyTile,
    packTiles: packTiles,
    parseCsv: parseCsv,
    normRealId: normRealId,
    normRealData: normRealData,
    mappingStatus: mappingStatus,
    stamp: stamp
  };
})(window.SBW = window.SBW || {});
