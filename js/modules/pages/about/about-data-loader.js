/**
 * About Data Loader（Vision / Class / Works）
 *
 * 把 about 頁 Vision（理念）/ Class（學制）/ Works（作品）三區的「文字內容」從
 * /data/about-*.json 注入到 about.html 既有的 DOM 容器（依 data-division 對位）。
 * about.html 內保留的硬編文字＝fallback；此 loader 跑完即以 JSON 為準覆寫。
 *
 * 之後要接 Directus：把這三個 fetch 路徑改成 `${CMS_API_BASE}/about_vision` 等即可
 * （singleton 回 {data:{...}}、list 回 {data:[...]}，記得解一層 .data）。
 *
 * 互動（sticky 切換 / slideshow / works 影片）全部仍由原模組處理，
 * 此 loader 只填內容 → 必須在那些 init 之前 await 完成（main-modular 已 defer）。
 * 檔尾另有 initAboutHighlights：同一批說明色卡的底色＋Vision 字卡進退場（原 brand-trail.js）。
 */

import { loadAboutVision, loadAboutClasses, loadAboutWorks } from './about-source.js';
import { YT_API_KEY } from '../../../config/api.js';
import { isNavSpinDesktop } from '../../ui/section-switch-helpers.js';
import { registerPageExit } from '../../ui/page-exit.js';
import { registerPageCleanup } from '../../ui/page-cleanup.js';
import { setupClipReveal, playClipReveal, playRevealExit, tiltCardMask, revealHidden } from '../../ui/scroll-animate.js';
import { escapeHtml } from '../../ui/escape-html.js';
import { prefersReducedMotion } from '../../ui/reduce-motion.js';
import { DUR, EASE, revealDur } from '../../ui/motion.js';
import { pauseVideosOffscreen, pauseVideoEl } from '../../ui/pause-offscreen-video.js';

// ── Hero 中英系名（後台 about_vision.heroNamesEn／heroNamesZh，各可多筆）：第一筆蓋 HTML 預設、其餘疊進同一格（.about-hero-stack）等輪播 ──
function fillHeroNames(lang, names) {
  const stack = document.querySelector(`.about-hero-stack[data-hero-names="${lang}"]`);
  const first = stack?.querySelector('.about-hero-name');
  if (!first || !names?.length) return;   // 後台空／失敗＝留 HTML 預設
  const toHtml = s => escapeHtml(s).replace(/\r?\n/g, '<br>');
  first.innerHTML = toHtml(names[0]);
  // 其餘筆照第一筆複製（lang／class 一致），出生就藏（.about-hero-name 預設 visibility:hidden）；
  // 拿掉 [data-hero-logo]＝hero 進場不碰、拿掉 style＝不抄到第一筆進場中的 inline transform
  names.slice(1).forEach(n => {
    const wrap = /** @type {HTMLElement} */ (first.parentElement.cloneNode(true));
    const p = /** @type {HTMLElement} */ (wrap.firstElementChild);
    p.removeAttribute('data-hero-logo');
    p.removeAttribute('style');
    p.innerHTML = toHtml(n);
    stack.append(wrap);
  });
}

// 手機中英上下疊（hero.css <768）：整組寬＝畫面上那幾筆（[data-hero-logo]）最寬的，不是全部筆數最寬 → 短名整組照樣置中。
// 先拿掉變數＝欄寬回到全部最寬、每筆量到自己的自然寬；存 vw（手機字級 6.4vw）＝視窗寬變了也不用重量
function fitHeroNamesWidth() {
  const box = /** @type {HTMLElement|null} */ (document.querySelector('.about-hero-names'));
  if (!box || !matchMedia('(max-width: 767px)').matches) return;
  box.style.removeProperty('--hero-names-w');
  const shown = Array.from(box.querySelectorAll('[data-hero-logo]'), p => p.parentElement.getBoundingClientRect().width);
  if (shown.length) box.style.setProperty('--hero-names-w', `${(Math.max(...shown) + 1) / innerWidth * 100}vw`);   // +1px 防捨入換行
}

