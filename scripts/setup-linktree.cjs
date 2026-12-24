// 連結頁（linktree）後台：link_pages 一列＝一個連結頁，管理員自己開、自己訂 slug、指派誰能編輯（user 2026-12-23）。
// 分類＋連結（groups）、頁尾項目（footer）都是這一列裡的 repeater ＝ 編輯權限只要看「這一列有沒有指派給你」。
// 前台：js/config/slugs.js（slug → 頁面）、js/modules/pages/links-source.js（內容）。
// 取代 2026-12-04 寫死的兩套（linktree*／linktree_students*）；舊表等新前台上正式站後才刪（舊版建表腳本見 git 歷史）。
// 安全版：只「新增」——表／欄位／權限已存在就跳過；兩個舊頁只在新表還沒有那個 slug 時才抄過來。
//
// 先看會做什麼：node scripts/setup-linktree.cjs --dry
// 真的做：      node scripts/setup-linktree.cjs
// 編輯帳號：後台「使用者」新增、角色選「連結頁編輯」，再到連結頁的「可以編輯的人」加進去。
// token：scripts/.directus-token（gitignore）或環境變數 DIRECTUS_TOKEN。

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // *.usc.edu.tw 萬用憑證對不上裸連線
const fs = require('fs');

const token = (process.env.DIRECTUS_TOKEN || fs.readFileSync('scripts/.directus-token', 'utf8')).trim();
const BASE = 'https://sccdadmin.usc.edu.tw';
const H = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
const DRY = process.argv.includes('--dry');
const COL = 'link_pages', JUNCTION = 'link_pages_editors', EDITOR = '連結頁編輯';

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
// repeater 裡的欄位
const sub = (field, label, meta = {}, type = 'string') => ({ field, name: label, type, meta: { field, type, interface: 'input', width: 'half', translations: zh(label), ...meta } });
const repeater = (field, label, note, template, addLabel, fields) => ({ field, type: 'json', schema: {},
  meta: { interface: 'list', special: ['cast-json'], width: 'full', translations: zh(label), note, options: { template, addLabel, fields } } });

const LINK_FIELDS = [
  sub('titleEn', '標題（英）', { note: '英文、中文可只填一個' }),
  sub('titleZh', '標題（中）'),
  sub('url', '網址', { width: 'full', required: true, note: 'https:// 開頭（或 mailto:／tel:）', options: { placeholder: 'https://' } }),
];
const linksRepeater = sub('links', '連結', { interface: 'list', special: ['cast-json'], width: 'full', note: '一列＝一張卡，拖曳排序',
  options: { template: '{{titleEn}} {{titleZh}}', addLabel: '新增連結', fields: LINK_FIELDS } }, 'json');
const NAME_NOTE = '按 Enter 換行，網頁照樣分行；中英都留空＝不顯示分類標題';
const onlyFor = type => [{ name: '此類型隱藏', rule: { type: { _neq: type } }, hidden: true, options: {} }];

function fieldsOf(reserved, icons) {
  return [
    { field: 'sort', type: 'integer', schema: {}, meta: { interface: 'input', hidden: true } },
    { field: 'titleEn', type: 'string', schema: { is_nullable: false }, meta: { interface: 'input', width: 'half', required: true, translations: zh('名稱（英）'), note: '瀏覽器分頁上的標題' } },
    { field: 'titleZh', type: 'string', schema: {}, meta: { interface: 'input', width: 'half', translations: zh('名稱（中）') } },
    { field: 'slug', type: 'string', schema: { is_unique: true, is_nullable: false },
      meta: { interface: 'input', width: 'half', required: true, options: { trim: true, font: 'monospace', placeholder: 'workshop' }, translations: zh('網址 slug'),
        note: 'sccd.usc.edu.tw/ 後面那段：小寫英文、數字、連字號。不能跟網站頁面或「短網址」用過的重複。⚠️ 改了舊網址就失效（QR code 要到「短網址」補一筆轉過來）。',
        validation: { slug: { _regex: `^(?!(${reserved.join('|')})$)[a-z0-9-]+$` } }, validation_message: '只能用小寫英文、數字、連字號，而且不能跟網站現有頁面同名' } },
    { field: 'theme', type: 'string', schema: { default_value: 'mode', is_nullable: false },
      meta: { interface: 'select-dropdown', width: 'half', translations: zh('外觀'), options: { choices: [{ text: '可切換 mode（同 /links）', value: 'mode' }, { text: '固定黑底（同 /hello）', value: 'dark' }] } } },
    { field: 'open', type: 'boolean', schema: { default_value: true, is_nullable: false },
      meta: { interface: 'boolean', special: ['cast-boolean'], width: 'half', translations: zh('開放'), options: { label: '網址打得開' }, note: '關掉＝網址變 404，內容留著' } },
    repeater('groups', '分類與連結', '一列＝一個分類（頁面左欄的標題），點開裡面放連結；拖曳＝頁面上由上到下的順序。存檔後重新整理網頁即生效。', '{{nameEn}} {{nameZh}}', '新增分類', [
      sub('nameEn', '分類（英）', { interface: 'input-multiline', note: NAME_NOTE }, 'text'),
      sub('nameZh', '分類（中）', { interface: 'input-multiline' }, 'text'),
      linksRepeater,
    ]),
    repeater('footer', '頁尾項目', '右下 footer 鈕打開的內容，只有這一頁用；社群圖示會排成一列', '{{labelEn}} {{labelZh}} {{url}}', '新增頁尾項目', [
      sub('type', '類型', { interface: 'select-dropdown', width: 'full', options: { choices: [{ text: '文字（標題／內文＋選填連結）', value: 'text' }, { text: '社群圖示', value: 'social' }] } }),
      sub('labelEn', '標題（英）', { conditions: onlyFor('text') }),
      sub('labelZh', '標題（中）', { conditions: onlyFor('text') }),
      sub('textEn', '內文（英）', { interface: 'input-multiline', conditions: onlyFor('text') }, 'text'),
      sub('textZh', '內文（中）', { interface: 'input-multiline', conditions: onlyFor('text') }, 'text'),
      sub('iconFile', '社群圖示', { interface: 'select-dropdown', width: 'full', options: { choices: icons }, conditions: onlyFor('social') }),
      sub('url', '連結網址', { width: 'full', note: '社群必填；文字選填。https://、mailto:、tel: 開頭' }),
      sub('itemKey', '版面位置（選填）', { interface: 'select-dropdown', width: 'full', conditions: onlyFor('text'), note: '一般新項目留空',
        options: { allowNone: true, choices: [['tel', '電話'], ['fax', '傳真'], ['email', '電子郵件'], ['office', '地址']].map(([value, text]) => ({ text, value })) } }),
    ]),
    { field: 'footerNote', type: 'text', schema: {}, meta: { interface: 'input-multiline', width: 'full', translations: zh('頁尾辦公時間'), note: '第一行＝粗體標題，其餘照換行顯示；留空＝不顯示' } },
  ];
}

