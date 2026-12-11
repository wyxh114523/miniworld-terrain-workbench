/* ============================================================================
 * 沙盒地形工作台 · 本地服务（零依赖 · v3 精简存档 + AI 3D 建模 REST API）
 *
 *   node server.js            启动后打开 http://127.0.0.1:7788/
 *   node server.js --open     启动并自动打开浏览器
 *   node server.js --port 7799
 *
 * 接口：
 *   - 静态资源与官方方块 CSV 动态注入（data/迷你世界方块ID表.csv）
 *   - v3 工程文件读写（saves/<工程名>.sandbox.json，原子替换，备份统一存 saves/.backup/）
 *   - AI 建模接入 API：
 *       GET  /api/ai/info
 *       GET  /api/blocks?q=&cat=&id=&near=&limit=
 *       POST /api/ai/build
 *       POST /api/ai/voxelize-obj
 *       GET  /api/projects/:name/meta
 *       GET  /api/projects/:name/summary
 * ========================================================================== */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const { VoxelBuilder, getCatalog, FORMAT_VERSION } = require('./ai/builder');

const ROOT = __dirname;
const SAVES = path.join(ROOT, 'saves');
const BACKUPS = path.join(SAVES, '.backup');
const EXPORTS = process.env.SBW_EXPORTS_DIR
  ? path.resolve(process.env.SBW_EXPORTS_DIR)
  : path.join(ROOT, 'exports');
const APP_ID = 'sandbox-workbench';
const FILE_EXT = '.sandbox.json';
const MAX_BODY = 512 * 1024 * 1024;
const MAX_EXPORT_FILES = 600;

const args = process.argv.slice(2);
function argValue(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const PORT = Number(argValue('--port', process.env.PORT || 7788));
const HOST = argValue('--host', '127.0.0.1');
const OPEN = args.includes('--open');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};
const BLOCKS_CSV = path.join(ROOT, 'data', '迷你世界方块ID表.csv');
const AI_MANIFEST = path.join(ROOT, 'ai', 'manifest.json');

/* ------------------------------ 工具 ------------------------------ */

function sanitizeName(name) {
  let s = String(name == null ? '' : name).trim();
  s = s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').replace(/^\.+|\.+$/g, '');
  if (s.length > 60) s = s.slice(0, 60).trim();
  return s;
}

function fileOf(name) {
  const n = sanitizeName(name);
  if (!n) return null;
  const f = path.join(SAVES, n + FILE_EXT);
  if (path.dirname(f) !== SAVES) return null;
  return f;
}

function safeFileName(name) {
  let s = String(name == null ? '' : name).trim();
  s = s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+|\.+$/g, '');
  if (!s || s.length > 120) return null;
  if (s === '.' || s === '..') return null;
  return s;
}

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function stamp(d) {
  return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '_' +
    pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
}

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function readJsonFile(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return null;
  }
}

function isValidV3(doc) {
  return !!(doc && typeof doc === 'object' &&
    doc.format === APP_ID &&
    Number(doc.version) === FORMAT_VERSION &&
    Array.isArray(doc.palette) &&
    doc.chunks && typeof doc.chunks === 'object' && !Array.isArray(doc.chunks));
}

function saveDoc(file, doc) {
  const json = JSON.stringify(doc);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, json, 'utf8');
  if (fs.existsSync(file)) {
    try {
      fs.mkdirSync(BACKUPS, { recursive: true });
      const bak = path.join(BACKUPS, path.basename(file, '.json') + '.bak');
      fs.copyFileSync(file, bak);
    } catch (e) { /* 备份失败不阻断保存 */ }
  }
  fs.renameSync(tmp, file);
  return Buffer.byteLength(json);
}

