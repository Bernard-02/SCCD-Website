// ====================================
// 工具函數模塊
// ====================================

// ====================================
// 輔助函數：顏色和圖標
// ====================================

// 獲取禁用顏色（統一使用黑色25%不透明度）
function getDisabledColor() {
  return 'rgba(0, 0, 0, 0.25)'; // 黑色25%不透明度
}

// 獲取圖標後綴（根據模式決定黑色或白色版本）
function getIconSuffix(useTargetMode = false) {
  const currentMode = useTargetMode && typeof targetMode !== 'undefined' ? targetMode : mode;

  if (currentMode === "Wireframe") {
    const isWhiteIcon = wireframeStrokeColor && _p5.red(wireframeStrokeColor) > 128;
    return isWhiteIcon ? "_Inverse" : "";
  }
  return currentMode === "Inverse" ? "_Inverse" : "";
}

// /create panel icon 路徑：對應 generate-app 舊命名 → /website-icons/ 新檔。
// website-icons 都是單色黑版，沒有 _Inverse 變體；inverse mode 與 wireframe-needs-white 的白色化
// 在 css/components/create.css 用 filter: invert(1) 處理（class .white-icons 切換）。
// 2026-05-20 全部對應完成，/generate-app/Panel Icon/ 資料夾已刪。
const _PANEL_ICON_MAP = {
  // mode 鈕用 /create 專用檔：48px 的線粗統一 4.4px（user 2026-10-27）；header 的 mode 鈕（32px）仍用 mode_1～3
  Standard: 'mode_1_create',
  Inverse_White: 'mode_2_create',
  Standard_Wireframe: 'mode_3_create',
  Inverse_Wireframe: 'mode_3_create',
  Play: 'play_create',
  Play_Inverse: 'play_create',
  Pause: 'pause_create',
  Pause_Inverse: 'pause_create',
  Rotate: 'play_pause_create',
  Rotate_Inverse: 'play_pause_create',
  Custom: 'custom',
  Custom_Inverse: 'custom',
  Random: 'shuffle',
  Random_Inverse: 'shuffle',
  Reset: 'reset',
  Reset_Inverse: 'reset',
  Download: 'download_create',
  Download_Inverse: 'download_create',
  Generate: 'generate',
  Generate_Inverse: 'generate',
  Gift: 'Gift',
  Gift_Inverse: 'Gift',
};
function panelIcon(name) {
  const mapped = _PANEL_ICON_MAP[name];
  return mapped ? window.SCCDHelpers.sitePath(`website-icons/${mapped}.svg`) : '';
}

// 切換 #create-app.white-icons class：inverse mode 一律白，wireframe 看 stroke 色亮度。
// CSS 規則用 .white-icons 觸發 filter: invert(1)，把 website-icons 黑版變白版。
function updatePanelIconColorClass() {
  const el = document.getElementById('create-app');
  if (!el) return;
  const useWhite = (mode === "Inverse") ||
    (mode === "Wireframe" && wireframeStrokeColor && _p5.red(wireframeStrokeColor) > 128);
  el.classList.toggle('white-icons', !!useWhite);
}

// 檢測手機模式
function checkMobileMode() {
  // 使用 matchMedia API 與CSS媒體查詢保持同步（create.css 手機區塊同式，⚠️兩邊必須一字不差：
  // 2026-09 曾因 JS 768 / CSS 767 差 1px，iPad 直放 768 整頁空白）。
  // 直放平板（≥768，含 iPad Pro 13 直拿 1032；2026-11-11 跟全站「看方向」）也算手機：桌面版在此區間左右出血（TYPE AND ENTER 被切），手機直式流版才合身。
  // 橫向手機（矮橫向，或寬 <1024 的觸控橫向＝Duo 內螢幕橫拿；寬 >768 會誤判桌面）也算手機 → 走 handleOrientationChange 的
  // #landscape-overlay「旋轉設備」提示（螢幕鍵盤一開就沒空間，user 2026-11-11 一律擋）；同式見 create.css 矮橫向硬 gate
  isMobileMode = window.matchMedia('(max-width: 767px), (orientation: portrait) and (min-width: 768px)').matches
    || window.matchMedia('(orientation: landscape) and (max-height: 500px), (max-width: 1023px) and (min-aspect-ratio: 4/3) and (pointer: coarse)').matches;
}

