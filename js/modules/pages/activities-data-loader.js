/**
 * Activities Data Loader Module
 * 負責讀取 JSON 資料並渲染 Activities 相關頁面的 HTML
 */

import { openLightbox } from '../lightbox/activities-lightbox.js';
import { isHlsUrl, isDirectVideoUrl, videoMediaFromUrl, hydrateHlsThumbs } from '../ui/video-player.js';
import { setupClipReveal, revealHidden } from '../ui/scroll-animate.js';
import { hideRows, flipTitleRows, revealRows, coverZebra, uncoverZebra } from '../ui/list-row-reveal.js';
import { prefersReducedMotion } from '../ui/reduce-motion.js';
import { registerPageCleanup } from '../ui/page-cleanup.js';
import { makeActivatable } from '../ui/a11y.js';
import { ensureFlagIconsCss } from '../ui/ensure-flag-icons.js';
import { countryName, withCountry } from '../../data/country-names.js';
import { guestOrgs } from './guest-orgs.js';
import { DUR, EASE, MOTION } from '../ui/motion.js';
import { refreshStickyPinObservers, isAccordionBusy } from '../accordions/list-accordion.js';
import { markProgrammaticScroll } from '../ui/activities-search.js';
import { buildSyncedMarqueeTimeline, marqueeSpeed } from '../ui/marquee-overflow.js';
import { loadSummerCamp } from './summer-camp-source.js';
import { loadActivityCollection, loadPermanentExhibitions } from './activities-source.js';
import { loadDegreeShow } from './degree-show-source.js';
// '/data/x.json' 字串在 activities 只當 section 識別字（deriveHostSection / _panelSelectorMap 等；檔案本身已刪，
// 資料一律 Directus＋last-known-good，見 activities-source.js）；loadListInto 沒收到 data 時才 fetch url（alumni 本地資料用）
import { sitePath, SITE_BASE_PATHNAME } from '../ui/site-base.js';
import { currentPage, tabSlug, publicUrl } from '../../config/slugs.js';

// ── Marquee/chevron 量測合批佇列（2026-09-05 開/關卡頓修）─────────────────────
// 開/關 item 時 content 內所有 marquee wrap 的 per-wrap ResizeObserver 同一批直發 fire，逐 wrap
// 讀（clientWidth/scrollWidth 簽名）寫（data-marquee-paired/is-overflow/gsap.set）交錯＝逐對 forced reflow
// 全落在動畫幀（lectures 講者多段 EN/ZH 最重；CDP 歸因 reconcileChunk 93 取樣、long task 53-75ms×4）。
// gallery:check 九輪已改 idle 派發（list-accordion dispatchGalleryCheckWhenIdle），RO 直發是漏網——同哲學
// 「不重構 checkOverflow、只挪派發時機」：RO / fonts.ready / resize fallback / chevron RO 一律進佇列，flush：
//   ① accordion 還在動（isAccordionBusy＋.list-opening reveal 期；純 class/時戳查、零 layout 讀）→ 延下一幀，
//      1.5s 兜底強制跑（防旗標卡死餓死量測）
//   ② 8ms/幀預算分幀（同 initMarquees 初建 step pattern）
//   ③ pair 去重：EN/ZH 兩顆 RO 各 fire 一次、同輪只處理一次（partner 用 DOM 兄弟找、零 layout 讀）
// 佇列 key=元素、value=該元素的 check 閉包（Map 天然去重重複 fire）。
const _mqPending = new Map();
let _mqArmed = false;
let _mqDeferStart = 0;
let _mqCleanupHooked = false;
function _mqAnimBusy() {
  return isAccordionBusy() || !!document.querySelector('.list-opening');
}
function _mqPartnerOf(el) {
  if (!el.classList.contains('list-title-marquee')) return null;
  const parent = el.parentElement;
  if (!parent) return null;
  const sib = [...parent.querySelectorAll(':scope > .list-title-marquee')];
  const i = sib.indexOf(el);
  if (i === -1) return null;
  return sib[i % 2 === 0 ? i + 1 : i - 1] || null;
}
function _mqFlush() {
  if (_mqPending.size === 0) { _mqArmed = false; return; }
  // 安靜窗（2026-09-10）：除 accordion busy 外也擋「400ms 內捲動過」——開啟後的 GSAP 對齊捲動每幀寫 layout，
  // 此處 drain 的讀跟它交錯＝每幀強制 reflow（#4 開關卡頓殘餘）。1.5s 兜底防餓死不變。
  if (!measureQuiet() && performance.now() - _mqDeferStart < 1500) { requestAnimationFrame(_mqFlush); return; }
  const covered = new Set();
  const budget = performance.now() + 8;
  for (const [el, fn] of _mqPending) {
    _mqPending.delete(el);
    if (covered.has(el)) continue;
    if (el.isConnected) {
      const partner = _mqPartnerOf(el);
      if (partner) covered.add(partner);
      fn();
    }
    if (performance.now() >= budget) break;
  }
  if (_mqPending.size) requestAnimationFrame(_mqFlush);
  else _mqArmed = false;
}
function queueMarqueeCheck(el, fn) {
  _mqPending.set(el, fn);
  if (!_mqCleanupHooked) {
    _mqCleanupHooked = true;
    registerPageCleanup(() => { _mqPending.clear(); _mqArmed = false; _mqCleanupHooked = false; });
  }
  if (!_mqArmed) { _mqArmed = true; _mqDeferStart = performance.now(); requestAnimationFrame(_mqFlush); }
}

// 量測安靜窗（2026-09-10，#4 開關卡頓修）：per-item IO 讓 marquee 首次量測改「捲近才量」後，開/關 accordion
// 或捲動會把一批 item 推過觀察邊界＝首次量測（讀寫交錯 reflow）剛好疊在動畫/捲動幀上（實測 4 次開關 318 次
// rebuild、8.9s long tasks）。pump 在「accordion 動畫中或 400ms 內捲動過」一律延後，靜止才 drain——
// 靜止時的 reflow 沒有並行動畫＝掉幀無感。scroll 用 capture 聽（inner-scroll box 的 scroll 不冒泡到 window）。
let _lastUserScrollTs = 0;
let _scrollTsHooked = false;
function ensureScrollTsHook() {
  if (_scrollTsHooked) return;
  _scrollTsHooked = true;
  const onScroll = () => { _lastUserScrollTs = performance.now(); };
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  registerPageCleanup(() => { document.removeEventListener('scroll', onScroll, { capture: true }); _scrollTsHooked = false; });
}
function measureQuiet() { return !_mqAnimBusy() && performance.now() - _lastUserScrollTs >= 400; }

// deep-link 導航（hero wait＋平滑捲＋accordion 展開）比一般路徑長，固定 1.6s 延遲的 marquee 量測／item 綁定
// 會撞進可視動畫窗口（診斷見 docs/activities-deeplink-卡頓診斷與修法.md）。導航方（activities-section-switch）
// 進 deep-link 時掛一個 settle promise，兩個 deferred timer fire 後先等它才起跑。模組級跨 SPA 殘留 → 離頁自清。
let _listWorkGate = null;
export function deferListWorkUntil(promise) {
  _listWorkGate = promise;
  if (promise) registerPageCleanup(() => { if (_listWorkGate === promise) _listWorkGate = null; });
}
function afterListWorkGate(fn) { _listWorkGate ? _listWorkGate.then(fn) : fn(); }

// deep-link 在 hero 期間就建清單（首批＋建到目標）：收合內容的 <img> 出生 eager＝上百張縮圖跟 hero banner 搶頻寬，
// banner preload 等滿 4s decode 上限才揭、滑進還沒到的空圖（user 2026-10-04「hero 進場卡、尤其圖片」，headless 實測
// banner 1.1s→5.3s）。窗口內建的 img 一律出生 lazy（展開＝可見即載），gate 解開才轉 eager 補預載。
// 已帶 loading 的（poster 有 AR 本就 lazy）不動。
let _imgGate = null;
export function gateListImagesUntil(promise) {
  const gate = _imgGate = promise.catch(() => {}).then(() => {
    if (_imgGate !== gate) return;
    _imgGate = null;
    releaseGatedImages(document);
  });
  registerPageCleanup(() => { if (_imgGate === gate) _imgGate = null; });
}
// deep-link 目標 item 不等 gate（navigateToItem 於 hero 播完後先放＝捲過去途中就在載，不跟其餘縮圖一起排）
/** @param {ParentNode} root */
export function releaseGatedImages(root) {
  root.querySelectorAll('img[data-img-gated]').forEach(img => { img.removeAttribute('data-img-gated'); /** @type {HTMLImageElement} */ (img).loading = 'eager'; });
}
const gateImgs = (html) => _imgGate ? html.replace(/<img(?![^>]*\sloading=)/g, '<img loading="lazy" data-img-gated') : html;

// ── Reference label lookup ────────────────────────────────────────────────────
// P1-5：ref title 由 activities-source remapRef 的 M2A deep-fetch 直接帶（Directus 單一來源）；本地 JSON id 是人工碼、
// Directus 是 UUID → 舊「回查本地補 title」永遠 miss、純浪費，已移除。SECTION_LABELS 只補 section 名（label）。

export const SECTION_LABELS = {
  workshop:           { en: 'Workshop',                      zh: '工作坊' },
  industry:           { en: 'Industry Partnerships',         zh: '產學合作' },
  lectures:           { en: 'Lectures',                      zh: '講座' },
  'students-present': { en: 'Students Present',              zh: '學生自主' },
  'summer-camp':      { en: 'Summer Camp',                   zh: '暑期體驗營' },
  exhibitions:        { en: 'Exhibitions',                   zh: '展演' },
  competitions:       { en: 'Competitions',                  zh: '競賽' },
  conferences:        { en: 'Forums',                        zh: '論壇' },
  visits:             { en: 'Visits',                        zh: '參訪' },
};

// P1-5：title 由 activities-source remapRef 的 M2A deep-fetch 直接帶（單語就顯示單語，資料導向）；此處只補 label（section 名）。
function resolveRef(ref) {
  if (!ref || !ref.section || !ref.itemId) return;
  const labelMap = SECTION_LABELS[ref.section];
  if (labelMap) {
    if (!ref.labelEn) ref.labelEn = labelMap.en;
    if (!ref.labelZh) ref.labelZh = labelMap.zh;
  }
}

// Ref btn click 分派：pdfUrl 走共用 PDF viewer（sccd:open-pdf）／否則走 SPA item 跳轉
// pdfUrl btn 走 button + dataset；section/itemId btn 走 __sccdNavigateToItem；ref.href 走原生 <a> 不走此 handler
// pdfUrl btn 額外 reverse-lookup「此 PDF 還被哪些 activity ref 到」，filter 掉當前 host 後給 viewer 顯示
function bindRefBtnClick(btn) {
  btn.addEventListener('click', async () => {
    const pdfUrl = btn.dataset.refPdfUrl;
    if (pdfUrl) {
      const titleEn = btn.dataset.refTitleEn || '';
      const titleZh = btn.dataset.refTitleZh || '';
      const color = SCCDHelpers.getRandomAccentColor();
      const hostSection = btn.dataset.refHostSection || '';
      const hostItem    = btn.dataset.refHostItem || '';
      // 先 dispatch（讓 viewer 立刻 open 不延遲），references 之後 lazy lookup 再 setReferences
      // 但目前 viewer setReferences 是在 sccd:open-pdf handler 內同步呼叫，需把 references 也跟著 await
      // — 索引第二次以後是 cached，僅首次 ~一次 fetch 延遲
      const { getPdfRefSources } = await import('./pdf-cross-ref-index.js');
      const references = await getPdfRefSources(pdfUrl, {
        excludeSection: hostSection,
        excludeItemId: hostItem,
      });
      document.dispatchEvent(new CustomEvent('sccd:open-pdf', {
        detail: { pdfUrl, title: { en: titleEn, zh: titleZh }, color, references },
      }));
      return;
    }
    // press ref：有 media → 原地開 activities lightbox（同 library press 點擊，不跳 library）。
    const pressMediaRaw = btn.dataset.refPressMedia;
    if (pressMediaRaw) {
      let media = [];
      try { media = JSON.parse(pressMediaRaw); } catch (_) { /* 壞 JSON → 不開 */ }
      if (media.length) {
        const title = { en: btn.dataset.refTitleEn || '', zh: btn.dataset.refTitleZh || '' };
        const color = SCCDHelpers.getRandomAccentColor();
        openLightbox(media, 0, { title, color });
      }
      return;
    }
    const section = btn.dataset.refSection;
    const itemId  = btn.dataset.refItem;
    // 只有 section/itemId 跳轉 btn 才導航。award/press href 連結（→ library）走原生 <a>，沒 section；
    // 沒 section 仍呼叫會 navigateToItem(undefined) → switchToSection(undefined)，其 exit 動畫被換頁
    // cleanup 殺掉 onComplete 沒跑 → switching 永卡 true，回到本頁後所有 panel 載入被擋（內容/hero 空白）。
    if (section && typeof window.__sccdNavigateToItem === 'function') {
      window.__sccdNavigateToItem(section, itemId || null);
    }
  });
}

// Helper: 為 list-item 內的海報及 gallery 圖片加上 hover 旋轉歸 0 效果
// 對齊 library files/album 模式：random rotation 1~3°（兩邊隨機 sign），hover 歸 0
function bindMediaHover(container) {
  // scope 可為容器（掃內含 .list-item）或單一 .list-item（分幀逐 item 綁時傳自己）
  const _items = container.matches?.('.list-item') ? [container] : container.querySelectorAll('.list-item');
  _items.forEach(workshopItem => {
    const applyHover = (wrapper) => {
      if (wrapper.dataset.hoverInit) return;
      wrapper.dataset.hoverInit = '1';
      const img = wrapper.querySelector('img');
      if (!img) return;
      // overflow:visible 避免裁掉旋轉後的角。poster／album 外框出生就不帶 overflow-hidden（角度出生已烙，
      // 等這裡才放開＝deep-link binds 延後 1.6s+settle 期間展開的海報四角先被裁、過一下才恢復，user 2026-10-04）
      wrapper.style.overflow = 'visible';
      // 角度出生已烙在 HTML（mediaRot：圖＋佔位框同角）；沒烙的（HLS 截幀 tile 等）才在此補抽。
      // 旋轉幅度刻意小（0.5°~1.5°），避免外溢過多影響 layout；六輪 2-B：純寫、零 computed 讀，hover 的 gsap.to 從此 CSS rotate 接手。
      if (!img.dataset.initDeg) {
        const initDeg = mediaDeg();
        img.dataset.initDeg = initDeg;
        img.style.transform = `rotate(${initDeg}deg)`;
      }
      // hover 轉正、離開換新角（user 2026-10-19）；佔位框一起轉（色塊載完已移除＝落空即只轉圖）
      const turnees = () => [img, wrapper.querySelector(':scope > .gallery-ph')].filter(Boolean);
      wrapper.addEventListener('mouseenter', () => {
        gsap.to(turnees(), { rotation: 0, duration: DUR.fast, ease: EASE.enterSoft });
      });
      wrapper.addEventListener('mouseleave', () => {
        const deg = SCCDHelpers.rerollAngle(mediaDeg, img.dataset.initDeg);
        img.dataset.initDeg = deg;
        gsap.to(turnees(), { rotation: +deg, duration: DUR.fast, ease: EASE.enterSoft });
      });
    };

    // 海報及所有有 data-lightbox-open 的容器
    workshopItem.querySelectorAll('[data-lightbox-open]').forEach(wrapper => applyHover(wrapper));

    // gallery 裸 <img>（沒有包在 [data-lightbox-open] 裡的）
    workshopItem.querySelectorAll('.gallery-inner img').forEach(img => {
      const existingWrapper = img.closest('[data-lightbox-open]');
      if (!existingWrapper) applyHover(img.parentElement);
    });

    // album thumbnails（buildAlbumsHtml 渲染的每張縮圖）
    workshopItem.querySelectorAll('.album-thumb-btn').forEach(btn => applyHover(btn));
  });
}


// ── Shared HTML Builders ─────────────────────────────────────────────────────

// 建立 media list（海報 → videos → images）
// 不去重：user 要求後台 key 兩張一樣的圖就放兩張（外層 thumbnail 與 lightbox 數量必須對齊）
// 防禦性：images/videos 陣列裡若有 null/空字串/whitespace，map 前先 filter 掉避免 lightbox 出現空 thumbnail
const isValidUrl = (s) => typeof s === 'string' && s.trim() !== '';
// *-source.js 已把 images／videos／videoLinks 都整成 string array（cdnUrls／ytUrls）；這裡只擋空值與非陣列。
const normalizeMediaArr = (arr) => Array.isArray(arr) ? arr.filter(isValidUrl) : [];

// 取整筆 item 所有影片 URL：activities 已把 videoLinks 折進 videos；degree-show／album 來源只給 videoLinks
function getAllVideos(item) {
  return [...normalizeMediaArr(item.videos), ...normalizeMediaArr(item.videoLinks)];
}

// wysiwyg content 後台 user 編輯後可能只剩純文字 + \r\n（TinyMCE Text mode / Shift+Enter）
// 沒 <p> wrap 的話前端 admission-body flex gap-md 抓不到 children，視覺一坨。
// 偵測到 raw 不含 <p>/<br>/<div>/<li> 等 block tag → 自動分段：
//   - 連續換行（空行）→ </p><p>
//   - 單一換行 → <br>
//   - 整段 wrap <p>
// 已有 HTML tag 的（import source / TinyMCE Visual mode）直接 return 原樣
// CMS 富文本編輯者不會逐段標 → 自動幫「以中文為主」的區塊補 data-zh，
// 讓中文段落吃 ZH 獨立行距（--line-height-zh-*；p 的規則在 lists.css .admission-body p[data-zh]，
// 標題/li 走 typography.css 的 hN[data-zh]／[data-zh] fallback）。
// ⚠️「含一個中文字」不夠：donate 英文清單嵌中文專有名詞（"院系務發展基金"/"指定用途"）會被誤標成 ZH、
//    整行英文吃到 1.4 ZH 行距而比兄弟英文行鬆。改判「中文字數 > 英文字母數」才算中文區塊。
const CJK_RE = /[㐀-鿿]/;
function isMostlyCjk(text) {
  const cjk = (text.match(/[㐀-鿿]/g) || []).length;
  const latin = (text.match(/[A-Za-z]/g) || []).length;
  return cjk > latin;
}
function tagCjkBlocks(html) {
  if (typeof document === 'undefined' || !CJK_RE.test(html)) return html;
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  tpl.content.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, blockquote').forEach(el => {
    if (!el.hasAttribute('lang') && !el.hasAttribute('data-zh') && isMostlyCjk(el.textContent)) el.setAttribute('data-zh', '');
  });
  return tpl.innerHTML;
}

export function normalizeBodyHtml(raw) {
  if (!raw || typeof raw !== 'string') return raw || '';
  let html;
  if (/<(p|br|div|li|h[1-6]|ul|ol)\b/i.test(raw)) {
    html = raw; // 已有 block tag → 原樣
  } else {
    const escaped = raw
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    const paragraphs = escaped.split(/\r?\n\s*\r?\n/).map(p => p.trim()).filter(Boolean);
    html = paragraphs.map(p => `<p>${p.replace(/\r?\n/g, '<br>')}</p>`).join('');
  }
  return tagCjkBlocks(html);
}
function buildItemMedia(item) {
  const videos = getAllVideos(item);
  const images = normalizeMediaArr(item.images);
  const all = [
    ...(isValidUrl(item.poster) ? [{ type: 'image', src: item.poster.trim(), thumb: item.poster.trim() }] : []),
    ...videos.filter(isValidUrl).map(url => videoMediaFromUrl(url)).filter(Boolean),
    ...images.filter(isValidUrl).map(src => ({ type: 'image', src: src.trim(), thumb: src.trim() })),
  ];
  return all.filter(m => m.src);
}

