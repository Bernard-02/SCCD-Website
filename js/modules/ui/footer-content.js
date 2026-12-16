/**
 * Footer Content v2（Directus footer_tabs / footer_items / footer_legal → 渲染兩份 footer）
 *
 * 後台（footer 集合資料夾）：
 *   footer_tabs     — 分頁名/標誌(markIcon 檔)/順序（拖曳）/說明文字（note，選填；見 buildNote）
 *   footer_items    — 各分頁項目（tab-first：在分頁詳情內拖曳）；type = social（社群圖示）／text（文字：標題＋內文＋選填連結）
 *                     （2026-10-01 由 info/phone/address/link/social 收斂；舊值仍相容＝當 text 渲染）。連結一律後台自填，前台不再自動生成
 *   footer_settings — 單例：copyright＝自訂文字 或 自動年份（二選一；「Copyright ©」前綴固定）
 * 右下法務連結＝3 個固定站內頁（Donate/規章/網站導覽）：標籤＝ui_labels nav.<route 名>（同時是分頁標題），
 *   LEGAL const＝後台掛時的 fallback（頁面內文在 Directus regulations／donate，跟標籤無關）。
 * 圖示（tab 標誌 + 社群 icon）＝Directus Files「Site Icons」資料夾的 SVG，前台以 CSS mask 依 mode 上色。
 *
 * 前台：single-flight cache；後台是唯一來源，CMS 掛/空 → 空 tabs（不再退本地 JSON，user 2026-10-04）。
 * 渲染輸出「與 legacy 靜態 HTML 同構」DOM：資訊卡帶 .footer-info + itemKey(.footer-tel/fax/email/office) 吃既有版面；
 * 社群 icon 走全站 .icon（--icon mask + currentColor=--footer-fg）；tab 標誌 mask src+aspect-ratio 由 SVG viewBox 量。
 */

import { CMS_API_BASE, cdnUrl, fetchCmsJson } from '../../config/api.js';
import { currentPage } from '../../config/slugs.js';
import { sitePath, SITE_BASE_PATHNAME } from './site-base.js';
import { loadUiLabels } from './ui-labels.js';

// 圖示檔案欄位深取 filename_disk（<uuid>.svg）→ 組 CloudFront URL 繞過弱機 /assets 逾時（見 CMS_CDN_BASE）。
const ITEM_FIELDS = ['type', 'itemKey', 'labelZh', 'labelEn', 'textZh', 'textEn', 'phoneCountry', 'phoneNumber', 'phoneExt', 'iconFile.filename_disk', 'url'];
// 分頁用後台每筆的 id 分群（data-fgroup）：不再靠「代號」欄位，後台可以自由新增分頁（user 2026-12-16）
const TAB_FIELDS = 'id,nameZh,nameEn,note,markIcon.filename_disk,' + ITEM_FIELDS.map((f) => `items.${f}`).join(',');
const tabGroup = (tab) => String(tab.id);
const DEEP = encodeURIComponent(JSON.stringify({ items: { _sort: ['sort'] } }));

// 連結頁各自一套 footer（user 2026-12-12「不是 share 同一個」）：後台在各自資料夾，<前綴>_footer＝項目、<前綴>_footer_settings＝辦公時間
// （scripts/setup-linktree.cjs）。其餘頁＝全站 footer_tabs。footer 容器換頁不換 → 進出連結頁由 footer.js syncFooterSource 重建
const LINK_FOOTERS = { links: 'linktree', 'student-links': 'linktree_students' };
export const footerSource = () => LINK_FOOTERS[currentPage()] || 'site';

// 連結頁那套包成「一個分頁」給下面同一套渲染（分頁列、legal 在連結頁由 links.css 藏）
async function fetchLinkFooter(prefix) {
  try {
    const [items, settings] = await Promise.all([
      fetchCmsJson(`${CMS_API_BASE}/${prefix}_footer?sort=sort&limit=-1&fields=${ITEM_FIELDS.join(',')}`),
      fetchCmsJson(`${CMS_API_BASE}/${prefix}_footer_settings?fields=note`).catch(() => null),
    ]);
    if (!Array.isArray(items)) throw new Error('empty data');
    items.forEach((it) => { it.iconUrl = cdnUrl(it.iconFile) || null; });
    return { tabs: [{ id: prefix, nameEn: '', nameZh: '', note: settings?.note, items }], copyright: null };
  } catch (err) {
    console.warn('[footer] CMS fetch failed:', err && err.message);
    return { tabs: [], copyright: null };
  }
}

