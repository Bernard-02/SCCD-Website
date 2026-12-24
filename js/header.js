/**
 * Header Module
 * 處理導航列、手機選單、Logo 動畫與滾動隱藏
 */

import { initMobileMenu, closeMobileMenu, isMenuBtnBack } from './mobile-menu.js';
import { getHeaderTargets } from './modules/lightbox/lightbox-shell.js';
import { DUR, EASE, revealDur } from './modules/ui/motion.js';
import { prefersReducedMotion } from './modules/ui/reduce-motion.js';
import { sitePath } from './modules/ui/site-base.js';
import { bindArrowSpin, randomSpinAngle } from './modules/ui/arrow-spin.js';
import { loadUiLabels, applyUiLabels } from './modules/ui/ui-labels.js';
import { runLottieWhenVisible, logoSource, prefetchLogos } from './modules/ui/lottie-visibility.js';
import { revealHidden } from './modules/ui/scroll-animate.js';
import { currentPage, currentPageFile } from './config/slugs.js';

function getFooterHideTargets() {
  // bars only：logo 改走 hero clip-reveal 滑動（見 footerHideLogo/footerShowLogo），不再跟 bars 一起 clip-path wipe
  // 手機 slide-in 開著時 menu 鈕是返回鍵（mobile-menu.js 返回態）＝不收
  return [...getHeaderTargets()].filter(el => el && !(modeBtnCreateHidden && el.id === 'mode-btn')
    && !(isMenuBtnBack() && el.querySelector('.mobile-menu-btn')));
}

// footer-near hide 的 logo：桌面 id=header-logo / 手機 id=header-logo-mobile。
// gate 跟「哪排 header 在場上」走（<1200 平板/手機/矮橫向都換手機排，同 lightbox-shell getHeaderTargets），
// 不同於 footer 版型的 usesMobileFooter()（仍 768——平板 footer 照桌面 scatter）。
// 回傳 { logo, mask }：mask = 外層 <a>（hero 慣例遮罩）。
function getFooterHideLogo() {
  const isMobile = SCCDHelpers.usesMobileHeader();
  const logo = document.getElementById(isMobile ? 'header-logo-mobile' : 'header-logo');
  if (!logo) return null;
  return { logo, mask: /** @type {HTMLElement|null} */ (logo.parentElement) };
}

// logo 的 footer-near 收/展（2026-07-15 由 clip-path wipe 改 hero clip-reveal：<a> 遮罩 + 本體 yPercent 滑動）。
// killTweensOf 限定 yPercent：logo 身上還有 scroll-shrink ScrollTrigger（width/height），全殺會卡 180。
// 遮罩 overflow 只在動畫期間掛（Lottie 齒輪 paint 超出 box，常駐 hidden 會裁外圈）。
// 視覺位移減半（user 2026-07-15「往下的位移再少一點」）：logo +100% 同時遮罩反向 -50%——
// 相對位移仍 100%（完整裁切藏好），但 logo 在畫面上只走 (1-0.5)×高。遮罩是 <a>（transform 不影響 layout）。
const LOGO_HIDE_COUNTER = 0.5;
function footerHideLogo(opts = {}) {
  const t = getFooterHideLogo();
  if (!t) return;
  gsap.killTweensOf(t.logo, 'xPercent,yPercent');
  // ?? 不用 ||：初次載入同步允許 duration:0 瞬間收起（|| 會把 0 當 falsy 打回 DUR.slow）
  const vars = { duration: opts.duration ?? DUR.slow, ease: opts.ease || EASE.enterSoft, overwrite: 'auto' };
  // 藏起方向：一律四向隨機、每次收都重抽（user 2026-11-21 全站四向；原本 footer-near／待機固定由下、只有進站傳四向）。
  // 展開（footerShowLogo）x/y 都補回 0＝從收進去那一側回來。遮罩反向 50% 跟著方向走（Math.sign 另一軸＝0 不動）。110：貼遮罩邊的 100 會留 1px 殘線
  const hid = opts.hid || revealHidden();
  if (t.mask) {
    gsap.killTweensOf(t.mask, 'xPercent,yPercent');
    t.mask.style.overflow = 'hidden';
    // header 本體已放行（navigation.css），<a> 遮罩是自己吃事件的互動容器：logo 滑出後框還在原位，
    // 會搶走底下內容的點擊（手機 about 錨點列點 Vision 跳回首頁，2026-09-28 驗出）→ 收起起就不可點，展開起才還原
    t.mask.style.pointerEvents = 'none';
    gsap.to(t.mask, {
      xPercent: -Math.sign(hid.xPercent) * 100 * LOGO_HIDE_COUNTER,
      yPercent: -Math.sign(hid.yPercent) * 100 * LOGO_HIDE_COUNTER, ...vars,
    });
  }
  gsap.to(t.logo, { ...hid, ...vars });
}
function footerShowLogo(opts = {}) {
  const t = getFooterHideLogo();
  if (!t) return;
  gsap.killTweensOf(t.logo, 'xPercent,yPercent');
  const vars = { duration: opts.duration || DUR.slow, ease: opts.ease || EASE.enterSoft, overwrite: 'auto' };
  if (t.mask) {
    gsap.killTweensOf(t.mask, 'xPercent,yPercent');
    t.mask.style.overflow = 'hidden';
    // 展開起就還原可點（滑回視野中）：綁在 onComplete 會被 lightbox 存 cssText / 換頁 killTweensOf 跳過而卡 none
    t.mask.style.pointerEvents = '';
    gsap.to(t.mask, { xPercent: 0, yPercent: 0, ...vars });
  }
  const settle = () => {
    if (t.mask) { t.mask.style.overflow = ''; gsap.set(t.mask, { clearProps: 'transform' }); }
    gsap.set(t.logo, { clearProps: 'transform' });
  };
  gsap.to(t.logo, {
    xPercent: 0, yPercent: 0, ...vars,
    onComplete: settle,
    // snapOnInterrupt（進站進場用）：被外部砍中途就直接落定，別留一顆藏在遮罩裡的 logo；一般 footer-near 展開不設（收起會接手）
    onInterrupt: opts.snapOnInterrupt ? settle : undefined,
  });
}
// ── 進站 header 進場（user 2026-10-26「每次進站 logo 跟兩顆鈕都 clip-reveal 進場」）：取代整個 header opacity 淡入 ──
// prepare：header HTML 注入後同步呼叫（同一 task、首繪前）＝logo／鈕先藏進各自遮罩（沿用 footer-near 那套，duration 0）；
// play：revealHeaderWhenReady／intro 到了「要顯示 header」的時點呼叫＝header opacity 直接開 1（內容都藏著、看不出）、
//   等 logo Lottie DOMLoaded（封頂 800ms，不然 Lottie 晚到會先露空框）再 logo＋鈕一起滑入（logo 隨機四向、鈕隨機四向／手機一致往上）。
// 不走：/create（logo 由 typewriter 接管、mode 鈕收著）、reduced-motion；
// 手機 slide-in 開著（deep-link）只放 logo、鈕由 slide-in 關閉時展。SPA 換頁 header 不重載＝只有進站這一次。
let _entrancePrepared = false;
let _entranceWaiting = false;   // 等 logo Lottie 的那段：這期間重複呼叫不搶先掛 header-entered
/** @type {(() => void) | null} */
let _logoReadyResolve = null;
let _logoReady = Promise.resolve();
// 連結頁（css/components/links.css）：public 只留 logo＋mode 鈕、學生版只留 logo；桌面也用手機那列 header（SCCDHelpers.usesMobileHeader）。
// 進場預藏要挑對那列 → 冷載入在 prepareHeaderEntrance 前先掛（正式站 /links 是 index.html 殼，HTML 上的 class 不在）
// 看網址的路由名、不看呼叫端傳的：header init 傳檔名（學生版＝hello）、router 傳路由名（student-links）。用檔名判＝把 HTML 預寫的
// class 拔掉，第一次來 header.html 沒快取、header 比 router 晚跑就補不回來（桌面 /hello 變回桌面 header，2026-12-13）
function syncLinkPageClass() {
  const page = currentPage();
  // 剛開的連結頁、這台還沒拿到最新清單：先照 HTML 預寫的 class，清單到了 router 換頁再對一次
  if (!page && /\/(links|hello)\.html$/.test(window.location.pathname)) return;
  document.body.classList.toggle('page-links', page === 'links' || page === 'student-links');
  document.body.classList.toggle('page-student-links', page === 'student-links');
}
/** @param {string} currentPage */
function prepareHeaderEntrance(currentPage) {
  if (typeof gsap === 'undefined') return;
  // reload /create：mode 鈕首繪前就收好（之後 updateToggleBtnVisualState 再叫＝已收著、no-op），不在眼前滑出去
  if (currentPage === 'create' || currentPage === 'generate') { animateHeaderModeBtnHide(0); return; }
  if (prefersReducedMotion()) return;
  _logoReady = new Promise(r => { _logoReadyResolve = r; });
  footerHideLogo({ duration: 0, hid: revealHidden() });
  footerHideBars({ duration: 0 });
  _entrancePrepared = true;
}
export function playHeaderEntrance() {
  const header = /** @type {HTMLElement|null} */ (document.querySelector('#site-header header'));
  if (!header) return;
  // 首頁 header 出生 opacity 0（index.html）且有 transition：要瞬開，滑入才不會前半段半透明
  header.style.transition = 'none';
  header.style.opacity = '1';
  header.style.setProperty('--header-pe', 'auto');
  requestAnimationFrame(() => { header.style.transition = ''; });
  // html.header-entered＝header 鈕進場那一拍：右下 footer 鈕跟著同拍進場（footer-scatter.js syncFooterBtn 看這個 class）
  const entered = () => document.documentElement.classList.add('header-entered');
  if (!_entrancePrepared) { if (!_entranceWaiting) entered(); return; }   // 沒預藏（/create、reduced-motion）＝當下就算進場
  _entrancePrepared = false;
  _entranceWaiting = true;
  Promise.race([_logoReady, new Promise(r => setTimeout(r, 800))]).then(() => {
    footerShowLogo({ snapOnInterrupt: true });
    // 手機 slide-in 開著（deep-link）才不放鈕、等它關閉時展；lightbox 不收 header 鈕（lightbox-shell.js）
    if (!slideInCoversHeader()) footerShowBars({ snapOnInterrupt: true });
    _entranceWaiting = false;
    entered();
  });
}
const slideInCoversHeader = () => document.documentElement.classList.contains('has-slide-in')
  && !document.documentElement.classList.contains('overlay-no-dim');

