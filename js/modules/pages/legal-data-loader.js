/**
 * Legal Data Loader
 * 讀取 legal 頁（regulations / support / sitemap）的後台資料並渲染。
 *
 * 資料只存「內容」不存樣式：內文是富文本 HTML（後台 WYSIWYG 產的乾淨 <p>/<ul>/<a>，無樣式 class）
 * → 老師可自由增減 bullet / 加連結粗體。編號與排版全由本檔 + legal.css 負責。
 * 後台結構（2026-10-04 整理，scripts/migrate-legal-cms.cjs，腳本已刪、見 git 歷史）：每頁一筆 singleton＝頁面說明＋可展開的列；
 *   列共用 標題／最後更新／內文（富文本），文字列另有小節（sections）、規章列另有分類表格。
 *   regulations（規章與政策）＝學系規章表格（reg*）＋政策列（policyRows）；donate＝捐贈項目（rows）。
 */

import { CMS_API_BASE, fetchCmsJson } from '../../config/api.js';
import { loadComingSoon, isComingSoon } from '../../config/coming-soon.js';
import { normalizeBodyHtml } from './activities-data-loader.js';  // 富文本比照 admission-body：自動補 data-zh → ZH 區塊吃 ZH 行距
import { navChipHidden, navChipDur, pickNavDir, NAV_CHIP_SHOWN } from '../ui/scroll-animate.js';
import { prefersReducedMotion } from '../ui/reduce-motion.js';
import { registerPageExit } from '../ui/page-exit.js';
import { initListAccordion, refreshStickyPinObservers } from '../accordions/list-accordion.js';  // zebra 手風琴（Regulations & Policy / Support 共用 admission 那套）
import { revealRows, hideRow, coverZebra, uncoverZebra } from '../ui/list-row-reveal.js';  // rows 進場（CSS transition，同 activities）；hideRow＝per-item 翻上；cover/uncoverZebra＝sitemap 斑馬帶長底色
import { playAdmissionPanelExit, collapseOpenAccordionsInPanel } from './admission-data-loader.js';  // 離頁退場整套沿用 activities（先收 accordion → zebra clip 收 + rows 滑出）
import { loadUiLabels, applyUiLabels } from '../ui/ui-labels.js';  // sitemap 卡片名稱吃 ui_labels（後台改 nav 名稱如 Atlas→World 同步跟上）
import { DUR, EASE, MOTION } from '../ui/motion.js';
import { applyMarqueeOverflow, bindMarqueeReturn } from '../ui/marquee-overflow.js';  // reg 列英中單行過長 marquee（桌面 hover 回彈）
import { registerPageCleanup } from '../ui/page-cleanup.js';
import { sitePath } from '../ui/site-base.js';
import { escapeHtml as esc } from '../ui/escape-html.js';
import { ACCESS_KEYS, ACCESS_KEY_HOWTO } from '../../config/access-keys.js';

// 頁面 route 名 → collection（donate 頁的 SPA route 名歷史上叫 support；後台 collection 已改名 donate 防呆）
const CMS_COLLECTIONS = {
  'regulations': 'regulations',
  'support': 'donate',
};

// 後台是唯一來源：fetch 失敗（CORS / 斷網 / 5xx / 空資料）→ null（頁面只剩標題，不再退本地 JSON，user 2026-10-04）
async function fetchLegalData(pageName) {
  try {
    const data = await fetchCmsJson(`${CMS_API_BASE}/${CMS_COLLECTIONS[pageName]}`);   // singleton 回傳單一物件（非陣列）
    if (!data) throw new Error('empty data');
    return data;
  } catch (err) {
    console.warn(`[legal] CMS fetch failed for ${pageName}:`, err.message);
    return null;
  }
}

// ══════════════════════════════════════════════════════════════════════════
// Zebra 手風琴（Regulations & Policy / Support / Site Map）— 2026-09-09
//   三頁改成 admission announcement 那種「灰白斑馬 + 點開卡片」樣式：手工組最小
//   list-item / list-header / list-content DOM，重用 initListAccordion（hover 隨機
//   accent、點開上色、ref 用 --item-color-deep）＋ 斑馬底色（legal.css .legal-zebra 規則）。
//   副標＝最後更新（user req 7），無國旗、無 share。樣式全走 lists.css 既有基底 + legal.css .legal-zebra。
//
//   entry = { titleEn, titleZh, subtitleEn?, subtitleZh?, bodyHtml }
// ══════════════════════════════════════════════════════════════════════════

function zebraSub(entry) {
  if (!entry.subtitleEn && !entry.subtitleZh) return '';
  return `<div class="legal-zebra-sub">`
    + (entry.subtitleEn ? `<p class="text-s">${esc(entry.subtitleEn)}</p>` : '')
    + (entry.subtitleZh ? `<p class="text-s" data-zh>${esc(entry.subtitleZh)}</p>` : '')
    + `</div>`;
}

