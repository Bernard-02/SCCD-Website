// 師資職稱分兩欄（user 2026-11-22）：
//   校內職級（internalTitles）＝手打清單（英／中，可多筆）：教授、副教授級專業技術人員、主任、執行秘書、創辦人…，不從職業庫選
//   校外職業/單位（occupationItems，原「現職」）＝照舊從職業庫或單位庫選
// 取代 11-21 的「職級」下拉（rank）＋「職稱／職級」清單（titleItems，M2A → 職業庫或單位庫）。
//   第一步（預設）：建 internalTitles；專任／行政／創辦人＝rank＋titleItems 攤成文字填進去。兼任／離職的 titleItems 是校外的
//                  （兼任＝跟現職同一份、離職＝現職是空的）→ 現職沒有的補進現職（照樣連著職業庫／單位庫）、校內職級留空。
//                  titleItems 藏起來不刪（線上舊版前台還在讀）；rank 欄＋ui_labels faculty.rank.* 刪掉（只有沒上線的前台讀過）；
//                  occupationItems 標籤「現職」→「校外職業/單位」
//   第二步（--drop，新版前台上線後）：刪 titleItems（＋junction faculty_title_items）；職業庫裡的職級條目沒人用了就刪
// 冪等，可重跑；先 --dry 看。
//
// 跑（repo 根目錄）：node scripts/setup-faculty-titles.cjs [--drop] [--dry]
// token：scripts/.directus-token（gitignore）或環境變數 DIRECTUS_TOKEN。

const fs = require('fs');
const token = (process.env.DIRECTUS_TOKEN || fs.readFileSync('scripts/.directus-token', 'utf8')).trim();
const BASE = 'https://sccdadmin.usc.edu.tw';
const H = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
const DRY = process.argv.includes('--dry');
const DROP = process.argv.includes('--drop');