// bars 的 footer-near 收/展：2026-07-15 改成完全比照 hero 字卡 clip-reveal（hero-animation.js offsetFor）：
// **遮罩(wrapper)負責 rotate + overflow，child 平移剛好 ±100% 自身尺寸滑出遮罩**。
// 關鍵＝rotate 搬到 wrapper（不留在 child）：child 相對遮罩無旋轉 → 剪裁邊界貼齊 child 邊、收起不切旋轉凸角
// （免 overflow-clip-margin），位移又剛好 ±100% child＝最短、不飄（先前 rotate 留 child + 像素超量位移 →
//  切角 pop＋位移過多＋偏移，user 2026-07-15 回報）。lightbox 仍用 lightbox-shell 的 clip-path 那套。
const BAR_HIDE_DIRS = ['top', 'right', 'bottom', 'left'];
// 位移在「剛好貼齊遮罩邊」外再多滑的餘量：實色 bar 在剛好 ±自身尺寸（貼邊）會留 sub-pixel 縫（user 回報
// 「左右收會剩一個縫隙」；hero 字卡是透明字看不出、實色 bar 才顯）。加 buffer 一定滑過邊、無縫。
const BAR_HIDE_BUFFER = 12;
// child 藏起位移（px，wrapper 的 local/旋轉座標系內）：貼齊該方向遮罩邊 + buffer。left 用遮罩寬（margin 已搬到遮罩外＝鈕寬）；
// 其餘用 bar 自身尺寸。
function barHideOffset(dir, bar, mask) {
  const B = BAR_HIDE_BUFFER;
  switch (dir) {
    case 'top':    return { x: 0, y: -(bar.offsetHeight + B) };
    case 'bottom': return { x: 0, y: bar.offsetHeight + B };
    case 'right':  return { x: bar.offsetWidth + B, y: 0 };
    case 'left':   return { x: -(mask.offsetWidth + B), y: 0 };
    default:       return { x: 0, y: bar.offsetHeight + B };
  }
}
// mode／menu 鈕都四方向隨機（user 2026-11-21 全站四向；舊版 mode 鈕不往左＝header 多條 bar 時防撞鄰居，
// 現在遮罩＝鈕本身形狀、左收也裁在自己框內、碰不到鄰居）
/** @param {Element} [_bar] 舊呼叫端相容、不再用 */
function pickBarDir(_bar) {
  return BAR_HIDE_DIRS[Math.floor(Math.random() * BAR_HIDE_DIRS.length)];
}
// 每顆鈕包一層遮罩(wrapper)：遮罩 overflow → 鈕在遮罩內平移、剪裁貼齊鈕邊（鈕的傾角見 lendCssRotToMask）。
// overflow 只在動畫期間掛（常駐會裁 focus outline，a11y）。
function ensureBarMask(bar) {
  const parent = bar.parentElement;
  if (parent && parent.classList.contains('header-bar-clip')) return parent;
  if (!parent) return null;
  const mask = document.createElement('div');
  mask.className = 'header-bar-clip';
  mask.style.flexShrink = '0';
  // 遮罩＝鈕本身形狀（圓鈕圓遮罩）：滑出時不被方框直邊切（user 2026-10-01）
  mask.style.borderRadius = getComputedStyle(bar).borderRadius;
  // 鈕的 margin-left（menu 鈕 ml-md）搬到遮罩外：遮罩含 margin＝從左邊進出時鈕在兩顆鈕的間距裡現身、沒被裁（user 2026-10-20）
  const ml = getComputedStyle(bar).marginLeft;
  if (parseFloat(ml)) { mask.style.marginLeft = ml; bar.style.marginLeft = '0px'; }
  parent.insertBefore(mask, bar);
  mask.appendChild(bar);
  return mask;
}
// mode／menu 鈕的角度在樣式表（buttons.css rotate(var(--hdr-rot))，hover 抽角）不在 inline → ensureBarMask 搬不到：
// 遮罩維持正的、overflow:clip 一開，斜鈕的角就被正遮罩切掉、滑出全程缺角（user 2026-10-01「開 share/lightbox 時
// menu btn 出場先被 crop」，headless 3.6° 實拍上緣被切成水平線）。收起期間把角度借給遮罩、鈕本身 GSAP rotation 0
// （inline 蓋過樣式表）→ 鈕在同角度遮罩內平移、剪裁貼齊鈕邊；clearBarMask 展開完還原（遮罩去角、清 inline → 樣式表角度回來）。
// 遮罩含鈕的 marginLeft → 旋轉中心算到鈕中心。
// 手機 header 鈕（mode／menu）每點一次換角：跟現角保證有差（randomSpinAngle，全站 −4~+6；user 2026-10-27）。
// 呼叫時機＝cycleHeaderBtn 的 swap（鈕藏在遮罩外那刻）：角度借給遮罩中 → 遮罩同步換角、進場就是新角（不在點擊當下換＝出場中鈕會跳角）
export function rerollMobileBtnRot(bar) {
  if (!bar) return;
  const prev = parseFloat(bar.style.getPropertyValue('--hdr-rot')) || 0;
  bar.style.setProperty('--hdr-rot', `${randomSpinAngle(prev)}deg`);
  const mask = bar.parentElement;
  if (mask?.dataset.lentRot) mask.style.transform = `rotate(${bar.style.getPropertyValue('--hdr-rot')})`;
}
function lendCssRotToMask(bar, mask) {
  const rot = parseFloat(getComputedStyle(bar).getPropertyValue('--hdr-rot'));
  if (!rot) return;
  const ml = parseFloat(getComputedStyle(bar).marginLeft) || 0;
  const bw = /** @type {HTMLElement} */ (bar).offsetWidth || 1;
  mask.style.transformOrigin = `${((ml + bw / 2) / (ml + bw)) * 100}% center`;
  mask.style.transform = `rotate(${rot}deg)`;
  mask.dataset.lentRot = '1';
  gsap.set(bar, { rotation: 0 });
}
// opts.bars：指定要收／放的鈕（預設＝這排全部，返回態的 menu 鈕除外）
function footerHideBars(opts = {}) {
  if (typeof gsap === 'undefined') return;
  const bars = opts.bars || getFooterHideTargets();
  if (!bars.length) return;
  bars.forEach(settleBtnCycle);   // 換 icon 中被收起：先把 cycle 收尾，否則 onComplete 永遠不跑＝鈕卡在凍色、icon 不換（user 2026-10-20）
  gsap.killTweensOf(bars);
  // <1200＝手機 header 排（mode + 漢堡兩顆鈕）：一致往上滑收，配 .mobile-header-bg 底色帶的上滑（乾淨的手機式收起）。
  // 桌面散佈版(≥1200) header bars 才用隨機四方向 scatter。user 2026-08-10：兩顆鈕隨機四方向收看起來很奇怪。
  const mobileHeader = SCCDHelpers.usesMobileHeader();
  const offsets = bars.map(bar => {
    const mask = ensureBarMask(bar);
    if (mask) { mask.style.overflow = 'clip'; lendCssRotToMask(bar, mask); }
    // 停用 .mobile-header-btn 的 CSS `transition: transform`（buttons.css）：否則會跟 GSAP 的 x/y tween 互搶——
    // 每幀被 0.4s ease 重新平滑一次 → 拖影、又慢又「怪」（clip-path 版無此問題：它動 clip-path 不動 transform）。
    /** @type {HTMLElement} */ (bar).style.transition = 'none';
    return barHideOffset(mobileHeader ? 'top' : pickBarDir(bar), bar, mask || bar);
  });
  gsap.to(bars, {
    x: i => offsets[i].x,
    y: i => offsets[i].y,
    duration: opts.duration ?? DUR.slow, ease: opts.ease || EASE.enterSoft, overwrite: 'auto',
  });
}
function footerShowBars(opts = {}) {
  if (typeof gsap === 'undefined') return;
  // 換 icon 中的鈕本來就沒收著（cycleHeaderBtn 只對顯示中的鈕跑）：砍它的 tween＝換 icon 被截斷、鈕跳回原位
  // （slide-in 關閉：menu 鈕正從返回箭頭換回漢堡，mode 鈕延後展開會撞上）
  const bars = (opts.bars || getFooterHideTargets()).filter(b => !btnCycles.has(b));
  if (!bars.length) return;
  gsap.killTweensOf(bars);
  gsap.to(bars, {
    x: 0, y: 0,
    duration: opts.duration ?? DUR.slow, ease: opts.ease || EASE.enterSoft, overwrite: 'auto',
    onComplete: () => bars.forEach(clearBarMask),
    // snapOnInterrupt（進站進場用）：被外部砍中途＝直接歸位清遮罩（同 footerShowLogo）
    onInterrupt: opts.snapOnInterrupt ? () => bars.forEach(clearBarMask) : undefined,
  });
}
// 歸零 translate（rotate 已在 wrapper，child transform 純平移 → clearProps 安全）＋還原 transition ＋卸遮罩 overflow。
function clearBarMask(bar) {
  gsap.set(bar, { clearProps: 'transform' });
  /** @type {HTMLElement} */ (bar).style.transition = '';  // 還原（hide 時暫設 none；menu 旋轉平滑切換要用回）
  const mask = bar.parentElement;
  if (mask && mask.classList.contains('header-bar-clip')) {
    mask.style.overflow = '';
    // 借出的角度還給鈕（見 lendCssRotToMask）：同幀清掉遮罩角度，鈕的樣式表 rotate(var(--hdr-rot)) 已隨 clearProps 回來
    if (mask.dataset.lentRot) { mask.style.transform = ''; delete mask.dataset.lentRot; }
  }
}
// header 鈕換 icon（mode 切換／menu 開合）＝整顆鈕 clip-reveal 出場 → 換 → 進場（user 2026-10-20，取代只滑 icon／mode icon 直接切）。
// 遮罩同 footer-near 收鈕（ensureBarMask＋lendCssRotToMask）；出、進各自隨機方向，每半段 DUR.base＝總長 0.8s（user 10-20 嫌 0.3 太快）。
// 出場那半段凍住點擊當下的底色／icon 色：mode 切換時 body class 立刻換，不凍＝舊 icon 穿新顏色出場；換 icon 那刻放開。
// 鈕沒顯示、或正被 footer-near／/create／lightbox 收著＝直接換。出場中再點＝只換成最新的 swap；進場中再點＝從目前位置重新出場
/** @type {WeakMap<HTMLElement, { phase: 'out' | 'in', swap: () => void }>} */
const btnCycles = new WeakMap();
// 進行中的 cycle 直接收尾（要砍鈕 tween 前呼叫、或進場發現 tween 已被外部砍掉）：補做待辦的 swap、解凍、清遮罩。
// 狀態機只靠 onComplete 推進，tween 被 killTweensOf 砍掉＝永遠停在 out：底色凍住、icon 不換、之後每次點都 return（2026-10-20 實測）
function settleBtnCycle(bar) {
  const state = btnCycles.get(bar);
  if (!state) return;
  btnCycles.delete(bar);
  state.swap();
  SCCDHelpers.releaseHover(bar);
  clearBarMask(bar);
}
/** @param {HTMLElement} bar @param {() => void} swap */
export function cycleHeaderBtn(bar, swap) {
  let state = btnCycles.get(bar);
  // 死狀態：有狀態但鈕身上已沒有 x/y tween＝cycle 被外部砍掉（settleBtnCycle 沒經過的路徑）→ 收尾後當新 cycle 跑
  if (state && !gsap.getTweensOf(bar).some(t => 'x' in t.vars || 'y' in t.vars)) { settleBtnCycle(bar); state = undefined; }
  if (state) {
    state.swap = swap;
    if (state.phase === 'out') return;
  } else if (typeof gsap === 'undefined' || prefersReducedMotion() || !bar.getClientRects().length
    || (modeBtnCreateHidden && bar.id === 'mode-btn')
    // 被收著／收展中＝有位移或位移補間（hover 抽角的 --hdr-rot 補間不算：點擊當下常在跑）
    || gsap.getProperty(bar, 'x') || gsap.getProperty(bar, 'y')
    || gsap.getTweensOf(bar).some(t => t.isActive() && ('x' in t.vars || 'y' in t.vars))) {
    swap();
    SCCDHelpers.releaseHover(bar);   // mode 鈕點擊時先凍了（theme-toggle）
    return;
  }
  const s = state || { phase: 'out', swap };
  btnCycles.set(bar, s);
  s.phase = 'out';
  const mask = ensureBarMask(bar);
  if (!state) {
    // hover 抽角的 --hdr-rot 補間可能還在跑：先跑完再借角給遮罩，否則遮罩拿到半途角、回位時才跳到終點角＝「回原位又轉一次」
    gsap.getTweensOf(bar).forEach(t => { if ('--hdr-rot' in t.vars) t.progress(1); });
    if (mask) { mask.style.overflow = 'clip'; lendCssRotToMask(bar, mask); }
    bar.style.transition = 'none';
  }
  SCCDHelpers.holdHover(bar);
  const off = barHideOffset(pickBarDir(bar), bar, mask || bar);
  // onComplete 都先驗「狀態還是這個 cycle」：in-tween 最後一幀再點＝新 out-tween 建好但同 tick 舊 in-tween 先完成、
  // 它的 onComplete 會把新狀態刪掉＋清遮罩（鈕露在遮罩外滑、再點就繞過狀態機 icon 對不上；trace 實抓 2026-10-20）
  // onInterrupt＝被外部 killTweensOf 砍中途（換頁 cleanupPageModules 砍 header 鈕、lightbox／footer-near…）直接收尾：
  // 不然鈕停在遮罩內半路（user 2026-10-26 點選單連結換頁偶發、headless 3 次中 2 次），砍 tween 的呼叫端不用個個記得先 settle。
  // 再點（in 最後一幀新 out 蓋掉舊 in）也會觸發 in 的 onInterrupt → phase 已被改成 'out' 就不理
  gsap.to(bar, {
    x: off.x, y: off.y, duration: DUR.base, ease: EASE.exit, overwrite: 'auto',
    onInterrupt: () => { if (btnCycles.get(bar) === s && s.phase === 'out') settleBtnCycle(bar); },
    onComplete: () => {
      if (btnCycles.get(bar) !== s) return;
      s.swap();
      SCCDHelpers.releaseHover(bar);
      s.phase = 'in';
      const from = barHideOffset(pickBarDir(bar), bar, mask || bar);
      gsap.fromTo(bar, { x: from.x, y: from.y }, {
        x: 0, y: 0, duration: DUR.base, ease: EASE.enter, overwrite: 'auto',
        onInterrupt: () => { if (btnCycles.get(bar) === s && s.phase === 'in') settleBtnCycle(bar); },
        onComplete: () => { if (btnCycles.get(bar) !== s || s.phase !== 'in') return; btnCycles.delete(bar); clearBarMask(bar); },
      });
    },
  });
}

// 左下「當前頁」卡不收、跟著內容走＝原生 sticky（user 2026-09-27「不需要收起，跟畫面一起上去，像 nav btn」；
// 前一版在 scroll 事件寫 translate，永遠比合成器的捲動慢一幀＝「往下會抖」，已棄）。
// 卡在 #page-indicator-track 底端 sticky bottom＝貼底界線（navigation.css --desk-bottom-anchor）；這裡只給軌道範圍＝「main 第一屏的卡位」→ main 底：
// 停在 main 時卡剛好在左下界線、往下捲釘住；往上捲第一下就跟著 main 往下走＝同 frame 裡的 nav btn（user 2026-11-05：
// 原本軌道從 hero 底起算＝往上捲前 ~800px 卡釘著不動、nav 已經在往下走）。沒 hero 從頁頂（整頁釘住）。
// hero 期間看不到卡靠的是遮罩：snap 到 main 才 clip-reveal（settleIndCard）。
// 捲動零 JS；換頁 / resize / 內容長高（main ResizeObserver）才重算。
// 底量 main 不量 footer（2026-10-01）：footer.html 是 async 載入，比這裡晚到時舊版退回視窗底＝跟 hero 底同點、
// 軌道高 0 → 卡黏在 hero 底（矮視窗捲進 main 時卡在畫面頂），footer 晚到又不改 main 尺寸、RO 不補算。
// atlas 內容全 fixed＝main 高 0 → 退回視窗底。
// 座標＝文件座標（軌道 absolute、祖先皆 static → containing block 是文件原點）。⚠️不能拿 body 的 rect 當原點：
// library 首個 section 的 margin-top 會穿透到 body、body 頂落在 96 → 卡整個高 96（實測）
function layoutPageIndicatorTrack() {
  const track = document.getElementById('page-indicator-track');
  const main = document.getElementById('page-content');
  _indHero = null;
  if (!track || !main || getComputedStyle(track).display === 'none') return;   // <1200 / 矮橫向
  _indHero = main.querySelector('.hero-rand-grid, .hero-logo-wrapper')?.closest('section') || null;
  // 軌道內容頂＝hero 底＋一屏 − 界線 − 卡高（軌道上 padding＝界線另扣）＝卡在 main 第一屏的位置
  const maskH = document.getElementById('page-indicator')?.offsetHeight || 0;
  const anchor = SCCDHelpers.headerGeom().btnTop;
  const top = _indHero ? _indHero.getBoundingClientRect().bottom + window.scrollY + window.innerHeight - 2 * anchor - maskH : 0;
  const mainRect = main.getBoundingClientRect();
  const bottom = (mainRect.height ? mainRect.bottom : window.innerHeight) + window.scrollY;
  track.style.top = `${Math.round(top)}px`;
  track.style.height = `${Math.max(0, Math.round(bottom - top))}px`;
}
// 左下「當前頁」卡離頁退場（user 2026-09-28「當前頁卡也要同步出場」）：跟 hero / nav chips 同拍＝DUR.base + EASE.exit、
// 四向隨機每次重抽（user 2026-11-21；原本固定往下沉）滑出 #page-indicator 遮罩（overflow:clip 兩軸都裁）；
// router loadPage 跟頁面退場並行 await。卡在畫面外（hero 頁起點、
// <1200 軌道 display:none、空卡）不跑。同頁重點也會退 → 旗標讓 updateNavActive 同頁分支補揭露（否則卡就此消失）
let _indCardExited = false;
export function playPageIndicatorExit() {
  const indCard = /** @type {HTMLElement | null} */ (document.querySelector('#page-indicator .page-indicator-card'));
  if (!indCard || !indCard.innerHTML || typeof gsap === 'undefined' || prefersReducedMotion()) return Promise.resolve();
  const r = /** @type {HTMLElement} */ (indCard.parentElement).getBoundingClientRect();
  if (r.height === 0 || r.bottom <= 0 || r.top >= window.innerHeight) return Promise.resolve();
  _indCardExited = true;
  return new Promise(resolve => {
    gsap.to(indCard, { ...revealHidden(), duration: DUR.base, ease: EASE.exit, overwrite: true, onComplete: resolve });
  });
}
// 進場隨機四向（user 2026-09-29）；x/y 兩分量都寫＝蓋掉退場留下的位移
const IND_REVEAL_DIRS = [{ xPercent: 0, yPercent: 110 }, { xPercent: 0, yPercent: -110 }, { xPercent: 110, yPercent: 0 }, { xPercent: -110, yPercent: 0 }];
const indRandomDir = () => IND_REVEAL_DIRS[Math.floor(Math.random() * IND_REVEAL_DIRS.length)];