// 單一 zebra 手風琴列。idx 決定灰白 parity（連續跨區塊）。title col 是 header 第一子 → list-accordion
// 開啟時對它 translateX（比照 admission）；右側只有 chevron toggle（無 share／國旗）。
// 出生「收合態」（user 2026-09-10）：無 .active、無 inline accent/height——initListAccordion 對非 active
//   header 補 height:0+inert。進出場結構照 activities（user 2026-09-10「先渲染 zebra 再讓 title 出場」）＝
//   兩層分拍：①item 自身 clip-path inset(100%) 藏 zebra 底（進場由下往上揭）②title/chevron 各包
//   .legal-reveal 遮罩＋.list-reveal-row（translateY 110% 藏，revealRows 滑入）；.list-reveal-row class
//   同時讓離頁退場直接吃 playAdmissionPanelExit（activities 同一套）。
function zebraRow(entry, idx) {
  const zebra = idx % 2 === 0 ? ' list-item-zebra' : '';
  // 進場＝完全比照 activities/admission（user 2026-09-12「直接參考 activities 的、別再自己做」）：title 與副標
  //   拆成各自 reveal row（可分拍 stagger），出生都由下（translateY 110%）；per-item 交替方向由 mountZebra 翻
  //   （整筆一致：半數 title+副標一起由上滑入＋底色 box 由上往下揭，半數維持由下）。chevron 結構列維持由下。
  const row = (inner) => `<div class="legal-reveal"><div class="list-reveal-row" style="transform: translateY(110%)">${inner}</div></div>`;
  const sub = zebraSub(entry);
  return `<div class="list-item${zebra}" style="clip-path: inset(100% 0% 0% 0%)">`
    + `<div class="list-header cursor-pointer group flex items-stretch justify-between gap-sm px-sm py-sm">`
    +   `<div class="legal-zebra-titlecol">`
    +     row(
            // 英中各一行不折行（user 2026-12-04「不能換行，chevron 就是要在右邊」）：過長＝同 reg 列 marquee（mountZebra 量）
            // 標題層級 2＝直接在頁名 h1 下（原 h3＝跳級，無障礙自評 Q5）；用 p＋role 不用 h2：h2 標籤會吃到大字中文字型與行距（typography.css）
            `<p class="legal-zebra-title-en legal-reg-line" role="heading" aria-level="2"><span class="legal-reg-mq-inner">${esc(entry.titleEn)}</span></p>`
            + (entry.titleZh ? `<p class="legal-zebra-title-zh legal-reg-line" role="heading" aria-level="2" data-zh><span class="legal-reg-mq-inner">${esc(entry.titleZh)}</span></p>` : '')
          )
    +     (sub ? row(sub) : '')
    +   `</div>`
    +   `<div class="legal-zebra-chevron flex items-start pt-[0.25rem] md:pt-[0.55rem]">`  // chevron 貼英文標題那行（同 activities 右上 icon 群組）
    +     row(
            `<button type="button" class="list-header-toggle flex-shrink-0 self-start" aria-expanded="false" aria-label="展開或收合詳情 Toggle details" style="overflow:clip;height:1.5em;width:1.5em;">`
            + `<div class="flex justify-center items-start w-full h-full"><span class="icon icon-chevron-list icon-s -rotate-90"></span></div>`
            + `</button>`
          )
    +   `</div>`
    + `</div>`
    + `<div class="list-content"><div class="legal-zebra-card">${entry.bodyHtml}</div></div>`
    + `</div>`;
}

// legal 三頁頂部說明段（user 2026-10-04）：粗體 text-s（.legal-page-desc／.legal-map-desc p），桌面 3/4 寬＝admission
// 說明段同一套 grid（grid-12 → desk:col-span-9）。來源：Donate＝support.overview、Regulations＝regulations.pageDesc、
// Site Map＝accessibility_statement.overview。空＝不渲染。
function pageDescInner(en, zh) {
  if (!en && !zh) return '';
  return `<div class="grid-12"><div class="col-span-12 desk:col-span-9">`
    + (en ? `<p>${esc(en)}</p>` : '') + (zh ? `<p data-zh>${esc(zh)}</p>` : '')
    + `</div></div>`;
}
// zebra 頁版：包成出生藏的 reveal row → mountZebra 的 revealRows／離頁 playAdmissionPanelExit 自動帶到（DOM 最前＝最先進場）。
// 外層 .legal-page-desc＝桌面 sticky＋底色＋下留白；遮罩 .legal-reveal 另包一層（留白若在遮罩內，藏起的 row 會露在留白裡）
function zebraPageDesc(en, zh) {
  const inner = pageDescInner(en, zh);
  return inner ? `<div class="legal-page-desc"><div class="legal-reveal"><div class="list-reveal-row" style="transform: translateY(110%)">${inner}</div></div></div>` : '';
}

function renderZebraRows(entries, startIdx = 0) {
  return entries.map((e, i) => zebraRow(e, startIdx + i)).join('');
}

