/**
 * Hero Animation Module
 * 為所有內頁的 Hero Section 文字加上進場動畫
 *
 * 架構：
 * - JS 動態為每個元素加一個 wrapper（帶 CSS class），wrapper 負責 rotate
 * - 元素本身做 clip reveal：每次隨機從 4 方向（top/bottom/left/right）滑入，
 *   用 wrapper overflow:hidden 當遮罩；退場時也隨機 4 方向滑出
 * - visibility: hidden 定義在 hero.css，CSS 載入後立即生效，防止閃爍
 */

import { registerPageExit } from '../ui/page-exit.js';
import { registerPageCleanup } from '../ui/page-cleanup.js';
import { DUR, EASE, MOTION, revealDur } from '../ui/motion.js';
import { prefersReducedMotion } from '../ui/reduce-motion.js';
import { revealHidden, randomRevealDir } from '../ui/scroll-animate.js';

// 4 方向隨機 slide-in（方向＝randomRevealDir）：用 wrapper overflow:hidden 當遮罩，child 從 wrapper 外的某方向滑入
// 該方向的「藏起」位移：child 移到 wrapper 外指定方向（width/height = wrapper bbox）
function offsetFor(dir) {
  switch (dir) {
    case 'top':    return { xPercent: 0,    yPercent: -110 };   // ±110 非 ±100：貼遮罩邊會留 1px 殘線（同 revealHidden）
    case 'bottom': return { xPercent: 0,    yPercent: 110  };
    case 'left':   return { xPercent: -110, yPercent: 0    };
    case 'right':  return { xPercent: 110,  yPercent: 0    };
  }
}

// Banner 圖 4 方向滑入/滑出（2026-08-16 由 clip-path inset 改 clip-reveal，user 全站圖片統一 reveal 語彙）：
// .hero-banner / .hero-mobile-bg 本身 overflow:hidden 就是現成遮罩、旋轉在容器上 → 內層 img 滑動跟著
// 旋轉角、角不被裁；藏定位＝revealHidden()（±110 過衝防 dpr hairline）。容器透明無底色，img 滑出＝什麼都看不到

function wrapElement(el, wrapperClass) {
  const wrapper = document.createElement('div');
  wrapper.className = wrapperClass;
  el.parentNode.insertBefore(wrapper, el);
  wrapper.appendChild(el);
  return wrapper;
}

// Layout cache：per-page、per-viewport pre-computed pool (POOL_SIZE 組)
// Why：randomizeHeroLayout 全量計算昂貴（12 attempts × 4 items × 30 candidates + 強制 reflow），
// 同步阻塞換頁 paint 200-500ms。Pool 預存好 N 組，每次 SPA 進入 random pick 一組直接套用 = O(1)。
// User spec：「20-30 組合循環用，沒人會察覺重複」。
//
// Cache key 構造：hero 文字內容 + viewport WxH。
//   - 文字當 page identity：4 頁 hero 文字不同，自然 keyed by page
//   - viewport 改變必須失效：placement 算式依賴 W/H/logo bounds
// 失效：resize 後 key 變化 → 視為 cache miss 重建
const POOL_SIZE = 24;
const layoutPool = new Map();  // key -> array of layout snapshots

function getPoolKey(grid) {
  const heroTexts = ['hero-title', 'hero-title-cn', 'hero-text-en', 'hero-text-cn']
    .map(cls => {
      const el = grid.querySelector(`.${cls}`);
      return el ? (el.textContent || '').slice(0, 40) : '';
    })
    .join('|');
  return `${window.innerWidth}x${window.innerHeight}|${heroTexts}`;
}

// Hero 元素安全夾制（結構保證）：量測每個 hero 元素旋轉後 bbox vs 所在 section，超出邊界就把
// style.top/left 拉回界內。placement 數學在穩態下保證界內、headless 400+ render 全 no-op；但真實環境
// 存在把座標算到界外的未知條件（2026-06-23 banner 偏下被切、2026-07-07 user 連續 SPA 換頁 hero 文字
// 整批不見而 banner 有夾制所以看得到——refresh 才好＝壞座標被 layoutPool 快取到 session 結束的簽章），
// headless 兩次都重現不出。與其追不可重現的根因，把 2026-06-23 的 banner 夾制推廣成 invariant：
// 每次套用 layout（cache hit 的 applyLayoutSnapshot / live build 的 randomizeHeroLayout 結尾、含 pool
// build 期＝壞 snapshot 在入池前就被矯正）都強制夾回 section 內＝「文字在界外看不見」結構上不可能持續。
// 文字 TOP_PAD 100：正常 placement 下限 140，被夾到 100 頂多貼近 header 但看得見（rescue 優先於美觀）。
// 桌面 hero 四邊 padding（字卡＋圖共用，user 2026-10-03）：左右 container-padding 60、下＝貼底界線（左下頁卡底，--desk-bottom-anchor＝menu 鈕離頂）、
// 上＝大 logo 中線（logo 頂＋大 logo/2；logo 頂與大小＝SCCDHelpers.headerGeom，大小依視窗高）。圖可疊到 logo 下方；
// 字卡另避 logo／header 鈕（randomizeHeroLayout chromeZones）。
// 圖的上界另計＝同一條界線（與下對稱＝menu 鈕頂；上界用 logo 中線時圖太小，user 2026-10-03）。
const DESK_HERO_PAD = { get top() { const g = SCCDHelpers.headerGeom(); return g.logoTop + g.logoLg / 2; }, side: 60, get bottom() { return SCCDHelpers.headerGeom().btnTop; }, get bannerTop() { return SCCDHelpers.headerGeom().btnTop; } };
// 圖的邊界：桌面＝DESK_HERO_PAD；矮橫向／iPad 同一套 fit 算法（user 2026-11-05「比例跟 pc 一樣大、不超過下面的 padding」），
// 邊界換手機 chrome：左右＝container padding 24、下＝貼底界線（＝footer 鈕底）、上同下（同桌面上下對稱）
// ponytail: 24 寫死＝gate 的 --container-padding（1.5rem，同 index-marquee MOBILE_PADDING_X）
function bannerPad() {
  if (SCCDHelpers.isDesktopLayout()) return { side: DESK_HERO_PAD.side, top: DESK_HERO_PAD.bannerTop, bottom: DESK_HERO_PAD.bottom };
  const anchor = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--mobile-bottom-anchor')) || 24;
  return { side: 24, top: anchor, bottom: anchor };
}
// 字卡邊界：桌面＝DESK_HERO_PAD；矮橫向／iPad 同桌面邏輯（11-05）＝上界手機 logo 中線（logo 頂＝界線 −6、56 見方）、左右下同 bannerPad
function textPad() {
  if (SCCDHelpers.isDesktopLayout()) return { top: DESK_HERO_PAD.top, side: DESK_HERO_PAD.side, bottom: DESK_HERO_PAD.bottom };
  const b = bannerPad();
  return { top: b.bottom - 6 + 28, side: b.side, bottom: b.bottom };
}
// 圖的長寬比：橫的畫面＝16:9（hero.css）；直拿的隨機版（iPad 直向）＝跟可用區同比例＝圖又高又窄、盡量佈滿畫面
// （同直向手機 .hero-mobile-rand 的原則，user 2026-11-11；16:9 在直的畫面只佔一小截、上下大片空白）。
// 套 cache 的那條路也要叫：SPA 換到另一頁 hero 是新 DOM，snapshot 只記寬、不記比例
function setBannerAspect(banner) {
  const W = window.innerWidth, H = window.innerHeight;
  if (SCCDHelpers.isDesktopLayout() || H <= W) { banner.style.aspectRatio = ''; return; }
  const bp = bannerPad();
  banner.style.aspectRatio = `${W - 2 * bp.side} / ${H - bp.top - bp.bottom}`;
}
function clampHeroItemsIntoSection(grid) {
  const section = /** @type {HTMLElement|null} */ (grid.closest('section'));
  if (!section) return;
  const s = section.getBoundingClientRect();
  if (s.height === 0) return;
  const items = [];
  // 救援邊界＝randomizeHeroLayout 的邊界（圖 bannerPad、字卡 textPad）
  const banner = /** @type {HTMLElement|null} */ (grid.querySelector('.hero-banner'));
  const bp = bannerPad();
  const tp = textPad();
  if (banner) items.push({ el: banner, topPad: bp.top, bottomPad: bp.bottom, sidePad: bp.side });
  ['hero-title', 'hero-title-cn', 'hero-text-en', 'hero-text-cn'].forEach(cls => {
    const el = /** @type {HTMLElement|null} */ (grid.querySelector(`.${cls}-wrapper`) || grid.querySelector(`.${cls}`));
    if (el) items.push({ el, topPad: tp.top, bottomPad: tp.bottom, sidePad: tp.side });
  });
  items.forEach(({ el, topPad, bottomPad, sidePad: SIDE_PAD }) => {
    const r = el.getBoundingClientRect();
    if (r.height === 0) return;  // 還沒 layout（visibility:hidden 仍有 rect，0 高度才是真沒算到）
    let dy = 0, dx = 0;
    if (r.bottom > s.bottom - bottomPad) dy = (s.bottom - bottomPad) - r.bottom;   // 太低 → 上移
    else if (r.top < s.top + topPad) dy = (s.top + topPad) - r.top;                // 太高 → 下移
    if (r.right > s.right - SIDE_PAD) dx = (s.right - SIDE_PAD) - r.right;
    else if (r.left < s.left + SIDE_PAD) dx = (s.left + SIDE_PAD) - r.left;
    if (dy !== 0) el.style.top = `${((parseFloat(el.style.top) || 0) + dy).toFixed(1)}px`;
    if (dx !== 0) el.style.left = `${((parseFloat(el.style.left) || 0) + dx).toFixed(1)}px`;
  });
}

