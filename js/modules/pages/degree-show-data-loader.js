/* global gsap, ScrollTrigger */
/**
 * Degree Show Data Loader
 * 畢業展詳情頁（degree-show-detail）。列表在 activities 展演 › 畢業展，走 activities-data-loader loadDegreeShowListInto（loadListInto）
 */

import { initHeroAnimation } from './hero-animation.js';
import { initHeroMobileSync } from './hero-mobile-sync.js';
import { playRevealExit, setupClipReveal, playClipReveal, navChipHidden, pickNavDir, NAV_CHIP_SHOWN, revealHidden, randomRevealDir, ensureCardMask, fitCardToText, tiltCardMask } from '../ui/scroll-animate.js';
import { createClassImagesSlideshow } from './about/class-images-slideshow.js';
import { SECTION_LABELS } from './activities-data-loader.js';
import { CMS_API_BASE, CMS_CDN_BASE, fetchCmsJson } from '../../config/api.js';
import { registerPageCleanup } from '../ui/page-cleanup.js';
import { registerPageExit } from '../ui/page-exit.js';
import { applyMarqueeOverflow, bindMarqueeReturn, prepDualCopy, playCssMarquee } from '../ui/marquee-overflow.js';
import { prefersReducedMotion } from '../ui/reduce-motion.js';
import { DUR, EASE, MOTION, revealDur } from '../ui/motion.js';
import { isHlsUrl, isDirectVideoUrl } from '../ui/video-player.js';
import { createLightboxVideo } from '../lightbox/lightbox-video.js';
import { loadDegreeShow } from './degree-show-source.js';
import { escapeHtml } from '../ui/escape-html.js';
import { pauseVideosOffscreen } from '../ui/pause-offscreen-video.js';
import { withCountry } from '../../data/country-names.js';
import { bindNavBtnHover, bindNavBtnFit, bindMobileBottomBar } from '../ui/section-switch-helpers.js';
import { bindArrowSpin } from '../ui/arrow-spin.js';
import { makeTabsDraggable } from '../ui/footer-scatter.js';
import { initAboutMobileSnap } from '../ui/snap-scroll.js';
import { SITE_BASE_PATHNAME } from '../ui/site-base.js';
// 上下屆連結：站內連結寫真實檔名（對外 slug 由 router 換，js/config/slugs.js）
const DSD_HREF = SITE_BASE_PATHNAME + 'pages/degree-show-detail.html?';

// 直向手機（user 2026-10-29）：版面跟桌面同一套（子展覽 tab＋說明 box＋圖、海報影片一屏、無活動清單），尺寸／位置走 variables.css 檔尾 DSD 直向段；
// 2026-11-11 起所有手機排版（直向手機／iPad 直拿／橫向手機）都走這套（user「舊排版應該全刪」「橫向手機先以直式的改一版」）
// ＝名字沿用 isPortraitPhone，實際是「非桌面」；CSS＝variables.css DSD 手機段（media 含整個 gate）＋landscape.css 5j（橫向手機左右排）。
// ⚠️ 舊手機版分支（清單、appendExhibitionSection、buildMobileEventStrip、色塊上下屆卡）現在走不到＝待 user 看過橫向手機版後刪
const isPortraitPhone = () => SCCDHelpers.isMobileLayout();

// 標題色卡寬度 → 收到「換行後最寬一行 + 左右 padding」。inline-block + max-width 只把 max-width 當 wrap
// 上限，色卡實際寬仍會撐到 max-width（短末行右側空一大塊 accent 底）；用 Range 量 wrapped lines 取最寬行寫回
// width 收緊。隱藏（另一 viewport chip display:none）→ offsetParent null 跳過。hero 與上下屆標題共用。
function hugTitleBox(el) {
  const inner = el.querySelector('.dshow-title-inner');
  if (!inner || el.offsetParent === null) return;
  el.style.width = '';                               // 先還原 → 在 max-width 自然 wrap 下量（idempotent）
  void el.offsetWidth;
  const range = document.createRange();
  range.selectNodeContents(inner);
  let maxLineW = 0;
  for (const r of range.getClientRects()) if (r.width > maxLineW) maxLineW = r.width;
  if (maxLineW <= 0) return;
  const cs = getComputedStyle(el);
  el.style.width = `${Math.ceil(maxLineW + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight))}px`;
}
function hugHeroTitleWidths() {
  document.querySelectorAll('.dshow-hero-title').forEach(hugTitleBox);
}

// 色卡上下內距以墨跡為準（user 2026-10-26）：2xl token 內距＋行距 1 是照大寫字母配的；標題裡有比大寫高／比基線低
// 的字形（例 2025「INTER-⧉」：⧉ 不在 Inter、落到系統數學字型，比大寫高 16px → 頂出卡緣）→ 該側補上超出量，
// 墨跡到卡緣的留白跟一般字母一樣。基準字：含中文用「國」、其餘「H」。important＝蓋過手機 [data-hero-hl] 的 !important。
// ponytail: 整串當單行量；換行時超出的字在中間行也會撐上下緣，真遇到再逐行量
function fitCardToInk(el) {
  const cs = getComputedStyle(el);
  const ctx = /** @type {CanvasRenderingContext2D} */ (document.createElement('canvas').getContext('2d'));
  ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const text = el.textContent || '';
  const ink = ctx.measureText(text);
  const ref = ctx.measureText(/[㐀-鿿]/.test(text) ? '國' : 'H');
  const shift = (side, delta) => {
    if (Math.abs(delta) > 0.5) el.style.setProperty(`padding-${side}`, `${Math.max(0, parseFloat(cs.getPropertyValue(`padding-${side}`)) + delta)}px`, 'important');
  };
  // 純中文（只有中文／標點／空白）：不比基準字（「時」等本來就比「國」高一點，會被誤算成超出、把字往下推），
  // 只把上內距挪 --zh-ink-nudge 給下內距：大字中文縮 88% 以基線為準縮、墨跡偏下（同 hero.css 純中文大字卡）
  if (/^[\s　-〿㐀-鿿＀-￯\-–—·・]+$/.test(text)) {
    const nudge = parseFloat(cs.fontSize) * parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--zh-ink-nudge'));
    const cut = Math.min(nudge, parseFloat(cs.paddingTop));   // 上內距最多減到 0（2xl token 上下是 0）
    shift('top', -cut);
    shift('bottom', 2 * nudge - cut);   // 減不下去的那截由下內距加倍補＝墨跡置中同效（同 hero.css 純中文大字卡）
    return;
  }
  shift('top', Math.max(0, ink.actualBoundingBoxAscent - ref.actualBoundingBoxAscent));
  shift('bottom', Math.max(0, ink.actualBoundingBoxDescent - ref.actualBoundingBoxDescent));
}

// 上下兩個「旋轉的寬色卡」不重疊：旋轉後 bbox 角超出未旋轉版位（flex/gap 用未旋轉盒排），愈寬旋轉角愈大愈溢出
// → 上盒底角壓到下盒頂。量實際 bbox 間距、不足就補 margin-top 到下盒撐開＝隨標題寬度/角度縮放（短標題本就不疊、
// 補 0），比寫死 margin 好（寫死會讓短標題過度撐開）。必須在 hug（定寬）之後跑，寬度定了 bbox 才準。
function separateStacked(topEl, bottomEl, desired = 8) {
  if (!topEl || !bottomEl || bottomEl.offsetParent === null) return;   // 隱藏（另一 viewport）跳過
  bottomEl.style.marginTop = '';                                       // 先還原再量（idempotent）
  void bottomEl.offsetWidth;
  const gap = bottomEl.getBoundingClientRect().top - topEl.getBoundingClientRect().bottom;
  if (gap < desired) bottomEl.style.marginTop = `${Math.ceil(desired - gap)}px`;
}
// hero 英/中標題（rotate -2/-4°）：旋轉在 wrapper 上，量 wrapper。年份→EN 的 bbox 重疊是無害假象
// （年份窄靠左、EN 抬起的角在右、x 不交疊、視覺不撞）故只撐 EN→ZH。
function separateHeroTitles() {
  separateStacked(
    document.getElementById('text-title-en')?.closest('.hero-text-cn-wrapper'),
    document.getElementById('text-title')?.closest('.hero-title-wrapper'));
}

