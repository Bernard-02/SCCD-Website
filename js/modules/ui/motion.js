/**
 * 動畫 token 單一來源（GSAP 端）。2026-06-04 統一。
 *
 * duration 數值定義在 css/variables.css 的 --dur-*；這裡用 getComputedStyle 讀進來，
 * 所以改 variables.css 一處，CSS transition 與 GSAP tween 同步生效（真正單一來源）。
 * ⚠️ 改 variables.css 後要 `npm run build:css`，否則首頁讀不到新值（會落到 fallback）。
 *
 * ease 因 GSAP 的 power* 與 CSS 的 cubic-bezier 是兩套數學無法互轉，於此另定義；
 * 命名按「進場 / 退場 / 雙向」意圖切分。
 *
 * 用法：
 *   import { DUR, EASE } from '../ui/motion.js';
 *   gsap.to(el, { yPercent: 0, duration: DUR.reveal, ease: EASE.enter });
 */

const rootStyle = getComputedStyle(document.documentElement);

// 讀 CSS 變數的秒數（"0.3s" → 0.3）；讀不到時 fallback = variables.css 同值，保證 robust
function durFromCss(varName, fallback) {
  const n = parseFloat(rootStyle.getPropertyValue(varName));
  return Number.isFinite(n) ? n : fallback;
}

export const DUR = {
  micro:  durFromCss('--dur-micro', 0.2),   // hover 透明度 / 小淡出
  fast:   durFromCss('--dur-fast', 0.3),    // chevron / overlay / hover transform
  base:   durFromCss('--dur-base', 0.4),    // mode fade / 退場淡出
  medium: durFromCss('--dur-medium', 0.5),  // 手風琴展收 / slide-in / clip 收展
  slow:   durFromCss('--dur-slow', 0.6),    // logo size / lightbox bar / 大型 layout
  reveal: durFromCss('--dur-reveal', 1.0),  // 招牌 clip-reveal 進場 + 大型 fly-in / idle standby（原 reveal 0.9 + dramatic 1.1 合併 1.0s）
};

// 大小不一的東西（色卡／區塊／展開的內容）進場＝全站同一個速度＝hero 大圖的速度（user 2026-12-12「以這個 1s 跟大小去計算速度」）：
//   hero 圖在 1440×900 是 1256×707、四向隨機滑入、一律 DUR.reveal → 上下 707px/秒、左右 1256px/秒（它本來就是兩個速度）。
//   時長＝要走的距離 ÷ 速度，夾在 MIN～MAX：MIN＝小東西不要一閃就到；MAX＝DUR.reveal＝比 hero 圖大的也不比它久。
//   距離只算看得到的範圍（超出視窗／框的部分 caller 先扣掉，不陪它跑）。
//   依序進場＝下一個在前一個跑到 CHAIN（power3.out 跑 40%＝到位約八成）時起跑，不等收尾。曲線 EASE.enter。
//   user 同日選「同一個速度推到全站」：進場一律走這條（標題／文字列／chip 這類小東西幾乎都落在 MIN；清單列一定矮＝直接寫 MOTION.MIN）。
//   DUR.* 留給退場、hover、位移、換張。CSS 用不到（要先知道距離）＝數字只放這裡。
//   同日較早兩版都撤了：純固定速度 500px/秒、沒上限（比 hero 慢三到六成＝大的拖很久）、(距離÷500)^0.5 夾 0.5～1.5（色卡 1.2～1.4s「沒有 hero 利落」）
//   MIN 0.6＝user 同日在 curriculum 看過 0.5（嫌快）、0.7 之後定的，「以這個速度去調整全局」
//   SPEED_X 原本照 hero 是 1256（比上下快 1.78 倍）；user 同日「左右的速度是不是不一樣？感覺可以慢一點」→ 拉成跟上下一樣。
//   兩個數字都留著＝之後要再分開調只改這裡（hero 大圖左右進照算會超過 MAX、被夾在 1s＝沒變）
export const MOTION = Object.freeze({ SPEED_Y: 707, SPEED_X: 707, MIN: 0.6, MAX: DUR.reveal, CHAIN: 0.4 });
/**
 * @param {number} px 要走的距離（看得到的部分）
 * @param {boolean} [horizontal] 左右向進場（走寬）；預設上下（走高）
 */
export const durFor = (px, horizontal) => Math.min(MOTION.MAX, Math.max(MOTION.MIN, px / (horizontal ? MOTION.SPEED_X : MOTION.SPEED_Y)));
/**
 * 元素這次進場的時長：藏在左右（xPercent≠0）＝走自己的寬、上下＝走自己的高。
 * @param {Element} el
 * @param {{ xPercent?: number }} [from] 藏起那一態；沒給＝讀元素當下的 xPercent（要在藏好之後叫）
 */
export const revealDur = (el, from) => {
  const horiz = !!(from ? from.xPercent : gsap.getProperty(el, 'xPercent'));
  const box = /** @type {HTMLElement} */ (el);
  return durFor(horiz ? box.offsetWidth : box.offsetHeight, horiz);
};

export const EASE = {
  enter:     'power3.out',   // 進場 / reveal（大、招牌）
  enterSoft: 'power2.out',   // 小進場 / 卡片位移 / hover-in
  exit:      'power3.in',    // 退場 / hide（大）
  exitSoft:  'power2.in',    // 退場 / hide（小）
  move:      'power2.inOut', // 雙向 layout（寬高 / size / marginLeft）
  sway:      'sine.inOut',   // atlas 永久擺動
  wipe:      'wipe',         // nav chip / clip 擦除 / 回彈：慢起步、快衝、長收尾（＝CSS --ease-wipe；CustomEase 註冊在 helpers.js）
};
