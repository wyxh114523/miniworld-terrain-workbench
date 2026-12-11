#!/usr/bin/env node
/* ============================================================================
 * 沙盒地形工作台 · 自检脚本（无头浏览器冒烟测试）
 *
 *   node tools/selftest.js                 运行全部检查
 *   node tools/selftest.js --out <目录>    截图与报告输出目录（默认系统临时目录）
 *
 * 会自己启动 server.js（端口 7799）与无头 Edge / Chrome，用 CDP 驱动页面：
 * 真实鼠标点击放置 / 拆除、盒体、撤销重做、自动保存、刷新恢复、导入导出、越界与基岩保护。
 * 使用的工程名固定为「自检工程」，结束时自动删除，不影响你的工程。
 * ========================================================================== */
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.SBW_TEST_PORT || 7799);
const CDP_PORT = Number(process.env.SBW_CDP_PORT || 9333);
const PROJECT = '自检工程';
const BASE = 'http://127.0.0.1:' + PORT + '/';

function argValue(name, fallback) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const OUT = path.resolve(argValue('--out', path.join(os.tmpdir(), 'sbw-selftest')));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------ 结果 ------------------------------ */

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail === undefined ? null : detail });
  let line = (ok ? '  PASS  ' : '  FAIL  ') + name;
  if (detail !== undefined) line += '  → ' + (typeof detail === 'string' ? detail : JSON.stringify(detail));
  console.log(line);
}

/* ------------------------------ 环境 ------------------------------ */

function findBrowser() {
  const list = [
    process.env.SBW_BROWSER,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/microsoft-edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium'
  ].filter(Boolean);
  for (const p of list) if (fs.existsSync(p)) return p;
  return null;
}

async function waitFor(fn, timeoutMs, label) {
  const t0 = Date.now();
  let lastErr = null;
  while (Date.now() - t0 < timeoutMs) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) { lastErr = e; }
    await sleep(120);
  }
  throw new Error('等待超时：' + label + (lastErr ? '（' + lastErr.message + '）' : ''));
}

/* ------------------------------ CDP ------------------------------ */

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message + (msg.error.data ? ' ' + msg.error.data : '')));
        else p.resolve(msg.result);
      } else if (msg.method) {
        const hs = this.handlers.get(msg.method);
        if (hs) hs.forEach((h) => h(msg.params));
      }
    });
  }
  static connect(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.addEventListener('open', () => resolve(new CDP(ws)));
      ws.addEventListener('error', () => reject(new Error('无法连接调试端口')));
    });
  }
  send(method, params) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  close() { try { this.ws.close(); } catch (e) { /* 忽略 */ } }
}