// 套用 cache 內 snapshot 到當前 DOM（不重新量測，不跑 placement）
function applyLayoutSnapshot(grid, snapshot) {
  const paragraphs = ['hero-text-en', 'hero-text-cn']
    .map(cls => grid.querySelector(`.${cls}`))
    .filter(Boolean);
  snapshot.paragraphWidths.forEach((w, i) => {
    if (paragraphs[i]) paragraphs[i].style.maxWidth = w;
  });
  // wrapper selector 順序對應 runPlacementAndBannerForCache 內 textItems 收集順序
  ['hero-title', 'hero-title-cn', 'hero-text-en', 'hero-text-cn'].forEach((cls, i) => {
    const wrapper = grid.querySelector(`.${cls}-wrapper`) || grid.querySelector(`.${cls}`);
    if (wrapper && snapshot.textPositions[i]) {
      wrapper.style.left = snapshot.textPositions[i].left;
      wrapper.style.top = snapshot.textPositions[i].top;
    }
  });
  const banner = grid.querySelector('.hero-banner');
  if (banner && snapshot.banner) {
    setBannerAspect(banner);
    banner.style.left = snapshot.banner.left;
    banner.style.top = snapshot.banner.top;
    banner.style.transform = snapshot.banner.transform;
    banner.style.width = snapshot.banner.width || '';  // 桌面寬由 JS 依 logo 外可用區算（見 randomizeHeroLayout）
  }
  // 直接套用該組 build 時量好的 tighten px 寬（不 live re-tighten）：re-tighten 會在別組殘留的 width/maxWidth
  // 下量到不同值 → chip 寬度進場後跳（user 2026-06-07）。同 session 字型/viewport 不變 → 存的 px 寬有效。
  // ⚠️前提＝「文字沒變」：hero-source loadHero 會在 build 後把段落換成後台文案（首訪 3s 內），此後
  // stored 寬是舊文字量的——尤其後台文案較短時 box 比字寬一大截（user 2026-09-16 activities slack ~500px），
  // 且 cache-miss 的閒置補池每輪 restore pool[0] 都會把 stale 寬再寫回、蓋掉 loadHero 的 retighten。
  // → snapshot 記 build 當時的段落文字簽章，對不上就 live tighten（tighten 內部已先清 width＋reflow，
  //   06-07 的殘留誤量問題不存在；maxWidth 已在上面套回該組值＝量測基準正確）。
  const curSig = paragraphSig(grid);
  if (snapshot.paragraphTightWidths && snapshot.textSig === curSig) {
    snapshot.paragraphTightWidths.forEach((w, i) => {
      if (paragraphs[i] && w) paragraphs[i].style.width = w;
    });
  } else {
    tightenParagraphWidths(grid);  // 文字已被資料源替換／舊格式 snapshot → 以當前文字實寬收緊
  }
  clampHeroItemsIntoSection(grid);  // 結構保證：cached 位置在某環境被算到界外時拉回（見函式註解）
}

// 段落文字簽章：snapshot 的 stored tighten 寬只在「文字沒變」時有效（applyLayoutSnapshot 用來判斷）
function paragraphSig(grid) {
  return ['hero-text-en', 'hero-text-cn']
    .map(cls => grid.querySelector(`.${cls}`)?.textContent || '')
    .join('|');
}

// hero 說明文字被資料源「事後」替換時重收 chip 寬（hero-source loadHero：Directus 3s 內回來、
// 比 layout build 晚）：tighten 的 inline width 是換字前文字量的，後台文案較短時 box 比字寬一大截
// （user 2026-09-16，activities 首訪實測 slack ~500px；LKG 回訪文字 build 前已正確＝量不到）。
// 只重收寬、不重派位置：縮寬只讓 bbox 變小、不會引入重疊（同 randomizeHeroLayout 結尾 tighten 的論證）；
// pool key 含文字內容 → 換字後之後的 build 自然是新 key；閒置補池 restore 的 stale 寬由
// applyLayoutSnapshot 的 textSig 檢查擋掉（見該處註解）。
export function retightenHeroParagraphs() {
  const grid = document.querySelector('.hero-rand-grid');
  if (grid) tightenParagraphWidths(grid);
}

function tightenParagraphWidths(grid) {
  ['hero-text-en', 'hero-text-cn'].forEach(cls => {
    const p = /** @type {HTMLElement|null} */ (grid.querySelector(`.${cls}`));
    if (p) hugWidestLine(p);
  });
}

// 字卡寬收到「換行後最寬一行＋左右 padding」：fit-content／inline-block 一換行，框就撐到可用寬（短行右側空一大塊底色）。
// 也給直向手機 hero 標題＋說明卡用（hero-mobile-sync.js；user 2026-11-04／11-05）。看不見（display:none）＝量不到、不動。
// textEl＝字實際所在的元素：手機說明卡的字包在 block 捲動 span 裡，量卡片本身會量到 span 的整塊寬（＝可用寬）
/** @param {HTMLElement} p @param {Element} [textEl] */
export function hugWidestLine(p, textEl = p) {
  // 先清掉上一輪 tighten 留下的 inline width，量測一律在「當前 maxWidth 的自然 wrap」下做（idempotent）。
  // 否則 cache buildNext 用較小 random maxWidth 把 width 收到較窄值後，applyLayoutSnapshot 還原較寬 maxWidth 時，
  // 殘留的窄 width 仍 cap 住 wrap（width < maxWidth → width 勝）→ tighten 在窄寬量、還原不回原組寬度
  // → hero 說明文字 chip 寬度在進場後「跳一下」（user 2026-06-07 回報；實測 618px→482px）。
  p.style.width = '';
  void p.offsetWidth;  // 強制 reflow，下面 getClientRects 拿到 maxWidth 下的 wrap、不受殘留 width 影響
  const range = document.createRange();
  range.selectNodeContents(textEl);
  const rects = range.getClientRects();
  let maxLineW = 0;
  for (const r of rects) if (r.width > maxLineW) maxLineW = r.width;
  if (maxLineW <= 0) return;
  const cs = getComputedStyle(p);
  const padL = parseFloat(cs.paddingLeft) || 0;
  const padR = parseFloat(cs.paddingRight) || 0;
  p.style.width = `${Math.ceil(maxLineW + padL + padR)}px`;
}