// 計算Canvas尺寸
function getCanvasSize() {
  if (isMobileMode) {
    // 手機版：根據 mobile-logo-container 的可用空間，計算最佳 canvas 尺寸
    // Logo 的理想比例是 1:1.05 (寬:高)
    const LOGO_ASPECT_RATIO = 1.05; // 高度 = 寬度 × 1.05

    const logoContainer = document.querySelector('.mobile-logo-container');
    if (logoContainer) {
      const rect = logoContainer.getBoundingClientRect();
      const availableWidth = rect.width;
      // logo 容器＝扣掉輸入框／面板／底部鈕後的剩餘空間；上下各留 10%、logo 在裡面置中（user 2026-11-05）
      // → 開的東西越多剩餘越矮、logo 越小
      const availableHeight = rect.height * 0.8;

      // 根據可用空間和 logo 比例，計算最大可能的 canvas 尺寸
      // 情況1: 寬度是限制因素（容器較窄）
      const widthBasedHeight = availableWidth * LOGO_ASPECT_RATIO;

      // 情況2: 高度是限制因素（容器較矮）
      const heightBasedWidth = availableHeight / LOGO_ASPECT_RATIO;

      let canvasWidth, canvasHeight;

      if (widthBasedHeight <= availableHeight) {
        // 寬度是瓶頸，使用全部寬度
        canvasWidth = availableWidth;
        canvasHeight = widthBasedHeight;
      } else {
        // 高度是瓶頸，使用全部高度
        canvasWidth = heightBasedWidth;
        canvasHeight = availableHeight;
      }

      return {
        width: Math.floor(canvasWidth),
        height: Math.floor(canvasHeight)
      };
    }

    // 如果無法取得 container，使用預設計算
    let availableWidth = window.innerWidth - 48; // 扣除左右 padding (1.5rem * 2 = 3rem = 48px)

    return {
      width: Math.floor(availableWidth),
      height: Math.floor(availableWidth * LOGO_ASPECT_RATIO)
    };
  } else {
    // 桌面版：432x540 × deskScale，與 #desktop-canvas-container（CSS 同乘 --scale）一致
    return {
      width: Math.round(432 * deskScale),
      height: Math.round(540 * deskScale)
    };
  }
}

