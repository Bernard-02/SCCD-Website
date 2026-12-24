/**
 * Alumni Page Module
 *   1. Vision     精神   — 雙語 highlight
 *   2. Activities 活動   — loadListInto + initListAccordion（不顯示 share btn）
 *   3. Members    系友   — faculty-card 樣式
 *   4. Sponsors   贊助   — 3×3 grid <a> 連官網（旋轉 + hover 三原色）
 *   5. Organization 組織 — loadListInto (flatList + bodyField:'term' + hideYearHeader)；
 *                        sticky charter 在 list 底部
 *   6. Gatherings 召集   — 城市 tab（class-division-btn 自製，未走 setActiveNavBtn — HTML 結構未對齊 anchor-nav-inner）
 *                        + loadListInto (categoryFilter + hideYearHeader)；會議紀錄 ref href 攔截開 PDF lightbox
 *   7. Contact    聯絡   — name + email 兩欄純文字（全黑）
 */

import { initAnchorNav } from '../navigation/anchor-nav.js';
import { loadListInto } from './activities-data-loader.js';
import { initListAccordion } from '../accordions/list-accordion.js';
import { setupClipReveal, animateCardsClipReveal, playRevealExit, playClipPathExit, revealHidden, randomRevealDir } from '../ui/scroll-animate.js';
import { exitRows } from '../ui/list-row-reveal.js';
// library-viewer（45KB）改動態載入（見 initAlumni 內）：靜態 import 會讓全站每頁都揹它
import { registerPageExit } from '../ui/page-exit.js';
import { registerPageCleanup } from '../ui/page-cleanup.js';
import { DUR, EASE, MOTION, revealDur } from '../ui/motion.js';
import { sitePath } from '../ui/site-base.js';
import { escapeHtml } from '../ui/escape-html.js';

// 共用：courses-card 風 4 方向 clip-path 隨機選一個
const CARD_CLIP_DIRS = [
  'inset(100% 0% 0% 0%)',
  'inset(0% 0% 100% 0%)',
  'inset(0% 100% 0% 0%)',
  'inset(0% 0% 0% 100%)',
];
function pickCardClipDir() { return CARD_CLIP_DIRS[Math.floor(Math.random() * CARD_CLIP_DIRS.length)]; }


const DATA_URL = '/data/alumni.json';
const ACTIVITIES_URL = '/data/alumni-activities.json';
const ORGANIZATION_URL = '/data/alumni-organization.json';
const GATHERINGS_URL = '/data/alumni-gatherings.json';

const SAMPLE_PDF_URL = sitePath('assets/sample.pdf');

function randDeg(min = 3, max = 6) {
  const sign = Math.random() < 0.5 ? -1 : 1;
  return +(sign * (min + Math.random() * (max - min))).toFixed(2);
}

// ── Vision ────────────────────────────────────────────────────
function renderVision(data) {
  const en = document.getElementById('alumni-vision-en');
  const zh = document.getElementById('alumni-vision-zh');
  if (en) en.textContent = data.vision?.en || '';
  if (zh) zh.textContent = data.vision?.zh || '';
  const color = SCCDHelpers.getRandomAccentColor();
  document.querySelectorAll('[data-overview-hl]').forEach(el => {
    /** @type {HTMLElement} */ (el).style.background = color;
  });

  // 進場：兩行 vision 文字 clip-reveal（捲到才播；離頁由 playAlumniContentExit 退場）；四向隨機、每行各抽（user 2026-11-21 全站四向）
  animateCardsClipReveal(document.querySelectorAll('#alumni-vision-en, #alumni-vision-zh'), true, { fourWay: true });
}

// ── Members（.faculty-card 共用樣式 + clip-reveal 進場） ─────
// 2026-08-16 圖片由 clip-path 擦除改 clip-reveal 滑入，同 faculty-filter.js（revealHidden；
// wrapper 整塊在 .faculty-card-image-mask 內 4 方向滑入，110 過衝防 dpr hairline）

