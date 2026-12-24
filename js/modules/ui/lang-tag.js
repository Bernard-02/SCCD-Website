// 英文內容自動標 lang="en"（無障礙標章 3.1.1：整頁宣告 zh-Hant，英文那一塊要自己宣告，報讀軟體才會換成英文發音）。
// 全站雙語是「英一個元素、中一個元素」，樣板上百處＋後台富文本 → 不逐處寫，進 DOM 當下統一標：
//   元素自己有英文字、而且整個元素裡只有拉丁字母與常見標點＝標。之後裡面出現別的字（選單 hover 換成中文那種）＝拿掉、往下重標。
// ⚠️ 只收「字型一定有的字」（ASCII＋Latin-1＋彎引號／破折號／…）：字型沒有的字（☻、‑、→）會退到系統字，
//   而系統字挑哪一套看 lang → 標了字寬就變（首頁 WATCH、library「Lite‑On」實測差 1px）。這類元素不標＝畫面跟沒標時完全一樣。
// 樣板裡自己寫了 lang 的不動。英中寫在同一個元素裡的短標籤（「Date 時間」）不拆、不標。
// observer 只聽插入節點與改字（動畫每幀改 style／transform 不會叫醒它）；callback 是 microtask＝跟插入同一次樣式重算、不多一輪。
const SAFE = /^[\t\n\r\u0020-\u007e\u00a0-\u00ff\u2002\u2003\u2013\u2014\u2018\u2019\u201c\u201d\u2026]*$/;
const LATIN = /[A-Za-z]{2}/;
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'NOSCRIPT']);
const XHTML = 'http://www.w3.org/1999/xhtml';
/** @type {WeakSet<Element>} 這支標的（自己寫在樣板裡的 lang 不在裡面＝不會被拿掉） */
const tagged = new WeakSet();

/** @param {Text} node */
function tagText(node) {
  if (!LATIN.test(node.data)) return;
  const p = node.parentElement;
  if (!p || SKIP.has(p.tagName) || p.namespaceURI !== XHTML) return;
  const declared = p.closest('[lang]');
  if (declared && declared !== document.documentElement) return;   // 已經在宣告過語言的元素裡
  if (!SAFE.test(p.textContent)) return;
  p.lang = 'en';
  tagged.add(p);
}

/** @param {Node} root */
function scan(root) {
  if (root.nodeType === 3) { tagText(/** @type {Text} */ (root)); return; }
  if (root.nodeType !== 1) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) tagText(/** @type {Text} */ (n));
}

// 標過的元素裡後來進了別的字＝那個標是錯的：拿掉，裡面還是純英文的子元素各自重標
/** @param {Element|null} el */
function recheck(el) {
  for (let a = el; a && a !== document.body; a = a.parentElement) {
    if (!tagged.has(a)) continue;
    if (!SAFE.test(a.textContent)) { a.removeAttribute('lang'); tagged.delete(a); scan(a); }
    return;
  }
}

export function initLangTag() {
  scan(document.body);
  new MutationObserver(records => {
    for (const r of records) {
      recheck(r.target.nodeType === 1 ? /** @type {Element} */ (r.target) : r.target.parentElement);
      if (r.type === 'characterData') tagText(/** @type {Text} */ (r.target));
      else r.addedNodes.forEach(scan);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
}