// 桌面整組等比縮放（user 2026-10-04「熒幕小時怎麼處理」）：構圖（s=1）＝左輸入框 540＋gap 120＋右畫布 432（寬 1092）、
// 顯示區高 540＋下方控制盒 120；s＝min(1, 可用寬/1092, 可用高/構圖高)，寫進 #create-app --scale（控制盒 token 早已全吃
// --scale；輸入框／畫布 CSS 同乘）。上限 1＝大螢幕維持原設計不放大。
// ponytail: 太小不切手機排版——create 的矮橫向手機判斷是「請旋轉裝置」覆蓋層、不是排版，桌面短視窗套它＝叫人轉手機；
//   最小桌面情境（~1280×600）s≈0.64、按鈕仍 >44px，滑鼠操作夠用
function updateDesktopScale() {
  const app = document.getElementById('create-app');
  if (!app) return;
  if (isMobileMode) {
    deskScale = 1;
    // 手機排版也整組等比（user 2026-11-11：iPad 直拿鈕超大、slider 超小）：基準構圖 390×844、contain、不縮小
    // → 手機 ≈1、直放平板 ~1.15–1.35；create.css 手機段的鈕上限／面板內距／輸入字級同乘 --scale。
    // 高取「沒開鍵盤的可視高」（mobile.js mobileKbBaseH）：Chrome 開鍵盤連 innerHeight 都縮，不然打字時比例會跳
    const H = Math.max(window.innerHeight, typeof mobileKbBaseH === 'number' ? mobileKbBaseH : 0);
    const ms = Math.max(1, Math.min(window.innerWidth / 390, H / 844));
    app.style.setProperty('--scale', ms.toFixed(3));
    return;
  }
  const W = window.innerWidth;
  let s = Math.min(1, (W - 2 * 60) / 1092);   // 左右 container padding 60
  if (createKbOpen && window.visualViewport) {
    // 鍵盤模式：控制盒＋header 暫藏，顯示區塞進鍵盤上方可視高（上下各留 24）
    s = Math.min(s, (window.visualViewport.height - 48) / 540);
  } else {
    // 可視高以 visualViewport 為準：iPad Safari 的 innerHeight／100vh 都是「工具列收起」的大視口、比實際可視區高 ~50-70
    // → 構圖算大了、bar 貼到可視區底下（user 2026-10-31 iPad Air 橫向）。create.html <main> 同步改 100dvh。雙指縮放中（scale>1）不算
    const vv = window.visualViewport;
    const H = (vv && vv.scale < 1.05) ? Math.min(window.innerHeight, vv.height) : window.innerHeight;
    // SCCD 字底（logo 中線＋字高 70/2）～bar 底（create.css --create-bar-bottom）之間塞得下顯示區 540＋控制盒 132（--rotation-box-min-height）。
    // 置中範圍（create.css）從 SCCD 中線起、比這裡多 35 → 顯示區頂至少在中線＋17.5，輸入字不會跟 SCCD 字標重疊
    const barBottom = parseFloat(getComputedStyle(app).getPropertyValue('--create-bar-bottom')) || 48;
    s = Math.min(s, (H - (window.SCCDHelpers.headerGeom().mid + 35) - barBottom) / 672);
  }
  deskScale = Math.max(0.3, s);
  app.style.setProperty('--scale', deskScale.toFixed(3));
}

// 更新旋轉圖標（根據當前狀態）
function updateRotateIcon() {
  // 防禦性檢查：確保必要的變數已定義
  if (typeof letters === 'undefined' || typeof mode === 'undefined') {
    return;
  }

  const hasText = letters.length > 0;
  const suffix = getIconSuffix(true); // 使用 targetMode

  // 確保變數有定義
  const autoRotateMode = (typeof isAutoRotateMode !== 'undefined') ? isAutoRotateMode : false;
  const isRotating = (typeof autoRotate !== 'undefined') ? autoRotate : false;

  // 桌面版：使用 Auto/Custom 模式邏輯
  let desktopIconSrc = '';
  let desktopIsPlayIcon = false;
  let desktopIsPauseIcon = false;

  if (!hasText) {
    // 沒有文字時：顯示 Rotate icon（disabled 狀態）
    desktopIconSrc = panelIcon(`Rotate${suffix}`);
  } else if (autoRotateMode) {
    // 有文字且在 Auto Rotate 模式
    if (isRotating) {
      // 正在自動旋轉：顯示 Pause icon
      desktopIconSrc = panelIcon(`Pause${suffix}`);
      desktopIsPauseIcon = true;
    } else {
      // Auto 模式但暫停：顯示 Play icon
      desktopIconSrc = panelIcon(`Play${suffix}`);
      desktopIsPlayIcon = true;
    }
  } else {
    // 有文字且在 Custom 模式：顯示 Rotate icon（disabled 狀態）
    desktopIconSrc = panelIcon(`Rotate${suffix}`);
  }

  // 手機版：使用與桌面版相同的 Auto/Custom 模式邏輯
  let mobileIconSrc = desktopIconSrc;
  let mobileIsPlayIcon = desktopIsPlayIcon;

  // 更新桌面版 icon
  if (rotateIcon) {
    // 添加或移除 play-icon／pause-icon class：換圖藏好時才切
    const rotateButton = _p5.select('.custom-button-rotate');
    swapIconSrc(rotateIcon.elt, desktopIconSrc, () => {
      if (!rotateButton) return;
      rotateButton.elt.classList.toggle('play-icon', desktopIsPlayIcon);
      rotateButton.elt.classList.toggle('pause-icon', desktopIsPauseIcon);
    });
  }

  // 更新手機版 icon（換圖同桌面 clip-reveal；光學右移／❚❚ 遮罩的 class 一樣藏好時才切）
  if (mobileRotateIcon) {
    const mobileRotateButton = _p5.select('.mobile-rotate-btn');
    swapIconSrc(mobileRotateIcon.elt, mobileIconSrc, () => {
      if (!mobileRotateButton) return;
      mobileRotateButton.elt.classList.toggle('play-icon', mobileIsPlayIcon);
      mobileRotateButton.elt.classList.toggle('pause-icon', desktopIsPauseIcon);
    });
  }
}

