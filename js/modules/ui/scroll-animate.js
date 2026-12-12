import { DUR, EASE, MOTION, durFor, revealDur } from './motion.js';
import { prefersReducedMotion } from './reduce-motion.js';
/**
 * Scroll Animate Module
 * 通用卡片進場動畫，可搭配 ScrollTrigger 或直接執行
 */

/**
 * Clip reveal 模式：仿 hero title 進場（wrapper overflow:clip + yPercent 100→0）
 *
 * wrapper 用 overflow:clip 不用 hidden — hidden 會把 wrapper 變成 scroll container，
 * 讓內部 .list-header.active 等 position:sticky 元素失去原本的 sticky 範圍；clip 只剪裁不建立 scroll container
 */

// 為每個 element wrap 一個 overflow:clip 容器並 set yPercent:110 隱藏（±110＝多滑 10% 防遮罩邊 1px 殘線，同 revealHidden）
// idempotent（dataset.clipWrapped 守衛）；render 後立即呼叫，避免在 ScrollTrigger 觸發前先閃現
//
// hide=true（預設）：wrap + 設 yPercent:110（隱藏準備 reveal）
// hide=false：只 wrap 不動 yPercent — 適合「初次載入 HTML 已可見描述塊，但仍需 clip-wrapper 讓未來 exit 能正確剪裁」
//             場景。沒 wrapper 時 exit yPercent:100 會把元素推出自然 flow 看起來「掉出去」而非乾淨剪裁
// fourWay=true（user 2026-11-21 全站四向）：遮罩兩軸都裁、每顆各抽一個方向藏（revealHidden）；
//   已經被包過的（y-only 遮罩）補裁 x。旋轉 chip 的凸角會被裁到＝只給沒旋轉的文字塊／卡用
export function setupClipReveal(elements, { hide = true, fourWay = false } = {}) {
  if (typeof gsap === 'undefined') return [];
  const items = Array.from(elements);
  if (items.length === 0) return [];

  // ⚠️ 兩段式避免 layout thrash（見 memory reference_gsap_set_per_item_loop_reflow_thrash）：
  //   pass 1 只讀 getComputedStyle（父層 overflowY），pass 2 才 insertBefore/appendChild 動 DOM。
  //   舊版每個 el 讀一次 → 動一次 DOM，read/write 交錯 → 每次 getComputedStyle 都強制 flush 前面的 DOM 變更
  //   ＝ O(N) forced reflow，長清單初載塞主執行緒數秒、hero 進場卡頓（實測 setupAdmissionReveal 這段 ~3.6s）。
  //   分兩段後全部讀先做（單次 reflow）、全部寫再做（無交錯讀）。父層 overflowY 是靜態容器值，wrap 別的 row 不會改它 → 讀先做安全。
  // pass 1：讀。overflowY（非 overflow shorthand）：Chromium 對 Tailwind .overflow-hidden 返回 "hidden hidden"
  //   不等於 "hidden"，誤判會把 element 搬進新 div 破壞 nextElementSibling 關係。
  const toWrap = [];
  items.forEach(el => {
    if (el.dataset.clipWrapped) return;
    const parent = el.parentElement;
    if (parent) {
      const overflowY = getComputedStyle(parent).overflowY;
      if (overflowY === 'hidden' || overflowY === 'clip') {
        el.dataset.clipWrapped = '1';  // 父層已 clip（caller 自建結構）→ 跳過動態 wrap
        return;
      }
    }
    toWrap.push(el);
  });
  // pass 2：寫。querySelector 是 DOM 走訪不觸發 layout，留在寫段無妨。
  toWrap.forEach(el => {
    if (!el.parentNode) { el.dataset.clipWrapped = '1'; return; }
    const wrapper = document.createElement('div');
    wrapper.className = 'clip-reveal-wrapper';
    // reveal 動畫 yPercent:100→0 只動 y 軸 → 縱向要 clip 才有 wipe。
    // 一般 row：overflow-y:clip + overflow-x:visible，橫向放行讓旋轉 chip 左右凸出不被裁。
    // 含旋轉 filter chip（.courses-filter-btn）的 row：clip-path 負 inset 外擴 1.25rem 讓旋轉角不被切
    // （原 overflow:clip＋overflow-clip-margin：Safari 不支援 clip-margin＝iPad 上轉角被切，user 2026-10-31）。
    if (el.querySelector(':scope > .courses-filter-btn')) {
      wrapper.style.clipPath = 'inset(-1.25rem)';
    } else {
      wrapper.style.overflowY = 'clip';
      wrapper.style.overflowX = 'visible';
    }
    el.parentNode.insertBefore(wrapper, el);
    wrapper.appendChild(el);
    el.dataset.clipWrapped = '1';
  });
  if (fourWay) items.forEach(el => {
    const w = el.parentElement;
    if (w && w.classList.contains('clip-reveal-wrapper')) w.style.overflowX = 'clip';
  });

  // 減少動態：不隱藏（元素留在終態可見），下方 playClipReveal 也會 early-return 不跑滑入。
  if (hide && !prefersReducedMotion()) {
    if (fourWay) items.forEach(el => gsap.set(el, revealHidden()));
    else gsap.set(items, { yPercent: 110 });
  }
  return items;
}