// 隨機定位 5 元素（title-wrapper / title-cn-wrapper / banner / EN-wrapper / CN-wrapper）至 absolute 座標
// 必須在 wrapElement() 之後呼叫，這樣 wrapper 才是 grid 的直系子元素
//
// 規則（填滿 viewport，不留完全空白角）：
//   - 4 個文字（EN title / CN title / EN 段 / CN 段）各佔一個 viewport corner（shuffle 分配）
//   - Banner 中央偏隨機（85vw），4 corner 都被文字佔時 banner fall back 偏向 corners[3] → 與文字重疊（z-index 文字在上）
//   - 文字必須避開 header（TEXT_TOP_BOUND = 140）；banner 可疊到 logo 下（bannerPad）
//   - 文字互相不重疊（corner 分散自然 separation；加 collision retry 兜底）
//   - 文字可疊在 banner 上（z-index CSS 處理）
// 旋轉：banner 額外給 ±3° 隨機（titles / EN / CN 用 CSS rotation）
function randomizeHeroLayout() {
  const grid = document.querySelector('.hero-rand-grid');
  if (!grid) return;
  if (SCCDHelpers.isPortraitPhone()) return;  // 直向手機 flex stack，不 random（矮橫向含 <768 窄橫向 2026-10-30 起走隨機版）

  const W = window.innerWidth;
  const H = window.innerHeight;
  // 矮橫向縮小常數組：段落收窄（280–380）；段落「高」不靠 placement 控——landscape.css 對 .hero-text-en/cn 設 max-height 內捲，
  // bbox 量到的就是 cap 後的高。
  const isShort = H < 500;
  // 邊界（textPad）：桌面＝DESK_HERO_PAD；矮橫向／iPad 11-05 起同桌面邏輯（user「字卡不能疊在一起」：舊手機常數＝上界 110＋底緩衝 44，
  // 667×375 只剩 221 高、三張寬卡任兩張並排都放不下＝根本沒有不重疊的解）——上界＝logo 中線、logo／鈕當禁區（chromeZones，
  // logo 右～鈕左的頂帶用得到）、左右＝container padding、下＝底界。bbox 是旋轉後量的，不另加旋轉緩衝。
  const desk = SCCDHelpers.isDesktopLayout();
  const tp = textPad();
  const TEXT_TOP_BOUND = tp.top;
  const SIDE_MARGIN = tp.side;
  const BOTTOM_MARGIN = tp.bottom;
  // wrapper rotate ±3° + 長段落 chip 寬可達 TEXT_MAX_W_PX=650：bbox 雖以 visual rect 量但兩 chip 視覺
  // 邊緣仍可能因 rotation 投影貼很近；pad 32 ≈ sin(3°)×650 給足旋轉互不咬的視覺間距。
  // 之前 12 在 user 截圖出現英文 chip 底部「vision.」被中文 chip 頂部蓋住的情況。
  let TEXT_COLLISION_PAD = isShort ? 20 : 32;
  const CORNER_JITTER_FRAC = 0.18;  // 文字距 corner anchor 最多 18% 可用空間（保留邊緣感）
  let TEXT_MIN_W_PX = isShort ? 280 : 500;  // EN / CN 段落最小 max-width（過窄會換太多行、bbox 變高觸發避碰失敗）
  let TEXT_MAX_W_PX = isShort ? 380 : 650;  // EN / CN 段落最大 max-width（每次 refresh 兩段各自隨機）

  function randomizeParagraphWidths() {
    ['hero-text-en', 'hero-text-cn'].forEach(cls => {
      const p = /** @type {HTMLElement|null} */ (grid.querySelector(`.${cls}`));
      if (p) {
        const w = TEXT_MIN_W_PX + Math.random() * (TEXT_MAX_W_PX - TEXT_MIN_W_PX);
        p.style.maxWidth = `${Math.round(w)}px`;
        // 清上一輪 tighten 的 inline width：殘留寬 < 新 maxWidth 時量到的 bbox 偏窄，排完 tighten 重量變寬＝壓到鄰卡、超出邊界
        //（user 2026-11-05 字卡疊在一起的根因；重擲／pool 補建都踩）。tighten 只會收窄＝排版用的寬是上限
        p.style.width = '';
      }
    });
  }
  // 隨機派 EN / CN 段落 max-width — 寬窄分佈讓版面變化更大
  // 必須在量測 bbox 之前設好，否則 rect 是舊寬度的 bbox
  randomizeParagraphWidths();

  const textItems = [];
  ['hero-title', 'hero-title-cn', 'hero-text-en', 'hero-text-cn'].forEach(cls => {
    const wrapper = grid.querySelector(`.${cls}-wrapper`);
    if (wrapper) textItems.push(wrapper);
    else {
      const raw = grid.querySelector(`.${cls}`);
      if (raw) textItems.push(raw);
    }
  });
  const banner = /** @type {HTMLElement|null} */ (grid.querySelector('.hero-banner'));
  if (banner) {
    const bannerAngle = (Math.random() * 6 - 3).toFixed(2);
    banner.style.transform = `rotate(${bannerAngle}deg)`;
  }

  const allItems = banner ? [...textItems, banner] : textItems;
  allItems.forEach(el => {
    /** @type {HTMLElement} */ (el).style.left = '0px';
    /** @type {HTMLElement} */ (el).style.top = '0px';
  });
  void /** @type {HTMLElement} */ (grid).offsetHeight;

  function rectsOverlap(a, b, pad) {
    return !(a.right + pad < b.left || b.right + pad < a.left ||
             a.bottom + pad < b.top || b.bottom + pad < a.top);
  }
  function overlapArea(a, b) {
    const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return ox * oy;
  }

  // placedTextRects / usedCorners 每次 attempt 重置；初始空 array 給 tryPlaceAtCorner 閉包用
  const placedTextRects = [];
  const usedCorners = [];

  // 偵測 header logo（180×180、左上，會溢出 header 下方），給 text bbox 當 exclusion zone。
  // header.js 對 lottie SVG 設 `overflow: visible` + viewBox 1080×1080 → 齒輪實際 paint
  // 區域比 180×180 容器大不少，bbox 直接量到的是容器尺寸，視覺上會超出。
  // LOGO_VISUAL_PAD = 視覺溢出緩衝（涵蓋 lottie 三色齒輪外圈 + 視覺呼吸空間），
  // 加太小（如 8）chip 雖在 bbox 外但仍會被齒輪尾蓋住。
  const LOGO_VISUAL_PAD = 60;
  // 固定保底 zone（user 2026-09-13「明確規定字卡不可生成的範圍」）：桌面 logo 恆在左上
  // （left=--container-padding 60、top=--header-logo-top、大 logo 見方，headerGeom）。純靠量測有兩個洞會讓撞 logo 的版面
  // 進 layoutPool 快取整個 session：①首載 header.html async fetch 未完成 → 量不到＝整輪不迴避
  // ②SPA 換頁 logo shrink/grow 動畫中間態 → zone 比最終視覺小。固定值與量測值取聯集兩者都兜住。
  // 矮橫向／iPad（手機式 header，桌面 logo display:none）＝手機 logo 56 見方（頂＝logo 中線 −28、左＝side）外推 sm。
  const hg = SCCDHelpers.headerGeom();
  const FIXED_LOGO_ZONE = desk
    ? { left: 0, top: 0, right: 60 + hg.logoLg + LOGO_VISUAL_PAD, bottom: hg.logoTop + hg.logoLg + LOGO_VISUAL_PAD }
    : { left: 0, top: 0, right: tp.side + 56 + 16, bottom: tp.top + 28 + 16 };
  const logoEl = /** @type {HTMLElement|null} */ (document.querySelector('#header-logo'));
  let logoRect = FIXED_LOGO_ZONE;
  if (logoEl) {
    const r = logoEl.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      logoRect = {
        left: Math.min(logoRect ? logoRect.left : Infinity, r.left - LOGO_VISUAL_PAD),
        top: Math.min(logoRect ? logoRect.top : Infinity, r.top - LOGO_VISUAL_PAD),
        right: Math.max(logoRect ? logoRect.right : -Infinity, r.right + LOGO_VISUAL_PAD),
        bottom: Math.max(logoRect ? logoRect.bottom : -Infinity, r.bottom + LOGO_VISUAL_PAD),
      };
    }
  }
  // 字卡禁區：logo（上）；桌面再加右上 mode＋漢堡鈕列（固定保底 鈕頂 headerGeom／高 48／右緣 W−60／兩鈕 48＋間距 24，
  // 與量測聯集，理由同 FIXED_LOGO_ZONE），外推 BTN_PAD 免字卡貼鈕（user 2026-10-03）。
  const BTN_PAD = 24;
  const chromeZones = logoRect ? [logoRect] : [];
  if (desk) {
    const btns = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('#mode-btn, #menu-btn')])
      .map(el => el.getBoundingClientRect()).filter(r => r.width > 0);
    chromeZones.push({
      left: Math.min(W - 180, ...btns.map(r => r.left)) - BTN_PAD,
      top: Math.min(hg.btnTop, ...btns.map(r => r.top)) - BTN_PAD,
      right: Math.max(W - 60, ...btns.map(r => r.right)) + BTN_PAD,
      bottom: Math.max(hg.btnBottom, ...btns.map(r => r.bottom)) + BTN_PAD,
    });
  } else {
    // 手機 mode＋menu 鈕：44＋sm＋44 貼右 side、跟 logo 同中線（header.html），外推 sm
    chromeZones.push({ left: W - tp.side - 44 * 2 - 16 - 16, top: 0, right: W, bottom: tp.top + 22 + 16 });
  }
  // 右下 footer 鈕（11-04 起全站固定、蓋在字卡上）也是禁區，外推 sm（同鉛筆↔footer 鈕間距）；藏著（intro／no-footer 頁）＝量到 0 不列
  // footer 鈕上方的無障礙膠囊（真桌面，motion-pause.js）同樣是禁區；其餘版型 display:none＝量到 0 不列
  document.querySelectorAll('.footer-btn-mask, .a11y-cap-mask').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width > 0) chromeZones.push({ left: r.left - 16, top: r.top - 16, right: r.right + 16, bottom: r.bottom + 16 });
  });

  // 對特定 corner 嘗試放置；回傳最佳 (vx, vy, penalty)。不真的 apply。
  // logo／鈕 collision 硬規則：絕不接受，candidate 撞禁區就 skip；整輪 10 次都撞就 return penalty=Infinity
  // 強迫 placeTextWithFallback 試其他 corner（hero 4 個 chip 不能被左上大 logo 擋到）。
  function tryPlaceAtCorner(rect, corner) {
    const bbW = rect.width;
    const bbH = rect.height;
    const isLeft = (corner === 'tl' || corner === 'bl');
    const isTop = (corner === 'tl' || corner === 'tr');

    const xRange = Math.max(0, W - bbW - 2 * SIDE_MARGIN);
    const yRange = Math.max(0, H - bbH - TEXT_TOP_BOUND - BOTTOM_MARGIN);
    const maxVx = W - bbW - SIDE_MARGIN;
    const maxVy = H - bbH - BOTTOM_MARGIN;

    // 全撞禁區時的落點預設在所有禁區之下（桌面頂界 0，預設 0 會落在 logo 上）
    let bestVx = SIDE_MARGIN, bestVy = Math.max(TEXT_TOP_BOUND, ...chromeZones.map(z => z.bottom)), bestPenalty = Infinity;
    let anyLogoFree = false;
    for (let i = 0; i < 10; i++) {
      const jx = Math.random() * CORNER_JITTER_FRAC * xRange;
      const jy = Math.random() * CORNER_JITTER_FRAC * yRange;
      let vx = isLeft ? SIDE_MARGIN + jx : maxVx - jx;
      let vy = isTop ? TEXT_TOP_BOUND + jy : maxVy - jy;
      // 上方 corner 撞 logo／鈕 → 讓開：往下到禁區底；桌面一半機率改往內側讓（logo 右／鈕左的頂帶也用得到）
      const hit = isTop && chromeZones.find(z => rectsOverlap(z, { left: vx, top: vy, right: vx + bbW, bottom: vy + bbH }, 0));
      if (hit) {
        if (Math.random() < 0.5) vx = Math.max(SIDE_MARGIN, Math.min(maxVx, isLeft ? hit.right + jx : hit.left - bbW - jx));
        else vy = Math.min(maxVy, hit.bottom + jy);
      }

      const candidate = { left: vx, top: vy, right: vx + bbW, bottom: vy + bbH };
      if (chromeZones.some(z => rectsOverlap(z, candidate, 0))) continue;  // 硬規則：跳過所有撞禁區的 candidate
      anyLogoFree = true;
      const collidesText = placedTextRects.some(r => rectsOverlap(r, candidate, TEXT_COLLISION_PAD));
      if (!collidesText) { return { vx, vy, penalty: 0, corner }; }

      // 連 pad 一起算：只算真重疊的話「貼在一起」＝0 分被收下（user 2026-11-05 字卡貼成一疊），掃描保底就不會跑
      const penalty = placedTextRects.reduce((s, r) => s + overlapArea({ left: r.left - TEXT_COLLISION_PAD, top: r.top - TEXT_COLLISION_PAD,
        right: r.right + TEXT_COLLISION_PAD, bottom: r.bottom + TEXT_COLLISION_PAD }, candidate), 0);
      if (penalty < bestPenalty) { bestPenalty = penalty; bestVx = vx; bestVy = vy; }
    }
    // 整輪都撞 logo（極小 viewport / 巨大文字 bbox）→ Infinity，逼 fallback 換 corner
    if (!anyLogoFree) return { vx: bestVx, vy: bestVy, penalty: Infinity, corner };
    return { vx: bestVx, vy: bestVy, penalty: bestPenalty, corner };
  }

  function scanFreeSpot(bbW, bbH, nearX, nearY) {
    const maxVy = H - bbH - BOTTOM_MARGIN;
    let found = null, bestD = Infinity;
    for (let vy = TEXT_TOP_BOUND; vy <= maxVy; vy += 8) {
      for (let vx = SIDE_MARGIN; vx <= W - bbW - SIDE_MARGIN; vx += 8) {
        const c = { left: vx, top: vy, right: vx + bbW, bottom: vy + bbH };
        if (chromeZones.some(z => rectsOverlap(z, c, 0)) || placedTextRects.some(r => rectsOverlap(r, c, TEXT_COLLISION_PAD))) continue;
        const d = (vx - nearX) ** 2 + (vy - nearY) ** 2;
        if (d < bestD) { bestD = d; found = { vx, vy }; }
      }
    }
    return found;
  }

  // 試偏好 corner，失敗（仍有 overlap）則 fall back 試其他 corner，取 penalty 最低者
  // 順序：preferred → 未使用 corners（隨機洗牌） → 已使用 corners（隨機洗牌）
  // 已使用 corner 排最後 = 避免兩個文字「擠在同一 corner」（這就是原本「字被白卡蓋住」的成因）
  // 回傳該文字的 penalty（0 = 完全無重疊）
  function placeTextWithFallback(el, preferredCorner) {
    const rect = /** @type {HTMLElement} */ (el).getBoundingClientRect();
    const bbW = rect.width;
    const bbH = rect.height;

    const remaining = ['tl', 'tr', 'bl', 'br'].filter(c => c !== preferredCorner);
    const unusedRemaining = remaining.filter(c => !usedCorners.includes(c));
    const usedRemaining = remaining.filter(c => usedCorners.includes(c));
    const tryOrder = [preferredCorner, ...SCCDHelpers.shuffle(unusedRemaining), ...SCCDHelpers.shuffle(usedRemaining)];
    let best = null;
    for (const c of tryOrder) {
      const result = tryPlaceAtCorner(rect, c);
      if (!best || result.penalty < best.penalty) best = result;
      if (result.penalty === 0) break;  // 找到完全無重疊 → 收工
    }
    // 四角抖動都撞（矮橫向空間緊，舊版就接受最小重疊＝壓字）→ 全區每 8px 掃一遍，取離原落點最近的空位
    //（user 2026-11-05「字卡不能有機會疊在一起」）；真的沒空位才留給外層整輪重派
    if (best.penalty > 0) {
      const spot = scanFreeSpot(bbW, bbH, best.vx, best.vy);
      if (spot) best = { ...best, ...spot, penalty: 0 };
    }

    /** @type {HTMLElement} */ (el).style.left = `${(best.vx - rect.left).toFixed(1)}px`;
    /** @type {HTMLElement} */ (el).style.top = `${(best.vy - rect.top).toFixed(1)}px`;
    placedTextRects.push({ left: best.vx, top: best.vy, right: best.vx + bbW, bottom: best.vy + bbH });
    usedCorners.push(best.corner);
    return best.penalty;
  }

  // 整輪 placement = 重派 max-width + shuffle corners + 按 textItems 順序 place
  // 整輪重試：避免 corner shuffle 順序在 cramped viewport 下卡進「兩個寬段都剩同邊 corner」死局
  // 重要：snapshot 必須同時抓 max-width，因為位置是配那組 width 算的；
  //       若只 restore 位置但段落寬度是最後一輪的（不同尺寸）→ 重新引入重疊或溢出
  const paragraphs = ['hero-text-en', 'hero-text-cn']
    .map(cls => /** @type {HTMLElement|null} */ (grid.querySelector(`.${cls}`)))
    .filter(Boolean);
  function runPlacementPass() {
    placedTextRects.length = 0;
    usedCorners.length = 0;
    // Reset 每個 text item 回 top:0 left:0 — placeTextWithFallback 內部用 `vy - rect.top` 算 new style.top，
    // 假設 rect.top == gridRect.top（element 在 top:0 時）。前一輪設的 style.top 會讓 rect.top 偏移，
    // 12 attempts 累積飄移 → 最終 restore best 時 element 跑到 viewport 上方被切（chip 飛到 header 上面）
    textItems.forEach(el => {
      /** @type {HTMLElement} */ (el).style.left = '0px';
      /** @type {HTMLElement} */ (el).style.top = '0px';
    });
    randomizeParagraphWidths();
    void /** @type {HTMLElement} */ (grid).offsetHeight;  // 強制 reflow，下面 getBoundingClientRect 拿到新寬度
    const corners = SCCDHelpers.shuffle(['tl', 'tr', 'bl', 'br']);
    let totalPenalty = 0;
    // 非桌面先擺大的（空間緊時大卡最難找位子；桌面維持原順序）
    const area = (/** @type {Element} */ el) => { const r = el.getBoundingClientRect(); return r.width * r.height; };
    const order = desk ? textItems : [...textItems].sort((a, b) => area(b) - area(a));
    order.forEach((el, i) => { totalPenalty += placeTextWithFallback(el, corners[i]); });
    const positions = textItems.map(el => ({
      el,
      left: /** @type {HTMLElement} */ (el).style.left,
      top: /** @type {HTMLElement} */ (el).style.top,
    }));
    const paragraphWidths = paragraphs.map(p => p.style.maxWidth);
    return { totalPenalty, positions, paragraphWidths, usedCornersSnapshot: [...usedCorners] };
  }

  // 整輪重派：桌面 6 輪就夠；矮橫向空間緊、貪婪擺放常卡死（667×375 實測 6 輪仍 ~18% 壓字）→ 30 輪（掃描很便宜、多半前幾輪就成）。
  // cache hit 後是 O(1)，build cost 只在第一次 + idle 後台補滿時付。
  const MAX_LAYOUT_ATTEMPTS = desk ? 6 : 30;
  let bestResult = /** @type {ReturnType<typeof runPlacementPass>} */ (/** @type {any} */ (null));   // runAttempts 至少跑一輪＝必有值
  const runAttempts = () => {
    for (let attempt = 0; attempt < MAX_LAYOUT_ATTEMPTS; attempt++) {
      const result = runPlacementPass();
      if (!bestResult || result.totalPenalty < bestResult.totalPenalty) bestResult = result;
      if (result.totalPenalty === 0) break;  // 完美無重疊 → 收工
    }
  };
  runAttempts();
  // 還是撞（568×320 這類極小橫向）→ 段落改窄再排一輪：高被 landscape.css max-height 封頂（多的字卡內捲），窄只會更好擺
  if (bestResult.totalPenalty > 0 && isShort) {
    TEXT_MIN_W_PX = 200;
    TEXT_MAX_W_PX = 280;
    runAttempts();
    // 最後一輪：卡間距 20 → 8（仍不重疊、只是靠近）
    if (bestResult.totalPenalty > 0) { TEXT_COLLISION_PAD = 8; runAttempts(); }
  }
  // 套用最佳結果（widths + positions 必須一起 restore，否則 size/pos 配不上重新引入重疊）
  bestResult.paragraphWidths.forEach((w, i) => { paragraphs[i].style.maxWidth = w; });
  bestResult.positions.forEach(s => {
    /** @type {HTMLElement} */ (s.el).style.left = s.left;
    /** @type {HTMLElement} */ (s.el).style.top = s.top;
  });
  // Banner 用最佳 snapshot 的 usedCorners 找未占用角
  usedCorners.length = 0;
  bestResult.usedCornersSnapshot.forEach(c => usedCorners.push(c));

  // Banner：偏向「未被文字佔用」的第 4 個 corner，確保所有 corner 都有內容、無完全空白角
  if (banner) {
    // 可用區＝bannerPad 內整塊（可疊到 logo 下方，user 2026-10-03）；寬＝該區最大（量 1000px 旋轉後
    // bbox 等比換算）×0.9–1 隨機。矮橫向／iPad 同算法（11-05 起，原本吃 CSS 寬＝比桌面小一截）
    const bp = bannerPad();
    const region = { left: bp.side, top: bp.top, right: W - bp.side, bottom: H - bp.bottom };
    setBannerAspect(banner);
    banner.style.width = '1000px';
    const r0 = banner.getBoundingClientRect();
    const fit = Math.min((region.right - region.left) / r0.width, (region.bottom - region.top) / r0.height);
    banner.style.width = `${Math.floor(1000 * fit * (0.9 + Math.random() * 0.1))}px`;
    const rect = banner.getBoundingClientRect();
    const bbW = rect.width;
    const bbH = rect.height;

    const minVx = region.left;
    const maxVx = Math.max(minVx + 1, region.right - bbW);
    const minVy = region.top;
    const maxVy = Math.max(minVy + 1, region.bottom - bbH);

    // 文字可能因 fallback 換 corner → 用 usedCorners 找實際沒被佔的；4 corners 都被佔則 random 挑一個
    const fallbackCorners = ['tl', 'tr', 'bl', 'br'];
    const unusedCorner = fallbackCorners.find(c => !usedCorners.includes(c))
      || fallbackCorners[Math.floor(Math.random() * 4)];
    const biasLeft = (unusedCorner === 'tl' || unusedCorner === 'bl');
    const biasTop = (unusedCorner === 'tl' || unusedCorner === 'tr');
    // tx ∈ [0.65, 1.0]：強偏向 unused corner（不到 1.0 是留小隨機感）
    const tx = 0.65 + Math.random() * 0.35;
    const ty = 0.65 + Math.random() * 0.35;
    const vx = biasLeft ? minVx + (1 - tx) * (maxVx - minVx) : minVx + tx * (maxVx - minVx);
    const vy = biasTop ? minVy + (1 - ty) * (maxVy - minVy) : minVy + ty * (maxVy - minVy);

    banner.style.left = `${(vx - rect.left).toFixed(1)}px`;
    banner.style.top = `${(vy - rect.top).toFixed(1)}px`;
  }

  // 收齊 .hero-text-en / .hero-text-cn chip 寬度 = 實際 wrap 後最長行 + padding。
  // 根因：max-width 是 wrap 上限，不是 chip 視覺寬；最長行通常比 max-width 短，
  // bg 跟著 <p> 寬度延伸 → 右側看起來比左 padding 大。用 Range API 量 wrapped lines 取最長一行寫回 width
  // 收緊。位置已派完（基於原 max-width bbox），縮 width 只會讓 bbox 變小，不會引入重疊。
  tightenParagraphWidths(grid);
  clampHeroItemsIntoSection(grid);  // 結構保證：live build（含 pool build）算到界外時入池前矯正（見函式註解）
}