// 有 hero 的頁（user 2026-11-05「snap 到 main section 的時候這個卡片才 clip reveal 出場」）：卡在 hero 期間收在遮罩裡，
// 捲動停在 main（磁吸落點＝hero 底已捲過半屏）才 clip-reveal——每次造訪這頁只出場一次；之後往回捲不做退場、
// 跟 nav btn 一樣隨 main 往下走（user 同日「往上不需要退場、進場只要一次」；軌道起點見 layoutPageIndicatorTrack）。
// 停手＝150ms 沒 scroll（同 snap-scroll whenScrollSettles；舊 Safari 沒 scrollend）。沒 hero 的頁不 gate（換頁就出場，updateNavActive）
let _indHero = null;     // 目前頁的 hero section（layoutPageIndicatorTrack 順手記；非桌面＝null）
let _indShown = true;    // 這頁的卡出場過了沒（updateNavActive 換頁時重置）
let _indSettleTimer = 0;
function settleIndCard() {
  if (!_indHero || _indShown || !SCCDHelpers.isDesktopLayout()) return;
  if (_indHero.getBoundingClientRect().bottom > window.innerHeight / 2) return;
  const card = /** @type {HTMLElement | null} */ (document.querySelector('#page-indicator .page-indicator-card'));
  if (!card || !card.innerHTML) return;
  _indShown = true;
  if (typeof gsap === 'undefined') return;
  if (prefersReducedMotion()) { gsap.set(card, { clearProps: 'transform' }); return; }
  const from = indRandomDir();
  gsap.fromTo(card, from, { xPercent: 0, yPercent: 0, duration: revealDur(card, from), ease: EASE.enter, overwrite: true, clearProps: 'transform' });
}
if (typeof window !== 'undefined') {
  window.addEventListener('scroll', () => {
    if (_indShown || !_indHero) return;
    clearTimeout(_indSettleTimer);
    _indSettleTimer = setTimeout(settleIndCard, 150);
  }, { passive: true });
}

// 版型翻面（轉向／視窗拉過斷點）時把「剛變成 display:none 那一排」的 logo／鈕歸位（orientation-reload.js 呼叫）。
// 收起是照「當下版型」挑對象（getHeaderTargets／getFooterHideLogo）：收著的時候翻面（待機中把 iPad 轉向、開著 lightbox 轉向…）
// → 展開找的是另一排，原本那排永遠停在遮罩外，轉回來 logo／mode／menu 都不見、要重整才回來（user 2026-11-12 iPad）。
// 那排此刻看不到＝直接歸位、不用動畫
export function resetInactiveHeaderChrome() {
  const header = document.querySelector('#site-header header');
  if (!header || typeof gsap === 'undefined') return;
  const mobile = SCCDHelpers.usesMobileHeader();
  /** @type {NodeListOf<HTMLElement>} */ (header.querySelectorAll(mobile
    ? ':scope > .site-container > .md\\:flex [data-bar]' : ':scope > .site-container > .grid-12 .mobile-header-btn')).forEach(bar => {
    if (modeBtnCreateHidden && bar.id === 'mode-btn') return;
    settleBtnCycle(bar);
    gsap.killTweensOf(bar, 'x,y');
    clearBarMask(bar);
  });
  const logo = document.getElementById(mobile ? 'header-logo' : 'header-logo-mobile');
  const mask = logo && logo.parentElement;
  if (!logo || !mask) return;
  gsap.killTweensOf([logo, mask], 'xPercent,yPercent');
  gsap.set([logo, mask], { clearProps: 'transform' });
  mask.style.overflow = '';
  mask.style.pointerEvents = '';
}

// atlas 頁待機（user 2026-10-01）：頁面本身當待機畫面，header logo＋鈕、左下頁卡跟 footer-near／離頁同一套 clip-reveal 收起，
// 醒來展回（頁卡只在真的收了才揭回：畫面外／reduced-motion 時 playPageIndicatorExit 沒動它）
export function hideHeaderChromeForStandby() {
  footerHideBars();
  footerHideLogo();
  playPageIndicatorExit();
}
// 離開 404（error-404.js cleanup404）：鈕在 404 被頁內樣式 display:none，樣式失效那刻先藏進遮罩再滑入；
// 跟右下 footer 鈕滑回同拍同速（router setFooterBtnRouteHidden＝DUR.medium＋EASE.enter）
export function playHeaderBarsEntrance() {
  footerHideBars({ duration: 0 });
  footerShowBars({ duration: DUR.medium, ease: EASE.enter });
}
// 進出連結頁（user 2026-12-12）：兩邊 header 那列不同（連結頁沒 menu 鈕、桌面也是手機那列）→ 鈕跟頁面同拍退場
// （同離頁頁卡 DUR.base＋EASE.exit）。桌面接整頁載入＝新頁 prepare／playHeaderEntrance 自己進場；手機 SPA 換完叫下面那支。
// logo：手機 SPA 換頁位置不變＝不動（user 2026-12-12）；整頁載入（桌面／iPad）logo 換位置＝opts.logo 一起退（user 2026-12-13）
export function playHeaderChromeExit(opts = {}) {
  if (typeof gsap === 'undefined' || prefersReducedMotion()) return Promise.resolve();
  footerHideBars({ duration: DUR.base, ease: EASE.exit });
  if (opts.logo) footerHideLogo({ duration: DUR.base, ease: EASE.exit });
  return new Promise(r => setTimeout(r, DUR.base * 1000));
}
// 換完頁（連結頁的 class 已換）：這頁才有的鈕（menu）先藏進遮罩，整排同離開 404 的時長曲線進場
export function playHeaderChromeEntrance() {
  if (typeof gsap === 'undefined' || prefersReducedMotion()) return;
  footerHideBars({ duration: 0 });
  footerShowBars({ duration: DUR.medium, ease: EASE.enter });
}
export function showHeaderChromeForStandby() {
  footerShowBars();
  footerShowLogo();
  const indCard = /** @type {HTMLElement | null} */ (document.querySelector('#page-indicator .page-indicator-card'));
  if (!_indCardExited || !indCard) return;
  _indCardExited = false;
  const dir = IND_REVEAL_DIRS[Math.floor(Math.random() * IND_REVEAL_DIRS.length)];
  gsap.fromTo(indCard, dir, { xPercent: 0, yPercent: 0, duration: revealDur(indCard, dir), ease: EASE.enter, overwrite: true, clearProps: 'transform' });
}
if (typeof window !== 'undefined') {
  // slide-in/lightbox 開關時，header bars（桌面 [data-bar]/#mode-btn＋手機兩顆 .mobile-header-btn）皆改用
  // clip-reveal 收/展（比照 footer-near hide，user 2026-08-31）——lightbox-shell.animateHeaderHide/Show 經此
  // hook 委派（避免與 lightbox-shell 循環 import）；桌面隨機四方向、手機一致上滑由 footerHideBars 內部 gate 決定。
  window.__sccdHideHeaderBars = footerHideBars;   // 皆接受 { duration, ease }
  window.__sccdShowHeaderBars = footerShowBars;
  // 真桌面覆蓋卡 footer（footer-scatter.js）開卡＝關桌面 menu（面板在 header 層、會蓋在卡上）；logo／mode／menu 鈕都不收
  //（user 2026-10-19 第二輪），點 logo 照常回首頁、卡同拍退場。
  // logo 尺寸跟卡的升起比例 p 同步（footer:progress，user 2026-10-29「跟著滑鼠同步縮小」；原本推到頂才整段縮）：
  // 「捲動應有」的尺寸（大 − (大−小)×min(1, scrollY/300)＝scroll-shrink 同一條公式）→ 小（--logo-sm）依 p 內插，時長／曲線＝卡那一下。
  // 首頁沒得捲、scroll-shrink 到不了＝全程看得到縮；捲到底的頁本來就小＝no-op。沒有 body ScrollTrigger 的頁（library/atlas/legal/create）
  // 尺寸各自管：只在開著時壓小、不還原。不 kill scroll-shrink 的 tween（它只在捲動時寫；全殺會卡大）——只砍自己上一支：
  // 還原中又往下推時，舊的長還原 tween 會在新的短 tween 跑完後把 logo 拉回大
  let _footerP = 0;
  let _footerLogoTween = null;
  function footerLogoSize(p, duration, ease) {
    const logo = document.getElementById('header-logo');
    if (!logo || typeof gsap === 'undefined' || !SCCDHelpers.isDesktopLayout()) return;
    _footerP = p;
    const hasScrub = typeof ScrollTrigger !== 'undefined' && ScrollTrigger.getAll().some(st => st.vars && st.vars.trigger === 'body');
    if (!p && !hasScrub) return;
    const { logoLg, logoSm } = SCCDHelpers.headerGeom();
    const base = hasScrub ? logoLg - (logoLg - logoSm) * Math.min(1, window.scrollY / 300) : logoSm;
    const size = base - (base - logoSm) * p;
    _footerLogoTween?.kill();
    _footerLogoTween = gsap.to(logo, { width: size, height: size, duration, ease });
  }
  document.addEventListener('footer:open', () => closeMobileMenu());
  // 非桌面整屏 footer（z 在 header 下）：mode／menu 鈕留在原位不收（user 2026-11-19「打開的時候 menu 跟 mode btn 不需要退場」；
  // 11-04～11-18 是同 slide-in 收起、slide-in 上的返回鍵跟著 footer 收放）＝鈕自己不做退場，被升上來的 footer 蓋過去
  //（user 同日「不會退場是沒錯，但 footer 的 z index 會比它們還高」；footer-scatter.js coverHeaderBtns 每幀照 footer 頂裁鈕欄）；
  // logo 換對比色在框碰到 logo 那幀才換（footer-scatter.js syncFooterLogo，user 2026-11-05）。桌面只管 logo 縮放
  document.addEventListener('footer:progress', (e) => {
    const d = /** @type {CustomEvent} */ (e).detail;
    if (SCCDHelpers.isDesktopLayout()) footerLogoSize(d.p, d.duration, d.ease);
  });
  const setLogoSmall = () => { const s = SCCDHelpers.headerGeom().logoSm; gsap.set('#header-logo', { width: s, height: s }); };
  // 開卡期間 resize（或任何 ScrollTrigger.refresh）：scroll-shrink scrub 在 refresh 裡會把 logo 直接寫回公式值（首頁＝大），
  // 事件同一個 task 內壓回當下比例＝不會閃（user 2026-10-26「開卡時切換視窗大小 logo 要保持小」）
  if (typeof ScrollTrigger !== 'undefined') {
    ScrollTrigger.addEventListener('refresh', () => { if (_footerP) footerLogoSize(_footerP, 0); });
  }
  // logo 大小跟視窗高走（--logo-sm／--logo-lg）：scroll-shrink 頁靠 invalidateOnRefresh 自己重算；
  // 固定小 logo 的頁（library/atlas/legal/create）與開卡中的 inline px 要在 resize 時補寫
  window.addEventListener('resize', () => {
    if (typeof gsap === 'undefined' || !SCCDHelpers.isDesktopLayout()) return;
    if (_logoSmallPage) setLogoSmall();
    else if (_footerP) footerLogoSize(_footerP, 0);
  }, { passive: true });
}

// 目前頁的 logo 是不是固定小尺寸（不跟捲動縮放）：updateNavActive／冷載入設，resize 補寫用
let _logoSmallPage = false;

// 一般頁 scroll-shrink：捲 0→end 由大縮到小。值用函式＋invalidateOnRefresh＝resize（ScrollTrigger 自動 refresh）時重讀 --logo-lg／--logo-sm
function logoScrollShrink(el, end) {
  const g = () => SCCDHelpers.headerGeom();
  return gsap.fromTo(el,
    { width: () => g().logoLg, height: () => g().logoLg },
    {
      width: () => g().logoSm, height: () => g().logoSm, ease: 'none',
      scrollTrigger: { trigger: 'body', start: 'top top', end: `+=${end}`, scrub: 0.5, invalidateOnRefresh: true },
    }
  );
}

/**
 * Typewriter SCCD 排版常數：每個字母「右邊緣」x 座標（PATHs 內 SVG viewBox 座標）+ scale 倍率。
 * triggerGenerateLogo 跟 /create 退場動畫的反向 typewriter 共用，必須對齊；export 出去避免硬編兩份。
 */
// 縮小態 logo 依視窗高縮放（--logo-sm，user 2026-10-27）→ SCALE／SVG_TOP 取值當下讀；字樣 svg 本身用 CSS calc 跟 --logo-sm 走＝resize 不跑位
export const GEN_LOGO_LAYOUT = {
  LETTER_X: [230, 545, 855, 1135],
  // 字高＝縮小態 logo 的 70%（user 2026-10-20；原 205/1135＝58）
  get SCALE() { return 0.7 * SCCDHelpers.headerGeom().logoSm / 320; },
  GAP: 6,
  // 字樣在縮小態 logo 盒內垂直置中＝中線對齊 mode/menu 鈕中線（user 2026-10-20 logo 改對 menu 中線）：(1 − 0.7) / 2
  get SVG_TOP() { return 0.15 * SCCDHelpers.headerGeom().logoSm; },
};
// typewriter 完成後 <a> click target 撐到 SCCD bbox（原 260×100）
function sizeGenLogoHitArea(el) {
  el.style.width = 'calc(var(--logo-sm) * 2.6)';
  el.style.height = 'var(--logo-sm)';
}

