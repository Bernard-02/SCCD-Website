// 快捷鍵定位點（導盲磚，無障礙標章 2.4.5）：全站三塊區域各一個 accesskey。
// 這份是唯一來源：定位點的 title（報讀軟體念的字，router.js ensureGuideBricks）與網站導覽頁的說明
// （legal-data-loader.js loadSitemap）都從這裡拿＝兩邊的文字一定一致（審查要求）。
// 改字、加鍵只改這裡；pages/header.html 的 U 那顆寫死同一句當 JS 還沒跑時的 fallback，要一起改。
export const ACCESS_KEYS = [
  { key: 'U', zh: '上方功能區塊，包括回首頁、網站導覽、調整顏色對比、暫停動畫、主選單', en: 'Top area: home, site map, colour contrast, pause animations and main menu' },
  { key: 'C', zh: '中央內容區塊，為本頁主要內容區', en: 'Centre area: the main content of this page' },
  { key: 'Z', zh: '下方功能區塊，包括聯絡資訊、社群連結、捐贈、規章與網站導覽', en: 'Bottom area: contact details, social links, donations, regulations and site map' },
];

// 各瀏覽器怎麼按（網站導覽頁的說明用）
export const ACCESS_KEY_HOWTO = {
  zh: '各瀏覽器的操作方式：Windows 的 Chrome、Edge 按 Alt＋快捷鍵；Firefox 按 Alt＋Shift＋快捷鍵；macOS 的 Safari、Chrome、Firefox 按 Control＋Option＋快捷鍵。',
  en: 'How to use them: in Chrome and Edge on Windows press Alt + the key; in Firefox press Alt + Shift + the key; on macOS (Safari, Chrome, Firefox) press Control + Option + the key.',
};
