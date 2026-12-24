/**
 * Main JavaScript for SCCD Website (Modular Version)
 * 主入口檔案 - 模組化版本
 */

// ── 全站常駐模組（每頁都要：layout / 主題 / 換頁清理 / hero）──────────────────
import { initHeader, playHeaderEntrance } from './header.js';
import { initFooter } from './footer.js';
import { initSiteAssets } from './modules/ui/site-assets.js';
import { initThemeToggle, applyModeForPage, updateToggleBtnVisualState } from './modules/ui/theme-toggle.js';
import { initRouter } from './router.js';
import { initSmoothScroll } from './modules/ui/smooth-scroll.js';
import { initIdleStandby } from './modules/ui/idle-standby.js';
import { initOrientationReload } from './modules/ui/orientation-reload.js';
import { keepOnOrientationReload, takeOrientationRestore } from './modules/ui/orientation-restore.js';
import { initCustomScrollbar } from './modules/ui/custom-scrollbar.js';
import { initModeColorPanel } from './modules/ui/mode-color-panel.js';
import { initFocusRing } from './modules/ui/focus-ring.js';
import { initLangTag } from './modules/ui/lang-tag.js';
import { initMotionPause } from './modules/ui/motion-pause.js';
import { installReducedMotionGsap, prefersReducedMotion } from './modules/ui/reduce-motion.js';
import { loadUiLabels, applyUiLabels } from './modules/ui/ui-labels.js';
import { navChipHidden, pickNavDir, NAV_CHIP_SHOWN, ensureIconClipWrap } from './modules/ui/scroll-animate.js';
import { initHeroAnimation, resetHeroDone } from './modules/pages/hero-animation.js';
import { initHeroMobileSync } from './modules/pages/hero-mobile-sync.js';
import { loadHero, prefetchHeroes } from './modules/pages/hero-source.js';
import { probeCms, cmsDown } from './config/api.js';
import { initShareModal } from './modules/ui/share-modal.js';
import { setActiveNavBtn, bindNavBtnSpin } from './modules/ui/section-switch-helpers.js';
import { resetLightboxMode, getHeaderTargets } from './modules/lightbox/lightbox-shell.js';
import { deepLinkUnlocker } from './modules/ui/deeplink-lock.js';
// Page Cleanup Registry（各模組註冊離頁要解綁的 window/document listener，SPA 換頁統一 drain）
import { runPageCleanups } from './modules/ui/page-cleanup.js';
import { registerPageExit } from './modules/ui/page-exit.js';
import { DUR, EASE } from './modules/ui/motion.js';
import { currentPageFile, tabSlug } from './config/slugs.js';
import { loadComingSoon, comingSoonKnown, isComingSoon } from './config/coming-soon.js';

// ── 頁面專屬模組一律動態載入：進該頁才 import（user 2026-10-04；原本 52 個靜態 import＝每頁都載全站 ~2MB JS）。
// 瀏覽器 module cache 共用一份（各頁 / idle-standby 待機星雲重複 import 不重下載）。
// lazySeq：換頁 cleanup 時 ++；initPageModules 開頭取一次 seq，各頁 import 完 init 前比對 → 「下載中快速連點換頁」
// 不會 stale/double-init（同頁多支模組共用同一個 seq）。xxxModule 存已載入的 namespace 給 cleanup 用。
let atlasModule = null;
let createAppModule = null;
let errorModule = null;
let lazySeq = 0;

// iOS 旋轉色塊反鋸齒（typography.css .ios-aa）：樣式表不能寫 [style*="rotate"]（WebKit 只要有任何 [style…] 選擇器，全站每次
// inline style 寫入都走慢路徑）→ 帶 inline rotate 的元素由 JS 掛 class。抽角寫入點遍布全站（GSAP），逐點掛不完 → 輪詢補掛；非 iOS 不啟動
// ponytail: 輪詢＝DOMContentLoaded 起每 1.5s＋每次換頁 init 各掃一次（只掛不拔：rotate 拿掉後留透明 outline 無害）；
//   上限＝新轉起來的元素最晚 1.5s 才柔化。要即時＝改在抽角 helper（rerollAngle 等）寫入點直接掛
const IOS_AA = typeof CSS !== 'undefined' && CSS.supports('-webkit-touch-callout', 'none');
function scanIosAa() {
  document.querySelectorAll('[style*="rotate"]:not(.ios-aa)').forEach(el => el.classList.add('ios-aa'));
}

// ── Cleanup（換頁前執行）────────────────────────────────────────
// destPage 可選：router 切到同頁時帶入。same-page reentry to /create 時跳過 restoreHeaderLogo，
// 讓 header SCCD typewriter 完成態完全保留（user 2026-05-31：header 不受影響、內容該退就退）
/** @param {string} [destPage] */
export function cleanupPageModules(destPage) {
  const isSameGenerateReentry = destPage === 'generate' && currentPageFile() === 'create';
  // 各模組註冊的 page-level cleanup（window/document listener、interval、observer）
  // 必須早於後續 ScrollTrigger.kill / gsap.killTweensOf — 那些只清 DOM 內 trigger，window 級無感
  runPageCleanups();

  // 解鎖 body scroll：若離開頁面時某個 modal/slide-in（faculty / library viewer 等）
  // 還沒關閉，body.style.overflow 可能被鎖成 hidden，造成下個頁面 scrollbar 消失
  document.body.style.overflow = '';
  document.documentElement.style.overflow = '';
  // slide-in 殘留：切頁時若 faculty/courses slide-in 還開著，has-slide-in class 留下 → footer 讓位 / scrollbar 隱藏規則持續生效
  document.documentElement.classList.remove('has-slide-in', 'overlay-no-dim');
  // lightbox 殘留：class 殘留會持續 pointer-events:none 在 header；lightbox-shell 已不碰 html bg / gutter
  // 保留 documentElement.style.backgroundColor reset 以清除其他模組（如 faculty-slide-in、video-player）的殘留
  document.body.classList.remove('lightbox-open');
  // atlas mode-btn gate 殘留：atlas chunk import 期間就離頁的話 initAtlas 沒跑、沒人解鎖 → 全站 mode btn 卡死
  document.body.classList.remove('atlas-mode-gate');
  document.documentElement.style.backgroundColor = '';
  // lightbox-shell openCount 歸零，避免某個 modal 沒走 exit 流程時 state 殘留導致下次開不觸發 enter
  resetLightboxMode();
  // lightbox header bars 殘留 inline clipPath → 切頁後 header bars 持續被 clip 隱藏；kill tween + 清 inline
  // selector 集中走 lightbox-shell.getHeaderTargets()（之前是 selector 雙寫，header 結構改一處會漏改另一處）
  // 排除 #mode-btn：/create 收它的狀態由 header.js animateHeaderModeBtnHide 管（2026-10-01 起是遮罩平移、非 clipPath），
  // 這裡別碰，免得 /create same-page reentry 時誤放出來
  // ⚠️ 只砍 clipPath：鈕的 x/y 平移由 header.js 管（換 icon cycle、進站 clip-reveal）——初始路由的 loadPage 也會進這裡，
  // 全砍會砍中剛起跑的進站滑入（手機 about 實測鈕卡 −50）／選單換頁時的換 icon
  if (typeof gsap !== 'undefined') {
    const lbHeaderTargets = getHeaderTargets().filter(el => el.id !== 'mode-btn');
    if (lbHeaderTargets.length) {
      gsap.killTweensOf(lbHeaderTargets, 'clipPath');
      lbHeaderTargets.forEach(el => { el.style.clipPath = ''; el.style.visibility = ''; });
    }
  }

  // 動態載入頁的 cleanup：沒載過＝沒 init 過可跳過；seq++ 使還在下載中的 pending init 失效
  lazySeq++;
  // 拆 iframe 後 generate-app 在主 window 跑 p5 instance，離開頁面要 _p5.remove() 釋放 RAF / canvas
  if (createAppModule) createAppModule.cleanupCreatePage();
  // Atlas 頁：移除 wheel listener / RAF
  if (atlasModule) atlasModule.cleanupAtlas();

  // 404 頁：移除 body.page-404 class（CSS rule 隨 main innerHTML 替換已消失，class 殘留不致影響其他頁但仍清掉保乾淨）
  if (errorModule) errorModule.cleanup404();

  if (typeof ScrollTrigger === 'undefined') return;
  // 只 kill 頁面內容的 ScrollTrigger，不動 header 的（header trigger 綁在 body/header 元素上）
  const main = document.getElementById('page-content');
  if (!main) return;
  const pageEls = new Set(main.querySelectorAll('*'));
  ScrollTrigger.getAll().forEach(t => {
    const triggerEl = t.trigger;
    // 保留 trigger 是 body 或 header 相關元素的（header logo / about bar）
    if (!triggerEl || triggerEl === document.body || triggerEl === document.documentElement) return;
    if (!pageEls.has(triggerEl)) return;
    t.kill();
  });
  if (typeof gsap !== 'undefined') {
    gsap.killTweensOf(main.querySelectorAll('*'));
  }
  // 恢復被 generate 頁面修改的 Logo
  // Same-page reentry 到 /create：跳過 restore，讓 SCCD typewriter 完成態保留（user 期望 header 靜止）
  if (!isSameGenerateReentry) {
    import('./header.js').then(({ restoreHeaderLogo }) => {
      if (typeof restoreHeaderLogo === 'function') restoreHeaderLogo();
    });
  }
}

