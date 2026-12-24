/**
 * Footer Scatter Module（2026-08-10 由 footer-draggable.js 改名；drag 功能早已移除）
 *
 * 桌面 .footer-random 內 items 每次刷新 + 每 10s random 散佈：
 *   1. wrapItemsInAnchors：動態包每個 item 在 .footer-anchor (position:absolute + opacity:0；純位移 reveal，不裁遮罩)
 *   2. awaitLayoutReady：等 fonts.ready + container 尺寸
 *   3. Init：build 1 個 verified layout 當 initial display + 後續 shuffle fallback
 *   4. 初始 reveal：套 initial layout → anchor opacity:1 → playClipRevealScatter items（clip-reveal 升起）
 *   5. startShuffleLoop：每 10s 跑 shuffleAll = 即時 generate+verify 新 layout → anchor 直接 glide 到新位置（in-place 位移，不 exit 出界）
 *
 * 2026-05-29 從 pre-cache 10 個 layout 改成每次 shuffle 即時 generate — user 反饋
 * 「每次 random 都是一樣 pos」(10 個 cache 輪播看得出來)；verified 機制保留（每次 generate 最多重試
 * 30 次直到 no-overlap），確保「所有 items 都可見」原始 spec；30 次都失敗才 fallback init layout。
 *
 * Pattern reference: js/modules/pages/error-404.js
 */

// scatter items 進出場走 clip-reveal（item 在 .footer-anchor overflow:clip 遮罩內 yPercent 升起/沉入，
// user 2026-08-10：進出場一律 clip-reveal，只有 10s shuffle 是位移）；規章區 4 連結亦各自 clip-reveal（見 playFooterExit）
import { setupClipReveal, playRevealExit, revealHidden } from './scroll-animate.js';
import { awaitLayoutReady } from './await-layout-ready.js';
import { DUR, EASE, durFor, revealDur } from './motion.js';
import { prefersReducedMotion } from './reduce-motion.js';
import { bindArrowSpin, randomSpinAngle } from './arrow-spin.js';   // footer 分類 tab／散佈卡 hover 抽新角、離開保持
// footer logo 退場 2026-07-15 改 hero clip-reveal（area 遮罩＋inner yPercent），不再用 header bars 的
// clip-path wipe（原 user 2026-06-07「同 header logo 法」；header logo 同日也改滑動，兩邊仍一致）

// 進場起點：item 藏到 anchor 遮罩外，每張卡四向隨機、每次重抽（user 2026-10-19 切分頁「四周進場」）；
// x/y 歸零清掉 page-exit 殘留，reset 重進場從乾淨態起跑
function hideItemsClip(items) {
  if (typeof gsap === 'undefined') return;
  items.forEach((it) => gsap.set(it, { ...revealHidden(), x: 0, y: 0 }));
}

// 進場：item 從各自藏的那一邊滑回遮罩內（hero clip-reveal），跨卡 stagger 0.08
/** @param {any} [stagger] */
function playClipRevealScatter(items, stagger = { each: 0.08 }) {
  if (typeof gsap === 'undefined') return;
  gsap.killTweensOf(items);
  gsap.to(items, {
    xPercent: 0,
    yPercent: 0,
    duration: (/** @type {number} */ _i, /** @type {Element} */ el) => revealDur(el),
    ease: EASE.enter,
    stagger,
    overwrite: true,
    clearProps: 'transform',
  });
}

// 桌面拆 9 items 個別 scatter（手機 .footer-social 維持 flex 一條排）
const ITEM_SELECTORS = [
  '.footer-fax',
  '.footer-tel',
  '.footer-office',
  '.footer-email',
  '.footer-info',      // CMS 泛用資訊卡（tel/fax/email/office 渲染時同掛 .footer-info + .footer-{key}；新項目只有 .footer-info）
  '.footer-unit',      // 關聯單位連結卡（tab2；每張 = EN/ZH 兩行連結）
  '.footer-social-icon',   // CMS 社群 icon（每顆一個；.footer-social{display:contents} 讓它當散佈子）
];

// 三原色 accent 底色塊：只套在「會變化的文字內容」(scatter text blocks)，每次 shuffle 重新隨機。
// 桌面 only（initFooterScatter < 768 early return）；social icon items 不套（保留去背 icon）。
const TEXT_ITEM_SELECTOR = '.footer-fax, .footer-tel, .footer-office, .footer-email, .footer-info, .footer-unit';

// 每次配色「保證三原色各至少出現一次」(user 2026-06-09：之前各卡獨立隨機，整組可能缺某色)：
// 先放三色各一張保底 → 其餘卡隨機補 → Fisher-Yates 洗牌打散，避免保底三色永遠落在固定卡。
// 文字卡有 6 張(fax/tel/office/email + 2 link)恆 ≥3，故三色必到齊；若不足 3 張則有幾色放幾色(已是最佳)。
function applyAccentColors(items) {
  const textItems = items.filter((it) => it && it.matches && it.matches(TEXT_ITEM_SELECTOR));
  if (textItems.length === 0) return;
  const palette = [...SCCDHelpers.ACCENT_COLORS]; // 三色各一張保底
  for (let i = palette.length; i < textItems.length; i++) {
    palette.push(SCCDHelpers.getRandomAccentColor());
  }
  for (let i = palette.length - 1; i > 0; i--) { // Fisher-Yates
    const j = Math.floor(Math.random() * (i + 1));
    [palette[i], palette[j]] = [palette[j], palette[i]];
  }
  textItems.forEach((item, i) => { item.style.background = palette[i]; });
}

const ROTATION_RANGE = 12;          // ±度數
const CARD_GAP_PX = 24;             // 卡片間 + obstacle buffer（bbox 階段用）
const VERIFY_PADDING_PX = 8;        // actual-rect verify 階段 padding
const MAX_PLACE_ATTEMPTS = 350;     // 單張卡找位置最多試幾次（分群後窄區塞卡較難，提高成功率）

// 兩張 link 卡都限定在 area 底部 30% 區域（其他卡排在 link 卡上方）
const LINKS_BOTTOM_REGION_RATIO = 0.7;

// 10s shuffle loop（從原本 5s 放慢，user 覺得 5s 太頻繁眼花）
const SHUFFLE_INTERVAL_MS = 10000;


// Init 階段 build 1 個 verified layout（第一眼正常）；後續每次 shuffle 在 exit 動畫期間
// 即時重新 generate+verify 1 個新 layout（見 shuffleAll），不再從 cache 輪播。
// 放棄 cache 是因為 user 反饋「每次 random 都是一樣 pos」— 10 個 layout 輪播 user 看得出來。
// MAX_REGEN=30 保留 verified 機制確保所有 items 可見無重疊，build 平均幾十毫秒
// shuffle 0.6s exit 期間 user 感覺不到延遲。
const TARGET_LAYOUTS = 1;
const MAX_REGEN_PER_LAYOUT = 120;   // 2026-09-27 上下兩區版面上區變矮（legal 整條 obstacle）→ 60 次偶發 1/25 疊卡，加倍保險（只在失敗路徑多花時間）

// Shuffle 排程＝setTimeout 鏈。hover 不再凍結倒數（06-06 版），改成 hover 中那張卡這輪原地不動（見 shuffleAll）
let shuffleTimer = null;
let shuffleCtx = null;          // { area, anchors, obstacles, items, fallbackLayout }
let hoveredAnchor = null;       // 游標下的散佈卡：shuffle 釘住它、其他卡避開（bindAnchorHover 維護）

function rand(min, max) {
  return Math.random() * (max - min) + min;
}

// footer 整張卡旋轉＋矮螢幕等比縮（openFooter 的 GSAP rotation／scale，user 2026-10-19／20）：散佈演算法用 gBCR 算相對位置，
// 轉著／縮著讀到的是外接框＝量歪。量測期間暫時轉正、還原 1:1，量完同步復原（同一 task 內不繪製＝不閃）。
// 進場 tween 跑到一半也安全：下一幀 tween 自己寫回
function unrotated(el, fn) {
  const shell = /** @type {HTMLElement | null} */ (el && el.closest('.footer-shell'));
  if (!shell || typeof gsap === 'undefined') return fn();
  const rot = /** @type {number} */ (gsap.getProperty(shell, 'rotation'));
  const sc = /** @type {number} */ (gsap.getProperty(shell, 'scale'));
  if (!rot && sc === 1) return fn();
  gsap.set(shell, { rotation: 0, scale: 1 });
  try { return fn(); } finally { gsap.set(shell, { rotation: rot, scale: sc }); }
}

// 旋轉後 axis-aligned bbox：w' = w·|cos θ| + h·|sin θ|, h' = h·|cos θ| + w·|sin θ|（404 散佈共用）
export function rotatedBBox(w, h, deg) {
  const r = Math.abs(deg) * Math.PI / 180;
  const c = Math.cos(r), s = Math.sin(r);
  return { w: w * c + h * s, h: h * c + w * s };
}

export function rectsOverlap(a, b) {
  return !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
}

function domRectsOverlap(a, b, padding) {
  return !(
    a.right + padding <= b.left ||
    b.right + padding <= a.left ||
    a.bottom + padding <= b.top ||
    b.bottom + padding <= a.top
  );
}

// waitForLayoutReady 已抽出到 js/modules/ui/await-layout-ready.js（共用 helper）

// 地址卡寬度貼齊「實際 textbox」：英文地址在 .max-w-sm(24rem) 內 wrap，但 block 的 max-content 被
// cap 在 24rem → shrink-to-fit 用 24rem 當卡寬，比真正最長一行寬、右側殘留空白。
// 用 TreeWalker 量所有 text node 的最右 pixel = 實際最長行寬，把 .footer-office width 鎖到「最長行 +
// 左右 padding」→ 去掉空白、卡片貼齊文字（中文 nowrap 行通常最寬，自然成為卡寬基準）。
// 先 clear width 再量 → re-init（router recovery）時不會疊用上一輪鎖死的寬度。box-sizing:border-box
// → width 含 padding。一次性（fonts.ready 後文字寬不再變），不在每次 shuffle 重算。
function applyOfficeSnugWidth(office) {
  if (office) unrotated(office, () => measureOfficeSnugWidth(office));
}
function measureOfficeSnugWidth(office) {
  office.style.width = '';
  void office.offsetWidth; // force reflow 讓 shrink-to-fit 還原自然寬
  const cs = getComputedStyle(office);
  const padL = parseFloat(cs.paddingLeft) || 0;
  const padR = parseFloat(cs.paddingRight) || 0;
  const contentLeft = office.getBoundingClientRect().left + padL;
  let maxRight = 0;
  const walker = document.createTreeWalker(office, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    if (!node.nodeValue || !node.nodeValue.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) {
      const off = r.right - contentLeft;
      if (off > maxRight) maxRight = off;
    }
  }
  if (maxRight > 0) office.style.width = `${Math.ceil(maxRight) + padL + padR + 1}px`;
}

function wrapItemsInAnchors(items) {
  return items.map((item) => {
    const parent = item.parentElement;
    if (!parent) return null;
    let anchor;
    if (parent.classList.contains('footer-anchor')) {
      anchor = parent;
    } else {
      anchor = document.createElement('div');
      anchor.className = 'footer-anchor';
      parent.insertBefore(anchor, item);
      anchor.appendChild(item);
    }
    // clip-reveal 遮罩：item 在此框內 yPercent 進出場（升起/沉入被裁）。shuffle 位移動 anchor 本身、
    // item 留 yPercent:0 剛好貼滿遮罩不受裁切影響（user 2026-08-10：由「刻意不裁」改回 clip-reveal）。
    anchor.style.overflow = 'clip';
    return anchor;
  }).filter(Boolean);
}

function obstacleRectLocal(obstacleEl, areaRect) {
  const r = obstacleEl.getBoundingClientRect();
  return {
    x: r.left - areaRect.left,
    y: r.top - areaRect.top,
    w: r.width,
    h: r.height,
  };
}

/**
 * 生成單一 placement candidate（純數學 bbox collision），不 apply 到 DOM。
 * 回傳 [{anchor, cx, cy, rot}]；length === anchors.length 表示所有 items 都成功 placed
 */