// 右下法務連結：固定站內頁；標籤吃後台 ui_labels（key 同 main-modular 分頁標題的 nav.<route 名>），這裡的字＝後台掛時的 fallback。
// 2026-09-09：regulations 與 policy 合併為「Regulations & Policy」一頁（隱私政策併入 regulations.html）；
//   無障礙聲明移進 Site Map（sitemap.html）。url 寫真實檔名：對外 slug 由 router 換（js/config/slugs.js）。
const LEGAL = [
  { key: 'nav.support', labelEn: 'Donate', labelZh: '捐贈', url: 'donate.html' },
  { key: 'nav.regulations', labelEn: 'Regulations & Policies', labelZh: '規章與政策', url: 'regulations.html' },
  { key: 'nav.sitemap', labelEn: 'Site Map', labelZh: '網站導覽', url: 'sitemap.html' },
];

/** @type {Map<string, Promise<any>>} */
const _dataPromises = new Map();

// copyright 設定（footer_settings 單例）：抓不到＝null（維持 HTML 靜態字），不拖累 tabs 主資料
async function fetchCopyright() {
  try {
    const s = await fetchCmsJson(`${CMS_API_BASE}/footer_settings?fields=copyright_text,copyright_auto_year`);
    return s ? { text: s.copyright_text, autoYear: !!s.copyright_auto_year } : null;
  } catch (_) { return null; }
}

async function fetchFooterData() {
  try {
    const [tabs, copyright] = await Promise.all([
      fetchCmsJson(`${CMS_API_BASE}/footer_tabs?sort=sort&limit=-1&fields=${TAB_FIELDS}&deep=${DEEP}`),
      fetchCopyright(),
    ]);
    if (!Array.isArray(tabs) || tabs.length === 0) throw new Error('empty data');
    // 圖示 filename_disk → CloudFront URL
    tabs.forEach((t) => {
      t.markIconUrl = cdnUrl(t.markIcon) || null;
      (t.items || []).forEach((it) => { it.iconUrl = cdnUrl(it.iconFile) || null; });
    });
    return { tabs, copyright };
  } catch (err) {
    console.warn('[footer] CMS fetch failed:', err && err.message);
    return { tabs: [], copyright: null };
  }
}

function getFooterData(source) {
  if (!_dataPromises.has(source)) _dataPromises.set(source, source === 'site' ? fetchFooterData() : fetchLinkFooter(source));
  return _dataPromises.get(source);
}

// icon URL 解析：CMS 是 http 絕對；本地路徑要 sitePath（inline style url() 依文件 base 解析、SPA 在 /pages/ 會錯）
const resolveAsset = (url) => (url && /^https?:\/\//.test(url) ? url : sitePath(url));

// SVG viewBox 比例（tab wordmark 用；社群 icon 走 .icon 方框免量）。fetch 一次快取；失敗回 wordmark-ish 3.5。
const _ratioCache = new Map();
async function getSvgRatio(url) {
  if (!url) return null;
  if (_ratioCache.has(url)) return _ratioCache.get(url);
  let ratio = 3.5;
  try {
    const txt = await (await fetch(url)).text();
    const m = /viewBox\s*=\s*["']\s*[\d.eE+-]+\s+[\d.eE+-]+\s+([\d.eE+-]+)\s+([\d.eE+-]+)/.exec(txt);
    if (m) { const w = parseFloat(m[1]), h = parseFloat(m[2]); if (w > 0 && h > 0) ratio = w / h; }
  } catch (_) { /* keep fallback */ }
  _ratioCache.set(url, ratio);
  return ratio;
}

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text != null) n.textContent = text;
  return n;
}
function link(url, { external = true, className = 'footer-link', ariaLabel } = {}) {
  const a = document.createElement('a');
  a.href = url;
  a.className = className;
  if (external) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  if (ariaLabel) a.setAttribute('aria-label', ariaLabel);
  return a;
}

// 社群 icon＝雙色實心 SVG（黑塊白 f）用「原色 background-image」渲染、非 mask（mask 單色、且會把實心雙色填成整塊）。
// 反色由 CSS filter:invert 依 mode 控制（standard/color 深底 invert→白塊黑 f；inverse 反色白底 as-is→黑塊白 f）。見 .footer-social-glyph。
function buildSocialGroup(socials, fgroup) {
  const wrap = el('div', 'footer-social');
  wrap.dataset.fgroup = fgroup;
  socials.forEach((item) => {
    let label = 'Social';
    try { label = new URL(item.url).hostname.replace(/^www\./, '').split('.')[0]; label = label.charAt(0).toUpperCase() + label.slice(1); } catch (_) {}
    const box = el('div', 'footer-social-icon');
    // hover 色塊每次抽新三原色（不連續重複）；上色在 icon.css。footer 持久存在、重渲染整個重建＝listener 不累積
    box.addEventListener('mouseenter', () => box.style.setProperty('--social-c', SCCDHelpers.getRandomAccentColor()));
    const a = link(item.url || '#', { ariaLabel: label });
    const icon = el('span', 'icon footer-social-glyph');
    if (item.iconUrl) icon.style.setProperty('--icon', `url('${resolveAsset(item.iconUrl)}')`);
    a.appendChild(icon);
    box.appendChild(a);
    wrap.appendChild(box);
  });
  return wrap;
}