// ── 頁面模組初始化（router 每次換頁都會呼叫）──────────────────
// fromUserNav：true=使用者點連結的 SPA 導航；false=初始載入 / refresh / 上一頁下一頁。
// 給 curriculum 的 deep-link（?item= 自動捲到 section + 開 slide-in）判斷：只有從首頁卡片
// 點進來（fromUserNav）才播這段導航動畫，refresh 視為全新頁面不重播。
// 隱藏 intro overlay、解鎖 body scroll、顯示 header（header 尚未載入則等 header:ready）
// headerAt：header 延到這個 Promise 才顯示（首頁＝跟 news／WATCH 同拍）；overlay／scroll 一律立刻放
function revealHeaderWhenReady(headerAt = Promise.resolve()) {
  const overlay = document.getElementById('intro-overlay');
  if (overlay) overlay.style.display = 'none';
  document.body.style.overflow = '';
  // header 顯示＝logo／兩顆鈕 clip-reveal 滑入（header.js playHeaderEntrance，user 2026-10-26；原本整個 header opacity 淡入＋輪詢開 --header-pe）
  const showHeader = () => playHeaderEntrance();
  headerAt.then(() => {
    if (document.querySelector('#site-header header')) showHeader();
    else document.addEventListener('header:ready', showHeader, { once: true });
  });
}

// 後台抓不到（憑證過期／主機掛；2026-11-03 實例）→ 每頁只剩 hero、文字換 COMING SOON（user 2026-11-03）：
// header／換頁照常，footer（內容也在後台）藏起，待機畫面不進（idle-standby 讀同一個 cmsDown）。
// markup＝faculty 等 4 頁共用 hero 只留兩個標題字卡（placement engine 對 banner／段落缺席都容忍）：不要說明段、左下當前頁卡藏起、
// 一屏 100svh＋body 鎖捲（user 2026-11-03「不用往下滾動」；.hero-mobile 全域 min-height 100vh 會超出 svh → inline 歸零）
const COMING_SOON_HTML = `
    <section class="snap-zone relative overflow-hidden" style="height:100svh">
      <div class="hero-mobile" style="min-height:0;height:100%">
        <div class="hero-mobile-text">
          <p class="h1 text-black hero-mobile-title" data-hero-hl></p>
          <p class="h1 text-black hero-mobile-title-cn" data-hero-hl></p>
        </div>
      </div>
      <div class="hero-rand-grid">
        <h1 class="text-black hero-title inline-block" data-hero-hl>COMING SOON</h1>
        <p class="h1 text-black hero-title-cn inline-block" data-hero-hl>即將上線</p>
      </div>
    </section>`;
// 後台勾了「即將上線」的頁（config/coming-soon.js）：hero 以下換成這一屏。標題卡的落點、進退場＝hero-animation（setupComingSoonReveal）、樣式 hero.css
const SOON_SECTION_HTML = `
    <section class="snap-zone coming-soon-section">
      <div class="coming-soon-title-wrapper">
        <p class="h1 coming-soon-title text-black" data-hero-hl>COMING SOON</p>
      </div>
      <div class="coming-soon-title-cn-wrapper">
        <p class="h1 coming-soon-title-cn text-black" data-hero-hl>即將上線</p>
      </div>
    </section>`;
// Library 相簿分頁的版本：面板只留標題，其餘換成置中的兩行字（字級同清單的「無結果」）
const SOON_ALBUM_HTML = `
            <div style="flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; text-align: center;">
              <div>
                <p style="font-size: var(--font-size-xs); font-weight: var(--font-weight-bold);">Coming Soon</p>
                <p style="font-size: var(--font-size-xs); font-weight: var(--font-weight-bold);" data-zh>即將上線</p>
              </div>
            </div>`;
let cmsGate = null;   // 首次進站的可達性判定（見 initPageModules）
let heroPrefetched = false;
function renderComingSoon() {
  const main = document.getElementById('page-content');
  if (!main) return;
  main.innerHTML = COMING_SOON_HTML;
  main.className = '';
  main.removeAttribute('style');
  // 鎖頁：about／faculty 等 needsClipX 頁 html 帶 overflow-x:clip → body 的 overflow 不再傳到 viewport（body class 鎖不住），
  // 所以 html 也鎖；下次換頁 cleanupPageModules 清 html inline overflow、router 依目標頁重設 body class
  document.body.classList.add('overflow-hidden');
  document.documentElement.style.overflow = 'hidden';
  document.querySelectorAll('#site-footer, #site-footer-static').forEach(el => {
    /** @type {HTMLElement} */ (el).style.display = 'none';
    el.classList.add('is-footer-hidden');   // footer.css：inline display:none 的鏡像標記（同 router.js）
  });
  // 左下「當前頁」卡藏起：清空＝CSS :empty 不顯示；dataset.page 改掉，下次 updateNavActive 看 key 不同就重填＋揭露
  const indCard = /** @type {HTMLElement | null} */ (document.querySelector('#page-indicator .page-indicator-card'));
  if (indCard) { indCard.innerHTML = ''; indCard.dataset.page = 'coming-soon'; }
  // 首頁首訪：intro 模組可能已被 cleanup 作廢、沒人收 overlay／放 header → 這裡保險放（已放過＝no-op）
  revealHeaderWhenReady();
  resetHeroDone();
  initHeroMobileSync();
  if (document.querySelector('#site-header header')) initHeroAnimation();
  else document.addEventListener('header:ready', initHeroAnimation, { once: true });
}

