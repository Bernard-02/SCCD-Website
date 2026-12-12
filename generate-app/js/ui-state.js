// ========================================
// UI 狀態機模組
// updateUI 主要狀態同步（模式切換、按鈕啟用、滑桿顏色、手機版 UI）/ updateSliders
// 依賴：variables.js（所有狀態變數）、utils.js（getDisabledColor, updateIconsForMode, updateRotateIcon）、
//       mobile.js（updateMobileUI, mobileElements）、color-picker.js 內的 drawColorWheel/updateBackgroundColor/event handlers
// ========================================

// 色環 clip-reveal 藏定位：四向隨機、每次重抽（±110＝過衝防遮罩邊 1px 殘線）。
// 全站唯一來源是 scroll-animate.js revealHidden（create-app.js 掛成 window.sccdRevealHidden；這裡是 classic script 不能 import）
function wheelRevealHidden() {
    if (typeof window.sccdRevealHidden === 'function') return window.sccdRevealHidden();
    return { xPercent: 0, yPercent: Math.random() < 0.5 ? 110 : -110 };
}

// mode3 不顯示色 bar 與它的 reset（user 2026-12-12）。兩個各自 clip-reveal 進出（遮罩各自的形狀、方向每次重抽：
// 色 bar 只上下＝user 指定，又長又扁、左右要橫跨整條；它的 reset 四向；時長曲線同色環的進退場）。
// 順序兩邊對稱——bar 只在 mode1／2 的畫面裡出現：
//   進 mode3＝還在 mode2 的畫面先滑出（leaveRgbSplitThen，mode 鈕點下去先跑這段）→ 滑完才切 mode，
//            三條 slider＋右邊兩顆鈕同時位移到置中；
//   離開 mode3＝切完 mode、位移讓出位置 → 才滑進來。
// 面板收著、手機版面、第一次同步＝直接切不播
// 桌面、手機各一套（面板＋色 bar 內層＋reset icon）；會動的是當下版面那一套
const rgbSplitGroup = (mobile) => {
    const group = mobile ? document.querySelector('.mobile-custom-angle-controls') : document.getElementById('custom-angle-controls');
    const parts = group ? [group.querySelector('.rgb-split-inner'), group.querySelector('.split-reset-img')] : [null];
    const open = !!group && !parts.includes(null) && (mobile ? !group.classList.contains('hidden') : group.classList.contains('show'));
    return { group, parts, open };
};
const rgbSplitHiddenAt = (i) => i === 0 ? { xPercent: 0, yPercent: Math.random() < 0.5 ? 110 : -110 } : wheelRevealHidden();
let rgbSplitLeaving = false;   // 滑出中（還沒切 mode）
let rgbSplitLeft = false;      // 已經滑出、等 mode 切過去（setRgbSplitShown 接手時不再播一次）

// mode 鈕在 mode2 點下去（桌面 sketch.js、手機 mobile.js cycleModeButton）：色 bar 看得到就先滑出、滑完才 call done（切到 mode3）；
// 看不到（面板沒開）就直接切
function leaveRgbSplitThen(done) {
    if (rgbSplitLeaving) return;   // 滑出中再點＝等這次切完
    const { group, parts, open } = rgbSplitGroup(isMobileMode);
    if (!open || group.classList.contains('no-split') || typeof gsap === 'undefined') { done(); return; }
    rgbSplitLeaving = true;
    gsap.killTweensOf(parts);
    parts.forEach((el, i) => gsap.to(el, { ...rgbSplitHiddenAt(i), duration: 0.2, ease: 'power2.in' }));
    gsap.delayedCall(0.2, () => { rgbSplitLeaving = false; rgbSplitLeft = true; done(); });
}

