// @ts-nocheck — querySelector 密集，全為 TS2339 Element vs HTMLElement 雜訊
/**
 * Create Page SPA Module
 *
 * 把 generate-app（原本跑在 iframe 內）整合進 site SPA。
 * 由 main-modular.js 在 page === 'generate' 時 call initCreatePage，
 * cleanupPageModules 時 call cleanupCreatePage。
 *
 * 設計：
 * - generate-app 的 9 個 .js 是 classic script（不是 ES6 module），靠 global function/var 互通；
 *   首次進 /create 時用 <script> tag append 順序載入；之後切頁不會 unload，第二次進來時用
 *   `<script src=...>` 重複 append 也會被 browser 跳過（同源 cache），但檢查 DOM 確認更穩
 * - sketch.js 內部用 `window.initCreateApp` / `window.cleanupCreateApp` 暴露生命週期 API；
 *   本 module 載完 script 後 call window.initCreateApp() 建立 p5 instance；
 *   離開頁面時 call window.cleanupCreateApp() → 內部 `_p5.remove()` 釋放 canvas / RAF / listeners
 * - 注意：generate-app 內 module-scope state（mode / targetMode / wireframeColor 等）會跨切頁殘留；
 *   re-init 後 setup() 重新 select DOM 元素（DOM 已被 SPA innerHTML 重建），但 state vars 仍是舊值。
 */

import {
  setSiteMode,
  getColorHue,
  setColorHue,
  startSiteColorLoop,
  stopSiteColorLoop,
  isColorLoopRunning,
  getStoredMode,
} from '../ui/theme-toggle.js';
import { registerPageExit } from '../ui/page-exit.js';
import { setupClipReveal, clipRevealIconSwap, randomCardTilt, revealHidden } from '../ui/scroll-animate.js';
import { killGenerateLogoTimeline, GEN_LOGO_LAYOUT, animateHeaderModeBtnShow } from '../../header.js';
import { DUR, EASE, durFor, revealDur } from '../ui/motion.js';
import { prefersReducedMotion } from '../ui/reduce-motion.js';
import { sitePath } from '../ui/site-base.js';
import { hugWidestLine } from './hero-animation.js';

const ASSET_BASE = sitePath('generate-app');

// 把 site theme-toggle 的 API 暴露到 window，給 generate-app classic scripts 用。
// generate-app .js 不是 ES6 module，不能 `import` — 必須透過 window 全域才存取得到 site state。
// 統一用 `sccd*` prefix 避免跟其他 site code 撞名。
// colormode btn click → site applyMode；/create 內切到 color 不自動啟動 colorTick RAF（user 須手動點 Play）。
// 從外面進 /create（applyModeForPage 走 setSiteMode default）才會 auto-play 背景
window.sccdSetMode = (mode) => setSiteMode(mode, { autoStartColorLoop: false });
window.sccdGetColorHue = getColorHue;              // wireframe 每幀讀現用 hue
window.sccdSetColorHue = setColorHue;              // color wheel drag → 寫回 site（不然 draw 下幀就覆蓋）
window.sccdStartColorLoop = startSiteColorLoop;    // Play btn
window.sccdStopColorLoop = stopSiteColorLoop;      // Pause btn
window.sccdIsColorLoopRunning = isColorLoopRunning; // Play/Pause icon 切換判斷
window.sccdClipRevealIconSwap = clipRevealIconSwap; // mode 鈕換 icon 的 clip-reveal（generate-app utils.js swapModeIcon）
window.sccdRevealHidden = revealHidden;             // 四向隨機藏定位（generate-app ui-state.js 色環進退場）
window.sccdPlayControlBarEntrance = (onDone, mobile) => playControlBarEntrance(onDone, mobile); // sketch.js setup 末尾
window.sccdPlayLogoEntrance = (mobile) => playLogoEntrance(mobile);                             // sketch.js setup 末尾
// 矮橫向轉向提示（#landscape-overlay）：icon／文字塊各自 clip-reveal 進場（同 atlas playHintEnter）。
// sketch.js handleOrientationChange 顯示 overlay 時叫；它掛在 resize 上每次都會再叫 → dataset 記「已進場」只播一次、轉回直向時清掉
const landscapeHintParts = () => Array.from(document.querySelectorAll('#landscape-overlay .landscape-overlay-clip > *'));
window.sccdPlayLandscapeHintEnter = () => {
  const overlay = document.getElementById('landscape-overlay');
  if (!overlay || overlay.dataset.hintIn) return;
  overlay.dataset.hintIn = '1';
  // 字卡（比照 COMING SOON hero，每次進場重抽，user 2026-11-05）：各自在安全區內隨機落點（--x／--y，navigation.css
  // .rotate-hint-stack；一張 y 0–0.35、一張 0.65–1＝不互疊；誰上誰下每次隨機，user 2026-11-05）、各自 2–5°（傾角掛遮罩）、三原色隨機兩張同一色
  const color = SCCDHelpers.getRandomAccentColor();
  const topFirst = Math.random() < 0.5;   // 英文在上段或下段
  overlay.querySelectorAll('.landscape-overlay-clip').forEach((c, i) => {
    /** @type {HTMLElement} */ (c).style.setProperty('--x', Math.random().toFixed(3));
    /** @type {HTMLElement} */ (c).style.setProperty('--y', (((i === 0) === topFirst ? 0 : 0.65) + Math.random() * 0.35).toFixed(3));
    /** @type {HTMLElement} */ (c).style.rotate = `${((2 + Math.random() * 3) * (Math.random() < 0.5 ? -1 : 1)).toFixed(2)}deg`;   // 2–5°、正負隨機（user 2026-11-05 嫌 ±3 太小）
    /** @type {HTMLElement} */ (c.firstElementChild).style.background = color;
  });
  const parts = landscapeHintParts();
  // 換行的卡框收到最寬那行（同 COMING SOON hugWidestLine）；後台字晚到重收（observer 每個 overlay 掛一次）
  const hug = () => landscapeHintParts().forEach(el => hugWidestLine(el));
  hug();
  const ov = /** @type {any} */ (overlay);
  if (!ov._hugMO) { ov._hugMO = new MutationObserver(hug); ov._hugMO.observe(overlay, { childList: true, characterData: true, subtree: true }); }
  if (typeof gsap === 'undefined' || prefersReducedMotion()) { parts.forEach(el => { el.style.transform = 'none'; }); return; }
  // 每張卡四向隨機、每次進場重抽（user 2026-11-21；原本上下交替）；遮罩＝.landscape-overlay-clip 貼卡、兩軸 overflow:clip
  const dirs = parts.map(() => revealHidden());
  // y:0 蓋掉 GSAP 從 CSS 出生藏態解析到的 px 位移（同 atlas）
  gsap.fromTo(parts, { xPercent: i => dirs[i].xPercent, yPercent: i => dirs[i].yPercent, x: 0, y: 0 },
    { xPercent: 0, yPercent: 0, duration: (/** @type {number} */ i) => revealDur(parts[i], dirs[i]), ease: EASE.enter, stagger: 0.05, overwrite: true });
};

