/* ============================================================================
 * 沙盒地形工作台 · 固定官方迷你世界方块 ID 目录 + 动态 667 颜色方块
 *
 * 数据源：data/迷你世界方块ID表.csv（共 888 种官方方块；离线时由 app/js/blocks_data.js 提供）。
 * - 全局固定使用官方真实游戏 ID（realId：1 ~ 200008），无需手动映射。
 * - 支持按需动态注册「667 自定义色块」（realId = 667 + 自定义 #RRGGBB），
 *   与官方方块同台混排、实时 3D 渲染、v3 工程持久化并直出迷你世界 2.0 Lua。
 * - 内部区块存储使用 Uint16 紧凑槽位 classId（0 = 默认地层，1 = 空气，2..889 = 官方方块，900+ = 667 色块）。
 * ========================================================================== */
(function (SBW) {
  'use strict';

  var MAX_ID = 65535;
  var COLOR_BLOCK_ID = (SBW.CONFIG && SBW.CONFIG.COLOR_BLOCK_ID) || 667;
  var HEX_RE = /^#?([0-9a-fA-F]{6})$/;
  var SPEC_667_RE = /^667\s*:\s*#?([0-9a-fA-F]{6})(?:\s*:\s*(.*))?$/;

  /* 常用方块别名：realId → 稳定常量名（供默认地层与快捷栏引用） */
  var ALIAS_BY_REAL = {
    1:   'BEDROCK',     // 地心基石
    3:   'WATER',       // 静态水
    5:   'LAVA',        // 静态岩浆
    29:  'SAND',        // 黄沙
    99:  'CONCRETE',    // 混凝土
    100: 'GRASS',       // 长草土块
    101: 'DIRT',        // 土块
    104: 'ROCK',        // 岩石
    115: 'SNOW',        // 松软的雪
    200: 'LOG',         // 樱桃木
    206: 'PLANKS',      // 木板
    208: 'PLASTER',     // 象牙白木板
    421: 'BRICK',       // 土砖
    422: 'STONE_BRICK', // 粗制石砖
    424: 'ROOF',        // 精制黄砖
    505: 'COBBLE',      // 碎石块
    632: 'GLASS'        // 透明玻璃块
  };

  var CAT_ORDER = ['基础方块', '建材', '植被', '家具', '装饰', '多边形方块', '容器', '机关/功能'];
  var CUSTOM_CAT = '667色块';

  function normalizeHex(s) {
    if (typeof s !== 'string') return null;
    var t = s.trim();
    if (/^#?[0-9a-fA-F]{3}$/.test(t)) {
      var h3 = t.replace(/^#/, '');
      return '#' + (h3[0] + h3[0] + h3[1] + h3[1] + h3[2] + h3[2]).toUpperCase();
    }
    var m = HEX_RE.exec(t);
    return m ? '#' + m[1].toUpperCase() : null;
  }

  function hexToRgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }

  function clampAlpha(a, isAir) {
    a = Number(a);
    if (!isFinite(a)) a = 1;
    if (a < 0) a = 0;
    if (a > 1) a = 1;
    if (!isAir && a < 0.05) a = 0.05;
    return Math.round(a * 100) / 100;
  }

  function normRealId(v) {
    if (v == null) return null;
    var s = String(v).trim();
    if (s === '') return null;
    var n = Number(s);
    if (!isFinite(n) || n !== Math.floor(n) || n < 0 || n > 9999999) {
      throw new Error('方块 ID 必须是非负整数：' + s);
    }
    return n;
  }

  function normRealData(v) {
    if (v == null || String(v).trim() === '') return 0;
    var n = Number(String(v).trim());
    if (!isFinite(n) || n !== Math.floor(n) || n < 0 || n > 9999999) {
      throw new Error('data 必须是非负整数：' + v);
    }
    return n;
  }

  function parseCsv(text) {
    var s = String(text || '').replace(/^\ufeff/, '');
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

  function csvEscape(s) {
    s = String(s == null ? '' : s);
    return (/[,"\r\n]/.test(s)) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function loadCatalogRows() {
    var raw = window.SBW_BLOCK_CSV || '';
    var rows = parseCsv(raw);
    if (rows.length < 2) {
      throw new Error('方块 CSV 数据缺失（请确认 app/js/blocks_data.js 或 data/迷你世界方块ID表.csv 完整）');
    }
    var head = rows[0].map(function (h) { return h.trim().toLowerCase(); });
    var cId = head.indexOf('id');
    var cName = head.indexOf('name');
    var cCat = head.indexOf('category');
    var cCol = head.indexOf('color');
    var cAlp = head.indexOf('alpha');
    var cDat = head.indexOf('data');
    var cNote = head.indexOf('note');

    var out = [], seen = Object.create(null);
    for (var i = 1; i < rows.length; i++) {
      var r = rows[i];
      var rid = Number(r[cId]);
      if (!isFinite(rid) || rid !== Math.floor(rid) || rid <= 0 || seen[rid]) continue;
      seen[rid] = 1;
      out.push({
        realId: rid,
        name: String((cName >= 0 ? r[cName] : '') || ('方块 #' + rid)).trim().slice(0, 32),
        category: String((cCat >= 0 ? r[cCat] : '') || '基础方块').trim(),
        color: normalizeHex(cCol >= 0 ? r[cCol] : '') || '#8E8E96',
        alpha: clampAlpha(cAlp >= 0 && r[cAlp] !== '' ? r[cAlp] : 1, false),
        realData: normRealData(cDat >= 0 ? r[cDat] : 0),
        note: cNote >= 0 ? String(r[cNote] || '').trim() : ''
      });
    }
    return out;
  }

  var Blocks = {
    COLOR_BLOCK_ID: COLOR_BLOCK_ID,
    CUSTOM_CAT: CUSTOM_CAT,
    types: [],                            // 1=空气，2..889=官方目录，900+=动态 667 颜色方块
    byId: Object.create(null),            // classId → type
    byRealId: Object.create(null),        // 官方 realId → 基础官方 type
    byColor667: Object.create(null),      // "#RRGGBB" → 667 自定义颜色 type
    byKey: Object.create(null),           // key → type
    BLOCK: Object.create(null),           // 常量表：BLOCK.GRASS → classId
    categories: [],                       // [{ name, count }]
    count: 0,                             // 基础官方非空气方块总数（888）
    nextClassId: 1,
    opaque: new Uint8Array(MAX_ID + 1),
    solid: new Uint8Array(MAX_ID + 1),
    known: new Uint8Array(MAX_ID + 1),
    _rgba: new Array(MAX_ID + 1),

    normalizeHex: normalizeHex,
    parseCsv: parseCsv,
    normRealId: normRealId,
    normRealData: normRealData,

    reset: function () {
      var k;
      this.types.length = 0;
      for (k in this.byId) delete this.byId[k];
      for (k in this.byRealId) delete this.byRealId[k];
      for (k in this.byColor667) delete this.byColor667[k];
      for (k in this.byKey) delete this.byKey[k];
      for (k in this.BLOCK) delete this.BLOCK[k];
      this.categories.length = 0;
      this.count = 0;
      this.opaque.fill(0);
      this.solid.fill(0);
      this.known.fill(0);
      this._rgba = new Array(MAX_ID + 1);
      this.nextClassId = 1;
    },

    _register: function (type, isCustom667) {
      var id = type.classId;
      this.types.push(type);
      this.byId[id] = type;
      if (!isCustom667) this.byRealId[type.realId] = type;
      else this.byColor667[type.customColor667] = type;
      this.byKey[type.key] = type;
      this.BLOCK[type.key] = id;
      this._refresh(type);
    },

    _refresh: function (type) {
      var id = type.classId;
      this.opaque[id] = type.alpha >= 1 ? 1 : 0;
      this.solid[id] = type.alpha > 0 ? 1 : 0;
      this.known[id] = 1;
      this._rgba[id] = hexToRgb(type.color).concat([type.alpha]);
    },

    _syncCustomCat: function () {
      var n = Object.keys(this.byColor667).length;
      var idx = -1;
      for (var i = 0; i < this.categories.length; i++) {
        if (this.categories[i].name === CUSTOM_CAT) { idx = i; break; }
      }
      if (n > 0) {
        if (idx >= 0) this.categories[idx].count = n;
        else this.categories.push({ name: CUSTOM_CAT, count: n });
      } else if (idx >= 0) {
        this.categories.splice(idx, 1);
      }
    },

    loadDefaults: function () {
      this.reset();

      this._register({
        classId: 1,
        realId: 0,
        key: 'AIR',
        name: '空气',
        category: '基础方块',
        color: '#000000',
        alpha: 0,
        realData: 0,
        note: '',
        customColor667: null,
        _origColor: '#000000',
        _origAlpha: 0,
        _origData: 0
      }, false);

      var rows = loadCatalogRows();
      var catCounts = Object.create(null);
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        var cid = i + 2;
        var key = ALIAS_BY_REAL[r.realId] || ('ID_' + r.realId);
        this._register({
          classId: cid,
          realId: r.realId,
          key: key,
          name: r.name,
          category: r.category,
          color: r.color,
          alpha: r.alpha,
          realData: r.realData,
          note: r.note,
          customColor667: null,
          _origColor: r.color,
          _origAlpha: r.alpha,
          _origData: r.realData
        }, false);
        catCounts[r.category] = (catCounts[r.category] || 0) + 1;
      }

      this.count = rows.length;
      this.nextClassId = Math.max(900, rows.length + 2);

      var cats = [];
      CAT_ORDER.forEach(function (c) {
        if (catCounts[c]) cats.push({ name: c, count: catCounts[c] });
      });
      Object.keys(catCounts).forEach(function (c) {
        if (CAT_ORDER.indexOf(c) < 0) cats.push({ name: c, count: catCounts[c] });
      });
      this.categories = cats;
      return this;
    },

    /* 按需获取或注册一个「667 自定义颜色方块」 */
    ensureColor667: function (hex, name) {
      var h = normalizeHex(hex);
      if (!h) throw new Error('无效的 667 十六进制颜色：' + hex);
      var cleanName = name != null ? String(name).trim().slice(0, 32) : '';
      var existing = this.byColor667[h];
      if (existing) {
        if (cleanName && existing.name === ('667色块 ' + h)) existing.name = cleanName;
        return existing;
      }
      if (this.nextClassId >= MAX_ID) throw new Error('方块槽位已达上限（65535）');
      var cid = this.nextClassId++;
      var type = {
        classId: cid,
        realId: COLOR_BLOCK_ID,
        key: 'C667_' + h.slice(1),
        name: cleanName || ('667色块 ' + h),
        category: CUSTOM_CAT,
        color: h,
        alpha: 1,
        realData: 0,
        note: '667 自定义色块 (' + h + ')',
        customColor667: h,
        _origColor: h,
        _origAlpha: 1,
        _origData: 0
      };
      this._register(type, true);
      this._syncCustomCat();
      return type;
    },

    customColorCount: function () {
      return Object.keys(this.byColor667).length;
    },

    /* 将规范条目（官方整数 ID / "667:#RRGGBB" / { id:667, color:"#RRGGBB", name? }）解析为内部 classId */
    resolveSpec: function (spec) {
      if (spec == null) return 0;
      if (typeof spec === 'number') {
        if (spec === 0) return 1;
        return this.classIdOfReal(spec);
      }
      if (typeof spec === 'string') {
        var s = spec.trim();
        var m = SPEC_667_RE.exec(s);
        if (m) return this.ensureColor667('#' + m[1], m[2] || '').classId;
        var n = Number(s);
        if (isFinite(n) && n === Math.floor(n)) return n === 0 ? 1 : this.classIdOfReal(n);
        return 0;
      }
      if (typeof spec === 'object') {
        var rid = Number(spec.id != null ? spec.id : spec.realId);
        if (rid === COLOR_BLOCK_ID && spec.color) {
          return this.ensureColor667(spec.color, spec.name || '').classId;
        }
        if (rid === 0) return 1;
        if (isFinite(rid) && rid > 0) return this.classIdOfReal(rid);
      }
      return 0;
    },

    /* 将内部 classId 转回可持久化的规范条目（不含内部槽位号） */
    specOf: function (classId) {
      var t = this.byId[classId];
      if (!t) return 0;
      if (t.key === 'AIR') return 0;
      if (t.customColor667) {
        var out = { id: COLOR_BLOCK_ID, color: t.customColor667 };
        if (t.name && t.name !== ('667色块 ' + t.customColor667)) out.name = t.name;
        return out;
      }
      return t.realId;
    },

    updateType: function (id, patch) {
      var t = this.byId[id];
      if (!t || t.key === 'AIR') return null;
      if (patch.color != null) {
        var c = normalizeHex(patch.color);
        if (c) {
          if (t.customColor667 && c !== t.customColor667) {
            if (!this.byColor667[c]) {
              delete this.byColor667[t.customColor667];
              t.customColor667 = c;
              this.byColor667[c] = t;
              t.note = '667 自定义色块 (' + c + ')';
            }
          }
          t.color = c;
        }
      }
      if (patch.alpha != null) t.alpha = clampAlpha(patch.alpha, false);
      if (patch.realData !== undefined) t.realData = normRealData(patch.realData);
      if (patch.name != null && t.customColor667) {
        var nm = String(patch.name).trim().slice(0, 32);
        if (nm) t.name = nm;
      }
      this._refresh(t);
      return t;
    },

    resetTypeAppearance: function (id) {
      var t = this.byId[id];
      if (!t || t.key === 'AIR') return null;
      return this.updateType(id, { color: t._origColor, alpha: t._origAlpha, realData: t._origData });
    },

    mappingStatus: function () {
      return { total: this.count, mapped: this.count, missing: [] };
    },

    get: function (classId) { return this.byId[classId] || null; },
    getByRealId: function (realId) { return this.byRealId[realId] || null; },
    getByKey: function (key) { return this.byKey[key] || null; },
    realIdOf: function (classId) { var t = this.byId[classId]; return t ? t.realId : 0; },
    classIdOfReal: function (realId) { var t = this.byRealId[realId]; return t ? t.classId : 0; },
    rgba: function (id) { return this._rgba[id] || this._rgba[1]; },
    isOpaque: function (id) { return this.opaque[id] === 1; },
    isSolid: function (id) { return this.solid[id] === 1; },
    airId: function () { return 1; },
    bedrockId: function () { return this.BLOCK.BEDROCK || 2; },

    serializeOverrides: function () {
      var out = [];
      for (var i = 0; i < this.types.length; i++) {
        var t = this.types[i];
        if (t.key === 'AIR' || t.customColor667) continue;
        if (t.color !== t._origColor || t.alpha !== t._origAlpha || t.realData !== t._origData) {
          out.push({ realId: t.realId, color: t.color, alpha: t.alpha, realData: t.realData });
        }
      }
      return out;
    },

    applyOverrides: function (list) {
      if (!Array.isArray(list)) return;
      for (var i = 0; i < list.length; i++) {
        var o = list[i];
        if (!o || o.realId == null) continue;
        var t = this.byRealId[o.realId];
        if (!t) continue;
        this.updateType(t.classId, { color: o.color, alpha: o.alpha, realData: o.realData });
      }
    },

    exportCsv: function () {
      var lines = ['id,name,category,color,alpha,data,note'];
      for (var i = 0; i < this.types.length; i++) {
        var t = this.types[i];
        if (t.key === 'AIR' || t.customColor667) continue;
        lines.push([
          t.realId,
          csvEscape(t.name),
          csvEscape(t.category),
          t.color,
          t.alpha,
          t.realData || 0,
          csvEscape(t.note)
        ].join(','));
      }
      return '\ufeff' + lines.join('\r\n') + '\r\n';
    },

    exportTable: function () {
      var out = [];
      for (var i = 0; i < this.types.length; i++) {
        var t = this.types[i];
        if (t.key === 'AIR' || t.customColor667) continue;
        out.push({
          id: t.realId,
          name: t.name,
          category: t.category,
          color: t.color,
          alpha: t.alpha,
          data: t.realData || 0,
          note: t.note || ''
        });
      }
      return out;
    }
  };

  SBW.Blocks = Blocks;
  SBW.BLOCK = Blocks.BLOCK;
})(window.SBW = window.SBW || {});
