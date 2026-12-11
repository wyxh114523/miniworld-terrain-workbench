/* ============================================================================
 * 沙盒地形工作台 · 编辑工具与撤销重做
 *
 * 基础：放置 / 拆除（单点·笔刷 / 盒体）/ 盒体（实心、空心、四壁、底板、顶板；填充或清空）/ 吸管
 * 搭建：造型（圆柱、球、圆锥、金字塔、斜坡、楼梯、双坡屋顶、拱门）/ 填充（连通区域）/ 替换（按类 ID）
 * 选区：三步框选 → 复制 / 剪切 / 粘贴 / 旋转 / 镜像 / 移动 / 阵列 / 替换 / 清空；测量两点距离
 * 通用：笔刷尺寸（1 / 3 / 5 / 7）、图案（棋盘 / 条纹 / 砖纹）
 *
 * 三维里的"框"用三步定：第 1 步点起点，第 2 步点对角（定底面），第 3 步上下移动鼠标定高度。
 * 高度按"对角那一格在屏幕上的位置"换算，任何视角都稳定。右键 / Esc 退一步。
 *
 * 所有编辑都走 commit()：写入世界 → 记入撤销栈 → 触发自动保存。
 * 撤销按「逆序」回放：同一次操作里既有清除又有写入（移动、阵列）时也能正确还原。
 * ========================================================================== */