// Cache build 用：跑 placement + banner，回傳 snapshot（不收緊 wrap width — 那是套 cache 時當下 DOM 才算）
// 副作用：DOM 留下這次 inline left/top/maxWidth/transform；caller 第一次用可直接 commit 不另外 apply
function runPlacementAndBannerForCache(grid) {
  randomizeHeroLayout();  // 跑完整 placement，DOM 已更新

  // 從 DOM 收 snapshot — 不存 raw rect，存 style inline 值，applyLayoutSnapshot 直接寫回
  const textPositions = ['hero-title', 'hero-title-cn', 'hero-text-en', 'hero-text-cn'].map(cls => {
    const wrapper = grid.querySelector(`.${cls}-wrapper`) || grid.querySelector(`.${cls}`);
    return wrapper ? { left: wrapper.style.left, top: wrapper.style.top } : null;
  });
  const paragraphWidths = ['hero-text-en', 'hero-text-cn'].map(cls => {
    const p = grid.querySelector(`.${cls}`);
    return p ? p.style.maxWidth : '';
  });
  // 也存 tighten 後的「實際 px 寬」（randomizeHeroLayout 結尾已 tighten 過）→ applyLayoutSnapshot 直接寫回、
  // 不再 live re-tighten：re-tighten 在別組殘留的 width/maxWidth 下會量到不同值 → chip 寬度進場後「跳一下」
  // （user 2026-06-07，實測 618↔482/632）。同 session 字型/viewport 不變（resize 會清 pool）→ 存 px 寬安全。
  const paragraphTightWidths = ['hero-text-en', 'hero-text-cn'].map(cls => {
    const p = grid.querySelector(`.${cls}`);
    return p ? p.style.width : '';
  });
  const banner = grid.querySelector('.hero-banner');
  const bannerSnap = banner ? {
    left: banner.style.left,
    top: banner.style.top,
    transform: banner.style.transform,
    width: banner.style.width,
  } : null;

  // textSig：stored tighten 寬的有效前提＝文字沒被資料源換掉（applyLayoutSnapshot 檢查用）
  return { textPositions, paragraphWidths, paragraphTightWidths, banner: bannerSnap, textSig: paragraphSig(grid) };
}

