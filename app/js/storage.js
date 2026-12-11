/* ============================================================================
 * 沙盒地形工作台 · v3 工程与存储（纯官方 ID + 667 自定义色块 + 长方体压缩）
 *
 * v3 工程文档：
 *   { format, version: 3, catalog, name, createdAt, savedAt,
 *     meta: { modified, chunkCount, bounds, generator?, description? },
 *     world, palette, blockOverrides, chunks, view }
 *
 * 三层落盘：
 *   ① 服务器文件  saves/<工程名>.sandbox.json（server.js 原子写入 + saves/.backup/）
 *   ② IndexedDB   浏览器本地库（离线兜底）
 *   ③ 应急缓存    localStorage（页面关闭瞬间同步写入）
 * ========================================================================== */
(function (SBW) {
  'use strict';

  var C = SBW.CONFIG, S = C.SAVE, W = C.WORLD;

  var DB_NAME = 'sandbox-workbench-v3';
  var DB_VER = 1;
  var STORE = 'projects';
  var KEY_LAST = 'sbw.last.v3';
  var KEY_EMERGENCY = 'sbw.emergency.v3';

  function nowIso() { return new Date().toISOString(); }

  function sanitizeName(name) {
    var s = String(name == null ? '' : name).trim();
    s = s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').replace(/^\.+|\.+$/g, '');
    if (s.length > 60) s = s.slice(0, 60).trim();
    return s || S.DEFAULT_PROJECT;
  }

  function timeOf(doc) {
    var t = Date.parse(doc && doc.savedAt);
    return isFinite(t) ? t : 0;
  }

  /* ------------------------------ localStorage ------------------------------ */

  function lsGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { window.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { window.localStorage.removeItem(k); } catch (e) { /* 忽略 */ } }

  function readEmergency() {
    var s = lsGet(KEY_EMERGENCY);
    if (!s) return null;
    try {
      var o = JSON.parse(s);
      return o && o.doc ? o : null;
    } catch (e) {
      return null;
    }
  }

  /* -------------------------------- IndexedDB -------------------------------- */

  var dbP = null;

  function db() {
    if (dbP) return dbP;
    dbP = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('当前环境不支持 IndexedDB')); return; }
      var req = window.indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = function () {
        var d = req.result;
        if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'name' });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB 打开失败')); };
      req.onblocked = function () { reject(new Error('IndexedDB 被其他页面占用')); };
    });
    dbP.catch(function () { dbP = null; });
    return dbP;
  }

  function tx(store, mode, fn) {
    return db().then(function (d) {
      return new Promise(function (resolve, reject) {
        var t = d.transaction(store, mode);
        var req = fn(t.objectStore(store));
        t.oncomplete = function () { resolve(req ? req.result : undefined); };
        t.onerror = function () { reject(t.error || new Error('IndexedDB 事务失败')); };
        t.onabort = function () { reject(t.error || new Error('IndexedDB 事务中止')); };
      });
    });
  }

  function idbPut(doc) { return tx(STORE, 'readwrite', function (s) { return s.put(doc); }); }
  function idbGet(name) { return tx(STORE, 'readonly', function (s) { return s.get(name); }); }
  function idbAll() { return tx(STORE, 'readonly', function (s) { return s.getAll(); }); }
  function idbDel(name) { return tx(STORE, 'readwrite', function (s) { return s.delete(name); }); }

  /* --------------------------------- 工程 --------------------------------- */

  var Project = {
    name: S.DEFAULT_PROJECT,
    createdAt: null,
    savedAt: null,
    metaExtra: null,

    validate: function (doc) {
      if (!doc || typeof doc !== 'object') return '文件内容不是有效的工程';
      if (doc.format !== C.FORMAT) return '不是沙盒地形工作台的工程文件';
      if (Number(doc.version) !== C.FORMAT_VERSION) {
        return '工程文件版本不匹配：v' + doc.version + '（当前最新格式为 v' + C.FORMAT_VERSION + '）';
      }
      if (!Array.isArray(doc.palette)) return '工程文件缺少 palette 调色板';
      if (!doc.chunks || typeof doc.chunks !== 'object' || Array.isArray(doc.chunks)) {
        return '工程文件缺少有效区块数据';
      }
      return null;
    },

    serialize: function () {
      var v3 = SBW.World.serializeV3();
      var meta = {
        modified: v3.meta.modified,
        chunkCount: v3.meta.chunkCount,
        bounds: v3.meta.bounds
      };
      if (this.metaExtra) {
        if (this.metaExtra.generator) meta.generator = this.metaExtra.generator;
        if (this.metaExtra.description) meta.description = this.metaExtra.description;
      }
      return {
        format: C.FORMAT,
        version: C.FORMAT_VERSION,
        catalog: 'miniworld-csv',
        name: this.name,
        createdAt: this.createdAt || nowIso(),
        savedAt: this.savedAt || nowIso(),
        meta: meta,
        world: {
          yMin: W.Y_MIN, yMax: W.Y_MAX,
          origin: [SBW.World.origin.x, SBW.World.origin.y, SBW.World.origin.z],
          anchorBlock: [W.ANCHOR_BLOCK.x, W.ANCHOR_BLOCK.y, W.ANCHOR_BLOCK.z]
        },
        palette: v3.palette,
        blockOverrides: SBW.Blocks.serializeOverrides(),
        chunks: v3.chunks,
        view: SBW.UI ? SBW.UI.serializeView() : {}
      };
    },

    apply: function (doc) {
      SBW.Blocks.loadDefaults();
      SBW.Blocks.applyOverrides(doc.blockOverrides);
      SBW.World.rebuildDefaultLut();
      if (doc.world && Array.isArray(doc.world.origin) && doc.world.origin.length >= 2) {
        SBW.World.setOriginY(doc.world.origin[1]);
      } else {
        SBW.World.resetOrigin();
      }
      SBW.World.deserializeV3(doc);
      if (SBW.Renderer && SBW.Renderer.updateOriginMarkers) SBW.Renderer.updateOriginMarkers();
      SBW.Renderer.resetAll();
      SBW.History.clear();
      this.name = sanitizeName(doc.name);
      this.createdAt = doc.createdAt || nowIso();
      this.savedAt = doc.savedAt || null;
      this.metaExtra = (doc.meta && (doc.meta.generator || doc.meta.description))
        ? { generator: doc.meta.generator || '', description: doc.meta.description || '' }
        : null;
      if (SBW.UI) {
        SBW.UI.applyView(doc.view);
        if (SBW.UI.refreshPalette) SBW.UI.refreshPalette();
      }
    },

    reset: function (name) {
      SBW.Blocks.loadDefaults();
      SBW.World.rebuildDefaultLut();
      SBW.World.resetOrigin();
      SBW.World.clear();
      if (SBW.Renderer && SBW.Renderer.updateOriginMarkers) SBW.Renderer.updateOriginMarkers();
      SBW.Renderer.resetAll();
      SBW.History.clear();
      this.name = sanitizeName(name);
      this.createdAt = nowIso();
      this.savedAt = null;
      this.metaExtra = null;
      if (SBW.UI) {
        SBW.UI.applyView(null);
        if (SBW.UI.refreshPalette) SBW.UI.refreshPalette();
      }
    }
  };

  /* --------------------------------- 存储 --------------------------------- */

  var Storage = {
    mode: 'local',
    sanitizeName: sanitizeName,

    init: function () {
      var self = this;
      if (!/^https?:$/.test(window.location.protocol)) {
        this.mode = 'local';
        return Promise.resolve('local');
      }
      var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctl) ctl.abort(); }, S.SERVER_PING_MS);
      return fetch('api/ping', { cache: 'no-store', signal: ctl ? ctl.signal : undefined })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) {
          clearTimeout(timer);
          if (j && j.app === C.FORMAT) self.mode = 'server';
          return self.mode;
        })
        .catch(function () {
          clearTimeout(timer);
          return 'local';
        });
    },

    getLast: function () { return lsGet(KEY_LAST); },
    setLast: function (name) { lsSet(KEY_LAST, name); },

    save: function (doc) {
      var json = JSON.stringify(doc);
      var res = { idb: false, server: false, error: null };
      var jobs = [];

      jobs.push(idbPut(doc).then(function () { res.idb = true; }, function (e) {
        res.error = '本地库：' + (e && e.message ? e.message : e);
      }));

      if (this.mode === 'server') {
        jobs.push(
          fetch('api/projects/' + encodeURIComponent(doc.name), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: json
          }).then(function (r) {
            if (!r.ok) throw new Error('HTTP ' + r.status);
            return r.json();
          }).then(function () { res.server = true; }, function (e) {
            res.error = '服务器：' + (e && e.message ? e.message : e);
          })
        );
      }

      return Promise.all(jobs).then(function () {
        if (res.idb || res.server) {
          var em = readEmergency();
          if (em && em.name === doc.name && timeOf(em.doc) <= timeOf(doc)) lsDel(KEY_EMERGENCY);
        }
        return res;
      });
    },

    /* 轻量读取磁盘元数据（用于检测 AI 建模脚本 / 外部工具是否更新了工程） */
    loadMeta: function (name) {
      if (this.mode !== 'server') return Promise.resolve(null);
      return fetch('api/projects/' + encodeURIComponent(name) + '/meta', { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .catch(function () { return null; });
    },

    /* 读取：按 savedAt 在 ①②③ 中取最新的合法 v3 工程 */
    load: function (name) {
      var pServer = this.mode === 'server'
        ? fetch('api/projects/' + encodeURIComponent(name) + '?probe=1', { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (j) { return j && j.found !== false ? j : null; })
            .catch(function () { return null; })
        : Promise.resolve(null);
      var pIdb = idbGet(name).catch(function () { return null; });

      return Promise.all([pServer, pIdb]).then(function (arr) {
        var cands = [];
        var invalidServer = null;
        if (arr[0]) {
          if (!Project.validate(arr[0])) cands.push({ doc: arr[0], src: 'server' });
          else invalidServer = { doc: arr[0], src: 'server' };
        }
        if (arr[1] && !Project.validate(arr[1])) cands.push({ doc: arr[1], src: 'idb' });
        var em = readEmergency();
        if (em && em.name === name && !Project.validate(em.doc)) cands.push({ doc: em.doc, src: 'emergency' });

        if (!cands.length) return invalidServer;
        cands.sort(function (a, b) { return timeOf(b.doc) - timeOf(a.doc); });
        var best = cands[0];
        if (best.src !== 'emergency' && em && em.name === name && timeOf(em.doc) <= timeOf(best.doc)) {
          lsDel(KEY_EMERGENCY);
        }
        if (best.src === 'server') {
          idbPut(best.doc).catch(function () {});
        }
        return best;
      });
    },

    list: function () {
      var pServer = this.mode === 'server'
        ? fetch('api/projects', { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .catch(function () { return null; })
        : Promise.resolve(null);
      var pIdb = idbAll().catch(function () { return []; });

      return Promise.all([pServer, pIdb]).then(function (arr) {
        var map = Object.create(null);
        var srv = arr[0] && Array.isArray(arr[0].projects) ? arr[0].projects : [];
        srv.forEach(function (p) {
          if (!p || !p.name) return;
          map[p.name] = {
            name: p.name,
            savedAt: p.savedAt || null,
            bytes: Number(p.bytes) || 0,
            modified: Number(p.modified) || 0,
            chunkCount: Number(p.chunkCount) || 0,
            description: p.description || '',
            source: 'server'
          };
        });
        (arr[1] || []).forEach(function (d) {
          if (!d || !d.name || Project.validate(d)) return;
          var e = map[d.name];
          var bytes = 0;
          try { bytes = JSON.stringify(d).length; } catch (err) { bytes = 0; }
          var mod = (d.meta && Number(d.meta.modified)) || 0;
          var chCnt = (d.meta && Number(d.meta.chunkCount)) || Object.keys(d.chunks || {}).length;
          if (!e) {
            map[d.name] = {
              name: d.name,
              savedAt: d.savedAt || null,
              bytes: bytes,
              modified: mod,
              chunkCount: chCnt,
              description: (d.meta && d.meta.description) || '',
              source: 'local'
            };
          } else {
            if (timeOf(d) > Date.parse(e.savedAt || 0)) {
              e.savedAt = d.savedAt;
              e.modified = mod;
              e.chunkCount = chCnt;
            }
            e.source = 'both';
            if (!e.bytes) e.bytes = bytes;
          }
        });
        return Object.keys(map).map(function (k) { return map[k]; })
          .sort(function (a, b) { return Date.parse(b.savedAt || 0) - Date.parse(a.savedAt || 0); });
      });
    },

    remove: function (name) {
      var jobs = [idbDel(name).catch(function () { return false; })];
      if (this.mode === 'server') {
        jobs.push(fetch('api/projects/' + encodeURIComponent(name), { method: 'DELETE' })
          .then(function (r) { return r.ok; }, function () { return false; }));
      }
      var em = readEmergency();
      if (em && em.name === name) lsDel(KEY_EMERGENCY);
      return Promise.all(jobs);
    },

    flushSync: function (doc) {
      var json = JSON.stringify(doc);
      var ok = false;
      if (json.length <= S.EMERGENCY_MAX_BYTES) {
        ok = lsSet(KEY_EMERGENCY, JSON.stringify({ name: doc.name, savedAt: doc.savedAt, doc: doc }));
      }
      if (this.mode === 'server' && window.navigator && navigator.sendBeacon) {
        try {
          navigator.sendBeacon(
            'api/projects/' + encodeURIComponent(doc.name),
            new Blob([json], { type: 'application/json' })
          );
        } catch (e) { /* 忽略 */ }
      }
      return ok;
    },

    /* ------------------------------ 手动导入导出 ------------------------------ */

    exportFile: function (doc) {
      var json = JSON.stringify(doc);
      download(new Blob([json], { type: 'application/json;charset=utf-8' }), sanitizeName(doc.name) + S.FILE_EXT);
      return json.length;
    },

    importFile: function (file) {
      return new Promise(function (resolve, reject) {
        if (!file) { reject(new Error('没有选择文件')); return; }
        var fr = new FileReader();
        fr.onerror = function () { reject(new Error('读取文件失败')); };
        fr.onload = function () {
          var doc;
          try { doc = JSON.parse(String(fr.result)); } catch (e) { reject(new Error('文件不是合法的 JSON')); return; }
          var err = Project.validate(doc);
          if (err) { reject(new Error(err)); return; }
          resolve(doc);
        };
        fr.readAsText(file, 'utf-8');
      });
    },

    exportBlockTable: function (kind) {
      var rows = SBW.Blocks.exportTable();
      if (kind === 'csv') {
        download(new Blob([SBW.Blocks.exportCsv()], { type: 'text/csv;charset=utf-8' }),
          '迷你世界方块ID表.csv');
      } else {
        download(new Blob([JSON.stringify({
          format: C.FORMAT + '-block-catalog',
          version: C.FORMAT_VERSION,
          exportedAt: nowIso(),
          count: rows.length,
          blocks: rows
        }, null, 2)], { type: 'application/json;charset=utf-8' }), '迷你世界方块ID表.json');
      }
      return rows.length;
    },

    /* ------------------------------ 建图脚本导出 ------------------------------ */

    writeExport: function (projectName, files) {
      var name = sanitizeName(projectName);
      if (this.mode === 'server') {
        return fetch('api/exports', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project: name, files: files })
        }).then(function (r) {
          return r.json().then(function (j) {
            if (!r.ok || !j || !j.ok) throw new Error((j && j.error) || ('HTTP ' + r.status));
            return { mode: 'server', dir: j.dir, url: j.url, files: j.files || [] };
          });
        }).catch(function (e) {
          var list = files.map(function (f) { return { name: f.name, bytes: f.content.length }; });
          files.forEach(function (f, i) { setTimeout(function () { download(new Blob([f.content], { type: 'text/plain;charset=utf-8' }), f.name); }, i * 180); });
          return { mode: 'local', fallback: true, error: e && e.message ? e.message : String(e), files: list };
        });
      }
      var list = files.map(function (f) { return { name: f.name, bytes: f.content.length }; });
      files.forEach(function (f, i) { setTimeout(function () { download(new Blob([f.content], { type: 'text/plain;charset=utf-8' }), f.name); }, i * 180); });
      return Promise.resolve({ mode: 'local', files: list });
    }
  };

  function download(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1500);
  }

  SBW.Project = Project;
  SBW.Storage = Storage;
  SBW.util = { sanitizeName: sanitizeName, download: download, nowIso: nowIso };
})(window.SBW = window.SBW || {});