function mountZebra(contentEl, html) {
  contentEl.classList.add('legal-zebra');
  contentEl.innerHTML = html;
  initListAccordion();
  requestAnimationFrame(() => setRegCatStickyTop(contentEl));
  // reg 列 marquee：量寬＋dual-copy（收合態 height 0 但寬已排版、量得到；fonts swap 後寬會變 → ready 再重量，
  // helper 自帶 reset 可重跑）；桌面逐 hover 單元（.legal-reg-item）綁放開回彈，只綁一次（重量不重綁）。
  // 列標題（英中各一行）也走同一套
  const measureRegMarquee = () => applyMarqueeOverflow(contentEl, '.legal-reg-line', '.legal-reg-mq-inner');
  requestAnimationFrame(() => {
    measureRegMarquee();
    // hover 單元＝逐欄（name/unit 各自），hover 誰只捲誰（user 2026-09-15；同 marquee 單元粒度慣例）；列標題＝hover 整條標題列
    contentEl.querySelectorAll('.legal-reg-name, .legal-reg-unit, .list-header').forEach((cellEl) => {
      registerPageCleanup(bindMarqueeReturn(/** @type {HTMLElement} */ (cellEl), '.legal-reg-mq-inner', '.legal-reg-line'));
    });
  });
  if (document.fonts?.ready) document.fonts.ready.then(() => { if (contentEl.isConnected) measureRegMarquee(); });
  // 展開標題列釘點＝inline var（getListStickyTop 只認 [style*=] 的 var＝開 item 捲動落點與 CSS 釘點同步；規章類別 sticky 也疊這值）：
  // ＝說明段頂＋說明段高（說明段全版型 sticky，legal.css；沒說明段＝只剩段頂）。段頂：真桌面／矮橫向 ≥768 frame＝box 頂 0；
  // <768 與 iPad 直拿（window 捲）＝blocker 高 --mobile-content-top。寫 px＝getListStickyTop 讀 computed 拿得到數字
  const pageDesc = /** @type {HTMLElement|null} */ (contentEl.querySelector('.legal-page-desc'));
  const setStickyTop = () => {
    const stack = window.innerWidth < 768 || (!SCCDHelpers.isDesktopLayout() && !SCCDHelpers.isLandscapePhone());
    const top = stack ? parseFloat(getComputedStyle(contentEl).getPropertyValue('--mobile-content-top')) || 0 : 0;
    contentEl.style.setProperty('--list-header-sticky-top', `${top + (pageDesc ? pageDesc.offsetHeight : 0)}px`);
  };
  setStickyTop();
  if (pageDesc && typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => { setStickyTop(); refreshStickyPinObservers(contentEl); });
    ro.observe(pageDesc);
    registerPageCleanup(() => ro.disconnect());
  }
  // 欄寬依內容隨視窗變（legal.css .legal-reg-table）、列標題寬隨視窗 → resize 後重量，否則縮小被切的字沒標 is-overflow、不捲（user 2026-10-03）
  let rzTimer = 0;
  const onResize = () => { clearTimeout(rzTimer); rzTimer = setTimeout(measureRegMarquee, 150); };
  window.addEventListener('resize', onResize);
  registerPageCleanup(() => { clearTimeout(rzTimer); window.removeEventListener('resize', onResize); });
  const items = Array.from(contentEl.querySelectorAll('.list-item'));
  const rows = Array.from(contentEl.querySelectorAll('.list-reveal-row'));
  // per-item 交替方向（比照 admission-data-loader）：整筆一致——半數 title+副標由上滑入（translateY -110%）＋
  //   底色 box 由上往下揭（clip inset 底 100%），半數維持由下。chevron 結構列不翻（維持由下、admission 同）。
  const canFlip = !prefersReducedMotion();
  items.forEach(it => {
    if (canFlip && Math.random() < 0.5) {
      it.dataset.fromTop = '1';
      it.querySelectorAll('.legal-zebra-titlecol .list-reveal-row').forEach(r => hideRow(/** @type {HTMLElement} */ (r), true));
      it.style.clipPath = 'inset(0% 0% 100% 0%)';   // 底色 box 由上往下揭（跟文字同向）
    }
  });
  void contentEl.offsetHeight;  // 隱藏態 commit（painted，含剛翻上的 -110%）才會 transition 而非 snap
  // 進場＝activities reveal-IO 那套（activities-data-loader revealIo body）：zebra 底 clip 揭（跟該筆文字同向）
  // （DUR.base ease-out、item 間 0.16s cascade、揭完 transitionend 清 inline→sticky/負 margin 不受 clip 影響）
  // ＋ title rows 同拍 revealRows（MOTION.MIN、stagger 0.12）＝底色先到位、title 隨後滑入。
  if (!prefersReducedMotion()) {
    items.forEach((it, i) => {
      it.style.transition = `clip-path ${DUR.base}s ease-out ${(i * 0.16).toFixed(2)}s`;
      it.style.clipPath = 'inset(0% 0% 0% 0%)';
      const clr = (e) => {
        if (e.target !== it || e.propertyName !== 'clip-path') return;
        it.style.transition = ''; it.style.clipPath = '';
        it.removeEventListener('transitionend', clr);
      };
      it.addEventListener('transitionend', clr);
    });
  } else {
    items.forEach(it => { it.style.clipPath = ''; });
  }
  // 全部 title rows 揭完（onDone）才依序自動展開——全部打開（user 2026-10-27；10-03～10-26 只開第一個）
  const gen = autoOpenGen;
  revealRows(rows, { dur: MOTION.MIN, stagger: 0.12, onDone: () => autoOpenZebra(items, gen) });
  // 離頁退場＝activities 同一套（admission-data-loader）：先收展開的 accordion → zebra 底 clip 收回 + rows 滑出。
  // legal 預設全開、收完整份只剩幾列標題 → 捲著的時候內容一變矮，瀏覽器就把捲動位置往回夾，上面那幾列（別的顏色）
  // 在收合最後幾格衝進畫面＝「收起的動畫閃一下」（user 2026-11-16）。收之前先把內容區的高釘住：捲動位置不動、
  // 東西只往上收，不會有別的列掉進來。捲得深的時候整份會先收出畫面上緣（畫面已空）→ 那一刻就放行換頁，
  // 不等看不到的收合跑完、也不播看不到的標題退場
  registerPageExit(async () => {
    autoOpenGen++;   // 還在排隊的自動展開作廢，不然退場途中又彈開一列
    contentEl.style.minHeight = `${Math.ceil(contentEl.getBoundingClientRect().height)}px`;
    contentEl.style.overflowAnchor = 'none';   // 瀏覽器的 scroll anchoring 也別跟著上方收合去挪捲動位置
    const box = contentEl.closest('.legal-content-col')?.getBoundingClientRect();   // 沒有內捲框的版型它跟內容同高＝等於只看視窗
    const top = Math.max(0, box ? box.top : 0), bottom = Math.min(window.innerHeight, box ? box.bottom : Infinity);
    const anyInView = () => rows.some(r => { const b = r.getBoundingClientRect(); return b.bottom > top && b.top < bottom; });
    let collapsed = false;
    await Promise.race([
      collapseOpenAccordionsInPanel(contentEl).then(() => { collapsed = true; }),
      new Promise(res => {
        const tick = () => { if (collapsed) return; if (anyInView()) requestAnimationFrame(tick); else res(undefined); };
        requestAnimationFrame(tick);
      }),
    ]);
    if (anyInView()) await playAdmissionPanelExit(contentEl);
  });
}

// 自動展開的世代：換頁退場時遞增＝還在排隊（或還沒起跑）的 autoOpenZebra 全部作廢
let autoOpenGen = 0;