function renderMembers(data) {
  const container = document.getElementById('alumni-members-list');
  if (!container) return;
  container.innerHTML = (data.members || []).map((m, i) => {
    const color = SCCDHelpers.getRandomAccentColor();
    const initDeg = randDeg(1, 3);   // 同 faculty 卡 ±1–3°（大角度 hover 轉正途中圖角壓出粉框，見 faculty-filter.js facultyImgDeg）
    const imgDir = randomRevealDir();
    return `
      <div class="faculty-card p-[6px] cursor-default" data-img-dir="${imgDir}" style="--card-color: ${color}; --init-deg: ${initDeg}deg">
        <div class="faculty-card-image-mask mb-md">
          <div class="faculty-card-image-wrapper overflow-hidden aspect-[4/5] bg-gray-2 relative">
            <img src="${escapeHtml(m.image)}" alt="${escapeHtml(m.nameEn)}" loading="lazy" class="faculty-card-image w-full h-full object-cover">
          </div>
        </div>
        <div class="text-left">
          <div class="faculty-card-name" role="heading" aria-level="3">
            <p class="text-lg font-bold mb-en-zh">${escapeHtml(m.nameEn)}</p>
            <p class="text-lg font-bold">${escapeHtml(m.nameZh)}</p>
          </div>
          <div class="faculty-card-title mt-xs">
            <p class="text-s mb-en-zh">${escapeHtml(m.titleEn)}</p>
            <p class="text-s" data-zh>${escapeHtml(m.titleZh)}</p>
          </div>
        </div>
      </div>
    `;
  }).join('');

  const cards = container.querySelectorAll('.faculty-card');
  // hover 卡片圖轉正（cards.css :hover）、離開換新角（user 2026-10-19，同 faculty）；hover 底色每次重抽（user 2026-11-04）
  if (window.matchMedia('(hover: hover)').matches) {
    cards.forEach(el => {
      const card = /** @type {HTMLElement} */ (el);
      card.addEventListener('mouseenter', () => card.style.setProperty('--card-color', SCCDHelpers.getRandomAccentColor(card.style.getPropertyValue('--card-color'))));
      card.addEventListener('mouseleave', () => card.style.setProperty('--init-deg', `${SCCDHelpers.rerollAngle(() => randDeg(1, 3), card.style.getPropertyValue('--init-deg'))}deg`));
    });
  }
  if (typeof gsap === 'undefined') return;
  cards.forEach(card => {
    const imgWrapper = card.querySelector('.faculty-card-image-wrapper');
    const name  = card.querySelector('.faculty-card-name');
    const title = card.querySelector('.faculty-card-title');
    const dir = card.getAttribute('data-img-dir') || 'bottom';
    if (imgWrapper) gsap.set(imgWrapper, revealHidden(dir));
    // name／title 四向隨機、每張卡每段各抽（user 2026-11-21 全站四向；fourWay＝遮罩兩軸都裁）。
    // 遮罩縮到字本身的寬（fit-content）：name／title 是 block＝整張卡寬，左右滑會從卡的另一頭飛進來、不是在字自己的框裡揭
    [name, title].forEach(el => {
      if (!el) return;
      setupClipReveal([el], { fourWay: true });
      const mask = /** @type {HTMLElement | null} */ (el.parentElement);
      if (!mask?.classList.contains('clip-reveal-wrapper')) return;
      mask.style.width = 'fit-content';
      mask.style.maxWidth = '100%';
      // 上邊距搬到遮罩上（同 faculty-filter）：留在字上＝遮罩多包 8px、從上滑入的字在自己框上方 8px 就露出來
      if (el.classList.contains('mt-xs')) { mask.classList.add('mt-xs'); el.classList.remove('mt-xs'); }
    });
  });
  if (typeof ScrollTrigger !== 'undefined') {
    ScrollTrigger.create({
      trigger: cards[0],
      start: 'top 90%',
      once: true,
      onEnter: () => playMemberCards(cards),
    });
  } else {
    playMemberCards(cards);
  }
}

