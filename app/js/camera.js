/* ============================================================================
 * 沙盒地形工作台 · 相机与输入
 *
 * 轨道模式：左键拖动旋转、右键 / 中键 / Shift+拖动平移、滚轮缩放、WASD 平移、Q/E 升降。
 * 飞行模式：指针锁定，鼠标转视角，WASD 移动，Q/E 或 空格/Shift 升降，Alt 加速。
 * "单击"与"拖动"按移动像素数区分：单击交给工具，拖动交给相机。
 * ========================================================================== */
(function (SBW) {
  'use strict';

  var R = SBW.CONFIG.RENDER, W = SBW.CONFIG.WORLD, E = SBW.CONFIG.EDIT;
  var THREE_ = window.THREE;
  var CS = W.CHUNK;
  var D2R = Math.PI / 180;
  var MAX_PHI = 89 * D2R;
  var MIN_DIST = 1.5;

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  var Camera = {
    mode: 'orbit',
    // 轨道：当前值与目标值（带平滑）
    target: null, theta: 0.78, phi: 1.02, dist: 34,
    gTarget: null, gTheta: 0.78, gPhi: 1.02, gDist: 34,
    // 飞行
    pos: null, yaw: 0, pitch: 0,
    // 输入
    keys: Object.create(null),
    drag: null,
    paint: null,          // 连铺进行中
    mouse: { x: 0, y: 0, inside: false },
    canvas: null, cam: null,
    onClick: null,          // function (button, event)
    onDoubleClick: null,    // function (event)
    onWheel: null,          // function (dir, event)
    onModeChange: null,     // function (mode)
    onPointerLockFail: null,
    _dir: null, _v: null,

    init: function (canvas, cam) {
      this.canvas = canvas;
      this.cam = cam;
      var O = W.ORIGIN;
      this.target = new THREE_.Vector3(O.x + 0.5, O.y + 0.5, O.z + 0.5);
      this.gTarget = this.target.clone();
      this.pos = new THREE_.Vector3();
      this._dir = new THREE_.Vector3();
      this._v = new THREE_.Vector3();
      this._bind();
      this.update(0);
      this.apply();
      return this;
    },

    maxDist: function () {
      return Math.max(24, SBW.Renderer.radius * CS * 0.85);
    },

    /* ------------------------------ 每帧更新 ------------------------------ */

    update: function (dt) {
      var k = this.keys;
      var fast = k.ShiftLeft || k.ShiftRight;

      if (this.mode === 'orbit') {
        var sp = Math.max(6, this.dist * 0.9) * (fast ? 2.6 : 1) * dt;
        var rx = Math.cos(this.theta), rz = -Math.sin(this.theta);
        var fx = -Math.sin(this.theta), fz = -Math.cos(this.theta);
        var mx = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0);
        var mz = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0);
        var my = (k.KeyE || k.Space ? 1 : 0) - (k.KeyQ ? 1 : 0);
        if (mx || mz || my) {
          this.gTarget.x += (rx * mx + fx * mz) * sp;
          this.gTarget.z += (rz * mx + fz * mz) * sp;
          this.gTarget.y = clamp(this.gTarget.y + my * sp, W.Y_MIN, W.Y_MAX + 1);
        }
        this.gDist = clamp(this.gDist, MIN_DIST, this.maxDist());

        var a = dt > 0 ? 1 - Math.exp(-dt * 16) : 1;
        this.target.lerp(this.gTarget, a);
        this.theta += (this.gTheta - this.theta) * a;
        this.phi += (this.gPhi - this.phi) * a;
        this.dist += (this.gDist - this.dist) * a;
      } else {
        var d = this._dir.set(
          -Math.sin(this.yaw) * Math.cos(this.pitch),
          Math.sin(this.pitch),
          -Math.cos(this.yaw) * Math.cos(this.pitch)
        );
        var fs = (k.AltLeft || k.AltRight ? 38 : 14) * dt;
        var frx = Math.cos(this.yaw), frz = -Math.sin(this.yaw);
        var fmx = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0);
        var fmz = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0);
        var fmy = (k.KeyE || k.Space ? 1 : 0) - (k.KeyQ || k.ShiftLeft || k.ShiftRight ? 1 : 0);
        if (fmx || fmz || fmy) {
          this.pos.x += (frx * fmx + d.x * fmz) * fs;
          this.pos.z += (frz * fmx + d.z * fmz) * fs;
          this.pos.y = clamp(this.pos.y + fmy * fs, W.Y_MIN - 2, W.Y_MAX + 64);
        }
      }
    },

    /* 把状态写进 three.js 相机 */
    apply: function () {
      var cam = this.cam;
      if (this.mode === 'orbit') {
        var cp = Math.cos(this.phi);
        cam.position.set(
          this.target.x + Math.sin(this.theta) * cp * this.dist,
          this.target.y + Math.sin(this.phi) * this.dist,
          this.target.z + Math.cos(this.theta) * cp * this.dist
        );
        cam.lookAt(this.target);
      } else {
        cam.position.copy(this.pos);
        var d = this._dir.set(
          -Math.sin(this.yaw) * Math.cos(this.pitch),
          Math.sin(this.pitch),
          -Math.cos(this.yaw) * Math.cos(this.pitch)
        );
        cam.lookAt(this.pos.x + d.x, this.pos.y + d.y, this.pos.z + d.z);
      }
      cam.updateMatrixWorld();
      /* 四视图：辅助相机跟着主相机走，保证拾取与投影用的是当帧矩阵 */
      var R = SBW.Renderer;
      if (R && R.layout === 'quad') {
        R._syncAux();
        R.auxCams.top.updateMatrixWorld();
        R.auxCams.front.updateMatrixWorld();
        R.auxCams.side.updateMatrixWorld();
      }
    },

    /* 视线方向（单位向量） */
    lookDir: function () {
      return this._dir.set(
        -Math.sin(this.yaw) * Math.cos(this.pitch),
        Math.sin(this.pitch),
        -Math.cos(this.yaw) * Math.cos(this.pitch)
      );
    },

    /* 鼠标位置 → 世界射线（四视图时按鼠标所在视口取） */
    rayFromMouse: function () {
      var R = SBW.Renderer;
      var view = R.activeView || R.views[R.views.length - 1];
      var mx, my;
      if (this.mode === 'fly') {
        mx = view.x + view.w / 2;
        my = view.y + view.h / 2;
      } else {
        mx = this.mouse.x;
        my = this.mouse.y;
      }
      return R.ray(view, mx, my);
    },

    /* ------------------------------ 模式切换 ------------------------------ */

    enterFly: function () {
      if (this.mode === 'fly') return;
      var cam = this.cam;
      cam.updateMatrixWorld();
      var e = cam.matrixWorld.elements;
      // 相机 -Z 轴即视线方向
      var dx = -e[8], dy = -e[9], dz = -e[10];
      var len = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      dx /= len; dy /= len; dz /= len;
      this.pos.copy(cam.position);
      this.yaw = Math.atan2(-dx, -dz);
      this.pitch = Math.asin(clamp(dy, -1, 1));

      var self = this;
      var done = function (ok) {
        if (ok) {
          self.mode = 'fly';
          if (self.onModeChange) self.onModeChange('fly');
        } else if (self.onPointerLockFail) {
          self.onPointerLockFail();
        }
      };
      try {
        var pr = this.canvas.requestPointerLock();
        if (pr && typeof pr.then === 'function') pr.then(function () { done(true); }, function () { done(false); });
        // 老接口没有返回值：靠 pointerlockchange / pointerlockerror 事件
      } catch (err) {
        done(false);
      }
    },

    exitFly: function () {
      if (this.mode !== 'fly') return;
      var d = this.lookDir();
      var dist = clamp(this.pos.distanceTo(this.target), 12, 60);
      this.target.set(this.pos.x + d.x * dist, this.pos.y + d.y * dist, this.pos.z + d.z * dist);
      this.gTarget.copy(this.target);
      this.theta = this.gTheta = Math.atan2(-d.x, -d.z);
      this.phi = this.gPhi = clamp(-Math.asin(clamp(d.y, -1, 1)), -MAX_PHI, MAX_PHI);
      this.dist = this.gDist = dist;
      this.mode = 'orbit';
      if (document.pointerLockElement === this.canvas && document.exitPointerLock) document.exitPointerLock();
      if (this.onModeChange) this.onModeChange('orbit');
    },

    toggleFly: function () {
      if (this.mode === 'fly') this.exitFly(); else this.enterFly();
    },

    /* ------------------------------ 导航 ------------------------------ */

    /* 跳到某个方块格（轨道目标 / 飞行位置都落在该格中心） */
    goTo: function (x, y, z) {
      var cx = x + 0.5, cy = y + 0.5, cz = z + 0.5;
      if (this.mode === 'fly') {
        this.pos.set(cx, cy, cz);
      } else {
        this.gTarget.set(cx, cy, cz);
      }
    },

    /* 立即到位（不带平滑），用于载入工程视图 */
    snapTo: function (x, y, z) {
      this.goTo(x, y, z);
      this.target.copy(this.gTarget);
    },

    focusCell: function (x, y, z) {
      if (this.mode === 'fly') return;
      this.gTarget.set(x + 0.5, y + 0.5, z + 0.5);
      this.gDist = clamp(this.gDist, 10, 60);
    },

    getView: function () {
      return {
        mode: this.mode,
        target: [this.gTarget.x, this.gTarget.y, this.gTarget.z],
        theta: this.gTheta, phi: this.gPhi, dist: this.gDist,
        pos: [this.pos.x, this.pos.y, this.pos.z],
        yaw: this.yaw, pitch: this.pitch
      };
    },

    setView: function (v) {
      if (!v || typeof v !== 'object') return;
      var n = function (a, d) { a = Number(a); return isFinite(a) ? a : d; };
      var t = v.target;
      if (Array.isArray(t) && t.length === 3) {
        this.gTarget.set(n(t[0], 0.5), clamp(n(t[1], 7.5), W.Y_MIN, W.Y_MAX + 1), n(t[2], 0.5));
        this.target.copy(this.gTarget);
      }
      this.gTheta = this.theta = n(v.theta, 0.78);
      this.gPhi = this.phi = clamp(n(v.phi, 1.02), -MAX_PHI, MAX_PHI);
      this.gDist = this.dist = clamp(n(v.dist, 34), MIN_DIST, this.maxDist());
      var p = v.pos;
      if (Array.isArray(p) && p.length === 3) this.pos.set(n(p[0], 0), n(p[1], 10), n(p[2], 0));
      this.yaw = n(v.yaw, 0);
      this.pitch = clamp(n(v.pitch, 0), -MAX_PHI, MAX_PHI);
    },

    /* ------------------------------ 视图预设 ------------------------------ */

    /*
     * 切到某个标准视角：
     *   persp 透视 · top 顶视 · bottom 底视 · front 前视（从 +Z 看）· back 后视
     *   side 侧视（从 +X 看）· iso 等轴测
     * 只改角度，不改目标点与距离。
     */
    setPreset: function (name) {
      if (this.mode === 'fly') this.exitFly();
      var D90 = Math.PI / 2;
      switch (name) {
        case 'top':    this.gTheta = 0;   this.gPhi = MAX_PHI - 0.002; break;
        case 'bottom': this.gTheta = 0;   this.gPhi = -(MAX_PHI - 0.002); break;
        case 'front':  this.gTheta = 0;   this.gPhi = 0; break;
        case 'back':   this.gTheta = Math.PI; this.gPhi = 0; break;
        case 'side':   this.gTheta = D90; this.gPhi = 0; break;
        case 'iso':    this.gTheta = Math.PI / 4; this.gPhi = 0.9553; break;
        case 'persp':
        default:       this.gTheta = 0.78; this.gPhi = 1.02; break;
      }
    },

    /* 绕竖轴转一个角度（弧度） */
    orbit: function (dTheta, dPhi) {
      if (this.mode === 'fly') return;
      this.gTheta += dTheta || 0;
      this.gPhi = clamp(this.gPhi + (dPhi || 0), -MAX_PHI, MAX_PHI);
    },

    /* 缩放：factor > 1 拉远，< 1 推近 */
    zoom: function (factor) {
      if (this.mode === 'fly') return;
      this.gDist = clamp(this.gDist * factor, MIN_DIST, this.maxDist());
    },

    /* 沿屏幕方向平移（单位：世界格） */
    nudge: function (right, up, fwd) {
      var rx = Math.cos(this.theta), rz = -Math.sin(this.theta);
      var fx = -Math.sin(this.theta), fz = -Math.cos(this.theta);
      this.gTarget.x += rx * (right || 0) + fx * (fwd || 0);
      this.gTarget.z += rz * (right || 0) + fz * (fwd || 0);
      this.gTarget.y = clamp(this.gTarget.y + (up || 0), W.Y_MIN, W.Y_MAX + 1);
    },

    /* ------------------------------ 事件绑定 ------------------------------ */

    _isTyping: function (e) {
      var t = e.target;
      if (!t || !t.tagName) return false;
      var tag = t.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t.isContentEditable;
    },

    _setMouse: function (e) {
      var r = this.canvas.getBoundingClientRect();
      this.mouse.x = e.clientX - r.left;
      this.mouse.y = e.clientY - r.top;
      this.mouse.inside = this.mouse.x >= 0 && this.mouse.y >= 0 &&
        this.mouse.x <= r.width && this.mouse.y <= r.height;
      var R = SBW.Renderer;
      if (R && R.views && R.views.length) R.activeView = R.viewAt(this.mouse.x, this.mouse.y);
    },

    /* 当前鼠标是否在辅助视口（顶 / 前 / 侧）里：那里的左键拖动是平移，不是旋转 */
    _inAuxView: function () {
      var R = SBW.Renderer;
      if (!R || !R.activeView) return false;
      return R.activeView.id !== 'persp';
    },

    /* 这次按下是否进入「连铺」：工具可连铺，且开了开关或按着 Alt */
    _wantPaint: function (e) {
      var T = SBW.Tools;
      if (!T || e.button !== 0 || this.mode === 'fly') return false;
      if (!T.paintable()) return false;
      if (this._inAuxView()) return false;
      return !!T.paintMode || e.altKey;
    },

    _bind: function () {
      var self = this, cv = this.canvas;

      cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });

      cv.addEventListener('mousedown', function (e) {
        if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
        e.preventDefault();
        self._setMouse(e);
        if (self.mode === 'fly') {
          if (self.onClick) self.onClick(e.button, e);
          return;
        }
        if (self._wantPaint(e)) {
          self.paint = { alt: e.altKey };
          if (self.onPaintStart) self.onPaintStart(e);
          return;
        }
        self.drag = { button: e.button, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, shift: e.shiftKey };
      });

      window.addEventListener('mousemove', function (e) {
        self._setMouse(e);
        if (self.mode === 'fly') {
          if (document.pointerLockElement === cv) {
            self.yaw -= (e.movementX || 0) * 0.0023;
            self.pitch = clamp(self.pitch - (e.movementY || 0) * 0.0023, -MAX_PHI, MAX_PHI);
          }
          return;
        }
        if (self.paint) {
          if (self.onPaint) self.onPaint(e);
          return;
        }
        var d = self.drag;
        if (!d) return;
        var dx = e.clientX - d.x, dy = e.clientY - d.y;
        d.x = e.clientX; d.y = e.clientY;
        if (!d.moved) {
          var tdx = e.clientX - d.x0, tdy = e.clientY - d.y0;
          if (Math.abs(tdx) + Math.abs(tdy) < E.CLICK_SLOP) return;
          d.moved = true;
          cv.classList.add('drag');
        }
        var pan = d.button === 2 || d.shift || self._inAuxView();
        /* 连铺开着时左键被占用，中键拖动改成旋转 */
        if (d.button === 1 && SBW.Tools && SBW.Tools.paintMode) pan = false;
        if (pan) self._pan(dx, dy); else self._rotate(dx, dy);
      });

      window.addEventListener('mouseup', function (e) {
        if (self.paint) {
          self.paint = null;
          if (self.onPaintEnd) self.onPaintEnd(e);
          return;
        }
        var d = self.drag;
        if (!d) return;
        self.drag = null;
        cv.classList.remove('drag');
        if (!d.moved && e.target === cv && self.onClick) self.onClick(d.button, e);
      });

      cv.addEventListener('dblclick', function (e) {
        if (self.mode === 'fly') return;
        if (self.onDoubleClick) self.onDoubleClick(e);
      });

      cv.addEventListener('wheel', function (e) {
        e.preventDefault();
        var dy = e.deltaY;
        if (e.deltaMode === 1) dy *= 33; else if (e.deltaMode === 2) dy *= 400;
        if (self.mode === 'fly') {
          if (self.onWheel) self.onWheel(dy > 0 ? 1 : -1, e);
          return;
        }
        /* 定盒第 3 步：滚轮微调高度，不缩放镜头 */
        var T = SBW.Tools;
        if (T && T.nudgeBoxHeight && T.nudgeBoxHeight(dy < 0 ? 1 : -1)) {
          if (self.onBoxNudge) self.onBoxNudge();
          return;
        }
        self.gDist = clamp(self.gDist * Math.exp(dy * 0.0011), MIN_DIST, self.maxDist());
      }, { passive: false });

      window.addEventListener('keydown', function (e) {
        if (self._isTyping(e)) return;
        self.keys[e.code] = true;
        if (e.code === 'Space' || e.code.indexOf('Arrow') === 0) e.preventDefault();
      });
      window.addEventListener('keyup', function (e) {
        self.keys[e.code] = false;
      });
      window.addEventListener('blur', function () {
        for (var k in self.keys) self.keys[k] = false;
        self.drag = null;
        cv.classList.remove('drag');
      });

      document.addEventListener('pointerlockchange', function () {
        if (document.pointerLockElement !== cv && self.mode === 'fly') self.exitFly();
      });
      document.addEventListener('pointerlockerror', function () {
        if (self.mode !== 'fly' && self.onPointerLockFail) self.onPointerLockFail();
      });
    },

    _rotate: function (dx, dy) {
      this.gTheta -= dx * 0.0062;
      this.gPhi = clamp(this.gPhi + dy * 0.0062, -MAX_PHI, MAX_PHI);
    },

    _pan: function (dx, dy) {
      var h = this.canvas.clientHeight || 1;
      var scale = 2 * this.dist * Math.tan(this.cam.fov * D2R / 2) / h;
      var rx = Math.cos(this.theta), rz = -Math.sin(this.theta);
      var fx = -Math.sin(this.theta), fz = -Math.cos(this.theta);
      this.gTarget.x += (-dx * rx + dy * fx) * scale;
      this.gTarget.z += (-dx * rz + dy * fz) * scale;
    }
  };

  SBW.Camera = Camera;
})(window.SBW = window.SBW || {});