// Typewriter timeline reference：供 restoreHeaderLogo 在 SPA 換頁時 kill
// 用戶在 destroy step（line ~79：lottie.destroy + logo.innerHTML=''）之前離開 /create，
// 若不 kill timeline 會在新頁面繼續觸發 destroy → Lottie 被砸 + switchHeaderLogo 已 skip 不會重建
let genLogoTimeline = null;

// /create SCCD 完成態旗標（2026-09-15 user：typewriter 打完後硬 reload 保持 SCCD 不重跑）。
// typewriter 完成時寫入；restoreHeaderLogo（離開 create）清除 → 只影響「create 頁上 reload」情境
const GEN_DONE_KEY = 'sccdGenLogoDone';

// blink interval ref 拉到 module-scope，讓 killGenerateLogoTimeline 也能清掉。
// 之前 blinkInterval 是 triggerGenerateLogo 內 local closure，timeline 被 kill 時 setInterval
// 還是持續修改 cursor.style.visibility — 對 detached cursor 沒視覺影響但會跟退場 anim 的
// cursor visibility/opacity 寫入競爭。共用單一 ref 因為 typewriter 序列上同時只有一個 cursor blink
let genBlinkInterval = null;

function clearGenBlink() {
  if (genBlinkInterval) {
    clearInterval(genBlinkInterval);
    genBlinkInterval = null;
  }
}

/**
 * /create 退場動畫起手要 kill timeline，避免 typewriter 的 .set(pathEls[i], {opacity:1}) 在
 * 退場 anim 跑 paths.opacity:0 時又把 opacity 拉回 1 形成閃爍。
 * 同時清 blink interval，避免 cursor 持續被 setInterval 翻 visibility 干擾退場 anim 的 cursor 操作。
 */
export function killGenerateLogoTimeline() {
  if (genLogoTimeline) {
    genLogoTimeline.kill();
    genLogoTimeline = null;
  }
  clearGenBlink();
}

// ── 手機 /create 不跑 typewriter，直接把 Lottie 換成靜態 SCCD svg（user 2026-05-26 拍板「方向 2」）
// 桌面 typewriter 敘事在 80x80 viewport 撐不開（字距常數寫死桌面 180→100 shrink），手機簡化視覺
// svg 用 height:44px 對齊 .mobile-header-btn（44×44），父 <a> -top-4 抵消（top:0）讓 SCCD 跟 mode/menu btn 同基線
const MOBILE_GEN_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" aria-label="SCCD" viewBox="0 0 1135 320" style="width:80px;height:auto;display:block;color:currentColor;fill:currentColor"><g><path d="M120.05,320c-37.17,0-66.48-9.4-87.91-28.19C10.72,273.01,0,247.25,0,214.51h46.19c.14,20.39,6.69,36.34,19.66,47.85,12.97,11.52,31.03,17.27,54.2,17.27,21.08,0,37.97-4.47,50.66-13.42,12.69-8.95,19.04-20.98,19.04-36.1,0-11.93-4.54-21.6-13.63-29.02-9.09-7.42-24.38-13.7-45.88-18.83l-33.91-8.11c-31.35-7.49-54.2-17.93-68.56-31.31-14.36-13.38-21.53-30.83-21.53-52.33,0-18.17,4.58-34.05,13.73-47.65,9.15-13.59,22.02-24.14,38.6-31.63C75.14,3.75,94.53,0,116.72,0c33.43,0,60.03,8.74,79.79,26.22,19.77,17.48,30.13,41.34,31.11,71.57h-44.73c-1.11-17.89-7.63-31.94-19.56-42.13-11.93-10.19-27.67-15.29-47.23-15.29s-34.05,4.47-45.98,13.42c-11.93,8.95-17.89,20.43-17.89,34.43,0,11.24,4.58,20.36,13.73,27.36,9.15,7.01,24.34,13.08,45.57,18.21l33.5,7.91c31.07,7.35,53.99,17.96,68.76,31.83,14.77,13.87,22.16,31.91,22.16,54.1,0,18.59-4.79,34.82-14.36,48.69-9.57,13.87-23.03,24.62-40.36,32.25-17.34,7.63-37.73,11.44-61.17,11.44Z"/><path d="M413,320c-28.44,0-53.54-6.73-75.32-20.18-21.78-13.45-38.77-32.18-50.98-56.18-12.21-24-18.31-51.81-18.31-83.43s6.1-59.85,18.31-83.85c12.2-24,29.16-42.72,50.87-56.18C359.29,6.73,384.43,0,413,0c22.61,0,43.1,4.44,61.48,13.32,18.38,8.88,33.6,21.4,45.67,37.56,12.07,16.16,19.9,35.27,23.51,57.32h-47.02c-4.58-21.08-14.32-37.35-29.23-48.79-14.91-11.44-32.91-17.17-53.99-17.17s-37.94,4.93-52.64,14.77c-14.7,9.85-26.04,23.65-34.02,41.4-7.98,17.76-11.96,38.35-11.96,61.79s3.95,43.97,11.86,61.59c7.91,17.62,19.25,31.35,34.02,41.2,14.77,9.85,32.35,14.77,52.74,14.77s38.87-5.69,53.78-17.06c14.91-11.37,24.79-27.53,29.65-48.48h46.81c-3.61,21.92-11.44,40.96-23.51,57.11-12.07,16.16-27.29,28.64-45.67,37.45-18.38,8.81-38.88,13.21-61.48,13.21Z"/><path d="M721.35,320c-28.44,0-53.54-6.73-75.32-20.18-21.78-13.45-38.77-32.18-50.98-56.18-12.21-24-18.31-51.81-18.31-83.43s6.1-59.85,18.31-83.85c12.2-24,29.16-42.72,50.87-56.18,21.71-13.45,46.85-20.18,75.42-20.18,22.61,0,43.1,4.44,61.48,13.32,18.38,8.88,33.6,21.4,45.67,37.56,12.07,16.16,19.9,35.27,23.51,57.32h-47.02c-4.58-21.08-14.32-37.35-29.23-48.79-14.91-11.44-32.91-17.17-53.99-17.17s-37.94,4.93-52.64,14.77c-14.7,9.85-26.04,23.65-34.02,41.4-7.98,17.76-11.96,38.35-11.96,61.79s3.95,43.97,11.86,61.59c7.91,17.62,19.25,31.35,34.02,41.2,14.77,9.85,32.35,14.77,52.74,14.77s38.87-5.69,53.78-17.06c14.91-11.37,24.79-27.53,29.65-48.48h46.81c-3.61,21.92-11.44,40.96-23.51,57.11-12.07,16.16-27.29,28.64-45.67,37.45-18.38,8.81-38.88,13.21-61.48,13.21Z"/><path d="M984.99,315.01h-100.29V4.99h103.41c30.38,0,56.56,6.24,78.54,18.73,21.98,12.48,38.87,30.27,50.66,53.37,11.79,23.1,17.69,50.6,17.69,82.5s-5.93,59.68-17.79,82.91c-11.86,23.23-28.99,41.13-51.39,53.68-22.4,12.56-49.35,18.83-80.83,18.83ZM930.89,274.85h51.18c36.2,0,63.01-10.2,80.42-30.59,17.41-20.39,26.11-48.62,26.11-84.68s-8.6-63.98-25.8-84.16c-17.2-20.18-43.07-30.27-77.61-30.27h-54.3v229.7Z"/></g></svg>`;

/**
 * 手機進 /create：fade out Lottie anchor → swap（Lottie hidden + SCCD show）→ fade in SCCD
 * SCCD 注入到 sibling #header-logo-mobile-sccd（normal flow，flex items-center 在 grid row 內垂直對齊 mode-btn），
 * Lottie 仍在原本 absolute -top-4 <a> 內 — 不改父 <a>，純切 hidden/show
 * fill:currentColor → 跟著 mode 自動切色（mode1 黑/mode2 白/mode3 currentColor 由 .mode-color rule 處理）
 */
function applyMobileGenerateLogo() {
  const mobileLogo = document.getElementById('header-logo-mobile');
  const sccdAnchor = document.getElementById('header-logo-mobile-sccd');
  if (!mobileLogo || !sccdAnchor) return;
  // Same-page reentry skip：上一輪已注入 SCCD svg 還在 → noop（沒 destroy 沒 fade 重做）
  if (sccdAnchor.dataset.logoType === 'mobile-generate-svg' && sccdAnchor.innerHTML.includes('<svg')) return;
  const lottieAnchor = /** @type {HTMLElement | null} */ (mobileLogo.closest('a'));

  const swap = () => {
    if (typeof lottie !== 'undefined') {
      try { lottie.destroy(mobileLogo.dataset.animName || 'header-logo-mobile-anim'); } catch (e) { /* 沒 anim 可砸時 silent */ }
    }
    mobileLogo.innerHTML = '';
    if (lottieAnchor) lottieAnchor.classList.add('hidden');
    sccdAnchor.innerHTML = MOBILE_GEN_LOGO_SVG;
    sccdAnchor.classList.remove('hidden');
    sccdAnchor.dataset.logoType = 'mobile-generate-svg'; // 給 restore guard 用
  };

  // 沒有 Lottie 可淡出（直接開／refresh /create：header init 就不載，見 genLogoNow）＝當場換、不淡：
  // 淡入途中 /create 模組又叫一次會重跑淡入＝SCCD 閃一格（同頁 reentry skip 要等 swap 設好 dataset 才擋得住）
  if (typeof gsap === 'undefined' || !mobileLogo.querySelector('svg')) { swap(); return; }
  if (lottieAnchor) {
    gsap.to(lottieAnchor, {
      opacity: 0,
      duration: DUR.fast,
      ease: EASE.enterSoft,
      onComplete: () => {
        swap();
        lottieAnchor.style.opacity = ''; // 還原供下次 restore 時 fade 用
        gsap.fromTo(sccdAnchor, { opacity: 0 }, { opacity: 1, duration: DUR.fast, ease: EASE.enterSoft });
      }
    });
  } else {
    swap();
    gsap.fromTo(sccdAnchor, { opacity: 0 }, { opacity: 1, duration: DUR.fast, ease: EASE.enterSoft });
  }
}

/**
 * 出 /create 還原手機 logo：fade out SCCD → swap（SCCD hidden + Lottie show + 重 load Lottie）→ fade in Lottie
 */
function restoreMobileGenerateLogo() {
  const mobileLogo = document.getElementById('header-logo-mobile');
  const sccdAnchor = document.getElementById('header-logo-mobile-sccd');
  if (!mobileLogo || !sccdAnchor) return;
  if (sccdAnchor.dataset.logoType !== 'mobile-generate-svg') return; // 不是 /create 注入狀態，不動
  const lottieAnchor = /** @type {HTMLElement | null} */ (mobileLogo.closest('a'));

  const swap = () => {
    sccdAnchor.innerHTML = '';
    sccdAnchor.classList.add('hidden');
    delete sccdAnchor.dataset.logoType;
    if (lottieAnchor) lottieAnchor.classList.remove('hidden');
    if (typeof lottie === 'undefined') return;
    // 走 initHeader 那支 loadMobileLogo：原本這裡另抄一份只換 JSON，mode3 沒設黑白對比追蹤（filter／logoContrast='auto'）
    // ＝離開 /create 後暗色 hue 上留黑線框（user 2026-11-16）
    /** @type {any} */ (window).__sccdReloadMobileLogo?.();
  };

  if (typeof gsap === 'undefined') { swap(); return; }
  gsap.to(sccdAnchor, {
    opacity: 0,
    duration: DUR.fast,
    ease: EASE.enterSoft,
    onComplete: () => {
      swap();
      sccdAnchor.style.opacity = '';
      if (lottieAnchor) gsap.fromTo(lottieAnchor, { opacity: 0 }, { opacity: 1, duration: DUR.fast, ease: EASE.enterSoft });
    }
  });
}