// 依序自動展開 zebra 列：走 list-accordion 正常 click 路徑（上色/sticky observer/aria 全現成）。
//   skipOpenScroll＝跳過 proceedOpen 的對齊捲動（進場不該捲頁）；點擊被 listAnimating 鎖吞掉
//   （前一項還在展開/user 搶先點了別項）→ 短輪詢重試。傳全部列（預設全開、可多開，user 2026-10-27）。
function autoOpenZebra(rows, gen, firstDelay = 100) {
  const headers = rows
    .map(r => /** @type {HTMLElement|null} */ (r.querySelector('.list-header')))
    .filter(Boolean);
  let i = 0;
  const tryOpen = () => {
    if (gen !== autoOpenGen || i >= headers.length) return;   // 已開始換頁退場 → 整串放棄
    const h = /** @type {any} */ (headers[i]);
    if (!h.isConnected) return;   // 已換頁 → 整串放棄
    if (h.classList.contains('active') || h.dataset.opening) { i++; setTimeout(tryOpen, 300); return; }  // user 搶先開了
    h.dataset.skipOpenScroll = '1';
    h.click();
    if (h.dataset.opening || h.classList.contains('active')) {
      // _preOpenScroll（proceedOpen 同步記的進場頂位）保留：自關比照一般開關邏輯捲回「打開前位置」＝頁頂
      //（user 2026-09-10「捲到 footer 點 title 關閉應回到頂部、不是留在 footer」；撤掉先前「原地收合」決策）
      i++;
      setTimeout(tryOpen, 300);
    } else {
      delete h.dataset.skipOpenScroll;   // 沒吃到 click（listAnimating 鎖中）→ 清旗標稍後重試
      setTimeout(tryOpen, 150);
    }
  };
  setTimeout(tryOpen, firstDelay);
}

// 規章卡類別欄 sticky offset ＝所屬 accordion header 高度（sticky header 釘捲動框 top:0，類別要釘它正下方）。
// ⚠️ 別硬編 px（header 高隨字級/字型變，見 curriculum sticky memory）→ 量高寫 var。
// ponytail: 量一次即可——resize header 高幾乎不變（手機 11-05 起也左欄 sticky；跨斷點拖視窗才會差，真裝置不會）。
function setRegCatStickyTop(root) {
  root.querySelectorAll('.legal-reg-table').forEach(tbl => {
    const header = tbl.closest('.list-item')?.querySelector(':scope > .list-header');
    if (header) tbl.style.setProperty('--legal-reg-cat-top', header.offsetHeight + 'px');
  });
}

// ── 文字列（Donate 捐贈項目／Regulations 政策列共用同一組欄位）──────────────────
// 內文（富文本）在前、小節在後；有小節時內文＝開頭說明（.legal-zebra-overview 留白隔開）。
function rowBody(en, zh) {
  return normalizeBodyHtml(en) + normalizeBodyHtml(zh);
}
function textRowEntry(row) {
  const body = rowBody(row.bodyEn, row.bodyZh);
  const sections = (row.sections || []).map(s => `<div class="legal-zebra-section">`
    + (s.titleEn ? `<h3 class="legal-zebra-sec-title-en">${esc(s.titleEn)}</h3>` : '')
    + (s.titleZh ? `<h3 class="legal-zebra-sec-title-zh" data-zh>${esc(s.titleZh)}</h3>` : '')
    + rowBody(s.bodyEn, s.bodyZh) + `</div>`).join('');
  return {
    titleEn: row.titleEn, titleZh: row.titleZh, subtitleEn: row.updatedEn, subtitleZh: row.updatedZh,
    bodyHtml: (body && sections ? `<div class="legal-zebra-overview">${body}</div>` : body) + sections,
  };
}

// ── 規章表格（一個 accordion 內含全部規章）──────────────────────────────────
// user 2026-09-09b/c：reg 頁只兩個 accordion（全部規章一個、隱私政策一個）。
//   桌面＝3 欄（類別側欄 grid-row 跨組＋sticky ｜ 規章名 ｜ 承辦單位）；手機＝2 欄（類別側欄 sticky 同桌面 ｜
//   規章名上／承辦單位下一個 box；user 2026-11-05 比照桌面，撤 09-11 類別整列小標）。排版全在 legal.css .legal-reg-*。
//   規章名有 url 時當連結；列＝ref 色帶（deep 底黑字、hover/:active 黑底白字）。
function regSpans(en, zh) {
  return (en ? `<span>${esc(en)}</span>` : '')
    + (zh ? `<span data-zh>${esc(zh)}</span>` : '');
}
// name/unit 版：英中各一行（nowrap），過長 marquee（user 2026-09-15）——行＋inner 結構同 courses 卡，
// 量測/dual-copy 由 mountZebra 的 applyMarqueeOverflow 跑。類別欄仍用 regSpans（自然折行）。
function regMqSpans(en, zh) {
  const line = (txt, isZh) => txt
    ? `<span class="legal-reg-line"${isZh ? ' data-zh' : ''}><span class="legal-reg-mq-inner">${esc(txt)}</span></span>`
    : '';
  return line(en, false) + line(zh, true);
}
function regTableEntry(reg) {
  const groups = (reg.regCategories || []).map(cat => {
    const items = cat.items || [];
    const rows = items.map(item => {
      let uEn = item.unitEn, uZh = item.unitZh;
      if (!uEn && !uZh) { uEn = 'SCCD Office'; uZh = '系辦'; }  // 都預設 SCCD Office（後台 unit 欄填了才覆蓋）
      const nameInner = regMqSpans(item.titleEn, item.titleZh);
      // 後台有規章文件 URL → 名稱＋承辦單位兩欄都是連結（外開；hover 走下方 ref 深色規則）
      const cell = (cls, inner) => item.url
        ? `<a class="${cls} legal-reg-link" href="${esc(item.url)}" target="_blank" rel="noopener">${inner}</a>`
        : `<div class="${cls}">${inner}</div>`;
      // .legal-reg-item = display:contents hover 單元（讓第二/三欄一起變色、類別欄不變）
      return `<div class="legal-reg-item">${cell('legal-reg-name', nameInner)}${cell('legal-reg-unit', regMqSpans(uEn, uZh))}</div>`;
    }).join('');
    return `<div class="legal-reg-group" style="--reg-rows:${items.length || 1}">`
      + `<div class="legal-reg-cat">${regSpans(cat.titleEn, cat.titleZh)}</div>`
      + rows + `</div>`;
  }).join('');
  // 表格上方說明段（user 2026-09-10）＝這列的內文（富文本，同文字列）：黑字直接坐在展開 accent 底上
  const body = rowBody(reg.regBodyEn, reg.regBodyZh);
  return {
    titleEn: reg.regTitleEn, titleZh: reg.regTitleZh,
    subtitleEn: reg.regUpdatedEn, subtitleZh: reg.regUpdatedZh,  // req7：最後更新寫在副標
    bodyHtml: (body ? `<div class="legal-zebra-overview">${body}</div>` : '') + `<div class="legal-reg-table">${groups}</div>`,
  };
}

