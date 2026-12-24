import { DUR, EASE } from '../ui/motion.js';
import { navChipHidden, navChipTween, navChipDur, pickNavDir, NAV_CHIP_SHOWN } from '../ui/scroll-animate.js';
import { prefersReducedMotion } from '../ui/reduce-motion.js';
/**
 * Lightbox Shell（共用 utility）
 * 提供所有全螢幕 lightbox/modal 統一的 enter/exit 行為：
 *   - body.lightbox-open class + overflow:hidden
 *   - header mode／menu 鈕：一律不收——lightbox／PDF／share／桌面色卡留在原位、壓在 overlay 下（user 2026-11-16）；手機 slide-in 的 mode 鈕被 panel 蓋過去（2026-11-19，見 coverModeBtn）
 *   - 把 logo <a> portal 出 header 到 #site-header 頂層、z=10000 浮在 overlay z-[9999] 上；header 本體（含 bars）
 *     留在原 z 沉在 overlay 底下（user 2026-09-08，見 portalLogoAboveOverlay）
 *
 * **原則：lightbox 不 mutate 底下 page 渲染**
 *   - 不染 html bg / 不碰 body bg / 不 toggle scrollbar-gutter（會讓 page/header 抖 10px）
 *   - 2026-05-17 後 custom JS scrollbar 不再有 gutter，gutter 一致性顧慮已消除
 *
 * **header 區域處理**：
 *   - lightbox `fixed inset-0` 從 top:0 蓋滿 viewport（含 header 區）
 *   - header bars 沉在 overlay 底下（跟頁面一起被 dim 蓋暗）、只有 portal 出來的 logo z=10000 浮在上
 *   - 容器加 inline `padding-top: 1.5rem` 把內部 flex 子元素（image / canvas / thumbs）下推一點，避免貼到浮在上方的 logo / X；數值對齊內部 main `py-xl`(3rem) + thumbs `py-md`(1.5rem) → 上方 gap ≈ poster 到 thumbnail gap 都 4.5rem 對稱；X 按鈕 absolute 相對 padding box top edge → padding 不影響 X 位置
 *   - （舊版曾把 lightbox top 偏移 header-height 露出 page bg，2026-05-17 移除：mode-color 下 page bg 跟 lightbox 黑底色差太大、使用者覺得「沒蓋到 header」）
 *
 * 視覺規範（與 activities-lightbox 對齊）：
 *   - lightbox 容器：`fixed inset-0 z-[9999]`
 *   - bg-black/90：讓底下 page 微透
 */

export function getHeaderTargets() {
  const header = document.querySelector('#site-header header');
  if (!header) return [];
  // 桌面 (≥1200)：抓桌面 md:flex 內的 [data-bar]＝mode／menu 兩顆（hidden md:flex 區，手機 display:none 抓不到）
  // 手機 (<768)、平板 (768–1199) 與矮橫向（皆換手機 header，gate 同 navigation.css/landscape.css）：
  // 抓手機 .grid-12 區內的 .mobile-header-btn 兩顆（mode-btn-mobile + menu-btn 外殼），logo 不收——
  // 不加 gate 時走桌面分支去收 display:none 的桌面 bars，手機 mode/menu 鈕在 slide-in/lightbox 上沒人收。
  const isMobile = SCCDHelpers.usesMobileHeader();
  if (isMobile) {
    return /** @type {HTMLElement[]} */ (
      Array.from(header.querySelectorAll(':scope > .site-container > .grid-12 .mobile-header-btn'))
    );
  }
  // 後代（非直接子）選擇器：容忍 footer-near 收起把每個 bar 包一層 .header-bar-clip 遮罩（header.js）
  //（#mode-btn 本身就是 [data-bar="mode"]，別再另外補抓＝同一顆進陣列兩次）
  const row = header.querySelector(':scope > .site-container > .md\\:flex');
  if (!row) return [];
  return /** @type {HTMLElement[]} */ ([...row.querySelectorAll('[data-bar]')]);
}

// header bars 放回原位：走 header.js footerShowBars 的 clip-reveal（經 window hook 委派避免與 header.js 循環 import）。
// ⚠️ footerShowBars 內部自取 getHeaderTargets() 當 bars，故 targets 必須就是 header bars。手機用 DUR.fast、桌面用傳入 duration。
// 收的那半（animateHeaderHide）2026-11-19 拿掉：最後一個會收鈕的手機 slide-in 改成 panel 直接蓋過去（見 coverModeBtn）
export function animateHeaderShow(targets, { duration = DUR.slow, ease = EASE.enterSoft } = {}) {
  if (typeof gsap === 'undefined' || !targets.length || typeof window.__sccdShowHeaderBars !== 'function') return;
  const mobileBtns = targets.every(t => t?.classList?.contains('mobile-header-btn'));
  window.__sccdShowHeaderBars({ duration: mobileBtns ? DUR.fast : duration, ease });
}