// 兩筆以上：每筆停 HERO_NAME_HOLD 秒 → 當前那筆四向 clip-reveal 退出 → 下一筆進場，循環回第一筆。
// 中英共用一個節拍（各自有幾筆就各自循環；筆數相同＝中英成對換）；只有一筆的那邊不動。
// [data-hero-logo] 跟著「畫面上那筆」走（退出完才交棒）＝中途離頁由 hero 退場（hero-animation playHeroExit）接手收它。
const HERO_NAME_HOLD = 5;
export function initHeroNameCycle() {
  const lists = Array.from(document.querySelectorAll('.about-hero-stack'))
    .map(s => /** @type {HTMLElement[]} */ (Array.from(s.querySelectorAll('.about-hero-name'))))
    .filter(names => names.length > 1);
  if (!lists.length || typeof gsap === 'undefined' || prefersReducedMotion()) return;   // 減少動態＝不自動換字
  const idx = lists.map(() => 0);
  /** @type {any} */ let tl = null;
  let call = gsap.delayedCall(HERO_NAME_HOLD, next);
  function next() {
    if (SCCDHelpers.motionPaused) { call = gsap.delayedCall(1, next); return; }   // 全站暫停動畫：不換、每秒再看一次
    tl = gsap.timeline({ onComplete: () => { call = gsap.delayedCall(HERO_NAME_HOLD, next); } });
    lists.forEach((names, k) => {
      const cur = names[idx[k]];
      const nxt = names[idx[k] = (idx[k] + 1) % names.length];
      const from = revealHidden();
      tl.to(cur, { ...revealHidden(), duration: DUR.medium, ease: EASE.exit }, 0)
        .set(cur, { visibility: 'hidden' }, DUR.medium)
        .call(() => { cur.removeAttribute('data-hero-logo'); nxt.setAttribute('data-hero-logo', ''); }, undefined, DUR.medium)
        .fromTo(nxt, { ...from, visibility: 'visible' },
          { xPercent: 0, yPercent: 0, duration: revealDur(nxt, from), ease: EASE.enter, clearProps: 'transform' }, DUR.medium);
    });
    tl.call(fitHeroNamesWidth, undefined, DUR.medium);   // 舊的都退完、新的進場前換寬（排在上面交棒之後）
  }
  const stop = () => { call.kill(); tl?.kill(); };
  registerPageCleanup(stop);
  registerPageExit(async () => stop());   // 離頁不再排下一輪；畫面上那筆交給 hero 退場
}

// ── Vision（理念）：兩個 [data-overview-hl] span，DOM 順序 = EN、ZH ──
// 文字寫進內層 [data-overview-text]（手機內捲層，padding 留在外盒）；無內層時退回外盒
function fillVision(vision) {
  if (!vision) return;
  const spans = document.querySelectorAll('#overview [data-overview-hl]');
  const target = i => spans[i] && (spans[i].querySelector('[data-overview-text]') || spans[i]);
  if (spans[0] && vision.descriptionEn != null) target(0).textContent = vision.descriptionEn;
  if (spans[1] && vision.descriptionZh != null) target(1).textContent = vision.descriptionZh;
}

// ── Class（學制）：依 divisionKey 填按鈕標籤 + 學制標籤 + 圖文段落 ──
function fillClasses(list) {
  if (!Array.isArray(list)) return;
  // 供手機輪播（bfa-division-toggle.js）讀取 division 清單，維持單一資料來源
  /** @type {any} */ (window).SCCD_aboutClass = list;

  list.forEach(item => {
    const key = item.divisionKey;
    if (!key) return;

    // 組別按鈕標籤（EN/ZH/學制）已移到 ui_labels 統一管（見 ui-labels.js，data-label-key="program.*"），
    // 與 curriculum 組別按鈕共用單一後台來源；此 loader 只填圖文段落。

    // 圖文段落：一段英文、一段中文（EN 吃 mb-en-zh-body、ZH 末段無距）
    const hl = document.querySelector(`.class-info-panel[data-division="${key}"] [data-class-hl]`);
    if (hl) {
      // 寫進內層 [data-class-text]（手機內捲層，padding 留在外盒）；無內層退回外盒
      const box = hl.querySelector('[data-class-text]') || hl;
      box.innerHTML = '';
      // 一段英文、一段中文（user 2026-08-13）：不再拆句交錯；EN→ZH 距離吃 --space-en-zh-body
      // （源文的 \n\n 段落分隔在 text node 內由 white-space:normal 收成單一空格）
      const enP = document.createElement('p');
      enP.className = 'mb-en-zh-body division-text font-regular';
      enP.textContent = item.descriptionEn || '';
      const zhP = document.createElement('p');
      zhP.className = 'division-text font-regular';
      zhP.dataset.zh = '';   // 多行中文吃中文行距（--line-height-zh-*）
      zhP.textContent = item.descriptionZh || '';
      box.append(enP, zhP);
    }
  });
}

