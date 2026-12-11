#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
从 迷你世界方块ID表.xlsx 生成规范 CSV（data/迷你世界方块ID表.csv）
并同步生成离线镜像 app/js/blocks_data.js。

如果已存在 data/迷你世界方块ID表.csv 且传入 --from-csv，则直接以 CSV 为准刷新 blocks_data.js。
"""
import colorsys
import csv
import json
import os
import sys
import zipfile
import xml.etree.ElementTree as ET
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
XLSX_PATH = os.path.join(ROOT, '迷你世界方块ID表.xlsx')
REF_CSV_PATH = os.path.join(ROOT, '参考', '沙盒建筑', '玄洲界_方块工程', 'data', '方块ID对照表.csv')
OUT_CSV_PATH = os.path.join(ROOT, 'data', '迷你世界方块ID表.csv')
OUT_JS_PATH = os.path.join(ROOT, 'app', 'js', 'blocks_data.js')
NS = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'


def clamp(v, a, b):
    return a if v < a else (b if v > b else v)


def shift_hex(hx, rid):
    r = int(hx[1:3], 16) / 255.0
    g = int(hx[3:5], 16) / 255.0
    b = int(hx[5:7], 16) / 255.0
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    dh = (((rid * 37) % 11) - 5) * 0.004
    dl = (((rid * 53) % 9) - 4) * 0.012
    h = (h + dh) % 1.0
    l = clamp(l + dl, 0.14, 0.90)
    rr, gg, bb = colorsys.hls_to_rgb(h, l, s)
    return '#%02X%02X%02X' % (int(round(rr * 255)), int(round(gg * 255)), int(round(bb * 255)))


def load_curated():
    curated = {}
    if os.path.exists(REF_CSV_PATH):
        with open(REF_CSV_PATH, 'r', encoding='utf-8-sig') as f:
            for row in csv.DictReader(f):
                try:
                    rid = int(row['id'])
                    hx = row['hex'].strip().upper()
                    if not hx.startswith('#'):
                        hx = '#' + hx
                    curated[rid] = hx
                except Exception:
                    pass
    curated.update({
        1: '#24242A',     # 地心基石
        3: '#2E6F8E',     # 静态水
        5: '#E2601F',     # 静态岩浆
        10: '#35A8D8',    # 星能块
        11: '#E0A830',    # 静态蜂蜜
        41: '#4C9EE0',    # 静态星辉水
        42: '#5CB0F0',    # 动态星辉水
        200: '#8F5B4A',   # 樱桃木
        201: '#6E4E32',   # 落叶松木
        202: '#C8B48A',   # 白杨木
        203: '#7D3E2E',   # 红杉木
        204: '#9E7442',   # 楠木
        205: '#5A3E2A',   # 核桃木
        206: '#B58A55',   # 木板
        207: '#C97B3A',   # 秋叶橙木板
        208: '#EAE4D6',   # 象牙白木板
        209: '#B84A4A',   # 海棠红木板
        210: '#D96B38',   # 落日橙木板
        211: '#6B302C',   # 深栗红木板
        264: '#8C9196',   # 苍石灰木板
        411: '#C4C8CE',   # 铁块
        424: '#D8B86A',   # 精制黄砖
        501: '#9B9B95',   # 精制石砖
        632: '#BFE3EE',   # 透明玻璃块
        633: '#A8D4E4',   # 玻璃块
        649: '#C8E9F2',   # 透明玻璃片
        650: '#B0D9E8',   # 玻璃片
        1206: '#B4DCE8',  # 透明硬质玻璃块
        1207: '#9BC8D8',  # 硬质玻璃块
        10007: '#EBC446', # 纯金块
        10008: '#5ED8E6', # 钻石块
    })
    return curated


RULES = [
    (['透明玻璃', '玻璃片', '玻璃窗', '硬质玻璃'], '#BFE3EE', 0.40),
    (['玻璃灯'], '#F5DF9A', 0.85),
    (['玻璃'], '#A8D4E4', 0.48),
    (['静态星辉水', '动态星辉水'], '#4C9EE0', 0.72),
    (['静态水'], '#2E6F8E', 0.70),
    (['静态蜂蜜'], '#E0A830', 0.80),
    (['静态岩浆', '炽炎', '火炉', '篝火', '火炬'], '#E05A28', 1.0),
    (['脆冰', '自然冰', '镜冰', '永冻冰'], '#A9D6E8', 0.76),
    (['冰灯'], '#BEE8F8', 0.90),
    (['冰'], '#9ECDE0', 0.85),
    (['象牙白', '白色', '白墙', '白杨', '白化', '雪', '棉花', '棉毡', '云团', '彩云'], '#E8E4DA', 1.0),
    (['煤乌黑', '黑色', '黑晶', '黑石', '黑凝浆', '基石-钢板'], '#2C2E36', 1.0),
    (['深栗红'], '#6B2F2B', 1.0),
    (['胭脂红'], '#A83244', 1.0),
    (['海棠红'], '#C24D52', 1.0),
    (['赫赤红', '朱砂', '红砖', '红色', '红烛', '红杉', '红土', '红沙', '新春', '春节', '福字', '对联'], '#B84438', 1.0),
    (['落日橙'], '#D96B38', 1.0),
    (['秋叶橙', '橙色'], '#CC7A36', 1.0),
    (['柠檬黄'], '#DEC64A', 1.0),
    (['鹅毛黄', '琥珀', '蜂蜜', '黄金', '纯金', '黄铜', '黄钟', '银杏', '油菜', '蒲公英', '玉米', '香蕉', '灯', '蜡烛', '曙光', '荧光'], '#DFBA56', 1.0),
    (['黄砖', '黄沙', '黄色', '砂岩', '砂土'], '#D2B87A', 1.0),
    (['浅苍灰'], '#B2B7BD', 1.0),
    (['苍石灰', '灰色', '水泥', '混凝土', '石质', '精制石', '粗制石', '石砖', '岩石', '石柱', '柱顶', '石碑', '碎石'], '#8E9196', 1.0),
    (['青石', '青碧'], '#687C86', 1.0),
    (['天青蓝', '宝石蓝', '蓝色', '蓝花', '钻石', '海洋', '星能', '星辉', '星瞳', '星辰', '蓝粉', '钴'], '#4888C2', 1.0),
    (['青莲紫', '紫荧', '紫苏', '紫色', '紫线', '薰衣草', '虚空', '魔古', '蘑古', '咒岩'], '#7D5894', 1.0),
    (['粉色', '桃花', '粉蝶', '月季', '公主', '珊瑚', '童话'], '#D47B96', 1.0),
    (['翡翠绿', '松花绿', '绿色', '草', '叶', '竹', '苔藓', '蕨', '仙人掌', '灌木', '荷', '芦苇', '水藻', '浮萍', '海带', '青瓜', '水稻', '荆棘', '爬山虎', '圣诞树'], '#5C8D4B', 1.0),
    (['钛合金', '钛矿', '铁', '钢', '铝', '锂', '锰', '铜', '科幻', '实验室'], '#8C96A4', 1.0),
    (['星球岩'], '#6B6278', 1.0),
    (['硫黄'], '#C5A030', 1.0),
    (['云母'], '#C6BFB6', 1.0),
    (['樱桃木', '胡杨', '核桃', '楠木', '松木', '木板', '木纹', '木门', '木窗', '木床', '木桩', '木围栏', '树枝', '树干', '乔木', '原木', '书柜', '桌', '椅', '柜', '屏风', '床', '沙发', '中式', '巧克力', '土', '泥', '棕', '陶', '罐', '箱', '蜂巢'], '#9E7348', 1.0),
    (['现代', '简约'], '#B8BCC2', 1.0),
]

CAT_DEFAULTS = {
    '基础方块': '#848278',
    '建材': '#9A968E',
    '多边形方块': '#A89476',
    '家具': '#A67C52',
    '装饰': '#C48E5A',
    '容器': '#946E46',
    '植被': '#5E8A4A',
    '机关/功能': '#5686B0',
}


def pick_style(curated, rid, name, cat):
    if rid in curated:
        alpha = 1.0
        if rid in (3, 41, 42):
            alpha = 0.70
        elif rid == 11:
            alpha = 0.80
        elif rid in (123, 131):
            alpha = 0.78
        elif rid in (632, 633, 649, 650, 1206, 1207):
            alpha = 0.40
        return curated[rid], alpha
    for kws, hx, a in RULES:
        if any(k in name for k in kws):
            return shift_hex(hx, rid), a
    return shift_hex(CAT_DEFAULTS.get(cat, '#8E8E96'), rid), 1.0


def csv_escape(s):
    s = str(s)
    if ',' in s or '"' in s or '\n' in s or '\r' in s:
        return '"' + s.replace('"', '""') + '"'
    return s


def write_js_mirror(csv_text):
    with open(OUT_JS_PATH, 'w', encoding='utf-8', newline='\n') as f:
        f.write('/* 由 data/迷你世界方块ID表.csv 自动生成的离线镜像；服务模式下 server.js 会直接实时读取该 CSV */\n')
        f.write('window.SBW_BLOCK_CSV = ' + json.dumps(csv_text, ensure_ascii=False) + ';\n')


def main():
    if '--from-csv' in sys.argv:
        with open(OUT_CSV_PATH, 'r', encoding='utf-8-sig') as f:
            txt = f.read()
        write_js_mirror(txt)
        print('Synced blocks_data.js from', OUT_CSV_PATH)
        return

    curated = load_curated()
    rows_out = []
    seen_ids = set()

    with zipfile.ZipFile(XLSX_PATH) as z:
        ss = [
            ''.join(t.text or '' for t in si.iter(NS + 't'))
            for si in ET.fromstring(z.read('xl/sharedStrings.xml'))
        ]
        sh1 = ET.fromstring(z.read('xl/worksheets/sheet1.xml'))
        for r in sh1.iter(NS + 'row'):
            if r.attrib.get('r') == '1':
                continue
            vals = {}
            for c in r:
                ref = ''.join(ch for ch in c.attrib.get('r', '') if ch.isalpha())
                t = c.attrib.get('t')
                v = c.find(NS + 'v')
                vals[ref] = ss[int(v.text)] if (t == 's' and v is not None) else (v.text if v is not None else '')
            if not vals.get('A'):
                continue
            rid = int(float(vals['A']))
            if rid in seen_ids:
                continue
            seen_ids.add(rid)
            name = vals.get('B', '').strip()
            cat = vals.get('C', '').strip() or '基础方块'
            note = vals.get('D', '').strip()
            color, alpha = pick_style(curated, rid, name, cat)
            rows_out.append((rid, name, cat, color, alpha, 0, note))

    os.makedirs(os.path.dirname(OUT_CSV_PATH), exist_ok=True)
    lines = ['id,name,category,color,alpha,data,note']
    for rid, name, cat, color, alpha, data, note in rows_out:
        a_str = '1' if alpha == 1.0 else ('%.2f' % alpha).rstrip('0').rstrip('.')
        lines.append(','.join([
            str(rid),
            csv_escape(name),
            csv_escape(cat),
            color,
            a_str,
            str(data),
            csv_escape(note),
        ]))

    csv_text = '\r\n'.join(lines) + '\r\n'
    with open(OUT_CSV_PATH, 'w', encoding='utf-8-sig', newline='') as f:
        f.write(csv_text)
    write_js_mirror(csv_text)

    cats = Counter(r[2] for r in rows_out)
    print('Generated', len(rows_out), 'blocks ->', OUT_CSV_PATH)
    print('Offline mirror ->', OUT_JS_PATH)
    print('Categories:', dict(cats))


if __name__ == '__main__':
    main()
