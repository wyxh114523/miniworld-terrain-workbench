#!/usr/bin/env node
/* ============================================================================
 * 沙盒地形工作台 · AI 建模命令行工具（零依赖）
 *
 * 常用命令：
 *   node ai/cli.js catalog [--q 石砖] [--cat 建材] [--id 422] [--near #8B2635]
 *   node ai/cli.js build <plan.json> [--name 工程名] [--ascii]
 *   node ai/cli.js obj <model.obj> --name <工程名> [--size 24] [--mat 422] [--solid]
 *   node ai/cli.js inspect <工程名> [--ascii] [--slice 7]
 *   node ai/cli.js projects
 * ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const { VoxelBuilder, getCatalog, DEFAULT_SAVES, sanitizeName } = require('./builder');

const args = process.argv.slice(2);
const cmd = args[0] || 'help';

function flag(name, fallback = null) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] != null ? args[i + 1] : fallback;
}
function has(name) { return args.includes(name); }

function main() {
  const cat = getCatalog();

  if (cmd === 'catalog' || cmd === 'blocks') {
    const near = flag('--near');
    if (near) {
      const m = cat.nearestBlock(near, {
        category: flag('--cat') || '',
        maxDist: flag('--max-dist') != null ? Number(flag('--max-dist')) : 45
      });
      console.log(JSON.stringify(m, null, 2));
      return;
    }
    const idStr = flag('--id');
    if (idStr) {
      const b = cat.get(Number(idStr));
      console.log(JSON.stringify(b || { error: '未找到官方方块 ID ' + idStr }, null, 2));
      return;
    }
    const list = cat.search(flag('--q') || '', {
      category: flag('--cat') || '',
      limit: Number(flag('--limit') || 30)
    });
    if (has('--json')) {
      console.log(JSON.stringify({ total: cat.blocks.length, count: list.length, blocks: list }, null, 2));
    } else {
      console.log(`官方迷你世界方块目录（共 ${cat.blocks.length} 种，匹配 ${list.length} 条）：`);
      for (const b of list) {
        console.log(`  #${String(b.id).padEnd(6)} ${b.name.padEnd(14)} [${b.category}]  ${b.color}  alpha=${b.alpha}  data=${b.data}`);
      }
    }
    return;
  }

  if (cmd === 'build') {
    const planFile = args[1];
    if (!planFile) { console.error('用法: node ai/cli.js build <plan.json> [--name 工程名] [--ascii]'); process.exit(1); }
    const plan = JSON.parse(fs.readFileSync(path.resolve(planFile), 'utf8'));
    const name = flag('--name') || plan.name || path.basename(planFile, path.extname(planFile));
    const b = new VoxelBuilder({ catalog: cat, generator: 'ai-cli-plan' });
    b.runPlan(plan);
    const saved = b.saveProject(name);
    console.log(JSON.stringify({
      ok: true,
      name: saved.name,
      file: saved.file,
      bytes: saved.bytes,
      meta: saved.meta,
      materials: saved.stats.materials
    }, null, 2));
    if (has('--ascii')) {
      console.log('\n' + b.renderAscii({ mode: 'top' }));
      console.log('\n' + b.renderAscii({ mode: 'front' }));
    }
    return;
  }

  if (cmd === 'obj') {
    const objFile = args[1];
    if (!objFile) { console.error('用法: node ai/cli.js obj <model.obj> --name <工程名> [--size 28] [--mat 422] [--solid]'); process.exit(1); }
    const name = flag('--name') || path.basename(objFile, path.extname(objFile));
    const objText = fs.readFileSync(path.resolve(objFile), 'utf8');
    const matArg = flag('--mat', '422');
    let matSpec = /^\d+$/.test(matArg) ? Number(matArg) : matArg;
    const mapFile = flag('--map');
    if (mapFile) matSpec = JSON.parse(fs.readFileSync(path.resolve(mapFile), 'utf8'));
    const b = new VoxelBuilder({ catalog: cat, generator: 'ai-cli-obj', description: 'OBJ 3D 模型体素化：' + path.basename(objFile) });
    b.voxelizeObj(objText, matSpec, {
      targetSize: flag('--size') ? Number(flag('--size')) : 28,
      scale: flag('--scale') ? Number(flag('--scale')) : undefined,
      rotateY: flag('--rot') ? Number(flag('--rot')) : 0,
      solidFill: has('--solid'),
      autoGroundY: flag('--ground-y') != null ? Number(flag('--ground-y')) : 7
    });
    const saved = b.saveProject(name);
    console.log(JSON.stringify({ ok: true, name: saved.name, file: saved.file, bytes: saved.bytes, meta: saved.meta }, null, 2));
    if (has('--ascii')) console.log('\n' + b.renderAscii({ mode: 'front' }));
    return;
  }

  if (cmd === 'inspect') {
    const name = args[1];
    if (!name) { console.error('用法: node ai/cli.js inspect <工程名> [--ascii] [--slice Y]'); process.exit(1); }
    const b = VoxelBuilder.loadProject(name, { catalog: cat });
    const st = b.stats();
    console.log(JSON.stringify({ name: sanitizeName(name), stats: st }, null, 2));
    if (has('--ascii')) {
      console.log('\n' + b.renderAscii({ mode: 'top' }));
      console.log('\n' + b.renderAscii({ mode: 'front' }));
    }
    if (flag('--slice') != null) {
      console.log('\n' + b.renderAscii({ mode: 'slice', y: Number(flag('--slice')) }));
    }
    return;
  }

  if (cmd === 'projects') {
    let files = [];
    try { files = fs.readdirSync(DEFAULT_SAVES).filter(f => f.endsWith('.sandbox.json')); } catch (e) {}
    const list = files.map(f => {
      const full = path.join(DEFAULT_SAVES, f);
      const st = fs.statSync(full);
      try {
        const doc = JSON.parse(fs.readFileSync(full, 'utf8'));
        return {
          name: doc.name || f.replace(/\.sandbox\.json$/, ''),
          version: doc.version,
          modified: doc.meta ? doc.meta.modified : 0,
          bounds: doc.meta ? doc.meta.bounds : null,
          bytes: st.size,
          savedAt: doc.savedAt,
          description: doc.meta ? doc.meta.description : ''
        };
      } catch (e) {
        return { name: f, error: '无法解析', bytes: st.size };
      }
    });
    console.log(JSON.stringify({ savesDir: DEFAULT_SAVES, count: list.length, projects: list }, null, 2));
    return;
  }

  console.log([
    '沙盒地形工作台 · AI 建模命令行工具',
    '  node ai/cli.js catalog [--q 石砖] [--cat 建材] [--id 422] [--near #8B2635] [--json]',
    '  node ai/cli.js build <plan.json> [--name 工程名] [--ascii]',
    '  node ai/cli.js obj <model.obj> --name <工程名> [--size 28] [--mat 422|667:#RRGGBB] [--map groups.json] [--solid]',
    '  node ai/cli.js inspect <工程名> [--ascii] [--slice 7]',
    '  node ai/cli.js projects'
  ].join('\n'));
}

try {
  main();
} catch (err) {
  console.error('错误：' + (err && err.message ? err.message : err));
  process.exit(1);
}
