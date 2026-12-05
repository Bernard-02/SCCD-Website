// 師資詳情的清單可自訂（user 2026-12-04「跟 SCAID 一樣，學歷等 title 可以 custom、不要寫死」）：
// 每位老師底下一張子表 faculty_sections（O2M，faculty.sections）＝一個清單一列：標題英／中＋一筆一筆（年份＋說明英／中），
// 老師表單裡新增、改名、拖曳排序。說明「第幾行＝第幾欄」（前台 faculty-slide-in.js renderEntryRow）。
//
// 1) 建表＋關聯＋Public 讀（只新增）
// 2) 把舊的四個固定欄位（educations／journey／experiences／awards）轉成清單：只轉「還沒有任何清單」的老師（重跑不會重複）
// 3) 舊欄位只藏不刪（正式站舊版前台還在讀）；新版前台上線後才跑 --drop 刪掉
//
// 先看會做什麼：node scripts/setup-faculty-sections.cjs --dry
// 真的做：      node scripts/setup-faculty-sections.cjs
// 新版前台上線後：node scripts/setup-faculty-sections.cjs --drop
// token：scripts/.directus-token（gitignore）或環境變數 DIRECTUS_TOKEN。

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // *.usc.edu.tw 萬用憑證對不上裸連線
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const token = (process.env.DIRECTUS_TOKEN || fs.readFileSync('scripts/.directus-token', 'utf8')).trim();
const BASE = 'https://sccdadmin.usc.edu.tw';
const H = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
const SECTIONS = 'faculty_sections';
const OLD = ['educations', 'journey', 'experiences', 'awards'];
const DRY = process.argv.includes('--dry');
const DROP = process.argv.includes('--drop');