function playMemberCards(cards) {
  const CARD_ADVANCE = 0.18;
  cards.forEach((card, i) => {
    const t = i * CARD_ADVANCE;
    const imgWrapper = card.querySelector('.faculty-card-image-wrapper');
    const name  = card.querySelector('.faculty-card-name');
    const title = card.querySelector('.faculty-card-title');
    // 時長＝全站速度規則（motion.js revealDur）；名字在圖跑到 MOTION.CHAIN 時進、職稱再晚 0.1
    const imgDur = imgWrapper ? revealDur(imgWrapper) : MOTION.MIN;
    const textAt = t + imgDur * MOTION.CHAIN;
    if (imgWrapper) gsap.to(imgWrapper, { xPercent: 0, yPercent: 0, duration: imgDur, ease: EASE.enter, delay: t, clearProps: 'transform' });
    if (name)  gsap.to(name,  { xPercent: 0, yPercent: 0, duration: revealDur(name), ease: EASE.enter, delay: textAt, clearProps: 'transform' });
    if (title) gsap.to(title, { xPercent: 0, yPercent: 0, duration: revealDur(title), ease: EASE.enter, delay: textAt + 0.1, clearProps: 'transform' });
  });
}

// ── Sponsors（<a> 連官網 + 隨機旋轉 + hover 三原色） ─────────
function renderSponsors(data) {
  const container = document.getElementById('alumni-sponsors-grid');
  if (!container) return;
  container.innerHTML = (data.sponsors || []).map(s => {
    const deg = randDeg(2, 4);
    const url = s.url || '#';
    return `
      <a class="alumni-sponsor-card" href="${escapeHtml(url)}" target="_blank" rel="noopener" style="--init-deg: ${deg}deg">
        <div class="sponsor-inner">
          <div class="sponsor-en">${escapeHtml(s.en)}</div>
          <div class="sponsor-zh" data-zh>${escapeHtml(s.zh)}</div>
        </div>
      </a>
    `;
  }).join('');

  const cards = container.querySelectorAll('.alumni-sponsor-card');
  cards.forEach(card => {
    card.addEventListener('mouseenter', () => {
      SCCDHelpers.setInlineBg(/** @type {HTMLElement} */ (card), SCCDHelpers.getRandomAccentColor());
    });
    card.addEventListener('mouseleave', () => {
      SCCDHelpers.setInlineBg(/** @type {HTMLElement} */ (card), '');
    });
  });

  // 進場：courses-card 風 4 方向隨機 clip-path inset reveal（每張各自 random direction + 小 stagger）
  if (typeof gsap === 'undefined' || !cards.length) return;
  gsap.killTweensOf(cards);
  cards.forEach(card => gsap.set(card, { clipPath: pickCardClipDir() }));
  const playReveal = () => {
    gsap.to(cards, {
      clipPath: 'inset(0% 0% 0% 0%)',
      duration: DUR.base,
      ease: EASE.wipe,
      stagger: 0.04,
      overwrite: true,
      clearProps: 'clipPath',
    });
  };
  if (typeof ScrollTrigger !== 'undefined') {
    ScrollTrigger.create({
      trigger: container,
      start: 'top 90%',
      once: true,
      onEnter: playReveal,
    });
  } else {
    playReveal();
  }
}

// ── Gatherings 城市 tabs ───────────────────────────────────────
let _currentGatheringCity = null;
let _gatheringsData = null;

function colorizeCityTab(btn, color) {
  /** @type {HTMLElement} */ (btn).style.background = color;
  /** @type {HTMLElement} */ (btn).style.color = '#000';
}
function resetCityTab(btn) {
  /** @type {HTMLElement} */ (btn).style.background = '';
  /** @type {HTMLElement} */ (btn).style.color = '';
}