// ── 桌面 control bar 進退場共用 ──
const desktopControlBoxes = () => Array.from(document.querySelectorAll('.control-panel > .control-box'))
  .filter(el => /** @type {HTMLElement} */ (el).offsetParent !== null);   // 非 mode3 的 colorpicker-box display:none
// 手機：底部三顆（mode／custom＋旋轉／下載）＋mode3 色條膠囊＋開著的 custom 面板（桌面它在 rotation-box 裡一起退；
// 收起的色條／面板＝列高 0，不算）
const mobileControlBoxes = () => [
  ...document.querySelectorAll('.mobile-bottom-bar > *'),
  ...document.querySelectorAll('.mobile-colorpicker-bar:not(.hidden) > .colorpicker-bar-inner'),
  ...document.querySelectorAll('.mobile-custom-angle-controls:not(.hidden) > .controls-inner'),
].filter(el => /** @type {HTMLElement} */ (el).offsetHeight > 0);

// 每盒包一層自身形狀的遮罩（尺寸＋圓角；圓 mode 鈕圓遮罩、mode3 膠囊兩半拼回膠囊）：盒在自己的形狀裡滑出、
// 不撞 panel 的直邊（user 2026-10-01）。先全部量完再包（讀寫分離）；marginLeft（mode3 colorpicker 的負 margin）
// 搬到遮罩、盒本身歸 0。包進遮罩後盒也脫離 `.control-panel > *` 的 transform transition（不跟 GSAP 每幀打架）
function wrapInShapeMasks(boxes) {
  // 盒的微傾（--ctl-rot，見 tiltControlBoxes）借給遮罩：遮罩＝盒自己的形狀＋角度＋旋轉中心（斜邊不被直邊切），
  // 盒在裡面轉回 0、沿斜軸滑。先讀角度，再歸零量未旋轉的框（旋轉中量 rect＝外接框、偏大）
  const rots = boxes.map(el => getComputedStyle(el).rotate);
  // 量之前讓進行中的 transition 跳終值：mode3 SPA 進頁時膠囊寬還在長（class 晚一幀才套），
  // 量到半途＝遮罩比膠囊窄、進場時右端被切（headless 實測 199 vs 228）。恢復後值沒變＝不會重播
  boxes.forEach(el => { el.style.transition = 'none'; el.style.rotate = '0deg'; });
  const shapes = boxes.map((el, i) => {
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    return { r, w: r.width, h: r.height, radius: cs.borderRadius, ml: cs.marginLeft, rot: rots[i], origin: cs.transformOrigin };
  });
  boxes.forEach(el => { el.style.transition = ''; });
  // mode3 色環盒＝疊在膠囊右半的透明層、跟膠囊同一 unit 同向同距離動（controlBarMotion）：它的遮罩換成「整條膠囊」
  // （clip-path 負 inset 外擴到膠囊左緣＋膠囊圓角；同角度、同旋轉中心＝跟膠囊遮罩疊合）。只用自己 108 寬的遮罩＝
  // 左右向時色環滑到膠囊中段就被切掉、看起來斷成兩塊（user 2026-11-21 全站四向後才會遇到；上下向兩者等高無差）
  const capIdx = boxes.findIndex(el => el.id === 'colormode-box');
  const pickIdx = boxes.findIndex(el => el.id === 'colorpicker-box');
  const capClip = (capIdx >= 0 && pickIdx >= 0) ? (() => {
    const c = shapes[capIdx].r, p = shapes[pickIdx].r;
    return `inset(${c.top - p.top}px ${p.right - c.right}px ${p.bottom - c.bottom}px ${c.left - p.left}px round ${shapes[capIdx].radius})`;
  })() : '';
  return boxes.map((box, i) => {
    const s = shapes[i];
    const mask = document.createElement('div');
    const clip = i === pickIdx && capClip ? `overflow:visible;clip-path:${capClip};` : `overflow:clip;border-radius:${s.radius};`;
    mask.style.cssText = `width:${s.w}px;height:${s.h}px;flex-shrink:0;${clip}margin-left:${s.ml};rotate:${s.rot};transform-origin:${s.origin};`;
    box.parentElement.insertBefore(mask, box);
    mask.appendChild(box);
    box.style.marginLeft = '0';
    return mask;
  });
}

// 三塊 control box 隨機微傾（user 2026-10-21「稍微加一點、不需要太多」＝說明卡同款 ±0.5–1.5°），每次進頁抽。
// mode3 色環盒疊在膠囊右半＝同一塊：沿用膠囊的角度、繞膠囊中心轉（transform-origin 在 create.css）
function tiltControlBoxes() {
  let capsuleRot = '';
  document.querySelectorAll('.control-panel > .control-box').forEach(box => {
    const deg = box.id === 'colorpicker-box' && capsuleRot ? capsuleRot : `${randomCardTilt()}deg`;
    if (box.id === 'colormode-box') capsuleRot = deg;
    /** @type {HTMLElement} */ (box).style.setProperty('--ctl-rot', deg);
  });
}

// 點盒的大 icon 鈕＝那塊重抽微傾角（user 2026-10-26；跟上次差 ≥1°）：mode／custom／▶❚❚／下載；
// 小 icon（shuffle／reset／色環 play）、slider、角度數字、色環本體不算。整盒可點的 mode／下載盒點哪都算；
// mode3 膠囊兩半＝同一塊、同角一起換
function bindControlBoxReroll() {
  const panel = document.querySelector('.control-panel');
  if (!panel || typeof gsap === 'undefined') return;
  panel.addEventListener('click', (e) => {
    const t = /** @type {Element} */ (e.target);
    const box = /** @type {HTMLElement | null} */ (t.closest('.control-box'));
    if (!box || box.classList.contains('disabled')) return;
    const btn = /** @type {HTMLButtonElement | null} */ (t.closest('button'));
    if (btn ? btn.disabled || !btn.matches('.custom-button, #save-button') : !box.matches('#colormode-box, #save-box')) return;
    const targets = box.matches('#colormode-box, #colorpicker-box')
      ? panel.querySelectorAll('#colormode-box, #colorpicker-box') : [box];
    const deg = SCCDHelpers.rerollAngle(randomCardTilt, box.style.getPropertyValue('--ctl-rot'));
    gsap.to(targets, { '--ctl-rot': `${deg}deg`, duration: DUR.fast, ease: EASE.enterSoft, overwrite: 'auto' });
  });
}

