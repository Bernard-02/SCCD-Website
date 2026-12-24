/**
 * SPA Router
 * 攔截內部連結、替換 <main> 內容、管理 History API
 */

import { initPageModules, cleanupPageModules } from './main-modular.js';
import { updateNavActive, clearNavActive, setNavActive, playPageIndicatorExit, playHeaderChromeExit, playHeaderChromeEntrance } from './header.js';
import { runPageExit } from './modules/ui/page-exit.js';
import { initFooter, syncFooterSource } from './footer.js';
import { playFooterExit, closeFooter, setFooterBtnRouteHidden } from './modules/ui/footer-scatter.js';
import { holdModeColorPanel } from './modules/ui/mode-color-panel.js';
import { holdA11yCap } from './modules/ui/motion-pause.js';
import { SITE_BASE, SITE_BASE_PATHNAME, sitePath } from './modules/ui/site-base.js';
import { releaseSnapHold } from './modules/ui/snap-scroll.js';
import { lockForDeepLink, unlockDeepLink } from './modules/ui/deeplink-lock.js';
import { CMS_API_BASE } from './config/api.js';
import { ACCESS_KEYS } from './config/access-keys.js';
import { PAGE_FILES, currentPage, isLinkRoute, linkSlugAt, publicPath, toPublic, toInternal, slugsFresh } from './config/slugs.js';

// ── 路由表 ────────────────────────────────────────────────────
// 頁面清單與對外 slug 都在 js/config/slugs.js（PAGE_FILES／SLUG_DEFAULTS＋後台 site_slugs）。這裡只認兩種寫法：
// 真實檔名（/about.html、/pages/about.html：站內連結、本機與預覽站的網址列）與 slug（/about：正式站的網址列）。
// 舊 slug 一律不留 alias（user 2026-11-16）：要留的舊網址到後台 redirects 補一筆（冷載入走 tryShortLink）
const ROUTES = Object.fromEntries(Object.entries(PAGE_FILES).map(([page, htmlFile]) => [page, { page, htmlFile }]));

const NOT_FOUND_ROUTE = ROUTES['404'];

// ── 頁面專屬 CSS 動態載入 ────────────────────────────────────
const PAGE_CSS = {
  library: 'css/components/library.css',
  atlas: 'css/components/atlas.css',
  generate: 'css/components/create.css',
  alumni: 'css/components/alumni.css',
};