// 多個 lightbox 同時/連續開關時保持 body state 一致
let openCount = 0;
// 開啟 overlay 期間被搬到 #site-header 頂層的 logo <a>（見 portalLogoAboveOverlay）；null＝未搬
let portaledLogos = null;
// 無障礙：記住開啟 lightbox 前的焦點元素，關閉時還原（WCAG 2.4.3 焦點順序）
let savedFocusEl = null;
// 底層 scroll freeze 的解除函式（見 installScrollLock）
let scrollLockCleanup = null;

// overlay 容器 z-[9999]。**只把 logo 浮到 overlay 之上，header 本體（含 bars）留在原 z-50 沉在 overlay 底下**
// → bars 在 overlay 底下收起（clip-reveal 被 dim 蓋住），不再亮白疊在 overlay 上（user 2026-09-08，翻掉舊
//   raiseHeaderZ 把整條 header 拉到 10000 蓋 overlay 的做法——那會讓 bars 收起時亮白閃現）。
// 做法：把「當前顯示中的 logo <a>」搬出 fixed header（脫離其 stacking context）到 #site-header（static＝root
//   stacking context），fixed 釘回原視覺位置、z 高過 overlay。idle-standby overlay 同 z 10000、後插入 body＝蓋過它（待機不顯示 logo）。
const LOGO_Z_ABOVE_OVERLAY = 10000;

// 點 portal 到 overlay 之上的 logo＝關閉當前 slide-in/lightbox：補發一個 Escape keydown，沿用各 modal 既有的
// document Esc 關閉邏輯（含 activities-lightbox 在 share 開啟時讓位＝堆疊時只關最上層）。不自建 close registry：
// Esc 是每個 consumer 都已實作、且已內建堆疊紀律的關閉入口（user 2026-09-11 要 logo 可關閉 panel）。
function onPortaledLogoClick(e) {
  e.preventDefault();
  // ⚠️ 必須 stopPropagation：下面 dispatch Escape 會「同步」關閉當前 panel → exitLightboxMode 同步還原 logo href
  //    ＋移除 body.lightbox-open。若不擋，這個 click 隨後冒泡到 router（document 級 handler），此時 logo 已有 href
  //    ＋lightbox-open guard 已失效 → router 誤判成正常導航、跳回首頁（user 2026-09-11 實測）。擋掉冒泡即只關 panel。
  e.stopPropagation();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
}

// closeOnClick=false（keepHeader）：仍搬到 overlay 之上（否則點擊落在 overlay），但不攔點擊＝照常是回首頁的連結
function portalLogoAboveOverlay(closeOnClick = true) {
  const siteHeader = document.getElementById('site-header');
  if (!siteHeader || portaledLogos) return;
  // 只搬顯示中的 logo（桌面 #header-logo 或手機 #header-logo-mobile / SCCD anchor）：display:none 的 getClientRects() 空
  const anchors = /** @type {HTMLElement[]} */ ([
    document.querySelector('#header-logo')?.closest('a'),
    document.querySelector('#header-logo-mobile')?.closest('a'),
    document.getElementById('header-logo-mobile-sccd'),
  ].filter(Boolean).filter((a) => a.getClientRects().length > 0));
  portaledLogos = anchors.map((a) => {
    const rect = a.getBoundingClientRect();
    const saved = { el: a, parent: a.parentNode, next: a.nextSibling, cssText: a.style.cssText };
    // fixed 釘回目前視覺位置（overlay 期間頁面 scroll 凍結、fixed header 不動 → rect 不會失效）
    a.style.position = 'fixed';
    a.style.top = `${rect.top}px`;
    a.style.left = `${rect.left}px`;
    a.style.margin = '0';
    a.style.zIndex = String(LOGO_Z_ABOVE_OVERLAY);
    // #site-header 開 pe:none（navigation.css 134）會繼承給搬進來的 logo → 補回 auto，讓 logo 接住點擊。
    a.style.pointerEvents = 'auto';
    // 點 logo = 關閉當前 panel（onPortaledLogoClick）；href 已被 disableLogoLinks 拔掉（無導航/無 tooltip），
    // 故自製 pointer 游標改掛 .cursor-pointer class（cursor.css `body .cursor-pointer`）補回。
    a.classList.add('cursor-pointer');
    if (closeOnClick) a.addEventListener('click', onPortaledLogoClick);
    siteHeader.appendChild(a);
    return saved;
  });
}