// 每個 unit 四向隨機、每次進退場重抽（user 2026-11-21 全站四向；原本只上下、相鄰交替）；±110 overshoot（sub-pixel 殘影防護）。
// mode3：colormode-box＋右側延伸的 colorpicker-box(wheel) 視覺上是一整塊＝同一 unit：同方向、同時動（user 2026-06-24）。
// 同 unit 的位移用 px、取 unit 最大的那邊（膠囊比色環盒寬）：各用自己寬的 xPercent＝左右向時兩塊跑不同距離、拉開。
// 非 mode3（colorpicker 不在 boxes）＝不分組。offsetWidth/Height＝未旋轉的版面尺寸（盒的傾角在遮罩上）
function controlBarMotion(boxes) {
  const pickerIdx = boxes.findIndex(el => el.id === 'colorpicker-box');
  const grouped = pickerIdx > 0;   // colorpicker 顯示且前面有 colormode-box（DOM 緊鄰）
  const unitIndex = (i) => (grouped && i >= pickerIdx ? i - 1 : i);
  const nUnits = grouped ? boxes.length - 1 : boxes.length;
  const dirs = Array.from({ length: nUnits }, () => revealHidden());
  const unitW = new Array(nUnits).fill(0), unitH = new Array(nUnits).fill(0);
  boxes.forEach((el, i) => {
    const u = unitIndex(i);
    unitW[u] = Math.max(unitW[u], el.offsetWidth);
    unitH[u] = Math.max(unitH[u], el.offsetHeight);
  });
  const off = boxes.map((_, i) => {
    const u = unitIndex(i);
    return { x: +(dirs[u].xPercent / 100 * unitW[u]).toFixed(2), y: +(dirs[u].yPercent / 100 * unitH[u]).toFixed(2) };
  });
  return { off, delay: (i) => unitIndex(i) * 0.05 };
}

// 桌面 control bar 進場＝退場的反向（user 2026-10-21「不是用 fade」）：各盒在自身形狀遮罩內滑進（四向）。
// mode3 進來＝色環跟膠囊同一 unit 進、不另播色環 reveal（onDone 前 ui-state.js 的 controlBarRevealed＝false 擋掉）。
// 完成後拆遮罩（常駐會擋 mode3 膠囊長寬 transition）；離頁退場遇到進行中＝cancel 直接收尾再退
let cancelControlBarEntrance = null;
function playControlBarEntrance(onDone, mobile = false) {
  if (!mobile) tiltControlBoxes();
  const boxes = mobile ? mobileControlBoxes() : desktopControlBoxes();
  if (typeof gsap === 'undefined' || prefersReducedMotion() || !boxes.length) { onDone?.(); return; }
  const masks = wrapInShapeMasks(boxes);
  const { off, delay } = controlBarMotion(boxes);
  gsap.set(boxes, { x: (i) => off[i].x, y: (i) => off[i].y });
  const finish = () => {
    cancelControlBarEntrance = null;
    masks.forEach(mask => {
      const box = /** @type {HTMLElement | null} */ (mask.firstElementChild);
      if (box && mask.parentElement) { box.style.marginLeft = ''; box.style.rotate = ''; mask.parentElement.insertBefore(box, mask); }
      mask.remove();
    });
    gsap.set(boxes, { clearProps: 'transform' });
    onDone?.();
  };
  // 時長＝全站速度規則（motion.js durFor；user 2026-12-12「create 的進場也同步一下，現在有點快」，原固定 DUR.medium）：
  // 每盒照自己那個 unit 要滑的距離算（off＝unit 邊長的 110%）；同 unit 的兩塊距離相同＝時長相同、照樣一起動
  const dur = (/** @type {number} */ i) => durFor(Math.hypot(off[i].x, off[i].y) / 1.1, !!off[i].x);
  const tween = gsap.to(boxes, { x: 0, y: 0, duration: dur, ease: EASE.enter, stagger: delay, onComplete: finish });
  cancelControlBarEntrance = () => { tween.kill(); finish(); };
}

// 中央 logo（畫布）進場＝clip-reveal（user 2026-11-05，取代 opacity 淡入；手機同日比照）：遮罩＝logo 實際繪圖範圍
// （同退場 measureLayoutItemBbox），畫布從四向隨機一邊滑進、位移＝遮罩邊長 110%。
// draw() 第一幀就把容器 opacity 寫 1 → 先 inset(50%) 全裁掉；placeholder SVG 非同步載入＝等畫出東西才量，逾時就用整個容器當遮罩
let cancelLogoEntrance = null;
function playLogoEntrance(mobile = false) {
  const box = document.getElementById(mobile ? 'canvas-container' : 'desktop-canvas-container');
  if (!box || typeof gsap === 'undefined' || prefersReducedMotion()) return;
  box.style.clipPath = 'inset(50%)';
  let frames = 0, raf = 0;
  /** @type {Animation | null} */ let anim = null;
  const finish = () => {
    cancelAnimationFrame(raf);
    if (anim) { anim.onfinish = null; anim.cancel(); anim = null; }   // cancel＝位移效果拿掉、畫布回定位
    box.style.clipPath = '';
    cancelLogoEntrance = null;
  };
  cancelLogoEntrance = finish;
  const start = () => {
    const cv = box.querySelector('canvas');
    const bb = cv ? measureLayoutItemBbox(box) : null;
    if (!bb && ++frames < 90) { raf = requestAnimationFrame(start); return; }
    if (!cv) { finish(); return; }
    const W = box.offsetWidth, H = box.offsetHeight, PAD = 8;   // PAD：三層 placeholder 一直在轉，bbox 外留點餘裕免切角
    const r = bb || { top: 0, left: 0, width: W, height: H };
    box.style.clipPath = `inset(${r.top - PAD}px ${W - r.left - r.width - PAD}px ${H - r.top - r.height - PAD}px ${r.left - PAD}px)`;
    const { xPercent, yPercent } = revealHidden();
    const dx = xPercent / 100 * (r.width + 2 * PAD), dy = yPercent / 100 * (r.height + 2 * PAD);
    // 走 WAAPI（合成器）不走 GSAP：進頁這一刻 p5 在初始化＋每格重畫，GSAP 靠主執行緒＝起跑那 30～60ms 常被吃掉，
    // power3.out 最快的就是開頭＝第一格畫出來已經進來三成、看起來比 0.6s 快很多（user 2026-12-12「蠻快的，有 0.6s 嗎」；
    // 逐幀量：九成 0.19s 就到，理論值 0.26s）。曲線＝library COVER_EASE 同一組（≈ EASE.enter）。動 translate 不動 transform＝不蓋掉畫布既有的 transform
    anim = cv.animate([{ translate: `${dx.toFixed(2)}px ${dy.toFixed(2)}px` }, { translate: '0px 0px' }],
      { duration: durFor(xPercent ? r.width + 2 * PAD : r.height + 2 * PAD, !!xPercent) * 1000, easing: 'cubic-bezier(0.165, 0.84, 0.44, 1)', fill: 'backwards' });
    anim.onfinish = finish;
  };
  raf = requestAnimationFrame(start);
}