function summarizeDoc(doc, bytes) {
  const cat = getCatalog();
  const paletteCounts = new Array((doc.palette || []).length).fill(0);
  let total = 0;
  for (const boxes of Object.values(doc.chunks || {})) {
    if (!Array.isArray(boxes)) continue;
    for (const b of boxes) {
      if (!Array.isArray(b) || b.length < 7) continue;
      const vol = (b[3] | 0) * (b[4] | 0) * (b[5] | 0);
      total += vol;
      const idx = (b[6] | 0) - 1;
      if (idx >= 0 && idx < paletteCounts.length) paletteCounts[idx] += vol;
    }
  }
  const materials = (doc.palette || []).map((spec, i) => {
    if (typeof spec === 'number') {
      const info = cat.get(spec);
      return { id: spec, name: info ? info.name : (spec === 0 ? '空气' : '#' + spec), color: info ? info.color : '#000000', is667: false, count: paletteCounts[i] };
    }
    if (spec && typeof spec === 'object') {
      return { id: Number(spec.id) || 667, name: spec.name || ('667色块 ' + spec.color), color: spec.color, is667: true, count: paletteCounts[i] };
    }
    return { id: 0, name: '未知', color: '#888888', is667: false, count: paletteCounts[i] };
  }).sort((a, b) => b.count - a.count);

  return {
    name: doc.name,
    version: doc.version,
    savedAt: doc.savedAt,
    bytes,
    meta: doc.meta || { modified: total, chunkCount: Object.keys(doc.chunks || {}).length, bounds: null },
    materials
  };
}

/* ------------------------------ 接口 ------------------------------ */