// 資訊卡通用外殼：.footer-info（+ itemKey→.footer-{key} 吃 legacy 版面）＋粗體標題列
function infoShell(item, fgroup) {
  const card = el('div', 'footer-info' + (item.itemKey ? ` footer-${item.itemKey}` : ''));
  card.dataset.fgroup = fgroup;
  const head = `${item.labelEn || ''} ${item.labelZh || ''}`.trim();
  if (head) card.appendChild(el('p', 'mb-xs font-bold', head));
  return card;
}

// 連結一律用後台填的 url（user 2026-10-01：地址等不再前台自動生成）；http(s) 開新分頁，mailto:/tel:/站內路徑原地
const isExternalUrl = (url) => /^https?:/i.test(url);

// 文字項（標題＋內文＋選填連結）。只有標題沒內文＝兩行卡（如關聯單位，整卡可點）；有內文＝粗體標題＋內文行（連結掛內文）。
// 舊類型 info/phone/address/link（後台遷移前資料）一律走這裡：phone 的國碼／號碼／分機併成英文內文。
function buildText(item, fgroup) {
  const phone = item.phoneNumber ? `${item.phoneCountry || ''} ${item.phoneNumber}`.trim() + (item.phoneExt ? ` #${item.phoneExt}` : '') : '';
  const textEn = item.textEn || phone;
  const textZh = item.textZh;
  if (!textEn && !textZh) {
    const card = item.url ? link(item.url, { className: 'footer-unit', external: isExternalUrl(item.url) }) : el('div', 'footer-unit');
    card.dataset.fgroup = fgroup;
    card.appendChild(el('span', 'footer-unit-en mb-en-zh-s', item.labelEn || ''));
    const zh = el('span', 'footer-unit-zh', item.labelZh || '');
    zh.dataset.zh = '';
    card.appendChild(zh);
    return card;
  }
  const card = infoShell(item, fgroup);
  const line = (text, cls) => {
    const p = el('p', cls);
    if (item.url) { const a = link(item.url, { external: isExternalUrl(item.url) }); a.textContent = text; p.appendChild(a); }
    else p.textContent = text;
    card.appendChild(p);
    return p;
  };
  if (textEn) line(textEn, 'max-w-sm' + (textZh ? ' mb-xs' : ''));
  // 中文整行不拆（user 2026-10-01「104336 不需要分行」）：桌面散佈卡 nowrap 一行（footer.css .footer-text-zh）
  if (textZh) line(textZh, 'footer-text-zh').dataset.zh = '';
  return card;
}

// 分頁說明文字（footer_tabs.note，選填；user 2026-10-03）：純文字、不可點、無 hover。留空＝該分頁不渲染（如關聯單位）。
// 第一行＝粗體標題，其餘照後台換行顯示。桌面貼散佈區左下角、散佈卡避開（footer-scatter.js 當 obstacle）；
// 外層＝定位／旋轉／clip-reveal 遮罩，內層做進出場位移。非桌面暫不顯示（footer.css）
function buildNote(tab) {
  const lines = String(tab.note || '').split(/\r?\n/).map((s) => s.trim());
  while (lines.length && !lines[0]) lines.shift();
  if (!lines.length) return null;
  const box = el('div', 'footer-note');
  box.dataset.fgroup = tabGroup(tab);
  const inner = el('div', 'footer-note-inner');
  inner.appendChild(el('p', 'footer-note-title font-bold', lines.shift()));
  const body = lines.join('\n').trim();
  if (body) inner.appendChild(el('p', 'footer-note-body', body));
  box.appendChild(inner);
  return box;
}

// Copyright：「Copyright ©」固定，後面二選一（user 2026-10-01）：後台 footer_settings 開「自動年份」＝今年（每年自動換），
// 否則＝後台文字。沒設定（後台未建／抓不到）＝維持 HTML 靜態「Copyright © SCCD」
function renderCopyright(footerRoot, copyright) {
  const p = footerRoot.querySelector('.footer-copyright');
  if (!p || !copyright) return;
  const tail = copyright.autoYear ? String(new Date().getFullYear()) : (copyright.text || '').trim();
  if (tail) p.textContent = `Copyright © ${tail}`;
}

