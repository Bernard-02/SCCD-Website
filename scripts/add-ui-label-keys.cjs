// 把指定的 ui_labels key 補進 Directus（新 nav btn / 新標籤用）。安全版：只 POST 缺的 key、已存在跳過，
// 絕不 PATCH 其他 row（舊 setup-ui-labels.cjs 是全量重推、會蓋掉老師的線上編輯，已刪；加新 key 只用本檔）。
// en/zh 取自 data-source/ui-labels.json（單一來源，先把 key 加進那份）；category 依 categorize-ui-labels.cjs 同規則。
//
// 跑（repo 根目錄）：node scripts/add-ui-label-keys.cjs about.structure [more.keys ...]
// token：scripts/.directus-token（gitignore）或環境變數 DIRECTUS_TOKEN。

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // *.usc.edu.tw 萬用憑證對不上裸連線
const fs = require('fs');

const token = (process.env.DIRECTUS_TOKEN || fs.readFileSync('scripts/.directus-token', 'utf8')).trim();
const BASE = 'https://sccdadmin.usc.edu.tw';
const H = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
const COLLECTION = 'ui_labels';
const TARGET_KEYS = process.argv.slice(2);

const api = async (path, opts = {}) => {
  const res = await fetch(`${BASE}${path}`, { ...opts, headers: { ...H, ...(opts.headers || {}) } });
  const body = await res.text();
  let json; try { json = JSON.parse(body); } catch { json = body; }
  return { ok: res.ok, status: res.status, json };
};

// ponytail: 只複製 categorize-ui-labels.cjs 裡會用到的幾條；新 prefix 到那邊補完再同步這裡
const FOOTER_NAV = ['nav.support', 'nav.regulations', 'nav.sitemap']; // footer 法務連結那三頁（分頁標題＋連結字）
const LINKS_NAV = ['nav.links', 'nav.student-links'];                 // 連結頁兩版（只當分頁標題；選單裡沒有這兩頁）
function groupOf(k) {
  if (FOOTER_NAV.includes(k)) return 'footer';
  if (LINKS_NAV.includes(k)) return 'links';
  if (k.startsWith('nav.')) return 'header';
  if (k === 'curriculum.group.bfa' || k.startsWith('curriculum.program.')) return 'curriculum programs';
  if (k === 'about.group.bfa' || k.startsWith('about.program.')) return 'about programs detail';
  if (k.startsWith('about.')) return 'about';
  if (k.startsWith('error.')) return '404';
  if (k.startsWith('faculty.dept.')) return 'faculty programs';
  if (k.startsWith('faculty.')) return 'faculty types';
  return k.split('.')[0];
}

async function main() {
  if (!TARGET_KEYS.length) { console.error('用法：node scripts/add-ui-label-keys.cjs <key> [key ...]'); process.exit(1); }
  const all = JSON.parse(fs.readFileSync('data-source/ui-labels.json', 'utf8')).data;
  const rows = TARGET_KEYS.map(k => all.find(r => r.key === k));
  const missing = TARGET_KEYS.filter((k, i) => !rows[i]);
  if (missing.length) { console.error('✗ data-source/ui-labels.json 缺少目標 key，先加進那份：', missing); process.exit(1); }

  const cur = await api(`/items/${COLLECTION}?limit=-1&fields=key`);
  if (!cur.ok) { console.error('✗ 讀取現有 ui_labels 失敗', cur.status, cur.json); process.exit(1); }
  const existing = new Set((cur.json?.data || []).map(r => r.key));

  let created = 0, skipped = 0;
  for (const row of rows) {
    if (existing.has(row.key)) { console.log(`↷ 已存在，跳過：${row.key}`); skipped++; continue; }
    const body = { key: row.key, en: row.en, zh: row.zh, category: groupOf(row.key) };
    const r = await api(`/items/${COLLECTION}`, { method: 'POST', body: JSON.stringify(body) });
    if (!r.ok) { console.error(`✗ ${row.key}`, r.status, r.json); continue; }
    console.log(`✓ 新增：${row.key}  |  ${row.en} / ${row.zh}  (category: ${body.category})`);
    created++;
  }
  console.log(`\n完成：新增 ${created}、跳過 ${skipped}。之後老師可在 Directus 後台 ui_labels 改 en/zh（key 唯讀）。`);
}

main().catch(e => { console.error(e); process.exit(1); });
