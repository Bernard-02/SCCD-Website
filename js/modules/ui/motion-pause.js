// 全站「暫停／播放動畫」的共用部分（無障礙標章 2.2.2：會自己一直動、超過 5 秒的內容要能暫停）。
// 狀態與開關在 helpers.js（SCCDHelpers.motionPaused／setMotionPaused，同分頁有效）。誰負責停什麼：
//   · CSS 無限循環（跑馬燈、WATCH 閃爍、合成器版 logo…）＝typography.css 的 html.motion-paused 一條規則
//   · GSAP 無限循環（首頁浮卡搖擺、hover 跑馬燈）＝這裡把 timeScale 歸零：不動到各自的 play／pause 狀態，放開就接著跑
//   · 各自排程的迴圈（漂浮、輪播、洗牌、變色、Lottie logo）＝各模組在 tick 開頭看 SCCDHelpers.motionPaused
// 只停「自己會動的」；使用者自己觸發的一次性動畫（換頁、展開、hover）照常。
// 新的常駐動畫：CSS infinite 不用管；GSAP repeat:-1 不用管；自己排的 rAF／setInterval 迴圈要自己看旗標。
// 開關＝右下角常駐的無障礙膠囊（下面 buildCap，全版型）；連結頁沒有膠囊＝header 裡鍵盤聚焦才滑出的 .motion-toggle（同一個狀態）
import { DUR, EASE } from './motion.js';
import { clipRevealIconSwap, ensureIconClipWrap, revealHidden } from './scroll-animate.js';
import { bindArrowSpin } from './arrow-spin.js';
import { prefersReducedMotion } from './reduce-motion.js';

function freezeGsap(on) {
  if (typeof gsap === 'undefined') return;
  gsap.globalTimeline.getChildren(true, true, true).forEach((/** @type {any} */ t) => {
    if (t.repeat() !== -1) return;
    if (on) { if (t.timeScale() !== 0) t.timeScale(0); }
    else if (t.timeScale() === 0) t.timeScale(1);
  });
}

// 字＝點了會做的事；aria-pressed 不用（字本身就是動作，兩個一起念會矛盾）
const toggleText = () => (SCCDHelpers.motionPaused ? '播放動畫 Play animations' : '暫停動畫 Pause animations');
// header 那顆（header 載入後才在 DOM 裡）
function syncBtns() {
  document.querySelectorAll('.motion-toggle').forEach((b) => { b.textContent = toggleText(); });
}

// ── 右下角的膠囊（樣式與位置見 mode-color-panel.css .a11y-cap）：上＝無障礙圖示、下＝❚❚／▶，整顆是一個鈕 ──
// 緊接在 #site-header 殼後面＝Tab 順序在 header 的鈕之後、主要內容之前（進到會動的內容前先碰到它）；
// 不放進殼裡：header.html 是 innerHTML 注入的，會把它洗掉
/** @type {HTMLElement | null} */ let capMask = null;
/** @type {HTMLElement | null} */ let capBtn = null;
/** @type {HTMLElement | null} */ let capIcon = null;
let capHidden = true;        // 出生藏在遮罩外，syncCap 才放
let capSawHeader = false;    // header 進場那一次放過了沒
let capHold = false;         // 換頁換位中（router holdA11yCap）
const capIconClass = () => `icon ${SCCDHelpers.motionPaused ? 'icon-play' : 'icon-pause-bars'}`;   // 在跑＝顯示 ❚❚（點了會停）
// 藏在遮罩外的時機：header 還沒進場（進站跟 header 鈕、footer 鈕同一拍）、換頁換位中、
// menu 開著（桌面選項下組落在右下、手機整屏）、footer 開著（桌面卡蓋到這一塊、手機整屏）、首頁 WATCH 播放層
const capShouldHide = () => capHold
  || !document.documentElement.classList.contains('header-entered')
  || document.documentElement.classList.contains('mobile-menu-open')
  || document.body.classList.contains('footer-card-open')
  || document.getElementById('video-player-overlay')?.style.display === 'flex';