function generatePlacement(area, anchors, obstacles, slack = 0) {
  const { areaRect, obstacleRects } = unrotated(area, () => {
    const areaRect = area.getBoundingClientRect();
    return { areaRect, obstacleRects: obstacles.map((o) => obstacleRectLocal(o, areaRect)) };
  });
  const sw = areaRect.width;
  const sh = areaRect.height - slack;   // slack＝layoutSlack：只排在「最矮的卡」那段高裡
  if (sw === 0 || sh <= 0) return [];
  // 貼底的說明文字保留條跟著最矮的卡往上算
  if (slack) obstacles.forEach((o, i) => { if (o.classList.contains('footer-note-reserve')) obstacleRects[i].y -= slack; });

  // 順序：兩張 link 卡先（都限定底部當「地板」），其他依面積降序排在 link 卡上方
  const indexed = anchors.map((a, i) => ({ idx: i, anchor: a }));
  const isLinkAnchor = (anchor) => {
    const inner = anchor.firstElementChild;
    return !!(inner && inner.classList.contains('footer-link-item'));
  };
  const linkEntries = indexed.filter((e) => isLinkAnchor(e.anchor));
  const others = indexed.filter((e) => !isLinkAnchor(e.anchor));
  others.sort((a, b) => {
    const aArea = a.anchor.offsetWidth * a.anchor.offsetHeight;
    const bArea = b.anchor.offsetWidth * b.anchor.offsetHeight;
    return bArea - aArea;
  });
  const order = [...linkEntries.map((e) => e.idx), ...others.map((e) => e.idx)];

  const placedRects = [];
  const placements = [];
  let linksTopY = null;

  for (const idx of order) {
    const anchor = anchors[idx];
    const inner = anchor.firstElementChild;
    const isLinks = inner && inner.classList.contains('footer-link-item');

    const prevTransform = anchor.style.transform;
    anchor.style.transform = 'none';
    const natW = anchor.offsetWidth;
    const natH = anchor.offsetHeight;
    anchor.style.transform = prevTransform;

    if (natW === 0 || natH === 0) continue;

    let accepted = null;
    for (let attempt = 0; attempt < MAX_PLACE_ATTEMPTS; attempt++) {
      const rot = rand(-ROTATION_RANGE, ROTATION_RANGE);
      const bb = rotatedBBox(natW, natH, rot);

      const cxMin = bb.w / 2 + CARD_GAP_PX;
      const cxMax = sw - bb.w / 2 - CARD_GAP_PX;
      let cyMin = bb.h / 2 + CARD_GAP_PX;
      let cyMax = sh - bb.h / 2 - CARD_GAP_PX;

      if (isLinks) {
        cyMin = Math.max(cyMin, sh * LINKS_BOTTOM_REGION_RATIO);
      } else if (linksTopY !== null) {
        cyMax = Math.min(cyMax, linksTopY - CARD_GAP_PX - bb.h / 2);
      }

      if (cxMax <= cxMin || cyMax <= cyMin) break;

      const cx = rand(cxMin, cxMax);
      const cy = rand(cyMin, cyMax);
      const rect = { x: cx - bb.w / 2, y: cy - bb.h / 2, w: bb.w, h: bb.h };
      const inflated = {
        x: rect.x - CARD_GAP_PX,
        y: rect.y - CARD_GAP_PX,
        w: rect.w + 2 * CARD_GAP_PX,
        h: rect.h + 2 * CARD_GAP_PX,
      };

      let ok = true;
      for (const o of obstacleRects) {
        if (rectsOverlap(inflated, o)) { ok = false; break; }
      }
      if (ok) for (const e of placedRects) if (rectsOverlap(inflated, e)) { ok = false; break; }
      if (ok) {
        accepted = { rect, cx, cy, rot };
        break;
      }
    }

    if (!accepted) continue;
    placedRects.push(accepted.rect);
    placements.push({ anchor, cx: accepted.cx, cy: accepted.cy, rot: accepted.rot });
    // 兩張 link 卡都在底部 → linksTopY 取兩者較高的 top，其他卡才會全部排在它們上方
    if (isLinks) linksTopY = (linksTopY === null) ? accepted.rect.y : Math.min(linksTopY, accepted.rect.y);
  }

  return placements;
}

/**
 * 套用 placement 到 DOM（gsap.set 各 anchor position+rotation；不動 opacity）
 * opacity 留給 initial reveal 控制；shuffle 中 anchor opacity 應該保持 1
 */
function applyPlacement(placement) {
  placement.forEach(({ anchor, cx, cy, rot }) => {
    if (typeof gsap !== 'undefined') {
      gsap.set(anchor, {
        left: cx,
        top: cy,
        xPercent: -50,
        yPercent: -50,
        rotation: rot,
      });
    } else {
      anchor.style.left = `${cx}px`;
      anchor.style.top = `${cy}px`;
      anchor.style.transform = `translate(-50%, -50%) rotate(${rot}deg)`;
    }
  });
}

/**
 * 用 actual rendered rect 驗證 placement: pairwise + vs obstacles 都不重疊回 true
 * 必要：apply 完先 `void area.offsetHeight` 強制 sync reflow 才讀 getBoundingClientRect
 */
function verifyPlacement(area, anchors, obstacles) {
  const { liveRects, obsLive } = unrotated(area, () => ({
    liveRects: anchors.map((a) => a.getBoundingClientRect()),
    obsLive: obstacles.map((o) => o.getBoundingClientRect()),
  }));

  for (let i = 0; i < anchors.length; i++) {
    for (let j = i + 1; j < anchors.length; j++) {
      if (domRectsOverlap(liveRects[i], liveRects[j], VERIFY_PADDING_PX)) return false;
    }
  }
  for (let i = 0; i < anchors.length; i++) {
    for (const ob of obsLive) {
      if (domRectsOverlap(liveRects[i], ob, VERIFY_PADDING_PX)) return false;
    }
  }
  return true;
}

/**
 * 預先 build cache: 生成 TARGET_LAYOUTS=10 個 verified 完整 layouts
 * 每個 layout 保證 (1) 所有 anchors 都成功 placed (2) 套上去後 actual rect 無重疊
 * 失敗的 candidate 直接丟掉重試，最多 MAX_REGEN_PER_LAYOUT=30 次
 */
async function buildLayoutCache(area, anchors, obstacles) {
  const layouts = [];
  const slack = layoutSlack(area);
  for (let i = 0; i < TARGET_LAYOUTS; i++) {
    for (let attempt = 0; attempt < MAX_REGEN_PER_LAYOUT; attempt++) {
      const placement = generatePlacement(area, anchors, obstacles, slack);
      if (placement.length !== anchors.length) continue; // 沒全 placed → 丟掉
      applyPlacement(placement);
      if (verifyPlacement(area, anchors, obstacles)) {
        layouts.push(placement);
        break;
      }
    }
    // 每 3 個 layout 讓出一個 frame 避免 init 卡 UI
    if (i % 3 === 2) await new Promise((r) => requestAnimationFrame(r));
  }
  // Fallback：完全建不出 verified layout → 至少 push 一個 best-effort (極罕見)
  if (layouts.length === 0) {
    layouts.push(generatePlacement(area, anchors, obstacles, slack));
  }
  return layouts;
}

/**
 * shuffle: 每個 anchor 從「目前位置」直接 glide 到「新位置」（atlas 國家 relocate 那套）。
 * 不再 exit 出界→回來——那會讓卡片(現在無 overflow:clip、全程可見)先滑出散佈區、又滑回來＝user 回報的
 * 「超出空間、出現兩次、閃一下」。改成單一連續位移、全程留在散佈區內。
 * fallbackLayout：init 階段 build 好的 layout，當即時 generate 30 次都失敗時 fallback 用它。
 */
function shuffleAll(area, anchors, obstacles, items, fallbackLayout) {
  if (typeof gsap === 'undefined') return;
  // 背景分頁 / 待機 overlay 蓋住期間不 shuffle（09-25：被節流的 timer 在切回/喚醒瞬間集中放行
  // ＝「回來頭幾秒斷續卡」的一份子；跳過一拍即可，runShuffleTick 照常排下一輪）
  if (document.hidden || SCCDHelpers.motionPaused || document.body.classList.contains('idle-standby')) return;
  // generate / library / atlas 頁 router 把 footer 設 display:none，shuffleTimer 不清會繼續對隱藏
  // anchors 做 GSAP tween + apply layout（讀 area.getBoundingClientRect 為 0×0 → 數學運算閒置成本 + reflow）
  // offsetParent === null 是 display:none 最便宜的偵測（含任何 ancestor display:none）
  if (!area || area.offsetParent === null) return;
  // footer 捲在畫面外（看內容區時）也跳過：看不到卻照算版面＋跑整段 glide，跟頁面進場搶幀（user 2026-10-01 faculty 掉幀診斷）。
  // 只跳這一拍、排程照舊 → 捲到 footer 後 0–10s 內照常洗牌，節奏跟以前一樣
  if (!footerInViewport(area)) return;
  // hover 中的卡這輪原地不動、下一輪才散佈（user 2026-09-28）：拿出洗牌名單、當 obstacle 讓其他卡避開。
  // 不 kill 它的 tween＝hover 抽角的轉動照跑完
  const pinned = hoveredAnchor && anchors.includes(hoveredAnchor) ? hoveredAnchor : null;
  const moving = pinned ? anchors.filter((a) => a !== pinned) : anchors;
  const obs = pinned ? [...obstacles, pinned] : obstacles;
  gsap.killTweensOf(moving);

  // 起點快照：目前 anchor 的 left/top/rotation（＝畫面上正在顯示的位置）
  const from = moving.map((a) => ({
    left: gsap.getProperty(a, 'left'),
    top: gsap.getProperty(a, 'top'),
    rotation: gsap.getProperty(a, 'rotation'),
  }));

  // 即時 generate + verify 新 layout。applyPlacement 用 gsap.set 把 anchor 移到新位置（同步、迴圈內不 paint）→
  // 迴圈結束 anchors 已在 target；下面讀 target 後 fromTo 先跳回 from(＝畫面現況、無視覺跳動) 再滑到 target。
  let fresh = null;
  const slack = layoutSlack(area);
  for (let attempt = 0; attempt < MAX_REGEN_PER_LAYOUT; attempt++) {
    const placement = generatePlacement(area, moving, obs, slack);
    if (placement.length !== moving.length) continue;
    applyPlacement(placement);
    if (verifyPlacement(area, moving, obs)) {
      fresh = placement;
      break;
    }
  }
  if (!fresh && pinned) {
    // 釘住時沒有保底版面（init 版面會跟釘住的卡撞）→ 這輪全員留在原地
    moving.forEach((a, i) => gsap.set(a, from[i]));
    return;
  }
  if (!fresh) applyPlacement(fallbackLayout);

  const to = moving.map((a) => ({
    left: gsap.getProperty(a, 'left'),
    top: gsap.getProperty(a, 'top'),
    rotation: gsap.getProperty(a, 'rotation'),
  }));

  // shuffle 不換底色（user 2026-09-27「換位置不需要改變卡片顏色」）：底色只在 init/切 tab 時 applyAccentColors 一次。

  // 直接位移：left/top/rotation 從 from → to，全程在散佈區內（兩端點都由 generatePlacement 限制在區內、直線內插不出界）
  moving.forEach((a, i) => {
    gsap.fromTo(a,
      { left: from[i].left, top: from[i].top, rotation: from[i].rotation, xPercent: -50, yPercent: -50 },
      {
        left: to[i].left, top: to[i].top, rotation: to[i].rotation, xPercent: -50, yPercent: -50,
        duration: DUR.reveal, ease: EASE.enter, overwrite: 'auto',
      });
  });
}

function runShuffleTick() {
  if (!shuffleCtx) return;
  const { area, anchors, obstacles, items, fallbackLayout } = shuffleCtx;
  shuffleAll(area, anchors, obstacles, items, fallbackLayout);
  scheduleNextShuffle(SHUFFLE_INTERVAL_MS);
}

function scheduleNextShuffle(delay) {
  if (shuffleTimer != null) clearTimeout(shuffleTimer);
  shuffleTimer = window.setTimeout(runShuffleTick, delay);
}

function startShuffleLoop(area, anchors, obstacles, items, fallbackLayout) {
  stopShuffleLoop();
  shuffleCtx = { area, anchors, obstacles, items, fallbackLayout };
  if (_footerOpen) scheduleNextShuffle(SHUFFLE_INTERVAL_MS);   // 卡藏在視窗下不洗牌（openFooter 再排）
}

