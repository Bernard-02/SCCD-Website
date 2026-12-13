/* global gsap */
import { applyMarqueeOverflow, bindMarqueeReturn } from '../ui/marquee-overflow.js';
import { registerPageCleanup } from '../ui/page-cleanup.js';
import { keepOnOrientationReload, takeOrientationRestore } from '../ui/orientation-restore.js';
import { registerPageExit } from '../ui/page-exit.js';
import { DUR, EASE, MOTION } from '../ui/motion.js';
import { navChipHidden, NAV_CHIP_SHOWN, navChipTween, pickNavDir, revealHidden } from '../ui/scroll-animate.js';
import { prefersReducedMotion } from '../ui/reduce-motion.js';
import { loadAtlasData } from './atlas-source.js';
import { countryName, countrySuffixPair, withCountry } from '../../data/country-names.js';
import { guestOrgs } from './guest-orgs.js';
import { loadUiLabels, applyUiLabels } from '../ui/ui-labels.js';
import { isColorLoopRunning, stopSiteColorLoop, startSiteColorLoop } from '../ui/theme-toggle.js';
import { ACCENT_TO_DEEP } from '../accordions/list-accordion.js';
import { bindArrowSpin, randomSpinAngle } from '../ui/arrow-spin.js';
import { bindNavBtnHover, isNavSpinDesktop } from '../ui/section-switch-helpers.js';
import { hugWidestLine } from './hero-animation.js';

/**
 * Atlas Page — SCCD-Centered Living Textile
 *
 * 中心是 SCCD（virtual origin，沒有可見的點，也不畫圈）。
 * A 老師圍繞中心，皆連回 SCCD。
 * B 系友任職企業 + C 合作機構（工作營/產學/出訪）位於中環，亦連回 SCCD。
 * D 城市散落畫面四方（不是規則環）。B/C 若有所在城市，會 cluster 到該城市附近，並另外連線到城市。
 *
 * 顏色：A 粉(R) / B 綠(G) / C 藍(B) / D 黑。
 * Floating 只給 label（dot 已移除，線端點直接接到 label 起點/終點，視 label 在 line 哪一側）。
 * Layout 用 seeded random，同一 viewport 重新整理會得到相同佈局。
 * 進場：分批「點燈」fade in（教師 → 就職＋合作 → 國家 → 主持），約 3s；之後 user 可滾輪 zoom。
 */

// 三原色（A/B/C label 與線色從這裡選；D 永遠黑）
const COLOR_BLACK = '#000000';

// Alumni filter 下方輪播職業（雙語，每 3s 切換一個 + clip-path 動畫）
// ── Filter ─────────────────────────────────────────────
// Faculty  = fc + ff（在職 + 離職教師）
// Alumni   = co（系友任職企業 — 橢圓 ring chip，host subgroup）
//          + em（系友就職企業 — 橢圓外 floating chip，employ subgroup；資料源 Directus alumni_employment）
// Partners = wsg + ind + ec（工作營 / 產學合作 / 體驗營）；講座(lec)已移除（2026-06-07 user 指定）
//   ec（體驗營）佔位中：prefix 已列入 partners 但暫無節點，等「體驗營合作單位」資料檔到位再 seed
const FILTER_PREFIXES = {
  faculty:  ['fc', 'ff'],
  alumni:   ['co', 'em'],
  partners: ['wsg', 'ind', 'ec'],
};

// 線端點不要直接插到字上，保留 px 間距
const LINE_END_GAP = 22;

// 四向 clip-reveal 藏位（user 2026-11-21 全站四向）：每顆各抽一次，x／y 取自同一次抽（分開抽會湊出斜向）。回 GSAP 函式值
/** @param {Element[]} els */
function hidden4(els) {
  const d = new Map(els.map(el => [el, revealHidden()]));
  return { xPercent: (/** @type {number} */ _, /** @type {Element} */ el) => d.get(el).xPercent,
    yPercent: (/** @type {number} */ _, /** @type {Element} */ el) => d.get(el).yPercent };
}
// 同上、給 navChipHidden 那套（翻頁箭頭：clip-path＋translate、遮罩＝鈕自己）
/** @param {HTMLElement[]} els */
function navHidden4(els) {
  const d = new Map(els.map(el => [el, navChipHidden(el, pickNavDir())]));
  return { clipPath: (/** @type {number} */ _, /** @type {Element} */ el) => d.get(el).clipPath,
    translate: (/** @type {number} */ _, /** @type {Element} */ el) => d.get(el).translate };
}
// list 退場：欄標題四向、各筆的行維持上下（user 2026-11-04 清單規則）
/** @param {Element[]} els */
function listExitHidden(els) {
  const d = new Map(els.map(el => [el, el.classList.contains('atlas-list-col-title')
    ? revealHidden() : { xPercent: 0, yPercent: Math.random() < 0.5 ? 110 : -110 }]));
  return { xPercent: (/** @type {number} */ _, /** @type {Element} */ el) => d.get(el).xPercent,
    yPercent: (/** @type {number} */ _, /** @type {Element} */ el) => d.get(el).yPercent };
}

// 節點 clip-reveal 收合的 4 向隱藏終點（往右/左/下/上收）；城市退場（buildMapExitTl）用，per-item 隨機挑向
// （map filter / countries gate 已改 opacity fade，見 fadeFilterItem）
const NODE_HIDE_INSETS = [
  'inset(0% 0% 0% 100%)', // 往右收
  'inset(0% 100% 0% 0%)', // 往左收
  'inset(100% 0% 0% 0%)', // 往下收
  'inset(0% 0% 100% 0%)', // 往上收
];

// filter 顯隱 fade（fadeFilterItem）與 restore-first 滑入共用：總長 / 隨機起跑範圍（同時結束）
const FILTER_FADE_TOTAL = 0.4;
const FILTER_FADE_RANGE = 0.25;

// 每個 label 的隱形 box padding（線會接到 box 的 4 個邊中點之一，最靠近對方的那個）
// 0 = 線端點直接貼字；6 = 留 ~6px 隱形緩衝，蓋過 ±6° rotation 把可見 bbox 外擴 ~4px 的影響
// 不用動 .atlas-name 本身的 padding，純擴大連接 box（label 視覺不變）
const BOX_PADDING = 6;

// 4 個連線點：只取邊中點（T/R/B/L），不含 4 角
// → 線一律垂直接邊，不會從角斜出去
function getBoxPoints(box) {
  const cx = (box.left + box.right) / 2;
  const cy = (box.top + box.bottom) / 2;
  return [
    { x: cx,        y: box.top    },  // T
    { x: box.right, y: cy         },  // R
    { x: cx,        y: box.bottom },  // B
    { x: box.left,  y: cy         },  // L
  ];
}

function pickClosestBoxPoint(points, tx, ty) {
  let best = points[0], bestD = Infinity;
  for (const p of points) {
    const d = (p.x - tx) ** 2 + (p.y - ty) ** 2;
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}

// D 國家專用：線指向 box 中心，端點停在 box 邊（含 BOX_PADDING）→ 視覺上 chip 與線間
// 自然留下 padding 寬度的空隙；避免「找最近邊中點」在 chip 與 src 緩慢相對移動時
// endpoint 在 4 個 midpoint 之間跳變。回傳 src→center 線段最先碰到 box 邊的點。
function pickBoxEdgeToCenter(box, srcX, srcY) {
  const cx = (box.left + box.right) / 2;
  const cy = (box.top + box.bottom) / 2;
  const dx = cx - srcX;
  const dy = cy - srcY;
  let tHit = 1;
  if (dx !== 0) {
    const tL = (box.left  - srcX) / dx;
    const tR = (box.right - srcX) / dx;
    for (const t of [tL, tR]) {
      if (t > 0 && t < tHit) {
        const y = srcY + t * dy;
        if (y >= box.top && y <= box.bottom) tHit = t;
      }
    }
  }
  if (dy !== 0) {
    const tT = (box.top    - srcY) / dy;
    const tB = (box.bottom - srcY) / dy;
    for (const t of [tT, tB]) {
      if (t > 0 && t < tHit) {
        const x = srcX + t * dx;
        if (x >= box.left && x <= box.right) tHit = t;
      }
    }
  }
  return { x: srcX + tHit * dx, y: srcY + tHit * dy };
}

// D 城市方塊有隨機旋轉 → 線端點要接「旋轉後」方塊的邊，不是 axis-aligned AABB。
// 做法：把 src 點旋進方塊 local frame（繞中心 -deg）→ 在 axis-aligned box 上挑邊（pickBoxEdgeToCenter）
//       → 再把該邊點旋回 world（+deg）。deg=0 時退化成原本的 pickBoxEdgeToCenter。
// 旋轉方向與 CSS `rotate`（y 軸朝下、正值順時針）一致。
function pickRotatedBoxEdgeToCenter(box, srcX, srcY, cx, cy, deg) {
  if (!deg) return pickBoxEdgeToCenter(box, srcX, srcY);
  const rad = deg * Math.PI / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const dx = srcX - cx, dy = srcY - cy;
  // world → local（繞中心轉 -deg）
  const lx = cx + (dx * cos + dy * sin);
  const ly = cy + (-dx * sin + dy * cos);
  const e = pickBoxEdgeToCenter(box, lx, ly);
  // local → world（繞中心轉 +deg）
  const ex = e.x - cx, ey = e.y - cy;
  return { x: cx + (ex * cos - ey * sin), y: cy + (ex * sin + ey * cos) };
}

// 從 item 當前位置回推 box 範圍（含 BOX_PADDING；橫向手機反向縮放時 item._boxPad 覆寫——
// padding 是 layout px 會跟 zoom 放大，D 方塊視覺恆定後 padding 不縮 = 高倍時線與方塊間隙變大）
function computeBoxAt(item, x, y) {
  const w = item._boxW || 60;
  const h = item._boxH || 20;
  const pad = item._boxPad != null ? item._boxPad : BOX_PADDING;
  // B 企業環 chip + D 城市圓點都 horizontal-centered（box 中心 = anchor 點）；其餘 item 依 side 靠邊。
  // 手機圓點態的 C 盒子就是那顆圓點（_boxCentered，atlas.js syncCityBoxes）＝也置中
  const isCentered = item.category === 'B' || item.category === 'D' || !!item._boxCentered;
  const isSideLeft = item._isSideLeft;
  const labelLeft  = isCentered ? x - w / 2 : (isSideLeft ? x - w : x);
  const labelRight = isCentered ? x + w / 2 : (isSideLeft ? x : x + w);
  return {
    left:   labelLeft  - pad,
    right:  labelRight + pad,
    top:    y - h / 2  - pad,
    bottom: y + h / 2  + pad,
  };
}

const SVG_NS = 'http://www.w3.org/2000/svg';

// 每次 reload 隨機重新洗一次佈局（城市軌道、labels 位置、faculty placeholder、list 三原色 shuffle 等都跟著變）
// 想暫時鎖固定佈局除錯時改回 const LAYOUT_SEED = 0xA71A5
const LAYOUT_SEED = Math.floor(Math.random() * 0xFFFFFFFF);

// D 國家節點不再寫死清單：改由 buildAtlas 從真實資料（系友就職 + 工作營/產學夥伴的 country ISO）動態生成。
// 顯示名稱走 country-names.js 的 countryName(iso)。

// Partner 類型對應（wsg/ind/ec 各自映射；lec 已移除 2026-06-07）
const PARTNER_TYPES = {
  wsg: { en: 'Workshops',                      zh: '工作營'   },   // 離線 fallback 對齊 act.workshop（render 時優先吃 ui_labels，見 typeLabel）
  ind: { en: 'Industry Partnerships',          zh: '產學合作' },
  ec:  { en: 'Experience Camp',                zh: '體驗營'   },
};

// ── Layout 參數（px）─ Rugby ball (橢圓) 中央 + Saturn ring 外環 ───────────
// 非城市 (A/B/C) uniform scatter 在橢圓內（橄欖球型，兩端漸尖，中間胖）
// 城市 (D) 走外環 orbit（看上方 city orbit 區段）
// HW > HH 對比越大 → 越像橄欖球；要再扁長就拉大 HW_FRAC、縮小 HH_FRAC
// 散佈區 = 幾乎鋪滿整個內容區（user 要求 430 標籤平均分佈、用滿上下與邊緣，不要擠成中間一坨）。
// HW 1.12 / HH 1.0 讓散佈橢圓填滿 viewport（scale 0.78 後仍在畫面內），鬆弛 clamp 收回 viewport 邊。
const ELLIPSE_HW_FRAC   = 1.12;   // 半長軸 = halfW × 1.12（鋪到左右邊）
const ELLIPSE_HH_FRAC   = 1.0;    // 半短軸 = halfH × 1.0（鋪到上下邊，用掉原本空白的頂/底）
// 視覺向上偏置（補償左下角 filter 按鈕造成的下方視覺重心）；鋪滿後幾乎置中，僅留微小上偏
const CLUSTER_Y_BIAS    = -15;
const CITY_DIST_FROM_CENTER_MIN_FRAC = 0.85;  // city orbit 暫定位置（最終被 orbit 覆寫）
const CITY_EDGE_PAD     = 4;
const CITY_MIN_SPACING  = 110;
const ITEM_MIN_SPACING  = 80;             // （保留給城市等其他用途的參考值；A/C 改用 box-aware 鬆弛）
const RELAX_ITERATIONS  = 12;             // jittered grid 已均勻 → box-aware 鬆弛只需少量迭代修寬字重疊

// ── Zoom ────────────────────────────────────────────────
const SCALE_DEFAULT     = 0.78;   // 預設留 ~20% 邊距，不貼邊
const MIN_SCALE         = 0.78;
const MAX_SCALE         = 3.5;    // zoom in 上限拉到 3.5x
const ZOOM_SPEED        = 0.0015;
// 橫向手機（landscape gate）圓點模式：zoom 過此門檻才顯示文字（CSS .atlas-text-zoom 切換）
// 文字採反向縮放（視覺字級恆定，見 atlas.css --atlas-inv）→ 門檻越高間距越開、可讀性越好
const TEXT_ZOOM_SCALE   = 2.0;
// 點圓點 zoom-in 的目標 scale（> TEXT_ZOOM_SCALE，置中後文字必可讀）
const TAP_ZOOM_SCALE    = 2.6;
// 直向手機 tap D 方塊置中的最低 zoom：>1.0 解鎖 pan（預設 scale 鎖死不可拖），
// 又 < TEXT_ZOOM_SCALE 不觸發全場文字浮現（國名由方塊自己展開顯示）
const CITY_TAP_ZOOM     = 1.5;
// 手機圓點星雲的國家方塊邊長（視覺 px；atlas.css .atlas-dot-mode .atlas-cat-d 同值）。桌面 20 不動（user 2026-11-06「再小一點」）
const DOT_CITY_SIZE     = 14;
// 手機圓點星雲的圓點直徑（atlas.css --dot 同值；跟 zoom 放大）：國家連線的端點盒用
const DOT_SIZE          = 10;

// cleanup 依 root 分包：atlas 頁 list view 待機時，atlas 頁（document）與待機紙（overlay）兩份同跑，收紙不能連 atlas 頁一起拆。
// splice 原地清空（不換新陣列）：init 還卡在 await 時被 cleanup，之後才推進來的 fn 仍落在同一包、下次 cleanup 收得到
const cleanupsByRoot = new Map();

/** @param {Document|HTMLElement} [root] 預設 document＝atlas 頁本身（router 換頁呼叫） */
export function cleanupAtlas(root = document) {
  (cleanupsByRoot.get(root) || []).splice(0).forEach(fn => { try { fn(); } catch (_) { /* ignore */ } });
  document.body.style.cursor = '';
}

// atlas 頁待機（user 2026-10-01）：星雲本身就是待機畫面＝不蓋紙，只把非待機元素 clip-reveal 收掉、醒來收回來。
// atlas 頁那份 init 時掛上；enter 回 false＝不適用（list view 沒星雲可留、morph/離頁中）→ idle-standby 照蓋紙
/** @type {{ enter: (instant: boolean) => boolean, exit: () => void } | null} */
let pageStandby = null;
export function enterAtlasPageStandby(instant = false) {
  return pageStandby ? pageStandby.enter(instant) : false;
}
export function exitAtlasPageStandby() {
  if (pageStandby) pageStandby.exit();
}

export async function initAtlas(options = {}) {
  // root 預設為 document（atlas 頁正常 init）；idle-standby 可傳入 overlay 內的 container
  // 讓同份 atlas 模組在多個 root 上同時運作
  const root = options.root || document;
  if (!cleanupsByRoot.has(root)) cleanupsByRoot.set(root, []);
  const cleanupFns = cleanupsByRoot.get(root);
  // 老師 hover 說明box 的 type label「Professor 教師」走後台 ui_labels（key=atlas.faculty.type）；說明box 是 hover 時
  // 動態建、main-modular 的 applyUiLabels 早跑抓不到 → 這裡快取 map 供 fillDetailContent 用（key 缺/離線時 fallback 硬編）。
  let atlasUiLabels = null;
  loadUiLabels().then(m => { atlasUiLabels = m; }).catch(() => {});
  // 手機（<768）無星雲（map）模式：直接以 list view 呈現，三顆 filter btn 變成底部單選分類 tab
  // （init 時決定一次，沿站內慣例不跟 resize；跨斷點要 reload）
  // 橫向手機（landscape gate，同 landscape.css）：星雲＝圓點模式（2026-07-06：文字/尺寸/線反向縮放、
  // pan/pinch/tap-zoom）、list＝3 sub-col 重排（2026-07-07：tab 進 header 列、alumni 左欄子分頁鈕）。
  // gate 一律併入「手機家族」JS 路徑（isMobileAtlas）：單選 tab / mobile 分頁 / mobile map⇄list 切換。
  // init 時決定一次即可 — 跨 gate 轉向由 orientation-reload 統一重載。
  const isLandscapeGateAtlas = SCCDHelpers.isLandscapeGate();
  const isMobileAtlas = SCCDHelpers.isMobileLayout();
  // 直向手機圓點星雲（2026-07-09 user「atlas 做成跟橫向手機一樣」）：直向也走圓點/方塊/zoom/tap 星雲，
  //   佈局從橫式寬橢圓改直式（stage W<H）。圓點模式＝isMobileAtlas（直向+橫向手機都圓點，桌面不變）；
  //   isPortraitDotAtlas 只給「直向專屬直式佈局係數」用（橫向 gate 維持原橫式係數）。
  const isPortraitDotAtlas = isMobileAtlas && !isLandscapeGateAtlas;
  // 手機星雲鋪滿 stage（user 2026-07-07「應該利用整個手機空間」）：0.78 預設縮放的四周留白是
  // 桌面呼吸邊距，手機小螢幕太浪費；layout 橢圓（HW 1.12＋鬆弛 clamp 收回邊界）本就以「佔滿 stage」
  // 鋪排，scale 1.0 = 內容貼滿。MIN 同步 1.0 → 預設視圖照舊鎖定不可拖、zoom in 才解鎖。直向手機同套。
  const minScaleAtlas = isMobileAtlas ? 1.0 : MIN_SCALE;
  const defaultScaleAtlas = isMobileAtlas ? 1.0 : SCALE_DEFAULT;
  /** @type {(sel: string) => HTMLElement | null} */
  const $  = (sel) => root.querySelector(sel);
  /** @type {(sel: string) => NodeListOf<HTMLElement>} */
  const $$ = (sel) => root.querySelectorAll(sel);

  const main = $('#atlas-main');
  if (!main) return;

  const stage   = $('#atlas-stage');
  const zoomEl  = $('#atlas-zoom');
  const content = $('#atlas-content');
  const detail  = $('#atlas-detail');
  if (!stage || !zoomEl || !content || !detail) return;

  // ── 直式轉向提示（星雲 view 蓋著）：設定＋進場搶在 await 資料／建星雲之前（同其他頁 hero 一換頁就動，user 2026-11-05）──
  const rotateHint = $('#atlas-rotate-hint');
  // 提示 icon／文字塊（兩行同一遮罩，HTML .atlas-rotate-hint-clip）各自 clip-reveal：進頁跟切換鈕同拍進場、
  //   切 list 先退場再收起、切回星雲進場（user 2026-10-29）
  const hintParts = rotateHint ? [...rotateHint.querySelectorAll('.atlas-rotate-hint-clip > *')] : [];
  // 英中兩張字卡（比照 COMING SOON hero，進頁抽一次，user 2026-11-05）：各自在安全區內隨機落點（--x／--y，navigation.css
  // .rotate-hint-stack；一張 y 0–0.35、一張 0.65–1＝不互疊；誰上誰下每次隨機，user 2026-11-05）、各自 2–5°（傾角掛遮罩）、三原色隨機兩張同一色
  const hintColor = SCCDHelpers.getRandomAccentColor();
  const hintTopFirst = Math.random() < 0.5;   // 英文在上段或下段
  rotateHint?.querySelectorAll('.atlas-rotate-hint-clip').forEach((c, i) => {
    /** @type {HTMLElement} */ (c).style.setProperty('--x', Math.random().toFixed(3));
    /** @type {HTMLElement} */ (c).style.setProperty('--y', (((i === 0) === hintTopFirst ? 0 : 0.65) + Math.random() * 0.35).toFixed(3));
    /** @type {HTMLElement} */ (c).style.rotate = `${((2 + Math.random() * 3) * (Math.random() < 0.5 ? -1 : 1)).toFixed(2)}deg`;   // 2–5°、正負隨機（user 2026-11-05 嫌 ±3 太小）
    /** @type {HTMLElement} */ (c.firstElementChild).style.background = hintColor;
  });
  // 字卡跟左下切換鈕星雲那半同色（user 2026-11-17）：鈕的 --layout-bg 在這裡就寫——鈕跟提示同拍進場，
  // 等 init 後段綁事件時才寫＝先露 CSS 預設色
  const layoutMapOpt = /** @type {HTMLElement|null} */ ($('#atlas-layout-btn .atlas-layout-opt[data-view="map"]'));
  layoutMapOpt?.style.setProperty('--layout-bg', hintColor);
  const hintShown = () => !!rotateHint && !rotateHint.hidden && rotateHint.getClientRects().length > 0;
  // 換行的卡（xl 英文在手機兩行）框收到最寬那行（同 COMING SOON hugWidestLine）；後台字晚到／字型到了重收（藏著＝量不到，進場時再收）
  const hugHint = () => { if (hintShown()) hintParts.forEach(el => hugWidestLine(/** @type {HTMLElement} */ (el))); };
  if (rotateHint) new MutationObserver(hugHint).observe(rotateHint, { childList: true, characterData: true, subtree: true });
  document.fonts?.ready.then(hugHint);
  const REVEAL_BEZIER = 'cubic-bezier(0.215, 0.61, 0.355, 1)';   // ≈ power3.out（atlas 分類 tab CSS 進場同一組）
  // 進場走 WAAPI（compositor）：init 接著要 await 資料＋同步建整片星雲，GSAP 每幀靠主線程＝前段掉格、看起來頓一下才跳出
  //（user 2026-11-05「delay 一下再出現、卡卡的」）。曲線＝atlas 分類 tab CSS 進場同一組（≈power3.out）、時長 MOTION.MIN（全站速度規則：小字小鈕＝下限）、間隔 0.05
  function playHintEnter() {
    if (!hintShown()) return;
    // 切回星雲時鈕那半可能已換色（hover／點擊重抽）→ 每次進場對一次
    const btnColor = layoutMapOpt?.style.getPropertyValue('--layout-bg');
    if (btnColor) hintParts.forEach(el => { /** @type {HTMLElement} */ (el).style.background = btnColor; });
    hugHint();
    hintParts.forEach((el, i) => {
      if (typeof gsap !== 'undefined') { gsap.killTweensOf(el); gsap.set(el, { clearProps: 'transform' }); }   // 退場 tween／GSAP 快取清掉，終態交給 inline
      el.getAnimations().forEach(a => a.cancel());
      el.style.transform = 'none';
      if (prefersReducedMotion()) return;
      const { xPercent, yPercent } = revealHidden();   // 四向隨機（遮罩＝卡自己的框，width: max-content）
      el.animate([{ transform: `translate(${xPercent}%, ${yPercent}%)` }, { transform: 'none' }],
        { duration: MOTION.MIN * 1000, delay: i * 50, easing: REVEAL_BEZIER, fill: 'backwards' });
    });
  }
  // 退場前把還在跑的 WAAPI 進場凍在當下位置（GSAP 接手從那裡收；不凍＝WAAPI 蓋住 inline、退場看不到）
  const freezeHintEnter = () => hintParts.forEach(el => el.getAnimations().forEach(a => {
    if (typeof gsap !== 'undefined') gsap.set(el, { clearProps: 'transform' });
    a.commitStyles(); a.cancel();
  }));
  if (root === document && isMobileAtlas) playHintEnter();   // 直式才顯示（CSS）；切 list／橫向由 hintShown 擋
  // 左下切換鈕跟提示同拍進場（user 2026-11-05）：同走 WAAPI、四向隨機＋新角；可點（.atlas-layout-revealed）等事件綁好、
  // revealFilters → showLayoutBtn 才加，那時不重播（dataset.earlyIn）。原本手機 revealFilters 在 init 中途同步跑、GSAP 被後段同步工作吃掉前面的格＝跳出來
  if (root === document && isMobileAtlas && hintShown()) {
    const lb = $('#atlas-layout-btn');
    const li = /** @type {HTMLElement|null} */ (lb?.querySelector('.atlas-layout-inner') ?? null);
    if (lb && li) {
      lb.style.transition = 'none';   // 藏著時直接設角（同 showLayoutBtn）
      lb.style.rotate = `${randomSpinAngle(0)}deg`;
      void lb.offsetWidth;
      lb.style.transition = '';
      li.style.transform = 'none';
      if (!prefersReducedMotion()) {
        const { xPercent, yPercent } = revealHidden();
        li.animate([{ transform: `translate(${xPercent}%, ${yPercent}%)` }, { transform: 'none' }],
          { duration: MOTION.MIN * 1000, easing: REVEAL_BEZIER, fill: 'backwards' });
      }
      lb.dataset.earlyIn = '1';
    }
    // 離頁退場也在這裡先註冊（init 最後那支 await 資料／建完才註冊＝資料慢時中途離頁沒有退場）：
    // 提示字卡四向隨機沉回遮罩（同切 list）＋切換鈕收（同 hideLayoutBtn）；WAAPI 進場還在跑＝先凍在當下位置
    registerPageExit(() => {
      if (!hintShown() || typeof gsap === 'undefined') return Promise.resolve();
      freezeHintEnter();
      if (lb && li) {
        lb.classList.remove('atlas-layout-revealed');
        li.getAnimations().forEach(a => { gsap.set(li, { clearProps: 'transform' }); a.commitStyles(); a.cancel(); });
        gsap.to(li, { ...revealHidden(), duration: DUR.base, ease: EASE.exit, overwrite: true });
      }
      return new Promise(resolve => {
        gsap.to(hintParts, { ...hidden4(hintParts), duration: DUR.slow, ease: EASE.exitSoft, stagger: 0.05, overwrite: true, onComplete: resolve });
      });
    });
  }

  // 進頁流暢度（2026-09-08 桌面；2026-09-15 手機跟進）：把 span 提為合成層（見 atlas.css
  // #atlas-stage.atlas-layered）→ tickFloat 每 tick 對 ~430 個 label 寫 transform 只更新 property tree、
  // 零 CPU raster。手機 CDP 實測（6x throttle）不 promote 時 94% 主執行緒在重繪、p50 幀 ~510ms＝同根因。
  // zoom 後文字清晰由 markZoomActive 的 demote→double-rAF re-promote 重 raster 負責（桌面手機同套）。
  stage.classList.add('atlas-layered');

  // 渲染完成前擋 header mode btn（user 2026-08-10）：資料載入＋build＋intro 點燈期間切 mode
  // 會對半成品節點跑主題重繪。intro 完成（revealFilters）解鎖；提早離頁由 cleanup 解鎖。
  // 只 gate routed atlas 頁（root===document）；idle-standby overlay 的 init 不動別頁的按鈕。
  // pointer-events 走 body class + CSS（buttons.css）：header 是 async fetch，initAtlas 跑到這裡時
  // .theme-toggle-btn 可能還沒進 DOM，直接對按鈕設 inline 會 no-op → body class 讓晚到的按鈕也被擋。
  // disabled 屬性照設（a11y／鍵盤），按鈕已存在時同步。
  const gateModeBtn = root === document;
  // 待機紙（idle-standby overlay）＝只看不互動：不建 list 副標／換 view 色塊（每節點多 ~5 個 DOM、共 ~2500），
  // 不綁 hover／縮放／拖曳。節點越少，切回分頁時星雲越快畫出來（user 2026-10-06）。
  const standbyRoot = root !== document;
  const setModeBtnEnabled = (on) => {
    document.body.classList.toggle('atlas-mode-gate', !on);
    document.querySelectorAll('.theme-toggle-btn').forEach((btn) => {
      /** @type {HTMLButtonElement} */ (btn).disabled = !on;
    });
  };
  if (gateModeBtn) {
    setModeBtnEnabled(false);
    cleanupFns.push(() => setModeBtnEnabled(true));
  }

  // ── 載入資料（Directus，各自有本地 fallback；workshops/industry 暫讀本地，見 atlas-source.js）──
  const { facultyFormer, workshops, industry, companies, employment, careers } =
    await loadAtlasData();
  // 職業輪播：後台 alumni_careers（無假資料 fallback；CMS 取不到就空、輪播不顯示）
  const careersList = careers || [];

  // ── 建構 items ──────────────────────────────────────
  const items = [];
  const groups = new Map();
  const countryIndex = new Map();   // 國家 ISO(大寫) → D itemId
  let idCounter = 0;
  const uid = (prefix) => `${prefix}-${++idCounter}`;

  // ── D 國家節點：只為「真實出現在資料裡的國家」建節點（無固定清單）─────────────
  // 來源 = 帶 country 的 item：系友就職 em + 工作營/產學夥伴 guest。ISO(大寫) 當 key、countryName 取顯示名。
  // 好處：① 沒人在的國家不會變孤兒節點 ② 不限 9 國 ③ Directus 一更新 country 就自動長出/連上節點。
  const collectIso = (set, code) => { if (code) set.add(String(code).toUpperCase()); };
  // guest → 「單位」清單（多 org 展開）：有 org（新 orgs[] 多單位，或 legacy 單欄）→ 每個 org 一個單位（名=org、
  //   國=orgCountry）；無 org（機構本身當 guest，含本地 name shape）→ 一個單位（名=guest 名、國=guest country）。
  //   取代舊 guestEn/guestZh/guestUnitIso 單一版；node 顯示的是「單位」，藝術家（orgEn 是職稱、無 orgCountry、無 orgs）
  //   → 單位國碼 null → 下方 canon 過濾掉（user 2026-09-07：只抓有單位國碼者，個人 country 保留於資料但不進圖譜）。
  const guestUnits = (g) => {
    const orgs = guestOrgs(g);
    if (orgs.length) return orgs.map(o => ({ en: o.en || o.zh, zh: o.zh || o.en, iso: o.country }));
    const en = g.name || g.nameEn || g.affiliation || '';
    const zh = g.name_zh || g.nameZh || g.affiliation_zh || '';
    return (en || zh) ? [{ en, zh, iso: g.country }] : [];
  };
  const usedIsos = new Set();
  (employment || []).forEach(em => collectIso(usedIsos, em.country));
  (workshops || []).forEach(yg => (yg.items || []).forEach(ws => (ws.guests || []).forEach(g => guestUnits(g).forEach(u => collectIso(usedIsos, u.iso)))));
  (industry  || []).forEach(yg => (yg.items || []).forEach(ind => (ind.guests || []).forEach(g => guestUnits(g).forEach(u => collectIso(usedIsos, u.iso)))));
  usedIsos.forEach(iso => {
    const it = {
      id: uid('country'), category: 'D',
      textEn: countryName(iso, 'en'), textZh: countryName(iso, 'zh'),
      labelEn: 'Country', labelZh: '國家',
      detail: '本系師生與合作對象足跡所及之國家。',
      groups: [], cityKey: iso, countryIso: iso,
    };
    items.push(it);
    countryIndex.set(iso, it.id);
  });

  // A: 在職教師不進 World（user 2026-11-19「歷任老師不顯示目前正在任職的」）；prefix 'fc' 留在 FILTER_PREFIXES／intro 波次表裡，沒有節點＝no-op

  // A: 離職教師（別名 aka 以括號附在名字後：ZH 全形、EN 半形帶前導空格、單語 aka 兩行共用；同 guest 規則）
  // 在職教師刻意不帶 aka（見 faculty-source 註）——別名只出現在 atlas 離職者。
  const nameWithAka = (name, akaSame, akaOther, zh) => {
    const aka = akaSame || akaOther;
    if (!name || !aka) return name || '';
    return zh ? `${name}（${aka}）` : `${name} (${aka})`;
  };
  (facultyFormer || []).forEach(f => {
    if (!f.nameEn && !f.nameZh) return;
    const years = f.yearsActive ? `（${f.yearsActive}）` : '';
    const field = f.fieldZh || f.fieldEn || '';
    items.push({
      id: uid('ff'), category: 'A',
      textEn: nameWithAka(f.nameEn, f.akaEn, f.akaZh, false), textZh: nameWithAka(f.nameZh, f.akaZh, f.akaEn, true),
      labelEn: 'Former Faculty', labelZh: '離職教師',
      detail: `曾任職於本系${years}${field ? '，' + field + '領域' : ''}。`,
      groups: [], cityKey: null,
      _titleEn: f.titleEn || '', _titleZh: f.titleZh || '', _countryCode: f.titleCountry || '', _nameCountry: f.country || '',
    });
  });

  // 講座講者（原 A: lec）已從 atlas 移除（2026-06-07 user 指定 partners 只含 工作營 / 產學 / 體驗營）。
  // 體驗營（experience camp, prefix 'ec'）佔位中：等「體驗營合作單位」資料檔（比照 workshops.json 的
  // year → items → guests 結構）到位後，在此新增 seeding 區塊：uid('ec') / category 'C' /
  // labelEn 'Experience Camp Partner'、_listTypeEn/Zh 取 PARTNER_TYPES.ec、cityKey 對 canonical 城市。
  // 目前無 ec 節點，partners filter 實質顯示 工作營 + 產學。

  // C: 工作營合作單位（國家 = 該單位自己的 country，不是工作營舉辦地點）
  // guest 欄名雙 shape 與多 org 展開都收斂在 guestUnits(g)（見上）：本地 workshops.json＝name/name_zh（name 即單位名）；
  // Directus activities guests repeater＝nameEn/Zh（人名）+ orgs[]（多單位，或 legacy orgEn/Zh）→ 每個 org 一顆 chip。
  // （08-26 踩坑：只讀 name/affiliation → 後台一有樣本資料就整類 0 顆、partners 欄整欄消失）
  // 同一單位跨多場次（Directus 真資料常見）→ 共用同一顆 chip、只把 id 加進各場次 group。
  // ⚠️ key 正規化（trim＋收合空白＋小寫）＋**不含來源前綴**＝工作營/產學跨類同單位也只渲一顆（user 09-04：partners 重複機構只留一個）
  const normPart = (/** @type {string} */ s) => (s || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const seenPartnerChip = new Map();
  (workshops || []).forEach(yearGroup => {
    (yearGroup.items || []).forEach(ws => {
      const wsGroupId = ws.id;
      if (!wsGroupId) return;
      const dt = (ws.descriptionZh || ws.description || ws.intro_zh || ws.intro || '').trim().slice(0, 140) ||
                 '本系與外部單位合作之工作營。';
      const memberIds = [];

      (ws.guests || []).forEach(g => guestUnits(g).forEach(u => {
        const en = u.en, zh = u.zh;
        if (!en && !zh) return;
        // cityKey = 該「單位」國碼(ISO 大寫)＝org 的 orgCountry、機構本身當 guest 用 country（見 guestUnits），連到同 ISO 的 D 節點；
        //   非單位（藝術家：無 orgCountry / 無 orgs）→ canon null → 不進 pool。_countryCode 同源給 list 副標。
        const canon = u.iso ? String(u.iso).toUpperCase() : null;
        if (!canon) return;   // 只抓有「單位國碼」的合作單位（user 2026-09-07：只抓單位；node + list 欄同源一起排除）
        const dupKey = `${normPart(en)}|${normPart(zh)}`;
        const dup = seenPartnerChip.get(dupKey);
        if (dup) { if (!dup.groups.includes(wsGroupId)) dup.groups.push(wsGroupId); if (!memberIds.includes(dup.id)) memberIds.push(dup.id); return; }
        const it = {
          id: uid('wsg'), category: 'C',
          textEn: en, textZh: zh,
          labelEn: 'Workshops', labelZh: '工作營',   // 離線 fallback 對齊 act.workshop（D 卡列與 activities 同源）
          detail: dt, groups: [wsGroupId], cityKey: canon, _countryCode: u.iso || '',
        };
        items.push(it);
        memberIds.push(it.id);
        seenPartnerChip.set(dupKey, it);
      }));

      // 國家節點「不」掛進工作營 group（2026-08-10 拆除舊跨國連結）：多國工作營會讓 hover 台灣
      // 列出/高亮新加坡的 guest（「item 有兩個國家」，user 打回）。國家與 item 的關聯只走
      // itemNeighbors（cityKey 連線），hover 國家＝只顯示自己國家的 item。
      groups.set(wsGroupId, { detail: dt, members: memberIds });
    });
  });

  // C: 產學合作公司（國家 = 該公司自己的 country；industry.json 目前無 country 欄 → 留 null 不連，
  //   等 activities 上 Directus 帶 country 後自動連到正確國家）
  (industry || []).forEach(yearGroup => {
    (yearGroup.items || []).forEach(ind => {
      const indGroupId = ind.id;
      if (!indGroupId) return;
      const dt = '本系產學合作計畫，與業界共同推動實務研究與創新設計。';
      const memberIds = [];
      (ind.guests || []).forEach(g => guestUnits(g).forEach(u => {   // 多 org 展開（見 workshops 段註解）
        const en = u.en, zh = u.zh;
        if (!en && !zh) return;
        const canon = u.iso ? String(u.iso).toUpperCase() : null;
        if (!canon) return;   // 只抓有「單位國碼」的合作單位（user 2026-09-07：只抓單位；node + list 欄同源一起排除）
        const dupKey = `${normPart(en)}|${normPart(zh)}`;
        const dup = seenPartnerChip.get(dupKey);
        if (dup) { if (!dup.groups.includes(indGroupId)) dup.groups.push(indGroupId); if (!memberIds.includes(dup.id)) memberIds.push(dup.id); return; }
        const it = {
          id: uid('ind'), category: 'C',
          textEn: en, textZh: zh,
          labelEn: 'Industry Partnerships', labelZh: '產學合作',   // 離線 fallback 對齊 act.industry
          detail: dt, groups: [indGroupId], cityKey: canon, _countryCode: u.iso || '',
        };
        items.push(it);
        memberIds.push(it.id);
        seenPartnerChip.set(dupKey, it);
      }));
      // 同 workshops：國家節點不掛進 group（見上方 2026-08-10 註解）
      if (memberIds.length > 0) groups.set(indGroupId, { detail: dt, members: memberIds });
    });
  });

  // B: 系友任職企業（無城市資料）；同名（＋同國）只渲一顆（user 09-04：不重複渲染已有 item）
  const seenCompany = new Set();
  (companies || []).forEach(c => {
    if (!c.nameEn && !c.nameZh && !c.name) return;
    const en = c.nameEn || c.name || '', zh = c.nameZh || '';
    const key = `${normPart(en)}|${normPart(zh)}|${normPart(c.country)}`;
    if (seenCompany.has(key)) return;
    seenCompany.add(key);
    items.push({
      id: uid('co'), category: 'B',
      textEn: en, textZh: zh,
      labelEn: 'Alumni Employer', labelZh: '系友任職企業',
      detail: '本系畢業生曾任職、實習或合作之企業。',
      groups: [], cityKey: null, _countryCode: c.country || '',
    });
  });

  // C 風格 floating chip：系友就職企業（橢圓 ring 外、有 cityKey 跟著城市 relocate）
  // 用 category 'C' 視覺上跟 Partners 同（colored text、無 chip bg、小軌道、有連到城市的線）
  // prefix 'em' 註冊在 FILTER_PREFIXES.alumni → alumni btn / employ subchip 控制顯隱
  // 資料源 alumni_employment（loadAtlasData.employment）含 country(ISO-2 小寫)，連到同 ISO 的 D 節點 →
  //   線連到該國 D chip，城市 10s relocate 一起平移。國家節點由真實 country 動態生成（含 de/cz/it 等）。
  //   無假資料 fallback：CMS 取不到就空、不顯示 em chips。
  const seenEmploy = new Set();
  (employment || []).forEach(em => {
    if (!em.textEn && !em.textZh) return;
    // 同名＋同國只渲一顆（user 09-04）：含 country 才不會把「同名企業在不同國家」誤併（各連不同 D 節點）
    const key = `${normPart(em.textEn)}|${normPart(em.textZh)}|${normPart(em.country)}`;
    if (seenEmploy.has(key)) return;
    seenEmploy.add(key);
    // cityKey = country ISO(大寫)，連到同 ISO 的 D 節點
    // _countryCode = 後台真實國碼，list「就職」副標用它經 countryName 顯示真名
    const cityKey = em.country ? String(em.country).toUpperCase() : null;
    items.push({
      id: uid('em'), category: 'C',
      textEn: em.textEn, textZh: em.textZh,
      // 與 hover 卡片說明（Joined by Alumni／系友就職）同用語（user 2026-08-11）
      labelEn: 'Joined by Alumni', labelZh: '系友就職',
      detail: '本系畢業生就職之企業。',
      groups: [], cityKey, _countryCode: em.country || '',
    });
  });

  // 同一家同時是「就職」跟「合作單位」（同國、英文名相同；沒英文名才比中文——後台兩邊的中文偶有異體字）→ 互記 _twin：
  // 星雲上只出一顆（setRevealedCountry）、國家卡那列標兩個分類（detailCats）。list 兩欄照列（那邊本來就是兩個分類各一列）（user 2026-11-16）
  const twinKey = (/** @type {any} */ it) => `${normPart(it.textEn) || normPart(it.textZh)}|${it.cityKey}`;
  const partnerByKey = new Map(items.filter(it => /^(wsg|ind)-/.test(it.id) && it.cityKey).map(it => [twinKey(it), it]));
  items.forEach((/** @type {any} */ it) => {
    const p = String(it.id).startsWith('em-') && it.cityKey && partnerByKey.get(twinKey(it));
    if (p) { it._twin = p; p._twin = it; }
  });

  if (items.length === 0) {
    console.warn('[Atlas] No items');
    return;
  }

  // cityKey 只在能解析出真實國家時才有值（em 真 ISO / workshop 真城市）；對不到的留 null = 不連節點。
  // 不再隨機補假國家（原 USE_FAKE_CITY_FILL，2026-06-23 移除）。

  // ── List view 副標資料 ─────────
  // faculty: 真實職稱 / alumni em + partners: 該單位真實國家(ISO→名)
  items.forEach(item => {
    if (item.category === 'D') return;
    const prefix = String(item.id).split('-')[0];
    const cat = Object.keys(FILTER_PREFIXES).find(k => FILTER_PREFIXES[k].includes(prefix));
    if (cat === 'faculty') {
      // 真實職稱當副標（在職取 titles[0]、離職取 titleEn/Zh；無職稱則副標留空）
      // 職稱是「單位/機構名稱」且後台有填 country 時，名稱後面用（國家）標註（純職稱如「藝術家」country 留空不標）
      item._listSubEn = item._titleEn || '';
      item._listSubZh = item._titleZh || '';
      if (item._countryCode) {   // 全站同一表示法（country-names.js withCountry）：只有一種語言的職稱＝國碼國名並排
        ({ en: item._listSubEn, zh: item._listSubZh } = withCountry(item._countryCode, item._listSubEn, item._listSubZh));
      }
    } else if (cat === 'alumni') {
      // co-* (橢圓 ring 企業) → host（Hosting subchip 點掉 = 整圈消失）
      // em-* (橢圓外 floating chip) → employ（Employment subchip 點掉 = floating chip 全收）
      item._listSubGroup = prefix === 'em' ? 'employ' : 'host';
      // co/em 都用後台真實 country code 當副標；不再用 cityKey（受 9 國限制 + 對不到時無值）
      //   EN 顯示 ISO 兩碼（跟 faculty/activities 慣例一致，見 reference_guest_country_field_iso_display）、ZH 顯示中文全名
      if (item._countryCode) {
        item._listSubEn = item._countryCode.toUpperCase();
        item._listSubZh = countryName(item._countryCode, 'zh');
      }
    } else if (cat === 'partners') {
      const type = PARTNER_TYPES[prefix];
      if (type) {
        item._listTypeEn = type.en;
        item._listTypeZh = type.zh;
      }
      // 國家副標 = 該單位自己的 country（後台真實國碼；不受 9 國 cityKey 限制；同 em 作法）
      //   沒有 country 就不顯示，不亂填假國家；EN 顯示 ISO 兩碼、ZH 顯示中文全名（同上）
      if (item._countryCode) {
        item._listCountryEn = item._countryCode.toUpperCase();
        item._listCountryZh = countryName(item._countryCode, 'zh');
      }
    }
  });

  // 顏色配置：
  //   D 國家 = 黑字 + 隨機三原色 chip 底
  //   B 系友任職企業 = 黑字 + 隨機三原色 chip 底（30 個企業組成中環橢圓；2026-06-07 由黑底白字改隨機三原色）
  //   其他 A/C item 各自獨立隨機挑三原色（連線 stroke 沿用 item.color）
  items.forEach(item => {
    if (item.category === 'D') {
      item.color = COLOR_BLACK;
      item.bgColor = SCCDHelpers.getRandomAccentColor();
    } else if (item.category === 'B') {
      item.color = COLOR_BLACK;
      item.bgColor = SCCDHelpers.getRandomAccentColor();
    } else {
      item.color = SCCDHelpers.getRandomAccentColor();
    }
  });

  // ── 計算佈局（seeded random，同一個 viewport 每次重整都是相同位置）─
  const W = stage.clientWidth  || window.innerWidth;
  const H = stage.clientHeight || (window.innerHeight - 80);
  const cx = W / 2, cy = H / 2;
  const srand = mulberry32(LAYOUT_SEED);
  // 教師以外的 item 左右往內收（user 2026-11-16，只給桌面、同人名收成圓；上下不動）：
  // ① 國家方塊＋主持環：左右邊界＝logo 右緣＋32（11-16 定案時＝library 灰卡左緣；11-18 起 library 改成左右同距、這裡沒跟）、右邊對稱
  //    ＝本頁 list 框的左右（layoutListBox）。SIDE_REACH＝畫面中線到那條線的距離，換回佈局座標（整層 ×defaultScaleAtlas）；
  //    手機 null＝各自原本的算法。桌面 stage 吃滿視窗＝stage 座標就是螢幕座標
  // ② 國家底下的 item（C）：離中線的 x 乘 SIDE_SHRINK（要再收／放回去改這一個數）
  const SIDE_REACH = isMobileAtlas ? null : Math.max(240, W / 2 - (60 + SCCDHelpers.headerGeom().logoSm + 32)) / defaultScaleAtlas;
  // 上下同理（user 2026-12-04「上 padding 對齊 menu btn 的中綫，以這個去鏡像底部」）：國家方塊的上下邊界＝menu 鈕中線、下面鏡像；
  //   VERT_REACH＝畫面中線到那條線的距離（佈局座標）。原本是離畫面邊 18（960 高時方塊最高到 ~46、伸進 header 帶）。手機 null＝照舊
  const VERT_REACH = isMobileAtlas ? null : (H / 2 - SCCDHelpers.headerGeom().mid) / defaultScaleAtlas;
  const SIDE_SHRINK = isMobileAtlas ? 1 : 0.88;

  // 人名收成圓：桌面＋橫向手機（user 2026-11-17「跟 pc 一樣、中間是一個圓」）；直向手機／iPad 直拿照舊鋪滿。
  // 橫向手機是圓點星雲：鬆弛用圓點大小不用字寬（字寬鬆弛會把小畫面的圓推成寬橢圓）、圓要貼到 stage 上下邊
  //（上＝logo 中線、下對稱，atlas.css #atlas-stage）→ 教師的邊距只留 wobble 7＋圓點半徑 5
  const DOT_EDGE = 12;
  const circleDots = SCCDHelpers.isLandscapePhone();
  layoutItems(items, W, H, srand, !isMobileAtlas || circleDots, circleDots ? DOT_EDGE : 0);

  // 橫向 gate（scale 1.0 無 0.78 邊距吸收）：A/C anchor 夾進安全邊 —— 自身小軌道（gate 上限 rx 28）+
  // wobble ±7 + 圓點半徑會把貼邊 anchor 推出畫面（user 2026-07-07「不要超出畫面為原則」）。
  // EDGE = rx 上限 28 + wobble 7 + 圓點 5（與下方 gate 軌道半徑常數同步）。
  // B 環有 fitLimit 夾制、D 城市走 orbit/relocate 自帶 clamp，都不用管。
  // 直向手機同樣夾邊（2026-07-09 圓點星雲直式：scale 1.0 無 0.78 邊距吸收，貼邊 anchor 會出界）。
  if (isMobileAtlas) {
    const EDGE = 40;
    items.forEach(it => {
      if (it.category === 'B' || it.category === 'D') return;
      const e = (circleDots && it.category === 'A') ? DOT_EDGE : EDGE;   // 教師沒有小軌道、只有 wobble → 圓貼邊
      it.x = Math.max(e, Math.min(W - e, it.x));
      it.y = Math.max(e, Math.min(H - e, it.y));
    });
  } else {
    // 桌面出界防護（user 09-04「不要讓 item 出現在畫面外」）：label 從 anchor 單側延伸
    //   （A / 右半 C 往右＝left:0；左半 C 往左＝atlas-side-left right:0）→ 貼邊長名會延伸出畫面。
    //   anchor 雖夾在 layoutItems 的 [pad, W-pad]、scale 0.78 也留邊距，但長 label 仍可能超出 →
    //   依延伸方向＋估計寬 _estW 夾 anchor，使估計 text box 落在 [ATLAS_PAD, W-ATLAS_PAD]（scale 後穩在畫面內）。
    const ATLAS_PAD = 26;   // = layoutItems 的 pad
    items.forEach(it => {
      if (it.category === 'B' || it.category === 'D') return;
      if (it.category === 'C') it.x = cx + (it.x - cx) * SIDE_SHRINK;
      const w = it._estW || 0;
      const extendsLeft = (it.category === 'C' && it.x < cx);   // 與 render 端 side 判準（item.x < cx）一致
      it.x = extendsLeft ? Math.max(ATLAS_PAD + w, it.x) : Math.min(W - ATLAS_PAD - w, it.x);
      it.x = Math.max(ATLAS_PAD, Math.min(W - ATLAS_PAD, it.x));   // 極寬 chip 保底貼邊
    });
  }

  // ── 城市軌道（土星環式：所有軌道大小、tilt、aspect 接近，集中在外環）─
  // ⚠️ 真正控制城市位置/分佈的是這些常數，不是上方 layoutItems 的 CITY_DIST_*（那些已被 orbit 覆寫）
  // 設計目標：
  // - RX_MIN_F 高 → 沒有「靠近中心」的小軌道，避免 city 落在中間
  // - RX_MIN/MAX_F 範圍窄 → 軌道半徑差異 = 環厚度
  // - ASPECT_MIN 夠高 → 即使 city 在 orbit 短軸頂端也離中心夠遠（min(rx,ry) >= aspect_min × rx_min × halfW）
  // - TILT_MAX 小 → 所有軌道傾在接近同一平面（土星環 = 共平面）
  const orbitRand = mulberry32(LAYOUT_SEED ^ 0x0B17A1);
  const halfW = W / 2;
  const halfH = H / 2;

  // ── B 企業環：30 個系友任職企業均勻分佈在橢圓上（黑底白字 + 單一橢圓 stroke 當底綫）
  //    位置覆寫 layoutItems 的 scatter（B 已在 layoutItems 內排除）
  //    從正上方 -π/2 起算，順時針排列，視覺上首尾相接乾淨閉合
  //    整圈共用單一 _orbit（同 period / dir）→ tickFloat Phase 1 自動驅動，30 個 item 同步繞行如剛體
  // RX/RY 補償 SCALE_DEFAULT 0.78：layout 大於 viewport 沒關係，scale 後落在畫面 85vw
  //   螢幕橢圓寬 = RX_F × 2 × halfW × scale；1.20 ≈ 94vw 視覺寬度（往兩側多擴一些）
  // 直向手機（2026-07-09 圓點星雲直式）：stage W<H，環改「豎橢圓」——RX_F 收窄不左右出界（halfW×0.82≈環寬 85vw）、
  //   RY_F 放大讓環豎向鋪滿（見下）。橫向 gate / 桌面維持原橫式寬橢圓 RX_F 1.20。
  const COMPANY_ELLIPSE_RX_F = isPortraitDotAtlas ? 0.82 : 1.20;   // 半長軸 = halfW × 係數（桌面不吃這個，見下 COMPANY_ELLIPSE_RX）
  // RY 從極扁 0.38（aspect 6.3）放寬到 0.65（aspect 3.7）：
  // 扁橢圓的 cap 半徑 = ry²/rx；30 chip 等弧分佈時 cap 區塞 4-5 個 chip，半徑太小會視覺擠成一堆
  // 0.65 cap 半徑 ~92px，chip 在 cap 有物理空間散開
  // 橫向 gate（scale 1.0、halfH 僅 ~160）：0.65·halfH + zigzag 85 + chip 半高會豎向出界
  // （user 2026-07-07「不要超出畫面為原則」）→ RY 收 0.5、zigzag 深度減半（下方常數同步）
  // 直向手機豎橢圓：RY_F 0.82（halfH 大 → 環豎向鋪滿高 stage）＝直式主軸；橫向 gate 0.5（矮）、桌面 0.65
  const COMPANY_ELLIPSE_RY_F = isPortraitDotAtlas ? 0.82 : (isLandscapeGateAtlas ? 0.5 : 0.65);  // 半短軸
  // 桌面：環寬跟 SIDE_REACH 走——chip 中心到邊界留半顆 chip（~48）；chip 的外緣不出邊界由每幀的 fitLimitX 夾（寬 chip 轉到最外側才收）
  const COMPANY_ELLIPSE_RX   = SIDE_REACH ? SIDE_REACH - 48 : halfW * COMPANY_ELLIPSE_RX_F;
  const COMPANY_ELLIPSE_RY   = halfH * COMPANY_ELLIPSE_RY_F;
  const COMPANY_RING_PERIOD  = 100;           // 全圈一輪 100 秒（user 持續要慢化：16s → 40s → 70s → 100s）
  const COMPANY_RING_DIR     = -1;            // -1 逆時針（user 指定方向）
  // 蹺蹺板 z-tilt：橢圓整圈緩慢左右搖晃，左邊上→右邊下、左邊下→右邊上
  // 幅度小（半長軸大時 ±°·rx 位移很顯著，±1.5° 在 rx≈1150 仍有 ±30px）
  const COMPANY_RING_SEESAW_AMP    = 4 * Math.PI / 180; // ±4°
  const COMPANY_RING_SEESAW_PERIOD = 18;                   // 18s 一輪（緩慢搖晃）
  // Zigzag：相鄰 chip 在 local-y 交錯（奇偶決定方向）→ 整圈不是平滑橢圓而是鋸齒環
  //   深度每 chip seeded random 落在 [MIN, MAX]（layout px，會跟 scale 0.78 縮）→ 有的離環遠有的近，鋸齒不規則
  //   方向仍嚴格交替以保鋸齒感；要回平滑橢圓設 MIN=MAX=0；偶數 chip 數首尾接合無縫（目前 30 個）
  //   (user 2026-06-07：規則鋸齒 → 改不規則深淺)
  const COMPANY_RING_ZIGZAG_MIN    = isMobileAtlas ? 10 : 20;  // 手機（直向+橫向）淺鋸齒防出界；桌面 20
  const COMPANY_RING_ZIGZAG_MAX    = isMobileAtlas ? 40 : 85;
  const companyItems = items.filter(i => i.category === 'B');

  // Arc-length parametrization：cumU = ∫_0^θ ds/dθ dθ = 弧長函數（tipF 已拿掉，純 arc length）
  //   等 Δs 推進 → chip 沿橢圓周長均速（線速度恆定），不會在 tip 區聚集/減速
  //   B 環的 _ringFlow 用這個做 arc-equal speed flow（chip 共用 ds/dt，繞一圈時間 = period）
  const N_SAMPLES = 720;
  const dTheta = (Math.PI * 2) / N_SAMPLES;
  const cumU = new Float64Array(N_SAMPLES + 1);
  for (let i = 0; i < N_SAMPLES; i++) {
    const theta = i * dTheta;
    // ds/dθ for 實際位置 x = RX·sin(θ), y = -RY·cos(θ)（baseAngle 有 -π/2 偏移）
    //   dx/dθ = RX·cos(θ), dy/dθ = RY·sin(θ)
    const dsdtheta = Math.sqrt(
      (COMPANY_ELLIPSE_RX * Math.cos(theta)) ** 2 +
      (COMPANY_ELLIPSE_RY * Math.sin(theta)) ** 2
    );
    cumU[i + 1] = cumU[i] + dsdtheta * dTheta;
  }
  const totalU = cumU[N_SAMPLES];  // ellipse perimeter
  // u → θ：binary search + 線性內插
  function uToTheta(targetU) {
    let lo = 0, hi = N_SAMPLES;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumU[mid] < targetU) lo = mid + 1;
      else hi = mid;
    }
    const i = Math.max(1, lo);
    const a0 = cumU[i - 1], a1 = cumU[i];
    const t = a1 === a0 ? 0 : (targetU - a0) / (a1 - a0);
    return (i - 1 + t) * dTheta;
  }
  // Speed profile：dθ/dt ∝ (ds/dθ)^P，cumV = ∫(ds/dθ)^(-P) dθ
  //   P=0    equal-θ（cap 慢 flat 快、cap 密度 = 3.5× flat，原本設定）
  //   P=-0.5 半補償（chip 進 cap 角速度自動拉高 √3.5 倍 → 快點離開 cap；cap 密度 1.87×；carousel rhythm 還在）
  //   P=-1   arc-equal（ds/dt = const，完全不堆但 carousel 感弱）
  //   P 越負 → cap 越快、堆積越少、carousel rhythm 越弱
  const RING_SPEED_P = -1;
  const cumV = new Float64Array(N_SAMPLES + 1);
  for (let i = 0; i < N_SAMPLES; i++) {
    const theta = i * dTheta;
    // ds/dθ 同 cumU：補償實際位置的 -π/2 偏移
    const dsdtheta = Math.sqrt(
      (COMPANY_ELLIPSE_RX * Math.cos(theta)) ** 2 +
      (COMPANY_ELLIPSE_RY * Math.sin(theta)) ** 2
    );
    cumV[i + 1] = cumV[i] + dTheta * Math.pow(dsdtheta, -RING_SPEED_P);
  }
  const totalV = cumV[N_SAMPLES];
  function vToTheta(targetV) {
    let lo = 0, hi = N_SAMPLES;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumV[mid] < targetV) lo = mid + 1;
      else hi = mid;
    }
    const i = Math.max(1, lo);
    const a0 = cumV[i - 1], a1 = cumV[i];
    const t = a1 === a0 ? 0 : (targetV - a0) / (a1 - a0);
    return (i - 1 + t) * dTheta;
  }
  function thetaToV(theta) {
    const TWO_PI = Math.PI * 2;
    const wrapped = ((theta % TWO_PI) + TWO_PI) % TWO_PI;
    const iFloat = wrapped / dTheta;
    const i = Math.floor(iFloat);
    const iNext = Math.min(N_SAMPLES, i + 1);
    const frac = iFloat - i;
    return cumV[i] + frac * (cumV[iNext] - cumV[i]);
  }

  // Uniform arc-length 分佈：30 chip 沿橢圓周長均勻分散，每個 chip 間隔 = totalU / 30
  //   配 arc-equal flow → 永遠均勻 + 等速，沒有 cap 聚集問題
  const N_B = companyItems.length;
  const arcStep = totalU / N_B;
  // 鋸齒深度專用 seeded RNG（獨立 seed → 不影響其他 layout random）
  const zigzagRand = mulberry32(LAYOUT_SEED ^ 0x21927A6);
  // 環位打散（user 08-28）：資料序＝list 分頁序，環位若也照 idx 排＝「會出現在 list 當頁的那批」
  // 全擠同一段弧、morph 起飛像整片剝落 → 環位用 seeded shuffle 與資料序解耦（同 seed＝重載穩定）
  const ringSlotRand = mulberry32(LAYOUT_SEED ^ 0x5C0FFEE);
  const ringSlots = companyItems.map((_, i) => i);
  for (let i = ringSlots.length - 1; i > 0; i--) {
    const j = Math.floor(ringSlotRand() * (i + 1));
    [ringSlots[i], ringSlots[j]] = [ringSlots[j], ringSlots[i]];
  }

  companyItems.forEach((item, idx) => {
    // chip 初始位置 uniform 在 arc length 上分佈（視覺均勻）；flow 用 V-parameterization（inverse-speed k=2）
    const slot = ringSlots[idx];
    const s0 = slot * arcStep;
    const baseAngle = uToTheta(s0) - Math.PI / 2;
    const v0 = thetaToV(baseAngle + Math.PI / 2);
    item.x = cx + COMPANY_ELLIPSE_RX * Math.cos(baseAngle);
    item.y = cy + COMPANY_ELLIPSE_RY * Math.sin(baseAngle);
    item._companyRingIdx = slot;
    // 鋸齒：方向依「環位」奇偶嚴格交替（空間相鄰交替，與資料序無關）、幅度 seeded random → 不規則深淺
    item._zigzagY = (slot % 2 ? -1 : 1) *
      (COMPANY_RING_ZIGZAG_MIN + zigzagRand() * (COMPANY_RING_ZIGZAG_MAX - COMPANY_RING_ZIGZAG_MIN));
    item._initX = item.x;
    item._initY = item.y;
    item._orbit = {
      cx, cy,
      rx: COMPANY_ELLIPSE_RX,
      ry: COMPANY_ELLIPSE_RY,
      tilt: 0,
      cosT: 1,
      sinT: 0,
      v0,                       // 初始 V 位置（RING_SPEED_P 控制 cap/flat 速度差，見 cumV 註解）
      period:    COMPANY_RING_PERIOD,
      dir:       COMPANY_RING_DIR,
      tOffset:   0,
      pauseStart: null,
      _seesaw:   true,
      _ringFlow: true,
    };
  });

  // user 2026-09-01（第2輪）：item 維持鋪滿 viewport，城市**再往外擴散**到 0.78-scale 後的外緣呼吸帶
  //   （item 縮圖後密度往邊緣遞減，外圈最空）→ 內緣推更外 + bbox 放寬到近邊緣（layout 1.16×half ×0.78≈螢幕 0.90 半、
  //   仍留 ~10% chip 邊距不出界）。⚠️ 寬 viewport 下軌道太圓（ry 大）會被 H bbox 夾扁反而整體縮小落回中央 →
  //   aspect 維持橫扁土星環，靠 H cap 拉高 + tilt 讓部分軌道伸進頂/底。
  // user 2026-09-02（第3輪）：城市再往外「用掉 0.78-scale 的 22% 空邊」。實測 item 場到螢幕 ~0.77-0.88 半、
  //   城市卻只到 ~0.69-0.73（反而在 item 內側）＝orbit cap 太保守。cap 推到 1.22×half（layout；因整層再 ×0.78
  //   ＝螢幕 ~0.95 半、chip 8px 半仍不出界），環半徑常態抬到 ~0.93；tilt 加大讓外環伸向四角。
  //   ⚠️ 這是「環半徑」上限；11 顆城市散在各角度、任一瞬間仍非全部貼邊（要全部釘邊＝改逐城市貼框的 perimeter 佈局，非此 orbit 制）。
  //   ⚠️ 綁定的是 ORBIT_BBOX_H_MAX：aspect/tilt 一大 → 傾斜橢圓 bbox 變高撞 H cap → fitTiltedEllipse 等比縮小整環
  //   （rx 跟著縮回中間）。空邊左右(158px)＞上下(88px) → 要「扁而寬」的環伸到左右大空帶，不是圓/斜。
  const ORBIT_RX_MIN_F   = 1.18;              // 環內緣（floor 抬高＝整環常態貼外緣，不再有偏內的小環）
  const ORBIT_RX_MAX_F   = 1.40;              // 環外緣（bbox 會夾回畫面內）
  const ORBIT_ASPECT_MIN = 0.42;              // 扁環（ry 小 → rx 不被 H cap 綁、能長到 W cap 貼左右）
  const ORBIT_ASPECT_MAX = 0.56;
  const ORBIT_TILT_MAX   = Math.PI / 16;      // ±~11° 傾斜收回（tilt 大會撐高 bbox 撞 H cap 反而縮環）
  // bbox cap = 軌道最遠處不超過 viewport 邊（user 指定 15s 變化位置不能超過 viewport）；scale 0.78 有邊距餘裕：
  //   W 放到 1.24×half（螢幕 ~0.97）吃左右大空帶；H 1.16×half（螢幕 ~0.90）留頂/底 chip 邊距
  // 再夾到城市能到的範圍（＝下面 _cityReach 同式，18＝CITY_SCREEN_MARGIN）：1.24／1.16 是靠桌面 ×0.78 才落在邊界內，
  // 手機 scale 1 會超出 24%／16% → 國家整排貼在上下緣被夾住、又被左右鄰居推＝每幀互推互夾在抖（user 2026-11-17
  // 「跟 pc 不一樣」）。桌面寬走 SIDE_REACH、高走 VERT_REACH（12-04 起＝menu 鈕中線），不吃這兩個係數
  const ORBIT_BBOX_W_MAX = SIDE_REACH || Math.min(halfW * 1.24, (halfW - 18) / defaultScaleAtlas);   // 桌面＝左右邊界（SIDE_REACH）
  // 桌面上下＝VERT_REACH 再讓半顆方塊（同下面 _cityReachY）：軌道本身就不碰夾制、不會貼線卡住
  const ORBIT_BBOX_H_MAX = VERT_REACH ? VERT_REACH - 13 : Math.min(halfH * 1.16, (halfH - 18) / defaultScaleAtlas);

  // 旋轉後橢圓 bbox 半寬/半高 → 縮放到 viewport 內
  function fitTiltedEllipse(rx, ry, tilt) {
    const cT = Math.cos(tilt), sT = Math.sin(tilt);
    const bw = Math.sqrt((rx * cT) ** 2 + (ry * sT) ** 2);
    const bh = Math.sqrt((rx * sT) ** 2 + (ry * cT) ** 2);
    const sw = bw > ORBIT_BBOX_W_MAX ? ORBIT_BBOX_W_MAX / bw : 1;
    const sh = bh > ORBIT_BBOX_H_MAX ? ORBIT_BBOX_H_MAX / bh : 1;
    const s = Math.min(sw, sh);
    return { rx: rx * s, ry: ry * s };
  }

  const cityList = items.filter(i => i.category === 'D');
  // 城市初始位置最小距離（避免兩 city label 在 t=0 重疊）；超出 retry 上限就接受最後一次結果
  const CITY_MIN_INIT_DIST = 130;
  const CITY_INIT_MAX_RETRIES = 30;
  // 每幀防撞硬底線：tickFloat 保證任兩座城市中心永遠 ≥ 此距離（軌道各自漂移會把兩顆帶到一起甚至穿過 →
  //   chip 糊成一個、連線塌成 0 長度看不見＝user 2026-06-30 報的「國家/連線變少」真相）。漂到一起那刻沿
  //   連心軸把過近的對對推開，再夾回畫面內 → 城市永遠看得出 N 個、連線不消失，且不犧牲繞圈動態。
  const CITY_MIN_SEP = 100;
  // ⚠️ 城市邊界夾制要走「螢幕空間」：整層 #atlas-zoom ×defaultScaleAtlas(0.78) → 用邏輯 pad 直接夾會把城市
  //   困在螢幕 ~0.72 半（實測）＝空掉外圈 22% scale 邊、城市反在 item 內側（user 2026-09-02 報「還有很多空間沒用」）。
  //   改成「畫面邊往內留 chip 邊距 → 映射回邏輯座標」的上下限，城市才能貼到近畫面邊、用掉空邊。手機 scale 1.0 時退化＝一般邊夾。
  const CITY_SCREEN_MARGIN = 18;   // 螢幕 px：chip 半寬 + 呼吸（不出界，user：不要移動到畫面以外）
  // 桌面左右＝SIDE_REACH、上下＝VERT_REACH，各再讓半顆方塊（20 的方塊轉 35° 半對角 ~13）：方塊的邊不超過邊界
  const _cityReachX = SIDE_REACH ? SIDE_REACH - 13 : (W / 2 - CITY_SCREEN_MARGIN) / defaultScaleAtlas;
  const _cityReachY = VERT_REACH ? VERT_REACH - 13 : (H / 2 - CITY_SCREEN_MARGIN) / defaultScaleAtlas;
  const CITY_MIN_X = W / 2 - _cityReachX, CITY_MAX_X = W / 2 + _cityReachX;
  const CITY_MIN_Y = H / 2 - _cityReachY, CITY_MAX_Y = H / 2 + _cityReachY;

  // 產生「一整組」城市排列：每顆圍繞自己的均分基準角抖動 + 隨機 ellipse，整組 t=0 兩兩不重疊。
  // 同一套擺位演算法：init 用 1 次、下面的 relocate layout pool 用 N 次（只有一份邏輯，不重複）。
  function genCityLayout() {
    const placed = [];
    cityList.forEach((city, idx) => {
      const baseAngle = (idx / cityList.length) * Math.PI * 2;
      let attempt = 0;
      let chosen = null;
      while (attempt < CITY_INIT_MAX_RETRIES) {
        const angle0 = baseAngle + (orbitRand() - 0.5) * (Math.PI / 4.5);
        // 直向手機（2026-07-09）：城市改「豎橢圓環」上下分佈——rx 收窄、aspect>1 讓 ry>rx（環高>寬），
        //   城市沿豎橢圓周排＝縱向分佈、連線自然上下走。橫向/桌面維持橫扁共平面土星環（aspect<1）。
        let rx = isPortraitDotAtlas
          ? halfW * (0.42 + orbitRand() * 0.28)                                        // 直向窄環寬 0.42~0.70
          : halfW * (ORBIT_RX_MIN_F + orbitRand() * (ORBIT_RX_MAX_F - ORBIT_RX_MIN_F));
        const aspect = isPortraitDotAtlas
          ? (2.0 + orbitRand() * 1.0)                                                  // 直向豎橢圓 ry = rx × 2.0~3.0
          : (ORBIT_ASPECT_MIN + orbitRand() * (ORBIT_ASPECT_MAX - ORBIT_ASPECT_MIN));
        let ry = rx * aspect;
        if (SIDE_REACH) {
          // 桌面：左右收進 SIDE_REACH、上下照舊用到 H 上限——寬跟高各算各的。照上面的 rx×aspect 再等比縮進寬度上限，
          // 整環會連高度一起扁掉（國家全擠在中間一條）。兩個係數沿用上面抽的亂數：環厚（內緣／外緣）同原比例 1.18／1.40，
          // 高＝原本實際落在 H 上限的 0.68～0.96
          rx = SIDE_REACH * (ORBIT_RX_MIN_F / ORBIT_RX_MAX_F + (rx / halfW - ORBIT_RX_MIN_F) / ORBIT_RX_MAX_F);
          ry = ORBIT_BBOX_H_MAX * (0.68 + (aspect - ORBIT_ASPECT_MIN) * 2);
        }
        const tilt = (orbitRand() - 0.5) * 2 * ORBIT_TILT_MAX;
        ({ rx, ry } = fitTiltedEllipse(rx, ry, tilt));
        const cosT = Math.cos(tilt), sinT = Math.sin(tilt);
        const lx0 = Math.cos(angle0) * rx;
        const ly0 = Math.sin(angle0) * ry;
        const x = cx + lx0 * cosT - ly0 * sinT;
        const y = cy + lx0 * sinT + ly0 * cosT;
        // 檢查與這組內已擺好的 city 距離
        let tooClose = false;
        for (let j = 0; j < idx; j++) {
          const dx = x - placed[j].x, dy = y - placed[j].y;
          if (dx * dx + dy * dy < CITY_MIN_INIT_DIST * CITY_MIN_INIT_DIST) { tooClose = true; break; }
        }
        chosen = { baseAngle, angle0, rx, ry, tilt, cosT, sinT, x, y };
        if (!tooClose) break;
        attempt++;
      }
      placed.push(chosen);
    });
    return placed;
  }

  // 預先算 N 組排列，relocate 每次挑一組套用。每個 slot 取「12 組隨機排列裡最分散的一組」→ relocate
  //   落點本來就盡量不擠，減少下面每幀防撞要修的量、避免落到差排列時 relocate 那刻被推開的視覺 pop。
  //   ⚠️「絕不重疊」的硬保證在 tickFloat 的每幀防撞（CITY_MIN_SEP），這裡只負責「起手盡量分散」。
  //   （舊版宣稱「20 組已驗證不重疊」其實名不副實：genCityLayout 達 retry 上限仍接受重疊組、整組也不重生。）
  const CITY_LAYOUT_POOL = 20;
  function layoutMinPairSq(L) {
    let m = Infinity;
    for (let i = 0; i < L.length; i++)
      for (let j = i + 1; j < L.length; j++) {
        const dx = L[i].x - L[j].x, dy = L[i].y - L[j].y, d = dx * dx + dy * dy;
        if (d < m) m = d;
      }
    return m;
  }
  function bestCityLayout() {
    let best = null, bestMin = -1;
    for (let k = 0; k < 12; k++) {
      const L = genCityLayout(); const m = layoutMinPairSq(L);
      if (m > bestMin) { bestMin = m; best = L; }
    }
    return best;
  }
  const cityLayouts = Array.from({ length: CITY_LAYOUT_POOL }, bestCityLayout);
  let cityLayoutIdx = 0;

  cityList.forEach((city, idx) => {
    const L = cityLayouts[0][idx];
    city._orbit = {
      cx, cy,
      rx: L.rx,
      ry: L.ry,
      tilt: L.tilt,
      cosT: L.cosT,
      sinT: L.sinT,
      angle0: L.angle0,
      period:     240 + orbitRand() * 360,
      dir:        orbitRand() < 0.5 ? -1 : 1,
      tOffset:    0,
      pauseStart: null,
    };
    city.x = L.x;
    city.y = L.y;
    city._initX = city.x;
    city._initY = city.y;
  });

  // 每 15s 給 D 城市 chip 重抽新的 orbit ellipse → 視覺上移到畫面新位置然後繼續 floating
  //   切換不能 instant teleport（user 要求）→ 用 CSS individual `translate` property layer 上去：
  //     1. snapshot 當下位置 (oldX, oldY)
  //     2. apply 新 orbit 參數（tickFloat 下一幀 chip 邏輯位置會跳到 newX, newY）
  //     3. 設 anchor.style.translate = (oldX-newX, oldY-newY) → 抵銷 → 視覺上仍在 oldX
  //     4. GSAP tween offset 從 (dx, dy) → (0, 0) 1.2s → 視覺平滑滑到新位置
  //   `translate` (individual property) 跟 tickFloat 寫的 `transform: translate(...)` 自動 compose，不打架
  //   hover 暫停 / hidden tab 跳過
  const D_RELOCATE_INTERVAL_MS = 10000;
  const D_RELOCATE_TWEEN_DUR   = DUR.reveal;
  // 相關 C item「跟著城市移動」但有界（user：要 follow，但下一位置分佈仍要均衡）。
  //   舊版剛性平移 + 邊界 clamp → 累積漂移 + 夾到邊堆成一坨（量到一次 relocate 重疊比 1.06→1.33）。
  //   新版：每個 C item 有固定均勻 home（jittered grid 位置）；城市移到新位置時，其相關 C item 的 orbit center
  //   = home + clamp(城市相對畫面中心的位移, ±FOLLOW_MAX)。同城市的 item 一起朝城市方向平移「同一個有界向量」→
  //   看得出在跟城市、又因有界不漂走、非累積（每次從 home 重算）不越積越歪 → 整體永遠均衡。
  const FOLLOW_MAX = 120;   // C item 最多偏離 home 的距離（越大跟得越明顯、越小越均勻）
  // 跟隨目標夾進內容區：標籤 box 往單側展開（side-left 往左、否則往右）+ 自身小 orbit 半徑 + 邊距 →
  //   寬 label 跟著城市往外移時不會切出畫面邊（content 座標夾 [margin, W-margin]；非累積，不會夾到邊堆一坨）。
  // 橫向 gate（scale 1.0 無邊距吸收）加大：12 只蓋 wobble ±7＋圓點半徑的下緣，實測 follow 後仍有 2-9px 出界
  const FOLLOW_EDGE_PAD = isMobileAtlas ? 24 : 12;  // 手機（直向+橫向）scale 1.0 無邊距吸收 → 加大防 follow 出界
  function clampFollowTarget(item, x, y) {
    const orx = item._orbit.rx || 0, ory = item._orbit.ry || 0;
    const bw = item._boxW || 60, bh = item._boxH || 30;
    const leftPad  = (item._isSideLeft ? bw : 0) + orx + FOLLOW_EDGE_PAD;
    const rightPad = (item._isSideLeft ? 0 : bw) + orx + FOLLOW_EDGE_PAD;
    const reach = (W / 2 - 26) * SIDE_SHRINK;   // 跟著國家移也不超出收窄後的左右範圍（26＝layoutItems 的 pad；手機係數 1＝不影響）
    return {
      x: Math.max(leftPad, cx - reach, Math.min(W - rightPad, cx + reach, x)),
      y: Math.max(ory + FOLLOW_EDGE_PAD, Math.min(H - bh - ory - FOLLOW_EDGE_PAD, y)),
    };
  }
  function followItemOrbitTo(item, targetCx, targetCy) {
    if (!item._orbit || item._orbit.pauseStart != null) return;
    ({ x: targetCx, y: targetCy } = clampFollowTarget(item, targetCx, targetCy));
    const ddx = targetCx - item._orbit.cx;
    const ddy = targetCy - item._orbit.cy;
    if (Math.abs(ddx) < 0.5 && Math.abs(ddy) < 0.5) return;   // 已就位 → 免重啟 tween
    item._orbit.cx = targetCx;
    item._orbit.cy = targetCy;
    // 藏著的（國家底下、沒被點開）：軌道中心直接換、不補間——看不到，一次 relocate 省下近兩百條 tween
    const offMap = item._gated && item._anchor && item._anchor.classList.contains('atlas-filtered-out');
    if (item._anchor && typeof gsap !== 'undefined' && !offMap) {
      if (item._relocateTween) item._relocateTween.kill();
      const off = { x: -ddx, y: -ddy };   // 視覺先抵銷邏輯跳變、再 tween 回 0 平滑滑到新位置（同城市 relocate 機制）
      item._anchor.style.translate = `${-ddx}px ${-ddy}px`;
      item._relocateOffsetX = -ddx;
      item._relocateOffsetY = -ddy;
      item._relocateTween = gsap.to(off, {
        x: 0, y: 0, duration: D_RELOCATE_TWEEN_DUR, ease: EASE.move,
        onUpdate: () => {
          if (item._anchor) item._anchor.style.translate = `${off.x.toFixed(2)}px ${off.y.toFixed(2)}px`;
          item._relocateOffsetX = off.x; item._relocateOffsetY = off.y;
          lastFloatTick = 0;   // 同城市 relocate：滑行期間解除節流，線端逐幀貼 chip（見城市版註解）
        },
        onComplete: () => {
          if (item._anchor) item._anchor.style.translate = '';
          item._relocateOffsetX = 0; item._relocateOffsetY = 0; item._relocateTween = null;
        },
      });
    } else {
      item._relocateOffsetX = 0; item._relocateOffsetY = 0;
    }
  }

  const dRelocateTick = () => {
    if (document.hidden) return;
    // list view / morph 期間不換排列：凍結中偷換 orbit 參數＝回 map 線畫好後 float 一恢復整組跳版
    // （user 08-25「連線暫停後跳成另一版」）。兩變數宣告在後（首次 tick 10s 時 init 早已完成）。
    if (viewMorphing || currentView !== 'map') return;
    // 挑一組「整組已驗證不重疊」的排列（保證跟當前組不同）→ relocate 後不會有兩 city chip 疊成一個。
    cityLayoutIdx = (cityLayoutIdx + 1 + Math.floor(orbitRand() * (CITY_LAYOUT_POOL - 1))) % CITY_LAYOUT_POOL;
    const layout = cityLayouts[cityLayoutIdx];
    cityList.forEach((city, idx) => {
      if (!city._orbit || city._orbit.pauseStart != null) return;
      // 1. snapshot 當下位置
      const oldX = city.x, oldY = city.y;

      // 2-3. 套用這組排列裡這顆城市的 orbit（位置已在 genCityLayout 算好、整組不重疊）；dir 仍每次隨機保留動態。
      const { rx, ry, tilt, cosT, sinT, angle0, x: newX, y: newY } = layout[idx];
      const dir = orbitRand() < 0.5 ? -1 : 1;
      const tOffset = performance.now() / 1000 - floatStart;

      // 4. apply new orbit params
      Object.assign(city._orbit, { rx, ry, tilt, cosT, sinT, angle0, dir, tOffset });

      // 5. set 反向 offset + tween 回 0 → 視覺平滑過渡
      const dx = oldX - newX;
      const dy = oldY - newY;
      if (city._anchor && typeof gsap !== 'undefined') {
        if (city._relocateTween) city._relocateTween.kill();
        const off = { x: dx, y: dy };
        city._anchor.style.translate = `${dx}px ${dy}px`;
        city._relocateOffsetX = dx;
        city._relocateOffsetY = dy;
        city._relocateTween = gsap.to(off, {
          x: 0, y: 0,
          duration: D_RELOCATE_TWEEN_DUR,
          ease: EASE.move,
          onUpdate: () => {
            // anchor 視覺位置 + 寫進 item 上的 offset 屬性 → updateLineEndpoints 同步把線端拉過來
            if (city._anchor) city._anchor.style.translate = `${off.x.toFixed(2)}px ${off.y.toFixed(2)}px`;
            city._relocateOffsetX = off.x;
            city._relocateOffsetY = off.y;
            // 滑行期間解除 30fps 節流：GSAP 60fps 動 translate、tickFloat 30fps 更新線端 →
            // 隔幀線端落後 chip 30~50px（relocate 高速段），肉眼看得到「線脫離方塊」（2026-08-08 逐幀抓包）
            lastFloatTick = 0;
          },
          onComplete: () => {
            if (city._anchor) city._anchor.style.translate = '';
            city._relocateOffsetX = 0;
            city._relocateOffsetY = 0;
            city._relocateTween = null;
          },
        });
      } else {
        // 無 gsap fallback：instant snap，至少同步 offset 為 0
        city._relocateOffsetX = 0;
        city._relocateOffsetY = 0;
      }

      // 6. 相關 C item 跟著城市移動（有界 + 非累積 → 整體仍均衡，見上方 followItemOrbitTo 說明）
      const dispX = Math.max(-FOLLOW_MAX, Math.min(FOLLOW_MAX, newX - cx));
      const dispY = Math.max(-FOLLOW_MAX, Math.min(FOLLOW_MAX, newY - cy));
      items.forEach(it => {
        if (it.category !== 'C' || it.cityKey !== city.cityKey || it._homeX == null) return;
        followItemOrbitTo(it, it._homeX + dispX, it._homeY + dispY);
      });
    });
    // 歸零 30fps 節流：本 callback 已寫入補償 translate 但 city.x / 線端要 tickFloat 才重算，
    // 下一幀若被節流跳過，瀏覽器會把「補償已上、位置未更」的半套狀態畫出來
    // （chip 瞬移 ~250px 一幀，逐幀監測抓包 2026-08-08）；歸零保證 paint 前跑完整重算
    lastFloatTick = 0;
  };
  let dRelocateTimer = setInterval(dRelocateTick, D_RELOCATE_INTERVAL_MS);
  // 切回分頁時重置 interval 相位（09-25）：背景期間相位照走，切回後首發可能落在 0~10s 內任一刻——
  // relocate 的 onUpdate 會把 lastFloatTick 歸零 1.2s＝float 解除節流全速跑，撞上切回的 re-raster/恢復
  // 風暴＝「回來頭幾秒斷續卡」。重排讓首發距切回至少一整個週期。
  const onVisibleResetRelocate = () => {
    if (document.hidden) return;
    clearInterval(dRelocateTimer);
    dRelocateTimer = setInterval(dRelocateTick, D_RELOCATE_INTERVAL_MS);
  };
  document.addEventListener('visibilitychange', onVisibleResetRelocate);
  cleanupFns.push(() => {
    document.removeEventListener('visibilitychange', onVisibleResetRelocate);
    clearInterval(dRelocateTimer);
    cityList.forEach(city => { if (city._relocateTween) city._relocateTween.kill(); });
    items.forEach(it => { if (it._relocateTween) it._relocateTween.kill(); });
  });

  const itemMap = new Map(items.map(i => [i.id, i]));

  // ── 非城市非教師項目小型個人軌道 ─────────────────────────
  // Faculty (fc/ff) 排除：只走 _float wobble；其他類別 (co/wsg/ind，之後 ec) 都繞自己的小軌道
  // 軌道中心 = item 自己的 scatter 位置（不繞螢幕中心，否則會打散橄欖球分佈）
  // rx/ry 小（30-70px）讓 item 在原地附近畫橢圓；tilt 全隨機；period 短一點 (40-100s) 看得到旋轉
  items.forEach(item => {
    if (item.category === 'D') return;       // 國家已經有 Saturn ring orbit
    if (item.category === 'B') return;       // 系友任職企業固定在中環橢圓，不繞個人小軌道
    const prefix = String(item.id).split('-')[0];
    if (prefix === 'fc' || prefix === 'ff') return;  // 任教教師不繞軌道，只 floating
    // 橫向 gate：stage 矮（~330px）、無 0.78 邊距吸收 → 軌道縮小（30-70 會把貼邊 item 漂出畫面；
    // layout 夾邊 EDGE=40 與 rx 上限 28 同步）
    const orbitRx = isMobileAtlas ? (12 + orbitRand() * 16) : (30 + orbitRand() * 40);   // 手機 12..28 / 桌面 30..70 px
    const orbitRy = isMobileAtlas ? (8 + orbitRand() * 8) : (18 + orbitRand() * 27);     // 手機 8..16 / 桌面 18..45 px（略扁）
    const tilt = orbitRand() * Math.PI * 2;  // 全 360° 隨機（小軌道不必貼水平）
    item._orbit = {
      cx: item.x,
      cy: item.y,
      rx: orbitRx,
      ry: orbitRy,
      tilt,
      cosT: Math.cos(tilt),
      sinT: Math.sin(tilt),
      angle0: orbitRand() * Math.PI * 2,
      period: 40 + orbitRand() * 60,         // 40..100s
      dir: orbitRand() < 0.5 ? -1 : 1,
      tOffset: 0,
      pauseStart: null,
    };
    item._initX = item.x;
    item._initY = item.y;
    item._homeX = item.x;   // 固定均勻 home（follow 偏移的基準，永不變）
    item._homeY = item.y;
  });

  // ── 計算連線：每個非 D 連到中心；B/C 有城市的 → 連到城市 ─
  // 線顏色決策延後到 SVG 渲染（依 fromItem.color / toItem === D 判斷漸變）
  const connections = [];
  // 只保留 B/C → D 國家的線。中心連線（center → A/B/C）全部移除：
  // - A 老師完全沒線，純 floating 文字
  // - B/C 只有「指向所屬國家」的一條線（cityKey 在新架構下 = country EN 名稱）
  items.forEach(item => {
    // B 企業環平常無連綫（中央環是純裝飾 + hover header logo 才往中心連），只保留 C → 國家
    if (item.category === 'C' && item.cityKey && countryIndex.has(item.cityKey)) {
      const countryId = countryIndex.get(item.cityKey);
      connections.push({ fromId: item.id, toId: countryId });
      item._gated = true;                        // 國家底下的 item：預設不在星雲上（見下 gateHidden）
      item._country = itemMap.get(countryId);
    }
  });

  // ── 國家底下的 item（就職／合作單位）預設不在星雲上，hover（桌面）／點（手機）它的國家才出現（user 2026-11-16）──
  // 藏＝anchor 掛 .atlas-filtered-out（同篩選：display:none＝不排版不繪製；tickFloat 不寫、relocate 不補間）。
  // 節點照建：list view 用的是同一顆（單一節點換形），那邊照常全列。判斷集中在 gateHidden、filterAllowsItem 併入它
  // → 篩選／連線顯示／hover 清單全部自動跟上；顯隱的入口＝setRevealedCountry（onMouseOver／tapOpen／clearDetail 呼叫）
  /** @type {any} */
  let revealedCountry = null;
  // pinnedCountry：桌面點開整張說明卡、釘住的國家（user 2026-11-19；見 onDocClick）。釘著的期間 hover 進出一律不理、點畫面任何地方才收
  /** @type {any} */
  let pinnedCountry = null;
  // gateOpenAll：桌面切 list 起、回星雲那刻為止全部放行（先在星雲上淡入才跟大家一起跑轉場，見 openGateForMorph／switchToMap）
  let gateOpenAll = false;
  // gateByFilter：桌面 filter 只剩就職／合作單位這兩類開著（老師關、主持關、至少一類開）＝不用點國家、全部放出來（user 2026-11-18；
  //   syncGateByFilter 維護；進退場同點國家＝gateShow／gateHide）。切 list 的篩選還原（switchToList）時它還是 true＝已經在畫面上的
  //   那批不收、只把其餘的 clip-reveal 補出來（user 11-18「不需要再讓它們隱藏又出現」）；回星雲時 apply() 先重算＝全開→false→照舊全藏
  let gateByFilter = false;
  // 同一家就職＋合作（_twin）兩邊都放行＝星雲只出合作那顆、就職那顆算藏著（同 setRevealedCountry 的 coming 規則）
  const twinShadowed = (/** @type {any} */ it) => !!(it._twin && String(it.id).startsWith('em-') && catAllowsItem(it._twin));
  const gateHidden = (/** @type {any} */ it) => !!it._gated && !gateOpenAll
    && !(gateByFilter && !twinShadowed(it)) && it._country !== revealedCountry;

  const itemNeighbors = new Map(items.map(i => [i.id, new Set()]));
  const itemLines = new Map(items.map(i => [i.id, []]));
  connections.forEach(conn => {
    if (conn.fromId !== 'center') {
      itemNeighbors.get(conn.fromId).add(conn.toId);
      itemNeighbors.get(conn.toId).add(conn.fromId);
    }
  });

  // ── 渲染（先 labels → 量 box → 再 SVG 線）─────────────────
  content.innerHTML = '';
  content.style.width = '100%';
  content.style.height = '100%';

  // 1) HTML labels 先渲染（必須先 layout 才能量 offsetWidth/Height）
  // wsg/ind → activities 同源 ui_labels key（relLabel/typeLabel 用；宣告在此因 typeLabel 被下方 forEach 同步呼叫，放後面會 TDZ）
  const REL_LABEL_KEYS = { wsg: 'act.workshop', ind: 'act.industry' };
  const fragment = document.createDocumentFragment();
  items.forEach(item => {
    const anchor = document.createElement('div');
    anchor.className = `atlas-anchor atlas-cat-${item.category.toLowerCase()}`;
    // co-* = 系友主持企業環 chip：橫向手機圓點模式豁免（保留完整文字、僅縮小字級；user 2026-07-06）
    if (String(item.id).split('-')[0] === 'co') anchor.classList.add('atlas-anchor-co');
    anchor.style.left = `${(item.x / W) * 100}%`;
    anchor.style.top  = `${(item.y / H) * 100}%`;
    // B 企業環 chip 要中心對齊 ellipse 邊（看起來像穿過 ring 線）— 不分左右側，靠 CSS translate(-50%,-50%) 置中
    // 只有 C 需要 side-left（line 接字的左/右側）；B 企業環 + D 城市圓點都置中故排除
    if (item.category === 'C' && item.x < cx) anchor.classList.add('atlas-side-left');
    if (item._gated) anchor.classList.add('atlas-gated');   // 星雲上不吃滑鼠（atlas.css）：只跟著國家顯示，自己不開卡、不擋國家的 hover

    const span = document.createElement('span');
    span.className = 'atlas-name';
    span.dataset.itemId = item.id;
    span.style.color = item.color;
    // D 國家 + B 系友任職企業 都是 chip 樣式（純色底 + 對比字色）→ 都要 inline 設 background
    if ((item.category === 'D' || item.category === 'B') && item.bgColor) {
      span.style.backgroundColor = item.bgColor;
    }
    // 橫向手機圓點模式的圓點色（CSS ::after 讀取）：B 用 chip 底色（字色是黑）、A/C 用字色
    span.style.setProperty('--atlas-chip-c', item.bgColor || item.color);

    // ── 單一節點雙形態結構（2026-08-25）────────────────────────────
    // 同一個 span 同時是 map chip 與 list row：名行包兩層 wrapper（外層 list 形態當
    // .atlas-list-line-clip 遮罩、內層當 .atlas-list-item-name），en/zh 內建 .atlas-marquee-inner
    // （list marquee 用；chip 形態純 inline 不影響折行）。list 專用 class 由 toListForm 動態掛
    // （靜態掛會讓 .atlas-list-name-en 的 nowrap 規則吃到 chip 折行）。
    const nameLine = document.createElement('div');
    nameLine.className = 'atlas-item-nameline';
    const nameBlock = document.createElement('div');
    nameBlock.className = 'atlas-item-nameblock';
    const cc = standbyRoot ? null : listCountrySuffix(item);
    /** @param {string} cls @param {string} text @param {string} [suffix] */
    const mkNameSpan = (cls, text, suffix) => {
      const el = document.createElement('span');
      el.className = cls;
      const inner = document.createElement('span');
      inner.className = 'atlas-marquee-inner';
      inner.textContent = text;
      if (suffix) inner.appendChild(mkListCc(suffix, cc?.always));
      el.appendChild(inner);
      return el;
    };
    let enEl = null, zhEl = null;
    if (item.textEn) {
      enEl = mkNameSpan('atlas-name-en', item.textEn, cc?.en);
      nameBlock.appendChild(enEl);
    }
    if (item.textZh && item.textZh !== item.textEn) {
      zhEl = mkNameSpan('atlas-name-zh', item.textZh, cc?.zh);
      nameBlock.appendChild(zhEl);
    }
    nameLine.appendChild(nameBlock);
    span.appendChild(nameLine);

    // 副標區（list 形態專用、chip 隱藏）：結構同原 buildListItemEl 的 line-clip 副標，
    // list 專用 class 靜態掛（display:none 下無害、換形免逐項 toggle）
    const subsEl = document.createElement('div');
    subsEl.className = 'atlas-item-subs';
    /** @param {string|undefined} en @param {string|undefined} zh @param {boolean} [isCountry] 國家副標：單列模式藏（改接在名稱右邊） */
    const addSub = (en, zh, isCountry = false) => {
      if (!en && !zh) return;
      const clip = document.createElement('div');
      clip.className = isCountry ? 'atlas-list-line-clip atlas-sub-country' : 'atlas-list-line-clip';
      const sub = document.createElement('div');
      sub.className = 'atlas-list-item-label';
      const addLabel = (/** @type {string} */ cls, /** @type {string} */ text) => {
        const label = document.createElement('span');
        label.className = cls;
        const inner = document.createElement('span');
        inner.className = 'atlas-marquee-inner';
        inner.textContent = text;
        label.appendChild(inner);
        sub.appendChild(label);
      };
      if (en) addLabel('atlas-list-item-label-en', en);
      if (zh) addLabel('atlas-list-item-label-zh', zh);
      clip.appendChild(sub);
      subsEl.appendChild(clip);
    };
    if (item.category !== 'D' && !standbyRoot) {
      const listCat = getItemCat(item);
      if (listCat === 'partners') {
        addSub(item._listCountryEn, item._listCountryZh, true);   // 先國家、後類型（user 2026-06-23 對調）
        { const tl = typeLabel(item); addSub(tl.en, tl.zh); }
      } else {
        addSub(item._listSubEn, item._listSubZh, listCat === 'alumni');   // faculty: 職稱(＋國家)；host/employ: 國家
      }
    }
    if (!standbyRoot) span.appendChild(subsEl);
    item._nameLine = nameLine;
    item._nameBlock = nameBlock;
    item._enEl = enEl;
    item._zhEl = zhEl;
    item._subsEl = subsEl;

    // A/C/B 有 float wobble + random rotation；D 在 Saturn ring orbit 靜止
    //   B 的 anchor 由 _orbit 驅動沿橢圓周流動，_float 只動 span 的 wobble + rotate（不會脫離橢圓）
    //   用 CSS individual `translate` + `rotate` property 不衝突 .atlas-cat-b 的 `transform: translate(-50%, -50%)` 置中
    if (item.category !== 'D') {
      const dur = 3.5 + srand() * 4;
      // B 企業環 chip 用更大的 rotation amp（user 要求橢圓 chip 旋轉角度大一點）→ baseRot/rotDelta ±8
      // A/C 維持原本 ±3 防 wobble 看起來抖
      const rotAmp = item.category === 'B' ? 8 : 3;
      const rotRange = rotAmp * 2;
      item._float = {
        tx:       srand() * 14 - 7,
        ty:       srand() * 14 - 7,
        baseRot:  srand() * rotRange - rotAmp,
        rotDelta: srand() * rotRange - rotAmp,
        dur,
        phase:    srand() * dur * 2,
      };
      span.style.rotate = `${item._float.baseRot.toFixed(2)}deg`;
    } else {
      // D 城市方塊：靜態隨機旋轉（無 wobble）；±35° 讓方塊有的正有的歪
      //   ⚠️ 必須把 rotate 接在 transform 內、translate(-50%,-50%) 之後（translate 外層），**不可**用個別 `rotate` 屬性：
      //   個別 rotate 會 compose 成 rotate·translate → 把置中用的 -50%,-50% 位移也一起旋轉 → 方塊視覺中心偏離
      //   anchor 數 px（±35° 最多 ~7px）；而連線切框（computeBoxAt 以 anchor 為中心 + 同角度旋轉）仍在 anchor →
      //   方塊與「切線方環」對不齊（user 2026-06-08 提問實測：旋轉方塊端點 maxAbs 散在 11~20 而非乾淨 16）。
      //   D 無 _float（Phase 2 跳過），span.transform 只在這設一次、不會被逐幀覆蓋 → 直接寫 transform 安全。
      item._squareRotDeg = srand() * 70 - 35;
      span.style.transform = `translate(-50%, -50%) rotate(${item._squareRotDeg.toFixed(2)}deg)`;
    }

    // View 切換動畫用 cover 層：absolute inset:0 蓋住 span box，bg = item chip 主色
    //   D / B 用 bgColor（chip 底色）；A/C 用 item.color（連線色 / 字色）
    // 預設 clip-path inset(0% 100% 0% 0%) 隱藏 → idle 不可見；switchToList/switchToMap 期間動 clip-path 蓋住/退開文字
    // DOM 順序放最後 = 絕對定位天然蓋在前面 in-flow 文字上方
    if (!standbyRoot) {
      const cover = document.createElement('span');
      cover.className = 'atlas-name-cover';
      cover.style.backgroundColor = (item.category === 'D' || item.category === 'B')
        ? (item.bgColor || SCCDHelpers.ACCENT_COLORS[0])
        : item.color;
      span.appendChild(cover);
    }

    anchor.appendChild(span);
    fragment.appendChild(anchor);
    item._anchor = anchor;
    item._span = span;
  });
  content.appendChild(fragment);

  // 2) 量每個 label 的 box 尺寸（offsetWidth/Height 已 layout 完）
  items.forEach(item => {
    if (!item._span) return;
    item._boxW = item._span.offsetWidth;
    item._boxH = item._span.offsetHeight;
    item._isSideLeft = item._anchor.classList.contains('atlas-side-left');
  });
  // 量完尺寸、畫第一幀之前就把國家底下的 item 藏起來（同一個同步段＝不會先閃出來）
  items.forEach(item => { if (item._gated) item._anchor.classList.add('atlas-filtered-out'); });

  // 3) SVG 線層 — 插在 content 第一個子元素，DOM 順序在前 = 視覺在 labels 下方
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'atlas-lines');
  svg.setAttribute('aria-hidden', 'true');   // 純裝飾的連線；名字是給無障礙檢測（<svg> 要有 aria-label）
  svg.setAttribute('aria-label', '連線 Connection lines');
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', '100%');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  content.insertBefore(svg, content.firstChild);

  // defs 放城市連綫的 linearGradient（兩端城市底色不同時用，相同則純色 stroke）
  const defs = document.createElementNS(SVG_NS, 'defs');
  svg.appendChild(defs);

  // 4) 連線：每幀動態挑「當下最靠近的 box 邊中點」（兩端都動：B/C 浮動 + 城市軌道）
  //    舊架構共享 cityEndpoint 只在 init 算一次 → 城市軌道後 endpoint 卡在原本那一邊，
  //    被 city label 自己擋住。改成 tickFloat Phase 3 重新挑邊。
  const allLines = [];
  // A2：只有 hover 高亮（opacity:1 可見）的 C→國家線才需要逐幀重算端點。
  //   idle 時這 ~190 條全是 .atlas-line（CSS opacity:0 隱形）→ tickFloat Phase 3 只跑 activeLines（idle=0 條）。
  //   showDetail 填入 + 立刻補算一次端點、clearDetail 清空。城市間連線 cityLines 常駐可見 → 不在此優化內。
  const activeLines = new Set();
  connections.forEach((conn, idx) => {
    if (conn.fromId === 'center') return;
    const fromItem = itemMap.get(conn.fromId);
    const toItem   = itemMap.get(conn.toId);

    const lineEl = document.createElementNS(SVG_NS, 'path');
    lineEl.setAttribute('fill', 'none');
    // pathLength="1" 把 path 標準化為長度 1，讓 CSS stroke-dasharray:1 + stroke-dashoffset:1
    // 做 "draw" 動畫；端點動了 dash 計算仍以 1 為基準，不會跑掉
    lineEl.setAttribute('pathLength', '1');
    // opacity / stroke-width 一律交給 CSS .atlas-line / .atlas-line-highlight；
    // SVG presentation attr 跟 CSS transition 同時設會擋住 fade（attr 端點被視為 inline）
    lineEl.setAttribute('class', 'atlas-line');

    // 兩端顏色：src=item 類別色、city 端=city.bgColor（city label 高亮色）
    // 不同色用 linearGradient（與城市間連綫一致），同色純色 stroke
    const srcColor  = fromItem.color;
    const cityColor = toItem.bgColor || SCCDHelpers.ACCENT_COLORS[0];
    let gradientEl = null;
    if (srcColor === cityColor) {
      lineEl.setAttribute('stroke', srcColor);
    } else {
      const gid = `atlas-line-grad-${idx}`;
      gradientEl = document.createElementNS(SVG_NS, 'linearGradient');
      gradientEl.setAttribute('id', gid);
      gradientEl.setAttribute('gradientUnits', 'userSpaceOnUse');
      const stop1 = document.createElementNS(SVG_NS, 'stop');
      stop1.setAttribute('offset', '0%');
      stop1.setAttribute('stop-color', srcColor);
      const stop2 = document.createElementNS(SVG_NS, 'stop');
      stop2.setAttribute('offset', '100%');
      stop2.setAttribute('stop-color', cityColor);
      gradientEl.appendChild(stop1);
      gradientEl.appendChild(stop2);
      defs.appendChild(gradientEl);
      lineEl.setAttribute('stroke', `url(#${gid})`);
    }
    svg.appendChild(lineEl);

    itemLines.get(conn.fromId).push(lineEl);
    itemLines.get(conn.toId).push(lineEl);
    allLines.push({ line: lineEl, src: fromItem, city: toItem, gradient: gradientEl });
  });

  // 線的顯示規則＝「兩端 item 都沒被 filter 藏掉」。filter/gate 的 show-path 一律走 syncLineDisplay，
  // 不可無條件 display:''——那會復活「另一端已被 filter 篩掉」的線（關 filter 後 hover 國家看到
  // 連向空白處的完整線扇，user 2026-08-10；同 memory reference_atlas_gate_reshows_filtered_chip_lines）。
  const lineMeta = new Map(allLines.map(le => [le.line, le]));
  // 動畫版 hide 0.4s 後 onComplete 才掛 atlas-filtered-out class → 只讀 DOM class 在動畫窗口內
  // 會誤判「正在消失」的 chip 為可見（hover 國家亮出整片殘線扇，user 2026-08-11）。
  // 補讀 filter「狀態」：非 D 走 filterAllowsItem（selected/subchipActive）、D 走 _gateVisible（applyCountriesGate 寫）。
  const isFilteredOutItem = (it) => {
    if (!it || !it._anchor) return false;
    if (it._anchor.classList.contains('atlas-filtered-out')) return true;
    // 手機星雲＝純瀏覽全顯示（init 手動撤 filtered-out class），但 selected 狀態仍是 list tab 的單選
    // （預設 faculty）→ 狀態檢查在手機會把 co/partners 全誤判已濾除＝tap/hover 開不了卡
    // （user 2026-09-24「有的能點有的不能」的主因）。手機只信 DOM class；狀態補讀只給桌面。
    if (isMobileAtlas) return false;
    return it.category === 'D' ? it._gateVisible === false : !filterAllowsItem(it);
  };
  const syncLineDisplay = (lineEl) => {
    const m = lineMeta.get(lineEl);
    if (!m) return;
    lineEl.style.display = (isFilteredOutItem(m.src) || isFilteredOutItem(m.city)) ? 'none' : '';
    // filter 改變顯隱的線一律撤 hover 高亮：hover 中節點被藏（display:none 不觸發 mouseout）會讓
    // highlight class 卡住，之後 filter 再開、display 還原 → 沒 hover 也亮一整片殘線（user 2026-08-10）
    lineEl.classList.remove('atlas-line-highlight');
  };

  // ── 寫入量化＋同值跳寫（2026-09-20 節能模式/拔電降頻優化）──
  // 合成層下 tickFloat 已無 paint，剩的固定成本＝每 tick ~470 個 style/attr 寫入的 recalc/compositor 更新。
  // wobble/orbit 每 tick 位移常 <0.3px → 寫入值量化到 0.5px（角度 0.1deg）、與上次寫入字串相同就跳過，
  // dirty 元素數大減；步進肉眼不可見。快取存 JS 欄位（_last*）：外部寫者（morph/relocate）蓋過後，
  // 相位持續推進、下一個量化步就寫回 → 自癒，無需失效通知。
  const q2  = (/** @type {number} */ v) => Math.round(v * 2) / 2;        // 0.5px 步進
  const q10 = (/** @type {number} */ v) => Math.round(v * 10) / 10;      // 0.1deg 步進
  let ringLastTf = '';   // 企業環 SVG transform 的上次寫入值（tickFloat 內跳寫用）

  // 動態挑端點：city 找離 source 最近的邊中點，再讓 source 找離該點最近的邊中點
  // 兩端 item.x/y 都已在 Phase 1 軌道更新過；source 再加上 label 浮動 offset
  function updateLineEndpoints(le) {
    const src = le.src, city = le.city;
    // C item 也可能在 10s 重定位 tween 期間（跟城市一起平移）→ 線端要跟著 chip 視覺位置走
    const srcX = src.x + (src._floatDx || 0) + (src._relocateOffsetX || 0);
    const srcY = src.y + (src._floatDy || 0) + (src._relocateOffsetY || 0);
    // 15s 重定位 tween 期間 city 視覺位置 = orbit position + relocate offset → 線端要跟著走
    const cityX = city.x + (city._relocateOffsetX || 0);
    const cityY = city.y + (city._relocateOffsetY || 0);
    const cityBox = computeBoxAt(city, cityX, cityY);
    // D 國家端：線指向 box 中心，視覺上停在 padding 邊（不再隨 src 移動跳到不同邊中點）
    //   方塊有隨機旋轉 → 用 rotated 版接到「旋轉後」方塊邊，否則線會接到 axis-aligned AABB 看起來穿進方塊
    const cityEdge = pickRotatedBoxEdgeToCenter(cityBox, srcX, srcY, cityX, cityY, city._squareRotDeg || 0);
    const srcBox = computeBoxAt(src, srcX, srcY);
    const srcEdge = pickClosestBoxPoint(getBoxPoints(srcBox), cityEdge.x, cityEdge.y);
    // 量化 0.5px＋同值跳寫：SVG attr 變更＝該線區域 repaint，端點沒動出一個量化步就不碰 DOM
    // 路徑起點＝國家端：dashoffset 1→0 是從起點畫出去＝線從國家 chip 長到 item、收的時候縮回國家（user 2026-11-16）
    const d = `M ${q2(cityEdge.x)} ${q2(cityEdge.y)} L ${q2(srcEdge.x)} ${q2(srcEdge.y)}`;
    if (le._lastD === d) return;
    le._lastD = d;
    le.line.setAttribute('d', d);
    // gradient 端點同步（userSpaceOnUse）：src=stop 0%、city=stop 100%
    if (le.gradient) {
      le.gradient.setAttribute('x1', String(q2(srcEdge.x)));
      le.gradient.setAttribute('y1', String(q2(srcEdge.y)));
      le.gradient.setAttribute('x2', String(q2(cityEdge.x)));
      le.gradient.setAttribute('y2', String(q2(cityEdge.y)));
    }
  }

  // 設個初始 d 避免首幀前線是 invisible 0-length path
  allLines.forEach(updateLineEndpoints);

  // ── 城市間預設連線（Hamilton cycle：每座城市恰有 2 條連綫）──
  // 用 seeded shuffle 打亂順序避免「按角度排成外緣圓形」的視覺；連綫橫跨內部變網狀
  const cityItems = items.filter(i => i.category === 'D');
  const ringRand = mulberry32(LAYOUT_SEED ^ 0xC17ABE);
  const cityRing = cityItems.slice();
  for (let i = cityRing.length - 1; i > 0; i--) {
    const j = Math.floor(ringRand() * (i + 1));
    [cityRing[i], cityRing[j]] = [cityRing[j], cityRing[i]];
  }
  // 08-11 改「全 pair 池」：per-country gate 藏掉部分國家後，剩下的可見國家要沿 cityRing
  // 原 shuffle 順序「跳過隱藏者重新成環」（user：filter 後剩兩國也要連上）→ 任兩國都可能
  // 成為環上鄰居，先建好全部 C(n,2) 條線，syncCityCycle 算出當前環寫 cl._on（其餘 retractT=1 隱形）。
  // 全部可見時的環＝原本的 Hamilton cycle，預設視覺不變。
  const cityLines = [];
  for (let i = 0; i < cityRing.length; i++) {
    for (let j = i + 1; j < cityRing.length; j++) {
      const a = cityRing[i];
      const b = cityRing[j];
      const aColor = a.bgColor || SCCDHelpers.ACCENT_COLORS[0];
      const bColor = b.bgColor || SCCDHelpers.ACCENT_COLORS[0];
      const lineEl = document.createElementNS(SVG_NS, 'path');
      lineEl.setAttribute('fill', 'none');
      lineEl.setAttribute('class', 'atlas-city-line');
      // pathLength="1" 把實際長度標準化，搭配 CSS stroke-dasharray:1 → view 切換時動 dashoffset 1↔0 做「從一端 draw / 從一端 erase」效果
      lineEl.setAttribute('pathLength', '1');
      let gradientEl = null;
      if (aColor === bColor) {
        lineEl.setAttribute('stroke', aColor);
      } else {
        const gid = `atlas-city-grad-${i}-${j}`;
        gradientEl = document.createElementNS(SVG_NS, 'linearGradient');
        gradientEl.setAttribute('id', gid);
        gradientEl.setAttribute('gradientUnits', 'userSpaceOnUse');
        const stop1 = document.createElementNS(SVG_NS, 'stop');
        stop1.setAttribute('offset', '0%');
        stop1.setAttribute('stop-color', aColor);
        const stop2 = document.createElementNS(SVG_NS, 'stop');
        stop2.setAttribute('offset', '100%');
        stop2.setAttribute('stop-color', bColor);
        gradientEl.appendChild(stop1);
        gradientEl.appendChild(stop2);
        defs.appendChild(gradientEl);
        lineEl.setAttribute('stroke', `url(#${gid})`);
      }
      svg.appendChild(lineEl);
      // hoveredEnd 一開始就給值：retractT=1 的 lerp 需要它才會收成一點（null＝畫全長線）
      cityLines.push({ line: lineEl, a, b, ai: i, bi: j, _on: false, retractT: 1, hoveredEnd: Math.random() < 0.5 ? 'a' : 'b', gradient: gradientEl });
    }
  }
  // 依「可見國家」（_gateVisible 狀態，undefined＝可見）沿 cityRing 順序成環 → 寫 cl._on。
  // applyCountriesGate 每次 filter 變動後重呼叫；兩顆時只連一條（環會 a↔b 重複）。
  function syncCityCycle() {
    const vis = [];
    cityRing.forEach((c, idx) => { if (c._gateVisible !== false) vis.push(idx); });
    const on = new Set();
    if (vis.length >= 2) {
      const edges = vis.length === 2 ? 1 : vis.length;
      for (let k = 0; k < edges; k++) {
        const p = vis[k], q = vis[(k + 1) % vis.length];
        on.add(p < q ? p * 1000 + q : q * 1000 + p);
      }
    }
    cityLines.forEach(cl => { cl._on = on.has(cl.ai * 1000 + cl.bi); });
  }
  syncCityCycle();
  cityLines.forEach(cl => { cl.retractT = cl._on ? 0 : 1; });
  function updateCityLineEndpoints(cl) {
    const a = cl.a, b = cl.b;
    // 兩端 D 城市 chip 都可能在 15s 重定位 tween 中 → 取視覺位置（含 relocate offset）
    const aX = a.x + (a._relocateOffsetX || 0);
    const aY = a.y + (a._relocateOffsetY || 0);
    const bX = b.x + (b._relocateOffsetX || 0);
    const bY = b.y + (b._relocateOffsetY || 0);
    const aBox = computeBoxAt(a, aX, aY);
    const bBox = computeBoxAt(b, bX, bY);
    // 兩端 D 國家：線串接兩 box 中心，各端停在自身 padding 邊 → 視覺對齊中心點且 chip 周圍留 padding 空隙
    const aCenter = { x: (aBox.left + aBox.right) / 2, y: (aBox.top + aBox.bottom) / 2 };
    const bCenter = { x: (bBox.left + bBox.right) / 2, y: (bBox.top + bBox.bottom) / 2 };
    let aEdge = pickRotatedBoxEdgeToCenter(aBox, bCenter.x, bCenter.y, aX, aY, a._squareRotDeg || 0);
    let bEdge = pickRotatedBoxEdgeToCenter(bBox, aCenter.x, aCenter.y, bX, bY, b._squareRotDeg || 0);
    // hover 城市時：被 hover 端 lerp 向另一端「散開消失」（retractT 0→1）
    const t = cl.retractT;
    if (t > 0 && cl.hoveredEnd) {
      if (cl.hoveredEnd === 'a') {
        aEdge = { x: aEdge.x + (bEdge.x - aEdge.x) * t, y: aEdge.y + (bEdge.y - aEdge.y) * t };
      } else {
        bEdge = { x: bEdge.x + (aEdge.x - bEdge.x) * t, y: bEdge.y + (aEdge.y - bEdge.y) * t };
      }
    }
    // 量化 0.5px＋同值跳寫（同 updateLineEndpoints）
    const d = `M ${q2(aEdge.x)} ${q2(aEdge.y)} L ${q2(bEdge.x)} ${q2(bEdge.y)}`;
    if (cl._lastD === d) return;
    cl._lastD = d;
    cl.line.setAttribute('d', d);
    // gradient 端點同步（userSpaceOnUse 座標系）：a 端=stop 0%、b 端=stop 100%
    if (cl.gradient) {
      cl.gradient.setAttribute('x1', String(q2(aEdge.x)));
      cl.gradient.setAttribute('y1', String(q2(aEdge.y)));
      cl.gradient.setAttribute('x2', String(q2(bEdge.x)));
      cl.gradient.setAttribute('y2', String(q2(bEdge.y)));
    }
  }
  cityLines.forEach(updateCityLineEndpoints);

  // ── 企業環底綫：單一 SVG <ellipse> 作為 30 個 B 企業共用的橢圓輪廓
  //    取代之前 30 條 bezier line 拼接 — 視覺上是一個乾淨閉合的橢圓
  //    chip（B label）覆蓋在前面 → 實際肉眼看到的是 chip 之間的橢圓弧段
  //    位置／尺寸與 companyItems 的 _orbit 完全一致 → labels 旋轉時剛好沿著這條 ellipse 滑行
  //    .atlas-city-line class → 自動套用 hover dim；不加入 cityLines 陣列 → 不參與 view 切換 retract
  const companyRingEllipse = document.createElementNS(SVG_NS, 'ellipse');
  companyRingEllipse.setAttribute('class', 'atlas-city-line atlas-company-ring-shape');
  companyRingEllipse.setAttribute('cx', String(cx));
  companyRingEllipse.setAttribute('cy', String(cy));
  companyRingEllipse.setAttribute('rx', String(COMPANY_ELLIPSE_RX));
  companyRingEllipse.setAttribute('ry', String(COMPANY_ELLIPSE_RY));
  companyRingEllipse.setAttribute('fill', 'none');
  // user 要求拿掉橢圓 outline → stroke: none；保留 element 不刪是因 animateRingEllipse 仍會操作它（noop 化）
  companyRingEllipse.setAttribute('stroke', 'none');
  // pathLength=1 → view 切換時用 stroke-dashoffset 1↔0 做 draw/erase（跟 cityLines 同 pattern；現 stroke 隱形仍保留以利日後恢復）
  companyRingEllipse.setAttribute('pathLength', '1');
  svg.appendChild(companyRingEllipse);

  // hover 城市時觸發全部城市綫段「散開消失」：連到 hover 城市的從該端散，其他綫段隨機挑一端散
  // filter gate 後 cityLine 的靜止目標：在當前可見國家環上（syncCityCycle 寫的 _on）才畫。
  // hover/clearDetail 還原時不可無條件回 0——那會把 gate 縮掉的線重新畫進空氣（user 2026-08-11）。
  const cityLineRestT = (cl) => cl._on ? 0 : 1;
  // 離頁退場旗標：退場 tween（playMapExit 的 retractT→1）起跑後，clip-out 補發的 mouseout →
  // clearDetail → setCityLineRetract 會 killTweensOf 殺掉退場 tween 把線畫回來 → 這裡守門
  let pageExiting = false;
  function setCityLineRetract(hoveredCity) {
    // viewMorphing 也守門：morph 中線由 exit/enter timeline 全權接管，此處若被 morph 中的
    // hover/mouseout（飛行節點掃過游標、點鈕後 queued mouseout 晚到）觸發，會在 buildMapEnterTl
    // init 的 killTweensOf 之後才生 retractT→0 tween＝殺不到；float loop 又在回程 t=0.05 提前
    // 解凍逐幀重畫 → 線比 R_CITY_START/bloom 早出現在還沒變色的星雲上
    if (pageExiting || viewMorphing) return;
    cityLines.forEach(cl => {
      let targetT = cityLineRestT(cl);
      let isActive = false;
      if (hoveredCity) {
        isActive = true;
        targetT = 1;
        if (cl.a === hoveredCity) cl.hoveredEnd = 'a';
        else if (cl.b === hoveredCity) cl.hoveredEnd = 'b';
        else cl.hoveredEnd = Math.random() < 0.5 ? 'a' : 'b';
      }
      cl.line.classList.toggle('atlas-city-line-active', isActive);
      if (typeof gsap !== 'undefined') {
        gsap.killTweensOf(cl);
        gsap.to(cl, { retractT: targetT, duration: DUR.medium, ease: EASE.enterSoft });
      } else {
        cl.retractT = targetT;
      }
    });
  }
  cleanupFns.push(() => {
    if (typeof gsap !== 'undefined') {
      cityLines.forEach(cl => gsap.killTweensOf(cl));
    }
  });

  // ── Floating rAF loop（label 浮動，line 端點同步移動避免錯位）─
  let floatStart = performance.now() / 1000;
  let floatRunning = false;          // 由 refreshFloatRunning 啟動：stage（星雲）顯示時才跑
  // hover 中的 chip 釘 z=4（> D 恆定的 3 > B 下半 2 > A/C 1）：防止鄰居 chip 每幀 z 翻面/
  //   防撞位移後浮到靜止游標上搶走 hover（假 mouseout → 連線 clear+重畫閃兩次）；showDetail pin、clearDetail unpin
  let hoverPinnedItem = null;
  function pinHoverZ(item) {
    if (hoverPinnedItem === item) return;
    unpinHoverZ();
    if (!item._anchor) return;
    flushZFade(item);   // 換層淡化的收尾會寫回目標層＝蓋掉釘的 4 → 先收完
    hoverPinnedItem = item;
    item._anchor.style.zIndex = '4';
    item._lastZ = 4;
  }
  function unpinHoverZ() {
    const it = hoverPinnedItem;
    if (!it) return;
    hoverPinnedItem = null;
    if (!it._anchor) return;
    if (it.category === 'B') { it._lastZ = 4; }                             // Phase 2.5 下一幀 4→原層（交叉淡化）
    else if (it.category === 'D') { it._lastZ = null; }                     // Phase 2.5 下一幀重算
    else { it._anchor.style.zIndex = ''; it._lastZ = null; }               // A/C 交還 CSS z:1
  }
  // B 環 chip 換層（過分割線 0↔2、hover 放開 4→原層）：z-index 只能瞬切 → 疊一張複本交叉淡化
  //   （user 2026-10-19，同首頁浮卡 crossfadeDepth）。複本永遠在高層、本體墊低層，只淡複本＝anchor opacity
  //   （篩選／intro／換形都在用）不碰；淡完本體才換到目標層、拔複本（同位同層＝無感換手）。
  //   中途又翻回同一對層＝同一張複本反向接著淡、不跳。
  function crossfadeZ(item, fromZ, toZ) {
    const a = item._anchor;
    const hi = Math.max(fromZ, toZ), lo = Math.min(fromZ, toZ);
    let zf = item._zFade;
    if (zf && zf.hi !== hi) { zf.tween.progress(1); zf = null; }
    if (!zf) {
      const g = /** @type {HTMLElement} */ (a.cloneNode(true));
      g.inert = true;   // inert＝不吃 hit-test（.atlas-name 的 CSS pointer-events:auto 也一併失效）
      g.setAttribute('aria-hidden', 'true');
      g.style.zIndex = String(hi);
      a.after(g);       // 緊貼本體＝跟同層兄弟的 DOM 疊序不變
      zf = item._zFade = { g, gSpan: g.querySelector('.atlas-name'), hi, f: fromZ === hi ? 1 : 0, tween: null };
    }
    const { g, gSpan } = zf;
    a.style.zIndex = String(lo);
    const sync = () => {
      g.style.transform = a.style.transform;
      g.style.translate = a.style.translate;
      gSpan.className = item._span.className;      // dim / highlight 中途切換也跟上
      gSpan.style.rotate = item._span.style.rotate;   // hover 放開的轉角 tween
      g.style.opacity = String(zf.f);
    };
    sync();
    zf.tween?.kill();
    zf.tween = gsap.to(zf, {
      f: toZ === hi ? 1 : 0, duration: DUR.fast, ease: EASE.enterSoft, onUpdate: sync,
      onComplete: () => { a.style.zIndex = String(toZ); g.remove(); item._zFade = null; },
    });
  }
  /** 換形／篩選／hover 釘層前收掉進行中的換層淡化（複本不跟換形飛、也不跟篩選淡） @param {any} item */
  function flushZFade(item) { item._zFade?.tween.progress(1); }
  let floatRaf = null;
  let floatPausedAt = null;          // 暫停起點 ms；恢復時補回 floatStart 讓 ambient 漂移接續不跳
  let menuPausedAtlas = false;       // 手機 menu 全屏 overlay 開著 → 暫停（window.setAtlasFloatPaused 切換）

  // FPS 節流：桌面 30fps（2026-07-10 user 拍板：筆電拔電源跑 60 會超卡，30 視覺可接受）；
  //   直向手機 20fps（2026-09-15：圓點漂移不需要 30、弱機省 1/3 重活）；
  //   矮橫向 30fps（2026-09-24 user：co 環是 overview 唯一有字、連續流動在 20fps 肉眼可見步階；
  //   q2 量化已把每 tick 寫入砍半 → 30 的成本 ≈ 量化前的 20，實機不順再議 q2 步進細化）。
  //   位置由 performance.now() 絕對時間算 → 跳幀不影響速度。
  const FLOAT_FPS_CAP = ((isMobileAtlas && !isLandscapeGateAtlas) || SCCDHelpers.isCoarsePointer()) ? 20 : 30;   // 觸控（含 iPad 桌面排版）20：全文字星雲每幀寫幾百個 transform，iPad 跑 30 吃力（user 2026-10-31）
  let   FLOAT_MIN_DT  = 1000 / FLOAT_FPS_CAP;   // intro 期降到 1000/20（修改 3），finishIntroVisuals 還原
  // 半幀容差：Chrome 節能模式把 rAF 鎖 30Hz 時幀距 ~33.3ms 與 30fps 門檻貼齊，抖動讓「跳過/執行」
  // 亂翻＝實際幀率 15~30 亂跳（拍頻卡頓，2026-09-20 user 回報）。扣 8ms（≈60Hz 半幀）後：
  // 60Hz 下 16.7 < 25.3 照跳（cap 行為不變）、30Hz 下每幀都跑＝穩定 30fps。
  const RAF_BEAT_SLACK_MS = 8;
  let   lastFloatTick = 0;

  // 三軸 seesaw 振幅 per-cycle randomization：周期固定，每完整一輪重抽 target，
  // cycle 內 lerp current→target 平滑過渡（避免在 cycle 邊界 amp 跳變產生 1st-derivative 折角）
  const SEESAW_AMP_JITTER     = 0.4;  // ±40% 振幅抖動（看得到但不誇張）
  // ── X/Y 改用 breath + deform 分解：
  //   breath：X 和 Y 同步縮放（whole ring 一起脹/縮，period 24s）→ 整體大小變化
  //   deform：X 和 Y 反向縮放（拉長/壓扁 aspect ratio，period 14s）→ 變形
  //   兩個合起來：避免「永遠扁時最寬 / 高時最窄」單一規律，而是有時整體小有時整體大，有時 deform，組合更有機
  const BREATH_AMP_BASE = 0.10;  // 整環同步呼吸振幅
  const DEFORM_AMP_BASE = 0.08;  // X/Y 反向變形振幅
  /** @param {number} base */
  function makeAmpState(base) { return { current: base, next: base, lastCycle: -1, base }; }
  /** @param {number} base */
  function nextAmp(base) { return base * (1 - SEESAW_AMP_JITTER + Math.random() * SEESAW_AMP_JITTER * 2); }
  /** @param {ReturnType<typeof makeAmpState>} state @param {number} t @param {number} period */
  function tickAmp(state, t, period) {
    const cycleIdx = Math.floor(t / period);
    if (cycleIdx !== state.lastCycle) {
      state.lastCycle = cycleIdx;
      state.current = state.next;
      state.next = nextAmp(state.base);
    }
    const progress = (t / period) - cycleIdx;  // 0..1 within cycle
    return state.current + (state.next - state.current) * progress;
  }
  const ampStateZ      = makeAmpState(COMPANY_RING_SEESAW_AMP);
  const ampStateBreath = makeAmpState(BREATH_AMP_BASE);
  const ampStateDeform = makeAmpState(DEFORM_AMP_BASE);

  // ── 企業環呼吸夾邊（user 指定：呼吸/變形脹到最寬時 chip 不可超出 viewport 左右）──
  //   tickFloat 每幀對 30 個 B chip 算「當下實際在最外側的那張」，夾住 seesawXScale 讓其外緣貼齊
  //   （不超出）viewport。窄 chip 在邊緣時環可放到最寬，只有寬 chip（如 The Wall Street Journal）
  //   轉到邊緣才收 → 不會永久把整環縮小，保留 RX_F=1.20「往兩側多擴」的設計。
  //   fitLimitX = chip 外緣允許到達的 content 半寬上限；chip 與 ring 都被 zoomEl scale，靜止視圖 = SCALE_DEFAULT。
  //   RING_FIT_BUFFER 吸收 B chip ±8° 靜態旋轉造成的外擴。
  const RING_FIT_PAD    = 8;    // 螢幕 px 邊距
  const RING_FIT_BUFFER = 6;    // layout px：chip 旋轉外擴緩衝
  const fitLimitX = SIDE_REACH || (halfW - RING_FIT_PAD) / defaultScaleAtlas;   // 桌面＝左右邊界（SIDE_REACH），不再是視窗邊

  // 整環 seesaw（breath/deform/z-tilt）的時間軸 — hover B chip 時 freeze 整個 ring 不動
  //   ringPaused 由 pauseRingFlow / resumeRingFlow 切換，tickFloat 內用 ringSeesawT 取代 raw t
  let ringSeesawPauseStart = null;
  let ringSeesawTOffset = 0;

  // A/C label 浮動 wobble 的當幀 translate/rotate（Phase 2 與 toChipForm 換形共用＝單一相位來源）。
  // toChipForm 換形回星雲時要寫「當下相位」而非凍結快照：flipFlyNode 起飛時會把此值補回當殘差錨、
  // 且 base.rotation 也依它算 → 若寫舊快照、下一幀 tickFloat 覆寫成推進相位、rotate 差疊大位移＝落點
  // 殘跳（見 flipFlyNode 殘差區塊）。t 用 tickFloat 同式 performance.now()/1000 - floatStart。
  function floatWobble(item, t) {
    const f = item._float;
    // hover 單顆凍結：paused 時 effT 凍在 pauseAt、resume 後靠 tOffset 補回暫停時長＝解凍無相位跳（同 orbit pause）
    const effT = (item._floatPauseAt != null ? item._floatPauseAt : t) - (item._floatTOffset || 0);
    const cycleLen = f.dur * 2;
    const cyclePos = ((effT + f.phase) % cycleLen + cycleLen) % cycleLen;
    let p = cyclePos < f.dur ? cyclePos / f.dur : 2 - cyclePos / f.dur;
    p = p * p * (3 - 2 * p);  // smoothstep ease in-out
    // hover 轉正因子：_straight 0→1 時 rotate 平滑收到 0（位移 wobble 不受影響＝user 只要角度轉正）；
    // _lastP 快取給 float 凍結（reduced motion）時 setStraighten 直接寫 rotate 用
    // 量化＋同值跳寫（見 q2 註解）：wobble 慢速段多數 tick 位移不足一個量化步＝整批不碰 DOM。
    // _floatDx/Dy 存量化值＝與螢幕實際位置一致（Phase 2.5 visualY / Phase 3 線端點 / 換形殘差錨全吃這兩值）
    const dx = q2(f.tx * p), dy = q2(f.ty * p);
    const dRot = q10((f.baseRot + f.rotDelta * p) * (1 - (item._straight || 0)));
    const tv = `${dx}px ${dy}px`;
    if (item._lastWobT !== tv) { item._lastWobT = tv; item._span.style.translate = tv; }
    const rv = `${dRot}deg`;
    if (item._lastWobR !== rv) { item._lastWobR = rv; item._span.style.rotate = rv; }
    item._floatDx = dx;
    item._floatDy = dy;
    item._lastP = p;
  }

  function tickFloat(nowMs) {
    // 先排下一幀（本幀即使被節流跳過也要讓 loop 存活）
    if (floatRunning) floatRaf = requestAnimationFrame(tickFloat);
    // 節流：距上次實際更新未達 FLOAT_MIN_DT（扣半幀容差，見 RAF_BEAT_SLACK_MS）就跳過本幀的重活
    const now = nowMs || performance.now();
    if (now - lastFloatTick < FLOAT_MIN_DT - RAF_BEAT_SLACK_MS) return;
    lastFloatTick = now;
    // 用這一幀的時間戳（rAF timestamp）而非執行當下：callback 每幀早晚不一＝位置跟著抖，且跟 GSAP（relocate 補償的
    // translate，吃幀開始時間）對不上＝兩者相加忽前忽後（user 2026-11-17 國家抖）
    const tRaw = now / 1000 - floatStart;
    const t = tRaw;
    // seesaw 時間：hover 時 freeze 在 pauseStart - offset；非 hover 時 raw - offset
    const seesawT = ringSeesawPauseStart != null
      ? ringSeesawPauseStart - ringSeesawTOffset
      : tRaw - ringSeesawTOffset;

    // B 企業環動畫：30 chip carousel flow + 三軸蹺蹺板 tilt
    //   Z 軸：in-plane rotation（±AMP°，週期 18s）
    //   Breath：X/Y 同步縮放（whole ring 脹/縮，週期 24s）→ 整環有時小有時大
    //   Deform：X/Y 反向縮放（拉長/壓扁，週期 14s，phase offset π/3 避免跟 breath 同步）→ aspect ratio 變化
    //   兩者疊加 → 不會永遠「扁=寬 / 高=窄」單一規律，組合更有機
    //   三軸振幅每輪 random 微調 → 不會看起來像完全循環的機械運動
    const ampZ      = tickAmp(ampStateZ,      seesawT, COMPANY_RING_SEESAW_PERIOD);
    const ampBreath = tickAmp(ampStateBreath, seesawT, 24);
    const ampDeform = tickAmp(ampStateDeform, seesawT, 14);
    const seesawZ = ampZ * Math.sin((seesawT / COMPANY_RING_SEESAW_PERIOD) * Math.PI * 2);
    const seesawCos = Math.cos(seesawZ);
    const seesawSin = Math.sin(seesawZ);
    const breath = 1 - ampBreath + ampBreath * Math.cos((seesawT / 24) * Math.PI * 2);
    const deform = ampDeform * Math.cos((seesawT / 14) * Math.PI * 2 + Math.PI / 3);
    let   seesawXScale = breath * (1 + deform);
    const seesawYScale = breath * (1 - deform);
    // 夾住企業環水平範圍：環脹到最寬時最外側 chip（含自身寬度）不可超出 viewport 左右
    //   rawX = 未乘 seesawXScale 的旋轉後 x（與下方 Phase 1 B 分支同公式）；chip 外緣 = |rawX|·sx + 半寬
    //   解 |rawX|·sx + 半寬 ≤ fitLimitX → sx ≤ (fitLimitX − 半寬)/|rawX|，取所有 chip 最緊者
    for (let i = 0; i < companyItems.length; i++) {
      const o = companyItems[i]._orbit;
      const effT = o.pauseStart != null ? (o.pauseStart - o.tOffset) : (t - o.tOffset);
      const vPos = o.v0 + (effT / o.period) * totalV * o.dir;
      const vWrapped = ((vPos % totalV) + totalV) % totalV;
      const angle = vToTheta(vWrapped) - Math.PI / 2;
      const rawX = Math.cos(angle) * o.rx * seesawCos
                 - (Math.sin(angle) * o.ry + companyItems[i]._zigzagY) * seesawSin;
      const absRaw = Math.abs(rawX);
      if (absRaw < 1) continue;
      const maxScale = (fitLimitX - ((companyItems[i]._boxW || 60) / 2 + RING_FIT_BUFFER)) / absRaw;
      if (maxScale < seesawXScale) seesawXScale = Math.max(0, maxScale);
    }
    // 同步 SVG outline 的三軸 tilt — 否則 chip 飄離靜止的 outline
    // 量化（0.02deg / 0.001 scale ≈ 邊緣 0.5px 內）＋跳寫：seesaw 慢速段（sine 峰谷）連續多幀同值，
    // 省掉大橢圓 stroke 的整片 repaint
    if (companyRingEllipse) {
      const deg = Math.round(seesawZ * 180 / Math.PI * 50) / 50;
      const sx = Math.round(seesawXScale * 1000) / 1000;
      const sy = Math.round(seesawYScale * 1000) / 1000;
      const ringTf = `translate(${cx} ${cy}) rotate(${deg}) scale(${sx} ${sy}) translate(${-cx} ${-cy})`;
      if (ringLastTf !== ringTf) { ringLastTf = ringTf; companyRingEllipse.setAttribute('transform', ringTf); }
    }

    // Phase 1: 軌道（hover 時 pauseStart 凍結）
    //   B 環（_ringFlow）：30 chip 共用 ωt 沿 ellipse arc-equal 流動，pattern 整塊繞橢圓走
    //   D 城市軌道：各自獨立傾斜橢圓，等角速繞行
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item._orbit) continue;
      if (!item._introOn) continue;   // intro 點燈未亮：跳過 orbit transform 寫入（省 recalc/paint）
      const o = item._orbit;
      const effT = o.pauseStart != null ? (o.pauseStart - o.tOffset) : (t - o.tOffset);
      let lx, ly, cosT, sinT, applySeesawScale;
      if (o._ringFlow) {
        // Speed profile：RING_SPEED_P 控制 chip 進 cap 加速程度（見 cumV 區段註解）
        const vPos = o.v0 + (effT / o.period) * totalV * o.dir;
        const vWrapped = ((vPos % totalV) + totalV) % totalV;
        const angle = vToTheta(vWrapped) - Math.PI / 2;
        lx = Math.cos(angle) * o.rx;
        // zigzag：chip 各自的 _zigzagY（奇偶定方向 + random 深淺）→ 不規則鋸齒環（隨 seesaw tilt/scale 一起變形）
        ly = Math.sin(angle) * o.ry + item._zigzagY;
        cosT = seesawCos; sinT = seesawSin;
        applySeesawScale = true;
      } else {
        // D 城市：等角速 axis-aligned 橢圓 + 固定 tilt
        const angle = o.angle0 + (effT / o.period) * Math.PI * 2 * o.dir;
        lx = Math.cos(angle) * o.rx;
        ly = Math.sin(angle) * o.ry;
        cosT = o.cosT; sinT = o.sinT;
        applySeesawScale = false;
      }
      // 先 z-旋轉再 scale x/y（scale 兩軸彼此可交換）
      let xRot = lx * cosT - ly * sinT;
      let yRot = lx * sinT + ly * cosT;
      if (applySeesawScale) {
        xRot *= seesawXScale;
        yRot *= seesawYScale;
      }
      item.x = o.cx + xRot;
      item.y = o.cy + yRot;
      // 國家底下的 item 藏著時：位置照算（被點開那刻要準、placeGatedNow 直接寫）、DOM 不寫；Phase 2 讀同一個旗標
      if (item._gated && (item._gateOff = item._anchor.classList.contains('atlas-filtered-out'))) continue;
      // 量化＋跳寫（見 q2 註解）；item.x/y 保留全精度給防撞/線端點計算
      const tf = `translate(${q2(item.x - item._initX)}px, ${q2(item.y - item._initY)}px)`;
      if (item._lastOrbitTf !== tf) { item._lastOrbitTf = tf; item._anchor.style.transform = tf; }
    }

    // Phase 1.4: D 城市每幀防撞 — 保證任兩座城市中心 ≥ CITY_MIN_SEP。各城市軌道半徑/方向獨立，漂移途中
    //   兩顆會互相靠近甚至穿過（舊版＝chip 疊成一個、連線塌掉，user 2026-06-30）。幾趟鬆弛把過近的對沿
    //   連心軸對推開、每趟夾回畫面內 → 城市永遠看得出 N 個、連線不消失。pool 已盡量分散故平時幾乎不動。
    if (cityList.length > 1) {
      // hover 凍結中的城市釘在「上一幀畫出來的位置」：下面的互推不推它，但 Phase 1 剛把它算回軌道原位——原本被鄰居推開著的城市
      // 一 hover 就跳回原位（最多 50px）＝方塊從游標下跳走 → mouseout → 解凍又被推回游標下 → mouseover…一秒閃好幾次，
      // 線跟底下的 item 永遠出不來（2026-11-16 headless 逐事件抓到；挨著別的國家的那幾顆才會）
      for (let i = 0; i < cityList.length; i++) {
        const c = cityList[i];
        if (c._orbit && c._orbit.pauseStart != null && c._shownX != null) { c.x = c._shownX; c.y = c._shownY; }
      }
      for (let pass = 0; pass < 4; pass++) {
        for (let i = 0; i < cityList.length; i++) {
          for (let j = i + 1; j < cityList.length; j++) {
            const a = cityList[i], b = cityList[j];
            // 距離用「視覺位置」量（邏輯位置 + relocate 過場的 translate 補償 offset）：
            // relocate 那 1.2s 兩顆的滑行路徑可能交叉，只保邏輯位置時視覺上仍會疊成一顆（2026-07-08 headless 實測）
            let dx = (b.x + (b._relocateOffsetX || 0)) - (a.x + (a._relocateOffsetX || 0));
            let dy = (b.y + (b._relocateOffsetY || 0)) - (a.y + (a._relocateOffsetY || 0));
            let dist = Math.hypot(dx, dy);
            if (dist >= CITY_MIN_SEP) continue;
            if (dist < 0.01) { dx = 1; dy = 0; dist = 1; }   // 完全重合 → 沿 x 軸拆開
            const push = (CITY_MIN_SEP - dist) / 2;
            const ux = dx / dist, uy = dy / dist;
            // hover 凍結中的城市（orbit paused）不推：推走會把 chip 從靜止游標下抽走 → 假 mouseout
            //   → 連線 clear + 重畫閃兩次；改由對向城市吃全量位移，min-sep 保證不變
            const aPinned = a._orbit && a._orbit.pauseStart != null;
            const bPinned = b._orbit && b._orbit.pauseStart != null;
            if (aPinned && bPinned) continue;
            if (aPinned)      { b.x += ux * push * 2; b.y += uy * push * 2; }
            else if (bPinned) { a.x -= ux * push * 2; a.y -= uy * push * 2; }
            else {
              a.x -= ux * push; a.y -= uy * push;
              b.x += ux * push; b.y += uy * push;
            }
          }
        }
        for (let i = 0; i < cityList.length; i++) {
          const c = cityList[i];
          // 夾制同樣在視覺空間做：過場中邏輯位置常貼軌道外緣（離邊 <60px），夾邏輯值會把上面
          // pairwise 推開的量整個吃回去（實測仍疊 -10px）。offset=0 時退化為原本的邏輯夾制。
          const ox = c._relocateOffsetX || 0, oy = c._relocateOffsetY || 0;
          c.x = Math.max(CITY_MIN_X, Math.min(CITY_MAX_X, c.x + ox)) - ox;
          c.y = Math.max(CITY_MIN_Y, Math.min(CITY_MAX_Y, c.y + oy)) - oy;
        }
      }
      // 重寫 D transform（覆蓋 Phase 1 寫的軌道位置成防撞後位置）；line 端點 Phase 3b 讀 item.x 自動跟上
      // 快取共用 _lastOrbitTf（與 Phase 1 同欄位＝追蹤「最後實際寫入值」，兩處寫誰後到誰作準）
      for (let i = 0; i < cityList.length; i++) {
        const c = cityList[i];
        c._shownX = c.x; c._shownY = c.y;
        // relocate 滑行中不量化：補償 translate（GSAP 逐幀、連續）＋這裡的 0.5px 步進相加＝每 0.5px 往回彈一次的鋸齒，
        // 手機 scale 1×DPR 3 看得到國家在抖（user 2026-11-17；桌面 ×0.78 較不明顯）。滑行中本來就逐幀寫＝不多成本
        const q = c._relocateTween ? (v => Math.round(v * 100) / 100) : q2;
        const tf = `translate(${q(c.x - c._initX)}px, ${q(c.y - c._initY)}px)`;
        if (c._lastOrbitTf !== tf) { c._lastOrbitTf = tf; c._anchor.style.transform = tf; }
      }
    }


    // SVG 企業環 outline = 完全靜止「軌道」概念，chip 沿這條 ellipse 流動（行星繞日視覺）

    // Phase 2: A/C label 浮動（只動 span transform；快取 _floatDx/Dy 給 Phase 3 用）
    //   B 企業環 chip 跳過此 phase — user 要求拿掉 ring 上的 chip floating，靜態靠 ellipse 旋轉
    //   init 時設的 span.style.rotate = baseRot 不被 phase 2 覆蓋，B chip 保留隨機靜態傾斜
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item._introOn) continue;   // intro 點燈未亮：跳過 wobble
      if (!item._float) continue;
      if (item.category === 'B') continue;
      if (item._asList) continue;   // 單一節點：list 形態中的節點不吃 wobble（會蓋掉 list 排版）
      if (item._gateOff) continue;  // 國家底下、沒被點開（Phase 1 剛更新的旗標）
      // 用 CSS individual translate + rotate（不衝突 .atlas-cat-b 的 transform: translate(-50%, -50%) 與 .atlas-name 的 translateY(-50%)）
      floatWobble(item, t);
    }

    // Phase 2.5: B（黑底 chip 企業）動態調 z-index — 分割綫（y=cy）以上 → z=0 鑽到 A/C(z:1) 下面，以下 → z=2 浮上來
    //   D 國家恆 z=2：原本跟 B 一起翻，但上半部 z=0 會讓 20px 方塊被幾百個 label 埋住 →
    //   idle 城市連線看起來連到空氣、hover 中被防撞推過線時 z 翻掉 → label 搶走 hover 假 mouseout（user 2026-08-08）
    //   深度錯覺只留給中央 B 企業環（ellipse 才有「繞到後面」的視覺語意）
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item._introOn) continue;   // intro 點燈未亮：跳過 z-index 寫入
      if (!item._anchor) continue;
      if (item.category !== 'B' && item.category !== 'D') continue;
      if (item === hoverPinnedItem) continue;   // hover 中的 chip 釘 z=4（pinHoverZ），不參與翻面
      // D=3 不是 2：B 環下半部也是 z=2，同 z 靠 DOM 順序、B chip 蓋住國家小方塊照樣「連線連到空氣」
      const visualY = item.y + (item._floatDy || 0);
      const z = item.category === 'D' ? 3 : (visualY < cy ? 0 : 2);
      if (item._lastZ !== z) {
        const a = item._anchor;
        // 被 hover 淡成 0.25 的 chip 不疊複本：兩張半透明疊起來＝0.44、移動中突然變亮（user 2026-11-21）→ 直接換層（淡的時候看不出來）
        if (item.category === 'B' && item._lastZ != null && !viewMorphing && !item._asList && !item._fadingOut
          && !(content.classList.contains('atlas-dimmed') && !item._span.classList.contains('atlas-highlight'))
          && (a.style.opacity === '' || a.style.opacity === '1') && !a.classList.contains('atlas-filtered-out')) {
          crossfadeZ(item, item._lastZ, z);
        } else {
          flushZFade(item);
          a.style.zIndex = String(z);
        }
        item._lastZ = z;
      }
    }

    // Phase 3: 線端點動態挑 box 邊（兩端都當下最近，避免被 city label 擋）
    //   只更新 activeLines（當下高亮可見的）— idle 時 0 條，隱形線不白算（A2）
    activeLines.forEach(updateLineEndpoints);
    // Phase 3b: 城市間預設連線端點同步（兩端都是城市，都在 Phase 1 orbit 後位置更新）
    //   全 pair 池後多數線恆 retractT=1 隱形 → 收縮到位後補算最後一幀（消掉殘 stub）就跳過，
    //   每幀實際更新量維持「可見環 + 動畫中」≈ 原本 10 條
    for (let i = 0; i < cityLines.length; i++) {
      const cl = cityLines[i];
      if (cl.retractT >= 1) {
        if (!cl._collapsedSynced) { updateCityLineEndpoints(cl); cl._collapsedSynced = true; }
        continue;
      }
      cl._collapsedSynced = false;
      updateCityLineEndpoints(cl);
    }
  }
  // rAF 只在 stage（星雲）實際顯示時跑。list view（手機預設 + 桌面切換）、背景分頁、
  //   手機直向轉向提示都會把 stage display:none → 暫停整個 tickFloat，不必逐幀對隱藏的 map
  //   寫 ~250 個 transform + ~190 條線端點。各 stage.style.display 變動點都會呼叫此函式重新評估。
  //   暫停期間累積時間在恢復時補回 floatStart → ambient 漂移從停的地方接續、不跳。
  // 單一節點遮罩架構（2026-08-25）：morph 期間 wobble 時鐘全程凍結（含 list 停留期＝stage 藏），
  // 回 map 收尾 refreshFloatRunning 用既有 floatPausedAt 補償 → 從凍結相位接續、落點零跳動。
  // 宣告在此（refreshFloatRunning init 就會讀，宣告在 morph 區會 TDZ）
  let viewMorphing = false;
  // mode3：切 list／回星雲的 morph 期間背景色相暫停（user 2026-11-04：過渡中 chip 色跟底色對不上）。
  // 只停本來在跑的（鉛筆 Pause 過的不動）；中途反向切＝沿用同一次暫停、最後落地那段才恢復；離頁 cleanup 兜底
  let morphHuePaused = false;
  const pauseHueForMorph = () => {
    if (morphHuePaused || !document.body.classList.contains('mode-color') || !isColorLoopRunning()) return;
    stopSiteColorLoop();
    morphHuePaused = true;
  };
  const resumeHueAfterMorph = () => {
    if (!morphHuePaused) return;
    morphHuePaused = false;
    if (document.body.classList.contains('mode-color')) startSiteColorLoop();   // 過渡中切離 mode3＝不重啟
  };
  // 反向 morph「全 item 掀完」提前解凍（user 08-25：host 圈落地後呆等城市線收尾才轉）：
  // mask 全離場＋落點量測全完成後，wobble 不必等 master（被城市/線 2.25s 拖尾）收尾
  let floatThawEarly = false;
  function refreshFloatRunning() {
    // 減少動態：定位一次後凍結，不持續 rAF 漂浮（WCAG 2.3.3 / 2.2.2）。tickFloat 用絕對時間算位置、
    // floatRunning 維持 false → 跑一幀即完整定位且不自排下一幀；display/visibility 變動時再補定位一次。
    // ?perf=nofloat（實機效能診斷，helpers.js）走同一條：畫面靜止、位置照算
    if (prefersReducedMotion() || SCCDHelpers.perf.has('nofloat')) {
      if (!document.hidden && stage.style.display !== 'none') tickFloat(performance.now());
      return;
    }
    const want = !document.hidden && !menuPausedAtlas && (!viewMorphing || floatThawEarly) && stage.style.display !== 'none';
    if (want && !floatRunning) {
      if (floatPausedAt != null) { floatStart += (performance.now() - floatPausedAt) / 1000; floatPausedAt = null; }
      floatRunning = true;
      floatRaf = requestAnimationFrame(tickFloat);
    } else if (!want && floatRunning) {
      floatRunning = false;
      floatPausedAt = performance.now();
      if (floatRaf) { cancelAnimationFrame(floatRaf); floatRaf = null; }
    }
  }
  refreshFloatRunning();   // 桌面預設 map view → 啟動；手機 init 稍後 display:none + refresh 會停
  document.addEventListener('visibilitychange', refreshFloatRunning);
  // 手機 menu 開著時暫停 float loop（mobile-menu.js 呼叫，同 /create 的 setCreateAppPaused pattern）：
  // tickFloat 每幀 ~250 個 transform 的持續 jank 會吃掉 menu 時間制 GSAP reveal → 選項跳出/卡死。
  // overlay 全屏蓋住星雲，暫停零損失；恢復時 refreshFloatRunning 會補回暫停時間，漂移不跳。
  // 只掛 atlas 頁那份：atlas 頁 list view 待機時紙上那份同跑，它掛上會蓋掉 atlas 頁的 hook、收紙時連帶刪掉
  if (root === document) window.setAtlasFloatPaused = (paused) => { menuPausedAtlas = !!paused; refreshFloatRunning(); };
  cleanupFns.push(() => {
    floatRunning = false;
    if (floatRaf) cancelAnimationFrame(floatRaf);
    document.removeEventListener('visibilitychange', refreshFloatRunning);
    if (root === document) delete window.setAtlasFloatPaused;
  });

  // ── Hover 連動 + 細節面板 ────────────────────────────
  const nameEl = /** @type {HTMLElement} */ (detail.querySelector('[data-atlas-detail-name]'));
  const descEl = /** @type {HTMLElement} */ (detail.querySelector('[data-atlas-detail-desc]'));
  const headEl = /** @type {HTMLElement|null} */ (detail.querySelector('[data-atlas-detail-head]'));
  const footEl = /** @type {HTMLElement|null} */ (detail.querySelector('[data-atlas-detail-foot]'));
  // 黑頭區（2026-09-09 兩區設計）：主行 bold（en+zh 併排）＋可選副行 regular；無內容＝display:none 整卡維持三原色
  function setDetailHead(mainEn, mainZh, subEn, subZh) {
    if (!headEl) return;
    const row = (cls, en, zh) => {
      const d = document.createElement('div');
      d.className = cls;
      if (en) { const s = document.createElement('span'); s.textContent = en; d.appendChild(s); }
      if (zh) { const s = document.createElement('span'); s.dataset.zh = ''; s.textContent = zh; d.appendChild(s); }
      return d;
    };
    headEl.appendChild(row('atlas-detail-head-main', mainEn, mainZh));
    if (subEn || subZh) headEl.appendChild(row('atlas-detail-head-sub', subEn, subZh));
    headEl.classList.add('has-content');
  }
  // mask（2026-08-16 卡片進場改 clip-reveal）：定位/旋轉/遮罩載體，卡片在內滑動（見 atlas.css #atlas-detail-mask）
  const detailMask = /** @type {HTMLElement|null} */ ($('#atlas-detail-mask'));

  // 卡片 4 方向藏定位＝revealHidden()（scroll-animate.js，±110 過衝防 dpr hairline）

  let detailTween = null;
  /** @type {'hidden' | 'visible'} */
  let panelTarget = 'hidden';

  // 卡片寬度貼齊「實際最長一行」文字寬（user 2026-06-08：atlas 說明卡寬度要以裡面文字寬為主）。
  // 為何需要：#atlas-detail 是 position:fixed width:auto + max-width:380 = shrink-to-fit，但長 title 的「未換行
  //   max-content」超過 380 → 卡片被頂到 380、實際 wrap 後最長行卻較窄 → 右側留白。CSS 無法縮到「最長 wrap 行」，
  //   故用 TreeWalker 量每行 rect 取最寬設 inline width（沿用 footer/sticky-chip snug pattern）。
  // rotation：mask 有 CSS transform:rotate(var(--atlas-detail-rot))（2026-08-16 由卡片搬到 mask）→
  // 量測前用 inline transform:'none' 暫蓋 mask、量完還原（否則 getClientRects 在旋轉座標被放大）。
  // 卡片自身的滑動 translate 不用蓋：平移不改寬度、左緣基準與文字 rects 同步位移相消。
  function snugDetailWidth() {
    detail.style.width = '';                 // 回 max-width:380 shrink-to-fit、讓長 title 在 380 內 wrap
    detail.style.minWidth = '0';             // 解除 CSS min-width:240 → 短內容(PIXAR/BMW)也貼齊不被撐到 240
    const rotEl = detailMask || detail;
    const savedTransform = rotEl.style.transform;
    rotEl.style.transform = 'none';          // 量測時拿掉旋轉
    void detail.offsetWidth;                 // force reflow
    // 兩區設計後 container padding=0、左右 padding 在 .atlas-detail-body（head 同值）→ 改讀 body 才量得到內縮
    const cs = getComputedStyle(detail.querySelector('.atlas-detail-body') || detail);
    const padL = parseFloat(cs.paddingLeft) || 0;
    const padR = parseFloat(cs.paddingRight) || 0;
    const left = detail.getBoundingClientRect().left + padL;
    let maxRight = 0;
    const walker = document.createTreeWalker(detail, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (!node.nodeValue || !node.nodeValue.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        const off = r.right - left;
        if (off > maxRight) maxRight = off;
      }
    }
    if (maxRight > 0) detail.style.width = `${Math.ceil(maxRight) + padL + padR}px`;  // CSS min-width:240/max-width:380 仍 clamp
    rotEl.style.transform = savedTransform;  // 還原 → rotation 回到 CSS var 控制
  }

  // ── 國家 detail 分批輪播（每 4s clip-path 換下一批；hover 期間持續，hover-out / 切換時停）──
  let detailBatchTimer = null;
  let detailBatches = [];
  let detailBatchIdx = 0;
  let descClipTween = null;
  // 每批筆數（2 行/筆）：桌面 8 筆連標題仍在 max-height:70vh 內不被裁；
  // 矮橫向 70vh ≈ 273px 只裝得下 3 筆（user 2026-07-06「不要被 crop、反正會自動輪播」→ 縮批不捲動）
  // 直向 3 筆：row 直排（企業上/類別下＝每筆 4 行變高）+ 卡片限高半屏（50vh-16），5 筆會被底裁
  const DETAIL_BATCH_SIZE = isLandscapeGateAtlas ? 3 : (isPortraitDotAtlas ? 3 : 8);  // 橫向矮 3 / 直向 3 / 桌面 8

  // D 卡列右欄關係文字：wsg/ind 直接吃 activities 分頁同一組 ui_labels（act.workshop / act.industry），
  //   後台改 activities 叫法這裡自動跟（user 2026-09-13 拍板同源，撤回獨立 atlas.rel.* key）；
  //   缺 key/離線 fallback buildAtlas 硬編 labelEn/Zh。渲染與卡寬量測 probe 共用，後台改字卡寬才一致。
  //   REL_LABEL_KEYS 宣告在上方 labels 渲染區（避免 TDZ）。
  function relLabel(rel) {
    const o = atlasUiLabels && atlasUiLabels[REL_LABEL_KEYS[String(rel.id).split('-')[0]]];
    return { en: (o && o.en) || rel.labelEn, zh: (o && o.zh) || rel.labelZh };
  }
  // 單位「類型」文字（hover 卡底部類型帶＋list 副標，seed 自 PARTNER_TYPES）同樣吃 act.*（user 2026-09-13 統一）；
  //   ec（體驗營）無對應 act key、維持硬編
  function typeLabel(item) {
    const o = atlasUiLabels && atlasUiLabels[REL_LABEL_KEYS[String(item.id).split('-')[0]]];
    return { en: (o && o.en) || item._listTypeEn, zh: (o && o.zh) || item._listTypeZh };
  }
  // 國家卡一列要標的分類：自己的；同一家另一個分類（_twin）沒另外出一顆、又沒被篩選關掉＝一起標（就職在前，同 list 欄序）
  function detailCats(/** @type {any} */ rel) {
    const t = rel._twin;
    const both = t && t._anchor && t._anchor.classList.contains('atlas-filtered-out') && (isMobileAtlas || catAllowsItem(t));
    if (!both) return [relLabel(rel)];
    return (String(rel.id).startsWith('em-') ? [rel, t] : [t, rel]).map(relLabel);
  }

  // 一筆 = 左 title（英中各一行，過長 marquee）+ 右 類別（regular）
  // 外層 .atlas-detail-row-clip（overflow:hidden）給切批時的 yPercent clip-reveal（同 list view 切換）
  function buildDetailRow(rel) {
    const clip = document.createElement('div');
    clip.className = 'atlas-detail-row-clip';
    const row = document.createElement('div');
    row.className = 'atlas-detail-row';
    const main = document.createElement('div');
    main.className = 'atlas-detail-row-main';
    const addLine = (cls, text) => {
      const span = document.createElement('span');
      span.className = cls;
      // cell：切批四向 clip-reveal 的動畫目標（遮罩＝span 的 fit-content 寬）；marquee 動更內層 inner
      const cell = document.createElement('span');
      cell.className = 'atlas-detail-cell';
      const inner = document.createElement('span');
      inner.className = 'atlas-marquee-inner';
      inner.textContent = text;
      cell.appendChild(inner);
      span.appendChild(cell);
      main.appendChild(span);
    };
    if (rel.textEn) addLine('atlas-detail-row-en', rel.textEn);
    if (rel.textZh && rel.textZh !== rel.textEn) addLine('atlas-detail-row-zh', rel.textZh);
    row.appendChild(main);
    const cat = document.createElement('div');
    cat.className = 'atlas-detail-row-cat';
    // 每個分類的英中兩行各包一組 clip>cell、各自滑（遮罩貼 label 寬 → 平移 contained 在自己那個分類的框內）。
    // 一家標兩個分類（detailCats）＝兩組遮罩分開進出，不是兩個分類疊成一塊一起滑（user 2026-12-04）
    detailCats(rel).forEach((rl, i) => {
      const catClip = document.createElement('span');
      catClip.className = i > 0 ? 'atlas-detail-cat-clip cat-more' : 'atlas-detail-cat-clip';   // 第二個分類另起一段
      const catCell = document.createElement('span');
      catCell.className = 'atlas-detail-cell';
      if (rl.en) { const e = document.createElement('span'); e.textContent = rl.en; catCell.appendChild(e); }
      if (rl.zh) { const z = document.createElement('span'); z.className = 'cat-zh'; z.textContent = rl.zh; catCell.appendChild(z); }
      catClip.appendChild(catCell);
      cat.appendChild(catClip);
    });
    row.appendChild(cat);
    clip.appendChild(row);
    return clip;
  }

  function renderDetailBatch(idx) {
    if (!descEl) return;
    descEl.innerHTML = '';
    (detailBatches[idx] || []).forEach(rel => descEl.appendChild(buildDetailRow(rel)));
    // 卡片固定寬 → title 子欄受限，過長自動 marquee。
    // ⚠️ marquee 量寬是 forced reflow：若在切批當幀同步跑，會卡在 reveal 起跑那一幀（user 2026-09-02 報 reveal 卡頓）。
    //   延到下一幀 rAF → 切批幀只做 DOM 重建 + reveal 'from' set（純寫、無 layout 讀）＝reveal 首幀不卡。
    //   transform 不影響 offsetWidth，延後量測仍準；hover-out 清空後 querySelector 撲空＝no-op、安全。
    // tolerance:1 — en/zh 改 fit-content 後遮罩貼齊文字，subpixel 進位可能讓剛好貼齊的行 scrollWidth-offsetWidth===1 假溢出
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => applyMarqueeOverflow(descEl, '.atlas-detail-row-en, .atlas-detail-row-zh', '.atlas-marquee-inner', { tolerance: 1 }));
    } else {
      applyMarqueeOverflow(descEl, '.atlas-detail-row-en, .atlas-detail-row-zh', '.atlas-marquee-inner', { tolerance: 1 });
    }
  }

  function stopDetailBatchCycle() {
    if (detailBatchTimer) { clearInterval(detailBatchTimer); detailBatchTimer = null; }
    if (descClipTween) { descClipTween.kill(); descClipTween = null; }
    if (descEl) descEl.style.height = '';   // 換批寬高補間（在 descClipTween 裡）中途停＝放掉鎖高
  }

  /** @param {any[]} related @param {(batch: any[]) => {w:number, cat:number}} sizeOf 每批的卡寬（px）與 cat 欄寬 */
  function startDetailBatchCycle(related, sizeOf) {
    stopDetailBatchCycle();
    // 每批裝 DETAIL_BATCH_SIZE「列高」：標兩個分類的那列（detailCats）是兩列高，照高度算才不會把卡撐出上限
    detailBatches = [];
    let cur = [], used = 0;
    related.forEach(rel => {
      const n = detailCats(rel).length;
      if (cur.length && used + n > DETAIL_BATCH_SIZE) { detailBatches.push(cur); cur = []; used = 0; }
      cur.push(rel); used += n;
    });
    if (cur.length) detailBatches.push(cur);
    detailBatchIdx = 0;
    // 每批自己的寬高（user 2026-11-19；取代 09-28「換批不縮高＝鎖最高批」）：寬＝sizeOf(batch)，高＝該批列高——
    //   全部列一次塞進 desc、單次 reflow，每批高＝該批末列底 − 首列頂（含列距；逐批塞＋量＝每批一次 reflow，
    //   多批城市實測 ~30ms 卡 hover 首幀）。用 offsetTop 差不用逐列 offsetHeight 相加：後者取整誤差逐列累加會少算幾 px。
    //   第 0 批直接套；換批＝舊批退完 → 盒子空著補間寬（--atlas-detail-w）高到下一批（DUR.medium）→ 新批進場
    const sizes = detailBatches.map(sizeOf);
    /** @type {number[]|null} */
    let heights = null;
    if (descEl && detailBatches.length > 1) {
      const clips = related.map(buildDetailRow);
      descEl.replaceChildren(...clips);
      const tops = clips.map(c => c.offsetTop);
      const cs = getComputedStyle(descEl);
      const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
      let i = 0;
      heights = detailBatches.map(b => {
        const last = clips[i + b.length - 1];
        const h = last.offsetTop + last.offsetHeight - tops[i] + pad + 1;   // +1：offsetTop/Height 取整保底（寧高 1px 不縮）
        i += b.length;
        return h;
      });
    }
    const applySize = (/** @type {number} */ idx) => {
      const sz = sizes[idx];
      detail.style.setProperty('--atlas-cat-col', `${sz.cat}px`);
      detail.style.setProperty('--atlas-detail-w', `${sz.w}px`);
      if (descEl && heights) descEl.style.minHeight = `${heights[idx]}px`;
    };
    applySize(0);
    renderDetailBatch(0);
    if (detailBatches.length <= 1) return;  // 只有一批 → 不輪播
    detailBatchTimer = setInterval(() => {
      const next = (detailBatchIdx + 1) % detailBatches.length;
      const swap = () => { detailBatchIdx = next; renderDetailBatch(next); };
      if (typeof gsap === 'undefined') { applySize(next); swap(); return; }
      if (descClipTween) descClipTween.kill();
      // 切批四向 clip-reveal：per-cell fit-content 遮罩。gsap 動每列的 .atlas-detail-cell（block、寬＝其外 span 的
      //   fit-content 貼文字寬）→ xPercent/yPercent ±110% 平移「只滑自己文字寬/行高」，並在 span / cat-clip 的
      //   overflow:hidden 邊被裁 → 四向皆 contained 在「該 item 自己的 box」內（user 2026-09-02 重啟四向需求，
      //   此 per-cell 內層 box 結構就是當時因成本擱置的那條路）。
      //   ⚠️ 只動 transform 走 compositor；禁用 clip-path（每幀 full repaint＝卡頓源，memory 明令勿回退）。
      //   ⚠️ marquee 動更內層 .atlas-marquee-inner，與 cell 不同元素、不撞（memory gsap_nullifies_css_individual_transform）。
      //   ⚠️ 方向每列只抽一次、同列 3 cell 共用（列讀作一個 item 不撕裂）；分開對 x/y 抽會湊出對角線。
      // user 2026-09-12：城市卡內容切批只上下進場（yPercent ±110），不要左右
      const pickDir = () => revealHidden(Math.random() < 0.5 ? 'top' : 'bottom');
      const rowCells = () => [...descEl.querySelectorAll('.atlas-detail-row')]
        .map(rowEl => [...rowEl.querySelectorAll('.atlas-detail-cell')])
        .filter(cells => cells.length);
      const slideIn = () => {   // swap 後：新批每列 cell 由隨機方向 clip-reveal 滑入
        const inTl = gsap.timeline();
        rowCells().forEach((cells, ri) => {
          const d = pickDir();
          inTl.from(cells, {
            xPercent: d.xPercent, yPercent: d.yPercent,
            duration: MOTION.MIN, ease: EASE.enter,
            clearProps: 'transform',   // 揭露後清 inline transform → 回自然流、不干擾下次量測與 marquee
          }, ri * 0.05);
        });
        descClipTween = inTl;
      };
      // 三段依序：舊批退完 → 盒子空著補間到下一批的寬高 → 新批進場（user 2026-12-04「寬度改變了，但還殘留一下上一個群組的文字」：
      // 11-19 起退場同拍就補間＝舊字還在、盒子已在變，被擠被裁；更早是 swap 後才補間＝新字進場中盒子還在變，11-19 嫌晚）。
      // 舊列退完仍在 DOM（藏在各自遮罩外）撐著自然高 → min-height 縮不下去，補間期間改鎖 height、到位再換回 min-height
      const resizeThenIn = () => {
        const cur = sizes[detailBatchIdx];
        if (!descEl || !heights || (cur.w === sizes[next].w && cur.cat === sizes[next].cat && heights[detailBatchIdx] === heights[next])) { swap(); slideIn(); return; }
        descEl.style.height = `${descEl.offsetHeight}px`;
        descEl.style.minHeight = '';
        detail.style.setProperty('--atlas-cat-col', `${sizes[next].cat}px`);
        descClipTween = gsap.timeline({ onComplete: () => { applySize(next); descEl.style.height = ''; swap(); slideIn(); } })
          .to(detail, { '--atlas-detail-w': `${sizes[next].w}px`, duration: DUR.medium, ease: EASE.move }, 0)
          .to(descEl, { height: heights[next], duration: DUR.medium, ease: EASE.move }, 0);
      };
      const outTl = gsap.timeline({ onComplete: resizeThenIn });
      rowCells().forEach((cells, ri) => {
        const d = pickDir();   // 出/入方向各自獨立隨機（沿用今日行為）
        outTl.to(cells, {
          xPercent: d.xPercent, yPercent: d.yPercent,
          duration: DUR.fast, ease: EASE.exitSoft,
        }, ri * 0.04);
      });
      descClipTween = outTl;
    }, 4000);
  }

  cleanupFns.push(stopDetailBatchCycle);

  // mode 'title'＝國家小卡：只有國名＋「點一下」提示（桌面 hover；點了才長成整張，見 morphCountryCard）；
  // keepLook＝沿用目前的底色與角度（同一張卡在小卡 ⇄ 整張之間變大縮小，不是換一張）
  function fillDetailContent(item, ids, mode, keepLook) {
    killDetailMorph();
    // 每次出現都隨機三原色 bg + ±3° 旋轉，文字一律黑（亮三原色底→黑色內容原則）
    const bg = keepLook ? detail.style.backgroundColor : SCCDHelpers.getRandomAccentColor();
    if (!keepLook) {
      const rot = (Math.random() * 6 - 3).toFixed(2);
      detail.style.backgroundColor = bg;
      detail.style.color = 'var(--color-black)';
      // 旋轉消費規則在 mask（clip 跟著旋轉角）→ var 設在 mask；無 mask fallback 設回 detail
      (detailMask || detail).style.setProperty('--atlas-detail-rot', `${rot}deg`);
    }
    if (headEl) { headEl.innerHTML = ''; headEl.classList.remove('has-content'); }   // 黑頭逐卡重填（國家卡無 head）
    if (footEl) { footEl.innerHTML = ''; footEl.classList.remove('has-content'); footEl.style.backgroundColor = ''; }   // 底部類型帶逐卡重填（partner 才有）
    stopDetailBatchCycle();  // 切換 item / 重填內容先停掉上一個國家的輪播

    if (nameEl) {
      nameEl.innerHTML = '';
      nameEl.style.marginBottom = ''; // 重置回 CSS 預設 10px；co/em 有國家時下面覆寫成貼齊國家的窄距
      // 老師＝名字後接（本人國家），同 list（user 2026-10-21）；其他類的國家在卡身另列、不接名字
      const nc = listCountrySuffix(item);
      const ncOn = nc && nc.always;
      if (item.textEn) {
        const en = document.createElement('div');
        en.textContent = item.textEn + (ncOn ? nc.en : '');
        nameEl.appendChild(en);
      }
      if (item.textZh && item.textZh !== item.textEn) {
        const zh = document.createElement('div');
        zh.className = 'atlas-detail-name-zh';
        zh.textContent = item.textZh + (ncOn ? nc.zh : '');
        nameEl.appendChild(zh);
      }
    }

    if (descEl) {
      descEl.innerHTML = '';
      descEl.style.minHeight = '';   // 上一張國家卡的「最高批」鎖高（startDetailBatchCycle）不可帶到別張卡
      if (item.category === 'D' && mode === 'title') {
        // 國家小卡：國名下放一行提示，卡寬固定＝提示那一行的字寬（user 2026-11-19「box 寬度改成固定是這個提示文字的寬度」，
        // 取代同日稍早「卡寬＝國名字寬」）＝提示放進來、還是單份的時候先量最長一行；提示照樣跑馬燈（同輪「要 marquee」）＝
        // 字剛好放得下也跑 → tolerance −∞ 讓 applyMarqueeOverflow 不看有沒有溢出、一律建雙份
        const hint = document.createElement('div');
        hint.className = 'atlas-detail-hint';
        const inner = document.createElement('span');
        inner.className = 'atlas-marquee-inner';
        // 字走後台 ui_labels（key=atlas.detail.hint）；缺/離線 fallback 硬編（同 atlas.detail.host）。括號＝半形、前台加
        const hk = atlasUiLabels && atlasUiLabels['atlas.detail.hint'];
        inner.textContent = `(${(hk && hk.en) || 'Click to view'} ${(hk && hk.zh) || '點一下瀏覽'})`;
        hint.appendChild(inner);
        descEl.appendChild(hint);
        snugDetailWidth();
        applyMarqueeOverflow(descEl, '.atlas-detail-hint', '.atlas-marquee-inner', { tolerance: -Infinity });
        // 第一趟從外面跑進來（user 同輪「hover 的時候這個文字是從它的 box 外面 marquee」）：先用同樣的速度從這一行的右緣外
        // 走到定位、再接無限循環（atlas.css atlas-marquee-lead）。這一行＝卡的內距以內（同輪「加上左右 padding」＝字不跑到卡緣）。
        // 減少動態＝上面沒建雙份、兩個值都是空的＝不設
        const dist = -parseFloat(hint.style.getPropertyValue('--marquee-distance')), dur = parseFloat(hint.style.getPropertyValue('--marquee-duration'));
        if (dist > 0) {
          hint.style.setProperty('--marquee-from', `${hint.offsetWidth}px`);
          hint.style.setProperty('--marquee-lead', `${(dur * hint.offsetWidth / dist).toFixed(2)}s`);
        }
      } else if (item.category === 'D') {
        // 國家：desc 列出相關合作單位/系友就職，每筆「左 title(英中各行) + 右 類別」。
        //   不一次列完 → 每 4s clip-path 換下一批（startDetailBatchCycle），hover 期間持續輪播。
        //   卡片寬以內容為主、380 為上限 → title 子欄受限時自動 marquee。
        //   min(…, 100vw-152px)：直向手機卡片左緣讓開左下切換膠囊（24 + 88 膠囊 + 8 呼吸 +
        //   ~15 卡片 ±3° 旋轉 bbox 外擴；inline min-width 會蓋 CSS max-width，必須在這裡一起 cap）；
        //   桌面/橫向 100vw 大 → 維持 380。
        const related = [...ids]
          .filter(id => id !== item.id)
          .map(id => itemMap.get(id))
          .filter(Boolean)
          .filter(rel => rel.category !== 'D')  // 不列其他國家節點（多國工作營會把別國 D 節點也拉進同 group）
          // 依英文名 A-Z、沒英文名退回中文（同 list 的 nameKey 排法；user 2026-11-16）
          .sort((a, b) => (a.textEn || a.textZh || '').localeCompare(b.textEn || b.textZh || '', 'en', { sensitivity: 'base' }));
        // 卡寬以內容為主（user 2026-08-11，取代固定 380）：量「全部 related」最寬 title/label
        // （不只當前批 → 4s 批次輪播間卡寬穩定不跳）；cat 欄同步縮成最寬 label（--atlas-cat-col，
        // 各列左緣仍對齊一直欄）。380 仍是上限（超長 title 走 marquee）、240 下限、直向另有 100vw-152 cap。
        // ⚠️ 批次量測（原本逐 rel「寫 textContent → 讀 offsetWidth」交錯 = O(n) forced reflow，實測 hover 首幀 132ms；
        //   profiler 2026-09-01）→ 改成先 append 全部 probe span（純寫），再一次讀所有 offsetWidth（單次 reflow）。
        const meas = document.createElement('div');
        meas.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;white-space:nowrap;';
        // maxWidth:none — .atlas-detail-row-en 現帶 max-width:100%（切批遮罩用），量測探針要量純文字自然寬、不可被夾
        const mkProbe = (cls, text) => { const s = document.createElement('span'); s.className = cls; s.style.display = 'inline-block'; s.style.maxWidth = 'none'; s.textContent = text; meas.appendChild(s); return s; };
        // 卡的寬高跟「當批」內容走（user 2026-11-19「根據當前實際文字的 box 動態調整，每一頁的 size 不一定一樣」；
        // 取代 08-11「量全部 related 取最寬、批次間卡寬穩定」與 09-28「換批不縮高」）：這裡只逐 rel 量一次寬（單次 reflow），
        // 每批的寬＝該批最寬 title＋最寬 label，高＝該批列高（startDetailBatchCycle 算、換批時補間過去）
        const probes = related.map(rel => ({
          rel,
          t: [rel.textEn && mkProbe('atlas-detail-row-en', rel.textEn), rel.textZh && rel.textZh !== rel.textEn && mkProbe('atlas-detail-row-en', rel.textZh)].filter(Boolean),
          c: detailCats(rel).flatMap(rl => [rl.en && mkProbe('atlas-detail-row-cat', rl.en), rl.zh && mkProbe('atlas-detail-row-cat', rl.zh)]).filter(Boolean),
        }));
        detail.appendChild(meas);   // 一次 append 完才讀 → 讀第一個 offsetWidth 觸發單次 layout、其餘走快取
        const relW = new Map(probes.map(p => [p.rel, { t: Math.max(0, ...p.t.map(x => x.offsetWidth)), c: Math.max(0, ...p.c.map(x => x.offsetWidth)) }]));
        meas.remove();
        // 左右 padding 讀 body 實值（--card-pad-s，改 token 不用回來改）、12=row gap；+2 防 marquee 臨界誤判
        const bcs = getComputedStyle(detail.querySelector('.atlas-detail-body') || detail);
        const padX = (parseFloat(bcs.paddingLeft) || 0) + (parseFloat(bcs.paddingRight) || 0);
        // 寬走 CSS var：每批只換 --atlas-detail-w（GSAP 補間得了 px 字串）；上限仍在 min() 裡（--atlas-detail-max：橫向手機收窄；
        // 100vw-152：直向讓開左下膠囊；inline min-width 會蓋 CSS max-width → 上限要寫進這裡）
        detail.style.width = detail.style.minWidth = 'min(var(--atlas-detail-w, 240px), var(--atlas-detail-max, 380px), 100vw - 152px)';
        startDetailBatchCycle(related, batch => {
          let t = 0, c = 0;
          batch.forEach(rel => { const w = relW.get(rel) || { t: 0, c: 0 }; t = Math.max(t, w.t); c = Math.max(c, w.c); });
          return { w: Math.max(240, Math.ceil(t + c + 12 + padX + 2)), cat: Math.ceil(c) };
        });
      } else if (String(item.id).split('-')[0] === 'co' || String(item.id).split('-')[0] === 'em') {
        // 系友環（2026-09-09 兩區設計）：Hosted/Joined by Alumni 描述搬進黑頭（bold 白字）；
        //   三原色身＝title＋國家（有填才顯示，EN ISO 碼、ZH 中文全名，同 list 副標慣例；title 緊貼國家走 s token）。
        const isHost = String(item.id).split('-')[0] === 'co';
        // 關係類別文字走後台 ui_labels（key=atlas.detail.host / atlas.detail.employ）；缺/離線 fallback 硬編（同 faculty.type）
        const hk = atlasUiLabels && atlasUiLabels[isHost ? 'atlas.detail.host' : 'atlas.detail.employ'];
        setDetailHead((hk && hk.en) || (isHost ? 'Hosted by Alumni' : 'Joined by Alumni'), (hk && hk.zh) || (isHost ? '系友主持' : '系友就職'));
        if (item._countryCode) {
          nameEl.style.marginBottom = 'var(--space-en-zh-s)';   // title 是 s 級 → 跟 s token 連動（原寫死 2px）
          const countryEn = document.createElement('div');
          countryEn.textContent = item._countryCode.toUpperCase();
          descEl.appendChild(countryEn);
          const countryZh = document.createElement('div');
          countryZh.textContent = countryName(item._countryCode, 'zh');
          countryZh.style.marginTop = 'var(--space-en-zh-s)';   // 英中距＝s token（卡內文字全 s，user 2026-09-09）
          descEl.appendChild(countryZh);
        }
      } else {
        const prefix = String(item.id).split('-')[0];
        const isFaculty = FILTER_PREFIXES.faculty.includes(prefix);
        const isPartner = FILTER_PREFIXES.partners.includes(prefix);
        if (isPartner) {
          // 合作單位（2026-09-09 兩區設計；同日二改）：黑頭＝Partners 合作單位（bold）；
          //   三原色身＝單位 title＋國家（_listCountryEn/Zh，list 副標同源）；
          //   類型（Workshop 工作營／產學合作）改「ref 式底部帶」＝deep accent 底黑字（同 .list-ref-btn），bg 配對卡片當前 accent。
          const pk = atlasUiLabels && atlasUiLabels['atlas.partners'];
          setDetailHead((pk && pk.en) || 'Partners', (pk && pk.zh) || '合作單位');
          const tl = typeLabel(item);
          if (footEl && (tl.en || tl.zh)) {
            const mk = (text, zh) => { const s = document.createElement('span'); if (zh) s.dataset.zh = ''; s.textContent = text; return s; };
            if (tl.en) footEl.appendChild(mk(tl.en, false));
            if (tl.zh) footEl.appendChild(mk(tl.zh, true));
            footEl.style.backgroundColor = ACCENT_TO_DEEP[bg] || '';
            footEl.classList.add('has-content');
          }
          if (item._listCountryEn || item._listCountryZh) {
            nameEl.style.marginBottom = 'var(--space-en-zh-s)';   // title 緊貼國家（比照 co/em）
            if (item._listCountryEn) {
              const en = document.createElement('div');
              en.textContent = item._listCountryEn;
              descEl.appendChild(en);
            }
            if (item._listCountryZh) {
              const zh = document.createElement('div');
              zh.textContent = item._listCountryZh;
              if (item._listCountryEn) zh.style.marginTop = 'var(--space-en-zh-s)';   // 英中距＝s token（卡內文字全 s）
              descEl.appendChild(zh);
            }
          }
        } else if (isFaculty) {
          // 老師（2026-09-09 兩區設計）：黑頭＝type label「Professor 教師」（原 descEl 尾兩行搬上去；後台 ui_labels 可改，key=atlas.faculty.type）；
          //   三原色身＝名字＋職稱（無職稱退 detail 段落，原共用 fallback）。
          const row = atlasUiLabels && atlasUiLabels['atlas.faculty.type'];
          setDetailHead((row && row.en) || 'Professor', (row && row.zh) || '教師');
          const subEn = item._listSubEn, subZh = item._listSubZh;
          if (subEn || subZh) {
            if (nameEl) nameEl.style.marginBottom = 'var(--space-en-zh-s)';   // 職稱貼緊名字（比照 co/em 國家）
            if (subEn) {
              const en = document.createElement('div');
              en.textContent = subEn;
              descEl.appendChild(en);
            }
            if (subZh) {
              const zh = document.createElement('div');
              zh.textContent = subZh;
              if (subEn) zh.style.marginTop = 'var(--space-en-zh-s)';   // 英中距＝s token（卡內文字全 s）
              descEl.appendChild(zh);
            }
          } else {
            descEl.textContent = item.detail || '';
          }
        } else {
          descEl.textContent = item.detail || '';
        }
      }
    }

    // 國家卡固定寬（上面已設，給兩欄 layout + marquee）；其餘卡片量最長一行貼齊文字
    if (item.category !== 'D') snugDetailWidth();
  }

  // ── 桌面國家卡兩段（user 2026-11-19 第五輪）：hover＝國家小卡（國名＋提示），點了才長成整張、點釘著的那顆自己＝縮回小卡（onDocClick）──
  // 內容先換好量終點，盒子再從換之前的尺寸補間過去（寬高一起，同換批的 DUR.medium／EASE.move）；底色與角度不重抽。
  // 變大：列先藏在各自的遮罩外、盒子到位才滑進來（同換批「內容開始出現時盒子已經調好」）
  let detailMorphTween = null;
  function killDetailMorph() {
    if (!detailMorphTween) return;
    detailMorphTween.kill();
    detailMorphTween = null;
    detail.style.height = '';   // 寬由接手的那次填內容重設
  }
  cleanupFns.push(killDetailMorph);
  function morphCountryCard(item, ids, toTitle) {
    const box = { w: detail.offsetWidth, h: detail.offsetHeight };
    fillDetailContent(item, ids, toTitle ? 'title' : undefined, true);
    if (typeof gsap === 'undefined') return;
    const end = { width: detail.style.width, minWidth: detail.style.minWidth };
    const w1 = detail.offsetWidth, h1 = detail.offsetHeight;
    const apply = () => {
      detail.style.width = detail.style.minWidth = `${box.w}px`;
      detail.style.height = `${box.h}px`;
    };
    apply();
    if (!toTitle) {   // 列的進場同換批（每列上下隨機、逐列 0.05），只是先藏著等盒子
      const tl = gsap.timeline({ delay: DUR.medium });
      descEl.querySelectorAll('.atlas-detail-row').forEach((row, ri) => tl.from(row.querySelectorAll('.atlas-detail-cell'),
        { ...revealHidden(Math.random() < 0.5 ? 'top' : 'bottom'), duration: MOTION.MIN, ease: EASE.enter, clearProps: 'transform' }, ri * 0.05));
      descClipTween = tl;
    }
    detailMorphTween = gsap.to(box, {
      w: w1, h: h1, duration: DUR.medium, ease: EASE.move, onUpdate: apply,
      onComplete: () => {
        detailMorphTween = null;
        Object.assign(detail.style, end);
        detail.style.height = '';
        // 盒子還窄的時候 renderDetailBatch 量到的溢出是假的（每列都被擠）→ 到位後重量一次；晚一幀＝不卡列進場的第一格
        if (!toTitle) requestAnimationFrame(() => applyMarqueeOverflow(descEl, '.atlas-detail-row-en, .atlas-detail-row-zh', '.atlas-marquee-inner', { tolerance: 1 }));
      },
    });
  }

  // 進來新內容：先填文字 + bg + rotation。
  //   target 已是 visible（idle 或 reveal 中）→ 不動 tween，純文字 swap 撐過快速 hover
  //   target 是 hidden（idle 或 hide 中）→ 啟動 clip-in（從當前 clip-path 反向，避免重新 set 造成跳點）
  function detailRevealNew(item, ids, mode) {
    fillDetailContent(item, ids, mode);

    if (panelTarget === 'visible') return;

    panelTarget = 'visible';

    if (typeof gsap === 'undefined') {
      detail.style.transform = 'translate(0%, 0%)';
      return;
    }

    // 只有「panel 完全 hidden 且無進行中 tween」時才從隨機方向 reveal
    // 若 hide tween 進行中，保留當前位移作起點 → 平滑反轉成 reveal（transform 補間同 clip 版特性）
    // ⚠️ x/y（像素通道）每次都要一併歸零：CSS 預設 translateY(110%) 會被 GSAP 解析成像素 y（percent 與
    //    px 是分開合成的兩通道），只動 x/yPercent 的話殘留的像素 y 讓卡片「已 reveal 仍在畫面外」（實測踩到）
    if (!detailTween) {
      gsap.set(detail, { ...revealHidden(), x: 0, y: 0 });
    } else {
      detailTween.kill();
    }
    detailTween = gsap.to(detail, {
      xPercent: 0,
      yPercent: 0,
      x: 0,
      y: 0,
      duration: DUR.fast,
      ease: EASE.enterSoft,
      onComplete: () => { detailTween = null; },
    });
  }

  function detailHide() {
    if (panelTarget === 'hidden') return;
    panelTarget = 'hidden';
    stopDetailBatchCycle();  // hover-out → 停止國家批次輪播
    if (typeof gsap === 'undefined') {
      detail.style.transform = 'translateY(110%)';
      return;
    }
    if (detailTween) detailTween.kill();
    detailTween = gsap.to(detail, {
      ...revealHidden(),
      x: 0,
      y: 0,
      duration: DUR.fast,
      ease: EASE.exitSoft,
      onComplete: () => { detailTween = null; },
    });
  }

  cleanupFns.push(() => {
    if (detailTween && typeof detailTween.kill === 'function') detailTween.kill();
  });

  // ── D 方塊 ⇄ 國名 chip 展開（user 2026-07-10：桌面 hover / 直向手機 tap；橫向 gate 維持純方塊）──
  // 展開＝方塊長成「上英下中」chip（同 B chip 樣式，bg 沿用方塊色、黑字）；FLIP-lite：加 class 量目標
  // 尺寸 → GSAP 從方塊尺寸補間過去，rotate 同步轉正（±35° 斜字難讀）。
  // _boxW/_boxH/_squareRotDeg 同步換成展開後的值 → 逐幀連線端點自動貼展開 chip 邊；收合還原。
  let openCountryItem = null;   // hover 意圖：目前「該」展開的國家（hover-out 時歸 null）
  let openSquareItem = null;    // 物理狀態：目前 span 實際掛著 .atlas-square-open 的國家（close 動畫期間 ≠ openCountryItem）
  let countryTween = null;
  // 桌面、橫向手機：方塊只轉正、不長成國名 chip（user 2026-11-19「hover 這個國家的時候不需要顯示它的名字，只需要轉正即可，
  //   點擊也是一樣」→ 同日「橫向手機在點擊國家的時候，也不要將方塊變成國家」；國名在右下說明卡）＝不掛 .atlas-square-open →
  //   寬高前後一樣、下面的補間只剩角度，圓點星雲那套「縮之前的尺寸」換算也不走。直向手機／iPad 直拿 tap 照舊展開國名
  const squareShowsName = isMobileAtlas && !SCCDHelpers.isLandscapePhone();
  function setSquareFrame(span, w, h, r) {
    span.style.width = `${w}px`;
    span.style.height = `${h}px`;
    span.style.transform = `translate(-50%, -50%) rotate(${r}deg)`;
  }
  // 立刻（無動畫）把某顆國家方塊還原成小方塊：切換國家 / close 動畫被 kill 時用，
  //   避免「animated close 的 onComplete restore 被下一次 kill 吃掉→方塊卡在展開態、連線卻已用還原後小 box 座標」
  function hardRestoreSquare(item) {
    if (!item) return;
    const span = item._span, rot0 = item._sqRot0 || 0;
    span.classList.remove('atlas-square-open');
    span.style.width = ''; span.style.height = '';
    span.style.transform = `translate(-50%, -50%) rotate(${rot0.toFixed(2)}deg)`;
    item._boxW = item._sqW0; item._boxH = item._sqH0;
    item._squareRotDeg = rot0;
    if (openSquareItem === item) openSquareItem = null;
  }
  function openCountrySquare(item) {
    if (openCountryItem === item) return;
    const span = item._span;
    if (countryTween) { countryTween.kill(); countryTween = null; }
    // 上一顆國家（可能正在 open 或 close 動畫中）立刻還原；同一顆 re-hover 則保留、繼續往下重新展開
    if (openSquareItem && openSquareItem !== item) hardRestoreSquare(openSquareItem);
    openCountryItem = item;
    // 圓點星雲（手機）：展開的 chip 整顆吃 CSS scale(--atlas-inv)（atlas.css；字照 12px 畫、不除字級）→ 補間的寬高是「縮之前」的尺寸，
    // 方塊那端＝方塊沒掛 scale、跟 zoom 放大（視覺 DOT_CITY_SIZE×zoom）→ 換算成縮之前＝DOT_CITY_SIZE×zoom。桌面沒縮＝量到多少是多少
    const dot = squareShowsName && stage.classList.contains('atlas-dot-mode');
    // 收合到一半又點開＝還掛著 open class、inline 寬高已經是縮之前的尺寸 → 照量
    const fromSquare = dot && !span.classList.contains('atlas-square-open');
    const sq = DOT_CITY_SIZE * Math.max(1, scale);
    const w0 = fromSquare ? sq : span.offsetWidth, h0 = fromSquare ? sq : span.offsetHeight;
    if (squareShowsName) span.classList.add('atlas-square-open');
    const w1 = span.offsetWidth, h1 = span.offsetHeight;
    openSquareItem = item;
    item._sqW0 = item._boxW; item._sqH0 = item._boxH; item._sqRot0 = item._squareRotDeg || 0;
    // 連線端點盒＝看到的大小（content px）：圓點星雲要 ÷ zoom，之後 zoom 變了由 syncCityBoxes 用 _openW/_openH 重算
    const inv = dot ? 1 / Math.max(1, scale) : 1;
    item._openW = dot ? w1 : 0; item._openH = dot ? h1 : 0;
    item._boxW = w1 * inv; item._boxH = h1 * inv;
    item._squareRotDeg = 0;
    if (typeof gsap === 'undefined') { span.style.transform = 'translate(-50%, -50%)'; return; }
    const st = { w: w0, h: h0, r: item._sqRot0 };
    countryTween = gsap.to(st, {
      w: w1, h: h1, r: 0, duration: 0.35, ease: EASE.enter,
      onUpdate: () => setSquareFrame(span, st.w, st.h, st.r),
      onComplete: () => {
        countryTween = null;
        span.style.width = ''; span.style.height = '';   // 交還 CSS（max-content）
        span.style.transform = 'translate(-50%, -50%)';
      },
    });
  }
  function closeCountrySquare() {
    const item = openCountryItem;
    if (!item) return;
    openCountryItem = null;
    const span = item._span;
    if (countryTween) { countryTween.kill(); countryTween = null; }
    const rot0 = item._sqRot0 || 0;
    item._boxW = item._sqW0; item._boxH = item._sqH0;
    item._squareRotDeg = rot0;
    const restore = () => {
      span.classList.remove('atlas-square-open');
      span.style.width = ''; span.style.height = '';
      span.style.transform = `translate(-50%, -50%) rotate(${rot0.toFixed(2)}deg)`;
      if (openSquareItem === item) openSquareItem = null;
    };
    if (typeof gsap === 'undefined') { restore(); return; }
    const w1 = span.offsetWidth, h1 = span.offsetHeight;
    let w0 = DOT_CITY_SIZE * Math.max(1, scale), h0 = w0;   // 圓點星雲：方塊那端「縮之前」的尺寸（見 openCountrySquare）
    if (!(squareShowsName && stage.classList.contains('atlas-dot-mode'))) {
      // 量收合目標（方塊尺寸）：暫時脫 class + 清 inline 量一次再掛回
      span.classList.remove('atlas-square-open');
      span.style.width = ''; span.style.height = '';
      w0 = span.offsetWidth; h0 = span.offsetHeight;
      if (squareShowsName) span.classList.add('atlas-square-open');
    }
    const st = { w: w1, h: h1, r: 0 };
    countryTween = gsap.to(st, {
      w: w0, h: h0, r: rot0, duration: DUR.fast, ease: EASE.exitSoft,
      onUpdate: () => setSquareFrame(span, st.w, st.h, st.r),
      onComplete: () => { countryTween = null; restore(); },
    });
  }
  cleanupFns.push(() => { if (countryTween) countryTween.kill(); });

  // ── A/B/C hover 轉正（角度收到 0°；同 D 方塊 openCountrySquare 的 rotate 轉正，user 09-01「hover item 都轉正」）──
  //   A/C：floatWobble 每幀套 (1-_straight)＝平滑收到 0；B（floatWobble 跳過）與 float 凍結時：onUpdate 直接寫 rotate。
  //   只轉角度、不動位移（translate wobble 保留）。D 走 openCountrySquare 自己轉正、此處自動略過。
  let straightItem = null;
  function tweenStraight(item, target) {
    const proxy = item._strProxy || (item._strProxy = { v: item._straight || 0 });
    gsap.killTweensOf(proxy);
    gsap.to(proxy, {
      v: target, duration: 0.32, ease: target ? EASE.enterSoft : EASE.exitSoft,
      onUpdate: () => {
        item._straight = proxy.v;
        if (item.category === 'B' || !floatRunning) {   // floatWobble 不會幫這些寫 rotate → 直接寫
          const f = item._float;
          const base = item.category === 'B' ? f.baseRot : (f.baseRot + f.rotDelta * (item._lastP || 0));
          item._span.style.rotate = `${(base * (1 - proxy.v)).toFixed(2)}deg`;
        }
      },
    });
  }
  // A/C 浮動單顆凍結（hover 停在原地、離開續飄；同 orbit 的 pauseStart+tOffset＝解凍無相位跳）。
  // B floatWobble 不跑（其停頓靠 pauseRingFlow）、D 無 _float＝兩者自然 no-op。
  function pauseFloat(item) {
    if (!item || item.category === 'B') return;   // B：floatWobble 不跑、orbit 由 pauseRingFlow 統一凍
    if (item._float && item._floatPauseAt == null) item._floatPauseAt = performance.now() / 1000 - floatStart;
    // ⚠️ 也要凍個人小 orbit（co/em/wsg/ind 有、faculty 無＝no-op）：只凍 _float 但 anchor orbit 續動＝
    //    straighten 後的平字沿 orbit 30fps 不規則步進(0.1~0.46px)＝user 感知的「title 上下抖」（同 ring chip 平基線步進、傾斜藏得住）
    pauseCityOrbit(item);
  }
  function resumeFloat(item) {
    if (!item || item.category === 'B') return;
    if (item._float && item._floatPauseAt != null) {
      item._floatTOffset = (item._floatTOffset || 0) + (performance.now() / 1000 - floatStart - item._floatPauseAt);
      item._floatPauseAt = null;
    }
    resumeCityOrbit(item);
  }
  function setStraighten(item) {
    const next = (item && item.category !== 'D' && item._float) ? item : null;
    if (straightItem === next) return;
    // B（hosting 環 chip）放開不回原角：抽新靜態傾斜（同出生範圍 ±8、與舊角差 ≥4 才看得出），轉正 0 → 新角（user 2026-10-19）。
    //   baseRot 是 B 唯一的角度來源（色塊消失／換形 getRot／回 map 補角都讀它）→ 改這裡全部跟著走
    if (straightItem && straightItem.category === 'B') {
      const f = straightItem._float, old = f.baseRot;
      do f.baseRot = Math.random() * 16 - 8; while (Math.abs(f.baseRot - old) < 4);
    }
    if (straightItem) { tweenStraight(straightItem, 0); resumeFloat(straightItem); }   // 放開前一顆
    straightItem = next;
    if (straightItem) { tweenStraight(straightItem, 1); pauseFloat(straightItem); }
  }
  cleanupFns.push(() => { if (straightItem && straightItem._strProxy) gsap.killTweensOf(straightItem._strProxy); });

  // ── 國家底下的 item 顯隱（見 gateHidden）：next＝正在 hover／點開的國家（null＝全收）──
  // 進退場全在 CSS（atlas.css .atlas-gate-out＝藏好的那一態）：連線從國家長出去（.atlas-line-highlight 的 dashoffset，路徑起點＝國家端），
  // 線到了名字才在自己的盒內滑出來（clip-reveal；手機圓點沒字可滑＝淡入）。JS 只管顯示、抽方向、掛／摘 class，退場走完才收回 display:none。
  // 揭之前先把位置寫到當下（藏著時 tickFloat 只算不寫）；被篩選關掉的類別不出（手機星雲不吃篩選＝全出）
  function placeGatedNow(/** @type {any} */ it) {
    const tf = `translate(${q2(it.x - it._initX)}px, ${q2(it.y - it._initY)}px)`;
    it._lastOrbitTf = tf;
    it._anchor.style.transform = tf;
    it._gateOff = false;
    if (it._float && !it._asList) floatWobble(it, performance.now() / 1000 - floatStart);   // list 形態的 span 不在 anchor 裡、不 wobble
  }
  let gateSeq = 0;   // 退場收尾的序號：收到一半又被點開（或再收一次）＝舊的計時作廢
  // 退場：名字原路滑回盒內（掛 .atlas-gate-out）、走完才 display:none。點國家離開／filter 收回／subchip 關掉共用
  function gateHide(/** @type {any[]} */ list) {
    const seq = ++gateSeq;
    const leaving = list.filter(it => !it._anchor.classList.contains('atlas-filtered-out'));
    leaving.forEach(it => { it._gateOut = seq; it._anchor.classList.add('atlas-gate-out'); });
    if (leaving.length) setTimeout(() => {
      if (destroyed) return;
      leaving.forEach(it => {
        if (it._gateOut !== seq) return;
        it._gateOut = 0;
        it._anchor.classList.add('atlas-filtered-out');
        it._anchor.classList.remove('atlas-gate-out');   // 藏好就摘：之後別的路徑把它顯示出來＝正常看得到
        it._anchor.classList.remove('atlas-as-text');    // 手機：收完回圓點態，下次出來再決定（滑出的過程留著字，見 syncTextRegion）
        (itemLines.get(it.id) || []).forEach(l => { l.style.display = 'none'; });
      });
    }, DUR.slow * 1000 + 50);   // 名字滑出、線縮回都是 --dur-slow
    if (isMobileAtlas) syncTextRegion();   // 其他 item 的出字名額回來（收合中的那批留著字滑出去）
  }
  // 進場：以藏好的那一態顯示 → 強制算一次樣式 → 摘 class＝名字在自己的盒內四向隨機滑進來（clip-reveal）。
  //   noLead＝沒有線要等（filter／subchip 放出來的沒 highlight 線；點國家的要等線到：--gate-lead）
  function gateShow(/** @type {any[]} */ coming, noLead = false) {
    coming.forEach(it => {
      const a = it._anchor;
      it._gateOut = 0;
      placeGatedNow(it);
      // 篩選鈕剛好在它收到一半時按下＝那邊排的淡出（fadeFilterItem）別在這之後把它再藏掉
      if (typeof gsap !== 'undefined') gsap.killTweensOf(a, 'opacity');
      a.style.opacity = '';
      it._fadingOut = false;
      if (!a.classList.contains('atlas-filtered-out')) return;   // 收到一半又回來：從當下位置滑回去
      const from = revealHidden();   // 四向隨機、每次重抽（scroll-animate.js，±110）
      a.style.setProperty('--gate-x', `${from.xPercent}%`);
      a.style.setProperty('--gate-y', `${from.yPercent}%`);
      if (noLead) a.style.setProperty('--gate-lead', '0s');
      a.classList.add('atlas-gate-out');   // 顯示出來的那一刻就是藏好的
      a.classList.remove('atlas-filtered-out');
      (itemLines.get(it.id) || []).forEach(syncLineDisplay);
    });
    // 手機：這個國家底下的 item 一律是字（不看 zoom；user 2026-11-17「連線的 item 直接是字就好」）——在摘 .atlas-gate-out 之前掛好，
    // 「之前的樣式」就是文字態的藏法（名字在盒內滑進來，同桌面）
    if (isMobileAtlas) syncTextRegion();
    // ⚠️ display:none → 顯示的同一刻換 class＝沒有「之前」的樣式＝不起 transition（名字直接出現、線直接整條亮）
    // → 先顯示、強制算一次樣式，再摘 class（線的 .atlas-line-highlight 由緊接著的 showDetail 掛，也在這之後）
    if (coming.length) void getComputedStyle(coming[0]._anchor).opacity;
    coming.forEach(it => it._anchor.classList.remove('atlas-gate-out'));
    if (noLead && coming.length) setTimeout(() => coming.forEach(it => it._anchor.style.removeProperty('--gate-lead')), DUR.slow * 1000 + 50);
  }
  function setRevealedCountry(/** @type {any} */ next) {
    if (next === revealedCountry) return;
    const prev = revealedCountry;
    revealedCountry = next;
    const members = (/** @type {any} */ d) => [...(itemNeighbors.get(d.id) || [])]
      .map(id => itemMap.get(id)).filter(it => it && it._gated && it._anchor && !it._asList);
    if (prev && !gateByFilter) gateHide(members(prev));   // filter 放行中離開國家不收（本來就該在）
    if (next) {
      const allowed = new Set(members(next).filter(it => isMobileAtlas || catAllowsItem(it)));
      // 同一家的就職＋合作單位（_twin）兩邊都該出＝只出合作單位那顆；只剩一邊被篩選留下＝出那一邊
      gateShow([...allowed].filter(it => !(it._twin && allowed.has(it._twin) && String(it.id).startsWith('em-'))));
    }
  }
  // ── filter 只剩就職／合作單位開著＝國家底下的 item 全部放出來；開回老師／主持＝收回去（user 2026-11-18；桌面限定，手機星雲不吃篩選）──
  //   apply()／subchip 切換／回星雲落定後呼叫；idempotent（已出的不重播、已藏的不重收）。正被點開的國家那批歸 setRevealedCountry
  function syncGateByFilter() {
    const alumniOn = selected.has('alumni');
    gateByFilter = !isMobileAtlas && !selected.has('faculty') && !(alumniOn && subchipActive.host !== false)
      && ((alumniOn && subchipActive.employ !== false) || selected.has('partners'));
    if (viewMorphing) return;   // 回星雲的 morph 中只重算旗標（切 list 已把篩選還原＝false，接著的 applyMapFilter 瞬間全藏）
    const pool = items.filter(it => it._gated && it._anchor && !it._asList && it._country !== revealedCountry);
    // 只放分類篩選留下的（catAllowsItem；關掉那類的正由 applyMapFilter／setSubchipVisibility 收，別在這裡又拉回來）
    if (gateByFilter) gateShow(pool.filter(it => filterAllowsItem(it) && (it._gateOut || it._anchor.classList.contains('atlas-filtered-out'))), true);
    else gateHide(pool);
  }

  // ── 桌面切 list：國家底下的 item 先全部在星雲上 clip-reveal 出現（四向隨機；user 2026-11-18，11-17 是淡入）、再跟大家一起跑轉場（這頁的飛去 list、其餘往所屬欄靠攏）；
  // 回星雲＝這頁的那幾顆邊飛回邊淡出、落地就藏回去，其餘不出來（switchToMap）。user 2026-11-16～17「先讓原本隱藏的 item 出現
  // （fade），然後做動畫…回來的過程中淡出，不用定位之後再淡出」；原本這批不飛、只在 list 端跟副標一起進出。
  // gateOpenAll 開著的期間（切 list 起、回星雲那刻收）gateHidden 放行＝篩選／去程轉場把它們當一般 item。
  // 這裡只把那批以「藏好的那一態」顯示出來、等畫面跟上後呼叫 ready(那批 anchor)；揭露由呼叫端排（switchToList，摘 .atlas-gate-out）。
  // ⚠️ 別沿用篩選那支 fadeFilterItem（0.4s power2.out＋逐顆隨機起跑），也別一顯示就開始淡（user 2026-11-17 三輪：「全部一起出來，
  // 不是一個個 stagger」→「少了 fade」→「是 instant 的出現」）：這批每顆是一個合成層（.atlas-layered 的 will-change），
  // 第一次出現要先 raster，那 0.1～0.25s 畫面出不來、補間卻照走——等第一格畫出來，ease-out 已經六～九成＝看起來直接出現
  // （實機合成器逐幀截圖量過；主執行緒讀到的 opacity 是連續的，看不出來）
  /** @param {(shown: HTMLElement[]) => void} ready */
  function openGateForMorph(ready) {
    gateOpenAll = true;
    /** @type {HTMLElement[]} */
    const shown = [];
    items.forEach(it => {
      if (!it._gated || !it._anchor) return;
      const a = it._anchor;
      if (it._gateOut) {   // hover 中的國家剛被 clearDetail 收到一半：直接收完，跟大家一起淡入
        it._gateOut = 0;
        a.classList.add('atlas-filtered-out');
        a.classList.remove('atlas-gate-out');
      }
      // 同一家就職＋合作（_twin）：星雲上永遠只出合作那顆，就職那顆連這裡也不出（user 2026-11-18「三星在做動畫時出現了…只需要渲染一個，
      //   包含所有的 item 秀出時也是」）→ 留在藏著；它在 list 那列由 morphToList 原地滑入（不飛）、回程原地收（不飛回）
      it._twinHidden = twinShadowed(it);
      if (it._twinHidden) return;
      if (!a.classList.contains('atlas-filtered-out')) return;
      placeGatedNow(it);          // 藏著時位置只算不寫
      flushZFade(it);
      // 以「藏好的那一態」顯示出來（名字移出名行遮罩，同 hover 國家的 .atlas-gate-out；方向四向隨機、每次重抽）＝anchor 層先 raster 好；
      // 名行先提成合成層＝等會的 transition 不用再為第一格 raster（156 顆同時起跑、少一格就看起來跳出來）。--gate-lead 歸零＝不等線
      //（城市線由同一拍的 buildMapPreExitTl 收）；兩個暫掛的 inline 由 switchToList 在 transition 跑完時清掉
      const from = revealHidden();
      a.style.setProperty('--gate-x', `${from.xPercent}%`);
      a.style.setProperty('--gate-y', `${from.yPercent}%`);
      a.style.setProperty('--gate-lead', '0s');
      a.classList.add('atlas-gate-out');
      if (it._nameBlock) it._nameBlock.style.willChange = 'transform';
      a.classList.remove('atlas-filtered-out');
      (itemLines.get(it.id) || []).forEach(syncLineDisplay);
      shown.push(a);
    });
    // 等畫面跟上才起跑：raster 期間下一幀會被擋住（幀間隔拉長）→ 頭兩幀不算，之後連兩幀間隔正常（<25ms）＝這批已經畫上去了；最多等 0.4s。
    // 沒東西要顯示也照等（呼叫端剛做完 list 預渲染，一樣要等它落定）
    const t0 = performance.now();
    let prev = t0, calm = 0, n = 0;
    const wait = (/** @type {number} */ now) => {
      if (destroyed || !gateOpenAll) return;
      calm = ++n > 2 && now - prev < 25 ? calm + 1 : 0;
      prev = now;
      if (calm < 2 && now - t0 < 400) { requestAnimationFrame(wait); return; }
      ready(shown);
    };
    requestAnimationFrame(wait);
  }

  // 摘掉高亮的線還要 --dur-slow 才縮回國家：這段時間照樣逐幀跟端點，縮完才退出 activeLines（keep＝接著要亮的那批，不退）。
  // 當場退出＝國家端停在「展開的 chip」邊上，chip 卻同時縮回方塊、軌道也恢復走 → 線縮向一個空位（user 2026-11-19）。
  // 序號：收到一半又亮、又收＝舊計時作廢，不然第二次收到一半就被踢出去
  function retireLines(/** @type {Set<any>|null} */ keep) {
    activeLines.forEach(le => {
      if (keep && keep.has(le.line)) return;
      const seq = le._retire = (le._retire || 0) + 1;
      setTimeout(() => {
        if (le._retire === seq && !le.line.classList.contains('atlas-line-highlight')) activeLines.delete(le);
      }, DUR.slow * 1000 + 50);
    });
  }

  // cardMode 'title'＝說明卡只出國家小卡（桌面 hover 國家；點了才長成整張，見 onDocClick），其餘＝整張
  function showDetail(item, ids, lineSet, cardMode) {
    items.forEach(flushZFade);   // 換層淡化跑到一半就變淡＝複本跟本體疊成兩倍亮（見 Phase 2.5）→ 先收完
    content.classList.add('atlas-dimmed');
    pinHoverZ(item);
    setCityLineRetract(item.category === 'D' ? item : null);
    items.forEach(i => i._span.classList.toggle('atlas-highlight', ids.has(i.id)));
    Array.from(svg.children).forEach(line => line.classList.toggle('atlas-line-highlight', lineSet.has(line)));
    // A2：剛高亮的線加入逐幀更新集合 + 立刻補算一次端點（否則會從上次 hover 的舊端點 fade-in）
    retireLines(lineSet);
    allLines.forEach(le => { if (lineSet.has(le.line)) { activeLines.add(le); updateLineEndpoints(le); } });
    // 方塊展開國名：桌面 hover／手機 tap（橫向 gate 2026-11-05 起也展開：點國家＝常駐 active）
    if (item.category === 'D') openCountrySquare(item);
    else closeCountrySquare();
    setStraighten(item);   // A/B/C hover 轉正（D 已由 openCountrySquare 轉正、setStraighten 自動略過）
    detailRevealNew(item, ids, cardMode);
  }

  // 手機 tap 開著的 item（user 2026-11-05「點了要一直 active，手機沒有 hover」）：手機星雲不靠瀏覽器補發的 hover
  //（touchstart 一律 preventDefault）——tap 開、再點同一顆國家／點空白才收；軌道／環的凍結跟著這顆走（桌面由 onMouseOver／Out 記帳）
  /** @type {any} */
  let tappedItem = null;
  function releaseTapped() {
    const prev = tappedItem;
    tappedItem = null;
    if (!prev) return;
    if (prev.category === 'D') resumeCityOrbit(prev);
    else if (prev.category === 'B') resumeRingFlow();
  }
  /** @param {any} item */
  function tapOpen(item) {
    if (tappedItem !== item) releaseTapped();
    tappedItem = item;
    setRevealedCountry(item.category === 'D' ? item : null);   // 先揭國家底下的 item，下面才算得到連線與清單
    const { ids, lineSet } = hoverSetsFor(item);
    showDetail(item, ids, lineSet);
    if (item.category === 'D') pauseCityOrbit(item);
    else if (item.category === 'B') pauseRingFlow();
    if (isMobileAtlas) syncTextRegion();   // 點選的那顆一律是字（見 syncTextRegion）
  }
  function tapClose() {
    clearDetail();
    releaseTapped();
    if (isMobileAtlas) syncTextRegion();   // 放掉點選：縮小中的話回圓點
  }

  function clearDetail() {
    // 釘著的國家一起放掉（篩選／切 list／待機等所有清 hover 態的入口都經過這裡）；軌道 hover 時停的、游標早離開了＝這裡恢復
    if (pinnedCountry) { resumeCityOrbit(pinnedCountry); pinnedCountry = null; }
    content.classList.remove('atlas-dimmed');
    unpinHoverZ();
    setCityLineRetract(null);
    items.forEach(i => i._span.classList.remove('atlas-highlight'));
    Array.from(svg.children).forEach(line => line.classList.remove('atlas-line-highlight'));
    retireLines(null);   // A2：線縮完就退出 → Phase 3 idle 不更新任何 allLines
    closeCountrySquare();
    setStraighten(null);   // 放開 A/B/C 轉正
    detailHide();
    setRevealedCountry(null);   // 國家底下的 item 跟著收
  }

  // 城市軌道暫停/恢復（hover 時凍結，移開後從停的位置接續）
  function pauseCityOrbit(item) {
    if (!item || !item._orbit || item._orbit.pauseStart != null) return;
    item._orbit.pauseStart = performance.now() / 1000 - floatStart;
  }
  function resumeCityOrbit(item) {
    if (!item || !item._orbit || item._orbit.pauseStart == null) return;
    const now = performance.now() / 1000 - floatStart;
    item._orbit.tOffset += now - item._orbit.pauseStart;
    item._orbit.pauseStart = null;
  }

  // B 企業環整圈 freeze / resume — hover 任一 chip 就停下全部 30 個 B chip 的 orbit + ring 整體 seesaw
  //   tickFloat 對每個 B chip 各自走 _orbit 流動公式 → 必須統一暫停所有 chip 否則環會錯位
  //   seesaw (breath/deform/z-tilt) 也一起 freeze → user 要求 hover 時「完全不動」（先前只暫停 orbit 但 seesaw 持續，視覺像「放慢」）
  function pauseRingFlow() {
    const now = performance.now() / 1000 - floatStart;
    companyItems.forEach(item => {
      if (!item._orbit || item._orbit.pauseStart != null) return;
      item._orbit.pauseStart = now;
    });
    if (ringSeesawPauseStart == null) {
      ringSeesawPauseStart = now;
    }
  }
  function resumeRingFlow() {
    const now = performance.now() / 1000 - floatStart;
    companyItems.forEach(item => {
      if (!item._orbit || item._orbit.pauseStart == null) return;
      item._orbit.tOffset += now - item._orbit.pauseStart;
      item._orbit.pauseStart = null;
    });
    if (ringSeesawPauseStart != null) {
      ringSeesawTOffset += now - ringSeesawPauseStart;
      ringSeesawPauseStart = null;
    }
  }

  // hover / tap 共用：算 item 的關聯 ids（自身 + 連線鄰居）與高亮線集合。
  // B 企業環 chip：itemNeighbors / itemLines 都是空 → 不會有連線亮起、只 dim + 自身 highlight（原行為）。
  // ⚠️ 不再把「同工作營/產學批次」的其他合作單位整組點亮（user 2026-09-08：hover 一個產學單位不該讓
  //   同類全亮）——只留自身 + 真正的連線鄰居（國家）。groups 建構仍在（資料 dedup 的副產物）但 hover 不消費。
  // ⚠️ 連線是單向的（user 2026-10-01）：只有 hover「國家」才連到底下的 item；hover 單位（A/B/C）只亮自己、
  //   不連回國家也不點亮國家（非 D 的 detail 卡本來就不讀 ids，國家名來自 item 自身欄位）。
  function hoverSetsFor(item) {
    if (item.category !== 'D') return { ids: new Set([item.id]), lineSet: new Set() };
    const ids = new Set([item.id]);
    itemNeighbors.get(item.id).forEach(n => ids.add(n));
    // 被 filter 藏掉的成員剔除（user 2026-08-10：關 filter 後 hover 國家只連/只列「畫面上存在」的 item）
    // ids 進 fillDetailContent（右下卡片清單）與 highlight → 兩處自動同步縮減
    ids.forEach(id => {
      if (id === item.id) return;
      if (isFilteredOutItem(itemMap.get(id))) ids.delete(id);
    });
    const lineSet = new Set((itemLines.get(item.id) || []).filter(l => {
      const m = lineMeta.get(l);
      return m && !isFilteredOutItem(m.src) && !isFilteredOutItem(m.city);
    }));
    return { ids, lineSet };
  }

  function onMouseOver(e) {
    // 2026-09-15 user：intro 沒跑完前 detail box 完全不出——introDone 旗標補 isIntroActive() 的縫
    //（timeline 建立前/被跳過中斷等 isActive() 讀 false 的窗口）；無 intro 路徑（手機/instant/reduced-motion）init 即 true
    if (!introDone || isIntroActive() || pageExiting || viewMorphing) return;   // 進場/離頁退場/morph 期間不響應 hover（morph 中飛行節點掃過游標會開 detail＋畫殘線）
    if (pinnedCountry) return;   // 釘著整張說明卡：滑鼠怎麼動都不換（onDocClick 收）
    const span = e.target && e.target.closest && e.target.closest('.atlas-name');
    if (!span) return;
    const fromSpan = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.atlas-name');
    if (span === fromSpan) return;

    // 從前一個 city span 離開時恢復其軌道；B chip 切換則保留 ring frozen
    if (fromSpan) {
      const prev = itemMap.get(fromSpan.dataset.itemId);
      if (prev && prev.category === 'D') resumeCityOrbit(prev);
      else if (prev && prev.category === 'B' && (!itemMap.get(span.dataset.itemId) || itemMap.get(span.dataset.itemId).category !== 'B')) {
        resumeRingFlow();
      }
    }

    const id = span.dataset.itemId;
    const item = itemMap.get(id);
    if (!item) return;
    // 被 filter 藏起（或收合動畫中已標記）的節點不觸發 hover：淡出期間 span 仍收事件，
    // 對「正在消失」的節點開 detail 會留下永遠清不掉的 hover 態；isFilteredOutItem 補讀 state
    // 涵蓋「class 還沒掛上」的 0.4s 動畫窗口
    if (span.closest('.atlas-filtered-out') || isFilteredOutItem(item)) return;

    setRevealedCountry(item.category === 'D' ? item : null);   // 先揭國家底下的 item，下面才算得到連線與清單
    const { ids, lineSet } = hoverSetsFor(item);
    // 桌面 hover 國家＝國家小卡（國名＋提示），點了才長成整張（onDocClick）；手機排版接滑鼠沒有點擊路徑＝照舊 hover 出整張
    showDetail(item, ids, lineSet, !isMobileAtlas && item.category === 'D' ? 'title' : undefined);

    // hover 城市時暫停其軌道；hover B chip 時整圈 freeze
    if (item.category === 'D') pauseCityOrbit(item);
    else if (item.category === 'B') pauseRingFlow();
  }

  function onMouseOut(e) {
    if (pinnedCountry) return;
    const fromSpan = e.target && e.target.closest && e.target.closest('.atlas-name');
    const toSpan   = e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.atlas-name');
    if (fromSpan && !toSpan) {
      clearDetail();
      // 離開 atlas-name 區域，恢復離開的 city 軌道 / ring flow
      const prev = itemMap.get(fromSpan.dataset.itemId);
      if (prev && prev.category === 'D') resumeCityOrbit(prev);
      else if (prev && prev.category === 'B') resumeRingFlow();
    }
  }

  if (!standbyRoot) content.addEventListener('mouseover', onMouseOver);
  if (!standbyRoot) content.addEventListener('mouseout',  onMouseOut);
  cleanupFns.push(() => {
    content.removeEventListener('mouseover', onMouseOver);
    content.removeEventListener('mouseout',  onMouseOut);
  });

  // ── 桌面：hover 國家＝國家小卡（國名＋「點一下」提示），點了才長成整張並釘住（user 2026-11-19 第五輪定案；第四輪的
  //   「hover 就出整張並留著」撤了）──
  // 點 hover 中的國家＝小卡長成整張（morphCountryCard）＋釘住（pinnedCountry：hover 進出不理、軌道維持停著）。釘著時點任何地方＝收
  // （capture：header／篩選鈕也算，先收卡才輪到鈕自己的動作）；點在別的節點上＝收完換成那顆的 hover 態（是國家就接著釘它）；
  // 點釘著的那顆自己＝直接關（游標要離開再進來才重新 hover）。zoom 後拖曳平移放開也會發 click → 位移超過 4px 不算點
  let downX = 0, downY = 0;
  const onDocDown = (e) => { downX = e.clientX; downY = e.clientY; };
  function onDocClick(e) {
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 4) return;
    const span = e.target && e.target.closest && e.target.closest('.atlas-name');
    const item = span ? itemMap.get(span.dataset.itemId) : null;
    if (pinnedCountry) {
      if (item === pinnedCountry) { clearDetail(); return; }   // 點開著的那顆＝直接關（user 2026-11-21；原本縮回小卡）
      clearDetail();
      onMouseOver({ target: e.target, relatedTarget: null });   // 釘著時游標下那顆的 mouseover 被略過＝這裡補進 hover 態
    }
    // 只釘正處在 hover 態的國家（openCountryItem）＝進場／轉場／被篩掉這些 hover 不響應的時候，點了也沒事
    if (item && item.category === 'D' && openCountryItem === item) {
      pinnedCountry = item;
      morphCountryCard(item, hoverSetsFor(item).ids, false);
    }
  }
  if (!standbyRoot && !isMobileAtlas) {
    document.addEventListener('mousedown', onDocDown, true);
    document.addEventListener('click', onDocClick, true);
    cleanupFns.push(() => {
      document.removeEventListener('mousedown', onDocDown, true);
      document.removeEventListener('click', onDocClick, true);
    });
  }


  // ── Zoom + Drag pan + Intro tween ────────────────────
  let scale = defaultScaleAtlas;   // 進場拿掉 zoom（2026-07-14）→ 直接定態，改分批 fade in
  let tx = 0, ty = 0;
  let introTween = null;
  let introDone = false;   // 初始 intro 完成才允許 hover detail（onMouseOver gate）；無 intro 路徑立即 true

  // 橫向手機圓點模式：zoom 過門檻 → stage 加 .atlas-text-zoom（CSS 圓點淡出、文字淡入）
  // 放在 applyTransform 內＝所有改 scale 的路徑（wheel / pinch / tap tween / intro / 重置）單一同步點
  let textZoomOn = false;
  // 文字／形狀的反向縮放（zoom 後視覺大小恆定、只有間距被拉開）全在 CSS：atlas.css --atlas-inv＝1/max(1, zoom)、吃下面逐幀寫的
  // --atlas-line-scale，字照正常 12px 畫、整顆 .atlas-name 用 transform 縮。2026-11-12 以前是「字級除以 zoom」（150ms 節流
  // ＋--atlas-resid 補差額）：Safari 把 3–5px 的字畫成圖再放大＝一直是糊的（user iPad／iPhone 實機）。
  // 這裡只剩「哪幾顆出字」（syncTextRegion 逐顆量 rect）150ms 節流：pinch 逐幀跑太重，手勢結束 ≤150ms 收斂
  let textSyncTimer = null;
  // D 方塊跟 zoom 一起放大（2026-11-17 user「幾何圖形也要一起放大」；之前是 DOT_CITY_SIZE/v 視覺恆 14）→ 端點盒就是 DOT_CITY_SIZE；
  // 線到方塊的 padding 仍 ×1/v → 視覺 gap 恆 6px、任何 zoom 都貼緊（user 2026-07-07 抓包高倍有空隙）。
  // 端點逐幀重算（tickFloat / updateLineEndpoints）→ 改值下一幀即生效。十幾顆純屬性寫入＝逐幀跑
  // 國家底下的 item（C）：圓點態＝盒子就是那顆圓點（置中在 anchor、DOT_SIZE 內容 px＝跟 zoom 放大）；出字的那幾顆＝字盒
  //（自然尺寸 ÷ zoom、照舊從 anchor 往單側長；自然尺寸第一次出字時量、字級是圓點星雲的 0.75rem）。
  //  2026-11-17 以前一直用 init 量的整個字盒（~100 內容 px）＝線停在看不見的字盒遠端：從右邊來的線離圓點一大截、
  //  從左邊來的剛好貼著（user「有的很遠有的很近」）
  function syncCityBoxes() {
    const v = Math.max(1, scale);
    items.forEach(it => {
      if (it.category === 'C') {
        const asText = !!it._anchor && it._anchor.classList.contains('atlas-as-text');
        if (asText && !it._natW && it._span) { it._natW = it._span.offsetWidth; it._natH = it._span.offsetHeight; }
        it._boxCentered = !asText;
        it._boxW = asText ? (it._natW || 60) / v : DOT_SIZE;
        it._boxH = asText ? (it._natH || 20) / v : DOT_SIZE;
        it._boxPad = 6 / v;
        return;
      }
      if (it.category !== 'D') return;
      // 展開中的國名 chip：端點盒＝展開後實測值（openCountrySquare 存 _openW/_openH＝縮之前的尺寸）÷ zoom，不要蓋回方塊尺寸
      if (it === openCountryItem) {
        it._boxPad = 6 / v;
        if (it._openW) { it._boxW = it._openW / v; it._boxH = it._openH / v; }
        return;
      }
      it._boxW = DOT_CITY_SIZE;
      it._boxH = DOT_CITY_SIZE;
      it._boxPad = 6 / v;
    });
  }
  cleanupFns.push(() => { if (textSyncTimer) clearTimeout(textSyncTimer); });
  let lastDesktopPadV = 0;
  function applyTransform() {
    zoomEl.style.transform = `translate(calc(-50% + ${tx}px), calc(-50% + ${ty}px)) scale(${scale})`;
    // 線粗細反向補償（取代 vector-effect: non-scaling-stroke，見 atlas.css .atlas-line 註解）
    stage.style.setProperty('--atlas-line-scale', scale.toFixed(4));
    if (isMobileAtlas) {   // 圓點星雲（直向+橫向手機）：zoom 過門檻 → 畫面中間那塊圓點淡出、文字淡入
      const on = scale >= TEXT_ZOOM_SCALE;
      if (on !== textZoomOn) {
        textZoomOn = on;
        stage.classList.toggle('atlas-text-zoom', on);
        syncTextRegion();   // 門檻交界立即算（不等節流）
      }
      syncCityBoxes();
      if (!textSyncTimer) {
        textSyncTimer = setTimeout(() => { textSyncTimer = null; syncTextRegion(); }, 150);
      }
    } else {
      // 桌面 zoom：BOX_PADDING 是 content px、跟內容一起被 zoom 放大 → 高倍時線端離 chip 一大截
      //   螢幕空隙（4x 時 ~50-70px，user 2026-08-08 抓包；同 2026-07-07 手機案，當時只修了 mobile 分支）。
      //   pad ÷ max(1, scale) → 視覺 standoff 恆 ≈BOX_PADDING px；預設 0.78 時 v=1 = 原值不變。
      //   端點逐幀重算（tickFloat）→ 改值下一幀生效；純屬性寫入無 DOM，不需節流門檻以外的最佳化。
      const v = Math.max(1, scale);
      if (v !== lastDesktopPadV) {
        lastDesktopPadV = v;
        const pad = BOX_PADDING / v;
        items.forEach(it => { it._boxPad = pad; });
      }
    }
  }

  // 文字區域（user 2026-10-27「放大時是區域變成文字、看不到的 item 維持圓點」）：過門檻後只有畫面內（＋邊距）的
  //   A/C/em 掛 .atlas-as-text（CSS 文字態看它）；pan/zoom 走 applyTransform 的 150ms 節流重算。
  //   先全部量完再一次寫 class（讀寫分離，免逐顆 forced reflow）；D 方塊不參與。主持環 co chip 2026-11-06 起也參與
  //   （圓點態＝無字矩形、進到中間那塊才出字；量中心：文字態的盒比矩形寬很多，量左緣會在區域邊緣來回切）。
  //   量「圓點位置」（span 起點，side-left＝右緣；同 handleTap dotPoint）——名字長短不一，拿整個盒子判斷會在區域邊緣不一致。
  //   2026-11-05 再收：只有畫面中間那塊（stage 中心 ± 寬 25%／高 35%）變文字、其餘照舊是圓點（user「不需要每個都改成文字」）；
  //   點圓點／拖動把別的區域帶到中間就換那一區出字。中心＝stage 中心＝tap 置中的落點
  //   2026-11-17 改：不看區域、不避重疊——全場離畫面中心最近的 MAX_TEXT_ITEMS 顆出字（主持環 chip 也算一顆），其餘維持圓點
  //  （user「上限 10、抓距離畫面中心最接近的那些 item」；11-05 的中間區域 ±25%／35%、同日稍早的「錨點太近跳過＋已出字打折」都撤）
  //   點開國家（revealedCountry）＝它底下的 item 一律是字（不看 zoom、不限 10 顆；線到了名字滑進來，同桌面）、別的都不出字；
  //   收合中的（_gateOut）留著字滑出去（user 同日「國家裡的東西變成字、其他不要」「連線的 item 直接是字、不需要是圓圈」）
  const MAX_TEXT_ITEMS = 10;
  const isCoItem = (/** @type {any} */ it) => it._anchor.classList.contains('atlas-anchor-co');
  function syncTextRegion() {
    const want = new Set();
    if (revealedCountry) {
      items.forEach((it, i) => { if (it._country === revealedCountry) want.add(i); });
    } else if (textZoomOn) {
      const s = stage.getBoundingClientRect();
      const mx = s.left + s.width / 2, my = s.top + s.height / 2;
      /** @type {{ i: number, d: number }[]} */
      const cand = [];
      items.forEach((it, i) => {
        // 藏著的（篩掉／國家沒點開）rect 是 (0,0)、不能拿來排
        if (!it._span || it.category === 'D' || it._anchor.classList.contains('atlas-filtered-out')) return;
        const b = it._span.getBoundingClientRect();
        const x = isCoItem(it) ? (b.left + b.right) / 2 : (it._isSideLeft ? b.right : b.left), y = b.top + b.height / 2;
        cand.push({ i, d: (x - mx) ** 2 + (y - my) ** 2 });
      });
      cand.sort((a, b) => a.d - b.d);
      cand.slice(0, MAX_TEXT_ITEMS).forEach(c => want.add(c.i));
    }
    // 點選中（說明卡開著）的那顆：縮小也維持字、不變回圓點（主持環 chip 同；user 2026-11-17）
    if (tappedItem && tappedItem.category !== 'D') want.add(items.indexOf(tappedItem));
    items.forEach((it, i) => { if (it._anchor) it._anchor.classList.toggle('atlas-as-text', want.has(i) || !!it._gateOut); });
    syncCityBoxes();   // 圓點⇄字：連線端點盒跟著換（下一幀 updateLineEndpoints 吃）
  }

  // will-change toggle：互動期間 promote layer 保流暢，idle 後移除讓瀏覽器
  // re-rasterize 當前 scale → 高 zoom 文字不糊
  let willChangeIdleTimer = null;
  let layerRasterScale = defaultScaleAtlas;   // span 合成層目前的 raster scale（init promote 時＝預設視圖）；idle bounce 後更新
  function markZoomActive() {
    zoomEl.style.willChange = 'transform';
    if (willChangeIdleTimer) clearTimeout(willChangeIdleTimer);
    willChangeIdleTimer = setTimeout(() => {
      zoomEl.style.willChange = 'auto';
      willChangeIdleTimer = null;
      // span 合成層以當前 scale 重 raster（高 zoom 文字不糊）：demote → 隔一個「已繪製」幀才 re-promote。
      // ⚠️ 單 rAF 不行：rAF callback 跑在同次 rendering update 的 style/paint **之前**，remove→add 摺疊成
      // 同一次 style 更新＝demote 從未 commit、層不重建、raster 卡在初始 0.78 → 高 zoom 糊字（09-08 實測）。
      // double rAF＝第一幀以 demoted 狀態真正繪製（labels 以當前 scale 重繪入父層），第二幀 re-promote
      // ＝層以當前累積 scale 重建 raster。純 pan（scale 沒變）跳過＝免付兩次全量 re-raster。
      if (Math.abs(scale - layerRasterScale) > 0.01) {
        layerRasterScale = scale;
        stage.classList.remove('atlas-layered');
        requestAnimationFrame(() => requestAnimationFrame(() => stage.classList.add('atlas-layered')));
      }
    }, 250);
  }
  cleanupFns.push(() => {
    if (willChangeIdleTimer) clearTimeout(willChangeIdleTimer);
    zoomEl.style.willChange = '';
  });
  function clampOffsets() {
    // default（= MIN_SCALE）整個鎖死不可拖；zoom in 後才解鎖
    if (scale <= minScaleAtlas) {
      tx = 0;
      ty = 0;
      return;
    }
    const baseW = content.offsetWidth;
    const baseH = content.offsetHeight;
    const stageW = stage.clientWidth;
    const stageH = stage.clientHeight;
    // 拖曳範圍 = 內容溢出 stage 的一半（content 邊緣對齊 stage 邊緣）
    //   + 半個 stage 的 overshoot：讓 content 邊緣可拖到 stage 中央，
    //     把貼邊 / 外溢的 label 完整拉進視窗
    const PAN_OVERSHOOT_FRAC = 0.5;
    const maxX = Math.max(0, (baseW * scale - stageW) / 2) + stageW * PAN_OVERSHOOT_FRAC;
    const maxY = Math.max(0, (baseH * scale - stageH) / 2) + stageH * PAN_OVERSHOOT_FRAC;
    tx = Math.max(-maxX, Math.min(maxX, tx));
    ty = Math.max(-maxY, Math.min(maxY, ty));
  }
  function isIntroActive() {
    return introTween && introTween.isActive && introTween.isActive();
  }

  applyTransform();

  // 進場「點燈」（2026-07-14 user）：拿掉由小到大的 zoom，改分批 fade in，一批一批亮起。
  // 四批依 legend 分組登場：① 教師 → ② 就職＋合作單位 → ③ 國家 → ④ 主持（系友企業）；連線（cityLines/co 環）隨最後一批亮起。
  // 批內用 from:'random' stagger（amount 有界＝不隨節點數暴增）＝ 一盞盞點亮感。
  // 手機／instant／reduced-motion 跳過：introTween 留 null → revealFilters 立即跑、節點維持定態可見。
  const anchorPrefix = (it) => String(it.id).split('-')[0];
  const finishIntroVisuals = () => {
    gsap.set(content.querySelectorAll('.atlas-anchor'), { clearProps: 'opacity' });
    gsap.set(svg, { clearProps: 'opacity' });
    // co 進場走 clip-reveal（非 opacity）：中斷 kill 時 span 可能卡在 hidden clip/translate → 清回定態
    items.forEach(it => {
      if (String(it.id).split('-')[0] === 'co' && it._span) {
        it._span.style.clipPath = '';
        it._span.style.translate = '';
      }
    });
    // 進場收尾兜底（onComplete 與 progress(1) 都會到這）：全 item 恢復 tickFloat 寫入 + FPS cap 還原（修改 2/3）
    items.forEach(it => { it._introOn = true; });
    FLOAT_MIN_DT = 1000 / FLOAT_FPS_CAP;
    introDone = true;   // hover detail 解禁
  };
  // 進場點燈期間，未亮 wave 的 item 跳過 tickFloat transform/z 寫入（省 style recalc/paint）。預設全亮，
  // 只有下方 intro 分支會先全熄再逐 wave 點回；手機/instant/reduced-motion 不進分支＝維持全亮、行為零變化。
  items.forEach(it => { it._introOn = true; });
  // 提到 if 外：playMapExit 用 WAVES 判哪些 item 是點燈 fade 類、FADE 當退場時長（user 10-03）
  const WAVES = [
    ['fc', 'ff'],                 // 教師
    ['em', 'wsg', 'ind', 'ec'],   // 就職 ＋ 合作單位
    ['country'],                  // 國家
    ['co'],                       // 主持（系友主持企業）
  ];
  const FADE = 0.6, WAVE_GAP = 0.55, STAG = 0.6;  // 四批全有時末批止於 3·0.55+0.6+0.6=2.85s、連線壓軸止於 2.9s（≤ 3s）；現在就職＋合作單位那批通常是空的＝三批、更早結束
  let LINES_POS = STAG + FADE;   // 國家批的起點＋STAG＋FADE（下面排到國家批時寫入）
  if (typeof gsap !== 'undefined' && !isMobileAtlas && !options.instant && !prefersReducedMotion()) {
    gsap.set(content.querySelectorAll('.atlas-anchor'), { opacity: 0 });
    gsap.set(svg, { opacity: 0 });   // 連線畫出前先藏（init 的 apply() 會把線直接設回定態整條）
    // 全熄：本幀起 tickFloat 跳過所有 item，各 wave 於 pos 點回（見下 introTween.call）
    items.forEach(it => { it._introOn = false; });
    FLOAT_MIN_DT = 1000 / 20;   // 修改 3：intro 期 FPS cap 30→20（finishIntroVisuals 還原）

    introTween = gsap.timeline({ onComplete: finishIntroVisuals });
    // 國家底下的 item 平常藏著＝不點燈；整批都藏著（就職＋合作單位）就不佔一拍，後面的批次往前遞補
    let waveNo = 0;
    WAVES.forEach((prefixes) => {
      const waveItems = items.filter(it => prefixes.includes(anchorPrefix(it)) && !it._gated);
      const anchors = waveItems.map(it => it._anchor).filter(Boolean);
      if (!anchors.length) return;
      const pos = waveNo++ * WAVE_GAP;
      if (prefixes[0] === 'country') LINES_POS = pos + STAG + FADE;
      // wave 起跑即開該批 item 的 tickFloat 寫入（位置由絕對時間定位＝從 opacity~0 起就正確、零跳動）
      introTween.call(() => { waveItems.forEach(it => { it._introOn = true; }); }, undefined, pos);
      // co（hosting 橢圓 chip）進場改 hero clip-reveal random-4-dir（user 2026-07-17）：anchor 即刻可見、
      // span 從隨機四方向 clip+translate 滑入（同 subchip toggle 的 reveal）。span 的 hidden 態在
      // bChipRevealTween 呼叫當下（＝setup t=0）同步 set 好，故 waves 1-3 期間 co 已藏（anchor opacity 0
      // 也藏）；pos 才把 anchor 設可見、各自隨機 delay 起跑 reveal。
      if (prefixes[0] === 'co') {
        introTween.set(anchors, { opacity: 1 }, pos);
        waveItems.forEach(it => {
          if (!it._span) return;
          bChipRevealTween(it._span, randomBDir(), 'show', {
            duration: FADE, tl: introTween, position: pos + Math.random() * STAG,
          });
        });
      } else {
        introTween.to(anchors, {
          opacity: 1, duration: FADE, ease: EASE.enterSoft,
          stagger: { amount: STAG, from: 'random' },
        }, pos);
      }
    });
    // 連線等「國家批」全亮完才畫（user 2026-10-01「國家先出來，然後再連綫」）。點到點畫出（同 hover 城市移開／篩選／
    // 清單切回；user 10-03「不是直接跳出來」，原本整片 svg 淡入）：到點當下才縮成點＋起 tween——init 的 apply()
    // 會 killTweensOf 線並直接設定態，預先排進 timeline 的 tween 會被殺。onUpdate 必帶：intro 期 tickFloat 降 20fps
    introTween.call(() => {
      cityLines.forEach(cl => {
        cl.hoveredEnd = Math.random() < 0.5 ? 'a' : 'b';
        cl.retractT = 1;
        updateCityLineEndpoints(cl);
        gsap.to(cl, { retractT: cityLineRestT(cl), duration: FADE, ease: EASE.enterSoft, overwrite: true, onUpdate: () => updateCityLineEndpoints(cl) });
      });
      gsap.set(svg, { clearProps: 'opacity' });
    }, undefined, LINES_POS);
    cleanupFns.push(() => introTween && introTween.kill());
  } else {
    applyTransform();
    introDone = true;   // 無 intro（手機/instant/reduced-motion）→ hover 即刻可用
  }

  function onWheel(e) {
    e.preventDefault();
    // intro 進場動畫期間：擋 scroll（preventDefault 已做）但不殺 intro tween
    // 殺掉的話 introTween.then(revealFilters) 不會 fire → filter btn 不會 wipe in
    if (isIntroActive()) return;
    const rect = stage.getBoundingClientRect();
    const px = e.clientX - rect.left - rect.width  / 2;
    const py = e.clientY - rect.top  - rect.height / 2;

    const oldScale = scale;
    const factor = Math.exp(-e.deltaY * ZOOM_SPEED);
    let newScale = oldScale * factor;
    newScale = Math.max(minScaleAtlas, Math.min(MAX_SCALE, newScale));
    if (newScale === oldScale) return;

    const realFactor = newScale / oldScale;
    tx = px - (px - tx) * realFactor;
    ty = py - (py - ty) * realFactor;
    scale = newScale;
    clampOffsets();
    applyTransform();
    markZoomActive();
  }
  if (!standbyRoot) stage.addEventListener('wheel', onWheel, { passive: false });
  cleanupFns.push(() => stage.removeEventListener('wheel', onWheel));

  let dragging = false;
  let dragStartX = 0, dragStartY = 0, dragStartTx = 0, dragStartTy = 0;
  function onMouseDown(e) {
    if (e.button !== 0) return;
    // intro 進場動畫期間：點畫面不理（同 onWheel）——進場不被任何操作影響（user 2026-11-17；原本點一下＝progress(1) 直接跑完）。
    // 不能 kill()：GSAP kill 不 resolve .then() → introTween.then(revealFilters) 永不 fire、filter/layout 鈕全卡在未 reveal 態
    if (isIntroActive()) return;
    dragging = true;
    dragStartX = e.clientX; dragStartY = e.clientY;
    dragStartTx = tx; dragStartTy = ty;
    // 預設大小 clampOffsets 鎖死不可拖 → 不換拖曳游標（user 2026-10-02）
    if (scale > minScaleAtlas) document.body.style.cursor = 'var(--cursor-grabbing)';
    e.preventDefault();
  }
  function onMouseMove(e) {
    if (!dragging) return;
    tx = dragStartTx + (e.clientX - dragStartX);
    ty = dragStartTy + (e.clientY - dragStartY);
    clampOffsets();
    applyTransform();
    markZoomActive();
  }
  function onMouseUp() {
    if (!dragging) return;
    dragging = false;
    document.body.style.cursor = '';
  }
  if (!standbyRoot) {
    stage.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup',   onMouseUp);
  }
  cleanupFns.push(() => {
    stage.removeEventListener('mousedown', onMouseDown);
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup',   onMouseUp);
    document.body.style.cursor = '';
  });

  // ── 手機圓點星雲觸控（直向+橫向，2026-07-09 直向也套）：單指 pan / 雙指 pinch zoom / tap 圓點 zoom-in ──
  // 增量制（每 move 以上一幀 mid/dist 為基準）比 start 制簡單且 pinch↔pan 轉換無縫。
  // touchstart 一律 preventDefault＝擋掉瀏覽器 emulated mouseover／mouseout（圓點態指下不可見的文字 box 會開卡；
  // 文字態上一次 hover 的 mouseout 會把剛點開的卡收掉＝「點一下就消失」，user 2026-11-05）→ 開卡收卡全走 handleTap。
  // 觸控的桌面排版（iPad 橫向 ≥1024，user 2026-10-31）也掛：只 pan／pinch，tap 不接管（touchstart 不 preventDefault →
  // 瀏覽器 emulated mouseover／mouseout 走桌面 hover detail 同路，點空白自然收）
  const touchGestures = isMobileAtlas || SCCDHelpers.isCoarsePointer();
  if (touchGestures) {
    let touchMode = null;   // 'pan' | 'pinch' | null
    let lastX = 0, lastY = 0, lastDist = 0;
    let tapCandidate = false, tapStartX = 0, tapStartY = 0, tapStartT = 0;
    let tapTween = null;

    /** @param {TouchList} t */
    const touchDist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    /** @param {TouchList} t */
    const touchMid = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });

    // tap 目標置中（scale 至少升到 minZoom 解鎖 pan；預設鏡頭 scale=1.0 鎖死拖曳，不升 zoom 置不了中）
    /** @param {any} item @param {number} [minZoom] */
    function centerToItem(item, minZoom = 0) {
      const rect = stage.getBoundingClientRect();
      const r = item._span.getBoundingClientRect();
      const sx = (r.left + r.right) / 2 - rect.left - rect.width / 2;
      const sy = (r.top + r.bottom) / 2 - rect.top - rect.height / 2;
      const pxc = (sx - tx) / scale;
      const pyc = (sy - ty) / scale;
      const targetScale = Math.max(minZoom, scale);
      if (typeof gsap === 'undefined') {
        scale = targetScale; tx = -pxc * targetScale; ty = -pyc * targetScale;
        clampOffsets(); applyTransform();
        return;
      }
      const st = { s: scale, x: tx, y: ty };
      tapTween = gsap.to(st, {
        s: targetScale, x: -pxc * targetScale, y: -pyc * targetScale,
        duration: 0.7, ease: EASE.enter,
        onUpdate: () => {
          scale = st.s; tx = st.x; ty = st.y;
          clampOffsets(); applyTransform(); markZoomActive();
        },
      });
    }
    // 最近的國家方塊（方塊只有 20px → 容差放寬；橫向圓點密、收到 28 免搶走旁邊圓點的 tap）
    /** @param {number} tapX @param {number} tapY */
    function nearestCity(tapX, tapY) {
      /** @type {any} */
      let best = null;
      let bestD = isPortraitDotAtlas ? 44 : 28;
      const dotD = nearestDot(tapX, tapY).d;   // 旁邊的圓點比方塊更近＝點的是圓點
      items.forEach(item => {
        if (!item._span || item.category !== 'D') return;
        if (item._anchor.classList.contains('atlas-filtered-out')) return;
        const r = item._span.getBoundingClientRect();
        const d = Math.hypot((r.left + r.right) / 2 - tapX, (r.top + r.bottom) / 2 - tapY);
        if (d < bestD && d <= dotD) { bestD = d; best = item; }
      });
      return best;
    }
    // 圓點畫在 anchor 端（CSS gate 同步：default=box 左緣、side-left=右緣）→ 命中判定用同一點
    /** @param {any} item */
    const dotPoint = (item) => {
      const r = item._span.getBoundingClientRect();
      if (isCoItem(item)) return { x: (r.left + r.right) / 2, y: r.top + r.height / 2 };   // 主持環矩形＝置中在 anchor
      return { x: item._isSideLeft ? r.right : r.left, y: r.top + r.height / 2 };
    };
    // 最近的圓點（40px 觸控容差；輪到熄的那批看不到＝不可點）
    /** @param {number} tapX @param {number} tapY @returns {{ item: any, d: number }} */
    function nearestDot(tapX, tapY) {
      /** @type {any} */
      let best = null;
      let bestD = 40;
      items.forEach(item => {
        if (!item._span || item.category === 'D') return;
        if (item._anchor.classList.contains('atlas-filtered-out') || item._anchor.classList.contains('atlas-dot-off')) return;
        const p = dotPoint(item);
        const d = Math.hypot(p.x - tapX, p.y - tapY);
        if (d < bestD) { bestD = d; best = item; }
      });
      return { item: best, d: best ? bestD : Infinity };
    }

    /** @param {number} tapX @param {number} tapY */
    function handleTap(tapX, tapY) {
      // 指下看得到的 chip（文字態 chip／國家方塊）。橫向圓點態的 A/C/em label 是 pointer-events:none（atlas.css gate）＝不會命中；
      // 主持環 co chip 圓點態＝無字矩形（2026-11-06）：當圓點處理（下面 nearestDot → 置中放大出字），出字後才開卡。
      // 直向圓點態 label 隱形但可命中＝點了直接開卡（2026-09-15）
      const el = document.elementFromPoint(tapX, tapY);
      const span = el && el.closest && el.closest('.atlas-name');
      /** @type {any} */
      let hit = span && !span.closest('.atlas-filtered-out') ? itemMap.get(/** @type {HTMLElement} */ (span).dataset.itemId) : null;
      if (hit && isFilteredOutItem(hit)) hit = null;
      if (hit && hit.category !== 'D' && !isPortraitDotAtlas && !hit._anchor.classList.contains('atlas-as-text')) hit = null;

      // 國家方塊（圓點／文字態都可點；橫向 2026-11-05 起）：點了常駐 active＝連線＋說明卡＋展開國名，再點同一顆／點別處才收
      const city = hit ? (hit.category === 'D' ? hit : null) : nearestCity(tapX, tapY);
      if (city) {
        if (tappedItem === city) { tapClose(); return; }
        centerToItem(city, CITY_TAP_ZOOM);   // 置中＋小放大（同直向 2026-07-10）：國名 chip 落在畫面中間、不會被右下說明卡蓋住
        tapOpen(city);
        return;
      }
      // 其他 chip：開右下說明卡（touchstart 已 preventDefault＝沒有瀏覽器補發的 hover，這裡直接開）
      if (hit) {
        if (!textZoomOn || isPortraitDotAtlas) centerToItem(hit);
        tapOpen(hit);
        return;
      }
      const best = nearestDot(tapX, tapY).item;
      // 點空白／圓點＝收卡。例外：點的是「開著的國家」底下的圓點＝放大看它的名字、國家照開（收掉的話那些點會跟著消失）
      if (!(best && best._gated && best._country === revealedCountry)) tapClose();
      if (!best) return;
      // 圓點置中 + zoom 到 TAP_ZOOM_SCALE（過 TEXT_ZOOM_SCALE → 文字浮現）
      const rect = stage.getBoundingClientRect();
      const p = dotPoint(best);
      const sx = p.x - rect.left - rect.width / 2;
      const sy = p.y - rect.top - rect.height / 2;
      const pxc = (sx - tx) / scale;   // content-space（相對 content 中心）
      const pyc = (sy - ty) / scale;
      const targetScale = Math.max(TAP_ZOOM_SCALE, scale);
      if (typeof gsap === 'undefined') {
        scale = targetScale; tx = -pxc * targetScale; ty = -pyc * targetScale;
        clampOffsets(); applyTransform();
        return;
      }
      const st = { s: scale, x: tx, y: ty };
      tapTween = gsap.to(st, {
        s: targetScale, x: -pxc * targetScale, y: -pyc * targetScale,
        duration: 0.8, ease: EASE.enter,
        onUpdate: () => {
          scale = st.s; tx = st.x; ty = st.y;
          clampOffsets(); applyTransform(); markZoomActive();
        },
      });
    }

    /** @param {TouchEvent} e */
    function onTouchStart(e) {
      // intro 進場動畫期間（只有桌面排版＋觸控會進來：手機圓點星雲沒有 intro）：不理、不跳過（同 onMouseDown，user 2026-11-17）。
      // 不能 kill()：kill 不觸發 onComplete/finishIntroVisuals → introTween.then(revealFilters) 永不 fire、節點凍結半透明
      if (isIntroActive()) return;
      if (tapTween) { tapTween.kill(); tapTween = null; }
      if (e.touches.length === 1) {
        touchMode = 'pan';
        lastX = e.touches[0].clientX; lastY = e.touches[0].clientY;
        tapCandidate = true; tapStartX = lastX; tapStartY = lastY; tapStartT = performance.now();
      } else if (e.touches.length >= 2) {
        touchMode = 'pinch';
        tapCandidate = false;
        lastDist = touchDist(e.touches);
        const m = touchMid(e.touches);
        lastX = m.x; lastY = m.y;
      }
      if (isMobileAtlas) e.preventDefault();   // 手機星雲不吃瀏覽器補發的 hover／click：開卡收卡全由 handleTap 管（見 tapOpen）
    }

    /** @param {TouchEvent} e */
    function onTouchMove(e) {
      e.preventDefault();
      if (touchMode === 'pan' && e.touches.length === 1) {
        const x = e.touches[0].clientX, y = e.touches[0].clientY;
        if (tapCandidate && Math.hypot(x - tapStartX, y - tapStartY) > 10) tapCandidate = false;
        tx += x - lastX; ty += y - lastY;
        lastX = x; lastY = y;
        clampOffsets(); applyTransform(); markZoomActive();
      } else if (touchMode === 'pinch' && e.touches.length >= 2) {
        const dist = touchDist(e.touches);
        const m = touchMid(e.touches);
        const rect = stage.getBoundingClientRect();
        const px = m.x - rect.left - rect.width / 2;
        const py = m.y - rect.top - rect.height / 2;
        const newScale = Math.max(minScaleAtlas, Math.min(MAX_SCALE, scale * (dist / (lastDist || dist))));
        // 同 onWheel：以雙指中點為 zoom 錨點；再跟隨中點平移
        const realFactor = newScale / scale;
        tx = px - (px - tx) * realFactor + (m.x - lastX);
        ty = py - (py - ty) * realFactor + (m.y - lastY);
        scale = newScale;
        lastDist = dist; lastX = m.x; lastY = m.y;
        clampOffsets(); applyTransform(); markZoomActive();
      }
    }

    /** @param {TouchEvent} e */
    function onTouchEnd(e) {
      if (e.touches.length === 0) {
        if (tapCandidate && isMobileAtlas && performance.now() - tapStartT < 350) handleTap(tapStartX, tapStartY);   // 桌面排版 tap 走 emulated hover
        touchMode = null; tapCandidate = false;
      } else if (e.touches.length === 1) {
        // pinch 收一指 → 無縫轉 pan
        touchMode = 'pan';
        lastX = e.touches[0].clientX; lastY = e.touches[0].clientY;
        tapCandidate = false;
      }
    }

    stage.addEventListener('touchstart', onTouchStart, { passive: false });
    stage.addEventListener('touchmove', onTouchMove, { passive: false });
    stage.addEventListener('touchend', onTouchEnd);
    stage.addEventListener('touchcancel', onTouchEnd);
    cleanupFns.push(() => {
      stage.removeEventListener('touchstart', onTouchStart);
      stage.removeEventListener('touchmove', onTouchMove);
      stage.removeEventListener('touchend', onTouchEnd);
      stage.removeEventListener('touchcancel', onTouchEnd);
      if (tapTween) tapTween.kill();
    });
  }

  function onResize() { clampOffsets(); applyTransform(); }
  window.addEventListener('resize', onResize);
  cleanupFns.push(() => window.removeEventListener('resize', onResize));

  // ── Filter + Layout Toggle ─────────────────────────────────────────
  const filterEl = $('#atlas-filter');
  // 提前宣告：手機 introTween 為 null → revealFilters 同步跑，宣告留在 Layout toggle 段會踩 TDZ
  const layoutBtn = $('#atlas-layout-btn');
  const btns = /** @type {HTMLElement[]} */ ([...$$('.atlas-filter-btn')]);
  // 分類 tab 進退場四向隨機（user 2026-10-28「四周進出」；原一律滑出左緣）：每顆記藏起方向（data-tab-dir），藏起態＝navChipHidden
  //   （inner 自己的 clip-path＋沿自身軸轉過角度的 translate px，寫進 --tab-hide／--tab-clip 給 atlas.css 的 transition 用）＝遮罩就是 chip 自己的盒
  //   （11-17 以前是按鈕本體外擴 12px 當窗，user「進退場 box 比較大」）。完整滑入後才替下一輪重抽——藏著時換向會在遮罩內斜滑過一段＝看得到；
  //   角度換了（active／hover 抽角）要 syncTabHide 重算向量，不然沿舊角滑＝斜。藏著（display:none）量到 0 寬＝不寫，顯示時 reveal 流程會再算
  const TAB_DIRS = ['left', 'right', 'top', 'bottom'];
  /** @param {HTMLElement} b */
  const syncTabHide = (b) => {
    const inner = /** @type {HTMLElement|null} */ (b.querySelector('.anchor-nav-inner'));
    if (!inner || !inner.offsetWidth) return;
    const h = navChipHidden(inner, b.dataset.tabDir || 'left');
    b.style.setProperty('--tab-hide', h.translate);
    b.style.setProperty('--tab-clip', h.clipPath);
  };
  /** @param {HTMLElement} b */
  const pickTabHide = (b) => { b.dataset.tabDir = TAB_DIRS[Math.floor(Math.random() * TAB_DIRS.length)]; syncTabHide(b); };
  btns.forEach(b => {
    // 首繪已停在 CSS 預設左藏位、translate 帶 transition：init 這次改向要關掉 transition 再寫，否則從左角斜滑到新藏位、
    // 中途穿過遮罩窗＝每次進場「閃一下再出來」（user 2026-11-01；同 showLayoutBtn 對 rotate 的做法）
    const inner = /** @type {HTMLElement|null} */ (b.querySelector('.anchor-nav-inner'));
    if (inner) inner.style.transition = 'none';
    // 出生自帶隨機小角（全站 nav chip 語彙、同 bindNavBtnSpin；11-18 前這頁沒選中的 tab 是正的、點到才有角，user 要跟其他頁一樣）
    if (inner && !inner.style.transform) inner.style.transform = `rotate(${randDeg()}deg)`;
    pickTabHide(b);
    if (inner) { void inner.offsetWidth; inner.style.transition = ''; }
    inner?.addEventListener('transitionend', (e) => {
      if (/** @type {TransitionEvent} */ (e).propertyName === 'translate' && b.classList.contains('atlas-filter-revealed')) pickTabHide(b);
    });
  });
  // 桌面：多選 filter（預設全開）；手機：單選分類 tab（預設 faculty）
  const selected = new Set(isMobileAtlas ? ['faculty'] : btns.map(b => b.dataset.filter));

  // ── Alumni career rotating chip：map view 一個（alumni filter btn 下方）、list view 一個（alumni 欄 title 下方）
  // 用 controller factory 包 state，map / list 各持一個 instance ──
  const alumniBtn = btns.find(b => b.dataset.filter === 'alumni') || null;
  // Career chip 收/展 2026-07-15 改 hero clip-reveal（user）：本體滑動＋反向 clip 同步——
  // el xPercent/yPercent 滑入的同時 inset 同步收，兩 prop 同 ease 等於「遮罩窗固定在版位、本體滑進來」，
  // 免包 mask wrapper（chip 在 map row / 橫向 gate header row / list label-col 三種佈局，reparent 風險高）。
  // 方向依 view：星雲（map）＝左→右滑入（dir 'left'）、list view＝上→下滑入（dir 'top'）。
  // hidden 態 = 完全滑出＋clip 全收；2-phase layout 結構保留（先撐/收 layout 再滑，防 diagonal pull 重演，
  // 見 feedback_clip_path_reveal_needs_preallocated_layout_slot）。
  const CAREER_VISIBLE_CLIP = 'inset(0% 0% 0% 0%)';
  // 滑動用 CSS `translate` 獨立屬性而非 gsap xPercent：map view chip 有 inline transform:rotate(...)
  // （showCareer 同步 alumni btn 角度），translate 與 transform 疊加共存不打架（同 atlas D 方塊 FLIP pattern）。
  const CAREER_DIRS = {
    left: { hiddenClip: 'inset(0% 0% 0% 100%)' },
    top:  { hiddenClip: 'inset(100% 0% 0% 0%)' },
  };
  const CAREER_SHOWN_TRANSLATE = '0px 0px';   // 與 hidden 同 token 結構（雙值全 px），字串插值才穩定
  // 共用：帶 rotate 元素的「藏起」位移向量＝沿旋轉後自身軸（見 createCareerController 內註解；subchip 也旋轉、共用）
  function rotatedHiddenTranslate(el, dirKey) {
    const m = /rotate\((-?[\d.]+)deg\)/.exec(el.style.transform || '');
    const th = m ? parseFloat(m[1]) * Math.PI / 180 : 0;
    const cos = Math.cos(th), sin = Math.sin(th);
    // +toFixed 去尾零：GSAP 3.14 補間 translate 的終點含 "0.00px"／"-3.20px" 這類尾零字串會整段不補、末幀才跳
    //（＝clip 照收、本體不動＝職業 chip 跟標題之間拉出縫；list 版 chip 本身 θ=0 → y 恆 "0.00px" 必中，user 2026-10-26）
    const px = (n) => `${+n.toFixed(2)}px`;
    if (dirKey === 'left') {
      const w = el.offsetWidth || 0;
      return `${px(-w * cos)} ${px(-w * sin)}`;
    }
    const h = el.offsetHeight || 0;
    return `${px(h * sin)} ${px(-h * cos)}`;
  }

  /**
   * @param {HTMLElement} el
   * @param {HTMLElement} enEl
   * @param {HTMLElement} zhEl
   * @param {{ noFit?: boolean, dir?: 'left'|'top' }} [opts] noFit=true → 跳過 fitWidth（讓 chip 用 CSS max-width 自由 wrap；
   *   給 list view label-col 用，避免每次 rotate 寬度跳動）；dir＝滑入方向（map 'left'、list 'top'）
   */
  function createCareerController(el, enEl, zhEl, opts) {
    // padding 自然值＝該 chip 字級的字卡內距 token（map 職業 s、桌面 list 職業 xs、手機 list 職業 s＝同分類 tab；variables.css --card-pad-*）——
    // 2-phase reveal 的 Phase 1 layout-push tween target＋fitWidth 算內容寬。讀 :root 不讀 el（list chip 此刻還沒進 DOM、之後 inline 會被補間改掉）
    const [CAREER_PAD_V, CAREER_PAD_HORIZONTAL] = getComputedStyle(document.documentElement)
      .getPropertyValue(el.classList.contains('atlas-list-col-career') && !isMobileAtlas ? '--card-pad-xs' : '--card-pad-s')
      .trim().split(/\s+/).map(parseFloat);
    const CAREER_PAD_TOP = CAREER_PAD_V, CAREER_PAD_BOTTOM = CAREER_PAD_V;
    const noFit = !!(opts && opts.noFit);
    const dirKey = (opts && opts.dir) || 'left';
    const dirCfg = CAREER_DIRS[dirKey];

    // 滑動向量沿「旋轉後的自身軸」（參考 about resources：位移疊在 rotate 上、沿卡片自身軸走）。
    // 純水平/垂直 translate 在旋轉 chip 上會讓 clip 窗口垂直漂移（clip 在 local space 隨 rotate 傾斜，
    // sinθ×位移量 顯示為上下偏移，user 2026-07-15「往左移時位置往上偏」）；把位移向量本身旋轉 θ
    // ＝hero「旋轉遮罩內滑動」的數學等效，窗口錨點釘死。動態算（寬度隨 fitWidth 每輪變、θ 隨 alumni 同步變）。
    function hiddenTranslatePx() { return rotatedHiddenTranslate(el, dirKey); }

    // dir='top'（list career chip）：user 2026-07-16「職業 chip 收起要 clip-reveal、向上收起向下展開」→ 改成
    //   純 hero clip-reveal（同 .atlas-list-col-title-wrapper 做法）：el 包一層 overflow:hidden mask，el 只做
    //   yPercent 平移（-100 藏在上方 ↔ 0 露出＝向下展開），layout 收合改動 mask 的 height；el 不再吃 clip-path。
    // dir='left'（map career chip）：維持 translate + 同步 clip-path（wrapper-free，chip 有 rotate 同步 alumni 角度）。
    let mask = null;
    if (dirKey === 'top' && el.parentNode) {
      mask = document.createElement('div');
      mask.className = 'atlas-list-col-career-mask';
      mask.style.overflow = 'hidden';
      // 不設 align-self:flex-start → mask 撐滿 col 寬（labelCol 預設 stretch），el 的 max-width:100% 才會相對
      //   col 寬約束 → 長字 chip 在欄內 wrap，不會穿到右欄（el 有 bg 仍靠 width:max-content 貼字寬）。
      // 09-01：職業chip 改水平放在 Alumni title 右側（labelCol flex-row），gap 由 labelCol row-gap(xs=8px) 給 →
      //   mask 不再需要負 margin 抵消垂直 gap（舊版直堆時 -0.5rem 抵消 labelCol 的垂直 gap）。
      mask.style.marginTop = '0';
      // 初始收合＝mask height 0（show 再撐開）：el 有 CSS min-height（短職業不縮 box），會把建立時的
      //   height:0 floor 成 min-height → mask auto 會漏出一塊高；明確設 mask height:0 讓初始/未 show 時真的收合。
      mask.style.height = '0';
      el.parentNode.insertBefore(mask, el);
      mask.appendChild(el);
      el.style.marginTop = '0';
      el.style.overflow = 'visible';   // 改由 mask 裁
      el.style.clipPath = 'none';      // 清掉 CSS 的 clip-path（改用 mask + yPercent）
    }
    // 滑動「藏 / 露」狀態：top 用 yPercent（mask 裁）、left 用 clip-path + translate（wrapper-free）
    const slideHidden = () => (dirKey === 'top' ? { yPercent: -110 } : { clipPath: dirCfg.hiddenClip, translate: hiddenTranslatePx() });
    const slideVisible = () => (dirKey === 'top' ? { yPercent: 0 } : { clipPath: CAREER_VISIBLE_CLIP, translate: CAREER_SHOWN_TRANSLATE });
    let idx = 0;
    /** @type {number | null} */
    let interval = null;
    /** @type {any} */
    let tween = null;
    let visible = false;

    /** @param {{ en: string, zh: string }} career */
    function fill(career) {
      enEl.textContent = career.en;
      zhEl.textContent = career.zh;
      el.style.backgroundColor = SCCDHelpers.getRandomAccentColor();
    }

    // 換行時 chip width 鎖到「實際最寬那行 + 對稱左右 padding」
    // 不然 max-width 卡寬度時右側會留 padding 比左側大的不對稱空白
    // Range API 量單行 rect：display:block span 的 getClientRects 是 border-box 一個 rect，要用 Range 才拿得到 per-line rects
    // noFit 模式：跳過此 fn，chip 直接靠 CSS max-width 自由 wrap（保留長字串多行能力 + 不寫 inline width 防止 col reflow）
    function fitWidth() {
      if (noFit) return;
      // 重設 inline width 讓 CSS width:max-content 接管，文字在 max-width 限制下 wrap
      el.style.width = '';
      let maxLineW = 0;
      for (const child of [enEl, zhEl]) {
        if (!child.firstChild) continue;
        const range = document.createRange();
        range.selectNodeContents(child);
        const rects = range.getClientRects();
        for (let i = 0; i < rects.length; i++) {
          if (rects[i].width > maxLineW) maxLineW = rects[i].width;
        }
      }
      if (maxLineW > 0) {
        el.style.width = `${Math.ceil(maxLineW) + CAREER_PAD_HORIZONTAL * 2}px`;
      }
    }

    // #6（user 09-01）：list career chip（dir 'top'，mask overflow:hidden 裁切）每次輪播從四方向之一隨機滑出/滑入；
    //   map view（dir 'left'）維持原 clip+translate 機制。四向都明確歸零另一軸 → 切換方向不留殘影。
    const CYCLE_SLIDE = {
      top:    { xPercent: 0,    yPercent: -110 },   // ±110 防遮罩邊 1px 殘線
      bottom: { xPercent: 0,    yPercent: 110  },
      left:   { xPercent: -110, yPercent: 0    },
      right:  { xPercent: 110,  yPercent: 0    },
    };
    const CYCLE_DIRS = ['top', 'bottom', 'left', 'right'];

    // 切下一個職業：滑出（沿隨機 dir）→ 換內容 + 換色 + 重 fit 寬度 → 從同方向滑入
    function rotateOnce() {
      if (typeof gsap === 'undefined') return;
      if (document.hidden) return;   // 背景分頁不輪播（對齊 dRelocateTimer）
      idx = (idx + 1) % careersList.length;
      if (tween) tween.kill();
      const rand4 = dirKey === 'top';   // 只有 list（mask）版做四向隨機
      const hideTo = rand4 ? CYCLE_SLIDE[CYCLE_DIRS[Math.floor(Math.random() * 4)]] : slideHidden();
      const showTo = rand4 ? { xPercent: 0, yPercent: 0 } : slideVisible();
      tween = gsap.to(el, {
        ...hideTo,
        duration: DUR.fast,
        ease: EASE.exitSoft,
        onComplete: () => {
          fill(careersList[idx]);
          // chip 滑出隱藏期間調整寬度，視覺上看不到 box 變動
          fitWidth();
          // map（clip+translate）版必須在 fitWidth 之後「重新評估」hidden 態：hideTo 是滑出前算的、
          // translate 用舊寬 w₁，但 clip inset % 按新寬 w₂ 換算 → 滑入起點窗左緣偏 (w₂−w₁)，
          // 新職業較寬時 chip 與 alumni btn 之間閃現縫隙（user 2026-09-13）。rand4（list）用 xPercent 相對自寬、無此問題。
          gsap.set(el, rand4 ? hideTo : slideHidden());
          tween = gsap.to(el, {
            ...showTo,
            duration: DUR.base,
            ease: EASE.enterSoft,
          });
        },
      });
    }

    /** @param {{ delay?: number }} [opts] */
    function show(opts) {
      if (visible) return;
      if (!careersList.length) return;  // 無職業資料（CMS 取不到）→ 不啟動輪播
      visible = true;
      idx = Math.floor(Math.random() * careersList.length);
      fill(careersList[idx]);
      if (typeof gsap === 'undefined') {
        if (dirKey === 'top') {
          if (mask) mask.style.height = '';
          el.style.transform = ''; el.style.height = ''; el.style.paddingTop = ''; el.style.paddingBottom = '';
          fitWidth();
          return;
        }
        el.style.height = '';
        el.style.paddingTop = '';
        el.style.paddingBottom = '';
        fitWidth();
        el.style.clipPath = CAREER_VISIBLE_CLIP;
        el.style.translate = CAREER_SHOWN_TRANSLATE;
        return;
      }
      if (tween) tween.kill();
      // 先量寬度（要先把 padding 還原讓文字 wrap），再量自然高度
      // 左右 inline padding 先清（橫向 gate 收合態會寫 0）讓 CSS 值接手、fitWidth 量得準
      el.style.paddingLeft = '';
      el.style.paddingRight = '';
      // dir='top'（手機 list：slot 是 fixed、不推版面）：遮罩直接撐到自然高、chip 四向隨機 clip-reveal 滑入，
      //   時長曲線同分類 tab 的進場（atlas.css .atlas-filter-btn 0.9s power3.out）＝跟 nav 一起進（user 2026-11-17）。
      //   起點 x／y 兩軸都重設：上次輪播換到一半被收掉時 xPercent 會殘留（下次進場歪在一邊）
      if (dirKey === 'top') {
        gsap.set(el, { height: 'auto', paddingTop: CAREER_PAD_TOP, paddingBottom: CAREER_PAD_BOTTOM });
        fitWidth();
        gsap.set(mask, { height: el.offsetHeight, overflow: 'hidden' });
        gsap.set(el, CYCLE_SLIDE[CYCLE_DIRS[Math.floor(Math.random() * 4)]]);
        const tlTop = gsap.timeline({ delay: (opts && opts.delay) || 0 });
        tlTop.to(el, { xPercent: 0, yPercent: 0, duration: MOTION.MIN, ease: EASE.enter }, 0);
        tlTop.eventCallback('onComplete', () => { gsap.set(mask, { height: 'auto' }); });
        tween = tlTop;
        if (interval) clearInterval(interval);
        interval = /** @type {any} */ (setInterval(rotateOnce, 3000));
        return;
      }
      gsap.set(el, { paddingTop: CAREER_PAD_TOP, paddingBottom: CAREER_PAD_BOTTOM });
      fitWidth();
      gsap.set(el, { height: 'auto' });
      const naturalH = el.offsetHeight;
      // 橫向 gate：chip 在 header tab row（水平 flex），收合時 width 也歸零（否則 Partners 被空 box 推遠）
      // → 進場 width/左右 padding 一起從 0 撐開；桌面 column 佈局寬度不佔位、不動（user 2026-07-07）
      let gateW = null;
      if (isLandscapeGateAtlas) {
        const cs = getComputedStyle(el);
        gateW = { w: el.style.width || `${el.offsetWidth}px`, padL: cs.paddingLeft, padR: cs.paddingRight };
      }
      gsap.set(el, { height: 0, paddingTop: 0, paddingBottom: 0, clipPath: dirCfg.hiddenClip, translate: hiddenTranslatePx() });
      if (gateW) gsap.set(el, { width: 0, paddingLeft: 0, paddingRight: 0 });
      // 2-phase reveal：先靜默撐 layout（alumniRow 變高 → Partners 被推下），再 hero clip-reveal 滑入
      //（translate＋clip 同步＝遮罩窗固定在版位、本體滑進來）。拆兩 phase 避免 height 同時動造成 diagonal pull。
      const tl = gsap.timeline({ delay: (opts && opts.delay) || 0 });
      tl.to(el, {
        height: naturalH,
        paddingTop: CAREER_PAD_TOP,
        paddingBottom: CAREER_PAD_BOTTOM,
        ...(gateW ? { width: gateW.w, paddingLeft: gateW.padL, paddingRight: gateW.padR } : {}),
        duration: DUR.fast,
        ease: EASE.enterSoft,
      }, 0);
      tl.to(el, {
        clipPath: CAREER_VISIBLE_CLIP,
        translate: CAREER_SHOWN_TRANSLATE,
        duration: DUR.base,
        ease: EASE.enterSoft,
        // 橫向 list tab 切換要即時感：Phase 2 提前 0.3→0.1（user 2026-09-24）；桌面 2-phase 原節奏不動
      }, isLandscapeGateAtlas ? 0.1 : 0.3);
      tl.eventCallback('onComplete', () => { gsap.set(el, { height: 'auto' }); });
      tween = tl;
      if (interval) clearInterval(interval);
      interval = /** @type {any} */ (setInterval(rotateOnce, 3000));
    }

    /** @param {{ delay?: number, ride?: number }} [opts] ride＝額外水平位移 px（跟著 alumni inner 一起往左走） */
    function hide(opts) {
      if (!visible) return;
      visible = false;
      if (interval) { clearInterval(interval); interval = null; }
      if (typeof gsap === 'undefined') {
        if (dirKey === 'top') {
          el.style.transform = 'translateY(-110%)';
          if (mask) mask.style.height = '0';
          return;
        }
        el.style.height = '0';
        el.style.paddingTop = '0';
        el.style.paddingBottom = '0';
        if (isLandscapeGateAtlas) { el.style.width = '0'; el.style.paddingLeft = '0'; el.style.paddingRight = '0'; }
        el.style.clipPath = dirCfg.hiddenClip;
        el.style.translate = hiddenTranslatePx();
        return;
      }
      if (tween) tween.kill();
      // dir='top'（手機 list）：直接滑出去（同分類 tab 退場 0.5s power3.in），輪播換到一半＝沿它已經偏的那個方向繼續出去、
      //   沒在換＝四向隨機；收完才收遮罩高（user 2026-11-17「卡到切換就直接出場、下次重新進場」）
      if (dirKey === 'top') {
        const x = +gsap.getProperty(el, 'xPercent') || 0, y = +gsap.getProperty(el, 'yPercent') || 0;
        const out = Math.abs(x) > Math.abs(y) ? { xPercent: Math.sign(x) * 110, yPercent: 0 }
          : y ? { xPercent: 0, yPercent: Math.sign(y) * 110 }
          : CYCLE_SLIDE[CYCLE_DIRS[Math.floor(Math.random() * 4)]];
        gsap.set(mask, { height: el.offsetHeight });
        tween = gsap.to(el, {
          ...out, duration: DUR.medium, ease: EASE.exit, delay: (opts && opts.delay) || 0,
          onComplete: () => { gsap.set(mask, { height: 0 }); },
        });
        return;
      }
      // height:auto 對 GSAP tween 不友善 → 鎖當下 px 為起點
      const currentH = el.offsetHeight;
      gsap.set(el, { height: currentH });
      // 滑出 0.5s + EASE.exit＝完全對齊 .atlas-filter-btn 的 CSS 退場曲線（0.5s power3.in）——
      // career 跟 alumni btn 同刻起跑（見 hideCareer）＋同曲線＝兩顆一起離開。
      // ride（user 2026-07-16 定案）＝在自身收起之上疊「跟隨 alumni inner 的水平位移」：
      // alumni btn 退場是 inner translate -(自寬+24px) 滑出鎖死的窗（atlas.css .anchor-nav-inner），
      // career 疊同量純水平分量後，可見部分的窗剛好黏著 inner 右緣一起往左走（自收分量沿旋轉軸、
      // 被 clip 同步抵銷；ride 分量不抵銷＝窗本身的位移）。同曲線同時長 → 全程貼合。
      // ⚠️ 不是「行進滑出 row」（飛過整排 btn 的版本被打回）；deselect（btn 不退場）ride=0＝原地收起。
      const ride = (opts && opts.ride) || 0;
      let hiddenT = hiddenTranslatePx();
      if (ride) {
        const [tx, ty] = hiddenT.split(' ').map(parseFloat);
        hiddenT = `${(tx - ride).toFixed(2)}px ${ty}px`;
      }
      const buildTl = () => {
        const tl = gsap.timeline();
        // 2-phase hide：滑出（translate＋clip 同步、沿進來的方向退回）＋ ride 水平跟隨
        // 橫向 list tab 切換要即時感（user 2026-09-24）：滑出縮 0.5→0.3、collapse 提前 0.5→0.15；
        // 桌面（alumni deselect 走此路）維持原節奏＝與 filter btn CSS 退場曲線對齊
        tl.to(el, {
          clipPath: dirCfg.hiddenClip,
          translate: hiddenT,
          duration: isLandscapeGateAtlas ? DUR.fast : DUR.medium,
          ease: EASE.exit,
        }, 0);
        // 再靜默 collapse layout（Partners 上推）；橫向 gate 收合連 width 一起歸零（header 水平 row）
        tl.to(el, {
          height: 0,
          paddingTop: 0,
          paddingBottom: 0,
          ...(isLandscapeGateAtlas ? { width: 0, paddingLeft: 0, paddingRight: 0 } : {}),
          duration: DUR.fast,
          ease: EASE.exitSoft,
        }, isLandscapeGateAtlas ? 0.15 : 0.5);
        tween = tl;
      };
      // ride 流程（delay>0）＝「火車模型」（user 2026-07-16 定案：career 收起速度不能比系友快，
      // 否則疊到系友 chip 上）：career 跟系友 inner 等速黏行（Phase A，CSS transition＝inner 同款
      // bezier/時長/位移量、同一 timer flush 觸發＝同一次 recalc 起跑同時鐘）、Phase B 以 Phase A 終端
      // 速度等速續行穿過「門」到全滅（車尾比車頭晚出門）。
      // 「門」＝真實 overflow 遮罩（左緣對齊系友窗左緣、同款 clip-margin 12px）：被吃的時刻/速度純由
      // 幾何決定，零時鐘同步問題——GSAP（真實時鐘跳進度、錯拍 ~140ms）與 WAAPI（起跑幀仍有殘差
      // ~18px）都試過會鑽到系友 chip 底下，唯 CSS transition＋幾何門全程貼合。
      const delayMs = ((opts && opts.delay) || 0) * 1000;
      if (delayMs > 0) {
        const BEZIER = 'cubic-bezier(0.55, 0.055, 0.675, 0.19)';   // ＝.atlas-filter-btn inner 退場曲線
        const innerW = ride - 24;   // ride＝inner 位移 calc(-100% - 24px) 的 px 值
        // 門遮罩：負 margin + 等量 padding 淨零版位，遮罩 border-box 左緣＝系友 btn 左緣；建一次重用
        let mask = el.parentElement;
        if (!mask.dataset.careerDoor) {
          mask = document.createElement('div');
          mask.dataset.careerDoor = '1';
          el.parentNode.insertBefore(mask, el);
          mask.appendChild(el);
        }
        mask.style.cssText = `overflow: clip; overflow-clip-margin: 12px; margin-left: ${-innerW}px; padding-left: ${innerW}px; flex: none;`;
        const w = el.offsetWidth || 1;
        const vEnd = (ride / DUR.medium) * ((1 - 0.19) / (1 - 0.675));  // bezier 終端斜率＝Phase A 結束瞬時速度
        const distB = w;   // Phase A 末 body 左緣已在門內 12px，再走 w 保證右緣過門＋buffer
        const TB = distB / vEnd;
        const timers = [
          setTimeout(() => {
            gsap.set(el, { clipPath: CAREER_VISIBLE_CLIP });   // 行進期間全開，由門遮罩裁
            el.style.transition = `translate ${DUR.medium}s ${BEZIER}`;
            el.style.translate = `${-ride}px 0px`;
          }, delayMs),
          setTimeout(() => {
            el.style.transition = `translate ${TB}s linear`;
            el.style.translate = `${-(ride + distB)}px 0px`;
          }, delayMs + DUR.medium * 1000),
          setTimeout(() => {
            el.style.transition = '';
            gsap.set(el, { clipPath: dirCfg.hiddenClip, translate: hiddenTranslatePx() });
            tween = gsap.to(el, {
              height: 0,
              paddingTop: 0,
              paddingBottom: 0,
              ...(isLandscapeGateAtlas ? { width: 0, paddingLeft: 0, paddingRight: 0 } : {}),
              duration: DUR.fast,
              ease: EASE.exitSoft,
            });
          }, delayMs + DUR.medium * 1000 + TB * 1000 + 60),
        ];
        tween = { kill: () => { timers.forEach(clearTimeout); el.style.transition = ''; } };
      } else {
        buildTl();
      }
    }

    function destroy() {
      if (interval) { clearInterval(interval); interval = null; }
      if (tween) { tween.kill(); tween = null; }
    }

    return { show, hide, destroy, isVisible: () => visible };
  }

  // ── Map view career chip（插在 alumni btn 後當 sibling flex item）──
  /** @type {HTMLElement | null} */
  let careerEl = null;
  /** @type {ReturnType<typeof createCareerController> | null} */
  let mapCareerCtrl = null;
  /** @type {Array<{ show: (opts?: { delay?: number }) => void, hide: (opts?: { delay?: number }) => void, destroy: () => void }>} */
  const mapSubchipCtrls = [];

  // 靜態 chip 的 2-phase show/hide ctrl — 給 map view host/employ 標籤 chip 用
  //   Init 狀態（chip 創建時 inline 設）：height:0 + padding:0 + marginTop:-0.5rem + clip-path hidden
  //     → layout 上不佔垂直空間，Partners 從 t=0 在「subchips 收起」高位
  //   Show：2-phase timeline
  //     Phase 1 (0-0.3s)：靜默撐 layout — height 0→naturalH, padding 0→自然值, marginTop -0.5rem→自然值
  //       chip 仍 clip-path hidden 不可見；Partners 在這段被流暢推下去
  //     Phase 2 (0.3-0.7s)：純 clip-path 左→右 wipe（chip 現身）
  //   Hide：反向 — Phase 1 clip-path 右→左 wipe，Phase 2 layout collapse（Partners 回推上去）
  //   COLLAPSED_MARGIN_TOP = -0.5rem 抵消 #atlas-filter { gap: 0.5rem } 讓 collapsed chip 真的零空間
  //   ⚠️ -0.5rem 是 magic number，必須跟 #atlas-filter { gap: 0.5rem } 同步
  const COLLAPSED_MARGIN_TOP = '-0.5rem';
  const CHIP_HIDDEN_CLIP = 'inset(0% 0% 0% 100%)';   // 2026-07-15 clip reveal：左 inset＝配 translate 從左滑入
  const CHIP_VISIBLE_CLIP = 'inset(0% 0% 0% 0%)';
  /** @param {HTMLElement} el */
  function createStaticChipCtrl(el) {
    let visible = false;
    /** @type {any} */
    let tween = null;
    /** @param {{ delay?: number }} [opts] */
    function show(opts) {
      if (visible) return;
      visible = true;
      el.setAttribute('tabindex', '0'); // 無障礙：顯示時可聚焦
      if (typeof gsap === 'undefined') {
        el.style.height = ''; el.style.paddingTop = ''; el.style.paddingBottom = ''; el.style.marginTop = ''; el.style.clipPath = CHIP_VISIBLE_CLIP; el.style.translate = '0px 0px';
        return;
      }
      if (tween) tween.kill();
      // 量 natural state（CSS 規則生效後的值）作 explicit tween target，避免 '' → 0 解讀後 onComplete CSS 接手造成 snap
      gsap.set(el, { paddingTop: '', paddingBottom: '', marginTop: '', height: 'auto' });
      const cs = getComputedStyle(el);
      const naturalH = el.offsetHeight;
      const naturalMarginTop = cs.marginTop;
      const naturalPaddingTop = cs.paddingTop;
      const naturalPaddingBottom = cs.paddingBottom;
      gsap.set(el, { height: 0, paddingTop: 0, paddingBottom: 0, marginTop: COLLAPSED_MARGIN_TOP, clipPath: CHIP_HIDDEN_CLIP, translate: rotatedHiddenTranslate(el, 'left') });
      // 2-phase：先撐 layout (Partners 被推下)，再純 clip-path L→R wipe
      const tl = gsap.timeline({ delay: (opts && opts.delay) || 0 });
      tl.to(el, {
        height: naturalH,
        paddingTop: naturalPaddingTop,
        paddingBottom: naturalPaddingBottom,
        marginTop: naturalMarginTop,
        duration: DUR.fast,
        ease: EASE.enterSoft,
      }, 0);
      tl.to(el, {
        clipPath: CHIP_VISIBLE_CLIP,
        translate: '0px 0px',
        duration: DUR.base,
        ease: EASE.enterSoft,
      }, 0.3);
      tl.eventCallback('onComplete', () => {
        // strip inline → CSS 接手（值相同無跳變）
        gsap.set(el, { height: 'auto', marginTop: '', paddingTop: '', paddingBottom: '' });
      });
      tween = tl;
    }
    /** @param {{ delay?: number }} [opts] */
    function hide(opts) {
      if (!visible) return;
      visible = false;
      el.setAttribute('tabindex', '-1'); // 無障礙：收合時移出 tab 順序
      if (typeof gsap === 'undefined') {
        el.style.height = '0'; el.style.paddingTop = '0'; el.style.paddingBottom = '0'; el.style.marginTop = COLLAPSED_MARGIN_TOP; el.style.clipPath = CHIP_HIDDEN_CLIP; el.style.translate = rotatedHiddenTranslate(el, 'left');
        return;
      }
      if (tween) tween.kill();
      const currentH = el.offsetHeight;
      gsap.set(el, { height: currentH });
      // 2-phase hide：先 clip-path R→L wipe（chip 消失），再 layout collapse（Partners 上推）
      const tl = gsap.timeline({ delay: (opts && opts.delay) || 0 });
      tl.to(el, {
        clipPath: CHIP_HIDDEN_CLIP,
        translate: rotatedHiddenTranslate(el, 'left'),
        duration: DUR.base,
        ease: EASE.exitSoft,
      }, 0);
      tl.to(el, {
        height: 0,
        paddingTop: 0,
        paddingBottom: 0,
        marginTop: COLLAPSED_MARGIN_TOP,
        duration: DUR.fast,
        ease: EASE.exitSoft,
      }, 0.4);
      tween = tl;
    }
    function destroy() { if (tween) tween.kill(); }
    return { show, hide, destroy };
  }

  /** @type {HTMLElement | null} */
  let alumniRow = null;
  /** @type {{ host?: HTMLElement, employ?: HTMLElement }} */
  const subchipMap = {};
  // Subchip toggle state — 顯隱對應 _listSubGroup 的 alumni B/C chip；
  // 選取語意同主 filter btn（library 年份模型，見 click handler）——兩顆全關＝alumni 一起 deactivate（user 2026-10-01）
  // 重新打開 alumni → 兩 flag 重置回 true，所有 chip 重新顯示
  const subchipActive = /** @type {Record<string, boolean>} */ ({ host: true, employ: true });
  if (alumniBtn) {
    // 把 alumni btn + career chip wrap 進 horizontal row（career 放右邊，不再上下接縫）
    alumniRow = document.createElement('div');
    alumniRow.className = 'atlas-alumni-row';
    const parent = alumniBtn.parentNode;
    if (parent) {
      parent.insertBefore(alumniRow, alumniBtn);
      alumniRow.appendChild(alumniBtn);
    }

    careerEl = document.createElement('div');
    careerEl.className = 'atlas-alumni-career';
    const careerEnEl = document.createElement('span');
    careerEnEl.className = 'atlas-alumni-career-en';
    const careerZhEl = document.createElement('span');
    careerZhEl.className = 'atlas-alumni-career-zh';
    careerEl.appendChild(careerEnEl);
    careerEl.appendChild(careerZhEl);
    alumniRow.appendChild(careerEl);
    // 初始 collapsed state（chip 預設隱藏 + 不佔 layout 空間）；show 2-phase 走 createCareerController.show 處理
    careerEl.style.height = '0';
    careerEl.style.paddingTop = '0';
    careerEl.style.paddingBottom = '0';
    // 橫向 gate：header 水平 tab row 內連 width 也不佔位（否則沒點 alumni 時 Partners 被空 box 推遠）
    if (isLandscapeGateAtlas) {
      careerEl.style.width = '0';
      careerEl.style.paddingLeft = '0';
      careerEl.style.paddingRight = '0';
    }
    mapCareerCtrl = createCareerController(careerEl, careerEnEl, careerZhEl, { dir: 'left' });   // 星雲：左→右滑入

    // ── Hosting / Employment 靜態 label chip（alumniRow 下方 column 內，alumni active 才出現）
    //     灰底黑字 + 每張自帶 random tilt + cursor:pointer（map view 下可點擊）
    const HOST_EMPLOY_LABELS = [
      { en: 'Hosting',    zh: '主持',  key: 'host',   labelKey: 'atlas.host' },
      { en: 'Employment', zh: '就職',  key: 'employ', labelKey: 'atlas.employ' },
    ];
    /** @type {HTMLElement} */
    let lastInsertedEl = alumniRow;
    HOST_EMPLOY_LABELS.forEach(label => {
      const chip = document.createElement('div');
      chip.className = 'atlas-alumni-career atlas-alumni-subchip';
      chip.dataset.subgroup = label.key;
      const baseRot = randDeg();
      chip.dataset.baseRot = String(baseRot);
      chip.style.transform = `rotate(${baseRot}deg)`;
      // 初始 collapsed state（不佔垂直空間；marginTop:-0.5rem 抵消 flex gap）；show 2-phase 走 createStaticChipCtrl.show 處理
      chip.style.height = '0';
      chip.style.paddingTop = '0';
      chip.style.paddingBottom = '0';
      chip.style.marginTop = COLLAPSED_MARGIN_TOP;
      const enEl = document.createElement('span');
      enEl.className = 'atlas-alumni-career-en';
      enEl.textContent = label.en;                 // ui_labels 載入前的 fallback
      enEl.dataset.labelKey = label.labelKey; enEl.dataset.labelPart = 'en';
      const zhEl = document.createElement('span');
      zhEl.className = 'atlas-alumni-career-zh';
      zhEl.textContent = label.zh;
      zhEl.dataset.labelKey = label.labelKey; zhEl.dataset.labelPart = 'zh';
      chip.appendChild(enEl);
      chip.appendChild(zhEl);
      // 無障礙：subchip 是可點 <div> toggle → 補 button 語義 + 鍵盤；預設收合 tabindex=-1（不可聚焦隱形元素），
      // createStaticChipCtrl.show 顯示時改 0、hide 改回 -1（WCAG 2.1.1 / 4.1.2）。
      chip.setAttribute('role', 'button');
      chip.setAttribute('tabindex', '-1');
      chip.setAttribute('aria-pressed', 'true');
      chip.setAttribute('aria-label', `${label.en} ${label.zh}`);
      chip.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); chip.click(); }
      });
      lastInsertedEl.insertAdjacentElement('afterend', chip);
      lastInsertedEl = chip;
      mapSubchipCtrls.push(createStaticChipCtrl(chip));
      subchipMap[label.key] = chip;
    });
    // subchip 是 page-init 後才動態建 → 這裡自行填後台文字（main-modular 的 applyUiLabels 早跑、抓不到）
    loadUiLabels().then(m => applyUiLabels(m, alumniRow.parentElement || document));

    // 點擊 subchip：語意同主 filter btn 的 library 年份模型（user 08-27）——
    // 兩顆全開＝未篩選 → 點一顆＝聚焦（另一顆 inactive）；點另一顆＝累加（兩顆版湊滿即全開）。
    // 唯一 active 再點同顆＝兩顆全關 → alumni btn 一起 deactivate（user 2026-10-01，取代 08-27「回全開」）。
    // 單顆翻轉 → setSubchipVisibility 只淡出/淡入該 subgroup，不動 ring 方向 / orbit 位置（user 指定單顆不套
    // alumni inactive flow）；全關才走主 filter 取消 alumni 的同一條路（apply）。
    Object.entries(subchipMap).forEach(([key, chip]) => {
      if (!chip) return;
      bindNavBtnHover(chip);   // hover 隨機三原色（user 2026-09-29，同主 filter btn；CSS 在 atlas.css subchip 段，只 inactive 上色）
      // inactive hover 抽新角、離開保持；active 不轉（全站 nav btn 規則 user 2026-09-29）
      chip.addEventListener('mouseenter', () => {
        if (!chip.classList.contains('subchip-inactive') || viewMorphing) return;
        chip.style.transform = `rotate(${randomSpinAngle(inlineRotDeg(chip))}deg)`;
      });
      chip.addEventListener('click', () => {
        delete chip.dataset.navHover;   // 同主 filter btn：點擊後不繼承 hover 色、立刻顯示新狀態
        if (viewMorphing) return;   // 同 filter btn：morph 期間 anchor opacity 歸時間軸管
        const other = key === 'host' ? 'employ' : 'host';
        if (subchipActive[key] && !subchipActive[other]) {
          // 兩顆全關＝alumni btn deactivate：走主 filter 取消 alumni 的路（apply(true)＝淡出 alumni chip＋ring/國家 gate＋
          //   收 career/subchip）。alumni 是唯一選取時取消後為空 → 同主 filter「唯一 active 再點」回全開，
          //   alumni 回選＝兩顆 subchip 重設全開（同主 filter btn 重選 alumni 的 reset）
          subchipActive[key] = false;
          selected.delete('alumni');
          if (!selected.size) btns.forEach(bb => bb.dataset.filter && selected.add(bb.dataset.filter));
          if (selected.has('alumni')) { subchipActive.host = true; subchipActive.employ = true; }
          Object.entries(subchipMap).forEach(([kk, c]) => {
            if (!c) return;
            c.classList.toggle('subchip-inactive', !subchipActive[kk]);
            c.setAttribute('aria-pressed', String(subchipActive[kk]));
          });
          apply(true);
          return;
        }
        const changed = (subchipActive.host && subchipActive.employ) ? other   // 全開 → 聚焦：關另一顆
          : key;                                                               // 另一顆 active → 累加開自己
        subchipActive[changed] = !subchipActive[changed];
        Object.entries(subchipMap).forEach(([kk, c]) => {
          if (!c) return;
          c.classList.toggle('subchip-inactive', !subchipActive[kk]);
          c.setAttribute('aria-pressed', String(subchipActive[kk])); // 無障礙：報讀 toggle 狀態
        });
        setSubchipVisibility(changed, subchipActive[changed]);
        syncGateByFilter();   // 主持關掉／開回＝國家底下的 item 全放／全收（user 2026-11-18）；放在 setSubchipVisibility 後＝它先照舊狀態算
        // employment 開關會影響國家節點 gate（employment/partners 皆 inactive → D 藏起）——
        // 此路徑不跑 applyMapFilter，gate 要在這裡補（user 2026-07-16）
        if (changed === 'employ') applyCountriesGate(true);
      });
    });
  }

  // ── B(host)橢圓 chip hero clip-reveal helper（隨機四方向）───────────────────
  // B 環 chip 的 _span.style.translate 通道空著（tickFloat Phase 2 跳過 B 的 wobble、軌道在 _anchor、
  // 傾斜是靜態 style.rotate）→ 可疊 translate；translate 個別屬性在 rotate 之前套用＝與 clip-path 同在
  // 本地座標系，直接沿方向位移即沿各自旋轉軸乾淨滑出、免旋轉位移向量。四方向：hidden clip inset 同側
  // ＋translate 沿該側（left 藏左邊/right 藏右邊/top 藏上/bottom 藏下）。function 宣告 → hoist 到進場用。
  /** @param {HTMLElement} span @param {'left'|'right'|'top'|'bottom'} dir */
  function bChipHidden(span, dir) {
    // 手機圓點星雲的 chip 自己掛個別屬性 scale（atlas.css .atlas-dot-mode）：clip 在本地座標、translate 在父層座標
    // → 位移要照縮後的可見大小，遮罩邊才釘得住。桌面沒掛 scale（'none'）＝1
    const sc = parseFloat(getComputedStyle(span).scale) || 1;
    const w = (span.offsetWidth || 0) * sc, h = (span.offsetHeight || 0) * sc;
    if (dir === 'right')  return { clip: 'inset(0% 100% 0% 0%)', tx: w,  ty: 0 };
    if (dir === 'top')    return { clip: 'inset(100% 0% 0% 0%)', tx: 0,  ty: -h };
    if (dir === 'bottom') return { clip: 'inset(0% 0% 100% 0%)', tx: 0,  ty: h };
    return { clip: 'inset(0% 0% 0% 100%)', tx: -w, ty: 0 };   // left
  }
  function randomBDir() { return /** @type {'left'|'right'|'top'|'bottom'} */ ((['left', 'right', 'top', 'bottom'])[Math.floor(Math.random() * 4)]); }
  // 建 B chip 的 clip-reveal tween（show: hidden→visible / hide: visible→hidden）。
  // ⚠️ translate 用 onUpdate + this.ratio（已含 ease）每幀直寫 style：GSAP 對 individual `translate`
  //    屬性在這類 tween 只跑 clip 不跑 translate（實測、查不出根因）→ 直寫繞開、且跟 clip 完美同步。
  //    起點的 clip+translate 同步 set（timeline 場景＝呼叫當下即 t=0 藏好）。overwrite 給快速連點。
  // opts.tl 有給就 add 進 timeline 的 position；否則獨立 gsap.to（吃 opts.delay）。
  /** @param {HTMLElement} span @param {'left'|'right'|'top'|'bottom'} dir @param {'show'|'hide'} mode */
  function bChipRevealTween(span, dir, mode, opts) {
    const { clip, tx, ty } = bChipHidden(span, dir);
    const VIS = 'inset(0% 0% 0% 0%)';
    const showing = mode === 'show';
    gsap.set(span, { clipPath: showing ? clip : VIS });
    span.style.translate = showing ? `${tx.toFixed(2)}px ${ty.toFixed(2)}px` : '0px 0px';
    const vars = {
      clipPath: showing ? VIS : clip,
      duration: opts.duration, ease: opts.ease || EASE.enterSoft,
      overwrite: opts.overwrite !== false,   // false＝與同 target 其他 tween（如 morph 靠攏位移）並行
      onUpdate: function () {
        const k = showing ? (1 - this.ratio) : this.ratio;
        span.style.translate = `${(tx * k).toFixed(2)}px ${(ty * k).toFixed(2)}px`;
      },
      onComplete: () => { span.style.clipPath = ''; span.style.translate = ''; if (opts.onComplete) opts.onComplete(); },
    };
    if (opts.tl) return opts.tl.to(span, vars, opts.position);
    vars.delay = opts.delay || 0;
    return gsap.to(span, vars);
  }

  // 淡出/淡入該 subgroup 的 alumni chip（同主 filter，fadeFilterItem），不動 ring 方向（避免 user 看到方向反轉）
  // 也不動 career / subchip 容器（alumni 整體仍 active）；alumni 全 deactivate 路徑走 applyMapFilter 含 flipRingDir 是另回事
  // host = B 環 co-* chips；employ = C floating em-* chips（兩種類型都 _listSubGroup 標記，filter by group）
  /** @param {string} key @param {boolean} visible */
  function setSubchipVisibility(key, visible) {
    const targets = items.filter(it =>
      it._listSubGroup === key &&
      (String(it.id).split('-')[0] === 'co' || String(it.id).split('-')[0] === 'em') &&
      it._anchor
    );
    if (targets.length === 0) return;

    // em 是國家底下的 item：subchip 開回來也只出「國家正被點開」的那些（gateHidden），其餘照舊藏著、不白跑淡出
    if (typeof gsap === 'undefined') {
      targets.forEach(item => {
        item._anchor.classList.toggle('atlas-filtered-out', !visible || gateHidden(item));
        (itemLines.get(item.id) || []).forEach(syncLineDisplay);
      });
      return;
    }
    const show = [], hide = [];
    targets.forEach(item => {
      const want = visible && !gateHidden(item);
      if (!want && item._anchor.classList.contains('atlas-filtered-out')) return;
      (want ? show : hide).push(item);
    });
    // host（B）＝clip-reveal、employ（C＝國家底下的 item）歸閘門＝名字在盒內 clip-reveal（同點國家；user 2026-11-18，原本是淡）
    const byGate = (/** @type {any} */ it) => it._gated && !gateOpenAll;
    filterItemsVis(show.filter(it => !byGate(it)), true);
    filterItemsVis(hide.filter(it => !byGate(it)), false);
    gateShow(show.filter(byGate), true);
    gateHide(hide.filter(byGate));
  }

  // ── List view career chip 由 renderList 動態建立、destroy 由 cleanup / renderList 自己管 ──
  /** @type {ReturnType<typeof createCareerController> | null} */
  let listCareerCtrl = null;
  // 手機 list 的職業 chip：只在系友分頁顯示。手機原本沒有任何一條路呼叫 show（只有桌面 morphToList 會開）
  // ＝chip 一直收著（user 2026-11-05「直式手機好像少了那個職業 chip」）。切分頁／切 view 都過這裡。
  // 位置在 CSS：直向＝分類 tab 上方靠左、橫向／iPad＝tab 下方（11-17 從 tab 旁邊拿下來），都是 fixed、清單從底下捲過
  function syncMobileListCareer(delay = 0) {
    if (!isMobileAtlas || !listCareerCtrl) return;
    if (currentView === 'list' && selected.has('alumni')) listCareerCtrl.show({ delay });
    else listCareerCtrl.hide();
  }

  // Map view 專用 wrapper — 同步 alumni btn 的 inline rotation（pivot 由 CSS transform-origin 控制）
  // companyRingEllipse 跟著 chips 一起 show/hide：alumni inactive 時整個企業環視覺消失（chips + ellipse 一起）
  /** @param {{ stagger?: number }} [opts] */
  function showCareer(opts) {
    if (!mapCareerCtrl || !careerEl) return;
    const stagger = (opts && opts.stagger) || 0;
    // career chip 在 alumni 右側並排（gap:0 緊貼），rotation 跟 alumni inner 同角度；alumni 繞自己中心轉（全站旋轉繞中心，
    // user 2026-09-29）→ career 的 pivot 設在「alumni 中心」（career 本地座標）＝兩塊當一體剛性旋轉、接縫不脫節。
    // alumniBtn 與 careerEl 同 offsetParent(#atlas-filter)、inner 的 offsetParent＝btn；offset 不受 transform 影響
    if (alumniBtn) {
      const inner = /** @type {HTMLElement | null} */ (alumniBtn.querySelector('.anchor-nav-inner'));
      careerEl.style.transform = inner && inner.style.transform ? inner.style.transform : '';
      if (inner) {
        const ox = alumniBtn.offsetLeft + inner.offsetLeft + inner.offsetWidth / 2 - careerEl.offsetLeft;
        const oy = alumniBtn.offsetTop + inner.offsetTop + inner.offsetHeight / 2 - careerEl.offsetTop;
        careerEl.style.transformOrigin = `${ox}px ${oy}px`;
      }
    }
    // 進場順序 career → host → employ（依 mapSubchipCtrls 順序），每個用 stagger 秒間隔
    mapCareerCtrl.show();
    mapSubchipCtrls.forEach((c, i) => c.show({ delay: (i + 1) * stagger }));
    animateRingEllipse(true);
  }
  /** @param {{ stagger?: number }} [opts] */
  function hideCareer(opts) {
    const stagger = (opts && opts.stagger) || 0;
    // 退場反向：employ → host（reverse mapSubchipCtrls 順序）
    const reversed = mapSubchipCtrls.slice().reverse();
    reversed.forEach((c, i) => c.hide({ delay: i * stagger }));
    // career 跟 alumni btn 是一體、一起往左收（user 2026-07-16）：stagger>0＝btns 也在退場的流程
    // （switchToList / playMapExit，btns reverse loop 以 i*STAGGER ms 摘 class）→ career 對齊 alumni btn
    // 的起跑時刻（reversed index × STAGGER）；曲線已在 hide() 對齊 btn CSS（0.5s power3.in）。
    // stagger=0（alumni deselect，btn 不退場）→ 維持立即收。
    let careerDelay = reversed.length * stagger;
    let ride = 0;
    if (stagger > 0 && alumniBtn) {
      const idx = [...btns].reverse().indexOf(alumniBtn);
      if (idx >= 0) careerDelay = (idx * STAGGER) / 1000;
      // ride＝alumni inner 的退場位移量（CSS translate: calc(-100% - 24px)）→ career 黏著一起往左
      const inner = /** @type {HTMLElement | null} */ (alumniBtn.querySelector('.anchor-nav-inner'));
      if (inner) ride = inner.offsetWidth + 24;
    }
    if (mapCareerCtrl) mapCareerCtrl.hide({ delay: careerDelay, ride });
    animateRingEllipse(false);
  }

  /** companyRingEllipse 用 dasharray progress 做 path-style point-to-point retract
   *  show: dasharray 從 "0 1"（無 dash 全 gap = 隱形）逐步變 "1 0"（全 dash 無 gap = 完整可見）
   *  hide: 反向 → 視覺上看到 dash 沿 path 一端往另一端收縮，跟 cityLines 同概念
   *  每次呼叫 random dashoffset → 收縮/展開 anchor 點不同，視覺多樣性
   * @param {boolean} visible */
  function animateRingEllipse(visible, dur = DUR.micro) {
    if (!companyRingEllipse) return;
    // 每次 random dashoffset 0-1 決定 dash 沿 path 的起點，視覺上收/展的「端點」每次不同
    const randomOffset = Math.random();
    companyRingEllipse.style.strokeDashoffset = String(randomOffset);
    if (typeof gsap === 'undefined') {
      companyRingEllipse.style.strokeDasharray = visible ? '1 0' : '0 1';
      return;
    }
    const progress = { value: visible ? 0 : 1 };  // 0 = invisible, 1 = visible
    gsap.to(progress, {
      value: visible ? 1 : 0,
      duration: dur,
      ease: visible ? EASE.enterSoft : EASE.exitSoft,
      overwrite: true,
      onUpdate: () => {
        const v = progress.value;
        companyRingEllipse.style.strokeDasharray = `${v} ${1 - v}`;
      },
    });
  }
  function syncCareer() {
    if (selected.has('alumni')) {
      // show 延一幀：showCareer/subchip show 的同步量測（fitWidth Range 量測、offsetHeight/getComputedStyle
      // 多次強制 reflow）跟 applyMapFilter 幾十顆 chip 的 tween 建立擠同一幀會拉出一根長幀（實測 87ms＝
      // user 2026-07-16「subchip 出來時稍微卡頓」）→ 拆成兩幀削尖峰。isConnected 防 rAF 落在離頁 cleanup 後
      // （否則 show 會重建 3s 輪播 interval 漏到下一頁）。
      requestAnimationFrame(() => {
        if (careerEl && careerEl.isConnected && selected.has('alumni')) showCareer();
      });
    } else {
      hideCareer();
    }
  }

  cleanupFns.push(() => {
    if (mapCareerCtrl) mapCareerCtrl.destroy();
    if (listCareerCtrl) listCareerCtrl.destroy();
    mapSubchipCtrls.forEach(c => c.destroy());
  });

  // 星雲 intro zoom 完成後才依序加 .atlas-filter-revealed 觸發 clip-path wipe
  // → 與 switchToMap 一致：主視覺先、UI chrome 後，避免並行搶注意力
  // CSS 已設 clip-path: inset(0 100% 0 0) 初始隱藏，避免 init await 期間閃現
  // 順序：faculty → alumni → partners（100ms 階梯），全部 btn transition 完成後 + 0.3s 延遲
  // 才接 alumni subchips（career → host → employ 100ms 階梯，全部左→右 reveal）
  const STAGGER = 100;
  const BTN_REVEAL_DURATION = 500;  // .atlas-filter-btn CSS transition clip-path 0.5s
  const SUBCHIP_GAP = 100;          // user 指定 btn 全部現完之後 + 0.1s 才接 subchip
  const SUBCHIP_STAGGER = 0.1;      // career / host / employ 之間 0.1s 階梯（秒，gsap delay 用）
  const revealTimers = /** @type {number[]} */ ([]);
  function drainRevealTimers() {
    revealTimers.forEach(t => clearTimeout(t));
    revealTimers.length = 0;
  }
  // 切換鈕進退場＝clip-reveal（user 2026-10-19；沿用本鈕待機版＋左下頁卡時序：進 MOTION.MIN＋EASE.enter／退 DUR.base＋EASE.exit）：
  // 整顆膠囊＝一個遮罩（含 hover 角）、兩格 inner 一整塊隨機方向滑入/滑出（每次重抽；user 10-20 不分格）。.atlas-layout-revealed＝狀態旗標＋點擊 gate（已在該態＝no-op）。
  // 出生藏態在 CSS（transform 110%）→ 不 clearProps；x/y 0 蓋掉 GSAP 從 CSS 解析到的 px 位移
  const layoutInner = /** @type {HTMLElement|null} */ (layoutBtn?.querySelector('.atlas-layout-inner') ?? null);
  function showLayoutBtn() {
    if (!layoutBtn || !layoutInner || layoutBtn.classList.contains('atlas-layout-revealed')) return;
    layoutBtn.classList.add('atlas-layout-revealed');
    if (layoutBtn.dataset.earlyIn) { delete layoutBtn.dataset.earlyIn; return; }   // 直式已在 init 開頭跟提示同拍進場，這裡只開可點
    // 進場帶新的隨機角（user 2026-10-27；每次進場重抽）：藏著時直接設、不走 CSS rotate transition（否則遮罩邊滑入邊轉）
    layoutBtn.style.transition = 'none';
    layoutBtn.style.rotate = `${randomSpinAngle(parseFloat(layoutBtn.style.rotate) || 0)}deg`;
    void layoutBtn.offsetWidth;
    layoutBtn.style.transition = '';
    if (typeof gsap === 'undefined') { layoutInner.style.transform = 'none'; return; }
    gsap.fromTo(layoutInner, { ...revealHidden(), x: 0, y: 0 },
      { xPercent: 0, yPercent: 0, duration: MOTION.MIN, ease: EASE.enter, overwrite: true });
  }
  function hideLayoutBtn() {
    if (!layoutBtn || !layoutInner || !layoutBtn.classList.contains('atlas-layout-revealed')) return;
    layoutBtn.classList.remove('atlas-layout-revealed');
    // init 開頭的 WAAPI 進場還在跑＝凍在當下位置交給 GSAP（同 freezeHintEnter）
    layoutInner.getAnimations().forEach(a => { if (typeof gsap !== 'undefined') gsap.set(layoutInner, { clearProps: 'transform' }); a.commitStyles(); a.cancel(); });
    if (typeof gsap !== 'undefined') gsap.to(layoutInner, { ...revealHidden(), duration: DUR.base, ease: EASE.exit, overwrite: true });
  }
  const revealFilters = () => {
    drainRevealTimers();
    if (gateModeBtn) setModeBtnEnabled(true); // 渲染＋intro 完成 → 解鎖 header mode btn
    // layoutBtn 跟第一個 filter btn (faculty) 同時 reveal（無 stagger delay）
    showLayoutBtn();
    btns.forEach((btn, i) => {
      const t = setTimeout(() => {
        if (btn.isConnected) btn.classList.add('atlas-filter-revealed');
      }, i * STAGGER);
      revealTimers.push(t);
    });
    // 最後一個 btn 結束時間（start + transition duration）+ 0.3s delay → 才開始 alumni subchips
    const subchipStart = (btns.length - 1) * STAGGER + BTN_REVEAL_DURATION + SUBCHIP_GAP;
    const syncT = /** @type {any} */ (setTimeout(() => {
      if (selected.has('alumni')) showCareer({ stagger: SUBCHIP_STAGGER });
    }, subchipStart));
    revealTimers.push(syncT);
  };
  // Race fix：gsap tween.kill() 會立刻 resolve .then() promise → revealFilters 在 cleanup 之後跑，
  // push 進 revealTimers 的新 setTimeout 不在已 drain 的 cleanup 清單，syncCareer setTimeout 無 isConnected 守衛
  // 會對 stale DOM 跑。destroyed flag 在 cleanup 時翻 true，revealFilters 走 .then() 路徑前先檢查。
  let destroyed = false;
  if (introTween) {
    // GSAP tween .then() = onComplete promise；intro 已完成則 resolve 立刻 fire
    introTween.then(() => { if (!destroyed) revealFilters(); });
  } else {
    revealFilters();
  }
  cleanupFns.push(() => {
    destroyed = true;
    revealTimers.forEach(t => clearTimeout(t));
  });

  let currentView = 'map';

  // ── atlas 頁待機（user 2026-10-01）：不蓋紙、星雲本身就是待機畫面 ──
  // 非待機元素各走自己的離頁/進場同款 clip-reveal：篩選鈕＋career/subchip（同 playMapExit / revealFilters）、說明卡（clearDetail）、
  // 切換鈕（hide/showLayoutBtn）；header logo/鈕、左下頁卡、mode3 色盤鈕由 idle-standby.js 收。list view 沒星雲可留 → 回 false 照蓋紙
  if (root === document) {
    pageStandby = {
      enter(instant) {
        if (currentView !== 'map' || viewMorphing || pageExiting) return false;
        // ponytail: 背景分頁不收——GSAP/CSS transition 在隱藏分頁暫停、切回才當面收（違 06-24「切回已是待機」）；要收得另做全套瞬間版
        if (instant) return true;
        clearDetail();
        drainRevealTimers();
        hideCareer({ stagger: SUBCHIP_STAGGER });
        [...btns].reverse().forEach((btn, i) => {
          revealTimers.push(/** @type {any} */ (setTimeout(() => btn.classList.remove('atlas-filter-revealed'), i * STAGGER)));
        });
        hideLayoutBtn();
        return true;
      },
      exit() {
        revealFilters();   // 內含 showLayoutBtn
      },
    };
    cleanupFns.push(() => { pageStandby = null; });
  }

  // 單一節點架構共用索引：span.dataset.itemId ↔ item（換形/撤離/配對都用）
  const itemByIdMap = new Map(items.map(it => [String(it.id), it]));
  // defer 模式（桌面 switchToList 預渲染期間 true）：build() 只建 wrapper 殼＋掛 _atlasItem 配對 ref，
  // 節點留在星雲等 morph 全遮蔽時才 toListForm；翻頁/手機（flag false）維持立即 reparent
  let deferListNodes = false;

  const listView = document.createElement('div');
  listView.id = 'atlas-list-view';
  main.appendChild(listView);

  cleanupFns.push(() => {
    if (filterEl) filterEl.style.display = '';
  });

  function randDeg() {
    // 設定在 ±1度 到 ±3度 之間
    const sign = Math.random() < 0.5 ? -1 : 1;
    return (sign * (1 + Math.random() * 2)).toFixed(1);
  }

  // 翻頁鈕點擊定案的角度（arrow-spin）：切頁 build 會重建新鈕，用這個變數把定案角帶過去（[左, 右]）
  const listNavRot = /** @type {(number|null)[]} */ ([null, null]);
  let listNavReparenting = false;   // build 重造 nav 箭頭鈕時豎旗，壓下 re-parent 補發的假 mouseenter（同 footer tab）

  function getItemCat(item) {
    const prefix = String(item.id).split('-')[0];
    for (const [cat, prefixes] of Object.entries(FILTER_PREFIXES)) {
      if (prefixes.includes(prefix)) return cat;
    }
    return null;
  }

  // list 單列模式（.atlas-list-single）：主持／就職／合作單位的國家改（）接在名稱右邊（user 2026-10-20）；
  // 名稱只有英文＝（TW 台灣）。後綴 span 藏在 marquee inner 裡（marquee 量寬算進去），只在單列模式顯示（atlas.css）。
  // 老師＝本人國家（後台 faculty 頂層「國家」，user 2026-10-21）、always＝list 兩種模式都顯示＋hover 卡名字也接
  /** @param {any} item @returns {{en: string, zh: string, always: boolean} | null} */
  function listCountrySuffix(item) {
    const cat = getItemCat(item);
    const always = cat === 'faculty';
    const code = always ? item._nameCountry : item._countryCode;
    if (!code || (!always && cat !== 'alumni' && cat !== 'partners')) return null;
    // 全站的（國家）表示法以這裡為準、共用 country-names.js countrySuffixPair（user 2026-11-18；中文名同英文＝當沒有，同 mkNameSpan）
    return { ...countrySuffixPair(code, item.textEn, item.textZh), always };
  }
  /** 外層＝遮罩、內層滑動：換形飛行時藏著，落地跟副標同刻揭露（user 2026-10-20）
   * @param {string} text @param {boolean} [always] 不限單列模式（老師） */
  function mkListCc(text, always = false) {
    const s = document.createElement('span');
    s.className = always ? 'atlas-list-cc atlas-list-cc-always' : 'atlas-list-cc';
    const inner = document.createElement('span');
    inner.textContent = text;
    s.appendChild(inner);
    return s;
  }

  // 分頁狀態（跨 page switch 保持，切回 map 不重置）
  // alumni 拆成 host (主持) / employ (就職) 兩列，配合 4-col layout
  const listGrouped = /** @type {Record<string, object[]>} */ ({ faculty: [], host: [], employ: [], partners: [] });
  const listPageState = /** @type {Record<string, number>} */ ({ faculty: 0, host: 0, employ: 0, partners: 0 });

  // 副標 12px line-height 1.3 → 每行 ~15.6px；name 14.4px × 1.3 → 每行 ~18.7px
  // faculty/employ/host: name + 1 sub ≈ 84；partners: name + 2 subs ≈ 120
  // ITEM_H_PER_CAT 為「預估值」初始 layout 用；renderListPage 跑完會 post-measure 實測 + 更新此表
  const ITEM_H_PER_CAT = /** @type {Record<string, number>} */ ({
    faculty: 84,
    host: 84,
    employ: 84,
    partners: 120,
    // 單列模式（名稱＋說明並排、國家併進名稱）＝每筆只剩名稱兩行高；ghost 實測會往上修
    'faculty:1': 56,
    'host:1': 56,
    'employ:1': 56,
    'partners:1': 56,
  });
  // 真桌面一律單列模式（每欄一個子欄、每筆一列；user 2026-11-16：原本 list 寬 ≥1440 會拆成每欄兩子欄，拿掉）；手機恆 false
  const listSingle = !isMobileAtlas;
  /** @param {string} cat */
  const itemHKey = (cat) => (listSingle ? `${cat}:1` : cat);

  // 進場 section delay：faculty / alumni(host+employ) / partners = 0 / 0.08 / 0.16（alumni 內 host+employ
  // 同 delay → 3 區塊視覺同時進場）。switchToList 首次進場與 pre-measure 重渲染重播進場（playColEnterAnim）共用。
  const SECTION_DELAY = /** @type {Record<string, number>} */ ({
    faculty: 0,
    host: 0.08,
    employ: 0.08,
    partners: 0.16,
  });

  // chevron y 由 list view 底（CSS bottom）決定 → 三欄 chevrons 永遠在同 y（不因 list 高度漂移）
  //   per-col rowsPerCol + gap 自由變化（item 矮 cat → gap 大、item 高 cat → gap 小或 row 少）
  //   item 多的 col 可能塞滿（chevron 緊貼最後 item），item 少的 col gap 拉開
  // 手機 list＝往下捲（user 2026-11-17；取代分頁＋翻頁鈕）：顯示中的分類整份建出來、#atlas-list-view 自己捲
  // （atlas.css .atlas-list-scroll），列距／一列幾筆都在 CSS。桌面照舊分頁
  const listScrolls = isMobileAtlas;
  if (listScrolls) listView.classList.add('atlas-list-scroll');
  const LIST_BATCH = 30;   // 手機一次建幾筆（2、3 的倍數＝一列兩筆／三筆都剛好整列；直向 30 筆 ≈ 兩屏多，不會一進來就連建兩批）
  cleanupFns.push(() => listView.querySelectorAll('.atlas-list-col').forEach(c => /** @type {any} */ (c)._listMore?.disconnect()));

  // 桌面「標題→第一列」與「最後一列→箭頭」留白等寬（user 2026-10-26「加總分一半」）：slot 高 ITEM_H 兼列距、常比內容實高大，
  // 多出的 slack（含 .atlas-list-item padding-bottom 10 的隱形底）全落在最後一列底 → 整欄往下推 slack/2（--list-top-pad，
  // items padding-top；host/employ 連第一列標題卡一起推＝CSS 吃同一個 var）。ghost 量到實高才有值、之前 0
  const ITEM_CONTENT_H = /** @type {Record<string, number>} */ ({});
  const ITEM_PAD_BOTTOM = 10;   // atlas.css .atlas-list-item padding-bottom
  // 桌面欄標題帶高（Alumni 欄頭＝四欄同高；renderList syncAlumniColW 用 body 上的畫面外複本量）：
  // ⚠️ 不能現場 offsetHeight——pre-render 時 list 還 display:none 會量到 0
  let listHeadH = 0;
  /** @param {HTMLElement} col @param {string} cat */
  function applyListTopPad(col, cat) {
    const key = itemHKey(cat);
    const content = ITEM_CONTENT_H[key];
    const pad = (!isMobileAtlas && content) ? Math.max(0, ((ITEM_H_PER_CAT[key] || 0) - content + ITEM_PAD_BOTTOM) / 2) : 0;
    col.style.setProperty('--list-top-pad', `${pad}px`);
    // 主持／就職卡＝該欄第一列：卡頂改吃教師欄的推量＝跟教師第一列同一條水平線（各欄推量差 ~1px；user 2026-10-27）
    if (cat === 'faculty') listView.style.setProperty('--list-row1-pad', `${pad}px`);
  }

  // 直向手機 alumni 分頁＝host/employ 左右並排（user 2026-10-29），其餘分類每筆一列（左名稱、右副標，atlas.css 直式段）
  // 手機往下捲：整份都在 DOM → 進退場只播畫面內的列（畫面外的本來就在定位／跟著整欄被換掉）；欄標題一律留著
  /** @param {HTMLElement[]} lines */
  function linesInView(lines) {
    if (!listScrolls) return lines;
    const box = listView.getBoundingClientRect();
    const seen = new Map();
    return lines.filter(l => {
      const w = l.closest('.atlas-list-item-wrapper');
      if (!w) return true;
      if (!seen.has(w)) { const r = w.getBoundingClientRect(); seen.set(w, r.height > 0 && r.bottom > box.top && r.top < box.bottom); }
      return seen.get(w);
    });
  }

  /** @param {string} cat */
  function calcListPageSize(cat) {
    // 手機往下捲：一頁＝整個分類
    if (listScrolls) return { rowsPerCol: Math.max(1, (listGrouped[cat] || []).length), gap: 0, itemH: 0 };
    const headerH = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--header-height').trim()) || 80;
    // 標題區佔用：欄標 chip 高 + col gap (16) + rotation 餘量 (5)；還沒量到欄頭高＝退回 52。
    // 桌面主欄標 10-26 改 map chip 同款兩行（~55）→ 量 Alumni 欄頭實高（四欄的標題帶同高：faculty/partners 兩行 chip、host 欄頭、employ 吃 --alumni-head-h）
    const TITLEBLOCK_H = listHeadH ? listHeadH + 16 + 5 : 52;
    // chevron 底線 = list view 底＝左下元素頂再往上 16（CSS：<1200 layout 鈕頂；≥1200 當前頁卡頂——鈕排卡右邊、
    //   卡比鈕高）。讀 computed 值：首次 render 時 list 還 display:none、量不到 rect
    const listViewEl = document.getElementById('atlas-list-view');
    const listCs = listViewEl ? getComputedStyle(listViewEl) : null;
    const chevronBottomY = window.innerHeight - ((listCs && parseFloat(listCs.bottom)) || 96);
    // items 容器頂 = list view 頂（CSS：header+64；≥1200＝--nav-line）+ TITLEBLOCK_H；底 = chevronBottomY
    // chevron 跨整欄、貼欄底 → 從 items 區再扣一條 CHEVRON_BAND，items 在其上整片均分、最後一個落在 chevron 上緣
    // （user 2026-06-25；之前 chevron 佔 1 整列 slot 害 items 上面擠、底部空一大塊）。
    const CHEVRON_BAND = 56;   // list↔分頁鈕/欄底標題 gap sm→md（user 09-01；+8 讓最後一列與底部 bar 多留呼吸）
    const listTop = (listCs && parseFloat(listCs.top)) || headerH + 64;
    const containerH = chevronBottomY - listTop - TITLEBLOCK_H - CHEVRON_BAND;
    const itemH = ITEM_H_PER_CAT[itemHKey(cat)] || 84;
    // 主持／就職標題卡佔第一列（user 2026-10-26；CSS titleblock min-height=--list-item-h）：slot 數、列高、間距跟別欄同一套算，items 少排一列
    const reserved = (cat === 'host' || cat === 'employ') ? 1 : 0;
    // 下限 1（原 3）：矮螢幕硬塞 3 列會擠出欄底、壓到切換鈕（user 2026-10-20）
    const slots = Math.max(1 + reserved, Math.floor(containerH / itemH));
    const leftover = Math.max(0, containerH - (slots * itemH));
    const gap = slots > 1 ? leftover / (slots - 1) : 0;
    return { rowsPerCol: slots - reserved, gap, itemH };
  }

  // ── 單一節點換形（2026-08-25 單一節點遮罩架構）──────────────────────
  // 同一個 item._span 在 map chip ↔ list row 之間 reparent＋toggle class。
  // 名行 list class 動態掛（靜態掛會讓 .atlas-list-name-en 的 nowrap 吃到 chip 折行）；
  // 副標區 class 靜態掛（chip 形態 display:none 無害）。
  /** map chip → list row（呼叫端負責在「全遮蔽」或不可見時機呼叫）
   * @param {any} item @param {HTMLElement} slotEl 目標 .atlas-list-item-wrapper @param {string} cat list 欄位 */
  function toListForm(item, slotEl, cat) {
    const n = /** @type {HTMLElement} */ (item._span);
    // 暫存 wobble inline（回程落點與復原用；凍結相位下值恆定）
    item._savedTranslate = n.style.translate;
    item._savedRotate = n.style.rotate;
    n.style.translate = '';
    n.style.rotate = '';
    n.style.clipPath = '';   // 手機 map 出場的 clip 殘值（「殘留由回程進場重設」的舊約定不再成立）
    if (typeof gsap !== 'undefined') gsap.killTweensOf(n);   // 殺 span 級 clip/filter tween 防跨形態亂寫
    n.classList.remove('atlas-flying');            // 直飛被中斷的殘留（class / 字色 var / FLIP transform）
    n.style.removeProperty('--atlas-fly-c');
    n.style.transform = '';
    n.classList.add('atlas-as-list', 'atlas-list-item');
    n.dataset.category = cat;   // host 名稱 min-height 置中等規則吃 [data-category]
    item._nameLine.classList.add('atlas-list-line-clip');
    item._nameBlock.classList.add('atlas-list-item-name');
    if (item._enEl) item._enEl.classList.add('atlas-list-name-en');
    if (item._zhEl) item._zhEl.classList.add('atlas-list-name-zh');
    item._asList = true;   // tickFloat wobble gate 讀
    slotEl.appendChild(n);
  }
  /** marquee 狀態全歸零：殺 tween、剝 dual-copy、清 translateX/animation/is-overflow。
   *  ⚠️ 必須在「遮罩量測之前」跑（dual-copy 讓 inner 寬度翻倍 → 遮罩/內容盒全被灌爆）
   * @param {any} item */
  function resetMarqueeState(item) {
    const n = /** @type {HTMLElement} */ (item._span);
    n.querySelectorAll('.atlas-marquee-inner').forEach(inner => {
      const el = /** @type {HTMLElement} */ (inner);
      if (typeof gsap !== 'undefined') gsap.killTweensOf(el);
      const first = el.firstElementChild;
      if (el.children.length === 2 && first && first.classList.contains('marquee-copy')) {
        el.innerHTML = first.innerHTML;   // 剝 dual-copy 還原單份
      }
      el.style.transform = '';
      el.style.animation = '';
    });
    n.querySelectorAll('.is-overflow').forEach(el => {
      el.classList.remove('is-overflow');
      /** @type {HTMLElement} */ (el).style.removeProperty('--marquee-distance');
    });
  }
  /** list row → map chip：殺 marquee/行級殘留歸零（殘值會歪 chip 折行與遮罩量測）
   * @param {any} item */
  function toChipForm(item) {
    const n = /** @type {HTMLElement} */ (item._span);
    resetMarqueeState(item);
    if (typeof gsap !== 'undefined') gsap.killTweensOf(n);   // 直飛 FLIP tween 可能還掛在 span 上
    n.classList.remove('atlas-flying');
    n.style.removeProperty('--atlas-fly-c');
    n.style.transform = '';   // FLIP 殘值；A/C chip 置中回 CSS translateY(-50%)（D 不走此函式、inline rotate 不受影響）
    // 行級進退場殘留清理：翻頁/切換的 yPercent tween 可能還掛在行上（gsap 跨 tween 不 overwrite，
    // 殘留 translateY 會讓 chip 文字位移）→ 殺 tween + 清 inline transform
    n.querySelectorAll('.atlas-item-nameblock, .atlas-list-item-label, .atlas-list-cc > span').forEach(el => {
      if (typeof gsap !== 'undefined') gsap.killTweensOf(el);
      /** @type {HTMLElement} */ (el).style.transform = '';
    });
    n.classList.remove('atlas-as-list', 'atlas-list-item');
    item._nameLine.classList.remove('atlas-list-line-clip');
    item._nameBlock.classList.remove('atlas-list-item-name');
    if (item._enEl) item._enEl.classList.remove('atlas-list-name-en');
    if (item._zhEl) item._zhEl.classList.remove('atlas-list-name-zh');
    // wobble 還原：時鐘解凍中（floatThawEarly 已推進相位）＝寫「當下相位」而非凍結快照，讓 flipFlyNode
    // 起飛補回的值＝下一幀 tickFloat 會寫的值＝零殘跳；凍結時（floatRunning false）快照即當下值走 else。
    // B 走 else（Phase 2 不 wobble B、rotate 靜態＝快照永不過時）。
    if (floatRunning && item._float && item.category !== 'B') {
      floatWobble(item, performance.now() / 1000 - floatStart);
    } else {
      if (item._savedTranslate) n.style.translate = item._savedTranslate;
      if (item._savedRotate) n.style.rotate = item._savedRotate;
    }
    // 正向起飛時 inline bg 被換成 transparent（ghost 色塊接手，B host）→ 回 chip 形態還原本色
    // （A/C 的 inline color 本來就是 item.color，重設無感）
    if (item.category === 'B' && item.bgColor) n.style.backgroundColor = item.bgColor;
    n.style.color = item.color;
    item._asList = false;
    item._anchor.appendChild(n);
  }
  /** 把某容器內所有 list 形態節點撤回星雲 anchor（renderList/renderListPage 清 DOM 前必呼叫，
   * 否則 innerHTML='' 會把單一節點一起炸掉）
   * @param {HTMLElement} container */
  function evacuateListNodes(container) {
    container.querySelectorAll('.atlas-name.atlas-as-list').forEach(n => {
      const item = itemByIdMap.get(/** @type {HTMLElement} */ (n).dataset.itemId || '');
      if (item) toChipForm(item);
    });
  }

  /** @param {any} item @param {string} cat @returns {HTMLElement} */
  function buildListItemEl(item, cat) {
    // 外層 wrapper：min-height 撐 row slot；內部每行包 .atlas-list-line-clip 各自獨立 yPercent reveal
    const wrapper = document.createElement('div');
    wrapper.className = 'atlas-list-item-wrapper';

    const el = document.createElement('div');
    el.className = 'atlas-list-item';
    el.dataset.category = cat;
    el.dataset.itemId = String(item.id);   // view morph 配對：list item ↔ item._span（星雲 chip）

    // line-clip helper：每行（title / 副標）獨立 overflow:hidden 遮罩 → 進場 title 先、副標後
    /** @param {HTMLElement} child */
    function appendLine(child) {
      const clip = document.createElement('div');
      clip.className = 'atlas-list-line-clip';
      clip.appendChild(child);
      el.appendChild(clip);
    }

    const nameEl = document.createElement('div');
    nameEl.className = 'atlas-list-item-name';
    const cc = listCountrySuffix(item);   // 同星雲節點：單列模式的（國家）後綴（量高要一致）
    // 主標 en/zh 各一行；用 .atlas-marquee-inner 包文字便於 overflow 時 marquee
    if (item.textEn) {
      const en = document.createElement('span');
      en.className = 'atlas-list-name-en';
      const enInner = document.createElement('span');
      enInner.className = 'atlas-marquee-inner';
      enInner.textContent = item.textEn;
      if (cc) enInner.appendChild(mkListCc(cc.en, cc.always));
      en.appendChild(enInner);
      nameEl.appendChild(en);
    }
    if (item.textZh && item.textZh !== item.textEn) {
      const zh = document.createElement('span');
      zh.className = 'atlas-list-name-zh';
      const zhInner = document.createElement('span');
      zhInner.className = 'atlas-marquee-inner';
      zhInner.textContent = item.textZh;
      if (cc) zhInner.appendChild(mkListCc(cc.zh, cc.always));
      zh.appendChild(zhInner);
      nameEl.appendChild(zh);
    }
    appendLine(nameEl);

    // 副標 helper：英上中下，各一行（每個副標自成一條 line-clip → 獨立 reveal）
    /** @param {string|undefined} en @param {string|undefined} zh @param {boolean} [isCountry] */
    function appendSub(en, zh, isCountry = false) {
      if (!en && !zh) return;
      const sub = document.createElement('div');
      sub.className = 'atlas-list-item-label';
      // 副標 en/zh 各一行，用 .atlas-marquee-inner 包文字 → 過長截斷、hover marquee（同主標）
      const addLabel = (cls, text) => {
        const label = document.createElement('span');
        label.className = cls;
        const inner = document.createElement('span');
        inner.className = 'atlas-marquee-inner';
        inner.textContent = text;
        label.appendChild(inner);
        sub.appendChild(label);
      };
      if (en) addLabel('atlas-list-item-label-en', en);
      if (zh) addLabel('atlas-list-item-label-zh', zh);
      appendLine(sub);
      if (isCountry) /** @type {HTMLElement} */ (el.lastElementChild).classList.add('atlas-sub-country');
    }

    if (cat === 'faculty' || cat === 'employ' || cat === 'host') {
      // faculty: 職稱(＋國家)；employ/host: 國家
      appendSub(item._listSubEn, item._listSubZh, cat !== 'faculty');
    } else if (cat === 'partners') {
      // 先國家、後類型（user 2026-06-23 對調）
      appendSub(item._listCountryEn, item._listCountryZh, true);
      { const tl = typeLabel(item); appendSub(tl.en, tl.zh); }
    }
    wrapper.appendChild(el);
    return wrapper;
  }

  /** @param {HTMLElement} col @param {string} cat @param {number} page @param {boolean} [skipAnim] */
  function renderListPage(col, cat, page, skipAnim = false) {
    // 切頁過渡期間擋 double-click（exit 期間若再點 chevron 會抓到正在 exit 的 lines 動亂）
    if (col.dataset.transitioning === '1') return;

    const itemsEl = /** @type {HTMLElement} */ (col.querySelector('.atlas-list-col-items'));
    // partners: name + type + country = 3；其餘 (faculty/employ/host): name + 1 sub = 2
    const linesPerItem = cat === 'partners' ? 3 : 2;
    const useAnim = !skipAnim && typeof gsap !== 'undefined';
    // 先抓舊 lines（exit 動畫對象）。skipAnim 時不需要 → 跳過量測
    const existingLines = useAnim
      ? /** @type {HTMLElement[]} */ ([...itemsEl.querySelectorAll('.atlas-list-line-clip > *')])
      : [];

    const sizeInfo = calcListPageSize(cat);
    const rowsPerCol = sizeInfo.rowsPerCol;
    // 手機往下捲不設：列距在 CSS、列高自然
    if (!listScrolls) {
      col.style.setProperty('--list-gap', `${sizeInfo.gap}px`);
      // 每格高度透過 CSS var 同步給 .atlas-list-item 與 .atlas-list-nav-item 的 min-height
      // → col2 nav 佔 1 個 slot，與 col1 最後一個 item 底部對齊
      col.style.setProperty('--list-item-h', `${sizeInfo.itemH}px`);
      applyListTopPad(col, cat);
    }

    const allItems = listGrouped[cat];
    // 桌面一頁 rowsPerCol 筆、翻頁鈕跨整欄貼 col-items 底帶；手機往下捲＝rowsPerCol 是整份筆數＝只有一頁
    const itemsPerPage = rowsPerCol;
    const maxPage = Math.max(0, Math.ceil(allItems.length / itemsPerPage) - 1);
    const safePage = Math.min(Math.max(0, page), maxPage);
    listPageState[cat] = safePage;
    const pageItems = /** @type {any[]} */ (allItems).slice(safePage * itemsPerPage, (safePage + 1) * itemsPerPage);

    // 抽出 build 邏輯：清空舊 DOM、塞新 sub-cols、跑 enter 動畫
    // enterDirsHint：exit 階段傳來的「反向」方向陣列，讓新 item 從舊 item 退場的反方向進場
    // chevron 切頁時保持不動（使用者要求：只在 view 切換時動，分頁切換不動）
    /** @param {(number|undefined)[]|null} enterDirsHint */
    function build(enterDirsHint) {
      // 翻頁／重排沿用同一顆 nav 鈕、不重建（user 2026-10-20「hover next 鈕不動會閃一下」）：在游標下重生的新鈕
      // 要等滑鼠動了瀏覽器才判 :hover → 停著不動＝先黑一幀再變回 hover 色。只換子欄，nav 留在 DOM 原地
      let navItem = /** @type {HTMLElement|null} */ (col.querySelector('.atlas-list-nav-item'));
      evacuateListNodes(itemsEl);   // 單一節點：先撤回星雲 anchor，清子欄才不會炸掉節點
      itemsEl.querySelectorAll(':scope > .atlas-list-sub-col').forEach(sc => sc.remove());

      // 一欄一個子欄（手機一列排幾筆交給 CSS grid，atlas.css .atlas-list-scroll；11-17 前橫向 gate 拆三個子欄）。
      // 單一節點：只建 wrapper 殼（slot 幾何），真內容＝星雲節點 reparent 進來換 list 形態
      const sc = document.createElement('div');
      sc.className = 'atlas-list-sub-col';
      /** @param {any[]} batch */
      const addRows = (batch) => batch.map(item => {
        const wrapper = document.createElement('div');
        wrapper.className = 'atlas-list-item-wrapper';
        sc.appendChild(wrapper);
        if (deferListNodes) {
          /** @type {any} */ (wrapper)._atlasItem = item;   // morph 配對 ref（查 live DOM＝rebuild 安全）
          wrapper.dataset.category = cat;
        } else {
          toListForm(item, wrapper, cat);
        }
        return wrapper;
      });
      // 手機往下捲：先建一批、快捲到才續建（下方 sentinel）。整份一次建＝教師 258 筆每排版一趟 ~50ms（桌機），進 list 連排五趟
      addRows(listScrolls ? pageItems.slice(0, LIST_BATCH) : pageItems);

      // 左右箭頭並排（user 2026-11-18；09-01～11-17 是單顆右箭頭循環翻頁）：第一頁左鈕 disable、最後一頁右鈕 disable（只有一頁＝兩顆都 disable）。
      // icon 用 arrow 實心箭頭（非 chevron）。頁碼讀點擊當下的 listPageState（renderListPage 自己夾在 0～maxPage）。手機往下捲沒有翻頁鈕
      const isNewNav = !navItem && !listScrolls;
      if (isNewNav) {
        navItem = document.createElement('div');
        navItem.className = 'atlas-list-nav-item';
        [['left', -1], ['right', 1]].forEach(([dir, step], i) => {
          const btn = document.createElement('button');
          btn.className = 'atlas-list-nav-btn';
          // 隨機微傾斜存成 CSS var；hover/click 隨機角度改由 arrow-spin 接手（user 2026-09-10，取代舊 CSS :hover +8°）
          const navRot = listNavRot[i] ?? parseFloat(randDeg());
          btn.style.setProperty('--nav-rot', `${navRot}deg`);
          btn.innerHTML = `<span class="icon icon-arrow-${dir}"></span>`;
          bindArrowSpin(btn, d => btn.style.setProperty('--nav-rot', `${d}deg`),
            { initial: navRot, onCommit: d => { listNavRot[i] = d; }, ignoreEnter: () => listNavReparenting });
          btn.addEventListener('click', () => renderListPage(col, cat, (listPageState[cat] || 0) + Number(step)));
          /** @type {HTMLElement} */ (navItem).appendChild(btn);
        });
      }
      const navBtns = /** @type {HTMLButtonElement[]} */ (navItem ? [...navItem.querySelectorAll('.atlas-list-nav-btn')] : []);
      if (navBtns.length === 2) { navBtns[0].disabled = safePage <= 0; navBtns[1].disabled = safePage >= maxPage; }

      // nav 在 .atlas-list-col-items（position:relative）→ 跨整欄、貼欄左緣；子欄插在它前面
      itemsEl.insertBefore(sc, navItem && navItem.parentElement === itemsEl ? navItem : null);
      if (isNewNav && navItem) {
        itemsEl.appendChild(navItem);
        // 新鈕（首次建欄）可能就位於游標下：等假 mouseenter 補發過去（次幀）才落旗、才綁 hover 隨機三原色
        listNavReparenting = true;
        requestAnimationFrame(() => requestAnimationFrame(() => { listNavReparenting = false; navBtns.forEach(b => bindNavBtnHover(b)); }));
      }

      // 主標 marquee：DOM 進入 layout 後（次幀）量寬決定是否需要 marquee
      requestAnimationFrame(() => applyListMarquee(itemsEl));

      // 手機續建：哨兵貼在欄底（atlas.css .atlas-list-more，absolute 不佔 grid 格），離畫面底 600px 內就再建一批。
      // 建完重掛 observer＝馬上再判一次（還在範圍內就接著建）
      /** @type {any} */ (col)._listMore?.disconnect();
      itemsEl.querySelector(':scope > .atlas-list-more')?.remove();
      if (listScrolls && !deferListNodes && pageItems.length > LIST_BATCH) {
        const sentinel = document.createElement('div');
        sentinel.className = 'atlas-list-more';
        itemsEl.appendChild(sentinel);
        let next = LIST_BATCH;
        const more = new IntersectionObserver((entries) => {
          if (!entries.some(e => e.isIntersecting)) return;
          const rows = addRows(pageItems.slice(next, next + LIST_BATCH));
          next += LIST_BATCH;
          requestAnimationFrame(() => applyListMarquee(rows));
          more.unobserve(sentinel);
          if (next < pageItems.length) more.observe(sentinel);
          else sentinel.remove();
        }, { root: listView, rootMargin: '0px 0px 600px 0px' });
        more.observe(sentinel);
        /** @type {any} */ (col)._listMore = more;
      }

      // 手機往下捲：換了內容＝回頂。列高靠實際內容＝不用下面的 ghost 預量
      if (listScrolls) listView.scrollTop = 0;

      // Global pre-measure：第一次 render 時把 cat 全 items 渲染 off-screen 量 max actual height
      //   → ITEM_H_PER_CAT[cat] 永遠是該 cat 的「最高 item 真實高度」，不隨頁數變化
      //   → rowsPerCol / gap / chevron pos 跨頁穩定
      //   guard：col.dataset.measured 防 measure→rerender→measure 死循環。只有桌面分頁需要
      if (!listScrolls && !col.dataset.measured) {
        col.dataset.measured = '1';
        requestAnimationFrame(() => {
          const allCatItems = listGrouped[cat] || [];
          if (allCatItems.length === 0) return;
          // ghost sub-col 用真 sub-col 寬度 → wrap 計算精準
          const realSubCol = /** @type {HTMLElement|null} */ (itemsEl.querySelector('.atlas-list-sub-col'));
          if (!realSubCol) return;
          const subColW = realSubCol.getBoundingClientRect().width;
          // 欄還量不到寬（display:none）→ ghost 會每字換行把 ITEM_H 灌爆；清掉 measured flag、下次 render 再測
          if (subColW < 1) { col.dataset.measured = ''; return; }
          const ghost = document.createElement('div');
          ghost.className = 'atlas-list-sub-col';
          ghost.style.position = 'absolute';
          ghost.style.visibility = 'hidden';
          ghost.style.pointerEvents = 'none';
          ghost.style.left = '-99999px';
          ghost.style.top = '0';
          ghost.style.width = `${subColW}px`;
          ghost.style.height = 'auto';
          ghost.style.overflow = 'visible';
          // 關鍵：CSS .atlas-list-item-wrapper { min-height: var(--list-item-h, 84px) }
          //   ghost 沒設此 var → fallback 84px 會把 host 自然高度（~40）灌成 84
          //   → ITEM_H_PER_CAT.host 被測量結果灌爆，每個 item slot 多預留 ~40px 像「副標空位」
          //   設為 0 讓 wrapper 純 content-size，pre-measure 拿到真正自然高度
          ghost.style.setProperty('--list-item-h', '0px');
          // append 到 listView 內部（繼承 grid context + 字體 / line-height）
          listView.appendChild(ghost);
          allCatItems.forEach(item => ghost.appendChild(buildListItemEl(item, cat)));
          let maxH = 0;
          ghost.querySelectorAll('.atlas-list-item').forEach(el => {
            const h = el.getBoundingClientRect().height;
            if (h > maxH) maxH = h;
          });
          listView.removeChild(ghost);
          const pre = ITEM_H_PER_CAT[itemHKey(cat)] || 84;
          if (maxH > pre + 2) ITEM_H_PER_CAT[itemHKey(cat)] = Math.ceil(maxH);
          ITEM_CONTENT_H[itemHKey(cat)] = Math.ceil(maxH);
          applyListTopPad(col, cat);   // 不重渲染也要套（CSS var 直接推）
          if (maxH > pre + 2) {
            renderListPage(col, cat, safePage, true);
            // 此重渲染（ITEM_H 預設不準）會洗掉 switchToList 剛起跑的進場動畫
            // → 對重建後的欄重播同樣的 staggered 進場，否則 faculty 等高 item 欄首次切換時看起來「沒進場」
            // viewMorphing 期間不重播：morph 在此 rAF 之後才量測起飛，行的顯隱全由 morph 排程接管
            if (currentView === 'list' && !viewMorphing) playColEnterAnim(col, cat, SECTION_DELAY[cat] ?? 0);
          }
        });
      }

      if (!useAnim) return;

      // Enter 動畫：title / 副標分別進場（每行 overflow:hidden 遮罩 + yPercent:±100→0）
      // chevron 切頁時不動（使用者要求：只在 view 切換動，分頁切換不動）
      // 方向：若有 hint（從 exit 反向）就用，沒有則 random
      const lines = /** @type {HTMLElement[]} */ ([...itemsEl.querySelectorAll('.atlas-list-line-clip > *')]);
      const numItems = Math.ceil(lines.length / linesPerItem);
      const enterDirs = Array.from({ length: numItems }, (_, idx) => {
        const hint = enterDirsHint && enterDirsHint[idx];
        return (hint === 100 || hint === -100) ? hint : (Math.random() < 0.5 ? 100 : -100);
      });
      // 切頁進場：所有 lines 同時進場（無 stagger）
      gsap.fromTo(lines,
        { yPercent: (/** @type {number} */ i) => enterDirs[Math.floor(i / linesPerItem)] },
        { yPercent: 0, duration: MOTION.MIN, ease: EASE.enter, clearProps: 'transform', overwrite: true }
      );
    }

    // 有舊內容且開啟動畫 → 同時退場 → 完成後 build 新內容並反向進場
    // chevron 不動（lines only）
    if (useAnim && existingLines.length > 0) {
      const oldNumItems = Math.ceil(existingLines.length / linesPerItem);
      const exitDirs = Array.from({ length: oldNumItems }, () => Math.random() < 0.5 ? 100 : -100);
      col.dataset.transitioning = '1';
      gsap.to(existingLines, {
        yPercent: (/** @type {number} */ i) => exitDirs[Math.floor(i / linesPerItem)],
        duration: DUR.medium,
        ease: EASE.exit,
        overwrite: true,
        onComplete: () => {
          // 新 item 進場方向 = 舊退場方向的反向（同 position 對應 ±100 互換）
          build(exitDirs.map(d => -d));
          col.dataset.transitioning = '';
        },
      });
    } else {
      build(null);
    }
  }

  // 單欄進場動畫：col title + 每 item 各行 line（yPercent 滑入）+ chevron（clip 揭露），同層 stagger。
  // switchToList 首次進場與 pre-measure 重渲染（會洗掉首次動畫）共用 → 確保每欄一致的 staggered reveal，
  // 不會因 faculty 等「item 較高需重渲染」的欄在首次切換時失去進場動畫。
  /** @param {HTMLElement} col @param {string} cat @param {number} [delay] */
  function playColEnterAnim(col, cat, delay = 0) {
    if (typeof gsap === 'undefined') return;
    // 每 item 預設 stagger 0.08s；用 STAGGER_WINDOW 上限壓縮多 items 的欄（如 host），確保各欄結束時間相近
    const BASE_ITEM_STAGGER = 0.08;
    const STAGGER_WINDOW = 1.0;
    // 全部標題：host 欄頂還巢了 Alumni 欄頭（手機 display:none）、querySelector 只抓到它 → 主持卡被退場藏起後永遠回不來（user 2026-10-29）
    const titleEls = col.querySelectorAll('.atlas-list-col-title');
    if (titleEls.length) {
      // 標題 chip、item lines、chevron 進場一律 MOTION.MIN（全站速度規則，user 2026-12-12；原 chip DUR.slow、lines／chevron DUR.reveal）。
      // 方向四向隨機（遮罩＝標題自己的 wrapper）
      gsap.fromTo(titleEls,
        hidden4([...titleEls]),
        { xPercent: 0, yPercent: 0, duration: MOTION.MIN, delay, ease: EASE.enter, clearProps: 'transform', overwrite: true }
      );
    }
    // partners 3 行 / 其餘 (faculty/employ/host) 2 行
    const linesPerItem = cat === 'partners' ? 3 : 2;
    const lines = linesInView(/** @type {HTMLElement[]} */ ([...col.querySelectorAll('.atlas-list-line-clip > *')]));
    const navBtns = /** @type {HTMLElement[]} */ ([...col.querySelectorAll('.atlas-list-nav-item .atlas-list-nav-btn')]);
    const numItems = lines.length ? Math.ceil(lines.length / linesPerItem) : 0;
    const itemStagger = numItems > 1
      ? Math.min(BASE_ITEM_STAGGER, STAGGER_WINDOW / (numItems - 1))
      : 0;
    if (lines.length) {
      // 每個 item 隨機從上方或下方滑入（item 內 lines 共用同方向）
      const itemDirs = Array.from({ length: numItems }, () => Math.random() < 0.5 ? 100 : -100);
      gsap.fromTo(lines,
        { yPercent: (/** @type {number} */ i) => itemDirs[Math.floor(i / linesPerItem)] },
        {
          yPercent: 0, duration: MOTION.MIN, delay, ease: EASE.enter, clearProps: 'transform', overwrite: true,
          stagger: (/** @type {number} */ i) => Math.floor(i / linesPerItem) * itemStagger + (i % linesPerItem) * 0.05,
        }
      );
    }
    // 翻頁箭頭進場：hero clip-reveal「位移＋自遮罩」四向隨機（同 switchToList；user 09-01 不要 clip-path 原地擦除、11-21 四向）；
    // 動 btn 本體不動 wrapper。timing 接在最後 item 之後
    navBtns.forEach(navBtn => gsap.fromTo(navBtn, navChipHidden(navBtn, pickNavDir()), {
      ...NAV_CHIP_SHOWN,
      duration: MOTION.MIN,
      delay: delay + numItems * itemStagger,
      ease: EASE.enter,
      clearProps: 'clipPath,translate',
      overwrite: true,
    }));
  }

  // 手機 list 切分頁（頂部 tab／橫向的主持・就職鈕）：看得到的欄先出場、走完才換下一頁進場（user 2026-11-06
  // 「現在沒有對上一個 tab 的內容做出場」）。出場＝翻頁同款（各行 ±110 滑出自己的遮罩，時長曲線同 renderListPage）
  // ＋欄標題一起滑出、翻頁鈕 clip-reveal 收。退場中再點＝不重跑（重跑會閃回起點），只把「要換上去的」改成最後點的那頁。
  // 藏起的殘值：行會被 swap 的 renderListPage 重建；標題／翻頁鈕由該欄下次 playColEnterAnim 的 fromTo 蓋回
  /** @type {(() => void) | null} */
  let listTabPending = null;
  /** @param {() => void} swap */
  function exitListColsThen(swap) {
    if (listTabPending) { listTabPending = swap; return; }
    const cols = /** @type {HTMLElement[]} */ ([...listView.querySelectorAll('.atlas-list-col')]).filter(c => c.style.display !== 'none');
    const lines = linesInView(/** @type {HTMLElement[]} */ (cols.flatMap(c => [...c.querySelectorAll('.atlas-list-line-clip > *')])));
    const titles = /** @type {HTMLElement[]} */ (cols.flatMap(c => [...c.querySelectorAll('.atlas-list-col-title')]));
    const navs = /** @type {HTMLElement[]} */ (cols.flatMap(c => [...c.querySelectorAll('.atlas-list-nav-item .atlas-list-nav-btn')]));
    if (typeof gsap === 'undefined' || prefersReducedMotion() || (!lines.length && !titles.length && !navs.length)) { swap(); return; }
    listTabPending = swap;
    const dir = () => (Math.random() < 0.5 ? 110 : -110);
    // 同一筆的各行同方向：行的父層 wrapper 當 key
    const itemDir = new Map();
    const dirOf = (/** @type {HTMLElement} */ el) => {
      const key = el.closest('.atlas-list-item-wrapper') || el;
      if (!itemDir.has(key)) itemDir.set(key, dir());
      return itemDir.get(key);
    };
    gsap.to(lines, { yPercent: (/** @type {number} */ i, /** @type {HTMLElement} */ el) => dirOf(el), duration: DUR.medium, ease: EASE.exit, overwrite: true });
    gsap.to(titles, { ...hidden4(titles), duration: DUR.medium, ease: EASE.exit, overwrite: true });
    if (navs.length) {
      gsap.fromTo(navs, { ...NAV_CHIP_SHOWN }, { ...navHidden4(navs), duration: DUR.medium, ease: EASE.exit, overwrite: true });
    }
    gsap.delayedCall(DUR.medium, () => { const f = listTabPending; listTabPending = null; if (f) f(); });
  }

  // 主標 marquee 偵測：用共用 utility applyMarqueeOverflow（取代 atlas/courses-map/library-panels 三處重複）
  /** @param {HTMLElement | HTMLElement[]} container 欄的 items 區，或手機續建的那批 wrapper */
  function applyListMarquee(container) {
    const lineSel = '.atlas-list-name-en, .atlas-list-name-zh, .atlas-list-item-label-en, .atlas-list-item-label-zh';
    applyMarqueeOverflow(container, lineSel, '.atlas-marquee-inner');
    // 桌面 hover 放開平滑回彈（user 2026-08-19 B）：每個 list item 綁 bindMarqueeReturn。手機沒 hover＝維持 CSS 自動循環、不綁
    if (listScrolls || Array.isArray(container)) return;
    container.querySelectorAll('.atlas-list-item').forEach((item) => {
      registerPageCleanup(bindMarqueeReturn(/** @type {HTMLElement} */ (item), '.atlas-marquee-inner', lineSel));
    });
  }

  // list 橫向範圍：真桌面＝左緣 logo 右緣＋32、右緣同距（左右 padding 一樣，user 2026-10-20 三改；不跟 library 灰卡）；
  // 手機＝對齊 logo 左緣（container padding）。
  function layoutListBox() {
    if (isMobileAtlas) {
      const siteContainer = /** @type {HTMLElement|null} */ (document.querySelector('.site-container'));
      listView.style.left = `${siteContainer
        ? Math.round(siteContainer.getBoundingClientRect().left + parseFloat(getComputedStyle(siteContainer).paddingLeft))
        : 60}px`;
      return;
    }
    const logo = document.getElementById('header-logo')?.getBoundingClientRect();
    const left = logo && logo.width ? Math.round(logo.right + 32) : 192;
    const right = left;
    listView.style.left = `${left}px`;
    listView.style.right = `${right}px`;
    listView.classList.add('atlas-list-single');
  }
  // 桌面 list 隨視窗重排（範圍、每頁筆數；原本只在切進 list 時算一次）；換形 morph 中不動
  let listResizeRaf = 0;
  function onListResize() {
    if (isMobileAtlas || currentView !== 'list' || viewMorphing) return;
    cancelAnimationFrame(listResizeRaf);
    listResizeRaf = requestAnimationFrame(() => {
      const cols = /** @type {HTMLElement[]} */ ([...listView.querySelectorAll('.atlas-list-col')]);
      layoutListBox();
      cols.forEach(c => { const cat = c.dataset.category || ''; renderListPage(c, cat, listPageState[cat] || 0, true); });
    });
  }
  window.addEventListener('resize', onListResize);
  cleanupFns.push(() => { window.removeEventListener('resize', onListResize); cancelAnimationFrame(listResizeRaf); });

  function renderList() {
    evacuateListNodes(listView);   // 單一節點：清 DOM 前先撤回星雲 anchor
    listView.innerHTML = '';

    layoutListBox();

    Object.keys(listGrouped).forEach(k => { listGrouped[k] = []; });
    items.filter(i => i.category !== 'D').forEach(item => {
      const cat = getItemCat(item);
      if (!cat) return;
      if (cat === 'alumni') {
        // 拆 host / employ：seeded _listSubGroup 決定（map view filter 仍是同一個 alumni）
        const group = item._listSubGroup === 'host' ? 'host' : 'employ';
        listGrouped[group].push(item);
      } else if (listGrouped[cat]) {
        listGrouped[cat].push(item);
      }
    });

    // faculty 欄（在職 fc + 離職 ff 併排）list view 依姓氏 A-Z（= nameEn 最後一字，對齊兼任老師後台排法）；
    // 桌機/手機共用 listGrouped[cat]，在此排完兩端一致。map（星雲）走 items 陣列不受影響。
    const surnameKey = (it) => {
      // 去掉尾端別名括號（離職教師 textEn＝「Name (AKA)」）再取姓氏，否則會拿到「(AKA)」
      const strip = s => (s || '').replace(/\s*[（(].*$/, '').trim();
      const en = strip(it.textEn);
      return en ? en.split(/\s+/).pop().toLowerCase() : strip(it.textZh);
    };
    listGrouped.faculty.sort((a, b) => surnameKey(a).localeCompare(surnameKey(b), 'en'));
    // 其餘欄（主持／就職／合作單位）依英文名 A-Z（user 2026-10-27），沒英文名退回中文
    const nameKey = (it) => it.textEn || it.textZh || '';
    ['host', 'employ', 'partners'].forEach(k => listGrouped[k].sort((a, b) => nameKey(a).localeCompare(nameKey(b), 'en', { sensitivity: 'base' })));

    // em-* items（系友就職企業 mock）已在 items 陣列、走 alumni cat → _listSubGroup='employ' → 自動進 listGrouped.employ
    // 不再需要這裡額外 push placeholder（之前繞 items 陣列直接餵 listGrouped 的 pattern 已 deprecate）

    // 主欄標（教師／系友／合作單位）文字＝map view 分類 chip 同一份（#atlas-filter 的 data-label-key 由後台 ui_labels 填；
    // user 2026-10-26「list 的 title 要跟 map view 一致」）；每次切 list 都重跑 renderList＝晚到的 label 也會跟上。主持／就職桌面也兩行（user 2026-10-27）
    /** @param {string} key @param {{en:string, zh:string}} fallback */
    const filterLabel = (key, fallback) => {
      const b = filterEl && filterEl.querySelector(`[data-filter="${key}"]`);
      const en = (b && b.querySelector('.atlas-filter-en')?.textContent?.trim()) || '';
      const zh = (b && b.querySelector('.atlas-filter-zh')?.textContent?.trim()) || '';
      return (en || zh) ? { en, zh } : fallback;
    };
    const CAT_LABELS = {
      faculty:  filterLabel('faculty', { en: 'Professors', zh: '教師' }),
      host:     { en: 'Hosting',    zh: '主持'     },
      employ:   { en: 'Employment', zh: '就職'     },
      partners: filterLabel('partners', { en: 'Partners', zh: '合作單位' }),
    };
    const ALUMNI_GROUP_LABEL = filterLabel('alumni', { en: 'Alumni', zh: '系友' });

    // 切 list view → 舊 listCareerCtrl 已過期（DOM 即將被 innerHTML='' 清掉）→ 先 destroy
    if (listCareerCtrl) { listCareerCtrl.destroy(); listCareerCtrl = null; }

    /** @param {{en:string, zh:string}} label @param {boolean} [stack] 主欄標＝map chip 同款 EN 上 ZH 下兩行（atlas.css .is-stack） */
    function makeTitleEl(label, stack = false) {
      const titleEl = document.createElement('div');
      titleEl.className = stack ? 'atlas-list-col-title is-stack' : 'atlas-list-col-title';
      const enSpan = document.createElement('span');
      enSpan.className = 'atlas-list-col-title-en';
      enSpan.textContent = label.en;
      const zhSpan = document.createElement('span');
      zhSpan.className = 'atlas-list-col-title-zh';
      zhSpan.textContent = label.zh;
      titleEl.appendChild(enSpan);
      titleEl.appendChild(zhSpan);
      return titleEl;
    }

    /** @param {string} cat @param {{en:string, zh:string}} label */
    function buildCol(cat, label) {
      // 手機 host/employ 欄標維持一行（只改桌面，user 2026-10-27）
      const stack = !isMobileAtlas || cat === 'faculty' || cat === 'partners';
      const col = document.createElement('div');
      col.className = 'atlas-list-col';
      col.dataset.category = cat;

      // titleblock：旋轉宿主；title-wrapper overflow:hidden 提供 yPercent slide-in 遮罩
      const titleblock = document.createElement('div');
      titleblock.className = 'atlas-list-col-titleblock';
      titleblock.style.transform = `rotate(${randDeg()}deg)`;

      const titleWrapper = document.createElement('div');
      titleWrapper.className = 'atlas-list-col-title-wrapper';
      titleWrapper.appendChild(makeTitleEl(label, stack));
      titleblock.appendChild(titleWrapper);

      col.appendChild(titleblock);

      const itemsEl = document.createElement('div');
      itemsEl.className = 'atlas-list-col-items';
      col.appendChild(itemsEl);

      return col;
    }

    // ── Layout ──
    // [Faculty col] [Alumni group: label-col | host col | employ col] [Partners col]
    // label-col 在 alumni group 最左，垂直堆 Alumni title + career chip（無 items）
    // host/employ 緊鄰右側並排，titles 與 Alumni title 在同一視覺水平線（group 內各 col 頂部對齊）

    // Faculty
    const facultyCol = buildCol('faculty', CAT_LABELS.faculty);
    listView.appendChild(facultyCol);
    // 第一次 render 延到 syncAlumniColW 量完欄頭高（listHeadH）之後，否則教師欄的列數／列距用退回值 52 算、跟其他三欄對不齊

    // Alumni group（user 09-01「alumni 下面就是 hosting、右邊 employ」）：移除獨立 label 欄，
    //   Alumni 系友 label + 一行職業chip 直接掛在 **host 欄頂端**當欄頭 → host list 緊接其下、employ 在右側。
    //   grid 由 9 → 8 tracks（faculty2 + host2 + employ2 + partners2），4 欄各佔 1/4。
    const hostCol = buildCol('host', CAT_LABELS.host);
    const employCol = buildCol('employ', CAT_LABELS.employ);

    // Alumni 系友 label → host 欄頂端欄頭（只留標題；職業chip 09-01 移到 employ 欄頂端靠右）
    const labelCol = document.createElement('div');
    labelCol.className = 'atlas-list-group-label-col';
    labelCol.style.transform = `rotate(${randDeg()}deg)`;

    const masterTitleWrapper = document.createElement('div');
    masterTitleWrapper.className = 'atlas-list-col-title-wrapper';
    masterTitleWrapper.appendChild(makeTitleEl(ALUMNI_GROUP_LABEL, true));
    labelCol.appendChild(masterTitleWrapper);
    // Alumni label 掛 host 欄頂端＝欄頭。桌面再包一層不旋轉的 .atlas-list-alumni-head（flex row）：右邊接職業 chip、固定 gap
    // （user 2026-10-26；兩顆各自旋轉，不能把 chip 直接塞進會轉的 labelCol——寬 300+ 的列轉 3° 右端就掉 15px）。
    // 手機沒有欄頭（CSS 藏 labelCol）→ 不包 head（空 flex 殼仍吃 col gap 16，會把標題推下去）
    const alumniHead = isMobileAtlas ? null : document.createElement('div');
    if (alumniHead) { alumniHead.className = 'atlas-list-alumni-head'; alumniHead.appendChild(labelCol); }
    hostCol.insertBefore(alumniHead || labelCol, hostCol.firstChild);

    // 職業chip → employ 欄頂端、靠右對齊 employ 欄右緣（user 09-01「移到右邊、對齊 employ col、對齊右邊」）；
    //   slot absolute 貼 employ 頂右不佔 items 流（employ 仍靠 padding-top 對齊）；旋轉角度較小（randDeg 減半）
    const careerSlot = document.createElement('div');
    careerSlot.className = 'atlas-list-career-slot';
    // 職業chip 旋轉角度較小：±0.4~1.5°、排除 0（user 09-01）
    const careerRot = (Math.random() < 0.5 ? -1 : 1) * (0.4 + Math.random() * 1.1);
    careerSlot.style.transform = `rotate(${careerRot.toFixed(1)}deg)`;
    const careerListEl = document.createElement('div');
    careerListEl.className = 'atlas-list-col-career';
    const careerEnSpan = document.createElement('span');
    careerEnSpan.className = 'atlas-list-col-career-en';
    const careerZhSpan = document.createElement('span');
    careerZhSpan.className = 'atlas-list-col-career-zh';
    careerListEl.appendChild(careerEnSpan);
    careerListEl.appendChild(careerZhSpan);
    careerListEl.style.height = '0';
    careerListEl.style.paddingTop = '0';
    careerListEl.style.paddingBottom = '0';
    // noFit：吃 CSS width:max-content（兩行 nowrap）
    if (alumniHead) {
      // 桌面＝星雲版做法（user 2026-10-26「職業 chip 改成跟 map 的一樣」）：貼在 Alumni 標題右邊（gap 0）、塞進會轉的 labelCol
      //   ＝跟標題同角度一體剛性旋轉；dir 'left'＝從標題後方左→右 clip-reveal、輪播換職業也往左收回再滑出（取代各自旋轉＋四向）
      careerListEl.style.marginTop = '0';
      labelCol.appendChild(careerListEl);
      listCareerCtrl = createCareerController(careerListEl, careerEnSpan, careerZhSpan, { dir: 'left', noFit: true });
    } else {
      // 手機／矮橫向：slot absolute（CSS .atlas-list-career-slot）、mask 上下收展＋四向輪播
      careerSlot.appendChild(careerListEl);
      // 掛在 #atlas-main、CSS position:fixed（直向＝分類 tab 上方靠左、橫向／iPad＝tab 下方；清單從底下捲過，user 2026-11-17）。
      // 不進捲動框（iOS 會把框裡的 fixed 子元素一起裁）、不進欄（橫向一次只顯示主持或就職一欄，另一欄 display:none 會連 chip 一起藏）
      main.querySelector(':scope > .atlas-list-career-slot')?.remove();   // renderList 重跑時的舊 slot（不在 listView 裡＝innerHTML 清不到）
      main.appendChild(careerSlot);
      listCareerCtrl = createCareerController(careerListEl, careerEnSpan, careerZhSpan, { dir: 'top', noFit: true });
    }

    listView.appendChild(hostCol);
    listView.appendChild(employCol);
    // 單列模式的主持／就職欄寬＝就職標題卡寬（user 2026-10-26「系友兩欄再小、外側兩欄再大」；10-20 版還加兩個箭頭寬，
    // 那時標題卡跟箭頭在欄底同一列，現在標題卡在第一列、箭頭獨佔欄底）。CSS 吃 --alumni-col-w。
    // 量畫面外的複本：此刻 list 可能還 display:none；字型晚到再量一次
    const syncAlumniColW = () => {
      const title = employCol.querySelector(':scope > .atlas-list-col-titleblock .atlas-list-col-title');
      if (!title) return;
      const probe = document.createElement('div');
      probe.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;display:flex;align-items:flex-start;';
      // 欄頭高（listHeadH／--alumni-head-h：employ 標題卡 margin-top、calcListPageSize 標題帶）也在這裡量：複本去旋轉、offsetHeight 不含 transform
      const headClone = /** @type {HTMLElement} */ (labelCol.cloneNode(true));
      headClone.style.transform = 'none';
      probe.append(title.cloneNode(true), headClone);
      document.body.appendChild(probe);
      const w = /** @type {HTMLElement} */ (probe.firstElementChild).offsetWidth;
      const titleH = /** @type {HTMLElement} */ (probe.firstElementChild).offsetHeight;   // 主持／就職卡繞自身左邊中點轉的軸心（atlas.css --list-title-h）
      const h = headClone.offsetHeight;
      probe.remove();
      if (w > 5) listView.style.setProperty('--alumni-col-w', `${w}px`);
      if (titleH > 0) listView.style.setProperty('--list-title-h', `${titleH}px`);
      if (h > 0) { listHeadH = h; listView.style.setProperty('--alumni-head-h', `${h}px`); }
    };
    syncAlumniColW();
    // 字型晚到＝欄頭高可能變 → 列數／列距要重算（list 正顯示時才重渲染；換形中或還在星雲就等下次 render）
    document.fonts?.ready.then(() => {
      const before = listHeadH;
      syncAlumniColW();
      if (listHeadH !== before && currentView === 'list' && !viewMorphing) {
        listView.querySelectorAll('.atlas-list-col').forEach(c => {
          const cat = /** @type {HTMLElement} */ (c).dataset.category || '';
          renderListPage(/** @type {HTMLElement} */ (c), cat, listPageState[cat] || 0, true);
        });
      }
    });
    renderListPage(facultyCol, 'faculty', listPageState.faculty || 0, true);
    renderListPage(hostCol, 'host', listPageState.host || 0, true);
    renderListPage(employCol, 'employ', listPageState.employ || 0, true);

    const partnersCol = buildCol('partners', CAT_LABELS.partners);
    listView.appendChild(partnersCol);
    renderListPage(partnersCol, 'partners', listPageState.partners || 0, true);
  }

  // ── 橫向 gate：alumni 子分頁鈕（Hosting/Employment，list view 左欄；點擊切右側內容，user 2026-07-07）──
  let gateAlumniSub = 'host';
  /** @type {HTMLElement|null} */
  let gateSubWrap = null;
  const SUB_LABELS = { host: ['Hosting', '主持'], employ: ['Employment', '就職'] };
  /** @param {HTMLElement} b @param {string} key */
  const labelSub = (b, key) => { b.dataset.sub = key; b.children[0].textContent = SUB_LABELS[key][0]; b.children[1].textContent = SUB_LABELS[key][1]; };

  function syncGateSubActive() {
    if (!gateSubWrap) return;
    gateSubWrap.querySelectorAll('.atlas-gate-sub-btn').forEach(b => {
      b.classList.toggle('active', /** @type {HTMLElement} */ (b).dataset.sub === gateAlumniSub);
    });
  }

  // 顯示＝list view 的系友分頁。animate：每顆四向隨機 clip-reveal 進／出（時長曲線同分類 tab：進 0.9s power3.out、出 0.5s power3.in；
  //   user 2026-11-17「hosting 跟 employ 要有進場動畫」）；沒 animate＝直接切（init、list 內部重算）。狀態沒變＝不動（重複呼叫無害）
  let gateSubShown = false;
  /** @type {any[]} */
  let gateSubTweens = [];
  /** @param {boolean} show @param {boolean} [animate] */
  function setGateSub(show, animate = false) {
    if (!gateSubWrap || show === gateSubShown) return;
    gateSubShown = show;
    const wrap = gateSubWrap;
    gateSubTweens.forEach(t => t.kill());
    gateSubTweens = [];
    const subBtns = /** @type {HTMLElement[]} */ ([...wrap.children]);
    if (show) wrap.style.display = '';
    if (!animate || typeof gsap === 'undefined' || prefersReducedMotion()) {
      if (!show) wrap.style.display = 'none';
      subBtns.forEach(b => { b.style.translate = ''; b.style.clipPath = ''; });
      return;
    }
    subBtns.forEach((b, i) => {
      const hidden = navChipHidden(b, pickNavDir(b));   // 要在 display 打開之後量（藏著量到 0 寬）
      if (show) {
        b.style.translate = hidden.translate; b.style.clipPath = hidden.clipPath;   // 同幀先藏好：補間第一次寫值在下一幀
        gateSubTweens.push(navChipTween(b, hidden, NAV_CHIP_SHOWN, { duration: MOTION.MIN, ease: EASE.enter }));
      } else {
        gateSubTweens.push(navChipTween(b, NAV_CHIP_SHOWN, hidden, {
          duration: DUR.medium, ease: EASE.exit,
          onComplete: i === subBtns.length - 1 ? () => { if (!gateSubShown) wrap.style.display = 'none'; } : undefined,
        }));
      }
    });
  }
  /** @param {boolean} [animate] */
  function updateGateSubVisibility(animate = false) {
    setGateSub(currentView === 'list' && selected.has('alumni'), animate);
  }

  function ensureGateSubBtns() {
    if (gateSubWrap) return;
    gateSubWrap = document.createElement('div');
    gateSubWrap.id = 'atlas-gate-sub';
    gateSubWrap.style.display = 'none';   // 進 list 的系友分頁才出來（setGateSub）
    const build = (/** @type {string} */ key) => {
      const b = document.createElement('button');
      b.className = 'atlas-gate-sub-btn';
      // 全站 nav chip 語彙：出生自帶隨機小角（同 map subchip baseRot / 頂部 tab；user 2026-09-24）
      b.style.transform = `rotate(${randDeg()}deg)`;
      const zhEl = document.createElement('span');
      zhEl.className = 'atlas-gate-sub-zh';
      b.append(document.createElement('span'), zhEl);
      labelSub(b, key);
      return b;
    };
    // 切子分頁：舊的那欄先出場再換（exitListColsThen）；連點＝換上去的是當下的 gateAlumniSub
    const switchSub = (/** @type {string} */ key) => {
      gateAlumniSub = key;
      syncGateSubActive();
      exitListColsThen(() => {
        const sub = gateAlumniSub;
        applyListFilter();
        // 剛顯示的欄之前 display:none 量不到寬 → 重 render + 重播進場（同 tab 切換流程）
        const col = /** @type {HTMLElement|null} */ (listView.querySelector(`.atlas-list-col[data-category="${sub}"]`));
        if (col) {
          renderListPage(col, sub, listPageState[sub] || 0, true);
          playColEnterAnim(col, sub, 0);
        }
      });
    };
    // 主持／就職兩顆並排、現在看的那顆黑底（直向 11-17 也同橫向；user 先要單顆切換、看了改回兩顆）
    Object.keys(SUB_LABELS).forEach(key => {
      const b = build(key);
      b.addEventListener('click', () => {
        if (gateAlumniSub === key) return;
        // 無 hover → click 現抽新角（對齊全站「click 現抽、不還原」模型；未點的鈕保持原角）
        b.style.transform = `rotate(${randDeg()}deg)`;
        switchSub(key);
      });
      gateSubWrap.appendChild(b);
    });
    main.appendChild(gateSubWrap);
    syncGateSubActive();
    updateGateSubVisibility();
  }

  function applyListFilter() {
    // 桌面 list view 固定顯示三欄、filter 只作用於 map view；
    // 手機 list-only：三顆 tab 單選，一次顯示一個分類（alumni＝一次一個 subgroup，由主持／就職鈕切；
    // 直向 11-17 前是 host+employ 左右並排）
    if (!isMobileAtlas) return;
    const cat = [...selected][0] || 'faculty';
    const showCats = cat === 'alumni' ? [gateAlumniSub] : [cat];
    listView.querySelectorAll('.atlas-list-col').forEach(col => {
      const colEl = /** @type {HTMLElement} */ (col);
      colEl.style.display = showCats.includes(colEl.dataset.category || '') ? '' : 'none';
    });
    updateGateSubVisibility();
  }

  function updateFilterBtnColors() {
    btns.forEach(b => {
      const cat = b.dataset.filter;
      const inner = /** @type {HTMLElement | null} */ (b.querySelector('.anchor-nav-inner'));
      if (!inner || !cat) return;
      if (selected.has(cat)) {
        inner.style.background = 'var(--color-black)';
        inner.style.color = 'var(--color-white)';
        inner.style.opacity = '';
        if (!inner.style.transform) {
          inner.style.transform = `rotate(${randDeg()}deg)`;
          syncTabHide(b);   // 藏起向量跟著新角度
        }
      } else {
        inner.style.background = '';
        inner.style.color = '';
        inner.style.opacity = '';
        // 角度不清：inactive hover 抽的角離開保持（全站 nav btn 規則，user 2026-09-29）
      }
    });
  }

  // 國家節點 gate（user 2026-07-16）：employment（alumni 選取＋employ subchip 開）或 partners
  // 任一 active 才顯示 D 城市節點＋城市環線（兩者都關＝沒有任何連到城市的內容，節點沒意義）。
  // 手機星雲＝純瀏覽全部顯示（switchToMobileMap finalize 不過濾），gate 只作用桌面。
  function countriesGateOn() {
    return isMobileAtlas
      || selected.has('partners')
      || (selected.has('alumni') && subchipActive.employ !== false);
  }

  // D 國家節點＋城市環線的 gate 套用。獨立函式因為有兩個入口：applyMapFilter（filter 點擊/init/view 切換）
  // 與 employ subchip 單獨 toggle（走 setSubchipVisibility 不跑 applyMapFilter，gate 要在 handler 補呼叫）。
  // 節點淡出/淡入同 map filter（fadeFilterItem）；ring 線用 retractT（同 hover/view-switch 機制）。
  // 依「當前 filter 狀態」判斷非 D item 是否應可見（與 applyMapFilter 同一套規則；讀 state 不讀 DOM class，
  // 避免動畫版 0.4s 後才掛 class 的時間差誤判）
  // catAllowsItem＝只看分類篩選（filter btn／subchip）；filterAllowsItem＝再加「國家底下的 item 要它的國家被點開」（gateHidden）
  function catAllowsItem(item) {
    const prefix = String(item.id).split('-')[0];
    let visible = false;
    selected.forEach(k => { if ((FILTER_PREFIXES[k] || []).includes(prefix)) visible = true; });
    if (visible && (prefix === 'co' || prefix === 'em') && item._listSubGroup) {
      visible = subchipActive[item._listSubGroup] !== false;
    }
    return visible;
  }
  function filterAllowsItem(item) {
    return catAllowsItem(item) && !gateHidden(item);
  }
  // 國家底下（線真正連到它的 item）是否還有 filter 後「點開會出現」的成員——看分類篩選就好：成員平常都藏著，
  // 拿 filterAllowsItem 判＝每個國家都沒有可見成員＝國家全被 gate 藏掉
  function countryHasVisibleItems(dItem) {
    const neigh = itemNeighbors.get(dItem.id);
    if (!neigh) return false;
    for (const nid of neigh) {
      const it = itemMap.get(nid);
      if (it && it.category !== 'D' && catAllowsItem(it)) return true;
    }
    return false;
  }

  // filter 顯隱＝anchor opacity 淡出/淡入（user 09-28：不要 clip-path 擦除）；隨機起跑、同時結束。**例外＝主持環 chip（B）走 clip-reveal
  // （filterItemsVis）**。掛 anchor 不掛 span：.atlas-name 有 CSS opacity transition（hover dim），GSAP 每幀寫 span 會打架。
  // 淡出完才掛 atlas-filtered-out（display:none）→ 淡出期間 _fadingOut 讓 caller 分類視同已藏：
  // 0.4s 內反點（如雙擊同顆 btn）才會從當前 opacity 淡回，否則淡出照跑完、節點在 btn active 下消失。
  // wait＝起跑前多等的秒數（國家點等城市線先收完，見 applyCountriesGate）
  /** @param {any} item @param {boolean} show @param {number} [wait] */
  function fadeFilterItem(item, show, wait = 0) {
    const a = item._anchor;
    flushZFade(item);
    if (show) {
      if (a.classList.contains('atlas-filtered-out')) { a.style.opacity = '0'; a.classList.remove('atlas-filtered-out'); }
      (itemLines.get(item.id) || []).forEach(syncLineDisplay);
    }
    item._fadingOut = !show;
    const d = Math.random() * FILTER_FADE_RANGE;
    gsap.to(a, {
      opacity: show ? 1 : 0, duration: FILTER_FADE_TOTAL - d, delay: wait + d, ease: EASE.enterSoft, overwrite: true,
      onComplete: () => {
        a.style.opacity = '';
        if (show) return;
        item._fadingOut = false;
        a.classList.add('atlas-filtered-out');
        (itemLines.get(item.id) || []).forEach(l => { l.style.display = 'none'; });
      },
    });
  }
  // 篩選鈕（左邊 nav：Alumni 主鈕／Hosting subchip）顯隱一批 item：主持環 chip（B）進出都走 clip-reveal（bChipRevealTween、四向隨機，
  // 同進站／切 list；user 2026-11-18「hosting chip 點左邊的 nav 隱藏的話用 clip reveal，進出場都是」），其餘照舊 fadeFilterItem。
  // 節奏同淡出：各自隨機起跑、同時結束。show 先一次把 B 全部 un-hide（純寫）再建 tween（bChipHidden 讀 offsetWidth）＝只 reflow 一次。
  // ponytail: 半路反點＝從全顯／全藏重來（bChipRevealTween 起點同步 set），不像淡出能從當下值接；嫌跳再接 progress
  /** @param {any[]} list @param {boolean} show @param {number} [wait] */
  function filterItemsVis(list, show, wait = 0) {
    const bs = list.filter(it => it.category === 'B' && it._span);
    list.forEach(it => { if (!bs.includes(it)) fadeFilterItem(it, show, wait); });
    bs.forEach(it => {
      const a = it._anchor;
      flushZFade(it);
      gsap.killTweensOf(a, 'opacity');   // 之前淡出留下的殘值
      a.style.opacity = '';
      it._fadingOut = !show;
      if (show) { a.classList.remove('atlas-filtered-out'); (itemLines.get(it.id) || []).forEach(syncLineDisplay); }
    });
    bs.forEach(it => {
      const d = Math.random() * FILTER_FADE_RANGE;
      bChipRevealTween(it._span, randomBDir(), show ? 'show' : 'hide', {
        duration: FILTER_FADE_TOTAL - d, delay: wait + d, ease: show ? EASE.enterSoft : EASE.exitSoft,
        onComplete: () => {
          if (show) return;
          it._fadingOut = false;
          it._anchor.classList.add('atlas-filtered-out');   // 跟清 clip 同幀＝不閃回
          (itemLines.get(it.id) || []).forEach(l => { l.style.display = 'none'; });
        },
      });
    });
  }

  function applyCountriesGate(animate) {
    // filter/gate 一動先清 hover 態（dim/highlight/activeLines/展開方塊/detail panel）：
    // hover 中的節點被藏成 display:none 時 mouseout 不可靠，不清會留下高亮殘線與 dim 卡死（user 2026-08-10）。
    // applyMapFilter 尾端與 employ subchip toggle 都會進到這裡 → 單點涵蓋所有 filter 入口。
    clearDetail();
    // per-country gate（user 2026-08-10）：全域開關之外，filter 後該國底下沒有任何可見 item → 國家節點也藏。
    // 手機星雲＝純瀏覽全顯示、跳過 per-country 判斷。
    const gateOn = countriesGateOn();
    const dShow = [];
    const dHide = [];
    items.forEach(item => {
      if (item.category !== 'D' || !item._anchor) return;
      const want = gateOn && (isMobileAtlas || countryHasVisibleItems(item));
      item._gateVisible = want;   // 狀態記在 item：syncCityCycle / isFilteredOutItem 讀這個，不等 0.4s 後的 DOM class
      const wasFiltered = item._anchor.classList.contains('atlas-filtered-out') || item._fadingOut;
      if (want && wasFiltered) dShow.push(item);
      else if (!want && !wasFiltered) dHide.push(item);
      else if (want) (itemLines.get(item.id) || []).forEach(syncLineDisplay);
      else (itemLines.get(item.id) || []).forEach(l => { l.style.display = 'none'; });
    });
    // 城市環線：可見國家重新成環（隱藏者的線 retract、新相鄰的線 draw in）
    syncCityCycle();
    if (!animate || typeof gsap === 'undefined') {
      dShow.forEach(item => {
        item._anchor.classList.remove('atlas-filtered-out');
        (itemLines.get(item.id) || []).forEach(syncLineDisplay);
      });
      dHide.forEach(item => {
        item._anchor.classList.add('atlas-filtered-out');
        (itemLines.get(item.id) || []).forEach(l => { l.style.display = 'none'; });
      });
      cityLines.forEach(cl => {
        const t = cityLineRestT(cl);
        // 不能只看 retractT===t 早退：本函式開頭 clearDetail 可能剛排了「全線回 0」的 tween
        // （值還沒動）→ 一律先 kill，否則 gate 縮掉的線會被那條 tween 復活畫進空氣
        if (typeof gsap !== 'undefined') gsap.killTweensOf(cl);
        if (cl.retractT === t) return;
        if (t === 1) cl.hoveredEnd = Math.random() < 0.5 ? 'a' : 'b';
        cl.retractT = t;
        updateCityLineEndpoints(cl);
      });
      return;
    }
    // 先線後點（user 2026-10-01「先讓綫段消失、再讓國家的點消失」）：有線要收時，要藏的國家點等線收完
    // （GATE_LINE_DUR）才開始淡出；否則點先沒了、線還掛在半空收。沒有線在收就不等。
    const GATE_LINE_DUR = 0.5;
    const anyRetract = cityLines.some(cl => cityLineRestT(cl) === 1 && cl.retractT < 1);
    dHide.forEach(item => fadeFilterItem(item, false, anyRetract ? GATE_LINE_DUR : 0));
    dShow.forEach(item => fadeFilterItem(item, true));
    // 出現＝鏡像「先點後線」：有國家點要淡入時，要畫出來的線等點淡入完才畫
    const drawWait = dShow.length ? FILTER_FADE_TOTAL : 0;
    cityLines.forEach(cl => {
      const t = cityLineRestT(cl);
      if (t === 1 && cl.retractT !== t) cl.hoveredEnd = Math.random() < 0.5 ? 'a' : 'b';
      // 不早退：即使 retractT 已在目標值，也要用 overwrite 蓋掉 clearDetail 剛排的「回 0」tween
      // onUpdate 必帶：switchToList restore-first 期間 float loop 已凍結（viewMorphing）＝Phase 3b 不重畫，
      // 沒有 onUpdate 線只動值不動畫面（map view 正常篩選時與 Phase 3b 重複寫入、無害）
      gsap.to(cl, { retractT: t, duration: GATE_LINE_DUR, delay: t === 0 && cl.retractT > 0 ? drawWait : 0, ease: t === 0 ? EASE.enterSoft : EASE.exitSoft, overwrite: true, onUpdate: () => updateCityLineEndpoints(cl) });
    });
  }

  function applyMapFilter(animate = false, slideReveal = false) {
    const allowed = new Set();
    selected.forEach(k => (FILTER_PREFIXES[k] || []).forEach(p => allowed.add(p)));

    const toShow = [];
    const toHide = [];
    const gateToShow = [], gateToHide = [];   // 國家底下的 item（見下 byGate）
    items.forEach(item => {
      if (!item._anchor) return;
      if (item.category === 'D') return;   // D 由 applyCountriesGate 統一處理（本函式尾端呼叫）
      const prefix = String(item.id).split('-')[0];
      let visible = allowed.has(prefix);
      // alumni chip (co-* ring + em-* floating) 再依 host/employ subchip 狀態二次過濾 — 該 subgroup 關掉就連帶藏 chip
      if (visible && (prefix === 'co' || prefix === 'em') && item._listSubGroup) {
        visible = subchipActive[item._listSubGroup] !== false;
      }
      if (visible && gateHidden(item)) visible = false;   // 國家底下的 item：它的國家沒被點開就不出
      const wasFiltered = item._anchor.classList.contains('atlas-filtered-out') || item._fadingOut || !!item._gateOut;   // _gateOut＝正在滑出（gateHide）
      // 國家底下的 item 的進退場歸閘門（gateShow／gateHide＝名字在盒內 clip-reveal，同點國家；user 2026-11-18），不走下面的淡；
      //   切 list 放行中（gateOpenAll）與 instant 路徑照一般 item
      const byGate = item._gated && !gateOpenAll && animate && typeof gsap !== 'undefined';
      if (visible && wasFiltered) (byGate ? gateToShow : toShow).push(item);
      else if (!visible && !wasFiltered) (byGate ? gateToHide : toHide).push(item);
      else if (!visible) {
        (itemLines.get(item.id) || []).forEach(lineEl => { lineEl.style.display = 'none'; });
      } else if (visible) {
        (itemLines.get(item.id) || []).forEach(syncLineDisplay);
      }
    });

    if (!animate || typeof gsap === 'undefined') {
      // Init / 無 gsap：instant toggle
      toShow.forEach(item => {
        item._anchor.classList.remove('atlas-filtered-out');
        (itemLines.get(item.id) || []).forEach(syncLineDisplay);
      });
      toHide.forEach(item => {
        item._anchor.classList.add('atlas-filtered-out');
        (itemLines.get(item.id) || []).forEach(lineEl => { lineEl.style.display = 'none'; });
      });
      applyCountriesGate(false);
      return;
    }

    // Animated：淡出/淡入（fadeFilterItem）；slideReveal 例外走 span clip-reveal 位移（見下）
    // B 企業環整圈：每次 show/hide 隨機翻 dir（順/逆時針），讓 ring 視覺方向不固定
    //   reset v0 抵銷 dir flip 造成的 vPos 跳變 → 切換無 chip 跳位（continuous orbit motion 反向）
    /** @param {any[]} group */
    const flipRingDir = (group) => {
      const ringB = group.filter((/** @type {any} */ it) => it.category === 'B' && it._orbit && it._orbit._ringFlow);
      if (ringB.length === 0) return;
      const newDir = Math.random() < 0.5 ? -1 : 1;
      const now = performance.now() / 1000 - floatStart;
      ringB.forEach((/** @type {any} */ item) => {
        const o = item._orbit;
        if (o.dir === newDir) return;
        const effT = o.pauseStart != null ? (o.pauseStart - o.tOffset) : (now - o.tOffset);
        const currentVPos = o.v0 + (effT / o.period) * totalV * o.dir;
        o.v0 = currentVPos - (effT / o.period) * totalV * newDir;
        o.dir = newDir;
      });
    };
    flipRingDir(toHide);
    flipRingDir(toShow);

    gateHide(gateToHide);
    gateShow(gateToShow, true);
    filterItemsVis(toHide, false);
    if (!slideReveal) {
      filterItemsVis(toShow, true);
    } else {
      // slideReveal（篩選後切 list 的 restore-first）：item 位移滑入＝clip-reveal「飛回星雲」
      //   （user 2026-09-12）；沿用 co 環 hero clip-reveal helper（translate+clip 同步）。
      // 先一次 un-hide 全部（純寫）→ 再建 tween；bChipHidden 要讀 offsetWidth，
      // 讀寫分離免「移除 display:none→立刻讀」的逐項 forced-reflow thrash（memory activities 效能戰役）。
      // 淡出半路者：停掉淡出、opacity 復原——bChipRevealTween 同幀把 span 藏進 clip，不閃。
      toShow.forEach(item => {
        gsap.killTweensOf(item._anchor, 'opacity');
        item._fadingOut = false;
        item._anchor.style.opacity = '';
        item._anchor.classList.remove('atlas-filtered-out');
        (itemLines.get(item.id) || []).forEach(syncLineDisplay);
      });
      toShow.forEach(item => {
        const d = Math.random() * FILTER_FADE_RANGE;
        bChipRevealTween(item._span, randomBDir(), 'show', { duration: FILTER_FADE_TOTAL - d, delay: d, ease: EASE.enterSoft });
      });
    }
    applyCountriesGate(true);
  }

  function apply(animate = false) {
    btns.forEach(b => b.classList.toggle('active', selected.has(b.dataset.filter)));
    syncGateByFilter();   // 先重算放行：開那一拍由這支 gateShow、關那一拍 gateHide；applyMapFilter 再照新狀態補（已在動的不重播）
    if (currentView === 'map') {
      applyMapFilter(animate);
    } else {
      applyListFilter();
    }
    updateFilterBtnColors();
    // animate=true 表示使用者點擊（非 init / view 切換），同步 career 顯隱
    if (animate) syncCareer();
  }

  // hover＝全站 nav btn 規則（user 2026-09-29）：inactive 抽新角＋隨機三原色、離開保持角；active 不轉不變色。
  // 角寫 inner inline（maskFlyChrome 起飛當下讀 inlineRotDeg＝照樣對位）；morph 期間不抽＝不動正在飛的 dstRot
  btns.forEach(b => {
    bindNavBtnHover(b);
    const inner = /** @type {HTMLElement|null} */ (b.querySelector('.anchor-nav-inner'));
    if (inner && isNavSpinDesktop()) b.addEventListener('mouseenter', () => {
      if (b.classList.contains('active') || viewMorphing) return;
      inner.style.transform = `rotate(${randomSpinAngle(inlineRotDeg(inner))}deg)`;
      syncTabHide(b);   // 藏起向量跟著新角度
    });
  });
  btns.forEach(b => {
    b.addEventListener('click', () => {
      // 點擊後不繼承 hover 色（user 2026-09-28）：拆 hover gate＝立刻顯示新狀態的黑/白，下次 mouseenter 才再上色
      delete b.dataset.navHover;
      const k = b.dataset.filter;
      if (isMobileAtlas) {
        // 手機：單選 tab 切換 list 分類（無 map view，點已選中的 tab 不動作）
        if (!k || selected.has(k)) return;
        // tab 列可左右滑：點到的捲到畫面中間（同 about／activities 手機 nav strip；user 2026-10-28）。
        //   以畫面中線為準：直式 tab 列左留 container padding、右出血到畫面邊，列自己的中線偏右
        if (filterEl) {
          const r = b.getBoundingClientRect();
          filterEl.scrollTo({ left: filterEl.scrollLeft + (r.left + r.width / 2) - window.innerWidth / 2, behavior: 'smooth' });
        }
        selected.clear();
        selected.add(k);
        // tab 的 active 點下去當下就換；內容等舊分頁出場完才換（exitListColsThen，user 2026-11-06）
        btns.forEach(bb => bb.classList.toggle('active', selected.has(bb.dataset.filter)));
        updateFilterBtnColors();
        // 手機沒有 hover → 點下去的那顆每次現抽新角（全站 nav btn 規則：桌面 hover 抽・click 沿用，手機 click 現抽；
        //   updateFilterBtnColors 只在第一次 active 給角，之後都沿用舊角＝這頁手機點了不會轉，user 2026-11-18）
        const tappedInner = /** @type {HTMLElement|null} */ (b.querySelector('.anchor-nav-inner'));
        if (tappedInner) { tappedInner.style.transform = `rotate(${randDeg()}deg)`; syncTabHide(b); }
        // 系友分頁專屬的職業 chip／主持・就職鈕也是點下去當下就進出（同第二層 tab 列跟著 nav 換，user 2026-11-17）
        syncMobileListCareer();
        updateGateSubVisibility(true);
        exitListColsThen(() => {
          apply(true);
          // 隱藏期間 pre-measure / marquee 都量不到寬 → 顯示後重 render 該分頁再播進場
          listView.querySelectorAll('.atlas-list-col').forEach(col => {
            const colEl = /** @type {HTMLElement} */ (col);
            if (colEl.style.display === 'none') return;
            const cat = /** @type {string} */ (colEl.dataset.category);
            renderListPage(colEl, cat, listPageState[cat] || 0, true);
            playColEnterAnim(colEl, cat, 0);
          });
        });
        return;
      }
      // morph 期間 anchor opacity 歸 map 進/退場時間軸管：此時篩選的淡出 tween（overwrite:true）會殺掉時間軸裡的
      // anchor tween、縮短時間軸 → 提早 onComplete 清 opacity＝國家節點先閃全亮再淡出（09-28 審查）。同 hover 的 viewMorphing 守門
      if (viewMorphing) return;
      // 篩選語意同 library 年份 picker（user 08-27 二修定案）：預設全開＝未篩選；
      // 全開時點擊＝聚焦單顆；之後逐顆累加（點另一顆＝一起 active、點已選＝取消）；
      // 唯一 active 再點同一顆＝回全開
      const hadAlumni = selected.has('alumni');
      if (selected.size === btns.length) {
        selected.clear();
        selected.add(k);
      } else if (selected.has(k)) {
        if (selected.size === 1) btns.forEach(bb => bb.dataset.filter && selected.add(bb.dataset.filter));
        else selected.delete(k);
      } else {
        selected.add(k);
      }
      // alumni 由未選變已選 → 兩 subchip flag + class 都 reset，所有 B chip 重新顯示
      if (selected.has('alumni') && !hadAlumni) {
        subchipActive.host = true;
        subchipActive.employ = true;
        Object.values(subchipMap).forEach(c => c && c.classList.remove('subchip-inactive'));
      }
      apply(true);
    });
  });

  apply();

  // ── View morph（2026-08-25 單一節點遮罩架構，取代 2026-08-18 clone FLIP）──────
  // item＝單一節點：吞（自帶 cover）→ 全遮蔽時 reparent＋換形 → 純色塊接手飛行 → 落地掀開同一節點。
  // chrome（filter btn／欄標題）＝maskFlyChrome hidden-swap（DOM 不合併、視覺恆單一）。
  // 無對應（城市方塊/連線、非當頁 item、chevron、career chip）→ 沿用 buildMapExit/EnterTl 分階段進退場。
  // viewMorphing 宣告在 refreshFloatRunning 前（凍結 gate 讀）。
  /** @type {HTMLElement|null} */
  let morphLayer = null;
  function ensureMorphLayer() {
    if (morphLayer && morphLayer.isConnected) return morphLayer;
    morphLayer = document.createElement('div');
    morphLayer.id = 'atlas-morph-layer';
    main.appendChild(morphLayer);
    return morphLayer;
  }
  cleanupFns.push(() => {
    viewMorphing = false;
    resumeHueAfterMorph();
    floatThawEarly = false;
    if (morphLayer) { morphLayer.remove(); morphLayer = null; }
  });

  // 分階段節奏（user 2026-08-18；08-19 修=飛行合併同一波；08-27 修=靠攏也併同波）：
  // 不會出現的先消失（城市+線）→ 非第一頁靠攏+fade 與 filter、第一頁起飛**全同一波**
  // （user 08-27：靠攏 item 不需要先離開）→ chevron 最後；反向＝鏡像倒放
  const M_CITY_DUR   = 0.5;    // 正向：城市方塊掃出（也＝褪黑/擦色塊窗長）
  const M_LINE_DUR   = 0.35;   // 正向：城市線收完的時長（比方塊短＝線不會比方塊晚收完，10-01 嫌過的那個）
  // ⚠️ 2026-11-17：線、城市方塊、host 色塊（＋全體變黑）**同一刻起跑**（user「item 先出現，綫段、城市還有 chip 的底色一起 run 動畫」；
  // 取代 10-01「先線後點」＝線先收 0.35s 城市才動、11-04 城市併入變黑擦塊窗）。這一拍不在 morphToList 的時間軸裡：
  // buildMapPreExitTl，11-21 起跟國家底下那批出現同一刻起跑、兩個都跑完才配對建時間軸 → 下面三個「位移這拍」的起點從 0 算
  const M_FADE_START = 0;      // 非第一頁 chip 靠攏+fade＝Phase C（城市→decolorize→才位移，與 item 同波）
  const M_FADE_DUR   = 0.45;
  const M_FADE_RANGE = 0.25;   // fade 微 stagger 散開
  const M_NAV_START  = 0;      // 正向 Phase C：filter + item 同波起飛（同 M_ITEM_START＝城市→decolorize 後才動）
  const M_NAV_STEP   = 0;      // user 08-31 選 B：nav btn 不階梯、同一刻起飛＝同時到位（0.12 階梯拉開 ~0.48s 跟 option C 俐落感不搭）
  // 起飛波演進：1.0→0.3(option C 重疊)→M_CITY_DUR(緊接 decolorize)→線收完+M_CITY_DUR(user 08-31 三拍：
  // 城市/線先走[0,0.5]→全體變黑+擦色塊[0.5,1.0]→全黑無底色才位移[1.0,]；paired 起飛時已全黑＝flipFlyNode 補色 no-op）
  // 10-01 加「先線後點」後整體後移 M_LINE_DUR；11-04 城市併入變黑擦塊窗：線[0,0.35]→城市＋變黑擦塊[0.35,0.85]→位移[0.85,]；
  // 11-17 線也併進同一拍、整拍搬出時間軸（見上）
  const M_ITEM_START = 0;      // 位移等 城市離開 + decolorize+erase 都完成（user 08-31）＝前兩拍跑完才建時間軸，見上
  const M_ITEM_RANGE = 0.3;
  const M_COLOR_FADE = M_CITY_DUR;   // 彩→theme-fg 褪黑窗＝對齊 host 色塊掃除（user 08-31：item 變黑要跟色塊消失「同時同 ease」＝EASE.exitSoft，否則黑 item 夾雜殘留色塊很突兀）；paired 起飛後由 flipFlyNode --atlas-fly-c 續完
  // 反向 stage1：只在 list 出現的元素（item 副標 / 箭頭 / 未配對標題 / career）先清乾淨（user 08-30、09-01 副標併入）；
  //   回程波（item 飛回 + 標題 morph + 其餘 chip fade）都排在此之後＝正向「map-only 先退」的鏡像。
  //   副標／箭頭收場＝跟去程揭露同曲線同時長（DUR.reveal power3.out，見 switchToMap stage1）：0.55 時已收掉 ~91%，剩的被起飛換形藏掉看不出。
  //   ⚠️別改回「嚴格時間倒放」(power3.in＋窗拉到 DUR.reveal)：去程看不出在動的慢尾巴倒過來變成回程開頭的停頓＝user「好慢」（10-26 試過）
  const R_LIST_EXIT = 0.55;
  const R_ITEM_START = R_LIST_EXIT;   // 反向 stage2（user 09-02）：list 上的 item 與 title chip / 未配對散回「同波起飛」；原 +0.3 偏移＝flipFlyNode 內副標收合窗，副標 09-01 已移 phase1 先退→該偏移是殘留，移除
  const R_ITEM_RANGE = 0.3;
  const R_NAV_START  = R_LIST_EXIT;   // 反向：欄標題與 item 同波
  const R_NAV_STEP   = 0;      // user 08-31：回程 nav btn 也對齊正向＝同時到位（原 0.12 階梯，去程已設 0 故拉平）
  const R_FADE_START = R_LIST_EXIT;   // 反向：其餘 chip 散回+fade in＝R_ITEM_START 同波（08-27 鏡像）
  // 反向 stage3 bloom（user 09-04）：非 host item 到位後，全體 recolor（黑→彩色）＋ host 色塊 clip-in「一起現身」＝正向 exit「decolorize + 色塊 clip-out」的鏡像；
  //   ＝R_FADE_START＋M_FADE_RANGE＋CONVERGE_DUR(0.85，定義在下方)＝未配對 A/C 落地窗尾（晚到的 paired straggler 各自 onLand 自補、不卡此時點）
  const R_BLOOM = R_FADE_START + M_FADE_RANGE + 0.85;
  const R_INK_LEAD = 0.15;   // 回程 host 文字比色塊早 0.15s 起 fade（色塊 clip-in delay 此值；user 09-08，0.2→0.15）
  const R_CITY_START = R_BLOOM + R_INK_LEAD;   // 反向：城市跟 host 色塊 clip-in 同拍出現（user 2026-11-04，原壓軸在 bloom 之後）；線照舊等城市淡入完才畫
  // list 副標＋國家後綴逐筆擲上下（同一筆共用方向；user 2026-11-04 進退場都要，原固定由下）→ Map(el → ±110)
  const randomSubDirs = (/** @type {any[]} */ its) => {
    const m = new Map();
    its.forEach(it => {
      const dir = Math.random() < 0.5 ? 110 : -110;
      [...it._subsEl.querySelectorAll('.atlas-list-item-label'), ...it._span.querySelectorAll('.atlas-list-cc > span')].forEach(el => m.set(el, dir));
    });
    return m;
  };
  const NAV_ORDER = /** @type {Record<string, number>} */ ({ faculty: 0, alumni: 1, host: 2, employ: 3, partners: 4 });

  // ── 遮罩三段核心（單一節點架構）────────────────────────────
  const COVER_SHOWN_M = 'inset(0% 0% 0% 0%)';
  const CHROME_TEXT_OUT = 0.22;   // chrome 起飛前：文字 clip 收掉、box 上只剩純色塊
  const CHROME_TEXT_IN  = 0.32;   // chrome 落地後：文字以新形態 clip reveal 回 box（左→右閱讀方向）
  const FLY_DUR = DUR.slow;   // 色塊飛行
  const REVEAL_DUR = 0.4;     // 展（mask 掃開）
  const RESTORE_DUR = 0.7;    // restore-first：篩選回初始態的前置窗（filter 內部 clip/線動畫 ~0.65s）
  const RESTORE_ZOOM_DUR = 0.45;   // zoom/pan 復位時長＝也當 restoreDelay：退場敘事等 zoom 縮完那刻才起跑（user 09-08：放大切換時城市線「回到 default 才收」、不要 0.7 padding 的死時間讓線全冒出來乾等）

  /** 螢幕座標層生成純色塊（中心錨定）
   * @param {string} color @param {{cx:number,cy:number,w:number,h:number,rot:number}} box */
  function spawnMask(color, box) {
    const m = document.createElement('div');
    m.className = 'atlas-view-mask';
    m.style.backgroundColor = color;
    m.style.left = `${box.cx - box.w / 2}px`;
    m.style.top = `${box.cy - box.h / 2}px`;
    m.style.width = `${box.w}px`;
    m.style.height = `${box.h}px`;
    gsap.set(m, { rotation: box.rot || 0 });
    ensureMorphLayer().appendChild(m);
    return m;
  }

  /** B chip 底色 ghost：anchor 內墊「同位同色」色塊、span inline bg 即刻轉 transparent
   *  （像素相同＝無感換手）。呼叫端負責 clip tween 與 remove。三處共用：paired 正向起飛前掃出、
   *  unpaired 正向靠攏前掃出、paired 反向落地後掃入。
   *  ⚠️ ghost 必須放 stage anchor 內、不能進 #atlas-morph-layer（layer z60 > list view z50 會蓋住
   *  飛行文字；anchor 在 stage＝恆在文字下方，且跟著軌道/anchor 一起動）。
   *  bg 先還原 item.bgColor 再讀 computed：反向落地時 span bg 是 transparent（飛行中壓掉），
   *  且 mode3 等 CSS 覆寫下 computed 才與當下畫面同色。
   * @param {any} item @returns {HTMLElement} */
  function spawnBChipBgGhost(item) {
    const n = /** @type {HTMLElement} */ (item._span);
    if (item.bgColor) n.style.backgroundColor = item.bgColor;
    const g = document.createElement('div');
    g.style.cssText = 'position:absolute;pointer-events:none;';
    g.style.left = `${n.offsetLeft}px`;
    g.style.top = `${n.offsetTop}px`;
    g.style.width = `${n.offsetWidth}px`;
    g.style.height = `${n.offsetHeight}px`;
    g.style.backgroundColor = getComputedStyle(n).backgroundColor;
    g.style.transform = 'translate(-50%, -50%)';   // 同 .atlas-cat-b 置中；wobble 個別屬性照抄
    g.style.transformOrigin = '0 0';               // 同 .atlas-cat-b 繞視覺中心轉（atlas.css）
    g.style.translate = n.style.translate;
    // 色塊用該 chip 的靜態傾斜角消失（user 09-02）：B 直接取 _float.baseRot，不抄 n.style.rotate——
    // 後者可能被 hover 轉正(_straight)或清空成 0＝色塊「先回正才消失」。B 恆靜態不 wobble、baseRot 即其固定傾斜。
    g.style.rotate = (item.category === 'B' && item._float) ? `${item._float.baseRot.toFixed(2)}deg` : n.style.rotate;
    g.style.clipPath = COVER_SHOWN_M;
    item._anchor.insertBefore(g, n);
    n.style.backgroundColor = 'transparent';
    return g;
  }

  const FLIP_FLY_MAX = 1.0;     // 直飛距離加時上限（見 flipFlyNode 內 flyDur）
  const FLIP_FLY_MAX_LIST = 2.0; // map→list 正向 +1s（user 09-02：要看清楚 item 被 chip 拉著走的弧線軌跡）；回程 list→map 不動
  const FLY_ARC_BULGE = 0.5;    // 正向 item 飛行「朝欄頭鼓弧」強度（0=直線 1=控制點壓到欄頭）；ponytail: 常數旋鈕，太彎就降

  /** 節點本體直飛（2026-08-26 起 A/C；08-28 起 B 雙向也走此路、底色另由 spawnBChipBgGhost 接手）：
   *  swap 換形後以 FLIP 從舊形態盒補間位移＋縮放＋轉正到新形態落點，字色同步 彩↔theme-fg；
   *  chip 沒有的副標不參與飛行——正向落地後 onLand 原地 clip reveal、反向起飛前原地收回。
   *  對位基準＝nameBlock 左緣中點（兩形態共同文字起點）；套初值後量殘差再校正一次＝individual
   *  translate/rotate（wobble）與 transform compose 次序的誤差全被吸收。chip 形態置中靠 CSS
   *  translateY(-50%)（B＝translate(-50%,-50%)）→ 飛行期間由 gsap y/xPercent 代管、落地 clearProps 交還 CSS。
   * @param {any} item @param {number} delay @param {() => void} swapFn
   * @param {(() => void)|null} onLand @param {boolean} toList
   * @param {{x:number,y:number}|null} [ctrlPt] 正向專用：欄頭中心（螢幕座標）＝弧線控制點錨；給了才鼓弧、否則直線 */
  function flipFlyNode(item, delay, swapFn, onLand, toList, ctrlPt) {
    const tl = gsap.timeline({ delay });
    // 反向副標收合已移到 switchToMap phase1（跟箭頭一起先退）＝標題起飛時副標早已收乾淨；此處不再收
    tl.call(() => {
      if (destroyed) return;
      const n = /** @type {HTMLElement} */ (item._span);
      const nb = /** @type {HTMLElement} */ (item._nameBlock);
      // 量測／錨定／縮放全以「EN 名行」單一元素為基準（六輪定案，取代 nameBlock 盒）：
      // ①nameBlock 盒高被 host list 形態 min-height 2.6em 撐爆（單行 item 盒高 2× 字高＝字級暴脹）
      // ②行高的 line-height 係數兩形態不同＝殘 +6~7% 字符跳 ③chip 形態飛行中 nb 盒高逐顆膨脹不一
      // （36→41~48px、inline metrics 合成）＝盒中心錨定讓第一行上下跳 2~5px。
      // EN 行＝單行、無 min-height、兩形態幾何同構＝被精確釘住；縮放用 computed font-size 比
      // （字符嚴格連續）；中文行由流式跟隨（行距係數已對齊 1.3、殘差 ≤1px）
      const hEl = /** @type {HTMLElement} */ (item._enEl || item._zhEl || nb);
      const sRect = hEl.getBoundingClientRect();
      const srcC = { x: sRect.left + sRect.width / 2, y: sRect.top + sRect.height / 2 };
      const srcFs = parseFloat(getComputedStyle(hEl).fontSize) || hEl.offsetHeight;
      const srcH = toList ? srcFs * scale : srcFs;   // 未旋轉視覺字級（chip 吃 zoom）
      const srcW = toList ? hEl.offsetWidth * scale : sRect.width;   // 未旋轉視覺寬（chip 端 swap 前量；list 端無旋轉＝bbox 寬）
      const srcRot = toList ? inlineRotDeg(n) : 0;
      const fromColor = getComputedStyle(n).color;
      swapFn();
      const toColor = getComputedStyle(n).color;   // 新形態穩態字色（list=theme-fg／chip=inline accent、mode3 覆寫自動吸收）
      const zoomK = toList ? 1 : scale;            // gsap 局部 px → 螢幕 px（chip 在 zoom 容器內）
      const dRect = hEl.getBoundingClientRect();
      const dstC = { x: dRect.left + dRect.width / 2, y: dRect.top + dRect.height / 2 };
      // 長途依距離拉長：跨全螢幕仍吃固定 0.6s＝尖峰 ~5000px/s、小字肉眼跟不上
      // ＝user 08-26「沒到對應的地方直接跳走不見」；佔位吃對應上限恆涵蓋
      // toList（map→list）＝正向長弧、base+1s／上限 2s 看清軌跡；回程 list→map 維持原速（user 09-02 只正向）
      const flyBase = toList ? FLY_DUR + 1 : FLY_DUR;
      const flyCap  = toList ? FLIP_FLY_MAX_LIST : FLIP_FLY_MAX;
      const flyDur = Math.min(flyCap, flyBase + Math.hypot(srcC.x - dstC.x, srcC.y - dstC.y) / 3000);
      // 觸控（iPad 桌面排版）精簡版：幾百顆同時飛，clip-path 補間＝每幀 repaint、CSS var 補間＝每幀 style recalc、弧線＝逐幀 gsap.set；
      // 只留 transform 補間（合成層）→ 寬度裁切與字色落地瞬切、直線飛（user 2026-10-31「切換動畫超級吃力」）
      const lite = SCCDHelpers.isCoarsePointer();
      // 裁切鏈（wrapper/sub-col/col-items）由 .atlas-morphing CSS 統一放開，這裡不逐項動 overflow
      n.classList.add('atlas-flying');
      if (toList) {
        const subs = /** @type {HTMLElement[]} */ ([...item._subsEl.querySelectorAll('.atlas-list-item-label'), ...n.querySelectorAll('.atlas-list-cc > span')]);
        if (subs.length) gsap.set(subs, { yPercent: 110 });   // 副標（＋單列模式名稱後的國家）藏進遮罩、落地才 reveal
      }
      // 錨定「EN 行左緣中點」非盒中心（user 08-28 二輪「偏移一下才飛」，三輪擴到雙向）：
      // chip 形態行＝max-content 文字寬、list 形態行＝整欄寬，盒寬不同 → 盒中心對位會讓左對齊
      // 的文字在 swap 瞬間橫移 (欄寬−文字寬)/2；左緣＝兩形態共同的文字起點＝真正的連續錨
      // （旋轉下左緣中點＝bbox 中心 − 半寬×(cosθ, sinθ)；無旋轉端 cos0/sin0 自然退化成 rect 左緣）
      const dstRot = toList ? 0 : inlineRotDeg(n);
      const dstW = toList ? dRect.width : hEl.offsetWidth * zoomK;
      const sRad = srcRot * Math.PI / 180, dRad = dstRot * Math.PI / 180;
      const srcA = { x: srcC.x - (srcW / 2) * Math.cos(sRad), y: srcC.y - (srcW / 2) * Math.sin(sRad) };
      const dstA = { x: dstC.x - (dstW / 2) * Math.cos(dRad), y: dstC.y - (dstW / 2) * Math.sin(dRad) };
      const base = {
        transformOrigin: `${hEl.offsetLeft}px ${hEl.offsetTop + hEl.offsetHeight / 2}px`,
        // B chip 的 CSS 置中＝translate(-50%,-50%)，gsap inline transform 會蓋掉 CSS transform →
        // 回 chip 的飛行期間 xPercent 也要代管（A/C 只有 translateY(-50%)＝維持 yPercent 即可）
        xPercent: !toList && item.category === 'B' ? -50 : 0,
        yPercent: toList ? 0 : -50,
        scale: srcH / ((parseFloat(getComputedStyle(hEl).fontSize) || hEl.offsetHeight) * zoomK),
        rotation: toList ? srcRot : -inlineRotDeg(n),
        x: (srcA.x - dstA.x) / zoomK,
        y: (srcA.y - dstA.y) / zoomK,
      };
      // ⚠️ gsap.set 獨佔 transform 時會把 CSS individual `translate`/`rotate` 清成 `none`（實測；gsap
      //    偵測到個別屬性就接管、避免雙寫）。chip 端的 wobble 正是靠這兩個個別屬性 → 一被清掉，下面殘差就
      //    量在「無 wobble」的態、cRad 也讀成 gsap 反轉值而非 θ；等下一幀 tickFloat 把 wobble 寫回，其
      //    rotate 疊在**大位移的 gsap FLIP transform 外層**＝把整段起飛位移旋轉 θ、落點單幀暴跳最多 ~33px
      //    再開始飛（user「先旋轉及位移才飛」；此前誤判為 0~5px 殘差）。故先存 wobble、gsap.set 後補回。
      const wobTr = n.style.translate, wobRot = n.style.rotate;
      gsap.set(n, base);
      if (!toList) {
        // wobble 補回＝回到本區塊註解假設的合成態（個別 rotate θ 與 base 的 gsap 反轉 -θ 相消＝淨旋轉 0、
        // bbox 左緣中點＝視覺左緣中點），殘差就錨在「含 wobble」的態＝與飛行中 tickFloat 每幀維持的態一致
        // ＝零跳（B 的 rotate 靜態、tickFloat 不重寫，補回後整段飛行沿用＝落地保留傾斜）。
        if (wobRot) n.style.rotate = wobRot;
        if (wobTr) n.style.translate = wobTr;
        // list 端無 individual transform＝純 gsap 精確，跳過殘差＝每顆省一次同步 reflow（起飛更順）
        // ⚠️ 校正向量要先反旋轉 θ（個別 rotate）再寫入：合成序＝rotate(θ)·gsap transform，
        // gsap 的 x/y 軸活在 θ 旋轉座標系內，直接加螢幕 delta 會被 θ 轉走＝留 delta×θ 殘差。
        const chk = hEl.getBoundingClientRect();
        const ex = (srcA.x - chk.left) / zoomK;
        const ey = (srcA.y - (chk.top + chk.height / 2)) / zoomK;
        const cRad = inlineRotDeg(n) * Math.PI / 180;
        gsap.set(n, {
          x: base.x + ex * Math.cos(cRad) + ey * Math.sin(cRad),
          y: base.y - ex * Math.sin(cRad) + ey * Math.cos(cRad),
        });
      }
      // 寬度連續性（user 08-26 三輪）：長名在 chip（全寬單行）↔ list（欄寬截斷＋marquee）間換形
      // 會瞬間變寬/截斷＝眼睛跟丟像「跳走／原地出現」。飛行中行截斷停用（.atlas-flying CSS 開
      // overflow），改由節點 clip-path 從「起點可見寬」掃到「終點可見寬」（user 的「右側 mask
      // 往左裁」）；短名兩端同寬＝跳過。量測全用未縮放 local px（offsetWidth/clientWidth）。
      let widthClip = false;
      if (lite) { /* 不裁：落地交還行級 overflow */ } else if (toList) {
        let overhang = 0;
        nb.querySelectorAll('.atlas-list-name-en, .atlas-list-name-zh').forEach(line => {
          const inner = /** @type {HTMLElement} */ (line.firstElementChild);
          if (inner) overhang = Math.max(overhang, inner.offsetWidth - /** @type {HTMLElement} */ (line).clientWidth);
        });
        if (overhang > 2) {
          n.style.clipPath = `inset(0px ${-overhang}px 0px 0px)`;   // 起點＝全寬可見（含溢出欄外的字）
          widthClip = true;
        }
      } else {
        const clipR = n.offsetWidth - sRect.width / (base.scale * zoomK);
        if (clipR > 2) {
          n.style.clipPath = `inset(0px ${clipR}px 0px 0px)`;       // 起點＝只露 list 的截斷寬
          widthClip = true;
        }
      }
      if (widthClip) gsap.to(n, { clipPath: 'inset(0px 0px 0px 0px)', duration: flyDur, ease: EASE.move });
      if (toList) {
        // list 形態字色被 .atlas-as-list 的 !important fg 鎖死 → 走 --atlas-fly-c（.atlas-flying 規則讓位）
        n.style.setProperty('--atlas-fly-c', fromColor);
        if (!lite) gsap.to(n, { '--atlas-fly-c': toColor, duration: flyDur, ease: EASE.move });   // lite：finish 拿掉 var＝落地瞬切 list 字色
      } else {
        n.style.color = fromColor;   // 反向：飛行途中維持黑（theme-fg）；上色不在此/finish，交給 Stage-3 bloom（switchToMap R_BLOOM／straggler onLand）＝色與色塊一起現身（user 09-04）
      }
      const finish = () => {
        n.classList.remove('atlas-flying');
        n.style.removeProperty('--atlas-fly-c');
        n.style.clipPath = '';   // 寬度 clip 交還給行級 overflow（list）／全寬（chip），同寬無感
        gsap.set(n, { clearProps: 'transform,transformOrigin' });
        if (!toList) {
          // 反向不在此上色：色與 host 色塊在 Stage-3 bloom（switchToMap R_BLOOM／straggler 自己 onLand）一起現（user 09-04）；此處維持黑
          // ⚠️ clearProps 'transform' 會把 gsap.set 期間清成 none 的個別 rotate/translate 一併抹掉 →
          // 回 map 後 B 靜態傾斜掉光（實測 42 顆全變平＝flat 文字沿軌道 30fps 步進「上下抖」比傾斜更顯眼）；
          // 補回起飛前存的 wobble（B＝baseRot 靜態、A/C 下一幀 tickFloat 覆寫＝無害）
          if (wobRot && wobRot !== 'none') n.style.rotate = wobRot;
          if (wobTr && wobTr !== 'none') n.style.translate = wobTr;
        }
        if (onLand && !destroyed) onLand();
      };
      // 正向給了欄頭控制點＝x/y 沿 quadratic bezier 朝欄頭鼓弧（user 08-31「跟隨 nav btn 路徑、非整塊直線平移」）；
      // 控制點＝直線中點朝欄頭 local 位置拉 FLY_ARC_BULGE 比例＝溫和 bow（遠 row 也不暴衝成聚攏）。scale/rotation
      // 仍走 tween 本體（killTweensOf(n) 可中斷＝與直線版同一 kill 路徑）；x/y 用 tween.ratio 在 onUpdate 逐幀覆寫。
      if (toList && ctrlPt && !lite) {
        const sx = base.x, sy = base.y;                        // 起點 local（srcA − dstA）
        const hx = ctrlPt.x - dstA.x, hy = ctrlPt.y - dstA.y;  // 欄頭 local（終點錨 dstA 為原點）
        const cx = sx / 2 + (hx - sx / 2) * FLY_ARC_BULGE;     // 直線中點 → 欄頭 拉 bulge
        const cy = sy / 2 + (hy - sy / 2) * FLY_ARC_BULGE;
        const arc = gsap.to(n, {
          scale: 1, rotation: 0, duration: flyDur, ease: EASE.move,
          onUpdate: () => {
            const t = arc.ratio, mt = 1 - t;                   // eased 進度；終點 E=(0,0) 故省 t²·E 項
            gsap.set(n, { x: mt * mt * sx + 2 * mt * t * cx, y: mt * mt * sy + 2 * mt * t * cy });
          },
          onComplete: finish,
        });
      } else {
        gsap.to(n, {
          x: 0, y: 0, scale: 1, rotation: 0,
          xPercent: !toList && item.category === 'B' ? -50 : 0,
          yPercent: toList ? 0 : -50,
          duration: flyDur, ease: EASE.move,
          onComplete: finish,
        });
      }
    });
    tl.to({}, { duration: (toList ? FLIP_FLY_MAX_LIST : FLIP_FLY_MAX) + 0.05 });   // 佔位：飛行 tween 逃逸母 timeline（吃該向距離加時上限；分向否則回程白等 1s）
    return tl;
  }

  /** visibility:hidden 立即生效版：.anchor-nav-inner 帶 `transition: all var(--dur-fast)`（含
   *  visibility）→ 直接設 hidden 會被 transition 拖到 0.3s 後才翻面＝mask 已起飛、本體還留在
   *  原地「兩顆並存 → 閃一下消失」（user 08-26 系友/合作單位 btn；faculty 落點同位看不出）。
   *  關 transition 寫完 reflow 再還原，之後的 reveal transition 不受影響。
   * @param {HTMLElement} el */
  function hideInstant(el) {
    el.style.transition = 'none';
    el.style.visibility = 'hidden';
    void el.offsetWidth;
    el.style.transition = '';
  }

  /** chrome（filter btn ↔ 欄標題）box 恆存三段（user 08-26 定案，取代 淡入/掃開/自然滑入 三案）：
   *  ① src 文字 clip 收掉（box 上只剩純色塊）→ ② 純色塊無痕接手（色塊 vs 無字 chip 像素相同、
   *  瞬換不可見）飛到 dst 矩形 → ③ 落地瞬換 dst box、文字以新形態 clip reveal 回 box（四向隨機）。
   *  DOM 刻意不合併（filter btn 掛 ui_labels data-label-key 與 anchor-nav 結構，合併風險 > 收益）。
   * @param {HTMLElement} srcEl @param {number} srcRot @param {HTMLElement} dstEl @param {number} dstRot
   * @param {number} delay
   * @param {{onSwap?: () => void, onLand?: () => void, dstBoxFn?: () => {cx:number,cy:number,w:number,h:number}, maskClass?: string}} [opts]
   *   dstBoxFn＝自訂落點矩形（反向回 btn 用：inner 未 reveal 前帶 CSS translate，rect 不可信 → 用 btn 本體矩形）
   *   maskClass＝掛在飛行色塊上的額外 class（host/employ subchip 用＝mode3 半透明白，見 color.css .atlas-mask-ghost） */
  function maskFlyChrome(srcEl, srcRot, dstEl, dstRot, delay, opts = {}) {
    const flyDurC = opts.flyDur ?? FLY_DUR;   // 正向 map→list 傳長值＝title 跟 item 一起抵達（user 09-02）；回程/subchip 用預設
    // skipTextOut：文字擦除已由呼叫端在 Stage1 先做（跟副標/箭頭一起）→這裡跳過內建 text-out、色塊即刻起飛（user 09-04 回程）
    const textOutDur = opts.skipTextOut ? 0 : CHROME_TEXT_OUT;
    const tl = gsap.timeline({ delay });
    tl.call(() => {
      if (destroyed) return;
      const sr = srcEl.getBoundingClientRect();
      const srcTexts = /** @type {HTMLElement[]} */ ([...srcEl.children]);
      // 文字收攏也改 hero clip-reveal「滑動＋自遮罩」（user 09-01：全程不要 clip-path 原地擦除）；
      // 方向四向隨機、同一顆的各行同向，收與揭各抽一次（user 2026-11-21；原固定往下）
      // fromTo 顯式起點 NAV_CHIP_SHOWN 避免 gsap.to 從 computed none 補間 snap（見 memory）
      const outDir = pickNavDir();
      if (!opts.skipTextOut && srcTexts.length) srcTexts.forEach(t => gsap.fromTo(t, { ...NAV_CHIP_SHOWN },
        { ...navChipHidden(t, outDir), duration: CHROME_TEXT_OUT, ease: EASE.exitSoft, overwrite: true }));
      gsap.delayedCall(textOutDur, () => {
        if (destroyed) return;
        const m = spawnMask(getComputedStyle(srcEl).backgroundColor,
          { cx: sr.left + sr.width / 2, cy: sr.top + sr.height / 2, w: srcEl.offsetWidth, h: srcEl.offsetHeight, rot: srcRot });
        if (opts.maskClass) m.classList.add(opts.maskClass);
        hideInstant(srcEl);
        srcTexts.forEach(t => { gsap.killTweensOf(t); t.style.clipPath = ''; t.style.translate = ''; });   // 藏起後文字歸位（回程/下次直接可用）
        if (opts.onSwap) opts.onSwap();
        let dst;
        if (opts.dstBoxFn) {
          dst = opts.dstBoxFn();
        } else {
          const dr = dstEl.getBoundingClientRect();
          dst = { cx: dr.left + dr.width / 2, cy: dr.top + dr.height / 2, w: dstEl.offsetWidth, h: dstEl.offsetHeight };
        }
        gsap.to(m, {
          left: dst.cx - dst.w / 2, top: dst.cy - dst.h / 2,
          width: dst.w, height: dst.h, rotation: dstRot,
          duration: flyDurC, ease: EASE.move,
          onComplete: () => {
            const dstTexts = /** @type {HTMLElement[]} */ ([...dstEl.children]);
            // 文字改 hero clip-reveal「滑動＋遮罩」進場（user 09-01：不要 clip-path 原地擦除、要位移揭露）；
            // 每行各自 navChipHidden 藏在同一邊（四向隨機；父欄標題若旋轉、clip 在 local box 會跟著轉）→ 滑回歸位
            const inDir = pickNavDir();
            dstTexts.forEach(t => gsap.set(t, { ...navChipHidden(/** @type {HTMLElement} */(t), inDir), overwrite: true }));
            dstEl.style.visibility = '';
            if (opts.onLand && !destroyed) opts.onLand();
            m.remove();
            gsap.to(dstTexts, { ...NAV_CHIP_SHOWN, duration: CHROME_TEXT_IN, ease: EASE.enter, clearProps: 'clipPath,translate', stagger: 0.06 });
          },
        });
      });
    });
    tl.to({}, { duration: textOutDur + flyDurC + CHROME_TEXT_IN });
    return tl;
  }

  /** 解析 inline rotate 角度（style.rotate 個別屬性或 style.transform 的 rotate(..deg)）
   * @param {HTMLElement|null} el */
  function inlineRotDeg(el) {
    if (!el) return 0;
    const own = parseFloat(el.style.rotate);
    if (Number.isFinite(own)) return own;
    const m = /rotate\((-?[\d.]+)deg\)/.exec(el.style.transform || '');
    return m ? parseFloat(m[1]) : 0;
  }

  // 未配對 item「往所屬欄位靠攏」（user 08-26：原地 fade 沒有歸屬感）——只走 75% 路程、
  // 途中 fade 完＝聚攏的印象而非真的入列；反向鏡像（從欄位方向散回原位）
  const CONVERGE_FRACTION = 0.75;
  const CONVERGE_DUR = 0.85;                 // 反向（list→map 散回）用；正向見 convergeDur()
  // 未配對 fade＝「邊位移邊 fade」（user 09-03：別讓 item 快靠近 chip 才淡出＝opaque 一坨堆角落）：
  //   每 item 各自在起飛後 LEAD 就開始淡、DUR 淡完＝一路飄向 chip 同時漸淡、不 opaque 抵達。
  //   ⚠️ 綁各自 at（非全域單一時點）＝不會「還沒起飛就 fade」；⚠️ 用線性(ease 'none')＝opacity∝進度，
  //   別用 exitSoft(power2.in 慢起步)＝item 前段仍 opaque＝又像堆一坨。
  const UNPAIRED_FADE_LEAD = 0.3;    // 起飛後多久開始淡（小＝早開始；user 09-03 0.15→0.3）
  const UNPAIRED_FADE_DUR  = 0.6;    // 淡出時長（user 09-03 試過 1.0/0.7/0.8→0.6：早點定位後淡出也加快）
  // 未配對 drift 時長：曾對齊 paired（1.6~2.0s，base FLY_DUR+1/cap FLIP_FLY_MAX_LIST），user 09-03 要「早點定位」
  //   →給未配對自己一組較短 base/cap（比 paired 快抵達欄位）、仍依距離微調（近快遠慢）。
  //   ⚠️ 下限鎖 fade 收尾(LEAD+DUR)：drift 不能比 fade 早結束，否則 drift onComplete 的 clearProps 會在 item
  //   還可見時清 transform→彈回 anchor 中心（可見 snap）。要更快定位＝先縮小 fade(LEAD/DUR) 讓下限跟著降。
  const UNPAIRED_DRIFT_BASE = 1.0;
  const UNPAIRED_DRIFT_CAP  = 1.5;
  const convergeDur = (d) =>
    Math.max(UNPAIRED_FADE_LEAD + UNPAIRED_FADE_DUR,
      Math.min(UNPAIRED_DRIFT_CAP, UNPAIRED_DRIFT_BASE + (d ? Math.hypot(d.tx, d.ty) * CONVERGE_FRACTION : 0) / 3000));
  // user 09-02：未配對 item 靠攏途中淡出（趨勢過去→fade；曾暫關測純位移、確認 OK 後開回並拿掉開關）

  /** 未配對 item 靠攏目標＝所屬 list 欄的「title chip」位置（user 09-02：跟隨 title chip＝faculty 左上／host,employ 底部／partners 右上，欄標位置已自帶方位）
   * @param {any} item @returns {{tx:number,ty:number}|null} 螢幕 px 位移量 */
  function convergeDelta(item) {
    const key = item._listSubGroup || getItemCat(item);
    const catKey = key === 'alumni' ? 'host' : key;
    const col = listView.querySelector(`.atlas-list-col[data-category="${catKey}"]`);
    if (!col || !item._span) return null;
    // 錨＝該欄 title chip（alumni 走 group master 標題、其餘走欄自身 > titleblock 標題，同 colTitle 選法）；量不到退回欄框中心
    const titleEl = key === 'alumni'
      ? listView.querySelector('.atlas-list-group-label-col .atlas-list-col-title')
      : col.querySelector(':scope > .atlas-list-col-titleblock .atlas-list-col-title');
    const t = (titleEl || col).getBoundingClientRect();
    if (!t.width || !t.height) return null;
    const r = item._span.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    return {
      tx: (t.left + t.width / 2) - cx,
      ty: (t.top + t.height / 2) - cy,
    };
  }

  /** 正向 morph 位移前的那一拍（都在星雲上、跟 list 配對無關）：career／主持環收＋城市連線物理 retract＋
   *  城市方塊掃出＋全體文字褪成 theme-fg＋host 色塊擦掉（11-21 起全部 DUR.slow、不再各自隨機起跑；變黑要跟擦色塊同時同 ease＝user 08-31）**全部同一刻起跑**
   *  ——user 2026-11-17「item 先出現，綫段、城市還有 chip 的底色一起 run 動畫」（原本線先收完城市才動）。
   *  11-17 從 morphToList 的時間軸搬出來；11-21 起 switchToList 跟國家底下那批出現同一刻起跑，兩個都跑完才配對起飛。
   *  cityLines onUpdate 直呼 updateCityLineEndpoints → float 暫停時線仍會動 */
  function buildMapPreExitTl() {
    // 這一拍全部同長、同一刻起跑＝同時收完（user 2026-11-21「一起做動畫的 duration 要同步」）：長度跟國家底下那批 clip-reveal 一樣（atlas.css --dur-slow）
    const PRE = DUR.slow;
    const tl = gsap.timeline();
    tl.call(() => {
      if (destroyed) return;
      if (mapCareerCtrl) mapCareerCtrl.hide();
      animateRingEllipse(false, PRE);
    }, null, 0);
    cityLines.forEach(cl => {
      cl.hoveredEnd = Math.random() < 0.5 ? 'a' : 'b';
    });
    cityLines.forEach(cl => {
      tl.to(cl, {
        retractT: 1,
        duration: PRE,
        ease: EASE.enterSoft,
        // 'auto' 不能改回 true：true 是「建立當下」殺同 target 全部 tween，會把 restore-first
        // （applyCountriesGate）剛排的還原 tween 秒殺在半路（線停在殘值、切 list 時「還沒回復就被收起」）；
        // 'auto' 等首次 render 才清衝突 tween，clearDetail() 觸發的 setCityLineRetract 反向 tween 也照樣被清
        overwrite: 'auto',
        onUpdate: () => updateCityLineEndpoints(cl),
      }, 0);
    });
    // 城市方塊 clip-reveal 掃出（user：收起用 clip reveal 移除，取代 opacity fade；四向隨機、
    // 同 applyCountriesGate/map filter 的節點收合語彙）
    items.forEach(i => {
      if (i.category !== 'D' || !i._span || !i._anchor) return;
      const n = /** @type {HTMLElement} */ (i._span);
      n.style.clipPath = COVER_SHOWN_M;   // 起點全顯（idle 無 clip）
      tl.to(n, {
        clipPath: NODE_HIDE_INSETS[Math.floor(Math.random() * 4)],
        duration: PRE, ease: EASE.enterSoft,
        onComplete: () => { i._anchor.style.opacity = '0'; n.style.clipPath = ''; },   // 藏住後清 clip（回程 fade in 顯全塊）
      }, 0);
    });
    // 全 map item 文字統一漸變到 theme-fg（黑／inverse 白／mode3 前景）；dur＝PRE、ease exitSoft 對齊 host 色塊掃除。
    // 不逐幀補 color（user 2026-11-21 嫌卡）：~260 個名字每幀改 color＝每幀重算 ~4000 個元素的樣式＋重畫（實測 34～49ms／幀）→
    // 改 filter 走合成器（atlas.css .atlas-ink-dark／-light，stage 掛一個 class＝一次樣式寫入；逐顆 animate() 開頭多卡 ~80ms）：
    // 往黑＝brightness(1→0)、往白＝invert(1) brightness(1→0) invert(1)，跟 sRGB 線性插值是同一條（＝原本補 color 的樣子）；
    // 到點同一刻寫真 color、摘 class（畫面不變）。fg 不是純黑／白（mode3 調色中）才退回逐幀補 color
    // ⚠️ gsap 不能 interp CSS var 目標 → 先用隱形 probe 把 var(--theme-fg) 解成 concrete 色。
    // 回程各自還原 item.color（paired 靠 flipFlyNode 飛行補色、unpaired A/C 靠 buildMapEnterTl、unpaired B 靠 fade onComplete）
    const fadeSpans = items.filter(i => i._span && i.category !== 'D').map(i => i._span);
    // host 色塊（不論這頁飛不飛）：底色不溶——anchor 內墊同位 ghost 色塊接手（spawnBChipBgGhost），clip-reveal 隨機四向掃掉
    // （user 09-03：同城市方塊；色塊靜態、clip wipe 不像「先位移才消失」），留裸文字（已轉 theme-fg）在原地等位移那拍
    items.forEach(i => {
      if (i.category !== 'B' || !i._span || !i._anchor) return;
      tl.call(() => {
        if (destroyed) return;
        const g = spawnBChipBgGhost(i);   // ghost 先抄白底再加 class（否則抄到 transparent＝色塊沒得 clip）
        i._span.classList.add('atlas-b-exit');   // mode3：釋放本體白底黑字 !important＝ghost clip 掉時露白字（見 color.css）
        gsap.to(g, {
          clipPath: NODE_HIDE_INSETS[Math.floor(Math.random() * 4)],
          duration: PRE, ease: EASE.enterSoft, onComplete: () => g.remove(),
        });
      }, null, 0);
    });
    // 排在 host 色塊之後：spawnBChipBgGhost 逐顆讀位置＝每顆強制重算一次，filter 動畫先開跑的話每次都連 260 個名字一起算（開頭那一下 46→250ms）
    let inkClass = '', inkFg = '';
    tl.call(() => {
      if (destroyed || !fadeSpans.length) return;
      const probe = document.createElement('span');
      probe.style.cssText = 'position:absolute;visibility:hidden;color:var(--theme-fg)';
      document.body.appendChild(probe);
      inkFg = getComputedStyle(probe).color;
      probe.remove();
      inkClass = inkFg === 'rgb(0, 0, 0)' ? 'atlas-ink-dark' : inkFg === 'rgb(255, 255, 255)' ? 'atlas-ink-light' : '';
      if (inkClass) stage.classList.add(inkClass);
      else gsap.to(fadeSpans, { color: inkFg, duration: PRE, ease: EASE.exitSoft });
    }, null, 0);
    tl.call(() => {
      if (!inkClass) return;
      fadeSpans.forEach(s => { s.style.color = inkFg; });
      stage.classList.remove(inkClass);
      inkClass = '';
    }, null, PRE);
    return tl;
  }

  /** 星雲退場的位移這拍（morph 正向；spanItems=這頁沒配對到的 A/B/C；前兩拍見 buildMapPreExitTl）：
   *  非第一頁的 chip 往所屬欄位靠攏＋途中 fade（user 08-26）
   *  ⚠️ opacity 掛 _anchor 不掛 span：.atlas-name 有 CSS opacity transition，掛 span 會跟 GSAP 每幀打架；
   *  位移掛 span 的 gsap transform（xPercent/yPercent 代管 CSS 置中、wobble individual props 不衝突、收尾清掉）
   * @param {any[]} spanItems */
  function buildMapExitTl(spanItems) {
    const others = spanItems.filter(i => i.category !== 'D' && i._anchor);
    const tl = gsap.timeline();
    // 非第一頁內容往所屬欄位靠攏＋邊位移邊 fade out（微 stagger 散開）
    // ⚠️ 此處 convergeDelta 只用來 gate「有沒有對應欄」（null 判定＝結構性、跟 zoom 無關）；實際位移量由
    //    scheduleDrift 執行時（restore 後 scale 已回 0.78）重算——build 時 restore 的 zoom tween 還沒縮完
    //    （scale ~3），此刻讀的螢幕位移是放大態殘值，÷scale 後會讓 item 暴衝堆到角落（user 09-08：放大後切換飛錯位置）。
    const moves = others.map(i => ({ i, d: convergeDelta(i) }));
    // 未配對靠攏 drift（B / A・C 共用）：停頓期對 span 零寫入，Phase C(at) 接管幀量 rect 殘差校正＝從當下凍結
    //   視覺位置起飛、保留凍結傾斜(getRot)＝停頓期零位移、起跑零跳。⚠️「位移前抖一下」根因＝舊 fromTo 在起跑幀
    //   把 individual translate/rotate（wobble）清成 none→從乾淨中心彈一下再飄；量測校正吸掉合成序差＝零跳。
    //   getRot：B＝靜態 baseRot（讀 i._float，不抄 inline＝可能被 hover 轉正 0）；A/C＝凍結當下 wobble 角(inline)。
    const scheduleDrift = (i, at, xPct, getRot) => tl.call(() => {
      if (destroyed) return;
      const d = convergeDelta(i);   // 執行時（restore 後 scale=0.78）重量目標位移；build 時 zoom 未縮完會算成放大態殘值＝飛錯位置
      if (!d) return;
      const n = /** @type {HTMLElement} */ (i._span);
      const rot = getRot();
      const r0 = n.getBoundingClientRect();
      gsap.set(n, { x: 0, y: 0, xPercent: xPct, yPercent: -50, rotation: rot });
      const r1 = n.getBoundingClientRect();
      const ex = (r0.left - r1.left) / scale, ey = (r0.top - r1.top) / scale;
      gsap.fromTo(n,
        { x: ex, y: ey },
        { x: ex + d.tx * CONVERGE_FRACTION / scale, y: ey + d.ty * CONVERGE_FRACTION / scale,
          duration: convergeDur(d), ease: EASE.move,
          onComplete: () => gsap.set(n, { clearProps: 'transform' }) });
    }, null, at);
    moves.forEach(({ i, d }) => {
      const at = M_FADE_START + Math.random() * M_FADE_RANGE;
      if (i.category === 'B') {
        // 未配對 B：底色已在前兩拍擦掉（buildMapPreExitTl），這裡是裸文字（theme-fg）位移＋淡出
        tl.to(i._anchor, {
          opacity: 0, duration: UNPAIRED_FADE_DUR, ease: 'none',
          onComplete: () => {
            if (i.bgColor) i._span.style.backgroundColor = i.bgColor;   // 回程還原底色
            i._span.style.color = i.color;                              // 回程還原字色（空窗期暫著 theme-fg）
          },
        }, at + UNPAIRED_FADE_LEAD);
        if (d) scheduleDrift(i, at, -50, () => i._float ? i._float.baseRot : 0);   // B CSS 置中＝translate(-50%,-50%)
        return;
      }
      tl.to(i._anchor, { opacity: 0, duration: UNPAIRED_FADE_DUR, ease: 'none' }, at + UNPAIRED_FADE_LEAD);
      if (!d) return;   // 無對應欄（如 ec 佔位）→ 只 fade（無位移）
      scheduleDrift(i, at, 0, () => inlineRotDeg(i._span));   // A/C CSS 只 translateY(-50%)＝xPercent 0；保留凍結 wobble 角
    });
    if (!tl.duration()) tl.to({}, { duration: 0.01 });   // 空集合保底（onComplete / then 正常走）
    return tl;
  }

  /** 星雲分階段進場（morph 反向＝正向鏡像倒放；spanItems=未被 clone 接管者）：
   *  其餘 A/B/C chip fade in（R_FADE_START）→ D 城市跟 host 色塊同拍 fade in（R_CITY_START）→ 連線 draw
   *  init 把 anchors 壓到 opacity:0 / cityLines 縮點 / ring 隱形；onComplete 清 inline opacity
   * @param {any[]} spanItems */
  function buildMapEnterTl(spanItems) {
    const dItems = spanItems.filter(i => i.category === 'D' && i._anchor);
    const allOthers = spanItems.filter(i => i.category !== 'D' && i._anchor);
    // 未配對 host chip（B）：Stage2 裸文字（透明底）逐漸 fade in；色塊 clip-in + 上色留到 Stage3 bloom（switchToMap R_BLOOM）
    // ＝正向 exit「色塊 clip-out → 裸文字 drift+fade out」的鏡像倒放（user 09-04）。
    const bOthers = allOthers.filter(i => i.category === 'B');
    const others = allOthers.filter(i => i.category !== 'B');
    // init：anchors 全隱、cityLines 縮成點＋立即同步 path d（防 stage 顯示首幀閃 full line）
    [...dItems, ...others].forEach(i => { i._anchor.style.opacity = '0'; });
    // 未配對 A/C 回程：散回途中維持 theme-fg（黑），「到位才黑→彩色」（user 09-03）＝正向退場（黑→靠攏 fade out）
    // 的鏡像。先用隱形 probe 解 concrete theme-fg（gsap 不能 interp CSS var；同 exit Stage-1 decolorize 手法）。
    const _fgProbe = document.createElement('span');
    _fgProbe.style.cssText = 'position:absolute;visibility:hidden;color:var(--theme-fg)';
    document.body.appendChild(_fgProbe);
    const themeFg = getComputedStyle(_fgProbe).color;
    _fgProbe.remove();
    others.forEach(i => { i._span.style.color = themeFg; });   // 起飛前黑；到位才 tween 回 i.color（見 movesIn）
    bOthers.forEach(i => {
      i._anchor.style.opacity = '0';                   // 起點隱形，Stage2 裸文字逐漸 fade in（user 09-04）
      i._span.style.backgroundColor = 'transparent';   // 裸文字回來；色塊留到 Stage3 bloom clip-in（user 09-04：色塊用 clip reveal 非 fade）
      i._span.style.color = themeFg;                   // 黑；bloom 才 recolor（與 host 色塊一起現）
      i._span.style.clipPath = '';
      // span 可能殘留 exit 的 translate（fade 關時不 clearProps）→ 先清乾淨，否則回 map 停在趨勢位置
      gsap.set(i._span, { clearProps: 'transform' });
      // 靠攏 tween 接管 transform 時把個別 rotate 清成 none（未配對 B 不走 flipFlyNode 補不到）→
      // 補回靜態傾斜，否則回 map 變平＝文字上下抖更明顯（fresh 態全 42 顆都帶 baseRot）
      if (i._float) i._span.style.rotate = `${i._float.baseRot.toFixed(2)}deg`;
    });
    cityLines.forEach(cl => {
      // ⚠️必先殺 in-flight tween：list 裡 hover/移開 item（含點 layout 鈕瞬間的 mouseout）→ clearDetail →
      // setCityLineRetract(null) 起 retractT→0 的 draw 回 tween（DUR.medium）；下面只寫 retractT=1 不殺它，
      // 舊 tween 繼續跑＝回 map 首幀線被畫回來「突然先出現」（R_CITY_START 的壓軸 tween 要到回程尾段才 overwrite 得到）
      gsap.killTweensOf(cl);
      cl.hoveredEnd = Math.random() < 0.5 ? 'a' : 'b';
      cl.retractT = 1;
      updateCityLineEndpoints(cl);
    });
    // companyRingEllipse 起點：dasharray "0 1"（隱形），等 showCareer → animateRingEllipse(true) draw 回來
    companyRingEllipse.style.strokeDasharray = '0 1';
    companyRingEllipse.style.strokeDashoffset = '0';
    const tl = gsap.timeline({
      onComplete: () => {
        [...dItems, ...allOthers].forEach(i => { i._anchor.style.opacity = ''; });
      },
    });
    // 其餘內容鏡像：從所屬欄位方向散回原位、途中維持黑、逐漸 fade in（linear、跨整段位移＝正向「邊位移邊 fade out」
    // 的鏡像，user 09-04「不是一位移就全顯」）；上色留到 Stage3 bloom（switchToMap）與 host 色塊一起。
    const movesIn = others.map(i => ({ i, d: convergeDelta(i) }));
    movesIn.forEach(({ i, d }) => {
      const at = R_FADE_START + Math.random() * M_FADE_RANGE;
      tl.to(i._anchor, { opacity: 1, duration: UNPAIRED_FADE_DUR, ease: 'none' }, at);
      if (!d) return;
      tl.fromTo(i._span,
        { x: d.tx * CONVERGE_FRACTION / scale, y: d.ty * CONVERGE_FRACTION / scale, yPercent: -50 },
        { x: 0, y: 0, duration: CONVERGE_DUR, ease: EASE.move, onComplete: () => gsap.set(i._span, { clearProps: 'transform' }) },
        at);
    });
    // 未配對 host chip（B）：裸文字 Stage2 逐漸 fade in（同 A/C，user 09-04）；色塊 clip-in + 上色留到 Stage3 bloom（switchToMap R_BLOOM）
    bOthers.forEach(i => {
      const at = R_FADE_START + Math.random() * M_FADE_RANGE;
      tl.to(i._anchor, { opacity: 1, duration: UNPAIRED_FADE_DUR, ease: 'none' }, at);
    });
    // 城市 + 連線最後回來（gate 藏掉的國家線維持 1、不 draw 進空氣）
    // 先點後線（user 2026-10-01，正向「先線後點」的鏡像）：城市方塊全部淡入完（M_CITY_DUR＋隨機起跑 0.1）線才畫
    dItems.forEach(i => {
      tl.to(i._anchor, { opacity: 1, duration: M_CITY_DUR, ease: EASE.enterSoft }, R_CITY_START + Math.random() * 0.1);
    });
    if (countriesGateOn()) {
      cityLines.forEach(cl => {
        tl.to(cl, {
          retractT: cityLineRestT(cl),
          duration: M_CITY_DUR,
          ease: EASE.enterSoft,
          overwrite: true,
          onUpdate: () => updateCityLineEndpoints(cl),
        }, R_CITY_START + M_CITY_DUR + 0.1);
      });
    }
    if (!tl.duration()) tl.to({}, { duration: 0.01 });
    return tl;
  }

  function switchToList() {
    if (currentView === 'list' || viewMorphing) return;
    currentView = 'list';
    clearDetail();
    items.forEach(flushZFade);

    // 每次切 view 重置到第一頁（user 2026-08-18 定案）：morph 對應關係固定＝星雲 chip ↔ list 第一頁
    Object.keys(listPageState).forEach(k => { listPageState[k] = 0; });

    if (typeof gsap === 'undefined') {
      // 無動畫 fallback：瞬切（defer off → renderList 直接 reparent 節點）
      stage.style.display = 'none';
      stage.style.opacity = '';
      refreshFloatRunning();
      if (filterEl) filterEl.style.display = 'none';
      renderList();
      applyListFilter();
      listView.classList.add('visible');
      updateFilterBtnColors();
      return;
    }

    viewMorphing = true;
    pauseHueForMorph();
    floatThawEarly = false;
    refreshFloatRunning();   // 凍結 wobble（floatPausedAt 記點；回 map 收尾恢復時補償＝相位接續）
    main.classList.add('atlas-morphing');
    drainRevealTimers();
    if (introTween) introTween.kill();

    // ── restore-first（user 2026-08-25 定案）：有篩選/zoom → 先回初始星雲，再跑正常轉場敘事 ──
    let restoreDelay = 0;
    const filterDirty = selected.size < btns.length || subchipActive.host === false || subchipActive.employ === false;
    const zoomDirty = Math.abs(scale - defaultScaleAtlas) > 0.001 || Math.abs(tx) > 0.5 || Math.abs(ty) > 0.5;
    if (filterDirty) {
      btns.forEach(b => { if (b.dataset.filter) selected.add(b.dataset.filter); });
      subchipActive.host = true;
      subchipActive.employ = true;
      Object.values(subchipMap).forEach(c => c && c.classList.remove('subchip-inactive'));
      // currentView 已在函式開頭設 'list' → apply(true) 會分流到 applyListFilter、星雲 chip 永遠不會還原
      // （被篩掉的 chip 直接在 list 端憑空出現）→ 直呼 map 版做 restore 視覺；
      // slideReveal=true：restore 的 item 用 clip-reveal 位移滑入「飛回星雲」（user 2026-09-12），不用 clip-path 原地擦除
      btns.forEach(b => b.classList.toggle('active', selected.has(b.dataset.filter)));
      applyMapFilter(true, true);
      updateFilterBtnColors();
      syncCareer();
      restoreDelay = RESTORE_DUR;
    }
    if (zoomDirty) {
      const st = { s: scale, x: tx, y: ty };
      gsap.to(st, {
        s: defaultScaleAtlas, x: 0, y: 0, duration: RESTORE_ZOOM_DUR, ease: EASE.move,
        onUpdate: () => { scale = st.s; tx = st.x; ty = st.y; applyTransform(); },
      });
      // 退場等 zoom 縮完那刻起跑（非固定 0.7）；filter 也 dirty 時取較長者＝等兩者都回 default
      restoreDelay = Math.max(restoreDelay, RESTORE_ZOOM_DUR);
    }

    // ── 重活先做完、等畫面跟上，才開始動（2026-11-17 定案；user 連三輪「stagger／少了 fade／instant 的出現」的結論）──
    // renderList 的預量是一個 0.2～0.5s 的長幀；國家底下那批每顆是合成層、第一次顯示還要 raster（0.1～0.25s 畫不出新的一格）。
    // 補間排在這些上面＝只畫得出兩三格、看起來直接出現。所以順序＝（有篩選／zoom 先還原完）→ 預渲染 list＋把那批隱形地顯示出來
    // → 幀間隔回穩 → 那批 clip-reveal 出現＋線・城市方塊・chip 底色（＋全體變黑）同一刻一起跑（buildMapPreExitTl）→ 跑完才配對起飛（morphToList）。
    // 節奏＝user 2026-11-21「隱藏 item 出現、綫收起、chip 收起及顔色 fade 成黑色同步進行，然後就是飛過去」（11-17 是 item 先出完才跑後面那拍）。
    // 篩選還原在上面已排好（那時還沒放行＝還原只管一般 item）
    deferListNodes = true;
    const proceed = () => {
      if (destroyed) return;
      // 預渲染 list（defer：只建 slot 殼＋配對 ref，節點留星雲等吞）；pre-measure ghost（首次會實測 item 高後同步重渲染）
      // 要兩幀才落定、配對才查得到 live DOM——openGateForMorph 等的幀數已經超過
      renderList();
      applyListFilter();
      listView.classList.add('visible');
      listView.style.visibility = 'hidden';
      openGateForMorph(shown => {
        const pre = gsap.timeline();
        // 整批同起：四向隨機 clip-reveal（user 2026-11-18；11-17 是線性淡入）＝摘 .atlas-gate-out、CSS transition 接手（atlas.css，--dur-slow）。
        // 藏好那一態已在 openGateForMorph 等幀時 commit 過＝直接摘就起 transition
        const fade = shown.length ? DUR.slow : 0;
        if (fade) {
          shown.forEach(a => a.classList.remove('atlas-gate-out'));
          pre.call(() => shown.forEach(a => {
            a.style.removeProperty('--gate-lead');
            const nb = /** @type {HTMLElement|null} */ (a.querySelector('.atlas-item-nameblock'));
            if (nb) nb.style.willChange = '';
          }), null, fade);
        }
        // 那批出現跟線・城市方塊・chip 底色（＋全體變黑）同一刻起跑，兩個都跑完才起飛（user 2026-11-21：三拍併成兩拍）
        pre.add(buildMapPreExitTl(), 0);
        pre.call(() => { if (!destroyed) morphToList(0); }, null, DUR.slow);
        introTween = /** @type {any} */ (pre);   // 離頁/中斷 kill 用（morphToList 會換成它的時間軸）
      });
    };
    if (restoreDelay) gsap.delayedCall(restoreDelay, proceed); else proceed();
  }

  /** 正向 morph（單一節點遮罩三段）
   * @param {number} restoreDelay 時間軸開頭多留的前置窗；目前一律 0（前置窗改在 switchToList 點擊當下跑完，見那邊） */
  function morphToList(restoreDelay) {
    // ── 配對：defer build 掛在 wrapper 上的 _atlasItem（pre-measure rebuild 後查 live DOM 仍最新）──
    /** @type {{item:any, wrapper:HTMLElement, cat:string}[]} */
    const pairs = [];
    listView.querySelectorAll('.atlas-list-item-wrapper').forEach(w => {
      const it = /** @type {any} */ (w)._atlasItem;
      if (it && it._span) pairs.push({ item: it, wrapper: /** @type {HTMLElement} */ (w), cat: /** @type {HTMLElement} */ (w).dataset.category || '' });
    });
    const pairedItems = new Set(pairs.map(p => p.item));
    // 國家底下的 item 這時已全部在星雲上（switchToList 的 openGateForMorph）＝跟一般 item 同一套：這頁的飛、其餘往所屬欄靠攏

    // ── chrome 配對：3 主 btn + alumni master → 欄標題；host/employ subchip → 同名欄標題 ──
    /** @param {string} cat */
    // ⚠️ 限 > .atlas-list-col-titleblock：host 欄現在頂端還巢了 Alumni 的 .atlas-list-group-label-col（也含 .atlas-list-col-title）
    //    → 不限定會誤抓到 Alumni 標題；titleblock 才是該欄自己的欄標（host/employ 在欄底、faculty/partners 在頂端）
    const colTitle = (cat) => /** @type {HTMLElement|null} */ (listView.querySelector(`.atlas-list-col[data-category="${cat}"] > .atlas-list-col-titleblock .atlas-list-col-title`));
    const masterTitle = /** @type {HTMLElement|null} */ (listView.querySelector('.atlas-list-group-label-col .atlas-list-col-title'));
    /** @type {{srcEl:HTMLElement, srcRot:number, dstEl:HTMLElement, dstRot:number, key:string}[]} */
    const chromePairs = [];
    btns.forEach(b => {
      const inner = /** @type {HTMLElement|null} */ (b.querySelector('.anchor-nav-inner'));
      const dstEl = b.dataset.filter === 'alumni' ? masterTitle : colTitle(b.dataset.filter || '');
      if (!inner || !dstEl) return;
      const block = /** @type {HTMLElement|null} */ (dstEl.closest('.atlas-list-col-titleblock, .atlas-list-group-label-col'));
      chromePairs.push({ srcEl: inner, srcRot: inlineRotDeg(inner), dstEl, dstRot: inlineRotDeg(block), key: b.dataset.filter || '' });
    });
    if (selected.has('alumni')) {
      [['host', subchipMap.host], ['employ', subchipMap.employ]].forEach(([key, chip]) => {
        const chipEl = /** @type {HTMLElement|null} */ (chip);
        const dstEl = colTitle(/** @type {string} */ (key));
        if (chipEl && chipEl.offsetHeight > 0 && dstEl) {
          const block = /** @type {HTMLElement|null} */ (dstEl.closest('.atlas-list-col-titleblock'));
          chromePairs.push({ srcEl: chipEl, srcRot: inlineRotDeg(chipEl), dstEl, dstRot: inlineRotDeg(block), key: /** @type {string} */ (key) });
        }
      });
    }
    const pairedTitles = new Set(chromePairs.map(p => p.dstEl));

    // ── list 端初始藏（listView 即將轉可見）：配對標題等 mask 揭露、未配對標題一般進場、右箭頭跟副標同批次揭露 ──
    const allTitles = /** @type {HTMLElement[]} */ ([...listView.querySelectorAll('.atlas-list-col-title')]);
    const navItems = /** @type {HTMLElement[]} */ ([...listView.querySelectorAll('.atlas-list-nav-item')]);
    allTitles.forEach(t => { if (pairedTitles.has(t)) t.style.visibility = 'hidden'; });
    const restTitles = allTitles.filter(t => !pairedTitles.has(t));
    const restHidden = hidden4(restTitles);   // 藏與揭共用同一組方向（四向隨機）
    if (restTitles.length) gsap.set(restTitles, { ...restHidden, overwrite: true });
    // 右箭頭改 hero clip-reveal「位移＋自遮罩」進場（user 09-01：不要 clip-path 原地擦除）→ 藏「按鈕本體」（navChipHidden 自 clip、無需 wrapper）；
    // 方向四向隨機、藏與揭共用（navHid）
    const navHid = new Map();
    navItems.forEach(n => n.querySelectorAll('.atlas-list-nav-btn').forEach(btn => {
      const h = navChipHidden(/** @type {HTMLElement} */ (btn), pickNavDir());
      navHid.set(btn, h);
      gsap.set(btn, { ...h, overwrite: true });
    }));
    listView.style.visibility = '';
    // 右箭頭改「跟副標同批次一起揭露」（user 09-04：不再 per-欄落地分波，見下方 SUB_REVEAL_AT）；navShown 去重＝onComplete 補揭露變 no-op
    const navShown = new Set();
    const revealNav = (/** @type {Element|null|undefined} */ nav) => {
      if (!nav || navShown.has(nav)) return;
      navShown.add(nav);
      nav.querySelectorAll('.atlas-list-nav-btn').forEach(btn => gsap.fromTo(btn, navHid.get(btn) || navChipHidden(/** @type {HTMLElement} */ (btn), pickNavDir()),
        { ...NAV_CHIP_SHOWN, duration: MOTION.MIN, ease: EASE.enter, clearProps: 'clipPath,translate', overwrite: true }));
    };

    const master = gsap.timeline({
      onComplete: () => {
        if (destroyed || currentView !== 'list') return;
        stage.style.display = 'none';
        stage.style.opacity = '';
        deferListNodes = false;
        viewMorphing = false;
        resumeHueAfterMorph();
        refreshFloatRunning();   // stage 已藏 → 維持暫停（floatPausedAt 已記，回 map 恢復時補償）
        chromePairs.forEach(p => { p.srcEl.style.visibility = ''; });   // filterEl 即將藏，歸位無感
        pairs.forEach(p => { p.item._span.style.visibility = ''; });    // 保險（landing 已還原）
        btns.forEach(b => b.classList.remove('atlas-filter-revealed'));
        if (filterEl) filterEl.style.display = 'none';
        updateFilterBtnColors();
        // 未配對標題（subchip 收合等少見情境）一般進場
        if (restTitles.length) {
          gsap.fromTo(restTitles, restHidden,
            { xPercent: 0, yPercent: 0, duration: DUR.slow, ease: EASE.enter, clearProps: 'transform', overwrite: true });
        }
        // 右箭頭補揭露 backstop（正常已由 SUB_REVEAL_AT 批次揭露、navShown 去重＝no-op）
        navItems.forEach(revealNav);
        // 職業chip 已在 SUB_REVEAL_AT 批次 show（跟 title/副標/箭頭一起）；此處不再 onComplete 單獨出（user 09-04）
        applyListMarquee(listView);   // 節點落定後才量 marquee＋綁 hover 回彈
        main.classList.remove('atlas-morphing');
      },
    });
    introTween = /** @type {any} */ (master);   // 離頁/中斷 kill 用

    // 前兩拍（收線 → 城市方塊・全體變黑・擦 host 色塊）這時已在星雲上跑完（buildMapPreExitTl，switchToList 排的）：
    // 進到這裡全體已是 theme-fg 裸文字、城市與線都走了 → 時間軸從位移這拍開始。
    // 藏著的（就職 twin，openGateForMorph 留藏）沒東西可靠攏＝不排
    const unpairedExitItems = items.filter(i => i._span && !i._asList && !pairedItems.has(i) && !(i._anchor && i._anchor.classList.contains('atlas-filtered-out')));
    master.add(buildMapExitTl(unpairedExitItems), restoreDelay);

    // 第一頁 item + chrome 同波起飛（chrome 沿 NAV_ORDER 階梯、item 隨機散開）
    // A/C 無底色文字（user 08-26）：本體直飛（flipFlyNode）
    // B host 卡（user 08-28）：底色已在前兩拍擦掉，裸文字直飛（字色交給 flipFlyNode 飛行中補間，from＝theme-fg＝無縫）；
    // 反向鏡像＝文字先飛回、落地後底色沿來向 clip 進場（見 switchToMap）
    // （09-02：item 改直線 A→B，不再算欄頭弧線控制點 headerCtr）
    // 就職 twin（星雲上沒這顆，見 openGateForMorph）：不飛，起飛那拍直接進 list 槽、名行藏在遮罩下，跟副標同刻原地滑入
    /** @type {typeof pairs} */
    const twinRows = [];
    pairs.forEach(p => {
      if (p.item._twinHidden) { twinRows.push(p); return; }
      const flyAt = M_ITEM_START + Math.random() * M_ITEM_RANGE;
      // 副標＋右箭頭都改「全體同刻」批次揭露（見下方 SUB_REVEAL_AT）＝不跟各欄落地分波（user 09-04：副標要跟箭頭那批一起出現）
      master.add(flipFlyNode(p.item, restoreDelay + flyAt,   // 08-31：拿掉 +SWALLOW_DUR 前導（host ghost 已移 Phase B、不再需要起飛前導窗）＝再省 0.3s 停頓
        // ctrlPt=null＝直線 A→B（user 09-02 撤回 08-31 弧線 bow「有的 item 到位轉 curve」，flipFlyNode 弧線分支保留但不啟用）
        () => toListForm(p.item, p.wrapper, p.cat), undefined, true, null), 0);
    });
    const twinLines = (/** @type {HTMLElement} */ w) => /** @type {HTMLElement[]} */ ([...w.querySelectorAll('.atlas-list-line-clip > *')]);
    if (twinRows.length) master.call(() => {
      if (destroyed) return;
      twinRows.forEach(p => { toListForm(p.item, p.wrapper, p.cat); gsap.set(twinLines(p.wrapper), { yPercent: 110 }); });
    }, null, restoreDelay + M_ITEM_START);
    // 副標＋右箭頭全體同刻統一揭露＝**對齊 title tab reveal 文字的時刻**（user 09-04：副標要跟 title tab 文字揭露＋箭頭同時，
    // 不是等所有 item 落地的最晚時刻）。title 文字在 maskFlyChrome onComplete 揭露＝chrome delay(M_NAV_START，STEP 0 同刻)
    // ＋CHROME_TEXT_OUT＋flyDurC(FLY_DUR+1)。此刻 ≥ 全 item 起飛完(M_ITEM_START+M_ITEM_RANGE=0.3)＝副標 yPercent 已被 flipFlyNode 藏好、無 race。
    const SUB_REVEAL_AT = restoreDelay + M_NAV_START + CHROME_TEXT_OUT + (FLY_DUR + 1);
    const subDirs = randomSubDirs(pairs.map(p => p.item));
    const allSubs = [...subDirs.keys()];
    master.call(() => {
      if (destroyed) return;
      // 副標＋國家後綴＝各自遮罩內逐筆隨機上／下 clip-reveal（藏態 flipFlyNode 設 110、遮罩外換方向看不見）。force3D:false：GSAP 預設補間中用 translate3d 提升合成層，
      //   文字改對齊整數像素、結束回一般渲染又跳回小數座標＝「國家出現時左右抖一下」（user 2026-10-20，實測偏 0.155px）
      if (allSubs.length) gsap.fromTo(allSubs, { yPercent: (/** @type {number} */ _, /** @type {Element} */ el) => subDirs.get(el) },
        { yPercent: 0, duration: MOTION.MIN, ease: EASE.enter, clearProps: 'transform', overwrite: true, force3D: false });
      // 就職 twin 那列（名行＋副標）同刻原地滑入，每列上下隨機（同翻頁 playColEnterAnim）
      twinRows.forEach(p => gsap.fromTo(twinLines(p.wrapper), { yPercent: Math.random() < 0.5 ? 110 : -110 },
        { yPercent: 0, duration: MOTION.MIN, ease: EASE.enter, clearProps: 'transform', overwrite: true, force3D: false }));
      navItems.forEach(revealNav);   // 右箭頭跟副標同刻（navShown 去重＝onComplete 補揭露變 no-op）
      if (listCareerCtrl) listCareerCtrl.show({ delay: 0 });   // 職業chip 併入同批＝跟 title/副標/箭頭一起（user 09-04：不要 onComplete 最後單獨出）
    }, null, SUB_REVEAL_AT);
    chromePairs.forEach(p => {
      // flyDur: FLY_DUR + 1＝與 item 正向長弧同基準（flipFlyNode toList 亦 FLY_DUR+1）→ title 跟 item 同時間定位（user 09-02）
      master.add(maskFlyChrome(p.srcEl, p.srcRot, p.dstEl, p.dstRot,
        restoreDelay + M_NAV_START + (NAV_ORDER[p.key] ?? 0) * M_NAV_STEP, {
          flyDur: FLY_DUR + 1,
          // mode3 只有 host/employ 兩顆 subchip 的飛行色塊改半透明白（user 09-08）；class 恆掛、規則限 body.mode-color
          maskClass: (p.key === 'host' || p.key === 'employ') ? 'atlas-mask-ghost' : undefined,
        }), 0);
    });
    // subchip 跨切換不收合（user 08-25）：ctrl 恆 visible=true——list 期間靠 filterEl display:none
    // 隱藏即可；回程 showCareer 對 subchip 冪等 no-op、chip 佔位不塌＝Partners btn 不跳位
  }

  function switchToMap() {
    if (currentView === 'map' || viewMorphing) return;
    // ⚠️動畫路徑「不」在此清 .atlas-b-exit：mode3 host 要飛行/靠攏期保持透明底白字（不先上色塊），
    // 到位 bloom 時色塊 clip-in 才恢復白底黑字（bloomItem onComplete 逐顆移 class＝色塊與變色一起）。

    if (typeof gsap === 'undefined') {
      // 無動畫 fallback：無 bloom → 直接清 class（B 立即恢復白底黑字）
      items.forEach(i => { if (i.category === 'B' && i._span) i._span.classList.remove('atlas-b-exit'); });
      // 無動畫 fallback：瞬切（節點撤回星雲 anchor）
      currentView = 'map';
      gateOpenAll = false;   // 國家底下的 item：下面 apply() 直接藏回去
      if (listCareerCtrl) { listCareerCtrl.destroy(); listCareerCtrl = null; }
      evacuateListNodes(listView);
      stage.style.display = '';
      stage.style.opacity = '';
      refreshFloatRunning();
      listView.classList.remove('visible');
      if (filterEl) filterEl.style.display = '';
      scale = defaultScaleAtlas;
      tx = 0; ty = 0;
      applyTransform();
      apply();
      btns.forEach(b => b.classList.add('atlas-filter-revealed'));
      syncCareer();
      return;
    }

    currentView = 'map';
    viewMorphing = true;
    pauseHueForMorph();
    main.classList.add('atlas-morphing');
    drainRevealTimers();
    if (introTween) introTween.kill();
    if (listCareerCtrl) listCareerCtrl.hide({ delay: 0 });   // stage1：list-only（career）先清，領先回程波（R_LIST_EXIT）

    // ── 星雲復位（zoom 初始態）＋顯示；wobble 維持凍結（refreshFloatRunning gate viewMorphing）──
    scale = defaultScaleAtlas;
    tx = 0; ty = 0;
    applyTransform();
    stage.style.display = '';
    if (filterEl) filterEl.style.display = '';
    Object.values(subchipMap).forEach(c => { if (c) c.style.visibility = ''; });
    gateOpenAll = false;   // 國家底下的 item：下面 apply() 先全部藏回去，這頁的那幾顆再放出來當落點（見 gatedFly）
    apply();   // filter active class / anchors 顯隱同步（全開狀態、切 list 時已 restore）

    // ── 配對：當下頁的 list 形態節點（翻頁後＝當下頁；查 live DOM）──
    /** @type {any[]} */
    const flyItems = [];
    listView.querySelectorAll('.atlas-name.atlas-as-list').forEach(n => {
      const it = itemByIdMap.get(/** @type {HTMLElement} */ (n).dataset.itemId || '');
      if (it) flyItems.push(it);
    });
    const pairedItems = new Set(flyItems);
    // 吞之前先剝 marquee dual-copy 歸零（否則 cover 縮寬/遮罩量測吃到兩倍 inner 寬）
    flyItems.forEach(resetMarqueeState);
    // 翻頁後的當頁 item 可能是正向退場的「未配對」＝anchor 被寫了 opacity:0 → 現在要當 paired
    // 飛回，先還原 anchor 可見（span 還在 list、anchor 是空殼＝立即清無感），否則落地進隱形
    // anchor＝環上 chip 變少（user 08-28）
    flyItems.forEach(it => { it._anchor.style.opacity = ''; });
    // 國家底下的 item（user 2026-11-17「回來的過程中淡出，不用定位之後再淡出」）：這頁的那幾顆照樣飛回星雲上的位置、邊飛邊淡出、
    // 落地就藏回去（下方 flyItems 那段）→ anchor 先放出來當落點；其餘的不出來——去程褪黑的字色、靠攏淡出留下的 opacity 在這裡還原
    items.forEach(it => {
      if (!it._gated || !it._anchor) return;
      it._gateOut = 0;
      // 就職 twin（_twinHidden）：星雲上沒這顆＝不放落點、不飛回，list 那列原地收（見下 flyItems）
      if (pairedItems.has(it) && !it._twinHidden) { it._anchor.classList.remove('atlas-filtered-out'); placeGatedNow(it); return; }
      gsap.killTweensOf(it._anchor, 'opacity');
      it._anchor.style.opacity = '';
      if (it._span) it._span.style.color = it.color;
    });

    // chrome 反向：3 主 btn + alumni master + host/employ subchip ← 欄標題；
    // 階梯＝正向 NAV_ORDER 鏡像（partners→employ→host→alumni→faculty）
    const masterTitleR = /** @type {HTMLElement|null} */ (listView.querySelector('.atlas-list-group-label-col .atlas-list-col-title'));
    /** @type {{srcEl:HTMLElement, srcRot:number, dstBtn:HTMLElement, inner:HTMLElement, dstRot:number, backIdx:number}[]} */
    const chromePairsR = [];
    btns.forEach(b => {
      const srcEl = b.dataset.filter === 'alumni'
        ? masterTitleR
        : /** @type {HTMLElement|null} */ (listView.querySelector(`.atlas-list-col[data-category="${b.dataset.filter}"] > .atlas-list-col-titleblock .atlas-list-col-title`));
      const inner = /** @type {HTMLElement|null} */ (b.querySelector('.anchor-nav-inner'));
      if (!srcEl || !inner) return;
      const block = /** @type {HTMLElement|null} */ (srcEl.closest('.atlas-list-col-titleblock, .atlas-list-group-label-col'));
      chromePairsR.push({ srcEl, srcRot: inlineRotDeg(block), dstBtn: b, inner, dstRot: inlineRotDeg(inner), backIdx: 4 - (NAV_ORDER[b.dataset.filter || ''] ?? 0) });
    });
    // subchip 反向也 mask 飛回（user 08-25 跨切換不收合、落地即打開狀態）：src=同名欄標題、
    // dst=chip 本體（未收合、layout 佔位中、先藏到 mask 落地揭露——filterEl 已顯示，不藏會 t=0 閃現）
    /** @type {{srcEl:HTMLElement, srcRot:number, chip:HTMLElement, dstRot:number, backIdx:number}[]} */
    const subchipPairsR = [];
    [['host', subchipMap.host], ['employ', subchipMap.employ]].forEach(([key, chip]) => {
      const chipEl = /** @type {HTMLElement|null} */ (chip);
      const srcEl = /** @type {HTMLElement|null} */ (listView.querySelector(`.atlas-list-col[data-category="${key}"] > .atlas-list-col-titleblock .atlas-list-col-title`));
      // 未展開（intro 被中斷）→ 不飛，收尾 showCareer 的 ctrl.show 冪等 fallback 會補展開
      if (!chipEl || chipEl.offsetHeight === 0 || !srcEl) return;
      const block = /** @type {HTMLElement|null} */ (srcEl.closest('.atlas-list-col-titleblock'));
      chipEl.style.visibility = 'hidden';
      subchipPairsR.push({ srcEl, srcRot: inlineRotDeg(block), chip: chipEl, dstRot: inlineRotDeg(chipEl), backIdx: 4 - (NAV_ORDER[/** @type {string} */ (key)] ?? 0) });
    });
    const pairedTitleEls = new Set([...chromePairsR, ...subchipPairsR].map(p => p.srcEl));

    // ── 未配對星雲元素分階段進場（anchors 壓 0 / 線縮點；paired 的 anchor 是空殼不受影響）──
    const enterTl = buildMapEnterTl(items.filter(i => i._span && !pairedItems.has(i) && !i._gated));   // 國家底下的 item 回來是藏著的、不進場

    const master = gsap.timeline({
      onComplete: () => {
        if (destroyed || currentView !== 'map') return;
        listView.classList.remove('visible');
        listView.style.visibility = '';
        chromePairsR.forEach(p => { p.srcEl.style.visibility = ''; });   // 標題歸位（renderList 下次重建）
        subchipPairsR.forEach(p => { p.srcEl.style.visibility = ''; p.chip.style.visibility = ''; });   // 保險（落地已揭露）
        btns.forEach(b => b.classList.add('atlas-filter-revealed'));     // 落地已加；漏網補上
        stage.style.opacity = '';
        viewMorphing = false;
        syncGateByFilter();   // filter 只剩就職／合作開著＝落定後國家底下的 item 再 clip-reveal 放出來（morph 中照舊全藏）
        resumeHueAfterMorph();
        refreshFloatRunning();   // 恢復 float（通常 floatThawEarly 已提前解凍＝no-op；補償在解凍當下做）
        floatThawEarly = false;
        resumeRingFlow();   // 保險：B 飛行 tween 被砍、沒走到最後一顆 onLand 也不會整圈凍住（已放＝no-op）
        // 收尾補 career chip + ring（subchip 已飛回且 ctrl 恆 visible → show() 冪等 no-op；
        // 僅 intro 被中斷、subchip 從未展開的邊角才會由此 fallback 展開）
        const subchipT = /** @type {any} */ (setTimeout(() => {
          if (selected.has('alumni')) showCareer({ stagger: SUBCHIP_STAGGER });
        }, SUBCHIP_GAP + 200));
        revealTimers.push(subchipT);
        main.classList.remove('atlas-morphing');
      },
    });
    introTween = /** @type {any} */ (master);
    master.add(enterTl, 0);

    // Stage 3 bloom（user 09-04）：非 host item 到位後，全體 recolor（黑→彩色）＋ host 色塊 clip-in「一起現身」
    // ＝正向 exit「decolorize + 色塊 clip-out」的鏡像倒放。bulk 在 R_BLOOM 同步；晚到的 paired straggler 各自 onLand 自補。
    let bloomed = false;
    // mode3 host bloom 用：色塊(ghost)clip-in 時文字色由 theme-fg(頁對比白)tween 到 theme-fg-inverse(色塊對比黑)＝與色塊「一起變色」。
    // base !important 擋 gsap 直接改 color → 走 .atlas-b-bloom 的 color:var(--atlas-b-ink) 繞過、tween 該 var。probe 解 concrete 色。
    const _bwProbe = document.createElement('span');
    _bwProbe.style.cssText = 'position:absolute;visibility:hidden;color:var(--theme-fg)';
    document.body.appendChild(_bwProbe);
    const themeFgC = getComputedStyle(_bwProbe).color;
    _bwProbe.style.color = 'var(--theme-fg-inverse)';
    const themeFgInvC = getComputedStyle(_bwProbe).color;
    _bwProbe.remove();
    const R_INK_DUR = M_CITY_DUR;   // mode3 文字白→黑 fade dur＝跟色塊同 0.5s（user 09-08）；ease 走 exitSoft(power2.in)、色塊走 power2.out＝回程唯一帶「不同 ease」的元素
    const bloomItem = (i) => {
      gsap.to(i._span, { color: i.color, duration: M_COLOR_FADE, ease: EASE.enterSoft, overwrite: 'auto' });   // standard/inverse 補色（黑→彩色）；mode3 被 !important 擋、改由 .atlas-b-bloom var tween 上色
      if (i.category === 'B') {   // host 色塊 clip-in（ghost 隨機四向掃入＝exit clip-out 鏡像）
        // mode3：飛行/靠攏期 .atlas-b-exit＝透明底白字（保持顏色、不先上色塊，user 09-04）。bloom＝移 exit→spawn ghost(抄真色塊色 theme-fg)→
        // 掛 .atlas-b-bloom（透明底＋文字走 --atlas-b-ink），色塊 clip-in 同時把 ink 由白 tween 到黑＝色塊出來時一起變色。
        i._span.classList.remove('atlas-b-exit');
        const g = spawnBChipBgGhost(i);
        i._span.style.setProperty('--atlas-b-ink', themeFgC);   // 起手＝白（續 flight 白字無縫）
        i._span.classList.add('atlas-b-bloom');
        // 文字白→黑 fade：t=0 起跑（比色塊早 R_INK_LEAD 0.1s）；dur 0.5s、ease exitSoft(power2.in、慢起快收)＝與色塊 power2.out 不同曲線（user 09-08）
        gsap.to(i._span, { '--atlas-b-ink': themeFgInvC, duration: R_INK_DUR, ease: EASE.exitSoft });
        gsap.fromTo(g, { clipPath: NODE_HIDE_INSETS[Math.floor(Math.random() * 4)] },
          { clipPath: COVER_SHOWN_M, duration: M_CITY_DUR, ease: EASE.enterSoft, delay: R_INK_LEAD,   // 色塊 clip-in 晚 0.1s（文字先 fade）；power2.out、0.5s＝跟去程 clip-out 同曲線同速（user 09-08）
            onComplete: () => {   // cleanup 綁「較晚完成」的色塊 tween（0.6s＞文字 0.5s）＝ghost 撐到色塊+文字都到位才清；綁短的會讓 ghost 提早移、色塊 clip 中途消失
              i._span.classList.remove('atlas-b-bloom');   // 恢復 base !important（白底黑字）＝與 var tween／ghost 終態同、無縫
              i._span.style.removeProperty('--atlas-b-ink');
              i._span.style.backgroundColor = i.bgColor || '';   // standard/inverse 還原底色（mode3 被 !important 蓋、無害）
              g.remove();
            } });
      }
    };
    // host 圈等飛回的 B 卡片全部落定才轉（user 2026-10-27）：解凍 wobble 時先凍 ring，最後一顆 B onLand 才放
    let bFlying = flyItems.filter(it => it.category === 'B').length;
    // 當下頁 item 飛回＝全類本體直飛（黑、B 裸文字）；到位才 bloom（bulk 在 R_BLOOM／晚到自補）＝色與色塊一起、不在飛行中上色
    flyItems.forEach(it => {
      const delay = R_ITEM_START + Math.random() * R_ITEM_RANGE;
      if (it._twinHidden) {   // 就職 twin：不飛回，名行原地滑出（同翻頁退場）→ 收完換回 chip 形、留在藏著的 anchor
        const lines = /** @type {HTMLElement[]} */ ([...it._span.querySelectorAll('.atlas-list-line-clip > *')]);
        master.to(lines, { yPercent: Math.random() < 0.5 ? 110 : -110, duration: DUR.medium, ease: EASE.exit, overwrite: true,
          onComplete: () => { if (destroyed) return; toChipForm(it); it._span.style.color = it.color; } }, delay);
        return;
      }
      const swapFn = it.category === 'B'
        ? () => { toChipForm(it); it._span.style.backgroundColor = 'transparent'; }   // B 飛行中裸文字（色塊 bloom 才 clip-in）
        // 國家底下的 item：起飛就開始淡、最短的飛行時長內淡完＝邊飛邊淡出（線性，同未配對靠攏的淡法）
        : it._gated ? () => { toChipForm(it); gsap.to(it._anchor, { opacity: 0, duration: FLY_DUR, ease: 'none', overwrite: true }); }
        : () => toChipForm(it);
      master.add(flipFlyNode(it, delay, swapFn, () => {
        if (it._gated) {   // 落地就藏回去；飛行途中是黑的 → 字色還原（之後被國家點開要是彩色），不跟大家 bloom
          gsap.killTweensOf(it._anchor, 'opacity');
          it._anchor.classList.add('atlas-filtered-out');
          it._anchor.style.opacity = '';
          it._span.style.color = it.color;
          return;
        }
        if (bloomed) bloomItem(it);
        if (it.category === 'B' && --bFlying === 0) resumeRingFlow();
      }, false), 0);
    });
    // 全類直飛＝落點跟著 anchor 補間（gsap x/y 疊在 anchor 座標上）、無 mask 預量落點約束 →
    // 起手即解凍 wobble（原「不可早於 mask 落地」限制隨 maskFlyNode 退場）；host 圈另凍到 B 落定
    if (flyItems.length) {
      master.call(() => {
        if (destroyed || currentView !== 'map') return;
        floatThawEarly = true;
        refreshFloatRunning();
        // ⚠️ 必須在 refreshFloatRunning 補償 floatStart 之後才凍：凍結期間量的 now 會超前畫面相位＝放開時整圈跳
        if (bFlying > 0) pauseRingFlow();
      }, null, 0.05);
    }
    // bulk bloom：R_BLOOM 一次同步（跳過還在飛的 straggler＝其 onLand 見 bloomed 後自補、於各自到位時 bloom）
    master.call(() => {
      if (destroyed || currentView !== 'map') return;
      bloomed = true;
      // 跳過還在飛的 straggler（.atlas-flying，其 onLand 自補）＋還沒起飛的 paired（仍 .atlas-as-list list 形態——
      // 若 R_BLOOM 被調到 ≤ 最大起飛 delay（R_ITEM_START＋R_ITEM_RANGE）就會遇到：無此 guard 會對還在 list 的節點誤上色+ghost 位置錯）
      items.filter(i => i._span && i.category !== 'D' && !i._gated   // 國家底下的 item 不上色：飛回的落地就藏、其餘本來就藏著
        && !i._span.classList.contains('atlas-flying')
        && !i._span.classList.contains('atlas-as-list')).forEach(bloomItem);
    }, null, R_BLOOM);
    // subchip 飛回：落地即打開狀態（maskFlyChrome onComplete 揭露 visibility）
    // skipTextOut＝文字已在 Stage1 跟副標/箭頭一起擦除、只留色塊；色塊 fly 落在 R_NAV_START＝跟配對 item 同波（user 09-04）
    subchipPairsR.forEach(p => {
      // maskClass＝mode3 subchip 飛行色塊半透明白（同正向，user 09-08）
      master.add(maskFlyChrome(p.srcEl, p.srcRot, p.chip, p.dstRot, R_NAV_START + p.backIdx * R_NAV_STEP, { skipTextOut: true, maskClass: 'atlas-mask-ghost' }), 0);
    });
    // chrome 反向（合作單位→就職→主持→系友→老師 鏡像階梯）；落地揭露 btn（關 transition 防 0.5s 滑入）
    // skipTextOut＝title 文字已在 Stage1 擦除只留色塊；色塊 fly 落在 R_NAV_START＝跟配對 item 一起飛（user 09-04）
    chromePairsR.forEach(p => {
      master.add(maskFlyChrome(p.srcEl, p.srcRot, p.inner, p.dstRot, R_NAV_START + p.backIdx * R_NAV_STEP, {
        skipTextOut: true,
        dstBoxFn: () => {
          const r = p.dstBtn.getBoundingClientRect();   // btn 遮罩窗本體不動＝revealed inner 落點
          return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: p.inner.offsetWidth, h: p.inner.offsetHeight };
        },
        // 落地：inner 關 transition 即時定位（色塊→無字 box 要像素同位無痕瞬換；0.9s 自然滑入
        // ＝重播 intro 進場，user 打回）；文字 reveal 由 maskFlyChrome 統一的 clip 左→右進場負責
        onLand: () => {
          p.inner.style.transition = 'none';
          p.dstBtn.classList.add('atlas-filter-revealed');
          void p.inner.offsetWidth;
          requestAnimationFrame(() => { p.inner.style.transition = ''; });
        },
      }), 0);
    });

    // stage1（phase1）：只在 list 出現的元素（item 副標 yPercent、未配對標題 yPercent、箭頭 clip-reveal 滑出）在 t=0
    // 先清乾淨，領先回程波（R_ITEM_START）＝正向「map-only 元素先退」的鏡像（user 08-30；09-01 副標併入此拍）
    // 只收「即將飛回的當頁 item」副標（非全 listView，避免掃到 off-screen 量測 ghost）；
    // 全體同刻一起收（撤 stagger＝user 09-04：正向一起現、回程也要一起消）；跟去程揭露同曲線同時長（user 10-26「跟去的一樣」）＝
    // 一點就動、速度感同去程。副標在 item span 內、起飛換 chip 形就隱藏：R_LIST_EXIT 時已收 ~91%，尾巴被藏掉看不出
    const subExitDirs = randomSubDirs(flyItems);
    if (subExitDirs.size) {
      gsap.to([...subExitDirs.keys()], { yPercent: (/** @type {number} */ _, /** @type {Element} */ el) => subExitDirs.get(el), duration: DUR.reveal, ease: EASE.enter, overwrite: true, force3D: false });   // 同上：不提升合成層＝收起不抖
    }
    const yTargets = /** @type {HTMLElement[]} */ ([...listView.querySelectorAll('.atlas-list-col-title')])
      .filter(el => !pairedTitleEls.has(el));
    if (yTargets.length) {
      gsap.to(yTargets, {
        ...hidden4(yTargets),   // 四向隨機（user 2026-11-21）；±110：貼遮罩邊的 ±100 在斜遮罩上反鋸齒留 1px 細線（user 2026-10-27）
        duration: DUR.slow, ease: EASE.exitSoft, overwrite: true,
      });
    }
    // 右箭頭離場改 hero clip-reveal（位移＋自遮罩）四向隨機（user 09-01 全站不要 clip-path 原地擦除、11-21 四向）
    // ⚠️ 動 btn 本體不動 .atlas-list-nav-item wrapper；必用 fromTo 顯式起點 NAV_CHIP_SHOWN（gsap.to 從 computed 補間會 snap，同 maskFlyChrome）
    const navExitBtns = /** @type {HTMLElement[]} */ ([...listView.querySelectorAll('.atlas-list-nav-item .atlas-list-nav-btn')]);
    // 箭頭去程跟副標同批（revealNav）→ 回程同副標：同曲線。去程 2026-12-12 起走全站速度規則（MOTION.MIN）；回程的 DUR.reveal 不跟（尾巴被起飛蓋掉，見上）
    navExitBtns.forEach(btn => gsap.fromTo(btn, { ...NAV_CHIP_SHOWN },
      { ...navChipHidden(btn, pickNavDir()), duration: DUR.reveal, ease: EASE.enter, overwrite: true }));
    // paired title/subchip 的「文字」clip-reveal 擦除、只留色塊（user 09-04）；色塊留給下方 maskFlyChrome(skipTextOut) 於 R_NAV_START 跟配對 item 一起飛。
    // 時點＝起飛前剛好收完（去程「色塊落地→文字揭露」的倒放）；排在 t=0 會讓色塊空著等完整個副標收場窗
    [...chromePairsR, ...subchipPairsR].forEach(p => {
      const dir = pickNavDir();   // 四向隨機、同一顆的各行同向（同 maskFlyChrome）
      /** @type {HTMLElement[]} */ ([...p.srcEl.children]).forEach(t => gsap.fromTo(t, { ...NAV_CHIP_SHOWN },
        { ...navChipHidden(t, dir), duration: CHROME_TEXT_OUT, ease: EASE.exitSoft, delay: R_NAV_START - CHROME_TEXT_OUT, overwrite: true }));
    });
    return;
  }

  if (layoutBtn) {
    // view 切換膠囊（user 2026-10-19）：active 半邊底＝隨機三原色；hover inactive 半邊抽「跟 active 不同」的一色＝膠囊同時兩色，
    // 點下去沿用該色成新 active（不跳色）。點 active 半邊＝無效
    const opts = /** @type {HTMLElement[]} */ ([...layoutBtn.querySelectorAll('.atlas-layout-opt')]);
    const colorOf = o => o.style.getPropertyValue('--layout-bg');
    const pickOther = o => {
      const avoid = colorOf(opts.find(x => x !== o));
      const pool = SCCDHelpers.ACCENT_COLORS.filter(c => c !== avoid);
      o.style.setProperty('--layout-bg', pool[Math.floor(Math.random() * pool.length)]);
    };
    opts[0].style.setProperty('--layout-bg', hintColor);   // 同直式轉向提示字卡的顏色（init 開頭已寫過，這裡是同一色）
    // 兩格一體：hover inactive 格＝整顆轉新角、離開保持（同 arrow-spin 語意＋取角）；active 格 hover 不轉。
    // 不用 bindArrowSpin：它的角度狀態綁在單一元素，兩格各綁會各記各的角
    // 從當下角度抽（進場 showLayoutBtn 也會寫角）
    const spinCap = () => { layoutBtn.style.rotate = `${randomSpinAngle(parseFloat(layoutBtn.style.rotate) || 0)}deg`; };
    const hoverSpin = SCCDHelpers.isDesktopLayout();
    opts.forEach(o => {
      o.addEventListener('mouseenter', () => {
        if (o.classList.contains('is-active')) return;
        pickOther(o);
        if (hoverSpin) spinCap();
      });
      o.addEventListener('click', () => {
        const view = o.dataset.view;
        if (view === currentView) return;
        if (!hoverSpin) spinCap();   // 觸控沒 hover → 點下去才轉
        if (!colorOf(o) || colorOf(o) === colorOf(opts.find(x => x !== o))) pickOther(o);   // 觸控沒 hover
        // 手機：list ↔ 星雲；switch* 自帶 morph 守衛，被擋時 currentView 不變 → 下面照 currentView 同步
        if (isMobileAtlas) { if (view === 'list') switchToMobileList(); else switchToMobileMap(); }
        else if (view === 'list') switchToList();
        else switchToMap();
        opts.forEach(x => {
          const on = x.dataset.view === currentView;
          x.classList.toggle('is-active', on);
          x.setAttribute('aria-pressed', String(on));
        });
      });
    });
  }

  // ── 手機星雲模式（user 2026-06-12）──────────────────────────────
  // map 佈局是 init 時以當下尺寸算的（不隨 resize 重排，桌面同樣行為），整片置中可平移視角，先以可瀏覽為準。
  // 直式不提供星雲（user 2026-10-27/28，推翻 07-09「直向也走圓點星雲」）：直式 map view＝轉向提示蓋著（CSS 直式才顯示）、
  //   stage 收起＝停 float rAF；左下切換鈕照留、list 照常可看（switchToMobileList 設 hidden）。跨 gate 轉向由 orientation-reload 重載。
  //   提示元素只在 atlas 頁 HTML（待機 overlay 沒有）→ 待機照走星雲。
  function syncMobileMapOrientation() {
    if (!isMobileAtlas || currentView !== 'map') return;
    if (rotateHint) rotateHint.hidden = false;
    stage.style.display = (isPortraitDotAtlas && rotateHint) ? 'none' : '';
    refreshFloatRunning();
  }

  // 手機星雲＝純瀏覽：list 的單選分類不過濾星雲、全部顯示——除了國家底下的 item（點國家才出，見 gateHidden）
  function showAllMobileMapItems() {
    items.forEach(item => { if (item._anchor) item._anchor.classList.toggle('atlas-filtered-out', gateHidden(item)); });
    allLines.forEach(le => syncLineDisplay(le.line));
  }

  // 手機星雲進／出場的時間軸（去 list、回星雲互相打斷時先 kill 對方）
  /** @type {any} */
  let mobileMapTl = null;
  function switchToMobileMap() {
    if (currentView === 'map') return;
    currentView = 'map';
    clearDetail();
    syncMobileListCareer();   // 職業 chip 跟 list 一起收
    updateGateSubVisibility(true);   // 主持／就職鈕也是

    // list 出場（同 playListExit 視覺：lines yPercent 滑出 + chevron clip 收）跑完才換畫面
    // — 直式（轉向提示）跟橫式（星雲）都要有出場，不能瞬切（user 2026-06-13）
    const finalize = () => {
      evacuateListNodes(listView);   // 單一節點：list 形態節點先撤回星雲 anchor，星雲才有內容可顯示
      listView.classList.remove('visible');
      if (filterEl) filterEl.style.display = 'none'; // 星雲模式收起分類 tab，只留 layout btn 可返回
      updateGateSubVisibility(); // 橫向 gate：alumni 子分頁鈕跟著收
      // 手機星雲 = 純瀏覽：全部 chip 顯示（list 的單選分類不過濾星雲）
      showAllMobileMapItems();
      // 重置 zoom 參數回預設視圖（同桌面 switchToMap；user 2026-07-07「跟桌面版的做法一樣」）
      // applyTransform 內的 text-zoom 同步會一併把文字模式收回圓點模式
      scale = defaultScaleAtlas;
      tx = 0; ty = 0;
      applyTransform();
      syncMobileMapOrientation();
      playHintEnter();
      // 星雲進場（stage 顯示中才播）＝出場（switchToMobileList）的鏡像：國家方塊／主持色塊四向 clip-reveal 進、
      // 其餘 item 淡入，都到了城市線才畫回來（先點後線）
      if (typeof gsap !== 'undefined' && stage.style.display !== 'none') {
        if (mobileMapTl) mobileMapTl.kill();
        const tl = mobileMapTl = gsap.timeline();
        const fadeAnchors = [];
        items.forEach(item => {
          // 藏著的（國家底下沒點開的 item）不用進場
          if (!item._span || !item._anchor || item._gated || item._anchor.classList.contains('atlas-filtered-out')) return;
          if (item.category === 'D') {
            item._anchor.style.opacity = '';
            tl.fromTo(item._span, { clipPath: NODE_HIDE_INSETS[Math.floor(Math.random() * 4)] }, {
              clipPath: COVER_SHOWN_M, duration: M_CITY_DUR, ease: EASE.enterSoft,
              onComplete: () => { item._span.style.clipPath = ''; },
            }, Math.random() * 0.1);
          } else if (item.category === 'B') {
            item._anchor.style.opacity = '';
            bChipRevealTween(item._span, randomBDir(), 'show', { duration: M_CITY_DUR, tl, position: Math.random() * 0.1 });
          } else fadeAnchors.push(item._anchor);
        });
        tl.fromTo(fadeAnchors, { opacity: 0 }, { opacity: 1, duration: M_CITY_DUR, ease: EASE.enterSoft, clearProps: 'opacity' }, 0);
        cityLines.forEach(cl => {
          gsap.killTweensOf(cl);
          cl.retractT = 1;
          updateCityLineEndpoints(cl);
          tl.to(cl, { retractT: cityLineRestT(cl), duration: 0.55, ease: EASE.enterSoft, onUpdate: () => updateCityLineEndpoints(cl) }, M_CITY_DUR + 0.1);
        });
      }
    };
    // 分類 tab 一起收（同其他頁底 bar 整條進出、不逐顆；user 2026-10-29）
    drainRevealTimers();
    btns.forEach(b => b.classList.remove('atlas-filter-revealed'));
    if (typeof gsap === 'undefined') { finalize(); return; }
    const exitLines = linesInView(/** @type {HTMLElement[]} */ ([
      ...listView.querySelectorAll('.atlas-list-line-clip > *'),
      ...listView.querySelectorAll('.atlas-list-col-title'),
    ]));
    const exitNavs = /** @type {HTMLElement[]} */ ([...listView.querySelectorAll('.atlas-list-nav-item .atlas-list-nav-btn')]);
    if (exitLines.length === 0 && exitNavs.length === 0) { finalize(); return; }
    let done = 0;
    const total = (exitLines.length > 0 ? 1 : 0) + (exitNavs.length > 0 ? 1 : 0);
    const onOne = () => { if (++done >= total) gsap.delayedCall(0.1, finalize); };
    if (exitLines.length > 0) {
      gsap.to(exitLines, {
        ...listExitHidden(exitLines),   // ±110：貼遮罩邊的 ±100 在斜遮罩上反鋸齒留 1px 細線（user 2026-10-27）
        duration: DUR.slow, ease: EASE.exitSoft, overwrite: true, onComplete: onOne,
      });
    }
    if (exitNavs.length > 0) {
      // 右箭頭退場＝hero clip-reveal 四向隨機滑出（同 switchToMap 桌面；user 2026-09-29「出場應該是 clip reveal」）
      gsap.fromTo(exitNavs, { ...NAV_CHIP_SHOWN }, {
        ...navHidden4(exitNavs),
        duration: DUR.slow, ease: EASE.exitSoft, overwrite: true, onComplete: onOne,
      });
    }
  }

  function switchToMobileList() {
    if (currentView === 'list') return;
    currentView = 'list';
    tapClose();   // 說明卡開著切 list＝卡片跟著退場（同桌面 switchToList；user 2026-11-05）
    if (typeof gsap !== 'undefined' && hintShown()) {
      freezeHintEnter();
      gsap.to(hintParts, {
        ...hidden4(hintParts), duration: DUR.slow, ease: EASE.exitSoft, stagger: 0.05, overwrite: true,
        onComplete: () => {
          if (currentView !== 'list') return;   // 退場中又切回星雲
          rotateHint.hidden = true;
          finishSwitchToMobileList();
        },
      });
      return;
    }
    if (rotateHint) rotateHint.hidden = true;
    // 星雲出場（stage 顯示中才播），跑完才切 list。user 2026-11-17「跟 pc 的一樣」＝桌面切 list 前那拍（buildMapPreExitTl）
    // 同一套：國家方塊／主持色塊四向 clip-reveal 收、其餘 item（圓點／名字）淡出、城市線點到點收回，同一刻起跑。
    // 原本每顆一律 clip-path 擦除。藏起＝anchor opacity 0（回星雲的進場還原）
    if (typeof gsap !== 'undefined' && stage.style.display !== 'none') {
      if (mobileMapTl) mobileMapTl.kill();
      const tl = mobileMapTl = gsap.timeline();
      cityLines.forEach(cl => {
        cl.hoveredEnd = Math.random() < 0.5 ? 'a' : 'b';
        tl.to(cl, { retractT: 1, duration: M_LINE_DUR, ease: EASE.enterSoft, overwrite: 'auto', onUpdate: () => updateCityLineEndpoints(cl) }, 0);
      });
      const fadeAnchors = [];
      items.forEach(item => {
        // 國家底下的 item 不跑：點開著的那批已由上面 tapClose 收掉
        if (!item._span || !item._anchor || item._gated || item._anchor.classList.contains('atlas-filtered-out')) return;
        const hide = () => { item._anchor.style.opacity = '0'; };
        if (item.category === 'D') {
          item._span.style.clipPath = COVER_SHOWN_M;
          tl.to(item._span, {
            clipPath: NODE_HIDE_INSETS[Math.floor(Math.random() * 4)], duration: M_CITY_DUR, ease: EASE.enterSoft,
            onComplete: () => { hide(); item._span.style.clipPath = ''; },
          }, Math.random() * 0.1);
        } else if (item.category === 'B') {
          bChipRevealTween(item._span, randomBDir(), 'hide', { duration: M_CITY_DUR, tl, position: Math.random() * 0.1, onComplete: hide });
        } else fadeAnchors.push(item._anchor);
      });
      tl.to(fadeAnchors, { opacity: 0, duration: M_CITY_DUR, ease: EASE.exitSoft }, 0);
      tl.call(() => {
        if (currentView !== 'list') return;   // 出場期間又切回 map → 放棄本次切換收尾
        finishSwitchToMobileList();
      }, undefined, M_CITY_DUR + 0.15);
      return;
    }
    finishSwitchToMobileList();
  }

  function finishSwitchToMobileList() {
    stage.style.display = 'none';
    refreshFloatRunning();   // 手機回 list：暫停 rAF
    if (filterEl) filterEl.style.display = '';
    listView.classList.add('visible');
    // 系友分頁的主持／就職鈕、職業 chip：跟分類 tab 同一刻進場（user 2026-11-17）
    updateGateSubVisibility(true);
    syncMobileListCareer();
    // 分類 tab 重新滑入：init 時已 reveal 過（class 還在）→ 從 display:none 出來直接落定、沒進場（user 2026-10-29）。
    //   先摘 class＋commit 藏起態，再一起加回（同其他頁底 bar 一次進場、不逐顆；user 2026-10-29）
    drainRevealTimers();
    btns.forEach(b => b.classList.remove('atlas-filter-revealed'));
    if (filterEl) void filterEl.offsetHeight;
    btns.forEach(b => b.classList.add('atlas-filter-revealed'));
    // 星雲模式期間可能轉向過 → 以當前 viewport 重 render 顯示中的欄
    listView.querySelectorAll('.atlas-list-col').forEach(col => {
      const colEl = /** @type {HTMLElement} */ (col);
      if (colEl.style.display === 'none') return;
      const cat = /** @type {string} */ (colEl.dataset.category);
      renderListPage(colEl, cat, listPageState[cat] || 0, true);
      if (typeof gsap !== 'undefined') playColEnterAnim(colEl, cat, 0);
    });
  }

  // ── 手機：init 直接進 list view ─────────────────────
  // 不走 switchToList（那是「map 收場 → list 進場」的編排，手機 init 沒有 map 可收）；
  // filter btn 留著當底部分類 tab（CSS 移位）
  if (isMobileAtlas) {
    // 手機（直向 + 橫向 gate）預設星雲圓點（user 2026-07-09「atlas 做成跟橫向手機一樣」，直向對齊橫向）、
    // layout btn 切 list。stage 加 .atlas-dot-mode → 圓點/zoom CSS 生效（class gate，直向橫向共用一套）。
    // list DOM 先建好（switchToMobileList 只重渲染可見欄，空 DOM 會切出白畫面）；不跑 apply()——
    // applyMapFilter 會把非 faculty chip 全藏，星雲要全 chip 純瀏覽。跨 gate 轉向由 orientation-reload 重載。
    currentView = 'map';
    stage.classList.add('atlas-dot-mode');
    // 圓點輪流亮（user 2026-11-05「一次不需要 render 那麼多點、每次隨機輪流閃爍幾個」）：圓點態只亮一部分，
    // 每隔 DOT_SWAP_MS 隨機挑 DOT_SWAP_N 顆互換（亮的熄、熄的亮；淡入淡出＋文字態／被點亮的照常顯示在 atlas.css .atlas-dot-off）。
    // 主持環 co chip、國家方塊不參與。ponytail: 三個數字是手感旋鈕
    const DOT_SHOW_FRAC = 0.15, DOT_SWAP_N = 4, DOT_SWAP_MS = 700;   // 11-06 0.5→0.25（user「還是有點太多」）、11-17 →0.15（user「數量可以更少」）
    // 國家底下的 item 也不參與：平常藏著（佔名額＝亮的點變少）、點開國家時要整批都在
    const dotPool = SCCDHelpers.shuffle(items.filter(it => it._anchor && it.category !== 'D' && !it._gated && !it._anchor.classList.contains('atlas-anchor-co')));
    const dotsOn = dotPool.splice(0, Math.round(dotPool.length * DOT_SHOW_FRAC)), dotsOff = dotPool;
    dotsOff.forEach(it => it._anchor.classList.add('atlas-dot-off'));
    const dotTimer = setInterval(() => {
      if (document.hidden || currentView !== 'map' || stage.style.display === 'none') return;
      // 放大停著不動時節點還在漂（主持環沿橢圓流、合作單位會換位）：文字區域跟著重算，不然流出中間的還是字、流進來的還是點／矩形
      if (textZoomOn) syncTextRegion();
      for (let k = 0; k < DOT_SWAP_N && dotsOn.length && dotsOff.length; k++) {
        const i = Math.floor(Math.random() * dotsOn.length), j = Math.floor(Math.random() * dotsOff.length);
        const a = dotsOn[i], b = dotsOff[j];
        a._anchor.classList.add('atlas-dot-off');
        b._anchor.classList.remove('atlas-dot-off');
        dotsOn[i] = b; dotsOff[j] = a;
      }
    }, DOT_SWAP_MS);
    cleanupFns.push(() => clearInterval(dotTimer));
    // 橫向手機：mode3 鉛筆在這頁往左開（可視高只有三百多，往上長會頂到 menu 鈕；mode-color-panel.css／.js 看 body.mcp-left）
    if (SCCDHelpers.isLandscapePhone() && !standbyRoot) {
      const setMcpLeft = (/** @type {boolean} */ on) => {
        document.body.classList.toggle('mcp-left', on);
        window.dispatchEvent(new Event('mcp:axis'));
      };
      setMcpLeft(true);
      cleanupFns.push(() => setMcpLeft(false));
    }
    // 只要 list 的欄先建好：節點留在星雲（defer＝只建空殼；整份搬進還藏著的 list＝星雲整片不見、init 也白做工）。
    // 之後切 list（finishSwitchToMobileList）／切分頁都會重渲染該欄、再搬進去
    deferListNodes = true;
    renderList();
    deferListNodes = false;
    applyListFilter();          // list 只顯示預設 faculty 欄（layout btn 切過去才顯示）
    updateFilterBtnColors();    // tab active 樣式（switchToMobileList 顯示時直接可用）
    btns.forEach(b => b.classList.toggle('active', selected.has(b.dataset.filter)));
    if (filterEl) filterEl.style.display = 'none';   // 分頁 tab 只在 list view 顯示
    ensureGateSubBtns();   // alumni 子分頁鈕：橫向／iPad 兩顆、直向一顆切換 chip（進 list 的系友分頁才出來）
    // Filter 段尾的 apply()（單選 ['faculty']）已把 B 環/em/partners chip 全藏 → 補回全 chip 純瀏覽
    // （同 switchToMobileMap finalize；user 2026-07-07「那一環的內容不見了」）
    showAllMobileMapItems();
    syncMobileMapOrientation();   // 提示進場已在 init 開頭播（見檔頭「直式轉向提示」）
    // 轉向重載要留在當前狀態（user 2026-11-19「旋轉之後變成 map view，應該保持 list view」；機制見 ui/orientation-restore.js）：
    // view／分類／系友子分頁。list＝直接切好（不播星雲退場；手機沒有 intro 可等）。只在 routed 頁（待機紙的星雲不存不讀）
    if (!standbyRoot) {
      keepOnOrientationReload('atlas', () => ({ view: currentView, cat: [...selected][0] || 'faculty', sub: gateAlumniSub }));
      const saved = takeOrientationRestore('atlas');
      if (saved) {
        if (saved.cat && btns.some(b => b.dataset.filter === saved.cat)) { selected.clear(); selected.add(saved.cat); }
        if (saved.sub === 'host' || saved.sub === 'employ') { gateAlumniSub = saved.sub; syncGateSubActive(); }
        btns.forEach(b => b.classList.toggle('active', selected.has(b.dataset.filter)));
        updateFilterBtnColors();
        applyListFilter();
        if (saved.view === 'list') {
          currentView = 'list';
          if (rotateHint) rotateHint.hidden = true;
          finishSwitchToMobileList();
          // 切換膠囊同步到 list 那半（同 click handler：active 半邊要有自己的三原色、跟另一半不同色）
          const opts = layoutBtn ? /** @type {HTMLElement[]} */ ([...layoutBtn.querySelectorAll('.atlas-layout-opt')]) : [];
          const listOpt = opts.find(o => o.dataset.view === 'list'), mapOpt = opts.find(o => o.dataset.view === 'map');
          if (listOpt && !listOpt.style.getPropertyValue('--layout-bg')) {
            const avoid = mapOpt ? mapOpt.style.getPropertyValue('--layout-bg') : '';
            const pool = SCCDHelpers.ACCENT_COLORS.filter(c => c !== avoid);
            listOpt.style.setProperty('--layout-bg', pool[Math.floor(Math.random() * pool.length)]);
          }
          opts.forEach(o => { const on = o.dataset.view === 'list'; o.classList.toggle('is-active', on); o.setAttribute('aria-pressed', String(on)); });
        }
      }
    }
  }

  // ── Page exit：離開 atlas 時依當下 view 跑對應退場 ─────────────
  // map view＝filter/subchip 收＋進場點燈倒放（見 playMapExit），
  // list view 用 switchToMap 退場階段（yPercent col-title + line-clip + clip-path nav-item）；
  // 兩者都不跑下游 startList / finalize，純做退場讓 router cleanup 接手
  // idle-standby root 不是 document，不走 registerPageExit（overlay 非 routed page；待機離場 09-10 起改單純 fade，由 idle-standby 自己做）
  if (options.root === undefined || options.root === document) {
    // 手機也註冊（user 2026-11-05「點擊別的頁面也要出場動畫」；09-15 曾因全屏 menu 蓋住而不註冊）。
    // 直式星雲 view（轉向提示顯示中）＝檔頭「直式轉向提示」那支退場負責，這裡只標記
    registerPageExit(() => {
      if (typeof gsap === 'undefined') return Promise.resolve();
      if (currentView === 'list') return playListExit();
      if (hintShown()) { pageExiting = true; return Promise.resolve(); }
      return playMapExit();
    });
  }

  function playMapExit() {
    return new Promise(resolve => {
      pageExiting = true;
      drainRevealTimers();
      if (listCareerCtrl) listCareerCtrl.hide();
      hideCareer({ stagger: SUBCHIP_STAGGER });
      hideLayoutBtn();
      [...btns].reverse().forEach((btn, i) => {
        const t = setTimeout(() => {
          if (btn.isConnected) btn.classList.remove('atlas-filter-revealed');
        }, i * STAGGER);
        revealTimers.push(t);
      });
      if (introTween) introTween.kill();

      // 進場動作的反向、但不分階段（user 10-03：「出場 timing 一起做、不需要像進場一樣分」；取代 cover 蓋上＋span 四向擦除）：
      // 上方 UI（篩選鈕／subchip／切換鈕，上面摘 class 走各自 CSS 收）、連線點到點收回、主持 co clip-reveal 收、其餘點燈 item 熄
      // 全部 t=0 同時起跑；exitSoft（power2.in）＝ enterSoft 的時間反轉。全長 FADE+0.2≈0.8s
      introTween = gsap.timeline({ onComplete: () => gsap.delayedCall(0.2, resolve) });
      // 連線收回同篩選／切清單（user 10-03，原本整片 svg 淡出）；hover 中亮著的項目線摘 class＝CSS dashoffset 反向擦除
      svg.querySelectorAll('.atlas-line-highlight').forEach(l => l.classList.remove('atlas-line-highlight'));
      setRevealedCountry(null);   // 還開著的國家（手機點開的會一直留著）：底下的 item 走自己的退場（CSS），不進下面的淡出
      cityLines.forEach(cl => {
        cl.hoveredEnd = Math.random() < 0.5 ? 'a' : 'b';
        introTween.to(cl, { retractT: 1, duration: FADE, ease: EASE.exitSoft, overwrite: true, onUpdate: () => updateCityLineEndpoints(cl) }, 0);
      });
      const fadeAnchors = [];
      items.forEach(it => {
        if (!it._anchor) return;
        const prefix = anchorPrefix(it);
        if (prefix === 'co') {
          if (!it._span) return;
          bChipRevealTween(it._span, randomBDir(), 'hide', {
            duration: FADE, ease: EASE.exitSoft, tl: introTween, position: 0,
            onComplete: () => { it._anchor.style.opacity = '0'; },   // hide 收尾會清 clip → 同幀藏 anchor 免閃回
          });
        } else if (WAVES.some(w => w.includes(prefix)) && !it._gated && !it._anchor.classList.contains('atlas-filtered-out')) {   // 國家底下的 item：藏著的不用熄、開著的上面已收
          fadeAnchors.push(it._anchor);
        }
      });
      introTween.to(fadeAnchors, { opacity: 0, duration: FADE, ease: EASE.exitSoft }, 0);
    });
  }

  function playListExit() {
    return new Promise(resolve => {
      pageExiting = true;
      if (listCareerCtrl) listCareerCtrl.hide();
      setGateSub(false, true);   // 主持／就職鈕跟分類 tab 一起收
      hideLayoutBtn();
      // 手機：底部分類 tab（= filter btns）跟著收場（桌面 list view 時 filter 本就隱藏不用收）
      if (isMobileAtlas) {
        drainRevealTimers();
        [...btns].reverse().forEach((btn, i) => {
          const t = setTimeout(() => {
            if (btn.isConnected) btn.classList.remove('atlas-filter-revealed');
          }, i * STAGGER);
          revealTimers.push(t);
        });
      }
      const yPercentExitTargets = linesInView(/** @type {HTMLElement[]} */ ([
        ...listView.querySelectorAll('.atlas-list-line-clip > *'),
        ...listView.querySelectorAll('.atlas-list-col-title'),
      ]));
      const navExitTargets = /** @type {HTMLElement[]} */ ([...listView.querySelectorAll('.atlas-list-nav-item .atlas-list-nav-btn')]);
      if (yPercentExitTargets.length === 0 && navExitTargets.length === 0) {
        gsap.delayedCall(0.2, resolve);
        return;
      }
      let done = 0;
      const total = (yPercentExitTargets.length > 0 ? 1 : 0) + (navExitTargets.length > 0 ? 1 : 0);
      const onOne = () => { if (++done >= total) gsap.delayedCall(0.2, resolve); };
      if (yPercentExitTargets.length > 0) {
        gsap.to(yPercentExitTargets, {
          ...listExitHidden(yPercentExitTargets),   // ±110：貼遮罩邊的 ±100 在斜遮罩上反鋸齒留 1px 細線（user 2026-10-27）
          duration: DUR.slow, ease: EASE.exitSoft, overwrite: true, onComplete: onOne,
        });
      }
      if (navExitTargets.length > 0) {
        // 離頁右箭頭＝hero clip-reveal 四向隨機滑出（同 switchToMap；user 2026-09-29「出場應該是 clip reveal」）
        gsap.fromTo(navExitTargets, { ...NAV_CHIP_SHOWN }, {
          ...navHidden4(navExitTargets),
          duration: DUR.slow, ease: EASE.exitSoft, overwrite: true, onComplete: onOne,
        });
      }
    });
  }
}

// ── Layout ─────────────────────────────────────────────

/** @param {number} [dotPad] 圓點星雲（橫向手機）：>0＝鬆弛用圓點大小、人名圓貼到離邊 dotPad（0＝桌面文字版） */
function layoutItems(items, W, H, srand, peopleBlob, dotPad = 0) {
  const cx = W / 2, cy = H / 2;
  const minDim = Math.min(W, H);

  // 1. D 城市散佈：完全 chaotic（無圓心避讓），只看邊距 + 彼此最小距離
  const cities = items.filter(i => i.category === 'D');
  const placedCities = [];
  cities.forEach(city => {
    let placed = false;
    for (let attempt = 0; attempt < 200; attempt++) {
      const x = CITY_EDGE_PAD + srand() * (W - CITY_EDGE_PAD * 2);
      const y = CITY_EDGE_PAD + srand() * (H - CITY_EDGE_PAD * 2);
      let collides = false;
      // 城市必須在外層 ring（最小距中心半徑 = CITY_DIST_FROM_CENTER_MIN_FRAC * minDim）
      const dxC = x - cx, dyC = y - cy;
      if (Math.sqrt(dxC*dxC + dyC*dyC) < CITY_DIST_FROM_CENTER_MIN_FRAC * minDim) continue;
      for (const c of placedCities) {
        const dx = x - c.x, dy = y - c.y;
        if (Math.sqrt(dx*dx + dy*dy) < CITY_MIN_SPACING) { collides = true; break; }
      }
      if (collides) continue;
      city.x = x; city.y = y;
      placedCities.push(city);
      placed = true; break;
    }
    if (!placed) {
      city.x = CITY_EDGE_PAD + srand() * (W - CITY_EDGE_PAD * 2);
      city.y = CITY_EDGE_PAD + srand() * (H - CITY_EDGE_PAD * 2);
    }
  });

  // 2. A/C 均勻鋪滿內容區：用 jittered grid（每格一個 item + 格內抖動）取代隨機散佈。
  //    隨機散佈本質上會有 Poisson 團簇（一坨）+ 空洞；jittered grid 由「構造上」均勻覆蓋整個可用畫面，
  //    再靠下方 box-aware 鬆弛把寬 label 局部推開。抖動 0.42 格 → 看起來仍是有機散佈、不是死板格線。
  //    填滿 [pad, W-pad] × [pad, H-pad]（= scale 0.78 後的可用畫面）；上下留白是 atlas 既定的呼吸邊距。
  //    user 2026-09-01：item 散佈維持鋪滿 viewport（不內縮），城市改由 orbit 往外擴散到外圈（見上 ORBIT_* 常數）。
  //    （ELLIPSE_* / CLUSTER_Y_BIAS 已不再用於 A/C 散佈，保留常數供其他參考）
  const pad = 26;
  const fieldW = W - pad * 2, fieldH = H - pad * 2;

  // 估計每個 label 的視覺寬高（render 前量不到真值 → 用字數推算）給 box-aware 鬆弛用。
  //   FILL 0.6 = 碰撞箱取實際字寬的 60% → 容許中度重疊（user：重疊 OK）、又能塞滿不爆邊；想更稀疏少重疊就調高。
  const FILL = 0.6;
  const acList = [];
  items.forEach(item => {
    if (item.category === 'D' || item.category === 'B') return;
    const enLen = (item.textEn || '').length;
    const zhLen = (item.textZh && item.textZh !== item.textEn) ? item.textZh.length : 0;
    const w = Math.max(enLen * 7.5, zhLen * 15, 28);        // 英 ~7.5px/字、中 ~15px/全形字
    const lines = ((item.textEn ? 1 : 0) + (zhLen ? 1 : 0)) || 1;
    item._relaxHW = dotPad ? 6 : (w / 2) * FILL;           // 圓點星雲：圓點 10＋2 間距，字寬不算（放大時只出 5 個名字、重疊靠那條管）
    item._relaxHH = dotPad ? 6 : (lines * 18 / 2) * FILL;  // 每行 ~18px
    item._estW = w;                                        // 估計 label 寬（給出界防護夾邊用，見 layoutItems 呼叫端）
    acList.push(item);
  });

  // jittered grid：依長寬比算近正方格子數，shuffle slot 後逐格放（避免同類連續排成一條），格內隨機抖動
  const nAC = acList.length;
  const cols = Math.max(1, Math.round(Math.sqrt(nAC * fieldW / fieldH)));
  const rows = Math.ceil(nAC / cols);
  const cellW = fieldW / cols, cellH = fieldH / rows;
  const order = acList.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(srand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const JIT = 0.42;   // 抖動幅度（格子比例）：夠大像有機散佈、又不致重新結團
  order.forEach((acIdx, slot) => {
    const it = acList[acIdx];
    const gx = slot % cols, gy = Math.floor(slot / cols);
    it.x = pad + (gx + 0.5 + (srand() - 0.5) * 2 * JIT) * cellW;
    it.y = pad + (gy + 0.5 + (srand() - 0.5) * 2 * JIT) * cellH;
  });

  // 人名（A 教師）往中間收成一顆正圓（user 2026-11-16「高度跟之前一樣、不要凹凸、水平要跟垂直一樣」）；C 單位照舊鋪滿整個畫面。
  //   格點（方形、密度均勻）用同心映射（Shirley–Chiu）壓進圓盤＝密度仍均勻、不會中間一坨。壓完才進下面的鬆弛。
  //   左右半徑＝上下半徑，不要為了字寬去扣（扣了整團字看起來就比較窄，被打回過）；
  //   名字從錨點往右長 → 只把圓心往左挪半個平均字寬，整團字才落在畫面正中間。
  if (peopleBlob) {
    const people = acList.filter(it => it.category === 'A');
    // ×0.7：_estW 是刻意偏寬的估計（出界防護用），實際字寬約七成
    const halfMeanW = people.reduce((s, it) => s + it._estW, 0) / (people.length || 1) / 2 * 0.7;
    // 圓點星雲：點就在錨點上、不用為字寬挪圓心；半徑吃短邊、貼到離邊 dotPad
    const ry = dotPad ? Math.min(W, H) / 2 - dotPad : fieldH / 2, rx = ry, bx = dotPad ? cx : cx - halfMeanW;
    people.forEach(it => {
      const u = (it.x - cx) / (fieldW / 2), v = (it.y - cy) / (fieldH / 2);
      if (!u && !v) return;
      const wide = Math.abs(u) > Math.abs(v);
      const r = wide ? u : v;
      const phi = wide ? (Math.PI / 4) * (v / u) : Math.PI / 2 - (Math.PI / 4) * (u / v);
      it.x = bx + r * Math.cos(phi) * rx;
      it.y = cy + r * Math.sin(phi) * ry;
    });
  }

  // 3. Box-aware 鬆弛：依每個 label 的估計 bbox 互推（沿「穿透較淺」軸分開 = 最小位移），把寬 label 局部推開。
  //    grid 已均勻 → 這裡只需少量迭代修掉寬字重疊，不會把分佈重新推成一坨。
  const STEP = 0.35;   // 每次迭代每側移動 = 重疊量 × STEP（小步收斂穩定不抖）
  for (let iter = 0; iter < RELAX_ITERATIONS; iter++) {
    for (let i = 0; i < acList.length; i++) {
      const a = acList[i];
      for (let j = i + 1; j < acList.length; j++) {
        const b = acList[j];
        const dx = b.x - a.x, dy = b.y - a.y;
        const ox = (a._relaxHW + b._relaxHW) - Math.abs(dx);  // x 方向重疊量（>0 = 重疊）
        const oy = (a._relaxHH + b._relaxHH) - Math.abs(dy);  // y 方向重疊量
        if (ox > 0 && oy > 0) {
          if (ox < oy) {
            const s = (dx === 0 ? (i & 1 ? 1 : -1) : Math.sign(dx)) * ox * STEP;
            a.x -= s; b.x += s;
          } else {
            const s = (dy === 0 ? (i & 1 ? 1 : -1) : Math.sign(dy)) * oy * STEP;
            a.y -= s; b.y += s;
          }
        }
      }
    }
    for (let k = 0; k < acList.length; k++) {
      const it = acList[k];
      const p = (dotPad && it.category === 'A') ? dotPad : pad;
      it.x = Math.max(p, Math.min(W - p, it.x));
      it.y = Math.max(p, Math.min(H - p, it.y));
    }
  }
}

// ── Helpers ────────────────────────────────────────────

function mulberry32(seed) {
  return function() {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