let rgbSplitSeq = 0;
let rgbSplitShown;   // undefined＝還沒同步過（第一次不播）
function setRgbSplitShown(show) {
    if (rgbSplitShown === show) return;
    const first = rgbSplitShown === undefined;
    rgbSplitShown = show;
    const seq = ++rgbSplitSeq;
    const left = rgbSplitLeft;
    rgbSplitLeft = false;
    const hasGsap = typeof gsap !== 'undefined';
    // 沒在用的那套版面直接同步（視窗拉寬縮窄換版面時狀態是對的）
    const idle = rgbSplitGroup(!isMobileMode);
    if (idle.group) idle.group.classList.toggle('no-split', !show);
    if (hasGsap && !idle.parts.includes(null)) gsap.set(idle.parts, { xPercent: 0, yPercent: 0 });
    const { group, parts, open } = rgbSplitGroup(isMobileMode);
    if (!group || parts.includes(null)) return;
    // 位移：桌面＝量高度差自己補間（下面 relayout）；手機＝那一列的高用 CSS 過渡收放（create.css），slider 跟著走
    const movers = isMobileMode ? [] : [...group.querySelectorAll('.slider-container, .icon-pair')];
    if (hasGsap) gsap.killTweensOf([...parts, ...movers]);
    if (first || !open || !hasGsap) {
        group.classList.toggle('no-split', !show);
        if (hasGsap) { gsap.set(parts, { xPercent: 0, yPercent: 0 }); gsap.set(movers, { clearProps: 'transform' }); }
        return;
    }
    const cssDur = (name, fallback) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || fallback;
    const moveDur = isMobileMode ? cssDur('--dur-fast', 0.3) : cssDur('--dur-base', 0.4);
    const topInBox = (el) => { let y = 0; for (let n = el; n && n.id !== 'rotation-box'; n = n.offsetParent) y += n.offsetTop; return y; };
    const relayout = () => {
        // 量「換排版前（含還沒跑完的位移）→ 換排版後」各自在控制盒裡的高度差，從舊位置滑到新位置
        const before = movers.map(el => topInBox(el) + (gsap.getProperty(el, 'y') || 0));
        group.classList.toggle('no-split', !show);
        movers.forEach((el, i) => gsap.fromTo(el, { y: before[i] - topInBox(el) },
            { y: 0, duration: moveDur, ease: 'power2.inOut', clearProps: 'transform' }));
    };
    if (!show) {
        if (left) { relayout(); return; }   // 正常路徑：切 mode 前已經滑出
        // 不是從 mode 鈕切進 mode3（沒先滑出）：補播一次再位移
        parts.forEach((el, i) => gsap.to(el, { ...rgbSplitHiddenAt(i), duration: 0.2, ease: 'power2.in' }));
        gsap.delayedCall(0.2, () => { if (seq === rgbSplitSeq) relayout(); });   // delayedCall 不吃 killTweensOf → 序號作廢
        return;
    }
    // 滑出到一半就切回來（排版還沒換）＝從當下位置滑回去；已經藏好的＝重抽方向、等位移讓出位置再進
    const wasGone = group.classList.contains('no-split');
    if (wasGone) { parts.forEach((el, i) => gsap.set(el, rgbSplitHiddenAt(i))); relayout(); }
    parts.forEach(el => gsap.to(el, { xPercent: 0, yPercent: 0, duration: 0.4, ease: 'power2.out', delay: wasGone ? moveDur : 0 }));
}

// RGB 字數分配 bar（桌面、手機各一條）：段長＝各色字數（flex-grow），三色都有字（≥3 字）才可調；不到 3 字＝灰、段長照比例。
// 桌面：面板收合中不換外觀（同 slider：按 play 收起時不要瞬間變灰）；手機：能不能調同手機 slider 的條件
function updateRgbSplit(controlsEnabled) {
    const n = letters.length;
    setRgbSplitShown(targetMode !== 'Wireframe');
    const counts = n >= 3 ? splitCounts(n) : rgbRatio;
    document.querySelectorAll('.rgb-split').forEach((bar) => {
        const panel = bar.closest('.mobile-custom-angle-controls');
        const usable = panel ? (n > 0 && !autoRotate && !isEasterEggActive) : controlsEnabled;
        const reset = (panel || document).querySelector('.split-reset');
        if (reset) reset.disabled = !(usable && n >= 3);
        if (!panel && !usable) return;
        bar.querySelectorAll('.rgb-seg').forEach((seg, i) => { seg.style.flexGrow = counts[i]; });
        bar.classList.toggle('enabled', usable && n >= 3);
    });
}