// Albums list HTML（每筆 = 一個 album，各自有獨立 media，點擊開 lightbox）
// 過濾掉沒有 images 的 album：user 反映「list 裡有些 album 沒圖片卻仍能切換過去」
// 沒圖片就不該佔 list 位置（即使有 date/location 也不渲染）
// unbounded=true 時拿掉內層 max-height + scroll（permanent exhibitions 預設展開，user 希望整個 album list 直接攤開不需內層 scroll）
function buildAlbumsHtml(item, { unbounded = false, defer = false } = {}) {
  if (!item.albums?.length) return '';
  // images 內任何 null/空字串/whitespace 先剔除。無圖 album 仍渲染其 metadata（year/date/location）——
  //   場次是事實紀錄（如常設展每學期一場），「有什麼渲染什麼」；只是無圖時不出縮圖列、整列不可點（不開空 lightbox）。
  //   完全沒 metadata 也沒圖的 album 才剔除（避免空白列；user 2026-11-05 再確認「沒內容才不渲染、有 title 照渲染」）。
  const albums = item.albums
    .map(a => ({ ...a, images: (a.images || []).filter(isValidUrl).map(s => s.trim()) }))
    .filter(a => a.images.length > 0 || a.year || a.date || a.location || a.location_zh);
  if (albums.length === 0) return '';

  const itemsHtml = albums.map((album) => {
    const mediaJson = JSON.stringify(album.images.map(src => ({ type: 'image', src, thumb: src }))).replace(/"/g, '&quot;');
    // Lightbox title 用「該 album 本身」(date + location)，不是父 list-item 標題
    const albumTitleEn = [album.date, album.location].filter(Boolean).join('  ');
    const albumTitleZh = album.location_zh || '';
    const albumTitleJson = JSON.stringify({ en: albumTitleEn, zh: albumTitleZh }).replace(/"/g, '&quot;');
    // 每張縮圖獨立 button + data-album-index，click 開 lightbox 對應 index
    // onerror 自摧毀單張 thumb：broken 檔不留 broken icon（對齊 buildPosterHtml）
    // 載入佔位色塊 + aspect-ratio 預留寬（同 buildGalleryHtml，見 mediaRot／佔位註解）
    const thumbsHtml = album.images.map((src, i) => {
      const d = album.imageDims?.[i];
      const ar = (d && d.w && d.h) ? ` aspect-ratio: ${d.w}/${d.h};` : '';
      const r = mediaRot();
      return `
      <button type="button" class="album-thumb-btn relative flex-shrink-0 cursor-pointer" data-album-index="${i}" style="height: 72px;${ar}">
        <img ${srcAttr(defer)}="${src}" alt="" decoding="async" class="h-full w-auto block"${r.img} onerror="this.parentElement.style.display='none'">
        ${r.ph}
      </button>
    `;
    }).join('');
    // chevron 預渲染（同 buildGalleryHtml）：72px 高縮圖估寬（無尺寸保守 108）＋gap-sm 16
    const estW = album.images.reduce((s, _, i) => { const d = album.imageDims?.[i]; return s + ((d && d.w && d.h) ? 72 * d.w / d.h : 108); }, 0)
      + Math.max(0, album.images.length - 1) * 16;
    const preChev = estW > 1300;
    // 結構：外層 grid 2 col [year | content]，year 在最左 col1，content 在 col2
    //   content (col2) = flex-col 兩段：
    //     ① date + title 同一橫排 group（user 視為一組「上層 metadata」）
    //     ② album-gallery（獨立區塊，視覺在 date/title group 下方，起點對齊 date 左緣 = col2 左緣）
    //   user 指定：date 跟 album 「不是一起的」，album 是該 group 的下方延伸，所以 col2 內部用 flex-col 而非 nested grid
    // 結構：外層 flex-col gap-md（避免 grid cell 各別 sticky 的問題）
    //   ① sticky row：grid 3-col [year | date | title]，整列單一 sticky element
    //   ② album-gallery row：同樣 grid 3-col template 對齊，第一個 col 空 spacer 撐 year 寬，
    //      第二 col 起 album-gallery（chevron + thumbs），thumbnail 第一張視覺對齊 date 左緣
    // year : date : location = 1 : 2 : 10。每個 album 各自獨立 grid，用共用 template 跨列對齊。
    return `
      <div class="album-thumb-item flex flex-col gap-sm py-sm mr-xl"
           data-album-media="${mediaJson}"
           data-album-title="${albumTitleJson}">
        <div class="album-sticky-cell grid grid-cols-[1fr_2fr_10fr] items-start gap-x-md pb-xs">
          <div class="flex-shrink-0">${album.year ? `<p class="text-s font-bold">${album.year}</p>` : ''}</div>
          <div class="flex-shrink-0">${album.date ? `<p class="text-s font-bold">${album.date}</p>` : ''}</div>
          ${SCCDHelpers.isMobileLayout()
            // 手機（user 2026-10-29）：英、中各一行，超出才 marquee（同其他卡片的地點）
            ? `<div class="min-w-0">${mqLines('text-s font-bold', album.location, album.location_zh, 'mb-en-zh-s')}</div>`
            : `<div class="min-w-0">
            ${album.location ? `<p class="text-s font-bold">${album.location}</p>` : ''}
            ${album.location_zh ? `<p class="text-s font-bold">${album.location_zh}</p>` : ''}
          </div>`}
        </div>
        <!-- album-gallery row：2-col grid [隱藏 year spacer（撐同 sticky row 的 year 欄寬） | album-gallery]，
             兩 row 各自獨立 grid，靠「同內容 year」讓 col1 等寬 → col2 左緣＝sticky row 的 date 左緣，thumbnail 對齊日期左緣。
             chevron 改 absolute 疊在 track 左右（不佔位、不把 thumbnail 往右推），thumbs 恆貼 date 左緣（user 2026-07-14）。
             無圖 album 不渲染此列（只留上方 metadata），避免空 gallery + 不可點列。 -->
        ${album.images.length ? `<div class="grid grid-cols-[1fr_12fr] items-center gap-x-md">
          <div aria-hidden="true"></div>
          <div class="album-gallery relative flex items-center min-w-0">
            <button type="button" class="album-prev ${preChev ? '' : 'invisible '}absolute left-0 top-1/2 -translate-y-1/2 z-10 w-[32px] h-[32px] flex items-center justify-start text-s hover:opacity-60"${preChev ? ' style="opacity:0.5;cursor:var(--cursor-not-allowed)"' : ''}>
              <span class="icon icon-chevron-list icon-s"></span>
            </button>
            <div class="album-track flex-1 min-w-0" style="clip-path: inset(-100px -0.5rem); padding: var(--spacing-xs) 0;">
              <div class="album-track-inner flex items-center gap-sm" style="transition: transform var(--dur-fast) ease, opacity var(--dur-fast) ease;">
                ${thumbsHtml}
              </div>
            </div>
            <button type="button" class="album-next ${preChev ? '' : 'invisible '}absolute right-0 top-1/2 -translate-y-1/2 z-10 w-[32px] h-[32px] flex items-center justify-end text-s hover:opacity-60">
              <span class="icon icon-chevron-list icon-s rotate-180"></span>
            </button>
          </div>
        </div>` : ''}
      </div>
    `;
  }).join('');

  return unbounded
    ? `<div class="item-albums">${itemsHtml}</div>`
    : `<div class="item-albums overflow-y-auto list-scroll" style="max-height: 252px;">${itemsHtml}</div>`;
}

// 海報區塊 HTML
// poster 只渲染後台實際填的 item.poster；沒填就不渲染 poster 區（user 2026-08-28 改：不再 fallback 用 images[0]，
// 避免右側多出一張 poster、且跟 gallery 第一張重複）。相簿仍照常從 gallery 出。item.poster 恆對應 mediaList[0]（buildItemMedia）。
// 載入佔位同 gallery（mediaRot，2026-10-03 取代七輪「載好才滑入」）：圖出生藏著、色塊出場才露。

// onerror 自摧毀 wrapper：URL 對但圖檔 404 / 跨域擋下時不會留 broken icon
export function buildPosterHtml(item, defer = false) {
  const src = item.poster || '';
  if (!src) return '';
  // 有原圖尺寸 → wrapper 設 aspect-ratio 預留高度（載入前就佔位、免 layout shift），並解鎖 poster loading="lazy"
  //（原本不能 lazy＝0 面積永不觸發載入，見 memory reference_activities_switch_ro_recalc_storm ①）。拿不到尺寸則維持 eager + load 補償動畫。
  // --poster-ar：手機海報寬＝min(欄寬, 高上限×比例)（lists.css activities 手機段）
  const ar = (item.posterW && item.posterH) ? ` style="aspect-ratio: ${item.posterW}/${item.posterH}; --poster-ar: ${(item.posterW / item.posterH).toFixed(4)}"` : '';
  const lazy = ar ? ' loading="lazy"' : '';
  const r = mediaRot();
  return `
    <div class="relative cursor-pointer" data-lightbox-open data-lightbox-index="0"${ar}>
      <img ${srcAttr(defer)}="${src}"${lazy} alt="${item.title} poster" decoding="async" class="poster-img w-full block object-cover"${r.img} onerror="this.closest('[data-lightbox-open]').style.display='none'">
      ${r.ph}
    </div>
  `;
}

// Gallery 區塊 HTML（videos + images，皆 string array）
// 縮圖／poster 載入佔位（2026-10-03，user「先用 ref 的顏色做 placeholder，像 lightbox 書本的 loading；渲染好 clip reveal 出去」，
// 取代 09-10 的逐張 birth clip-path 揭圖與七輪 poster 滑入）：框內疊 ref 色塊（lists.css .gallery-ph＝--item-color-deep）。
//   ①載入中循環「蓋滿→滑出→空一拍→從另一邊滑回」（CSS gallery-ph-loop；單色要看得出在動、換手要有一刻沒顏色）
//   ②圖 ready 時色塊必先蓋滿才出場露圖：圖出生 visibility:hidden，load 時若在停留段（蓋滿）立刻出場、否則等這圈回到蓋滿
//   ③色塊框跟圖同角旋轉（bindMediaHover 寫 initDeg 時同步、hover 一起轉正）
// load 不冒泡＝document capture 一支接全部，免 inline handler；cached 圖 load 也是非同步 task＝不會早於此 listener。
// 寬度由 imageDims aspect-ratio 預留（舊 LKG 無此欄＝框 0 寬、色塊看不到，revalidate 後自補）。
const PH_DIRS = ['0%, -110%', '0%, 110%', '-110%, 0%', '110%, 0%'];
const phDir = () => `translate(${PH_DIRS[(Math.random() * 4) | 0]})`;
// 媒體微旋角（0.5°~1.5°、兩邊隨機）出生就烙進 HTML（圖＋佔位框同角，data-init-deg 給 bindMediaHover hover 轉回用）：
//   大清單／deep-link 的展開內容 binds 延後 1.6s+settle（見 _bindTimer），原本綁時才寫角度＝展開當下沒角度、過一下才突轉（user 2026-10-03）。
const mediaDeg = () => ((Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random())).toFixed(2);   // bindMediaHover 離開換新角同用
const mediaRot = () => {
  const d = mediaDeg();
  return {
    img: ` style="visibility:hidden; transform: rotate(${d}deg)" data-init-deg="${d}"`,
    ph: `<span class="gallery-ph" aria-hidden="true" style="transform: rotate(${d}deg)"><span style="--ph-in: ${phDir()}; --ph-out: ${phDir()}"></span></span>`,
  };
};
// 收合列（accordion 未展開）的縮圖／海報出生只帶 data-src，點開那列才換 src 開始下載（list-accordion loadDeferredMedia）：
// 大清單會在背景建滿（idleBuild），出生就 src＝沒打開的列也把整條相簿抓完（展演 1124 張≈95MB，user 2026-10-04 定案）。
// 載入中照常是佔位色塊循環。出生即展開的列（data-no-accordion）不延。
const srcAttr = (defer) => (defer ? 'data-src' : 'src');
// 出場（可多張同幀）：寫 animation:none＋蓋滿態 → 一次 style flush → 再寫出場值才走 transition
//（同一次變更裡拿掉 animation 又寫終值＝Chromium 不起 transition、直接 snap，headless 實測）
function phReveal(list) {
  const live = list.filter(({ ph }) => !ph.dataset.done);
  if (!live.length) return;
  live.forEach(({ img, ph, block }) => {
    ph.dataset.done = '1';
    img.style.visibility = '';
    if (prefersReducedMotion()) { ph.remove(); return; }
    block.style.animation = 'none';
    block.style.transform = 'translate(0, 0)';
  });
  void getComputedStyle(live[0].block).transform;   // 一次 flush 涵蓋整批
  live.forEach(({ ph, block }) => {
    if (prefersReducedMotion()) return;
    block.style.transform = phDir();
    setTimeout(() => ph.remove(), 700);
  });
}
// 圖載完→出場：同幀批次處理（首開一列幾十張縮圖一起到；逐張「寫→讀 computed→寫」＝每張一次 forced style/layout，
// 600+ 列的清單上 iPad 首開明顯頓，user 2026-10-31）。先全讀各 block 當下 transform、再分「本就蓋滿→立刻出場」與「等這圈回到蓋滿」
const _phQueue = [];
let _phRaf = 0;
function phFlush() {
  _phRaf = 0;
  const batch = _phQueue.splice(0);
  const states = batch.map(({ block }) => getComputedStyle(block).transform);   // 全讀
  const now = [];
  batch.forEach((it, i) => {
    const t = states[i];
    if (t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)') now.push(it);
    else {
      const go = () => phReveal([it]);
      it.block.addEventListener('animationiteration', go, { once: true });   // 每圈終點＝蓋滿
      setTimeout(go, 2400);   // 兜底：cv:auto 跳過渲染時 iteration 可能不來
    }
  });
  phReveal(now);
}
if (typeof document !== 'undefined') document.addEventListener('load', (e) => {
  const img = /** @type {HTMLElement} */ (e.target);
  const ph = /** @type {HTMLElement | null} */ (img.tagName === 'IMG' ? img.parentElement?.querySelector(':scope > .gallery-ph') : null);
  if (!ph || ph.dataset.done) return;
  _phQueue.push({ img, ph, block: /** @type {HTMLElement} */ (ph.firstElementChild) });
  if (!_phRaf) _phRaf = requestAnimationFrame(phFlush);
}, true);
// 循環每圈重抽滑出／滑回方向（user 2026-10-04「四周隨機、不需要每次同方向」；gallery／poster／影片縮圖共用）：
// 圈界＝蓋滿 translate(0,0)，此刻換 keyframe 引用的 var 不跳。document capture 一支接全部（animation 事件會冒泡）。
if (typeof document !== 'undefined') document.addEventListener('animationiteration', (e) => {
  if (e.animationName !== 'gallery-ph-loop') return;
  const block = /** @type {HTMLElement} */ (e.target);
  block.style.setProperty('--ph-out', phDir());
  block.style.setProperty('--ph-in', phDir());
}, true);

function buildGalleryHtml(item, defer = false) {
  const posterOffset = item.poster ? 1 : 0;
  const videos = getAllVideos(item);
  const images = normalizeMediaArr(item.images);
  // 不蓋整片半透明黑遮罩（user 2026-06-28：遮罩沒跟卡片旋轉、看起來分兩層）→ 改 play 鍵實心白 + drop-shadow，亮縮圖上仍可見
  const playOverlay = `<div class="absolute inset-0 flex items-center justify-center pointer-events-none">
          <svg width="20" height="24" viewBox="0 0 20 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" aria-label="播放 Play" style="filter: drop-shadow(0 1px 4px rgba(0,0,0,0.55));">
            <polygon points="0,0 20,12 0,24" fill="white"/>
          </svg>
        </div>`;
  const galleryItems = [
    ...videos.map((url, vi) => {
      const lbIndex = posterOffset + vi;
      if (isHlsUrl(url) || isDirectVideoUrl(url)) {
        // 自架影片（m3u8 / 直連 mp4）無現成縮圖：先黑 tile 佔位，bindInteractions 的 hydrateHlsThumbs 截幀後補上
        return `<div class="h-full flex-shrink-0 aspect-video relative cursor-pointer" data-lightbox-open data-lightbox-index="${lbIndex}" style="background: #111;">
        <img data-hls-thumb="${url}" alt="" class="w-full h-full object-cover block" style="display:none;">
        ${playOverlay}
      </div>`;
      }
      const videoId = url.match(/(?:v=|youtu\.be\/)([^&?/]+)/)?.[1];
      if (!videoId) return '';
      const r = mediaRot();
      return `<div class="h-full flex-shrink-0 aspect-video relative cursor-pointer" data-lightbox-open data-lightbox-index="${lbIndex}">
        <img ${srcAttr(defer)}="https://img.youtube.com/vi/${videoId}/hqdefault.jpg" alt="" decoding="async" class="w-full h-full object-cover block"${r.img}>
        ${playOverlay}
        ${r.ph}
      </div>`;
    }),
    // onerror 自摧毀 wrapper：URL 對但檔 404 / 跨域擋下時不會留 broken icon（對齊 buildPosterHtml）
    // wrapper aspect-ratio（有 imageDims 時）：img w-auto 載入前 0 寬 → 預留寬度，逐張揭露不推擠鄰居
    ...images.map((src, ii) => {
      const lbIndex = posterOffset + videos.length + ii;
      const d = item.imageDims?.[ii];
      const ar = (d && d.w && d.h) ? ` style="aspect-ratio: ${d.w}/${d.h}"` : '';
      const r = mediaRot();
      return `<div class="h-full flex-shrink-0 relative cursor-pointer"${ar} data-lightbox-open data-lightbox-index="${lbIndex}">
        <img ${srcAttr(defer)}="${src}" alt="" decoding="async" class="h-full w-auto block"${r.img} onerror="this.closest('[data-lightbox-open]').style.display='none'">
        ${r.ph}
      </div>`;
    }),
  ].filter(Boolean);

  if (galleryItems.length === 0) return '';
  // chevron 預渲染（2026-09-10，user「先知道有很多圖就先渲染」）：用已知尺寸估 strip 總寬（video tile 16:9、
  // 圖用 imageDims、無尺寸保守 180px；gap-md 24），遠超任何桌面 track 寬（>1300）＝必溢出 → 出生即帶 chevron
  // （prev 起點在最左＝atStart 樣式），免等開啟後量測才突跳。邊界情況不預渲染、維持量測後出現。
  const estW = videos.length * (120 * 16 / 9)
    + images.reduce((s, _, ii) => { const d = item.imageDims?.[ii]; return s + ((d && d.w && d.h) ? 120 * d.w / d.h : 180); }, 0)
    + (galleryItems.length - 1) * 24;
  const preChev = estW > 1300;
  // 卡片內距四邊同 sm（同上方 .grid／bodyField 的 p-sm，全尺寸共用）；mt-xs＋上方底 sm＝md＝卡內 gap（user 2026-10-29）
  return `
    <div class="gallery-section mt-xs px-sm pb-sm flex items-center">
      <button aria-label="上一批圖片" class="gallery-prev flex-shrink-0 w-[32px] h-[32px] flex items-center justify-start text-s hover:opacity-60" style="${preChev ? 'display:flex;opacity:0.5;cursor:var(--cursor-not-allowed)' : 'display:none'}">
        <span class="icon icon-chevron-list icon-s"></span>
      </button>
      <!-- min-w-0：flex item 的 min-width:auto 會被內容撐開（手機 327px 容器內 track 被撐到 ~357px），
           把 gallery-next 推出 viewport 右側「右 chevron 消失」；album-track 已有同款 fix -->
      <div class="gallery-track flex-1 min-w-0" style="height: 120px; clip-path: inset(-100px -0.5rem);">
        <div class="gallery-inner flex gap-md h-full" style="transition: transform var(--dur-fast) ease, opacity var(--dur-fast) ease;">
          ${galleryItems.join('')}
        </div>
      </div>
      <button aria-label="下一批圖片" class="gallery-next flex-shrink-0 w-[32px] h-[32px] flex items-center justify-end text-s hover:opacity-60" style="${preChev ? 'display:flex' : 'display:none'}">
        <span class="icon icon-chevron-list icon-s rotate-180"></span>
      </button>
    </div>
  `;
}

// 人名 + AKA 別名顯示：AAA（XX）。ZH 全形括號、EN 半形括號帶前導空格；
// 別名該語為空就用另一語（單語別名兩行都顯示，如 LeHo），兩語皆空則無括號。
function formatNameWithAka(name, akaSame, akaOther, zh) {
  if (!name) return '';
  const aka = akaSame || akaOther;
  if (!aka) return name;
  return zh ? `${name}（${aka}）` : `${name} (${aka})`;
}

// 單一講者/來賓 block（name 粗體 + 右側國家；下排 org/affiliation + 右側國家）
// item-level guests 與 conference sessions[].guests 共用同一份渲染。
// 兩種 shape 都接：新(endpoint) nameEn/nameZh/akaEn/akaZh/orgEn/orgZh/country/isAlumni
//                舊(data/X.json) name/name_zh/affiliation/affiliation_zh/country/country_zh/isAlumni
// 英、中各一行 nowrap，超出欄寬走 .list-title-marquee（展開時 processWrap 量溢出、同層兩條配對同步捲）
function mqLines(cls, en, zh, gapCls) {
  return (en ? `<div class="list-title-marquee${zh ? ` ${gapCls}` : ''}"><p class="${cls}">${en}</p></div>` : '')
    + (zh ? `<div class="list-title-marquee"><p class="${cls}" data-zh>${zh}</p></div>` : '');
}

export function buildGuestHtml(g, { showGuestCountry = true, showGuestAffiliation = true } = {}) {
  const gNameEn = g.nameEn || g.name || '';
  const gNameZh = g.nameZh || g.name_zh || '';
  const gAkaEn = g.akaEn || '';
  const gAkaZh = g.akaZh || '';
  const gCountry = g.country || ''; // ISO code（fallback JSON 大寫 / Directus 小寫）；舊 shape 才是顯示字串
  const gOrgs = guestOrgs(g); // 單位清單（見 guest-orgs.js）；每筆各自一排 org + 國家
  const gIsAlumni = g.isAlumni === 'on' || g.isAlumni === true || g.isAlumni;
  // user 2026-06-10 #2：title 與「國家」用 grid 2 欄分開對齊（國家欄固定寬 → 所有 row 的國家落在同一起始 x）；
  //   國家包進 .list-title-marquee，太長超出欄寬就 marquee（不換行不擠壓 title 欄）。
  // code 各自轉大寫碼（同 faculty-slide-in 慣例）；沒填就不渲染（user 2026-08-03：單位沒填國家不該自動顯示）。
  const countryCell = (cls, code, zhFallback) => {
    if (!code) return '';
    const upper = code.toUpperCase();
    const zhName = countryName(code, 'zh');
    const zh = zhName !== upper ? zhName : (zhFallback || '');
    return `<div class="list-title-marquee"><p class="${cls}">${upper}${zh ? ` ${zh}` : ''}</p></div>`;
  };
  // 手機（user 2026-10-29，同 award 主辦單位）：人名／單位英、中各一行（溢出 marquee），國家不另開欄、接在名字後面——
  // 全站同一表示法（country-names.js withCountry：只有一種語言＝國碼國名並排）；沒填國家＝不加
  if (SCCDHelpers.isMobileLayout()) {
    const cc = (code, en, zh) => withCountry(showGuestCountry ? code : '', en, zh, '&ensp;');
    const nm = cc(gCountry, gNameEn && formatNameWithAka(gNameEn, gAkaEn, gAkaZh, false), gNameZh && formatNameWithAka(gNameZh, gAkaZh, gAkaEn, true));
    return `<div class="flex flex-col" style="gap: 0.25rem;">
      <div class="guest-name-cell min-w-0 flex items-start justify-between gap-sm">
        <div class="min-w-0 self-stretch">${mqLines('text-s font-bold', nm.en, nm.zh, 'mb-en-zh-s')}</div>
        ${gIsAlumni ? `<p class="text-s flex-shrink-0">Alumni 系友</p>` : ''}
      </div>
      ${showGuestAffiliation ? gOrgs.map(o => {
        const os = cc(o.country, o.en, o.zh);
        return (os.en || os.zh) ? `<div class="min-w-0">${mqLines('text-xs', os.en, os.zh, 'mb-en-zh-xs')}</div>` : '';
      }).join('') : ''}
    </div>`;
  }
  return `<div class="flex flex-col" style="gap: 0.25rem;">
    <div class="grid gap-md items-start guest-row-grid">
      <div class="guest-name-cell min-w-0 flex items-start justify-between gap-sm">
        <div class="min-w-0">
          ${gNameEn ? `<p class="text-s font-bold${gNameZh ? ' mb-en-zh-s' : ''}">${formatNameWithAka(gNameEn, gAkaEn, gAkaZh, false)}</p>` : ''}
          ${gNameZh ? `<p class="text-s font-bold" data-zh>${formatNameWithAka(gNameZh, gAkaZh, gAkaEn, true)}</p>` : ''}
        </div>
        ${gIsAlumni ? `<p class="text-s flex-shrink-0">Alumni 系友</p>` : ''}
      </div>
      ${showGuestCountry ? `<div class="min-w-0">${countryCell('text-s', gCountry, g.country_zh)}</div>` : ''}
    </div>
    ${showGuestAffiliation ? gOrgs.map(o => (o.en || o.zh) ? `<div class="grid gap-md items-start guest-row-grid">
      <div class="text-xs min-w-0">${o.en}${o.zh ? `<div class="text-xs" data-zh style="margin-top: var(--space-en-zh-xs)">${o.zh}</div>` : ''}</div>
      ${showGuestCountry ? countryCell('text-xs', o.country) : ''}
    </div>` : '').join('') : ''}
  </div>`;
}

// Conference 每日場次（論壇）列表：each session = date + title + guests + 說明
// 結構對齊摘要列：[date col（同 dateColMinWidth）| 內容]；講者沿用 buildGuestHtml。
// 只在 item.sessions 有資料時渲染（目前僅 conferences 用）；其他 section 無此欄＝回傳空字串不影響。
// session date 用同 item.dates 的 group 結構（[{startYear,startMonth,startDay,...}]）→ 沿用 formatDatesFromGroups；
// 也容舊式 s.date 純字串 fallback。
// 說明文字（user 2026-06-05）：改成「每場次各自一段」`descriptionEn`/`descriptionZh`，渲染在該場次最下方；
// 沒 key（兩語皆空）就不渲染那段（取代原本 card 層級的單一說明，card 層級在 caller 處被 sessions 抑制）。
function buildSessionsHtml(item, dateColMinWidth, { showGuestCountry = true, showGuestAffiliation = true } = {}) {
  if (!Array.isArray(item.sessions) || item.sessions.length === 0) return '';
  const rows = item.sessions.map(s => {
    const sDate = Array.isArray(s.dates) && s.dates.length
      ? formatDatesFromGroups(s.dates)
      : { en: s.date || '', zh: '' };
    const sTitleEn = s.titleEn || s.title_en || s.title || '';
    const sTitleZh = s.titleZh || s.title_zh || '';
    // alumni icon 不在場次 title 旁，統一在卡 header（對齊 workshop，見 loadListInto 的 _hasAlumni）
    const sDescEn = s.descriptionEn || s.desEn || '';
    const sDescZh = s.descriptionZh || s.desZh || '';
    const guestsHtml = (Array.isArray(s.guests) ? s.guests : [])
      .map(g => buildGuestHtml(g, { showGuestCountry, showGuestAffiliation }))
      .join('');
    // 說明文字（user 2026-06-05 #3）：移出內容欄，放在 date|內容 grid 之下、整段「從日期左緣」全寬對齊。
    // date 欄（user #4）：包進 list-title-marquee，跨年過長時自動 marquee（同其他 date 欄）。
    return `<div class="flex flex-col gap-sm">
      <div class="grid items-start gap-x-xs" style="grid-template-columns: ${dateColMinWidth} 1fr;">
        <div class="min-w-0 list-summary-mq-col">
          ${sDate.en ? `<div class="list-title-marquee${sDate.zh ? ' mb-en-zh-s' : ''}"><p class="text-s font-bold">${sDate.en}</p></div>` : ''}
          ${sDate.zh ? `<div class="list-title-marquee"><p class="text-s font-bold">${sDate.zh}</p></div>` : ''}
        </div>
        <div class="flex flex-col gap-sm min-w-0">
          ${(sTitleEn || sTitleZh) ? `<div>
            ${sTitleEn ? `<p class="text-s font-bold mb-en-zh-s">${sTitleEn}</p>` : ''}
            ${sTitleZh ? `<p class="text-s font-bold" data-zh>${sTitleZh}</p>` : ''}
          </div>` : ''}
          ${guestsHtml ? `<div class="flex flex-col gap-sm">${guestsHtml}</div>` : ''}
        </div>
      </div>
      ${(sDescEn || sDescZh) ? `<div>
        ${sDescEn ? `<p class="text-s leading-base${sDescZh ? ' mb-en-zh-body' : ''}">${sDescEn}</p>` : ''}
        ${sDescZh ? `<p class="text-s leading-base" data-zh>${sDescZh}</p>` : ''}
      </div>` : ''}
    </div>`;
  }).join('');
  return `<div class="flex flex-col gap-md">${rows}</div>`;
}

// ── Shared Post-Render Bindings ───────────────────────────────────────────────

// Lightbox title 改成 list-item 名稱（user 指定：不是 section 分類名稱），accent 底色仍從 active section 取
// elem = 觸發 lightbox 的元素（album-thumb 或 [data-lightbox-open]），closest .list-item 即父層
function getLightboxMeta(elem) {
  const listItem = elem.closest('.list-item');
  // 底色（lightbox 左下 title／返回／分享 pill 同色）＝這列打開時的 accent（list-accordion 存 header dataset.accentHex；
  // user 2026-10-01「左下角 title box 顏色跟這個 list 打開的顏色一樣」）；不在 list 內／沒存色才退回 section 分頁鈕色。
  // mode3 由 activities-lightbox resolvePillColor 統一換白，這裡不分支
  const header = /** @type {HTMLElement | null | undefined} */ (listItem?.querySelector(':scope > .list-header'));
  const btn = document.querySelector('.activities-section-btn.active');
  const inner = /** @type {HTMLElement | null | undefined} */ (btn?.querySelector('.anchor-nav-inner'));
  const color = header?.dataset.accentHex || inner?.style.background || '';

  // marquee 溢出時會 append clone <p>，直接抓 :scope > .list-header 下「每個 marquee wrap 的第一個 p」才是真本文
  const marquees = listItem?.querySelectorAll(':scope > .list-header .list-title-marquee') || [];
  const title = {
    en: marquees[0]?.querySelector('p')?.textContent.trim() || '',
    zh: marquees[1]?.querySelector('p')?.textContent.trim() || ''
  };

  // Share URL：跟外層 list-item 的 [data-share-btn] 同一份（複製 share-modal.js computeShareUrl 的 section+item 規則）
  const itemId = listItem?.id?.replace(/^item-/, '');
  const section = elem.closest('[id^="panel-"]')?.id?.replace(/^panel-/, '');
  const shareUrl = (section && itemId) ? `${location.href.split('?')[0]}?section=${tabSlug(currentPage(), section)}&item=${itemId}` : '';   // 網址上的分頁寫 slug

  return { title, color, shareUrl };
}

// 縮圖 strip 進場（2026-09-10 重構）：原「gateStripRevealOnLoad 整條 strip 藏到全載完才 translateY 揭」已退役——
// 它依賴 bind 時機（deep-link 開啟早於 deferred bind＝完全沒 gate、縮圖逐張 pop，user 回報），且「全載完才揭」
// 與 user 要的「以 thumbnail 為主進場」相反。改為：每張縮圖各自載完各自揭（現行＝ref 色佔位塊滑出，
// 見佔位註解），寬度由 imageDims aspect-ratio 預留＝載入不推擠鄰居（原 08-28
// 「往右移」的根治）。舊快取無 imageDims 的圖仍會撐寬，靠 bindChevronRecheckOnLoad 補查 chevron。
// 圖載完 → chevron 補查：track 是 flex-1 固定寬、inner scrollWidth 變化不觸發 track RO → 沒這個就會
// 「開啟時圖未載完量到 noScroll → chevron 永久漏顯」。queuedChevrons 走合批佇列＋chevArmed gate（呼叫端提供）。
function bindChevronRecheckOnLoad(inner, queuedChevrons) {
  inner.querySelectorAll('img').forEach(im => {
    if ((im.getAttribute('src') || im.hasAttribute('data-src')) && !(im.complete && im.naturalWidth)) {   // data-src＝展開才載，load 晚到照樣補查
      im.addEventListener('load', queuedChevrons, { once: true });
    }
  });
}

// Gallery 滑動、Lightbox、hover、海報比例偵測；回傳 GSAP 動畫啟動函數
export function bindInteractions(container, { autoReveal = true, incremental = false, deferBinds = false } = {}) {
  // Albums lightbox：click 單張 thumb 開 lightbox 對應 index
  // data-album-media + data-album-title 在父 .album-thumb-item，data-album-index 在 .album-thumb-btn
  // 整個 row 不再 click open（user 反映：要看 thumbnail 不是 row click → 視覺有 thumb 後點 thumb 才直觀）
  // title override = 該 album 的 date+location；不用父 list-item title（user 指定）
  // ── 展開內容(album/gallery/lightbox/hover)的綁定：只在 accordion 展開時才看得到，非首屏所需。
  //    大清單(>24 items，如 exhibitions 93 item/526 row)首次載入同步綁這堆＝實測 ~236ms 卡死主執行緒
  //    （setupClipReveal 只 75ms、建 HTML 228ms，binds 才是大頭）。改成逐 .list-item 分幀綁：清單先出現(build+
  //    reveal 仍同步)，這些綁定在背景每 8ms/幀補上、container 斷開(離頁)自停（user 2026-08-31）。
  //    小清單/alumni/admission(<24 item) 維持同步、byte-identical。⚠️各 pass 掃描 scope 從 container→逐 item，
  //    每 item 只掃一次＝無雙綁；bindMediaHover/hydrateHlsThumbs 本就自帶 dataset 守衛、逐 item 呼叫安全。
  // incremental（lazy 捲入補綁）：只處理尚未綁過的 item（data-bound 守衛），避免重綁第一批；小批次一律同步綁
  const _allItems = [...container.querySelectorAll(incremental ? '.list-item:not([data-bound])' : '.list-item')];
  // deferBinds：lazy 首批強制分幀綁（切換時逐 item bindMediaHover 同步跑會卡退場動畫；binds 是展開內容用、非首屏所需）
  // 2026-09-10：incremental＋deferBinds 也放行 defer——deep-link「建到目標」每批同步綁 ~150-250ms＝hero 期間
  // 連續長幀、捲動起跑被推遲 3s+（phase-trace 實測）。binds 非首屏所需、defer 交給 1.6s timer＋settle gate。
  const _deferItemBinds = deferBinds || (!incremental && _allItems.length > 24);
  // 逐 .list-item 綁「展開內容」互動（scope 到單一 item，每 item 只掃一次＝無雙綁）。
  const _bindOneItem = (scope) => {
  if (scope.dataset.bound) return;   // 已綁過（lazy 重跑）→ 跳過
  scope.dataset.bound = '1';
  scope.querySelectorAll('.album-thumb-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();  // 避免父 list-header 收合
      const albumEl = /** @type {HTMLElement | null} */ (btn.closest('.album-thumb-item'));
      if (!albumEl) return;
      const media = JSON.parse((albumEl.dataset.albumMedia || '').replace(/&quot;/g, '"'));
      const index = parseInt(/** @type {HTMLElement} */ (btn).dataset.albumIndex || '0', 10) || 0;
      if (!media.length) return;
      const meta = getLightboxMeta(btn);
      if (albumEl.dataset.albumTitle) {
        try {
          meta.title = JSON.parse(albumEl.dataset.albumTitle.replace(/&quot;/g, '"'));
        } catch (_) { /* fallback 用 parent title */ }
      }
      openLightbox(media, index, meta);
    });
  });

  // Album thumbnails 橫向 track：chevron 切換（跟 .gallery-section 同 pattern，只是 selector 不同）
  // chevron absolute 蓋在 track 左右邊：thumbs 永遠對齊 location 左緣不被 chevron 推開
  scope.querySelectorAll('.album-gallery').forEach(gallery => {
    const inner = /** @type {HTMLElement | null} */ (gallery.querySelector('.album-track-inner'));
    const track = /** @type {HTMLElement | null} */ (gallery.querySelector('.album-track'));
    const prevBtn = /** @type {HTMLElement | null} */ (gallery.querySelector('.album-prev'));
    const nextBtn = /** @type {HTMLElement | null} */ (gallery.querySelector('.album-next'));
    if (!inner || !track) return;
    let offset = 0;
    const getMaxOffset = () => Math.max(0, inner.scrollWidth - track.clientWidth);
    // max==0 整顆隱藏（沒東西可滑）；否則依 offset 端點 50% 透明暗示「到底了」
    // 藏起(0 寬)不跑＋三態沒變不寫：per-gallery RO 跟 marquee 的 RO 在 panel display 切換同批 delivery，
    // 回呼裡「讀 layout+寫 DOM」跟鄰居交錯＝每個 item 邊界一次全頁 recalc（reference_activities_switch_ro_recalc_storm）。
    // 狀態存 JS property 不存 dataset（attribute 寫入本身會 dirty style）。
    const updateChevrons = () => {
      if (track.clientWidth === 0) return;
      const max = getMaxOffset();
      const noScroll = max === 0;
      // 到端點＝視覺暗示「到底了」：opacity 0.5 + not-allowed 游標。這些 chevron 不是原生 disabled（只改 opacity），
      // inline style.cursor（spec=1000）直接生效；不設的話會吃到 cursor.css `button:not(:disabled)` 的 pointer。
      const atStart = !noScroll && offset <= 0;
      const atEnd   = !noScroll && offset >= max;
      const state = `${noScroll}|${atStart}|${atEnd}`;
      if (gallery._chevState === state) return;
      gallery._chevState = state;
      prevBtn?.classList.toggle('invisible', noScroll);
      nextBtn?.classList.toggle('invisible', noScroll);
      if (prevBtn) { prevBtn.style.opacity = atStart ? '0.5' : ''; prevBtn.style.cursor = atStart ? 'var(--cursor-not-allowed)' : ''; }
      if (nextBtn) { nextBtn.style.opacity = atEnd ? '0.5' : ''; nextBtn.style.cursor = atEnd ? 'var(--cursor-not-allowed)' : ''; }
    };
    // list-item 展開後 dispatch 'gallery:check'，這時 inner.scrollWidth 才是真實值
    // 反應式重算走合批佇列（同 marquee，見檔頭）：開/關動畫中 RO 直發讀寫交錯砸動畫幀
    // deep-link 卡頓修（2026-09-09）：chevron 藏在收合的 list-content 裡、開啟前不可見，但 RO 初 fire／
    // 圖載完會對「全部 item」量＝逐 gallery 讀寫交錯 reflow storm（收合時 track 寬非 0、0 寬 bail 擋不住）。
    // 首次 gallery:check（accordion 開啟）才解鎖量測；開啟前 RO/圖載 fire 一律 no-op。
    // ⚠️ deferred bind 可能晚於開啟（deep-link settle gate）＝gallery:check 已錯過 → bind 當下已開就直接 armed
    //   （classList 純讀零 layout），讓 RO 初 fire 補量。
    const ownerItem = gallery.closest('.list-item');
    let chevArmed = !!ownerItem?.querySelector('.list-header.active');
    const queuedChevrons = () => { if (chevArmed) queueMarqueeCheck(track, updateChevrons); };
    ownerItem?.addEventListener('gallery:check', () => { chevArmed = true; queuedChevrons(); });
    ownerItem?.addEventListener('gallery:open', () => { chevArmed = true; updateChevrons(); });   // 展開前同步量（list-accordion doExpand）
    // 額外 ResizeObserver：track width 變化（grid layout reflow / window resize）時重算 chevron 顯隱
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(queuedChevrons).observe(track);
    }
    // 圖載完補查 chevron（進場動畫已改逐張 birth-clip，見 bindChevronRecheckOnLoad 註解）
    bindChevronRecheckOnLoad(inner, queuedChevrons);
    const STEP = () => track.clientWidth * 0.6;
    prevBtn?.addEventListener('click', e => {
      e.stopPropagation();
      offset = Math.max(0, offset - STEP());
      inner.style.transform = `translateX(-${offset}px)`;
      updateChevrons();
    });
    nextBtn?.addEventListener('click', e => {
      e.stopPropagation();
      offset = Math.min(getMaxOffset(), offset + STEP());
      inner.style.transform = `translateX(-${offset}px)`;
      updateChevrons();
    });
  });

  // Gallery 左右滑動
  scope.querySelectorAll('.gallery-section').forEach(gallery => {
    const inner = gallery.querySelector('.gallery-inner');
    const track = gallery.querySelector('.gallery-track');
    const prevBtn = gallery.querySelector('.gallery-prev');
    const nextBtn = gallery.querySelector('.gallery-next');
    if (!inner || !track) return;
    let offset = 0;
    const getMaxOffset = () => Math.max(0, inner.scrollWidth - track.clientWidth);
    // 藏起不跑＋三態沒變不寫（同 album-gallery updateChevrons，見該處註解）
    const updateChevrons = () => {
      if (track.clientWidth === 0) return;
      const max = getMaxOffset();
      const noScroll = max === 0;
      const atStart = !noScroll && offset <= 0;
      const atEnd   = !noScroll && offset >= max;
      const state = `${noScroll}|${atStart}|${atEnd}`;
      if (gallery._chevState === state) return;
      gallery._chevState = state;
      // 不需捲動時 chevron 收掉寬度（display:none 非 invisible）→ 圖左緣直接對齊 padding/文字，不留 32px 空位
      if (prevBtn) prevBtn.style.display = noScroll ? 'none' : 'flex';
      if (nextBtn) nextBtn.style.display = noScroll ? 'none' : 'flex';
      // 到端點 opacity 0.5 + not-allowed 游標（同 album-gallery，非原生 disabled inline cursor 直接生效）
      if (prevBtn) { prevBtn.style.opacity = atStart ? '0.5' : ''; prevBtn.style.cursor = atStart ? 'var(--cursor-not-allowed)' : ''; }
      if (nextBtn) { nextBtn.style.opacity = atEnd ? '0.5' : ''; nextBtn.style.cursor = atEnd ? 'var(--cursor-not-allowed)' : ''; }
    };
    // 反應式重算走合批佇列（同 marquee，見檔頭）：開/關動畫中 RO 直發讀寫交錯砸動畫幀
    // 開啟前不可見不量（chevArmed gate，同 album-gallery，見該處註解；bind 晚於開啟時以 active 現況補 armed）
    const ownerItem = gallery.closest('.list-item');
    let chevArmed = !!ownerItem?.querySelector('.list-header.active');
    const queuedChevrons = () => { if (chevArmed) queueMarqueeCheck(track, updateChevrons); };
    ownerItem?.addEventListener('gallery:check', () => { chevArmed = true; queuedChevrons(); });
    ownerItem?.addEventListener('gallery:open', () => { chevArmed = true; updateChevrons(); });   // 展開前同步量（list-accordion doExpand）
    // ResizeObserver：list-item 展開時 list-content height:0 → auto 過程中 track 寬度從 0 變實際值，
    // 單純 gallery:check (展開瞬間 dispatch) 算到的 track.clientWidth 還是 0 → chevron 永遠 invisible
    // 對齊 album-gallery 同 pattern (line 467-469)，跟著 track resize 重算
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(queuedChevrons).observe(track);
    }
    // 圖載完補查 chevron（進場動畫已改逐張 birth-clip，見 bindChevronRecheckOnLoad 註解；無 src 的 HLS 佔位 img 已排除）
    bindChevronRecheckOnLoad(inner, queuedChevrons);
    const STEP = () => track.clientWidth * 0.6;
    prevBtn?.addEventListener('click', () => {
      offset = Math.max(0, offset - STEP());
      inner.style.transform = `translateX(-${offset}px)`;
      updateChevrons();
    });
    nextBtn?.addEventListener('click', () => {
      offset = Math.min(getMaxOffset(), offset + STEP());
      inner.style.transform = `translateX(-${offset}px)`;
      updateChevrons();
    });
  });

  // Lightbox 綁定（scope 已是單一 .list-item）
  [scope].forEach(workshopItem => {
    const media = JSON.parse(workshopItem.dataset.media || '[]');
    if (media.length === 0) return;
    workshopItem.querySelectorAll('[data-lightbox-open]').forEach(el => {
      el.addEventListener('click', e => {
        e.stopPropagation();
        const index = parseInt(el.dataset.lightboxIndex, 10) || 0;
        openLightbox(media, index, getLightboxMeta(el));
      });
      // 無障礙：gallery/poster 是 <div>，補可 Tab + Enter 開 lightbox（圖 alt 當名稱、無則 fallback）
      makeActivatable(el, el.querySelector('img')?.getAttribute('alt') || '開啟媒體 Open media');
    });
  });

  // 海報 & gallery hover 效果（bindMediaHover 認得單一 item scope）
  bindMediaHover(scope);

  // 自架影片（m3u8）gallery tile 補截幀縮圖（cached，同 URL 只截一次）。可收合的列延到點開才截（截幀＝抓影片片段），
  // 由 list-accordion loadDeferredMedia 接手（同 data-src 縮圖）
  if (scope.hasAttribute('data-no-accordion')) hydrateHlsThumbs(scope);
  };
  // 小清單(<24 item)：同步逐 item 綁，順序與行為跟改前一致。
  // 大清單：延到 first-paint 後「每 8ms/幀」逐 item 綁——實測 exhibitions 93 item 的這堆綁定同步跑要 ~1.2s
  //   （1127 張 hover 圖），一次跑完＝把凍結搬到 paint 後(反而更糟)；分幀讓每幀 ≤8ms、其餘留給捲動 paint，
  //   清單第一屏立刻可見可捲，展開內容的互動在背景漸次補上。container 斷開(離頁)自停（同 initMarquees）。
  if (!_deferItemBinds) {
    _allItems.forEach(_bindOneItem);
  } else {
    let _i = 0;
    const _step = () => {
      if (!container.isConnected || _i >= _allItems.length) return;
      const _budget = performance.now() + 8;
      do { _bindOneItem(_allItems[_i++]); } while (_i < _allItems.length && performance.now() < _budget);
      if (_i < _allItems.length) requestAnimationFrame(_step);
    };
    // 延 1.6s（≈ exit 0.5~0.9s + reveal 主要窗口）才起跑：8ms/幀預算迴圈跟切換動畫同幀＝每幀 8ms 預算
    // + GSAP tick + paint 必 >16.7ms 掉幀（實測每次切換 5~13 個 >33ms 幀）。binds 是展開內容用、
    // rows 在 reveal 完成前本就被 data-pre-reveal 鎖 pointer → 延後起跑對互動零影響。
    const _bindTimer = setTimeout(() => afterListWorkGate(() => requestAnimationFrame(_step)), 1600);
    registerPageCleanup(() => { clearTimeout(_bindTimer); _i = _allItems.length; });
  }

  // 標題跑馬燈：偵測是否溢出，是則加 is-overflow + 設定捲動距離
  // list-content 內的 location marquee 渲染當下 clientWidth=0（h-0 overflow-hidden），會錯判 overflow；
  // 對 list-content 內的 wrap 額外綁 'gallery:check' event，accordion 展開時 list-accordion.js
  // 在 onComplete dispatch 該 event → 此時量 clientWidth 才是真值
  //
  // 配對同步（2026-08-04，user 要求）：EN/ZH 長度常不同，各自獨立 CSS seamless-loop 跑久了會脫拍
  // （短的先繞回去、跟長的不同步）。同一個標題單位的 EN/ZH 兩條 .list-title-marquee 改用 GSAP 共用 timeline
  // （buildSyncedMarqueeTimeline，見 marquee-overflow.js）：兩條共用「最長那條的自然速度」當 duration，
  // 短的移動比較慢但跟長的同時抵達終點；一輪跑完停 0.6s（repeatDelay）才一起歸零重播。
  //
  // ⚠️2026-08-04 修正：一開始誤以為「同一父層下的 .list-title-marquee 一定剛好兩條」，但 subtitle/ref 這類
  // 可能有多個段落各自一組 EN+ZH（renderSubListInner 對每個 guest/ref map+join 攤平成同一個父層下一串
  // en,zh,en,zh...），父層底下會有 4、6 條而不是 2 條——舊版「!==2 就整組退回原本邏輯」導致這些多段落的
  // marquee 完全沒配對、退化成各自獨立 CSS 迴圈（就是 user 回報「中文比較快進下一輪」的成因）。
  // 改法＝依 DOM 順序兩兩配對（每個 wrap 用自己在同層 .list-title-marquee 清單中的 index 找 partner：
  // 偶數 index 配下一個、奇數 index 配上一個），落單尾巴（該段只有 en 沒有 zh）維持原本單條 CSS 邏輯。

  // 無縫 dual-copy（user 2026-09-07「hover 一直捲到底、放開平滑回彈」）：對齊 checkOverflow 的 clone 手法——
  // append aria-hidden 第二份 <p> + 3rem gap，copyWidth = 首份 offsetWidth（含 gap）；GSAP 捲 -copyWidth 時
  // 第二份補到首份原位＝無縫接回（單 <p> 捲到底只會露白＝硬跳，故必須 dual-copy）。dataset.marqueeInit 與
  // checkOverflow 共用：paired 走這裡設好，checkOverflow 對 paired 早退（reconcilePair 攔截）不會重 clone。
  function ensureListDualCopy(wrap) {
    const p = /** @type {HTMLElement|null} */ (wrap.querySelector('p'));
    if (!p) return null;
    if (!wrap.dataset.marqueeInit) {
      wrap.dataset.marqueeInit = '1';
      const clone = /** @type {HTMLElement} */ (p.cloneNode(true));
      clone.setAttribute('aria-hidden', 'true');
      p.style.paddingRight = '3rem';
      clone.style.paddingRight = '3rem';
      wrap.appendChild(clone);
    }
    return { ps: /** @type {HTMLElement[]} */ ([...wrap.querySelectorAll('p')]), copyWidth: p.offsetWidth };
  }

  function reconcilePair(wrap) {
    // 手機排版不走 GSAP：常駐循環交給 CSS keyframe（合成器跑，主線程忙著續建清單也不頓；user 2026-10-29「手機開 list
    //   title marquee 特別卡」，4x 降速實測 GSAP 每幀搶主線程、續建長任務 650ms 一來標題就停格）。回 false＝checkOverflow
    //   走 CSS（lists.css：header .active 才捲、content 自動捲、收合 [inert] 暫停）。EN/ZH 同速各自無縫循環＝同 GSAP seamless；
    //   差別只有收合時標題直接歸位（無回彈），同 CLAUDE.md「手機一律不回彈」
    if (SCCDHelpers.isMobileLayout()) return false;
    const parent = wrap.parentElement;
    if (!parent) return false; // detached（re-render 後仍排隊的 ResizeObserver callback）→ no-op 不炸
    const siblings = [...parent.querySelectorAll(':scope > .list-title-marquee')];
    const idx = siblings.indexOf(wrap);
    if (idx === -1) return false;
    const isEven = idx % 2 === 0;
    const partnerIdx = isEven ? idx + 1 : idx - 1;
    const partner = (partnerIdx >= 0 && partnerIdx < siblings.length) ? siblings[partnerIdx] : null;
    if (partner) return reconcileChunk(isEven ? [wrap, partner] : [partner, wrap]);
    // 落單（單語言，實務上＝有英沒中；有中沒英會補英故仍雙語，user 2026-08-25）：只有 hover-gated 情境
    // （list-header 主/副標、摘要欄）才單條走 GSAP＝一樣要 hover 放開回彈；其他 list-content 自動跑的 lone
    // marquee 維持 CSS seamless（本來就無 hover snap 問題，別改它的 loop 風格）→ return false 交回 CSS。
    if (wrap.closest('.list-header') || wrap.closest('.list-summary-mq-col')) return reconcileChunk([wrap]);
    return false;
  }

  // 播放 gate（規則見 reconcileChunk 下半；只桌面會到這，手機 reconcilePair 已交回 CSS）；連結列（linkRow，畢業展）：
  // 整列連結蓋住標題列、也沒有展開態 → hover 整列才播。header 回 null＝不吃 active 條件
  function marqueeGate(wrap) {
    const header = wrap.closest('.list-header');
    const linkItem = header && header.closest('[data-link-row]');
    if (linkItem) return { header: null, gate: linkItem };
    return { header, gate: header || wrap.closest('.list-summary-mq-col') };
  }

  // wraps＝配對 [en, zh] 或落單 [wrap]（單語言）；兩者都走同一條 GSAP 路徑（buildSyncedMarqueeTimeline 吃 1~N 條）。
  function reconcileChunk(wraps) {
    const first = wraps[0];
    // Panel display 切換時「該 panel 每個 wrap 的 per-wrap ResizeObserver」同批 fire（藏起量到 0 寬、切回量回原寬）。
    // 舊版無條件 kill＋重量＋重建＝每個回呼讀 layout 又寫 DOM，批次內讀寫交錯 → 每個 wrap 強制一次全頁 style
    // recalc，實測已載入分頁互切凍結 1.3~7.6s（見 memory reference_activities_switch_ro_recalc_storm）。兩道 bail：
    //   ① 藏起（0 寬）→ 只暫停 tl（隱藏中還逐幀寫 transform 白燒 CPU），其餘不讀不寫；重新可見 RO 會再 fire。
    //   ② 尺寸簽名沒變（切回來、寬度同藏前）→ 免重建，只把 ① 暫停的 tl 依 gate 規則恢復。
    // 簽名變了（首次量測 / resize / fonts.ready 後實寬變）才走下面完整重建。
    if (first.clientWidth === 0) {
      if (first._pairGroup) { first._pairGroup.tl.pause(); first._pairGroup._hiddenPaused = true; }
      return true;
    }
    const sig = wraps.map(w => { const p = w.querySelector('p'); return w.clientWidth + ',' + (p ? p.scrollWidth : 0); }).join(';');
    if (sig === first._mqSig) {
      const g = first._pairGroup;
      if (g && g._hiddenPaused) {
        g._hiddenPaused = false;
        const { header, gate } = marqueeGate(first);
        // 無 gate（list-content 自動捲）→ 續播；有 gate → 只在當下 hover/active 才播（同下方初建規則）
        if (!gate || gate.matches(':hover') || (header && header.classList.contains('active'))) g.tl.play();
      }
      return true;
    }
    first._mqSig = sig;
    if (first._pairGroup) { first._pairGroup.tl.kill(); if (first._pairGroup._ret) first._pairGroup._ret.kill(); }

    const measured = wraps.map(wrap => {
      const p = wrap.querySelector('p');
      wrap.dataset.marqueePaired = '1'; // lists.css 用這個 class 蓋掉 CSS animation，避免跟 GSAP 打架（落單也套＝關 CSS keyframe）
      return { wrap, p, distance: p ? p.scrollWidth - wrap.clientWidth : 0 };
    });
    const overflowing = measured.filter(m => m.p && m.distance > 1);
    measured.forEach(({ wrap, p }) => { wrap.classList.toggle('is-overflow', overflowing.some(o => o.wrap === wrap)); if (p) gsap.set(p, { x: 0 }); });

    if (!overflowing.length) { wraps.forEach(w => w._pairGroup = null); return true; }

    // 無縫連續（user 2026-09-07）：每條建 dual-copy、捲 -copyWidth 無縫接回，取代舊「捲溢出量→停 0.6s→跳回」；
    // 各行獨立 seamless loop，放開由下方 easeAll 從當下平滑回原點。els 含兩份 copy（回彈要一起倒帶）。
    const items = [], els = [];
    overflowing.forEach(({ wrap }) => {
      const dc = ensureListDualCopy(wrap);
      if (!dc || !dc.copyWidth) return;
      dc.ps.forEach(pp => gsap.set(pp, { x: 0 }));
      items.push({ el: dc.ps, distance: dc.copyWidth });
      els.push(...dc.ps);
    });
    if (!items.length) { wraps.forEach(w => w._pairGroup = null); return true; }
    const tl = buildSyncedMarqueeTimeline(items, { seamless: true });
    const group = { tl, els };
    wraps.forEach(w => w._pairGroup = group);

    // 播放 gate（對齊 lists.css / dsd 慣例）：
    //   - list-header 內：hover（桌面）/ active（手機 accordion，MutationObserver 追 class）才播。
    //   - list-content 摘要欄（.list-summary-mq-col＝地點/城市）：桌面 hover 該欄才播、手機無 hover 自動捲
    //     （user 2026-08-19；先前一律「量到即播」＝自動捲，改對齊 dsd 的 col hover-gated）。
    //   - 其他 list-content marquee（副標/講者/refs/date 等）：維持量到即播。
    const { header, gate } = marqueeGate(first);
    if (!gate) { tl.play(); return true; }
    // playAll/pauseAll 即時掃 DOM 讀 wrap._pairGroup（不維護額外陣列），reconcileChunk 可能因 resize/
    // gallery:check/fonts.ready 重跑多次——若改存陣列每次 push 會累積失效的舊 timeline 參考（真的踩過這個 bug）。
    if (!gate._pairMarqueeBound) {
      gate._pairMarqueeBound = true;
      const eachGroup = (fn) => {
        const seen = new Set();
        gate.querySelectorAll('[data-marquee-paired="1"]').forEach(w => {
          if (!w._pairGroup || seen.has(w._pairGroup)) return;
          seen.add(w._pairGroup);
          fn(w._pairGroup);
        });
      };
      // 放開平滑回彈（user 2026-08-19 B）：leave → easeAll（pause 凍在當下、補間回 0，同 faculty slide-in）。
      // re-enter 先 kill 未完成回彈 tween 再 play。returnTween 存 group 上（_ret）。⚠️不用 overwrite（會殺 tl 自己的 child tween）。
      const playAll  = () => eachGroup(g => { if (g._ret) { g._ret.kill(); g._ret = null; } g.tl.play(); });
      const easeAll  = () => eachGroup(g => {
        g.tl.pause();
        g._ret = gsap.to(g.els, { x: 0, duration: 0.45, ease: EASE.wipe, onComplete: () => { g.tl.progress(0); g._ret = null; } });
      });
      // 桌面純 hover 驅動（mouseenter→playAll／mouseleave→easeAll，header 與摘要欄同）。⚠️別讓 active-toggle 介入：
      //   收合時滑鼠仍在 header 會被迫回彈到 0（該續捲）。手機 10-29 起走 CSS（見 reconcilePair），不會到這
      gate.addEventListener('mouseenter', playAll);
      gate.addEventListener('mouseleave', easeAll);
      registerPageCleanup(() => { gate.removeEventListener('mouseenter', playAll); gate.removeEventListener('mouseleave', easeAll); });
    }
    if (gate.matches(':hover') || (header && header.classList.contains('active'))) tl.play();
    return true;
  }

  // processWrap 提到 initMarquees 外（2026-09-10）：除分幀 pump 外，deep-link 豁免（_mqPrime，見下）也要直接呼叫
    const processWrap = (wrap) => {
      if (wrap.dataset.mqBound) return;   // 已量過（lazy 重跑）→ 跳過，避免重複 ResizeObserver 累積
      // 看不到／不會捲就先不量（user 2026-10-29 手機捲動、點開都卡）：每條量測＝讀寫交錯一次整頁強制重排，捲動時逐列量
      //   收合列＝捲動卡頓大頭（4x 降速 4 秒捲動吃 5.3s）。收合列的內容（[inert]）、手機排版收合列的標題（手機標題只在
      //   .active 才捲）→ 不量也不掛 RO（observe 首次回呼也會量），等該列展開後的 gallery:check 再走完整流程；
      //   收合時若又被叫到（gallery:check 開合都派）就再掛回去。沒有展開態的列（data-no-accordion：連結列／常開）照常量
      const item = /** @type {HTMLElement | null} */ (wrap.closest('.list-item'));
      const header = wrap.closest('.list-header');
      if (item && !item.hasAttribute('data-no-accordion') && (wrap.closest('.list-content[inert]')
          || (header && !header.classList.contains('active') && SCCDHelpers.isMobileLayout()))) {
        if (!wrap.dataset.mqDeferred) {
          wrap.dataset.mqDeferred = '1';
          item.addEventListener('gallery:check', () => { delete wrap.dataset.mqDeferred; processWrap(wrap); }, { once: true });
        }
        return;
      }
      wrap.dataset.mqBound = '1';
      const p = wrap.querySelector('p');
      if (!p) return;
      const checkOverflow = () => {
        if (typeof gsap !== 'undefined' && reconcilePair(wrap)) return; // 配對交給上面處理
        if (wrap.clientWidth === 0) return; // 藏起（display:none）：狀態保持不寫，重新可見 RO 再 fire 才重量
        if (p.scrollWidth > wrap.clientWidth + 1) {
          wrap.classList.add('is-overflow');
          if (!wrap.dataset.marqueeInit) {
            wrap.dataset.marqueeInit = '1';
            const clone = p.cloneNode(true);
            clone.setAttribute('aria-hidden', 'true');
            p.style.paddingRight = '3rem';
            clone.style.paddingRight = '3rem';
            wrap.appendChild(clone);
          }
          const offset = p.offsetWidth;
          wrap.style.setProperty('--marquee-offset', `-${offset}px`);
          const speed = Math.max(3, offset / marqueeSpeed());
          wrap.style.setProperty('--marquee-duration', `${speed}s`);
        } else {
          wrap.classList.remove('is-overflow');
        }
      };
      checkOverflow();
      // 反應式重量（RO / fonts / gallery:check / resize）一律走合批佇列（見檔頭 queueMarqueeCheck）：
      // 開/關動畫中同批直發＝逐對 forced reflow 砸動畫幀（09-05 lectures 卡頓根因），佇列延到動畫後分幀跑。
      const queuedCheck = () => queueMarqueeCheck(wrap, checkOverflow);
      // 字體 async 載入後文字實寬會變 → 再量一次，確保「一進來就 marquee」不用等 hover / 展開才 re-check。
      // （rAF 首量時 web font(Inter/Noto)常還沒載完、用 fallback 字寬偏窄會誤判「沒 overflow」→ 漏設 is-overflow）
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(queuedCheck);
      // 在 list-content 內的（location marquee）等 accordion 展開後再量
      if (wrap.closest('.list-content')) {
        wrap.closest('.list-item')?.addEventListener('gallery:check', queuedCheck);
      }
      // 在 list-header 內的（title marquee）accordion 展開時 title 向右 translateX 縮小可用寬度，
      // 需要 re-check 以重設 marquee offset；展開動畫 0.5s 結束後 dispatch gallery:check 重量
      if (wrap.closest('.list-header')) {
        wrap.closest('.list-item')?.addEventListener('gallery:check', queuedCheck);
      }
      // ResizeObserver 取代 window resize：除了視窗縮放，更重要是涵蓋「section 切換時 panel 由 display:none→顯示」。
      // 非當前 section 的 panel 是 .hidden(display:none)，render 當下 title wrap clientWidth=0 量不到 overflow；
      // 切到該 section 時 wrap 0→實寬，ResizeObserver 自動 fire → re-check → 載入即 marquee（不用展開 accordion）。
      // 也順帶涵蓋展開時 active margin-right 讓 wrap 變窄的 re-check。
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(queuedCheck);
        ro.observe(wrap);
        registerPageCleanup(() => ro.disconnect());
      } else {
        window.addEventListener('resize', queuedCheck);
        registerPageCleanup(() => window.removeEventListener('resize', queuedCheck));
      }
    };
  // deep-link 目標 item 豁免（八輪通則「目標 item 必豁免」）：開啟當下同步量該 item 的 marquee——
  // 一般路徑要等 1.6s timer＋settle gate＋安靜窗才量，deep-link 開的卡片 title 好幾秒不 marquee
  // （user 2026-09-10）。mqSeen/mqBound 守衛讓之後 initMarquees 的 per-item IO 與 pump 自然跳過、
  // 不重複綁；量測只碰單一 item＝一次 reflow，豁免成本可接受。
  /** @type {any} */ (container)._mqPrime = (item) => {
    if (typeof gsap === 'undefined' || !item) return;
    [...item.querySelectorAll('.list-title-marquee')].forEach(w => { w.dataset.mqSeen = '1'; processWrap(w); });
  };

  const initMarquees = () => {
    // 桌面手機都跑 — 手機 title 區窄更容易 overflow，user 要求收起時就要 marquee
    const wraps = [...container.querySelectorAll('.list-title-marquee')];
    // 分幀處理：逐 wrap 讀 scrollWidth＝forced reflow，每幀 ~8ms 預算、其餘留給捲動 paint。
    // reconcilePair 靠 DOM 兄弟找 partner（非處理順序）→ 分幀不影響 EN/ZH 配對。離頁 container 斷開即自停。
    const pending = [];
    let pumpArmed = false;
    ensureScrollTsHook();
    const pump = () => {
      if (!container.isConnected) return;
      // 安靜窗 gate（見 measureQuiet 註解）：動畫/捲動中不量，靜止才 drain——首次量測的 reflow 不疊動畫幀
      if (!measureQuiet()) { requestAnimationFrame(pump); return; }
      const budget = performance.now() + 8;
      while (pending.length && performance.now() < budget) processWrap(pending.shift());
      if (pending.length) requestAnimationFrame(pump);
      else pumpArmed = false;
    };
    const enqueue = (ws) => {
      if (!ws.length) return;
      pending.push(...ws);
      if (!pumpArmed) { pumpArmed = true; requestAnimationFrame(pump); }
    };
    // deep-link 卡頓修（2026-09-09；診斷文件已刪，見 git 歷史 docs/activities-deeplink-卡頓診斷與修法.md）：舊版一次派發整個
    // container 的 wraps——deep-link `_lazyRenderAll` 建滿全清單時＝百項級量測，每 chunk 對全量 DOM forced
    // reflow 30~150ms、8ms 預算「跑完才檢查」擋不住，且讀畫面外 item 幾何值破功 content-visibility。
    // 改 per-item IO：wrap 依所屬 .list-item 分組，item 捲近（200px margin）才量該組——量測量體從全清單
    // 掉回視口級。processWrap 的 mqBound 守衛不變；list-item 外的 loose wraps 直接量（數量極少）。
    const byItem = new Map();
    const loose = [];
    for (const w of wraps) {
      if (w.dataset.mqSeen) continue;  // incremental 重跑：已分組/已量的不重複 observe
      w.dataset.mqSeen = '1';
      const item = w.closest('.list-item');
      if (!item) { loose.push(w); continue; }
      if (!byItem.has(item)) byItem.set(item, []);
      byItem.get(item).push(w);
    }
    enqueue(loose);
    if (typeof IntersectionObserver !== 'undefined') {
      const itemIo = new IntersectionObserver((entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          itemIo.unobserve(e.target);
          enqueue(byItem.get(e.target) || []);
          byItem.delete(e.target);
        }
      }, { rootMargin: '200px' });
      byItem.forEach((_, item) => itemIo.observe(item));
      registerPageCleanup(() => itemIo.disconnect());
    } else {
      byItem.forEach(ws => enqueue(ws));
    }
  };
  // initMarquees 逐列讀 scrollWidth/clientWidth（forced reflow）＝ ~250ms thrash（profiler 實測 activities-data-loader.js:774）。
  // 初載時 list 在 hero 下方 fold 外、量測又跟 hero 進場搶主執行緒 → hero 卡頓。改用 IntersectionObserver 只在
  // container 捲近 viewport 才量：初載 fold 外時完全不在 hero 期間跑（rIC 會在幀間空檔誤觸 hero、IO 不會）；
  // 已可見的 panel（section 切換後 user 早在內容區）IO 立即 fire、marquee 無延遲。marquee 是裝飾性 overflow 捲動，
  // 「看得到才量」語意也對。fonts.ready / 逐 wrap ResizeObserver re-check 仍照舊補量。離頁由 registerPageCleanup 收。
  const runMarquees = () => { if (container.isConnected) initMarquees(); };
  if (incremental) {
    // lazy 捲入補綁：container 早已在視窗內，直接量新 wrap（processWrap 的 mqBound 守衛跳過舊的）
    runMarquees();
  } else if (typeof IntersectionObserver !== 'undefined') {
    const mqIo = new IntersectionObserver((entries, obs) => {
      if (!entries.some(e => e.isIntersecting)) return;
      obs.disconnect();
      // 延 1.6s：IO fire 的時點＝panel 剛顯示（切換）或捲近（初載），正是 exit+reveal 動畫窗口；
      // 量測迴圈每幀 8ms 預算跟動畫搶幀（同上 _bindTimer 註解）。marquee 是裝飾性 overflow，晚 1.6s 無感。
      const t = setTimeout(() => afterListWorkGate(runMarquees), 1600);
      registerPageCleanup(() => clearTimeout(t));
    }, { rootMargin: '200px' });  // 提前 200px 量好，捲到時 marquee 已就緒
    mqIo.observe(container);
    registerPageCleanup(() => mqIo.disconnect());
  } else {
    requestAnimationFrame(runMarquees);
  }

  // 海報比例偵測（:not([data-pbound]) → lazy 重跑只綁新海報）。有 posterW/H 時橫式欄寬已出生烙在 HTML（buildItemHtml）
  // ——載完才改欄寬＝展開後內容整塊變高、下方 gallery／清單在捲動中被推一下（user 2026-10-04）；這裡只剩無尺寸的兜底。
  container.querySelectorAll('.poster-img:not([data-pbound])').forEach(img => {
    img.dataset.pbound = '1';
    const apply = () => {
      const grid = img.closest('.list-content')?.querySelector('[style*="grid-template-columns"]');
      if (img.naturalWidth > img.naturalHeight) {
        img.classList.replace('object-cover', 'object-contain');
        img.classList.add('object-top');
        if (grid) grid.style.gridTemplateColumns = '8.5fr 3.5fr';
      }
    };
    // 揭露交給載入佔位色塊（load 時色塊出場露圖，見佔位註解），這裡只管比例與載入補償。
    const listItem = img.closest('.list-item');
    const isExpanded = () => !!listItem?.querySelector('.list-header')?.classList.contains('active');
    if (img.complete && img.naturalWidth) { apply(); return; }
    // poster 未載入：poster-img w-full 沒預留高度，手機慢載時「item 已展開後才載入」會瞬間把下方內容頂下去（user 2026-06-15「內容跳動」）。
    // 修：load 時若 item 已展開且開啟動畫已收尾，用外框把海報高度 0→自然高 平滑揭露，下方內容隨之緩降，取代瞬跳。
    img.addEventListener('load', () => {
      apply();
      const wrap    = /** @type {HTMLElement|null} */ (img.closest('[data-lightbox-open]'));
      const content = /** @type {HTMLElement|null} */ (img.closest('.list-content'));
      const header  = img.closest('.list-item')?.querySelector('.list-header');
      // 只在「展開且 proceedOpen 已 onComplete（overflow:visible）」時介入；收合中 / 開啟動畫進行中不碰，避免跟 content height tween 打架。
      // ⚠️ wrapper 已有 aspect-ratio（P2-2 預留高度）就跳過：高度已佔位、無跳動可補償，再跑 0→full 反而多一次收合再展開。
      if (wrap && content && header?.classList.contains('active') && content.style.overflow === 'visible' && !wrap.style.aspectRatio && typeof gsap !== 'undefined') {
        const fullH = wrap.offsetHeight;
        if (fullH > 0) {
          gsap.killTweensOf(wrap);
          gsap.fromTo(wrap, { height: 0 }, { height: fullH, duration: DUR.base, ease: EASE.move, onComplete: () => { wrap.style.height = ''; } });
        }
      }
    }, { once: true });
    // ⚠️兜底：海報 loading="lazy"（有 AR 佔位時）在巢狀捲動框內偶爾不觸發載入 → load 永不 fire → 色塊永遠循環、圖不出
    //   （user 2026-09-04 回報同類）。聽 'gallery:check'（accordion 展開序列完派發；收合也派、isExpanded 區分）：展開當下
    //   仍沒載 → nudge lazy→eager 逼載（errored 已 complete→不重抓）。
    if (listItem) {
      const onExpand = () => {
        if (isExpanded() && !img.complete && img.loading === 'lazy') img.loading = 'eager';
      };
      listItem.addEventListener('gallery:check', onExpand);
      registerPageCleanup(() => listItem.removeEventListener('gallery:check', onExpand));
    }
  });

  // Reference 按鈕（舊 workshop-ref-btn / industry-ref-btn 已統一為 list-ref-btn，此處保留相容）
  // :not([data-rbound]) → lazy 重跑只綁新 ref 按鈕，不重綁舊的（否則雙 dispatch open-pdf）
  container.querySelectorAll('.workshop-ref-btn:not([data-rbound]), .list-ref-btn:not([data-rbound])').forEach(btn => {
    btn.dataset.rbound = '1';
    bindRefBtnClick(btn);
  });

  // ref document 封面預產（user 2026-08-28「第一次打開色塊就要是封面 size」）：背景用 pdf-cover
  // range 抓第一頁進 IDB（幾十 KB、跨 session 一生一次），點開時 viewer peekPdfCover 命中
  // ＝首次開檔色塊即真實比例（跟 library documents 預產封面同邏輯）。idle 起跑＋
  // renderPdfCover 內建併發閘門與 single-flight → 不搶 hero/list 進場的主執行緒與頻寬。
  const refPdfUrls = [...new Set([...container.querySelectorAll('[data-ref-pdf-url]:not([data-refpdfscan])')]
    .map(b => { b.dataset.refpdfscan = '1'; return b.dataset.refPdfUrl; }).filter(Boolean))];
  if (refPdfUrls.length) {
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 1000));
    idle(() => import('../ui/pdf-cover.js').then(m => refPdfUrls.forEach(u => m.renderPdfCover(u))));
  }

  // 進場動畫：per-row clip reveal + data-pre-reveal 守門（動畫前禁 hover/click）
  // onEnter 時同步移除 closest .list-item 的 data-pre-reveal，解鎖互動
  // autoReveal=false 時跳過此段，由 caller 自行管理 reveal（admission lazy load summer-camp 用）
  if (typeof gsap === 'undefined') return null;

  // lazy 捲入補綁：只 wrap 尚未 clip-wrapped 的新 row 且不隱藏（直接可見，無進場動畫）；不建 reveal trigger
  //（⚠️ setupClipReveal 的 hide 對「傳入的全部元素」gsap.set，故必須只餵新 row，否則重藏已揭的第一批）
  // deep-link 導航窗口（_bornShown）不包：pass-1 的 getComputedStyle 在剛插入的髒 DOM 上強制 style recalc
  // ＝每批 ~30ms、44 批 1.4s（hero stutter 真兇，CDP 2026-09-10）。wrap 只服務日後 exit/reveal 剪裁，
  // settle 時（clearBornShown）一次批量補包＝單次 recalc。
  if (incremental) {
    if (!(/** @type {any} */ (container)._bornShown)) setupClipReveal([...container.querySelectorAll('.list-reveal-row:not([data-clip-wrapped])')], { hide: false });
    return null;
  }

  const allRows = [...container.querySelectorAll('.list-reveal-row')];
  if (allRows.length === 0) return null;

  const items = setupClipReveal(allRows, { hide: false });  // Part 1：只 wrap 遮罩、CSS 藏（除 GSAP 冷觸 recalc storm）
  hideRows(items, false);
  // 標題＋副標逐筆隨機上下；斑馬底色同向藏、跟文字同拍揭（alumni 清單走這條）。autoReveal:false＝caller 自己揭（setupAdmissionReveal 自己蓋底色）
  if (!prefersReducedMotion()) container.querySelectorAll('.list-item').forEach(it => {
    const fromTop = flipTitleRows(it);
    if (autoReveal && it.classList.contains('list-item-zebra')) coverZebra(/** @type {HTMLElement} */ (it), fromTop);
  });
  if (!autoReveal) return null;
  if (typeof ScrollTrigger !== 'undefined') {
    ScrollTrigger.batch(items, {
      start: 'top 90%',
      onEnter: /** @param {HTMLElement[]} batch */ batch => {
        // data-pre-reveal（pointer-events:none 禁 hover/click）延到 reveal 動畫「完成」才解鎖：
        // 若在 onEnter 就解，reveal 進行中 header 已可 hover → 文字還在滑入時 hover 出現「有色塊沒文字」（user 2026-07-14）。
        // cv:auto（09-10）：onEnter 當幀 owner item 可能才剛脫離 skipped＝隱藏態沒 commit → CSS transition
        // 不啟動直接 snap（同 revealIo 處註解）。inline visible＋單次 reflow 先 commit，onDone 還原 auto。
        const owners = [...new Set(batch.map(r => /** @type {HTMLElement | null} */ (r.closest('.list-item'))).filter(Boolean))];
        owners.forEach(it => { it.style.contentVisibility = 'visible'; });
        if (owners[0]) void owners[0].offsetHeight;
        owners.forEach(it => uncoverZebra(/** @type {HTMLElement} */ (it), MOTION.MIN));
        revealRows(batch, {
          dur: MOTION.MIN, stagger: 0.12,  // Part 1：CSS transition（同 playClipReveal 的 reveal 時長/跨列 stagger）
          onDone: () => owners.forEach(it => {
            it.style.contentVisibility = '';
            it.removeAttribute('data-pre-reveal');
          }),
        });
      },
    });
  } else {
    container.querySelectorAll('.list-item').forEach(it => uncoverZebra(/** @type {HTMLElement} */ (it), MOTION.MIN));
    revealRows(items, { dur: MOTION.MIN, stagger: 0.12 });  // Part 1：同上（無 ScrollTrigger fallback 路徑）
  }
  return null;
}