function stopShuffleLoop() {
  if (shuffleTimer != null) {
    clearTimeout(shuffleTimer);
    shuffleTimer = null;
  }
}

// 散佈卡 hover（user 2026-09-28）：進入抽新角、離開保持（全站 arrow-spin 角度規則，從 GSAP 現角抽——
// anchor 的 transform 由 GSAP 管 left/top/xPercent，不能直寫 style.transform）；游標下那張記成 hoveredAnchor
// 給 shuffleAll 釘住。只綁桌面 hover（散佈本身只在 ≥1200 跑）；re-parent 補發的假 mouseenter 不抽角。
// 綁在各 anchor（持久存在，跨 SPA 不重建）→ dataset flag 防 router recovery 重 init 重複綁。
// footer 不在 #page-content 內，listener 隨 footer 持久存在不累積，毋須 page-cleanup registry。
function bindAnchorHover(anchors) {
  anchors.forEach((anchor) => {
    if (!anchor || anchor.dataset.hoverBound) return;
    anchor.dataset.hoverBound = '1';
    anchor.addEventListener('mouseenter', () => {
      hoveredAnchor = anchor;
      // 釘住的卡墊高：shuffle 時其他卡的滑行路徑可能穿過游標，從它下面過＝不搶 hover（否則 mouseleave/enter 連發、
      // 它自己又轉一次，同 reference_click_respin_phantom_mouseenter 那類）
      anchor.style.zIndex = '2';
      // 自己在滑行中（卡片滑到靜止的游標底下）不算真 hover、不抽角
      if (_footerReparenting || typeof gsap === 'undefined' || gsap.isTweening(anchor)) return;
      gsap.to(anchor, { rotation: pickFreeSpinAngle(anchor), duration: DUR.fast, ease: EASE.enterSoft, overwrite: 'auto' });
    });
    anchor.addEventListener('mouseleave', () => {
      anchor.style.zIndex = '';
      if (hoveredAnchor === anchor) hoveredAnchor = null;
    });
  });
}

// hover 新角先驗不撞鄰卡/障礙：放置時只驗了各卡的放置角，兩張相鄰卡各自 hover 轉過去的角度都會保留（09-28 審查）。
// 以卡片現中心 + 新角的 AABB 對其他卡現 gBCR；試 8 次都撞＝取 |角| 最小那個（AABB 最小、最不易撞）。
function pickFreeSpinAngle(anchor) {
  const cur = /** @type {number} */ (gsap.getProperty(anchor, 'rotation'));
  const ctx = shuffleCtx;
  const { r, others } = unrotated(anchor, () => ({
    r: anchor.getBoundingClientRect(),
    others: ctx ? [...ctx.anchors.filter((a) => a !== anchor && a.offsetParent !== null), ...ctx.obstacles]
      .map((el) => el.getBoundingClientRect()) : [],
  }));
  const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
  const w = anchor.offsetWidth, h = anchor.offsetHeight;
  let best = null;
  for (let i = 0; i < 8; i++) {
    const deg = randomSpinAngle(cur);
    const bb = rotatedBBox(w, h, deg);
    const me = { left: cx - bb.w / 2, right: cx + bb.w / 2, top: cy - bb.h / 2, bottom: cy + bb.h / 2 };
    if (!others.some((o) => domRectsOverlap(me, o, VERIFY_PADDING_PX))) return deg;
    if (best === null || Math.abs(deg) < Math.abs(best)) best = deg;
  }
  return best;
}

// ── legal 連結＝nav btn 同款（user 2026-10-03）：初始隨機角、hover 抽新角（離開保持）＋隨機三原色底（樣式在 footer.css）。
// 角度掛 clip-reveal wrapper（先包好）：遮罩＝chip 自己的形狀跟著轉，離頁退場 <a> 在裡面 yPercent 沉出不被切角；
// 也不跟退場 tween 搶 <a> 的 transform。wrapper 跨斷點重建會被 unwrapFooterAnim 剝掉重包 → listener 綁 wrapper 不累積。
function bindLegalChips(footer) {
  const links = /** @type {HTMLElement[]} */ (Array.from(footer.querySelectorAll('.footer-privacy a[data-footer-legal]')));
  if (!links.length) return;
  // wrapper 被 unwrapFooterAnim 剝掉後 clipWrapped 旗標還在＝setupClipReveal 會跳過不重包 → 先拆旗
  links.forEach((a) => { if (!a.parentElement?.classList.contains('clip-reveal-wrapper')) delete a.dataset.clipWrapped; });
  setupClipReveal(links, { hide: false });
  links.forEach((a) => {
    const wrap = a.parentElement;
    if (!wrap || !wrap.classList.contains('clip-reveal-wrapper') || wrap.dataset.legalBound) return;
    wrap.dataset.legalBound = '1';
    const initial = SCCDHelpers.getRandomRotation();
    const setAngle = (/** @type {number} */ d) => { wrap.style.transform = `rotate(${d}deg)`; };
    setAngle(initial);
    bindArrowSpin(wrap, setAngle, { initial, clickReroll: false });
    wrap.addEventListener('mouseenter', () => wrap.style.setProperty('--legal-hover', SCCDHelpers.getRandomAccentColor()));
  });
}

// ── 分頁說明文字（.footer-note，footer-content.js buildNote；後台 footer_tabs.note）：散佈區左下角、純文字不可點。
// 外層＝定位／旋轉／遮罩（當 scatter obstacle），內層跟散佈卡同拍 clip-reveal 進出場。只回「目前分頁」那則。
function getFooterNote(area) {
  return /** @type {HTMLElement | null} */ (area ? area.querySelector(':scope > .footer-note:not(.fgroup-off)') : null);
}
function getFooterNoteInner(area) {
  const note = getFooterNote(area);
  return note ? note.querySelector('.footer-note-inner') : null;
}

// ── 學系/關聯單位 子 tab（桌面散佈 ≥1200；固定散佈區左上）─────
// 兩顆 radio tab：tab1=dept（系資訊：social/tel/fax/email/office）、tab2=units（關聯單位 6 張連結）。
// 點擊 = 這顆 active、切 `.footer-random[data-fgroup]` → CSS（≥1200）把非 active 群組 display:none → 重跑
// scatter 只散 active 群組（見 switchFooterGroup）。非 active tab dim（CSS opacity）。定位/配色全在 CSS。

// 群組出場：現群組 items 滑出 anchor 遮罩（±110 over-shoot、overflow:clip 裁掉即消失），每張卡四向隨機、每次重抽
// （user 2026-10-19「四周退場」）。回 Promise 讓切換 await 完出場再換群組進場。
function playScatterGroupExit() {
  if (typeof gsap === 'undefined' || !shuffleCtx) return Promise.resolve();
  const { items } = shuffleCtx;
  if (!items || !items.length) return Promise.resolve();
  stopShuffleLoop();
  gsap.killTweensOf(items);
  const noteInner = getFooterNoteInner(shuffleCtx.area);   // 這個分頁的說明文字跟卡片同拍滑出
  if (noteInner) gsap.to(noteInner, { ...revealHidden(), duration: DUR.base, ease: EASE.exit, overwrite: 'auto' });
  const dirs = items.map(() => revealHidden());
  return new Promise((resolve) => {
    gsap.to(items, {
      xPercent: (i) => dirs[i].xPercent,
      yPercent: (i) => dirs[i].yPercent,
      duration: DUR.base,          // 退場 base(0.4s) 不用 reveal(1.0s)——1.0s+power3.in 前段空白＝user 報「速度很奇怪」
      ease: EASE.exit,
      stagger: 0,                  // 全部同時走（user 2026-08-10：不要 icon 先走；對齊離頁 playFooterExit 的 stagger 0）
      overwrite: 'auto',
      onComplete: resolve,
    });
  });
}

// 切換散佈群組（user 2026-08-10：先出場再進場）：設 active tab → **現群組滑出出場**（await）→ 切 area
// data-fgroup（CSS 收非 active 群組 display:none）→ unwrap + 重跑 scatter（新群組滑入進場）。
// 平板 tab 切換要動畫的 group 區塊（= MOBILE_BLOCK_SELECTOR 去掉 logo/privacy——那兩塊不隨 tab 變）
const TABLET_GROUP_SELECTOR = '.footer-social-icon, .footer-fax, .footer-tel, .footer-office, .footer-email, .footer-info, .footer-unit, .footer-note';

// ── 群組顯隱（2026-08-11 CMS 化後由 CSS 三向互斥改 JS class）──
// tab 改後台管理（footer_tabs）＝群組 key 任意，CSS 無法窮舉配對 → 改 JS 對非 active 群組
// item（含其 clip-reveal wrapper——wrapper 不藏會留空佔 flex/grid 位）掛 .fgroup-off（footer.css display:none）。
// 2026-09-19 矮橫向也分群（tab 進 landscape 版型，見 landscape.css footer 區）。唯一剩的全顯情境＝
// 「寬 <768 的橫向視窗但高 >500」（罕見桌面窗形：CSS tabs portrait/矮橫向都不開＝沒 tab 可切，不分群免卡死第一組）。
function applyGroupVisibility(area) {
  if (!area) return;
  const showAll = window.innerWidth < 768
    && window.matchMedia('(orientation: landscape) and (min-height: 501px)').matches;
  const active = area.dataset.fgroup;
  area.querySelectorAll('[data-fgroup]').forEach((el) => {
    if (el.classList.contains('footer-tab') || el.closest('.footer-tabs')) return;   // tab 本體恆顯示
    const off = !showAll && /** @type {HTMLElement} */ (el).dataset.fgroup !== active;
    el.classList.toggle('fgroup-off', off);
    const wrap = el.closest('.clip-reveal-wrapper, .footer-anchor');
    if (wrap) wrap.classList.toggle('fgroup-off', off);
  });
}

// 社群 icon 每顆各自一個遮罩、各抽方向、一顆接一顆進出（user 2026-12-23；原本整排當一塊一起滑）；其餘區塊同步＝0
function socialIconDelay(el) {
  const row = el.closest('.footer-social');
  return row && el.matches('.footer-social-icon') ? Array.from(row.querySelectorAll('.footer-social-icon')).indexOf(el) * 0.08 : 0;
}