// 載入順序不能改，後面檔案依賴前面定義的 global var/function
const SCRIPTS = [
  `${ASSET_BASE}/p5.min.js`,
  `${ASSET_BASE}/js/variables.js`,
  `${ASSET_BASE}/js/utils.js`,
  `${ASSET_BASE}/js/mobile.js`,
  `${ASSET_BASE}/js/color-picker.js`,
  `${ASSET_BASE}/js/easter-eggs.js`,
  `${ASSET_BASE}/js/save-download.js`,
  `${ASSET_BASE}/js/draw-logo.js`,
  `${ASSET_BASE}/js/input-handling.js`,
  `${ASSET_BASE}/js/ui-state.js`,
  `${ASSET_BASE}/sketch.js`,
];

let scriptsLoaded = false;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    // 已存在同 src 的 <script>：跳過 append（重複 append 也會被 browser 跳過 execute，但保險起見）
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.async = false; // 保持插入順序執行
    s.onload = () => resolve();
    s.onerror = (e) => reject(new Error(`Failed to load ${src}: ${e?.message || e}`));
    document.head.appendChild(s);
  });
}

async function loadAllScripts() {
  if (scriptsLoaded) return;
  // 一次全部插入＝並行下載；async=false 保證照插入順序執行。原本逐支 await＝11 支排隊一支一支抓（p5 ~1MB 在最前面），
  // 慢網路／iPad 上內容要等 logo 打字跑完才出現（user 2026-11-11）
  await Promise.all(SCRIPTS.map(loadScript));
  scriptsLoaded = true;
}

/**
 * /create 退場動畫：router 在切頁前 await，destinationRoute 由 runPageExit 傳入
 *
 * 三種狀態（依 #header-logo 內是否還有 svg = Lottie 是否活著 + 可見 SCCD 字母數決定）：
 *
 * State A — Lottie 已 destroy，**至少 1 letter 可見**：
 *   1. SCCD reverse typewriter（backspace）— 完整 4 letter 走 cursor D→C→C→S 刪；1-3 letter 從右 stagger fade
 *      ⚠️ 不能改 clip-reveal 整段滑掉（user 否決過：「sccd 是要逐個刪除」）
 *   2. snap #header-logo 尺寸到下一頁應有大小（不動畫）
 *   3. #header-logo opacity:0 → 下一頁 switchHeaderLogo 偵測 needsReveal 跑 clip-path 左→右 reveal
 *
 * State B — Lottie 還在 #header-logo（typewriter 還沒跑到 destroy 步驟就被 kill）：
 *   1. 不 backspace（沒 SCCD 可刪）、不 snap、不設 opacity:0
 *   2. 只 fade cursor
 *   3. → 下一頁 updateNavActive 對 Lottie 平滑 fromTo resize（180/100）+ switchHeaderLogo 走 skip path
 *   4. user 看到 logo 不 fade 不 reveal，平順 resize 帶過去
 *
 * State C — Lottie 已 destroy 但 **SCCD 一個都還沒顯示**（cursor 在跳左 / blink 階段的窄窗口）：
 *   1. 不 backspace（沒可刪的字，刪不存在的視覺很怪）
 *   2. 只 fade cursors
 *   3. snap + opacity:0 仍要做（Lottie 不在了，下一頁要載新 Lottie + reveal）
 *   4. → user 看到 logo 直接走下一頁 reveal，不過 backspace 動畫
 *
 * ⚠️ 狀態判斷不能用 `sccdPaths.length === 4`：typewriter init 就建好 4 個 opacity:0 paths，
 *    length 永遠 4。要看 `visibleSccdCount = paths.filter(opacity > 0.5)` 才區分 A vs C
 *
 * Layout items（三 state 都跑）：logo / 輸入框 / control bar 全部走 clip-reveal pattern：
 *   各自的遮罩（兩軸都裁）內滑出 ±110 overshoot，方向四向隨機、每次退場重抽（user 2026-11-21；原本只上下、相鄰交替）
 *   layoutItems stagger 0.1s（大元素慢）、controlBarItems stagger 0.05s 接近同時
 *
 * 全段約 0.9s。必須先 killGenerateLogoTimeline 切斷 typewriter，否則 .set 跟退場 anim 競爭。
 *
 * Memory 重點：
 *   - feedback_exit_anim_must_mirror_entry_pattern：SCCD typewriter entry → backspace exit
 *   - feedback_exit_anim_must_branch_on_entity_state：依 entity 狀態分支，不假設動畫完成
 *   - feedback_skip_if_intact_must_still_recover_caller_state：switchHeaderLogo skip path 已加 opacity recovery
 *   - feedback_clip_reveal_hidden_overshoot_to_110：yPercent 110 over-shoot 防 sub-pixel 殘影
 *   - feedback_clip_reveal_parent_overflow_alternative：flex child 不能 wrap 時用 parent overflowY:clip 替代
 */