// dates group → 搜尋 token（2026-09-10 user「search 12/22 要搜得到、不用帶年份」）：年份之外補完整日期字串，
// 補零與未補零並存——搜尋是 substring match，「12/22」「2025/12/22」「3/5」都命中對應寫法；
// monthOnly/yearOnly/monthRange 無日可組，維持只給年份。
function _dateSearchToks(d) {
  if (!d) return [];
  const toks = [d.startYear, d.endYear];   // 年份（輸入 2025 → 該年活動；跨年兩端都命中）
  const pad2 = (n) => String(n).padStart(2, '0');
  if (!d.yearOnly && !d.monthOnly && !d.monthRange && d.startMonth && d.startDay) {
    toks.push(`${d.startYear}/${pad2(d.startMonth)}/${pad2(d.startDay)}`, `${d.startYear}/${d.startMonth}/${d.startDay}`);
    const eY = d.endYear || d.startYear, eM = d.endMonth, eD = d.endDay;
    if (eM && eD && (eM !== d.startMonth || eD !== d.startDay || eY !== d.startYear)) {
      toks.push(`${eY}/${pad2(eM)}/${pad2(eD)}`, `${eY}/${eM}/${eD}`);
    }
  }
  return toks;
}

// ── dates group repeater → display string（前端統一格式 / 寫死寬度的 source of truth）─
// shape: [{ startYear, startMonth, startDay, endYear, endMonth, endDay }, ...]
// 規格（user 契約 2026-05-25 v6，所有 list expand 區 date row 一致）：
//   - 起始日永不渲染年份（年份歸 list grouping / year header）
//   - 結束日只在跨年時才渲染年份（新資訊不能省）
//   - 單日 → `MM/DD`
//   - 同年跨日 → `MM/DD - MM/DD`
//   - 跨年 → `MM/DD - YYYY/MM/DD`（前端 col 寬度按此基準寫死；斜線前後不空格，user 2026-06-08）
// 多筆用 ", " 串接
//
// includeStartYear=true 例外：admission dateInHeader 用（沒 year column 副標需要完整日期）
//   - 單日 → `YYYY/MM/DD`
//   - 同年跨日 → `YYYY/MM/DD - MM/DD`
//   - 跨年 → `YYYY/MM/DD - YYYY/MM/DD`
// 月份英文用三字母大寫簡寫（user 2026-09-09「DEC 十二月」非「December」）；只到月/月到月 date 渲染用，過長走 list-title-marquee
const EN_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const ZH_MONTHS = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];
// 回傳 {en, zh} 兩語分開（user 2026-09-09「中英分開」：EN 一行、ZH 一行）——只到月/月到月/只到年才有 zh，
// 數字日期 zh 空。多個 date group 各語言分別以 ', ' 串接。
function formatDatesFromGroups(datesArr, { includeStartYear = false } = {}) {
  if (!Array.isArray(datesArr) || datesArr.length === 0) return { en: '', zh: '' };
  const parts = datesArr.map(d => formatSingleDateGroup(d, includeStartYear)).filter(p => p.en || p.zh);
  return {
    en: parts.map(p => p.en).filter(Boolean).join(', '),
    zh: parts.map(p => p.zh).filter(Boolean).join(', '),
  };
}
function formatSingleDateGroup(d, includeStartYear = false) {
  if (!d) return { en: '', zh: '' };
  const sY = d.startYear, sM = d.startMonth, sD = d.startDay;
  // 只到年 → 中英分開：EN "N/A" / ZH "無記錄"（年份已在 group header）
  if (d.yearOnly) return { en: 'N/A', zh: '無記錄' };
  // 只到月 → EN 月簡寫 / ZH 月，中英各一行，忽略日與 range
  if (d.monthOnly) {
    if (!sM) return { en: '', zh: '' };
    return { en: includeStartYear ? `${sY} ${EN_MONTHS[sM - 1]}` : EN_MONTHS[sM - 1], zh: ZH_MONTHS[sM - 1] };
  }
  // 月到月 → EN "DEC - NOV" / ZH "十二月 - 十一月"（中英分開），忽略日；起訖同月退回單月；跨年端點帶年
  if (d.monthRange && sM) {
    const eM = d.endMonth || sM, eY = d.endYear || sY;
    const enOf = m => EN_MONTHS[m - 1], zhOf = m => ZH_MONTHS[m - 1];
    const enStart = includeStartYear ? `${sY} ${enOf(sM)}` : enOf(sM);
    if (eM === sM && eY === sY) return { en: enStart, zh: zhOf(sM) };
    const crossYear = eY !== sY;
    return {
      en: `${enStart} - ${crossYear ? `${eY} ${enOf(eM)}` : enOf(eM)}`,
      zh: `${zhOf(sM)} - ${crossYear ? `${eY} ${zhOf(eM)}` : zhOf(eM)}`,
    };
  }
  // 一般日期（數字 MM/DD）：只有 en、無 zh
  const eY = d.endYear || sY, eM = d.endMonth || sM, eD = d.endDay || sD;
  if (!sM || !sD) return { en: '', zh: '' };
  const sameYear = sY === eY;
  const sameDate = sameYear && sM === eM && sD === eD;
  const pad = (n) => String(n).padStart(2, '0');
  const startPart = includeStartYear
    ? `${sY}/${pad(sM)}/${pad(sD)}`
    : `${pad(sM)}/${pad(sD)}`;
  if (sameDate) return { en: startPart, zh: '' };
  const endPart = sameYear
    ? `${pad(eM)}/${pad(eD)}`
    : `${eY}/${pad(eM)}/${pad(eD)}`;
  return { en: `${startPart} - ${endPart}`, zh: '' };
}