// ── Generate Logo Typewriter 動畫（SPA 換頁時呼叫）────────────
export function triggerGenerateLogo() {
  const logo = document.getElementById('header-logo');
  // Same-page reentry skip：cleanup 已 skip restoreHeaderLogo，typewriter SCCD svg + 4 letter 完成態仍在 logo container
  // → 偵測到完成態（gen-logo-svg 存在 + 4 paths 全 opacity:1）就 noop，logo 完全靜止
  // 必須在 mobile early-return 跟 timeline kill 之前判斷，避免重複觸發
  const existingSvg = logo?.parentNode?.querySelector('#gen-logo-svg');
  if (existingSvg) {
    const paths = Array.from(existingSvg.querySelectorAll('path'));
    const allVisible = paths.length === 4 && paths.every(
      p => parseFloat(/** @type {HTMLElement} */ (p).style.opacity || '0') > 0.5
    );
    if (allVisible) return;
  }

  // 手機走簡化版：靜態 SCCD svg，不跑 typewriter（平板 768–1199 與矮橫向 header 也是手機版 → 同路徑）
  if (SCCDHelpers.isMobileLayout()) {
    applyMobileGenerateLogo();
    return;
  }
  if (!logo || typeof gsap === 'undefined') return;

  // 重複觸發或上一輪殘留 → kill 再重來
  if (genLogoTimeline) {
    genLogoTimeline.kill();
    genLogoTimeline = null;
  }

  // 清除舊的 typewriter SVG/cursor（避免重複觸發疊加），但**不**動 Lottie
  // 原本在這裡就 destroy Lottie + 清 innerHTML → Lottie 完全沒機會被使用者看到
  // 改成 Lottie 保留，由 timeline 在 cursor 從右往左跳的瞬間才 destroy（視覺上像 indicator 把它刪掉）
  const logoContainer = logo.parentNode;
  logoContainer.querySelectorAll('#gen-logo-svg, [data-gen-cursor]').forEach(el => el.remove());
  logo.style.display = '';
  // 防禦：清掉 /create 退場動畫殘留的 inline style（opacity:0 + clip-path on parent <a>）
  // 若 user 在 switchHeaderLogo entry reveal 完成前就再進 /create，殘留 opacity:0 會讓
  // Lottie 在 2s typewriter delay 內 invisible
  logo.style.opacity = '';
  logo.style.clipPath = '';
  // 殺掉 switchHeaderLogo runHeaderLogoReveal 留下的 yPercent tween（前一頁 reveal 還沒跑完就進 /create；
  // reveal 2026-07-15 起是 hero 滑動）。限定 property 避免誤殺 scroll-shrink ScrollTrigger（綁 width/height）
  if (typeof gsap !== 'undefined') {
    gsap.killTweensOf(logo, 'xPercent,yPercent');
    gsap.set(logo, { clearProps: 'transform' });
  }
  if (logoContainer && /** @type {HTMLElement} */ (logoContainer).style) {
    /** @type {HTMLElement} */ (logoContainer).style.clipPath = '';
    /** @type {HTMLElement} */ (logoContainer).style.overflow = '';   // reveal 遮罩殘留（動畫中斷時）
    // 上一輪 typewriter 完成時撐過 click target（見 timeline 尾段 set），重進 /create 要先清，
    // 否則 shrink 階段視覺只見 100x100 Lottie 但 <a> 還是 220x80 → user 在 Lottie 右側空白處點也會 nav
    /** @type {HTMLElement} */ (logoContainer).style.width = '';
    /** @type {HTMLElement} */ (logoContainer).style.height = '';
  }

  // currentColor 讓 fill / background 跟著 body.mode-* 設的 color 動態走（mode 切換時自動更新）
  const fillColor = 'currentColor';

  // 硬 reload 且上一輪 typewriter 已完成 → 直接建完成態（不跑 shrink/indicator/typewriter）
  let instantDone = false;
  try { instantDone = sessionStorage.getItem(GEN_DONE_KEY) === '1'; } catch (e) { /* ignore */ }

  // 進場敘事（2026-09-12 改：統一版）：不論從哪頁進來，一律先 shrink 到小尺寸（100）→
  // indicator cursor 出現在小 logo 右邊 → 短閃 → 摧毀 Lottie → cursor 跳左、type 出 SCCD。
  // 從 library/atlas 進來本來就是 100，shrink 是 no-op；刪除動畫只剩「小 logo」一種，不再分大小。
  // （2026-07-15 的「大 logo 直接刪」已被 user 推翻）
  const SMALL_LOGO = SCCDHelpers.headerGeom().logoSm;
  // 完成態直入：logo 直接 set 小尺寸；已是小尺寸（library/atlas/legal/scroll-shrink 過來）時 to() 本就是視覺 no-op
  if (instantDone) gsap.set(logo, { width: SMALL_LOGO, height: SMALL_LOGO });
  else gsap.to(logo, { width: SMALL_LOGO, height: SMALL_LOGO, duration: DUR.slow, ease: EASE.move, overwrite: 'auto' });

  // 兩條游標粗細＝輸入框游標（create.css .create-fake-caret；user 2026-12-23），兩邊一起改
  const cursor = document.createElement('div');
  cursor.dataset.genCursor = '1';
  cursor.dataset.genCursorRole = 'indicator';
  // 貼齊 shrink 後的 logo box（top:0 / height=100）：timeline delay 2s > shrink DUR.slow，cursor 出現時已縮完
  cursor.style.cssText = `position:absolute;top:0;left:${SMALL_LOGO}px;width:2px;height:${SMALL_LOGO}px;background:${fillColor};z-index:10;visibility:hidden;`;
  logoContainer.appendChild(cursor);

  // blink interval ref 上提到 module-scope（genBlinkInterval），讓 killGenerateLogoTimeline
  // 也能清；之前 local var SetInterval timeline kill 後仍持續跑修改 cursor.visibility
  function startBlink(el) {
    clearGenBlink();
    el.style.visibility = 'visible';
    genBlinkInterval = setInterval(() => {
      if (SCCDHelpers.motionPaused) { el.style.visibility = 'visible'; return; }   // 全站暫停動畫：游標不閃、留著
      el.style.visibility = el.style.visibility === 'hidden' ? 'visible' : 'hidden';
    }, 530);
  }
  function stopBlink(el) {
    clearGenBlink();
    el.style.visibility = 'visible';
  }

  const svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svgEl.id = 'gen-logo-svg';
  svgEl.setAttribute('aria-label', 'SCCD');
  svgEl.setAttribute('viewBox', '0 0 1135 320');
  svgEl.setAttribute('preserveAspectRatio', 'xMinYMin meet');
  // 尺寸＝GEN_LOGO_LAYOUT 同比例（字高 0.7、頂 0.15 × --logo-sm）寫成 CSS：resize 時跟 logo 一起縮放
  svgEl.style.cssText = `height:calc(var(--logo-sm) * 0.7);width:calc(var(--logo-sm) * 0.7 * 1135 / 320);position:absolute;top:calc(var(--logo-sm) * 0.15);left:0;overflow:visible;pointer-events:none;z-index:1;`;

  const PATHS = [
    'M120.05,320c-37.17,0-66.48-9.4-87.91-28.19C10.72,273.01,0,247.25,0,214.51h46.19c.14,20.39,6.69,36.34,19.66,47.85,12.97,11.52,31.03,17.27,54.2,17.27,21.08,0,37.97-4.47,50.66-13.42,12.69-8.95,19.04-20.98,19.04-36.1,0-11.93-4.54-21.6-13.63-29.02-9.09-7.42-24.38-13.7-45.88-18.83l-33.91-8.11c-31.35-7.49-54.2-17.93-68.56-31.31-14.36-13.38-21.53-30.83-21.53-52.33,0-18.17,4.58-34.05,13.73-47.65,9.15-13.59,22.02-24.14,38.6-31.63C75.14,3.75,94.53,0,116.72,0c33.43,0,60.03,8.74,79.79,26.22,19.77,17.48,30.13,41.34,31.11,71.57h-44.73c-1.11-17.89-7.63-31.94-19.56-42.13-11.93-10.19-27.67-15.29-47.23-15.29s-34.05,4.47-45.98,13.42c-11.93,8.95-17.89,20.43-17.89,34.43,0,11.24,4.58,20.36,13.73,27.36,9.15,7.01,24.34,13.08,45.57,18.21l33.5,7.91c31.07,7.35,53.99,17.96,68.76,31.83,14.77,13.87,22.16,31.91,22.16,54.1,0,18.59-4.79,34.82-14.36,48.69-9.57,13.87-23.03,24.62-40.36,32.25-17.34,7.63-37.73,11.44-61.17,11.44Z',
    'M413,320c-28.44,0-53.54-6.73-75.32-20.18-21.78-13.45-38.77-32.18-50.98-56.18-12.21-24-18.31-51.81-18.31-83.43s6.1-59.85,18.31-83.85c12.2-24,29.16-42.72,50.87-56.18C359.29,6.73,384.43,0,413,0c22.61,0,43.1,4.44,61.48,13.32,18.38,8.88,33.6,21.4,45.67,37.56,12.07,16.16,19.9,35.27,23.51,57.32h-47.02c-4.58-21.08-14.32-37.35-29.23-48.79-14.91-11.44-32.91-17.17-53.99-17.17s-37.94,4.93-52.64,14.77c-14.7,9.85-26.04,23.65-34.02,41.4-7.98,17.76-11.96,38.35-11.96,61.79s3.95,43.97,11.86,61.59c7.91,17.62,19.25,31.35,34.02,41.2,14.77,9.85,32.35,14.77,52.74,14.77s38.87-5.69,53.78-17.06c14.91-11.37,24.79-27.53,29.65-48.48h46.81c-3.61,21.92-11.44,40.96-23.51,57.11-12.07,16.16-27.29,28.64-45.67,37.45-18.38,8.81-38.88,13.21-61.48,13.21Z',
    'M721.35,320c-28.44,0-53.54-6.73-75.32-20.18-21.78-13.45-38.77-32.18-50.98-56.18-12.21-24-18.31-51.81-18.31-83.43s6.1-59.85,18.31-83.85c12.2-24,29.16-42.72,50.87-56.18,21.71-13.45,46.85-20.18,75.42-20.18,22.61,0,43.1,4.44,61.48,13.32,18.38,8.88,33.6,21.4,45.67,37.56,12.07,16.16,19.9,35.27,23.51,57.32h-47.02c-4.58-21.08-14.32-37.35-29.23-48.79-14.91-11.44-32.91-17.17-53.99-17.17s-37.94,4.93-52.64,14.77c-14.7,9.85-26.04,23.65-34.02,41.4-7.98,17.76-11.96,38.35-11.96,61.79s3.95,43.97,11.86,61.59c7.91,17.62,19.25,31.35,34.02,41.2,14.77,9.85,32.35,14.77,52.74,14.77s38.87-5.69,53.78-17.06c14.91-11.37,24.79-27.53,29.65-48.48h46.81c-3.61,21.92-11.44,40.96-23.51,57.11-12.07,16.16-27.29,28.64-45.67,37.45-18.38,8.81-38.88,13.21-61.48,13.21Z',
    'M984.99,315.01h-100.29V4.99h103.41c30.38,0,56.56,6.24,78.54,18.73,21.98,12.48,38.87,30.27,50.66,53.37,11.79,23.1,17.69,50.6,17.69,82.5s-5.93,59.68-17.79,82.91c-11.86,23.23-28.99,41.13-51.39,53.68-22.4,12.56-49.35,18.83-80.83,18.83ZM930.89,274.85h51.18c36.2,0,63.01-10.2,80.42-30.59,17.41-20.39,26.11-48.62,26.11-84.68s-8.6-63.98-25.8-84.16c-17.2-20.18-43.07-30.27-77.61-30.27h-54.3v229.7Z',
  ];
  const { LETTER_X, SCALE: scale, GAP } = GEN_LOGO_LAYOUT;

  const pathEls = PATHS.map(d => {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d); p.setAttribute('fill', fillColor); p.style.opacity = instantDone ? '1' : '0';
    svgEl.appendChild(p); return p;
  });
  logoContainer.appendChild(svgEl);

  // typewriter cursor 完成態也要建（hidden）：/create 退場的反向刪字靠它，缺了會掉進 fade 分支
  const cursorNew = document.createElement('div');
  cursorNew.dataset.genCursor = '1';
  cursorNew.dataset.genCursorRole = 'typewriter';
  cursorNew.style.cssText = `position:absolute;top:calc(var(--logo-sm) * 0.15 - 6px);left:0;width:2px;height:calc(var(--logo-sm) * 0.7 + 12px);background:${fillColor};z-index:3;visibility:hidden;`;
  logoContainer.appendChild(cursorNew);

  // 完成態直入：Lottie 即刻拆除、SCCD 全字現形、click target 撐到 SCCD bbox（同 timeline 尾段），不建 timeline
  if (instantDone) {
    if (typeof lottie !== 'undefined') {
      try { lottie.destroy('header-logo-anim'); } catch (e) { /* 沒 Lottie 就略過 */ }
    }
    logo.innerHTML = '';
    cursor.remove();   // indicator cursor 用不到
    sizeGenLogoHitArea(/** @type {HTMLElement} */ (logoContainer));
    return;
  }

  cursor.style.zIndex = '3';

  // （shrink 100 的 tween 在上面 timeline 外先跑；空 box 尺寸不影響後面
  //   absolute 定位的 SCCD svg，timeline 尾段會把 <a> click target 設成 SCCD bbox）

  // delay:2 保留原本節奏 — user 要求 indicator 「慢一點再出現」，跟改造前一致
  const tl = gsap.timeline({ delay: 2, onComplete: () => {
    genLogoTimeline = null;
    // 完成態落袋：此後同頁硬 reload 直接保持 SCCD（restoreHeaderLogo 離頁時清）
    try { sessionStorage.setItem(GEN_DONE_KEY, '1'); } catch (e) { /* ignore */ }
  } });
  genLogoTimeline = tl;

  tl.call(() => startBlink(cursor));
  tl.to({}, { duration: 530 / 1000 });
  tl.call(() => stopBlink(cursor));
  // Lottie 旋轉 logo 在這個瞬間「被 indicator 刪掉」
  // 之前在 triggerGenerateLogo 起頭就 destroy 是 bug → Lottie 完全沒機會出現
  // 改成 cursor 右邊閃完、從右往左跳的瞬間才 destroy，視覺上 cursor 切過 logo 把它清掉
  tl.call(() => {
    if (typeof lottie !== 'undefined') {
      try { lottie.destroy('header-logo-anim'); } catch (e) { /* 沒 Lottie 就略過 */ }
    }
    logo.innerHTML = '';
  });
  tl.set(cursor, { left: -GAP });
  // 不再 display:none #header-logo，否則父層 <a> 會 collapse 成 0x0 失去可點擊區域
  // logo 內容已在開頭 innerHTML='' 清空，display:block 的 100x100 空 div 維持父層 <a> 的 click target
  tl.to({}, { duration: 0.15 });
  tl.set(cursor, { visibility: 'hidden' });
  tl.to({}, { duration: DUR.medium });
  tl.set(cursorNew, { left: -GAP });
  tl.call(() => startBlink(cursorNew));
  tl.to({}, { duration: 530 / 1000 });
  tl.call(() => stopBlink(cursorNew));
  LETTER_X.forEach((rightX, i) => {
    tl.set(cursorNew, { left: rightX * scale + GAP });
    tl.set(pathEls[i], { opacity: 1 });
    tl.to({}, { duration: 0.12 });
  });
  tl.call(() => startBlink(cursorNew));
  tl.to({}, { duration: 530 / 1000 });
  tl.call(() => stopBlink(cursorNew));
  tl.set(cursorNew, { visibility: 'hidden' });

  // typewriter 完成後撐開 <a> click target 到 SCCD letter bbox：
  // #header-logo shrink 到 100x100 後 <a> 也只剩 100x100（block child 撐父層），
  // 但 SCCD svg 視覺占 0~248 x 15~85，右半邊（C/C/D）落在 click area 外 → 點不到。
  // 設 2.6×1 倍縮小態 logo（原 260x100）涵蓋 SCCD bbox + 視覺 padding；下次進 /create 由開頭清 inline 重置
  tl.call(() => sizeGenLogoHitArea(/** @type {HTMLElement} */ (logoContainer)));
}

// ── Mode btn enter/exit anim for /create ──────────────────────
// 桌面 #mode-btn 進 /create 收、離開放：走 footer-near 同一套 clip-reveal（ensureBarMask 圓形遮罩＋本體平移），
// 不縮 width（圓鈕被擠扁）也不 clip-path wipe（user 2026-10-01）。左鄰是 flex-1 spacer，留空位不影響版面。
// 收著期間 getFooterHideTargets 排除它：footer-near / lightbox 的 show 才不會在 /create 把鈕放出來。
let modeBtnCreateHidden = false;