function playCreateExitAnimation(destinationRoute) {
  if (typeof gsap === 'undefined') return Promise.resolve();

  // 同 generate-app/js/utils.js checkMobileMode（原本寫 max-width:768＝寬 >768 的直放平板抓桌面元素、全是 display:none → 沒有退場，user 2026-11-11）
  const isMobile = window.matchMedia('(max-width: 767px), (orientation: portrait) and (min-width: 768px), (orientation: landscape) and (max-height: 500px), (max-width: 1023px) and (min-aspect-ratio: 4/3) and (pointer: coarse)').matches;
  const destPage = destinationRoute?.page;
  // library / atlas 用小 logo；其他頁（含 alumni / about / index）皆大 logo（--logo-sm／--logo-lg）
  const isSmallDestLogo = destPage === 'library' || destPage === 'atlas';
  // Same-page reentry（/create 點 header CREATE!）：page exit 內 content 元素正常退場，
  // 但 header logo (SCCD typewriter) **完全不動**——user 2026-05-31 拍板「邏輯跟其他頁切到同頁
  // 旋轉 logo 不重做一樣，only header 不受影響、內容該退就退」
  const isSamePageReentry = destPage === 'generate';

  // Same-page reentry 不 kill timeline、不動 SCCD/cursor/logo size/opacity；
  // 但 triggerGenerateLogo 開頭也會偵測 same-page skip 重播，所以前頁殘留 typewriter 完整保留
  if (!isSamePageReentry && typeof killGenerateLogoTimeline === 'function') killGenerateLogoTimeline();

  // ── 偵測 logo 當前狀態 ──
  //   State A：typewriter 已跑到 Lottie destroy 步驟（SCCD letters 顯示，Lottie 不在 #header-logo 內）
  //   State B：Lottie 還在（typewriter 沒跑或被 kill 在 destroy 之前）
  const headerLogo = document.getElementById('header-logo');
  const lottieStillAlive = !!headerLogo?.querySelector('svg');

  // ── SCCD letters + cursor refs（typewriter entry 把 path/cursor 掛在 logo.parentNode）──
  const sccdPaths = Array.from(document.querySelectorAll('#gen-logo-svg path'));
  const typewriterCursor = document.querySelector('[data-gen-cursor][data-gen-cursor-role="typewriter"]');
  const indicatorCursor = document.querySelector('[data-gen-cursor][data-gen-cursor-role="indicator"]');
  const allCursors = Array.from(document.querySelectorAll('[data-gen-cursor]'));

  // ── State A only：snap header-logo 尺寸 + 之後設 opacity:0 觸發下一頁 reveal ──
  //   State B (Lottie 還在) 不 snap、不 opacity:0：讓下一頁的 updateNavActive 跑 fromTo 平滑 resize，
  //   switchHeaderLogo 走 skip path（dataset.logoType 相符 + svg 在）+ needsReveal=false → 不跑 reveal
  //   Same-page reentry 完全不碰 headerLogo（user 期望 header 完全靜止）
  if (!isSamePageReentry && !lottieStillAlive && headerLogo && !isMobile) {
    const { logoLg, logoSm } = SCCDHelpers.headerGeom();
    const targetLogoSize = isSmallDestLogo ? logoSm : logoLg;
    gsap.set(headerLogo, { width: targetLogoSize, height: targetLogoSize });
  }

  // ── Layout items 分兩組，全部走 clip-reveal pattern（與 hero title 同形）：
  //   layoutItems = logo + 輸入框，較大元素 → stagger 0.1s 依序收
  //     mask 用 setupClipReveal **per-item wrapper**（wrapper 自動貼合元素實際寬高）
  //     好處：mask 邊界 = 元素 bbox，±110 一定剪乾淨；不會像 parent overflow:clip
  //     那樣讓元素在 parent 多餘空間裡「飄出去後才被剪」
  //   controlBarItems = control bar 拆成獨立元素，小幅 stagger 0.05s 視覺上接近同時收起
  //     mask＝每盒自己的形狀（wrapInShapeMasks，同進場）
  let layoutItems, controlBarItems;
  /** @type {{ w: number, h: number }[]} */
  let layoutWins = [];
  // 進場還在跑（盒還包在進場遮罩裡、logo 還在滑）＝先收尾拆遮罩再量
  cancelControlBarEntrance?.();
  cancelLogoEntrance?.();
  // 手機跟桌面同一套（user 2026-11-16）：包的是畫布盒本身、不是 .mobile-logo-container——包外層容器＝容器尺寸變、
  // mobile.js 的 ResizeObserver 把 canvas 等比縮（退場時看到 logo 縮小）
  if (isMobile) {
    layoutItems = [
      document.getElementById('canvas-container'),       // 繪製的 logo
      document.querySelector('.mobile-input-area'),      // 輸入框
    ];
    controlBarItems = mobileControlBoxes();
  } else {
    layoutItems = [
      document.querySelector('.input-container'),          // 輸入框
      document.querySelector('#desktop-canvas-container'), // 繪製的 logo
    ];
    // control-panel 內 .control-box，filter 掉非 wireframe mode 隱藏的 #colorpicker-box
    controlBarItems = desktopControlBoxes();
  }
  layoutItems = layoutItems.filter(Boolean);

  // layoutItems 每個 wrap 成 overflow:clip 容器（reuse hero title pattern helper）
  // 接著把 wrapper 的可視區用 clip-path:inset() 從 container 範圍縮到「實際內容 bbox」：
  //   textarea → mirror div 量真實 wrap 後文字 bbox
  //   canvas   → pixel scan 量真實繪圖 bbox
  // 換算成相對 wrapper 的 inset(top right bottom left) 後設在 wrapper 上（wrapper 不動，
  // 元素位移時內容會滑出這個 clip window → 看起來像「內容剛好被剪在自己邊界」）
  // 量不到（canvas 還沒畫好 / textarea 空字串）就 fallback wrapper 原本大小（= container bbox）
  if (layoutItems.length > 0) {
    // ⚠️ 先量 item 在 wrap 之前的實際 layout 尺寸（flex item / explicit width 等都已 resolve）
    //    setupClipReveal 內部建 wrapper 時 wrapper 預設 display:block 沒 explicit width/height，
    //    成為新的 flex item 後預設 fit-content 寬度 → textarea (width:100%) 會被擠窄
    //    寬度變窄會讓 textarea placeholder/文字 re-wrap 視覺跳動（user 2026-05-31 反饋手機桌面都有）
    //    解法：wrap 後對 wrapper 直接 set width/height 為 item 原 bbox，鎖住尺寸不變
    const preWrapSizes = layoutItems.map(item => {
      const r = item.getBoundingClientRect();
      return { w: r.width, h: r.height, m: getComputedStyle(item).margin };
    });
    // fourWay：wrapper 兩軸都裁（左右向退場；手機輸入框／量不到 bbox 的不另掛 inset，靠這個裁 x）
    setupClipReveal(layoutItems, { hide: false, fourWay: true });
    // 退場位移＝可見窗（有裁到繪圖／文字範圍就是那塊，否則整個 item）的 110%：用 item 自己的 x/yPercent＝畫布比 logo 大很多、
    // 滑一點點就出窗（左右向尤其明顯），不像在自己框內滑出（同進場 playLogoEntrance 用繪圖範圍算位移）
    layoutWins = preWrapSizes.map(s => ({ w: s.w, h: s.h }));
    layoutItems.forEach((item, i) => {
      const wrapper = /** @type {HTMLElement | null} */ (item.parentElement);
      if (!wrapper || !wrapper.classList.contains('clip-reveal-wrapper')) return;
      // 鎖 wrapper 尺寸 = 原 item bbox，避免 wrap 後 collapse 造成 child 寬度跳動
      const preSize = preWrapSizes[i];
      if (preSize && preSize.w > 0 && preSize.h > 0) {
        wrapper.style.width = `${preSize.w}px`;
        wrapper.style.height = `${preSize.h}px`;
        wrapper.style.flexShrink = '0';
      }
      // margin 搬到 wrapper：手機開 custom 時輸入區 margin-top −16（抵 flex gap），留在 wrapper 裡＝版面多出 16、
      // logo 容器被擠矮 → canvas 跟著縮（user 2026-11-16「canvas 有縮小的動畫」）
      if (preSize) { wrapper.style.margin = preSize.m; /** @type {HTMLElement} */ (item).style.margin = '0'; }
      // 手機輸入框跳過 measureLayoutItemBbox 精準裁剪：mirror div 用 pre-wrap + word-wrap:break-word 量出來會 wrap 成多行，
      // 但實際 textarea 在手機渲染 placeholder「TYPE AND ENTER」是單行（textarea 行為跟 mirror 不一致），
      // bbox.width 算錯導致 clip-path 把 placeholder 右半截斷（user 2026-05-31 反饋）；.mobile-input-area 緊貼內容、整個 wrapper 當 clip 區即可。
      // 畫布照桌面裁到繪圖範圍
      if (isMobile && item.querySelector('textarea')) return;
      const bbox = measureLayoutItemBbox(/** @type {HTMLElement} */ (item));
      if (!bbox) return;
      const ww = wrapper.offsetWidth, wh = wrapper.offsetHeight;
      const top = Math.max(0, bbox.top);
      const left = Math.max(0, bbox.left);
      const right = Math.max(0, ww - bbox.left - bbox.width);
      const bottom = Math.max(0, wh - bbox.top - bbox.height);
      wrapper.style.clipPath = `inset(${top}px ${right}px ${bottom}px ${left}px)`;
      layoutWins[i] = { w: Math.max(1, ww - left - right), h: Math.max(1, wh - top - bottom) };
    });
  }

  // controlBar mask＝每個盒自己的形狀（wrapInShapeMasks，手機同進場）。SPA 隨即 innerHTML 替換 → 不需 restore
  if (controlBarItems.length > 0) wrapInShapeMasks(controlBarItems);

  // 防退場 anim 期間 user 還能點 control panel 觸發 sketch.js handler
  const createApp = document.getElementById('create-app');
  if (createApp) createApp.style.pointerEvents = 'none';

  return new Promise((resolve) => {
    let resolved = false;
    const done = () => {
      if (resolved) return;
      resolved = true;
      resolve();
    };
    const safety = setTimeout(done, 1400);

    const tl = gsap.timeline({ onComplete: () => { clearTimeout(safety); done(); } });

    // Header mode-btn show 動畫：離開 /create 時並行 control-bar 退場跑（user 2026-05-31 拍板）
    //   舊註解擔心「user 視線在主內容退場時 mode-btn show 跑完看起來像 flash」— 實測反饋是
    //   user 期望 mode-btn 撐開把 CREATE! 往左推的視覺，要跟「進 /create 時 mode-btn 縮回 + bars 往右補位」
    //   的對稱反向動作對齊。並行在 exit 階段才能讓 user 在 /create 退場過渡中看到推動，
    //   進新頁時 mode-btn 已就位。flag set 給 updateToggleBtnVisualState 跳過 fire 避免重播。
    // Same-page reentry (/create → /create) 跳過（mode-btn 維持 hide 狀態）
    //   2026-10-01 改走 header.js 同一支 show（遮罩平移 clip-reveal），原本這裡寫死的 width/marginLeft 已過時（放完會跳位）
    if (!isSamePageReentry) {
      window.__sccdModeBtnShowInExit = true;
      animateHeaderModeBtnShow();
    }

    // 1a. controlBarItems（control bar 拆元素）clip-reveal 退場（與 hero title 同形）：
    //    各 unit 四向隨機（每次退場重抽）滑出 ±110 overshoot，各盒自己的形狀遮罩
    //    先退場：stagger 0.05s（接近同時）、dur 0.55s → 最後一個約 0.65s 結束
    if (controlBarItems.length > 0) {
      // mode3 mode 鈕＋色環＝同一 unit（controlBarMotion）；同 unit 同方向同距離、同 delay → 同時起步
      const { off, delay } = controlBarMotion(controlBarItems);
      tl.fromTo(controlBarItems,
        { x: 0, y: 0 },
        {
          x: i => off[i].x,
          y: i => off[i].y,
          duration: DUR.medium,
          ease: EASE.exit,
          stagger: delay,
          overwrite: 'auto',
        },
        0
      );
    }

    // 1b. layoutItems（logo + 輸入框）clip-reveal 退場：每塊四向隨機（每次退場重抽），位移＝可見窗 110%（layoutWins）
    //    後退場：距 controlBar start 0.2s（control bar 才剛起步、視覺上接著進來）、stagger 0.1s
    //    總結束時間：0.2 + 0.1 + 0.55 ≈ 0.85s
    if (layoutItems.length > 0) {
      const layoutOff = layoutItems.map((_, i) => {
        const d = revealHidden(), win = layoutWins[i] || { w: 0, h: 0 };
        return { x: +(d.xPercent / 100 * win.w).toFixed(2), y: +(d.yPercent / 100 * win.h).toFixed(2) };
      });
      tl.fromTo(layoutItems,
        { x: 0, y: 0 },
        {
          x: i => layoutOff[i].x,
          y: i => layoutOff[i].y,
          duration: DUR.medium,
          ease: EASE.exit,
          stagger: 0.1,
          overwrite: 'auto',
        },
        0.2
      );
    }

    // 1c. 矮橫向轉向提示（overlay 顯示中才有；fixed 元素判顯示用 getClientRects）：字卡跟 control bar 同拍退場、每張四向重抽
    const hintOverlay = document.getElementById('landscape-overlay');
    if (hintOverlay && hintOverlay.getClientRects().length > 0) {
      const parts = landscapeHintParts();
      const dirs = parts.map(() => revealHidden());
      tl.to(parts, { xPercent: i => dirs[i].xPercent, yPercent: i => dirs[i].yPercent,
        duration: DUR.medium, ease: EASE.exit, stagger: 0.05, overwrite: 'auto' }, 0);
    }

    // Same-page reentry：content 退場跑完就結束，不動任何 header 相關元素
    //   header 上 SCCD typewriter + cursor 整套靜止保留，triggerGenerateLogo 開頭會偵測 skip 重播
    //   user 看到：control bar + input + logo canvas 退場 → 新內容 init 進場，header SCCD 自始至終不動
    if (isSamePageReentry) {
      return;
    }

    // 2. Lottie 還在的 State B：只 fade 掉 cursor（沒 SCCD 可刪），不動 headerLogo
    //    讓下一頁的 updateNavActive 對 Lottie 直接 resize（180/100）+ switchHeaderLogo 走 skip path
    if (lottieStillAlive) {
      if (allCursors.length > 0) {
        tl.to(allCursors, { opacity: 0, duration: 0.15, overwrite: 'auto' }, 0);
      }
      return; // State B 結束：不 backspace、不 opacity:0
    }

    // ── 以下為 State A/C（Lottie 已被 typewriter destroy）──
    //   sccdPaths.length === 4 在 typewriter init 就成立（paths 都 opacity:0 預建），
    //   要看「可見」字母數而非 length 才能分 State A（≥1 letter 顯示）vs State C（全沒顯示）
    const visibleSccdCount = sccdPaths.filter(
      p => parseFloat(/** @type {HTMLElement} */ (p).style.opacity || '1') > 0.5
    ).length;

    // 3. Indicator cursor 快速 fade（typewriter 完成後 cursor.visibility:hidden，保險）
    if (indicatorCursor) {
      tl.to(indicatorCursor, { opacity: 0, duration: 0.15, overwrite: 'auto' }, 0);
    }

    // 4. SCCD backspace 分三狀況：
    if (visibleSccdCount === 0) {
      // State C：Lottie 已 destroy 但 SCCD 還沒任何字母顯示（cursor 在跳左 / blink 階段）
      //   沒可刪的字 → 跳過 backspace，只 fade cursors。下一頁靠 opacity:0 trigger reveal 即可
      if (allCursors.length > 0) {
        tl.to(allCursors, { opacity: 0, duration: 0.15, overwrite: 'auto' }, 0);
      }
    } else if (visibleSccdCount === 4 && typewriterCursor) {
      // State A full：完整 SCCD 顯示 → cursor 跳到最右、D→C→C→S 反向刪
      const { LETTER_X, SCALE, GAP } = GEN_LOGO_LAYOUT;
      const START_T = 0.1;
      const PER = 0.08;

      tl.set(typewriterCursor, {
        left: LETTER_X[3] * SCALE + GAP,
        opacity: 1,
        visibility: 'visible',
      }, START_T);

      [3, 2, 1, 0].forEach((idx, step) => {
        const tStep = START_T + step * PER;
        tl.set(typewriterCursor, { left: LETTER_X[idx] * SCALE + GAP }, tStep);
        tl.set(sccdPaths[idx], { opacity: 0 }, tStep + PER * 0.4);
      });

      const tEnd = START_T + 4 * PER;
      tl.set(typewriterCursor, { left: -GAP }, tEnd);
      tl.to(typewriterCursor, { opacity: 0, duration: 0.12, ease: EASE.enterSoft }, tEnd);
    } else {
      // State A partial：1-3 個 letter 顯示 → 從右 stagger fade（只 fade 真的顯示的）
      const visiblePaths = sccdPaths.filter(
        p => parseFloat(/** @type {HTMLElement} */ (p).style.opacity || '1') > 0.5
      );
      tl.to(visiblePaths, {
        opacity: 0,
        duration: DUR.fast,
        stagger: { each: 0.06, from: 'end' },
        overwrite: 'auto',
      }, 0.1);
      if (allCursors.length > 0) {
        tl.to(allCursors, { opacity: 0, duration: 0.15 }, 0);
      }
    }

    // 5. #header-logo opacity:0 → 下一頁 switchHeaderLogo 偵測 opacity<0.5 跑 clip-path 左→右 reveal
    //    State A/C only：Lottie 不在了，下一頁需要載新 Lottie + reveal 動畫；State B 跳出已 early return
    if (headerLogo) {
      tl.to(headerLogo, { opacity: 0, duration: 0.15, ease: EASE.enterSoft }, 0.55);
    }
  });
}

