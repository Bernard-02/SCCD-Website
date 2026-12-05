import { DUR, EASE } from './motion.js';
import { sitePath } from './site-base.js';
import { navChipHidden, NAV_CHIP_SHOWN } from './scroll-animate.js';
/**
 * Video Player
 * Netflix 風格全螢幕播放器
 */

// Cache 防多次 init 累積 listener（同一個 overlay 元素上重綁多次 listener
// → 每次 click 觸發 N 次 togglePlay 偶數次就 net no-op → 「點 pause 不會 pause」成因之一）。
// 但 SPA 換頁時 main.innerHTML swap 會把 overlay 元素整個換成新的（同 id 不同 reference）→
// 舊 cached instance 指 detached 元素，openPlayer 對它 .style 無視覺效果。改用 _overlay
// reference 比對，元素更新時自動 re-init。
let _videoPlayerInstance = null;

// ── HLS (.m3u8) 支援 ──────────────────────────────────────────
// 首頁 watch 影片改用 CloudFront HLS 串流（.m3u8）。原生 <video> 只有 Safari 能直接吃 HLS，
// Chrome/Firefox/Edge 要靠 hls.js（lazy load，只在遇到 .m3u8 且瀏覽器不原生支援時才載）。
// hls.js 走 repo 本地 vendor（js/vendor/hls.min.js，同 p5.min.js 做法）：
// 2026-07-03 user 遇過 CDN 載入失敗 → 退到「m3u8 直塞 <video>」備援 → Chrome 播不了 + 快取污染連鎖。
// 非 HLS（mp4 等）維持原生 src 行為不變。
export function isHlsUrl(url) { return /\.m3u8(\?|#|$)/i.test(url || ''); }

let _hlsLoading = null;
function ensureHls() {
  if (typeof window.Hls !== 'undefined') return Promise.resolve(window.Hls);
  if (_hlsLoading) return _hlsLoading;
  _hlsLoading = new Promise(resolve => {
    const s = document.createElement('script');
    s.src = sitePath('js/vendor/hls.min.js');
    s.onload = () => resolve(window.Hls);
    s.onerror = () => resolve(null);
    document.head.appendChild(s);
  });
  return _hlsLoading;
}

// 把來源掛到 video：HLS 在非 Safari 走 hls.js，其餘（Safari HLS / mp4）走原生 src。
// 用 video._srcUrl 記號避免重複掛（hls.js attach 後 video.src 變 blob:，不能拿 video.src 比對）。
//
// ⚠️ 播放刻意「不」設 crossOrigin（維持 no-cors）：S3 對不帶 Origin 的請求不回 CORS header，
// 該回應會進瀏覽器快取；若播放改 CORS 模式會讀到這種舊快取直接 blocked（user 2026-07-03 踩到，
// 連 WATCH 都播不了）。no-cors 播放不檢查 ACAO，吃到哪種快取都能播。
// 需要 canvas 讀 pixel 的截幀走 forceHls + bustQuery（見 grabHlsFrame），跟播放的 URL 空間完全分開。
//
// opts.forceHls：即使瀏覽器原生支援 HLS（新版桌面 Chrome / Safari）也強制走 hls.js/MSE
//（MSE 餵的 video 畫 canvas 不會 taint，且 XHR 可改寫 URL）。
// opts.bustQuery：附加到 hls.js 每個請求（manifest + segments）的 query，
// 讓截幀請求的快取 key 與播放（no-cors、無 query）永不重疊 → 不受污染也不會污染。
export async function attachVideoSource(video, url, { forceHls = false, bustQuery = '' } = {}) {
  if (!url || video._srcUrl === url) return;
  detachVideoSource(video);
  video._srcUrl = url;
  if (isHlsUrl(url) && (forceHls || !video.canPlayType('application/vnd.apple.mpegurl'))) {
    const Hls = await ensureHls();
    // 載入期間若已被換掉/清掉就放棄
    if (video._srcUrl !== url) return;
    if (Hls && Hls.isSupported()) {
      const hls = new Hls(bustQuery ? {
        xhrSetup: (xhr, u) => xhr.open('GET', u + (u.includes('?') ? '&' : '?') + bustQuery, true),
      } : undefined);
      hls.loadSource(url);
      hls.attachMedia(video);
      video._hls = hls;
      return;
    }
  }
  video.src = url;          // Safari HLS / mp4 / hls.js 不可用的退路
  video.preload = 'auto';
  video.load();
}

export function detachVideoSource(video) {
  if (video._hls) { try { video._hls.destroy(); } catch (_) {} video._hls = null; }
  video.removeAttribute('src');
  video._srcUrl = null;
  try { video.load(); } catch (_) {}
}

// 直連影片檔（S3/CloudFront 上傳的 mp4 等）：免轉 HLS，原生 <video> 直接播。
// 短片用不到 HLS 的自動切畫質（我們的 m3u8 也是單畫質），mp4 體感相同又免轉檔（user 2026-07-17）。
export function isDirectVideoUrl(url) { return /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(url || ''); }

// videoKind 需走「自製 <video> 播放器 + 截幀縮圖」的種類（相對 yt 的 iframe）。
// 'hls'=m3u8 串流、'file'=直連 mp4 等；兩者播放/截幀共用同一套（attachVideoSource / grabHlsFrame 內部再依 isHlsUrl 分流）。
export const isSelfHostedVideo = (kind) => kind === 'hls' || kind === 'file';

// 影片 UI 各塊的隨機傾角（整數，跟 exclude 已用角度差 ≥2°）；lightbox-video.js 共用
export function randRot(exclude = [], min = -4, max = 6) {
  let r;
  do { r = Math.round(Math.random() * (max - min) + min); }
  while (exclude.some(e => Math.abs(e - r) < 2));
  return r;
}

// ── 後台影片連結 → lightbox media item ────────────────────────────
// .m3u8 → videoKind:'hls'、直連 mp4 等 → videoKind:'file'（皆自製 UI + canvas 截幀縮圖）；
// 認得出 YouTube id → yt embed（iframe + yt 官方縮圖）；皆非 → null（照舊丟掉）。
// activities / album / library-panels 共 5 處 normalize 統一走這裡。
export function videoMediaFromUrl(url, fallbackThumb = '') {
  if (!url || typeof url !== 'string') return null;
  url = url.trim();
  if (isHlsUrl(url)) return { type: 'video', videoKind: 'hls', src: url, thumb: fallbackThumb };
  if (isDirectVideoUrl(url)) return { type: 'video', videoKind: 'file', src: url, thumb: fallbackThumb };
  const vid = url.match(/(?:v=|youtu\.be\/)([^&?/]+)/)?.[1];
  return vid
    ? { type: 'video', videoKind: 'yt', src: `https://www.youtube.com/embed/${vid}`, thumb: `https://img.youtube.com/vi/${vid}/hqdefault.jpg` }
    : null;
}

// ── m3u8 截幀當縮圖 ──────────────────────────────────────────────
// 自架影片沒有 YouTube 那種現成縮圖 → 隱藏 video 掛串流、seek 挑非黑幀、canvas 截 JPEG dataURL。
// 一律 forceHls（MSE 餵的 video 畫 canvas 不 taint）+ bustQuery（請求 URL 加 query，
// 與播放 no-cors 的快取 key 分離 → 免疫「無 header 舊快取」污染，見 attachVideoSource 註解）。
// S3 已開 CORS（ACAO:*，2026-07-03 驗證），hls.js 的 CORS XHR 才拿得到資料。
// ponytail: 每支影片要先抓 manifest + 一小段 segment（幾百 KB）才有縮圖；影片多到有感時後台補縮圖欄位覆蓋。
const _frameCache = new Map();
// localStorage 持久層：重新整理/換頁不用重抓 segment（每張 ~30KB dataURL，影片少沒量的問題）
// v2：加入防黑幀重試後 bump，讓 v1 可能存到的黑幀失效重抓
const FRAME_LS_PREFIX = 'sccd-hls-frame:v2:';
function lsGetFrame(url) {
  try { return localStorage.getItem(FRAME_LS_PREFIX + url); } catch (_) { return null; }
}
function lsSetFrame(url, dataUrl) {
  try { localStorage.setItem(FRAME_LS_PREFIX + url, dataUrl); } catch (_) { /* 滿了就算了，退回 in-memory */ }
}
export function grabHlsFrame(url) {
  if (_frameCache.has(url)) return _frameCache.get(url);
  const stored = lsGetFrame(url);
  if (stored) {
    const p = Promise.resolve(stored);
    _frameCache.set(url, p);
    return p;
  }
  const promise = new Promise(resolve => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';
    video.preload = 'auto';
    let done = false;
    const finish = result => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      detachVideoSource(video);
      resolve(result);
    };
    // 網路慢/掛掉的保險絲；hls.js 的載入錯誤不會 fire video error event，靠這條收尾
    const timer = setTimeout(() => finish(null), 15000);

    // 防黑幀（仿影音平台「挑有內容的畫面」）：截到的畫面近全黑 → 換下一個時間點重截。
    // 縮到 32×18 取像素平均亮度，< 18/255 視為黑（片頭黑幕/淡入都會中）
    function isNearlyBlack(v) {
      const c = document.createElement('canvas');
      c.width = 32; c.height = 18;
      const ctx = c.getContext('2d');
      ctx.drawImage(v, 0, 0, 32, 18);
      const d = ctx.getImageData(0, 0, 32, 18).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += (d[i] + d[i + 1] + d[i + 2]) / 3;
      return sum / (d.length / 4) < 18;
    }

    let candidates = [1];      // 待嘗試時間點；loadedmetadata 後依片長展開
    let seekPending = false;   // seek 進行中先不 draw（canplay/seeked 雙 listener 防重入）
    const seekNext = () => {
      seekPending = true;
      try { video.currentTime = candidates.shift(); } catch (_) { seekPending = false; }
    };
    const tryDraw = () => {
      if (done || seekPending || !video.videoWidth || video.readyState < 2) return;
      try {
        if (isNearlyBlack(video) && candidates.length) { seekNext(); return; }
        const canvas = document.createElement('canvas');
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d').drawImage(video, 0, 0);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.7);
        lsSetFrame(url, dataUrl);
        finish(dataUrl);
      } catch (_) { finish(null); }  // canvas taint 等 → 無縮圖，consumer 自留 fallback
    };
    video.addEventListener('error', () => finish(null));
    // 首選 1s（避開全黑首幀常態），黑幀再退 10% / 25% / 50% 片長處
    video.addEventListener('loadedmetadata', () => {
      const dur = Number.isFinite(video.duration) ? video.duration : 0;
      candidates = dur > 4 ? [Math.min(1, dur / 2), dur * 0.1, dur * 0.25, dur * 0.5] : [dur / 2 || 1];
      seekNext();
    });
    video.addEventListener('seeked', () => { seekPending = false; tryDraw(); });
    video.addEventListener('canplay', tryDraw);
    // crossOrigin 只是 hls.js 載入失敗退到原生 src 時的最後保險（Safari 原生 HLS 可 CORS 截幀）。
    // 直連 mp4 走原生 src（isHlsUrl=false，bustQuery 不生效）→ 手動附加 query，讓截幀（CORS）的
    // 快取 key 與播放（no-cors）分離，免疫「無 CORS header 舊快取」污染（同 hls 的 bustQuery 思路）。
    const grabUrl = isHlsUrl(url) ? url : `${url}${url.includes('?') ? '&' : '?'}sccdthumb=1`;
    attachVideoSource(video, grabUrl, { forceHls: true, bustQuery: 'sccdthumb=1' });
  });
  _frameCache.set(url, promise);
  return promise;
}