export function animateHeaderModeBtnHide(duration = DUR.medium) {
  const modeBtn = /** @type {HTMLElement | null} */ (document.querySelector('#mode-btn'));
  // 已收著再收＝換方向會斜穿過遮罩露出來
  if (typeof gsap === 'undefined' || !modeBtn || modeBtnCreateHidden) return Promise.resolve();
  modeBtnCreateHidden = true;
  const mask = ensureBarMask(modeBtn);
  if (mask) mask.style.overflow = 'clip';
  modeBtn.style.transition = 'none';
  const off = barHideOffset(pickBarDir(modeBtn), modeBtn, mask || modeBtn);
  return new Promise(resolve => {
    gsap.to(modeBtn, { x: off.x, y: off.y, duration, ease: EASE.exit, overwrite: 'auto', onComplete: resolve });
  });
}

export function animateHeaderModeBtnShow() {
  const modeBtn = /** @type {HTMLElement | null} */ (document.querySelector('#mode-btn'));
  if (typeof gsap === 'undefined' || !modeBtn) return Promise.resolve();
  modeBtnCreateHidden = false;
  return new Promise(resolve => {
    gsap.to(modeBtn, {
      x: 0, y: 0, duration: DUR.medium, ease: EASE.enter, overwrite: 'auto',
      onComplete: () => { clearBarMask(modeBtn); resolve(); },
    });
  });
}

export function restoreHeaderLogo() {
  // 離開 /create → SCCD 完成態旗標作廢（下次 SPA 進 create 照常跑 typewriter；旗標只服務「同頁硬 reload 保持 SCCD」）
  try { sessionStorage.removeItem(GEN_DONE_KEY); } catch (e) { /* private mode 等 */ }
  // 手機：清 SCCD svg 並重 init Lottie（dataset.logoType guard 內，不影響非 /create 流程）
  restoreMobileGenerateLogo();
  // 必須在清 DOM 前 kill timeline：用戶在 typewriter 完成前離開 /create 時，
  // 尾段的 lottie.destroy() + logo.innerHTML='' 會在新頁面繼續觸發，把 Lottie 弄不見且沒人重建
  // （switchHeaderLogo 在 applyMode 已 skip 不重建，因為當時 Lottie 還在）
  if (genLogoTimeline) {
    genLogoTimeline.kill();
    genLogoTimeline = null;
  }
  const logo = document.getElementById('header-logo');
  if (!logo) return;
  const logoContainer = logo.parentNode;
  if (logoContainer) {
    logoContainer.querySelectorAll('#gen-logo-svg, [data-gen-cursor]').forEach(el => el.remove());
    // typewriter 撐 click target 留下的 inline width/height 清掉，讓 <a> 重回 child-derived size
    /** @type {HTMLElement} */ (logoContainer).style.width = '';
    /** @type {HTMLElement} */ (logoContainer).style.height = '';
  }
  logo.style.display = '';
}

// ── Active Nav State（Router 換頁時呼叫）──────────────────────
// detail 頁對應到父層高亮（degree-show-detail 隸屬 activities.html 的 panel → 高亮 Activities）
const NAV_PAGE_MAPPINGS = { 'degree-show-detail': 'activities' };
// menu 沒有的頁 → 左下「當前頁」卡文字＝後台 ui_labels（同 footer 法務連結、分頁標題的 key），這裡的字＝後台掛時 fallback。
// donate 兩個名：SPA route＝support、冷載入檔名＝donate。首頁不放卡（user 2026-09-27）＝不列
/** @type {Record<string, [string, string, string]>} */
const PAGE_CARD_LABELS = {
  regulations: ['nav.regulations', 'Regulations & Policies', '規章與政策'],
  sitemap: ['nav.sitemap', 'Site Map', '網站導覽'],
  support: ['nav.support', 'Donate', '捐贈'],
  donate: ['nav.support', 'Donate', '捐贈'],
  // 404 不放卡（user 2026-09-28 改口；原先有「404 找不到頁面」）——查不到 label 又無 active nav link ＝ 留空、:empty 藏
};
// page → nav-link href（比對 href 屬性；index 沒 nav-link 故給 ''）
function navActiveHref(page) {
  const activePage = NAV_PAGE_MAPPINGS[page] || page;
  if (activePage === 'generate') return 'create.html'; // /create 的 route 名是 generate（歷史殘留）
  return activePage === 'index' ? '' : `${activePage}.html`;
}

// 清除選單 nav active 標記（.active + aria-current）。router 在導航「一開始」就 call（不等退場動畫跑完）；
// updateNavActive 內部也沿用此函式設 clean 起點（不帶 exceptPage）。
// exceptPage：導航目的頁。若該頁的 link「已經是 active」（re-click 同頁 / detail→已在父層頁）→ 直接 skip，
// updateNavActive 會再設回同狀態，先清再標會閃一下。
export function clearNavActive(exceptPage) {
  const header = document.querySelector('#site-header header');
  if (!header) return;
  if (exceptPage != null) {
    const keepHref = navActiveHref(exceptPage);
    const alreadyActive = [...header.querySelectorAll('a.mobile-nav-link.active')]
      .some(l => (l.getAttribute('href') || '').split('/').pop() === keepHref);
    if (alreadyActive) return;
  }
  header.querySelectorAll('a.mobile-nav-link.active').forEach(l => { l.classList.remove('active'); l.removeAttribute('aria-current'); });
}

// 標記選單 link active（.active + aria-current）。updateNavActive（swap 後）與 setNavActive（點擊當下）共用。
// aria-current 無障礙：標目前頁（粗體已是非色彩線索，補語義 1.4.1 / 4.1.2）。
function applyNavLinkMarks(header, activeHref) {
  header.querySelectorAll('nav > ul > li').forEach(li => {
    // mobile-nav-link＝漢堡面板（2026-09-27 起桌面也用它當主選單，active 上色見 navigation.css ≥1200 段）；
    // 不用 :scope >——menu 開過一次後 link 被 clip-reveal wrapper 包住、不再是 li 直接子
    const link = li.querySelector('a.mobile-nav-link');
    if (link && link.getAttribute('href') === activeHref) {
      link.classList.add('active');
      link.setAttribute('aria-current', 'page');
    }
  });
}

// 點擊連結當下（navigateTo 起點）就標記目標頁的選單 link active，不等 swap 後 updateNavActive
//（feedback：nav active 必須點擊當下生效）。logo size / footer reset 等「動畫」仍留給 post-swap updateNavActive
//（在退場動畫進行中提前跑會打架）。
export function setNavActive(page) {
  const header = document.querySelector('#site-header header');
  if (!header) return;
  applyNavLinkMarks(header, navActiveHref(page));
}

export function updateNavActive(page) {
  const header = document.querySelector('#site-header header');
  if (!header) return;


  // detail 頁對應到父層高亮（見 NAV_PAGE_MAPPINGS）
  const activePage = NAV_PAGE_MAPPINGS[page] || page;
  const activeHref = navActiveHref(page);

  clearNavActive();
  applyNavLinkMarks(header, activeHref);

  // 首頁的 logo 改指 about（首頁點「回首頁」沒意義；user 2026-10-01）。每次換頁都重設＝離開首頁自動還原。
  // 用 document 查（同 lightbox-shell getLogoLinks）：lightbox 時 logo 會被 portal 出 header
  const logoToAbout = page === 'index';
  [document.querySelector('#header-logo')?.closest('a'), ...document.querySelectorAll('[data-mobile-logo-lottie-anchor], [data-mobile-logo-sccd-anchor]')].forEach(a => {
    if (!a) return;
    a.setAttribute('href', logoToAbout ? 'about.html' : '../index.html');
    a.setAttribute('aria-label', logoToAbout ? '關於 SCCD About' : 'SCCD 首頁 Home');
  });

  // 左下「當前頁」卡（≥1200，navigation.css）：menu 頁複製 active 選項（帶 data-label-key → 後台 label 晚到也會被
  // applyUiLabels(headerContainer) 一併填到）、其餘查 PAGE_CARD_LABELS；兩邊都沒有（首頁）＝留空（:empty 藏）。
  // 換到別頁才重抽角＋clip-reveal（同頁重點不動，除非卡已被 playPageIndicatorExit 收掉＝要補揭露）；
  // 位置＝sticky 軌道（layoutPageIndicatorTrack；新頁在 hero＝卡在畫面下方）
  const indCard = /** @type {HTMLElement | null} */ (document.querySelector('#page-indicator .page-indicator-card'));
  let revealCard = false;
  const indDir = IND_REVEAL_DIRS[Math.floor(Math.random() * IND_REVEAL_DIRS.length)];
  // DSD 詳情頁不放卡（user 2026-10-20）：key 用原 page 而非對應的 activities，回 activities 時才會重填
  const cardKey = page === 'degree-show-detail' ? page : activePage;
  if (indCard && (indCard.dataset.page !== cardKey || _indCardExited)) {
    _indCardExited = false;
    indCard.dataset.page = cardKey;
    const label = PAGE_CARD_LABELS[activePage];
    indCard.innerHTML = cardKey === 'degree-show-detail' ? ''
      : label ? `<span data-label-key="${label[0]}">${label[1]}</span> <span data-label-key="${label[0]}" data-label-part="zh">${label[2]}</span>`
      : header.querySelector('a.mobile-nav-link.active')?.innerHTML || '';
    // menu 頁抄的選項字已被 applyUiLabels 填過；legal 卡是新建的 → 自己套一次（ui_labels 已快取＝下個 microtask 就到）
    if (label) loadUiLabels().then(map => applyUiLabels(map, indCard));
    // 只抄字不抄樣式：點選項換頁時 router holdLinkUntil 把選項連子孫凍成 inline !important hover 色（黑字），
    // 此刻正凍著 → 抄過來＝黑底黑字、看不到字（user 2026-10-21）
    indCard.querySelectorAll('[style]').forEach(n => n.removeAttribute('style'));
    /** @type {HTMLElement} */ (indCard.parentElement).style.transform = `rotate(${SCCDHelpers.getRandomRotation()}deg)`;
    revealCard = !!indCard.innerHTML && typeof gsap !== 'undefined';
    if (revealCard) gsap.set(indCard, { ...indDir, overwrite: true });   // 先藏，下一幀看位置再決定
  }
  // 下一幀才量軌道：router 在 updateNavActive「之後」才把 atlas/library 的 footer 設 display:none，當下量會把
  // 軌道底算到還沒藏的 footer（atlas 不能捲、之後沒機會重算＝卡消失，實測）。
  // 換頁的 clip-reveal 只在卡落在畫面內時播（legal / library 等無 hero 頁）；在畫面外（hero 頁起點、footer 換頁）
  // 直接就位，之後單純跟著內容捲進來——不疊「邊滑進畫面邊從遮罩升起」兩種動作
  requestAnimationFrame(() => {
    layoutPageIndicatorTrack();
    if (!revealCard || !indCard) return;
    // 有 hero 的頁：先藏著（indDir），停在 main 才揭（settleIndCard；deep-link／還原捲動位置已在 main＝這裡就揭）
    if (_indHero) { _indShown = false; settleIndCard(); return; }
    _indShown = true;
    const r = /** @type {HTMLElement} */ (indCard.parentElement).getBoundingClientRect();   // 量遮罩：卡本身此刻帶 indDir 偏移
    if (r.bottom > 0 && r.top < window.innerHeight) {
      gsap.fromTo(indCard, indDir, { xPercent: 0, yPercent: 0, duration: revealDur(indCard, indDir), ease: EASE.enter, overwrite: true, clearProps: 'transform' });
    } else {
      gsap.set(indCard, { clearProps: 'transform' });
    }
  });

  const modeBtnEl        = header.querySelector('#mode-btn');
  const isLibraryActive  = activePage === 'library';
  const isAtlasActive    = activePage === 'atlas';
  const isGenerateActive = activePage === 'generate';
  const isAlumniActive   = activePage === 'alumni';
  // legal 區（2026-09-15 user：logo 一律小的、邏輯同 library）。含 SPA route 名與冷載入檔名（donate.html → page 'support'）
  const isLegalActive    = ['regulations', 'sitemap', 'support', 'donate', 'links', 'student-links'].includes(activePage);

  document.body.classList.toggle('page-alumni', isAlumniActive);   // alumni.css 用
  syncLinkPageClass();
  // mode-btn 在 /create (generate) 頁需保留 hide 狀態（updateToggleBtnVisualState 隱藏的 clipPath inline）
  // 不加 gate 的話 same-page reentry 時 hide 狀態被清掉、edge-detection 又不會 re-fire hide → 視覺凍結現身
  if (modeBtnEl && !isGenerateActive) {
    /** @type {HTMLElement} */ (modeBtnEl).style.clipPath = '';
    modeBtnEl.classList.remove('is-clipping');   // buttons.css：inline clip-path 的鏡像標記
  }

  // Logo 尺寸：library / atlas 頁是小的（--logo-sm）；一般頁是大的（--logo-lg）會 scroll shrink（兩者依視窗高等比，1920×960＝180／100）
  // /create 由 triggerGenerateLogo 自己管 size（shrink 大→小 是 typewriter 進場敘事的一部分），
  // 這裡跑 width tween 會跟它的 shrink 競爭，所以對 generate 跳過 tween 但仍要清掉舊頁的 ScrollTrigger 和 tween
  const logoEl = document.getElementById('header-logo');
  _logoSmallPage = isLibraryActive || isAtlasActive || isLegalActive || isGenerateActive;
  if (logoEl && typeof gsap !== 'undefined' && window.innerWidth >= 768) {
    const { logoLg, logoSm } = SCCDHelpers.headerGeom();
    // 先精確捕捉目前尺寸（避免 ScrollTrigger 中斷造成不穩定）
    const currentSize = logoEl.offsetWidth || logoLg;

    // 清除舊的 ScrollTrigger 和 tween（generate 也要清，否則前一頁的 body scroll-shrink trigger 殘留）
    if (typeof ScrollTrigger !== 'undefined') {
      ScrollTrigger.getAll().forEach(st => {
        if (st.vars && st.vars.trigger === 'body') st.kill();
      });
    }
    // 只砍尺寸 tween：進站 clip-reveal 的 yPercent（playHeaderEntrance）在跑時被全砍＝logo 卡在遮罩裡（library 冷載入實測）。
    // 要整支 kill、不能 killTweensOf(logoEl, 'width,height') 只砍屬性：冷載入 header 與 router 各叫一次本函式，
    // 第一支 fromTo 被「砍屬性」後會變殭屍（不前進、每幀重寫 startAt 180）→ 捲下去 scrub 一停 logo 就自己變回大的
    gsap.getTweensOf(logoEl).forEach(t => { if ('width' in t.vars) t.kill(); });

    // /create：清完就交棒給 triggerGenerateLogo，不在這裡 set 新 tween 否則跟 shrink 競爭。
    // ⚠️但 st.kill() 會 revert 掉 scroll-shrink 寫的 inline width → logo 瞬跳回 CSS 預設 180，
    // triggerGenerateLogo 的 shrink 再從 180 跑＝「大變小」（user 2026-09-15：從捲下的頁進 create 應直接小）。
    // 解＝kill 完回寫剛捕捉的 currentSize：小進小＝shrink no-op；大（頁頂 180）進來維持原 shrink 敘事。
    if (isGenerateActive) {
      gsap.set(logoEl, { width: currentSize, height: currentSize });
    } else {
      const SCROLL_END = 300;
      // SPA 切頁邏輯上應該起點 = page top（router scrollToTop 會在切頁時呼叫多次），
      // 一般頁直接給大尺寸不從 window.scrollY 推算 — 否則 router scrollToTop 還沒收斂時
      // （前一頁從 footer 切過來、新頁 innerHTML swap 期間 scroll-anchoring 殘留），
      // 這裡會讀到舊的高 scrollY → logo 直接 snap 到小尺寸。
      // 後續 user 真的開始 scroll 由 onComplete 裡建的 ScrollTrigger 負責 shrink。
      const targetSize = (isLibraryActive || isAtlasActive || isLegalActive) ? logoSm : logoLg;

      // 用 fromTo 強制指定起點尺寸（避免 GSAP 讀到不一致的狀態）
      // lottie SVG 內部動畫不受 width/height 變化影響，持續旋轉
      gsap.fromTo(logoEl,
        { width: currentSize, height: currentSize },
        {
          width: targetSize,
          height: targetSize,
          duration: DUR.slow,
          ease: EASE.move,
          onComplete: () => {
            if (!isLibraryActive && !isAtlasActive && !isLegalActive && typeof ScrollTrigger !== 'undefined') {
              logoScrollShrink(logoEl, SCROLL_END);
            }
          }
        }
      );
    }
  }

  // mode-btn 顏色由 .theme-toggle-btn color: var(--theme-fg)（CSS）接管
  // icon 用 .icon mode_1/2/3 mask，background-color: currentColor 跟 btn color 走，不在這裡 inline-set
}

