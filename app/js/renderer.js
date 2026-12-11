/* ============================================================================
 * 沙盒地形工作台 · three.js 渲染
 * 分块网格加载 / 卸载、方块着色器（面明暗 + AO + 单格边线 + 区块边界 + 雾 + 剖切）、
 * 基准点与轴线标记、光标高亮与盒体预览。
 * ========================================================================== */
(function (SBW) {
  'use strict';

  var R = SBW.CONFIG.RENDER, W = SBW.CONFIG.WORLD;
  var CS = W.CHUNK;
  var THREE_ = window.THREE;

  function f4(v) { return Number(v).toFixed(4); }

  function hexToRgb01(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  var VERT = [
    'attribute vec4 aColor;',
    'attribute float aAo;',
    'uniform vec3 uFocusView;',
    'varying vec3 vPos;',
    'varying vec3 vNor;',
    'varying vec4 vColor;',
    'varying float vAo;',
    'varying float vShade;',
    'varying float vFogDist;',
    'varying float vCamDist;',
    'void main() {',
    '  vPos = position;',
    '  vNor = normal;',
    '  vColor = aColor;',
    '  vAo = aAo;',
    '  vShade = normal.y > 0.5 ? ' + f4(R.FACE_SHADE.top) + ' : (normal.y < -0.5 ? ' + f4(R.FACE_SHADE.bottom) +
      ' : (abs(normal.x) > 0.5 ? ' + f4(R.FACE_SHADE.x) + ' : ' + f4(R.FACE_SHADE.z) + '));',
    '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
    '  vec3 off = mv.xyz - uFocusView;',
    '  vec3 woff = (vec4(off, 0.0) * viewMatrix).xyz;',   // 视图空间偏移转回世界方向
    '  vFogDist = length(woff.xz);',                      // 到加载中心的水平距离
    '  vCamDist = length(mv.xyz);',
    '  gl_Position = projectionMatrix * mv;',
    '}'
  ].join('\n');

  var FRAG = [
    'uniform float uGrid;',
    'uniform float uAo;',
    'uniform float uChunk;',
    'uniform float uSliceY;',
    'uniform vec3 uFogColor;',
    'uniform float uFogNear;',
    'uniform float uFogFar;',
    'uniform vec3 uLineColor;',
    'varying vec3 vPos;',
    'varying vec3 vNor;',
    'varying vec4 vColor;',
    'varying float vAo;',
    'varying float vShade;',
    'varying float vFogDist;',
    'varying float vCamDist;',
    'void main() {',
    '  if (vPos.y > uSliceY + 0.999) discard;',
    '  vec3 col = vColor.rgb * vShade;',
    '  col *= mix(1.0, vAo, uAo);',
    '',
    '  vec3 plane = 1.0 - abs(vNor);',                    // 面内两个轴
    '  vec3 fw = max(fwidth(vPos), vec3(1e-5));',
    '  vec3 d = abs(fract(vPos - 0.5) - 0.5) / fw;',
    '  d = mix(vec3(1e6), d, plane);',                    // 面法线方向不参与取最小值
    '  float px = min(d.x, min(d.y, d.z));',
    '  float fade = 1.0 - smoothstep(26.0, 96.0, vCamDist);',
    '  float line = (1.0 - smoothstep(0.0, 1.15, px)) * uGrid * fade;',
    '  col = mix(col, col * 0.52, line * 0.8);',
    '',
    '  vec3 dc = abs(fract(vPos / 16.0 - 0.5) - 0.5) * 16.0 / fw;',
    '  dc = mix(vec3(1e6), dc, plane);',
    '  float pxc = min(dc.x, min(dc.y, dc.z));',
    '  float fade2 = 1.0 - smoothstep(70.0, 260.0, vCamDist);',
    '  float cline = (1.0 - smoothstep(1.0, 2.2, pxc)) * uChunk * fade2;',
    '  col = mix(col, uLineColor, cline * 0.9);',
    '',
    '  float fog = smoothstep(uFogNear, uFogFar, vFogDist);',
    '  col = mix(col, uFogColor, fog);',
    '  gl_FragColor = vec4(col, vColor.a);',
    '}'
  ].join('\n');

  var Renderer = {
    canvas: null, renderer: null, scene: null, camera: null,
    uniforms: null, matOpaque: null, matTrans: null,
    meshes: new Map(),          // "cx,cz" → { cx, cz, opaque, trans }
    dirty: new Set(),           // 需要立刻重建的已加载区块（编辑造成）
    bulk: new Set(),            // 需要重建但可分帧的区块（改方块颜色等）
    pending: [],                // 待生成网格的区块（按距离，近的在前）
    pendingSet: new Set(),
    radius: R.VIEW_RADIUS,
    focus: null,
    stats: { chunks: 0, pending: 0, triangles: 0, builds: 0, quads: 0 },
    markers: {},
    labels: [],
    /* 视口布局：single 单视口 / quad 四视图（顶 / 前 / 侧 / 透视） */
    layout: 'single',
    views: [],                  // [{ id, name, cam, x, y, w, h }]，坐标为画布内 CSS 像素（左上角原点）
    activeView: null,           // 鼠标当前所在视口
    mirror: { x: false, z: false, ax: 0, az: 0 },
    _scanKey: null, _w: 0, _h: 0, _v: null, _labelRoot: null,
    _vtitle: [],

    init: function (canvas, labelRoot) {
      this.canvas = canvas;
      this._labelRoot = labelRoot;
      this._v = new THREE_.Vector3();

      var r = this.renderer = new THREE_.WebGLRenderer({
        canvas: canvas, antialias: true, alpha: false, powerPreference: 'high-performance'
      });
      r.setClearColor(new THREE_.Color(R.BG_COLOR), 1);
      r.info.autoReset = false;      // 四视图一帧渲染四次，自己统计

      this.scene = new THREE_.Scene();
      this.camera = new THREE_.PerspectiveCamera(R.FOV, 1, R.NEAR, R.FAR);
      this.focus = new THREE_.Vector3(W.ORIGIN.x, W.ORIGIN.y, W.ORIGIN.z);

      /* 三个正交向的辅助相机：视场角收窄、距离拉远，近似正交 */
      this.auxCams = {
        top: new THREE_.PerspectiveCamera(26, 1, R.NEAR, R.FAR * 2),
        front: new THREE_.PerspectiveCamera(26, 1, R.NEAR, R.FAR * 2),
        side: new THREE_.PerspectiveCamera(26, 1, R.NEAR, R.FAR * 2)
      };
      this.views = [{ id: 'persp', name: '透视', cam: this.camera, x: 0, y: 0, w: 1, h: 1 }];
      this.activeView = this.views[0];

      this._initMaterials();
      this._initMarkers();
      this._initMirror();
      this._initViewTitles();
      this.setRadius(this.radius);
      this.resize();
      return this;
    },

    _initMaterials: function () {
      var bg = hexToRgb01(R.BG_COLOR);
      this.uniforms = {
        uGrid: { value: 1 },
        uAo: { value: 1 },
        uChunk: { value: 0 },
        uSliceY: { value: W.Y_MAX },
        uFogColor: { value: new THREE_.Vector3(bg[0], bg[1], bg[2]) },
        uFogNear: { value: 100 },
        uFogFar: { value: 160 },
        uLineColor: { value: new THREE_.Vector3(0.79, 0.63, 0.35) },
        uFocusView: { value: new THREE_.Vector3() }
      };
      var base = {
        uniforms: this.uniforms,
        vertexShader: VERT,
        fragmentShader: FRAG,
        extensions: { derivatives: true, fragDepth: false, drawBuffers: false, shaderTextureLOD: false }
      };
      this.matOpaque = new THREE_.ShaderMaterial(base);
      var t = new THREE_.ShaderMaterial(base);
      t.transparent = true;
      t.depthWrite = false;
      this.matTrans = t;
    },

    _line: function (points, color, opacity, depthTest) {
      var geo = new THREE_.BufferGeometry();
      geo.setAttribute('position', new THREE_.Float32BufferAttribute(points, 3));
      var mat = new THREE_.LineBasicMaterial({
        color: color, transparent: true, opacity: opacity,
        depthTest: depthTest !== false, depthWrite: false
      });
      var l = new THREE_.LineSegments(geo, mat);
      l.frustumCulled = false;
      l.renderOrder = 20;
      return l;
    },

    _boxEdges: function (size, color, opacity, depthTest) {
      var geo = new THREE_.EdgesGeometry(new THREE_.BoxGeometry(size, size, size));
      var mat = new THREE_.LineBasicMaterial({
        color: color, transparent: true, opacity: opacity,
        depthTest: depthTest !== false, depthWrite: false
      });
      var l = new THREE_.LineSegments(geo, mat);
      l.renderOrder = 30;
      return l;
    },

    _initMarkers: function () {
      var O = W.ORIGIN, A = W.ANCHOR_BLOCK, L = R.AXIS_LENGTH;
      var ox = O.x, oy = O.y, oz = O.z, k;
      var m = this.markers = {};

      // 基准世界点：金色线框方块
      m.anchor = this._boxEdges(1.02, 0xc9a15a, 1, false);
      m.anchor.position.set(A.x + 0.5, A.y + 0.5, A.z + 0.5);
      m.anchor.renderOrder = 22;
      this.scene.add(m.anchor);

      // 基准点：原点格（基准世界点正上方的空气格）淡金线框 + 菱形
      m.originCell = this._boxEdges(1.01, 0xe6c58b, 0.55, false);
      m.originCell.position.set(ox + 0.5, oy + 0.5, oz + 0.5);
      m.originCell.renderOrder = 22;
      this.scene.add(m.originCell);

      m.diamond = new THREE_.Mesh(
        new THREE_.OctahedronGeometry(0.13, 0),
        new THREE_.MeshBasicMaterial({ color: 0xf2d9a0, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false })
      );
      m.diamond.position.set(ox, oy, oz);
      m.diamond.renderOrder = 24;
      this.scene.add(m.diamond);

      // 轴线：贴着方块网格线，Y 抬 0.03 避免与地表共面
      var y = oy + 0.03, pts, i;
      pts = [ox - L, 0, oz, ox + L, 0, oz];
      for (k = -L; k <= L; k += 8) pts.push(ox + k, 0, oz - 0.32, ox + k, 0, oz + 0.32);
      m.axisX = this._line(pts, 0xe0604a, 0.9, false);
      m.axisX.position.y = y;
      this.scene.add(m.axisX);

      pts = [ox, 0, oz - L, ox, 0, oz + L];
      for (k = -L; k <= L; k += 8) pts.push(ox - 0.32, 0, oz + k, ox + 0.32, 0, oz + k);
      m.axisZ = this._line(pts, 0x4fa3c7, 0.9, false);
      m.axisZ.position.y = y;
      this.scene.add(m.axisZ);

      pts = [ox, 0, oz, ox, 40, oz];
      for (i = 0; i <= 40; i += 4) pts.push(ox - 0.3, i, oz, ox + 0.3, i, oz);
      m.axisY = this._line(pts, 0x8fae6a, 0.8, false);
      this.scene.add(m.axisY);

      // 基准平面指示网格（当基准点高度 Y != 7 或激活基准点工具时显示，直观标示 Y = origin.y 平面）
      var planeR = 16, pPts = [];
      for (k = -planeR; k <= planeR; k += 4) {
        pPts.push(-planeR, 0, k, planeR, 0, k);
        pPts.push(k, 0, -planeR, k, 0, planeR);
      }
      m.anchorPlane = this._line(pPts, 0xe6c58b, 0.32, true);
      m.anchorPlane.position.set(0, oy + 0.02, 0);
      m.anchorPlane.visible = false;
      this.scene.add(m.anchorPlane);

      // 光标：命中方块线框 + 待放置方块半透明预览
      m.hover = this._boxEdges(1.008, 0xffffff, 0.95, true);
      m.hover.visible = false;
      this.scene.add(m.hover);

      m.ghost = new THREE_.Mesh(
        new THREE_.BoxGeometry(1.004, 1.004, 1.004),
        new THREE_.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false })
      );
      m.ghost.visible = false;
      m.ghost.renderOrder = 28;
      this.scene.add(m.ghost);

      // 盒体预览
      m.box = new THREE_.Mesh(
        new THREE_.BoxGeometry(1, 1, 1),
        new THREE_.MeshBasicMaterial({ color: 0xc9a15a, transparent: true, opacity: 0.22, depthWrite: false })
      );
      m.box.visible = false;
      m.box.renderOrder = 26;
      var boxEdges = this._boxEdges(1, 0xc9a15a, 0.95, false);
      m.box.add(boxEdges);
      this.scene.add(m.box);

      // 文字标签（HTML 叠加）
      this.labels = [];
      this._addLabel('基准点 (' + O.x + ', ' + O.y + ', ' + O.z + ')', ox + 0.5, oy + 0.5, oz + 0.5, 'lb origin', 0);
      this._addLabel('基准世界点 (' + A.x + ', ' + A.y + ', ' + A.z + ')', A.x + 0.5, A.y + 0.5, A.z + 0.5, 'lb anchor', 150);
      this._addLabel('+X', ox + L + 1.5, oy, oz, 'lb ax-x', 0);
      this._addLabel('+Z', ox, oy, oz + L + 1.5, 'lb ax-z', 0);
      this._addLabel('+Y', ox, 41, oz, 'lb ax-y', 0);

      // 选区：青色线框 + 极淡填充
      m.sel = new THREE_.Mesh(
        new THREE_.BoxGeometry(1, 1, 1),
        new THREE_.MeshBasicMaterial({ color: 0x6fc3e8, transparent: true, opacity: 0.10, depthWrite: false })
      );
      m.sel.visible = false;
      m.sel.renderOrder = 25;
      m.sel.add(this._boxEdges(1, 0x6fc3e8, 0.95, false));
      this.scene.add(m.sel);

      // 测量线：两点之间一条亮线
      var mg = new THREE_.BufferGeometry();
      mg.setAttribute('position', new THREE_.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3));
      m.measure = new THREE_.LineSegments(mg, new THREE_.LineBasicMaterial({
        color: 0xf2d9a0, transparent: true, opacity: 1, depthTest: false, depthWrite: false
      }));
      m.measure.frustumCulled = false;
      m.measure.renderOrder = 31;
      m.measure.visible = false;
      this.scene.add(m.measure);
    },

    _addLabel: function (text, x, y, z, cls, maxDist) {
      if (!this._labelRoot) return;
      var el = document.createElement('div');
      el.className = cls;
      el.textContent = text;
      this._labelRoot.appendChild(el);
      this.labels.push({ el: el, x: x, y: y, z: z, maxDist: maxDist, on: false });
    },

    /* 对称面：两块半透明竖直平面，跟着镜头关注点走 */
    _initMirror: function () {
      var mk = function (color) {
        var g = new THREE_.PlaneGeometry(1, 1);
        var m = new THREE_.MeshBasicMaterial({
          color: color, transparent: true, opacity: 0.13, side: THREE_.DoubleSide,
          depthWrite: false, depthTest: false
        });
        var mesh = new THREE_.Mesh(g, m);
        mesh.visible = false;
        mesh.renderOrder = 23;
        return mesh;
      };
      this.markers.mirrorX = mk(0xe0604a);
      this.markers.mirrorZ = mk(0x4fa3c7);
      this.scene.add(this.markers.mirrorX);
      this.scene.add(this.markers.mirrorZ);
    },

    setMirror: function (onX, onZ, ax, az) {
      var m = this.mirror;
      m.x = !!onX; m.z = !!onZ;
      if (Number.isInteger(ax)) m.ax = ax;
      if (Number.isInteger(az)) m.az = az;
      this.markers.mirrorX.visible = m.x;
      this.markers.mirrorZ.visible = m.z;
    },

    _syncMirror: function () {
      var m = this.mirror, f = this.focus;
      if (m.x) {
        var p = this.markers.mirrorX;
        p.rotation.set(0, Math.PI / 2, 0);
        p.scale.set(96, 64, 1);
        p.position.set(m.ax, Math.max(f.y, W.ORIGIN.y), f.z);
      }
      if (m.z) {
        var q = this.markers.mirrorZ;
        q.rotation.set(0, 0, 0);
        q.scale.set(96, 64, 1);
        q.position.set(f.x, Math.max(f.y, W.ORIGIN.y), m.az);
      }
    },

    /* 四视图时每个视口左上角的标题 */
    _initViewTitles: function () {
      if (!this._labelRoot) return;
      var ids = [['top', '顶视'], ['front', '前视'], ['side', '侧视'], ['persp', '透视']];
      for (var i = 0; i < ids.length; i++) {
        var el = document.createElement('div');
        el.className = 'vt';
        el.textContent = ids[i][1];
        el.style.display = 'none';
        this._labelRoot.appendChild(el);
        this._vtitle.push({ id: ids[i][0], el: el });
      }
    },

    /* ------------------------------ 视口布局 ------------------------------ */

    setLayout: function (mode) {
      this.layout = mode === 'quad' ? 'quad' : 'single';
      var w = this._w || this.canvas.clientWidth || 1, h = this._h || this.canvas.clientHeight || 1;
      if (this.layout === 'quad') {
        var hw = Math.floor(w / 2), hh = Math.floor(h / 2);
        this.views = [
          { id: 'top', name: '顶视', cam: this.auxCams.top, x: 0, y: 0, w: hw, h: hh },
          { id: 'front', name: '前视', cam: this.auxCams.front, x: hw, y: 0, w: w - hw, h: hh },
          { id: 'side', name: '侧视', cam: this.auxCams.side, x: 0, y: hh, w: hw, h: h - hh },
          { id: 'persp', name: '透视', cam: this.camera, x: hw, y: hh, w: w - hw, h: h - hh }
        ];
      } else {
        this.views = [{ id: 'persp', name: '透视', cam: this.camera, x: 0, y: 0, w: w, h: h }];
      }
      this.activeView = this.views[this.views.length - 1];
      this._applyViewAspect();
      this._syncViewTitles();
      return this.layout;
    },

    _applyViewAspect: function () {
      for (var i = 0; i < this.views.length; i++) {
        var v = this.views[i];
        v.cam.aspect = v.w / Math.max(1, v.h);
        v.cam.updateProjectionMatrix();
      }
    },

    _syncViewTitles: function () {
      var quad = this.layout === 'quad';
      for (var i = 0; i < this._vtitle.length; i++) {
        var t = this._vtitle[i];
        var v = null;
        for (var j = 0; j < this.views.length; j++) if (this.views[j].id === t.id) v = this.views[j];
        if (!quad || !v) { t.el.style.display = 'none'; continue; }
        t.el.style.display = 'block';
        t.el.style.transform = 'translate(' + (v.x + 8) + 'px,' + (v.y + 6) + 'px)';
      }
    },

    /* 画布内坐标 → 所在视口 */
    viewAt: function (lx, ly) {
      for (var i = 0; i < this.views.length; i++) {
        var v = this.views[i];
        if (lx >= v.x && lx < v.x + v.w && ly >= v.y && ly < v.y + v.h) return v;
      }
      return this.views[this.views.length - 1];
    },

    /* 辅助相机跟着主相机的关注点与距离走 */
    _syncAux: function () {
      if (this.layout !== 'quad') return;
      var C = SBW.Camera;
      if (!C) return;
      var t = C.mode === 'orbit' ? C.target : C.pos;
      var d = (C.mode === 'orbit' ? C.dist : 24) * 2.0;   // 视场角 26° ≈ 主相机 50° 的取景范围
      var a = this.auxCams;
      a.top.up.set(0, 0, -1);
      a.top.position.set(t.x, t.y + d, t.z);
      a.top.lookAt(t.x, t.y, t.z);
      a.front.up.set(0, 1, 0);
      a.front.position.set(t.x, t.y, t.z + d);
      a.front.lookAt(t.x, t.y, t.z);
      a.side.up.set(0, 1, 0);
      a.side.position.set(t.x + d, t.y, t.z);
      a.side.lookAt(t.x, t.y, t.z);
    },

    /* 某个视口里的一条世界射线 */
    ray: function (view, lx, ly) {
      var v = view || this.activeView || this.views[0];
      var nx = ((lx - v.x) / Math.max(1, v.w)) * 2 - 1;
      var ny = -((ly - v.y) / Math.max(1, v.h)) * 2 + 1;
      var p = this._v.set(nx, ny, 0.5).unproject(v.cam);
      var o = v.cam.position;
      var dx = p.x - o.x, dy = p.y - o.y, dz = p.z - o.z;
      var len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      return { ox: o.x, oy: o.y, oz: o.z, dx: dx / len, dy: dy / len, dz: dz / len };
    },

    /* ------------------------------ 尺寸 / 参数 ------------------------------ */

    resize: function () {
      var w = this.canvas.clientWidth, h = this.canvas.clientHeight;
      if (!w || !h) return;
      var changed = (w !== this._w || h !== this._h);
      if (!changed) return;
      this._w = w; this._h = h;
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(w, h, false);
      this.setLayout(this.layout);
    },

    setRadius: function (n) {
      n = Math.max(R.VIEW_RADIUS_MIN, Math.min(R.VIEW_RADIUS_MAX, Math.round(n)));
      this.radius = n;
      var far = n * CS;
      this.uniforms.uFogNear.value = far * 0.62;
      this.uniforms.uFogFar.value = far * 0.97;
      this._scanKey = null;
      return n;
    },

    setUniform: function (name, value) {
      if (this.uniforms[name]) this.uniforms[name].value = value;
    },

    /* ------------------------------ 区块网格 ------------------------------ */

    markDirty: function (set) {
      var self = this;
      set.forEach(function (key) {
        if (self.meshes.has(key)) self.dirty.add(key);
      });
    },

    markAllDirty: function () {
      var self = this;
      this.meshes.forEach(function (rec, key) { self.bulk.add(key); });
    },

    resetAll: function () {
      var self = this;
      this.meshes.forEach(function (rec) { self._disposeRec(rec); });
      this.meshes.clear();
      this.dirty.clear();
      this.bulk.clear();
      this.pending.length = 0;
      this.pendingSet.clear();
      this._scanKey = null;
    },

    _disposeRec: function (rec) {
      if (rec.opaque) { this.scene.remove(rec.opaque); rec.opaque.geometry.dispose(); rec.opaque = null; }
      if (rec.trans) { this.scene.remove(rec.trans); rec.trans.geometry.dispose(); rec.trans = null; }
    },

    _applyMesh: function (rec, slot, data, material) {
      var old = rec[slot];
      if (old) {
        this.scene.remove(old);
        old.geometry.dispose();
        rec[slot] = null;
      }
      if (!data) return;
      var geo = new THREE_.BufferGeometry();
      geo.setAttribute('position', new THREE_.BufferAttribute(data.pos, 3));
      geo.setAttribute('normal', new THREE_.BufferAttribute(data.nor, 3));
      geo.setAttribute('aColor', new THREE_.BufferAttribute(data.col, 4));
      geo.setAttribute('aAo', new THREE_.BufferAttribute(data.ao, 1));
      geo.setIndex(new THREE_.BufferAttribute(data.idx, 1));
      var h = (data.maxY - data.minY) / 2;
      geo.boundingSphere = new THREE_.Sphere(
        new THREE_.Vector3(CS / 2, data.minY + h, CS / 2),
        Math.sqrt(CS * CS / 2 + h * h) + 0.05
      );
      var mesh = new THREE_.Mesh(geo, material);
      mesh.position.set(rec.cx * CS, 0, rec.cz * CS);
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      if (slot === 'trans') mesh.renderOrder = 2;
      this.scene.add(mesh);
      rec[slot] = mesh;
    },

    _build: function (key, cx, cz) {
      var g = SBW.Mesher.build(cx, cz);
      var rec = this.meshes.get(key);
      if (!rec) {
        rec = { cx: cx, cz: cz, opaque: null, trans: null };
        this.meshes.set(key, rec);
      }
      this._applyMesh(rec, 'opaque', g.opaque, this.matOpaque);
      this._applyMesh(rec, 'trans', g.trans, this.matTrans);
      this.stats.builds++;
      this.stats.quads = SBW.Mesher.lastQuads;
    },

    _rescan: function (ccx, ccz, r) {
      var self = this;
      var lim = r + R.UNLOAD_MARGIN;
      var rr = (r + 0.5) * (r + 0.5);

      // 丢弃已出界的待建项
      this.pending = this.pending.filter(function (p) {
        var out = Math.abs(p.cx - ccx) > lim || Math.abs(p.cz - ccz) > lim;
        if (out) self.pendingSet.delete(p.key);
        return !out;
      });

      // 补进缺失的区块
      var fresh = [];
      for (var dz = -r; dz <= r; dz++) {
        for (var dx = -r; dx <= r; dx++) {
          if (dx * dx + dz * dz > rr) continue;
          var cx = ccx + dx, cz = ccz + dz;
          var key = cx + ',' + cz;
          if (this.meshes.has(key) || this.pendingSet.has(key)) continue;
          this.pendingSet.add(key);
          fresh.push({ cx: cx, cz: cz, key: key, d2: dx * dx + dz * dz });
        }
      }
      for (var i = 0; i < this.pending.length; i++) {
        var p = this.pending[i];
        var ddx = p.cx - ccx, ddz = p.cz - ccz;
        p.d2 = ddx * ddx + ddz * ddz;
      }
      this.pending = this.pending.concat(fresh);
      this.pending.sort(function (a, b) { return b.d2 - a.d2; });   // 近的放末尾，pop 取最近

      // 卸载远处的网格（数据保留在世界里）
      var gone = [];
      this.meshes.forEach(function (rec, key) {
        if (Math.abs(rec.cx - ccx) > lim || Math.abs(rec.cz - ccz) > lim) gone.push(key);
      });
      for (var g = 0; g < gone.length; g++) {
        var rec = this.meshes.get(gone[g]);
        this._disposeRec(rec);
        this.meshes.delete(gone[g]);
      }
    },

    /* 每帧调用：加载中心 = 相机关注点（轨道目标 / 飞行位置） */
    update: function () {
      var ccx = Math.floor(this.focus.x / CS), ccz = Math.floor(this.focus.z / CS);
      var r = this.radius;
      var scanKey = ccx + ',' + ccz + ',' + r;
      if (scanKey !== this._scanKey) {
        this._scanKey = scanKey;
        this._rescan(ccx, ccz, r);
      }

      // 编辑造成的脏区块：立即重建，保证所见即所得
      if (this.dirty.size) {
        var self = this;
        this.dirty.forEach(function (key) {
          var rec = self.meshes.get(key);
          if (rec) self._build(key, rec.cx, rec.cz);
        });
        this.dirty.clear();
      }

      // 其余按时间预算分批生成
      var t0 = performance.now(), n = 0;
      if (this.bulk.size) {
        var self2 = this, stopBulk = false;
        this.bulk.forEach(function (key) {
          if (stopBulk) return;
          var rec = self2.meshes.get(key);
          self2.bulk.delete(key);
          if (rec) { self2._build(key, rec.cx, rec.cz); n++; }
          if (performance.now() - t0 > R.BUILD_BUDGET_MS * 1.5) stopBulk = true;
        });
      }
      while (this.pending.length && n < R.MAX_BUILD_PER_FRAME) {
        var p = this.pending.pop();
        this.pendingSet.delete(p.key);
        this._build(p.key, p.cx, p.cz);
        n++;
        if (performance.now() - t0 > R.BUILD_BUDGET_MS) break;
      }

      this.stats.chunks = this.meshes.size;
      this.stats.pending = this.pending.length;
    },

    render: function () {
      var r = this.renderer;
      this._syncAux();
      this._syncMirror();
      r.info.reset();
      var vs = this.views;
      if (vs.length === 1) {
        var cam = vs[0].cam;
        r.setScissorTest(false);
        r.setViewport(0, 0, this._w, this._h);
        cam.updateMatrixWorld();
        this.uniforms.uFocusView.value.copy(this.focus).applyMatrix4(cam.matrixWorldInverse);
        r.render(this.scene, cam);
      } else {
        r.setScissorTest(true);
        for (var i = 0; i < vs.length; i++) {
          var v = vs[i];
          /* WebGL 的视口原点在左下角 */
          var gy = this._h - v.y - v.h;
          r.setViewport(v.x, gy, v.w, v.h);
          r.setScissor(v.x, gy, v.w, v.h);
          v.cam.updateMatrixWorld();
          this.uniforms.uFocusView.value.copy(this.focus).applyMatrix4(v.cam.matrixWorldInverse);
          r.render(this.scene, v.cam);
        }
        r.setScissorTest(false);
        r.setViewport(0, 0, this._w, this._h);
      }
      this.stats.triangles = r.info.render.triangles;
      this._updateLabels();
    },

    /* 世界坐标 → 画布内像素（默认用鼠标所在视口）；behind 表示在相机背后 */
    project: function (x, y, z, view) {
      var v = view || this.activeView || this.views[0];
      var p = this._v.set(x, y, z);
      p.applyMatrix4(v.cam.matrixWorldInverse);
      var behind = p.z > -v.cam.near;
      p.applyMatrix4(v.cam.projectionMatrix);
      return {
        x: v.x + (p.x * 0.5 + 0.5) * v.w,
        y: v.y + (-p.y * 0.5 + 0.5) * v.h,
        behind: behind
      };
    },

    /* 同 project()，但返回浏览器窗口坐标（画布不在窗口原点时用） */
    projectClient: function (x, y, z, view) {
      var p = this.project(x, y, z, view);
      var r = this.canvas.getBoundingClientRect();
      p.x += r.left;
      p.y += r.top;
      return p;
    },

    _updateLabels: function () {
      var v = null;
      for (var i = 0; i < this.views.length; i++) if (this.views[i].id === 'persp') v = this.views[i];
      if (!v) v = this.views[0];
      for (var j = 0; j < this.labels.length; j++) {
        var L = this.labels[j];
        var p = this.project(L.x, L.y, L.z, v);
        var on = this.markersOn !== false && !p.behind &&
          p.x > v.x - 80 && p.x < v.x + v.w + 80 && p.y > v.y - 40 && p.y < v.y + v.h + 40;
        if (on && L.maxDist) {
          var dx = L.x - v.cam.position.x, dy = L.y - v.cam.position.y, dz = L.z - v.cam.position.z;
          if (dx * dx + dy * dy + dz * dz > L.maxDist * L.maxDist) on = false;
        }
        if (on !== L.on) { L.on = on; L.el.style.display = on ? 'block' : 'none'; }
        if (on) L.el.style.transform = 'translate(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px) translate(-50%,-135%)';
      }
    },

    /* ------------------------------ 光标 / 预览 ------------------------------ */

    setHover: function (hit, place) {
      var m = this.markers;
      if (hit) {
        m.hover.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
        m.hover.visible = true;
      } else {
        m.hover.visible = false;
      }
      if (place) {
        m.ghost.position.set(place.x + 0.5, place.y + 0.5, place.z + 0.5);
        m.ghost.visible = true;
      } else {
        m.ghost.visible = false;
      }
    },

    setGhostColor: function (hex) {
      this.markers.ghost.material.color.set(hex);
    },

    setBox: function (min, max, hex, erase) {
      var b = this.markers.box;
      if (!min || !max) { b.visible = false; return; }
      var sx = max.x - min.x + 1, sy = max.y - min.y + 1, sz = max.z - min.z + 1;
      b.scale.set(sx, sy, sz);
      b.position.set(min.x + sx / 2, min.y + sy / 2, min.z + sz / 2);
      b.material.color.set(erase ? 0xe0604a : hex);
      b.visible = true;
    },

    /* 选区框（min/max 含端点；传 null 隐藏） */
    setSel: function (min, max) {
      var s = this.markers.sel;
      if (!min || !max) { s.visible = false; return; }
      var sx = max.x - min.x + 1, sy = max.y - min.y + 1, sz = max.z - min.z + 1;
      s.scale.set(sx + 0.02, sy + 0.02, sz + 0.02);
      s.position.set(min.x + sx / 2, min.y + sy / 2, min.z + sz / 2);
      s.visible = true;
    },

    /* 测量线：a / b 为方块格坐标（取格中心）；传 null 隐藏 */
    setMeasure: function (a, b) {
      var m = this.markers.measure;
      if (!a || !b) { m.visible = false; return; }
      var p = m.geometry.attributes.position;
      p.setXYZ(0, a.x + 0.5, a.y + 0.5, a.z + 0.5);
      p.setXYZ(1, b.x + 0.5, b.y + 0.5, b.z + 0.5);
      p.needsUpdate = true;
      m.visible = true;
    },

    /* 根据当前 SBW.World.origin 动态更新基准点标记、基准平面与坐标标签 */
    updateOriginMarkers: function () {
      if (!this.markers || !this.markers.originCell) return;
      var O = (SBW.World && SBW.World.origin) ? SBW.World.origin : W.ORIGIN;
      var ox = O.x, oy = O.y, oz = O.z;
      var m = this.markers;
      m.originCell.position.set(ox + 0.5, oy + 0.5, oz + 0.5);
      m.diamond.position.set(ox, oy, oz);
      m.axisX.position.y = oy + 0.03;
      m.axisZ.position.y = oy + 0.03;
      if (m.anchorPlane) {
        m.anchorPlane.position.set(ox, oy + 0.02, oz);
        var showPlane = this.markersOn && (oy !== W.ORIGIN.y || (SBW.Tools && SBW.Tools.tool === 'anchor'));
        m.anchorPlane.visible = showPlane;
      }
      if (this.labels && this.labels.length >= 4) {
        this.labels[0].el.textContent = '基准点 (' + ox + ', ' + oy + ', ' + oz + ')';
        this.labels[0].x = ox + 0.5; this.labels[0].y = oy + 0.5; this.labels[0].z = oz + 0.5;
        this.labels[2].x = ox + R.AXIS_LENGTH + 1.5; this.labels[2].y = oy; this.labels[2].z = oz;
        this.labels[3].x = ox; this.labels[3].y = oy; this.labels[3].z = oz + R.AXIS_LENGTH + 1.5;
      }
    },

    setMarkersVisible: function (on) {
      var m = this.markers;
      this.markersOn = !!on;
      m.anchor.visible = m.originCell.visible = m.diamond.visible = on;
      m.axisX.visible = m.axisZ.visible = m.axisY.visible = on;
      if (m.anchorPlane) {
        var oy = (SBW.World && SBW.World.origin) ? SBW.World.origin.y : W.ORIGIN.y;
        m.anchorPlane.visible = on && (oy !== W.ORIGIN.y || (SBW.Tools && SBW.Tools.tool === 'anchor'));
      }
      if (!on) {
        for (var i = 0; i < this.labels.length; i++) {
          this.labels[i].el.style.display = 'none';
          this.labels[i].on = false;
        }
      }
    }
  };

  SBW.Renderer = Renderer;
})(window.SBW = window.SBW || {});