// render 完呼叫：把容器內 img[data-hls-thumb]（gallery tile / album 卡疊圖）補上截幀結果
export function hydrateHlsThumbs(root) {
  root.querySelectorAll('img[data-hls-thumb]').forEach(img => {
    const url = img.getAttribute('data-hls-thumb');
    img.removeAttribute('data-hls-thumb');  // 防重複處理
    grabHlsFrame(url).then(dataUrl => {
      if (!dataUrl) return;
      img.src = dataUrl;
      img.style.display = '';
      // 佔位黑底一併清掉：gallery hover 是旋轉「img 本身」（wrapper 不轉），
      // 佔位 bg 留著會在 img 微旋轉時從四角露出黑邊
      if (img.parentElement) img.parentElement.style.background = '';
    });
  });
}

/**
 * @param {string} videoUrl
 * @param {{ getCardRect?: () => DOMRect, onCloseAnimComplete?: () => void, freezeCard?: (frozen: boolean) => void, getCardBg?: () => string, getCardRadius?: () => string }} [opts]
 */
export function initVideoPlayer(videoUrl, { getCardRect, onCloseAnimComplete, freezeCard, getCardBg, getCardRadius } = {}) {
  const overlay       = document.getElementById('video-player-overlay');
  if (_videoPlayerInstance && _videoPlayerInstance._overlay === overlay) return _videoPlayerInstance;
  const video         = /** @type {HTMLVideoElement | null} */ (document.getElementById('video-player'));
  const playBtn       = document.getElementById('video-play-btn');
  const muteBtn        = document.getElementById('video-mute-btn');
  const volumeWrap     = document.getElementById('video-volume-wrap');
  const volumeTrack    = document.getElementById('video-volume-track');
  const volumeFill     = document.getElementById('video-volume-fill');
  const volumeThumb    = document.getElementById('video-volume-thumb');
  const timeEl        = document.getElementById('video-time');
  const progressTrack = document.getElementById('video-progress-track');
  const progressFill  = document.getElementById('video-progress-fill');
  const progressThumb = document.getElementById('video-progress-thumb');
  const controls      = document.getElementById('video-controls');
  const closeBtn      = document.getElementById('video-close-btn');
  const fullscreenBtn = document.getElementById('video-fullscreen-btn');
  const seekBackBtn   = document.getElementById('video-seek-back');
  const seekFwdBtn    = document.getElementById('video-seek-fwd');
  const mobileCloseBtn = document.getElementById('video-mobile-close-btn');

  if (!overlay || !video) return;

  const isMobile = () => window.innerWidth < 768;
  // 影片框上限 [寬, 高]（user 2026-12-04）：直向手機左右留白＝左上返回鍵離邊（index.html #video-mobile-close-btn left:1rem）；
  // 橫向手機＝頂對齊右上返回鍵離頂 24（landscape.css）、上下各 24、左右各讓出返回鍵那欄（24＋44＋sm 16）＝不壓鍵、置中，等比縮
  const videoFrame = () => SCCDHelpers.isLandscapePhone() ? ['calc(100vw - 168px)', 'calc(100svh - 48px)']
    : isMobile() ? ['calc(100vw - 2rem)', '100svh'] : ['95%', '90svh'];

  const uiBlocks = [
    document.getElementById('video-block-close'),
    document.getElementById('video-block-center'),
    document.getElementById('video-block-fullscreen'),
  ].filter(Boolean);

  function applyIconColor(color) {
    // 進度條/音量條 user 指定：track + fill + thumb 全部同色（單一連續黑線），
    // 位置由 thumb 上下伸出 5px 視覺呈現（thumb 14px 高，track 4px）
    if (progressFill)  progressFill.style.background  = color;
    if (progressThumb) progressThumb.style.background = color;
    if (progressTrack) progressTrack.style.background = color;
    if (volumeFill)    volumeFill.style.background    = color;
    if (volumeThumb)   volumeThumb.style.background   = color;
    if (volumeTrack)   volumeTrack.style.background   = color;
    [playBtn, muteBtn, seekBackBtn, seekFwdBtn, fullscreenBtn, closeBtn].forEach(btn => {
      if (btn) btn.style.color = color;
    });
    if (timeEl) timeEl.style.color = color;
  }

  applyIconColor('#000');

  // ── 預載入影片（不顯示 overlay、不播放）──────────────
  // 在 cover 動畫啟動時呼叫，讓 video 在 cover 期間 buffer 資料；
  // openPlayer 時 .play() 直接吃 buffered 資料，黑色過渡縮到 <100ms
  // url：singleton 共用一個播放器，首頁多則影片 news 每次開帶自己的網址（不帶＝沿用上一支）
  function preloadVideo(url) {
    if (url) videoUrl = url;
    // HLS 走 hls.js、其餘原生；attachVideoSource 內有 _srcUrl 記號，重複呼叫不會重掛
    attachVideoSource(video, videoUrl);
  }

  // ── 開啟播放器 ──────────────────────────────────────────
  function openPlayer({ accentColor = SCCDHelpers.ACCENT_COLORS[1], url = '' } = {}) {
    if (url) videoUrl = url;
    // 全部三原色（綠/粉/藍）底色一律配黑色 icon
    const uiIconColor = '#000';
    attachVideoSource(video, videoUrl); // 萬一沒 preload 也 fallback（_srcUrl 記號避免重掛）
    overlay.style.display = 'flex';
    document.body.style.overflow = 'hidden';
    // html { scrollbar-gutter: stable } 保留 10px gutter；overlay fixed inset:0 蓋不到，
    // 預設 track 白色會在 overlay 右側露出。把 html bg 染黑讓 gutter 條隱形
    document.documentElement.style.backgroundColor = 'var(--color-black)';

    // 手機：用瀏覽器原生 video UI、video 框見 videoFrame、custom controls 隱藏、左上顯示返回鍵
    // 桌面：保留現有 custom controls 流程（accent 色塊 + 自定按鈕）
    const [frameW, frameH] = videoFrame();
    video.style.width = frameW;
    video.style.maxHeight = frameH;
    video.style.margin = SCCDHelpers.isLandscapePhone() ? '24px 0 auto' : '';   // 橫向手機頂對齊返回鍵（overlay 是置中的 flex column）
    if (isMobile()) {
      video.controls = true;
      controls.style.display = 'none';
      if (mobileCloseBtn) {
        mobileCloseBtn.style.background = accentColor;
        // 同 footer / WATCH 卡片：getRandomRotation 範圍 -4~6 排除 0
        const rot = SCCDHelpers.getRandomRotation();
        mobileCloseBtn.style.transform = `rotate(${rot}deg)`;
        mobileCloseBtn.style.display = 'flex';
      }
    } else {
      video.controls = false;
      // 不能寫 '' 清 inline style — HTML 原本就是 inline `display: flex`，
      // 清空會 fallback 成 block 讓三個 block 垂直堆疊
      controls.style.display = 'flex';
      // 矮橫向（user 2026-07-10）：保留 control bar + 全螢幕，但返回鍵改用常駐 mobileCloseBtn
      // （landscape.css 釘右上、箭頭轉 →，對齊全站 slide-in 返回鍵）、controls 內返回塊藏掉——
      // controls 3s 自動隱藏，返回鍵常駐才不用先喚出 bar 才能關。
      const isShortLandscape = SCCDHelpers.isLandscapeGate();
      const closeBlock = document.getElementById('video-block-close');
      if (isShortLandscape) {
        if (closeBlock) closeBlock.style.display = 'none';
        if (mobileCloseBtn) {
          mobileCloseBtn.style.background = accentColor;
          const rot = SCCDHelpers.getRandomRotation();
          mobileCloseBtn.style.transform = `rotate(${rot}deg)`;
          mobileCloseBtn.style.display = 'flex';
        }
      } else {
        if (closeBlock) closeBlock.style.display = 'flex';
        if (mobileCloseBtn) mobileCloseBtn.style.display = 'none';
      }
      // 三個矩形區塊各自設背景色
      uiBlocks.forEach(block => { if (block) block.style.background = accentColor; });
      applyIconColor(uiIconColor);
      updatePlayIcon();
      updateVolumeUI();
      hideControls();
    }
    // 黑圈滿版後影片 clip-reveal 進場（四向隨機，user 2026-10-03）；closePlayer 沿同方向滑出。
    // 遮罩＝影片框，框要貼齊畫面比例：只靠 width＋object-fit contain 會有 letterbox、框比畫面大＝看起來整個畫面在擦
    const reveal = () => {
      if (overlay.style.display === 'none') return;   // metadata 晚到時已關閉
      const r = video.videoWidth / video.videoHeight;
      video.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
      video.style.width = `min(${frameW}, calc(${frameH} * ${r}))`;
      video._enterDir = randDir();
      gsap.fromTo(video, navChipHidden(video, video._enterDir),
        { ...NAV_CHIP_SHOWN, duration: DUR.medium, ease: EASE.enter, overwrite: true });
    };
    if (video.readyState >= 1) reveal(); else video.addEventListener('loadedmetadata', reveal, { once: true });
    video.play();
  }

  // ── 關閉播放器 ──────────────────────────────────────────
  let closing = false;   // 影片滑出期間 overlay 還在：擋 Esc / ended / 點影片重入
  function closePlayer() {
    if (closing) return;
    video.pause();
    clearTimeout(hideTimer);
    if (document.fullscreenElement) document.exitFullscreen?.();
    // 手機原生 controls / 返回鍵還原
    video.controls = false;
    if (mobileCloseBtn) mobileCloseBtn.style.display = 'none';

    // 凍住卡片：收合期間卡片若繼續 float，黑圈會收到「收合開始那刻的舊位置」、卡片卻漂走 → 收完瞬移/重影
    // （user 2026-06-08）。凍在當前位置 → getCardRect 擷取的就是黑圈收合終點＝卡片實際位置，對齊不跳。
    freezeCard?.(true);
    const rect = getCardRect?.();
    if (!rect || typeof gsap === 'undefined') {
      detachVideoSource(video);
      overlay.style.display = 'none';
      document.body.style.overflow = '';
      document.documentElement.style.backgroundColor = '';
      freezeCard?.(false);
      return;
    }

    closing = true;
    // 自製 ui bar 與影片同拍：各塊沿自己進場方向 clip-reveal 滑出（user 2026-10-03）；bar 已自動藏起則 no-op
    hideControls();

    // 影片先沿進場方向 clip-reveal 滑出（黑底照舊蓋著），滑完外層黑圈才收（user 2026-10-03）
    gsap.to(video, { ...navChipHidden(video, video._enterDir || 'bottom'), duration: DUR.medium, ease: EASE.exit, overwrite: true, onComplete: () => shrinkToCard(rect) });
  }

  function shrinkToCard(rect) {
    const vW = window.innerWidth, vH = window.innerHeight;
    const cardCx = rect.left + rect.width / 2;
    const cardCy = rect.top + rect.height / 2;
    const maxDist = Math.max(...[[0,0],[vW,0],[0,vH],[vW,vH]].map(([cx,cy]) => Math.hypot(cx - cardCx, cy - cardCy)));
    const fromScale = (maxDist / (rect.width / 2)) * 2.2;

    // 收合 clone 起始黑（影片底色），縮回時 fade 成卡片當前底色（inverse=白 / standard=黑 / mode3=theme-fg）
    // → user 要「回去時是卡片色」（mode2 白）。之前白收合會重影是因卡片收合期間仍 float、黑圈收到舊位置，
    // 已用上方 freezeCard 凍住卡片對齊解掉，故可安全 fade 回卡片色。
    const cardBg = getCardBg?.() || '#000';
    const clone = document.createElement('div');
    clone.style.cssText = `position:fixed; left:${cardCx}px; top:${cardCy}px; width:${rect.width}px; height:${rect.height}px; margin-left:${-rect.width/2}px; margin-top:${-rect.height/2}px; background:var(--color-black); border-radius:${getCardRadius?.() || '50%'}; z-index:10001; transform:scale(${fromScale}); transform-origin:center center;`;   // 形狀跟卡：圓卡 50%、首頁影片 news banner 方（index-marquee getCardRadius）
    document.body.appendChild(clone);

    overlay.style.display = 'none';
    document.body.style.overflow = '';

    gsap.to(clone, {
      scale: 1, backgroundColor: cardBg, duration: DUR.medium, ease: EASE.enter,
      onComplete: () => {
        closing = false;
        clone.remove();
        detachVideoSource(video);
        // 黑色 clone 完全縮回後才恢復 html bg，避免 gutter 條閃白
        document.documentElement.style.backgroundColor = '';
        freezeCard?.(false); // 收合完還原 float
        onCloseAnimComplete?.();
      }
    });
  }

  // ── 控制列自動隱藏 ──────────────────────────────────────

  // hero clip-reveal（滑動＋遮罩，同全站 nav chip / lightbox 影片 UI）：rotation 寫 block 自身 transform
  // （靜止傾角、reveal 期間不變），動畫量是獨立的 translate 屬性 + clipPath（兩者共存不打架，見 scroll-animate nav chip 註）。
  // navChipHidden 依 dir + 當前 rotation 算隱藏態（沿旋轉軸位移 + 方向 inset）。
  // 三塊都四向隨機、每次顯示重抽（user 2026-11-21 全站四向；原本中間 bar 限上下＝嫌寬 bar 左右滑距離太遠）
  const ALL_DIRS   = ['top', 'bottom', 'left', 'right'];

  function randDir() { return ALL_DIRS[Math.floor(Math.random() * ALL_DIRS.length)]; }

  let isVisible = false;
  let hideTimer;

  function showControls() {
    if (closing) return;   // 滑出中移滑鼠不要把 bar 叫回來
    clearTimeout(hideTimer);
    controls.style.pointerEvents = 'auto';
    gsap.set(controls, { opacity: 1 });

    if (!isVisible) {
      isVisible = true;
      const usedRots = [];
      uiBlocks.forEach((block) => {
        const dir = randDir();
        // 中間 bar 小傾角 ±2°：認 id 不認 index（uiBlocks 有 filter(Boolean)，缺 close 塊時 index 1 會指到全螢幕塊）
        const rot = block.id === 'video-block-center' ? randRot(usedRots, -2, 2) : randRot(usedRots);
        usedRots.push(rot);
        block.style.transform = `rotate(${rot}deg)`;   // 靜止傾角；navChipHidden 讀它算沿旋轉軸位移
        block._enterDir = dir;                          // hideControls 沿同方向滑回（出場＝進場反向）
        gsap.fromTo(block,
          navChipHidden(block, dir),
          { ...NAV_CHIP_SHOWN, duration: DUR.base, ease: EASE.enter, overwrite: true }
        );
      });
    }
    hideTimer = setTimeout(hideControls, 3000);
  }

  function hideControls() {
    // 無操作隱藏：進場 clip-reveal 的反向（每個 block 沿進場方向滑出＋遮罩），只在顯示中才播。
    if (isVisible) {
      uiBlocks.forEach(block => {
        const dir = block._enterDir;
        if (!dir) return;
        gsap.to(block, { ...navChipHidden(block, dir), duration: DUR.base, ease: EASE.exit, overwrite: true });
      });
    }
    controls.style.pointerEvents = 'none';
    isVisible = false;
  }

  // 初始化（clipPath inset(0)＝未 reveal 前的靜止全顯態；rotation 由 showControls 寫 inline transform、這裡不設避免 GSAP 佔用 transform）
  gsap.set(controls, { opacity: 0 });
  gsap.set(uiBlocks, { clipPath: 'inset(0% 0% 0% 0%)' });

  // 按鈕永遠可點擊（即使 controls 容器 pointer-events: none）
  [playBtn, muteBtn, seekBackBtn, seekFwdBtn, fullscreenBtn, closeBtn].forEach(btn => {
    if (btn) btn.style.pointerEvents = 'auto';
  });
  if (progressTrack) progressTrack.style.pointerEvents = 'auto';
  if (volumeTrack) volumeTrack.style.pointerEvents = 'auto';

  overlay.addEventListener('mousemove', showControls);
  overlay.addEventListener('touchstart', showControls);
  // click 時也觸發 showControls（避免靜止不動時 controls 消失後點不到）
  overlay.addEventListener('click', showControls);

  // ── 點擊影片本身 播放/暫停 ────────────────────────────
  video.addEventListener('click', togglePlay);

  // ── 播放/暫停 ──────────────────────────────────────────
  function togglePlay() {
    if (closing) return;   // 滑出中點影片/按空白鍵不要又播起來
    if (video.paused) { video.play(); } else { video.pause(); }
    updatePlayIcon();
    showControls();
  }

  function updatePlayIcon() {
    const icon = playBtn?.firstElementChild;
    if (!icon) return;
    // size 由 lightbox.css（影片 UI icon 28）控制（兩態同 tier，避免 toggle 時 container 高度跳動）
    icon.className = video.paused ? 'icon icon-play' : 'icon icon-pause';
  }

  playBtn.addEventListener('click', (e) => { e.stopPropagation(); togglePlay(); });
  video.addEventListener('play',  updatePlayIcon);
  video.addEventListener('pause', updatePlayIcon);

  // ── 往前/往後 10s ──────────────────────────────────────
  seekBackBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    video.currentTime = Math.max(0, video.currentTime - 10);
    showControls();
  });
  seekFwdBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    video.currentTime = Math.min(video.duration || 0, video.currentTime + 10);
    showControls();
  });

  // ── 進度條（YT-style drag：drag 期間只更新視覺，mouseup 才 seek video）─────
  let dragging = false;
  let dragPct = 0;
  let rafPending = false;
  video.addEventListener('timeupdate', () => {
    if (dragging) return; // drag 期間 timeupdate 不能跟 visual update 搶 progressFill width
    if (rafPending || !video.duration) return;
    rafPending = true;
    requestAnimationFrame(() => {
      const pct = (video.currentTime / video.duration) * 100;
      progressFill.style.width = `${pct}%`;
      const remaining = video.duration - video.currentTime;
      timeEl.textContent = formatTime(remaining);
      rafPending = false;
    });
  });

  function computePct(e, track) {
    const rect = track.getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  }

  // drag 期間直接寫 progressFill width（不 seek video）→ 視覺即時、無 seek lag
  function visualUpdateProgress(pct) {
    progressFill.style.width = `${pct * 100}%`;
    if (video.duration && timeEl) {
      const remaining = (1 - pct) * video.duration;
      timeEl.textContent = formatTime(remaining);
    }
  }

  progressTrack.addEventListener('mousedown', (e) => {
    dragging = true;
    dragPct = computePct(e, progressTrack);
    visualUpdateProgress(dragPct);
    showControls();
  });

  // ── 音量 slider（hover expand + drag；thumb 預設 opacity:0，hover 才浮現）─────
  let volumeExpanded = false;
  volumeWrap?.addEventListener('mouseenter', () => {
    // 音量↔slider 間距掛 track margin（不用 gap）：收起寬 0 時間距一起收（lightbox.css）
    if (volumeTrack) { volumeTrack.style.width = '80px'; volumeTrack.style.marginLeft = '20px'; }
    if (volumeThumb) volumeThumb.style.opacity = '1';
    volumeExpanded = true;
  });
  volumeWrap?.addEventListener('mouseleave', () => {
    if (volumeTrack && !volDragging) { volumeTrack.style.width = '0'; volumeTrack.style.marginLeft = '0'; }
    if (volumeThumb && !volDragging) volumeThumb.style.opacity = '0';
    volumeExpanded = false;
  });

  let volDragging = false;
  let volDragPct = 1;
  // 音量拖曳即時套用（不像進度條要等放開才 seek）：icon 三態跟著 thumb 換
  function visualUpdateVolume(pct) {
    if (volumeFill) volumeFill.style.width = `${pct * 100}%`;
    video.volume = pct;
    video.muted = pct === 0;
    updateMuteIcon();
  }

  volumeTrack?.addEventListener('mousedown', (e) => {
    volDragging = true;
    volDragPct = computePct(e, volumeTrack);
    visualUpdateVolume(volDragPct);
    showControls();
  });

  // 共用 mousemove / mouseup：進度條 drag 期間只更新視覺、釋放才 seek；音量 drag 期間即時套用
  document.addEventListener('mousemove', (e) => {
    if (dragging) {
      dragPct = computePct(e, progressTrack);
      visualUpdateProgress(dragPct);
    }
    if (volDragging) {
      volDragPct = computePct(e, volumeTrack);
      visualUpdateVolume(volDragPct);
    }
  });
  document.addEventListener('mouseup', () => {
    if (dragging) {
      dragging = false;
      if (video.duration) video.currentTime = dragPct * video.duration;
    }
    if (volDragging) {
      volDragging = false;
      // mouseup 若已不在 wrap 內就收回 slider + thumb
      if (!volumeExpanded) {
        if (volumeTrack) { volumeTrack.style.width = '0'; volumeTrack.style.marginLeft = '0'; }
        if (volumeThumb) volumeThumb.style.opacity = '0';
      }
    }
  });

  muteBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    video.muted = !video.muted;
    updateMuteIcon();
    updateVolumeUI();
    showControls();
  });

  function updateVolumeUI() {
    const pct = video.muted ? 0 : video.volume * 100;
    if (volumeFill) volumeFill.style.width = `${pct}%`;
    updateMuteIcon();
  }

  function updateMuteIcon() {
    const icon = /** @type {HTMLElement | null | undefined} */ (muteBtn?.firstElementChild);
    if (!icon) return;
    // mute / volume-half / volume 三態自製 SVG（size 由 lightbox.css 控）
    if (video.muted || video.volume === 0) {
      icon.className = 'icon icon-mute';
    } else if (video.volume < 0.5) {
      icon.className = 'icon icon-volume-half';
    } else {
      icon.className = 'icon icon-volume';
    }
    icon.style.fontSize = '';
  }

  // ── 全螢幕 ─────────────────────────────────────────────
  fullscreenBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!document.fullscreenElement) {
      video.requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
    showControls();
  });

  // （原本 fullscreenchange 會把鈕換成 FA compress icon——但全螢幕的是 video 元素本身、
  //   顯示瀏覽器原生 UI，自製控制列不在全螢幕層裡，換圖永遠沒人看得到 → 2026-09-15 拆除，鈕恆為 expand）

  // ── 關閉 ───────────────────────────────────────────────
  closeBtn?.addEventListener('click', (e) => { e.stopPropagation(); closePlayer(); });
  mobileCloseBtn?.addEventListener('click', (e) => { e.stopPropagation(); closePlayer(); });

  // ── 鍵盤 ───────────────────────────────────────────────
  document.addEventListener('keydown', (e) => {
    if (overlay.style.display === 'none') return;
    if (e.key === 'Escape') closePlayer();
    if (e.key === ' ') { e.preventDefault(); togglePlay(); }
    if (e.key === 'ArrowLeft')  { video.currentTime = Math.max(0, video.currentTime - 10); showControls(); }
    if (e.key === 'ArrowRight') { video.currentTime = Math.min(video.duration || 0, video.currentTime + 10); showControls(); }
  });

  // ── 影片結束 ───────────────────────────────────────────
  // 自動關閉 player 回首頁
  video.addEventListener('ended', () => {
    closePlayer();
  });

  // ── 格式化時間 ─────────────────────────────────────────
  function formatTime(s) {
    const m = Math.floor(s / 60);
    const sec = Math.floor(s % 60);
    return `${m}:${sec.toString().padStart(2, '0')}`;
  }

  _videoPlayerInstance = { openPlayer, preloadVideo, _overlay: overlay };
  return _videoPlayerInstance;
}