async function handleApi(req, res, url) {
  const p = url.pathname;

  if (p === '/api/ping') {
    return sendJson(res, 200, { ok: true, app: APP_ID, version: FORMAT_VERSION, savesDir: SAVES, aiReady: true });
  }

  /* ---- AI 能力清单 ---- */
  if (p === '/api/ai/info') {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' });
    const manifest = readJsonFile(AI_MANIFEST) || {};
    const cat = getCatalog();
    return sendJson(res, 200, Object.assign({}, manifest, {
      ok: true,
      serverUrl: 'http://' + HOST + ':' + PORT,
      catalogCount: cat.blocks.length,
      savesDir: SAVES,
      exportsDir: EXPORTS
    }));
  }

  /* ---- 官方方块实时检索 / 最近色匹配（供 AI 与外部工具查询） ---- */
  if (p === '/api/blocks') {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' });
    const cat = getCatalog();
    const idParam = url.searchParams.get('id');
    if (idParam) {
      const b = cat.get(Number(idParam));
      return b ? sendJson(res, 200, { ok: true, block: b }) : sendJson(res, 404, { error: '未找到方块 ID：' + idParam });
    }
    const nearParam = url.searchParams.get('near');
    if (nearParam) {
      try {
        const match = cat.nearestBlock(nearParam, {
          category: url.searchParams.get('cat') || '',
          maxDist: url.searchParams.get('maxDist') ? Number(url.searchParams.get('maxDist')) : 45
        });
        return sendJson(res, 200, { ok: true, match });
      } catch (e) {
        return sendJson(res, 400, { error: e.message });
      }
    }
    const list = cat.search(url.searchParams.get('q') || '', {
      category: url.searchParams.get('cat') || '',
      limit: Number(url.searchParams.get('limit') || 50)
    });
    return sendJson(res, 200, { ok: true, total: cat.blocks.length, count: list.length, blocks: list });
  }

  /* ---- AI 声明式 3D 建模构建接口 ---- */
  if (p === '/api/ai/build') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
    let plan;
    try {
      const raw = await readBody(req);
      plan = JSON.parse(raw.toString('utf8'));
    } catch (e) {
      return sendJson(res, e.status || 400, { error: '请求体不是合法 JSON：' + e.message });
    }
    const name = sanitizeName(plan && plan.name) || 'AI建筑';
    try {
      const b = new VoxelBuilder({ generator: 'ai-http-api' });
      if (plan.baseProject) {
        const baseFile = fileOf(plan.baseProject);
        if (baseFile && fs.existsSync(baseFile)) {
          const baseDoc = readJsonFile(baseFile);
          if (isValidV3(baseDoc)) {
            const loaded = VoxelBuilder.fromProjectDoc(baseDoc);
            loaded.runPlan(plan);
            const saved = loaded.saveProject(name, { savesDir: SAVES });
            return sendJson(res, 200, {
              ok: true,
              name: saved.name,
              bytes: saved.bytes,
              savedAt: saved.savedAt,
              meta: saved.meta,
              stats: saved.stats,
              previewUrl: 'http://' + HOST + ':' + PORT + '/?project=' + encodeURIComponent(saved.name),
              asciiFront: plan.ascii ? loaded.renderAscii({ mode: 'front' }) : undefined
            });
          }
        }
      }
      b.runPlan(plan);
      const saved = b.saveProject(name, { savesDir: SAVES });
      return sendJson(res, 200, {
        ok: true,
        name: saved.name,
        bytes: saved.bytes,
        savedAt: saved.savedAt,
        meta: saved.meta,
        stats: saved.stats,
        previewUrl: 'http://' + HOST + ':' + PORT + '/?project=' + encodeURIComponent(saved.name),
        asciiFront: plan.ascii ? b.renderAscii({ mode: 'front' }) : undefined
      });
    } catch (e) {
      return sendJson(res, 400, { error: '建模执行失败：' + (e && e.message ? e.message : e) });
    }
  }

  /* ---- AI / 工作台 .obj 3D 模型体素化接口 ---- */
  if (p === '/api/ai/voxelize-obj') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
    let body;
    try {
      const raw = await readBody(req);
      body = JSON.parse(raw.toString('utf8'));
    } catch (e) {
      return sendJson(res, e.status || 400, { error: '请求体不是合法 JSON：' + e.message });
    }
    if (!body || typeof body.obj !== 'string' || !body.obj.trim()) {
      return sendJson(res, 400, { error: '缺少 obj 文本内容' });
    }
    const name = sanitizeName(body.name) || 'OBJ模型';
    try {
      const b = new VoxelBuilder({
        generator: 'ai-obj-voxelizer',
        description: body.description || ('OBJ 3D 模型体素化：' + name)
      });
      b.voxelizeObj(body.obj, body.groupMap || (body.mat != null ? body.mat : 422), {
        targetSize: body.targetSize != null ? Number(body.targetSize) : 28,
        scale: body.scale != null ? Number(body.scale) : undefined,
        rotateY: Number(body.rotateY || 0),
        solidFill: !!body.solidFill,
        autoGroundY: body.autoGroundY != null ? Number(body.autoGroundY) : 7
      });
      const saved = b.saveProject(name, { savesDir: SAVES });
      return sendJson(res, 200, {
        ok: true,
        name: saved.name,
        bytes: saved.bytes,
        savedAt: saved.savedAt,
        meta: saved.meta,
        stats: saved.stats,
        previewUrl: 'http://' + HOST + ':' + PORT + '/?project=' + encodeURIComponent(saved.name)
      });
    } catch (e) {
      return sendJson(res, 400, { error: 'OBJ 体素化失败：' + (e && e.message ? e.message : e) });
    }
  }

  /* ---- 工程列表 ---- */
  if (p === '/api/projects') {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' });
    let files = [];
    try { files = fs.readdirSync(SAVES); } catch (e) { files = []; }
    const projects = [];
    for (const f of files) {
      if (!f.endsWith(FILE_EXT)) continue;
      const full = path.join(SAVES, f);
      let st;
      try { st = fs.statSync(full); } catch (e) { continue; }
      if (!st.isFile()) continue;
      const doc = readJsonFile(full);
      if (!isValidV3(doc)) continue;
      const meta = doc.meta || {};
      projects.push({
        name: f.slice(0, -FILE_EXT.length),
        version: doc.version,
        savedAt: doc.savedAt || st.mtime.toISOString(),
        bytes: st.size,
        modified: Number(meta.modified) || 0,
        chunkCount: Number(meta.chunkCount) || Object.keys(doc.chunks || {}).length,
        bounds: meta.bounds || null,
        description: meta.description || ''
      });
    }
    projects.sort((a, b) => Date.parse(b.savedAt || 0) - Date.parse(a.savedAt || 0));
    return sendJson(res, 200, { projects });
  }

  /* ---- 导出落盘 ---- */
  if (p === '/api/exports') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
    let body;
    try {
      const raw = await readBody(req);
      body = JSON.parse(raw.toString('utf8'));
    } catch (e) {
      return sendJson(res, e.status || 400, { error: '请求内容不是合法 JSON：' + e.message });
    }
    const files = body && Array.isArray(body.files) ? body.files : [];
    if (!files.length) return sendJson(res, 400, { error: '没有要写入的文件' });
    if (files.length > MAX_EXPORT_FILES) {
      return sendJson(res, 400, { error: '文件数量过多（' + files.length + ' > ' + MAX_EXPORT_FILES + '）' });
    }
    const proj = sanitizeName(body.project) || 'world';
    const dirName = proj + '_' + stamp(new Date());
    const dir = path.join(EXPORTS, dirName);
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (e) {
      return sendJson(res, 500, { error: '创建导出目录失败：' + e.message });
    }
    const out = [];
    for (const f of files) {
      const n = safeFileName(f && f.name);
      if (!n) return sendJson(res, 400, { error: '文件名非法：' + String(f && f.name) });
      const full = path.join(dir, n);
      if (path.dirname(full) !== dir) return sendJson(res, 400, { error: '文件名非法：' + n });
      const content = String(f.content == null ? '' : f.content);
      try {
        fs.writeFileSync(full, content, 'utf8');
      } catch (e) {
        return sendJson(res, 500, { error: '写入 ' + n + ' 失败：' + e.message });
      }
      out.push({ name: n, bytes: Buffer.byteLength(content) });
    }
    return sendJson(res, 200, { ok: true, dir, url: '/exports/' + encodeURIComponent(dirName) + '/', files: out });
  }

  /* ---- 单个工程轻量元数据 / AI 摘要 ---- */
  const sub = /^\/api\/projects\/([^/]+)\/(meta|summary)$/.exec(p);
  if (sub) {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' });
    let name;
    try { name = decodeURIComponent(sub[1]); } catch (e) { return sendJson(res, 400, { error: '工程名非法' }); }
    const file = fileOf(name);
    if (!file) return sendJson(res, 400, { error: '工程名非法' });
    if (!fs.existsSync(file)) return sendJson(res, 200, { exists: false });
    const st = fs.statSync(file);
    const doc = readJsonFile(file);
    if (!isValidV3(doc)) return sendJson(res, 200, { exists: false, invalid: true });
    if (sub[2] === 'meta') {
      return sendJson(res, 200, {
        exists: true,
        name: doc.name,
        version: doc.version,
        savedAt: doc.savedAt || st.mtime.toISOString(),
        mtimeMs: st.mtimeMs,
        bytes: st.size,
        meta: doc.meta || null
      });
    }
    return sendJson(res, 200, Object.assign({ ok: true, exists: true }, summarizeDoc(doc, st.size)));
  }

  /* ---- 单个工程读写删 ---- */
  const m = /^\/api\/projects\/([^/]+)$/.exec(p);
  if (m) {
    let name;
    try { name = decodeURIComponent(m[1]); } catch (e) { return sendJson(res, 400, { error: '工程名非法' }); }
    const file = fileOf(name);
    if (!file) return sendJson(res, 400, { error: '工程名非法' });

    if (req.method === 'GET') {
      if (!fs.existsSync(file)) {
        if (url.searchParams.get('probe') === '1') return sendJson(res, 200, { found: false });
        return sendJson(res, 404, { error: 'not found' });
      }
      let body;
      try { body = fs.readFileSync(file); } catch (e) { return sendJson(res, 500, { error: '读取失败：' + e.message }); }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store'
      });
      return res.end(body);
    }

    if (req.method === 'POST' || req.method === 'PUT') {
      let doc;
      try {
        const raw = await readBody(req);
        doc = JSON.parse(raw.toString('utf8'));
      } catch (e) {
        return sendJson(res, e.status || 400, { error: '请求内容不是合法 JSON：' + e.message });
      }
      if (!isValidV3(doc)) {
        return sendJson(res, 400, { error: '不是有效的 v3 工程文档（需 format=sandbox-workbench, version=' + FORMAT_VERSION + ', palette[], chunks{}）' });
      }
      doc.name = sanitizeName(doc.name) || sanitizeName(name);
      const old = readJsonFile(file);
      if (old && isValidV3(old) && old.savedAt && doc.savedAt && Date.parse(doc.savedAt) < Date.parse(old.savedAt)) {
        return sendJson(res, 200, { ok: true, skipped: 'older', savedAt: old.savedAt });
      }
      try {
        const bytes = saveDoc(file, doc);
        return sendJson(res, 200, { ok: true, bytes, savedAt: doc.savedAt });
      } catch (e) {
        return sendJson(res, 500, { error: '写入失败：' + e.message });
      }
    }

    if (req.method === 'DELETE') {
      try {
        if (fs.existsSync(file)) fs.unlinkSync(file);
        const bak = path.join(BACKUPS, sanitizeName(name) + '.sandbox.bak');
        if (fs.existsSync(bak)) fs.unlinkSync(bak);
        return sendJson(res, 200, { ok: true });
      } catch (e) {
        return sendJson(res, 500, { error: '删除失败：' + e.message });
      }
    }

    return sendJson(res, 405, { error: 'method not allowed' });
  }

  return sendJson(res, 404, { error: 'unknown api' });
}