// ── 統一 List Renderer ────────────────────────────────────────────────────────
//
// 「Canonical list template」— 所有 list 樣式內容（activities / admission / alumni 各 list）
// 應該都走這個 function，不要再自己寫一份 list-item / list-header / list-content HTML。
// 「有填就渲染、沒填就不渲染」邏輯內建在條件 template 中（item.location ? ... : ''）。
//
// 變體（用 options 切）：
//   - activities default：結構化 metadata（date row + guests + description scroll + poster + gallery + refs）
//   - admission news：bodyField='content' + attachmentsField + dateInHeader + flatList
//   - alumni Gatherings：default + categoryFilter + hideYearHeader
//   - alumni Organization：bodyField='term' + flatList + hideYearHeader
//
// options（全部預設顯示，需隱藏的才設 false）：
//   categoryFilter       {string|null}  過濾 item.category
//   showYearToggle       {boolean}      年份收合 toggle（預設 true；false = 顯示年份但不可收合，summer camp 用）
//   showSubtitle         {boolean}      subtitle / subtitle_zh（預設 true；沒填自然不渲染）
//   subtitleFromGuests   {boolean}      副標改從 item.guests 派生（lectures 用：每位講者一段 EN+ZH）
//   showAlumniIcon       {boolean}      畢業帽 icon（預設 true）
//   showImageIcon        {boolean}      展開內容有圖片的列，右上 icon 最左邊放圖片 icon（預設 true；連結列不放）
//   showDate             {boolean}      date（預設 true）
//   showDescription      {boolean}      description / descriptionZh（預設 true）
//   showLocation         {boolean}      location（預設 true）
//   showPoster           {boolean}      poster（預設 true）
//   showReference        {boolean}      ref link（預設 true）
//   showGuestAffiliation {boolean}      guest affiliation（預設 true）
//   showGuestCountry     {boolean}      guest alumni + country（預設 true）
//   introField           {string}       內文 field 名稱（預設 'description'）
//   panelSelector        {string}       sticky top 參考的 panel selector
//   autoReveal           {boolean}      載入後自動 setupClipReveal + ScrollTrigger.batch reveal（預設 true）；
//                                       false 時只 render，由 caller 自行管理 reveal（admission lazy load summer-camp 用）
//   flatList             {boolean}      data 是 flat array（admission / alumni Organization）而非 year-grouped
//                                       預設 false（活動類 data 是 [{year, items: []}]）；true 時把 data 當單一 virtual yearGroup
//   bodyField            {string|null}  expand 區改用 item[bodyField] 當 rich HTML body 渲染（admission='content'/
//                                       alumni Organization='term'），取代結構化 metadata（date row/guests/description/poster/gallery）
//   attachmentsField     {string}       attachments field 名（預設 'attachments'）— 附件清單以 paperclip + Attachment N 渲染
//   dateInHeader         {boolean}      date 顯示在 header 當 title 副標（admission news 用）；預設 false（date 在 expand 區）
//   data                 {Array|null}   直接傳 data 不 fetch（admission load-more pagination 用：caller 自己控 fetch + slice）
//                                       傳了 data 仍可傳 url（會被忽略）；data 必須 truthy 才走這條路