function buildTabButton(tab, active, markRatio) {
  const btn = el('button', 'footer-tab' + (active ? ' is-active' : ''));
  btn.type = 'button';
  btn.dataset.fgroup = tabGroup(tab);
  btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  btn.setAttribute('aria-label', `${tab.nameEn} ${tab.nameZh}`);
  if (tab.markIconUrl) {
    const mark = el('span', 'footer-tab-mark');
    mark.setAttribute('aria-hidden', 'true');
    mark.style.setProperty('--tab-mark-src', `url('${resolveAsset(tab.markIconUrl)}')`);
    if (markRatio) mark.style.aspectRatio = String(markRatio);
    btn.appendChild(mark);
  }
  btn.appendChild(el('span', 'footer-tab-en', tab.nameEn || ''));
  btn.appendChild(el('span', 'footer-tab-zh', tab.nameZh || ''));
  return btn;
}

function renderLegal(footerRoot, legal, labels) {
  if (!legal || !legal.length) return;
  const privacy = footerRoot.querySelector('.footer-privacy > div');
  if (!privacy) return;
  privacy.querySelectorAll('[data-footer-legal]').forEach((n) => n.remove());
  const anchor = privacy.querySelector('.footer-a11y-badge') || privacy.firstChild;
  legal.forEach((lg) => {
    // ⚠️ 站內頁 href 要用 pathname 形式不能用 sitePath()（完整 http URL 會被 router 攔截器當外部連結放行
    //    → 整頁重載、footer/頁面退場動畫全不播）；SITE_BASE_PATHNAME 前綴讓子路徑部署也成立
    const a = link(SITE_BASE_PATHNAME + 'pages/' + (lg.url || ''), { external: false });
    a.dataset.footerLegal = '1';
    const row = labels[lg.key] || {};
    a.append(el('span', 'footer-legal-en mb-en-zh-s', `${row.en || lg.labelEn} `), el('span', 'footer-legal-zh', row.zh || lg.labelZh));
    privacy.insertBefore(a, anchor);
  });
}

/** 渲染單一 footer root（idempotent；重呼叫先清本模組節點再建） */
export async function renderFooterContent(footerRoot) {
  if (!footerRoot) return;
  const area = footerRoot.querySelector('.footer-random');
  const tabsBox = footerRoot.querySelector('.footer-tabs');
  if (!area || !tabsBox) return;

  const source = footerSource();
  footerRoot.dataset.footerSource = source;
  // ui_labels 失敗回 {}（不 reject）；header 已抓過＝吃 single-flight 快取
  const [{ tabs, copyright }, labels] = await Promise.all([getFooterData(source), loadUiLabels()]);
  // 抓的途中換了另一套（快速進出連結頁）＝那邊的重建會接手
  if (footerRoot.dataset.footerSource !== source) return;
  area.querySelectorAll('[data-footer-rendered]').forEach((n) => n.remove());
  if (!tabs || !tabs.length) return;

  // tab 標誌 viewBox 比例先量好（wordmark 才需要；社群 icon 走方框）
  const markUrls = [...new Set(tabs.map((t) => t.markIconUrl).filter(Boolean))];
  const ratioMap = {};
  await Promise.all(markUrls.map(async (u) => { ratioMap[u] = await getSvgRatio(resolveAsset(u)); }));

  const current = area.dataset.fgroup;
  const activeKey = tabs.some((t) => tabGroup(t) === current) ? current : tabGroup(tabs[0]);
  area.dataset.fgroup = activeKey;

  tabsBox.querySelectorAll('.footer-tab').forEach((n) => n.remove());
  area.querySelectorAll('[data-footer-rendered]').forEach((n) => n.remove());

  const frag = document.createDocumentFragment();
  tabs.forEach((tab) => {
    tabsBox.appendChild(buildTabButton(tab, tabGroup(tab) === activeKey, ratioMap[tab.markIconUrl]));
    const items = Array.isArray(tab.items) ? tab.items : [];
    const socials = items.filter((i) => i && i.type === 'social');
    let socialPlaced = false;
    items.forEach((item) => {
      if (!item) return;
      let node = null;
      if (item.type === 'social') {
        if (socialPlaced) return;
        node = buildSocialGroup(socials, tabGroup(tab));
        socialPlaced = true;
      } else node = buildText(item, tabGroup(tab));
      node.dataset.footerRendered = '1';
      frag.appendChild(node);
    });
    const note = buildNote(tab);
    if (note) { note.dataset.footerRendered = '1'; frag.appendChild(note); }
  });
  area.appendChild(frag);
  renderLegal(footerRoot, LEGAL, labels);
  renderCopyright(footerRoot, copyright);
}