export function initHeader() {
  const headerContainer = document.getElementById('site-header');

  // Helper to initialize header logic after HTML is injected
  function setupHeaderLogic() {
    const header = document.querySelector('header');
    if (!header) return;

    // 1. Set --header-height CSS variable
    function setHeaderHeight() {
      document.documentElement.style.setProperty('--header-height', `${header.offsetHeight}px`);
    }
    setHeaderHeight();
    window.addEventListener('resize', setHeaderHeight);

    // 2. Active Nav State（初次載入）
    let currentPage = currentPageFile();   // 檔名（網址列是 slug 也換回檔名，js/config/slugs.js）
    syncLinkPageClass();
    prepareHeaderEntrance(currentPage);   // 進站進場：首繪前先把 logo／鈕藏進遮罩（見 playHeaderEntrance）

    // Generate page 初次載入時觸發 logo 動畫
    // 注意：直接訪問 /create.html 時 currentPage='create'，這條 if 不會 fire，由 main-modular.js
    // 的 fireGenLogo（header:ready listener）負責呼叫，避免兩邊都 fire 形成 race（double trigger
    // 會讓第二次 call kill 第一次的 timeline 浪費 ~1 frame 的 shrink tween）
    if (currentPage === 'generate') {
      triggerGenerateLogo();
    }

    // 呼叫 updateNavActive 設定初始 active 狀態
    updateNavActive(currentPage);

    // 3. 右上 mode／漢堡鈕 hover 抽角（user 2026-09-29「一樣的邏輯」＝全站 arrow-spin：hover 抽 −4~+6、離開保持、click 定案）。
    // 角度寫 CSS var --hdr-rot、transform 在 buttons.css（不寫 inline）：footerHideBars 收起時 lendCssRotToMask 把角度暫借給遮罩
    //（鈕歸 0、跟遮罩同角＝滑出不被切角），展開 clearBarMask 清 inline＋遮罩去角 → 樣式表角度自動回來、不 snap 0。
    // 轉動用 GSAP 補間 var、不靠 CSS transition：mode3 的 color.css 對 header [data-bar] 下 transition:none !important（防每幀換色 lag），
    // 反蓋回去又會壓掉 footerHideBars 的 inline transition:none、拖垮收展。
    // 手機兩顆鈕的遮罩也先建好（同下方桌面理由：mode 切換的 VT 命名要抓遮罩；user 2026-10-30 手機 mode 鈕換 icon 同桌面整顆出場再進場）
    header.querySelectorAll('.mobile-header-btn').forEach(el => ensureBarMask(/** @type {HTMLElement} */ (el)));
    header.querySelectorAll('#mode-btn, #menu-btn').forEach(el => {
      const btn = /** @type {HTMLElement} */ (el);
      btn.style.setProperty('--hdr-rot', '0deg');   // GSAP 補間 var 要有帶單位的起點
      // 遮罩先建好：mode 切換的 View Transition 要在開跑前把遮罩命名成即時層（theme-toggle nameModeVtElements），
      // 鈕在遮罩內出場再進場（cycleHeaderBtn）才看得到；footer-near 收鈕本來也會建、結構相同
      ensureBarMask(btn);
      // 點擊後游標還沒離開鈕的範圍＝不抽新角，要真的移出去再 hover 才抽（user 2026-10-02「cursor 不動就不轉、但可以變色」、
      //   10-20「點擊之後滑鼠沒離開就不吃新角度，直到再次 hover」；變色 listener 照跑）。補發 mouseenter 的來源：mode 鈕 VT overlay
      //   蓋住又掀開、兩顆鈕換 icon 時整顆滑出再滑回游標下（游標小幅移動也算沒離開）。範圍量遮罩（鈕滑走時遮罩留在原位）。
      //   換 icon 動畫中也一律不抽（不然終點角跟遮罩借走的角不同＝回位又轉一次）。點擊本身也不轉 → clickReroll:false
      let stayed = false;
      // 只記真人點擊（detail>0）：VT 期間的連點由 theme-toggle forwardModeClick 用 btn.click() 轉交
      btn.addEventListener('click', (e) => { if (e.detail > 0) stayed = true; });
      document.addEventListener('mousemove', (e) => {
        if (!stayed) return;
        const r = (btn.parentElement || btn).getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) stayed = false;
      }, { passive: true });
      bindArrowSpin(btn, (d) => {
        if (typeof gsap === 'undefined') { btn.style.setProperty('--hdr-rot', `${d}deg`); return; }
        gsap.to(btn, { '--hdr-rot': `${d}deg`, duration: DUR.fast, ease: EASE.enterSoft, overwrite: 'auto' });
      }, { ignoreEnter: () => stayed || btnCycles.has(btn), clickReroll: false });
    });
    // mode 圓鈕 hover 抽三原色（同漢堡鈕 mobile-menu.js；mode3 由 buttons.css 翻黑白）。無 active 態＝每次進入都重抽
    header.querySelector('#mode-btn')?.addEventListener('mouseenter', (e) => {
      /** @type {HTMLElement} */ (e.currentTarget).style.setProperty('--mode-btn-accent', SCCDHelpers.getRandomAccentColor());
    });

    // /create 直接開／refresh（檔名 create；SPA 進來走不到這）：最後一定是 SCCD 的情況就不先載 Lottie，免得閃一下原本的 logo
    // （user 2026-11-05）——桌面 typewriter 已打完（GEN_DONE_KEY）、手機一律靜態 SCCD。這裡直接建 SCCD，
    // 之後 main-modular fireGenLogo 再叫 triggerGenerateLogo＝偵測到完成態 noop。沒打完的桌面照舊：Lottie 先出現、被游標刪掉
    let genLogoNow = false;
    if (currentPage === 'create') {
      try { genLogoNow = SCCDHelpers.isMobileLayout() || sessionStorage.getItem(GEN_DONE_KEY) === '1'; } catch (e) { /* ignore */ }
    }

    // 4. Logo Lottie + Scale Animation (Responsive)
    const logo = document.getElementById('header-logo');
    if (logo && typeof lottie !== 'undefined' && currentPage !== 'generate' && !genLogoNow) {
      const isInverse = document.body.classList.contains('mode-inverse');
      const isColor = document.body.classList.contains('mode-color');
      // mode-color 用 wireframe logo；filter:invert 由 theme-toggle applyColorVars 控制
      let logoFile;
      let logoTypeTag;
      if (isColor) { logoFile = 'SCCDLogoWireframeStandard.json'; logoTypeTag = 'wireframe'; }
      else if (isInverse) { logoFile = 'SCCDLogoInverse.json'; logoTypeTag = 'inverse'; }
      else { logoFile = 'SCCDLogoStandard.json'; logoTypeTag = 'standard'; }
      // 用站台根算絕對路徑：相對 'data/X.json' 在 /pages/X.html 直接訪問時
      // 會解析成 /pages/data/X.json → 404 → Lottie 載不到 logo 不出現（live-server / 直接訪問 sub-folder 頁時會踩到）
      const logoPath = sitePath(`data/${logoFile}`);
      // 標記目前 logo type，讓 theme-toggle 的 switchHeaderLogo guard 能識別已載入的 logo
      logo.dataset.logoType = logoTypeTag;
      // mode3 filter 初值（避免 applyColorVars 首拍前露黑線）；先設好再掛 transition → 載入當下不 transition，
      // 之後 overlay 開關/hue 翻轉才平滑淡（user 2026-09-08）。此初始 load 路徑 switchHeaderLogo 會 skip（同 type），
      // transition 得在這掛，否則 mode3 進頁後首次開 overlay 的 filter 翻白會硬跳。
      if (isColor) {
        const overlayOpen = document.body.classList.contains('lightbox-open')
          || document.documentElement.classList.contains('has-slide-in');
        const fgNow = getComputedStyle(document.documentElement).getPropertyValue('--theme-fg').trim().toLowerCase();
        logo.style.filter = (overlayOpen || fgNow === '#ffffff' || fgNow === '#fff') ? 'invert(1)' : 'none';
      }
      logo.style.transition = 'filter var(--dur-base) ease';
      const logoAnim = lottie.loadAnimation({
        container: logo,
        renderer: 'svg',
        loop: true,
        autoplay: true,
        name: 'header-logo-anim',
        path: logoPath,
        rendererSettings: {
          preserveAspectRatio: 'xMidYMid meet',
        }
      });
      logoAnim.addEventListener('DOMLoaded', () => {
        if (_logoReadyResolve) { _logoReadyResolve(); _logoReadyResolve = null; }
        // 只認自己那張（logo 的直接子層）：theme-toggle 的隱形層若先插進來，querySelector('svg') 會抓到它那張＝自己這張沒設到
        const svg = /** @type {SVGSVGElement | null} */ (logo.querySelector(':scope > svg'));
        if (svg) {
          svg.style.overflow = 'visible';
          svg.setAttribute('aria-label', 'SCCD');   // 無障礙檢測：<svg> 要有名字
          // y 起點 14＝Lottie 圖形頂的多幀包絡（1080 制，headless 量）→ 可見頂貼 box 頂＝mode/menu 鈕頂，
          // 隨 180↔100 縮放等比。theme-toggle switchHeaderLogo 同值
          svg.setAttribute('viewBox', '0 14 1080 1080');
        }
      });
      runLottieWhenVisible(logoAnim);   // 手機版此容器 display:none → 停（只跑看得到的那份）
    }
    // 5b. Mobile Logo Lottie（複用桌面 logoFile 決策；用 helper 包好以便 theme:changed 重 load）
    // /create 跳過（桌面 logo 也跳過）；mode 切換時 listener 重 load 保持 logo 跟 body mode 同步
    const mobileLogo = document.getElementById('header-logo-mobile');
    if (mobileLogo && typeof lottie !== 'undefined' && currentPage !== 'generate') {
      let mobileAnimGen = 0;   // 每次載入一個唯一 anim 名：交叉淡入期間新舊兩個 Lottie 同時活著
      /** @param {{ fade?: boolean, xfade?: boolean, gate?: Promise<void>|null }} [opts] gate＝背景開始淡的那刻（theme:changed 帶來），交叉淡入等它才起跑 */
      function loadMobileLogo({ fade = false, xfade = false, gate = null } = {}) {
        if (!fade) mobileLogo.style.opacity = '';   // 硬載（init）確保可見；fade 版由 hook fade-out→fade-in 控制
        // overlay 開啟時手機 logo 用 wireframe 線條版，顏色依 overlay 類型分（user 2026-06-10）：
        //   - 全螢幕 lightbox（media/PDF，body.lightbox-open 但無 html.has-slide-in，黑底 overlay）→ 白線 invert(1)
        //   - slide-in（faculty/courses，html.has-slide-in；手機 panel 蓋滿含 logo 區，底=accent/theme-bg）：
        //       mode1/mode2 accent 實底 → 黑線（不 invert）；
        //       mode3 panel 底=theme-bg 隨 hue → 對比追蹤（標記 dataset.logoContrast='auto'，theme-toggle applyColorVars 每幀翻黑/白）
        //   「手機 slide-in logo 一律黑線，除非 mode3 看對比度」
        // ⚠️ 用 body.lightbox-open gate（非只看 has-slide-in）：slide-in 退場時 has-slide-in 會殘留到 close 動畫尾，
        //    但 lightbox-open 在退場一開始(exitLightboxMode)就移除 → lightboxOpen=false 時 isSlideIn/isFullLightbox 皆 false
        //    → 走「還原原本 logo」分支，slide-in 一退場就換回（user 2026-06-10）。
        const lightboxOpen = document.body.classList.contains('lightbox-open');
        const slideInClass = document.documentElement.classList.contains('has-slide-in');
        const isSlideIn      = lightboxOpen && slideInClass;    // slide-in 真正覆蓋中（退場時 false）
        const isFullLightbox = lightboxOpen && !slideInClass;   // 黑底全螢幕 lightbox（非 slide-in）
        const isInverseM  = document.body.classList.contains('mode-inverse');
        const isColorM    = document.body.classList.contains('mode-color');
        // 整屏 footer 蓋到 logo（非桌面；footer 在 header 下、沒有自己的 logo；footer-scatter.js syncFooterLogo 掛 class）：logo 換 footer 底的對比色＝原 footer logo 的挑法
        //（mode1 黑底→白實心、mode2 白底→黑實心、mode3 互補 hue→線框＋--footer-invert-filter），user 2026-11-04
        const isFooterOpen = document.body.classList.contains('footer-over-logo') && !SCCDHelpers.isDesktopLayout();
        let logoFileM;
        if (isFooterOpen) logoFileM = isColorM ? 'SCCDLogoWireframeStandard.json' : isInverseM ? 'SCCDLogoStandard.json' : 'SCCDLogoInverse.json';
        // 全螢幕黑底 lightbox（media/PDF/share）：一律白線框 wireframe（user 2026-09-07，對齊桌面 #header-logo 統一白 wireframe）
        else if (isFullLightbox) logoFileM = 'SCCDLogoWireframeStandard.json';
        else if (isSlideIn || isColorM) logoFileM = 'SCCDLogoWireframeStandard.json';
        else if (isInverseM) logoFileM = 'SCCDLogoInverse.json';
        else logoFileM = 'SCCDLogoStandard.json';
        // xfade（切 mode，user 2026-11-19「手機 logo 切 mode 會直接 fade 不見再出現」）：舊層留著、新 JSON 載進新層、載好才交叉淡入
        //（同桌面 switchHeaderLogo xfade）。原本 destroy＋清空再載＝View Transition 的新快照裡沒有 logo（Lottie 還在載）→
        // 整頁淡完 logo 才突然出現。硬載／overlay 的 fade 版照舊先砸舊的
        // 舊的＝新層以外的全部層：快速連點時上一次的新層還在淡入（或還在等起跑），只收第一層會把它留在畫面上（2026-11-22）
        const oldLayers = /** @type {HTMLElement[]} */ ([...mobileLogo.querySelectorAll(':scope > .mlogo-layer')]);
        const dropLayers = () => oldLayers.forEach((l) => {
          try { lottie.destroy(l.dataset.animName || 'header-logo-mobile-anim'); } catch (e) { /* 已被砸 */ }
          l.remove();
        });
        const crossfade = xfade && oldLayers.some((l) => l.querySelector('svg')) && typeof gsap !== 'undefined';
        if (!crossfade) {
          dropLayers();
          mobileLogo.innerHTML = '';
        }
        // filter + 對比追蹤標記：full lightbox 一律白線框（WireframeStandard 黑線 → invert 成白）；slide-in mode1/2 黑線、mode3 auto；其餘清空
        let filterM = '', contrastM = '';
        // 矮橫向的 slide-in 只蓋右側 ~60%（landscape gate），logo 留在左側「黑色半透明 dim」上 →
        // 黑線隱形，改走 full-lightbox 的白線邏輯（user 2026-07-04）。直向 slide-in 蓋滿含 logo 區（accent 底）→ 維持黑線。
        const slideInLeavesLogoOnDim = SCCDHelpers.isLandscapeGate();
        if (isFooterOpen) { filterM = isColorM ? 'var(--footer-invert-filter, invert(1))' : ''; contrastM = 'footer'; }   // var 由 applyColorVars 每幀翻
        else if (isFullLightbox) { filterM = 'invert(1)'; contrastM = 'white'; }  // WireframeStandard 黑線 → invert 白
        else if (isSlideIn && slideInLeavesLogoOnDim) { filterM = 'invert(1)'; contrastM = 'white'; }
        else if (isSlideIn)  { filterM = 'none'; contrastM = isColorM ? 'auto' : 'black'; }
        else if (isColorM)   {
          // 純 mode3（無 overlay）：手機 logo 要跟著 hue 背景翻黑/白對比（對齊桌面 #header-logo wireframe）。
          // 標 'auto' 讓 theme-toggle applyColorVars 每幀翻 filter；初值讀當前 --theme-fg 避免 RAF 啟動前(~0.4s) 黑線疊暗底看不見。
          contrastM = 'auto';
          filterM = getComputedStyle(document.documentElement).getPropertyValue('--theme-fg').trim() === '#ffffff' ? 'invert(1)' : 'none';
        }
        mobileLogo.style.filter = filterM;
        // mode3 手機 logo filter 逐幀翻黑白（applyColorVars）+ overlay 開關翻白 走 CSS transition 平滑，不硬跳（user 2026-09-08）
        mobileLogo.style.transition = 'filter var(--dur-base) ease';
        mobileLogo.dataset.logoContrast = contrastM;
        // 每份 Lottie 各自一層（絕對定位疊在容器上）：交叉淡入時新舊同位
        mobileLogo.style.position = 'relative';
        const layer = document.createElement('div');
        layer.className = 'mlogo-layer';
        layer.style.cssText = 'position:absolute;inset:0;' + (crossfade ? 'opacity:0;' : '');
        mobileLogo.appendChild(layer);
        const animName = `header-logo-mobile-anim-${++mobileAnimGen}`;
        mobileLogo.dataset.animName = animName;
        layer.dataset.animName = animName;
        const mobileLogoAnim = lottie.loadAnimation({
          container: layer,
          renderer: 'svg',
          loop: true,
          autoplay: true,
          name: animName,
          ...logoSource(logoFileM),
          rendererSettings: { preserveAspectRatio: 'xMidYMid meet' }
        });
        const onLoaded = () => {
          if (mobileLogo.dataset.animName !== animName) { try { lottie.destroy(animName); } catch (e) { /* 已被砸 */ } layer.remove(); return; }   // 載到一半又換檔＝這份過期
          if (_logoReadyResolve) { _logoReadyResolve(); _logoReadyResolve = null; }
          const svg = layer.querySelector('svg');
          if (svg) {
            svg.style.overflow = 'visible';
            svg.setAttribute('aria-label', 'SCCD');   // 無障礙檢測：<svg> 要有名字
            svg.setAttribute('viewBox', '0 0 1080 1080');
          }
          if (crossfade) {
            // 交叉淡入：新層淡進、舊層同時淡出，淡完才砸舊的 Lottie。時長 DUR.micro 比背景短＝新 logo 早點看清楚（同桌面，user 2026-11-22）；
            // 等背景開始淡才起跑：logo 已從記憶體同步建好，不等的話在換頁快照還沒畫出來時就先跑掉一截
            const run = () => {
              if (mobileLogo.dataset.animName !== animName) return;   // 等的期間又換檔了
              gsap.to(layer, { opacity: 1, duration: DUR.micro, ease: EASE.enterSoft, overwrite: 'auto' });
              gsap.to(oldLayers, { opacity: 0, duration: DUR.micro, ease: EASE.enterSoft, overwrite: 'auto', onComplete: dropLayers });
            };
            if (gate) gate.then(run); else run();
          } else if (fade && typeof gsap !== 'undefined') {
          // fade 版：換檔後 fade-in（比照桌面 switchHeaderLogo，蓋掉 Lottie 換 JSON 的空白格）
            gsap.fromTo(mobileLogo, { opacity: 0 }, { opacity: 1, duration: DUR.micro / 2, ease: EASE.enterSoft, overwrite: 'auto' });
          }
        };
        // 記憶體有資料（logoSource）＝loadAnimation 裡就同步載完、DOMLoaded 已發過 → 直接跑
        if (mobileLogoAnim.isLoaded) onLoaded(); else mobileLogoAnim.addEventListener('DOMLoaded', onLoaded);
        runLottieWhenVisible(mobileLogoAnim);   // 桌面版此容器 display:none → 停（只跑看得到的那份）
      }
      // 手機開 /create＝一律 SCCD（genLogoNow）→ 不先載；離開 /create 由 restoreMobileGenerateLogo 自己載回。listener 照掛
      if (!(genLogoNow && SCCDHelpers.isMobileLayout())) loadMobileLogo();
      // 暴露給 theme-toggle checkSlideInState 在 lightbox / slide-in 開關時重載手機 logo（白 wireframe ↔ 還原）；
      // 開關 lightbox 不改 mode、不會 dispatch theme:changed，故需這條獨立 hook（沿用 window.__sccd* 模式）。
      // fade（slide-in/lightbox 開關才傳）：比照桌面 crossfade——fade-out 舊 logo → 換檔 → fade-in，
      // 取代原本 destroy/reload 硬換（會閃一格空白）；init / mode 切換走 loadMobileLogo() 硬載不變（user 2026-09-08「手機比照桌面」）。
      window.__sccdReloadMobileLogo = (opts) => {
        const fade = !!(opts && opts.fade);
        if (fade && typeof gsap !== 'undefined' && mobileLogo.querySelector('svg')) {
          gsap.to(mobileLogo, { opacity: 0, duration: DUR.micro / 2, ease: EASE.exitSoft, overwrite: 'auto', onComplete: () => loadMobileLogo({ fade: true }) });
        } else {
          loadMobileLogo(opts);
        }
      };
      // mode 切換時重 load；mode-color 內每 ~200ms 也 dispatch 帶 hue 更新，用 lastMode short-circuit 避反覆載
      let lastMode = document.body.classList.contains('mode-color') ? 'color'
                   : document.body.classList.contains('mode-inverse') ? 'inverse' : 'standard';
      window.addEventListener('theme:changed', (e) => {
        const newMode = document.body.classList.contains('mode-color') ? 'color'
                      : document.body.classList.contains('mode-inverse') ? 'inverse' : 'standard';
        if (newMode === lastMode) return; // hue update 跳過
        lastMode = newMode;
        // /create 手機已用 applyMobileGenerateLogo 把 Lottie hidden + show SCCD anchor；mode 切換時不要 loadMobileLogo 蓋掉
        // sccdAnchor.dataset.logoType === 'mobile-generate-svg' 是 applyMobileGenerateLogo 設的標記（sibling anchor 上）
        const sccdAnchorEl = document.getElementById('header-logo-mobile-sccd');
        if (sccdAnchorEl && sccdAnchorEl.dataset.logoType === 'mobile-generate-svg') return;
        loadMobileLogo({ xfade: true, gate: /** @type {CustomEvent} */ (e).detail?.ready });   // 新舊交叉淡入（user 2026-11-19），同桌面切 mode
      });
    }
    // 四支 logo JSON 等頁面載完、閒下來再抓進記憶體（切 mode 不用等網路，見 lottie-visibility.js prefetchLogos）
    const idle = () => (window.requestIdleCallback || setTimeout)(prefetchLogos);
    if (document.readyState === 'complete') idle(); else window.addEventListener('load', idle, { once: true });
    if (genLogoNow) triggerGenerateLogo();   // 見上方 genLogoNow：header 一注入就是 SCCD，不等 /create 模組下載

    if (logo && typeof gsap !== 'undefined' && typeof ScrollTrigger !== 'undefined') {
      const isDesktop = window.matchMedia('(min-width: 768px)');
      const isLibrary = currentPage === 'library';
      const isAtlas   = currentPage === 'atlas';
      // legal 區冷載入也走小 logo（同 updateNavActive 的 isLegalActive 清單）
      const isLegal   = ['regulations', 'sitemap', 'support', 'donate', 'links', 'student-links'].includes(currentPage);
      // /create 直接訪問 URL 是 'create'，SPA 內 routed page 名是 'generate'，兩個都要 catch
      // 否則直接訪問會走 else 分支裝上 scroll-shrink ScrollTrigger，跟 triggerGenerateLogo 的 shrink tween 競爭同個 width prop
      const isGenerate = currentPage === 'generate' || currentPage === 'create';
      if (isDesktop.matches) {
        // /create 冷載入（含刪除動畫前 reload）也直接小：沒有「上一頁」可縮，從大縮＝大變小（user 2026-10-21）
        _logoSmallPage = isLibrary || isAtlas || isLegal || isGenerate;
        if (_logoSmallPage) {
          const s = SCCDHelpers.headerGeom().logoSm;
          gsap.set(logo, { width: s, height: s });
        } else {
          logoScrollShrink(logo, 300);
        }
      } else {
        gsap.set(logo, { width: 80, height: 80 });
      }
    }

    // 5. Mobile Menu Logic
    // 檢查 initMobileMenu 是否存在，避免因缺少該模組而報錯
    if (typeof initMobileMenu === 'function') {
      initMobileMenu();
    }

    // 左下當前頁卡的 sticky 軌道範圍：內容長高（async 資料 / lazy 清單 / 字型）或視窗變動時重算（捲動本身不需要）。
    // #page-content 跨 SPA 常駐（只換 innerHTML）→ 綁一次；footer 在 main 之後，main 高度變＝footer 頂跟著變
    const pageContent = document.getElementById('page-content');
    if (pageContent && typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => layoutPageIndicatorTrack()).observe(pageContent);
    }
    window.addEventListener('resize', layoutPageIndicatorTrack, { passive: true });
    // 卡右緣（未旋轉 layout 盒）發佈成 --page-indicator-right：atlas 切換鈕排在卡右邊（atlas.css ≥1200 段）。
    // 卡寬隨頁名 / 後台 label 晚到 / 字型變 → 盯卡本身；旋轉是 transform、不動 layout 盒＝不必重量。
    // 軌道 left 0、卡 offsetLeft＝軌道 padding（container padding）→ offsetLeft + 寬＝視窗 x
    const indicator = document.getElementById('page-indicator');
    if (indicator && typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => {
        if (!indicator.offsetWidth) return;   // <1200 / 首頁空卡：沒有卡可對，留上次值（atlas 規則也只在 ≥1200 生效）
        document.documentElement.style.setProperty('--page-indicator-right', `${indicator.offsetLeft + indicator.offsetWidth}px`);
      }).observe(indicator);
    }
  }

  // Load Header HTML（SPA：永遠從根目錄載入）
  // 用絕對路徑：直接開 /pages/create.html 等子目錄頁面時，相對 'pages/header.html'
  // 會解析成 /pages/pages/header.html 404；以站台根為基底（兼容子路徑部署）
  if (headerContainer) {
    const headerUrl = sitePath('pages/header.html');
    fetch(headerUrl)
      .then(res => {
        if (!res.ok) throw new Error('Network response was not ok');
        return res.text();
      })
      .then(html => {
        headerContainer.innerHTML = html;
        // nav 選單文字接後台 ui_labels（header 在 #site-header、SPA 換頁不重載 → 只在此填一次）
        loadUiLabels().then(map => applyUiLabels(map, headerContainer));
        setupHeaderLogic();
        document.dispatchEvent(new CustomEvent('header:ready'));
      })
      .catch(e => console.log('Header load failed', e));
  } else {
    // header 已在 DOM（未走 fetch）→ 一樣填 nav label
    loadUiLabels().then(map => applyUiLabels(map, headerContainer || document));
    setupHeaderLogic();
  }
}