// 4 個 text wrapper 兩兩是否互疊（超過容忍量）——只查 text-vs-text（text 疊 banner 是刻意設計）。
// 結構保證的另一半：clampHeroItemsIntoSection 保「界內」、這裡保「不互疊壓字」。同源 bug＝壞 snapshot 被
// layoutPool 快取到 session 結束（見 project_hero_entrance_watchdog_and_clamp）；clamp 只夾邊界不解重疊，
// 故 overlap 版本會每次 SPA 進場重播（user 2026-07-14：index→課程 hero 文字堆疊，refresh 才好）。
// PAD 負值＝容忍 rotation 投影造成的微量 bbox 重疊，只抓真正壓到字的。
function heroChipsOverlap(grid) {
  const rects = ['hero-title', 'hero-title-cn', 'hero-text-en', 'hero-text-cn']
    .map(cls => grid.querySelector(`.${cls}-wrapper`) || grid.querySelector(`.${cls}`))
    .filter(Boolean)
    .map(el => el.getBoundingClientRect())
    .filter(r => r.width > 0 && r.height > 0);
  const PAD = -8;
  for (let i = 0; i < rects.length; i++) {
    for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i], b = rects[j];
      if (!(a.right + PAD < b.left || b.right + PAD < a.left ||
            a.bottom + PAD < b.top || b.bottom + PAD < a.top)) return true;
    }
  }
  return false;
}

// Pool 主入口：cache hit 直接套用，miss 則 build 1 組立即用 + 後台補滿剩餘
function applyOrBuildLayout(grid) {
  const key = getPoolKey(grid);
  let pool = layoutPool.get(key);
  if (pool && pool.length > 0) {
    const idx = Math.floor(Math.random() * pool.length);
    applyLayoutSnapshot(grid, pool[idx]);
    // 結構保證：cached snapshot 若在當前環境算成互疊（同源 bug），丟棄該組並改跑一次 live 排版
    //（randomizeHeroLayout 是 best-of-6 無重疊引擎）。寧付一次 live 成本也不顯示壓字版面。
    if (heroChipsOverlap(grid)) {
      pool.splice(idx, 1);
      randomizeHeroLayout();
    }
    return;
  }

  // Cache miss：build 1 組立刻用，後台補滿
  pool = [];
  layoutPool.set(key, pool);
  const first = runPlacementAndBannerForCache(grid);
  pool.push(first);
  tightenParagraphWidths(grid);  // 第一組已 commit 到 DOM，補上 wrap-width 收緊（與 cached path 對齊）
  // 首次 live 建構就壓字（RNG 少數落點）：再擲一次覆蓋 pool[0]，不讓壞的第一組被後台當基準 restore
  if (heroChipsOverlap(grid)) {
    pool[0] = runPlacementAndBannerForCache(grid);
    tightenParagraphWidths(grid);
  }

  // 後台補滿剩餘 POOL_SIZE-1 組：每組 build 都會動到 DOM inline style，但 runPlacementAndBannerForCache 自己會
  // reset textItems 回 (0,0) 再算，所以後續 build 不會被前一組殘留干擾；不過視覺上 DOM 已是第一組
  // 的 layout（user 看到的），這裡 build 完不要 commit 回 DOM 否則畫面跳。做法：build 完馬上 restore
  // 回第一組 snapshot（cheap，純寫 inline style）
  let nextIndex = 1;
  function buildNext(deadline) {
    while (nextIndex < POOL_SIZE && (!deadline || deadline.timeRemaining() > 2)) {
      const snap = runPlacementAndBannerForCache(grid);
      pool.push(snap);
      nextIndex++;
    }
    // 不管中斷與否，restore DOM 回視覺中那組（第一組）
    applyLayoutSnapshot(grid, pool[0]);
    if (nextIndex < POOL_SIZE) {
      scheduleBuild(buildNext);
    }
  }
  scheduleBuild(buildNext);
}

function scheduleBuild(fn) {
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(fn, { timeout: 1000 });
  } else {
    setTimeout(() => fn({ timeRemaining: () => 50 }), 16);
  }
}

// Resize 失效：清整個 cache（user 拉視窗後新 viewport 第一次跑就 rebuild；同尺寸再 visit 再 cache）
// throttle 200ms 避免 resize 中持續清；listener 全域只註冊一次（module load 時）
let _resizeTimer = null;
window.addEventListener('resize', () => {
  if (_resizeTimer) clearTimeout(_resizeTimer);
  _resizeTimer = setTimeout(() => { layoutPool.clear(); }, 200);
});

/**
 * Hero 退場動畫：text 4 方向隨機 slide-out + banner img 4 方向遮罩內滑出。
 * 與 page-specific exit handler 並行（page-exit.js 用 Promise.all）。
 */
// 從「當下狀態」把 hero chips（+ banner）收場：desktop playHeroExit 與 mobile 退場共用。
// - chip 用 tl.to（非 fromTo {xPercent:0,yPercent:0}）：進場完成時 clearProps→computed 0,0＝等同舊行為；
//   進場中時 overwrite 殺掉進場、從半開位置順順滑出，不會先跳回 0,0「整張閃一下」再走
//   （user 2026-06-21；對齊 faculty exitFacultyCards 的「從當下倒帶」邏輯）。
// - 未開始進場的 chip（快速切頁還沒輪到，dataset.heroRevealStarted 未設）：kill 排隊 tween + 維持隱藏、
//   不納入退場序列，避免 tl.to 從畫面外起點掃過可見區再離開。
// - banner：img 在容器遮罩內滑出（transform 無 clip-path「clearProps 後 computed=none 補不動」問題，
//   進場完成/進場中都直接 tl.to 從當下倒帶）。還沒輪到進場（img 仍在 ±110 藏定位）→ kill 排隊 tween
//   維持隱藏，避免 hidden→hidden 對角補間中途掃過可見區；判準讀 gsap state 非 flag（watchdog 救援也涵蓋）。
function exitHeroChips(tl, chips, banner) {
  let i = 0;
  chips.forEach(el => {
    if (!(/** @type {HTMLElement} */ (el).dataset.heroRevealStarted)) { gsap.killTweensOf(el); return; }
    const to = offsetFor(randomRevealDir());
    tl.to(el, { xPercent: to.xPercent, yPercent: to.yPercent, duration: DUR.medium, ease: EASE.exit, overwrite: true }, (i++) * 0.06);
  });
  if (banner) {
    const bImg = /** @type {HTMLElement|null} */ (banner.querySelector('img'));
    if (bImg) {
      const bx = Number(gsap.getProperty(bImg, 'xPercent')) || 0;
      const by = Number(gsap.getProperty(bImg, 'yPercent')) || 0;
      if (Math.abs(bx) >= 105 || Math.abs(by) >= 105) {
        gsap.killTweensOf(bImg);
      } else {
        tl.to(bImg, { ...revealHidden(), duration: DUR.medium, ease: EASE.exit, overwrite: true }, 0);
      }
    }
  }
}

async function playHeroExit() {
  _heroExiting = true;   // 退場旗標：banner 延後揭露在退場窗口才 resolve 時不准再滑入
  if (typeof gsap === 'undefined') return;

  const texts = Array.from(document.querySelectorAll(
    '.hero-title, .hero-title-cn, .hero-text-en, .hero-text-cn, .coming-soon-title, .coming-soon-title-cn'
  )).filter(el => /** @type {HTMLElement} */ (el).offsetParent !== null);
  const banner = /** @type {HTMLElement | null} */ (document.querySelector('.hero-banner'));
  // 系名 hero（about 頁）：進場是 [data-hero-logo] 的四向 clip-reveal，退場隨機一向滑出遮罩
  const heroLogos = Array.from(document.querySelectorAll('[data-hero-logo]'));

  if (texts.length === 0 && !banner && heroLogos.length === 0) return;

  const EXIT_DURATION = 0.5;

  return new Promise(resolve => {
    const tl = gsap.timeline({ onComplete: resolve });

    // chips（hero-title/-cn/-text-en/-cn）+ banner：從當下狀態收場，mid-entrance 不跳回全開（見 exitHeroChips）
    exitHeroChips(tl, texts, banner);

    // 系名 hero（about）：從當下位置（進場中也行）滑出 wrapper 遮罩
    heroLogos.forEach(el => tl.to(el, { ...revealHidden(), duration: EXIT_DURATION, ease: EASE.exit, overwrite: true }, 0));
  });
}

// Coming Soon 佔位屏標題（activities/admission，hero 下一屏）：hero chip 同款 4 方向 clip 滑入，
// 捲進視窗才播（trigger 用 wrapper——el 自帶 ±100% 位移，gBCR 含 transform 會偏）。
// 桌面由 buildHeroTimeline 呼叫；手機 hero-mobile 分支 early return 不進 buildHeroTimeline → 該分支自行呼叫
//（2026-09-15 修：v7 只接桌面、手機標題永久 visibility:hidden）。
// 退場由 playHeroExit 一併收（texts selector 已含 .coming-soon-title*；未進場的走 heroRevealStarted 守衛維持隱藏）
function setupComingSoonReveal() {
  const comingChips = /** @type {HTMLElement[]} */ (Array.from(
    document.querySelectorAll('.coming-soon-title, .coming-soon-title-cn')));
  if (comingChips.length === 0 || typeof ScrollTrigger === 'undefined') return;
  const comingTriggers = comingChips.map((el, i) => {
    gsap.set(el, { ...offsetFor(randomRevealDir()), visibility: 'visible' });
    return ScrollTrigger.create({
      trigger: el.parentElement,
      start: 'top 85%',
      once: true,
      onEnter: () => {
        gsap.to(el, {
          xPercent: 0,
          yPercent: 0,
          duration: revealDur(el),
          ease: EASE.enter,
          delay: i * 0.1,
          clearProps: 'transform',
          onStart: () => { el.dataset.heroRevealStarted = '1'; },
        });
      },
    });
  });
  registerPageCleanup(() => comingTriggers.forEach(t => t && t.kill()));
}