// _footerSwitching 閘門防連點兩個 tab 動畫互相打斷。
let _footerSwitching = false;
// 切群組期間會 re-parent tab（unwrapFooterAnim / getFooterTabsInner 搬 DOM）→ 瀏覽器對游標下的 tab 補發
// 假 mouseenter，arrow-spin 會誤抽新角＝「點完又自己轉一次」。整段切換期間豎旗，arrow-spin ignoreEnter 略過。
let _footerReparenting = false;
async function switchFooterGroup(footer, group) {
  if (_footerSwitching) return;
  const area = footer.querySelector('.footer-random');
  if (!area || !(area instanceof HTMLElement) || area.dataset.fgroup === group) return;
  _footerSwitching = true;
  _footerReparenting = true;
  try {
    footer.querySelectorAll('.footer-tab').forEach((t) => {
      const on = /** @type {HTMLElement} */ (t).dataset.fgroup === group;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    // 平板（768-1199）：兩段式 clip-reveal（user 2026-08-11）——現群組滑出各自 clip-reveal-wrapper 遮罩
    // （playRevealExit 每塊四向隨機、每次重抽，user 2026-11-21；原本一律往下沉；全部同時）→ 切 data-fgroup（CSS group-hide 收舊顯新）→ 新群組
    // 藏回遮罩外再滑入（hideMobileBlocks 同樣四向）。fourWay 會把遮罩補成兩軸都裁
    if (usesMobileFooter()) {
      const groupBlocks = () => Array.from(area.querySelectorAll(TABLET_GROUP_SELECTOR))
        .filter((el) => /** @type {HTMLElement} */ (el).offsetParent !== null);
      await Promise.all(groupBlocks().map((el) => new Promise((r) => setTimeout(r, prefersReducedMotion() ? 0 : socialIconDelay(el) * 1000))
        .then(() => playRevealExit([el], { stagger: 0, duration: DUR.base, fourWay: true }))));   // phase 1：現群組滑出
      area.dataset.fgroup = group;
      applyGroupVisibility(area);       // JS 收舊群組顯新群組（取代舊 CSS 三向互斥）
      const scroll = area.querySelector(':scope > .footer-scroll');
      if (scroll) scroll.scrollTop = 0;   // 新分頁從頭看（tab 列在捲動框外、不會跟著回頂）
      const entering = groupBlocks();   // 切換後 visible = 新群組
      if (entering.length) {
        hideMobileBlocks(entering);     // 已包 wrapper（init 時）→ 重抽四向起點
        // 文字區塊全部同步滑入、icon 依序（user 2026-08-11：icon 塊在 DOM 最前、有 stagger 時比文字早到位＝「icon 比文字快」；退場本就同步）。
        playClipRevealScatter(entering, (_i, el) => socialIconDelay(el));   // phase 2：新群組進場
      }
      return;
    }
    await playScatterGroupExit();           // phase 1：現群組出場（桌面 scatter）
    area.dataset.fgroup = group;            // 據此收非 active 群組，下面重跑 scatter 只抓 active 群組
    applyGroupVisibility(area);
    stopShuffleLoop();
    unwrapFooterAnim(footer, true);
    await initFooterScatter(footer, { animate: true, keepHeight: true });   // phase 2：新群組進場（不長高，見 growForOtherGroups）
  } finally {
    _footerSwitching = false;
    // 延一個 macrotask 才落旗：re-parent 的假 mouseenter 是 async 補發、可能還在佇列
    setTimeout(() => { _footerReparenting = false; }, 0);
  }
}

// 綁 tab click（persistent，dataset guard 防 reinit 重綁）+ 隨機微旋轉（呼應散佈卡傾斜）。
// hover 抽隨機角、離開直接定案該角（user 2026-09-12：一次 hover 只轉一次，撤「離開再抽新角」）——走全站 arrow-spin
// （桌面 only gate 內建，手機/平板不觸發＝維持原「不旋轉」）；transform transition 由 footer.css .footer-tab 備妥。
// 初始一次性 ±[1,3]° 當 committed 起點；跨 tab 切換 unwrapFooterAnim 不清 .footer-tab 故持久。
function bindFooterTabs(footer) {
  footer.querySelectorAll('.footer-tab').forEach((t) => {
    const el = /** @type {HTMLElement} */ (t);
    if (el.dataset.tabBound) return;
    el.dataset.tabBound = '1';
    const initial = (Math.random() < 0.5 ? -1 : 1) * rand(1, 3);   // ±[1,3]°，保證非 0
    el.style.transform = `rotate(${initial.toFixed(2)}deg)`;   // 靜止傾斜（arrow-spin 只在 hover/leave 才重繪，需先畫出起始角）
    let lastDeg = initial, hoverDeg = initial;
    const spin = bindArrowSpin(el, (d) => { lastDeg = d; el.style.transform = `rotate(${d}deg)`; },
      { initial, ignoreEnter: () => _footerReparenting, clickReroll: () => !el.classList.contains('is-active') });
    // 這兩個 listener 綁在 arrow-spin 之後：enter 時 lastDeg 已被 arrow-spin 寫成預覽角；
    // leave 時 arrow-spin 先回寫舊定案角，同幀再 commit(hoverDeg) 蓋回 → 視覺停在 hover 角、離開不再轉
    el.addEventListener('mouseenter', () => { hoverDeg = lastDeg; });
    el.addEventListener('mouseleave', () => spin.commit(hoverDeg));
    el.addEventListener('click', () => {
      // 點已 active 的 tab＝無效（不轉、不捲；全站 nav btn 一致，user 2026-10-04）——上面 clickReroll 同判
      if (el.classList.contains('is-active')) return;
      // tab 列放不下時是水平 scroll strip：點到的 tab 捲到列中間（同 activities／about 的 nav btn，user 2026-11-16；桌面 2026-12-23 起同）。
      // 只動 bar 自己 scrollLeft、放得下或捲程不足原生 clamp。除以 scale：矮視窗的桌面卡整張縮小（applyCardScale），rect 是縮過的
      const bar = /** @type {HTMLElement | null} */ (el.closest('.footer-tabs'));
      if (bar) {
        const s = bar.getBoundingClientRect(), b = el.getBoundingClientRect();
        const scale = s.width / bar.offsetWidth || 1;
        bar.scrollTo({ left: bar.scrollLeft + ((b.left + b.width / 2) - (s.left + s.width / 2)) / scale, behavior: 'smooth' });
      }
      if (el.dataset.fgroup) switchFooterGroup(footer, el.dataset.fgroup);
    });
  });
}

// tab 名英中各最多兩行、放不下就加寬（user 2026-10-19）：從 CSS 起跳寬（--tab-text-cap）開始，兩行裝不下才二分搜
// 「剛好兩行」的最窄寬；英中取大者共用（--tab-text-w）。量 offset*/scrollWidth＝layout 值，不受 tab／footer 旋轉影響
function fitTabText(footer) {
  footer.querySelectorAll('.footer-tab').forEach((t) => {
    const tab = /** @type {HTMLElement} */ (t);
    if (tab.offsetParent === null) return;
    tab.style.removeProperty('--tab-text-w');
    const spans = /** @type {HTMLElement[]} */ (Array.from(tab.querySelectorAll('.footer-tab-en, .footer-tab-zh')))
      .filter((s) => s.textContent.trim());
    if (!spans.length) return;
    const cap = Math.ceil(parseFloat(getComputedStyle(spans[0]).maxWidth)) || 0;
    let w = cap;
    spans.forEach((s) => {
      s.style.whiteSpace = 'nowrap';
      s.style.maxWidth = 'none';
      const oneLine = s.scrollWidth + 1, lineH = s.offsetHeight;
      s.style.whiteSpace = '';
      const fits = (px) => { s.style.maxWidth = `${px}px`; return s.offsetHeight <= lineH * 2 + 1; };
      if (!fits(w)) {
        let lo = w, hi = oneLine;   // lo 裝不下、hi（一行寬）必裝得下
        while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (fits(mid)) hi = mid; else lo = mid; }
        w = hi;
      }
      s.style.maxWidth = '';
    });
    if (w > cap) tab.style.setProperty('--tab-text-w', `${w}px`);
  });
}

// tab 列可左右拖動（未來 tab 多、超出寬度時）：滑鼠按住拖曳捲 scrollLeft；觸控走原生 overflow-x pan（不攔）。
// 無 chevron、無可見 scrollbar（CSS 隱藏）。拖動（moved）後 capture 攔 click 免誤切 tab。persistent + dataset guard 防重綁。
// ⚠️ 寬度夠（無溢出）時不啟動拖曳（user 2026-08-11）——pointerdown 當下檢查 scrollWidth，免得拖曳態誤攔 click。
export function makeTabsDraggable(tabs) {
  if (!tabs || tabs.dataset.dragBound) return;
  tabs.dataset.dragBound = '1';
  let down = false, startX = 0, startScroll = 0, moved = false;
  const onMove = (e) => {
    if (!down) return;
    const dx = e.clientX - startX;
    if (Math.abs(dx) > 4) moved = true;
    tabs.scrollLeft = startScroll - dx;
  };
  const onUp = () => {
    down = false;
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
  };
  tabs.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.pointerType !== 'mouse') return;   // 只滑鼠拖曳；觸控用原生 overflow scroll
    if (tabs.scrollWidth <= tabs.clientWidth + 1) return;      // 寬度夠（無溢出）＝不需拖曳，直接放行 click
    down = true; moved = false;
    startX = e.clientX; startScroll = tabs.scrollLeft;
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
  });
  // 拖動後（moved）capture 階段攔 click（早於 tab 自身 click）→ 不誤觸 switchFooterGroup。
  tabs.addEventListener('click', (e) => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
}

// 頂部整條保留區（隱形 obstacle，滿寬）：從頂到 tabs 底 + gap → scatter 卡片全排到 tab 那條之下，
// tab 右邊整條淨空（user req2）。用 .footer-tabs 容器 offsetHeight 算高（涵蓋兩顆 tab 較高者 + pt）。
// 元素常駐 area（.footer-random > .footer-tab-reserve ≥1200 CSS 給 display:block；<1200 由 base display:none 收）。
function reserveTabRow(tabs, area) {
  if (!tabs || !area) return null;
  let res = /** @type {HTMLElement | null} */ (area.querySelector(':scope > .footer-tab-reserve'));
  if (!res) {
    res = document.createElement('div');
    res.className = 'footer-tab-reserve';
    res.setAttribute('aria-hidden', 'true');
    area.appendChild(res);
  }
  res.style.left = '0';
  res.style.top = '0';
  res.style.width = '100%';
  // 扣 padding-bottom：那段只是給旋轉 tab 角的裁切緩衝（footer.css），不算 tab 列高；
  // 加 offsetTop：容器 margin-top 為負（上緣餘量往上借），reserve 從 0 起算要扣回
  const padB = parseFloat(getComputedStyle(tabs).paddingBottom) || 0;
  res.style.height = `${Math.ceil(tabs.offsetTop + tabs.offsetHeight - padB + CARD_GAP_PX)}px`;
  res.style.pointerEvents = 'none';
  return res;
}

// 說明文字（Office Hours）整條滿寬當 obstacle（user 2026-10-20：卡片不進它那一條、只排上方＝它自己一個空間），
// 同 tab 列的 reserveTabRow：隱形條貼區底、高＝說明文字旋轉外接框高＋卡距。目前分頁沒說明文字＝拆掉保留條
function reserveNoteRow(note, area) {
  let res = /** @type {HTMLElement | null} */ (area.querySelector(':scope > .footer-note-reserve'));
  if (!note) { if (res) res.remove(); return null; }
  if (!res) {
    res = document.createElement('div');
    res.className = 'footer-note-reserve';
    res.setAttribute('aria-hidden', 'true');
    area.appendChild(res);
  }
  const deg = parseFloat((note.style.transform.match(/rotate\(([-\d.]+)deg\)/) || [])[1]) || 0;
  const bb = rotatedBBox(note.offsetWidth, note.offsetHeight, deg);
  res.style.left = '0';
  res.style.bottom = '0';
  res.style.width = '100%';
  res.style.height = `${Math.ceil(bb.h + CARD_GAP_PX)}px`;
  res.style.pointerEvents = 'none';
  return res;
}

// 「不跑隨機散佈、改走線性 clip-reveal」的 gate。2026-08-08 由 <768 提到 <1200（對齊 header 漢堡切點、user）：
//   - 768–1199 = 窄桌面 hybrid（logo 靠左縮小 + 右欄由上往下線性列表，CSS 在 footer.css hybrid 段）
//   - <768     = 完整手機版（logo 疊最上）
//   兩者右側都是線性堆疊、都走 initFooterMobileReveal（無 shuffle/無隨機方向）；只有 ≥1200 才跑 scatter。
// 矮橫向（橫向手機）不論寬度一律線性（user 2026-07-04「橫向一切以手機版為主」）。init/exit/reset 三處共用此判斷。
function usesMobileFooter() {
  return SCCDHelpers.isMobileLayout();
}

// 排不進（沒有驗證過的版面）就讓上區長高 80px 再排、最多 4 次：好過卡片疊在一起（user 2026-10-03 說明文字佔掉左下角後
// 1200×800 級約三成排不進）。resize／跨斷點重建時 unwrapFooterAnim 還原高度。canGrow false（切分頁）＝同高度重試，仍排不進就用最後一組
async function fitLayout(footer, area, anchors, obstacles, canGrow) {
  const right = /** @type {HTMLElement | null} */ (footer.querySelector('.footer-right'));
  let layout = (await buildLayoutCache(area, anchors, obstacles))[0];
  let grew = false;
  for (let i = 0; i < 4; i++) {
    applyPlacement(layout);
    if (layout.length === anchors.length && verifyPlacement(area, anchors, obstacles)) break;
    if (canGrow && right) {
      right.style.minHeight = `${right.offsetHeight + 80}px`;
      grew = true;
      fitCardWidth(footer);   // 長高＝k 變小 → 版面寬再放大，重排吃新寬
    }
    layout = (await buildLayoutCache(area, anchors, obstacles))[0];
  }
  return { layout, grew };
}