export async function loadListInto(containerId, url, options = {}) {
  ensureFlagIconsCss();
  const {
    titleLevel           = 2,   // 清單主標的 heading 階層：activities/admission 直接在 h1 下 = 2；alumni 在 section h2 下 = 3
    categoryFilter       = null,
    visitTypeFilter      = null,
    visitTypeField       = 'visitType',
    showYearToggle       = true,
    hideYearHeader       = false,
    showSubtitle         = true,   // 後台有填 subtitle 就顯示；沒填 subList 為空、renderSubListBlock 回 '' 自然不渲染（user 2026-08-28：exhibition 等直接走 loadListInto 的 section 原漏渲染）
    subtitleFromGuests   = false,
    showAlumniIcon       = true,
    showImageIcon        = true,
    showDescription      = true,
    showDate             = true,
    showLocation         = true,
    showPoster           = true,
    showReference        = true,
    showShareBtn         = true,
    showGuestAffiliation = true,
    showGuestCountry     = true,
    introField           = 'description',
    panelSelector        = null,
    autoReveal           = true,
    flatList             = false,
    bodyField            = null,
    attachmentsField     = 'attachments',
    dateInHeader         = false,
    alwaysExpanded       = false,
    allowNoMedia         = false,
    dateColWidth         = null,
    dateFullWidth        = false,
    data: providedData   = null,
    lazy                 = false,   // 大清單只渲染視窗內第一批，捲到底 IO 才續建（activities 大 section 開）
    onLazyBatch          = null,    // 每批捲入後回呼（重跑 accordion / year-toggle init，idempotent）
    buildItem            = null,    // 自訂 item HTML：年份組／斑馬／搜尋／進場照共用，只換 item 本體；須是帶 data-search 的 .list-item
    // 連結列變體（畢業展，user 2026-10-29「同一個 list component、針對 ds 做變體」）：列本體同一般列（標題／share／右側鈕），
    // 但整列連到 href、不展開（無 list-content、不放 chevron）。{ href(item), shareUrl?(item), top?(item)＝列上方額外內容（封面），
    // className?＝item 額外 class（hover 上色等由呼叫端綁）, accent?(item)＝hover／分享卡色 }
    linkRow              = null,
  } = options;

  const container = document.getElementById(containerId);
  if (!container) return;

  let data;
  if (providedData) {
    // caller 自己 fetch + slice（admission load-more 用），跳過 fetch
    data = providedData;
  } else {
    try {
      const res = await fetch(sitePath(url));
      data = await res.json();
    } catch (e) {
      console.error('loadListInto: failed to load', url, e);
      return;
    }
  }
  if (!data?.length) return;

  // 重入世代（revalidate 對同 container 重跑本函式）：舊 render 的 idleBuild/fill 計時鏈持有舊閉包
  // （cursor/flat/sentinel/openYears），container 仍 connected、isConnected guard 擋不住 → 會對 detached
  // sentinel insertAdjacentHTML 拋錯＋遞增共用 _zebraIdx 弄錯新清單斑馬 parity。各循環閉包開頭比對世代即停。
  /** @type {any} */ (container)._listGen = (/** @type {any} */ (container)._listGen || 0) + 1;
  container.innerHTML = '';

  // flatList=true：把 flat array 包成單一 virtual yearGroup（year:'' + items:data）
  // 之後流程跟 year-grouped 一致；year header 由 hideYearHeader 隱藏（flatList 通常配 hideYearHeader:true）
  const sourceData = flatList ? [{ year: '', items: data }] : data;

  // 媒體導向 list (沒 bodyField，主內容是 poster/gallery/albums) 必須有可視 media 才渲染
  // 文字導向 list (有 bodyField，如 admission news content) 跳過 media 檢查
  // 「可視 media」= poster / images / videos / albums.any(images) 任一（media 欄都是 string array，見 normalizeMediaArr）
  const mediaCount = (v) => Array.isArray(v) ? v.length : 0;
  const hasVisibleMedia = (i) =>
    !!i.poster ||
    mediaCount(i.images) > 0 ||
    mediaCount(i.videos) > 0 ||
    mediaCount(i.videoLinks) > 0 ||
    (i.albums?.some(a => mediaCount(a.images) > 0));

  const filteredData = sourceData
    .map(yg => ({
      ...yg,
      items: (yg.items || []).filter(i =>
        (!categoryFilter  || i.category          === categoryFilter) &&
        (!visitTypeFilter || i[visitTypeField]   === visitTypeFilter) &&
        // 媒體導向 list 要有可視 media 才渲染；但 allowNoMedia（competitions/conferences 純文字活動）放行無媒體項目
        (bodyField || allowNoMedia || hasVisibleMedia(i))
      ),
    }))
    .filter(yg => yg.items.length > 0);

  // Resolve refs（補齊 ref label；title 已由 activities-source remapRef 帶）。P1-5 後 resolveRef 為同步純填 label（無 fetch）＝即時；
  // 保留 flatMap/Promise.all 結構（與下方首批/背景 render 呼叫點相容、零行為差）。
  const resolveRefsFor = (items) => Promise.all(items.flatMap(item => {
    const refs = item.references || (item.reference ? [item.reference] : []);
    return refs.map(ref => resolveRef(ref));
  }));
  const allItemsFlat = filteredData.flatMap(yg => yg.items);

  // 推當前 list 的 section（給 PDF cross-ref 排除自己用）；推不出來 = null（PDF viewer 仍顯示全部來源）
  const hostSection = deriveHostSection(url, categoryFilter, visitTypeFilter);

  // 日期顯示邏輯抽 helper（pre-scan + render 兩處共用）
  // 新 endpoint shape `item.dates` 優先，fallback 舊 `item.date` / `item.date_en` 字串
  // dates 結構化欄位是 source of truth；舊 `item.date` 字串只在沒 dates 且為自由文字時 fallback 原樣輸出
  //（permanent-exhibitions "每學期舉辦一次" 等）。完成 JSON 遷移後絕大多數走 dates path。
  // dateInHeader（admission）沒 year column，header 副標需要完整日期含年份。
  const computeDateDisplay = (item) => {
    // 取消的場次（如暑期營某年停辦）：日期欄改顯示 Canceled / 取消（由 CMS isCancelled 布林標記）
    if (item.isCancelled) return { en: 'Canceled', zh: '取消' };
    if (Array.isArray(item.dates) && item.dates.length > 0) {
      return formatDatesFromGroups(item.dates, { includeStartYear: dateInHeader });  // {en, zh} 中英分開
    }
    return {
      en: item.date_en || item.date || '',
      zh: item.date_en ? (item.date || '') : '',
    };
  };

  // Date col 固定寬（user 2026-06-05 升級全站 14ch + marquee，取代 v6 的 21ch 固定）：
  //   - 預設 '14ch'＝裝得下「同年區間」MM / DD - MM / DD（~13 字符），最常見情況不留多餘白、location 起點靠左對齊。
  //   - 跨年過長版 `MM / DD - YYYY / MM / DD`（~24 字符）超出 14ch → date <p> 包在 .list-title-marquee 內自動 marquee
  //     （見 render 處），不撐寬欄位、各 list 對齊不破。
  //   - dateColWidth option 仍保留供個別 list 覆寫；dateInHeader（admission）副標自由排版不受此 col 約束。
  const dateColMinWidth = dateColWidth || '14ch';

  // 逐筆 item HTML 建構器（sync／streamed 兩路共用）：只依賴 item / itemIdx / total（body 不碰年份組 scope）
  const buildItemHtml = buildItem || ((item, itemIdx, total) => {
      const media        = buildItemMedia(item);
      const mediaJson    = JSON.stringify(media).replace(/"/g, '&quot;');
      // 向下相容：支援舊的 reference 單一物件 → 自動轉為 array
      const references = item.references || (item.reference ? [item.reference] : []);

      const { en: dateDisplay, zh: dateDisplayZh } = computeDateDisplay(item);

      // 內文 field（workshop 用 intro / intro_zh，其他用 description / descriptionZh）
      const introEn = item[introField] || item.description || '';
      const introZh = item[introField + '_zh'] || item.descriptionZh || '';

      // title HTML（所有 list 統一使用 marquee，文字太長時自動捲動）
      // title 來源 normalize：
      //   - 新 endpoint shape: item.titleZh (= post_title) / item.titleEn
      //   - 舊 JSON shape: item.title (中文) / item.title_en / item.title_zh
      const titleEn = item.title_en || item.titleEn || '';
      const titleZh = item.title || item.titleZh || item.title_zh || '';
      const titleLine1 = titleEn || titleZh;
      const titleLine2 = titleEn ? titleZh : '';
      // 副標 normalize：吃 array `subtitles: [{en, zh}]` 或字串 `subtitle / subtitleEn / subtitleZh`
      // 都 → 統一 [{en, zh}] 形式（後台填幾段渲染幾段）；空字串/空 obj 自動 filter。
      // 兩處 render 點（dateInHeader fallback / showSubtitle 展開區）共用 → 行為一致。
      // subtitleFromGuests=true（lectures 用）：改從 item.guests 派生簡名副標，每位講者一段 EN+ZH（全數渲染），
      // expand 區的 guests 詳細資料（affiliation / country）保留不變
      const subList = (() => {
        if (subtitleFromGuests && Array.isArray(item.guests) && item.guests.length) {
          return item.guests
            .map(g => ({
              en: formatNameWithAka(g.nameEn || g.name || '', g.akaEn, g.akaZh, false),
              zh: formatNameWithAka(g.nameZh || g.name_zh || '', g.akaZh, g.akaEn, true),
            }))
            .filter(s => s.en || s.zh);
        }
        if (Array.isArray(item.subtitles)) {
          return item.subtitles
            .map(s => ({ en: s?.en || s?.subtitleEn || '', zh: s?.zh || s?.subtitleZh || '' }))
            .filter(s => s.en || s.zh);
        }
        const en = item.subtitleEn || item.subtitle || '';
        const zh = item.subtitleZh || item.subtitle_zh || '';
        return (en || zh) ? [{ en, zh }] : [];
      })();
      // 副標 inner（無 wrapper）給 dateInHeader 模式直接拼進 list-reveal-row 用
      // 每行副標包進 .list-title-marquee：手機單行 nowrap + 打開(.list-header.active)才 marquee（user 2026-06-10）；
      // 桌面由 @media(min-width:768px) 覆寫回 wrap（見 lists.css），不影響桌面多行顯示
      // 單段副標的 EN+ZH 兩行 marquee（EN 上 ZH 下）
      const subSegLines = (s) =>
        (s.en ? `<div class="list-title-marquee${s.zh ? ' mb-en-zh-s' : ''}"><p class="text-s">${s.en}</p></div>` : '') +
        (s.zh ? `<div class="list-title-marquee"><p class="text-s">${s.zh}</p></div>` : '');
      const renderSubListInner = () => subList.map(subSegLines).join('');
      // 副標 block 給 showSubtitle 模式用：**每段各自一個 .list-reveal-row** → 多段時逐段 stagger 進場
      // （user 2026-08-12「有一個以上分次出來」），非一次全揭。每段仍帶 .list-subtitles → 各自套 pin 收合
      // CSS 接口（clip-reveal-wrapper:has(.list-subtitles) → grid-rows 0fr collapse）；每段 parent 剛好 EN+ZH
      // 兩條 marquee → 配對邏輯天然成立。
      const renderSubListBlock = () => subList
        .map(s => `<div class="list-reveal-row list-subtitles">${subSegLines(s)}</div>`)
        .join('');

      // 標題（EN+ZH）同一個 list-reveal-row → 同步進場
      // dateInHeader 時 date 獨立一個 list-reveal-row 顯示在 title 下方（admission news 用），不在 expand 區再渲染一次
      const titleHtml = `<div class="flex flex-col gap-xs flex-1 min-w-0">
          <div class="list-reveal-row">
            <div class="list-title-marquee${titleLine2 ? ' mb-en-zh-lg' : ''}"><p class="text-lg font-bold" role="heading" aria-level="${titleLevel}">${titleLine1}</p></div>
            ${titleLine2 ? `<div class="list-title-marquee"><p class="text-lg font-bold" role="heading" aria-level="${titleLevel}" data-zh>${titleLine2}</p></div>` : ''}
          </div>
          ${dateInHeader ? (() => {
            // date/副標獨立一個 list-reveal-row → 晚標題進場（user 2026-08-12「副標跟標題分開時間出場」，對齊 press/album）。
            // 獨立 flex 子吃外層 gap-xs（同 camp）不需 mt-xs。date 優先，沒 date 用 subtitle 當副標。
            if (dateDisplay) return `<div class="list-reveal-row"><p class="text-s">${dateDisplay}</p></div>`;
            return `<div class="list-reveal-row">${renderSubListInner()}</div>`;
          })() : ''}
          ${showSubtitle ? renderSubListBlock() : ''}
        </div>`;

      // Locations 結構：每筆 {en, zh, country} 一個 row，渲染時 vertical stack（user 契約：往下增加）
      // 新 endpoint shape `item.locations = [{nameZh, nameEn, country}, ...]` 優先；fallback 舊 `item.location / location_zh / flag` 字串包成單筆
      const locationRows = Array.isArray(item.locations) && item.locations.length > 0
        ? item.locations.map(l => ({ en: l?.nameEn || '', zh: l?.nameZh || '', country: l?.country || '' }))
        : ((item.location || item.location_zh || item.flag)
          ? [{ en: item.location || '', zh: item.location_zh || '', country: item.flag || '' }]
          : []);
      // 多地點：前台改「一個個往下堆疊」渲染（每個 venue 各自 EN+ZH 一組），不再 ' / ' 併成一行（user 2026-08-28）。
      // 渲染直接吃 locationRows（見下方 .list-summary-mq-col）；search 仍走上面 searchText 的 item.location/location_zh。
      // city（conference 摘要列第三欄）：venue(location) 之外的城市/地區，目前只有 conferences 填
      const cityEn = item.city || item.cityEn || '';
      const cityZh = item.city_zh || item.cityZh || '';
      // 標題國旗＋校友 icon 來源 = 所有講者：item-level guests ＋ conference sessions[].guests（去重）。
      // conference 慣例＝講者填在 sessions 裡、parent guests 留空；舊版國旗只讀 item.guests → session-only forum
      //   右上無旗（校友帽卻有算 session＝不一致）。統一聚合成一份 allGuests，旗子/帽子同源。
      // 「地點的國家」(locations[].country)：workshop / visits-outbound 後台 location 選了國家 → 併入標題國旗
      //   （2026-06-03 曾暫緩、等後台 location-country 機制；機制已上，於下方 countryCodes 接進來）。
      const allGuests = [...(item.guests || []), ...((item.sessions || []).flatMap(s => Array.isArray(s.guests) ? s.guests : []))];

      // 搜尋索引（3-1）：舊 JSON shape + Directus shape 全納入（否則 Directus 標題/講者/地點/城市/場次搜不到＝功能 bug）。
      // ⚠️ 移到 locationRows/cityEn/allGuests 宣告「之後」（原本在前面、拿不到這些）。舊欄位全保留（LKG 舊 shape 相容）。
      const searchText = [
        item.title, item.title_zh, item.title_en, item.titleEn, item.titleZh,       // 標題（舊+Directus）
        item.subtitle, item.subtitle_zh, item.subtitleEn, item.subtitleZh,          // 副標（舊+Directus）
        ...subList.flatMap(s => [s.en, s.zh]),
        item[introField], item[introField + '_zh'],
        item.description, item.descriptionZh,
        item.location, item.location_zh,
        ...locationRows.flatMap(l => [l.en, l.zh]),                                  // Directus locations[] venue
        cityEn, cityZh,                                                              // conference 城市
        ...allGuests.flatMap(g => [g.name, g.name_zh, g.affiliation, g.affiliation_zh, g.akaEn, g.akaZh, g.nameEn, g.nameZh, ...guestOrgs(g).flatMap(o => [o.en, o.zh])]),  // 講者名/單位（舊+Directus、含 session 講者、多 org）
        ...(item.sessions || []).flatMap(s => [s.titleEn, s.title_en, s.titleZh, s.title_zh, s.title]),  // 場次標題
        item.searchExtra,                                                            // 呼叫端補的搜尋字（畢業展＝年份）
        ...(item.dates || []).flatMap(_dateSearchToks),                              // 年份＋完整日期（見 _dateSearchToks）
        ...(item.sessions || []).flatMap(s => (s.dates || []).flatMap(_dateSearchToks)),  // 場次日期同納入
      ].filter(Boolean).join(' ').toLowerCase().replace(/"/g, '&quot;');

      // uk→gb：flag-icons 只認 ISO 3166 的 gb，編輯常填 UK（2026-07-04 實例）→ fi-uk 不存在渲染成空盒
      // guest 個人國家 + 所屬單位國家（每個 org 各自的 country，多 org 全納入）都納入（expand 各排有旗、標題也要一併抓；2026-09-01）
      const _normCode = c => (c || '').toLowerCase().trim().replace(/^uk$/, 'gb');
      const countryCodes = [...new Set([
        ...allGuests.flatMap(g => [_normCode(g.country), ...guestOrgs(g).map(o => _normCode(o.country))]),
        ...locationRows.map(l => _normCode(l.country)),   // 地點國家（見上）
      ].filter(Boolean))];

      const link = linkRow ? linkRow.href(item) : '';
      const accent = link && linkRow.accent ? linkRow.accent(item) : '';
      const itemFlags = link ? 'data-no-accordion data-pre-reveal data-link-row' : alwaysExpanded ? 'data-no-accordion' : 'data-pre-reveal';
      // meta-icons inner（alumni + 全部國旗）共用內容：桌面 render 在右上 group、手機另 render 一份在副標下方 in-flow 區塊
      // （user 2026-06-10 #1/#2/#4：手機把國旗移出右上絕對定位群組→ in-flow 才能「在 title+副標之後進場、不位移、share 無 gap、靠左」；
      //  桌面維持原樣＝雙份 render，CSS 依 viewport 顯隱：桌面顯 .list-header-meta-icons、手機顯 .list-header-meta-mobile）
      // icon 統一放 header（對齊 workshop），不再每場次 title 旁各放一個。講者來源同上 allGuests（已含 session）。
      const _isAlumniGuest = g => g.isAlumni === 'on' || g.isAlumni === true || g.isAlumni;
      const _hasAlumni = showAlumniIcon && allGuests.some(_isAlumniGuest);
      const _alumniIcon = _hasAlumni ? `<span class="icon icon-alumni icon-s"></span>` : '';
      // 桌面：單一國旗 + 多國家每 5s 輪播（user 2026-06-10 第3輪：桌面保持 switch 原則，不要全 show）→ bindFlagCycles 吃 data-flag-cycle
      const _flagsDesktop = countryCodes.length ? `<span class="fi fi-${countryCodes[0]}"${countryCodes.length > 1 ? ` data-flag-cycle="${countryCodes.join(',')}"` : ''} style="width:1.5em;height:1em;display:inline-block;"></span>` : '';
      // 手機：全部國旗並排
      const _flagsMobile = countryCodes.map(c => `<span class="fi fi-${c}" style="width:1.5em;height:1em;display:inline-block;"></span>`).join('');
      // 圖片 icon（user 2026-12-23）：只看展開後真的看得到的圖（海報／圖片／相簿／內文 <img>；影片不算）。
      // 桌面、手機都排在 alumni 左邊（手機＝副標下面那排，user 2026-12-23）
      const _hasImage = showImageIcon && !link && !!(
        (bodyField && item[bodyField] ? /<img\b/i.test(item[bodyField]) : showPoster && item.poster)
        || normalizeMediaArr(item.images).length
        || item.albums?.some(a => normalizeMediaArr(a.images).length));
      const _imageIcon = _hasImage ? '<span class="icon icon-album icon-s" role="img" aria-label="有圖片 Contains images"></span>' : '';
      const metaDesktopInner = `${_imageIcon}${_alumniIcon}${_flagsDesktop}`;
      const metaMobileInner = `${_imageIcon}${_alumniIcon}${_flagsMobile}`;
      return `
        <div class="list-item${link ? ` relative ${linkRow.className || ''}` : ''}" ${itemFlags} data-category="${item.category || ''}" data-media="${mediaJson}" data-search="${searchText}"${item.visitType ? ` data-visit-type="${item.visitType}"` : ''}${item.id ? ` id="item-${item.id}"` : ''}${accent ? ` data-accent-hex="${accent}"` : ''}>
          ${link ? `<a href="${link}" class="absolute inset-0 z-[1]" aria-label="${String(titleLine1).replace(/"/g, '&quot;')}"></a>${linkRow.top ? linkRow.top(item) : ''}` : ''}
          <div class="list-header ${alwaysExpanded ? '' : 'cursor-pointer'} group flex items-stretch justify-between gap-sm px-sm py-sm"${accent ? ` data-accent-hex="${accent}"` : ''}>
            ${titleHtml}
            <div class="flex items-start gap-sm flex-shrink-0 pt-[0.25rem] md:pt-[0.55rem]">
              <!-- 桌面用：圖片 + alumni + 國旗在右上跟 share/chevron 同列（手機隱藏，改顯示下方 .list-header-meta-mobile） -->
              <div class="list-header-meta-icons list-reveal-row flex items-center gap-sm">${metaDesktopInner}</div>
              ${(() => {
                // share btn 跟 chevron 合進同一個 .list-reveal-row wrapper 同步進場，
                // 避免 share btn 沒 reveal class → 在 title yPercent reveal 動畫前就現身（user 反饋
                // 2026-05-27「不要讓 share btn 先渲染」）
                if (alwaysExpanded) return '';
                // 連結列：share 浮在整列連結之上（z-2 > 連結 z-1，其餘 pointer-events 穿過去＝點哪都換頁）；不放 chevron／箭頭（user 2026-10-29）
                if (link) return `<div class="relative z-[2] pointer-events-none flex items-start gap-sm flex-shrink-0">
                  <div class="list-reveal-row flex items-center gap-sm">
                    <button data-share-btn data-share-url="${linkRow.shareUrl ? linkRow.shareUrl(item) : link}" aria-label="分享 Share" class="pointer-events-auto inline-flex items-center self-start">
                      <span class="icon icon-share icon-s"></span>
                    </button>
                  </div>
                </div>`;
                return `<div class="flex items-start gap-sm flex-shrink-0">
                  <div class="list-reveal-row flex items-center gap-sm">
                    ${showShareBtn ? `<button data-share-btn aria-label="分享 Share" class="inline-flex items-center self-start">
                      <span class="icon icon-share icon-s"></span>
                    </button>` : ''}
                    <!-- 無障礙：chevron 包成 <button class="list-header-toggle"> = accordion 的鍵盤展開觸發
                         （與 share button 同為 .list-reveal-row 的兄弟、互不巢狀；.list-header 本身不再是 button）。
                         aria-expanded 由 list-accordion.js 同步；CSS .list-header-toggle 清掉 button 預設樣式。 -->
                    <button type="button" class="list-header-toggle flex-shrink-0 self-start" aria-expanded="false" aria-label="展開或收合詳情 Toggle details" style="overflow:clip; height:1.5em; width:1.5em;">
                      <div class="flex justify-center items-start w-full h-full">
                        <!-- rotation 全由 GSAP 驅動（list-accordion.js open/close）：不要再掛 CSS transition-transform，
                             否則 CSS transition 會追著 GSAP 每幀寫的 transform 跑＝雙重緩動，chevron 旋轉變成
                             「前段幾乎不動→中段暴衝→尾段又慢」的 S 型、總長 ~580ms（DUR.fast 應為 300ms），
                             實測移除後乾淨 ~250ms（user 2026-06-15）。-rotate-90 是初始態＝收合朝下（base 朝左：-90=下/90=上）-->
                        <span class="icon icon-chevron-list icon-s -rotate-90"></span>
                      </div>
                    </button>
                  </div>
                </div>`;
              })()}
            </div>
            ${metaMobileInner ? `<!-- 手機用：圖片＋alumni＋國旗 in-flow 區塊，CSS flex-wrap 後 flex-basis:100% 排到 title row 下一行（在 title+副標之後進場、不位移、靠左、share 無 gap）。桌面 CSS 隱藏 -->
            <div class="list-header-meta-mobile list-reveal-row flex items-center gap-sm">${metaMobileInner}</div>` : ''}
          </div>
          ${link ? '' : `<div class="list-content ${alwaysExpanded ? '' : 'h-0 overflow-hidden'}">
            ${bodyField && item[bodyField] ? `
            <div class="p-sm flex flex-col gap-md">
              <div class="admission-body flex flex-col gap-md">${normalizeBodyHtml(item[bodyField])}</div>
            </div>` : `
            <div class="p-sm grid gap-gutter items-start" style="grid-template-columns: ${showPoster && item.poster && item.posterW > item.posterH ? '8.5fr 3.5fr' : '10fr 2fr'};">
              <div class="flex flex-col gap-md pr-2xl">
                ${showDate && dateDisplay && !dateInHeader && dateFullWidth ? `<div>
                  <p class="text-s font-bold${dateDisplayZh ? ' mb-en-zh-s' : ''}">${dateDisplay}</p>
                  ${dateDisplayZh ? `<p class="text-s font-bold">${dateDisplayZh}</p>` : ''}
                </div>` : ''}
                ${(((showDate && dateDisplay && !dateInHeader && !dateFullWidth)) || (showLocation && locationRows.length) || (showLocation && (cityEn || cityZh))) ? (() => {
                  // 摘要列 grid：[date 連續時間寬 | venue(location) | city]
                  //   - date col 永遠寬到「連續時間」格式（單日 item 留白同欄寬），venue 起始點對齊
                  //   - venue 一行（多城市 ' / ' join），name 過長走 list-title-marquee
                  //   - city（conference 才填）= 第三欄，桌面固定 6rem 寬靠左對齊，與下方 guest 國家欄
                  //     （.guest-row-grid 桌面 6rem，同右緣 → 同左緣起始 x）對齊（user 2026-06-20）。
                  //     過長走 list-title-marquee（同 venue/country）。手機由 CSS !important stack 單欄左靠，不受此寬度影響。
                  //     無 city 時維持兩欄不變（不影響其他 section）。
                  // 國家由標題國旗表示（來源 = guests）。user 2026-06-03 重設計；2026-06-05 加 city 欄。
                  // dateFullWidth（permanent exhibitions）：date 其實是頻率說明（"Once per semester"）非真實日期，
                  //   已在上方獨立 full-width 渲染（不進 14ch 欄、不 marquee），這裡不再當 date cell。
                  const showDateCell = showDate && dateDisplay && !dateInHeader && !dateFullWidth;
                  const hasCity = showLocation && !!(cityEn || cityZh);
                  const cols = hasCity ? `${dateColMinWidth} 1fr 6rem` : `${dateColMinWidth} 1fr`;
                  return `<div class="grid items-start gap-x-xs" style="grid-template-columns: ${cols};">
                    ${showDateCell ? `<div class="min-w-0 list-summary-mq-col">
                      <div class="list-title-marquee${dateDisplayZh ? ' mb-en-zh-s' : ''}"><p class="text-s font-bold">${dateDisplay}</p></div>
                      ${dateDisplayZh ? `<div class="list-title-marquee"><p class="text-s font-bold">${dateDisplayZh}</p></div>` : ''}
                    </div>` : '<div></div>'}
                    ${showLocation && locationRows.some(l => l.en || l.zh) ? `<div class="min-w-0 list-summary-mq-col">
                      ${locationRows.filter(l => l.en || l.zh).map((l, i, arr) => `<div${i < arr.length - 1 ? ' style="margin-bottom: var(--spacing-xs, 8px)"' : ''}>
                        ${l.en ? `<div class="list-title-marquee${l.zh ? ' mb-en-zh-s' : ''}"><p class="text-s font-bold">${l.en}</p></div>` : ''}
                        ${l.zh ? `<div class="list-title-marquee"><p class="text-s font-bold">${l.zh}</p></div>` : ''}
                      </div>`).join('')}
                    </div>` : '<div></div>'}
                    ${hasCity ? `<div class="min-w-0 list-city-cell list-summary-mq-col">
                      ${cityEn ? `<div class="list-title-marquee mb-en-zh-s"><p class="text-s font-bold">${cityEn}</p></div>` : ''}
                      ${cityZh ? `<div class="list-title-marquee"><p class="text-s font-bold">${cityZh}</p></div>` : ''}
                    </div>` : ''}
                  </div>`;
                })() : ''}
                ${buildSessionsHtml(item, dateColMinWidth, { showGuestCountry, showGuestAffiliation })}
                <!-- parent item.guests：只在「session 沒帶講者」時渲染。conference 慣例＝講者填 session 裡；
                     若某 session 已有講者，parent guests 就是重複來源 → 抑制（避免 session 講者 + parent 各出一份）。
                     但 session 沒填講者（如 Lecture Series 只有 session 標題）時 parent guests 照出，資料不被藏。 -->
                ${item.guests?.length && !(item.sessions || []).some(s => Array.isArray(s.guests) && s.guests.length) ? `<div class="flex flex-col gap-sm">
                  ${item.guests.map(g => buildGuestHtml(g, { showGuestCountry, showGuestAffiliation })).join('')}
                </div>` : ''}
                ${showDescription && (introEn || introZh) && !(Array.isArray(item.sessions) && item.sessions.length) ? `<div class="overflow-y-auto pr-xl list-scroll" style="max-height: 250px;">
                  ${introEn ? `<p class="text-s leading-base${introZh ? ' mb-en-zh-body' : ''}">${introEn}</p>` : ''}
                  ${introZh ? `<p class="text-s leading-base" data-zh>${introZh}</p>` : ''}
                </div>` : ''}
              </div>
              ${showPoster ? buildPosterHtml(item, !alwaysExpanded) : ''}
            </div>
            <!-- albums（年份/日期/地點 + 相簿）移出 9.5fr 文字欄、以 px-sm 對齊左緣的全寬 block：
                 常設展文字保持窄欄、下方相簿列滿版到容器右緣（user 2026-07-14）。只有 permanent-exhibitions 有 albums。
                 pb-sm：底部留白讓 album 區塊（含內部 scroll list）不貼到下一筆。
                 有 albums 才渲染 wrapper：否則空 div 的 pb-sm 會在其他 list 的 grid↔gallery 間多塞空間。 -->
            ${(() => {
              const albumsHtml = buildAlbumsHtml(item, { unbounded: alwaysExpanded, defer: !alwaysExpanded });
              return albumsHtml ? `<div class="px-sm pb-sm">${albumsHtml}</div>` : '';
            })()}`}
            ${buildGalleryHtml(item, !alwaysExpanded)}
            ${attachmentsField && Array.isArray(item[attachmentsField]) && item[attachmentsField].length ? `
            <div class="list-ref-wrap flex flex-col">
              ${item[attachmentsField].map((a, i) => {
                // 兼容三種來源：legacy JSON { url }、上傳 PDF { file }、貼的外部連結 { link }
                // 判型：有 link → 外部連結（開新分頁）；否則當上傳檔（download 下載）
                const link = a.link || '';
                const fileUrl = a.url || a.file || '';
                const isLink = !!link;
                const url = link || fileUrl || '#';
                const labelEn = a.labelEn || a.titleEn || `Attachment ${i + 1}`;
                const labelZh = a.labelZh || a.titleZh || `附件 ${i + 1}`;
                // 上傳檔：download 屬性指定 filename（URL 尾段）；外部連結：開新分頁不下載
                const filename = (!isLink && url !== '#') ? url.split('/').pop().split('?')[0] : '';
                const linkAttrs = isLink ? ' target="_blank" rel="noopener"' : (filename ? ` download="${filename}"` : '');
                // 版型同 ref：icon + 每筆各自「Attachment／附件」副標在上、附件名在下。
                return `
                <a class="list-ref-btn cursor-pointer w-full flex gap-md items-start py-sm px-sm no-underline" href="${url}"${linkAttrs}>
                  <div class="flex-shrink-0" style="padding-top: 0.25em;">
                    <span class="icon icon-attachment icon-m"></span>
                  </div>
                  <div class="flex-1 flex flex-col min-w-0">
                    <div class="list-ref-label mb-en-zh-s">
                      <p class="text-s">Attachment</p>
                      <p class="text-s">附件</p>
                    </div>
                    <p class="text-s font-bold mb-en-zh-s">${labelEn}</p>
                    <p class="text-s font-bold">${labelZh}</p>
                  </div>
                </a>
              `;}).join('')}
            </div>` : ''}
            ${showReference && references.length ? `
            <div class="list-ref-wrap flex flex-col">
              ${references.map(ref => `
              ${ref.pdfUrl
                ? `<button class="list-ref-btn cursor-pointer border-none w-full flex gap-md items-start py-sm px-sm text-left"
                    data-ref-pdf-url="${ref.pdfUrl}"
                    data-ref-title-en="${(ref.titleEn || '').replace(/"/g, '&quot;')}"
                    data-ref-title-zh="${(ref.titleZh || '').replace(/"/g, '&quot;')}"
                    data-ref-host-section="${hostSection || ''}"
                    data-ref-host-item="${item.id || ''}">`
                : ref.pressMedia
                ? `<button class="list-ref-btn cursor-pointer border-none w-full flex gap-md items-start py-sm px-sm text-left"
                    data-ref-press-media="${JSON.stringify(ref.pressMedia).replace(/"/g, '&quot;')}"
                    data-ref-title-en="${(ref.titleEn || '').replace(/"/g, '&quot;')}"
                    data-ref-title-zh="${(ref.titleZh || '').replace(/"/g, '&quot;')}">`
                : ref.href
                ? `<a class="list-ref-btn cursor-pointer w-full flex gap-md items-start py-sm px-sm no-underline" href="${ref.href}">`
                : `<button class="list-ref-btn cursor-pointer border-none w-full flex gap-md items-start py-sm px-sm text-left"
                    data-ref-section="${ref.section || ''}"
                    data-ref-item="${ref.itemId || ''}">`
              }
                <div class="flex-shrink-0" style="padding-top: 0.25em;">
                  <span class="icon icon-ref-list icon-s"></span>
                </div>
                <div class="flex-1 flex flex-col min-w-0">
                  ${ref.labelEn || ref.labelZh ? `<div class="list-ref-label mb-en-zh-s">
                    ${ref.labelEn ? `<p class="text-s">${ref.labelEn}</p>` : ''}
                    ${ref.labelZh ? `<p class="text-s">${ref.labelZh}</p>` : ''}
                  </div>` : ''}
                  ${ref.titleEn ? `<div class="list-title-marquee mb-en-zh-s"><p class="text-s font-bold">${ref.titleEn}</p></div>` : ''}
                  ${ref.titleZh ? `<div class="list-title-marquee"><p class="text-s font-bold" data-zh>${ref.titleZh}</p></div>` : ''}
                </div>
              ${ref.href && !ref.pdfUrl ? `</a>` : `</button>`}
              `).join('')}
            </div>` : ''}
          </div>`}
        </div>
      `;
  });

  // 開一個「空」年份組骨架（year col + 空 .list-year-items），插入 container，回傳可 append item 的元素。
  // itemsHtml 改由外層逐筆 append（sync 一次灌完；streamed 分幀灌）→ 建構可切段、主執行緒不凍。
  // 結構：year col 是「組件」，存在才包 grid-12 + 套 col-2/pl-41 gap；不存在則 list 純 flex flush-left。
  // list-year-label：toggle／非 toggle 兩變體共用的 hook class；list-year-toggle 保留 toggle 專屬行為（收合/sticky/chevron）。
  // beforeEl（lazy 用）：把年份組插在該錨點之前（尾端 sentinel），讓 sentinel 恆在最底；不傳＝beforeend（原路徑）
  const openYearGroup = (yearGroup, index, beforeEl = null) => {
    const yearColHtml = showYearToggle
      ? `<div class="col-span-12 md:col-span-1 md:col-start-1 list-year-toggle list-year-label cursor-pointer flex items-center gap-sm order-1 pt-sm pb-md pl-xs md:sticky md:self-start md:pb-sm">
          <div class="list-reveal-row flex justify-center items-center w-[1.5em] h-[1.5em] flex-shrink-0"><span class="icon icon-chevron-list icon-s rotate-90"></span></div>
          <span class="list-reveal-row inline-block text-lg font-bold">${yearGroup.year}</span>
        </div>`
      : `<div class="col-span-12 md:col-span-1 md:col-start-1 list-year-label flex items-center order-1 pt-sm pb-md pl-xs">
          <span class="list-reveal-row inline-block text-lg font-bold">${yearGroup.year}</span>
        </div>`;
    const groupHtml = hideYearHeader
      ? `<div class="list-year-items flex flex-col"></div>`
      : `<div class="list-year-group grid-12 items-start">
          ${yearColHtml}
          <div class="col-span-12 md:col-span-11 md:col-start-2 list-year-items flex flex-col order-2 mt-md md:mt-0 md:pl-[41px]"></div>
        </div>`;
    let groupEl;
    if (beforeEl) {
      beforeEl.insertAdjacentHTML('beforebegin', groupHtml);
      groupEl = /** @type {HTMLElement} */ (beforeEl.previousElementSibling);
    } else {
      container.insertAdjacentHTML('beforeend', groupHtml);
      groupEl = /** @type {HTMLElement} */ (container.lastElementChild);
    }
    return hideYearHeader ? groupEl : /** @type {HTMLElement} */ (groupEl.querySelector('.list-year-items'));
  };

  // sticky top updater（year toggle / list-header sticky top 緊接 filter bar 下方；lazy 每批新年份組要重設 → 抽成可重呼叫）
  // --list-header-sticky-top 由 lists.css `.list-header` sticky 規則讀；ResizeObserver 跟 filter-bar 高度變化同步。
  // 非 sticky bar（admission 手機 / 矮橫向 static bar）不設 → CSS fallback 沿用。
  const filterBar = /** @type {HTMLElement | null} */ (panelSelector
    ? document.querySelector(`${panelSelector} .activities-filter-bar`)
    : container.closest('.activities-panel')?.querySelector('.activities-filter-bar'));
  const filterBarSticky = !!filterBar && getComputedStyle(filterBar).position === 'sticky';
  // activities／admission 直向手機（user 2026-10-28：nav／tab 移到畫面底、filter bar 回 flow、header 白底拿掉）：
  // 開啟的 title／年份釘 --mobile-content-top（108＝內容頂＝blocker，user 2026-11-05）。alumni 等其他 loadListInto 頁不套
  const portraitPin = !filterBarSticky && SCCDHelpers.isMobileLayout()
    && !!container.closest('#activities-content-section, #admission-content-section');
  // 橫向手機（user 2026-11-05）也釘同一條線，但年份在左欄（landscape.css）不佔 title 上方 → title 直接釘 token、不加年份高。
  // iPad 直拿同理（年份在左欄 80／admission 左 gutter）：原本照直向加年份高＝title 釘 164、遮擋帶只到 108，
  // 中間那 56 露出上一筆／捲過的內容（user 2026-11-11「打開時看得到上面那筆」「title sticky 有 bug」）→ 只有直向手機（年份疊在清單上方）才加
  const yearAbove = SCCDHelpers.isPortraitPhone();
  const stickyActive = window.innerWidth >= 768 || filterBarSticky || portraitPin;
  // 六輪 2-D：bar 量測快取。buildOneBatch 每批呼叫 updateStickyTop，若每次都讀 filterBar.offsetHeight＝
  //   剛被批次弄髒的 DOM 上 forced recalc（profiler self 8s）。bar 高只在「bar 自己 resize」時變（bar-hidden/
  //   搜尋收合/viewport），由下方 ResizeObserver 專責失效重量；批次只改 list DOM、bar 高不變 → 用快取零讀取。
  let _barH = -1, _barTop = 0, _refreshTid = 0, _yearH = 0, _yearPad = 0, _mobileTop = -1;
  const measureBar = () => { _barH = filterBar ? filterBar.offsetHeight : 0; _barTop = filterBar ? (parseFloat(getComputedStyle(filterBar).top) || 0) : 0; };
  const updateStickyTop = () => {
    if (!stickyActive) return;
    if (_barH < 0) measureBar();
    let top, yearTop;
    if (portraitPin) {
      // 直向：年份釘 token、開啟的 title 釘年份正下方＝token＋年份高（user 2026-11-05「在年份之下打開、不要蓋到年份」）。
      // title 寫 px（getListStickyTop parseFloat 要讀得到）；量一次（結構固定），首批還沒年份／無年份組＝0、下批補量
      if (_mobileTop < 0) _mobileTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--mobile-content-top')) || 0;
      if (yearAbove && !_yearH) {
        const yl = /** @type {HTMLElement | null} */ (container.querySelector('.list-year-label'));
        _yearH = yl?.offsetHeight || 0;
        _yearPad = yl ? parseFloat(getComputedStyle(yl).paddingTop) || 0 : 0;
      }
      // 直向手機：年份的「字」對齊 token（同 curriculum 必修／選修標籤，user 2026-11-16）＝盒頂上移自己的 pt，那截底色疊在 blocker 下
      yearTop = yearAbove ? `${_mobileTop - _yearPad}px` : 'var(--mobile-content-top)';
      top = `${_mobileTop + (yearAbove ? _yearH - _yearPad : 0)}px`;
    } else {
      top = yearTop = `${filterBar ? _barTop + _barH - 1 : _barTop}px`;
    }
    container.style.setProperty('--list-header-sticky-top', top);
    // 直向連非 toggle 年份（summer-camp）一起寫 inline：它的 sticky 規則讀 --list-header-sticky-top、特異度又贏直向段
    if (showYearToggle || portraitPin) container.querySelectorAll(portraitPin ? '.list-year-label' : '.list-year-toggle').forEach((/** @type {any} */ el) => { el.style.top = yearTop; });
    // 九輪 Part 4：pin-IO 重建改 trailing debounce——bar 收合 0.3s transition 讓 RO 每幀 fire，每次 refresh 都重建
    //   pin-IO（getListStickyTop 讀 computed）＝髒 DOM forced recalc（4x 實測 getPropertyValue self 1.5s）。var／
    //   year-toggle top 仍每幀純寫跟 bar 平滑走；pin-IO 等值穩定、DOM 乾淨才一次重建（08-16「保留 is-pinned」續章）。
    clearTimeout(_refreshTid);
    _refreshTid = setTimeout(() => refreshStickyPinObservers(container), 150);
  };
  const installStickyObserver = () => {
    updateStickyTop();
    if (filterBar && stickyActive && typeof ResizeObserver !== 'undefined') {
      // 九輪 Part 4：RO 回呼零讀取——直接取 entry.borderBoxSize（免 measureBar 的 offsetHeight forced layout，
      //   bar-hidden transition 每幀 fire 才不砸動畫窗）；極舊瀏覽器無 borderBoxSize 才 fallback measureBar。
      new ResizeObserver((entries) => {
        const bs = entries[entries.length - 1]?.borderBoxSize?.[0];
        if (bs) _barH = bs.blockSize; else measureBar();
        updateStickyTop();
      }).observe(filterBar);
      // _barTop（computed top）只跟 viewport 變 → window resize 失效重讀（_barH=-1 → 下次 updateStickyTop 走 measureBar 全量）
      const onResize = () => { _barH = -1; updateStickyTop(); };
      window.addEventListener('resize', onResize);
      registerPageCleanup(() => { window.removeEventListener('resize', onResize); clearTimeout(_refreshTid); });
    }
  };

  // 灰白交叉斑馬紋：全列「連續」計數（跨年份組）→ 偶數索引套淺灰。純 CSS nth-child 在各 .list-year-items 內重算
  // 無法跨組，故 JS 全域標記；lazy 用 container._zebraIdx 連續計數讓捲入批次接續正確深淺。
  const setZebra = (el) => { el.classList.toggle('list-item-zebra', (container._zebraIdx || 0) % 2 === 0); container._zebraIdx = (container._zebraIdx || 0) + 1; };

  const LAZY_THRESHOLD = 24, FIRST_BATCH = 15, LAZY_BATCH = 10;
  const totalItemCount = filteredData.reduce((n, g) => n + g.items.length, 0);
  const useLazy = lazy && !hideYearHeader && totalItemCount > LAZY_THRESHOLD && typeof IntersectionObserver !== 'undefined';

  if (!useLazy) {
    // 一次建完（原路徑：alumni/admission/小清單）→ ref 全部先解（清單小、無妨）
    await resolveRefsFor(allItemsFlat);
    filteredData.forEach((yearGroup, index) => {
      const itemsEl = openYearGroup(yearGroup, index);
      itemsEl.insertAdjacentHTML('beforeend',
        gateImgs(yearGroup.items.map((item, itemIdx) => buildItemHtml(item, itemIdx, yearGroup.items.length)).join('')));
    });
    installStickyObserver();
    container.querySelectorAll('.list-item').forEach((el, i) => el.classList.toggle('list-item-zebra', i % 2 === 0));
    bindFlagCycles(container);
    return bindInteractions(container, { autoReveal });
  }

  // ── lazy 路徑：只建第一批，其餘靠尾端 sentinel 的 IntersectionObserver 捲近才續建 ──
  // 每次切換/reveal/exit 的工作量恆定在「已渲染的那批」而非整份(exhibitions 535 row) → 切換不再正比 row 數。
  const scroller = /** @type {HTMLElement | null} */ (container.closest('.inner-scroll-scroll-col'));
  const flat = filteredData.flatMap((yg, index) =>
    yg.items.map((item, itemIdx) => ({ item, itemIdx, total: yg.items.length, yg, index })));
  const openYears = new Map();
  container._zebraIdx = 0;
  const myGen = /** @type {any} */ (container)._listGen;   // 本輪 render 的世代（見 innerHTML='' 處註解）
  let cursor = 0;

  // 尾端 sentinel（1px、永不隱藏）：新年份組一律插在它之前，它恆在最底 → IO 觀察它，避開「第一批被 reveal
  // 的 yPercent 藏起、觀察 .list-item 量不到、單次 fire 不續建」等問題。
  const sentinel = document.createElement('div');
  sentinel.setAttribute('aria-hidden', 'true');
  sentinel.style.cssText = 'height:1px;width:100%;flex:0 0 auto;';
  container.appendChild(sentinel);

  const renderBatch = (count) => {
    const newItems = [];
    const end = Math.min(cursor + count, flat.length);
    for (; cursor < end; cursor++) {
      const e = flat[cursor];
      let itemsEl = openYears.get(e.index);
      if (!itemsEl) { itemsEl = openYearGroup(e.yg, e.index, sentinel); openYears.set(e.index, itemsEl); }
      itemsEl.insertAdjacentHTML('beforeend', gateImgs(buildItemHtml(e.item, e.itemIdx, e.total)));
      const newItem = /** @type {HTMLElement | null} */ (itemsEl.lastElementChild);
      if (newItem) { setZebra(newItem); newItems.push(newItem); }
    }
    return newItems;
  };

  // 先解「首批」的 ref → 建首批 → 其餘 ref 背景解（P1-5 後 resolveRef 同步純填 label、即時；保留分批結構與 render 呼叫相容）。
  await resolveRefsFor(flat.slice(0, FIRST_BATCH).map(e => e.item));
  renderBatch(FIRST_BATCH);
  installStickyObserver();
  bindFlagCycles(container);
  const ret = bindInteractions(container, { autoReveal, deferBinds: true });
  if (cursor < flat.length) resolveRefsFor(flat.slice(FIRST_BATCH).map(e => e.item)).catch(() => {});

  if (cursor < flat.length) {
    let io = /** @type {IntersectionObserver | null} */ (null);
    // reveal-IO（捲入的 row 進到 scroller viewport 才 clip-reveal 進場，非一載入就直接現）：
    // batch 在 sentinel 提前 600px 就建好但先藏，捲到才逐 item 揭 → 有「scroll in view 的進場動畫」。
    const revealIo = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver((entries) => {
      const hits = entries.filter(e => e.isIntersecting).map(e => /** @type {HTMLElement} */ (e.target));
      // cv:auto（09-10）：IO fire 當幀 item 可能才剛脫離 skipped＝隱藏態從未 commit → 同幀改樣式
      // CSS transition 不啟動（zebra 底色與 rows 全 snap，user「灰卡 title 不做進場動畫」；GSAP 路徑
      // 逐幀寫 inline 不受影響）。先 inline visible＋單次 reflow 讓隱藏態 commit 才動畫；
      // 動畫完（rows onDone / 無 rows fallback）清掉還原 auto——item 已在視窗內、清掉不影響進行中 transition。
      // 同批進場的列先全寫再讀一次（逐列寫讀＝逐列整頁重排，user 2026-10-29「捲動卡」）
      if (typeof gsap !== 'undefined' && hits.length) {
        hits.forEach(it => { it.style.contentVisibility = 'visible'; });
        void hits[0].offsetHeight;
      }
      hits.forEach(it => {
        revealIo.unobserve(it);
        const rows = [...it.querySelectorAll('.list-reveal-row')];
        if (typeof gsap !== 'undefined') {
          // 斑馬底色（由下往上揭）與文字同拍同時長進場（user 2026-10-21）；遮罩在 buildOneBatch 蓋好、IO 隔幀才 fire＝起點已 commit
          uncoverZebra(it, MOTION.MIN);
          if (rows.length) { revealRows(rows, { dur: MOTION.MIN, stagger: 0.12, onDone: () => { it.style.contentVisibility = ''; it.removeAttribute('data-pre-reveal'); } }); return; }  // Part 1：CSS transition
        }
        it.style.contentVisibility = '';
        it.removeAttribute('data-pre-reveal');
      });
    }, { root: scroller || null, rootMargin: '0px 0px -8% 0px' }) : null;
    if (revealIo) registerPageCleanup(() => revealIo.disconnect());
    // 一批建構（renderBatch + 補綁 + 藏新 row + revealIo.observe + sticky/accordion 重跑）＝捲動 fill 與 idle 背景補建共用同一條，
    // 確保 idle 建的也「先藏、進視窗才 reveal」＝視覺與捲動建的零差異（3-2）。
    const buildOneBatch = () => {
      const newItems = renderBatch(LAZY_BATCH);
      bindInteractions(container, { autoReveal: false, incremental: true });   // 逐批補綁互動 + wrap 新 row
      // deep-link 導航中（_bornShown，見 _lazyRenderAll）：建的 item 一律出生即顯示、不掛 reveal-IO——
      // 降落捲動掃過時逐個播 clip-reveal 又慢又亂（user 2026-09-10「前面 99 個快速帶過」）；settle 後旗標清除、
      // 之後 lazy 建的恢復捲入 reveal。
      if (/** @type {any} */ (container)._bornShown) {
        newItems.forEach(it => it.removeAttribute('data-pre-reveal'));
        updateStickyTop();
        if (typeof onLazyBatch === 'function') onLazyBatch();
        return;
      }
      // 捲入 row 先藏(setupClipReveal 尊重 reduce-motion)，交給 reveal-IO 進視窗才 clip-reveal；無 IO fallback 直接現
      newItems.forEach(it => {
        const bRows = [...it.querySelectorAll('.list-reveal-row')];
        setupClipReveal(bRows, { hide: false });  // Part 1：只 wrap 遮罩
        hideRows(bRows, false);                    // CSS 藏（reveal-IO 進視窗才 revealRows）
        const anim = revealIo && typeof gsap !== 'undefined' && !prefersReducedMotion();
        const fromTop = anim && flipTitleRows(it);  // 標題＋副標逐筆隨機上下（同切換路徑 setupAdmissionReveal）
        // ⚠️斑馬底色也要一起藏：否則「文字藏起但底色塊還在」→ 退場/切換時殘留色塊(user 2026-08-31)
        if (anim && it.classList.contains('list-item-zebra')) coverZebra(it, fromTop);
        if (revealIo) revealIo.observe(it); else it.removeAttribute('data-pre-reveal');
      });
      updateStickyTop();                                                        // 新年份組的 sticky top
      if (typeof onLazyBatch === 'function') onLazyBatch();                     // 重跑 accordion / year-toggle init（idempotent）
    };
    // sentinel 進到 scroller viewport 下緣 +600px 內就補下一批，並 loop 補到「餘量 >600px」或全部建完
    //（單次 IO fire 只補一批，內容仍短時 sentinel 還在框內卻不會再 fire → 用 loop 一次補足視窗餘量）。
    let fillDeferred = false;
    ensureScrollTsHook();   // fill 的捲動讓路要吃 _lastUserScrollTs（document capture，涵蓋 window 與 inner-scroll box）
    const fill = (retries = 0) => {
      if (!container.isConnected || /** @type {any} */ (container)._listGen !== myGen) return;
      // 九輪 Part 2：開合動畫中讓路（idleBuild 已有同 gate、fill 漏了——align 捲動把 sentinel 拉進 600px 邊界就同步連建 2 批
      //   685ms 砸動畫窗）。spacer 已撐住捲動空間＝晚建不跳版；建出的 item 仍 born-hidden + reveal-IO 進場（非 pop）。
      //   ⚠️不 gate 切換窗（__sccdActSwitchBusyUntil）：切入新 section 首屏不足時 fill 必須立刻補＝正確性。
      if (isAccordionBusy()) {
        if (!fillDeferred) { fillDeferred = true; setTimeout(() => { fillDeferred = false; fill(); }, 300); }
        return;
      }
      // 2026-09-10：捲動中也讓路（同 idleBuild 精神）——deep-link 平滑捲動/box 對齊時 sentinel 進 600px 邊界，
      // 同步連建批次砸捲動幀（phase-trace 捲動段 267~422ms 幀）。spacer 已撐住捲距＝晚 300ms 建不跳版、
      // born-hidden+reveal-IO 進場不變；停手 300ms 內補建。
      if (performance.now() - _lastUserScrollTs < 400) {
        if (!fillDeferred) { fillDeferred = true; setTimeout(() => { fillDeferred = false; fill(); }, 300); }
        return;
      }
      const vb = scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight;
      // vb<=0：panel 剛 display:none→顯示、版面還沒 flush（IO 可能早於 layout fire）→ 下一幀重試幾次，
      // 避免「切回已載入的 panel、內容剛好填滿視窗沒得捲」時初次 fill 撲空、之後不再補。仍隱藏就放棄（IO 之後會再 fire）。
      if (vb <= 0) { if (retries < 3) requestAnimationFrame(() => fill(retries + 1)); return; }
      let guard = 0;
      while (cursor < flat.length && guard++ < 60) {
        buildOneBatch();
        if (sentinel.getBoundingClientRect().top > vb + 600) break;              // 視窗下緣已有 >600px 緩衝 → 停
      }
      if (cursor >= flat.length && io) { io.disconnect(); sentinel.remove(); }
    };
    io = new IntersectionObserver((entries) => {
      if (!container.isConnected) { io.disconnect(); return; }
      if (entries.some(e => e.isIntersecting)) fill();
    }, { root: scroller || null, rootMargin: '600px 0px' });
    io.observe(sentinel);
    registerPageCleanup(() => io && io.disconnect());

    // deep-link（navigateToItem）需要目標 item 已在 DOM：暴露「立即全建剩餘」給它呼叫（否則只在首批的目標找不到）。
    // deep-link 是刻意的單一導航（首頁浮卡跳指定活動）→ 該次全建可接受；一般切換仍走 lazy。
    container.dataset.lazyList = '1';
    // 還有沒建的批次＝還沒到真的底（捲完接下一段要等它，見 activities-section-switch goStep）；換代後舊 closure 一律 false
    /** @type {any} */ (container)._lazyPending = () => /** @type {any} */ (container)._listGen === myGen && cursor < flat.length;
    // 八輪 Part 3：有 targetDomId（deep-link）走「分幀建到目標」＝不管目標多深都零大 task（每幀 ~8ms budget 建 1~2 批、
    //   rAF 續跑，建到目標或全建完 resolve）；無參數（search / ensureFullyRendered）維持同步全建＝語意不變。
    //   ⚠️ 沒建完就找到目標時 io/idle 不拆，餘量照常背景續建（只有 cursor>=flat.length 才 disconnect）。
    container._lazyRenderAll = (targetDomId = null) => {
      // 同目標並行呼叫共用一份 promise（deep-link init 於 hero 期間先起跑、navigateToItem 再呼叫時直接接手）
      if (targetDomId && /** @type {any} */ (container)._lazyBuildPromise && /** @type {any} */ (container)._lazyBuildTarget === targetDomId) {
        return /** @type {any} */ (container)._lazyBuildPromise;
      }
      // deep-link 導航窗口：此後（含 fill/idle 路徑）建的 item 出生即顯示、跳過捲入 reveal（buildOneBatch 分支），
      // 免得降落捲動掃過時逐個播進場動畫。settle（_listWorkGate）後清旗標恢復正常 lazy reveal。
      if (targetDomId) {
        /** @type {any} */ (container)._bornShown = true;
        const clearBornShown = () => {
          /** @type {any} */ (container)._bornShown = false;
          // 窗口內跳過的 row 遮罩（exit/reveal 剪裁用）一次批量補包：pass-1 全讀＝單次 recalc（vs 逐批 44 次）
          if (container.isConnected && typeof gsap !== 'undefined') {
            // 補包會讓上方每列矮幾 px（box 設 overflow-anchor:none、瀏覽器不補償）→ 已對齊 pin 線的展開項整段上移、
            // 內容頂被釘住的 title 蓋掉（user 2026-10-03）。手動錨定：包前後量展開項位移、box 補回同量。
            const openItem = scroller && container.querySelector('.list-header.active')?.closest('.list-item');
            const before = openItem ? openItem.getBoundingClientRect().top : 0;
            setupClipReveal([...container.querySelectorAll('.list-reveal-row:not([data-clip-wrapped])')], { hide: false });
            const drift = openItem ? openItem.getBoundingClientRect().top - before : 0;
            if (drift) { markProgrammaticScroll(1000); scroller.scrollTop += drift; }  // 補捲不算使用者上捲（不叫回 search bar）
          }
        };
        _listWorkGate ? _listWorkGate.then(clearBornShown) : setTimeout(clearBornShown, 5000);
      }
      const buildOne = () => {
        // targeted（hero 期間並行建）批量縮小 10→4：insert＋style recalc 隨 DOM 變大、批 10 尖峰 150~400ms
        // 仍會戳 hero 動畫；批 4 攤平尖峰、總量不變（sync 全建路徑維持 10）。
        const ni = renderBatch(targetDomId ? 4 : LAZY_BATCH);
        // deferBinds：建批只做 render，互動綁定交分幀 timer＋settle gate（每批同步綁 ~150-250ms＝deep-link 建到
        // 目標時 hero 期間連續長幀、捲動被推遲 3s+，phase-trace 2026-09-10 實測）
        bindInteractions(container, { autoReveal: false, incremental: true, deferBinds: true });
        ni.forEach(it => it.removeAttribute('data-pre-reveal'));
      };
      const finish = () => {
        updateStickyTop();
        if (typeof onLazyBatch === 'function') onLazyBatch();
        if (cursor >= flat.length && io) io.disconnect();
      };
      if (!targetDomId) {   // search／ensureFullyRendered：同步全建（語意不變）
        while (cursor < flat.length && container.isConnected && /** @type {any} */ (container)._listGen === myGen) buildOne();
        finish();
        return Promise.resolve(true);
      }
      const p = new Promise(resolve => {   // deep-link：分幀建到目標＋目標後再建 ~10 項（落點下方視窗不留白）
        // 原本命中目標即 return（最多多 3 項批餘）→ 落地時目標下方空蕩、highlight dim 沒東西可 dim
        //（user 2026-09-11「其他的 list 還沒 load 完」；fill/idleBuild 都被捲動 gate 壓著不會及時補）。
        // stopAt＝命中當時 cursor+10（批進位、實得 10~13 項＝約一個視窗）；同一條 8ms 預算 rAF loop 續建，
        // 多 1~3 幀、resolve 最多晚 ~50ms；窗口項走 buildOne＝出生即可見（data-pre-reveal 已剝、_bornShown 仍真）。
        let stopAt = Infinity;
        const step = () => {
          if (!container.isConnected || /** @type {any} */ (container)._listGen !== myGen) { resolve(false); return; }
          const budget = performance.now() + 8;
          while (cursor < flat.length && performance.now() < budget) {
            buildOne();
            if (stopAt === Infinity) {
              const targetEl = document.getElementById(targetDomId);
              if (targetEl) {
                // 目標 item 自己的 rows 立刻包遮罩（單 item＝一次 recalc，不吃 bornShown 跳過）：lectures 副標
                // 收合的 CSS 目標是 `.clip-reveal-wrapper:has(.list-subtitles)`，沒包＝selector 不匹配 → 開啟時
                // 副標收不掉、等 settle 批補時才無動畫瞬收（user 2026-09-10「deep link 也要副標收起動畫」）。
                if (typeof gsap !== 'undefined') setupClipReveal([...targetEl.querySelectorAll('.list-reveal-row:not([data-clip-wrapped])')], { hide: false });
                stopAt = Math.min(cursor + 10, flat.length);
              }
            }
            if (cursor >= stopAt) { finish(); resolve(true); return; }
          }
          if (cursor >= flat.length) { finish(); resolve(true); return; }
          requestAnimationFrame(step);
        };
        step();
      });
      /** @type {any} */ (container)._lazyBuildPromise = p;
      /** @type {any} */ (container)._lazyBuildTarget = targetDomId;
      return p;
    };

    // 3-2：首批 reveal 後閒置分批把剩餘全建 → search 首鍵多數已全建＝零凍結、deep-link 免同步全建。
    // 每 idle slot 只建「一批」（含 setupClipReveal first-touch computed read，多批一 slot 會卡）；走 buildOneBatch＝
    // 與捲動建的同一條（先藏、進視窗才 reveal），視覺零差異。panel 隱藏時暫停、下個 slot 續（週期重試、不掛 MutationObserver）。
    // ⚠️ 帶 timeout：activities 頁常駐動畫（marquee/flag cycle）讓瀏覽器幾乎無真正 idle → 純 requestIdleCallback 會餓死。
    //   四輪 Part 2：timeout 500→2000＝讓路優先（全建慢十幾秒無妨，search 前有 ensureFullyRendered 兜底），
    //   background 補建不再每 ~2s 撞進使用者捲動/hover 窗口凍一下（user 實機回報「往下捲卡頓」的主因）。
    const ric = window.requestIdleCallback ? (fn) => window.requestIdleCallback(fn, { timeout: 2000 }) : (fn) => setTimeout(fn, 300);
    // 互動讓路：記最後捲動時間，idleBuild 開頭若「剛捲過（<400ms）」就延後，不跟捲動搶主執行緒。
    let lastScrollTs = 0;
    if (scroller) {
      const onScrollTs = () => { lastScrollTs = performance.now(); };
      scroller.addEventListener('scroll', onScrollTs, { passive: true });
      registerPageCleanup(() => scroller.removeEventListener('scroll', onScrollTs));
    }
    let idleHandle = /** @type {any} */ (0);
    const idleBuild = () => {
      if (!container.isConnected || /** @type {any} */ (container)._listGen !== myGen) return;        // 離頁停／revalidate 換代停
      if (cursor >= flat.length) { if (io) { io.disconnect(); sentinel.remove(); } return; }  // 全建完 → 收尾（同 fill）
      if (container.offsetParent === null) { idleHandle = setTimeout(idleBuild, 400); return; }  // panel 隱藏 → 稍後重試
      if (performance.now() - lastScrollTs < 400) { idleHandle = setTimeout(idleBuild, 450); return; }  // Part 2：捲動中讓路，等停手再建
      if (isAccordionBusy()) { idleHandle = setTimeout(idleBuild, 450); return; }  // 六輪 2-A：開合動畫中讓路（等序列完再補建）
      if (performance.now() < (/** @type {any} */ (window).__sccdActSwitchBusyUntil || 0)) { idleHandle = setTimeout(idleBuild, 450); return; }  // 八輪 1-A：分頁切換中讓路（重活不疊進切換窗）
      buildOneBatch();
      idleHandle = ric(idleBuild);
    };
    // 延 ~2s 起跑（比照 1600ms defer 精神，不跟切換/進場動畫窗口搶主執行緒）
    idleHandle = setTimeout(idleBuild, 2000);
    registerPageCleanup(() => { clearTimeout(idleHandle); if (typeof window.cancelIdleCallback === 'function') { try { window.cancelIdleCallback(idleHandle); } catch (_) {} } });
  }
  return ret;
}