function restoreLogoDown() {
  if (!portaledLogos) return;
  portaledLogos.forEach(({ el, parent, next, cssText }) => {
    el.removeEventListener('click', onPortaledLogoClick);
    el.classList.remove('cursor-pointer');
    el.style.cssText = cssText;   // 還原 inline（清掉 fixed/top/left/z/pe）→ 回 Tailwind class 原位
    if (parent) parent.insertBefore(el, next);
  });
  portaledLogos = null;
}

// modal 開著時把 logo 的 href 拔掉：① 不導航（點 logo 改走 onPortaledLogoClick 關 panel、不是換頁）
// ② 無瀏覽器連結預覽 tooltip。pointer 游標由 portalLogoAboveOverlay 掛的 .cursor-pointer 提供（不再靠 href）。
// （2026-06-07 原意＝logo 完全惰性；2026-09-11 user 改要 logo 可關 panel＝改掛 click + pointer，href 仍拔）
// router.js 另有 header 連結 guard 兜底（href null 時 early return，不會誤導航）。
let savedLogoHrefs = null;
function getLogoLinks() {
  return [
    document.querySelector('#header-logo')?.closest('a'),
    document.querySelector('#header-logo-mobile')?.closest('a'),
    document.getElementById('header-logo-mobile-sccd'),
  ].filter(Boolean);
}
function disableLogoLinks() {
  savedLogoHrefs = getLogoLinks().map(a => {
    const href = a.getAttribute('href');
    if (href !== null) a.removeAttribute('href');
    return [a, href];
  });
}
function restoreLogoLinks() {
  if (!savedLogoHrefs) return;
  savedLogoHrefs.forEach(([a, href]) => { if (href !== null) a.setAttribute('href', href); });
  savedLogoHrefs = null;
}

// 找全螢幕 lightbox modal：選 `fixed inset-0 z-[9999]` 三件套（activities, library-viewer, pdf-viewer 等）
// 排除 slide-in（z-[150]）— slide-in 本來就要蓋 header 區，做 dim overlay 效果
function getLightboxModals() {
  return /** @type {HTMLElement[]} */ (
    Array.from(document.querySelectorAll('.fixed.inset-0[class*="z-[9999]"]'))
  );
}

const savedPaddingTopMap = new WeakMap();

function padLightboxTops() {
  // 加 padding-top: 1.5rem，把內部 flex 子元素（main image / canvas / thumbs）稍微下推
  // 避免貼到浮在上方的 logo / X
  // 數值選 1.5rem 對齊「上方 gap = 1.5rem (shell) + 3rem (main py-xl) = 4.5rem」與
  // 「poster 到 thumbnail gap = 3rem (main py-xl) + 1.5rem (thumbs py-md) = 4.5rem」對稱
  // 之前用 var(--header-height, 80px) ≈ 5rem 太大，user 反映「内容會太接近 header 有壓迫感」
  // 之後又反映「再大一點，頂部 gap 跟 thumbnail-to-poster gap 差不多高」→ 降到 1.5rem 達成對稱
  // X 按鈕是 absolute（相對 padding box top edge）→ 不被 padding 影響，仍貼 viewport 頂
  getLightboxModals().forEach(el => {
    if (!savedPaddingTopMap.has(el)) savedPaddingTopMap.set(el, el.style.paddingTop || '');
    el.style.paddingTop = '1.5rem';
  });
}

function restoreLightboxTops() {
  getLightboxModals().forEach(el => {
    if (savedPaddingTopMap.has(el)) {
      el.style.paddingTop = savedPaddingTopMap.get(el) || '';
      savedPaddingTopMap.delete(el);
    }
  });
}