// 建散佈時就把其他分頁也各排一次、上區長到最高那個需要的高（user 2026-12-14）：原本卡開著切到排不進的分頁才長高＝
// 整張瞬間縮一級（applyCardScale）、字變小還閃一下。中途不讓出畫面（buildLayoutCache 只找一組、不等 rAF）＝暫時顯示的別的分頁不會被畫出來
async function growForOtherGroups(footer, area, fixedObstacles) {
  const active = area.dataset.fgroup;
  const groups = Array.from(footer.querySelectorAll('.footer-tab'), (t) => /** @type {HTMLElement} */ (t).dataset.fgroup)
    .filter((g) => g && g !== active);
  let grew = false;
  for (const g of groups) {
    area.dataset.fgroup = g;
    applyGroupVisibility(area);
    const raw = /** @type {HTMLElement[]} */ (Array.from(footer.querySelectorAll(ITEM_SELECTORS.join(','))))
      .filter((el) => el.offsetParent !== null);
    if (!raw.length) continue;
    const anchors = wrapItemsInAnchors(raw);
    applyOfficeSnugWidth(raw.find((el) => el.matches('.footer-office')) || null);
    const note = getFooterNote(area);
    if (note && !note.style.transform) note.style.transform = `rotate(${((Math.random() < 0.5 ? -1 : 1) * rand(1, 3)).toFixed(2)}deg)`;
    if ((await fitLayout(footer, area, anchors, [...fixedObstacles, reserveNoteRow(note, area)].filter(Boolean), true)).grew) grew = true;
    anchors.forEach((a) => a.replaceWith(...a.childNodes));   // 排法全寫在 anchor 上，拆掉＝還原；真的切過去時照常重包
  }
  area.dataset.fgroup = active;
  applyGroupVisibility(area);
  return grew;
}

export async function initFooterScatter(scope, opts = {}) {
  const footer = scope || document.querySelector('footer.footer-shell, footer#site-footer-static');
  if (!footer) return;
  // animate 預設 false＝靜態就位（user 2026-08-10：刷新/往下捲到 footer 不要進場動畫，跟直接 scroll 到 footer 一樣）。
  // 只有跨 1200 resize 重建（reinitVisibleFooters 傳 true）才播進場——否則拉寬過 1200 scatter 沒接管會一片空白。
  const animate = opts.animate === true;

  bindFooterBreakpointReinit();   // 綁一次：跨 1200 寬度邊界時重建 footer（scatter↔線性）重播進場、免空白
  bindFooterOverlay();            // 綁一次：真桌面覆蓋卡的開／關（listener 自己 gate 桌面）
  ensureFooterBtn(footer);        // 開卡鈕（全站，footer.css）；全尺寸都建＝跨斷點不用重建

  // <1200（窄桌面 hybrid + 手機）：footer 走線性 clip-reveal（無散佈）；≥1200 才 scatter。見 usesMobileFooter()
  if (usesMobileFooter()) { initFooterMobileReveal(footer, animate); return; }

  const area = footer.querySelector('.footer-random');
  if (!area) return;

  // 群組顯隱先套（CMS 化後由 JS 管，見 applyGroupVisibility）→ 下面 offsetParent 過濾才會排除非 active 群組
  applyGroupVisibility(area);

  // 進場版（切分頁／跨斷點）：說明文字 CSS 是 opacity 1（不像散佈卡 anchor 預設 0 藏著），transform 又被 unwrap 清掉
  // → 下面 await 期間會先閃一下才 clip-reveal（user 2026-10-03）→ 同步先藏進遮罩
  const noteInnerEarly = animate ? getFooterNoteInner(area) : null;
  if (noteInnerEarly && typeof gsap !== 'undefined') gsap.set(noteInnerEarly, revealHidden());

  const rawItems = /** @type {HTMLElement[]} */ (
    Array.from(footer.querySelectorAll(ITEM_SELECTORS.join(',')))
      // 排除 display:none 的 item。不排除的話 wrapItemsInAnchors 會把 0×0 元素也包進 anchors，
      // generatePlacement 對 0×0 continue 跳過 → placement.length < anchors.length → verify 條件
      // 「length 必須相等」整輪丟 → 每次 shuffle 都 30 次失敗走 fallbackLayout → 所有 item 回原位。
      .filter((el) => el.offsetParent !== null)
  );
  if (rawItems.length === 0) return;

  // 必須先等 layout ready 才建 .footer-anchor。
  // router.js 的「無 .footer-anchor → 重 init」recovery 機制把 anchor 存在當「init 成功」proxy；
  // 若 await 前就 wrap，display:none / 0×0 race 時也會建 anchor → recovery 永遠跳過 → footer 卡壞狀態。
  const ready = await awaitLayoutReady(area);
  if (!ready) return;
  fitCardWidth(footer);   // 矮螢幕縮卡的版面寬：要在量 tab 列／散佈之前定

  const anchors = wrapItemsInAnchors(rawItems);
  const items = anchors.map((a) => a.firstElementChild).filter(Boolean);
  if (anchors.length === 0 || items.length === 0) return;

  // 地址卡寬度貼齊實際文字（去掉 max-w-sm 撐出的右側空白）；在 GSAP transform 套上前量最準
  applyOfficeSnugWidth(footer.querySelector('.footer-office'));

  // 學系/關聯單位 tabs + 滿寬 reserve obstacle（涵蓋 tabs 整條）→ 卡片全排到 tab 下方、右邊整條淨空（user req2）。
  // radio 切換散佈群組。
  bindFooterTabs(footer);
  bindLegalChips(footer);
  fitTabText(footer);
  const tabs = /** @type {HTMLElement | null} */ (footer.querySelector('.footer-tabs'));
  const privacy = /** @type {HTMLElement | null} */ (footer.querySelector('.footer-privacy'));
  // tab 列止於 legal 欄左緣：加寬後的 tab 不鑽到 legal 底下，排不下就列內左右拖動（unwrapFooterAnim 清掉）
  if (tabs && privacy) tabs.style.maxWidth = `${privacy.offsetLeft}px`;
  makeTabsDraggable(tabs);
  const reserve = reserveTabRow(tabs, area);
  // 文字 block 套初始三原色底色 + 綁 hover（抽新角、shuffle 時原地不動）
  applyAccentColors(items);
  bindAnchorHover(anchors);
  // 切分頁（keepHeight）不再長高：高度在第一次建的時候就照所有分頁定好了
  const grewOthers = opts.keepHeight ? false : await growForOtherGroups(footer, area, [reserve, privacy].filter(Boolean));

  // 分頁說明文字（左下角）：靜止傾斜抽一次（同 tab ±[1,3]°；inline 被 unwrapFooterAnim 清掉才重抽），要在量 obstacle 前定好
  const note = getFooterNote(area);
  if (note && !note.style.transform) note.style.transform = `rotate(${((Math.random() < 0.5 ? -1 : 1) * rand(1, 3)).toFixed(2)}deg)`;
  const noteInner = note ? note.querySelector('.footer-note-inner') : null;

  // 2026-09-27 版面：上區散佈（tabs 左上、legal 右上整高、copyright 貼底）、下區 logo bar 不在 area 內。
  // legal 整條（右側整高）當一個 obstacle：卡片不進 legal 區（user 2026-09-27「他們是一個整體」）。
  // 說明文字整條滿寬擋住（user 2026-10-20：它自己一個空間、卡片只在上方；10-03 的「只擋自己那塊」作廢）。
  const obstacles = [reserve, privacy, reserveNoteRow(note, area)].filter(Boolean);

  // 初始：items 沉入 anchor 遮罩下（clip-reveal 起點；anchor opacity 從 CSS default 0 起）
  hideItemsClip(items);

  // Init 階段 build 1 個 verified layout 當 initial display + 後續 shuffle fallback
  // （shuffle 即時 generate 30 次都失敗時用這個保底）
  const fit = await fitLayout(footer, area, anchors, obstacles, !opts.keepHeight);
  const fallbackLayout = fit.layout;
  // 上區長高會連版面寬一起放大（fitCardWidth）→ tab 列寬重對一次，不然第一次切分頁時才突然變寬
  if (tabs && privacy) tabs.style.maxWidth = `${privacy.offsetLeft}px`;
  if ((fit.grew || grewOthers) && typeof ScrollTrigger !== 'undefined') ScrollTrigger.refresh();   // 文件變高，捲動觸發點要重量

  // 套 initial layout
  applyPlacement(fallbackLayout);

  // 等 1 frame 讓 gsap.set 位置 settle 後再 reveal
  await new Promise((r) => requestAnimationFrame(r));

  // 預設靜態就位（刷新不進場）；只有 animate（跨 1200 resize 重建）且非 reduced-motion 才播滑入 reveal。
  if (typeof gsap !== 'undefined') {
    gsap.set(anchors, { opacity: 1 });
    if (animate && !prefersReducedMotion()) {
      playClipRevealScatter(items);
      // 已由上方 noteInnerEarly 藏好（四向隨機）→ 從那一邊滑回
      if (noteInner) gsap.to(noteInner, { xPercent: 0, yPercent: 0, duration: revealDur(noteInner), ease: EASE.enter, overwrite: 'auto', clearProps: 'transform' });
    } else {
      gsap.set(items, { clearProps: 'transform' });   // 清掉 hideItemsClip 的 yPercent 沉沒 → 直接就位
      if (noteInner) gsap.set(noteInner, { clearProps: 'transform' });   // 切分頁時沉出去的，靜態重建也要回來
    }
  } else {
    anchors.forEach((a) => { a.style.opacity = '1'; });
  }

  if (!prefersReducedMotion()) startShuffleLoop(area, anchors, obstacles, items, fallbackLayout);
  if (_footerOpen) applyCardScale(footer);   // 開著時重建（resize）→ 縮放比例跟著重算
}

