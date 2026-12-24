/**
 * Activities Lightbox
 * 點擊海報或 gallery 媒體，以全螢幕 lightbox 顯示大圖/影片
 * 媒體順序：海報 → videos → images
 */

import { enterLightboxMode, exitLightboxMode, hideLightboxEntrance, playLightboxEntrance, wheelZoomFactor, bindPinchZoom, swapSides } from './lightbox-shell.js';
import { createRefBtn } from './lightbox-ref-btn.js';
import { createLightboxVideo } from './lightbox-video.js';
import { applyScreenWatermark, clearScreenWatermark, repositionScreenWatermark } from './screen-watermark.js';
import { grabHlsFrame, isSelfHostedVideo } from '../ui/video-player.js';
import { prepDualCopy, playCssMarquee } from '../ui/marquee-overflow.js';
import { bindArrowSpin } from '../ui/arrow-spin.js';
import { DUR, EASE } from '../ui/motion.js';
import { navChipHidden, navChipTween, navChipDur, pickNavDir, NAV_CHIP_SHOWN } from '../ui/scroll-animate.js';
import { prefersReducedMotion } from '../ui/reduce-motion.js';

let lightboxEl = null;
// 防 double-open（user 2026-06-22 報「打開 press lightbox 有時 header 整個消失」）：openLightbox 是 async，
// enterLightboxMode 在 await(probeImage) 之後才呼叫；press item 圖還沒載完就被快速點兩下 → openLightbox 跑兩次
// → enterLightboxMode×2 但 close 只 exit×1 → lightbox-shell openCount 卡 1 → header bars 永久 clip 收起。
// 用同步 latch（在第一個 await「之前」就設 true）讓重複 open 只 enter 一次、close 只 exit 一次。
let lbOpen = false;
// open/close 世代序號（同 router navSeq pattern）：close 或更新的 open 都 ++，舊 open 在 await(probe)
// 後發現過期就整段放棄。沒這個：probe 進行中先按返回關閉、舊 open 再 resume 顯示 → lightbox 可見
// 但 lbOpen=false → closeLightbox 開頭 guard 擋掉「返回鍵關不了」（user 2026-08-10）
let openSeq = 0;
// enterLightboxMode/exit 配對 latch，與 lbOpen 分離：abort/race 情境 wasOpen 判不準，
// 用實際 enter 過與否配對，openCount 永遠平衡
let lbEntered = false;
let closeHideTimer = null;  // close 的 300ms 隱藏 timer；fadeout 中重開要取消，否則新內容被舊 timer 藏掉
let entranceTl = null;      // 開場順序 timeline（playLightboxEntrance）；重開先 kill
/** @type {HTMLElement | null} */
let heldBtn = null;         // 淡出中凍住 hover 色的鈕（closeLightbox）
let mainEl = null;
let thumbsEl = null;
let titleEl = null;
let prevBtn = null;
let nextBtn = null;
let iframeEl = null;
let hlsPlayer = null;      // createLightboxVideo instance（m3u8 自架影片；換張/關閉必 destroy）
let currentColor = null;   // openLightbox opts.color，renderMain 建 hls player 時取用

let mediaList = [];   // [{ type: 'image'|'video', src, thumb, videoKind?: 'yt'|'hls'|'file' }]
let currentIndex = 0;

// 中間 item 進場（開場＋換張共用）。換張＝about resources 圖片輪播同款（user 2026-11-17）：新的從隨機一側 clip-reveal
// 蓋上來、舊的同時往同方向 clip-reveal 退場（墊在底下＝oldLayer），揭完才拿掉
let itemTweens = [];    // 進行中的補間（navChipTween proxy，不在 el 上＝自留 ref 收）
let itemSeq = 0;        // 換張／開關 ++：還在等圖 decode 的進場作廢
let oldLayer = null;    // 被蓋的舊 item 外框（搬出 mainEl，renderMain 清不到它）
let oldItem = null;     // 外框裡要裁的那層（圖＝img；影片＝player）
let oldWm = null;       // 舊圖的浮水印複製品（跟舊圖一起墊著／退場）
let oldPlayer = null;   // 舊 item 是自架影片時的 player：蓋完才 destroy（先 destroy＝被蓋的變黑框）

let zoomControlsEl = null;
let zoomInBtn = null;
let zoomOutBtn = null;
let zoomPctEl = null;
let fitToggleBtn = null;
let closePillEl = null;
let mainContainerEl = null;
let refUi = null;  // { btnEl, popoverEl, setReferences, setColor, reset }
let shareBtnEl = null;   // album 分享按鈕（caller 帶 shareUrl 才顯示）
let sharePillEl = null;
let watermarkClipEl = null;   // 螢幕浮水印容器（只有 document 來源媒體才顯示）
let wantWatermark = false;    // openLightbox opts.watermark

// ── Zoom 狀態（仿 Windows Photos：滾輪游標中心縮放 + 拖曳平移）─────
// 只對 image 啟用。每次 renderMain 重置；mousemove/mouseup 綁 window 一次永久存活
// 內部 zoom.scale = 「相對 fit 的倍數」（clampPan/zoomAt 數學以此為基準乾淨）
// UI 顯示的 % = 「相對原圖 natural pixel」(zoom.scale × fitRatio × 100)
// 預設打開圖片 = actual size (顯示 100%) 即 scale = 1/fitRatio（user 指定 2026-06-01）
// 例：4000px 寬圖 fit 到 800px stage → fitRatio=0.2；預設 scale=5 顯示 100%；fit-toggle 切到 scale=1 顯示 20%
let zoom = { scale: 1, tx: 0, ty: 0 };
let zoomImg = null;
let zoomStage = null;
let fitDims = { w: 0, h: 0 };  // img 在 scale=1 時的 rendered fit 尺寸（object-fit:contain）
let naturalDims = { w: 0, h: 0 };  // img 原圖 pixel 尺寸（給 UI % 顯示 + ZOOM_STEPS 對齊用）
let isDragging = false;
let dragMoved = false;          // 用來避免 mouseup 在背景時誤觸 close
let dragStart = { x: 0, y: 0, tx: 0, ty: 0 };
// +/- 按鈕 snap 到「相對原圖」的離散層級（仿 Windows Photos）：25/50/75/100/150/200/300/400%
// zoomToStep 把 % 換算成內部 scale = pct / fitRatio；滾輪維持平滑（factor 1.15 per tick）
const ZOOM_STEPS_PCT = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
const MIN_PCT = ZOOM_STEPS_PCT[0];                       // 25% 原圖為下限
const MAX_PCT = ZOOM_STEPS_PCT[ZOOM_STEPS_PCT.length-1]; // 400% 原圖為上限

