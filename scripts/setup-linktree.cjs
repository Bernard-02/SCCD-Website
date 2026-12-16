// 連結頁（linktree）後台，兩套（user 2026-12-04）：public /links＝資料夾「連結頁 Links」（linktree＋linktree_categories）、
// 學生版 /hello＝資料夾「學生連結頁 Student Links」（linktree_students＋linktree_students_categories）。
// 每套＝連結＋分類兩張表、開 Public 讀取、一個編輯角色（登入後只看得到自己那套）。前台 js/modules/pages/links.js 讀它。
// 2026-12-12 每套再加自己的 footer（user「兩個 links 的 footer 是可以 custom 的，不是 share 同一個」）：
//   <links>_footer＝項目（欄位照抄全站 footer_items，少了「所屬分頁」）、<links>_footer_settings＝單筆，辦公時間。
//   第一次建好時抄全站 footer「dept」分頁的項目＋說明文字當起點。前台 js/modules/ui/footer-content.js 讀它。
//   不放進全站 footer_tabs：正式站舊前台會把每一筆分頁都排進全站 footer
// 安全版：只「新增」——表／欄位／權限／角色已存在就跳過，不動已填的連結。
//
// 先看會做什麼：node scripts/setup-linktree.cjs --dry
// 真的做：      node scripts/setup-linktree.cjs
// 帳號不在這裡建：後台「使用者」新增帳號、角色選「連結頁編輯」或「學生連結頁編輯」。
// token：scripts/.directus-token（gitignore）或環境變數 DIRECTUS_TOKEN。

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // *.usc.edu.tw 萬用憑證對不上裸連線
const fs = require('fs');

const token = (process.env.DIRECTUS_TOKEN || fs.readFileSync('scripts/.directus-token', 'utf8')).trim();
const BASE = 'https://sccdadmin.usc.edu.tw';
const H = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
const SETS = [
  { folder: 'linktree_folder', links: 'linktree', cats: 'linktree_categories', editor: '連結頁編輯', name: '連結頁 Links', path: '/links', sort: 20 },
  { folder: 'linktree_students_folder', links: 'linktree_students', cats: 'linktree_students_categories', editor: '學生連結頁編輯', name: '學生連結頁 Student Links', path: '/hello', sort: 21 },
];
const DRY = process.argv.includes('--dry');

