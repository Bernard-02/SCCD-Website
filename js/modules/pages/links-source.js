/**
 * 連結頁內容（後台 link_pages，一列＝一頁；scripts/setup-linktree.cjs）。頁面（links.js）與 footer（footer-content.js）共用同一次請求。
 * 回傳那一列；沒有這頁（或後台關掉了）＝null；抓不到＝reject、不留快取＝下次重抓。
 */

import { CMS_API_BASE, fetchCmsJson } from '../../config/api.js';

const FIELDS = 'slug,titleEn,titleZh,groups,footer,footerNote';
/** @type {Map<string, Promise<any>>} */
const cache = new Map();

/** @param {string} slug 只會是 a-z0-9-（slugs.js linkSlugAt 驗過） */
export function loadLinkPage(slug) {
  if (!cache.has(slug)) {
    const p = fetchCmsJson(`${CMS_API_BASE}/link_pages?filter[slug][_eq]=${slug}&limit=1&fields=${FIELDS}`).then((/** @type {any} */ rows) => (rows && rows[0]) || null);
    cache.set(slug, p);
    p.catch(() => cache.delete(slug));
  }
  return /** @type {Promise<any>} */ (cache.get(slug));
}