// ── 底層 scroll freeze：擋捲動「輸入」而非鎖 overflow ──────────────────────────────
// 為什麼不用 html overflow:hidden 來 freeze（前兩版的做法，已棄）：
//   對 <html> 設任何 overflow（hidden / 兩軸 hidden）都會讓它變成自身 scroll container，
//   頁內 position:sticky 元素（faculty filter rail / courses 三組 sticky bar）失去「viewport 當
//   scrollport」的依據 → 開啟瞬間整批 un-stick 跳掉（實測 barTop 200→-300，捲到一半開特別明顯，
//   courses panel 只佔 40% 露出左側 60% 更刺眼）。scroll 位置其實有保住，跳的是 sticky。
// 改法：完全不碰 overflow / 不動 layout，純擋「捲動輸入」——
//   wheel / touchmove / 捲動鍵 在底層一律 preventDefault；但 target 在 modal panel 的可捲區
//   （overflow-y:auto 且還沒到邊）就放行 → panel 內文照常可捲。
//   零 layout 變動 → sticky 原封不動、也不跳頂部。站上原生 scrollbar 已被 custom-scrollbar 隱藏
//   （slide-in 時 thumb 也 display:none）→ 無 scrollbar-drag 漏洞，wheel/touch/鍵即全部捲動來源。

// el 在 axis('x'/'y') 方向、往 dir(<0 起點側 / >0 終點側 / 0 不論)還能不能捲
function canScroll(el, axis, dir) {
  const s = getComputedStyle(el);
  if (axis === 'y') {
    if (!/(auto|scroll)/.test(s.overflowY) || el.scrollHeight <= el.clientHeight + 1) return false;
    const atStart = el.scrollTop <= 0;
    const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
    return !((dir < 0 && atStart) || (dir > 0 && atEnd));
  }
  if (!/(auto|scroll)/.test(s.overflowX) || el.scrollWidth <= el.clientWidth + 1) return false;
  const atStart = el.scrollLeft <= 0;
  const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
  return !((dir < 0 && atStart) || (dir > 0 && atEnd));
}

// target 往上是否有「該 axis/dir 還能捲」的祖先（到 body 為止）——有的話該捲動歸 modal 內容，不擋
export function hasScrollableAncestor(target, axis, dir) {
  let el = target instanceof Element ? target : null;
  while (el && el !== document.body && el !== document.documentElement) {
    if (canScroll(el, axis, dir)) return true;
    el = el.parentElement;
  }
  return false;
}

const SCROLL_KEYS = new Set([' ', 'Spacebar', 'PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown']);

function installScrollLock() {
  // ⚠️ 這兩個 handler 是 non-passive：compositor 每個 cancelable 事件都要等 main thread 跑完才能捲。
  // hasScrollableAncestor 逐層 getComputedStyle + scrollTop 讀取會強制同步 style/layout，捲動中每事件都跑
  // = 捲動 janky、panel 內 pinned sticky（faculty profile / section title）視覺抖動（user 2026-07-09）。
  // 修：!cancelable 直接 return——捲動一旦開始，瀏覽器送的後續 wheel/touchmove 都是 non-cancelable
  // （preventDefault 本來就是 no-op），跳過 = 行為完全相同、捲動期間 main thread 零工作。
  const onWheel = (e) => {
    if (!e.cancelable) return;
    // 以主要捲動軸判斷（橫向 thumb 列也算可捲 → 不誤擋 lightbox 內捲動）；找不到可捲祖先才擋底層
    const axis = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? 'x' : 'y';
    const dir = axis === 'x' ? Math.sign(e.deltaX) : Math.sign(e.deltaY);
    if (!hasScrollableAncestor(e.target, axis, dir)) e.preventDefault();
  };
  let touchStartY = 0;
  const onTouchStart = (e) => { if (e.touches && e.touches[0]) touchStartY = e.touches[0].clientY; };
  const onTouchMove = (e) => {
    if (!e.cancelable) return;
    const y = e.touches && e.touches[0] ? e.touches[0].clientY : touchStartY;
    // 手指上滑（startY > y）= 內容往下捲 dir>0；下滑反之。用真實方向判斷 → panel 捲到邊界時不會 chain 到底層
    const dir = touchStartY - y >= 0 ? 1 : -1;
    if (!hasScrollableAncestor(e.target, 'y', dir)) e.preventDefault();
  };
  const onKeydown = (e) => {
    if (!SCROLL_KEYS.has(e.key)) return;
    const t = /** @type {HTMLElement} */ (e.target);
    const tag = t && t.tagName ? t.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) return;
    const up = e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home';
    if (!hasScrollableAncestor(t, 'y', up ? -1 : 1)) e.preventDefault();
  };
  window.addEventListener('wheel', onWheel, { passive: false, capture: true });
  window.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
  window.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
  window.addEventListener('keydown', onKeydown, { capture: true });
  return () => {
    window.removeEventListener('wheel', onWheel, { capture: true });
    window.removeEventListener('touchstart', onTouchStart, { capture: true });
    window.removeEventListener('touchmove', onTouchMove, { capture: true });
    window.removeEventListener('keydown', onKeydown, { capture: true });
  };
}