async function renderGatherings(data) {
  _gatheringsData = data;
  // SPA 切回 alumni 頁時 module-scope 的 _currentGatheringCity 會殘留上次的值，
  // 導致 showGatheringCity(預設第一個城市) 因 early return 不渲染。每次 render 先 reset
  _currentGatheringCity = null;
  const tagRow = document.getElementById('alumni-city-tags');
  if (!tagRow || !data.gatheringCities?.length) return;

  // 一次性 load gatherings JSON 並 cache（year-grouped 結構；loadListInto categoryFilter 處理城市篩選 + hideYearHeader 隱藏年份）
  try {
    const res = await fetch(sitePath(GATHERINGS_URL));
    _gatheringsData.yearGroups = await res.json();
  } catch (e) {
    console.error('[Alumni] gatherings load failed', e);
    _gatheringsData.yearGroups = [];
  }

  // 城市 tab：class-division-btn 樣式 + 隨機旋轉 + 一級小（text-s）
  tagRow.innerHTML = data.gatheringCities.map((c, i) => {
    const deg = randDeg(2, 4);
    return `
      <button class="class-division-btn alumni-city-btn font-bold text-left ${i === 0 ? 'active' : ''}" data-city="${escapeHtml(c.id)}" style="transform: rotate(${deg}deg); transform-origin: center center;">
        <div class="text-s font-bold whitespace-nowrap">${escapeHtml(c.cityEn)}</div>
        <div class="text-s font-bold whitespace-nowrap">${escapeHtml(c.cityZh)}</div>
      </button>
    `;
  }).join('');

  const tabs = tagRow.querySelectorAll('.alumni-city-btn');

  // 初始 active 給三原色
  const firstActive = tagRow.querySelector('.alumni-city-btn.active');
  if (firstActive) colorizeCityTab(firstActive, SCCDHelpers.getRandomAccentColor());

  tabs.forEach(btn => {
    // Hover：inactive 抽新角＋隨機三原色（離開清色、角保持）；active 不轉不變色（user 2026-09-29 全站 btn 規則）
    btn.addEventListener('mouseenter', () => {
      if (btn.classList.contains('active')) return;
      /** @type {HTMLElement} */ (btn).style.transform = `rotate(${SCCDHelpers.getRandomRotation()}deg)`;
      colorizeCityTab(btn, SCCDHelpers.getRandomAccentColor());
    });
    btn.addEventListener('mouseleave', () => {
      if (btn.classList.contains('active')) {
        // active 維持當前三原色 — 不重置（避免 hover 後再變回原 active 色看起來閃）
        // 但若 hover 前未設色（剛載入），不要清空 — 已在初始給過
      } else {
        resetCityTab(btn);
      }
    });
    btn.addEventListener('click', () => {
      // active＝點下去時的 hover 色（全站 nav btn 規則 user 2026-09-28，不重抽＝不跳色）；沒 hover 色才抽
      const hoverColor = btn.style.background;
      tabs.forEach(b => { b.classList.remove('active'); resetCityTab(b); });
      btn.classList.add('active');
      colorizeCityTab(btn, hoverColor || SCCDHelpers.getRandomAccentColor());
      const city = btn.getAttribute('data-city');
      showGatheringCity(city);
    });
  });

  showGatheringCity(data.gatheringCities[0].id);
}

// ── Gatherings list（loadListInto + categoryFilter + hideYearHeader） ──
// City tab 切換時 re-render：loadListInto 內部 container.innerHTML='' + categoryFilter 過濾、
// hideYearHeader 隱藏年份欄（city 為主軸不是 year）
async function showGatheringCity(cityId) {
  if (!_gatheringsData || _currentGatheringCity === cityId) return;
  _currentGatheringCity = cityId;

  const container = document.getElementById('alumni-gatherings-list');
  if (!container) return;

  // 空 city：顯示 placeholder 提示
  const cityItems = (_gatheringsData.yearGroups || []).flatMap(yg => yg.items || [])
    .filter(it => it.category === cityId);
  if (!cityItems.length) {
    container.innerHTML = '<p class="text-s opacity-60 py-md">No gatherings yet 尚無聚會紀錄</p>';
    return;
  }

  await loadListInto('alumni-gatherings-list', '', {
    titleLevel:       3,   // 在「Gatherings 召集」section h2 之下 → 清單主標 h3
    data:             _gatheringsData.yearGroups,
    categoryFilter:   cityId,
    hideYearHeader:   true,
    showShareBtn:     false,
    showPoster:       false,
    showAlumniIcon:   false,
    showImageIcon:    false,
  });
  initListAccordion();
  bindMeetingMinutesPdf();
}