// Hero 進場動畫完成信號：SPA 換頁時 deep-link 邏輯（如 courses ?item= scroll + slide-in）
// 必須等 hero 動畫跑完才能 scroll，否則使用者看到動畫被向下捲走。
// - `_heroDone` flag：給「監聽器晚於 dispatch 註冊」的呼叫端做 fast-path return
// - `hero:animation-done` event on document：給「監聽器先於 dispatch 註冊」的常見路徑
// - SPA 每次 initHeroAnimation 重置 flag（每頁都會跑一次新的 hero）
let _heroDone = false;

function signalHeroDone() {
  _heroDone = true;
  document.dispatchEvent(new Event('hero:animation-done'));
}

// SPA 換頁「最開始」由 router 同步呼叫，把上一頁殘留的 _heroDone 清掉。
// Why：deep-link 消費者（courses/activities initXxxSectionSwitch 的 waitForHeroAnimDone()）在 initPageModules
//   同步流程中跑。正常 header 已就緒時 initHeroAnimation() 先跑、已 reset；但 header 尚未注入時 initHeroAnimation
//   被 defer 到 header:ready event → 消費者搶先讀到「上一頁殘留的 _heroDone=true」→ 立刻 resolve → 沒等 hero 就
//   scroll/slide-in（user 2026-06-28 報 bug 1/4：hero 沒出文字就往下/slide）。在 nav 起始同步清＝消費者一定讀到 false、
//   改去等 hero:animation-done。initHeroAnimation 內仍保留自己的 reset（雙保險）。
export function resetHeroDone() { _heroDone = false; }

/**
 * 等到 hero 進場動畫完成。已完成則立刻 resolve；否則監聽 hero:animation-done event；maxWaitMs 純兜底
 * （hero 結構不存在 / event 永不 fire 時 caller 不卡死）。
 * user 2026-06-28：deep-link 要等 hero「跑完」才往下捲。之前封頂 0.9s 會在「內容半開」時就捲（bg reveal 1.0s /
 *   主標題 ~1.05s / 副標 ~1.7s 都還沒收完）＝「hero 內容沒出來就 scroll」「hero 還沒跑完就往下」（issue 1/2）→ 改回
 *   等真正 done（三頁 hero 2 群 ~1.7s）。⚠️別再降成固定 cap 當「太快」修——那是 cut 在內容出現前。
 *   （「卡在 hero 太久」多半是 Directus 資料未就緒、navigateToItem 等資料，非 hero 動畫本身；資料在 hero 播放期間
 *    並行載入、navigateToItem 內輪詢兜底。）
 * fallback 2500→4000（user 2026-06-28 bug 1）：hero build 被 defer（rAF + fonts.ready/400ms）+ deep-link 並行
 *   render 卡片（curriculum grid）會延後 GSAP tick → hero 實際播完的 wall-clock 偶爾逼近/超過 2500 → 兜底搶先 fire＝
 *   「hero 還沒跑完就 scroll」（有機率）。signalHeroDone 正常 ~1.7s 就 fire、根本到不了兜底；拉高純粹給慢機/慢字型
 *   留 margin，不影響正常路徑（非「等更久」而是「別誤判太早」）。⚠️真卡住才會等到 4000，那是 hero 結構壞掉的 last resort。
 * @param {number} [maxWaitMs=4000]
 */
export function waitForHeroAnimDone(maxWaitMs = 4000) {
  if (_heroDone) return Promise.resolve();
  return new Promise(resolve => {
    let done = false;
    const fire = () => {
      if (done) return;
      done = true;
      document.removeEventListener('hero:animation-done', fire);
      resolve();
    };
    document.addEventListener('hero:animation-done', fire);
    setTimeout(fire, maxWaitMs);
  });
}

// ── 手機共用 hero（.hero-mobile，faculty/courses/activities/admission/curriculum）進退場 ──
// 比照桌面 buildHeroTimeline 的節奏做手機鏡像（user 2026-06-12「手機 hero 也要有動畫，跟桌面一樣」）：
//   - bg 圖 img 在 .hero-mobile-bg 遮罩內隨機 4 方向滑入（= 桌面 .hero-banner，DUR.reveal）
//   - 4 chip 各包 overflow:hidden mask wrapper、隨機 4 方向滑入；照 DOM 順序（固定 TTDD）
//     stagger 0.15 / duration 0.9
//   - onComplete 發 signalHeroDone → deep-link 等的是「看得見的動畫」而非隱藏的桌面 timeline
//   - 退場：chip 隨機方向滑出 + bg clip 收合（同桌面 playHeroExit 0.5s / stagger 0.06）
// 同構參考：degree-show-data-loader.js setupHeroMobileEntrance（該頁 hero 由 async data 填字、
// 不走 initPageModules 共用 init，自帶一份；含 rotation var 轉移與 paused+double-rAF 的踩坑紀錄）。
function playMobileHeroEntrance() {
  const mobile = /** @type {HTMLElement} */ (document.querySelector('.hero-mobile'));
  const bg = /** @type {HTMLElement | null} */ (mobile.querySelector('.hero-mobile-bg'));
  // DOM 順序收 chip（固定 TTDD，title 在頂）：進場照版面順序跑
  const chips = /** @type {HTMLElement[]} */ (Array.from(mobile.querySelectorAll(
    '.hero-mobile-title, .hero-mobile-title-cn, .hero-mobile-text-en, .hero-mobile-text-cn'
  )));
  if (!bg && chips.length === 0) { signalHeroDone(); return; }

  // 減少動態：bg / chip 已由 hero-mobile-sync 設 visibility:visible 且在自然位置（無 offset）＝終態，
  // 不 wrap、不跑滑入 tween，直接 signal 完成（CSS .hero-mobile-text > * 的 rotation 對 chip 直接生效）。
  if (prefersReducedMotion()) { signalHeroDone(); return; }

  // CSS `.hero-mobile-text > *` 對「直接子元素」套 rotate(--hero-mobile-rot) + fit-content：
  // chip 包進 mask wrapper 後不再是直接子 → 把旋轉 var 與 margin 轉移到 wrapper
  // （旋轉跟著 mask 走、chip 在 rotated mask 內滑動，同桌面 wrapper rotate + child slide 結構）
  chips.forEach(chip => {
    const wrapper = document.createElement('div');
    wrapper.style.overflow = 'hidden';
    const rot = chip.style.getPropertyValue('--hero-mobile-rot');
    if (rot) {
      wrapper.style.setProperty('--hero-mobile-rot', rot);
      chip.style.removeProperty('--hero-mobile-rot');
    }
    const mt = getComputedStyle(chip).marginTop;
    if (mt && mt !== '0px') {
      wrapper.style.marginTop = mt;
      chip.style.marginTop = '0';
    }
    // 隨機水平落點（hero-mobile-sync 設 inline align-self）：wrap 後 wrapper 才是 flex child，跟著轉移
    if (chip.style.alignSelf) {
      wrapper.style.alignSelf = chip.style.alignSelf;
      chip.style.removeProperty('align-self');
    }
    chip.parentNode.insertBefore(wrapper, chip);
    wrapper.appendChild(chip);
  });

  // 初始藏起要在同一個 task 內同步 set（hero-mobile-sync 剛把 visibility 打開、瀏覽器還沒 paint → 不閃）
  const tl = gsap.timeline({ paused: true, defaults: { ease: EASE.enter }, onComplete: signalHeroDone });
  const bgImg = /** @type {HTMLElement|null} */ (bg ? bg.querySelector('img') : null);
  if (bgImg) {
    gsap.set(bgImg, revealHidden());
    // data-hero-wait＝以後台為主：不排滑入，等 hero-source revealHeroBannerImg（同桌面 banner gate）
    if (!(/** @type {any} */ (bgImg).dataset?.heroWait)) {
      tl.to(bgImg, { xPercent: 0, yPercent: 0, duration: revealDur(bgImg), clearProps: 'transform' }, 0);
    }
  }
  const ENTER_STAGGER = 0.15;
  chips.forEach((chip, i) => {
    gsap.set(chip, offsetFor(randomRevealDir()));
    tl.to(chip, { xPercent: 0, yPercent: 0, duration: revealDur(chip), clearProps: 'transform',
      onStart: () => { /** @type {HTMLElement} */ (chip).dataset.heroRevealStarted = '1'; } }, i * ENTER_STAGGER);
  });
  // paused + double-rAF 才 play：init 後同 task 的其餘頁面 init / 重排可能把首 paint 拖到 tween 中段，
  // GSAP 時間制 → paint 出來時已跑一半＝「閃一下出來」（degree-show 2026-06-11 實測踩過）
  requestAnimationFrame(() => requestAnimationFrame(() => tl.play()));

  registerPageExit(() => {
    _heroExiting = true;   // 同桌面 playHeroExit：退場中不准 banner 延後揭露再滑入
    if (typeof gsap === 'undefined') return Promise.resolve();
    return new Promise(resolve => {
      const out = gsap.timeline({ onComplete: resolve });
      exitHeroChips(out, chips, bg);  // 從當下狀態收場，mid-entrance 不跳回全開（同 desktop playHeroExit）
    });
  });
}

// 每次 initHeroAnimation bump 一次；rAF 內檢查是否仍是當前 init（避免使用者快速連點時
// 上一頁的 rAF 在新頁 DOM 上跑出錯位 wrap）
let _heroInitSeq = 0;

// hero 退場中旗標（通則：退場動畫必立 exiting 旗標）：banner「以後台為主」的延後揭露（hero-source
// revealHeroBannerImg）若在退場窗口才 resolve，不准再滑入＝反殺退場。initHeroAnimation 重置。
let _heroExiting = false;

// Banner img「以後台為主」延後揭露（hero-source 2026-09-11）：loadHero 同步在 img 標 data-hero-wait →
// 進場 timeline（桌面 buildHeroTimeline／手機 initHeroMobile）只把 img gsap.set 到遮罩外、不排滑入 tween；
// hero-source 資料落定＋decode 完呼叫本函式播同款滑入。若 reveal 先於 timeline build（快取快、fonts 慢）＝
// 旗標已清，timeline 走原本路徑自己排 tween，此處 0→0 no-op 不衝突。
export function revealHeroBannerImg(img) {
  if (!img || !img.isConnected || _heroExiting) return;
  if (typeof gsap === 'undefined') { img.style.visibility = 'visible'; return; }
  gsap.to(img, { xPercent: 0, yPercent: 0, duration: revealDur(img), ease: EASE.enter, clearProps: 'transform', overwrite: true });
}

