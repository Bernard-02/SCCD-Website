/**
 * 「即將上線」開關（user 2026-11-22）：後台「全站設定 → 即將上線 Coming Soon」每個勾選框一個區塊，勾了＝前台那一塊顯示 COMING SOON、
 * 不抓它的資料；取消勾選＝恢復。取代原本另外出一版 coming soon 上傳包的做法（正式站直接傳完整版）。
 *
 * 欄位名＝前台 key：activities／admission（route 名：hero 留著、下面內容區換掉，main-modular.js）、library_album（Library 相簿分頁）。
 * 首頁浮卡（floating-items.js）與網站導覽（legal-data-loader.js）跟著同一份。後台加欄位＝scripts/setup-coming-soon.cjs。
 *
 * 用法：先 `await loadComingSoon()` 再問 `isComingSoon(key)`。不設短逾時硬闖：後台慢的時候那一塊的內容本來也出不來，
 * 沒等到就畫＝沒勾的被當成勾了、或勾了的內容露出來。
 * 抓不到（逾時／出錯）＝用上次成功的值；連上次的都沒有＝一律當作勾了（同「後台連不上＝COMING SOON」）。失敗不記，下次再抓。
 *
 * 只在正式站生效：預覽（GitHub Pages／本機）永遠是完整版＝資料補到哪裡看得到。預覽要看勾選後的樣子＝網址加 ?comingsoon=1（同分頁有效、=0 關）。
 */
import { CMS_API_BASE, fetchCmsJson } from './api.js';
import { CLEAN_URL_HOSTS } from './slugs.js';

const LS_KEY = 'sccd:coming-soon';

let active = CLEAN_URL_HOSTS.includes(window.location.hostname);
try {
  const q = new URLSearchParams(window.location.search).get('comingsoon');
  if (q !== null) sessionStorage.setItem('sccd-comingsoon', q);
  active = active || sessionStorage.getItem('sccd-comingsoon') === '1';
} catch (e) { /* 讀不到 sessionStorage＝照網域判 */ }

let flags = null;        // null＝這台瀏覽器從沒抓到過
try { flags = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch (e) { /* 壞掉的快取當沒有 */ }
let fresh = !active;     // 這次整頁載入已經從後台拿到（後台改完硬重整即生效）
let pending = null;

export function loadComingSoon() {
  if (fresh) return Promise.resolve();
  return pending || (pending = fetchCmsJson(`${CMS_API_BASE}/coming_soon`).then(d => {
    flags = d || {};
    fresh = true;
    try { localStorage.setItem(LS_KEY, JSON.stringify(flags)); } catch (e) { /* 存不進去＝下次沒有備援 */ }
  }).catch(() => { pending = null; }));
}

// 這次載入已經有後台的答案（main-modular 用它決定要不要先等）
export const comingSoonKnown = () => fresh;

export const isComingSoon = (key) => active && (flags ? flags[key] === true : true);