// ── footer＝蓋在頁面上的卡（真桌面 user 2026-10-19）；開關＝右下 footer 鈕（user 2026-11-04，取代頁底滾輪推卡）────
// 手機／iPad／矮橫向同日改成整屏 slide-in（footer.css：100lvh、在 header 下＝頂端浮 header logo；不轉角、不縮卡、內容多＝卡內捲）——
// footer 從此不在任何版型的捲動流裡（舊的「捲到頁尾 footer」退場／復位／header 收起／磁吸都已拿掉）
// 卡不在捲動流裡（footer.css 真桌面段 position:fixed、平常停在視窗下）：點鈕 → 卡以這次新抽的 ±[1,2]° 從自己的底邊往上 clip-reveal；
// 再點鈕／點卡外（backdrop）／換頁（router playFooterExit）→ 沿原路沉回去（點卡上空白處不關）。卡底在鈕上方（footer.css --footer-card-bottom）。
// header（logo／mode／menu）不收、浮在卡上；開卡時墊一層 .footer-backdrop 吃掉卡外的滑鼠操作（點／滾輪＝關卡，不碰後面內容）。
// footer:open（document）→ header.js 關桌面 menu；footer:progress → 桌面 logo 同拍縮小／還原；非桌面的 mode／menu 鈕被 footer 蓋住（coverHeaderBtns）、logo 換 footer 對比色（syncFooterLogo）。
const OVERLAY_HIDE_YPERCENT = 130;   // 停放位：卡整張在視窗下（custom-scrollbar 等量 footer 位置的才不會當成 footer 在畫面內）
// 卡跟鈕之間的 gap＝桌面 menu 打開時 menu 鈕底到第一個選項（About）頂的距離＝鈕底與 nav line 的中點，視窗高 960＝31
// （user 2026-11-04「用 menu 到 about btn 那個 gap」、2026-11-16 釐清是 menu 的選項不是頁內 nav btn；variables.css --menu-gap 同式）
const menuGap = () => { const g = SCCDHelpers.headerGeom(); return (g.logoTop + g.logoSm + 36 - g.btnBottom) / 2; };
// 卡底離視窗底：鈕底（＝menu 鈕離頂，--desk-bottom-anchor）＋鈕 48＋gap＝鏡像 menu 鈕底（footer.css --footer-card-bottom 同式）
const cardBottom = () => SCCDHelpers.headerGeom().btnBottom + menuGap();
// 框（視覺 px）：底＝footer 鈕頂 − gap；頂在 menu 鈕那側＝鈕底＋gap（＝menu 第一個選項的頂線；footer.css .footer-inner min-height 的框），
// 在 logo 那側＝logo 底＋gap＝比 menu 側低 logoDrop（logo 底比鈕底低的量）
const logoDrop = () => { const g = SCCDHelpers.headerGeom(); return g.logoTop + g.logoSm - g.btnBottom; };
const cardFrameH = () => window.innerHeight - SCCDHelpers.headerGeom().btnBottom - menuGap() - cardBottom();
const CARD_DUR = DUR.slow;   // 關卡的時長；開＝全站速度規則照卡高算（tweenReveal）。開關同曲線（EASE.enter：退場用 .in 起步慢會顯拖）
// 矮螢幕整張等比縮（user 2026-10-20「縮卡，空間夠就不調」）：卡的版面高 h 放不進「不轉時的框」（卡頂被 logo 卡住：logo 底＋gap → 卡底）時
// scale＝框高/h（下限 0.75＝字約 10.5px），繞中心縮＋y 補償讓視覺底仍在卡底線；空間夠＝1:1、y 0。
// 縮到下限仍放不進：保住卡頂（logo 永遠不被蓋，user 的主訴）、底邊往下沉去蓋頁卡／視窗底緣。
// logo 底＝logo 頂＋縮小態 logo（SCCDHelpers.headerGeom，依視窗高）；全開時 logo 一定縮到小（header.js footerLogoSize）
const CARD_SCALE_MIN = 0.75;
const cardAvailH = () => cardFrameH() - logoDrop();
const cardScaleFor = (h) => Math.max(CARD_SCALE_MIN, Math.min(1, cardAvailH() / (h || 1)));
// 縮卡不縮寬（user 2026-10-27）：版面寬放大成 框寬÷k → 縮完視覺寬剛好貼回左右 container padding（原本等比縮連寬一起窄、
// 1366×657 每邊多內縮 ~156）。散佈是 px 座標 → 必須在排版前定寬（initFooterScatter，長高後再定一次）；
// k 記在 dataset 給 applyCardScale 用＝寬與縮放同一個 k。footer.css 的 left/right 吃 --card-ext
function fitCardWidth(shell) {
  if (typeof gsap === 'undefined') return;
  const ext0 = parseFloat(shell.style.getPropertyValue('--card-ext')) || 0;
  const frameW = shell.offsetWidth - 2 * ext0;
  const k = cardScaleFor(cardHeightAt(shell, logoDrop()));
  shell.dataset.cardK = String(k);
  shell.style.setProperty('--card-ext', `${(frameW * (1 / k - 1) / 2).toFixed(1)}px`);
}
// 傾角（user 2026-11-16「上邊旋轉之後的 gap 要跟 footer 底部到鈕的 gap 一致」）：卡繞中心轉 θ，左右兩端各升／降 r＝(視覺寬/2)·sinθ。
// 轉完要守的三個 gap 都是 menuGap：① 卡底在 footer 鈕正上方 ② 卡頂在 menu 鈕正下方 ③ 卡頂左角在 logo 底下；②③ 取較緊的那個。
//   右上翹（θ<0）：整張往下移 r → ①② 同時成立＝右側上下兩個 gap 相等；翹得不夠多（2r < logoDrop）時 ③ 較緊、卡高再少一點；
//   左上翹（θ>0，翹向 logo）：③ 較緊＝卡高少 logoDrop＋2r、往上移 r；② 會比 gap 大（卡頂被 logo 卡住，幾何上補不了）。
// 要少的高＝--card-trim（footer.css .footer-inner 的 min-height 吃）。內容撐著縮不了那麼多（矮視窗、已經在縮卡）＝縮多少算多少、
// 縮不掉的上下各吃一半，左上翹的角度也跟著收小（maxCwTilt）：最多各吃掉 gap 的 TILT_BITE，不然卡頂的角直接頂到 logo、卡底壓向 footer 鈕
const CARD_TILT = [1, 2];   // ±度數（每次開卡重抽）
const TILT_BITE = 1 / 3;
const sinDeg = (deg) => Math.sin(Math.abs(deg) * Math.PI / 180);
// 這個角度下卡要比 menu 側的框矮多少（版面 px；k＝縮卡比例，傾角那項的 k 在寬裡抵掉）
const tiltTrim = (shell, deg, k) => Math.max(0, logoDrop() / k + Math.sign(deg) * shell.offsetWidth * sinDeg(deg));
// 定寬後內容變寬可能變矮（框高/h 變大）→ 取定寬時的 k，寬才剛好；沒定過寬（init 中途 return）＝當下算
const cardK = (shell) => Math.min(cardScaleFor(cardHeightAt(shell, logoDrop())), Number(shell.dataset.cardK) || 1);
function maxCwTilt(shell) {
  const k = cardK(shell);
  const room = cardHeightAt(shell, tiltTrim(shell, 0, k)) - cardHeightAt(shell, tiltTrim(shell, CARD_TILT[1], k));   // 從不轉的高還縮得掉多少（版面 px）
  return Math.asin(Math.min(1, (menuGap() * TILT_BITE + room * k / 2) / (shell.offsetWidth * k / 2))) * 180 / Math.PI;
}
// 卡在某個 --card-trim 下的版面高（量完還原；同一 task 內不繪製）
function cardHeightAt(shell, trim, el = shell) {
  const cur = shell.style.getPropertyValue('--card-trim');
  shell.style.setProperty('--card-trim', `${trim}px`);
  const h = el.offsetHeight;
  if (cur) shell.style.setProperty('--card-trim', cur); else shell.style.removeProperty('--card-trim');
  return h;
}
// 散佈區現在比「最矮的卡」（左上翹到最大角）高出多少：卡片只排在最矮那段（generatePlacement 扣掉）
// ＝之後不管抽到哪個角開卡，卡片都在卡內、不壓到貼底的說明文字。內容撐著的矮視窗＝卡高不隨角度變＝0
function layoutSlack(area) {
  const shell = /** @type {HTMLElement | null} */ (area.closest('.footer-shell'));
  if (!shell || !SCCDHelpers.isDesktopLayout()) return 0;
  return Math.max(0, area.offsetHeight - cardHeightAt(shell, tiltTrim(shell, CARD_TILT[1], cardK(shell)), area));
}
function applyCardScale(shell) {
  if (typeof gsap === 'undefined') return;
  const scale = cardK(shell);
  const trim = tiltTrim(shell, _rot, scale);
  shell.style.setProperty('--card-trim', `${trim.toFixed(1)}px`);
  const h = shell.offsetHeight || 1;
  const drop = Math.sign(_rot) * shell.offsetWidth * scale / 2 * sinDeg(_rot);   // 卡右端因傾角下降的量（右上翹為負）
  // 卡比這個角度的框高多少（負＝框還有剩：縮卡中的右上翹，k 是照不轉的框定的）
  const diff = scale * h - (cardFrameH() - trim * scale);
  // 高出來的：縮到下限仍超出「不轉的框」的那截整個往下沉（保住卡頂），其餘（傾角補不掉的）上下各吃一半；框有剩＝上下平分（右側兩個 gap 仍相等）
  const over = Math.max(0, diff);
  const sink = Math.min(over, Math.max(0, scale * h - cardAvailH()));
  // 繞中心縮會把底抬高 (1−k)h/2 → 往下補回；−drop＝卡底在 footer 鈕正上方回到 gap
  const y = (1 - scale) * h / 2 - drop + (over + sink) / 2 + Math.min(0, diff) / 2;
  gsap.set(shell, { scale, y });
}
let _footerOpen = false;
let _overlayBound = false;
let _closePromise = null;   // 退場中：router 再問就等同一個
let _closeDone = null;      // 退場收尾（resolve）；被新一次 open 打斷時先結掉，router 不會等不到
let _backdrop = null;
let _rot = 0;                 // 這次開卡的角
const _reveal = { p: 0 };     // 0＝藏在自己底邊下、1＝全開；開／關都補間它＝收到一半再開從原地接著升

function getOverlayFooter() {
  const f = document.querySelector('footer.footer-shell');
  // fixed 元素 offsetParent 恆 null → 用有沒有 box 判顯隱（library/atlas/create 容器 display:none）
  return f instanceof HTMLElement && f.getClientRects().length ? f : null;
}
function finishClose() { const f = _closeDone; _closeDone = null; _closePromise = null; releaseWheel(); if (f) f(); }

// 卡下透明墊：卡外任何滑鼠操作先關卡、不穿到後面的內容（user 2026-10-19）；header z 更高不受影響
function showBackdrop() {
  if (_backdrop) return;
  const b = document.createElement('div');
  b.className = 'footer-backdrop';
  b.setAttribute('aria-hidden', 'true');
  b.addEventListener('click', () => closeFooter());
  document.body.appendChild(b);
  document.body.classList.add('footer-card-open');   // CSS：mode／menu 鈕放行給 backdrop、mode3 鉛筆沉到卡下
  _backdrop = b;
}
function hideBackdrop() { if (_backdrop) { _backdrop.remove(); _backdrop = null; document.body.classList.remove('footer-card-open'); } }

// 卡的 clip-reveal（遮罩＝卡自己的框、跟著卡轉）：clip 從底邊收 c、同時沿卡自己的軸往下推 c×視覺高 → 看得到的那截底邊永遠貼在終點框底
//（navChipHidden 同算法；多乘縮放＝矮螢幕縮卡時視覺高是 k·h）。CSS translate 在 GSAP transform 之外＝螢幕座標，所以向量要自己轉角度
function drawReveal(shell, h) {
  const c = 1 - _reveal.p;
  const th = _rot * Math.PI / 180;
  shell.style.translate = `${(-h * c * Math.sin(th)).toFixed(2)}px ${(h * c * Math.cos(th)).toFixed(2)}px`;
  shell.style.clipPath = `inset(0% 0% ${(c * 100).toFixed(3)}% 0%)`;
}
function tweenReveal(shell, p, onComplete) {
  const h = shell.offsetHeight * (Number(gsap.getProperty(shell, 'scaleY')) || 1);
  // 開＝全站速度規則（motion.js durFor：卡多高跑多久，user 2026-12-12）；關照舊 CARD_DUR。回傳時長給 logo 同拍用（emitProgress）
  const duration = prefersReducedMotion() ? 0 : (p ? durFor(h) : CARD_DUR);
  gsap.to(_reveal, {
    p, duration, ease: EASE.enter, overwrite: true,
    onUpdate: () => { drawReveal(shell, h); syncFooterLogo(shell); coverHeaderBtns(shell); },
    onComplete: () => { onComplete(); syncFooterLogo(shell); coverHeaderBtns(shell); },
  });
  return duration;
}
// 非桌面整屏 footer：header 的 mode／menu 鈕不退場，是被升上來的 footer 蓋過去（user 2026-11-19「不會退場是沒錯，但 footer 的 z index
// 會比它們還高，遮蓋」；11-04～11-18 是鈕自己收起）。鈕跟 logo 同在 header 這個 stacking context（footer 要留在 logo 下）＝z 排不出
// 「蓋鈕不蓋 logo」→ 每幀照 footer 頂把鈕欄從底往上裁，看起來就是被 footer 蓋住；裁掉的地方本來就點不到，蓋滿再掛 inert（鍵盤也進不去）。
// 裁的是兩顆鈕的外層欄（不轉）：鈕自己有 hover 抽的角，裁在鈕上＝裁切線跟著歪；四周放寬 PAD 不裁到凸出的角
function coverHeaderBtns(shell) {
  if (SCCDHelpers.isDesktopLayout()) return;
  // 兩顆鈕共同的外層欄（各鈕另有自己的 .header-bar-clip 進場遮罩，那層歸 header.js 管、不碰）
  const btns = [...document.querySelectorAll('#site-header .mobile-header-btn')];
  let box = /** @type {HTMLElement|null} */ (btns[0]?.parentElement || null);
  while (box && !btns.every(b => /** @type {HTMLElement} */ (box).contains(b))) box = box.parentElement;
  if (!box || box.id === 'site-header') return;
  const PAD = 24;
  const r = box.getBoundingClientRect();
  const top = shell.getBoundingClientRect().top;
  const cut = r.bottom - top;                       // 鈕欄底到 footer 頂：>0＝被蓋到這麼多
  const covered = top <= Math.max(0, r.top - PAD);  // footer 頂過了鈕欄頂（含放寬）＝整顆蓋住；鈕欄貼近視窗頂時以 footer 到頂為準
  box.style.clipPath = cut <= -PAD ? '' : covered ? 'inset(0 0 100% 0)' : `inset(-${PAD}px -${PAD}px ${cut.toFixed(1)}px -${PAD}px)`;
  box.inert = covered;
}
// 非桌面整屏 footer：升起的框碰到 header logo 那幀才 fade 成 footer 對比版、離開才換回（同 slide-in-bg-sync.js syncLogo，user 2026-11-05）。
// 整屏版不轉、clip 收底邊＋往下推同量 → 框頂＝看得到的 footer 頂；header.js loadMobileLogo 看 body.footer-over-logo 挑檔
function syncFooterLogo(shell) {
  if (SCCDHelpers.isDesktopLayout()) return;
  const logo = document.getElementById('header-logo-mobile');
  if (!logo) return;
  const touching = shell.getBoundingClientRect().top < logo.getBoundingClientRect().bottom;
  if (touching === document.body.classList.contains('footer-over-logo')) return;
  document.body.classList.toggle('footer-over-logo', touching);
  /** @type {any} */ (window).__sccdReloadMobileLogo?.({ fade: true });
}
const clearReveal = (shell) => { shell.style.translate = ''; shell.style.clipPath = ''; };

