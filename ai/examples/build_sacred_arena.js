#!/usr/bin/env node
/* ============================================================================
 * 圣辉竞技场 · Royal Portal Arena — 3D 架构体素化生成脚本（v2 高耸城堡精修版）
 *
 * 布局与比例优化：
 *   1. 保持 97×95 水平占地不变，全面拉升纵向建筑层次（Y=7..56，总高 50 格）
 *   2. 竞技场圆形战斗地面（Y=12）100% 纯平无凸起：中央金色八芒星与外环青晶宝石
 *      全部平嵌于地面层，确保玩家在竞技场内奔跑对战畅通无阻
 *   3. 仅保留北侧通往传送门主楼的唯一宏伟主阶梯；东、西、南三面封闭为带盲拱
 *      与护栏的环形高台内城墙，空间规整且防守感十足
 *   4. 全面增高外围八边形城墙（Y=24 / 北翼 Y=26），加高并重构各阁楼与角塔塔身，
 *      采用纤细小挑檐 + 瘦高尖挺皇家蓝瓦屋顶，彻底消除"蘑菇顶"观感
 *   5. 北门双主塔外移并收窄屋顶体量，让中间宏伟的城堡主门楼立面、星界传送门
 *      与八叉黄金大皇冠得以完整、气派地呈现
 *
 * 运行：node ai/examples/build_sacred_arena.js
 * 输出：saves/圣辉竞技场.sandbox.json
 * ========================================================================== */
'use strict';

const { VoxelBuilder } = require('../builder');

const S = 1.8;               // 保持 97×95 水平占地不变
const BASE_Y = 7;            // 基座底面紧贴默认草地(Y=6)之上
const FLOOR_Y = 12;          // 圆形竞技场纯平主地面 (Y=12)
const TERRACE_TOP_Y = 18;    // 环形内高台顶面 (+6 格高差)
const WALL_TOP_Y = 24;       // 外围八边形城墙顶面 (+12 格高差，外围明显增高)
const NORTH_WALL_TOP_Y = 26; // 北翼连接城堡城墙顶面 (+14 格高差)

const OCT_R_3D = 25.4;
const OCT_R = OCT_R_3D * S;  // ≈ 45.72
const APOTHEM = OCT_R * Math.cos(Math.PI / 8); // ≈ 42.24

const toX = (x3) => Math.round(x3 * S);
const toZ = (z3) => Math.round(z3 * S);

/* 正八边形（南北东西为平边，旋转 22.5°）内切圆半径度量 */
function octDist(x, z) {
  const ax = Math.abs(x);
  const az = Math.abs(z);
  return Math.max(ax, az, (ax + az) * Math.SQRT1_2);
}

/* 角度归一化到 [-PI, PI] (0=+Z南, +PI/2=+X东, ±PI=-Z北, -PI/2=-X西) */
function angleXZ(x, z) {
  return Math.atan2(x, z);
}

