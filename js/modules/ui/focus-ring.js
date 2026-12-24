/**
 * 鍵盤焦點框（無障礙標章 1.4.1／2.4.7 退件，2026-12-23）：全站 :focus-visible 的外框是畫在元素自己身上的，
 * 這站到處是裁切框（clip-reveal 遮罩、捲動框、旋轉遮罩）＝外框整圈或半圈被裁掉、鍵盤使用者找不到焦點。
 * 這裡另外放一個 fixed 的框、壓在全站最上面跟著焦點元素走＝誰都裁不到；黑白兩圈＝任何底色都看得到。
 * 只在樣式表決定「這個元素現在該畫外框」時出現（算出來的 outline-style 不是 none）→ 滑鼠／觸控、
 * 程式移焦點到 main／dialog、文字框非 Tab 進來，這些原本不畫的照樣不畫。
 */
const GAP = 2;   // 框內緣到元素的距離＝全站 outline-offset

export function initFocusRing() {
  const ring = document.createElement('div');
  ring.id = 'focus-ring';
  ring.setAttribute('aria-hidden', 'true');
  document.body.appendChild(ring);

  /** @type {HTMLElement | null} */
  let el = null;
  let raf = 0;
  let last = '';
  const hide = () => { el = null; last = ''; ring.style.display = 'none'; };
  // ponytail: 有鍵盤焦點的期間每幀量一次位置（元素可能在跑進場、跟著清單捲）；沒有鍵盤焦點＝不排 rAF
  const place = () => {
    raf = 0;
    // 外框每幀重問：同一個元素可能中途變成不該畫的（library 色卡按下去變成內容卡）
    if (!el || !el.isConnected || document.activeElement !== el || getComputedStyle(el).outlineStyle === 'none') { hide(); return; }
    const r = el.getBoundingClientRect();
    const w = innerWidth, h = innerHeight;
    // 夾在視窗內：貼邊的元素框會跑出畫面
    const x1 = Math.max(0, r.left - GAP), y1 = Math.max(0, r.top - GAP);
    const x2 = Math.min(w, r.right + GAP), y2 = Math.min(h, r.bottom + GAP);
    const key = `${x1},${y1},${x2},${y2}`;
    if (key !== last) {
      last = key;
      if (x2 - x1 < 1 || y2 - y1 < 1) ring.style.display = 'none';
      else ring.style.cssText = `display:block;left:${x1}px;top:${y1}px;width:${x2 - x1}px;height:${y2 - y1}px`;
    }
    raf = requestAnimationFrame(place);
  };
  document.addEventListener('focusin', (e) => {
    const t = /** @type {HTMLElement} */ (e.target);
    if (!t || !t.matches || !t.matches(':focus-visible') || getComputedStyle(t).outlineStyle === 'none') { hide(); return; }
    el = t;
    if (!raf) raf = requestAnimationFrame(place);
  });
  document.addEventListener('focusout', hide);
  // 滑鼠／觸控一按＝收（焦點可能還留在原元素上，但使用者已經不在用鍵盤）
  document.addEventListener('pointerdown', hide, { capture: true, passive: true });
}
