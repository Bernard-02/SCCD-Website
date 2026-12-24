import { DUR, EASE, durFor } from '../ui/motion.js';
import { scrollWindowNoSnap, clampBelowFooter, lockSnapOff, unlockSnap } from '../ui/snap-scroll.js';
// 循環 import（activities-search 也 import 本檔）安全：只在點擊時呼叫、不在模組頂層用；且 main-modular 已靜態載入該檔＝不擴大模組圖
import { markProgrammaticScroll } from '../ui/activities-search.js';
/**
 * Workshop Accordion Module
 * 工作營手風琴功能（包含 Year Toggle 和 Workshop Header）
 */

// 年份組收合的捲動落點（user 2026-10-01「關 2025 應讓 2024 頂到 top，不是等量去算當前位置」）：
//   下一個可見年份組頂貼釘線（＝年份標籤 sticky 的同一條線）；無下一組（最後一年／lazy 還沒建）退回本組標籤貼釘線。
//   collapse＝本組之後還會縮掉的高（下一組屆時上移這麼多；收完重量傳 0）。夾在收合後 maxScroll 內，否則收完瀏覽器瞬間 clamp＝跳；
//   spacer 不扣（年份收合不清 box-scroll-spacer，不同於 closeListHeader 收完會清）。
function yearCollapseTarget(group, scroller, pinTop, collapse) {
  let next = group.nextElementSibling;
  while (next && !(next.classList.contains('list-year-group') && next.getClientRects().length)) next = next.nextElementSibling;  // 跳過分隔線／被搜尋藏起的組
  const viewTop = scroller ? scroller.getBoundingClientRect().top : 0;
  const cur = scroller ? scroller.scrollTop : window.scrollY;
  const anchorTop = next ? next.getBoundingClientRect().top - collapse : group.getBoundingClientRect().top;
  const max = scroller ? scroller.scrollHeight - scroller.clientHeight : document.documentElement.scrollHeight - window.innerHeight;
  return Math.max(0, Math.min(Math.round(anchorTop - viewTop + cur - pinTop), max - (scroller ? collapse : docShrinkAfterCollapse(group, collapse))));
}

// window 路徑：某塊收掉 amount 高之後，文件「實際」會變矮多少。
// 祖先帶 min-height（activities／admission 的 section 至少一屏）而內容本來就沒撐過它時，收合不會讓文件變矮——直接拿
// 「文件高 − 收合量」當收合後的 maxScroll 會算得太小，跟捲就把頁面往上拉：iPad 直拿畫面高、公告只有一筆，關掉後整頁被捲回去、
// hero 露出來（user 2026-11-11；短清單的手機同理）。逐層往上：每個祖先最多只能縮到自己的 min-height。
function docShrinkAfterCollapse(el, amount) {
  let shrink = amount;
  for (let p = el.parentElement; p && p !== document.documentElement && shrink > 0; p = p.parentElement) {
    const mh = getComputedStyle(p).minHeight;
    if (mh.endsWith('px') && parseFloat(mh) > 0) shrink = Math.min(shrink, Math.max(0, p.getBoundingClientRect().height - parseFloat(mh)));
  }
  return shrink;
}

// 年份收合的跟捲／補差 tween：box＝gsap 捲 scroller；window＝掛在 window 上的空 tween、onUpdate 逐幀 scrollTo。
//   不走 scrollWindowNoSnap：沒 ScrollToPlugin（只 5 頁 <head> 有、SPA 換頁不補載＝從 admission/faculty… 進站整個 session 都沒有）
//   時它退 native smooth——不吃 duration/ease、onComplete 跟 scrollend 走 → 跟捲與收合脫鉤、settle 收合半途就量＝落點過頭再瞬跳回。
//   target 仍掛 window＝別處 scrollWindowNoSnap 的 killTweensOf(window) 照樣接手（同 box 路徑被 overwrite）；window 路徑只在
//   手機直向／矮橫向＝本來就無磁吸（scroll-snap.css min-width:768、landscape.css 5c），免 snap-none hold。
function tweenYearScroll(scroller, y, vars) {
  if (scroller) return gsap.to(scroller, { scrollTop: y, overwrite: true, ...vars });
  const from = window.scrollY;
  const tw = gsap.to(window, { overwrite: true, ...vars, onUpdate: () => window.scrollTo({ top: from + (y - from) * tw.ratio, behavior: 'instant' }) });
  return tw;
}

/**
 * Initialize Workshop Year Toggle (年份展開/收合)
 */
function initListYearToggle() {
  const workshopYearToggles = /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.list-year-toggle'));

  if (workshopYearToggles.length === 0) return;

  // Initialize heights for all containers on page load
  workshopYearToggles.forEach(toggle => {
    // 只在首見時定初始高度：lazy 補批捲入會重跑此 init，但用戶手動收合的年份 chevron 仍留 rotate-90 sentinel
    // → 重跑會把它 reset 回展開角（height:auto + rotation:270），但 display:none 還在 = chevron 顯示開/實際收合、要點兩下才重開。
    if (toggle.dataset.ytInit) return;
    toggle.dataset.ytInit = '1';
    const yearGrid = toggle.closest('.grid-12');
    if (yearGrid) {
      const itemsContainer = /** @type {HTMLElement | null} */ (yearGrid.querySelector('.list-year-items'));
      const chevron = yearGrid.querySelector('.icon-chevron-list');

      if (itemsContainer) {
        // 用 overflow:clip 不用 hidden — hidden 會把這層變成 sticky 的 scroll container，
        // 讓內部 .list-header.active 的 position:sticky 完全失效（黏不住）；clip 只剪裁不建立 scroll container
        itemsContainer.style.overflow = 'clip';
        // 收/展＝整塊 clip-reveal（user 2026-08-28）：justify-end 讓 flex 內容底部貼齊收合中的容器底邊、
        // 溢出往「上」被 clip 剪掉 → height tween 時整塊往上滑出、下方 list 跟著上來（非逐項、大清單也不卡）。
        // 展開態 height:auto 無溢出 → 是 no-op，不影響 sticky 定位與排版。
        itemsContainer.style.justifyContent = 'flex-end';

        // Check if chevron has rotate-90 class (indicates initially open)
        const isInitiallyOpen = chevron && chevron.classList.contains('rotate-90');

        // 八輪 Part 1-B：初始態改直寫 inline style（非 gsap.set）——gsap.set 對新建元素首觸要讀 computed
        //   ＝逐 toggle 全頁 forced recalc（切分頁時 lectures 全建態下 initListYearToggle 實測 755ms）；
        //   直寫零讀取、瀏覽器批次不強制 recalc（同四輪 rows lever）。開合仍走 gsap.to（讀 inline 起點正常接手）。
        if (isInitiallyOpen) {
          itemsContainer.style.height = 'auto';
          // 初始即展開 → chevron 朝下（270）；rotate-90 class 只當「初始展開」sentinel，實際角度由後續 gsap 蓋過。user 2026-06-21
          if (chevron) /** @type {HTMLElement} */ (chevron).style.transform = 'rotate(270deg)';
        } else {
          itemsContainer.style.height = '0px';
          itemsContainer.style.display = 'none';
        }
      }
    }
  });

  workshopYearToggles.forEach(toggle => {
    if (toggle.dataset.accordionInit) return;
    toggle.dataset.accordionInit = '1';
    // 無障礙：年份展開鈕是 <div>，補按鈕語義 + 鍵盤操作（WCAG 2.1.1 / 4.1.2）
    toggle.setAttribute('role', 'button');
    toggle.setAttribute('tabindex', '0');
    const _yc = toggle.closest('.grid-12')?.querySelector('.list-year-items');
    toggle.setAttribute('aria-expanded', String(!!(_yc && _yc.style.height && _yc.style.height !== '0px')));
    toggle.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.click(); }
    });
    toggle.addEventListener('click', function() {
      // Find the year group container (parent of the grid-12)
      const yearGrid = this.closest('.grid-12');

      if (!yearGrid) return;

      // Find the chevron and items container within this year group
      const chevron = yearGrid.querySelector('.icon-chevron-list');
      const itemsContainer = /** @type {HTMLElement | null} */ (yearGrid.querySelector('.list-year-items'));

      if (itemsContainer) {
        // Check if currently open (check if height is set and not 0)
        const isOpen = itemsContainer.style.height && itemsContainer.style.height !== '0px';
        this.setAttribute('aria-expanded', String(!isOpen)); // 無障礙：報讀切換後狀態

        if (isOpen) {
          // 捲進本組中段才收（組頂已越過釘線）→ 收合同時捲到下一年頂貼釘線（見 yearCollapseTarget）；原本 scrollTop 不動，
          //   收掉的高全落在視窗上方＝畫面掉到下一年深處。整組從頭可見 → 原地收合（原行為）。量測在 tween 前（收合前版面）。
          // item 開合序列進行中（listAnimating）也原地收合：跟捲的 overwrite 會殺掉它的對齊捲動 → alignDone 永不 resolve、
          //   doExpand 不跑、鎖不解＝之後 item 點擊全被吞
          const scroller = getScrollableBox(this);
          // 年份自己的釘點：直向手機年份釘 108、title 釘年份下（兩者不同，activities-data-loader updateStickyTop）；桌面同值
          const ownTop = parseFloat(getComputedStyle(this).top);
          const pinTop = Number.isNaN(ownTop) ? getListStickyTop(this) : ownTop;
          const groupRect = yearGrid.getBoundingClientRect();
          const follow = !listAnimating && groupRect.top - (scroller ? scroller.getBoundingClientRect().top : 0) < pinTop - 1;
          const collapse = follow ? groupRect.height - this.getBoundingClientRect().height : 0;
          const target = follow ? yearCollapseTarget(yearGrid, scroller, pinTop, collapse) : 0;
          // 清單高 / 組縮量：桌面年份欄與清單並排、組高＝max(標籤高, 清單高) → 清單縮到比標籤矮組就不再縮（k>1）；手機標籤疊在清單上 k＝1
          const k = follow ? Math.max(1, itemsContainer.getBoundingClientRect().height / Math.max(1, collapse)) : 1;
          // Close = 展開的完美倒帶（user 2026-08-28）：duration 用 DUR.medium 對齊 open（原 DUR.base 快 100ms），
          // ease 維持 exitSoft(power2.in)＝enterSoft(power2.out) 的時間反向 → 收起就是展開反著播。
          gsap.to(itemsContainer, {
            height: 0,
            duration: DUR.medium,
            ease: EASE.exitSoft,
            // 收合中再點＝再收一次（isOpen 看 inline 高）：殺掉前一條，否則它先跑完的 display:none 讓剩餘清單高瞬間消失＝整片跳
            overwrite: true,
            onComplete: () => {
              itemsContainer.style.display = 'none';
            }
          });
          if (follow && Math.abs(target - (scroller ? scroller.scrollTop : window.scrollY)) > 1) {
            // 程式上捲別讓方向式 handler 彈出 search bar（bar 開合＝釘線位移一個 bar 高、落點跑掉）；busy＝lazy 補批讓路（補批改版面）
            const ms = DUR.medium * 1000 + 300;
            markProgrammaticScroll(ms);
            markAccordionBusy(ms);
            // 收完重量補差（同 open 收齊）：cv:auto 上方 item 估高→實高會讓預算落點差幾～幾十 px。收合途中就偏（畫面已看得到）→ 短 tween 平滑補；
            //   收完那幀才進 c-v 邊界的 item 是 paint「之後」才換實高、下一幀整片位移（實測直接跳到深處再收：上方 3 筆估高 -37px）
            //   → 再追 3 幀，在 rAF（paint 前）直接改 scrollTop＝與位移同幀抵銷、看不到跳；捲動位置被別人動過（使用者接手）就停
            //   已重開（收完 height 0 即可再點開）就停：版面又長回來，再追會把捲動拉過剛展開的內容
            const settle = (frames, last) => {
              if (itemsContainer.style.display !== 'none') return;
              const cur = scroller ? scroller.scrollTop : window.scrollY;
              if (last != null && Math.abs(cur - last) > 1) return;
              // 釘線重讀：點擊當下 search bar 若還在 0.3s 開合 transition，當時量的線已過時（收完時 bar 早定局）
              const fresh = yearCollapseTarget(yearGrid, scroller, getListStickyTop(this), 0);
              const off = Math.abs(fresh - cur) > 1;
              if (off && frames == null) {
                markProgrammaticScroll(DUR.fast * 1000 + 300);
                tweenYearScroll(scroller, fresh, { duration: DUR.fast, ease: EASE.enterSoft, onComplete: () => settle(3) });
                return;
              }
              if (off) { markProgrammaticScroll(250); if (scroller) scroller.scrollTop = fresh; else window.scrollTo({ top: fresh, behavior: 'instant' }); }
              if (frames == null || frames > 1) requestAnimationFrame(() => settle(frames == null ? 3 : frames - 1, off ? fresh : cur));
            };
            // 捲動進度＝組「實際」縮掉的比例 min(1, exit(t)·k)，不直接套 exitSoft：並排版組先縮完、同 ease 的捲動還在走
            //   → 下一年在最後 3~10% 時間衝過釘線 20~40px 再彈回。比例同步＝下一年單調滑到釘線、scrollTop 全程 ≤ 當下 maxScroll（不 clamp）。
            //   同 duration、建在 height tween 之後＝同幀 onComplete 後跑、settle 量到 display:none 後版面（兩條都走 gsap 時鐘，見 tweenYearScroll）
            const exitEase = gsap.parseEase(EASE.exitSoft);
            const followEase = (t) => Math.min(1, exitEase(t) * k);
            tweenYearScroll(scroller, target, { duration: DUR.medium, ease: followEase, onComplete: settle });
          }
          if (chevron) gsap.to(chevron, { rotation: 180, duration: DUR.fast });  // close → 朝右
        } else {
          // Open with GSAP animation
          itemsContainer.style.display = 'flex';
          // 時長＝全站進場規則、只用動畫長到可視高（同 item 展開，見 doExpand）；原固定 DUR.medium
          const { shownH, dur } = measureExpand(itemsContainer, getScrollableBox(this));
          gsap.to(itemsContainer, {
            height: shownH,
            duration: dur,
            ease: EASE.enter,
            onComplete: () => { itemsContainer.style.height = 'auto'; clearExpandShift(itemsContainer); }
          });
          // open → chevron 朝下（270；base icon 朝左，90=上/180=右/270=下）。user 2026-06-21
          if (chevron) gsap.to(chevron, { rotation: 270, duration: DUR.fast });
        }
      }
    });
  });
}

