/**
 * Resources Cycling Module (About Page)
 * Resources 區塊：讀取 JSON 並渲染為 Horizontal Accordion
 */

import { initRotatedAccordion } from '../../accordions/horizontal-accordion.js';
import { loadAboutResources } from './about-source.js';
import { prefersReducedMotion } from '../../ui/reduce-motion.js';
import { registerPageExit } from '../../ui/page-exit.js';
import { registerPageCleanup } from '../../ui/page-cleanup.js';
import { setupClipReveal, playClipReveal, playRevealExit } from '../../ui/scroll-animate.js';
import { DUR, EASE } from '../../ui/motion.js';

export function initResourcesCycling() {
  const container = document.getElementById('resources-accordion-container');
  if (!container) return;

  // Directus 優先，本地 fallback（about-source.js）
  loadAboutResources()
    .then(resourcesContent => {
      renderResourcesAccordion(resourcesContent, container);
    })
    .catch(error => console.error('Error loading resources data:', error));
}

// 圖片自帶傾角（只有真桌面的 accordion.css 會用到）：±0.5~1.5°（user 2026-10-19 嫌 ±1~2° 太多，同 activities 清單媒體），
// 太接近 0 看不出斜；斜角伸進標題 padding 不蓋到字（圖貼齊標題、不留左 padding）。hover 圖片本身轉正、離開換新角
const resImgRot = () => `${((0.5 + Math.random()) * (Math.random() < 0.5 ? -1 : 1)).toFixed(2)}deg`;