// 4 向 clip-reveal 用的貼身靜止遮罩：包一層 fit-content overflow:clip wrapper（idempotent）。
// 給「整塊色卡（含底色）xPercent/yPercent ±110 平移」場景——遮罩必須貼卡片尺寸，
// 借外層寬容器當遮罩的話，左右向平移 110% 自身寬仍留在遮罩內＝藏不掉。
export function ensureCardMask(el) {
  if (!el || el.dataset.cardMasked) return;
  const wrapper = document.createElement('div');
  wrapper.style.cssText = 'display:inline-block;width:fit-content;overflow:clip;';
  el.parentNode.insertBefore(wrapper, el);
  wrapper.appendChild(el);
  el.dataset.cardMasked = '1';
}

// 大色卡隨機微傾 ±0.5–1.5°（faculty 詳情卡 desk-card 同款）
export const randomCardTilt = () => +((Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random())).toFixed(2);
// 說明色卡微傾（about program/works、DSD event box；user 2026-10-21）：轉的是貼身遮罩不是卡——裁切邊跟著卡斜、
// 卡在遮罩內 x/yPercent 平移＝沿傾斜軸 clip-reveal。只真桌面（手機/矮橫向走內捲盒、不轉）；每張卡進頁抽一次
export function tiltCardMask(el) {
  if (!el || !SCCDHelpers.isDesktopLayout()) return;
  ensureCardMask(el);
  /** @type {HTMLElement} */ (el.parentElement).style.rotate = `${randomCardTilt()}deg`;
}

// ── 4 向 clip-reveal 藏定位（遮罩內本體 xPercent/yPercent 滑出）全站唯一來源 ─────────────
// ±110 過衝非 100：剛好 100% 邊緣貼遮罩，dpr 非整數會漏一排像素（實色進場前露細線）。
// 每次回傳新物件：gsap.set/to 會把預設值（duration 0、delay…）寫回傳入的 vars，共用同一份物件會跨 caller 互相污染。
export const REVEAL_DIRS = Object.freeze(['top', 'bottom', 'left', 'right']);
export const randomRevealDir = () => REVEAL_DIRS[Math.floor(Math.random() * REVEAL_DIRS.length)];
/** @param {string} [dir] 'top' | 'bottom' | 'left' | 'right'（其他值＝right）；省略＝隨機四向 */
export function revealHidden(dir = randomRevealDir()) {
  switch (dir) {
    case 'top':    return { xPercent: 0, yPercent: -110 };
    case 'bottom': return { xPercent: 0, yPercent: 110 };
    case 'left':   return { xPercent: -110, yPercent: 0 };
    default:       return { xPercent: 110, yPercent: 0 };   // right
  }
}