// playlist 網址 → embed 網址。
// ⚠️「播放清單選單／清單面板」是 YouTube 播放器自家 UI，沒有任何 embed 參數能強制開啟——videoseries 與 VIDEO_ID?list=
//    兩種形式差在「有沒有初始影片」而非選單有無。實務上 watch 連結（VIDEO_ID?list=）較常見清單列出現，故編輯者貼
//    watch URL（含 v= 或 youtu.be/）時保留 video id 用該形式；只貼純 playlist URL 才退回 videoseries（播整清單）。
function playlistToEmbed(url) {
  if (!url) return '';
  const list = url.match(/[?&]list=([^&]+)/)?.[1];
  if (!list) return '';
  const vid = url.match(/[?&]v=([^&]+)/)?.[1] || url.match(/youtu\.be\/([^&?/]+)/)?.[1];
  // enablejsapi=1 一開始就帶：捲走／換 tab 的暫停靠 postMessage（pause-offscreen-video.js），事後才補＝播放器整支重載一次
  return `https://www.youtube.com/embed/${vid || 'videoseries'}?list=${list}&enablejsapi=1`;
}

// Works 區快進畫面（前後各一屏）才做的事：載播放器、補播放清單縮圖。一顆 observer、一個目標；每次進頁重來（fillWorks 歸零）
let worksNear = null;
function whenWorksNear() {
  if (worksNear) return worksNear;
  worksNear = new Promise(resolve => {
    const el = document.getElementById('works');
    if (!el || typeof IntersectionObserver === 'undefined') { resolve(); return; }
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { io.disconnect(); resolve(); }
    }, { rootMargin: '100% 0px' });
    io.observe(el);
    registerPageCleanup(() => io.disconnect());
  });
  return worksNear;
}

// 播放器等 Works 快進畫面才載、每支只載一次（原本 HTML 寫死 src → 後台資料再設 → 補 enablejsapi 又設＝進頁就導覽 13 次、
// 約 12MB，2026-12-04 量測）。播放器開機很重，四支一起開會拖到正在捲的頁（量到手指→畫面延遲翻倍）→ 分三段：
//   ① 快到了、而且捲動停了 0.6 秒：只載眼前會先看到的那支  ② 切到哪個學制就補哪支  ③ 其餘等人停在 Works 上才每 2 秒補一支、捲走就停
function loadPlayers() {
  const pending = () => /** @type {HTMLIFrameElement[]} */ ([...document.querySelectorAll('iframe.works-video-iframe[data-src]')]);
  const byDivision = (/** @type {string|undefined} */ d) => pending().find(f => f.dataset.division === d);
  const load = (/** @type {HTMLIFrameElement|undefined} */ f) => {
    if (!f || !f.isConnected || f.dataset.src === undefined) return;   // 已載／使用者已經點清單換片
    const url = f.dataset.src;
    delete f.dataset.src;
    if (url) f.src = url;   // 空＝這個學制沒有清單
  };
  const inWorks = () => /** @type {any} */ (window).SCCD_classContext === 'works';
  // ① 已經在 Works＝當下那個學制；還沒到＝第一次進 Works 會自動切到 Design Fundamental（bfa-division-toggle／class-buttons-sticky）
  let idleTimer = 0;
  const loadFirst = () => {
    window.removeEventListener('scroll', armFirst);
    const activeBtn = /** @type {HTMLElement|null} */ (document.querySelector('.mobile-division-btn.active, .class-division-btn.active'));
    load(byDivision(inWorks() && activeBtn ? activeBtn.dataset.division : 'bfa') || pending().find(f => f.dataset.src));
  };
  const armFirst = () => { clearTimeout(idleTimer); idleTimer = window.setTimeout(loadFirst, 600); };
  window.addEventListener('scroll', armFirst, { passive: true });
  armFirst();
  // ② 學制一切換（setActive 派 anchornav:active，id＝division:<學制>）就補那支；Programs 區切圖文不算
  const onActive = (/** @type {Event} */ e) => {
    const id = String(/** @type {CustomEvent} */ (e).detail?.id || '');
    if (id.startsWith('division:') && inWorks()) load(byDivision(id.slice(9)));
  };
  document.addEventListener('anchornav:active', onActive);
  // ③ Works 蓋到畫面中線＝人停在這一區
  let timer = 0;
  const works = document.getElementById('works');
  const io = works && typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(([e]) => {
    clearInterval(timer);
    if (!e.isIntersecting) return;
    timer = window.setInterval(() => {
      const next = pending().find(f => f.dataset.src);
      if (next) load(next);
      else { clearInterval(timer); io?.disconnect(); }   // 都載完了
    }, 2000);
  }, { rootMargin: '-45% 0px' }) : null;
  if (io && works) io.observe(works);
  registerPageCleanup(() => {
    window.removeEventListener('scroll', armFirst);
    document.removeEventListener('anchornav:active', onActive);
    clearTimeout(idleTimer); clearInterval(timer); io?.disconnect();
  });
}