/**
 * Initialize Workshop Header Accordion (個別工作營展開/收合)
 */
// accent → 對應的 ref deep color（ref bg 用 deep 版本，比三原色暗一階）
// 為什麼用 map 而非 color-mix：要的是「特定指定深色」不是純 accent×black 數學混合
// dataset.accentHex 保存 hex 字串，避免 element.style.background 讀出來的 'rgb(...)' 對不上 map
// export 給 legal-data-loader（zebra 預設全開、accent 烙 HTML string 時要配對 deep）
export const ACCENT_TO_DEEP = {
  '#FF448A': '#f52d78', '#ff448a': '#f52d78',
  '#00FF80': '#23eb7d', '#00ff80': '#23eb7d',
  '#26BCFF': '#23a5ff', '#26bcff': '#23a5ff',
};

// legal zebra（多列同開）：accent 避開上下相鄰列已用的色＝相連兩列不同色（user 2026-10-27）。mode3 由 color.css 蓋成單色 fg、
// 視覺不受影響；inline 照挑＝切回 mode1/2 也不撞色。prefer（hover 時已抽的色）沒撞就沿用。其他清單＝一次只開一個，照舊全站不連續重複
function pickAccent(header, prefer) {
  const root = header.closest('.legal-zebra');
  if (!root) return prefer || SCCDHelpers.getRandomAccentColor();
  const items = [...root.querySelectorAll('.list-item')];
  const i = items.indexOf(/** @type {Element} */ (header.closest('.list-item')));
  const taken = [items[i - 1], items[i + 1]]
    .map(it => /** @type {HTMLElement|null|undefined} */ (it?.querySelector('.list-header'))?.dataset.accentHex?.toLowerCase())
    .filter(Boolean);
  if (prefer && !taken.includes(prefer.toLowerCase())) return prefer;
  const pool = SCCDHelpers.ACCENT_COLORS.filter(c => !taken.includes(c.toLowerCase()));
  return pool[Math.floor(Math.random() * pool.length)];
}

// list-content 的 inline overflow 一律經這裡寫：legal.css 規章類別 sticky 只在展開完（overflow:visible）才生效，
// 樣式表認 .is-overflow-visible 不認 inline 字串（[style*=…] 讓 WebKit 全站每次 inline style 寫入都走慢路徑）
function setContentOverflow(content, value) {
  content.style.overflow = value;
  content.classList.toggle('is-overflow-visible', value === 'visible');
}

function listContentOf(header) {
  return /** @type {HTMLElement|null} */ (
    (header.nextElementSibling?.classList.contains('list-content')
      ? header.nextElementSibling
      : header.closest('.list-item')?.querySelector('.list-content')) || header.nextElementSibling);
}

// 打開某 item 後 hover 其他 item：把已展開 item 的 accent inline 色清掉 → 露出原本斑馬底色（減弱展開色）。
// 全站 accent 外觀（inverse/mode-color 的文字翻色、album sticky cell、ref 深色）都靠這幾個 inline 值驅動，
// 清掉即一次連動還原：文字自動回 theme-fg（setInlineBg 拔掉 .has-inline-bg）、圖片無 inline 依賴故不受影響。
// restore 從 dataset.accentHex（proceedOpen 存的）重建；rAF 去抖讓 hover A→B（mouseleave 先於 mouseenter）不閃。
let dimRestoreRAF = 0;
function dimOpenItemForHover(hoveredHeader) {
  // legal（多 item 同時展開）：不做「拔展開 item accent」——多 active 只會誤拔第一個
  if (hoveredHeader.closest('.legal-zebra')) return;
  cancelAnimationFrame(dimRestoreRAF);
  const scope = hoveredHeader.closest('.activities-panel') || document;
  const active = /** @type {HTMLElement|null} */ (scope.querySelector('.list-header.active'));
  if (!active || active === hoveredHeader || active.dataset.dimmed) return;
  const content = listContentOf(active);
  const item = /** @type {HTMLElement|null} */ (active.closest('.list-item'));
  active.dataset.dimmed = '1';
  SCCDHelpers.setInlineBg(active, '');
  if (content) SCCDHelpers.setInlineBg(content, '');
  if (item) {
    SCCDHelpers.setInlineBg(item, '');
    item.style.removeProperty('--item-color');
    item.style.removeProperty('--item-color-deep');
  }
}
function restoreDimmedOpenItem() {
  dimRestoreRAF = requestAnimationFrame(() => {
    const active = /** @type {HTMLElement|null} */ (document.querySelector('.list-header.active[data-dimmed]'));
    if (!active) return;
    delete active.dataset.dimmed;
    const color = active.dataset.accentHex;
    if (!color) return;
    const content = listContentOf(active);
    const item = /** @type {HTMLElement|null} */ (active.closest('.list-item'));
    SCCDHelpers.setInlineBg(active, color);
    if (content) SCCDHelpers.setInlineBg(content, color);
    if (item) {
      SCCDHelpers.setInlineBg(item, color);
      item.style.setProperty('--item-color', color);
      item.style.setProperty('--item-color-deep', ACCENT_TO_DEEP[color] || color);
    }
  });
}

// 兩段式開合的序列鎖（2026-06-08 prototype）：開新 item 改成「先動畫收回舊的 → 收完才量測落點 + 展開」，
// 序列期間 (~0.9s) 鎖住 list-header 點擊避免連點 race。module 常駐記憶體 → 於 initListAccordion 與
// resetListAccordionsInPanel 重置，避免離頁或切 section 把 tween kill 掉、序列未完成殘留 true 卡死所有點擊。
let listAnimating = false;

