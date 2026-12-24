/**
 * 連結頁（linktree；user 2026-12-04，12-23 起後台想開幾頁開幾頁）：版型＝curriculum 直向手機那套，只留 logo、分類（＝必修／選修的左欄標籤）、卡片；
 * 桌面＝同一欄置中。樣式＝courses.css 既有 class＋links.html 的 <style>（排版、藏 header 鈕）。
 * 資料＝後台 link_pages 那一列的 groups（分類＋連結），scripts/setup-linktree.cjs 建。抓不到＝空頁；後台沒這頁／關掉了＝404。
 */

import { linkSlugAt } from '../../config/slugs.js';
import { loadLinkPage } from './links-source.js';
import { showNotFound } from '../../router.js';
import { escapeHtml as esc } from '../ui/escape-html.js';
import { navChipHidden, pickNavDir, NAV_CHIP_SHOWN } from '../ui/scroll-animate.js';
import { prefersReducedMotion } from '../ui/reduce-motion.js';
import { registerPageExit } from '../ui/page-exit.js';
import { registerPageCleanup } from '../ui/page-cleanup.js';
import { applyMarqueeOverflow, bindMarqueeReturn } from '../ui/marquee-overflow.js';
import { DUR, EASE } from '../ui/motion.js';

const SAFE_URL = /^(https?:\/\/|mailto:|tel:)/i;   // 後台有驗證，這裡再擋一次 javascript: 之類
const LINE_SEL = '.courses-grid-card-en, .courses-grid-card-zh';

// 同 courses-map pickRotation：±2°、排除 ±0.5
function pickRotation() {
  let r = 0;
  while (Math.abs(r) < 0.5) r = parseFloat((Math.random() * 4 - 2).toFixed(2));
  return r;
}

const line = (cls, t) => t ? `<span class="${cls}"><span class="courses-marquee-inner">${esc(t)}</span></span>` : '';

function cardHtml(l) {
  return `<a class="courses-grid-card" href="${esc(l.url)}" target="_blank" rel="noopener" style="transform: rotate(${pickRotation()}deg);">`
    + line('courses-grid-card-en', l.titleEn) + line('courses-grid-card-zh', l.titleZh) + '</a>';
}

// 一個分類一列：左欄標籤（英上中下）＋右欄卡片；沒填分類名＝左欄留空
function rowHtml(cat) {
  const label = cat.nameEn || cat.nameZh
    ? '<div class="courses-mobile-row-label"><div class="courses-mobile-row-label-type">'
      + (cat.nameEn ? `<span class="courses-mobile-type-en">${esc(cat.nameEn)}</span>` : '')
      + (cat.nameZh ? `<span class="courses-mobile-type-zh">${esc(cat.nameZh)}</span>` : '')
      + '</div></div>'
    : '<div></div>';
  return `<div class="courses-mobile-row">${label}<div class="courses-mobile-cells">${cat.links.map(cardHtml).join('')}</div></div>`;
}

// 順序照後台排的。網址忘了打 https:// 的補上（不補＝那張卡默默不見，編輯的人看不出為什麼）；沒標題或網址不合法的不出，整組空的也不出
function usableGroups(groups) {
  return (groups || []).map(g => ({
    ...g,
    links: (g.links || [])
      .map(l => ({ ...l, url: /^[\w-]+(\.[\w-]+)+([/?#]|$)/.test((l.url || '').trim()) ? 'https://' + l.url.trim() : (l.url || '').trim() }))
      .filter(l => SAFE_URL.test(l.url) && (l.titleEn || l.titleZh)),
  })).filter(g => g.links.length);
}

// hover：每次進入抽三原色底＋新角度，離開清底色、角度保持（同 curriculum 卡）
function bindHover(root) {
  root.querySelectorAll('.courses-grid-card').forEach((/** @type {HTMLElement} */ card) => {
    card.addEventListener('mouseenter', () => {
      SCCDHelpers.setInlineBg(card, SCCDHelpers.getRandomAccentColor());
      card.style.transform = `rotate(${pickRotation()}deg)`;
    });
    card.addEventListener('mouseleave', () => SCCDHelpers.setInlineBg(card, ''));
  });
}

function runMarquee(root) {
  applyMarqueeOverflow(root, LINE_SEL, '.courses-marquee-inner');
  root.querySelectorAll('.courses-grid-card').forEach((card) => {
    registerPageCleanup(bindMarqueeReturn(/** @type {HTMLElement} */ (card), '.courses-marquee-inner', LINE_SEL));
  });
}

// 進退場＝curriculum 卡同款：自身 clip-path＋translate 同步、四向隨機、整批 stagger
function playEntrance(root) {
  const targets = /** @type {HTMLElement[]} */ (Array.from(root.querySelectorAll('.courses-mobile-row-label, .courses-grid-card')));
  if (typeof gsap === 'undefined' || !targets.length || prefersReducedMotion()) return;
  targets.forEach(el => gsap.set(el, navChipHidden(el, el.dataset.revealDir = pickNavDir())));
  gsap.to(targets, { ...NAV_CHIP_SHOWN, duration: DUR.base, ease: EASE.wipe, stagger: { amount: 0.25 }, overwrite: true, clearProps: 'clipPath,translate' });
  registerPageExit(() => new Promise(res => {
    const alive = targets.filter(el => el.isConnected);
    if (!alive.length) { res(); return; }
    // 隱藏向量依當下尺寸／角度重算；fromTo 顯式起點（進場 clearProps 後 computed clipPath=none，to() 不補間）
    const hid = alive.map(el => navChipHidden(el, pickNavDir()));
    gsap.fromTo(alive, NAV_CHIP_SHOWN, {
      clipPath: (i) => hid[i].clipPath,
      translate: (i) => hid[i].translate,
      duration: DUR.base, ease: EASE.exit, overwrite: true, onComplete: res,
    });
    setTimeout(res, DUR.base * 1000 + 200);   // 保險：tween 被殺也不卡換頁
  }));
}

export async function initLinks() {
  const root = document.getElementById('links-content');
  if (!root) return;
  const slug = linkSlugAt();
  const page = slug ? await loadLinkPage(slug).catch(() => undefined) : null;
  if (!root.isConnected) return;   // 抓的途中換頁了
  if (page === null) { showNotFound(); return; }
  if (page) {
    const title = [page.titleEn, page.titleZh].filter(Boolean).join(' ');
    document.title = title;
    const h1 = document.querySelector('#links-page h1');
    if (h1) h1.textContent = title;
  }
  root.innerHTML = usableGroups(page?.groups).map(rowHtml).join('');
  runMarquee(root);
  if (document.fonts && document.fonts.status !== 'loaded') {
    // 字型晚到＝字寬變、溢出判錯 → ready 後重量（applyMarqueeOverflow 自帶 reset）
    document.fonts.ready.then(() => { if (root.isConnected) applyMarqueeOverflow(root, LINE_SEL, '.courses-marquee-inner'); });
  }
  bindHover(root);
  playEntrance(root);
}