const api = async (method, p, body) => {
  if (DRY && method !== 'GET') { console.log(`  [dry] ${method} ${p}`); return { ok: true, status: 200, json: { data: {} } }; }
  const res = await fetch(`${BASE}${p}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { ok: res.ok, status: res.status, json };
};
const must = (r, what) => { if (!r.ok) { console.error(`✗ ${what}失敗`, r.status, JSON.stringify(r.json).slice(0, 400)); process.exit(1); } return r.json.data; };
const zh = t => [{ language: 'zh-TW', translation: t }];
const input = (field, label, note, iface = 'input', type = 'string') => ({ field, type, meta: { interface: iface, width: 'half', translations: zh(label), note } });

const ENTRIES = {
  field: 'entries', type: 'json', schema: {},
  meta: { interface: 'list', special: ['cast-json'], width: 'full', translations: zh('內容（一筆＝年份＋說明）'),
    note: '說明一行＝詳情卡一欄：有年份＝年份｜第一行（寬）｜第二行；沒年份＝第一行（寬）｜第二行｜第三行。英中同一行對齊（例：學歷＝學校（國家）↵科系↵學位）。',
    options: { template: '{{year}} {{textZh}}', addLabel: '新增一筆', fields: [
      input('year', '年份', '可以不填；區間寫 2013-2018、至今寫 2025-'),
      input('textEn', '說明（英）', null, 'input-multiline', 'text'),
      input('textZh', '說明（中）', null, 'input-multiline', 'text'),
    ] } },
};
const SECTION_FIELDS = [
  { field: 'id', type: 'integer', meta: { hidden: true, interface: 'input', readonly: true }, schema: { is_primary_key: true, has_auto_increment: true } },
  { field: 'sort', type: 'integer', schema: {}, meta: { interface: 'input', hidden: true } },
  { field: 'faculty', type: 'uuid', schema: { is_nullable: true },   // faculty.id 是 uuid（整數＝MySQL 外鍵建不起來）
    meta: { interface: 'select-dropdown-m2o', hidden: true, translations: zh('所屬老師') } },
  { field: 'titleEn', type: 'string', schema: {}, meta: { interface: 'input', width: 'half', translations: zh('清單標題（英）'), note: '例：Education；只填一種語言也可以' } },
  { field: 'titleZh', type: 'string', schema: {}, meta: { interface: 'input', width: 'half', translations: zh('清單標題（中）'), note: '例：學歷' } },
  ENTRIES,
];

// ── 舊資料 → 清單（排法同前台 faculty-slide-in.js 原本的 renderEducationRow／renderExperienceRow／renderAwardRow）──
const s = v => (v ?? '').toString().trim();
function yearRange(start, end, isPresent) {   // 同前台舊 formatYearRange
  const a = s(start), b = s(end);
  if (!a && !b) return '';
  if (isPresent && a) return `${a}-`;
  if (!b || b === a) return a;
  if (!a) return b;
  return `${a}-${b}`;
}
// 一欄一行；中間空的欄保留空行（行號＝欄位），尾端空行去掉
const lines = cols => { const out = cols.map(s); while (out.length && !out[out.length - 1]) out.pop(); return out.join('\n'); };
function entry(year, en, zhCols) { return { year, textEn: lines(en), textZh: lines(zhCols) }; }

function sectionsOf(row, withCountry) {
  const out = [];
  const add = (titleEn, titleZh, items, toEntry) => {
    const entries = (Array.isArray(items) ? items : []).map(toEntry).filter(e => e.textEn || e.textZh || e.year);
    if (entries.length) out.push({ faculty: row.id, sort: out.length + 1, titleEn, titleZh, entries });
  };
  add('Education', '學歷', row.educations, i => {
    const school = withCountry(i.country, s(i.schoolEn), s(i.schoolZh));
    return entry('', [school.en, i.majorEn, i.degreeEn], [school.zh, i.majorZh, i.degreeZh]);
  });
  const exp = i => entry(yearRange(i.startYear, i.endYear, i.isPresent), [i.organizationEn, i.roleEn], [i.organizationZh, i.roleZh]);
  add('Journey', '歷程', row.journey, exp);
  add('Experience', '經歷', row.experiences, exp);
  add('Awards', '榮譽', row.awards, i => {
    const name = withCountry(i.country, s(i.nameEn), s(i.nameZh));
    return entry(yearRange(i.startYear, i.endYear), [name.en, i.categoryEn], [name.zh, i.categoryZh]);
  });
  return out;
}

async function main() {
  console.log(DRY ? '── dry run：只讀取、不寫入 ──' : '── 寫入後台 ──');

  if (DROP) {
    for (const f of OLD) {
      if (!(await api('GET', `/fields/faculty/${f}`)).ok) { console.log(`↷ 舊欄位已不在：${f}`); continue; }
      must(await api('DELETE', `/fields/faculty/${f}`), `刪 ${f}`);
      console.log(`✓ 刪舊欄位：${f}`);
    }
    return;
  }

  // 1) 子表＋老師表單上的清單欄＋關聯
  if ((await api('GET', `/collections/${SECTIONS}`)).ok) console.log(`↷ 表已存在：${SECTIONS}`);
  else {
    must(await api('POST', '/collections', { collection: SECTIONS, schema: {}, fields: SECTION_FIELDS,
      meta: { hidden: true, icon: 'format_list_bulleted', sort_field: 'sort', display_template: '{{titleZh}} {{titleEn}}', translations: zh('師資的清單'), note: '從「師資」的老師裡面新增' } }), '建表');
    console.log(`✓ 建表：${SECTIONS}`);
  }
  if ((await api('GET', '/fields/faculty/sections')).ok) console.log('↷ 欄位已存在：faculty.sections');
  else {
    must(await api('POST', '/fields/faculty', { field: 'sections', type: 'alias', meta: { special: ['o2m'], interface: 'list-o2m', width: 'full', sort: 20,
      translations: zh('清單（學歷、經歷…可以自己加）'),
      note: '詳細卡名字下面的清單：一個清單＝標題＋一筆一筆（年份＋說明），可以自己新增、改標題、拖曳排序；一筆都沒有的清單前台不出',
      options: { template: '{{titleZh}} {{titleEn}}', enableCreate: true, enableSelect: false } } }), '加 faculty.sections');
    const rel = await api('POST', '/relations', { collection: SECTIONS, field: 'faculty', related_collection: 'faculty',
      meta: { one_field: 'sections', sort_field: 'sort', one_deselect_action: 'delete' }, schema: { on_delete: 'CASCADE' } });
    // 關聯沒建起來＝faculty.sections 變成查不到的欄位，fields=* 整個 500（線上師資頁抓不到資料，12-04 踩過）→ 立刻拿掉
    if (!rel.ok) await api('DELETE', '/fields/faculty/sections');
    must(rel, '建關聯（已拿掉 faculty.sections）');
    console.log('✓ 加欄位＋關聯：faculty.sections → faculty_sections');
  }

  // 2) Public 讀：照 ui_labels 現有的公開讀取權限抄
  const perms = must(await api('GET', `/permissions?limit=-1&filter[action][_eq]=read&filter[collection][_in]=ui_labels,${SECTIONS}`), '讀權限清單');
  for (const ref of perms.filter(p => p.collection === 'ui_labels')) {
    if (perms.some(p => p.collection === SECTIONS && p.policy === ref.policy)) { console.log('↷ Public 讀取已存在'); continue; }
    must(await api('POST', '/permissions', { collection: SECTIONS, action: 'read', fields: ['*'], permissions: {}, validation: {}, policy: ref.policy }), '開讀取');
    console.log('✓ 開 Public 讀取');
  }

  // 3) 舊資料轉清單（行政人員的舊欄位本來就藏著、不轉）
  const { withCountry } = await import(pathToFileURL(path.resolve('js/data/country-names.js')).href);
  const haveSec = (await api('GET', '/fields/faculty/sections')).ok;   // dry run 時還沒建
  const rows = must(await api('GET', `/items/faculty?limit=-1&fields=id,facultyType,person.nameZh,${haveSec ? 'sections,' : ''}${OLD.join(',')}`), '讀師資');
  const todo = rows.filter(r => r.facultyType !== 'admin' && !(r.sections || []).length).map(r => [r, sectionsOf(r, withCountry)]).filter(([, secs]) => secs.length);
  if (DRY && todo[0]) console.log('  [dry] 轉換範例：', JSON.stringify(todo[0][1].map(x => ({ title: `${x.titleEn} ${x.titleZh}`, first: x.entries[0] })), null, 1));
  for (const [r, secs] of todo) {
    must(await api('POST', `/items/${SECTIONS}`, secs), `轉 ${r.person?.nameZh || r.id}`);
    console.log(`✓ 轉清單：${r.person?.nameZh || r.id}（${secs.map(x => `${x.titleZh} ${x.entries.length}`).join('／')}）`);
  }
  if (!todo.length) console.log('↷ 沒有要轉的（有資料的老師都已經有清單）');

  // 4) 舊欄位藏起來（資料留著：正式站舊版前台還在讀；新版上線後 --drop）
  for (const f of OLD) {
    const cur = await api('GET', `/fields/faculty/${f}`);
    if (!cur.ok || cur.json.data.meta?.hidden) { console.log(`↷ 舊欄位已藏／不在：${f}`); continue; }
    must(await api('PATCH', `/fields/faculty/${f}`, { meta: { hidden: true, conditions: null } }), `藏 ${f}`);
    console.log(`✓ 藏舊欄位：${f}`);
  }
}

main().catch(e => { console.error(e); process.exit(1); });