// 六輪 2-A：開合忙碌旗標——讓 activities-data-loader 的 idle builder 在開合動畫期間讓路（背景補建撞開合＝
//   profiler 實測 buildOneBatch 27s 吃開合幀）。寬鬆蓋過整段序列即可、不必精準；markAccordionBusy 取 max 疊加。
let _accordionBusyUntil = 0;
// 展開（height 0 → auto）的時長＝全站進場規則（motion.js durFor；user 2026-12-12，原固定 DUR.medium）：內容越高越久、只算看得到的範圍。
// 比可視範圍高的內容只用動畫長到可視高（shownH）、收尾由 caller 直接接 auto：超出的部分在框外看不到，陪它跑＝畫面早就滿了、
// 鎖卻還沒解（legal 手機長規章照全高算要 4s 多）。全高＝暫設 auto 量：收合的容器 overflow:clip 不是捲動框、scrollHeight 恆等於自己的 0 高
// 內容貼底對齊（justify-content: flex-end）→ 只長到 shownH 時被裁掉的會是「最上面」、收尾才整塊往下跳（user 2026-12-23）
// → 最後一塊暫掛負 margin-bottom 把多出的高推到框底外＝動畫露出的是最上面一屏；展開完 caller 叫 clearExpandShift 清掉
function clearExpandShift(el) {
  if (el._expandShifted) el._expandShifted.style.marginBottom = '';   // 記住當初掛的那塊：年份組會續建列，lastElementChild 可能已換人
  el._expandShifted = null;
}
function measureExpand(el, scroller) {
  clearExpandShift(el);   // 上次展開被打斷的殘留
  const viewH = scroller ? scroller.clientHeight : window.innerHeight;
  gsap.set(el, { height: 'auto' });
  const fullH = el.offsetHeight;
  gsap.set(el, { height: 0 });
  const shownH = Math.min(fullH, viewH);
  const last = /** @type {HTMLElement | null} */ (el.lastElementChild);
  if (last && fullH > shownH) {
    last.style.marginBottom = `${parseFloat(getComputedStyle(last).marginBottom) - (fullH - shownH)}px`;
    el._expandShifted = last;
  }
  return { shownH, dur: durFor(shownH) };
}
function markAccordionBusy(ms) { const t = performance.now() + ms; if (t > _accordionBusyUntil) _accordionBusyUntil = t; }
export function isAccordionBusy() { return performance.now() < _accordionBusyUntil; }

// 收合列的媒體延到點開才載（user 2026-10-04）：activities 縮圖／海報出生只帶 data-src、自架影片 tile 帶 data-hls-thumb
// （見 activities-data-loader srcAttr）。點下去當下就換上、不等收舊列＋對齊捲動；載入中是佔位色塊循環。
// deep-link 目標在捲過去前先呼叫（activities-section-switch navigateToItem）。
export function loadDeferredMedia(item) {
  // 手機海報高上限＝標題卡 1.5 倍（lists.css activities 手機段）。點開當下量＝打開後的卡高（手機副標只在捲過 pin 線才收）
  const header = /** @type {HTMLElement | null} */ (item.querySelector(':scope > .list-header'));
  if (header) item.style.setProperty('--title-card-h', `${header.offsetHeight}px`);
  item.querySelectorAll('img[data-src]').forEach((/** @type {HTMLImageElement} */ img) => {
    img.loading = 'eager';   // 點開了＝要看：海報的 lazy、deep-link 首批閘門都不再等
    img.src = /** @type {string} */ (img.dataset.src);
    img.removeAttribute('data-src');
  });
  if (item.querySelector('img[data-hls-thumb]')) import('../ui/video-player.js').then((m) => m.hydrateHlsThumbs(item));
}

// 九輪 Part 3：gallery:check（觸發 checkOverflow 逐 wrap 讀寫交錯＝大 panel forced reflow 連環、4x 實測 clientWidth self 2.8s）
//   延到「開合序列完（非 busy）＋DOM 乾淨」才派發，不砸動畫窗。marquee 是裝飾性、晚 ~0.5s 重量無感。
//   不重構 checkOverflow（pair/回彈/RO 生態，動它過度工程化）——只挪派發時機。
function dispatchGalleryCheckWhenIdle(item, delay = 0) {
  const fire = () => {
    if (!item || !item.isConnected) return;
    if (isAccordionBusy()) { setTimeout(fire, 250); return; }
    item.dispatchEvent(new Event('gallery:check'));
  };
  setTimeout(fire, delay);
}

// 清掉殘留的 dataset.opening（兩段式 open 標記）。正常由 proceedOpen 清；但 section 切換/離頁打斷 0.4s 收回
// 窗口時 proceedOpen 不會跑 → 該 header 卡 opening → hover handler 失效。於 reset 點 document-wide 清掉保險。
function clearStaleOpeningFlags() {
  document.querySelectorAll('.list-header[data-opening]').forEach((/** @type {any} */ h) => { delete h.dataset.opening; });
}

// 把副標 wrapper 的高度「瞬間定局」（transition:none + rAF 還原）。
// 用於量測落點前：移除 .active 會讓收起的副標走 0.3s grid-rows 重新展開（lectures 一 active 就收 / 其他頁
// .is-pinned 才收），量測搶在它長完前會差一個副標高（lecture 實測差 ~53px）。snap 後正常互動仍平滑。
// 用 .list-subtitles → closest 取 wrapper（不用 :has querySelector，避免舊瀏覽器丟 SyntaxError）
function snapSubtitleHeight(header) {
  // 多段副標 = 多個 .list-subtitles wrapper（各自一個），全部都要 snap
  header.querySelectorAll('.list-subtitles').forEach(subEl => {
    const subWrap = /** @type {HTMLElement | null} */ (subEl.closest('.clip-reveal-wrapper'));
    if (subWrap) {
      subWrap.style.transition = 'none';
      requestAnimationFrame(() => { subWrap.style.transition = ''; });
    }
  });
}

/**
 * Instant 收合 panel 內所有打開的 list-header accordion（無動畫）
 * 用於 activities/admission section 切換時把 target panel 內遺留的 open state 清空，
 * 避免「打開 A → 切到 B → 切回 A 時 accordion 仍開」的殘留體驗
 * 重置範圍對齊 closeListHeader 的 onComplete cleanup（active class / inline bg / dataset / item color var / content height / chevron rotation）
 */
// 瞬間收合單一展開的 list-header（無動畫 + 完整 cleanup，對齊 closeListHeader 的 onComplete cleanup）。
// 用於：① section 切換清殘留 ② 開新 item 時瞬間關掉上方其他展開項（讓版面立即定局、量得到 header 真實落點）。
function instantCloseListHeader(header) {
  const content = (header.nextElementSibling?.classList.contains('list-content')
    ? header.nextElementSibling
    : header.closest('.list-item')?.querySelector('.list-content')) || header.nextElementSibling;
  const chevron = header.querySelector('.icon-chevron-list');
  const workshopItem = header.closest('.list-item');

  header.classList.remove('active');
  detachStickyPinObserver(header);
  SCCDHelpers.setInlineBg(header, '');
  delete header.dataset.accentHex;
  delete header.dataset.collapsing;
  delete header.dataset.dimmed;

  snapSubtitleHeight(header);  // 移 .active 後副標會 0.3s 重新展開 → snap 定高，讓緊接的量測拿到真值

  if (workshopItem) {
    SCCDHelpers.setInlineBg(workshopItem, '');
    workshopItem.style.removeProperty('--item-color');
    workshopItem.style.removeProperty('--item-color-deep');
  }

  if (content && typeof gsap !== 'undefined') {
    gsap.killTweensOf(content);
    gsap.set(content, { height: 0, overflow: 'hidden' });
    content.classList.remove('is-overflow-visible');   // inline overflow 的鏡像標記（見 setContentOverflow）
    SCCDHelpers.setInlineBg(content, '');
    content.setAttribute('inert', ''); // 無障礙：收合內容移出 tab 順序
  }

  if (chevron && typeof gsap !== 'undefined') {
    gsap.killTweensOf(chevron);
    gsap.set(chevron, { rotation: -90 });  // reset → list-header 收合態朝下（base 朝左：90=上 / -90=下）
  }

  resetBoxSpacer(header);  // 「一律對齊頂部」spacer：instant 收合（切 panel）也歸零（切換已 scrollTop=0，不跳）
}

/**
 * Instant 收合 panel 內所有打開的 list-header accordion（無動畫）
 * 用於 activities/admission section 切換時把 target panel 內遺留的 open state 清空，
 * 避免「打開 A → 切到 B → 切回 A 時 accordion 仍開」的殘留體驗
 */
export function resetListAccordionsInPanel(panel) {
  listAnimating = false;  // section 切換會 instantClose 掉序列中的 item（kill tween）→ 解鎖避免殘留卡死
  unlockSnap();  // 切 section → 前一 panel 開著的 item 被收掉 → 解鎖 snap 交回 mandatory
  clearStaleOpeningFlags();  // 若切 section 打斷兩段式 open 窗口，清掉殘留 dataset.opening（否則該 header hover 失效）
  if (!panel) return;
  const openHeaders = panel.querySelectorAll('.list-header.active');
  if (!openHeaders.length) return;
  openHeaders.forEach(header => instantCloseListHeader(header));
}

// list-header sticky 釘點（給「開啟捲動落點」與「is-pinned IO」共用，必須跟 CSS 實際釘點一致）。
//   手機（<768）：lists.css `@media(max-width:767px) .list-header.active { top: 8rem }` 寫死 8rem
//                 → 直接算 8rem，不讀 --list-header-sticky-top（那個 var 只在桌面 JS 設、手機沒設會 fallback 200）。
//   桌面 inner-scroll：--list-header-sticky-top（box 內偏移；activities=clearance+barH、admission 無 filter bar=0=box 頂，0 合法）；
//        window-path（alumni 等）：var 未設/0 → 200 fallback（對齊 fixed header band）。
// ⚠️ 不一致的後果（2026-06-10 user 報）：手機開 item 用 200 fallback 把 title 捲到 200，但 CSS 釘 96
//    → 往下捲 title 從 200「跳」到 96 才 sticky。統一走此 helper 後開啟落點＝釘點，無跳動。
// box 是否「真的是捲動容器」（矮橫向 landscape gate 會把 admission/curriculum 的 frame 拆掉：
// overflow 改 visible、window 捲，但 .inner-scroll-scroll-col class 還在元素上）→ 不能只看 class/寬度，
// 看 computed overflow-y。activities 矮橫向仍保留 frame（box 可捲）→ 此偵測讓共用碼自動各走各路，免 per-page 旗標；
// 手機（<768）lists.css 不給這些 class 任何 overflow → visible → 自然回 null（= 原 window 路徑）。
// 六輪 2-C：box→可捲判定快取（profiler：每次 onLazyBatch 重跑 initListAccordion 逐 header getComputedStyle
//   overflowY，box 同顆答案不變卻在髒 DOM 上讀幾千次＝self 3.6s）。box 是同一元素 → WeakMap 快取。
//   overflowY 只在 viewport 變（矮橫向 gate / 桌↔手機斷點）才改＝resize 清空（本專案跨 gate 另有整頁 reload 自癒，
//   WeakMap 也天然隨 box 重建失效）；模組級單一 listener、隨頁面生命週期存活、免 per-page cleanup。
let _boxOyCache = new WeakMap();
if (typeof window !== 'undefined') window.addEventListener('resize', () => { _boxOyCache = new WeakMap(); });
function getScrollableBox(el) {
  const box = /** @type {HTMLElement | null} */ (el.closest('.inner-scroll-scroll-col'));
  if (!box) return null;
  if (_boxOyCache.has(box)) return _boxOyCache.get(box);
  const oy = getComputedStyle(box).overflowY;
  const result = (oy === 'auto' || oy === 'scroll') ? box : null;
  _boxOyCache.set(box, result);
  return result;
}