/* ------------------------------ 静态文件 ------------------------------ */

function serveStatic(req, res, url) {
  let rel = url.pathname;
  if (rel === '/') rel = '/index.html';
  try { rel = decodeURIComponent(rel); } catch (e) { res.writeHead(400); return res.end('Bad Request'); }

  if (rel === '/app/js/blocks_data.js' && fs.existsSync(BLOCKS_CSV)) {
    try {
      const csvText = fs.readFileSync(BLOCKS_CSV, 'utf8').replace(/^\ufeff/, '');
      const js = '/* 动态读取自 data/迷你世界方块ID表.csv */\nwindow.SBW_BLOCK_CSV = ' + JSON.stringify(csvText) + ';\n';
      const buf = Buffer.from(js, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Content-Length': buf.length,
        'Cache-Control': 'no-store'
      });
      return res.end(buf);
    } catch (e) { /* 失败则回退到静态 blocks_data.js */ }
  }

  const allowed = rel === '/index.html' ||
    rel === '/AI_GUIDE.md' ||
    rel.startsWith('/app/') ||
    rel.startsWith('/vendor/') ||
    rel.startsWith('/data/') ||
    rel.startsWith('/ai/');
  if (!allowed) { res.writeHead(403); return res.end('Forbidden'); }

  const full = path.resolve(ROOT, '.' + rel);
  if (full !== ROOT && !full.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }

  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not Found'); }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=3600'
    });
    fs.createReadStream(full).pipe(res);
  });
}