export function initHeroAnimation() {
  // SPA 每頁重置：上頁殘留 `_heroDone=true` 會讓本頁 deep-link 不等動畫直接 scroll
  _heroDone = false;
  _heroExiting = false;   // 新頁進場 → 解除退場旗標（banner 延後揭露恢復可播）
  const mySeq = ++_heroInitSeq;
  const isStale = () => mySeq !== _heroInitSeq;

  // Hero highlight：所有 [data-hero-hl] 套同一個隨機 accent 色 + 固定 padding
  // padding 用 rem 而非 em：h1（3xl/128px）用 em 會放大成 64px 過大色塊（2026-09-09 試過 em＝user 嫌「好大」，維持 rem 手動微調）
  // 跑在 gsap 早返回之前，確保無 gsap 也會套色
  const heroHls = document.querySelectorAll('[data-hero-hl]');
  if (heroHls.length > 0) {
    const color = SCCDHelpers.getRandomAccentColor();
    heroHls.forEach(el => {
      /** @type {HTMLElement} */ (el).style.background = color;   // padding 依字級走 CSS（hero.css [data-hero-hl] ＋ --card-pad-*）
    });
  }

  // Coming-soon 標題卡隨機散佈（user 2026-09-15：「位置每次都一樣」→ 仿 hero title 每次進頁抽新位置；
  // 三輪：連「誰在哪個角」也要隨機，不能固定 EN 左 ZH 右）。
  // placement engine 只認單一 .hero-rand-grid（v7 定案此區不掛第二個）→ 對角兩格（右上／左下）每次
  // 隨機分給兩語言，格內再 jitter 位置與角度（角度族跟格走：右上正角、左下負角）；對角分區天然不重疊。
  // CSS 的靜態定位只當 no-JS fallback——換格時被 CSS 定過的另一側要顯式寫 'auto' 蓋掉（top+bottom 同時
  // 生效會把 absolute 盒拉伸）。
  {
    const csCn = /** @type {HTMLElement|null} */ (document.querySelector('.coming-soon-title-cn-wrapper'));
    const csEn = /** @type {HTMLElement|null} */ (document.querySelector('.coming-soon-title-wrapper'));
    if (csCn || csEn) {
      const jitVw = (SCCDHelpers.isPortraitPhone()) ? 4 : 10;   // 直向手機標題寬、jitter 收小免推出畫面
      const rot = (min, max) => +(min + Math.random() * (max - min)).toFixed(2);
      const corners = [
        (/** @type {HTMLElement} */ el) => {   // 右上格
          el.style.bottom = 'auto'; el.style.left = 'auto';
          el.style.top = (8 + Math.random() * 16).toFixed(1) + 'vh';
          el.style.right = `calc(var(--container-padding) + ${(Math.random() * jitVw).toFixed(1)}vw)`;
          el.style.transform = `rotate(${rot(1, 3.5)}deg)`;
        },
        (/** @type {HTMLElement} */ el) => {   // 左下格
          el.style.top = 'auto'; el.style.right = 'auto';
          el.style.bottom = (12 + Math.random() * 16).toFixed(1) + 'vh';
          el.style.left = `calc(var(--container-padding) + ${(Math.random() * jitVw).toFixed(1)}vw)`;
          el.style.transform = `rotate(${-rot(1, 3.5)}deg)`;
        },
      ];
      if (Math.random() < 0.5) corners.reverse();   // 兩格隨機換手
      if (csCn) corners[0](csCn);
      if (csEn) corners[1](csEn);
    }
  }

  // hero-text-en / hero-text-cn 之間的 gap：兩個段落各自旋轉，bbox 高度會增加 = width × sin(angle)
  // 參考 history desc 的算法：gap = 兩 paragraph 的 rotation excursion 加總 + buffer
  // 動態算 because 寬度依 viewport 而變；只算一次，resize 不重算（避免 SPA listener 累積）
  // 注意：random 2×2 grid 版面（.hero-rand-grid）下 EN / CN 在不同 cell，rotation 由 section overflow 處理，不需 gap
  const heroTextEn = /** @type {HTMLElement|null} */ (document.querySelector('.hero-text-en'));
  const heroTextCn = /** @type {HTMLElement|null} */ (document.querySelector('.hero-text-cn'));
  const inRandGrid = !!document.querySelector('.hero-rand-grid');
  let heroGapPx = 0;
  if (heroTextEn && heroTextCn && !inRandGrid) {
    const isDesktop = !SCCDHelpers.isPortraitPhone();   // 隨機版（桌面＋矮橫向）
    const enRotDeg = isDesktop ? 3 : 1;
    const cnRotDeg = isDesktop ? 2 : 1;
    const w = heroTextEn.offsetWidth;
    const enExcursion = w * Math.sin(enRotDeg * Math.PI / 180);
    const cnExcursion = w * Math.sin(cnRotDeg * Math.PI / 180);
    const buffer = 12;
    heroGapPx = Math.ceil(enExcursion + cnExcursion + buffer);
  }

  if (typeof gsap === 'undefined') {
    if (heroTextEn && heroGapPx > 0) heroTextEn.style.marginBottom = `${heroGapPx}px`;
    document.querySelectorAll('.hero-title, .hero-title-cn, .hero-text-en, .hero-text-cn, .hero-banner, [data-hero-logo]')
      .forEach(el => { /** @type {HTMLElement} */ (el).style.visibility = 'visible'; });
    const gridNoGsap = document.querySelector('.hero-rand-grid');
    if (gridNoGsap) applyOrBuildLayout(gridNoGsap);
    signalHeroDone();
    return;
  }

  // 結構保證 watchdog：不管進場動畫哪個環節被 race/kill（timeline 沒 play、tween 被殺、build 被 abort），
  // 4s（> 最長正常進場 ~1.7s + 慢機 margin；= waitForHeroAnimDone 兜底）後任何 hero 元素都不准停留在
  // 「隱藏 / 進場偏移 / clip 收合」狀態——強制落定可見。正常流程下所有元素早已 clearProps 落定＝no-op。
  // gsap.isTweening 的元素跳過（進場延遲中或退場中，不干預）；display:none（桌面/手機互斥 DOM）跳過。
  setTimeout(() => {
    if (isStale()) return;
    const els = document.querySelectorAll(
      '.hero-title, .hero-title-cn, .hero-text-en, .hero-text-cn, .hero-banner, .hero-banner img,' +
      '.hero-mobile-title, .hero-mobile-title-cn, .hero-mobile-text-en, .hero-mobile-text-cn, .hero-mobile-bg, .hero-mobile-bg img, [data-hero-logo]'
    );
    const rescuedSigs = [];
    let rescued = 0;
    els.forEach(el => {
      const h = /** @type {HTMLElement} */ (el);
      // banner「以後台為主」等待中（弱網可 >4s；hero-source 自帶 fetch/decode timeout＋finally 保證必揭）
      // → 別被 watchdog 提前救成可見＝揭到靜態圖、之後又換圖
      if (h.dataset.heroWait) return;
      if (gsap.isTweening(h)) return;
      // offsetParent null＝自身或祖先 display:none（桌面/手機互斥 DOM 的另一份）——getComputedStyle
      // 對祖先 display:none 的子孫回傳的 display 不是 none，必須用 offsetParent 判「實際沒被 render」
      if (h.offsetParent === null) return;
      const cs = getComputedStyle(h);
      const stuckHidden = cs.visibility === 'hidden';
      const t = h.style.transform;
      const stuckOffset = !!t && t !== 'none' && /matrix|translate/.test(t);
      const clip = h.style.clipPath;
      const stuckClip = !!clip && clip !== 'none' && clip !== 'inset(0% 0% 0% 0%)';
      if (!stuckHidden && !stuckOffset && !stuckClip) return;
      gsap.set(h, { visibility: 'visible', clearProps: 'transform,clipPath' });
      h.dataset.heroRevealStarted = '1';  // 之後退場把它當一般 chip 收
      rescued++;
      // 簽章給日後 root-cause 用：hidden=visibility 卡住 / offset=進場位移殘留 / clip=clip-path 沒收完
      rescuedSigs.push(`${h.className.split(' ')[0] || h.tagName}[${[stuckHidden && 'hidden', stuckOffset && 'offset', stuckClip && 'clip'].filter(Boolean).join('+')}]`);
    });
    if (rescued > 0) {
      console.warn(`[hero] watchdog 落定 ${rescued} 個卡住的 hero 元素（進場動畫未正常完成）: ${rescuedSigs.join(', ')}`);
      if (!_heroDone) signalHeroDone();
    }
  }, 4000);

  // hero 文字元素：提前到手機分支之前宣告——轉向補 build（下方 gate 監聽）會呼叫 buildHeroTimeline
  //（function declaration 有 hoisting），它引用這四個 const；若留在手機 early-return 之後宣告，
  // 手機路徑從未執行到宣告 → 之後呼叫時 TDZ ReferenceError
  const title = document.querySelector('.hero-title');
  const titleCn = document.querySelector('.hero-title-cn');
  const textEn = document.querySelector('.hero-text-en');
  const textCn = document.querySelector('.hero-text-cn');

  // 手機共用 hero：桌面 timeline 動的是 .hero-rand-grid 內元素（手機 display:none，動了也看不見）
  // → 改跑 .hero-mobile-* 鏡像進退場（見 playMobileHeroEntrance），桌面整段不建構。
  // 2026-07-10 起 ≥768 寬矮橫向改回桌面隨機排版（randomizeHeroLayout 矮視窗常數組 + landscape.css desc
  // 限高內捲拆掉「390px 高必互疊」前提；user：圖同桌面等比縮、分佈同桌面）→ gate 只剩寬度；
  // <768 窄橫向（SE 等）2026-10-30 起也走隨機版（landscape.css 3) 翻回 .hero-rand-grid；原手機 stack 一屏放不下必被切）→ 只剩直向走這支。
  // 跨 gate 轉向由 orientation-reload 重載。
  if (SCCDHelpers.isPortraitPhone() && document.querySelector('.hero-mobile')) {
    playMobileHeroEntrance();
    setupComingSoonReveal();   // coming-soon 佔位屏：此分支不進 buildHeroTimeline，這裡補註冊
    return;
  }

  // --- 系名 hero（about 頁，中英兩塊）：四向 clip-reveal 進場，wrapper overflow:hidden 當遮罩 ---
  // 時長＝全站速度規則（motion.js revealDur）；revealHidden ±110 過衝防 dpr 1.5 字頂細線
  const heroLogos = gsap.utils.toArray('[data-hero-logo]');
  if (heroLogos.length) {
    if (prefersReducedMotion()) {
      gsap.set(heroLogos, { visibility: 'visible' });
    } else {
      heroLogos.forEach((el, i) => {
        const from = revealHidden();
        gsap.fromTo(el,
          { ...from, visibility: 'visible' },
          { xPercent: 0, yPercent: 0, duration: revealDur(/** @type {Element} */ (el), from), delay: 0.3 + i * 0.12, ease: EASE.enter, clearProps: 'transform' }
        );
      });
    }
  }

  // 註冊退場動畫（4 方向滑出 / banner clip 收合 / logo 沉出）—— 在此處註冊而非 buildHeroTimeline 內，
  // 因 logo-only 頁（about）會在下方 early return、進不到 buildHeroTimeline，否則 logo 退場不會註冊
  registerPageExit(playHeroExit);

  // （title/titleCn/textEn/textCn 已提前到手機分支前宣告，見上）

  if (!title && !titleCn && !textEn && !textCn) {
    // 沒任何 hero 文字（如僅 logo 頁），不會經過 timeline → 直接 signal 避免 caller 等到 timeout
    signalHeroDone();
    return;
  }

  // 把 heavy work（wrap + layout pool + gsap timeline build）延到下一幀
  // Why：router 剛 swap 完 main DOM，瀏覽器還沒 paint 新內容；若同步做 hero 動畫 build（含
  // applyOrBuildLayout 第一次的 placement 計算 + 大量 getBoundingClientRect），main thread 阻塞
  // 200-500ms 才 paint，user 視覺上「點連結 → 凍住 → 才看到動畫」。
  // 用 requestAnimationFrame：先讓瀏覽器 paint 新頁靜態樣子（即使 hero 元素 visibility:hidden 也 OK），
  // 下一幀再做 hero build → 視覺上「點連結 → 立刻換頁 → 16ms 後 hero 動畫進場」。
  requestAnimationFrame(() => {
    if (isStale()) return;
    // 量測前等字體載入：FACULTY 等寬標題在 fallback 字型下被低估寬度，placement 用該值定位後字型載入撐大 →
    //   chip 衝破 SIDE_MARGIN 邊界（user 2026-06-07 反映 hero chip 太靠/超出邊）。chip 在 build 前都 visibility:hidden，
    //   故等字體不會 FOUC、也不會 reposition jump。fonts 已 ready 同步 build 不延遲；timeout 兜底避免極端情況卡住。
    if (document.fonts && document.fonts.status !== 'loaded') {
      let built = false;
      const go = () => { if (built || isStale()) return; built = true; buildHeroTimeline(); };
      document.fonts.ready.then(go);
      setTimeout(go, 400);
    } else {
      buildHeroTimeline();
    }
  });

  function buildHeroTimeline() {
  const tl = gsap.timeline({
    defaults: { ease: EASE.enter },
    onComplete: signalHeroDone,
  });

  // 預先 wrap，避免動畫順序判斷影響 wrap 邏輯（wrapper 同時負責 rotate + clip overflow）
  if (title) wrapElement(title, 'hero-title-wrapper');
  if (titleCn) wrapElement(titleCn, 'hero-title-cn-wrapper');
  if (textEn) {
    wrapElement(textEn, 'hero-text-en-wrapper');
    // Tailwind class（mb-lg/mb-xl）的 mb 在 wrap 後會在 wrapper 內部，浪費高度且讓 wrapper 變高 → 顯式清掉
    /** @type {HTMLElement} */ (textEn).style.marginBottom = '0';
    if (heroGapPx > 0 && textEn.parentElement) {
      // 旋轉 excursion gap 改套到 wrapper 上（wrapper 才是 flow 中影響後續元素的元素）
      textEn.parentElement.style.marginBottom = `${heroGapPx}px`;
    }
  }
  if (textCn) wrapElement(textCn, 'hero-text-cn-wrapper');

  // wrap 完成後再算 layout：wrappers 是 grid 直系子元素，要在 wrap 後對 wrapper 派 grid styles
  // Pool-cache 版：cache hit O(1) 套用；miss 才 build（且只 build 1 組立即用，剩餘 idle 補滿）
  const grid = document.querySelector('.hero-rand-grid');
  if (grid) applyOrBuildLayout(grid);

  // Banner 圖 clip-reveal（4 方向 random，與 faculty card 圖片進場一致風格）：img 在 banner 遮罩內滑入。
  // data-hero-wait（hero-source「以後台為主」）＝不排滑入 tween、留在遮罩外（容器透明看不到），
  // 等 hero-source 落定 src 後 revealHeroBannerImg 播同款滑入。
  const heroBanner = /** @type {HTMLElement | null} */ (document.querySelector('.hero-banner'));
  if (heroBanner) {
    const heroBannerImg = /** @type {HTMLElement | null} */ (heroBanner.querySelector('img'));
    if (heroBannerImg) gsap.set(heroBannerImg, revealHidden());
    tl.set(heroBanner, { visibility: 'visible' }, 0);
    if (heroBannerImg && !heroBannerImg.dataset.heroWait) {
      tl.to(heroBannerImg, {
        xPercent: 0,
        yPercent: 0,
        duration: revealDur(heroBannerImg),
        ease: EASE.enter,
        clearProps: 'transform',
      }, 0);
    }
  }

  const titles = [title, titleCn].filter(Boolean);
  const subtitles = [textEn, textCn].filter(Boolean);
  // opt-in：[data-hero-title-last] 存在時 → subtitles 先進場，title 最後
  // 用於 hero 結構為「年份 → 英文 → 中文標題」這種底部為主標的版面（如 degree-show-detail）
  const titleLast = document.querySelector('[data-hero-title-last]') !== null;

  // 為什麼 visibility:visible 用 tl.set 對齊動畫起點而非 gsap.set 立即打開：
  // 若 init 時就 visibility:visible + 位移到 wrapper 外，sub-pixel rounding 會在 wrapper 邊緣露出 ~0.5px 細綫，
  // 動畫前等待視覺上看得到。把可見性切換對齊動畫起點 = 露邊立刻被滑入動作蓋掉，視覺乾淨。

  // 每個 text 元素獨立隨機挑方向，從 4 方向（top/bottom/left/right）任一滑入；
  // 時長＝全站速度規則（motion.js revealDur，user 2026-12-12；原固定 0.9）、組內 stagger 0.15
  const ENTER_STAGGER = 0.15;

  // 回傳下一組的起點＝這組裡最晚跑到 MOTION.CHAIN 的那一拍（全站接力規則；原「最後一個起跑＋0.5」）
  function addGroupTo(timeline, group, baseTime, stagger = ENTER_STAGGER) {
    let next = baseTime;
    group.forEach((el, i) => {
      const from = offsetFor(randomRevealDir());
      gsap.set(el, from);
      const at = baseTime + i * stagger;
      const duration = revealDur(el, from);
      next = Math.max(next, at + duration * MOTION.CHAIN);
      timeline.set(el, { visibility: 'visible' }, at);
      timeline.to(el, {
        xPercent: 0,
        yPercent: 0,
        duration,
        clearProps: 'transform',
        // 標記「已開始進場」：離頁退場 exitHeroChips 只收已開始的 chip，沒輪到的維持隱藏不掃過畫面
        onStart: () => { /** @type {HTMLElement} */ (el).dataset.heroRevealStarted = '1'; },
      }, at);
    });
    return next;
  }

  // 進場 group 序列：group 之間照 MOTION.CHAIN 接續、group 內 ENTER_STAGGER。
  // ① 顯式 [data-hero-enter="N"]（chip 自宣告組序，N 小先進、同 N 一組、組內 DOM 序）優先 —
  //    給 hero-* class 語意跟視覺意圖不符的頁用（degree-show-detail：年份=hero-text-en / 英標=hero-text-cn /
  //    中標=hero-title，class-based 分不出「年份先、英中標題一起」的意圖；user 2026-06-03）。
  // ② 無顯式宣告 → class-based fallback：titles vs subtitles + [data-hero-title-last] 決定誰先。
  const animatedChips = new Set([title, titleCn, textEn, textCn].filter(Boolean));
  const explicitEls = Array.from(document.querySelectorAll('[data-hero-enter]'))
    .filter(el => animatedChips.has(el));  // querySelectorAll = DOM 序 → 同組內自然 top-down
  let enterGroups;
  if (explicitEls.length > 0) {
    const byGroup = new Map();
    explicitEls.forEach(el => {
      const n = parseInt(/** @type {HTMLElement} */ (el).getAttribute('data-hero-enter') || '0', 10) || 0;
      if (!byGroup.has(n)) byGroup.set(n, []);
      byGroup.get(n).push(el);
    });
    enterGroups = [...byGroup.keys()].sort((a, b) => a - b).map(k => byGroup.get(k));
  } else {
    enterGroups = titleLast ? [subtitles, titles] : [titles, subtitles];
  }

  // 顯式分組：同 N 一組 = 一起進場（stagger 0、同 t）；class-based fallback 維持組內 0.15 stagger（faculty 等不變）
  const groupStagger = explicitEls.length > 0 ? 0 : ENTER_STAGGER;
  // 依序排程：每個非空 group 起跑 = addGroupTo 回傳的那一拍
  let groupStart = 0;
  enterGroups.forEach(group => {
    if (!group || group.length === 0) return;
    groupStart = addGroupTo(tl, group, groupStart, groupStagger);
  });

  // Coming Soon 佔位屏（activities/admission）：抽出共用（手機分支也要，見 setupComingSoonReveal）
  setupComingSoonReveal();

  // （playHeroExit 已在上層 init 早段註冊，含 logo-only 頁；此處不再重複註冊）

  // Hero 之後的 main section 蓋在 hero 上方，避免 hero 動畫殘影在 scroll 期間透出來
  if (typeof ScrollTrigger !== 'undefined') {
    const heroSection = title
      ? title.closest('section')
      : document.querySelector('section');
    const mainSection = heroSection ? heroSection.nextElementSibling : null;
    if (mainSection) {
      /** @type {HTMLElement} */ (mainSection).style.position = 'relative';
      /** @type {HTMLElement} */ (mainSection).style.zIndex = '1';
    }
  }

  // 減少動態：時間軸已建好（wrap / 版面 / z-index 都就緒），直接跳到終態而不播放滑入。
  // tl.progress(1) 預設 suppressEvents=false → onComplete(signalHeroDone) 仍 fire；
  // 各 tween 的 clearProps:'transform' 也照常清掉 entrance offset（無 flash，同步同一 tick）。
  if (prefersReducedMotion()) tl.progress(1);
  }  // end buildHeroTimeline
}