// 會議紀錄 ref：loadListInto 渲染的 <a href> 會被 SPA router document click 攔截走 404。
// 攔截 click 並 dispatch sccd:open-pdf 讓 library-viewer initPdfViewer 接管 PDF canvas 渲染。
// title 從 closest .list-item 的兩行 .list-title-marquee p 取（line1=en line2=zh）餵給 lightbox 左下 pill。
function bindMeetingMinutesPdf() {
  const list = document.getElementById('alumni-gatherings-list');
  if (!list) return;
  /** @type {NodeListOf<HTMLElement>} */ (list.querySelectorAll('.list-ref-btn[href]')).forEach(btn => {
    if (btn.dataset.pdfBound) return;
    btn.dataset.pdfBound = '1';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      const pdfUrl = btn.getAttribute('href') || SAMPLE_PDF_URL;
      const item = btn.closest('.list-item');
      const titleLines = item ? item.querySelectorAll('.list-title-marquee p') : [];
      const title = titleLines.length
        ? { en: titleLines[0]?.textContent?.trim() || '', zh: titleLines[1]?.textContent?.trim() || '' }
        : null;
      document.dispatchEvent(new CustomEvent('sccd:open-pdf', { detail: { pdfUrl, title, color: SCCDHelpers.getRandomAccentColor() } }));
    });
  });
}

// ── Organization（loadListInto + flatList + bodyField='term' + hideYearHeader） ──
// term 是純文字「Term 2024 - 2026」，bodyField 渲染需 pre-wrap 成 <p class="text-s font-bold"> 保持原視覺
async function renderOrganization(terms) {
  const container = document.getElementById('alumni-org-list');
  if (!container) return;

  // 映射欄位給 loadListInto：titleEn → title_en、titleZh → title；term 包成 <p> HTML 供 bodyField 渲染
  const data = terms.map(t => ({
    ...t,
    title_en: t.titleEn,
    title:    t.titleZh,
    term:     t.term ? `<p class="text-s font-bold">${escapeHtml(t.term)}</p>` : '',
  }));

  await loadListInto('alumni-org-list', '', {
    titleLevel:      3,   // 在「Organization 組織」section h2 之下 → h3
    data,
    flatList:        true,
    bodyField:       'term',
    hideYearHeader:  true,
    showShareBtn:    false,
    showAlumniIcon:  false,
    showImageIcon:   false,
  });
  initListAccordion();

  // Charter 章程：永久 sticky 在 list 底部（黑底白字），點擊開 PDF lightbox
  // loadListInto 渲染後 append 到 container（loadListInto 內部清 innerHTML，所以必須 render 完才 append）
  container.insertAdjacentHTML('beforeend', `
    <a class="alumni-charter-sticky" href="${escapeHtml(SAMPLE_PDF_URL)}" data-pdf-href="${escapeHtml(SAMPLE_PDF_URL)}">
      <span class="charter-en">Charter</span>
      <span class="charter-zh">章程</span>
    </a>
  `);

  // Charter click → 開 PDF lightbox（同會議紀錄機制，需 stopImmediatePropagation 擋 SPA router）
  const charter = container.querySelector('.alumni-charter-sticky');
  if (charter) {
    charter.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      const pdfUrl = charter.getAttribute('data-pdf-href') || SAMPLE_PDF_URL;
      document.dispatchEvent(new CustomEvent('sccd:open-pdf', { detail: { pdfUrl, title: { en: 'Charter', zh: '章程' }, color: SCCDHelpers.getRandomAccentColor() } }));
    });

    // 用 IntersectionObserver 控 visibility：只有 org section 進 viewport 才顯示 charter（sticky 仍永久 on）
    // 否則 sticky:bottom:0 從 page 載入時就把 charter pin 在 viewport 底部，user 在 hero/activities 也看得到
    const orgSection = document.getElementById('organization');
    if (orgSection && typeof IntersectionObserver !== 'undefined') {
      const observer = new IntersectionObserver(([entry]) => {
        charter.classList.toggle('is-visible', entry.isIntersecting);
      }, { threshold: 0 });
      observer.observe(orgSection);
      // SPA 離開 alumni 時 disconnect（比照 anchor-nav.js，否則 observer 持有被 swap 掉的 section）
      registerPageCleanup(() => observer.disconnect());
    } else {
      // fallback：直接顯示
      charter.classList.add('is-visible');
    }
  }
}