// ── icon glyph 切換 clip-reveal（取代黑方塊鈕內 .icon 的 clip-path inset wipe）─────
// 貼身 overflow:clip 遮罩包住 glyph；glyph 比外框(48px)小，借外框當遮罩 yPercent:100 會留殘影，
// 故 wrap 用 inline-flex fit-content 貼合 1em glyph。idempotent（dataset.iconClipWrap 守衛）。
export function ensureIconClipWrap(iconEl) {
  if (!iconEl) return null;
  const parent = iconEl.parentElement;
  if (parent && parent.dataset.iconClipWrap) return parent;
  const wrap = document.createElement('span');
  wrap.dataset.iconClipWrap = '1';
  wrap.style.cssText = 'display:inline-flex; align-items:center; overflow:clip; line-height:0;';
  iconEl.parentNode.insertBefore(wrap, iconEl);
  wrap.appendChild(iconEl);
  return wrap;
}

// ±110＝多滑 10% 防 1px 殘線（同 revealHidden）；遮罩一律貼 icon 自己的大小（ensureIconClipWrap／HTML 寫死的 wrap 都是）
const _ICON_REVEAL_DIRS = [{ yPercent: -110 }, { yPercent: 110 }, { xPercent: -110 }, { xPercent: 110 }];
// 隨機四向：滑出遮罩 → 換 icon class → 同向滑入（= hide 的時間反向，連續不跳）
// duration＝每半段秒數（總長 ×2）；預設 0.4（mcp cap 鈕）、桌面漢堡鈕傳 DUR.fast 讓總長貼齊選項收起
// delay 掛在滑出 tween 上（非 delayedCall）＝下一次呼叫的 killTweensOf 殺得到還沒開跑的 swap
// newClass 也可傳函式＝藏好時呼叫（<img> 換 src 用：/create mode 鈕）
export function clipRevealIconSwap(iconEl, newClass, { duration = 0.4, delay = 0 } = {}) {
  if (!iconEl) return;
  const apply = () => { if (typeof newClass === 'function') newClass(); else if (newClass) iconEl.className = newClass; };
  if (typeof gsap === 'undefined') { apply(); return; }
  ensureIconClipWrap(iconEl);
  const dir = _ICON_REVEAL_DIRS[Math.floor(Math.random() * 4)];
  gsap.killTweensOf(iconEl);
  gsap.to(iconEl, {
    ...dir, duration, delay, ease: EASE.enterSoft, overwrite: true,
    onComplete: () => {
      apply();
      gsap.fromTo(iconEl, dir,
        { xPercent: 0, yPercent: 0, duration, ease: EASE.enterSoft, clearProps: 'transform', overwrite: true });
    },
  });
}

// scrollbar 呼吸 pr（scroll-snap.css 100vh gate 內、限 .has-scroll-pr）：內層捲動盒真的溢出(顯 scrollbar)才掛、
// 不捲則拿掉 → 不捲時貼文字、捲時 thumb 不貼字（user 2026-09-05；桌面才判、手機/矮橫向一律拿掉）。
// 通用給 about program/works/vision（皆 fitCardToText 內叫；vision 2026-09-05 起也 hug）。
function toggleScrollPr(scroller) {
  if (!scroller) return;
  const desktop = SCCDHelpers.isDesktopLayout();
  scroller.classList.toggle('has-scroll-pr', desktop && scroller.scrollHeight > scroller.clientHeight + 1);
}