// ── 網站導覽卡片（user 2026-09-09d 捨 accordion outline；10-03 改首頁 news banner 款，見 mapCardHtml）──────
//   每卡英中兩行、出生隨機小旋轉、hover 配色對調＋re-roll 角度、點擊＝<a> 由 router 攔截 SPA 跳轉
//   （分頁 deep-link fromUserNav 生效）。
function pickCardRot() {
  // ±2° 排除 ±0.5（同 courses-map pickRotation：小角度、卡片間不貼）
  let r = 0;
  while (Math.abs(r) < 0.5) r = parseFloat((Math.random() * 4 - 2).toFixed(2));
  return r;
}
// 進場方向的完全隱藏 clip（單邊 100% inset＝不用量尺寸就能烙 HTML 出生即藏；translate 向量等 layout 好才由
// navChipHidden 量寬高補上）。與 scroll-animate _NAV_SLIDE 的 clip 定義同步。
const MAP_HIDE_CLIP = {
  top: 'inset(100% 0% 0% 0%)', bottom: 'inset(0% 0% 100% 0%)',
  left: 'inset(0% 0% 0% 100%)', right: 'inset(0% 100% 0% 0%)',
};
// ui_labels 佔位 span（applyUiLabels 逐 span 換字；無 key＝純文字 fallback）
const labelSeg = (key, part, text) => key
  ? `<span data-label-key="${esc(key)}" data-label-part="${part}">${esc(text)}</span>`
  : esc(text);
// 卡片＝首頁 news banner 同款（user 2026-10-03）：編號 box 吃 accent（--map-accent，同組同色）、標題區黑底白字；
// hover 兩區配色對調（.is-swap），三 mode 規則見 legal.css / inverse.css / color.css
function mapCardHtml(item, num, accent) {
  const rot = pickCardRot();
  const dir = pickNavDir();   // 無 el＝純 4 方向隨機（同 curriculum 卡片 pickCardDir：要多樣性）
  // 進場＝curriculum 卡同款（user 2026-09-10）：卡片「自身」clip-path＋translate 同步（navChipHidden，
  //   遮罩在旋轉後 local box 上跟著轉→旋轉角不被裁、也不需外層 .legal-reveal 遮罩＝不再「被切到再還原」；
  //   translate 用獨立屬性、與 inline rotate 共存）。出生先烙單邊 100% clip 全藏，reveal 前才量尺寸補 translate。
  // 卡內兩欄：左＝編號（1. / 1-1. / 1-1-1.）｜右＝英中標題直排；全部靠左對齊（user 2026-09-10 撤深度縮排）。
  // 名稱吃 ui_labels（labelKey 對應 row.key；json 文字＝最終 fallback），loadSitemap 渲染後 applyUiLabels 填入。
  // prefixKey（curriculum BFA 子項）＝前綴另一個 ui_labels key（如 curriculum.group.bfa「BFA」；faculty 的 DCD 前綴 10-03 撤）：前綴與名稱各自
  // 獨立 key span，applyUiLabels 逐 span 換字＝後台改任一邊都跟上、不 hardcode 組合字串。
  const enInner = (item.prefixKey ? labelSeg(item.prefixKey, 'en', item.prefixEn || '') + ' ' : '')
    + labelSeg(item.labelKey, 'en', item.labelEn);
  const zhInner = (item.prefixKey ? labelSeg(item.prefixKey, 'zh', item.prefixZh || '') + ' ' : '')
    + labelSeg(item.labelKey, 'zh', item.labelZh);
  return `<a class="legal-map-card" href="${esc(item.url)}" data-base-rot="${rot}" data-reveal-dir="${dir}"`
    + ` style="--map-accent: ${accent}; transform: rotate(${rot}deg); clip-path: ${MAP_HIDE_CLIP[dir]};">`
    +   `<span class="legal-map-num">${num}</span>`
    +   `<span class="legal-map-txt">`
    +     `<span class="courses-grid-card-en">${enInner}</span>`
    +     (item.labelZh ? `<span class="courses-grid-card-zh" data-zh>${zhInner}</span>` : '')
    +   `</span>`
    + `</a>`;
}
function isSoonEntry(url = '') {
  const m = url.match(/^(activities|admission)\.html\?/);
  return m ? isComingSoon(m[1]) : url === 'library.html#album' && isComingSoon('library_album');
}
// 同一主頁自成一組（.legal-map-pgroup＝主卡＋.legal-map-subs 分頁卡；桌面主卡 col1、分頁卡 col2，見 legal.css）；
// 編號遞迴支援任意深度（1-1-1…，全攤平進 subs）
function mapGroupHtml(pg, n) {
  // 以頁面分色：每組隨機三原色（相鄰組不連抽同色），分頁卡跟主卡同色
  const accent = SCCDHelpers.getRandomAccentColor();
  let subs = '';
  const walk = (list, prefix) => {
    // 後台勾了「即將上線」的頁（config/coming-soon.js）：它的分頁卡先不列（主卡留著）；Library 只藏相簿
    (list || []).filter(s => !s.hidden && !isSoonEntry(s.url)).forEach((s, i) => {
      const num = `${prefix}-${i + 1}`;
      subs += mapCardHtml(s, num, accent);
      walk(s.subs, num);
    });
  };
  walk(pg.subs, String(n));
  return `<div class="legal-map-pgroup">${mapCardHtml(pg, String(n), accent)}`
    + (subs ? `<div class="legal-map-subs">${subs}</div>` : '')
    + `</div>`;
}
// 卡片貼字寬（user 2026-09-11「卡片根據文字寬度調整」，同 about 說明卡 hug 精神）：
// 長標題折行後 box 仍佔滿欄寬＝右側留一段空底（hover 色帶特別明顯）→ 量實際 line boxes 的最寬右緣、
// 把卡寬收到貼字。收窄不會重折行（既有每行寬 ≤ 最寬行 ≤ 新寬）＝單次量測即定案（勿迭代）。
// ⚠️ 卡片出生帶 inline rotate：rects 會被旋轉失真 → 量測前暫清 transform、寫回時復原（讀寫分離批次）。
function fitMapCardsToText(root) {
  const cards = /** @type {HTMLElement[]} */ (Array.from(root.querySelectorAll('.legal-map-card')));
  if (!cards.length) return;
  const prevT = cards.map(c => { const t = c.style.transform; c.style.transform = 'none'; c.style.width = ''; return t; });
  const widths = cards.map(card => {
    const left = card.getBoundingClientRect().left;
    let maxRight = -Infinity;
    card.querySelectorAll('.legal-map-num, .courses-grid-card-en, .courses-grid-card-zh').forEach(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      for (const r of range.getClientRects()) if (r.width && r.right > maxRight) maxRight = r.right;
    });
    if (maxRight === -Infinity) return 0;
    return Math.ceil(maxRight - left + (parseFloat(getComputedStyle(card).paddingRight) || 0)) + 1;
  });
  cards.forEach((c, i) => {
    if (widths[i]) c.style.width = widths[i] + 'px';   // border-box：含 padding；.legal-map-card max-width:100% 保險封頂
    c.style.transform = prevT[i];
  });
}