// ── 建立 DOM（只建一次）──────────────────────────────────────────
function ensureLightbox() {
  if (lightboxEl) return;

  lightboxEl = document.createElement('div');
  lightboxEl.id = 'activities-lightbox';
  lightboxEl.setAttribute('role', 'dialog');
  lightboxEl.setAttribute('aria-modal', 'true');
  lightboxEl.setAttribute('aria-label', '媒體檢視器 Media viewer');
  // bg-black/90 半透明黑（user 偏好；不全黑，讓底下 page 微微透出但 chips 不會搶眼）
  // z-[9999] 與 header 同層，但 lightbox 後 append 到 body → 蓋在 header 之上
  // header 由 lightbox-shell 拉到 z=10000，logo 浮在 lightbox 黑底上、bars 用 clip-path 收掉
  lightboxEl.className = 'fixed inset-0 z-[9999] bg-black/90 flex flex-col opacity-0 transition-opacity duration-300';
  lightboxEl.style.display = 'none';

  lightboxEl.innerHTML = `
    <!-- Main display: flex-1 填滿，py-xl 限制上下空間；padding-top 在 openLightbox 動態 override
         讓 zoomStage 上邊緣對齊 logo 底邊（zoom 放大時影像被 overflow:hidden clip 不會蓋到 logo）
         px-16 md:px-32：desktop 加大 padding 讓 zoom mask 邊停在 chevron 內側（chevron right ≈ 68px，
         px-32 = 128px → 60px gap），避免高倍 zoom 時 image 視覺貼到 chevron 上。mobile 維持 px-16 -->
    <div class="alb-main-container flex items-center justify-center w-full px-16 md:px-32 pt-xl pb-md flex-1 min-h-0 relative">
      <!-- chevron 左右對齊 container-padding（= logo / back btn pill 的 viewport margin），絕對定位獨立元件不受 back btn 隨機旋轉影響
           z-index:30 必要：chevron 在 alb-main 之前的 DOM siblings，下層；alb-main / zoomStage w-full h-full 蓋在上面 → 不拉 z 點不到
           infinity loop（user 2026-08-28）：navigate() 環狀取餘、到底回頭 → chevron 恆可點；
           aria-disabled:* 樣式保留（single media 之外恆 false；改 disabled 行為時仍可用） -->
      <button aria-label="上一張" class="alb-prev absolute text-white w-[44px] h-[44px] flex items-center justify-center hover:opacity-60 aria-disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:hover:opacity-50" style="left: var(--container-padding, 1.5rem); z-index: 30;">
        <span class="icon icon-chevron-lightbox icon-m"></span>
      </button>
      <div class="alb-main flex items-center justify-center w-full h-full"></div>
      <!-- 螢幕浮水印（只有 document 來源媒體才顯示）：蓋住整個 main 顯示區、不隨 zoom/pan 移動；
           overflow:hidden 裁掉 inset:-50% rotate 後溢出的邊；pointer-events:none 不擋互動；
           z-index 20 在影像(0)之上、chevron(30)之下。內容由 screen-watermark helper 填。-->
      <div class="alb-watermark-clip" aria-hidden="true" style="position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:20;display:none;">
        <div class="alb-watermark" style="position:absolute;"></div>
      </div>
      <button aria-label="下一張" class="alb-next absolute text-white w-[44px] h-[44px] flex items-center justify-center hover:opacity-60 aria-disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:hover:opacity-50" style="right: var(--container-padding, 1.5rem); z-index: 30;">
        <span class="icon icon-chevron-lightbox icon-m rotate-180"></span>
      </button>
    </div>

    <!-- Thumbnails: outer wrap 永遠 full-width 置中；inner 受 max-width 控制 + 超出時內部 scroll -->
    <!-- 用 wrapper 而非 .alb-thumbs 直接 max-width+margin:auto 是為了讓 justify-center 在 overflow 時不會 clip 左邊 -->
    <!-- relative + 左側絕對定位 topbar(back+title) + 右側絕對定位 zoom controls：不影響 thumbs 置中 -->
    <!-- pt-md/pb-md：上下對稱 padding（user 2026-06-03 指定）。
         （原為 pb-xl 補償 title pill 繞 left bottom 旋轉的 ~18px 下沉，user 改回對稱 md） -->
    <div class="alb-thumbs-wrap relative flex justify-center w-full pt-md pb-md flex-shrink-0">
      <!-- 左側：返回按鈕（arrow icon-only pill）+ title pill 並排，與 thumbs row 同高（vertically centered）
           transform-origin:center：pill 繞中心旋轉（原 left bottom 會讓寬 title 右端下沉、把 share 拽得看起來低一截、跟 back 不在同一線，user 2026-08-20 改中心；小 pill 微傾 bbox 溢出左邊 ~1px 可忽略）-->
      <div class="alb-topbar absolute" style="left: var(--container-padding, 1.5rem); top: 50%; transform: translateY(-50%); z-index: 5; display: flex; align-items: center; gap: 20px;">
        <button class="alb-close" aria-label="返回">
          <span class="alb-close-pill" style="display:inline-flex;align-items:center;justify-content:center;background:var(--color-green);color:var(--color-black);font-size:var(--font-size-s);line-height:1;transform:rotate(0deg);transform-origin:center;">
            <span class="icon icon-arrow-left icon-m"></span>
          </span>
        </button>
        <!-- 標題 pill：caller 帶入 list-item 名稱 + accent 底色 + 隨機旋轉 + max-width 超出 marquee -->
        <div class="alb-title" style="display: none;"></div>
        <!-- Share btn：排在 title 與（置中的）縮圖列之間。只有 caller 帶 opts.shareUrl（library album）才顯示；
             data-share-url 由 openLightbox 設、全站 share-modal.js 的 [data-share-btn] delegation 接管點擊（QR + 複製）。-->
        <button class="alb-share" data-share-btn aria-label="分享 Share" style="display: none;">
          <span class="alb-share-pill" style="display:inline-flex;align-items:center;justify-content:center;background:var(--color-green);color:var(--color-black);transform-origin:center;box-sizing:border-box;">
            <!-- 同畢業展詳情頁分享鈕的 icon-share（user 2026-10-21 統一；箭頭照 menu 格線重畫後兩者同粗，06-15「share 比較細」不再成立）-->
            <span class="icon icon-share"></span>
          </span>
        </button>
      </div>
      <!-- padding-y: 6px 給 active outline (2px width + 2px offset = 4px) 預留空間（規則移到 lightbox.css）-->
      <!-- overflow-x:auto 會讓 overflow-y 被瀏覽器隱式設成 auto，沒 padding 上下 outline 會被 clip 掉 -->
      <div class="alb-thumbs flex items-center gap-sm" style="max-width: min(80vw, 960px); overflow-x: auto;"></div>
      <div class="alb-zoom-controls absolute text-white" style="right: var(--container-padding, 1.5rem); top: 50%; transform: translateY(-50%); display: none; align-items: center; gap: 12px;">
        <button class="alb-zoom-out lb-zoom-btn aria-disabled:opacity-30 aria-disabled:hover:opacity-30 aria-disabled:cursor-not-allowed" aria-label="縮小">
          <span class="lb-zoom-pill"><span class="icon icon-zoom-out icon-m"></span></span>
        </button>
        <span class="alb-zoom-pct text-s" style="min-width: 3.5rem; text-align: center;">100%</span>
        <button class="alb-zoom-in lb-zoom-btn aria-disabled:opacity-30 aria-disabled:hover:opacity-30 aria-disabled:cursor-not-allowed" aria-label="放大">
          <span class="lb-zoom-pill"><span class="icon icon-zoom-in icon-m"></span></span>
        </button>
        <!-- Fit-to-window 按鈕（user 2026-06-02）：點下去切到 fit；已在 fit 時 disabled -->
        <button class="alb-fit-toggle lb-zoom-btn aria-disabled:opacity-30 aria-disabled:hover:opacity-30 aria-disabled:cursor-not-allowed" aria-label="符合視窗大小">
          <span class="lb-zoom-pill"><span class="icon icon-fit-viewport icon-m"></span></span>
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(lightboxEl);

  mainEl   = lightboxEl.querySelector('.alb-main');
  thumbsEl = lightboxEl.querySelector('.alb-thumbs');
  titleEl  = lightboxEl.querySelector('.alb-title');
  prevBtn  = lightboxEl.querySelector('.alb-prev');
  nextBtn  = lightboxEl.querySelector('.alb-next');
  zoomControlsEl = lightboxEl.querySelector('.alb-zoom-controls');
  zoomInBtn      = lightboxEl.querySelector('.alb-zoom-in');
  zoomOutBtn     = lightboxEl.querySelector('.alb-zoom-out');
  zoomPctEl      = lightboxEl.querySelector('.alb-zoom-pct');
  fitToggleBtn   = lightboxEl.querySelector('.alb-fit-toggle');
  closePillEl    = lightboxEl.querySelector('.alb-close-pill');
  mainContainerEl = lightboxEl.querySelector('.alb-main-container');
  shareBtnEl     = lightboxEl.querySelector('.alb-share');
  sharePillEl    = lightboxEl.querySelector('.alb-share-pill');
  watermarkClipEl = lightboxEl.querySelector('.alb-watermark-clip');

  // Ref btn：插在 close btn 跟 title pill 之間（flex 順序）；popover append 到 lightbox root
  refUi = createRefBtn(SCCDHelpers.ACCENT_COLORS[1], () => closeLightboxAsync());
  refUi.btnEl.classList.add('alb-ref-btn');
  const topbarEl = lightboxEl.querySelector('.alb-topbar');
  if (topbarEl && titleEl) {
    topbarEl.insertBefore(refUi.btnEl, titleEl);
  }
  lightboxEl.appendChild(refUi.popoverEl);

  // 鈕 hover 抽角（全站 arrow-spin：hover 抽新角、離開保持；user 2026-10-21）：角度寫在會轉的那層（pill 鈕＝內層 pill、
  // zoom／chevron＝鈕本身）；開啟時的初始角走 _arrowSpin.commit（renderBackButton）。aria-disabled 不轉
  [[lightboxEl.querySelector('.alb-close'), closePillEl], [shareBtnEl, sharePillEl],
    [refUi.btnEl, refUi.btnEl.querySelector('.lightbox-ref-btn-pill')],
    [zoomOutBtn], [zoomInBtn], [fitToggleBtn], [prevBtn], [nextBtn]].forEach(([btn, rot = btn]) => {
    if (!btn || !rot) return;
    const off = () => btn.getAttribute('aria-disabled') === 'true';
    bindArrowSpin(btn, (d) => { rot.style.transform = `rotate(${d}deg)`; }, { ignoreEnter: off, clickReroll: () => !off() });
  });

  prevBtn.addEventListener('click', () => navigate(-1));
  nextBtn.addEventListener('click', () => navigate(1));
  lightboxEl.querySelector('.alb-close').addEventListener('click', closeLightbox);
  zoomInBtn.addEventListener('click',  () => zoomToStep(+1));
  zoomOutBtn.addEventListener('click', () => zoomToStep(-1));
  fitToggleBtn.addEventListener('click', () => {
    // fit-toggle 單一行為（user 2026-06-02）：點下去切到 fit-to-window；已在 fit 由 disabled 擋下
    if (fitToggleBtn.disabled) return;
    resetZoom(true);
  });

  // 縮圖列拖曳已移除（user 2026-06-15）：改為「active 永遠置中」自動捲動（centerActiveThumb）＋
  // 桌面兩端 pseudo runway（lightbox.css ::before/::after）讓任一張都能捲到正中；觸控板/觸控仍可原生捲動。

  // 點擊背景關閉（圖片 pan 結束在背景時 dragMoved 抑制一次以免誤關）
  lightboxEl.addEventListener('click', e => {
    if (dragMoved) { dragMoved = false; return; }
    if (e.target === lightboxEl) closeLightbox();
  });

  // ctrl+滾輪／觸控板 pinch：lightbox 任何位置都縮放圖片（影片時 zoomAt 自己不動作）、不讓瀏覽器縮整頁（user 2026-11-16）
  bindPinchZoom(lightboxEl, (x, y, f) => zoomAt(x, y, f), () => zoom.scale);

  // 鍵盤：
  //  - Esc / + - 0：縮放控制（0 = 回 fit-to-window）
  //  - 左／右：一律上一張／下一張，放大中也是（user 2026-11-16；原本放大時改成平移）
  //  - 上／下雙模式：
  //    · 圖未超出 stage (scale <= fit)：上 = 上一張、下 = 下一張
  //    · 圖已超出 stage (scale > fit)：pan — scroll direction（按下往下看，圖往反方向移）
  //      跟 PDF viewer / scroll convention 一致；mouse drag 仍維持「圖跟手」方向
  document.addEventListener('keydown', e => {
    if (lightboxEl.style.display === 'none') return;
    // share modal 疊在 lightbox 之上時（後 append、同 z-9999 在最上層），鍵盤交給它（避免 Esc 同時關兩層）
    if (document.getElementById('share-lightbox')?.style.display === 'flex') return;
    if (e.key === 'Escape') { closeLightbox(); return; }
    // 自架影片顯示中：space 播放/暫停（arrow 維持換張，跟 lightbox 導航一致）
    if (e.key === ' ' && hlsPlayer) { e.preventDefault(); hlsPlayer.toggle(); return; }

    const canPan = zoomImg && zoom.scale > fitScale() + 0.001;
    const PAN_STEP = 80;
    if (e.key === 'ArrowLeft')  { navigate(-1); return; }
    if (e.key === 'ArrowRight') { navigate(1);  return; }
    if (e.key === 'ArrowUp')    { if (canPan) { zoom.ty += PAN_STEP; clampPan(); applyZoom(true); } else navigate(-1); return; }
    if (e.key === 'ArrowDown')  { if (canPan) { zoom.ty -= PAN_STEP; clampPan(); applyZoom(true); } else navigate(1);  return; }

    if (!zoomImg) return;
    if (e.key === '+' || e.key === '=') zoomToStep(+1);
    if (e.key === '-' || e.key === '_') zoomToStep(-1);
    if (e.key === '0') resetZoom(true);
  });

  // Drag pan：mousemove/mouseup 綁 window 一次，永久存活
  // 用 isDragging gate；scale=1 時 mousedown 不啟動，所以也不會空跑
  window.addEventListener('mousemove', e => {
    if (!isDragging) return;
    zoom.tx = dragStart.tx + (e.clientX - dragStart.x);
    zoom.ty = dragStart.ty + (e.clientY - dragStart.y);
    if (Math.abs(e.clientX - dragStart.x) > 5 || Math.abs(e.clientY - dragStart.y) > 5) {
      dragMoved = true;
    }
    clampPan();
    applyZoom(false);
  });
  window.addEventListener('mouseup', () => {
    if (!isDragging) return;
    isDragging = false;
    if (zoomImg) zoomImg.style.cursor = zoom.scale > fitScale() + 0.001
      ? 'var(--cursor-grab)'
      : 'var(--cursor-zoom-in)';
  });

  // 手機左右 swipe 換上一張/下一張（取代 chevron，iPhone Photos 風格；桌面無 touch 不觸發）
  // 只認「水平為主」且位移 > 40px；垂直為主忽略（保留未來下滑關閉的手勢空間）
  let swipeX = 0, swipeY = 0, swipeActive = false;
  mainContainerEl.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { swipeActive = false; return; }
    swipeActive = true;
    swipeX = e.touches[0].clientX;
    swipeY = e.touches[0].clientY;
  }, { passive: true });
  mainContainerEl.addEventListener('touchend', (e) => {
    if (!swipeActive) return;
    swipeActive = false;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - swipeX;
    const dy = t.clientY - swipeY;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      navigate(dx < 0 ? 1 : -1);   // 左滑 → 下一張；右滑 → 上一張
    }
  }, { passive: true });
}

// ── Zoom helpers ────────────────────────────────────────────────
function applyZoom(animated = false) {
  if (!zoomImg) return;
  zoomImg.style.transition = animated ? 'transform 0.2s ease-out' : 'none';
  zoomImg.style.transform = `translate(${zoom.tx}px, ${zoom.ty}px) scale(${zoom.scale})`;
  // cursor 跟 canPan 一致（圖填滿 stage 才顯示 grab）；其餘狀態給 zoom-in（暗示「可放大」）
  const canPan = zoom.scale > fitScale() + 0.001;
  zoomImg.style.cursor = isDragging
    ? 'var(--cursor-grabbing)'
    : (canPan
        ? 'var(--cursor-grab)'
        : 'var(--cursor-zoom-in)');
  updateZoomUI();
  syncWatermarkToRenderedContent();
}

// Keep the watermark clipped to the rendered image, including while it is
// zoomed or panned. It must never cover the empty viewer background.
function syncWatermarkToRenderedContent() {
  if (!watermarkClipEl) return;
  if (!wantWatermark || !zoomImg || !mainContainerEl) {
    watermarkClipEl.style.display = 'none';
    return;
  }
  const imageRect = zoomImg.getBoundingClientRect();
  const containerRect = mainContainerEl.getBoundingClientRect();
  if (!imageRect.width || !imageRect.height) {
    watermarkClipEl.style.display = 'none';
    return;
  }
  watermarkClipEl.style.display = '';
  watermarkClipEl.style.left = `${imageRect.left - containerRect.left}px`;
  watermarkClipEl.style.top = `${imageRect.top - containerRect.top}px`;
  watermarkClipEl.style.width = `${imageRect.width}px`;
  watermarkClipEl.style.height = `${imageRect.height}px`;
  watermarkClipEl.style.right = 'auto';
  watermarkClipEl.style.bottom = 'auto';
}

// 同步 zoom % 顯示 + +/- 按鈕到極值時的 disabled 狀態 + fit-toggle 圖示
// UI % = 相對原圖 natural pixel 的比例（zoom.scale × fitRatio × 100）— 仿 Windows Photos
function updateZoomUI() {
  if (!zoomPctEl) return;
  const fitRatio = getFitRatio();
  // 尺寸未知（新圖 load 前 naturalDims=0）不亂猜：舊 fallback 顯示 100% → load 後跳成真值＝「數字先 100 再跳」
  // （user 2026-09-20）。改留空（min-width 佔位不跳版），快取圖走 renderMain 同步初始化＝第一幀就是正確值。
  if (fitRatio <= 0) { zoomPctEl.textContent = ''; return; }
  const displayPct = Math.round(zoom.scale * fitRatio * 100);
  zoomPctEl.textContent = `${displayPct}%`;
  // aria-disabled 不用原生 disabled：Chrome 對原生 disabled 強制預設箭頭、not-allowed 游標出不來
  // （同 chevron）；zoomAt/zoomToScale 有 no-op clamp，點擊本就無效果
  zoomInBtn.setAttribute('aria-disabled', String(zoom.scale >= maxScale() - 0.001));
  zoomOutBtn.setAttribute('aria-disabled', String(zoom.scale <= minScale() + 0.001));
  // fit-toggle 功能單一（切到 fit）；已在 fit 狀態時 disable（user 2026-06-02）
  // icon 用 CSS mask 系統 .icon-fit-viewport（HTML 寫死，不再 JS 切 className）
  if (fitToggleBtn) {
    fitToggleBtn.setAttribute('aria-disabled', String(Math.abs(zoom.scale - fitScale()) < 0.001));
  }
}

// fitRatio = fitDims.w / naturalDims.w：把「fit 後的 rendered px」對應回「原圖 1 px」的比例
// 例：4000px 寬圖 fit 到 800px stage → fitRatio = 0.2（fit 顯示時 1 原圖 px = 0.2 stage px）
// naturalDims 未 load 完回 0；caller 自己決定 fallback 行為
function getFitRatio() {
  return naturalDims.w > 0 && fitDims.w > 0 ? fitDims.w / naturalDims.w : 0;
}

// fit 對應的內部 scale 永遠 = 1（這是 zoom.scale 的定義）；helper 只是給語意對齊
const fitScale = () => 1;
// actual-size (100% 原圖) 對應的內部 scale = 1/fitRatio；fitRatio=0 fallback 1
const actualScale = () => { const r = getFitRatio(); return r > 0 ? 1 / r : 1; };
// MIN_PCT/MAX_PCT 對應的內部 scale 下/上限；fit 比 MIN_PCT 還小（fit < 25%）時放寬下限到 fit
//（user 還是要能看到完整圖；fit > MIN_PCT 時鎖在 MIN_PCT 避免縮太小）
function minScale() {
  const r = getFitRatio();
  if (r <= 0) return 1;
  return Math.min(fitScale(), MIN_PCT / r);
}
function maxScale() {
  const r = getFitRatio();
  if (r <= 0) return 6; // load 前 fallback 內部 6x（同舊 MAX_SCALE）
  // 400% 原圖；fit > MAX_PCT (極小圖 fit 就放大超過 400%) 仍允許到 fit
  return Math.max(fitScale(), MAX_PCT / r);
}

function clampPan() {
  // 圖未填滿 stage 時不允許平移（scale <= fit 等於圖被 contain）
  if (zoom.scale <= fitScale() + 0.001) { zoom.tx = 0; zoom.ty = 0; return; }
  const stageRect = zoomStage.getBoundingClientRect();
  const scaledW = fitDims.w * zoom.scale;
  const scaledH = fitDims.h * zoom.scale;
  const maxTx = Math.max(0, (scaledW - stageRect.width) / 2);
  const maxTy = Math.max(0, (scaledH - stageRect.height) / 2);
  zoom.tx = Math.max(-maxTx, Math.min(maxTx, zoom.tx));
  zoom.ty = Math.max(-maxTy, Math.min(maxTy, zoom.ty));
}

// 在 (clientX, clientY) 為焦點縮放 factor 倍。Windows Photos 風格：游標下的像素保持不動
function zoomAt(clientX, clientY, factor, animated = false) {
  if (!zoomStage || !zoomImg) return;
  const stageRect = zoomStage.getBoundingClientRect();
  const cx = clientX - stageRect.left;
  const cy = clientY - stageRect.top;
  const sw = stageRect.width, sh = stageRect.height;
  // 游標下這個點在「img 自身、未縮放、相對 img 中心」的座標
  const imgX = (cx - sw / 2 - zoom.tx) / zoom.scale;
  const imgY = (cy - sh / 2 - zoom.ty) / zoom.scale;
  const newScale = Math.max(minScale(), Math.min(maxScale(), zoom.scale * factor));
  if (Math.abs(newScale - zoom.scale) < 0.0001) return;
  // 解出 newTx 使該點在 stage 中的位置不變
  zoom.tx = cx - sw / 2 - imgX * newScale;
  zoom.ty = cy - sh / 2 - imgY * newScale;
  zoom.scale = newScale;
  clampPan();
  applyZoom(animated);
}

function zoomAtStageCenter(factor, animated = false) {
  if (!zoomStage) return;
  const r = zoomStage.getBoundingClientRect();
  zoomAt(r.left + r.width / 2, r.top + r.height / 2, factor, animated);
}

// 直接 set scale 到指定 target（用於 fit-toggle / 預設 actual size）；以 stage center 為錨點
function zoomToScale(targetScale, animated = false) {
  if (!zoomStage) return;
  targetScale = Math.max(minScale(), Math.min(maxScale(), targetScale));
  if (Math.abs(targetScale - zoom.scale) < 0.0001) return;
  zoomAtStageCenter(targetScale / zoom.scale, animated);
}

// +/- 按鈕：以「相對原圖 %」為單位 snap 到 ZOOM_STEPS_PCT 下一/前一檔
// 內部 scale = displayPct / fitRatio；fitRatio 算不出時 fallback 走 1.5x 倍率 step
function zoomToStep(dir) {
  if (!zoomStage) return;
  const fitRatio = getFitRatio();
  if (fitRatio <= 0) {
    const target = dir > 0 ? zoom.scale * 1.5 : zoom.scale / 1.5;
    zoomToScale(target, true);
    return;
  }
  const currentPct = zoom.scale * fitRatio;
  let targetPct;
  if (dir > 0) {
    targetPct = ZOOM_STEPS_PCT.find(p => p > currentPct + 0.001);
  } else {
    targetPct = [...ZOOM_STEPS_PCT].reverse().find(p => p < currentPct - 0.001);
  }
  if (targetPct == null) return;
  zoomToScale(targetPct / fitRatio, true);
}

// 回 fit-to-window（scale = 1）— 給 fit-toggle 用
function resetZoom(animated = false) {
  zoomToScale(fitScale(), animated);
}

// 把第 index 個縮圖捲到「縮圖列水平中央」（仿 iPhone Photos scrubber）。
// 用 getBoundingClientRect delta 調 scrollLeft（不靠 offsetLeft：thumb 的 offsetParent 是 .alb-thumbs-wrap 非 thumbsEl）；
// 不用 el.scrollIntoView()：它會連帶捲動所有可捲祖先（可能動到整頁），這裡只想動 thumbsEl 自己。
function centerActiveThumb(index, smooth) {
  if (!thumbsEl) return;
  const active = thumbsEl.querySelectorAll('.alb-thumb')[index];
  if (!active) return;
  const cRect = thumbsEl.getBoundingClientRect();
  if (cRect.width === 0) return;   // display:none（rect 為 0）→ 跳過
  const tRect = active.getBoundingClientRect();
  const delta = (tRect.left + tRect.width / 2) - (cRect.left + cRect.width / 2);
  thumbsEl.scrollTo({ left: thumbsEl.scrollLeft + delta, behavior: smooth ? 'smooth' : 'auto' });
}

// ── 渲染指定 index ──────────────────────────────────────────────
function renderMain(index) {
  const item = mediaList[index];
  // hls player 必須在 innerHTML 清掉前 destroy（解 document listeners + hls.js instance）
  if (hlsPlayer) { hlsPlayer.destroy(); hlsPlayer = null; }
  mainEl.innerHTML = '';
  // 切換媒體時重置 zoom 狀態（圖→影、影→圖、圖→圖 都要清）
  zoomImg = null; zoomStage = null; isDragging = false; dragMoved = false;
  zoom = { scale: 1, tx: 0, ty: 0 };
  syncWatermarkToRenderedContent();
  // 切圖時 reset fitDims/naturalDims 避免新圖 load 前 UI 沿用上一張的 fitRatio 顯示錯誤 %
  fitDims = { w: 0, h: 0 };
  naturalDims = { w: 0, h: 0 };

  // zoom controls 只在 image 顯示（video iframe 無法 zoom）
  if (zoomControlsEl) zoomControlsEl.style.display = item.type === 'video' ? 'none' : 'flex';

  if (item.type === 'video' && isSelfHostedVideo(item.videoKind)) {
    // 自架影片（m3u8 / 直連 mp4）：自製 UI 播放器（全螢幕/手機交還原生 controls）
    iframeEl = null;
    hlsPlayer = createLightboxVideo(item.src, resolvePillColor(currentColor));
    mainEl.appendChild(hlsPlayer.el);
  } else if (item.type === 'video') {
    iframeEl = document.createElement('iframe');
    iframeEl.src = item.src + '?autoplay=1';
    iframeEl.setAttribute('frameborder', '0');
    iframeEl.setAttribute('allowfullscreen', '');
    iframeEl.setAttribute('allow', 'autoplay; encrypted-media');
    iframeEl.style.cssText = 'width:100%;max-width:960px;aspect-ratio:16/9;max-height:100%;';
    mainEl.appendChild(iframeEl);
  } else {
    iframeEl = null;
    // zoomStage 充當 overflow:hidden 容器 + 滾輪/拖曳事件接收器
    zoomStage = document.createElement('div');
    zoomStage.className = 'alb-zoom-stage';
    zoomStage.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;display:flex;align-items:center;justify-content:center;';

    zoomImg = document.createElement('img');
    zoomImg.decoding = 'async';   // 大圖同步 decode 會卡開場 fade / 換圖那一幀（user 2026-09-20「打開稍微卡頓」）
    zoomImg.src = item.src;
    zoomImg.alt = '';
    // transform-origin:center 配合 zoomAt 的數學（以 img 自身中心為旋轉基準）
    // user-select / -webkit-user-drag 關閉避免拖曳時觸發瀏覽器原生 image drag
    zoomImg.style.cssText = `max-width:100%;max-height:100%;object-fit:contain;display:block;transform-origin:center;cursor:var(--cursor-zoom-in);user-select:none;-webkit-user-drag:none;will-change:transform;`;
    zoomImg.draggable = false;

    zoomStage.appendChild(zoomImg);
    mainEl.appendChild(zoomStage);

    // 量測 fit 尺寸（scale=1 時的 rendered bbox）給 clampPan 用 + naturalDims 給 UI % 顯示用
    // img 已 max-width/height:100% + object-fit:contain，load 完 offsetW/H 就是 fit 結果
    // 預設規則（仿 Windows Photos，user 2026-06-02）：
    //   原圖比 stage 大（fitRatio < 1）→ 套 fit（避免一打開就要拖曳找邊界）
    //   原圖比 stage 小或等於（fitRatio >= 1）→ 套 actual size 100%（避免小圖被拉糊或留大白邊）
    const initZoomForLoadedImg = () => {
      fitDims = { w: zoomImg.offsetWidth, h: zoomImg.offsetHeight };
      naturalDims = { w: zoomImg.naturalWidth, h: zoomImg.naturalHeight };
      const r = getFitRatio();
      const target = r < 1 ? fitScale() : actualScale();
      zoom.scale = Math.max(minScale(), Math.min(maxScale(), target));
      zoom.tx = 0; zoom.ty = 0;
      applyZoom(false);
      // 新圖片已可見、且水印裁切框已對齊內容後才換位置。
      if (wantWatermark) requestAnimationFrame(() => {
        if (mediaList[index] === item) repositionScreenWatermark(watermarkClipEl?.querySelector('.alb-watermark'));
      });
    };
    zoomImg.addEventListener('load', initZoomForLoadedImg);
    // 快取命中（chevron 換下一張最常見）：同步先初始化＝% 第一幀就是正確值、不閃（load 事件仍會補發，重跑冪等）。
    // 首開 lightbox 還 display:none 時量不到 offset → 留給 load（display:flex 在本 sync block 之後、load 必晚於它）。
    if (zoomImg.complete && zoomImg.naturalWidth > 0 && lightboxEl.style.display !== 'none') initZoomForLoadedImg();

    // 切換到 image 時同步 zoom UI（尺寸未知＝顯示留空，不猜 100%）
    updateZoomUI();

    // 滾輪：游標中心縮放（仿 Windows Photos，不需 Ctrl）。帶 ctrl 的（含觸控板 pinch）交給 lightbox 層那支（bindPinchZoom）
    zoomStage.addEventListener('wheel', e => {
      if (e.ctrlKey) return;
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, wheelZoomFactor(e), false);
    }, { passive: false });

    // 拖曳平移（只在圖填滿 stage 時啟動，scale > fit）
    zoomStage.addEventListener('mousedown', e => {
      if (zoom.scale <= fitScale() + 0.001 || e.button !== 0) return;
      isDragging = true;
      dragMoved = false;
      dragStart = { x: e.clientX, y: e.clientY, tx: zoom.tx, ty: zoom.ty };
      zoomImg.style.cursor = 'var(--cursor-grabbing)';
      e.preventDefault();
    });

    // 單擊 img：fit ↔ actual size 間切換（鎖游標位置）
    // 已在 fit → 跳到 actual size (100%)，以游標為焦點放大
    // 非 fit → 回 fit
    // 拖曳結束的 mouseup 也會 fire click，用 dragMoved gate 過濾
    zoomImg.addEventListener('click', e => {
      // 手機（iPhone Photos 風格）拿掉縮放：tap 不放大，換圖交給左右 swipe；避免 tap 誤觸放大
      if (window.innerWidth < 768) return;
      if (dragMoved) { dragMoved = false; return; }
      if (Math.abs(zoom.scale - fitScale()) < 0.001) {
        const factor = actualScale() / zoom.scale;
        zoomAt(e.clientX, e.clientY, factor, true);
      } else {
        resetZoom(true);
      }
    });
  }

  syncThumbs(index);

  // 更新 chevron 狀態：只 1 個 media 時整顆隱藏（disabled+opacity 視覺上仍可見會誤導點擊）
  const singleMedia = mediaList.length <= 1;
  prevBtn.style.display = singleMedia ? 'none' : '';
  nextBtn.style.display = singleMedia ? 'none' : '';
  // infinity loop（user 2026-08-28）：到底再往右回第一張、到頭往左跳最後一張 → chevron 恆可點、不再標 disabled
  prevBtn.setAttribute('aria-disabled', 'false');
  nextBtn.setAttribute('aria-disabled', 'false');
  // 即使 single media 也顯示 thumbs row（含單張 thumb）：thumbs-wrap 是 flex-shrink-0 + py-md，
  // 隱藏會讓 wrap 縮 60px → main flex:1 撐大 → image 變大、topbar/zoom controls 因 top:50% 跟著上移，
  // 跟 multi-media 版面對不上。chevron 仍隱藏（無處可導航）足以表達「只有一張」
  thumbsEl.style.display = '';
  currentIndex = index;
}

// 縮圖 active 框＋置中：換張時點下去當下就跟（不等舊圖退場）
function syncThumbs(index) {
  // 用 outline + outline-offset 在圖片「外層」畫 2px 白 border（不佔 layout 空間，不會推擠相鄰 thumb）
  // outline-offset:2px 讓 border 跟圖邊緣有 2px gap，視覺上明顯獨立框出來
  thumbsEl.querySelectorAll('.alb-thumb').forEach((th, i) => {
    if (i === index) {
      th.style.outline = '2px solid var(--lb-pill-bg, var(--color-white))';   // 框色＝鈕底色（user 2026-10-21）
      th.style.outlineOffset = '2px';
    } else {
      th.style.outline = '';
      th.style.outlineOffset = '';
    }
  });

  // 縮圖列自動置中 active（仿 iPhone Photos：換圖時縮圖捲動跟著移）。
  // 初次 render 時 lightbox 還是 display:none（rect 量不到）→ 交給 openLightbox 顯示後 instant 定位；
  // 已開啟（swipe / chevron / thumb click）才在此 rAF 平滑置中。
  if (lightboxEl.style.display !== 'none') {
    requestAnimationFrame(() => centerActiveThumb(index, true));
  }
}

// ── 切換 ────────────────────────────────────────────────────────
function navigate(dir) {
  if (mediaList.length <= 1) return;
  // infinity loop（user 2026-08-28）：取餘環狀，到底往右回第一張、到頭往左跳最後一張
  switchTo((currentIndex + dir + mediaList.length) % mediaList.length, dir);
}

const clearItem = (el) => { el.style.translate = ''; el.style.clipPath = ''; };
const canAnimate = () => typeof gsap !== 'undefined' && !prefersReducedMotion();
function killItemTweens() { itemTweens.forEach(t => t.kill()); itemTweens = []; }
function dropOld() {
  oldLayer?.remove(); oldLayer = null; oldItem = null; oldWm = null;
  oldPlayer?.destroy(); oldPlayer = null;
}
// 浮水印（document 來源）跟著圖一起進退場（user 2026-11-17）：它的框＝圖的框，套同一組 clip-reveal 就會跟圖貼在一起
const wmShown = () => wantWatermark && !!watermarkClipEl && watermarkClipEl.style.display !== 'none';
function hideWm() { if (watermarkClipEl) { watermarkClipEl.style.translate = ''; watermarkClipEl.style.clipPath = 'inset(0% 0% 100% 0%)'; } }
// 圖載完（initZoomForLoadedImg 已把浮水印框對好）且 decode 完才揭
const imgReady = (img) => (img.complete ? Promise.resolve() : new Promise(r => {
  img.addEventListener('load', r, { once: true }); img.addEventListener('error', r, { once: true });
})).then(() => img.decode());

// 中間 item clip-reveal 進場：圖等 decode 完才揭＝不會揭到一半才冒出圖。換張（sides＝swapSides，方向跟著上／下一張）：
// 舊的同時往同方向 clip-reveal 退場、墊在新的底下（user 2026-11-17：不論大小都要退場）。開場沒 sides＝四向隨機
function showItem(dur, sides) {
  const seq = itemSeq;
  const el = /** @type {HTMLElement | null} */ (zoomImg || mainEl.firstElementChild);
  if (!el) return;
  const go = () => {
    if (seq !== itemSeq || !el.isConnected) return;
    const wm = wmShown() ? watermarkClipEl : null;
    if (!canAnimate()) { clearItem(el); if (wm) clearItem(wm); dropOld(); return; }
    const d = sides ? sides.enter : pickNavDir(el);
    // 開場（沒給 dur）＝全站速度規則照這張要走的距離算；換張的進退同長照 caller 給的
    const reveal = (x, onComplete) => {
      const hidden = navChipHidden(x, d);
      itemTweens.push(navChipTween(x, hidden, NAV_CHIP_SHOWN, { duration: dur || navChipDur(hidden), ease: EASE.enter, onComplete }));
    };
    reveal(el, () => { clearItem(el); dropOld(); itemTweens = []; });
    if (wm) reveal(wm, () => clearItem(wm));
    if (sides) [oldItem, oldWm].forEach(x => x && itemTweens.push(navChipTween(x, NAV_CHIP_SHOWN, navChipHidden(x, sides.exit),
      { duration: dur, ease: EASE.enter })));
  };
  if (el === zoomImg) imgReady(zoomImg).then(go, go); else go();
}

// 換張（resources 圖片輪播的進場＋舊的同向退場：DUR.slow、EASE.enter；dir＝+1 下一張／−1 上一張，點縮圖＝看在前還在後）。
// 連按＝當下這張（揭到一半就直接定位）變成退場的那張；還沒開始揭（等圖 decode／開場還沒輪到）＝沒畫出來過，丟掉、底下原本那張繼續墊著
function switchTo(index, dir = index > currentIndex ? 1 : -1) {
  if (index === currentIndex) return;
  itemSeq++;
  const midReveal = itemTweens.length > 0;
  killItemTweens();
  syncThumbs(index);
  const stage = /** @type {HTMLElement | null} */ (mainEl.firstElementChild);
  const cur = /** @type {HTMLElement | null} */ (zoomImg || stage);
  // iframe 不墊：搬動 iframe＝重新載入（影片從頭播）
  if (!canAnimate() || stage?.tagName === 'IFRAME') dropOld();
  else if (stage && cur && (!cur.style.clipPath || midReveal)) {
    dropOld();
    clearItem(cur);
    oldItem = cur;
    // 搬出 mainEl（renderMain 會清空它）、原位疊在新的底下：z -1＝lightbox 底色之上、新 item（positioned）之下
    oldLayer = document.createElement('div');
    oldLayer.style.cssText = `position:absolute;left:${mainEl.offsetLeft}px;top:${mainEl.offsetTop}px;width:${mainEl.offsetWidth}px;height:${mainEl.offsetHeight}px;`
      + 'display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:-1;';
    oldLayer.appendChild(stage);
    if (wmShown()) {   // 浮水印框是對 mainContainer 定位的 → 複製品換算成 oldLayer 座標
      clearItem(watermarkClipEl);
      oldWm = /** @type {HTMLElement} */ (watermarkClipEl.cloneNode(true));
      oldWm.style.left = `${parseFloat(watermarkClipEl.style.left) - mainEl.offsetLeft}px`;
      oldWm.style.top = `${parseFloat(watermarkClipEl.style.top) - mainEl.offsetTop}px`;
      oldLayer.appendChild(oldWm);
    }
    mainContainerEl.appendChild(oldLayer);
    oldPlayer = hlsPlayer; hlsPlayer = null;   // renderMain 不 destroy 它；蓋完 dropOld 才收
    oldPlayer?.el.querySelector('video')?.pause();   // 聲音不陪被蓋
  }
  if (iframeEl) iframeEl.src = '';
  renderMain(index);
  if (!canAnimate()) return;
  const el = /** @type {HTMLElement | null} */ (zoomImg || mainEl.firstElementChild);
  if (el) el.style.clipPath = 'inset(0% 0% 100% 0%)';   // 先藏、等圖可畫再揭
  hideWm();
  showItem(DUR.slow, swapSides(dir));
}

// ── Image 可載入性 probe（檔案 404 / 跨域擋 → 不要進 mediaList）─────
// JSON 裡的 image path 可能對應到不存在的檔（user 還沒上傳 / 已刪除），純 string-non-empty 過濾不夠；
// user 反映「chevron 切下去看到不存在的圖」=lightbox 拿到不能 load 的 src。
// 此 cache 保存 src → boolean，避免每次開 lightbox 都重 probe（同一 src 重複下載）
const _imageProbeCache = new Map();
function probeImage(src) {
  if (_imageProbeCache.has(src)) return _imageProbeCache.get(src);
  const promise = new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0);
    img.onerror = () => resolve(false);
    img.src = src;
  });
  _imageProbeCache.set(src, promise);
  return promise;
}

// ── 開啟 ────────────────────────────────────────────────────────
// opts.title = { en, zh }   左下角標題（含英中兩行）；省略則不顯示
// opts.color = '#00FF80'    標題底色（建議帶入當前 section 的 accent 色）
// opts.references = [{ section, itemId, labelEn, labelZh, titleEn, titleZh }]
//                   為空 array 或省略 → ref btn 不顯示；點 ref chip 會關 lightbox 並 SPA 跳 activities
export async function openLightbox(media, startIndex = 0, opts = {}) {
  ensureLightbox();
  // 同步 latch：必須在第一個 await 之前設好，重複 open（含 await 視窗內的快速二次點擊）才會被 wasOpen 擋掉
  const mySeq = ++openSeq;
  const wasOpen = lbOpen;
  lbOpen = true;
  const initial = media.filter(item => item && item.src && typeof item.src === 'string' && item.src.trim() !== '');
  if (initial.length === 0) {
    console.warn('openLightbox: no valid media items after filter, aborting');
    lbOpen = wasOpen;  // 中止 → 還原 latch（沒真的開）
    return;
  }

  // Probe 每個 image 是否真的能載入（video 預設通過，YouTube embed 無法 cross-origin probe）
  // ⚠️ 逐張 probe 逾時保護：畢展相簿等「30+ 張 Directus /assets 慢圖」（TTFB ~2s + 瀏覽器 6 連線上限）
  //    若死等 Promise.all 把每張 probe 完，整個 lightbox 會卡 10s+ 視覺上像「打不開」（degree-show 2025 案）。
  //    逾時（800ms）就當 OK 保留：真 404 會在 ~100ms fire error 先被丟掉，慢但有效的圖留著、進 lightbox 自己慢慢載。
  const probed = await Promise.all(initial.map(async item => {
    if (item.type === 'video') return item;
    const ok = await Promise.race([probeImage(item.src), new Promise(r => setTimeout(() => r(true), 800))]);
    return ok ? item : null;
  }));
  // await 期間被 close / 更新的 open 接手 → 整段放棄（lbOpen 現值由接手者管理，不還原）
  if (mySeq !== openSeq) return;
  mediaList = probed.filter(Boolean);
  if (mediaList.length === 0) {
    console.warn('openLightbox: all media failed to load, aborting');
    lbOpen = wasOpen;  // 中止 → 還原 latch
    return;
  }
  // startIndex 對應「過濾前」的原始 array。沒任何 item 被 probe 掉時 mediaList === initial → 直接用原 startIndex
  // (避免 findIndex(src===) 在 mediaList 有重複 src 時 collapse 到第一個 — 例如 item.poster 跟 images[0]
  // 是同一張圖，user 點 images[0] thumb 想開 mediaList[1] 結果落到 mediaList[0])
  // 有 item 被 probe 掉時 fallback 走 src 查找：壞掉的 startIndex 不在 mediaList 內就退一格
  if (mediaList.length !== initial.length) {
    const targetSrc = initial[startIndex]?.src;
    const found = mediaList.findIndex(m => m.src === targetSrc);
    startIndex = found >= 0 ? found : Math.max(0, Math.min(startIndex, mediaList.length - 1));
  } else {
    startIndex = Math.max(0, Math.min(startIndex, mediaList.length - 1));
  }

  // 建立 thumbnails：固定高度 + width:auto 自然比例；object-fit:contain 防裁切（避免 cover 把窄圖兩側切掉）
  thumbsEl.innerHTML = '';
  mediaList.forEach((item, i) => {
    const btn = document.createElement('button');
    btn.className = 'alb-thumb flex-shrink-0 overflow-hidden transition-opacity';
    btn.setAttribute('aria-label', `第 ${i + 1} 張，共 ${mediaList.length} 張`);
    btn.style.height = 'var(--lb-btn-h, 48px)';   // ＝左側鈕高（syncCloseBtnHeight 寫）
    const img = document.createElement('img');
    img.alt = '';
    img.draggable = false; // 防原生 image drag 干擾（拖選圖片）
    img.decoding = 'async'; // N 張縮圖同幀 decode 疊在開場動畫上＝open 卡頓的一部分
    img.style.cssText = 'height:100%;width:auto;display:block;object-fit:contain;';
    if (item.thumb) img.src = item.thumb;
    if (isSelfHostedVideo(item.videoKind)) {
      // 自架影片截幀當縮圖（cached）；還沒好前先給 16:9 黑 tile 佔位（無 src 時 width:auto 會塌 0）
      if (!item.thumb) {
        btn.style.width = '85px';
        btn.style.background = '#222';
        img.style.display = 'none';
      }
      grabHlsFrame(item.src).then(u => {
        if (!u) return;
        item.thumb = u;   // 回寫 mediaList，同 src 再開 lightbox 直接用
        img.src = u;
        img.style.display = '';
        btn.style.width = '';
        btn.style.background = '';
      });
    }
    // 縮圖 width:auto 依比例 → 載入後寬度才定；若這張是 active 需重新置中（active 永遠在正中）
    img.addEventListener('load', () => {
      if (lightboxEl.style.display !== 'none') centerActiveThumb(currentIndex, false);
    });
    btn.appendChild(img);
    btn.addEventListener('click', () => switchTo(i));
    thumbsEl.appendChild(btn);
  });

  // album 版面（縮圖 1/3 寬置中 + runway 讓 active 永遠正中 + title 縮窄）一律套用：
  // 原本只給 library album（帶 shareUrl），activities 維持寬版 → 頭尾縮圖無 runway 置不了中，
  // user 2026-07-04 要求對齊 album。必須在 renderTitle 前設好 class，marquee 才量到正確 title 寬。
  lightboxEl.classList.add('alb-album');

  // hls player 建立時要用同組 accent（renderMain 無 opts 可拿，存 module state）
  currentColor = opts.color;
  // 螢幕浮水印：只有 document 來源媒體帶 opts.watermark 才顯示（press / album 不用）
  wantWatermark = !!opts.watermark;
  if (watermarkClipEl) {
    watermarkClipEl.style.display = wantWatermark ? '' : 'none';
    if (wantWatermark) applyScreenWatermark(watermarkClipEl.querySelector('.alb-watermark'));
    else clearScreenWatermark(watermarkClipEl.querySelector('.alb-watermark'));
    if (wantWatermark && canAnimate()) hideWm();   // 跟開場的中間 item 一起揭（showItem）
  }
  // 標題 pill：仿 activities-section-btn active 樣式（vertical en+zh + 隨機旋轉 + accent bg）
  renderTitle(opts.title, opts.color);
  // 返回按鈕：底色用 caller 帶入 accent (與 title pill 同色)，隨機旋轉（每次開啟一個新角度）
  renderBackButton(opts.color);
  // Share btn：caller 帶 shareUrl（library album）才顯示，套同 accent 底色
  renderShareButton(opts.color, opts.shareUrl);
  // ref btn：跟 back btn 同 accent；無 references 時自動隱藏
  if (refUi) {
    refUi.setColor(resolvePillColor(opts.color));
    refUi.setReferences(opts.references);
  }
  // 量 logo 底邊位置 → 同步 close btn top + main padding-top（避免 zoom image 蓋到 logo）
  positionUIRelativeToLogo();

  itemSeq++; killItemTweens(); dropOld();   // 上一次開著時還在跑的換張作廢
  renderMain(startIndex);

  clearTimeout(closeHideTimer);  // fadeout 中重開：取消舊 close 的隱藏 timer，否則 300ms 後把新內容藏掉
  SCCDHelpers.releaseHover(heldBtn);
  // 開場順序（user 2026-10-26）：底部 UI／chevron／中間 item 先藏，overlay 淡入後依序進場
  entranceTl?.kill();
  const bars = [closePillEl, refUi?.btnEl?.querySelector('.lightbox-ref-btn-pill'), titleEl.querySelector('.alb-title-pill'),
    sharePillEl, thumbsEl, zoomOutBtn, zoomPctEl, zoomInBtn, fitToggleBtn];
  const fades = [prevBtn, nextBtn].map(b => b.querySelector('.icon'));
  const item = zoomImg || mainEl.firstElementChild;   // 圖＝img 本身（object-fit 框＝圖）；影片＝player／iframe
  hideLightboxEntrance([...bars, item], fades);
  lightboxEl.style.display = 'flex';
  // 中間 item 交給 showItem（跟換張同一套）；輪到它之前已換過張＝switchTo 已揭新的那張，這裡不再重揭
  const openItemSeq = itemSeq;
  entranceTl = playLightboxEntrance({ bars, fades, onItem: () => { if (itemSeq === openItemSeq) showItem(); } });
  requestAnimationFrame(() => {
    lightboxEl.style.opacity = '1';
    // 開啟即把起始縮圖定位到中央（instant，不動畫）；renderMain 當下 lightbox 還 display:none 量不到 rect
    centerActiveThumb(startIndex, false);
  });
  // enter/exit 配對走 lbEntered latch（不用 wasOpen：abort/race 情境判不準），openCount 不會卡死
  if (!lbEntered) { enterLightboxMode({ trap: lightboxEl }); lbEntered = true; }
}

// 動態量 header logo bbox：main display 區 padding-top 推到 logo 底邊以下，
// zoomStage overflow:hidden clip 防止 image 蓋 logo。為何動態：header.js scroll 切 180/100。
// shell padLightboxTops 給 lightbox root 加 1.5rem(=24px) → main container padding-top = max(0, logoBottom + GAP - 24)
// （topbar 已搬到 bottom-left，不再依賴 logo 位置；保留只給 main container paddingTop 用）
function positionUIRelativeToLogo() {
  // 手機（iPhone Photos 風格）：topbar（返回+ref+標題）改放畫面最底（縮圖列下方，見 lightbox.css @media）。
  // 大圖區只需讓開頂部 header logo（不再為頂部 topbar 預留空間）；量手機 logo 底邊當 padding-top。
  if (mainContainerEl) { mainContainerEl.style.removeProperty('padding-left'); mainContainerEl.style.removeProperty('padding-right'); }   // 先清（見下左右界；縮成手機也不殘留）
  const SHELL_PT = 24;
  // 橫向手機（高 ≤500）：高度最缺 → 上緣同桌面對齊 logo 中線，左右對稱讓開 logo（logo 右＋sm）＝圖不會疊到 logo
  //（user 2026-11-06「渲染的圖片太小」；原本 <768 走 logo 底＋16、≥768 量到藏起的桌面 logo）
  if (SCCDHelpers.isLandscapePhone()) {
    const r = document.querySelector('#header-logo-mobile')?.getBoundingClientRect();
    if (r && r.height && mainContainerEl) {
      mainContainerEl.style.paddingTop = `${Math.max(0, r.top + r.height / 2 - SHELL_PT)}px`;
      const side = `${r.right + 16}px`;
      mainContainerEl.style.setProperty('padding-left', side, 'important');
      mainContainerEl.style.setProperty('padding-right', side, 'important');
      return;
    }
  }
  if (window.innerWidth < 768) {
    const mlogo = document.querySelector('#header-logo-mobile');
    const mrect = mlogo ? mlogo.getBoundingClientRect() : null;
    const logoBottom = (mrect && mrect.height) ? mrect.bottom : 76; // fallback ≈ 手機 header 高
    if (mainContainerEl) mainContainerEl.style.paddingTop = `${logoBottom + 16}px`;
    return;
  }
  const logo = document.querySelector('#header-logo');
  if (!logo) return;
  const rect = logo.getBoundingClientRect();
  // 上緣＝logo 中線（user 2026-10-03「對齊 logo 的中間」，同 PDF viewer positionPdfStageRelativeToLogo；
  // 取代 08-24 的 logo 底＋36）。logo 沒顯示（rect 0）退回舊式 logo 底＋36。
  const top = rect.height ? rect.top + rect.height / 2 : rect.bottom + 36;
  if (!mainContainerEl) return;
  mainContainerEl.style.paddingTop = `${Math.max(0, top - SHELL_PT)}px`;
  // 左右界（user 2026-10-03「圖片最大寬度跟 pdf lightbox 一樣、到 logo 的 gap 減少」）：真桌面 lightbox.css 釘 col-4
  // （!important）→ 改取 logo 右緣與 col-4 的中點（同 library-viewer positionPdfStageRelativeToLogo）。開頭已清 inline＝
  // 量到的是 CSS 值；768–1023 無 col-4 規則（px-32 < logo 右緣）＝不動、維持 CSS。
  const col4 = parseFloat(getComputedStyle(mainContainerEl).paddingLeft) || 0;
  if (rect.width && col4 > rect.right) {
    const side = `${(rect.right + col4) / 2}px`;
    mainContainerEl.style.setProperty('padding-left', side, 'important');
    mainContainerEl.style.setProperty('padding-right', side, 'important');
  }
}

// mode3（彩色背景）：去掉三原色，pill 一律白底黑字（對比 lightbox 黑底，user 2026-06-03）
// mode1/mode2 維持 caller 帶入的 accent；lightbox 黑底永遠 → mode3 取白 pill 必定可見
function resolvePillColor(color) {
  if (document.body.classList.contains('mode-color')) return '#FFFFFF';
  return color || SCCDHelpers.ACCENT_COLORS[1];
}

function renderBackButton(color) {
  if (!closePillEl) return;
  const bg = resolvePillColor(color);
  closePillEl.style.background = bg;
  lightboxEl.style.setProperty('--lb-pill-bg', bg);   // zoom 鈕同底色（lightbox.css .lb-zoom-btn）
  // 開啟角度：返回鍵隨機、zoom 三鈕各自小角度（同 title pill 幅度）、其餘端正；走 commit 讓 hover 抽角從現角算
  lightboxEl.querySelector('.alb-close')?._arrowSpin?.commit(SCCDHelpers.getRandomRotation());
  [zoomOutBtn, zoomInBtn, fitToggleBtn].forEach(b => b?._arrowSpin?.commit(getTitleRotation()));
  [shareBtnEl, refUi?.btnEl, prevBtn, nextBtn].forEach(b => b?._arrowSpin?.commit(0));
}

// Share btn（library album 專用）：caller 帶 shareUrl 才顯示，套全站 share modal（[data-share-btn] delegation）。
// data-share-url 讓 share-modal.computeShareUrl 直接用此網址（QR + 複製），不靠 .list-item / panel 推算。
// 底色同 close/ref accent（resolvePillColor 處理 mode3 白底）；不旋轉，跟 ref btn 一致保持端正。
function renderShareButton(color, shareUrl) {
  if (!shareBtnEl || !sharePillEl) return;
  if (!shareUrl) {
    shareBtnEl.style.display = 'none';
    delete shareBtnEl.dataset.shareUrl;
    return;
  }
  shareBtnEl.style.display = '';
  shareBtnEl.dataset.shareUrl = shareUrl;
  const pillBg = resolvePillColor(color);
  sharePillEl.style.background = pillBg;
  // 分享卡片底色跟 title 渲染色一致（mode-color 下 = 白，同 title）
  shareBtnEl.dataset.shareBg = pillBg;
}

// 底部列高（--lb-btn-h）＝title pill 自然高；縮圖高＋zoom 列高跟著它（user 2026-10-21）。
// 返回／ref／分享鈕不再跟 title 同高：固定全站 icon 鈕尺寸 --lb-icon-btn（lightbox.css），topbar flex 置中＝對齊 title 中線（user 2026-10-29）
function syncCloseBtnHeight() {
  if (!closePillEl) return;
  const pill = titleEl && titleEl.querySelector('.alb-title-pill');
  if (!pill || titleEl.style.display === 'none') {
    lightboxEl.style.setProperty('--lb-btn-h', 'var(--lb-icon-btn, 44px)');
    return;
  }
  const h = /** @type {HTMLElement} */ (pill).offsetHeight;
  if (h > 0) lightboxEl.style.setProperty('--lb-btn-h', `${h}px`);
}

// title pill 專用旋轉幅度 ±3°（排除 0）— 比 SCCDHelpers.getRandomRotation(-4~6) 小，
// 寬 title pill 大角度看起來太歪（user 2026-06-03）
function getTitleRotation() {
  let r = 0;
  while (Math.round(r) === 0) r = Math.random() * 6 - 3;
  return r;
}

function renderTitle(title, color) {
  if (!title || (!title.en && !title.zh)) {
    titleEl.style.display = 'none';
    titleEl.innerHTML = '';
    syncCloseBtnHeight();
    return;
  }
  const bg = resolvePillColor(color);
  const rot = getTitleRotation();
  // pill min-height＝英中兩行高（上下字卡內距＋2 行×s 行距）：只有單語也不縮、字置中於方塊中線，左側鈕跟著不變矮（user 2026-10-21）
  // 結構：pill > window(overflow:hidden) > track(inline-block nowrap) > unit(column-flex EN+ZH)
  // marquee 動畫 track translateX，dual-copy 時 unit 整組（EN+ZH）一起捲動 = 中英字 textbox 為一個單位
  // 不是兩行各自 marquee 害 EN/ZH 互不同步
  titleEl.innerHTML = `
    <span class="alb-title-pill" style="display:inline-flex;flex-direction:column;justify-content:center;min-height:calc(10px + var(--font-size-s) * 2 * var(--line-height-s));background:${bg};color:var(--color-black);padding:var(--card-pad-s);font-weight:var(--font-weight-bold);font-size:var(--font-size-s);line-height:var(--line-height-s);transform:rotate(${rot}deg);transform-origin:center;max-width:min(40vw, 360px);box-sizing:border-box;">
      <span class="alb-title-window" style="display:block;overflow:hidden;">
        <span class="alb-title-track" style="display:inline-block;white-space:nowrap;will-change:transform;">
          <span class="alb-title-unit" style="display:inline-flex;flex-direction:column;align-items:flex-start;white-space:nowrap;vertical-align:top;">
            ${title.en ? `<span>${title.en}</span>` : ''}
            ${title.zh ? `<span>${title.zh}</span>` : ''}
          </span>
        </span>
      </span>
    </span>
  `;
  titleEl.style.display = 'block';
  requestAnimationFrame(() => {
    syncCloseBtnHeight();
    setupTitleMarquee();
  });
}

// title 文字超出 pill max-width 時 GSAP 連續 marquee：以 EN+ZH unit 整組為單位 dual-copy seamless loop
function setupTitleMarquee() {
  if (!titleEl) return;
  const win   = /** @type {HTMLElement | null} */ (titleEl.querySelector('.alb-title-window'));
  const track = /** @type {HTMLElement | null} */ (titleEl.querySelector('.alb-title-track'));
  if (!win || !track) return;
  const m = prepDualCopy(win, track, '.alb-title-unit');   // caller 可能多次 renderTitle：每次先還原單份
  if (m) playCssMarquee(track, m.distance, m.duration);
}

// ── 關閉 ────────────────────────────────────────────────────────
function closeLightbox() {
  if (!lbOpen) return;  // 已關閉/關閉中 → 不重複 exit（避免 openCount 過度遞減把 header 提早顯示）
  openSeq++;  // 讓 probe 中的 in-flight open 過期：否則它 resume 後把剛關掉的 lightbox 又顯示出來（且 lbOpen 已 false → 卡死關不了）
  lbOpen = false;
  itemSeq++; killItemTweens(); dropOld();   // 換張到一半關掉：等圖中的進場作廢、墊著的舊 item（含影片）收掉
  if (iframeEl) iframeEl.src = '';
  // 立即 destroy（不等 300ms fadeout）：影片聲音不能陪淡出
  if (hlsPlayer) { hlsPlayer.destroy(); hlsPlayer = null; }
  // 點返回／ref 鈕關＝淡出途中保持它的 hover 色（user 2026-10-21，同 header menu 鈕）；收完才放
  heldBtn = /** @type {HTMLElement | null} */ (lightboxEl.querySelector(':is(button, a):hover'));
  SCCDHelpers.holdHover(heldBtn);
  lightboxEl.style.opacity = '0';
  if (lbEntered) { exitLightboxMode(); lbEntered = false; }
  // 停 title marquee：凍在當下位置（淡出中不跳回起點）；下次開 setupTitleMarquee 會重設
  titleEl?.querySelectorAll('.alb-title-track').forEach(el => { /** @type {HTMLElement} */ (el).style.animationPlayState = 'paused'; });
  closeHideTimer = setTimeout(() => {
    SCCDHelpers.releaseHover(heldBtn);
    lightboxEl.style.display = 'none';
    mainEl.innerHTML = '';
    // 清 zoom refs（fit/drag flags 等下次 renderMain 會重置）
    zoomImg = null; zoomStage = null; isDragging = false;
    if (refUi) refUi.reset();
    document.dispatchEvent(new CustomEvent('sccd:lightbox-closed'));   // 淡出收完（library 點開列的 active 底色此時才清）
  }, 300);
  document.dispatchEvent(new CustomEvent('sccd:close-lightbox'));
}

// 給 ref btn 跳轉用（2026-07-04 起不再被 await：關閉 fadeout 與 SPA 換頁並行，統一 ref timing）
function closeLightboxAsync() {
  return new Promise(resolve => {
    closeLightbox();
    setTimeout(resolve, 300);
  });
}