// ── YouTube 清單：playlistId → [{id,title}]（single-flight + sessionStorage LKG，省 quota；失敗退上次成功）──
// ⚠️ iframe 本就會播整個清單；這只為在畫面上「自己列出清單有哪些影片、點了換片」（YouTube embed 開不出自家清單選單）。
const ytCache = new Map();
function fetchPlaylist(listId) {
  if (ytCache.has(listId)) return ytCache.get(listId);
  const ssKey = 'yt:' + listId;
  const p = (async () => {
    // maxResults 上限 50 → 跟 nextPageToken 抓完整清單（1 unit/頁；封 5 頁=250 部防異常長清單）
    const items = [];
    let pageToken = '';
    for (let i = 0; i < 5; i++) {
      const r = await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=${listId}&key=${YT_API_KEY}${pageToken ? `&pageToken=${pageToken}` : ''}`);
      if (!r.ok) throw r.status;
      const d = await r.json();
      items.push(...(d.items || []));
      pageToken = d.nextPageToken;
      if (!pageToken) break;
    }
    return items
      // 私人/已刪影片：resourceId 還在但 thumbnails 是空物件 → 一併濾掉（縮圖清單顯示灰圖也點不動）
      .filter(it => it.snippet?.resourceId?.videoId && it.snippet?.thumbnails?.medium)
      .map(it => ({ id: it.snippet.resourceId.videoId, title: it.snippet.title }));
  })()
    .then(vids => { if (vids.length) sessionStorage.setItem(ssKey, JSON.stringify(vids)); return vids; })
    .catch(err => {
      // 403 多半＝referrer 未過白名單（key 只放 localhost / github.io / sccd.usc.edu.tw；127.0.0.1、file:// 會被擋）
      console.warn('[works playlist] YouTube API 失敗（' + err + '），清單不顯示；改用 http://localhost:PORT 開，或把該 origin 加進 key 的 referrer 白名單。', listId);
      const s = sessionStorage.getItem(ssKey); return s ? JSON.parse(s) : [];
    });
  ytCache.set(listId, p);
  return p;
}

// 清單渲染＝播放器右側縮圖欄（16:9 thumb、無標題、隨機三原色底）；點某支 → iframe 換該影片（保留 ?list=）。
// accent 底設在 scroll 層而非外盒：scroll 層是 works cross-slide 動畫的共同 target（見 bfa-division-toggle
// 'iframe, .works-playlist-scroll'），色塊要跟縮圖一起滑、外盒（遮罩）保持透明。
// scroll 層晚於 works 進場 gsap.set 出生 → 出生時同步 iframe 當前 x/yPercent（iframe 藏著等 reveal 就跟著藏）。
function renderPlaylist(box, iframe, listId, vids) {
  if (!vids.length) return;
  const scroll = document.createElement('div');
  scroll.className = 'works-playlist-scroll';   // 滑動層＝色底＋動畫 target；捲動在內層
  scroll.style.background = SCCDHelpers.getRandomAccentColor();
  // 內捲層退縮在色塊內（inset）＝scrollbar 貼內層右緣、離色塊邊緣一個 padding（同 vision 卡：捲動容器≠色卡本身）
  const inner = document.createElement('div');
  inner.className = 'works-playlist-inner list-scroll';
  scroll.appendChild(inner);
  const spinOn = isNavSpinDesktop();
  vids.forEach(v => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'works-playlist-item';
    b.dataset.vid = v.id;
    // default 隨機旋轉（全站 -4~+6° 排除 0）；桌面 hover 轉正（lists.css）、離開換新角（全站卡片內圖片同款，user 2026-10-19）
    b.style.setProperty('--pl-rot', `${SCCDHelpers.getRandomRotation()}deg`);
    if (spinOn) b.addEventListener('mouseleave', () =>
      b.style.setProperty('--pl-rot', `${SCCDHelpers.rerollAngle(SCCDHelpers.getRandomRotation, b.style.getPropertyValue('--pl-rot'))}deg`));
    b.setAttribute('aria-label', v.title);   // 縮圖晚點才補（fillThumbs），鈕先有名字
    inner.appendChild(b);
  });
  // 縮圖分批補、不用原生 loading="lazy"：那會讓瀏覽器每畫一幀就把每張還沒載的圖檢查一遍（三個清單共 469 張＝about 全頁
  // 每幀多 6～11ms，2026-12-04 手機量測；出生就 lazy 的圖事後改 eager／移出 DOM 都救不回）。自己管＝Works 快進畫面才補第一批、
  // 之後清單捲到哪補到哪；只聽這條清單自己的 scroll，不逐張掛 observer
  const PL_BATCH = 12;
  const thumbBtns = /** @type {HTMLElement[]} */ ([...inner.children]);
  let filled = 0, near = false;
  const fillThumbs = () => {
    if (!near || filled >= thumbBtns.length) return;
    const box = inner.getBoundingClientRect();
    if (!box.width || !box.height) return;   // 面板還沒顯示：顯示時 ResizeObserver 會再叫
    while (filled < thumbBtns.length) {
      if (filled) {   // 補到的最後一張已經排到清單可視範圍一倍以外＝夠了
        const r = thumbBtns[filled - 1].getBoundingClientRect();
        if (r.left > box.right + box.width || r.top > box.bottom + box.height) break;
      }
      for (const end = Math.min(thumbBtns.length, filled + PL_BATCH); filled < end; filled++) {
        const img = document.createElement('img');
        img.decoding = 'async';
        img.alt = '';
        img.src = `https://i.ytimg.com/vi/${thumbBtns[filled].dataset.vid}/mqdefault.jpg`;   // 320×180 真 16:9（hqdefault 是 4:3 帶黑邊）
        thumbBtns[filled].appendChild(img);
      }
    }
  };
  whenWorksNear().then(() => { near = true; fillThumbs(); });
  // 手機橫捲列左右 chevron（user 2026-10-29，同 activities gallery）：一次捲 0.6 列寬、到端點半透明；
  // 不用捲就不出（.has-chev，CSS 只在手機顯示）；手指滑照常
  const chev = (dir) => {
    const c = document.createElement('button');
    c.type = 'button';
    c.className = `works-playlist-chev works-playlist-${dir}`;
    c.setAttribute('aria-label', dir === 'prev' ? '上一組 Previous' : '下一組 Next');
    c.innerHTML = `<span class="icon icon-chevron-list icon-s${dir === 'next' ? ' rotate-180' : ''}"></span>`;
    c.addEventListener('click', () => inner.scrollBy({ left: (dir === 'prev' ? -0.6 : 0.6) * inner.clientWidth, behavior: 'smooth' }));
    scroll.appendChild(c);
    return c;
  };
  const prevChev = chev('prev'), nextChev = chev('next');
  const syncChev = () => {
    const max = inner.scrollWidth - inner.clientWidth;
    scroll.classList.toggle('has-chev', max > 1);
    prevChev.classList.toggle('is-end', inner.scrollLeft <= 1);
    nextChev.classList.toggle('is-end', inner.scrollLeft >= max - 1);
  };
  inner.addEventListener('scroll', () => { syncChev(); fillThumbs(); }, { passive: true });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { syncChev(); fillThumbs(); }).observe(inner);
  // 出生就框住當前播放那支（user 2026-10-26）：watch URL 帶 v= 的那支，videoseries 沒初始影片＝第一支
  const curVid = (iframe.dataset.src || iframe.src).match(/\/embed\/([^?]+)/)?.[1];
  (inner.querySelector(`[data-vid="${curVid}"]`) || inner.firstElementChild)?.classList.add('is-active');
  // 換片＝同切 tab 的 cross slide（user 2026-11-16）：新影片先在遮罩外另開一支 iframe 預載（.works-iframe-pending，
  // bfa-division-toggle 不搬它），load 後新舊同方向推移、舊的移除。iframe 載完前畫不出東西，所以舊片留在原位等，
  // 不墊縮圖（原本先退場再載＝中間露出墊底縮圖、YT UI 晚一拍蓋上）。YouTube 遲遲不回＝PL_LOAD_WAIT 後照樣推進來、它自己的轉圈接手。
  // plSeq 作廢連點：載入中再點＝同一支預載 iframe 改 src；推移中的點擊忽略（同切 tab 的 isWorksAnimating）。
  const PL_LOAD_WAIT = 3000;
  const playerBox = /** @type {HTMLElement} */ (iframe.parentElement);
  let plSeq = 0, pending = null, sliding = false;
  scroll.addEventListener('click', e => {
    const btn = e.target.closest('.works-playlist-item');
    if (!btn || sliding) return;
    // enablejsapi=1 必帶：換片重設 src 會丟掉 pauseVideosOffscreen 補的參數 → 之後捲走/換 tab 的 pauseVideo postMessage 全失效
    const src = `https://www.youtube.com/embed/${btn.dataset.vid}?list=${listId}&autoplay=1&enablejsapi=1`;
    scroll.querySelectorAll('.works-playlist-item').forEach(x => x.classList.toggle('is-active', x === btn));
    // 播放器還沒輪到載（loadPlayers 排隊中）就點清單＝直接載點的那支，沒有舊片可以推
    if (iframe.dataset.src !== undefined) { delete iframe.dataset.src; iframe.src = src; return; }
    if (typeof gsap === 'undefined' || prefersReducedMotion()) { iframe.src = src; return; }
    const seq = ++plSeq;
    const next = pending || iframe.cloneNode(false);
    next.src = src;   // 插入前設好＝clone 帶的舊 src 不會先載一次
    if (!pending) {
      pending = next;
      next.classList.add('works-iframe-pending');
      next.style.cssText = 'position:absolute;inset:0';
      gsap.set(next, { xPercent: 0, yPercent: 110 });   // 停放遮罩外（同 tab 藏起位）
      playerBox.appendChild(next);
      pauseVideosOffscreen([next]);
    }
    const go = () => {
      if (seq !== plSeq || pending !== next || !next.isConnected) return;   // 被新的點擊取代／load 與逾時只走先到的／已換頁
      pending = null;
      const old = iframe;
      iframe = next;
      next.classList.remove('works-iframe-pending');
      const done = () => { old.remove(); next.style.position = next.style.inset = ''; sliding = false; };
      // 載入中切走 tab＝panel 已藏：舊的也在藏位，直接換掉
      if (next.closest('.class-works-panel')?.style.pointerEvents === 'none') return done();
      sliding = true;
      pauseVideoEl(old);
      // 方向／時長／曲線＝bfa-division-toggle 切 tab 的 WORKS_VIDEO_DIRS／VIDEO_DUR／WORKS_VIDEO_EASE
      const ax = Math.random() < 0.5 ? 'xPercent' : 'yPercent', s = Math.random() < 0.5 ? 1 : -1;
      const tw = { duration: 1, ease: 'power3.inOut' };
      gsap.set(next, { xPercent: 0, yPercent: 0, [ax]: 100 * s });
      gsap.to(old, { [ax]: -100 * s, ...tw });
      gsap.to(next, { [ax]: 0, ...tw, onComplete: done, onInterrupt: done });   // 推移中切 tab 被 kill 也要收掉舊片
    };
    next.addEventListener('load', go, { once: true });
    setTimeout(go, PL_LOAD_WAIT);
  });
  if (typeof gsap !== 'undefined') {
    gsap.set(scroll, {
      xPercent: gsap.getProperty(iframe, 'xPercent'),
      yPercent: gsap.getProperty(iframe, 'yPercent'),
    });
  }
  box.replaceChildren(scroll);
}