// 更新所有圖標根據當前模式
function updateIconsForMode() {
  const isWireframeMode = targetMode === "Wireframe";
  const suffix = getIconSuffix(true); // 使用 targetMode

  // Colormode 圖標
  const colormodeIconSrc = getModeIconSrc();

  // Custom 圖標 - 統一使用當前模式的 icon，CSS 會根據 disabled 狀態調整 opacity
  const customIconSrc = panelIcon(`Custom${suffix}`);

  // Download 圖標 - 彩蛋模式下使用 Gift icon
  const downloadIconSrc = isEasterEggActive
    ? panelIcon(`Gift${suffix}`)
    : panelIcon(`Download${suffix}`);

  // Random 和 Reset 圖標 - 統一使用當前模式的 icon
  const randomIconSrc = panelIcon(`Random${suffix}`);
  const resetIconSrc = panelIcon(`Reset${suffix}`);

  // 更新桌面版圖標
  if (customIcon) customIcon.attribute('src', customIconSrc);
  if (colormodeIcon) swapIconSrc(colormodeIcon.elt, colormodeIconSrc);
  if (randomImg) randomImg.attribute('src', randomIconSrc);
  if (resetImg) resetImg.attribute('src', resetIconSrc);
  document.querySelectorAll('.split-reset-img').forEach((img) => img.setAttribute('src', resetIconSrc));
  // 只在下載動畫未執行時更新下載按鈕icon（避免干擾動畫）
  if (saveImg && !isDownloading) saveImg.attribute('src', downloadIconSrc);

  // 更新手機版圖標
  if (mobileCustomIcon) mobileCustomIcon.attribute('src', customIconSrc);
  if (mobileRandomImg) mobileRandomImg.attribute('src', randomIconSrc);
  if (mobileResetImg) mobileResetImg.attribute('src', resetIconSrc);
  // 只在下載動畫未執行時更新下載按鈕icon（避免干擾動畫）
  if (saveImgMobile && !isDownloading) saveImgMobile.attribute('src', downloadIconSrc);

  // 更新 Rotate 圖標
  updateRotateIcon();

  // 更新 Color Wheel Play/Pause 圖標
  updateColorWheelIcon();

  // 更新手機版 Mode 按鈕圖標
  updateMobileModeIcon();

  // 同步 .white-icons class 給 CSS filter 用（取代舊 _Inverse 圖檔切換）
  updatePanelIconColorClass();

  // 更新手機版按鈕和面板的邊框顏色
  const borderColor = isWireframeMode ? getWireframeBorderColor() : null;
  const mobileElements = [
    ..._p5.selectAll('.mobile-bottom-btn'),
  ];
  updateElementsBorderColor(mobileElements, borderColor);
}

// 更新 Color Wheel Play/Pause 圖標
function updateColorWheelIcon() {
  const suffix = getIconSuffix();

  // 根據旋轉狀態選擇 Play 或 Pause icon
  let iconSrc = isColorWheelRotating
    ? panelIcon(`Pause${suffix}`)
    : panelIcon(`Play${suffix}`);

  // 更新桌面版 icon
  // 添加或移除 is-play class（Play 狀態光學右移）：換圖藏好時才切
  if (colorWheelPlayIcon && colorWheelPlayButton) {
    const isPlay = !isColorWheelRotating;
    swapIconSrc(colorWheelPlayIcon.elt, iconSrc, () => colorWheelPlayButton.elt.classList.toggle('is-play', isPlay));
  }

  // 更新手機版 Color Wheel Play icon
  const mobileColorWheelPlayIcon = _p5.select('#mobile-colorwheel-play-icon');
  if (mobileColorWheelPlayIcon) {
    // ▶／❚❚ 圖形在 viewBox 裡位置不同（create.css .mobile-colorwheel-play-btn：▶ 靠左、❚❚ 置中）→ 對齊同一格
    const isPlay = !isColorWheelRotating;
    const btn = mobileColorWheelPlayIcon.elt.closest('button');
    swapIconSrc(mobileColorWheelPlayIcon.elt, iconSrc, () => btn?.classList.toggle('is-play', isPlay));
  }
}