// 色卡寬度貼合「最寬一行換行文字 + padding」（桌面）；手機/矮橫向還原 fit-content。
// 為何要 JS：CSS width:fit-content 只夾到「可用寬度(grid cell)」，長文 max-content 遠超 cell → 卡片右緣
// 落在欄邊而非最寬文字行；要縮到「換行後最寬行」必須用 Range 逐行量（同 timeline 手機年份卡）。
// ⚠️ 必須在 reveal 動畫「之前」呼叫：揭露後才縮會看到寬度跳一下（box 隨 translate 量寬不受影響、可在隱藏態量）。
export function fitCardToText(box) {
  if (!box) return;
  const desktop = SCCDHelpers.isDesktopLayout();
  const scroller = box.querySelector('[data-class-text], [data-works-text], [data-overview-text]'); // 內層捲動盒（有才是 about 說明卡）
  if (!desktop) { box.style.width = 'fit-content'; toggleScrollPr(scroller); return; } // 手機色卡走內捲盒，維持原生 fit-content
  box.style.width = 'fit-content';   // 先回 fit-content 讓文字在 cell 寬內重新換行後再量
  const cs = getComputedStyle(box);
  const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  let widest = 0;
  for (let n; (n = walker.nextNode()); ) {
    const rg = document.createRange();
    rg.selectNodeContents(n);
    for (const r of rg.getClientRects()) widest = Math.max(widest, r.width);
  }
  if (widest > 0) box.style.width = `${Math.ceil(widest + padX) + 1}px`; // +1 防 sub-pixel 再折行
  toggleScrollPr(scroller);   // 設寬後才判溢出（貼文字寬度會影響行數/高度）
}

// 觸發 clip reveal 動畫（assumes setupClipReveal 已執行）
// 用於 ScrollTrigger.create 的 onEnter，或非 ScrollTrigger 立即播放
// stagger 可覆寫：預設用 grid-auto-y（卡片牆用）；要嚴格 DOM 順序「依序進場」(title→副標→內文) 傳 { each: 0.12 } 線性
// 每個元素的時長照自己這次要滑的距離（motion.js revealDur＝全站同一個速度；user 2026-12-12，原一律 DUR.reveal）
/**
 * @param {Iterable<Element>} elements
 * @param {{ onComplete?: (() => void)|null, stagger?: any, clear?: boolean }} [opts]
 */
export function playClipReveal(elements, { onComplete = null, stagger, clear = true } = {}) {
  if (typeof gsap === 'undefined') return;
  const items = Array.from(elements);
  if (items.length === 0) return;
  gsap.killTweensOf(items);
  // 減少動態：直接到終態，不滑入（仍呼叫 onComplete，呼叫端可能依賴它接後續）。
  // clear=false（activities 清單生態系，P2-3）：停在 yPercent:0 保留 inline transform → GSAP transform cache 常溫，
  //   下次 setup hide／exit／cull snap 全純寫、零 computed read（避免逐元素全頁 recalc 吃掉退場幀）。其他頁預設 clear:true 不變。
  if (prefersReducedMotion()) {
    gsap.set(items, clear ? { xPercent: 0, yPercent: 0, clearProps: 'transform' } : { xPercent: 0, yPercent: 0 });
    if (onComplete) onComplete();
    return;
  }
  // 先讀完再交給 GSAP 寫（左右藏＝走寬、上下藏＝走高）
  const durs = items.map(el => revealDur(el));
  gsap.to(items, {
    xPercent: 0,   // fourWay 藏在左右的那些；只藏上下的 0→0 無感
    yPercent: 0,
    duration: (/** @type {number} */ i) => durs[i],
    stagger: stagger || { each: 0.12, grid: 'auto', axis: 'y' },
    ease: EASE.enter,
    overwrite: true,
    ...(clear ? { clearProps: 'transform' } : {}),
    onComplete: onComplete || undefined,
  });
}