// ── Works（作品）：依 divisionKey 填說明段落（保留 .works-playlist-list）+ iframe src ──
function fillWorks(list) {
  if (!Array.isArray(list)) return;
  worksNear = null;   // 新的一次進頁（DOM 是新的）

  list.forEach(item => {
    const key = item.divisionKey;
    if (!key) return;
    const panel = document.querySelector(`.class-works-panel[data-division="${key}"]`);
    if (!panel) return;

    const hl = panel.querySelector('[data-works-hl]');
    if (hl) {
      // 段落與 playlist 都在內層 [data-works-text]（手機內捲層）；無內層退回外盒
      const box = hl.querySelector('[data-works-text]') || hl;
      box.querySelectorAll(':scope > p').forEach(p => p.remove());
      // 一段英文、一段中文（user 2026-08-13）：EN→ZH 距離吃 --space-en-zh-body
      const frag = document.createDocumentFragment();
      const enP = document.createElement('p');
      enP.className = 'text-s mb-en-zh-body font-regular';
      enP.textContent = item.descriptionEn || '';
      const zhP = document.createElement('p');
      zhP.className = 'text-s font-regular';
      zhP.dataset.zh = '';   // 多行中文吃中文行距
      zhP.textContent = item.descriptionZh || '';
      frag.append(enP, zhP);
      box.appendChild(frag);   // playlist 已移出文字盒（改在播放器旁），純段落直接 append
    }

    // iframe：網址先記在 data-src，Works 快進畫面才真的載（loadPlayers）；youtubePlaylist 空（如 MDES）→ 不載
    const iframe = /** @type {HTMLIFrameElement|null} */ (panel.querySelector('iframe.works-video-iframe'));
    if (iframe) iframe.dataset.src = playlistToEmbed(item.youtubePlaylist);

    // 自己那份可點清單：抽 URL 裡的 list ID → API 抓 titles → 渲染（編輯不變，照舊只貼 URL）
    const listId = item.youtubePlaylist?.match(/[?&]list=([^&]+)/)?.[1];
    const listBox = panel.querySelector('.works-playlist-list');
    if (listId && listBox && iframe) {
      fetchPlaylist(listId).then(vids => renderPlaylist(listBox, iframe, listId, vids));
    }
  });
  whenWorksNear().then(loadPlayers);
}