const PUBLIC_FIELDS = ['id', 'sort', 'slug', 'theme', 'titleEn', 'titleZh', 'groups', 'footer', 'footerNote'];   // 不含「可以編輯的人」
const EDIT_FIELDS = ['groups', 'footer', 'footerNote'];
const MINE = { editors: { directus_users_id: { id: { _eq: '$CURRENT_USER' } } } };

async function setupSchema() {
  if ((await api('GET', `/collections/${COL}`)).ok) console.log(`↷ 表已存在：${COL}`);
  else {
    // 保留字＝網站現有頁面的 slug（預設＋後台改過的）；短網址會一直增加，不寫死在這、由前台擋（slugs.js）
    const src = fs.readFileSync('js/config/slugs.js', 'utf8');
    const defaults = [...src.matchAll(/'page\.[\w-]+': '([\w-]+)'/g)].map(m => m[1]);
    const custom = must(await api('GET', '/items/site_slugs?limit=-1&fields=key,slug'), '讀 site_slugs').filter(r => r.key.startsWith('page.')).map(r => r.slug);
    const reserved = [...new Set([...defaults, ...custom, '404', 'index', 'pages'])].filter(s => s !== 'links' && s !== 'hello');
    // 社群圖示選單＝全站 footer 用過的那幾個（存檔名，前台直接組 CDN 網址）
    const used = must(await api('GET', '/items/footer_items?limit=-1&filter[type][_eq]=social&fields=iconFile.title,iconFile.filename_disk'), '讀社群圖示').map(i => i.iconFile).filter(Boolean);
    const icons = [...new Map(used.map(f => [f.filename_disk, { text: f.title || f.filename_disk, value: f.filename_disk }])).values()];
    console.log('  保留字：', reserved.join(' '), '\n  社群圖示：', icons.map(i => i.text).join('、'));
    must(await api('POST', '/collections', { collection: COL, schema: {}, fields: [ID, ...fieldsOf(reserved, icons)],
      meta: { sort: 20, icon: 'link', sort_field: 'sort', display_template: '{{titleEn}} {{titleZh}}（/{{slug}}）', translations: zh('連結頁 Link Pages'),
        note: '一列＝一個連結頁：新增、訂網址、指派誰能編輯。只有管理員能新增／刪除頁面與改網址，被指派的人只能改裡面的內容。' } }), '建表');
    console.log(`✓ 建表：${COL}`);
  }

  if ((await api('GET', `/collections/${JUNCTION}`)).ok) { console.log(`↷ 表已存在：${JUNCTION}`); return; }
  const fk = (field, type) => ({ field, type, schema: {}, meta: { hidden: true } });
  must(await api('POST', '/collections', { collection: JUNCTION, schema: {}, meta: { hidden: true, icon: 'import_export' }, fields: [ID, fk('link_pages_id', 'integer'), fk('directus_users_id', 'uuid')] }), '建關聯表');
  must(await api('POST', `/fields/${COL}`, { field: 'editors', type: 'alias', schema: null, meta: { interface: 'list-m2m', special: ['m2m'], width: 'full', sort: 7, translations: zh('可以編輯的人'),
    note: '從後台帳號選，可以多位（帳號的角色要是「連結頁編輯」；管理員不用加，本來就能改）',
    options: { enableCreate: false, template: '{{directus_users_id.first_name}} {{directus_users_id.last_name}} {{directus_users_id.email}}' },
    display: 'related-values', display_options: { template: '{{directus_users_id.first_name}} {{directus_users_id.email}}' } } }), '加「可以編輯的人」');
  must(await api('POST', '/relations', { collection: JUNCTION, field: 'link_pages_id', related_collection: COL, schema: { on_delete: 'CASCADE' },
    meta: { one_field: 'editors', junction_field: 'directus_users_id', one_deselect_action: 'delete' } }), '建頁面關聯');
  must(await api('POST', '/relations', { collection: JUNCTION, field: 'directus_users_id', related_collection: 'directus_users', schema: { on_delete: 'CASCADE' },
    meta: { junction_field: 'link_pages_id' } }), '建帳號關聯');
  console.log('✓ 加欄位：editors（→ 後台帳號）');
}

