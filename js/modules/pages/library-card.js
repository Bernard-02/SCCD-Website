/**
 * Library Card Stack
 * 顏色矩形卡片的幾何計算、切換動畫、marquee 渲染
 */

import { registerPageExit } from '../ui/page-exit.js';
import { registerPageCleanup } from '../ui/page-cleanup.js';
import { playPanelTitleExit, playPanelBodyExit, hidePanelTitleInstant, isPanelRevealing } from './library-panels.js';
import { DUR, EASE } from '../ui/motion.js';
import { prefersReducedMotion } from '../ui/reduce-motion.js';
import { bindArrowSpin } from '../ui/arrow-spin.js';
import { bindNavBtnHover } from '../ui/section-switch-helpers.js';
import { revealHidden, randomRevealDir } from '../ui/scroll-animate.js';

export function initLibraryCard({ onTabSwitch, onEntranceDone: onEntranceDoneCb, initialTab = 'awards' }) {

  const stack   = document.getElementById('library-card-stack');
  const grayEl  = document.getElementById('library-card-main');
  if (!stack || !grayEl) return;

  let MAIN_W = 0, MAIN_H = 0;
  // 灰卡「上下緣都錨定」：上緣距 section 頂 TOP_GAP（對齊 atlas #atlas-filter＝header+64）、下緣距底 BOTTOM_GAP，
  // 卡高 MAIN_H 撐滿中間、隨視窗高自適應（user 2026-08-24 approach 2：跨裝置留白一致、免有的裝置底距多有的少）。
  // centerY()=TOP_GAP+MAIN_H/2＝垂直中心（上下相等時＝sh/2）；色卡也以 centerY() 為 bias 中心＋上緣 clamp TOP_GAP（不貼 logo）。
  const BASE_TOP_GAP = 48; // 上緣留白（改這個 = 整組起點高度；user 2026-08-26 由 64 上移 16px、灰卡整個往上加高）
  let TOP_GAP = BASE_TOP_GAP; // ≥1200 由 layoutMain 換成 DESK_TOP_GAP
  const BOTTOM_GAP = 64;  // 下緣留白（改這個 = 底部距離）
  // ≥1200（同 desktop menu / 當前頁卡 gate）桌面版面（user 2026-09-27）：灰卡頂在 header 鈕半高、底對齊左下當前頁卡底、不置中——
  //   deskTopGap()＝header 鈕垂直中線（SCCDHelpers.headerGeom().mid）− section 頂（＝header 高）：next 鈕中心釘灰卡右上角＝跟 mode/漢堡同高
  //   （灰卡頂伸進 header 列；header 放行點擊見 library.css）；
  //   deskBottomGap()＝當前頁卡底（navigation.css --desk-bottom-anchor＝menu 鈕離頂）＝上下 padding 一致；色卡底界也用它；
  //   deskRight()＝next 鈕中心離視窗右緣：container padding 60＋漢堡 48＋gap＋mode 48＋gap＋半顆 next 24，gap＝mode↔漢堡間距
  //   （header.html ml-md）＝三顆等距；一般螢幕 228（next 右緣 sw−204、mode 左緣 sw−180）；
  //   deskLeft()＝deskRight()（user 2026-11-18「左邊 padding 調成跟右邊一樣、灰卡更窄」；09-27～11-17 是 logo 右緣＋32＝192，
  //   World 的 SIDE_REACH 仍沿用那條舊線、沒跟著改）；
  //   色卡上界＝全站 nav line（見 genColorConfig），左右到 container padding 60；只避開左下當前頁卡（見 indicatorZone）。
  // header 高與 md 間距是 rem：寬 >1920 的大螢幕根字級放大（typography.css）＝header 列 96→128、gap 24→32；寫死 96／228 時
  //   next 鈕比 mode／漢堡低 32、間距也不等（user 2026-11-12，2560×1440）→ 兩個都讀當下的值
  // ponytail: 其餘 header 幾何寫死（container padding 60／鈕寬 48 都是 px、不跟 rem），header 列改了要同步
  const rootStyle = () => getComputedStyle(document.documentElement);
  const deskTopGap = () => SCCDHelpers.headerGeom().mid - (parseFloat(rootStyle().getPropertyValue('--header-height')) || 96);
  const deskRight = () => {
    const cs = rootStyle();
    const gap = (parseFloat(cs.getPropertyValue('--spacing-md')) || 1.5) * parseFloat(cs.fontSize);   // --spacing-md 是 rem
    return 60 + 48 + gap + 48 + gap + 24;
  };
  const deskBottomGap = () => SCCDHelpers.headerGeom().btnTop;
  const DESK_COLOR_PAD_X = 60;
  const deskLeft = () => deskRight();
  const DESK_MIN_OVERLAP = 48; // 色塊至少伸進灰卡底下幾 px（見 genColorConfig minW）
  const isDesk = () => window.matchMedia('(orientation: landscape) and (min-width: 1024px) and (min-height: 501px) and (hover: hover)').matches;
  // 灰卡上緣/尺寸（RO init 與 resize relayout 共用）。高度＝上下錨定撐滿中間：不同高度裝置的上下留白都固定一致、卡高自適應
  // （user 2026-08-24 approach 2，取代舊「寬度固定比」＝底距隨螢幕忽大忽小）。Math.max 保底＝極矮視窗不算出負高。
  function layoutMain(sw, sh) {
    const desk = isDesk();
    TOP_GAP = desk ? deskTopGap() : BASE_TOP_GAP;
    // 寬高取偶數：灰卡用 translate(-50%,-50%) 置中，奇數寬高＝整張卡落在半像素上 → 卡內同色色塊交界（sticky 年份標題頂／捲動框邊）
    // 在手機出現 1px 透線（user 2026-11-19「年份上面有 1px 縫、有圖的分頁明顯」；視窗高奇數的手機才會、headless 844 高重現不了）
    const even = (/** @type {number} */ v) => Math.round(v / 2) * 2;
    MAIN_W = even(desk ? sw - deskLeft() - deskRight() : sw * 0.84);
    MAIN_H = even(Math.max(240, sh - TOP_GAP - (desk ? deskBottomGap() : BOTTOM_GAP)));
  }
  const grayCx = (sw) => (isDesk() ? deskLeft() + MAIN_W / 2 : sw / 2); // 灰卡水平中心（≥1200 不置中）
  const centerY = () => TOP_GAP + MAIN_H / 2;
  // 左下「當前頁」卡佔的區（section 座標：x＝視窗 x、section 底＝視窗底；含 16 呼吸）：色卡不能被它蓋到（user 2026-09-27）。
  // 卡頂讀 navigation.css --page-indicator-top（@property 註冊＝computed 是 px；≥1200 gate 外 0＝不避）；
  // 卡寬量外層遮罩（含旋轉 bbox；冷載入 header 還沒到＝量不到 → 保守 200）
  function indicatorZone(sh) {
    const top = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--page-indicator-top')) || 0;
    if (!top) return null;
    const right = document.getElementById('page-indicator')?.getBoundingClientRect().right || 200;
    return { r: right + 16, t: sh - top - 16 };
  }
  // 右下角（library 沒 footer：角落是無障礙膠囊＝寬 48・高 84，mode-color-panel.css，2026-12-23；mode3 鉛筆排在它左邊、底對齊、間距 md）
  // 同理避開、含 16 呼吸（user 2026-11-04，原本角落只有鉛筆）；不分 mode 都避＝切到 mode3 不用重排。只算收起的圓鈕，展開的 capsule 是暫時的。
  // ponytail: 一個矩形＝膠囊的高 × 膠囊＋鉛筆的寬，鉛筆上方那塊 48×36 也一起空著；要貼著排再拆成兩塊
  const pencilZone = (sw, sh) => ({
    l: sw - DESK_COLOR_PAD_X - 48 - parseFloat(getComputedStyle(document.documentElement).fontSize) * 1.5 - 48 - 16,
    t: sh - deskBottomGap() - 84 - 16,
  });
  let activeEl = null;
  const tabOf   = new Map();
  const colorOf = new Map();
  const baseZOf = new Map();
  const HOVER_Z = 9;   // hover 抬層上限：色塊最上、灰卡 10 之下（user 2026-10-20）；超過就壓回 1..n（raiseToTop）

  // ── 工具 ────────────────────────────────────────────────────

  function rand(min, max) { return min + Math.random() * (max - min); }

  // ── 幾何工具 ────────────────────────────────────────────────

  function rectCorners(cx, cy, w, h, rotDeg) {
    const r = rotDeg * Math.PI / 180;
    const cos = Math.cos(r), sin = Math.sin(r);
    const hw = w / 2, hh = h / 2;
    return [[-hw,-hh],[hw,-hh],[hw,hh],[-hw,hh]].map(([x,y]) =>
      [cx + x*cos - y*sin, cy + x*sin + y*cos]
    );
  }

  function isInside(p, a, b) {
    return (b[0]-a[0])*(p[1]-a[1]) - (b[1]-a[1])*(p[0]-a[0]) >= 0;
  }

  function lineIntersect(a, b, c, d) {
    const A1=b[1]-a[1], B1=a[0]-b[0], C1=A1*a[0]+B1*a[1];
    const A2=d[1]-c[1], B2=c[0]-d[0], C2=A2*c[0]+B2*c[1];
    const det = A1*B2 - A2*B1;
    if (Math.abs(det) < 1e-10) return a;
    return [(B2*C1-B1*C2)/det, (A1*C2-A2*C1)/det];
  }

  function clipPolygon(subject, clip) {
    let out = [...subject];
    for (let i = 0; i < clip.length; i++) {
      if (!out.length) return [];
      const inp = out; out = [];
      const a = clip[i], b = clip[(i+1) % clip.length];
      for (let j = 0; j < inp.length; j++) {
        const cur = inp[j], prv = inp[(j+inp.length-1)%inp.length];
        const ci = isInside(cur,a,b), pi = isInside(prv,a,b);
        if (ci) { if (!pi) out.push(lineIntersect(prv,cur,a,b)); out.push(cur); }
        else if (pi) out.push(lineIntersect(prv,cur,a,b));
      }
    }
    return out;
  }

  function polyArea(pts) {
    let area = 0;
    for (let i = 0; i < pts.length; i++) {
      const j = (i+1) % pts.length;
      area += pts[i][0]*pts[j][1] - pts[j][0]*pts[i][1];
    }
    return Math.abs(area) / 2;
  }

  function calcVisibleRatio(target, occluders) {
    const targetArea = target.w * target.h;
    const targetPoly = rectCorners(target.cx, target.cy, target.w, target.h, target.rot);
    const clips = occluders
      .map(o => clipPolygon(rectCorners(o.cx,o.cy,o.w,o.h,o.rot), targetPoly))
      .filter(p => p.length >= 3);
    if (!clips.length) return 1;
    let union = clips.reduce((s,p) => s + polyArea(p), 0);
    for (let i = 0; i < clips.length; i++)
      for (let j = i+1; j < clips.length; j++) {
        const inter = clipPolygon(clips[i], clips[j]);
        if (inter.length >= 3) union -= polyArea(inter);
      }
    if (clips.length === 3) {
      const i01 = clipPolygon(clips[0], clips[1]);
      if (i01.length >= 3) {
        const i012 = clipPolygon(i01, clips[2]);
        if (i012.length >= 3) union += polyArea(i012);
      }
    }
    return 1 - Math.min(Math.max(union, 0), targetArea) / targetArea;
  }

  // 「露臉夠不夠點」：面積比 ≥20% 之外，還要有夠胖的可見區（user 2026-10-03「別讓色塊可點範圍變那麼小」——
  //   只看面積比時，大色塊被蓋成細條/碎角也過關）。胖區＝周圍 2R 方塊整塊可見的取樣點（occluder 外擴 R 判）；
  //   需求面積隨視窗縮放（桌面 ~110²）。回傳 ≥1＝及格；<1 供 best-effort 挑最好的。面積比沒過就不跑取樣（省成本）。
  // ponytail: 16px 網格取樣近似，誤差 < 一格；不算 header 鈕/當前頁卡等非色卡遮擋
  const MIN_VISIBLE = 0.20;
  function visScore(target, occluders, sw, sh) {
    const ratio = calcVisibleRatio(target, occluders) / MIN_VISIBLE;
    if (ratio < 1) return ratio;
    const R = Math.min(sw, sh) >= 768 ? 32 : 22, S = 16;
    const need = (Math.min(sw, sh) * 0.12) ** 2;
    const grown = occluders.map(o => ({ ...o, w: o.w + 2 * R, h: o.h + 2 * R }));
    const rad = target.rot * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    let area = 0;
    for (let lx = -target.w / 2 + R; lx <= target.w / 2 - R; lx += S) {
      for (let ly = -target.h / 2 + R; ly <= target.h / 2 - R; ly += S) {
        const x = target.cx + lx * cos - ly * sin, y = target.cy + lx * sin + ly * cos;
        if (!grown.some(o => pointInRect(x, y, o)) && (area += S * S) >= need) return 1;
      }
    }
    return area / need;
  }

  // ── 生成顏色矩形參數 ──────────────────────────────────────────

  function genColorConfig(sw, sh, corner, occluders) {
    const pad = 40;
    const MAX_TRIES = 80;
    const minSide = Math.min(sw, sh) * 0.15;  // 下限跟 max 一樣以視窗為準（原本依灰卡 MAIN_W/H；user 2026-08-27）
    // 色卡上緣：<1200 照原本 BASE_TOP_GAP；≥1200＝全站 nav line（variables.css --nav-line，@property 註冊＝讀得到 px）換成 section 座標
    // （section 頂＝header 高）＝色塊（含旋轉 bbox）最高只到頁內 nav 頂、不貼 logo（user 2026-09-27）。下緣仍留 pad。
    // bias 中心＝灰卡中心（≥1200 不置中＝grayCx）
    const desk = isDesk();
    const padX = desk ? DESK_COLOR_PAD_X : pad;  // ≥1200 左右到 container padding（user 2026-09-27）
    const padB = desk ? deskBottomGap() : pad;   // ≥1200 底界＝上下 padding 一致的界線（同灰卡底）
    const rootCs = desk ? getComputedStyle(document.documentElement) : null;
    const topY = rootCs
      ? (parseFloat(rootCs.getPropertyValue('--nav-line')) || 184) - (parseFloat(rootCs.getPropertyValue('--header-height')) || 96)
      : BASE_TOP_GAP;
    const zone = desk ? indicatorZone(sh) : null;
    const pen = desk ? pencilZone(sw, sh) : null;
    const maxBW = sw - padX * 2, maxBH = sh - topY - padB;
    const gCx = grayCx(sw), gCy = centerY();
    const deskRightPx = desk ? deskRight() : 0;   // 迴圈外讀一次（裡面讀 computed style 80 次沒必要）
    let best = null, bestRatio = -1;

    for (let t = 0; t < MAX_TRIES; t++) {
      let rot = rand(-3, 3);
      if (Math.abs(rot) < 0.3) rot = rot < 0 ? -0.3 : 0.3;
      const rad = Math.abs(rot) * Math.PI / 180;
      const cosA = Math.cos(rad), sinA = Math.sin(rad);

      // ≥1200 色塊貼 padding、灰卡不置中 → 太窄會構不到灰卡（user 2026-09-28「一定要被灰卡遮住」）：
      // 旋轉後內側邊最淺點離外緣＝w·cos → w·cos ≥ padding 到灰卡邊的距離＋重疊量。取左右較遠那側（避當前頁卡時會換邊）
      const minW = desk ? (Math.max(deskLeft(), deskRightPx) - padX + DESK_MIN_OVERLAP) / cosA : 0;
      let w = rand(Math.max(minSide, minW), maxBW), h = rand(minSide, maxBH);
      let bw = w*cosA + h*sinA, bh = w*sinA + h*cosA;
      if (bw > maxBW) { const f = maxBW/bw; w*=f; h*=f; }
      if (bh > maxBH) { const f = maxBH/bh; w*=f; h*=f; }
      if (w < minW) { w = minW; h = Math.min(h, (maxBH - w*sinA) / cosA); } // 等比縮高度時把寬拉回下限

      const fBW = w*cosA + h*sinA, fBH = w*sinA + h*cosA;
      const cxMin = padX + fBW/2, cxMax = sw - padX - fBW/2;
      const cyMin = topY + fBH/2, cyMax = sh - padB - fBH/2;

      const ef = rand(0.25, 0.45);
      const bx = corner.dx * (MAIN_W/2 + w*ef - w/2) + rand(-MAIN_W*0.08, MAIN_W*0.08);
      const by = corner.dy * (MAIN_H/2 + h*ef - h/2) + rand(-MAIN_H*0.08, MAIN_H*0.08);
      // ≥1200 色塊一定貼左右 padding（user 2026-09-27）：外緣對齊 container padding，左右依 corner.dx
      let cx = desk ? (corner.dx < 0 ? cxMin : cxMax) : Math.max(cxMin, Math.min(cxMax, gCx + bx));
      let cy = Math.max(cyMin, Math.min(cyMax, gCy + by));
      // bbox 落進左下當前頁卡區 → 先抬到卡區上方；太高抬不上去就換貼右 padding（仍貼邊）
      const inZone = () => zone && cx - fBW/2 < zone.r && cy + fBH/2 > zone.t;
      const inPen = () => pen && cx + fBW/2 > pen.l && cy + fBH/2 > pen.t;
      let flipped = false;
      if (zone && inZone()) {
        if (zone.t - fBH/2 >= cyMin) cy = zone.t - fBH/2;
        else { cx = cxMax; flipped = true; }
      }
      // 右下鉛筆：同樣抬到鉛筆區上方；太高抬不上去＝備胎（不換邊：左邊是當前頁卡）
      if (pen && inPen()) {
        if (pen.t - fBH/2 >= cyMin) cy = pen.t - fBH/2;
        else flipped = true;
      }

      const candidate = { cx, cy, w, h, rot };
      // 還是避不開（極寬又極高）＝只當最後備胎，不參與可見度競選（全部都避不開才用它，避免回傳 null）
      // 換貼右也只當備胎：先擲矮一點、抬得上去的留在左邊（否則左側塊常被推過去＝右邊常態兩塊，user 2026-10-29「兩邊平均分配」）
      if (flipped || inZone() || inPen()) { if (!best) best = candidate; continue; }
      const ratio = visScore(candidate, occluders, sw, sh);
      if (ratio >= 1) { best = candidate; break; }
      if (ratio > bestRatio) { bestRatio = ratio; best = candidate; }
    }
    return best;
  }

  // ── 邊緣偵測 ──────────────────────────────────────────────────

  function pointInRect(px, py, cfg) {
    const rad = cfg.rot * Math.PI / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    const dx = px - cfg.cx, dy = py - cfg.cy;
    const lx = dx*cos + dy*sin;
    const ly = -dx*sin + dy*cos;
    return Math.abs(lx) < cfg.w/2 && Math.abs(ly) < cfg.h/2;
  }

  // §13.3：沿某邊「marquee 字條實際所在的帶」採樣 5 世界座標點（沿軸兩端縮 axisPad ＋ 1/4 1/2 3/4；垂直方向內縮 PAD 到字條帶）。
  //   取代 corner-only 檢查——遮擋物蓋住邊中段/字條帶時兩角仍 free（漏判）、貼齊相鄰時角落落在遮擋邊界上被嚴格不等式判 free（誤判）。
  function edgeBandPoints(cfg, edge) {
    const rad = cfg.rot * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
    const hw = cfg.w / 2, hh = cfg.h / 2;
    const isVertical = edge === 'left' || edge === 'right';
    const axisLen = isVertical ? cfg.h : cfg.w;
    const ap = Math.min(AXIS_PAD, Math.floor(axisLen / 4));                 // 同 renderMarquee axisPad
    const a0 = -axisLen / 2 + ap, a1 = axisLen / 2 - ap;                    // 沿軸兩端縮 axisPad
    // 垂直軸 local 位移：內縮 PAD 到字條帶（bottom 靠下正、top 靠上負、right 靠右正、left 靠左負）
    const perp = edge === 'bottom' ? (hh - PAD) : edge === 'top' ? (-hh + PAD)
               : edge === 'right'  ? (hw - PAD) : (-hw + PAD);
    return [0, 0.25, 0.5, 0.75, 1].map(f => {
      const t = a0 + (a1 - a0) * f;
      const lx = isVertical ? perp : t, ly = isVertical ? t : perp;
      return { x: cfg.cx + lx * cos - ly * sin, y: cfg.cy + lx * sin + ly * cos };
    });
  }

  // 回傳 'bottom'|'left'|'right'（v3.1 §10.1，永不 top）：候選序＝①底邊→②朝外垂直邊→③另側垂直邊；
  //   §13.3 改沿字條帶 5 點採樣，任一點被更高 z occluder 蓋住＝該邊不可用。灰卡 marquee 在底部 → 色塊底邊型飛行零旋轉貼底邊長大（最連貫、首選）。
  /** @returns {'bottom'|'left'|'right'} */
  function findFreeEdge(cfg, occluders, cx0, cy0) {
    const bandFree = (edge) => edgeBandPoints(cfg, edge).every(p => !occluders.some(occ => pointInRect(p.x, p.y, occ)));
    /** @type {Array<'bottom'|'left'|'right'>} */
    const candidates = [
      'bottom',
      cfg.cx < cx0 ? 'left' : 'right',   // 朝外垂直邊
      cfg.cx < cx0 ? 'right' : 'left',   // 另側垂直邊
    ];
    for (const edge of candidates) if (bandFree(edge)) return edge;
    return candidates[1];   // 全被遮 → 退朝外垂直邊（永不 top）
  }

  // ── 矩形樣式設定 ─────────────────────────────────────────────

  // 卡片底色一律經這裡寫：color.css／typography.css 靠 class 認「當前灰卡」（.lib-card-gray＝inline 帶 --lib-bg）與
  //   「hover 中」（.lib-card-fg-inv＝帶 --theme-fg-inverse）。樣式表不寫 [style*=…]：WebKit 只要有一條，全站每次 inline style 寫入都走慢路徑
  function setCardBg(el, bg) {
    el.style.background = bg;
    syncCardMarks(el);
  }
  function syncCardMarks(el) {
    const s = el.getAttribute('style') || '';
    el.classList.toggle('lib-card-gray', s.includes('--lib-bg'));
    el.classList.toggle('lib-card-fg-inv', s.includes('--theme-fg-inverse'));
  }

  function setAsGray(el, sw, sh) {
    setCardBg(el, 'var(--lib-bg)');
    el.style.cursor         = 'var(--cursor-default)';
    el.style.zIndex         = '10';
    el.style.width          = `${MAIN_W}px`;
    el.style.height         = `${MAIN_H}px`;
    el.style.left           = `${Math.round(grayCx(sw))}px`;
    el.style.top            = `${Math.round(centerY())}px`;
    el.style.transform      = 'translate(-50%, -50%) rotate(0deg)';
    el.style.translate      = '';  // 清掉「色塊→灰卡」時 heroExitCard 殘留的 translate（否則灰卡被位移甩出版位）
    el.style.display        = 'flex';
    el.style.flexDirection  = 'column';
    el.style.overflow       = 'visible';
    el.style.opacity        = '1';
    const titleEl = el.querySelector('.color-rect-title');
    if (titleEl) titleEl.style.visibility = 'hidden';
  }

  function setAsColor(el, color, config) {
    setCardBg(el, color);
    el.style.cursor     = 'var(--cursor-pointer)';
    el.style.width      = `${Math.round(config.w)}px`;
    el.style.height     = `${Math.round(config.h)}px`;
    el.style.left       = `${Math.round(config.cx)}px`;
    el.style.top        = `${Math.round(config.cy)}px`;
    el.style.transform  = `translate(-50%, -50%) rotate(${config.rot}deg)`;
    el.style.translate  = '';  // 清殘留位移；hero reveal/exit 的 translate 由 heroRevealCard/heroExitCard 自行管理
    el.style.overflow   = 'hidden';
    const content = el.querySelector('#library-card-content');
    if (content) {
      content.classList.remove('content-visible');
    }
  }

  // ── Marquee ──────────────────────────────────────────────────

  const TAB_LABELS = {
    awards: 'Awards 獎項',
    press:  'Press 報導',
    files:  'Documents 文件',
    album:  'Albums 相簿',
  };

  const PAD = 12;                          // px：文字垂直於捲動方向的偏移（到卡片長邊）
  const AXIS_PAD = Math.round(PAD * 2);  // px：捲動軸兩端進出場 inset，比 PAD 大 2 倍（user 2026-08-03，只放大進出場那個）
  // §43：line-height 必與 library.css .color-rect-title-inner 同值（1.05）——probe 量的 lineH 是旋轉邊
  //   厚度補償（left/right 邊 `PAD + lineH`）；原本沒寫＝吃 body 繼承、量出 42px vs 實際 38.4 已偏 ~3.6px。
  const PROBE_CSS = 'position:absolute;visibility:hidden;white-space:nowrap;line-height:1.05;' +
    'font-family:Inter,"Noto Sans TC Title","Noto Sans TC","Noto Sans JP","Noto Sans SC",sans-serif;font-size:var(--font-size-xl);font-weight:var(--font-weight-bold);';

  // cfgCache: el → config，每次 setAsColor 後更新，供 renderMarquee 使用
  const cfgCache = new Map();

  function renderMarquee(el) {
    const titleEl = el.querySelector('.color-rect-title');
    if (!titleEl) return;

    const label = TAB_LABELS[tabOf.get(el)] || '';
    const SEP   = '\u2003\u2003';
    const unit  = label + SEP;

    // 優先用 cfgCache，避免 DOM reflow 時機問題
    const cfg = cfgCache.get(el);
    if (!cfg || !cfg.w || !cfg.h) return;

    // Occluders：灰色主矩形（用座標） + 其他顏色矩形（用 cfgCache） + panel title 標籤
    const sec = grayEl.closest('section');
    const sw  = sec.offsetWidth;
    const grayCfg = { cx: grayCx(sw), cy: centerY(), w: MAIN_W, h: MAIN_H, rot: 0 };
    const myZ = parseInt(el.style.zIndex) || 1;
    const otherCfgs = allEls
      .filter(o => o !== el && o !== activeEl && (parseInt(o.style.zIndex) || 1) > myZ)
      .map(o => cfgCache.get(o))
      .filter(Boolean);
    // 把 active panel 的 title 標籤加進 occluder
    const secRect   = sec.getBoundingClientRect();
    const titleOccluders = [...document.querySelectorAll('.lib-panel-title')].map(t => {
      const r = t.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      return {
        cx:  r.left - secRect.left + r.width  / 2,
        cy:  r.top  - secRect.top  + r.height / 2,
        w:   r.width,
        h:   r.height,
        rot: 0,
      };
    }).filter(Boolean);
    const occluders = [grayCfg, ...otherCfgs, ...titleOccluders];

    let edge = 'top';
    try { edge = findFreeEdge(cfg, occluders, grayCx(sw), centerY()); } catch(e) {}
    const isVertical = (edge === 'left' || edge === 'right');

    // 直排：英文右推 0.1em 對齊中文直排中線（同 accordion.css resources 標籤的量測結論；relative 位移不改沿軸長度）；
    //   中文吃直排字距（--zh-vert-tracking，同 resources；也擋掉混排繼承的 Inter 負字距）＝會改沿軸長度 → probe 要量同一份 HTML
    const vertHtml = (/** @type {string} */ s) => s
      .replace(/[A-Za-z]+/g, w => `<span style="position:relative;left:0.1em">${w}</span>`)
      .replace(/[一-鿿]+/g, w => `<span style="letter-spacing:var(--zh-vert-tracking)">${w}</span>`);

    // 量單位長度：直向用同 writing-mode 量（英側躺＋中直立的實際沿軸長度）
    const probe = document.createElement('span');
    probe.style.cssText = PROBE_CSS + (isVertical ? 'writing-mode:vertical-rl;' : '');
    probe.innerHTML     = isVertical ? vertHtml(unit) : unit;   // unit＝寫死的 TAB_LABELS，無使用者輸入
    document.body.appendChild(probe);
    const unitPx = (isVertical ? probe.offsetHeight : probe.offsetWidth) || 1;
    const lineH  = (isVertical ? probe.offsetWidth : probe.offsetHeight) || 0;   // 直向字條厚度；右緣定位扣掉它貼內側
    document.body.removeChild(probe);

    const rectPx  = Math.round(isVertical ? cfg.h : cfg.w);  // 捲動軸方向的可用長度
    const perpPx  = Math.round(isVertical ? cfg.w : cfg.h);  // 垂直於捲動軸方向的可用長度
    // 捲動軸兩端各留 axisPad，marquee 進出場點縮進 box 邊緣以內，不然文字剛好貼著色塊角落進出
    // （user 2026-08-03）；縮小色塊時 axisPad 跟著讓步，避免 viewport 被夾成 0（marquee 整個消失）
    const axisPad = Math.min(AXIS_PAD, Math.floor(rectPx / 4));
    const viewportPx = Math.max(1, rectPx - axisPad * 2);
    const copies  = Math.max(2, Math.ceil(rectPx * 2 / unitPx) + 1);
    const repeated = unit.repeat(copies);

    // 重設 titleEl。左右邊＝直排（user 2026-09-29「中文也要垂直排列、跟 resources 一致」）：取代舊整條 rotate(±90)
    //   （中文會躺著）→ writing-mode vertical-rl＋預設 text-orientation mixed＝英文自動側躺（上→下讀）、中文直立，
    //   同 about resources 直式標籤；左右兩邊讀向一致（撤 09-04 右邊讀下→上的「朝外」）。字條不再旋轉。
    Object.assign(titleEl.style, {
      top: '', bottom: '', left: '', right: '',
      width: isVertical ? '' : `${viewportPx}px`, height: isVertical ? `${viewportPx}px` : '', overflow: 'hidden',
      transform: '', transformOrigin: '', writingMode: isVertical ? 'vertical-rl' : '',
      visibility: 'visible', color: '#000', alignItems: 'center'
    });
    titleEl.dataset.edge = edge;   // 切分頁上色滑板旋向讀這個（pairSlabDir；原讀字條 rotate 角）

    // 一律用 cfg 直接算絕對 px（perpPx/rectPx），不用 CSS calc(100%-Xpx)：
    // 那個 100% 是父層色塊「渲染當下實際尺寸」，動畫/resize 時序上可能還沒 = cfg.w/cfg.h，
    // 導致沿捲動軸的頂/底留白跑掉（user 2026-08-03：「Documents 距離頂部 padding」比「距離左邊 padding」大）
    if (edge === 'top') {
      titleEl.style.left = `${axisPad}px`;
      titleEl.style.top = `${PAD}px`;
    } else if (edge === 'bottom') {
      titleEl.style.left = `${axisPad}px`;
      titleEl.style.bottom = `${PAD}px`;
    } else if (edge === 'left') {
      titleEl.style.left = `${PAD}px`; titleEl.style.top = `${axisPad}px`;
    } else {
      titleEl.style.left = `${perpPx - PAD - lineH}px`; titleEl.style.top = `${axisPad}px`;
    }

    const shift = isVertical ? `--marquee-shift-x:0px;--marquee-shift-y:-${unitPx}px` : `--marquee-shift-x:-${unitPx}px;--marquee-shift-y:0`;
    const html = isVertical ? vertHtml(repeated) : repeated;
    titleEl.innerHTML = `<span class="color-rect-title-inner" style="${shift}">${html}</span>`;
  }

  function refreshMarquees() {
    allEls.forEach(el => {
      const titleEl = /** @type {HTMLElement | null} */ (el.querySelector('.color-rect-title'));
      if (!titleEl) return;
      if (el === activeEl) {
        titleEl.style.visibility = 'hidden';
        titleEl.innerHTML = '';
      } else {
        renderMarquee(el);
      }
    });
  }

  // ── Marquee 標題「等卡片定位後、在最終位置 hero clip-reveal」（user 2026-08-23）──────────
  // 卡片動畫（切換 reveal／relayout 重排）期間標題全遮、不騎卡移動；卡片落定才在最終位置揭露。
  // ⚠️揭露＝含位移的 hero 語彙（heroRevealCard：沿短軸滑入＋同向 clip 同步開），user 澄清
  // 「clip reveal」不是原地 wipe——別再拆位移。heroRevealCard hoisting，先用後定義 OK。
  function hideMarqueeTitle(cardEl) {
    const t = /** @type {HTMLElement|null} */ (cardEl.querySelector('.color-rect-title'));
    if (!t) return;
    t.style.transition = 'none';
    t.style.clipPath = 'inset(0 0 100% 0)';
  }
  function revealMarqueeTitle(cardEl, dur = DUR.base) {
    const t = /** @type {HTMLElement|null} */ (cardEl.querySelector('.color-rect-title'));
    if (!t || !t.innerHTML) return;
    const inner = /** @type {HTMLElement|null} */ (t.querySelector('.color-rect-title-inner'));
    if (!inner) return;
    // §34（req2, user 2026-09-09）：以**文字 inner box** 100% 位移揭露（clip 窗＝.color-rect-title overflow:hidden 貼文字高），
    //   取代 heroRevealCard 整個 .color-rect-title 容器 box translate（含 line-height leading＝box 比文字高、揭露會露出空白）。
    //   與切換進場（§27 marqueeEnterShift）統一同一機制＝first-entrance／switch 手感一致。
    t.style.transition = 'none';
    t.style.clipPath = '';             // 清 hideMarqueeTitle 的遮罩；改靠 overflow:hidden + inner 位移裁切
    t.style.visibility = 'visible';
    marqueeEnterShift(inner, Math.random() < 0.5 ? 'up' : 'down', dur);
  }

  // ── Hover ────────────────────────────────────────────────────

  // 進場動畫期間先鎖（=true）：進場由 ResizeObserver 觸發、跑 ~1s，期間 switchTab 會跟進場動畫並行操作
  // 同批卡片的 clip/幾何 → 卡片被甩到畫面邊緣（user 2026-06-27：deep-link 進場未完就點 award / 快速切分頁）。
  // 沿用 switchTab 既有 `if (isSwitching) return` guard 擋住；進場 playEntranceAnimation 收尾才解鎖。
  let isSwitching = true;
  // 離頁退場中：卡片不再跟游標互動（user 2026-10-21）——pointer-events 擋新 hover／點擊／手指游標，
  //   mouseleave 另看這旗標（pointer-events 一關，游標一動就補發 leave＝原本會還原色／沉層）
  let exiting = false;
  // §28（req2）：首次進場旗標——false 期間 initColorEls 的 fonts.ready 把色塊 marquee 先藏、交 playEntranceAnimation 揭；進場收尾設 true（之後 relayout/切換不再藏）。
  let entrancePlayed = false;

  // hover 樣式（inverse mode 反轉：白底黑字，standard 黑底白字）——抽成可重用（§15.4 解鎖補發也呼叫）
  // 換色不動 z；抬層另走 crossfadeZ(el, HOVER_Z)＝色塊最上、灰卡 10 之下（user 2026-10-20；10-19 曾定「留原層」、更早的 z 11 浮到灰卡前都作廢）
  function applyCardHover(el) {
    const titleEl = /** @type {HTMLElement|null} */ (el.querySelector('.color-rect-title'));
    const isInverse = document.body.classList.contains('mode-inverse');
    // mode3：色塊平時被 color.css 蓋成 strict B/W（theme-fg 底），hover＝互換（fg-inverse 底＋fg 字）。寫 inline var（setCardBg 掛 .lib-card-fg-inv）＝color.css
    //   `:not(.lib-card-fg-inv)` 放行 → 箭頭預覽／解鎖補發跟 mode1/2 同一套 JS 觸發（原 CSS :hover 版預覽被 !important 吃掉，user 2026-09-28）
    const isMode3 = document.body.classList.contains('mode-color');
    setCardBg(el, isMode3 ? 'var(--theme-fg-inverse)' : (isInverse ? '#fff' : '#000'));
    if (titleEl) titleEl.style.color = isMode3 ? 'var(--theme-fg)' : (isInverse ? '#000' : '#fff');
  }
  // §15.4：isSwitching 解鎖那刻補一輪——切換期間新色塊滑到**靜止游標**下，瀏覽器不（可靠）補發 mouseenter、就算 fire 也被
  //   `if (isSwitching) return` 吞掉（點擊不經 hover 所以可點）。解鎖對每張 :hover 的非 active 卡合成套 hover；mouseleave 既有 handler 復原。
  function syncHoverAfterUnlock() {
    allEls.forEach(el => { if (el !== activeEl && !el.dataset.cardPending && el.querySelector('.color-rect-title') && el.matches(':hover')) { applyCardHover(el); raiseToTop(el); } });
    // #3 (user 2026-09-12)：色塊變小的切分頁動畫完成後，游標若仍停在「下一分頁」箭頭上，補套下一目標色塊的黑底白字預覽
    //   （靜止游標下 mouseenter 不會重 fire；:hover pseudo-class 仍準，同上面 allEls 的判法）。
    if (nextBtnEl && !isSwitching && nextBtnEl.matches(':hover')) previewNextTarget();
  }

  // #4 (user 2026-09-12)：色塊 hover 隨機轉一個角度。
  //   ⚠️ user 二輪修正：①幅度不要相差太大→範圍收窄成 ±3（原 −4~+6 的 10° 擺幅太誇張）；
  //   ②「有時候旋轉兩次」＝原本 enter+leave 各轉一次＝一次 hover 兩轉（放開那次還會讓卡邊移出游標、再觸發 enter 抖動）
  //     → 改成**只在 mouseenter 轉一次**（leave 不再轉），每次 hover 吃一個新角、不重複。
  //   必須寫回**完整 transform 字串**保留 `translate(-50%, -50%)` 前綴 + 單一 rotate()——morph 的 hiddenTranslate
  //   靠 regex `/rotate\((-?[\d.]+)deg\)/` 讀當前角，破壞前綴會讓 morph 幾何算錯。
  //   角度規範：範圍 ±3（收窄自 −4~+6），且跟「當前角」至少差 1.5°——保證每次 hover 都看得到轉、又不會忽大忽小亂跳。
  const cardSpinRand = (/** @type {number} */ cur) => {
    let r = cur, guard = 0;
    while ((Math.abs(r - cur) < 1.5 || Math.abs(r) > 3) && guard++ < 30) r = +(Math.random() * 6 - 3).toFixed(2);
    return r;
  };
  const spinCard = (/** @type {HTMLElement} */ el) => {
    const cur = parseFloat((el.style.transform.match(/rotate\(([-\d.]+)deg\)/) || [])[1]) || 0;
    el.style.transform = `translate(-50%, -50%) rotate(${cardSpinRand(cur)}deg)`;
  };

  // hover 抬到色塊最上、放開「不」沉回＝留在最前（user 2026-10-26，撤 10-20「放開沉回原深度」）：直接改 recency 深度 baseZOf
  //   （switchTab／§41 落定都讀它）＝它變最高，其他色塊不動；頂到 HOVER_Z（灰卡 10 之下）才依現順序壓回 1..n（順序不變＝瞬切看不出）
  function raiseToTop(el) {
    const blocks = allEls.filter(o => o !== activeEl && baseZOf.has(o));
    const maxZ = Math.max(...blocks.map(o => baseZOf.get(o)));
    if (baseZOf.get(el) === maxZ && blocks.every(o => o === el || baseZOf.get(o) < maxZ)) return;   // 已在最前
    let toZ = maxZ + 1;
    if (toZ > HOVER_Z) {
      blocks.sort((a, b) => baseZOf.get(a) - baseZOf.get(b)).forEach((o, i) => { baseZOf.set(o, i + 1); o.style.zIndex = String(i + 1); });
      toZ = blocks.length + 1;
    }
    baseZOf.set(el, toZ);
    crossfadeZ(el, toZ);
  }
  // 留在最前＝可能蓋到下層色塊的 marquee 帶 → 那幾張重挑 free edge（renderMarquee 避開高 z 佔用邊；同 §41 落定補救）
  function reflowCoveredMarquees(topEl) {
    const top = topEl.getBoundingClientRect();
    allEls.forEach(o => {
      if (o === topEl || o === activeEl || (baseZOf.get(o) ?? 0) >= (baseZOf.get(topEl) ?? 0)) return;
      const t = o.querySelector('.color-rect-title');
      if (!t || !t.innerHTML) return;
      const r = t.getBoundingClientRect();
      if (r.right > top.left && r.left < top.right && r.bottom > top.top && r.top < top.bottom) { renderMarquee(o); revealMarqueeTitle(o); }
    });
  }

  function attachHover(el) {
    const titleEl = document.createElement('div');
    titleEl.className = 'color-rect-title';
    el.appendChild(titleEl);
    // 觸控（iPad 桌面排版）不綁 hover：tap 會先發 emulated mouseenter＝第一下只抽角換色、第二下才切（user 2026-10-31）
    if (!SCCDHelpers.canHover()) return;

    el.addEventListener('mouseenter', () => {
      // §17.3 hover ready gate（user 2026-09-06「色塊 ready 前 hover 無效」）：反向上色未擦完前 dataset.cardPending 擋 hover——
      //   否則 mouseenter 寫 bg 黑（被灰 overlay 蓋住看不見）＋ title 色（在 overlay 之上立刻變）＝「marquee 變了、顏色沒變」。點擊照舊可點。
      if (isSwitching || exiting || el === activeEl || el.dataset.cardPending) return;
      applyCardHover(el);
      spinCard(el);   // #4：hover 進來抽一個新角度
      raiseToTop(el);   // 抬到色塊最上、灰卡之下（排在換色／抽角之後＝複本抄到 hover 色與轉動中的角，淡的只有深度）
    });
    el.addEventListener('mouseleave', () => {
      // §26 bug 修：pending（縮小中/上色擦除前）的色塊必須維持灰——colorOf 在切換起手就已是新色，
      //   此處無 gate 時游標滑出＝直接把 RGB 寫進本體（「色塊變小自動填色」）。pending 中 hover 從沒套過、無需還原。
      if (exiting || el === activeEl || el.dataset.cardPending) return;
      setCardBg(el, colorOf.get(el));
      titleEl.style.color = 'var(--color-black)';
      reflowCoveredMarquees(el);   // 放開不沉回、留在最前（raiseToTop）
      // #4：離開「不」再轉（user 二輪：避免一次 hover 轉兩次）——只 enter 轉；卡片維持 hover 那次的角度到下次 hover。
    });
  }

  // ── DOM 初始化 ────────────────────────────────────────────────

  const colorEls = SCCDHelpers.shuffle([...SCCDHelpers.ACCENT_COLORS]).map(color => {
    const el = document.createElement('div');
    el.style.cssText = 'position: absolute;';
    attachHover(el);
    stack.appendChild(el);
    colorOf.set(el, color);
    return el;
  });

  attachHover(grayEl);
  const allEls = [grayEl, ...colorEls];

  activeEl = grayEl;
  // initialTab swap：deep-link 進場時直接讓目標 panel 對應到 grayEl（中央大矩形），
  // 不再先進 awards 再 switchTab → 視覺上不會看到 awards 一閃即逝。
  // grayEl 永遠 = activeEl（中央顯示），所以對應 tab 必須是 initialTab。
  // 其餘三 tab 隨機散到 colorEls。
  const ALL_TABS = ['awards', 'press', 'files', 'album'];
  const validInitial = ALL_TABS.includes(initialTab) ? initialTab : 'awards';
  tabOf.set(grayEl, validInitial);
  colorOf.set(grayEl, '#f2f2f2');
  cfgCache.set(grayEl, null);
  const remainingTabs = SCCDHelpers.shuffle(ALL_TABS.filter(t => t !== validInitial));
  colorEls.forEach((el, i) => { tabOf.set(el, remainingTabs[i]); });

  // 鍵盤（無障礙標章 2.1.1 退件 2026-12-23）：旁邊的色卡是可點的 div＝鍵盤到不了、報讀軟體也不知道能按 → 當按鈕。
  // 當前分頁那張裝著整個面板內容、不能掛按鈕語義；卡片換角色（switchTab）後要重新同步
  const TAB_NAMES = { awards: '獎項 Awards', press: '報導 Press', files: '文件 Documents', album: '相簿 Albums' };
  function syncCardA11y() {
    allEls.forEach(el => {
      // 內容卡：可以程式移焦點（鍵盤切過來時接住焦點）、不進 Tab 順序、不畫外框（[data-focus-trap]，typography.css）
      if (el === activeEl) { el.removeAttribute('role'); el.removeAttribute('aria-label'); el.setAttribute('tabindex', '-1'); el.setAttribute('data-focus-trap', ''); return; }
      el.removeAttribute('data-focus-trap');
      el.setAttribute('role', 'button');
      el.setAttribute('tabindex', '0');
      el.setAttribute('aria-label', `切換到${TAB_NAMES[tabOf.get(el)] || ''}`);
    });
  }
  syncCardA11y();
  allEls.forEach(el => el.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
    if (e.target !== el || el === activeEl || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    switchTab(el);
  }));

  // ── 初始化顏色矩形位置 ────────────────────────────────────────

  function initColorEls(sw, sh) {
    const gCx  = grayCx(sw), gCy = centerY();
    const gray = { cx: gCx, cy: gCy, w: MAIN_W, h: MAIN_H, rot: 0 };

    const nonActiveEls = allEls.filter(el => el !== activeEl);
    const zs = SCCDHelpers.shuffle([1, 2, 3]);
    nonActiveEls.forEach((el, i) => { el.style.zIndex = String(zs[i]); baseZOf.set(el, zs[i]); });

    const sorted  = [...nonActiveEls].sort((a,b) => parseInt(b.style.zIndex) - parseInt(a.style.zIndex));
    const configs = new Map();

    // 三塊不可全擠灰卡同一側（user 2026-10-29「兩邊平均分配」）：四角取三本來就 2:1，
    //   但避當前頁卡的換貼右 padding 會把唯一的左側塊推過去 → 全同側就重擲
    for (let tries = 0; tries < 6; tries++) {
      const corners = SCCDHelpers.shuffle([{dx:-1,dy:-1},{dx:1,dy:-1},{dx:-1,dy:1},{dx:1,dy:1}]).slice(0, 3);
      configs.clear();
      sorted.forEach((el, i) => {
        const elZ = parseInt(el.style.zIndex);
        const occluders = [gray, ...sorted
          .filter(o => o !== el && configs.has(o) && parseInt(o.style.zIndex) > elZ)
          .map(o => configs.get(o))
        ];
        configs.set(el, genColorConfig(sw, sh, corners[i], occluders));
      });
      if (new Set([...configs.values()].map(c => Math.sign(c.cx - gCx))).size > 1) break;
    }
    configs.forEach((cfg, el) => {
      cfgCache.set(el, cfg);
      setAsColor(el, colorOf.get(el), cfg);
    });

    // 灰色矩形的 cfg 固定
    cfgCache.set(activeEl, { cx: grayCx(sw), cy: centerY(), w: MAIN_W, h: MAIN_H, rot: 0 });

    // marquee 量測（probe offsetWidth）必須等字型載入完才準：字型未載入時用 fallback 寬 → 之後重量會
    // 「對位後再抖動一次」（user 2026-07-15）。gate 在 fonts.ready → 只 render 一次（字型已載入時即刻 resolve）。
    document.fonts.ready.then(() => {
      refreshMarquees();
      // §28（req2）：首次進場時色塊 marquee render 完先藏，交給 playEntranceAnimation 跟卡片一起 clip-reveal
      //   進場（不要「一開始就 stay 在畫面上」）；reduced-motion 或進場已完成則維持靜態顯示、不藏。
      if (!entrancePlayed && !prefersReducedMotion()) colorEls.forEach(el => hideMarqueeTitle(el));
    });
  }

  // ── Clip reveal ───────────────────────────────────────────────

  const CLIP_DIRS = [
    { hide: 'inset(0 0 100% 0)', show: 'inset(0 0 0% 0)' },
    { hide: 'inset(100% 0 0 0)', show: 'inset(0% 0 0 0)' },
    { hide: 'inset(0 100% 0 0)', show: 'inset(0 0% 0 0)' },
    { hide: 'inset(0 0 0 100%)', show: 'inset(0 0 0 0%)' },
  ];
  function randomClipDir() {
    return CLIP_DIRS[Math.floor(Math.random() * CLIP_DIRS.length)];
  }

  function clipReveal(el, dir, dur, onDone) {
    el.style.transition = 'none';
    el.style.clipPath   = dir.hide;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        el.style.transition = `clip-path ${dur}s ease-out`;
        el.style.clipPath   = dir.show;
        if (onDone) setTimeout(onDone, dur * 1000);
      });
    });
  }

  // ── Hero clip-reveal（位移+揭露）：本體 translate 沿旋轉軸滑入 + 同向 clip-path inset 同步收 ──
  // 方向隨機（同標題 chip）——clip 窗釘死「停駐版位」、卡片被遮部分靠 z 堆疊永遠在灰卡(z:10)後，
  // 任何方向都不會滑出版位或蓋錯層。rot 從 el.style.transform 讀（setAsColor 寫的 rotate）。
  // 見 reference_gsap_translate_string_needs_matching_units / reference_rotated_element_in_clip_mask_slide。
  const ENTER_CLIP = {
    top:    'inset(100% 0% 0% 0%)',
    bottom: 'inset(0% 0% 100% 0%)',
    left:   'inset(0% 0% 0% 100%)',
    right:  'inset(0% 100% 0% 0%)',
  };
  // 方向四向隨機、每次重抽（user 2026-11-21 全站四向；07-15 起的「沿較短邊」退役）。位移＝該軸全尺寸＝clip 揭露距離
  // （鎖定→乾淨貼邊、不浮中間）。⚠️不可用封頂 translate < clip 全距：位移與 clip 一解鎖，
  // 揭露內容會浮在 footprint 中央而非貼邊＝user 2026-07-15「中間收起」。兩端點(全鎖定 / 零位移純 wipe)才貼邊。
  /** @param {Element} [_el] 舊呼叫端相容、不再用 */
  function revealDir(_el) {
    return randomRevealDir();
  }

  // 沿旋轉後自身軸把卡推出版位的位移向量（= 該軸全尺寸，與 clip 100% 鎖定；雙值全 px 插值才穩）
  // d 沿軸全尺寸故 ty/tx = tanθ（沿旋轉軸不偏）
  function hiddenTranslate(el, dir) {
    const m = /rotate\((-?[\d.]+)deg\)/.exec(el.style.transform || '');
    const th = m ? parseFloat(m[1]) * Math.PI / 180 : 0;
    const c = Math.cos(th), s = Math.sin(th);
    const w = el.offsetWidth || 0, h = el.offsetHeight || 0;
    const v = { top: [h*s, -h*c], bottom: [-h*s, h*c], left: [-w*c, -w*s], right: [w*c, w*s] }[dir];
    return `${v[0].toFixed(2)}px ${v[1].toFixed(2)}px`;
  }

  // 位移+揭露 進/退場：⚠️勿改回 gsap fromTo 直接 tween `translate`/`clipPath` 字串——偶發把 translate 起點誤放大
  //   ~10 倍＝色塊「從畫面外飛進來、clip reveal 沒做到」（09-10 about tree MDES 同病實錄；§46 26 輪獵捕陰性＝當時
  //   偵測器要求「clip 精確全開」才算飛、誤 parse 的飛行 clip 一直在半途插值中所以全漏判）。改 tween {p:0→1} 數字
  //   proxy、每幀自組字串（同 about-structure navClipTween；見 reference_gsap_translate_fromto_misparse_flight）。
  //   也不用 CSS transition：translate 走 compositor、clip-path 走主執行緒，兩管線逐幀微差＝clip 窗緣抖動。
  //   translate 與 transform:translate(-50%,-50%)rotate() 疊加共存；rot 由 hiddenTranslate 從 transform 讀。
  const heroNums = (s) => (String(s).match(/-?[\d.]+/g) || []).map(Number);
  // proxy tween 不在 DOM 元素上：killTweensOf(el) 殺不到 → 存 el._heroTween、打斷點顯式 kill（原 overwrite:true 職責）
  function killHeroTween(el) { if (el && el._heroTween) { el._heroTween.kill(); el._heroTween = null; } }
  function heroClipTween(el, from, to, dur, ease, onComplete) {
    killHeroTween(el);
    const ft = heroNums(from.translate), tt = heroNums(to.translate);
    const fc = heroNums(from.clipPath), tc = heroNums(to.clipPath);
    const proxy = { p: 0 };
    el._heroTween = gsap.to(proxy, {
      p: 1, duration: dur, ease,
      onUpdate: () => {
        const p = proxy.p;
        el.style.translate = `${(ft[0] + (tt[0] - ft[0]) * p).toFixed(2)}px ${(ft[1] + (tt[1] - ft[1]) * p).toFixed(2)}px`;
        el.style.clipPath = `inset(${fc.map((n, i) => (n + (tc[i] - n) * p).toFixed(3) + '%').join(' ')})`;
      },
      onComplete: () => { el._heroTween = null; if (onComplete) onComplete(); },
    });
  }
  function heroRevealCard(el, dir, dur, onDone) {
    if (typeof gsap === 'undefined') { el.style.clipPath = 'inset(0% 0% 0% 0%)'; el.style.translate = ''; if (onDone) onDone(); return; }
    heroClipTween(el,
      { clipPath: ENTER_CLIP[dir], translate: hiddenTranslate(el, dir) },
      { clipPath: 'inset(0% 0% 0% 0%)', translate: '0px 0px' },
      dur, EASE.enter, () => { el.style.translate = ''; if (onDone) onDone(); });
  }
  function heroExitCard(el, dir, dur, onDone) {
    if (typeof gsap === 'undefined') { el.style.clipPath = ENTER_CLIP[dir]; el.style.translate = hiddenTranslate(el, dir); if (onDone) onDone(); return; }
    // 起訖顯式（沿用舊註：clipPath 曾被 clearProps→computed none，從 none 補間會 snap）
    heroClipTween(el,
      { clipPath: 'inset(0% 0% 0% 0%)', translate: '0px 0px' },
      { clipPath: ENTER_CLIP[dir], translate: hiddenTranslate(el, dir) },
      dur, EASE.exit, onDone);
  }

  // ── 分頁切換 ──────────────────────────────────────────────────

  // 幾何 glide（resize relayout 用）＝所有卡；background-color 0.4s **只給當前灰卡**：mode3 hue loop 過亮度
  // 閾值時 --lib-bg 在 #f2f2f2/#333333 兩階翻，灰卡要跟背景一起 fade 而非 snap。三色 RGB 卡不帶 bg transition
  // （user 2026-08-11：mode3 三原色↔B/W 與 hover 黑白都要 snap，同 .mode-switching 窗的 transition:none 意圖；
  // 舊版把 background-color 塞進共用 TRANSITION 害色卡也 fade＝副作用，已拆開）。
  // panel 切換時色塊/灰卡的 bg 全在 transition:none 下設好（見 switchTab），套回時 bg 已定型 → 只影響穩態翻色。
  const TRANSITION = 'transform var(--dur-slow) var(--ease-standard), width var(--dur-slow) var(--ease-standard), height var(--dur-slow) var(--ease-standard), left var(--dur-slow) var(--ease-standard), top var(--dur-slow) var(--ease-standard)';
  const TRANSITION_GRAY = TRANSITION + ', background-color var(--dur-base) ease';   // 灰卡 mode fade＝共用 token（typography.css 年份 bar 靠同值同步）
  // 色塊穩態：transform 軌只剩 hover 抽角（spinCard）在用 → 對齊全站 nav btn .anchor-nav-inner（var(--dur-fast) ease-standard）；
  //   共用 0.6s 會慢一倍（user 2026-09-28）。色塊穩態不 glide（resize＝hero 收/進、切 tab 各自顯式掛 TRANSITION/MORPH）＝不影響幾何同步
  const TRANSITION_IDLE = TRANSITION.replace('transform var(--dur-slow) var(--ease-standard)', 'transform var(--dur-fast) var(--ease-standard)');
  // v3「同一物件雙形態」morph 時窗用：幾何＋背景色同拍 0.6s（兩卡都套：被點卡 RGB→灰、舊灰卡 灰→RGB）。
  // ⚠️mode3 靠 color.css `.lib-card-gray` 切黑白：setAsGray 寫 background:var(--lib-bg)（setCardBg 掛 class→neutral gray）、
  //   setAsColor 寫 #RGB（無 class→theme-fg strict）；切換瞬間規則翻面但 CSS transition 補間 computed 值照樣平滑（若 snap→過場 class fallback）。
  // §36 req3（user 2026-09-09）：灰卡→小色塊「回去」的縮小改走專屬緩動——easeInOutCubic 起步輕、收尾軟，
  //   不再急衝（原共用 0.4,0,0.2,1 前段吃掉大半行程＝「急忙的縮小」）。時長維持 0.6s（HOLD/slab timer 都掛 MORPH_DUR，勿改長）。
  //   只縮小端用；被點卡放大仍走 TRANSITION（放大要即刻有感，縮小要優雅收）。CB_SHRINK＝調整鈕。
  const CB_SHRINK = 'cubic-bezier(0.65,0,0.35,1)';
  const TRANSITION_MORPH = ['transform', 'width', 'height', 'left', 'top', 'background-color']
    .map(p => `${p} var(--dur-slow) ${CB_SHRINK}`).join(', ');
  // §18.1（user 2026-09-06「還是原地旋轉」）：撤 §16.1「transform 早收」＋§17.4 獨立急起曲線——那讓 rotate 在位移可感知前就跑完＝知覺「先原地轉再滑」。
  //   改 transform 與 width/height/left/top 完全同時長(MORPH_DUR)同曲線＝三變化綁成**單一剛體動作**，任一時刻同時位移+放大+旋轉（垂直型 transition 即等同 TRANSITION）。
  //   §15.3「從灰卡角落長出」顧慮：疑為當年「transition 掛在寫終點之後」的 commit 順序 bug，§16.1 起順序鏈已固定 → 可安全全同步重試；復發退 transform dur 0.45 為下限（不回 0.35）。
  // §41：CB 常數已刪——marquee 進/出場皆 linear（§40/§41）、卡片幾何各用 TRANSITION/CB_SHRINK。
  // §22（v4.3）：adopt/flight 整套退役 → WINDOW_DUR/EXIT_DRAIN/ENTRANCE_DUR 窗長/字流鈕全刪；marquee 換手改「對稱 wipe」（見 marqueeWipeExit/Enter）。
  // 穩態 transition 依角色套用；三個套用點（進場×2＋切 tab 收尾）呼叫時 activeEl 都已是正確角色
  const applyIdleTransition = (el) => { el.style.transition = (el === activeEl) ? TRANSITION_GRAY : TRANSITION_IDLE; };

  // 換深度（hover 抬到色塊最上 raiseToTop／點擊抬到 15）：z-index 只能瞬切 → 複本交叉淡化（user 2026-10-20，同首頁浮卡 floating-items.js crossfadeDepth）。
  //   本體立刻到目標 z（游標判定不變）；上行＝本體在上面從 0 淡入、複本留原深度墊底；下行＝本體直接回原深度、留在上面的複本從現值淡出。
  //   複本逐幀抄本體 computed transform（hover 抽角的 transition 可能還在轉）；marquee 是 CSS keyframe → 複本動畫對齊本體進度，
  //   免得淡化中字條疊兩份。同一張連續進出：上一張複本直接收、接著現值淡。殘留複本 .lib-z-ghost 由 _doSwitchTab 開頭清
  const ghostOf = new Map();
  function crossfadeZ(el, toZ) {
    const fromZ = parseInt(el.style.zIndex) || 1;
    const prev = ghostOf.get(el);
    if (prev) { if (typeof gsap !== 'undefined') gsap.killTweensOf(prev); prev.remove(); ghostOf.delete(el); }
    el.style.zIndex = String(toZ);
    if (typeof gsap === 'undefined' || prefersReducedMotion() || toZ === fromZ) {
      if (typeof gsap !== 'undefined') gsap.killTweensOf(el, 'opacity');
      el.style.opacity = '1';
      return;
    }
    const cur = parseFloat(getComputedStyle(el).opacity);   // 中途反向：接著現值
    const ghost = /** @type {HTMLElement} */ (el.cloneNode(true));
    ghost.classList.add('lib-z-ghost');
    ghost.inert = true;
    ghost.setAttribute('aria-hidden', 'true');
    ghost.style.pointerEvents = 'none';
    ghost.style.transition = 'none';
    ghost.style.zIndex = String(fromZ);
    ghost.style.transform = getComputedStyle(el).transform;   // 複本不吃 transition → 先抄當下角，免第一幀跳到終角
    el.after(ghost);
    ghostOf.set(el, ghost);
    const anims = (/** @type {Element} */ n) => n.getAnimations({ subtree: true }).filter(a => a instanceof CSSAnimation);
    const src = anims(el);
    anims(ghost).forEach((a, i) => { if (src[i]) a.startTime = src[i].startTime; });   // 同一條 document timeline → 對齊起點＝逐幀同步（設 currentTime 會差一幀）
    const track = () => { ghost.style.transform = getComputedStyle(el).transform; };
    const done = () => { ghost.remove(); if (ghostOf.get(el) === ghost) ghostOf.delete(el); };
    if (toZ > fromZ) {
      ghost.style.opacity = '1';
      gsap.fromTo(el, { opacity: 0 }, { opacity: 1, duration: DUR.fast, ease: EASE.enterSoft, overwrite: 'auto', onUpdate: track, onComplete: done });
    } else {
      gsap.killTweensOf(el, 'opacity');
      el.style.opacity = '1';
      gsap.fromTo(ghost, { opacity: cur }, { opacity: 0, duration: DUR.fast, ease: EASE.exitSoft, onUpdate: track, onComplete: done });
    }
  }
  const fadeToFront = (/** @type {HTMLElement} */ el) => crossfadeZ(el, 15);

  function switchTab(clickedEl) {
    if (isSwitching) return;
    isSwitching = true;

    allEls.forEach(el => {
      const titleEl = /** @type {HTMLElement | null} */ (el.querySelector('.color-rect-title'));
      if (titleEl) titleEl.style.color = 'var(--color-black)';
      if (el !== activeEl) {
        setCardBg(el, colorOf.get(el));
        if (baseZOf.has(el)) el.style.zIndex = String(baseZOf.get(el));
      }
    });

    // 不做內容擦除（原 playPanelBodyExit/TitleExit）：那條 clip-path 大動畫（整條清單）跟卡片幾何 morph 同時跑
    // ＝主執行緒兩條重動畫互搶＝卡頓（user 2026-09-04）；且色塊放大會蓋住灰卡、擦除是白工。改成 _doSwitchTab 內
    // onTabSwitchPre 即刻 display:none 舊 panel＝灰卡內容瞬間隱藏「直接變純灰」，卡片只剩幾何 morph 一條動畫、順很多。
    _doSwitchTab(clickedEl, () => {
      // §14.1（user 2026-09-06）：褪灰改「色彩 overlay clip 擦除」→ 內容在 overlay 下 **instant** 渲染就位（overlay 掀開負責 reveal，
      //   list 走 VEIL_REVEAL_DELAY 等擦開才滑列）。取代 v3 的非 instant 四向 wipe。
      if (onTabSwitch) onTabSwitch(tabOf.get(activeEl), { instant: true });
      isSwitching = false;
      syncHoverAfterUnlock();   // §15.4：新色塊若停在靜止游標下，補發 hover
    });
  }

  // 切分頁的卡片動畫＝v3「同一物件雙形態」對稱 morph 互換（user 2026-09-05 定案，取代 veil 語言）：
  //   點到的色卡本體「色塊形態→灰卡形態」一條 morph（幾何放大+轉正 ＋ 底色 RGB→灰 ＋ marquee 卡內飛，全同拍）；
  //   舊灰卡「同時反向 morph」縮小滑到 genColorConfig 重擲的隨機新版位/尺寸色卡（接手被點卡顏色、z 插最底、底色 灰→RGB）。
  //   兩卡幾何+底色 glide 同 MORPH_DUR、方向相反＝互換。其餘兩張色卡完全不動（不重佈局、marquee 不重建）。
  //   ⚠️veil「蓋住再掀開」整套已刪（user「怎麼看都兩個東西」的唯一來源）；內容 t=0.6 走現成 playPanelReveal 四向 wipe。
  //   ⚠️background-color transition 只限 morph 時窗（TRANSITION_MORPH；穩態不帶 bg fade，hover/mode 要 snap），收尾 applyIdleTransition 還原。

  // ── §22（v4.3，user 2026-09-06）：marquee 換手改「對稱 wipe」——整套 adopt/flight 機構退役 ────────────
  //   t=0 色塊 marquee wipe 出場（螢幕上下二選一、不隨字條 rotate 轉軸）→ morph 期間卡上無 marquee → 落定灰卡底部 marquee wipe 進場（方向配對相反）。
  //   連貫性由方向配對承載、不搬 DOM 不接相位（各 marquee 各跑各的 loop）。§15.5-② 正式作廢（無 flight 可鏡像）。
  // §12.1：t=0.6 後的 HOLD setTimeout 存這裡，下一輪 _doSwitchTab／離頁 cleanup 開頭作廢（同 morph timer 紀律）。
  let switchColorTimers = [];

  // §38（user 2026-09-09）拆兩顆鈕：
  //   CONTENT_EXIT＝灰卡內容退場窗（rows stagger 波長）＋ morph 起跑等待（§37「內容先消失、那一刻才變小」不變）
  //   MARQ_EXIT＝被點色塊 marquee 滑出時長——§38 req1 改在 morph 起跑那刻才滑出（不再一點下去就消失）；§44 再快一點 0.35→0.25
  // §48（user 2026-11-16「色塊 marquee 退場跟灰卡的內容退場一起，整體時間再縮短一點」，撤 §39「排在退場窗尾端」）：
  //   兩者點下去同時起跑、同一個時長 EXIT_PIECE，收完才放大（§37「內容先消失、那一刻才變小」、§39「放大之前就要先出場」都還成立）。
  //   原本是接力——內容 0～0.22、marquee 0.25～0.5、放大 0.5 起——現在並排＝退場窗 0.5→0.25；兩邊各自的速度沒變。
  //   ⚠️ t=0 剛好是 fadeToFront 複本交叉淡化那一段：複本上也有一份字條，要跟本體同拍滑出（marqueeWipeExit），不然疊成兩份＝鬼影
  //   （第一版漏了、user 當天抓到）
  const EXIT_PIECE = 0.22;
  const CONTENT_EXIT = 0.25, MARQ_EXIT = EXIT_PIECE, MARQ_ENTER = 0.3;

  // §24.2 clip-reveal 位移版（取代 §22 純 clip 收合）：keyframe 元素用 CSS **個別 translate 屬性**沿「垂直字條」方向滑動——
  //   個別 translate 與 marquee keyframe 的 transform 各自獨立、不互踩（＝免加 wrapper DOM 也不踩「gsap 動 transform 清 CSS 動畫」坑），外層 overflow:hidden 裁切＝位移揭露。
  //   出場：'up' 滑出上緣(0 -100%)／'down' 滑出下緣(0 100%)。進場起點＝反向（'up' 從下方 0 100% 滑上、'down' 從上方 0 -100% 滑下），終點 0 0。
  //   直排字條（左右邊，vertical-rl 不旋轉）垂直於字條＝X 軸 → 同一套 ±100% 改寫在 X。
  const isVertTitle = (/** @type {Element} */ el) => /** @type {HTMLElement|null} */ (el.closest('.color-rect-title'))?.style.writingMode === 'vertical-rl';
  function marqueeExitShift(dir, vert)       { const d = dir === 'up' ? '-100%' : '100%'; return vert ? `${d} 0` : `0 ${d}`; }
  function marqueeEnterStartShift(dir, vert) { const d = dir === 'up' ? '100%' : '-100%'; return vert ? `${d} 0` : `0 ${d}`; }
  // §24.2/§24.3 共用進場：shiftEl（.lib-title-track 或 .color-rect-title-inner）clip-reveal 滑入；隱藏態 void offset commit 才起跑＝無 pop（§8.1）。
  function marqueeEnterShift(shiftEl, dir, dur) {
    if (!shiftEl) return;
    shiftEl.style.transition = 'none';
    shiftEl.style.translate = marqueeEnterStartShift(dir, isVertTitle(shiftEl));
    void shiftEl.offsetHeight;
    shiftEl.style.transition = `translate ${dur}s linear`;   // §41：marquee 進場也去 ease（與 §40 退場 linear 對齊）
    shiftEl.style.translate = '0 0';
    switchColorTimers.push(setTimeout(() => { shiftEl.style.transition = ''; shiftEl.style.translate = ''; }, dur * 1000 + 60));
  }
  // §22.3/§23.3 色彩滑板方向配對：去色 d（top/bottom/left/right）→ 上色 pair＝**所有型都「字面相反 → 再轉 90°」**。
  //   左右邊型：左+90 順時針 CW／右−90 逆時針 CCW。底邊型(rot 0)：也轉 90°、旋向預設 BOTTOM_SPIN=CW（§23.3；實機看反改 SLAB_CCW）。
  const SLAB_OPP = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
  const SLAB_CW  = { top: 'right', right: 'bottom', bottom: 'left', left: 'top' };
  const SLAB_CCW = { top: 'left', left: 'bottom', bottom: 'right', right: 'top' };
  const BOTTOM_SPIN = SLAB_CW;   // 底邊型旋向鈕
  function pairSlabDir(d, outRot) {
    const p = SLAB_OPP[d];
    if (outRot === 0) return BOTTOM_SPIN[p];       // §23.3：底邊型也轉 90°（不再只取相反）
    return outRot > 0 ? SLAB_CW[p] : SLAB_CCW[p];
  }
  // §24.2 marquee wipe 出場（色塊）：inner 沿 local-Y clip-reveal 滑出 MARQ_EXIT 後隱藏（§27 起回傳值不再使用、僅收走舊字條）。
  // §40（user 2026-09-09「退場不要加 ease」）：出場曲線＝linear（撤 §36 power3.in）——marquee 進場仍 CB（減速抵達）。
  // §39 req1：呼叫點＝內容退場窗尾端（CONTENT_EXIT−MARQ_EXIT 起跑）＝點擊後先捲一小段（§38「不要一點就消失」保留）、
  //   morph 起跑前恰好收完（「放大之前就要先出場」＝不騎放大，§29 精神回歸）。
  const CB_EXIT = 'linear';
  function marqueeWipeExit(cardEl) {
    const src = /** @type {HTMLElement|null} */ (cardEl.querySelector('.color-rect-title'));
    if (!src || !src.innerHTML || window.innerWidth < 768) return null;
    const inner = /** @type {HTMLElement|null} */ (src.querySelector('.color-rect-title-inner'));
    if (!inner) return null;
    const dir = Math.random() < 0.5 ? 'up' : 'down';
    src.style.visibility = 'visible';                        // 兜底：title 若被前輪 setAsGray/refreshMarquees 藏掉，翻回可見才看得到滑出
    // 換深度的複本（crossfadeZ 的 .lib-z-ghost，點擊抬到最前那 DUR.fast 還墊在原深度）上也有一份字條：跟本體同拍滑出，
    //   不然本體滑走、複本那份還在原位跑＝疊成兩份（鬼影，user 2026-11-16）
    const ghostInner = /** @type {HTMLElement|null} */ (ghostOf.get(cardEl)?.querySelector('.color-rect-title-inner') || null);
    const inners = ghostInner ? [inner, ghostInner] : [inner];
    inners.forEach(n => { n.style.transition = 'none'; n.style.translate = '0 0'; });
    void inner.offsetHeight;                                 // §8.1 commit 起點才掛 transition
    const shift = marqueeExitShift(dir, isVertTitle(inner));
    inners.forEach(n => { n.style.transition = `translate ${MARQ_EXIT}s ${CB_EXIT}`; n.style.translate = shift; });
    switchColorTimers.push(setTimeout(() => {
      src.style.visibility = 'hidden'; inner.style.transition = ''; inner.style.translate = '';
      // 複本的字條同一刻收掉（它比本體晚被移除；不收＝本體藏了、複本那份還多露幾幀）
      const gt = /** @type {HTMLElement|null} */ (ghostInner && ghostInner.closest('.color-rect-title'));
      if (gt) gt.style.visibility = 'hidden';
    }, MARQ_EXIT * 1000));
    return dir;
  }

  // §21.1（user 2026-09-06）：色 overlay 改「wrapper(overflow:hidden)+內層純色滑板 transform CSS transition」——compositor 接管，
  //   主執行緒卡（HOLD 幀清單同步渲染）它照滑，取代 gsap 逐幀改 clipPath（主執行緒、一卡就掉幀＝卡感一部分）。純色滑動 vs 遮罩掃過視覺 100% 等價（「位移感來自紋理」反向應用）。
  //   slideIn=false 去色滑出（露底）、true 上色滑入（蓋色）；隨機四向。onDone(wrap) 由 caller 收尾（remove wrap + restore/bg 等）。⚠️單屬性單管線＝無 heroRevealCard 的 translate+clip 雙管線鎖步問題。
  // §24.1：去色/上色時長 ease 收斂到單一常數來源＝兩滑板保證同速同曲線。§24.4：delay 期間滑板靜止（去色覆蓋顯色／上色離場顯灰）＝marquee 先進場浮其上、delay 後才滑動。
  const SLAB_DUR = 0.5;                                        // §24.1 統一時長；v4.9（user 09-08）0.4→0.5 同步後嫌快、放慢（上色端 durBack 隨行程比自動跟著慢）
  // §26 定案（user 09-08「灰卡顏色及色塊顏色**同時**進出場」）：兩滑板同 dur 同 delay **同一條曲線**＝全程鎖步。
  //   曲線選 ease-out（≈power3.out、起步即見）：舊 ease-in 在色塊短行程（~300px vs 大卡 ~1700px）前段幾乎不動＝「填色比較晚」錯覺；
  //   鏡像雙曲線版（滑出 in/滑入 out）也棄——動作輪廓不同就不是「同時」。
  const SLAB_EASE = 'cubic-bezier(0.215,0.61,0.355,1)';
  const WIPE_SLABS = { top: 'translate(0,-110%)', bottom: 'translate(0,110%)', left: 'translate(-110%,0)', right: 'translate(110%,0)' };   // ±110：delay 期間停在起點，貼邊 100 會留 1px 殘線
  function slideColorWipe(host, color, { inset, z, pe, slideIn, dir, delay = 0, dur = SLAB_DUR, onDone }) {
    const off = WIPE_SLABS[dir || ['top', 'bottom', 'left', 'right'][Math.floor(Math.random() * 4)]];   // §22.3：dir 給定用配對方向、否則隨機
    const wrap = document.createElement('div');
    wrap.className = 'lib-color-wipe';
    Object.assign(wrap.style, { position: 'absolute', inset, zIndex: z, pointerEvents: pe, overflow: 'hidden' });
    const slab = document.createElement('div');
    Object.assign(slab.style, { position: 'absolute', inset: '0', background: color, transition: 'none',
      transform: slideIn ? off : 'translate(0,0)' });
    wrap.appendChild(slab);
    host.appendChild(wrap);
    void slab.offsetHeight;                                    // §8.1：commit 起點才掛 transition（否則無位移）
    const startMove = () => {                                  // §24.4：delay 到才起跑；delay 期間滑板停在起點（去色覆蓋／上色離場）
      slab.style.transition = `transform ${dur}s ${SLAB_EASE}`;
      slab.style.transform = slideIn ? 'translate(0,0)' : off;
    };
    if (delay > 0) switchColorTimers.push(setTimeout(startMove, delay * 1000)); else startMove();
    let fired = false;
    const fin = () => { if (fired) return; fired = true; onDone(wrap); };
    slab.addEventListener('transitionend', fin, { once: true });
    setTimeout(fin, (delay + dur) * 1000 + 80);               // 兜底：節點被打斷移除時 transitionend 隨之消失
  }

  function _doSwitchTab(clickedEl, onDone) {
    const sec  = grayEl.closest('section');
    const sw   = sec.offsetWidth, sh = sec.offsetHeight;

    const MORPH_DUR = 0.6;  // 與 TRANSITION 幾何 glide 同時長
    // §12.1 morph 保持 RGB → 落定共存 COLOR_HOLD 一瞬；§27 序列：去色滑板滑走露底部 marquee → 收尾才上色色塊 → 上色收尾才揭色塊 marquee。皆調整鈕。
    const COLOR_HOLD = 0.1; // morph 落定後、去色滑板起跑前的共存一瞬（全尺寸 RGB 大卡 + 灰色塊）

    // 殺掉可能殘留的進場/退場 tween（translate/clipPath），避免和 morph 的 CSS transition 打架
    if (typeof gsap !== 'undefined') gsap.killTweensOf(allEls);
    allEls.forEach(killHeroTween);   // hero proxy tween 不在 DOM 上、killTweensOf 殺不到
    // 清掉上一輪切換被打斷時殘留的色塊 veil ＋ §14.1 色彩 overlay（連點打斷兜底）
    sec.querySelectorAll('.lib-color-wipe').forEach(v => {
      if (typeof gsap !== 'undefined') gsap.killTweensOf(v);
      // §17.1 打斷兜底：反向上色 overlay（host≠activeEl＝擦色中被打斷的色塊、本體此刻還是灰）→ 直寫最終色；
      //   正向去色 overlay（host＝大灰卡）bg 已是灰、不動。
      const host = /** @type {HTMLElement|null} */ (v.parentElement);
      if (host && host !== activeEl) { host.style.transition = 'none'; setCardBg(host, colorOf.get(host)); host.style.overflow = ''; }
      v.remove();
    });
    // v4.12 兜底：mode2 字色編排（黑↔白）被打斷時 timers 已作廢、inline 殘值會卡住錯色——共用節點跨輪重用、統一清
    sec.querySelectorAll('.lib-title-box, .color-rect-title').forEach(t => {
      /** @type {HTMLElement} */ (t).style.color = ''; /** @type {HTMLElement} */ (t).style.transition = '';
    });
    sec.querySelectorAll('.lib-card-veil, .lib-z-ghost').forEach(v => { if (typeof gsap !== 'undefined') gsap.killTweensOf(v); v.remove(); });
    // §17.3 兜底：連點時舊 outgoing 的 cardPending 別殘留卡死 hover
    allEls.forEach(el => delete el.dataset.cardPending);
    // §12.1：作廢上一輪未觸發的 HOLD timer（isSwitching 通常已擋住連點、此為兜底＋防離頁後殘觸）；§22 wipe 出/進場的隱藏/清 clip timer 也存這裡一併作廢
    switchColorTimers.forEach(clearTimeout); switchColorTimers = [];

    const outgoingEl   = activeEl;
    outgoingEl.dataset.cardPending = '1';   // §17.3：反向上色擦完(finish2)前 hover 無效；finish2 delete + 補 syncHoverAfterUnlock
    const clickedCfg   = cfgCache.get(clickedEl);
    const clickedColor = colorOf.get(clickedEl);

    // tabOf 不動（卡片各自帶著 tab，換的是角色）；舊灰卡接手被點卡的顏色
    activeEl = clickedEl;
    colorOf.set(outgoingEl, clickedColor);
    // 被按的卡變成內容卡（按鈕語義拿掉、退出 Tab 順序）：焦點留在它身上＝下一下 Tab 就進新分頁的內容
    const kbSwitch = document.activeElement === clickedEl;
    syncCardA11y();
    if (kbSwitch) clickedEl.focus({ preventScroll: true });
    SCCDHelpers.announce(`已切換到${TAB_NAMES[tabOf.get(clickedEl)] || ''}`);

    const contentEl = document.getElementById('library-card-content');
    // §38 req1（user 2026-09-09）：點擊當下被點色塊 z 即刻抬到最前（原在 morph 起跑才抬）——內容退場窗它就浮最上；
    //   marquee **不**在此刻退場（原 t=0 marqueeWipeExit 被打回「一點下去就消失」）。
    fadeToFront(clickedEl);
    // §48（user 2026-11-16）：被點色塊的 marquee 跟灰卡內容同一拍退場（t=0 起跑、同 EXIT_PIECE），放大起跑前收完＝不騎放大。
    //   （§39 原本排在退場窗尾端、§38 更早是 morph 起跑那刻；都撤）。要排在 fadeToFront 之後：它要連複本的字條一起帶
    marqueeWipeExit(clickedEl);
    // §32/§38（user 2026-09-08→09）：t=0 舊灰卡內容退場（CONTENT_EXIT 窗）：標題 chip 直接消失（hidePanelTitleInstant，
    //   §38 req2「不需要 ease」）＋ body 拆件退場（chrome 直接消失、zebra rows 逐列 clip reveal，§38 req5）；
    //   切 panel/搬移/隱藏延到下方 setTimeout（此 window 卡片靜止）。
    const oldPanel = document.getElementById('lib-panel-' + tabOf.get(outgoingEl));
    if (oldPanel) { hidePanelTitleInstant(oldPanel); playPanelBodyExit(oldPanel, CONTENT_EXIT, EXIT_PIECE); }

    // clickedEl → 中央灰卡；舊灰卡 → 隨機重擲新版位/尺寸（user 2026-08-23：不接手空位，每次切換要有變化）。
    // §41（user 2026-09-09「定位之後 z 突然跳成下一個色塊、剩下的卡 z 怎麼決定」）＝z 改「**依落地新舊排**」（recency）：
    //   點下去的＝最頂（morph 15→落定灰卡 10）；**落地的縮小卡＝色塊頂層**（others.length+1，通常 3）；其餘舊卡各往下
    //   擠一格（相對順序不變）。縮小卡飛行中 z:10 本就高於所有色塊、落定進頂層仍高於它們＝**任何一對卡的上下關係
    //   全程不翻轉、pop 從結構上消失**（撤 2026-08-23「新卡插最底」invariant）。
    //   可點性守門換向：原本檢查「新卡在別人下面夠不夠露臉」，改成三方都檢查——新卡只被灰卡蓋、兩張舊卡再被新卡蓋，
    //   任一不及格（visScore：面積比＋胖可見區）就換角重擲（同 best-effort fallback 精神）。
    //   ⚠️baseZOf 在 t=0 就寫好「計畫值」（連點中斷時 switchTab 開頭的 baseZOf 還原會直接套用＝不留 stale z:10）、
    //   inline z 到 morph 落定 settle 才套（縮小全程維持 10，§38 req3）。
    const gray = { cx: grayCx(sw), cy: centerY(), w: MAIN_W, h: MAIN_H, rot: 0 };
    const others = allEls.filter(el => el !== clickedEl && el !== outgoingEl)
      .sort((a, b) => (baseZOf.get(a) ?? 1) - (baseZOf.get(b) ?? 1));
    others.forEach((el, i) => {
      baseZOf.set(el, i + 1);
      // 前一輪 reveal 若被本次切換打斷（killTweensOf 凍結半路），snap 回完整顯示
      el.style.translate = ''; el.style.clipPath = '';
    });
    baseZOf.set(outgoingEl, others.length + 1);
    const cfgLow  = others[0] ? cfgCache.get(others[0]) : null;   // 落定後 z 低→高＝ others[0], others[1], 落地卡
    const cfgHigh = others[1] ? cfgCache.get(others[1]) : null;
    const genOccluders = [gray, ...[cfgHigh, cfgLow].filter(Boolean)];
    let newCfg = clickedCfg, bestScore = -1;
    // 四角輪流多擲幾輪（原本四角各一次就收＝常落到 best-effort、舊卡被新卡蓋成細條，user 2026-10-03）
    // 另兩塊已同側 → 新塊只擲另一側的角（user 2026-10-29「兩邊平均分配」）；換貼右 fallback 落回擠的那側＝分數壓 0 只當備胎
    const sideOf = c => Math.sign(c.cx - gray.cx);
    const crowded = cfgHigh && cfgLow && sideOf(cfgHigh) === sideOf(cfgLow) ? sideOf(cfgHigh) : 0;
    const corners = SCCDHelpers.shuffle([{dx:-1,dy:-1},{dx:1,dy:-1},{dx:-1,dy:1},{dx:1,dy:1}].filter(c => c.dx !== crowded));
    for (let i = 0; i < 16; i++) {
      const cfg = genColorConfig(sw, sh, corners[i % corners.length], genOccluders);
      if (!cfg) continue;
      const score = crowded && sideOf(cfg) === crowded ? 0 : Math.min(
        visScore(cfg, [gray], sw, sh),                                          // 新卡：只被灰卡蓋
        cfgHigh ? visScore(cfgHigh, [gray, cfg], sw, sh) : 1,                   // 次新舊卡：灰卡＋新卡蓋
        cfgLow  ? visScore(cfgLow, [gray, cfg, ...(cfgHigh ? [cfgHigh] : [])], sw, sh) : 1,   // 最舊：再加次新
      );
      if (score >= 1) { newCfg = cfg; break; }
      if (score > bestScore) { bestScore = score; newCfg = cfg; }
    }
    cfgCache.set(clickedEl, gray);
    cfgCache.set(outgoingEl, newCfg);

    // v3「同一物件雙形態」（user 2026-09-05，取代 veil 語言）：被點卡本體「色塊形態→灰卡形態」一條 morph——
    // 幾何(放大+轉正) ＋ 底色 RGB→灰 ＋ marquee 卡內飛（§9.4）全同拍。veil「蓋住再掀開」整套刪除＝「兩個東西」感的唯一來源。
    // §12.1 修正 A：morph 期間**只**幾何動、背景維持 RGB 原色（不再同拍變灰）。transition 用幾何-only TRANSITION；
    //   setAsGray 寫的 background:var(--lib-bg) 立即被覆寫回 RGB——同幀、且 TRANSITION 無 background-color 軌＝中間灰不 paint。
    //   褪灰延到 t=0.6+HOLD 才單獨掛 bg-only transition 做（見下 setTimeout），達成「共存一瞬才褪灰」。
    // §19.1（撤整卡 ±90 旋轉、§11 退役）：兩型統一**純幾何 morph**（不對調尺寸/不寫 rotate）；§22：marquee 換手由 wipe 出/進場承載（見 marqueeWipeExit/Enter），卡片只管幾何。
    // §29/§39：morph 整段延到 CONTENT_EXIT（內容退場窗）後才跑——窗內色塊**完全不動**；
    //   marquee 於窗尾滑出（§39 req1，見上方 t=0 排程）＝morph 起跑時已收完、不騎放大。
    switchColorTimers.push(setTimeout(() => {
    // §37 req3（user 2026-09-09「灰卡變色塊時跳動一下」）：撤掉這一 tick 的 onTabSwitchPre pre-swap——原本在 contentEl
    //   還**可見**時切 panel display（舊 panel none／新 panel flex）＝整份 4-panel DOM 在 morph transition 起跑幀同步重排
    //   ＋一幀新 panel 內容閃現（§34 已預告此為下一嫌疑）。panel swap 全交給 HOLD 幀 onDone 的 onTabSwitch（instant）
    //   ——那裡 contentEl 剛恢復顯示、在滑板(z:60)下渲染，與 §14.1「內容 overlay 下 instant 就位」本設計一致；
    //   morph 期間 contentEl display:none、內部殘留舊 panel display 狀態無妨（隱藏子樹零 layout）。
    // §34（req3, user 2026-09-09）：搬共用內容節點到被點卡「先 display:none 再 reparent」。原本 display=''（可見）下 appendChild＝
    //   在新父(正縮小的小色塊)底下把整份內容(4 panel DOM)重新 layout 一次，正落在 morph transition 起跑幀＝丟幀「跳一下」。
    //   改成先隱藏再搬＝移動隱藏節點零 layout，morph 首幀不被同步重排吃掉（對齊效能鐵則：重 DOM 操作勿落動畫幀）。
    if (contentEl) { contentEl.style.display = 'none'; clickedEl.appendChild(contentEl); }
    clickedEl.style.transition = TRANSITION;
    setAsGray(clickedEl, sw, sh);                       // 幾何目標（放大轉正）；bg 隨即覆寫回 RGB
    setCardBg(clickedEl, clickedColor);                 // ⚠️點擊當下 hover inline bg 可能是 #000/#fff，顯式寫回 RGB 原色（不能沿用現值）
    // §39 req2（user 2026-09-09「有的色塊放大時永遠不會在頂部」）：⚠️setAsGray 內部寫 z:10——會蓋掉 t=0 抬的 15，
    //   與舊灰卡(z:10)打平＝DOM order 決勝負→放大中沉到灰卡下面。同 tick 補回 15（t=0.6 settle 才還原 10）。
    clickedEl.style.zIndex = '15';
    // §10.3：morph 期間卡片 overflow:hidden（覆蓋 setAsGray 的 visible）＝保險絲裁掉 box 自轉時掃出卡外的字條；t=0.6 還原 visible。
    clickedEl.style.overflow = 'hidden';
    clickedEl.style.clipPath = '';

    // §16.2 反向鏡像（user 2026-09-06，撤 §12.1 的 灰→RGB fade）：縮小段**全程維持灰**——setAsColor 後同 tick 把 bg 覆寫回 var(--lib-bg)
    //   （起灰終灰＝無 bg 補間、幾何照 glide）。⚠️此「維持純灰」覆寫是**刻意重新引入**（用途換成配 t=0.6+HOLD 的灰 overlay 擦除露色，鏡像 14.1），勿當回歸。
    // §38 req3/§41：縮小段**不動 z**（維持灰卡 z:10、飛行中高於所有色塊）；落定 settle 才套 recency z
    //   （進色塊頂層＝與飛行中的上下關係一致、零翻轉零 pop，見下 settle 區）。
    outgoingEl.style.transition = TRANSITION_MORPH;
    setAsColor(outgoingEl, clickedColor, newCfg);      // 縮到新色卡版位/尺寸（left/top/w/h/rotate glide）
    setCardBg(outgoingEl, 'var(--lib-bg)');            // ← 覆寫回灰（縮小全程灰；落定+HOLD 才 overlay 擦除露 RGB）

    switchColorTimers.push(setTimeout(() => {
      // 舊灰卡＋others 還原 idle transition＋清殘留 clip（被點卡 clickedEl 留給下方 fade 段控制）。
      allEls.forEach(el => { if (el !== clickedEl) applyIdleTransition(el); el.style.clipPath = ''; });
      clickedEl.style.zIndex = '10';   // 放大期間暫置 15 → 還原灰卡標準 z:10
      clickedEl.style.overflow = 'visible';   // §10.3：還原灰卡 steady state（morph 期間暫 hidden 裁旋轉字條）
      // §41 recency z 套用（t=0 已寫進 baseZOf 計畫值）：落地卡進色塊頂層、舊卡依序往下擠（相對順序不變＝零對翻）。
      others.forEach(el => { el.style.zIndex = String(baseZOf.get(el) ?? 1); });
      outgoingEl.style.zIndex = String(baseZOf.get(outgoingEl) ?? others.length + 1);
      // 補救：上一輪 reveal 被本次切換打斷的 others 卡 marquee 沒 render 到（killTweensOf 凍結）→ 補上；
      // §41：落地卡如今蓋在舊卡之上——被壓到 marquee 帶的舊卡重挑 free edge 重建（renderMarquee 會避開高 z 佔用邊）。
      const landRect = outgoingEl.getBoundingClientRect();
      others.forEach(o => {
        const t = /** @type {HTMLElement|null} */ (o.querySelector('.color-rect-title'));
        if (!t) return;
        if (!t.innerHTML) { renderMarquee(o); revealMarqueeTitle(o); return; }
        const r = t.getBoundingClientRect();
        const covered = r.right > landRect.left && r.left < landRect.right && r.bottom > landRect.top && r.top < landRect.bottom;
        if (covered) { renderMarquee(o); revealMarqueeTitle(o); }
      });

      // §28（user 2026-09-08，撤 §27 序列、timing 改回「同步」）：兩色彩滑板同時起跑——
      //   ① 灰卡去色滑板滑走露出**藏在滑板下**的底部 marquee（不 z:70 抬高＝不單獨出現，§27 保留）
      //   ② 色塊上色滑板**同時**滑入（撤 §27「去色完才上色」的序列）
      //   ③ 色塊 marquee 仍等上色收尾才進場（在色塊之後、不單獨出現，§27 保留）
      switchColorTimers.push(setTimeout(() => {
        renderMarquee(outgoingEl);                       // 建色塊 marquee（先藏，上色收尾才揭）
        // (a) 卡本體 bg 直寫 var(--lib-bg)（transition:none；藏在去色滑板下不 paint 中間態）＝順帶消 mode3 bg 補間疑慮
        clickedEl.style.transition = 'none';
        setCardBg(clickedEl, 'var(--lib-bg)');
        void clickedEl.offsetHeight;                     // §15.1：commit bg **才**掛回 idle transition（否則 RGB→灰偷偷 fade）
        applyIdleTransition(clickedEl);
        // (b) 色彩 wipe 顏色（mode3=theme-fg）
        const isMode3 = document.body.classList.contains('mode-color');
        const wipeColor = isMode3 ? 'var(--theme-fg)' : clickedColor;
        // §22.3 方向配對：去色 dGo 隨機四向；上色 dBack=pairSlabDir(dGo, 色塊 marquee 邊型 rot)
        const dGo = ['top', 'bottom', 'left', 'right'][Math.floor(Math.random() * 4)];
        const outSrc = /** @type {HTMLElement|null} */ (outgoingEl.querySelector('.color-rect-title'));
        const outInner = /** @type {HTMLElement|null} */ (outSrc && outSrc.querySelector('.color-rect-title-inner'));
        const outEdge = outSrc ? outSrc.dataset.edge : '';
        const dBack = pairSlabDir(dGo, outEdge === 'left' ? 90 : outEdge === 'right' ? -90 : 0);   // 旋向沿用舊字條 ±90 語義
        // §27①：灰卡底部 marquee 留在去色滑板**下方**（不抬 z:70、不獨立 clip-reveal）＝滑板滑走時自然露出。
        //   showPanel（onDone）build 的 .lib-panel-title 本就在滑板下、z 低於 z:60（見 library-panels.js「色塊離開就直接出現」）。
        // §27③：色塊 marquee 先藏，等上色收尾才揭。
        if (outSrc) outSrc.style.visibility = 'hidden';
        // 內容滑板下 instant 渲染就位＋onDone 提前（playPanelReveal instant 路徑 scroll-gate 照舊）
        if (contentEl) contentEl.style.display = '';
        if (onDone) onDone();                            // showPanel build 灰卡 marquee（在滑板下）

        // §26 等鋒面速度：同 dur 下色塊行程遠短於大卡、鋒面慢＝「色塊晚到」→ 上色時長按行程比縮短
        const travelGo   = (dGo   === 'left' || dGo   === 'right') ? MAIN_W : MAIN_H;
        const travelBack = (dBack === 'left' || dBack === 'right') ? newCfg.w : newCfg.h;
        const durBack = Math.max(0.15, SLAB_DUR * travelBack / travelGo);

        // §28① 去色（與上色同拍）：灰卡去色滑板滑走露灰＋底部 marquee。wrapper z:60、pe:auto 擋點擊到擦完。
        slideColorWipe(clickedEl, wipeColor, { inset: '0', z: '60', pe: 'auto', slideIn: false, dir: dGo, delay: 0, dur: SLAB_DUR,
          onDone: (/** @type {HTMLElement} */ wrap) => { if (wrap.parentNode) wrap.remove(); } });
        // §28② 上色（與去色**同時**起跑，撤 §27 序列）：本體恆灰、色只在 overlay 滑入；到位後直寫 RGB。§26 等鋒面速度 durBack。
        outgoingEl.style.overflow = 'hidden';
        slideColorWipe(outgoingEl, wipeColor, { inset: '-2px', z: '0', pe: 'none', slideIn: true, dir: dBack, delay: 0, dur: durBack,
          onDone: (/** @type {HTMLElement} */ wrap2) => {
            outgoingEl.style.transition = 'none';
            setCardBg(outgoingEl, clickedColor);
            void outgoingEl.offsetHeight;
            applyIdleTransition(outgoingEl);
            outgoingEl.style.overflow = '';
            if (wrap2.parentNode) wrap2.remove();
            delete outgoingEl.dataset.cardPending;   // §17.3：色塊 ready → hover 生效
            syncHoverAfterUnlock();                  // 游標若正停其上、ready 即刻套 hover
          } });
        // §33（req5, user 2026-09-09，撤 §28③「上色收尾才揭」）：色塊 marquee 不必等上色**完全**到位——
        //   上色行程約 65% 就揭（早一點點；仍在色塊之後、不單獨出現）。timer 進 switchColorTimers＝連點作廢。
        if (outSrc && outInner) {
          switchColorTimers.push(setTimeout(() => {
            outSrc.style.visibility = 'visible';
            marqueeEnterShift(outInner, Math.random() < 0.5 ? 'up' : 'down', MARQ_ENTER);
          }, durBack * 0.65 * 1000));
        }
      }, COLOR_HOLD * 1000));
    }, MORPH_DUR * 1000));
    }, CONTENT_EXIT * 1000));
  }

  // ── 進場動畫 ──────────────────────────────────────────────────

  function playEntranceAnimation(sw, sh) {
    const ENTER_DUR = 0.5;
    const STAGGER   = 0.2;

    // 減少動態：library 進場是 setTimeout 分階段 + clip wipe（btn→灰卡→內容），CSS blanket 只讓每段 wipe
    // 瞬間、但 setTimeout 階段間隔仍在 → staged 跳出。這裡直接跳過分階段，所有卡片與內容立即到位。
    if (prefersReducedMotion()) {
      entrancePlayed = true;  // §28：reduced-motion 不藏不動畫、marquee 靜態顯示
      allEls.forEach(el => { el.style.opacity = '1'; el.style.clipPath = ''; applyIdleTransition(el); });
      const contentEl = document.getElementById('library-card-content');
      if (onTabSwitch) onTabSwitch(tabOf.get(grayEl));
      if (contentEl) contentEl.classList.add('content-visible');
      if (nextBtnEl && typeof gsap !== 'undefined') gsap.set(nextBtnEl.firstElementChild, { xPercent: 0, yPercent: 0 });
      isSwitching = false;  // 進場完成 → 解鎖 switchTab
      syncHoverAfterUnlock();   // §15.4
      if (onEntranceDoneCb) onEntranceDoneCb();
      document.fonts.ready.then(() => refreshMarquees());
      return;
    }

    grayEl.style.opacity  = '1';
    grayEl.style.clipPath = 'inset(100% 0 0 0)';

    const sortedByZ = [...colorEls].sort((a,b) => parseInt(a.style.zIndex) - parseInt(b.style.zIndex));
    let delay = 0;
    sortedByZ.forEach(el => {
      // 三色底卡：位移+揭露（隨機 4 向）取代原地 clip-path wipe；灰卡仍走 clipReveal（見下）
      const dir = revealDir(el);
      // §29（req2/req4）：marquee 跟色塊**同時** clip-reveal 進場（非等卡落定 onDone）；gate fonts.ready 確保 marquee 已 render
      //   （cold load 字型晚到也照跑動畫、不 static）。initColorEls 的 fonts.ready 先把它藏起，這裡揭。只首次進場有。
      setTimeout(() => {
        el.style.opacity = '1';
        heroRevealCard(el, dir, ENTER_DUR);
        document.fonts.ready.then(() => revealMarqueeTitle(el, ENTER_DUR));
      }, delay * 1000);
      delay += STAGGER;
    });

    setTimeout(() => {
      clipReveal(grayEl, randomClipDir(), ENTER_DUR, () => {
        grayEl.style.clipPath = '';
        requestAnimationFrame(() => {
          allEls.forEach(el => { applyIdleTransition(el); });
          entrancePlayed = true;  // §28：進場完成 → 之後 initColorEls 的 fonts.ready 不再藏 marquee（relayout 自帶 hide/reveal）
          isSwitching = false;  // 進場完成 → 解鎖 switchTab（之前進場期間 switchTab 會跟進場並行弄亂卡片幾何）
          syncHoverAfterUnlock();   // §15.4
          const contentEl = document.getElementById('library-card-content');
          if (onTabSwitch) onTabSwitch(tabOf.get(grayEl));
          contentEl.classList.add('content-visible');
          nextBtnSlide(true, ENTER_DUR);
          if (onEntranceDoneCb) onEntranceDoneCb();
          // marquee 已在 initColorEls 內 gate document.fonts.ready render 一次（字型準確），這裡不再重量避免抖動
        });
      });
    }, delay * 1000);
  }

  // ── 退場動畫 ──────────────────────────────────────────────────
  // 進場：colorEls 由低 z 到高 z stagger 0.2s 進，最後 grayEl 進
  // 退場：反向 — grayEl 先收，colorEls 由高 z 到低 z stagger 收
  // 時間壓短（fetch + cleanup + swap 同時跑，總體要 snappy）

  function playExitAnimation() {
    exiting = true;
    [...allEls, nextBtnEl].forEach(el => { if (el) el.style.pointerEvents = 'none'; });
    return new Promise(resolve => {
      const TITLE_DUR = DUR.fast;  // chip 先 wipe 的時長（短，作為前置動作）
      const EXIT_DUR  = DUR.fast;
      const STAGGER   = 0.08;

      // Phase 1：先把 active panel 左上角 chip (lib-panel-title) wipe 消失
      // panel chip position:absolute 突出 grayEl 邊界外，必須在 grayEl 開始收之前
      // 獨立做 clip wipe 動畫；否則 grayEl 收完 chip 殘留像「灰色卡片左上角」破壞節奏
      const PANEL_IDS = ['lib-panel-awards', 'lib-panel-press', 'lib-panel-files', 'lib-panel-album'];
      const activePanel = /** @type {HTMLElement|null} */ (
        PANEL_IDS.map(id => document.getElementById(id)).find(p => p && getComputedStyle(p).display !== 'none') || null
      );
      if (activePanel) playPanelTitleExit(activePanel, TITLE_DUR);

      // Phase 2：chip wipe 完才開始 grayEl + panel 內容 + colorEls 退場
      setTimeout(() => {
        // 同 _doSwitchTab Phase A：凍結可能仍在跑的 relayout glide 再量（否則退場位移量到過渡尺寸）
        allEls.forEach(el => { el.style.transition = 'none'; });
        heroExitCard(grayEl, revealDir(grayEl), EXIT_DUR);  // 灰卡也走 hero 位移+揭露收（user 2026-08-23，原 in-place wipe）
        if (activePanel) playPanelBodyExit(activePanel, EXIT_DUR);
        nextBtnSlide(false, EXIT_DUR);

        // 進場是 colorEls 由低 z → 高 z stagger，最後 grayEl
        // 退場反過來：grayEl 收 → colorEls 由高 z → 低 z 倒序 stagger（全卡＝位移+揭露 heroExitCard）
        const sortedByZDesc = [...colorEls].sort((a,b) => parseInt(b.style.zIndex) - parseInt(a.style.zIndex));
        let delay = STAGGER;
        sortedByZDesc.forEach(el => {
          setTimeout(() => heroExitCard(el, revealDir(el), EXIT_DUR), delay * 1000);
          delay += STAGGER;
        });

        // 等最後一個 card 收完
        const totalMs = (delay - STAGGER + EXIT_DUR) * 1000;
        setTimeout(resolve, totalMs);
      }, TITLE_DUR * 1000);
    });
  }

  registerPageExit(playExitAnimation);

  // ── ResizeObserver ────────────────────────────────────────────

  let roInitialized = false;
  let roResizeTimer = null;
  /** @type {{sw: number, sh: number} | null} */
  let lastAcceptedSize = null;

  function isViewerOpen() {
    const lb  = document.getElementById('activities-lightbox');
    const pdf = document.getElementById('pdf-viewer-modal');
    return (lb && lb.style.display !== 'none') || (pdf && pdf.style.display !== 'none');
  }

  /** @type {{sw: number, sh: number} | null} */
  let pendingResize = null;

  const ro = new ResizeObserver(() => {
    const sec = grayEl.closest('section');
    if (sec.offsetWidth === 0 || sec.offsetHeight === 0) return;
    const sw = sec.offsetWidth, sh = sec.offsetHeight;
    // viewer 開啟期間 size 若改變（user 拉視窗），記下來；viewer 關閉後 lightbox-shell 還原 scrollbar-gutter
    // 也會 trigger RO，那時 short-circuit 走「等於 pendingResize 就接受」分支 → 完整 re-layout
    if (isViewerOpen()) {
      if (!lastAcceptedSize || lastAcceptedSize.sw !== sw || lastAcceptedSize.sh !== sh) {
        pendingResize = { sw, sh };
      }
      return;
    }
    // Viewer 關閉後第一個 RO callback：若 viewer-open 期間有 pendingResize，強制走 re-layout 分支
    // （即使現在 size 等於 lastAcceptedSize，因為 layout 是按 viewer-open 前的 size 算的，已過時）
    if (pendingResize) {
      pendingResize = null;
      // 只有目前尺寸真的 ≠ viewer 開啟前（lastAcceptedSize）才強制重排：viewer 開啟時 gutter ±10px
      // 的暫時變動也會被記進 pendingResize，關閉後尺寸已復原卻無條件清掉 lastAcceptedSize
      // ＝每次開關 viewer 都免費觸發一次隨機重排 glide（user 2026-08-10 診斷）
      if (!lastAcceptedSize || lastAcceptedSize.sw !== sw || lastAcceptedSize.sh !== sh) {
        lastAcceptedSize = null; // 強制下方比對不會 short-circuit
      }
    }

    // Short-circuit：size 跟上次接受的相同就跳過
    // 原因：lightbox 關閉時 lightbox-shell removeProperty('scrollbar-gutter') 還原 gutter 讓 body 寬 -10px、section 寬跟著變
    // 這個 resize 觸發 RO，但 callback 真正執行時 lightbox display 已 'none'（同 tick 排程，display='none' 跟 gutter 還原都在 t+300 fire）
    // → isViewerOpen 失效、進 resize 分支重排 cards 位置（每次 close 都隨機重排，user 觀察「打開時 cards 換位置」其實是上次關閉的殘留）
    // size 比對能 short-circuit：lightbox 開/關只會讓 section 在 X ↔ X+10 切，最後回到 X = lastAccepted → 跳過
    // 真實 viewport resize（user 拉視窗）size 會不同 → 正常進 resize 分支
    if (lastAcceptedSize && lastAcceptedSize.sw === sw && lastAcceptedSize.sh === sh) return;
    lastAcceptedSize = { sw, sh };

    if (!roInitialized) {
      roInitialized = true;
      layoutMain(sw, sh);  // 灰卡上緣/寬高（見上方 layoutMain；要改留白改 TOP_GAP/BOTTOM_GAP/DESK_*）
      // ⚠️ 不設 cursor：inline `cursor:default` 是 keyword（系統箭頭），spec=1000 蓋掉全站自製 cursor 系統，
      //    害灰卡空白處變回系統游標（只有可點元素自套 pointer）。移除 → 繼承 html 的 var(--cursor-default) 自製圖。
      grayEl.style.cssText = `position:absolute;background:var(--lib-bg);z-index:10;display:flex;flex-direction:column;overflow:visible;width:${MAIN_W}px;height:${MAIN_H}px;left:${Math.round(grayCx(sw))}px;top:${Math.round(centerY())}px;transform:translate(-50%,-50%) rotate(0deg);opacity:0;`;
      syncCardMarks(grayEl);
      initColorEls(sw, sh);
      positionNextBtn(sw, sh);
      colorEls.forEach(el => { el.style.opacity = '0'; });
      requestAnimationFrame(() => { playEntranceAnimation(sw, sh); });
    } else {
      clearTimeout(roResizeTimer);
      const attemptRelayout = () => {
        // 進場/切換動畫進行中不重排：cold load（字型/CSS 晚到）或 deep-link 動態載 library.css 會在進場「途中」
        // 觸發 RO → 若此時 initColorEls 重新隨機定位，會跟進場動畫並行把 colorEls 甩到畫面邊緣
        // （user 2026-06-28：hard refresh / deep-link 卡片散開、warm refresh 正常）。動畫期間延後重排，
        // 等 isSwitching 解鎖（進場/切換收尾）才用最後量到的 sw/sh 重排一次 → 不跟動畫搶、又能套到最終尺寸。
        // panel reveal（chip 1.0s tween＋內容 wipe）也要等：isSwitching 解鎖那刻 reveal 才剛起跑，
        // 重排 glide（隨機重佈局＋0.6s TRANSITION）落在揭露途中＝chip/內容騎著卡片飛（user 2026-08-10）。
        if (isSwitching || isPanelRevealing()) { roResizeTimer = setTimeout(attemptRelayout, 100); return; }
        // 色卡改「hero 收場 → 隱藏態重排 → hero 進場」（user 2026-08-23：relayout 是最後一條
        // 可見狀態 glide 路徑——marquee 標題騎卡飛數百 px＋refreshMarquees 滑行途中重渲染瞬移
        // ＝「標題從遠處飛進來」）。隱藏態重排讓 initColorEls 內的 marquee 重渲完全看不見。
        // 灰卡維持 glide：置中不動、只微調尺寸，chip/內容跟隨幅度小。
        isSwitching = true;  // 編排期間鎖 switchTab（收尾解鎖）
        const nonActive = allEls.filter(el => el !== activeEl);
        nonActive.forEach(el => { el.style.transition = 'none'; heroExitCard(el, revealDir(el), DUR.fast); });
        setTimeout(() => {
          if (typeof gsap !== 'undefined') gsap.killTweensOf(nonActive);
          nonActive.forEach(killHeroTween);   // 同上：hero proxy 顯式 kill
          layoutMain(sw, sh);  // 同 RO init
          setAsGray(activeEl, sw, sh);
          initColorEls(sw, sh);
          positionNextBtn(sw, sh);
          // 標題先遮住（同步設，趕在 initColorEls 內 fonts.ready 微任務 refreshMarquees 重渲之前；
          // renderMarquee 不會動 clipPath → 遮罩存活）：卡片 reveal 期間標題不騎卡，落定才原地揭
          nonActive.forEach(el => { hideMarqueeTitle(el); heroRevealCard(el, revealDir(el), DUR.medium); });
          setTimeout(() => {
            nonActive.forEach(el => { applyIdleTransition(el); el.style.clipPath = ''; revealMarqueeTitle(el); });
            isSwitching = false;
          }, DUR.medium * 1000);
        }, DUR.fast * 1000);
      };
      roResizeTimer = setTimeout(attemptRelayout, 100);
    }
  });
  ro.observe(grayEl.closest('section'));
  // SPA 離開 library 時 disconnect，避免 RO 持有 detached section + 每訪累積
  registerPageCleanup(() => { clearTimeout(roResizeTimer); ro.disconnect(); });
  // 離頁時把還在飛的 marquee box 歸巢（真節點掛 body、不能 remove；restore 移回 panel 內 → 隨 page-content swap 清掉）
  //   ＋作廢未觸發的 HOLD/FADE timer（§12.1，防離頁後殘觸改 detached 卡片樣式）
  registerPageCleanup(() => {
    switchColorTimers.forEach(clearTimeout); switchColorTimers = [];
    document.querySelectorAll('.lib-color-wipe').forEach(w => { if (typeof gsap !== 'undefined') gsap.killTweensOf(w); w.remove(); });  // §14.1 overlay 兜底
    allEls.forEach(killHeroTween);   // hero proxy 不被 router killTweensOf 涵蓋、離頁顯式殺
  });

  // 點擊事件
  colorEls.forEach(el => {
    el.addEventListener('click', () => { if (el !== activeEl) switchTab(el); });
  });
  grayEl.addEventListener('click', () => { if (grayEl !== activeEl) switchTab(grayEl); });

  // ── 灰卡右上角「下一個分頁」箭頭鈕（user 2026-08-20）───────────────
  // 依固定順序循環切分頁（與各色卡當下持有的 tab 無關）；視覺/行為對齊 about timeline
  // 的 .tl-list-next-btn（沿用 .tl-icon-btn-inner 黑方塊）。掛在 section 層而非灰卡內
  // （user 2026-08-23）：掛卡內時灰卡 reveal/wipe 的 clip-path 會把凸出的半顆鈕切掉。
  // 改一次生成、JS 釘在灰卡 footprint 右上角（footprint 固定置中，切分頁不動；resize 才重定位）、
  // z 恆在所有卡之上；顯隱只跟頁面進退場（entrance 完進、playExitAnimation 收；user 2026-08-23 指定非 fade）。
  const TAB_ORDER = ['awards', 'files', 'press', 'album'];  // award → document → press → album
  let nextBtnEl = null;
  // 進退場＝方塊（inner）在外層遮罩內四向隨機滑；遮罩跟方塊同大同角（library.css）→ 剪裁邊貼方塊自己的斜邊（user 2026-10-19）
  function nextBtnSlide(show, dur) {
    const inner = nextBtnEl && nextBtnEl.firstElementChild;
    if (!inner || typeof gsap === 'undefined') return;
    if (show) gsap.fromTo(inner, revealHidden(), { xPercent: 0, yPercent: 0, duration: dur, ease: EASE.enter, overwrite: true });
    else gsap.to(inner, { ...revealHidden(), duration: dur, ease: EASE.exit, overwrite: true });
  }
  // #3 (user 2026-09-12)：箭頭 hover＝預覽下一分頁色塊（applyCardHover 黑底白字）。抽成 function-scope helper，
  //   讓「色塊變小的切分頁動畫完成後、游標仍停在箭頭上」時由 syncHoverAfterUnlock 補套（靜止游標下 mouseenter 不會重 fire）。
  let btnHoverTarget = null;
  // 找當下持有 next tab 的非 active 卡；⚠️用 allEls 不用 colorEls：切一次後 grayEl(#library-card-main)
  // 自己也會變成色卡持有某 tab，只找 colorEls 會漏掉它（回到 awards 時 target=undefined 而卡住）
  function nextTargetEl() {
    const cur  = tabOf.get(activeEl);
    const next = TAB_ORDER[(TAB_ORDER.indexOf(cur) + 1) % TAB_ORDER.length];
    return allEls.find(el => el !== activeEl && tabOf.get(el) === next);
  }
  function previewNextTarget() {
    if (!nextBtnEl || isSwitching) return;
    const target = nextTargetEl();
    if (!target || target.dataset.cardPending) return;
    btnHoverTarget = target;
    applyCardHover(target);
    spinCard(target);   // user 2026-09-15：箭頭 hover 預覽的色塊也吃一個新隨機角（同直接 hover 色塊行為）
    // 鈕 hover 色＝下一色塊色（user 2026-10-01）：點完游標仍停在鈕上時，切完分頁由 syncHoverAfterUnlock 補呼 → 換成新目標的色
    if (nextBtnEl.dataset.navHover) {
      nextBtnEl.dataset.navHover = colorOf.get(target);
      nextBtnEl.style.setProperty('--nav-hover', colorOf.get(target));
    }
  }
  {
    const sectionEl = stack.closest('section');
    nextBtnEl = document.createElement('button');
    nextBtnEl.className = 'lib-card-next-btn';
    nextBtnEl.setAttribute('aria-label', '下一個分頁 Next section');
    nextBtnEl.innerHTML = '<span class="tl-icon-btn-inner"><span class="icon icon-arrow-right"></span></span>';
    sectionEl.appendChild(nextBtnEl);
    // 進場前藏在遮罩外。rotation:0 明寫：GSAP 首觸若讀到 lists.css 的 inner −8°（library.css 晚到）會記進快取、跟外層角疊兩次
    if (typeof gsap !== 'undefined') gsap.set(nextBtnEl.firstElementChild, { ...revealHidden(), rotation: 0 });
    nextBtnEl.addEventListener('click', () => {
      if (isSwitching) return;
      const target = nextTargetEl();
      if (target) switchTab(target);
    });
    // hover/click 隨機角度（arrow-spin，同 library sort 箭頭；取代舊 CSS :hover +8° 固定角——純 CSS
    // 版 hover 一解除就彈回 0，user 2026-09-10 要「點擊定案、切卡後留住」）。轉外層遮罩（連同方塊）、保留置中 translate；
    // inner 的 transform 留給進退場滑動
    const btn = nextBtnEl;
    bindArrowSpin(btn, (/** @type {number} */ d) => { btn.style.transform = `translate(-50%, -50%) rotate(${d}deg)`; });
    // hover 上色（lists.css .tl-icon-btn-inner 段；user 2026-09-28 全站黑方塊鈕）：色＝下一色塊色（user 2026-10-01，非隨機）
    bindNavBtnHover(nextBtnEl, { pick: () => colorOf.get(nextTargetEl()) || SCCDHelpers.ACCENT_COLORS[0] });

    // hover 箭頭＝預覽將切往的色塊（previewNextTarget，見上）；離開還原。
    // btnHoverTarget 已提升到 function scope（供 syncHoverAfterUnlock 在切分頁動畫完成後補套預覽）。
    // 點擊後 target 變 activeEl / pending → mouseleave 的 guard 同色塊本身的 handler，不會誤還原。
    if (SCCDHelpers.canHover()) nextBtnEl.addEventListener('mouseenter', previewNextTarget);   // 觸控：tap 不預覽（同色塊）
    nextBtnEl.addEventListener('mouseleave', () => {
      if (exiting) return;   // 退場中不還原預覽（同色塊 mouseleave）
      const el = btnHoverTarget;
      btnHoverTarget = null;
      if (!el || el === activeEl || el.dataset.cardPending) return;
      setCardBg(el, colorOf.get(el));
      const t =/** @type {HTMLElement|null} */ (el.querySelector('.color-rect-title'));
      if (t) t.style.color = 'var(--color-black)';
    });
  }

  // 鈕中心釘在灰卡右上角點（CSS translate(-50%,-50%) 置中）；RO init 與 resize relayout 時呼叫
  function positionNextBtn(sw, sh) {
    if (!nextBtnEl) return;
    nextBtnEl.style.left = `${Math.round(grayCx(sw) + MAIN_W / 2)}px`;
    nextBtnEl.style.top  = `${Math.round(centerY() - MAIN_H / 2)}px`;
  }

  // 公開 API（供 library-panels.js 使用）
  return { tabOf, allEls, colorEls, grayEl, get activeEl() { return activeEl; } };
}
