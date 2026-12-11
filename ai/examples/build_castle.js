#!/usr/bin/env node
/* ============================================================================
 * 沙盒地形工作台 · AI 3D 建模验证示例：中世纪小城堡
 *
 * 演示如何用真实 3D 建模原语（box / cylinder / cone / arch / gableRoof /
 * crenellations / stairs / sub+stamp / weather）直接操作迷你世界官方真实 ID，
 * 并在官方表缺少对应颜色时（皇家蓝瓦顶、绯红王旗、鎏金饰顶）无缝混用 667 色块。
 *
 * 运行：node ai/examples/build_castle.js
 * ========================================================================== */
'use strict';

const { VoxelBuilder } = require('../builder');

function buildMedievalCastle() {
  const b = new VoxelBuilder({
    generator: 'ai-example-castle',
    description: '中世纪石砖小城堡（护城河、石拱吊桥、尖拱城门、四角圆塔尖顶、双坡主堡与庭院水井）'
  });

  /* 全部直接映射到迷你世界官方真实 ID；缺色部位精准配置 667 自定义色块 */
  b.defineMaterials({
    wall:    422,                         // 粗制石砖
    stone:   501,                         // 精制石砖
    cracked: 502,                         // 裂纹石砖
    trim:    503,                         // 青石砖（勒脚、转角柱、拱券）
    carved:  504,                         // 花纹岩石砖（腰线饰带）
    cobble:  505,                         // 碎石块
    rock:    104,                         // 岩石（护城河底）
    grass:   100,                         // 长草土块
    water:   3,                           // 静态水（护城河与水井）
    log:     201,                         // 落叶松木（木梁、桥柱）
    darkLog: 205,                         // 核桃木（都铎木构框）
    plank:   206,                         // 木板（桥面、阁楼）
    plaster: 208,                         // 象牙白木板（上层墙面）
    fence:   551,                         // 粗制石砖围栏
    iron:    526,                         // 铸铁栅栏（城门铁闸）
    glass:   632,                         // 透明玻璃块
    window:  556,                         // 玻璃窗
    lantern: 862,                         // 象牙白玻璃灯
    trunk:   200,                         // 樱桃木
    leafA:   218,                         // 樱桃木树叶
    leafB:   219,                         // 落叶松树叶
    /* 官方表缺少的皇家蓝瓦顶、深蓝脊瓦、绯红旗帜与鎏金饰顶 → 667 精准上色 */
    roof:    '667:#253B5E:皇家蓝瓦顶',
    roofDk:  '667:#1A2B45:深蓝檐瓦',
    banner:  '667:#B91C1C:绯红王旗',
    gold:    '667:#E0B13B:鎏金饰顶'
  });

  /* 1. 护城河与城堡孤岛地基 (Y=4..6) */
  b.box(-18, 4, -18, 18, 6, 18, 'rock');             // 河槽石底
  b.box(-17, 5, -17, 17, 6, 17, 'water');            // 护城河静态水（Y=5..6）
  b.box(-14, 4, -14, 14, 6, 14, 'trim');             // 城堡孤岛石砌护岸
  b.box(-12, 6, -12, 12, 6, 12, 'grass');            // 内庭草坪基底
  b.box(-2, 6, -8, 2, 6, 13, 'cobble');              // 中轴石板主道
  b.box(-10, 6, 3, 10, 6, 5, 'cobble');              // 横向庭院步道

  /* 2. 南侧石拱桥与木质吊桥 (Z=14..19) */
  b.box(-3, 5, 14, 3, 6, 18, 'trim');
  b.arch(0, 5, 16, 4, 2, 7, 'x', 'trim', { thickness: 1, carveInterior: true });
  b.box(-2, 7, 14, 2, 7, 19, 'plank');               // 桥面木板
  b.box(-3, 7, 14, -3, 7, 19, 'stone');              // 左石桥栏基座
  b.box(3, 7, 14, 3, 7, 19, 'stone');                // 右石桥栏基座
  for (const z of [15, 17, 19]) {
    b.set(-3, 8, z, 'fence');
    b.set(3, 8, z, 'fence');
  }
  b.box(-3, 7, 19, -3, 9, 19, 'trim');               // 桥头石灯柱
  b.box(3, 7, 19, 3, 9, 19, 'trim');
  b.set(-3, 10, 19, 'lantern');
  b.set(3, 10, 19, 'lantern');

  /* 3. 外城墙与城垛马道 (X/Z = -13..13, Y=7..14) */
  b.box(-13, 7, -13, 13, 8, 13, 'trim', { wallsOnly: true, thickness: 2 });
  b.box(-13, 9, -13, 13, 13, 13, 'wall', { wallsOnly: true, thickness: 2 });
  b.box(-12, 12, -12, 12, 12, 12, 'stone', { wallsOnly: true, thickness: 2 }); // 内侧巡逻马道
  b.crenellations(-13, 14, -13, 13, 13, 'stone', { step: 2, height: 1 });       // 顶部城垛
  b.box(-11, 13, -11, 11, 13, 11, 'fence', { wallsOnly: true, thickness: 1 });  // 马道内护栏

  /* 城墙中段壁柱与箭窗 */
  for (const pos of [-6, 0, 6]) {
    b.box(pos, 7, -14, pos, 13, -14, 'trim');        // 北墙扶壁
    b.box(-14, 7, pos, -14, 13, pos, 'trim');        // 西墙扶壁
    b.box(14, 7, pos, 14, 13, pos, 'trim');          // 东墙扶壁
    b.carveBox(pos, 10, -13, pos, 11, -12);          // 北墙箭窗
    b.carveBox(-13, 10, pos, -12, 11, pos);          // 西墙箭窗
    b.carveBox(12, 10, pos, 13, 11, pos);            // 东墙箭窗
  }

  /* 庭院登城阶梯 */
  b.stairs(-10, 7, 8, 6, 2, '-z', 'stone', { solidUnder: true });
  b.stairs(9, 7, 8, 6, 2, '-z', 'stone', { solidUnder: true });

  /* 4. 南侧双塔城门楼（哥特尖拱 + 铸铁吊闸 + 王旗） */
  b.box(-5, 7, 11, 5, 17, 15, 'wall');
  b.box(-5, 7, 11, -5, 17, 15, 'trim');              // 门楼侧边石棱
  b.box(5, 7, 11, 5, 17, 15, 'trim');
  b.box(-5, 13, 11, 5, 13, 15, 'carved', { wallsOnly: true }); // 腰线花纹砖
  b.box(-4, 14, 12, 4, 16, 14, 0);                   // 门楼二层内室掏空
  b.crenellations(-5, 18, 11, 5, 15, 'stone', { step: 2, height: 1 });
  b.arch(0, 7, 13, 4.4, 5.2, 7, 'z', 'trim', { thickness: 1.2, pointed: true, carveInterior: true });
  /* 半降铸铁闸门与城门灯笼 */
  b.box(-1, 10, 13, 1, 11, 13, 'iron');
  b.set(-3, 9, 16, 'lantern');
  b.set(3, 9, 16, 'lantern');
  /* 门楼正中绯红王旗 + 鎏金徽记 */
  b.box(-1, 14, 16, 1, 17, 16, 'banner');
  b.set(0, 15, 16, 'gold');
  b.set(0, 16, 16, 'gold');

  /* 5. 模块化四角圆柱角楼（建 1 座子模型，旋转盖章 4 次！） */
  const tower = b.sub();
  tower.cylinder(0, 0, 0, 3.6, 2, 'trim');                                // 底座勒脚 Y=7..8
  tower.cylinder(0, 2, 0, 3.3, 10, 'wall', { hollow: true, thickness: 1.3 }); // 空心圆塔身 Y=9..18
  tower.cylinder(0, 6, 0, 3.5, 1, 'carved', { hollow: true, thickness: 1.2 });// 装饰腰线
  tower.cylinder(0, 11, 0, 4.0, 1, 'trim', { hollow: true, thickness: 1.4 }); // 外挑悬挑圈
  tower.cylinder(0, 12, 0, 4.0, 1, 'stone', { hollow: true, thickness: 1.2 });// 瞭望台
  /* 四向十字箭窗与照明 */
  tower.carveBox(0, 4, -4, 0, 5, 4);
  tower.carveBox(-4, 4, 0, 4, 5, 0);
  tower.carveBox(0, 8, -4, 0, 9, 4);
  tower.carveBox(-4, 8, 0, 4, 9, 0);
  tower.set(0, 8, 0, 'lantern');
  /* 皇家蓝圆锥尖顶 + 鎏金旗杆 + 绯红三角燕尾旗 */
  tower.cone(0, 13, 0, 4.5, 4.5, 1, 'roofDk', { hollow: true, thickness: 1.2 });
  tower.cone(0, 14, 0, 4.2, 0.3, 8, 'roof', { hollow: true, thickness: 1.3 });
  tower.box(0, 22, 0, 0, 25, 0, 'gold');
  tower.box(1, 24, 0, 3, 25, 0, 'banner');
  tower.set(4, 24, 0, 'banner');

  b.stamp(tower, -13, 7, -13, { rotY: 0, skipAir: true });
  b.stamp(tower,  13, 7, -13, { rotY: 90, skipAir: true });
  b.stamp(tower,  13, 7,  13, { rotY: 180, skipAir: true });
  b.stamp(tower, -13, 7,  13, { rotY: 270, skipAir: true });

  /* 6. 中央多层次主堡（Keep：石砌底座 + 双层大厅 + 都铎木构阁楼 + 皇家蓝人字大屋顶） */
  b.box(-6, 7, -8, 6, 8, 2, 'trim');                                        // 主堡高台基座
  b.box(-6, 9, -8, 6, 17, 2, 'wall', { wallsOnly: true, thickness: 1 });    // 主堡石墙
  b.box(-5, 13, -7, 5, 13, 1, 'plank');                                     // 二层木地板
  b.box(-6, 13, -8, 6, 13, 2, 'carved', { wallsOnly: true });               // 外墙腰线
  /* 四角青石转角柱 */
  for (const sx of [-6, 6]) {
    for (const sz of [-8, 2]) b.box(sx, 7, sz, sx, 22, sz, 'trim');
  }
  /* 上层外挑木构阁楼（Y=18..22，核桃木梁柱 + 象牙白墙面） */
  b.box(-7, 18, -9, 7, 18, 3, 'darkLog', { wallsOnly: true, thickness: 1 });
  b.box(-7, 19, -9, 7, 21, 3, 'plaster', { wallsOnly: true, thickness: 1 });
  b.box(-7, 22, -9, 7, 22, 3, 'darkLog', { wallsOnly: true, thickness: 1 });
  for (const sx of [-7, -3, 0, 3, 7]) {
    b.box(sx, 18, 3, sx, 22, 3, 'darkLog');
    b.box(sx, 18, -9, sx, 22, -9, 'darkLog');
  }
  for (const sz of [-9, -5, -1, 3]) {
    b.box(-7, 18, sz, -7, 22, sz, 'darkLog');
    b.box(7, 18, sz, 7, 22, sz, 'darkLog');
  }

  /* 主堡正门阶梯与哥特尖拱入口 */
  b.stairs(-2, 7, 5, 2, 5, '-z', 'stone', { solidUnder: true });
  b.arch(0, 9, 2, 3.2, 3.6, 3, 'z', 'trim', { thickness: 1.1, pointed: true, carveInterior: true });
  b.set(-3, 10, 3, 'lantern');
  b.set(3, 10, 3, 'lantern');

  /* 主堡三层采光窗与室内暖光灯 */
  for (const wx of [-4, 4]) {
    b.box(wx, 10, 2, wx, 11, 2, 'window');
    b.box(wx, 14, 2, wx, 16, 2, 'glass');
    b.set(wx, 15, 1, 'lantern');
  }
  for (const wx of [-5, -1, 1, 5]) {
    b.box(wx, 19, 3, wx, 20, 3, 'window');
    b.box(wx, 19, -9, wx, 20, -9, 'window');
  }
  for (const wz of [-7, -3, 1]) {
    b.box(-7, 19, wz, -7, 20, wz, 'window');
    b.box(7, 19, wz, 7, 20, wz, 'window');
  }
  b.box(-2, 14, 2, 2, 16, 2, 'glass');               // 主堡正面中央大花窗
  b.set(0, 15, 1, 'lantern');
  b.set(0, 20, 0, 'lantern');

  /* 主堡双坡皇家蓝大屋顶 + 鎏金屋脊 */
  b.gableRoof(-7, 22, -9, 7, 3, 6, 'x', 'roof', {
    overhang: 1,
    hollow: true,
    gableMat: 'plaster',
    ridgeMat: 'gold'
  });

  /* 7. 主堡西北角超高钟楼尖塔（形成错落有致的中世纪天际线，顶高 Y=37） */
  b.cylinder(-5, 9, -6, 2.8, 17, 'wall', { hollow: true, thickness: 1.1 });
  b.cylinder(-5, 25, -6, 3.3, 1, 'trim', { hollow: true, thickness: 1.2 });
  b.cylinder(-5, 26, -6, 3.3, 1, 'stone', { hollow: true, thickness: 1.1 });
  b.carveBox(-5, 22, -9, -5, 24, -3);                // 钟楼拱窗
  b.carveBox(-8, 22, -6, -2, 24, -6);
  b.set(-5, 23, -6, 'lantern');
  b.cone(-5, 27, -6, 3.7, 3.7, 1, 'roofDk', { hollow: true, thickness: 1.1 });
  b.cone(-5, 28, -6, 3.4, 0.3, 7, 'roof', { hollow: true, thickness: 1.2 });
  b.box(-5, 35, -6, -5, 38, -6, 'gold');             // 最高鎏金旗杆
  b.box(-4, 36, -6, -1, 37, -6, 'banner');           // 最高王旗
  b.set(0, 37, -6, 'banner');

  /* 8. 庭院生活细节：古石水井 + 两棵庭院樱桃树 */
  // 东庭院石井
  b.box(5, 7, 6, 7, 7, 8, 'stone', { hollow: false });
  b.set(6, 7, 7, 'water');
  b.box(5, 8, 6, 5, 9, 6, 'log');
  b.box(7, 8, 8, 7, 9, 8, 'log');
  b.box(5, 10, 6, 7, 10, 8, 'plank');
  b.set(6, 11, 7, 'roof');

  // 西庭院与东北庭院樱桃树
  for (const [tx, tz] of [[-7, 7], [8, -7]]) {
    b.box(tx, 7, tz, tx, 10, tz, 'trunk');
    b.sphere(tx, 11, tz, 2.2, 1.8, 2.2, 'leafA');
    b.sphere(tx + 1, 12, tz, 1.4, 1.2, 1.4, 'leafB');
  }

  /* 9. 自然风化：给大面积粗制石砖墙体混排精制石砖、裂纹石砖与碎石块 */
  b.weather(null, 'wall', ['stone', 'cracked', 'cobble'], { ratio: 0.22, seed: 20261210 });

  return b;
}

if (require.main === module) {
  const castle = buildMedievalCastle();
  const saved = castle.saveProject('中世纪小城堡');
  console.log('=== 中世纪小城堡建模完成 ===');
  console.log('文件   :', saved.file);
  console.log('大小   :', (saved.bytes / 1024).toFixed(1) + ' KB（v3 长方体压缩）');
  console.log('体素   :', saved.stats.modified + ' 格（实体 ' + saved.stats.solid + ' 格）');
  console.log('范围   :', JSON.stringify(saved.stats.bounds));
  console.log('官方ID :', saved.stats.officialTypes + ' 种 · 667自定义色块:', saved.stats.custom667Types + ' 种');
  console.log('\n材料明细:');
  for (const m of saved.stats.materials) {
    const tag = m.is667 ? `667:${m.color}` : `#${m.id}`;
    console.log(`  ${tag.padEnd(12)} ${m.name.padEnd(14)} ${String(m.count).padStart(5)} 格`);
  }
  console.log('\n' + castle.renderAscii({ mode: 'front' }));
}

module.exports = { buildMedievalCastle };