// 整合版：setup + ScrollTrigger.batch（每元素獨立進場），或 setup + 立即播放
// 適合 admission 之類「載入後 row 各自進 viewport 觸發」的場景；group 內統一觸發請用 setupClipReveal + playClipReveal
export function animateCardsClipReveal(elements, useScrollTrigger = true, { onLastEnter = null, fourWay = false } = {}) {
  const items = setupClipReveal(elements, { fourWay });
  if (items.length === 0) return [];

  // 減少動態：跳過 ScrollTrigger 分批，直接 playClipReveal（內部 gated 成即時到位 + onLastEnter）。
  if (useScrollTrigger && typeof ScrollTrigger !== 'undefined' && !prefersReducedMotion()) {
    let enteredCount = 0;
    return ScrollTrigger.batch(items, {
      start: 'top 90%',
      onEnter: batch => {
        enteredCount += batch.length;
        const isLast = enteredCount >= items.length;
        playClipReveal(batch, { onComplete: isLast && onLastEnter ? onLastEnter : null });
      },
    });
  }
  playClipReveal(items, { onComplete: onLastEnter });
  return [];
}

// ════════════════════════════════════════════════════════════════
// 退場 helpers（進場的反向；給各頁 registerPageExit 用，回傳 Promise 讓 router 換頁前 await）
//
// 設計重點：
//   - 預設只動「視窗內」的元素（viewportOnly）。離頁退場 router 會 await，全頁每個 row 都跑
//     stagger 會拖慢換頁；使用者也只看得到視窗內的東西飄走，視窗外直接 swap 即可 → 又快又自然。
//   - 回傳 Promise，無元素 / 無 gsap 時 resolve()，呼叫端可安全 Promise.all。
// ════════════════════════════════════════════════════════════════

// 元素 bounding rect 是否與視窗相交（含 margin 緩衝）
function isInViewport(el, margin = 120) {
  const r = el.getBoundingClientRect();
  const vh = window.innerHeight || document.documentElement.clientHeight || 0;
  return r.bottom > -margin && r.top < vh + margin && r.width > 0 && r.height > 0;
}

// 過濾出「可見（非 display:none）且（預設）在視窗內」的元素
function exitTargets(elements, viewportOnly) {
  return Array.from(elements).filter(el => {
    if (!el || el.offsetParent === null) return false;       // display:none / detached 跳過
    return viewportOnly ? isInViewport(el) : true;
  });
}

/**
 * clip-reveal 的反向退場：元素 yPercent 0→110 沉出 clip-wrapper 邊界（多 10% 防 1px 殘線）。
 * 給「進場走 setupClipReveal/playClipReveal」的流式 block 內容用（list rows / 文字段落 / 描述塊 / 聯絡列）。
 * 會自動補 clip wrapper（idempotent；無 wrapper 時 yPercent:100 會掉出 flow 而非乾淨剪裁）。
 * ⚠️ 僅適用流式 block 元素；grid/flex 卡片請用 playClipPathExit（避免在 exit 當下 reparent 破壞排版）。
 */
// fourWay＝每顆各自重抽四向（遮罩補裁 x，同 setupClipReveal）
export function playRevealExit(elements, { stagger = 0.06, fromEnd = false, duration = DUR.base, viewportOnly = true, fourWay = false } = {}) {
  if (typeof gsap === 'undefined') return Promise.resolve();
  if (prefersReducedMotion()) return Promise.resolve();  // 減少動態：不跑退場，直接換頁
  const items = exitTargets(elements, viewportOnly);
  if (items.length === 0) return Promise.resolve();
  setupClipReveal(items, { hide: false, fourWay });
  const dirs = fourWay ? new Map(items.map(el => [el, revealHidden()])) : null;
  return new Promise(resolve => {
    gsap.killTweensOf(items);
    gsap.to(items, {
      ...(dirs ? {
        xPercent: (/** @type {number} */ _, /** @type {Element} */ el) => dirs.get(el).xPercent,
        yPercent: (/** @type {number} */ _, /** @type {Element} */ el) => dirs.get(el).yPercent,
      } : { yPercent: 110 }),
      duration,
      ease: EASE.exit,
      stagger: { each: stagger, from: fromEnd ? 'end' : 'start', grid: 'auto', axis: 'y' },
      overwrite: true,
      onComplete: resolve,
    });
  });
}