function applyModeClass() {
  // SPA 切頁時 pages/create.html 內的 inline first-paint script 不會跑（router 用 innerHTML
  // 替換，<script> 不執行），需在這裡補設 #create-app 的 mode class，避免無 class 渲染白底
  // 再被 sketch.js setup() 切到目標 mode 造成閃爍
  const el = document.getElementById('create-app');
  if (!el) return;
  const clsMap = { standard: 'standard-mode', inverse: 'inverse-mode', color: 'wireframe-mode' };
  el.className = clsMap[getStoredMode()] || 'standard-mode';
}

export async function initCreatePage() {
  // ⚠️ Stale-init guard：initCreatePage 是 async，user 在 loadAllScripts await 期間切走，
  // 此函數 resume 時 #create-app DOM 已被 router 換掉。若繼續呼叫 window.initCreateApp()：
  //   - p5 setup() select 不到 #desktop-canvas-container → 拋錯 / 卡半成品
  //   - zombie p5 instance 跑 draw loop 在錯的 DOM 上、註冊 window listeners、不會被下一頁 cleanup
  //   - 副作用：scrollbar 卡 / body.overflow-hidden 失序 / 下一頁 router state 亂
  // 兩道防線：
  //   1. scripts 已 cached 時走 sync path，**完全沒 await**，user 沒機會切走
  //   2. scripts 還沒 cached 走 await path，resume 後檢查 #create-app 是否還在 DOM
  applyModeClass();
  registerPageExit(playCreateExitAnimation);
  bindControlBoxReroll();

  // Fast path：scripts 已載過 → sync init，user 沒微任務縫切走
  if (scriptsLoaded) {
    runCreateApp();
    return;
  }

  // Slow path（首次載入）：await scripts + DOM 還在才 init
  try {
    await loadAllScripts();
  } catch (err) {
    console.error('[create-app] script load failed:', err);
    return;
  }
  if (!document.getElementById('create-app')) {
    console.warn('[create-app] aborted: #create-app no longer in DOM (user navigated away during init)');
    return;
  }
  runCreateApp();
}