const api = async (method, p, body) => {
  if (DRY && method !== 'GET') { console.log(`  [dry] ${method} ${p}${body ? ' ' + JSON.stringify(body).slice(0, 160) : ''}`); return null; }
  const res = await fetch(BASE + p, { method, headers: H, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  if (!res.ok) throw new Error(`${method} ${p} → ${res.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json && json.data;
};
const get = p => api('GET', p);
const zh = t => [{ language: 'zh-TW', translation: t }];
const bySort = (a, b) => (a.sort ?? 0) - (b.sort ?? 0);
const sub = (field, label) => ({ field, name: field, type: 'string', meta: { field, type: 'string', interface: 'input', width: 'half', translations: zh(label) } });

// rank 值 → [英, 中]（ui_labels faculty.rank.* 讀不到時的備援，同 11-21 職業庫原本的寫法）
const RANKS = {
  'professor': ['Professor', '教授'], 'associate-professor': ['Associate Professor', '副教授'], 'assistant-professor': ['Assistant Professor', '助理教授'],
  'lecturer': ['Instructor', '講師'], 'associate-professor-specialist': ['Associate Professor Rank Specialist', '副教授級專業技術人員'],
  'assistant-professor-specialist': ['Assistant Professor Rank Specialist', '助理教授級專業技術人員'],
};
const RANK_ZH = Object.values(RANKS).map(r => r[1]);

(async () => {
  console.log(`SCCD Directus ${BASE}${DROP ? ' 第二步（--drop）' : ' 第一步'}${DRY ? '（dry run，不寫）' : ''}`);
  const fields = await get('/fields/faculty');
  const field = f => fields.find(x => x.field === f);
  const titleItems = field('titleItems');

  if (DROP) {
    if (!field('internalTitles')) throw new Error('faculty.internalTitles 還沒建：先跑第一步');
    if (titleItems) {
      console.log('- 欄位 faculty.titleItems＋junction faculty_title_items');
      await api('DELETE', '/fields/faculty/titleItems');
      await api('DELETE', '/collections/faculty_title_items');
    } else console.log('= titleItems 已刪');
    // 職業庫的職級條目：沒人用了才刪（從後台關聯找所有指到 job_titles 的地方，含 M2A）。dry run 時 junction 還在＝會算到它
    const pool = (await get('/items/job_titles?limit=-1&fields=id,nameZh')).filter(p => RANK_ZH.includes((p.nameZh || '').trim()));
    const rels = (await get('/relations?limit=-1')).filter(r => r.related_collection === 'job_titles' || (r.meta?.one_allowed_collections || []).includes('job_titles'));
    for (const p of pool) {
      let uses = 0;
      for (const r of rels) {
        const m2a = r.meta?.one_collection_field;
        const rows = await get(`/items/${r.collection}?limit=-1&fields=id,${r.field}${m2a ? ',' + m2a : ''}&filter[${r.field}][_eq]=${p.id}`);
        uses += rows.filter(x => !m2a || x[m2a] === 'job_titles').length;
      }
      if (uses) { console.log(`  = 職業庫「${p.nameZh}」還有 ${uses} 處在用，不刪`); continue; }
      console.log(`  - 職業庫刪掉「${p.nameZh}」`);
      await api('DELETE', `/items/job_titles/${p.id}`);
    }
    return;
  }

  // 1) 校內職級欄（放在原本職稱清單的位置）
  if (!field('internalTitles')) {
    console.log('+ 欄位 faculty.internalTitles（校內職級）');
    await api('POST', '/fields/faculty', { field: 'internalTitles', type: 'json', schema: {}, meta: {
      interface: 'list', special: ['cast-json'], width: 'full', sort: titleItems?.meta?.sort ?? null, group: titleItems?.meta?.group ?? null,
      translations: zh('校內職級'), note: '手打（教授、副教授級專業技術人員、主任、執行秘書…），可多筆、可拖曳排順序；前台照這個順序',
      options: { template: '{{ titleEn }} {{ titleZh }}', addLabel: '新增一筆', fields: [sub('titleEn', '英文'), sub('titleZh', '中文')] } } });
  } else console.log('= faculty.internalTitles 已存在');

  // 2) 搬資料
  const hasRank = !!field('rank');
  const labels = hasRank ? await get('/items/ui_labels?limit=-1&fields=id,key,en,zh&filter[key][_starts_with]=faculty.rank.') : [];
  const rankText = v => { const l = labels.find(x => x.key === `faculty.rank.${v}`); return l ? [l.en, l.zh] : RANKS[v]; };
  const item = f => `${f}.id,${f}.sort,${f}.collection,${f}.item:job_titles.id,${f}.item:job_titles.nameEn,${f}.item:job_titles.nameZh,${f}.item:organizations.id,${f}.item:organizations.nameEn,${f}.item:organizations.nameZh`;
  const rows = await get(`/items/faculty?limit=-1&fields=id,status,facultyType,person.nameZh,${hasRank ? 'rank,' : ''}${field('internalTitles') ? 'internalTitles,' : ''}${item('titleItems')},${item('occupationItems')}`);
  const key = x => `${x.collection}:${x.item?.id}`;
  let nIn = 0, nOcc = 0;
  for (const r of rows) {
    const name = r.person?.nameZh || r.id;
    const titles = (r.titleItems || []).filter(x => x.item).sort(bySort);
    if (r.status === 'former' || r.facultyType === 'parttime') {
      const occ = (r.occupationItems || []).filter(x => x.item);
      const have = new Set(occ.map(key));
      const add = titles.filter(x => !have.has(key(x)));
      if (!add.length) continue;
      let sort = Math.max(0, ...occ.map(x => x.sort ?? 0));
      console.log(`  → ${name}：校外職業/單位補 ${add.map(x => x.item.nameZh || x.item.nameEn).join('、')}`);
      await api('POST', '/items/faculty_occupation_items', add.map(x => ({ parent: r.id, collection: x.collection, item: x.item.id, sort: ++sort })));
      nOcc++;
      continue;
    }
    if (r.internalTitles?.length) { console.log(`  = ${name} 校內職級已經有值`); continue; }
    const rank = r.rank && rankText(r.rank);
    const list = [...(rank ? [rank] : []), ...titles.map(x => [x.item.nameEn || '', x.item.nameZh || ''])
      .filter(([, z]) => !rank || z !== rank[1])].map(([titleEn, titleZh]) => ({ titleEn, titleZh }));
    if (!list.length) continue;
    console.log(`  → ${name}：校內職級 ${list.map(t => t.titleZh || t.titleEn).join('、')}`);
    await api('PATCH', `/items/faculty/${r.id}`, { internalTitles: list });
    nIn++;
  }
  console.log(`校內職級填了 ${nIn} 位、校外職業/單位補了 ${nOcc} 位`);

  // 3) 欄位整理
  if (titleItems && !titleItems.meta?.hidden) {
    console.log('~ titleItems 藏起來（線上舊版前台還在讀；新版前台上線後 --drop 刪）');
    await api('PATCH', '/fields/faculty/titleItems', { meta: { hidden: true } });
  }
  if (hasRank) {
    console.log('- 欄位 faculty.rank');
    await api('DELETE', '/fields/faculty/rank');
  }
  if (labels.length) {
    console.log(`- ui_labels ${labels.map(l => l.key).join('、')}`);
    await api('DELETE', '/items/ui_labels', labels.map(l => l.id));
  }
  const occ = field('occupationItems');
  if (occ && occ.meta?.translations?.[0]?.translation !== '校外職業/單位') {
    console.log('~ occupationItems 標籤「現職」→「校外職業/單位」');
    await api('PATCH', '/fields/faculty/occupationItems', { meta: { translations: zh('校外職業/單位') } });
  }
})().catch(e => { console.error(e.message); process.exit(1); });