// ── Contact（name + email 兩欄全黑）─────────────────────────
function renderContact(data) {
  const container = document.getElementById('alumni-contact-list');
  if (!container) return;
  container.innerHTML = (data.contacts || []).map(c => `
    <div class="alumni-contact-row">
      <div class="role">${escapeHtml(c.roleEn)}</div>
      <div class="name">${escapeHtml(c.nameEn || '')}<br>${escapeHtml(c.nameZh || '')}</div>
      <a class="email" href="mailto:${escapeHtml(c.email)}">${escapeHtml(c.email)}</a>
    </div>
  `).join('');

  // 進場：聯絡列 clip-reveal（捲到才播；離頁由 playAlumniContentExit 退場）；四向隨機、每列各抽（user 2026-11-21 全站四向）
  animateCardsClipReveal(container.querySelectorAll('.alumni-contact-row'), true, { fourWay: true });
}

// ── Exit Animation ════════════════════════════════════════════
// 內容離頁退場（user 2026-11-21「退場跟進場對稱」）：
//   list rows＝list-row-reveal 的 exitRows（CSS transition；沿進場那一邊滑出，data-rr-from）；
//   vision / contact＝四向隨機重抽（playRevealExit fourWay）；members / sponsors 卡片走 clip-path wipe。
//   只動視窗內（＋120 緩衝，同 playRevealExit 的 viewportOnly）、換頁不拖慢。
function playAlumniContentExit() {
  const vh = window.innerHeight;
  const rows = /** @type {HTMLElement[]} */ ([...document.querySelectorAll(
    '#alumni-activities-list .list-reveal-row, #alumni-org-list .list-reveal-row, #alumni-gatherings-list .list-reveal-row'
  )]).filter(el => {
    if (el.offsetParent === null) return false;   // 收合中的 list-content（display:none）
    const r = el.getBoundingClientRect();
    return r.bottom > -120 && r.top < vh + 120 && r.width > 0 && r.height > 0;
  });
  const texts = document.querySelectorAll('#alumni-vision-en, #alumni-vision-zh, .alumni-contact-row');
  const cards = document.querySelectorAll('#alumni-members-list .faculty-card, .alumni-sponsor-card');
  return Promise.all([
    exitRows(rows, { stagger: 0.06 }),
    playRevealExit(texts, { fourWay: true }),
    playClipPathExit(cards),
  ]);
}

// ── Entry ─────────────────────────────────────────────────────
export async function initAlumni() {
  registerPageExit(playAlumniContentExit);
  let data;
  try {
    const res = await fetch(sitePath(DATA_URL));
    data = await res.json();
  } catch (e) {
    console.error('[Alumni] failed to load', e);
    return;
  }

  renderVision(data);
  renderMembers(data);
  renderSponsors(data);
  renderContact(data);
  await renderGatherings(data);  // await: 內部 fetch gatherings JSON，否則初次城市可能 show 空

  // Activities — 無 share btn
  await loadListInto('alumni-activities-list', ACTIVITIES_URL, {
    titleLevel: 3,   // 在「Activities 活動」section h2 之下 → h3
    showYearToggle: false,
    showAlumniIcon: false,
    showImageIcon: false,
    showShareBtn: false,
  });

  // Organization — admission-news pattern：無左年份欄、EN/ZH title 兩行、term 寫進展開內容
  try {
    const orgRes = await fetch(sitePath(ORGANIZATION_URL));
    const orgData = await orgRes.json();
    renderOrganization(orgData);
  } catch (e) {
    console.error('[Alumni] failed to load organization', e);
  }

  initListAccordion();
  // PDF viewer 共用 library 那套（DOM auto-create + sccd:open-pdf 事件 listener）— idempotent，多次呼叫安全
  import('./library-viewer.js').then((m) => m.initPdfViewer());
  // 封鎖綫（section-title-strip）2026-11-21 拿掉（user「可以拿掉了」），各 section 標題留 sr-only h2（alumni.html）
  initAnchorNav({ reveal: true });

  if (typeof ScrollTrigger !== 'undefined') {
    requestAnimationFrame(() => ScrollTrigger.refresh());
  }
}
