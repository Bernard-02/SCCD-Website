/**
 * 連結頁（linktree，/links；user 2026-12-04）：版型＝curriculum 直向手機那套，只留 logo、分類（＝必修／選修的左欄標籤）、卡片；
 * 桌面＝同一欄置中。樣式＝courses.css 既有 class＋links.html 的 <style>（排版、藏 header 鈕）。
 * 資料＝後台 linktree（連結）＋linktree_categories（分類），scripts/setup-linktree.cjs 建。抓不到＝空頁。
 */

import { CMS_API_BASE, fetchCmsJson } from '../../config/api.js';
import { escapeHtml as esc } from '../ui/escape-html.js';
import { navChipHidden, pickNavDir, NAV_CHIP_SHOWN } from '../ui/scroll-animate.js';
import { prefersReducedMotion } from '../ui/reduce-motion.js';
import { registerPageExit } from '../ui/page-exit.js';
import { registerPageCleanup } from '../ui/page-cleanup.js';
import { applyMarqueeOverflow, bindMarqueeReturn } from '../ui/marquee-overflow.js';
import { DUR, EASE } from '../ui/motion.js';

const FIELDS = 'titleEn,titleZh,url,category.id,category.nameEn,category.nameZh,category.sort';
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

// 一個分類一列：左欄標籤（英上中下）＋右欄卡片；沒分類＝左欄留空
function rowHtml({ cat, links }) {
  const label = cat
    ? '<div class="courses-mobile-row-label"><div class="courses-mobile-row-label-type">'
      + (cat.nameEn ? `<span class="courses-mobile-type-en">${esc(cat.nameEn)}</span>` : '')
      + (cat.nameZh ? `<span class="courses-mobile-type-zh">${esc(cat.nameZh)}</span>` : '')
      + '</div></div>'
    : '<div></div>';
  return `<div class="courses-mobile-row">${label}<div class="courses-mobile-cells">${links.map(cardHtml).join('')}</div></div>`;
}

// 分類照後台分類的排序，同分類內照連結的排序（API 已 sort=sort）；沒分類的排最後
function groupLinks(rows) {
  const groups = new Map();
  rows.filter(l => l && SAFE_URL.test(l.url || '') && (l.titleEn || l.titleZh)).forEach(l => {
    const key = l.category ? l.category.id : 'none';
    if (!groups.has(key)) groups.set(key, { cat: l.category || null, links: [] });
    groups.get(key).links.push(l);
  });
  const rank = (/** @type {any} */ g) => (g.cat ? g.cat.sort ?? 0 : Infinity);
  return [...groups.values()].sort((a, b) => rank(a) - rank(b));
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

/** @param {string} page links＝public、student-links＝學生版（各自一張後台表、各自的編輯帳號） */
export async function initLinks(page) {
  const root = document.getElementById('links-content');
  if (!root) return;
  const collection = page === 'student-links' ? 'linktree_students' : 'linktree';
  const rows = await fetchCmsJson(`${CMS_API_BASE}/${collection}?sort=sort&limit=-1&fields=${FIELDS}`).catch(() => null);
  if (!root.isConnected) return;   // 抓的途中換頁了
  root.innerHTML = groupLinks(rows || []).map(rowHtml).join('');
  runMarquee(root);
  if (document.fonts && document.fonts.status !== 'loaded') {
    // 字型晚到＝字寬變、溢出判錯 → ready 後重量（applyMarqueeOverflow 自帶 reset）
    document.fonts.ready.then(() => { if (root.isConnected) applyMarqueeOverflow(root, LINE_SEL, '.courses-marquee-inner'); });
  }
  bindHover(root);
  playEntrance(root);
}