// 分頁卡等寬欄自動排（user 2026-10-03）：桌面 .legal-map-subs＝3 欄 grid（欄數以 CSS 為準），每張卡依貼字寬佔 N 欄
// （N＝裝得下它的最少欄數，上限＝欄數）；本列剩下的欄裝不下＝grid 自動換下一列（sparse 不回填＝順序不亂）。
// 先讓卡全寬（1 / -1）再量貼字寬＝量到不被單欄擠折的自然寬，才回寫 span。手機 subs 是 flex＝不分欄。
function layoutMapCards(root) {
  const subsList = /** @type {HTMLElement[]} */ (Array.from(root.querySelectorAll('.legal-map-subs')));
  subsList.forEach(s => s.querySelectorAll('.legal-map-card').forEach(c => { /** @type {HTMLElement} */ (c).style.gridColumn = '1 / -1'; }));
  fitMapCardsToText(root);
  // 讀寫分離：subs 欄寬只看外層 col2、不受 span 影響 → 先全讀再全寫
  const metrics = subsList.map(s => {
    const cs = getComputedStyle(s);
    if (cs.display !== 'grid') return null;
    const cols = cs.gridTemplateColumns.split(' ').length;
    const gap = parseFloat(cs.columnGap) || 0;
    return { cols, gap, colW: (s.clientWidth - gap * (cols - 1)) / cols };
  });
  subsList.forEach((s, i) => {
    const m = metrics[i];
    if (!m) return;
    s.querySelectorAll('.legal-map-card').forEach(c => {
      const card = /** @type {HTMLElement} */ (c);
      const w = parseFloat(card.style.width) || card.offsetWidth;
      card.style.gridColumn = `span ${Math.min(m.cols, Math.ceil((w + m.gap) / (m.colW + m.gap)))}`;
    });
  });
}

// hover：編號 box 與標題區顏色互換（.is-swap；不另抽色，user 2026-11-17）＋角度重抽（user 2026-09-12）
function bindMapCardHover(root) {
  root.querySelectorAll('.legal-map-card').forEach((card) => {
    card.addEventListener('mouseenter', () => {
      card.classList.add('is-swap');
      card.style.transform = `rotate(${pickCardRot()}deg)`;
    });
    card.addEventListener('mouseleave', () => {
      card.classList.remove('is-swap');
      card.style.transform = `rotate(${card.dataset.baseRot || 0}deg)`;
    });
  });
}

// 編號欄等寬（user 2026-09-12「以最寬的那個為主」）：量所有 .legal-map-num 最寬者，回寫成統一 width →
//   各卡編號欄同寬、標題左緣對齊。⚠️ 在 fitMapCardsToText 之前跑（卡寬量測含 num 欄）；卡片出生帶 inline
//   rotate 不影響水平量寬（getBoundingClientRect width 在小角度誤差可忽略，且量的是同一批一致偏差）。
function equalizeMapNumWidth(root) {
  const nums = /** @type {HTMLElement[]} */ (Array.from(root.querySelectorAll('.legal-map-num')));
  if (!nums.length) return;
  nums.forEach(n => { n.style.width = ''; });   // 先清（重量）
  let max = 0;
  nums.forEach(n => { const w = n.getBoundingClientRect().width; if (w > max) max = w; });
  if (max > 0) {
    nums.forEach(n => { n.style.width = Math.ceil(max) + 'px'; });
    root.style.setProperty('--map-num-w', Math.ceil(max) + 'px');   // 黑區 ::before 起點（legal.css .legal-map-card）
  }
}

// ── Public loaders ─────────────────────────────────────────────────────────