// slide-in（faculty / courses，容器 z-[9999]）與全螢幕 lightbox（activities / library / share，z-[9999]）
// 共用同一套行為：① freeze 底層捲動 ② 凍結在當下畫面、不跳頂部、頁內 sticky 不動 ③ 關閉還原。統一不分流。
// （footer 也是 z-9999，slide-in 開啟時靠 css/layout/footer.css 的 html.has-slide-in .footer-shell{z-index:40} 讓位。）
// keepHeader（faculty 桌面色卡不 dim，user 2026-10-20）：logo 連結不拔＝點 logo 照常回首頁（卡片的收場由 caller 掛 page exit）
// menuBack（手機 slide-in，user 2026-11-04）：menu 鈕不收、換成返回箭頭，點了呼叫 menuBack 關閉；exit 時換回漢堡。
//   panel 從鈕下方滑入＝navigation.css html.has-slide-in 把 header 抬過 slide-in
// header mode／menu 鈕一律不收：lightbox／PDF viewer／share／桌面色卡留在原位（user 2026-11-16「不需要消失，保持在畫面上即可」）＝
// 在 overlay 下面（同 z、DOM 在前）、跟頁面一起被蓋暗、點不到；右下 footer 鈕與 mode3 鉛筆同理（footer.css／mode-color-panel.css）。
// 手機 slide-in 的 mode 鈕也不收、讓 panel 蓋過去（coverModeBtn）
let slideInOpen = false;   // 這次開的是手機 slide-in（有 menuBack）

// 手機 slide-in：mode 鈕不進出場，panel 直接蓋過去（user 2026-11-19「只要被遮蓋即可」；11-04～11-18 是上滑收起）。
// header 這時整條抬在 panel 上（返回鍵、logo 要浮著，navigation.css）＝裡面的鈕壓不到 panel 下 → 本體藏起來，
// 在 header 外（#site-header＝root stacking context）同位置放一顆複本、z 壓在 slide-in 容器（9999）下；panel 收完換回本體。
// 複本只擺樣子；本體留在 header 裡＝別處對它的操作照舊。
// ponytail: 複本抄開卡當下的 inline 樣式——mode 鈕換 icon 那 0.4s 內開卡會帶到凍住的舊色；真遇到再改成先等換完
/** @type {{ btn: HTMLElement, clone: HTMLElement } | null} */
let modeBtnStandIn = null;
function coverModeBtn() {
  const btn = document.getElementById('mode-btn-mobile');
  const host = document.getElementById('site-header');
  if (modeBtnStandIn || !btn || !host || !btn.getClientRects().length) return;
  // 位置看遮罩（header.js ensureBarMask 包的那層＝鈕的原位）：鈕本身可能正被 GSAP 平移
  const home = btn.parentElement?.classList.contains('header-bar-clip') ? btn.parentElement : btn;
  const r = home.getBoundingClientRect();
  const clone = /** @type {HTMLElement} */ (btn.cloneNode(true));
  clone.removeAttribute('id');
  clone.setAttribute('aria-hidden', 'true');
  clone.inert = true;
  clone.style.transform = '';   // 抄來的 GSAP 平移清掉 → 回樣式表的 rotate(var(--hdr-rot))
  Object.assign(clone.style, {
    position: 'fixed', margin: '0', zIndex: '9998', pointerEvents: 'none', transition: 'none',
    left: `${r.left + r.width / 2 - btn.offsetWidth / 2}px`,
    top: `${r.top + r.height / 2 - btn.offsetHeight / 2}px`,
  });
  host.appendChild(clone);
  btn.style.visibility = 'hidden';
  modeBtnStandIn = { btn, clone };
}
function uncoverModeBtn() {
  if (!modeBtnStandIn) return;
  modeBtnStandIn.btn.style.visibility = '';
  modeBtnStandIn.clone.remove();
  modeBtnStandIn = null;
}