function runCreateApp() {
  if (typeof window.initCreateApp === 'function') {
    window.initCreateApp();
  } else {
    console.error('[create-app] window.initCreateApp not defined after scripts loaded');
  }
}

export function cleanupCreatePage() {
  cancelControlBarEntrance = null;   // DOM 隨換頁整個換掉，不用收尾
  cancelLogoEntrance?.();            // 停掉還在等第一幀的 rAF（tween 目標隨 DOM 換掉）
  if (typeof window.cleanupCreateApp === 'function') {
    window.cleanupCreateApp();
  }
}

// ============================================================
// Content bbox 量測 helpers — 退場動畫對 layoutItems wrapper 套 clip-path:inset() 用
//   textarea → 量真實打的字 bbox（含 auto-wrap）
//   canvas    → pixel scan 找非背景區域 bbox
// 不是「container 整個 box」，這樣位移動畫剛好把實際內容剪在自己邊界
// ============================================================

// 量 textarea 真實打的字 bbox（含 auto-wrap）
//   - 建 hidden mirror div：同步 textarea 的 font / line-height / max-width / white-space 規則
//   - inline-block 讓 mirror 自己 shrink-to-fit width，但 max-width 限制觸發 wrap
//   - offsetWidth = 真實最寬行寬；offsetHeight = wrap 後總高度
//   - 不能只用 split('\n')：textarea 是 word-wrap:break-word + pre-wrap，
//     user 不按 enter 也會自動 wrap → value 無 \n 但視覺多行
function measureTextareaContent(ta) {
  const text = ta.value || ta.placeholder || '';
  if (!text) return null;
  const cs = getComputedStyle(ta);
  const padL = parseFloat(cs.paddingLeft) || 0;
  const padR = parseFloat(cs.paddingRight) || 0;
  const padT = parseFloat(cs.paddingTop) || 0;
  const contentW = ta.clientWidth - padL - padR;  // textarea content box 寬度
  const mirror = document.createElement('div');
  mirror.style.cssText = [
    'position:absolute', 'visibility:hidden', 'top:-9999px', 'left:-9999px',
    'display:inline-block',
    `max-width:${contentW}px`,
    `font-family:${cs.fontFamily}`,
    `font-size:${cs.fontSize}`,
    `font-weight:${cs.fontWeight}`,
    `line-height:${cs.lineHeight}`,
    `letter-spacing:${cs.letterSpacing}`,
    'white-space:pre-wrap',
    'word-wrap:break-word',
    'overflow-wrap:break-word',
  ].join(';');
  mirror.textContent = text;
  document.body.appendChild(mirror);
  const w = mirror.offsetWidth, h = mirror.offsetHeight;
  mirror.remove();
  return { top: padT, left: padL, width: w, height: h };
}