// soonChecked：「即將上線」開關等過了才重進來的那一次（見下方 activities／admission 那段），外面不用傳
export function initPageModules(page, searchParams = new URLSearchParams(), fromUserNav = false, soonChecked = false) {

  // deep-link 呈現完的解鎖鑰匙：init 當下同步取（admission／faculty 的 init 要等資料、library 等進場，晚取會拿到
  // 使用者離頁後才點的新 deep-link 序號）→ 傳給各頁，見 deeplink-lock.js deepLinkUnlocker
  const unlock = deepLinkUnlocker();
  // 本頁動態載入的 init 共用同一個序號：import 完才 init，期間已換頁（cleanup ++ 過）就放棄
  const seq = lazySeq;
  const alive = () => seq === lazySeq;

  // 橫向手機 nav chip 在 header 帶、各頁 init 才 gsap.set 藏起——動態 import 晚於換頁後第一次繪製，下載那幾十～幾百 ms
  // chip 會露在 hero 上（user 2026-10-29「換頁 nav btn 閃一下」）→ 這裡同步先藏，init 再用各自的隨機方向接手。
  // 只列 init 會藏、之後靠 bindLandscapeNavGate／anchor-nav 揭的那組（alumni 初始可見＝不列；減少動態時各頁不藏＝這裡也不藏）。
  // iPad（gate 後半）走直向同款底 bar、出生就 .is-bar-hidden → 不在此列（10-30）
  const LANDSCAPE_NAV_CHIPS = {
    about: '#anchor-nav .anchor-nav-inner',
    faculty: '.faculty-filter-btn .anchor-nav-inner',
    curriculum: '.courses-program-bar .courses-bfa-label, .courses-program-bar .courses-program-btn .anchor-nav-inner',
    activities: '.activities-section-bar .activities-section-btn .anchor-nav-inner',
    admission: '.activities-section-btn .anchor-nav-inner',
  };
  if (LANDSCAPE_NAV_CHIPS[page] && SCCDHelpers.isLandscapePhone() && !prefersReducedMotion()) {
    document.querySelectorAll(`#page-content :is(${LANDSCAPE_NAV_CHIPS[page]})`)
      .forEach(el => { /** @type {HTMLElement} */ (el).style.clipPath = 'inset(0% 0% 100% 0%)'; });
  }
  // 首次進站更早：main-modular 下載完之前 HTML 已畫出、chip 露在 hero 上（user 2026-11-05「hero 有時出現 nav btn」）
  // → landscape.css 用 html:not(.lnav-armed) 出生藏同一組 chip，這裡藏好才放行（之後換頁走上面同步藏）
  document.documentElement.classList.add('lnav-armed');
  if (IOS_AA) scanIosAa();

  // Theme mode：每次切頁 re-evaluate
  // /generate 頁暫停 mode（移除 body class）+ 按鈕 disabled；其他頁恢復 sessionStorage 的 mode
  applyModeForPage(page);
  updateToggleBtnVisualState(page);

  // 後台連不上 → 本頁只剩 COMING SOON hero（renderComingSoon）、頁面模組不跑；probeCms＝後台回來下一頁就恢復。
  // 首次進站 cmsDown 還沒人探過 → 等 header 已在抓的 ui_labels 回來（同一支請求、不多打）再重進一次本函式；
  // 憑證／DNS 錯誤毫秒內回，上限 1.5s＝弱機 hang 時照常進頁（走各 loader 原本的 LKG／空資料降級）。
  // ponytail: 進站後才掛掉的 CMS 不中途換畫面，下一次換頁才變 COMING SOON
  // /create 例外：p5、字型、彩蛋、icon 全是本地檔、不接後台 → 後台掛著照常可用（user 2026-11-03）
  // hero 文案進站就預抓（user 2026-11-05「更快看到文案」）：本頁那筆跟下面 ui_labels 閘門並行、不等它，其他 3 頁閒下來抓存 LKG
  if (!heroPrefetched) { heroPrefetched = true; prefetchHeroes(page); }
  // World 的後台資料進路由就先抓（跟 ui_labels 閘門、atlas.js 下載並行；原本要等 atlas.js 載完才開始＝三段網路串著跑，
  // user 2026-11-19「進場要一點時間」）。single-flight＋localStorage LKG 在 atlas-source；閘門後重進本函式＝吃同一支
  if (page === 'atlas') import('./modules/pages/atlas-source.js').then(m => m.loadAtlasData()).catch(() => {});
  loadComingSoon();   // 「即將上線」開關也先抓（single-flight；要用的地方各自 await）

  if (page !== 'generate') {
    if (cmsDown) { renderComingSoon(); probeCms(); return; }
    if (!cmsGate) {
      cmsGate = Promise.race([loadUiLabels(), new Promise(r => setTimeout(r, 1500))]);
      cmsGate.then(() => { if (alive()) initPageModules(page, searchParams, fromUserNav); });
      return;
    }
  }

  // 後台勾了「即將上線」的頁（config/coming-soon.js；activities／admission）：hero 留著、下面的內容區整段換成 COMING SOON 一屏。
  // 換完的 DOM＝以前 coming soon 版上傳包的 HTML → 下面各頁 init 找不到 nav／清單自己早退、不抓資料。
  // 要在 hero init 之前換（標題卡由 hero-animation 接手）→ 這兩頁先等開關回來再重進本函式（上面一進來就開抓＝跟 ui_labels 並行）；
  // 重 init（轉向重載）時已換過＝不動
  if (page === 'activities' || page === 'admission') {
    if (!soonChecked && !comingSoonKnown()) {
      loadComingSoon().then(() => { if (alive()) initPageModules(page, searchParams, fromUserNav, true); });
      return;
    }
    const pageMain = document.getElementById('page-content');
    if (isComingSoon(page) && pageMain && !pageMain.querySelector('.coming-soon-section')) {
      pageMain.querySelectorAll(':scope > section').forEach((s, i) => { if (i) s.remove(); });
      pageMain.insertAdjacentHTML('beforeend', SOON_SECTION_HTML);
      unlock();   // 帶 deep-link 點進來的沒有東西可呈現：直接解鎖，不然要等 10 秒保險才放
    }
  }

  // Nav / 分頁按鈕文字：後台 ui_labels 為主、本地 fallback（見 ui-labels.js）。
  // 只在該頁有帶 data-label-key 的按鈕時才抓（避免無關頁面打 Directus）；fire-and-forget，
  // HTML 內原文字＝載入前 / 斷線的 fallback，故晚填也不閃。
  const labelRoot = document.getElementById('page-content') || document;
  if (labelRoot.querySelector('[data-label-key]')) {
    loadUiLabels().then(map => applyUiLabels(map, labelRoot));
  }

  // 分頁標題跟後台 nav 名（HTML <title> 靜態值＝爬蟲 / 斷線 fallback；無 nav.* key 的頁不動）。
  // header 已抓過 ui_labels → 吃 single-flight 快取不多打請求；回來時 title 已被 router 換掉＝使用者已離頁，不蓋
  const staticTitle = document.title;
  loadUiLabels().then(map => {
    if (page === 'links' || page === 'student-links') return;   // 連結頁的標題在後台 link_pages（links.js 設）
    const row = map[`nav.${page === 'generate' ? 'create' : page}`];
    if (row?.en && document.title === staticTitle) document.title = [row.en, row.zh].filter(Boolean).join(' ');
  });

  // Hero animation 所有頁面都跑（有 hero section 就會觸發）
  // 例外：degree-show-detail 的 hero 文字由 async fetch 填入，必須等 data loader 設好 textContent 後再呼叫，
  // 否則動畫跑在空元素上、clearProps 完才填字，使用者看到的是靜態文字（中文標題沒有進場動畫）
  //
  // 需等 header:ready：randomizeHeroLayout 要量 #header-logo bounds 避免文字被 logo 切到（faculty 等頁有 hero-rand-grid 隨機排版），
  // header 是 async fetch 注入，未 ready 時 querySelector('#header-logo') 為 null；
  // 下方 guard（header 已在則立即跑、否則等 event once）已消除「event 早於 listener」race，故各頁共用即可。
  // support 頁 2026-06-03 改 legal-page layout（無 hero-rand-grid）後也回歸共用 initHeroAnimation（title chip 進場 + 派色）。
  if (page !== 'degree-show-detail') {
    // 先同步清掉上一頁殘留的 _heroDone：下方 header 未就緒時 initHeroAnimation 被 defer 到 header:ready，
    // 但本頁 deep-link 消費者（initCoursesSectionSwitch / initActivitiesSectionSwitch 的 waitForHeroAnimDone）
    // 在本函式稍後同步跑 → 若不先清，會讀到上一頁的 _heroDone=true 立刻 resolve＝沒等 hero 就 scroll/slide
    // （user 2026-06-28 bug 1/4）。在這同步清 → 消費者一定讀到 false、改等 hero:animation-done。
    resetHeroDone();
    // hero 標題/副標/banner：Directus <page>_hero 為主、localStorage LKG fallback（見 hero-source.js）。
    // ⚠️ 必須在 initHeroAnimation 之前呼叫：loadHero 同步 prefix 會在 banner img 標 data-hero-wait
    //（banner「以後台為主、單次揭露」，user 2026-09-11），timeline build 讀旗標才不把 img 排進進場。
    // hero-mobile-sync：4 頁共用 hero (faculty/courses/activities/admission) 手機 DOM 從桌面 clone 文案+banner src
    // 必須在 initHeroAnimation 之前跑：hero-animation.js 對 [data-hero-hl] 套色時手機 chip 要已注入內容
    // 其他頁無 .hero-mobile / .hero-rand-grid 結構 → sync 函式自身 early return 不影響
    const startHero = () => {
      initHeroMobileSync();
      if (document.querySelector('#site-header header')) initHeroAnimation();
      else document.addEventListener('header:ready', initHeroAnimation, { once: true });
    };
    // 4 頁 hero 字只來自後台（HTML 不放佔位字，user 2026-11-05）：首訪沒 LKG＝等後台字套上才排版進場（隨機版面量字卡大小）；
    // 後台出錯＝hero 不出現、頁面其他照常（deep-link 的 waitForHeroAnimDone 有 4s 兜底）；等的期間換頁＝放棄
    const heroText = loadHero(page);
    if (heroText) heroText.then(() => { if (alive()) startHero(); });
    else startHero();
  }

  // --- Index Page ---
  if (page === 'index') {
    // 開場每個分頁只播第一次；SPA 從別頁點回首頁不重播（overlay 早就藏了）
    const firstVisit = !sessionStorage.getItem('sccd-intro-shown');
    if (firstVisit) sessionStorage.setItem('sccd-intro-shown', '1');
    // 進場順序（user 2026-10-21）：logo／header、news 同時（stage1）→ floating 最後。
    // stage1＝news 開始進場那刻（資料＋海報量完；首訪再等 intro loader 播完、header 由 intro 自己淡入）。
    // ponytail: news 慢於 1.2s 就不等、header 先進（news 晚到自己進場）；import 失敗也放 header
    let startStage1;
    const stage1 = new Promise(r => { startStage1 = r; });
    if (!firstVisit) revealHeaderWhenReady(stage1);
    Promise.all([
      firstVisit ? import('./modules/pages/intro-animation.js') : null,
      import('./modules/pages/index-marquee.js'),
      import('./modules/animations/floating-items.js'),
    ]).then(([intro, marquee, floating]) => {
      if (!alive()) return startStage1();
      const introDone = intro ? intro.initIntroAnimation() : Promise.resolve();
      Promise.race([
        marquee.initMarquee(introDone),
        introDone.then(() => new Promise(r => setTimeout(r, 1200))),
      ]).then(startStage1);
      floating.initFloatingItems(stage1);
    }).catch(startStage1);
  }

  // --- About Page ---
  if (page === 'about') {
    // Vision/Class/Works 文字先注入 DOM（about-data-loader），再跑互動 init —— 內容全在 hero 下方，晚一拍不影響觀感。
    // 資料 fetch 跟其他模組下載並行（不等全部 import 完才開抓）
    const dataLoader = import('./modules/pages/about/about-data-loader.js');
    const contentReady = dataLoader.then(m => m.loadAboutContent());
    Promise.all([
      contentReady,
      import('./modules/pages/about/resources-cycling.js'),
      dataLoader,   // 同一支已在下載（說明色卡上色＋Vision 進場 initAboutHighlights 也在這支）
      import('./modules/pages/about/timeline.js'),
      import('./modules/navigation/anchor-nav.js'),
      import('./modules/accordions/horizontal-accordion.js'),
      import('./modules/ui/bfa-division-toggle.js'),
      import('./modules/pages/about/floating-polygons.js'),
      import('./modules/pages/about/class-buttons-sticky.js'),
      import('./modules/pages/about/class-images-slideshow.js'),
      import('./modules/pages/about/about-structure.js'),
      import('./modules/ui/pause-offscreen-video.js'),
      import('./modules/ui/snap-scroll.js'),
    ]).then(([, resources, content, timeline, anchor, hAccordion, bfa, polys, sticky, classImgs, structure, pauseVid, snap]) => {
      if (!alive()) return;
      resources.initResourcesCycling();
      content.initAboutHighlights();
      content.initHeroNameCycle();
      timeline.initTimeline();
      anchor.initAnchorNav({ reveal: true });
      hAccordion.initHorizontalAccordion();
      bfa.initBFADivisionToggle();
      polys.initAboutPolygons();
      sticky.initClassButtonsSticky();
      classImgs.initClassImagesSlideshow();
      structure.initProgramStructure();
      snap.initAboutMobileSnap({ landscapePhone: 'all' });   // 直向＋橫向手機方向磁吸、每一區一個落點（桌面走原生 CSS snap；user 2026-11-06 橫向也要）
      // works 影片離開視窗/換學制隱藏時自動暫停（YouTube iframe；src 由 about-data-loader 在 Works 快進畫面時才設、已帶 enablejsapi）
      pauseVid.pauseVideosOffscreen(document.querySelectorAll('.works-video-iframe'));
    });
  }

  // --- Degree Show Detail Page ---
  // degree-show list 已整合到 activities panel（loadDegreeShowListInto），舊獨立頁已刪
  if (page === 'degree-show-detail') {
    import('./modules/pages/degree-show-data-loader.js').then(m => { if (alive()) m.loadDegreeShowDetail(); });
  }

  // --- Admission Page ---
  if (page === 'admission') {
    // fromUserNav 傳入：首頁 floating camp 海報 deep-link（?section=summer-camp&item=）才跑導航動畫
    Promise.all([
      import('./modules/pages/admission-data-loader.js').then(m => m.loadAdmissionData(fromUserNav ? searchParams.get('item') : null)),
      import('./modules/pages/admission-section-switch.js'),
      import('./modules/ui/activities-search.js'),
    ]).then(([, sw, search]) => {
      if (!alive()) return;
      sw.initAdmissionSectionSwitch(fromUserNav, unlock);
      search.initActivitiesSearch();  // camp panel 共用 activities 的 search（input[data-panel="panel-summer-camp"]）
    });
    // 直向手機方向磁吸（hero ↔ 清單；清單捲完不接下一個 nav，user 2026-11-05）；橫向手機只吸 hero ↔ 主段（landscapePhone）
    import('./modules/ui/snap-scroll.js').then(m => { if (alive()) m.initAboutMobileSnap({ landscapePhone: true }); });
  }

  // --- Faculty Pages ---
  if (page === 'faculty') {
    // deep-link：site map 的 ?section=fulltime/parttime/admin 從 SPA 點擊（fromUserNav）落在該分類 active
    // 轉向重載留在當前分類（ui/orientation-restore.js；data-filter＝fulltime/parttime/admin）
    const restoredFaculty = takeOrientationRestore('faculty');
    keepOnOrientationReload('faculty', () => ({ section: document.querySelector('.faculty-filter-btn.active')?.getAttribute('data-filter') || null }));
    const facultySection = fromUserNav ? searchParams.get('section') : (restoredFaculty?.section || null);
    Promise.all([
      import('./modules/pages/faculty-data-loader.js').then(m => m.loadFacultyData()),
      import('./modules/filters/faculty-filter.js'),
      import('./modules/pages/faculty-slide-in.js'),
    ]).then(([, filter, slideIn]) => {
      if (!alive()) return;
      filter.initFacultyFilter(facultySection, unlock);
      slideIn.initFacultySlideIn();
    });
    // 直向手機方向磁吸：每類一個落點（牆＝.snap-zone，user 2026-11-04「跟 about 一樣」）；桌面是右欄原生 CSS snap
    import('./modules/ui/snap-scroll.js').then(m => { if (alive()) m.initAboutMobileSnap(); });
  }

  // --- Curriculum Page（route/file 改名 curriculum；內部模組/CSS class 仍叫 courses-*）---
  if (page === 'curriculum') {
    import('./modules/pages/courses-section-switch.js').then(m => { if (alive()) m.initCoursesSectionSwitch(fromUserNav, unlock); });
    // 直向手機方向磁吸（hero ↔ 課程段＋每個年級一段，年級 block 的 .snap-zone 由 courses-section-switch 掛；不再段尾換年級 tab）
    // 橫向手機（高 ≤500）只吸 hero ↔ 課程段、段內不分年級（landscapePhone，user 2026-11-05）
    import('./modules/ui/snap-scroll.js').then(m => { if (alive()) m.initAboutMobileSnap({ landscapePhone: true }); });
  }

  // --- Activities Page ---
  if (page === 'activities') {
    Promise.all([
      import('./modules/pages/activities-section-switch.js'),
      import('./modules/ui/activities-search.js'),
    ]).then(([sw, search]) => {
      if (!alive()) return;
      sw.initActivitiesSectionSwitch('exhibitions', fromUserNav, unlock);
      search.initActivitiesSearch();
    });
    // 直向手機方向磁吸（hero ↔ 清單；清單捲完不接下一個子分頁／nav，user 2026-11-05）；橫向手機只吸 hero ↔ 主段（landscapePhone）
    import('./modules/ui/snap-scroll.js').then(m => { if (alive()) m.initAboutMobileSnap({ landscapePhone: true }); });
    // ref 內 pdfUrl 觸發共用 PDF viewer（與 library / alumni 共用 sccd:open-pdf）
    // viewer：modal 單例 guard、重複 init 安全 → 不需 seq guard
    import('./modules/pages/library-viewer.js').then((m) => m.initPdfViewer());
  }


  // --- Atlas Page ---
  if (page === 'atlas') {
    // 渲染完成前擋 header mode btn（user 2026-08-10）：這裡「同步」上鎖才蓋得住
    // 「header async 到位 → atlas chunk 還在 lazy import」的空窗；解鎖在 atlas.js
    // revealFilters（intro 點燈完成）/ cleanup，離頁保險清除在 cleanupPageModules。
    document.body.classList.add('atlas-mode-gate');
    import('./modules/pages/atlas.js').then((m) => {
      atlasModule = m;
      // 下載期間使用者已換頁 → 放棄這次 init；initAtlas 內部還有 #atlas-main 缺席 early-return 雙保險
      if (alive()) m.initAtlas();
    });
  }

  // --- Alumni Page ---
  if (page === 'alumni') {
    import('./modules/pages/alumni.js').then(m => { if (alive()) m.initAlumni(); });
  }

  // --- Generate Page ---
  if (page === 'generate') {
    // generate-app 在主 window 跑 p5 instance（attach 到 #create-app），mode 由 sessionStorage 讀
    // initCreatePage 自身另有 stale-init guard（loadAllScripts await 期間切走）→ alive() 是外層第一道
    import('./modules/pages/create-app.js').then((m) => {
      createAppModule = m;
      if (alive()) m.initCreatePage();
    });

    // 觸發 header logo typewriter 動畫；冷載入時 header async fetch 還沒到，等 header:ready
    const fireGenLogo = () => {
      import('./header.js').then(({ triggerGenerateLogo }) => {
        if (typeof triggerGenerateLogo === 'function') triggerGenerateLogo();
      });
    };
    if (document.querySelector('#site-header header')) {
      fireGenLogo();
    } else {
      document.addEventListener('header:ready', fireGenLogo, { once: true });
    }
  }

  // --- Library Page ---
  if (page === 'library') {
    Promise.all([
      import('./modules/pages/library-viewer.js'),
      import('./modules/pages/library-panels.js'),
      import('./modules/pages/library-card.js'),
      loadComingSoon(),   // 相簿分頁勾了沒（下面換面板要用）；跟模組下載並行
    ]).then(([viewerMod, panelsMod, cardMod]) => {
    if (!alive()) return;   // 下載期間已換頁 → 頁面 DOM 已 swap，放棄 init
    // 後台勾了相簿「即將上線」：面板只留標題＋置中的 Coming Soon（沒有 #library-album-list → initAlbumPanel 早退、不抓資料）。
    // 要在下面搬工具列／initLibraryPanels 之前換
    const albumPanel = document.getElementById('lib-panel-album');
    if (isComingSoon('library_album') && albumPanel) {
      albumPanel.querySelectorAll(':scope > :not(.lib-panel-title)').forEach(el => el.remove());
      albumPanel.insertAdjacentHTML('beforeend', SOON_ALBUM_HTML);
    }
    viewerMod.initLibraryViewer();
    // 桌面：search 列（search／date sort）收成灰卡右下角 icon 工具列（user 2026-09-29；樣式 library.css .lib-toolbar）。
    // 搬成 panel 直接子層：留在內容 grid 裡會被 grid 的進場 clip-path 裁掉（工具列定位在 grid 外的底部標題列）。
    // 必須在 initLibraryPanels 前搬＝它結尾的 hidePanelChildren 才會把工具列一起藏進 phase 1。手機／矮橫向維持原 DOM。
    if (SCCDHelpers.isDesktopLayout()) {
      document.querySelectorAll('[id^="lib-panel-"]').forEach(panel => {
        const row = panel.querySelector('[style*="align-items: flex-end"][style*="display: flex"]');
        if (!row) return;
        panel.classList.add('lib-desk-tools');
        row.classList.add('lib-toolbar');
        panel.appendChild(row);
        // 有字＝維持展開（library.css .has-value；取代 CSS :has(:placeholder-shown)——切 mode 時每次重算都要判、實測 28ms）。
        //   程式沒有直接改搜尋框值的地方，input 事件就涵蓋打字／刪字／貼上
        const input = /** @type {HTMLInputElement|null} */ (row.querySelector('input'));
        if (input) input.addEventListener('input', () => input.parentElement?.classList.toggle('has-value', input.value !== ''));
        // files／album 分類選項：常駐在年份欄最上方（user 2026-10-19 拿掉 filter icon＋右側滑板）；版面見 library.css .lib-cat-col。
        // 包一層 .lib-cat-group＝選項框＋其上下 chevron／reset（library-panels.js attachCatPager）整組最高 2/3 欄
        const cat = panel.querySelector('[id$="cat-filter"]');
        const yearCol = panel.querySelector('[id$="year-picker-wrap"]')?.parentElement;
        if (cat && yearCol) {
          const group = document.createElement('div');
          group.className = 'lib-cat-group';
          group.append(cat);
          yearCol.classList.add('lib-cat-col');
          yearCol.prepend(group);
        }
      });
    }
    const panels = panelsMod.initLibraryPanels();

    // refresh / 直接開 / 上一頁下一頁（fromUserNav=false）若帶 item 級 deep-link hash（award/album/document/press）
    // → 清掉 hash 回 default panel（awards）、不導航到該項目（對齊 activities/curriculum：refresh = 直接點進來的 default 樣子，user 2026-06-04）。
    // 清掉後 resolveInitialTabFromHash 回 awards、handleHash 讀到空 hash 自動 no-op。
    // 純 tab hash（#press 等使用者瀏覽時持久化的分頁狀態）保留不清。
    if (!fromUserNav && panelsMod.isItemDeepLinkHash()) {
      history.replaceState(history.state, '', window.location.pathname);
    }

    // deep-link 進場時直接以 hash 推測的目標 panel 為 gray 中心，
    // 不要先進 awards 再 switchPanel（會看到 awards 一閃即逝）。
    // resolveInitialTabFromHash 看 hash 前綴（如 #f-* → files），無 hash 則 awards。
    const initialTab = panelsMod.resolveInitialTabFromHash();

    // 手機版：跳過 card stack 幾何計算（randomize x/y 容易超出 viewport → 水平位移），
    // 改用頂端 tab bar 直接 panels.showPanel；layout 由 CSS 處理
    // tab bar 沿用 activities-section-bar pattern → 走 setActiveNavBtn 提供 active 隨機色 + 旋轉
    // 矮橫向（橫向手機／iPad）也走此路徑：2026-10-30 起整套同直向手機（library.css 手機段 media 已含 gate；landscape.css 5h 只剩卡頂 72）
    if (SCCDHelpers.isMobileLayout()) {
      const tabsRoot = document.getElementById('library-mobile-tabs');

      // 手機進場（user 2026-06-12：原本 showPanel+onEntranceDone 同步跑完＝完全沒進場動畫）：
      // 整個 section 4 方向 clip wipe（對齊桌面灰卡 clip 語彙；#library-card-main 自身的
      // clip/transform/opacity 被 v5 mobile CSS !important 鎖死 → 裁外層 section 等效）
      // → tab 鈕 hero 式 clip-reveal（同 activities section nav，translate＋同步 clip 滑動）→ panel chip/內容 wipe（playPanelReveal）
      // → 完成才 onEntranceDone + handleHash（deep-link 等進場完才捲，對齊桌面 onEntranceDone 時序）
      const librarySection = /** @type {HTMLElement | null} */ (document.querySelector('main#page-content > section'));
      // 直向／iPad：date sort 移出工具列、常駐在 filter 鈕右邊（user 2026-11-16「它不需要在 filter 裏面」；樣式 library.css、
      //   只顯當前分頁那顆＝library-panels.js showLibPanel）。橫向手機本來就在浮層外（下面 .lib-land-tools）
      const card = document.getElementById('library-card-main');
      if (card && !SCCDHelpers.isLandscapePhone()) card.append(...document.querySelectorAll('.library-sort-btn'));
      // ＋灰卡上工具鈕的 icon（user 2026-11-04「也要做進出場」）：同 tab 鈕一起 clip-reveal 進場、離頁反向收。
      //   動的是 icon 的貼身遮罩（＝icon 自己的框）、不動 icon：icon 本身要留給換圖（clipRevealIconSwap），同一元素兩支 tween 會互相 overwrite
      const tabInners = /** @type {HTMLElement[]} */ ([...(tabsRoot ? tabsRoot.querySelectorAll('.anchor-nav-inner') : []),
        ...[...document.querySelectorAll('#lib-tools-btn > .icon, #library-card-main > .library-sort-btn > .lib-sort-time')]
          .map(ic => ensureIconClipWrap(/** @type {HTMLElement} */ (ic)))]);
      const LIB_CLIPS = ['inset(0% 0% 100% 0%)', 'inset(0% 0% 0% 100%)', 'inset(100% 0% 0% 0%)', 'inset(0% 100% 0% 0%)'];
      const pickLibClip = () => LIB_CLIPS[Math.floor(Math.random() * LIB_CLIPS.length)];
      // tab 鈕：每顆固定一個隨機方向（2026-07-17 全站四方向隨機），進場 set 與離頁 exit 共用同一份
      const tabDir = new Map(tabInners.map(inner => [inner, pickNavDir(inner)]));
      const finishLibEntrance = () => {
        panels.showPanel(initialTab, { reveal: true }); // playPanelReveal：panel 內容 clip-reveal 進場
        panels.onEntranceDone();
        panels.handleHash(unlock);
      };
      if (typeof gsap !== 'undefined' && librarySection) {
        // ⚠️ section / 灰卡「整體」一律不做進場動畫（clip-path 或 opacity 都會把 section 升 GPU 合成層）：
        // 從 menu 點 library＝closeMenu()+navigateTo() 並行，.mobile-nav（fixed inset-0 全屏 overlay）滑出時
        // 占住合成層、遮住 section → overlay 離場後 section 的舊合成圖層殘影露出＝灰卡 mt gap 一條灰帶；
        // clip→opacity 都中、收尾強制重繪被「被遮區不重繪」跳過救不回；refresh 無 overlay 故沒事（user 2026-06-24 多輪）。
        // 進場感全交給「卡片內的小元素」：tab inners + panel children clip-reveal（playPanelReveal）—— 不升 section 合成層。
        tabInners.forEach(inner => { inner.style.transition = 'none'; gsap.set(inner, navChipHidden(inner, tabDir.get(inner))); });
        if (tabInners.length) {
          gsap.to(tabInners, {
            ...NAV_CHIP_SHOWN, duration: DUR.base, ease: EASE.enter, stagger: 0.02, clearProps: 'clipPath,translate',
            onComplete: () => tabInners.forEach(inner => { inner.style.transition = ''; }),
          });
        }
        finishLibEntrance();
      } else {
        finishLibEntrance();
      }

      // 手機離頁退場（進場 wipe 的鏡像；桌面退場在 initLibraryCard 的 playExitAnimation，手機不跑那段 →
      // 沒有這裡的話手機點 logo 離開 library 整頁瞬間消失、無退場）：tab 鈕 clip 反向收 + 整個 section wipe 收。
      // fromTo 顯式 inset(0) 起點：進場 clearProps 後 computed=none 無法補間（見 clippath-exit-after-clearprops memory）。
      registerPageExit(() => new Promise(resolve => {
        if (typeof gsap === 'undefined' || !librarySection) { resolve(); return; }
        const exitTl = gsap.timeline({ onComplete: resolve });
        if (tabInners.length) {
          tabInners.forEach(inner => { inner.style.transition = 'none'; });
          gsap.killTweensOf(tabInners);
          const hid = tabInners.map(inner => navChipHidden(inner, tabDir.get(inner)));
          exitTl.fromTo(tabInners, { ...NAV_CHIP_SHOWN },
            { clipPath: (i) => hid[i].clipPath, translate: (i) => hid[i].translate, duration: DUR.base, ease: EASE.exit, stagger: { each: 0.02, from: 'end' }, overwrite: true }, 0);
        }
        gsap.killTweensOf(librarySection);
        exitTl.fromTo(librarySection, { clipPath: 'inset(0% 0% 0% 0%)' },
          { clipPath: pickLibClip(), duration: DUR.base, ease: EASE.exit, overwrite: true }, 0);
      }));

      // press/files/album panel 桌面結構是 2×2 grid：Year 標題在 top-left、year-picker 在 bottom-left（兩個獨立 grandchildren）
      // 手機要求「Year 標題跟 year-picker 是同一個 group」對齊 awards panel 樣式
      // → DOM 搬：把 year-picker-wrap 整個搬到 Year 標題 wrapper 內當子，這樣 Year 標題 wrapper 變 group container
      // 矮橫向同搬（2026-10-30 起 gate 走手機排法；之前 gate 維持桌面 2×2 grid 不搬）
      ['press', 'files', 'album'].forEach(name => {
        const panel = document.getElementById(`lib-panel-${name}`);
        if (!panel) return;
        const grid = /** @type {HTMLElement|null} */ (panel.querySelector(':scope > div[style*="grid"]'));
        if (!grid) return;
        const children = /** @type {HTMLElement[]} */ ([...grid.children]);
        if (children.length < 3) return;
        const yearLabelWrap = children[0];    // top-left: Year 標題 wrapper
        const yearPickerWrap = children[2];   // bottom-left: year-picker-wrap wrapper（含 picker）
        if (yearLabelWrap && yearPickerWrap && yearPickerWrap.parentElement === grid) {
          yearLabelWrap.appendChild(yearPickerWrap);
        }
      });
      // 手機工具列收到灰卡底（user 2026-10-27，library.css 檔尾；2026-10-30 起矮橫向同）：awards logo ticker 搬進內容欄，才排得進 list 與年份／search 之間
      const awardsGrid = document.querySelector('#lib-panel-awards > div[style*="grid"]');
      const ticker = document.getElementById('library-awards-ticker');
      if (awardsGrid && ticker) awardsGrid.append(ticker);
      // 橫向手機（user 2026-11-05）：分類選項／年份收進灰卡左下 filter 鈕的浮層（library.css 檔尾 .lib-filter-pop；
      // 開關 library-panels.js bindToolsToggle）。遮罩掛內容欄、不掛 panel：panel 直接子層會被進場的整塊 clip 掃到。
      // search／date sort 不進浮層（user 2026-11-06「應該要放在外面」）：整列搬到內容欄尾、掛 .lib-land-tools＝跟 filter 鈕同一欄的常駐 icon（sort 在上、search 在最下，11-12）
      if (SCCDHelpers.isLandscapePhone()) {
        document.querySelectorAll('[id^="lib-panel-"]').forEach(panel => {
          const grid = panel.querySelector(':scope > div[style*="grid"]');
          if (!grid) return;
          const mask = document.createElement('div');
          mask.className = 'lib-filter-mask';
          const pop = document.createElement('div');
          pop.className = 'lib-filter-pop';
          pop.append(...[panel.querySelector('[id$="cat-filter"]'), panel.querySelector('[id$="year-picker-wrap"]')].filter(Boolean));
          mask.append(pop);
          grid.append(mask);
          const row = panel.querySelector('[style*="align-items: flex-end"][style*="display: flex"]');
          if (!row) return;
          row.classList.add('lib-land-tools');
          grid.append(row);
          // 有字＝輸入框維持開著（同桌面工具列的 .has-value）
          const input = /** @type {HTMLInputElement|null} */ (row.querySelector('input'));
          if (input) input.addEventListener('input', () => input.parentElement?.classList.toggle('has-value', input.value !== ''));
        });
      }

      const tabBtns = tabsRoot?.querySelectorAll('.activities-section-btn') ?? [];
      bindNavBtnSpin(tabBtns);   // 初始隨機角（此路徑只在手機/矮橫向：無 hover、click 由 setActiveNavBtn 現抽）
      setActiveNavBtn(tabBtns, initialTab, 'data-tab');
      // active 鈕捲到 bar 中間（同 activities centerSectionNavBtn／about strip，user 2026-10-27）；只動 bar 自己的 scrollLeft
      const centerTab = (/** @type {string} */ tab, /** @type {ScrollBehavior} */ behavior = 'smooth') => {
        const btn = tabsRoot?.querySelector(`[data-tab="${tab}"]`);
        if (!btn || !tabsRoot) return;
        const b = btn.getBoundingClientRect(), s = tabsRoot.getBoundingClientRect();
        tabsRoot.scrollTo({ left: tabsRoot.scrollLeft + (b.left + b.width / 2) - (s.left + s.width / 2), behavior });
      };
      centerTab(initialTab, 'auto');

      // 切 tab 出場動畫（user 2026-09-10「灰卡內容要跟桌面一樣做出場」）：沿用桌面 _doSwitchTab 同款
      // playPanelBodyExit（chrome 即刻藏＋視窗內 rows 全同時收合下沉），出場窗（同桌面 CONTENT_EXIT 0.5s）
      // 走完才 swap＋reveal。連點＝序號作廢 latest-wins；出場只起跑一次（舊 panel 出場中重跑會閃回起點）；
      // 殘值由 playPanelReveal 開頭統一清（§38），下次開該 panel 自復原。
      const LIB_TAB_EXIT = 0.5;
      const LIB_PANEL_IDS = ['lib-panel-awards', 'lib-panel-press', 'lib-panel-files', 'lib-panel-album'];
      let libTabSeq = 0;
      let libTabCur = initialTab;
      let libTabExiting = false;
      tabsRoot?.addEventListener('click', (e) => {
        const target = /** @type {HTMLElement} */ (e.target);
        const btn = target.closest('.activities-section-btn');
        if (!btn) return;
        const tab = btn.getAttribute('data-tab');
        if (!tab || tab === libTabCur) return;
        libTabCur = tab;
        const mySeq = ++libTabSeq;
        setActiveNavBtn(tabBtns, tab, 'data-tab');
        centerTab(tab);
        const tabHash = '#' + tabSlug('library', tab);   // 網址列寫 slug（js/config/slugs.js）
        if (window.location.hash !== tabHash) {
          history.replaceState(null, '', window.location.pathname + tabHash);
        }
        const doSwap = () => {
          libTabExiting = false;
          panels.showPanel(tab, { reveal: true });
          // 切 tab 後 scroll 回頁面頂讓 user 從 search bar 看起
          window.scrollTo({ top: 0, behavior: 'instant' });
        };
        if (prefersReducedMotion()) { doSwap(); return; }
        if (!libTabExiting) {
          libTabExiting = true;
          const oldPanel = LIB_PANEL_IDS.map(id => document.getElementById(id))
            .find(p => p && getComputedStyle(p).display !== 'none');
          if (oldPanel) panelsMod.playPanelBodyExit(oldPanel, LIB_TAB_EXIT);
        }
        setTimeout(() => { if (mySeq === libTabSeq) doSwap(); }, LIB_TAB_EXIT * 1000);
      });
      return;
    }

    // 桌面 deep-link：四 panel「首次」渲染延到進場動畫完成才 commit——pre-swap 成可見的目標 panel
    // 資料到手就 render＝433ms 級 longtask 落在色塊 clip-reveal 窗口內、動畫掉幀成「直接出現」
    // （user 2026-09-11）。refresh/直開的 item hash 已在上面清掉 → 這裡自然不 arm、行為不變。
    if (panelsMod.isItemDeepLinkHash()) panelsMod.deferFirstRenderUntilEntrance();

    if (initialTab !== 'awards') {
      // 預先 swap panel display，讓 content 層 fade-in 時看到的就是目標 panel
      // reveal:false → 只切 display 不跑 wipe；等 grayEl 進場揭露完 onTabSwitch 才 reveal
      panels.showPanel(initialTab, { reveal: false });
    }

    // 進場動畫期間的第一次 onTabSwitch 是自動觸發的（預設 tab），不能覆蓋 deep-link hash
    // 只有 onEntranceDone 後的 tab 切換才是使用者手動點擊
    let entranceDone = false;
    cardMod.initLibraryCard({
      initialTab,
      // onTabSwitchPre pre-swap 已退役（§37 req3）：切換的 panel swap 全在 onTabSwitch instant（滑板下渲染），
      // 提早 swap 反而落在 morph 起跑幀＝可見重排跳動。
      onTabSwitch: (tab, opts) => {
        // deep-link 首渲染閘 pending（entrance 那次自動切換）→ 先不 reveal：panel 還空、wipe 白播；
        // 等 render commit 後由 maybeRevealDeferredPanel 補整組帶位移 clip-reveal（user 2026-09-11）
        const deferReveal = !entranceDone && panelsMod.isFirstRenderDeferred();
        panels.showPanel(tab, deferReveal ? { reveal: false } : opts);   // 分頁切換帶 {instant:true}（veil 下直接渲染）；進場不帶＝照舊 wipe
        if (!entranceDone) return; // 自動切換（進場動畫）→ 保留現有 hash

        // 使用者手動切換 tab → 更新 URL hash
        const tabHash = '#' + tabSlug('library', tab);   // 網址列寫 slug（js/config/slugs.js）
        if (window.location.hash !== tabHash) {
          history.replaceState(null, '', window.location.pathname + tabHash);
        }
      },
      onEntranceDone: () => {
        panels.onEntranceDone();
        // 進場動畫完成後處理 hash deep link（如 library.html#a-2024-01）
        // 已 pre-swap 到目標 panel；handleHash 內 showLibPanel 為 idempotent，
        // 主要工作變成 scroll-into-view + 該項目 hover flash
        panels.handleHash(unlock);
        entranceDone = true;
      },
    });
    });  // end library 三模組動態載入 .then
  }

  // --- Legal Pages（2026-09-09 全改 admission 那套 zebra 手風琴，見 legal-data-loader）---
  // Regulations & Policy：後台 regulations 一筆＝學系規章表格＋政策列（隱私權等）
  // 網站導覽（sitemap）：無障礙聲明（accessibility_statement）+ 網站地圖（data/accessibility.json）
  const legalLoader = { regulations: 'loadRegAndPolicy', support: 'loadSupport', sitemap: 'loadSitemap' }[page];
  if (legalLoader) {
    import('./modules/pages/legal-data-loader.js').then(m => { if (alive()) { m[legalLoader](); m.bindLegalColumnWheel(); } });
  }

  // --- 連結頁（linktree：可切換 mode／固定黑底兩種版型；有哪幾頁＝後台 link_pages）---
  if (page === 'links' || page === 'student-links') {
    import('./modules/pages/links.js').then(m => { if (alive()) m.initLinks(); });
  }

  // --- 404 Page ---
  if (page === '404') {
    import('./modules/pages/error-404.js').then(m => { errorModule = m; if (alive()) m.init404(); });
  }
}

