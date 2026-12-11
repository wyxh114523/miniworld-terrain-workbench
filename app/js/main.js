/* ============================================================================
 * 沙盒地形工作台 · 启动、主循环、自动保存与 AI 外部变更热重载
 * ========================================================================== */
(function (SBW) {
  'use strict';

  var C = SBW.CONFIG, S = C.SAVE;
  var UI = SBW.UI, Storage = SBW.Storage, Project = SBW.Project;

  function fatal(msg) {
    var g = document.getElementById('gate');
    var spin = g.querySelector('.g1');
    if (spin) spin.style.display = 'none';
    document.getElementById('gateMsg').textContent = msg;
  }

  function queryProjectParam() {
    try {
      var u = new URL(window.location.href);
      var p = u.searchParams.get('project');
      return p ? Storage.sanitizeName(p) : null;
    } catch (e) {
      return null;
    }
  }

  var App = {
    ready: false,
    saving: false,
    saveBlocked: false,
    editSeq: 0,
    saveSeq: 0,
    lastEditAt: 0,
    lastSaveAt: 0,
    _last: 0,
    _saveP: null,
    _watching: false,
    _lastExternalWarnAt: 0,

    boot: function () {
      SBW.Blocks.loadDefaults();
      SBW.World.rebuildDefaultLut();

      var canvas = document.getElementById('gl');
      if (!window.THREE) { fatal('未找到 vendor/three.min.js，请确认文件完整'); return; }
      try {
        SBW.Renderer.init(canvas, document.getElementById('labels'));
      } catch (e) {
        fatal('WebGL 初始化失败：' + (e && e.message ? e.message : e));
        return;
      }
      SBW.Camera.init(canvas, SBW.Renderer.camera);
      SBW.World.onDirty = function (set) { SBW.Renderer.markDirty(set); };
      UI.init();
      this._bindLifecycle();

      var self = this;
      var needsInitialSave = false;
      Storage.init().then(function (mode) {
        UI.setStorageMode(mode);
        var name = queryProjectParam() || Storage.getLast() || S.DEFAULT_PROJECT;
        return Storage.load(name).then(function (res) {
          if (res && res.doc) {
            var err = Project.validate(res.doc);
            if (!err) {
              Project.apply(res.doc);
              UI.setSaveState('saved', '已载入 ' + UI.fmtTime(res.doc.savedAt));
              if (res.src === 'emergency') {
                UI.toast('已从关闭前的应急缓存恢复（' + UI.fmtTime(res.doc.savedAt) + '）', 'warn');
                needsInitialSave = true;
              } else if (res.src === 'idb' && Storage.mode === 'server') {
                needsInitialSave = true;
              }
              return;
            }
            Project.reset(name);
            self.saveBlocked = true;
            UI.setSaveState('error', '自动保存已暂停：原工程文件版本或格式不兼容');
            UI.toast('工程文件无法识别（' + err + '）。已载入空白世界，请「另存为」或新建工程。', 'err');
            return;
          }
          Project.reset(name);
          UI.setSaveState('dirty', '新工程，尚未保存');
          self.editSeq++;
          needsInitialSave = true;
        });
      }).catch(function (e) {
        if (window.console) console.error(e);
        Project.reset(S.DEFAULT_PROJECT);
        UI.setSaveState('error', '载入失败：' + (e && e.message ? e.message : e));
        self.editSeq++;
        needsInitialSave = true;
      }).then(function () {
        Storage.setLast(Project.name);
        self.ready = true;
        window.__ready = true;
        UI.onReady();
        self._start();
        if (needsInitialSave) self.saveNow();
        self._startExternalWatch();
      });
    },

    _start: function () {
      var self = this;
      function frame(t) {
        requestAnimationFrame(frame);
        var dt = self._last ? Math.min(0.1, (t - self._last) / 1000) : 0.016;
        self._last = t;
        self.frame(dt);
      }
      requestAnimationFrame(frame);
    },

    frame: function (dt) {
      var R = SBW.Renderer, Cam = SBW.Camera;
      R.resize();
      Cam.update(dt);
      Cam.apply();
      if (Cam.mode === 'orbit') R.focus.copy(Cam.target); else R.focus.copy(Cam.pos);
      R.update();
      SBW.Tools.updateHover();
      R.render();
      UI.frame(dt);

      if (this.editSeq !== this.saveSeq && !this.saving && !this.saveBlocked) {
        var now = performance.now();
        if (now - this.lastEditAt >= S.DEBOUNCE_MS || now - this.lastSaveAt >= S.MAX_DELAY_MS) {
          this.saveNow();
        }
      }
    },

    /* ------------------------------ 外部变更（AI 建模）实时热重载 ------------------------------ */

    _startExternalWatch: function () {
      var self = this;
      if (Storage.mode !== 'server') return;
      window.addEventListener('focus', function () { self.checkExternalUpdate(); });
      setInterval(function () {
        if (document.visibilityState === 'visible') self.checkExternalUpdate();
      }, 3000);
    },

    checkExternalUpdate: function () {
      var self = this;
      if (!this.ready || this.saving || this._watching || Storage.mode !== 'server') return;
      var curName = Project.name;
      var curTs = Date.parse(Project.savedAt || 0) || 0;
      this._watching = true;
      Storage.loadMeta(curName).then(function (meta) {
        self._watching = false;
        if (!meta || !meta.exists || curName !== Project.name) return;
        var srvTs = Date.parse(meta.savedAt || 0) || 0;
        if (srvTs <= curTs + 50) return;
        if (self.editSeq === self.saveSeq && !self.saving) {
          Storage.load(curName).then(function (res) {
            if (!res || !res.doc || curName !== Project.name) return;
            if (Project.validate(res.doc)) return;
            Project.apply(res.doc);
            UI.setSaveState('saved', '已热重载 ' + UI.clock());
            UI.refreshProjectList();
            UI.toast('检测到外部写入（AI 建模 / 磁盘更新），已自动刷新场景', 'ok');
          });
        } else if (Date.now() - self._lastExternalWarnAt > 15000) {
          self._lastExternalWarnAt = Date.now();
          UI.toast('检测到磁盘工程已更新，当前有未保存修改；可在「工程」页手动重载', 'warn');
        }
      }).catch(function () {
        self._watching = false;
      });
    },

    /* ------------------------------ 自动保存 ------------------------------ */

    markDirty: function () {
      this.editSeq++;
      this.lastEditAt = performance.now();
      UI.setSaveState('dirty', '未保存（编辑中）');
    },

    saveNow: function (manual) {
      if (!this.ready) return Promise.resolve(false);
      if (this.saveBlocked) {
        if (manual) UI.toast('自动保存已暂停：请先「另存为」新名称，或删除损坏的工程', 'warn');
        return Promise.resolve(false);
      }
      if (this.saving) return this._saveP;
      if (!manual && this.editSeq === this.saveSeq && Project.savedAt) {
        return Promise.resolve(true);
      }

      var self = this, seq = this.editSeq;
      this.saving = true;
      UI.setSaveState('saving', '保存中…');

      var doc = Project.serialize();
      doc.savedAt = new Date().toISOString();
      Project.savedAt = doc.savedAt;

      this._saveP = Storage.save(doc).then(function (res) {
        self.saving = false;
        self.lastSaveAt = performance.now();
        if (res.idb || res.server) {
          self.saveSeq = seq;
          var where = res.server ? 'saves/' + doc.name + S.FILE_EXT : '浏览器本地库';
          if (self.editSeq === seq) {
            UI.setSaveState('saved', '已保存 ' + UI.clock() + (res.server ? '' : ' · 本地库'));
            if (manual) UI.toast('已保存到 ' + where, 'ok');
          } else {
            UI.setSaveState('dirty', '未保存（编辑中）');
          }
          if (Storage.mode === 'server' && !res.server) {
            UI.toast('服务器写入失败，已保存到本地库：' + (res.error || ''), 'warn');
          }
          return true;
        }
        UI.setSaveState('error', '保存失败：' + (res.error || '未知错误'));
        if (manual) UI.toast('保存失败：' + (res.error || '未知错误'), 'err');
        return false;
      }, function (e) {
        self.saving = false;
        UI.setSaveState('error', '保存失败：' + (e && e.message ? e.message : e));
        return false;
      });
      return this._saveP;
    },

    flush: function () {
      if (!this.ready || this.saveBlocked) return true;
      if (this.editSeq === this.saveSeq) return true;
      var doc = Project.serialize();
      doc.savedAt = new Date().toISOString();
      Project.savedAt = doc.savedAt;
      var ok = Storage.flushSync(doc);
      if (ok) {
        this.saveSeq = this.editSeq;
        UI.setSaveState('saved', '已保存 ' + UI.clock() + '（离开前）');
      }
      return ok;
    },

    _bindLifecycle: function () {
      var self = this;
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') self.flush();
      });
      window.addEventListener('pagehide', function () { self.flush(); });
      window.addEventListener('beforeunload', function (e) {
        if (!self.flush() && self.editSeq !== self.saveSeq) {
          e.preventDefault();
          e.returnValue = '';
        }
      });
    },

    /* ------------------------------ 工程操作 ------------------------------ */

    openProject: function (name) {
      var self = this;
      var saveP = (this.editSeq !== this.saveSeq) ? this.saveNow() : Promise.resolve(true);
      return saveP.then(function () {
        return Storage.load(name);
      }).then(function (res) {
        if (!res || !res.doc) { UI.toast('未找到工程：' + name, 'err'); return; }
        var err = Project.validate(res.doc);
        if (err) { UI.toast('工程文件无法识别：' + err, 'err'); return; }
        Project.apply(res.doc);
        Storage.setLast(Project.name);
        self.saveBlocked = false;
        self.editSeq = self.saveSeq;
        UI.setSaveState('saved', '已载入 ' + UI.fmtTime(res.doc.savedAt));
        UI.refreshProjectList();
        UI.toast('已打开：' + Project.name, 'ok');
      });
    },

    reloadCurrent: function () {
      var self = this;
      var name = Project.name;
      return Storage.load(name).then(function (res) {
        if (!res || !res.doc) { UI.toast('磁盘上找不到该工程', 'warn'); return; }
        var err = Project.validate(res.doc);
        if (err) { UI.toast('工程文件无法识别：' + err, 'err'); return; }
        Project.apply(res.doc);
        self.saveBlocked = false;
        self.editSeq = self.saveSeq;
        UI.setSaveState('saved', '已重载 ' + UI.clock());
        UI.refreshProjectList();
        UI.toast('已从磁盘重新载入：' + Project.name, 'ok');
      });
    },

    newProject: function (name) {
      var self = this;
      var saveP = (this.editSeq !== this.saveSeq) ? this.saveNow() : Promise.resolve(true);
      return saveP.then(function () {
        Project.reset(name);
        Storage.setLast(Project.name);
        self.saveBlocked = false;
        self.markDirty();
        return self.saveNow(true);
      }).then(function () {
        UI.refreshProjectList();
        UI.toast('已新建：' + Project.name, 'ok');
      });
    },

    saveAs: function (name) {
      var n = Storage.sanitizeName(name);
      if (n === Project.name) return this.saveNow(true);
      Project.name = n;
      Storage.setLast(n);
      this.saveBlocked = false;
      UI.setProjectName(n);
      this.markDirty();
      return this.saveNow(true).then(function () { UI.refreshProjectList(); });
    },

    deleteProject: function (name) {
      var self = this;
      return Storage.remove(name).then(function () {
        if (name !== Project.name) return;
        Project.reset(S.DEFAULT_PROJECT);
        Storage.setLast(Project.name);
        self.saveBlocked = false;
        self.markDirty();
        return self.saveNow(true);
      }).then(function () {
        UI.refreshProjectList();
        UI.toast('已删除：' + name, 'ok');
      });
    },

    importFile: function (file) {
      var self = this;
      return Storage.importFile(file).then(function (doc) {
        var saveP = (self.editSeq !== self.saveSeq) ? self.saveNow() : Promise.resolve(true);
        return saveP.then(function () {
          doc.savedAt = new Date().toISOString();
          Project.apply(doc);
          Storage.setLast(Project.name);
          self.saveBlocked = false;
          self.markDirty();
          return self.saveNow(true);
        }).then(function () {
          UI.refreshProjectList();
          UI.toast('已导入并保存为「' + Project.name + '」', 'ok');
        });
      }).catch(function (e) {
        UI.toast('导入失败：' + (e && e.message ? e.message : e), 'err');
      });
    }
  };

  SBW.App = App;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { App.boot(); });
  } else {
    App.boot();
  }
})(window.SBW = window.SBW || {});