function getListStickyTop(header) {
  if (window.innerWidth < 768) {
    // activities 手機直向（2026-07-13）nav strip + filter bar sticky → 釘點 = --list-header-sticky-top
    // （updateStickyTop 只在 bar 是 sticky 時設）。未設（admission 手機 / 矮橫向 <768）fallback 8rem
    // = CSS top fallback（清 logo，與 lists.css 同步）。
    const mc = header.closest('[style*="--list-header-sticky-top"]');
    const mv = mc ? parseFloat(getComputedStyle(mc).getPropertyValue('--list-header-sticky-top')) : NaN;
    if (!Number.isNaN(mv)) return mv;
    return 8 * parseFloat(getComputedStyle(document.documentElement).fontSize);
  }
  const c = header.closest('[style*="--list-header-sticky-top"]');
  const v = c ? parseFloat(getComputedStyle(c).getPropertyValue('--list-header-sticky-top')) : NaN;
  // inner-scroll（box-relative）：var 是 box 內偏移，0（admission 無 filter bar = box 頂）為**合法**釘點 → 不套 200 fallback；
  //   否則 `0 || 200` 把合法的 0 誤當未設→回 200，害開 item 對齊到 box 頂下 200px（user 2026-06-30 報 admission 開 item 沒對齊頂）。
  // window-path（alumni 等對齊 fixed header band）：var 未設或 0 都回退 200（沿用原行為，別動）。
  if (header.closest('.inner-scroll-scroll-col')) {
    if (getScrollableBox(header)) return Number.isNaN(v) ? 0 : v;
    // 橫向手機／iPad 拆 frame（box 不可捲、window 捲）：釘點＝updateStickyTop 寫的 --list-header-sticky-top
    // （＝CSS .list-header.active 的 top：橫向手機 --mobile-content-top、iPad 再加年份高）；沒寫的清單才退 96
    return Number.isNaN(v) ? 96 : v;
  }
  return (Number.isNaN(v) || v === 0) ? 200 : v;
}

// 桌面 inner-scroll「開的 item 一律對齊頂部」(user 2026-06-30)：短 list 內容填不滿 box → 開的 item 光靠捲動到不了頂。
// 在 box (.activities-scroll-col) 末尾放一個高度動態的 spacer，補足「讓這個 item 的 header 捲到 sticky 線」所需的捲動空間
// （下方留白）；長 list 夠捲時 height=0（不多出尾端空白）。開時重算、關時歸零（見 proceedOpen / closeListHeader / instantClose）。
function getBoxSpacer(scroller) {
  let sp = /** @type {HTMLElement | null} */ (scroller.querySelector(':scope > .box-scroll-spacer'));
  if (!sp) {
    sp = document.createElement('div');
    sp.className = 'box-scroll-spacer';
    sp.setAttribute('aria-hidden', 'true');
    sp.style.cssText = 'height:0;pointer-events:none;';
    scroller.appendChild(sp);
  }
  return sp;
}
function resetBoxSpacer(header) {
  const box = header.closest('.inner-scroll-scroll-col');  // 通用 inner-scroll 容器（activities/faculty/curriculum/admission/courses 共用）
  const sp = box && box.querySelector(':scope > .box-scroll-spacer');
  if (sp) /** @type {HTMLElement} */ (sp).style.height = '0px';
}

// clampBelowFooter 的「結構保證」版（user 2026-07-03，手機 window-path 用）：短清單（1-2 筆）footer 太近時 clamp 會把
// 落點夾在 alignTop 之上 → item 停半空、上方露出 nav strip（長清單內容夠多才自然到頂）。夾短就在 .inner-scroll-scroll-col
// 末尾補底部 spacer 撐出「剛好差值」的捲動空間（把 footer 推出視窗）→ 直達 alignTop——不靠 footer/content 高度預測，
// 差多少補多少。開新 item（proceedOpen）與 ref/deep-link（navigateToItem，自己捲、skipOpenScroll）兩條路徑共用。
// 無 scroll-col 容器（alumni 等）＝純 clamp 不補。spacer 由收合路徑歸零（closeListHeader scrollFollow / instantClose）。
export function alignWithBottomSpacer(itemEl, alignTop, footerShiftPx = 0) {
  const host = /** @type {HTMLElement | null} */ (itemEl.closest('.inner-scroll-scroll-col'));
  const y0 = window.scrollY;
  if (host) resetBoxSpacer(itemEl);   // 先歸零舊 spacer 再量 footer，避免殘留灌水
  const clamped = clampBelowFooter(alignTop, footerShiftPx);
  let target = clamped;
  if (host && clamped < alignTop) {
    // 祖先 min-height 的餘裕會先把 spacer 吃掉（section 至少一屏、內容沒撐滿：iPad 直拿畫面高／短清單）＝文件沒變高、照樣捲不到
    // pin 線（user 2026-11-11：公告只有一筆、點開標題停在半空）→ 用一顆夠大的 spacer 實量餘裕，連餘裕一起補
    const sp = getBoxSpacer(host);
    const PROBE = 100000;
    const d0 = document.documentElement.scrollHeight;
    sp.style.height = PROBE + 'px';
    const grew = document.documentElement.scrollHeight - d0;
    const slack = grew > 0 ? Math.max(0, PROBE - grew) : 0;   // 完全沒長高＝host 在定高裁切框裡，補再多也沒用 → 照舊只補差值
    sp.style.height = (alignTop - clamped + slack) + 'px';
    target = alignTop;  // footer 已被 spacer 推出視窗 → 直達 pin 線
  }
  // 歸零舊 spacer 那一下文件變矮，量測一讀 layout 瀏覽器就把 scrollY 夾回去；新 spacer 補回後原位置又合法 → 同一個 task 內放回去
  // ＝畫面沒動過。不放回的話，展開完的收齊 pass 會從「被夾回去的位置」再補捲一次＝標題掉下去又升上來（user 2026-11-11「會閃一下再對齊」）
  if (host && Math.abs(window.scrollY - y0) > 0.5) window.scrollTo({ top: y0, behavior: 'instant' });
  return target;
}

// Sticky-pinned 偵測：sentinel pattern — 在 list-header 上方塞 0 高度 sentinel div，IO 偵測 sentinel
// 是否還在 sticky-top 線之下。sentinel 是純 scroll-driven flow 元素（非 sticky），IO 行為完全穩定，
// 不會踩到「IO 對 sticky 元素 ratio 邊界 case 跨瀏覽器不穩」的坑。
//
// 原理：sentinel 位置 = list-header 自然位置上方。user 滾過 sticky-top 線時 sentinel 隨之消失到 root
// reduced top 之上 → isIntersecting = false → header pinned → 加 .is-pinned；反之 unpinned。
//
// CSS :stuck 偽類 spec proposed but not implemented (2026)，sentinel/IO 是 workaround 標準做法。
function attachStickyPinObserver(header) {
  if (header._stickyPinIO) return;
  // 手機/桌面釘點走共用 helper（手機 6rem、桌面 var/200），與開啟捲動落點一致
  const stickyTop = getListStickyTop(header);

  // Inject sentinel into list-item as first child (before list-header)
  const listItem = header.closest('.list-item');
  if (!listItem) return;
  let sentinel = /** @type {HTMLElement | null} */ (listItem.querySelector(':scope > .list-sticky-sentinel'));
  if (!sentinel) {
    sentinel = document.createElement('div');
    sentinel.className = 'list-sticky-sentinel';
    sentinel.style.cssText = 'height:1px;margin-bottom:-1px;pointer-events:none;';
    listItem.insertBefore(sentinel, listItem.firstChild);
  }

  const io = new IntersectionObserver(([entry]) => {
    // sentinel 滾過 sticky-top 線之上 = isIntersecting false → header pinned
    // ⚠️ panel 被 section-switch 藏起（display:none）時 IO 也 fire（rect 變空 → isIntersecting false），
    // 不能誤判成 pinned：旗標殘留會讓手機 header blocker 一直蓋頂部、把捲回 band 的 nav btn 裁掉
    // ⚠️ !isIntersecting 也可能是 sentinel 還在視窗「下方」（legal zebra 多列同開：下方列已 .active
    // 但還沒捲到）——那不是釘住，誤判會讓 blocker 提早蓋頂／副標誤收。要求 sentinel 在釘線上方才算。
    const lineTop = entry.rootBounds ? entry.rootBounds.top : stickyTop + 4;
    const pinned = !entry.isIntersecting && entry.boundingClientRect.top < lineTop && header.offsetParent !== null;
    // is-pinned 驅動桌面副標 pinned-collapse；toggleSectionPinnedFlag 驅動手機 header blocker 顯隱（兩者同一 IO）
    header.classList.toggle('is-pinned', pinned);
    toggleSectionPinnedFlag(header, pinned);
  }, {
    // 桌面 inner-scroll：sentinel 對「右欄 .inner-scroll-scroll-col」的頂邊判 pinned（list 在 scroller 內捲、非 window）；
    //   手機（<768，無 frame）：root=null＝對 window viewport（原行為）。activities/admission 桌面皆有 scroll-col。
    root: getScrollableBox(header),  // box 可捲＝對 box 頂邊判；不可捲（手機 / 矮橫向拆 frame）＝null 對 viewport
    // +4px 容差：開啟捲動把 title 停在「正好釘線」（自然位置=釘點、尚未越過）→ 嚴格邊界下 IO 判未 pin →
    // blocker 不顯示 → 上方內容（如 description）溢出蓋到 logo（user 2026-06-10）。邊界往下挪 4px 讓
    // 「title 一抵釘線就算 pinned」→ blocker 開。4px 窗內 nav 不可能還在 band（item 釘住時 nav 已捲出畫面），不誤觸。
    rootMargin: `-${stickyTop + 4}px 0px 0px 0px`,
    threshold: 0,
  });
  io.observe(sentinel);
  header._stickyPinIO = io;
  header._stickyPinSentinel = sentinel;
  header._stickyPinTop = stickyTop;
}
function detachStickyPinObserver(header) {
  if (header._stickyPinIO) {
    header._stickyPinIO.disconnect();
    delete header._stickyPinIO;
  }
  if (header._stickyPinSentinel) {
    header._stickyPinSentinel.remove();
    delete header._stickyPinSentinel;
  }
  delete header._stickyPinTop;
  header.classList.remove('is-pinned');
  toggleSectionPinnedFlag(header, false);  // 關 item / 離開 pin 都收掉 blocker 顯示旗標
}