// ── 首次載入（DOMContentLoaded）────────────────────────────────
document.addEventListener('DOMContentLoaded', function () {
  // 無障礙：reduce 模式下先裝全域 GSAP 開關（所有有限 tween 瞬間完成），必須在任何動畫 init 之前。
  installReducedMotionGsap();

  // 後台可達性探針先發（single-flight，header／initPageModules 的 gate 共用同一支）：讓 TLS 握手跟 header／頁面 fetch 並行，
  // 首頁 gate 1.5s 內更穩拿到結果（憑證錯誤本身毫秒級，但 DNS＋握手偶爾慢）
  loadUiLabels();
  // Global Modules（只執行一次）
  initHeader();
  initThemeToggle();
  initFooter();
  initSiteAssets();          // 從後台 site_icons/site_cursors 覆蓋全站圖示與游標（失敗＝本地檔 fallback）
  initSmoothScroll();
  initIdleStandby();
  initCustomScrollbar();
  initFocusRing();           // 鍵盤焦點框：壓在全站最上面、不會被裁切框裁掉
  initLangTag();             // 英文元素自動標 lang="en"（報讀軟體換英文發音）
  initMotionPause();         // 全站暫停／播放動畫
  // 純觸控裝置（iPad／手機 Safari）工具列收展會發 resize：ScrollTrigger 每次都 refresh＝捲動中反覆重算、越過邊界的 callback 可能漏
  // （DSD sticky 卡 iPad 實測偶爾不現身，user 2026-11-02）。只在寬度變（轉向）才 refresh；桌面不受影響
  if (typeof ScrollTrigger !== 'undefined') ScrollTrigger.config({ ignoreMobileResize: true });
  // ScrollTrigger 一啟用就每個 vsync 自排一個空 rAF（_rafBugFix，修某些瀏覽器捲動時重繪不穩）。不捲動的頁（library／atlas／create
  // ＝body.overflow-hidden）用不到它，卻讓主執行緒在完全沒動畫時也每幀被叫醒（library 四萬節點、每醒一次 ~2ms）→ 這類頁改 0.5 秒醒一次。
  // 不是擋掉：換到可捲的頁，它下一輪自己就回到每幀，不用恢復。不用 ScrollTrigger.disable()：期間新建的 trigger 會永久失效
  // ponytail: 認的是 CDN min 版保留的函式名（gsap@3.14.1 確認過），換版要重新確認；認不到＝照舊每幀
  const nativeRaf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => {
    if (cb && cb.name === '_rafBugFix' && document.body.classList.contains('overflow-hidden')) {
      setTimeout(() => nativeRaf(cb), 500);
      return 0;
    }
    return nativeRaf(cb);
  };
  // 觸控＋桌面排版（iPad 橫向）才畫內捲框自繪 thumb（iOS overlay 捲軸只在捲動時閃現；user 2026-10-31）；
  // 手機排版不要（user 2026-11-01「手機上內容超過 box 高也不需要 scrollbar」）。轉向跨 gate 會整頁 reload，init 判一次即可
  if (SCCDHelpers.isCoarsePointer() && SCCDHelpers.isDesktopLayout()) import('./modules/ui/touch-box-thumb.js').then(m => m.initTouchBoxThumbs());
  if (IOS_AA) setInterval(scanIosAa, 1500);   // 見檔頭 scanIosAa
  initShareModal();
  initModeColorPanel();      // mode3 背景色編輯浮動面板（右下鉛筆 → 展開色環）
  initOrientationReload();   // 手機轉向跨 landscape gate 自動 reload（/create 例外），免手動刷新

  // Lottie 切回分頁不跳角度（09-25 報、10-03 重修）：lottie-web 以 rAF 間的真實時間差推進、沒有 GSAP 的
  // lagSmoothing → 切回首幀把整段隱藏時長一次推進（對 loop 取模）＝旋轉 logo 相位瞬跳。
  // ⚠️ 舊解 lottie.freeze()/unfreeze() 實機無效：freeze 只立旗標、要 rAF 回呼才讀得到，但分頁隱藏後 rAF 一幀都不跑
  //    → 時鐘從沒停、unfreeze 也不重置（headless 假 hidden 時 rAF 照跑＝假通過）。
  // 現解：隱藏時 pause 正在播的（立即退出 playing 計數）；切回隔一幀才 play——lottie 排隊中的那幀先跑（paused 不推進）
  //    並自己停鐘，play 再重啟＝重置基準時鐘、從離開那格續播。只 play 隱藏前在播的＝不喚醒 lottie-visibility 停在畫面外的。
  // document 級一次性、蓋 header/footer/intro 全部 Lottie 實例；typeof 在事件當下判＝CDN defer 晚載也安全。
  /** @type {any[]} */
  let lottieHeld = [];
  document.addEventListener('visibilitychange', () => {
    if (typeof lottie === 'undefined') return;
    if (document.hidden) {
      lottieHeld = lottie.getRegisteredAnimations().filter((/** @type {any} */ a) => !a.isPaused);
      lottieHeld.forEach(a => a.pause());
      return;
    }
    const held = lottieHeld;
    lottieHeld = [];
    requestAnimationFrame(() => {
      const live = lottie.getRegisteredAnimations();   // 期間被 destroy 的（mode 切換重載）不碰
      held.forEach(a => { if (live.includes(a)) a.play(); });
    });
  });

  // 全站禁右鍵下載 img / svg / video（嚇阻隨手「另存」；對齊 PDF viewer 的 contextmenu 防護）
  // document 級單一 listener：涵蓋 SPA 換頁後動態載入的圖／影片，免每頁重綁。
  // ⚠️ 只嚇阻隨手下載；拿到原始 /assets 網址仍可直接存原檔（要檔案級保護得後臺處理）。
  document.addEventListener('contextmenu', (e) => {
    const t = e.target;
    if (t instanceof Element && t.closest('img, svg, video, picture')) e.preventDefault();
  });

  // 啟動 Router（攔截連結、處理 popstate）
  initRouter();

  // 首頁初始化（router 判斷非 index 才會自行 fetch，index 由這裡處理）
  const isIndex = currentPageFile() === 'index';

  if (isIndex) {
    initPageModules('index');
  } else {
    // 直接進入內頁時，隱藏首頁的 intro overlay 並顯示 header
    revealHeaderWhenReady();
  }
  // 非 index 的初始路由由 initRouter() 內部處理
});
