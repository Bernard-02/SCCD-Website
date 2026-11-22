/**
 * Activities Section Switch Module
 * 處理 activities.html 左側 filter 切換右側內容區塊
 * 同時負責載入各區塊資料
 */

import { loadExhibitionsInto, loadDegreeShowListInto, loadGeneralActivitiesInto, loadLecturesInto, loadIndustryInto, loadWorkshopsInto, loadSummerCampInto, loadVisitsInto, prefetchExhibitionsData, prefetchOtherActivitiesData, deferListWorkUntil, gateListImagesUntil, releaseGatedImages } from './activities-data-loader.js';
import { revalidateActivitiesData, beginActivitiesVisit } from './activities-source.js';
import { keepOnOrientationReload, takeOrientationRestore } from '../ui/orientation-restore.js';
import { initListAccordion, resetListAccordionsInPanel, alignWithBottomSpacer, loadDeferredMedia } from '../accordions/list-accordion.js';
import { clearSearch, markProgrammaticScroll } from '../ui/activities-search.js';
import { setActiveNavBtn, showPanel, initHoverDimMoveGuard, bindNavBtnFit, bindNavBtnSpin, isNavSpinDesktop, bindFrameScrollSplit, navHoverColor, getScrollableScrollCol, waitForItemRevealed, bindLandscapeNavGate, bindMobileBottomBar, scrollToSectionTopNow } from '../ui/section-switch-helpers.js';
import { playAdmissionPanelExit, playAdmissionPanelReveal, setupAdmissionReveal } from './admission-data-loader.js';
import { playClipReveal, setupClipReveal, revealHidden, navChipHidden, pickNavDir, NAV_CHIP_SHOWN } from '../ui/scroll-animate.js';
import { snapRowsShown, exitRows, hideRow, revealRows, clearZebraCover } from '../ui/list-row-reveal.js';
import { prefersReducedMotion } from '../ui/reduce-motion.js';
import { registerPageExit } from '../ui/page-exit.js';
import { registerPageCleanup } from '../ui/page-cleanup.js';
import { waitForHeroAnimDone } from './hero-animation.js';
import { DUR, EASE } from '../ui/motion.js';
import { scrollWindowNoSnap } from '../ui/snap-scroll.js';
import { lockForDeepLink, deepLinkUnlocker } from '../ui/deeplink-lock.js';
import { readParams } from '../../config/slugs.js';

// 追蹤哪些 panel 已載入過資料
const loaded = {};
// 防連點：exit/reveal 動畫期間 swallow 重複觸發
let switching = false;
// 八輪 Part 1：分拍——exit 完後的「空拍」時長（乾淨空白呼吸＋給瀏覽器一幀把 exit 尾幀畫完，避免 build/reveal
//   疊進 exit 尾幀掉幀）。user 「適當讓動畫完整跑完、不必趕」→ 想更舒緩只調此常數。
const SWITCH_BEAT_MS = 150;
// idle builder 的「切換讓路」gate（第三個 gate，與 scroll/accordion 並存）：用 window 時間戳而非 export
//   isSectionSwitching()＝避免 activities-data-loader 反向 import 本檔造成循環＋把 section-switch 拖進
//   admission/alumni/legal/library 等只 import loadListInto 的頁面的模組圖。idleBuild 讀 window 旗標（見該處）。
// P2-4 latest-wins：動畫期間被吞的最後一次點擊記在這，finally 收尾接手（中間連點丟棄）
let pendingSwitch = null;
// 非 deep-link 初載的 default switch 延到 hero 播完（~1.7s）才跑：期間使用者若已手動切換，
// 延遲的 init switch 不可把 panel 硬切回 default（覆蓋使用者選擇）→ 點 nav btn 即豎旗、init switch 讓路
let userSwitchedSection = false;
// Part 4-1：進行中那輪 switch 的 promise（guard 命中時回傳它，讓 navigateToItem 的 await 真正等到 render，不再靠 sleep+輪詢硬等）
let currentSwitchPromise = null;
// 離頁退場已開跑（playActivitiesExit）：子分頁淨空 wipe 的 search 列揭回段讓路（見 animatedSubListSwitch）
let leavingPage = false;

// 捲到 section：落點讓 sticky filter bar 剛好停在它自己的 sticky-top（桌面 200），list 緊接其下不被蓋住。
// ⚠️ 不能只把 section 頂對齊 viewport 0（user 2026-06-06「pt 頂到時第一個 list 被切掉 ~8px」）：
//   section padding-top（md:py-6xl=192）< filter bar sticky-top（md:top-[200px]=200）。對齊 0 時 filter bar
//   自然位置(192)在 sticky 線(200)之上 → 被釘在 200、相對自然位置往下位移 8px → 它的 bg-white z-10 蓋住第一筆
//   list 頂 ~8px。改用「filter bar 落在 sticky-top」反推：scrollY = sectionTopDoc + padTop − stickyTop，
//   filter bar 自然位置剛好落在 200（不位移、不蓋）→ section 頂落在 viewport +8（= 200−192，即「再下面一點」）。
// ⚠️ 仍從「非 sticky 的 section 絕對位置」算（sectionTopDoc = rect.top+scrollY，捲到哪都同一值 → 每次點 nav
//   對齊點一致）+ padTop / stickyTop 讀 computed 值（CSS 靜態，非 rect）。**絕不量 filter bar 自身
//   getBoundingClientRect**：pinned 時 rect.top 被 clamp → target 退化成 no-op（捲進 list 後點別 nav 不動）。
// section min-height:100vh 保證短 panel 也捲得到位。
// instant + 下一幀 re-assert：分頁切換時 panel reveal 建 ScrollTrigger→refresh 可能在 instant 後把 scroll
//   移走；用同基準重新 assert 一次蓋回去（idempotent，已就位則 no-op）。
/**
 * @param {HTMLElement | null} el
 * @param {'instant' | 'smooth'} [behavior]
 * @param {() => void} [onDone] 捲到位才呼叫（deep-link 用它解除操作鎖）
 */
function scrollSectionIntoView(el, behavior = 'instant', onDone) {
  if (!el) { onDone?.(); return; }
  // 桌面 inner-scroll（2026-06-29）：捲動在右欄 .activities-scroll-col、section 是固定 frame。「回到 section 頂」＝
  //   window 停在 section（frame 填滿視窗，給 deep-link 從 hero 下來用）+ scroll-col.scrollTop=0（顯示 panel 頂）。
  //   手機（<768）與矮橫向拆 frame（box overflow 被 gate 改 visible）→ 走下面原 window 落點邏輯。
  const scroller = getScrollableScrollCol(el.querySelector('.activities-scroll-col'));
  if (scroller) {
    const sectionTopDoc = el.getBoundingClientRect().top + window.scrollY;
    if (behavior === 'smooth') {
      scrollWindowNoSnap(sectionTopDoc, { duration: DUR.medium, ease: EASE.move, onComplete: onDone });
      scroller.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      window.scrollTo({ top: sectionTopDoc, behavior: 'instant' });
      scroller.scrollTop = 0;
      requestAnimationFrame(() => { window.scrollTo({ top: sectionTopDoc, behavior: 'instant' }); scroller.scrollTop = 0; onDone?.(); });
    }
    return;
  }
  const filterBar = /** @type {HTMLElement | null} */ (el.querySelector('.activities-panel:not(.hidden) .activities-filter-bar'));
  const navCol = /** @type {HTMLElement | null} */ (el.querySelector('.activities-nav-col'));
  const y = () => {
    const sectionTopDoc = el.getBoundingClientRect().top + window.scrollY;
    // 手機直向 sticky 疊層（2026-07-13）：filter bar 也 sticky 了，不能落入下面桌面公式
    // （stickyTop 202 → 落點高出 section 122px = hero 露出，user 07-13 截圖）。落點改錨 nav strip：
    // nav 自然位置剛好停在自己釘點（88）＝ section 頂在 viewport +8，殘餘 8px hero 由 nav ::before 遮。
    if (window.innerWidth < 768 && navCol && getComputedStyle(navCol).position === 'sticky') {
      const navTop = parseFloat(getComputedStyle(navCol).top) || 88;
      const padTop = parseFloat(getComputedStyle(el).paddingTop) || 0;
      return Math.max(0, sectionTopDoc + padTop - navTop);
    }
    // 桌面：sticky filter bar → 落點讓它停在自己的 sticky-top（不位移、不蓋 list）。
    if (filterBar && getComputedStyle(filterBar).position === 'sticky') {
      const stickyTop = parseFloat(getComputedStyle(filterBar).top) || 200;
      const padTop = parseFloat(getComputedStyle(el).paddingTop) || 0;
      return Math.max(0, sectionTopDoc + padTop - stickyTop);
    }
    // 手機 / 無 sticky filter bar（library）：對齊 section 頂（無 filter bar 蓋住問題，padding 自理間距）。
    return Math.max(0, sectionTopDoc);
  };
  // smooth（deep-link 無 item 用，無併發 reveal 干擾）：GSAP scrollTo
  // 手機時長依距離換算（同 navigateToItem smooth：固定 0.5s 捲過 >1 視窗高像「跳下去」）
  if (behavior === 'smooth' && typeof gsap !== 'undefined' && typeof window.ScrollToPlugin !== 'undefined') {
    const targetY = y();
    const dist = Math.abs(targetY - window.scrollY);
    const dur = window.innerWidth < 768 ? Math.min(1.1, Math.max(DUR.medium, dist / 1200)) : DUR.medium;
    // 捲動全程關 mandatory snap（否則從 footer snap 點起步會 onEnterBack↔onLeave 無限抖動卡住）→ 共用 scrollWindowNoSnap。
    scrollWindowNoSnap(targetY, { duration: dur, ease: EASE.move, onComplete: onDone });
    return;
  }
  // instant（分頁切換）
  window.scrollTo({ top: y(), behavior: 'instant' });
  requestAnimationFrame(() => { window.scrollTo({ top: y(), behavior: 'instant' }); onDone?.(); });
}

let currentSectionColor = '';