// --- 完全參照 ref.js:278-346 重寫 updateUI ---
function updateUI() {
    const hasText = letters.length > 0;
    const isStandardTarget = (targetMode === "Standard");
    const isInverseTarget = (targetMode === "Inverse");
    const isInverseMode = mode === "Inverse";
    const activeColor = isInverseMode ? "white" : "black";
    const activeBorder = isInverseMode ? "2px solid white" : "2px solid black";
    const body = _p5.select('#create-app');

    // 更新 disabledColor 根據當前模式
    disabledColor = getDisabledColor();

    // 更新 Body Class（使用 targetMode 而不是 mode，確保立即更新）
    const isWireframeMode = (targetMode === "Wireframe");

    if (isWireframeMode) {
        body.removeClass('standard-mode');
        body.removeClass('inverse-mode');
        body.addClass('wireframe-mode');
        // Lazy init wireframeColor：colormode-btn 從 Standard/Inverse 切到 Wireframe 時，若用戶此 session
        // 沒進過 Wireframe（setup _initMode 不是 Wireframe），wireframeColor 還是 undefined → 下面
        // `if (wireframeColor)` 會 skip → 背景卡白色，要等下一個 draw() frame 的 transition
        // block (sketch.js:1083) 才補上。同步從 site colorHue 算一份避免 1+ paint frame 的白底閃爍
        if (!wireframeColor && typeof window.sccdGetColorHue === 'function' && typeof _p5 !== 'undefined' && _p5) {
            const _hue = window.sccdGetColorHue();
            _p5.colorMode(_p5.HSB, 360, 100, 100);
            wireframeColor = _p5.color(_hue, 80, 100);
            _p5.colorMode(_p5.RGB, 255);
            wireframeStrokeColor = getContrastColor(wireframeColor);
            currentStrokeColor = wireframeStrokeColor;
            targetStrokeColor = wireframeStrokeColor;
        }
        if (wireframeColor) {
            updateBackgroundColor(wireframeColor);
        }

        // 淡入 color picker box（容器展開動畫 + 淡入）
        if (colorPickerBox) {
            // updateUI 每次呼叫都會跑到這裡 → 只有「剛進 mode3」才播色環 reveal，否則每打一字重播一次
            const entering = colorPickerBox.elt.dataset.open !== '1';
            colorPickerBox.elt.dataset.open = '1';
            // 膠囊由 #colormode-box 自己長寬（CSS .wireframe-mode width transition）；本盒＝疊在膠囊右半的透明遮罩，
            // 直接顯示即可（user 2026-10-01：不再自己 max-width 展開＋淡入）
            colorPickerBox.style('display', 'flex');

            // 建 wheel canvas + 啟動進場。#colorpicker-container absolute 固定 72（CSS）→ canvas 可即建。
            // mobile：維持等 300ms（mobile bar 寬要等 layout 才量得到）。
            const buildAndRevealColorWheel = () => {
                // 立即創建 canvas（不等 draw() 執行）
                if (!colorPickerCanvas) {
                    // 根據設備選擇正確的 container
                    // 桌面 canvas 建在 reveal 位移層（跟著 clip-reveal 動；層＝container 同尺寸）
                    let containerId = isMobileMode ? 'mobile-colorpicker-container' : 'colorpicker-reveal';
                    let container = _p5.select('#' + containerId);
                    if (container) {
                        let containerWidth = container.elt.clientWidth;
                        let containerHeight = container.elt.clientHeight;

                        let canvasWidth, canvasHeight;

                        if (isMobileMode) {
                            // 手機版：使用實際容器尺寸（橫向長條）
                            canvasWidth = containerWidth;
                            canvasHeight = containerHeight;
                        } else {
                            // 桌面版：canvas 撐滿 container（container 已固定 72×72，clientWidth 恆 72）
                            let containerSize = Math.min(containerWidth, containerHeight);
                            canvasWidth = containerSize;
                            canvasHeight = containerSize;
                        }

                        if (canvasWidth > 0 && canvasHeight > 0) {
                            colorPickerCanvas = _p5.createGraphics(canvasWidth, canvasHeight);
                            colorPickerCanvas.parent(containerId);
                            colorPickerCanvas.elt.style.display = 'block';
                            colorPickerCanvas.elt.style.margin = 'auto';

                            colorPickerIndicatorX = 0.5;
                            colorPickerIndicatorY = 0.25;

                            // 綁定鼠標事件
                            colorPickerCanvas.elt.addEventListener('mousedown', handleColorPickerMouseDown);
                            colorPickerCanvas.elt.addEventListener('mousemove', handleColorPickerMouseMove);
                            colorPickerCanvas.elt.addEventListener('mouseup', handleColorPickerMouseUp);

                            // 添加 touch 事件支持（手機端）
                            colorPickerCanvas.elt.addEventListener('touchstart', handleColorPickerTouchStart);
                            colorPickerCanvas.elt.addEventListener('touchmove', handleColorPickerTouchMove);
                            colorPickerCanvas.elt.addEventListener('touchend', handleColorPickerMouseUp);
                            colorPickerCanvas.elt.addEventListener('touchcancel', handleColorPickerMouseUp);

                            // 全局事件，確保在 canvas 外也能繼續拖曳和停止
                            document.addEventListener('mousemove', handleColorPickerMouseMove);
                            document.addEventListener('mouseup', handleColorPickerMouseUp);
                            document.addEventListener('touchend', handleColorPickerMouseUp);

                            // 立即繪製色環
                            drawColorWheel();
                        }
                    }
                }

                // 允許創建 canvas 的標記（防止 draw() 重複創建）
                colorPickerReady = true;

                // 桌面（user 2026-10-01，比照 mode3 鉛筆）：mode 鈕膠囊先長完（dur-medium），
                //   色環＋play 才在原位四向隨機 clip-reveal 滑入（user 2026-11-21 全站四向，原本只上下）。遮罩＝色環自己的圓
                //   （container 圓角＋overflow clip 兩軸都裁，不被膠囊直邊切；clip 只在動畫期間掛，常駐會裁 play 鈕 focus 外框）
                //   mode3 進頁（control bar 進場還沒跑完）＝不另播、跟膠囊同一 unit 進（user 2026-10-21）
                if (colorPickerContainer && entering && controlBarRevealed && typeof gsap !== 'undefined') {
                    const growDur = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dur-medium')) || 0.5;
                    const wheel = colorPickerContainer.elt;
                    wheel.style.overflow = 'clip';
                    // ±110% 非 ±offsetHeight：offsetHeight 取整，--scale<1 時色環真高是小數（72×0.85＝61.2）→
                    // 差 0.2px＝遮罩邊先露一條色環（user 2026-10-26 小螢幕「先露出一點 wheel 頂部」）
                    gsap.fromTo(document.getElementById('colorpicker-reveal'), wheelRevealHidden(),
                        { xPercent: 0, yPercent: 0, duration: 0.4, ease: 'power2.out', delay: growDur, overwrite: true,
                          onComplete: () => { wheel.style.overflow = ''; } });
                }
            };
            if (isMobileMode) {
                setTimeout(buildAndRevealColorWheel, 300);
            } else {
                buildAndRevealColorWheel();
            }
        }
    } else {
        // 剛離開 mode3：play 鈕照 mode3 的樣子跟色環一起滑出——class 一拿掉 CSS 就把 icon 換成新 mode 的黑／白、
        // 鈕淡出（user 2026-10-26「離開時 icon 變黑」）→ 先凍住反色與不透明度，色環藏好再清（下方 setTimeout）
        if (colorPickerBox && colorPickerBox.elt.dataset.open === '1' && colorWheelPlayIcon && colorWheelPlayButton) {
            colorWheelPlayIcon.elt.style.filter = getComputedStyle(colorWheelPlayIcon.elt).filter;
            colorWheelPlayButton.elt.style.opacity = '1';
        }
        body.removeClass('wireframe-mode');
        if (isInverseTarget) {
            body.removeClass('standard-mode');
            body.addClass('inverse-mode');
        } else {
            body.removeClass('inverse-mode');
            body.addClass('standard-mode');
        }
        // 平滑收起 color picker box（收起動畫）
        if (colorPickerBox) {
            // 色環先四向隨機滑出（play 鈕跟著；每次重抽），膠囊收合由 CSS delay dur-micro 接在後面。只在「剛離開 mode3」跑一次
            if (colorPickerContainer && colorPickerBox.elt.dataset.open === '1' && typeof gsap !== 'undefined') {
                colorPickerContainer.elt.style.overflow = 'clip'; // 遮罩＝色環自己的圓（同進場）
                gsap.to(document.getElementById('colorpicker-reveal'), { ...wheelRevealHidden(), duration: 0.2, ease: 'power2.in', overwrite: true });
            }
            colorPickerBox.elt.dataset.open = '0';

            colorPickerBox.removeClass('show'); // 移除 show class

            // 色環滑出完（200ms）再隱藏；期間又切回 mode3＝別藏
            setTimeout(() => {
                if (colorWheelPlayIcon) colorWheelPlayIcon.elt.style.removeProperty('filter');
                if (colorWheelPlayButton) colorWheelPlayButton.elt.style.removeProperty('opacity');
                if (colorPickerBox.elt.dataset.open === '1') return;
                colorPickerBox.style('display', 'none');

                // 重置標記
                colorPickerReady = false;
            }, 200); // 與 CSS transition 時間一致
        }
    }

    // 更新所有圖標根據當前模式
    updateIconsForMode();

    // 更新輸入框顏色
    // Standard/Inverse：fg 不連續變，inline 設固定黑/白即可
    // Wireframe：**不要 inline 設色**——交給 CSS #input-box{color:inherit} → body.mode-color
    //   { color: var(--theme-fg) } 自動跟 hue（方向 C 2026-05-27）。inline 會卡住色環 drag：
    //   drag 只更新 --theme-fg 不重跑 updateUI，殘留 inline 舊色蓋掉新 --theme-fg → 文字色不跟（user 2026-06-08 回報）
    //   切進 Wireframe 必須 removeProperty 清掉前一模式殘留的 inline 黑/白，否則同樣卡住
    if (isWireframeMode) {
        inputBox.elt.style.removeProperty("color");
        if (inputBoxMobile) inputBoxMobile.elt.style.removeProperty("color");
    } else {
        inputBox.style("color", activeColor);
        if (inputBoxMobile) inputBoxMobile.style("color", activeColor);
    }

    if (isEasterEggActive) {
        // --- 彩蛋模式 UI ---
        // 隱藏整個 rotation-box
        _p5.select('#rotation-box').style('display', 'none');

        colormodeButton.style('display', 'flex');
        saveButton.style('display', 'flex');

        // Colormode 按鈕在彩蛋模式下仍然可用
        colormodeButton.style('cursor', 'var(--cursor-pointer)');

        // 修復：設定正確的圖片元素
        saveButton.style('cursor', 'var(--cursor-pointer)');
        saveButton.elt.disabled = false;

    } else {
        // --- 正常模式 UI ---
        // 桌面版：顯示整個 rotation-box
        let rotationBox = _p5.select('#rotation-box');
        if (rotationBox) {
            rotationBox.style('display', 'flex');

            // 更新 rotation-box 的 disabled 狀態
            if (hasText) {
                rotationBox.removeClass('disabled');
            } else {
                rotationBox.addClass('disabled');
            }
        }

        // 更新 save-box 的 disabled 狀態
        let saveBox = _p5.select('#save-box');
        if (saveBox) {
            if (hasText) {
                saveBox.removeClass('disabled');
            } else {
                saveBox.addClass('disabled');
            }
        }

        // 桌面版按鈕（添加存在性檢查）
        if (rotateButton) rotateButton.style('display', 'flex');
        if (customButton) customButton.style('display', 'flex');

        // 更新 Auto/Custom 按鈕（添加存在性檢查）
        if (rotateButton) {
            rotateButton.elt.disabled = !hasText;
            rotateButton.style("color", !hasText ? disabledColor : isAutoRotateMode ? activeColor : disabledColor);
            rotateButton.style("cursor", !hasText ? 'var(--cursor-not-allowed)' : 'var(--cursor-pointer)');

            // 使用 class 控制 active 狀態
            if (hasText && isAutoRotateMode) {
                rotateButton.addClass('active');
            } else {
                rotateButton.removeClass('active');
            }
        }

        // 更新 Rotate 按鈕 icon（使用統一函數）
        updateRotateIcon();

        if (customButton) {
            customButton.elt.disabled = !hasText;
            customButton.style("color", !hasText ? disabledColor : !isAutoRotateMode ? activeColor : disabledColor);
            customButton.style("cursor", !hasText ? 'var(--cursor-not-allowed)' : 'var(--cursor-pointer)');

            // 使用 class 控制 active 狀態
            if (hasText && !isAutoRotateMode) {
                customButton.addClass('active');
                // 為 custom-area-wrapper 添加 custom-mode class，顯示邊框和 padding
                let customAreaWrapper = _p5.select('#custom-area-wrapper');
                if (customAreaWrapper) customAreaWrapper.addClass('custom-mode');
            } else {
                customButton.removeClass('active');
                // 移除 custom-mode class
                let customAreaWrapper = _p5.select('#custom-area-wrapper');
                if (customAreaWrapper) customAreaWrapper.removeClass('custom-mode');
            }
        }

        // 更新 Colormode 按鈕（循環切換，總是可用）
        if (colormodeButton) {
            colormodeButton.style('display', 'flex');
            colormodeButton.style('cursor', 'var(--cursor-pointer)');
        }

        // 更新 Custom 控制面板
        const customControlsEnabled = hasText && !isAutoRotateMode;
        const customControlsContainer = _p5.select('#custom-angle-controls');

        if (customControlsContainer) {
            if (customControlsEnabled) {
                // Custom 展開時：顯示 slider 和 icon 按鈕（使用平滑動畫）
                if (customButton) customButton.style('display', 'flex');
                customControlsContainer.addClass('show'); // 添加 show class 觸發動畫
                if (randomButton) randomButton.style('display', 'flex');
                if (resetButton) resetButton.style('display', 'flex');
            } else {
                // Custom 未展開時：顯示按鈕但 disabled
                if (customButton) customButton.style('display', 'flex');
                customControlsContainer.removeClass('show'); // 移除 show class 觸發收起動畫
                if (randomButton) randomButton.style('display', 'flex');
                if (resetButton) resetButton.style('display', 'flex');
            }
        }

        // 更新 Random/Reset 圖示（添加存在性檢查）
        if (randomButton) {
            randomButton.elt.disabled = !customControlsEnabled;
            randomButton.style('cursor', customControlsEnabled ? 'var(--cursor-pointer)' : 'var(--cursor-not-allowed)');
        }
        if (resetButton) {
            resetButton.elt.disabled = !customControlsEnabled;
            resetButton.style('cursor', customControlsEnabled ? 'var(--cursor-pointer)' : 'var(--cursor-not-allowed)');
        }

        // 更新滑桿（根據字母數量決定可用的 slider）
        const letterCount = letters.length;

        sliders.forEach((slider, i) => {
            // 決定這個 slider 是否應該啟用
            // i=0 (R): 需要至少 1 個字母
            // i=1 (G): 需要至少 2 個字母
            // i=2 (B): 需要至少 3 個字母
            let sliderEnabled = customControlsEnabled && letterCount > i;

            slider.elt.disabled = !sliderEnabled;
            angleLabels[i].elt.disabled = !sliderEnabled; // disabled slider 的角度數字也不能輸入（user 2026-10-01）
            // 面板收合中（按 play／刪光字）只鎖互動、不換外觀：原本一按 play 就掉進 disabled 樣式＝thumb 瞬間變黑（--lib-fg），
            // 收起過程看得到（user 2026-10-01）。下次展開 customControlsEnabled 為真時再算
            if (!customControlsEnabled) return;
            if (sliderEnabled) {
                slider.addClass('enabled');
                angleLabels[i].addClass('enabled');

                // 決定 slider 和 label 的顏色
                if (mode === "Wireframe") {
                    // Wireframe 模式：不需要手動設定顏色，CSS 會自動使用 --wireframe-border
                    // 移除 inline style，讓 CSS 規則生效
                    slider.elt.style.removeProperty("--track-color");
                    slider.elt.style.removeProperty("--thumb-color");
                    angleLabels[i].elt.style.removeProperty("color");
                } else {
                    // Standard/Inverse 模式：使用 RGB 三種顏色
                    let sliderColor = `rgb(${colors[i].join(',')})`;
                    slider.elt.style.setProperty("--track-color", sliderColor);
                    slider.elt.style.setProperty("--thumb-color", sliderColor);
                    angleLabels[i].style("color", sliderColor);
                }
            } else {
                slider.removeClass('enabled');
                angleLabels[i].removeClass('enabled');

                if (mode === "Wireframe") {
                    // Wireframe 模式：移除 inline style，讓 CSS 規則生效
                    slider.elt.style.removeProperty("--track-color");
                    slider.elt.style.removeProperty("--thumb-color");
                    angleLabels[i].elt.style.removeProperty("color");
                } else {
                    // 其他模式：設為預設 disabled 顏色
                    angleLabels[i].style("color", disabledColor);
                }
            }
        });

        updateRgbSplit(customControlsEnabled);

        // 更新滑桿數值標籤，並加上正號（使用陣列迴圈）
        // 如果正在 ease，顯示目標角度（正規化後的）；否則顯示當前角度
        const vals = [0, 1, 2].map(i =>
          Math.round(isEasingCustomRotation ? normalizeAngle(targetRotationOffsets[i]) : rotationOffsets[i])
        );

        // 只在角度 label 沒有焦點時才更新它的值（避免干擾用戶編輯）
        const activeElement = document.activeElement;
        angleLabels.forEach((label, i) => {
          if (label && activeElement !== label.elt) {
            label.value((vals[i] > 0 ? "+" : "") + vals[i]);
          }
        });

        // 更新手機版 Custom 調整區的 slider 和 label
        if (isMobileMode && mobileElements.customAngleControls) {
            mobileSliders.forEach((slider, i) => {
                if (slider && mobileAngleLabels[i]) {
                    let sliderEnabled = customControlsEnabled && letterCount > i;
                    slider.elt.disabled = !sliderEnabled;
                    mobileAngleLabels[i].elt.disabled = !sliderEnabled;

                    if (sliderEnabled) {
                        slider.addClass('enabled');
                        mobileAngleLabels[i].addClass('enabled');

                        // 決定 slider 和 label 的顏色
                        if (mode === "Wireframe") {
                            slider.elt.style.removeProperty("--track-color");
                            slider.elt.style.removeProperty("--thumb-color");
                            mobileAngleLabels[i].elt.style.removeProperty("color");
                        } else {
                            let sliderColor = `rgb(${colors[i].join(',')})`;
                            slider.elt.style.setProperty("--track-color", sliderColor);
                            slider.elt.style.setProperty("--thumb-color", sliderColor);
                            mobileAngleLabels[i].style("color", sliderColor);
                        }
                    } else {
                        slider.removeClass('enabled');
                        mobileAngleLabels[i].removeClass('enabled');

                        if (mode === "Wireframe") {
                            slider.elt.style.removeProperty("--track-color");
                            slider.elt.style.removeProperty("--thumb-color");
                            mobileAngleLabels[i].elt.style.removeProperty("color");
                        } else {
                            mobileAngleLabels[i].style("color", disabledColor);
                        }
                    }
                }
            });

            // 更新手機版 label 數值（使用陣列迴圈）
            mobileAngleLabels.forEach((label, i) => {
                if (label && activeElement !== label.elt) {
                    label.value((vals[i] > 0 ? "+" : "") + vals[i]);
                }
            });
        }

        // 更新 Save 按鈕（添加存在性檢查）
        if (saveButton) {
            saveButton.style('display', 'flex');
            // 彩蛋模式下也要啟用下載按鈕
            const canSave = hasText || isEasterEggActive;
            saveButton.elt.disabled = !canSave;
            saveButton.style('cursor', canSave ? 'var(--cursor-pointer)' : 'var(--cursor-not-allowed)');
        }
    }

    // 更新手機版 Save 按鈕
    if (saveButtonMobile && saveImgMobile) {
        // 彩蛋模式下也要啟用下載按鈕
        const canSave = hasText || isEasterEggActive;
        saveButtonMobile.elt.disabled = !canSave;
        saveButtonMobile.style('cursor', canSave ? 'var(--cursor-pointer)' : 'var(--cursor-not-allowed)');
    }

    // 手機版：更新UI（使用全域變數，不需要重新 select）
    let mobileCustomAngleControls = _p5.select('.mobile-custom-angle-controls');

    if (mobileStandardButton && mobileInverseButton) {
        mobileStandardButton.elt.disabled = isStandardTarget;
        mobileStandardButton.style("color", isStandardTarget ? activeColor : disabledColor);
        mobileStandardButton.style("cursor", isStandardTarget ? 'var(--cursor-default)' : 'var(--cursor-pointer)');

        mobileInverseButton.elt.disabled = isInverseTarget;
        mobileInverseButton.style("color", isInverseTarget ? activeColor : disabledColor);
        mobileInverseButton.style("cursor", isInverseTarget ? 'var(--cursor-default)' : 'var(--cursor-pointer)');
    }

    if (mobileRotateButton && mobileCustomButton) {
        mobileRotateButton.elt.disabled = !hasText;
        mobileRotateButton.style("color", !hasText ? disabledColor : isAutoRotateMode ? activeColor : disabledColor);
        mobileRotateButton.style("cursor", !hasText ? 'var(--cursor-not-allowed)' : 'var(--cursor-pointer)');

        // 更新手機版 Rotate 按鈕 icon（使用統一函數）
        updateRotateIcon();

        if (hasText && isAutoRotateMode) {
            mobileRotateButton.addClass('active');
        } else {
            mobileRotateButton.removeClass('active');
        }

        mobileCustomButton.elt.disabled = !hasText;
        mobileCustomButton.style("color", !hasText ? disabledColor : !isAutoRotateMode ? activeColor : disabledColor);
        mobileCustomButton.style("cursor", !hasText ? 'var(--cursor-not-allowed)' : 'var(--cursor-pointer)');
        if (hasText && !isAutoRotateMode) {
            mobileCustomButton.addClass('active');
            // 為手機版 rotation-box 添加 custom-mode class，顯示整體邊框
            if (mobileRotationBox) mobileRotationBox.addClass('custom-mode');
        } else {
            mobileCustomButton.removeClass('active');
            // 移除 custom-mode class
            if (mobileRotationBox) mobileRotationBox.removeClass('custom-mode');
        }
    }

    // 更新手機版 Custom 控制面板
    const customControlsEnabled = hasText && !isAutoRotateMode;

    // 手機版：當 Custom 展開時，隱藏 Custom 按鈕
    if (mobileCustomButton) {
        if (customControlsEnabled) {
            mobileCustomButton.style('display', 'none');
        } else {
            mobileCustomButton.style('display', 'flex');
        }
    }

    // 移除自動顯示/隱藏邏輯，改為只通過按鈕控制
    // 但當切換到 Auto 模式或沒有文字時，仍需要隱藏調整區
    if (mobileCustomAngleControls && (isAutoRotateMode || !hasText)) {
        mobileCustomAngleControls.addClass('hidden');
    }

    if (mobileRandomButton && mobileResetButton && mobileRandomImg && mobileResetImg) {
        mobileRandomButton.elt.disabled = !customControlsEnabled;
        mobileResetButton.elt.disabled = !customControlsEnabled;
        mobileRandomButton.style('cursor', customControlsEnabled ? 'var(--cursor-pointer)' : 'var(--cursor-not-allowed)');
        mobileResetButton.style('cursor', customControlsEnabled ? 'var(--cursor-pointer)' : 'var(--cursor-not-allowed)');
    }

    // 更新手機版底部按鈕狀態
    if (isMobileMode && mobileElements.customBtn) {
        mobileElements.customBtn.elt.disabled = !hasText;
        if (hasText && !isAutoRotateMode) {
            mobileElements.customBtn.addClass('active');
        } else {
            mobileElements.customBtn.removeClass('active');
        }
    }

    if (isMobileMode && mobileElements.rotateBtn) {
        mobileElements.rotateBtn.elt.disabled = !hasText;
        if (hasText && isAutoRotateMode) {
            mobileElements.rotateBtn.addClass('active');
        } else {
            mobileElements.rotateBtn.removeClass('active');
        }
    }

    // 更新手機版 Custom 調整區的 Random/Reset 按鈕
    if (isMobileMode && mobileElements.mobileRandomBtn && mobileElements.mobileResetBtn) {
        mobileElements.mobileRandomBtn.elt.disabled = !customControlsEnabled;
        mobileElements.mobileResetBtn.elt.disabled = !customControlsEnabled;
    }

    // 更新手機版滑桿
    // 手機版滑桿和標籤（使用全域陣列）
    if (mobileSliders[0] && mobileSliders[1] && mobileSliders[2] && mobileAngleLabels[0] && mobileAngleLabels[1] && mobileAngleLabels[2]) {
        const letterCount = letters.length;

        mobileSliders.forEach((slider, i) => {
            // 決定這個 slider 是否應該啟用（與桌面版相同邏輯）
            // i=0 (R): 需要至少 1 個字母
            // i=1 (G): 需要至少 2 個字母
            // i=2 (B): 需要至少 3 個字母
            let sliderEnabled = customControlsEnabled && letterCount > i;

            slider.elt.disabled = !sliderEnabled;
            if (sliderEnabled) {
                slider.addClass('enabled');
                mobileAngleLabels[i].addClass('enabled');

                // 決定 slider 和 label 的顏色
                let sliderColor, labelColor;
                if (mode === "Wireframe") {
                    // Wireframe 模式：使用對比色（黑色或白色）
                    if (wireframeStrokeColor) {
                        let r = _p5.red(wireframeStrokeColor);
                        let g = _p5.green(wireframeStrokeColor);
                        let b = _p5.blue(wireframeStrokeColor);
                        sliderColor = `rgb(${r}, ${g}, ${b})`;
                        labelColor = sliderColor;
                    } else {
                        sliderColor = 'rgb(0, 0, 0)'; // 預設黑色
                        labelColor = sliderColor;
                    }
                } else {
                    // Standard/Inverse 模式：使用 RGB 三種顏色
                    sliderColor = `rgb(${colors[i].join(',')})`;
                    labelColor = sliderColor;
                }

                // 動態設定滑桿顏色
                slider.elt.style.setProperty("--track-color", sliderColor);
                slider.elt.style.setProperty("--thumb-color", sliderColor);
                mobileAngleLabels[i].style("color", labelColor);
            } else {
                slider.removeClass('enabled');
                mobileAngleLabels[i].removeClass('enabled');
                mobileAngleLabels[i].style("color", disabledColor);
            }
        });

        // 同步滑桿數值（使用陣列迴圈）
        // 如果正在 ease，顯示目標角度（正規化後的）；否則顯示當前角度
        const vals = [0, 1, 2].map(i =>
          Math.round(isEasingCustomRotation ? normalizeAngle(targetRotationOffsets[i]) : rotationOffsets[i])
        );

        // 只在角度 label 沒有焦點時才更新它的值（避免干擾用戶編輯）
        const activeElement = document.activeElement;
        mobileAngleLabels.forEach((label, i) => {
          if (label && activeElement !== label.elt) {
            label.value((vals[i] > 0 ? "+" : "") + vals[i]);
          }
        });
    }

    // 更新手機版 UI（使用 mobile.js）
    updateMobileUI();
}

function updateSliders() {
    // 當用戶手動拖動滑桿時，取消 ease 動畫並立即更新
    isEasingCustomRotation = false;
    isEasingSlider = false;

    // 使用陣列迴圈更新 R/G/B（簡化重複邏輯）
    for (let i = 0; i < 3; i++) {
      if (sliders[i]) {
        const sliderValue = sliders[i].value();
        rotationOffsets[i] = sliderValue;
        targetRotationOffsets[i] = sliderValue;
        currentSliderValues[i] = sliderValue;
        targetSliderValues[i] = sliderValue;
      }
    }
}