function syncCap() {
  if (!capBtn || !capMask) return;
  const hide = capShouldHide();
  if (hide === capHidden) return;
  capHidden = hide;
  capMask.inert = hide;   // 滑出去的時候不留一個看不到的焦點
  // header 進場那一次＝header 鈕的時長曲線（header.js footerShowBars 預設），其餘＝footer 鈕／鉛筆讓位那套
  const first = !hide && !capSawHeader;
  if (!hide) capSawHeader = true;
  if (!hide && !gsap.isTweening(capBtn)) gsap.set(capBtn, revealHidden());   // 停好了才重抽進場方向；收到一半又放＝從原地折返
  gsap.to(capBtn, {
    ...(hide ? revealHidden() : { xPercent: 0, yPercent: 0 }), overwrite: 'auto',
    duration: prefersReducedMotion() ? 0 : (first ? DUR.slow : DUR.medium), ease: first ? EASE.enterSoft : EASE.enter,
  });
}
// 換頁時這一欄要換位（有 footer 鈕的頁 ↔ 沒有的頁：膠囊的底跟著 body.no-footer 跳）→ router 換頁前先收起、
// class 換完才放＝在新位置跟 footer 鈕、鉛筆一起進場（同 mode-color-panel.js holdModeColorPanel）。回傳收完的 Promise
export function holdA11yCap(hold) {
  const shown = !capHidden;
  capHold = hold;
  syncCap();
  return hold && shown ? new Promise((r) => setTimeout(r, DUR.medium * 1000)) : Promise.resolve();
}
function syncCapState() {
  if (!capBtn) return;
  capBtn.setAttribute('aria-label', toggleText());
  if (capIcon.className !== capIconClass()) clipRevealIconSwap(capIcon, capIconClass());   // ❚❚／▶ 換圖＝clip-reveal（同 mode3 鉛筆裡那顆）
}
function buildCap() {
  const shell = document.getElementById('site-header');
  if (!shell || typeof gsap === 'undefined') return;
  const mask = capMask = document.createElement('div');
  mask.className = 'a11y-cap-mask';
  mask.inert = true;
  mask.innerHTML = `<button class="a11y-cap" type="button" aria-label="${toggleText()}">`
    + '<span class="a11y-cap-mark"><span class="icon icon-accessibility" aria-hidden="true"></span></span>'
    + `<span class="a11y-cap-play"><span class="${capIconClass()}" aria-hidden="true"></span></span></button>`;
  shell.after(mask);
  const btn = capBtn = /** @type {HTMLElement} */ (mask.firstElementChild);
  capIcon = btn.querySelector('.a11y-cap-play .icon');
  ensureIconClipWrap(capIcon);
  gsap.set(btn, revealHidden());
  // hover 抽角轉遮罩（整顆膠囊一起轉）、抽三原色：同 footer 鈕
  bindArrowSpin(btn, (d) => gsap.to(mask, { rotation: d, duration: DUR.fast, ease: EASE.enterSoft, overwrite: 'auto' }));
  const pickAccent = () => btn.style.setProperty('--a11y-accent', SCCDHelpers.getRandomAccentColor());
  btn.addEventListener('mouseenter', pickAccent);
  btn.addEventListener('touchstart', pickAccent, { passive: true });   // 觸控沒有 hover：按下那色（css :active）也每次重抽
  btn.addEventListener('click', () => SCCDHelpers.setMotionPaused(!SCCDHelpers.motionPaused));
  const mo = new MutationObserver(syncCap);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
  mo.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
  syncCap();
}

export function initMotionPause() {
  let sweepTimer = 0;
  const apply = () => {
    freezeGsap(SCCDHelpers.motionPaused);
    clearInterval(sweepTimer);
    // 暫停中才巡：之後才建的無限循環（換頁、浮卡補進來的）也要停住
    if (SCCDHelpers.motionPaused) sweepTimer = window.setInterval(() => freezeGsap(true), 1000);
    syncBtns();
    syncCapState();
  };
  window.addEventListener('motion:paused', apply);
  document.addEventListener('header:ready', syncBtns);
  document.addEventListener('click', (e) => {
    if (/** @type {Element} */ (e.target).closest?.('.motion-toggle')) SCCDHelpers.setMotionPaused(!SCCDHelpers.motionPaused);
  });
  buildCap();
  apply();
}