// icon 換圖（mode 鈕、色環 play/pause、▶❚❚；手機底列同一套）＝clip-reveal 滑出遮罩 → 換 src → 同向滑入
// （全站 clipRevealIconSwap，create-app.js 橋接；遮罩寫在 create.html；user 2026-10-21）。
// 每幀都可能被叫：dataset.target 記目標，同目標不重跑；進頁第一次直接設（不播）。
// onSwap＝藏好時一起做的事（play 光學右移 class：先切會看到舊 icon 跳一下才滑出）；連點＝前一輪被殺、只跑最新那次
function swapIconSrc(img, src, onSwap) {
  if (img.dataset.target === src) return;
  const first = !img.dataset.target;
  // 後台 icon 覆蓋表（site-assets.js）晚到＝同一顆 icon 從本地路徑換成 CDN 網址，不算換圖：直接換、不播
  // （mode3 每 ~200ms 同步黑白 icon 會撞上它＝refresh 後 icon 無故 reveal 一次，user 2026-11-05）
  const same = !first && iconKey(img.dataset.target) === iconKey(src);
  img.dataset.target = src;
  const apply = () => { img.setAttribute('src', src); if (onSwap) onSwap(); };
  if (first || same || typeof window.sccdClipRevealIconSwap !== 'function') { apply(); return; }
  window.sccdClipRevealIconSwap(img, apply);
}
// icon 的身分＝本地檔名（CDN 網址反查覆蓋表回本地路徑）
function iconKey(src) {
  const ov = window.__SCCD_ASSET_OVERRIDES || {};
  const local = Object.keys(ov).find(k => ov[k] === src);
  return (local || src).split('/').pop();
}

// 獲取模式圖標路徑（mode_1 / mode_2 / mode_3 對應三種模式；
// inverse / wireframe-需白 走 CSS filter invert 處理顏色，這裡只決定幾何）
function getModeIconSrc() {
  if (mode === "Wireframe") return panelIcon('Standard_Wireframe');
  return mode === "Inverse" ? panelIcon('Inverse_White') : panelIcon('Standard');
}

// 獲取邊框顏色（Wireframe 模式專用）
function getWireframeBorderColor() {
  if (!wireframeStrokeColor) return null;
  return `rgb(${_p5.red(wireframeStrokeColor)}, ${_p5.green(wireframeStrokeColor)}, ${_p5.blue(wireframeStrokeColor)})`;
}

// 更新元素邊框顏色（Wireframe 模式）
function updateElementsBorderColor(elements, borderColor) {
  if (borderColor) {
    elements.forEach(el => {
      if (el) {
        el.style('border-color', borderColor);
        // 某些元素還需要更新文字顏色
        if (el.hasClass('mobile-bottom-btn')) {
          el.style('color', borderColor);
        }
      }
    });
  } else {
    // 清除 inline style，讓 CSS 規則生效
    elements.forEach(el => {
      if (el) {
        el.style('border-color', '');
        el.style('color', '');
      }
    });
  }
}

// 手機輸入框一行、置中交給 CSS（.mobile-input-area flex 置中，user 2026-11-04 全 mode 一行）；
// 原本量文字高推 padding-top 在三行框內置中。保留這個入口給各 caller（換 mode／開關 custom 後）：只剩假游標重對位
function updateMobileInputBoxVerticalAlignment() {
  if (typeof updateFakeCaret === 'function') updateFakeCaret();
}