// ════════════════════════════════════════════════════════════════
// nav chip hero clip-reveal（2026-07-16：全站 nav btn 從「原地 inset wipe」改為 hero 式「滑動＋遮罩」）
//
// 免 wrapper 做法＝CSS `translate` 獨立屬性＋同步 clip-path（同 atlas career chip）：
//   - rotation 是各頁 JS 動態寫在 .anchor-nav-inner 的 inline transform（hover/active 隨時重寫），
//     包真遮罩得把旋轉搬到 wrapper、動到所有寫點；translate 獨立屬性與 transform:rotate 疊加共存，不打架。
//   - clip-path 在旋轉前的 local box 生效 → 跟著 chip 旋轉，角不裁、不疊鄰（原 wipe 版的優點全保留）。
//   - 位移向量沿「旋轉後自身軸」：純垂直/水平位移在旋轉 chip 上會讓 clip 窗口漂移
//     （sinθ×位移量顯示為側向偏移），向量旋轉 θ＝「旋轉遮罩內滑動」的數學等效，窗口錨點釘死。
// ⚠️ translate 兩端 token 結構必須一致（雙值全 px），否則 GSAP 靜默不動（見 memory）。
// ⚠️ hidden 的 px 向量依當下寬高/角度計算 → 每次要藏都重新呼叫 navChipHidden，別 cache 回傳值。
const _NAV_SLIDE = {
  top:    { v: (w, h) => [0, -h], clip: 'inset(100% 0% 0% 0%)' }, // 藏在上（reveal＝向下滑入）
  bottom: { v: (w, h) => [0, h],  clip: 'inset(0% 0% 100% 0%)' }, // 藏在下（reveal＝向上滑入）
  left:   { v: (w, h) => [-w, 0], clip: 'inset(0% 0% 0% 100%)' }, // 藏在左
  right:  { v: (w, h) => [w, 0],  clip: 'inset(0% 100% 0% 0%)' }, // 藏在右
};
const _NAV_DIR_KEYS = Object.keys(_NAV_SLIDE);
// 顯示態（進場終點／退場 fromTo 顯式起點）
export const NAV_CHIP_SHOWN = { clipPath: 'inset(0% 0% 0% 0%)', translate: '0px 0px' };

// 挑一個滑動方向：四向隨機（user 2026-11-21 全站四向；07-17 起的「沿短邊＝寬鈕只上下」退役）。
// 要只上下的（user 指定過的）在 caller 自己寫 'top'/'bottom'。_el 參數只為舊呼叫端相容、不再用
/** @param {Element} [_el] */
export function pickNavDir(_el) {
  return _NAV_DIR_KEYS[Math.floor(Math.random() * _NAV_DIR_KEYS.length)];
}

// ── viewport-cull：大批元素同幀動畫前先切掉視窗外的（效能鐵則「切分頁 reveal/exit 加 viewport-cull」）──
// clip-path+translate 模擬 clip-reveal 每幀逐張 repaint，幾十張同幀跑在降頻機（拔電筆電）單幀爆 33ms 預算＝整片卡死。
// 視窗外的本來就看不到 → caller 對 off 組 snap 終態不動畫。margin 放寬邊界：捲動觸發的進場給 ~1 螢幕高
// （緊接著捲入的下一屏仍看得到動畫），原地切換/退場給小值即可。只讀 rect 不寫 style，寫的部分留給 caller（讀寫分離）。
/** @param {Element[]} els @param {number} [margin] @returns {{ on: Element[], off: Element[] }} */
export function cullByViewport(els, margin = 200) {
  const vh = window.innerHeight;
  /** @type {Element[]} */ const on = [];
  /** @type {Element[]} */ const off = [];
  els.forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.bottom < -margin || r.top > vh + margin) off.push(el); else on.push(el);
  });
  return { on, off };
}