// 載入新頁專屬 CSS 並回傳「parse 完成」的 Promise（無專屬 CSS / 已載入則立即 resolve）。
// ⚠️ 必須在 swap HTML **之前** await：create/library/alumni 的 CSS 沒編進 output.css（只有 atlas 有
// input.css @import），純靠這裡動態載入。動態插入的 <link> 不會阻塞首次 paint → 若 swap 後才 append，
// 瀏覽器會先用 output.css 畫一次「無版面」的頁面再等 CSS 到才 snap = 換頁閃爍（FOUC）。
// 先 await CSS ready 再 swap，畫出來就是完整樣式，過場 smooth。
function ensurePageCSS(page) {
  const href = PAGE_CSS[page];
  if (!href) return Promise.resolve();
  // 使用站台根為基底的絕對路徑，避免 pushState 影響（子路徑部署時 origin 不等於站台根）
  const absHref = new URL(href, SITE_BASE).href;
  // 比「解析後」的 link.href，不比屬性字串：內頁 HTML 自己寫的是相對路徑（../css/components/library.css），屬性選擇器比不到
  // → 直接開內頁時同一份 CSS 被載兩次、每次樣式重算所有選擇器都比兩遍（library mode3 實測多 ~20%，user 2026-11-06「特別卡」）
  const existing = /** @type {HTMLLinkElement | null} */ ([...document.querySelectorAll('link[rel="stylesheet"]')]
    .find(l => /** @type {HTMLLinkElement} */ (l).href.split(/[?#]/)[0] === absHref) || null);
  if (existing) {
    // 已在 DOM：sheet 可存取 = 已 parse 完成，直接 resolve；還在載入則等它 load
    if (existing.sheet) return Promise.resolve();
    return new Promise(resolve => {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => resolve(), { once: true });
    });
  }
  return new Promise(resolve => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = absHref;
    link.dataset.pageCss = page;
    // load / error 都 resolve：CSS 404 也不能讓換頁卡死等不到
    link.addEventListener('load', () => resolve(), { once: true });
    link.addEventListener('error', () => resolve(), { once: true });
    document.head.appendChild(link);
  });
}

// 移除「非當前頁」的頁面專屬 CSS（swap HTML 後跑，保留剛 await 完的新頁 CSS）。要同時涵蓋兩種來源：
//   1. 上次切頁時 ensurePageCSS 動態插入的（有 data-page-css attr）
//   2. 直接 refresh 內頁時 pages/X.html `<head>` 內 inline 寫死的 `<link href="../css/components/X.css">`
//      → 沒 data-page-css attr，但 href 一定命中 PAGE_CSS values
//   若只 query `[data-page-css]` 會漏 case 2，導致 refresh /create 後切回 index 時
//   create.css 永久殘留（user 2026-05-31 反饋 index 看不到 mode-btn-mobile，因 create.css
//   `#mode-btn-mobile { display:none !important }` 全頁繼續 cascade）
function removeStalePageCSS(keepPage) {
  const keepHref = PAGE_CSS[keepPage]
    ? new URL(PAGE_CSS[keepPage], SITE_BASE).href
    : null;
  const pageCssBasenames = Object.values(PAGE_CSS).map(h => h.split('/').pop());
  document.querySelectorAll('link[rel="stylesheet"]').forEach(el => {
    const link = /** @type {HTMLLinkElement} */ (el);
    if (keepHref && link.href === keepHref) return; // 保留剛 await 載入的新頁 CSS
    if (link.dataset.pageCss) {
      link.remove();
      return;
    }
    // inline link：用 basename 比對避免 ../css/ vs /css/ 寫法差異。去掉 ?／#：開發時 Live Server 熱更新 CSS 會把 href 改成
    // library.css?_cacheOverride=…（之後加版本參數也一樣）→ 比不到＝舊頁 CSS 永久殘留，library.css 的規則打到 atlas
    // 把星雲區切短（user 2026-11-06「下面是空的、放大被切到、刷新就好」）
    const linkBasename = link.href.split('/').pop().split(/[?#]/)[0];
    if (linkBasename && pageCssBasenames.includes(linkBasename)) {
      link.remove();
    }
  });
}

// ── 路徑解析 ──────────────────────────────────────────────────
// 路由表 key 是「站台根相對」的邏輯路徑（/about.html）；部署在子路徑時實際 pathname
// 會帶前綴（/SCCD-Website/about.html），比對前先剝掉
function stripBase(pathname) {
  if (SITE_BASE_PATHNAME !== '/' && pathname.startsWith(SITE_BASE_PATHNAME)) {
    return '/' + pathname.slice(SITE_BASE_PATHNAME.length);
  }
  return pathname;
}

// search 只有連結頁用得到（links.html?page=<slug>）
function resolveRoute(pathname, search = '') {
  // 移除 /pages/ 前綴（如果從 pages/ 子目錄點擊連結）
  const normalized = stripBase(pathname).replace(/^\/pages\//, '/').replace(/\/$/, '') || '/';
  if (normalized === '/') return ROUTES.index;
  if (normalized.lastIndexOf('/') > 0) return null;   // 只有一層
  return ROUTES[currentPage(normalized, search)] || null;
}

// 網址列（對外寫法）→ 這頁的內部 search／hash。乾淨網址只認 slug；真實檔案路徑（站內連結開新分頁、本機）內部代號也收
function readLocation(route) {
  const { pathname, search, hash } = window.location;
  return internalOf(route, pathname, search, hash, !pathname.endsWith('.html'));
}
// 連結頁：是哪一頁一律收成 ?page=<slug>（寫進網址列時 publicPath 再換回 /<slug>）
function internalOf(route, pathname, search, hash, strict) {
  if (!isLinkRoute(route.page)) return toInternal(route.page, search, hash, strict);
  const sp = new URLSearchParams(search), slug = linkSlugAt(pathname, search);
  if (slug) sp.set('page', slug);
  return { search: '?' + sp, hash };
}
// 網址列換成這頁目前的對外寫法（不換頁）：舊寫法進來的、後台剛改了 slug 的，都收斂成同一個可分享的網址
function canonicalize(route, internal) {
  if (route.page === 'index' || route.page === '404') return;
  const url = publicPath(route.page, internal.search, internal.hash);
  const { pathname, search, hash } = window.location;
  if (url !== pathname + search + hash) history.replaceState(history.state, '', url);
}

// ── Prefetch on intent（hover / touchstart）──────────────────────
// 業界標準（Next.js <Link prefetch> / Remix loader / instant.page）：使用者一表現出導航意圖
// （桌面 hover、手機 touchstart 先於 click ~100ms+）就先抓該頁的 async 資料，讓 Directus fetch 跟
// 「hover→click / tap」手勢 + 換頁過場重疊，到頁面 init 呼叫同個 loader 時資料多半已 in-flight/cache。
// 只列「卡片要等 async 資料」的頁面；資料源 single-flight 去重，prefetch 與 init 的並發呼叫只打一次。
const ROUTE_PREFETCHERS = {
  curriculum: () => import('./modules/pages/courses-source.js').then(m => m.loadCourses()).catch(() => {}),
  // faculty：除了資料，資料一到也 warm 老師照片快取（進頁時 <img> 直接命中＝不再灰底再跳出照片）
  faculty: () => import('./modules/pages/faculty-source.js').then(m => m.getFacultyData().then(d => m.preloadFacultyImages(d))).catch(() => {}),
};
const _prefetched = new Set();
function prefetchFromLink(link) {
  const href = link.getAttribute('href');
  if (!href || href.startsWith('http') || href.startsWith('//') || href.startsWith('#') ||
      href.startsWith('mailto:') || href.startsWith('tel:')) return;
  const route = resolveRoute(new URL(href, window.location.origin).pathname);
  if (!route || _prefetched.has(route.page) || !ROUTE_PREFETCHERS[route.page]) return;
  _prefetched.add(route.page);
  ROUTE_PREFETCHERS[route.page]();
}

// ── Scroll 重置工具 ──────────────────────────────────────────
function scrollToTop() {
  window.scrollTo(0, 0);
  if (document.documentElement) document.documentElement.scrollTop = 0;
  if (document.body) document.body.scrollTop = 0;
}

// ── 無障礙：SPA 換頁焦點 + 報讀（WCAG 2.4.3 焦點順序 / 4.1.3 狀態訊息）──
// JS swap 不像整頁載入會移動焦點、報讀新頁 → 螢幕閱讀器使用者不知換了頁、焦點還卡在剛點的連結。
// 點連結換頁後把焦點移到主內容（main tabindex=-1），並用常駐 aria-live region 報讀新頁標題。
// announcer 用 JS 建一次（各頁 HTML body 不一定有；只 swap #page-content，body 級元素跨換頁恆在）。
// 在 initRouter 就預建 → SR 先觀察到 region，第一次換頁的文字更新才會被念出。
function getRouteAnnouncer() {
  let region = document.getElementById('sr-route-announcer');
  if (!region) {
    region = document.createElement('div');
    region.id = 'sr-route-announcer';
    region.className = 'sr-only';
    region.setAttribute('role', 'status');
    region.setAttribute('aria-live', 'polite');
    region.setAttribute('aria-atomic', 'true');
    document.body.appendChild(region);
  }
  return region;
}
// 快捷鍵定位點（導盲磚 :::，無障礙標章 2.4.5）：U＝上方（寫在 pages/header.html，header 載入時才有）、
// C＝主要內容前、Z＝footer 前；C／Z 掛在 body 層＝只換 <main> 的 SPA 換頁不會洗掉。平常藏著、鍵盤聚焦才滑出（同 skip link）。
// title 一律從 ACCESS_KEYS 拿＝跟網站導覽頁的說明同一句
export function ensureGuideBricks() {
  const mk = (/** @type {string} */ key) => {
    const a = document.createElement('a');
    a.id = key; a.href = `#${key}`; a.accessKey = key; a.className = 'guide-brick'; a.textContent = ':::';
    return a;
  };
  const main = document.getElementById('page-content');
  if (main && !document.getElementById('C')) main.before(mk('C'));
  const footer = document.querySelector('#site-footer-static, #site-footer');
  if (footer && !document.getElementById('Z')) footer.before(mk('Z'));
  ACCESS_KEYS.forEach(({ key, zh }) => document.getElementById(key)?.setAttribute('title', zh));
}
function announceAndFocusMain(main) {
  getRouteAnnouncer().textContent = document.title || '';
  if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
  main.focus({ preventScroll: true }); // preventScroll：交給 router 自己的捲動邏輯，不打架
}

// ── 內容替換 ──────────────────────────────────────────────────
// 全域 nav sequence：每次 loadPage 取一個 unique 號碼，await 後檢查是否已被更新的 nav 蓋過
// → 解決 race：A(去 /about, exit anim 0.85s) 中途 B(回 /create, exit handler 已 null fetch 50ms)
//   若無 guard，B 先完成 swap+init 後 A 再完成又 swap 走 → user 點 /create 卻被 A 拉去 /about
//   且 /create 的 p5 typewriter 被 A 的 cleanup 殺掉 → placeholder 消失
let navSeq = 0;
// 目前（或正在換過去）的頁：網址列要收斂成最新 slug 時用（canonicalize）
let currentRoute = null;
let swappedOnce = false;   // 換過頁了沒（body.no-footer 是否已反映當前頁，見 loadPage cornerSwap）

// fromUserNav：true=使用者點連結的 SPA 導航（navigateTo）；false=初始載入 / refresh / popstate。
// 往下傳到 initPageModules → curriculum deep-link 用它判斷要不要播「自動捲到 section + 開 slide-in」。
async function loadPage(route, search = '', fromUserNav = false) {
  const main = document.getElementById('page-content');
  if (!main) return;
  // 非使用者點連結的載入（popstate／轉向重載／404 fallback）不播 deep-link 呈現 → 進行中的操作鎖一律解
  if (!fromUserNav) unlockDeepLink();

  const mySeq = ++navSeq;
  currentRoute = route;
  // 內部 helper：在每個 await 後檢查是否還是最新 nav，不是就 abort
  const isStale = () => mySeq !== navSeq;

  try {
    // 使用站台根為基底解析絕對路徑，避免 pushState 改變 baseURI 後的相對路徑錯亂
    const fetchUrl = sitePath(route.htmlFile);

    // 退場動畫（當前頁有 register 才會跑）跟 fetch 並行：anim ~0.7s + fetch 通常更快，
    // 兩者平行省 0.3-0.5s 過場時間；await 兩個都完成才繼續 cleanup + DOM 替換。
    // playFooterExit：footer 卡開著就同拍沉下，沒開＝no-op。
    // playPageIndicatorExit：左下當前頁卡（header 內、不隨 main swap）在畫面內才跟頁面同拍沉出（user 2026-09-28）
    // 目的頁沒 footer（generate／library／atlas／404）：右下 footer 鈕也同拍滑出（user 2026-11-16），swap 後 footer 容器才 display:none
    // 有／沒有 footer 鈕的頁互換＝mode3 鉛筆的位置會跟著換（mode-color-panel.css 看 body.no-footer）：鉛筆也先收起，
    // 下面換完 class 才放＝在新位置跟 footer 鈕一起進場，不會被 footer 鈕當場往左推（user 2026-11-16）
    const pageExit = runPageExit(route);
    // 兩個連結頁也有 footer（整屏版、各自一套後台內容，只留資訊卡＋辦公時間：links.css；user 2026-12-12）。
    // 桌面／iPad 橫拿的連結頁也改成 iPad 那套（layout-mode.js linkFrame，user 2026-12-13）；這裡留著＝萬一沒改判到（真桌面排版）就照舊不給
    const noFooter = ['generate', 'library', 'atlas', '404'].includes(route.page)
      || (LINK_PAGES.includes(route.page) && SCCDHelpers.isDesktopLayout());
    // 直開內頁的第一次 loadPage 不算（body.no-footer 還沒設過、鉛筆也還沒進場）
    // 去 404：header 鈕（404 頁內樣式藏）、鉛筆（mode-color-panel.js shouldShow 不給）都跟頁面同拍退場（user 2026-12-12；原本換完當下直接消失）
    const to404 = route.page === '404' && !document.body.classList.contains('page-404');
    const cornerSwap = (fromUserNav || swappedOnce) && (noFooter !== document.body.classList.contains('no-footer') || to404);
    // 手機進出連結頁（桌面走 navigateTo 整頁載入）：header 那列跟頁面同拍退場、換完再進場（user 2026-12-12）。
    // 看 body.page-links＝畫面上現在是哪種（中途被新 nav 作廢、header 收著時，下一次照樣補進場）
    const linkSwap = fromUserNav && LINK_PAGES.includes(route.page) !== document.body.classList.contains('page-links');
    const [res] = await Promise.all([fetch(fetchUrl), pageExit, playFooterExit(), playPageIndicatorExit(),
      noFooter ? setFooterBtnRouteHidden(true) : null, cornerSwap ? holdModeColorPanel(true) : null, cornerSwap ? holdA11yCap(true) : null,
      linkSwap || to404 ? playHeaderChromeExit() : null]);
    if (isStale()) return; // 中途有新 nav，放棄這次（不 cleanup 不 swap，讓新 nav 接手）
    if (!res.ok) throw new Error(`Failed to load ${route.htmlFile}`);
    const html = await res.text();
    if (isStale()) return;

    // 解析出 <main> 內容
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const newMain = doc.querySelector('main');
    if (!newMain) throw new Error('No <main> found in ' + route.htmlFile);

    // 同步分頁標題（沿用該頁靜態 <title>；degree-show-detail 等之後在 initPageModules 內可再覆蓋更精確標題）
    const newTitle = doc.querySelector('title')?.textContent;
    if (newTitle) document.title = newTitle;

    // 先把新頁專屬 CSS 載好再 cleanup + swap，避免無樣式 paint 閃爍（FOUC）。
    // create/library/alumni 的 CSS 只靠動態載入（沒編進 output.css），swap 後才 append 會先畫一次無版面版本。
    // 此 await 期間舊頁仍帶自己的 CSS 正常顯示（removeStalePageCSS 在 swap 後才移除舊頁 CSS）。
    await ensurePageCSS(route.page);
    if (isStale()) return;

    // Cleanup 上一頁；帶 destPage 讓 cleanup 知道是否是 same-page reentry（決定要不要 restoreHeaderLogo）
    cleanupPageModules(route.page);

    // 先捲到頂部，避免替換後舊 scrollY 超過新頁高度被鎖在頁底
    scrollToTop();

    // 替換內容
    main.innerHTML = newMain.innerHTML;
    window.SCCDLayout?.apply();   // 新 <main> 裡的 <style>、剛載入的頁面 CSS：版型 media 照這份文件的判法換（layout-mode.js）
    main.className = newMain.className || '';
    main.removeAttribute('style');
    if (newMain.getAttribute('style')) {
      main.setAttribute('style', newMain.getAttribute('style'));
    }

    // 替換後再捲一次，保險覆蓋 reflow / scroll anchor 造成的位移
    requestAnimationFrame(() => scrollToTop());

    // 移除舊頁專屬 CSS（新頁 CSS 已在 swap 前 ensurePageCSS 載好並保留）
    removeStalePageCSS(route.page);

    // 更新 nav active state
    updateNavActive(route.page);
    if (linkSwap) playHeaderChromeEntrance();   // updateNavActive 換好連結頁 class＝menu 鈕顯不顯已定
    syncFooterSource();   // 進出連結頁＝footer 換成那頁自己那套（含上一頁／下一頁，不只點連結）

    // generate / library / atlas / 404 頁不顯示 footer
    const footerEl = document.getElementById('site-footer') || document.getElementById('site-footer-static');
    if (footerEl) {
      const shouldHide = noFooter;
      footerEl.style.display = shouldHide ? 'none' : '';
      footerEl.classList.toggle('is-footer-hidden', shouldHide);   // footer.css 認 class 不認 inline 字串（[style…] 選擇器拖慢 WebKit）
      setFooterBtnRouteHidden(shouldHide);   // 從沒 footer 的頁回來＝鈕滑回；初始路由在沒 footer 的頁＝記下狀態
      document.body.classList.toggle('no-footer', shouldHide);   // 沒 footer＝沒右下 footer 鈕 → mode3 鉛筆回角落（mode-color-panel.css）
      swappedOnce = true;
      holdModeColorPanel(false);   // 位置換好了：鉛筆放回（跟上面的 footer 鈕同拍）
      holdA11yCap(false);          // 無障礙膠囊同一欄、同一套（真桌面：footer 鈕上方 ↔ 角落）
      // footer 容器換頁不換（只 swap <main>）＝永遠是「硬載入那頁」的 DOM。library/atlas/create/404 的
      // #site-footer 沒寫 .snap-zone → 從那些頁進站後全 session footer 都不是 snap 點 → mandatory 在
      // content section 以下找不到落點、一律彈回上一個 snap 點（user 報「捲不到 footer」）。router 補掛
      // 硬保證；noSnap 頁 html 無 .snap-* class、此 class 在該頁本來就 inert。
      footerEl.classList.add('snap-zone');
      // first-load /create 時 initFooter fetch 跟 router.loadPage fetch race，若 router 先設 display:none
      // 才回，footer html 寫進隱藏容器 → Lottie 載 0×0 + footerScatter waitForLayoutReady 60 frames 全 0 abort →
      // items 卡 opacity:0、無 .footer-anchor。換頁要露 footer 時用 .footer-anchor 缺失當「broken init」proxy 重跑 initFooter。
      // 只限 SPA 容器（#site-footer）；index.html 的 #site-footer-static 不會撞 display:none race。
      // 手機 footer 不建 .footer-anchor（改走 clip-reveal）→ 多檢查 [data-footer-mobile-init] 旗標，
      // 否則手機每次換頁都把這個 proxy 當「broken init」重抓 footer.html 重建（打斷 clip-reveal ctx）。
      if (!shouldHide && footerEl.id === 'site-footer'
          && !footerEl.querySelector('.footer-anchor')
          && !footerEl.querySelector('[data-footer-mobile-init]')) {
        initFooter();
      }
    }

    // 更新 body class（generate / atlas / library 鎖頁面 scroll，滿版單屏）
    // library 必須走 class 不能靠 HTML inline style="overflow:hidden"：
    //   1) SPA 導航時 body inline 不會替換（只替換 #page-content）→ library.html 的 inline 永遠不生效
    //   2) lightbox-shell exitLightboxMode 會 `body.style.overflow=''`，會把 inline 的 overflow 清掉
    // 用 class 兩個 case 都不受影響
    document.body.classList.toggle('overflow-hidden', route.page === 'generate' || route.page === 'atlas' || route.page === 'library');
    // 桌面 section 磁吸模式（原生 CSS scroll-snap，掛在 <html>）：除鎖頁(generate/atlas/library)、404 外都掛
    // snap-mandatory 強吸；實際 snap 點由各頁 .snap-zone 決定（沒標的頁等於不吸）。規則在 css/layout/scroll-snap.css。
    // 2026-06-28 一度把 activities/curriculum/admission 改 proximity（軟吸，免 list 中間 item 對齊被 re-snap 吸偏），
    // 但 user 覺得 proximity「看不出吸了什麼」(磁吸感太弱)→ 改回全 mandatory，接受取捨：往後的 list item 沒辦法完美對齊
    // 頂部（捲到頂會超過 maxScroll、露出 footer）。.snap-proximity CSS 規則仍保留，未來某頁要放鬆可再 per-page 掛。
    // 先釋放上一頁 deep-link 殘留的 snap hold（scrollWindowNoSnap 捲完會 hold inline scroll-snap-type:none 直到
    // 使用者互動；若使用者沒互動就換頁，殘留的 inline none 會蓋過下面新頁的 .snap-* class → 新頁磁吸失效）。
    releaseSnapHold();
    // main 內沒有任何 .snap-zone 的頁（support/regulations/policy 等）也不掛：footer 有補 .snap-zone
    // 硬保證，若整頁只剩 footer 一個 snap 點，mandatory 會把全頁硬吸到底且滾不上去（scroll-snap.css 註解警告的 bug）。
    const noSnap = ['generate', 'atlas', 'library', '404'].includes(route.page) || !main.querySelector('.snap-zone');
    document.documentElement.classList.toggle('snap-mandatory', !noSnap);
    document.documentElement.classList.remove('snap-proximity');
    // about + alumni：原為寬封鎖綫（width:calc(50vw+) 會 overflow viewport 右側）；封鎖綫 2026-11-21 全拿掉，overflowX 先留著沒拆（其他元素有沒有溢出沒逐項驗）
    // faculty 手機 hero banner width:108vw + rotate(-5°) 兩側溢出 viewport
    // activities 手機 .activities-section-bar negative margin 延伸到 viewport 邊 + active list-item
    //   gallery thumbnail / list-content 某些情況可能溢出 → x 軸偶爾可滑（user 反饋 2026-05-26）
    // 用 overflow-x: clip 而非 hidden：
    // - hidden 會讓 html/body 變 scroll container（另一軸隱含 auto），頁面 > viewport 時 body 自己成為
    //   實際 scroller，子孫 position:sticky 找錯 scrolling ancestor → sticky 失效
    //   （2026-06-01 user 反饋 faculty 加 footer 後左 nav 不 sticky 的 root cause；diagnoseSticky 證實）
    // - clip（CSS Overflow L3）只裁切橫向溢出，不建立 scroll container，sticky 仍對 viewport 釘
    // - iOS Safari position:fixed header 不 fix 的舊問題：clip 同樣防止 body 搶 scroll container 角色
    // 瀏覽器支援：Chrome 90+ / Safari 16+ / Firefox 81+
    // degree-show-detail：子展覽 gallery 全寬 6-slot（~105vw）+ hero banner 兩側溢出 → 不 clip 整頁可橫向 pan
    // curriculum：手機 program/年級 bar negative-margin 出血 + 旋轉 chip 溢出；且缺 clip 時 iOS body 搶 scroll
    //   container → slide-in 的 fixed 退化、往下滑露 footer（user 2026-09-06；同 faculty，SPA 進來也要靠此設）
    const needsClipX = route.page === 'about' || route.page === 'alumni' || route.page === 'faculty' || route.page === 'activities' || route.page === 'curriculum' || route.page === 'degree-show-detail';
    document.documentElement.style.overflowX = needsClipX ? 'clip' : '';
    document.body.style.overflowX = needsClipX ? 'clip' : '';

    // 初始化新頁面模組（帶 query string 供 detail 頁用 + fromUserNav 供 deep-link 判斷）
    const sp = new URLSearchParams(search);
    initPageModules(route.page, sp, fromUserNav);

    // async 資料載入完成後頁面高度會變，再 scroll 一次保險。
    // 例外：deep-link 導航（fromUserNav + ?item/section/program）由目標頁模組自己捲到指定卡片/段落，
    // 不能被這個保險 reset 拉回頂部。尤其 reduce 模式 hero 進場是瞬間 → deep-link 捲動在 ~tens ms 內跑完、
    // 早於 100ms reset → 會被蓋掉「停在頂部」（正常模式靠 hero ~1s 延遲剛好錯開、不中招）。
    const isDeepLinkNav = fromUserNav && (sp.has('item') || sp.has('section') || sp.has('program'));
    if (!isDeepLinkNav) {
      setTimeout(() => scrollToTop(), 0);
      setTimeout(() => scrollToTop(), 100);
    }

    // 無障礙：使用者點連結換頁才移焦點 + 報讀（初始載入 / refresh / popstate 由瀏覽器處理，不搶焦點）
    if (fromUserNav) announceAndFocusMain(main);

    // 刷新 ScrollTrigger，確保新內容載入、高度改變後，觸發位置能正確更新
    requestAnimationFrame(() => {
      const yBeforeRefresh = window.scrollY;
      if (typeof ScrollTrigger !== 'undefined') ScrollTrigger.refresh();
      // ⚠️ refresh() 內部會把 ScrollTrigger 快取的「上一頁捲動位置」還原到新頁（避免 refresh 造成跳動）。
      // SPA 換頁時這個快取是上一頁的舊值（如 about 捲到 2700），在較矮的新頁（index 只有 hero+footer）
      // 會被 clamp 成貼近底部 → 一閃 footer 再被下面的保險 reset 拉回頂（user 2026-08-10：從 about 非 hero
      // section 回首頁會閃一下 footer）。refresh() 是同步的，在同一個 rAF frame 內立刻再 pin 回頂端 → 中間
      // 不 paint、消除閃現。deep-link 導航不 reset（由目標頁模組稍後自行捲到定點）。
      if (!isDeepLinkNav) scrollToTop();
      // deep-link 不 reset（目標頁自己捲），但 refresh 還原的舊頁位置要撤掉：從捲到一半的頁帶 ?section= 過來（DSD 返回鈕）
      // 會直接落在舊 scrollY（被新頁高夾住）、跳過「頂部→hero→往下捲」（user 2026-10-21：要跟瀏覽器上一頁一樣）
      else if (window.scrollY !== yBeforeRefresh) window.scrollTo(0, yBeforeRefresh);
    });

  } catch (err) {
    console.error('[Router] Page load error:', err);
    unlockDeepLink();
    // 載入失敗且不是在載入 404 本身 → 嘗試載入 404 頁
    if (route.page !== '404' && NOT_FOUND_ROUTE) {
      loadPage(NOT_FOUND_ROUTE, search);
    } else {
      holdModeColorPanel(false);   // 換頁前收起的鉛筆別卡在藏起
      holdA11yCap(false);
    }
  }
}

// ── 導航 ──────────────────────────────────────────────────────
// 回傳 loadPage promise，方便 caller（如 idle-standby fade transition）等待頁面替換完成
// 同頁重新走一次 loadPage（cleanup + swap + init），等同 popstate 的同頁重載：
// 無白屏、header 不動、不動 history。給 orientation-reload（手機轉向重排）用。
// ── 短網址（後台 redirects collection，user 2026-09-27）──────────────
// 冷載入 /xxx 且不是任何頁面 → 查 slug，有就整頁跳 target_url。靠 CloudFront 403/404→index.html 讓任意路徑
// 先載 SPA，所以是前端跳轉非 server 302：會先閃一下 SPA 殼、LINE/FB 預覽抓到的是首頁 og（爬蟲不跑 JS）。
// ponytail: 只接冷載入；站內相對連結 <a href="/xxx"> 被 router 攔走會進 404（後台貼完整網址則不受影響）。
async function tryShortLink(logicalPath) {
  const slug = logicalPath.replace(/^\/+|\/+$/g, '').toLowerCase();
  if (!/^[a-z0-9-]+$/.test(slug)) return false; // 與後台 slug 驗證同規則；也確保可直接拼進 query
  try {
    const res = await fetch(`${CMS_API_BASE}/redirects?filter[slug][_eq]=${slug}&fields=target_url&limit=1`,
      { signal: AbortSignal.timeout(5000) });
    const target = (await res.json()).data?.[0]?.target_url;
    if (!/^https?:\/\//i.test(target || '')) return false; // 擋 javascript: 等非網址
    window.location.replace(target); // replace：上一頁不會回到短網址又被彈走
    return true;
  } catch {
    return false; // 後台掛／逾時 → 照舊 404
  }
}

export function reloadCurrentRoute() {
  const route = resolveRoute(window.location.pathname, window.location.search) || NOT_FOUND_ROUTE;
  loadPage(route, readLocation(route).search);
}
// 連結頁在後台被關掉／改了網址、這台還記得舊清單：links.js 抓到空的才知道
export function showNotFound() { loadPage(NOT_FOUND_ROUTE); }

// 會播 deep-link 呈現的頁與觸發條件（同各頁 init 判斷）：activities/admission/faculty 看 ?section、curriculum 看
// ?program、library 看 item 級 hash（純分頁名只切分頁不呈現）。這些頁呈現完成（含 fallback）時自己 unlockDeepLink()
const LIBRARY_TAB_HASHES = ['#awards', '#press', '#files', '#album'];
function presentsDeepLink(page, search, hash) {
  const sp = new URLSearchParams(search);
  if (page === 'activities' || page === 'admission' || page === 'faculty') return sp.has('section');
  if (page === 'curriculum') return sp.has('program');
  if (page === 'library') return hash.length > 1 && !LIBRARY_TAB_HASHES.includes(hash);
  return false;
}

// iPad（沒 hover 的大螢幕）：library／atlas／create 走手機排版、其餘頁看螢幕大小（user 2026-11-16）。版型判法整份文件定一次
// （layout-mode.js；頁名同它的 MOBILE_PAGES）→ 目標頁跟這份文件不同組就不能 SPA 換
const TOUCH_MOBILE_PAGES = ['library', 'atlas', 'generate'];
const NAV_HANDOFF_KEY = 'sccd-nav-handoff';   // 跨組整頁載入是使用者點連結來的：新文件照 SPA 導航播 deep-link 呈現（冷載入不播）
function crossesLayoutGroup(page) {
  const L = window.SCCDLayout;
  return !!L && L.capable && L.byWidth === TOUCH_MOBILE_PAGES.includes(page);
}
// 連結頁在有 hover 的裝置與 iPad 一律當直的排（layout-mode.js linkFrame：iPad 直拿那套＝手機 header＋整屏 footer；user 2026-12-13）
// ＝樣式表是整份文件改寫過的 → 進出連結頁整頁載入（新頁也重播 header 進場，不會兩列當場硬換；user 2026-12-04）。手機照常 SPA
const LINK_PAGES = ['links', 'student-links'];
function crossesLinkPages(page) {
  const L = window.SCCDLayout;
  return !!L && L.linkCapable && L.linkFrame !== LINK_PAGES.includes(page);
}

export function navigateTo(url) {
  const u = new URL(url, window.location.origin);
  const route = resolveRoute(u.pathname, u.search) || NOT_FOUND_ROUTE;
  // 連結帶的分頁可能是內部代號（程式組的 href）或 slug（貼進後台的對外網址）→ 先收成內部代號給頁面用，
  // 寫進網址列的（pub）再換成 slug（js/config/slugs.js）
  const { search, hash } = internalOf(route, u.pathname, u.search, u.hash, false);
  const pub = toPublic(route.page, search, hash);
  // ponytail: 跨組＝退場播完後整頁載入（直接開真實檔案，不經正式站的 SPA 殼）。要無縫換頁得讓 header／menu／鉛筆等
  // 常駐模組手上的版型 MediaQueryList 能中途換判法，目前沒必要
  if (route !== NOT_FOUND_ROUTE && (crossesLayoutGroup(route.page) || crossesLinkPages(route.page))) {
    clearNavActive(route.page);
    setNavActive(route.page);
    // 進出連結頁（桌面／iPad）：logo 跟 footer 鈕兩頁位置不同（連結頁在 390 框裡）＝跟頁面同拍退場，新頁自己進場（user 2026-12-13）
    const linkCross = crossesLinkPages(route.page);
    return Promise.allSettled([runPageExit(route), playFooterExit(), playPageIndicatorExit(),
      linkCross ? playHeaderChromeExit({ logo: true }) : null, linkCross ? setFooterBtnRouteHidden(true) : null]).then(() => {
      sessionStorage.setItem(NAV_HANDOFF_KEY, '1');
      window.location.assign(sitePath(route.htmlFile) + pub.search + pub.hash);
    });
  }
  // deep-link：點下去當下就擋使用者操作（本頁退場也蓋住），目標頁呈現完自己解鎖；一般換頁順手解掉殘留鎖
  if (presentsDeepLink(route.page, search, hash)) lockForDeepLink(); else unlockDeepLink();

  // 點下連結的當下就把選單 active 切到目標頁（不等退場動畫 + swap 後的 updateNavActive）。
  // clearNavActive 帶 route.page → 點的就是目前已 active 的頁（re-click 同頁）時 skip，免閃；
  // 之後 setNavActive idempotent 重標同狀態。完整 state（logo 尺寸等）仍由 swap 後 updateNavActive 設。
  clearNavActive(route.page);
  setNavActive(route.page);

  // pushState 網址：預設真實檔案路徑（/pages/X.html，本地/未設 fallback 都能 refresh）；
  // CLEAN_URL_HOSTS 內的正式站才輸出乾淨 URL。子路徑部署時 SITE_BASE_PATHNAME 帶站台根前綴。見 slugs.js publicPath。
  // 保留 hash 供 deep link 使用（如 library.html#a-2024-01）
  window.history.pushState({ page: route.page }, '', publicPath(route.page, search, hash));
  // fromUserNav=true：使用者主動點連結才會走這（refresh / popstate / 初始載入不經此）→ 准許 deep-link 導航動畫
  return loadPage(route, search, true);
}

// 點下去的連結跟著退場（頁面退場／footer 卡沉下／menu 收）：途中保持點擊當下的 hover 樣子，換完頁才放（user 2026-10-21）。
// 凍在 go() 之前：navigateTo 一進來就換 nav .active、起跑退場。只在有 hover 的桌面：手機 menu 點下去要立刻現 active 色
function holdLinkUntil(link, go) {
  if (!SCCDHelpers.isDesktopLayout() || !window.matchMedia('(hover: hover)').matches) return go();
  SCCDHelpers.holdHover(link);
  const done = go();
  Promise.resolve(done).finally(() => SCCDHelpers.releaseHover(link));
  return done;
}

// ── 事件綁定 ──────────────────────────────────────────────────
export function initRouter() {
  // head 的 icon 是相對路徑：pushState 換目錄後瀏覽器會重新解析（首頁 images/… → /pages/images/… 404）。
  // 第一次換頁前先釘成絕對網址（站台根／GitHub Pages 子路徑都對）
  /** @type {NodeListOf<HTMLLinkElement>} */ (document.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]')).forEach(l => { l.href = l.href; });

  // 停用瀏覽器自動恢復 scroll（由 SPA 自行控制）
  if ('scrollRestoration' in history) {
    history.scrollRestoration = 'manual';
  }

  // 無障礙：startup 就建好換頁報讀 region（見 getRouteAnnouncer）
  getRouteAnnouncer();
  // main 一進站就可程式聚焦（下面 skip link 的 main.focus() 要它）；原本只在第一次 SPA 換頁才補（announceAndFocusMain）
  // ＝冷載入按 skip link 焦點留在 body（無障礙自評 Q7，2026-12-13）
  document.getElementById('page-content')?.setAttribute('tabindex', '-1');
  // skip link 自己移焦點、不走錨點跳轉：網址改 # 會觸發 popstate＝下面的 handler 把整頁重跑一次（正式站首頁甚至整頁重載、焦點掉回 body）
  document.addEventListener('click', (e) => {
    if (!(/** @type {Element} */ (e.target))?.closest?.('.skip-link')) return;
    const main = document.getElementById('page-content');
    if (!main) return;
    e.preventDefault();
    main.focus();   // 會捲到 main 起點（同原本錨點跳轉）
  });
  ensureGuideBricks();
  // 定位點同 skip link：不走錨點跳轉（網址改 # 會觸發 popstate）。按快捷鍵＝瀏覽器對它發 click → 焦點移到定位點本身、報讀它的 title
  document.addEventListener('click', (e) => {
    const brick = /** @type {HTMLElement | null} */ ((/** @type {Element} */ (e.target))?.closest?.('.guide-brick[accesskey]'));
    if (!brick) return;
    e.preventDefault();
    brick.focus();
  });

  // 攔截所有內部連結點擊
  document.addEventListener('click', (e) => {
    const target = /** @type {Element | null} */ (e.target);
    const link = target?.closest('a[href]');
    if (!link) return;

    const href = link.getAttribute('href');
    if (!href) return;

    // slide-in / lightbox 開著時，#site-header 內的連結（左上角 logo 浮在 modal 之上仍可點）一律不可點：
    // 吞掉 click 不導航，user 要先關閉面板才能離開（user 2026-06-07）。body.lightbox-open 由 enterLightboxMode 設，
    // courses / faculty slide-in 與所有 lightbox 共用 → 一條涵蓋全部。不 stopPropagation：overlay 關閉 handler 用
    // e.target.id==='courses-overlay' 比對，target 是 logo ≠ overlay 本來就不會誤觸發關閉。
    // 例外 body.lightbox-keep-header（faculty 桌面色卡）：點 logo 照常回首頁，卡片由該頁 page exit 同拍收
    if (document.body.classList.contains('lightbox-open') && !document.body.classList.contains('lightbox-keep-header')
      && link.closest('#site-header')) {
      e.preventDefault();
      return;
    }

    // 忽略：外部連結、錨點、target="_blank"、download
    if (
      href.startsWith('http') ||
      href.startsWith('//') ||
      href.startsWith('#') ||
      href.startsWith('mailto:') ||
      href.startsWith('tel:') ||
      link.getAttribute('target') === '_blank' ||
      link.hasAttribute('download')
    ) return;

    // 建立完整 URL 來解析
    const url = new URL(href, window.location.origin);

    // footer 站內連結（footer 是蓋在頁面上的卡）：同頁＝收卡；別頁＝一般換頁（loadPage 的 playFooterExit 收卡、新頁從頂開始）
    if (link.closest('#site-footer, #site-footer-static')) {
      e.preventDefault();
      const samePage = resolveRoute(url.pathname)?.page === resolveRoute(window.location.pathname)?.page;
      holdLinkUntil(link, () => (samePage ? closeFooter() : navigateTo(url.href)));
      return;
    }
    const handled = holdLinkUntil(link, () => navigateTo(url.href));
    if (handled) e.preventDefault();
  });

  // Prefetch on intent：hover（桌面）/ touchstart（手機，先於 click ~100ms+）→ 先暖該頁資料 cache。
  // document-level + 隨 app 生命週期常駐（initRouter 只跑一次），無需 page-cleanup。
  ['pointerover', 'touchstart'].forEach(evt => {
    document.addEventListener(evt, (e) => {
      const link = /** @type {Element | null} */ (e.target)?.closest?.('a[href]');
      if (link) prefetchFromLink(link);
    }, { passive: true });
  });

  // 瀏覽器上一頁/下一頁
  window.addEventListener('popstate', () => {
    const route = resolveRoute(window.location.pathname, window.location.search) || NOT_FOUND_ROUTE;
    // 上一頁跨進／跨出連結頁：樣式表的改寫要跟著換＝整頁重載（網址列已是目標頁）
    if (route !== NOT_FOUND_ROUTE && crossesLinkPages(route.page)) { window.location.reload(); return; }
    loadPage(route, readLocation(route).search);
  });

  // history.state.restore（activities 畢業展子分頁的上一頁還原）只給 popstate 用：refresh／直接開＝全新頁面（user 2026-06-04）
  if (history.state?.restore) {
    const { restore, ...rest } = history.state;
    history.replaceState(rest, '');
  }

  // 初始路由（頁面首次載入）；首頁判斷用剝掉子路徑前綴後的邏輯路徑
  const { pathname, search: initSearch } = window.location;
  const initRoute = resolveRoute(pathname, initSearch);
  const logicalPath = stripBase(pathname);
  const handoff = sessionStorage.getItem(NAV_HANDOFF_KEY) === '1';
  sessionStorage.removeItem(NAV_HANDOFF_KEY);
  // 從非首頁 URL 直接進入（例如書籤）
  const start = (route) => {
    const here = readLocation(route);
    // head 的 layout-mode.js 把這份文件的版型組猜錯了（後台改過 slug、這台第一次來還不認得）→ 改開真實檔案，檔名一定認得
    if (crossesLayoutGroup(route.page) || crossesLinkPages(route.page)) {
      const pub = toPublic(route.page, here.search, here.hash);
      window.location.replace(sitePath(route.htmlFile) + pub.search + pub.hash);
      return;
    }
    canonicalize(route, here);
    // 跨版型組換頁過來且帶 deep-link＝照使用者導航處理（同 navigateTo）
    const userNav = handoff && presentsDeepLink(route.page, here.search, here.hash);
    if (userNav) lockForDeepLink();
    loadPage(route, here.search, userNav);
  };
  // 後台的 slug 表晚到、而且改過：網址列收斂成最新寫法（這台存的是舊表、照舊 slug 開進來的）
  slugsFresh.then(() => {
    if (!currentRoute) return;
    if (isLinkRoute(currentRoute.page)) {
      // 連結頁後台剛改過：外觀（可切換／固定黑底）換了＝換成對的版型重載入；被關掉／改了網址＝404
      const now = resolveRoute(window.location.pathname, window.location.search);
      if (!now) { showNotFound(); return; }
      if (now !== currentRoute) { loadPage(now, readLocation(now).search); return; }
    }
    canonicalize(currentRoute, readLocation(currentRoute));
  });
  if (initRoute && initRoute.page !== 'index') {
    start(initRoute);
  } else if (!initRoute && logicalPath !== '/' && logicalPath !== '/index.html') {
    // 不認得的路徑：可能是後台剛改的 slug（這台還沒讀到）→ 等最新的表再認一次；還是沒有才查後台短網址，都沒有＝404
    Promise.race([slugsFresh, new Promise(r => setTimeout(r, 3000))]).then(() => {
      const late = resolveRoute(pathname, initSearch);
      if (late && late.page !== 'index') { start(late); return; }
      tryShortLink(logicalPath).then((hit) => { if (!hit) loadPage(NOT_FOUND_ROUTE, window.location.search); });
    });
  } else {
    // 首頁初載不跑 loadPage（內容已在 shell）→ 手動掛 snap 模式（mandatory）
    document.documentElement.classList.add('snap-mandatory');
  }
  // index 的初始化由 main-modular.js DOMContentLoaded 處理
}
