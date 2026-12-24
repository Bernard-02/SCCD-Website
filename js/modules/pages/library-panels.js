// @ts-nocheck — 1164 行 querySelector 密集，72 個 TS2339 全為 Element vs HTMLElement 子型別雜訊；
// 結構性問題（每個 .style/.dataset/.value access 都會報），逐處 cast 風險高於價值，整檔跳過
/**
 * Library Panels
 * 負責 Awards / Press / Files / Album 四個 panel 的資料載入、渲染、篩選邏輯
 */

import { applyMarqueeOverflow, bindMarqueeReturn, buildSyncedMarqueeTimeline, marqueeSpeed, playCssMarquee } from '../ui/marquee-overflow.js';
import { videoMediaFromUrl, grabHlsFrame, isSelfHostedVideo } from '../ui/video-player.js';
import { ensureFlagIconsCss } from '../ui/ensure-flag-icons.js';
import { countryName, withCountry } from '../../data/country-names.js';
import { DUR, EASE } from '../ui/motion.js';
import { prefersReducedMotion } from '../ui/reduce-motion.js';
import { coverZebra, uncoverZebra, clearZebraCover } from '../ui/list-row-reveal.js';
import { CMS_API_BASE, cdnUrl, fetchCmsJson } from '../../config/api.js';
import { pdfOpenUrl } from './pdf-url.js';
import { sitePath, SITE_BASE_PATHNAME } from '../ui/site-base.js';
import { registerPageCleanup } from '../ui/page-cleanup.js';
import { makeActivatable } from '../ui/a11y.js';
import { loadSummerCamp } from './summer-camp-source.js';
import { loadActivityCollection, loadGeneralActivitiesAlbum } from './activities-source.js';
import { loadDegreeShowAlbum } from './degree-show-source.js';
import { loadOthersAlbum } from './library-album-source.js';
import { renderPdfCover, holdPdfCoverRaster } from '../ui/pdf-cover.js';
import { loadUiLabels } from '../ui/ui-labels.js';
import { shortLibId } from './library-deeplink.js';
import { POOL_ORG_FIELDS, poolOrgs } from './guest-orgs.js';
import { readTabHash } from '../../config/slugs.js';
import { bindArrowSpin } from '../ui/arrow-spin.js';
import { ACCENT_TO_DEEP } from '../accordions/list-accordion.js';   // accent → 深一階（awards row open 用）
import { escapeHtml } from '../ui/escape-html.js';
import { navChipHidden, NAV_CHIP_SHOWN, CARD_SEQ, cardSeqStarts, clipRevealIconSwap, randomRevealDir, ensureIconClipWrap } from '../ui/scroll-animate.js';

// 文件分類 dropdown（後台 library_documents.docType）→ 顯示文字。fallback 用；實際文字優先讀 ui_labels（可後台改）
const DOCTYPE_FALLBACK = {
  books:         ['Books',               '書籍'],
  contributions: ['Contributions',       '收錄'],
  booklets:      ['Booklets & Leaflets', '冊頁'],
  other:         ['Other',               '其他'],
};

// ── 共用常數 ──────────────────────────────────────────────────────────────────

// 排序箭頭隨機角度（user 2026-09-10）：互動邏輯見 arrow-spin.js；四個 panel 的 sort 箭頭共用。
// 既有 click handler 只換 .sort-arrow 的 className，inline transform 不受影響。
function bindSortArrowSpin(btn) {
  const arrow = btn.querySelector('.sort-arrow');
  if (!arrow) return;
  arrow.style.transition = 'transform var(--dur-fast) ease';
  bindArrowSpin(btn, deg => { arrow.style.transform = `rotate(${deg}deg)`; });
}

// 排序方向 → 圖示：只顯時間 icon（桌面工具列＋手機），換 time_desc／time_asc＝clip-reveal 換圖
// （user 2026-11-16「切換成別的 icon 應該要有切換動畫」，撤 10-01 的直接換 class；同 filter 鈕）。
function setSortIcons(btn, latestFirst) {
  btn.querySelector('.sort-arrow').className = `icon ${latestFirst ? 'icon-arrow-down' : 'icon-arrow-up'} sort-arrow text-xs`;
  const time = btn.querySelector('.lib-sort-time');
  if (time) clipRevealIconSwap(time, `icon ${latestFirst ? 'icon-time-desc' : 'icon-time-asc'} lib-sort-time`);
}

const CAT_LABELS = {
  'degree-show':      'Degree Shows 畢業展',
  'exhibitions':      'Exhibitions 展演',
  'workshop':         'Workshops 工作營',
  'courses':          'Courses 課程',
  'lectures':         'Lectures 講座',
  'visits':           'Visits 參訪',
  'competitions':     'Competitions 競賽',
  'conferences':      'Forums 論壇',
  'students-present': 'Students Present 學生自主',
  'industry':         'Industry Partnerships 產學合作',
  'summer-camp':      'Camp 體驗營',
  'moment':           'Moment 日常',
  'others':           'Others 其他',
};

// CAT_LABELS 值＝「EN ZH」單串（EN 可含空格）→ 拆首個 CJK 字為界，給 ref chip 雙語兩行
function splitCatLabel(s) {
  const i = s.search(/[一-鿿]/);
  return i < 0 ? [s.trim(), ''] : [s.slice(0, i).trim(), s.slice(i).trim()];
}

// 分類顯示文字以後台 ui_labels（lib.cat.*）為準（可編輯、與篩選鈕同源），退 CAT_LABELS 硬編。
// 讓 album 卡片 tag ＋ ref chip 跟篩選鈕吃同一份文字 → 後台改 lib.cat.* 一列，三處同步（含 camp 加 s 等）。
// _catUiMap 由 initAlbumPanel 載入時填（loadUiLabels single-flight cache，快）；ref chip 於點擊時才用、屆時已填。
let _catUiMap = null;
// 各面板 init 完掛上的 re-init hook（showLibPanel 切 tab 時呼叫；原本掛 window._xxx，11-02 盤點只在本檔用→收成模組變數）
let _awardsMarqueeInit = null, _awardsResetAccordions = null, _awardsRerender = null, _awardsTickerStart = null;
// award 列進場播完（playAwardItem）→ 還沒量過 marquee 的補量（initAwardsPanel queueUnmeasured）
/** @type {((row: HTMLElement) => void) | null} */
let _awardsRowRevealed = null;
let _pressMarqueeInit = null, _filesMarqueeInit = null, _albumMarqueeInit = null;
function catLabelCombined(cat) {
  const row = _catUiMap && _catUiMap[`lib.cat.${cat}`];
  const combined = row ? [row.en, row.zh].filter(Boolean).join(' ') : '';
  return combined || CAT_LABELS[cat] || cat;
}
function catLabelParts(cat) {
  const row = _catUiMap && _catUiMap[`lib.cat.${cat}`];
  if (row && (row.en || row.zh)) return [row.en || '', row.zh || ''];
  return splitCatLabel(CAT_LABELS[cat] || '');
}

// album 卡片由某活動 collection 攤平而來（cat === activities section key；others＝library 自上傳、無來源活動）→
// 給 lightbox 一顆「回到來源」的 ref chip：
//   - degree-show：整屆內容（cover→回顧影片）→ href 直接回畢展 detail 頁（非 activities 清單，同 pdf-cross-ref 慣例）
//   - 其餘：section+itemId deep-link（itemId = 活動 Directus id ＝ activities 頁 `item-<id>` 錨點，見 activities-source mapRow；對不上時 navigateToItem 退回捲到 section）
function albumSourceRef(item) {
  if (!item || item.cat === 'others') return null;
  if (item.cat === 'degree-show') {
    return item.year == null ? null
      : { href: `${SITE_BASE_PATHNAME}pages/degree-show-detail.html?year=${item.year}`, labelEn: 'Degree Show', labelZh: '畢業展', titleEn: item.titleEn || '', titleZh: item.titleZh || '' };
  }
  if (!item.id || !CAT_LABELS[item.cat]) return null;
  const [labelEn, labelZh] = catLabelParts(item.cat);
  return { section: item.cat, itemId: item.id, labelEn, labelZh, titleEn: item.titleEn || '', titleZh: item.titleZh || '' };
}

// 斑馬紋依「當前可見順序」重排：篩選只 display:none 隱藏，靜態 build 的 rowIdx 交替會斷（連續同底色）→
// 依可見 DOM 順序重算（偶數位＝斑馬，同 build 慣例 rowIdx%2===0）。awards/press/album 三個可篩選斑馬清單共用。
function restripeZebra(listEl, itemSelector) {
  let z = 0;
  listEl.querySelectorAll(itemSelector).forEach(item => {
    if (item.style.display === 'none') return;
    item.classList.toggle('list-item-zebra', z++ % 2 === 0);
  });
}


// ── 共用 helpers ──────────────────────────────────────────────────────────────

/** 建立 / 取得 search-empty-state 元素，插在 listEl 之後，絕對置中於 list 容器（user 2026-06-22：原左上角→畫面中間）*/
function ensureEmptyState(listEl) {
  let el = /** @type {HTMLDivElement | null} */ (listEl.parentElement?.querySelector('.search-empty-state'));
  if (!el) {
    el = document.createElement('div');
    el.className = 'search-empty-state hidden';
    // absolute 置中於 scroll 容器（left/right:0 + text-align:center 水平、top:50%+translateY 垂直），不佔流不受 list 高度影響
    el.style.cssText = 'position:absolute; top:50%; left:0; right:0; transform:translateY(-50%); text-align:center;';
    el.innerHTML = '<p style="font-size: var(--font-size-xs); font-weight: var(--font-weight-bold);">No Result</p><p style="font-size: var(--font-size-xs); font-weight: var(--font-weight-bold);">無結果</p>';
    if (listEl.parentElement) listEl.parentElement.style.position = 'relative'; // 作為 absolute 置中基準
    listEl.insertAdjacentElement('afterend', el);
  }
  return el;
}

/** 依年份分組（維持原本順序，order 由呼叫端控制） */
function groupByYear(items) {
  const byYear = [];
  items.forEach(item => {
    const y = String(item.year);
    let group = byYear.find(g => g.year === y);
    if (!group) { group = { year: y, items: [] }; byYear.push(group); }
    group.items.push(item);
  });
  return byYear;
}

// Reset 按鈕：桌面／手機兩種版位（年份 picker 桌面是直欄、手機是橫向 scroll bar，見 library.css @media 767）。
//
// 桌面（≥768，直欄）：reset 住在年份欄底的 .year-reset-slot 裡、水平置中（2026-10-01 起；見 attachYearReset）。
//   以下 absolute 掛 grid 的說明現在只剩矮橫向分支在用（左下、疊在年份上）：
//   為何 absolute：picker 左欄是 grid `max-content` track，按鈕「Reset 重設」比 4 位年份寬，若進 flow
//     會撐寬左欄、把右側內容整體推右（user 2026-07-14）。absolute 不進 intrinsic sizing＝零推移。
//   為何掛 grid 而非 picker 直欄：containing block 若是那條窄的 max-content 欄，absolute 的 shrink-to-fit
//     會把按鈕寬度夾回年份寬 → 「重設」換行/被切。改以整個 grid 為 containing block＝有 year 欄 + gap(2xl)
//     的空白可用，nowrap 單行不切、剛好吃掉 user 說的「gap 空間」。
//   年份欄底部讓出一列 award 高的空間（.year-reset-slot，user 2026-10-01「reset 不要覆蓋在年份上」）：
//     年份捲動區止於空間上緣、reset 疊在空間上（left/bottom 用 grid＋欄的 computed padding 對位）。
//     矮橫向維持舊版疊在年份上（年份欄只 ~130 高、讓出 52 會吃掉四成；user 09-28 先專注桌面、橫向暫緩）。
//
// 手機（<768，橫向 bar）：reset 當 bar 的最後一個 item 釘在最右（user 2026-07-18，桌面左下版位在手機看不到）。
//   ⚠️ attachYearReset 在年份 button 之前被呼叫 → 不能靠 DOM 順序排到最後，用 `order:1`（年份預設 0）讓 flex
//   把它排到所有年份之後＝最右。`position:sticky;right:0` 隨橫捲常駐右緣、opaque var(--lib-bg) 蓋掉捲過的年份。
//   font/padding/min-height(44) 交給 library.css `[id$="-year-picker"] button` 那條 mobile rule（同年份觸控尺寸）。
//
// 掛在 <main> 內的 DOM 上，SPA 換頁隨 innerHTML swap 一併移除，不需另註冊 cleanup。
// 加選年份＝「跳到那一年」（anchor 語義，user 2026-07-21，取代先前一律回頂）：捲到該年份組頂端。
// 必須在 filter 套用「後」呼叫（block 可能重建/顯隱）；display:none（如 search 篩掉）就不捲。
function scrollToYearBlock(pickerEl, year) {
  const panel = pickerEl.closest('[id^="lib-panel-"]');
  const scroller = panel?.querySelector('[id$="-scroll"]');
  const block = panel?.querySelector(`[class$="year-block"][data-year="${year}"]`);
  if (!scroller || !block || block.offsetParent === null) return;
  scroller.scrollTo(0, block.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop);
}

// 分類篩選後捲到「離原本位置最近」的年份組（user 2026-09-29「滑到 2003、點只有 2007 的分類 → 找最近的」）：
// 篩前記視窗頂那組的年份＋相對位移；篩後該組還在＝維持原位移（組變短就退回組頂），不在了＝捲到年份最接近的可見組頂。
// 在頂端＝不動。瞬間捲（同 scrollToYearBlock）：caller 接著依視窗裁卡重播進場，要先落定位置。
function filterKeepingNearestYear(listEl, doFilter) {
  const scroller = /** @type {HTMLElement|null} */ (listEl.closest('[id$="-scroll"]'));
  const visibleBlocks = () => /** @type {HTMLElement[]} */ ([...listEl.querySelectorAll('[class$="year-block"]')]).filter(b => b.style.display !== 'none');
  if (!scroller || scroller.scrollTop === 0) { doFilter(); return; }
  const top = scroller.getBoundingClientRect().top;
  const anchor = visibleBlocks().find(b => b.getBoundingClientRect().bottom > top);
  const offset = anchor ? anchor.getBoundingClientRect().top - top : 0;
  doFilter();
  const vis = visibleBlocks();
  if (!anchor || !vis.length) return;
  const y = Number(anchor.dataset.year);
  const near = vis.includes(anchor) ? anchor
    : vis.reduce((a, b) => Math.abs(Number(b.dataset.year) - y) < Math.abs(Number(a.dataset.year) - y) ? b : a);
  const r = near.getBoundingClientRect();
  const keep = near === anchor && -offset < r.height ? offset : 0;
  scroller.scrollTo(0, r.top - scroller.getBoundingClientRect().top + scroller.scrollTop - keep);
}

// reset 空間高＝icon 20＋上方 xs 8（user 2026-10-19「reset 到 chevron 的距離可以縮減」；原 52＝award 單列高）
const YEAR_RESET_SLOT_H = 28;
// 20＝桌面工具列 icon 同尺寸（library.css .lib-toolbar）
const YEAR_RESET_ICON = 20;

function makeResetBtn(ariaLabel, onClick) {
  const btn = document.createElement('button');
  btn.className = 'year-reset-btn';
  // icon 取代「Reset 重設」字（user 2026-10-01，同 create 面板的 reset.svg）；block＝不吃行高、盒高＝icon 高
  btn.innerHTML = `<span class="icon icon-reset" style="display:block;font-size:var(--icon-px-${YEAR_RESET_ICON});"></span>`;
  btn.setAttribute('aria-label', ariaLabel);
  btn.addEventListener('click', onClick);
  return btn;
}

// 桌面 reset 空間：在下一批 chevron 正下方、貼左＝跟 chevron／選項／年份字左緣一直線（user 2026-10-19，撤 10-01 置中；
// 同日試過放 chevron 右邊同列，user 改回上下）。按鈕＝整個空間高（點擊區），icon 齊底＝上 padding 吃掉空間高減 icon 高、底貼欄底。
// 沒選取＝空間 0 高、chevron 直接貼欄底（user 2026-10-20 不預留位置）；reset 出現＝空間高 0→28 補間：空間＝遮罩、按鈕貼頂，
// 看起來是按鈕從欄底線下方升起、同拍把 chevron 推上去（user「從下面出現推上去、不要直接蓋上去」）；收起反向沉下去。顯隱走 setResetShown
function makeResetSlot(btn) {
  const slot = document.createElement('div');
  slot.className = 'year-reset-slot';
  slot.style.cssText = 'flex:none;display:flex;height:0;overflow:clip;';
  btn.style.cssText = `flex:none;height:${YEAR_RESET_SLOT_H}px;padding:${YEAR_RESET_SLOT_H - YEAR_RESET_ICON}px 0 0;border:none;background:none;color:var(--lib-fg);cursor:var(--cursor-pointer);`;
  btn.inert = true;   // 藏著（0 高）時不可點、不進 tab 順序
  slot.appendChild(btn);
  // 沒有下一批 chevron（分類選項放得下）時 reset 直接接在最後一個選項下：btn 上 padding 8 比選項間距 16 窄 → 差額補到
  // btn margin、空間高跟著加＝icon 仍齊底；有 chevron 不補（user 2026-10-20）。attachCatPager fit 依 chevron 顯隱寫
  let extra = 0;
  /** @type {any} */ (btn)._setExtra = (/** @type {number} */ px) => {
    if (px === extra) return;
    extra = px;
    btn.style.marginTop = `${px}px`;
    if (!btn.inert) { if (typeof gsap !== 'undefined') gsap.killTweensOf(slot); slot.style.height = `${YEAR_RESET_SLOT_H + px}px`; }
  };
  /** @type {any} */ (btn)._setShown = (/** @type {boolean} */ show) => {
    if (btn.inert === !show) return;
    btn.inert = !show;
    const h = show ? YEAR_RESET_SLOT_H + extra : 0;
    if (typeof gsap === 'undefined' || prefersReducedMotion()) { slot.style.height = `${h}px`; return; }
    gsap.to(slot, { height: h, duration: DUR.medium, ease: show ? EASE.enter : EASE.exitSoft, overwrite: true });
  };
  return slot;
}
// reset 顯隱：桌面在 reset 空間內＝上面的推上／沉下動畫；手機（bar 內）／矮橫向（absolute）直接切 display
function setResetShown(btn, show) {
  if (!btn) return;
  if (btn._setShown) btn._setShown(show);
  else btn.style.display = show ? '' : 'none';
}

// 捲動框的上／下一批 chevron（年份欄 user 2026-10-01、分類選項 10-19 共用；樣式 library.css .year-more-btn／.year-less-btn）。
//   下一批＝框下緣；點＝前進半窗：越過可見窗中線的第一個 item 捲到窗頂（user 2026-10-02「只移動一半」；不切半個 item）。
//   到底＝disabled：捲動內容尾端的 sentinel 可見＝沒有下一批（IO 也涵蓋 panel 隱藏→顯示、resize，不必另掛 scroll／resize 重判）
//   上一批（user 2026-10-02，同四頁 nav）：一離頂就 clip-reveal 蓋在框頂（absolute 不佔版面、內層帶底色上往下出現、下往上收起）、
//   回頂收起；點＝上一批。整批換落點讓出它的高＝下一批第一個 item 不被蓋。
//   col＝放 chevron 的 flex 欄：上一批 absolute 的靜態位置＝欄 content 起點，margin 補到框頂。caller 把 up/more 放進欄後呼叫 sync
function makeScrollPager(wrap, col, getItems, labels) {
  const more = document.createElement('button');
  more.className = 'year-more-btn';
  more.setAttribute('aria-label', labels.more);
  // base 朝左，-90＝朝下。inner＝chevron 自己的框（flex＝高貼 icon、不吃行高）：進退場 clip-reveal 動它不動整顆鈕
  //   （鈕含上 padding＝遮罩比 chevron 大，user 2026-10-26）；icon 本身轉了 -90 不能直接動（clip 會跟著轉成左右）
  more.innerHTML = '<span class="year-more-inner" style="display:flex;"><span class="icon icon-chevron-list icon-xs" style="transform:rotate(-90deg);"></span></span>';
  const up = document.createElement('button');
  up.className = 'year-less-btn';
  up.setAttribute('aria-label', labels.less);
  up.inert = true;
  up.innerHTML = '<span class="year-less-inner"><span class="icon icon-chevron-list icon-xs" style="transform:rotate(90deg);"></span></span>';  // 90＝朝上
  const upInner = /** @type {HTMLElement} */ (up.firstElementChild);
  if (typeof gsap !== 'undefined') gsap.set(upInner, { yPercent: -110 });
  let upShown = false;
  // chevron 觸發的程式捲動目的地（-1＝沒在捲）：顯隱看終點、點擊當下就進退場，不等捲完（user 2026-10-02）
  let goal = -1;
  const syncUp = () => {
    const show = (goal >= 0 ? goal : wrap.scrollTop) > 1;
    if (show === upShown) return;
    upShown = show;
    up.inert = !show;
    if (show) {   // 靜態位置＝欄 content 起點 → margin 補到框頂（awards 欄頂還有 spacer p；分類框下方的年份欄還隔著分類區）
      const cr = col.getBoundingClientRect();
      up.style.width = `${wrap.offsetWidth}px`;
      // −1：往上多蓋 1px（inner padding-top 1 補回 icon 位置）。框是合成捲動層、蓋板另一層，頂緣落在小數裝置像素
      // （125% 縮放 118×1.25=147.5）時兩邊捨入方向不同＝蓋板上方漏 1 裝置像素的年份字（user 2026-10-20）
      up.style.marginTop = `${wrap.getBoundingClientRect().top - cr.top - col.clientTop - parseFloat(getComputedStyle(col).paddingTop) - 1}px`;
    }
    if (typeof gsap === 'undefined') upInner.style.transform = show ? '' : 'translateY(-110%)';
    else gsap.to(upInner, { yPercent: show ? 0 : -110, duration: DUR.medium, ease: show ? EASE.enter : EASE.exitSoft, overwrite: true });
  };
  wrap.addEventListener('scroll', syncUp, { passive: true });
  const scrollTo = (/** @type {number} */ target) => {
    if (typeof gsap === 'undefined') { wrap.scrollTop = target; return; }
    const done = () => { goal = -1; syncUp(); };
    gsap.to(wrap, { scrollTop: target, duration: DUR.medium, ease: EASE.move, overwrite: true, onComplete: done, onInterrupt: done });
    goal = target;   // 寫在 gsap.to 之後：overwrite 殺舊 tween 時它的 onInterrupt 會先把 goal 清掉
    syncUp();
  };
  more.addEventListener('click', () => {
    const box = wrap.getBoundingClientRect();
    const mid = (box.top + (upShown ? up.offsetHeight : 0) + box.bottom) / 2;   // 可見窗（扣掉上 chevron 蓋住的）中線
    const next = /** @type {HTMLElement[]} */ ([...getItems()]).find(b => b.getBoundingClientRect().top >= mid);
    const max = wrap.scrollHeight - wrap.clientHeight;
    // 落點讓出上 chevron 高；無下一個＝補捲剩下的零頭到底
    scrollTo(next ? Math.min(max, wrap.scrollTop + next.getBoundingClientRect().top - box.top - up.offsetHeight) : max);
  });
  up.addEventListener('click', () => {
    const box = wrap.getBoundingClientRect();
    // 上一批＝被上 chevron 蓋住（或捲出頂）的最後一個 item，捲到它貼框底。
    // 落點離頂不到上 chevron 高＝第一個 item 還會被它蓋住 → 直接回頂（也免小數 scrollTop 停在 1.x 讓 chevron 又冒出來）
    const prev = /** @type {HTMLElement[]} */ ([...getItems()]).reverse().find(b => b.getBoundingClientRect().top < box.top + up.offsetHeight - 1);
    const t = prev ? wrap.scrollTop + prev.getBoundingClientRect().bottom - box.bottom : 0;
    scrollTo(t < up.offsetHeight ? 0 : t);
  });
  const end = document.createElement('div');
  end.className = 'year-more-end';
  end.style.height = '1px';
  wrap.appendChild(end);   // 捲動內容最尾
  const io = new IntersectionObserver(([e]) => { more.disabled = e.isIntersecting; }, { root: wrap });
  io.observe(end);
  // 點了框裡的選項 → reset（連帶下一批 chevron）從下面升上來把框壓矮：剛點的那顆被壓到多少、內容就同拍往上推多少
  //   （user 2026-11-19「點最後一個時會被 chevron 遮住」）。只推被壓到的量＝點上面的選項不動、第一顆不會被推到上一批 chevron 底下；
  //   只認剛點完那一下（reset 空間升起的時長內），之後框再變矮（resize）不追
  let pinned = /** @type {HTMLElement|null} */ (null), pinUntil = 0, lastH = wrap.getBoundingClientRect().height;
  wrap.addEventListener('click', e => {
    pinned = /** @type {HTMLElement|null} */ (/** @type {HTMLElement} */ (e.target).closest('button'));
    pinUntil = performance.now() + DUR.medium * 1000 + 200;
  });
  const ro = new ResizeObserver(() => {
    const box = wrap.getBoundingClientRect();
    const shrunk = lastH - box.height;
    lastH = box.height;
    if (shrunk <= 0 || !pinned || performance.now() > pinUntil) return;
    const over = pinned.getBoundingClientRect().bottom - box.bottom;
    if (over > 0) wrap.scrollTop += Math.min(shrunk, over);
  });
  ro.observe(wrap);
  /** @type {any} */ (more)._io = { disconnect: () => { io.disconnect(); ro.disconnect(); } };
  return { up, more, sync: syncUp };
}

// 分類選項框（桌面年份欄頂的 .lib-cat-group，main-modular.js 包的）：上／下一批 chevron＋reset，同年份欄（user 2026-10-19）。
// 回傳 reset 鈕（caller 依有無選取顯隱）
function attachCatPager(catEl, onReset) {
  if (!catEl) return null;
  const group = catEl.parentElement;
  const btn = makeResetBtn('重設分類篩選 Reset category filter', onReset);
  // 手機／矮橫向沒有 group（分類是橫捲 bar）：reset 當 bar 最後一顆釘右緣，同手機年份 reset（attachYearReset；user 2026-10-29）
  if (!group?.classList.contains('lib-cat-group')) {
    catEl.querySelector(':scope > .year-reset-btn')?.remove();
    btn.style.cssText = 'order:1;position:sticky;right:0;flex:none;align-self:stretch;padding:0 0 0 var(--spacing-sm);background:var(--lib-bg);border:none;color:var(--lib-fg);cursor:var(--cursor-pointer);will-change:transform;display:none;';
    catEl.appendChild(btn);
    return btn;
  }
  group.querySelectorAll(':scope > .year-less-btn, .year-more-btn, :scope > .year-reset-slot, .year-more-end')
    .forEach(el => { /** @type {any} */ (el)._io?.disconnect(); el.remove(); });
  const { up, more, sync } = makeScrollPager(catEl, group, () => catEl.querySelectorAll(':scope > button'),
    { more: '下一批分類 More categories', less: '上一批分類 Previous categories' });
  const moreBox = /** @type {HTMLElement} */ (more.firstElementChild);
  group.append(up, more, makeResetSlot(btn));
  sync();
  // 首開進場排程中才出現（資料 async 晚到才建／下面 fit 從 none 改回顯示）：照 revealPanelChrome 排的時間點補進場＝仍等選項出完（user 2026-10-19）。
  //   ⚠️display none→顯示的元素沒有 transition 起點＝已排好的延遲進場會直接跳終點，所以要重排
  const enterLate = (/** @type {HTMLElement[]} */ els) => {
    const wait = Number(group.dataset.chevAt || 0) - performance.now();
    if (wait <= 0) return;
    const dir = chromeDir();
    els.forEach(el => chromeHide(el, dir));
    requestAnimationFrame(() => requestAnimationFrame(() => els.forEach(el => chromePlay(el, Math.max(0, wait / 1000 - 0.033)))));
  };
  enterLate([up, moreBox]);
  // 選項放得下（沒到 2/3 欄）＝不出 chevron（user 2026-10-19；documents 只有 4 個）。判斷「沒有 chevron 時放不放得下」＝框高＋（顯示中的）chevron 高，
  // 免 chevron 本身佔掉的高把框擠到溢出；只在結果變了才動 display（每次先藏再量會打斷 chevron 的進場 transition）。框尺寸變（panel 顯示、resize、標籤載入）才重判
  // ⚠️內容高用版面位置量（尾端 sentinel 底 − 第一顆頂；offset 不吃 translate），不用 scrollHeight：選項進場預藏「往下」那次
  //   （chromeHide 方向隨機）最後一顆被 translate 推到框外＝scrollHeight 多一顆的高 → 判成放不下、chevron 冒出來，
  //   進場完框尺寸沒變又不會重判＝灰 chevron 一直留著（user 2026-11-16「有時出現有時沒有」）
  const end = /** @type {HTMLElement|null} */ (catEl.querySelector(':scope > .year-more-end'));
  const fit = () => {
    const shown = more.style.display !== 'none';
    const first = /** @type {HTMLElement|null} */ (catEl.firstElementChild);
    const contentH = first && end ? end.offsetTop + end.offsetHeight - first.offsetTop : catEl.scrollHeight;
    const fits = contentH <= catEl.clientHeight + (shown ? more.offsetHeight : 0) + 1;
    if (fits !== shown) return;
    more.style.display = fits ? 'none' : '';
    /** @type {any} */ (btn)._setExtra(fits ? Math.max(0, (parseFloat(getComputedStyle(catEl).rowGap) || 0) - (YEAR_RESET_SLOT_H - YEAR_RESET_ICON)) : 0);
    if (!fits) enterLate([moreBox]);
  };
  const ro = new ResizeObserver(fit);
  ro.observe(catEl);
  // 選項本身也盯：框被 max-height 夾住時，字體／後台標籤晚到改的是內容高、框不變＝框的 RO 不觸發 →
  //   chevron 卡在顯示（到底＝灰）而選項其實放得下（user 2026-10-29）
  catEl.querySelectorAll(':scope > button').forEach(b => ro.observe(b));
  registerPageCleanup(() => ro.disconnect());
  return btn;
}

function attachYearReset(pickerEl, onReset) {
  const wrap = pickerEl.parentElement;         // scroll 容器
  const grid = wrap.parentElement.parentElement; // grid 容器（跨 year 欄 + gap + 1fr 內容）
  // 兩處都清：跨 breakpoint re-init 時舊 reset 可能在另一個容器
  grid.querySelector('.year-reset-btn')?.remove();
  pickerEl.querySelector('.year-reset-btn')?.remove();
  // 桌面年份欄底部件（reset 空間／下一批 chevron＋其到底 IO／sentinel）：重建年份、跨 breakpoint re-init 都會再進來。
  // 分類框（.lib-cat-group）的同款部件不是年份的、別清
  pickerEl.closest('[id^="lib-panel-"]')?.querySelectorAll('.year-reset-slot, .year-more-btn, .year-less-btn, .year-more-end')
    .forEach(el => { if (el.closest('.lib-cat-group')) return; /** @type {any} */ (el)._io?.disconnect(); el.remove(); });
  // Reset 也回頂（user 2026-07-21）：頂端＝當前 sort 的第一個年份組（正序最新年、倒序最舊年），不用管方向
  const btn = makeResetBtn('重設年份篩選 Reset year filter', () => {
    onReset();
    pickerEl.closest('[id^="lib-panel-"]')?.querySelector('[id$="-scroll"]')?.scrollTo(0, 0);
  });

  if (SCCDHelpers.isMobileLayout()) {
    // will-change：sticky 在橫向 scroller 內拖動時逐幀 subpixel 重繪會抖，自有合成層改用位移合成
    btn.style.cssText = 'order:1;position:sticky;right:0;background:var(--lib-bg);border:none;font-family:inherit;cursor:var(--cursor-pointer);font-weight:var(--font-weight-bold);color:var(--lib-fg);white-space:nowrap;will-change:transform;display:none;';
    pickerEl.appendChild(btn);
    return btn;
  }

  // 桌面：年份 box 下緣：下一批 chevron → reset 空間（都貼左）。reset 不再 absolute 掛 grid：那是「Reset 重設」字比年份寬時
  // 怕撐寬欄的解法，現在 20px icon 比年份窄、進 flow 不會推版（矮橫向舊 absolute 版 2026-10-30 撤：gate 走上面手機分支）
  const col = wrap.parentElement;
  const { up, more, sync } = makeScrollPager(wrap, col, () => pickerEl.querySelectorAll('button[data-year]'),
    { more: '下一批年份 More years', less: '上一批年份 Previous years' });
  col.append(up, more, makeResetSlot(btn));
  sync();   // 重建年份（filter/cat）時捲動位置還在
  return btn;
}

/**
 * 建立年份 Picker 按鈕列
 * @param {HTMLElement} pickerEl  - 容器
 * @param {string[]} years        - 年份陣列（已排序）
 * @param {Function} onFilter     - 每次選取變化後呼叫
 * @returns {{ selected: Set<string>, setEnabled: (ok: Set<string>) => void }}
 *   selected＝外部可讀的選取狀態；setEnabled＝原地標可點年份（不在內＝disabled 半透明、並退選），不重建鈕
 */
// 年份鈕比分頁進場晚建（async 資料晚到：進場窗內、或窗都過了——awards 冷載實測晚 ~4s 直接冒出來）＝補跑選項欄
//   clip-reveal（user 2026-10-21「進場都是 clip reveal」）。分頁還沒進場＝不動，交給 revealPanelChrome（免跑兩次）
function revealLateYearBtns(/** @type {HTMLElement} */ pickerEl) {
  const panel = /** @type {HTMLElement|null} */ (pickerEl.closest('[id^="lib-panel-"]'));
  if (!panel?.dataset.libChromeShown || pickerEl.offsetParent === null || prefersReducedMotion()) return;
  // 下一批 chevron（attachYearReset 剛建）同批：不然它會比年份先冒出來
  const btns = /** @type {HTMLElement[]} */ ([...pickerEl.querySelectorAll('button[data-year]'),
    ...[...panel.querySelectorAll('.year-more-inner')].filter(el => !el.closest('.lib-cat-group'))]);
  const dir = chromeDir();
  btns.forEach(b => chromeHide(b, dir));
  requestAnimationFrame(() => requestAnimationFrame(() => btns.forEach(b => chromePlay(b, 0))));
}

function createYearPicker(pickerEl, years, onFilter) {
  const selected = new Set();
  let enabledCount = years.length;

  // 無障礙：年份按鈕群組（WCAG 1.3.1 / 4.1.2）
  pickerEl.setAttribute('role', 'group');
  pickerEl.setAttribute('aria-label', '年份篩選 Filter by year');

  const updateStyles = () => {
    const hasSel = selected.size > 0;
    setResetShown(resetBtn, hasSel);
    pickerEl.querySelectorAll('button[data-year]').forEach(b => {  // [data-year] 排除同在 picker 內的 reset 鈕（手機版位）
      const isSel = selected.has(b.dataset.year);
      // 選取＝維持原色，未選＝dim 0.5、disabled／當前搜尋無結果（.lib-faint）＝0.2（兩者分開，user 2026-09-28；09-29 由 0.6/0.3 調；淡入淡出靠 library.css 的 color transition）
      b.style.color = (b.disabled || b.classList.contains('lib-faint')) ? 'rgba(var(--lib-fg-rgb),0.2)'
        : (!hasSel || isSel) ? 'var(--lib-fg)' : 'rgba(var(--lib-fg-rgb),0.5)';
      b.setAttribute('aria-pressed', String(isSel)); // 無障礙：選取狀態靠 aria-pressed 報讀（取代視覺底線，不依賴顏色）
    });
  };

  const resetBtn = attachYearReset(pickerEl, () => { selected.clear(); updateStyles(); onFilter(); });

  years.forEach(year => {
    const btn = document.createElement('button');
    btn.textContent = year;
    btn.dataset.year = year;
    btn.setAttribute('aria-pressed', 'false');
    btn.style.cssText = 'text-align:left;background:none;border:none;padding:0;font-family:inherit;font-size:var(--font-size-xs);cursor:var(--cursor-pointer);font-weight:var(--font-weight-bold);color:var(--lib-fg);';  // color transition 在 library.css（inline 會被 reveal 收尾清掉）
    btn.addEventListener('click', () => {
      const adding = !selected.has(year);
      if (selected.has(year)) { selected.delete(year); } else { selected.add(year); }
      if (selected.size === enabledCount) selected.clear();
      updateStyles();
      // caller 自己 snapshot filter 前後可見年份、比對位置決定 wipe 哪些；傳進去的函式＝套用完才捲（caller 先播退場，2026-11-16）
      // 歸零（點掉最後一年/全選觸發 clear）＝全部顯示＝Reset 語義 → 回頂；加選＝跳到該年份組；取消後仍有選取＝維持原位
      onFilter(() => {
        if (selected.size === 0) pickerEl.closest('[id^="lib-panel-"]')?.querySelector('[id$="-scroll"]')?.scrollTo(0, 0);
        else if (adding) scrollToYearBlock(pickerEl, year);
      });
    });
    pickerEl.appendChild(btn);
  });

  // §42 req3（user 2026-09-09「document 第一次 loading 年份先出現在畫面上」）：年份鈕是 async 資料回來才建——
  //   若建置落在 panel 首開 reveal 忙碌窗內（revealPanelChrome 當時抓不到鈕、藏不了），出生即全亮＝比其他 chrome
  //   先冒出。補：可見 panel＋reveal 窗內出生的鈕自帶隱藏態、雙 rAF 後跑同一套 chrome clip-reveal。
  //   平時 filter/cat 重建（panel 閒置）不落窗內＝維持 2026-08-26 即時重建不動畫。第一次建晚於進場窗也補（revealLateYearBtns）
  const firstBuild = !pickerEl.dataset.yearsBuilt;
  pickerEl.dataset.yearsBuilt = '1';
  if (isPanelRevealing() || firstBuild) revealLateYearBtns(pickerEl);

  // 分類篩選用（files/album，user 2026-09-28）：全年份常駐、當前分類沒有的 disabled＋0.3 淡色（updateStyles 讀 b.disabled）
  const setEnabled = ok => {
    pickerEl.querySelectorAll('button[data-year]').forEach(b => {
      b.disabled = !ok.has(b.dataset.year);
      b.style.cursor = b.disabled ? 'var(--cursor-default)' : 'var(--cursor-pointer)';
      if (b.disabled) selected.delete(b.dataset.year);
    });
    enabledCount = ok.size;
    updateStyles();
  };

  // 切分頁歸零用（PANEL_RESETS）：只清選取＋樣式，不觸發 onFilter（caller 自己重篩，免跑篩選動畫）
  const clear = () => { selected.clear(); updateStyles(); };
  // 搜尋時該年沒有結果＝淡到 0.2（同分類鈕 syncCatBtns 的「當前搜尋無結果」層；仍可點）。原本年份不理搜尋＝看起來正常、
  // 一點就 No Result（user 2026-10-19 回報）。matchYears＝搜尋（＋分類）下有結果的年份；null＝沒在搜尋
  const setSearchMatch = (/** @type {Set<string>|null} */ matchYears) => {
    pickerEl.querySelectorAll('button[data-year]').forEach(b => b.classList.toggle('lib-faint', !!matchYears && !matchYears.has(b.dataset.year)));
    updateStyles();
  };

  return { selected, setEnabled, clear, setSearchMatch };
}

/**
 * 分類鈕跟年份雙向連動（files/album，user 2026-09-29「跟時間一樣做雙向的 filter」）：選取年份內沒有 item 的分類
 * disabled（已選的退選，同年份 setEnabled）；淡度三層同年份鈕——disabled／當前搜尋無結果 0.2、有選取時未選 0.5、其餘原色。
 * applyFilters 開頭呼叫（先退選再篩）。回傳是否有分類被退選（caller 要重算年份可點範圍）。
 * @param {HTMLButtonElement[]} catBtns @param {Set<string>} selectedCats @param {Element} listEl @param {Set<string>} selYears @param {string} q
 */
function syncCatBtns(catBtns, selectedCats, listEl, selYears, q) {
  const ok = new Set();
  const withMatch = q ? new Set() : null;
  listEl.querySelectorAll('.files-item').forEach(it => {
    const el = /** @type {HTMLElement} */ (it);
    if (selYears.size === 0 || selYears.has(el.dataset.year)) ok.add(el.dataset.cat);
    if (withMatch && el.dataset.search.includes(q)) withMatch.add(el.dataset.cat);
  });
  return styleCatBtns(catBtns, selectedCats, ok, withMatch);
}
// 套到鈕上：ok＝選取年份內有 item 的分類、withMatch＝當前搜尋有結果的分類（null＝沒在搜尋）。
// awards 的國家鈕也走這裡（清單是 lazy 建的＝從資料算，不掃 DOM）
/** @param {HTMLButtonElement[]} catBtns @param {Set<string>} selectedCats @param {Set<string>} ok @param {Set<string>|null} withMatch */
function styleCatBtns(catBtns, selectedCats, ok, withMatch) {
  const before = selectedCats.size;
  catBtns.forEach(b => {
    b.disabled = !ok.has(b.dataset.cat);
    if (b.disabled) selectedCats.delete(b.dataset.cat);
  });
  const hasSel = selectedCats.size > 0;
  catBtns.forEach(b => {
    const isSel = selectedCats.has(b.dataset.cat);
    const faint = b.disabled || (withMatch && !withMatch.has(b.dataset.cat));
    b.style.color = faint ? 'rgba(var(--lib-fg-rgb),0.2)' : (!hasSel || isSel) ? '' : 'rgba(var(--lib-fg-rgb),0.5)';
    b.classList.toggle('lib-faint', faint);   // 0.2 那層 hover 不變色（library.css）
    b.setAttribute('aria-pressed', String(isSel));
  });
  return selectedCats.size !== before;
}

// 點開 viewer/lightbox 的那列＝active：底色留到 viewer 淡出收完才清（user 2026-10-19「active 中底色不能先拿掉」）。
// click 標 data-lib-active；mouseleave（overlay 蓋上觸發）時 viewer 真的開著（body.lightbox-open）才保留——
// press/files 的 click 先 await 抓 refs 才 dispatch open，不能靠 open 事件當下的 :hover 判斷；沒開成（無媒體/中途移開）照常清。
// sccd:lightbox-closed（PDF viewer／media lightbox 淡出完）統一清。
function clearLibActive() {
  document.querySelectorAll('[data-lib-active]').forEach(el => {
    delete el.dataset.libActive;
    if (!el.matches(':hover')) SCCDHelpers.setInlineBg(/** @type {HTMLElement} */ (el), '');
  });
}

/** list item hover 底色 + overlay 顏色 follow */
function bindListItemHover(containerEl, itemSelector, overlaySelector = null) {
  // 矮橫向同手機：tap 會觸發 emulated mouseenter → 底色殘留，不綁；觸控的桌面排版（iPad 橫向）同（user 2026-10-31）
  if (SCCDHelpers.isMobileLayout() || !SCCDHelpers.canHover()) return;
  containerEl.querySelectorAll(itemSelector).forEach(item => {
    item.addEventListener('click', () => { item.dataset.libActive = '1'; });
    item.addEventListener('mouseenter', () => {
      // 封面還沒載好的卡不上色（user 2026-09-11：deep-link 剛落地鄰卡封面未到，accent 疊空封面＝裸色塊）；
      // coverPending 只有 files 卡會設（build 時標、封面 ready/失敗清），press/album 恆 undefined 不受影響
      if (item.dataset.coverPending) return;
      const color = SCCDHelpers.getRandomAccentColor();
      SCCDHelpers.setInlineBg(item, color);
      if (overlaySelector) {
        item.querySelectorAll(overlaySelector).forEach(overlay => {
          overlay.style.background = color;
        });
      }
    });
    item.addEventListener('mouseleave', () => {
      if (item.dataset.libActive && document.body.classList.contains('lightbox-open')) return;
      delete item.dataset.libActive;
      SCCDHelpers.setInlineBg(item, '');
    });
  });
}

/** 封面橫圖比例偵測，自動擴寬 wrapper */
function bindCoverRatio(containerEl) {
  containerEl.querySelectorAll('.files-item-cover').forEach(img => {
    const apply = () => {
      if (img.naturalWidth > img.naturalHeight) {
        const wrap = img.closest('.files-item-cover-wrap') || img.parentElement;
        wrap.style.width = Math.min(3.5 * (img.naturalWidth / img.naturalHeight), 7) + 'rem';
      }
    };
    if (img.complete && img.naturalWidth) apply();
    else img.addEventListener('load', apply, { once: true });
  });
}

// press／album 的列、documents 的資訊帶掛了 content-visibility:auto（library.css，2026-11-06）。對「跳過中」的列讀尺寸，瀏覽器得
// 當場替那一列補排版——整份清單量一遍＝幾百次 layout，每次切到這個分頁凍 1～2 秒（2026-11-12 CDP 量到；awards 早就分流，見
// applyAwardMarquees）。這裡逐列分流：有畫的列現在量，跳過中的等它進渲染範圍再補量。
// 不支援事件／checkVisibility 的瀏覽器（＝c-v 也不支援）照舊整份量。
const MQ_CV_HOST = '.press-item, .album-panel-item, .files-card-info';
const MQ_CV_OPTS = { viewIO: false };   // 畫面外的列瀏覽器本來就不畫、動畫不跑 → 不必再逐行掛離屏暫停的 observer
// ⚠️ 要探列的「子元素」：c-v auto 掛在列自身，列的 box 永遠算可見（同 applyAwardMarquees）
const cvLive = (/** @type {Element} */ host) => (host.firstElementChild || host).checkVisibility({ contentVisibilityAuto: true });
// press／album 的縮圖自己管載入：出生只帶 data-src，列進渲染範圍（mqCvState）或進場（playAwardItem）才給 src。
// 原生 loading="lazy" 一張圖＝瀏覽器內部一個 observer 目標、藏著的分頁也算：557 張讓每畫一幀多 ~4ms（手機 4 倍降速，2026-12-04）。
// 沒有 c-v 事件的舊瀏覽器沒有「列進渲染範圍」這個訊號＝照舊原生 lazy
const SELF_LAZY = typeof document !== 'undefined' && 'oncontentvisibilityautostatechange' in document.documentElement
  && typeof document.documentElement.checkVisibility === 'function';
const lazySrcAttr = (/** @type {string} */ src) => (SELF_LAZY ? ` data-src="${src}"` : ` src="${src}" loading="lazy"`);
// 順手載後面幾列：WebKit 的渲染範圍貼著畫面，等列自己進來才載＝捲到時看得到空框。
// ponytail: 不跨年份組（下一組第一列等它自己進範圍）；要更早就把 THUMB_AHEAD 調大
const THUMB_AHEAD = 4;
function loadThumbs(/** @type {Element|null} */ row) {
  for (let i = 0; row && i <= THUMB_AHEAD; i++, row = row.nextElementSibling) {
    row.querySelectorAll('img[data-src]').forEach(n => {
      const img = /** @type {HTMLImageElement} */ (n);
      img.src = /** @type {string} */ (img.dataset.src);
      delete img.dataset.src;
    });
  }
}
// 觸控桌面排版的「在畫面中才捲」閘門（bindTouchMarqueeGate）：列有畫才掛、被跳過就卸，由下面的分流通知
let _touchGate = /** @type {{ on: (host: Element) => void, off: (host: Element) => void, prune: () => void } | null} */ (null);
const _mqCv = new WeakMap();   // 清單容器 → { jobs: 行 selector→inner selector, done: 量過的列, queue, raf, enqueue }
function mqCvState(/** @type {HTMLElement} */ containerEl) {
  let st = _mqCv.get(containerEl);
  if (st) return st;
  st = { jobs: new Map(), done: new WeakSet(), queue: new Set(), raf: 0, kick: 0, enqueue: (/** @type {Element[]} */ _hosts) => {}, sweep: () => {} };
  _mqCv.set(containerEl, st);
  const flush = () => {
    st.raf = 0;
    const hosts = [...st.queue].filter(h => h.isConnected && !st.done.has(h) && cvLive(h));
    st.queue.clear();
    if (!hosts.length) return;
    hosts.forEach(h => { st.done.add(h); _touchGate?.on(h); });
    st.jobs.forEach((inner, row) => applyMarqueeOverflow(hosts, row, inner, MQ_CV_OPTS));   // 同一幀進來的列併一批量
  };
  st.enqueue = (hosts) => {
    hosts.forEach(h => st.queue.add(h));
    if (st.queue.size && !st.raf) st.raf = requestAnimationFrame(flush);
  };
  // 「列進了渲染範圍」三個來源：① 事件（Chrome 每次都發）② 捲動 ③ 每秒巡一次。只靠事件不夠——WebKit 對「第一次被判定要畫」
  // 的列不發（2026-11-12 Playwright WebKit：documents 捲進來的卡一顆都沒收到）；進場把列揭出來、篩選把列推上來也都不是捲動
  const onCv = (/** @type {any} */ e) => {
    const host = e.target;
    if (!(host instanceof Element) || !host.matches(MQ_CV_HOST)) return;
    if (e.skipped) { _touchGate?.off(host); return; }
    loadThumbs(host);
    if (st.done.has(host)) _touchGate?.on(host);
    else st.enqueue([host]);
  };
  // 分頁沒開＝一次判斷就走。看 panel 的 inline display（showLibPanel 切的就是它）、不問 getClientRects：那會強制排版——
  // 捲 awards 時另外三份清單每 120ms 各逼一次＝捲動中白做 ~900ms 排版（手機 4 倍降速，2026-12-04）
  const panel = /** @type {HTMLElement|null} */ (containerEl.closest('[id^="lib-panel-"]'));
  const sweep = () => {
    _touchGate?.prune();
    if (document.hidden || panel?.style.display === 'none') return;
    const live = [...containerEl.querySelectorAll(MQ_CV_HOST)].filter(cvLive);
    live.forEach(h => { _touchGate?.on(h); loadThumbs(h); });
    st.enqueue(live.filter(h => !st.done.has(h)));
  };
  st.sweep = sweep;
  let sweepT = 0;
  // 只理自己這份清單所在的捲動框（scroll 不冒泡、capture 收得到全站的）
  const onScroll = (/** @type {Event} */ e) => {
    if (!sweepT && e.target instanceof Node && e.target.contains(containerEl)) sweepT = setTimeout(() => { sweepT = 0; sweep(); }, 120);
  };
  containerEl.addEventListener('contentvisibilityautostatechange', onCv, true);   // capture：WebKit 這個事件不冒泡
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });   // 清單在內捲框裡，scroll 不冒泡
  const tick = setInterval(sweep, 1000);
  registerPageCleanup(() => {
    containerEl.removeEventListener('contentvisibilityautostatechange', onCv, true);
    document.removeEventListener('scroll', onScroll, true);
    clearInterval(tick); clearTimeout(sweepT); clearTimeout(st.kick); cancelAnimationFrame(st.raf);
  });
  return st;
}

/**
 * 偵測文字溢出並啟動 marquee 動畫（一次性）— delegate 到共用 utility
 * @param {HTMLElement} containerEl
 * @param {string} rowSelector
 * @param {string} innerSelector
 */
function runMarqueeOverflow(containerEl, rowSelector, innerSelector, hoverItemSelector) {
  const hosts = 'oncontentvisibilityautostatechange' in containerEl && typeof containerEl.checkVisibility === 'function'
    ? [...containerEl.querySelectorAll(MQ_CV_HOST)] : [];
  if (!hosts.length) applyMarqueeOverflow(containerEl, rowSelector, innerSelector);
  else {
    // 這次呼叫＝整份重量（切回分頁／寬度變了／重渲染）：有畫的列現在量，其餘標回「沒量過」等它進渲染範圍
    const st = mqCvState(containerEl);
    st.jobs.set(rowSelector, innerSelector);
    const live = hosts.filter(h => { const on = cvLive(h); if (on) st.done.add(h); else st.done.delete(h); return on; });
    live.forEach(h => { _touchGate?.on(h); loadThumbs(h); });
    if (live.length) applyMarqueeOverflow(live, rowSelector, innerSelector, MQ_CV_OPTS);
    // 分頁剛打開那一幀列還沒被判定要畫（WebKit 之後也不發事件）＝別等每秒那次巡才量字、載圖
    clearTimeout(st.kick);
    st.kick = setTimeout(st.sweep, 150);
  }
  // 桌面 hover 放開平滑回彈（user 2026-08-19 B）：每個 list item 綁 bindMarqueeReturn（手機由 helper 自我 gate 跳過）；
  // 跟 bindListItemHover（換底色）共存於同一 hover 目標、互不干擾。
  if (hoverItemSelector) {
    containerEl.querySelectorAll(hoverItemSelector).forEach((item) => {
      registerPageCleanup(bindMarqueeReturn(/** @type {HTMLElement} */ (item), innerSelector, rowSelector));
    });
  }
}

// award ref row 標題（buildRefRowsHtml 的 .list-title-marquee）：不能用上面的 applyMarqueeOverflow 共用 utility，
// 因為 .list-title-marquee 的 CSS（lists.css）讀的是 --marquee-offset / list-marquee keyframe，跟 utility
// 寫的 --marquee-distance 是不同變數——這裡沿用 activities-data-loader.js initMarquees 對 .list-title-marquee
// 的量測寫法（clone + --marquee-offset），只是換個掃描範圍（award ref row 而非 list-header/list-content）。
// 這裡量測 + 設 is-overflow/變數（clone 給手機 CSS seamless loop 用）；桌面 hover 放開平滑回彈改由
// bindAwardRefTitleReturn（GSAP）接手（見下），library.css 的 .award-ref-row:hover keyframe 退為 gsap-undefined fallback。
function initAwardRefTitleMarquees(/** @type {HTMLElement[]} */ scopes) {
  // 讀寫分離（2026-09-15 search 卡頓戰役，同 applyWinnersHMarquee）：舊版逐 wrap「讀溢出→寫 clone/padding→
  // 讀 offsetWidth」交錯＝逐 wrap forced reflow；改 ①全讀判溢出 ②全寫 clone/class ③全讀量 offset ④全寫 vars。
  const jobs = [];
  scopes.forEach(s => s.querySelectorAll('.award-ref-row .list-title-marquee').forEach(wrap => {
    const p = /** @type {HTMLElement|null} */ (wrap.querySelector('p'));
    if (p) jobs.push({ wrap, p, over: false, offset: 0 });
  }));
  // ① 全讀：判溢出
  jobs.forEach(j => { j.over = j.p.scrollWidth > j.wrap.clientWidth + 1; });
  // ② 全寫：套/摘 is-overflow + 建 clone（clone 給手機 CSS seamless loop 用）
  jobs.forEach(({ wrap, p, over }) => {
    if (!over) { wrap.classList.remove('is-overflow'); return; }
    wrap.classList.add('is-overflow');
    if (!wrap.dataset.marqueeInit) {
      wrap.dataset.marqueeInit = '1';
      const clone = p.cloneNode(true);
      clone.setAttribute('aria-hidden', 'true');
      p.style.paddingRight = '3rem';
      clone.style.paddingRight = '3rem';
      wrap.appendChild(clone);
    }
  });
  // ③ 全讀：量 offset（clone/padding 寫完後吃同一份 layout）
  jobs.forEach(j => { if (j.over) j.offset = j.p.offsetWidth; });
  // ④ 全寫：vars
  jobs.forEach(({ wrap, over, offset }) => {
    if (!over) return;
    wrap.style.setProperty('--marquee-offset', `-${offset}px`);
    wrap.style.setProperty('--marquee-duration', `${Math.max(3, offset / marqueeSpeed())}s`);
  });
  // 桌面 hover 放開平滑回彈（user 2026-08-25，對齊 activities list 標題 GSAP；手機不綁＝維持 CSS seamless loop）
  scopes.forEach(s => s.querySelectorAll('.award-ref-row').forEach(row => registerPageCleanup(bindAwardRefTitleReturn(row))));
}

// award ref 展開列標題 hover 放開平滑回彈：對齊 activities-data-loader.js reconcileChunk（.list-title-marquee 共用結構）——
// 量溢出距離、EN/ZH 兩條共用 buildSyncedMarqueeTimeline（捲一輪停 0.6s 歸零），hover 播、放開從當下補間回 0。
// inline animation:none 蓋掉 library.css 的 .award-ref-row:hover keyframe（那條非 !important，inline 贏）；手機不綁＝CSS 原樣。
// gsap 未載入時 no-op（不設 animation:none）→ CSS keyframe 仍是 fallback（snap，如舊）。
function bindAwardRefTitleReturn(row) {
  if (typeof gsap === 'undefined' || !row || row._refTitleBound) return () => {};
  if (SCCDHelpers.isMobileLayout()) return () => {};
  row._refTitleBound = true;
  let tl = null, returnTween = null, els = [];
  const build = () => {
    if (tl) { tl.kill(); tl = null; }
    // seamless（user 2026-09-07）：initAwardRefTitleMarquees 已建 dual-copy（clone + 3rem gap、--marquee-offset）→
    // 捲兩份 -copyWidth（= 首份 offsetWidth）無縫接回、hover 一直捲不停頓，放開下方 leave() 從當下回 0。
    const items = [];
    els = [];
    row.querySelectorAll('.list-title-marquee.is-overflow').forEach(wrap => {
      const p = /** @type {HTMLElement|null} */ (wrap.querySelector('p'));
      if (!p) return;
      const ps = /** @type {HTMLElement[]} */ ([...wrap.querySelectorAll('p')]);
      ps.forEach(pp => { pp.style.animation = 'none'; gsap.set(pp, { x: 0 }); });  // 關掉 CSS keyframe（含 clone）+ 歸零
      const copyWidth = p.offsetWidth;
      if (copyWidth > 1) { items.push({ el: ps, distance: copyWidth }); els.push(...ps); }
    });
    tl = items.length ? buildSyncedMarqueeTimeline(items, { seamless: true }) : null;
  };
  const enter = () => { if (returnTween) { returnTween.kill(); returnTween = null; } build(); if (tl) tl.play(); };
  const leave = () => {
    if (!tl) return;
    tl.pause();
    if (!els.length) return;
    returnTween = gsap.to(els, {
      x: 0, duration: 0.45, ease: EASE.wipe,
      onComplete: () => { if (tl) tl.progress(0); returnTween = null; },
    });
  };
  row.addEventListener('mouseenter', enter);
  row.addEventListener('mouseleave', leave);
  return () => {
    row.removeEventListener('mouseenter', enter);
    row.removeEventListener('mouseleave', leave);
    if (tl) tl.kill();
    if (returnTween) returnTween.kill();
    row._refTitleBound = false;
  };
}

// award 水平 track marquee 桌面「放開平滑回彈」（user 2026-08-25）：對齊全站 bindMarqueeReturn 手感，但
// award 水平 track 是 bespoke 結構（非 applyMarqueeOverflow 的 .marquee-copy、跑 --hmarquee-distance 而非
// --marquee-distance），故不共用該 helper，另寫一支。一列可有多條 track（得獎人＋主辦/類別/名次各自 marquee）。
// 手法：inline animation:none 蓋掉 CSS :hover keyframe（那些規則非 !important，inline 贏），GSAP 獨佔 transform；
// 各 track 各自獨立 loop（距離/時長不同→別共用一條 timeline，否則短的會等長的卡在接縫）。每次 enter 依當下
// --hmarquee-distance/duration lazy 收集（applyWinnersHMarquee 對各 cell 逐一 set is-hmarquee，bind 當下未必全
// set；重量後距離也會變，enter 重讀才對）。放開→各 track 從當下位置補間回起點。
// gsap 未載入時 no-op（不設 animation:none）→ CSS keyframe 仍是 fallback（snap，如舊）。
function bindAwardWinnersReturn(itemEl) {
  if (typeof gsap === 'undefined' || !itemEl || itemEl._awardHmBound) return () => {};
  itemEl._awardHmBound = true;
  let tls = [], returnTween = null, tracks = [];
  const collect = () => {
    tracks = [...itemEl.querySelectorAll('.award-winners.is-hmarquee')].map(view => {
      const track = /** @type {HTMLElement|null} */ (view.querySelector('.award-winners-track'));
      if (!track) return null;
      track.style.animation = 'none';  // 關掉 CSS :hover keyframe，GSAP 獨佔 transform
      const dist = Math.abs(parseFloat(getComputedStyle(view).getPropertyValue('--hmarquee-distance'))) || 0;
      const dur = parseFloat(getComputedStyle(view).getPropertyValue('--hmarquee-duration')) || (dist / 80);
      // 內容已複製一份 → 捲一份寬度到底恰好與起點無縫接合，repeat 從 0 重播即 seamless（不需 repeatDelay）
      return dist ? { track, dist, dur } : null;
    }).filter(Boolean);
  };
  const enter = () => {
    if (returnTween) { returnTween.kill(); returnTween = null; }
    tls.forEach(t => t.kill());
    collect();
    tls = tracks.map(({ track, dist, dur }) =>
      gsap.timeline({ repeat: -1 }).fromTo(track, { x: 0 }, { x: -dist, duration: dur, ease: 'none' }));
  };
  const leave = () => {
    if (!tls.length) return;
    tls.forEach(t => t.pause());  // 凍在當下位置
    returnTween = gsap.to(tracks.map(t => t.track), {
      x: 0, duration: 0.45, ease: EASE.wipe,
      onComplete: () => { tls.forEach(t => t.kill()); tls = []; returnTween = null; },
    });
  };
  itemEl.addEventListener('mouseenter', enter);
  itemEl.addEventListener('mouseleave', leave);
  return () => {
    itemEl.removeEventListener('mouseenter', enter);
    itemEl.removeEventListener('mouseleave', leave);
    tls.forEach(t => t.kill());
    if (returnTween) returnTween.kill();
    itemEl._awardHmBound = false;
  };
}

// ── Awards refs（award row 右端 ref 鈕展開的 ref 列）──────────────────────────
// Directus library_awards 的 M2A references 由 remapAwardRef 轉成 { kind:'document'|'press'|'album', ... }。
// press / files 資料獨立快取載入：awards 是預設 panel，點 ref 時 press/files panel 可能尚未 init 過

const AWARD_REF_TYPE_LABELS = {
  document: { en: 'Documents', zh: '文件' },
  press:    { en: 'Press',     zh: '報導' },
  album:    { en: 'Albums',    zh: '相簿' },
};

// 三個 panel 的資料進頁只抓一次、失敗＝整頁空到重整（user 2026-10-20 回報 Documents 整片 No Result）→
//   fetchCmsJson 帶逾時（原生 fetch 弱機掛住會一直等）＋失敗隔 2s 重試一次，再失敗才交給呼叫端退空清單。
async function fetchCmsRows(url) {
  for (let retry = false; ; retry = true) {
    try {
      const rows = await fetchCmsJson(url);
      if (!Array.isArray(rows) || rows.length === 0) throw new Error('CMS empty');
      return rows;
    } catch (e) {
      if (retry) throw e;
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}

async function fetchPressData() {
  const url = `${CMS_API_BASE}/library_press?fields=*,media.nameEn,media.nameZh,media.country,cover.filename_disk,pdf.filename_disk&sort=sort&limit=-1`;
  return (await fetchCmsRows(url)).map(mapDirectusPressRow);
}
let _pressDataPromise = null;
function loadPressDataCached() {
  if (!_pressDataPromise) _pressDataPromise = fetchPressData().catch(() => { _pressDataPromise = null; return []; });
  return _pressDataPromise;
}

// library_documents（files panel 與 award→document ref 共用同一組法）
async function fetchFilesData() {
  // cover / images / pdf 都深取 filename_disk → 組 CloudFront URL（繞過弱機 /assets）；pdf.type 供 isImageDocumentUrl 判別。
  // library_documents 目前無 images M2M 欄，深取缺 relational 欄 Directus 回 200 忽略（不炸、為日後補圖預留；
  // 會 403 整包失敗的是缺「scalar」欄，非 relational — 見 memory reference_directus_m2a_ref_title_deepfetch）。
  const url = `${CMS_API_BASE}/library_documents?fields=*,pdf.id,pdf.type,pdf.filename_disk,cover.filename_disk,images.directus_files_id.filename_disk&sort=-year,sort&limit=-1`;
  return (await fetchCmsRows(url)).map(mapDirectusFilesRow);
}
let _filesDataPromise = null;
function loadFilesDataCached() {
  if (!_filesDataPromise) _filesDataPromise = fetchFilesData().catch(() => { _filesDataPromise = null; return []; });
  return _filesDataPromise;
}

// item 手填 references（給 PDF viewer / media lightbox 的 ref popover）：只留 activities ref { section, itemId }
// （相簿池裡來自 activities 的 item 帶 activities-source remap 過的 refs；Directus press/documents 無此欄＝[]）
async function resolveLibManualRefs(item) {
  const manual = Array.isArray(item?.references) ? item.references : [];
  return manual.filter(r => r && r.section && r.itemId);
}

// 自動反查（getPdfRefSources）+ 手填 refs union 去重（href ref 以 href 當 key）
function unionRefs(auto, manual) {
  const seen = new Set();
  return [...(auto || []), ...(manual || [])].filter(r => {
    if (!r) return false;
    const k = r.href ? `href::${r.href}` : (r.section && r.itemId) ? `${r.section}::${r.itemId}` : null;
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// The CMS `pdf` field is a general document-file field: it may contain a PDF
// or a single image. Strip Directus query parameters before checking its type.
function isImageDocumentUrl(url, mimeType = '') {
  if (String(mimeType).toLowerCase().startsWith('image/')) return true;
  const path = String(url || '').split(/[?#]/, 1)[0].toLowerCase();
  return /\.(?:avif|gif|jpe?g|png|webp)$/.test(path);
}

function openLibraryDocument({ url, item, title, color, references, shareUrl, watermark = true }) {
  if (isImageDocumentUrl(url, item?.documentMimeType)) {
    document.dispatchEvent(new CustomEvent('sccd:open-lightbox', {
      detail: {
        media: [{ type: 'image', src: url, thumb: item?.cover || url }],
        index: 0, title, color, references, shareUrl, watermark,
      },
    }));
    return;
  }
  document.dispatchEvent(new CustomEvent('sccd:open-pdf', {
    detail: { pdfUrl: url, title, color, references, shareUrl, watermark, cover: (item && item.cover) || '' },
  }));
}

// 從某 host（award / activity item）點進 lightbox/PDF 時，popover 不該再 ref 回那個 host（避免循環）。
// 同 activities 的 getPdfRefSources({excludeSection,excludeItemId})，但統一處理 href(award) 與 section/itemId(activity) 兩種 ref。
// host = { awardId } 或 { section, itemId }；無 host（直接從 Files/Press panel 開）→ 不排除、ref 到所有來源。
function excludeHostFromRefs(refs, host) {
  if (!host || !Array.isArray(refs)) return refs || [];
  return refs.filter(r => {
    if (!r) return false;
    // award host：排除指向該 award 的 href chip（library.html#a-YYYY-NN）
    if (host.awardId && r.href && r.href.endsWith('#' + host.awardId)) return false;
    // activity host：排除指向該 section+itemId 的 ref
    if (host.section && host.itemId && r.section === host.section && r.itemId === host.itemId) return false;
    return true;
  });
}

// ref row 點擊分派（同 activities ref 行為）：
//   document → PDF viewer（sccd:open-pdf，cross-ref 自動反查來源 — 同 files panel 點擊）
//   press    → media lightbox（sccd:open-lightbox）；只有 PDF 時退 PDF viewer — 同 press panel 點擊
//   activities → <a> click 走 router SPA 換頁到 activities deep-link（library 頁無 __sccdNavigateToItem）
function bindAwardRefRowClick(row) {
  row.addEventListener('click', async (e) => {
    e.stopPropagation();
    const color = SCCDHelpers.getRandomAccentColor();
    // 從本 award 點進 lightbox → popover 排除「ref 回本 award」的循環項（同 activities 的 host 排除；user 2026-06-15）
    const host = row.dataset.refHostAward ? { awardId: row.dataset.refHostAward } : null;

    const pdfUrl = row.dataset.refPdfUrl;
    if (pdfUrl) {
      const title = { en: row.dataset.refTitleEn || '', zh: row.dataset.refTitleZh || '' };
      // 該 file 自己的手填 references（含 award 反向 ref → viewer 內可 ref 回得獎紀錄）也 union 進去
      const files = await loadFilesDataCached().catch(() => []);
      const fileItem = (Array.isArray(files) ? files : []).find(f => f.pdfUrl === pdfUrl);
      const auto = isImageDocumentUrl(pdfUrl)
        ? []
        : await (await import('./pdf-cross-ref-index.js')).getPdfRefSources(pdfUrl);
      const references = excludeHostFromRefs(unionRefs(auto, await resolveLibManualRefs(fileItem)), host);
      const shareUrl = libShareUrl(fileItem && fileItem.id && `f-${fileItem.id}`);
      openLibraryDocument({ url: pdfUrl, item: fileItem, title, color, references, shareUrl });
      return;
    }

    const pressId = row.dataset.refPressId;
    if (pressId) {
      const press = await loadPressDataCached().catch(() => []);
      const item = (Array.isArray(press) ? press : []).find(p => String(p.id) === String(pressId));
      if (!item) return;
      const title = { en: item.titleEn || '', zh: item.titleZh || '' };
      // press 只吃 PDF + 影片（images 已移除 2026-08-20）：有影片→media lightbox、否則 PDF→viewer（同 press panel 點擊）
      const vidList = (item.videoUrls && item.videoUrls.length) ? item.videoUrls : (item.videoUrl ? [item.videoUrl] : []);
      const media = [];
      vidList.forEach(url => {
        const m = videoMediaFromUrl(url, '');
        if (m) media.push(m);
      });
      if (media.length) {
        const references = excludeHostFromRefs(await resolveLibManualRefs(item), host);
        document.dispatchEvent(new CustomEvent('sccd:open-lightbox', { detail: { media, index: 0, title, color, references } }));
      } else if (item.pdfUrl) {
        const { getPdfRefSources } = await import('./pdf-cross-ref-index.js');
        const auto = await getPdfRefSources(item.pdfUrl);
        const references = excludeHostFromRefs(unionRefs(auto, await resolveLibManualRefs(item)), host);
        // press 無浮水印 → 更高 canvas 上限＋裁頂封面當馬賽克墊圖（同 press panel 點擊）
        document.dispatchEvent(new CustomEvent('sccd:open-pdf', { detail: { pdfUrl: item.pdfUrl, title, color, references, shareUrl: libShareUrl(item.id), cover: item.cover || '', maxCanvasDim: 16384, coverAspect: 1.5, autoRead: true } }));
      }
      return;
    }

    const albumId = row.dataset.refAlbumId;
    if (albumId) {
      const albums = await loadAlbumItemsCached().catch(() => []);
      const item = (Array.isArray(albums) ? albums : []).find(a => String(a.id) === String(albumId));
      if (!item || !item.media || !item.media.length) return;
      const title = { en: item.titleEn || '', zh: item.titleZh || '' };
      const references = excludeHostFromRefs(await resolveLibManualRefs(item), host);
      document.dispatchEvent(new CustomEvent('sccd:open-lightbox', { detail: { media: item.media, index: 0, title, color, references, shareUrl: libShareUrl(item.id && `album-${item.id}`) } }));
      return;
    }

    const section = row.dataset.refSection;
    if (!section) return;
    const itemId = row.dataset.refItem;
    const a = document.createElement('a');
    // ⚠️ href 要用 pathname 形式不能用 sitePath()（完整 http URL 會被 router 攔截器當外部連結放行 → 整頁重載、
    //    fromUserNav=false 導航動畫不播）；SITE_BASE_PATHNAME 前綴讓子路徑部署也成立
    a.href = `${SITE_BASE_PATHNAME}pages/activities.html?section=${encodeURIComponent(section)}${itemId ? `&item=${encodeURIComponent(itemId)}` : ''}`;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  });
}

// ── Awards Panel ──────────────────────────────────────────────────────────────

// 點 award row → 點擊處冒一個隨機 award icon，scale pop-in 再 pop-out 消失（user 2026-06-22：消失走 scale 不是 opacity）
// position:fixed 貼點擊座標 + GSAP xPercent/yPercent 置中（與 scale 同 transform matrix，不另用 CSS translate）
const AWARD_ICON_COUNT = 5; // website-icons/Award_Icons/award_cursor_1..5.svg
let _lastAwardIconN = 0;     // 防連續同圖：下一個永遠不跟上一個一樣（user 2026-06-22）
function spawnAwardIcon(x, y) {
  if (typeof gsap === 'undefined') return;
  let n;
  do { n = Math.floor(Math.random() * AWARD_ICON_COUNT) + 1; } while (n === _lastAwardIconN);
  _lastAwardIconN = n;
  // CSS mask + background-color 跟「library 卡」走（非 page）：色由 .award-spawn-icon class 控（library.css）：
  // mode1/2 卡匹配 page → theme-fg（黑/白）；mode3 卡是反色島(深卡/淺卡與 page 相反) → theme-fg-inverse（亮 hue
  // 白/暗 hue 黑）＝卡的對比字色。元素 fixed 在 body 上吃不到 #library-card 的 --lib-fg，故走 class override。
  // 原本 inline bg-color:var(--theme-fg)＝跟 page，反色島深卡上冒黑圖看不見（user 2026-06-27）。
  const url = sitePath(`website-icons/Award_Icons/award_cursor_${n}.svg`);
  const el = document.createElement('span');
  el.className = 'award-spawn-icon';
  el.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:30px;height:30px;display:block;pointer-events:none;z-index:10000;-webkit-mask:url('${url}') center/contain no-repeat;mask:url('${url}') center/contain no-repeat;`;
  // mode3（user 2026-10-01，取代上述 fg-inverse 黑白）：點擊當下抓大背景色定色——--theme-bg 由 theme-toggle 每幀寫在
  //   :root inline，讀 inline 值＝不觸發 computed 讀；寫成 icon 自己的 inline 色＝飛行途中不跟著輪轉
  if (document.body.classList.contains('mode-color')) {
    el.style.backgroundColor = document.documentElement.style.getPropertyValue('--theme-bg');
  }
  document.body.appendChild(el);
  // 往四周直線飛出（user 2026-08-12：拋物線改直線放射，方向隨機 360° → 往四周散）：
  // scale 0→1 pop-in（back 過衝）再→0 收掉（不碰 opacity，消失效果保留）。
  const ang  = Math.random() * Math.PI * 2;             // 隨機方向 0~360°
  const dist = 40 + Math.random() * 30;                 // 飛出距離 40~70
  const dx   = Math.cos(ang) * dist;
  const dy   = Math.sin(ang) * dist;
  // 旋轉（user 2026-08-12）：起始就設好一個隨機傾角 ±0~30°，飛行途中不再轉（原本出現期間轉 30° 已移除）。
  // 走 GSAP rotation（與 xPercent/yPercent 同 transform compose，置中不被轉掉）。
  const rot = (Math.random() < 0.5 ? -1 : 1) * (Math.random() * 30);
  gsap.timeline({ onComplete: () => el.remove() })
    .fromTo(el, { xPercent: -50, yPercent: -50, scale: 0, x: 0, y: 0, rotation: rot },
                { scale: 1, duration: 0.18, ease: 'back.out(1.8)' }, 0)
    .to(el, { x: dx, y: dy, duration: 0.66, ease: EASE.enterSoft }, 0)       // 直線射出、減速
    .to(el, { scale: 0, duration: DUR.micro, ease: EASE.exitSoft }, 0.46);         // 收掉
}

// Awards ticker 的獎項 logo：Directus singleton library_award_logos 的 logos（Files-multiple M2M）。
// 後台 junction（library_award_logos_files）有 sort 欄 → deep[logos][_sort]=sort 依後台拖曳順序回傳。
// 失敗/空 → []（ticker 不出 logo；本地 awardsImages 已退場）。
async function fetchAwardLogos() {
  try {
    const url = `${CMS_API_BASE}/library_award_logos?fields=logos.directus_files_id.filename_disk&deep[logos][_sort]=sort`;
    const logos = (await fetchCmsJson(url))?.logos;   // 帶逾時：awards 清單要等它回來才渲染，掛住會連帶卡住整個 panel
    if (!Array.isArray(logos) || logos.length === 0) throw new Error('CMS empty');
    return logos.map(j => j?.directus_files_id?.filename_disk).filter(Boolean)
      .map(cdnUrl);   // CloudFront：離線 webp 轉檔後即 webp、SVG 亦直接 serve
  } catch (cmsErr) {
    console.warn('[awards] Directus logos 抓取失敗/無資料：', cmsErr.message);
    return [];
  }
}

// award 資料（records + Directus logos + 已 resolve 的 refs）module 快取，對齊 press/files/album：
// Directus M2A references 深取：library_awards 允許 ref documents/press/album，2026-08-03 起 album 也接了
// （library_album 已透過 loadOthersAlbum 接上 Directus，M2A 選的 row 跟前台 album 面板渲染的是同一顆 id）。
const AWARD_REF_FIELDS = [
  'references.collection',
  'references.item:library_documents.id', 'references.item:library_documents.titleEn', 'references.item:library_documents.titleZh', 'references.item:library_documents.pdf.filename_disk', 'references.item:library_documents.pdfLink',
  'references.item:library_press.id', 'references.item:library_press.titleEn', 'references.item:library_press.titleZh',
  'references.item:library_album.id', 'references.item:library_album.titleEn', 'references.item:library_album.titleZh', 'references.item:library_album.images.directus_files_id',
].join(',');

// 一筆 M2A ref {collection, item:{id,titleEn?,titleZh?,pdf?,images?}} → resolveAwardRef 認得的同一種 { kind, ... } shape。
// press 的 pressId 要補 `press-` 前綴，因為 loadPressDataCached()（下方點擊分派用）不管 Directus 或本地 fallback
// 產出的 press.id 都是 `press-<id>` 格式，沒補前綴會查不到目標（同 activities-source.js 的 press href 對齊問題）；
// album 的 albumId 不加前綴——loadAlbumItemsCached() pool 進來的各來源 item.id 本來就是裸值（同本地 album JSON 慣例）。
function remapAwardRef(r) {
  const it = (r && typeof r.item === 'object' && r.item) ? r.item : {};
  const id = it.id;
  if (!id) return null;
  switch (r.collection) {
    case 'library_documents': {
      const pdfUrl = pdfOpenUrl(it.pdfLink, it.pdf);   // pdfLink 優先，否則上傳檔走 CloudFront（見 pdf-url.js，與 mapDirectusFilesRow / cross-ref 共用）
      return pdfUrl ? { kind: 'document', labelEn: AWARD_REF_TYPE_LABELS.document.en, labelZh: AWARD_REF_TYPE_LABELS.document.zh, titleEn: it.titleEn || '', titleZh: it.titleZh || '', pdfUrl } : null;
    }
    case 'library_press':
      return { kind: 'press', labelEn: AWARD_REF_TYPE_LABELS.press.en, labelZh: AWARD_REF_TYPE_LABELS.press.zh, titleEn: it.titleEn || '', titleZh: it.titleZh || '', pressId: `press-${id}` };
    // 沒圖的相簿沒東西可開，比照 document 沒 pdf 的略過規則（同本地 resolveAwardRef 舊行為）
    case 'library_album':
      return Array.isArray(it.images) && it.images.length
        ? { kind: 'album', labelEn: AWARD_REF_TYPE_LABELS.album.en, labelZh: AWARD_REF_TYPE_LABELS.album.zh, titleEn: it.titleEn || '', titleZh: it.titleZh || '', albumId: id }
        : null;
    default: return null;
  }
}
const remapAwardRefs = (arr) => Array.isArray(arr) ? arr.map(remapAwardRef).filter(Boolean) : [];

// 一筆得獎的國家（ISO code 陣列；多國＝多面國旗）：國旗欄與國家篩選共用
const awardFlags = item => Array.isArray(item.flag) ? item.flag : item.flag ? [item.flag] : [];

// Directus library_awards row → renderItems 吃的 shape（欄位對齊 records.json 慣例的 xxx_en/xxx 雙語鍵）。
// 後台欄位叫 category（避免跟 collection 名 award 混淆）映射回前台既有的 award_en/award。
// id 加 `a-` 前綴＝ deep-link hash 需要（同 resolveInitialTabFromHash 的 #a-* 規則、對齊 press 面板 `press-${id}` 慣例）。
function mapDirectusAwardRow(row) {
  return {
    id: row.id != null ? `a-${row.id}` : undefined,
    // country 2026-09-13 起 csv 多選（API 回陣列、多國＝多面國旗）；舊 localStorage 快取／records.json 可能還是 'tw' 字串
    flag: Array.isArray(row.country) ? row.country.filter(Boolean)
        : row.country ? String(row.country).split(',').map(s => s.trim()).filter(Boolean) : [],
    year: row.year,
    competition_en: row.competitionEn || '', competition: row.competitionZh || '',
    // 主辦單位／獎項類別／名次 2026-08-25 起改 repeater（可多筆 {en,zh}）；scalar 欄保留作舊資料 / records.json fallback。
    categories: Array.isArray(row.categories) ? row.categories.map(o => ({ en: o.en || '', zh: o.zh || '' })) : [],
    ranks: Array.isArray(row.ranks) ? row.ranks.map(o => ({ en: o.en || '', zh: o.zh || '' })) : [],
    organizers: poolOrgs(row.orgs),  // 主辦單位從單位庫選（國家跟著單位）
    award_en: row.categoryEn || '', award: row.categoryZh || '',
    rank_en: row.rankEn || '', rank: row.rankZh || '',
    // winners repeater（可多人，打字；都是學生、不進人名庫，user 2026-11-17）→ normalizeWinners 認得的 {en,zh} 陣列
    winners: Array.isArray(row.winners) ? row.winners.map(w => ({ en: w.nameEn || '', zh: w.nameZh || '' })) : [],
    _resolvedRefs: remapAwardRefs(row.references),
  };
}

// Directus 回的是扁平列表，awards 面板渲染吃 records.json 同款 year-grouped [{year,items}]（同 activities-source groupByYear）。
function groupAwardsByYear(items) {
  const byYear = new Map();
  items.forEach(it => {
    const y = it.year ?? '—';
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(it);
  });
  return [...byYear.entries()]
    .sort((a, b) => (Number(b[0]) || -Infinity) - (Number(a[0]) || -Infinity))
    .map(([year, yearItems]) => ({ year, items: yearItems }));
}

// fetch + resolve 一次，之後切 panel / 跨 SPA 換頁回 library 都重用（原本每次 initAwardsPanel 都重 fetch）。
// 後台（library_awards）是唯一來源：失敗且無 localStorage 快取 → 空清單（本地 records.json 已退場，user 2026-10-04）。
let _awardsDataPromise = null;
// localStorage 快取（user 2026-09-13）：真資料 670 筆、變動頻率低 → 有快取就先渲染（零等待），背景 fetch
// revalidate、資料真的變了才更新快取＋latest-wins 重渲染（_awardsRerender）＝「後台編輯硬重整即生效」不破。
// 存 raw Directus rows（含 deep references）而非 mapped shape：map/group 便宜，前台 mapping 演進時舊快取自動吃新版。
const AWARDS_LS_KEY = 'sccdAwardsCacheV2';  // V2＝主辦單位改讀單位庫（V1 存的舊 rows 沒有 orgs）
const readAwardsCache = () => {
  try { const rows = JSON.parse(localStorage.getItem(AWARDS_LS_KEY) || 'null'); return Array.isArray(rows) && rows.length ? rows : null; }
  catch { return null; }
};
const writeAwardsCache = (rows) => { try { localStorage.setItem(AWARDS_LS_KEY, JSON.stringify(rows)); } catch { /* quota / 私隱模式：略過，退回每次 fetch */ } };
const rowsToRecords = (rows) => groupAwardsByYear(rows.map(mapDirectusAwardRow));
// 背景 revalidate 可能比 initAwardsPanel 定義 _awardsRerender 更早回來 → 暫存，panel init 尾端補收
let _awardsFreshRecords = null;

function loadAwardsDataCached() {
  if (_awardsDataPromise) return _awardsDataPromise;
  _awardsDataPromise = (async () => {
    const awardsImages = await fetchAwardLogos();

    const fetchRows = () => fetchCmsRows(`${CMS_API_BASE}/library_awards?fields=*,${AWARD_REF_FIELDS},${POOL_ORG_FIELDS}&sort=-year,sort&limit=-1`);

    const cachedRows = readAwardsCache();
    if (cachedRows) {
      // 快取先行；背景 revalidate（失敗靜默留快取——快取本身就是上次成功真資料）
      fetchRows().then(rows => {
        if (JSON.stringify(rows) === JSON.stringify(cachedRows)) return;
        writeAwardsCache(rows);
        const records = rowsToRecords(rows);
        _awardsDataPromise = Promise.resolve({ records, awardsImages });
        _awardsFreshRecords = records;
        if (typeof _awardsRerender === 'function') _awardsRerender(records);
      }).catch(() => {});
      return { records: rowsToRecords(cachedRows), awardsImages };
    }

    let realRecords;
    try {
      const rows = await fetchRows();
      writeAwardsCache(rows);
      realRecords = rowsToRecords(rows);
    } catch (cmsErr) {
      console.warn('[awards] Directus 抓取失敗/無資料：', cmsErr.message);
      realRecords = [];
    }
    return { records: realRecords, awardsImages };
  })();
  return _awardsDataPromise;
}

async function initAwardsPanel(onEntranceDoneCallback) {
  try {
    ensureFlagIconsCss();
    const { records, awardsImages } = await loadAwardsDataCached();
    await firstLibRenderReady(); // deep-link 進場時延到 entrance-done 才 render（未 arm＝即刻過）

    const listEl = document.getElementById('library-awards-list');
    if (!listEl) return;

    // 點列上任何位置 → 冒隨機 award icon。capture 階段：ref toggle 的 stopPropagation 擋不到
    // listEl 在 #page-content 內，換頁 innerHTML swap 連 listener 一起換掉 → 不洩漏，免註冊 cleanup
    // ⚠️ 點「展開的 ref 區」(.award-ref-wrap) 不冒 award icon（user 2026-06-23：點 ref bar 不該出現 award icon）。
    //    capture 階段在 ref toggle stopPropagation 之前跑，故這裡要自己擋（同 toggle 的 .award-ref-wrap 排除）。
    listEl.addEventListener('click', (e) => {
      if (e.target.closest('.award-ref-wrap')) return;
      if (e.target.closest('.award-record-item')) spawnAwardIcon(e.clientX, e.clientY);
    }, true);

    // ── 渲染 ──
    // 手機＋矮橫向（user 2026-10-27 直向；2026-10-30 gate 同）＋觸控的桌面排版（iPad 橫向，user 2026-10-31：桌面 6 欄在 1180 寬
    // 擠到 45／27px、hover 才讀得到的 marquee 觸控用不了）：主列只出獎名＋得獎人，主辦／名次收進 chevron 展開區（ref 之上）；
    // 樣式 library.css 手機段的 award 區塊（media 多了 touch-desktop 那段）
    const portraitDetail = SCCDHelpers.isMobileLayout() || SCCDHelpers.isCoarsePointer();
    // 每行包 .award-cell-line > .award-cell-inner：矮橫向窄欄 crop 時逐行 marquee 用
    //（applyMarqueeOverflow row/inner 結構；桌面/直向無對應 CSS＝純多一層 span 零視覺差）
    const cellLine = (txt, weight) =>
      `<span class="award-cell-line"${weight ? ` style="font-weight:${weight};"` : ''}><span class="award-cell-inner">${txt}</span></span>`;
    // 缺語言不輸出空行——空 cellLine 仍佔一個 line-height，會把單語 cell 撐滿列高、align-self 置中失效
    const bilingualBold = (en, zh) => (en ? cellLine(en, 'var(--font-weight-bold)') : '') + (zh ? cellLine(zh, 'var(--font-weight-bold)') : '');
    // 主辦單位／獎項類別／名次可為 repeater 陣列 [{en,zh}]（Directus）或舊 scalar（records.json）；
    // 統一成陣列，每筆各自 bilingual 疊放在同一 cell（獨立 repeater、不跟隔壁欄配對對齊，user 2026-08-25 定案）。
    const toBiList = (arr, en, zh) =>
      (Array.isArray(arr) && arr.length) ? arr.filter(o => o.en || o.zh)
        : (en || zh) ? [{ en, zh }] : [];

    let latestFirst = true;
    const getSorted = () => latestFirst ? records : [...records].reverse();

    // Winners normalize：支援新 schema `winners:[{en,zh}]` 與舊 `winner_en`/`winner` 單人
    // 回傳統一 array of {en, zh}，至少 1 筆
    const normalizeWinners = (item) => {
      if (Array.isArray(item.winners) && item.winners.length) {
        return item.winners.map(w => ({ en: w.en || w.winner_en || '', zh: w.zh || w.winner || '' }));
      }
      return [{ en: item.winner_en || '', zh: item.winner || '' }];
    };

    // 水平 track marquee 內容（得獎人 + 主辦/類別/名次共用同結構＝同 CSS＋同 applyWinnersHMarquee 橫捲＋同 hover 回彈）：
    // 每筆＝一個 .award-winner-pair（EN 上 ZH 下，各含 .award-marquee-inner 供手機逐行 marquee）。桌面多筆整位橫捲、
    // 單筆靜態；手機直排。bold 只給得獎人（原本 700）。pairs 間 gap 由 CSS 撐開，避免文字黏一起。
    const buildHMarqueeTrack = (list, bold) => {
      const w = bold ? ' style="font-weight:var(--font-weight-bold);"' : '';
      const pairs = list.map(o => {
        const enHtml = o.en ? `<div class="award-winner-en"${w}><span class="award-marquee-inner">${o.en}</span></div>` : '';
        const zhHtml = o.zh ? `<div class="award-winner-zh"${w}><span class="award-marquee-inner">${o.zh}</span></div>` : '';
        return `<div class="award-winner-pair">${enHtml}${zhHtml}</div>`;
      }).join('');
      return `<div class="award-winners-track">${pairs}</div>`;
    };
    const buildWinnersHtml = (winners) => buildHMarqueeTrack(winners, true);
    // 主表 marquee cell（主辦/類別/名次）：套 .award-winners viewport → 跟得獎人欄一模一樣的 marquee 行為
    const hmarqueeCell = (list, extraCls = '') => `<div class="award-winners flex flex-col${extraCls}" style="min-width:0;">${buildHMarqueeTrack(list, false)}</div>`;
    // 單語清單（每筆都缺中或缺英＝單行）→ cell 垂直置中（同得獎人 zh-only 規則，user 2026-09-13）
    const isSingleLangList = (list) => list.length > 0 && list.every(o => !!o.en !== !!o.zh);

    // 多獲獎者水平 marquee：每位獲獎者佔滿整個 col 寬，整位整位滾（不會卡到一半）
    // viewport = grid col 寬 → 量 view.offsetWidth 當作 pair 寬，強制 set 到每個 pair
    // 滾動距離 = pairW × pairs.length（=複製前 track 寬），複製一份接合 seamless loop
    // 手機（< 768）：pair 不 viewport-wide（會異常慢），改自然寬度排列 + 純 CSS marquee
    //                CSS marquee keyframe = translateX(-50%) 配合複製一份 seamless；duration 依名字數線性放大
    function applyWinnersHMarquee(/** @type {HTMLElement[]} */ scopes) {
      // 矮橫向欄寬同手機一樣窄 → 走手機分支（直排 + 個別 marquee，不整位橫排）；觸控桌面排版同（收合列模板，portraitDetail）
      const isMobile = SCCDHelpers.isMobileLayout() || SCCDHelpers.isCoarsePointer();
      const SECONDS_PER_WINNER = isMobile ? 3 : 2.5;
      // 讀寫分離（2026-09-15 search 卡頓戰役）：舊版逐 view「寫 reset → 讀 offsetWidth → 寫 dual-copy」，
      // 每 view 一次 forced reflow——每列 2~3 個 .award-winners cell × 670 列＝千餘次全表 reflow，
      // search 首鍵同步全建後的量測就是秒級凍結（同 marquee-overflow 檔頭 2026-07-10 教訓）。
      // 改三段：①全寫 reset ②全讀量寬 ③全寫 dual-copy＋vars → 整包固定 ~2 次 reflow、與列數無關。
      // 附帶好處：②段量測時所有 view 都已還原乾淨單份，「跨 cell 舊 inline 寬互相撐歪」在單次呼叫內不再發生
      // （resize 多輪 spaced 重量照舊保留，見 remeasureAwardMarquees 註解——跨呼叫的 fr 欄寬鬆弛仍需要）。
      const views = [];
      scopes.forEach(s => s.querySelectorAll('.award-winners').forEach(viewport => {
        const view = /** @type {HTMLElement} */ (viewport);
        // 得獎人欄 2026-09-13 改「全員從上到下直排、列高自然撐高」（user）：不再整位橫捲。
        // 長名字由 applyAwardMarquees 的 :not(.is-hmarquee) 行級 hover marquee 接手；
        // 主辦／名次 cell 2026-10-01 也改直排（user「多個主辦方跟人名一樣往下排」，模板掛同一 class）
        // → 目前三欄全掛 award-winners-col，下面整位橫捲（is-hmarquee）路徑已無 cell 走到。
        if (view.classList.contains('award-winners-col')) return;
        const track = /** @type {HTMLElement | null} */ (view.querySelector('.award-winners-track'));
        if (track) views.push({ view, track });
      }));
      if (!views.length) return;

      // ① 全寫：reset——idempotent：本函式可被 showLibPanel 重跑（_awardsMarqueeInit）。
      // 首次記乾淨 track HTML（單份、無 inline width），重跑時先還原再重套，避免複製份疊加。
      views.forEach(({ view, track }) => {
        if (view._hmOrig == null) {
          view._hmOrig = track.innerHTML;
        } else if (view.classList.contains('is-hmarquee')) {
          // 只還原 ③ 改過的：非 hmarquee 的 track 重寫會換掉 .award-marquee-inner，hover 中的
          // bindMarqueeReturn tween 還鎖著舊節點 → 載入後幾輪重量時跑馬燈「出現又停住」（2026-09-28）
          track.innerHTML = view._hmOrig;
          view.classList.remove('is-hmarquee');
          view.style.removeProperty('--hmarquee-distance');
          view.style.removeProperty('--hmarquee-duration');
        }
      });

      // 手機 v5（2026-06-10）：award 改 3 欄版型，得獎人在第 3 欄垂直 stack（CSS .award-winners-track flex-column）。
      // 不橫向 marquee、不複製 track（複製會讓多得獎人各顯示兩次）——reset 完即收工。
      if (isMobile) return;

      // ② 全讀：pairs 數 + viewport 寬（= grid col 寬，當作每位獲獎者佔的單位寬度）。
      // 首次 render 時若卡片尚未 sized（SPA 重訪 fetch cached 太快 resolve）→ 桌面 offsetWidth=0
      // → 跳過不套 marquee（多名得獎者擠成一團，user 2026-06-05）；panel 顯示後 _awardsMarqueeInit 重量才會對。
      const jobs = [];
      views.forEach(({ view, track }) => {
        const pairs = /** @type {HTMLElement[]} */ ([...track.querySelectorAll('.award-winner-pair')]);
        if (pairs.length <= 1) return;
        const pairW = view.offsetWidth;
        if (!pairW) return;
        jobs.push({ view, track, pairs, pairW });
      });

      // ③ 全寫：pair 寬（取代 padding-right gap，靜止時剛好顯示一位）+ dual-copy seamless loop + vars
      jobs.forEach(({ view, track, pairs, pairW }) => {
        pairs.forEach(p => { p.style.width = `${pairW}px`; p.style.paddingRight = '0'; });
        // 滾動距離 = N 位獲獎者寬度（= 複製前的 track 寬）
        const distance = pairW * pairs.length;
        // 取乾淨單份：① 不再還原非 hmarquee 的 track，裡面可能帶 applyMarqueeOverflow 的雙份文字
        const origHtml = view._hmOrig;
        track.innerHTML = origHtml + origHtml;
        // innerHTML reset 後新 pair 也要 set 寬（這次包含複製份）
        track.querySelectorAll('.award-winner-pair').forEach(p => {
          /** @type {HTMLElement} */ (p).style.width = `${pairW}px`;
          /** @type {HTMLElement} */ (p).style.paddingRight = '0';
        });
        view.classList.add('is-hmarquee');
        view.style.setProperty('--hmarquee-distance', `-${distance}px`);
        view.style.setProperty('--hmarquee-duration', `${pairs.length * SECONDS_PER_WINNER}s`);
        // 桌面 hover 放開平滑回彈：只綁一次（applyWinnersHMarquee 會重跑；enter lazy 讀當下 distance 故重量自動對）
        const item = /** @type {HTMLElement|null} */ (view.closest('.award-record-item'));
        if (item && !item._awardHmBound) registerPageCleanup(bindAwardWinnersReturn(item));
      });
    }

    // award row 與 ref 列共用同一組欄位模板，確保「ref label 對齊競賽名稱欄、ref title 對齊主辦單位欄」（user 2026-06-13 六輪）。
    // 6 欄（user 2026-09-12 移除「獎項／分類」欄，把它的 1.3fr 併給競賽名稱→加寬 title；10-02 得獎人 1→0.6fr、
    //   讓出的 0.4fr 給競賽名稱，總 fr 不變＝主辦／名次實寬不動；長名字有 hover marquee）：
    //   flag(1.5em) 競賽名稱(4.2fr) 主辦單位(2.5fr) 名次(1fr) 得獎人(0.6fr) ref鈕(1.5em)
    // 手機／矮橫向欄寬與 gap 由 library.css 手機段 !important 蓋掉，這裡只管桌面
    const AWARD_GRID = `grid-template-columns: 1.5em 4.2fr 2.5fr 1fr 0.6fr 1.5em; gap: 0 2rem;`;
    // ref 展開列：版型沿用 list-ref-btn（hover 黑底），但 grid 改用 AWARD_GRID 對齊主表 —
    // 箭頭 icon 落國旗欄(col 1)、label/title 從「競賽名稱」欄(col 2)起算往右展開對齊 award 名稱。
    const escAttr = s => String(s || '').replace(/"/g, '&quot;');
    // hostAwardId = 此 ref row 所在的 award id → 點 document/press ref 開 lightbox 時當 host 排除（popover 不 ref 回本 award）
    const buildRefRowsHtml = (refs, hostAwardId) => refs.map(r => {
      const dataAttrs = r.kind === 'document'
        ? `data-ref-pdf-url="${escAttr(r.pdfUrl)}" data-ref-title-en="${escAttr(r.titleEn)}" data-ref-title-zh="${escAttr(r.titleZh)}"`
        : r.kind === 'press'
        ? `data-ref-press-id="${escAttr(r.pressId)}"`
        : r.kind === 'album'
        ? `data-ref-album-id="${escAttr(r.albumId)}"`
        : `data-ref-section="${escAttr(r.section)}" data-ref-item="${escAttr(r.itemId)}"`;
      return `
        <button class="list-ref-btn award-ref-row cursor-pointer border-none w-full text-left" style="display:grid;${AWARD_GRID}align-items:start;padding:var(--spacing-xs) var(--spacing-sm);" data-ref-host-award="${escAttr(hostAwardId)}" ${dataAttrs}>
          <div class="flex justify-start" style="grid-column:1;padding-top:0.25em;">
            <span class="icon icon-ref-list icon-xs"></span>
          </div>
          <div class="flex flex-col min-w-0" style="grid-column:2 / -2;">
            ${r.labelEn || r.labelZh ? `<div class="list-ref-label mb-en-zh-s">
              ${r.labelEn ? `<p class="text-xs">${r.labelEn}</p>` : ''}
              ${r.labelZh ? `<p class="text-xs">${r.labelZh}</p>` : ''}
            </div>` : ''}
            ${r.titleEn ? `<div class="list-title-marquee"><p class="text-xs font-bold">${r.titleEn}</p></div>` : ''}
            ${r.titleZh ? `<div class="list-title-marquee"><p class="text-xs font-bold">${r.titleZh}</p></div>` : ''}
          </div>
        </button>`;
    }).join('');

    // 收合單一 award ref 手風琴 + 清底色。instant=無動畫（切 panel reset 用）；動畫版＝開新項時先收其他項。
    function collapseAwardItem(item, { instant = false, matchOpen = false } = {}) {
      const wrap = /** @type {HTMLElement | null} */ (item.querySelector('.award-ref-wrap'));
      if (!wrap || wrap.dataset.open !== '1') return;
      wrap.dataset.open = '';
      const chevron = item.querySelector('.award-ref-toggle .icon');
      const cleanup = () => {
        delete item.dataset.refOpen;
        item.style.removeProperty('--item-color');
        item.style.removeProperty('--item-color-deep');
        SCCDHelpers.setInlineBg(item, '');
        delete item.dataset.accentHex;
      };
      if (instant || typeof gsap === 'undefined') {
        if (typeof gsap !== 'undefined') { gsap.killTweensOf(wrap); if (chevron) gsap.set(chevron, { rotation: -90 }); }
        wrap.style.height = '0';
        cleanup();
      } else {
        if (chevron) gsap.to(chevron, { rotation: -90, duration: DUR.fast, overwrite: true });
        // matchOpen＝「開新項同時收舊項」路徑：收合 ease/duration 必須跟開新 wrap 的 tween 完全一致（enterSoft），
        // 兩條 tween 逐幀高度互相抵銷、list 淨高度單調變化。原本收用 exitSoft（power2.in 慢起步）、開用 enterSoft
        // （power2.out 快起步）＝中段淨高度暫時多出 ~60px 再收回 → 固定高捲動框內 scroll anchoring 補償 scrollTop，
        // 視覺上整個 list 被推上去又彈回（user 2026-09-01 報「list 高度被縮小、定位後又恢復」）。自關維持 exitSoft 倒帶。
        gsap.to(wrap, { height: 0, duration: DUR.medium, ease: matchOpen ? EASE.enterSoft : EASE.exitSoft, overwrite: true, onComplete: cleanup });
      }
    }

    // ── viewport lazy render（2026-09-13，670 筆真資料後對齊 activities 鐵則：首批建滿一屏、
    //    sentinel IO 續建；搜尋／年份篩選／deep-link 需要整份 DOM 時 buildAllRemaining 兜底）──
    const LAZY_FIRST_ITEMS = 30;   // 首批 rows 下限（year group 為單位湊滿）
    // sentinel 每次觸發續建 rows 下限：手機減半（2026-09-20 捲動中一批 30 列的同步建構＝主線程長任務，
    // 撞上捲動幀整頁掉幀、logo ticker 看起來卡）；配 armLazySentinel 的 rootMargin 加大＝每批更便宜、更早開建
    const LAZY_BATCH_ITEMS = window.innerWidth < 768 ? 15 : 30;
    let lazyQueue = [];            // 尚未建 DOM 的 year groups（renderItems 重灌）
    let lazySentinel = null;
    let lazyIO = null;
    let rowIdx = 0;                // 跨 year-block 連續編號，給斑馬列交替（第一個=深格）

    const buildAwardItemHtml = (item) => {
          const zebra = (rowIdx++ % 2 === 0) ? ' list-item-zebra' : ''; // 偶數序(0,2,4…)=深格，第一列即深（class 對齊 activities）
          const winners = normalizeWinners(item);
          const refs = item._resolvedRefs || [];
          const winnerSearch = winners.map(w => `${w.en} ${w.zh}`).join(' ');
          // 主辦單位／獎項類別／名次：repeater（可多筆）→ 統一成陣列（scalar 舊資料當單筆）。
          // 空資料也渲染空 cell 保持欄位結構（auto-flow 不錯位、各列對齊點一致）。user 2026-06-13 六輪。
          const organizers = toBiList(item.organizers, item.organizer_en, item.organizer);
          // 主辦方（國家）：每個主辦方後綴自己的國家（單位庫 country，ISO code）——全站同一表示法（country-names.js withCountry；
          // user 2026-11-18）：中英都有＝EN「&ensp;(CODE)」、ZH「（國名）」；只有一種語言（含中文名＝英文名）＝只那一行、國碼國名並排「(CODE 國名)」
          //（取代 09-13「只有英文→中文行補英文名（中文國名）」）。無 country 則不加尾綴。
          const organizersDisplay = organizers.map(o => withCountry(o.country, o.en, o.zh, '&ensp;'));
          const categories = toBiList(item.categories, item.award_en, item.award);
          const ranks = toBiList(item.ranks, item.rank_en, item.rank);
          const flat = (arr) => arr.map(o => `${o.en} ${o.zh}`).join(' ');
          const searchText = [item.competition_en, item.competition, flat(categories), winnerSearch, flat(ranks), flat(organizers)]
            .filter(Boolean).join(' ').toLowerCase();
          const detailHtml = portraitDetail && (organizers.length || ranks.length)
            ? `<div class="award-detail">${organizers.length ? hmarqueeCell(organizersDisplay, ' award-winners-col') : ''}${ranks.length ? hmarqueeCell(ranks, ' award-winners-col') : ''}</div>`
            : '';
          const hasExpand = refs.length > 0 || !!detailHtml;
          // 有 ref → pointer cursor（暗示可展開）；無 ref → default
          const cursorStyle = hasExpand
            ? `cursor:var(--cursor-pointer);`
            : `cursor:var(--cursor-default);`;
          // ref 鈕：收合態下 chevron（user 2026-06-22）。chevron-list base 朝左：rotate(-90deg)=朝下、90=上（icon.css 註解上下標反了，以此為準）。
          // 整列可點開合（見下方 click handler），chevron 為視覺提示；點它 bubble 到 item 一樣觸發開合。
          const refBtnHtml = hasExpand ? `
            <button class="award-ref-toggle" aria-label="${detailHtml ? '顯示詳細內容' : '顯示相關連結'}"
                    style="background:none;border:none;padding:0;color:inherit;cursor:var(--cursor-pointer);line-height:1;">
              <span class="icon icon-chevron-list icon-s" style="transform:rotate(-90deg);"></span>
            </button>` : '';
          // ref 展開區：item 改 block 後，ref-wrap 是 item 的「滿寬 block child」(對齊 activities .list-content：
          // 乾淨 block、不是 grid-column 1/-1 的 fractional grid item)→ 不靠負 margin 逃逸 item padding，button w-full
          // 完全貼齊容器寬、右緣不再有 sub-pixel 縫。height 0 起始由 toggle 做 accordion 開合。
          // 間距全靜態（user 2026-09-01「padding 不該在 ref 開合時被調整」，對齊 activities 結構）：
          // item 底 padding 移到 .award-row 的 padding-bottom（library.css）→ wrap 貼 item 底邊＝分割線。
          // 開 ref：塊貼齊分割線、與主列文字的縫＝row 自己的 padding-bottom（恆定不動）；
          // 動畫只動 wrap height，無任何 margin/padding tween，list 總高＝原高＋ref 塊、除插入外零位移。
          const refWrapHtml = hasExpand ? `
            <div class="award-ref-wrap" style="height:0;overflow:hidden;">
              <div class="flex flex-col">${detailHtml}${buildRefRowsHtml(refs, item.id)}</div>
            </div>` : '';
          // award-mid 桌面 display:contents → 內 4 cell 落 col 2-5（競賽名稱 / 主辦單位 / 獎項 / 名次）；
          // 手機 flex-column 內部直排。主辦單位插在競賽名稱與獎項之間 = 主表第 3 欄、對齊 ref title 欄。
          // item 改 block（非 grid）：主列 cells 包進 .award-row（grid，吃 padding-left/right:sm 內縮），ref-wrap 是
          // item 的 block child（滿寬、不靠負 margin）。zebra / open accent bg 仍掛 item → 滿格滿寬（item 無水平 padding）。
          // 文字進場＝每欄 cell 包 .award-cell-mask 當自己的窗（user 2026-10-01 方案 A）：舊版整列 .award-row 一起滑
          //   ＝位移是整列高，得獎人名單長的列由下往上時、短欄（競賽名稱）要從整列底部滑過自身下方空白＝像從框外進場。
          //   每欄各滑自己的高度＝都從自己框邊進場。遮罩只在揭露期 clip（item 掛 .award-cell-clip，library.css），
          //   平時 visible＝ref chevron 開合旋轉的角不被切。直接烙在模板＝hide 時不必逐列搬 DOM（670 列）。
          //   外層 .award-row 的 clip-reveal-wrapper 是 09-29 整列滑動時的窗，現已不動、保留無害。
          const winnersCell = `<div class="award-cell-mask"><div class="award-winners award-winners-col flex flex-col${(winners.length === 1 || winners.every(w => w.zh && !w.en)) ? ' award-winners-zh-only' : ''}" style="min-width:0;">${buildWinnersHtml(winners)}</div></div>`;
          return `
            <div class="award-record-item py-[0.5rem]${zebra}"
                 style="font-size: var(--font-size-xs);${cursorStyle}"
                 data-search="${escapeHtml(searchText)}" data-countries="${escapeHtml(awardFlags(item).join(' '))}"${item.id ? ` id="${item.id}"` : ''}>
              <div class="clip-reveal-wrapper" style="overflow-y:clip;overflow-x:visible;"><div class="award-row" data-clip-wrapped="1" style="display:grid;${AWARD_GRID} align-items: center;">
                <div class="award-cell-mask"><div style="display: flex; flex-direction: column; row-gap: 0.25em;">${awardFlags(item).map(f => `<span class="fi fi-${f}" style="width:1.5em;height:1em;display:block;"></span>`).join('')}</div></div>
                <div class="award-mid">
                  <div class="award-cell-mask"><div class="truncate flex flex-col award-cell-hover${(item.competition_en && item.competition) ? '' : ' award-cell-center'}" role="heading" aria-level="3">${bilingualBold(item.competition_en, item.competition)}</div></div>
                  ${portraitDetail ? winnersCell : `
                  <div class="award-cell-mask">${hmarqueeCell(organizersDisplay, ' award-winners-col')}</div>
                  <div class="award-cell-mask">${hmarqueeCell(ranks, (isSingleLangList(ranks) ? ' award-cell-center' : '') + ' award-winners-col')}</div>`}
                </div>
                ${portraitDetail ? '' : winnersCell}
                <div class="award-cell-mask"><div class="award-ref-cell" style="display:flex;justify-content:flex-end;">${refBtnHtml}</div></div>
              </div></div>
              ${refWrapHtml}
            </div>`;
    };

    function buildYearBlock(yearGroup, withMarquee = true) {
      const itemsHtml = (yearGroup.items || []).map(buildAwardItemHtml).join('');
      const html = `
          <div class="year-block" data-year="${yearGroup.year}">
            <div class="press-year-label" style="font-size: var(--font-size-xs); font-weight: var(--font-weight-bold); padding: 0 0 var(--spacing-sm); position: sticky; top: -1px; background: var(--lib-bg); z-index: 2;"><span class="year-label-text">${yearGroup.year}</span></div>
            <div class="flex flex-col">${itemsHtml}</div>
          </div>`;
      if (lazySentinel) lazySentinel.insertAdjacentHTML('beforebegin', html);
      else listEl.insertAdjacentHTML('beforeend', html);
      const block = /** @type {HTMLElement} */ (lazySentinel ? lazySentinel.previousElementSibling : listEl.lastElementChild);
      bindAwardScope(block, withMarquee);
      return block;
    }

    // panel 揭露（playPanelReveal）之後才建的列＝出生即藏、交 revealAwardItems 的 scroll-gate 捲入才進場（同 activities
    // buildOneBatch 的 born-hidden）；舊版續建批出生即可見＝首批 30 列以下全無進場（user 2026-09-29）。揭露前建的首批由
    // playPanelReveal 收；Directus 慢到揭露後才首渲染＝這裡接手首屏逐年進場。deep-link 建到目標（deepLinkBuild）與
    // 飛行窗內（lazyCoversHeld）建的維持出生即顯示（落點不閃藏）。
    const awardsPanel = /** @type {HTMLElement|null} */ (listEl.closest('[id^="lib-panel-"]'));
    let deepLinkBuild = false;
    function buildNextGroups(minItems, withMarquee = true) {
      let built = 0;
      const blocks = [];
      while (lazyQueue.length && built < minItems) {
        built += (lazyQueue[0].items || []).length;
        blocks.push(buildYearBlock(lazyQueue.shift(), withMarquee));
      }
      if (blocks.length && !deepLinkBuild && !lazyCoversHeld() && awardsPanel?.dataset.libChromeShown && awardsPanel.style.display !== 'none') {
        revealAwardItems(blocks.flatMap(b => [...b.querySelectorAll('.award-record-item')]));
      }
    }

    // 搜尋（掃全資料）／年份篩選（目標年可能未建）／deep-link（#a-* 目標列要在 DOM）→ 一次補完。
    // 建 DOM 時不逐批量 marquee（讀寫交錯 thrash）、全建完後對整份量一次。
    function buildAllRemaining() {
      if (!lazyQueue.length) return;
      buildNextGroups(Infinity, false);
      disarmLazySentinel();
      applyAwardMarquees(listEl);
    }

    function disarmLazySentinel() {
      if (lazyIO) { lazyIO.disconnect(); lazyIO = null; }
      if (lazySentinel) { lazySentinel.remove(); lazySentinel = null; }
    }

    function armLazySentinel() {
      disarmLazySentinel();
      if (!lazyQueue.length) return;
      lazySentinel = document.createElement('div');
      lazySentinel.style.height = '1px';
      listEl.appendChild(lazySentinel);
      // root＝inner-scroll 框（#library-awards-scroll 固定高內捲）；rootMargin 提前 800px 續建＝
      // 捲到之前 DOM 已就緒（續建批出生即藏、捲入才進場，見 buildNextGroups）
      lazyIO = new IntersectionObserver((entries) => {
        if (!entries.some(e => e.isIntersecting)) return;
        buildNextGroups(LAZY_BATCH_ITEMS);
        if (!lazyQueue.length) disarmLazySentinel();
      }, { root: listEl.closest('#library-awards-scroll'), rootMargin: window.innerWidth < 768 ? '1200px 0px' : '800px 0px' });
      lazyIO.observe(lazySentinel);
    }
    registerPageCleanup(() => disarmLazySentinel());

    function bindAwardScope(scope, withMarquee = true) {

      // hover：整列 accent 底色（user 2026-06-22 改：對齊 activities list-item；原本是文字變色 highlight）。
      // standard/inverse 隨機三原色 inline bg、mode-color 由 library.css .has-inline-bg 規則翻 theme-fg。
      // ⚠️ 只在桌面綁：手機 tap 會觸發 emulated mouseenter → 底色殘留（user 2026-06-10 #2：手機點 award 不變色）。
      // ref 展開中（data-ref-open）鎖定當下色：不重 roll、離開不清。
      if (SCCDHelpers.isDesktopLayout() && SCCDHelpers.canHover()) {   // 觸控的桌面排版（iPad 橫向）同手機不綁（user 2026-10-31）
        scope.querySelectorAll('.award-record-item').forEach(item => {
          item.addEventListener('mouseenter', () => {
            // 進場還沒揭完（藏著等捲入／文字滑動中＝掛 .award-cell-clip）不上色：accent 底會比內容先冒出來（user 2026-11-04）
            if (item.dataset.refOpen || item.classList.contains('award-cell-clip')) return;
            const color = SCCDHelpers.getRandomAccentColor();
            SCCDHelpers.setInlineBg(item, color);
            item.dataset.accentHex = color;
          });
          item.addEventListener('mouseleave', () => {
            if (item.dataset.refOpen) return;
            SCCDHelpers.setInlineBg(item, '');
            delete item.dataset.accentHex;
          });
        });
      }

      // 整列可點開合（user 2026-06-22：不必點 chevron）+ ref row 點擊分派。
      // 開合對齊 activities：開啟時整列鎖 accent 底 + set --item-color-deep → ref 列底色＝deep accent
      // （共用 .list-ref-btn 規則接手，見 library.css 改後註解）。accordion height 0↔auto 手感不變。
      scope.querySelectorAll('.award-record-item').forEach(item => {
        const wrap = /** @type {HTMLElement | null} */ (item.querySelector('.award-ref-wrap'));
        if (!wrap) return;  // 無 ref → 不可展開、不綁點擊（hover 底色仍套，但無內容可開）
        item.style.cursor = 'var(--cursor-pointer)';
        item.addEventListener('click', (e) => {
          // 點在「展開的 ref 區」內一律不觸發開合（chevron 不跳、award 不收）——
          // 不只 ref row 本身，連 row 之間的 gap / wrap padding 也算（user 2026-06-22：點 award ref 不要觸發 chevron 跳）。
          // ref row 自身點擊照常開 PDF / lightbox / 跳頁（bindAwardRefRowClick）。
          if (/** @type {HTMLElement} */ (e.target).closest('.award-ref-wrap')) return;
          const isOpen = wrap.dataset.open === '1';
          wrap.dataset.open = isOpen ? '' : '1';
          // chevron 跟著開合轉（對齊 activities：開→朝上 90 / 合→朝下 -90；chevron-list base 朝左：90=上、-90=下）。
          // isOpen=展開前的狀態（true=本來開著、這次點是要收）→ 收回朝下 -90、展開朝上 90。
          const chevron = item.querySelector('.award-ref-toggle .icon');
          if (chevron && typeof gsap !== 'undefined') {
            gsap.to(chevron, { rotation: isOpen ? -90 : 90, duration: DUR.fast, overwrite: true });
          }
          if (!isOpen) {
            // 一次只開一個（比照 activities）：開新項前先收其他展開中的 ref
            listEl.querySelectorAll('.award-record-item').forEach(other => {
              if (other !== item) collapseAwardItem(other, { matchOpen: true });
            });
            // 開：立刻鎖 accent 底 + deep ref（同 activities proceedOpen）
            item.dataset.refOpen = '1';
            const color = item.dataset.accentHex || SCCDHelpers.getRandomAccentColor();
            item.dataset.accentHex = color;
            SCCDHelpers.setInlineBg(item, color);
            item.style.setProperty('--item-color', color);
            item.style.setProperty('--item-color-deep', ACCENT_TO_DEEP[color] || color);
          }
          // 收合的底色處理延到收合動畫「完成」才做（對齊 activities closeListHeader：收合期間維持當下色、
          // 不立即吃下一色；收完才清，還在 hover 上就重 roll 一個新色）。refOpen 留到收完才解除，避免收合
          // 期間 mouseleave 把底色清掉。
          const onCloseDone = () => {
            delete item.dataset.refOpen;
            item.style.removeProperty('--item-color');
            item.style.removeProperty('--item-color-deep');
            if (SCCDHelpers.isDesktopLayout() && SCCDHelpers.canHover() && item.matches(":hover")) {   // 觸控的 :hover 點完會黏著＝收合後底色不退（user 2026-11-11 iPad）
              const color = SCCDHelpers.getRandomAccentColor();
              SCCDHelpers.setInlineBg(item, color);
              item.dataset.accentHex = color;
            } else {
              SCCDHelpers.setInlineBg(item, '');
              delete item.dataset.accentHex;
            }
          };
          // ⚠️2026-09-01 定案：無任何 margin/padding tween（見 refWrapHtml 註解）——舊「負 marginBottom 貼齊
          // 分割線」會在開啟過程漸進吃掉 item 底 padding＝user 報「ref 出來時 list 高度縮小一個 padding」；
          // 改為 padding 靜態搬到 .award-row、wrap 本就貼分割線，動畫只動 height。
          // ⚠️2026-09-01 撤掉 scroll-anchor（原試把 item 捲到 #library-awards-scroll 框頂、像 activities）：
          // user 要「固定 list 位置及高度、ref 從 list 裏面原地往下推出」，不要整個 list 捲動重定位
          // （會把 item 自己的標題捲到裁掉，見 user 截圖）→ 維持原地展開：item 不動、ref 往下推、下方列跟著下移。
          // list 外框（#library-awards-scroll）本就固定高（426px）、content 在框內捲，開 ref 不改外框。
          if (typeof gsap !== 'undefined') {
            gsap.to(wrap, {
              // ease 對齊 activities .list-content（開 enterSoft 快起步／收 exitSoft）：flex-end 往下推需快起步，
              // 否則慢起步（power2.inOut）讓盒子先露底部空隙、文字後到＝不同步（user 2026-08-31）。
              height: isOpen ? 0 : 'auto',
              duration: DUR.medium, ease: isOpen ? EASE.exitSoft : EASE.enterSoft, overwrite: true,
              onComplete: isOpen ? onCloseDone : undefined,
            });
          } else {
            wrap.style.height = isOpen ? '0' : 'auto';
            if (isOpen) onCloseDone();
          }
        });
        wrap.querySelectorAll('.award-ref-row').forEach(row => bindAwardRefRowClick(/** @type {HTMLElement} */ (row)));
      });

      // 捲動讓路（2026-09-27 CDP：捲動掉幀第二主因）：sentinel 批天生在捲動幀觸發，建列＋逐列 offsetWidth
      // 量 marquee 同幀＝百 ms 級長任務。建列不能等（內容要出現）、量測可以等（桌面 marquee hover 才跑、
      // 手機自動版晚幾百 ms 起跑無感）→ 捲動中入佇列、捲停後補量。閒置 pump（withMarquee=false）不走這裡。
      if (withMarquee) {
        if (scrollBusyRemaining() > 0) queueScopeMarquees(scope);
        else applyAwardMarquees(scope);
      }
    }

    let mqDeferred = /** @type {HTMLElement[]} */ ([]);
    let mqTimer = 0;
    function queueScopeMarquees(scope) {
      if (!mqDeferred.includes(scope)) mqDeferred.push(scope);  // c-v 逐列 statechange 會對同一組連推多次
      const drain = () => {
        if (!listEl.isConnected) { mqDeferred = []; return; }
        const wait = scrollBusyRemaining();
        if (wait > 0) { mqTimer = setTimeout(drain, wait + 100); return; }
        const scopes = mqDeferred.filter(s => s.isConnected); mqDeferred = [];
        if (scopes.length) applyAwardMarquees(scopes, true);   // 排進來的都是「新建的／剛進渲染範圍的」＝只補還沒量過的列
      };
      clearTimeout(mqTimer);
      mqTimer = setTimeout(drain, 300);
    }
    registerPageCleanup(() => clearTimeout(mqTimer));

    // marquee 量測統一入口（bindAwardScope 逐批＋showLibPanel 重量＋buildAllRemaining 收尾共用）。
    // content-visibility:auto 配套（見 library.css .award-record-item 註解）：量測讀子樹幾何會把「跳過中」的列強制
    // 渲染 → 全表量測（pump finale／fonts.ready／resize／panel show）從 ~70ms 變 1.2s 單任務（headless 實測）。
    // 改逐列分流（2026-12-04；原本逐 year-block：組裡有一列在畫就整組量＝其餘二三十列當場補排版，手機捲停那一下
    // 600～700ms 的長任務就是它）：有畫的列現在量、併成一批；跳過中的（或整個 panel 隱藏、checkVisibility 同樣 false）
    // 等它進渲染範圍再量（contentvisibilityautostatechange → queueUnmeasured，仍走 queueScopeMarquees 對捲動讓路）。
    // 不支援 checkVisibility 的瀏覽器＝c-v 也不支援＝原路全量。
    const CV_OPTS = { contentVisibilityAuto: true };
    // 量過 marquee 的列。沒量過＝還沒畫就被要求量的、量的當下被篩選藏著的（display:none 量到 0 寬被跳過）
    //   → 之後看得到時補量（queueUnmeasured）
    const mqDone = new WeakSet();
    // scope 可以給陣列（drain 一次收好幾組）。onlyNew＝只補沒量過的列（補量用）；預設＝有畫的全部重量（寬度／字型變了）
    function applyAwardMarquees(scope, onlyNew = false) {
      const scopes = /** @type {HTMLElement[]} */ (Array.isArray(scope) ? scope : [scope]);
      const rows = scopes.flatMap(s => (s.matches('.award-record-item') ? [s] : /** @type {HTMLElement[]} */ ([...s.querySelectorAll('.award-record-item')])));
      if (!rows.length || typeof rows[0].checkVisibility !== 'function') { applyAwardMarqueesNow(scopes); return; }
      const todo = /** @type {HTMLElement[]} */ ([]);
      rows.forEach(r => {
        // ⚠️ 要探列的「子元素」：c-v auto 掛在列自身，列的 box 永遠算可見（checkVisibility 只看祖先是否跳過內容）
        if ((r.firstElementChild || r).checkVisibility(CV_OPTS)) { if (!onlyNew || !mqDone.has(r)) todo.push(r); }
        else if (!onlyNew) mqDone.delete(r);   // 沒畫：標成沒量過，看得到時再量（寬度變了要重量的也走這條）
      });
      if (todo.length) applyAwardMarqueesNow(todo);
    }
    // 補量：列還沒量過、現在看得到了 → 排它那一組（queueScopeMarquees：300ms debounce＋對捲動讓路、同一組只排一次）。兩個來源：
    //   ① 列進渲染範圍（捲到）＝c-v 事件。capture：WebKit 這個事件不冒泡
    //   ② 列的進場播完（playAwardItem）。篩選／sort 把沒捲到過的列直接推進畫面時 ① 等不到：重播進場把列暫設
    //      content-visibility: visible（revealAwardItems），還原成 auto 時已經在畫面上、瀏覽器不發事件
    //      → 字被切掉卻 hover 不捲（user 2026-11-19 國家篩選後回報；搜尋、sort 也會中）
    const queueUnmeasured = (/** @type {HTMLElement} */ row) => {
      if (row.style.display === 'none' || mqDone.has(row)) return;
      const block = /** @type {HTMLElement|null} */ (row.closest('.year-block'));
      if (block && listEl.contains(block)) queueScopeMarquees(block);
    };
    listEl.addEventListener('contentvisibilityautostatechange', (/** @type {any} */ e) => {
      if (!e.skipped && e.target instanceof HTMLElement && e.target.matches('.award-record-item')) queueUnmeasured(e.target);
    }, true);
    _awardsRowRevealed = queueUnmeasured;
    // scopes＝要量的範圍（列、年份組、整份清單都行），併成同一批量＝讀寫的輪數跟範圍幾個無關
    function applyAwardMarqueesNow(/** @type {HTMLElement[]} */ scopes) {
      // 多獲獎者水平 marquee（桌面 hover 才捲；量測需 panel 可見、隱藏時 offsetWidth=0 自動略過）
      applyWinnersHMarquee(scopes);
      // award 列裡沒有 MQ_CV_HOST（那是 press／album／documents 的列）＝runMarqueeOverflow 的分流用不上，直接量這批；
      // hover 放開回彈照它的做法逐 hover 單元綁（bindMarqueeReturn 自己擋手機、擋重複）
      const mq = (/** @type {string} */ rowSel, /** @type {string} */ innerSel, /** @type {string} */ hoverSel = '') => {
        applyMarqueeOverflow(scopes, rowSel, innerSel);
        if (hoverSel) scopes.forEach(s => s.querySelectorAll(hoverSel).forEach(item => {
          registerPageCleanup(bindMarqueeReturn(/** @type {HTMLElement} */ (item), innerSel, rowSel));
        }));
      };
      if (portraitDetail) {
        // 手機／矮橫向／觸控桌面排版照舊：溢出自動循環（applyMarqueeOverflow 自帶 reset——轉向殘留的兩份 copy 自癒）
        mq('.award-winner-en, .award-winner-zh', '.award-marquee-inner');
        mq('.award-cell-line', '.award-cell-inner');
        // 直向手機得獎人橫排：整排超過欄寬才捲（行級上面那條量不到——每位自然寬、行不溢出）
        mq('.award-mid .award-winners', '.award-winners-track');
      } else {
        // 桌面（user 2026-09-13）：col 內容溢出 → hover 才捲＋放開平滑回彈（全站慣例 B、hover 單元＝各 cell）。
        // :not(.is-hmarquee) 排除多得獎人橫捲 track（那套自有 hover 行為）→ 必在 applyWinnersHMarquee 之後掃。
        mq('.award-mid .award-cell-line', '.award-cell-inner', '.award-cell-hover');
        mq('.award-winners:not(.is-hmarquee) .award-winner-en, .award-winners:not(.is-hmarquee) .award-winner-zh', '.award-marquee-inner', '.award-winners:not(.is-hmarquee)');
      }
      // ref 展開列標題過長 → marquee（桌面 hover 才跑、手機沿用全站 .list-title-marquee 自動跑慣例；量測見上）
      initAwardRefTitleMarquees(scopes);
      // 記下這次真的量到的列＝顯示中的。篩選藏著的列（display:none）量到 0 寬被跳過、上面的 reset 還會把它原本的結果清掉
      //   → 標回沒量過，等篩選把它放出來再補量（queueUnmeasured）
      scopes.forEach(s => (s.matches('.award-record-item') ? [s] : s.querySelectorAll('.award-record-item')).forEach(r => {
        if (/** @type {HTMLElement} */ (r).style.display === 'none') mqDone.delete(r); else mqDone.add(r);
      }));
    }

    function renderItems(data) {
      disarmLazySentinel();
      listEl.innerHTML = '';
      rowIdx = 0;
      lazyQueue = [...data];
      buildNextGroups(LAZY_FIRST_ITEMS);
      armLazySentinel();
      schedulePrebuild();
    }

    // 閒置分批預建（2026-09-15 search 卡頓戰役，抄 activities-data-loader 3-2「首批 reveal 後閒置分批全建」）：
    // search／年份篩選要掃全資料，舊行為＝首鍵當下同步 buildAllRemaining 一口氣建 ~655 列＋全表量 marquee
    // ＝秒級凍結。改進場讓路 2s 後分幀建（每幀一批、reveal 忙碌窗內改期），user 開始搜尋時多半已建完＝零凍結；
    // buildAllRemaining 留兜底（idle 沒跑完就搜＝只補殘餘）。建時不逐批量 marquee（讀寫交錯），全建完量一次。
    // sort／背景 rerender 重建佇列＝renderItems 內重新排程；lazy IO 先建完也無妨（pump 見佇列空即收）。
    let prebuildTimer = 0, prebuildRaf = 0;
    function cancelPrebuild() { clearTimeout(prebuildTimer); cancelAnimationFrame(prebuildRaf); }
    // 捲動讓路（2026-09-20 手機捲 awards 時 logo ticker 偶發卡頓）：pump「每幀建一批」的窗口撞上使用者
    // 捲動＝每幀都有數十 ms 長任務、整頁掉幀（ticker 最顯眼）。捲動中（250ms 內有 scroll）pump 與收尾
    // 全表量測一律改期；window capture 一支 passive listener 就涵蓋內捲框（scroll 不 bubble、capture 收得到）。
    let lastScrollTs = 0;
    const noteScroll = () => { lastScrollTs = performance.now(); };
    window.addEventListener('scroll', noteScroll, { capture: true, passive: true });
    registerPageCleanup(() => window.removeEventListener('scroll', noteScroll, { capture: true }));
    const SCROLL_YIELD_MS = 250;
    const scrollBusyRemaining = () => Math.max(0, SCROLL_YIELD_MS - (performance.now() - lastScrollTs));
    function schedulePrebuild() {
      cancelPrebuild();
      if (!lazyQueue.length) return;
      const pump = () => {
        if (!listEl.isConnected || !lazyQueue.length) return;
        // menu 開著（桌面面板透明、頁面看得到）也讓路：選項 clip-reveal 期間撞建批＝ticker/選項一起掉幀（user 2026-09-27）
        if (document.documentElement.classList.contains('mobile-menu-open')) { prebuildTimer = setTimeout(pump, 300); return; }
        const busy = Math.max(revealBusyRemaining(), scrollBusyRemaining());
        if (busy > 60) { prebuildTimer = setTimeout(pump, busy + 200); return; }
        buildNextGroups(LAZY_BATCH_ITEMS, false);
        if (lazyQueue.length) { prebuildRaf = requestAnimationFrame(pump); return; }
        disarmLazySentinel();
        // 收尾全表量測（670 列單次讀寫）在手機是可感知長任務 → 同樣等捲動停才做
        const finale = () => {
          if (!listEl.isConnected) return;
          const wait = scrollBusyRemaining();
          if (wait > 0) { prebuildTimer = setTimeout(finale, wait + 100); return; }
          applyAwardMarquees(listEl);
        };
        finale();
      };
      prebuildTimer = setTimeout(pump, 2000);
    }
    registerPageCleanup(cancelPrebuild);

    renderItems(getSorted());
    // deep-link #a-*：目標列可能在未建批次 → 分幀建到目標出現就停（2026-09-16，抄 activities _lazyRenderAll
    // 「rAF 續跑建到目標」）。舊「同步 buildAllRemaining 全建 655 列」剛好落在 entrance-done＝panel 揭露前
    // 一刻，整塊主執行緒把揭露/起捲砸出掉幀（user 實測「到 award 頁面先卡頓、然後才 run deep link」）。
    // handleLibraryHash 本就每 100ms retry 找目標（MAX_WAIT 3s）＝分幀完全相容；目標後的組交 lazy
    // sentinel＋idle 預建收尾；短 uuid 前綴連結比照 handleLibraryHash 的 [id^=] fallback。
    if ((location.hash || '').startsWith('#a-')) {
      const domId = location.hash.slice(1);
      const safeId = domId.replace(/["\\]/g, '\\$&');
      const targetInDom = () => document.getElementById(domId) || document.querySelector(`[id^="${safeId}"]`);
      // ⚠️兩個反例都實測過（headless timeline），別走回頭路：
      //   ①同步 buildAllRemaining＋全表量測＝一整塊卡在 entrance-done、揭露/起捲掉幀（user 報「先卡頓才 run deep link」）；
      //   ②rAF 分幀建（含零量測版）＝每幀 append 後都要重排「越長越大」的整個 grid（200~380ms/幀 × ~15 幀）
      //     → 總時長 5.5s+，超過 handleLibraryHash 3s retry 窗＝捲動整個沒跑。
      // 終案＝「延後 450ms（讓 panel clip-reveal 0.3s 先跑完）→ 同步零量測建到目標（DOM append 只付一次
      // layout）→ 只量目標年份組（落點視覺正確；全表 hmarquee cell 僅 ~33 個、未量測的擠排在 12k px/s
      // 飛行中看不見）→ 飛行窗（lazyCoversHeld）過後才補全表量測」。3s retry 窗綽綽有餘。
      const buildToTarget = () => {
        if (!listEl.isConnected || targetInDom() || !lazyQueue.length) return;
        deepLinkBuild = true;
        while (lazyQueue.length && !targetInDom()) buildNextGroups(LAZY_BATCH_ITEMS, false);
        deepLinkBuild = false;
        if (!lazyQueue.length) disarmLazySentinel();
        const el = targetInDom();
        const block = el && el.closest('.year-block');
        if (block) applyAwardMarqueesNow([/** @type {HTMLElement} */ (block)]);  // 目標組馬上要捲到、反正會渲染：直接量（不走 c-v 待命）
        const finishMeasure = () => {
          if (!listEl.isConnected) return;
          if (lazyCoversHeld()) { setTimeout(finishMeasure, 300); return; }
          applyAwardMarquees(listEl);
        };
        setTimeout(finishMeasure, 1200);
      };
      setTimeout(buildToTarget, 450);
    }
    maybeRevealDeferredPanel('lib-panel-awards');  // deep-link 遞延首渲染：commit 完才整組 clip-reveal（未遞延＝no-op）

    // 年份＋search 複合篩選單一入口（user 2026-08-10：任何篩選歸零都要 No Result）。
    // 原本 search handler 只看 q、年份 updateList 只看年份，兩邊互蓋顯隱、複合零結果判不出來。
    const awardsEmptyState = ensureEmptyState(listEl);
    const searchInput = document.getElementById('library-awards-search');

    // 年份 Picker＝其他三頁同一支 createYearPicker（國家篩選要它的 setEnabled；2026-11-19 起不另刻一份）。
    // 只列資料裡有的年份（到今年為止）；年份鈕不隨背景 revalidate 重建（年份集合變動罕見，下次進頁補上）
    const yearPickerEl = document.getElementById('library-year-picker');
    const thisYear = new Date().getFullYear();
    const pickerYears = [...new Set(records.map(g => Number(g.year)))].filter(y => Number.isFinite(y) && y <= thisYear).sort((a, b) => b - a).map(String);
    // 年份篩選：會消失／換位置的年份組先退場，退完才套用＋重播（filterWithExit）；then＝套用完才做的捲動
    const filterYears = (/** @type {(() => void)|undefined} */ then) => filterWithExit(listEl, before => {
      applyAwardsFilters();
      clipWipeChangedBlocks(listEl, before); // 只 wipe 新出現/位置變的年份組
      then?.();
    }, { apply: applyAwardsFilters, changedOnly: true });
    const { selected: selectedYears, setEnabled: setYearsEnabled, clear: clearYears, setSearchMatch: setYearSearchMatch } = createYearPicker(yearPickerEl, pickerYears, filterYears);

    // 國家篩選（user 2026-11-19「做法跟 album 一樣，上面是國家，下面是年份」）：鈕依資料建——台灣第一個、其餘照 ISO 國碼字母序；
    // 第一行國碼、第二行中文國名（全站國家表示法）。一筆得獎可以多國＝任一國選到就算。跟年份雙向連動（同 album 分類）：
    // 清單是 lazy 建的 → 哪些年份／國家還有東西從資料算（records），不掃 DOM
    const selectedCountries = new Set();
    const countryEl = document.getElementById('library-awards-cat-filter');
    const countryCodes = [...new Set(records.flatMap(g => (g.items || []).flatMap(awardFlags)))]
      .sort((a, b) => Number(b === 'tw') - Number(a === 'tw') || a.localeCompare(b));
    if (countryEl) countryEl.innerHTML = countryCodes.map(c => {
      const up = c.toUpperCase(), zh = countryName(c, 'zh');
      return `<button class="lib-awards-cat-btn" data-cat="${escapeHtml(c)}" aria-pressed="false"><span class="cat-btn-en">${escapeHtml(up)}</span>${zh !== up ? `<span class="cat-btn-zh">${escapeHtml(zh)}</span>` : ''}</button>`;
    }).join('');
    const countryBtns = /** @type {HTMLButtonElement[]} */ ([...(countryEl?.querySelectorAll(':scope > button') || [])]);
    const hasCountry = (/** @type {any} */ it) => selectedCountries.size === 0 || awardFlags(it).some(c => selectedCountries.has(c));
    const availYears = () => new Set(records.filter(g => (g.items || []).some(hasCountry)).map(g => String(g.year)));
    const availCountries = () => new Set(records.filter(g => selectedYears.size === 0 || selectedYears.has(String(g.year))).flatMap(g => (g.items || []).flatMap(awardFlags)));
    const onCountryFilter = () => filterWithExit(listEl, () => {
      filterKeepingNearestYear(listEl, applyAwardsFilters);
      clipWipeItems(cullNearViewport(visibleListItems(listEl), listEl));   // 畫外重播沒人看（同 album）
    }, { apply: applyAwardsFilters });
    const countryReset = attachCatPager(countryEl, () => {
      selectedCountries.clear();
      setYearsEnabled(availYears());
      onCountryFilter();
    });
    countryBtns.forEach(btn => btn.addEventListener('click', () => {
      const c = btn.dataset.cat;
      if (selectedCountries.has(c)) { selectedCountries.delete(c); } else { selectedCountries.add(c); }
      if (selectedCountries.size === countryBtns.filter(b => !b.disabled).length) selectedCountries.clear();
      setYearsEnabled(availYears());   // 選的國家沒有的年份 disabled
      onCountryFilter();
    }));
    // 資料晚到、awards 已進場過＝補 clip-reveal（同 revealLateYearBtns；手機選項收著＝offsetParent null 跳過）
    if (countryEl?.closest('[id^="lib-panel-"]')?.dataset.libChromeShown && countryEl.offsetParent !== null && !prefersReducedMotion()) {
      const dir = chromeDir();
      countryBtns.forEach(b => chromeHide(b, dir));
      requestAnimationFrame(() => requestAnimationFrame(() => countryBtns.forEach(b => chromePlay(b, 0))));
    }
    PANEL_RESETS.awards = () => {
      if (!selectedYears.size && !selectedCountries.size) return false;
      selectedCountries.clear(); clearYears(); setYearsEnabled(availYears()); applyAwardsFilters();
      return true;
    };

    const applyAwardsFilters = () => {
      const q = searchInput ? searchInput.value.trim().toLowerCase() : '';
      // 篩選要掃「全部」資料 → lazy 未建完就先補完（一次性；歸零後不重觸發）
      if (q || selectedYears.size || selectedCountries.size) buildAllRemaining();
      // 國家鈕：選取年份內沒有的 disabled（已選的退選→年份可點範圍重算）、當前搜尋沒結果的淡掉
      const matchCountries = q ? new Set() : null;
      if (matchCountries) listEl.querySelectorAll('.award-record-item').forEach(it => {
        const el = /** @type {HTMLElement} */ (it);
        if ((el.dataset.search || '').includes(q)) (el.dataset.countries || '').split(' ').forEach(c => matchCountries.add(c));
      });
      if (styleCatBtns(countryBtns, selectedCountries, availCountries(), matchCountries)) setYearsEnabled(availYears());
      setResetShown(countryReset, selectedCountries.size > 0);
      const matchYears = q ? new Set() : null;   // 搜尋＋國家下有結果的年份（null＝沒在搜尋）：年份鈕淡化用
      listEl.querySelectorAll('.year-block').forEach(block => {
        const yearMatch = selectedYears.size === 0 || selectedYears.has(block.dataset.year);
        let blockVisible = false;
        block.querySelectorAll('.award-record-item').forEach(item => {
          const countryMatch = selectedCountries.size === 0 || (item.dataset.countries || '').split(' ').some(c => selectedCountries.has(c));
          const searchMatch = !q || (item.dataset.search || '').includes(q);
          if (matchYears && countryMatch && searchMatch) matchYears.add(block.dataset.year);
          const visible = yearMatch && countryMatch && searchMatch;
          /** @type {HTMLElement} */ (item).style.display = visible ? '' : 'none';
          if (visible) blockVisible = true;
          // 不動 border（visible items 一致 default border-b-2 黑）；防禦性清掉舊邏輯可能殘留的 border-b-4
          item.classList.remove('border-b-4');
          item.classList.add('border-black');
        });
        /** @type {HTMLElement} */ (block).style.display = blockVisible ? '' : 'none';
      });
      restripeZebra(listEl, '.award-record-item'); // 篩後依可見順序重排斑馬
      const anyVisible = /** @type {HTMLElement[]} */ ([...listEl.querySelectorAll('.year-block')]).some(b => b.style.display !== 'none');
      awardsEmptyState.classList.toggle('hidden', anyVisible);
      setYearSearchMatch(matchYears);
    };

    // showLibPanel('awards') 顯示 panel 後重量一次 winners marquee（首次 render 時卡片可能尚未 sized →
    // offsetWidth=0 → 多名得獎者擠成一團）。對齊 press/files/album 的 _XMarqueeInit 重觸發 pattern。
    _awardsMarqueeInit = () => applyAwardMarquees(listEl);

    // 視窗 resize 後欄寬變了、但 is-overflow / dual-copy / inline 寬全是舊視窗的量測快照 →
    // 字其實塞得下時第二份 copy 從窗內「提早露出」（user 2026-09-13 截圖 Red Dot）。
    // debounce 全表重量一次即自癒：applyMarqueeOverflow ①段自帶「還原單份再重判」、
    // applyWinnersHMarquee 有 _hmOrig 還原、bindMarqueeReturn 有 _mqReturnBound guard＝全程 idempotent。
    // 字體晚載同理（fonts.ready 前量到 fallback 字寬）→ ready 後補量一次。
    // ⚠️必須多輪：applyWinnersHMarquee/applyMarqueeOverflow 跨 cell 讀寫交錯——量 A 欄時其他欄還掛
    // 舊視窗的 inline 寬（pair px / dual-copy），fr 欄寬被舊狀態撐歪＝單輪照歪版面重標（定點迭代
    // 107→31→29 實測）；且同幀補跑第二輪量到同一鍋歪版面（rAF 版實測無效）→ 輪與輪之間要隔
    // 一段時間讓版面鬆開再量。三輪 spaced 收斂；全程 idempotent、只掃已建 rows。
    let mqPassTimers = [];
    const remeasureAwardMarquees = () => {
      mqPassTimers.forEach(clearTimeout);
      mqPassTimers = [0, 350, 700].map(d => setTimeout(() => { if (listEl.isConnected) applyAwardMarquees(listEl); }, d));
    };
    let mqResizeTimer;
    const onMqResize = () => { clearTimeout(mqResizeTimer); mqResizeTimer = setTimeout(remeasureAwardMarquees, 250); };
    window.addEventListener('resize', onMqResize);
    registerPageCleanup(() => { window.removeEventListener('resize', onMqResize); clearTimeout(mqResizeTimer); mqPassTimers.forEach(clearTimeout); });
    document.fonts?.ready?.then(remeasureAwardMarquees);

    // showLibPanel 切走 awards 時呼叫：瞬間收合所有展開的 ref 手風琴，回到 awards 不殘留展開態
    _awardsResetAccordions = () => {
      listEl.querySelectorAll('.award-record-item').forEach(item => collapseAwardItem(item, { instant: true }));
    };

    // localStorage 快取背景 revalidate 發現後台資料變了 → latest-wins 就地重渲染（罕見：真的有編輯才觸發）。
    // records 就地替換（getSorted 等 closure 引用同一 array）；年份鈕／國家鈕不重建（集合變動更罕見，下次進頁補上）。
    // 進場動畫窗口內不 commit 大 innerHTML（2026-09-11 首渲染閘教訓）→ reveal busy 時改期到收完再換。
    _awardsRerender = (newRecords) => {
      if (!listEl.isConnected) return; // SPA 已離頁：快取已更新、下次進頁生效
      const busy = revealBusyRemaining();
      if (busy > 60) { setTimeout(() => _awardsRerender(newRecords), busy + 150); return; }
      records.length = 0;
      records.push(...newRecords);
      renderItems(getSorted());
      applyAwardsFilters();
    };
    // 背景 revalidate 若比本 init 先回來（hook 還沒掛）→ 這裡補收
    if (_awardsFreshRecords) { const fresh = _awardsFreshRecords; _awardsFreshRecords = null; _awardsRerender(fresh); }

    // Search：與年份共用 applyAwardsFilters（border 不動的原則與防禦 cleanup 已併入該函式）；
    // 包 diff reveal（A-3）＝刪字放寬時新出現的列播進場、打字縮小不動畫
    if (searchInput) searchInput.addEventListener('input', debounceInput(makeSearchReveal(listEl, () => visibleListItems(listEl), applyAwardsFilters)));

    // Sort
    const sortBtn = document.getElementById('library-awards-sort-btn');
    if (sortBtn) {
      bindSortArrowSpin(sortBtn);
      sortBtn.addEventListener('click', () => {
        latestFirst = !latestFirst;
        setSortIcons(sortBtn, latestFirst);
        filterWithExit(listEl, () => {
          renderItems(getSorted());
          applyAwardsFilters();  // 重渲染的新 DOM 全可見 → 補套當前年份/search（對齊 press/files/album sort 慣例）
          clipWipeItems(cullNearViewport(visibleListItems(listEl), listEl));   // 畫外重播沒人看（同 clipWipeChangedBlocks 的 cull 慣例）
        }, { say: latestFirst ? '已改為由新到舊排序' : '已改為由舊到新排序' });
      });
    }

    // Awards Ticker
    const tickerWrapper = document.querySelector('#library-awards-ticker .awards-ticker-wrapper');
    if (tickerWrapper && awardsImages.length > 0) {
      // 每次載入隨機洗牌（user 2026-06-09：ticker logo 順序隨機，不照後台 sort）。
      // 在建 track 前 shuffle 一次 → t1/t2 兩條 seamless loop 半段同序、接合處不斷層。
      // 複製再洗：awardsImages 現在是 module 快取共享 array，in-place 洗會跨換頁累積 mutate 快取。
      const shuffled = [...awardsImages];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      const createTrack = () => {
        const track = document.createElement('div');
        track.style.cssText = 'display:flex;gap:var(--spacing-2xl);padding-right:var(--spacing-2xl);flex-shrink:0;align-items:center;';
        shuffled.forEach(src => {
          const img = document.createElement('img');
          img.decoding = 'async';   // 捲動中陸續載入的 logo 不在主線程同步解碼
          img.src = src; img.alt = 'Award';
          img.style.cssText = 'height:40px;width:auto;object-fit:contain;flex-shrink:0;'; // ticker logo 桌面 40px（user 2026-09-13 終版；手機 30px 在 library.css）
          img.onerror = () => { img.style.display = 'none'; };
          track.appendChild(img);
        });
        return track;
      };
      tickerWrapper.innerHTML = '';
      tickerWrapper.style.cssText = 'display:flex;';
      const t1 = createTrack(), t2 = createTrack();
      tickerWrapper.appendChild(t1);
      tickerWrapper.appendChild(t2);

      // §42 req2（user 2026-09-09「ticker 沒有 clip reveal 進場、要位移、跟 marquee 同邏輯」，翻掉 2026-06-10「渲染即見」）：
      //   logo track 出生先藏在帶下緣外（band overflow:hidden 當裁切窗＋padding 距離也要藏過），內容 ready（startTicker
      //   成功）才 marquee 式 translate 滑入——linear（§41 marquee 無 ease）；等 reveal 忙碌窗結束才滑（藏在 chrome clip
      //   下滑完＝白做，同 slideThumbIn defer 慣例）。t1/t2 的捲動吃 gsap x（transform），與 wrapper 個別 translate 不互踩。
      const tickerBand = document.getElementById('library-awards-ticker');
      if (tickerBand) tickerBand.style.overflow = 'hidden';
      tickerWrapper.style.transition = 'none';
      // 上下隨機、每次建 track 重抽（user 2026-11-21「ticker track 進場＝上下」）。帶上下 padding 各版型不同（桌面 md、手機 ≤sm）→ 都多推 md 才藏得乾淨
      tickerWrapper.style.translate = Math.random() < 0.5 ? '0 calc(100% + var(--spacing-md))' : '0 calc(-100% - var(--spacing-md))';
      const tickerSlideIn = () => {
        if (prefersReducedMotion()) { tickerWrapper.style.transition = ''; tickerWrapper.style.translate = ''; return; }
        tickerWrapper.style.transition = 'translate var(--dur-fast) linear';
        tickerWrapper.style.translate = '0 0';
        setTimeout(() => { tickerWrapper.style.transition = ''; tickerWrapper.style.translate = ''; }, 400);
      };

      // 進場完成後啟動 marquee，但要等 ticker 圖片載入完才量寬度：
      // 桌面靠進場動畫 ~1.5s 緩衝、圖多半已載；手機 timing 早很多（onEntranceDone fix 後 cb 在 render 後立刻跑），
      // 圖未載時 offsetWidth=0 → 量錯/ticker 不動。改成等所有 ticker img load/error 後才量 t1 寬 + 跑 tween（兩 viewport 都穩）。
      let tickerStarted = false;
      const startTicker = () => {
        if (tickerStarted) return;
        const trackW = t1.offsetWidth;
        // 從非 awards panel 進 library 時 awards 仍 display:none → 寬 0 → bail；
        // 切到 awards 顯示後由 _awardsTickerStart 重試（armTicker 重量）。
        if (!trackW) return;
        tickerStarted = true;
        setTimeout(tickerSlideIn, chromeStartRemaining());  // §46：ready 即滑入、只等 chrome 起跑那刻（撤 §42 等整個 busy 窗＝看起來在等 list）
        // 往右捲（user 2026-09-12）＝reverse：-trackW → 0，另一份副本永遠蓋住左緣（0 往 +trackW 走左緣會露空白）。
        //   CSS 常駐跑馬燈（user 2026-10-27 手機卡到爆：原 GSAP 每幀在主線程寫）；動 t1/t2 不動 wrapper——wrapper 是
        //   overflow:hidden 的裁切窗，動它＝窗一起被推出畫面、logo 全看不見（10-29）。與 wrapper 進場的 translate 不互踩。
        //   單純等速跑、無 hover 互動（user 2026-06-09 移除 hover 減速／dim）
        [t1, t2].forEach(t => playCssMarquee(t, trackW, trackW / 80, true));
      };
      const armTicker = () => {
        // 手機：logo 已用 CSS aspect-ratio 預留寬度 → layout 一好（1 rAF）就量得到 trackW，不必等圖載入
        //   → ticker「一渲染就開始捲」（圖載好填進預留位）；不會「靜止 logo 卡一下才動」（user 2026-06-10）。
        // 桌面：logo width:auto 沒預留、trackW 要 naturalWidth → 維持等所有圖 load/error 才量（進場 ~1.5s 已遮掉）。
        if (SCCDHelpers.isMobileLayout()) { requestAnimationFrame(startTicker); return; }
        const imgs = Array.from(tickerWrapper.querySelectorAll('img'));
        let pending = imgs.length;
        const ready = () => { if (--pending <= 0) requestAnimationFrame(startTicker); };
        if (!pending) { requestAnimationFrame(startTicker); return; }
        imgs.forEach(im => {
          if (im.complete) ready();
          else { im.addEventListener('load', ready, { once: true }); im.addEventListener('error', ready, { once: true }); }
        });
      };
      onEntranceDoneCallback(armTicker);
      // 從非 awards panel 進 library：進場時 awards 隱藏、startTicker 量寬=0 bail → ticker 不動。
      // showLibPanel('awards') 顯示後呼叫此 hook 重試；tickerStarted 旗標保證只啟動一次（直接進 awards 時 no-op）。
      _awardsTickerStart = () => { if (!tickerStarted) armTicker(); };
    } else if (tickerWrapper) {
      document.getElementById('library-awards-ticker').style.display = 'none';
    }

  } catch (e) {
    console.error('Library awards load error:', e);
  }
}

// ── Press Panel ───────────────────────────────────────────────────────────────

// 媒體名 + 國家顯示：全站同一表示法（country-names.js withCountry；中文媒體名同英文＝只印一行）。EN 半形括號帶前導 &ensp;
//（一般 ASCII 空格在粗體小字級太窄看起來像沒空格，改用 en space 加大間距，同 press-item-subtitle-wrap 舊版 EN+ZH 合併行的 &ensp; 慣例）
// 媒體從媒體庫選（後台 media_outlets，library_press.media M2O；user 2026-11-19）
const mediaWithCountry = row => {
  const m = row.media || {};
  return withCountry(m.country, m.nameEn || '', m.nameZh || '', '&ensp;');
};

// Directus library_press row → 前台 press item shape（對應 field-key 差異 + 組 asset URL）。
// 後台 field key 跟前台讀的不同：media（媒體庫）=副標＋國家、pdf(uuid)=單 PDF（原生上傳）、
// videoLinks(json)=影片自架 link、year(整數，同 documents)、id(uuid)→加 press- 前綴（deep-link hash 用）。
// ⚠️ press 只吃 PDF + 影片（user 2026-08-20 拿掉 images M2M 與 pdfLink 兩欄，後台亦已刪）。
// press 年內排序鍵：monthDay（Directus 新欄 "MM-DD"）優先，退 date（"YYYY.MM"，只有月）。
// 缺值→0（latest-first 時排該年最後）。回 月*100+日 的整數，好比大小。
function pressMonthDayKey(item) {
  const raw = String(item.monthDay || '').trim();
  let m = raw.match(/(\d{1,2})\D+(\d{1,2})/);                    // "06-15" "6/15" "6.15"
  if (!m && /^\d{3,4}$/.test(raw)) m = [raw, raw.slice(0, -2), raw.slice(-2)]; // "0615" "615"
  if (m) return Number(m[1]) * 100 + Number(m[2]);
  const d = String(item.date || '').match(/[.\-/](\d{1,2})/);   // fallback 只有月
  return d ? Number(d[1]) * 100 : 0;
}

function mapDirectusPressRow(row) {
  // videoLinks 是 Directus repeater → [{url}]，攤成純字串（videoMediaFromUrl 只吃 string；同 album/activities 慣例）
  const videoUrls = Array.isArray(row.videoLinks) ? row.videoLinks.map(v => (v && typeof v === 'object') ? v.url : v).filter(Boolean) : [];
  return {
    id: row.id != null ? `press-${row.id}` : undefined,           // deep-link hash 需 press- 前綴
    titleEn: row.titleEn || '', titleZh: row.titleZh || '',
    // mediaEn/Zh = 刊登媒體名 = 副標，country 有值時附加（國家）
    subtitleEn: mediaWithCountry(row).en,
    subtitleZh: mediaWithCountry(row).zh,
    year: row.year != null ? String(row.year) : '',               // press 列表用 year 分組（同 documents 整數欄）
    monthDay: row.monthDay || '',                                 // 月日（MM-DD）：同年份內排序用，見 pressMonthDayKey
    videoUrls,     // 自架影片 link 陣列
    pdfUrl: pdfOpenUrl(null, row.pdf),                            // 上傳的單一 PDF（press 無 pdfLink 欄）→ CloudFront 繞過弱機 /assets（見 pdf-url.js）
    cover: cdnUrl(row.cover?.filename_disk),                     // 預產封面(generate-library-covers.cjs 裁頂)：有就秒出、免現畫 pdf；圖走 CloudFront 繞過弱機 /assets
  };
}

async function initPressPanel() {
  try {
    let pressData;
    try {
      pressData = await fetchPressData();   // 每次進頁重抓（後台編輯重整即生效）
    } catch (cmsErr) {
      console.warn('[press] Directus 抓取失敗/無資料：', cmsErr.message);
      pressData = [];
    }
    await firstLibRenderReady(); // deep-link 進場時延到 entrance-done 才 render（未 arm＝即刻過）

    const listEl      = document.getElementById('library-press-list');
    const yearPickerEl = document.getElementById('library-press-year-picker');
    const searchInput = document.getElementById('library-press-search');
    if (!listEl) return;

    let latestFirst = true;
    // 依「年月日」完整時序排（2026-08-23 起，取代原本年內 A-Z）：sort 箭頭翻整個時序方向
    // （latest-first：年降序、年內月日也降序＝最新在上；反向則全鏡像）；同月日再退英文標題 A-Z 當穩定 tiebreak。
    const byYearThenDate = yearDir => (a, b) =>
      yearDir * (Number(b.year) - Number(a.year)) ||
      yearDir * (pressMonthDayKey(b) - pressMonthDayKey(a)) ||
      String(a.titleEn || '').localeCompare(String(b.titleEn || ''), 'en', { sensitivity: 'base' });
    const sorted = [...pressData].sort(byYearThenDate(1));
    const getSorted = () => [...pressData].sort(byYearThenDate(latestFirst ? 1 : -1));

    // 縮圖懶載 observer：PDF 首頁封面 render / 自架影片抓幀，捲近視窗才做
    // （renderPdfCover / grabHlsFrame 皆自帶跨 session 快取＋併發閘門，同 files panel 封面那套；純前端零後端）
    const attr = s => String(s || '').replace(/"/g, '&quot;');
    const thumbIO = new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (!e.isIntersecting) return;
        if (lazyCoversHeld()) { deferCoverTarget(thumbIO, e.target); return; }  // deep-link 對齊捲動窗口：擱置、過後 re-observe
        const el = /** @type {HTMLElement} */ (e.target);
        thumbIO.unobserve(el);
        const img = /** @type {HTMLImageElement | null} */ (el.querySelector('.press-thumb-img'));
        if (!img) return;
        // maxAspectRatio 1.5：長頁 PDF（網頁長文）只取頂部裁成正常比例，免糊成一團＋容器右側露灰
        if (el.dataset.pdfCover) renderPdfCover(el.dataset.pdfCover, 280, 1.5).then(d => { if (d) img.src = d; }).catch(() => {});
        else if (el.dataset.videoFrame) grabHlsFrame(el.dataset.videoFrame).then(d => { if (d) img.src = d; }).catch(() => {});
      });
    }, { rootMargin: '300px' });
    registerPageCleanup(() => thumbIO.disconnect());

    function renderItems(items) {
      listEl.innerHTML = '';
      let rowIdx = 0; // 跨 year-block 連續編號，斑馬交替（同 award/activities）
      groupByYear(items).forEach(group => {
        const block = document.createElement('div');
        block.className  = 'press-year-block';
        block.dataset.year = group.year;

        const label = document.createElement('div');
        label.className = 'press-year-label';
        const labelText = document.createElement('span');
        labelText.className = 'year-label-text';
        labelText.textContent = group.year;
        label.appendChild(labelText);
        block.appendChild(label);

        group.items.forEach(item => {
          const div = document.createElement('div');
          div.className       = 'press-item' + (rowIdx++ % 2 === 0 ? ' list-item-zebra' : '');
          if (item.id) div.id = item.id; // 供 hash deep link 使用
          div.dataset.year    = String(item.year);
          div.dataset.search  = [item.titleEn, item.titleZh, item.subtitleEn, item.subtitleZh].filter(Boolean).join(' ').toLowerCase();
          // press 只吃 PDF + 影片（images 已移除 2026-08-20）；影片支援 Directus videoUrls[] 與本地 fallback videoUrl 單值
          const vidList = (item.videoUrls && item.videoUrls.length) ? item.videoUrls : (item.videoUrl ? [item.videoUrl] : []);
          // 副標 EN/ZH 拆成兩個獨立 span：桌面 CSS inline 視覺一行（中間 &ensp; 由 ::after 補），手機 block 拆兩行
          const subtitleEnHtml = item.subtitleEn ? `<span class="press-item-subtitle press-item-subtitle-en"><span class="press-subtitle-inner">${item.subtitleEn}</span></span>` : '';
          const subtitleZhHtml = item.subtitleZh ? `<span class="press-item-subtitle press-item-subtitle-zh"><span class="press-subtitle-inner">${item.subtitleZh}</span></span>` : '';
          const hasSubtitle = !!(item.subtitleEn || item.subtitleZh);
          const metaHtml = hasSubtitle ? `
            <div class="press-item-meta">
              <span class="press-item-subtitle-wrap">${subtitleEnHtml}${subtitleZhHtml}</span>
            </div>` : '';
          // 縮圖（album 風格，取代舊 media icon；user 2026-08-20）：縮圖來源＝影片抓幀 / PDF 首頁封面。
          // 圖片 slot 已移除（user 2026-08-20：press 列表只出 PDF cover 或影片縮圖，不再吃 images）。
          // PDF/自架影片走 async render，捲近視窗才由 thumbIO 補 src；純圖片 press → 無縮圖。
          let thumbHtml = '';
          let readySrc = '', pdfCover = '', videoFrame = '', isVid = false;
          if (vidList.length) {
            const vm = videoMediaFromUrl(vidList[0], '');
            if (vm) {
              isVid = true;
              if (vm.thumb) readySrc = vm.thumb;                    // YouTube 現成縮圖
              else if (vm.videoKind !== 'yt') videoFrame = vm.src;  // 自架 HLS/mp4 → grabHlsFrame 懶抓幀
            }
          } else if (item.cover) {
            readySrc = item.cover;                                  // 預產封面：秒出、免 pdf.js 現畫
          } else if (item.pdfUrl) {
            pdfCover = item.pdfUrl;                                 // 無預產 → PDF 首頁 render 懶載（fallback）
          }
          if (readySrc || pdfCover || videoFrame) {
            const deg  = albumThumbDeg().toFixed(2);   // 同 album 縮圖角
            const accent = SCCDHelpers.getRandomAccentColor();
            const lazyAttr = pdfCover ? ` data-pdf-cover="${attr(pdfCover)}"`
                           : videoFrame ? ` data-video-frame="${attr(videoFrame)}"` : '';
            thumbHtml = `
              <div class="press-item-thumb-wrap">
                <div class="press-item-thumb thumb-reveal-pending" data-init-deg="${deg}" style="transform: rotate(${deg}deg);"${lazyAttr}>
                  <img class="press-thumb-img"${readySrc ? lazySrcAttr(attr(readySrc)) : ''} alt="">
                  <div class="album-thumb-overlay" style="background: ${accent};"></div>
                  ${isVid ? '<div class="album-thumb-play"></div>' : ''}
                </div>
              </div>`;
          }
          // 單語言 title：只渲有值的那行（空 <p> 會多一條空行）＋ list 高度靠縮圖撐、title 區塊置中（同 album）
          const titleEnHtml = item.titleEn ? `<p class="press-item-title-en"><span class="press-marquee-inner">${item.titleEn}</span></p>` : '';
          const titleZhHtml = item.titleZh ? `<p class="press-item-title-zh"><span class="press-marquee-inner">${item.titleZh}</span></p>` : '';
          const oneLang = !!(item.titleEn) !== !!(item.titleZh);
          div.innerHTML = `
            <div class="press-item-row">
              <div class="press-item-titles" role="heading" aria-level="3">
                <div class="press-item-titles-text${oneLang ? ' press-item-titles-text--center' : ''}">${titleEnHtml}${titleZhHtml}</div>
                ${metaHtml}
              </div>
              ${thumbHtml}
            </div>`;
          // 後台放圖/影片 → 開 media viewer(lightbox)；只放 PDF → 開 PDF viewer（圖/影片同時有時優先 lightbox）
          if (vidList.length) {
            div.style.cursor = 'var(--cursor-pointer)';
            const media = [];
            vidList.forEach(url => {
              const m = videoMediaFromUrl(url, '');
              if (m) media.push(m);
            });
            if (media.length) {
              const lbTitle = { en: item.titleEn || '', zh: item.titleZh || '' };
              const lbColor = SCCDHelpers.getRandomAccentColor();
              div.addEventListener('click', async () => {
                // 手填 refs 解析（含 award 反向 ref → href chip）
                const references = await resolveLibManualRefs(item);
                // shareUrl：press media lightbox 也要 share btn（user 2026-07-03；原本只有 press PDF / album 有帶）
                document.dispatchEvent(new CustomEvent('sccd:open-lightbox', { detail: { media, index: 0, title: lbTitle, color: lbColor, references, shareUrl: libShareUrl(item.id) } }));
              });
              makeActivatable(div, [item.titleEn, item.titleZh].filter(Boolean).join(' ')); // 無障礙：報導項可 Tab + Enter 開
            }
          } else if (item.pdfUrl) {
            div.style.cursor = 'var(--cursor-pointer)';
            const pdfTitle = { en: item.titleEn || '', zh: item.titleZh || '' };
            const pdfColor = SCCDHelpers.getRandomAccentColor();
            // library 場景：references 反查所有 activity 中 ref 此 PDF 的來源（不 exclude，full list）
            // 手填 references（含 award 反向 ref）union 進去（自動反查 + 手填可並存）
            div.addEventListener('click', async () => {
              const { getPdfRefSources } = await import('./pdf-cross-ref-index.js');
              const auto = await getPdfRefSources(item.pdfUrl);
              const references = unionRefs(auto, await resolveLibManualRefs(item));
              // press 無浮水印 → 給更高 canvas 上限，高倍放大更清晰（16384＝Chrome 單邊實用上限）
              // cover＝預產封面(有則秒出當墊圖)；coverAspect 1.5＝無預產時 peek 縮圖裁頂封面當馬賽克墊圖
              document.dispatchEvent(new CustomEvent('sccd:open-pdf', { detail: { pdfUrl: item.pdfUrl, title: pdfTitle, color: pdfColor, references, shareUrl: libShareUrl(item.id), cover: item.cover || '', maxCanvasDim: 16384, coverAspect: 1.5, autoRead: true } }));
            });
            makeActivatable(div, [item.titleEn, item.titleZh].filter(Boolean).join(' ')); // 無障礙：報導(PDF)項可 Tab + Enter 開
          }
          block.appendChild(div);
        });

        listEl.appendChild(block);
      });

      bindListItemHover(listEl, '.press-item', '.album-thumb-overlay');
      // PDF 封面 / 自架影片抓幀縮圖懶載（捲近視窗才 render，sort 重渲的新 DOM 每次重新 observe）
      listEl.querySelectorAll('.press-item-thumb[data-pdf-cover], .press-item-thumb[data-video-frame]').forEach(el => thumbIO.observe(el));
      // 縮圖 ready 才滑進場（畫外滑入＝不 pop，user 2026-09-02）：lazy（pdf/video）圖由 thumbIO 補 src → load 觸發；
      // 已 cached 的（readySrc）交給 entrance/reveal 路徑滑（免搶在 box clip 前被遮）。slideThumbIn 自帶 once guard。
      // 縮圖 hover 轉正、離開換新角（同 album，user 2026-10-19；press 只有一張、不攤開）。點開 viewer／lightbox 時
      // overlay 觸發的 mouseleave 先不換角，等 sccd:lightbox-closed（淡出收完）才換（同 album pendingStack）
      const pressThumbHover = SCCDHelpers.isDesktopLayout();
      listEl.querySelectorAll('.press-item').forEach(el => {
        const item = /** @type {HTMLElement} */ (el);
        const img = /** @type {HTMLImageElement|null} */ (item.querySelector('.press-thumb-img'));
        if (img && !(img.complete && img.naturalWidth)) img.addEventListener('load', () => slideThumbIn(item));
        const t = /** @type {HTMLElement|null} */ (item.querySelector('.press-item-thumb'));
        if (!pressThumbHover || !t) return;
        let lbOpen = false;
        const settle = () => {
          const deg = SCCDHelpers.rerollAngle(albumThumbDeg, t.dataset.initDeg);
          t.dataset.initDeg = deg.toFixed(2);
          gsap.to(t, { rotation: deg, duration: DUR.fast, ease: EASE.enterSoft });
        };
        item.addEventListener('mouseenter', () => gsap.to(t, { rotation: 0, duration: DUR.fast, ease: EASE.enterSoft }));
        item.addEventListener('mouseleave', () => { if (!lbOpen) settle(); });
        if (item.style.cursor) item.addEventListener('click', () => {   // 有設 pointer 游標＝上面綁了開 viewer／lightbox 的 click
          lbOpen = true;
          document.addEventListener('sccd:lightbox-closed', () => { lbOpen = false; settle(); }, { once: true });
        });
      });

      // marquee 溢出偵測（panel 顯示後才執行）
      // 不 self-null：tab 切回 / window resize 變寬度後需重算；applyMarqueeOverflow 內含 dual-copy → single
      // reset 邏輯所以重跑安全
      _pressMarqueeInit = () => {
        runMarqueeOverflow(listEl,
          '.press-item-title-en, .press-item-title-zh, .press-item-subtitle',
          '.press-marquee-inner, .press-subtitle-inner', '.press-item');
      };
      // sort 重渲染的新 DOM 沒 marquee（user 2026-07-03 手機報）→ 每次 render 尾端重跑；
      // panel 隱藏時量寬 0 = 無害 no-op，showLibPanel 顯示時會再觸發補量
      requestAnimationFrame(_pressMarqueeInit);
    }

    renderItems(getSorted());
    maybeRevealDeferredPanel('lib-panel-press');  // deep-link 遞延首渲染：commit 完才整組 clip-reveal（未遞延＝no-op）

    const pressEmptyState = ensureEmptyState(listEl);

    function applyFiltersWithRef() {
      const q = searchInput ? searchInput.value.trim().toLowerCase() : '';
      const matchYears = q ? new Set() : null;   // 搜尋下有結果的年份（年份鈕淡化用，見 setSearchMatch）
      listEl.querySelectorAll('.press-year-block').forEach(block => {
        const yearMatch = selectedYears.size === 0 || selectedYears.has(block.dataset.year);
        let anyVisible  = false;
        block.querySelectorAll('.press-item').forEach(item => {
          const searchMatch = !q || item.dataset.search.includes(q);
          if (matchYears && searchMatch) matchYears.add(block.dataset.year);
          const visible = yearMatch && searchMatch;
          item.style.display = visible ? '' : 'none';
          if (visible) anyVisible = true;
        });
        block.style.display = anyVisible ? '' : 'none';
      });
      setYearSearchMatch(matchYears);
      restripeZebra(listEl, '.press-item'); // 篩後依可見順序重排斑馬
      // Empty state：任何篩選組合（search / 年份）歸零都顯示（user 2026-08-10：不限 search）
      const anyVisible = /** @type {HTMLElement[]} */ ([...listEl.querySelectorAll('.press-year-block')]).some(b => b.style.display !== 'none');
      pressEmptyState.classList.toggle('hidden', anyVisible);
    }

    // 年份 Picker
    const years = [...new Set(sorted.map(p => String(p.year)))].sort((a, b) => Number(b) - Number(a));
    const { selected: selectedYears, clear: clearYears, setSearchMatch: setYearSearchMatch } = createYearPicker(yearPickerEl, years, then => filterWithExit(listEl, before => { applyFiltersWithRef(); clipWipeChangedBlocks(listEl, before); then?.(); }, { apply: applyFiltersWithRef, changedOnly: true }));
    PANEL_RESETS.press = () => {
      if (!selectedYears.size) return false;
      clearYears(); applyFiltersWithRef();
      return true;
    };

    // 排序
    const sortBtn = document.getElementById('library-press-sort-btn');
    if (sortBtn) {
      bindSortArrowSpin(sortBtn);
      sortBtn.addEventListener('click', () => {
        latestFirst = !latestFirst;
        setSortIcons(sortBtn, latestFirst);
        filterWithExit(listEl, () => {
          renderItems(getSorted());
          applyFiltersWithRef();
          clipWipeItems(cullNearViewport(visibleListItems(listEl), listEl));   // 畫外重播沒人看（同 clipWipeChangedBlocks 的 cull 慣例）
        }, { say: latestFirst ? '已改為由新到舊排序' : '已改為由舊到新排序' });
      });
    }

    if (searchInput) searchInput.addEventListener('input', debounceInput(makeSearchReveal(listEl, () => visibleListItems(listEl), applyFiltersWithRef)));

    applyFiltersWithRef();

  } catch (e) {
    console.error('Library press load error:', e);
  }
}

// ── Files Panel ───────────────────────────────────────────────────────────────

// Directus library_documents row → 前台 files item shape
function mapDirectusFilesRow(row) {
  const images = Array.isArray(row.images)
    ? row.images.map(j => j?.directus_files_id?.filename_disk).filter(Boolean)
        .map(cdnUrl)   // CloudFront 圖片 URL（繞過弱機 /assets）；即時 filename_disk＝離線 webp 轉檔自動跟上
    : [];
  const videoUrls = Array.isArray(row.videoUrls) ? row.videoUrls.filter(Boolean) : [];
  const documentFile = row.pdf;
  return {
    id: row.id,
    titleEn: row.titleEn || '',
    titleZh: row.titleZh || '',
    subtitleEn: row.subtitleEn || '',
    subtitleZh: row.subtitleZh || '',
    year: row.year || '',
    // 走 CloudFront（cdnUrl）繞過弱機 /assets 逾時；封面沿用即時 filename_disk 組 CloudFront URL，跟其餘卡片圖
    // + 首頁浮動書卡（floating-items files 分類）用**同一個 URL** → 點浮卡跳進來時瀏覽器快取已 warm、封面秒出（user 2026-08-19）。
    cover: cdnUrl(row.cover?.filename_disk),
    // pdfLink（貼的 CloudFront／S3 網址）優先；沒填才用上傳檔走 CloudFront（filename_disk，繞過弱機 /assets 逾時）。
    // 與 award ref / degree-show / activities / cross-ref key 共用 pdfOpenUrl → 開檔 URL 與反查 key 逐字元一致。
    pdfUrl: pdfOpenUrl(row.pdfLink, row.pdf),
    documentMimeType: typeof documentFile === 'object' ? documentFile?.type || '' : '',
    docType: row.docType || '',   // 文件分類 dropdown（books/contributions/booklets/other），空＝未分類
    categories: row.categories || [],
    references: row.references || [],
    images,
    videoUrls,
  };
}

// 封面本體（<img> 或 --empty div）從隨機方向平移滑入遮罩，底下 mask 灰卡透出＝看得到「圖在動」的位移
// （灰卡均勻色，讓灰卡動看起來像 wipe→動的是有紋理的圖才有位移感，user 2026-08-24）。guarded：一張只滑一次。
// 第一次進場的卡（revealFilesCards seq 記 _seqAt）：時長／曲線同 faculty 卡的圖（CARD_SEQ.IMG_DUR；曲線≈GSAP power3.out＝EASE.enter 的 CSS 版）、
//   輪到才滑，圖比輪到的時間晚到＝到了就滑。其餘（篩選／sort 重播）＝原本的 DUR.medium ease-out。方向記在 data-slide-dir＝退場沒就位的沿原路回去
const COVER_EASE = 'cubic-bezier(0.165, 0.84, 0.44, 1)';
const COVER_REST = 'translate(0%, 0%)';
function slideCoverIn(card) {
  if (card.dataset.coverSlid) return;
  card.dataset.coverSlid = '1';
  const cover = /** @type {HTMLElement|null} */ (card.querySelector('.files-item-cover'));
  if (!cover) return;
  cover.style.transition = 'none';
  cover.style.transform  = cover.dataset.slideDir = pickCoverSlideDir();  // 同步設起點：圖第一次上色就在畫外、不閃 rest
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const seqAt = /** @type {any} */ (card)._seqAt;   // 沒有＝整批版（篩選／sort 重播）：原本的 0.5s、不等
    cover.style.transition = seqAt
      ? `transform ${CARD_SEQ.IMG_DUR}s ${COVER_EASE} ${Math.max(0, seqAt - performance.now()) / 1000}s`
      : `transform ${DUR.medium}s ease-out`;
    cover.style.transform  = COVER_REST;
    const done = (e) => {
      // 終點不是就位＝滑到一半被退場接手（playPanelBodyExit）：別清，清了封面會在退場尾巴彈回來
      if (e.propertyName !== 'transform' || cover.style.transform !== COVER_REST) return;
      if (e.elapsedTime + 0.05 < (seqAt ? CARD_SEQ.IMG_DUR : DUR.medium)) return;   // 起跑即 end 不算（見 playAwardItem clearTxt）
      cover.removeEventListener('transitionend', done);
      cover.style.transition = ''; cover.style.transform = '';
    };
    cover.addEventListener('transitionend', done);
  }));
}

// 卡片目前是否落在 files 捲動容器的可視範圍（判「圖載好的當下卡片看不看得到」，決定滑入或直接就位）。
function coverCardVisible(card) {
  const r = card.getBoundingClientRect();
  const scroller = document.getElementById('library-files-scroll');
  if (scroller) { const s = scroller.getBoundingClientRect(); return r.bottom > s.top && r.top < s.bottom; }
  return r.bottom > 0 && r.top < (window.innerHeight || 0);
}

// 進場 gate＝「圖 ready 才滑」：沒 placeholder（封面框載入中留白）、圖畫好後才 clip-reveal 進場（user 2026-08-24）。
// ⚠️故意在 ready 才滑＝不滑一個空白框（延續 2026-08-16「不滑透明框」精神，只是等待期由灰卡改留白）。
// 仍守可視 gate：ready 當下卡在畫外（預載）就直接就位不動畫（效能定案）。
function maybeSlideCover(card) {
  if (card.classList.contains('files-card-pending')) return;  // 預藏卡：等 revealFilesCards 移除 pending 後才滑（免已渲染封面提早滑/重播＝打架，user 2026-09-02）
  if (card.dataset.coverReady && coverCardVisible(card)) slideCoverIn(card);
}

// 把 PDF 第一頁 render 成封面貼到卡片的 .files-item-cover--empty（原地轉背景圖，不 replaceWith：hover 旋轉 handler 已抓住此節點）
function applyPdfCoverTo(card, pdfUrl) {
  return renderPdfCover(pdfUrl).then(dataUrl => {
    const ph = card.querySelector('.files-item-cover--empty');
    if (!dataUrl || !ph) { delete card.dataset.coverPending; return; }  // render 失敗也解 hover 上色閘
    const probe = new Image();
    probe.onload = () => {
      // 同 onReady：對齊捲動窗口內延後套用（layout 寫入＋reveal 不落在逐幀捲動中）
      if (lazyCoversHeld()) { setTimeout(() => probe.onload(null), 250); return; }
      // 照 PDF 頁面實際比例撐 mask（ph 本體恆填滿 mask，比例統一由 mask 的 --cover-ratio 管）
      const mask = /** @type {HTMLElement|null} */ (ph.closest('.files-item-cover-mask'));
      if (mask) mask.style.setProperty('--cover-ratio', String(probe.naturalWidth / probe.naturalHeight));
      ph.style.backgroundImage = `url(${dataUrl})`;
      ph.style.backgroundSize = 'cover';
      card.dataset.coverReady = '1';
      delete card.dataset.coverPending;
      maybeSlideCover(card);   // ready＋可見才滑入（畫外預載的直接就位）
    };
    probe.src = dataUrl;
  });
}

// 封面角：sign 隨機 × magnitude 1~3，範圍 [-3,-1] ∪ [1,3]，排除 0 和近 0 避免卡片看起來都一樣（出生＋hover 離開換新角共用）
const filesCoverDeg = () => (Math.random() < 0.5 ? -1 : 1) * (1 + Math.random() * 2);

async function initFilesPanel() {
  try {
    let filesData;
    try {
      filesData = await fetchFilesData();   // 每次進頁重抓（後台編輯重整即生效）
    } catch (cmsErr) {
      console.warn('[files] Directus 抓取失敗/無資料：', cmsErr.message);
      filesData = [];
    }
    await firstLibRenderReady(); // deep-link 進場時延到 entrance-done 才 render（未 arm＝即刻過）

    const listEl       = document.getElementById('library-files-list');
    const yearPickerEl = document.getElementById('library-files-year-picker');
    const searchInput  = document.getElementById('library-files-search');
    if (!listEl) return;

    // 分類 tag 顯示文字：優先後台 ui_labels（可改），斷線退 DOCTYPE_FALLBACK。cached、快。
    const uiMap = await loadUiLabels().catch(() => ({}));
    const doctypeLabel = (dt) => {
      const row = uiMap[`lib.doctype.${dt}`] || {};
      const [fe, fz] = DOCTYPE_FALLBACK[dt] || ['', ''];
      return [row.en || fe, row.zh || fz].filter(Boolean).join(' ');
    };

    let latestFirst = true;
    // 年份 → 英文標題 A-Z（同 press，user 2026-08-08 指定；箭頭只翻年份方向、年內恆 A-Z）
    const byYearThenTitle = yearDir => (a, b) =>
      yearDir * (Number(b.year) - Number(a.year)) ||
      String(a.titleEn || '').localeCompare(String(b.titleEn || ''), 'en', { sensitivity: 'base' });
    const sorted = [...filesData].sort(byYearThenTitle(1));
    const getSorted = () => [...filesData].sort(byYearThenTitle(latestFirst ? 1 : -1));

    let coverPromises = [];   // 首批 eager render 的 PDF 封面工作（首載 reveal gate 用）
    let _coverIO = null;      // 其餘封面的懶載 observer（re-render / 離頁要 disconnect）

    // PDF 封面懶載（user 2026-08-11）：一頁幾十本掃描檔全開場 render＝點開 Files 卡頓。
    // 首 EAGER_COVERS 張直接 render（餵 reveal gate、pre-warm 首屏），其餘捲到近視窗（IO rootMargin）才 render。
    // renderPdfCover 本身有併發閘門 3 + sessionStorage 快取；懶載再砍掉「沒看到的也 render」那段。
    const EAGER_COVERS = 10;
    // needCover＝pdf.js fallback 現畫（沒 cover 的書）；lazyImgCards＝預產封面 <img> 視窗外延後補 src。
    // 同一個 IO 兼管兩種：card 上有 lazyPdfCover → 現畫；card 內有 img[data-lazy-src] → 補 src。
    function scheduleCovers(needCover, lazyImgCards = []) {
      if (_coverIO) { _coverIO.disconnect(); _coverIO = null; }
      const loadLazyImg = (card) => {
        const img = card.querySelector('img[data-lazy-src]');
        if (img) { img.src = img.dataset.lazySrc; delete img.dataset.lazySrc; }
      };
      // deep-link 落點窗口優先（user 2026-09-11「只有點的那本書有封面、其他沒有」）：目標「同年份 block」的
      // 封面全數升級 eager、搶在網路佇列最前——否則長距捲動途中 IO 會把上方幾百張全排進佇列，落點鄰卡
      // 反而最後才輪到。target 本體的 eager 在 render 時已短路處理（見 eagerImg）。
      const dlHash = (window.location.hash || '').slice(1);
      if (dlHash.startsWith('f-')) {
        const safeDl = dlHash.replace(/["\\]/g, '\\$&');
        const tEl = document.getElementById(dlHash) || listEl.querySelector(`[id^="${safeDl}"]`);
        const blk = tEl && tEl.closest('.files-year-block');
        if (blk) {
          for (let i = needCover.length - 1; i >= 0; i--) {
            if (blk.contains(needCover[i].card)) { coverPromises.push(applyPdfCoverTo(needCover[i].card, needCover[i].pdfUrl)); needCover.splice(i, 1); }
          }
          for (let i = lazyImgCards.length - 1; i >= 0; i--) {
            if (blk.contains(lazyImgCards[i])) { loadLazyImg(lazyImgCards[i]); lazyImgCards.splice(i, 1); }
          }
        }
      }
      needCover.slice(0, EAGER_COVERS).forEach(c => coverPromises.push(applyPdfCoverTo(c.card, c.pdfUrl)));
      const lazy = needCover.slice(EAGER_COVERS);
      if (!lazy.length && !lazyImgCards.length) return;
      const scroller = document.getElementById('library-files-scroll');
      if (!('IntersectionObserver' in window) || !scroller) {   // 無 IO 保底：全部直接載
        lazy.forEach(c => applyPdfCoverTo(c.card, c.pdfUrl));
        lazyImgCards.forEach(loadLazyImg);
        return;
      }
      _coverIO = new IntersectionObserver((entries, obs) => {
        entries.forEach(e => {
          if (!e.isIntersecting) return;
          if (lazyCoversHeld()) { deferCoverTarget(obs, e.target); return; }  // deep-link 對齊捲動窗口：擱置、過後 re-observe
          obs.unobserve(e.target);
          const url = e.target.dataset.lazyPdfCover;
          if (url) applyPdfCoverTo(e.target, url);
          loadLazyImg(e.target);
        });
      }, { root: scroller, rootMargin: '400px 0px' });   // 提前 400px render，捲到時已就緒
      lazy.forEach(c => { c.card.dataset.lazyPdfCover = c.pdfUrl; _coverIO.observe(c.card); });
      lazyImgCards.forEach(card => _coverIO.observe(card));
      registerPageCleanup(() => { if (_coverIO) { _coverIO.disconnect(); _coverIO = null; } });
    }

    function renderItems(data) {
      coverPromises = [];
      const needCover = [];   // 待 render 封面的卡片：{ card, pdfUrl }；首批 eager、其餘懶載
      let eagerImgs = 0;      // 預產封面 <img>：首批直接 src、其餘視窗外延後（user 2026-08-18「只先載視窗內」）
      const lazyImgCards = [];
      // deep-link（#f-<id>）目標卡：即使排在 EAGER_COVERS 之後也 eager 載封面，點首頁浮動書卡跳進來時
      // 封面立刻出（不必等捲到才 IO 補 src）；cover 走 bare /assets URL＝跟浮卡同 URL 共用快取＝秒出。
      const deepLinkTargetId = (window.location.hash || '').slice(1).startsWith('f-') ? window.location.hash.slice(1) : '__none__';
      listEl.innerHTML = '';
      groupByYear(data).forEach(group => {
        const block = document.createElement('div');
        block.className    = 'files-year-block';
        block.dataset.year = group.year;

        const label = document.createElement('div');
        label.className   = 'press-year-label';
        const labelText = document.createElement('span');
        labelText.className = 'year-label-text';  // 原 files-year-label-text，08-10 四 panel 統一 text-only dim class
        labelText.textContent = group.year;
        label.appendChild(labelText);
        block.appendChild(label);

        const grid = document.createElement('div');
        grid.className = 'files-grid';

        group.items.forEach(item => {
          const div  = document.createElement('div');
          div.className  = 'files-item files-item-card files-card-pending';   // 出生預藏標題（A-4）；捲入視窗才由 revealFilesCards 揭
          if (item.id) div.id = `f-${item.id}`;
          div.dataset.year   = String(item.year);
          div.dataset.cat    = item.docType || '';   // 分類篩選用（空＝未分類，任何 chip 都不選中）
          div.dataset.search = [item.titleEn, item.titleZh, item.subtitleEn, item.subtitleZh].filter(Boolean).join(' ').toLowerCase();

          const accentColor = SCCDHelpers.getRandomAccentColor();
          const finalDeg = filesCoverDeg();
          // 2026-08-16 封面進場改 clip-reveal（同 faculty 卡）：rotation + 尺寸約束搬到 .files-item-cover-mask
          // （overflow:clip 遮罩），封面本體填滿 mask、進場在內滑動；mask 比例由 --cover-ratio 依圖實際比例設
          // （replicate 原 <img> max-w/h auto 的 contain 行為），clip 在旋轉後 local box 生效＝不切旋轉角。
          // 圖片型 document 沒有另外指定 cover 時，直接以檔案本身作為封面。
          const coverUrl = item.cover || (isImageDocumentUrl(item.pdfUrl, item.documentMimeType) ? item.pdfUrl : '');
          // ⚠️ 不能 loading="lazy"（原生判定圖被 clip 在視窗外＝永不載入，2026-08-18 實測）：
          // 懶載自己來——首批 EAGER_COVERS 張直接 src，其餘不設 src、IO 靠近視窗才補（見 scheduleCovers）
          // deep-link 目標卡先判（短路 → 不佔 eager 名額）；否則照首批 EAGER_COVERS
          const eagerImg = coverUrl && (div.id.startsWith(deepLinkTargetId) || eagerImgs++ < EAGER_COVERS);
          const coverContent = coverUrl
            ? `<img class="files-item-cover" decoding="async"${eagerImg ? ` src="${coverUrl}"` : ''} alt="">`
            : `<div class="files-item-cover files-item-cover--empty"></div>`;
          const coverHtml = `
            <div class="files-card-cover-wrap">
              <div class="files-item-cover-inner">
                <div class="files-item-cover-mask" data-init-deg="${finalDeg}" style="transform: rotate(${finalDeg}deg);">
                  ${coverContent}
                </div>
                <div class="files-thumb-overlay" style="background: ${accentColor};"></div>
              </div>
            </div>`;
          const titleEnHtml = item.titleEn ? `<p class="files-item-title-en"><span class="files-marquee-inner">${item.titleEn}</span></p>` : '';
          const titleZhHtml = item.titleZh ? `<p class="files-item-title-zh"><span class="files-marquee-inner">${item.titleZh}</span></p>` : '';
          const subEnHtml = item.subtitleEn ? `<p class="files-item-subtitle-en"><span class="files-marquee-inner">${item.subtitleEn}</span></p>` : '';
          const subZhHtml = item.subtitleZh ? `<p class="files-item-subtitle-zh"><span class="files-marquee-inner">${item.subtitleZh}</span></p>` : '';
          const subtitleHtml = (item.subtitleEn || item.subtitleZh) ? `<div class="files-item-subtitle-lines">${subEnHtml}${subZhHtml}</div>` : '';
          // 分類 tag（有 docType 才渲染，貼在副標下方；文字來自 ui_labels 可後台改，過長桌面 hover 跑 marquee）
          const catTag = item.docType && DOCTYPE_FALLBACK[item.docType]
            ? `<div class="files-item-subtitle-wrap"><span class="files-item-subtitle-tag"><span class="files-marquee-inner">${doctypeLabel(item.docType)}</span></span></div>`
            : '';
          div.innerHTML = `
            ${coverHtml}
            <div class="files-item-titles files-card-info">
              <div class="files-item-titles-text" role="heading" aria-level="3">${titleEnHtml}${titleZhHtml}</div>
              ${subtitleHtml}
              ${catTag}
            </div>`;

          // 會有封面但還沒 ready 的卡標 coverPending：hover/highlight 不上色（accent 疊空封面＝裸色塊，
          // user 2026-09-11）；封面 ready 或載入失敗時清掉
          if (coverUrl || item.pdfUrl) div.dataset.coverPending = '1';

          // <img> 封面載入後把實際比例寫進 mask 的 --cover-ratio（載入前/placeholder 用預設 4/5）
          const coverImg = /** @type {HTMLImageElement|null} */ (div.querySelector('img.files-item-cover'));
          if (coverImg) {
            const maskEl = coverImg.parentElement;
            const onReady = () => {
              // deep-link 對齊捲動窗口內延後套用：--cover-ratio 寫入＝改 layout、slideCover＝style recalc，
              // 落在逐幀捲動中會掉幀（block eager 封面 decode 完剛好在捲動中）；窗口過後（≈落地）才一次套
              if (lazyCoversHeld()) { setTimeout(onReady, 250); return; }
              if (coverImg.naturalWidth && coverImg.naturalHeight && maskEl) {
                maskEl.style.setProperty('--cover-ratio', String(coverImg.naturalWidth / coverImg.naturalHeight));
              }
              div.dataset.coverReady = '1';
              delete div.dataset.coverPending;
              maybeSlideCover(div);   // ready＋可見才 clip-reveal 進場（畫外預載直接就位）
            };
            // 沒 src 的 img「complete=true 但 naturalWidth=0」→ 懶載的也要掛 load listener 等日後補 src
            if (coverImg.complete && coverImg.naturalWidth) onReady();
            else coverImg.addEventListener('load', onReady, { once: true });
            coverImg.addEventListener('error', () => { delete div.dataset.coverPending; }, { once: true });
            if (!eagerImg) { coverImg.dataset.lazySrc = coverUrl; lazyImgCards.push(div); }
          }

          // 後台沒設 cover 時抓 PDF 第一頁當封面（cover 欄位＝選填覆蓋；同首頁 floating press 卡）。
          // 收集起來交給 scheduleCovers 懶載（首批 eager、其餘捲近視窗才 render，見上）。
          if (!coverUrl && item.pdfUrl) {
            needCover.push({ card: div, pdfUrl: item.pdfUrl });
          }

          // 同 Press panel：後台放圖/影片 → media lightbox；只放 PDF → PDF viewer（圖/影片優先）。
          // document 一律帶 watermark:true（PDF 與 media 都要浮水印）。
          const imgList = (item.images && item.images.length) ? item.images : (item.image ? [item.image] : []);
          const vidList = (item.videoUrls && item.videoUrls.length) ? item.videoUrls : (item.videoUrl ? [item.videoUrl] : []);
          if (imgList.length || vidList.length) {
            div.style.cursor = 'var(--cursor-pointer)';
            const media = [];
            imgList.forEach(src => media.push({ type: 'image', src, thumb: src }));
            vidList.forEach(url => {
              const m = videoMediaFromUrl(url, imgList[0] || '');
              if (m) media.push(m);
            });
            if (media.length) {
              const lbTitle = { en: item.titleEn || '', zh: item.titleZh || '' };
              div.addEventListener('click', async () => {
                const references = await resolveLibManualRefs(item);
                document.dispatchEvent(new CustomEvent('sccd:open-lightbox', { detail: { media, index: 0, title: lbTitle, color: accentColor, references, shareUrl: libShareUrl(item.id && `f-${item.id}`), watermark: true } }));
              });
              makeActivatable(div, [item.titleEn, item.titleZh].filter(Boolean).join(' ')); // 無障礙：文件項可 Tab + Enter 開
            }
          } else if (item.pdfUrl) {
            div.style.cursor = 'var(--cursor-pointer)';
            const title = { en: item.titleEn || '', zh: item.titleZh || '' };
            div.addEventListener('click', async () => {
              const auto = isImageDocumentUrl(item.pdfUrl, item.documentMimeType)
                ? []
                : await (await import('./pdf-cross-ref-index.js')).getPdfRefSources(item.pdfUrl);
              const references = unionRefs(auto, await resolveLibManualRefs(item));
              openLibraryDocument({
                url: item.pdfUrl, item, title, color: accentColor, references,
                shareUrl: libShareUrl(item.id && `f-${item.id}`),
              });
            });
            makeActivatable(div, [item.titleEn, item.titleZh].filter(Boolean).join(' ')); // 無障礙：文件項可 Tab + Enter 開
          }

          grid.appendChild(div);
        });

        block.appendChild(grid);
        listEl.appendChild(block);
      });

      // 封面：首批 eager render、其餘捲到近視窗才懶載（卡片已在 DOM，可掛 IO）
      scheduleCovers(needCover, lazyImgCards);

      if (SCCDHelpers.isDesktopLayout()) {
        listEl.querySelectorAll('.files-item-card').forEach(item => {
          // hover 轉回 0°、離開換新角（user 2026-10-19）：目標改 mask（旋轉載體 2026-08-16 搬到 mask；封面本體的 transform 留給進場滑動）
          const mask = /** @type {HTMLElement|null} */ (item.querySelector('.files-item-cover-mask'));
          if (!mask) return;
          // 點開 viewer／lightbox 期間維持 0°（overlay 蓋上觸發的 mouseleave 不換角），收完才換新角（user 2026-10-19；同 press 縮圖）
          let lbOpen = false;
          const settle = () => {
            const deg = SCCDHelpers.rerollAngle(filesCoverDeg, mask.dataset.initDeg);
            mask.dataset.initDeg = String(deg);
            gsap.to(mask, { rotation: deg, duration: DUR.fast, ease: EASE.enterSoft });
          };
          item.addEventListener('mouseenter', () => {
            gsap.to(mask, { rotation: 0, duration: DUR.fast, ease: EASE.enterSoft });
          });
          item.addEventListener('mouseleave', () => { if (!lbOpen) settle(); });
          if (item.style.cursor) item.addEventListener('click', () => {   // 有設 pointer 游標＝綁了開 viewer／lightbox 的 click
            lbOpen = true;
            document.addEventListener('sccd:lightbox-closed', () => { lbOpen = false; settle(); }, { once: true });
          });
        });
      }

      bindListItemHover(listEl, '.files-item', '.files-thumb-overlay');

      _filesMarqueeInit = () => {
        runMarqueeOverflow(listEl, '.files-item-title-en, .files-item-title-zh, .files-item-subtitle-en, .files-item-subtitle-zh, .files-item-subtitle-tag', '.files-marquee-inner', '.files-item');
      };
      // 同 press：sort 重渲染後重跑 marquee（隱藏時 no-op、顯示時 showLibPanel 補量）
      requestAnimationFrame(_filesMarqueeInit);
    }

    // 首載揭卡只管「分頁早就進場完、資料才到」（手機直接開／重新整理在 #documents）。分頁還沒進場＝卡留著預藏，
    //   等 playPanelReveal 在 chrome 序列尾揭：這裡先揭＝在還蓋著的分頁底下播，分頁進場時又把播到一半的卡的隱藏態清掉（2026-11-16）
    const panelRevealed = !!document.getElementById('lib-panel-files')?.dataset.libChromeShown;
    const firstReveal = () => { if (panelRevealed) revealFilesCards(visibleFilesCards(listEl), !listEl.dataset.libTouched); };

    renderItems(getSorted());
    maybeRevealDeferredPanel('lib-panel-files');  // deep-link 遞延首渲染：commit 完才整組 clip-reveal（未遞延＝no-op）

    // 首載揭卡：預產封面 <img> 不等載入、直接揭（user 2026-08-18「點 documents 直接出內容」；
    // 快取時瞬顯、未快取灰底先滑入、圖到自動補）。只剩 pdf.js fallback 現畫的（沒 cover 的新書）
    // 保留原 gate：等首屏前 8 張或 1s（08-08「半成品畫面」決策現僅適用這條慢路徑）。
    if (coverPromises.length) {
      listEl.style.opacity = '0';
      Promise.race([
        Promise.allSettled(coverPromises.slice(0, 8)),
        new Promise(r => setTimeout(r, 1000)),
      ]).then(() => {
        listEl.style.opacity = '';
        firstReveal();
      });
    } else {
      firstReveal();
    }
    // 捲入才揭的 listener 只在 playPanelReveal 綁，而它看到「還沒有預藏卡」就不綁——資料比分頁進場晚到（手機直接開／重新整理在
    // #files：showPanel 在 init 當下就跑）＝永遠沒綁，往下捲的卡整張藏著不出現（user 2026-11-06）。渲染完補綁（冪等：先拆舊的）
    setupFilesScrollReveal(listEl);

    const filesEmptyState = ensureEmptyState(listEl);

    // 分類篩選（多選 toggle，全不選＝全部；同 album panel）
    const selectedCats = new Set();
    const filesCatBtns = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.lib-files-cat-btn')]);

    // 年份 picker「配合分類」（user 2026-08-26）：選了分類 → 該分類沒有的年份 disabled 半透明（09-28 起全年份常駐、不重建）。
    // 重播近視窗卡片進場＝對齊 album（user 2026-08-27；7s reflow thrash 根因已修故不卡）；先退場再套用（filterWithExit）
    const onYearFilter = (/** @type {(() => void)|undefined} */ then) => filterWithExit(listEl, before => { applyFilters(); clipWipeChangedBlocks(listEl, before); then?.(); }, { apply: applyFilters, changedOnly: true });
    // 分類（點分類鈕／分類 reset）：畫面內的卡先退場 → 保留最近年份位置套用 → 重播近視窗卡片
    const onCatFilter = () => filterWithExit(listEl, () => {
      filterKeepingNearestYear(listEl, applyFilters);
      clipWipeItems(visibleFilesCards(listEl));  // 重播近視窗卡片進場（含副標 clip-reveal）＝對齊 album（user 2026-08-27）
    }, { apply: applyFilters });
    const availYears = (ignoreCats = false) => {
      const isAll = ignoreCats || selectedCats.size === 0;
      const set = new Set();
      listEl.querySelectorAll('.files-item').forEach(it => { if (isAll || selectedCats.has(it.dataset.cat)) set.add(it.dataset.year); });
      return [...set].sort((a, b) => Number(b) - Number(a));
    };
    // 全年份都列、切分類只原地標 disabled（user 2026-09-28，取代 08-26「只列該分類年份＋重建」）
    const { selected: selYears, setEnabled: setYearsEnabled, clear: clearYears, setSearchMatch: setYearSearchMatch } = createYearPicker(yearPickerEl, availYears(true), onYearFilter);
    PANEL_RESETS.files = () => {
      if (!selYears.size && !selectedCats.size) return false;
      selectedCats.clear(); clearYears(); setYearsEnabled(new Set(availYears())); applyFilters();
      return true;
    };
    // 分類 reset（桌面，同年份 reset）：清分類＝同點分類鈕的後續（年份可點範圍、保留最近年份位置、重播近視窗卡片）
    const catReset = attachCatPager(document.getElementById('library-files-cat-filter'), () => {
      selectedCats.clear();
      setYearsEnabled(new Set(availYears()));
      onCatFilter();
    });

    function applyFilters() {
      const q = searchInput ? searchInput.value.trim().toLowerCase() : '';
      // 分類↔年份雙向：先依選取年份退選／淡化分類；有分類被退選＝年份可點範圍跟著放寬
      if (syncCatBtns(filesCatBtns, selectedCats, listEl, selYears, q)) setYearsEnabled(new Set(availYears()));
      setResetShown(catReset, selectedCats.size > 0);
      const isAll = selectedCats.size === 0;
      const singleCat = selectedCats.size === 1;   // 單選＝卡片下方分類 tag 冗餘（全同類）
      const matchYears = q ? new Set() : null;   // 搜尋＋分類下有結果的年份（年份鈕淡化用，見 setSearchMatch）
      listEl.querySelectorAll('.files-year-block').forEach(block => {
        const yearMatch = selYears.size === 0 || selYears.has(block.dataset.year);
        let anyVisible  = false;
        block.querySelectorAll('.files-item').forEach(item => {
          const catMatch    = isAll || selectedCats.has(item.dataset.cat);
          const searchMatch = !q || item.dataset.search.includes(q);
          if (matchYears && catMatch && searchMatch) matchYears.add(block.dataset.year);
          const visible = catMatch && yearMatch && searchMatch;
          item.style.display = visible ? '' : 'none';
          if (visible) anyVisible = true;
          // 只選一個分類時 tag 全同類＝多餘 → display:none（user 2026-08-26：不渲染、**不占位**＝消除標題下方
          // 隱形空白；卡片隨之收短、交還 .files-grid 依「該行最高」重新等高）。2 類以上才顯示供區分。
          item.dataset.hideCatTag = singleCat ? '1' : '';
          const tagWrap = item.querySelector('.files-item-subtitle-wrap');
          if (tagWrap) {
            tagWrap.style.display = singleCat ? 'none' : '';
            tagWrap.style.transform = '';  // 清舊 yPercent 殘留；純寫入不讀 layout（⚠️改回逐項 gsap.set clearProps 會 reflow thrash＝篩選卡 7 秒，user 2026-08-26）
            // tag 若已被 revealFilesCards 包進 clip-reveal-wrapper，wrapper 也一起顯隱（否則 tag 藏時 wrapper 空殼仍占一格 flex gap＝標題下方留白）
            const w = tagWrap.parentElement;
            if (w && w.classList.contains('clip-reveal-wrapper')) w.style.display = singleCat ? 'none' : '';
          }
        });
        block.style.display = anyVisible ? '' : 'none';
      });
      // Empty state：任何篩選組合（search / 年份 / 分類）歸零都顯示（user 2026-08-10：不限 search）
      const anyVisible = /** @type {HTMLElement[]} */ ([...listEl.querySelectorAll('.files-year-block')]).some(b => b.style.display !== 'none');
      filesEmptyState.classList.toggle('hidden', anyVisible);
      setYearSearchMatch(matchYears);
    }

    syncCatBtns(filesCatBtns, selectedCats, listEl, selYears, '');   // 初始：完全沒 item 的分類 disabled
    filesCatBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const cat = btn.dataset.cat;
        if (selectedCats.has(cat)) { selectedCats.delete(cat); } else { selectedCats.add(cat); }
        if (selectedCats.size === filesCatBtns.filter(b => !b.disabled).length) selectedCats.clear();  // 可點的全選＝全部（回到無篩選）
        setYearsEnabled(new Set(availYears()));   // 當前分類沒有的年份 disabled（已選的退選、其餘選取保留）
        onCatFilter();
      });
    });

    const sortBtn = document.getElementById('library-files-sort-btn');
    if (sortBtn) {
      bindSortArrowSpin(sortBtn);
      sortBtn.addEventListener('click', () => {
        latestFirst = !latestFirst;
        setSortIcons(sortBtn, latestFirst);
        filterWithExit(listEl, () => {
          renderItems(getSorted());
          applyFilters();
          clipWipeItems(visibleFilesCards(listEl));
          setupFilesScrollReveal(listEl);   // 重渲染＝又是整批預藏卡；先前全揭完時 listener 已自拆
        }, { say: latestFirst ? '已改為由新到舊排序' : '已改為由舊到新排序' });
      });
    }

    // search diff reveal（A-3）：快照用 .files-item-card（clipWipeItems 內部自動把 files 卡路由到 revealFilesCards）
    if (searchInput) searchInput.addEventListener('input',
      debounceInput(makeSearchReveal(listEl, () => [...listEl.querySelectorAll('.files-item-card')].filter(el => /** @type {HTMLElement} */ (el).offsetParent !== null), applyFilters)));
    applyFilters();

  } catch (e) {
    console.error('Library files load error:', e);
  }
}

// ── Album Panel ───────────────────────────────────────────────────────────────

const ALBUM_SOURCES = [
  // 全數接 Directus＝單一 source of truth（user 2026-08-17 拍板；2026-09-02 起 Directus-only——本地 JSON fallback
  // 全退場，loader 失敗改讀 sessionStorage last-known-good、都沒有則 throw → 下方 .catch(()=>null) 該類相簿缺席）。
  // ⚠️album 過濾無圖項目 → 後台某類「有 row 但 0 圖」時該類相簿為空；等後台補圖才會顯示。
  //    degree-show/moment 走專用攤平/合併 loader（見各 source 檔）。
  { load: () => loadActivityCollection('activities_workshops'), cat: 'workshop' },
  { load: loadDegreeShowAlbum,            cat: 'degree-show' },
  { load: loadSummerCamp,                 cat: 'summer-camp' },
  { load: () => loadActivityCollection('activities_students_present'), cat: 'students-present' },
  { load: loadGeneralActivitiesAlbum,     cat: 'moment' },
  { load: () => loadActivityCollection('activities_lectures'), cat: 'lectures' },
  { load: () => loadActivityCollection('activities_industry'), cat: 'industry' },
  // others（library 自己上傳、不對應任何活動的相簿）＝Directus library_album，同步讓 award→album 的 M2A ref 有東西可渲染。
  { load: loadOthersAlbum,                cat: 'others' },
];

function getCover(item) {
  return item.cover || item.poster || item.coverImage || (item.images && item.images[0]) || '';
}

// library deep-link 分享網址（library.html#<domId>）：domId = 列表項目的 DOM id（press-* / f-* / album-*），
// 跟 hash deep-link / highlight 用的 element id 一致。跑在 library 頁 → location.pathname 即正確路徑（含子路徑部署前綴）。
// 給 lightbox（album）與 PDF viewer（press/files）內的 share btn 用。
function libShareUrl(domId) {
  // uuid 截前 8 碼（與首頁浮卡共用 shortLibId，細節＋落地相容見 library-deeplink.js）
  return domId ? `${location.origin}${location.pathname}#${shortLibId(domId)}` : undefined;
}

// 相簿 item 組裝（cover/影片/圖片 → media、references 原樣帶上）抽成快取 loader：
// Album panel render 與「award ref 指向 album（{type:'album'}）開 lightbox」共用同一份 item 索引。
let _albumItemsPromise = null;
function loadAlbumItemsCached() {
  if (_albumItemsPromise) return _albumItemsPromise;
  _albumItemsPromise = (async () => {
    const results = await Promise.all(
      ALBUM_SOURCES.map(s => s.load().catch(() => null))
    );
    const allItems = [];
    results.forEach((data, i) => {
      const { cat } = ALBUM_SOURCES[i];
      const groups = Array.isArray(data) ? data : [];
      groups.forEach(({ year, items }) => {
        if (!Array.isArray(items)) return;
        // camp 取消梯次無 startDate → 年份組 key '—'（非數字）：album 依年份排序/分組，略過
        if (!Number.isFinite(Number(year))) return;
        items.forEach(item => {
          const cover   = getCover(item);
          const titleEn = item.title_en || item.titleEn || item.title || '';
          // 兩種資料慣例並存：workshops 系 title=EN+title_zh=ZH；lectures/students-present 系 title=ZH+title_en=EN
          const titleZh = item.title_zh || item.titleZh || item.title_cn || ((item.title_en || item.titleEn) ? item.title : '') || '';
          const images  = (item.images || []).filter(s => s && s !== cover);
          let videos = [];
          if (item.videoUrl) videos = [item.videoUrl];
          else if (Array.isArray(item.videos)) videos = item.videos;
          // Directus 新 schema 影片欄 [{url}]（camp 等遷移後 collection）；與 legacy 合併
          if (Array.isArray(item.videoLinks)) {
            videos = [...videos, ...item.videoLinks.map(v => (v && typeof v === 'object') ? v.url : v).filter(Boolean)];
          }
          const media = [
            ...(cover ? [{ type: 'image', src: cover, thumb: cover }] : []),
            ...videos.map(url => videoMediaFromUrl(url, cover)).filter(Boolean),
            ...images.map(src => ({ type: 'image', src, thumb: src })),
          ];
          // 無任何媒體的項目不進相簿（camp 真實資料照片未上傳前整類自然缺席，上傳後自動出現）
          if (!media.length) return;
          // moment 來源混 visits/exhibitions/competitions/conferences 多子類，各自對應相簿 chip（data-cat）→
          // 用 item 自己的 category 當 cat（否則全壓成 'moment'，Forums/Visits/… chip 篩不到）；其餘來源 item 無 category 欄，維持來源 cat。
          const itemCat = cat === 'moment' ? (item.category || cat) : cat;
          allItems.push({ id: item.id, year, cat: itemCat, titleEn, titleZh, cover, media, references: item.references });
        });
      });
    });
    allItems.sort((a, b) => b.year - a.year);
    return allItems;
  })();
  return _albumItemsPromise;
}

// 縮圖欄寬＝本列 hover 攤開後的實寬（user 2026-10-04「每列標題到攤開縮圖的 gap 一樣、標題寬不必一致」）：
// 攤開不蓋標題，長標題交給 hover marquee。全部縮圖量好才設（讀 applyRatio 寫的 inline 寬、不讀 layout——
// cached 圖在列進 DOM 前就量）；未量好＝CSS 預設三張最大寬。欄寬一變 is-overflow 就舊了 → 重量 marquee。
const ALBUM_FAN_GAP = 12;   // hover 攤開縮圖間距（mouseenter 同用；library.css strip 預設寬同步）
// 縮圖堆疊角（album＋press 縮圖的出生＋hover 離開換新角共用）：偏正向 [0.5,6]、負向 [-4,-0.5]
const albumThumbDeg = () => (Math.random() < 0.4 ? -(Math.random() * 3.5 + 0.5) : (Math.random() * 5.5 + 0.5));
let _albumMqTimer = 0;
function fitAlbumStrip(item) {
  if (SCCDHelpers.isMobileLayout()) return;   // 手機／矮橫向 strip 是 CSS 100% 橫捲，不設
  const strip = /** @type {HTMLElement|null} */ (item.querySelector('.album-thumb-strip'));
  const ws = [...item.querySelectorAll('.album-thumb')].map(t => parseFloat(/** @type {HTMLElement} */ (t).style.width));
  if (!strip || !ws.length || ws.some(w => !w)) return;
  strip.style.width = `${ws.reduce((a, b) => a + b, 0) + ALBUM_FAN_GAP * (ws.length - 1)}px`;
  clearTimeout(_albumMqTimer);
  _albumMqTimer = setTimeout(() => { if (typeof _albumMarqueeInit === 'function') _albumMarqueeInit(); }, 100);
}

async function initAlbumPanel() {
  try {
    // ⭐四輪 Part 4：album pool＝12 條全量 query（9 activities collection＋degree-show＋summer-camp＋album），進頁時與
    //   documents/press/awards 併發搶 HTTP/1.1 連線＝弱機把 library_documents 拖到 queue 276-990ms（單發僅 0.45s）。
    //   非 album deep-link 時延後起跑，讓其他 panel 的 fetch 先過。single-flight cache＋award-ref lightbox 直呼 loadAlbumItemsCached
    //   不受此延遲（要用時自己觸發）。⚠️ 純延遲版（非完整 on-demand）：若使用者 <1.5s 內就切到 album 會短暫空白、隨即補上。
    if (resolveInitialTabFromHash() !== 'album') await new Promise(r => setTimeout(r, 1500));
    const sorted = await loadAlbumItemsCached();
    // 分類 tag / ref chip 顯示文字改吃 ui_labels（可後台改，與篩選鈕同源）；填模組級 _catUiMap 供 catLabel* 用
    _catUiMap = await loadUiLabels().catch(() => null);
    await firstLibRenderReady(); // deep-link 進場時延到 entrance-done 才 render（未 arm＝即刻過）

    const listEl       = document.getElementById('library-album-list');
    const yearPickerEl = document.getElementById('library-album-year-picker');
    const searchInput  = document.getElementById('library-album-search');
    if (!listEl) return;

    let latestFirst = true;
    const getSorted = () => latestFirst ? sorted : [...sorted].reverse();

    // 點開 lightbox 時 overlay 蓋上會觸發 item 的 mouseleave → 縮回 stack。
    // user 要求：展開狀態點進 lightbox 維持展開，等 lightbox 關閉才做 stack 動畫。
    // 記住該 item 的 stack 動作，延到 lightbox 淡出收完（sccd:lightbox-closed）才執行＝跟列底色同一拍換新角
    //（user 2026-10-19；原 sccd:close-lightbox 是關閉「開始」就發）。
    // 宣告在 initAlbumPanel 層、close listener 只註冊一次（renderItems 會因 sort 重跑，避免重複綁）。
    let pendingStack = null;
    const onLbClose = () => { if (pendingStack) { pendingStack(); pendingStack = null; } };
    document.addEventListener('sccd:lightbox-closed', onLbClose);
    registerPageCleanup(() => document.removeEventListener('sccd:lightbox-closed', onLbClose));

    function renderItems(data) {
      listEl.innerHTML = '';
      let rowIdx = 0; // 跨 year-block 連續編號，斑馬交替（同 award/activities）
      groupByYear(data).forEach(group => {
        const block = document.createElement('div');
        block.className    = 'album-year-block';
        block.dataset.year = group.year;

        const label = document.createElement('div');
        label.className   = 'press-year-label';
        const labelText = document.createElement('span');
        labelText.className = 'year-label-text';
        labelText.textContent = group.year;
        label.appendChild(labelText);
        block.appendChild(label);

        group.items.forEach(item => {
          const div = document.createElement('div');
          div.className      = 'files-item album-panel-item' + (rowIdx++ % 2 === 0 ? ' list-item-zebra' : '');
          if (item.id) div.id = `album-${item.id}`; // 供 hash deep link 使用
          div.dataset.year   = String(item.year);
          div.dataset.cat    = item.cat;
          div.dataset.search = [item.titleEn, item.titleZh].filter(Boolean).join(' ').toLowerCase();

          // random accent color per item (for hover overlay)
          const accentColor = SCCDHelpers.getRandomAccentColor();

          const catTagHtml = `<span class="files-item-subtitle-tag">${catLabelCombined(item.cat)}</span>`;

          // thumbnails: 預設只顯示前 3 張（2026-06-01 user 改：「預設 thumbnail 最多 3 張不會全部呈現」）
          // 點進 lightbox 後仍可看完整 media list（lightbox 取 item.media 不受此 slice 影響）
          // 桌面 CSS 仍套舊 absolute stack 視覺，手機 CSS 改 flex-wrap 排成自然 row（library.css album 手機 rule）
          // 手機（<768，同 library.css album 手機段）只出第一張（user 2026-10-27 同 press 單縮圖）：不能 CSS 藏——
          //   display:none 的 lazy 圖永遠不載，thumbsReady 等全部載好＝整列縮圖永遠不揭
          const thumbMedia = (item.media || []).slice(0, SCCDHelpers.isMobileLayout() ? 1 : 3);
          const thumbsHtml = thumbMedia.map((m, ti) => {
            const finalDeg = albumThumbDeg();
            const src = m.thumb || m.src;
            return `
              <div class="album-thumb" data-thumb-index="${ti}" data-init-deg="${finalDeg}" style="transform: rotate(${finalDeg}deg);">
                <img${lazySrcAttr(src)} alt="">
                <div class="album-thumb-overlay" style="background: ${accentColor};"></div>
                ${m.type === 'video' ? '<div class="album-thumb-play"></div>' : ''}
              </div>`;
          }).join('');

          const thumbStripHtml = thumbMedia.length > 0
            ? `<div class="album-thumb-strip thumb-reveal-pending">${thumbsHtml}</div>`
            : '';

          const titleEnHtml = item.titleEn ? `<p class="files-item-title-en"><span class="files-marquee-inner">${item.titleEn}</span></p>` : '';
          const titleZhHtml = item.titleZh ? `<p class="files-item-title-zh"><span class="files-marquee-inner">${item.titleZh}</span></p>` : '';
          const oneLang = !!(item.titleEn) !== !!(item.titleZh);
          div.innerHTML = `
            <div class="album-files-item-row">
              <div class="files-item-titles">
                <div class="files-item-titles-text${oneLang ? ' files-item-titles-text--center' : ''}">${titleEnHtml}${titleZhHtml}</div>
                <div class="files-item-subtitle-wrap album-cat-tag-wrap">${catTagHtml}</div>
              </div>
              ${thumbStripHtml ? `<div class="album-thumb-strip-wrap">${thumbStripHtml}</div>` : ''}
            </div>`;

          if (item.media && item.media.length > 0) {
            div.style.cursor = 'var(--cursor-pointer)';
            const lbTitle = { en: item.titleEn || '', zh: item.titleZh || '' };
            const lbColor = SCCDHelpers.getRandomAccentColor();
            const shareUrl = libShareUrl(item.id && `album-${item.id}`);
            // 直接從 Album panel 點 → 無 host，ref 顯示全部（含 award 反向 ref）；resolveLibManualRefs 解析 award→href chip
            // （原本傳 raw item.references → award 反向 ref 因無 section/itemId/href 被 lightbox-ref-btn 過濾掉、不顯示）
            // 再 union 一顆「回到來源活動」的 back-ref：workshop/lecture… 相簿圖片點開 lightbox 後可跳回該活動（user 2026-08-19）。
            div.addEventListener('click', async () => {
              const references = unionRefs([albumSourceRef(item)], await resolveLibManualRefs(item));
              document.dispatchEvent(new CustomEvent('sccd:open-lightbox', { detail: { media: item.media, index: 0, title: lbTitle, color: lbColor, references, shareUrl } }));
            });
            makeActivatable(div, [item.titleEn, item.titleZh].filter(Boolean).join(' ')); // 無障礙：相簿項可 Tab + Enter 開
          }

          // 圖片 load 後依比例設尺寸（default 和 hover 一致，不 crop）
          div.querySelectorAll('.album-thumb img').forEach(img => {
            const applyRatio = () => {
              const thumb = img.parentElement;
              const natW = img.naturalWidth;
              const natH = img.naturalHeight;
              if (!natW || !natH) return;

              const isLandscape = natW > natH;
              if (isLandscape) {
                // 橫式：max-width 8rem、max-height 4.5rem，等比例
                const maxW = 8 * 16;  // 8rem in px
                const maxH = 4.5 * 16; // 4.5rem in px
                const scale = Math.min(maxW / natW, maxH / natH);
                const w = Math.round(natW * scale);
                const h = Math.round(natH * scale);
                thumb.style.width  = w + 'px';
                thumb.style.height = h + 'px';
                img.style.width  = '100%';
                img.style.height = '100%';
              } else {
                // 直式：高度 4.5rem，寬度等比例
                const h = 4.5 * 16;
                const scale = h / natH;
                const w = Math.round(natW * scale);
                thumb.style.width  = w + 'px';
                thumb.style.height = h + 'px';
                img.style.width  = '100%';
                img.style.height = '100%';
              }
              fitAlbumStrip(div);
            };
            // 圖 ready 才滑 strip 進場（畫外滑入＝不 pop，user 2026-09-02）。已 cached（complete）的交給
            // entrance/reveal 路徑滑，避免搶在 box clip（色塊）之前＝被遮住看不到方向。
            const onThumbLoad = () => { applyRatio(); slideThumbIn(div); };
            if (img.complete && img.naturalWidth) applyRatio();
            else img.addEventListener('load', onThumbLoad, { once: true });

            // 自架影片縮圖升級：media 組裝的 thumb fallback=cover → strip 上海報出現兩次
            // （user 2026-08-10）。抓真實影格替換（同 lightbox 縮圖列 grabHlsFrame，
            // in-memory+localStorage 快取共用，首抓後零成本）；回寫 m.thumb 讓 lightbox 直接用。
            const m = thumbMedia[Number(img.parentElement?.dataset.thumbIndex)];
            if (m && isSelfHostedVideo(m.videoKind)) {
              grabHlsFrame(m.src).then(u => {
                if (!u || !img.isConnected) return; // sort 重 render 後的舊 img 略過
                m.thumb = u;
                img.addEventListener('load', onThumbLoad, { once: true });
                delete img.dataset.src;   // 還沒輪到載的海報不用載了（之後 loadThumbs 也不會把它蓋回來）
                img.src = u;
              });
            }
          });

          block.appendChild(div);
        });

        listEl.appendChild(block);
      });

      bindCoverRatio(listEl);

      // GSAP hover：stack ↔ 展開（pendingStack / sccd:close-lightbox 在 initAlbumPanel 層處理）
      if (SCCDHelpers.isDesktopLayout()) {
        listEl.querySelectorAll('.album-panel-item').forEach(item => {
          const strip  = item.querySelector('.album-thumb-strip');
          const thumbs = [...item.querySelectorAll('.album-thumb')];
          if (!strip || !thumbs.length) return;

          // 收回堆疊＝每張換新角（user 2026-10-19：hover 轉正、離開換新角）
          const stackThumbs = () => {
            thumbs.forEach(t => {
              const deg = SCCDHelpers.rerollAngle(albumThumbDeg, t.dataset.initDeg);
              t.dataset.initDeg = String(deg);
              gsap.to(t, { x: 0, rotation: deg, duration: DUR.fast, ease: EASE.enterSoft });
            });
          };

          item.addEventListener('mouseenter', () => {
            // 計算展開位置：從右到左排列（用 x 偏移而非 right，避免 CSS layout + transform 混用導致垂直偏移）
            const gap = ALBUM_FAN_GAP;
            let cursor = 0;
            const offsets = [];
            for (let i = thumbs.length - 1; i >= 0; i--) {
              offsets[i] = cursor;
              cursor += thumbs[i].offsetWidth + gap;
            }
            thumbs.forEach((t, i) => {
              gsap.to(t, {
                x: -offsets[i],
                rotation: 0,
                duration: DUR.fast,
                ease: EASE.enterSoft,
              });
            });
          });

          item.addEventListener('mouseleave', () => {
            if (item._albumLbOpen) return;  // lightbox 開著（mouseleave 由 overlay 觸發）→ 維持展開
            stackThumbs();
          });

          // 點擊開 lightbox：標記維持展開，並把 stack 排到關閉後
          item.addEventListener('click', () => {
            item._albumLbOpen = true;
            pendingStack = () => { item._albumLbOpen = false; stackThumbs(); };
          });
        });
      }

      bindListItemHover(listEl, '.files-item', '.album-thumb-overlay');

      _albumMarqueeInit = () => {
        runMarqueeOverflow(listEl, '.files-item-title-en, .files-item-title-zh', '.files-marquee-inner', '.files-item');
      };
      // 同 press：sort 重渲染後重跑 marquee（隱藏時 no-op、顯示時 showLibPanel 補量）
      requestAnimationFrame(_albumMarqueeInit);
    }

    renderItems(getSorted());
    maybeRevealDeferredPanel('lib-panel-album');  // deep-link 遞延首渲染：commit 完才整組 clip-reveal（未遞延＝no-op）

    const albumEmptyState = ensureEmptyState(listEl);

    const selectedCats = new Set();
    const albumCatBtns = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('.lib-album-cat-btn')]);

    // 年份 picker「配合分類」（user 2026-08-26，同 Documents）：選了分類 → 該分類沒有的年份 disabled 半透明（09-28 起全年份常駐、不重建）。
    // 先退場再套用（filterWithExit，同 Documents）
    const onYearFilter = (/** @type {(() => void)|undefined} */ then) => filterWithExit(listEl, before => { applyFilters(); clipWipeChangedBlocks(listEl, before); then?.(); }, { apply: applyFilters, changedOnly: true });
    const onCatFilter = () => filterWithExit(listEl, () => {
      filterKeepingNearestYear(listEl, applyFilters);
      clipWipeItems(cullNearViewport(visibleListItems(listEl), listEl));   // 畫外重播沒人看（同 clipWipeChangedBlocks 的 cull 慣例）
    }, { apply: applyFilters });
    const availYears = (ignoreCats = false) => {
      const isAll = ignoreCats || selectedCats.size === 0;
      const set = new Set();
      listEl.querySelectorAll('.files-item').forEach(it => { if (isAll || selectedCats.has(it.dataset.cat)) set.add(it.dataset.year); });
      return [...set].sort((a, b) => Number(b) - Number(a));
    };
    const { selected: selYears, setEnabled: setYearsEnabled, clear: clearYears, setSearchMatch: setYearSearchMatch } = createYearPicker(yearPickerEl, availYears(true), onYearFilter);  // 同 Documents（user 2026-09-28）
    PANEL_RESETS.album = () => {
      if (!selYears.size && !selectedCats.size) return false;
      selectedCats.clear(); clearYears(); setYearsEnabled(new Set(availYears())); applyFilters();
      return true;
    };
    const catReset = attachCatPager(document.getElementById('library-album-cat-filter'), () => {   // 同 Documents
      selectedCats.clear();
      setYearsEnabled(new Set(availYears()));
      onCatFilter();
    });

    function applyFilters() {
      const q     = searchInput ? searchInput.value.trim().toLowerCase() : '';
      if (syncCatBtns(albumCatBtns, selectedCats, listEl, selYears, q)) setYearsEnabled(new Set(availYears()));   // 分類↔年份雙向（同 Documents）
      setResetShown(catReset, selectedCats.size > 0);
      const isAll = selectedCats.size === 0;
      const matchYears = q ? new Set() : null;   // 搜尋＋分類下有結果的年份（同 Documents）
      listEl.querySelectorAll('.album-year-block').forEach(block => {
        const yearMatch = selYears.size === 0 || selYears.has(block.dataset.year);
        let anyVisible  = false;
        block.querySelectorAll('.files-item').forEach(item => {
          const catMatch    = isAll || selectedCats.has(item.dataset.cat);
          const searchMatch = !q || item.dataset.search.includes(q);
          if (matchYears && catMatch && searchMatch) matchYears.add(block.dataset.year);
          const visible = catMatch && yearMatch && searchMatch;
          item.style.display = visible ? '' : 'none';
          if (visible) anyVisible = true;
          const tagWrap = item.querySelector('.album-cat-tag-wrap');
          const singleCat = selectedCats.size === 1;
          item.dataset.hideCatTag = singleCat ? '1' : '';   // library.css：只剩標題＝在 zebra 列垂直置中（user 2026-09-29）
          // 單選一個分類＝該分類 tag 全同類多餘 → display:none（user 2026-08-26：不渲染、不占位＝消除標題下方隱形空白，同 Documents）。
          if (tagWrap) {
            tagWrap.style.display = singleCat ? 'none' : '';
            tagWrap.style.transform = '';  // 清舊 yPercent 殘留；純寫入不讀 layout（避免逐項 reflow thrash）
            // 進場包過的 clip-reveal-wrapper 一起藏（同 Documents）：空殼仍佔一格 gap＝標題置中偏上半格
            const w = tagWrap.parentElement;
            if (w && w.classList.contains('clip-reveal-wrapper')) w.style.display = singleCat ? 'none' : '';
          }
        });
        block.style.display = anyVisible ? '' : 'none';
      });
      restripeZebra(listEl, '.album-panel-item'); // 篩後依可見順序重排斑馬（clipWipe 隨後 reveal 帶入新底色）
      // Empty state：任何篩選組合（search / 年份 / 分類）歸零都顯示（user 2026-08-10：不限 search）
      const anyVisible = /** @type {HTMLElement[]} */ ([...listEl.querySelectorAll('.album-year-block')]).some(b => b.style.display !== 'none');
      albumEmptyState.classList.toggle('hidden', anyVisible);
      setYearSearchMatch(matchYears);
    }

    syncCatBtns(albumCatBtns, selectedCats, listEl, selYears, '');   // 初始：完全沒 item 的分類 disabled
    albumCatBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const cat = btn.dataset.cat;
        if (selectedCats.has(cat)) { selectedCats.delete(cat); } else { selectedCats.add(cat); }
        if (selectedCats.size === albumCatBtns.filter(b => !b.disabled).length) selectedCats.clear();
        setYearsEnabled(new Set(availYears()));   // 當前分類沒有的年份 disabled
        onCatFilter();
      });
    });

    const sortBtn = document.getElementById('library-album-sort-btn');
    if (sortBtn) {
      bindSortArrowSpin(sortBtn);
      sortBtn.addEventListener('click', () => {
        latestFirst = !latestFirst;
        setSortIcons(sortBtn, latestFirst);
        filterWithExit(listEl, () => {
          renderItems(getSorted());
          applyFilters();
          clipWipeItems(cullNearViewport(visibleListItems(listEl), listEl));   // 畫外重播沒人看（同 clipWipeChangedBlocks 的 cull 慣例）
        }, { say: latestFirst ? '已改為由新到舊排序' : '已改為由舊到新排序' });
      });
    }

    // search diff reveal（A-3）：album 走 visibleListItems（.album-panel-item）
    if (searchInput) searchInput.addEventListener('input', debounceInput(makeSearchReveal(listEl, () => visibleListItems(listEl), applyFilters)));
    applyFilters();

  } catch (e) {
    console.error('Library album load error:', e);
  }
}

// ── Panel 切換 ────────────────────────────────────────────────────────────────

// 切分頁＝新分頁的分類＋年份篩選歸零（user 2026-10-19）。各 panel init 註冊；回傳 true＝有東西被清（清單要回頂）。
// 不清 search（user 只點名選項＋年份）
/** @type {Record<string, () => boolean>} */
const PANEL_RESETS = {};

const PANEL_MAP = {
  awards: 'lib-panel-awards',
  press:  'lib-panel-press',
  files:  'lib-panel-files',
  album:  'lib-panel-album',
};

// 灰卡底部標題整行連續 marquee（user 2026-08-26 改回整行）：box 寬＝整行（title padding 內），
// track 填滿整行寬 + 1 個 unit 的複製份、捲一個 unit 無縫循環（同 RGB 色卡 renderMarquee 的做法）。
// 首個 unit 保留原 data-label-key spans（CMS 可編＋SR 讀）、其餘複製份 aria-hidden。手機/矮橫向不跑（display:none）。
// unitW 為字寬（與卡當下寬無關）→ morph 前 onTabSwitchPre 量也準；idempotent（box 已建則只重量重設複製份）。
function buildTitleMarquee(titleEl) {
  if (!titleEl || SCCDHelpers.isMobileLayout()) return;
  // §22（v4.3）：adopt/flight 退役 → 無 marqueeFlying guard（box 不再被搬走）。
  let box = titleEl.querySelector('.lib-title-box');
  if (!box) {
    box = document.createElement('span');
    box.className = 'lib-title-box';
    const track = document.createElement('span');
    track.className = 'lib-title-track';
    const unit = document.createElement('span');
    unit.className = 'lib-title-unit';
    while (titleEl.firstChild) unit.appendChild(titleEl.firstChild);  // 原 label spans 移入首個 unit
    track.appendChild(unit);
    box.appendChild(track);
    titleEl.appendChild(box);
  }
  const track = box.querySelector('.lib-title-track');
  const firstUnit = /** @type {HTMLElement|null} */ (track && track.querySelector('.lib-title-unit'));
  if (!track || !firstUnit) return;
  const label = (firstUnit.textContent || '').trim();
  if (!label) return;
  track.querySelectorAll('.lib-title-unit:not(:first-child)').forEach(n => n.remove());  // 移除舊複製份
  const unitW = firstUnit.getBoundingClientRect().width;
  if (!unitW) return;  // 未 sized（display:none / 未 layout）→ 下次 showLibPanel 再試
  // 2026-09-11 user 定案：marquee 做在「title 字寬的 box 窗口內」——box 貼文字本體寬（非整行、
  // 也**不含 unit 的 padding-right 2em 間隔**：含間隔＝起始畫面右側先露一截空白，user「間隔先出來」打回），
  // 窗內兩份接尾無縫捲；位移仍捲整個 unit（含間隔）＝接縫的間隔在窗內流過、循環無縫。
  // box 是 inline-block、不設寬會被 track（兩份）撐開 → 必須顯式鎖寬；溢出罕見、由 CSS max-width:100% 夾。
  const gapW = parseFloat(getComputedStyle(firstUnit).paddingRight) || 0;
  box.style.width = `${unitW - gapW}px`;
  track.style.animation = '';                                     // 還原 CSS keyframe（可能帶著早前版本殘值）
  track.style.marginLeft = '';                                    // 清「整行單份行進」版殘值
  track.style.setProperty('--marquee-shift-x', `-${unitW}px`);    // 捲一個完整 unit 接回下一份、無縫
  track.style.animationDuration = `${Math.max(4, unitW / 45)}s`;  // ~45px/s 可讀
  const clone = document.createElement('span');                   // 第二份接尾（舊複製份已在上面清掉）
  clone.className = 'lib-title-unit';
  clone.setAttribute('aria-hidden', 'true');
  clone.textContent = label;
  track.appendChild(clone);
}

// 4 方向 clip-path 起點（終點統一 inset(0)）
// 對齊 library-card.js _doSwitchTab 的 CLIP_DIRS pattern
const REVEAL_HIDE_DIRS = [
  'inset(0 0 100% 0)',  // 由上往下隱藏 → 從下揭露
  'inset(100% 0 0 0)',  // 由下往上隱藏 → 從上揭露
  'inset(0 100% 0 0)',  // 由右往左隱藏 → 從左揭露
  'inset(0 0 0 100%)',  // 由左往右隱藏 → 從右揭露
];
function pickRevealHideDir() {
  return REVEAL_HIDE_DIRS[Math.floor(Math.random() * REVEAL_HIDE_DIRS.length)];
}

// 篩選（年份 / 分類 / 排序）後讓 list 內容重新 clip wipe（user 2026-06-22：取代 instant 顯隱）。
// 逐 item 各自 clip wipe、同時起跑、每條隨機 4 向（user 2026-06-23：award/press/album 也改逐列、方向不一）。
// 每列在自己高度內 wipe → 即使 list 已往下捲仍看得到（不像整列 wipe 垂直方向會從畫面外揭露）。wipe 完各自清 clip-path
// （常駐 inset(0) 會裁掉 files 卡片旋轉封面溢出的 ~5px 邊角）。
function clipWipeItems(items) {
  if (!items || !items.length) return;
  // awards + album + press：對齊 activities list reveal（awards 2026-07-16 / album 2026-07-17 / press 2026-08-11）
  // ——box（.award-record-item / .album-panel-item / .press-item，斑馬列有可見底色）底色遮罩收起揭露（coverZebra）；
  // 文字（award 每欄 cell／album、press 標題塊，見 awardTextEls）per-item 隨機從上/下、在自己的遮罩內同拍滑入。
  // files 走 revealFilesCards（下）；rest 是保底的整列 clip-reveal（chromeHide／chromePlay，不擦除）。
  const boxReveal   = items.filter(el => el.classList.contains('award-record-item') || el.classList.contains('album-panel-item') || el.classList.contains('press-item'));
  // files 卡（Documents）：圖片 clip-path、文字 clip-reveal（user 2026-08-11，做法同 faculty）→ 走 revealFilesCards，不進整卡 wipe
  const filesReveal = items.filter(el => el.classList.contains('files-item-card'));
  const rest        = items.filter(el => !boxReveal.includes(el) && !filesReveal.includes(el));
  if (boxReveal.length) revealAwardItems(boxReveal);
  if (filesReveal.length) revealFilesCards(filesAboveFold(filesReveal));   // caller 給的是「近視窗＋200」（cullNearViewport）→ 這裡再收到框內
  if (!rest.length) return;
  markRevealBusy(DUR.medium + 0.3);
  const dir = chromeDir();
  rest.forEach(el => chromeHide(el, dir));
  requestAnimationFrame(() => requestAnimationFrame(() => rest.forEach(el => chromePlay(el, 0))));
}

// files 卡進場（user 2026-08-11；2026-08-16 封面由 clip-path wipe 改 clip-reveal 滑入，同 faculty 卡）：
//   封面（.files-item-cover 本體）＝在 .files-item-cover-mask（overflow:clip、承載旋轉）內 4 方向隨機滑入
//   （GSAP 無涉、走 CSS transition 同 rest 分支；±110 過衝防 dpr hairline；clip 在旋轉後 local box 生效
//    → 滑動跟著旋轉角、不切角＝faculty mask 同原理，也延續 2026-08-11「clip 別掛軸對齊外框」的教訓）；
//   標題／副標／分類＝clip-reveal（各自隨機從上或下滑入）。卡與卡的先後見 revealFilesCards（逐卡接力，同 faculty）。
// 揭完各自清（保持乾淨態；封面的 transition:filter 由 CSS 常駐規則恢復）。
const COVER_SLIDE_DIRS = ['translate(0%, 110%)', 'translate(0%, -110%)', 'translate(110%, 0%)', 'translate(-110%, 0%)'];
const pickCoverSlideDir = () => COVER_SLIDE_DIRS[(Math.random() * COVER_SLIDE_DIRS.length) | 0];

// 把一個容器包進貼身 clip 遮罩（overflow-y:clip / x:visible）供整組 yPercent 揭；idempotent。
// ⚠️不直接用 setupClipReveal：files 這幾組的父層 `.files-item-titles` 是 overflow:hidden，setupClipReveal 會
//   判定「父層已建 clip 結構」而跳過 wrap（改用父層當窗）→ 多組共用同一遮罩窗、揭時互相重疊。故強制逐組新包。
function ensureGroupClip(el) {
  if (!el || el.dataset.clipWrapped) return;
  const w = document.createElement('div');
  w.className = 'clip-reveal-wrapper';
  w.style.overflowY = 'clip';
  w.style.overflowX = 'visible';
  el.parentNode.insertBefore(w, el);
  w.appendChild(el);
  el.dataset.clipWrapped = '1';
}

// seq＝逐卡接力（同 faculty 卡牆）＝卡片第一次進場的樣子：進分頁那批、往下捲進來的卡都是（user 2026-11-16）。
//   「除非對這頁做過分類／年份／搜尋／sort」：做過（清單掛 data-lib-touched，filterWithExit／makeSearchReveal 標）之後全部回原本的整批同時；
//   篩選的重播（clipWipeItems）本來就不傳 seq——重播也逐卡＝畫面先整片清空、再花好幾秒一張張回來，被打回過
function revealFilesCards(cards, seq = false) {
  if (!cards || !cards.length) return;
  markRevealBusy(DUR.medium + 0.3);
  const hasGsap = typeof gsap !== 'undefined';
  // §37 req2（user 2026-09-09「部分卡片年份 bar 的年份沒進場」）：files 是四 panel 唯一不走 revealAwardItems 的
  //   ＝年份標籤（.press-year-label）從未有 hide/reveal。補：「全新 block」（本批揭之前塊內無已揭卡）的標籤
  //   跟該塊第一批卡同拍 clip-reveal；已有揭過卡的 block 不重藏（同 revealAwardItems preShown 語意）。
  //   ⚠️必須在下面 map 移除 .files-card-pending **之前**判定，否則人人都算已揭。
  const freshBlocks = new Set();
  cards.forEach(card => {
    const block = /** @type {HTMLElement|null} */ (card.closest('[class$="year-block"]'));
    if (block && !freshBlocks.has(block) && !block.querySelector('.files-item-card:not(.files-card-pending)')) freshBlocks.add(block);
  });
  hideYearLabels([...freshBlocks]);
  // 三個獨立 group 各自「一起」揭（user 2026-08-27：title 英中一組、副標一組、分類一組，三者分開不混）：
  //   ①標題 EN/ZH＝`.files-item-titles-text` ②副標 EN/ZH＝`.files-item-subtitle-lines` ③分類 tag＝
  //   `.files-item-subtitle-wrap`（該顯示時）。各包貼身 clip 遮罩、yPercent:100→0 一起滑入，組內 EN/ZH 同動、組間分開。
  // tag 藏時（singleCat）display:none＝不占位（其 wrapper 由 applyFilters 一併顯隱、免留 flex gap），故排除出組。
  // 逐卡接力（seq）＝同 faculty 卡牆、節拍共用 CARD_SEQ（user 2026-11-16「document 的出場方式跟 faculty 一致」）：
  //   同一排隨機先後、排與排由上往下；每張卡封面先滑入，標題→副標→分類依序跟上、各自隨機從上或下；
  //   輪到前鎖 pointer-events＝不會 hover／點到還沒出來的卡。
  // 整批（重播）＝全部同時、整卡三組同向（user 2026-11-04，同 award／album／press）。
  // 兩種都把方向記在 data-text-y：退場時還沒就位的組沿原路回去（playPanelBodyExit）
  const starts = seq && !prefersReducedMotion() ? cardSeqStarts(cards, 3) : null;
  const now = performance.now();
  const full = CARD_SEQ.TEXT_OFFSET + 2 * CARD_SEQ.TEXT_STEP + CARD_SEQ.TEXT_DUR;
  const labelAt = new Map();   // 全新年份塊 → 塊內最早輪到的那張卡的秒數（標籤跟它同拍）
  const together = [];         // 整批版：兩幀後一起播的文字組
  const allGroups = /** @type {HTMLElement[]} */ ([]);                          // 這批全部的文字組（先藏好）
  const seqTweens = /** @type {{ g: HTMLElement, delay: number }[]} */ ([]);   // 逐卡版：各組輪到的秒數
  cards.forEach(card => {
    const at = starts ? starts.get(card) || 0 : 0;
    const block = card.closest('[class$="year-block"]');
    if (freshBlocks.has(block)) labelAt.set(block, Math.min(labelAt.get(block) ?? Infinity, at));
    const c = /** @type {any} */ (card);
    c._seqAt = starts ? now + at * 1000 : 0;   // 0＝整批版（slideCoverIn 用原本的時長、不等）
    clearTimeout(c._seqUnlock);                // 重播撞上還在跑的逐卡序列＝直接解鎖
    card.classList.toggle('pointer-events-none', !!starts);
    if (starts) c._seqUnlock = setTimeout(() => card.classList.remove('pointer-events-none'), (at + full) * 1000);
    card.classList.remove('files-card-pending');   // A-4：揭＝移除預藏旗標（one-shot；filter/sort/search 重播對已揭卡移除無害）
    // 重播出場＝整卡刷新（封面也重滑、非只標題）：清掉 slideCoverIn 的「只滑一次」guard 讓它重跑。
    // guard 原意是防捲動/lazy-load 重滑；這裡是刻意的 filter/sort 重播，要跟 album 整卡進場一致（user 2026-08-25）。
    // 只影響 revealFilesCards 收到的近視窗卡片；lazy-load onReady 那條路仍走 guard、不受影響。
    card.dataset.coverSlid = '';
    if (!hasGsap) return;
    const groups = /** @type {HTMLElement[]} */ ([
      card.querySelector('.files-item-titles-text'),
      card.querySelector('.files-item-subtitle-lines'),
      card.dataset.hideCatTag !== '1' ? card.querySelector('.files-item-subtitle-wrap') : null,
    ].filter(Boolean));
    const cardY = Math.random() < 0.5 ? '-110' : '110';
    groups.forEach((g, i) => {
      ensureGroupClip(g);        // 各組獨立遮罩（見 ensureGroupClip 註解）
      g.dataset.textY = starts ? (Math.random() < 0.5 ? '-110' : '110') : cardY;
      allGroups.push(g);
      if (starts) seqTweens.push({ g, delay: at + CARD_SEQ.TEXT_OFFSET + i * CARD_SEQ.TEXT_STEP });
      else together.push(g);
    });
  });
  // 讀寫分離（2026-12-04）：上面整輪只寫（摘旗標、包遮罩），到這裡才讀。原本逐卡「包遮罩 → gsap.set（沒碰過的元素要先讀
  //   computed）→ 讀卡片位置」交錯＝一張卡兩次強制重算，手機切到 Documents 那一下 20 次
  // 封面：圖 ready 且卡在框內才滑（沒 ready 留白、等 onReady 補滑；同 maybeSlideCover，預藏旗標上面已摘）；輪到的時間由 _seqAt 帶進 slideCoverIn
  const slideNow = cards.filter(card => card.dataset.coverReady && coverCardVisible(card));
  if (allGroups.length) {
    gsap.killTweensOf(allGroups);   // 重播（篩選／搜尋）撞上還在排隊的舊序列
    // 整批一次 set＝GSAP 先把每一組讀完才開始寫
    gsap.set(allGroups, { yPercent: (/** @type {number} */ _i, /** @type {HTMLElement} */ g) => Number(g.dataset.textY) });
    seqTweens.forEach(({ g, delay }) => gsap.to(g, { yPercent: 0, duration: CARD_SEQ.TEXT_DUR, ease: EASE.enter, delay, clearProps: 'transform' }));
  }
  slideNow.forEach(slideCoverIn);
  // 標籤走 CSS transition：藏定位要先上畫面一次才補得出動畫 → 隔兩幀再播（§37 req2）；整批版的文字同拍
  requestAnimationFrame(() => requestAnimationFrame(() => {
    labelAt.forEach((at, b) => playYearLabel(b, DUR.medium, at));
    if (together.length) gsap.to(together, { yPercent: 0, duration: DUR.medium, ease: EASE.enter, clearProps: 'transform' });
  }));
}

// press/album 的副標元素（awards 無副標 → null）。副標會在標題之上「再疊一層同向 translate」，
// 比標題晚 SUBTITLE_REVEAL_STAGGER 進場（user 2026-08-12「press/album 副標跟標題分開時間出場」，效果對齊 activities 逐段 stagger）。
// nested transform 與 row 的 translate 相乘；副標殘留滑動被 .press-item-titles / .files-item-titles 的 overflow:hidden 剪掉 → 不 spill、免動 HTML/CSS。
const SUBTITLE_REVEAL_STAGGER = 0.15;
function awardSubtitleEl(el) {
  if (el.classList.contains('press-item')) return el.querySelector('.press-item-meta');
  if (el.classList.contains('album-panel-item')) return el.querySelector('.files-item-subtitle-wrap');
  return null;
}

// 主標題文字元素（陣列）——album/press＝標題文字塊（1 個，hide 時 ensureGroupClip 包貼身遮罩）；award＝每欄 cell
//   （模板烙好的 .award-cell-mask 內，user 2026-10-01 方案 A：各欄滑自己的高度＝從自己框邊進場）。
//   與色塊同拍進場（user 2026-10-21，撤 09-02／09-29「色塊揭完才滑」分階段）：色塊改 coverZebra 只遮底色、不裁文字，
//   舊版同步時「文字黏著色塊揭露邊上升、像沒進場」的 clip-path 問題已不存在。
/** @returns {HTMLElement[]} */
function awardTextEls(el) {
  if (el.classList.contains('award-record-item')) return /** @type {HTMLElement[]} */ ([...el.querySelectorAll('.award-cell-mask > *')]);
  const t = /** @type {HTMLElement|null} */ (el.querySelector(el.classList.contains('album-panel-item') ? '.files-item-titles-text' : '.press-item-titles-text'));
  return t ? [t] : [];
}

// ── 列表縮圖進場＝畫外 4 向滑入（album strip / press thumb 共用；比照 documents 封面 slideCoverIn；user 2026-09-02）
// 「載好就 pop」→ 改：出生帶 .thumb-reveal-pending（visibility:hidden），圖 ready＋可見才滑。兩條觸發路徑：
//   ①entrance/replay：playAwardItem 呼叫——圖已 cached 時（revisit/filter 重播）isPanelRevealing 期間 defer 到色塊揭完才滑
//     ＝分階段（色塊→文字→圖片）不被 box clip 遮住方向；②lazy 圖晚到：img load handler 呼叫，此時色塊早揭完→直接清楚滑入。
// container＝帶 .thumb-reveal-pending 的那層（album strip／press 縮圖框）；實際滑動見 slideInOwnBox（縮圖自框當窗，手機同）。
// wrap 目前只剩舊殘值清理用。
function thumbSlideParts(item) {
  if (item.classList.contains('album-panel-item'))
    return { container: /** @type {HTMLElement|null} */ (item.querySelector('.album-thumb-strip')), wrap: /** @type {HTMLElement|null} */ (item.querySelector('.album-thumb-strip-wrap')), rest: '' };
  if (item.classList.contains('press-item')) {
    const c = /** @type {HTMLElement|null} */ (item.querySelector('.press-item-thumb'));
    return { container: c, wrap: /** @type {HTMLElement|null} */ (item.querySelector('.press-item-thumb-wrap')), rest: c ? ` rotate(${c.dataset.initDeg || 0}deg)` : '' };
  }
  return { container: null, wrap: null, rest: '' };
}
function thumbsReady(item) {
  const imgs = [...item.querySelectorAll('.album-thumb img, .press-thumb-img')];
  if (!imgs.length) return false;
  return imgs.every(i => /** @type {HTMLImageElement} */ (i).complete && /** @type {HTMLImageElement} */ (i).naturalWidth > 0);
}
function thumbItemVisible(item) {
  const scroller = item.closest('#library-album-scroll, #library-press-scroll');
  const r = item.getBoundingClientRect();
  if (scroller) { const s = scroller.getBoundingClientRect(); return r.bottom > s.top && r.top < s.bottom; }
  return r.bottom > 0 && r.top < (window.innerHeight || 0);
}
// 重置成預藏態（entrance/filter/sort/search 重播前，由 hideAwardItem 呼叫）：清 slid 旗標＋回 pending，讓 slideThumbIn 重滑一次。
function resetThumbPending(item) {
  const { container } = thumbSlideParts(item);
  if (!container) return;
  item.dataset.thumbSlid = '';
  container.classList.add('thumb-reveal-pending');
}
// 縮圖「自己的框」當窗、框內內容隨機四向滑入（桌面 album 每張／press 共用）。
//   press 09-15 起容器當窗（舊版 slot 寬的 wrap 當窗＝橫向進場像從空白冒出）；album 10-01 跟進（翻掉 09-20／09-24
//   「整條 strip 在 wrap 窗內由下往上滑」＝像從 zebra 底部冒出、只有一個方向）。rotate 在框本身 → overflow:clip 吃旋轉後
//   local box、窗跟著轉＝不切凸角（09-24 抓包的「凸角被切→揭完彈回」只發生在軸對齊的外層窗）；揭完還原 overflow。
//   滑動期框底色透明（user 2026-10-01）：press 框 CSS 灰底是封面未載入的佔位，進場時透出＝「先出灰塊再滑圖」；
//   透明後只看得到縮圖本身滑入（同 album 框本無底色）。img＋play 三角同向一起滑（overlay 平時 opacity 0，一起滑無妨）。
/** @param {HTMLElement} box */
function slideInOwnBox(box) {
  const img = box.querySelector('img');
  if (!img) return;
  const parts = /** @type {HTMLElement[]} */ ([...box.children]);
  const from = pickCoverSlideDir();
  box.style.overflow = 'clip';
  box.style.background = 'transparent';
  parts.forEach(p => { p.style.transition = 'none'; p.style.transform = from; });   // 同步設畫外起點＝pending 一拿掉就在框外、不閃 rest
  requestAnimationFrame(() => requestAnimationFrame(() => {
    parts.forEach(p => { p.style.transition = `transform ${DUR.medium}s ease-out`; p.style.transform = 'translate(0%, 0%)'; });
    const done = (e) => {
      if (e.target !== img || e.propertyName !== 'transform' || e.elapsedTime + 0.05 < DUR.medium) return;   // 起跑即 end 不算（見 playAwardItem clearTxt）
      parts.forEach(p => { p.style.transition = ''; p.style.transform = ''; });
      box.style.overflow = ''; box.style.background = '';
      img.removeEventListener('transitionend', done);
    };
    img.addEventListener('transitionend', done);
  }));
}
function slideThumbIn(item) {
  if (item.dataset.thumbSlid === '1') return;
  const { container } = thumbSlideParts(item);
  if (!container || !thumbsReady(item) || !thumbItemVisible(item)) return;   // 未載好／畫外＝先不滑（img load 或捲入 reveal 時再試）
  item.dataset.thumbSlid = '1';
  const isAlbum = item.classList.contains('album-panel-item');
  const doSlide = () => {
    container.classList.remove('thumb-reveal-pending');
    // album（每張 .album-thumb）／press（.press-item-thumb）：縮圖自己的框當窗、隨機四向整張滑入（slideInOwnBox）。
    //   手機同桌面（user 2026-10-29：原手機分支 clip-path 擦除＋0.5rem 微滑＝少了位移；自框當窗不會飛越標題，09-10 擔心的穿幫已不存在）
    if (isAlbum) container.querySelectorAll('.album-thumb').forEach(t => slideInOwnBox(/** @type {HTMLElement} */ (t)));
    else slideInOwnBox(container);
  };
  const wait = revealBusyRemaining();
  if (wait > 16) setTimeout(doSlide, wait);   // 色塊進行中→等它揭完再滑（分階段，不被 box clip 遮住方向）
  else doSlide();
}

// award/album/press item 隱藏起點：底色遮罩（coverZebra，跟文字同方向；非斑馬列透明底、蓋了看不到但篩選重新斑馬化也不漏）
//   ＋主標題文字/副標隨機從上/下 translate（各在自己的貼身遮罩內）＋縮圖回 pending（visibility:hidden、由 slideThumbIn 於圖 ready 時畫外滑入）。
//   遮罩/transform 都不影響 layout → 之後量 getBoundingClientRect 判 in-view 仍準。
function hideAwardItem(el) {
  // 整筆同方向（主標題＋副標／award 各欄同向）。110% 非 100%（同 setupClipReveal）：剛好 100% 時內容邊緣貼著遮罩邊，
  //   遮罩落在小數 px 會漏一排像素——文字字形有留白看不出，award 國旗是滿版色塊＝進場前先露一條細線（user 2026-10-02）
  const dir = Math.random() < 0.5 ? -110 : 110;
  el.dataset.libFrom = dir < 0 ? 'top' : 'bottom';   // 退場沿進來那一邊回去（exitRows；user 2026-11-21「跟進場對稱」）
  coverZebra(el, dir < 0);
  // 退場殘留的位移也清（coverZebra 只清 clip）：還沒揭過的列切走時在框底緩衝帶裡被 exitRows 推走一列高，切回來不清＝
  //   它頂著位移被當成「已經在框內」提早揭出來、疊在上一列上面，自己的位置留一格空白（2026-12-04 回歸測試抓到）
  el.style.translate = '';
  const isAward = el.classList.contains('award-record-item');
  // ⭐標題/副標各包「貼身」clip 遮罩（ensureGroupClip，同 documents revealFilesCards）→ translateY(100%) 才「完全藏住」。
  //   原本靠 .files-item-titles/.press-item-titles 容器 overflow 當遮罩，但容器比標題高（還含副標）→ 平移一個標題高度藏不乾淨、
  //   色塊揭到標題區時標題已露臉＝user 2026-09-02「zebra 進場時 title 也同步進場」。貼身遮罩後＝色塊先揭、標題/副標才滑入。
  //   award 各欄遮罩烙在模板（.award-cell-mask），揭露期才 clip：掛 .award-cell-clip，文字滑完（playAwardItem）拿掉。
  if (isAward) el.classList.add('award-cell-clip');
  awardTextEls(el).forEach(t => {
    if (!isAward) ensureGroupClip(t);
    t.style.transition = 'none'; t.style.transform = `translateY(${dir}%)`;
  });
  const sub = awardSubtitleEl(el);
  if (sub) { ensureGroupClip(sub); sub.style.transition = 'none'; sub.style.transform = `translateY(${dir}%)`; }
  resetThumbPending(el);   // 縮圖回預藏（entrance 本已 pending；replay 重藏 → 圖 ready 才由 slideThumbIn 重滑）
}
// 播放：底色遮罩收起＋主標題文字/副標 translateY→0，同拍同時長（user 2026-10-21「色塊跟文字一起出現、一個接一個」）。
//   縮圖 slideThumbIn（圖 ready＋可見才滑，isPanelRevealing 期間 defer 到文字揭完）：色塊＋文字→圖片。
// delay = stagger 起跑延遲。transform 各自 transitionend 後清掉；e.target 守門避免子元素冒泡誤觸父層 clear。
// content-visibility 還原 auto 放在「最後收尾」的那段（副標晚於標題）：太早切回，還在滑的可能被跳過渲染。
function playAwardItem(el, dur, delay) {
  el.dataset.libRevealed = '1';   // one-shot 旗標（A-2）：entrance 路徑（oneShot）之後不重播；filter/sort/search wipe 不看此旗標、照重播
  if (!el.classList.contains('award-record-item')) loadThumbs(el);   // 保底：列都要進場了縮圖還沒給 src（列進渲染範圍那條路沒趕上）
  const texts = awardTextEls(el);
  const sub = awardSubtitleEl(el);
  const subDelay = sub ? delay + SUBTITLE_REVEAL_STAGGER : delay;
  markRevealBusy(dur + subDelay + 0.2);
  uncoverZebra(el, dur, delay);
  // 還原 auto（revealAwardItems flush 揭前暫設 visible；底色遮罩是 paint 不受影響）＋通知「這列進場播完」（award 補量 marquee，見 _awardsRowRevealed）
  const shown = () => { el.style.contentVisibility = ''; _awardsRowRevealed?.(el); };
  if (!texts.length && !sub) shown();
  if (texts.length) {
    texts.forEach(t => { t.style.transition = `transform ${dur}s ease-out ${delay}s`; t.style.transform = 'translateY(0)'; });
    // 聽在 item 上（transitionend 會冒泡）：award 多欄同時長同起跑＝任一欄結束即全部結束；空欄（高 0）位移 0
    //   不會 fire，所以不能指定某一欄當訊號
    const clearTxt = (e) => {
      if (e.propertyName !== 'transform' || !texts.includes(/** @type {HTMLElement} */ (e.target))) return;
      // 只認跑滿的 end（同 list-row-reveal.js）：Chrome 偶爾在起跑那一拍就先發一個 elapsed 0 的 transitionend、下一幀才真的開始跑。
      //   照它收尾＝inline transition／transform 當場被清掉、文字直接跳到定位＝「pop 出來」（捲進來的列約一半中，user 2026-12-05）
      if (e.elapsedTime + 0.05 < dur) return;
      texts.forEach(t => { t.style.transition = ''; t.style.transform = ''; });
      el.classList.remove('award-cell-clip');
      if (!sub) shown();
      el.removeEventListener('transitionend', clearTxt);
    };
    el.addEventListener('transitionend', clearTxt);
  }
  if (sub) {
    sub.style.transition = `transform ${dur}s ease-out ${subDelay}s`;
    sub.style.transform = 'translateY(0)';
    const clearSub = (e) => {
      if (e.target !== sub || e.propertyName !== 'transform' || e.elapsedTime + 0.05 < dur) return;   // 起跑即 end 不算（見 clearTxt）
      sub.style.transition = ''; sub.style.transform = '';
      shown();
      sub.removeEventListener('transitionend', clearSub);
    };
    sub.addEventListener('transitionend', clearSub);
  }
  slideThumbIn(el);   // 縮圖：圖 ready＋可見才滑（否則 img load 補呼）；isPanelRevealing 期間 defer 到色塊揭完＝分階段不被遮
}
const AWARD_REVEAL_STAGGER = 0.05; // 逐列起跑間隔（s）
const AWARD_REVEAL_LEAD = 120;     // scroll-in 觸發線往上提（可視區內才揭＝看得見）；files scroll-gate 共用
const VEIL_REVEAL_DELAY = 0.5;     // ≈ library-card VEIL_HOLD：切分頁 veil 掀開「才」播視窗內清單進場（user 2026-09-02 反轉 08-23「視窗內不播」）。
                                   //   視窗內 item 在 veil 蓋著時先藏，delay 到 veil 開始掀時才逐列滑入＝隨 veil 揭露進場。

// 年份標籤（.press-year-label）藏 / 揭，delay 跟該年份第一列同步。
// 為何要藏：年份逐組序列化（user 2026-08-11）時標籤要跟自己那組一起出現，不能一開始所有年份都亮著。
// §45（user 2026-09-09「marquee 進場要 clip reveal 不是 clip path」）：原純 clip-path inset 擦出（零位移）
//   改有位移的 clip-reveal（.year-label-text 需 display:block 才吃 translate，見 library.css）。
// 2026-11-16（user「時間的出場應該是 clip reveal 自己 box，現在感覺會從比較下方的地方出現」）：遮罩＝年份字自己的框——
//   字往下移自己的高、同拍用 clip-path 把超出原框的部分裁掉（兩者同曲線同時長＝裁切邊釘在原框底）。
//   原本拿整個 label 當窗（overflow:hidden）：窗含 label 的 padding-bottom（16），字得從「自己的高＋16」底下升上來＝看起來從更下面冒出。
//   全用 %＝不讀尺寸（原本要讀 padding＝逐 block 強制 reflow 的坑也一起沒了）；clip 掛在字上、揭完就清，不碰 sticky 的 label
function yearLabelParts(block) {
  const label = /** @type {HTMLElement|null} */ (block && block.querySelector(':scope > .press-year-label'));
  const text = /** @type {HTMLElement|null} */ (label && label.querySelector('.year-label-text'));
  return label && text ? { label, text } : null;
}
// 純寫入（不讀尺寸）；呼叫端仍收集 blocks 後呼叫一次。inset 四值單位一致（全 %）才補得出動畫
// 上下隨機、每個標籤每次藏都重抽（user 2026-11-21「年份標籤進場＝上下」）：從上＝字往上移、裁上緣，裁切邊一樣釘在原框
function hideYearLabels(blocks) {
  blocks.map(yearLabelParts).filter(Boolean).forEach(p => {
    const fromTop = Math.random() < 0.5;
    p.text.style.transition = 'none';
    p.text.style.translate = fromTop ? '0 -100%' : '0 100%';
    p.text.style.clipPath = fromTop ? 'inset(100% 0% 0% 0%)' : 'inset(0% 0% 100% 0%)';
  });
}
function playYearLabel(block, dur, delay) {
  const p = yearLabelParts(block);
  if (!p) return;
  p.text.style.transition = `translate ${dur}s ease-out ${delay}s, clip-path ${dur}s ease-out ${delay}s`;
  p.text.style.translate = '0 0';
  p.text.style.clipPath = 'inset(0% 0% 0% 0%)';
  const clear = (e) => {
    if (e.propertyName !== 'translate' || e.elapsedTime + 0.05 < dur) return;   // 起跑即 end 不算（見 playAwardItem clearTxt）
    p.text.style.transition = ''; p.text.style.translate = ''; p.text.style.clipPath = '';
    p.text.removeEventListener('transitionend', clear);
  };
  p.text.addEventListener('transitionend', clear);
}

// awards 逐「年份組」進場（user 2026-08-11：下一年份等上一年份揭完才出現，取代原本跨年份連續逐列 stagger）：
//   同 year-block 的列一起揭（組內 stagger AWARD_REVEAL_STAGGER），年份標籤跟該組第一列同 delay 揭；
//   下一組 delay 接在前一組（含 dur 揭完）之後。且**只有捲進 scroll 容器視窗的才播**。
// 初始在視窗內的逐年 stagger；視窗外的先藏，捲動時（top 越過容器下緣）各自即揭（不 stagger、label 補揭）。
// 用 scroll listener 而非 IntersectionObserver：IO 對「瞬間/快速捲過」的列不可靠（fling 掠過 → 永久藏住看不見）；
// 這裡每次捲動把「top 已在容器下緣以上」的未播列全部補揭 → 快捲也保證揭完、不卡隱形（user 要保證修不 best-effort）。
// 狀態每個捲動框一份、整個造訪期常駐（2026-09-29）：每次呼叫（進場／篩選重播／awards lazy 續建批）都往同一份 pending
// 追加——舊版每輪先拆上一輪 listener，上一輪沒揭完的列（篩選後視窗下方的）就永久隱形。
const _revealStates = new Map();   // scroller → { scroller, pending, ordered（pending 的 DOM 序＝視覺序）, shownLabels, dur }
const yearBlockOf = el => /** @type {HTMLElement|null} */ (el.closest('[class$="year-block"]'));
function revealAwardItems(items, dur = DUR.medium, { skipInitial = false, oneShot = false, startDelay = 0 } = {}) {
  if (!items.length) return;
  const scroller = /** @type {HTMLElement|null} */ (items[0].closest('#library-awards-scroll, #library-album-scroll, #library-press-scroll'));
  if (!scroller) return;
  // skipInitial（切分頁「色塊掀開即見內容」，user 2026-08-23）：視窗內的不藏不動畫、
  // 只 gate 視窗下方的等捲入才進場（scroll-gate 照舊）。跨 fold 的年份 label 已可見 → 記進 preShown 別重播。
  const preShown = new Set();
  // one-shot（A-2）：entrance 路徑（oneShot=true，僅 playPanelReveal 傳）跳過已播過的 item；
  // ⚠️ flagged 的 year-block 必須進 preShown：否則同 block 未播 item 被 hideYearLabel 藏標籤時，會把已顯示舊 item 的年份標一起藏＝可見列頂隱形標籤。
  if (oneShot) {
    const flagged = items.filter(el => /** @type {HTMLElement} */ (el).dataset.libRevealed);
    flagged.forEach(el => { const b = yearBlockOf(el); if (b) preShown.add(b); });
    items = items.filter(el => !(/** @type {HTMLElement} */ (el).dataset.libRevealed));
    if (!items.length) return;
  }
  if (skipInitial) {
    const rb = scroller.getBoundingClientRect().bottom;
    const below = items.filter(el => el.getBoundingClientRect().top >= rb);
    const belowSet = new Set(below);
    // 視窗內不播的那批＝veil 掀開算「看過了」→ 標 libRevealed，之後捲下再切回不重播（A-2 step 3）
    items.forEach(el => { if (!belowSet.has(el)) { /** @type {HTMLElement} */ (el).dataset.libRevealed = '1'; const b = yearBlockOf(el); if (b) preShown.add(b); } });
    items = below;
    if (!items.length) return;
  }
  // 讀寫分離：先收集要藏的 blocks 並由 hideYearLabels 一次讀完 pad（讀相），再進入 hideAwardItem 全寫段
  const hiddenLabels = new Set();
  items.forEach(el => {
    const block = yearBlockOf(el);
    if (block && !hiddenLabels.has(block) && !preShown.has(block)) hiddenLabels.add(block);
  });
  hideYearLabels([...hiddenLabels]);
  const s = revealStateOf(scroller);
  // 還在等捲入的列（上一輪藏好、一直沒輪到揭）已經是藏好的樣子＝不用再藏一次：每次切回分頁都把畫面下方幾百列
  // 重寫一遍（awards 六百多列 × 每列六七個欄位），手機上就是切分頁那一下的一大塊（2026-12-04）。
  // 例外：帶著退場殘值的（切走時剛好在框底緩衝帶裡、被 exitRows 掃到）照樣重藏一次把殘值清掉
  items.forEach(el => { if (!s.pending.has(el) || el.style.translate || el.style.clipPath) hideAwardItem(el); });
  s.dur = dur;
  preShown.forEach(b => s.shownLabels.add(b));
  hiddenLabels.forEach(b => s.shownLabels.delete(b));   // 剛藏的標籤＝該組第一列揭時重播
  items.forEach(el => s.pending.add(el));
  // 重排成 DOM 序，順手丟掉被重建移除（sort／背景 rerender）的舊列
  s.ordered = [...scroller.querySelectorAll('.award-record-item, .press-item, .album-panel-item')].filter(el => s.pending.has(el));
  s.pending = new Set(s.ordered);
  requestAnimationFrame(() => requestAnimationFrame(() => flushReveal(s, true, false, startDelay)));  // 初始可見的逐年 stagger
}
function revealStateOf(/** @type {HTMLElement} */ scroller) {
  const existing = _revealStates.get(scroller);
  if (existing) return existing;
  const s = { scroller, pending: new Set(), ordered: /** @type {any[]} */ ([]), shownLabels: new Set(), dur: DUR.medium };
  let ticking = false;
  let heldFlush = /** @type {any} */ (null);
  let settleFlush = /** @type {any} */ (null);
  let lastHeldFlushTs = 0;
  const onScroll = () => {
    if (!s.pending.size) return;
    // 捲停補揭：LEAD 讓列「進到可視區才揭」，但停手時最底 LEAD 帶內的列永遠到不了線＝空白卡在畫面上
    //（user 2026-10-02）→ 停 150ms 後不帶 LEAD 再掃一次＝視窗內全揭。飛行窗內交給 heldFlush
    clearTimeout(settleFlush);
    settleFlush = setTimeout(() => { if (!lazyCoversHeld()) flushReveal(s, false, false, 0, false); }, 150);
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      // deep-link 對齊捲動窗口內「節流」而非逐幀：每幀對全 pending 列 gBCR＋播放＝掉幀主因
      //（2026-09-11 CDP profile：gBCR 1.06s＋gsap 0.7s 全在此）。~180ms 掃一次＝沿途照樣揭（視覺不變）、
      // 成本砍 ~10×；另排 trailing flush 在窗口結束補收齊（最後一個 scroll event 可能落在節流間隙）。
      if (lazyCoversHeld()) {
        const now = performance.now();
        clearTimeout(heldFlush);
        heldFlush = setTimeout(() => flushReveal(s, false, false, 0, false), Math.max(200, _coverHoldUntil - now + 120));
        if (now - lastHeldFlushTs < 180) return;
        lastHeldFlushTs = now;
        flushReveal(s, false, true);  // 窗口內 snap 揭（不播 transition）
        return;
      }
      flushReveal(s, false);
    });
  };
  scroller.addEventListener('scroll', onScroll, { passive: true });
  _revealStates.set(scroller, s);
  registerPageCleanup(() => { scroller.removeEventListener('scroll', onScroll); clearTimeout(heldFlush); clearTimeout(settleFlush); _revealStates.delete(scroller); });
  return s;
}
// sequential=true：依 year-block 分組逐年（組內 stagger、組間等前組揭完）；false：捲入視窗即揭（delay 0）
// lead=false：觸發線＝視窗底（捲停補揭用）
function flushReveal(s, sequential, snap = false, startDelay = 0, lead = !sequential) {
  const { scroller, pending, shownLabels, dur } = s;
  if (!pending.size) return;
  // 非初始批：觸發線往上提 AWARD_REVEAL_LEAD → item 進到可視區內才揭（看得見進場），而非在 fold 以下播完。
  // ⚠️ 底部 clamp：清單末尾距捲動終點不足 LEAD 的 item 頂邊永遠越不過 line → 不 clamp 會永久隱形。
  const ch = scroller.clientHeight;
  const remain = Math.max(0, scroller.scrollHeight - scroller.scrollTop - ch);
  const line = scroller.getBoundingClientRect().top + ch - (lead ? Math.min(AWARD_REVEAL_LEAD, remain) : 0);
  // 前緣即時量（取代 09-27 的 init 快取 top：c-v 列捲進來才從佔位高變真高，快取越往下越偏——實測切回分頁後第 140 列
  // 差 790px＝列在視窗內還沒到線、整片空白）。DOM 序＝視覺序 → 第一個在線下的之後全在線下、break：每幀只讀「到期列＋1」
  // 個 rect、讀完才寫（單次 layout），不回到 09-27 前「全 pending 逐列 gBCR」的量級。
  const due = /** @type {any[]} */ ([]);
  for (const el of s.ordered) {
    if (!pending.has(el) || el.offsetParent === null) continue;   // 已揭／被篩掉（display:none）
    if (el.getBoundingClientRect().top >= line) break;
    due.push(el);
  }
  if (!due.length) return;
  let delay = sequential ? startDelay : 0, lastBlock = null;  // sequential（初始批）從 startDelay 起跑＝等 veil 掀開；scroll-gate 補揭一律即時
  // snap＝deep-link 飛行窗口：12k px/s 沒人看得到 0.4s 進場、省整波 transition/gsap。
  // ⚠️不能走 playAwardItem(dur 0)：0s transition 不 fire transitionend → inline clip/transform 殘留
  //（album 旋轉縮圖被 inset(0) 裁角的老坑）。直接寫「已揭終態」、下一幀批清 inline transition
  //（保留 stylesheet base transition 給 hover/dim）。
  const snapClear = /** @type {HTMLElement[]} */ ([]);
  // content-visibility:auto（award 列，library.css）：列出生時 panel 還蓋著＝內容被跳過、隱藏態從未 commit →
  // 同幀改樣式 transition 不啟動（文字不滑、色塊揭完才一次冒出，user 2026-09-28）。比照 activities reveal-IO：
  // 先 inline visible＋單次 reflow 讓隱藏態 commit 才播；揭完 playAwardItem 還原 auto。snap 不播＝不需要。
  if (!snap) {
    due.forEach(el => { el.style.contentVisibility = 'visible'; });
    void due[0].offsetHeight;
  }
  due.forEach(el => {
    const block = yearBlockOf(el);
    if (sequential && block !== lastBlock && lastBlock !== null) delay += dur; // 等前一年份揭完才接下一組
    lastBlock = block;
    const d = sequential ? delay : 0;
    if (snap) {
      if (block && !shownLabels.has(block)) {
        shownLabels.add(block);
        const p = yearLabelParts(block);
        if (p) { p.text.style.transition = 'none'; p.text.style.translate = ''; p.text.style.clipPath = ''; snapClear.push(p.text); }
      }
      el.dataset.libRevealed = '1';   // 飛過去的列不載縮圖（落點那幾列由 mqCvState 捲停那次巡補）
      clearZebraCover(el);
      const sub = awardSubtitleEl(el);
      awardTextEls(el).forEach(t => { t.style.transition = 'none'; t.style.transform = ''; snapClear.push(t); });
      el.classList.remove('award-cell-clip');
      if (sub) { sub.style.transition = 'none'; sub.style.transform = ''; snapClear.push(sub); }
      snapClear.push(el);
    } else {
      if (block && !shownLabels.has(block)) { shownLabels.add(block); playYearLabel(block, dur, d); }
      playAwardItem(el, dur, d);
      if (sequential) delay += AWARD_REVEAL_STAGGER;
    }
    pending.delete(el);
  });
  s.ordered = s.ordered.filter(el => pending.has(el));
  if (snapClear.length) requestAnimationFrame(() => snapClear.forEach(n => { n.style.transition = ''; }));
}
// 只取目前可見的卡片（被年份/分類篩掉的 display:none 卡 offsetParent=null，套 clip-path 後沒 transitionend 不會自清 → 排除）
// 只取「捲動框底以上」的卡做進場動畫：offsetParent 只擋 display:none，
// 視窗下方 150+ 卡全進 setupClipReveal（每卡 2-4 標題包遮罩+GSAP set）＝主執行緒凍 7s
// （2026-08-18 CPU profile：scroll-animate 3.3s+gsap 4s）。
// ⚠️不留 buffer、且要在「揭的當下」量（user 2026-11-16「往下捲有些書沒有進場動畫」）：原本多收框底下 200px 的卡＝
//   緊接在畫面下方那一排在畫面外就播完、封面也因為不可見直接就位，捲到時整排已經擺好。框外的留著預藏旗標，
//   捲到才由 scroll-gate（setupFilesScrollReveal）揭
function filesAboveFold(cards) {
  const scroller = document.getElementById('library-files-scroll');
  const cut = scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight;
  return cards.filter(el => el.offsetParent !== null && el.getBoundingClientRect().top < cut);
}
function visibleFilesCards(listEl) {
  return filesAboveFold(/** @type {HTMLElement[]} */ ([...listEl.querySelectorAll('.files-item-card')]));
}
// files scroll-gate（A-4）：出生預藏的卡（.files-card-pending）捲入視窗才逐批揭。門檻式（非 IO）＝fling 掠過
// 下一次 scroll 全補揭、不卡隱形（同 revealAwardItems 教訓）。每批天然只 1~3 張＝不重演 2026-08-18 全量 wrap 7s 凍結。
let _filesRevealCleanup = null;
function setupFilesScrollReveal(listEl) {
  const scroller = document.getElementById('library-files-scroll');
  if (!scroller) return;
  if (_filesRevealCleanup) { _filesRevealCleanup(); _filesRevealCleanup = null; }
  if (!listEl.querySelector('.files-item-card.files-card-pending')) return;   // 全揭完＝不綁 listener
  // 還沒揭過卡的年份＝標籤也先藏、等第一批卡同拍揭（revealFilesCards）。原本標籤出生就亮著：捲到新年份時標籤先進視窗、
  // 卡過觸發線那刻才「藏→重播」＝閃一下（user 2026-11-11）。重藏冪等（進場那批已藏過的不受影響）
  hideYearLabels(/** @type {HTMLElement[]} */ ([...listEl.querySelectorAll('.files-year-block')]).filter(bk => !bk.querySelector('.files-item-card:not(.files-card-pending)')));
  const showLabelNow = (/** @type {Element} */ card) => {   // 不播進場就位的卡（snap／已捲過）＝標籤直接現
    const pt = yearLabelParts(/** @type {HTMLElement|null} */ (card.closest('.files-year-block')));
    if (!pt) return;
    pt.text.style.transition = ''; pt.text.style.translate = ''; pt.text.style.clipPath = '';
  };
  const flush = (snap = false, lead = true) => {
    // 「全揭完」看全部預藏卡（含被 search／篩選 display:none 的）：只看可見的會在 search 縮短清單→scrollTop 夾回→
    // scroll 觸發 flush 時誤判揭完拆 listener，清掉 search 後重現的預藏卡就永遠不揭（user 2026-10-26 年份空白／缺卡）
    const all = [...listEl.querySelectorAll('.files-item-card.files-card-pending')];
    if (!all.length) { if (_filesRevealCleanup) { _filesRevealCleanup(); _filesRevealCleanup = null; } return; }
    const pending = all.filter(el => /** @type {HTMLElement} */ (el).offsetParent !== null);
    if (!pending.length) return;
    const rbRaw = scroller.getBoundingClientRect().bottom;
    const st = scroller.getBoundingClientRect().top;
    const remain = Math.max(0, scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight);
    const rb = rbRaw - (lead ? Math.min(AWARD_REVEAL_LEAD, remain) : 0);   // 觸發線上提（同 award），底部 clamp 防末排永久藏；捲停補揭 lead=false
    const animate = [];
    pending.forEach(el => {
      const top = el.getBoundingClientRect().top;
      if (top >= rb) return;                                  // 還沒到觸發線
      // snap＝deep-link 飛行窗口（沿途看不清進場動畫、省整波 wrap/transition）；已捲過（視窗上方）本就 snap
      if (snap || top < st - 100) { el.classList.remove('files-card-pending'); showLabelNow(el); }
      else animate.push(el);
    });
    if (animate.length) revealFilesCards(/** @type {HTMLElement[]} */ (animate), !listEl.dataset.libTouched);  // revealFilesCards 內移除 pending；沒篩選過＝捲進來也逐卡
  };
  let ticking = false;
  let heldFlush = /** @type {any} */ (null);
  let settleFlush = /** @type {any} */ (null);
  let lastHeldFlushTs = 0;
  const onScroll = () => {
    clearTimeout(settleFlush);   // 捲停補揭（同 revealStateOf：停手時底部 LEAD 帶內的卡不會卡著不出現）
    settleFlush = setTimeout(() => { if (!lazyCoversHeld()) flush(false, false); }, 150);
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      // 同 revealAwardItems 的 scroll-gate：deep-link 對齊捲動窗口內節流（~180ms 掃一次、非逐幀），
      // trailing flush 在窗口結束補收齊（flush 自帶「已捲過→直接就位不動畫」＝落地只動畫視窗內卡）
      if (lazyCoversHeld()) {
        const now = performance.now();
        clearTimeout(heldFlush);
        heldFlush = setTimeout(() => flush(false, false), Math.max(200, _coverHoldUntil - now + 120));
        if (now - lastHeldFlushTs < 180) return;
        lastHeldFlushTs = now;
        flush(true);  // 窗口內 snap 揭
        return;
      }
      flush();
    });
  };
  scroller.addEventListener('scroll', onScroll, { passive: true });
  _filesRevealCleanup = () => { scroller.removeEventListener('scroll', onScroll); clearTimeout(settleFlush); };
  registerPageCleanup(() => { if (_filesRevealCleanup) { _filesRevealCleanup(); _filesRevealCleanup = null; } });
}
// award/press/album 各自的 list item（三 selector 通用：每個 listEl 只 match 自己那種）；同上排除 display:none
function visibleListItems(listEl) {
  return [...listEl.querySelectorAll('.award-record-item, .press-item, .album-panel-item')].filter(el => el.offsetParent !== null);
}
// year filter（多選累加）：只 wipe「新出現 或 可見位置 index 改變」的 year-block，位置完全沒動的不重跑（user 2026-06-23）。
// snapshotVisibleYears 在 filter「前」快照可見年份順序；clipWipeChangedBlocks 在 filter「後」比對：
//   選新年份加在最下面 → 上面的 index 不變、不 wipe；加在上面 / 取消年份 → 下面的往上移、index 變 → wipe；
//   取消到全顯示 → 重現的年份在 before 找不到（新出現）→ wipe。[class$=year-block] 通吃 4 panel 的 year-block class。
function snapshotVisibleYears(listEl) {
  return [...listEl.querySelectorAll('[class$="year-block"]')].filter(b => b.style.display !== 'none').map(b => b.dataset.year);
}
// 裁到「近視窗＋200px」的可見 item（畫外重播進場沒人看＝白付成本，files 卡尤重）。search reveal / clipWipeChangedBlocks 共用。
function cullNearViewport(items, listEl) {
  const scroller = listEl.closest('[id^="lib-panel-"]')?.querySelector('[id$="-scroll"]');
  const cut = (scroller ? scroller.getBoundingClientRect().bottom : window.innerHeight) + 200;
  return items.filter(el => /** @type {HTMLElement} */ (el).offsetParent !== null && el.getBoundingClientRect().top < cut);
}

// mid-wipe 被 display:none 打斷的 item 無 transitionend 自清 → 清殘留 inline clip/transform，
// 否則之後走「非動畫路徑」（畫外 cull 略過）重新顯示會頂著 inset/translate 永久隱形或錯位（同 :2791 坑）。
function clearStaleReveal(el) {
  const h = /** @type {HTMLElement} */ (el);
  _revealStates.forEach(s => s.pending.delete(h));   // 回乾淨 rest＝不再等捲入揭（否則之後對已顯示列重播、inline 殘留）
  h.style.transition = 'none'; h.style.clipPath = ''; h.style.transform = '';
  clearZebraCover(h);
  h.querySelectorAll('.files-item-titles-text, .press-item-titles-text, .press-item-meta, .files-item-subtitle-wrap')
    .forEach(c => { /** @type {HTMLElement} */ (c).style.transition = 'none'; /** @type {HTMLElement} */ (c).style.transform = ''; });
  // award 各欄（10-01 方案 A）：cell 無 CSS transition → 清回 '' 即可；遮罩 clip 旗標一起拿掉
  h.querySelectorAll('.award-cell-mask > *').forEach(c => { /** @type {HTMLElement} */ (c).style.transition = ''; /** @type {HTMLElement} */ (c).style.transform = ''; });
  h.classList.remove('award-cell-clip');
  // 縮圖回乾淨可見 rest：清 slid 旗標＋移 pending（visibility 恢復）；album strip 清 transform、press thumb 還原 rotate；wrap overflow 還原。
  h.dataset.thumbSlid = '';
  const strip = /** @type {HTMLElement|null} */ (h.querySelector('.album-thumb-strip')); if (strip) { strip.style.transition = 'none'; strip.style.transform = ''; strip.style.clipPath = ''; strip.style.translate = ''; strip.classList.remove('thumb-reveal-pending'); }  // 中斷善後：清 clipPath（§31 舊制殘留）＋translate（2026-09-20 窗＋位移制；手機分支同用）否則畫外殘留永久隱形/錯位
  const pth   = /** @type {HTMLElement|null} */ (h.querySelector('.press-item-thumb')); if (pth) { pth.style.transition = 'none'; pth.style.transform = `rotate(${pth.dataset.initDeg || 0}deg)`; pth.style.overflow = ''; pth.classList.remove('thumb-reveal-pending'); }
  // 桌面縮圖自框當窗（slideInOwnBox：album 每張／press）：mid-slide 打斷時框內 img/play 殘留畫外 transform＋框
  //   overflow:clip／透明底 → 一併清（transition 清回 ''＝還原 CSS 的 filter／overlay opacity hover 過渡；同幀清 transform 不會被補間）
  h.querySelectorAll('.album-thumb, .press-item-thumb').forEach(t => {
    /** @type {HTMLElement} */ (t).style.overflow = ''; /** @type {HTMLElement} */ (t).style.background = '';
    [...t.children].forEach(c => { /** @type {HTMLElement} */ (c).style.transition = ''; /** @type {HTMLElement} */ (c).style.transform = ''; });
  });
  const wrap  = /** @type {HTMLElement|null} */ (h.querySelector('.album-thumb-strip-wrap, .press-item-thumb-wrap')); if (wrap) wrap.style.overflow = '';
}

// search 篩選後讓結果重播進場。⭐user 2026-09-02：search **不套 one-shot**——每次結果集有變就整批重播（不像 tab reveal 只播一次）；
//   結果集完全相同（打了不影響結果的字）才跳過，免每個 keystroke 白重播。listFn=快照可見 item 的函式；applyFn=該 panel 的 applyFilters。
// 讀寫順序（2026-09-15 search 卡頓戰役）：舊版 applyFn 寫完後「逐 el 讀 offsetParent → 寫 clearStaleReveal」交錯
//   ＝每列一次 forced reflow；改「after 先一次讀完 → 用 before−after 差集判變隱藏 → 再統一寫清理」（語義等價：
//   before 有、after 沒有＝這次篩選變隱藏），全程 ≤2 次 reflow、與列數無關。
// 2026-11-16 加退場：先試套看結果集變不變（filterWithExit 的同一招），變了才「畫面內的列退場 → 真的套用 → 重播進場」
function makeSearchReveal(listEl, listFn, applyFn) {
  return () => {
    if (!listEl.isConnected) return;   // debounce 尾拍可能落在 SPA 離頁後
    listEl.dataset.libTouched = '1';   // 搜尋過（就算結果沒變）＝documents 之後不再逐卡進場
    const before = listFn();
    const restore = snapFilterState(listEl);
    applyFn();
    const after = listFn();
    if (before.length === after.length && after.every((el, i) => before[i] === el)) return;   // 結果沒變＝套完就好、不動畫
    restore();
    filterWithExit(listEl, () => {
      applyFn();
      const now = listFn();
      const nowSet = new Set(now);
      before.forEach(el => { if (!nowSet.has(el)) clearStaleReveal(el); });  // 變隱藏的清殘留 clip
      if (now.length) clipWipeItems(cullNearViewport(now, listEl));          // 結果變了→近視窗全部重播進場
    });
  };
}

// ── 篩選／sort／搜尋的退場（user 2026-11-16「現在只有進場而已」，四個分頁共用）──────────────
// 按下當下：選取狀態與按鈕照舊立刻變；清單先「試套」一次（看哪些列會消失／換位置，分類／年份鈕的連動也靠它立刻更新）、
//   同一拍還原（不上畫面）→ 畫面內該走的列退場（exitRows＝跟切分頁同一套）→ 退完才真的套用＋重播進場。
// commit(before)＝原本 handler 裡「套用＋重播進場＋捲動」那段；before＝退場前的可見年份（clipWipeChangedBlocks 用）。
// apply＝該分頁的 applyFilters（試套用；sort 是整份重建＝不用試）。changedOnly＝年份篩選：只有會消失／換位置的年份組退場，
//   位置沒動的不動（同進場的 clipWipeChangedBlocks，user 2026-06-23）；其餘＝畫面內全部退場（進場本來就整批重播）。
// 退場途中再按＝不重跑退場，退完用最新那次的 commit（狀態都已經是最新的）。
const FILTER_EXIT_DUR = 0.22;   // 同切分頁的列退場（library-card.js EXIT_PIECE）
/** @type {WeakMap<Element, { commit: (before: string[]) => void }>} */
const _filterExits = new WeakMap();
function filterWithExit(listEl, userCommit, { apply = null, changedOnly = false, say = '' } = {}) {
  const commit = (/** @type {string[]} */ before) => { userCommit(before); announceFilter(listEl, say); };
  listEl.dataset.libTouched = '1';   // 這頁被篩選／sort 過：documents 之後的進場（含往下捲）回到整批（revealFilesCards）
  if (prefersReducedMotion()) { commit(snapshotVisibleYears(listEl)); return; }
  const dryRun = () => { if (apply) { const restore = snapFilterState(listEl); apply(); return restore; } return () => {}; };
  const running = _filterExits.get(listEl);
  if (running) { dryRun()(); running.commit = commit; return; }
  const before = snapshotVisibleYears(listEl);
  let rows = rowsInView(listEl);
  const restore = dryRun();
  if (changedOnly) {
    const after = snapshotVisibleYears(listEl);
    rows = rows.filter(r => r.style.display === 'none' || after.indexOf(yearBlockOf(r)?.dataset.year) !== before.indexOf(yearBlockOf(r)?.dataset.year));
  }
  restore();
  if (!rows.length) { commit(before); return; }
  const st = { commit };
  _filterExits.set(listEl, st);
  exitRows(rows, FILTER_EXIT_DUR);
  setTimeout(() => {
    _filterExits.delete(listEl);
    if (!listEl.isConnected) return;   // 退場途中 SPA 離頁
    clearRowExit(rows);
    st.commit(before);
  }, FILTER_EXIT_DUR * 1000);
}
// 報讀軟體：篩選／排序／搜尋後清單換了、焦點還在鈕上＝念出現在選了什麼、剩幾筆（無障礙標章 4.1.3；#sr-status 是 role=status）
function announceFilter(listEl, say) {
  if (say) { SCCDHelpers.announce(say); return; }
  const panel = listEl.closest('[id^="lib-panel-"]');
  const q = /** @type {HTMLInputElement|null} */ (panel?.querySelector('input[type="text"]'))?.value.trim();
  const picked = [...(panel?.querySelectorAll('button[aria-pressed="true"]') || [])]
    .map(b => (b.children.length ? [...b.children].map(c => c.textContent.trim()).filter(Boolean).join(' ') : b.textContent.trim()));
  const parts = [q && `搜尋「${q}」`, picked.length && `已選取 ${picked.join('、')}`].filter(Boolean);
  if (!parts.length) { SCCDHelpers.announce('已清除篩選，顯示全部'); return; }
  const n = [...listEl.querySelectorAll('.award-record-item, .press-item, .album-panel-item, .files-item')]
    .filter(el => /** @type {HTMLElement} */ (el).style.display !== 'none' && /** @type {HTMLElement|null} */ (el.closest('[class$="year-block"]'))?.style.display !== 'none').length;
  SCCDHelpers.announce(`${parts.join('，')}，共 ${n} 筆`);
}
// 試套前記下「篩選會改到、畫面看得出來」的狀態，回傳還原函式：列／年份塊的顯隱與 class（斑馬）、分類 tag 的顯隱、No Result。
//   退場期間畫面要維持篩選前的樣子；按鈕那些不還原（本來就該立刻變）
function snapFilterState(listEl) {
  const els = /** @type {HTMLElement[]} */ ([...listEl.querySelectorAll('[class$="year-block"], .award-record-item, .press-item, .album-panel-item, .files-item-card, .files-item-subtitle-wrap')]);
  const wrapOf = (/** @type {HTMLElement} */ e) => (e.parentElement?.classList.contains('clip-reveal-wrapper') ? e.parentElement : null);
  const st = els.map(e => ({ d: e.style.display, c: e.className, t: e.dataset.hideCatTag, tf: e.style.transform, w: wrapOf(e)?.style.display }));
  const empty = listEl.parentElement?.querySelector('.search-empty-state');
  const emptyHidden = empty?.classList.contains('hidden');
  return () => {
    els.forEach((e, i) => {
      const s = st[i];
      if (e.style.display !== s.d) e.style.display = s.d;
      if (e.className !== s.c) e.className = s.c;
      if (e.dataset.hideCatTag !== s.t) { if (s.t === undefined) delete e.dataset.hideCatTag; else e.dataset.hideCatTag = s.t; }
      if (e.style.transform !== s.tf) e.style.transform = s.tf;
      const w = wrapOf(e);
      if (w && s.w !== undefined && w.style.display !== s.w) w.style.display = s.w;
    });
    if (empty) empty.classList.toggle('hidden', !!emptyHidden);
  };
}
// search input debounce：連續打字／IME 組字只跑最後一拍——每鍵全表 filter＋diff＋reveal 對大清單（awards 670）
// 太重；200ms＝進場動畫（DUR.medium 0.5s）內看不出延遲、又吸掉整段連打。
function debounceInput(fn, ms = 200) {
  let t = 0;
  return () => { clearTimeout(t); t = setTimeout(fn, ms); };
}

function clipWipeChangedBlocks(listEl, beforeYears) {
  const after = [...listEl.querySelectorAll('[class$="year-block"]')].filter(b => b.style.display !== 'none');
  const changed = after.filter((b, i) => { const k = beforeYears.indexOf(b.dataset.year); return k === -1 || k !== i; });
  const items = changed.flatMap(b => [...b.querySelectorAll('.award-record-item, .press-item, .album-panel-item, .files-item-card')]);
  // 分類篩選會讓下方 block 的可見 index 全體位移→幾乎全判為 changed；畫外卡片重播進場沒人看到＝白付成本，裁到近視窗。
  clipWipeItems(cullNearViewport(items, listEl));
}

// ── Reveal busy 訊號（供 library-card.js 延後重排輪詢）─────────────────────
// RO 延後重排（隨機重佈局＋0.6s TRANSITION glide）若落在 panel reveal 進行中，
// 揭露到一半的 chip／內容會騎著滑行中的卡片飛走（user 2026-08-10「從遠處飛進來」）。
// 各 reveal 起跑時把 busy 時窗撐到自己動畫結束＋margin；attemptRelayout 等窗過了才重排。
let _revealBusyUntil = 0;
function markRevealBusy(sec) {
  _revealBusyUntil = Math.max(_revealBusyUntil, performance.now() + sec * 1000);
}
export function isPanelRevealing() { return performance.now() < _revealBusyUntil; }
// 剩餘進場忙碌毫秒（縮圖 slideThumbIn 用來 defer 到色塊揭完才滑）。
function revealBusyRemaining() { return Math.max(0, _revealBusyUntil - performance.now()); }
// §46（user 2026-09-09「ticker 不用等 list、直接進場」）：ticker 滑入只需等「chrome 揭場起跑那刻」（band 未揭前滑＝
// 藏在 clip 下白做），不等整個 reveal 忙碌窗（busy 含 list 波長＝原本看起來在等 list）。
let _chromeStartAt = 0;
function chromeStartRemaining() { return Math.max(0, _chromeStartAt - performance.now()); }

// ── Panel 標題 bar：hero clip-reveal（本體 translate 滑入＋同向 clip 同步收）──────
// 標題現為灰卡頂部 in-flow marquee bar（無 rotate；translate 是 CSS 位移不影響 flow → 佔位不受 reveal 干擾）。
// clip 與進入方向同側＝從該側滑入、該側 inset 同步開 → 視覺上「遮罩窗釘死版位、bar 滑進來」。⚠️2026-08-23
// user 澄清「clip reveal」＝要保留位移的招牌語彙、只要求「等定位完才揭」（awaitLayoutReady gate）——別再拆位移。
// 見 reference_gsap_translate_string_needs_matching_units / reference_rotated_element_in_clip_mask_slide。
const TITLE_ENTER_CLIP = {
  top:    'inset(100% 0% 0% 0%)',
  bottom: 'inset(0% 0% 100% 0%)',
  left:   'inset(0% 0% 0% 100%)',
  right:  'inset(0% 100% 0% 0%)',
};
// 沿「較短邊」隨機（chip 通常寬>高 → top/bottom，滑距=矮邊高 ~30px、小而穩）：避免抽到長邊(寬)那次
// 滑一整個寬度「從很遠飛進來」(user 2026-07-16)。位移=clip 全距鎖定→貼邊不浮中間（同三色卡 revealDir）。
const pickTitleDir = (el) => {
  const w = el.offsetWidth || 0, h = el.offsetHeight || 0;
  const pair = w >= h ? ['top', 'bottom'] : ['left', 'right'];
  return pair[Math.random() < 0.5 ? 0 : 1];
};

// 沿「旋轉後自身軸」把 chip 推出版位的位移向量（雙值全 px，translate 字串插值才穩定）
function titleHiddenTranslate(el, dir) {
  const m = /rotate\((-?[\d.]+)deg\)/.exec(el.style.transform || '');
  const th = m ? parseFloat(m[1]) * Math.PI / 180 : 0;
  const c = Math.cos(th), s = Math.sin(th);
  const w = el.offsetWidth || 0, h = el.offsetHeight || 0;
  const v = { top: [h*s, -h*c], bottom: [-h*s, h*c], left: [-w*c, -w*s], right: [w*c, w*s] }[dir];
  // 保險絲（正解＝caller 量測前 awaitLayoutReady stableFrames 濾過渡幀；此處僅擋漏網）：
  // 正常滑距 ~45px 不受影響；就算量測仍異常也不可能「從遠處飛入」
  const MAX_SLIDE = 80;
  const mag = Math.hypot(v[0], v[1]);
  if (mag > MAX_SLIDE) { v[0] *= MAX_SLIDE / mag; v[1] *= MAX_SLIDE / mag; }
  // +toFixed 去尾零：GSAP 3.14 補 translate 終點遇 "0.00px" 整段不補、末幀才跳＝離頁標題退場只剩 clip 擦除（user 2026-10-21 抓到）
  return `${+v[0].toFixed(2)}px ${+v[1].toFixed(2)}px`;
}

// 連點快速切換時 chip 的「單一寫入者」防護（user 2026-08-23「快速切換 chip 沒遮罩直接飛」）：
// gsap 預設不跨 tween overwrite——舊 reveal（1s）沒被殺就會跟新一輪 exit/hidePanelChildren 搶寫
// 同一顆 chip 的 clipPath/translate：舊 tween 每幀重開遮罩＋續插位移＝chip 裸奔騎卡飛。
// 每輪 reveal/exit 起跑前 killTweensOf(title)，並用序號作廢仍掛在 await 的舊 reveal。
const _titleAnimSeq = new WeakMap();
function bumpTitleSeq(title) {
  const seq = (_titleAnimSeq.get(title) || 0) + 1;
  _titleAnimSeq.set(title, seq);
  return seq;
}

// user 2026-08-26：標題「不進場動畫」——直接顯示（清 clipPath、無 tween）。
// tab 切換時標題在 z 低於離場色塊 veil，veil 掀開就把它露出＝「色塊離開就直接出現」；
// entrance 時隨灰卡 clip-reveal 就位後即刻現身。exit 仍走 playPanelTitleExit 的 hero 收場（未動）。
export function playPanelTitleReveal(title) {
  if (!title) return;
  bumpTitleSeq(title);  // 作廢仍掛在 await 的舊 exit tween 序號（連點防護，與 playPanelTitleExit 共用）
  if (typeof gsap !== 'undefined') gsap.killTweensOf(title);
  title.style.transition = 'none';
  title.style.translate = '';
  title.style.clipPath = '';
}

// §37（req1, user 2026-09-09，撤 §34 ticker 最後＋§35/§36 標題最後）：panel「第一次點開」**所有元素同時** clip-reveal 進場——
//   年份欄／search+date 列／cat-filter／ticker／標題 marquee／list（zebra）全部 delaySec 同拍起跑，「沒有一個先後順序」。
//   標題仍走 hide+play（不瞬現、有進場動畫），只是不再等 list 波（§36 的 gate 保留、順序取消）。
//   delaySec：instant(tab 切換)＝VEIL_REVEAL_DELAY 等去色滑板掀開才起跑；非-instant(awards 首進)＝小 delay。
// chrome 進場＝真 clip-reveal：整塊在自己的框內滑入（user 2026-10-21「都用 clip reveal、不要擦除」；原本底邊擦開＋微滑 0.4rem
//   看起來是原地擦除）。navChipHidden＝translate 與 clip 同步＝沒有外層遮罩也像在框內滑。只上下（捲動框裡左右會撐出
//   x scrollbar），同一類共用一個方向、每次進場重抽。revealPanelChrome、晚建的年份鈕／分類 chevron 共用
const chromeDir = () => (Math.random() < 0.5 ? 'top' : 'bottom');
// hidden／shown 可外給（標題用墨跡窗 titleInkMask）；預設＝navChipHidden 整個盒
function chromeHide(/** @type {HTMLElement} */ el, /** @type {'top'|'bottom'} */ dir, h = navChipHidden(el, dir)) {
  el.style.transition = 'none'; el.style.clipPath = h.clipPath; el.style.translate = h.translate;
}
function chromePlay(/** @type {HTMLElement} */ el, /** @type {number} */ d, shown = NAV_CHIP_SHOWN) {
  const t = `var(--dur-medium) var(--ease-wipe) ${d.toFixed(2)}s`;
  el.style.transition = `clip-path ${t}, translate ${t}`;
  el.style.clipPath = shown.clipPath;
  el.style.translate = shown.translate;
  setTimeout(() => { el.style.transition = ''; el.style.clipPath = ''; el.style.translate = ''; }, (d + DUR.medium) * 1000 + 60);
}
// 灰卡標題的遮罩窗＝字的墨跡，不是 .lib-title-box 的行框（user 2026-11-18「從比較高的位置出現」）：box 高＝line-height 1.2（32px 字＝38.4），
//   Inter 的 ascent 給重音符號留的頭頂＋descender 空間讓窗比墨跡上下各多 5～7px，往下 reveal 時字底從窗頂冒出＝比字最後的頂還高。
//   這裡用 canvas 量這串字的實際上下墨跡、換成 px inset（四值同單位），位移＝窗高（不是 box 高）＝窗釘在墨跡上、字在裡面滑。
//   只在這支標題用，版面不動；動畫跑完 inline 清掉（chromePlay 的 timer；退場＝離頁）。量不到（canvas 不認這串 font）＝退回整個 box
function titleInkMask(/** @type {HTMLElement} */ box) {
  const br = box.getBoundingClientRect();
  const h = br.height || 0;   // 不用 offsetHeight（取整；38.4 變 38＝位移跟窗高差 0.4、窗會漂）
  const unit = /** @type {HTMLElement} */ (box.querySelector('.lib-title-unit') || box);
  const probe = document.createElement('span');
  probe.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
  unit.appendChild(probe);
  const baseY = probe.getBoundingClientRect().top - br.top;   // 基線在 box 裡的高度
  probe.remove();
  const cs = getComputedStyle(unit);
  const fontPx = parseFloat(cs.fontSize) || 0;
  let up = 0, down = 0;
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    if (ctx) {
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const m = ctx.measureText((unit.textContent || '').trim());
      up = m.actualBoundingBoxAscent; down = m.actualBoundingBoxDescent;
    }
  } catch (_) { /* 量不到＝下面退回整個 box */ }
  // 墨跡高度不到半個字＝font 字串沒被 canvas 吃到（會變 10px sans-serif）→ 不裁，免得把字切掉
  const ok = up > fontPx * 0.5 && h > 0;
  const top = ok ? Math.max(0, Math.floor(baseY - up) - 1) : 0;          // 各退 1px 給抗鋸齒邊
  const bot = ok ? Math.max(0, Math.floor(h - baseY - down) - 1) : 0;
  const win = h - top - bot;
  const px = (/** @type {number} */ n) => `${+n.toFixed(2)}px`;
  return {
    shown: { clipPath: `inset(${px(top)} 0px ${px(bot)} 0px)`, translate: '0px 0px' },
    /** @param {'top'|'bottom'} dir 'top'＝藏在窗上方往下滑進來 */
    hidden: (dir) => dir === 'top'
      ? { clipPath: `inset(${px(h - bot)} 0px ${px(bot)} 0px)`, translate: `0px ${px(-win)}` }
      : { clipPath: `inset(${px(top)} 0px ${px(h - top)} 0px)`, translate: `0px ${px(win)}` },
  };
}
// 分類選項逐顆進場間隔（同舊 filter 滑板 OPT_STAGGER）
const CAT_OPT_STAGGER = 0.05;

// 手機灰卡右上工具鈕 icon（卡層級、不在 panel 裡）：切分頁跟著舊內容出場（playPanelBodyExit）、新分頁揭時再進場（playPanelReveal）
//   （user 2026-11-04「切換分頁時要一起出場再進場」）。進頁進場／離頁退場在 main-modular 手機分支（跟 tab 鈕一組）。
//   桌面鈕 display:none＝跳過；toolsOut 旗標＝只有出場過才進場（進頁那次 playPanelReveal 不重複揭）
//   直向／iPad 的 sort 鈕也搬到卡上（filter 鈕右邊，main-modular.js；user 2026-11-16）＝同一組。動的是 icon 的貼身遮罩（main-modular
//   ensureIconClipWrap 包好）、不動 icon 本身：icon 換圖（clipRevealIconSwap）是另一支 tween，同一個元素會互相 overwrite 掉。
//   換分頁時舊分頁的 sort 鈕已藏、新分頁那顆沒出場過 → 卡上的全部都標 toolsOut，進場時只揭看得到的。
//   橫向手機左下的 search／date sort（各分頁的 .lib-land-tools，跟 filter 鈕同一欄）同一組（toolbarPieces）
const toolsIcons = () => /** @type {HTMLElement[]} */ ([...document.querySelectorAll('#library-card-main > :is(#lib-tools-btn, .library-sort-btn) > [data-icon-clip-wrap]'),
  ...[...document.querySelectorAll('.lib-land-tools')].flatMap(toolbarPieces)]);
function toolsIconExit(/** @type {number} */ dur) {
  toolsIcons().forEach(ic => {
    ic.dataset.toolsOut = '1';
    if (ic.getClientRects().length) toolIconOut(ic, dur);
  });
}
function toolsIconReveal(/** @type {number} */ delay) {
  toolsIcons().forEach(ic => {
    if (!ic.dataset.toolsOut || !ic.getClientRects().length) return;
    delete ic.dataset.toolsOut;
    const shown = toolIconHide(ic);
    requestAnimationFrame(() => requestAnimationFrame(() => chromePlay(ic, delay, shown)));
  });
}

// 灰卡工具列的 icon 進出場（user 2026-11-21「四周進場，box 要以 icon 本身為主」）：每顆每次各抽一個四向、遮罩＝icon 自己的框。
//   桌面右下 .lib-toolbar／橫向手機左下 .lib-land-tools 整列不再一起動（列的盒比 icon 大＝從框外滑進來），只動裡面的：
//   search＝label 自己就是 icon（mask 圖）、包不了遮罩 → 窗＝圖案那一塊（iconGlyphMask）；sort＝動 icon 的貼身遮罩
//   （ensureIconClipWrap）、不動 icon 本身（換圖 clipRevealIconSwap 動 icon，同一元素兩支會互相蓋掉）；輸入框有字＝看得到、跟著一起
const TOOLBAR_ROW = '.lib-toolbar, .lib-land-tools';
const TOOL_PIECE_SELS = ':is(.lib-toolbar, .lib-land-tools) :is(label.icon-search, [data-icon-clip-wrap], input)';
function toolbarPieces(/** @type {Element|null} */ row) {
  if (!row) return [];
  const time = /** @type {HTMLElement|null} */ (row.querySelector('.lib-sort-time'));
  const input = /** @type {HTMLInputElement|null} */ (row.querySelector('input'));
  return /** @type {HTMLElement[]} */ ([row.querySelector('label.icon-search'), time && ensureIconClipWrap(time), input && input.value ? input : null].filter(Boolean));
}
// mask 圖畫在盒裡的哪一塊：mask-size 寫死 px（橫向手機 20px 20px＋left center）＝照 mask-position 擺；contain＝撐滿定位框
//   （桌面 mask-origin content-box＝扣 padding；稿子畫板≈圖案）。回 navChipHidden 同形狀，只是窗換成圖案、四值全 px
function iconGlyphMask(/** @type {HTMLElement} */ el) {
  const cs = getComputedStyle(el);
  const n = (/** @type {string} */ v) => parseFloat(v) || 0;
  // 不用 offsetWidth（取整：桌面盒 38.18×34.28 → 位移比窗短 0.28、藏好時圖案還露一條細線）；translate 不改 rect 大小、工具列沒旋轉
  const { width: W, height: H } = el.getBoundingClientRect();
  const inset = /content/.test(cs.maskOrigin || cs.webkitMaskOrigin || '');
  const ox = inset ? n(cs.paddingLeft) + n(cs.borderLeftWidth) : 0, oy = inset ? n(cs.paddingTop) + n(cs.borderTopWidth) : 0;
  const bw = W - ox - (inset ? n(cs.paddingRight) + n(cs.borderRightWidth) : 0);
  const bh = H - oy - (inset ? n(cs.paddingBottom) + n(cs.borderBottomWidth) : 0);
  let gx = ox, gy = oy, gw = bw, gh = bh;
  const size = /^([\d.]+)px ([\d.]+)px$/.exec(cs.maskSize || cs.webkitMaskSize || '');
  if (size) {
    gw = +size[1]; gh = +size[2];
    const [px = '50%', py = '50%'] = (cs.maskPosition || cs.webkitMaskPosition || '').split(' ');
    const at = (/** @type {string} */ v, /** @type {number} */ free) => (v.endsWith('px') ? n(v) : free * n(v) / 100);
    gx = ox + at(px, bw - gw); gy = oy + at(py, bh - gh);
  }
  const T = gy, R = W - gx - gw, B = H - gy - gh, L = gx;
  const ins = (/** @type {number[]} */ v) => `inset(${v.map(x => `${+x.toFixed(2)}px`).join(' ')})`;
  const mv = (/** @type {number} */ x, /** @type {number} */ y) => `${+x.toFixed(2)}px ${+y.toFixed(2)}px`;
  /** @type {Record<string, {clipPath: string, translate: string}>} */
  const hid = {
    top:    { clipPath: ins([T + gh, R, B, L]), translate: mv(0, -gh) },
    bottom: { clipPath: ins([T, R, B + gh, L]), translate: mv(0, gh) },
    left:   { clipPath: ins([T, R, B, L + gw]), translate: mv(-gw, 0) },
    right:  { clipPath: ins([T, R + gw, B, L]), translate: mv(gw, 0) },
  };
  return { shown: { clipPath: ins([T, R, B, L]), translate: '0px 0px' }, hidden: (/** @type {string} */ dir) => hid[dir] };
}
function toolMask(/** @type {HTMLElement} */ el) {
  return el.matches('label.icon-search') ? iconGlyphMask(el)
    : { shown: NAV_CHIP_SHOWN, hidden: (/** @type {string} */ dir) => navChipHidden(el, dir) };
}
// 藏到隨機四向（transition:none 同步寫）；回顯示態給 chromePlay（search 的窗是 px、不是 NAV_CHIP_SHOWN）
function toolIconHide(/** @type {HTMLElement} */ el) {
  const m = toolMask(el), h = m.hidden(randomRevealDir());
  el.style.transition = 'none'; el.style.clipPath = h.clipPath; el.style.translate = h.translate;
  return m.shown;
}
// 收到隨機四向：顯式起點＋reflow 再寫終點（none→inset() 不補間）
function toolIconOut(/** @type {HTMLElement} */ el, /** @type {number} */ dur) {
  const m = toolMask(el), h = m.hidden(randomRevealDir());
  el.style.transition = 'none'; el.style.clipPath = m.shown.clipPath; el.style.translate = m.shown.translate;
  void el.offsetWidth;
  el.style.transition = `clip-path ${dur}s ease-in, translate ${dur}s ease-in`;
  el.style.clipPath = h.clipPath; el.style.translate = h.translate;
}

function revealPanelChrome(panelEl, delaySec, animateTitle) {
  const DUR_C = DUR.medium;
  const q = /** @param {string} s */ s => /** @type {HTMLElement|null} */ (panelEl.querySelector(s));
  const title     = /** @type {HTMLElement|null} */ (q(':scope > .lib-panel-title'));
  const searchRow = q(':scope [style*="align-items: flex-end"][style*="display: flex"]');
  const yearWrap  = q(':scope [id$="year-picker-wrap"]');
  const catFilter = q(':scope [id$="cat-filter"]');
  const ticker    = q(':scope [id$="awards-ticker"]');
  // 下一批 chevron 在捲動框外（年份欄底）→ 另抓、跟年份同批揭；分類框的 chevron 不算（下面另排）
  const yearItems = yearWrap ? /** @type {HTMLElement[]} */ ([...yearWrap.querySelectorAll('button[data-year]'),
    ...[...panelEl.querySelectorAll('.year-more-inner, .year-less-btn')].filter(el => !el.closest('.lib-cat-group'))]) : [];
  // 桌面分類框（年份欄頂 .lib-cat-group，user 2026-10-19）：選項逐顆 clip reveal、chevron 等選項出完才出。
  //   只錯開框內看得到的那幾顆（框外的捲上來才看得到，跟最後一顆同拍＝不拖長 chevron 的等待）；先量再藏（translate 會動 rect）
  const catGroup = /** @type {HTMLElement|null} */ (catFilter?.closest('.lib-cat-group') || null);
  const catOpts = catGroup ? /** @type {HTMLElement[]} */ ([...catFilter.querySelectorAll(':scope > button')]) : [];
  const catChev = catGroup ? /** @type {HTMLElement[]} */ ([...catGroup.querySelectorAll('.year-more-inner, .year-less-btn')]) : [];
  const boxBottom = catGroup ? catFilter.getBoundingClientRect().bottom : 0;
  const catShown = Math.max(1, catOpts.filter(o => o.getBoundingClientRect().top < boxBottom).length);
  const chevDelay = delaySec + (catShown - 1) * CAT_OPT_STAGGER + DUR_C;
  if (catGroup) catGroup.dataset.chevAt = String(performance.now() + chevDelay * 1000);   // attachCatPager 晚建 chevron 時照這個時間補進場

  markRevealBusy(delaySec + DUR_C + 0.5);
  _chromeStartAt = performance.now() + delaySec * 1000;   // §46：ticker 滑入對齊 chrome 起跑（見 chromeStartRemaining）

  const hide = chromeHide;
  const play = chromePlay;

  // 同步預藏（雙 rAF 後才觸發，避免起點反向走全程）。每類各抽一個上下方向
  // 工具列（桌面右下／橫向手機左下）＝裡面的 icon 各自四向（toolbarPieces）；直向的 search 列在篩選滑板裡＝整列照舊
  //   這裡揭過的拿掉 toolsOut＝同一次 playPanelReveal 的 toolsIconReveal 不再揭一次
  const tools = searchRow && searchRow.matches(TOOLBAR_ROW) ? toolbarPieces(searchRow) : null;
  const toolShown = tools ? tools.map(el => { delete el.dataset.toolsOut; return toolIconHide(el); }) : [];
  if (searchRow && !tools) hide(searchRow, chromeDir());
  const yearDir = chromeDir(), catDir = chromeDir();
  yearItems.forEach(el => hide(el, yearDir));
  if (catGroup) [...catOpts, ...catChev].forEach(el => hide(el, catDir));
  else if (catFilter) hide(catFilter, catDir);
  if (ticker)    hide(ticker, chromeDir());
  // 標題的遮罩＝文字自己的框（.lib-title-box＝marquee 窗，貼字寬字高），不是整列 h2：h2 上下有 8／12 內距＝字從框外滑進來
  //   （user 2026-11-18「clip reveal 沒在 box 裡做」）。h2 本身只負責放開（hidePanelChildren／HTML 出生藏的是它）；手機沒建 box＝退回 h2
  const titleBox = /** @type {HTMLElement|null} */ (title && (title.querySelector('.lib-title-box') || title));
  const titleMask = animateTitle && titleBox && titleBox !== title ? titleInkMask(titleBox) : null;   // 窗貼墨跡（有 box 才量）
  if (animateTitle && title) {
    const tDir = chromeDir();
    hide(titleBox, tDir, titleMask ? titleMask.hidden(tDir) : undefined);   // §36：含 instant 首開（user「第一次打開卡片 marquee 不能瞬現」）
    title.style.transition = 'none'; title.style.clipPath = ''; title.style.translate = '';
    bumpTitleSeq(title);        // 作廢 pending 舊 tween、殺半路 reveal——skip playPanelTitleReveal 後這裡要自己做
    if (typeof gsap !== 'undefined') gsap.killTweensOf([title, titleBox]);
  }

  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (tools) tools.forEach((el, i) => play(el, delaySec, toolShown[i]));
    else if (searchRow) play(searchRow, delaySec);
    yearItems.forEach(el => play(el, delaySec));
    if (catGroup) {
      catOpts.forEach((el, i) => play(el, delaySec + Math.min(i, catShown - 1) * CAT_OPT_STAGGER));
      catChev.forEach(el => play(el, chevDelay));
    } else if (catFilter) play(catFilter, delaySec);
    if (ticker)    play(ticker, delaySec);
    if (animateTitle && title) play(titleBox, delaySec, titleMask ? titleMask.shown : undefined);
  }));

  return delaySec;  // list 起播＝與所有 chrome 同拍
}

// title = hero clip-reveal（slide-in）；內容區維持原隨機方向 clip-path wipe（兩者視覺獨立）
// instant（user 2026-08-23 色塊 veil 流程）：內容「直接就位」不跑 wipe——色塊蓋著時已渲染好、
// veil 掀開即見內容；只有視窗下方的 list items 保留 scroll-gate 進場（skipInitial）。
// chip 標題仍走 hero reveal：它凸出灰卡邊界外、veil 蓋不到，instant 直接現身會早於 veil 掀開穿幫。
export function playPanelReveal(panelEl, { instant = false } = {}) {
  if (!panelEl) return;
  // 同步 tick 就撐起 busy（isSwitching 解鎖與本呼叫同 tick)→ 延後重排的 100ms 輪詢無縫接手；
  // title tween 起跑後會再各自延長時窗
  markRevealBusy(DUR.fast + 0.3);
  const title = panelEl.querySelector(':scope > .lib-panel-title');
  const others = [...panelEl.querySelectorAll(':scope > :not(.lib-panel-title)')];

  // §38：清 playPanelBodyExit 的退場殘值（chrome pieces／年份標籤／已揭 rows 的 inline clip+translate）。
  //   ⚠️必須在下方 revealAwardItems/revealFilesCards 呼叫**之前**清——它們同 tick 稍後會對「未揭」的列/標籤
  //   重新設隱藏態，清在後面會把那些隱藏態抹掉（=未揭列裸露）。已揭列（data-lib-revealed / files 非 pending）
  //   被 oneShot 跳過不重播，不清就永久隱形。
  panelPieces(panelEl).forEach(el => { el.style.transition = 'none'; el.style.clipPath = ''; el.style.translate = ''; });
  // 桌面左欄／工具列逐顆退場的殘值。transition 清回 ''（不留 'none'）：年份鈕／chevron 的 CSS color 過渡（點選變淡、到底變灰）
  //   要留著；CSS 沒宣告 clip／translate 過渡＝同 tick 清掉也不會補間回來
  panelEl.querySelectorAll(`${DESK_COL_EXIT_SELS}, ${TOOL_PIECE_SELS}`).forEach(b => {
    const el = /** @type {HTMLElement} */ (b);
    el.style.transition = ''; el.style.clipPath = ''; el.style.translate = '';
  });
  panelEl.querySelectorAll('.press-year-label').forEach(l => {
    const el = /** @type {HTMLElement} */ (l);
    el.style.transition = 'none'; el.style.clipPath = '';
    // §45：揭場改內層位移＋clip（見 hideYearLabels）——被中斷的 play 殘值在 span 上，也要清
    const t = /** @type {HTMLElement|null} */ (el.querySelector('.year-label-text'));
    if (t) { t.style.transition = 'none'; t.style.translate = ''; t.style.clipPath = ''; }
  });
  clearRowExit([...panelEl.querySelectorAll('.award-record-item[data-lib-revealed], .press-item[data-lib-revealed], .album-panel-item[data-lib-revealed], .files-item-card:not(.files-card-pending)')]);

  // §33（req1-4, user 2026-09-09）：panel「第一次點開」才跑 chrome 分階段序列進場（年份→search/date→選項→list→ticker），
  //   list 延到 chrome 尾才播。firstOpen 用 panelEl.dataset 旗標＝SPA 每次進站 DOM 全新重建自動歸零、
  //   不跨造訪殘留（鏡像 per-item dataset.libRevealed）；awards 首進＝非 instant、其餘首開＝instant tab 切換。
  const firstOpen = !panelEl.dataset.libChromeShown;
  panelEl.dataset.libChromeShown = '1';
  const animateChrome = firstOpen && !prefersReducedMotion();
  // §35/§36（user 2026-09-09）：標題 marquee 進場策略——
  //   首開（含 instant tab 切換首開）：標題不瞬現，交給 revealPanelChrome 最後一個上下 clip-reveal（等其他進場完；
  //   §36 user「第一次打開卡片時 marquee 第一個在畫面上」＝instant 首開也要等）。
  //   非首開：不進場動畫，即刻清 clipPath 由 veil 掀開露出（user 2026-08-26「色塊離開就直接出現」）。
  const animateTitle = animateChrome;
  if (title && !animateTitle) playPanelTitleReveal(title);

  // list 起播延遲：首開＝等 chrome 序列跑完（revealPanelChrome 回傳值）；非首開＝原邏輯（instant?VEIL:0）
  let listStartDelay = instant ? VEIL_REVEAL_DELAY : 0;
  if (animateChrome) {
    // 先讓外層內容容器(grid，含 title 以外的 others)整塊可見——子元素(chrome/list/ticker)隨即各自被藏起分階段揭；
    // 之後 revealPanelChrome 會把 chrome+ticker 覆寫成隱藏態(transition:none)＝同步幀無中間 paint。
    others.forEach(el => { /** @type {HTMLElement} */ (el).style.transition = 'none'; /** @type {HTMLElement} */ (el).style.clipPath = 'inset(0 0 0 0)'; /** @type {HTMLElement} */ (el).style.translate = ''; });
    listStartDelay = revealPanelChrome(panelEl, instant ? VEIL_REVEAL_DELAY : 0.12, animateTitle);
  }
  toolsIconReveal(listStartDelay);   // 切分頁出場過的工具鈕 icon：跟 list 同拍進場

  // ⭐user 2026-09-02（反轉 08-23）：切分頁 veil 掀開時視窗內 item 也要進場——skipInitial 一律 false（視窗內先藏＋播），
  //   startDelay 讓它們「等 veil 掀開（或 chrome 序列跑完）才逐列滑入」（藏在 veil 下不穿幫）。
  const awardsList = panelEl.querySelector('#library-awards-list');
  if (awardsList) revealAwardItems(visibleListItems(awardsList), DUR.medium, { skipInitial: false, oneShot: true, startDelay: listStartDelay });
  const albumListEl = panelEl.querySelector('#library-album-list');
  if (albumListEl) revealAwardItems(visibleListItems(albumListEl), DUR.medium, { skipInitial: false, oneShot: true, startDelay: listStartDelay });
  const pressListEl = panelEl.querySelector('#library-press-list');
  if (pressListEl) revealAwardItems(visibleListItems(pressListEl), DUR.medium, { skipInitial: false, oneShot: true, startDelay: listStartDelay });
  // files（Documents）：卡片圖片 clip-path＋文字 clip-reveal。A-4：卡出生預藏（.files-card-pending）→ 近視窗卡揭，其餘 scroll-gate。
  const filesListEl = panelEl.querySelector('#library-files-list');
  if (filesListEl) {
    const visCards = visibleFilesCards(filesListEl);
    if (instant || animateChrome) {
      // veil/chrome 掀開才播：卡仍 .files-card-pending（藏在 veil 下），delay 到起播秒數才 revealFilesCards（one-shot，切回不重播）。
      const stillPending = visCards.filter(c => c.classList.contains('files-card-pending'));
      // §45（user 2026-09-09「年份卡在畫面上」）：藏標籤不能等 revealFilesCards（被 listStartDelay 延後 0.5s）——
      //   四 panel 唯 files 的 hide 晚於 swap，滑板揭開全程只剩年份標籤在底下裸亮（卡片有 pending 預藏、chrome 同 tick 藏妥）。
      //   swap 同 tick 先藏 fresh block（判定同 revealFilesCards；之後重藏冪等無害）。
      const freshEarly = new Set();
      stillPending.forEach(c => {
        const b = /** @type {HTMLElement|null} */ (c.closest('[class$="year-block"]'));
        if (b && !freshEarly.has(b) && !b.querySelector('.files-item-card:not(.files-card-pending)')) freshEarly.add(b);
      });
      hideYearLabels([...freshEarly]);
      // 起播那刻重量一次哪些在框內：等待期間封面載入會改排高，排程當下量到的那批可能已被推到畫面外（＝畫面外播完）
      // 沒篩選過才逐卡（同 faculty）；篩選／sort 過＝整批（見 revealFilesCards）
      if (stillPending.length) setTimeout(() => revealFilesCards(visibleFilesCards(filesListEl).filter(c => c.classList.contains('files-card-pending')), !(/** @type {HTMLElement} */ (filesListEl)).dataset.libTouched), listStartDelay * 1000);
    } else {
      revealFilesCards(visCards);   // 非 instant/非首開（reduced-motion）＝即時揭
    }
    setupFilesScrollReveal(filesListEl);
  }

  if (animateChrome) return;   // chrome 序列＋others 可見已處理，不再走下面整塊 wipe

  if (!others.length) return;

  if (instant) {
    // 內容直接就位（veil 下已渲染完成）；退場殘值已在函式開頭統一清
    others.forEach(el => {
      /** @type {HTMLElement} */ (el).style.transition = 'none';
      /** @type {HTMLElement} */ (el).style.clipPath   = '';
      /** @type {HTMLElement} */ (el).style.translate  = '';
    });
    return;
  }

  // 非 instant 且非首開（reduced-motion 邊界）：others 整塊 wipe（原邏輯）；退場殘值已在函式開頭統一清。
  const dirs = others.map(() => pickRevealHideDir());

  // 設起點（transition:none 避免從上次 inset(0) 反向走全程）
  others.forEach((el, i) => {
    /** @type {HTMLElement} */ (el).style.transition = 'none';
    /** @type {HTMLElement} */ (el).style.clipPath   = dirs[i];
    /** @type {HTMLElement} */ (el).style.translate  = '';
  });

  // 雙 rAF 確保起點 paint → 重設 transition → 設終點觸發 wipe
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      others.forEach(el => {
        /** @type {HTMLElement} */ (el).style.transition = '';
        /** @type {HTMLElement} */ (el).style.clipPath   = 'inset(0 0 0 0)';
      });
    });
  });
}

// 退場：拆成兩階段 — chip 先 wipe，內容區之後跟 grayEl 同時 wipe
// 由 library-card.js playExitAnimation 編排時序：playPanelTitleExit → grayEl + playPanelBodyExit 同步
// Why: 視覺要先把「灰色卡片左上角」標籤 chip 抹掉再讓灰卡消失，否則 chip 殘留破壞收場節奏
// chip position:absolute 突出 grayEl clip 邊界外，必須獨立 wipe
export function playPanelTitleExit(panelEl, dur = DUR.medium) {
  if (!panelEl) return;
  const title = /** @type {HTMLElement|null} */ (panelEl.querySelector(':scope > .lib-panel-title'));
  if (!title) return;
  bumpTitleSeq(title);  // 作廢仍掛在 await 的 pending reveal（連點防護）
  const el = /** @type {HTMLElement} */ (title.querySelector('.lib-title-box') || title);   // 遮罩＝文字自己的框（同進場 revealPanelChrome）
  const dir = pickTitleDir(el);
  title.style.transition = 'none'; el.style.transition = 'none';  // §36：revealPanelChrome play() 的 inline transition 若還掛著，gsap 逐幀寫 clip 會被拖尾
  if (typeof gsap === 'undefined') { title.style.clipPath = TITLE_ENTER_CLIP[dir]; return; }
  gsap.killTweensOf([title, el]);  // 殺掉跑到一半的 reveal，避免跨 tween 搶寫 clip/translate
  // 對稱 hero slide-out：translate 沿旋轉軸滑出 + 同向 clip 同步收。fromTo 顯式起點 inset(0)：
  // 進場 onComplete 已 clearProps → computed clipPath=none，gsap.to 從 none 補間不動會 snap
  // （見 feedback_clippath_exit_after_clearprops_use_fromto）。窗同進場＝貼墨跡（titleInkMask；只有上下向）
  const mask = el !== title && (dir === 'top' || dir === 'bottom') ? titleInkMask(el) : null;
  gsap.fromTo(el,
    mask ? mask.shown : { clipPath: 'inset(0% 0% 0% 0%)', translate: '0px 0px' },
    { ...(mask ? mask.hidden(dir) : { clipPath: TITLE_ENTER_CLIP[dir], translate: titleHiddenTranslate(el, dir) }), duration: dur, ease: EASE.exit });
}

// §37/§38：panel 內容「件」清單——§38 起 chrome 件退場＝直接消失、rows 逐列退場（見 playPanelBodyExit）；
//   選擇器與 revealPanelChrome 同源；⚠️退場殘值（烙在「非直接子層」的件上）由 playPanelReveal 開頭統一清，改選擇器要同步。
const PANEL_PIECE_SELS = [
  '[style*="align-items: flex-end"][style*="display: flex"]',
  '[id$="year-picker-wrap"]',
  '.year-more-btn',            // 年份欄底的下一批 chevron（在捲動框外，跟年份欄同進退）
  '.year-less-btn',            // 年份 box 頂的上一批 chevron（同上）
  '[id$="cat-filter"]',
  '[id$="awards-ticker"]',
  '[id$="-scroll"]',
];
// querySelectorAll：chevron 不只一組（年份欄＋桌面分類框各一組，分類框在前＝querySelector 會只抓到分類的）
// 七條併成一份選擇器清單＝整個 panel 只掃一遍（awards 兩萬多個節點；原本一條掃一遍、切分頁進出各叫一次）
const PANEL_PIECE_SEL = PANEL_PIECE_SELS.map(s => ':scope ' + s).join(', ');
function panelPieces(panelEl) {
  return /** @type {HTMLElement[]} */ ([...panelEl.querySelectorAll(PANEL_PIECE_SEL)]);
}
// 桌面左欄逐顆退場的件（playPanelBodyExit；殘值由 playPanelReveal 開頭清）。工具列的 icon 另走 toolIconOut（四向、窗＝icon）。
//   下一批 chevron／reset 動 icon 自己的框、不動整顆鈕（鈕帶上 padding＝遮罩比 icon 大，user 2026-10-26）
const DESK_COL_EXIT_SELS = '[id$="year-picker"] > button[data-year], .lib-cat-group [id$="cat-filter"] > button, .year-more-inner, .year-less-btn, .year-reset-btn > .icon';
// §38（req2+req5, user 2026-09-09，撤 §36/§37 的「整件 clip+位移滑出」）：
//   - chrome（search 列/年份欄/cat-filter/ticker/年份標籤）＝**直接消失**（transition:none 即刻 clip 藏、不需要 ease）
//   - zebra rows（視窗內清單列）＝每列自身 clip 由上往下收合＋微下沉位移（進場「由下往上揭」的鏡像）；
//     §47（user 2026-09-10）：**全部同時**退場（撤 §38 逐列 stagger——activities 的退場其實是同時做，逐列看起來 delay）。
//     視窗外列不動畫（cull，效能鐵則）。
//   殘值（rows/labels/pieces 的 inline clip/translate）由 playPanelReveal 開頭統一清（見該處註解）。
// pieceDur：每一件（列／鈕／工具 icon）自己的退場時長；沒給＝照窗長 dur 的六成、封頂 0.22（窗後 panel 會被硬切，留餘裕）。
//   桌面色卡切換自己給（library-card.js EXIT_PIECE）：要跟色塊 marquee 同時長、窗又只比它長一點
export function playPanelBodyExit(panelEl, dur = 0.35, pieceDur) {
  if (!panelEl) return;
  const PIECE = pieceDur ?? Math.min(0.22, dur * 0.6);
  const rows = rowsInView(panelEl);   // 先讀：下面一路都在寫，留到最後才量＝再多一輪強制排版
  // 桌面左欄（分類選項／年份／上下 chevron／reset）＋右下工具列（search／sort）：逐顆 clip reveal 退場＝進場反向（同拍抽一個上下方向）、
  //   全部同時（user 2026-10-19：分類選項先做、同日擴到整欄＋工具列，撤 §38 這幾件「直接消失」）。
  //   捲動框裡捲出框外的看不到、不動畫（cull）；display:none（沒選取的 reset、放得下時的分類 chevron）也跳過
  const desk = panelEl.classList.contains('lib-desk-tools');
  const els = desk ? /** @type {HTMLElement[]} */ ([...panelEl.querySelectorAll(DESK_COL_EXIT_SELS)]).filter(el => {
    if (el.offsetParent === null) return false;
    const box = el.parentElement?.closest('[id$="year-picker-wrap"], [id$="cat-filter"]');
    if (!box) return true;
    const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    return r.bottom > b.top && r.top < b.bottom;
  }) : [];
  panelPieces(panelEl).forEach(el => {
    if (el.id && el.id.endsWith('-scroll')) return;   // 捲動框不整塊 clip——rows 各自退場
    if (desk && (els.includes(el) || el.matches('[id$="year-picker-wrap"], [id$="cat-filter"], .year-more-btn'))) return;   // 裡面的鈕／chevron 框逐顆退場（下方）
    if (el.matches(TOOLBAR_ROW)) return;   // 工具列：裡面的 icon 各自退場（桌面下一行、橫向手機 toolsIconExit）
    el.style.transition = 'none'; el.style.clipPath = 'inset(0 0 100% 0)'; el.style.translate = '';
  });
  //   明確起點＋reflow 再設終點（none→inset() 不補間）；時長同 rows 收在 dur 窗內。
  //   clip-reveal 收（整顆在自己的框內滑出，user 2026-10-21「都用 clip reveal、不要擦除」）：同拍同一個上下方向；先量完再寫
  if (desk) toolbarPieces(panelEl.querySelector('.lib-toolbar')).forEach(el => { if (el.offsetParent !== null) toolIconOut(el, PIECE); });
  toolsIconExit(PIECE);
  if (els.length) {
    const OPT_DUR = PIECE;
    const dir = chromeDir();
    const hid = els.map(el => navChipHidden(el, dir));
    els.forEach(el => { el.style.transition = 'none'; el.style.clipPath = NAV_CHIP_SHOWN.clipPath; el.style.translate = NAV_CHIP_SHOWN.translate; });
    void panelEl.offsetWidth;
    els.forEach((el, i) => {
      el.style.transition = `clip-path ${OPT_DUR}s ease-in, translate ${OPT_DUR}s ease-in`;
      el.style.clipPath = hid[i].clipPath;
      el.style.translate = hid[i].translate;
    });
  }
  panelEl.querySelectorAll('.press-year-label').forEach(l => {
    /** @type {HTMLElement} */ (l).style.transition = 'none'; /** @type {HTMLElement} */ (l).style.clipPath = 'inset(0 0 100% 0)';
  });
  // 時長預算：收在 dur 窗內（窗後 panel 會被 display:none 硬切）；§47 全同時＝無尾列 delay 要留
  exitRows(rows, PIECE);
}

// rows：只動畫視窗內的（scroller 視框 + 少量 buffer）；display:none（篩掉的）offsetParent=null 排除。root＝panel 或清單
function rowsInView(root) {
  const scroller = /** @type {HTMLElement|null} */ (root.querySelector('[id$="-scroll"]') || root.closest('[id$="-scroll"]'));
  const cut = scroller ? scroller.getBoundingClientRect().bottom + 20 : window.innerHeight;
  const out = /** @type {HTMLElement[]} */ ([]);
  // 列是 DOM 序＝由上往下：過了框底就不用再讀（awards 六百多列，切分頁每次都叫）
  for (const n of root.querySelectorAll('.award-record-item, .press-item, .album-panel-item, .files-item-card')) {
    const el = /** @type {HTMLElement} */ (n);
    if (el.offsetParent === null) continue;
    const r = el.getBoundingClientRect();
    if (r.top >= cut) break;
    if (r.bottom > 0) out.push(el);
  }
  return out;
}

// 清單列退場，全部同時（切分頁 playPanelBodyExit＋篩選／sort 的 filterWithExit 共用）。殘值由 clearRowExit 清
function exitRows(rows, ROW_DUR) {
  if (!rows.length) return;
  // §42 req3b（user「document 出場應跟進場反向、不是 clip path 帶過」）：files 卡退場改「進場鏡像」——
  //   進場＝封面滑入（slideCoverIn）＋三組文字沿貼身遮罩升起（revealFilesCards yPercent 100→0）；
  //   退場＝文字組沿進場那一邊滑出（被 clip-reveal-wrapper 裁）＋封面沿進場那一邊滑出。
  //   僅對已包遮罩（dataset.clipWrapped）的組做位移；未包（clipWipeItems 路徑揭的）退回整卡 clip 收合、不裸滑。
  //   其他三 panel 的列＝整列在自己的框內往進場那一邊滑出（clip-reveal；原 §38 clip 收合＋只沉 0.4rem＝看起來是擦除，user 2026-10-21）。
  //   2026-11-16 第一次進場改逐卡接力（好幾秒）＝切分頁時常有卡還沒出來：起點改「當下位置」；
  //   2026-11-21 起不分就位與否一律沿各自進場方向回去（data-text-y／data-slide-dir，user「出場跟進場對稱」）——排隊中的起點＝終點＝不動，不會先被拉出來再收
  const startT = new Map();
  const curT = (/** @type {HTMLElement} */ n) => { const t = getComputedStyle(n).transform; startT.set(n, t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)' ? COVER_REST : t); };
  const plans = rows.map(el => {
    if (el.classList.contains('files-item-card')) {
      const groups = /** @type {HTMLElement[]} */ ([
        el.querySelector('.files-item-titles-text'),
        el.querySelector('.files-item-subtitle-lines'),
        el.dataset.hideCatTag !== '1' ? el.querySelector('.files-item-subtitle-wrap') : null,
      ].filter(Boolean)).filter(g => /** @type {HTMLElement} */ (g).dataset.clipWrapped);
      if (groups.length) {
        const cover = /** @type {HTMLElement|null} */ (el.querySelector('.files-item-cover'));
        groups.forEach(curT);
        if (cover) curT(cover);
        return { el, groups, cover };
      }
    }
    return { el, groups: null, cover: null };
  });
  // 整列沉出的位移先量（navChipHidden 讀尺寸），下面寫起點／終點時不再讀＝讀寫分離。
  //   方向＝這列進場的那一邊（hideAwardItem 記的 data-lib-from；user 2026-11-21「出場跟進場對稱」）：底色＋文字整列一起回去；沒播過進場的＝往下
  const rowHid = new Map(plans.filter(p => !p.groups).map(p => [p.el, navChipHidden(p.el, p.el.dataset.libFrom === 'top' ? 'top' : 'bottom')]));
  // ⚠️明確起點 + reflow 提交：穩態 clipPath=''（computed none），`none → inset()` 不插值會 snap
  //   （user 2026-08-24 教訓）。先全部寫起點、一次 reflow、再全部寫終點（讀寫分離）。
  //   ⚠️文字組可能還掛著 revealFilesCards 的 gsap yPercent tween（外層 killTweensOf 蓋不到子元素）→ 先殺。
  plans.forEach(p => {
    if (p.groups) {
      if (typeof gsap !== 'undefined') gsap.killTweensOf(p.groups);
      p.groups.forEach(g => { g.style.transition = 'none'; g.style.transform = startT.get(g); });
      if (p.cover) { p.cover.style.transition = 'none'; p.cover.style.transform = startT.get(p.cover); }
    } else {
      p.el.style.transition = 'none'; p.el.style.clipPath = NAV_CHIP_SHOWN.clipPath; p.el.style.translate = NAV_CHIP_SHOWN.translate;
    }
  });
  void rows[0].offsetWidth;
  plans.forEach(p => {
    if (p.groups) {
      // 一律沿進場那一邊回去（data-text-y／data-slide-dir；user 2026-11-21「出場跟進場對稱」，原本已就位的＝往下／隨機）
      p.groups.forEach(g => { g.style.transition = `transform ${ROW_DUR}s ease-in`; g.style.transform = `translateY(${g.dataset.textY || 110}%)`; });
      if (p.cover) { p.cover.style.transition = `transform ${ROW_DUR}s ease-in`; p.cover.style.transform = p.cover.dataset.slideDir || pickCoverSlideDir(); }
    } else {
      const h = /** @type {{clipPath: string, translate: string}} */ (rowHid.get(p.el));
      p.el.style.transition = `clip-path ${ROW_DUR}s ease-in, translate ${ROW_DUR}s ease-in`;
      p.el.style.clipPath   = h.clipPath;
      p.el.style.translate  = h.translate;
    }
  });
}

// 清 exitRows 的殘值（列本體的 inline clip＋translate；§42 files 鏡像退場的殘值在子層——文字組／封面的 transform）
function clearRowExit(rows) {
  rows.forEach(el => {
    const r = /** @type {HTMLElement} */ (el);
    if (r.style.clipPath || r.style.translate) { r.style.transition = 'none'; r.style.clipPath = ''; r.style.translate = ''; }
    if (r.classList.contains('files-item-card')) {
      r.querySelectorAll('.files-item-titles-text, .files-item-subtitle-lines, .files-item-subtitle-wrap, .files-item-cover').forEach(g => {
        const h = /** @type {HTMLElement} */ (g);
        if (h.style.transform) { h.style.transition = 'none'; h.style.transform = ''; }
      });
    }
  });
}

// §38 req2：切分頁流程的標題 chip 改「直接消失」（原 playPanelTitleExit hero slide-out 只留給離頁 playExitAnimation 用）。
export function hidePanelTitleInstant(panelEl) {
  const title = /** @type {HTMLElement|null} */ (panelEl && panelEl.querySelector(':scope > .lib-panel-title'));
  if (!title) return;
  bumpTitleSeq(title);
  if (typeof gsap !== 'undefined') gsap.killTweensOf(title);
  title.style.transition = 'none';
  title.style.translate = '';
  title.style.clipPath = 'inset(0 0 100% 0)';
}

// 對 panel 內子元素設「隱藏」起點 clip-path，不觸發 transition（用於進場前預設）
function hidePanelChildren(panelEl) {
  if (!panelEl) return;
  const title = panelEl.querySelector(':scope > .lib-panel-title');
  const others = [...panelEl.querySelectorAll(':scope > :not(.lib-panel-title)')];
  const all = title ? [title, ...others] : others;
  all.forEach(el => {
    /** @type {HTMLElement} */ (el).style.transition = 'none';
    /** @type {HTMLElement} */ (el).style.clipPath   = 'inset(0 0 100% 0)';
    /** @type {HTMLElement} */ (el).style.translate  = '';   // §36：清 body exit 殘留位移
  });
}

// reveal=false：只切 display 不跑 wipe（library-card grayEl 進場前 pre-swap 用，避免 chip 提早 visible）
// instant=true：內容直接就位不跑 wipe（色塊 veil 掀開流程，見 playPanelReveal）
let _shownTab = '';
function showLibPanel(tab, { reveal = true, instant = false } = {}) {
  const switched = tab !== _shownTab;   // 同分頁重顯示（hash deep-link 等）不歸零
  _shownTab = tab;
  if (switched) closeToolsNow?.();      // 手機工具列：換分頁＝收起（user 2026-11-04）
  Object.entries(PANEL_MAP).forEach(([key, id]) => {
    // 直向／iPad：sort 鈕搬到卡上（main-modular.js）、不跟 panel 一起藏 → 只留當前分頁那顆
    const sortBtn = document.getElementById(`library-${key}-sort-btn`);
    if (sortBtn?.parentElement?.id === 'library-card-main') sortBtn.hidden = key !== tab;
    const el = document.getElementById(id);
    if (!el) return;
    if (key === tab) {
      el.style.display = 'flex';
      // 篩選歸零放在顯示後、reveal 前：清單回頂要有 layout，且 reveal 量的是歸零後的可見列（veil 還蓋著＝看不到中間態）
      if (switched && PANEL_RESETS[key]?.()) el.querySelector('[id$="-scroll"]')?.scrollTo(0, 0);
      const titleMq = el.querySelector('.lib-panel-title');
      if (titleMq) buildTitleMarquee(titleMq);  // 顯示後（可量字寬）建/重算頂部標題 marquee box
      if (reveal) {
        playPanelReveal(el, { instant });
      } else {
        // 預設隱藏，等之後 onTabSwitch / 手動 showPanel 再 reveal
        hidePanelChildren(el);
      }
      if (key === 'awards' && typeof _awardsMarqueeInit === 'function') requestAnimationFrame(_awardsMarqueeInit);
      if (key === 'awards' && typeof _awardsTickerStart === 'function') _awardsTickerStart();
      if (key === 'press'  && typeof _pressMarqueeInit === 'function') requestAnimationFrame(_pressMarqueeInit);
      if (key === 'files'  && typeof _filesMarqueeInit === 'function') requestAnimationFrame(_filesMarqueeInit);
      if (key === 'album'  && typeof _albumMarqueeInit === 'function') requestAnimationFrame(_albumMarqueeInit);
    } else {
      el.style.display = 'none';
      // 切走 awards → 重置 ref 手風琴，回來時不殘留展開態
      if (key === 'awards' && typeof _awardsResetAccordions === 'function') _awardsResetAccordions();
    }
  });
}

// ── 主要 export ───────────────────────────────────────────────────────────────

// ── 桌面 deep-link 首渲染閘（user 2026-09-11「色塊出來不是 clip reveal」）──────────────
// deep-link 進場時目標 panel 已 pre-swap 成可見（避免 awards 一閃），資料到手就 render＝幾百張卡的
// layout/paint（實測 433ms longtask）落在色塊 clip-reveal 動畫窗口正中 → 掉幀成「直接出現」。
// 解法：deep-link 場景四個 panel 的「首次」render 都等 entrance-done 才 commit（display:none 的其他
// panel render 本來就便宜、一併等只是順路）；進場收完才輪 panel 內容 wipe、再輪 handleHash 捲動＝
// user 要的「等 ready 再做 deep-link 動畫」。非 deep-link／手機不 arm ＝行為完全不變。
let _firstRenderGate = /** @type {Promise<void>|null} */ (null);
let _firstRenderRelease = /** @type {(() => void)|null} */ (null);
let _deferredRevealPending = false;
export function deferFirstRenderUntilEntrance() {
  if (_firstRenderGate) return;
  _firstRenderGate = new Promise(r => { _firstRenderRelease = r; });
  _deferredRevealPending = true;
  // 兜底：進場沒跑完（中途離頁等）也放行；render 全滅（CMS＋fallback 都失敗＝沒人呼叫 maybeReveal）
  // 時把可見 panel 的 chrome 揭出來，別讓灰卡永久空白
  setTimeout(() => {
    _releaseFirstRender();
    Object.values(PANEL_MAP).forEach(id => maybeRevealDeferredPanel(id));
  }, 8000);
}
function _releaseFirstRender() { if (_firstRenderRelease) { _firstRenderRelease(); _firstRenderRelease = null; } }
const firstLibRenderReady = () => _firstRenderGate || Promise.resolve();

// ── deep-link 對齊捲動期間暫停懶載封面（user 2026-09-11「deep-link run 起來很卡」）──────────
// 長距 rAF 捲動途中 IO 觸發的封面工作（renderPdfCover 主執行緒 render／圖片 decode＋--cover-ratio 重排）
// 跟逐幀捲動搶主執行緒＝掉幀。捲動窗口內 IO 命中的目標先擱置（unobserve＋記下），窗口過後 re-observe：
// 只有「仍在視窗附近」的才會再 fire＝捲過就算了的中途卡自然不載、順帶治網路佇列塞爆。
let _coverHoldUntil = 0;
let _heldCoverTargets = /** @type {{obs: IntersectionObserver, el: Element}[]} */ ([]);
let _heldReleaseTimer = /** @type {any} */ (null);
function holdLazyCovers(/** @type {number} */ ms) { _coverHoldUntil = Math.max(_coverHoldUntil, performance.now() + ms); }
function lazyCoversHeld() { return performance.now() < _coverHoldUntil; }
function deferCoverTarget(/** @type {IntersectionObserver} */ obs, /** @type {Element} */ el) {
  obs.unobserve(el);
  _heldCoverTargets.push({ obs, el });
  if (_heldReleaseTimer) return;
  const tick = () => {
    _heldReleaseTimer = null;
    if (lazyCoversHeld()) { _heldReleaseTimer = setTimeout(tick, Math.max(100, _coverHoldUntil - performance.now() + 100)); return; }
    _heldCoverTargets.forEach(({ obs: o, el: e }) => { try { o.observe(e); } catch (_) {} });
    _heldCoverTargets = [];
  };
  _heldReleaseTimer = setTimeout(tick, Math.max(100, _coverHoldUntil - performance.now() + 100));
}
// 閘 armed 且尚未放行＝entrance 那次 onTabSwitch 應先「不 reveal」（panel 還空、wipe 白播）；
// main-modular 據此傳 reveal:false，等 render commit 後由 maybeRevealDeferredPanel 補整組 clip-reveal
export function isFirstRenderDeferred() { return !!_firstRenderRelease; }
// 遞延首渲染 commit 完 → 對「當前可見」的目標 panel 補跑首開 reveal（chrome＋title＋rows 帶位移 clip-reveal，
// 與正常首開同一條 playPanelReveal 路徑）；其他 display:none panel 的首渲染不搶（等使用者切過去照常首開）
function maybeRevealDeferredPanel(panelId) {
  if (!_deferredRevealPending) return;
  const el = document.getElementById(panelId);
  if (!el || el.style.display === 'none') return;
  _deferredRevealPending = false;
  playPanelReveal(el);
}

// 襯線字（Bitter＋Noto Serif，library.css 標題用）只有 library 需要＝不進全站字型 link（每頁省 ~96KB 字型 CSS）。
// 硬重整由 library.html head 載；SPA 換頁 head 不換 → 進頁時補（同 ensure-flag-icons，已有就跳過）
const SERIF_FONTS_HREF = 'https://fonts.googleapis.com/css2?family=Bitter:ital,wght@0,400..600;1,400..600&family=Noto+Serif+TC:wght@400..600&family=Noto+Serif+JP:wght@400..600&family=Noto+Serif+SC:wght@400..600&display=swap';
function ensureSerifFonts() {
  if (document.querySelector(`link[href="${SERIF_FONTS_HREF}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = SERIF_FONTS_HREF;
  document.head.appendChild(link);
}

// 手機灰卡右上角工具鈕（user 2026-11-04）：年份／分類選項／search 列預設收起（library.css .lib-tools-open），點鈕展開、再點收起；
// 切分頁＝收起（showLibPanel 呼叫 closeToolsNow）。展開＝整片蓋在清單之上、不擠清單：年份欄負 margin（--lib-tools-h＝工具列
// 佔掉的清單高，展開前後量清單捲動框高差）吃回去；三列同一個位移＝一整片從卡底往上 clip-reveal（遮罩＝內容欄 overflow-y clip）。
// 收起＝同路滑回卡底才藏。連點以序號作廢上一輪的收尾
// 橫向手機（user 2026-11-05；11-06 改版）：鈕在灰卡左下角，分類／年份已搬進浮層 .lib-filter-pop（main-modular.js）＝一整塊從
// 卡右緣滑進來、寬＝內容寬、不滿版（遮罩 .lib-filter-mask，library.css 檔尾）；search／sort 在浮層外常駐。同一套開關，只是位移改橫向、不用量清單高
/** @type {(() => void) | null} */
let closeToolsNow = null;
function bindToolsToggle() {
  const card = document.getElementById('library-card-main');
  const btn = document.getElementById('lib-tools-btn');
  if (!card || !btn) return;
  const T = `translate var(--dur-medium) var(--ease-wipe)`;
  const land = SCCDHelpers.isLandscapePhone();
  let seq = 0;
  /** @type {HTMLElement[]} */
  let parts = [];
  // awards ticker：被工具列頂上去（library.css 負 margin 改掛它）＝從原位滑上 --lib-tools-h，跟工具列同拍
  /** @type {HTMLElement|null} */
  let ticker = null;
  let tickerH = 0;
  const slide = (/** @type {number} */ y, /** @type {boolean} */ anim) => {
    parts.forEach(el => { el.style.transition = anim ? T : 'none'; el.style.translate = land ? `${y}px 0` : `0 ${y}px`; });   // 橫向手機＝從卡右緣進（11-06）
    if (ticker) { ticker.style.transition = anim ? T : 'none'; ticker.style.translate = `0 ${y ? tickerH : 0}px`; }
  };
  const clear = () => [...parts, ticker].forEach(el => { if (el) { el.style.transition = ''; el.style.translate = ''; } });
  const slabH = () => land ? parts[0].getBoundingClientRect().width
    : parts[parts.length - 1].getBoundingClientRect().bottom - parts[0].getBoundingClientRect().top;
  // filter ↔ filter_active 換圖＝clip-reveal（user 2026-11-16，原本 CSS 看 aria-expanded 直接換）
  const icon = /** @type {HTMLElement} */ (btn.querySelector('.icon'));
  const iconClass = (/** @type {boolean} */ open) => `icon ${open ? 'icon-filter-active' : 'icon-filter'}`;
  const finish = () => {
    seq++;
    clear();
    card.classList.remove('lib-tools-open');
    card.style.removeProperty('--lib-tools-h');
    btn.setAttribute('aria-expanded', 'false');
  };
  // 換分頁收起：icon 這時正跟著舊分頁出場（toolsIconExit）＝直接換回、不播換圖
  closeToolsNow = () => {
    finish();
    if (typeof gsap !== 'undefined') { gsap.killTweensOf(icon); gsap.set(icon, { clearProps: 'transform' }); }
    icon.className = iconClass(false);
  };
  btn.addEventListener('click', () => {
    const open = !card.classList.contains('lib-tools-open');
    const my = ++seq;
    btn.setAttribute('aria-expanded', String(open));
    clipRevealIconSwap(icon, iconClass(open));
    if (open) {
      clear();
      const panel = [...card.querySelectorAll('[id^="lib-panel-"]')].find(p => /** @type {HTMLElement} */ (p).style.display !== 'none');
      const grid = panel?.querySelector(':scope > div[style*="grid"]');
      parts = /** @type {HTMLElement[]} */ (land ? [panel?.querySelector('.lib-filter-pop')].filter(Boolean) : [
        grid?.firstElementChild,                                                           // 年份欄
        panel?.querySelector('[id$="cat-filter"]'),                                        // 分類選項（files／album）
        panel?.querySelector('[style*="align-items: flex-end"][style*="display: flex"]'),  // search＋date 列
      ].filter(Boolean));
      const scroller = /** @type {HTMLElement|null} */ (panel?.querySelector('[id$="-scroll"]') || null);
      ticker = /** @type {HTMLElement|null} */ (!land && panel?.querySelector('#library-awards-ticker') || null);
      const h0 = scroller?.offsetHeight || 0;
      card.style.setProperty('--lib-tools-h', '0px');
      card.classList.add('lib-tools-open');
      tickerH = h0 - (scroller?.offsetHeight || 0);
      card.style.setProperty('--lib-tools-h', `${tickerH}px`);
      if (!parts.length || prefersReducedMotion()) return;
      slide(slabH(), false);
      requestAnimationFrame(() => requestAnimationFrame(() => { if (my === seq) slide(0, true); }));
      setTimeout(() => { if (my === seq) clear(); }, DUR.medium * 1000 + 100);
    } else {
      if (!parts.length || prefersReducedMotion()) { finish(); return; }
      slide(slabH(), true);
      setTimeout(() => { if (my === seq) finish(); }, DUR.medium * 1000 + 60);
    }
  });
}

/**
 * 初始化所有 library panels
 * @returns {{
 *   showPanel: (tab: string, opts?: { reveal?: boolean }) => void,
 *   onEntranceDone: () => void,
 *   handleHash: (unlock: () => void) => void
 * }}
 */
// 觸控的桌面排版（iPad 橫向）：自動捲的 title marquee 只讓「在畫面中」的列跑，且進視窗 0.7s 後（進場動畫播完）才開始
// （user 2026-11-11；library.css (hover: none) 段要 .mq-live 才給 animation）。列是 lazy 續建的 → MutationObserver 補掛
function bindTouchMarqueeGate() {
  if (!(SCCDHelpers.isDesktopLayout() && !SCCDHelpers.canHover()) || typeof IntersectionObserver === 'undefined') return;
  const timers = new WeakMap();
  const SEL = '.press-item, .files-item';
  const root = document.getElementById('page-content');
  if (!root) return;
  // 列有 content-visibility:auto 的瀏覽器：只盯「有畫」的列（一次十來列）。整份 792 列全掛著＝瀏覽器每畫一幀都要把每一列的
  // 位置算一遍（2026-11-12 量到每幀多 ~1ms，logo 讓主執行緒每幀都在畫）→ 列進渲染範圍才掛、被跳過就卸（mqCvState 通知）
  const io = new IntersectionObserver(entries => entries.forEach(e => {
    clearTimeout(timers.get(e.target));
    if (e.isIntersecting) timers.set(e.target, setTimeout(() => e.target.classList.add('mq-live'), 700));
    else e.target.classList.remove('mq-live');
  }));
  if ('oncontentvisibilityautostatechange' in root && typeof root.checkVisibility === 'function') {
    const watched = new Map();   // 列 → 它的 c-v 元素
    const off = (/** @type {Element} */ el) => { watched.delete(el); io.unobserve(el); clearTimeout(timers.get(el)); el.classList.remove('mq-live'); };
    _touchGate = {
      on: (host) => { const el = host.closest(SEL); if (el && !watched.has(el)) { watched.set(el, host); io.observe(el); } },
      off: (host) => { const el = host.closest(SEL); if (el) off(el); },
      // 跳捲時一批列只是短暫被判定要畫，之後不一定收得到「被跳過」的事件 → 每次巡的時候把沒在畫的卸掉，不然越掛越多
      prune: () => watched.forEach((host, el) => { if (!cvLive(host)) off(el); }),
    };
    registerPageCleanup(() => { io.disconnect(); _touchGate = null; });
    return;
  }
  root.querySelectorAll(SEL).forEach(el => io.observe(el));
  const mo = new MutationObserver(muts => muts.forEach(m => m.addedNodes.forEach(n => {
    if (!(n instanceof Element)) return;
    if (n.matches(SEL)) io.observe(n);
    n.querySelectorAll(SEL).forEach(el => io.observe(el));
  })));
  mo.observe(root, { childList: true, subtree: true });
  registerPageCleanup(() => { io.disconnect(); mo.disconnect(); });
}

export function initLibraryPanels() {
  bindToolsToggle();
  bindTouchMarqueeGate();
  // 離頁放掉各面板掛的 re-init hook（舊閉包抓著整份 DOM／records）；下次進頁各 init 重掛
  registerPageCleanup(() => { _awardsMarqueeInit = _awardsResetAccordions = _awardsRerender = _awardsTickerStart = _awardsRowRevealed = _pressMarqueeInit = _filesMarqueeInit = _albumMarqueeInit = null; });
  ensureSerifFonts();
  let _entranceDoneCb = null;
  let _entranceDoneFired = false;
  // 每次進頁重置渲染閘（上次殘留的 armed gate 不跨頁；main-modular 桌面 deep-link 分支會在同一個
  // 同步流程內重新 arm——init*Panel 的 render 都在 await fetch 之後，晚於 arm，順序安全）
  _firstRenderGate = null;
  _firstRenderRelease = null;
  _deferredRevealPending = false;
  // 懶載封面擱置窗口重置（跨頁殘留的 held 目標已隨 DOM swap 失效）
  _coverHoldUntil = 0;
  _heldCoverTargets = [];
  if (_heldReleaseTimer) { clearTimeout(_heldReleaseTimer); _heldReleaseTimer = null; }

  // Awards 需要在進場動畫完成後啟動 ticker，透過 registerEntranceDone 注入回呼。
  // ⚠️ initAwardsPanel 是 async：cb（ticker 動畫）在 await fetch+render 後才設。手機路徑（main-modular）
  // 會「同步」呼叫 onEntranceDone()（此時 cb 還沒設）→ 舊版手機 ticker 永不啟動。
  // 修：onEntranceDone 記 flag，cb 設好時若 flag 已亮就立刻補跑（桌面 cb 早已設好、行為不變）。
  initAwardsPanel(cb => { _entranceDoneCb = cb; if (_entranceDoneFired) cb(); });
  initPressPanel();
  initFilesPanel();
  initAlbumPanel();

  // 點開的列維持 active 底色到 viewer 收完（見 clearLibActive）
  document.addEventListener('sccd:lightbox-closed', clearLibActive);
  registerPageCleanup(() => document.removeEventListener('sccd:lightbox-closed', clearLibActive));

  // 預設所有 panel 內 chip + 內容隱藏（等 grayEl 進場揭露完 onTabSwitch 才 reveal）
  // 不做的話 awards (HTML 預設 display:flex) chip 會在 grayEl clip wipe 時被一起揭出半身
  Object.values(PANEL_MAP).forEach(id => {
    hidePanelChildren(document.getElementById(id));
  });

  // 轉向（跨矮橫向 gate）時重量所有 marquee：橫向 runMarqueeOverflow 把文字換成兩份 .marquee-copy，
  // 轉直向後 cell 換行顯示 → 兩份全露出＝「文字出現兩次」；applyMarqueeOverflow 自帶 reset（重跑先還原
  // 單份再依當前寬度重判），四個 _XMarqueeInit 都 idempotent → 直接全部重觸發即自癒。
  const gateMq = window.matchMedia(SCCDHelpers.LANDSCAPE_GATE);
  const onGateChange = () => requestAnimationFrame(() => {
    ['_awardsMarqueeInit', '_pressMarqueeInit', '_filesMarqueeInit', '_albumMarqueeInit']
      .forEach(k => { if (typeof window[k] === 'function') window[k](); });
  });
  gateMq.addEventListener('change', onGateChange);
  registerPageCleanup(() => gateMq.removeEventListener('change', onGateChange));
  // 拉視窗寬度：欄寬變了、is-overflow 還是舊寬的快照＝縮窗後被切的標題 hover 不捲（user 2026-10-04 album）→ 重量。
  // awards 有自己的 onMqResize（多輪重量），這裡只管其餘三個
  let mqResizeT = 0;
  const onMqResize = () => {
    clearTimeout(mqResizeT);
    mqResizeT = setTimeout(() => ['_pressMarqueeInit', '_filesMarqueeInit', '_albumMarqueeInit']
      .forEach(k => { if (typeof window[k] === 'function') window[k](); }), 150);
  };
  window.addEventListener('resize', onMqResize);
  registerPageCleanup(() => { clearTimeout(mqResizeT); window.removeEventListener('resize', onMqResize); });

  return {
    showPanel: showLibPanel,
    // library-card.js（桌面進場完）或 main-modular（手機）呼叫以觸發 ticker 動畫；只跑一次
    onEntranceDone: () => {
      if (_entranceDoneFired) return;
      _entranceDoneFired = true;
      _releaseFirstRender(); // deep-link 首渲染閘：進場收完 → 放行四 panel 首次 render
      if (typeof _entranceDoneCb === 'function') _entranceDoneCb();
    },
    handleHash: handleLibraryHash,
  };
}

/**
 * 從 URL hash 推測 deep-link 目標 panel（不等 panels 渲染完，純看 hash 前綴）。
 * 給 SPA 進場時 pre-swap library-card 的 grayEl tab 用 — 避免進場先顯示 awards、
 * 等 handleLibraryHash 才 switchPanel，視覺上 awards 一閃即逝。
 *
 * 前綴規則（與 panels.js 內 render 的 id 樣式對應）：
 *   #f-*      → files     (files.json id 加 `f-` 前綴)
 *   #album-*  → album     (album item.id 加 `album-` 前綴)
 *   #press-*  → press     (press.json id 本身就是 `press-N`)
 *   #a-*      → awards    (records.json id 為 `a-YYYY-NN`)
 *   #awards | #press | #files | #album → 對應 tab
 *   其他 / 空 → awards
 */
export function resolveInitialTabFromHash() {
  const hash = readTabHash('library');   // 分頁名已換回內部代號（網址列是 slug）；項目 hash 原樣
  if (!hash) return 'awards';
  if (Object.prototype.hasOwnProperty.call(PANEL_MAP, hash)) return hash;
  if (hash.startsWith('f-')) return 'files';
  if (hash.startsWith('album-')) return 'album';
  if (hash.startsWith('press-')) return 'press';
  if (hash.startsWith('a-')) return 'awards';
  return 'awards';
}

/**
 * hash 是不是「item 級 deep-link」（指向某清單項目：award `#a-*` / files `#f-*` / album `#album-*` / press `#press-*`），
 * 而非純 tab 名（#awards/#press/#files/#album）或空。
 * 給 refresh/直開/popstate 判斷要不要清掉 hash 回 default：只清 item 級導航，純 tab hash 是使用者瀏覽時
 * 持久化的分頁狀態（onTabSwitch replaceState 寫的）要保留。
 */
export function isItemDeepLinkHash() {
  const hash = readTabHash('library');
  if (!hash) return false;
  return !Object.prototype.hasOwnProperty.call(PANEL_MAP, hash);
}

/**
 * Hash-based deep link：處理 library.html#item-id 連結
 * 1. 從 hash 找對應的 DOM element（有 retry，因為 awards/album 是 async 載入）
 * 2. 判斷它屬於哪個 panel（awards/press/files/album）
 * 3. 切換 panel + 滾動 + 觸發一次該項目的 hover 效果
 * @param {() => void} unlock deep-link 呈現完的解鎖鑰匙（main-modular 換頁 init 時取好傳入；本函式等進場完才跑，不能在這裡才取）
 */
function handleLibraryHash(unlock) {
  const hash = readTabHash('library');
  if (!hash) return;

  // 純 tab 名稱（如 #awards / #press / #files / #album）→ 只切換 panel
  if (Object.prototype.hasOwnProperty.call(PANEL_MAP, hash)) {
    // 已經開著而且進場過（直接開 #分頁 的常態：色卡進場時就 show＋reveal 了）＝不再 reveal 一次，同下面項目 hash 的守門。
    // 再跑一次 playPanelReveal 會清掉「還在逐卡進場」的 documents 卡的隱藏態、接著整批重播＝第一次進場被打斷（2026-11-16）
    const p = document.getElementById(PANEL_MAP[hash]);
    if (!(p && p.style.display !== 'none' && p.dataset.libChromeShown)) showLibPanel(hash);
    return;
  }

  // Retry 找元素，最多等 3 秒（awards 需要 fetch + render，可能較慢）
  const startTime = Date.now();
  const MAX_WAIT = 3000;
  // user 2026-06-28：deep-link highlight 計時＝「捲動完成 + HIGHLIGHT_DELAY」(post-scroll)：
  //   - no-scroll（已對齊）：捲動完成＝立即 → HIGHLIGHT_DELAY 後 highlight = 0.4s。
  //   - 需捲：捲動「第一次停穩」(≈視覺捲完) 後 HIGHLIGHT_DELAY 才 highlight；album/files 後續補捲對齊不再拖 highlight。
  // SCROLL_DELAY＝等 panel 內容 clip-reveal 跑完才開始捲（user 2026-06-28 報「灰卡還沒揭露完就開始 item 對齊」）：
  //   handleHash 在 onEntranceDone 觸發，而 panel 內容 reveal（playPanelReveal：`[id^=lib-panel-] > *` 的
  //   CSS `transition: clip-path var(--dur-fast)`=0.3s）正好同一刻才起跑 → 不等的話捲動會疊在「內容還在 wipe 進場」時開始。
  //   等掉這段 reveal（0.3s + 雙 rAF 起步 + margin）再捲＝視覺上「卡片內容出齊 → 才對齊到目標」。
  //   ⚠️ clip-path 只遮罩不動 layout、awards 列高固定 → 不等也不會「對歪」，純粹是「太早開始捲」的觀感問題。
  //   async panel 還沒 render 到目標 → tryFindAndHandle 找不到仍每 100ms retry（最多 3s），不受此值影響正確性。
  // user 2026-06-28 拍板：兩個 delay 都統一 0.4s（highlight 原 0.6s 嫌久；scroll-wait 一併對齊同值）。
  const SCROLL_DELAY = 400;
  const HIGHLIGHT_DELAY = 400;

  function tryFindAndHandle() {
    // 分享網址的 uuid 已縮成前 8 碼（libShareUrl）→ 精確 getElementById 找不到時退回前綴比對；
    // 完整 uuid 舊連結仍走 getElementById 精確命中。hash 來自 URL（外部輸入）→ escape 引號/反斜線。
    const safeHash = hash.replace(/["\\]/g, '\\$&');
    const el = document.getElementById(hash) || document.querySelector(`[id^="${safeHash}"]`);
    if (!el) {
      if (Date.now() - startTime < MAX_WAIT) {
        setTimeout(tryFindAndHandle, 100);
      } else unlock();   // 等不到目標（id 對不上／資料失敗）＝不呈現 → 解除 deep-link 操作鎖
      return;
    }

    // 判斷 element 屬於哪個 panel
    const panelEl = el.closest('[id^="lib-panel-"]');
    if (!panelEl) { unlock(); return; }
    const tab = panelEl.id.replace('lib-panel-', '');

    // 遞延首渲染（deep-link 閘）時內容 reveal 比 entrance-done 晚起跑：等 reveal 忙碌窗收完才對齊捲動
    //（維持 2026-06-28「內容出齊才捲」語意；正常路徑 SCROLL_DELAY 已涵蓋、busy 多半已過＝零等待）
    const revealBusy = revealBusyRemaining();
    if (revealBusy > 60) { setTimeout(tryFindAndHandle, Math.min(1500, revealBusy + 50)); return; }

    // 只在目標 panel 還沒顯示時才切換 + reveal。
    // deep-link 常態：initialTab 由同一個 hash 推出 → 卡片進場 onTabSwitch 時就已 showLibPanel + reveal 過該 panel；
    // 若這裡再無條件 showLibPanel(tab)，playPanelReveal 會**重播一次 wipe 揭露** = user 看到的「像 refresh 一次再 scroll」。
    // 已顯示就跳過，直接讓內層清單平滑捲到該項目。
    if (panelEl.style.display === 'none') {
      showLibPanel(tab);
    }

    // 等 panel 顯示 + layout 完成後再 scroll + 觸發 hover
    requestAnimationFrame(() => {
      // A-4：deep-link 目標若是預藏的 files 卡，先揭（scroll-gate 兜底之外的保證，避免 smooth-scroll 途中還藏著）
      if (el.classList.contains('files-card-pending')) revealFilesCards([/** @type {HTMLElement} */ (el)]);
      // ⚠️ 只捲動該 panel 內層的 scroll 容器（id 以 `-scroll` 結尾：library-awards-scroll 等），
      //    **不要用 el.scrollIntoView**：library 頁 body 是 `overflow-hidden h-screen`，但 overflow-hidden
      //    只擋「使用者捲動」、擋不住「程式捲動」；scrollIntoView({block:'start'}) 會為了把元素對齊 viewport 頂端
      //    連 body 一起捲（獎項在置中卡片裡、離頂 ~300px）→ 整張卡片被頂到 header 後面（user 2026-06-04 回報「整體往上位移」）。
      //    改用內層 scroller 的 scrollBy（getBoundingClientRect 差值）只在容器內捲，body 完全不動。
      // 對齊點：把目標捲到 sticky 年份標題「底緣」之下，依 panel 決定要不要多塞 overlap（user 2026-06-09）：
      //   - awards（.year-block）：-4px 是實測對齊補償（label 取 firstElementChild、offsetHeight 比 sticky 覆蓋高 ~4px）；列已斑馬無 border。
      //   - files（.files-year-block，卡片無分隔綫）：標題與第一排的留白已搬進 sticky 標題 padding-bottom（見 library.css），
      //     故對齊標題底緣即可、不再 overlap → 第一排卡片自然不位移（之前固定 32px 比卡片自然位置高、害第一排被多捲）。
      //   - album（.album-year-block）：手機標題（p1）比桌面（p3）高、固定 32 會被蓋 ~2px → 取 max(32, 標題高)，
      //     桌面標題 ~31px 仍是 32 不變。
      //   - 其他（press/找不到）：維持原本固定 32px。
      // 年份標題高度一律動態量（font/padding 改了也準）。
      const scroller = /** @type {HTMLElement|null} */ (el.closest('[id$="-scroll"]'));
      if (scroller) {
        const computeMargin = () => {
          if (SCCDHelpers.isLandscapePhone()) return 0;   // 年份標題在列的左邊（library.css 檔尾）＝不蓋列、不用讓
          const yb = /** @type {HTMLElement|null} */ (el.closest('.year-block, .press-year-block, .files-year-block, .album-year-block'));
          let margin = 32;
          if (yb) {
            const isAwards = yb.classList.contains('year-block');
            const isAlbum = yb.classList.contains('album-year-block');
            const label = /** @type {HTMLElement|null} */ (isAwards ? yb.firstElementChild : yb.querySelector(':scope > .press-year-label'));
            if (label) {
              // 對齊年份標題底緣（label 自己的 padding-bottom 當 gap）。awards 與 album 各多收 4px 往上塞：
              //   - awards：-4 是「實測對齊補償」，不是為了蓋 border（border 2026-06-22 改斑馬時已移除）。awards 的
              //     label 取 .year-block firstElementChild、量到的 offsetHeight 比 sticky 實際覆蓋高 ~4px → 不減 4 會
              //     低 4px（user 2026-06-28 抓到「移除 -4 後 award deep-link 往下 4px」）。故 -4 必須保留。
              //   - album：item overflow:visible + 縮圖旋轉「飄出 row」，上一筆縮圖下緣 + label top:-1px 的 1px 縫
              //     會露出上面 item（user 2026-06-27 桌面 album deep-link）；4px 把它收進 label bg 後緣。
              // album 不用 Math.max(32, labelHeight)：桌面 p3 label ~23px < 32 → 強制 32 → item 比標題底多掉 ~9px
              //「太低」（user 2026-06-25 桌面 album）；改吃 labelHeight 後兩端貼齊。
              margin = Math.max(0, label.offsetHeight - (isAwards || isAlbum ? 4 : 0));
            }
          }
          return margin;
        };
        const target = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - computeMargin();
        // 已對齊（不需捲）：捲動完成＝立即 → 等 HIGHLIGHT_DELAY(0.4s) 才 highlight（user 2026-06-28：no-scroll 只等 0.4s）。
        if (Math.abs(target) <= 2) { setTimeout(runHighlight, HIGHLIGHT_DELAY); return; }
        // 一步到位（user 2026-09-11「過頭了再回到對齊點」）：原本 scrollBy(smooth) 的捲動量是起跑那刻一次算死的，
        // files/album 封面 lazy load 途中把上方內容高度改掉（--cover-ratio / applyRatio 晚到）→ 落點 stale，
        // 只能靠事後補捲拉回＝視覺「過頭再回」、補捲上限用完就停在沒對齊。改自製 rAF 捲動「每幀重算目標」
        // （activities「捲完當下重量」教訓的連續版）：層高途中怎麼變都收斂到正確對齊點，落地即對齊。
        const liveTarget = () =>
          scroller.scrollTop + el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - computeMargin();
        let highlightScheduled = false;
        const scheduleHighlight = () => { if (!highlightScheduled) { highlightScheduled = true; setTimeout(runHighlight, HIGHLIGHT_DELAY); } };
        // 使用者中途接手（滾輪/觸控/scrollbar 按下）→ 立即棄權不搶捲（native smooth 本會被打斷，補回同語意）
        let cancelled = false;
        const cancel = () => { cancelled = true; scheduleHighlight(); };
        ['wheel', 'touchstart', 'pointerdown'].forEach(t => scroller.addEventListener(t, cancel, { once: true, passive: true }));
        // ease-in-out：起步緩收尾緩（user 2026-09-11「不需要那麼急著到位」——原 ease-out 起步即全速）
        const easeInOut = (/** @type {number} */ t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
        // 瞬跳後專用 ease-out（quad，不像 cubic 那麼急）：瞬跳＝帶著速度進場，接 ease-in-out 會「跳完速度歸零再慢慢起步」
        // ＝閃一下再挪（user 2026-10-03「往下的時候有點突兀」）；接減速曲線＝看起來是一次快速滑行慢慢停下
        const easeOut = (/** @type {number} */ t) => 1 - (1 - t) * (1 - t);
        const animateAlign = (/** @type {number} */ dur, /** @type {(() => void)|null} */ onDone, ease = easeInOut) => {
          // t0＝第一個 rAF 才起算：瞬跳後首幀要渲染整段新區（常 >100ms），在呼叫當下起算＝首幀 p 已 0.2 直接跳一截
          let t0 = 0;
          let prevE = 0;
          // 逐幀讀 rect 會在「途中封面載入弄髒 layout」時逐幀強制 reflow＝rAF 捲動最大卡源
          //（user 2026-09-11「run 起來很卡」）：目標值改 ~120ms 才重量一次、尾段（p>0.9）逐幀精算保落點
          let cachedTarget = liveTarget();
          let lastMeasure = 0;
          const step = (/** @type {number} */ now) => {
            if (cancelled || !el.isConnected) return;
            if (!t0) t0 = lastMeasure = now;
            const p = dur <= 0 ? 1 : Math.min(1, (now - t0) / dur);
            if (p > 0.9 || now - lastMeasure > 120) { cachedTarget = liveTarget(); lastMeasure = now; }
            // 增量式：每幀走「剩餘距離 × 本幀 ease 增量佔剩餘比例」——目標途中變（上方 content-visibility 卡渲染後
            // 換真高、封面晚到）時差值攤到後續幀；舊式 from+(target-from)*ease(p) 會整段一幀吃掉＝途中跳 200px（user 2026-10-03）
            const e = ease(p);
            const cur = scroller.scrollTop;
            scroller.scrollTop = cur + (cachedTarget - cur) * (prevE >= 1 ? 1 : (e - prevE) / (1 - prevE));
            prevE = e;
            if (p < 1) requestAnimationFrame(step);
            else if (onDone) onDone();
          };
          requestAnimationFrame(step);
        };
        // 遠距不逐幀捲穿整表（user 2026-09-16「scroll 不 smooth＋ticker 整個卡住」）：平滑捲到第 N 列＝瀏覽器
        // 得逐幀重繪沿途幾百列（清單未視口化），主緒被 paint 灌爆、連合成層的 ticker 也被餓死。改「先瞬跳到離
        // 目標約一屏、只平滑捲最後一屏」：瞬跳 scrollTop 只重繪落點那一屏（中間列一次都不畫），最後一屏才平滑
        // 滑入＝看得到滑入定位、但主緒工作恆定＝一屏量、與目標多深無關。reduced-motion 直接 snap。
        let jumped = false;
        if (!prefersReducedMotion()) {
          const finalTop = liveTarget();
          const dir = Math.sign(finalTop - scroller.scrollTop) || 1;
          // 平滑段 0.85→1.5 屏（user 2026-10-03 嫌突兀：滑行段太短＝瞬跳太顯眼）；1.5 屏重繪量仍恆定、不回到逐幀捲穿整表
          const nearGap = Math.max(1, scroller.clientHeight * 1.5);
          if (Math.abs(finalTop - scroller.scrollTop) > nearGap * 1.5) {
            jumped = true;
            scroller.scrollTop = Math.max(0, finalTop - dir * nearGap);  // 瞬跳到離目標 1.5 屏（只此段重繪）
          }
        }
        // 時長吃「瞬跳後的剩餘距離」（≈1.5 屏），非目標總深度 → 恆定 ~0.6s 平滑滑入（原 ≤350ms 太短、看不出 ease）。
        const remain = Math.abs(liveTarget() - scroller.scrollTop);
        const mainDur = prefersReducedMotion() ? 0 : Math.min(700, 300 + remain * 0.3);
        holdLazyCovers(mainDur + 1200);   // 捲動＋落地緩衝窗口內暫停 IO 封面工作（見 deferCoverTarget）
        holdPdfCoverRaster(mainDur + 100); // pdf.js 主執行緒 raster 只擋捲動本體——落地即續渲（block eager 封面落地就出）
        animateAlign(mainDur, () => {
          scheduleHighlight(); // 視覺捲完即排程 highlight（2026-06-28 決策不變：兜底補捲不拖 highlight）
          // 落地「之後」才載完的圖仍可能推走目標（機率低）→ 盯 3s，跑掉就小幅補齊（原補捲的兜底角色）
          let ticks = 0;
          let aligning = false;
          const settleTimer = setInterval(() => {
            if (cancelled || !el.isConnected || ++ticks > 20) { clearInterval(settleTimer); return; }
            if (aligning) return;
            const err = liveTarget() - scroller.scrollTop;
            if (Math.abs(err) <= 2) return;
            aligning = true;
            holdLazyCovers(500);  // 補捲期間同樣擱置封面 IO
            animateAlign(250, () => { aligning = false; });
          }, 150);
        }, jumped ? easeOut : easeInOut);
      } else {
        // 理論上四個 panel 都有內層 scroller；萬一沒有，退回 nearest（不對齊頂端 → 不會大幅捲 body）
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        setTimeout(runHighlight, HIGHLIGHT_DELAY);
      }

      // 觸發一次該項目的 highlight（1s，user 2026-06-12 比照 activities deep-link）：
      // - 桌面：只 dispatch mouseenter（原生 hover listener = 唯一顏色來源）。inline 不另套色——
      //   listener 自己會隨機抽色，inline 再抽一套會雙色（ring A + 底色 B，user 2026-06-13）
      // - 手機：hover listener 沒綁（tap 不該變色的設計）、dispatch 沒人接 → inline 套色替代：
      //   四 panel 統一「整列 accent 底色」單層（2026-09-11 user：hover/highlight 一律一層，撤 ring——見 runHighlight 內註）
      // - is-hovered class + mouseenter/leave 兩邊照舊 dispatch：桌面的 CSS :hover 樣式與 JS listener
      //   （files 封面轉正等）仍吃得到
      function runHighlight() {
        // 桌面：hover listener 已綁（awards 文字變色 / bindListItemHover 底色+overlay），只 dispatch
        // mouseenter 讓原生 hover 當「唯一」顏色來源——inline 再疊一套會跟 listener 各自隨機抽色，
        // 變成 ring 一色、底色一色的雙色（user 2026-06-13 桌面 deep-link 看到雙重顏色）。
        // 手機：listener 都沒綁（<768 不綁），dispatch 沒人接 → 維持 inline 單色那套。
        // ⚠️ 判準必須跟 hover 綁定 gate（bindListItemHover 等處的 >=768 && !isShortLandscape）一致：
        // 橫向手機寬 ≥768 但 listener 沒綁，只看寬度會 dispatch 給沒人接＝無 highlight（user 2026-07-10）。
        const desktopHover = SCCDHelpers.isDesktopLayout();
        const prevTransition = el.style.transition;
        if (!desktopHover && !el.dataset.coverPending) {
          // 四 panel 統一整列 accent 底色「單層」（2026-09-11 user：hover/highlight 都一層——撤 press/files/album
          // 的 4px box-shadow ring）：ring 畫在 box 外＝視覺第二層；且 mode3 翻色只攔 background 不攔 box-shadow
          // → 黑白底＋RGB 圈失配穿幫。當年 ring 是「縮圖蓋滿看不到底色」的保險，現 zebra 滿版底色恆可見、不需要。
          // mode-color 由 color.css .has-inline-bg 規則翻色，不必分支。
          // coverPending（files 封面未 ready）不上色＝同 hover 閘（accent 疊空封面裸色塊）；dim class 照掛。
          el.style.transition = 'background var(--dur-fast)';
          SCCDHelpers.setInlineBg(el, SCCDHelpers.getRandomAccentColor());
        }
        el.classList.add('is-hovered');   // 其餘列不再 dim（user 2026-10-02 撤 deep-link 落地 dim；hover dim 10-01 已撤）
        el.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        setTimeout(() => {
          if (!desktopHover) SCCDHelpers.setInlineBg(el, '');
          el.classList.remove('is-hovered');
          el.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
          unlock();   // highlight 收尾＝deep-link 呈現完成 → 解除操作鎖
          // transition 等淡出跑完才還原（0.3s），避免殘留 inline transition 干擾之後的 hover
          setTimeout(() => { el.style.transition = prevTransition; SCCDHelpers.syncInlineBg(el); }, 350);
        }, 1000);
      }
    });
  }

  setTimeout(tryFindAndHandle, SCROLL_DELAY);
}