/* 确定性伪随机 */
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildSacredArena() {
  const b = new VoxelBuilder({
    generator: 'ai-sacred-arena-voxelizer-v2',
    description: '圣辉竞技场（高耸城堡精修版）：97×50×95 宏伟八边形皇家城堡竞技场，全平嵌入式八芒星对战地面、唯一北侧传送门大阶梯、三面封闭盲拱内高台墙、增高外城墙、瘦高优雅蓝瓦尖塔与开放式观景阁楼、完整展露的北侧城堡主楼与黄金大皇冠'
  });

  /* ==================== 1. 材质映射表（官方真实 ID + 667 精调点睛） ==================== */
  b.defineMaterials({
    // 官方石材与雕石（真实 ID）
    stone:       412,   // 云母块 #C1BBAF（暖浅石灰岩主体）
    stoneLight:  962,   // 白色基石 #E1DDCF（高光雕石/檐口/拱框）
    stoneCarved: 413,   // 花纹云母块 #BEB5AC（扶壁/石柱装饰）
    stoneTrim:   501,   // 精制石砖 #9B9B95（中灰石砖/环形地板）
    stoneDark:   573,   // 星球岩石砖 #8B8E93（深灰台基石）
    stoneSand:   541,   // 方碑黄砖 #D8C78C（暖砂岩同心环地砖）
    stoneGold:   424,   // 精制黄砖 #D8B86A（暖金石镶边）

    // 官方金属与大理石（真实 ID）
    gold:        10007, // 纯金块 #EBC446（王冠/星芒/金边/塔尖）
    goldWarm:    456,   // 黄铜块 #DEC551（暖金层次）
    goldGlow:    550,   // 荧光晶块 #E3B46B（高光金珠/灯芯）
    marble:      962,   // 白色基石 #E1DDCF（白大理石骑士像）
    armorSilver: 411,   // 铁块 #C4C8CE（银色甲胄）
    armorDark:   457,   // 钛合金块 #85929F（暗银披风）

    // 官方木质、水晶与植被（真实 ID）
    wood:        201,   // 落叶松木 #6E4E32（护栏木扶手/绿树干）
    woodDark:    205,   // 核桃木 #5A3E2A（樱花树干/深木）
    crystalMid:  10008, // 钻石块 #5ED8E6（主水晶青）
    crystalDeep: 10,    // 星能块 #35A8D8（深青魔力晶）
    leafG1:      218,   // 樱桃木树叶 #679951（亮绿叶）
    leafG2:      219,   // 落叶松树叶 #5E954F（中绿叶）
    leafG3:      222,   // 楠木树叶 #558949（深绿叶）
    sakuraBase:  255,   // 桃花树叶 #D78497（主樱花粉）
    ember:       5,     // 静态岩浆 #E2601F（火盆炭火）

    // 667 精调视觉色
    archRecess:  '667:#4E4C6B:拱龛暗石',
    roofBlue:    '667:#2B63C2:皇家蓝瓦',
    roofDark:    '667:#1B4292:深蓝檐瓦',
    roofLight:   '667:#4D8CE6:亮蓝屋脊',
    portalDeep:  '667:#1438B8:星界深蓝',
    magicCyan:   '667:#34D4FF:魔力青晶',
    magicBright: '667:#8CF6FF:旋涡亮核',
    sakuraLight: '667:#F4A6CE:樱花浅粉',
    flameOuter:  '667:#FF8A18:烈焰外火',
    flameInner:  '667:#FFEB85:炽热火芯'
  });

  const rng = makeRng(20260420);

  const put = (x, y, z, mat) => {
    const iy = Math.round(y);
    if (iy < BASE_Y || iy > 240) return;
    b.set(Math.round(x), iy, Math.round(z), mat);
  };

  function rotY(lx, lz, angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return [lx * c + lz * s, -lx * s + lz * c];
  }

  function fillLocalBox(ox, oy, oz, yaw, x0, x1, y0, y1, z0, z1, mat) {
    const step = 0.5;
    for (let ly = y0; ly <= y1 + 1e-6; ly += step) {
      for (let lz = z0; lz <= z1 + 1e-6; lz += step) {
        for (let lx = x0; lx <= x1 + 1e-6; lx += step) {
          const [rx, rz] = rotY(lx, lz, yaw);
          put(ox + rx, oy + ly, oz + rz, mat);
        }
      }
    }
  }

  /* 倾斜 3D 魔力棱柱晶柱 */
  function drawCrystalShard(ox, oy, oz, dx, dy, dz, len, rBase, rTip) {
    const norm = Math.hypot(dx, dy, dz) || 1;
    const ux = dx / norm, uy = dy / norm, uz = dz / norm;
    const steps = Math.max(4, Math.ceil(len * 2.5));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cx = ox + ux * len * t;
      const cy = oy + uy * len * t;
      const cz = oz + uz * len * t;
      const rad = t < 0.72
        ? rBase * (1 - 0.18 * (t / 0.72))
        : (rBase * 0.82) * Math.max(0.05, 1 - (t - 0.72) / 0.28) + rTip;
      const ri = Math.ceil(rad);
      for (let xx = -ri; xx <= ri; xx++) {
        for (let yy = -ri; yy <= ri; yy++) {
          for (let zz = -ri; zz <= ri; zz++) {
            if (Math.hypot(xx, yy, zz) <= rad) {
              let mat = 'crystalMid';
              if (t > 0.78) mat = 'magicBright';
              else if (t > 0.45) mat = 'magicCyan';
              else if (t < 0.22) mat = 'crystalDeep';
              put(cx + xx, cy + yy, cz + zz, mat);
            }
          }
        }
      }
    }
  }

  /* 魔力水晶簇 */
  function buildCrystalCluster(cx, baseY, cz, scale = 1.0, yaw = 0) {
    const s = scale * S;
    const baseR = Math.max(1.2, 1.05 * s);
    const bri = Math.ceil(baseR);
    for (let dz = -bri; dz <= bri; dz++) {
      for (let dx = -bri; dx <= bri; dx++) {
        const d = Math.hypot(dx, dz);
        if (d <= baseR) {
          put(cx + dx, baseY, cz + dz, d > baseR - 0.9 ? 'gold' : 'stoneTrim');
        }
      }
    }
    const specs = [
      { h: 3.35, r: 0.62, lx: 0,     lz: 0,     tx: 0.03,  tz: -0.03 },
      { h: 2.50, r: 0.46, lx: 0.65,  lz: 0.18,  tx: 0.30,  tz: 0.08  },
      { h: 2.25, r: 0.43, lx: -0.60, lz: 0.34,  tx: -0.28, tz: 0.16  },
      { h: 2.05, r: 0.40, lx: 0.14,  lz: -0.65, tx: 0.05,  tz: -0.30 },
      { h: 1.65, r: 0.34, lx: -0.44, lz: -0.45, tx: -0.24, tz: -0.24 },
      { h: 1.40, r: 0.30, lx: 0.50,  lz: -0.42, tx: 0.34,  tz: -0.20 }
    ];
    for (const sp of specs) {
      const [rx, rz] = rotY(sp.lx * s, sp.lz * s, yaw);
      const [dx, dz] = rotY(sp.tx, sp.tz, yaw);
      drawCrystalShard(
        cx + rx, baseY + 0.6, cz + rz,
        dx, 1.0, dz,
        sp.h * s,
        Math.max(0.55, sp.r * s * 0.70),
        0.1
      );
    }
  }

  /* 皇家蓝金星燕尾战旗 */
  function buildBanner(ox, topY, oz, yaw, w3 = 1.05, h3 = 2.8) {
    const halfW = Math.max(1, Math.round((w3 * S) / 2));
    const h = Math.max(4, Math.round(h3 * S));
    for (let u = -halfW - 1; u <= halfW + 1; u++) {
      const [rx, rz] = rotY(u, 0, yaw);
      put(ox + rx, topY, oz + rz, 'gold');
    }
    for (let dy = 1; dy <= h; dy++) {
      const t = dy / h;
      for (let u = -halfW; u <= halfW; u++) {
        if (t > 0.78 && Math.abs(u) < Math.round((t - 0.72) * halfW * 2.2)) continue;
        let mat = 'roofBlue';
        if (Math.abs(u) === halfW && t < 0.85) mat = 'gold';
        else if (dy === 1) mat = 'gold';
        const cy = Math.round(h * 0.44);
        if (dy === cy && u === 0) mat = 'magicCyan';
        else if ((Math.abs(dy - cy) === 1 && u === 0) || (dy === cy && Math.abs(u) === 1)) mat = 'gold';
        const [rx, rz] = rotY(u, 0, yaw);
        put(ox + rx, topY - dy, oz + rz, mat);
      }
    }
  }

  /* 高耸纤细城堡尖塔 / 开放阁楼塔生成器（彻底消除"蘑菇顶"！）
   * 参数直接以清晰体素高度指定：rVox(塔身半径), topY(塔身顶标高), roofH(尖顶高度)
   * opts.pavilion = true 时，顶部 5 层做成镂空四柱观景阁楼结构！
   */
  function buildSlenderTower(cx, cz, baseY, rVox, topY, roofH, opts = {}) {
    const r = rVox;
    const shaftH = Math.max(6, topY - baseY);
    const isCrystalTop = !!opts.crystalTop;
    const isPavilion = !!opts.pavilion;
    const ri = Math.ceil(r + 1.5);

    // 1. 高挑修长石砌塔身（下实上雅，带高挑竖窗与鎏金腰线）
    for (let dy = 0; dy <= shaftH; dy++) {
      const y = baseY + dy;
      const isBasePlinth = dy <= 3;
      const isCorbel = dy === shaftH;
      const isUpperGallery = isPavilion && dy >= shaftH - 5 && dy <= shaftH - 1;
      const curR = isBasePlinth ? r + 0.5 : (isCorbel ? r + 0.35 : r);
      const isGoldBand = dy === 4 || dy === Math.round(shaftH * 0.52) || dy === shaftH - 1 || (isPavilion && dy === shaftH - 6);

      for (let dz = -ri; dz <= ri; dz++) {
        for (let dx = -ri; dx <= ri; dx++) {
          const d = Math.hypot(dx, dz);
          if (d > curR) continue;
          const innerR = Math.max(0, curR - 1.65);
          const isCap = dy === 0 || dy === shaftH || (isPavilion && dy === shaftH - 6);
          if (!isCap && d < innerR) continue;

          // 阁楼模式：顶部 5 层开出宽敞的四面观景拱窗，只留 4 根斜向角石柱与底部金栏杆！
          if (isUpperGallery && d >= innerR) {
            const ang = Math.atan2(dx, dz);
            const onPillar = Math.abs(Math.cos(ang * 2)) < 0.36; // 45°, 135°, -135°, -45° 四根承重石柱
            if (!onPillar) {
              if (dy === shaftH - 5) {
                put(cx + dx, y, cz + dz, 'goldWarm'); // 阁楼观景金栏杆
              } else if (dy === shaftH - 1) {
                put(cx + dx, y, cz + dz, 'stoneLight'); // 阁楼拱顶楣梁
              }
              continue; // 中间 3 层完全镂空透光！
            }
            put(cx + dx, y, cz + dz, 'stoneLight');
            continue;
          }

          let mat = 'stone';
          if (isBasePlinth) {
            mat = d > curR - 1.1 ? 'stoneDark' : 'stoneTrim';
          } else if (isCorbel) {
            const ang = Math.atan2(dz, dx);
            const tooth = Math.floor(((ang + Math.PI) / (Math.PI * 2)) * 16) % 2 === 0;
            mat = (d > curR - 1.0 && tooth) ? 'stoneLight' : 'stoneCarved';
          } else if (isGoldBand && d > curR - 1.1) {
            mat = 'gold';
          } else {
            // 双层高挑窄箭窗（中层与上层各一圈，增强纵向韵律）
            const ang = Math.atan2(dx, dz);
            const nearCard = Math.abs(Math.sin(ang * 2)) < 0.16;
            const winLow = dy >= Math.round(shaftH * 0.30) && dy <= Math.round(shaftH * 0.44);
            const winHigh = dy >= Math.round(shaftH * 0.64) && dy <= Math.round(shaftH * 0.84);
            if (nearCard && (winLow || winHigh) && d > curR - 1.1) {
              mat = 'archRecess';
            } else if (((dx + dz + dy) & 3) === 0 && d > curR - 1.1) {
              mat = 'stoneLight';
            }
          }
          put(cx + dx, y, cz + dz, mat);
        }
      }
    }

    // 2. 水晶塔顶模式（SSE / SSW 角塔）
    if (isCrystalTop) {
      const cr = r + 0.45;
      for (let dz = -ri; dz <= ri; dz++) {
        for (let dx = -ri; dx <= ri; dx++) {
          const d = Math.hypot(dx, dz);
          if (d <= cr && d >= cr - 1.1) {
            const ang = Math.atan2(dz, dx);
            if (Math.floor(((ang + Math.PI) / (Math.PI * 2)) * 12) % 2 === 0) {
              put(cx + dx, topY + 1, cz + dz, 'stoneLight');
            }
          }
        }
      }
      buildCrystalCluster(cx, topY + 1, cz, opts.crystalScale || 1.15, opts.yaw || 0);
      return topY + 1;
    }

    // 3. 纤细高挑皇家蓝瓦尖顶（关键：小挑檐 r + 0.55 + 高挺锥弧 roofH，绝不像蘑菇！）
    const eaveOverhang = opts.eaveOverhang != null ? opts.eaveOverhang : 0.55;
    const roofBaseR = r + eaveOverhang;
    const rri = Math.ceil(roofBaseR + 1);
    for (let dy = 1; dy <= roofH; dy++) {
      const t = (dy - 1) / Math.max(1, roofH - 1);
      // 优雅哥特式微凹高耸尖顶曲线：底部利落微挑，中上部挺拔收尖
      const spireR = roofBaseR * Math.pow(Math.max(0, 1 - t), 1.18) + 0.35 * (1 - t);
      const innerR = Math.max(0, spireR - 1.45);
      for (let dz = -rri; dz <= rri; dz++) {
        for (let dx = -rri; dx <= rri; dx++) {
          const d = Math.hypot(dx, dz);
          if (d > spireR) continue;
          if (dy > 1 && dy < roofH - 1 && d < innerR) continue;

          const ang = Math.atan2(dz, dx);
          const onRib = opts.goldRibs && Math.abs(Math.sin(ang * 4)) < 0.08 && t > 0.12 && t < 0.84;
          let mat = 'roofBlue';
          if (dy === 1) mat = 'roofDark';
          else if (onRib) mat = 'goldWarm';
          else if (t < 0.22) mat = 'roofDark';
          else if (t > 0.72) mat = 'roofLight';
          else if (((Math.round(ang * 6) + dy) & 5) === 0) mat = 'roofLight';
          put(cx + dx, topY + dy, cz + dz, mat);
        }
      }
    }

    // 4. 纤长鎏金塔刹与宝珠
    const peakY = topY + roofH;
    put(cx, peakY + 1, cz, 'gold');
    put(cx, peakY + 2, cz, 'goldGlow');
    put(cx, peakY + 3, cz, 'gold');
    if (opts.tallFinial) {
      put(cx, peakY + 4, cz, 'gold');
      put(cx, peakY + 5, cz, 'goldGlow');
    }

    // 5. 精致悬旗
    if (opts.bannerAngle != null) {
      const bx = cx + Math.sin(opts.bannerAngle) * (r + 0.9);
      const bz = cz + Math.cos(opts.bannerAngle) * (r + 0.9);
      buildBanner(bx, topY - 4, bz, opts.bannerAngle, opts.bannerW || 1.0, opts.bannerH || 3.0);
    }

    return peakY + (opts.tallFinial ? 5 : 3);
  }

  /* ==================== 2. 模块一：八边形堡垒台基 + 100% 纯平嵌入式星盘竞技场 ==================== */
  const ARENA_R = 17.2 * S; // ≈ 30.96
  const MAX_R = Math.ceil(OCT_R + 2);

  for (let z = -MAX_R; z <= MAX_R; z++) {
    for (let x = -MAX_R; x <= MAX_R; x++) {
      const od = octDist(x, z);
      if (od > APOTHEM + 2.2) continue;

      // 厚实阶梯八边形基座 (Y = 7 .. 11)
      if (od <= APOTHEM + 2.0) {
        put(x, BASE_Y,     z, od > APOTHEM + 0.8 ? 'stoneDark' : 'stoneTrim');
        put(x, BASE_Y + 1, z, od > APOTHEM + 0.6 ? 'stoneDark' : 'stoneTrim');
      }
      if (od <= APOTHEM + 1.0) {
        put(x, BASE_Y + 2, z, od > APOTHEM - 0.4 ? 'stoneTrim' : 'stoneDark');
        put(x, BASE_Y + 3, z, od > APOTHEM - 0.5 ? 'stoneTrim' : 'stone');
        put(x, BASE_Y + 4, z, od > APOTHEM - 0.5 ? 'stoneLight' : 'stone');
      }

      // 圆形主地面（严格全部处于 Y = FLOOR_Y = 12 同一平面！）
      if (od <= APOTHEM + 0.3) {
        const r = Math.hypot(x, z);
        if (r <= ARENA_R + 0.5) {
          const ang = Math.atan2(x, z);
          const sectorMod = Math.abs((((ang * 4) / Math.PI + 8.5) % 1) - 0.5);
          const radialDist = r * Math.abs(Math.sin(ang * 4));

          let mat = 'stone';
          if (r <= 5.1 * S) {
            // 中心皇家蓝圆盘 + 魔力青内环
            mat = r > 4.65 * S ? 'magicCyan' : (r < 2.2 * S ? 'roofLight' : 'roofBlue');
          } else if (r <= 5.8 * S) {
            mat = r <= 5.4 * S ? 'gold' : 'stoneGold';
          } else if (Math.abs(r - 12.8 * S) <= 0.65) {
            mat = 'magicCyan';
          } else if (Math.abs(r - 12.8 * S) <= 1.35) {
            mat = 'stoneGold';
          } else if (r > 5.8 * S && r < 12.8 * S && radialDist < 0.72) {
            mat = radialDist < 0.35 ? 'goldWarm' : 'stoneLight';
          } else if (r > 13.5 * S && radialDist < 0.62) {
            mat = 'stoneLight';
          } else {
            const ringIdx = Math.floor(r / 3.4);
            mat = (ringIdx % 2 === 0) ? 'stoneSand' : ((sectorMod < 0.12) ? 'stoneLight' : 'stoneTrim');
          }
          put(x, FLOOR_Y, z, mat);
        } else {
          put(x, FLOOR_Y, z, 'stoneTrim');
        }
      }
    }
  }

  // 2.2 中央金色八芒星罗盘 —— 整体下沉 1 格直接平嵌于 Y = FLOOR_Y (12)，完全平整无凸起！
  const STAR_MAX = Math.ceil(6.0 * S);
  for (let z = -STAR_MAX; z <= STAR_MAX; z++) {
    for (let x = -STAR_MAX; x <= STAR_MAX; x++) {
      const r = Math.hypot(x, z);
      if (r > 5.8 * S) continue;
      const ax = Math.abs(x), az = Math.abs(z);
      const cardL = 5.65 * S;
      const onCard =
        (ax <= cardL && az <= Math.max(0.5, (1 - ax / cardL) * 1.95)) ||
        (az <= cardL && ax <= Math.max(0.5, (1 - az / cardL) * 1.95));
      const u = (x + z) * Math.SQRT1_2;
      const v = (x - z) * Math.SQRT1_2;
      const au = Math.abs(u), av = Math.abs(v);
      const diagL = 4.25 * S;
      const onDiag =
        (au <= diagL && av <= Math.max(0.45, (1 - au / diagL) * 1.45)) ||
        (av <= diagL && au <= Math.max(0.45, (1 - av / diagL) * 1.45));

      if (onCard || onDiag) {
        const isRidge = r < 2.1 || (onCard && (ax < 0.6 || az < 0.6)) || (onDiag && (au < 0.6 || av < 0.6));
        put(x, FLOOR_Y, z, isRidge ? 'gold' : 'goldWarm');
      }
    }
  }
  // 星盘中心镶嵌亮金与青晶芯（同样严格平嵌在 Y = FLOOR_Y！）
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (Math.abs(dx) + Math.abs(dz) <= 1) {
        put(dx, FLOOR_Y, dz, (dx === 0 && dz === 0) ? 'magicBright' : 'goldGlow');
      }
    }
  }

  // 2.3 外魔力青环上的 8 枚金框青晶菱形徽章（全部平嵌于 Y = FLOOR_Y，无绊脚凸起！）
  const GEM_RING_R = 12.8 * S;
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    const gx = Math.round(Math.sin(a) * GEM_RING_R);
    const gz = Math.round(Math.cos(a) * GEM_RING_R);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const m = Math.abs(dx) + Math.abs(dz);
        if (m === 0) put(gx, FLOOR_Y, gz, 'magicBright');
        else if (m === 1) put(gx + dx, FLOOR_Y, gz + dz, 'gold');
      }
    }
  }

  /* ==================== 3. 模块二：连续环形高台与三面封闭内城墙（仅正北开主阶梯！） ==================== */
  // 东、西、南三面楼梯全部移除并改为连续弧形高台内墙（带盲拱壁龛+金线+护栏），
  // 仅在正北 |deg| > 158°（即 |X| <= ~11 的北门方向）开口衔接唯一主阶梯！
  const TERRACE_IN_R = 16.8 * S; // ≈ 30.24

  for (let z = -MAX_R; z <= MAX_R; z++) {
    for (let x = -MAX_R; x <= MAX_R; x++) {
      const od = octDist(x, z);
      const r = Math.hypot(x, z);
      if (r < TERRACE_IN_R || od > APOTHEM - 0.8) continue;

      // 仅留出正北传送门阶梯通道（z < 0 且 |x| < 11.2）
      if (z < -20 && Math.abs(x) < 11.2) continue;

      const deg = (angleXZ(x, z) * 180) / Math.PI; // -180..180, 0=+Z南
      const isInnerRim = r <= TERRACE_IN_R + 1.45;
      const isSecondRim = r > TERRACE_IN_R + 1.45 && r <= TERRACE_IN_R + 2.55;
      const isNorthStairWall = z < -20 && Math.abs(x) <= 12.4;

      // 内墙周期性盲拱壁龛（每隔 15° 一个拱龛，东/西/南三面内墙立面更富有层次）
      const phase = ((deg + 360) % 15);
      const inInnerArch = phase >= 4.2 && phase <= 10.8;
      const isPilaster = phase <= 1.6 || phase >= 13.4;

      for (let y = FLOOR_Y + 1; y <= TERRACE_TOP_Y; y++) {
        if (!isInnerRim && !isSecondRim && !isNorthStairWall && y < TERRACE_TOP_Y) continue;

        if (isInnerRim && y >= FLOOR_Y + 2 && y <= TERRACE_TOP_Y - 2 && inInnerArch) {
          // 盲拱内凹 1 格形成深邃阴影拱洞
          continue;
        }

        let mat = 'stone';
        if (y === TERRACE_TOP_Y) {
          mat = isInnerRim ? 'stoneLight' : (((x + z) & 3) === 0 ? 'stoneSand' : 'stone');
        } else if (y === TERRACE_TOP_Y - 1 && isInnerRim) {
          mat = 'gold';
        } else if (y === FLOOR_Y + 1 && isInnerRim) {
          mat = 'stoneDark';
        } else if (isSecondRim && y >= FLOOR_Y + 2 && y <= TERRACE_TOP_Y - 2 && inInnerArch) {
          mat = 'archRecess';
        } else if (isInnerRim && isPilaster) {
          mat = 'stoneCarved';
        }
        put(x, y, z, mat);
      }

      // 环形内缘高台护栏 (Y = TERRACE_TOP_Y + 1 = 19)
      if (r >= TERRACE_IN_R + 0.1 && r <= TERRACE_IN_R + 1.1) {
        if (isPilaster) {
          put(x, TERRACE_TOP_Y + 1, z, 'stoneLight');
          put(x, TERRACE_TOP_Y + 2, z, 'goldWarm');
        } else {
          put(x, TERRACE_TOP_Y + 1, z, 'wood');
        }
      }
    }
  }

  // 东、西、南三面内墙正中各增设一面面向竞技场内部的皇家高台徽章旗帜（原楼梯位改为庄严内墙立面）
  for (const [bx, bz, yaw] of [
    [Math.round(TERRACE_IN_R - 0.5), 0, -Math.PI / 2], // 东内墙朝西
    [-Math.round(TERRACE_IN_R - 0.5), 0, Math.PI / 2], // 西内墙朝东
    [0, Math.round(TERRACE_IN_R - 0.5), Math.PI]       // 南内墙朝北
  ]) {
    buildBanner(bx, TERRACE_TOP_Y - 1, bz, yaw, 1.1, 2.3);
  }

  /* ==================== 4. 模块三：全面增高的 8 面八边形外围城墙（Y = 24 / 北翼 26） ==================== */
  for (let i = 0; i < 8; i++) {
    const a1 = (i * Math.PI) / 4 + Math.PI / 8;
    const a2 = ((i + 1) * Math.PI) / 4 + Math.PI / 8;
    const x1 = Math.sin(a1) * OCT_R, z1 = Math.cos(a1) * OCT_R;
    const x2 = Math.sin(a2) * OCT_R, z2 = Math.cos(a2) * OCT_R;
    const mx = (x1 + x2) * 0.5;
    const mz = (z1 + z2) * 0.5;
    const segLen = Math.hypot(x2 - x1, z2 - z1);
    const halfLen = segLen * 0.5;
    const outAngle = Math.atan2(mx, mz);
    const isNorth = i === 3;
    const isSouth = i === 7;
    const wallTopY = isNorth ? NORTH_WALL_TOP_Y : WALL_TOP_Y;
    const wallBotY = BASE_Y + 1;
    const halfThick = Math.round(1.2 * S);

    const step = 0.5;
    for (let u = -halfLen; u <= halfLen; u += step) {
      // 北侧中央留给宏伟城堡传送门主楼 (|u| < 14)
      if (isNorth && Math.abs(u) < 14.0) continue;

      // 3 个高挑哥特式外墙盲拱龛
      const archCenters = [-halfLen * 0.54, 0, halfLen * 0.54];
      const archHalfW = 3.2;
      let archDist = 999;
      for (const ac of archCenters) {
        const d = Math.abs(u - ac);
        if (d < archDist) archDist = d;
      }
      // 4 根厚重竖向扶壁柱
      const buttressCenters = [-halfLen * 0.80, -halfLen * 0.27, halfLen * 0.27, halfLen * 0.80];
      const onButtress = buttressCenters.some((bc) => Math.abs(u - bc) <= 1.05);

      for (let n = -halfThick; n <= halfThick; n += step) {
        const isOutFace = n >= halfThick - 0.6;
        const isInFace = n <= -halfThick + 0.6;
        const [rx, rz] = rotY(u, n, outAngle);
        const wx = mx + rx;
        const wz = mz + rz;

        for (let y = wallBotY; y <= wallTopY; y++) {
          const archSpringY = wallBotY + 3;
          const archPeakY = wallTopY - 4;
          const inArchRect = archDist <= archHalfW && y >= archSpringY && y <= archPeakY - 2;
          const inArchSemi = y > archPeakY - 2 && Math.hypot(archDist, y - (archPeakY - 2)) <= archHalfW;
          const inArch = !isSouth && (inArchRect || inArchSemi);

          // 内墙面向庭院高台也开装饰浅盲拱，增高后从竞技场内部仰望更有宏伟城堡气势
          const inCourtyardArch = y >= TERRACE_TOP_Y + 1 && y <= wallTopY - 3 && archDist <= 2.4;

          let mat = 'stone';
          if (y === wallTopY) {
            mat = isOutFace ? 'stoneLight' : 'stoneTrim';
          } else if ((y === wallTopY - 1 || y === TERRACE_TOP_Y) && (isOutFace || isInFace)) {
            mat = 'gold';
          } else if (y <= wallBotY + 2) {
            mat = 'stoneDark';
          } else if (inArch && isOutFace) {
            continue;
          } else if (inArch && n >= halfThick - 1.6) {
            mat = 'archRecess';
          } else if (inCourtyardArch && isInFace) {
            mat = 'archRecess';
          } else if (onButtress && isOutFace) {
            mat = 'stoneCarved';
          } else if (isOutFace && ((Math.round(u) + y) & 3) === 0) {
            mat = 'stoneLight';
          }
          put(wx, y, wz, mat);
        }

        // 外凸扶壁柱身
        if (onButtress && isOutFace) {
          const [bx, bz] = rotY(u, halfThick + 0.85, outAngle);
          for (let y = wallBotY; y <= wallTopY - 1; y++) {
            put(mx + bx, y, mz + bz, y <= wallBotY + 3 ? 'stoneDark' : 'stoneCarved');
          }
        }
      }

      // 城墙顶高挑雉堞垛口 (Y = wallTopY + 1..2)
      if (Math.floor((u + halfLen) / 2.2) % 2 === 0) {
        const [rx, rz] = rotY(u, halfThick - 0.3, outAngle);
        put(mx + rx, wallTopY + 1, mz + rz, 'stoneLight');
        put(mx + rx, wallTopY + 2, mz + rz, 'stoneLight');
      }
      // 内侧低矮安全女墙
      {
        const [rx, rz] = rotY(u, -halfThick + 0.3, outAngle);
        put(mx + rx, wallTopY + 1, mz + rz, 'stoneTrim');
      }
    }

    // 城墙外立面悬挂修长皇家战旗
    const bannerOffsets = isNorth
      ? [-halfLen * 0.72, halfLen * 0.72]
      : (isSouth || i === 1 || i === 5)
        ? [-halfLen * 0.56, halfLen * 0.56]
        : [-halfLen * 0.52, 0, halfLen * 0.52];
    for (const bu of bannerOffsets) {
      const [rx, rz] = rotY(bu, halfThick + 1.35, outAngle);
      buildBanner(mx + rx, wallTopY - 2, mz + rz, outAngle, 1.05, 3.1);
    }
  }

  /* ==================== 5. 模块四：东西增高巨型水晶堡垒 + 南侧高阁楼与皇家金翼盾（无多余楼梯！） ==================== */
  // 5.1 东 (+X) 与 西 (-X) 外墙增高巨型水晶堡垒 (高台顶面 Y = 26，水晶簇直冲 Y = 35！)
  for (const side of [-1, 1]) {
    const yaw = side === 1 ? Math.PI / 2 : -Math.PI / 2;
    const bastX = Math.round(side * 23.6 * S);
    const bastTopY = WALL_TOP_Y + 2; // Y = 26
    const bastR = Math.round(3.3 * S);
    for (let y = BASE_Y + 1; y <= bastTopY; y++) {
      const curR = y <= BASE_Y + 3 ? bastR + 0.7 : (y === bastTopY ? bastR + 0.4 : bastR);
      const ri = Math.ceil(curR);
      for (let dz = -ri; dz <= ri; dz++) {
        for (let dx = -ri; dx <= ri; dx++) {
          const d = Math.hypot(dx, dz);
          if (d > curR) continue;
          if (y < bastTopY - 1 && d < curR - 1.6) continue;
          let mat = 'stone';
          if (y <= BASE_Y + 3) mat = 'stoneDark';
          else if ((y === bastTopY - 1 || y === TERRACE_TOP_Y) && d > curR - 1.2) mat = 'gold';
          else if (y === bastTopY) mat = d > curR - 1.2 ? 'stoneLight' : 'stoneTrim';
          put(bastX + dx, y, dz, mat);
        }
      }
    }
    buildCrystalCluster(bastX, bastTopY + 1, 0, 1.6, yaw);
  }

  // 5.2 南侧：两座高挑开放式观景阁楼（彻底拉高塔身+瘦高尖顶）+ 外墙宏伟皇家金翼徽章盾
  {
    for (const sgn of [-1, 1]) {
      // 南高台双观景阁楼：底座从高台 Y=18 拔地而起至 Y=31，带开放四柱观景层 + 瘦高尖顶至 Y=41！
      buildSlenderTower(toX(sgn * 6.0), toZ(20.6), TERRACE_TOP_Y - 1, 2.5, 31, 9, {
        pavilion: true,
        eaveOverhang: 0.5,
        bannerAngle: Math.PI, // 面向广场内部(+Z向-Z)
        bannerW: 0.75,
        bannerH: 2.2
      });
    }

    // 南侧外墙正中（墙已增高至 Y=24，徽章居中于 Y=17..22，更显巍峨！）
    const crestZ = Math.round(APOTHEM + 2.4);
    const crestY = 19;
    for (let dy = -3; dy <= 3; dy++) {
      const halfW = dy >= 0 ? 3 - Math.floor(dy * 0.5) : 3 - Math.floor((-dy) * 0.85);
      for (let dx = -halfW; dx <= halfW; dx++) {
        const isRim = Math.abs(dx) === halfW || Math.abs(dy) === 3;
        const isGem = Math.abs(dx) + Math.abs(dy) <= 1;
        const mat = isGem ? (dx === 0 && dy === 0 ? 'magicBright' : 'magicCyan') : (isRim ? 'gold' : 'roofBlue');
        put(dx, crestY + dy, crestZ, mat);
        if (isRim || isGem) put(dx, crestY + dy, crestZ + 1, isGem ? 'magicBright' : 'goldWarm');
      }
    }
    // 盾顶三叉小金冠
    put(-2, crestY + 4, crestZ, 'gold');
    put(0,  crestY + 4, crestZ, 'goldGlow');
    put(0,  crestY + 5, crestZ, 'gold');
    put(2,  crestY + 4, crestZ, 'gold');
    // 左右舒展金羽翼
    for (const sgn of [-1, 1]) {
      const wingPts = [
        [4, 0], [5, 1], [6, 1], [7, 2], [8, 2],
        [4, -1], [5, 0], [6, 0], [7, 1],
        [4, 1], [5, 2], [6, 2]
      ];
      for (const [wx, wy] of wingPts) {
        put(sgn * wx, crestY + wy, crestZ, wy >= 2 ? 'goldGlow' : 'gold');
      }
    }
    // 徽章下方南侧主燕尾战旗
    buildBanner(0, crestY - 4, crestZ + 0.5, 0, 1.5, 3.6);
  }

  /* ==================== 6. 模块五：北侧宏伟城堡传送门主楼（城堡主体完整展露！） ==================== */
  {
    const daisY = TERRACE_TOP_Y; // Y = 18（唯一主阶梯直登传送门高台！）
    const portalZ = toZ(-21.2);  // ≈ -38

    // 6.1 唯一宏伟北侧 7 级主阶梯 (宽 17 格，Z = -28 → -35, Y = 12 → 18)
    const stairHalfW = 8;
    const zStart = -28;
    const zEnd = -35;
    const steps = 7;
    for (let st = 0; st < steps; st++) {
      const curZ0 = zStart + ((zEnd - zStart) * st) / steps;
      const curZ1 = zStart + ((zEnd - zStart) * (st + 1)) / steps;
      const stepY = Math.round(FLOOR_Y + ((daisY - FLOOR_Y) * (st + 1)) / steps);
      for (let z = Math.floor(Math.min(curZ0, curZ1)); z <= Math.ceil(Math.max(curZ0, curZ1)); z++) {
        for (let x = -stairHalfW; x <= stairHalfW; x++) {
          const isRail = Math.abs(x) >= stairHalfW - 1;
          for (let y = FLOOR_Y + 1; y <= stepY; y++) {
            put(x, y, z, isRail ? 'stoneLight' : (Math.abs(x) <= 2 && y === stepY ? 'stoneSand' : 'stone'));
          }
          if (isRail) put(x, stepY + 1, z, st % 2 === 0 ? 'gold' : 'stoneLight');
        }
      }
    }
    // 北阶梯底端两侧迎宾水晶灯柱（紧贴阶梯护栏外侧，不占战斗圆场）
    for (const sgn of [-1, 1]) {
      const lx = sgn * (stairHalfW + 1);
      const lz = zStart;
      for (let y = FLOOR_Y + 1; y <= FLOOR_Y + 3; y++) put(lx, y, lz, y === FLOOR_Y + 3 ? 'gold' : 'stoneLight');
      put(lx, FLOOR_Y + 4, lz, 'magicCyan');
      put(lx, FLOOR_Y + 5, lz, 'magicBright');
    }

    // 6.2 宏伟城堡主楼基座与高台 (X: -14..14, Z: -34..-44, Y: 7..18) + 青晶符文带
    b.box(-14, BASE_Y, portalZ - 6, 14, daisY - 1, portalZ + 4, 'stone');
    b.box(-14, daisY,  portalZ - 6, 14, daisY,     portalZ + 4, 'stoneLight');
    b.box(-8,  daisY,  portalZ + 3, 8,  daisY,     portalZ + 3, 'magicCyan');
    b.box(-3,  daisY,  portalZ + 3, 3,  daisY,     portalZ + 3, 'magicBright');

    // 6.3 恢弘城堡主门楼主体立面 (X: -13..13, Y: 18..37) —— 完全展露、不被旁塔屋顶遮挡！
    const archCenterY = daisY + 5; // Y = 23
    const archR = 7.0;
    const keepHalfW = 13;          // 宽阔气派的 27 格城堡主立面！
    const keepTopY = 36;           // 城堡主楼顶面标高 Y = 36 (+24 格高于竞技场地面！)

    // 先构筑完整厚重的城堡主体石墙（空出中央传送门拱洞）
    for (let y = daisY + 1; y <= keepTopY; y++) {
      for (let x = -keepHalfW; x <= keepHalfW; x++) {
        const dy = Math.max(0, y - archCenterY);
        const r = Math.hypot(x, dy);
        if (r <= archR + 2.8) continue; // 留给下方的精雕传送门拱券与旋涡

        const ax = Math.abs(x);
        const isPilaster = ax === 10 || ax === 11 || ax === keepHalfW;
        const isGoldBand = y === daisY + 2 || y === 26 || y === 32 || y === keepTopY - 1;
        const isUpperWin = y >= 28 && y <= 31 && (ax === 7 || ax === 8 || ax === 12);

        for (let zz = portalZ - 5; zz <= portalZ + 1; zz++) {
          // 城堡内部保持中空以节省体素与导出体积
          if (zz > portalZ - 4 && zz < portalZ && ax < keepHalfW - 1 && y < keepTopY - 1) continue;

          const isFront = zz === portalZ + 1;
          let mat = 'stone';
          if (y === keepTopY) mat = 'stoneLight';
          else if (isGoldBand && isFront) mat = 'gold';
          else if (isUpperWin && isFront) mat = 'archRecess';
          else if (isPilaster && isFront) mat = 'stoneCarved';
          else if (isFront && ((x + y) & 3) === 0) mat = 'stoneLight';
          put(x, y, zz, mat);
        }
        // 外立面垂直突出扶壁石柱 (zz = portalZ + 2)
        if ((ax === 11 || ax === keepHalfW) && y <= keepTopY - 1) {
          put(x, y, portalZ + 2, isGoldBand ? 'gold' : 'stoneLight');
        }
      }
    }

    // 城堡主楼顶部悬挑女墙与雉堞垛口 (Y = 36..38)，彰显雄伟皇家堡垒轮廓！
    for (let x = -keepHalfW; x <= keepHalfW; x++) {
      put(x, keepTopY, portalZ + 2, 'stoneLight');
      if (Math.abs(x) >= 6 && Math.abs(x) % 2 === 1) {
        put(x, keepTopY + 1, portalZ + 2, 'stoneLight');
        put(x, keepTopY + 2, portalZ + 2, 'goldWarm');
      }
    }

    // 6.4 精雕半圆传送门拱券 + 内金环 + 三臂星界旋涡
    for (let y = daisY + 1; y <= archCenterY + Math.ceil(archR + 3.0); y++) {
      for (let x = -11; x <= 11; x++) {
        const dy = Math.max(0, y - archCenterY);
        const r = Math.hypot(x, dy);

        // 星界蓝青旋涡传送门洞
        if (r < archR - 0.55) {
          const ang = Math.atan2(y - archCenterY, x);
          const rn = r / (archR - 0.55);
          const swirl = Math.sin(ang * 3 - rn * 8.2);
          let pMat = 'portalDeep';
          if (rn < 0.24) pMat = 'magicBright';
          else if (rn < 0.48) pMat = swirl > 0.1 ? 'magicBright' : 'magicCyan';
          else if (rn < 0.72) pMat = swirl > 0.25 ? 'magicCyan' : (swirl > -0.25 ? 'crystalDeep' : 'portalDeep');
          else pMat = swirl > 0.55 ? 'crystalDeep' : 'portalDeep';

          put(x, y, portalZ - 1, pMat);
          put(x, y, portalZ,     rn < 0.26 ? 'magicBright' : pMat);
          put(x, y, portalZ - 2, 'archRecess');
          put(x, y, portalZ - 3, 'stone');
          put(x, y, portalZ - 4, 'stoneTrim');
          put(x, y, portalZ - 5, 'stone');
          continue;
        }

        // 内圈黄金拱环
        if (r <= archR + 0.55) {
          for (let zz = portalZ - 3; zz <= portalZ + 2; zz++) {
            put(x, y, zz, zz === portalZ + 2 ? 'goldGlow' : 'gold');
          }
          continue;
        }

        // 外圈辐射状雕石拱券
        if (r <= archR + 2.8) {
          const ang = Math.atan2(y - archCenterY, x);
          const voussoir = Math.floor((ang / Math.PI) * 14) % 2 === 0;
          const isOuterGold = r > archR + 2.2;
          for (let zz = portalZ - 4; zz <= portalZ + 2; zz++) {
            let mat = voussoir ? 'stoneLight' : 'stoneCarved';
            if (isOuterGold && zz >= portalZ + 1) mat = 'gold';
            put(x, y, zz, mat);
          }
        }
      }
    }

    // 拱顶拱心石巨型青晶菱钻 (Y = 31..33)
    const keystoneY = archCenterY + Math.round(archR + 1.5); // ≈ 32
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (Math.abs(dx) + Math.abs(dy) <= 1) {
          put(dx, keystoneY + dy, portalZ + 3, (dx === 0 && dy === 0) ? 'magicBright' : 'magicCyan');
        }
      }
    }

    // 6.5 城堡主楼顶蓝金阶梯山花与金翼座 (Y = 36..38)
    const gableY = keepTopY;
    b.box(-7, gableY,     portalZ - 3, 7, gableY,     portalZ + 2, 'stoneLight');
    b.box(-6, gableY + 1, portalZ - 3, 6, gableY + 1, portalZ + 2, 'roofBlue');
    b.box(-5, gableY + 2, portalZ - 2, 5, gableY + 2, portalZ + 2, 'gold');
    for (const sgn of [-1, 1]) {
      for (let k = 0; k < 4; k++) {
        put(sgn * (6 + k), gableY + 1 + Math.floor(k / 2), portalZ + 2, 'gold');
        put(sgn * (6 + k), gableY + 2 + Math.floor(k / 2), portalZ + 2, 'goldGlow');
      }
    }

    // 6.6 城堡主楼之巅：巨型八叉黄金皇冠 (Y = 39..46)
    const crownY = gableY + 3; // Y = 39
    const crownZ = portalZ - 0.5;
    const crownR = 4.6;
    for (let dz = -5; dz <= 5; dz++) {
      for (let dx = -5; dx <= 5; dx++) {
        const d = Math.hypot(dx, dz);
        if (d <= crownR + 0.4 && d >= crownR - 1.3) {
          const ang = Math.atan2(dx, dz);
          const isJewel = Math.abs(Math.sin(ang * 4)) < 0.16;
          put(dx, crownY,     crownZ + dz, 'gold');
          put(dx, crownY + 1, crownZ + dz, isJewel ? 'magicCyan' : 'gold');
        } else if (d < crownR - 1.3) {
          const domeH = Math.round(Math.sqrt(Math.max(0, 1 - (d / (crownR - 1.0)) ** 2)) * 3.2);
          for (let yy = 0; yy <= domeH; yy++) {
            put(dx, crownY + yy, crownZ + dz, yy >= domeH ? 'roofLight' : 'roofBlue');
          }
        }
      }
    }
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      const isFront = k === 0;
      const isDiag = k % 2 === 1;
      const prongH = isFront ? 6 : (isDiag ? 4 : 5);
      for (let h = 1; h <= prongH; h++) {
        const t = h / prongH;
        const pr = crownR + t * 1.15;
        const px = Math.sin(a) * pr;
        const pz = crownZ + Math.cos(a) * pr;
        put(px, crownY + 1 + h, pz, h === prongH ? 'goldGlow' : 'gold');
        if (isFront && h >= 2 && h <= prongH - 1) {
          put(px - 1, crownY + 1 + h, pz, 'gold');
          put(px + 1, crownY + 1 + h, pz, 'gold');
          if (h === 3) put(px, crownY + 1 + h, pz + 0.8, 'magicBright');
        }
      }
      const tipR = crownR + 1.25;
      put(Math.sin(a) * tipR, crownY + 2 + prongH, crownZ + Math.cos(a) * tipR, isFront ? 'magicBright' : 'goldGlow');
    }

    // 6.7 北门双主尖塔 —— 外移至 X=±17 且收窄半径至 r=3.9（屋顶绝不臃肿，完美衬托中央城堡主体！）
    for (const sgn of [-1, 1]) {
      const towerX = sgn * 17;
      // 城堡侧翼连廊桥接主楼 (X=±13..±17)
      b.box(Math.min(sgn * 13, towerX), BASE_Y + 1, portalZ - 3, Math.max(sgn * 13, towerX), NORTH_WALL_TOP_Y + 2, portalZ + 1, 'stone');
      b.box(Math.min(sgn * 13, towerX), NORTH_WALL_TOP_Y + 2, portalZ - 3, Math.max(sgn * 13, towerX), NORTH_WALL_TOP_Y + 2, portalZ + 1, 'stoneLight');
      b.box(Math.min(sgn * 13, towerX), NORTH_WALL_TOP_Y + 1, portalZ + 1, Math.max(sgn * 13, towerX), NORTH_WALL_TOP_Y + 1, portalZ + 1, 'gold');

      // 纤瘦高耸双主尖塔：塔身高达 Y=39，优雅瘦高蓝瓦尖顶 13 格直冲 Y=52，金刹至 Y=57！
      buildSlenderTower(towerX, portalZ, BASE_Y, 3.9, 39, 13, {
        eaveOverhang: 0.55,
        goldRibs: true,
        tallFinial: true,
        bannerAngle: 0,
        bannerW: 1.15,
        bannerH: 3.8
      });
    }

    // 6.8 双白大理石盔甲骑士雕像 (±8.65, -14.85) 立于北高台前缘，守护唯一主阶梯！
    for (const sgn of [-1, 1]) {
      const kx = toX(sgn * 8.65);
      const kz = toZ(-14.85);
      const kBaseY = TERRACE_TOP_Y; // Y = 18
      const kYaw = Math.atan2(-kx, -kz);

      fillLocalBox(kx, kBaseY, kz, kYaw, -2.6, 2.6, 0, 1, -2.6, 2.6, 'stone');
      fillLocalBox(kx, kBaseY, kz, kYaw, -2.0, 2.0, 1.5, 2, -2.0, 2.0, 'gold');
      fillLocalBox(kx, kBaseY, kz, kYaw, -1.8, 1.8, 2.5, 3, -1.8, 1.8, 'stoneLight');

      const sy = kBaseY + 3.5;
      fillLocalBox(kx, sy, kz, kYaw, -1.2, -0.3, 0, 3.2, -0.7, 0.7, 'marble');
      fillLocalBox(kx, sy, kz, kYaw,  0.3,  1.2, 0, 3.2, -0.7, 0.7, 'marble');
      fillLocalBox(kx, sy, kz, kYaw, -1.25, -0.25, 1.2, 1.9, -0.8, 0.85, 'armorSilver');
      fillLocalBox(kx, sy, kz, kYaw,  0.25,  1.25, 1.2, 1.9, -0.8, 0.85, 'armorSilver');
      fillLocalBox(kx, sy, kz, kYaw, -1.45, 1.45, 3.2, 4.1, -0.95, 0.95, 'gold');
      fillLocalBox(kx, sy, kz, kYaw, -1.6, 1.6, 4.1, 7.2, -1.0, 1.0, 'marble');
      fillLocalBox(kx, sy, kz, kYaw, -1.35, 1.35, 4.8, 6.8,  0.75, 1.2, 'armorSilver');
      fillLocalBox(kx, sy, kz, kYaw, -0.4, 0.4, 5.2, 6.4,  1.0, 1.3, 'gold');
      fillLocalBox(kx, sy, kz, kYaw, -2.5, -1.4, 6.0, 7.5, -1.0, 1.0, 'armorSilver');
      fillLocalBox(kx, sy, kz, kYaw,  1.4,  2.5, 6.0, 7.5, -1.0, 1.0, 'armorSilver');
      fillLocalBox(kx, sy, kz, kYaw, -2.5, -1.4, 7.3, 7.7, -0.8, 0.8, 'gold');
      fillLocalBox(kx, sy, kz, kYaw,  1.4,  2.5, 7.3, 7.7, -0.8, 0.8, 'gold');
      fillLocalBox(kx, sy, kz, kYaw, -1.5, 1.5, 1.0, 6.8, -1.45, -1.0, 'armorDark');
      fillLocalBox(kx, sy, kz, kYaw, -1.0, 1.0, 7.4, 9.6, -1.0, 1.0, 'marble');
      fillLocalBox(kx, sy, kz, kYaw, -0.85, 0.85, 8.2, 8.65, 0.85, 1.15, 'archRecess');
      fillLocalBox(kx, sy, kz, kYaw, -0.3, 0.3, 9.6, 11.1, -1.2, 0.8, 'gold');
      fillLocalBox(kx, sy, kz, kYaw, -0.25, 0.25, 10.6, 11.4, -0.8, 0.4, 'goldGlow');

      const shieldSide = -sgn;
      fillLocalBox(kx, sy, kz, kYaw, shieldSide * 1.4, shieldSide * 2.8, 2.4, 6.5, 0.9, 1.75, 'roofBlue');
      fillLocalBox(kx, sy, kz, kYaw, shieldSide * 1.9, shieldSide * 2.3, 2.6, 6.3, 1.4, 1.95, 'gold');
      fillLocalBox(kx, sy, kz, kYaw, shieldSide * 1.4, shieldSide * 2.8, 4.4, 4.9, 1.4, 1.95, 'gold');

      const spearSide = sgn;
      fillLocalBox(kx, sy, kz, kYaw, spearSide * 1.6, spearSide * 2.4, 4.2, 6.2, 0.1, 1.1, 'marble');
      fillLocalBox(kx, sy, kz, kYaw, spearSide * 2.2, spearSide * 2.6, 0.0, 12.6, 0.8, 1.2, 'wood');
      fillLocalBox(kx, sy, kz, kYaw, spearSide * 2.0, spearSide * 2.8, 11.2, 13.8, 0.7, 1.3, 'armorSilver');
      fillLocalBox(kx, sy, kz, kYaw, spearSide * 2.6, spearSide * 3.6, 11.6, 13.2, 0.8, 1.2, 'armorSilver');
      fillLocalBox(kx, sy, kz, kYaw, spearSide * 2.1, spearSide * 2.7, 13.8, 15.0, 0.8, 1.2, 'goldGlow');

      // 骑士雕像旁小型青晶魔力石柱 (±6.2, -16.8)
      const cxp = toX(sgn * 6.2);
      const czp = toZ(-16.8);
      for (let y = FLOOR_Y + 1; y <= TERRACE_TOP_Y + 2; y++) {
        put(cxp, y, czp, y === TERRACE_TOP_Y + 2 ? 'gold' : 'stoneLight');
        put(cxp + 1, y, czp, 'stone');
        put(cxp, y, czp + 1, 'stone');
      }
      buildCrystalCluster(cxp, TERRACE_TOP_Y + 3, czp, 0.65, kYaw);
    }
  }

  /* ==================== 7. 模块六：8 座高耸外八角角塔 + 2 座高挑斜向阁楼 + 北翼水晶簇 ==================== */
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 + Math.PI / 8;
    const tx = Math.round(Math.sin(a) * OCT_R);
    const tz = Math.round(Math.cos(a) * OCT_R);

    if (i === 0 || i === 7) {
      // SSE / SSW：高耸水晶冠顶角塔 (塔身高至 Y=30，水晶直冲 Y=39！)
      buildSlenderTower(tx, tz, BASE_Y, 3.8, 30, 0, {
        crystalTop: true,
        crystalScale: 1.2,
        yaw: a
      });
    } else if (i === 3 || i === 4) {
      // NNE / NNW：高耸北翼蓝顶尖塔 (塔身 Y=34 + 瘦高蓝瓦尖顶 12 格 + 金刹至 Y=51！)
      buildSlenderTower(tx, tz, BASE_Y, 3.8, 34, 12, {
        eaveOverhang: 0.55,
        goldRibs: true,
        tallFinial: true,
        bannerAngle: a,
        bannerW: 1.0,
        bannerH: 3.2
      });
    } else {
      // ESE / ENE / WNW / WSW：高耸外角蓝顶尖塔 (收瘦塔身 r=4.1，拉高至 Y=31..32，瘦高尖顶 11..12 格！)
      const tall = (i === 2 || i === 5);
      buildSlenderTower(tx, tz, BASE_Y, 4.1, tall ? 32 : 31, tall ? 12 : 11, {
        eaveOverhang: 0.55,
        goldRibs: true,
        bannerAngle: a,
        bannerW: 1.05,
        bannerH: 3.2
      });
    }
  }

  // 2 座斜向观景阁楼 (±135°) —— 高挑开放式四柱阁楼 (塔顶 Y=33 + 瘦高尖顶 9 格至 Y=45！)
  for (const sgn of [-1, 1]) {
    const ang = (sgn * 135 * Math.PI) / 180;
    const dR = 22.8 * S;
    buildSlenderTower(Math.round(Math.sin(ang) * dR), Math.round(Math.cos(ang) * dR), TERRACE_TOP_Y - 1, 2.7, 33, 9, {
      pavilion: true,
      eaveOverhang: 0.5,
      bannerAngle: ang + Math.PI
    });
  }

  // 北翼城墙顶 2 组魔力青晶簇 (立于增高后的 Y=26 北翼城墙顶！)
  for (const sgn of [-1, 1]) {
    buildCrystalCluster(toX(sgn * 14.8), NORTH_WALL_TOP_Y + 1, toZ(-20.4), 0.95, sgn * 0.4);
  }

  /* ==================== 8. 模块七：4 座四角烈焰金火盆 + 樱花树/绿树庭院 ==================== */
  // 8.1 4 座四角黄金圣火盆 (±130°, ±48°, R = 18.2*S, Y = TERRACE_TOP_Y + 1 = 19)
  for (const deg of [130, -130, 48, -48]) {
    const rad = (deg * Math.PI) / 180;
    const bx = Math.round(Math.sin(rad) * 18.2 * S);
    const bz = Math.round(Math.cos(rad) * 18.2 * S);
    const y0 = TERRACE_TOP_Y + 1;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (Math.abs(dx) + Math.abs(dz) <= 1) {
          put(bx + dx, y0, bz + dz, 'stoneLight');
          put(bx + dx, y0 + 2, bz + dz, 'gold');
        }
      }
    }
    put(bx, y0 + 1, bz, 'stoneCarved');
    put(bx, y0 + 2, bz, 'ember');
    put(bx, y0 + 3, bz, 'flameOuter');
    put(bx + 1, y0 + 3, bz, 'flameOuter');
    put(bx - 1, y0 + 3, bz, 'flameOuter');
    put(bx, y0 + 3, bz + 1, 'flameOuter');
    put(bx, y0 + 3, bz - 1, 'flameOuter');
    put(bx, y0 + 4, bz, 'flameInner');
    put(bx, y0 + 5, bz, 'flameInner');
  }

  // 8.2 风格化球簇树木生成器（略微挺拔配合拉高后的外城墙比例）
  function buildCourtyardTree(cx, baseY, cz, scale, isSakura) {
    const trunkH = Math.max(3, Math.round(2.7 * scale * S * 0.65));
    const trunkMat = isSakura ? 'woodDark' : 'wood';
    for (let y = 0; y < trunkH; y++) put(cx, baseY + y, cz, trunkMat);
    const blobs = [
      { ox: 0,    oy: trunkH + 1.3, oz: 0,    r: 1.65 * scale * S * 0.62 },
      { ox: 1.0,  oy: trunkH + 0.6, oz: 0.7,  r: 1.20 * scale * S * 0.62 },
      { ox: -0.9, oy: trunkH + 0.7, oz: -0.6, r: 1.15 * scale * S * 0.62 },
      { ox: 0.2,  oy: trunkH + 2.4, oz: -0.3, r: 1.00 * scale * S * 0.62 }
    ];
    for (const bl of blobs) {
      const ri = Math.ceil(bl.r);
      for (let dy = -ri; dy <= ri; dy++) {
        for (let dz = -ri; dz <= ri; dz++) {
          for (let dx = -ri; dx <= ri; dx++) {
            if (Math.hypot(dx, dy * 1.1, dz) > bl.r) continue;
            const n = rng();
            const mat = isSakura
              ? ((dy > 0 || n > 0.58) ? 'sakuraLight' : 'sakuraBase')
              : (dy > 0 ? (n > 0.45 ? 'leafG1' : 'leafG2') : (n > 0.5 ? 'leafG2' : 'leafG3'));
            put(cx + bl.ox + dx, baseY + bl.oy + dy, cz + bl.oz + dz, mat);
          }
        }
      }
    }
  }

  // 6 棵粉色樱花树（顺便装点原南/东/西侧高台庭院！）
  for (const t of [
    { deg: -142, r: 20.8, s: 1.08 },
    { deg:  142, r: 20.8, s: 1.08 },
    { deg: -120, r: 21.4, s: 0.98 },
    { deg:  120, r: 21.4, s: 0.98 },
    { deg:  -64, r: 20.4, s: 0.96 },
    { deg:   64, r: 20.4, s: 0.96 }
  ]) {
    const rad = (t.deg * Math.PI) / 180;
    buildCourtyardTree(Math.round(Math.sin(rad) * t.r * S), TERRACE_TOP_Y + 1, Math.round(Math.cos(rad) * t.r * S), t.s, true);
  }

  // 10 棵庭院绿树（含原东/西/南侧封闭高台上的自然绿化）
  for (const t of [
    { deg: -112, r: 19.4, s: 0.90 },
    { deg:  112, r: 19.4, s: 0.90 },
    { deg:  -76, r: 19.6, s: 0.95 },
    { deg:   76, r: 19.6, s: 0.95 },
    { deg:  -96, r: 20.2, s: 0.92 },
    { deg:   96, r: 20.2, s: 0.92 },
    { deg:  -34, r: 20.4, s: 1.02 },
    { deg:   34, r: 20.4, s: 1.02 },
    { deg:  -12, r: 20.8, s: 0.92 },
    { deg:   12, r: 20.8, s: 0.92 }
  ]) {
    const rad = (t.deg * Math.PI) / 180;
    buildCourtyardTree(Math.round(Math.sin(rad) * t.r * S), TERRACE_TOP_Y + 1, Math.round(Math.cos(rad) * t.r * S), t.s, false);
  }

  // 12 丛绿/粉灌木点缀环形高台
  for (const bu of [
    { deg: -55, r: 19.2, pink: false }, { deg: 55, r: 19.2, pink: false },
    { deg: -24, r: 19.0, pink: false }, { deg: 24, r: 19.0, pink: true  },
    { deg: -135, r: 19.2, pink: true }, { deg: 135, r: 19.2, pink: true },
    { deg: -84, r: 19.0, pink: true  }, { deg: 84, r: 19.0, pink: true  },
    { deg: -6,  r: 19.2, pink: false }, { deg: 6,  r: 19.2, pink: false },
    { deg: -126, r: 20.2, pink: true }, { deg: 126, r: 20.2, pink: true }
  ]) {
    const rad = (bu.deg * Math.PI) / 180;
    const bx = Math.round(Math.sin(rad) * bu.r * S);
    const bz = Math.round(Math.cos(rad) * bu.r * S);
    for (let dy = 0; dy <= 1; dy++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (Math.hypot(dx, dy * 1.2, dz) <= 1.35) {
            put(bx + dx, TERRACE_TOP_Y + 1 + dy, bz + dz, bu.pink ? (dy ? 'sakuraLight' : 'sakuraBase') : (dy ? 'leafG1' : 'leafG2'));
          }
        }
      }
    }
  }

  /* ==================== 9. 战斗地面纯平自检（确保 Y=FLOOR_Y+1 无任何凸起障碍） ==================== */
  let bumpedCount = 0;
  for (let z = -27; z <= 29; z++) {
    for (let x = -29; x <= 29; x++) {
      if (Math.hypot(x, z) <= 29.2) {
        const cell = b.get(x, FLOOR_Y + 1, z);
        if (cell && cell.id !== 0) bumpedCount++;
      }
    }
  }

  /* ==================== 10. 保存 v3 工程并配置最佳 3/4 视角 ==================== */
  const res = b.saveProject('圣辉竞技场', {
    camera: {
      target: [0, 22, -4],
      yaw: 0.42,
      pitch: 0.42,
      dist: 126
    }
  });

  const st = b.stats();
  const totalVoxels = st.solid || st.modified || 1;
  console.log('====================================================');
  console.log('✓ 圣辉竞技场（v2 高耸城堡精修版）生成完毕！');
  console.log('  文件:', res.file);
  console.log('  体积:', (res.bytes / 1024).toFixed(1), 'KB (v3 3D长方体压缩)');
  console.log('  体素总数:', totalVoxels, '  包围盒:', JSON.stringify(st.bounds));
  console.log('  区块数:', res.meta.chunkCount, '  战斗平地凸起检查(应为0):', bumpedCount);
  let officialCount = 0, custom667Count = 0;
  for (const m of st.materials) {
    if (m.id === 0) continue;
    if (m.is667) custom667Count += m.count; else officialCount += m.count;
  }
  console.log(`  官方真实方块占比: ${((officialCount / totalVoxels) * 100).toFixed(1)}% (${officialCount} 格)`);
  console.log(`  667 精调色块占比: ${((custom667Count / totalVoxels) * 100).toFixed(1)}% (${custom667Count} 格)`);
  console.log('====================================================');
}

buildSacredArena();