// logo 跟卡同拍縮小／還原（header.js footerLogoSize）
function emitProgress(p, duration) {
  document.dispatchEvent(new CustomEvent('footer:progress', { detail: { p, duration, ease: EASE.enter } }));
}

export function openFooter() {
  const shell = getOverlayFooter();
  if (!shell || typeof gsap === 'undefined' || _footerOpen) return;
  const midClose = !!_closePromise;
  finishClose();
  _footerOpen = true;
  syncOverlayInput();
  // 開卡起、收完才摘（footer-card-open 收卡當下就摘）：點開著的 news 海報（z 10000）這段期間降到 footer 下（lists.css）
  document.body.classList.add('footer-covering');
  showBackdrop();
  setFooterBtnOpen(true);
  if (shuffleCtx) scheduleNextShuffle(SHUFFLE_INTERVAL_MS);
  if (!midClose) {   // 從停放位起步：抽角、就定位（藏在自己底邊下）；沉到一半又開＝角度位置都沿用、從原地升
    _rot = SCCDHelpers.isDesktopLayout() ? (Math.random() < 0.5 ? -1 : 1) * rand(...CARD_TILT) : 0;   // 整屏版不轉（轉了會露出四角）
    if (_rot > 0) _rot = Math.min(_rot, maxCwTilt(shell));
    _reveal.p = 0;
    gsap.set(shell, { yPercent: 0, rotation: _rot });
    // y 蓋掉 CSS 出生 translateY 被 GSAP 讀成的 px：真桌面＝縮放補償值（空間夠＝0）；整屏版不縮（卡內捲）＝0、捲回頂
    if (SCCDHelpers.isDesktopLayout()) applyCardScale(shell);
    else {
      gsap.set(shell, { y: 0 });
      // 捲動框＝資訊區裡只包 item 的 .footer-scroll（wrapMobileScroll）
      shell.querySelectorAll('.footer-scroll').forEach((el) => { el.scrollTop = 0; });
    }
    drawReveal(shell, 0);
  }
  emitProgress(1, tweenReveal(shell, 1, () => clearReveal(shell)));
  document.dispatchEvent(new CustomEvent('footer:open'));
}

export function closeFooter() {
  const shell = getOverlayFooter();
  if (!shell || typeof gsap === 'undefined') return Promise.resolve();
  if (!_footerOpen) return _closePromise || Promise.resolve();
  _footerOpen = false;
  syncOverlayInput();   // 滾輪關的（_swallowWheel）還要吞到停手，留到 releaseWheel 才卸
  hideBackdrop();
  setFooterBtnOpen(false);
  stopShuffleLoop();
  _closePromise = new Promise((resolve) => {
    _closeDone = resolve;
    emitProgress(0, tweenReveal(shell, 0, () => {
      gsap.set(shell, { yPercent: OVERLAY_HIDE_YPERCENT, rotation: 0 });   // 回停放位
      shell.style.removeProperty('--card-trim');
      clearReveal(shell);
      document.body.classList.remove('footer-covering');
      finishClose();
    }));
  });
  return _closePromise;
}

// ── footer 鈕：插在 footer 後面（SPA 在 #site-footer 容器內、首頁緊接 #site-footer-static）→ footer 藏起的頁（library/atlas/create、
// 後台掛掉的 COMING SOON）跟著藏（footer.css）。48 黑方塊＋32 icon、hover 抽角＋三原色＝header mode／menu 鈕同款；
// 遮罩（.footer-btn-mask）＝鈕本身形狀、旋轉掛遮罩，鈕在裡面四向 clip-reveal。mode3 排在鉛筆左邊（footer.css 讀 --mcp-footprint-x）
let _btn = null;
let _btnMask = null;
let _btnHidden = true;        // 出生藏在遮罩外，syncFooterBtn 才放
let _btnSawHeader = false;    // header 進場那一次放過了沒
let _routeHide = false;       // 要去／人在沒 footer 的頁（router setFooterBtnRouteHidden）
function setFooterBtnOpen(open) {
  if (!_btn) return;
  // 開著的色＝hover 那下抽的三原色（同桌面）；觸控沒 hover＝點開這下抽（每次換、避開上一次的色）
  if (open && !SCCDHelpers.canHover()) _btn.style.setProperty('--footer-btn-accent', SCCDHelpers.getRandomAccentColor(_btn.style.getPropertyValue('--footer-btn-accent')));
  _btn.classList.toggle('is-open', open);
  _btn.setAttribute('aria-expanded', String(open));
}
// footer.js 一拿到 footer 殼就先建（不等後台內容）：鈕要趕上 header 進場那一拍；全站只建一顆——footer 重建
// （router 的 broken-init 重抓、innerHTML 整個換掉）只把同一顆搬到新殼後面＝進退場狀態跟補間都不斷
export function ensureFooterBtn(shell) {
  bindFooterOverlay();   // 綁 syncFooterBtn 的 observer
  if (_btnMask) {
    if (shell.parentNode && shell.nextElementSibling !== _btnMask) shell.after(_btnMask);
    return;
  }
  const mask = document.createElement('div');
  mask.className = 'footer-btn-mask';
  // icon 走後台 site_icons（key: footer）＋本地 website-icons/footer.svg fallback
  mask.innerHTML = '<button class="footer-btn" type="button" aria-label="頁尾資訊 Footer" aria-expanded="false"><span class="icon icon-footer" aria-hidden="true"></span></button>';
  shell.after(mask);
  const btn = /** @type {HTMLElement} */ (mask.firstElementChild);
  _btn = btn;
  _btnMask = mask;
  if (typeof gsap === 'undefined') return;   // 開關卡本身就要 GSAP
  // 開著＝active（同 about history 清單鈕）：維持點下去那色（.is-open 吃 --footer-btn-accent、開著不重抽）、hover 不轉；
  // 點開時沿用 hover 角（沒 hover＝觸控才重抽），點 active 關卡＝只變色不轉角。
  // arrow-spin 的 click 要先於開關綁定＝判斷時 .is-open 還是點擊前的狀態（同 timeline.js listBtn）
  bindArrowSpin(btn, (d) => gsap.to(mask, { rotation: d, duration: DUR.fast, ease: EASE.enterSoft, overwrite: 'auto' }),
    { clickReroll: () => !btn.classList.contains('is-open') });
  btn.addEventListener('click', () => (_footerOpen ? closeFooter() : openFooter()));
  btn.addEventListener('mouseenter', () => { if (!_footerOpen) btn.style.setProperty('--footer-btn-accent', SCCDHelpers.getRandomAccentColor()); });
  _btnHidden = true;
  gsap.set(btn, revealHidden());
  syncFooterBtn();
}
// 藏在遮罩外的時機（html class／body・html inline style 一變，bindFooterOverlay 的 observer 就重判）：
// header 還沒進場（進站跟 mode／menu 鈕同拍，header.js playHeaderEntrance 掛 html.header-entered；user 2026-11-16「應該是跟著 mode 跟 menu btn 一起」）、
// 沒 footer 的頁（_routeHide）、桌面 menu 開著（選項下組 CREATE! 落在右下，同鉛筆）、
// 首頁 WATCH 播放層（z 10000 在鈕下、<main> 內＝CSS 兄弟選擇器搆不到）
const footerBtnShouldHide = () => _routeHide
  || !document.documentElement.classList.contains('header-entered')
  || document.documentElement.classList.contains('mobile-menu-open')
  || document.getElementById('video-player-overlay')?.style.display === 'flex';
/** @param {{ duration: number, ease: string }} [vars] 不給＝讓位那套；header 進場那一次＝header 鈕同時長同曲線（header.js footerShowBars 預設） */
function syncFooterBtn(vars) {
  const hide = footerBtnShouldHide();
  if (!_btn || hide === _btnHidden || typeof gsap === 'undefined') return Promise.resolve();
  _btnHidden = hide;
  const v = vars || (hide || _btnSawHeader ? { duration: DUR.medium, ease: EASE.enter } : { duration: DUR.slow, ease: EASE.enterSoft });
  if (!hide) _btnSawHeader = true;
  if (!hide && !gsap.isTweening(_btn)) gsap.set(_btn, revealHidden());   // 停好了才重抽進場方向；收到一半又放＝從原地折返
  return new Promise((resolve) => {
    gsap.to(_btn, {
      ...(hide ? revealHidden() : { xPercent: 0, yPercent: 0 }), ease: v.ease, duration: prefersReducedMotion() ? 0 : v.duration,
      overwrite: 'auto', onComplete: resolve, onInterrupt: resolve,
    });
  });
}
// 換頁（router）：去沒 footer 的頁（library／atlas／create）＝跟頁面退場同拍滑出遮罩（回 Promise 給 router 等）；
// 回到有 footer 的頁＝滑回來（user 2026-11-16「進入／離開沒有 footer 的頁面要有進退場」）。時長曲線＝mode3 鉛筆的收放
//（mode-color-panel.js DUR.medium＋EASE.enter）：鉛筆這時也一起收、一起出來（router holdModeColorPanel），兩顆並排要同拍
export function setFooterBtnRouteHidden(hide) {
  _routeHide = hide;
  return syncFooterBtn({ duration: DUR.medium, ease: EASE.enter });
}

// 開卡中的滾輪全由這支接（window capture＝游標在卡上、卡外、header logo、捲軸上都先到這）：都不捲後面的頁／內捲框；
// 卡外滾＝關卡（同點卡外），那一手勢（滑鼠連滾、觸控板慣性）關卡之後還一路吞到停手 WHEEL_GESTURE_GAP，下一次滾才捲頁（user 2026-10-27）。
// 橫向為主（tab 列橫捲）照原生
const WHEEL_GESTURE_GAP = 200;
let _swallowWheel = false;
let _lastWheelT = 0;
function releaseWheel() {
  if (_swallowWheel && !_closePromise && performance.now() - _lastWheelT >= WHEEL_GESTURE_GAP) { _swallowWheel = false; syncOverlayInput(); }
}
function onCardWheel(e) {
  if (!_footerOpen && !_swallowWheel) return;
  if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  e.preventDefault();
  e.stopPropagation();   // 頁面自己的滾輪路由（legal 欄、四頁 split 等）也不碰
  _lastWheelT = performance.now();
  window.setTimeout(releaseWheel, WHEEL_GESTURE_GAP);
  if (!_footerOpen) return;   // 收卡途中／剛收完：只吞
  const shell = getOverlayFooter();
  if (shell && !shell.contains(/** @type {Node} */ (e.target))) { _swallowWheel = true; closeFooter(); }
}
// 觸控：開卡中手指拖動不捲後面的頁；卡內照捲（整屏版內容可能比框高，overscroll contain 不帶動後面）；
// 點卡外＝backdrop click 關卡
function onCardTouchMove(e) {
  if (_footerOpen && e.cancelable && !getOverlayFooter()?.contains(/** @type {Node} */ (e.target))) e.preventDefault();
}
// 這兩支要能 preventDefault＝non-passive：掛著的期間，瀏覽器每一次滑動／滾輪都得先等主執行緒回話才能捲。
// 所以只在真的要擋的期間掛（開卡中＋關卡後吞滾輪到停手那段），平常不掛（2026-12-04 手機捲動量測：常駐掛著＝
// about 捲動 >50ms 任務 104 → 8 個、手指到畫面的延遲 p90 104 → 58ms）
let _inputBound = false;
function syncOverlayInput() {
  const on = _footerOpen || _swallowWheel;
  if (on === _inputBound) return;
  _inputBound = on;
  const fn = on ? 'addEventListener' : 'removeEventListener';
  window[fn]('wheel', onCardWheel, { capture: true, passive: false });
  window[fn]('touchmove', onCardTouchMove, { capture: true, passive: false });
}