async function setupPermissions() {
  const reads = must(await api('GET', '/permissions?limit=-1&filter[action][_eq]=read&filter[collection][_eq]=ui_labels'), '讀權限清單');   // Public policy 照 ui_labels 的抄
  const pol = must(await api('GET', `/policies?filter[name][_eq]=${encodeURIComponent(EDITOR)}&fields=id`), '讀 policy')[0];
  if (!reads.length || !pol) { console.error('✗ 找不到 Public 或「連結頁編輯」的 policy'); process.exit(1); }
  const want = [
    ...reads.map(r => ({ policy: r.policy, action: 'read', fields: PUBLIC_FIELDS, permissions: { open: { _eq: true } } })),
    { policy: pol.id, action: 'read', fields: [...PUBLIC_FIELDS, 'open'], permissions: MINE },
    { policy: pol.id, action: 'update', fields: EDIT_FIELDS, permissions: MINE },
  ];
  const have = must(await api('GET', `/permissions?limit=-1&filter[collection][_eq]=${COL}`), '讀現有權限');
  for (const p of want) {
    if (have.some(h => h.policy === p.policy && h.action === p.action)) { console.log(`↷ 權限已存在：${p.action}`); continue; }
    must(await api('POST', '/permissions', { collection: COL, validation: {}, ...p }), `開權限 ${p.action}`);
    console.log(`✓ 開權限：${p.policy === pol.id ? EDITOR : 'Public'} ${p.action}`);
  }
}

// 舊的兩套 → 一列一頁
async function copyOld() {
  const OLD = [
    { prefix: 'linktree', slug: 'links', theme: 'mode', titleEn: 'Links', titleZh: '連結', sort: 1 },
    { prefix: 'linktree_students', slug: 'hello', theme: 'dark', titleEn: 'Student Links', titleZh: '學生連結', sort: 2 },
  ];
  for (const { prefix, ...page } of OLD) {
    const cur = DRY ? [] : must(await api('GET', `/items/${COL}?filter[slug][_eq]=${page.slug}&fields=id`), '讀連結頁');
    if (cur.length) { console.log(`↷ 頁面已存在：/${page.slug}`); continue; }
    if (!(await api('GET', `/collections/${prefix}`)).ok) { console.log(`↷ 舊表已不在：${prefix}`); continue; }
    const get = async p => must(await api('GET', `/items/${prefix}${p}`), `讀 ${prefix}${p}`);
    const [links, cats, items, settings] = [await get('?sort=sort&limit=-1'), await get('_categories?sort=sort&limit=-1'), await get('_footer?sort=sort&limit=-1&fields=*,iconFile.filename_disk'), await get('_footer_settings')];
    const pick = l => ({ titleEn: l.titleEn, titleZh: l.titleZh, url: l.url });
    const groups = cats.map(c => ({ nameEn: c.nameEn, nameZh: c.nameZh, links: links.filter(l => l.category === c.id).map(pick) }));
    const loose = links.filter(l => !l.category).map(pick);
    if (loose.length) groups.push({ nameEn: null, nameZh: null, links: loose });
    const footer = items.map(i => ({ type: i.type, labelEn: i.labelEn, labelZh: i.labelZh, textEn: i.textEn, textZh: i.textZh, iconFile: i.iconFile?.filename_disk || null, url: i.url, itemKey: i.itemKey }));
    must(await api('POST', `/items/${COL}`, { ...page, open: true, groups, footer, footerNote: settings?.note || null }), `抄 /${page.slug}`);
    console.log(`✓ 抄 /${page.slug}：${groups.length} 個分類、${links.length} 個連結、${footer.length} 個頁尾項目`);
  }
}

(async () => {
  console.log(DRY ? '── dry run：只讀取、不寫入 ──' : '── 寫入後台 ──');
  await setupSchema();
  await setupPermissions();
  await copyOld();
  if (!DRY) console.log('未登入讀到的：', JSON.stringify(await fetch(`${BASE}/items/${COL}?fields=slug,theme,titleZh`).then(r => r.json())));
})().catch(e => { console.error(e); process.exit(1); });