// 隱藏態 { clipPath, translate }：dir 由 caller 傳（各頁用 pickNavDir + Map）；預設 'bottom' 只是保底。
export function navChipHidden(el, dir = 'bottom') {
  const d = _NAV_SLIDE[dir];
  const m = /rotate\((-?[\d.]+)deg\)/.exec(el.style.transform || '');
  const th = m ? parseFloat(m[1]) * Math.PI / 180 : 0;
  const [dx, dy] = d.v(el.offsetWidth || 0, el.offsetHeight || 0);
  // ⚠️ 數字要去尾零（+toFixed）：GSAP 3.14 補間 translate 的「終點」若含 "0.00px"/"30.00px" 這種尾零字串會整段不補、
  //   最後一幀才跳（退場只剩 clip-path 原地擦除＝user 2026-09-29「atlas 箭頭出場是 path 不是 clip reveal」）；進場起點不受影響
  const tx = +(dx * Math.cos(th) - dy * Math.sin(th)).toFixed(2);
  const ty = +(dx * Math.sin(th) + dy * Math.cos(th)).toFixed(2);
  return { clipPath: d.clip, translate: `${tx}px ${ty}px` };
}

// navChipHidden 那一態離定位多遠 → 進場時長（motion.js durFor＝全站同一個速度；有轉角的元素位移是斜的＝看哪一軸大）
export function navChipDur(hidden) {
  const [tx, ty] = hidden.translate.match(/-?[\d.]+/g).map(Number);
  return durFor(Math.hypot(tx, ty), Math.abs(tx) > Math.abs(ty));
}

// navChipHidden ↔ NAV_CHIP_SHOWN 補間：不讓 GSAP parse translate／inset 字串——旋轉元素上偶發把 translate 起點誤放大 ~10 倍
// ＝clip 照常收完、卡片卻還在遠處飛＝露在自己 box 外（resources 卡 user 2026-10-26 回報；memory reference_gsap_translate_fromto_misparse_flight）。
// 改 tween 數字 proxy、逐幀自組字串。from/to 必須是顯式全值（navChipHidden／NAV_CHIP_SHOWN），別從 el.style 讀回（正規化縮寫）。
// 回傳的 tween 不在 el 上：killTweensOf(el) 殺不到，caller 自留 ref 收。
// ponytail: about-structure navClipTween、library-card heroClipTween 是同一招的舊副本，動到那兩檔時改用這支
export function navChipTween(el, from, to, vars) {
  const nums = (s) => s.match(/-?[\d.]+/g).map(Number);
  const ft = nums(from.translate), tt = nums(to.translate), fc = nums(from.clipPath), tc = nums(to.clipPath);
  const proxy = { p: 0 };
  return gsap.to(proxy, {
    ...vars,
    p: 1,
    onUpdate: () => {
      const p = proxy.p;
      el.style.translate = `${(ft[0] + (tt[0] - ft[0]) * p).toFixed(2)}px ${(ft[1] + (tt[1] - ft[1]) * p).toFixed(2)}px`;
      el.style.clipPath = `inset(${fc.map((n, i) => (n + (tc[i] - n) * p).toFixed(3) + '%').join(' ')})`;
    },
  });
}

const _EXIT_CLIP_DIRS = [
  'inset(100% 0% 0% 0%)', // 收向上
  'inset(0% 0% 100% 0%)', // 收向下
  'inset(0% 100% 0% 0%)', // 收向左
  'inset(0% 0% 0% 100%)', // 收向右
];

/**
 * clip-path inset wipe 退場（不重組 DOM，安全給 grid/flex 子元素如卡片）。
 * 從 inset(0)（完全顯示）wipe 到隨機方向收掉。
 * ⚠️ 用 fromTo 顯式起點 inset(0)：進場 reveal 收尾常 clearProps clipPath → computed=none，
 *    gsap.to 從 none 補間不動會 snap（見 memory clippath-exit-after-clearprops-use-fromto）。
 */