function bindFooterOverlay() {
  if (_overlayBound) return;
  _overlayBound = true;
  // Esc＝先關 footer、不連下面那層一起關（手機 footer 可以疊在 slide-in 上；點 logo 補發的 Escape 同路，lightbox-shell.js）
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !_footerOpen) return;
    e.stopImmediatePropagation();
    closeFooter();
  }, true);
  const mo = new MutationObserver(() => syncFooterBtn());
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
  mo.observe(document.body, { attributes: true, attributeFilter: ['style'] });
  // 點卡上空白處不關（user 2026-10-20）：只有卡外（backdrop）才關；header logo 交給 router（換頁的 playFooterExit 收卡）
  // 鍵盤 Tab 進到藏著的卡＝打開（不然焦點落在畫面外）
  document.addEventListener('focusin', (e) => {
    if (!_footerOpen && e.target instanceof Element && e.target.closest('footer.footer-shell')) openFooter();
  });
}

// ════════════════════════════════════════════════════════════════
// 手機／iPad／矮橫向 footer 內容（user 2026-06-11）
//
// 桌面 footer 是 scatter（上方主體）；其餘版型簡化成線性堆疊 → 不散佈；各 block 包 overflow:clip 遮罩，
// 切分頁走 clip-reveal（switchFooterGroup）。整張的開關同桌面（openFooter／closeFooter）。
// ════════════════════════════════════════════════════════════════

// clip-reveal 的 block（querySelectorAll 回 DOM 順序：各分頁項目 → 說明文字 note（直向手機才顯示，其餘 viewport CSS 連 wrapper 收掉）→ privacy）
const MOBILE_BLOCK_SELECTOR =
  '.footer-fax, .footer-tel, .footer-office, .footer-email, .footer-info, .footer-unit, .footer-social-icon, .footer-note, .footer-privacy';

// footer 是否在視窗內（散佈 shuffle 只在看得到時跑）
function footerInViewport(footer) {
  const r = footer.getBoundingClientRect();
  const vh = window.innerHeight || 0;
  return r.bottom > 0 && r.top < vh;
}

// 線性版 block 進場起點：四向隨機、每次重抽（user 2026-11-01，對齊桌面 scatter hideItemsClip）。
// setupClipReveal 的遮罩橫向放行（給旋轉 chip 用）→ 這裡兩軸都 clip 才藏得住左右向；block 跟遮罩同寬，±110% 自身寬＝整塊出框
function hideMobileBlocks(blocks) {
  setupClipReveal(blocks);
  if (prefersReducedMotion()) return;
  blocks.forEach((b) => {
    const w = b.parentElement;
    if (w && w.classList.contains('clip-reveal-wrapper')) w.style.overflowX = 'clip';
    gsap.set(b, revealHidden());
  });
}

// 資訊區的捲動框只包各分頁的 item：tab 列在上、Office Hours（note）在下，都在框外＝跟 legal 一樣不動
// （user 2026-11-16「可以 scroll 的 box 不包含這個」；原本整個資訊區捲、兩者靠 sticky 釘住）。排法在 footer.css 直向段／landscape.css 7。
// 桌面散佈版要 item 是 .footer-random 的直接子 → 重建時 unwrapFooterAnim 連這層一起拆
function wrapMobileScroll(area) {
  if (!area || area.querySelector(':scope > .footer-scroll')) return;
  const tabs = area.querySelector(':scope > .footer-tabs');
  const stays = (c) => c.matches('.footer-tabs, .footer-tab-reserve, .footer-note-reserve, .footer-note') || !!c.querySelector(':scope > .footer-note');
  const items = Array.from(area.children).filter((c) => !stays(c));
  const box = document.createElement('div');
  box.className = 'footer-scroll';
  if (tabs) tabs.after(box); else area.prepend(box);
  box.append(...items);
}

function initFooterMobileReveal(footer, animate = false) {
  if (typeof gsap === 'undefined') return;
  // 平板 768-1199、<768 手機（2026-09-05 起）、矮橫向（2026-09-19 起）都是 tab 切換版型（radio；CSS 各自段）。
  // 綁 tab click + 可拖動。旋轉在平板/手機/矮橫向由 CSS transform:none 蓋掉。
  bindFooterTabs(footer);
  const tabsEl = /** @type {HTMLElement | null} */ (footer.querySelector('.footer-tabs'));
  makeTabsDraggable(tabsEl);
  document.fonts.ready.then(() => fitTabText(footer));   // 量字寬要等字型（已載完＝microtask，繪製前就定）
  // 平板 tabs absolute 疊在資訊區頂、不佔 flow 高 → 量實高寫進 var 給 .footer-random padding-top 預留
  // （CSS fallback 88px；offsetParent null＝<768/矮橫向 display:none 跳過不量）
  if (tabsEl && tabsEl.offsetParent !== null) {
    footer.style.setProperty('--footer-tabs-h', `${Math.ceil(tabsEl.offsetHeight)}px`);
  }
  const blocks = Array.from(footer.querySelectorAll(MOBILE_BLOCK_SELECTOR));
  if (!blocks.length) return;
  if (animate && !prefersReducedMotion()) {
    hideMobileBlocks(blocks);                         // 各包 overflow:clip 遮罩 + 四向隨機藏好
    playClipRevealScatter(blocks);
  } else {
    // 靜態就位（刷新不進場，user 2026-08-10）：仍包遮罩供之後 exit/reset 用，但 hide:false 不藏、不播進場
    setupClipReveal(blocks, { hide: false });
  }
  wrapMobileScroll(footer.querySelector('.footer-random'));   // 要在包完各 block 的遮罩之後：搬的是遮罩那層
  // 群組顯隱在「包完 wrapper 後」套：applyGroupVisibility 會連 wrapper 一起掛 .fgroup-off
  //（只藏 item 不藏空 wrapper 的話，空 wrapper 仍佔平板 flex 欄位＝幽靈空格）
  applyGroupVisibility(footer.querySelector('.footer-random'));
  // 標記 init 完成 → router 換頁的「broken init」recovery（靠缺 .footer-anchor 偵測，手機不建 anchor）不誤重跑、
  // footer 才能像桌面一樣持久（否則每次換頁重抓 footer.html 重建，clip-reveal ctx 被打斷）。
  footer.dataset.footerMobileInit = '1';
}

// 換頁（router runPageExit 同拍）：開著就整張沉下；沒開＝no-op
export function playFooterExit() {
  return closeFooter();
}

// ── 跨 1200 邊界即時重建（scatter ↔ 線性）─────────────────────────
// user 2026-08-08：擴大過 1200 時，散佈 items 若沒被 scatter JS 接管會停在 CSS 的 opacity:0 → 一片空白。
// 靠 resize 偵測跨越 1200，剝掉舊包層 + 依新 mode 重跑 initFooterScatter，重播進場動畫（不整頁 reload）。
// ⚠️只偵測「寬度」跨 1200；矮橫向 gate 的線性化由 orientation-reload 處理（避免雙重重建）。
function unwrapFooterAnim(footer, keepLegal = false) {
  // 反覆剝掉 scatter(.footer-anchor) 與 mobile/線性(.clip-reveal-wrapper) 包層，把 item 還原成原本直接子
  // （兩者可能巢狀：clip-reveal-wrapper > footer-anchor > item），guard 防意外無限迴圈。
  // keepLegal（切分頁）：legal chip 的 wrapper 帶著旋轉角，剝掉重包＝每切一次分頁三顆就跳一次角 → 留著
  const find = () => Array.from(footer.querySelectorAll('.footer-anchor, .clip-reveal-wrapper, .footer-tabs-inner, .footer-scroll'))
    .filter((w) => !(keepLegal && /** @type {HTMLElement} */ (w).dataset.legalBound));
  let guard = 0;
  let wrappers = find();
  while (wrappers.length && guard++ < 20) {
    wrappers.forEach((w) => {
      // .footer-tabs-inner 可能含多個 tab → 全部搬回（其他 wrapper 單子、迴圈一次也搬完）
      while (w.firstElementChild) { if (w.parentElement) w.parentElement.insertBefore(w.firstElementChild, w); else break; }
      w.remove();
    });
    wrappers = find();
  }
  // 清 item/logo/privacy 上的 inline 動畫殘留（scatter 的 transform/left/top/opacity、office snug width、reveal transform）
  const RESET = '.footer-social, .footer-social-icon, .footer-fax, .footer-tel, .footer-office, .footer-email, .footer-info, .footer-unit, .footer-privacy, .footer-privacy a, .footer-a11y-badge, .footer-copyright, .footer-note, .footer-note-inner';
  footer.querySelectorAll(RESET).forEach((el) => {
    const s = /** @type {HTMLElement} */ (el).style;
    s.transform = ''; s.opacity = ''; s.left = ''; s.top = '';
    s.width = ''; s.height = ''; s.marginLeft = ''; s.marginTop = ''; s.overflow = '';
    s.background = '';   // scatter 的三原色 accent 底色（applyAccentColors inline）→ 清掉，<1200 線性版跟手機一樣無底色
  });
  // 分頁鈕列舊版 clip-path wipe 殘留（改制前退場後進隱藏頁再跨斷點）→ 清掉免 tabs 永久隱形（新版 inner 已被上方 unwrap 剝掉）
  const tabsBox = footer.querySelector('.footer-tabs');
  if (tabsBox) {
    /** @type {HTMLElement} */ (tabsBox).style.clipPath = '';
    // 散佈版止於 legal 欄的寬，線性版不適用；切分頁（keepLegal）留著：清掉那一拍列變寬＝捲動位置被夾回 0、點到的 tab 不在中間
    if (!keepLegal) /** @type {HTMLElement} */ (tabsBox).style.maxWidth = '';
  }
  // 散佈排不進時 initFooterScatter 加高的上區：重建（resize／跨斷點）才還原，切分頁保留
  const right = /** @type {HTMLElement | null} */ (footer.querySelector('.footer-right'));
  if (right && !keepLegal) right.style.minHeight = '';
  delete footer.dataset.footerMobileInit;
}

function reinitVisibleFooters() {
  document.querySelectorAll('footer.footer-shell, footer#site-footer-static').forEach((f) => {
    if (!(f instanceof HTMLElement) || !f.getClientRects().length) return;  // 隱藏 footer（generate/library/atlas）不重建；桌面卡 fixed、offsetParent 恆 null 不能用
    stopShuffleLoop();
    unwrapFooterAnim(f);
    initFooterScatter(f, { animate: true });   // 跨 1200 重建才播進場（避免拉寬過 1200 一片空白）；一般刷新走靜態
  });
}

// 換一套內容重建（進出連結頁：各自一套後台 footer，footer.js syncFooterSource）：同上剝包層，重渲染完再 init（靜態就位：footer 這時收著）
export async function rebuildFooter(footer, render) {
  stopShuffleLoop();
  unwrapFooterAnim(footer);
  await render(footer).catch((e) => console.warn('[footer] render failed', e));
  initFooterScatter(footer);
}

let _footerLastNarrow = null;
let _footerReinitTimer = null;
let _footerReinitBound = false;
function bindFooterBreakpointReinit() {
  if (_footerReinitBound) return;
  _footerReinitBound = true;
  // 兩個斷點都要重建：1200（scatter↔平板 tab 版）＋ 768（平板 tab 版↔手機全群組線性——
  // 群組顯隱 .fgroup-off 由 JS 掛，跨 768 不重跑會殘留錯誤顯隱；CMS 化前由 CSS media 自動）
  const bpState = () => `${window.innerWidth < 768 ? 'phone' : window.innerWidth < 1024 ? 'tablet' : 'desktop'}`;
  _footerLastNarrow = bpState();
  window.addEventListener('resize', () => {
    const now = bpState();
    // 沒跨斷點：平板/手機是線性版、CSS 自己跟；桌面 scatter 是 px 絕對座標，散佈區縮了卡片不會跟 →
    // 拖曳停 220ms 後也重建（重跑 scatter；user 2026-09-27「畫面跑掉後馬上重排」）。
    if (now === _footerLastNarrow && now !== 'desktop') return;
    _footerLastNarrow = now;
    clearTimeout(_footerReinitTimer);
    _footerReinitTimer = window.setTimeout(reinitVisibleFooters, 220);  // debounce 等拖曳停
  }, { passive: true });
}