function renderResourcesAccordion(data, container) {
  // 建立 Accordion Wrapper
  const wrapper = document.createElement('div');
  // 不加 h-auto：桌面高度改由 accordion.css `.colored-accordion` min() 控制（h-auto 是 unlayered utility
  // 會蓋掉 layered 高度、讓 wrapper 塌成 0）；手機/矮橫向 carousel 本就 auto 高（預設），無需此 class。
  wrapper.className = 'accordion-wrapper colored-accordion';

  // 生成 HTML
  const html = data.map((item, index) => {
    // 拆分英文和中文標題（以第一個中文字元為界）
    const match = item.title.match(/^(.*?)\s+([\u4e00-\u9fff].*)$/);
    const titleEn = match ? match[1] : item.title;
    const titleZh = match ? match[2] : '';
    const labelInner = titleZh
      ? `<span class="accordion-label-en">${titleEn}</span><span class="accordion-label-sep"> </span><span class="accordion-label-zh">${titleZh}</span>`
      : item.title;

    // 圖片來源：多圖 images[]（後台可多張）優先，無則 fallback 單張 image；每次進頁重洗順序（user 2026-11-05，同 Programs）
    const imgs = SCCDHelpers.shuffle((item.images && item.images.length) ? [...item.images] : (item.image ? [item.image] : []));
    // src／alt 先記在 data-*：Resources 快進畫面才載（loadSlidesWhenNear）。沒 src 的 <img> 帶 alt 會直接把替代文字畫出來 → 一起晚點給
    const slides = imgs.map((url, i) =>
      `<img data-src="${url}" data-alt="${item.title}" alt="" class="res-slide"${i === 0 ? '' : ' style="z-index:0"'} onerror="this.style.display='none'">`
    ).join('');

    // 版面（user 2026-09-11 二版）：圖在上(6)、文字在下(4)；中英「上下堆疊在同一個可捲 box」、靠左、max-width 80%。
    // 中英 <p> 在 .accordion-text-wrap 底下 → 沿用 accordion.css/color.css 既有的 `p` 上色與 mode3 規則。
    return `
    <div class="accordion-item" data-index="${index}">
      <!-- A: Label -->
      <h3 class="accordion-label" style="margin:0;">
        <div class="accordion-label-inner">${labelInner}</div>
      </h3>
      <!-- B: Body -->
      <div class="accordion-body">
        <div class="accordion-body-inner">
          <div class="accordion-img-wrap">
            <div class="res-frame"><div class="res-switcher" style="--img-rot:${resImgRot()}">${slides}</div></div>
          </div>
          <div class="accordion-text-wrap">
            <!-- 英中上下堆疊在同一個可捲 box（data-resources-text＝沿用既有內捲 + .list-scroll 全站細黑 scrollbar） -->
            <div data-resources-text class="list-scroll">
              <p class="text-white mb-en-zh-body">${item.textEn || item.descriptionEn}</p>
              <p class="text-white" data-zh>${item.textZh || item.descriptionZh}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
  }).join('');

  wrapper.innerHTML = html;
  container.appendChild(wrapper);
  loadSlidesWhenNear(wrapper);
  initResourceSwitchers(wrapper);

  // 桌面＝旋轉堆疊手風琴；手機與矮橫向＝水平 carousel（user 2026-07-06：取消堆疊 accordion 與旋轉，
  // 卡片恆展開、原生 scroll-snap 左右滑；2026-07-07 矮橫向同款、卡片並排 2 張）。
  // carousel 佈局在 accordion.css（手機 block + landscape gate block），
  // JS 只做 clip-reveal 進退場（卡片不開合、不設旋轉 → 舊 initColoredCardAccordion 不再用）。
  const entry = !prefersReducedMotion();
  if (SCCDHelpers.isDesktopLayout()) {
    initRotatedAccordion(wrapper, { animateEntry: entry });
    wrapper.querySelectorAll('.res-switcher').forEach(el => {
      const sw = /** @type {HTMLElement} */ (el);
      sw.parentElement?.addEventListener('mouseleave', () =>   // .res-frame：只有 hover 圖片本身才算
        sw.style.setProperty('--img-rot', SCCDHelpers.rerollAngle(resImgRot, sw.style.getPropertyValue('--img-rot'))));
    });
  } else {
    const items = Array.from(wrapper.querySelectorAll('.accordion-item'));
    if (entry && typeof ScrollTrigger !== 'undefined') {
      // clip-reveal 進出場（user 2026-09-15 撤 clip-path inset wipe）：.colored-accordion 本身
      // overflow-y:clip＝現成遮罩，setupClipReveal 偵測父層已 clip 不另 wrap（wrap 會破壞 flex/snap 軌道）
      setupClipReveal(items);
      ScrollTrigger.create({
        trigger: wrapper,
        start: 'top 80%',
        once: true,
        onEnter: () => {
          // anchor 跳轉飛掠中：直接就定位不播（同桌面 rotated accordion）；目的地是 resources 本身照常播
          if (document.body.classList.contains('anchor-jumping') && document.body.dataset.anchorTarget !== wrapper.closest('section[id]')?.id) {
            gsap.set(items, { yPercent: 0, clearProps: 'transform' });
            return;
          }
          playClipReveal(items, { stagger: { each: 0.08 } });
        },
      });
      registerPageExit(() => playRevealExit(items, { stagger: 0 }));   // 全部同時出場（user 2026-10-19，同桌面）
    }
  }
}

// 圖等 Resources 快進畫面（前後各一屏）才載：全部卡的全部圖一進頁就抓＝還沒捲到這裡先下載 4.7MB（2026-12-04 手機量測）
function loadSlidesWhenNear(wrapper) {
  const load = () => wrapper.querySelectorAll('img.res-slide[data-src]').forEach(el => {
    const img = /** @type {HTMLImageElement} */ (el);
    img.alt = img.dataset.alt || '';
    img.src = img.dataset.src || '';
    delete img.dataset.src;
  });
  if (typeof IntersectionObserver === 'undefined') { load(); return; }
  const io = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) { io.disconnect(); load(); }
  }, { rootMargin: '100% 0px' });
  io.observe(wrapper);
  registerPageCleanup(() => io.disconnect());
}

// 多圖自動輪播（user 2026-09-11「用 works 的切換方式、自動輪播」）：下一張從隨機一側（上下左右四向，user 2026-09-28
// 「改成四周進場」，同 class 輪播 revealHidden）滑入蓋住當前（＝全站 hero clip-reveal slide，外層 .res-switcher
// overflow:hidden 裁切），滑入 DUR.slow 0.6s、每 CYCLE_MS 換一張（4s→3s，同 class 輪播 INTERVAL；user 09-28 嫌停太久）。
// 單張 / reduced-motion → 不輪播。桌面 hover 暫停讓人看清；離頁 registerPageCleanup 清 interval + tween。
const SLIDE_FROM = [{ xPercent: 0, yPercent: -110 }, { xPercent: 0, yPercent: 110 }, { xPercent: -110, yPercent: 0 }, { xPercent: 110, yPercent: 0 }];   // ±110 防遮罩邊 1px 殘線
function initResourceSwitchers(root) {
  const CYCLE_MS = 3000;
  const reduce = prefersReducedMotion();
  root.querySelectorAll('.res-switcher').forEach(sw => {
    const slides = Array.from(sw.querySelectorAll('.res-slide'));
    if (slides.length < 2 || reduce || typeof gsap === 'undefined') return;

    slides.forEach((s, i) => { s.style.position = 'absolute'; s.style.inset = '0'; s.style.zIndex = i === 0 ? '1' : '0'; });
    let idx = 0, hovering = false;
    const item = sw.closest('.accordion-item');
    const body = item?.querySelector('.accordion-body');

    // 只在卡片「完全展開且靜止」時輪播（user 2026-09-11：打開/收合的過場當下 freeze、收合態不播）。
    // 開合動畫的 tween 掛在 item(right)/body(width|height) 上（horizontal-accordion.js）→ isTweening 為真＝過場中；
    // .active 由 applyLayout/openCard 在收合「開始」就移除＝一收即凍。（switcher 自己的 tween 掛在 .res-slide 子元素、不誤判）
    function settledOpen() {
      return !!item && item.classList.contains('active')
        && !gsap.isTweening(item) && (!body || !gsap.isTweening(body));
    }

    function go(next) {
      const incoming = slides[next];
      incoming.style.zIndex = '2';
      gsap.fromTo(incoming, SLIDE_FROM[Math.floor(Math.random() * SLIDE_FROM.length)], {
        xPercent: 0, yPercent: 0, duration: DUR.slow, ease: EASE.enter, overwrite: true,
        onComplete: () => { slides[idx].style.zIndex = '0'; incoming.style.zIndex = '1'; gsap.set(slides[idx], { xPercent: 0, yPercent: 0 }); idx = next; },
      });
    }
    const tick = () => { if (!hovering && !SCCDHelpers.motionPaused && settledOpen()) go((idx + 1) % slides.length); };
    let timer = setInterval(tick, CYCLE_MS);

    // 點圖片＝手動切下一張（user 2026-10-26）；滑入中不收（go 的 onComplete 才推進 idx）。點完重算輪播計時，免得剛點完又自動換。
    // 掛 .res-frame：桌面 switcher pointer-events:none（hover 判定在 frame，accordion.css）
    const frame = sw.parentElement;
    frame.style.cursor = 'var(--cursor-pointer)';
    frame.addEventListener('click', () => {
      if (slides.some(s => gsap.isTweening(s))) return;
      go((idx + 1) % slides.length);
      clearInterval(timer);
      timer = setInterval(tick, CYCLE_MS);
    });

    // 桌面 hover 暫停（手機不綁；.accordion-item hover 才停，讓使用者看清當前那張）
    if (item && window.matchMedia('(min-width: 768px)').matches) {
      item.addEventListener('mouseenter', () => { hovering = true; });
      item.addEventListener('mouseleave', () => { hovering = false; });
    }
    registerPageCleanup(() => { clearInterval(timer); gsap.killTweensOf(slides); });
  });
}