/* ------------------------------ 启动 ------------------------------ */

try { fs.mkdirSync(SAVES, { recursive: true }); } catch (e) { /* 忽略 */ }

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || HOST + ':' + PORT));
  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url).catch((e) => {
      console.error(e);
      if (!res.headersSent) sendJson(res, 500, { error: 'internal error' });
    });
  } else {
    serveStatic(req, res, url);
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error('端口 ' + PORT + ' 已被占用。可能工作台已在运行，请直接打开 http://' + HOST + ':' + PORT + '/');
  } else {
    console.error('服务启动失败：', err.message);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const link = 'http://' + HOST + ':' + PORT + '/';
  console.log('');
  console.log('  沙盒地形工作台 v' + FORMAT_VERSION + ' 已启动：' + link);
  console.log('  工程目录：' + SAVES + '（备份位于 .backup/）');
  console.log('  AI 接入 ：' + link + 'api/ai/info · 指南 AI_GUIDE.md');
  console.log('  关闭此窗口即停止服务。');
  console.log('');
  if (OPEN) {
    const cmd = process.platform === 'win32'
      ? 'start "" "' + link + '"'
      : (process.platform === 'darwin' ? 'open "' + link + '"' : 'xdg-open "' + link + '"');
    exec(cmd);
  }
});