// ── Flag cycle: 多 country code 每 5s 切換 fi-XX class ──────────────────
// 對 `[data-flag-cycle="tw,jp,kr"]` 的 <span> 每 5s 切到下一個 country code
// 同個 container 反覆 init 安全（重綁前先 clear 舊 interval id）
const _FLAG_CYCLE_INTERVAL_MS = 5000;

// 換國旗 fi-XX class（移除所有舊 fi-、加新）
function setFlagClass(el, code) {
  [...el.classList].filter(c => c.startsWith('fi-')).forEach(c => el.classList.remove(c));
  el.classList.add('fi-' + code);
}
// 國旗切換＝真 clip-reveal（user 2026-09-03：位移＋遮罩，取代原 clip-path inset 原地擦除）：
// 舊旗「滑出」遮罩 → 換 class → 新旗「滑入」；方向四向隨機、出與入各自重抽（user 2026-11-21 全站四向）。
// 遮罩＝bindFlagCycles 包的 .flag-cycle-mask（overflow:clip 兩軸都裁、inline-flex 貼身尺寸）。無 gsap fallback 直接換。
function clipRevealFlag(el, code) {
  if (typeof gsap === 'undefined') { setFlagClass(el, code); return; }
  gsap.killTweensOf(el);
  gsap.to(el, {
    ...revealHidden(), duration: 0.18, ease: EASE.exitSoft,
    onComplete: () => {
      setFlagClass(el, code);
      gsap.fromTo(el, revealHidden(),
        { xPercent: 0, yPercent: 0, duration: DUR.micro, ease: EASE.enter, clearProps: 'transform' });
    },
  });
}
function bindFlagCycles(container) {
  if (!container) return;
  const flags = container.querySelectorAll('[data-flag-cycle]');
  flags.forEach(el => {
    if (el._sccdFlagCycleId) {
      clearInterval(el._sccdFlagCycleId);
      el._sccdFlagCycleId = null;
    }
    const codes = (el.dataset.flagCycle || '').split(',').map(s => s.trim()).filter(Boolean);
    if (codes.length < 2) return;
    // 真 clip-reveal 的遮罩：包一層貼身 inline-flex + overflow:clip，滑出/滑入的畫外部分被裁掉。
    // inline-flex 尺寸＝旗子本身（1.5em×1em），外層 flex row 的 gap/對齊不變；重綁 idempotent。
    if (!el.parentElement?.classList.contains('flag-cycle-mask')) {
      const mask = document.createElement('span');
      mask.className = 'flag-cycle-mask';
      mask.style.cssText = 'display:inline-flex;overflow:clip;';
      el.parentNode?.insertBefore(mask, el);
      mask.appendChild(el);
    }
    let idx = 0;
    const intervalId = setInterval(() => {
      if (SCCDHelpers.motionPaused) return;   // 全站暫停動畫：國旗不輪播
      idx = (idx + 1) % codes.length;
      clipRevealFlag(el, codes[idx]);
    }, _FLAG_CYCLE_INTERVAL_MS);
    el._sccdFlagCycleId = intervalId;
    registerPageCleanup(() => {
      clearInterval(intervalId);
      el._sccdFlagCycleId = null;
    });
  });
}