// 釘點 var（--list-header-sticky-top）跟著 filter bar 開合變動，但 pin-IO 的 rootMargin 是 attach
// 當下凍結的舊值 → 偵測線與真釘線最多錯開一個 search bar 高（~80px）：is-pinned 錯 → 手機直向
// title 的 ::before 補縫「該蓋沒蓋」（露 item 底色縫）或「不該蓋先蓋」（白蓋到上方內容）。
// updateStickyTop（activities-data-loader）每次改 var 後呼叫此函式，值有感變動（>2px）才重建 IO。
// detach 會順手清 is-pinned → 重建期間先保留原狀（IO 初始 delivery 會立刻校正成真值），免 ::before 閃一幀。
export function refreshStickyPinObservers(container) {
  (container || document).querySelectorAll('.list-header.active').forEach(h => {
    const header = /** @type {any} */ (h);
    if (!header._stickyPinIO) return;
    if (Math.abs(getListStickyTop(header) - header._stickyPinTop) < 2) return;
    // 只換底層 IO/sentinel，**不動 is-pinned class**：detach 會 remove is-pinned，且 attach 內的 getComputedStyle
    // 強制 style flush（此刻 is-pinned 缺席）→ 副標的 grid-rows collapse transition 被打斷重播。開 item 時 search bar
    // 收合讓 RO 連續 fire refresh（每幀移 >2px），每次重播一次＝副標分段「卡卡」收合（user 2026-08-16）。
    // 保留 is-pinned 不動，新 IO 的初始 delivery（async）會把真值 toggle 回來（同值＝no-op、不重播 transition）。
    header._stickyPinIO.disconnect();
    header._stickyPinSentinel?.remove();
    delete header._stickyPinIO;
    delete header._stickyPinSentinel;
    attachStickyPinObserver(header);
  });
}

// 在 header 所屬的 content section 上開關 .list-has-pinned-header（驅動手機 header blocker 顯隱）。
// 只認 activities / admission ＋ legal zebra 三種 content section（其他 list 場景無透明 header 上方露出問題、
// 無 blocker）。legal（donate/regulations，2026-09-10）：zebra 多開 sticky title 上方同樣露出捲上來的展開內容
// 與上一列 push-out 中的 header 尾巴，blocker 放在 .legal-content-col 內（見 donate.html 註解）。
function toggleSectionPinnedFlag(header, on) {
  const section = header.closest('#activities-content-section, #admission-content-section, .legal-page-section');
  if (!section) return;
  // legal zebra 多列同開＝多個 pin-IO 回報同一 section：off 前先看還有沒有別列釘著（.is-pinned 在呼叫前
  // 已同步更新），否則下方列的「未釘」回報會把上方釘住列剛設的旗標清掉＝blocker 時開時關。單開頁不受影響。
  section.classList.toggle('list-has-pinned-header', on || !!section.querySelector('.list-header.is-pinned'));
}

// 收合單一 header（自關 + 「開新先關舊」共用）
// 收合順序：先 collapse content（保留 .active）→ onComplete 移除 .active 觸發 title 往左 transform transition
// 回傳 Promise（content 收合 tween onComplete 時 resolve）：開新 item 時 await 收回動畫跑完才量落點+展開（兩段式）。
// duration 可覆寫：自關用預設 DUR.medium；開新先關舊用較短 DUR.base 讓序列不拖。
function closeListHeader(header, { duration = DUR.medium, scrollFollow = false, restoreScroll = null } = {}) {
  markAccordionBusy(duration * 1000 + 300);   // 六輪 2-A：收合期間 idle builder 讓路
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  const content = (header.nextElementSibling?.classList.contains('list-content')
    ? header.nextElementSibling
    : header.closest('.list-item')?.querySelector('.list-content')) || header.nextElementSibling;
  const chevron = header.querySelector('.icon-chevron-list');
  const workshopItem = header.closest('.list-item');

  // 標題（與手機國旗列）transform 在收合「開始」就反向滑回，與 content 收合並行 = 鏡像 open
  // （open 時 .active 一加，title 就跟 content 同步滑出）。原本這兩個位移綁 .active，而 .active 延到
  // onComplete 才移除 → 收起時 title 等 content 收完(~0.5s)才滑回(~0.3s 尾巴)＝開合不對稱（user 2026-06-15
  // probe 證 close 多 ~230ms 尾）。在此 inline 反向觸發同一條 CSS transition(DUR.fast) 提前並行；
  // .active 仍保留到 onComplete（背景 / sticky / 副標收合時序不變）。onComplete 清 inline，此時 .active
  // 已移除、CSS 同為原位（title translateX0 / meta padding0）→ 清 inline 不跳動。
  const titleEl = /** @type {HTMLElement|null} */ (header.querySelector(':scope > div:first-child'));
  const metaMobileEl = /** @type {HTMLElement|null} */ (header.querySelector('.list-header-meta-mobile'));
  if (titleEl) titleEl.style.transform = 'translateX(0)';
  if (metaMobileEl) metaMobileEl.style.paddingLeft = '0';

  header.dataset.collapsing = 'true';
  // 收合動畫開始前先把 overflow 切回 hidden — 否則 open 階段設的 overflow:visible 還在，
  // tween height:0 時子元素（如 album 縮圖、gallery 圖）會因 visible 飄在自然位置不被裁切，
  // 視覺上「容器縮起來但內容卡在原位」直到 onComplete 才瞬間消失
  setContentOverflow(content, 'hidden');

  // 收合「靠底部的 item」會跳：footer-safe 開著的 item 必停在 ≈maxScroll，content 縮 → 文件變矮 → 新 maxScroll < 現 scrollY
  //   → 瀏覽器把 scrollY clamp 到新 maxScroll → 整個 section「跳」上來（user 2026-06-28）。
  // 對策（mirror open 的「邊捲邊展開」）：self-close 時與收合**同步、同 duration/ease** 往上捲到「收合後的 maxScroll」，
  //   讓 footer 一路貼著視窗底、scrollY 全程 ≤ maxScroll → 不 clamp、section 不跳（視覺＝往下收、footer 不動）。
  //   只在「確實接近底部(postMax < 現 scrollY)」才捲；中段 item 收合在底部以上、postMax ≥ scrollY → 不捲。
  //   scrollFollow 只給 self-close（開新 item 的 close-others 不捲，落點由隨後的 proceedOpen 重算）。
  if (restoreScroll != null) {
    // 自關：收合時同步捲回「打開前」的位置（proceedOpen 記的 this._preOpenScroll＝全收合座標系）。往回通常是往上
    //   （開 item 的對齊捲動多半往下捲過）＝一路 ≤ maxScroll、不觸底部 clamp。取代 scrollFollow（那只防「靠底 item
    //   收合 clamp 跳」）。box-path 捲 scroller、window-path 捲 window，同 open 記錄的路徑。
    //   仍 clamp 到「收合後」postMax（同 scrollFollow 算法）：記錄後版面可能變矮（開著時手動收合上方年份組、
    //   舊 spacer 殘留等）→ 超標的還原值會在 onComplete 清 spacer 時被瀏覽器瞬間 clamp＝跳；base case 不受影響（min 不動）。
    const collapseAmount = content.getBoundingClientRect().height;
    const scroller = getScrollableBox(header);
    if (scroller) {
      const sp = /** @type {HTMLElement | null} */ (scroller.querySelector(':scope > .box-scroll-spacer'));
      const spacerH = sp ? sp.getBoundingClientRect().height : 0;
      const target = Math.min(restoreScroll, Math.max(0, scroller.scrollHeight - collapseAmount - spacerH - scroller.clientHeight));
      if (Math.abs(target - scroller.scrollTop) > 1) gsap.to(scroller, { scrollTop: target, duration, ease: EASE.exitSoft, overwrite: true });
    } else {
      const target = Math.min(restoreScroll, Math.max(0, document.documentElement.scrollHeight - docShrinkAfterCollapse(content, collapseAmount) - window.innerHeight));
      if (Math.abs(target - window.scrollY) > 1) scrollWindowNoSnap(target, { duration, ease: EASE.exitSoft });
    }
  } else if (scrollFollow) {
    const collapseAmount = content.getBoundingClientRect().height;
    // 桌面 inner-scroll：收合靠底 item → scroller 變矮 → scroller.scrollTop 被 clamp → 跳；同步往上捲 scroller（footer/snap 不在
    //   scroller）。手機（<768）與矮橫向拆 frame：原 window scrollFollow（footer 在 window 文件底）。
    const scroller = getScrollableBox(header);
    if (scroller) {
      // postMax 須一併扣掉「一律對齊頂部」的底部 spacer（收合後 onComplete 會把 spacer 歸零）→ 捲到的落點 = 清掉 spacer 後的真 maxScroll，
      //   scrollTop 先到那 → onComplete 清 spacer 時 scrollTop ≤ 新 maxScroll、不 clamp 跳。
      const sp = /** @type {HTMLElement | null} */ (scroller.querySelector(':scope > .box-scroll-spacer'));
      const spacerH = sp ? sp.getBoundingClientRect().height : 0;
      const postMax = Math.max(0, scroller.scrollHeight - collapseAmount - spacerH - scroller.clientHeight);
      // 用 gsap（非 native scrollTo smooth）：native smooth 不受序列鎖（listAnimating）追蹤、會「活」過 onComplete →
      //   緊接的 re-open gsap 捲動跟殘留的 native smooth 互搶 → 內容「往上縮一下又突然正常」（只有觸發 scrollFollow 的
      //   靠底 item＝最後一筆中招，user 2026-06-30）。gsap 同 duration/ease + overwrite → 收進序列、re-open 前必被 overwrite。
      if (postMax < scroller.scrollTop - 1) gsap.to(scroller, { scrollTop: postMax, duration, ease: EASE.exitSoft, overwrite: true });
    } else {
      const postMax = Math.max(0, document.documentElement.scrollHeight - docShrinkAfterCollapse(content, collapseAmount) - window.innerHeight);
      if (postMax < window.scrollY - 1) scrollWindowNoSnap(postMax, { duration, ease: EASE.exitSoft });
    }
  }

  gsap.to(content, {
    height: 0,
    duration,
    ease: EASE.exitSoft,
    onComplete: () => {
      // collapse 完成才移除 .active（背景/sticky/副標收合的持久態都靠它）；title/meta 位移已在收合開始時
      // inline 反向滑回（與 content 並行，見上）→ 移除 .active 後 CSS 同為原位，清 inline 不跳動
      header.classList.remove('active');
      content.setAttribute('inert', ''); // 無障礙：收合完成 → 內容移出 tab 順序
      if (titleEl) titleEl.style.transform = '';
      if (metaMobileEl) metaMobileEl.style.paddingLeft = '';
      // title translateX 復位後 0.3s 才到位，等 transition 結束再 dispatch 讓 marquee 重新測寬（九輪：延到序列完＋DOM 乾淨）
      dispatchGalleryCheckWhenIdle(workshopItem, 320);
      // sticky-pin observer 跟著 active state 走：close 後不需偵測 pinned（header 已不 sticky）
      detachStickyPinObserver(header);
      SCCDHelpers.setInlineBg(header, '');
      SCCDHelpers.setInlineBg(content, '');
      if (workshopItem) {
        SCCDHelpers.setInlineBg(workshopItem, '');
        workshopItem.style.removeProperty('--item-color');
        workshopItem.style.removeProperty('--item-color-deep');
      }
      delete header.dataset.accentHex;
      delete header.dataset.collapsing;
      delete header.dataset.dimmed;
      // 「一律對齊頂部」spacer：self-close 收完才清（scrollFollow→scrollTop 帶到 postMax、restoreScroll→帶到打開前位置，
      //   兩者都 ≤ 清掉後 maxScroll → 不跳）。close-others（兩旗標皆無）不清，交給隨後的 proceedOpen 重算（避免多一次 clamp）。
      if (scrollFollow || restoreScroll != null) resetBoxSpacer(header);
      // cursor 若仍在 header 上補回 hover bg（mouseenter 不會 re-fire）
      if (header.matches(':hover')) {
        const refill = pickAccent(header);
        SCCDHelpers.setInlineBg(header, refill);
        header.dataset.accentHex = refill;
      }
      resolveDone();
    }
  });
  if (chevron) gsap.to(chevron, { rotation: -90, duration: DUR.fast });  // close → 朝下（-90=下；90=上）
  return done;
}