/* ------------------------------ 主流程 ------------------------------ */

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const browserPath = findBrowser();
  if (!browserPath) throw new Error('未找到 Edge / Chrome，可用环境变量 SBW_BROWSER 指定浏览器路径');

  console.log('沙盒地形工作台 · 自检');
  console.log('  服务端口 ' + PORT + ' · 调试端口 ' + CDP_PORT + ' · 输出 ' + OUT);

  // 1) 启动本地服务（导出目录指到临时目录，避免在工程里留下测试产物）
  const EXPORTS_DIR = path.join(OUT, 'exports');
  const server = spawn(process.execPath, [path.join(ROOT, 'server.js'), '--port', String(PORT)], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { SBW_EXPORTS_DIR: EXPORTS_DIR })
  });
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += d; });
  server.stderr.on('data', (d) => { serverLog += d; });

  let browser = null;
  let cdp = null;
  const userDir = path.join(os.tmpdir(), 'sbw-selftest-profile-' + process.pid);
  const problems = [];

  try {
    await waitFor(async () => {
      const r = await fetch(BASE + 'api/ping');
      if (!r.ok) return false;
      const j = await r.json();
      return j.app === 'sandbox-workbench';
    }, 8000, '本地服务启动');
    check('本地服务启动并响应 /api/ping', true);

    // 2) 启动无头浏览器
    browser = spawn(browserPath, [
      '--headless=new',
      '--remote-debugging-port=' + CDP_PORT,
      '--user-data-dir=' + userDir,
      '--window-size=1600,900',
      '--no-first-run', '--no-default-browser-check',
      '--disable-extensions', '--disable-background-networking',
      '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--ignore-gpu-blocklist',
      '--hide-scrollbars', '--mute-audio',
      'about:blank'
    ], { stdio: 'ignore' });

    const targets = await waitFor(async () => {
      const r = await fetch('http://127.0.0.1:' + CDP_PORT + '/json/list');
      if (!r.ok) return null;
      const list = await r.json();
      return list.find((t) => t.type === 'page') || null;
    }, 15000, '无头浏览器启动');

    cdp = await CDP.connect(targets.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });

    cdp.on('Runtime.exceptionThrown', (p) => {
      const d = p.exceptionDetails;
      problems.push('未捕获异常：' + ((d.exception && d.exception.description) || d.text));
    });
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') problems.push('console.error：' + p.args.map((a) => a.value || a.description || '').join(' '));
    });
    cdp.on('Log.entryAdded', (p) => {
      if (p.entry && p.entry.level === 'error') problems.push('日志错误：' + p.entry.text + ' ' + (p.entry.url || ''));
    });

    const ev = async (expression) => {
      const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) {
        const d = r.exceptionDetails;
        throw new Error('页面脚本出错：' + ((d.exception && d.exception.description) || d.text));
      }
      return r.result.value;
    };
    const shot = async (name) => {
      const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const f = path.join(OUT, name + '.png');
      fs.writeFileSync(f, Buffer.from(r.data, 'base64'));
      return f;
    };
    const click = async (x, y, button) => {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: button || 'left', clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: button || 'left', clickCount: 1 });
      await sleep(60);
    };
    const key = async (code, k, vk, modifiers) => {
      const base = { code, key: k, windowsVirtualKeyCode: vk, modifiers: modifiers || 0 };
      await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown' }, base));
      await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
      await sleep(60);
    };

    const goto = async () => {
      await cdp.send('Page.navigate', { url: BASE });
      await waitFor(() => ev('window.__ready === true'), 20000, '页面就绪');
      await sleep(900);
    };

    /* ---------------- 3) 首次载入 ---------------- */
    await cdp.send('Page.navigate', { url: BASE });
    await waitFor(() => ev('window.__ready === true'), 20000, '页面就绪');
    // 新建干净的自检专用工程，避免碰用户工程或受历史存档干扰
    await ev('SBW.App.newProject(' + JSON.stringify(PROJECT) + ')');
    await waitFor(() => ev('SBW.App.editSeq === SBW.App.saveSeq'), 8000, '首次保存');
    await sleep(900);

    const boot = await ev(`(function(){
      var W = SBW.World, B = SBW.BLOCK, R = SBW.Renderer, BL = SBW.Blocks;
      return {
        three: THREE.REVISION,
        strata: [W.getBlock(0,0,0), W.getBlock(0,1,0), W.getBlock(0,2,0), W.getBlock(0,3,0), W.getBlock(0,4,0), W.getBlock(0,5,0), W.getBlock(0,6,0), W.getBlock(0,7,0)],
        neg: W.getBlock(-1000, 6, -2000),
        chunks: R.stats.chunks,
        tris: R.stats.triangles,
        ids: [B.AIR, B.BEDROCK, B.ROCK, B.DIRT, B.GRASS],
        realIds: [BL.realIdOf(B.AIR), BL.realIdOf(B.BEDROCK), BL.realIdOf(B.ROCK), BL.realIdOf(B.DIRT), BL.realIdOf(B.GRASS)],
        count: BL.count,
        hiBlock: BL.getByRealId(200008) ? BL.getByRealId(200008).name : null,
        mode: SBW.Storage.mode,
        name: SBW.Project.name
      };
    })()`);
    check('three.js 本地载入', !!boot.three, 'r' + boot.three);
    check('默认地层：Y0 地心基石 / Y1–3 岩石 / Y4–5 土块 / Y6 长草土块 / Y7 空气',
      JSON.stringify(boot.strata) === JSON.stringify([boot.ids[1], boot.ids[2], boot.ids[2], boot.ids[2], boot.ids[3], boot.ids[3], boot.ids[4], boot.ids[0]]),
      boot.strata);
    check('负坐标同样成立（-1000, 6, -2000 为长草土块）', boot.neg === boot.ids[4], boot.neg);
    check('固定官方迷你世界方块目录（共 888 种，地层真实 ID 0/1/104/101/100，高段 200008=碎石路）',
      boot.count === 888 && JSON.stringify(boot.realIds) === '[0,1,104,101,100]' && boot.hiBlock === '碎石路',
      { count: boot.count, realIds: boot.realIds, hiBlock: boot.hiBlock });
    check('世界网格已生成', boot.chunks > 0 && boot.tris > 0, { chunks: boot.chunks, triangles: boot.tris });
    check('服务器模式已识别', boot.mode === 'server', boot.mode);
    check('工程名为自检工程', boot.name === PROJECT, boot.name);
    await shot('01-初始');

    /* ---------------- 4) 坐标规则 ---------------- */
    const rules = await ev(`(function(){
      var W = SBW.World, T = SBW.Tools, air = SBW.BLOCK.AIR, bed = SBW.BLOCK.BEDROCK;
      var before = W.getBlock(0,0,0);
      T.eraseCell({x:0,y:0,z:0});
      var bedrockKept = W.getBlock(0,0,0) === before;
      T.primary({x:0,y:255,z:0,nx:0,ny:1,nz:0,id:SBW.BLOCK.GRASS});
      return {
        intOk: W.isValidCell(0,7,0) && W.isValidCell(-5,7,-5),
        floatBad: !W.isValidCell(1.5,7,0),
        yHigh: !W.isValidCell(0,256,0) && W.getBlock(0,256,0) === air,
        yLow: !W.isValidCell(0,-1,0) && W.getBlock(0,-1,0) === air,
        bedrockKept: bedrockKept && before === bed
      };
    })()`);
    check('坐标必须是整数', rules.intOk && rules.floatBad, rules);
    check('Y 限制在 0–255，越界不可放置', rules.yHigh && rules.yLow);
    check('基岩层受保护，不可拆除', rules.bedrockKept);

    /* ---------------- 5) 鼠标放置 / 拆除 ---------------- */
    const center = await ev('(function(){ var p = SBW.Renderer.projectClient(0.5, 7.0, 0.5); return {x:p.x, y:p.y}; })()');
    await click(center.x, center.y, 'left');
    const placed = await ev('({ id: SBW.World.getBlock(0,7,0), want: SBW.Tools.blockId, modified: SBW.World.modified })');
    check('左键单击：在基准点 0,7,0 放置当前方块', placed.id === placed.want && placed.id !== boot.ids[0], placed);

    await click(center.x, center.y, 'right');
    const removed = await ev('({ id: SBW.World.getBlock(0,7,0), air: SBW.BLOCK.AIR })');
    check('右键单击：拆除该方块', removed.id === removed.air, removed);

    await key('KeyZ', 'z', 90, 2);   // Ctrl+Z
    const undone = await ev('SBW.World.getBlock(0,7,0)');
    check('Ctrl+Z 撤销：方块恢复', undone === placed.id, undone);
    await key('KeyY', 'y', 89, 2);   // Ctrl+Y
    const redone = await ev('SBW.World.getBlock(0,7,0)');
    check('Ctrl+Y 重做：方块再次移除', redone === removed.air, redone);

    /* ---------------- 6) 盒体（三步：起点 → 对角 → 高度） ---------------- */
    await key('KeyC', 'c', 67);
    const tool = await ev('SBW.Tools.tool');
    const pts = await ev('(function(){ var R=SBW.Renderer, a=R.projectClient(2.5,7.0,3.5), b=R.projectClient(5.5,7.0,-1.5); return {ax:a.x, ay:a.y, bx:b.x, by:b.y}; })()');
    await click(pts.ax, pts.ay, 'left');
    const anchored = await ev('JSON.stringify(SBW.Tools.boxAnchor)');
    await click(pts.bx, pts.by, 'left');
    const midway = await ev(`(function(){
      var W = SBW.World, id = SBW.Tools.blockId, n = 0;
      for (var x = 2; x <= 5; x++) for (var z = -2; z <= 3; z++) if (W.getBlock(x,7,z) === id) n++;
      return { corner: SBW.Tools.boxCorner, anchor: SBW.Tools.boxAnchor, n: n };
    })()`);
    /* 第 3 步：鼠标抬到"对角那一格上方一格"的位置，高度应落在 2 层 */
    const lift = await ev('(function(){ var c = SBW.Tools.boxCorner, p = SBW.Renderer.projectClient(c.x + 0.5, 8.5, c.z + 0.5); return { x: p.x, y: p.y }; })()');
    await click(lift.x, lift.y, 'left');
    const box = await ev(`(function(){
      var W = SBW.World, id = SBW.Tools.blockId, n7 = 0, n8 = 0, bad = 0;
      for (var x = 2; x <= 5; x++) for (var z = -2; z <= 3; z++) {
        if (W.getBlock(x,7,z) === id) n7++; else bad++;
        if (W.getBlock(x,8,z) === id) n8++; else bad++;
      }
      return { n7: n7, n8: n8, bad: bad, id: id, anchor: SBW.Tools.boxAnchor, corner: SBW.Tools.boxCorner };
    })()`);
    check('按 C 切到盒体工具', tool === 'box', tool);
    check('盒体第 1 次点击记录起点', anchored && anchored !== 'null', anchored);
    check('盒体第 2 次点击只定底面，不落地方块', !!midway.corner && !!midway.anchor && midway.n === 0, midway);
    check('盒体第 3 次点击按高度填充 4×2×6 = 48 格', box.n7 === 24 && box.n8 === 24 && box.bad === 0 && box.anchor === null && box.corner === null, box);
    await sleep(400);
    await shot('02-盒体填充');

    /* ---------------- 6b) 盒体拆除（拆除工具的"盒体"模式，同样三步） ---------------- */
    const viewBefore = await ev('JSON.stringify(SBW.Camera.getView())');
    await ev(`(function(){
      var W = SBW.World, id = SBW.Tools.blockId, cells = [], x, y, z;
      for (x = 6; x <= 7; x++) for (y = 7; y <= 8; y++) for (z = 6; z <= 7; z++) cells.push({ x: x, y: y, z: z, id: id });
      W.apply(cells);
      SBW.Camera.snapTo(6, 8, 6);          /* 把镜头对准测试区域，保证点击落在画布内 */
      SBW.Tools.setTool('erase');
      SBW.Tools.eraseMode = 'box';
      SBW.UI.onToolChange();
    })()`);
    await sleep(600);
    const ep = await ev(`(function(){
      var R = SBW.Renderer, r = document.getElementById('gl').getBoundingClientRect();
      var a = R.projectClient(6.5, 9.0, 6.5), b = R.projectClient(7.5, 9.0, 7.5), top = R.projectClient(7.5, 8.5, 7.5);
      return { a: a, b: b, top: top, w: r.width, h: r.height };
    })()`);
    await click(ep.a.x, ep.a.y, 'left');
    await click(ep.b.x, ep.b.y, 'left');
    await click(ep.top.x, ep.top.y, 'left');
    const erased = await ev(`(function(){
      var W = SBW.World, id = SBW.Tools.blockId, top = 0, low = 0, x, z;
      for (x = 6; x <= 7; x++) for (z = 6; z <= 7; z++) {
        if (W.getBlock(x,8,z) === id) top++;
        if (W.getBlock(x,7,z) === id) low++;
      }
      return { top: top, low: low, mode: SBW.Tools.eraseMode, tool: SBW.Tools.tool, anchor: SBW.Tools.boxAnchor, corner: SBW.Tools.boxCorner };
    })()`);
    check('盒体拆除：三步框选后顶层 4 格被拆掉，下层保留',
      erased.top === 0 && erased.low === 4 && erased.mode === 'box' && erased.tool === 'erase' && !erased.anchor && !erased.corner, erased);
    await ev('SBW.Tools.eraseMode = "point"; SBW.Tools.setTool("box"); SBW.Camera.setView(' + viewBefore + ');');
    await sleep(300);
    await shot('02b-盒体拆除');

    /* ---------------- 7) 选中高段官方 ID 方块并微调外观/data ---------------- */
    const picked = await ev(`(function(){
      var BL = SBW.Blocks;
      var t = BL.getByRealId(200008);
      SBW.Tools.setBlock(t.classId);
      document.getElementById('edHex').value = '#3A7F8F';
      document.getElementById('edData').value = '3';
      document.getElementById('edApply').click();
      return { id: t.classId, realId: t.realId, name: t.name, color: t.color, data: t.realData, block: SBW.Tools.blockId };
    })()`);
    check('高段官方 ID 方块（200008 碎石路）可选中并修改外观色与 data',
      picked.realId === 200008 && picked.name === '碎石路' && picked.color === '#3A7F8F' && picked.data === 3 && picked.block === picked.id, picked);

    /* ---------------- 8) 负坐标 / 超远坐标 ---------------- */
    const far = await ev(`(function(){
      var W = SBW.World, id = ${picked.id};
      W.setBlock(-5, 7, -5, id);
      W.setBlock(-20, 7, -20, id);
      W.setBlock(1000000, 7, -1000000, id);
      SBW.App.markDirty();
      var keys = Object.keys(W.serializeChunks());
      return { a: W.getBlock(-5,7,-5), b: W.getBlock(-20,7,-20), c: W.getBlock(1000000,7,-1000000), keys: keys, id: id };
    })()`);
    check('负坐标写入（区块 -1,-1 与 -2,-2）', far.a === far.id && far.b === far.id && far.keys.indexOf('-1,-1') >= 0 && far.keys.indexOf('-2,-2') >= 0, far.keys);
    check('超远坐标写入（1000000, 7, -1000000）', far.c === far.id && far.keys.indexOf('62500,-62500') >= 0);

    /* ---------------- 9) v3 自动保存与备份目录 ---------------- */
    await waitFor(() => ev('SBW.App.editSeq === SBW.App.saveSeq && SBW.App.saveSeq > 0'), 8000, '自动保存');
    const file = path.join(ROOT, 'saves', PROJECT + '.sandbox.json');
    const doc = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
    check('编辑后自动写入 saves/自检工程.sandbox.json（v3 长方体压缩格式）',
      !!doc && doc.format === 'sandbox-workbench' && doc.version === 3 && doc.name === PROJECT &&
      !fs.existsSync(path.join(ROOT, 'saves', PROJECT + '.sandbox.bak')),
      doc ? { bytes: fs.statSync(file).size, savedAt: doc.savedAt, meta: doc.meta } : '文件不存在');
    check('v3 文件直接以官方真实 ID 调色板 + 3D 长方体区块保存（零内部槽位泄漏）',
      !!doc && Array.isArray(doc.palette) && doc.palette.includes(200008) &&
      Array.isArray(doc.blockOverrides) && doc.blockOverrides.length === 1 &&
      Array.isArray(doc.chunks['0,0']) && Array.isArray(doc.chunks['-1,-1']) && doc.meta && doc.meta.modified === 55,
      doc ? { palette: doc.palette, overrides: doc.blockOverrides.length, chunks: Object.keys(doc.chunks), meta: doc.meta } : null);
    const beforeReload = await ev('({ modified: SBW.World.modified, color: SBW.Blocks.getByRealId(200008).color, data: SBW.Blocks.getByRealId(200008).realData, state: SBW.UI.saveText })');
    check('保存状态显示"已保存"', /已保存/.test(beforeReload.state), beforeReload.state);

    /* ---------------- 10) 刷新恢复 ---------------- */
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitFor(() => ev('window.__ready === true'), 20000, '刷新后页面就绪');
    await sleep(900);
    const after = await ev(`(function(){
      var W = SBW.World, t = SBW.Blocks.getByRealId(200008);
      return {
        box: W.getBlock(2,7,3), neg: W.getBlock(-5,7,-5), far: W.getBlock(1000000,7,-1000000),
        modified: W.modified,
        hiColor: t ? t.color : null, hiData: t ? t.realData : null,
        name: SBW.Project.name, chunks: SBW.Renderer.stats.chunks
      };
    })()`);
    check('刷新后盒体仍在', after.box === box.id, after.box);
    check('刷新后负坐标 / 超远坐标高段 ID 方块仍在', after.neg === far.id && after.far === far.id);
    check('刷新后改动格数一致', after.modified === beforeReload.modified, { before: beforeReload.modified, after: after.modified });
    check('刷新后外观微调与 data 仍在', after.hiColor === '#3A7F8F' && after.hiData === 3, { color: after.hiColor, data: after.hiData });
    check('刷新后仍是同一工程', after.name === PROJECT, after.name);
    await shot('03-刷新后');

    /* ---------------- 11) 导出 / 校验 ---------------- */
    const exported = await ev('JSON.stringify(SBW.Project.serialize())');
    const parsed = JSON.parse(exported);
    const valid = await ev('SBW.Project.validate(' + exported + ')');
    const round = await ev(`(function(){
      var d = ${exported};
      var sm = {};
      d.palette.forEach(function(spec, i){ sm[i + 1] = SBW.Blocks.resolveSpec(spec); });
      var dec = SBW.World.decodeChunkBoxes(d.chunks['0,0'], sm, SBW.Blocks.known);
      return { ok: !!dec, mod: dec ? dec.modCount : 0, keys: Object.keys(d.chunks).length };
    })()`);
    check('导出文档通过结构校验（v3）', valid === null && parsed.format === 'sandbox-workbench' && parsed.version === 3, valid);
    check('v3 长方体区块编码可逆（解码后改动格数一致）', round.ok && round.mod > 0, round);

    const bad = await ev('SBW.Project.validate({format:"x"})');
    check('非法文档被拒绝', typeof bad === 'string' && bad.length > 0, bad);

    /* ---------------- 12) 纯净 .lua 导出 · 单文件/基数分卷 · 原生/667 双模式 ---------------- */
    const mapStatus0 = await ev('SBW.Exporter.mappingStatus()');
    check('初始即全部就绪：888 / 888 种官方方块全部自带固定真实 ID，无需手动映射',
      mapStatus0.mapped === 888 && mapStatus0.total === 888 && mapStatus0.missing.length === 0, mapStatus0);

    const exp = await ev(`(function(){
      var r = SBW.Exporter.generate({ project: ${JSON.stringify(PROJECT)}, tile: 64 });
      if (!r.ok) return { ok: false, error: r.error };
      var names = r.files.map(function (f) { return f.name; });
      var single = r.files[0] ? r.files[0].content : '';
      var recs = single.match(/F,\\d+,\\d+,\\d+,\\d+,\\d+,\\d+,\\d+;/g) || [];
      var vol = 0, neg = 0, bad = 0;
      recs.forEach(function (s) {
        var p = s.slice(2, -1).split(',').map(Number);
        if (p.some(function (v) { return !(v >= 0); })) neg++;
        if (p[3] < 1 || p[4] < 1 || p[5] < 1) bad++;
        vol += p[3] * p[4] * p[5];
      });
      var rColor = SBW.Exporter.generate({ project: ${JSON.stringify(PROJECT)}, buildMode: 'color667' });
      var rSplit1 = SBW.Exporter.generate({ project: ${JSON.stringify(PROJECT)}, fileMode: 'split', splitThreshold: 5000 });
      var rSplitN = SBW.Exporter.generate({ project: ${JSON.stringify(PROJECT)}, fileMode: 'split', splitThreshold: 2 });
      var rMaster = SBW.Exporter.generate({ project: ${JSON.stringify(PROJECT)}, fileMode: 'master' });
      var rData   = SBW.Exporter.generate({ project: ${JSON.stringify(PROJECT)}, fileMode: 'data', splitThreshold: 5000 });
      var headerLines = single.split('\\n').slice(0, 21);
      var headerAllComment = headerLines.every(function (ln) { return /^--/.test(ln); });
      return {
        ok: true,
        headerAllComment: headerAllComment,
        names: names,
        allLuaOnly: names.every(function (n) { return /\\.lua$/i.test(n); }),
        recs: recs.length,
        vol: vol,
        neg: neg,
        bad: bad,
        tiles: (single.match(/\\{ ox=/g) || []).length,
        tilesReport: r.report.tiles.length,
        oxNeg: /ox=-\\d+/.test(single),
        hasReal100: single.indexOf(',100;') >= 0,
        hasReal200008: single.indexOf(',200008;') >= 0,
        hasHex200008: single.indexOf('[200008] = "0x3A7F8F"') >= 0 && single.indexOf('HEX_PREFIX      = "0x"') >= 0,
        hasData200008: single.indexOf('[200008] = 3') >= 0,
        defaultNative: single.indexOf('USE_COLOR_BLOCK = false') >= 0,
        colorModeTrue: rColor.ok && rColor.files[0].content.indexOf('USE_COLOR_BLOCK = true') >= 0,
        split1Names: rSplit1.ok ? rSplit1.files.map(function (f) { return f.name; }) : [],
        splitNNames: rSplitN.ok ? rSplitN.files.map(function (f) { return f.name; }) : [],
        splitNMaxRecs: rSplitN.ok ? Math.max.apply(null, rSplitN.report.dataBatches.map(function (b) { return b.rects; })) : -1,
        masterNames: rMaster.ok ? rMaster.files.map(function (f) { return f.name; }) : [],
        dataNames: rData.ok ? rData.files.map(function (f) { return f.name; }) : [],
        cells: r.report.cells,
        rects: r.report.rects,
        verify: r.report.verify.ok,
        oy: r.report.oy,
        y0: r.report.range.y0,
        usedTypes: r.report.usedTypes.length,
        luaApi: single.indexOf('Block:setBlockAll') >= 0 &&
               single.indexOf('Block:replaceBlock(colorId') >= 0 &&
               single.indexOf('COLOR_BLOCK_ID  = 667') >= 0 &&
               single.indexOf('cmd == "原生建图"') >= 0 &&
               single.indexOf('cmd == "色块建图"') >= 0 &&
               single.indexOf('cmd == "切材质"') >= 0 &&
               single.indexOf('cmd == "测色"') >= 0 &&
               single.indexOf('[=[Player.UseItem]=]') >= 0 &&
               single.indexOf('[=[Player.NewInputContent]=]') >= 0
      };
    })()`);
    check('默认单文件模式：仅导出 1 个纯净 .lua 脚本，头部注释完整，无额外报告/CSV 附件',
      exp.ok && exp.headerAllComment && exp.names.length === 1 && exp.names[0] === PROJECT + '_建图.lua' && exp.allLuaOnly,
      { names: exp.names, headerAllComment: exp.headerAllComment });
    check('Lua 脚本直接写入官方真实 ID、自定义 667 色值与 data 参数（100、200008）',
      exp.ok && exp.hasReal100 && exp.hasReal200008 && exp.hasHex200008 && exp.hasData200008,
      { hasReal100: exp.hasReal100, hasReal200008: exp.hasReal200008, hasHex200008: exp.hasHex200008, hasData200008: exp.hasData200008 });
    check('双建造模式：原生方块默认 false，切 667 颜色模式为 true，同脚本内置双向聊天命令',
      exp.ok && exp.defaultNative && exp.colorModeTrue && exp.luaApi,
      { defaultNative: exp.defaultNative, colorModeTrue: exp.colorModeTrue, luaApi: exp.luaApi });
    check('主控+数据模式（未超基数 5000 条）：合并为 00_主控_建图.lua + 01_数据.lua 共 2 文件',
      exp.ok && exp.split1Names.length === 2 && exp.split1Names[0] === '00_主控_建图.lua' && exp.split1Names[1] === '01_数据.lua',
      exp.split1Names);
    check('主控+数据模式（超出基数 2 条/卷）：自动续拆为多个数据卷且每卷 ≤ 基数',
      exp.ok && exp.splitNNames.length >= 3 && exp.splitNNames[0] === '00_主控_建图.lua' && exp.splitNMaxRecs <= 2,
      { names: exp.splitNNames, maxRecs: exp.splitNMaxRecs });
    check('支持单独导出「仅主控」或「仅数据」文件',
      exp.ok && exp.masterNames.length === 1 && exp.masterNames[0] === '00_主控_建图.lua' &&
      exp.dataNames.length === 1 && exp.dataNames[0] === '01_数据.lua',
      { master: exp.masterNames, data: exp.dataNames });
    check('长方体记录全部非负、尺寸 ≥ 1', exp.ok && exp.neg === 0 && exp.bad === 0, exp.ok ? { neg: exp.neg, bad: exp.bad } : null);
    check('长方体展开体积 = 方块数（守恒）', exp.ok && exp.vol === exp.cells && exp.cells > 0, exp.ok ? { vol: exp.vol, cells: exp.cells } : null);
    check('逐卷反向展开校验通过', exp.ok && exp.verify === true);
    check('负坐标分块的 ox / oz 为负，但记录内坐标仍非负', exp.ok && exp.oxNeg === true);
    check('记录 Y 偏移 OY = 导出最低 Y − 基准点高度（y=7 的方块正好落在基准点高度）',
      exp.ok && exp.oy === exp.y0 - 7, exp.ok ? { oy: exp.oy, y0: exp.y0 } : null);

    const full = await ev(`(function(){
      var r = SBW.Exporter.generate({
        project: ${JSON.stringify(PROJECT)}, scope: 'full', range: 'manual',
        x0: 0, x1: 3, z0: 0, z1: 3, yRange: 'manual', yMin: 0, yMax: 255
      });
      return { ok: r.ok, error: r.error, cells: r.report ? r.report.cells : -1, verify: r.report ? r.report.verify.ok : false };
    })()`);
    /* 4×4 列：8 列只到草块（Y0–6 共 7 格），8 列上面压着两层盒体（Y0–8 共 9 格）→ 8×7 + 8×9 = 128 */
    check('「完整矩形」模式：4×4 列从 Y0 填到地表，共 128 格，校验通过',
      full.ok && full.verify && full.cells === 128, full);

    const wrote = await ev(`(function(){
      var r = SBW.Exporter.generate({ project: ${JSON.stringify(PROJECT)} });
      if (!r.ok) return { ok: false, error: r.error };
      return SBW.Storage.writeExport(${JSON.stringify(PROJECT)}, r.files).then(function (res) {
        return { ok: true, mode: res.mode, dir: res.dir, n: (res.files || []).length };
      });
    })()`);
    const exportDir = wrote && wrote.dir ? wrote.dir : null;
    const diskFiles = exportDir && fs.existsSync(exportDir) ? fs.readdirSync(exportDir) : [];
    const exportOk = diskFiles.length === 1 && diskFiles[0] === PROJECT + '_建图.lua';
    check('服务器模式：导出目录仅落盘 1 个 .lua 脚本，无冗余分析报告文件', wrote.ok && wrote.mode === 'server' && exportOk,
      { mode: wrote.mode, dir: exportDir, diskFiles: diskFiles });
    check('导出目录在自检指定的临时位置（不污染工程目录）',
      !!exportDir && path.resolve(exportDir).indexOf(path.resolve(EXPORTS_DIR)) === 0, exportDir);

    const uiExp = await ev(`(function(){
      document.querySelector('#tabs button[data-tab="export"]').click();
      var paneOn = document.getElementById('tab-export').classList.contains('on');
      var mp = document.getElementById('mpStatus').textContent;
      var splitHidSingle = document.getElementById('exSplitWrap').style.display === 'none';
      document.querySelector('#exFileModeSeg button[data-v="split"]').click();
      var splitShow = document.getElementById('exSplitWrap').style.display !== 'none';
      var outSplit = document.getElementById('exOut').textContent;
      document.querySelector('#exBuildModeSeg button[data-v="color667"]').click();
      var outColor = document.getElementById('exOut').textContent;
      document.querySelector('#exBuildModeSeg button[data-v="native"]').click();
      document.querySelector('#exFileModeSeg button[data-v="single"]').click();
      var outSingle = document.getElementById('exOut').textContent;
      var hasUsageCard = document.querySelectorAll('#exOut .ex-brow').length >= 2;
      var hasCmdCard = document.querySelectorAll('#exOut .ex-cmd').length >= 6;
      return {
        paneOn: paneOn, mp: mp, splitHidSingle: splitHidSingle, splitShow: splitShow,
        outSplit: outSplit, outColor: outColor, outSingle: outSingle,
        hasUsageCard: hasUsageCard, hasCmdCard: hasCmdCard
      };
    })()`);
    check('「导出」页支持原生/667建造切换、单文件/基数分卷联动与内置可视化分析报告',
      uiExp.paneOn && /888/.test(uiExp.mp) && uiExp.splitHidSingle && uiExp.splitShow &&
      /00_主控_建图\.lua/.test(uiExp.outSplit) && /01_数据\.lua/.test(uiExp.outSplit) &&
      /667 颜色方块/.test(uiExp.outColor) &&
      /校验：通过/.test(uiExp.outSingle) && /方块用量分析/.test(uiExp.outSingle) &&
      uiExp.hasUsageCard && uiExp.hasCmdCard,
      { paneOn: uiExp.paneOn, splitHidSingle: uiExp.splitHidSingle, splitShow: uiExp.splitShow, hasUsageCard: uiExp.hasUsageCard, hasCmdCard: uiExp.hasCmdCard });
    await sleep(300);
    await shot('04-导出页');

    const uiCat = await ev(`(function(){
      document.querySelector('#tabs button[data-tab="blocks"]').click();
      var pills = document.querySelectorAll('#blkCats .cat-pill').length;
      document.querySelector('#blkCats .cat-pill[data-cat="建材"]').click();
      var cntText = document.getElementById('blkTotalCnt').textContent;
      document.querySelector('#blkCats .cat-pill[data-cat="all"]').click();
      var b422 = SBW.Blocks.getByRealId(422);
      SBW.Tools.setBlock(b422.classId);
      document.getElementById('edData').value = '2';
      document.getElementById('edApply').click();
      var edId = document.getElementById('edRealId').textContent;
      return { pills: pills, cntText: cntText, edId: edId, realData: b422.realData };
    })()`);
    check('「方块」页支持 8 分类筛选，显示固定真实 ID 并可调 data',
      uiCat.pills === 9 && /^358\//.test(uiCat.cntText) && uiCat.edId === '422' && uiCat.realData === 2, uiCat);

    /* ---------------- 13) Photoshop 风格专业外壳 ---------------- */
    const shell = await ev(`(function(){
      function has(id){ return !!document.getElementById(id); }
      var cv = document.getElementById('gl').getBoundingClientRect();
      var pn = document.getElementById('panel').getBoundingClientRect();
      var tb = document.getElementById('toolbox').getBoundingClientRect();
      return {
        menu: has('menubar'), tbar: has('tbar'), toolbox: has('toolbox'), nav: has('nav'), viewbar: has('viewbar'),
        dock: has('dock'), status: has('statusbar'), panel: has('panel'), hotbar: has('hotbar'),
        optCtx: has('optContext'), optActive: has('optActiveTool'),
        toolBtns: document.querySelectorAll('#toolboxTools button[data-tool]').length,
        menus: document.querySelectorAll('#menubar .mb').length,
        navBtns: document.querySelectorAll('#nav button').length,
        cvW: Math.round(cv.width), cvH: Math.round(cv.height),
        cvLeft: Math.round(cv.left), cvTop: Math.round(cv.top),
        overlapPanel: cv.right > pn.left + 1,
        overlapToolbox: cv.left < tb.right - 1
      };
    })()`);
    check('专业外壳：菜单栏 / 工具属性栏 / 工具箱 / 导航盘 / 视图条 / 右侧面板 / 输出抽屉 / 状态栏齐全',
      shell.menu && shell.tbar && shell.toolbox && shell.nav && shell.viewbar && shell.dock && shell.status && shell.panel && shell.hotbar && shell.optCtx, shell);
    check('左侧工具箱列出全部 10 个工具且不与顶栏重复', shell.toolBtns === 10 && shell.optActive, { toolbox: shell.toolBtns, optActive: shell.optActive });
    check('菜单栏有 8 个顶级菜单，导航盘按钮齐全', shell.menus === 8 && shell.navBtns >= 12, { menus: shell.menus, nav: shell.navBtns });
    check('视口画布在工具箱与右侧面板之间，不重叠', !shell.overlapPanel && !shell.overlapToolbox && shell.cvW > 400 && shell.cvH > 300,
      { w: shell.cvW, h: shell.cvH, left: shell.cvLeft, top: shell.cvTop });

    const optBar = await ev(`(function(){
      var T = SBW.Tools, prev = T.tool;
      function vis(id){ var e = document.getElementById(id); return !!e && !e.classList.contains('hid'); }
      T.setTool('place');
      var rPlace = vis('optBrush') && !vis('optBoxMode') && !vis('optShape') && !vis('optSelect');
      T.setTool('box');
      var rBox = !vis('optBrush') && vis('optBoxMode') && vis('optBoxAct') && !vis('optShape');
      T.setTool('shape');
      var rShape = vis('optShape') && !vis('optBoxMode') && !vis('optSelect');
      T.setTool('select');
      var rSel = vis('optSelect') && !vis('optBrush') && !vis('optShape');
      T.setTool('anchor');
      var rAnchor = vis('optAnchor') && !vis('optBrush') && !vis('optSelect');
      T.setTool(prev);
      return { rPlace: rPlace, rBox: rBox, rShape: rShape, rSel: rSel, rAnchor: rAnchor };
    })()`);
    check('顶部工具属性栏（Options Bar）随选中工具动态切换对应选项',
      optBar.rPlace && optBar.rBox && optBar.rShape && optBar.rSel && optBar.rAnchor, optBar);

    const railCollapse = await ev(`(function(){
      var w0 = Math.round(document.getElementById('gl').getBoundingClientRect().width);
      document.getElementById('panelCollapseBtn').click();
      var collapsed = document.body.classList.contains('panel-collapsed');
      var w1 = Math.round(document.getElementById('gl').getBoundingClientRect().width);
      document.querySelector('#tabs button[data-tab="blocks"]').click();
      var back = !document.body.classList.contains('panel-collapsed');
      return { collapsed: collapsed, w0: w0, w1: w1, back: back };
    })()`);
    check('右侧 Photoshop 面板图标栏支持折叠 / 点击页签自动展开',
      railCollapse.collapsed && railCollapse.w1 > railCollapse.w0 && railCollapse.back, railCollapse);

    const menu = await ev(`(function(){
      var b = document.querySelector('#menubar .mb[data-menu="1"]');
      b.click();
      var drop = document.getElementById('menuDrop');
      var open = !drop.classList.contains('hid');
      var n = drop.querySelectorAll('.mi').length;
      var first = drop.querySelector('.mi') ? drop.querySelector('.mi').textContent : '';
      SBW.UI._openMenu(-1);
      return { open: open, n: n, first: first, closed: drop.classList.contains('hid') };
    })()`);
    check('点击菜单能展开下拉项，关闭后收起', menu.open && menu.n >= 4 && menu.closed, menu);

    const win = await ev(`(function(){
      SBW.UI.run('win.toolbox');
      var off = document.body.classList.contains('no-tbx');
      var w = Math.round(document.getElementById('gl').getBoundingClientRect().width);
      SBW.UI.run('win.toolbox');
      return { off: off, w: w, back: !document.body.classList.contains('no-tbx') };
    })()`);
    check('「窗口」命令可隐藏 / 恢复工具箱', win.off && win.back && win.w > shell.cvW, win);

    const nav = await ev(`(function(){
      var c = SBW.Camera, t0 = c.gTheta;
      SBW.UI.run('nav.rotR');
      var d = c.gTheta - t0;
      SBW.UI.run('view.top');
      var top = c.gPhi;
      SBW.UI.run('view.iso');
      var iso = c.gPhi;
      SBW.UI.run('view.persp');
      return { d: d, top: top, iso: iso };
    })()`);
    check('导航与视图预设：右转 90°、顶视、等轴测', Math.abs(nav.d - Math.PI / 2) < 1e-6 && nav.top > 1.5 && Math.abs(nav.iso - 0.9553) < 0.01, nav);

    const dock = await ev(`(function(){
      var rows = document.querySelectorAll('#dock-log .lg').length;
      document.querySelector('#dockTabs button[data-dock="stat"]').click();
      var on = document.getElementById('dock-stat').classList.contains('on');
      document.querySelector('#dockTabs button[data-dock="log"]').click();
      return { rows: rows, on: on };
    })()`);
    check('输出面板：有日志行，统计页可切换', dock.rows > 0 && dock.on, dock);
    await sleep(300);
    await shot('05-专业外壳');

    const toolsPane = await ev(`(function(){
      document.querySelector('#tabs button[data-tab="tools"]').click();
      var shapes = document.querySelectorAll('#shapeSeg button').length;
      var pats = document.querySelectorAll('#patternSeg button').length;
      var opts = document.querySelectorAll('#tab-tools [data-cmd]').length;
      return { shapes: shapes, pats: pats, opts: opts, on: document.getElementById('tab-tools').classList.contains('on') };
    })()`);
    check('「工具」页：造型 8 种、图案 4 种、选区 / 阵列 / 测量按钮齐全',
      toolsPane.on && toolsPane.shapes === 8 && toolsPane.pats === 4 && toolsPane.opts >= 12, toolsPane);
    await sleep(300);
    await shot('05b-工具页');
    await ev('document.querySelector(\'#tabs button[data-tab="blocks"]\').click()');

    /* ---------------- 14) 搭建工具 ---------------- */
    const shape = await ev(`(function(){
      var T = SBW.Tools, W = SBW.World, id = T.blockId;
      T.shape = 'cylinder'; T.shapeAxis = 'y'; T.shapeHollow = false; T.pattern = 'none'; T.boxAction = 'fill';
      T._runShape({x:20,y:7,z:20},{x:24,y:9,z:24});
      var n = 0, x, y, z;
      for (x = 20; x <= 24; x++) for (y = 7; y <= 9; y++) for (z = 20; z <= 24; z++) if (W.getBlock(x,y,z) === id) n++;
      return { n: n, corner: W.getBlock(20,7,20), center: W.getBlock(22,8,22), id: id };
    })()`);
    check('造型工具：5×3×5 圆柱 = 63 格（四角不填）', shape.n === 63 && shape.center === shape.id && shape.corner !== shape.id, shape);

    const hollow = await ev(`(function(){
      var T = SBW.Tools, W = SBW.World, id = T.blockId;
      T.shape = 'sphere'; T.shapeHollow = true;
      T._runShape({x:30,y:20,z:30},{x:34,y:24,z:34});
      var n = 0, x, y, z;
      for (x = 30; x <= 34; x++) for (y = 20; y <= 24; y++) for (z = 30; z <= 34; z++) if (W.getBlock(x,y,z) === id) n++;
      var core = W.getBlock(32,22,32);
      T.shapeHollow = false;
      return { n: n, core: core, id: id };
    })()`);
    check('造型工具：空心球只有外壳，中心是空的', hollow.n > 0 && hollow.core !== hollow.id, hollow);

    const fill = await ev(`(function(){
      var T = SBW.Tools, W = SBW.World, B = SBW.BLOCK;
      var idA = B.STONE_BRICK, idB = B.BRICK, cells = [], x, z;
      for (x = 80; x <= 82; x++) for (z = 80; z <= 82; z++) cells.push({x:x, y:20, z:z, id:idA});
      W.apply(cells);
      var old = T.blockId; T.blockId = idB; T.pattern = 'none';
      T._floodFill({x:81, y:20, z:81, nx:0, ny:1, nz:0, id:idA});
      var n = 0;
      for (x = 80; x <= 82; x++) for (z = 80; z <= 82; z++) if (W.getBlock(x,20,z) === idB) n++;
      T.blockId = old;
      return { n: n, idA: idA, idB: idB };
    })()`);
    check('填充工具：连通区域 9 格全部换掉', fill.n === 9, fill);

    const rep = await ev(`(function(){
      var T = SBW.Tools, W = SBW.World, B = SBW.BLOCK;
      T.sel = { min:{x:80,y:20,z:80}, max:{x:82,y:20,z:82} };
      var old = T.blockId; T.blockId = B.PLANKS;
      var n = T.selReplace();
      var v = W.getBlock(81,20,81);
      T.selClear(); T.blockId = old;
      return { n: n, v: v, want: B.PLANKS };
    })()`);
    check('选区替换：选区内 9 格换成当前方块', rep.n === 9 && rep.v === rep.want, rep);

    const arr = await ev(`(function(){
      var T = SBW.Tools, W = SBW.World, B = SBW.BLOCK;
      T.sel = { min:{x:80,y:20,z:80}, max:{x:82,y:20,z:82} };
      var n = T.selArray('x', 2, 0);
      var ok = W.getBlock(83,20,80) === B.PLANKS && W.getBlock(86,20,80) === B.PLANKS;
      T.selClear();
      return { n: n, ok: ok };
    })()`);
    check('阵列：沿 X 再复制 2 份', arr.n === 18 && arr.ok, arr);

    const move = await ev(`(function(){
      var T = SBW.Tools, W = SBW.World, B = SBW.BLOCK, air = B.AIR;
      var id = T.blockId;
      W.apply([{x:40,y:7,z:40,id:id},{x:41,y:7,z:40,id:id}]);
      T.sel = { min:{x:40,y:7,z:40}, max:{x:41,y:7,z:40} };
      var n = T.selShift(1, 0, 0);
      var after = [W.getBlock(40,7,40), W.getBlock(41,7,40), W.getBlock(42,7,40)];
      SBW.History.undo();
      var undone = [W.getBlock(40,7,40), W.getBlock(41,7,40), W.getBlock(42,7,40)];
      T.selClear();
      return { n: n, after: after, undone: undone, id: id, air: air };
    })()`);
    check('移动选区：源与目标重叠时，一次撤销能完整还原',
      move.after[0] === move.air && move.after[1] === move.id && move.after[2] === move.id &&
      move.undone[0] === move.id && move.undone[1] === move.id && move.undone[2] === move.air, move);

    const clip = await ev(`(function(){
      var T = SBW.Tools, W = SBW.World, id = T.blockId, air = SBW.BLOCK.AIR;
      T.sel = { min:{x:20,y:7,z:20}, max:{x:22,y:7,z:22} };
      var n = T.selCopy();
      var pasted = T.pasteAt({x:60, y:6, z:60, nx:0, ny:1, nz:0, id:0});
      var got = 0, x, z;
      for (x = 60; x <= 62; x++) for (z = 60; z <= 62; z++) if (W.getBlock(x,7,z) === id) got++;
      var corner = W.getBlock(60,7,60), mid = W.getBlock(61,7,61);
      var sx = T.clip.sx, sz = T.clip.sz;
      T.clipRotate();
      var rot = T.clip.sx + 'x' + T.clip.sz;
      T.selClear(); T.clip = null; T.pasting = false;
      return { n: n, pasted: pasted, got: got, corner: corner, mid: mid, id: id, air: air, before: sx + 'x' + sz, after: rot };
    })()`);
    check('选区复制 / 粘贴 / 旋转 90°',
      clip.n > 0 && clip.pasted === clip.n && clip.got === clip.n && clip.mid === clip.id &&
      clip.corner === clip.air && clip.before === clip.after, clip);

    const brush = await ev(`(function(){
      var T = SBW.Tools, W = SBW.World, B = SBW.BLOCK;
      T.tool = 'place'; T.brush = 3; T.pattern = 'none';
      var old = T.blockId; T.blockId = B.LOG;
      T.primary({x:100, y:6, z:100, nx:0, ny:1, nz:0, id:B.GRASS});
      var n = 0, x, z;
      for (x = 99; x <= 101; x++) for (z = 99; z <= 101; z++) if (W.getBlock(x,7,z) === B.LOG) n++;
      T.brush = 1; T.blockId = old;
      return { n: n };
    })()`);
    check('笔刷 3×3：一次点击铺 9 格', brush.n === 9, brush);

    const pat = await ev(`(function(){
      var T = SBW.Tools, W = SBW.World, B = SBW.BLOCK;
      T.tool = 'place'; T.brush = 3; T.pattern = 'checker';
      T.blockId = B.BRICK; T.blockId2 = B.PLASTER;
      T.primary({x:120, y:6, z:120, nx:0, ny:1, nz:0, id:B.GRASS});
      var a = W.getBlock(120,7,120), b = W.getBlock(121,7,120);
      T.pattern = 'none'; T.brush = 1;
      return { a: a, b: b, brick: B.BRICK, plaster: B.PLASTER };
    })()`);
    check('图案：棋盘格交替使用两种方块', pat.a === pat.plaster && pat.b === pat.brick, pat);

    const undoAll = await ev(`(function(){
      var H = SBW.History;
      var before = H.undoStack.length;
      SBW.UI.undo();
      return { before: before, after: H.undoStack.length };
    })()`);
    check('撤销栈可用（新工具的每一步都能撤销）', undoAll.before > 0 && undoAll.after === undoAll.before - 1, undoAll);
    await sleep(400);
    await shot('06-搭建工具');

    /* ---------------- 16) 搭建辅助 / 历史记录 / 蓝图 / 快捷键 / 四视图 ---------------- */

    // 16.1 上手引导
    const guideOn = await ev('!document.getElementById("guide").classList.contains("hid")');
    await ev('document.getElementById("guideClose").click()');
    const guideOff = await ev('document.getElementById("guide").classList.contains("hid")');
    check('首次打开显示上手引导，可关闭', guideOn === true && guideOff === true, { on: guideOn, off: guideOff });

    // 16.2 确认物理效果与液体流动已彻底移除
    const noPhys = await ev(`(function(){
      return {
        noModule: !window.SBW.Physics,
        noConfig: !SBW.CONFIG.PHYSICS,
        noGravityArr: !SBW.Blocks.isGravity,
        noLiquidArr: !SBW.Blocks.isLiquid,
        noToggleBtn: !document.getElementById('physToggle')
      };
    })()`);
    check('物理效果与液体流动已彻底删除',
      noPhys.noModule && noPhys.noConfig && noPhys.noGravityArr && noPhys.noLiquidArr && noPhys.noToggleBtn, noPhys);

    // 16.3 Photoshop 历史记录面板与直跳
    const histTest = await ev(`(function(){
      document.querySelector('#tabs button[data-tab="history"]').click();
      var on = document.getElementById('tab-history').classList.contains('on');
      var rows = document.querySelectorAll('#historyList .hrow').length;
      var before = SBW.History.undoStack.length;
      SBW.History.jumpTo(Math.max(0, before - 2));
      var jumped = SBW.History.undoStack.length;
      SBW.History.jumpTo(before);
      var restored = SBW.History.undoStack.length;
      document.querySelector('#tabs button[data-tab="blocks"]').click();
      return { on: on, rows: rows, before: before, jumped: jumped, restored: restored };
    })()`);
    check('Photoshop 历史记录面板：可打开、展示步骤并点击直跳回溯/前进',
      histTest.on && histTest.rows >= 2 && histTest.jumped === Math.max(0, histTest.before - 2) && histTest.restored === histTest.before, histTest);

    // 16.4 选区蓝图导出 / 导入 + 粘贴中按 R 旋转
    const bpTest = await ev(`(function(){
      var T = SBW.Tools, W = SBW.World, B = SBW.BLOCK;
      W.apply([{ x: 140, y: 7, z: 140, id: B.BRICK }, { x: 141, y: 7, z: 140, id: B.GOLD || B.PLANKS }]);
      T.sel = { min: { x: 140, y: 7, z: 140 }, max: { x: 141, y: 7, z: 140 } };
      var bp = T.exportBlueprint('测试蓝图');
      T.selClear();
      var imp = T.importBlueprint(bp);
      var beforeRot = T.clip.sx + 'x' + T.clip.sz;
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyR', key: 'r' }));
      var afterRot = T.clip.sx + 'x' + T.clip.sz;
      var stillPasting = T.pasting && T.tool === 'select';
      T.cancel(); T.clip = null;
      return { ok: bp && bp.format === 'sandbox-blueprint', count: imp.count, beforeRot: beforeRot, afterRot: afterRot, stillPasting: stillPasting };
    })()`);
    check('选区蓝图导出/导入与粘贴预览时按 R 原地旋转 90°',
      bpTest.ok && bpTest.count === 2 && bpTest.beforeRot === '2x1' && bpTest.afterRot === '1x2' && bpTest.stillPasting, bpTest);

    // 16.5 Tab 折叠侧栏 + Shift+X 交换主/副材质
    const shortTest = await ev(`(function(){
      var a0 = SBW.Tools.blockId, b0 = SBW.Tools.blockId2;
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX', key: 'X', shiftKey: true }));
      var swapped = SBW.Tools.blockId === b0 && SBW.Tools.blockId2 === a0;
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX', key: 'X', shiftKey: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab', key: 'Tab' }));
      var col = document.body.classList.contains('panel-collapsed');
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Tab', key: 'Tab' }));
      var exp = !document.body.classList.contains('panel-collapsed');
      return { swapped: swapped, col: col, exp: exp };
    })()`);
    check('快捷键：Tab 折叠/展开右侧栏，Shift+X 交换主/副材质',
      shortTest.swapped && shortTest.col && shortTest.exp, shortTest);

    // 16.6 对称搭建
    const mir = await ev(`(function(){
      var T = SBW.Tools, W = SBW.World, B = SBW.BLOCK;
      var old = T.blockId; T.blockId = B.BRICK;
      T.setMirror(true, false, 0, 0);
      T.tool = 'place'; T.brush = 1; T.pattern = 'none';
      T.primary({ x: 5, y: 6, z: 180, nx: 0, ny: 1, nz: 0, id: B.GRASS });
      var a = W.getBlock(5,7,180), b = W.getBlock(-6,7,180);
      SBW.UI.undo();
      var ua = W.getBlock(5,7,180), ub = W.getBlock(-6,7,180);
      T.setMirror(false, false, 0, 0); T.blockId = old;
      return { a: a, b: b, ua: ua, ub: ub, brick: B.BRICK, air: B.AIR };
    })()`);
    check('对称搭建：X 轴镜像落一份，撤销时两边一起撤',
      mir.a === mir.brick && mir.b === mir.brick && mir.ua === mir.air && mir.ub === mir.air, mir);

    // 16.7 连铺（真实拖动 + 合并为单次撤销）
    const paintView = await ev('JSON.stringify(SBW.Camera.getView())');
    const histBeforePaint = await ev('SBW.History.undoStack.length');
    await ev(`(function(){
      var T = SBW.Tools, B = SBW.BLOCK;
      T.setTool('place'); T.brush = 1; T.pattern = 'none'; T.paintMode = true;
      T.blockId = B.LOG;
      SBW.Camera.snapTo(8, 7, 8);
      SBW.UI.onToolChange();
    })()`);
    await sleep(700);
    const pp = await ev('(function(){ var R = SBW.Renderer; return { a: R.projectClient(7.5,7.0,8.5), b: R.projectClient(9.5,7.0,8.5) }; })()');
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pp.a.x, y: pp.a.y });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pp.a.x, y: pp.a.y, button: 'left', clickCount: 1 });
    await sleep(80);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pp.b.x, y: pp.b.y, button: 'left', buttons: 1 });
    await sleep(80);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pp.b.x, y: pp.b.y, button: 'left', clickCount: 1 });
    await sleep(120);
    const painted = await ev(`(function(){
      var W = SBW.World, B = SBW.BLOCK, T = SBW.Tools, H = SBW.History;
      var a = W.getBlock(7,7,8) === B.LOG, b = W.getBlock(9,7,8) === B.LOG;
      var histAfter = H.undoStack.length;
      SBW.UI.undo();
      var undoAll = W.getBlock(7,7,8) === B.AIR && W.getBlock(9,7,8) === B.AIR;
      SBW.UI.redo();
      T.paintMode = false;
      SBW.Camera.setView(${paintView});
      SBW.UI.onToolChange();
      return { a: a, b: b, histBefore: ${histBeforePaint}, histAfter: histAfter, undoAll: undoAll };
    })()`);
    check('连铺：拖动连续放置，且整笔合并为单条撤销记录（一次撤销整笔）',
      painted.a && painted.b && painted.histAfter === painted.histBefore + 1 && painted.undoAll, painted);

    // 16.8 第 3 步高度微调
    const np = await ev(`(function(){
      var T = SBW.Tools, B = SBW.BLOCK;
      T.setTool('box'); T.boxMode = 'solid'; T.boxAction = 'fill'; T.brush = 1;
      T.blockId = B.CONCRETE;
      T.boxAnchor = { x: 8, y: 7, z: -6 };
      T.boxCorner = { x: 9, y: 7, z: -5 };
      T.boxHeightAdj = 0;
      return SBW.Renderer.projectClient(9.5, 7.5, -4.5);
    })()`);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: np.x, y: np.y });
    await sleep(150);
    const h0 = await ev('SBW.Tools._heightFromMouse()');
    const nudged = await ev('SBW.Tools.nudgeBoxHeight(3)');
    const h1 = await ev('SBW.Tools._heightFromMouse()');
    await click(np.x, np.y, 'left');
    const nudge = await ev(`(function(){
      var W = SBW.World, B = SBW.BLOCK, n = 0, x, y, z;
      for (x = 8; x <= 9; x++) for (y = 7; y <= 10; y++) for (z = -6; z <= -5; z++) if (W.getBlock(x,y,z) === B.CONCRETE) n++;
      return { n: n };
    })()`);
    check('定盒第 3 步：微调高度 +3 层后落成 2×4×2 = 16 格',
      nudged === true && h1 - h0 === 3 && nudge.n === 16, { h0: h0, h1: h1, n: nudge.n });

    // 16.9 命令面板
    await key('KeyK', 'k', 75, 2);
    await sleep(120);
    const palOpen = await ev('!document.getElementById("cmdPanel").classList.contains("hid")');
    await ev('(function(){ var i = document.getElementById("cmdInput"); i.value = "盒体"; i.dispatchEvent(new Event("input")); })()');
    const palCount = await ev('document.querySelectorAll("#cmdList .ci").length');
    await key('Enter', 'Enter', 13);
    await sleep(120);
    const palTool = await ev('SBW.Tools.tool');
    const palClosed = await ev('document.getElementById("cmdPanel").classList.contains("hid")');
    check('命令面板：Ctrl+K 打开、搜索「盒体」并回车执行',
      palOpen && palCount >= 1 && palTool === 'box' && palClosed, { open: palOpen, count: palCount, tool: palTool, closed: palClosed });

    // 16.10 视口右键菜单（Ctrl+右键）
    await ev('SBW.Tools.setTool("place")');
    const cp = await ev('(function(){ var r = document.getElementById("gl").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()');
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: cp.x, y: cp.y });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: cp.x, y: cp.y, button: 'right', clickCount: 1, modifiers: 2 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: cp.x, y: cp.y, button: 'right', clickCount: 1, modifiers: 2 });
    await sleep(150);
    const ctxOpen = await ev('!document.getElementById("ctxMenu").classList.contains("hid")');
    const ctxItems = await ev('document.querySelectorAll("#ctxMenu .mi").length');
    await ev(`(function(){
      var bs = document.querySelectorAll('#ctxMenu .mi');
      for (var i = 0; i < bs.length; i++) if (bs[i].textContent.indexOf('切换到「盒体」') >= 0) { bs[i].click(); break; }
    })()`);
    const ctxTool = await ev('SBW.Tools.tool');
    check('右键菜单：Ctrl+右键弹出，菜单项可执行', ctxOpen && ctxItems >= 8 && ctxTool === 'box', { open: ctxOpen, items: ctxItems, tool: ctxTool });

    // 16.11 方块搜索（支持按名称与官方真实 ID 精准检索）
    const search = await ev(`(function(){
      var i = document.getElementById('blkSearch');
      i.value = '160017';
      i.dispatchEvent(new Event('input'));
      var byId = document.querySelector('#blockList .brow');
      var idReal = byId ? byId.getAttribute('data-real') : null;
      i.value = '中式床';
      i.dispatchEvent(new Event('input'));
      var byName = document.querySelectorAll('#blockList .brow').length;
      i.value = '';
      i.dispatchEvent(new Event('input'));
      var back = document.querySelectorAll('#blockList .brow').length;
      return { idReal: idReal, byName: byName, back: back };
    })()`);
    check('方块搜索：支持按官方真实 ID（160017）与名称（中式床）精准过滤',
      search.idReal === '160017' && search.byName === 1 && search.back >= 100, search);

    // 16.12 面板区块折叠
    const sec = await ev(`(function(){
      var s = document.getElementById('assistOpts'), h = s.querySelector('h2');
      h.click();
      var closed = s.classList.contains('closed');
      h.click();
      return { closed: closed, open: !s.classList.contains('closed') };
    })()`);
    check('检查器区块可折叠 / 展开', sec.closed && sec.open, sec);

    // 16.13 四视图
    await ev('SBW.UI.run("view.quad")');
    await sleep(700);
    const quad = await ev(`(function(){
      var R = SBW.Renderer;
      return { layout: R.layout, n: R.views.length, ids: R.views.map(function (v) { return v.id; }) };
    })()`);
    check('四视图：切到 4 个视口（顶 / 前 / 侧 / 透视）',
      quad.layout === 'quad' && quad.n === 4 && quad.ids.join(',') === 'top,front,side,persp', quad);

    await ev(`(function(){
      var T = SBW.Tools, B = SBW.BLOCK;
      T.setTool('place'); T.brush = 1; T.pattern = 'none'; T.blockId = B.PLASTER;
      SBW.UI.onToolChange();
    })()`);
    const tv = await ev('(function(){ var R = SBW.Renderer; return R.projectClient(4.5, 7.0, 4.5, R.views[0]); })()');
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: tv.x, y: tv.y });
    await sleep(250);
    const hovTop = await ev('JSON.stringify(SBW.Tools.hover)');
    await click(tv.x, tv.y, 'left');
    const quadPlace = await ev('(function(){ var W = SBW.World, B = SBW.BLOCK; return W.getBlock(4,7,4) === B.PLASTER; })()');
    check('四视图：在顶视图里拾取与放置照常工作', !!hovTop && hovTop !== 'null' && quadPlace === true, { hover: hovTop, placed: quadPlace });

    await ev('SBW.UI.run("view.quad")');
    await sleep(400);
    const backSingle = await ev('SBW.Renderer.layout + ":" + SBW.Renderer.views.length');
    check('四视图：可切回单视口', backSingle === 'single:1', backSingle);
    await sleep(400);
    await shot('07-搭建辅助与四视图');

    /* ---------------- 14) AI 建模 API + 667 自定义色块 + 中世纪小城堡实景验证 ---------------- */
    const aiInfo = await (await fetch(BASE + 'api/ai/info')).json();
    const blkSearch = await (await fetch(BASE + 'api/blocks?q=' + encodeURIComponent('石砖') + '&limit=5')).json();
    const blkNear = await (await fetch(BASE + 'api/blocks?near=' + encodeURIComponent('#253B5E') + '&maxDist=35')).json();
    check('AI HTTP API 就绪：/api/ai/info 与 /api/blocks 实时检索 / 667 自动色差回退',
      aiInfo.ok && aiInfo.catalogCount === 888 &&
      blkSearch.ok && blkSearch.blocks.some((b) => b.id === 422) &&
      blkNear.ok && blkNear.match && blkNear.match.id === 667 && blkNear.match.fallback667 === true,
      { catalog: aiInfo.catalogCount, near: blkNear.match });

    const aiPlanRes = await (await fetch(BASE + 'api/ai/build', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'AI接口临时验证',
        description: 'HTTP 声明式 3D 建模自检',
        materials: { wall: 422, roof: '667:#253B5E:皇家蓝瓦顶' },
        ops: [
          { type: 'box', x0: -2, y0: 7, z0: -2, x1: 2, y1: 10, z1: 2, mat: 'wall', wallsOnly: true },
          { type: 'cone', cx: 0, y0: 11, cz: 0, rBottom: 3, rTop: 0, h: 4, mat: 'roof', hollow: true }
        ]
      })
    })).json();
    const objRes = await (await fetch(BASE + 'api/ai/voxelize-obj', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'AI_OBJ临时验证',
        mat: 501,
        targetSize: 8,
        solidFill: true,
        obj: 'v -1 0 -1\nv 1 0 -1\nv 1 0 1\nv -1 0 1\nv 0 2 0\nf 1 2 5\nf 2 3 5\nf 3 4 5\nf 4 1 5\nf 1 4 3 2\n'
      })
    })).json();
    const sumRes = await (await fetch(BASE + 'api/projects/' + encodeURIComponent('AI接口临时验证') + '/summary')).json();
    check('POST /api/ai/build 与 /api/ai/voxelize-obj 均可直接体素化落盘并查询摘要',
      aiPlanRes.ok && aiPlanRes.meta && aiPlanRes.meta.modified > 60 &&
      objRes.ok && objRes.meta && objRes.meta.modified > 40 &&
      sumRes.ok && sumRes.materials.some((m) => m.id === 422) && sumRes.materials.some((m) => m.is667 && m.color === '#253B5E'),
      { planMod: aiPlanRes.meta && aiPlanRes.meta.modified, objMod: objRes.meta && objRes.meta.modified });
    await fetch(BASE + 'api/projects/' + encodeURIComponent('AI接口临时验证'), { method: 'DELETE' });
    await fetch(BASE + 'api/projects/' + encodeURIComponent('AI_OBJ临时验证'), { method: 'DELETE' });

    /* 在工作台直接载入 AI 建造的「中世纪小城堡」并验证 3D 渲染与双模式混合导出 */
    const castleCheck = await ev(`(function(){
      return SBW.App.openProject('中世纪小城堡').then(function(){
        var r = SBW.Exporter.generate({ project: '中世纪小城堡', fileMode: 'single', buildMode: 'native' });
        var lua = r.ok && r.files[0] ? r.files[0].content : '';
        return {
          name: SBW.Project.name,
          modified: SBW.World.modified,
          c667Count: SBW.Blocks.customColorCount(),
          expOk: r.ok,
          expVerify: r.report ? r.report.verify.ok : false,
          expCells: r.report ? r.report.cells : 0,
          expFiles: r.files ? r.files.length : 0,
          hasOfficial422: lua.indexOf(',422;') >= 0,
          hasCustomC: /C,\\d+,\\d+,\\d+,\\d+,\\d+,\\d+,\\d+;/.test(lua),
          hasColorTable: lua.indexOf('"0x253B5E"') >= 0 && lua.indexOf('"0xB91C1C"') >= 0 && lua.indexOf('"0xE0B13B"') >= 0 && lua.indexOf('HEX_PREFIX      = "0x"') >= 0
        };
      });
    })()`);
    check('AI 建造的「中世纪小城堡」在工作台完整载入，并混排输出官方 ID + 667 自定义色块单文件 Lua',
      castleCheck.name === '中世纪小城堡' && castleCheck.modified > 9000 && castleCheck.c667Count === 4 &&
      castleCheck.expOk && castleCheck.expVerify && castleCheck.expFiles === 1 &&
      castleCheck.hasOfficial422 && castleCheck.hasCustomC && castleCheck.hasColorTable,
      castleCheck);

    /* 等待城堡区块网格全部构建完成并拍摄 3D 实景图与导出分析图 */
    await sleep(1400);
    await ev(`(function(){
      document.body.classList.add('panel-collapsed');
      var g = document.getElementById('guide'); if (g) g.classList.add('hid');
    })()`);
    await sleep(500);
    await shot('08-AI城堡-3D实景');
    await ev(`(function(){
      document.body.classList.remove('panel-collapsed');
      SBW.UI.showTab('export');
    })()`);
    await sleep(500);
    await shot('09-AI城堡-导出分析');

    /* ---------------- 14.5) 表层保护 / Y>6基岩可拆 / 基准点重定 (0,y,0) / 基准面地形生成 ---------------- */
    const anchorProt = await ev(`(function(){
      return SBW.App.openProject(${JSON.stringify(PROJECT)}).then(function(){
        var W = SBW.World, T = SBW.Tools, B = SBW.BLOCK, air = B.AIR, bed = B.BEDROCK, grass = B.GRASS, brick = B.STONE_BRICK;

        /* A. 默认开启表层保护：Y<=6 不可破坏；Y>6 手动放置的基岩可破坏 */
        T.setProtectSurface(true);
        var y6Before = W.getBlock(30, 6, 30);
        T.eraseCell({ x: 30, y: 6, z: 30 });
        var y6Kept = W.getBlock(30, 6, 30) === y6Before && y6Before === grass;

        var y3Before = W.getBlock(30, 3, 30);
        T.eraseCell({ x: 30, y: 3, z: 30 });
        var y3Kept = W.getBlock(30, 3, 30) === y3Before;

        /* 在 Y=7 放置基岩方块（地心基石 ID=1），应可正常拆除 */
        T.commit([{ x: 30, y: 7, z: 30, before: W.getBlock(30, 7, 30), after: bed }], '放测试基岩', { noMirror: true });
        var bedAt7Placed = W.getBlock(30, 7, 30) === bed;
        T.eraseCell({ x: 30, y: 7, z: 30 });
        var bedAt7Broken = W.getBlock(30, 7, 30) === air;

        /* B. 关闭表层保护：Y=6 与 Y=3 可破坏，但 Y=0 底层基岩依然不可破坏 */
        T.setProtectSurface(false);
        T.eraseCell({ x: 30, y: 6, z: 30 });
        var y6Broken = W.getBlock(30, 6, 30) === air;
        T.eraseCell({ x: 30, y: 3, z: 30 });
        var y3Broken = W.getBlock(30, 3, 30) === air;
        T.eraseCell({ x: 30, y: 0, z: 30 });
        var y0StillKept = W.getBlock(30, 0, 30) === bed;
        T.setProtectSurface(true);

        /* C. 重定基准点：把 (15, 10, -8) 设为新基准点 → 对齐为 (0, 10, 0) */
        T.commit([{ x: 15, y: 10, z: -8, before: W.getBlock(15, 10, -8), after: brick }], '放基准标记', { noMirror: true });
        T.setOriginAt(15, 10, -8);
        var originAfter = { x: W.origin.x, y: W.origin.y, z: W.origin.z };
        var shiftedBlockAtOrigin = W.getBlock(0, 10, 0) === brick;
        var oldSpotCleared = W.getBlock(15, 10, -8) === air;

        /* D. 从基准平面 (Y=10，含 Y=10) 及以上生成丘陵地形，且不触碰 Y<10 */
        T.setTool('anchor');
        var belowBefore = W.getBlock(0, 9, 0);
        var terrCount = T.generateTerrain({ style: 'hills', radius: 6, height: 5, seed: 77 });
        var hasOnPlane = W.getBlock(0, 10, 0) !== air;
        var belowUntouched = W.getBlock(0, 9, 0) === belowBefore;

        /* E. 导出「基准以上」仅导出 Y >= 10 */
        var rAnc = SBW.Exporter.generate({ project: '基准验证', yRange: 'anchor' });
        var expMinY = rAnc.ok ? rAnc.report.range.y0 : -1;

        return {
          y6Kept: y6Kept, y3Kept: y3Kept,
          bedAt7Placed: bedAt7Placed, bedAt7Broken: bedAt7Broken,
          y6Broken: y6Broken, y3Broken: y3Broken, y0StillKept: y0StillKept,
          originAfter: originAfter, shiftedBlockAtOrigin: shiftedBlockAtOrigin, oldSpotCleared: oldSpotCleared,
          terrCount: terrCount, hasOnPlane: hasOnPlane, belowUntouched: belowUntouched,
          expOk: rAnc.ok, expMinY: expMinY
        };
      });
    })()`);
    check('表层保护默认锁定 Y ≤ 6，而 Y > 6 手动放置的基岩块可正常破坏',
      anchorProt.y6Kept && anchorProt.y3Kept && anchorProt.bedAt7Placed && anchorProt.bedAt7Broken,
      { y6Kept: anchorProt.y6Kept, y3Kept: anchorProt.y3Kept, bedAt7Placed: anchorProt.bedAt7Placed, bedAt7Broken: anchorProt.bedAt7Broken });
    check('关闭表层保护后 Y=1..6 可破坏，但 Y=0 底层基岩始终不可破坏',
      anchorProt.y6Broken && anchorProt.y3Broken && anchorProt.y0StillKept,
      { y6Broken: anchorProt.y6Broken, y3Broken: anchorProt.y3Broken, y0StillKept: anchorProt.y0StillKept });
    check('基准点工具可将任意点 (15,10,-8) 重定位为新原点 (0,10,0)，所有方块同步平移',
      anchorProt.originAfter.x === 0 && anchorProt.originAfter.y === 10 && anchorProt.originAfter.z === 0 &&
      anchorProt.shiftedBlockAtOrigin && anchorProt.oldSpotCleared,
      { origin: anchorProt.originAfter, shifted: anchorProt.shiftedBlockAtOrigin, oldCleared: anchorProt.oldSpotCleared });
    check('基准平面 Y=10（含基准面）及以上可生成地形，不触碰 Y<10，且导出「基准以上」精确从 Y=10 起算',
      anchorProt.terrCount > 100 && anchorProt.hasOnPlane && anchorProt.belowUntouched && anchorProt.expOk && anchorProt.expMinY === 10,
      { terrCount: anchorProt.terrCount, hasOnPlane: anchorProt.hasOnPlane, belowUntouched: anchorProt.belowUntouched, expMinY: anchorProt.expMinY });
    await sleep(600);
    await ev('SBW.Camera.goTo(0, 10, 0); document.body.classList.add("panel-collapsed");');
    await sleep(400);
    await shot('10-基准点与地形生成');

    /* ---------------- 15) 页面无报错 ---------------- */
    check('运行期间页面无异常 / console.error', problems.length === 0, problems.slice(0, 5));

    /* ---------------- 14) 清理自检工程与导出目录 ---------------- */
    const del = await fetch(BASE + 'api/projects/' + encodeURIComponent(PROJECT), { method: 'DELETE' });
    check('自检工程已删除', del.ok && !fs.existsSync(file));
    if (exportDir && fs.existsSync(exportDir)) {
      for (let i = 0; i < 6 && fs.existsSync(exportDir); i++) {
        try { fs.rmSync(exportDir, { recursive: true, force: true }); } catch (e) { /* 稍后重试 */ }
        if (fs.existsSync(exportDir)) await sleep(200);
      }
    }
    check('自检导出目录已清理', !exportDir || !fs.existsSync(exportDir));
  } finally {
    if (cdp) cdp.close();
    if (browser) { try { browser.kill(); } catch (e) { /* 忽略 */ } }
    try { server.kill(); } catch (e) { /* 忽略 */ }
    await sleep(300);
    try { fs.rmSync(userDir, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
    void serverLog;
  }

  const failed = results.filter((r) => !r.ok);
  fs.writeFileSync(path.join(OUT, 'selftest-report.json'), JSON.stringify({
    time: new Date().toISOString(),
    passed: results.length - failed.length,
    failed: failed.length,
    results
  }, null, 2));
  console.log('');
  console.log('结果：' + (results.length - failed.length) + ' / ' + results.length + ' 通过' +
    (failed.length ? '，失败 ' + failed.length + ' 项' : ''));
  console.log('报告：' + path.join(OUT, 'selftest-report.json'));
  process.exit(failed.length ? 1 : 0);
}

main().catch((e) => {
  console.error('自检中断：' + (e && e.stack ? e.stack : e));
  process.exit(2);
});