// 真桌面一屏 frame：內容欄整條都是內容區（user 2026-10-20）——游標在欄的 x 範圍但不在框內（框上方 header 帶）
// → 滾輪路由進框；框捲到底、或欄外左右兩側＝不攔，交給 footer 覆蓋卡。
// 掛 document＝早於 footer-scatter 的 window listener，它看 defaultPrevented 就不開卡。
// 四頁 inner-scroll frame 同需求由 bindFrameScrollSplit 處理（那支要 nav 欄，legal 沒有）。
export function bindLegalColumnWheel() {
  const box = /** @type {HTMLElement|null} */ (document.querySelector('.legal-content-col'));
  if (!box) return;
  const onWheel = (/** @type {WheelEvent} */ e) => {
    if (!SCCDHelpers.isDesktopLayout() || e.ctrlKey || box.contains(/** @type {Node} */ (e.target))) return;
    const r = box.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right) return;
    const px = (e.deltaMode === 1 ? 33 : 1) * e.deltaY;   // Firefox 滾輪 line 制換算
    const atEdge = px > 0 ? box.scrollTop + box.clientHeight >= box.scrollHeight - 1 : box.scrollTop <= 0;
    if (atEdge || document.body.classList.contains('footer-card-open')) return;
    e.preventDefault();
    box.scrollTop += px;
  };
  document.addEventListener('wheel', onWheel, { passive: false });
  registerPageCleanup(() => document.removeEventListener('wheel', onWheel));
}

// Regulations & Policy（regulations.html）：頁面說明＋學系規章（3 欄表格）一列＋政策列（隱私權等）。
export async function loadRegAndPolicy() {
  const contentEl = document.getElementById('legal-content');
  if (!contentEl) return;
  try {
    const reg = await fetchLegalData('regulations');
    if (!reg) return;
    const entries = [
      ...((reg.regCategories || []).length ? [regTableEntry(reg)] : []),
      ...(reg.policyRows || []).map(textRowEntry),
    ];
    mountZebra(contentEl, zebraPageDesc(reg.pageDescEn, reg.pageDescZh) + renderZebraRows(entries));
  } catch (error) {
    console.error('Error loading regulations & policy:', error);
  }
}

// Donate（donate.html；route 名 support）：頁面說明＋每個捐贈項目一列（Funds / Others）。
export async function loadSupport() {
  const contentEl = document.getElementById('legal-content');
  if (!contentEl) return;
  try {
    const data = await fetchLegalData('support');
    const entries = ((data && data.rows) || []).map(textRowEntry);
    mountZebra(contentEl, zebraPageDesc(data?.pageDescEn, data?.pageDescZh) + renderZebraRows(entries));
  } catch (error) {
    console.error('Error loading support:', error);
  }
}