// ── Workshop / Students Present / Summer Camp ─────────────────────────────────

export async function loadWorkshopsInto(jsonFile, containerId = null, options = {}) {
  // containerId 為 null 時 fallback 到舊頁面容器（非 activities 分頁用）
  const id = containerId || (() => {
    const el = document.querySelector('.bg-white .site-container');
    if (el && !el.id) el.id = '__ws_fallback__';
    return el?.id || null;
  })();
  if (!id) return;
  // 自動推 endpoint：'/data/workshops.json' → 'activities-workshop'
  //                  '/data/students-present.json' → 'activities-students-present'
  const epMap = {
    '/data/workshops.json': 'activities-workshop',
    '/data/students-present.json': 'activities-students-present',
  };
  const endpoint = options.endpoint || epMap[jsonFile];
  const data = endpoint ? await fetchActEndpoint(endpoint) : undefined;
  return loadListInto(id, jsonFile, {
    showSubtitle: true,
    introField: 'intro',
    showAlumniIcon: false,
    // user 定案：只要有標題就渲染（workshops / students-present 皆走此函式）
    allowNoMedia: true,
    ...(data ? { data } : {}),
    ...options,
  });
}

export async function loadSummerCampInto(containerId = null, options = {}) {
  const id = containerId || (() => {
    const el = document.querySelector('.bg-white .site-container');
    if (el && !el.id) el.id = '__sc_fallback__';
    return el?.id || null;
  })();
  if (!id) return;
  // Directus admission_summer_camp 為主 + 本地 fallback（轉成 year-grouped shape，見 summer-camp-source.js）
  const data = await loadSummerCamp();
  return loadListInto(id, '/data/summer-camp.json', {
    showYearToggle: false,
    // 後台海報/圖片暫未上傳（媒體導向 list 預設會把無 media 的項目濾掉）→ allowNoMedia 讓營隊
    // 即使沒海報也顯示（title/副標/日期/地點）；之後在 Directus 上傳 poster/images 會自動帶出。
    allowNoMedia: true,
    showSubtitle: true,   // 營隊副標（subtitleEn/Zh，如「全國高中生設計體驗營」）顯示在標題下，有才顯示
    data,
    ...options,
  });
}

