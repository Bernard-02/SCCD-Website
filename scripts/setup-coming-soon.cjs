// 後台「即將上線 Coming Soon」開關（coming_soon，單筆設定）：建表＋勾選框欄位＋開 Public 讀取。前台 js/config/coming-soon.js 讀它。
// 安全版：只「新增」——表／欄位／權限已存在就跳過，絕不改後台現在勾的狀態。第一次建表時全部先勾起來（＝正式站維持原本 coming soon 的樣子）。
// 之後要多一個區塊可以勾＝FIELDS 加一行、重跑本檔；欄位名＝前台的 key（isComingSoon('<欄位名>')），前台要有對應的處理才會有作用。
//
// 先看會做什麼：node scripts/setup-coming-soon.cjs --dry
// 真的做：      node scripts/setup-coming-soon.cjs
// token：scripts/.directus-token（gitignore）或環境變數 DIRECTUS_TOKEN。

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // *.usc.edu.tw 萬用憑證對不上裸連線
const fs = require('fs');

const token = (process.env.DIRECTUS_TOKEN || fs.readFileSync('scripts/.directus-token', 'utf8')).trim();
const BASE = 'https://sccdadmin.usc.edu.tw';
const H = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
const COLLECTION = 'coming_soon';
const DRY = process.argv.includes('--dry');

const api = async (method, path, body) => {
  if (DRY && method !== 'GET') { console.log(`  [dry] ${method} ${path}`); return { ok: true, status: 200, json: {} }; }
  const res = await fetch(`${BASE}${path}`, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { ok: res.ok, status: res.status, json };
};
const zh = t => [{ language: 'zh-TW', translation: t }];

const box = (field, label, note) => ({
  field, type: 'boolean', schema: { default_value: false, is_nullable: false },
  meta: { interface: 'boolean', special: ['cast-boolean'], width: 'full', translations: zh(label), note, options: { label: '顯示 Coming Soon' } },
});
const FIELDS = [
  box('activities', '動態 Activities', '勾選＝正式站「動態」頁 Hero 以下顯示 COMING SOON；首頁浮動卡、網站導覽也不列動態的內容。資料齊了取消勾選即可。'),
  box('admission', '入學 Admissions', '勾選＝正式站「入學」頁 Hero 以下顯示 COMING SOON；首頁浮動卡、網站導覽也不列入學的內容。'),
  box('library_album', '相簿 Albums（Library 分頁）', '勾選＝正式站 Library 的「相簿」分頁顯示 Coming Soon；首頁浮動卡、網站導覽也不列相簿。'),
];

async function main() {
  console.log(DRY ? '── dry run：只讀取、不寫入 ──' : '── 寫入後台 ──');

  // 1) 表（單筆設定，放在「全站設定」底下）＋欄位
  const col = await api('GET', `/collections/${COLLECTION}`);
  if (col.ok) {
    console.log(`↷ 表已存在：${COLLECTION}`);
    const cur = await api('GET', `/fields/${COLLECTION}`);
    const have = new Set((cur.json.data || []).map(f => f.field));
    for (const f of FIELDS) {
      if (have.has(f.field)) { console.log(`↷ 欄位已存在：${f.field}`); continue; }
      const r = await api('POST', `/fields/${COLLECTION}`, f);
      if (!r.ok) { console.error(`✗ 加欄位失敗 ${f.field}`, r.status, JSON.stringify(r.json).slice(0, 300)); process.exit(1); }
      console.log(`✓ 加欄位：${f.field}（預設不勾）`);
    }
  } else {
    const r = await api('POST', '/collections', {
      collection: COLLECTION, schema: {},
      fields: [{ field: 'id', type: 'integer', meta: { hidden: true, interface: 'input', readonly: true }, schema: { is_primary_key: true, has_auto_increment: true } }, ...FIELDS],
      meta: { singleton: true, group: 'settings_folder', sort: 3, icon: 'visibility_off', translations: zh('即將上線 Coming Soon'),
        note: '勾選的區塊在正式站顯示 Coming Soon（預覽站不受影響）。存檔後重新整理網頁即生效。' },
    });
    if (!r.ok) { console.error('✗ 建表失敗', r.status, JSON.stringify(r.json).slice(0, 400)); process.exit(1); }
    console.log(`✓ 建表：${COLLECTION}（${FIELDS.map(f => f.field).join('／')}）`);
    const init = await api('PATCH', `/items/${COLLECTION}`, Object.fromEntries(FIELDS.map(f => [f.field, true])));
    if (!init.ok) { console.error('✗ 寫入初始值失敗', init.status, JSON.stringify(init.json).slice(0, 300)); process.exit(1); }
    console.log('✓ 初始值：全部勾選');
  }

  // 2) Public 讀取：照 ui_labels 現有的那筆公開讀取權限抄（同 setup-site-slugs.cjs）
  const perms = await api('GET', `/permissions?limit=-1&filter[action][_eq]=read&filter[collection][_in]=ui_labels,${COLLECTION}`);
  if (!perms.ok) { console.error('✗ 讀不到權限清單', perms.status, JSON.stringify(perms.json).slice(0, 300)); process.exit(1); }
  const rows = perms.json.data || [];
  const targetOf = (p) => (p.policy !== undefined ? { policy: p.policy } : { role: p.role });
  const sameTarget = (a, b) => JSON.stringify(targetOf(a)) === JSON.stringify(targetOf(b));
  const publicReads = rows.filter(p => p.collection === 'ui_labels');
  if (!publicReads.length) { console.error(`✗ 找不到 ui_labels 的讀取權限可以照抄，請到後台手動開 ${COLLECTION} 的 Public 讀取`); process.exit(1); }
  for (const ref of publicReads) {
    if (rows.some(p => p.collection === COLLECTION && sameTarget(p, ref))) { console.log(`↷ 讀取權限已存在（${JSON.stringify(targetOf(ref))}）`); continue; }
    const r = await api('POST', '/permissions', { collection: COLLECTION, action: 'read', fields: ['*'], permissions: {}, validation: {}, ...targetOf(ref) });
    if (!r.ok) { console.error('✗ 開讀取權限失敗', r.status, JSON.stringify(r.json).slice(0, 300)); process.exit(1); }
    console.log(`✓ 開讀取權限（同 ui_labels：${JSON.stringify(targetOf(ref))}）`);
  }

  if (!DRY) {
    const pub = await fetch(`${BASE}/items/${COLLECTION}`).then(r => r.json()).catch(e => ({ error: String(e) }));
    console.log('\n未登入讀到的值：', JSON.stringify(pub.data || pub));
  }
}

main().catch(e => { console.error(e); process.exit(1); });