// 量 canvas 真實繪圖 bbox（pixel scan）
//   - 從 (0,0) 取 bg sample（RGBA 4 通道）；判定有內容：RGB 差距大於 TOL 或 alpha 差距大
//   - alpha 判定：p5 _p5.clear() 後 canvas 透明 → bg.a=0；只要繪過 1px 該位置 alpha 必 >0 → 抓 wireframe 細綫不會漏
//   - STEP=2 平衡效能 vs 1-2px 細綫漏 detect 風險
//   - 回傳 CSS px 座標
function measureCanvasContent(canvas) {
  const w = canvas.width, h = canvas.height;
  if (!w || !h) return null;
  let ctx;
  try { ctx = canvas.getContext('2d'); }
  catch (e) { return null; }
  if (!ctx) return null;
  let imgData;
  try { imgData = ctx.getImageData(0, 0, w, h); }
  catch (e) { console.warn('[create-app] canvas bbox getImageData failed (tainted?):', e); return null; }
  const d = imgData.data;
  const bgR = d[0], bgG = d[1], bgB = d[2], bgA = d[3];
  const TOL = 15, STEP = 2;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y += STEP) {
    for (let x = 0; x < w; x += STEP) {
      const i = (y * w + x) * 4;
      const dr = Math.abs(d[i] - bgR);
      const dg = Math.abs(d[i+1] - bgG);
      const db = Math.abs(d[i+2] - bgB);
      const da = Math.abs(d[i+3] - bgA);
      if (dr > TOL || dg > TOL || db > TOL || da > TOL) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  const rect = canvas.getBoundingClientRect();
  const ratioX = rect.width / w, ratioY = rect.height / h;
  return {
    top: minY * ratioY,
    left: minX * ratioX,
    width: (maxX - minX) * ratioX,
    height: (maxY - minY) * ratioY,
  };
}

// 統一入口：給定 layoutItem (.input-container / #desktop-canvas-container / mobile 對應)，
// 找內部 textarea 或 canvas，呼叫對應 measure，回傳「相對 layoutItem 自己 box」的 bbox
// 給退場動畫用（換算 wrapper clip-path inset）
function measureLayoutItemBbox(layoutItem) {
  const ta = layoutItem.querySelector('textarea');
  const cv = layoutItem.querySelector('canvas');
  const inner = ta || cv;
  if (!inner) return null;
  const bbox = ta
    ? measureTextareaContent(/** @type {HTMLTextAreaElement} */ (ta))
    : measureCanvasContent(/** @type {HTMLCanvasElement} */ (cv));
  if (!bbox) return null;
  const ir = inner.getBoundingClientRect();
  const cr = layoutItem.getBoundingClientRect();
  return {
    top: bbox.top + (ir.top - cr.top),
    left: bbox.left + (ir.left - cr.left),
    width: bbox.width,
    height: bbox.height,
  };
}

// ============================================================
// /Content bbox 量測 helpers
// ============================================================