// 初載 reveal 時機：舊版固定 double-rAF 賭「兩幀後 DOM 就定案」——慢機 / webfont 晚 swap / Directus 資料
// 晚到重排時兩幀不夠，部分 year-group 的 row 還沒進 DOM → playAdmissionPanelReveal 快照抓不到 → tween 沒建 →
// 卡 yPercent:100 留白（user 報「list 沒載滿、下方預留空白」）。改成「等 .list-reveal-row 數連兩幀不變」才揭，
// 讓晚到的 row 也進同一條 timeline、每列都有進場動畫。封頂 60 幀（~1s）免極端情況空等。
function revealWhenListRowsSettled(panel, run) {
  let last = -1, stable = 0, frames = 0;
  const tick = () => {
    const n = panel.querySelectorAll('.list-reveal-row').length;
    stable = n === last ? stable + 1 : 0;
    last = n;
    if ((n > 0 && stable >= 2) || ++frames > 60) run();
    else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// 手機 section nav 水平 strip：把指定 section 的 btn 捲到 strip 中間（click / ref / deep-link 三條路徑共用；
// user 2026-07-03）。桌面 vertical sticky 不需要。btn 位置是靜態 layout，隨時可量；smooth 水平捲與垂直捲動互不干擾。
function centerSectionNavBtn(section) {
  // 矮橫向 bar 也是水平 strip（landscape.css 5f 單行 scroll）→ 同樣要置中；真桌面 vertical sticky 不需要
  if (SCCDHelpers.isDesktopLayout()) return;
  const btn = /** @type {HTMLElement | null} */ (document.querySelector(`.activities-section-btn[data-section="${section}"]`));
  const bar = /** @type {HTMLElement | null} */ (btn && btn.closest('.activities-section-bar'));
  if (btn && bar) centerInStrip(btn, bar);
}
// 水平 strip 內把 btn 捲到中間（section bar／子分頁 tab 列共用；桌面子分頁不捲＝scrollTo no-op）
/** @param {HTMLElement} btn @param {HTMLElement} strip */
function centerInStrip(btn, strip) {
  const s = strip.getBoundingClientRect();
  const b = btn.getBoundingClientRect();
  strip.scrollTo({ left: strip.scrollLeft + (b.left + b.width / 2) - (s.left + s.width / 2), behavior: 'smooth' });
}

// deep-link 程式點開目標 item：開啟序列（對齊＋展開＋收齊）整段跑完（list-accordion 發 list:opened）才解除操作鎖
/**
 * @param {HTMLElement} header
 * @param {() => void} unlock
 */
function clickOpenThenUnlock(header, unlock) {
  header.addEventListener('list:opened', unlock, { once: true });
  header.click();
}

// 從外部（如 industry reference 按鈕 / 首頁 floating 活動海報 deep-link）導航到指定 section 的指定 item
// smooth=true（首頁 deep-link 用）：平滑捲到 item、捲到位後 delay 才展開 accordion（對齊 curriculum 節奏）；
// smooth=false（預設，ref 按鈕等頁內跳轉）：instant 跳到位後立即 flash + 展開（維持原行為）
// unlock：呈現完的解鎖鑰匙——init deep-link 傳 main-modular 換頁時取好的那支；頁內 ref 跳轉不傳＝上鎖後當下取（見 deeplink-lock.js）
export async function navigateToItem(section, itemId, { smooth = false, unlock = deepLinkUnlocker() } = {}) {
  const btns = document.querySelectorAll('.activities-section-btn');
  await switchToSection(section, btns, false);
  // ref/deep-link 不經 nav btn click handler → strip 置中在此補（否則切到別的 section 後往上捲回 strip，
  // active btn 停在畫面外，user 2026-07-03 截圖）
  centerSectionNavBtn(section);
  if (!itemId) { unlock(); return; }

  // 等 fetch + DOM render 完成後再 scroll。Part 4-2：await switchToSection 現真正涵蓋 fetch+render（非 guard 情況）→ 刪 150ms sleep，只留 rAF 一幀等 layout。
  await new Promise(r => requestAnimationFrame(r));

  // 2026-09-10 兩段式（user「hero 停留比 loading 久」）：深目標「分幀建到目標」隨 DOM 變大要 1~4s（成本＝
  // style recalc/layout 管線、排程消不掉）。不再「建完才離開 hero」——smooth 路徑先立刻平滑捲到 section 頂
  // （首屏早已建好），建構在內容畫面下方背景繼續；建到目標後下方 boxScroller/finalTop 邏輯照舊對齊 item
  // （box 路徑的 scrollWindowNoSnap 再呼叫時已在原地＝tween 立即 complete、開啟時序不變）。
  if (smooth) {
    const sectionEl = document.getElementById('activities-content-section');
    if (sectionEl) scrollSectionIntoView(sectionEl, 'smooth');
  }

  // Directus 慢時 panel 可能還沒 render 完：navigateToItem 開頭的 await switchToSection 會被 switching guard
  // 短路（deep-link 時 init 那次 switch 還在跑、switching===true）→ 不真的等載入；加上 deep-link hero wait 封頂
  // 0.9s 縮短緩衝 → 單次 getElementById 常撈不到 target → 舊版直接 return = 永遠卡在 hero（user 2026-06-28）。
  // 改短輪詢等 target 出現（最多 ~3s）；撈不到（item 不存在 / 無 media 被濾掉 / id 對不上）就退而捲到 section、別卡 hero。
  // Part 4-2：輪詢降到 12×100ms（只剩 guard-queue 拿到「當前輪」promise 與極慢網路兜底；idle 補建上線後 _lazyRenderAll 多為 no-op）。
  // 八輪 Part 3：先「分幀建到目標」（每幀 ~8ms、rAF 續跑）＝目標多深都零大 task；await 完成才往下。
  //   傳 targetDomId → 分幀版（建到目標或全建完 resolve）；餘量未建完時 io/idle 續背景建。
  await Promise.all([...document.querySelectorAll(`#panel-${section} [data-lazy-list]`)].map(c => {
    const fn = /** @type {any} */ (c)._lazyRenderAll;
    return typeof fn === 'function' ? fn(`item-${itemId}`) : Promise.resolve();
  }));
  let target = document.getElementById(`item-${itemId}`);
  // 兜底輪詢（guard-queue 拿當前輪 promise、極慢網路）：仍撈不到才無參數同步全建保險（分幀已建過→多為 no-op）
  for (let i = 0; i < 12 && !target; i++) {
    document.querySelectorAll(`#panel-${section} [data-lazy-list]`).forEach(c => { const fn = /** @type {any} */ (c)._lazyRenderAll; if (typeof fn === 'function') fn(); });
    await new Promise(r => setTimeout(r, 100));
    target = document.getElementById(`item-${itemId}`);
  }
  if (!target) {
    const sectionEl = document.getElementById('activities-content-section');
    scrollSectionIntoView(sectionEl, smooth ? 'smooth' : 'instant', unlock);
    return;
  }
  releaseGatedImages(target);
  loadDeferredMedia(target);   // 目標一定會被打開：縮圖在捲過去途中就開始載

  // 若 target 在 sub-tab 隱藏的 list container（exhibitions 的 permanent / visits 的 inbound 等），先切到對應 sub-tab
  const subListContainer = target.closest('#exhibitions-list-special, #exhibitions-list-permanent, #visits-list-outbound, #visits-list-inbound');
  if (subListContainer && subListContainer instanceof HTMLElement && subListContainer.style.display === 'none') {
    const subTabMap = {
      'exhibitions-list-special':   '#exhibitions-type-filter [data-type="special"]',
      'exhibitions-list-permanent': '#exhibitions-type-filter [data-type="permanent"]',
      'visits-list-outbound':       '#visits-type-filter [data-type="outbound"]',
      'visits-list-inbound':        '#visits-type-filter [data-type="inbound"]',
    };
    const tabBtnSelector = subTabMap[subListContainer.id];
    if (tabBtnSelector) {
      const tabBtn = /** @type {HTMLElement | null} */ (document.querySelector(tabBtnSelector));
      // 抑制 sub-filter 自帶的「instant 捲回 section 頂」（會跟下面的平滑捲動打架＝跳一下），
      // 並等整段 exit→swap→reveal 啟動完成（subFilterSwitching 歸 false）才往下量位置——
      // 原本只等 100ms，exit 0.5s 還沒換 display，finalTop 量到舊 layout（user 2026-06-12）
      suppressSubFilterScroll = true;
      tabBtn?.click();
      for (let i = 0; i < 60 && subFilterSwitching; i++) {
        await new Promise(r => setTimeout(r, 50));
      }
      suppressSubFilterScroll = false;
    }
  }

  // 若 year group 是收合的，先展開
  const yearItems = /** @type {HTMLElement | null} */ (target.closest('.list-year-items'));
  if (yearItems && (yearItems.style.height === '0px' || yearItems.style.display === 'none')) {
    const yearGrid = yearItems.closest('.grid-12');
    const yearToggle = /** @type {HTMLElement | null} */ (yearGrid?.querySelector('.list-year-toggle'));
    if (yearToggle) {
      yearToggle.click();
      // 等 accordion 展開動畫完成（transition 通常 300ms）
      await new Promise(r => setTimeout(r, 350));
    }
  }

  // 桌面 inner-scroll（Phase 6，2026-07-03）：item 在右欄 box 內捲、window 只有 hero/section/footer 三個落點。
  // 舊 window 單段在此 layout 下 targetTop 加 window scroll 無意義 + clampBelowFooter 永遠夾回 section 頂
  // → 較下方 item「沒捲到就開」（同 curriculum deep-link 同日修的 bug）。
  // 兩段式：window 到 section 頂後，item 對齊**交給 proceedOpen 的 box 機制**（不設 skipOpenScroll：
  // gsap 捲 scroller 對齊 pin 線 + 短 list spacer 結構保證 + 自動收 search bar，全沿用、不在此重算）。
  const boxScroller = getScrollableScrollCol(target);
  if (boxScroller) {
    const sectionEl = document.getElementById('activities-content-section');
    const sectionTopDoc = sectionEl ? sectionEl.getBoundingClientRect().top + window.scrollY : 0;
    const boxFlashColor = currentSectionColor || SCCDHelpers.ACCENT_COLORS[1];
    const openViaAccordion = () => {
      const header = /** @type {HTMLElement | null} */ (target.querySelector('.list-header'));
      if (header && !header.classList.contains('active')) {
        /** @type {any} */ (target.closest('[data-lazy-list]'))?._mqPrime?.(target);  // title marquee 即時量（目標豁免）
        header.dataset.accentHex = boxFlashColor;  // 開啟即帶 section 色（= highlight，同 smooth 路徑慣例）
        SCCDHelpers.setInlineBg(header, boxFlashColor);
        // deepOpen：proceedOpen ①對齊捲完才展開（不並行＝無 title 殘影）②自關留在對齊位不回 section 頂（user 2026-09-10）
        header.dataset.deepOpen = '1';
        clickOpenThenUnlock(header, unlock);  // 不設 skipOpenScroll → proceedOpen 捲 box 精準對齊
      } else unlock();
    };
    if (smooth) {
      // 首頁 deep-link：window 平滑捲到 section（frame 填滿視窗）→ proceedOpen box 對齊 + 展開同時跑
      await waitForItemRevealed(target);
      scrollWindowNoSnap(sectionTopDoc, { onComplete: openViaAccordion });
    } else {
      // ref 按鈕：instant 跳（維持原「直接看到 target 就位」節奏）——window 直落 section、box 直跳 item
      // 附近（flash 要看得到；瀏覽器自 clamp maxScroll，短 list 夾短沒關係、開啟時 proceedOpen 會補正）
      window.scrollTo({ top: sectionTopDoc, behavior: 'instant' });
      const stickyContainerEl = /** @type {HTMLElement | null} */ (target.closest('[style*="--list-header-sticky-top"]'));
      const stickyTopVal = stickyContainerEl ? parseFloat(getComputedStyle(stickyContainerEl).getPropertyValue('--list-header-sticky-top')) : NaN;
      const itemInBox = target.getBoundingClientRect().top - boxScroller.getBoundingClientRect().top + boxScroller.scrollTop;
      boxScroller.scrollTop = Math.max(0, Math.round(itemInBox - (Number.isNaN(stickyTopVal) ? 0 : stickyTopVal)));
      await waitForItemRevealed(target);
      target.style.transition = 'background var(--dur-fast)';
      SCCDHelpers.setInlineBg(target, boxFlashColor);
      setTimeout(() => {
        target.style.background = '';
        target.style.transition = '';  // 清掉：殘留 transition 也會留住 .has-inline-bg（syncInlineBg 看字串）→ mode-color 規則誤判（同下方註解）
        SCCDHelpers.syncInlineBg(target);
        openViaAccordion();
      }, 600);
    }
    return;
  }

  // 計算目標位置：item 落在「sticky filter bar 底部 + 16px」→ 不被釘住的 filter bar 蓋住。
  // sticky-top 跟 scrollSectionIntoView 一樣讀實際 computed 值（filter bar 的 md:top-[200px]）不寫死 200，
  // 兩個 scroll path 對齊基準同步、日後改 sticky-top 也不 drift。
  // 手機：filter bar 非 sticky（會捲走，不該算進落點），落點直接用釘點 8rem —— 跟 list-accordion
  // getListStickyTop 的手機值同步，deep-link 落點＝手動開啟落點＝CSS 釘點（桌面舊 fallback 200 落點
  // 比釘點低 ~200px，捲動時 title 還要滑一大段才釘住，user 2026-06-12）。
  const panel      = document.getElementById(`panel-${section}`);
  const filterBar  = /** @type {HTMLElement | null} */ (panel?.querySelector('.activities-filter-bar'));

  // 量位置「前」先把 search bar 收掉並等 transition + ResizeObserver 更新完（桌面+手機都要，user 2026-06-28）。
  // 原因：compensate 讀 --list-header-sticky-top = 200+filterBar.offsetHeight-1（含 search bar 80px）；但
  //   list-accordion proceedOpen 開啟時無條件 add bar-hidden（list-accordion.js:461）→ .activities-search-inner
  //   max-height 80→0（lists.css:587，非手機限定）→ filterBar 縮 ~80px → ResizeObserver 把 --list-header-sticky-top
  //   降 ~80 → 「開啟後的真實釘點」比量到的高 ~80px。先收→等 var 更新→量 compensate→捲 = 落地點＝開啟釘點、開啟零位移。
  // （桌面原本誤以為「bar 是 sticky、proceedOpen 不變式已處理」而不收 → deep-link 落點與手動點開差 ~80px。）
  if (filterBar && !filterBar.classList.contains('bar-hidden')) {
    filterBar.classList.add('bar-hidden');
    await new Promise(r => setTimeout(r, 350)); // CSS var(--dur-fast) transition 收完 + ResizeObserver 更新 var 才量
  }

  // 落點＝list-accordion 開啟時 header 釘的位置：桌面讀 `--list-header-sticky-top`（activities-data-loader
  // updateStickyTop 設為 200+filterBarH-1，= getListStickyTop 桌面值），保證「deep-link 落點＝手動點開落點」零跳動。
  // 之前用 `stickyTop+filterBarH+16` 比釘點低 17px → title「稍微往下」、開啟時 header 不貼釘線（user 2026-06-25）。
  // 手機：8rem（= getListStickyTop 手機值 / lists.css `.list-header.active{top:6rem}`... 實為 8rem 清 logo）。
  const stickyContainer = /** @type {HTMLElement | null} */ (target.closest('[style*="--list-header-sticky-top"]'));
  // ≥768 走到這裡＝橫向手機／iPad 拆 frame（box 不可捲；有 frame 時上面 boxScroller 路徑已 return）→ 釘點讀 --list-header-sticky-top
  //   （= landscape.css `.list-header.active` 的 top = list-accordion getListStickyTop 拆-frame 分支，同一個來源；沒設才退 96）。
  // 手機直向（2026-07-13 sticky 疊層）：釘點改讀 --list-header-sticky-top（= filter bar 正下方，
  // updateStickyTop 設；量測前已收 bar + 等 RO 更新 → 值是收合態）；未設（矮橫向 <768）fallback 8rem。
  const compensate = window.innerWidth < 768
    ? ((stickyContainer ? parseFloat(getComputedStyle(stickyContainer).getPropertyValue('--list-header-sticky-top')) : NaN)
      || 8 * parseFloat(getComputedStyle(document.documentElement).fontSize))
    : (target.closest('.inner-scroll-scroll-col')
      ? ((stickyContainer ? parseFloat(getComputedStyle(stickyContainer).getPropertyValue('--list-header-sticky-top')) : NaN) || 96)
      : (stickyContainer ? (parseFloat(getComputedStyle(stickyContainer).getPropertyValue('--list-header-sticky-top')) || 200) : 200));

  // 文件相對 top 直接量 getBoundingClientRect().top + scrollY（scroll 無關）：比 offsetTop 沿 offsetParent
  // 鏈累加可靠——深層巢狀 item（年份組內）鏈長、每層 sub-pixel rounding 累積 → 落點「稍微往下」偏移
  // （user 2026-06-25 報「有的正確有的稍微往下」）；target 是 list-item 非 sticky bar，rect.top 不被 pin clamp。
  const targetTop = target.getBoundingClientRect().top + window.scrollY;
  // finalTop（收合態量測、不傳 growPx）：ref instant 跳與 smooth deep-link 共用（2026-07-04 起 smooth 也改
  // 兩段式「捲到位才展開」）——捲動當下 content 還收合、footer 在收合位置，**不能**用展開後位置算否則先閃 footer。
  // alignWithBottomSpacer：短清單被 footer clamp 夾短時補底部 spacer 直達 pin 線 → ref 落點＝手動打開落點、
  // 上方不露 nav strip（user 2026-07-03；收合態量測 spacer 只會偏大＝更安全，600ms 後展開 footer 只會更遠）。
  const finalTop = alignWithBottomSpacer(target, targetTop - compensate);

  // flash highlight + 展開 item accordion 的共用收尾。
  // ⚠️ 先 await 目標 list-item reveal 完成（data-pre-reveal 移除）才 highlight：ref/deep-link 切過去時 list rows
  //    還在 clip-reveal（文字沒出現）就 flash＝highlight 比文字早出現（user 2026-06-09 報「不對」）。
  //    順序固定為 list 文字 render → highlight → 600ms → 展開。
  const flashColor = currentSectionColor || SCCDHelpers.ACCENT_COLORS[1];
  const flashThenOpenAccordion = async () => {
    await waitForItemRevealed(target);
    target.style.transition = 'background var(--dur-fast)';
    SCCDHelpers.setInlineBg(target, flashColor);
    setTimeout(() => {
      target.style.background = '';
      // transition 也要清：留著 `transition: background` 會讓 .has-inline-bg 留著（syncInlineBg 看 style 字串含 background）→
      // mode-color 翻譯規則誤判此 item「仍有底色」→ 收合後永久翻成 theme-fg 白底（user 2026-06-24 報「hover 離開又變白」）。
      target.style.transition = '';
      SCCDHelpers.syncInlineBg(target);
      const header = /** @type {HTMLElement | null} */ (target.querySelector('.list-header'));
      if (header && !header.classList.contains('active')) {
        /** @type {any} */ (target.closest('[data-lazy-list]'))?._mqPrime?.(target);  // title marquee 即時量（目標豁免）
        // 上面已 scroll 對齊好 item → 標記讓 accordion open 時不要再自己 scroll（否則對齊跑掉，user 2026-06-05）
        header.dataset.skipOpenScroll = '1';
        // highlight 色（= section 色，三原色之一）繼承成 accordion 打開後的 active 色（user 2026-06-09）：
        // 設 dataset.accentHex → list-accordion proceedOpen 走 `self.dataset.accentHex || getRandomAccentColor()`
        // 會用這個色而非挑隨機，ACCENT_TO_DEEP 也對得上拿到對應 deep ref 色。
        header.dataset.accentHex = flashColor;
        SCCDHelpers.setInlineBg(header, flashColor);
        clickOpenThenUnlock(header, unlock);
      } else unlock();
    }, 600);
  };

  if (smooth) {
    // 首頁 deep-link（已等 hero 跑完）：兩段式對齊桌面 inner-scroll（user 2026-07-04）——先以「關閉的清單」
    // 平滑捲到落點、到位才展開。取代 2026-06-28「捲動與展開同時跑」：當時同時跑是為了避免「捲到位才展開」
    // 先閃 footer，但 alignWithBottomSpacer（2026-07-03）已用底部 spacer 結構保證收合態落點存在、不被
    // maxScroll clamp 到 footer → 兩段式安全。落點沿用上方 finalTop（收合態量測 + spacer，同 ref instant 路徑；
    // 展開向下推、header 留在 pin 線，落點不因展開位移）。
    // 手機時長依距離換算（固定 0.5s 在手機捲距 >1 視窗高看起來「跳下去」不像滑，user 2026-06-12）；clamp 0.5~1.1s、桌面 0.5s。
    const dist = Math.abs(finalTop - window.scrollY);
    const scrollDur = window.innerWidth < 768 ? Math.min(1.1, Math.max(DUR.medium, dist / 1200)) : DUR.medium;
    await waitForItemRevealed(target);  // 確保 list 文字已 reveal（deep-link init 已清 pre-reveal → 立即 resolve）
    // 捲動全程關 mandatory snap。到位才展開：skipOpenScroll 讓 proceedOpen 只展開不再自己捲（已在落點）；
    // accentHex/bg 設成 section 色 → 開啟即帶 highlight 色（同桌面 openViaAccordion，無獨立 600ms flash）。
    const openAtPin = () => {
      const header = /** @type {HTMLElement | null} */ (target.querySelector('.list-header'));
      if (header && !header.classList.contains('active')) {
        /** @type {any} */ (target.closest('[data-lazy-list]'))?._mqPrime?.(target);  // title marquee 即時量（目標豁免）
        header.dataset.skipOpenScroll = '1';
        header.dataset.accentHex = flashColor;
        SCCDHelpers.setInlineBg(header, flashColor);
        clickOpenThenUnlock(header, unlock);
      } else unlock();
    };
    markProgrammaticScroll(scrollDur * 1000 + 400);   // 對齊捲動不觸發方向式 bar 開合（含補差的上捲）
    scrollWindowNoSnap(finalTop, { duration: scrollDur, ease: EASE.enterSoft, onComplete: () => {
      // 補差 pass（鏡射桌面 settleAlignFresh，2026-09-10）：cv:auto 下捲動途中上方 item 估高→實高
      // 版面位移，開跑前算的 finalTop 已 stale（item 停畫面一半才展開）。落地時上方 item 都進過視窗
      // ＝實高已定，重量一次、差 >1px 短 tween 補到 pin 線才展開。compensate 讀 sticky var/rem 不漂、沿用。
      const fresh = alignWithBottomSpacer(target, target.getBoundingClientRect().top + window.scrollY - compensate);
      if (Math.abs(fresh - window.scrollY) > 1) {
        markProgrammaticScroll(DUR.fast * 1000 + 300);
        scrollWindowNoSnap(fresh, { duration: DUR.fast, ease: EASE.enterSoft, onComplete: openAtPin });
      } else openAtPin();
    } });
  } else {
    // ref 按鈕等頁內跳轉：用 instant 跳到位（smooth 會經過 hero 區造成「先回 hero 再展開」視覺），
    // 切 panel 後 user 期待直接看到 target list 就位 → 立即 flash + 展開
    window.scrollTo({ top: finalTop, behavior: 'instant' });
    flashThenOpenAccordion();
  }
}

/**
 * 離頁退場：對當前可見 panel 跑 playAdmissionPanelExit
 * — 該函式已內建「先收 accordion → 再 rows fade-out」兩階段，這裡只需 forward。
 *
 * 回到此頁不需特別處理：router 換頁時 main.innerHTML 整段被新 HTML 替換 +
 * initActivitiesSectionSwitch 開頭 reset loaded[]，DOM 與資料都是全新的，
 * 自動「不記住之前打開的 list」。
 */
async function playActivitiesExit() {
  leavingPage = true;
  const panel = /** @type {HTMLElement | null} */ (document.querySelector('.activities-panel:not(.hidden)'));
  if (!panel) return;
  // 三者並行退場（router runPageExit 會 await 整個 Promise.all 才換頁）：
  //   ① playAdmissionPanelExit：list rows（含 sticky filter bar 內的 search-inner，是 .list-reveal-row）yPercent 滑出
  //   ② playFilterChipsExit：sub-filter chip 各自 clip-path 收掉（**chip 自身**，不裁旋轉角）
  // ⚠️ 不再 clip 整個 .activities-filter-bar（父容器）—— 那會把裡面旋轉 chip 的角一起裁掉
  //    （user 2026-06-07 回報「出場動畫加在父容器、chip 被 crop」）。改成跟 curriculum 灰卡一樣每個 chip 自己做。
  await Promise.all([
    // viewportCull：離頁跟切分頁同邏輯——只動畫視窗內看得到的 rows，捲讀過的長清單（lazy 已建 60+ 列）
    // 視窗外直接 snap（user 2026-09-07 確認）
    playAdmissionPanelExit(panel, { viewportCull: true }),
    playFilterChipsExit(panel),
    exitRows(noResultRowsOf(panel), { dur: DUR.base }),
  ]);
}

// 搜尋無結果的 No Result 兩行（activities-search getOrCreateEmptyState，兩行各有 clip 遮罩）：不是 .list-reveal-row
// → panel 退場帶不到它、只會跟 panel 一起瞬間消失＝「看起來沒有動態」（user 2026-11-21）。各退場路徑自己補一段。
// 沿進場那邊退（setEmptyState 出現時 hideRows 已記 data-rr-from，exitRows 讀它）；沒記到的保底擲一次上／下
/** @param {Element | null} panel @returns {HTMLElement[]} */
function noResultRowsOf(panel) {
  const rows = /** @type {HTMLElement[]} */ ([...(panel?.querySelectorAll('.search-empty-state') || [])]
    .filter(el => /** @type {HTMLElement} */ (el).style.display === 'flex').flatMap(el => [...el.querySelectorAll('p')]));
  const up = Math.random() < 0.5;
  rows.forEach(p => { if (!p.dataset.rrFrom) p.dataset.rrFrom = up ? 'top' : 'bottom'; });
  return rows;
}

// ── Filter chip 進場：chip 自己做 hero 式 clip-reveal（translate＋同步 clip 滑動揭露 .anchor-nav-inner 本體）──
// 不靠父容器 overflow:clip wrapper（原本 #*-type-filter 是 .list-reveal-row + .courses-filter-btn
// → setupClipReveal 把整列包進 overflow:clip wrapper，旋轉 chip 角被 wrapper 裁掉、reveal 完才 snap
// 成完整 chip，user 2026-06-07 回報「1s 先被 crop 再跳完整」）。
// translate＋clip 套在 .anchor-nav-inner（active chip 帶 rotate 的那層）：clip 先在元素 local box 裁、
// rotate 後才套 → chip 沿自身軸滑入、不被外層裁。方向固定「從下滑入」（hero 標準）。
// timing 跟 panel reveal 一致（initial 等捲到 / 切換立即）。
function filterChipInners(panel) {
  return panel ? panel.querySelectorAll('.activities-filter-bar .courses-filter-btn .anchor-nav-inner') : [];
}
// sub-tab chip 一律「純垂直」由下滑入：不用 navChipHidden 把位移向量轉到 chip 自身軸——active chip 帶隨機
// rotate(-4~6°) 時那個轉向會讓 reveal 變成斜的、從「左下角」進場（user 2026-07-17 只要單純從底部上來）。
// clip 仍走 bottom（底 inset 100%），translate 固定純 y。
function filterChipHidden(el) {
  return { clipPath: 'inset(0% 0% 100% 0%)', translate: `0px ${el.offsetHeight || 0}px` };
}
function hideFilterChips(panel) {
  if (typeof gsap === 'undefined' || prefersReducedMotion()) return;  // 減少動態：不隱藏 chip（維持靜態可見）
  const inners = filterChipInners(panel);
  // transition:'none'：.anchor-nav-inner 帶 navigation.css 的 `transition: all`（含 clip/translate）→ 直接 set
  // 會被 CSS transition 接管慢慢 hide，且後續 GSAP reveal 每幀寫入也被 transition 追著跑
  // （慢爬到一半再 snap，user 2026-06-07 看到的怪）。reveal 全程關 transition、結束 clearProps 還原。
  inners.forEach(el => gsap.set(el, { transition: 'none', ...filterChipHidden(el) }));  // 藏在下 → 純垂直從下滑入
}
let _chipRevealSTs = [];
// 子 tab chip 是否被「捲離 section」clip 收起（2026-07-13，比照 nav btn 的 scroll hide/reveal）：
// true 時離頁 playFilterChipsExit 不再重播（fromTo(0→100) 會先閃現一幀）；任何 reveal 路徑歸 false。
let chipsScrollHidden = false;
// 直向手機 tab 列固定在底 bar 上方（user 2026-10-28）：範圍外（hero／footer）不准揭——切分頁／初載的 reveal 路徑一律改成藏著、
// 等 setupSectionNavReveal 的範圍 trigger 進場才補播（chipsScrollHidden 同一套）。桌面／矮橫向恆 false
let chipsOutOfRange = false;
function playFilterChipsReveal(panel, { useScrollTrigger = false } = {}) {
  if (typeof gsap === 'undefined') return;
  if (chipsOutOfRange) { hideFilterChips(panel); chipsScrollHidden = true; return; }
  chipsScrollHidden = false;
  const inners = filterChipInners(panel);
  if (!inners.length) return;
  // 減少動態：chip 直接全顯，不滑入
  if (prefersReducedMotion()) { gsap.set(inners, { clearProps: 'clipPath,transition' }); return; }
  // 殺掉上一輪殘留的 chip ScrollTrigger + 進行中 tween：initial reveal 建的 once trigger 若 filter bar 還在
  // fold 外沒 fire，之後切換 instant-scroll 把它捲進視窗才 fire → 跟切換自己的 immediate reveal 打架，
  // 出現「慢慢爬到一半再 snap」。每次 reveal 前先清乾淨 → 單一 tween 乾淨跑完。
  _chipRevealSTs.forEach(st => st && st.kill());
  _chipRevealSTs = [];
  gsap.killTweensOf(inners);
  // transition:'none' 全程關掉（含 navigation.css 的 `transition: all` 對 clip/translate 的接管），
  // clearProps 在每個 chip tween 結束時還原 clip-path/translate(→全顯) + CSS transition。
  const play = () => {
    const els = Array.from(inners);
    const hid = els.map(el => filterChipHidden(el));
    gsap.set(els, { transition: 'none' });
    gsap.fromTo(els,
      { clipPath: (i) => hid[i].clipPath, translate: (i) => hid[i].translate },
      { ...NAV_CHIP_SHOWN, duration: DUR.slow, ease: EASE.enter, stagger: 0.08, overwrite: true, clearProps: 'clipPath,transition,translate' });
  };
  if (useScrollTrigger && typeof ScrollTrigger !== 'undefined') {
    const bar = panel.querySelector('.activities-filter-bar');
    _chipRevealSTs.push(ScrollTrigger.create({ trigger: bar || inners[0], start: 'top 90%', once: true, onEnter: play }));
  } else {
    play();
  }
}
// 離頁退場：sub-filter chip 各自 clip-path 收掉（reveal 的反向，套在 .anchor-nav-inner 本身 → 不裁旋轉角）。
// 回傳 Promise 給 playActivitiesExit 的 Promise.all await。transition:'none' 同 reveal 解 `transition:all` 衝突。
function playFilterChipsExit(panel) {
  if (typeof gsap === 'undefined') return Promise.resolve();
  if (prefersReducedMotion()) return Promise.resolve();  // 減少動態：不跑退場
  if (chipsScrollHidden) return Promise.resolve();  // 已被捲離 section 收起 → 重播 fromTo(0→100) 會先閃現一幀
  const inners = filterChipInners(panel);
  if (!inners.length) return Promise.resolve();
  _chipRevealSTs.forEach(st => st && st.kill());  // 殺殘留 reveal ST，免得退場時又 fire
  _chipRevealSTs = [];
  gsap.killTweensOf(inners);
  return new Promise(resolve => {
    const els = Array.from(inners);
    const hid = els.map(el => filterChipHidden(el));
    gsap.set(els, { transition: 'none' });
    // SHOWN→藏在下：向下滑出（reveal「從下滑入」的反向）；離頁後 element 隨 swap 銷毀不需還原
    gsap.fromTo(els,
      { ...NAV_CHIP_SHOWN },
      { clipPath: (i) => hid[i].clipPath, translate: (i) => hid[i].translate, duration: DUR.base, ease: EASE.exit, stagger: 0.06, overwrite: true, onComplete: resolve });
  });
}

// ── 左側 section nav 進場/退場──────────────────────
// hero 式 clip-reveal＝translate（獨立屬性，與 inner 的 inline rotate 共存）＋同步 clip-path 滑動揭露
// （navChipHidden，見 scroll-animate.js；旋轉角不裁、不疊鄰）、DUR.base + EASE.wipe + stagger。
// ⚠️ activities 專屬用「4 方向隨機」（user 2026-07-17，每顆固定一方向 navDir）；其他頁（faculty/admission/
//    courses 等）2026-07-17 統一 'bottom' 由下而上 → 本頁與它們刻意分歧，勿一起改回。
// 進場只在頁面初次載入（content section 進視窗）跑一次、
// 切左側分頁不重播；退場只在離頁且「已進場」才跑（沒滑到沒看過不閃）、fromTo 顯式起點 SHOWN（clearProps 後
// computed=none 補不間）、from:'end' 反向 stagger。⚠️ .anchor-nav-inner 帶 navigation.css `transition: all`（含 clip/translate）
// → 動畫期間 inner.style.transition='none' 免 CSS transition 追 GSAP 卡頓，跑完還原（hover/切分頁仍要那條 transition）。

// ⚠️ 手機直向：section 高度隨可見 panel 內容成長（切分頁換內容、封面圖非同步載入撐高卡片、大清單 lazy 續建、
//   accordion 展開）。桌面是固定 md:h-screen frame（內容在 box 內捲、section 不長高）故此 RO 不會 fire。
//   hide/reveal ScrollTrigger 是 init 時以「空 section(min-h:100vh)」量的 start/end（end 卡在空高的底 ≈1543）
//   → 不隨內容成長重算的話，onLeave(hide) 會在「捲到那條空高底線」就 fire＝清單還沒到底 nav 就 clip 收起
//   （user 2026-09-06；桌面因 frame 不長高無此問題）。RO 觀察 section 高度變化 → settle 去抖後 refresh 重算 end
//   到真底。debounce（非每幀）避開 accordion/marquee 動畫期間連續 resize 狂 refresh 掉幀。
function refreshTriggersOnGrow(section) {
  if (typeof ResizeObserver === 'undefined') return;
  let t = 0, lastH = 0;
  const ro = new ResizeObserver((entries) => {
    const h = Math.round(entries[0].contentRect.height);
    if (h === lastH) return;   // 寬度變／同高的雜訊不觸發
    lastH = h;
    clearTimeout(t);
    // 只重算掛在 section 上的 trigger（nav／底 bar 範圍）：全頁 ScrollTrigger.refresh() 會還原捲動、全部 trigger 重排，
    //   手機續建／展開讓 section 一直長高＝捲動中每次 ~880ms（4x 降速，user 2026-10-29「捲動卡」）
    t = window.setTimeout(() => {
      if (typeof ScrollTrigger !== 'undefined') ScrollTrigger.getAll().forEach(st => { if (st.trigger === section) st.refresh(); });
    }, 150);
  });
  ro.observe(section);
  registerPageCleanup(() => { clearTimeout(t); ro.disconnect(); });
}

function setupSectionNavReveal() {
  chipsOutOfRange = false;   // 模組旗標跨 SPA 換頁殘留 → 每次進頁先歸零，直向分支再依範圍設
  // 直向手機（user 2026-10-28）：nav＝畫面底 bar（lists.css .nav-bottom-bar），整條滑進滑出、chip 不另逐顆進退場（同 faculty）；
  // 子分頁 tab 列固定在底 bar 上方 → 範圍跟底 bar 同拍（hero 底過 100 才現、footer 頂過 75% 線收），逐 chip 進退沿用 scroll 收放那套
  const bottomBar = /** @type {HTMLElement|null} */ (document.querySelector('#activities-content-section .nav-bottom-bar'));
  if (bottomBar && SCCDHelpers.isBottomBarLayout()) {   // 直向＋iPad；橫向手機 nav 回 header 帶（10-30）
    bindMobileBottomBar(bottomBar);
    const sec = document.getElementById('activities-content-section');
    if (!sec || typeof ScrollTrigger === 'undefined') return;
    const panelNow = () => /** @type {HTMLElement | null} */ (document.querySelector('.activities-panel:not(.hidden)'));
    const st = ScrollTrigger.create({
      trigger: sec, start: 'top top+=100', end: 'bottom 75%',
      onToggle: (self) => {
        chipsOutOfRange = !self.isActive;
        const panel = panelNow();
        if (!panel) return;
        if (self.isActive) { if (chipsScrollHidden) playFilterChipsReveal(panel); }
        else { playFilterChipsExit(panel); chipsScrollHidden = true; }
      },
    });
    chipsOutOfRange = !st.isActive;
    refreshTriggersOnGrow(sec);   // end 要跟著清單長高重算，否則捲到「空 section 底線」就誤判離開範圍、tab 被收掉
    return;
  }
  if (typeof gsap === 'undefined') return;
  if (prefersReducedMotion()) {  // 減少動態：nav chip 不隱藏/不進退場，維持靜態可見
    // 橫向手機底部 tab 列的顯隱吃 nav gate 掛的 .lnav-revealed（landscape.css）→ 不綁 gate＝直接常駐顯示
    if (SCCDHelpers.isLandscapePhone()) document.getElementById('activities-content-section')?.classList.add('lnav-revealed');
    return;
  }
  const inners = Array.from(document.querySelectorAll('.activities-section-bar .activities-section-btn .anchor-nav-inner'));
  if (!inners.length) return;
  let navRevealed = false;
  const killTransition = () => inners.forEach(inner => { /** @type {HTMLElement} */ (inner).style.transition = 'none'; });
  killTransition();
  // activities 專屬：每顆固定一個隨機方向（reveal/hide 來回一致），其他頁統一 'bottom'（user 2026-07-17
  // 「activities 弄成 4 方向隨機」）。px 向量依當下寬高/角度、每次要藏重算（勿 cache）。
  const navDir = new Map(inners.map(inner => [inner, pickNavDir(inner)]));
  inners.forEach(inner => gsap.set(inner, navChipHidden(inner, navDir.get(inner))));

  // 矮橫向：nav 進 header fixed（landscape.css 5f，2026-07-10 比照 admission 5e）→ 嚴格 hero gate（bindLandscapeNavGate）
  const sectionEl = document.getElementById('activities-content-section');
  const isLandscapeGate = SCCDHelpers.isLandscapePhone();
  if (isLandscapeGate && 'IntersectionObserver' in window && sectionEl) {
    // 子分頁 tab 列固定在畫面底（landscape.css；user 2026-11-05 比照直向）→ 範圍跟 nav gate 同拍：gate 掛 .lnav-revealed（CSS 顯隱），
    // chip 逐顆進退沿用直向那套旗標（範圍外的 reveal 路徑先藏著、進範圍才補播）
    chipsOutOfRange = true;
    bindLandscapeNavGate(sectionEl, /** @type {HTMLElement[]} */ (inners), navDir, {
      revealedClass: 'lnav-revealed',
      onChange: (v) => {
        navRevealed = v;
        chipsOutOfRange = !v;
        const panel = /** @type {HTMLElement | null} */ (document.querySelector('.activities-panel:not(.hidden)'));
        if (!panel) return;
        if (v) { if (chipsScrollHidden) playFilterChipsReveal(panel); }
        else { playFilterChipsExit(panel); chipsScrollHidden = true; }
      },
    });
    // SPA 離頁退場（同下方非 gate 版）
    registerPageExit(() => new Promise(resolve => {
      if (typeof gsap === 'undefined' || !navRevealed) { resolve(); return; }
      gsap.killTweensOf(inners);
      killTransition();
      const hid = inners.map(inner => navChipHidden(inner, navDir.get(inner)));
      gsap.fromTo(inners,
        { ...NAV_CHIP_SHOWN },
        { clipPath: (i) => hid[i].clipPath, translate: (i) => hid[i].translate, duration: DUR.base, ease: EASE.wipe, stagger: 0, overwrite: true, onComplete: resolve });
    }));
    return;
  }

  // reveal/hide 可被 scroll 反覆觸發：捲離 main section→退場、捲回 main→重播進場（user 2026-06-27）。
  // navRevealed 旗標擋同態重播；hide 用 fromTo 顯式起點 SHOWN（clearProps 後 computed=none，GSAP 補不間）。
  // 子 tab chip 一併進出（user 2026-07-13「離開 main section 時也 clip 收起」）：hide 走 playFilterChipsExit
  // （chip 自身 clip、不裁旋轉角）後標 chipsScrollHidden；reveal 只在被 scroll 收過才補播
  // （初載/切分頁的 chip reveal 由 switchToSection 路徑負責，不雙播）。
  const visiblePanel = () => /** @type {HTMLElement | null} */ (document.querySelector('.activities-panel:not(.hidden)'));
  const reveal = () => {
    if (navRevealed) return;
    navRevealed = true;
    gsap.killTweensOf(inners);
    killTransition();
    gsap.to(inners, {
      ...NAV_CHIP_SHOWN, duration: DUR.base, ease: EASE.wipe, stagger: 0.02, overwrite: true, clearProps: 'clipPath,translate',
      onComplete: () => inners.forEach(inner => { /** @type {HTMLElement} */ (inner).style.transition = ''; }),
    });
    const panel = visiblePanel();
    if (panel && chipsScrollHidden) playFilterChipsReveal(panel);  // reveal 內部清 chipsScrollHidden
  };
  const hide = () => {
    if (!navRevealed) return;
    navRevealed = false;
    gsap.killTweensOf(inners);
    killTransition();
    const hid = inners.map(inner => navChipHidden(inner, navDir.get(inner)));
    gsap.fromTo(inners,
      { ...NAV_CHIP_SHOWN },
      { clipPath: (i) => hid[i].clipPath, translate: (i) => hid[i].translate, duration: DUR.base, ease: EASE.wipe, stagger: { each: 0.02, from: 'end' }, overwrite: true });
    const panel = visiblePanel();
    if (panel) {
      playFilterChipsExit(panel);   // chipsScrollHidden 此刻仍 false → 會跑；跑完標旗
      chipsScrollHidden = true;
    }
  };

  const section = document.getElementById('activities-content-section');
  if (!section || typeof ScrollTrigger === 'undefined') {
    reveal();
  } else {
    // trigger 在 #activities-content-section（#page-content 內）→ cleanupPageModules 換頁時一併 kill，不洩漏
    // enter/leave 兩向都接：捲到 footer 離開 main → hide；從 footer 回 main → reveal（hero 側同理）
    ScrollTrigger.create({
      trigger: section, start: 'top 90%', end: 'bottom 10%',
      onEnter: reveal, onLeave: hide, onLeaveBack: hide,
      // 從 footer 往上回到內容區：mandatory 下 accordion 撐高>1 屏時 section 變 oversized snap area，
      // 從下方只停在 section 底部（切掉上面 filter bar/年份/accordion 頂）→ JS 補一刀捲回頂端對齊點。
      // ⚠️ 只在 **mandatory** 下補（activities 2026-06-28 已改 snap-proximity）：proximity 不會把你困在底部、
      //    也不該在「使用者從 footer 往上捲想讀 list 下半」時硬把人拉回 section 頂（那會變成新的擾民跳動）。
      //    桌面 snap-only（手機無 snap）；reduced-motion 此函式已 early-return。
      // onEnterBack（從 footer 往上回到內容區）只重播 nav chip，**不補捲回 section 頂**（user 2026-06-29 拍板拿掉）。
      // 為何不補捲：#activities-content-section 是 oversized snap area（比視窗高），CSS Scroll Snap §5.2.2 本來就讓它整段
      //   可自由捲——從 footer 往上會先停在「section 底對齊視窗底」再自由往上讀，不會困在底部切掉上面。原本這段
      //   scrollSectionIntoView 補捲是為「舊的 mandatory 困頂假設」加的，§5.2.2 下多餘，且會在「從 footer 往上想讀 list
      //   下半」時硬把人彈回頂＝user 報的「往上捲回來卡頓 / 又把 section 移回去」。拿掉後讓 §5.2.2 自由捲 + 邊界
      //   （section 頂 / footer / hero）乾淨吸附。scrollSectionIntoView 仍用於 deep-link 無 item / sub-filter / tab 切換。
      onEnterBack: reveal,
    });
    // 初載已在視窗內：ScrollTrigger 不補 fire onEnter，手動播一次
    if (section.getBoundingClientRect().top < window.innerHeight * 0.9) reveal();

    refreshTriggersOnGrow(section);
  }

  // SPA 離頁退場（與 scroll hide 同動畫，但 onComplete resolve 給 page-exit await）
  registerPageExit(() => new Promise(resolve => {
    if (typeof gsap === 'undefined' || !navRevealed) { resolve(); return; }
    gsap.killTweensOf(inners);
    killTransition();
    const hid = inners.map(inner => navChipHidden(inner, navDir.get(inner)));
    gsap.fromTo(inners,
      { ...NAV_CHIP_SHOWN },
      { clipPath: (i) => hid[i].clipPath, translate: (i) => hid[i].translate, duration: DUR.base, ease: EASE.wipe, stagger: { each: 0.02, from: 'end' }, overwrite: true, onComplete: resolve });
  }));
}

// 桌面 inner-scroll box 幾何改純 CSS（2026-06-30 通用化，見 css/components/lists.css .inner-scroll-* class）：
// box 高度固定填滿 [header+pad, 100vh−pad]、頂部對齊 → 不再 JS 量 nav 寫 --activities-box-*（原 sizeContentBoxToNav 已移除）。

// （2026-09-05）舊 initBoxSnapHandoff（box 邊界兩段手勢閘交棒 window，2026-06-30/07-04）已退役：
// 改為 bindFrameScrollSplit 空間分區模型——col 1-3 nav 欄捲 window（去 footer/hero）、col 4 起一律內部捲
// （box 到邊界不外溢＝lists.css overscroll-behavior: contain）。短 panel 放行給 window 的守衛沿用。

// 進場 render 的起跑時機：「hero 播完」或「使用者往下捲向內容區」兩者先到就 resolve（只一次）。
// 原本只等 hero 播完(~1.7s)才建 exhibitions list DOM → hero loading 期間就往下捲會撞到「list 還沒建」的空 panel
// （user 2026-09-09）。改成 race：沒捲（看 hero）→ 照舊等 waitForHeroAnimDone、不搶 hero 主執行緒；hero 期間往下捲
// → 立即起跑 render（此時 hero 已捲離視窗、就算 render 搶幀也看不到 hero 卡頓）＝list 以最快速度跑出來。listener 進 cleanup。
function whenHeroDoneOrScrolledToward() {
  return new Promise(resolve => {
    let done = false;
    const sectionEl = document.getElementById('activities-content-section');
    const finish = () => { if (done) return; done = true; window.removeEventListener('scroll', onScroll); resolve(); };
    // section 頂進入視窗 ~0.9 屏內（scrollY≳10vh，避開 jitter）＝使用者明確往下要看內容 → 起跑
    const onScroll = () => { if (sectionEl && sectionEl.getBoundingClientRect().top < window.innerHeight * 0.9) finish(); };
    window.addEventListener('scroll', onScroll, { passive: true });
    registerPageCleanup(() => window.removeEventListener('scroll', onScroll));
    waitForHeroAnimDone().then(finish);
    onScroll();  // 初查：極短 hero / restore-scroll 已在視窗內即刻起跑
  });
}

// fromUserNav：true=使用者點連結的 SPA 導航（首頁 floating 活動海報）；false=初始載入 / refresh / 上一頁下一頁。
// 只有 fromUserNav 才播 ?item= 的「捲到 item + flash + 展開 accordion」導航動畫，refresh 視為全新頁面（只套 ?section= 分頁，不重播）。
// unlock：deep-link 呈現完的解鎖鑰匙（main-modular 換頁 init 時取好傳入，見 deeplink-lock.js）
export function initActivitiesSectionSwitch(defaultSection = 'general', fromUserNav = false, unlock) {
  const btns = document.querySelectorAll('.activities-section-btn');
  if (btns.length === 0) return;

  // btn 色塊貼文字寬（CMS label 折行時盒不 hug 最長行）＝四頁共用 helper，見 section-switch-helpers
  bindNavBtnFit(btns);
  // 初始隨機角＋桌面 hover 抽新角（離開保持；click 由 setActiveNavBtn 桌面沿用當前角）
  bindNavBtnSpin(btns);

  registerPageExit(playActivitiesExit);

  // 左側 section nav clip-path 進場（section 進視窗 once）+ 離頁退場，比照 faculty nav
  setupSectionNavReveal();

  // hover-dim 只在滑鼠真的移動後才生效（打開短 list 捲到頂→cursor 底下換 item 不誤觸半透明）
  initHoverDimMoveGuard(document.getElementById('activities-content-section'));

  // 滾輪分區：col 1-3 捲 window（去 footer/hero）、col 4 起內部捲（box 邊界不外溢），見 section-switch-helpers；
  // 右欄捲到底／頂再滾＝下一／上一步（bindSteps）
  bindFrameScrollSplit(document.getElementById('activities-content-section'), bindSteps(btns));

  // SPA 換頁後 DOM 重建，需重置 loaded 狀態讓資料重新載入（DOM 已換、但資料快取跨頁保留＝秒開）
  Object.keys(loaded).forEach(k => delete loaded[k]);
  degreeShowLoad = null;   // 畢業展子清單同理（DOM 已換＝要重 render；資料快取在 source 層保留）
  // P1-4：進頁**不清** single-flight cache（回訪 render 吃舊值＝秒開）；只 ++visit epoch，讓 post-hero revalidate 只背景重抓「上次 visit」的 key。
  beginActivitiesVisit();
  // 模組級旗標跨 SPA 換頁不會自動清。若上次離頁時某 switch 被導航打斷（exit 動畫被 cleanup 殺、
  // onComplete 沒跑→Promise 永不 resolve→finally 沒跑），switching 會卡 true 擋掉本頁所有 panel 載入。
  // 重新進頁 DOM 全新、沒有進行中的 switch → 一律歸零。
  switching = false;
  subFilterSwitching = false;
  chipsScrollHidden = false;  // 上次離頁時若正被 scroll 收起，旗標殘留會擋掉新頁第一次 chip exit
  userSwitchedSection = false;
  // 上次離頁時 switch 被打斷的殘留佇列：內含舊頁已 detach 的 btns NodeList，被新頁第一次 switch 的
  // finally 消費會切去過期 section＋active 樣式寫到死節點 → 一併歸零
  pendingSwitch = null;
  currentSwitchPromise = null;
  leavingPage = false;

  // 暴露給 industry reference 按鈕使用（避免循環 import）；頁內 ref 跳轉同樣是 deep-link 呈現 → 上鎖，navigateToItem 呈現完解
  window.__sccdNavigateToItem = (section, itemId) => { lockForDeepLink(); return navigateToItem(section, itemId); };

  // ?section= / ?item= deep-link：只有從首頁 floating 卡片點進來的 SPA 導航（fromUserNav）才套指定 section + 跑導航動畫。
  const params = readParams('activities');   // 分頁已換回內部代號（網址列是 slug，js/config/slugs.js）
  // 轉向重載留在當前分頁（含展演／參訪子類型；ui/orientation-restore.js）：分頁呈現完 ?section= 就被清掉，重載只能靠這裡
  const restored = takeOrientationRestore('activities');
  keepOnOrientationReload('activities', () => {
    const section = /** @type {HTMLElement|null} */ (document.querySelector('.activities-section-btn.active'))?.dataset.section || null;
    const type = section ? /** @type {HTMLElement|null} */ (document.querySelector(`#${section}-type-filter .active`))?.dataset.type || null : null;
    return { section, type };
  });
  // 瀏覽器上一頁回到「從畢業展清單點卡離開」的那筆紀錄（initExhibitionsTypeFilter 寫進 history.state；refresh 由 router 清掉）
  // → 比照舊 ?section=degree-show 連結：開展演＋切畢業展子分頁、hero 後捲到清單（user 2026-10-20）
  const backToDegreeShow = !fromUserNav && history.state?.restore === 'degree-show';
  if (backToDegreeShow) params.set('section', 'degree-show');
  const hasDeepLink = params.has('section');

  if (hasDeepLink && (fromUserNav || backToDegreeShow)) {
    let initialSection = params.get('section') || defaultSection;
    // 畢業展 2026-09-29 併入展演子分頁：舊連結（DSD 詳細頁返回鈕、網站地圖 activities?section=degree-show）
    // → 開展演、再切到畢業展子分頁
    const toDegreeShowTab = initialSection === 'degree-show';
    if (toDegreeShowTab) initialSection = 'exhibitions';
    const initialItem = params.get('item');
    // 清單縮圖延到導航呈現完才預載（hero 期間就建清單＝跟 banner 搶頻寬，見 gateListImagesUntil）；
    // 必須在 switchToSection 之前掛（首批 render 就要吃到）
    let releaseListImgs;
    gateListImagesUntil(new Promise(r => { releaseListImgs = r; }));
    const initSwitchPromise = switchToSection(initialSection, btns, false, true);
    const degreeShowTabDone = toDegreeShowTab ? initSwitchPromise.then(() => selectExhibitionsType('degree-show')) : null;
    // deep-link 進場後同樣預暖其餘分頁資料，讓後續手動切換免等網路
    initSwitchPromise.then(() => prefetchOtherActivitiesData()).then(() => revalidateActivitiesData());
    // 等 hero 進場才往下捲（waitForHeroAnimDone；封頂 ~0.9s = hero 多組時不等全播完免「卡在 hero 太久」，user 2026-06-27；對齊 curriculum）。
    // 手機也適用：hero-animation playMobileHeroEntrance 跑「看得見的」.hero-mobile-* 進場後才 signal
    // （2026-06-12 起；先前手機 hero 靜態、等的是隱藏桌面 timeline ＝ 白等，曾短暫改成跳過）。
    if (initialItem) {
      // ⚠️ hide/unhide 順序反轉 race（2026-09-10 user 實機「早期 item deep-link 整片空白」）：下方 cv:hidden 要等
      // initSwitchPromise（Directus fetch+render）才掛上，解除卻只有 heroDone 與首次互動兩個觸發——手機弱網
      // fetch 比 hero 慢時變成「先 unhide（容器還沒 hide＝no-op）→ 後 hide」＝掛上後永遠沒人解除，清單
      // cv:hidden＋釘高＝一整片空白。旗標：heroDone／互動已過就不再 hide（headless 本地快取 fetch 恆先完成，
      // 重現不出來——實機弱網才會翻面）。
      let lazyHideArmed = true;
      // deep-link 自動導航：rows 進場「init 即完成」不等 ScrollTrigger（比照 curriculum deepLinkAutoNav 通則）。
      // 否則目標 row 的 reveal 捲到才觸發，落地後 highlight 還要乾等 reveal ~0.6-0.8s（實測手機 618ms / 桌面 800ms）。
      // hero 期間於畫面外直接定位完成（清 inline transform 即 revealed 態）；之後 ScrollTrigger onEnter
      // 對已 reveal rows 再 tween 0→0 無視覺影響。手機 filter bar 也先收掉，省 navigateToItem 內 350ms 收合等待。
      initSwitchPromise.then(() => {
        const panel = document.getElementById(`panel-${initialSection}`);
        if (!panel) return;
        if (typeof gsap !== 'undefined') {
          const rows = panel.querySelectorAll('.list-reveal-row');
          if (rows.length) snapRowsShown(rows);  // Part 1：CSS 直達終態（清 inline transform；無 GSAP）
          // 斑馬底色遮罩（setupAdmissionReveal 蓋的）也直接到位：揭露它的 ScrollTrigger 綁 window，
          // inner-scroll box 捲動不會驅動它 → onEnter 沒 fire 時底色永遠不出來
          /** @type {NodeListOf<HTMLElement>} */ (panel.querySelectorAll('.list-item.list-item-zebra')).forEach(it => clearZebraCover(it));
        }
        panel.querySelectorAll('.list-item[data-pre-reveal]').forEach(it => it.removeAttribute('data-pre-reveal'));
        const filterBar = /** @type {HTMLElement | null} */ (panel.querySelector('.activities-filter-bar'));
        if (window.innerWidth < 768 && filterBar) filterBar.classList.add('bar-hidden');
        // 2026-09-10：「建到目標」提前到 hero 播放期間並行——原本在 navigateToItem（hero 播完才開始建），
        // 深目標要再建 1~3s 才起捲＝user「在 hero 停留比 loading 久」。binds 已 defer（建批只 render）＝
        // 分幀建構不再産生 150~250ms 長幀、不砸 hero。同目標 promise 共用、navigateToItem 直接接手等同一份。
        // hero 平滑（user 2026-09-10「deep-link 的 hero 沒單獨進頁 smooth」）：建構期間清單容器設
        // content-visibility:hidden＝插入不觸發 recalc/layout（渲染管線整棵跳過），hero 零建構成本；
        // heroDone 才解除、一次付清全量 recalc（在捲動起跑前，單次 ~百 ms 級）。⚠️與 09-01 撤回的 cv:auto
        // 不同：hidden 讀幾何不強制渲染（回 0，marquee 0 寬 bail 本就處理）、且只活在 deep-link hero 窗口。
        // contain-intrinsic-size 釘住現高＝隱藏期間 fold 下方不塌（scrollbar 長度不跳）。
        panel.querySelectorAll('[data-lazy-list]').forEach(c => {
          const el = /** @type {HTMLElement} */ (c);
          if (lazyHideArmed) {   // heroDone/互動已解除過就不再 hide（順序反轉 race，見上方旗標註解）
            el.style.containIntrinsicSize = `auto ${el.offsetHeight}px`;
            el.style.contentVisibility = 'hidden';
          }
          const fn = /** @type {any} */ (el)._lazyRenderAll;
          if (typeof fn === 'function') fn(`item-${initialItem}`);
        });
      });
      // deep-link 導航序列（hero wait＋平滑捲＋展開）比 1.6s 長 → gate 住 data-loader 的 deferred 量測/綁定，
      // settle（navigateToItem resolve 後再等捲動+展開+reveal ~2.5s）才放行，量測不撞可視動畫窗口。
      // navigateToItem 的 smooth 路徑在排程 scrollWindowNoSnap 後即 resolve，所以要補固定緩衝。
      let settleListWork;
      deferListWorkUntil(new Promise(r => { settleListWork = r; }));
      // 解除清單 content-visibility:hidden（見上 hide 處）：①heroDone（navigateToItem 要讀目標位置，必須先回
      // 渲染樹）②hero 期間使用者主動互動（wheel/touch/key）＝可能往下看清單，立即解除免看到空白（idempotent）
      const unhideLazyLists = () => {
        lazyHideArmed = false;   // 之後（慢 fetch 晚到）的 hide 一律跳過——沒有第二次解除機會
        document.querySelectorAll(`#panel-${initialSection} [data-lazy-list]`).forEach(c => {
          const el = /** @type {HTMLElement} */ (c);
          el.style.contentVisibility = '';
          el.style.containIntrinsicSize = '';
        });
      };
      ['wheel', 'touchstart', 'keydown'].forEach(ev => {
        window.addEventListener(ev, unhideLazyLists, { once: true, passive: true, capture: true });
        registerPageCleanup(() => window.removeEventListener(ev, unhideLazyLists, { capture: true }));
      });
      // 有 ?item= → navigateToItem smooth:true：平滑捲到該項目 → 捲到位 delay 才展開 accordion
      waitForHeroAnimDone().then(() => {
        unhideLazyLists();
        return navigateToItem(initialSection, initialItem, { smooth: true, unlock });
      })
        .finally(() => setTimeout(() => { settleListWork(); releaseListImgs(); }, 2500));
    } else {
      // 沒指定 item → 只平滑捲到 list section，不做 highlight
      const scrolled = waitForHeroAnimDone().then(() => new Promise(resolve => {
        const sectionEl = /** @type {HTMLElement | null} */ (document.getElementById('activities-content-section'));
        scrollSectionIntoView(sectionEl, 'smooth', () => resolve(undefined));  // deep-link：hero 跑完平滑捲到 section（無併發 reveal）
      }));
      // 捲到位（舊 ?section=degree-show 連結再加切完畢業展子分頁）＝呈現完成 → 解除操作鎖
      Promise.all([scrolled, degreeShowTabDone]).then(unlock).finally(releaseListImgs);
    }
  } else {
    // refresh / 直接開連結 / 上一頁下一頁（fromUserNav=false）：清掉 deep-link query（URL 變乾淨）+ 停在 default section
    // ＝「直接點 activities 分頁的樣子」（user 2026-06-04），不停在 ?section= 指定的分頁也不導航
    if (hasDeepLink) history.replaceState(history.state, '', window.location.pathname);
    // ⭐fetch 提前：hero 進場時就先抓 exhibitions 資料填快取（跟 hero 並行、fetch 不搶主執行緒），
    // 這樣下面 hero 播完 switchToSection→render 時直接命中快取，不必再等 ~1.1s fetch（原本 fetch 也被 defer 在 gate 後）。
    prefetchExhibitionsData();
    // 初載 list 的 fetch+render+setup 預設延到 hero 進場動畫跑完才做（user 2026-08-28）：activities 是唯一在 init 就
    // 同步 render 整個 section 清單的 .hero-rand-grid 頁，這坨跟 hero 的 randomizeHeroLayout live build（cache
    // 是 in-memory Map、reload 必重建）疊在同一主執行緒窗口 → hero 卡片/文字進場卡頓（其他頁沒這個並發）。
    // list 在 fold 外、reveal 已 scroll-gated → 晚 ~1.7s load 不可見無感。⭐但 hero loading 期間就往下捲的人會撞到
    // 「list 還沒 render」的空 panel（user 2026-09-09）→ 改用 whenHeroDoneOrScrolledToward：hero 播完 OR 使用者
    // 往下捲向內容區 兩者先到就起跑（沒捲＝維持不搶 hero；捲了＝hero 已離視窗、render 搶幀看不到）＝空窗人立即補上。
    whenHeroDoneOrScrolledToward()
      // 使用者已在 hero 期間手動切換 → init switch 讓路（否則之後硬切回 default 覆蓋使用者選擇）
      .then(() => {
        if (userSwitchedSection) return undefined;
        if (!restored?.section) return switchToSection(defaultSection, btns, false, true);
        const r = switchToSection(restored.section, btns, false, true, restored.type || undefined);
        centerSectionNavBtn(restored.section);   // 手機底 bar：還原的分頁捲到中間（同點擊）
        return r;
      })
      // 預設分頁進場後，閒置序列預暖其餘分頁資料（見 prefetchOtherActivitiesData）→ 之後切換免等網路
      .then(() => prefetchOtherActivitiesData())
      // P1-4：warm 完再背景 revalidate 上次 visit 的 key（post-hero、序列、避開進場窗口）→ 新內容供本次瀏覽後續與下次進頁
      .then(() => revalidateActivitiesData());
  }

  btns.forEach(btn => {
    btn.addEventListener('click', () => {
      const section = btn.getAttribute('data-section');
      userSwitchedSection = true;
      if (!btn.classList.contains('active')) scrollToSectionTopNow(document.getElementById('activities-content-section'));
      switchToSection(section, btns, true);
      // 手機 section nav 是水平 scroll strip（9 顆，overflow-x:auto）：點到的 btn 可能被捲到部分出界
      // → 捲 strip 讓它落在畫面中間（user 2026-07-03，比照 curriculum 但改置中）。
      centerSectionNavBtn(section);
    });
  });
}

// ── 捲完接下一段（user 2026-11-04「跟 about 一樣：有 tab 先跑完 tab 的內容再到下一個 nav，也要 snap」）──
// 一次仍只顯示一段（lazy render 不動）；步驟＝nav 順序、有子分頁的展開：展演（特設→畢業展→常設）→ 工作營 → … → 參訪（出訪→來訪）→ …
// 只有真桌面：右欄捲到底／頂之後新的一下滾輪（bindFrameScrollSplit steps）。直向手機不做（user 2026-11-05：資料多、
// 手機要接續得大改結構）＝清單照常捲、換段靠底 bar。往下進段＝第一個子分頁、往上進＝最後一個（同 about／curriculum），都落在新段頂
function actSteps() {
  return [...document.querySelectorAll('.activities-section-btn')].flatMap(navEl => {
    const nav = /** @type {HTMLElement} */ (navEl);
    const s = nav.dataset.section;
    const types = /** @type {HTMLElement[]} */ ([...document.querySelectorAll(`#${s}-type-filter .${s}-type-btn`)]);
    return types.length ? types.map(type => ({ nav, type })) : [{ nav, type: /** @type {HTMLElement|null} */ (null) }];
  });
}
/** @param {ReturnType<typeof actSteps>} steps */
const stepIndex = (steps) => steps.findIndex(s => s.nav.classList.contains('active') && (!s.type || s.type.classList.contains('active')));
// 清單還在 lazy 續建＝還沒到真的底：不往下一段（user 2026-11-04「滑到最底部才可以去下一段」）
const listPending = () => [...document.querySelectorAll('.activities-panel:not(.hidden) [data-lazy-list]')]
  .some(c => c.getClientRects().length && /** @type {any} */ (c)._lazyPending?.());
// 捲動換段＝新的 active 抽新角（同 about scroll-spy；桌面 setActiveNavBtn／子分頁點擊沿用 inline 當前角）
/** @param {HTMLElement|null} el */
const rerollNavRot = (el) => el?.querySelectorAll('.anchor-nav-inner').forEach(i => { /** @type {HTMLElement} */ (i).style.transform = `rotate(${SCCDHelpers.getRandomRotation()}deg)`; });
/** @param {NodeListOf<Element>} btns @param {number} k */
function goStep(btns, k) {
  const to = actSteps()[k];
  if (!to || switching || subFilterSwitching) return;
  if (k > stepIndex(actSteps()) && listPending()) return;
  if (to.nav.classList.contains('active')) {
    if (to.type && !to.type.classList.contains('active')) { rerollNavRot(to.type); to.type.click(); }
    return;
  }
  rerollNavRot(to.nav);
  rerollNavRot(to.type);
  const section = /** @type {string} */ (to.nav.dataset.section);
  userSwitchedSection = true;
  scrollToSectionTopNow(document.getElementById('activities-content-section'));   // 直向手機：同點底 bar nav
  switchToSection(section, btns, true, false, to.type?.dataset.type);
  centerSectionNavBtn(section);
}
/** @param {NodeListOf<Element>} btns */
function bindSteps(btns) {
  return {
    has: (/** @type {number} */ dir) => { const steps = actSteps(), i = stepIndex(steps); return i >= 0 && !!steps[i + dir]; },
    go: (/** @type {number} */ dir) => goStep(btns, stepIndex(actSteps()) + dir),
  };
}
// 換段落在指定子分頁（往上進＝最後一個）：panel 還藏著＝直接擺好，跟著整段一起進場（不另播子分頁退/進場）。
// 同 exhibitions／visits 的子分頁點擊（init*TypeFilter）少了動畫與捲動
/** @param {string} section @param {string} type */
async function presetSubType(section, type) {
  const btns = /** @type {HTMLElement[]} */ ([...document.querySelectorAll(`#${section}-type-filter .${section}-type-btn`)]);
  const btn = btns.find(b => b.dataset.type === type);
  if (!btn || btn.classList.contains('active')) return;
  if (type === 'degree-show') await ensureDegreeShowLoaded().catch(() => {});   // 失敗＝空清單，再點 tab 會重試
  btns.forEach(b => {
    const on = b === btn;
    b.classList.toggle('active', on);
    const inner = /** @type {HTMLElement|null} */ (b.querySelector('.anchor-nav-inner'));
    if (inner) inner.style.background = on ? currentSectionColor : '';
    const t = b.dataset.type;
    const list = document.getElementById(t === 'degree-show' ? 'degree-show-list' : `${section}-list-${t}`);
    if (list) list.style.display = on ? '' : 'none';
  });
  const group = document.querySelector(`#panel-${section} .panel-desc-group`);
  group?.querySelector('.panel-desc.active')?.classList.remove('active');
  group?.querySelector(`.panel-desc[data-desc-type="${type}"]`)?.classList.add('active');
}

// P1-3：資料層失敗（三層鏈連 last-known-good 都沒有）時 panel 的錯誤態，比照 search empty-state 置中。
// 再點分頁鈕會 delete loaded[] + 清此元素 → 自動重試（不需 retry 按鈕）。
function showPanelLoadError(section) {
  const panel = document.getElementById(`panel-${section}`);
  if (!panel) return;
  let el = /** @type {HTMLElement | null} */ (panel.querySelector('.panel-load-error'));
  if (!el) {
    el = document.createElement('div');
    el.className = 'panel-load-error';
    el.style.cssText = 'min-height:60vh; display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center;';
    el.innerHTML = '<p class="text-s">Failed to load</p><p class="text-s">載入失敗，請稍後再試</p>';
    panel.appendChild(el);
  }
  el.style.display = 'flex';
}

// Part 4-1：wrapper 存進行中那輪的 promise；guard 命中回傳它（原本回 undefined → navigateToItem 的 await 形同虛設）。
// type：落在該段的哪個子分頁（捲完接下一段往上進＝最後一個，見 goStep）；不給＝維持該段上次的子分頁
function switchToSection(section, btns, shouldScroll, isInitial = false, type = undefined) {
  // P2-4 latest-wins：動畫期間連點記下最後一個，finally 收尾接手（中間的丟棄）→ 點擊不再被整顆吞
  if (switching) { pendingSwitch = { section, btns, shouldScroll, type }; return currentSwitchPromise; }
  currentSwitchPromise = _switchToSection(section, btns, shouldScroll, isInitial, type);
  return currentSwitchPromise;
}
async function _switchToSection(section, btns, shouldScroll, isInitial = false, type = undefined) {
  const currentPanel = /** @type {HTMLElement | null} */ (document.querySelector('.activities-panel:not(.hidden)'));
  const targetId = `panel-${section}`;
  // 已 active 同 panel：跳過退場/進場動畫；如果是 click（shouldScroll）仍 scroll 對齊 anchor。
  // ⚠️ loaded[section] 守衛：上次載入失敗（loaded 已 delete、panel 顯示錯誤態）時**不** early-return，往下重試。
  if (currentPanel && currentPanel.id === targetId && !isInitial && loaded[section]) {
    if (shouldScroll) {
      const sectionEl = /** @type {HTMLElement | null} */ (document.getElementById('activities-content-section'));
      scrollSectionIntoView(sectionEl);
    }
    return;
  }

  switching = true;
  // 八輪 Part 1-A：切換忙碌旗標（時間戳）→ idle builder 讓路直到 reveal 大致跑完（exit0.4＋空拍0.15＋build＋reveal0.9≈2s；
  //   2500 寬鬆蓋過、到時自動失效＝不必 thread reveal onDone）。window 旗標避免循環 import（見檔頭註解）。
  /** @type {any} */ (window).__sccdActSwitchBusyUntil = performance.now() + 2500;
  document.getElementById(targetId)?.querySelector('.panel-load-error')?.remove();  // P1-3：重試時先清掉上次錯誤態

  // ⚠️ try/finally：第 5 步把 rows 推到 yPercent:100 (hidden)，第 8 步才 reveal 回 yPercent:0。
  //    若中間第 3 步 await loadPromise 拋錯（fetch 被瀏覽器在 SPA 換頁時 cancel / JSON parse 失敗），
  //    reveal 永遠不會跑 → rows 卡在 yPercent:100 看不到（user 看到 desc/filter 卻沒 list cards），
  //    且 switching=true 永遠不重置 → 下次切 panel 全被擋。finally 保證 reveal + switching reset 兩個必跑
  let target = null;
  try {
    // 0. 只預暖「資料」不 render：section JSON 早在 init 後由 prefetchOtherActivitiesData 序列預暖，
    //    這裡對冷快取情境（落地就秒點分頁）再補一發 fire-and-forget（single-flight，命中快取零成本），
    //    讓 fetch 仍與退場動畫並行。
    //    ⚠️ loadPanel（render+bind+ScrollTrigger.refresh）**不再**與退場並行（2026-09-01 改序）：
    //    fetch 被預暖吸收後，並行 render 省不到時間、只會把首次 render 的 long task 疊進退場幀間
    //    ＝收起動畫掉幀、零散色塊凍在半路才隨 display:none 消失（user 回報「殘餘幾個框才消失」）。
    //    改為退場跑完才 render，退場獨佔主執行緒；代價只有冷快取時多等 fetch 尾巴。
    if (!loaded[section]) prefetchOtherActivitiesData();

    // 0b. 切按鈕 active 立即生效（隨機顏色 + 旋轉；user 2026-09-29，同 about：點下去 nav 就換，不等右欄退場）。
    //     只動 nav 狀態、不碰 panel → 跟退場並行無干擾
    const { color } = setActiveNavBtn(btns, section, 'data-section');
    currentSectionColor = color;

    // 1. 退場（首次 init 跳過；切到同 panel 也跳過）
    //    degree-show cards 已加 .list-reveal-row，與其他 panel 統一走 playAdmissionPanelExit；
    //    sub-filter chip 不是 .list-reveal-row → 另用 playFilterChipsExit 讓舊 panel 的 chip 也一起收掉
    //    （chip 自身 clip-path，不裁旋轉角；user 2026-06-07「切分頁時 filter btn 也要出場」）。並行 await。
    if (!isInitial && currentPanel && currentPanel.id !== targetId) {
      await Promise.all([
        playAdmissionPanelExit(currentPanel, { viewportCull: true }),
        playFilterChipsExit(currentPanel),
        exitRows(noResultRowsOf(currentPanel), { dur: DUR.base }),
      ]);
      // 八輪 Part 1-B 空拍：exit 跑完給一幀喘息＋乾淨空白，避免緊接的 loadPanel(render+bind+accordion) 同步大塊
      //   疊進 exit 尾幀＝收起動畫掉幀。想更舒緩只調 SWITCH_BEAT_MS。
      await new Promise(r => setTimeout(r, SWITCH_BEAT_MS));
    }

    // 3. 退場結束才 fetch(命中快取)+render（見 step 0 註解；已載入的 panel 此步為 no-op）
    await loadPanel(section);
    if (type) await presetSubType(section, type);   // panel 還藏著：子分頁先擺好、下面 setup 一起藏一起揭

    // 4. 拿到 target panel（還是 .hidden 狀態，setup 先跑）
    target = /** @type {HTMLElement | null} */ (document.getElementById(targetId));

    // 5. 進場 setup：在 showPanel 前完成 yPercent:100 推送，避免 panel 顯示後才 set 造成 1 frame 閃爍
    //    .hidden 上的 element 仍可 wrap clip-reveal-wrapper + gsap.set（GSAP 不在乎 visibility）
    // limit 64 ≈ 一屏 row 數上限（~14 item×4 row）+ cull MARGIN 緩衝：大清單只藏會被看到的，見 setupAdmissionReveal
    // 換子分頁＝搜尋清空（user 2026-10-01）；target 還 .hidden＝還原不會被畫出來，接著 setup 重新藏起
    if (target) clearSearch(targetId);
    if (target) setupAdmissionReveal(target, { hide: true, limit: 64 });
    // filter chip（exhibitions/visits sub-tab）改 chip 自身 clip-path reveal，先收起
    if (target) hideFilterChips(target);

    // 6. 切 panel 顯示
    target = /** @type {HTMLElement | null} */ (showPanel('.activities-panel', targetId));
    if (target) {
      // 收起 target panel 內遺留的 open accordion（avoid「切到別的 panel 再切回來時 accordion 仍打開」殘留體驗）
      resetListAccordionsInPanel(target);
      // 同步所有 active filter btn 的顏色
      target.querySelectorAll('.activities-filter-btn.active').forEach(btnEl => {
        const btn = /** @type {HTMLElement} */ (btnEl);
        const inner = /** @type {HTMLElement | null} */ (btn.querySelector('.anchor-nav-inner'));
        if (inner) {
          inner.style.background = currentSectionColor;
          inner.style.transform  = '';
        } else {
          btn.style.background = currentSectionColor;
        }
      });
    }

    // 7. Scroll to section（點擊時才 scroll，初始載入不 scroll）
    //    分頁切換一律 instant scroll：同步一次到位，免疫捲動途中被 reveal 的 ScrollTrigger.refresh 凍結在半路
    if (shouldScroll) {
      const sectionEl = /** @type {HTMLElement | null} */ (document.getElementById('activities-content-section') || document.getElementById('library-content-section'));
      if (sectionEl) scrollSectionIntoView(sectionEl, 'instant');
    }
  } catch (err) {
    console.error('[activities-section-switch] switchToSection error:', err);
    // loadPanel 失敗時把 loaded[] 旗標清掉，user 重切回此 panel 才會再試 fetch
    delete loaded[section];
    // P1-3：資料層三層鏈全失敗（連 last-known-good 都沒有）→ 顯示錯誤態。loadPanel throw 時 step 6 沒跑、panel 仍 .hidden，先 showPanel 顯示出來。
    showPanel('.activities-panel', targetId);
    showPanelLoadError(section);
  } finally {
    // 8. 進場 reveal — 無論成不成功都跑，否則 rows 卡 yPercent:100。
    //    useScrollTrigger 跟 isInitial 綁（對齊 admission-section-switch 的正確做法）：
    //    - 初次 init（isInitial=true）：list 在 hero 下方 fold 外 → 用 ScrollTrigger 等捲到才播（reveal on scroll）。
    //    - 分頁切換（isInitial=false）：step 7 instant scroll 已把 list 推進 viewport 頂；此時若仍用 ScrollTrigger，
    //      onEnter 對「建立當下就已在視窗內」的元素觸發不可靠（有時 fire 有時不）→ 卡 yPercent:100 不進場
    //      （= user 回報「有時 activities list 沒進場動畫」）。改 false 走 master-timeline 立即播，必定 reveal。
    if (target) {
      // ⚠️ 初載也走「master-timeline 一次全揭」（useScrollTrigger:false），不用 ScrollTrigger lazy reveal：
      //    桌面清單在 `.inner-scroll-scroll-col` 內「內捲」（window 幾乎不動），但 reveal 的 ScrollTrigger 綁
      //    預設 window scroller → 捲內容器不 fire trigger、fold 以下 year-group 永遠卡 yPercent:100 留白
      //    （user 報 exhibitions reload「只出第一年、下面預留空位一片空白」）。
      // ⚠️ 初載 reveal 要等 DOM 定案：exhibitions 兩個 list（special+permanent）＋year-toggle/type-filter init
      //    都在此刻剛跑完，慢機／webfont 晚 swap／資料晚到重排時 row 會分幾幀才進齊，同步跑 reveal 會有部分
      //    group 的 tween 沒建到（實測初載 12/24 卡住）。固定 double-rAF 只擋得住兩幀內的延遲；改用
      //    revealWhenListRowsSettled 等 row 數連兩幀不變才揭，晚到的 row 也進同一條 timeline、每列都有動畫。
      const revealNow = () => {
        playAdmissionPanelReveal(target, { useScrollTrigger: false, viewportCull: true });
        playFilterChipsReveal(target, { useScrollTrigger: false });
      };
      if (isInitial) {
        // 初載：list 進場「延到內容區捲進 window 視窗才播」（單一 section-level ScrollTrigger，非 per-row）。
        //   ① 修 hero 進場卡頓：reveal 的 master timeline（多列 GSAP）本來在資料 fetch 一 resolve（≈hero 動畫播到一半）
        //      就立刻建 + 播 → 跟 hero clip-reveal 搶主執行緒，hero 停一下才續。延到捲到才播＝ hero 播時它不在跑。
        //   ② 修「捲下去 list 已渲染完、沒進場」：本來在 fold 外就播完，改成捲到才播、看得到。
        //   ⚠️ 仍用 master timeline（useScrollTrigger:false 內部）非 per-row：桌面 list 在 .inner-scroll-scroll-col
        //      內捲、window 不動 → per-row 綁 window scroller 會漏掉 fold 以下 year-group 卡 yPercent:100 空白；
        //      單一 section trigger 只負責「何時播」，播的仍是整條 timeline 涵蓋全部 group。
        //   rows 已在 step 5 setupAdmissionReveal 藏好（yPercent:110），trigger 前維持隱藏、不閃；section 在
        //   #page-content 內，離頁時 router cleanup 會 kill 此 trigger。
        revealWhenListRowsSettled(target, () => {
          const sectionEl = document.getElementById('activities-content-section');
          // ⚠️ trigger 建立被 defer 到 hero 播完(~1.7s)＋row-settle(~1s)後：這段空窗使用者常已捲到內容區
          //    → section 頂已越過 start('top 80%')，once trigger 建立當下就在 active zone、onEnter 不對「已在
          //    視窗內」補觸發（同 isInitial:false 分支 942-944 警告的坑）→ rows 永遠卡 yPercent:110（chrome 在、
          //    list 空白＝user 2026-09-09 報的進場空面板）。建立前先量幾何：已過線就直接 revealNow（master-timeline
          //    一次全揭、不漏 fold 下 group）；仍在 fold 外才掛 scroll-gated trigger＝行為與原本相同（等捲到才播）。
          const inView = sectionEl && sectionEl.getBoundingClientRect().top < window.innerHeight * 0.8;
          if (typeof ScrollTrigger !== 'undefined' && sectionEl && !inView) {
            ScrollTrigger.create({
              trigger: sectionEl, start: 'top 80%', once: true,
              // guard：若使用者已切到別的 section（target 被 showPanel 加上 .hidden）就別對隱藏 panel 播
              onEnter: () => { if (!target.classList.contains('hidden')) revealNow(); },
            });
          } else if (!target.classList.contains('hidden')) {
            revealNow();
          }
        });
      } else {
        revealNow();
      }
    }
    switching = false;
    // P2-4 latest-wins：動畫期間被吞的最後一次切換，收尾後接手（section 不同才切）
    if (pendingSwitch && pendingSwitch.section !== section) {
      const next = pendingSwitch; pendingSwitch = null;
      switchToSection(next.section, next.btns, next.shouldScroll, false, next.type);
    } else {
      pendingSwitch = null;
    }
  }
}

// Filter 切 sub-list 共用流程：exit 舊 list → swap display → scroll 回 section 頂 → reveal 新 list
// 跟 section-switch 用同 helpers（playAdmissionPanelExit/Reveal）保持動畫風格一致
// switching guard 防 user 在動畫期間連點 → race 出現「兩個 list 同時可見」或 reveal 跑錯 target
let subFilterSwitching = false;
// deep-link（navigateToItem）程式化切 sub-tab 時抑制「instant 捲回 section 頂」：
// deep-link 自己有一段平滑捲到 item 的捲動，sub-filter 的瞬移會在途中打架＝「直接跳下去」（user 2026-06-12）
let suppressSubFilterScroll = false;
/**
 * @param {string} panelId
 * @param {Record<string, HTMLElement | null>} lists
 * @param {string} targetType
 * @param {Promise<unknown> | null} [ready] 目標清單還要先載入（畢業展子分頁首次切到）：跟 exit 並行跑、exit 後才等它
 */
async function animatedSubListSwitch(panelId, lists, targetType, ready = null) {
  if (subFilterSwitching) return;
  subFilterSwitching = true;
  try {
    const incoming = lists[targetType];
    if (!incoming) return;
    // outgoing = 當前可見的（display 不是 'none'）非 target list
    let outgoing = /** @type {HTMLElement | null} */ (null);
    for (const k of Object.keys(lists)) {
      const el = lists[k];
      if (k !== targetType && el && el.style.display !== 'none') { outgoing = el; break; }
    }
    // 同分頁換子清單＋搜尋框有字（user 2026-10-01）：整條 search 列跟舊清單同拍 clip-reveal 退場、藏著時清空、
    // 隨新清單揭回＝「被擦掉」。section 切換不走這（整個 panel 含 search 列本來就一起退/進）；空框＝不動。
    // 引擎/參數同 section 切換時這列（list-reveal-row，已被 setupAdmissionReveal 包 clip wrapper）的退/進場。
    const searchRow = /** @type {HTMLElement | null} */ (document.querySelector(`#${panelId} .activities-search-inner`));
    // trim 同搜尋引擎：只打空白＝清單沒被濾、框看起來是空的 → 照空框處理（不擦）
    const wipeSearch = !!(/** @type {HTMLInputElement | null} */ (searchRow?.querySelector('.activities-search-input'))?.value.trim());
    // 無結果的 No Result 也是這次搜尋的畫面 → 跟 search 列同拍擦掉（上下隨機，見 noResultRowsOf）；
    // search 列沿上次進場那邊退（exitRows 讀 data-rr-from，揭回時 hideRow 重擲，見下）
    const noResultRows = wipeSearch ? noResultRowsOf(document.getElementById(panelId)) : [];

    if (outgoing || wipeSearch) {
      // 舊清單有展開 accordion：playAdmissionPanelExit 先收合（DUR.medium）才退 rows → search 列等收完再退＝同拍
      // （同 section 切換：search 列是 panel rows 之一、收合後一起退）。展開中往上捲一下 bar 就會現形＝遇得到
      const waitCollapse = wipeSearch && !prefersReducedMotion() && !!outgoing?.querySelector('.list-header.active');
      await Promise.all([
        outgoing && playAdmissionPanelExit(outgoing, { viewportCull: true }),
        wipeSearch && (waitCollapse ? new Promise(r => setTimeout(r, DUR.medium * 1000)) : Promise.resolve())
          .then(() => exitRows([searchRow, ...noResultRows], { dur: DUR.base })),
      ]);
    }
    if (ready) {
      try { await ready; } catch (err) {
        // 資料層全失敗（Directus 逾時且無 last-known-good）：顯示同 showPanelLoadError 的錯誤態；
        // ensureDegreeShowLoaded 已把 single-flight 歸零 → 切走再切回自動重試
        console.warn('[activities] 子清單載入失敗', err);
        if (!incoming.children.length) {
          incoming.insertAdjacentHTML('beforeend', '<div class="panel-load-error" style="min-height:60vh; display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center;"><p class="text-s">Failed to load</p><p class="text-s">載入失敗，請稍後再試</p></div>');
        }
      }
    }

    clearSearch(panelId);   // 舊清單還 display 時清（選對搜尋引擎），下面 display 切換同步蓋掉、不閃
    // clearSearch 的還原會 snapRowsShown 整個 panel 的 rows（含 search 列）→ 同一同步段藏回（無 paint＝不閃），下面揭。
    // 揭回的方向重擲上／下；hideRow 記下這邊＝下次退場（換子分頁／切 section 的 panel 退場）沿原路回去
    if (wipeSearch) hideRow(searchRow, Math.random() < 0.5);
    for (const k of Object.keys(lists)) {
      const el = lists[k];
      if (el) el.style.display = k === targetType ? '' : 'none';
    }

    // 切 sub-filter 一律捲回 section 頂（對齊左側 section nav，user 2026-06-06「點 filter 也要回到 filter 頂部」）。
    // 取代舊「量 filter bar 前後 Y、scrollBy 維持 sticky 視覺位置」：切到短 list（如 permanent 僅 1 筆）時
    // 文件變太短、瀏覽器 clamp scroll → 維持邏輯失效卡在半空奇怪位置。scrollSectionIntoView 用非 sticky
    // section 絕對位置算 target（見 project_sticky_pinned_scroll_target_use_offsettop），短 panel 也回得到頂。
    if (!suppressSubFilterScroll) {
      const sectionEl = /** @type {HTMLElement | null} */ (document.getElementById('activities-content-section'));
      scrollSectionIntoView(sectionEl, 'instant');
    }

    // 進場 reveal：useScrollTrigger=false 立刻播（不等捲到 viewport）
    setupAdmissionReveal(incoming, { hide: true, limit: 64 });
    playAdmissionPanelReveal(incoming, { useScrollTrigger: false, viewportCull: true });
    // 同 section 切換揭 intro（search 列）的參數；先單次 reflow commit 藏起態，否則 transition snap（list-row-reveal 檔頭）
    // 揭回＝bar 要在畫面上（同 activities-search 清空／結果回頂的 bar 保留）：展開 accordion 收的 bar-hidden，box 已在頂時
    // 捲回頂不產生 scroll event、不會被解除 → 擦完 bar 仍收著（短清單捲不動＝叫不回）。先解除再揭（內容此刻藏在遮罩下）
    // panel 已在離場（退場途中點了左欄 section／站內連結、或等畢業展載入時已切走）＝退場接手這列 → 留在藏起態不揭
    //   （下次 section 進場 setup/reveal 接回）；否則 search 列會在 panel 退場途中滑回畫面
    const panelLeaving = switching || leavingPage || !!document.getElementById(panelId)?.classList.contains('hidden');
    if (wipeSearch && !panelLeaving) {
      searchRow.closest('.activities-filter-bar')?.classList.remove('bar-hidden');
      void searchRow.offsetHeight;
      revealRows([searchRow], { dur: DUR.medium });
    }
  } finally {
    subFilterSwitching = false;
  }
}

// 切 sub-tab 對應的 panel description：跟下方 list 同節奏 exit/swap/reveal
// exit 滑出 (DUR.base EASE.exit) → 切 .active class (display:block) → playClipReveal (0.9s power3.out)
// 方向四向隨機、退場與進場各自重抽（user 2026-11-21 全站四向）
// 跟 animatedSubListSwitch 平行 await，整段視覺一致（desc + list 同時退/進）
// ⚠️ 目前 HTML 沒有 .panel-desc-group（54f2a6d 拿掉），這支一進來就 return；留著給之後加回說明段
/**
 * @param {string} panelId
 * @param {string} descType
 * @returns {Promise<void>}
 */
async function setPanelDescActive(panelId, descType) {
  const group = document.querySelector(`#${panelId} .panel-desc-group`);
  if (!group || typeof gsap === 'undefined') return;
  const current = /** @type {HTMLElement | null} */ (group.querySelector('.panel-desc.active'));
  const target  = /** @type {HTMLElement | null} */ (group.querySelector(`.panel-desc[data-desc-type="${descType}"]`));
  if (!target || current === target) return;

  // 減少動態：直接切 active、不跑 desc exit/reveal 滑入
  if (prefersReducedMotion()) {
    if (current) current.classList.remove('active');
    gsap.set(target, { xPercent: 0, yPercent: 0 });  // P2-3：保留 inline transform（cache 常溫）
    target.classList.add('active');
    return;
  }

  // 遮罩補裁 x（setupClipReveal fourWay；已包過的 y-only 遮罩只補 overflowX，idempotent）：不裁 x＝左右滑會露在框外
  setupClipReveal([current, target].filter(Boolean), { hide: false, fourWay: true });
  if (current) {
    await new Promise(resolve => {
      gsap.to(current, {
        ...revealHidden(),
        duration: DUR.base,
        ease: EASE.exit,
        overwrite: true,
        onComplete: resolve,
      });
    });
    current.classList.remove('active');
  }

  // 首次切換時 target 的位移是 0（panel 初次 reveal 已對所有 .list-reveal-row 拉回 0，
  // 包含 display:none 的隱藏 desc）。直接 playClipReveal 變成 0→0 不動畫 snap 出現。
  // 顯式 set 到藏起態（另抽一個方向）再 reveal，保證每次切換都有滑入動畫
  gsap.set(target, revealHidden());
  target.classList.add('active');
  playClipReveal([target], { clear: false });  // P2-3：transform 常駐 GSAP
}

// ── 畢業展＝展演的子分頁（2026-09-29 user：由左欄獨立分頁併入、排特設之後）──
// 清單第一次切到才載入（single-flight；卡片有縮圖，別在展演進場時就一起抓）；SPA 換頁 DOM 重建時歸零（initActivitiesSectionSwitch）。
let degreeShowLoad = /** @type {Promise<unknown> | null} */ (null);
function ensureDegreeShowLoaded() {
  if (!degreeShowLoad) {
    // 重試：清掉上次失敗留下的錯誤態（loader 是 beforeend append，不清會跟卡片疊在一起）
    document.querySelector('#degree-show-list > .panel-load-error')?.remove();
    // 走 loadListInto（同特設/常設）→ 由 animatedSubListSwitch 的 setupAdmissionReveal + playAdmissionPanelReveal 統一進場；
    // 年份收合鈕同其他清單要 initListAccordion（idempotent）
    degreeShowLoad = loadDegreeShowListInto('degree-show-list')
      .then(() => initListAccordion())
      .catch(err => { degreeShowLoad = null; throw err; });
  }
  return degreeShowLoad;
}
// 程式化切展演子分頁（舊連結 ?section=degree-show 導到這裡）：同 navigateToItem 的 sub-tab 切法——抑制自帶的
// instant 捲回 section 頂（deep-link 自己會在 hero 後平滑捲），等整段 exit→swap→reveal 啟動完才還原旗標。
/** @param {string} type */
async function selectExhibitionsType(type) {
  const chip = /** @type {HTMLElement | null} */ (document.querySelector(`#exhibitions-type-filter .exhibitions-type-btn[data-type="${type}"]`));
  if (!chip || chip.classList.contains('active')) return;
  suppressSubFilterScroll = true;
  chip.click();
  for (let i = 0; i < 60 && subFilterSwitching; i++) await new Promise(r => setTimeout(r, 50));
  suppressSubFilterScroll = false;
}

function initExhibitionsTypeFilter() {
  const btns = document.querySelectorAll('#exhibitions-type-filter .exhibitions-type-btn');
  if (!btns.length) return;
  bindNavBtnSpin(btns);   // 初始隨機角＋桌面 hover 抽角（離開保持）

  // 點畢業展卡進詳情頁前，在本頁這筆 history 記下 → 瀏覽器上一頁回來還原畢業展子分頁（消費端見 initActivitiesSectionSwitch）。
  // 容器 bubble 比 router 的 document click 先跑＝pushState 之前寫進的是目前這筆
  document.getElementById('degree-show-list')?.addEventListener('click', (e) => {
    if (/** @type {Element} */ (e.target).closest('a[href*="degree-show-detail"]')) {
      history.replaceState({ ...history.state, restore: 'degree-show' }, '');
    }
  });

  const activeInner = /** @type {HTMLElement | null} */ (document.querySelector('#exhibitions-type-filter .exhibitions-type-btn.active .anchor-nav-inner'));
  if (activeInner) {
    activeInner.style.background = currentSectionColor || SCCDHelpers.ACCENT_COLORS[1];
    activeInner.style.transform = `rotate(${SCCDHelpers.getRandomRotation()}deg)`;
  }

  btns.forEach(btnEl => {
    const btn = /** @type {HTMLElement} */ (btnEl);
    // 畢業展深層查詢在弱機上 0.5–7s 不等 → 游標滑到 chip 就先開始載（hover intent 預暖，render 進 display:none 容器），
    // 點下去時常已載好；ensureDegreeShowLoaded 是 single-flight，點擊沿用同一份
    if (btn.dataset.type === 'degree-show') {
      btn.addEventListener('pointerenter', () => { ensureDegreeShowLoaded().catch(() => {}); }, { once: true });
    }
    btn.addEventListener('click', () => {
      // subFilterSwitching 前置：animatedSubListSwitch 的 guard 在 async 內、擋不住這裡先同步翻 active/desc
      // → 動畫中連點會「按鈕與 desc 已切、清單沒切」永久 desync（再點也被 active guard 擋）。動畫期間整顆點擊忽略。
      if (subFilterSwitching || btn.classList.contains('active')) return;
      // 直向手機：tab 在畫面底 → 點下就回 section 頂；程式化切（navigateToItem／DSD 返回鈕 ?section=degree-show）不捲＝
      // 等 hero 播完由 deep-link 平滑捲下來（同桌面「先 hero 再到位」，user 2026-10-29）
      if (!suppressSubFilterScroll) scrollToSectionTopNow(document.getElementById('activities-content-section'));
      centerInStrip(btn, /** @type {HTMLElement} */ (btn.parentElement));   // 點的 chip 捲到 tab 列中間（user 2026-10-29，同 section bar）
      btns.forEach(bEl => {
        const b = /** @type {HTMLElement} */ (bEl);
        b.classList.remove('active');
        const inner = /** @type {HTMLElement | null} */ (b.querySelector('.anchor-nav-inner'));
        if (inner) inner.style.background = '';   // transform 不清：角度常駐（hover 抽角後保持）
      });
      btn.classList.add('active');
      const inner = /** @type {HTMLElement | null} */ (btn.querySelector('.anchor-nav-inner'));
      if (inner) {
        // 點下去時的 hover 色（user 2026-09-28 沿用）；沒 hover（手機）才用 section 色
        inner.style.background = navHoverColor(btn) || currentSectionColor || SCCDHelpers.ACCENT_COLORS[1];
        delete btn.dataset.navPicked;   // 用完即丟：之後程式觸發的 tabBtn.click()（深連）不吃舊色
        // 桌面沿用 hover 當前角（click 不另抽）；手機/矮橫向無 hover → click 現抽
        if (!isNavSpinDesktop()) inner.style.transform = `rotate(${SCCDHelpers.getRandomRotation()}deg)`;
      }

      const targetType = btn.dataset.type || '';
      // desc 與 list 並行 exit/reveal，視覺同時退場同時進場
      setPanelDescActive('panel-exhibitions', targetType);
      animatedSubListSwitch(
        'panel-exhibitions',
        {
          special:       document.getElementById('exhibitions-list-special'),
          'degree-show': document.getElementById('degree-show-list'),
          permanent:     document.getElementById('exhibitions-list-permanent'),
        },
        targetType,
        targetType === 'degree-show' ? ensureDegreeShowLoaded() : null,   // 首次切到才載，與舊清單 exit 並行
      );
    });
  });
}

function initVisitsTypeFilter() {
  const btns = document.querySelectorAll('#visits-type-filter .visits-type-btn');
  if (!btns.length) return;
  bindNavBtnSpin(btns);   // 初始隨機角＋桌面 hover 抽角（離開保持）

  // 初始化 active btn 樣式（預設 outbound 已在 HTML 標記 active）
  const activeInner = /** @type {HTMLElement | null} */ (document.querySelector('#visits-type-filter .visits-type-btn.active .anchor-nav-inner'));
  if (activeInner) {
    activeInner.style.background = currentSectionColor || SCCDHelpers.ACCENT_COLORS[1];
    activeInner.style.transform = `rotate(${SCCDHelpers.getRandomRotation()}deg)`;
  }

  btns.forEach(btnEl => {
    const btn = /** @type {HTMLElement} */ (btnEl);
    btn.addEventListener('click', () => {
      // subFilterSwitching 前置：animatedSubListSwitch 的 guard 在 async 內、擋不住這裡先同步翻 active/desc
      // → 動畫中連點會「按鈕與 desc 已切、清單沒切」永久 desync（再點也被 active guard 擋）。動畫期間整顆點擊忽略。
      if (subFilterSwitching || btn.classList.contains('active')) return;
      // 直向手機：tab 在畫面底 → 點下就回 section 頂；程式化切（navigateToItem／DSD 返回鈕 ?section=degree-show）不捲＝
      // 等 hero 播完由 deep-link 平滑捲下來（同桌面「先 hero 再到位」，user 2026-10-29）
      if (!suppressSubFilterScroll) scrollToSectionTopNow(document.getElementById('activities-content-section'));
      centerInStrip(btn, /** @type {HTMLElement} */ (btn.parentElement));   // 點的 chip 捲到 tab 列中間（user 2026-10-29，同 section bar）
      btns.forEach(bEl => {
        const b = /** @type {HTMLElement} */ (bEl);
        b.classList.remove('active');
        const inner = /** @type {HTMLElement | null} */ (b.querySelector('.anchor-nav-inner'));
        if (inner) inner.style.background = '';   // transform 不清：角度常駐（hover 抽角後保持）
      });
      btn.classList.add('active');
      const inner = /** @type {HTMLElement | null} */ (btn.querySelector('.anchor-nav-inner'));
      if (inner) {
        // 點下去時的 hover 色（user 2026-09-28 沿用）；沒 hover（手機）才用 section 色
        inner.style.background = navHoverColor(btn) || currentSectionColor || SCCDHelpers.ACCENT_COLORS[1];
        delete btn.dataset.navPicked;   // 用完即丟：之後程式觸發的 tabBtn.click()（深連）不吃舊色
        // 桌面沿用 hover 當前角（click 不另抽）；手機/矮橫向無 hover → click 現抽
        if (!isNavSpinDesktop()) inner.style.transform = `rotate(${SCCDHelpers.getRandomRotation()}deg)`;
      }

      const targetType = btn.dataset.type || '';
      // desc 與 list 並行 exit/reveal，視覺同時退場同時進場
      setPanelDescActive('panel-visits', targetType);
      animatedSubListSwitch(
        'panel-visits',
        {
          outbound: document.getElementById('visits-list-outbound'),
          inbound:  document.getElementById('visits-list-inbound'),
        },
        targetType,
      );
    });
  });
}

// autoReveal:false 全程關閉 loader 內 ScrollTrigger.batch reveal — 統一由 switchToSection 呼叫
// playAdmissionPanelReveal 接管（避免「loader auto reveal」與「switch reveal」雙觸發 race）
async function loadPanel(section) {
  if (loaded[section]) return;
  loaded[section] = true;
  // ⚠️ 設 flag 後出錯（fetch fail / DOM missing）→ switchToSection 的 catch 會 delete loaded[section]
  //    讓 user 重切回此 panel 能 retry。本函數不另外 try/catch（讓 error propagate 給 caller 統一處理）

  // lazy:true → 大清單只渲染視窗內第一批、捲到底才續建（loadListInto 內 >24 筆才生效）：每次切換/reveal/exit 的
  // 工作量恆定在「已渲染那批」而非整份(exhibitions 535 row)，切分頁不當機。小清單／permanent 自動走同步路徑；
  // alumni/admission 不經此＝不受影響。onLazyBatch：捲入新批次後重跑 accordion/year-toggle init（idempotent）讓新 row 可展開。
  const opts = {
    autoReveal: false,
    lazy: true,
    onLazyBatch: () => { initListAccordion(); },
  };

  // 載完清單不呼叫 ScrollTrigger.refresh()（2026-10-20）：refresh 會 scrollTo(0) 再還原，打在 hero→main snap 飛行中會砍斷
  // 動畫停半路、Chrome 再 snap 一次＝「對齊兩次」。桌面 frame 固定 100vh 沒東西要重量；手機 section 長高由上面的 RO 去抖補
  switch (section) {
    case 'exhibitions':
      await loadExhibitionsInto(opts);
      initListAccordion();
      initExhibitionsTypeFilter();
      return;

    case 'visits':
      await loadVisitsInto(opts);
      initListAccordion();
      initVisitsTypeFilter();
      return;

    case 'competitions':
      await loadGeneralActivitiesInto('competitions-list', 'competitions', '/data/general-activities.json', opts);
      initListAccordion();
      return;

    case 'conferences':
      await loadGeneralActivitiesInto('conferences-list', 'conferences', '/data/general-activities.json', opts);
      initListAccordion();
      return;

    case 'lectures':
      await loadLecturesInto('lectures-list', opts);
      initListAccordion();
      return;

    case 'workshop':
      await loadWorkshopsInto('/data/workshops.json', 'workshop-list', opts);
      initListAccordion();
      return;

    case 'summer-camp':
      await loadSummerCampInto('summer-camp-list', opts);
      initListAccordion();
      return;

    case 'students-present':
      await loadWorkshopsInto('/data/students-present.json', 'students-present-list', opts);
      initListAccordion();
      return;

    case 'industry':
      await loadIndustryInto('industry-list', opts);
      initListAccordion();
      return;
  }
}