export async function loadAboutContent() {
  // Directus 優先，各自本地 fallback（about-source.js）；任一失敗只影響該區、其餘照填
  const [vision, classes, works] = await Promise.all([
    loadAboutVision().catch(() => null),
    loadAboutClasses().catch(() => null),
    loadAboutWorks().catch(() => null),
  ]);
  fillHeroNames('en', vision?.heroNamesEn);
  fillHeroNames('zh', vision?.heroNamesZh);
  fitHeroNamesWidth();
  fillVision(vision);
  fillClasses(classes);
  fillWorks(works);
}

// ── 說明色卡底色＋Vision 字卡進退場（原 brand-trail.js，2026-10-20 拖尾圖移除後併進來：同一批 [data-*-hl] 卡）──
// main-modular 在 loadAboutContent 完成、alive() 檢查後才呼叫（不放進 loadAboutContent：換頁中途不該註冊 exit／ScrollTrigger）
export function initAboutHighlights() {
  initOverviewHighlight();
  initClassHighlight();
  initWorksHighlight();
}

// Class 文字底色：每個 .class-info-panel 隨機一色，整塊文字區同色
function initClassHighlight() {
  const panels = document.querySelectorAll('.class-info-panel');
  if (!panels.length) return;
  panels.forEach(panel => {
    const color = SCCDHelpers.getRandomAccentColor();
    /** @type {NodeListOf<HTMLElement>} */ (panel.querySelectorAll('[data-class-hl]')).forEach(el => {
      el.style.background = color;
      tiltCardMask(el);
    });
  });
}

