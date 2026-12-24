/**
 * SCCD Utility Helpers — IIFE 掛 window.SCCDHelpers
 * <script src="js/utils/helpers.js"> 在所有 HTML head 最後一個 script，先於 main-modular.js
 */

window.SCCDHelpers = window.SCCDHelpers || /** @type {SCCDHelpersAPI} */ ({});

(function(Helpers) {
  'use strict';

  // 站台根 URL：部署在子路徑（GitHub Pages project site / 學校子目錄）時，根目錄絕對路徑
  // （/custom-cursor/x.svg）會指到網域根而 404。classic scripts（generate-app）不能 import
  // ES module 的 site-base.js，從本檔 <script src> 位置推導（js/utils/ → 上兩層 = 站台根）。
  Helpers.siteBase = new URL('../../', document.currentScript.src).href;

  Helpers.sitePath = function(path) {
    var key = String(path).replace(/^\//, '');
    // site-assets.js 填的後台覆蓋（icon/cursor 後台換檔改走 CDN）；未載入或沒對到＝本地檔
    var ov = window.__SCCD_ASSET_OVERRIDES;
    if (ov && ov[key]) return ov[key];
    return new URL(key, Helpers.siteBase).href;
  };

  // 全站 --cursor-* 唯一定義處（CSS 與 JS inline 都寫 var(--cursor-X)）。用絕對 URL：var() 內的相對 url()
  // 由「使用處」解析（stylesheet 深度不同／inline＝文件基準）會差層 404 退回系統游標。
  function setCursorVars() {
    var cursors = {
      'default':     ['default.svg',  '9 2',   'default'],
      'pointer':     ['pointer.svg',  '14 1',  'pointer'],
      'text':        ['typing.svg',   '15 15', 'text'],
      'grab':        ['drag_1.svg',   '15 15', 'grab'],
      'grabbing':    ['drag_2.svg',   '15 15', 'grabbing'],
      'zoom-in':     ['zoom-in.svg',  '9 9',   'zoom-in'],
      'zoom-out':    ['zoom-out.svg', '9 9',   'zoom-out'],
      'w-resize':    ['left.svg',     '2 15',  'w-resize'],
      'e-resize':    ['right.svg',    '28 15', 'e-resize'],
      'not-allowed': ['ban.svg',      '16 16', 'not-allowed'],
    };
    var root = document.documentElement;
    Object.keys(cursors).forEach(function(key) {
      var c = cursors[key];
      root.style.setProperty(
        '--cursor-' + key,
        "url('" + Helpers.sitePath('custom-cursor/' + c[0]) + "') " + c[1] + ', ' + c[2]
      );
    });
  }
  setCursorVars();
  // site-assets.js 拿到後台 cursor 覆蓋後重建一次（經 sitePath 換 CDN URL）
  Helpers.refreshCursorVars = setCursorVars;

  // 版型判斷唯一來源。gate＝橫向手機＋iPad，沿用手機排版；同 css/layout/landscape.css 等處的
  // @media（CSS 無法共用 media query，改這串要同步 CSS）。/create 例外：generate-app/js/utils.js 自有斷點。
  // 2026-11-10 改看方向（iPhone Duo 內螢幕橫拿 951×585 原本掉進 iPad 直向版、iPad Pro 13 直拿 1032 原本走桌面）：
  // 橫的且（高 ≤500 或寬 <1024）＝橫向手機；直的且寬 ≥768＝iPad；桌面＝橫的、≥1024、高 >500
  // 2026-11-16 iPad 不走桌面排版（user「iPad 不需要用 pc 的版面，都使用手機的」，推翻 10-31「版型看寬度」）：
  // 桌面多一個條件＝有 hover（滑鼠／觸控板）；**沒 hover 的橫向不論多大都算橫向手機**（iPad 橫拿 1180×820、iPad Pro 1366×1024）。
  // 用 hover 不用 pointer：hover 只有 hover／none 兩個值＝桌面與手機兩邊互補、不會有裝置兩邊都不是；
  // iPad 接鍵盤觸控板 WebKit 仍回 hover: none＝照樣手機排版。CSS 真桌面那串同步多了 and (hover: hover)
  // 同日再改：只有 library／atlas／create 三頁這樣判，其餘頁 iPad 看螢幕大小（橫拿 ≥1024＝桌面）。字串照舊寫「沒 hover＝手機」，
  // 其餘頁由 layout-mode.js 的 SCCDLayout.mq() 還原成只看寬度（樣式表同一個換法）；JS 自己要寫版型 media 一律包 Helpers.mq()
  Helpers.mq = function(q) { return window.SCCDLayout ? window.SCCDLayout.mq(q) : q; };
  if (window.SCCDLayout) window.SCCDLayout.apply();   // body 裡的 <style>（404 頁）在 head 那次之後才讀到
  Helpers.DESKTOP_MQ = Helpers.mq('(orientation: landscape) and (min-width: 1024px) and (min-height: 501px) and (hover: hover)');
  Helpers.LANDSCAPE_GATE = Helpers.mq('(orientation: landscape) and (max-height: 500px), (orientation: landscape) and (max-width: 1023px), (orientation: landscape) and (hover: none), (min-width: 768px) and (max-width: 1023px), (orientation: portrait) and (min-width: 768px)');
  // MediaQueryList 建一次重複讀：舊版讀 window.innerWidth＝強制 layout，在清單模板迴圈裡每筆一次（手機 activities 續建
  // 4x 降速實測 834ms，user 2026-10-29「marquee 特別卡」）。<768 用 media query 與 CSS 同式
  const _mqPortrait = window.matchMedia('(max-width: 767px)');
  const _mqGate = window.matchMedia(Helpers.LANDSCAPE_GATE);
  Helpers.isLandscapeGate = function() { return _mqGate.matches; };
  // 橫向手機（橫的且高 ≤500 或寬 <1024，或沒 hover 的橫向＝橫拿 iPad）：nav／tab 回 header 帶、內容左右排（user 2026-10-30「底 bar 一屏頁空間不夠」）；
  // iPad（直的、≥768）：維持直向同款底 bar。CSS 對應 landscape.css gate 段內 @media (orientation: landscape) 巢狀段
  Helpers.LANDSCAPE_PHONE = Helpers.mq('(orientation: landscape) and (max-height: 500px), (orientation: landscape) and (max-width: 1023px), (orientation: landscape) and (hover: none)');
  const _mqPhoneLand = window.matchMedia(Helpers.LANDSCAPE_PHONE);
  Helpers.isLandscapePhone = function() { return _mqPhoneLand.matches; };
  // 手機排版＝直向手機（<768）或 gate；桌面排版＝其餘（橫的、≥1024、高 >500、有 hover）
  Helpers.isMobileLayout = function() { return _mqPortrait.matches || _mqGate.matches; };
  Helpers.isDesktopLayout = function() { return !Helpers.isMobileLayout(); };
  // 場上是手機那列 header：手機排版，或連結頁（桌面也是手機版直接貼在中間，css/components/links.css；body class 由 header.js 掛）
  Helpers.usesMobileHeader = function() { return Helpers.isMobileLayout() || document.body.classList.contains('page-links'); };
  // 兩個常用組合（2026-11-02 收斂，取代散在各頁的布林式）：
  // 直向手機＝<768 且非 gate（<768 的窄橫向算 gate、走隨機版 hero）；DSD／hero 的 flex stack 版看這個
  Helpers.isPortraitPhone = function() { return _mqPortrait.matches && !_mqGate.matches; };
  // 底 bar 排版＝直向手機＋iPad；橫向手機 nav／tab 回 header 帶、不算
  Helpers.isBottomBarLayout = function() { return Helpers.isMobileLayout() && !_mqPhoneLand.matches; };
  // 輸入判斷，跟版型分開（hover／滾輪類互動看輸入方式）。「桌面排版＋觸控」＝iPad 橫拿的其餘頁
  // （library／atlas／create 以外）＋有 hover、主要輸入卻是觸控的混合裝置；下面兩個判斷給互動用。
  // iPad 不論接不接 Magic Keyboard 都回報 hover:none／pointer:coarse（WebKit 至今如此）→ 一律當觸控；
  // 觸控筆電主輸入仍是滑鼠＝桌面。勿拿 isMobileLayout() 兼判「是不是觸控」。
  const _mqHover = window.matchMedia('(hover: hover)');
  const _mqCoarse = window.matchMedia('(pointer: coarse)');
  Helpers.canHover = function() { return _mqHover.matches; };
  Helpers.isCoarsePointer = function() { return _mqCoarse.matches; };
  // 觸控／筆 tap 後 WebKit 仍讓 :focus-visible 命中（iPad 實測每顆 btn 點了都有外框，user 2026-10-31）→ html.input-touch 關外框；
  // 鍵盤一按就拿掉＝iPad 接鍵盤的人照常看得到焦點。typography.css 配對規則。
  // 主輸入是觸控的裝置進站就先掛：這個 class 掛在 <html>、配的選擇器是 `html.input-touch :focus-visible`＝一掛整頁樣式重算，
  // 等第一下觸控才掛＝那一下就卡（2026-12-04 手機量到 about ~330ms、library ~490ms，4 倍降速）；進站時頁面還沒內容、重算不花錢
  if (_mqCoarse.matches) document.documentElement.classList.add('input-touch');
  document.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') document.documentElement.classList.add('input-touch'); }, { capture: true, passive: true });
  document.addEventListener('keydown', () => document.documentElement.classList.remove('input-touch'), { capture: true, passive: true });
  // 文字框、滑桿滑鼠點也會命中 :focus-visible（所以各自關了外框）→ 外框只給「用 Tab 移進來」的：Tab 掛 html.input-tab、
  // 滑鼠／觸控按下就拿掉（typography.css 配對規則；選擇器只認那幾個 id／class＝切換不會整頁重算）
  document.addEventListener('keydown', (e) => { if (e.key === 'Tab') document.documentElement.classList.add('input-tab'); }, { capture: true, passive: true });
  document.addEventListener('pointerdown', () => document.documentElement.classList.remove('input-tab'), { capture: true, passive: true });

  // 狀態報讀（無障礙標章 4.1.3）：畫面有變、焦點沒動的操作（切 mode、篩選、切分頁、暫停動畫）用 role=status 告訴報讀軟體。
  // 區塊進站就建好＝報讀軟體先看到它，之後改字才會念；先清空再寫＝同一句連續兩次也會念
  const _status = document.createElement('div');
  _status.id = 'sr-status';
  _status.className = 'sr-only';
  _status.setAttribute('role', 'status');
  _status.setAttribute('aria-live', 'polite');
  _status.setAttribute('aria-atomic', 'true');
  document.body.appendChild(_status);
  let _statusTimer = 0;
  Helpers.announce = function(msg) {
    _status.textContent = '';
    clearTimeout(_statusTimer);
    _statusTimer = setTimeout(() => { _status.textContent = msg || ''; }, 60);
  };

  // 全站「暫停動畫」（無障礙標章 2.2.2）：會自己一直動的東西（跑馬燈、漂浮、輪播、logo、閃爍）一次停住／放開，同分頁有效。
  // CSS 無限循環＝html.motion-paused 一條規則（typography.css）；JS 的迴圈各自在 tick 開頭看 motionPaused；
  // 要在切換當下做事的聽 window 'motion:paused'。共用部分與開關鈕在 modules/ui/motion-pause.js
  let _motionPaused = false;
  try { _motionPaused = sessionStorage.getItem('sccd-motion-paused') === '1'; } catch (e) { /* 讀不到＝沒暫停 */ }
  Helpers.motionPaused = _motionPaused;
  document.documentElement.classList.toggle('motion-paused', _motionPaused);
  Helpers.setMotionPaused = function(on) {
    Helpers.motionPaused = !!on;
    try { sessionStorage.setItem('sccd-motion-paused', on ? '1' : '0'); } catch (e) { /* 存不了＝只這一頁有效 */ }
    document.documentElement.classList.toggle('motion-paused', !!on);
    window.dispatchEvent(new CustomEvent('motion:paused', { detail: !!on }));
    Helpers.announce(on ? '已暫停動畫' : '已恢復播放動畫');
  };

  // 實機效能診斷開關（user 在 iPad 上一項一項關、親自感覺哪個差最多）：?perf=nologo,nocardmq（逗號分隔）存 sessionStorage
  // ＝同分頁有效（換頁、整頁重載都在），?perf= 清掉；同 ?gpulogo=1 的做法。nologo＝lottie-visibility.js、nofloat＝atlas.js；
  // nomq（全站無限循環，合成器版 logo 除外）／nocardmq（library 色卡・灰卡標題跑馬燈）／noticker（awards logo ticker）＝下面每秒巡一次停掉
  // （CSS 動畫隨 DOM 重建會換新的，停一次不夠）。沒開任何開關＝空集合、什麼都不掛
  Helpers.perf = new Set();
  try {
    const q = new URLSearchParams(location.search).get('perf');
    if (q) sessionStorage.setItem('sccd-perf', q); else if (q !== null) sessionStorage.removeItem('sccd-perf');
    Helpers.perf = new Set((sessionStorage.getItem('sccd-perf') || '').split(',').map(s => s.trim()).filter(Boolean));
  } catch (e) { /* 讀不到 storage＝全關 */ }
  if (Helpers.perf.size) {
    console.info('[perf] 診斷開關：' + [...Helpers.perf].join(', '));
    const all = Helpers.perf.has('nomq');
    const sel = [Helpers.perf.has('nocardmq') && '.color-rect-title-inner, .lib-title-track',
                 Helpers.perf.has('noticker') && '#library-awards-ticker'].filter(Boolean).join(', ');
    // 只停無限循環：一刀切 animation-play-state 會把一次性的進場 keyframe 也卡住
    if (all || sel) setInterval(() => document.getAnimations().forEach((a) => {
      const fx = /** @type {KeyframeEffect} */ (a.effect);
      if (a.playState !== 'running' || !fx || fx.getComputedTiming().iterations !== Infinity) return;
      if (/** @type {CSSAnimation} */ (a).animationName === 'logo-spin') return;
      if (all || (fx.target && fx.target.closest(sel))) a.pause();
    }), 1000);
  }

  Helpers.scrollToElement = function(target, offset, behavior) {
    offset = offset || 0;
    behavior = behavior || 'smooth';

    let element;
    if (typeof target === 'string') {
      if (!target.startsWith('#')) return;
      try {
        element = document.querySelector(target);
      } catch (e) {
        return;
      }
    } else {
      element = target;
    }

    if (!element) return;

    const y = element.getBoundingClientRect().top + window.pageYOffset + offset;
    window.scrollTo({ top: y, behavior: behavior });
  };

  Helpers.setActive = function(activeElement, siblings, activeClass) {
    if (!activeElement) return;
    activeClass = activeClass || 'active';
    siblings.forEach(function(el) { el.classList.remove(activeClass); });
    activeElement.classList.add(activeClass);
  };

  Helpers.filterElements = function(elements, filterValue, displayStyle, dataAttribute) {
    displayStyle = displayStyle == null ? 'block' : displayStyle;   // '' ＝清掉 inline、display 交回 CSS
    dataAttribute = dataAttribute || 'data-category';

    elements.forEach(function(el) {
      const category = el.getAttribute(dataAttribute);
      el.style.display = (filterValue === 'all' || category === filterValue) ? displayStyle : 'none';
    });
  };

  // 三原色唯一來源（＝ variables.css --color-pink / green / blue）；順序＝全站「rgb」慣例 粉／綠／藍
  Helpers.ACCENT_COLORS = Object.freeze(['#FF448A', '#00FF80', '#26BCFF']);
  let _lastColorIndex = -1;

  // 隨機一色，不跟上一次（全站共用）重複；avoid＝再排除這個色（同一元素每次 hover 都換色用，user 2026-11-04）
  Helpers.getRandomAccentColor = function(avoid) {
    const skip = avoid ? Helpers.ACCENT_COLORS.findIndex(c => c.toLowerCase() === String(avoid).trim().toLowerCase()) : -1;
    let index;
    do { index = Math.floor(Math.random() * Helpers.ACCENT_COLORS.length); } while (index === _lastColorIndex || index === skip);
    _lastColorIndex = index;
    return Helpers.ACCENT_COLORS[index];
  };

  Helpers.getRandomRotation = function() {
    let deg;
    do { deg = Math.round(Math.random() * 10) - 4; } while (deg === 0);
    return deg;
  };

  // 卡片內圖片 hover 離開換新角（user 2026-10-19）：用各自的角度產生器 gen 重抽，跟舊角 prev 差 ≥1° 才算「新」（差太少看起來像沒換）。
  // gen 可回數字或 '4.2deg' 字串，prev 同；回傳 gen 的原格式
  Helpers.rerollAngle = function(gen, prev) {
    const p = parseFloat(String(prev)) || 0;
    let d;
    do { d = gen(); } while (Math.abs(parseFloat(String(d)) - p) < 1);
    return d;
  };

  // 真桌面 header 幾何（唯一來源＝variables.css --header-logo-top／--logo-lg／--logo-sm）：logo 大小依視窗高等比
  // （1920×960＝180／100）、mode／menu 鈕 48 置中於縮小態 logo 中線。真桌面外回 36／180／100（呼叫端本來就只在桌面用）
  Helpers.headerGeom = function() {
    const cs = getComputedStyle(document.documentElement);
    const logoTop = parseFloat(cs.getPropertyValue('--header-logo-top')) || 36;
    const logoLg = parseFloat(cs.getPropertyValue('--logo-lg')) || 180;
    const logoSm = parseFloat(cs.getPropertyValue('--logo-sm')) || 100;
    const mid = logoTop + logoSm / 2;
    return { logoTop, mid, btnTop: mid - 24, btnBottom: mid + 24, logoLg, logoSm };
  };

  // 「inline 有底色」的鏡像標記 .has-inline-bg：themes（inverse.css／color.css）與 library.css 認它翻字色／底色，不寫 [style*="background"]——
  // WebKit 只要樣式表有任何 [style…] 選擇器，全站每次 inline style 寫入都走慢路徑（atlas 100 個名字寫 inline＋重算：WebKit 36ms→4ms，2026-11-17）。
  // 語意刻意同舊選擇器（style 字串含 background，連 transition: background… 也算）：JS 寫完／清掉那幾類元素
  // （list-header／list-item／list-content／press-item／files-item…，見 themes）的 inline 底色就呼叫；出生就帶的模板直接寫 class
  Helpers.syncInlineBg = function(el) {
    if (el) el.classList.toggle('has-inline-bg', (el.getAttribute('style') || '').includes('background'));
  };
  Helpers.setInlineBg = function(el, value) {
    el.style.background = value;
    Helpers.syncInlineBg(el);
  };

  // 點了會退場的鈕／連結：退場途中保持 hover 樣子（user 2026-10-21，同 header menu 鈕）。退場起跑當下把 el＋子孫的
  // computed 底色／字色凍成 inline !important——鈕滑出游標底下、游標移開（:hover 與 mouseleave 拆色）都不掉色；
  // 收完 releaseHover 還原。svg 內部不凍（Lottie logo 節點上百、色走 fill）。已凍著再呼叫＝沿用第一次（退場中途又被
  // 關一次時游標可能已離開）→ 每條會中斷退場的路徑（重開等）都要先 release。
  // ⚠️ 凍住期間別處用非 important 寫同屬性會蓋掉凍結值（CSSOM 規則）→ release 時那格留新值、不還原舊值
  const HOLD_PROPS = ['background-color', 'color'];
  Helpers.holdHover = function(el) {
    if (!el || el._hoverHold) return;
    const nodes = /** @type {HTMLElement[]} */ ([el, ...el.querySelectorAll(':not(svg *)')]);
    const frozen = nodes.map(n => { const cs = getComputedStyle(n); return HOLD_PROPS.map(p => cs.getPropertyValue(p)); });
    const saved = nodes.map(n => HOLD_PROPS.map(p => [n.style.getPropertyValue(p), n.style.getPropertyPriority(p)]));
    nodes.forEach((n, i) => HOLD_PROPS.forEach((p, j) => n.style.setProperty(p, frozen[i][j], 'important')));
    nodes.forEach(Helpers.syncInlineBg);
    el._hoverHold = () => nodes.forEach((n, i) => {
      HOLD_PROPS.forEach((p, j) => {
        if (n.style.getPropertyPriority(p) !== 'important' || n.style.getPropertyValue(p) !== frozen[i][j]) return;
        const [v, pr] = saved[i][j];
        if (v) n.style.setProperty(p, v, pr); else n.style.removeProperty(p);
      });
      Helpers.syncInlineBg(n);
    });
  };
  Helpers.releaseHover = function(el) {
    const release = el && el._hoverHold;
    if (!release) return;
    delete el._hoverHold;
    release();
  };

  // Fisher–Yates 原地洗牌、回傳同一陣列（要保留來源順序／來源是 frozen 時先 [...arr] 複製）
  Helpers.shuffle = function(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };

})(window.SCCDHelpers);

// Register GSAP plugins（需在 GSAP 載入後執行）
if (typeof gsap !== 'undefined') {
  const plugins = [];
  if (typeof ScrollTrigger !== 'undefined') plugins.push(ScrollTrigger);
  if (typeof ScrollToPlugin !== 'undefined') plugins.push(ScrollToPlugin);
  if (typeof CustomEase !== 'undefined') plugins.push(CustomEase);
  if (plugins.length > 0) gsap.registerPlugin(...plugins);
  // GSAP core 不認 'cubic-bezier(...)' 字串（靜默退回 power1.out）→ 具名註冊，motion.js EASE.wipe 用
  if (typeof CustomEase !== 'undefined') CustomEase.create('wipe', '0.25,0,0,1');   // ＝ CSS --ease-wipe
}