// ── 焦點鎖在浮動視窗裡（無障礙標章退件 2026-12-23：視窗沒關之前，Tab 不能跑到後面的頁面）──
// 每個 enter 帶自己的視窗根元素（trap），疊著開（PDF 上再開分享）＝後開的那個說了算；exit 依序退。
// Tab 一律自己接手排下一個（不交給瀏覽器照 DOM 順序走）：手機 slide-in 的返回鍵是 header 的 menu 鈕、不在視窗裡，
// 照 DOM 順序會先經過整頁才回得來。iframe（YouTube）裡面的 Tab 收不到，出來後下一下 Tab 會被拉回視窗
/** @type {(HTMLElement | null)[]} */
const trapStack = [];
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, iframe, video[controls], [tabindex]:not([tabindex="-1"])';
function trapTargets() {
  const top = trapStack[trapStack.length - 1];
  if (!top) return [];
  /** @type {Element[]} */
  const roots = slideInOpen ? [...document.querySelectorAll('.mobile-menu-btn'), top] : [top];
  return /** @type {HTMLElement[]} */ (roots.flatMap(r => (r.matches(FOCUSABLE) ? [r] : [...r.querySelectorAll(FOCUSABLE)])))
    .filter(el => !el.closest('[inert]') && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
}
function onTrapKeydown(/** @type {KeyboardEvent} */ e) {
  const top = trapStack[trapStack.length - 1];
  if (e.key !== 'Tab' || !top) return;
  e.preventDefault();
  const list = trapTargets();
  if (!list.length) { top.focus({ preventScroll: true }); return; }
  const i = list.indexOf(/** @type {HTMLElement} */ (document.activeElement));
  const next = i === -1 ? (e.shiftKey ? list.length - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + list.length) % list.length;
  list[next].focus();
}
function pushTrap(/** @type {HTMLElement | null} */ root) {
  trapStack.push(root);
  if (!root) return;
  if (trapStack.filter(Boolean).length === 1) document.addEventListener('keydown', onTrapKeydown, true);
  // 焦點還在後面的頁面（開它的那顆鈕）＝先移進視窗本體；caller 自己移過的不動。視窗本體不是互動元素、不畫外框（typography.css）
  requestAnimationFrame(() => {
    if (trapStack[trapStack.length - 1] !== root || root.contains(document.activeElement)) return;
    if (!root.hasAttribute('tabindex')) root.setAttribute('tabindex', '-1');
    root.setAttribute('data-focus-trap', '');
    root.focus({ preventScroll: true });
  });
}
function popTrap() {
  trapStack.pop();
  if (!trapStack.some(Boolean)) document.removeEventListener('keydown', onTrapKeydown, true);
}

/** @param {{ keepHeader?: boolean, menuBack?: (() => void) | null, trap?: HTMLElement | null }} [opts] trap＝這個浮動視窗的根元素（焦點鎖在裡面） */
export function enterLightboxMode({ keepHeader = false, menuBack = null, trap = null } = {}) {
  pushTrap(trap);
  if (openCount === 0) {
    slideInOpen = !!menuBack;
    savedFocusEl = document.activeElement; // 無障礙：存開啟 lightbox 的觸發元素，exit 時還焦
    // freeze 底層捲動：純擋輸入，完全不碰 body/html overflow（保住頁內 sticky 不跳、也不跳頂部）。
    // ⚠️ 連 body.overflow:hidden 都不能設：clip 頁（faculty/activities，html inline overflow-x:clip）html overflow
    //    非 visible → body overflow 不會傳播到 viewport，body 自己變 scroll container → 頁內 sticky 改以 body 為
    //    scrollport → 開啟瞬間 un-stick 跳掉（實測 faculty rail barTop 200→-288）。非 clip 頁雖會傳播沒事，
    //    但為了統一、且 input-block 已足夠 freeze，一律不動 overflow。
    scrollLockCleanup = installScrollLock();
    // logo 切換交給 theme-toggle MutationObserver 監聽 body.lightbox-open class：
    // add → switchHeaderLogo(wireframe-inverse 白色 wireframe)；remove → switchHeaderLogo(standard/inverse/wireframe)
    // caller 不應自己 call switchHeaderLogo，否則跟 Observer 撞 race（logoLoadGeneration +2 → 第一次 load stale）
    document.body.classList.add('lightbox-open');
    // router 看這個 class 放行 header 連結（logo）——預設 lightbox 開著時 header 連結一律吞掉
    document.body.classList.toggle('lightbox-keep-header', keepHeader);
    portalLogoAboveOverlay(!keepHeader);
    if (!keepHeader) disableLogoLinks();
    padLightboxTops();
    if (menuBack) { window.__sccdMenuBtnBack?.(menuBack); coverModeBtn(); }
  }
  openCount++;
}

export function exitLightboxMode({ deferHeaderShow = false } = {}) {
  popTrap();
  openCount = Math.max(0, openCount - 1);
  if (openCount === 0) {
    if (scrollLockCleanup) { scrollLockCleanup(); scrollLockCleanup = null; }
    document.body.classList.remove('lightbox-open', 'lightbox-keep-header');
    restoreLogoLinks();
    window.__sccdMenuBtnBack?.(null);   // 返回箭頭換回漢堡（跟 panel 滑出同時；不是返回態＝no-op）
    // 無障礙：把焦點還給開啟 lightbox 的元素（preventScroll：別把頁面捲走）
    if (savedFocusEl && typeof savedFocusEl.focus === 'function') savedFocusEl.focus({ preventScroll: true });
    savedFocusEl = null;
    // header bars 揭露 + z 還原。slide-in（deferHeaderShow=true）延後到 panel 離場（DUR.medium）跑完才做：
    //   否則 about-bar 等 header bars 在 panel 還往右滑出時就 clip 揭露、白 bar 冒在頂部蓋住離場中的 panel
    //   （user 2026-07-09「header 先變白，slide-in 在 header 下方離開」；桌面 about-bar 最明顯，clip 隨機方向＝「有時候不會」）。
    //   全螢幕 lightbox（fade out）傳 false＝立即，維持「header 與 lightbox 同步淡回」的原設計。
    const revealHeader = () => {
      if (openCount !== 0) return;  // 延後窗口內又開了新 lightbox（enter 已 portal logo + hide）→ 放棄還原
      if (slideInOpen) {
        uncoverModeBtn();   // panel 已經滑出去了：複本換回本體（同位置同樣子＝看不出來）
        // 保險：進站進場撞上開著的 slide-in 時鈕還收著沒放（header.js playHeaderEntrance 的守門）→ 這裡放；平常鈕本來就在＝沒有變化
        animateHeaderShow(getHeaderTargets());
      }
      // logo 搬回 header 延到 overlay 300ms 淡出結束：logo portal 期間浮在 overlay 之上，overlay 仍在淡出時就把
      //   logo 搬回 header（沉回 overlay 底下）會讓 logo 閃一下（同 2026-09-07 z 還原太早的問題）。待 overlay
      //   淡完再搬回（openCount 再守衛：延後窗口內又開新 lightbox 則不還原）。
      setTimeout(() => { if (openCount === 0) restoreLogoDown(); }, 300);
    };
    if (deferHeaderShow) setTimeout(revealHeader, DUR.medium * 1000);
    else revealHeader();
    // 延後到 fade-out 結束（300ms 對齊 activities/library 的 opacity transition）：
    // 立即還原 padding 會讓內容在 fade-out 期間瞬間往上跳，視覺割裂
    setTimeout(() => {
      if (openCount === 0) restoreLightboxTops();
    }, 300);
  }
}

// SPA 換頁時呼叫（main-modular.js cleanupPageModules）：強制歸零，避免任何 modal 沒走 exit 流程時 state 殘留
export function resetLightboxMode() {
  openCount = 0;
  trapStack.length = 0;
  document.removeEventListener('keydown', onTrapKeydown, true);
  document.body.classList.remove('lightbox-keep-header');
  savedFocusEl = null; // SPA 換頁清掉，不把焦點還到舊頁元素
  restoreLightboxTops();
  restoreLogoDown();   // 把 portal 到 #site-header 的 logo 搬回 header 原位（SPA 換頁時 modal 還開著兜底）
  restoreLogoLinks();  // SPA 換頁時 modal 還開著（如返回鍵）→ 把 logo href 還回去，否則下一頁 logo 變死連結
  window.__sccdMenuBtnBack?.(null);   // 同上：menu 鈕別停在返回態
  uncoverModeBtn();
  // 解除底層 scroll freeze（若 lightbox 沒走正規 exit 流程退出時兜底）
  if (scrollLockCleanup) { scrollLockCleanup(); scrollLockCleanup = null; }
}

// ── 開場順序（user 2026-10-26）：overlay 淡入＋logo 照舊 → 底部 UI 全部同時 clip-reveal（不逐顆）、左右 chevron 淡入 → 最後中間 item clip-reveal ──
// bars 傳「會轉的那層」（pill／zoom 鈕本身）：navChipHidden 讀它 style.transform 的 rotate＝遮罩跟著傾角、不切斜鈕。
// 先 hideLightboxEntrance（root 還 display:none 量不到尺寸，只收 clip＝照樣看不到），root 顯示後 play 才量真尺寸補間。
const LB_FADE = 0.3;      // ＝lightbox root 的 duration-300 opacity 淡入
const LB_ITEM_DELAY = DUR.medium;   // bars 起跑後隔一拍才輪到中間 item
const clearChip = (el) => { el.style.translate = ''; el.style.clipPath = ''; };
export function hideLightboxEntrance(chips, fades) {
  chips.forEach(el => { if (el) el.style.clipPath = 'inset(0% 0% 100% 0%)'; });
  fades.forEach(el => { if (el) el.style.opacity = '0'; });
}
// 回傳 { kill }（重開時呼叫）；onItem＝輪到中間 item 的時間點（PDF 色塊自己接手）
export function playLightboxEntrance({ bars = [], fades = [], item = null, onItem = null }) {
  const chips = [...bars, item].filter(Boolean);
  if (typeof gsap === 'undefined' || prefersReducedMotion()) {
    chips.forEach(clearChip);
    fades.forEach(el => { if (el) el.style.opacity = ''; });
    if (onItem) onItem();
    return null;
  }
  const shown = bars.filter(el => el && el.getClientRects().length);
  bars.forEach(el => { if (el && !shown.includes(el)) clearChip(el); });   // 沒顯示的不留隱藏態（之後 display 回來才看得到）
  // 隱藏位移在起跑當下才量：圖片可能還沒載完（0 寬＝只剩擦除）、PDF 標題位置 rAF 才定
  const tl = gsap.timeline();
  const live = [];
  const reveal = (el, at) => tl.call(() => {
    const hidden = navChipHidden(el, pickNavDir(el));
    live.push(navChipTween(el, hidden, NAV_CHIP_SHOWN, { duration: navChipDur(hidden), ease: EASE.enter, onComplete: () => clearChip(el) }));
  }, undefined, at);
  shown.forEach(el => reveal(el, LB_FADE));
  fades.forEach(el => { if (el) tl.to(el, { opacity: 1, duration: DUR.medium, ease: EASE.enterSoft, clearProps: 'opacity' }, LB_FADE); });
  const itemAt = LB_FADE + LB_ITEM_DELAY;
  if (item) reveal(item, itemAt);
  if (onItem) tl.call(onItem, undefined, itemAt);
  return { kill: () => { tl.kill(); live.forEach(t => t.kill()); } };
}

// ── 換張／翻頁方向（圖片 lightbox＋PDF viewer 共用，user 2026-11-17）：下一張＝新的從右（或下）進來、把舊的推往左（或上）；
// 上一張反過來（新的從左／上進來、舊的推往右／下）。橫直兩組裡隨機。enter＝新的藏在哪一側（navChipHidden 進場起點）、exit＝舊的退往哪一側
export function swapSides(dir) {
  const i = Math.random() < 0.5 ? 0 : 1;
  return dir > 0 ? { enter: ['right', 'bottom'][i], exit: ['left', 'top'][i] }
    : { enter: ['left', 'top'][i], exit: ['right', 'bottom'][i] };
}

// ── 縮放手勢（圖片 lightbox＋PDF viewer 共用，user 2026-11-16）──
// 滾輪 → 縮放倍率。滑鼠滾輪一格（deltaY 上百，或以「行」計）＝固定 1.15 倍；觸控板送的是細碎的 delta：
// pinch（Chrome／Edge／Firefox 送成帶 ctrlKey 的 wheel，deltaY＝−100×ln(手勢倍率)）照手勢倍率跟手，兩指滑＝每 100px 抵滑鼠一格
/** @param {WheelEvent} e */
export function wheelZoomFactor(e) {
  if (e.deltaMode || Math.abs(e.deltaY) >= 50) return e.deltaY < 0 ? 1.15 : 1 / 1.15;
  return Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0014));
}
/** root 內任何位置 ctrl+滾輪／觸控板 pinch＝縮放內容，不讓瀏覽器縮整頁。
 *  @param {HTMLElement} root @param {(x: number, y: number, factor: number) => void} zoomAt 以 (clientX, clientY) 為焦點縮放
 *  @param {() => number} getScale 當下倍率 */
export function bindPinchZoom(root, zoomAt, getScale) {
  root.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, wheelZoomFactor(e));
  }, { passive: false });
  // Safari 桌面的觸控板 pinch 不發 wheel、發 gesture*（e.scale＝相對手勢起點的倍率）。觸控螢幕的 pinch 不走這：各 viewer 自己的 touch 流程
  let start = 1;
  root.addEventListener('gesturestart', (/** @type {any} */ e) => {
    if (SCCDHelpers.isCoarsePointer()) return;
    e.preventDefault();
    start = getScale();
  });
  root.addEventListener('gesturechange', (/** @type {any} */ e) => {
    if (SCCDHelpers.isCoarsePointer()) return;
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, start * e.scale / getScale());
  });
}