export async function loadDegreeShowDetail() {
  const params = new URLSearchParams(window.location.search);
  const requestedYear = params.get('year');
  const id = params.get('id');

  if (!requestedYear && !id) {
      window.location.href = '404.html';
      return;
  }

  try {
    // Directus-only（失敗 → last-known-good → throw；throw 由本 try 的 catch 接、頁面顯示不出 detail 屬預期）
    const degreeShowData = await loadDegreeShow();
    const shows = Object.entries(degreeShowData)
      .sort(([a], [b]) => Number(b) - Number(a))
      .flatMap(([entryYear, entries]) => entries.map(entry => ({ year: entryYear, data: entry })));
    const current = id
      ? shows.find(entry => String(entry.data.id) === id)
      : shows.find(entry => entry.year === requestedYear);
    const year = current?.year;
    const data = current?.data;

    if (data) {
      document.title = `Degree Shows 畢業展 ${year}`;

      // Text Content（hero chips：年份 + 英文名 + 中文名）；描述文字 2026-07-13 移除
      const titleEl = document.getElementById('text-title');
      const titleEnEl = document.getElementById('text-title-en');
      const yearEl = document.getElementById('text-year');

      // hero 標題包進 .dshow-title-inner 供過長時 marquee（結構同 list marquee；短標題不觸發、維持單行）
      const setHeroTitle = (el, text) => {
        if (!el) return;
        // 空標題（只填了 EN 或只填了 ZH）→ 整個拿掉：否則 hero-animation 的 [data-hero-hl] 迴圈會照樣
        // 給空元素套 accent 底色 = 一塊空色卡（user 2026-08-17「只渲染有填寫的標題」）。原本是 display:none，
        // 但空的大標字卡留在 DOM＝無障礙檢測不收（2026-12-13）。年份走 textContent 且必有值、不經此。
        if (!text) { el.remove(); return; }
        el.style.display = '';
        const span = document.createElement('span');
        span.className = 'dshow-title-inner';
        span.textContent = text;
        el.replaceChildren(span);
      };
      setHeroTitle(titleEl, data.title);
      setHeroTitle(titleEnEl, data.title_en);
      if (yearEl) yearEl.textContent = year;
      const pageTitle = document.getElementById('dsd-page-title');   // 頁面唯一的 h1（視覺隱藏）
      if (pageTitle) pageTitle.textContent = ['Degree Shows 畢業展', year, data.title_en, data.title].filter(Boolean).join(' ');

      // 手機 hero chips 直接填：本頁桌面字卡（年份/英標/中標）放在 .hero-rand-grid 外，
      // 共用 hero-mobile-sync 只 querySelector .hero-rand-grid 內 → 掃不到、3 個手機 chip 永遠空白。
      // 這裡手動同步：text-en=年份、title=英文名、title-cn=中文名（對齊桌面字卡內容）。
      const mYearEl = document.querySelector('.hero-mobile .hero-mobile-text-en');
      const mTitleEnEl = document.querySelector('.hero-mobile .hero-mobile-title');
      const mTitleZhEl = document.querySelector('.hero-mobile .hero-mobile-title-cn');
      if (mYearEl) mYearEl.textContent = year;
      setHeroTitle(mTitleEnEl, data.title_en);
      setHeroTitle(mTitleZhEl, data.title);

      // Hero 圖：只吃後台 heroImage；沒上傳＝桌面 banner／手機 bg 整塊不渲染（空 img＝破圖框，user 2026-10-21）。
      // 必須在 initHeroMobileSync 前填：它把桌面 img src 抄到手機 bg（原本在後面填＝手機永遠抄到空 src）
      const heroImg = /** @type {HTMLImageElement | null} */ (document.getElementById('hero-img'));
      if (!data.heroImage) document.querySelectorAll('.hero-banner, .hero-mobile-bg').forEach(el => el.remove());
      else if (heroImg) heroImg.src = data.heroImage;

      // 桌面 → 手機 hero DOM clone：必須在 initHeroAnimation 之前
      // （hero-animation 對 [data-hero-hl] 套色時手機 chip 內容已要在）
      initHeroMobileSync();

      // Hero 動畫必須在文字填入後才呼叫，否則會 wrap 並動畫空元素，clearProps 後文字才靜態出現
      // section 上的 [data-hero-title-last] 會讓 hero-animation 改用「subtitles 先 → title 後」的順序
      initHeroAnimation();

      // 手機 hero 進退場：hero-animation 只動 .hero-title/.hero-text-*（本頁桌面字卡），手機那組
      // .hero-mobile-* class 不同掃不到 → 手機 hero 之前完全靜態出現。比照桌面邏輯補手機版
      // （chip mask 滑入 + bg clip reveal + 退場反向）。必須在 initHeroAnimation 之後：chip 的
      // [data-hero-hl] accent 底色由它套，先套好才 reveal。
      setupHeroMobileEntrance();

      // hero 標題過長 → 換行（不再 marquee，user 2026-08-17）；wrap 上限在 lists.css .dshow-hero-title（容器右緣）。
      // 色卡寬度收到「最寬 wrap 行 + padding」＝bg 貼文字、不因 inline-block 撐到 max-width 而右側空一塊粉底
      // （同 hero-animation.js tightenParagraphWidths 手法；DSD hero 不走 random 版面故那條不覆蓋這裡）。
      // 等字體 ready 才量（行寬吃 Inter/Noto 字型），rAF 讓 initHeroAnimation 的 wrap 先完成。
      // 先墨跡補高＋hug 定寬 → 再 separateHeroTitles 依定案後的 bbox 撐開 EN/ZH 不重疊（順序不可換）。
      document.fonts.ready.then(() => requestAnimationFrame(() => {
        document.querySelectorAll('.dshow-hero-title').forEach(el => fitCardToInk(/** @type {HTMLElement} */ (el)));
        hugHeroTitleWidths();
        separateHeroTitles();
      }));

      // Events 列表（時間 / 活動 / 地點 — 1:2:2，城市移到地點下方，user 2026-08-17）：data.events 不存在或空陣列 → 整塊不渲染
      // 活動 / 地點 / 城市顯示中英雙語（英文上、中文下）；時間僅一行；文字 semibold（城市 regular，user 2026-07-13）
      const eventsSection = document.getElementById('events-section');
      const eventsList = document.getElementById('events-list');
      const deskLike = !SCCDHelpers.isMobileLayout() || isPortraitPhone();
      if (eventsSection && eventsList) {
        // 清單列出全部 event：self 型（手填）+ linked 型（欄位從被連活動拉；user 2026-08-17 linked 進清單、跟 ref chip 共存）。
        // 桌面 2026-10-20 起清單文字併進主影片下方的子展覽 tab 說明卡（buildDesktopEventTabs）→ 這裡只剩手機渲染、桌面只留海報
        const isDesk = deskLike;
        const listEvents = !isDesk && Array.isArray(data.events) ? data.events : [];
        if (listEvents.length > 0) {
          // 每筆 event（user 2026-08-19 五度改）：日期 : 標題 : 地點 = 1:2:2 純三欄（不再有獨立 detail row）：
          //   講者（detail）接在「標題欄」的標題下方（mt-xs）、城市接在「地點欄」的地點下方。手機三欄 stack、桌面並排。
          // event 之間的間距 = #events-list 的 flex gap（gap-lg md:gap-xl，見 detail.html）——非 row margin，故 row 不帶 mt。
          // 日期 + 標題 + 地點 + 城市四塊都用 .dsd-mq-line/.dsd-mq-inner，過長各自 marquee（見下 applyMarqueeOverflow）；
          //   marquee hover 單位＝欄 .dsd-mq-col（日期/標題/地點各一欄，城市併入地點欄、講者併入標題欄）。
          // 欄配置 .dsd-event-grid 全在 cards.css（≥1200 三欄 2:3:3／768-1199 兩欄日期疊標題上／<768 堆疊）。
          // ⚠️欄用 minmax(0,fr)：純 fr 的 min-content floor 會被 nowrap 標題/地點撐開，害該欄 marquee 不觸發（見 memory）。
          eventsList.innerHTML = listEvents.map((ev) => {
            const cityHtml = (ev.cityEn || ev.city) ? `<div class="mt-xs">
                    ${ev.cityEn ? `<p class="dsd-mq-line text-s text-black font-regular mb-en-zh-s"><span class="dsd-mq-inner">${ev.cityEn}</span></p>` : ''}
                    ${ev.city ? `<p class="dsd-mq-line text-s text-black font-regular" data-zh><span class="dsd-mq-inner">${ev.city}</span></p>` : ''}
                  </div>` : '';
            const guestsHtml = renderEventGuests(ev.guests);
            return `
            <div class="dsd-event-row flex flex-col">
              <div class="dsd-event-grid grid gap-sm md:gap-md">
                <div class="dsd-mq-col dsd-mq-hover">
                  <p class="dsd-mq-line text-s text-black font-bold"><span class="dsd-mq-inner">${ev.time || ''}</span></p>
                </div>
                <!-- 名稱欄不整欄當 hover 單元：標題自成一個 .dsd-mq-hover、每位講者各自一個 → hover 誰只捲誰（user 2026-09-11）。 -->
                <div class="dsd-mq-col">
                  <div class="dsd-mq-hover">
                    ${ev.nameEn ? `<p class="dsd-mq-line text-s text-black font-bold mb-en-zh-s"><span class="dsd-mq-inner">${ev.nameEn}</span></p>` : ''}
                    <p class="dsd-mq-line text-s text-black font-bold" data-zh><span class="dsd-mq-inner">${ev.name || ''}</span></p>
                  </div>
                  ${guestsHtml ? `<div class="mt-xs">${guestsHtml}</div>` : ''}
                </div>
                <div class="dsd-mq-col dsd-mq-col--loc dsd-mq-hover">
                  ${ev.locationEn ? `<p class="dsd-mq-line text-s text-black font-bold mb-en-zh-s"><span class="dsd-mq-inner">${ev.locationEn}</span></p>` : ''}
                  <p class="dsd-mq-line text-s text-black font-bold" data-zh><span class="dsd-mq-inner">${ev.location || ''}</span></p>
                  ${cityHtml}
                </div>
              </div>
            </div>
          `;
          }).join('');
          eventsSection.classList.remove('hidden');
          // 事件清單進場 + 離頁退場：每列各自 clip-reveal（rows 在 #events-list 內是一般 block flow，wrap 安全）
          // 四向隨機、每列各抽、退場重抽（user 2026-11-21 全站四向；fourWay＝遮罩兩軸都裁）
          const eventRows = Array.from(eventsList.children);
          if (eventRows.length) {
            // 整段一次揭露（不逐列 batch）：清單桌面內捲後，容器內捲下方的列永不進 viewport → 逐列 scroll 觸發會漏；
            // 改「section 進場即全數 clip-reveal」，滑到 section 內容一次到齊（user 2026-08-17）。
            const revealItems = setupClipReveal(eventRows, { fourWay: true });
            if (typeof ScrollTrigger !== 'undefined') {
              ScrollTrigger.create({ trigger: eventsSection, start: 'top 85%', once: true, onEnter: () => playClipReveal(revealItems) });
            } else {
              playClipReveal(revealItems);
            }
            // 離頁退場：event rows 沉出 + 同步淡出整個內捲容器。原生 ::-webkit-scrollbar 無法直接 tween，但淡化
            // scroll 容器(eventsList=.dsd-events-scroll)的 opacity 會連它的 scrollbar 一起淡出→修「離頁時捲軸瞬間消失」
            // 的突兀感（user 2026-08-18）；reduced-motion 時 runPageExit 整批跳過、此淡出也不跑。
            registerPageExit(() => Promise.all([
              playRevealExit(eventRows, { fourWay: true }),
              new Promise(res => gsap.to(eventsList, { opacity: 0, duration: 0.35, ease: EASE.exitSoft, onComplete: res })),
            ]));
          }
          // 標題/地點行過長 → seamless marquee（桌面 hover 該欄才捲、手機自動捲）。
          // fonts.ready：溢出偵測吃字寬，字體 swap 前量會誤判 → 等字體到位再量。
          // 桌面 hover 放開改「平滑回彈」（user 2026-08-19 B）：applyMarqueeOverflow 量寬後，逐 .dsd-mq-col 綁
          // bindMarqueeReturn（GSAP 接手、蓋掉 cards.css 的 :hover keyframe）；手機不綁＝維持 CSS 自動循環。
          document.fonts.ready.then(() => requestAnimationFrame(() => {
            applyMarqueeOverflow(eventsList, '.dsd-mq-line', '.dsd-mq-inner');
            // hover 回彈綁在 .dsd-mq-hover 單元（日期欄/地點欄整欄一個、名稱欄拆標題+每位講者各一個），
            // 非整個 .dsd-mq-col：名稱欄多位長名講者時只捲 hover 的那位。bindMarqueeReturn 對各單元 inner 設
            // inline animation:none → 壓過 cards.css `.dsd-mq-col:hover` 的 CSS keyframe（否則整欄仍會一起捲）。
            eventsList.querySelectorAll('.dsd-mq-hover').forEach((unit) => {
              registerPageCleanup(bindMarqueeReturn(/** @type {HTMLElement} */ (unit), '.dsd-mq-inner', '.dsd-mq-line'));
            });
          }));
        } else {
          eventsSection.classList.toggle('hidden', !(isDesk && data.poster));   // 桌面有海報＝留著放 KV
          eventsList.innerHTML = '';
        }
        // 無 events（子展覽清單）時 description section 不需保留 min-height:100vh（那塊空間原是給 events list）→ 移除，
        // 免得 description 短 + events 隱藏時下方留一整屏白、把主影片推到很下面（user 2026-06-08）。
        // 桌面清單已併走：有海報＝這屏只放海報；沒海報＝整段沒內容 → 藏（sticky 卡起點改找下一個可見區塊，見 setupStickyAndHeroChips）
        if (listEvents.length === 0 && !(isDesk && data.poster)) {
          const descSec = eventsSection.closest('section');
          if (descSec) { if (isDesk) descSec.style.display = 'none'; else descSec.style.minHeight = '0'; }
        }
      }

      // Events KV（畢展直式 poster，桌面左半）：有 data.poster 才顯示（加 .has-kv，CSS 只在 md 顯示）；
      // 無 poster → 不渲染 KV，右側 list 仍靠右（user 2026-08-17）
      const kvBox = document.getElementById('events-kv');
      const kvImg = /** @type {HTMLImageElement | null} */ (document.getElementById('events-kv-img'));
      if (kvBox && kvImg) {
        if (data.poster) {
          kvBox.classList.add('has-kv');
          // 海報進場：四方向隨機滑入（revealHidden 同 gallery；#events-kv col14-20 ≈ 直式海報自然寬 → 直接當遮罩，
          //   ±110 過衝覆蓋「≈」餘量）。⚠️等圖「實際載完」才播，否則揭開的是空盒、圖之後才 pop 出來無動畫（user 2026-08-19）。
          const dir = revealHidden();
          kvBox.style.overflow = 'clip';
          const animate = typeof gsap !== 'undefined' && !prefersReducedMotion();
          // ⚠️ 用 autoAlpha 藏（非 gsap.set(dir)）：圖未載完時 element 0×0 → xPercent:±110 解析成 0px＝沒真的藏，
          //   圖載完那幀會先閃現最終位再跳藏定位滑入。autoAlpha:0 先隱形，等「圖有尺寸」再設方向+現身+滑入（同幀無閃）。
          if (animate) gsap.set(kvImg, { autoAlpha: 0 });
          // 真桌面：海報＋主影片合一屏、works 同 grid（user 2026-10-20，CSS 在 cards.css .dsd-media-row）
          // 直向手機同一套：海報上半屏、影片下半屏（user 2026-10-29）
          if (deskLike) document.getElementById('dsd-desc-section')?.classList.add('dsd-media-row');
          kvImg.src = data.poster;
          if (animate) {
            let ran = false;
            const run = () => {
              if (ran) return;   // ScrollTrigger／IO 保險兩路都會叫
              ran = true;
              gsap.set(kvImg, { ...dir, autoAlpha: 1 });   // 此刻圖已有尺寸 → ±110 解析成真實位移
              gsap.to(kvImg, { xPercent: 0, yPercent: 0, duration: revealDur(kvImg), ease: EASE.enter, overwrite: true, clearProps: 'transform' });
            };
            const playPoster = () => {
              if (typeof ScrollTrigger !== 'undefined' && eventsSection) {
                ScrollTrigger.create({ trigger: eventsSection, start: 'top 85%', once: true, onEnter: run });
                // 保險：iPad 實測海報偶爾不現身（trigger 沒來；user 2026-10-31）→ IO 看到區塊進畫面就放行
                if ('IntersectionObserver' in window) {
                  const io = new IntersectionObserver((es) => { if (es.some(x => x.isIntersecting)) { io.disconnect(); run(); } }, { rootMargin: '0px 0px -15% 0px' });
                  io.observe(eventsSection);
                  registerPageCleanup(() => io.disconnect());
                }
              } else { run(); }
            };
            if (kvImg.complete && kvImg.naturalWidth) playPoster();
            else kvImg.addEventListener('load', playPoster, { once: true });
          }
          // 退場同進場四向隨機、重抽（遮罩＝kvBox overflow:clip 兩軸都裁）
          registerPageExit(() => playRevealExit([kvImg], { fourWay: true }));
        } else {
          kvBox.classList.remove('has-kv');
          kvImg.removeAttribute('src');
        }
      }

      // Per-event galleries：桌面一屏 tab 切換、手機每 event 一段（renderEventGalleries）
      await renderEventGalleries(data);

      // Ref btn（back btn 右邊）：從 data.events 抽 non-exhibition refs 渲染 popover；無 refs → btn 整顆 hide
      await setupRefBtn(data);

      // 共用渲染函式：自架影片（.m3u8 HLS / 直連 mp4 等）套 lightbox 同款自訂 UI（createLightboxVideo）——
      //   取代原生 controls，跟 lightbox / 首頁 WATCH 播放器視覺一致（手機 / 全螢幕自動退回原生 controls）；
      //   root 內建 max-width:960 + aspect-ratio 覆蓋掉 → 填滿外層既有 aspect-video wrapper。
      //   其餘（YouTube / Vimeo / 其他 embed）維持 iframe。player 收集進 videoPlayers 供離頁 destroy。
      const videoPlayers = [];
      const renderVideoInto = (wrapper, url) => {
        if (isHlsUrl(url) || isDirectVideoUrl(url)) {
          const player = createLightboxVideo(url, SCCDHelpers.ACCENT_COLORS[1], { autoplay: false });
          Object.assign(player.el.style, { maxWidth: 'none', aspectRatio: 'auto', width: '100%', height: '100%' });
          wrapper.innerHTML = '';
          wrapper.appendChild(player.el);
          videoPlayers.push(player);
        } else {
          wrapper.innerHTML = `<iframe class="w-full h-full" title="影片 Video" src="${url}" frameborder="0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
        }
      };

      // 主影片（per-event gallery 上方）— hidden 在外層 #video-outer-section
      const videoOuter = document.getElementById('video-outer-section');
      const videoWrapper = document.getElementById('video-wrapper');
      if (videoOuter && videoWrapper) {
        if (data.videoUrl) {
          // 海報那屏是並排版（真桌面有海報）＝影片搬去海報旁邊、原影片屏維持藏；空 wrapper 先搬（同下：移動含 iframe 的節點會 reload）
          const descSec = document.getElementById('dsd-desc-section');
          const mediaSlot = document.getElementById('events-video');
          if (mediaSlot && descSec?.classList.contains('dsd-media-row')) {
            mediaSlot.appendChild(videoWrapper);
            mediaSlot.classList.add('has-video');
            descSec.classList.add('has-video');
          } else {
            videoOuter.classList.remove('hidden');
          }
          // 先對「空」wrapper 套 clip-reveal（setupClipReveal 會 reparent），再注入 iframe →
          // iframe 在 reparent 之後才建立，避免「移動含 iframe 的節點會 reload iframe」的雷
          revealVideoOnScroll(videoWrapper);
          renderVideoInto(videoWrapper, data.videoUrl);
        } else {
          videoOuter.classList.add('hidden');
          videoWrapper.innerHTML = '';
        }
      }

      // 紀錄影片（per-event gallery 下方）— hidden 在外層 #documentary-outer-section
      const docOuter = document.getElementById('documentary-outer-section');
      const docWrapper = document.getElementById('documentary-video-wrapper');
      if (docOuter && docWrapper) {
        if (data.documentaryUrl) {
          docOuter.classList.remove('hidden');
          // 同主影片：先 wrap 空 wrapper 再注入 iframe
          revealVideoOnScroll(docWrapper);
          renderVideoInto(docWrapper, data.documentaryUrl);
        } else {
          docOuter.classList.add('hidden');
          docWrapper.innerHTML = '';
        }
      }

      // 影片捲出視窗即暫停（同 about works 的 pauseVideosOffscreen）：createLightboxVideo 回傳的 el 是外層
      // wrapper div，真正要 observe 的是裡面的 <video>；YouTube 分支則是 <iframe>。此刻 renderVideoInto 已填好內容。
      pauseVideosOffscreen(
        [videoWrapper, docWrapper].filter(Boolean)
          .map(w => w.querySelector('video, iframe')).filter(Boolean)
      );

      // 影片區離頁退場：對已 wrap 的 wrapper 只做位移滑出（playRevealExit 不 reparent → 不 reload iframe）；四向隨機重抽。
      // viewportOnly + display:none(.hidden) 過濾會自動略過未顯示 / 不在視窗的影片區
      registerPageExit(() => playRevealExit([videoWrapper, docWrapper].filter(Boolean), { fourWay: true }));

      // 自架影片離頁清理：createLightboxVideo 的 destroy() 已含 detachVideoSource（解 hls.js instance）
      // + document listener 解綁 + killTweens；SPA innerHTML swap 前統一 destroy，避免殘留
      registerPageCleanup(() => { videoPlayers.forEach(p => p.destroy()); });

      // Prev / Next 雙卡：sort desc 下 idx+1 = 上一屆（較舊，左），idx-1 = 下一屆（較新，右）；**wrap 循環**。
      // user 2026-07-09：第一屆（最新）的右卡要接「最後一屆（最舊）」、最後一屆的左卡接第一屆 → 環狀導覽
      const idx = shows.indexOf(current);
      const prev = shows[(idx + 1) % shows.length];
      const next = shows[(idx - 1 + shows.length) % shows.length];

      setupNextProject(prev, next);

      // Sticky info card + hero chip scroll-driven collapse
      // 必須在 events / galleries / nextProject 都渲染完才 init（依賴它們的 DOM 計算 sticky 範圍）
      setupStickyAndHeroChips(data, year);

      // gallery / events 的 ScrollTrigger 建立在「影片區塊還 hidden」的短佈局上——影片 unhide 後
      // 下方全部下移一屏，start 沒重算＝reveal 在 gallery 進視窗前一屏就提早跑完（user 2026-08-19）。
      // 全部區塊渲染定案後統一 refresh 重算各 trigger 的 start。
      if (typeof ScrollTrigger !== 'undefined') ScrollTrigger.refresh();

    } else {
      window.location.href = '404.html';
    }
  } catch (error) {
    console.error('Error loading degree show detail data:', error);
  }
}

// ── 手機 hero 進退場 ────────────────────────────────────────────────────────
// 比照桌面 hero-animation 的邏輯做手機版：
//   - 3 張字卡各包一層 overflow:hidden mask wrapper，從隨機 4 方向滑入（= 桌面 hero-title-wrapper 同構）
//   - 進場順序對齊桌面 data-hero-enter：年份(1) 先進、英中標題(2) 一起、+0.5s 接續
//   - bg 圖 img 在 .hero-mobile-bg 遮罩內隨機方向滑入（= 桌面 .hero-banner 進場；2026-08-16 由 clip-path 改）
//   - 退場反向：chip 隨機方向滑出 + bg clip 收合（同桌面 playHeroExit 0.5s / stagger 0.06）
// 旋轉 var 細節：CSS `.hero-mobile-text > *` 對「直接子元素」套 rotate(--hero-mobile-rot)；
// chip 包進 wrapper 後不再是直接子 → 把 chip 的 inline rotation var 轉移到 wrapper（旋轉跟著 wrapper，
// chip 在 rotated mask 內滑動，同桌面 wrapper rotate + child slide 的結構）。margin 同理轉移。
function setupHeroMobileEntrance() {
  if (!SCCDHelpers.isMobileLayout() || typeof gsap === 'undefined') return;
  const mobile = document.querySelector('.hero-mobile');
  if (!mobile) return;
  const bg = /** @type {HTMLElement | null} */ (mobile.querySelector('.hero-mobile-bg'));
  const yearChip = /** @type {HTMLElement | null} */ (mobile.querySelector('.hero-mobile-text-en'));
  const titleEnChip = /** @type {HTMLElement | null} */ (mobile.querySelector('.hero-mobile-title'));
  const titleZhChip = /** @type {HTMLElement | null} */ (mobile.querySelector('.hero-mobile-title-cn'));
  const chips = [yearChip, titleEnChip, titleZhChip].filter(Boolean);
  if (!bg && chips.length === 0) return;

  const DIRS = [
    { xPercent: 0, yPercent: -110 },
    { xPercent: 0, yPercent: 110 },
    { xPercent: -110, yPercent: 0 },
    { xPercent: 110, yPercent: 0 },
  ];
  // chips 與 bg img 都 ±110 過衝（貼齊 100 有 dpr hairline／1px 殘線，同 faculty SLIDE_MAP；user 2026-10-27 全站改）
  const IMG_DIRS = DIRS;
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];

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
    // 直向手機隨機水平落點（hero-mobile-sync 寫在 chip 上）同理轉給 wrapper（wrapper 才是 flex 子項）
    if (chip.style.alignSelf) {
      wrapper.style.alignSelf = chip.style.alignSelf;
      chip.style.alignSelf = '';
    }
    chip.parentNode.insertBefore(wrapper, chip);
    wrapper.appendChild(chip);
  });

  // 先同步 set 初始藏起狀態（同一個 task 內，sync 剛把 .hero-mobile visibility 打開、瀏覽器還沒 paint → 不閃）
  chips.forEach(chip => gsap.set(chip, pick(DIRS)));
  const bgImg = /** @type {HTMLElement|null} */ (bg ? bg.querySelector('img') : null);
  if (bgImg) gsap.set(bgImg, pick(IMG_DIRS));

  // paused + double-rAF 才 play：loadDegreeShowDetail 後段（events/galleries render）會把首次 paint
  // 拖到 timeline 開跑後 ~900ms —— GSAP 時間制，paint 出來時年份 0.9s tween 已近跑完 = 視覺「閃一下出來」
  // （user 2026-06-11；playwright 實測首個可見 frame 年份已在 90% 進度）。等 paint 後才起跑，整段進場可見。
  const tl = gsap.timeline({ paused: true, defaults: { ease: EASE.enter } });
  if (bgImg) {
    tl.to(bgImg, { xPercent: 0, yPercent: 0, duration: revealDur(bgImg), clearProps: 'transform' }, 0);
  }
  // 年份先、英中標題在它跑到 MOTION.CHAIN 時一起進（同桌面 hero；時長＝全站速度規則）
  const groups = [[yearChip].filter(Boolean), [titleEnChip, titleZhChip].filter(Boolean)];
  let at = 0;
  groups.forEach(group => {
    if (group.length === 0) return;
    let longest = 0;
    group.forEach(chip => {
      const duration = revealDur(chip);
      longest = Math.max(longest, duration);
      tl.to(chip, { xPercent: 0, yPercent: 0, duration, clearProps: 'transform' }, at);
    });
    at += longest * MOTION.CHAIN;
  });
  requestAnimationFrame(() => requestAnimationFrame(() => tl.play()));

  registerPageExit(() => {
    if (typeof gsap === 'undefined') return Promise.resolve();
    return new Promise(resolve => {
      const out = gsap.timeline({ onComplete: resolve });
      chips.forEach((chip, i) => {
        out.fromTo(chip, { xPercent: 0, yPercent: 0 }, { ...pick(DIRS), duration: DUR.medium, ease: EASE.exit, overwrite: true }, i * 0.06);
      });
      if (bgImg) {
        // to（非 fromTo）：進場中從當下位置倒帶、進場完成 computed 0,0，都不會先跳回全開
        out.to(bgImg, { ...pick(IMG_DIRS), duration: DUR.medium, ease: EASE.exit, overwrite: true }, 0);
      }
    });
  });
}

// 影片 clip-reveal + scroll 觸發。
// ⚠️ 不用 animateCardsClipReveal：它把 ScrollTrigger 掛在被 yPercent:100 推下「整個影片高」的 wrapper 上，
//    aspect-video 桌面 full-width 很高（~700px+）→ 該 trigger 元素 top 被推下一個影片高
//    → 'top 90%' 要多捲一整個影片高才 fire = 進場很晚（user 2026-06-08「往下很多才進場」）。
//    改成：ST 掛在 setupClipReveal 建的「穩定 .clip-reveal-wrapper」(留在版面 slot、不位移) → 影片頂進視窗下緣就 reveal。
// 方向四向隨機（user 2026-11-21 全站四向）：fourWay＝遮罩兩軸都裁；.clip-reveal-wrapper 是 block、影片 w-full＝遮罩就是影片自己的框
function revealVideoOnScroll(wrapper) {
  const [el] = setupClipReveal([wrapper], { fourWay: true }); // wrap + 藏到隨機一邊；wrapper 被 reparent 進 .clip-reveal-wrapper
  if (!el) return;
  const slot = wrapper.parentElement;      // 穩定的版面 slot（clip-reveal-wrapper）
  const play = () => playClipReveal([wrapper]);
  if (slot && typeof ScrollTrigger !== 'undefined') {
    const r = slot.getBoundingClientRect();
    // 已在視窗下緣內 → 立即播（once ST 對「建立當下已過 start」不可靠）；否則捲到影片頂進視窗才播
    if (r.top < (window.innerHeight || 0) * 0.9) play();
    else ScrollTrigger.create({ trigger: slot, start: 'top 90%', once: true, onEnter: play });
  } else {
    play();
  }
}

/**
 * Next Project section setup（左 = older / 上方，右 = newer / 下方 50% offset）
 * 桌面：兩張海報 56vw 各占 80% 視覺、預設 50% 黑 dim、hover 取消 dim + 顯示三 chip（年份/英/中）
 *      其中 chip 隨機色 + 旋轉 + 水平範圍（左 0-50vw / 右 51-100vw）；另一張同時 clip-path 掃入隨機色（仿首頁 newsOverlay）
 * 手機：簡單 stack
 */
function setupNextProject(prev, next) {
  const { year: prevYear, data: prevData } = prev;
  const { year: nextYear, data: nextData } = next;
  const CLIP_DIRS = [
    { hidden: 'inset(100% 0 0 0)', shown: 'inset(0% 0 0 0)' },   // 上→下
    { hidden: 'inset(0 0 100% 0)', shown: 'inset(0 0 0% 0)' },   // 下→上
    { hidden: 'inset(0 100% 0 0)', shown: 'inset(0 0% 0 0)' },   // 右→左
    { hidden: 'inset(0 0 0 100%)', shown: 'inset(0 0 0 0%)' },   // 左→右
  ];

  // 本地隨機旋轉：-6° ~ 6°（不含 0），手機色塊卡與桌面 poster cards 共用
  const localRot = () => {
    let deg;
    do { deg = Math.round(Math.random() * 12) - 6; } while (deg === 0);
    return deg;
  };
  // 標題 label（year/title-en/title）旋轉收到 ±1~2°（比 poster ±6° 小很多）：寬標題×大角度→旋轉 bbox 變高，
  // separateStacked 為避免 en/zh 色卡重疊要補很大 margin（實測 5° 補 161px、3° 補 119px→中標題掉出畫面，
  // user 2026-08-17「gap 太大、確保都在畫面裡」）；±1~2° 時 margin 幾乎歸零、en↔zh gap 收回 flex 24px。
  // 仍在全站旋轉標題 ±2~4° 上限內（那是上限非下限，見 memory feedback_slidein_title_rotation_cap_4deg_all_types）。
  const labelRot = () => (Math.random() < 0.5 ? -1 : 1) * (1 + Math.random());

  // 標題文字包進 .dshow-title-inner（marquee row>inner 結構；過長時 applyMarqueeOverflow 換兩份 copy）
  const setTitle = (el, text) => {
    if (!el) return;
    // 空標題（該屆只填 EN 或只填 ZH）→ display:none：否則空的 .dshow-next-title 仍佔一塊 accent 底色卡
    //（同 hero setHeroTitle；hugTitleBox/separateStacked 都 guard offsetParent===null 會自動跳過）。
    if (!text) { el.style.display = 'none'; return; }
    el.style.display = '';
    const span = document.createElement('span');
    span.className = 'dshow-title-inner';
    span.textContent = text;
    el.replaceChildren(span);
  };

  // 手機左右並排色塊卡（user 2026-07-09 取消 poster thumbnail）：隨機 accent 底 + 隨機旋轉 +
  // 年份 / 英文名 / 中文名；兩張互異色。版面（並排 / 高低落差 / 黑字）在 variables.css .dsd-next-card-m
  const mobPrevColor = SCCDHelpers.getRandomAccentColor();
  const mobNextPool = SCCDHelpers.ACCENT_COLORS.filter(c => c !== mobPrevColor);
  const mobNextColor = mobNextPool[Math.floor(Math.random() * mobNextPool.length)];
  // 直向手機（user 2026-10-29）：一屏上下交疊兩張上下屆 banner（同桌面吃封面 coverImage／poster；沒圖＝灰底），
  // 標題 chip 常駐疊在圖上（手機沒 hover），點哪張直接換頁、不蓋另一張；矮橫向維持色塊卡
  const phoneCards = isPortraitPhone();
  const setMobile = (key, year, data, color) => {
    const link = /** @type {HTMLAnchorElement | null} */ (document.getElementById(`${key}-link-m`));
    const yearEl = document.getElementById(`${key}-year-mobile`);
    const titleEnEl = document.getElementById(`${key}-title-en-mobile`);
    const titleEl = document.getElementById(`${key}-title-mobile`);
    if (link) {
      link.href = DSD_HREF + new URLSearchParams({ year, ...(data.id ? { id: data.id } : {}) }).toString();
      link.style.transform = `rotate(${localRot()}deg)`;
      if (phoneCards) {
        const img = /** @type {HTMLImageElement | null} */ (link.querySelector('.dsd-next-img-m'));
        const src = data.coverImage || data.poster;
        if (img && src) img.src = src;
        else link.classList.add('no-img');
        // 海報照原比例不裁、在自己那半屏內隨機落點（字卡固定在半屏角上，user 2026-10-29「海報可以更自由分佈」）
        link.style.setProperty('--poster-x', Math.random().toFixed(3));
        link.style.setProperty('--poster-y', Math.random().toFixed(3));
        link.querySelectorAll('.dsd-next-labels-m > p').forEach(p => {
          /** @type {HTMLElement} */ (p).style.background = color;
          /** @type {HTMLElement} */ (p).style.transform = `rotate(${labelRot()}deg)`;
        });
      } else {
        link.style.background = color;
      }
    }
    if (yearEl) yearEl.textContent = year;
    setTitle(titleEnEl, data.title_en);
    setTitle(titleEl, data.title);
  };
  setMobile('prev', prevYear, prevData, mobPrevColor);
  setMobile('next', nextYear, nextData, mobNextColor);

  // 上下屆標題過長 → 換行（不再 marquee，user 2026-08-17）；wrap 規則在 lists.css .dshow-next-title

  if (SCCDHelpers.isMobileLayout()) {
    // 直向 banner 上的標題 chip：色卡寬收到最寬 wrap 行（同 hero／桌面 labels；隱藏的那套 offsetParent null 自動跳過）
    if (phoneCards) document.fonts.ready.then(() => requestAnimationFrame(() => {
      document.querySelectorAll('.dsd-next-labels-m .dshow-next-title').forEach(el => hugTitleBox(/** @type {HTMLElement} */ (el)));
    }));
    // 手機點擊 next/prev 離頁：色塊卡 clip-reveal 收出（user 2026-09-11「手機點 next/prev 也要 clip-reveal 出場」）。
    // clip-path inset 收（不 wrap DOM、不動兩卡 overlap/stagger 佈局）；隨機四方向、只收視窗內的卡。inset(0) 起點供 gsap interpolate。
    const mCards = /** @type {HTMLElement[]} */ ([document.getElementById('prev-link-m'), document.getElementById('next-link-m')].filter(Boolean));
    mCards.forEach(c => { c.style.clipPath = 'inset(0 0 0 0)'; });
    const HIDE = ['inset(0 0 100% 0)', 'inset(100% 0 0 0)', 'inset(0 100% 0 0)', 'inset(0 0 0 100%)'];
    registerPageExit(() => {
      if (typeof gsap === 'undefined' || prefersReducedMotion()) return Promise.resolve();
      const live = mCards.filter(c => { const r = c.getBoundingClientRect(); return r.bottom > 0 && r.top < window.innerHeight; });
      if (!live.length) return Promise.resolve();
      return new Promise(res => {
        let n = live.length;
        live.forEach((c, i) => gsap.to(c, {
          clipPath: HIDE[Math.floor(Math.random() * HIDE.length)],
          duration: DUR.medium, ease: EASE.exit, delay: i * 0.06, overwrite: true,
          onComplete: () => { if (--n <= 0) res(); },
        }));
      });
    });
    return;
  }

  // 桌面 desktop
  const setDesktop = (key, year, data) => {
    const link = /** @type {HTMLAnchorElement | null} */ (document.getElementById(`${key}-link`));
    const img = /** @type {HTMLImageElement | null} */ (document.getElementById(`${key}-img`));
    const yearEl = document.getElementById(`${key}-year`);
    const titleEnEl = document.getElementById(`${key}-title-en`);
    const titleEl = document.getElementById(`${key}-title`);
    if (link) link.href = DSD_HREF + new URLSearchParams({ year, ...(data.id ? { id: data.id } : {}) }).toString();
    // 上下屆卡片吃 list 封面（橫式 cover），非直式 poster（user 2026-08-17）。
    // 兩者皆空（新屆後台還沒傳圖）→ 比照 list 灰底 placeholder：藏 img（含 HTML 預設 src，
    // 否則 img.src='' 壞圖＝卡片高度歸零、標題 hover 不到也點不到），高度由 recompute 以同 ratio 補。
    const imgSrc = data.coverImage || data.poster;
    if (img && imgSrc) {
      img.src = imgSrc;
    } else if (img) {
      img.removeAttribute('src');
      img.style.display = 'none';
      const card = document.getElementById(`${key}-card`);
      if (card) card.style.background = 'var(--gray-8)';
    }
    if (yearEl) yearEl.textContent = year;
    setTitle(titleEnEl, data.title_en);
    setTitle(titleEl, data.title);
  };
  setDesktop('prev', prevYear, prevData);
  setDesktop('next', nextYear, nextData);

  // 海報隨機旋轉，兩張獨立（localRot 在上方手機區塊前定義）。
  // 2026-08-16 進退場改 clip-reveal：link 當遮罩（overflow:clip＋承載旋轉 → 滑動跟著旋轉角、不切角），
  // 旋轉從 card 移到 link、card 的 transform 讓給 GSAP xPercent 滑動；hover 色卡掃入（#X-clip）維持 clip-path 不動。
  const prevCard = /** @type {HTMLElement | null} */ (document.getElementById('prev-card'));
  const nextCard = /** @type {HTMLElement | null} */ (document.getElementById('next-card'));
  [document.getElementById('prev-link'), document.getElementById('next-link')].forEach(link => {
    if (!link) return;
    link.style.overflow = 'hidden';   // hidden 非 clip：iPad Safari 旋轉遮罩沒裁到 GSAP 位移的卡（同 cards.css faculty mask，user 2026-10-31）
    const deg = localRot();
    link.dataset.rot = String(deg);   // hover 轉正、離開換新角（setupHover）要跟這個角比
    link.style.transform = `rotate(${deg}deg)`;
  });

  // Labels：rotation 各自隨機（init 時固定）；底色 cardColor 改為每次 mouseenter 重新挑
  // → 同張海報的 3 chip 仍共用同一色，但跨 hover 不一定相同
  const LABEL_IDS = ['year', 'title-en', 'title'];
  // hero 式 clip-reveal（滑動＋遮罩，同全站 nav chip）：原 HTML 只 transition clip-path，補上 translate 讓遮罩之外
  // 再加滑入位移（navChipHidden 沿旋轉軸算、與 inline rotate 共存）。
  // ⚠️ 一律整串寫、不讀回：shorthand 含 var() 時只要單設一個 longhand（例 transitionDelay），style.transition
  // 就讀回 ''＝「存起來再還原」會把 transition 整個刪掉→ chip 瞬間出現（user 2026-10-20 報 hover 沒 clip-reveal）
  const labelTransition = (delay = 0) =>
    `clip-path var(--dur-medium) var(--ease-wipe) ${delay}s, translate var(--dur-medium) var(--ease-wipe) ${delay}s`;
  // 保留每次 hover 的不同構圖，但只從安全位置預設中挑選。
  const LABEL_PLACEMENTS = {
    prev: [
      { left: '5vw', bottom: '20%' },
      { left: '9vw', bottom: '14%' },
      { left: '4vw', bottom: '28%' },
    ],
    next: [
      { right: '5vw', top: '20%' },
      { right: '9vw', top: '14%' },
      { right: '4vw', top: '28%' },
    ],
  };
  const resetTitleSpacing = (key) => {
    const zh = document.getElementById(`${key}-title`);
    if (zh) zh.style.marginTop = '';
  };
  const keepLabelsInViewport = (labels) => {
    const safeInset = 24;
    labels.style.translate = '';
    const rect = labels.getBoundingClientRect();
    const dx = rect.left < safeInset ? safeInset - rect.left
      : rect.right > window.innerWidth - safeInset ? window.innerWidth - safeInset - rect.right : 0;
    const dy = rect.top < safeInset ? safeInset - rect.top
      : rect.bottom > window.innerHeight - safeInset ? window.innerHeight - safeInset - rect.bottom : 0;
    labels.style.translate = `${Math.round(dx)}px ${Math.round(dy)}px`;
  };
  const placeLabels = (key) => {
    const labels = /** @type {HTMLElement | null} */ (document.getElementById(`${key}-labels`));
    if (!labels) return;
    const choices = LABEL_PLACEMENTS[key];
    const placement = choices[Math.floor(Math.random() * choices.length)];
    labels.style.translate = '';
    labels.style.left = placement.left || '';
    labels.style.right = placement.right || '';
    labels.style.top = placement.top || '';
    labels.style.bottom = placement.bottom || '';
    keepLabelsInViewport(labels);   // 同步量：caller 已把 link 瞬設到終態 0°（hover 轉正），等 rAF 會量到補間中的角度
  };
  ['prev', 'next'].forEach(key => {
    LABEL_IDS.forEach(id => {
      const el = /** @type {HTMLElement | null} */ (document.getElementById(`${key}-${id}`));
      if (!el) return;
      el.style.transform = `rotate(${labelRot()}deg)`;
      el.style.transition = labelTransition();
    });
  });

  // 上下屆標題比照 hero「滿版」：色卡寬度收到最寬 wrap 行（不撐到 max-width 留空 accent 底），再撐開英/中標題不重疊。
  // 標題 clip-path 藏著仍有 layout（offsetParent 非 null）→ 量得到；等字體 ready 才量（行寬吃字型）。
  // ⚠️ label 旋轉是 labelRot() ±1~2°（收窄過，見上）→ 寬標題 en/zh 極端情況仍可能微疊，separate 保底。
  // 觸控桌面排版（iPad 橫向）：沒有 hover → 兩組 title 字卡常駐、字級縮 md（lists.css .dsd-labels-static；user 2026-10-31
  // 「iPad 另外加上這些 title 卡片自動提前渲染好、大小比較小」）；不綁 hover（tap 的 emulated mouseenter 會再把字卡收掉）
  const staticLabels = !SCCDHelpers.canHover();
  document.fonts.ready.then(() => requestAnimationFrame(() => {
    if (staticLabels) ['prev', 'next'].forEach(key => document.getElementById(`${key}-labels`)?.classList.add('dsd-labels-static'));   // 先換字級再量寬
    document.querySelectorAll('#prev-labels .dshow-next-title, #next-labels .dshow-next-title')
      .forEach(el => hugTitleBox(/** @type {HTMLElement} */ (el)));
    ['prev', 'next'].forEach(resetTitleSpacing);
    if (staticLabels) {
      // 一組一色（兩組不同色，getRandomAccentColor 不連抽同色）；清掉 HTML 的 clip 藏態與 transition
      const colors = [SCCDHelpers.getRandomAccentColor(), SCCDHelpers.getRandomAccentColor()];
      ['prev', 'next'].forEach((key, i) => LABEL_IDS.forEach(id => {
        const el = /** @type {HTMLElement | null} */ (document.getElementById(`${key}-${id}`));
        if (!el) return;
        el.style.transition = 'none';
        SCCDHelpers.setInlineBg(el, colors[i]);
        el.style.clipPath = 'inset(0 0 0 0)';
        el.style.translate = '0px 0px';
      }));
      return;
    }
    // 初始藏定位 translate（hug 定寬後才量，寬度定了位移向量才準）：讓「第一次」hover reveal 也滑入（非只原地 wipe）。
    // 方向對齊各自的 hidden clip 遮罩側：prev window 在左＝'right'、next window 在右＝'left'。
    ['prev', 'next'].forEach(key => {
      const dir = key === 'prev' ? 'right' : 'left';
      LABEL_IDS.forEach(id => {
        const el = /** @type {HTMLElement | null} */ (document.getElementById(`${key}-${id}`));
        if (el) el.style.translate = navChipHidden(el, dir).translate;
      });
    });
  }));

  // 位置計算：等兩張圖載入完後，依 naturalWidth/Height 計算高度，設 next.top + stage.minHeight
  // labels 已搬進 card 內、靠 corner 絕對定位（左下 / 右上），不需要 JS 算 vw 位置
  // 2026-07-13 一屏 snap：疊放總高（prevH*0.5 + nextH）超出 viewport（上下各留 48 呼吸）時等比縮 posterW，
  // 並把原「66vw 寬 ±8vw 出血」的 116vw 構圖等比置中（縮小後不再貼死左右緣、空隙對稱）
  const recompute = () => {
    const stage = /** @type {HTMLElement | null} */ (document.getElementById('next-project-stage'));
    const prevImg = /** @type {HTMLImageElement | null} */ (document.getElementById('prev-img'));
    const nextImg = /** @type {HTMLImageElement | null} */ (document.getElementById('next-img'));
    const prevLink = /** @type {HTMLElement | null} */ (document.getElementById('prev-link'));
    const nextLink = /** @type {HTMLElement | null} */ (document.getElementById('next-link'));
    if (!stage || !prevImg || !nextImg || !prevLink || !nextLink) return;

    const vw = window.innerWidth;
    // 圖掛掉（404/壞檔）不整段放棄：比例用另一張或 1.4（直式海報）頂上、版面照算——
    // 原本 early-return 會讓 link 卡在 66vw 未 fit、top 未設，整區看起來壞掉
    const ratioOf = (img) => (img.naturalWidth ? img.naturalHeight / img.naturalWidth : 0);
    const rP = ratioOf(prevImg) || ratioOf(nextImg) || 1.4;
    const rN = ratioOf(nextImg) || ratioOf(prevImg) || 1.4;
    const availH = window.innerHeight - 96;
    // prev 下移 0.15 prevH（user 2026-07-13「上一屆 thumbnail 再往下一點」，不再貼 stage 頂）；
    // next 位置不動（仍以原 0.5 prevH 錨定）→ 兩張重疊更多。fit 分母取兩張各自底邊的較大者。
    const PREV_DROP = 0.15;
    const posterW = Math.min(vw * 0.66, availH / Math.max((PREV_DROP + 1) * rP, 0.5 * rP + rN));
    const prevTop = posterW * rP * PREV_DROP;
    const nextTop = posterW * rP * 0.5;
    const sideOffset = (vw - 1.16 * vw * (posterW / (vw * 0.66))) / 2;  // s=1 時 = 原 -8vw

    prevLink.style.width = posterW + 'px';
    prevLink.style.left = sideOffset + 'px';
    prevLink.style.top = prevTop + 'px';
    nextLink.style.width = posterW + 'px';
    nextLink.style.right = sideOffset + 'px';
    nextLink.style.top = nextTop + 'px';
    stage.style.minHeight = Math.max(prevTop + posterW * rP, nextTop + posterW * rN) + 'px';
    // 無圖灰底 placeholder（img 藏）沒天然高度 → 用「跟版面計算同一個 ratio」給高，stage/minHeight 才對得上
    if (prevImg.style.display === 'none') {
      const card = document.getElementById('prev-card');
      if (card) card.style.height = posterW * rP + 'px';
    }
    if (nextImg.style.display === 'none') {
      const card = document.getElementById('next-card');
      if (card) card.style.height = posterW * rN + 'px';
    }
  };

  const waitImg = (img) => new Promise(r => {
    if (!img) { r(undefined); return; }
    // 只看 complete（無 src / 已 error 也算 done）：卡在 && naturalWidth 會等一個永不 fire 的 load = recompute 永不跑
    if (img.complete) r(undefined);
    else {
      img.addEventListener('load', () => r(undefined), { once: true });
      img.addEventListener('error', () => r(undefined), { once: true });
    }
  });
  Promise.all([
    waitImg(/** @type {HTMLImageElement | null} */ (document.getElementById('prev-img'))),
    waitImg(/** @type {HTMLImageElement | null} */ (document.getElementById('next-img'))),
  ]).then(() => {
    recompute();
    window.addEventListener('resize', recompute);
    registerPageCleanup(() => window.removeEventListener('resize', recompute));
    createRevealTriggers();
  });

  // 追蹤目前顯示中的 label group（hover 中那組），供離頁退場收回（user 2026-09-11）。
  let shownLabelsKey = null;
  // Hover：被 hover 的 card → z 提高 + 顯示 labels group；另一張 → clip-path 掃入隨機色
  // （原「預設 50% 黑暗幕、hover 掀開」2026-10-01 撤：user「hover 不調不透明度」）
  const setupHover = (myKey, otherKey) => {
    const myLink = /** @type {HTMLElement | null} */ (document.getElementById(`${myKey}-link`));
    const otherLink = /** @type {HTMLElement | null} */ (document.getElementById(`${otherKey}-link`));
    const myLabels = /** @type {HTMLElement | null} */ (document.getElementById(`${myKey}-labels`));
    const otherClip = /** @type {HTMLElement | null} */ (document.getElementById(`${otherKey}-clip`));
    if (!myLink || !otherClip) return;

    // chip hero 式 clip-reveal（clip 遮罩＋同步 translate 滑入）：進出場方向每次重擲（pickNavDir 沿短邊
    // 四方向隨機，同全站 nav chip；user 2026-08-19，原固定 prev 左/next 右）。HIDDEN_INSET 只當量測中繼藏定位。
    const HIDDEN_INSET = myKey === 'prev' ? 'inset(0 100% 0 0)' : 'inset(0 0 0 100%)';
    const SHOWN_INSET  = 'inset(0 0 0 0)';

    myLink.addEventListener('mouseenter', () => {
      myLink.style.zIndex = '3';
      if (otherLink) otherLink.style.zIndex = '1';
      shownLabelsKey = myKey;
      // 海報 hover 轉正（全站卡片圖片規則，user 2026-10-21）：先瞬設 0° 讓下方 labels 定位在終態角度量，
      // 同一幀再從原角補間回 0（中間沒有 paint＝不閃）
      const fromRot = gsap.getProperty(myLink, 'rotation');
      gsap.set(myLink, { rotation: 0, overwrite: true });

      // 每次 hover 重新挑 cardColor（不一定每次都一樣），同步套到 3 個 chip
      // 同時每次 hover 重新 random 旋轉角度（chip 此時 clip-path 還是 hidden，新角度會在 reveal 時直接呈現）
      const myCardColor = SCCDHelpers.getRandomAccentColor();
      myLink.dataset.cardColor = myCardColor;
      if (myLabels) {
        // labels HTML 已從 h4/h2 改 <p>（舊 selector 抓不到 = hover 年份/標題全滅，user 2026-07-13 報修）
        const chips = /** @type {NodeListOf<HTMLElement>} */ (myLabels.querySelectorAll('p'));
        chips.forEach((chip) => {
          chip.style.transform = `rotate(${labelRot()}deg)`;   // ±1~2°（原 localRot ±6° 是「可見 hover 態」真兇：寬標題 en/zh 疊，user 2026-08-17）
          SCCDHelpers.setInlineBg(chip, myCardColor);
        });
        // 旋轉角每次 hover 重擲 → 每次都要重算 en↔zh 反疊 margin（init 那次是 clip-hidden 態、且原 hover 用
        // localRot ±6° 沒重算＝一直疊）。⚠️真兇二：clip-path **揭露中（inset 右側未收）getBoundingClientRect
        // 會回傳被裁的小 bbox**（實測 gap 量到 61、實際 −5）→ margin 補不夠、揭露完才疊（1/8、視旋轉組合）。
        // 量測時暫拿掉 en/zh clip-path 取「完整旋轉 bbox」補 margin，同幀內還原成「從 hidden 揭露」→ 正確且不閃。
        const enEl = document.getElementById(`${myKey}-title-en`);
        const zhEl = document.getElementById(`${myKey}-title`);
        if (enEl && zhEl) {
          enEl.style.transition = zhEl.style.transition = 'none';
          enEl.style.clipPath = zhEl.style.clipPath = 'none';
          void zhEl.offsetWidth;
          resetTitleSpacing(myKey);
          placeLabels(myKey);
          enEl.style.clipPath = zhEl.style.clipPath = HIDDEN_INSET;   // 回藏定位（仍 transition:none = snap；transition 由下方揭露時補回）
          void zhEl.offsetWidth;
        }
        // 進場四方向隨機：每顆 chip 先（transition 關掉）snap 到 pickNavDir 方向的藏定位（hidden→hidden 不可見），
        // reflow 後還原 transition 再揭露 → 從新方向滑入不閃。navChipHidden 讀 inline rotate（上面剛重擲的新角度）。
        chips.forEach((chip, i) => {
          chip.style.transition = 'none';
          const hid = navChipHidden(chip, pickNavDir(chip));
          chip.style.clipPath = hid.clipPath;
          chip.style.translate = hid.translate;
          void chip.offsetWidth;
          chip.style.transition = labelTransition(i * 0.08);   // 三顆錯開 0.08s
          chip.style.clipPath = SHOWN_INSET;
          chip.style.translate = NAV_CHIP_SHOWN.translate;   // 滑入回原位（clip 遮罩之外的位移）
        });
      }

      // 隨機方向 + 隨機色，先 disable transition snap 到 hidden 再 reflow + apply shown
      // clip color 從候選排除掉「被 hover 卡片的 cardColor」，避免文字底色與覆蓋色撞色
      const dir = CLIP_DIRS[Math.floor(Math.random() * CLIP_DIRS.length)];
      const clipPool = SCCDHelpers.ACCENT_COLORS.filter(c => c !== myCardColor);
      const color = clipPool[Math.floor(Math.random() * clipPool.length)];
      otherClip.dataset.hiddenClip = dir.hidden;
      otherClip.style.transition = 'none';
      otherClip.style.clipPath = dir.hidden;
      SCCDHelpers.setInlineBg(otherClip, color);
      void otherClip.offsetHeight;
      otherClip.style.transition = 'clip-path var(--dur-medium) var(--ease-wipe)';
      otherClip.style.clipPath = dir.shown;
      gsap.fromTo(myLink, { rotation: fromRot }, { rotation: 0, duration: DUR.fast, ease: EASE.enterSoft });
    });

    myLink.addEventListener('mouseleave', () => {
      if (shownLabelsKey === myKey) shownLabelsKey = null;
      const deg = SCCDHelpers.rerollAngle(localRot, myLink.dataset.rot);   // 離開換新角（跟上次靜止角差 ≥1°）
      myLink.dataset.rot = String(deg);
      gsap.to(myLink, { rotation: deg, duration: DUR.fast, ease: EASE.enterSoft, overwrite: true });
      if (myLabels) {
        const chips = /** @type {NodeListOf<HTMLElement>} */ (myLabels.querySelectorAll('p'));
        chips.forEach((chip) => {
          chip.style.transition = labelTransition();   // 出場不錯開
          const hid = navChipHidden(chip, pickNavDir(chip));   // 出場也每次重擲四方向；沿旋轉軸滑回藏定位
          chip.style.clipPath = hid.clipPath;
          chip.style.translate = hid.translate;
        });
      }
      otherClip.style.clipPath = otherClip.dataset.hiddenClip || 'inset(100% 0 0 0)';
    });
  };
  if (!staticLabels) {
    setupHover('prev', 'next');
    setupHover('next', 'prev');
  }

  // 進場：card 在 link 遮罩內滑入（方向沿用舊 wipe：prev 由左、next 由右；±110 過衝防 dpr hairline）。
  // 藏定位立即設（防閃現）；ScrollTrigger 延到圖片載入＋recompute 佈局完成後才建——link 的 top/width
  // 全由 recompute 決定，先建會用「佈局前」幾何算 start，差距夠大時永不觸發＝卡片卡在遮罩外不出現
  // （user 2026-08-16 報：右卡 hover 有反應但縮圖不見）。
  const canReveal = typeof ScrollTrigger !== 'undefined' && typeof gsap !== 'undefined';
  if (canReveal) {
    if (prevCard) gsap.set(prevCard, { xPercent: -110, yPercent: 0, x: 0, y: 0 });
    if (nextCard) gsap.set(nextCard, { xPercent: 110, yPercent: 0, x: 0, y: 0 });
  }
  const createRevealTriggers = () => {
    if (!canReveal) return;
    [prevCard, nextCard].forEach(el => {
      if (!el) return;
      ScrollTrigger.create({
        // trigger 用 link 遮罩（不位移、佈局已定案）而非被 xPercent 推走的 card
        trigger: el.parentElement || el,
        start: 'top 85%',
        once: true,
        onEnter: () => gsap.to(el, { xPercent: 0, duration: DUR.medium, ease: EASE.wipe }),
      });
    });
  };

  // 離頁退場：已進場＋在視窗內的卡沿原方向滑出；未進場（仍在 ±110）→ kill 跳過，
  // 防 hidden→hidden 補間掃過可見區（同 hero banner 退場 guard）。
  const exitCard = (card, outX) => {
    if (!card) return null;
    const x = Number(gsap.getProperty(card, 'xPercent')) || 0;
    if (Math.abs(x) >= 105) { gsap.killTweensOf(card); return null; }
    const r = card.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= window.innerHeight) return null;
    return new Promise(res => gsap.to(card, { xPercent: outX, duration: DUR.medium, ease: EASE.exit, overwrite: true, onComplete: res }));
  };
  // 離頁退場：正在顯示（hover 中）的 title 字卡也 clip-reveal 收回（user 2026-09-11「桌面 title 字卡少了 reveal 出場」）。
  // 沿用 mouseleave 收法（clip-path hidden + translate navChipHidden，走 labelTransition CSS 0.5s）；只有真的在顯示才收+await。
  const exitLabels = () => {
    // 觸控（字卡常駐、沒有 hover 狀態）＝兩組都收（user 2026-11-11 iPad「title 沒有做出場」）
    const keys = staticLabels ? ['prev', 'next'] : shownLabelsKey ? [shownLabelsKey] : [];
    if (!keys.length || typeof gsap === 'undefined' || prefersReducedMotion()) return null;
    const chips = /** @type {HTMLElement[]} */ (keys.flatMap(k => [...(document.getElementById(`${k}-labels`)?.querySelectorAll('p') || [])]));
    if (!chips.length) return null;
    chips.forEach(chip => {
      chip.style.transition = labelTransition();
      const hid = navChipHidden(chip, pickNavDir(chip));
      chip.style.clipPath = hid.clipPath;
      chip.style.translate = hid.translate;
    });
    return new Promise(res => setTimeout(res, DUR.medium * 1000));   // 同 labelTransition（--dur-medium）
  };
  registerPageExit(() => Promise.all([exitCard(prevCard, -110), exitCard(nextCard, 110), exitLabels()].filter(Boolean)));
}

// ── Per-event gallery rendering ────────────────────────────────────────────
// 依 ev.type 分流取圖：
//   - 'exhibition' (default)：ev.images
//   - 'forum' / 'workshop' / 'lecture' 等：依 ev.refs[] 撈 activities source item 的 images，只取第一個有圖的 ref
//   - linked 型（isRef）：不取圖（資訊在 ref popover／桌面 tab 說明卡）
// 版面：桌面＝一屏 tab 切換、每個 event 都有 tab（沒圖右側留空，buildDesktopEventTabs）；
//      手機／矮橫向＝有圖的 event 每個一段＋sticky tab strip 捲動（照舊）
async function renderEventGalleries(data) {
  const root = document.getElementById('event-galleries-root');
  if (!root) return;
  root.innerHTML = '';

  const items = [];
  for (const ev of (Array.isArray(data.events) ? data.events : [])) {
    const pool = ev.isRef ? [] : (ev.type && ev.type !== 'exhibition') ? await firstRefImages(ev) : ev.images;
    // detail 每個活動 gallery 最多 10 張：關聯活動照片無法在後台子選，一律截前 10（user 2026-08-17）
    items.push({ ev, en: ev.nameEn || '', zh: ev.name || '', pool: Array.isArray(pool) ? pool.slice(0, 10) : [] });
  }

  if (SCCDHelpers.isMobileLayout() && !isPortraitPhone()) {
    const withImgs = items.filter(it => it.pool.length);
    if (!withImgs.length) return;
    withImgs.forEach((it, i) => appendExhibitionSection(root, i, it.pool, it.en, it.zh));
    // 手機子展覽 tab strip（user 2026-07-09）：主影片下方的 sticky tab 列（點擊捲到該子展覽 + scroll-spy 高亮）
    buildMobileEventStrip(root);
  } else if (items.length) {
    buildDesktopEventTabs(root, items);
  }
}

// 桌面 tab 說明區＝原上方 events 清單的三欄、一欄一塊 box（user 2026-10-20）：① 日期 ② 講者 ③ 地點＋城市。
// 名稱已在 tab 上不重複（user）；字一律 bold；英中是短行標籤 → 緊湊英中距（同原清單 mb-en-zh-s）。空欄不出 box
// phone（直向手機，user 2026-10-29）：三塊併成一個 box＝about Programs 說明卡同結構（[data-class-hl] 外框留 padding＋[data-class-text] 內捲、
// 高＝圖下剩的空間，variables.css --class-text-h）；每行不換行（.dsd-mq-line 超出才 marquee，cards.css 手機自動捲）
function eventBoxesHtml(ev, phone = false) {
  const txt = (t) => phone ? `<span class="dsd-mq-inner">${t}</span>` : t;
  const mq = phone ? 'dsd-mq-line ' : '';
  const pair = (en, zh) => (en || zh) ? `<div>${en ? `<p class="${mq}font-bold${zh ? ' mb-en-zh-s' : ''}">${txt(en)}</p>` : ''}${zh ? `<p class="${mq}font-bold" data-zh>${txt(zh)}</p>` : ''}</div>` : '';
  const stack = (...parts) => { const h = parts.join(''); return h && `<div class="flex flex-col gap-xs">${h}</div>`; };
  const guests = (Array.isArray(ev.guests) ? ev.guests : [])
    .map(g => { const l = fmtGuestLines(g); return pair(l.en, l.zh); });
  // 城市／國家接在地點後面的括號裡、不另起一行（user 2026-10-21）；英文半形 ( )、中文全形（）同講者國名
  const withCity = (loc, city, zh) => {
    const l = escapeHtml(loc || ''), c = escapeHtml(city || '');
    return l && c ? (zh ? `${l}（${c}）` : `${l} (${c})`) : (l || c);
  };
  const parts = [
    ev.time ? `<p class="${mq}font-bold">${txt(escapeHtml(ev.time))}</p>` : '',
    stack(...guests),
    pair(withCity(ev.locationEn, ev.cityEn, false), withCity(ev.location, ev.city, true)),
  ].filter(Boolean);
  const card = (h, cls = '') => `<div data-class-hl${cls} style="display: inline-block; width: fit-content; padding: var(--card-pad-s);">${h}</div>`;
  if (phone) return parts.length ? card(`<div data-class-text class="list-scroll flex flex-col gap-sm">${parts.join('')}</div>`, ' class="dsd-event-box-m"') : '';
  return parts.map(h => card(h)).join('');
}

// 桌面子展覽（user 2026-10-20 二改「比照 about programs」）：上方依序排 event 標題 tab，下方左說明 box×3＋右圖片輪播；
// 點 tab＝舊 box＋舊圖各自隨機四向滑出 → 換 panel → 新的滑入（同 about class-images-slideshow switchTo）。
// 對齊照 programs：tab 列高＝--about-pill-row-h（scroll-snap.css）、box 頂＝列底＋2xl、col 4 起、圖容器高＝框內剩餘高（到 98 線）、
// 圖頂對齊 box 頂＋直式接橫式往右補（同 about 桌面 slideshow opts）。寬度（三改）：box 寬上限＝programs 說明卡（7 欄），
// 比它窄就貼字；box 欄到 gallery 只留 programs 圖文 gap，其餘到 col 18 右緣全給 gallery（CSS .dsd-event-panel-row）。
// tab 沿用 .class-division-btn（同 about 分組鈕：inactive 反色 chip、active 三原色＋黑字、hover 抽新角＋預覽色、
// 離開保持角、點擊沿用 hover 色；mode3 strict B/W 由 color.css 接手），列內垂直置中。沒圖的 event 右側留空（user）。
function buildDesktopEventTabs(root, items) {
  const section = document.createElement('section');
  section.className = 'dsd-event-tabs-section snap-zone';
  const phone = isPortraitPhone();
  const line = (text) => text ? `<div class="text-md font-bold">${escapeHtml(text)}</div>` : '';
  // 直向手機：英中同一行（一個 div＝超出時整行一起 marquee，bindNavBtnFit → marqueeOverflowChips）
  const tabLabel = (it) => phone ? line([it.en, it.zh].filter(Boolean).join(' ')) : line(it.en) + line(it.zh);
  section.innerHTML = `
    <div class="dsd-event-tabs-row site-container relative z-10">
      <div class="grid-20">
        <div class="md:col-start-4 md:col-span-17 dsd-event-tabs-scroller division-tab-row">
          ${items.map(it => `<button type="button" class="class-division-btn font-bold text-left">${tabLabel(it)}</button>`).join('')}
        </div>
      </div>
    </div>
    <div class="site-container dsd-event-tabs-area">
      ${items.map((it, i) => `<div class="class-info-panel${i ? ' hidden' : ''}">
          <div class="grid-20">
            <div class="md:col-start-4 md:col-span-15 dsd-event-panel-row">
              <div class="dsd-event-boxes list-scroll">${eventBoxesHtml(it.ev, phone)}</div>
              <div class="relative division-images"></div>
            </div>
          </div>
        </div>`).join('')}
    </div>`;
  root.appendChild(section);
  if (typeof gsap === 'undefined') return;

  // tab 換行（event 多／名稱長）時列會長高 → 圖容器與說明卡內捲高度改扣實際列高（CSS --dsd-tabs-row-h，預設＝programs 列高）
  const row = /** @type {HTMLElement} */ (section.querySelector('.dsd-event-tabs-row'));
  const syncRowH = () => section.style.setProperty('--dsd-tabs-row-h', `${row.offsetHeight}px`);
  syncRowH();
  const rowRO = new ResizeObserver(syncRowH);
  rowRO.observe(row);
  registerPageCleanup(() => rowRO.disconnect());

  // tab 單排往右延伸出視窗（CSS .dsd-event-tabs-scroller）：滑鼠按住左右拖、觸控板原生橫捲（同 footer tab 列）
  const scroller = /** @type {HTMLElement} */ (section.querySelector('.dsd-event-tabs-scroller'));
  makeTabsDraggable(scroller);
  // 點到被左右裁掉一截的 tab → 捲到整顆露出（只動 scroller 自己的 scrollLeft、不連帶垂直）
  let revealTab = (btn) => {
    const s = scroller.getBoundingClientRect(), b = btn.getBoundingClientRect(), cs = getComputedStyle(scroller);
    const over = b.right - (s.right - parseFloat(cs.paddingRight));
    const under = b.left - (s.left + parseFloat(cs.paddingLeft));
    const delta = over > 0 ? over : Math.min(under, 0);
    if (delta) scroller.scrollTo({ left: scroller.scrollLeft + delta, behavior: 'smooth' });
  };

  // 直向手機（user 2026-10-29「套用 about 版面」）：tab 列＝畫面底固定列（返回／分享上方，CSS 在 variables.css DSD 直向段）、英中一行；
  // 點 tab 捲到列中間；圖＝about 直向 Programs 的主圖置中＋左右疊放（peekNav）
  if (phone) revealTab = (btn) => scroller.scrollTo({ left: btn.offsetLeft - (scroller.clientWidth - btn.offsetWidth) / 2, behavior: 'smooth' });

  const tabs = /** @type {HTMLElement[]} */ (Array.from(section.querySelectorAll('.class-division-btn')));
  bindNavBtnFit(tabs);   // 長名折行時寬＝最長那行（同 about 分組鈕，user 2026-10-27）
  const panels = /** @type {HTMLElement[]} */ (Array.from(section.querySelectorAll('.class-info-panel')));
  const boxes = panels.map(p => /** @type {HTMLElement[]} */ (Array.from(p.querySelectorAll('[data-class-hl]'))));
  boxes.flat().forEach(tiltCardMask);
  // textHlEl:null＝slideshow 只管圖；三塊 box 的進退場在下面自己做
  // 圖往右延伸到視窗邊（user 2026-10-20，容器右緣推出去見 variables.css）：5 格（左緣 0～96% 容器寬）＝最後一格必定伸出視窗；
  //   圖不夠 5 張就只放實際張數（不重複同一張）。adaptiveSlots 只看格數，位置照容器寬重算
  const SLOTS = ['0%', '24%', '48%', '72%', '96%'];
  // 直向：about 同款 7 格疊放；圖不夠就取「不超過張數的最大奇數」格（中心張兩側對稱、不重複同一張），z 由中心往外遞減
  const peekOpts = (n) => {
    const k = Math.min(7, n % 2 ? n : n - 1), c = Math.floor(k / 2);
    return { textHlEl: null, slotLefts: Array(k).fill('50%'), slotXPercent: -50, slotZ: Array.from({ length: k }, (_, j) => c - Math.abs(j - c) + 1), peekNav: true };
  };
  // 橫向手機（user 2026-11-12「跟 pc／Programs 一樣：左文字 box、右圖」）：桌面疊放、只放兩張，整疊收在說明卡右邊那格（同 about 橫向手機的 fitStack）
  const landPhone = SCCDHelpers.isLandscapePhone();
  const apis = items.map((it, i) => it.pool.length
    ? createClassImagesSlideshow(/** @type {HTMLElement} */ (panels[i].querySelector('.division-images')), it.pool,
      landPhone ? { textHlEl: null, alignTop: true, adaptiveSlots: true, slotLefts: SLOTS.slice(0, Math.min(2, it.pool.length)), fitStack: true }
        : phone ? peekOpts(it.pool.length)
        : { textHlEl: null, hoverAll: true, alignTop: true, adaptiveSlots: true, slotLefts: SLOTS.slice(0, it.pool.length) })
    : null);
  registerPageCleanup(() => apis.forEach(a => a?.stop()));

  // box clip-reveal＝貼身遮罩內整塊色卡隨機四向平移（同 programs 說明卡）；三塊同時、不分梯次（user）
  const BOX_DUR = 0.5;
  // 進場＝全站速度規則＋EASE.enter（跟右邊的圖同一拍、同曲線；user 2026-12-12）；退場照舊 BOX_DUR＋wipe
  const tweenBoxes = (i, shown) => Promise.all(boxes[i].map(b => gsap.to(b, shown
    ? { xPercent: 0, yPercent: 0, duration: revealDur(b), ease: EASE.enter, overwrite: 'auto' }
    : { ...revealHidden(), duration: BOX_DUR, ease: EASE.wipe, overwrite: 'auto' })));
  // 貼字寬 → box 欄跟著縮 → gallery 變寬 → 圖重排（adaptiveSlots 位置吃容器寬）
  const fit = (i) => {
    boxes[i].forEach(fitCardToText);
    if (phone) boxes[i].forEach(b => applyMarqueeOverflow(b, '.dsd-mq-line', '.dsd-mq-inner'));
    apis[i]?.relayout();
  };
  const prepare = (i) => {
    // box 底色每次換、三塊同色：避開該 tab 的 active 色（同 about 說明卡跟分組鈕錯色）
    const pool = SCCDHelpers.ACCENT_COLORS.filter(c => c !== tabs[i].dataset.color);
    const color = pool[Math.floor(Math.random() * pool.length)];
    boxes[i].forEach(b => { b.style.background = color; ensureCardMask(b); gsap.set(b, revealHidden()); });
    apis[i]?.renderFresh(true);
  };
  const show = async (i) => {
    fit(i);
    await Promise.all([tweenBoxes(i, true), apis[i] ? apis[i].showAll() : null]);
    apis[i]?.start();
  };
  const hide = async (i) => {
    apis[i]?.stop();
    await Promise.all([tweenBoxes(i, false), apis[i] ? apis[i].hideAll() : null]);
  };
  // 字型載完／視窗變寬窄 → 重新貼字（同 about fitVisibleClassText）
  let fitRaf = 0;
  const refit = () => { cancelAnimationFrame(fitRaf); fitRaf = requestAnimationFrame(() => fit(shownIdx)); };
  document.fonts?.ready.then(refit);
  window.addEventListener('resize', refit);
  registerPageCleanup(() => { window.removeEventListener('resize', refit); cancelAnimationFrame(fitRaf); });

  const paint = (btn, color) => { btn.style.background = color; btn.style.color = color ? '#000' : ''; btn.dataset.color = color; };
  tabs.forEach(btn => { btn.style.transform = `rotate(${SCCDHelpers.getRandomRotation()}deg)`; });
  let activeIdx = 0;   // tab active（點擊當下就換）
  let shownIdx = 0;    // 目前顯示中的 panel
  let switching = false;
  let revealed = false;
  tabs[0].classList.add('active');
  paint(tabs[0], SCCDHelpers.getRandomAccentColor());
  prepare(0);

  // 切換中又點別的 tab：這輪收完後直接接到最後點的那個（latest-wins，同 about switchTo）
  async function sync() {
    if (switching || !revealed) return;
    switching = true;
    try {
      while (shownIdx !== activeIdx) {
        const from = shownIdx, to = activeIdx;
        await hide(from);
        panels[from].classList.add('hidden');
        panels[to].classList.remove('hidden');
        prepare(to);   // 顯示後才 render：圖依容器高等比 cap（display:none 量不到高）；同一 task 內＝藏好才 paint、不閃
        shownIdx = to;
        await show(to);
      }
    } finally { switching = false; }
  }
  tabs.forEach((btn, i) => {
    btn.addEventListener('mouseenter', () => {
      if (i === activeIdx) return;
      btn.style.transform = `rotate(${SCCDHelpers.getRandomRotation()}deg)`;
      paint(btn, SCCDHelpers.getRandomAccentColor());
    });
    btn.addEventListener('mouseleave', () => { if (i !== activeIdx) paint(btn, ''); });
    btn.addEventListener('click', () => {
      if (i === activeIdx) return;   // 點已 active 的無效
      revealTab(btn);
      const color = btn.dataset.color || SCCDHelpers.getRandomAccentColor();   // 沿用 hover 預覽色
      activeIdx = i;
      tabs.forEach(b => { b.classList.toggle('active', b === btn); if (b !== btn) paint(b, ''); });
      paint(btn, color);
      sync();
    });
  });

  // tab 進出場＝全站 nav chip clip-reveal（navChipHidden：沿旋轉軸滑出＋同步遮罩，每次隨機方向）；
  // 首次進場（tab＋卡＋圖）在 section 頂進到視窗 88%（同 about programs 手機 reveal 點）
  const hideTabs = (animate) => {
    const hid = tabs.map(b => navChipHidden(b, pickNavDir(b)));
    if (!animate) { tabs.forEach((b, k) => gsap.set(b, hid[k])); return Promise.resolve(); }
    return new Promise(resolve => gsap.to(tabs, {
      clipPath: (k) => hid[k].clipPath, translate: (k) => hid[k].translate,
      duration: DUR.base, ease: EASE.wipe, stagger: { each: 0.05, from: 'end' }, overwrite: true, onComplete: resolve,
    }));
  };
  hideTabs(false);
  const showTabs = () => gsap.to(tabs, { ...NAV_CHIP_SHOWN, duration: DUR.base, ease: EASE.wipe, stagger: 0.05, overwrite: true });
  const reveal = () => {
    if (revealed) return;
    revealed = true;
    showTabs();
    show(shownIdx).then(sync);   // 理論上揭露前點不到 tab；保險接一次 sync
  };
  if (phone && typeof ScrollTrigger !== 'undefined') {
    // 直向：tab 列固定在畫面底＝只在這屏佔畫面中線時出現（同 about division tab 範圍外收起）；範圍外不擋下方內容點擊
    const tabsRow = /** @type {HTMLElement} */ (section.querySelector('.dsd-event-tabs-row'));
    tabsRow.style.pointerEvents = 'none';
    ScrollTrigger.create({
      trigger: section, start: 'top center', end: 'bottom center',
      onToggle: (self) => {
        tabsRow.style.pointerEvents = self.isActive ? '' : 'none';
        if (!self.isActive) hideTabs(true);
        else if (revealed) showTabs();
        else reveal();
      },
    });
  } else if (typeof ScrollTrigger === 'undefined' || section.getBoundingClientRect().top < window.innerHeight * 0.88) reveal();
  else ScrollTrigger.create({ trigger: section, start: 'top 88%', once: true, onEnter: reveal });

  registerPageExit(() => {
    const r = section.getBoundingClientRect();
    if (!revealed || !(r.bottom > 0 && r.top < window.innerHeight)) return Promise.resolve();
    return Promise.all([hide(shownIdx), hideTabs(true)]);
  });
}

// 手機子展覽 tab strip（user 2026-07-09，取代原 per-section 標題 chip）：
// 仿 about #mobile-anchor-strip pattern——sticky wrap 釘 header 下（top:96 + theme-bg +
// ::before 遮 0~96 header 帶，CSS 在 variables.css），sticky 範圍 = #event-galleries-root
// （進 galleries 區才釘住、捲出後自然放開）。tab 沿用本頁 ref tabs 的 .class-division-btn +
// .dsd-tab-line marquee 結構；active = 隨機 accent + 黑字 + 隨機旋轉（同 setActiveTabBtn 視覺）。
// 點擊捲到該子展覽（落點靠 .event-gallery-section 的 scroll-margin-top 讓出 strip 高）；
// scroll-spy 用「viewport center 落在哪個 section」判定。
function buildMobileEventStrip(root) {
  const sections = /** @type {HTMLElement[]} */ (Array.from(root.querySelectorAll('.event-gallery-section')))
    .filter(s => s.dataset.branchEn || s.dataset.branchZh);
  if (sections.length === 0) return;

  const randRot = () => window.SCCDHelpers.getRandomRotation();   // −4~+6 全站統一（2026-09-16；原 −3~+3）

  // 矮橫向：tab 改進 header 帶（user 2026-07-11「比照 activities 放 header、可左右滑」）——
  // fixed 定位 + 全寬 blocker + hero gate 由 landscape.css .dsd-event-strip-header + setupStripHeaderGate 接管；
  // 直向手機維持 sticky top:96 原樣。
  const landscapeHeader = SCCDHelpers.isLandscapeGate();
  const wrap = document.createElement('div');
  wrap.className = 'md:hidden sticky z-40 dsd-event-strip-wrap';
  if (landscapeHeader) {
    wrap.classList.add('dsd-event-strip-header');   // CSS 改 fixed 進 header 帶
  } else {
    wrap.classList.add('site-container');           // 直向：site-container px + 下方 sticky
    wrap.style.top = '96px';
    wrap.style.background = 'var(--theme-bg)';
  }
  const strip = document.createElement('div');
  strip.className = 'dsd-event-strip flex flex-row items-center gap-md overflow-x-auto py-sm';
  wrap.appendChild(strip);

  const btns = [];
  const baseRots = [];
  sections.forEach(sec => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'class-division-btn shrink-0 font-bold transition-all duration-fast text-left';
    btn.innerHTML = `<div class="dsd-tab-line text-s font-bold"><span class="dsd-tab-marquee-inner">${escapeHtml(sec.dataset.branchEn || '')}</span></div><div class="dsd-tab-line text-s font-bold"><span class="dsd-tab-marquee-inner">${escapeHtml(sec.dataset.branchZh || '')}</span></div>`;
    const rot = randRot();
    baseRots.push(rot);
    btn.style.transform = `rotate(${rot}deg)`;
    strip.appendChild(btn);
    btns.push(btn);
  });

  // 離頁退場（user 2026-09-16 全站手機 nav strip 補齊，同 about #mobile-anchor-strip）：chip 本體
  // navChipHidden 滑出（translate 獨立屬性與 inline rotate 共存、clip 跟著角度）；wrap 桌面 md:hidden
  // → offsetParent null 全過濾＝desktop no-op；不在視窗（停在 hero、strip 未現身）也直接放行。
  registerPageExit(() => new Promise(resolve => {
    if (typeof gsap === 'undefined') { resolve(); return; }
    const vis = btns.filter(b => {
      if (b.offsetParent === null) return false;
      const r = b.getBoundingClientRect();
      return r.bottom > 0 && r.top < window.innerHeight && r.width > 0;
    });
    if (!vis.length) { resolve(); return; }
    gsap.killTweensOf(vis);
    vis.forEach(b => { b.style.transition = 'none'; });   // 停掉 .transition-all，免 CSS 追 GSAP 每幀寫入卡頓
    const hid = vis.map(b => navChipHidden(b, pickNavDir(b)));
    gsap.fromTo(vis,
      { ...NAV_CHIP_SHOWN },
      { clipPath: (i) => hid[i].clipPath, translate: (i) => hid[i].translate, duration: DUR.base, ease: EASE.wipe, stagger: { each: 0.05, from: 'end' }, overwrite: true, onComplete: resolve });
  }));

  let activeIdx = -1;
  function setActive(idx) {
    if (idx === activeIdx) return;
    activeIdx = idx;
    btns.forEach((b, i) => {
      if (i === idx) {
        b.classList.add('active');
        b.style.background = SCCDHelpers.getRandomAccentColor();
        b.style.color = 'var(--color-black)';
        // active 保持初始隨機角、不重抽（user 2026-09-16「不要 click/捲之後又換角度」）；只換色
        b.style.transform = `rotate(${baseRots[i]}deg)`;
      } else {
        b.classList.remove('active');
        b.style.background = '';
        b.style.color = '';
        b.style.transform = `rotate(${baseRots[i]}deg)`;
      }
    });
  }

  // strip 置中「只在點擊時」對被點的 btn 做（同 about anchor-nav.js 手機 strip pattern）。
  // ⚠️ 勿在 scroll-spy setActive 裡自動置中：頁面捲動中 strip 會自己滑走，第一顆被推出左緣、
  //    tab 在手指下移動 = 點不到（user 2026-07-09 報「點擊定位錯誤、點不到第一顆」的根因）
  const centerBtn = (b) => {
    strip.scrollTo({ left: b.offsetLeft - (strip.clientWidth - b.offsetWidth) / 2, behavior: 'smooth' });
  };
  // active tab「隨畫面往下自動對齊」（user 2026-09-10）：scroll-spy 切 active 時，若該 btn 已捲出可視範圍才平滑捲入置中。
  // ⚠️只在「出界」才動 strip＝已可見就不捲，避開上方註解的 2026-07-09 回歸（捲動中 strip 自己滑走害點不到第一顆）。
  const followActive = (b) => {
    const bl = b.offsetLeft, br = bl + b.offsetWidth;
    const vl = strip.scrollLeft, vr = vl + strip.clientWidth;
    if (bl < vl || br > vr) centerBtn(b);
  };

  // 點擊捲動期間暫停 spy（同 about clickScrolling）：不然捲往目標的路上經過的 section 會逐個
  // 搶 active，抵達前 tab 顏色閃好幾次
  let clickScrolling = false;
  let clickScrollTimer = null;
  btns.forEach((btn, i) => {
    btn.addEventListener('click', () => {
      setActive(i);
      centerBtn(btn);
      clickScrolling = true;
      clearTimeout(clickScrollTimer);
      clickScrollTimer = setTimeout(() => { clickScrolling = false; }, 1200);
      sections[i].scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  root.prepend(wrap);
  // 矮橫向 header 帶：全寬 blocker（z-40 < logo z-50 < strip z-55）遮捲過的透明 header + hero gate
  if (landscapeHeader) {
    const blocker = document.createElement('div');
    blocker.className = 'dsd-event-strip-blocker';
    root.prepend(blocker);
    setupStripHeaderGate(wrap, strip, blocker);
  }
  setActive(0);
  requestAnimationFrame(() => applyMarqueeOverflow(strip, '.dsd-tab-line', '.dsd-tab-marquee-inner'));

  if (typeof ScrollTrigger !== 'undefined') {
    sections.forEach((sec, i) => {
      ScrollTrigger.create({
        trigger: sec,
        start: 'top center',
        end: 'bottom center',
        onEnter: () => { if (!clickScrolling) { setActive(i); followActive(btns[i]); } },
        onEnterBack: () => { if (!clickScrolling) { setActive(i); followActive(btns[i]); } },
      });
    });
  }
}

// 矮橫向 event strip 進 header 帶的 hero gate（user 2026-07-11「比照 activities」）：hero 在畫面時
// strip 藏（clip-path top→down 收）+ blocker 淡出、pointer-events 關；捲過 hero 才現。單顆 IO 觀察 hero
// 本體（同 activities-section-switch setNav 的 rootMargin -8px）。clip-path 非 opacity（全站 nav 原則）。
function setupStripHeaderGate(wrap, strip, blocker) {
  if (typeof gsap === 'undefined' || !('IntersectionObserver' in window)) return;
  const heroEl = document.querySelector('#page-content > section');
  if (!heroEl) return;
  // 進出場比照其他頁 nav btn（user 2026-07-12「跟其他頁一樣」）：2026-07-16 改 hero 式 clip-reveal＝
  // translate（獨立屬性，與 btn 的 inline rotate 共存）＋同步 clip-path 滑動（navChipHidden，見 scroll-animate.js）；
  // 每顆固定一個隨機方向（2026-07-17 全站四方向隨機）、同時（stagger:0）reveal/hide，同 activities/courses setNav。blocker 維持底邊 wipe。
  const btns = /** @type {HTMLElement[]} */ (Array.from(strip.children));
  const navDir = new Map(btns.map(b => [b, pickNavDir(b)]));
  // btn 帶 transition-all（含 clip/translate）：GSAP 動畫期間關掉，免 CSS transition 追每幀寫入卡頓
  const killTransition = () => btns.forEach(b => { b.style.transition = 'none'; });
  const BLK_HIDDEN = 'inset(0% 0% 100% 0%)';
  const BLK_SHOWN = 'inset(0% 0% 0% 0%)';
  let revealed = null;
  killTransition();
  btns.forEach(b => gsap.set(b, navChipHidden(b, navDir.get(b))));
  gsap.set(blocker, { clipPath: BLK_HIDDEN });
  wrap.style.pointerEvents = 'none';
  const setState = (reveal) => {
    if (revealed === reveal) return;
    revealed = reveal;
    gsap.killTweensOf([...btns, blocker]);
    killTransition();
    wrap.style.pointerEvents = reveal ? '' : 'none';
    const hid = reveal ? null : btns.map(b => navChipHidden(b, navDir.get(b)));
    gsap.to(btns, {
      clipPath: reveal ? NAV_CHIP_SHOWN.clipPath : (i) => hid[i].clipPath,
      translate: reveal ? NAV_CHIP_SHOWN.translate : (i) => hid[i].translate,
      duration: DUR.base, ease: EASE.wipe, stagger: 0, overwrite: true,
      onComplete: () => { if (reveal) btns.forEach(b => { b.style.transition = ''; }); },
    });
    gsap.to(blocker, { clipPath: reveal ? BLK_SHOWN : BLK_HIDDEN, duration: DUR.base, ease: EASE.wipe, overwrite: true });
  };
  // 雙 IO（hero + footer，同 activities-section-switch）：hero 或 footer 在畫面 → 藏；中間內容區才現。
  // 各記 flag 統一 apply（各自 toggle 會被初始 delivery 順序互蓋，同 admission/about 的坑）。
  const footerEl = document.getElementById('site-footer');
  let heroVis = true;
  let footerVis = false;
  const apply = () => setState(!heroVis && !footerVis);
  const heroIO = new IntersectionObserver(([e]) => { heroVis = e.isIntersecting; apply(); }, { rootMargin: '-8px 0px 0px 0px' });
  heroIO.observe(heroEl);
  registerPageCleanup(() => heroIO.disconnect());
  if (footerEl) {
    const footerIO = new IntersectionObserver(([e]) => { footerVis = e.isIntersecting; apply(); }, { rootMargin: '0px 0px -25% 0px' });
    footerIO.observe(footerEl);
    registerPageCleanup(() => footerIO.disconnect());
  }
}

// 手機／矮橫向專用（桌面走 buildDesktopEventTabs）
function appendExhibitionSection(root, index, pool, branchEn, branchZh) {
  const section = document.createElement('section');
  // 手機間距走 #event-galleries-root flex gap；桌面 2026-07-13 改一屏 snap（h-screen + flex 垂直置中，
  // 圖對齊 viewport 水平中線；原 md:py-6xl 退役）。矮橫向由 landscape.css #root > section 蓋回 auto。
  section.className = 'event-gallery-section snap-zone md:h-screen md:flex md:flex-col md:justify-center';
  section.dataset.eventIndex = String(index);
  section.dataset.branchEn = branchEn;
  section.dataset.branchZh = branchZh;

  // 手機單圖輪播（user 2026-07-09）：一次一張置中、原地 clip 換圖（同 about class 手機 pattern）；標題由 sticky tab strip 接管。
  // --degree-show class＝手機容器高 350／矮橫向一屏高的 CSS 錨點（variables.css／landscape.css）。
  const gallery = document.createElement('div');
  gallery.className = 'division-images division-images--degree-show relative';
  section.appendChild(gallery);
  root.appendChild(section);

  // 3-slot 主圖置中輪播（user 2026-09-10「像桌面版、主圖在中間、左右各露一點、從右往左切」）：slotXPercent -50 讓
  // 每張圖以自己的 left% 為中心 → 中間 50% 是主圖、-16%/116% 是左右露邊 peek；tick 左移＝右邊 peek 遞補進中間。
  const api = createClassImagesSlideshow(gallery, pool, { slotLefts: ['-16%', '50%', '116%'], slotXPercent: -50, slotZ: [1, 3, 2], leaveRandom: true });
  if (api) {
    api.renderFresh(false);
    api.start();
    registerPageCleanup(() => api.stop());
    registerPageExit(() => {
      const r = gallery.getBoundingClientRect();
      const vh = window.innerHeight || 0;
      const inView = r.bottom > 0 && r.top < vh && gallery.offsetParent !== null;
      return inView ? api.hideAll() : Promise.resolve();
    });
  }
}

// ref-based event：取第一個解得開且有圖的 ref 的圖（user 2026-07-13：子展覽純圖 carousel，圖文模板已退役）
async function firstRefImages(ev) {
  for (const ref of (Array.isArray(ev.refs) ? ev.refs : [])) {
    const images = await resolveRefImages(ref);
    if (images.length) return images;
  }
  return [];
}

// section key → Directus collection（單一 item 查圖）。exhibitions/visits 有兩子類 → 依序試（id 是 UUID、命中即回）。
const REF_SECTION_COLLECTIONS = {
  workshop:           ['activities_workshops'],
  industry:           ['activities_industry'],
  lectures:           ['activities_lectures'],
  'students-present': ['activities_students_present'],
  'summer-camp':      ['admission_summer_camp'],
  competitions:       ['activities_competitions'],
  conferences:        ['activities_conferences'],
  exhibitions:        ['activities_exhibitions_special'],  // permanent 是 parent/child 巢狀、不當子展覽 ref 圖來源
  visits:             ['activities_visits_outbound', 'activities_visits_inbound'],
};
const _refIsUrlish = (s) => typeof s === 'string' && /^(https?:|\.\.?\/|\/)/.test(s);
const _refCdnUrl = (name) => !name ? '' : _refIsUrlish(name) ? name : `${CMS_CDN_BASE}/${name}`;
function normalizeRefImages(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map(x => {
    if (_refIsUrlish(x)) return x;
    const f = x?.directus_files_id ?? x;
    return _refCdnUrl(typeof f === 'string' ? f : f?.filename_disk);
  }).filter(Boolean);
}

// Ref image resolver：吃 {source, id} → Directus 單筆查該 activities item 的 images[]（子展覽只渲染圖片）。
// P1-5：改 Directus 單筆查詢（本地 JSON id 是人工碼、Directus 是 UUID → 舊 getSectionData/findItemById 回查永遠 miss）。
async function resolveRefImages(ref) {
  if (!ref || !ref.source || !ref.id) return [];
  const collections = REF_SECTION_COLLECTIONS[ref.source] || [];
  for (const col of collections) {
    try {
      // 404＝不在此 collection → fetchCmsJson throw → catch 試下一個（exhibitions/visits 兩子類）
      const item = await fetchCmsJson(`${CMS_API_BASE}/${col}/${ref.id}?fields=images.directus_files_id.filename_disk`);
      const imgs = normalizeRefImages(item?.images);
      if (imgs.length) return imgs;
    } catch (e) { /* 該 collection fetch 失敗 → 試下一個；全失敗回 [] */ }
  }
  return [];
}

// event 名稱下方的 guests 清單（self 手填 / linked 從活動拉、含論壇 session 講者）：每人 EN/ZH 雙行、只顯示姓名（不含單位，user 2026-08-17）、s regular；名字過長也 marquee（在標題欄 .dsd-mq-col 內，隨標題欄 hover）
// 統一格式「人名（AKA）（國家）」EN／ZH 兩行：self 型 guests（後台手填 nameZh/nameEn/akaZh/akaEn/country）與
// linked 型（從被連活動 guests 拉、含 aka/country）共用。（國家）全站同一表示法（country-names.js withCountry：
// 只有一種語言＝國碼國名並排、中文名同英文＝只印一行）
function fmtGuestLines(g) {
  const nm = (name, aka, zh) => name ? escapeHtml(name) + (aka ? (zh ? `（${escapeHtml(aka)}）` : ` (${escapeHtml(aka)})`) : '') : '';
  return withCountry(g.country, nm(g.nameEn, g.akaEn || g.akaZh, false), nm(g.nameZh, g.akaZh || g.akaEn, true));
}
function renderEventGuests(guests) {
  if (!Array.isArray(guests) || guests.length === 0) return '';
  const rows = guests.map(g => {
    const { en, zh } = fmtGuestLines(g);
    if (!en && !zh) return '';
    // .dsd-mq-hover＝每位講者各自一個 hover marquee 單元（見下 bindMarqueeReturn）：多位長名講者時只捲 hover 的那位。
    return `<div class="dsd-mq-hover">${en ? `<p class="dsd-mq-line text-s text-black font-regular mb-en-zh-s"><span class="dsd-mq-inner">${en}</span></p>` : ''}${zh ? `<p class="dsd-mq-line text-s text-black font-regular" data-zh><span class="dsd-mq-inner">${zh}</span></p>` : ''}</div>`;
  }).join('');
  return `<div class="dsd-event-guests flex flex-col gap-[0.25rem]">${rows}</div>`;
}

// ── Ref btn (back btn 右邊) ─────────────────────────────────────────────────
// 從 data.events 抽 type !== 'exhibition' 的 events，flat 它們的 refs[]，渲染成 popover chip 列
// chip 點擊 → SPA 跳 /activities?section=X&item=Y
// 無 refs / 全 unresolvable → btn 整顆 display:none，setupStickyAndHeroChips 跳過 clip-reveal
// 樣式：btn 本身用 sticky-chip strict B/W（CSS）；popover chip 沿用 .lightbox-ref-card / .lightbox-ref-chip
// clip-reveal 顯隱由 setupStickyAndHeroChips 偵測 DOM 存在後加進 titleChips 陣列一起控
async function setupRefBtn(data) {
  const btn = /** @type {HTMLButtonElement | null} */ (document.getElementById('degree-show-ref-btn'));
  const popover = document.getElementById('degree-show-ref-popover');
  const stack = document.getElementById('degree-show-ref-stack');
  if (!btn || !popover || !stack) return;

  // 1) 後台 references M2A（source.js mapReferences）→ ref chip：活動連結（點了 SPA 跳活動頁）
  //    + library 文件（點了原地開 PDF lightbox、不跳 library）。與 events 清單並存（同一活動可同時是清單列 + ref chip）。
  const refs = Array.isArray(data.references) ? data.references : [];
  const resolved = refs.map(r => {
    if (r.kind === 'document') {
      return { kind: 'document', labelEn: 'Document', labelZh: '文件', titleEn: r.titleEn || '', titleZh: r.titleZh || '', pdfUrl: r.pdfUrl };
    }
    const label = SECTION_LABELS[r.source] || { en: '', zh: '' };
    return { kind: 'activity', section: r.source, itemId: r.id, labelEn: label.en, labelZh: label.zh, titleEn: r.titleEn || '', titleZh: r.titleZh || '' };
  });
  if (resolved.length === 0) {
    btn.style.display = 'none';
    return;
  }
  // 有文件 ref → 需共用 PDF viewer（sccd:open-pdf listener + auto-create DOM）；idempotent 重複呼叫安全（同 alumni）
  if (resolved.some(r => r.kind === 'document')) {
    import('./library-viewer.js').then(m => m.initPdfViewer()).catch(() => {});
  }

  // 3) 渲染 chip card — 結構同 lightbox-ref-btn renderChips（不抽共用函式：那邊綁 onClose lightbox 邏輯
  //    跟這邊純跳轉行為差別大；視覺結構直接複製成本低）
  stack.innerHTML = '';
  const card = document.createElement('div');
  card.className = 'lightbox-ref-card';
  // 卡片 strict B/W（user 2026-06-02：黑底白字/白底黑字依 mode，不用三原色）。
  // bg 不放 card、改放每個 chip（default var(--theme-fg) / hover var(--theme-fg-inverse)）：card 留透明，
  // 旋轉後 hover 白填滿時不會從 card 邊漏 1px 細縫（無下層 card bg 可從旋轉邊 sub-pixel 漏色）。詳 hero.css scoped 規則
  card.style.background = 'transparent';
  card.style.transformOrigin = 'left center';
  // 卡片旋轉角度跟隨 ref btn（user 2026-06-02）：btn rotation 由 setupStickyAndHeroChips 設、晚於此處 render，
  // 故不在 render 時讀，改在 openPopover 開啟前即時讀 btn.style.transform 套上（同 lightbox-ref-btn.js 卡片跟隨 pill 角度）

  resolved.forEach(ref => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'lightbox-ref-chip';
    // mode1/2 hover 隨機三原色（mode3 仍 strict B/W，見 hero.css）；每 chip 固定一色（render 時定一次）
    const accent = SCCDHelpers.getRandomAccentColor();
    row.style.setProperty('--ref-accent', accent);
    row.dataset.refSection = ref.section;
    row.dataset.refItem = ref.itemId;
    row.innerHTML = `
      <div class="lightbox-ref-chip-label">
        ${ref.labelEn ? `<p class="text-xs">${escapeHtml(ref.labelEn)}</p>` : ''}
        ${ref.labelZh ? `<p class="text-xs">${escapeHtml(ref.labelZh)}</p>` : ''}
      </div>
      <div class="lightbox-ref-chip-title">
        <div class="lightbox-ref-chip-title-window">
          <div class="lightbox-ref-chip-title-track">
            <div class="lightbox-ref-chip-title-unit">
              ${ref.titleEn ? `<p class="text-s font-bold">${escapeHtml(ref.titleEn)}</p>` : ''}
              ${ref.titleZh ? `<p class="text-s font-bold">${escapeHtml(ref.titleZh)}</p>` : ''}
            </div>
          </div>
        </div>
      </div>
    `;
    row.addEventListener('click', e => {
      e.stopPropagation();
      if (ref.kind === 'document') {
        // 文件 ref → 原地開 PDF lightbox（sccd:open-pdf，同 library/alumni），不跳 library
        // PDF viewer accent 沿用此 chip 的 hover 色（同一隨機色，視覺連貫）
        const color = accent;
        document.dispatchEvent(new CustomEvent('sccd:open-pdf', {
          detail: { pdfUrl: ref.pdfUrl, title: { en: ref.titleEn, zh: ref.titleZh }, color },
        }));
      } else {
        navigateToRef(ref);
      }
    });
    card.appendChild(row);
  });
  stack.appendChild(card);

  // 4) Label column 對齊 + marquee（沿用 lightbox-ref-btn 同邏輯）
  requestAnimationFrame(() => {
    alignLabelColumn(card, popover);
    setupChipMarquees(stack, popover);
  });

  // 5) popover 開合 + clip-reveal 進退
  let isOpen = false;
  let openAnim = null;

  function positionPopover() {
    // popover 用 position:fixed → 直接吃 viewport coord（不需扣 offsetParent）
    const btnRect = btn.getBoundingClientRect();
    const wasDisplay = popover.style.display;
    if (wasDisplay === 'none' || !wasDisplay) {
      popover.style.visibility = 'hidden';
      popover.style.display = 'block';
    }
    const popH = popover.offsetHeight;
    if (wasDisplay === 'none' || !wasDisplay) {
      popover.style.display = wasDisplay || 'none';
      popover.style.visibility = '';
    }
    popover.style.top = `${btnRect.top - popH}px`;
    // popover 自身 padding 32px → chip 左緣對齊 btn 左緣 = popover left = btn.left - 32
    popover.style.left = `${btnRect.left - 32}px`;
  }

  function openPopover() {
    if (isOpen) return;
    isOpen = true;
    popover.style.display = 'block';
    // 卡片旋轉跟隨 btn 當前角度（此時 setupStickyAndHeroChips 已套好 refBtn rotation）
    const rotMatch = btn.style.transform.match(/rotate\(\s*(-?[\d.]+)deg\s*\)/);
    const rot = rotMatch ? parseFloat(rotMatch[1]) : 0;
    if (typeof gsap !== 'undefined') {
      if (openAnim) openAnim.kill();
      // 完全比照 album viewer 的 ref card（lightbox-ref-btn.js）= hero tight-wrapper yPercent reveal：
      // setupClipReveal 給 card 包 tight 遮罩 + set yPercent:100 → card 從容器底邊滑入「原地」揭露（不是淡入）。
      // 不用 playClipReveal（clearProps:transform 會清掉旋轉）；旋轉改用 gsap.set 才與 yPercent 同管不打架。
      // user 2026-06-08：指定對齊 album viewer 的 ref 卡片進出場（取代先前 clip-path / opacity fade）。
      setupClipReveal([card]);
      const wrapper = card.parentElement;
      if (wrapper && wrapper.classList.contains('clip-reveal-wrapper')) {
        // 補回 max-width 約束（同 lightbox-ref-btn）防長 title 把 card 撐到 max-content 破壞 popover 寬度
        wrapper.style.maxWidth = '100%';
        // 🔑 旋轉套「wrapper」不套 card（degree-show ref btn 有 ±3° 旋轉、viewer 的 btn 是 0°）：
        //   card 對 wrapper 仍 0° → reveal 滑入期間 card 完整貼合 wrapper、不會有旋轉角凸出 tight 遮罩被裁，
        //   整個 wrapper(含 card)視覺一起 tilt → 跟 viewer ref 卡同款乾淨滑入。
        //   原本套 card 會讓旋轉角凸出遮罩、滑入「先被切、onComplete 才 overflow:visible」(user 報「很怪」)。
        //   wrapper overflow 維持 setupClipReveal 預設（overflow-y:clip 遮罩 / overflow-x:visible），不再 toggle。
        gsap.set(wrapper, { rotation: rot });
      }
      positionPopover();
      openAnim = gsap.to(card, { yPercent: 0, duration: revealDur(card), ease: EASE.enter });
    } else {
      positionPopover();
    }
  }

  function closePopover(animated = true) {
    if (!isOpen) {
      popover.style.display = 'none';
      return;
    }
    isOpen = false;
    if (typeof gsap !== 'undefined' && animated) {
      if (openAnim) openAnim.kill();
      // 收合 = open 反向：card 在 tight wrapper 內 yPercent 0→100 往下滑回遮罩（與 album viewer ref card 同）。
      // wrapper overflow-y:clip 一直維持（旋轉套 wrapper、card 對 wrapper 0°）→ 下滑乾淨被遮、無需切 overflow。
      openAnim = gsap.to(card, {
        yPercent: 110,
        duration: DUR.fast,
        ease: EASE.exit,
        onComplete: () => { popover.style.display = 'none'; },
      });
    } else {
      popover.style.display = 'none';
    }
  }

  // 暴露 closePopover 給 setupStickyAndHeroChips 的 hideCard 用：
  // ref btn 隨 scroll clip-collapse 消失時，open 中的 popover 不該留在原位 → 一起收起
  /** @type {any} */ (btn)._closeRefPopover = () => closePopover(true);

  btn.addEventListener('click', e => {
    e.stopPropagation();
    if (isOpen) closePopover(true); else openPopover();
  });

  // 點外面關閉
  const outsideClickHandler = (e) => {
    if (!isOpen) return;
    const target = /** @type {HTMLElement} */ (e.target);
    if (btn.contains(target) || popover.contains(target)) return;
    closePopover(true);
  };
  document.addEventListener('click', outsideClickHandler);
  registerPageCleanup(() => document.removeEventListener('click', outsideClickHandler));
}

// SPA 跳轉到 activities?section=X&item=Y（沿用既有 <a> click 路徑讓 router 接管 + push history）
function navigateToRef(ref) {
  const url = `/pages/activities.html?section=${encodeURIComponent(ref.section)}&item=${encodeURIComponent(ref.itemId)}`;
  const a = document.createElement('a');
  a.href = url;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

// Label column 等寬對齊（複用 lightbox-ref-btn 演算法）
function alignLabelColumn(card, popover) {
  const wasDisplay = popover.style.display;
  if (wasDisplay === 'none' || !wasDisplay) {
    popover.style.visibility = 'hidden';
    popover.style.display = 'block';
  }
  card.style.removeProperty('--ref-label-w');
  const labels = card.querySelectorAll('.lightbox-ref-chip-label');
  let maxW = 0;
  labels.forEach(el => {
    const w = el.getBoundingClientRect().width;
    if (w > maxW) maxW = w;
  });
  if (wasDisplay === 'none' || !wasDisplay) {
    popover.style.display = wasDisplay || 'none';
    popover.style.visibility = '';
  }
  if (maxW > 0) card.style.setProperty('--ref-label-w', `${Math.ceil(maxW)}px`);
}

// chip title 溢出 → dual-copy 並跑 marquee（prepDualCopy，同 lightbox-ref-btn）
function playRefChipMarquee(chip) {
  const win = /** @type {HTMLElement | null} */ (chip.querySelector('.lightbox-ref-chip-title-window'));
  const track = /** @type {HTMLElement | null} */ (chip.querySelector('.lightbox-ref-chip-title-track'));
  if (!win || !track) return;
  const m = prepDualCopy(win, track, '.lightbox-ref-chip-title-unit');
  if (!m) return;
  // 手機常駐循環走 CSS；桌面 hover 才跑、放開要回彈＝GSAP（同 lightbox-ref-btn playRow）
  if (SCCDHelpers.isMobileLayout()) playCssMarquee(track, m.distance, m.duration);
  else if (typeof gsap !== 'undefined') gsap.fromTo(track, { x: 0 }, { x: -m.distance, duration: m.duration, ease: 'none', repeat: -1 });
}
// 還原成靜態截斷單份（桌面 resting / hover 離開 snap 回原點）
// animate=true（hover 離開）→ 從當下平滑補間回原點再拆 clone（user 2026-08-19 B）；省略＝立即歸零（resting）。
// 單軌 tween 故 killTweensOf(track) 正確（停 loop + 取消未完成回彈及其 onComplete 拆 clone；playRefChipMarquee 開頭也 kill）。
function resetRefChipMarquee(chip, animate) {
  const track = /** @type {HTMLElement | null} */ (chip.querySelector('.lightbox-ref-chip-title-track'));
  if (!track) return;
  const strip = () => { track.style.transform = ''; while (track.children.length > 1) track.removeChild(track.lastElementChild); };
  if (typeof gsap !== 'undefined') gsap.killTweensOf(track);
  if (animate && typeof gsap !== 'undefined') {
    gsap.to(track, { x: 0, duration: 0.45, ease: EASE.wipe, onComplete: strip });
  } else {
    if (typeof gsap !== 'undefined') gsap.set(track, { x: 0 });
    strip();
  }
}

// Title overflow → marquee（dual-copy seamless loop，複用 lightbox-ref-btn 演算法）
// 觸發分桌面/手機（user 2026-06-21，對齊圖片燈箱綠框 ref popover）：手機自動跑、桌面 hover chip 才跑、離開 snap 回原點。
// 此函式在 render 時（rAF）跑，popover 仍 display:none → 量寬會全 0、永遠判定不 overflow（user 2026-06-02
// 反映長 title 不 marquee 被切）。比照 alignLabelColumn / lightbox setupAllMarquees：量前暫時 display:block
// + visibility:hidden 撐出 layout 才能量到真實寬度，量完還原。
function setupChipMarquees(stack, popover) {
  const wasDisplay = popover.style.display;
  if (wasDisplay === 'none' || !wasDisplay) {
    popover.style.visibility = 'hidden';
    popover.style.display = 'block';
  }
  const mobile = SCCDHelpers.isMobileLayout();
  stack.querySelectorAll('.lightbox-ref-chip').forEach(chip => {
    if (mobile) { playRefChipMarquee(chip); return; } // 手機：自動跑
    resetRefChipMarquee(chip);                        // 桌面：靜態截斷，等 hover
    // hover 綁整個 chip；dataset guard 防一次 open 內 setupChipMarquees 多跑重複綁（chip 每次 renderChips 重建故跨 open 不累積）
    if (!chip.dataset.marqueeHoverBound) {
      chip.dataset.marqueeHoverBound = '1';
      chip.addEventListener('mouseenter', () => playRefChipMarquee(chip));
      chip.addEventListener('mouseleave', () => resetRefChipMarquee(chip, true));
    }
  });
  if (wasDisplay === 'none' || !wasDisplay) {
    popover.style.display = wasDisplay || 'none';
    popover.style.visibility = '';
  }
}

// ── Sticky info card ───────────────────────────────────────────────────────
// year chip ＋ title chip（英上中下同 chip）；子展覽切換在 gallery 上方的 tab（buildDesktopEventTabs），不在這張卡
// 動畫：clip-reveal（translate 滑入＋同步 clip-path 遮罩）；方向四向隨機、每次顯／收重抽，整組同一方向（見 setChipsState）
// 進場時機：description section pt-6xl 結束點之後（chip 出現在描述段落上方視覺對齊處）
// 退場時機：Next Project section 進場前
// chip 寬度貼齊「實際最長一行」文字寬 → 左右 padding 對稱（沿用 footer applyOfficeSnugWidth 同法）。
// 為何需要：max-content + max-width(col-span-4) cap 後，長名 wrap，但 box 仍停在 cap 寬 → 比最長 render 行寬、
//   右側留白、左右 padding 不對稱。CSS 無法讓 box 縮到「最長 wrap 行」，故用 JS 量 Range 每行 rect 取最寬。
// rotation 處理：.sticky-chip outer 帶隨機 rotate，getClientRects 會在旋轉座標 → 量測前暫關 outer transform 再還原。
function snugChipWidth(inner) {
  if (!inner || typeof inner.getBoundingClientRect !== 'function') return;
  const outer = inner.closest('.sticky-chip');
  const savedTransform = outer ? outer.style.transform : null;
  if (outer) outer.style.transform = 'none';     // 量測時拿掉旋轉，避免 rect 在旋轉座標被放大
  inner.style.width = 'max-content';             // 回 max-content（被 max-width cap → 在 cap 內 wrap）
  void inner.offsetWidth;                        // force reflow
  const cs = getComputedStyle(inner);
  const padL = parseFloat(cs.paddingLeft) || 0;
  const padR = parseFloat(cs.paddingRight) || 0;
  const left = inner.getBoundingClientRect().left + padL;
  let maxRight = 0;
  const walker = document.createTreeWalker(inner, NodeFilter.SHOW_TEXT);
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
  if (maxRight > 0) inner.style.width = `${Math.ceil(maxRight) + padL + padR}px`;
  if (outer) outer.style.transform = savedTransform;  // 還原旋轉
}

// 窄視窗長英文字要斷且帶 dash（user 2026-10-21）：只有「單字比色卡寬上限還寬」才在「子音＋母音」前插 soft hyphen
// （Com-mu-ni-ca-tion，前留 2、後留 3 字母）。放得下的字不插：瀏覽器斷字是貪婪的，插了連 Design 都會被斷成 De-sign。
// 不用 CSS hyphens:auto＝Windows Chrome 實測不斷字。ponytail: 粗略音節規則、子音群會斷錯（Int-ros-pec-tion），不夠準再換斷字字典庫
const SYLLABLE_BREAK = /(?<=[a-z]{2})(?=[b-df-gj-np-tv-z][aeiouy][a-z])/gi;
/** @param {HTMLElement} el @param {string} text */
function hyphenateOverflowWords(el, text) {
  const inner = el.closest('.sticky-chip-inner');
  if (!inner) return;
  const cs = getComputedStyle(inner);
  const avail = parseFloat(cs.maxWidth) - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx || !(avail > 0)) { el.textContent = text; return; }
  ctx.font = getComputedStyle(el).font;
  el.textContent = text.replace(/\S+/g, (w) => (ctx.measureText(w).width > avail ? w.replace(SYLLABLE_BREAK, '\u00AD') : w));
}

// 每張 chip 隨機旋轉，整卡隨機 accent 底色
/** @param {{ title?: string, title_en?: string }} data */
function setupStickyAndHeroChips(data, year) {
  if (typeof gsap === 'undefined' || typeof ScrollTrigger === 'undefined') return;
  // share-modal 預設網址會砍 ?query（丟掉是哪一屆）→ 明寫本頁網址；直向手機也有分享鈕 → 早退前就設
  const shareBtn = /** @type {HTMLElement | null} */ (document.getElementById('degree-show-share-btn'));
  if (shareBtn) shareBtn.dataset.shareUrl = window.location.href;
  // 直向手機：返回／分享＝左下 44 黑方塊（variables.css DSD 直向段），整顆過 hero 滑上、footer 前收、離頁滑出（同底 bar，user 2026-10-29）
  // 矮橫向 10-30 跟進（同底 bar）；桌面 sticky chip 系統跳過。直向另有一屏方向磁吸
  if (SCCDHelpers.isMobileLayout()) {
    [document.getElementById('degree-show-back-btn'), shareBtn].forEach(b => {
      if (!b) return;
      b.style.transform = `rotate(${SCCDHelpers.getRandomRotation()}deg)`;
      bindMobileBottomBar(b);
    });
    // 直向：各段一屏＋子展覽 tab／返回列固定在畫面底：停在兩屏之間＝內容被底列蓋住 → 同 about 直向方向磁吸（user 2026-10-29）
    if (SCCDHelpers.isPortraitPhone()) initAboutMobileSnap();   // 方向磁吸只給 <768（snap-scroll.js 自己也只認 <768）
    return;
  }

  const card = document.getElementById('sticky-info-card');
  const yearChip = document.getElementById('sticky-year-chip');
  const yearEl = document.getElementById('sticky-year');
  const titleChip = document.getElementById('sticky-title-chip');
  const titleEnEl = document.getElementById('sticky-title-en');
  const titleZhEl = document.getElementById('sticky-title');
  // 返回按鈕跟 sticky title 同步 reveal（同 trigger 範圍；上下屆段 title 收、它留著），只有顯示時可點
  const backBtn = /** @type {HTMLElement | null} */ (document.getElementById('degree-show-back-btn'));
  // 分享鈕（user 2026-10-21）：返回鈕右邊、同組（同款 hover／遮罩／顯隱）
  const backGroup = /** @type {HTMLElement[]} */ ([backBtn, shareBtn].filter(Boolean));
  const isBackLike = (/** @type {Element} */ c) => backGroup.includes(/** @type {HTMLElement} */ (c));
  backGroup.forEach(b => bindNavBtnHover(b));   // hover 隨機三原色＝黑方塊 icon 鈕家族（CSS 在 hero.css）
  // Ref btn：setupRefBtn 已決定是否 display:none（無 refs 時整顆消失）；display:none 時不加進 titleChips 陣列
  const refBtnEl = /** @type {HTMLElement | null} */ (document.getElementById('degree-show-ref-btn'));
  const refBtn = (refBtnEl && refBtnEl.style.display !== 'none') ? refBtnEl : null;
  if (!card || !titleChip || !titleEnEl || !titleZhEl) return;

  // 填初始文字 — 套到 inner span 而非外 chip wrapper。空的那語 → display:none，免 block 空 span 撐一行
  // 高度（=色卡內多一條空白）；兩語皆空則整顆 title chip 隱藏（避免空殼色塊）。
  titleEnEl.textContent = data.title_en || '';
  titleEnEl.style.display = data.title_en ? '' : 'none';
  titleZhEl.textContent = data.title || '';
  titleZhEl.style.display = data.title ? '' : 'none';
  titleChip.style.display = (data.title_en || data.title) ? '' : 'none';
  // year label：單值（非雙語），無 year 則整顆隱藏（不進 titleChips reveal 陣列）
  if (yearEl) yearEl.textContent = year || '';
  if (yearChip) yearChip.style.display = year ? '' : 'none';

  // 隨機 accent + 旋轉
  // - bg 套到 .sticky-chip-inner（撐 padding 的 element）
  // - rotation + clip-path 套到外 .sticky-chip wrapper（reveal 時整塊 chip 含 padding 一起被 wipe）
  const cardColor = SCCDHelpers.getRandomAccentColor();
  const randRot = () => window.SCCDHelpers.getRandomRotation();   // −4~+6 全站統一（2026-09-16；原 −3~+3）

  const titleInner = titleChip.querySelector('.sticky-chip-inner');
  const yearInner = yearChip ? yearChip.querySelector('.sticky-chip-inner') : null;
  if (titleInner) /** @type {HTMLElement} */ (titleInner).style.background = cardColor;
  if (yearInner) /** @type {HTMLElement} */ (yearInner).style.background = cardColor; // year box 跟 title 同底色（user 2026-08-18）
  titleChip.style.transform = `rotate(${randRot()}deg)`;
  if (yearChip) yearChip.style.transform = `rotate(${randRot()}deg)`;
  backGroup.forEach(b => {
    // hover 抽新角、離開保持（全站 arrow-spin）。角度全在外層（同 clip-path 那層）＝遮罩永遠是方塊自己旋轉後的形狀
    // （user 2026-10-21；原本 hover 角轉 inner、遮罩停在底角）
    const base = randRot();
    b.style.transform = `rotate(${base}deg)`;
    bindArrowSpin(b, (/** @type {number} */ d) => { b.style.transform = `rotate(${d}deg)`; }, { initial: base });
  });
  if (refBtn) refBtn.style.transform = `rotate(${randRot()}deg)`;

  // chip 寬度貼齊文字（左右 padding 對稱）：title 在 fonts.ready 後量（字型未載完量錯寬）。
  // resize 重量（max-width col-span-4 隨 viewport 變、JS 鎖的是定 px 會 stale）。
  // 先斷長字再量寬：hyphenateOverflowWords 換掉文字後 snugChipWidth 才量得到新行寬
  const resnugChips = () => {
    hyphenateOverflowWords(titleEnEl, data.title_en || '');
    if (titleInner) snugChipWidth(titleInner);
  };
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(resnugChips);
  window.addEventListener('resize', resnugChips);
  registerPageCleanup(() => window.removeEventListener('resize', resnugChips));

  // clip-path 留 -12px buffer（仿 atlas .atlas-layout-inner）：ref btn hover 時 inner rotate(15deg) 角會超出 box，
  // buffer 確保旋轉角不被 clip 切掉；HIDDEN wiped 邊用 calc(100% + 12px) 同帶 buffer（CSS 預設同步見 hero.css .sticky-chip）
  const HIDDEN = 'inset(-12px -12px calc(100% + 12px) -12px)';
  const SHOWN = 'inset(-12px -12px -12px -12px)';
  // hero 式 clip-reveal（滑動＋遮罩，同全站 nav chip navChipHidden，2026-07-16）：clip 遮罩之外再加 translate 滑入。
  // 方向 key → buffered clip（-12px buffer 免切 ref hover 旋轉角）；translate 取 scroll-animate 的 navChipHidden
  // （沿 chip 旋轉軸算位移、與 inline rotate 共存）。BUF_CLIP[dir] = navChipHidden(dir).clip 的 buffered px 版。
  const BUF_CLIP = {
    bottom: HIDDEN,                                       // 藏在下：window 在上（reveal 由下往上滑入）
    top:    'inset(calc(100% + 12px) -12px -12px -12px)', // 藏在上（由上往下滑入）
    right:  'inset(-12px calc(100% + 12px) -12px -12px)', // 藏在右（由右往左滑入）
    left:   'inset(-12px -12px -12px calc(100% + 12px))', // 藏在左（由左往右滑入）
  };
  const bufHidden = (el, dir) => ({ clipPath: BUF_CLIP[dir], translate: navChipHidden(el, dir).translate });

  // titleChips = [year, title, back, share, ref]：描述段 reveal、next-project 段 collapse 全程同步
  // refBtn 若 setupRefBtn 已 hide（無 refs）則不加入
  const titleChips = [];
  if (yearChip && yearChip.style.display !== 'none') titleChips.push(yearChip); // 年份在最上＝stagger 由上往下起
  titleChips.push(titleChip);
  titleChips.push(...backGroup);
  if (refBtn) titleChips.push(refBtn);
  // 返回／分享鈕遮罩＝自己的方塊（不帶 -12 buffer：它 hover 轉的是外層、角不會凸出遮罩）；其餘 chip 照舊 buffered
  const chipClip = (chip, visible, dir = 'bottom') => isBackLike(chip)
    ? (visible ? NAV_CHIP_SHOWN.clipPath : navChipHidden(chip, dir).clipPath)
    : (visible ? SHOWN : BUF_CLIP[dir]);
  // 初始藏定位：CSS 已給 clip HIDDEN（＝bottom），補 translate hidden；第一次 reveal 會先瞬移到那次抽到的方向（見 setChipsState）
  titleChips.forEach(chip => { chip.style.translate = bufHidden(chip, 'bottom').translate; chip.style.clipPath = chipClip(chip, false); });

  // 方向四向隨機、每次顯／收重抽（user 2026-11-21 全站四向；原本整組固定由下往上）；成組節奏一致＝同一次觸發整組共用一個方向。
  // 只動「狀態真的要變」的 chip：keepBack 留著的返回鈕再 show 時不會被拉回藏起態重進。
  // 過渡還沒跑完就被反向（進到一半被收／收到一半又出）＝沿自己原路倒回、不換方向：兩種裁切中途互換會疊出怪形狀。
  // 藏好的換新方向要先瞬移到新方向的藏起態（transition:none＋單次 reflow），不然 transition 在兩種藏起態之間補間、中途露一角。
  // ⚠️ translate 的位移量依當下寬高／角度算（navChipHidden），每次都現算、別快取（title chip 寬會被 snugChipWidth 改）
  const CHIP_DUR_MS = DUR.medium * 1000;   // ＝hero.css .sticky-chip 的 transition 時長
  function setChipsState(chips, visible, stagger = 0.08) {
    const dir = randomRevealDir();
    const now = performance.now();
    const moving = chips.filter(c => !!(/** @type {any} */ (c))._chipVis !== visible);
    const settled = (/** @type {any} */ c) => now >= (c._chipDoneAt || 0);
    moving.forEach(c => { if (settled(c)) /** @type {any} */ (c)._chipDir = dir; });
    const jump = visible ? moving.filter(settled) : [];
    jump.forEach(c => {
      c.style.transition = 'none';
      c.style.clipPath = chipClip(c, false, /** @type {any} */ (c)._chipDir);
      c.style.translate = bufHidden(c, /** @type {any} */ (c)._chipDir).translate;
    });
    if (jump.length) { void jump[0].offsetWidth; jump.forEach(c => { c.style.transition = ''; }); }
    moving.forEach((chip, i) => {
      const c = /** @type {any} */ (chip);
      c._chipVis = visible;
      c._chipDoneAt = now + i * stagger * 1000 + CHIP_DUR_MS;
      // 返回鈕多一條 transform（hover 轉角）過渡：delay 只給 clip/translate，hover 轉角不延遲
      chip.style.transitionDelay = isBackLike(chip) ? `${i * stagger}s, ${i * stagger}s, 0s` : `${i * stagger}s`;
      chip.style.clipPath = chipClip(chip, visible, c._chipDir);
      chip.style.translate = visible ? NAV_CHIP_SHOWN.translate : bufHidden(chip, c._chipDir).translate;
    });
  }

  // === Hero → Sticky 銜接動畫 ===
  // 概念：scroll 過 description section 的 pt 邊界時，hero 三 chip 用「進場反向」clip-reveal 收起，
  //       同時 sticky chip clip-reveal 出現（視覺上像 hero 變成 sticky）
  // 退場：scroll 回 description 上方 → sticky 收起 + hero chip clip-reveal 回原位
  // hero chip clip 由 hero-animation 的 wrapper overflow:hidden 處理，這裡直接動 chip yPercent
  // 不帶 opacity fade — 純粹 yPercent 推出 wrapper 由 overflow 裁出 clip-reveal 視覺
  // hero 之後第一個看得見的內容區（通常是 description section；桌面沒海報時它整段藏起 → 往下找）
  const descSection = ['dsd-desc-section', 'video-outer-section', 'event-galleries-root', 'documentary-outer-section']
    .map(id => document.getElementById(id)).find(el => el && el.offsetHeight > 0) || null;
  let cardShown = false;
  let backShown = false;   // 返回鈕在上下屆段（card 已收）仍留著 → 獨立狀態

  // hero 文字「只進場一次（load 由 hero-animation 動一次）然後就 stay、跟著頁面自然捲走」（user 2026-06-08）。
  // 不再收/展 hero（原本 instant visibility 切換會在 sticky 出現時讓 hero「跳一下消失」= user 不要的）。
  // 為了讓 hero 自然捲走又不跟 sticky chip 重疊（兩者都在左上、scroll 中段會疊到），改成
  // **延後 sticky 出現的 trigger 到 hero 已捲到 sticky 位置上方**（見下方 ScrollTrigger start），故無須再收 hero。
  const STICKY_REVEAL_DELAY_MS = 0;
  let stickyRevealTimer = null;

  function showCard() {
    if (cardShown) return;
    cardShown = true;
    backShown = true;
    card.style.visibility = 'visible';
    gsap.to(card, { opacity: 1, duration: DUR.fast, ease: EASE.enterSoft, overwrite: true });
    // backBtn / refBtn clip-path 收起時不該被點到 — show 時立即 visible 讓 hit-test 開啟
    backGroup.forEach(b => { b.style.visibility = 'visible'; });
    if (refBtn) refBtn.style.visibility = 'visible';
    // sticky chip reveal（hero 不再收/展，trigger 已延後到 hero 捲離 → 不會重疊）
    if (stickyRevealTimer) { clearTimeout(stickyRevealTimer); stickyRevealTimer = null; }
    stickyRevealTimer = setTimeout(() => {
      if (!cardShown) return;  // 期間被 hideCard 打斷 → 不 reveal
      setChipsState(titleChips, true);
    }, STICKY_REVEAL_DELAY_MS);
  }
  // keepBack：往下進上下屆段＝title/year/ref 收、返回鈕留著（user 2026-10-21）；往上回 hero 才連它一起收
  function hideCard(keepBack = false) {
    if (!cardShown && (keepBack || !backShown)) return;
    cardShown = false;
    if (!keepBack) backShown = false;
    // 取消 pending sticky reveal — 避免「showCard 排好延遲、user 快速 scroll 回去」期間 reveal 仍會 fire
    if (stickyRevealTimer) { clearTimeout(stickyRevealTimer); stickyRevealTimer = null; }
    setChipsState(keepBack ? titleChips.filter(c => !isBackLike(c)) : titleChips, false);
    // ref btn 跟著 clip-collapse 消失 → open 中的 ref popover 一起收起（不留在原位）
    if (refBtn && typeof (/** @type {any} */ (refBtn)._closeRefPopover) === 'function') {
      /** @type {any} */ (refBtn)._closeRefPopover();
    }
    gsap.to(card, {
      opacity: 0,
      duration: DUR.fast,
      delay: 0.5,
      ease: EASE.exitSoft,
      overwrite: true,
      onComplete: () => { if (!cardShown) card.style.visibility = 'hidden'; },
    });
    // backBtn / refBtn clip-path collapse 完成（0.5s + 最後 chip stagger delay 0.16s ≈ 0.66s）→ 設 hidden 阻擋 hit-test
    if (backGroup.length) {
      setTimeout(() => {
        if (!backShown) backGroup.forEach(b => { b.style.visibility = 'hidden'; });
      }, 700);
    }
    if (refBtn) {
      setTimeout(() => {
        if (!cardShown && refBtn) refBtn.style.visibility = 'hidden';
      }, 700);
    }
    // hero 不再收/展（stay + 自然捲動），故 hideCard 不需 showHeroChips
  }

  // 離頁退場（user 2026-06-08「左邊這些 btn 點別頁時也要一起出場」）：sticky 卡顯示中才收，
  // title/back/ref chip 一起 clip-path collapse（沿用 setChipsState 的 CSS clip 收合），
  // 回 Promise 讓 router await（clip 0.6s + 末 chip stagger ≈ 0.66s → 700ms）；沒顯示則 no-op。
  registerPageExit(() => {
    const chips = cardShown ? titleChips : (backShown ? backGroup : []);
    if (!chips.length) return Promise.resolve();
    setChipsState(chips, false);
    return new Promise(res => setTimeout(res, 700));
  });

  // trigger 用 description section 自己：top + pt-6xl(96px) 經過 viewport center 為邊界。
  // chip 位於 sticky top:50%（viewport center），description content baseline 經過 chip 位置 → 出現；
  // scroll 回 baseline 上方 → 收起。
  // end 用 next-project section top 當邊界 — 整段內容（events list / albums / 主影片 / 紀錄影片）都顯示 sticky title。
  const nextProjectSection = document.getElementById('next-project-section');
  if (descSection && nextProjectSection) {
    const st = ScrollTrigger.create({
      trigger: descSection,
      // 延後到 descSection top 捲到 sticky chip 的 top 位置（CSS nav line+40：200／≥1200 224，讀 computed）才出 sticky：
      // 此時 hero 文字（在 hero section 底、pb-2xl）已捲到 sticky 上方 → sticky 出現不跟 hero 重疊，
      // hero 得以「stay + 自然捲走」不必收（user 2026-06-08）。原 'top+=96 center' 太早、hero 還在 sticky 位置會疊。
      start: () => `top top+=${parseFloat(getComputedStyle(card).top) || 200}`,
      endTrigger: nextProjectSection,
      end: 'top center',        // next-project top 過 viewport center → sticky 全收
      onEnter: showCard,
      onLeave: () => hideCard(true),
      onEnterBack: showCard,
      onLeaveBack: () => hideCard(),
    });
    // iPad 實測往下捲時 sticky 卡有時不出現（user 2026-11-02）：Safari 工具列收起＝resize → ScrollTrigger refresh，
    // 剛好在那一幀越過 start 的話 callback 不發、狀態停在藏。每個捲動幀照 isActive 對一次帳（方向看 scrollY vs start），
    // 只在對不上時補叫 showCard／hideCard；trigger 本身由 cleanupPageModules 的 ScrollTrigger kill 收
    let syncRaf = 0;
    const syncCard = () => {
      syncRaf = 0;
      if (!st.trigger) return;   // 已 kill（換頁）
      const below = st.scroll() > st.start;
      if (st.isActive) { if (!cardShown) showCard(); }
      else if (cardShown) hideCard(below);
      else if (backShown && !below) hideCard();
    };
    const onScrollSync = () => { if (!syncRaf) syncRaf = requestAnimationFrame(syncCard); };
    window.addEventListener('scroll', onScrollSync, { passive: true });
    registerPageCleanup(() => { window.removeEventListener('scroll', onScrollSync); if (syncRaf) cancelAnimationFrame(syncRaf); });
  }
}