// ── General Activities / Lectures / Industry wrappers ─────────────────────────

const _panelSelectorMap = {
  'exhibitions-list-special':   '#panel-exhibitions',
  'exhibitions-list-permanent': '#panel-exhibitions',
  'lectures-list':              '#panel-lectures',
  'industry-list':              '#panel-industry',
  'visits-list-outbound':       '#panel-visits',
  'visits-list-inbound':        '#panel-visits',
  'competitions-list':          '#panel-competitions',
  'conferences-list':           '#panel-conferences',
  'students-present-list':      '#panel-students-present',
};

// (url + categoryFilter) → host section（給 PDF cross-ref 用，dispatch 時排除自己）
// general-activities.json 4 個 category 共用同檔，必須配 categoryFilter / visitTypeFilter 區分
function deriveHostSection(url, categoryFilter, visitTypeFilter) {
  const urlMap = {
    '/data/workshops.json':              'workshop',
    '/data/industry.json':               'industry',
    '/data/lectures.json':               'lectures',
    '/data/students-present.json':       'students-present',
    '/data/summer-camp.json':            'summer-camp',
    '/data/permanent-exhibitions.json':  'exhibitions',
  };
  if (urlMap[url]) return urlMap[url];
  if (url === '/data/general-activities.json') {
    if (categoryFilter) return categoryFilter; // exhibitions / competitions / conferences
    if (visitTypeFilter) return 'visits';
  }
  return null;
}

// 共用 fetch wrapper：endpoint → Directus（activities-source，含 M2A ref remap；失敗走 last-known-good）。
// endpoint 名是各 loader 傳的舊式名（連字號單數），對應到實際 Directus collection（底線複數）見下表。
// stamp：dedicated collection 沒有 category/visitType/exhibitionType 欄，補上讓 loadListInto 的子類型 filter 過得了。
// permanent 展演（activities_exhibitions_permanent + _permanent_events）是 parent/child 巢狀 shape，
//   跟扁平 list 不同，尚未接（loadExhibitionsInto permanent 分支仍走本地）；degree-show 同理走自己的 loader。
const ACT_DIRECTUS_MAP = {
  'activities-competition':      { collection: 'activities_competitions', category: 'competitions' },
  'activities-industry':         { collection: 'activities_industry', sortByDate: true },  // press 式單一 year+monthDay，前台依日期排序
  'activities-workshop':         { collection: 'activities_workshops' },
  'activities-lecture':          { collection: 'activities_lectures' },
  'activities-students-present': { collection: 'activities_students_present' },
  'activities-conference':       { collection: 'activities_conferences', category: 'conferences' },
  'activities-exhibition-special': { collection: 'activities_exhibitions_special', category: 'exhibitions', stamp: { exhibitionType: 'special' } },
  'activities-visit-outbound':   { collection: 'activities_visits_outbound', category: 'visits', stamp: { visitType: 'outbound' } },
  'activities-visit-inbound':    { collection: 'activities_visits_inbound', category: 'visits', stamp: { visitType: 'inbound' } },
};
async function fetchActEndpoint(endpoint) {
  const m = ACT_DIRECTUS_MAP[endpoint];
  if (m) return loadActivityCollection(m.collection, { category: m.category, stamp: m.stamp, sortByDate: m.sortByDate });
  // Directus-only：全部 endpoint 都應在 ACT_DIRECTUS_MAP，走到這裡＝打錯 endpoint 名（programming error），別靜默吃本地假資料
  throw new Error(`[activities] unknown endpoint: ${endpoint}`);
}

export async function loadGeneralActivitiesInto(containerId, categoryFilter = null, url = '/data/general-activities.json', options = {}) {
  const isIndustry = containerId === 'industry-list';
  const isLectures = containerId === 'lectures-list';
  // categoryFilter (competitions / conferences) → 對應 endpoint
  // endpoint 拆 CPT 後 endpoint 已 filter，前端 categoryFilter 變 noop（保留兼容性）
  const catEpMap = {
    'competitions': 'activities-competition',
    'conferences': 'activities-conference',
  };
  const endpoint = options.endpoint || (categoryFilter ? catEpMap[categoryFilter] : null);
  const data = (endpoint && !options.data) ? await fetchActEndpoint(endpoint) : null;
  return loadListInto(containerId, url, {
    categoryFilter,
    // user 定案：activities 清單只要有標題就渲染，不因缺 media 被濾掉（後台可先填標題、媒體之後補）
    allowNoMedia:         true,
    showAlumniIcon:       true,
    showDate:             !isIndustry,
    showDescription:      !isLectures && !isIndustry,
    showLocation:         !isIndustry,
    showPoster:           !isIndustry,
    showReference:        true,
    // showSubtitle 走 loadListInto 預設 true（有填才渲染）；lectures 例外從 guests 派生副標
    subtitleFromGuests:   isLectures,
    showGuestAffiliation: !isIndustry,
    // industry 的 guest＝合作單位，也顯示其國家（user 2026-08-27：後台已在 guests 填 country）；
    // affiliation 仍關（單位名就是 guest 本身、無另外的 org 欄）
    showGuestCountry:     true,
    panelSelector:        _panelSelectorMap[containerId] || '#panel-exhibitions',
    ...(data ? { data } : {}),
    ...options,
  });
}

export async function loadLecturesInto(containerId, options = {}) {
  const data = await fetchActEndpoint('activities-lecture');
  return loadGeneralActivitiesInto(containerId, null, '/data/lectures.json', { ...options, data });
}

export async function loadIndustryInto(containerId, options = {}) {
  const data = await fetchActEndpoint('activities-industry');
  return loadGeneralActivitiesInto(containerId, null, '/data/industry.json', { ...options, data });
}

// 分別載入特設 / 常設到各自的 container
export async function loadExhibitionsInto(options = {}) {
  const [specialData, permanentData] = await Promise.all([
    fetchActEndpoint('activities-exhibition-special'),
    loadPermanentExhibitions(),
  ]);
  const fns = await Promise.all([
    loadListInto('exhibitions-list-special', '/data/general-activities.json', {
      categoryFilter: 'exhibitions',
      visitTypeFilter: 'special', visitTypeField: 'exhibitionType',
      // 後台可只填標題（媒體之後補）→ 沒圖也要渲染，別被媒體導向 filter 濾掉
      allowNoMedia: true,
      panelSelector: '#panel-exhibitions',
      data: specialData,
      ...options,
    }),
    // 常設展演（activities_exhibitions_permanent + _permanent_events 巢狀）→ loadPermanentExhibitions 攤成 albums shape。
    // dateFullWidth：permanent 的 date 是頻率說明（"Once per semester / 每學期舉辦一次"）非真實日期，
    //   要 full-width 顯示、不擠進 14ch date 欄、不 marquee（user 2026-06-05）。
    loadListInto('exhibitions-list-permanent', '/data/permanent-exhibitions.json', {
      hideYearHeader: true, dateFullWidth: true, showPoster: false,
      // 後台相簿圖片暫未上傳（媒體導向 list 預設濾掉無 media 項目）→ allowNoMedia 讓展演即使沒圖也顯示
      //（標題/頻率/description）；之後在 Directus 上傳 events.albumImages 會自動帶出相簿。
      allowNoMedia: true,
      panelSelector: '#panel-exhibitions',
      data: permanentData,
      ...options,
    }),
  ]);
  return () => {
    fns.forEach(fn => { if (fn) fn(); });
  };
}

// init 期（hero 進場動畫進行中）預抓預設分頁 exhibitions 的資料填 single-flight cache：原本整個
// switchToSection（含這兩支 fetch）都 defer 到 hero gate 之後才跑 → fetch 落在關鍵路徑（實測 hero 播完後
// 還要再等 ~1.1s fetch 才 render）。fetch 是網路 I/O、不搶 hero 主執行緒，並行安全 → hero 播完 render 直接命中快取。
// fire-and-forget：.catch 吞掉暫態 rejection（真正的錯誤由 loadExhibitionsInto await 快取時交 switchToSection try/catch 處理）。
export function prefetchExhibitionsData() {
  fetchActEndpoint('activities-exhibition-special').catch(() => {});
  loadPermanentExhibitions().catch(() => {});
}

// ── 畢業展子清單（展演 › 畢業展）：同一個清單 component（loadListInto）＋連結列變體 linkRow
//   （user 2026-10-21「不要另外一個程式做」、10-29「同一個 list component、針對 ds 做變體」）──
// 年份組／欄位對齊／斑馬／搜尋／sticky 年份／進場分組／列本體（標題字級・share・右側鈕）全跟特設、常設同一套；
// 變體＝整列連到詳情頁（不展開、不放 chevron）＋列上方封面。
// 封面「載好才滑入」的隨機四向（同 POSTER_SLIDE_DIRS／library COVER_SLIDE_DIRS 語彙）
const DS_COVER_DIRS = ['0%, 110%', '0%, -110%', '110%, 0%', '-110%, 0%'];
const dsQuery = (item) => new URLSearchParams({ year: item._year, ...(item.id ? { id: item.id } : {}) }).toString();
// 無封面（後台還沒傳）→ 灰底 placeholder，縮圖塊＋標題不空掉（user 2026-08-17）。有封面烙 pending translate，
//   wrapper 恆 overflow-hidden＝現成遮罩。eager：卡片是首屏內容（只有 3-5 張），lazy 會讓 wrapper 高 0、進場沒位移。
// 外層 pt-sm＋下方列的 py-sm＝原封面卡的 py-sm＋圖下 mb-sm（桌面 --dshow-thumb-h 固定量不變，cards.css）
const dsCoverHtml = (item) => `<div class="px-sm pt-sm"><div class="degree-show-img-wrapper overflow-hidden list-reveal-row">${item.coverImage
  ? `<img src="${item.coverImage}" alt="${item._year} 畢業展 Degree Show" loading="eager" class="degree-show-img w-full" data-pending-reveal="1" style="transform: translate(${DS_COVER_DIRS[(Math.random() * 4) | 0]})">`
  : `<div class="degree-show-img-placeholder" role="img" aria-label="${item._year} 畢業展 Degree Show"></div>`}</div></div>`;

export async function loadDegreeShowListInto(containerId, options = {}) {
  // Directus-only（degree-show-source：失敗 → last-known-good → throw）：往上拋給 activities 子清單切換的 catch 顯示錯誤態
  const data = await loadDegreeShow();
  const yearGroups = Object.entries(data)
    .sort(([a], [b]) => Number(b) - Number(a))
    .map(([year, entries]) => ({
      year,
      items: entries.map(e => ({ ...e, _year: year, searchExtra: year, _color: SCCDHelpers.getRandomAccentColor() })),
    }));
  await loadListInto(containerId, null, {
    data: yearGroups, allowNoMedia: true,
    panelSelector: '#panel-exhibitions', autoReveal: false,
    // degree-show-card-content＝下方整列 hover 上色＋themes 反色的掛點；accent＝hover／分享卡色
    linkRow: {
      href: (it) => `${SITE_BASE_PATHNAME}pages/degree-show-detail.html?${dsQuery(it)}`,   // 站內連結寫真實檔名（slug 由 router 換）
      shareUrl: (it) => publicUrl('degree-show-detail', '?' + dsQuery(it)),
      top: dsCoverHtml,
      className: 'degree-show-card-content',
      accent: (it) => it._color,
    },
    ...options,
  });
  const container = document.getElementById(containerId);
  if (!container) return;

  // 封面載好才滑入（同 activities poster）
  container.querySelectorAll('.degree-show-img[data-pending-reveal]').forEach(el => {
    const img = /** @type {HTMLImageElement} */ (el);
    const reveal = () => {
      if (!img.dataset.pendingReveal) return;
      delete img.dataset.pendingReveal;
      img.style.transition = 'transform var(--dur-slow) var(--ease-wipe)';
      img.style.transform = 'translate(0%, 0%)';
      const clr = (e) => {
        if (e.target !== img || e.propertyName !== 'transform') return;
        img.style.transition = ''; img.style.transform = '';
        img.removeEventListener('transitionend', clr);
      };
      img.addEventListener('transitionend', clr);
    };
    if (img.complete && img.naturalWidth) reveal();
    else img.addEventListener('load', reveal, { once: true });
  });

  // hover：accent 底色上整張卡（＝點擊區）。inline 才蓋得過 #activities-content-section scope 的斑馬灰
  if (SCCDHelpers.isDesktopLayout()) {
    container.querySelectorAll('.degree-show-card-content').forEach(el => {
      const card = /** @type {HTMLElement} */ (el);
      card.addEventListener('mouseenter', () => {
        // 每次 hover 重抽（user 2026-11-04）；header 同步＝分享卡（讀 .list-header accentHex）跟 hover 同色
        const c = SCCDHelpers.getRandomAccentColor(card.dataset.accentHex);
        card.dataset.accentHex = c;
        const h = /** @type {HTMLElement | null} */ (card.querySelector('.list-header'));
        if (h) h.dataset.accentHex = c;
        card.style.backgroundColor = c;
        SCCDHelpers.syncInlineBg(card);
      });
      card.addEventListener('mouseleave', () => { card.style.backgroundColor = ''; SCCDHelpers.syncInlineBg(card); });
    });
  }
}

// 其餘分頁的資料也在閒置時預暖 single-flight cache（exhibitions 已由上面預抓）：目前每個未點過的分頁
// 都「點下去才 fetch」，弱機 Directus 冷啟 ~200ms-1.1s 疊在切換動畫上＝「切換 load 一陣子」的主因。
// 預暖後 loadPanel 內的 fetchActEndpoint 直接命中快取、免等網路。item JSON 輕量（非圖片），
// 但弱機怕並發 → 序列逐支抓最溫和；離頁（#activities-content-section 消失）即停，不為看不到的頁浪費請求。
// ponytail: 序列 warm 省弱機；若 warm-up 太慢再提高並發。
const _WARM_ENDPOINTS = [
  'activities-competition',
  'activities-conference',
  'activities-lecture',
  'activities-industry',
  'activities-visit-outbound',
  'activities-visit-inbound',
  'activities-workshop',
  'activities-students-present',
];
export async function prefetchOtherActivitiesData() {
  for (const ep of _WARM_ENDPOINTS) {
    if (!document.getElementById('activities-content-section')) return;  // 已離頁 → 停
    await fetchActEndpoint(ep).catch(() => {});
  }
}

// 分別載入 outbound / inbound 到各自的 container
export async function loadVisitsInto(options = {}) {
  const [outboundData, inboundData] = await Promise.all([
    fetchActEndpoint('activities-visit-outbound'),
    fetchActEndpoint('activities-visit-inbound'),
  ]);
  const fns = await Promise.all([
    loadListInto('visits-list-outbound', '/data/general-activities.json', {
      categoryFilter: 'visits', visitTypeFilter: 'outbound',
      // 後台可只填標題（媒體之後補）→ 沒圖也要渲染
      allowNoMedia: true,
      panelSelector: '#panel-visits',
      data: outboundData,
      ...options,
    }),
    loadListInto('visits-list-inbound', '/data/general-activities.json', {
      categoryFilter: 'visits', visitTypeFilter: 'inbound',
      allowNoMedia: true,
      panelSelector: '#panel-visits',
      data: inboundData,
      ...options,
    }),
  ]);
  return () => {
    fns.forEach(fn => { if (fn) fn(); });
  };
}
