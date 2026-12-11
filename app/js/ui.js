/* ============================================================================
 * 沙盒地形工作台 · 界面
 * 专业桌面软件外壳：菜单栏、主工具栏、左侧工具箱、视口（视图条 / 导航栏 / 快捷栏）、
 * 右侧检查器、底部输出面板、状态栏。只做 DOM，不含世界逻辑。
 * ========================================================================== */
(function (SBW) {
  'use strict';

  var C = SBW.CONFIG, W = C.WORLD, R = C.RENDER;
  var Tools = SBW.Tools, Blocks = SBW.Blocks, Camera = SBW.Camera, Renderer = SBW.Renderer;
  var Project = SBW.Project, Storage = SBW.Storage;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function kbd(text) { return el('kbd', '', text); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function fmtInt(n) { return Number(n || 0).toLocaleString('zh-CN'); }
  function fmtBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(2) + ' MB';
  }
  function fmtTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  function clock() {
    var d = new Date();
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  function isTyping(e) {
    var t = e.target;
    if (!t || !t.tagName) return false;
    return t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable;
  }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  var BOX_HINT = {
    solid: '实心', hollow: '空心（只留外壳）', wall: '四壁（不含上下）',
    floor: '底板（最底一层）', roof: '顶板（最顶一层）'
  };

  var TOOL_SVG = {
    place:   '<svg viewBox="0 0 18 18"><path d="M9 2.2 15 5.6v6.8L9 15.8 3 12.4V5.6L9 2.2Z"/><path d="M9 9.2 15 5.6M9 9.2 3 5.6M9 9.2v6.6"/></svg>',
    erase:   '<svg viewBox="0 0 18 18"><path d="m10.5 3.2 4.3 4.3a1.4 1.4 0 0 1 0 2L9.4 15H5.2l-2-2a1.4 1.4 0 0 1 0-2l7.3-7.8Z"/><path d="M7.2 6.8 11.4 11M4 15h11"/></svg>',
    box:     '<svg viewBox="0 0 18 18"><rect x="3" y="5.5" width="8.5" height="9.5" rx="1"/><path d="M6.5 5.5V3.2h8.5v9.3h-3.5M11.5 5.5 15 3.2M11.5 15 15 12.5"/></svg>',
    pick:    '<svg viewBox="0 0 18 18"><path d="m11.2 4.2 2.6 2.6-6.9 6.9-3.1.5.5-3.1 6.9-6.9Z"/><path d="m10 3 5 5M12.2 2.8a1.4 1.4 0 0 1 2 0l1 1a1.4 1.4 0 0 1 0 2l-1.4 1.4-3-3 1.4-1.4Z"/></svg>',
    shape:   '<svg viewBox="0 0 18 18"><ellipse cx="9" cy="4.6" rx="5.2" ry="2.2"/><path d="M3.8 4.6v8.8c0 1.2 2.3 2.2 5.2 2.2s5.2-1 5.2-2.2V4.6"/></svg>',
    fill:    '<svg viewBox="0 0 18 18"><path d="m3.5 9.6 5.4-5.4 5.2 5.2-4.4 4.4a1.6 1.6 0 0 1-2.3 0L3.5 9.6Z"/><path d="M7.4 2.8 10 5.4M14.5 11.6s1.5 1.8 1.5 2.8a1.5 1.5 0 0 1-3 0c0-1 1.5-2.8 1.5-2.8Z"/></svg>',
    replace: '<svg viewBox="0 0 18 18"><path d="M3 6.2h10.5M10.5 3.2l3 3-3 3M15 11.8H4.5M7.5 8.8l-3 3 3 3"/></svg>',
    select:  '<svg viewBox="0 0 18 18"><path d="M3 5.5V3h2.5M12.5 3H15v2.5M15 12.5V15h-2.5M5.5 15H3v-2.5M8 3h2M8 15h2M3 8v2M15 8v2"/></svg>',
    measure: '<svg viewBox="0 0 18 18"><path d="M3 13 13 3l2 2L5 15 3 13Z"/><path d="M6.3 9.7 7.6 11M8.6 7.4 9.9 8.7M10.9 5.1 12.2 6.4"/></svg>',
    anchor:  '<svg viewBox="0 0 18 18"><circle cx="9" cy="9" r="3.4"/><path d="M9 2.2v3M9 12.8v3M2.2 9h3M12.8 9h3"/><circle cx="9" cy="9" r="1" fill="currentColor"/></svg>'
  };

  function iconSpan(svg) {
    var s = el('span', 'ico');
    s.innerHTML = svg;
    return s;
  }

  var TABS = ['blocks', 'tools', 'history', 'view', 'project', 'export', 'help'];

  /* 菜单定义：cmd 对应 UI.cmd 里的动作；key 只用于显示 */
  var MENUS = [
    { name: '文件', items: [
      { label: '新建工程…', cmd: 'file.new' },
      { label: '打开工程列表', cmd: 'file.open' },
      { label: '立即保存', cmd: 'file.save', key: 'Ctrl+S' },
      { label: '另存为…', cmd: 'file.saveAs' },
      { sep: true },
      { label: '导入工程文件…', cmd: 'file.import' },
      { label: '导出工程文件', cmd: 'file.export' },
      { label: '导出方块定义表（JSON）', cmd: 'file.tableJson' },
      { label: '导出方块定义表（CSV）', cmd: 'file.tableCsv' },
      { sep: true },
      { label: '导出建图脚本…', cmd: 'file.exportLua' },
      { label: '刷新工程列表', cmd: 'file.refresh' }
    ] },
    { name: '编辑', items: [
      { label: '撤销', cmd: 'edit.undo', key: 'Ctrl+Z' },
      { label: '重做', cmd: 'edit.redo', key: 'Ctrl+Y' },
      { sep: true },
      { label: '命令面板…', cmd: 'cmd.palette', key: 'Ctrl+K' },
      { sep: true },
      { label: '取消当前操作', cmd: 'edit.cancel', key: 'Esc' },
      { label: '取消选区', cmd: 'edit.clearSel' }
    ] },
    { name: '选择', items: [
      { label: '选区工具', cmd: 'sel.tool', key: 'O' },
      { sep: true },
      { label: '复制', cmd: 'sel.copy' },
      { label: '剪切', cmd: 'sel.cut' },
      { label: '粘贴', cmd: 'sel.paste' },
      { sep: true },
      { label: '旋转 90°', cmd: 'sel.rotate' },
      { label: '镜像 X 轴', cmd: 'sel.mirrorX' },
      { label: '镜像 Z 轴', cmd: 'sel.mirrorZ' },
      { sep: true },
      { label: '填满选区', cmd: 'sel.fill' },
      { label: '选区替换成当前方块', cmd: 'sel.replace' },
      { label: '清空选区', cmd: 'sel.erase' },
      { sep: true },
      { label: '存为蓝图文件…', cmd: 'sel.bpSave' },
      { label: '载入蓝图文件…', cmd: 'sel.bpLoad' }
    ] },
    { name: '搭建', items: [
      { label: '放置', cmd: 'build.place', key: 'Z' },
      { label: '拆除', cmd: 'build.erase', key: 'X' },
      { label: '盒体', cmd: 'build.box', key: 'C' },
      { label: '吸管', cmd: 'build.pick', key: 'V' },
      { sep: true },
      { label: '造型（圆柱 / 球 / 斜坡…）', cmd: 'build.shape', key: 'R' },
      { label: '填充连通区域', cmd: 'build.fill', key: 'U' },
      { label: '替换同类方块', cmd: 'build.replace', key: 'I' },
      { sep: true },
      { label: '测量两点距离', cmd: 'build.measure', key: 'L' },
      { label: '设置基准点 / 生成地形', cmd: 'build.anchor', key: 'K' },
      { label: '交换主 / 副材质', cmd: 'build.swap', key: 'Shift+X' },
      { sep: true },
      { label: '锁定表层 (Y ≤ 6 不可破坏)', cmd: 'build.protectSurface', check: 'protectSurface' },
      { label: '连铺（拖动连续放置 / 拆除）', cmd: 'build.paint', key: 'Alt+拖动', check: 'paint' },
      { label: '对称搭建：X 轴', cmd: 'build.mirrorX', check: 'mirrorX' },
      { label: '对称搭建：Z 轴', cmd: 'build.mirrorZ', check: 'mirrorZ' },
      { sep: true },
      { label: '沿 X 阵列', cmd: 'sel.arrayX' },
      { label: '沿 Y 阵列', cmd: 'sel.arrayY' },
      { label: '沿 Z 阵列', cmd: 'sel.arrayZ' }
    ] },
    { name: '视图', items: [
      { label: '四视图同屏', cmd: 'view.quad', key: 'Y', check: 'quad' },
      { sep: true },
      { label: '透视', cmd: 'view.persp' },
      { label: '顶视', cmd: 'view.top' },
      { label: '前视', cmd: 'view.front' },
      { label: '侧视', cmd: 'view.side' },
      { label: '等轴测', cmd: 'view.iso' },
      { sep: true },
      { label: '单格边线', cmd: 'view.grid', key: 'G', check: 'grid' },
      { label: '方块 AO', cmd: 'view.ao', check: 'ao' },
      { label: '区块边界', cmd: 'view.chunk', key: 'B', check: 'chunk' },
      { label: '基准标记', cmd: 'view.markers', key: 'M', check: 'markers' },
      { label: '剖切', cmd: 'view.slice', key: 'H', check: 'sliceOn' },
      { sep: true },
      { label: '拉近', cmd: 'view.zoomIn' },
      { label: '拉远', cmd: 'view.zoomOut' },
      { label: '看全所有改动', cmd: 'view.fit' }
    ] },
    { name: '导航', items: [
      { label: '回到基准点', cmd: 'nav.origin', key: 'Home' },
      { label: '聚焦光标方块', cmd: 'nav.focus', key: 'T' },
      { label: '跳到坐标…', cmd: 'nav.goto' },
      { label: '飞行模式', cmd: 'nav.fly', key: 'F' },
      { sep: true },
      { label: '左转 90°', cmd: 'nav.rotL' },
      { label: '右转 90°', cmd: 'nav.rotR' },
      { label: '抬头', cmd: 'nav.tiltU' },
      { label: '低头', cmd: 'nav.tiltD' }
    ] },
    { name: '窗口', items: [
      { label: '折叠 / 展开右侧面板', cmd: 'win.collapsePanel', key: 'Tab' },
      { label: '打开历史记录', cmd: 'win.history' },
      { sep: true },
      { label: '工具箱', cmd: 'win.toolbox', check: 'win.toolbox' },
      { label: '右侧检查器', cmd: 'win.inspector', check: 'win.inspector' },
      { label: '输出抽屉', cmd: 'win.dock', check: 'win.dock' },
      { label: '镜头导航盘', cmd: 'win.nav', check: 'win.nav' },
      { label: '状态栏', cmd: 'win.status', check: 'win.status' }
    ] },
    { name: '帮助', items: [
      { label: '操作与快捷键', cmd: 'help.keys' },
      { label: '上手引导', cmd: 'help.guide' }
    ] }
  ];

  var UI = {
    hotbar: [],
    slot: 0,
    blkCat: 'all',
    blkLimit: 120,
    settings: null,
    saveState: 'idle',
    saveText: '—',
    storageMode: 'local',
    preset: 'persp',
    _fps: 60, _hudAcc: 1, _statAcc: 1, _texts: Object.create(null),
    _modalCb: null, _modalInput: false, _dropDepth: 0,
    _menuOpen: -1,

    defaultSettings: function () {
      return { grid: true, ao: true, chunk: false, markers: true, sliceOn: false, sliceY: W.Y_MAX, radius: R.VIEW_RADIUS };
    },

    defaultHotbar: function () {
      var B = SBW.BLOCK;
      return [B.GRASS, B.STONE_BRICK, B.BRICK, B.PLANKS, B.LOG, B.GLASS, B.ROOF, B.PLASTER, B.CONCRETE]
        .map(function (v) { return v || Blocks.byKey.GRASS.classId; });
    },

    /* ------------------------------ 命令表 ------------------------------ */

    cmd: {
      'file.new': function () { $('pjNew').click(); },
      'file.open': function () { UI.showTab('project'); },
      'file.save': function () { SBW.App.saveNow(true); },
      'file.saveAs': function () { $('pjSaveAs').click(); },
      'file.import': function () { $('pjImport').click(); },
      'file.export': function () { $('pjExport').click(); },
      'file.tableJson': function () { $('pjTabJson').click(); },
      'file.tableCsv': function () { $('pjTabCsv').click(); },
      'file.exportLua': function () { UI.showTab('export'); UI.runExport(); },
      'file.refresh': function () { UI.refreshProjectList(); },

      'edit.undo': function () { UI.undo(); },
      'edit.redo': function () { UI.redo(); },
      'edit.cancel': function () {
        if (!Tools.cancel() && Tools.sel) Tools.selClear();
      },
      'edit.clearSel': function () { Tools.selClear(); },

      'sel.tool': function () { Tools.setTool('select'); },
      'sel.copy': function () { Tools.selCopy(); },
      'sel.cut': function () { Tools.selCut(); },
      'sel.paste': function () {
        if (!Tools.clip || !Tools.clip.cells.length) { UI.toast('剪贴板是空的：先框选再复制', 'warn'); return; }
        Tools.pasting = true;
        Tools.tool = 'select';
        Tools.boxAnchor = null;
        UI.onToolChange();
        UI.toast('点击任意位置粘贴（Esc 取消）', 'info');
      },
      'sel.rotate': function () { Tools.clipRotate(); },
      'sel.mirrorX': function () { Tools.clipMirror('x'); },
      'sel.mirrorZ': function () { Tools.clipMirror('z'); },
      'sel.erase': function () { Tools.selErase(); },
      'sel.fill': function () { Tools.selFill(); },
      'sel.replace': function () { Tools.selReplace(); },
      'sel.arrayX': function () { UI.runArray('x'); },
      'sel.arrayY': function () { UI.runArray('y'); },
      'sel.arrayZ': function () { UI.runArray('z'); },
      'sel.bpSave': function () { UI.exportBlueprintPrompt(); },
      'sel.bpLoad': function () { if ($('bpImportInput')) $('bpImportInput').click(); },

      'build.place': function () { Tools.setTool('place'); },
      'build.erase': function () { Tools.setTool('erase'); },
      'build.box': function () { Tools.setTool('box'); },
      'build.pick': function () { Tools.setTool('pick'); },
      'build.shape': function () { Tools.setTool('shape'); },
      'build.fill': function () { Tools.setTool('fill'); },
      'build.replace': function () { Tools.setTool('replace'); },
      'build.measure': function () { Tools.setTool('measure'); },
      'build.anchor': function () { Tools.setTool('anchor'); },
      'build.swap': function () { UI.swapBlocks(); },
      'build.protectSurface': function () {
        Tools.setProtectSurface(!Tools.protectSurface);
        UI.toast(Tools.protectSurface
          ? '已开启表层保护：Y ≤ 6 不可破坏（Y > 6 放置的基岩仍可破坏）'
          : '已解锁表层：Y = 1..6 可破坏（Y = 0 底层基岩永不可破坏）',
          Tools.protectSurface ? 'ok' : 'warn');
        SBW.App.markDirty();
      },

      /* ---- 搭建辅助：连铺 / 对称 ---- */
      'build.paint': function () {
        Tools.paintMode = !Tools.paintMode;
        if (Tools.paintMode && !Tools.paintable()) {
          UI.toast('连铺只对「放置」和「拆除 · 单点」生效，已切到放置', 'info');
          Tools.setTool('place');
        }
        UI.toast(Tools.paintMode
          ? '连铺已开启：左键拖动连续放置/拆除（松开合并为一次撤销）'
          : '连铺已关闭', Tools.paintMode ? 'ok' : 'info');
        UI.onToolChange();
      },
      'build.mirrorX': function () { UI.toggleMirror('x'); },
      'build.mirrorZ': function () { UI.toggleMirror('z'); },

      'view.quad': function () { UI.setQuad(Renderer.layout !== 'quad'); },

      'view.persp': function () { UI.setPreset('persp'); },
      'view.top': function () { UI.setPreset('top'); },
      'view.front': function () { UI.setPreset('front'); },
      'view.side': function () { UI.setPreset('side'); },
      'view.iso': function () { UI.setPreset('iso'); },
      'view.grid': function () { UI.toggleSetting('grid'); },
      'view.ao': function () { UI.toggleSetting('ao'); },
      'view.chunk': function () { UI.toggleSetting('chunk'); },
      'view.markers': function () { UI.toggleSetting('markers'); },
      'view.slice': function () { UI.toggleSetting('sliceOn'); },
      'view.zoomIn': function () { Camera.zoom(0.8); },
      'view.zoomOut': function () { Camera.zoom(1.25); },
      'view.fit': function () { UI.fitAll(); },

      'nav.origin': function () { var o = SBW.World.origin; Camera.goTo(o.x, o.y, o.z); },
      'nav.focus': function () { UI.focusHover(); },
      'nav.goto': function () { UI.showTab('view'); setTimeout(function () { $('goX').focus(); $('goX').select(); }, 60); },
      'nav.fly': function () { Camera.toggleFly(); },
      'nav.rotL': function () { Camera.orbit(-Math.PI / 2, 0); },
      'nav.rotR': function () { Camera.orbit(Math.PI / 2, 0); },
      'nav.tiltU': function () { Camera.orbit(0, -0.26); },
      'nav.tiltD': function () { Camera.orbit(0, 0.26); },
      'nav.fwd': function () { Camera.nudge(0, 0, UI.navStep()); },
      'nav.back': function () { Camera.nudge(0, 0, -UI.navStep()); },
      'nav.left': function () { Camera.nudge(-UI.navStep(), 0, 0); },
      'nav.right': function () { Camera.nudge(UI.navStep(), 0, 0); },
      'nav.up': function () { Camera.nudge(0, UI.navStep() * 0.5, 0); },
      'nav.down': function () { Camera.nudge(0, -UI.navStep() * 0.5, 0); },

      'win.toolbox': function () { UI.toggleWin('no-tbx'); },
      'win.inspector': function () { UI.toggleWin('no-insp'); },
      'win.dock': function () { UI.toggleWin('no-dock'); },
      'win.nav': function () { UI.toggleWin('no-nav'); },
      'win.status': function () { UI.toggleWin('no-status'); },
      'win.collapsePanel': function () { document.body.classList.toggle('panel-collapsed'); },
      'win.history': function () { UI.showTab('history'); },

      'help.keys': function () { UI.showTab('help'); },
      'help.guide': function () { UI.showGuide(true); },
      'cmd.palette': function () { UI.openPalette(); }
    },

    toggleMirror: function (axis) {
      var m = Tools.mirror;
      var on = axis === 'x' ? !m.x : !m.z;
      Tools.setMirror(axis === 'x' ? on : m.x, axis === 'z' ? on : m.z);
      UI.toast((on ? '已开启' : '已关闭') + ' ' + axis.toUpperCase() + ' 轴对称搭建（镜像面在 ' +
        (axis === 'x' ? m.ax : m.az) + '）', on ? 'ok' : 'info');
      UI.onToolChange();
    },

    setQuad: function (on) {
      Renderer.setLayout(on ? 'quad' : 'single');
      var vb = $('vbQuad');
      if (vb) vb.classList.toggle('on', !!on);
      UI.toast(on ? '四视图：左上顶视、右上前视、左下侧视、右下透视；辅助视图里左键拖动是平移' : '已回到单视口', 'info');
      UI.onToolChange();
    },

    navStep: function () { return Math.max(2, Math.round(Camera.dist * 0.22)); },

    run: function (name) {
      var f = this.cmd[name];
      if (!f) { this.toast('未实现的命令：' + name, 'warn'); return; }
      try {
        f();
      } catch (e) {
        this.toast('命令出错（' + name + '）：' + (e && e.message ? e.message : e), 'err');
        if (window.console) console.error(e);
      }
    },

    /* ------------------------------ 启动 ------------------------------ */

    init: function () {
      this.settings = this.defaultSettings();
      this.hotbar = this.defaultHotbar();
      Tools.blockId = this.hotbar[0];
      Tools.blockId2 = SBW.BLOCK.STONE_BRICK || this.hotbar[1] || this.hotbar[0];
      this._buildMenus();
      this._buildToolbox();
      this._buildSegs();
      this._bindCommands();
      this._bindTabs();
      this._bindDock();
      this._bindBlocks();
      this._bindView();
      this._bindLocate();
      this._bindToolOpts();
      this._bindAssist();
      this._bindPalette();
      this._bindCtx();
      this._bindGuide();
      this._bindSecCollapse();
      this._bindProject();
      this._bindExport();
      this._bindModal();
      this._bindKeys();
      this._bindDrop();
      this._bindResize();

      Tools.onChange = function () { UI.onToolChange(); };
      Tools.onToast = function (m, k) { UI.toast(m, k); };
      Tools.onMirror = function () { UI.onToolChange(); };
      SBW.History.onChange = function () { UI.refreshHistory(); };
      Camera.onClick = function (button, e) { UI.onCanvasClick(button, e); };
      Camera.onDoubleClick = function (e) { if (e.button === 1) UI.focusHover(); };
      Camera.onWheel = function (dir) { UI.cycleSlot(dir); };
      Camera.onPaintStart = function (e) { Tools.beginStroke(); UI.onCanvasClick(0, e); };
      Camera.onPaint = function (e) { UI.onCanvasPaint(e); };
      Camera.onPaintEnd = function () {
        var n = Tools.endStroke();
        if (n > 1) UI.toast('连铺 ' + n + ' 格（可一次撤销）', 'ok');
      };
      Camera.onBoxNudge = function () { Tools.updateHover(); };
      Camera.onModeChange = function (mode) { UI.onModeChange(mode); };
      Camera.onPointerLockFail = function () { UI.toast('浏览器未授予指针锁定，无法进入飞行模式', 'warn'); };

      this.refreshCategories();
      this.renderPatBlock2();
      this.refreshPalette();
      this.applySettings();
      this.onToolChange();
      this.refreshHistory();
      this._syncChromeButtons();
      this.log('工作台就绪：已载入 ' + Blocks.count + ' 种迷你世界官方固定方块 ID，可直接搭建并导出建图脚本。', 'ok');
    },

    onReady: function () {
      var gate = $('gate');
      gate.classList.add('done');
      setTimeout(function () { gate.classList.add('hid'); }, 500);
      this.refreshProjectList();
      this.showGuide();          // 第一次打开时给一份上手引导（可关，且不再提示）
    },

    /* ------------------------------ 菜单栏 ------------------------------ */

    _buildMenus: function () {
      var host = $('menubar');
      host.textContent = '';
      var logo = el('div', 'mb-logo');
      logo.title = '沙盒地形工作台';
      logo.innerHTML = '<svg viewBox="0 0 18 18"><path d="M9 2 15.2 5.5v7L9 16 2.8 12.5v-7L9 2Z"/><path d="M9 9 15.2 5.5M9 9 2.8 5.5M9 9v7"/></svg>';
      host.appendChild(logo);

      var self = this;
      MENUS.forEach(function (m, idx) {
        var b = el('button', 'mb', m.name);
        b.setAttribute('data-menu', String(idx));
        b.addEventListener('click', function (e) {
          e.stopPropagation();
          self._openMenu(self._menuOpen === idx ? -1 : idx);
        });
        b.addEventListener('mouseenter', function () {
          if (self._menuOpen >= 0 && self._menuOpen !== idx) self._openMenu(idx);
        });
        host.appendChild(b);
      });

      host.appendChild(el('div', 'mb-fill'));

      var right = el('div', 'mb-right');

      var saveBtn = el('button', 'mb-save');
      saveBtn.title = '立即保存 (Ctrl+S)';
      saveBtn.setAttribute('data-cmd', 'file.save');
      saveBtn.innerHTML = '<svg viewBox="0 0 16 16"><path d="M3 2.5h8l2.5 2.5V13a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1Z"/><path d="M5.5 2.5v3.5h5V2.5M5 14v-4h6v4"/></svg><span>保存</span>';
      right.appendChild(saveBtn);

      var cmdBtn = el('button', 'mb-cmd');
      cmdBtn.title = '命令面板：搜工具、命令与方块 (Ctrl+K)';
      cmdBtn.setAttribute('data-cmd', 'cmd.palette');
      cmdBtn.innerHTML = '<svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/></svg><span>搜命令</span><kbd>Ctrl+K</kbd>';
      right.appendChild(cmdBtn);

      var proj = el('button', 'mb-proj');
      proj.title = '点击打开工程管理面板';
      proj.setAttribute('data-cmd', 'file.open');
      var dot = el('span', 'dot');
      dot.id = 'mbProjDot';
      var pb = el('b', '', '—');
      pb.id = 'mbProj';
      proj.appendChild(dot);
      proj.appendChild(pb);
      right.appendChild(proj);

      host.appendChild(right);

      document.addEventListener('click', function (e) {
        if (self._menuOpen < 0) return;
        if (e.target.closest && e.target.closest('#menuDrop')) return;
        self._openMenu(-1);
      });
    },

    _openMenu: function (idx) {
      var drop = $('menuDrop');
      var btns = $('menubar').querySelectorAll('.mb');
      for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', i === idx);
      this._menuOpen = idx;
      if (idx < 0) { drop.classList.add('hid'); return; }

      var self = this;
      drop.textContent = '';
      MENUS[idx].items.forEach(function (it) {
        if (it.sep) { drop.appendChild(el('div', 'msep')); return; }
        var b = el('button', 'mi');
        var ck = el('span', 'ck', '');
        if (it.check) {
          var on = self.isChecked(it.check);
          ck.textContent = on ? '✓' : '';
        }
        b.appendChild(ck);
        b.appendChild(el('span', '', it.label));
        if (it.key) b.appendChild(el('span', 'mk', it.key));
        b.addEventListener('click', function (e) {
          e.stopPropagation();
          self._openMenu(-1);
          self.run(it.cmd);
        });
        drop.appendChild(b);
      });

      var r = btns[idx].getBoundingClientRect();
      drop.style.left = Math.round(r.left) + 'px';
      drop.style.top = Math.round(r.bottom) + 'px';
      drop.classList.remove('hid');
    },

    _winClass: function (cmd) {
      return { 'win.toolbox': 'no-tbx', 'win.inspector': 'no-insp', 'win.dock': 'no-dock',
               'win.nav': 'no-nav', 'win.status': 'no-status' }[cmd] || 'no-' + cmd;
    },

    /* 菜单勾选状态：窗口显隐、视图设置、以及搭建辅助开关 */
    isChecked: function (name) {
      if (name.indexOf('win.') === 0) return !document.body.classList.contains(this._winClass(name));
      if (name === 'paint') return !!Tools.paintMode;
      if (name === 'protectSurface') return !!Tools.protectSurface;
      if (name === 'mirrorX') return !!Tools.mirror.x;
      if (name === 'mirrorZ') return !!Tools.mirror.z;
      if (name === 'quad') return Renderer.layout === 'quad';
      return !!this.settings[name];
    },

    toggleWin: function (cls) {
      document.body.classList.toggle(cls);
      this._syncChromeButtons();
    },

    _syncChromeButtons: function () {
      var dockOpen = !document.body.classList.contains('no-dock');
      var navOpen = !document.body.classList.contains('no-nav');
      if ($('sbDockBtn')) $('sbDockBtn').classList.toggle('on', dockOpen);
      if ($('dockToggle')) $('dockToggle').textContent = dockOpen ? '收起' : '展开';
      if ($('vbNavBtn')) $('vbNavBtn').classList.toggle('on', navOpen);
    },

    /* ------------------------------ 工具箱 / 属性选项栏 ------------------------------ */

    _buildToolbox: function () {
      var host = $('toolboxTools');
      host.textContent = '';
      var groups = {};
      Tools.TOOLS.forEach(function (t) {
        (groups[t.group] = groups[t.group] || []).push(t);
      });
      Tools.TOOL_GROUPS.forEach(function (g) {
        if (!groups[g]) return;
        var box = el('div', 'tbx-group');
        groups[g].forEach(function (t) {
          var b = el('button', 'tx');
          b.setAttribute('data-tool', t.id);
          b.setAttribute('aria-label', t.name);
          b.title = t.name + ' (' + t.key + ')' + (t.desc ? ' — ' + t.desc : '');
          b.appendChild(iconSpan(TOOL_SVG[t.id] || ''));
          b.appendChild(el('span', 'nm', t.name));
          b.appendChild(kbd(t.key));
          box.appendChild(b);
        });
        host.appendChild(box);
      });

      var br = $('brushSeg');
      if (br) {
        br.textContent = '';
        Tools.BRUSHES.forEach(function (n) {
          var b = el('button', '', String(n));
          b.setAttribute('data-brush', String(n));
          b.title = '笔刷尺寸 ' + n + '×' + n;
          br.appendChild(b);
        });
        br.addEventListener('click', function (e) {
          var b = e.target.closest('button[data-brush]');
          if (!b) return;
          Tools.brush = Number(b.getAttribute('data-brush'));
          UI.onToolChange();
        });
      }

      /* 选项栏里的「拆除方式」切换 */
      var em = $('eraseModeSegTb');
      if (em) {
        em.textContent = '';
        [{ id: 'point', name: '单点' }, { id: 'box', name: '盒体' }].forEach(function (m) {
          var b = el('button', '', m.name);
          b.setAttribute('data-emode', m.id);
          b.title = m.id === 'box' ? '盒体拆除：三步框一块整体拆掉' : '单点 / 笔刷拆除';
          em.appendChild(b);
        });
        em.addEventListener('click', function (e) {
          var b = e.target.closest('button[data-emode]');
          if (!b) return;
          Tools.eraseMode = b.getAttribute('data-emode');
          Tools.boxAnchor = null;
          Tools.boxCorner = null;
          Tools.setTool('erase');
        });
      }

      /* 全局搭建辅助：对称 / 连铺 / 物理 */
      var ms = $('mirrorSegTb');
      if (ms) {
        ms.textContent = '';
        [{ id: 'x', name: 'X' }, { id: 'z', name: 'Z' }].forEach(function (a) {
          var b = el('button', '', a.name);
          b.setAttribute('data-mirror', a.id);
          b.title = '对称搭建：沿 ' + a.name + ' 轴镜像';
          ms.appendChild(b);
        });
        ms.addEventListener('click', function (e) {
          var b = e.target.closest('button[data-mirror]');
          if (!b) return;
          UI.run(b.getAttribute('data-mirror') === 'x' ? 'build.mirrorX' : 'build.mirrorZ');
        });
      }
      if ($('paintToggle')) $('paintToggle').addEventListener('click', function () { UI.run('build.paint'); });

      this._buildOptionsBar();
    },

    /* Photoshop 顶部上下文工具选项栏 */
    _buildOptionsBar: function () {
      var S = SBW.Shapes;

      var obm = $('optBoxModeSeg');
      if (obm) {
        obm.textContent = '';
        Tools.BOX_MODES.forEach(function (m) {
          var b = el('button', '', m.name);
          b.setAttribute('data-mode', m.id);
          obm.appendChild(b);
        });
        obm.addEventListener('click', function (e) {
          var b = e.target.closest('button[data-mode]');
          if (!b) return;
          Tools.boxMode = b.getAttribute('data-mode');
          Tools.boxAnchor = null;
          Tools.boxCorner = null;
          UI.onToolChange();
          SBW.App.markDirty();
        });
      }

      var oba = $('optBoxActSeg');
      if (oba) {
        oba.textContent = '';
        [{ id: 'fill', name: '填充' }, { id: 'clear', name: '清空' }].forEach(function (a) {
          var b = el('button', '', a.name);
          b.setAttribute('data-act', a.id);
          oba.appendChild(b);
        });
        oba.addEventListener('click', function (e) {
          var b = e.target.closest('button[data-act]');
          if (!b) return;
          Tools.boxAction = b.getAttribute('data-act');
          Tools.boxAnchor = null;
          Tools.boxCorner = null;
          UI.onToolChange();
          SBW.App.markDirty();
        });
      }

      var osSel = $('optShapeSel');
      if (osSel) {
        osSel.textContent = '';
        S.SHAPES.forEach(function (s) {
          var o = el('option', '', s.name);
          o.value = s.id;
          osSel.appendChild(o);
        });
        osSel.addEventListener('change', function () {
          Tools.shape = this.value;
          Tools.setTool('shape');
          UI.onToolChange();
        });
      }

      var osAx = $('optShapeAxisSeg');
      if (osAx) {
        osAx.textContent = '';
        [{ id: 'y', name: 'Y' }, { id: 'x', name: 'X' }, { id: 'z', name: 'Z' }].forEach(function (a) {
          var b = el('button', '', a.name);
          b.setAttribute('data-axis', a.id);
          osAx.appendChild(b);
        });
        osAx.addEventListener('click', function (e) {
          var b = e.target.closest('button[data-axis]');
          if (!b) return;
          Tools.shapeAxis = b.getAttribute('data-axis');
          UI.onToolChange();
        });
      }

      var osDir = $('optShapeDirSeg');
      if (osDir) {
        osDir.textContent = '';
        S.DIRS.forEach(function (d) {
          var b = el('button', '', d.name);
          b.setAttribute('data-dir', d.id);
          osDir.appendChild(b);
        });
        osDir.addEventListener('click', function (e) {
          var b = e.target.closest('button[data-dir]');
          if (!b) return;
          Tools.shapeDir = b.getAttribute('data-dir');
          UI.onToolChange();
        });
      }

      if ($('optShapeHollowBtn')) {
        $('optShapeHollowBtn').addEventListener('click', function () {
          Tools.shapeHollow = !Tools.shapeHollow;
          UI.onToolChange();
        });
      }

      var opSel = $('optPatternSel');
      if (opSel) {
        opSel.textContent = '';
        Tools.PATTERNS.forEach(function (p) {
          var o = el('option', '', p.name);
          o.value = p.id;
          opSel.appendChild(o);
        });
        opSel.addEventListener('change', function () {
          Tools.pattern = this.value;
          UI.onToolChange();
        });
      }

      if ($('optBlock2Btn')) {
        $('optBlock2Btn').addEventListener('click', function () {
          UI.swapBlocks();
        });
      }
      if ($('optMeasureClear')) {
        $('optMeasureClear').addEventListener('click', function () { Tools.clearMeasure(); });
      }

      /* 基准点工具选项栏绑定 */
      var oam = $('optAnchorModeSeg');
      if (oam) {
        oam.textContent = '';
        [{ id: 'above', name: '面外侧' }, { id: 'cell', name: '命中格' }].forEach(function (it) {
          var b = el('button', '', it.name);
          b.setAttribute('data-am', it.id);
          oam.appendChild(b);
        });
        oam.addEventListener('click', function (e) {
          var b = e.target.closest('button[data-am]');
          if (!b) return;
          Tools.anchorClickMode = b.getAttribute('data-am');
          UI.onToolChange();
        });
      }
      if ($('optAnchorApply')) {
        $('optAnchorApply').addEventListener('click', function () {
          var y = Math.round(Number($('optAnchorY').value));
          if (!isFinite(y)) return;
          Tools.setOriginAt(0, y, 0);
        });
      }
      if ($('optAnchorReset')) {
        $('optAnchorReset').addEventListener('click', function () {
          Tools.setOriginAt(0, W.ORIGIN.y, 0);
        });
      }
      if ($('optTerrStyle')) {
        $('optTerrStyle').addEventListener('change', function () { Tools.terrainStyle = this.value; });
      }
      if ($('optTerrRadius')) {
        $('optTerrRadius').addEventListener('change', function () { Tools.terrainRadius = Number(this.value) || 16; });
      }
      if ($('optTerrHeight')) {
        $('optTerrHeight').addEventListener('change', function () {
          var v = Math.max(1, Math.min(64, Math.round(Number(this.value) || 8)));
          this.value = String(v);
          Tools.terrainHeight = v;
        });
      }
      if ($('optTerrRun')) {
        $('optTerrRun').addEventListener('click', function () {
          Tools.generateTerrain({
            style: $('optTerrStyle') ? $('optTerrStyle').value : Tools.terrainStyle,
            radius: $('optTerrRadius') ? Number($('optTerrRadius').value) : Tools.terrainRadius,
            height: $('optTerrHeight') ? Number($('optTerrHeight').value) : Tools.terrainHeight
          });
        });
      }
    },

    swapBlocks: function () {
      var a = Tools.blockId, b = Tools.blockId2;
      if (!Blocks.byId[b]) return;
      Tools.blockId2 = a;
      this.hotbar[this.slot] = b;
      Tools.setBlock(b);
      this.refreshPalette();
      var t = Blocks.get(b);
      if (t) this.toast('已交换主/副材质：当前「' + t.name + '」', 'info');
    },

    _buildSegs: function () {
      var seg = $('toolSeg'), tb = $('toolbar');
      Tools.TOOLS.forEach(function (t) {
        if (seg) {
          var b = el('button', '', t.name);
          b.setAttribute('data-tool', t.id);
          b.title = t.desc || '';
          b.appendChild(kbd(t.key));
          seg.appendChild(b);
        }
        if (tb) {
          var h = el('button', 'tbtn', t.name);
          h.setAttribute('data-tool', t.id);
          h.title = t.desc || '';
          h.appendChild(kbd(t.key));
          tb.appendChild(h);
        }
      });
      Tools.BOX_MODES.forEach(function (m) {
        var b = el('button', '', m.name);
        b.setAttribute('data-mode', m.id);
        $('boxModeSeg').appendChild(b);
      });
      [{ id: 'fill', name: '填充' }, { id: 'clear', name: '清空' }].forEach(function (a) {
        var b = el('button', '', a.name);
        b.setAttribute('data-act', a.id);
        $('boxActSeg').appendChild(b);
      });
      [{ id: 'point', name: '单点 / 笔刷' }, { id: 'box', name: '盒体拆除' }].forEach(function (m) {
        var b = el('button', '', m.name);
        b.setAttribute('data-emode', m.id);
        $('eraseModeSeg').appendChild(b);
      });

      var S = SBW.Shapes;
      S.SHAPES.forEach(function (s) {
        var b = el('button', '', s.name);
        b.setAttribute('data-shape', s.id);
        $('shapeSeg').appendChild(b);
      });
      S.AXES.forEach(function (a) {
        var b = el('button', '', a.name);
        b.setAttribute('data-axis', a.id);
        $('shapeAxisSeg').appendChild(b);
      });
      S.DIRS.forEach(function (d) {
        var b = el('button', '', d.name);
        b.setAttribute('data-dir', d.id);
        $('shapeDirSeg').appendChild(b);
      });
      Tools.PATTERNS.forEach(function (p) {
        var b = el('button', '', p.name);
        b.setAttribute('data-pat', p.id);
        $('patternSeg').appendChild(b);
      });

      function toolClick(e) {
        var b = e.target.closest('button[data-tool]');
        if (b) Tools.setTool(b.getAttribute('data-tool'));
      }
      if (seg) seg.addEventListener('click', toolClick);
      if (tb) tb.addEventListener('click', toolClick);
      $('toolboxTools').addEventListener('click', toolClick);
      $('boxModeSeg').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-mode]');
        if (!b) return;
        Tools.boxMode = b.getAttribute('data-mode');
        Tools.boxAnchor = null;
        Tools.boxCorner = null;
        UI.onToolChange();
        SBW.App.markDirty();
      });
      $('boxActSeg').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-act]');
        if (!b) return;
        Tools.boxAction = b.getAttribute('data-act');
        Tools.boxAnchor = null;
        Tools.boxCorner = null;
        UI.onToolChange();
        SBW.App.markDirty();
      });
      $('eraseModeSeg').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-emode]');
        if (!b) return;
        Tools.eraseMode = b.getAttribute('data-emode');
        Tools.boxAnchor = null;
        Tools.boxCorner = null;
        UI.onToolChange();
        SBW.App.markDirty();
      });
      $('hotbar').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-slot]');
        if (b) UI.setSlot(Number(b.getAttribute('data-slot')));
      });
    },

    _bindToolOpts: function () {
      $('shapeSeg').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-shape]');
        if (!b) return;
        Tools.shape = b.getAttribute('data-shape');
        Tools.setTool('shape');
        UI.onToolChange();
      });
      $('shapeAxisSeg').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-axis]');
        if (!b) return;
        Tools.shapeAxis = b.getAttribute('data-axis');
        UI.onToolChange();
      });
      $('shapeDirSeg').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-dir]');
        if (!b) return;
        Tools.shapeDir = b.getAttribute('data-dir');
        UI.onToolChange();
      });
      $('shapeHollow').addEventListener('change', function () {
        Tools.shapeHollow = this.checked;
        UI.onToolChange();
      });
      $('patternSeg').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-pat]');
        if (!b) return;
        Tools.pattern = b.getAttribute('data-pat');
        UI.onToolChange();
      });
      $('patBlock2').addEventListener('change', function () {
        Tools.setBlock2(Number(this.value));
      });
      $('shGo').addEventListener('click', function () {
        var dx = Math.round(Number($('shX').value) || 0);
        var dy = Math.round(Number($('shY').value) || 0);
        var dz = Math.round(Number($('shZ').value) || 0);
        if (!dx && !dy && !dz) { UI.toast('位移都是 0，没动', 'info'); return; }
        Tools.selShift(dx, dy, dz);
      });
      $('measureClear').addEventListener('click', function () { Tools.clearMeasure(); });
      if ($('selNudgeRow')) {
        $('selNudgeRow').addEventListener('click', function (e) {
          var b = e.target.closest('button[data-nudge]');
          if (!b) return;
          var p = b.getAttribute('data-nudge').split(',').map(Number);
          Tools.selShift(p[0], p[1], p[2]);
        });
      }
      if ($('bpImportInput')) {
        $('bpImportInput').addEventListener('change', function () {
          var f = this.files && this.files[0];
          this.value = '';
          if (f) UI.importBlueprintFile(f);
        });
      }
    },

    exportBlueprintPrompt: function () {
      if (!Tools.sel && !(Tools.clip && Tools.clip.cells.length)) {
        this.toast('请先框选一块区域或复制内容后再保存蓝图', 'warn');
        return;
      }
      var defName = Project.name + '_蓝图';
      this.prompt('存为蓝图文件', '将当前选区导出为 .blueprint.json，可在任意工程中导入并粘贴。', defName, function (name) {
        var bp = Tools.exportBlueprint(name);
        if (!bp) { UI.toast('选区内没有非空气方块', 'warn'); return; }
        var json = JSON.stringify(bp);
        var safe = Storage.sanitizeName(bp.name);
        var blob = new Blob([json], { type: 'application/json;charset=utf-8' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = safe + '.blueprint.json';
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
        UI.toast('已导出蓝图「' + bp.name + '」（' + bp.sx + '×' + bp.sy + '×' + bp.sz + ' · ' + fmtInt(bp.cells.length) + ' 格）', 'ok');
      });
    },

    importBlueprintFile: function (file) {
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var doc = JSON.parse(String(reader.result || ''));
          var res = Tools.importBlueprint(doc);
          UI.refreshPalette();
          UI.toast('已载入蓝图「' + res.name + '」（' + res.sx + '×' + res.sy + '×' + res.sz + '）· 点击粘贴，按 R 旋转', 'ok');
        } catch (err) {
          UI.toast('导入蓝图失败：' + (err && err.message ? err.message : err), 'err');
        }
      };
      reader.onerror = function () { UI.toast('读取蓝图文件失败', 'err'); };
      reader.readAsText(file, 'utf-8');
    },

    runArray: function (axis) {
      var count = Math.round(Number($('arrCount').value) || 1);
      var gap = Math.round(Number($('arrGap').value) || 0);
      Tools.selArray(axis, count, gap);
    },

    /* ------------------------------ 搭建辅助面板 ------------------------------ */

    _bindAssist: function () {
      function on(id, ev, fn) { if ($(id)) $(id).addEventListener(ev, fn); }
      on('paintChk', 'change', function () { UI.run('build.paint'); });
      on('mirrorXChk', 'change', function () { UI.run('build.mirrorX'); });
      on('mirrorZChk', 'change', function () { UI.run('build.mirrorZ'); });
      function applyPlane() {
        var ax = Math.round(Number($('mirrorAx').value) || 0);
        var az = Math.round(Number($('mirrorAz').value) || 0);
        Tools.setMirror(Tools.mirror.x, Tools.mirror.z, ax, az);
        UI.toast('镜像面已设为 X=' + ax + ' · Z=' + az, 'info');
        UI.onToolChange();
      }
      on('mirrorPlaneApply', 'click', applyPlane);
    },

    /* ------------------------------ 拖动调整面板宽高 ------------------------------ */

    _bindResize: function () {
      var app = $('app');
      if (!app) return;
      var savedW = Number(localStorage.getItem('sbw.inspW') || 0);
      if (savedW >= 260 && savedW <= 520) app.style.setProperty('--insp-w', savedW + 'px');
      var savedH = Number(localStorage.getItem('sbw.dockH') || 0);
      if (savedH >= 96 && savedH <= 360) app.style.setProperty('--dock-h', savedH + 'px');

      var rv = $('panelResize');
      if (rv) {
        rv.addEventListener('mousedown', function (e) {
          e.preventDefault();
          rv.classList.add('drag');
          document.body.classList.add('resizing');
          function move(ev) {
            var w = clamp(Math.round(window.innerWidth - ev.clientX), 268, 500);
            app.style.setProperty('--insp-w', w + 'px');
            try { localStorage.setItem('sbw.inspW', String(w)); } catch (err) {}
          }
          function up() {
            rv.classList.remove('drag');
            document.body.classList.remove('resizing');
            window.removeEventListener('mousemove', move);
            window.removeEventListener('mouseup', up);
          }
          window.addEventListener('mousemove', move);
          window.addEventListener('mouseup', up);
        });
      }

      var rh = $('dockResize');
      if (rh) {
        rh.addEventListener('mousedown', function (e) {
          e.preventDefault();
          rh.classList.add('drag');
          document.body.classList.add('resizing');
          var statH = $('statusbar') ? $('statusbar').offsetHeight : 26;
          function move(ev) {
            var h = clamp(Math.round(window.innerHeight - statH - ev.clientY), 96, 360);
            app.style.setProperty('--dock-h', h + 'px');
            try { localStorage.setItem('sbw.dockH', String(h)); } catch (err) {}
          }
          function up() {
            rh.classList.remove('drag');
            document.body.classList.remove('resizing');
            window.removeEventListener('mousemove', move);
            window.removeEventListener('mouseup', up);
          }
          window.addEventListener('mousemove', move);
          window.addEventListener('mouseup', up);
        });
      }
    },

    /* ------------------------------ Photoshop 历史记录面板 ------------------------------ */

    refreshHistory: function () {
      var H = SBW.History;
      var uBtn = $('obUndo'), rBtn = $('obRedo');
      var uOp = H.peekUndo(), rOp = H.peekRedo();
      if (uBtn) {
        uBtn.classList.toggle('dis', !uOp);
        uBtn.title = uOp ? '撤销：' + uOp.label + '（' + fmtInt(uOp.changes.length) + ' 格）(Ctrl+Z)' : '没有可撤销的操作 (Ctrl+Z)';
      }
      if (rBtn) {
        rBtn.classList.toggle('dis', !rOp);
        rBtn.title = rOp ? '重做：' + rOp.label + '（' + fmtInt(rOp.changes.length) + ' 格）(Ctrl+Y)' : '没有可重做的操作 (Ctrl+Y)';
      }

      var host = $('historyList');
      if (!host) return;
      host.textContent = '';
      var cur = H.undoStack.length;
      var future = H.redoStack.slice().reverse();
      var total = cur + future.length;
      if ($('histSummary')) {
        $('histSummary').textContent = total
          ? '共 ' + total + ' 步记录，当前位于第 ' + cur + ' 步；点击任意行可直跳。'
          : '暂无操作记录，搭建后可在此回溯任意步骤。';
      }

      function addRow(stepIdx, label, countText, cls) {
        var b = el('button', 'hrow' + (cls ? ' ' + cls : ''));
        b.setAttribute('data-step', String(stepIdx));
        b.appendChild(el('span', 'hi', stepIdx === 0 ? '0' : String(stepIdx)));
        b.appendChild(el('span', 'hl', label));
        if (countText) b.appendChild(el('span', 'hc', countText));
        b.addEventListener('click', function () {
          var moved = H.jumpTo(stepIdx);
          if (moved) UI.toast('已跳转到历史第 ' + stepIdx + ' 步：' + label, 'info');
        });
        host.appendChild(b);
      }

      addRow(0, '初始打开状态', '', cur === 0 ? 'cur' : '');
      var start = Math.max(0, cur - 60);
      for (var i = start; i < cur; i++) {
        var op = H.undoStack[i];
        addRow(i + 1, op.label || '编辑', fmtInt(op.changes.length) + ' 格', i + 1 === cur ? 'cur' : '');
      }
      for (var j = 0; j < future.length; j++) {
        var fop = future[j];
        addRow(cur + j + 1, fop.label || '编辑', fmtInt(fop.changes.length) + ' 格', 'future');
      }
      var activeEl = host.querySelector('.hrow.cur');
      if (activeEl && activeEl.scrollIntoView) activeEl.scrollIntoView({ block: 'nearest' });
    },

    /* ------------------------------ 命令面板（Ctrl+K） ------------------------------ */

    _paletteItems: function () {
      var items = [];
      MENUS.forEach(function (m) {
        m.items.forEach(function (it) {
          if (it.sep) return;
          items.push({
            label: m.name + ' › ' + it.label,
            key: it.key || '',
            run: function () { UI.run(it.cmd); }
          });
        });
      });
      Tools.TOOLS.forEach(function (t) {
        items.push({ label: '工具 › ' + t.name, key: t.key, run: function () { Tools.setTool(t.id); } });
      });
      Blocks.types.forEach(function (t) {
        if (t.key === 'AIR') return;
        items.push({
          label: '方块 › ' + t.name + ' #' + t.realId + '（' + t.category + '）',
          key: String(t.realId),
          run: function () { UI.hotbar[UI.slot] = t.classId; Tools.setBlock(t.classId); }
        });
      });
      return items;
    },

    openPalette: function () {
      var p = $('cmdPanel');
      if (!p) return;
      p.classList.remove('hid');
      var inp = $('cmdInput');
      inp.value = '';
      this._palSel = 0;
      this._renderPalette();
      setTimeout(function () { inp.focus(); }, 20);
    },

    closePalette: function () {
      var p = $('cmdPanel');
      if (p) p.classList.add('hid');
    },

    _renderPalette: function () {
      var host = $('cmdList');
      if (!host) return;
      var q = ($('cmdInput').value || '').trim().toLowerCase();
      var all = this._paletteItems();
      var list = q
        ? all.filter(function (it) { return (it.label + ' ' + it.key).toLowerCase().indexOf(q) >= 0; })
        : all;
      this._palList = list.slice(0, 60);
      if (this._palSel >= this._palList.length) this._palSel = 0;
      host.textContent = '';
      var self = this;
      this._palList.forEach(function (it, i) {
        var b = el('button', 'ci' + (i === self._palSel ? ' on' : ''));
        b.setAttribute('data-i', String(i));
        b.appendChild(el('span', 'cl', it.label));
        if (it.key) b.appendChild(el('span', 'ck2', it.key));
        host.appendChild(b);
      });
      if (!this._palList.length) host.appendChild(el('div', 'empty', '没有匹配的命令'));
    },

    _runPalette: function (i) {
      var it = this._palList && this._palList[i];
      this.closePalette();
      if (it) it.run();
    },

    _bindPalette: function () {
      var inp = $('cmdInput');
      if (!inp) return;
      inp.addEventListener('input', function () { UI._palSel = 0; UI._renderPalette(); });
      inp.addEventListener('keydown', function (e) {
        var n = (UI._palList || []).length;
        if (e.key === 'ArrowDown') { UI._palSel = n ? (UI._palSel + 1) % n : 0; UI._renderPalette(); e.preventDefault(); }
        else if (e.key === 'ArrowUp') { UI._palSel = n ? (UI._palSel - 1 + n) % n : 0; UI._renderPalette(); e.preventDefault(); }
        else if (e.key === 'Enter') { UI._runPalette(UI._palSel); e.preventDefault(); }
        else if (e.key === 'Escape') { UI.closePalette(); e.preventDefault(); }
        e.stopPropagation();
      });
      $('cmdList').addEventListener('click', function (e) {
        var b = e.target.closest('.ci');
        if (b) UI._runPalette(Number(b.getAttribute('data-i')));
      });
      $('cmdPanel').addEventListener('mousedown', function (e) {
        if (e.target === this) UI.closePalette();
      });
    },

    /* ------------------------------ 视口右键菜单 ------------------------------ */

    _ctxItems: function (hit) {
      var T = Tools, items = [];
      if (hit) {
        items.push({ label: '拆除这一格', run: function () { T.eraseCell(hit); } });
        items.push({ label: '吸取为主材质', run: function () { T.pick(hit); } });
        items.push({ label: '设为副材质（第二块）', run: function () { T.setBlock2(hit.id); var bt = Blocks.get(hit.id); if (bt) UI.toast('已设为副材质：' + bt.name, 'info'); } });
        items.push({ label: '在旁边放置当前方块', run: function () { T.primary(hit, false); } });
        items.push({ label: '聚焦到这里', key: 'T', run: function () { Camera.goTo(hit.x, hit.y, hit.z); } });
        items.push({ sep: true });
      }
      if (T.pasting && T.clip) {
        items.push({ label: '旋转剪贴板 90°', key: 'R', run: function () { T.clipRotate(); } });
        items.push({ label: '取消粘贴', key: 'Esc', run: function () { T.cancel(); } });
        items.push({ sep: true });
      }
      items.push({ label: '撤销', key: 'Ctrl+Z', dis: !SBW.History.canUndo(), run: function () { UI.undo(); } });
      items.push({ label: '重做', key: 'Ctrl+Y', dis: !SBW.History.canRedo(), run: function () { UI.redo(); } });
      items.push({ sep: true });
      ['place', 'erase', 'box', 'shape', 'select'].forEach(function (id) {
        var info = null;
        for (var i = 0; i < T.TOOLS.length; i++) if (T.TOOLS[i].id === id) info = T.TOOLS[i];
        if (!info) return;
        items.push({ label: '切换到「' + info.name + '」', key: info.key, run: function () { T.setTool(id); } });
      });
      items.push({ sep: true });
      items.push({ label: (T.paintMode ? '关闭' : '开启') + '连铺', run: function () { UI.run('build.paint'); } });
      items.push({ label: (T.mirror.x ? '关闭' : '开启') + ' X 轴对称', run: function () { UI.run('build.mirrorX'); } });
      items.push({ label: (T.mirror.z ? '关闭' : '开启') + ' Z 轴对称', run: function () { UI.run('build.mirrorZ'); } });
      if (T.sel) {
        items.push({ sep: true });
        items.push({ label: '复制选区', key: 'Ctrl+C', run: function () { T.selCopy(); } });
        items.push({ label: '剪切选区', key: 'Ctrl+X', run: function () { T.selCut(); } });
        items.push({ label: '存为蓝图文件…', run: function () { UI.run('sel.bpSave'); } });
        items.push({ label: '清空选区', key: 'Del', run: function () { T.selErase(); } });
      }
      items.push({ sep: true });
      items.push({ label: (Renderer.layout === 'quad' ? '关闭' : '开启') + '四视图', key: 'Y', run: function () { UI.run('view.quad'); } });
      items.push({ label: '命令面板…', key: 'Ctrl+K', run: function () { UI.openPalette(); } });
      return items;
    },

    openCtx: function (x, y, hit) {
      var m = $('ctxMenu');
      if (!m) return;
      m.textContent = '';
      this._ctxItems(hit).forEach(function (it) {
        if (it.sep) { m.appendChild(el('div', 'msep')); return; }
        var b = el('button', 'mi' + (it.dis ? ' dis' : ''));
        b.appendChild(el('span', 'ck', ''));
        b.appendChild(el('span', '', it.label));
        if (it.key) b.appendChild(el('span', 'mk', it.key));
        b.addEventListener('click', function (e) {
          e.stopPropagation();
          UI.closeCtx();
          if (!it.dis) it.run();
        });
        m.appendChild(b);
      });
      m.classList.remove('hid');
      var w = m.offsetWidth || 220, h = m.offsetHeight || 300;
      m.style.left = Math.max(4, Math.min(x, window.innerWidth - w - 4)) + 'px';
      m.style.top = Math.max(4, Math.min(y, window.innerHeight - h - 4)) + 'px';
    },

    closeCtx: function () {
      var m = $('ctxMenu');
      if (m) m.classList.add('hid');
    },

    _bindCtx: function () {
      document.addEventListener('click', function (e) {
        if (e.target.closest && e.target.closest('#ctxMenu')) return;
        UI.closeCtx();
      });
      window.addEventListener('blur', function () { UI.closeCtx(); UI.closePalette(); });
    },

    /* ------------------------------ 上手引导 ------------------------------ */

    showGuide: function (force) {
      var g = $('guide');
      if (!g) return;
      var off = false;
      try { off = localStorage.getItem('sbw.guide') === 'off'; } catch (e) { off = false; }
      if (off && !force) return;
      g.classList.remove('hid');
    },

    hideGuide: function (remember) {
      var g = $('guide');
      if (g) g.classList.add('hid');
      if (remember) { try { localStorage.setItem('sbw.guide', 'off'); } catch (e) { /* 无痕模式下忽略 */ } }
    },

    _bindGuide: function () {
      if (!$('guide')) return;
      $('guideClose').addEventListener('click', function () { UI.hideGuide(false); });
      $('guideNever').addEventListener('click', function () { UI.hideGuide(true); });
      $('guideMore').addEventListener('click', function () { UI.hideGuide(false); UI.showTab('help'); });
    },

    /* ------------------------------ 面板区块折叠 ------------------------------ */

    _bindSecCollapse: function () {
      var closed = {};
      try { closed = JSON.parse(localStorage.getItem('sbw.secClosed') || '{}') || {}; } catch (e) { closed = {}; }
      var secs = document.querySelectorAll('#panel .sec:not(.no-fold)');
      for (var i = 0; i < secs.length; i++) {
        (function (sec) {
          var h = sec.querySelector('h2');
          if (!h) return;
          var key = sec.id || h.textContent;
          if (closed[key] === true) sec.classList.add('closed');
          else if (closed[key] === false) sec.classList.remove('closed');
          h.addEventListener('click', function (e) {
            if (e.target.closest && e.target.closest('button')) return;
            var now = sec.classList.toggle('closed');
            closed[key] = now;
            try { localStorage.setItem('sbw.secClosed', JSON.stringify(closed)); } catch (err) { /* 忽略 */ }
          });
        })(secs[i]);
      }
    },

    /* 全局 data-cmd 委托：工具栏、视图条、导航栏、检查器按钮都用它 */
    _bindCommands: function () {
      document.addEventListener('click', function (e) {
        var b = e.target.closest && e.target.closest('[data-cmd]');
        if (!b) return;
        if (b.closest('#menuDrop')) return;   // 菜单自己处理
        UI.run(b.getAttribute('data-cmd'));
      });
    },

    onToolChange: function () {
      var t = Tools.tool;
      function mark(host, attr, val) {
        if (!host) return;
        var bs = host.querySelectorAll('button[' + attr + ']');
        for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('on', bs[i].getAttribute(attr) === val);
      }
      mark($('toolSeg'), 'data-tool', t);
      mark($('toolbar'), 'data-tool', t);
      mark($('toolboxTools'), 'data-tool', t);
      mark($('boxModeSeg'), 'data-mode', Tools.boxMode);
      mark($('optBoxModeSeg'), 'data-mode', Tools.boxMode);
      mark($('boxActSeg'), 'data-act', Tools.boxAction);
      mark($('optBoxActSeg'), 'data-act', Tools.boxAction);
      mark($('eraseModeSeg'), 'data-emode', Tools.eraseMode);
      mark($('eraseModeSegTb'), 'data-emode', Tools.eraseMode);
      mark($('shapeSeg'), 'data-shape', Tools.shape);
      mark($('shapeAxisSeg'), 'data-axis', Tools.shapeAxis);
      mark($('optShapeAxisSeg'), 'data-axis', Tools.shapeAxis);
      mark($('shapeDirSeg'), 'data-dir', Tools.shapeDir);
      mark($('optShapeDirSeg'), 'data-dir', Tools.shapeDir);
      mark($('patternSeg'), 'data-pat', Tools.pattern);
      mark($('brushSeg'), 'data-brush', String(Tools.brush));
      if ($('shapeHollow')) $('shapeHollow').checked = !!Tools.shapeHollow;
      if ($('optShapeSel')) $('optShapeSel').value = Tools.shape;
      if ($('optShapeHollowBtn')) $('optShapeHollowBtn').classList.toggle('on', !!Tools.shapeHollow);
      if ($('optPatternSel')) $('optPatternSel').value = Tools.pattern;

      /* 搭建辅助开关 */
      var mhost = $('mirrorSegTb');
      if (mhost) {
        var mbs = mhost.querySelectorAll('button[data-mirror]');
        for (var mi = 0; mi < mbs.length; mi++) {
          mbs[mi].classList.toggle('on', !!Tools.mirror[mbs[mi].getAttribute('data-mirror')]);
        }
      }
      if ($('paintToggle')) $('paintToggle').classList.toggle('on', !!Tools.paintMode);
      if ($('paintChk')) $('paintChk').checked = !!Tools.paintMode;
      if ($('mirrorXChk')) $('mirrorXChk').checked = !!Tools.mirror.x;
      if ($('mirrorZChk')) $('mirrorZChk').checked = !!Tools.mirror.z;
      if ($('mirrorAx')) $('mirrorAx').value = String(Tools.mirror.ax);
      if ($('mirrorAz')) $('mirrorAz').value = String(Tools.mirror.az);
      if ($('vbQuad')) $('vbQuad').classList.toggle('on', Renderer.layout === 'quad');

      var eraseBox = t === 'erase' && Tools.eraseMode === 'box';
      if ($('eraseOpts')) $('eraseOpts').style.display = t === 'erase' ? '' : 'none';
      if ($('boxOpts')) $('boxOpts').style.display = (t === 'box' || eraseBox) ? '' : 'none';
      if ($('boxActRow')) $('boxActRow').style.display = t === 'box' ? '' : 'none';
      if ($('shapeOpts')) $('shapeOpts').style.display = t === 'shape' ? '' : 'none';

      var info = null;
      for (var i = 0; i < Tools.TOOLS.length; i++) if (Tools.TOOLS[i].id === t) info = Tools.TOOLS[i];
      if ($('toolHint')) $('toolHint').textContent = info ? info.name + ' (' + info.key + ')' : '';

      /* 同步顶部 Photoshop 上下文属性栏 */
      this._syncOptionsBar(t, info, eraseBox);

      var bt = Blocks.get(Tools.blockId);
      var nm = bt ? bt.name : '?';
      if ($('boxHint')) {
        $('boxHint').textContent = '三步定盒：① 起点 → ② 对角 → ③ 定高度。' +
          (eraseBox
            ? '盒体拆除（' + BOX_HINT[Tools.boxMode] + '）。'
            : BOX_HINT[Tools.boxMode] + ' · ' + (Tools.boxAction === 'fill' ? '填充「' + nm + '」' : '清空为空气') + '。');
      }
      if ($('eraseHint')) {
        $('eraseHint').textContent = Tools.eraseMode === 'box'
          ? '三步框选区域整体拆除。'
          : '左键按笔刷拆除命中方块。';
      }
      if ($('shapeHint')) {
        $('shapeHint').textContent = SBW.Shapes.hint(Tools.shape) +
          (Tools.shapeHollow ? '（空心）' : '') + ' · 三步定包围盒。';
      }

      Renderer.setGhostColor(bt ? bt.color : '#ffffff');
      this.renderHotbar();
      this.markSelected();
      this.refreshEditor();
      this.renderCurBlock();
      if ($('patBlock2')) $('patBlock2').value = String(Tools.blockId2);
    },

    _syncOptionsBar: function (t, info, eraseBox) {
      function show(id, on) { var e = $(id); if (e) e.classList.toggle('hid', !on); }
      var badge = $('optActiveTool');
      if (badge && info) {
        badge.innerHTML = (TOOL_SVG[t] || '') + '<span>' + info.name + '</span>';
        badge.title = info.name + ' (' + info.key + ') — ' + (info.desc || '');
      }
      var singleErase = t === 'erase' && !eraseBox;
      show('optEraseMode', t === 'erase');
      show('optBrush', t === 'place' || singleErase);
      show('optPaint', t === 'place' || singleErase);
      show('optBoxMode', t === 'box' || eraseBox);
      show('optBoxAct', t === 'box');
      show('optShape', t === 'shape');
      show('optPattern', t === 'place' || t === 'box' || t === 'shape' || t === 'fill');
      show('optSelect', t === 'select');
      show('optMeasure', t === 'measure');
      show('optAnchor', t === 'anchor');

      if ($('optProtectSurf')) {
        $('optProtectSurf').classList.toggle('on', !!Tools.protectSurface);
      }

      if (t === 'anchor') {
        var ams = $('optAnchorModeSeg') ? $('optAnchorModeSeg').querySelectorAll('button[data-am]') : [];
        for (var ai = 0; ai < ams.length; ai++) {
          ams[ai].classList.toggle('on', ams[ai].getAttribute('data-am') === Tools.anchorClickMode);
        }
        if ($('optAnchorY')) $('optAnchorY').value = String(SBW.World.origin.y);
        if ($('optTerrStyle')) $('optTerrStyle').value = Tools.terrainStyle;
        if ($('optTerrRadius')) $('optTerrRadius').value = String(Tools.terrainRadius);
        if ($('optTerrHeight')) $('optTerrHeight').value = String(Tools.terrainHeight);
      }
      if (Renderer && Renderer.updateOriginMarkers) Renderer.updateOriginMarkers();
      if (this.exportOpts) this.syncExportUi();

      /* 造型仅按需显示「轴向」或「朝向」 */
      if (t === 'shape') {
        var sObj = null, ss = SBW.Shapes.SHAPES;
        for (var i = 0; i < ss.length; i++) if (ss[i].id === Tools.shape) sObj = ss[i];
        var useAxis = !!(sObj && sObj.axis);
        var useDir = !!(sObj && sObj.dir);
        if ($('optShapeAxisSeg')) {
          $('optShapeAxisSeg').classList.toggle('hid', !useAxis);
          if ($('optShapeAxisSeg').previousElementSibling) $('optShapeAxisSeg').previousElementSibling.classList.toggle('hid', !useAxis);
        }
        if ($('optShapeDirSeg')) $('optShapeDirSeg').classList.toggle('hid', !useDir);
        if ($('optShapeDirLbl')) $('optShapeDirLbl').classList.toggle('hid', !useDir);
      }

      /* 第二材质色块（图案非无时展示） */
      var showB2 = Tools.pattern !== 'none' && (t === 'place' || t === 'box' || t === 'shape' || t === 'fill');
      show('optBlock2Btn', showB2);
      if (showB2) {
        var b2 = Blocks.get(Tools.blockId2);
        if ($('optBlock2Sw')) $('optBlock2Sw').style.background = b2 ? b2.color : '#888';
        if ($('optBlock2Nm')) $('optBlock2Nm').textContent = b2 ? b2.name : '副材质';
      }

      /* 选区选项栏状态联动：无选区时灰显相关按钮，有剪贴板时高亮粘贴 */
      if (t === 'select' && $('optSelect')) {
        var hasSel = !!Tools.sel;
        var hasClip = !!(Tools.clip && Tools.clip.cells.length);
        var sbs = $('optSelect').querySelectorAll('.need-sel');
        for (var si = 0; si < sbs.length; si++) sbs[si].classList.toggle('dis', !hasSel);
        var cbs = $('optSelect').querySelectorAll('.need-clip');
        for (var ci = 0; ci < cbs.length; ci++) cbs[ci].classList.toggle('dis', !hasSel && !hasClip);
        if ($('optPasteBtn')) {
          $('optPasteBtn').classList.toggle('dis', !hasClip);
          $('optPasteBtn').classList.toggle('hi', hasClip && Tools.pasting);
        }
      }

      /* 简短提示 */
      var tip = $('optTip');
      if (tip) {
        var msg = '';
        if (t === 'pick') msg = '点击任意方块吸取材质（中键 / Shift+左键随时可用）';
        else if (t === 'fill') msg = '点击方块替换整片连通区域';
        else if (t === 'replace') msg = '点击方块替换范围内同类材质（有选区仅换选区）';
        tip.textContent = msg;
        tip.classList.toggle('hid', !msg);
      }
    },

    renderCurBlock: function () {
      var host = $('curBlock');
      if (!host) return;
      var t = Blocks.get(Tools.blockId);
      var t2 = Blocks.get(Tools.blockId2);
      host.textContent = '';

      var stack = el('div', 'sw-stack');
      var bg = el('div', 'sw-bg' + (t2 && t2.key === 'AIR' ? ' air' : ''));
      if (t2 && t2.key !== 'AIR') bg.style.background = t2.color;
      bg.title = '副材质（图案第二块）：' + (t2 ? t2.name + ' · ID ' + t2.realId : '—') + '（点击与主材质交换）';
      bg.addEventListener('click', function (e) { e.stopPropagation(); UI.swapBlocks(); });

      var fg = el('div', 'sw-fg' + (t && t.key === 'AIR' ? ' air' : ''));
      if (t && t.key !== 'AIR') fg.style.background = t.color;
      fg.title = '当前主材质：' + (t ? t.name + ' · ID ' + t.realId : '—') + '（点击打开方块库）';
      fg.addEventListener('click', function (e) { e.stopPropagation(); UI.showTab('blocks'); });

      var swp = el('button', 'sw-swap');
      swp.title = '交换主/副材质 (Shift+X)';
      swp.innerHTML = '<svg viewBox="0 0 12 12"><path d="M2 4h7M7 2l2 2-2 2M10 8H3M5 6 3 8l2 2"/></svg>';
      swp.addEventListener('click', function (e) { e.stopPropagation(); UI.swapBlocks(); });

      stack.appendChild(bg);
      stack.appendChild(fg);
      stack.appendChild(swp);
      host.appendChild(stack);
      host.appendChild(el('span', 'nm', t ? t.name : '—'));
    },

    renderPatBlock2: function () {
      var sel = $('patBlock2');
      if (!sel) return;
      sel.textContent = '';
      Blocks.types.forEach(function (t) {
        if (t.key === 'AIR') return;
        var o = el('option', '', t.name + ' #' + t.realId);
        o.value = String(t.classId);
        sel.appendChild(o);
      });
      sel.value = String(Tools.blockId2);
    },

    onModeChange: function (mode) {
      var b = $('flyBtn');
      if (b && b.firstChild) b.firstChild.nodeValue = mode === 'fly' ? '退出飞行 ' : '飞行模式 ';
      var fbs = document.querySelectorAll('#tbar [data-cmd="nav.fly"]');
      for (var i = 0; i < fbs.length; i++) fbs[i].classList.toggle('on', mode === 'fly');
      if (mode === 'fly') this.toast('飞行模式：鼠标转视角 · WASD 移动 · Q/E 升降 · 左键放置 · 右键拆除 · Esc 退出', 'info');
    },

    setSlot: function (i) {
      if (i < 0 || i > 8) return;
      this.slot = i;
      var id = this.hotbar[i];
      if (Blocks.byId[id]) Tools.setBlock(id);
      else { this.renderHotbar(); this.markSelected(); }
    },

    cycleSlot: function (dir) {
      this.setSlot((this.slot + (dir > 0 ? 1 : -1) + 9) % 9);
    },

    renderHotbar: function () {
      var host = $('hotbar');
      host.textContent = '';
      for (var i = 0; i < 9; i++) {
        var t = Blocks.get(this.hotbar[i]);
        var b = el('button', 'slot' + (i === this.slot ? ' on' : ''));
        b.setAttribute('data-slot', String(i));
        b.title = t ? t.name + ' · ID ' + t.realId + ' (数字键 ' + (i + 1) + ')' : '空';
        var sw = el('span', 'sw' + (t && t.key === 'AIR' ? ' air' : ''));
        if (t && t.key !== 'AIR') sw.style.background = t.color;
        b.appendChild(sw);
        b.appendChild(el('span', 'n', String(i + 1)));
        b.appendChild(el('span', 'snm', t ? t.name : '—'));
        host.appendChild(b);
      }
    },

    /* ------------------------------ 右侧面板图标栏 ------------------------------ */

    showTab: function (id) {
      document.body.classList.remove('no-insp', 'panel-collapsed');
      var btns = $('tabs').querySelectorAll('button[data-tab]');
      for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].getAttribute('data-tab') === id);
      TABS.forEach(function (k) {
        var p = $('tab-' + k);
        if (p) p.classList.toggle('on', k === id);
      });
      if (id === 'project') this.refreshProjectList();
      if (id === 'export') {
        this.refreshMapping();
        this.syncExportUi();
        if (SBW.World.modified > 0 && SBW.World.modified <= 50000) this.runExportPlan();
      }
      if (id === 'history') this.refreshHistory();
    },

    _bindTabs: function () {
      $('tabs').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-tab]');
        if (!b) return;
        UI.showTab(b.getAttribute('data-tab'));
      });
      if ($('panelCollapseBtn')) {
        $('panelCollapseBtn').addEventListener('click', function () {
          document.body.classList.toggle('panel-collapsed');
        });
      }
    },

    /* ------------------------------ 输出面板 ------------------------------ */

    _bindDock: function () {
      $('dockTabs').addEventListener('click', function (e) {
        var b = e.target.closest('button[data-dock]');
        if (!b) return;
        var id = b.getAttribute('data-dock');
        var bs = $('dockTabs').querySelectorAll('button');
        for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('on', bs[i] === b);
        ['log', 'stat', 'tip'].forEach(function (k) { $('dock-' + k).classList.toggle('on', k === id); });
      });
      $('dockClear').addEventListener('click', function () { $('dock-log').textContent = ''; });
      $('dockToggle').addEventListener('click', function () {
        UI.toggleWin('no-dock');
      });
    },

    log: function (msg, kind) {
      var host = $('dock-log');
      if (!host) return;
      /* 连续相同的消息合并成一条，右边记次数 */
      var last = host.lastChild;
      if (last && last._msg === msg) {
        last._n = (last._n || 1) + 1;
        var cnt = last.querySelector('.n');
        if (!cnt) {
          cnt = el('span', 'n');
          last.appendChild(cnt);
        }
        cnt.textContent = '×' + last._n;
        var tm = last.querySelector('.t');
        if (tm) tm.textContent = clock();
        host.scrollTop = host.scrollHeight;
        return;
      }
      var row = el('div', 'lg' + (kind ? ' ' + kind : ''));
      row._msg = msg;
      row._n = 1;
      row.appendChild(el('span', 't', clock()));
      row.appendChild(el('span', 'act', '·'));
      row.appendChild(el('span', 'm', msg));
      host.appendChild(row);
      while (host.children.length > 300) host.removeChild(host.firstChild);
      host.scrollTop = host.scrollHeight;
    },

    /* ------------------------------ 方块调色板（888 种官方固定 ID） ------------------------------ */

    refreshCategories: function () {
      var host = $('blkCats');
      if (!host) return;
      host.textContent = '';
      var self = this;
      var items = [{ name: 'all', label: '全部' }].concat(Blocks.categories.map(function (c) {
        var short = c.name.replace('基础方块', '基础').replace('多边形方块', '多边形').replace('机关/功能', '机关');
        return { name: c.name, label: short };
      }));
      items.forEach(function (it) {
        var b = el('button', 'cat-pill' + (self.blkCat === it.name ? ' on' : ''), it.label);
        b.setAttribute('data-cat', it.name);
        host.appendChild(b);
      });
      if ($('blkTotalCnt')) $('blkTotalCnt').textContent = String(Blocks.count);
      if ($('mTypes')) $('mTypes').textContent = String(Blocks.count);
    },

    refreshPalette: function () {
      var host = $('blockList');
      if (!host) return;
      host.textContent = '';
      var self = this;
      var q = ($('blkSearch') && $('blkSearch').value || '').trim().toLowerCase();
      var cat = this.blkCat || 'all';

      var matches = [];
      for (var i = 0; i < Blocks.types.length; i++) {
        var t = Blocks.types[i];
        if (t.key === 'AIR') continue;
        if (!q && cat !== 'all' && t.category !== cat) continue;
        if (q) {
          var idStr = String(t.realId);
          var hay = (t.name + ' ' + idStr + ' ' + t.category + ' ' + t.key).toLowerCase();
          if (hay.indexOf(q) < 0) continue;
          t._score = idStr === q ? 0 : (idStr.indexOf(q) === 0 ? 1 : 2);
        }
        matches.push(t);
      }
      if (q) matches.sort(function (a, b) { return (a._score - b._score) || (a.realId - b.realId); });

      var total = matches.length;
      var limit = q ? Math.min(total, 200) : Math.min(total, this.blkLimit || 120);

      for (var j = 0; j < limit; j++) {
        var item = matches[j];
        var row = el('button', 'brow' + (item.classId === Tools.blockId ? ' on' : ''));
        row.setAttribute('data-id', String(item.classId));
        row.setAttribute('data-real', String(item.realId));
        var sw = el('span', 'sw');
        sw.style.background = item.color;
        row.appendChild(sw);
        row.appendChild(el('span', 'bn', item.name));
        if (item.classId === Tools.blockId2) row.appendChild(el('span', 'secn', '副'));
        var si = self.hotbar.indexOf(item.classId);
        if (si >= 0) row.appendChild(el('span', 'slotn', String(si + 1)));
        row.appendChild(el('span', 'bc', item.color));
        row.appendChild(el('span', 'bid', String(item.realId)));
        row.title = item.name + ' · 游戏 ID ' + item.realId + '（' + item.category + '）｜左键设主材质，右键设副材质';
        host.appendChild(row);
      }

      if (!total) {
        host.appendChild(el('div', 'empty', '没有匹配「' + q + '」的官方方块'));
      } else if (limit < total) {
        var more = el('button', 'load-more-btn', '显示更多（已显示 ' + limit + ' / ' + total + '）');
        more.addEventListener('click', function () {
          self.blkLimit = (self.blkLimit || 120) + 160;
          self.refreshPalette();
        });
        host.appendChild(more);
      }

      if ($('blkTotalCnt')) $('blkTotalCnt').textContent = q || cat !== 'all' ? (total + '/' + Blocks.count) : String(Blocks.count);
      if ($('mTypes')) $('mTypes').textContent = String(Blocks.count);
      this.renderCurBlock();
    },

    markSelected: function () {
      var rows = $('blockList').querySelectorAll('.brow');
      for (var i = 0; i < rows.length; i++) {
        rows[i].classList.toggle('on', Number(rows[i].getAttribute('data-id')) === Tools.blockId);
      }
    },

    refreshEditor: function () {
      var t = Blocks.get(Tools.blockId);
      if (!t) return;
      var isAir = t.key === 'AIR';
      if ($('edName')) $('edName').textContent = t.name;
      if ($('edCat')) $('edCat').textContent = t.category || '基础方块';
      if ($('edRealId')) $('edRealId').textContent = t.customColor667 ? (t.realId + ' · 色块') : String(t.realId);
      if ($('edColor')) $('edColor').value = t.color;
      if ($('edHex')) $('edHex').value = t.color;
      if ($('edAlpha')) $('edAlpha').value = String(t.alpha);
      if ($('edAlphaV')) $('edAlphaV').textContent = t.alpha.toFixed(2);
      if ($('edData')) $('edData').value = String(t.realData == null ? 0 : t.realData);
      ['edColor', 'edHex', 'edAlpha', 'edApply', 'edReset', 'edSetBlock2', 'edData'].forEach(function (id) {
        if ($(id)) $(id).disabled = isAir;
      });
    },

    _bindBlocks: function () {
      $('blockList').addEventListener('click', function (e) {
        var row = e.target.closest('.brow');
        if (!row) return;
        var id = Number(row.getAttribute('data-id'));
        UI.hotbar[UI.slot] = id;
        Tools.setBlock(id);
        SBW.App.markDirty();
      });

      /* 滚动到底部自动加载更多色板 */
      $('blockList').addEventListener('scroll', function () {
        if (this.scrollTop + this.clientHeight >= this.scrollHeight - 40) {
          var more = this.querySelector('.load-more-btn');
          if (more) more.click();
        }
      });

      /* 分类筛选切换 */
      if ($('blkCats')) {
        $('blkCats').addEventListener('click', function (e) {
          var b = e.target.closest('.cat-pill');
          if (!b) return;
          UI.blkCat = b.getAttribute('data-cat');
          UI.blkLimit = 120;
          var all = $('blkCats').querySelectorAll('.cat-pill');
          for (var i = 0; i < all.length; i++) all[i].classList.toggle('on', all[i] === b);
          UI.refreshPalette();
          if ($('blockList')) $('blockList').scrollTop = 0;
        });
      }

      /* 右键色板任意方块，直接设为副材质（第二块） */
      $('blockList').addEventListener('contextmenu', function (e) {
        var row = e.target.closest('.brow');
        if (!row) return;
        e.preventDefault();
        var id = Number(row.getAttribute('data-id'));
        var t = Blocks.get(id);
        if (!t || t.key === 'AIR') return;
        Tools.setBlock2(id);
        UI.refreshPalette();
        UI.toast('已设为副材质：' + t.name + ' #' + t.realId, 'info');
      });

      if ($('edSetBlock2')) {
        $('edSetBlock2').addEventListener('click', function () {
          var t = Blocks.get(Tools.blockId);
          if (!t || t.key === 'AIR') return;
          Tools.setBlock2(t.classId);
          UI.refreshPalette();
          UI.toast('已设为副材质：' + t.name + ' #' + t.realId, 'info');
        });
      }

      if ($('blkSearch')) {
        $('blkSearch').addEventListener('input', function () {
          UI.blkLimit = 120;
          UI.refreshPalette();
        });
        $('blkSearch').addEventListener('keydown', function (e) {
          if (e.key === 'Escape') { this.value = ''; UI.blkLimit = 120; UI.refreshPalette(); this.blur(); }
        });
      }

      if ($('blkAdd667Btn') && $('blkAdd667Bar')) {
        $('blkAdd667Btn').addEventListener('click', function () {
          var bar = $('blkAdd667Bar');
          var open = bar.classList.toggle('hid');
          this.classList.toggle('on', !open);
        });
        if ($('c667Color') && $('c667Hex')) {
          $('c667Color').addEventListener('input', function () { $('c667Hex').value = this.value.toUpperCase(); });
          $('c667Hex').addEventListener('input', function () {
            var h = Blocks.normalizeHex(this.value);
            if (h) $('c667Color').value = h;
          });
        }
        if ($('c667Create')) {
          $('c667Create').addEventListener('click', function () {
            var hex = Blocks.normalizeHex(($('c667Hex') && $('c667Hex').value) || ($('c667Color') && $('c667Color').value));
            if (!hex) { UI.toast('请输入有效的 #RRGGBB 颜色值', 'warn'); return; }
            var nm = ($('c667Name') && $('c667Name').value || '').trim();
            var t = Blocks.ensureColor667(hex, nm);
            UI.blkCat = Blocks.CUSTOM_CAT;
            UI.refreshCategories();
            UI.hotbar[UI.slot] = t.classId;
            Tools.setBlock(t.classId);
            UI.refreshPalette();
            UI.renderPatBlock2();
            SBW.App.markDirty();
            if ($('c667Name')) $('c667Name').value = '';
            UI.toast('已创建并选中 667 色块：' + t.name + '（' + t.color + '）', 'ok');
          });
        }
      }

      if ($('blkViewGrid') && $('blkViewList')) {
        $('blkViewGrid').addEventListener('click', function () {
          $('blockList').className = 'grid-mode';
          $('blkViewGrid').classList.add('on');
          $('blkViewList').classList.remove('on');
        });
        $('blkViewList').addEventListener('click', function () {
          $('blockList').className = 'list-mode';
          $('blkViewList').classList.add('on');
          $('blkViewGrid').classList.remove('on');
        });
      }

      $('edColor').addEventListener('input', function () { $('edHex').value = this.value.toUpperCase(); });
      $('edHex').addEventListener('input', function () {
        var h = Blocks.normalizeHex(this.value);
        if (h) $('edColor').value = h;
      });
      $('edAlpha').addEventListener('input', function () { $('edAlphaV').textContent = Number(this.value).toFixed(2); });

      $('edApply').addEventListener('click', function () {
        var t = Blocks.get(Tools.blockId);
        if (!t || t.key === 'AIR') return;
        var hex = Blocks.normalizeHex($('edHex').value);
        if (!hex) { UI.toast('颜色格式应为 #RRGGBB', 'warn'); return; }
        var patch = { color: hex, alpha: Number($('edAlpha').value) };
        try {
          patch.realData = Blocks.normRealData($('edData').value);
        } catch (err) {
          UI.toast(err.message, 'warn');
          return;
        }
        Blocks.updateType(t.classId, patch);
        Renderer.markAllDirty();
        SBW.App.markDirty();
        UI.refreshPalette();
        UI.onToolChange();
        UI.toast('已更新外观：' + t.name + '（ID ' + t.realId + '）', 'ok');
      });

      if ($('edReset')) {
        $('edReset').addEventListener('click', function () {
          var t = Blocks.get(Tools.blockId);
          if (!t || t.key === 'AIR') return;
          Blocks.resetTypeAppearance(t.classId);
          Renderer.markAllDirty();
          SBW.App.markDirty();
          UI.refreshPalette();
          UI.onToolChange();
          UI.toast('已还原默认外观：' + t.name, 'info');
        });
      }
    },

    /* ------------------------------ 视图 ------------------------------ */

    setPreset: function (name) {
      Camera.setPreset(name);
      this.preset = name;
      var btns = document.querySelectorAll('#viewbar button[data-cmd^="view."], #presetSeg button[data-cmd^="view."]');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('on', btns[i].getAttribute('data-cmd') === 'view.' + name);
      }
    },

    /* 把镜头拉到能看见全部改动 */
    fitAll: function () {
      var minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
      SBW.World.chunks.forEach(function (ch) {
        var bx = ch.cx * W.CHUNK, bz = ch.cz * W.CHUNK;
        if (bx < minx) minx = bx;
        if (bx + W.CHUNK - 1 > maxx) maxx = bx + W.CHUNK - 1;
        if (bz < minz) minz = bz;
        if (bz + W.CHUNK - 1 > maxz) maxz = bz + W.CHUNK - 1;
      });
      if (maxx < minx) {
        Camera.goTo(W.ORIGIN.x, W.ORIGIN.y, W.ORIGIN.z);
        this.toast('还没有任何改动', 'info');
        return;
      }
      var span = Math.max(maxx - minx + 1, maxz - minz + 1);
      Camera.goTo(Math.floor((minx + maxx + 1) / 2), W.ORIGIN.y, Math.floor((minz + maxz + 1) / 2));
      Camera.gDist = clamp(span * 1.5, 12, Camera.maxDist());
      this.toast('已看全：X ' + minx + '..' + maxx + ' · Z ' + minz + '..' + maxz, 'info');
    },

    _bindView: function () {
      function toggle(id, key) {
        $(id).addEventListener('click', function () { UI.toggleSetting(key); });
      }
      toggle('tgGrid', 'grid');
      toggle('tgAo', 'ao');
      toggle('tgChunk', 'chunk');
      toggle('tgMarker', 'markers');

      $('slOn').addEventListener('change', function () {
        UI.settings.sliceOn = this.checked;
        UI.applySettings();
        SBW.App.markDirty();
      });
      $('slRange').addEventListener('input', function () {
        UI.settings.sliceY = Number(this.value);
        UI.settings.sliceOn = true;
        UI.applySettings();
        SBW.App.markDirty();
      });
      $('slNum').addEventListener('change', function () {
        var v = Math.round(Number(this.value));
        if (!isFinite(v)) v = W.Y_MAX;
        UI.settings.sliceY = Math.max(W.Y_MIN, Math.min(W.Y_MAX, v));
        UI.applySettings();
        SBW.App.markDirty();
      });
      $('vdRange').addEventListener('input', function () {
        UI.settings.radius = Number(this.value);
        UI.applySettings();
        SBW.App.markDirty();
      });
    },

    toggleSetting: function (key) {
      this.settings[key] = !this.settings[key];
      this.applySettings();
      SBW.App.markDirty();
    },

    applySettings: function () {
      var s = this.settings;
      Renderer.setUniform('uGrid', s.grid ? 1 : 0);
      Renderer.setUniform('uAo', s.ao ? 1 : 0);
      Renderer.setUniform('uChunk', s.chunk ? 1 : 0);
      Renderer.setUniform('uSliceY', s.sliceOn ? s.sliceY : W.Y_MAX);
      Tools.sliceY = s.sliceOn ? s.sliceY : null;
      Renderer.setMarkersVisible(s.markers);
      s.radius = Renderer.setRadius(s.radius);

      $('tgGrid').classList.toggle('on', s.grid);
      $('tgAo').classList.toggle('on', s.ao);
      $('tgChunk').classList.toggle('on', s.chunk);
      $('tgMarker').classList.toggle('on', s.markers);
      $('slOn').checked = s.sliceOn;
      $('slRange').value = String(s.sliceY);
      $('slNum').value = String(s.sliceY);
      $('vdRange').value = String(s.radius);
      $('vdVal').textContent = s.radius + ' 区';

      var map = { 'view.grid': s.grid, 'view.chunk': s.chunk, 'view.markers': s.markers, 'view.slice': s.sliceOn };
      Object.keys(map).forEach(function (cmd) {
        var bs = document.querySelectorAll('#tbar [data-cmd="' + cmd + '"]');
        for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('on', !!map[cmd]);
      });
    },

    /* ------------------------------ 定位 ------------------------------ */

    _bindLocate: function () {
      $('goBtn').addEventListener('click', function () {
        var xs = $('goX').value.trim(), ys = $('goY').value.trim(), zs = $('goZ').value.trim();
        var x = Number(xs), y = Number(ys), z = Number(zs);
        if (xs === '' || ys === '' || zs === '' || !SBW.World.isValidCell(x, y, z)) {
          UI.toast('坐标必须是整数：X / Z 为任意整数，Y 为 0–255', 'warn');
          return;
        }
        Camera.goTo(x, y, z);
        UI.toast('已跳到 (' + x + ', ' + y + ', ' + z + ')', 'info');
      });
      $('goOrigin').addEventListener('click', function () {
        var o = SBW.World.origin;
        Camera.goTo(o.x, o.y, o.z);
      });
      $('flyBtn').addEventListener('click', function () { Camera.toggleFly(); });
    },

    focusHover: function () {
      var h = Tools.hover;
      if (!h) { this.toast('光标没有指向方块', 'warn'); return; }
      if (Camera.mode === 'fly') { this.toast('飞行模式下不能聚焦，请先退出飞行', 'warn'); return; }
      Camera.focusCell(h.x, h.y, h.z);
    },

    /* ------------------------------ 画布交互 ------------------------------ */

    onCanvasClick: function (button, e) {
      Tools.updateHover();
      var hit = Tools.hover;
      /* 第三步定高度时鼠标可能指着天空，没有命中也要能收口 */
      if (button === 0) Tools.primary(hit, !!e.shiftKey);
      else if (button === 2) {
        var inBox = Tools.boxAnchor || Tools.boxCorner;
        if (!inBox && (e.ctrlKey || !hit)) {
          /* 右键点在空白处（或按着 Ctrl）→ 弹出右键菜单；点在方块上仍是拆除 */
          this.openCtx(e.clientX, e.clientY, hit);
        } else {
          Tools.secondary(hit);
        }
      }
      else if (button === 1) { if (hit) Tools.pick(hit); }
      Tools.updateHover();
    },

    /* 连铺：拖动过程中每经过一格落一次 */
    onCanvasPaint: function () {
      Tools.updateHover();
      var hit = Tools.hover;
      if (!hit) return;
      if (Tools.paintAt(hit)) Tools.updateHover();
    },

    undo: function () {
      var op = SBW.History.undo();
      if (op) {
        SBW.App.markDirty();
        this.toast('已撤销：' + op.label + '（' + fmtInt(op.changes.length) + ' 格）', 'info');
      } else {
        this.toast('没有可撤销的操作', 'warn');
      }
    },

    redo: function () {
      var op = SBW.History.redo();
      if (op) {
        SBW.App.markDirty();
        this.toast('已重做：' + op.label + '（' + fmtInt(op.changes.length) + ' 格）', 'info');
      } else {
        this.toast('没有可重做的操作', 'warn');
      }
    },

    /* ------------------------------ 工程 ------------------------------ */

    _bindProject: function () {
      $('pjSave').addEventListener('click', function () { SBW.App.saveNow(true); });
      $('pjSaveAs').addEventListener('click', function () {
        UI.prompt('另存为', '新的工程名。服务器模式下会写成 saves/<名称>.sandbox.json。', Project.name, function (name) {
          SBW.App.saveAs(name);
        });
      });
      $('pjNew').addEventListener('click', function () {
        UI.prompt('新建工程', '新工程从默认地层开始；当前工程会先自动保存。', '新世界', function (name) {
          SBW.App.newProject(name);
        });
      });
      $('pjRefresh').addEventListener('click', function () { UI.refreshProjectList(); });
      if ($('pjReload')) $('pjReload').addEventListener('click', function () { SBW.App.reloadCurrent(); });
      if ($('aiCopyPrompt')) {
        $('aiCopyPrompt').addEventListener('click', function () {
          var base = window.location.origin && /^https?:/.test(window.location.origin) ? window.location.origin : 'http://127.0.0.1:7788';
          var text = [
            '你正在接入「沙盒地形工作台」为迷你世界 2.0 建造体素建筑，请先阅读工作区根目录的 AI_GUIDE.md 和 ai/manifest.json。',
            '关键规则：',
            '1. 直接使用迷你世界 888 种官方真实方块 ID（data/迷你世界方块ID表.csv），用 node ai/cli.js catalog --q 关键词 查询 ID；',
            '2. 无合适颜色时使用 667 自定义色块（如 "667:#253B5E:皇家蓝瓦顶" 或 { id: 667, color: "#E0B13B", name: "鎏金尖顶" }），不要把整个建筑降级成纯像素；',
            '3. 使用 3D 建模原语（ai/builder.js 或 ai/builder.py 的 box/cylinder/cone/dome/gableRoof/arch/crenellations/voxelizeObj/voxelizeSDF）建模后体素化，默认地表 Y=6 为草块，请从 Y=7 起建；',
            '4. 写盘保存为 v3 格式 saves/<工程名>.sandbox.json 或调用 POST ' + base + '/api/ai/build，工作台会自动热重载 3D 场景。'
          ].join('\n');
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () {
              UI.toast('已复制 AI 接入提示词，可直接粘贴给其他 AI 使用', 'ok');
            }, function () {
              UI.prompt('复制 AI 接入提示词', '请复制以下内容发送给外部 AI：', text);
            });
          } else {
            UI.prompt('复制 AI 接入提示词', '请复制以下内容发送给外部 AI：', text);
          }
        });
      }
      if ($('aiImportObj') && $('aiObjInput')) {
        $('aiImportObj').addEventListener('click', function () { $('aiObjInput').click(); });
        $('aiObjInput').addEventListener('change', function () {
          var f = this.files && this.files[0];
          this.value = '';
          if (f) UI.importObjFile(f);
        });
      }
      if ($('aiImportPlan') && $('aiPlanInput')) {
        $('aiImportPlan').addEventListener('click', function () { $('aiPlanInput').click(); });
        $('aiPlanInput').addEventListener('change', function () {
          var f = this.files && this.files[0];
          this.value = '';
          if (f) UI.importAiPlanFile(f);
        });
      }
      $('pjExport').addEventListener('click', function () {
        var n = Storage.exportFile(Project.serialize());
        UI.toast('已导出工程文件（' + fmtBytes(n) + '）', 'ok');
      });
      $('pjImport').addEventListener('click', function () { $('pjImportInput').click(); });
      $('pjImportInput').addEventListener('change', function () {
        var f = this.files && this.files[0];
        this.value = '';
        if (f) SBW.App.importFile(f);
      });
      $('pjTabJson').addEventListener('click', function () {
        var n = Storage.exportBlockTable('json');
        UI.toast('已导出方块定义表（' + n + ' 种）', 'ok');
      });
      $('pjTabCsv').addEventListener('click', function () {
        var n = Storage.exportBlockTable('csv');
        UI.toast('已导出方块定义表（' + n + ' 种）', 'ok');
      });
    },

    setProjectName: function (name) {
      $('pName').textContent = name;
      $('pjName').textContent = name;
      if ($('mbProj')) $('mbProj').textContent = name;
      document.title = name + ' · ' + C.APP_NAME;
    },

    importObjFile: function (file) {
      if (this.storageMode !== 'server') {
        UI.toast('OBJ 体素化需通过「启动工作台.bat」以本地服务模式运行', 'warn');
        return;
      }
      var baseName = String(file.name || 'OBJ模型').replace(/\.obj$/i, '');
      var fr = new FileReader();
      fr.onload = function () {
        var objText = String(fr.result || '');
        UI.toast('正在将 ' + file.name + ' 体素化为真实方块…', 'info');
        fetch('api/ai/voxelize-obj', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: baseName, obj: objText, mat: 422, targetSize: 28, solidFill: false })
        }).then(function (r) { return r.json().then(function (j) { if (!r.ok || !j.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); })
          .then(function (j) {
            UI.toast('体素化完成（' + fmtInt(j.meta && j.meta.modified) + ' 格），正在打开…', 'ok');
            SBW.App.openProject(j.name);
          })
          .catch(function (e) { UI.toast('OBJ 体素化失败：' + (e && e.message ? e.message : e), 'err'); });
      };
      fr.onerror = function () { UI.toast('读取 OBJ 文件失败', 'err'); };
      fr.readAsText(file, 'utf-8');
    },

    importAiPlanFile: function (file) {
      if (this.storageMode !== 'server') {
        UI.toast('运行 AI 建模计划需通过「启动工作台.bat」以本地服务模式运行', 'warn');
        return;
      }
      var fr = new FileReader();
      fr.onload = function () {
        var plan;
        try { plan = JSON.parse(String(fr.result || '')); } catch (e) { UI.toast('AI 计划不是合法 JSON', 'err'); return; }
        if (!plan.name) plan.name = String(file.name || 'AI建筑').replace(/\.json$/i, '');
        UI.toast('正在执行 AI 3D 建模计划「' + plan.name + '」…', 'info');
        fetch('api/ai/build', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(plan)
        }).then(function (r) { return r.json().then(function (j) { if (!r.ok || !j.ok) throw new Error(j.error || ('HTTP ' + r.status)); return j; }); })
          .then(function (j) {
            UI.toast('AI 建模完成（' + fmtInt(j.meta && j.meta.modified) + ' 格），正在打开…', 'ok');
            SBW.App.openProject(j.name);
          })
          .catch(function (e) { UI.toast('执行 AI 计划失败：' + (e && e.message ? e.message : e), 'err'); });
      };
      fr.onerror = function () { UI.toast('读取文件失败', 'err'); };
      fr.readAsText(file, 'utf-8');
    },

    setStorageMode: function (mode) {
      this.storageMode = mode;
      $('pjMode').textContent = mode === 'server'
        ? 'v3 精简存档：服务器 saves/（备份在 .backup/）+ 本地库'
        : '保存位置：浏览器本地库。建议用「启动工作台.bat」打开以启用 saves/ 与 AI API。';
      if ($('aiEndpointHint')) {
        var base = window.location.origin && /^https?:/.test(window.location.origin) ? window.location.origin : 'http://127.0.0.1:7788';
        $('aiEndpointHint').textContent = mode === 'server'
          ? 'API 已就绪：' + base + '/api/ai/info · 指南：AI_GUIDE.md'
          : '离线模式：仍可用 node ai/builder.js 或 python ai/builder.py 直接写 saves/';
      }
    },

    refreshProjectList: function () {
      var host = $('pjList');
      if (!host) return;
      host.textContent = '读取中…';
      Storage.list().then(function (list) {
        host.textContent = '';
        if (!list.length) {
          host.appendChild(el('div', 'empty', '还没有保存过工程'));
          return;
        }
        list.forEach(function (p) {
          var cur = p.name === Project.name;
          var row = el('div', 'prow' + (cur ? ' cur' : ''));
          var pn = el('div', 'pn', p.name);
          pn.title = p.description ? (p.name + ' — ' + p.description) : p.name;
          var src = p.source === 'server' ? '服务器' : (p.source === 'both' ? '服务器+本地' : '本地库');
          var pm = el('div', 'pm');
          var modPart = p.modified ? (fmtInt(p.modified) + ' 格 · ') : '';
          pm.appendChild(el('div', '', modPart + fmtTime(p.savedAt)));
          pm.appendChild(el('div', '', fmtBytes(p.bytes) + ' · ' + src));
          var open = el('button', 'act', '打开');
          open.addEventListener('click', function () {
            if (cur) { UI.toast('已经是当前工程', 'info'); return; }
            SBW.App.openProject(p.name);
          });
          var del = el('button', 'act del', '删除');
          del.addEventListener('click', function () {
            UI.confirm('删除工程', '确定删除「' + p.name + '」？\n服务器文件与本地库都会删除，不可恢复。', function () {
              SBW.App.deleteProject(p.name);
            });
          });
          row.appendChild(pn);
          row.appendChild(pm);
          row.appendChild(open);
          row.appendChild(del);
          host.appendChild(row);
        });
      }).catch(function (e) {
        host.textContent = '';
        host.appendChild(el('div', 'empty', '读取工程列表失败：' + (e && e.message ? e.message : e)));
      });
    },

    /* ------------------------------ 真实 ID 映射 / 建图脚本导出 ------------------------------ */

    exportOpts: null,
    EXPORT_KEY: 'sbw.export.v2',

    defaultExportOpts: function () {
      var d = SBW.Exporter.defaults();
      return {
        buildMode: d.buildMode,
        fileMode: d.fileMode,
        splitThreshold: d.splitThreshold,
        scope: d.scope,
        range: d.range,
        x0: d.x0, x1: d.x1, z0: d.z0, z1: d.z1,
        yRange: d.yRange, yMin: d.yMin, yMax: d.yMax,
        tile: d.tile,
        placeMode: d.placeMode,
        originMode: 'anchor',
        origin: { x: d.origin.x, y: d.origin.y, z: d.origin.z },
        base: { x: d.base.x, y: d.base.y, z: d.base.z },
        exportCleared: d.exportCleared,
        clearId: d.clearId
      };
    },

    loadExportOpts: function () {
      var o = this.defaultExportOpts();
      var dflt = this.defaultExportOpts();
      try {
        var raw = window.localStorage.getItem(this.EXPORT_KEY);
        if (raw) {
          var s = JSON.parse(raw);
          if (s && typeof s === 'object') {
            Object.keys(o).forEach(function (k) {
              if (s[k] === undefined) return;
              if (k === 'origin' || k === 'base') {
                if (s[k] && typeof s[k] === 'object') {
                  var v = { x: Number(s[k].x), y: Number(s[k].y), z: Number(s[k].z) };
                  o[k] = (isFinite(v.x) && isFinite(v.y) && isFinite(v.z)) ? v : dflt[k];
                }
              } else if (typeof s[k] === typeof o[k]) {
                o[k] = s[k];
              }
            });
          }
        }
      } catch (e) { /* 读不到就用默认 */ }
      return o;
    },

    saveExportOpts: function () {
      try { window.localStorage.setItem(this.EXPORT_KEY, JSON.stringify(this.exportOpts)); } catch (e) { /* 忽略 */ }
    },

    /* 一组互斥按钮 */
    _seg: function (hostId, items, get, set, onChange) {
      var host = $(hostId);
      if (!host) return function () {};
      host.textContent = '';
      items.forEach(function (it) {
        var b = el('button', '', it.name);
        b.setAttribute('data-v', String(it.id));
        host.appendChild(b);
      });
      function mark() {
        var bs = host.querySelectorAll('button');
        for (var i = 0; i < bs.length; i++) {
          bs[i].classList.toggle('on', bs[i].getAttribute('data-v') === String(get()));
        }
      }
      host.addEventListener('click', function (e) {
        var b = e.target.closest('button[data-v]');
        if (!b) return;
        set(b.getAttribute('data-v'));
        mark();
        UI.saveExportOpts();
        UI.syncExportUi();
        if (onChange) onChange(b.getAttribute('data-v'));
        else if (UI._exportPreviewActive) UI.runExportPlan();
      });
      mark();
      return mark;
    },

    _bindExport: function () {
      var o = this.exportOpts = this.loadExportOpts();
      this._exportPreviewActive = false;

      this._seg('exBuildModeSeg', [
        { id: 'native', name: '原生方块' },
        { id: 'color667', name: '667 颜色方块' }
      ], function () { return o.buildMode; }, function (v) { o.buildMode = v; });

      this._seg('exFileModeSeg', [
        { id: 'single', name: '单文件' },
        { id: 'split', name: '主控 + 数据' },
        { id: 'master', name: '仅主控' },
        { id: 'data', name: '仅数据' }
      ], function () { return o.fileMode; }, function (v) { o.fileMode = v; });

      var markPreset = this._seg('exSplitPresetSeg', [
        { id: '2000', name: '2000 条' },
        { id: '5000', name: '5000 条' },
        { id: '10000', name: '10000 条' }
      ], function () { return String(o.splitThreshold); }, function (v) {
        o.splitThreshold = Math.max(100, Number(v) || 5000);
        if ($('exSplitThreshold')) $('exSplitThreshold').value = String(o.splitThreshold);
      });
      this._markSplitPreset = markPreset;

      var thInp = $('exSplitThreshold');
      if (thInp) {
        thInp.value = String(o.splitThreshold);
        thInp.addEventListener('change', function () {
          var v = Math.round(Number(this.value));
          if (!isFinite(v) || v < 100) v = 5000;
          o.splitThreshold = v;
          this.value = String(v);
          markPreset();
          UI.saveExportOpts();
          UI.syncExportUi();
          if (UI._exportPreviewActive) UI.runExportPlan();
        });
      }

      this._seg('exScopeSeg', [
        { id: 'modified', name: '仅改动' }, { id: 'shell', name: '改动+壳体' }, { id: 'full', name: '完整矩形' }
      ], function () { return o.scope; }, function (v) { o.scope = v; });
      this._seg('exRangeSeg', [
        { id: 'auto', name: '自动（全改动）' }, { id: 'manual', name: '手动' }
      ], function () { return o.range; }, function (v) { o.range = v; });
      this._seg('exYSeg', [
        { id: 'auto', name: '自动' }, { id: 'anchor', name: '基准以上' }, { id: 'manual', name: '手动' }
      ], function () { return o.yRange; }, function (v) { o.yRange = v; });
      this._seg('exPlaceModeSeg', [
        { id: 'player', name: '玩家脚下' }, { id: 'fixed', name: '固定坐标' }
      ], function () { return o.placeMode; }, function (v) {
        var prev = o.placeMode;
        o.placeMode = v;
        if (prev !== v) {
          if (v === 'fixed' && o.base.x === 0 && o.base.y === 0 && o.base.z === 0) {
            o.base.y = W.ORIGIN.y;
            if ($('exBY')) $('exBY').value = String(o.base.y);
          } else if (v === 'player' && o.base.x === 0 && o.base.y === W.ORIGIN.y && o.base.z === 0) {
            o.base.y = 0;
            if ($('exBY')) $('exBY').value = '0';
          }
        }
      });
      this._seg('exTileSeg', [
        { id: '32', name: '32' }, { id: '64', name: '64' }, { id: '128', name: '128' }
      ], function () { return String(o.tile); }, function (v) { o.tile = Number(v); });
      this._seg('exOriginSeg', [
        { id: 'anchor', name: '基准点 0,7,0' }, { id: 'manual', name: '自定义' }
      ], function () { return o.originMode; }, function (v) { o.originMode = v; });

      function num(id, key, sub) {
        var inp = $(id);
        if (!inp) return;
        inp.value = String(sub ? o[key][sub] : o[key]);
        inp.addEventListener('change', function () {
          var v = Math.round(Number(this.value));
          if (!isFinite(v)) { this.value = String(sub ? o[key][sub] : o[key]); return; }
          if (sub) o[key][sub] = v; else o[key] = v;
          this.value = String(v);
          UI.saveExportOpts();
          UI.syncExportUi();
          if (UI._exportPreviewActive) UI.runExportPlan();
        });
      }
      num('exX0', 'x0'); num('exX1', 'x1'); num('exZ0', 'z0'); num('exZ1', 'z1');
      num('exY0', 'yMin'); num('exY1', 'yMax');
      num('exOX', 'origin', 'x'); num('exOY', 'origin', 'y'); num('exOZ', 'origin', 'z');
      num('exBX', 'base', 'x'); num('exBY', 'base', 'y'); num('exBZ', 'base', 'z');
      num('exClearId', 'clearId');

      var cl = $('exCleared');
      if (cl) {
        cl.checked = !!o.exportCleared;
        cl.addEventListener('change', function () {
          o.exportCleared = this.checked;
          UI.saveExportOpts();
          UI.syncExportUi();
          if (UI._exportPreviewActive) UI.runExportPlan();
        });
      }

      $('exPlan').addEventListener('click', function () { UI.runExportPlan(); });
      $('exRun').addEventListener('click', function () { UI.runExport(); });

      this.syncExportUi();
    },

    syncExportUi: function () {
      var o = this.exportOpts;
      if (!o || !$('exScopeHint')) return;
      var E = SBW.Exporter;
      if ($('exBuildModeHint')) $('exBuildModeHint').textContent = E.BUILD_MODE_DESC[o.buildMode] || '';
      if ($('exFileModeHint')) $('exFileModeHint').textContent = E.FILE_MODE_DESC[o.fileMode] || '';
      if ($('exSplitWrap')) {
        $('exSplitWrap').style.display = (o.fileMode === 'split' || o.fileMode === 'data') ? '' : 'none';
      }
      if ($('exSplitHint')) {
        $('exSplitHint').textContent = '每卷上限 ' + fmtInt(o.splitThreshold) + ' 条压缩长方体；未超基数仅出 1 个数据文件，超过后自动拆分。';
      }
      if ($('exBaseLbl')) $('exBaseLbl').textContent = o.placeMode === 'fixed' ? '坐标' : '偏移';
      $('exScopeHint').textContent = E.SCOPE_DESC[o.scope] || '';
      $('exManual').style.display = o.range === 'manual' ? '' : 'none';
      $('exYManual').style.display = o.yRange === 'manual' ? '' : 'none';
      $('exOriginManual').style.display = o.originMode === 'manual' ? '' : 'none';
      var anchorBtn = $('exOriginSeg') && $('exOriginSeg').querySelector('button[data-v="anchor"]');
      if (anchorBtn) anchorBtn.textContent = '基准点 0,' + SBW.World.origin.y + ',0';
      $('exTileHint').textContent = '内部按 ' + o.tile + '×' + o.tile + ' 格分块（供传送加载用，不再逐块拆分文件）。';
      $('exModeHint').textContent = this.storageMode === 'server'
        ? '仅输出纯净 .lua 脚本至 exports/，分析报告见下方。'
        : '仅触发下载纯净 .lua 脚本，分析报告见下方。';
      this.refreshMapping();
    },

    refreshMapping: function () {
      var st = $('mpStatus');
      if (!st) return;
      st.textContent = '已固定接入 ' + Blocks.count + ' 种官方方块真实 ID · 零映射直出纯净 .lua';
    },

    /* 把界面上的设置收成一份导出参数 */
    collectExportOpts: function () {
      var o = this.exportOpts;
      return {
        project: Project.name,
        buildMode: o.buildMode,
        fileMode: o.fileMode,
        splitThreshold: o.splitThreshold,
        scope: o.scope,
        range: o.range,
        x0: o.x0, x1: o.x1, z0: o.z0, z1: o.z1,
        yRange: o.yRange, yMin: o.yMin, yMax: o.yMax,
        tile: o.tile,
        placeMode: o.placeMode,
        origin: o.originMode === 'manual'
          ? { x: o.origin.x, y: o.origin.y, z: o.origin.z }
          : { x: SBW.World.origin.x, y: SBW.World.origin.y, z: SBW.World.origin.z },
        base: { x: o.base.x, y: o.base.y, z: o.base.z },
        exportCleared: o.exportCleared,
        clearId: o.clearId
      };
    },

    renderExport: function (text, kind) {
      var host = $('exOut');
      if (!host) return;
      host.textContent = '';
      host.appendChild(el('div', 'ex-msg' + (kind ? ' ' + kind : ''), text));
    },

    /* 在软件面板内直接呈现完整分析与导出报告（不再往磁盘写多余附件） */
    renderExportReport: function (rep, ioRes, errorText) {
      var host = $('exOut');
      if (!host) return;
      host.textContent = '';

      var E = SBW.Exporter;
      var ok = rep && rep.verify && rep.verify.ok && !errorText;
      var exported = !!ioRes;

      /* 1. 顶部状态栏 */
      var headCls = errorText ? 'err' : (ok ? 'ok' : 'warn');
      var head = el('div', 'ex-head ' + headCls);
      var titleTxt = errorText
        ? errorText
        : (exported ? '导出成功 · 校验：通过' : '分析预览 · 校验：通过');
      head.appendChild(el('span', 'ex-head-title', titleTxt));
      var fileList = (exported && ioRes.files && ioRes.files.length)
        ? ioRes.files
        : (rep ? rep.plannedFiles : []);
      head.appendChild(el('span', 'ex-badge', fileList.length + ' 个 .lua'));
      host.appendChild(head);

      if (!rep) return;

      /* 2. 核心指标 2×3 网格 */
      var metrics = el('div', 'ex-metrics');
      function addMetric(k, v, warn) {
        var m = el('div', 'ex-m' + (warn ? ' warn' : ''));
        m.appendChild(el('span', '', k));
        var b = el('b', '', v);
        b.title = v;
        m.appendChild(b);
        metrics.appendChild(m);
      }
      addMetric('方块总数', fmtInt(rep.cells) + ' 格');
      addMetric('压缩长方体', fmtInt(rep.rects) + ' 条 · ' + rep.ratio);
      addMetric('默认建造', E.BUILD_MODES[rep.options.buildMode] || rep.options.buildMode);
      addMetric('文件方式', E.FILE_MODES[rep.options.fileMode] || rep.options.fileMode);
      addMetric('平面范围', 'X ' + rep.range.x0 + '..' + rep.range.x1 + ' / Z ' + rep.range.z0 + '..' + rep.range.z1);
      addMetric('游戏内 Y', rep.gameY.min + ' .. ' + rep.gameY.max + (rep.gameY.warn ? ' !' : ''), rep.gameY.warn);
      host.appendChild(metrics);

      /* 3. 输出脚本清单（纯 .lua） */
      var fCard = el('div', 'ex-card');
      var fTitle = el('div', 'ex-card-t');
      fTitle.appendChild(el('span', '', exported ? '已输出脚本' : '预计输出脚本'));
      var splitNote = (rep.options.fileMode === 'split' || rep.options.fileMode === 'data')
        ? ('基数 ' + fmtInt(rep.options.splitThreshold) + ' 条/卷')
        : '无额外附件';
      fTitle.appendChild(el('small', '', splitNote));
      fCard.appendChild(fTitle);

      if (exported) {
        if (ioRes.mode === 'server' && ioRes.dir) {
          fCard.appendChild(el('div', 'ex-path', '目录：' + ioRes.dir));
        } else if (ioRes.fallback) {
          fCard.appendChild(el('div', 'ex-warn', '服务器写入失败（' + ioRes.error + '），已改为浏览器下载。'));
        } else {
          fCard.appendChild(el('div', 'ex-path', '已触发浏览器下载，共 ' + fileList.length + ' 个 .lua 脚本。'));
        }
      }

      var fl = el('div', 'ex-flist');
      var plannedMap = Object.create(null);
      (rep.plannedFiles || []).forEach(function (pf) { plannedMap[pf.name] = pf; });
      fileList.forEach(function (f) {
        var pf = plannedMap[f.name] || f;
        var row = el('div', 'ex-frow');
        var role = pf.role || 'single';
        var tagTxt = role === 'single' ? '单文件' : (role === 'master' ? '主控' : ('数据' + (pf.batchIndex ? ' ' + pf.batchIndex + '/' + pf.batchTotal : '')));
        row.appendChild(el('span', 'ex-ftag ' + role, tagTxt));
        var nm = el('span', 'ex-fname', f.name);
        nm.title = f.name;
        row.appendChild(nm);
        var meta = f.bytes != null
          ? fmtBytes(f.bytes)
          : (role === 'master' ? (pf.tiles + ' 块总控') : (fmtInt(pf.rects) + ' 条'));
        row.appendChild(el('span', 'ex-fmeta', meta));
        fl.appendChild(row);
      });
      fCard.appendChild(fl);
      host.appendChild(fCard);

      /* 4. 方块用量明细（内置于软件界面，取代磁盘 CSV/MD 报告） */
      if (rep.usedTypes && rep.usedTypes.length) {
        var bCard = el('div', 'ex-card');
        var bTitle = el('div', 'ex-card-t');
        bTitle.appendChild(el('span', '', '方块用量分析'));
        bTitle.appendChild(el('small', '', rep.usedTypes.length + ' 种方块'));
        bCard.appendChild(bTitle);

        var bl = el('div', 'ex-blist');
        var maxCnt = rep.usedTypes[0].count || 1;
        rep.usedTypes.forEach(function (u) {
          var wrap = el('div', '');
          var row = el('div', 'ex-brow');
          var sw = el('i', 'ex-bsw');
          sw.style.background = u.color;
          sw.title = u.color;
          row.appendChild(sw);
          row.appendChild(el('span', 'ex-bname', u.name));
          var idTag = u.customColor667
            ? ('#667·' + u.customColor667)
            : ('#' + u.realId + (u.realData ? ':' + u.realData : ''));
          row.appendChild(el('span', 'ex-bid', idTag));
          row.appendChild(el('span', 'ex-bcnt', fmtInt(u.count)));
          wrap.appendChild(row);

          var bar = el('div', 'ex-bbar');
          var fill = el('i', '');
          fill.style.width = Math.max(3, Math.round(u.count * 100 / maxCnt)) + '%';
          fill.style.background = u.color;
          bar.appendChild(fill);
          wrap.appendChild(bar);
          bl.appendChild(wrap);
        });
        bCard.appendChild(bl);
        host.appendChild(bCard);
      }

      /* 5. 游戏内双模式聊天指令速查 */
      var cCard = el('div', 'ex-card');
      var cTitle = el('div', 'ex-card-t');
      cTitle.appendChild(el('span', '', '迷你世界 2.0 聊天指令'));
      cTitle.appendChild(el('small', '', '同脚本双模式'));
      cCard.appendChild(cTitle);
      var cmds = el('div', 'ex-cmds');
      [
        ['建图', '默认模式'],
        ['原生建图', '官方方块'],
        ['色块建图', '667上色'],
        ['切材质', '切换模式'],
        ['测色', '试色4格'],
        ['停', '暂停'],
        ['查', '看进度'],
        ['重来', '重置']
      ].forEach(function (pair) {
        var chip = el('span', 'ex-cmd');
        chip.appendChild(el('b', '', pair[0]));
        chip.appendChild(document.createTextNode(pair[1]));
        cmds.appendChild(chip);
      });
      cCard.appendChild(cmds);
      host.appendChild(cCard);

      /* 6. 告警提示 */
      if (rep.warnings && rep.warnings.length) {
        var ws = el('div', 'ex-warns');
        rep.warnings.forEach(function (w) { ws.appendChild(el('div', 'ex-warn', '提示：' + w)); });
        host.appendChild(ws);
      }
    },

    runExportPlan: function () {
      var r;
      try {
        r = SBW.Exporter.plan(this.collectExportOpts());
      } catch (e) {
        this.renderExport('分析失败：' + (e && e.message ? e.message : e), 'err');
        return;
      }
      this._exportPreviewActive = true;
      if (!r.report) { this.renderExport(r.error || '分析失败', 'err'); return; }
      this.renderExportReport(r.report, null, r.ok ? null : r.error);
    },

    runExport: function () {
      var self = this;
      var r;
      this.renderExport('正在生成 .lua 建图脚本…', '');
      try {
        r = SBW.Exporter.generate(this.collectExportOpts());
      } catch (e) {
        this.renderExport('导出失败：' + (e && e.message ? e.message : e), 'err');
        return;
      }
      this._exportPreviewActive = true;
      if (!r.ok) {
        this.renderExportReport(r.report, null, r.error || '导出失败');
        return;
      }
      Storage.writeExport(Project.name, r.files).then(function (res) {
        self.renderExportReport(r.report, res, null);
        if (res.mode === 'server') {
          self.toast('已导出 ' + res.files.length + ' 个 .lua 脚本到 exports/', 'ok');
        } else {
          self.toast('已触发下载 ' + res.files.length + ' 个 .lua 脚本', res.fallback ? 'warn' : 'ok');
        }
      }).catch(function (e) {
        self.renderExport('写入失败：' + (e && e.message ? e.message : e), 'err');
      });
    },

    /* ------------------------------ 弹窗 ------------------------------ */

    prompt: function (title, msg, value, onOk) {
      $('modalTitle').textContent = title;
      $('modalMsg').textContent = msg || '';
      var inp = $('modalInput');
      inp.style.display = '';
      inp.value = value || '';
      this._modalCb = onOk;
      this._modalInput = true;
      $('modal').classList.remove('hid');
      setTimeout(function () { inp.focus(); inp.select(); }, 30);
    },

    confirm: function (title, msg, onOk) {
      $('modalTitle').textContent = title;
      $('modalMsg').textContent = msg || '';
      $('modalInput').style.display = 'none';
      this._modalCb = onOk;
      this._modalInput = false;
      $('modal').classList.remove('hid');
    },

    _modalClose: function (ok) {
      var cb = this._modalCb;
      this._modalCb = null;
      $('modal').classList.add('hid');
      if (ok && cb) cb(this._modalInput ? $('modalInput').value : true);
    },

    _bindModal: function () {
      $('modalOk').addEventListener('click', function () { UI._modalClose(true); });
      $('modalCancel').addEventListener('click', function () { UI._modalClose(false); });
      $('modal').addEventListener('mousedown', function (e) {
        if (e.target === this) UI._modalClose(false);
      });
    },

    /* ------------------------------ 快捷键 ------------------------------ */

    _bindKeys: function () {
      window.addEventListener('keydown', function (e) {
        if (!$('modal').classList.contains('hid')) {
          if (e.key === 'Escape') { UI._modalClose(false); e.preventDefault(); }
          else if (e.key === 'Enter') { UI._modalClose(true); e.preventDefault(); }
          return;
        }
        if (e.key === 'Escape' && UI._menuOpen >= 0) { UI._openMenu(-1); e.preventDefault(); return; }
        if (e.key === 'Escape') { UI.closeCtx(); UI.closePalette(); }
        if (isTyping(e)) return;

        var ctrl = e.ctrlKey || e.metaKey;
        if (ctrl) {
          if (e.code === 'KeyZ') { e.preventDefault(); if (e.shiftKey) UI.redo(); else UI.undo(); }
          else if (e.code === 'KeyY') { e.preventDefault(); UI.redo(); }
          else if (e.code === 'KeyS') { e.preventDefault(); SBW.App.saveNow(true); }
          else if (e.code === 'KeyK') { e.preventDefault(); UI.openPalette(); }
          else if (e.code === 'KeyC') { e.preventDefault(); UI.run('sel.copy'); }
          else if (e.code === 'KeyX') { e.preventDefault(); UI.run('sel.cut'); }
          else if (e.code === 'KeyV') { e.preventDefault(); UI.run('sel.paste'); }
          return;
        }
        if (e.altKey) return;

        if (e.code === 'Tab') {
          e.preventDefault();
          UI.run('win.collapsePanel');
          return;
        }
        if (e.shiftKey && e.code === 'KeyX') {
          e.preventDefault();
          UI.swapBlocks();
          return;
        }

        var m = /^Digit([1-9])$/.exec(e.code);
        if (m) { UI.setSlot(Number(m[1]) - 1); return; }

        /* 定盒第 3 步：PageUp / PageDown 微调高度（滚轮也可以） */
        if (e.code === 'PageUp' || e.code === 'PageDown') {
          var d = (e.code === 'PageUp' ? 1 : -1) * (e.shiftKey ? 8 : 1);
          if (Tools.nudgeBoxHeight(d)) { e.preventDefault(); Tools.updateHover(); return; }
        }

        switch (e.code) {
          case 'BracketLeft': UI.cycleSlot(-1); break;
          case 'BracketRight': UI.cycleSlot(1); break;
          case 'KeyZ': Tools.setTool('place'); break;
          case 'KeyX': Tools.setTool('erase'); break;
          case 'KeyC': Tools.setTool('box'); break;
          case 'KeyV': Tools.setTool('pick'); break;
          case 'KeyR':
            if (Tools.pasting && Tools.clip) Tools.clipRotate();
            else Tools.setTool('shape');
            break;
          case 'KeyU': Tools.setTool('fill'); break;
          case 'KeyI': Tools.setTool('replace'); break;
          case 'KeyO': Tools.setTool('select'); break;
          case 'KeyL': Tools.setTool('measure'); break;
          case 'KeyK': Tools.setTool('anchor'); break;
          case 'KeyF': Camera.toggleFly(); break;
          case 'KeyG': UI.toggleSetting('grid'); break;
          case 'KeyB': UI.toggleSetting('chunk'); break;
          case 'KeyM': UI.toggleSetting('markers'); break;
          case 'KeyH': UI.toggleSetting('sliceOn'); break;
          case 'KeyT': UI.focusHover(); break;
          case 'KeyN': UI.setPreset('top'); break;
          case 'KeyP': UI.setPreset('persp'); break;
          case 'KeyY': UI.run('view.quad'); break;
          case 'Home':
          case 'Digit0': { var o0 = SBW.World.origin; Camera.goTo(o0.x, o0.y, o0.z); break; }
          case 'Delete': if (Tools.sel) Tools.selErase(); break;
          case 'Escape':
            if (!Tools.cancel() && Tools.sel) Tools.selClear();
            break;
          default: break;
        }
      });
    },

    _bindDrop: function () {
      window.addEventListener('dragenter', function (e) {
        e.preventDefault();
        UI._dropDepth++;
        document.body.classList.add('dropping');
      });
      window.addEventListener('dragover', function (e) { e.preventDefault(); });
      window.addEventListener('dragleave', function () {
        UI._dropDepth = Math.max(0, UI._dropDepth - 1);
        if (!UI._dropDepth) document.body.classList.remove('dropping');
      });
      window.addEventListener('drop', function (e) {
        e.preventDefault();
        UI._dropDepth = 0;
        document.body.classList.remove('dropping');
        var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (!f) return;
        if (/\.blueprint\.json$/i.test(f.name)) UI.importBlueprintFile(f);
        else if (/\.obj$/i.test(f.name)) UI.importObjFile(f);
        else SBW.App.importFile(f);
      });
    },

    /* ------------------------------ 提示 / 状态栏 ------------------------------ */

    toast: function (msg, kind) {
      var host = $('toast');
      var t = el('div', 'tmsg' + (kind ? ' ' + kind : ''), msg);
      host.appendChild(t);
      while (host.children.length > 4) host.removeChild(host.firstChild);
      setTimeout(function () {
        t.style.transition = 'opacity .25s';
        t.style.opacity = '0';
        setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 280);
      }, kind === 'err' ? 4200 : 2400);
      this.log(msg, kind);
    },

    setSaveState: function (state, text) {
      this.saveState = state;
      this.saveText = text;
      var cls = state === 'saved' ? 'ok' : (state === 'error' ? 'err' : 'warn');
      var a = $('hSave'), b = $('pjStatus');
      if (a) { a.textContent = text; a.className = cls; }
      if (b) { b.textContent = text; b.className = 'pj-status ' + cls; }
      if ($('hSaveDot')) $('hSaveDot').className = 'sb-dot ' + cls;
      if ($('mbProjDot')) $('mbProjDot').className = 'dot ' + cls;
    },

    _setText: function (id, text) {
      if (this._texts[id] === text) return;
      this._texts[id] = text;
      var e = $(id);
      if (e) e.textContent = text;
    },

    frame: function (dt) {
      if (dt > 0) this._fps += (1 / dt - this._fps) * 0.08;
      this._hudAcc += dt;
      if (this._hudAcc < 0.1) return;
      this._hudAcc = 0;

      var h = Tools.hover, p = Tools.place, bp = Tools.boxPreview;
      if (h) {
        var t = Blocks.get(h.id);
        this._setText('hHover', '(' + h.x + ', ' + h.y + ', ' + h.z + ') · ' + (t ? t.name + ' #' + t.realId : '未知'));
      } else {
        this._setText('hHover', '—');
      }

      var placeTxt = '—';
      if (Tools.tool === 'box' && bp) {
        var sx = bp.max.x - bp.min.x + 1, sy = bp.max.y - bp.min.y + 1, sz = bp.max.z - bp.min.z + 1;
        placeTxt = '盒体 ' + sx + '×' + sy + '×' + sz + ' = ' + fmtInt(sx * sy * sz) + ' 格';
      } else if (Tools.tool === 'shape' && bp) {
        var qx = bp.max.x - bp.min.x + 1, qy = bp.max.y - bp.min.y + 1, qz = bp.max.z - bp.min.z + 1;
        placeTxt = '包围盒 ' + qx + '×' + qy + '×' + qz;
      } else if (Tools.tool === 'select' && bp) {
        var ux = bp.max.x - bp.min.x + 1, uy = bp.max.y - bp.min.y + 1, uz = bp.max.z - bp.min.z + 1;
        placeTxt = (Tools.pasting ? '粘贴 ' : '选区 ') + ux + '×' + uy + '×' + uz;
      } else if (p) {
        placeTxt = '(' + p.x + ', ' + p.y + ', ' + p.z + ')';
      }
      this._setText('hPlace', placeTxt);

      if (Camera.mode === 'orbit') {
        var tg = Camera.gTarget;
        this._setText('hCam', '轨道 · 目标 (' + Math.floor(tg.x) + ', ' + Math.floor(tg.y) + ', ' + Math.floor(tg.z) + ') · 距 ' + Math.round(Camera.gDist));
      } else {
        var fp = Camera.pos;
        this._setText('hCam', '飞行 · (' + Math.floor(fp.x) + ', ' + Math.floor(fp.y) + ', ' + Math.floor(fp.z) + ')');
      }

      var ti = null;
      for (var i = 0; i < Tools.TOOLS.length; i++) if (Tools.TOOLS[i].id === Tools.tool) ti = Tools.TOOLS[i];
      var step = '';
      if (Tools.isBoxTool()) {
        if (Tools.boxAnchor && Tools.boxCorner) step = ' · ③ 上下移动定高度，再点一下';
        else if (Tools.boxAnchor) step = ' · ② 点对角';
        else step = ' · ① 点起点';
      }
      var toolTxt = (ti ? ti.name : Tools.tool) +
        (Tools.tool === 'erase' && Tools.eraseMode === 'box' ? '（盒体）' : '') +
        (Tools.brush > 1 ? ' · 笔刷 ' + Tools.brush : '') +
        (Tools.pattern !== 'none' ? ' · ' + Tools.pattern : '') +
        step +
        (Tools.pasting ? ' · 粘贴中' : '');
      this._setText('hTool', toolTxt);

      var ss = Tools.selSize();
      this._setText('hSel', ss ? ss.x + '×' + ss.y + '×' + ss.z + ' = ' + fmtInt(ss.x * ss.y * ss.z) + ' 格' : '—');
      if ($('sbSelWrap')) $('sbSelWrap').classList.toggle('active', !!ss);

      /* 视口悬浮读数：仅在多步定盒 / 粘贴 / 测量时浮现，平时保持画布完全清爽 */
      var hud = '';
      if (Tools.pasting && Tools.clip) {
        hud = '粘贴模式 · ' + Tools.clip.sx + '×' + Tools.clip.sy + '×' + Tools.clip.sz + ' · 点击落位 · 按 R 旋转90° · Esc 取消';
      } else if (Tools.isBoxTool() && Tools.boxAnchor && Tools.boxCorner && bp) {
        var hx = bp.max.x - bp.min.x + 1, hy = bp.max.y - bp.min.y + 1, hz = bp.max.z - bp.min.z + 1;
        hud = '③ 高度 ' + hy + ' 层 · ' + hx + '×' + hy + '×' + hz + ' = ' + fmtInt(hx * hy * hz) + ' 格' +
          (Tools.boxHeightAdj ? '（微调 ' + (Tools.boxHeightAdj > 0 ? '+' : '') + Tools.boxHeightAdj + '）' : '') +
          ' · 滚轮微调 · 点击完成';
      } else if (Tools.isBoxTool() && Tools.boxAnchor) {
        hud = '② 点击对角确定底面 · 右键/Esc 退一步';
      } else if (Tools.isBoxTool()) {
        hud = '① 点击起点开始定盒';
      } else if (Tools.tool === 'measure' && Tools.measure && !Tools.measure.b) {
        hud = '已定起点，点击终点完成测量';
      } else if (Tools.tool === 'anchor') {
        hud = p
          ? ('点击将 (' + p.x + ', ' + p.y + ', ' + p.z + ') 重定位为新基准点 (0, ' + p.y + ', 0)')
          : ('基准点工具：点击方块重定位为 (0, y, 0)，或在顶栏直接设 Y 并生成地形（当前 Y=' + SBW.World.origin.y + '）');
      }
      if (hud) {
        this._setText('hud', hud);
        if ($('hud')) $('hud').classList.remove('hid');
      } else if ($('hud')) {
        $('hud').classList.add('hid');
      }

      this._setText('hProj', Project.name);
      this._setText('hSave', this.saveText);
      var st = Renderer.stats;
      this._setText('hStat', '已改 ' + fmtInt(SBW.World.modified) + ' · ' + Math.round(this._fps) + ' FPS');
      this._setText('mMod', fmtInt(SBW.World.modified));
      this._setText('mChunks', String(st.chunks));

      /* 检查器里的选区 / 测量文字 */
      if (ss) {
        this._setText('selInfo', '已选 ' + ss.x + '×' + ss.y + '×' + ss.z + ' = ' + fmtInt(ss.x * ss.y * ss.z) + ' 格' +
          (Tools.clip && Tools.clip.cells.length ? ' · 剪贴板 ' + fmtInt(Tools.clip.cells.length) + ' 格' : ''));
      } else {
        this._setText('selInfo', '未选中区域，用左侧「选区 (O)」三步框选。');
      }
      var mi = Tools.measureInfo();
      var mTxt = mi
        ? '距离 ' + mi.dist + ' · ΔX ' + mi.dx + ' · ΔY ' + mi.dy + ' · ΔZ ' + mi.dz
        : '点击两点测量距离';
      this._setText('measureInfo', mTxt);
      this._setText('optMeasureVal', mTxt);

      /* 输出面板的统计页（0.5 秒一次） */
      this._statAcc += 0.1;
      if (this._statAcc >= 0.5) {
        this._statAcc = 0;
        this._setText('stMod', fmtInt(SBW.World.modified));
        this._setText('stChunks', String(st.chunks));
        this._setText('stTris', fmtInt(Math.round(st.triangles / 2)));
        this._setText('stFps', Math.round(this._fps) + ' FPS');
        this._setText('stTypes', String(Blocks.count));
        var curB = Blocks.get(Tools.blockId);
        this._setText('stCurId', curB ? (curB.name + ' #' + curB.realId) : '—');
        this._setText('stMap', '固定 ' + Blocks.count + ' 种');
        this._setText('stUndo', SBW.History.undoStack.length + ' 步 · ' + fmtInt(SBW.History.total) + ' 格');
      }
    },

    /* ------------------------------ 视图存档 ------------------------------ */

    serializeView: function () {
      return {
        camera: Camera.getView(),
        blockSpec: Blocks.specOf(Tools.blockId),
        block2Spec: Blocks.specOf(Tools.blockId2),
        tool: Tools.tool,
        boxMode: Tools.boxMode,
        boxAction: Tools.boxAction,
        eraseMode: Tools.eraseMode,
        shape: Tools.shape,
        shapeAxis: Tools.shapeAxis,
        shapeDir: Tools.shapeDir,
        shapeHollow: Tools.shapeHollow,
        brush: Tools.brush,
        pattern: Tools.pattern,
        protectSurface: Tools.protectSurface,
        hotbarSpecs: this.hotbar.map(function (cid) { return Blocks.specOf(cid); }),
        slot: this.slot,
        settings: JSON.parse(JSON.stringify(this.settings))
      };
    },

    applyView: function (view) {
      var v = view && typeof view === 'object' ? view : {};
      var s = this.settings = this.defaultSettings();
      var vs = v.settings && typeof v.settings === 'object' ? v.settings : {};
      ['grid', 'ao', 'chunk', 'markers', 'sliceOn'].forEach(function (k) {
        if (typeof vs[k] === 'boolean') s[k] = vs[k];
      });
      if (Number.isInteger(vs.sliceY) && vs.sliceY >= W.Y_MIN && vs.sliceY <= W.Y_MAX) s.sliceY = vs.sliceY;
      if (Number.isFinite(Number(vs.radius)) && vs.radius !== '' && vs.radius != null) s.radius = Number(vs.radius);

      this.hotbar = this.defaultHotbar();
      var hbs = Array.isArray(v.hotbarSpecs) ? v.hotbarSpecs : (Array.isArray(v.hotbarReal) ? v.hotbarReal : []);
      for (var i = 0; i < 9; i++) {
        var cid = Blocks.resolveSpec(hbs[i]);
        if (cid) this.hotbar[i] = cid;
      }
      this.slot = (Number.isInteger(v.slot) && v.slot >= 0 && v.slot < 9) ? v.slot : 0;

      Tools.boxAnchor = null;
      Tools.boxCorner = null;
      Tools.pasting = false;
      Tools.eraseMode = v.eraseMode === 'box' ? 'box' : 'point';
      Tools.blockId = Blocks.resolveSpec(v.blockSpec != null ? v.blockSpec : v.blockRealId) || this.hotbar[this.slot];
      Tools.blockId2 = Blocks.resolveSpec(v.block2Spec != null ? v.block2Spec : v.block2RealId) || SBW.BLOCK.STONE_BRICK || this.hotbar[1];
      Tools.tool = Tools.TOOLS.some(function (x) { return x.id === v.tool; }) ? v.tool : 'place';
      Tools.boxMode = Tools.BOX_MODES.some(function (x) { return x.id === v.boxMode; }) ? v.boxMode : 'solid';
      Tools.boxAction = v.boxAction === 'clear' ? 'clear' : 'fill';
      Tools.shape = SBW.Shapes.SHAPES.some(function (x) { return x.id === v.shape; }) ? v.shape : 'cylinder';
      Tools.shapeAxis = SBW.Shapes.AXES.some(function (x) { return x.id === v.shapeAxis; }) ? v.shapeAxis : 'y';
      Tools.shapeDir = SBW.Shapes.DIRS.some(function (x) { return x.id === v.shapeDir; }) ? v.shapeDir : '+x';
      Tools.shapeHollow = !!v.shapeHollow;
      Tools.brush = Tools.BRUSHES.indexOf(v.brush) >= 0 ? v.brush : 1;
      Tools.pattern = Tools.PATTERNS.some(function (x) { return x.id === v.pattern; }) ? v.pattern : 'none';
      Tools.protectSurface = typeof v.protectSurface === 'boolean' ? v.protectSurface : (W.PROTECT_SURFACE !== false);
      Tools.sel = null;
      Tools.clip = null;
      Tools.measure = null;

      if (Camera.mode === 'fly') Camera.exitFly();
      Camera.setView(v.camera);

      this.refreshCategories();
      this.renderPatBlock2();
      this.applySettings();
      this.refreshPalette();
      this.onToolChange();
      this.setProjectName(Project.name);
    }
  };

  SBW.UI = UI;
  UI.clock = clock;
  UI.fmtTime = fmtTime;
})(window.SBW = window.SBW || {});