(function (SBW) {
  'use strict';

  var W = SBW.CONFIG.WORLD, E = SBW.CONFIG.EDIT;

  var TOOLS = [
    { id: 'place',   name: '放置', key: 'Z', group: '基础', desc: '左键在命中面外侧放置当前方块；右键拆除。' },
    { id: 'erase',   name: '拆除', key: 'X', group: '基础', desc: '单点模式：左键拆命中的方块（笔刷生效）；盒体模式：三步框一块整体拆掉。' },
    { id: 'box',     name: '盒体', key: 'C', group: '基础', desc: '三步：点起点 → 点对角 → 上下移动定高度再点一下。按模式填充或清空。' },
    { id: 'pick',    name: '吸管', key: 'V', group: '基础', desc: '点击方块，把它设为当前方块。' },
    { id: 'shape',   name: '造型', key: 'R', group: '搭建', desc: '三步定包围盒（起点 → 对角 → 高度），生成圆柱 / 球 / 斜坡 / 楼梯等造型。' },
    { id: 'fill',    name: '填充', key: 'U', group: '搭建', desc: '点击一个方块，把与它连通的同类方块全部换成当前方块。' },
    { id: 'replace', name: '替换', key: 'I', group: '搭建', desc: '点击一个方块，把范围内同类 ID 的方块全部换成当前方块（有选区只换选区）。' },
    { id: 'select',  name: '选区', key: 'O', group: '选区', desc: '三步框选（起点 → 对角 → 高度），之后可复制 / 剪切 / 粘贴 / 旋转 / 镜像 / 阵列。' },
    { id: 'measure', name: '测量', key: 'L', group: '选区', desc: '两次点击量出两点间的距离与各轴差值。' },
    { id: 'anchor',  name: '基准点', key: 'K', group: '选区', desc: '点击方块将此处重定为新基准点 (0, y, 0)，并可在基准平面及以上生成地形。' }
  ];

  var TOOL_GROUPS = ['基础', '搭建', '选区'];

  var BOX_MODES = [
    { id: 'solid',  name: '实心' },
    { id: 'hollow', name: '空心' },
    { id: 'wall',   name: '四壁' },
    { id: 'floor',  name: '底板' },
    { id: 'roof',   name: '顶板' }
  ];

  var BRUSHES = [1, 3, 5, 7];
  var PATTERNS = [
    { id: 'none',    name: '无' },
    { id: 'checker', name: '棋盘' },
    { id: 'stripe',  name: '条纹' },
    { id: 'brick',   name: '砖纹' }
  ];

  var FILL_MAX = 20000;
  var REPLACE_MAX = 200000;

  /* ------------------------------ 撤销 / 重做 ------------------------------ */

  var History = {
    undoStack: [],
    redoStack: [],
    total: 0,               // 撤销栈里的改动条数
    MAX_TOTAL: 4000000,
    onChange: null,         // function () 历史变化回调

    _notify: function () { if (this.onChange) this.onChange(); },

    push: function (changes, label) {
      this.undoStack.push({ changes: changes, label: label || '', at: Date.now() });
      this.total += changes.length;
      this.redoStack.length = 0;
      while (this.undoStack.length > E.UNDO_LIMIT || (this.total > this.MAX_TOTAL && this.undoStack.length > 1)) {
        var old = this.undoStack.shift();
        this.total -= old.changes.length;
      }
      this._notify();
    },

    canUndo: function () { return this.undoStack.length > 0; },
    canRedo: function () { return this.redoStack.length > 0; },

    peekUndo: function () { return this.undoStack.length ? this.undoStack[this.undoStack.length - 1] : null; },
    peekRedo: function () { return this.redoStack.length ? this.redoStack[this.redoStack.length - 1] : null; },

    undo: function (silent) {
      var op = this.undoStack.pop();
      if (!op) return null;
      /* 逆序回放：同一次操作里「先清除、后写入」的重叠格子才能正确还原 */
      var list = new Array(op.changes.length);
      for (var i = 0; i < op.changes.length; i++) {
        var c = op.changes[op.changes.length - 1 - i];
        list[i] = { x: c.x, y: c.y, z: c.z, id: c.before };
      }
      SBW.World.apply(list);
      this.total -= op.changes.length;
      this.redoStack.push(op);
      if (!silent) this._notify();
      return op;
    },

    redo: function (silent) {
      var op = this.redoStack.pop();
      if (!op) return null;
      var list = new Array(op.changes.length);
      for (var i = 0; i < op.changes.length; i++) {
        var c = op.changes[i];
        list[i] = { x: c.x, y: c.y, z: c.z, id: c.after };
      }
      SBW.World.apply(list);
      this.total += op.changes.length;
      this.undoStack.push(op);
      if (!silent) this._notify();
      return op;
    },

    /* Photoshop 风格历史记录直跳：targetCount 为目标已执行步数（0 = 回到最初） */
    jumpTo: function (targetCount) {
      var cur = this.undoStack.length;
      var max = cur + this.redoStack.length;
      targetCount = Math.max(0, Math.min(max, Math.round(targetCount)));
      if (targetCount === cur) return 0;
      var steps = 0;
      while (this.undoStack.length > targetCount) { this.undo(true); steps++; }
      while (this.undoStack.length < targetCount) { this.redo(true); steps++; }
      if (SBW.App) SBW.App.markDirty();
      this._notify();
      return steps;
    },

    clear: function () {
      this.undoStack.length = 0;
      this.redoStack.length = 0;
      this.total = 0;
      this._notify();
    },

    /* 重定基准点后同步平移历史记录坐标，保证撤销/重做依然精确 */
    shiftXZ: function (dx, dz) {
      if (!dx && !dz) return;
      function shiftList(stack) {
        for (var i = 0; i < stack.length; i++) {
          var ch = stack[i].changes;
          for (var j = 0; j < ch.length; j++) {
            ch[j].x += dx;
            ch[j].z += dz;
          }
        }
      }
      shiftList(this.undoStack);
      shiftList(this.redoStack);
    }
  };

  /* --------------------------------- 工具 --------------------------------- */

  var Tools = {
    TOOLS: TOOLS,
    TOOL_GROUPS: TOOL_GROUPS,
    BOX_MODES: BOX_MODES,
    BRUSHES: BRUSHES,
    PATTERNS: PATTERNS,

    tool: 'place',
    blockId: 5,
    blockId2: 6,            // 图案用的第二种方块
    boxMode: 'solid',
    boxAction: 'fill',      // fill | clear
    boxAnchor: null,        // { x, y, z }：三步定盒的第 1 步（起点）
    boxCorner: null,        // { x, y, z }：三步定盒的第 2 步（对角）
    eraseMode: 'point',     // 拆除工具：point 单点 / 笔刷，box 盒体拆除
    boxHeightAdj: 0,        // 第 3 步用滚轮 / 方向键微调出来的高度偏移
    paintMode: false,       // 连铺：开着时左键拖动连续放置 / 拆除（Alt+拖动随时可用）
    _lastPaint: null,       // 连铺时上一格，避免同一格反复提交
    mirror: { x: false, z: false, ax: 0, az: 0 },   // 对称搭建：沿 X / Z 镜像，镜像面位置
    hover: null,            // 拾取命中
    place: null,            // 预计放置格
    boxPreview: null,       // { min, max }
    sliceY: null,           // 剖切高度（null = 不剖切）
    onChange: null,         // function () 工具 / 当前方块变化
    onToast: null,          // function (msg, kind)
    onMirror: null,         // function () 对称设置变化

    /* 造型 */
    shape: 'cylinder',
    shapeAxis: 'y',
    shapeDir: '+x',
    shapeHollow: false,

    /* 笔刷与图案 */
    brush: 1,
    pattern: 'none',

    /* 选区与剪贴板 */
    sel: null,              // { min, max }
    clip: null,             // { cells: [{x,y,z,id}]（相对坐标）, sx, sy, sz }
    pasting: false,
    measure: null,          // { a, b }

    /* 表层与底层基岩保护 */
    SURFACE_Y: W.SURFACE_Y != null ? W.SURFACE_Y : 6,
    protectSurface: W.PROTECT_SURFACE !== false,

    /* 基准点与地形生成参数 */
    anchorClickMode: 'above',  // above = 命中面外侧（如草块上方 Y=7）；cell = 命中方块本身
    terrainStyle: 'hills',     // flat | hills | mountain | terrace
    terrainRadius: 16,
    terrainHeight: 8,
    _terrainSeed: 101,

    /* 保护判定：Y=0 永不可破坏；表层保护开启时 Y<=6 不可破坏；Y>6 的基岩块可自由破坏 */
    isProtected: function (y) {
      if (W.PROTECT_BEDROCK && y === W.Y_MIN) return true;
      if (this.protectSurface && y <= this.SURFACE_Y) return true;
      return false;
    },

    setProtectSurface: function (on) {
      this.protectSurface = !!on;
      if (this.onChange) this.onChange();
    },

    _warnProtected: function (bY0, bSurf) {
      if (bSurf) {
        this._toast('表层受保护（Y ≤ ' + this.SURFACE_Y + ' 不可破坏），已跳过 ' + bSurf + ' 格；关闭「锁表层」可解锁', 'warn');
      } else if (bY0) {
        this._toast('Y = 0 底层基岩受保护，已跳过 ' + bY0 + ' 格', 'warn');
      }
    },

    _toast: function (msg, kind) { if (this.onToast) this.onToast(msg, kind); },

    setTool: function (t) {
      if (!TOOLS.some(function (x) { return x.id === t; })) return;
      this.tool = t;
      this.boxAnchor = null;
      this.boxCorner = null;
      this.boxHeightAdj = 0;
      this.pasting = false;
      if (this.onChange) this.onChange();
    },

    /* ------------------------------ 对称搭建 ------------------------------ */

    setMirror: function (onX, onZ, ax, az) {
      var m = this.mirror;
      m.x = !!onX; m.z = !!onZ;
      if (Number.isInteger(ax)) m.ax = ax;
      if (Number.isInteger(az)) m.az = az;
      if (SBW.Renderer) SBW.Renderer.setMirror(m.x, m.z, m.ax, m.az);
      if (this.onMirror) this.onMirror();
    },

    /* 把改动列表按镜像面展开；镜像格的「改动前」从世界现读，保证撤销正确 */
    _withMirror: function (changes, skip) {
      var m = this.mirror;
      if (skip || (!m.x && !m.z)) return changes;
      var world = SBW.World, out = [], seen = Object.create(null);
      function add(c) {
        var k = c.x + ',' + c.y + ',' + c.z;
        if (seen[k]) return;
        seen[k] = 1;
        out.push(c);
      }
      function twin(c, fx, fz) {
        var x = fx ? (2 * m.ax - 1 - c.x) : c.x;
        var z = fz ? (2 * m.az - 1 - c.z) : c.z;
        if (!world.isValidCell(x, c.y, z)) return null;
        var before = world.getBlock(x, c.y, z);
        if (before === c.after) return null;
        return { x: x, y: c.y, z: z, before: before, after: c.after };
      }
      for (var i = 0; i < changes.length; i++) {
        var c = changes[i];
        add(c);
        var t;
        if (m.x && (t = twin(c, true, false))) add(t);
        if (m.z && (t = twin(c, false, true))) add(t);
        if (m.x && m.z && (t = twin(c, true, true))) add(t);
      }
      return out;
    },

    /* ------------------------------ 连铺 ------------------------------ */

    paintable: function () {
      return this.tool === 'place' || (this.tool === 'erase' && this.eraseMode === 'point');
    },

    beginStroke: function () {
      this._lastPaint = null;
      this._stroke = 0;
      this._inStroke = true;
      this._strokeChanges = [];
      this._strokeLabel = '';
    },

    /* 拖动过程中每经过一格就落一次；同一格不重复提交 */
    paintAt: function (hit) {
      if (!this.paintable() || !hit) return false;
      var p = this.tool === 'place'
        ? { x: hit.x + hit.nx, y: hit.y + hit.ny, z: hit.z + hit.nz }
        : { x: hit.x, y: hit.y, z: hit.z };
      var key = p.x + ',' + p.y + ',' + p.z;
      if (key === this._lastPaint) return false;
      this._lastPaint = key;
      this.primary(hit, false);
      this._stroke = (this._stroke || 0) + 1;
      return true;
    },

    /* 结束一笔连铺：把整笔拖动合并成单条撤销记录（一次 Ctrl+Z 撤销整笔） */
    endStroke: function () {
      var n = this._stroke || 0;
      var ch = this._strokeChanges;
      var lbl = this._strokeLabel;
      this._inStroke = false;
      this._strokeChanges = null;
      this._strokeLabel = '';
      this._lastPaint = null;
      this._stroke = 0;
      if (ch && ch.length) {
        History.push(ch, n > 1 ? ('连铺' + (lbl || '')) : (lbl || '放置'));
      }
      return n;
    },

    /* 第 3 步微调高度：滚轮或 ↑ / ↓ */
    nudgeBoxHeight: function (d) {
      if (!this.isBoxTool() || !this.boxAnchor || !this.boxCorner) return false;
      this.boxHeightAdj = Math.max(-255, Math.min(255, this.boxHeightAdj + d));
      return true;
    },

    setBlock: function (id) {
      if (!SBW.Blocks.byId[id]) return;
      this.blockId = id;
      if (this.onChange) this.onChange();
    },

    setBlock2: function (id) {
      if (!SBW.Blocks.byId[id]) return;
      this.blockId2 = id;
      if (this.onChange) this.onChange();
    },

    cancel: function () {
      if (this.pasting) {
        this.pasting = false;
        if (this.onChange) this.onChange();
        return true;
      }
      if (this.boxCorner) {
        this.boxCorner = null;
        this.boxHeightAdj = 0;
        this._toast('已退回上一步：重新点对角', 'info');
        if (this.onChange) this.onChange();
        return true;
      }
      if (this.boxAnchor) {
        this.boxAnchor = null;
        this.boxHeightAdj = 0;
        if (this.onChange) this.onChange();
        return true;
      }
      return false;
    },

    /* 写入并记录。opts.noMirror：这次操作不做对称（例如移动选区） */
    commit: function (changes, label, opts) {
      if (!changes || !changes.length) return 0;
      var raw = this._withMirror(changes, opts && opts.noMirror);
      var all = [], bY0 = 0, bSurf = 0;
      for (var k = 0; k < raw.length; k++) {
        var rc = raw[k];
        if (this.isProtected(rc.y)) {
          if (rc.y === W.Y_MIN) bY0++; else bSurf++;
          continue;
        }
        all.push(rc);
      }
      if (!all.length) {
        if (bY0 || bSurf) this._warnProtected(bY0, bSurf);
        return 0;
      }
      var list = new Array(all.length);
      for (var i = 0; i < all.length; i++) {
        var c = all[i];
        list[i] = { x: c.x, y: c.y, z: c.z, id: c.after };
      }
      var n = SBW.World.apply(list);
      if (this._inStroke && this._strokeChanges) {
        for (var j = 0; j < all.length; j++) this._strokeChanges.push(all[j]);
        if (!this._strokeLabel) this._strokeLabel = label || '';
      } else {
        History.push(all, label);
      }
      if (bY0 || bSurf) this._warnProtected(bY0, bSurf);
      if (SBW.App) SBW.App.markDirty();
      return n;
    },

    _eraseChanges: function (cells) {
      var world = SBW.World, air = SBW.Blocks.airId();
      var out = [], bY0 = 0, bSurf = 0;
      for (var i = 0; i < cells.length; i++) {
        var c = cells[i];
        if (!world.isValidCell(c.x, c.y, c.z)) continue;
        var before = world.getBlock(c.x, c.y, c.z);
        if (before === air) continue;
        if (this.isProtected(c.y)) {
          if (c.y === W.Y_MIN) bY0++; else bSurf++;
          continue;
        }
        out.push({ x: c.x, y: c.y, z: c.z, before: before, after: air });
      }
      if (bY0 || bSurf) this._warnProtected(bY0, bSurf);
      return out;
    },

    _fillChanges: function (cells, id) {
      var world = SBW.World;
      var out = [], bY0 = 0, bSurf = 0;
      for (var i = 0; i < cells.length; i++) {
        var c = cells[i];
        if (!world.isValidCell(c.x, c.y, c.z)) continue;
        if (this.isProtected(c.y)) {
          if (c.y === W.Y_MIN) bY0++; else bSurf++;
          continue;
        }
        var before = world.getBlock(c.x, c.y, c.z);
        if (before === id) continue;
        out.push({ x: c.x, y: c.y, z: c.z, before: before, after: id });
      }
      if (bY0 || bSurf) this._warnProtected(bY0, bSurf);
      return out;
    },

    /* 按图案决定某一格用哪种方块 */
    patternId: function (x, y, z) {
      switch (this.pattern) {
        case 'checker': return ((x + y + z) & 1) ? this.blockId2 : this.blockId;
        case 'stripe':  return (x & 1) ? this.blockId2 : this.blockId;
        case 'brick':   return ((x + ((y & 1) ? 1 : 0)) % 3 === 0) ? this.blockId2 : this.blockId;
        default:        return this.blockId;
      }
    },

    /* 带图案的填充改动 */
    _patternChanges: function (cells) {
      var world = SBW.World, out = [], bY0 = 0, bSurf = 0;
      for (var i = 0; i < cells.length; i++) {
        var c = cells[i];
        if (!world.isValidCell(c.x, c.y, c.z)) continue;
        if (this.isProtected(c.y)) {
          if (c.y === W.Y_MIN) bY0++; else bSurf++;
          continue;
        }
        var id = this.patternId(c.x, c.y, c.z);
        var before = world.getBlock(c.x, c.y, c.z);
        if (before === id) continue;
        out.push({ x: c.x, y: c.y, z: c.z, before: before, after: id });
      }
      if (bY0 || bSurf) this._warnProtected(bY0, bSurf);
      return out;
    },

    /* 笔刷：命中面所在平面上的方形区域 */
    _brushCells: function (c, n, size) {
      var out = [];
      var h = (size - 1) / 2;
      var ax = n.nx !== 0 ? 'x' : (n.ny !== 0 ? 'y' : 'z');
      var u = ax === 'x' ? 'y' : 'x';
      var v = ax === 'z' ? 'y' : 'z';
      for (var i = -h; i <= h; i++) {
        for (var j = -h; j <= h; j++) {
          var p = { x: c.x, y: c.y, z: c.z };
          p[u] += i;
          p[v] += j;
          out.push(p);
        }
      }
      return out;
    },

    /* ------------------------------ 鼠标动作 ------------------------------ */

    /* 当前工具是不是「三步定盒」：起点 → 对角 → 高度 */
    isBoxTool: function () {
      return this.tool === 'box' || this.tool === 'shape' || this.tool === 'select' ||
             (this.tool === 'erase' && this.eraseMode === 'box');
    },

    /* 左键 */
    primary: function (hit, shift) {
      /* 第三步只看鼠标高度，不需要命中方块 */
      if (this.isBoxTool() && this.boxAnchor && this.boxCorner) { this._finish3(); return; }
      if (!hit) return;
      if (shift && this.tool !== 'select') { this.pick(hit); return; }

      switch (this.tool) {
        case 'pick':
          this.pick(hit);
          return;

        case 'erase': {
          if (this.eraseMode === 'box') {
            /* 拆除从"点到的那个方块"算起，而不是它外面那一格 */
            var ec = { x: hit.x, y: hit.y, z: hit.z };
            if (SBW.World.isValidCell(ec.x, ec.y, ec.z)) this._step(ec);
            return;
          }
          var cells = this.brush > 1 ? this._brushCells(hit, { nx: hit.nx, ny: hit.ny, nz: hit.nz }, this.brush) : [hit];
          var ch = this._eraseChanges(cells);
          if (ch.length) this.commit(ch, '拆除');
          return;
        }

        case 'box': {
          var cell = this._boxCell(hit);
          if (cell) this._step(cell);
          return;
        }

        case 'shape': {
          var cell2 = this._boxCell(hit);
          if (cell2) this._step(cell2);
          return;
        }

        case 'select': {
          if (this.pasting && this.clip) { this.pasteAt(hit); return; }
          var cell3 = this._boxCell(hit);
          if (cell3) this._step(cell3);
          return;
        }

        case 'measure': {
          var cell4 = { x: hit.x, y: hit.y, z: hit.z };
          this._twoClick(cell4, function (a, b) { Tools._runMeasure(a, b); });
          return;
        }

        case 'anchor': {
          var ac = this.anchorClickMode === 'cell'
            ? { x: hit.x, y: hit.y, z: hit.z }
            : { x: hit.x + hit.nx, y: hit.y + hit.ny, z: hit.z + hit.nz };
          if (!SBW.World.isValidCell(ac.x, ac.y, ac.z)) {
            this._toast('基准点高度须在 Y 0–255 之间', 'warn');
            return;
          }
          this.setOriginAt(ac.x, ac.y, ac.z);
          return;
        }

        case 'fill':
          this._floodFill(hit);
          return;

        case 'replace':
          this._replaceAll(hit);
          return;

        default: {
          /* 放置 */
          var p = { x: hit.x + hit.nx, y: hit.y + hit.ny, z: hit.z + hit.nz };
          if (!SBW.World.isValidCell(p.x, p.y, p.z)) {
            this._toast('超出范围：Y 只能是 0–255，X / Z 只能是整数', 'warn');
            return;
          }
          var list = this.brush > 1 ? this._brushCells(p, hit, this.brush) : [p];
          var changes = this._patternChanges(list);
          if (changes.length) this.commit(changes, '放置');
        }
      }
    },

    /* 右键：三步定盒进行中 = 退一步；否则拆除（笔刷生效） */
    secondary: function (hit) {
      if (this.isBoxTool() && (this.boxAnchor || this.boxCorner)) { this.cancel(); return; }
      if (!hit) return;
      if (this.tool === 'select' || this.tool === 'measure') { this.cancel(); return; }
      var cells = this.brush > 1 ? this._brushCells(hit, hit, this.brush) : [hit];
      var ch = this._eraseChanges(cells);
      if (ch.length) this.commit(ch, '拆除');
    },

    eraseCell: function (cell) {
      var changes = this._eraseChanges([cell]);
      if (changes.length) this.commit(changes, '拆除');
    },

    pick: function (hit) {
      if (!hit) return;
      var t = SBW.Blocks.get(hit.id);
      if (!t) return;
      if (t.key === 'AIR') {
        this._toast('这是空气（未放置方块）', 'warn');
        return;
      }
      this.blockId = t.classId;
      if (this.tool === 'pick') this.tool = 'place';
      if (this.onChange) this.onChange();
      this._toast('已吸取：' + t.name + '（ID ' + t.realId + '）', 'info');
    },

    /* 两次点击的通用流程：第一次记起点，第二次执行（测量用） */
    _twoClick: function (cell, run) {
      if (!this.boxAnchor) {
        this.boxAnchor = cell;
        if (this.onChange) this.onChange();
        return;
      }
      var a = this.boxAnchor;
      this.boxAnchor = null;
      run(a, cell);
      if (this.onChange) this.onChange();
    },

    /* 三步定盒：第 1 步起点、第 2 步对角 */
    _step: function (cell) {
      if (!this.boxAnchor) {
        this.boxAnchor = cell;
        this.boxHeightAdj = 0;
        this._toast('已定起点，再点一下定对角', 'info');
      } else {
        this.boxCorner = cell;
        this.boxHeightAdj = 0;
        this._toast('底面已定：上下移动鼠标定高度（滚轮 / ↑↓ 可微调），再点一下完成', 'info');
      }
      if (this.onChange) this.onChange();
    },

    /* 第 3 步：按鼠标高度收口 */
    _finish3: function () {
      var a = this.boxAnchor, b = this.boxCorner;
      var top = this._heightFromMouse();
      this.boxAnchor = null;
      this.boxCorner = null;
      this.boxHeightAdj = 0;
      var box = this._box3(a, b, top);
      if (this.tool === 'shape') this._runShape(box.min, box.max);
      else if (this.tool === 'select') this._runSelect(box.min, box.max);
      else if (this.tool === 'erase') this._runEraseBox(box.min, box.max);
      else this._runBox(box.min, box.max);
      if (this.onChange) this.onChange();
    },

    /* 由起点、对角与顶面高度得到包围盒 */
    _box3: function (a, b, top) {
      var base = Math.min(a.y, b.y);
      var y0 = Math.min(base, top), y1 = Math.max(base, top);
      return {
        min: { x: Math.min(a.x, b.x), y: y0, z: Math.min(a.z, b.z) },
        max: { x: Math.max(a.x, b.x), y: y1, z: Math.max(a.z, b.z) }
      };
    },

    /*
     * 第三步的高度：鼠标在「对角那一格的底面」上方多少像素，就抬高多少格。
     * 用屏幕投影换算，任何视角都稳定（顶视 / 前视也准）。
     */
    _heightFromMouse: function () {
      var a = this.boxAnchor, c = this.boxCorner;
      var base = Math.min(a.y, c.y);
      var R = SBW.Renderer;
      var p0 = R.project(c.x + 0.5, base + 0.5, c.z + 0.5);
      var p1 = R.project(c.x + 0.5, base + 1.5, c.z + 0.5);
      var pxPer = Math.abs(p0.y - p1.y);
      if (!isFinite(pxPer) || pxPer < 4) pxPer = 4;
      var m = SBW.Camera.mouse;
      var h = Math.round((p0.y - m.y) / pxPer) + this.boxHeightAdj;
      return Math.max(W.Y_MIN, Math.min(W.Y_MAX, base + h));
    },

    /* 盒体 / 造型 / 选区 的落点：取命中面外侧那一格 */
    _boxCell: function (hit) {
      var c = { x: hit.x + hit.nx, y: hit.y + hit.ny, z: hit.z + hit.nz };
      if (!SBW.World.isValidCell(c.x, c.y, c.z)) {
        this._toast('超出范围：Y 只能是 0–255', 'warn');
        return null;
      }
      return c;
    },

    _boxCellQuiet: function (hit) {
      var clear = (this.boxAction === 'clear' && this.tool === 'box') ||
                  (this.tool === 'erase' && this.eraseMode === 'box');
      var c = clear
        ? { x: hit.x, y: hit.y, z: hit.z }
        : { x: hit.x + hit.nx, y: hit.y + hit.ny, z: hit.z + hit.nz };
      return SBW.World.isValidCell(c.x, c.y, c.z) ? c : null;
    },

    _inMode: function (x, y, z, min, max) {
      switch (this.boxMode) {
        case 'hollow':
          return x === min.x || x === max.x || y === min.y || y === max.y || z === min.z || z === max.z;
        case 'wall':
          return x === min.x || x === max.x || z === min.z || z === max.z;
        case 'floor':
          return y === min.y;
        case 'roof':
          return y === max.y;
        default:
          return true;
      }
    },

    /* min / max 为已归一化的包围盒（含端点） */
    _runBox: function (min, max) {
      var sx = max.x - min.x + 1, sy = max.y - min.y + 1, sz = max.z - min.z + 1;
      var vol = sx * sy * sz;
      if (vol > E.BOX_MAX_CELLS) {
        this._toast('盒体过大（' + vol.toLocaleString() + ' 格），单次上限 ' + E.BOX_MAX_CELLS.toLocaleString() + ' 格', 'warn');
        return;
      }
      var cells = [], x, y, z;
      for (y = min.y; y <= max.y; y++) {
        for (z = min.z; z <= max.z; z++) {
          for (x = min.x; x <= max.x; x++) {
            if (this._inMode(x, y, z, min, max)) cells.push({ x: x, y: y, z: z });
          }
        }
      }
      var changes = this.boxAction === 'fill'
        ? this._patternChanges(cells)
        : this._eraseChanges(cells);
      var n = this.commit(changes, this.boxAction === 'fill' ? '盒体填充' : '盒体清空');
      var t = SBW.Blocks.get(this.blockId);
      this._toast(
        (this.boxAction === 'fill' ? '已填充 ' : '已清空 ') + n.toLocaleString() + ' 格' +
        (this.boxAction === 'fill' && t ? ' · ' + t.name : '') +
        ' · ' + sx + '×' + sy + '×' + sz,
        'ok'
      );
    },

    /* 拆除工具的「盒体拆除」：按盒体模式清空 */
    _runEraseBox: function (min, max) {
      var sx = max.x - min.x + 1, sy = max.y - min.y + 1, sz = max.z - min.z + 1;
      var vol = sx * sy * sz;
      if (vol > E.BOX_MAX_CELLS) {
        this._toast('范围过大（' + vol.toLocaleString() + ' 格），单次上限 ' + E.BOX_MAX_CELLS.toLocaleString() + ' 格', 'warn');
        return;
      }
      var cells = [], x, y, z;
      for (y = min.y; y <= max.y; y++) {
        for (z = min.z; z <= max.z; z++) {
          for (x = min.x; x <= max.x; x++) {
            if (this._inMode(x, y, z, min, max)) cells.push({ x: x, y: y, z: z });
          }
        }
      }
      var n = this.commit(this._eraseChanges(cells), '盒体拆除');
      this._toast('已拆除 ' + n.toLocaleString() + ' 格 · ' + sx + '×' + sy + '×' + sz, 'ok');
    },

    /* ------------------------------ 造型 ------------------------------ */

    _runShape: function (min, max) {
      var S = SBW.Shapes;
      var s = S.size(min, max);
      var vol = s.x * s.y * s.z;
      if (vol > E.BOX_MAX_CELLS) {
        this._toast('包围盒过大（' + vol.toLocaleString() + ' 格），单次上限 ' + E.BOX_MAX_CELLS.toLocaleString() + ' 格', 'warn');
        return;
      }
      var cells = S.generate(this.shape, min, max, {
        axis: this.shapeAxis,
        dir: this.shapeDir,
        hollow: this.shapeHollow
      });
      if (this.boxAction === 'clear') {
        var ec = this._eraseChanges(cells);
        var en = this.commit(ec, '造型清空');
        this._toast('已清空 ' + en.toLocaleString() + ' 格', 'ok');
        return;
      }
      var changes = this._patternChanges(cells);
      var sName = this.shape;
      for (var si = 0; si < S.SHAPES.length; si++) if (S.SHAPES[si].id === this.shape) { sName = S.SHAPES[si].name; break; }
      var n = this.commit(changes, '造型 · ' + sName);
      var t = SBW.Blocks.get(this.blockId);
      this._toast('已生成 ' + n.toLocaleString() + ' 格' + (t ? ' · ' + t.name : '') +
        ' · ' + s.x + '×' + s.y + '×' + s.z, 'ok');
    },

    /* ------------------------------ 填充 / 替换 ------------------------------ */

    _floodFill: function (hit) {
      var world = SBW.World, air = SBW.Blocks.airId();
      var target = world.getBlock(hit.x, hit.y, hit.z);
      if (target === air) { this._toast('这里没有方块可以填充', 'warn'); return; }
      if (target === this.blockId && this.pattern === 'none') {
        this._toast('这块已经是当前方块了', 'info');
        return;
      }
      var sel = this.sel, slice = this.sliceY;
      var seen = new Set(), queue = [{ x: hit.x, y: hit.y, z: hit.z }], out = [];
      var limit = FILL_MAX, capped = false;
      var DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

      while (queue.length) {
        var c = queue.pop();
        var k = c.x + ',' + c.y + ',' + c.z;
        if (seen.has(k)) continue;
        seen.add(k);
        if (!world.isValidCell(c.x, c.y, c.z)) continue;
        if (slice != null && c.y > slice) continue;
        if (this.isProtected(c.y)) continue;
        if (sel && (c.x < sel.min.x || c.x > sel.max.x || c.y < sel.min.y || c.y > sel.max.y ||
                    c.z < sel.min.z || c.z > sel.max.z)) continue;
        if (world.getBlock(c.x, c.y, c.z) !== target) continue;
        if (out.length >= limit) { capped = true; break; }
        out.push(c);
        for (var i = 0; i < 6; i++) {
          queue.push({ x: c.x + DIRS[i][0], y: c.y + DIRS[i][1], z: c.z + DIRS[i][2] });
        }
      }

      var changes = this._patternChanges(out);
      var n = this.commit(changes, '填充');
      var t = SBW.Blocks.get(this.blockId);
      this._toast('已填充 ' + n.toLocaleString() + ' 格' + (t ? ' · ' + t.name : '') +
        (capped ? '（区域过大，只填了前 ' + limit.toLocaleString() + ' 格）' : ''), capped ? 'warn' : 'ok');
    },

    _replaceAll: function (hit) {
      var world = SBW.World, air = SBW.Blocks.airId();
      var target = world.getBlock(hit.x, hit.y, hit.z);
      if (target === air) { this._toast('这里没有方块可以替换', 'warn'); return; }
      if (target === this.blockId) { this._toast('这类方块已经是当前方块了', 'info'); return; }

      var cells = [], sel = this.sel, x, y, z;
      if (sel) {
        for (y = sel.min.y; y <= sel.max.y; y++) {
          for (z = sel.min.z; z <= sel.max.z; z++) {
            for (x = sel.min.x; x <= sel.max.x; x++) {
              if (world.getBlock(x, y, z) === target) cells.push({ x: x, y: y, z: z });
              if (cells.length >= REPLACE_MAX) break;
            }
          }
        }
      } else {
        var CS = W.CHUNK, LAYER = CS * CS;
        world.chunks.forEach(function (ch) {
          if (!ch.data) return;
          var bx = ch.cx * CS, bz = ch.cz * CS;
          var top = Math.min(W.Y_MAX, ch.maxY);
          for (var yy = 0; yy <= top; yy++) {
            var def = world.defaultLut[yy];
            for (var lz = 0; lz < CS; lz++) {
              for (var lx = 0; lx < CS; lx++) {
                var v = ch.data[yy * LAYER + lz * CS + lx];
                var id = v ? v : def;
                if (id === target) cells.push({ x: bx + lx, y: yy, z: bz + lz });
              }
            }
          }
        });
      }

      if (cells.length > REPLACE_MAX) {
        this._toast('数量过多（' + cells.length.toLocaleString() + ' 格），只替换前 ' + REPLACE_MAX.toLocaleString() + ' 格；建议先框选范围', 'warn');
        cells.length = REPLACE_MAX;
      }
      if (!cells.length) { this._toast('范围内没有找到这类方块', 'info'); return; }
      var changes = this._fillChanges(cells, this.blockId);
      var n = this.commit(changes, '替换');
      var from = SBW.Blocks.get(target), to = SBW.Blocks.get(this.blockId);
      this._toast('已替换 ' + n.toLocaleString() + ' 格：' + (from ? from.name : '?') + ' → ' + (to ? to.name : '?'), 'ok');
    },

    /* ------------------------------ 测量 ------------------------------ */

    _runMeasure: function (a, b) {
      this.measure = { a: a, b: b };
      var d = this.measureInfo();
      this._toast('距离 ' + d.dist + ' · ΔX ' + d.dx + ' · ΔY ' + d.dy + ' · ΔZ ' + d.dz, 'info');
    },

    measureInfo: function () {
      var m = this.measure;
      if (!m) return null;
      var dx = m.b.x - m.a.x, dy = m.b.y - m.a.y, dz = m.b.z - m.a.z;
      var dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      return {
        dx: dx, dy: dy, dz: dz,
        dist: Math.round(dist * 100) / 100
      };
    },

    clearMeasure: function () {
      this.measure = null;
      if (this.onChange) this.onChange();
    },

    /* ------------------------------ 基准点重定位 & 基准面地形生成 ------------------------------ */

    /*
     * 将任意世界坐标 (wx, wy, wz) 重定位为新基准点 (0, wy, 0)：
     *   - 整体水平平移所有改动方块、历史记录、选区、测量、镜像面与相机 (-wx, 0, -wz)
     *   - 保持每个方块 Y 高度与地层不变，选中点精确成为 (0, wy, 0)
     *   - 更新 3D 基准轴线、基准平面标识与导出默认原点
     */
    setOriginAt: function (wx, wy, wz) {
      wx = Math.round(Number(wx)) || 0;
      wy = Math.max(W.Y_MIN, Math.min(W.Y_MAX, Math.round(Number(wy))));
      if (!isFinite(wy)) wy = W.ORIGIN.y;
      wz = Math.round(Number(wz)) || 0;

      var dx = -wx, dz = -wz;
      if (dx !== 0 || dz !== 0) {
        SBW.World.shiftXZ(dx, dz);
        History.shiftXZ(dx, dz);
        if (this.sel) {
          this.sel.min.x += dx; this.sel.max.x += dx;
          this.sel.min.z += dz; this.sel.max.z += dz;
        }
        if (this.measure) {
          if (this.measure.a) { this.measure.a.x += dx; this.measure.a.z += dz; }
          if (this.measure.b) { this.measure.b.x += dx; this.measure.b.z += dz; }
        }
        this.mirror.ax += dx;
        this.mirror.az += dz;
        if (SBW.Renderer) SBW.Renderer.setMirror(this.mirror.x, this.mirror.z, this.mirror.ax, this.mirror.az);
        if (SBW.Camera) {
          SBW.Camera.target.x += dx; SBW.Camera.target.z += dz;
          SBW.Camera.gTarget.x += dx; SBW.Camera.gTarget.z += dz;
          SBW.Camera.pos.x += dx; SBW.Camera.pos.z += dz;
        }
      }

      SBW.World.setOriginY(wy);
      if (SBW.Renderer) {
        if (SBW.Renderer.updateOriginMarkers) SBW.Renderer.updateOriginMarkers();
        if (dx !== 0 || dz !== 0) SBW.Renderer.resetAll();
      }
      if (SBW.App) SBW.App.markDirty();
      if (this.onChange) this.onChange();

      var shifted = (dx !== 0 || dz !== 0)
        ? ('原 (' + wx + ', ' + wy + ', ' + wz + ') 已重定位为 (0, ' + wy + ', 0)')
        : ('基准点高度已设为 (0, ' + wy + ', 0)');
      this._toast(shifted + ' · 基准平面 Y ≥ ' + wy + ' 可生成地形', 'ok');
      return SBW.World.origin;
    },

    /*
     * 从基准平面（Y = origin.y，含基准平面本身）及以上生成地形。
     * 绝不修改 Y < origin.y 的方块，且严格遵守表层/基岩保护规则；支持一次 Ctrl+Z 完整撤销。
     */
    generateTerrain: function (opts) {
      opts = opts || {};
      var style = opts.style || this.terrainStyle || 'hills';
      var radius = Math.max(2, Math.min(48, Math.round(Number(opts.radius || this.terrainRadius) || 16)));
      var peakH = Math.max(1, Math.min(64, Math.round(Number(opts.height || this.terrainHeight) || 8)));
      var seed = opts.seed != null ? Number(opts.seed) : (this._terrainSeed += 37);

      var world = SBW.World, B = SBW.BLOCK;
      var baseY = world.origin.y;
      var idGrass = B.GRASS || this.blockId;
      var idDirt  = B.DIRT || idGrass;
      var idRock  = B.ROCK || idGrass;
      var idSnow  = B.SNOW || idRock;

      var STYLE_NAMES = { flat: '平整基台', hills: '丘陵起伏', mountain: '山地峰峦', terrace: '台地梯田' };
      var changes = [];

      function h2(x, z) {
        var v = Math.sin((x + seed * 0.37) * 0.19) * Math.cos((z - seed * 0.53) * 0.17) * 0.52 +
                Math.sin((x * 0.31 + z * 0.27 + seed * 0.13)) * 0.31 +
                Math.cos((x * 0.11 - z * 0.14 + seed * 0.71)) * 0.17;
        return (v + 1) * 0.5;
      }

      for (var z = -radius; z <= radius; z++) {
        for (var x = -radius; x <= radius; x++) {
          var dist = Math.sqrt(x * x + z * z) / (radius + 0.5);
          if (style !== 'flat' && dist > 1.0) continue;

          var edgeFade = Math.max(0, 1 - dist * dist);
          var colH = 0;
          if (style === 'flat') {
            colH = 0; // 基准平面 Y = baseY 一整层
          } else if (style === 'hills') {
            colH = Math.round(h2(x, z) * peakH * (0.25 + 0.75 * edgeFade));
          } else if (style === 'mountain') {
            var n = h2(x * 1.15, z * 1.15);
            var ridge = 1 - Math.abs(n * 2 - 1);
            colH = Math.round(Math.pow(edgeFade, 0.75) * (0.35 + 0.65 * ridge) * peakH);
          } else if (style === 'terrace') {
            var raw = h2(x, z) * peakH * (0.2 + 0.8 * edgeFade);
            colH = Math.floor(raw / 2) * 2;
          }

          var topY = Math.min(W.Y_MAX, baseY + colH);
          for (var y = baseY; y <= topY; y++) {
            if (!world.isValidCell(x, y, z) || this.isProtected(y)) continue;
            var id;
            if (style === 'flat') {
              id = this.blockId;
            } else if (y === topY) {
              id = (style === 'mountain' && peakH >= 8 && (topY - baseY) >= Math.round(peakH * 0.76)) ? idSnow : idGrass;
            } else if (topY - y <= 2) {
              id = idDirt;
            } else {
              id = idRock;
            }
            var before = world.getBlock(x, y, z);
            if (before === id) continue;
            changes.push({ x: x, y: y, z: z, before: before, after: id });
          }
        }
      }

      if (!changes.length) {
        this._toast('基准平面 Y=' + baseY + ' 受保护或无变化（若 Y ≤ ' + this.SURFACE_Y + ' 请先解锁表层或抬高基准点）', 'warn');
        return 0;
      }
      var n = this.commit(changes, '基准面地形 · ' + (STYLE_NAMES[style] || style), { noMirror: true });
      this._toast('已在基准平面 Y=' + baseY + ' 及以上生成「' + (STYLE_NAMES[style] || style) + '」（' + n.toLocaleString() + ' 格）', 'ok');
      return n;
    },

    /* ------------------------------ 选区 ------------------------------ */

    _runSelect: function (min, max) {
      var vol = (max.x - min.x + 1) * (max.y - min.y + 1) * (max.z - min.z + 1);
      if (vol > E.BOX_MAX_CELLS) {
        this._toast('选区过大（' + vol.toLocaleString() + ' 格），上限 ' + E.BOX_MAX_CELLS.toLocaleString() + ' 格', 'warn');
        return;
      }
      this.sel = { min: min, max: max };
      this._toast('已选中 ' + (max.x - min.x + 1) + '×' + (max.y - min.y + 1) + '×' + (max.z - min.z + 1) + ' = ' + vol.toLocaleString() + ' 格', 'ok');
    },

    selClear: function () {
      this.sel = null;
      this.boxAnchor = null;
      this.boxCorner = null;
      this.pasting = false;
      if (this.onChange) this.onChange();
    },

    selSize: function () {
      var s = this.sel;
      if (!s) return null;
      return { x: s.max.x - s.min.x + 1, y: s.max.y - s.min.y + 1, z: s.max.z - s.min.z + 1 };
    },

    /* 读出选区里的非空气方块（相对选区最小角） */
    selContents: function () {
      var s = this.sel, world = SBW.World, air = SBW.Blocks.airId();
      if (!s) return [];
      var out = [], x, y, z;
      for (y = s.min.y; y <= s.max.y; y++) {
        for (z = s.min.z; z <= s.max.z; z++) {
          for (x = s.min.x; x <= s.max.x; x++) {
            var id = world.getBlock(x, y, z);
            if (id === air) continue;
            out.push({ x: x - s.min.x, y: y - s.min.y, z: z - s.min.z, id: id });
          }
        }
      }
      return out;
    },

    _clipFromSel: function () {
      var cells = this.selContents();
      var s = this.selSize();
      this.clip = { cells: cells, sx: s.x, sy: s.y, sz: s.z };
      return cells.length;
    },

    selCopy: function () {
      if (!this.sel) { this._toast('先框选一块区域', 'warn'); return 0; }
      var n = this._clipFromSel();
      this.pasting = true;
      this.tool = 'select';
      this._toast('已复制 ' + n.toLocaleString() + ' 格，点击任意位置粘贴（Esc 取消）', 'ok');
      if (this.onChange) this.onChange();
      return n;
    },

    selCut: function () {
      if (!this.sel) { this._toast('先框选一块区域', 'warn'); return 0; }
      var n = this._clipFromSel();
      var changes = this._eraseChanges(this._selCells());
      this.commit(changes, '剪切');
      this.pasting = true;
      this.tool = 'select';
      this._toast('已剪切 ' + n.toLocaleString() + ' 格，点击任意位置粘贴（Esc 取消）', 'ok');
      if (this.onChange) this.onChange();
      return n;
    },

    _selCells: function () {
      var s = this.sel, out = [], x, y, z;
      for (y = s.min.y; y <= s.max.y; y++) {
        for (z = s.min.z; z <= s.max.z; z++) {
          for (x = s.min.x; x <= s.max.x; x++) out.push({ x: x, y: y, z: z });
        }
      }
      return out;
    },

    selErase: function () {
      if (!this.sel) { this._toast('先框选一块区域', 'warn'); return 0; }
      var changes = this._eraseChanges(this._selCells());
      var n = this.commit(changes, '清空选区');
      this._toast('已清空选区 ' + n.toLocaleString() + ' 格', 'ok');
      return n;
    },

    selFill: function () {
      if (!this.sel) { this._toast('先框选一块区域', 'warn'); return 0; }
      var changes = this._patternChanges(this._selCells());
      var n = this.commit(changes, '填满选区');
      this._toast('已填满选区 ' + n.toLocaleString() + ' 格', 'ok');
      return n;
    },

    /* 选区内所有非空气方块换成当前方块 */
    selReplace: function () {
      if (!this.sel) { this._toast('先框选一块区域', 'warn'); return 0; }
      var world = SBW.World, air = SBW.Blocks.airId(), out = [];
      var cells = this._selCells();
      for (var i = 0; i < cells.length; i++) {
        var c = cells[i];
        if (world.getBlock(c.x, c.y, c.z) !== air) out.push(c);
      }
      var changes = this._fillChanges(out, this.blockId);
      var n = this.commit(changes, '选区替换');
      var t = SBW.Blocks.get(this.blockId);
      this._toast('已替换选区内 ' + n.toLocaleString() + ' 格' + (t ? ' → ' + t.name : ''), 'ok');
      return n;
    },

    /* 整体移动选区内容：一次操作里先清除后写入 */
    selShift: function (dx, dy, dz) {
      if (!this.sel) { this._toast('先框选一块区域', 'warn'); return 0; }
      var contents = this.selContents();
      if (!contents.length) { this._toast('选区是空的', 'info'); return 0; }
      var world = SBW.World, air = SBW.Blocks.airId();
      var s = this.sel, changes = [], i, c;

      var srcKey = Object.create(null);
      for (i = 0; i < contents.length; i++) {
        c = contents[i];
        var sx = s.min.x + c.x, sy = s.min.y + c.y, sz = s.min.z + c.z;
        srcKey[sx + ',' + sy + ',' + sz] = 1;
        changes.push({ x: sx, y: sy, z: sz, before: c.id, after: air });
      }
      for (i = 0; i < contents.length; i++) {
        c = contents[i];
        var tx = s.min.x + c.x + dx, ty = s.min.y + c.y + dy, tz = s.min.z + c.z + dz;
        if (!world.isValidCell(tx, ty, tz)) continue;
        var before = srcKey[tx + ',' + ty + ',' + tz] ? air : world.getBlock(tx, ty, tz);
        changes.push({ x: tx, y: ty, z: tz, before: before, after: c.id });
      }
      var n = this.commit(changes, '移动选区', { noMirror: true });
      this.sel = {
        min: { x: s.min.x + dx, y: s.min.y + dy, z: s.min.z + dz },
        max: { x: s.max.x + dx, y: s.max.y + dy, z: s.max.z + dz }
      };
      this._toast('已移动 ' + n.toLocaleString() + ' 格（' + dx + ', ' + dy + ', ' + dz + '）', 'ok');
      if (this.onChange) this.onChange();
      return n;
    },

    /* 沿轴阵列：把选区内容再复制 count 份，间距 gap */
    selArray: function (axis, count, gap) {
      if (!this.sel) { this._toast('先框选一块区域', 'warn'); return 0; }
      var contents = this.selContents();
      if (!contents.length) { this._toast('选区是空的', 'info'); return 0; }
      var s = this.sel, size = this.selSize();
      count = Math.max(1, Math.min(64, Math.round(count)));
      gap = Math.max(0, Math.round(gap));
      var step = (axis === 'y' ? size.y : (axis === 'x' ? size.x : size.z)) + gap;
      var all = [], i, k, c;
      for (k = 1; k <= count; k++) {
        var off = step * k;
        for (i = 0; i < contents.length; i++) {
          c = contents[i];
          all.push({
            x: s.min.x + c.x + (axis === 'x' ? off : 0),
            y: s.min.y + c.y + (axis === 'y' ? off : 0),
            z: s.min.z + c.z + (axis === 'z' ? off : 0),
            id: c.id
          });
        }
      }
      if (all.length > E.BOX_MAX_CELLS) {
        this._toast('阵列过大（' + all.length.toLocaleString() + ' 格），请减少份数', 'warn');
        return 0;
      }
      var world = SBW.World, changes = [];
      for (i = 0; i < all.length; i++) {
        c = all[i];
        if (!world.isValidCell(c.x, c.y, c.z)) continue;
        var before = world.getBlock(c.x, c.y, c.z);
        if (before === c.id) continue;
        changes.push({ x: c.x, y: c.y, z: c.z, before: before, after: c.id });
      }
      var n = this.commit(changes, '阵列');
      this._toast('已阵列 ' + count + ' 份，共 ' + n.toLocaleString() + ' 格', 'ok');
      return n;
    },

    /* ------------------------------ 剪贴板 ------------------------------ */

    _clipNormalize: function () {
      var c = this.clip;
      if (!c || !c.cells.length) return;
      var minx = 1e9, miny = 1e9, minz = 1e9, maxx = -1e9, maxy = -1e9, maxz = -1e9;
      for (var i = 0; i < c.cells.length; i++) {
        var p = c.cells[i];
        if (p.x < minx) minx = p.x;
        if (p.y < miny) miny = p.y;
        if (p.z < minz) minz = p.z;
        if (p.x > maxx) maxx = p.x;
        if (p.y > maxy) maxy = p.y;
        if (p.z > maxz) maxz = p.z;
      }
      for (i = 0; i < c.cells.length; i++) {
        c.cells[i].x -= minx;
        c.cells[i].y -= miny;
        c.cells[i].z -= minz;
      }
      c.sx = maxx - minx + 1;
      c.sy = maxy - miny + 1;
      c.sz = maxz - minz + 1;
    },

    clipRotate: function () {
      if (!this.clip) {
        if (!this.sel) { this._toast('先框选或复制一块区域', 'warn'); return; }
        this._clipFromSel();
      }
      for (var i = 0; i < this.clip.cells.length; i++) {
        var p = this.clip.cells[i];
        var nx = p.z, nz = -p.x;
        p.x = nx;
        p.z = nz;
      }
      this._clipNormalize();
      this.pasting = true;
      this.tool = 'select';
      this._toast('剪贴板已旋转 90°，点击粘贴', 'info');
      if (this.onChange) this.onChange();
    },

    clipMirror: function (axis) {
      if (!this.clip) {
        if (!this.sel) { this._toast('先框选或复制一块区域', 'warn'); return; }
        this._clipFromSel();
      }
      for (var i = 0; i < this.clip.cells.length; i++) {
        var p = this.clip.cells[i];
        if (axis === 'x') p.x = -p.x; else p.z = -p.z;
      }
      this._clipNormalize();
      this.pasting = true;
      this.tool = 'select';
      this._toast('剪贴板已镜像（' + axis.toUpperCase() + ' 轴），点击粘贴', 'info');
      if (this.onChange) this.onChange();
    },

    /* 粘贴到某个格子（命中面外侧那一格作为最小角） */
    pasteAt: function (hit) {
      if (!this.clip || !this.clip.cells.length) { this._toast('剪贴板是空的', 'warn'); return 0; }
      var base = { x: hit.x + hit.nx, y: hit.y + hit.ny, z: hit.z + hit.nz };
      var world = SBW.World, changes = [], i, c;
      for (i = 0; i < this.clip.cells.length; i++) {
        c = this.clip.cells[i];
        var x = base.x + c.x, y = base.y + c.y, z = base.z + c.z;
        if (!world.isValidCell(x, y, z)) continue;
        var before = world.getBlock(x, y, z);
        if (before === c.id) continue;
        changes.push({ x: x, y: y, z: z, before: before, after: c.id });
      }
      if (!changes.length) { this._toast('这里已经是同样的内容', 'info'); return 0; }
      var n = this.commit(changes, '粘贴');
      this.pasting = false;
      this._toast('已粘贴 ' + n.toLocaleString() + ' 格', 'ok');
      if (this.onChange) this.onChange();
      return n;
    },

    /* ------------------------------ 蓝图（选区导入 / 导出，直接使用官方真实 ID） ------------------------------ */

    exportBlueprint: function (name) {
      var src = null;
      if (this.sel) {
        var cells = this.selContents();
        var s = this.selSize();
        src = { cells: cells, sx: s.x, sy: s.y, sz: s.z };
      } else if (this.clip && this.clip.cells.length) {
        src = this.clip;
      }
      if (!src || !src.cells.length) return null;
      var B = SBW.Blocks;
      var compact = src.cells.map(function (c) {
        return [c.x, c.y, c.z, B.specOf(c.id)];
      });
      return {
        format: 'sandbox-blueprint',
        version: 3,
        name: String(name || '未命名蓝图').slice(0, 48),
        savedAt: new Date().toISOString(),
        sx: src.sx, sy: src.sy, sz: src.sz,
        cells: compact
      };
    },

    importBlueprint: function (doc) {
      if (!doc || doc.format !== 'sandbox-blueprint' || !Array.isArray(doc.cells)) {
        throw new Error('不是有效的蓝图文件（.blueprint.json）');
      }
      var B = SBW.Blocks;
      var cells = [];
      for (var i = 0; i < doc.cells.length; i++) {
        var r = doc.cells[i];
        if (!Array.isArray(r) || r.length < 4) continue;
        var cid = B.resolveSpec(r[3]) || this.blockId;
        cells.push({ x: Math.round(Number(r[0]) || 0), y: Math.round(Number(r[1]) || 0), z: Math.round(Number(r[2]) || 0), id: cid });
      }
      if (!cells.length) throw new Error('蓝图内没有有效方块');
      this.clip = { cells: cells, sx: 1, sy: 1, sz: 1 };
      this._clipNormalize();
      this.pasting = true;
      this.tool = 'select';
      this.boxAnchor = null;
      this.boxCorner = null;
      if (this.onChange) this.onChange();
      return { name: doc.name || '蓝图', count: cells.length, sx: this.clip.sx, sy: this.clip.sy, sz: this.clip.sz };
    },

    /* ------------------------------ 每帧预览 ------------------------------ */

    updateHover: function () {
      var ray = SBW.Camera.rayFromMouse();
      var hit = SBW.Picker.cast(ray.ox, ray.oy, ray.oz, ray.dx, ray.dy, ray.dz, E.MAX_REACH, this.sliceY);
      this.hover = hit;
      this.place = null;
      this.boxPreview = null;

      var B = SBW.Blocks, t = this.tool;
      var boxTool = this.isBoxTool();
      var c = hit ? this._boxCellQuiet(hit) : null;

      if (hit && t === 'place') {
        var p = { x: hit.x + hit.nx, y: hit.y + hit.ny, z: hit.z + hit.nz };
        if (SBW.World.isValidCell(p.x, p.y, p.z) && B.isSolid(this.blockId)) this.place = p;
      } else if (hit && t === 'anchor') {
        var ap = this.anchorClickMode === 'cell'
          ? { x: hit.x, y: hit.y, z: hit.z }
          : { x: hit.x + hit.nx, y: hit.y + hit.ny, z: hit.z + hit.nz };
        if (SBW.World.isValidCell(ap.x, ap.y, ap.z)) this.place = ap;
      }

      if (boxTool) {
        if (t === 'select' && this.pasting && this.clip && c) {
          this.boxPreview = {
            min: c,
            max: { x: c.x + this.clip.sx - 1, y: c.y + this.clip.sy - 1, z: c.z + this.clip.sz - 1 }
          };
        } else if (this.boxAnchor && this.boxCorner) {
          /* 第三步：底面已定，高度跟鼠标走 */
          this.boxPreview = this._box3(this.boxAnchor, this.boxCorner, this._heightFromMouse());
        } else if (this.boxAnchor && c) {
          /* 第二步：起点已定，底面跟光标走（高度暂时取两点之间） */
          var a = this.boxAnchor;
          this.boxPreview = {
            min: { x: Math.min(a.x, c.x), y: Math.min(a.y, c.y), z: Math.min(a.z, c.z) },
            max: { x: Math.max(a.x, c.x), y: Math.max(a.y, c.y), z: Math.max(a.z, c.z) }
          };
        } else if (c) {
          this.boxPreview = { min: c, max: c };
        }
      } else if (hit && this.brush > 1 && (t === 'place' || (t === 'erase' && this.eraseMode === 'point'))) {
        /* 多格笔刷实时范围预览（像 Photoshop 画笔轮廓） */
        var center = t === 'place' ? this.place : { x: hit.x, y: hit.y, z: hit.z };
        if (center) {
          var bcells = this._brushCells(center, hit, this.brush);
          var bmin = { x: 1e9, y: 1e9, z: 1e9 }, bmax = { x: -1e9, y: -1e9, z: -1e9 };
          for (var bi = 0; bi < bcells.length; bi++) {
            var bc = bcells[bi];
            if (bc.x < bmin.x) bmin.x = bc.x;
            if (bc.y < bmin.y) bmin.y = bc.y;
            if (bc.z < bmin.z) bmin.z = bc.z;
            if (bc.x > bmax.x) bmax.x = bc.x;
            if (bc.y > bmax.y) bmax.y = bc.y;
            if (bc.z > bmax.z) bmax.z = bc.z;
          }
          this.boxPreview = { min: bmin, max: bmax };
        }
      }

      var R = SBW.Renderer, bt = B.get(this.blockId);
      R.setHover(hit, this.brush > 1 && t === 'place' ? null : this.place);
      if (this.boxPreview) {
        var erase = (t === 'box' && this.boxAction === 'clear') || t === 'erase';
        R.setBox(this.boxPreview.min, this.boxPreview.max, bt ? bt.color : '#3b82f6', erase);
      } else {
        R.setBox(null);
      }
      R.setSel(this.sel ? this.sel.min : null, this.sel ? this.sel.max : null);
      if (t === 'measure' && this.boxAnchor && hit) {
        R.setMeasure(this.boxAnchor, { x: hit.x, y: hit.y, z: hit.z });
      } else if (this.measure) {
        R.setMeasure(this.measure.a, this.measure.b);
      } else {
        R.setMeasure(null);
      }
    }
  };

  SBW.Tools = Tools;
  SBW.History = History;
})(window.SBW = window.SBW || {});