function initListHeaderAccordion() {
  const workshopHeaders = /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.list-header'));

  if (workshopHeaders.length === 0) return;

  workshopHeaders.forEach(header => {
    if (header.dataset.accordionInit) return;
    // 永遠展開的 list-item（如 permanent exhibitions）— 跳過所有 accordion 行為
    // 否則下方 gsap.set(content, height:0) 會把預設可見的 list-content 強制收起
    if (header.closest('.list-item')?.hasAttribute('data-no-accordion')) return;
    header.dataset.accordionInit = '1';

    // 無障礙：鍵盤展開觸發改用 header 內的 <button class="list-header-toggle">（template 產生、原生可鍵盤聚焦 +
    // 帶 aria-expanded/aria-label）。.list-header 本身維持普通 <div>（滑鼠點整列展開靠下方 click handler），
    // 刻意不設 role=button——否則它內含 share <button> 會變「按鈕內嵌按鈕」(nested-interactive + button-name fail,
    // axe 4.1.2)。toggle button 的 click 冒泡到此 header handler、共用同一條展開邏輯；aria-expanded 在 click
    // handler 內同步到 toggle button。

    // Initialization: Ensure content is hidden properly for GSAP
    // nextElementSibling may be the flex wrapper; fall back to .list-content in parent
    const content = (header.nextElementSibling?.classList.contains('list-content')
      ? header.nextElementSibling
      : header.closest('.list-item')?.querySelector('.list-content')) || header.nextElementSibling;
    // 八輪 Part 1-B：初始收合態直寫 inline（非 gsap.set）＝零 computed 讀、免逐 header 全頁 recalc（切分頁 build 窗省 task）；
    //   開合仍走 gsap.to(height) 讀 inline 起點接手。content 可能為 null（防禦）。
    // ⚠️ 出生即展開的 header（legal zebra 預設全開＝HTML 烙 .active + height:auto/overflow:visible）跳過：
    //   別把它強制收回，也不 inert（內容可見要進 tab 順序）。
    if (content && !header.classList.contains('active')) {
      const c = /** @type {HTMLElement} */ (content); c.style.height = '0px'; setContentOverflow(c, 'hidden');
      // 無障礙：收合的 list-content 是 height:0 overflow:hidden（非 display:none）→ 內部 ref/share/gallery
      // 仍在 Tab 順序＝收合時 Tab 會落到看不見的元素。inert 把收合內容移出 tab 與 a11y 樹，open 時移除。
      content.setAttribute('inert', '');
    }

    // Hover: 未展開時顯示隨機色，展開後 hover 不改色
    // collapsing flag 防止收合動畫期間 cursor 離開時清掉 inline bg → 字色 flicker
    // opening flag 同理：兩段式「先收舊的」期間 header 還沒 .active 但已選定要開，cursor 離開別清掉 hover bg
    header.addEventListener('mouseenter', function() {
      // ⚠️捲動造成的 hover（滑鼠沒動、內容在 cursor 底下位移，如打開短 list 捲到頂）不算數：否則會把剛打開 item 的
      //    accent 拔掉、改上色到「被捲到 cursor 下」的別的 item（user 2026-09-04）。同 hover-dim 的 move-guard
      //    訊號：host section 有 .hover-dim-suppress（section-switch-helpers.initHoverDimMoveGuard 捲動掛、真 pointermove 才解）→ 跳過。
      if (this.closest('#activities-content-section, #admission-content-section')?.classList.contains('hover-dim-suppress')) return;
      if (!this.classList.contains('active') && !this.dataset.collapsing && !this.dataset.opening) {
        const color = pickAccent(this);
        SCCDHelpers.setInlineBg(this, color);
        this.dataset.accentHex = color;
        dimOpenItemForHover(this);  // hover 別的 item → 已展開 item 退回斑馬底色
      }
    });
    header.addEventListener('mouseleave', function() {
      if (!this.classList.contains('active') && !this.dataset.collapsing && !this.dataset.opening) {
        SCCDHelpers.setInlineBg(this, '');
        delete this.dataset.accentHex;
        restoreDimmedOpenItem();  // 離開 → 還原展開 item 的 accent
      }
    });

    header.addEventListener('click', function(e) {
      if (/** @type {HTMLElement} */ (e.target).closest('[data-share-btn]')) return;
      if (listAnimating) return;  // 兩段式收/開序列進行中，忽略點擊避免 race（連點不同 item）
      const content = /** @type {HTMLElement} */ ((this.nextElementSibling?.classList.contains('list-content')
        ? this.nextElementSibling
        : this.closest('.list-item')?.querySelector('.list-content')) || this.nextElementSibling);
      const chevron = this.querySelector('.icon-chevron-list');

      // 先判斷狀態再決定動作 — close path 不可在這裡先移除 .active
      // （否則 title transform transition 立刻啟動，違反「先收起再 title 左移」順序）
      // close: 由 closeListHeader 在 onComplete 移除 .active
      const wasActive = this.classList.contains('active');
      const isActive = !wasActive;
      this.querySelector('.list-header-toggle')?.setAttribute('aria-expanded', String(isActive)); // 無障礙：報讀展開狀態（在 toggle button 上）
      // open：.active 延到 proceedOpen（真正展開時）才加。兩段式「先收回舊的 ~0.4s」期間，若此刻就 add .active，
      // 副標會立刻收合（lectures：.active 即收）→ header 縮成矮的彩色短條、但內容還沒展開＝user 看到「click 當下
      // 彩色比 hover 矮一截」。改用 dataset.opening 標記，期間 header 維持 hover 樣子；proceedOpen 才 add .active
      // ＝副標收合與內容展開同時發生（連貫）。
      if (isActive) this.dataset.opening = '1';

      const workshopItem = /** @type {HTMLElement | null} */ (this.closest('.list-item'));
      if (isActive) {
        if (workshopItem) loadDeferredMedia(workshopItem);
        markAccordionBusy(1800);   // 六輪 2-A：開序列（收舊→對齊→展開）全程 idle builder 讓路，寬鬆蓋過
        // 磁吸提早在「收舊項之前」就鎖掉（原本在 proceedOpen＝舊項收完才鎖）：收合期間文件高度
        // 逐幀變化，mandatory snap 會邊收邊微調 scrollY＝畫面顫動才展開（user 2026-07-09，
        // headless A/B 實證：早鎖後收合期振盪歸零）。桌面 inner-scroll（box 捲、snap 在 window）不需鎖。
        if (!getScrollableBox(this)) lockSnapOff();
        // chevron 立刻轉（鏡像 closeListHeader 的同步轉法）：原本寫在 proceedOpen 內 →
        // 開新 item 時 proceedOpen 要等「其他已展開 item 收回」(DUR.base) 才跑，chevron 因此延遲才轉，
        // 但收起是 click 當下就轉＝兩邊不對稱（user 2026-06-15）。內容兩段式展開邏輯不動，只把 chevron 提前。
        if (chevron) gsap.to(chevron, { rotation: 90, duration: DUR.fast });  // open → 朝上（90=上）
        // 一次只開一個：開啟前先關掉同 panel 內其他展開中的 accordion；legal zebra 例外＝可同時多開、預設全開（user 2026-10-27）
        // 非 activities 頁面（如 admission detail）無 .activities-panel，fallback 到 document
        const scope = this.closest('.activities-panel') || document;
        const others = this.closest('.legal-zebra') ? [] : [...scope.querySelectorAll('.list-header.active')].filter(o => o !== this);

        // navigateToItem (ref/deep-link) 在 click 此 header 前已自己 scroll 對齊好 item → 標記 skipOpenScroll，
        // 跳過 proceedOpen 內的開啟捲動（deep-link 是全新 panel、上方無展開，已對齊好不要再動）。
        // legal zebra 一律不對齊頂部（user 2026-10-03）
        const skipOpenScroll = this.dataset.skipOpenScroll === '1' || !!this.closest('.legal-zebra');
        delete this.dataset.skipOpenScroll;

        // navigateToItem 的 box 路徑（deep-link / ref 按鈕）：①對齊捲動完成才展開——原本無 others 時
        //   展開與對齊並行，deep-link 從 section 頂捲一大段、title 區（share btn/國旗）殘影疊在展開內容上
        //   （user 2026-09-10）；改走與「開新關舊」相同的兩段式。②自關時留在原位（header 保持 pin 線）——
        //   deep-link 的「打開前位置」＝section 頂，restore 會整段捲回頂部；改記對齊後位置＝自關不位移。
        const deepOpen = this.dataset.deepOpen === '1';
        delete this.dataset.deepOpen;

        // === 開 item 對齊 + search bar 處理（2026-06-09 重構）===
        // 兩段式：先「動畫收回」其他已展開 item → 收完才量 header 落點 → 捲到 pin 線 + 平滑收 search bar + 展開。
        //
        // search bar 改兩點（user 2026-06-09）：① 平滑收（走 CSS 0.3s transition，不再 transition:none 瞬間收）
        //   ② 不鎖死——開啟後 scroll-up 仍可由 activities-search.js 還原 search bar（捲動驅動，非永久鎖收）。
        // 對齊不變式：targetScrollY = headerDocTop − stickyTop 對 search bar 收合「不變」——收 bar 會讓 header 的
        //   doc 位置與 pin 線同步上移一個 searchInner 高，相減抵消。所以用「當前 bar 狀態」量測即正確，量完才收 bar，
        //   header 靠 document flow 自然滑到收合後 pin 線（不需 transition:none、不需凍結 pin 線、不需事後校正）。
        //   ⇒ 順序＝先量當前態 → 再平滑加 bar-hidden。
        // admission 無 .activities-filter-bar → activeFilterBar=null skip 收 bar，stickyTop 走 fallback 200。
        const activeFilterBar = /** @type {HTMLElement | null} */ (this.closest('.activities-panel')?.querySelector('.activities-filter-bar'));
        const self = this;
        listAnimating = true;  // 鎖住：兩段式序列期間忽略新點擊，避免連點 race

        const proceedOpen = () => {
          markAccordionBusy(1500);   // 六輪 2-A：對齊捲動＋展開段再刷新一次讓路窗口
          // 真正展開才轉 .active：副標收合（lectures .active 即收）與內容展開同時發生＝連貫，
          // 避免「先 active 收副標縮短 → 等收舊的 0.4s → 才展開」中間露出矮的彩色短條（見 click 處註解）。
          // deepOpen 例外：.active 延到「捲到位、補差完」才加——起跑就加的話，副標收合/title 位移的 CSS
          // transition 在畫面外播掉，捲到 item 時早收完＝user 看不到收合動畫（user 2026-09-10「講座 deep link
          // 也要先讓 title 的副標收起」）。落地後才加 .active → 收合可見地播 0.3s → 再展開（見下 deepOpen 序列）。
          if (!deepOpen) {
            self.classList.add('active');
            content.removeAttribute('inert'); // 無障礙：展開 → 內容回到 tab 順序（gallery/ref 可聚焦）
          }
          delete self.dataset.opening;
          // point 3 修：已收回的 others 副標剛移除 .active 正走 0.3s 重新展開 → snap 定高，否則量測差一個副標高
          others.forEach(snapSubtitleHeight);

          // 桌面 inner-scroll（2026-06-29）：捲動在右欄 .inner-scroll-scroll-col（snap 在 window、不在 scroller）→
          //   **不** clampBelowFooter（footer 在 frame 外、捲 scroller 不可能露）、**不** temp-expand 量 footer。
          //   手機（<768）與矮橫向拆 frame（box 不可捲）走原 window 邏輯：真實量測 clampBelowFooter + scrollWindowNoSnap。
          //   lockSnapOff 已提前到 click 當下（收舊項之前）鎖，這裡不重複。
          const innerScroller = getScrollableBox(self);
          // 記「打開前」的捲動位置 → 自關時捲回這裡（user 2026-09-06）：開 item 的對齊捲動只為看內容，
          //   關閉後應還原整頁閱讀進度、不把使用者留在被推下去的位置（見 closeListHeader restoreScroll）。
          //   記錄點在 proceedOpen（不在 click 當下）：開 A→直接點開 B 的鏈式操作，click 時 A 還展開著、
          //   記到的位置含 A 內容高 → 自關 B 還原會落錯位＋超出收合後 maxScroll。等 close-others 收完
          //   （全收合座標系）才記，正是自關後版面的座標、恆合法。無其他展開項時 proceedOpen 同步跑＝與 click 當下等值。
          //   deepOpen 不記（null → 自關走 scrollFollow＝原地收合、僅防靠底 clamp 跳）：deep-link 的打開前位置
          //   ＝section 頂（restore 會整段捲回頂）；且 cv:auto 下記任何「絕對捲動值」都會因上方 item
          //   估高→實高的版面位移變 stale（user 2026-09-10「關閉時卡片頂上去、沒跟年份對齊」）。
          /** @type {any} */ (self)._preOpenScroll = deepOpen ? null : (innerScroller ? innerScroller.scrollTop : window.scrollY);
          // window path（手機/矮橫向）補記「記錄當下 bar 佔的 flow 高」：bar 在清單上方，顯隱切換＝下方內容
          //   整段位移一個 searchInner 高 → 自關還原時若 bar 顯隱態與記錄時不同，落點差一個 bar 高
          //   （user 2026-09-10「收起的時候應該要算上 search bar 的位置」）。自關側用差值補正（見 click 自關分支）。
          /** @type {any} */ (self)._preOpenBar = innerScroller ? null : activeFilterBar;
          /** @type {any} */ (self)._preOpenBarH = (!innerScroller && activeFilterBar && !activeFilterBar.classList.contains('bar-hidden'))
            ? (/** @type {HTMLElement | null} */ (activeFilterBar.querySelector('.activities-search-inner'))?.offsetHeight || 0)
            : 0;
          let openBoxTarget = null;  // 桌面：開合捲動目標，給 content 展開 onComplete 收齊對位（見下）用

          // Open - header / content 都保留 100% accent；ref 用對應 deep 色。**先上色**（兩段式 staged 捲動期間 header 已是
          // accent，不會「對齊捲動時還透明/hover、捲完才上色」閃一下）。content height:0 不可見，content/item 底色一起設無妨。
          // workshopItem 也染同色：sticky header 與 content 在 fractional pixel 位置會出現 1-2px paint 縫，父層 .list-item 連續底色蓋縫。
          const color = pickAccent(self, self.dataset.accentHex);
          self.dataset.accentHex = color;
          SCCDHelpers.setInlineBg(self, color);
          SCCDHelpers.setInlineBg(content, color);
          const deep = ACCENT_TO_DEEP[color] || color;
          if (workshopItem) {
            SCCDHelpers.setInlineBg(workshopItem, color);
            workshopItem.style.setProperty('--item-color', color);
            workshopItem.style.setProperty('--item-color-deep', deep);
          }

          // === 對齊捲動 === alignDone：真的有捲時換成 tween 的 Promise，否則維持已 resolve（立即可展開）。
          let alignDone = Promise.resolve();
          if (!skipOpenScroll) {
            const stickyTop = getListStickyTop(self);  // = --list-header-sticky-top（桌面 = clearance+filterBarH，scroller 內偏移）
            if (innerScroller) {
              // ★「開的 item 一律對齊頂部」(user 2026-06-30)：捲 scroller 讓 header 對齊 sticky 線（filter bar 正下方）。短 list
              //   內容填不滿 box → 光捲動到不了頂 → box 末尾放 spacer 補捲動空間（下方留白）。**寬鬆策略**：開時 spacer 給足夠大
              //   (targetTop+clientHeight) → 保證展開動畫全程 maxScroll≥targetTop、GSAP 平滑捲到頂不被夾短；
              //   content onComplete 再把 spacer 修剪成「剛好」(長 list=0、短 list 留剛好) 並收齊對位（見下）。
              //   ⚠️ 不用「temp-expand 量精確 spacer」：開合當下其他 item 副標/圖還在 settle，量到的 maxScroll 不準 → spacer 偏小。
              const spacer = getBoxSpacer(innerScroller);
              const headerInScroller = self.getBoundingClientRect().top - innerScroller.getBoundingClientRect().top + innerScroller.scrollTop;
              const targetTop = Math.max(0, Math.round(headerInScroller - stickyTop));
              openBoxTarget = targetTop;                                       // 給 content onComplete 收齊 + 修剪 spacer 用
              spacer.style.height = (targetTop + innerScroller.clientHeight) + 'px';  // 寬鬆上限（onComplete 修剪成剛好）
              if (Math.abs(targetTop - innerScroller.scrollTop) > 1) {
                alignDone = new Promise(res => gsap.to(innerScroller, { scrollTop: targetTop, duration: DUR.medium, ease: EASE.enterSoft, overwrite: true, onComplete: res }));
              }
            } else {
              // 手機修正（user 2026-06-24）：手機 bar 非 sticky、pin 線(8rem)不隨 bar 動 → 預先扣掉「即將收起」的 searchInner 高。
              const barInner = activeFilterBar && !activeFilterBar.classList.contains('bar-hidden')
                ? (/** @type {HTMLElement | null} */ (activeFilterBar.querySelector('.activities-search-inner'))?.offsetHeight || 0)
                : 0;
              // 補償條件看 bar 是否 sticky 而非寬度：sticky（桌面）收合時 pin 線與 header 同步上移＝不變式成立、免補；
              // 非 sticky（手機 portrait ＋ 矮橫向拆 frame 的 static bar）收合只動 header → 要預扣，
              // 否則量完才收 bar 內容整段上滑鑽進 pinned title 底下（user 2026-07-04 矮橫向報此症）。
              const barSticky = activeFilterBar && getComputedStyle(activeFilterBar).position === 'sticky';
              const barCollapseDelta = barSticky ? 0 : barInner;
              const headerDocTop = self.getBoundingClientRect().top + window.scrollY;
              const alignTop = Math.max(0, Math.round(headerDocTop - stickyTop - barCollapseDelta));
              // 短清單被 clamp 夾短時 alignWithBottomSpacer 補底部 spacer 直達 pin 線（見該 helper 註解；不能靠高度預測——
              // 低估會把落點夾成「往上捲」、反觸發 activities-search 的 scroll-up 還原 search bar）；footerShift −barInner 補 bar 收合。
              // 有 spacer 可補（host＝.inner-scroll-scroll-col）＝落點恆為 alignTop → spacer 照「收合態」量（寬鬆）：照展開後量的話，
              //   內容還沒長高前文件比較矮、捲動被夾在舊 maxScroll，等內容長夠才一次跳上去（user 2026-11-11「title 往上了但會閃一下」）。
              //   展開完的收齊 pass（content onComplete）會把 spacer 修回剛好。
              // 沒 host（alumni 等，只能 clamp）才暫撐開 content 量「展開後」的真 footer 再收回（不被 min-height:100vh 留白騙）。
              let targetScrollY;
              if (self.closest('.inner-scroll-scroll-col')) {
                targetScrollY = alignWithBottomSpacer(self, alignTop, -barInner);
              } else {
                gsap.set(content, { height: 'auto' });
                targetScrollY = alignWithBottomSpacer(self, alignTop, -barInner);
                gsap.set(content, { height: 0 });
              }
              if (Math.abs(targetScrollY - window.scrollY) > 1) {
                alignDone = new Promise(res => scrollWindowNoSnap(targetScrollY, { duration: DUR.medium, ease: EASE.enterSoft, onComplete: res }));
              }
            }
          }

          // 量測「之後」才平滑收 search bar（走 CSS 0.3s transition）。不鎖死 → scroll-up 由 activities-search.js 還原。
          // 桌面 inner-scroll 也收（user 2026-06-30「開 item 就收起搜尋列、往上滑才叫回」）：bar 是 sticky，收合讓
          //   header flow 位置與 pin 線同步上移一個 searchInner 高 → 量測在前(line 524)的 targetTop 不變式仍成立、開的
          //   item 維持對齊（與手機 doc-flow 同理）。show 半邊由 colScrollHandler 只在 scroll-up 移除 bar-hidden 接管。
          if (activeFilterBar) activeFilterBar.classList.add('bar-hidden');

          // 展開內容（height 0→auto）。抽成函式以支援兩段式：開新 item 時等對齊捲完才跑。
          const doExpand = () => {
            // chevron 先於縮圖：展開前同步量本 item 的 gallery chevron（估寬 ≤1300 沒預渲染的漏網），
            // 不等序列完 idle 的 gallery:check——縮圖收合時多半已載完，等它＝展開先見圖、chevron 晚 ~1s 才冒
            workshopItem?.dispatchEvent(new Event('gallery:open'));
            const { shownH, dur } = measureExpand(content, innerScroller);
            markAccordionBusy(dur * 1000 + 300);   // 展開可到 MOTION.MAX，proceedOpen 的 1500 蓋不滿
            gsap.to(content, {
              height: shownH, duration: dur, ease: EASE.enter,
              onComplete: () => {
                content.style.height = 'auto';
                clearExpandShift(content);
                setContentOverflow(content, 'visible');
                // 開啟序列（含下方收齊補捲）整段跑完才發 list:opened：deep-link 導航等它解除操作鎖（deeplink-lock.js）
                const opened = () => self.dispatchEvent(new Event('list:opened'));
                let settling = false;
                // 桌面 inner-scroll：content 展開完 maxScroll 才定案 → 把寬鬆 spacer 修剪成「剛好」(長 list=0) 並收齊對位。
                // 收齊目標「當下重量」不用 openBoxTarget：cv:auto 下對齊捲動途中上方 item 估高→實高版面位移，
                // 開跑前算的值會 stale（deep-link 長距離明顯＝header 沒貼 pin 線，user 2026-09-10）。錨點用
                // .list-item（header .active 已 sticky、pinned 時 rect.top 被 clamp 量不準；item 盒不 pin、頂＝header 自然位）。
                if (innerScroller && openBoxTarget !== null) {
                  const anchor = workshopItem || self;
                  const target = Math.max(0, Math.round(anchor.getBoundingClientRect().top - innerScroller.getBoundingClientRect().top + innerScroller.scrollTop - getListStickyTop(self)));
                  const sp = getBoxSpacer(innerScroller);
                  const maxNoSpacer = innerScroller.scrollHeight - sp.getBoundingClientRect().height - innerScroller.clientHeight;
                  sp.style.height = Math.max(0, Math.round(target - maxNoSpacer)) + 'px';
                  innerScroller.scrollTop = target;
                } else if (!innerScroller && !self.closest('.legal-zebra')) {
                  // window path（手機/矮橫向）收齊（2026-09-10 user 實機「上面的 list 露出國旗/一點灰 zebra」）：
                  // cv:auto 估高→實高位移讓對齊落點差幾~幾十 px，沒貼到 pin 線 → sentinel 不判 pinned →
                  // 手機 header blocker 不開、上一 item 尾巴露在 header 上方。展開完重量一次、差 >1px 短 tween
                  // 補到 pin 線（鏡射上方 box 收齊；錨點同用 .list-item 盒 pin-safe）。
                  // legal zebra 排除（user 2026-09-10「進場自動展開只要打開、不要捲」）：autoOpenZebra 的
                  // skipOpenScroll 開啟沒對齊過，這裡收齊會反把頁面捲去對齊每列＝進場連捲兩次；且 legal
                  // 無 data-lazy-list/cv:auto＝無估高漂移，手動開啟的對齊捲動本來就準、不需補。
                  const anchor = workshopItem || self;
                  const fresh = alignWithBottomSpacer(anchor, Math.max(0, Math.round(anchor.getBoundingClientRect().top + window.scrollY - getListStickyTop(self))));
                  if (Math.abs(fresh - window.scrollY) > 1) {
                    markAccordionBusy(800);   // 補差捲動不觸發方向式 bar 開合（activities-search busy gate）
                    settling = true;
                    scrollWindowNoSnap(fresh, { duration: DUR.fast, ease: EASE.enterSoft, onComplete: opened });
                  }
                }
                dispatchGalleryCheckWhenIdle(workshopItem);   // 九輪 Part 3：延到序列完＋DOM 乾淨才派發
                listAnimating = false;  // 序列完成解鎖
                if (!settling) opened();
              }
            });
            // sticky-pin observer: 開展瞬間就 attach（header 在自然位置 ratio=1 → 不 pinned）；之後滾過 sticky 線 IO 才加 .is-pinned
            attachStickyPinObserver(self);
          };

          // lectures 副標「先收合再展開內容」(user 2026-08-31，不同時進行)：副標 grid-rows collapse ~DUR.fast(0.3s)
          //   等它收完才 doExpand。只 lectures 收副標(lists.css #panel-lectures scope)→其他 section 無此延遲。
          const subtitleFirst = self.closest('#panel-lectures') && self.querySelector('.list-subtitles');
          const subtitleDone = subtitleFirst ? new Promise(res => setTimeout(res, DUR.fast * 1000 + 30)) : Promise.resolve();

          // deepOpen 對齊補差 pass：長距離對齊捲動途中，cv:auto 上方 item 估高→實高版面位移 → 捲到的
          //   targetTop 已 stale（header 沒貼 pin 線就展開，user 2026-09-10「展開的還是有差」）。捲完重量一次、
          //   短 tween 補差後才展開；錨點用 .list-item（同 onComplete 收齊，pin-safe）。手動開啟捲距短（目標
          //   在視窗內＝周邊 item 已渲染）無此漂移，不加 pass。
          const settleAlignFresh = () => new Promise((res) => {
            if (!innerScroller || openBoxTarget === null) { res(undefined); return; }
            const anchor = workshopItem || self;
            const fresh = Math.max(0, Math.round(anchor.getBoundingClientRect().top - innerScroller.getBoundingClientRect().top + innerScroller.scrollTop - getListStickyTop(self)));
            openBoxTarget = fresh;
            if (Math.abs(fresh - innerScroller.scrollTop) <= 1) { res(undefined); return; }
            const spacer = getBoxSpacer(innerScroller);
            const need = fresh + innerScroller.clientHeight;
            if ((parseFloat(spacer.style.height) || 0) < need) spacer.style.height = need + 'px';
            gsap.to(innerScroller, { scrollTop: fresh, duration: DUR.fast, ease: EASE.enterSoft, overwrite: true, onComplete: () => res(undefined) });
          });

          // 兩段式（user 2026-06-30）：開新 item（剛動畫收回其他展開項）時「先捲對齊 → 捲完才展開」，不那麼 rush、較順；
          //   無其他展開項（自開 / 同一筆 re-open）維持「對齊捲動與展開並行」（原行為、較即時）。
          //   deepOpen（deep-link/ref）：對齊 → 補差 → 才加 .active（副標收合/title 位移在視窗內可見地播，
          //   見上 .active 處註解）→ 等收合（lectures 0.3s）→ 展開。
          if (deepOpen) {
            alignDone.then(settleAlignFresh).then(() => {
              markAccordionBusy(1200);   // 序列比一般開啟長（align+收合+展開），續讓 idle builder 讓路
              self.classList.add('active');
              content.removeAttribute('inert');
              setTimeout(doExpand, subtitleFirst ? DUR.fast * 1000 + 30 : 0);
            });
          } else if (others.length) {
            Promise.all([alignDone, subtitleDone]).then(doExpand);
          } else subtitleDone.then(doExpand);
        };

        // 先「動畫收回」其他已展開 item（DUR.base，比自關 DUR.medium 短，序列不拖）→ 全部收完才 proceedOpen。
        if (others.length) {
          Promise.all(others.map(other => closeListHeader(other, { duration: DUR.base }))).then(proceedOpen);
        } else {
          proceedOpen();
        }
      } else {
        listAnimating = true;
        // 自關 item → unlockSnap 交回 mandatory。開新 item 走的是上面「close others → proceedOpen」路徑、不經這裡
        // （proceedOpen 會重新 lockSnapOff），故只有「使用者自己關掉」才在這裡解鎖。
        // 捲回打開前的位置（this._preOpenScroll，open branch 記）；極端邊界沒記到 → 退回 scrollFollow 防靠底跳。
        const selfAny = /** @type {any} */ (this);
        let restoreTo = selfAny._preOpenScroll;
        // window path bar flow 高差補正（見 proceedOpen _preOpenBarH 註解）：bar 現在的 flow 高 − 記錄時的 →
        //   加進落點（bar 變矮＝內容整段上移＝同一內容點的 scrollY 變小）。顯隱態相同時差值 0＝不動。
        const _bar = selfAny._preOpenBar;
        if (restoreTo != null && _bar) {
          const nowH = _bar.classList.contains('bar-hidden') ? 0
            : (/** @type {HTMLElement | null} */ (_bar.querySelector('.activities-search-inner'))?.offsetHeight || 0);
          restoreTo += nowH - (selfAny._preOpenBarH || 0);
        }
        delete selfAny._preOpenScroll;
        delete selfAny._preOpenBar;
        delete selfAny._preOpenBarH;
        closeListHeader(this, restoreTo != null ? { restoreScroll: restoreTo } : { scrollFollow: true })
          .then(() => { listAnimating = false; unlockSnap(); });
      }
    });
  });
}

/**
 * Main export function
 */
export function initListAccordion() {
  listAnimating = false;  // module 常駐記憶體：頁面 init 時重置鎖，避免上次離頁時序列未完成殘留 true 卡死
  clearStaleOpeningFlags();
  initListYearToggle();
  initListHeaderAccordion();
}