// Site Map（sitemap.html，user 2026-09-09d 改版；10-03 slug accessibility→sitemap）：無 accordion ——
//   ①無障礙聲明＝普通粗體文字（只留說明段 overview，英中兩段）②地圖＝curriculum 卡片 2 欄
//   （全部主頁與分頁攤平，點擊 SPA 跳轉）。地圖資料＝本地 data/accessibility.json。
export async function loadSitemap() {
  const contentEl = document.getElementById('legal-content');
  if (!contentEl) return;
  try {
    const [a11yStmt, mapData, labels] = await Promise.all([
      // 無障礙聲明＝獨立 singleton accessibility_statement（2026-09-15 拆出）；失敗＝不顯示聲明段
      fetchAccessibilityStatement().catch(() => null),
      fetch(sitePath('data/accessibility.json')).then(r => r.json()).catch(() => ({ pages: [] })),
      loadUiLabels().catch(() => ({})),   // 卡片名稱來源（header 已載過＝single-flight cache，通常即時）
      loadComingSoon(),                   // 「即將上線」的頁先不列分頁卡（isSoonEntry）
    ]);
    const a11y = a11yStmt;
    let html = '';
    if (a11y && (a11y.overviewEn || a11y.overviewZh)) {
      // 聲明段同走自遮罩 clip+translate，四向隨機、每次進頁重抽（user 2026-11-21 全站四向；原本滿寬文字塊只挑上下短邊）
      const descDir = pickNavDir();
      html += `<div class="legal-map-desc" data-reveal-dir="${descDir}" style="clip-path: ${MAP_HIDE_CLIP[descDir]}">`
        + pageDescInner(a11y.overviewEn, a11y.overviewZh)   // 外框 sticky 底色仍滿寬、文字 3/4（同另兩頁說明段）
        + `</div>`;
    }
    // hidden 過濾在編號前＝序號連續不跳號（這版沒上線的頁面卡先藏，恢復拿掉 json 的 hidden 即可）
    const groups = (mapData.pages || []).filter(pg => !pg.hidden).map((pg, i) => mapGroupHtml(pg, i + 1)).join('');
    html += `<div class="legal-map-grid">${groups}</div>`;
    // 快捷鍵說明（無障礙標章 2.4.5：網站導覽頁要寫出 accesskey 與各瀏覽器按法）。字跟定位點的 title 同一份來源＝一定一致；
    // 樣子＝上面說明段同款粗體字，放在地圖下面＝原本的畫面不動
    const keysDir = pickNavDir();
    const pair = (/** @type {string} */ en, /** @type {string} */ zh) => `<p lang="en">${esc(en)}</p><p data-zh>${esc(zh)}</p>`;
    html += `<div class="legal-map-keys" data-reveal-dir="${keysDir}" style="clip-path: ${MAP_HIDE_CLIP[keysDir]}">`
      + `<div class="grid-12"><div class="col-span-12 desk:col-span-9">`
      + `<div class="legal-map-key" role="heading" aria-level="2">${pair('Access Keys', '快捷鍵')}</div>`
      + `<div class="legal-map-key">${pair('This site has three areas. Each starts with an access key anchor, shown as ":::".', '本網站分為三個區塊，各有一個快捷鍵定位點（顯示為「:::」）。')}</div>`
      + `<ul>${ACCESS_KEYS.map(k => `<li class="legal-map-key">${pair(`Alt + ${k.key}: ${k.en}`, `Alt＋${k.key}：${k.zh}`)}</li>`).join('')}</ul>`
      + `<div class="legal-map-key">${pair(ACCESS_KEY_HOWTO.en, ACCESS_KEY_HOWTO.zh)}</div>`
      + `</div></div></div>`;
    contentEl.innerHTML = html;
    applyUiLabels(labels, contentEl);   // 換上後台名稱（在 reveal 前＝不會揭到一半換字）
    equalizeMapNumWidth(contentEl);     // 編號欄等寬（以最寬者為主）→ 標題左緣對齊；須在貼字寬前
    layoutMapCards(contentEl);          // 貼字寬＋分頁卡佔欄；換完字才量＝量到最終文字
    document.fonts?.ready?.then(() => { equalizeMapNumWidth(contentEl); layoutMapCards(contentEl); });   // 冷載入字體晚到字寬會變 → 補量一次（函式自清 width 重量）
    // 欄寬隨視窗變 → 佔欄數重算（rAF 合批）
    let layoutRaf = 0;
    const onResize = () => { cancelAnimationFrame(layoutRaf); layoutRaf = requestAnimationFrame(() => layoutMapCards(contentEl)); };
    window.addEventListener('resize', onResize);
    registerPageCleanup(() => { window.removeEventListener('resize', onResize); cancelAnimationFrame(layoutRaf); });
    bindMapCardHover(contentEl);
    // 進退場＝curriculum 卡片同款「自身 clip-path＋translate 同步」（user 2026-09-10：四方向隨機；
    //   遮罩在卡片自己的 local box 上跟著旋轉走＝角不被裁、無外層遮罩＝不再「被切到再還原」；
    //   translate 與 clip 抵消＝動畫全程不畫出最終框外、不掃到鄰卡）。
    const targets = Array.from(contentEl.querySelectorAll('.legal-map-desc, .legal-map-card, .legal-map-keys'));
    // 斑馬帶（奇數組，legal.css）：底色由 .zb-cover 從一側長出（內容之下、不裁卡）＝跟該組第一張卡同拍、逐組接力（同 activities 斑馬）
    const bands = /** @type {HTMLElement[]} */ (Array.from(contentEl.querySelectorAll('.legal-map-pgroup:nth-child(odd)')));
    if (typeof gsap !== 'undefined' && targets.length && !prefersReducedMotion()) {
      // 出生已烙單邊 100% clip 全藏；layout 好才量寬高補 translate 向量（clip/translate 不動 layout → 迴圈讀寫不 thrash）
      const hid = targets.map(el => navChipHidden(el, el.dataset.revealDir));
      targets.forEach((el, i) => gsap.set(el, hid[i]));
      const STAGGER_AMOUNT = 0.25;
      // 時長＝全站速度規則＋EASE.enter（user 2026-12-12「sitemap 有點快，上面的段落文字也要調」；原一律 DUR.base＋EASE.wipe）：
      // 說明段是滿寬的一大塊、左右進要走很遠＝比卡片久；卡片都小＝下限
      const durs = hid.map(h => navChipDur(h));
      gsap.to(targets, {
        ...NAV_CHIP_SHOWN,
        duration: (/** @type {number} */ i) => durs[i],
        ease: EASE.enter,   // 同 curriculum 卡片
        stagger: { amount: STAGGER_AMOUNT },
        overwrite: true,
        clearProps: 'clipPath,translate',
      });
      const each = targets.length > 1 ? STAGGER_AMOUNT / (targets.length - 1) : 0;   // GSAP amount＝首末間隔
      bands.forEach(b => {
        const first = /** @type {HTMLElement | null} */ (b.querySelector('.legal-map-card'));
        const fi = Math.max(0, targets.indexOf(first));
        coverZebra(b, first?.dataset.revealDir === 'top');
        uncoverZebra(b, durs[fi], fi * each);   // 底色跟該組第一張卡同拍同長
      });
      registerPageExit(() => new Promise(res => {
        // 斑馬帶反向收回（底色往起點那側縮，跟卡片同時長）
        bands.filter(b => b.isConnected).forEach(b => {
          coverZebra(b, Math.random() < 0.5);
          b.style.setProperty('--zb-h', 'calc(100% + 2px)');
          void b.offsetHeight;   // 先 commit 滿版才起 transition
          b.style.setProperty('--zb-dur', `${DUR.base}s`);
          b.style.setProperty('--zb-h', '0px');
        });
        const alive = targets.filter(el => el.isConnected);
        if (!alive.length) { res(); return; }
        // ⚠️ hidden 向量依「當下」尺寸/角度重算（navChipHidden 勿 cache）；fromTo 顯式起點：
        //   reveal 收尾 clearProps 後 computed clipPath=none，用 to() 補間不動會 snap
        const hid = alive.map(el => navChipHidden(el, el.dataset.revealDir));
        gsap.fromTo(alive, NAV_CHIP_SHOWN, {
          clipPath: (i) => hid[i].clipPath,
          translate: (i) => hid[i].translate,
          duration: DUR.base, ease: EASE.exit, overwrite: true, onComplete: res,
        });
        setTimeout(res, DUR.base * 1000 + 200);   // 保險：tween 被殺也不卡換頁
      }));
    } else {
      targets.forEach(el => { el.style.clipPath = ''; });   // 無 gsap／減少動態：直接全顯
    }
  } catch (error) {
    console.error('Error loading site map:', error);
  }
}

// 無障礙聲明 singleton accessibility_statement：回傳 {titleEn/Zh, overviewEn/Zh, points, ...}；
// 空（尚未填）→ throw（caller 不顯示聲明段）。singleton → .data 是物件非陣列。
async function fetchAccessibilityStatement() {
  const data = await fetchCmsJson(`${CMS_API_BASE}/accessibility_statement`);
  if (!data || (!data.overviewEn && !data.overviewZh)) throw new Error('empty');
  return data;
}