export function playClipPathExit(elements, { stagger = 0.04, fromEnd = true, duration = DUR.base, viewportOnly = true } = {}) {
  if (typeof gsap === 'undefined') return Promise.resolve();
  if (prefersReducedMotion()) return Promise.resolve();  // 減少動態：不跑退場，直接換頁
  const items = exitTargets(elements, viewportOnly);
  if (items.length === 0) return Promise.resolve();
  const n = items.length;
  return new Promise(resolve => {
    let remaining = n;
    const done = () => { if (--remaining <= 0) resolve(); };
    items.forEach((el, i) => {
      gsap.killTweensOf(el);
      const to = {
        clipPath: _EXIT_CLIP_DIRS[Math.floor(Math.random() * _EXIT_CLIP_DIRS.length)],
        duration,
        ease: EASE.wipe,
        delay: (fromEnd ? n - 1 - i : i) * stagger,
        overwrite: true,
        onComplete: done,
      };
      // 起點態分流（見 feedback_clippath_exit_after_clearprops_use_fromto 2026-06-06 細化）：
      //   inline clipPath 空 = 已完整進場（reveal 收尾 clearProps → computed=none）→ fromTo 顯式 inset(0) 再收
      //     （否則 gsap.to 從 none 補不動會 snap）
      //   inline clipPath 仍有值 = 進場中／尚未進場（GSAP 寫的 partial / 起點 inset）→ 直接 to 從當下值收
      //     （用 fromTo 會把卡片先 flash 成全開再收 = 視覺 bug）
      if (el.style.clipPath) {
        gsap.to(el, to);
      } else {
        gsap.fromTo(el, { clipPath: 'inset(0% 0% 0% 0%)' }, to);
      }
    });
  });
}

// ── 卡片牆逐卡進場的節拍：faculty 卡牆＋library documents 共用同一份（user 2026-11-16「document 的出場方式跟 faculty 一致」）──
//   每張卡：圖先滑入（IMG_DUR）→ 圖跑到 TEXT_OFFSET 時第一段文字起跑 → 之後每段文字再晚 TEXT_STEP
//   同一排：先後隨機、每次重抽，圖跑到一半（ADVANCE）下一張的圖起跑
//   排與排：由上往下，上一排最後一張整張播完＋ROW_GAP 才換排
//   ⚠️ TEXT_OFFSET 必須 ≥ ADVANCE，否則文字會搶在「下一張的圖出現」之前
// 卡片的圖跟文字都小＝全站速度規則的下限（user 2026-12-12「同一個速度推到全站」；原 0.8＝2026-06-09 拍板「1.0 太慢、0.6 太快」）
const SEQ_IMG = MOTION.MIN;
export const CARD_SEQ = Object.freeze({
  IMG_DUR: SEQ_IMG,
  TEXT_DUR: MOTION.MIN,
  ADVANCE: SEQ_IMG / 2,
  TEXT_OFFSET: SEQ_IMG / 2 + 0.1,
  TEXT_STEP: 0.1,
  ROW_GAP: 0.1,
});
/**
 * 一批卡各自的起播秒數（Map：卡 → 秒）。排＝畫面上同一個 top（容忍 5px）
 * @param {Element[]} cards
 * @param {number} [texts] 每張卡有幾段文字（決定「整張播完」多久）
 */
export function cardSeqStarts(cards, texts = 2) {
  const top = new Map(cards.map(c => [c, c.getBoundingClientRect().top]));
  const rows = [];
  [...cards].sort((a, b) => top.get(a) - top.get(b)).forEach(c => {
    const row = rows[rows.length - 1];
    if (row && top.get(c) - top.get(row[0]) < 5) row.push(c); else rows.push([c]);
  });
  const full = CARD_SEQ.TEXT_OFFSET + (texts - 1) * CARD_SEQ.TEXT_STEP + CARD_SEQ.TEXT_DUR;
  const starts = new Map();
  let cursor = 0;
  rows.forEach(row => {
    SCCDHelpers.shuffle(row).forEach((c, i) => starts.set(c, cursor + i * CARD_SEQ.ADVANCE));
    cursor += (row.length - 1) * CARD_SEQ.ADVANCE + full + CARD_SEQ.ROW_GAP;
  });
  return starts;
}