// Works 底色：每個 .class-works-panel 隨機一色，標題/內文同色（整塊）
function initWorksHighlight() {
  const panels = document.querySelectorAll('.class-works-panel');
  if (!panels.length) return;
  panels.forEach(panel => {
    const color = SCCDHelpers.getRandomAccentColor();
    /** @type {NodeListOf<HTMLElement>} */ (panel.querySelectorAll('[data-works-hl]')).forEach(el => {
      el.style.background = color;
      tiltCardMask(el);
    });
  });
}

// Overview 文字底色（套在 span 上，只有文字部份有色）
// 進退場：Vision 字卡 hero clip-reveal（整塊色卡在父 <p> 遮罩內滑進／滑出，四向隨機、每張各抽、每次進退場重抽；
// user 2026-11-21 全站四向，原本固定上下）。user 2026-08-10 一致化：文字字卡走 clip-reveal（滑動+遮罩）不再用 clip-path 擦除。
// 色卡＝含色底的 [data-overview-hl]（span），父 <p> 當靜止遮罩：span 在 p 內不可插 div wrapper，
// 故直接把父 <p> 設 overflow:clip（setupClipReveal 偵測父層已 clip 就不另包 wrapper），整塊色卡在 p 內滑動。
function initOverviewHighlight() {
  const hls = /** @type {HTMLElement[]} */ (Array.from(document.querySelectorAll('[data-overview-hl]')));
  if (!hls.length) return;
  const color = SCCDHelpers.getRandomAccentColor();
  hls.forEach(el => { el.style.background = color; });

  if (typeof gsap === 'undefined') return;

  // 父 <p> 當遮罩、兩軸都裁（左右向要藏得住）→ setupClipReveal 沿用不另包 div。
  // 遮罩＝色卡自己的框：p 是欄寬 block、色卡 fit-content 常比欄窄（桌面 fitCardToText 縮到最寬那行）→ 往右滑 110% 自身寬
  // 還留在 p 裡＝藏不掉；p 只包這張卡 → width:fit-content 讓 p 貼卡寬（卡本來就靠左，版面不變）
  hls.forEach(el => {
    const p = el.parentElement;
    if (p) { p.style.overflow = 'clip'; p.style.width = 'fit-content'; }
  });
  setupClipReveal(hls, { fourWay: true });

  let revealed = false;
  const reveal = () => { revealed = true; playClipReveal(hls, { stagger: { each: 0.08 } }); };
  if (typeof ScrollTrigger === 'undefined') { reveal(); }
  // trigger 用父 <p>（靜止遮罩、在自然 flow）而非 hls[0]（已被 gsap.set yPercent:100 = translateY 整個高度）：
  // ScrollTrigger 依 trigger 的「變形後」位置算 start，用被下推整段高度的 span 當 trigger → start 被推到頁面
  // 捲不到的地方（文字越窄越高、下推越多）→ onEnter 永不觸發、Vision 永久藏起（<1200px 症狀根因）。
  // 父 <p> 高度=文字自然高、位置不受 child transform 影響 → 'top 88%' 在各寬度都可靠觸發。
  else ScrollTrigger.create({ trigger: hls[0].parentElement || hls[0], start: 'top 88%', once: true, onEnter: reveal });

  // 離頁退場：整塊色卡滑出遮罩（四向重抽）；只在已進場 + 視窗內才跑（playRevealExit 內建 viewportOnly）
  registerPageExit(() => revealed ? playRevealExit(hls, { stagger: 0.08, fourWay: true }) : Promise.resolve());
}