const api = async (method, path, body) => {
  if (DRY && method !== 'GET') { console.log(`  [dry] ${method} ${path}`); return { ok: true, status: 200, json: { data: {} } }; }
  const res = await fetch(`${BASE}${path}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { ok: res.ok, status: res.status, json };
};
const must = (r, what) => { if (!r.ok) { console.error(`✗ ${what}失敗`, r.status, JSON.stringify(r.json).slice(0, 400)); process.exit(1); } return r.json.data; };
const zh = t => [{ language: 'zh-TW', translation: t }];

const ID = { field: 'id', type: 'integer', meta: { hidden: true, interface: 'input', readonly: true }, schema: { is_primary_key: true, has_auto_increment: true } };
const SORT = { field: 'sort', type: 'integer', schema: {}, meta: { interface: 'input', hidden: true } };
const text = (field, label, note) => ({ field, type: 'string', schema: {}, meta: { interface: 'input', width: 'half', translations: zh(label), note } });
const CAT_TEMPLATE = '{{nameZh}} {{nameEn}}';

// footer 項目欄位＝全站 footer_items 的定義照抄（介面／條件／說明都一樣），拿掉 id（用本檔的 ID）與所屬分頁
let FOOTER_FIELDS = [];
const copyField = (x) => ({ field: x.field, type: x.type,
  meta: Object.fromEntries(Object.entries(x.meta || {}).filter(([k]) => k !== 'id' && k !== 'collection')),
  schema: { is_nullable: x.schema?.is_nullable ?? true, default_value: x.schema?.default_value ?? null } });
const footerOf = (set) => ({ items: `${set.links}_footer`, settings: `${set.links}_footer_settings` });

const collectionsOf = (set) => [
  ...linkCollectionsOf(set),
  { collection: footerOf(set).items, meta: { group: set.folder, sort: 3, icon: 'call_to_action', sort_field: 'sort', display_template: '{{labelZh}} {{labelEn}} {{url}}',
      translations: zh('頁尾項目 Footer'),
      note: `網站 ${set.path} 右下 footer 鈕打開的內容（只有這一頁用，跟全站頁尾分開）：新增一列＝多一項，拖曳左邊把手排順序；社群圖示會排成一列。存檔後重新整理網頁即生效。` },
    fields: FOOTER_FIELDS },
  { collection: footerOf(set).settings, meta: { group: set.folder, sort: 4, icon: 'schedule', singleton: true, translations: zh('頁尾辦公時間 Office Hours'),
      note: `網站 ${set.path} footer 最下面那段（對齊右下 footer 鈕）。` },
    fields: [{ field: 'note', type: 'text', schema: {}, meta: { interface: 'input-multiline', width: 'full', translations: zh('辦公時間'),
      note: '第一行＝粗體標題，其餘照換行顯示；留空＝不顯示' } }] },
];
const linkCollectionsOf = (set) => [
  { collection: set.links, meta: { group: set.folder, sort: 1, icon: 'link', sort_field: 'sort', display_template: '{{titleZh}} {{titleEn}}', translations: zh('連結 Links'),
      note: `網站 ${set.path} 頁的連結：新增一列＝多一張卡，拖曳左邊把手排順序（同分類內照這個順序）。存檔後重新整理網頁即生效。` },
    fields: [SORT, text('titleEn', '標題（英）', '英文、中文可只填一個'), text('titleZh', '標題（中）', null), {
      field: 'url', type: 'string', schema: { is_nullable: false },
      meta: { interface: 'input', width: 'full', required: true, translations: zh('網址'), note: 'https:// 開頭（或 mailto:／tel:）',
        validation: { url: { _regex: '^(https?://|mailto:|tel:)' } }, validation_message: '網址要以 https://、http://、mailto: 或 tel: 開頭',
        options: { placeholder: 'https://' } },
    }] },
  { collection: set.cats, meta: { group: set.folder, sort: 2, icon: 'label', sort_field: 'sort', display_template: CAT_TEMPLATE, translations: zh('分類 Categories'),
      note: '連結頁左欄的分類標題（像課程的必修／選修）：拖曳排序＝頁面上由上到下的順序。' },
    fields: [SORT, text('nameEn', '分類（英）', null), text('nameZh', '分類（中）', null)] },
];
const CATEGORY_FIELD = {
  field: 'category', type: 'integer', schema: {},
  meta: { interface: 'select-dropdown-m2o', special: ['m2o'], width: 'full', translations: zh('分類'), note: '沒選＝排在最後、不顯示分類標題',
    options: { template: CAT_TEMPLATE }, display: 'related-values', display_options: { template: CAT_TEMPLATE } },
};

async function setupSet(set) {
  console.log(`\n── ${set.name}（${set.path}）──`);
  const cols = collectionsOf(set);

  // 1) 資料夾（全站設定之後、人名庫等 pool 之前）
  if ((await api('GET', `/collections/${set.folder}`)).ok) console.log(`↷ 資料夾已存在：${set.folder}`);
  else {
    must(await api('POST', '/collections', { collection: set.folder, schema: null, meta: { sort: set.sort, icon: 'link', collapse: 'open', translations: zh(set.name) } }), '建資料夾');
    console.log(`✓ 建資料夾：${set.folder}`);
  }

  // 2) 兩張表（linktree 12-04 第一版建在最外層＝搬進資料夾；只在還沒歸資料夾時動 meta）
  for (const c of cols) {
    const cur = await api('GET', `/collections/${c.collection}`);
    if (!cur.ok) {
      must(await api('POST', '/collections', { collection: c.collection, schema: {}, meta: c.meta, fields: [ID, ...c.fields] }), `建表 ${c.collection}`);
      console.log(`✓ 建表：${c.collection}`);
    } else if (cur.json.data.meta?.group !== set.folder) {
      must(await api('PATCH', `/collections/${c.collection}`, { meta: c.meta }), `搬 ${c.collection} 進資料夾`);
      console.log(`✓ 搬進資料夾：${c.collection}`);
    } else console.log(`↷ 表已存在：${c.collection}`);
  }

  // 3) 連結的分類欄（M2O → 分類；分類刪掉＝連結留著、變沒分類）
  if ((await api('GET', `/fields/${set.links}/category`)).ok) console.log('↷ 欄位已存在：category');
  else {
    must(await api('POST', `/fields/${set.links}`, CATEGORY_FIELD), '加分類欄');
    must(await api('POST', '/relations', { collection: set.links, field: 'category', related_collection: set.cats, schema: { on_delete: 'SET NULL' }, meta: {} }), '建分類關聯');
    console.log('✓ 加欄位：category（→ 分類）');
  }
  // 3b) footer 社群圖示 → 檔案（同全站 footer_items：檔案刪掉＝欄位清空）
  const fItems = footerOf(set).items;
  if ((await api('GET', `/relations/${fItems}/iconFile`)).ok) console.log('↷ 關聯已存在：iconFile');
  else {
    must(await api('POST', '/relations', { collection: fItems, field: 'iconFile', related_collection: 'directus_files', schema: { on_delete: 'SET NULL' }, meta: {} }), '建圖示關聯');
    console.log('✓ 建關聯：iconFile（→ 檔案）');
  }

  // 4) Public 讀取：照 ui_labels 現有的公開讀取權限抄（同 setup-coming-soon.cjs）
  const names = cols.map(c => c.collection);
  const perms = must(await api('GET', `/permissions?limit=-1&filter[action][_eq]=read&filter[collection][_in]=ui_labels,${names}`), '讀權限清單');
  const publicReads = perms.filter(p => p.collection === 'ui_labels');
  if (!publicReads.length) { console.error('✗ 找不到 ui_labels 的讀取權限可以照抄，請到後台手動開 Public 讀取'); process.exit(1); }
  for (const ref of publicReads) for (const col of names) {
    if (perms.some(p => p.collection === col && p.policy === ref.policy)) { console.log(`↷ Public 讀取已存在：${col}`); continue; }
    must(await api('POST', '/permissions', { collection: col, action: 'read', fields: ['*'], permissions: {}, validation: {}, policy: ref.policy }), `開 ${col} 讀取`);
    console.log(`✓ 開 Public 讀取：${col}`);
  }

  // 5) 編輯角色：policy（可進後台、非管理員）＋這套兩張表的增刪改讀，掛到同名角色上
  const pol = must(await api('GET', `/policies?filter[name][_eq]=${encodeURIComponent(set.editor)}&fields=id`), '讀 policy');
  let policyId = pol[0]?.id;
  if (policyId) console.log(`↷ policy 已存在：${set.editor}`);
  else {
    policyId = must(await api('POST', '/policies', { name: set.editor, icon: 'link', app_access: true, admin_access: false, enforce_tfa: false,
      description: `只能編輯「${set.name}」` }), '建 policy').id;
    console.log(`✓ 建 policy：${set.editor}`);
  }
  const have = DRY && !pol[0] ? [] : must(await api('GET', `/permissions?limit=-1&filter[policy][_eq]=${policyId}&fields=collection,action`), '讀編輯權限');
  for (const col of names) for (const action of ['create', 'read', 'update', 'delete']) {
    if (have.some(p => p.collection === col && p.action === action)) { console.log(`↷ 編輯權限已存在：${col} ${action}`); continue; }
    must(await api('POST', '/permissions', { collection: col, action, fields: ['*'], permissions: {}, validation: {}, policy: policyId }), `開 ${col} ${action}`);
    console.log(`✓ 開編輯權限：${col} ${action}`);
  }
  const role = must(await api('GET', `/roles?filter[name][_eq]=${encodeURIComponent(set.editor)}&fields=id`), '讀角色');
  if (role[0]) console.log(`↷ 角色已存在：${set.editor}`);
  else {
    must(await api('POST', '/roles', { name: set.editor, icon: 'link', description: `登入後只看得到「${set.name}」`, policies: [{ policy: policyId }] }), '建角色');
    console.log(`✓ 建角色：${set.editor}（後台「使用者」新增帳號時選它）`);
  }

  // 6) footer 起始內容：還空著才抄全站 footer「dept」分頁（項目＋說明文字）；之後各自改、不再同步
  const { settings: fSettings } = footerOf(set);
  const curItems = DRY ? [] : must(await api('GET', `/items/${fItems}?limit=1&fields=id`), '讀 footer 項目');
  if (curItems.length) console.log('↷ footer 項目已有內容：不抄');
  else {
    const dept = must(await api('GET', '/items/footer_tabs?sort=sort&limit=1&fields=id,note'), '讀全站 footer 分頁')[0];   // 排第一的分頁＝學系（代號欄位已不用，2026-12-16）
    if (!dept) console.log('⚠ 全站 footer 找不到 dept 分頁：footer 項目留空');
    else {
      const keep = FOOTER_FIELDS.map(f => f.field).join(',');
      const src = must(await api('GET', `/items/footer_items?filter[tab][_eq]=${dept.id}&sort=sort&limit=-1&fields=${keep}`), '讀全站 footer 項目');
      if (src.length) must(await api('POST', `/items/${fItems}`, src), '抄 footer 項目');
      console.log(`✓ 抄全站 footer dept 項目：${src.length} 項`);
      const curNote = DRY ? null : must(await api('GET', `/items/${fSettings}?fields=note`), '讀辦公時間');
      if (curNote?.note) console.log('↷ 辦公時間已有內容：不抄');
      else { must(await api('PATCH', `/items/${fSettings}`, { note: dept.note || null }), '抄辦公時間'); console.log('✓ 抄辦公時間'); }
    }
  }

  if (!DRY) {
    const pub = await fetch(`${BASE}/items/${set.links}?fields=titleEn,url,category.nameEn`).then(r => r.json()).catch(e => ({ error: String(e) }));
    console.log('未登入讀到的值：', JSON.stringify(pub.data || pub));
    const pubF = await fetch(`${BASE}/items/${fItems}?fields=type,labelEn&limit=3`).then(r => r.json()).catch(e => ({ error: String(e) }));
    console.log('未登入讀到的 footer：', JSON.stringify(pubF.data || pubF));
  }
}

async function main() {
  console.log(DRY ? '── dry run：只讀取、不寫入 ──' : '── 寫入後台 ──');
  const src = must(await api('GET', '/fields/footer_items'), '讀全站 footer_items 欄位');
  FOOTER_FIELDS = src.filter(x => x.field !== 'id' && x.field !== 'tab').map(copyField);
  for (const set of SETS) await setupSet(set);
}

main().catch(e => { console.error(e); process.exit(1); });
