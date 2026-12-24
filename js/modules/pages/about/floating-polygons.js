import { registerPageCleanup } from '../../ui/page-cleanup.js';
import { registerPageExit } from '../../ui/page-exit.js';
import { DUR, EASE } from '../../ui/motion.js';

/**
 * About 浮動 RGB 多邊形層（取代舊封鎖綫）
 *
 * - 三個形狀一色一個（綠/粉/藍），畫在一張滿版 fixed 的 WebGL canvas 上；形狀=3~8 邊多邊形或圓（1/4 機率）
 * - mode1 multiply / mode2 screen：交疊處自然混色（pathfinder 觀感）
 * - mode3 XOR 填色（2026-08-11 由 stroke 線框改）：每形實心填 --theme-fg-inverse（與內文反色，突出主色元件），
 *   只畫「恰好一形蓋到」的地方 → 交疊區透明、透出背景色；分開即還原
 * - 漂浮：heading 隨 sin 緩慢轉向 → 曲線路徑
 * - 反彈：形狀「中點」碰到視窗邊界就反射 heading 彈回（不 wrap、不從對側進來）
 * - section / division tab 切換（anchornav:active）→ 邊數/大小 morph + 移動方向隨機重擲
 *
 * 為什麼畫在 canvas（2026-12-04 手機效能量測；原本是三張滿版 SVG＋mix-blend-mode）：SVG 版每一幀改 <path> 的 transform 屬性
 * ＝整頁的樣式→排版→繪製紀錄→合成層整理每幀重跑一次（4 倍降速每幀多 5～12ms、Vision 區主執行緒直接滿載）。canvas 每幀只有
 * 幾十個 GL 呼叫、不碰 DOM＝每幀多 1～2ms。試過「每形一張小 SVG、CSS transform 搬」：Chrome 照樣每幀整理合成層（多 2.5～6ms），
 * 三形之間的混色還得靠合成器的 mix-blend-mode（各家實作不一）→ 混色乾脆在 canvas 裡自己算
 */

// 幾何＝8 段三次貝茲的控制點（不是多邊形頂點）：圓＝標準 kappa 弧＝**真圓**（user 2026-08-10
// 打回 24 邊形近似圓）；多邊形＝直線段（控制點取弦上 1/3、2/3 共線）。段數固定＝每個形狀都是 48 個數字，
// 圓↔多邊形才能逐個數字內插 morph。畫的時候每段再切 STEPS 段直線（共 192 邊：3 倍螢幕上半徑 600px 的圓，弦離弧不到 0.1px。
// 64 邊試過＝0.7px，圓看得出一段一段）
const SEGS = 8;
const KAPPA = (4 / 3) * Math.tan(Math.PI / (2 * SEGS)); // 45° 弧控制點距 ≈ 0.2652R
const STEPS = 24;
const FAN = 2 + SEGS * STEPS;   // 一個形狀的 TRIANGLE_FAN 頂點數：扇心＋起點＋192

// sides 邊形（中心 0,0；角度/半徑抖動讓形狀不規則）；sides=0 代表真圓。
// 回傳 8 段貝茲：每段 [c1x, c1y, c2x, c2y, px, py]（兩個控制點＋終點；起點=上一段終點）
function genShape(sides, R) {
  const out = new Float32Array(SEGS * 6);
  const put = (i, c1, c2, p) => out.set([c1[0], c1[1], c2[0], c2[1], p[0], p[1]], i * 6);
  if (!sides) {
    const r = R * 0.92;
    for (let i = 0; i < SEGS; i++) {
      const a0 = (i / SEGS) * Math.PI * 2;
      const a1 = ((i + 1) / SEGS) * Math.PI * 2;
      put(i,
        [Math.cos(a0) * r - Math.sin(a0) * KAPPA * r, Math.sin(a0) * r + Math.cos(a0) * KAPPA * r],
        [Math.cos(a1) * r + Math.sin(a1) * KAPPA * r, Math.sin(a1) * r - Math.cos(a1) * KAPPA * r],
        [Math.cos(a1) * r, Math.sin(a1) * r]);
    }
  } else {
    const verts = [];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 + (Math.random() - 0.5) * (Math.PI / sides);
      const r = R * (0.72 + Math.random() * 0.28);
      verts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    const at = (i) => verts[Math.floor((i * sides) / SEGS) % sides];
    for (let i = 0; i < SEGS; i++) {
      const a = at(i), b = at(i + 1);
      put(i,
        [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3],
        [a[0] + (b[0] - a[0]) * 2 / 3, a[1] + (b[1] - a[1]) * 2 / 3],
        b);
    }
  }
  return out;
}

// 貝茲 → 扇形頂點（扇心＝形狀中心：頂點本來就繞中心排一圈，三角不會互疊）。out 長度 FAN*2
function tessellate(seg, out) {
  out[0] = 0; out[1] = 0;
  let x0 = seg[(SEGS - 1) * 6 + 4], y0 = seg[(SEGS - 1) * 6 + 5];
  out[2] = x0; out[3] = y0;
  let o = 4;
  for (let i = 0; i < SEGS; i++) {
    const k = i * 6, x1 = seg[k + 4], y1 = seg[k + 5];
    for (let j = 1; j <= STEPS; j++) {
      const t = j / STEPS, u = 1 - t, w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t;
      out[o++] = w0 * x0 + w1 * seg[k] + w2 * seg[k + 2] + w3 * x1;
      out[o++] = w0 * y0 + w1 * seg[k + 1] + w2 * seg[k + 3] + w3 * y1;
    }
    x0 = x1; y0 = y1;
  }
}

// 一張 canvas＋最小的 WebGL：三個扇形先各自在 stencil 記一個 bit，再用全屏 quad 依 mode 上色。
// 拿不到 WebGL（極少數）＝ok false，呼叫端整層不畫
function createRenderer(host) {
  const canvas = document.createElement('canvas');
  // 高用 100lvh 不用 100%：手機瀏覽器工具列收放會改 fixed 層的高，跟著重配畫布（整張 3 倍解析度的 buffer）太貴；
  // 固定成工具列收起時的高，展開時多出來的那截藏在工具列後面
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100vh;height:100lvh';
  host.appendChild(canvas);
  const colors = SCCDHelpers.ACCENT_COLORS.map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255));
  const fans = new Float32Array(3 * FAN * 2);
  const m3 = new Float32Array(9);
  const IDENT = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  /** @type {WebGLRenderingContext|null} */
  let gl = null;
  let uM = null, uCol = null, W = 1, H = 1;
  let blank = true;   // 上一幀是空的（三形都收著＝hero 上）：不用再清再畫

  function resize() {
    W = canvas.clientWidth || 1; H = canvas.clientHeight || 1;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = Math.round(W * dpr), h = Math.round(H * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; blank = true; }
    if (gl) gl.viewport(0, 0, w, h);
  }
  function setup() {
    gl = /** @type {WebGLRenderingContext|null} */ (canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true, stencil: true, depth: false, powerPreference: 'low-power' }));
    if (!gl) return;
    const g = gl;
    const shader = (type, src) => { const o = g.createShader(type); g.shaderSource(o, src); g.compileShader(o); return o; };
    const prog = g.createProgram();
    g.attachShader(prog, shader(g.VERTEX_SHADER, 'attribute vec2 p; uniform mat3 m; void main() { gl_Position = vec4((m * vec3(p, 1.0)).xy, 0.0, 1.0); }'));
    g.attachShader(prog, shader(g.FRAGMENT_SHADER, 'precision mediump float; uniform vec4 col; void main() { gl_FragColor = col; }'));
    g.linkProgram(prog);
    g.useProgram(prog);
    uM = g.getUniformLocation(prog, 'm');
    uCol = g.getUniformLocation(prog, 'col');
    // 一個 buffer：三個扇形，最後 4 點是全屏 quad
    g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
    g.bufferData(g.ARRAY_BUFFER, (3 * FAN + 4) * 8, g.DYNAMIC_DRAW);
    g.bufferSubData(g.ARRAY_BUFFER, 0, fans);
    g.bufferSubData(g.ARRAY_BUFFER, 3 * FAN * 8, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    const loc = g.getAttribLocation(prog, 'p');
    g.enableVertexAttribArray(loc);
    g.vertexAttribPointer(loc, 2, g.FLOAT, false, 0, 0);
    g.enable(g.STENCIL_TEST);
    blank = true;
    resize();
  }
  // 形狀座標 → clip space：同原本 SVG 的 translate(x y) rotate(rot) translate(a) scale(k) translate(-a)
  //（縮放錨在形狀的一個角 a），再把畫面 px 換成 -1～1（y 朝下）
  function matrix(s) {
    const k = s.scale * s.gate, r = s.rot * Math.PI / 180, c = Math.cos(r), sn = Math.sin(r);
    const ox = s.ax * (1 - k), oy = s.ay * (1 - k);
    const tx = ox * c - oy * sn + s.x, ty = ox * sn + oy * c + s.y;
    m3[0] = 2 * k * c / W;   m3[1] = -2 * k * sn / H; m3[2] = 0;
    m3[3] = -2 * k * sn / W; m3[4] = -2 * k * c / H;  m3[5] = 0;
    m3[6] = 2 * tx / W - 1;  m3[7] = 1 - 2 * ty / H;  m3[8] = 1;
    return m3;
  }
  function draw(shapes) {
    if (!gl) return;
    const g = gl;
    const any = shapes.some(s => s.scale * s.gate > 0.001);
    if (!any && blank) return;
    blank = !any;
    shapes.forEach((s, i) => {
      if (!s.dirty) return;   // 形狀有變（出生／morph 中）才重切、重傳
      s.dirty = false;
      const sub = fans.subarray(i * FAN * 2, (i + 1) * FAN * 2);
      tessellate(s.cur, sub);
      g.bufferSubData(g.ARRAY_BUFFER, i * FAN * 8, sub);
    });
    g.stencilMask(0xff);
    g.clearColor(0, 0, 0, 0);
    g.clear(g.COLOR_BUFFER_BIT | g.STENCIL_BUFFER_BIT);
    if (!any) return;
    // ① 每形把自己蓋到的地方在 stencil 翻一個 bit（INVERT＝奇偶：morph 途中形狀凹進去、三角疊到也只算一次）
    g.disable(g.BLEND);
    g.colorMask(false, false, false, false);
    g.stencilFunc(g.ALWAYS, 0, 0xff);
    g.stencilOp(g.KEEP, g.KEEP, g.INVERT);
    shapes.forEach((s, i) => {
      g.stencilMask(1 << i);
      g.uniformMatrix3fv(uM, false, matrix(s));
      g.drawArrays(g.TRIANGLE_FAN, i * FAN, FAN);
    });
    // ② 全屏 quad 上色，只落在 stencil 對得上的地方
    g.colorMask(true, true, true, true);
    g.stencilMask(0);
    g.stencilOp(g.KEEP, g.KEEP, g.KEEP);
    g.uniformMatrix3fv(uM, false, IDENT);
    const quad = () => g.drawArrays(g.TRIANGLE_STRIP, 3 * FAN, 4);
    const mode = document.body.classList;
    if (mode.contains('mode-color')) {
      // XOR：只有「恰好這一形」蓋到的地方上色（另外兩個 bit 都是 0）。色＝--theme-fg-inverse：theme-toggle 每幀寫在 <html> 的
      // inline（灰階 hex、跨亮暗門檻時 0.4 秒淡過去），直接讀 inline 不走 getComputedStyle＝不逼整頁重算樣式
      const v = parseInt(document.documentElement.style.getPropertyValue('--theme-fg-inverse').trim().slice(1, 3), 16) / 255 || 0;
      g.uniform4f(uCol, v, v, v, 1);
      for (let i = 0; i < shapes.length; i++) { g.stencilFunc(g.EQUAL, 1 << i, 7); quad(); }
      return;
    }
    const screen = mode.contains('mode-inverse');
    g.enable(g.BLEND);
    shapes.forEach((_, i) => {
      g.stencilFunc(g.EQUAL, 1 << i, 1 << i);
      g.uniform4f(uCol, colors[i][0], colors[i][1], colors[i][2], 1);
      if (screen) {
        g.blendFuncSeparate(g.ONE, g.ONE_MINUS_SRC_COLOR, g.ONE, g.ONE_MINUS_SRC_ALPHA);
        quad();
      } else {
        // multiply 分兩筆：底下已經有別形的地方相乘、還空著的地方直接填（透明底拿去乘會變黑）
        g.blendFuncSeparate(g.DST_COLOR, g.ZERO, g.ZERO, g.ONE);
        quad();
        g.blendFuncSeparate(g.ONE_MINUS_DST_ALPHA, g.ONE, g.ONE_MINUS_DST_ALPHA, g.ONE);
        quad();
      }
    });
  }
  // 分頁丟到背景太久，瀏覽器會收走 GL context：回來時重建（頂點資料還在 fans 裡）
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); gl = null; });
  canvas.addEventListener('webglcontextrestored', setup);
  setup();
  return {
    ok: !!gl,
    draw,
    resize,
    canvas,
    destroy() { gl?.getExtension('WEBGL_lose_context')?.loseContext(); },   // 換頁就還：不等 GC，免得來回幾次撞到 context 數上限
  };
}

// 每輪各自隨機抽 {圓,3~8邊}：允許兩個同形，只擋「三個全同」（user 2026-08-10 四調放寬）
const SHAPE_POOL = [0, 3, 4, 5, 6, 7, 8];
function drawShapes() {
  const pick = () => SHAPE_POOL[Math.floor(Math.random() * SHAPE_POOL.length)];
  const s = [pick(), pick(), pick()];
  while (s[0] === s[1] && s[1] === s[2]) s[2] = pick();
  return s;
}

export function initAboutPolygons() {
  const host = document.getElementById('about-polys');
  if (!host || typeof gsap === 'undefined') return;

  const renderer = createRenderer(host);
  if (!renderer.ok) { renderer.canvas.remove(); return; }   // ponytail: 沒有 WebGL＝這層不畫（不留 SVG 版當備援）

  // --- 狀態：出生點聚在畫面中央附近，確保初始就互相疊加 ---
  // baseR 0.43×短邊（頂點半徑 0.72~1.0R）：三形合計約占畫面七成（user 2026-08-10 二調「到 70%」）
  const baseR = Math.min(window.innerWidth, window.innerHeight) * 0.43;
  const initSides = drawShapes();
  const shapes = initSides.map((sides) => {
    const R = baseR * (0.85 + Math.random() * 0.35);
    const cur = genShape(sides, R);
    const a0 = Math.random() * Math.PI * 2;
    return {
      cur,            // 現在畫的形狀（8 段貝茲）；morph 中＝from→to 依 m 內插
      from: cur,
      to: cur,
      m: 1,
      dirty: true,    // cur 變了＝renderer 要重切、重傳頂點
      R,
      sides,
      ax: Math.cos(a0) * R * 0.85, // 縮放錨點（形狀的「一個角」）：gate 收展與換形都從這個角縮/長
      ay: Math.sin(a0) * R * 0.85,
      x: window.innerWidth / 2 + (Math.random() - 0.5) * R * 1.6,
      y: window.innerHeight / 2 + (Math.random() - 0.5) * R * 1.6,
      heading: Math.random() * Math.PI * 2,
      speed: 18 + Math.random() * 14,        // px/s，緩慢
      turnAmp: 0.15 + Math.random() * 0.2,   // rad/s：sin 擺動轉向 → 非直綫路徑
      turnFreq: 0.1 + Math.random() * 0.15,
      phase: Math.random() * Math.PI * 2,
      rot: Math.random() * 360,
      spin: (Math.random() < 0.5 ? -1 : 1) * (2 + Math.random() * 4), // deg/s
      scale: 1,
      gate: 0, // 進出場縮放乘數（0=收起、1=全尺寸），與 morph 的 scale 分開管
    };
  });

  // 重擲縮放錨點＝形狀邊緣上的隨機一角（每次收合/換形前呼叫，讓縮放的角不固定）
  const pickAnchor = (s) => {
    const a = Math.random() * Math.PI * 2;
    s.ax = Math.cos(a) * s.R * 0.85;
    s.ay = Math.sin(a) * s.R * 0.85;
  };

  // 從 Vision 才出現：hero 屏無多邊形（user 2026-08-10）。進出場從各形的隨機一角 scale
  // （user：opacity 突兀→scale；再改角錨點）+ 小 stagger。
  // 退場＝進場的嚴格鏡像：同 0.9s、反向 stagger、power3.in、收回「長出時的同一個角」。
  // 用單一 timeline 管 gate：翻向時 kill 舊 timeline 重建——舊版「散裝 tween + delay」在快速
  // 往返時，還在 delay 中的舊 tween 會晚於新 tween 啟動把它 overwrite 掉，造成單形卡錯態。
  // 錨點只在「完全收合時」重擲：顯示中改錨點＝transform 立即跳位。
  let gateTl = null;
  let gateShownAt = 0;
  const setGate = (open) => {
    if (gateTl) gateTl.kill();
    gateTl = gsap.timeline();
    const order = open ? shapes : [...shapes].reverse();
    order.forEach((s, i) => {
      if (open && s.gate < 0.05) pickAnchor(s);
      gateTl.to(s, { gate: open ? 1 : 0, duration: 0.9, ease: open ? EASE.enter : EASE.exit }, i * 0.08);
    });
    if (open) gateShownAt = performance.now();
  };
  const show = () => setGate(true);
  const hide = () => setGate(false);
  // 顯隱不走 ScrollTrigger callback（refresh / 瞬跳時序下 onEnter/onLeaveBack 會互踩；
  // 且 end:'max' 在捲到頁面最底時會被判離開區間 → 頁尾憑空消失，實測踩過的 bug），
  // 改在 ticker 每幀量 overview 位置判定。三區（user 2026-08-11 七調「上行時 vision 就收、
  // 進場的鏡像」）：
  //   top ≤ 0 → 恆顯示（vision 頂還在視窗上緣之上＝還在讀 vision 內文，上滾不誤收）
  //   top ≥ 80%vh → 恆隱藏（hero）
  //   0~80%vh 過渡帶 → 看使用者輸入方向：下行=長出（vision 露 20% 即出）、上行=收合。
  //   t>0 代表 vision 頂已完整露出、上方開始透出 hero——此時上滾只可能是要回 hero
  //   （上面沒有 vision 內容），所以 vision 一離頂就開始收＝進場的鏡像
  //   ⚠️ 上行收合改「綁位置 scrub」不用固定時長 tween（見下 updateGate）——固定 0.9s 追不上快速/snap 上滑會疊 hero SCCD
  // ⚠️ 方向只讀 wheel/touch（不從 scrollY 差分推——proximity snap 停手回拉會翻假方向，踩過）
  const overview = document.getElementById('overview');
  // 手機（strip 顯示中）改以「hero 底過 header 帶 88」為顯示門檻（user 2026-09-10「nav btn 對齊到頂才出現」）：
  // ＝矮橫向 strip 釘頂那一刻、直向手機底部 nav bar 滑上來那一刻（anchor-nav.js 同門檻）；strip 不存在/桌面走原 overview 邏輯。
  const mobileStrip = document.querySelector('.mobile-anchor-strip-wrap');
  const hero = document.querySelector('#page-content > section');
  const DOCK_LINE = 88;
  let gateShown = false;
  let exiting = false; // 頁面退場中：updateGate 停手，收起動畫不被判定翻回來
  let lastDir = 1;
  const onWheel = (e) => { if (e.deltaY) lastDir = e.deltaY > 0 ? 1 : -1; };
  let touchY = 0;
  const onTouchStart = (e) => { touchY = e.touches[0].clientY; };
  const onTouchMove = (e) => {
    const ty = e.touches[0].clientY;
    if (Math.abs(ty - touchY) > 4) { lastDir = ty < touchY ? 1 : -1; touchY = ty; }
  };
  window.addEventListener('wheel', onWheel, { passive: true });
  window.addEventListener('touchstart', onTouchStart, { passive: true });
  window.addEventListener('touchmove', onTouchMove, { passive: true });
  registerPageCleanup(() => {
    window.removeEventListener('wheel', onWheel);
    window.removeEventListener('touchstart', onTouchStart);
    window.removeEventListener('touchmove', onTouchMove);
  });
  // 上行往 hero 收合＝「綁捲動位置 scrub」而非固定時長 tween：固定 0.9s tween 追不上快速/snap 上滑
  // （實測 snap 時 hero 23ms 到位、gate 卻要 ~1058ms 才歸零 → 多邊形全尺寸疊在 SCCD 上約 1s）。
  // t>0 且上行時把 gate 直接綁 overview.top、在 SCCD 露臉前線性收完 → snap=瞬收、慢捲=漸縮，任何捲速零重疊。
  const HIDE_SCRUB_END = 0.4; // gate 歸零的位置（×vh）：收在 hero SCCD 明顯露臉之前（可調）
  let scrubbing = false;
  const updateGate = () => {
    if (exiting) return;
    // 手機分支：strip 可見（<768 直向）→ 門檻＝strip 釘頂（t=0）。上行離頂沿用位置 scrub（任何捲速零重疊）。
    // getClientRects 不用 offsetParent：直向手機 strip 是 fixed（offsetParent 恆 null）
    if (mobileStrip && hero && mobileStrip.getClientRects().length) {
      const st = hero.getBoundingClientRect().bottom - DOCK_LINE;   // ≤0＝hero 已捲進 header 帶
      // 容差 12：snap 停 vision 時 strip 實測停在釘頂前 ~11px（proximity 落點），嚴判 0 會「落定了卻不出」
      const DOCK_TOL = 12;
      const svh = window.innerHeight;
      if (st > DOCK_TOL && lastDir < 0) {
        if (!scrubbing) { scrubbing = true; if (gateTl) { gateTl.kill(); gateTl = null; } }
        const end = HIDE_SCRUB_END * svh;
        const g = Math.min(Math.max((end - st) / end, 0), 1);
        shapes.forEach(s => { s.gate = g; });
        gateShown = false;
        return;
      }
      scrubbing = false;
      const want = st <= DOCK_TOL;   // 未釘頂（含下行途中）一律不顯示；貼頂（±12px）即長出
      if (want !== gateShown) { gateShown = want; want ? show() : hide(); }
      return;
    }
    if (!overview) { if (!gateShown) { gateShown = true; show(); } return; }
    const t = overview.getBoundingClientRect().top;
    const vh = window.innerHeight;
    // 離開 Vision 頂（t>0）且上行 → scrub：gate 隨位置線性收（snap 一次跳過整段也會被 clamp 成 0＝瞬收）
    if (t > 0 && lastDir < 0) {
      if (!scrubbing) { scrubbing = true; if (gateTl) { gateTl.kill(); gateTl = null; } } // kill：別跟每幀直寫 gate 打架
      const end = HIDE_SCRUB_END * vh;
      const g = Math.min(Math.max((end - t) / end, 0), 1);
      shapes.forEach(s => { s.gate = g; });
      gateShown = false; // 反轉下行時才重新 setGate(true) 走 staggered 進場 tween
      return;
    }
    scrubbing = false;
    const want = t <= 0 ? true : t >= 0.8 * vh ? false : lastDir > 0;
    if (want !== gateShown) { gateShown = want; want ? show() : hide(); }
  };

  const tick = (time, deltaMS) => {
    if (document.documentElement.classList.contains('mode-vt')) return;   // mode 切換 VT 中凍住，免交叉淡入殘影（10-03）
    const dt = SCCDHelpers.motionPaused ? 0 : Math.min(deltaMS, 100) / 1000; // 分頁喚醒的大 delta 夾住，免瞬移；全站暫停動畫＝不漂不轉（gate 與換形照常）
    updateGate();
    const W = window.innerWidth, H = window.innerHeight;
    shapes.forEach(s => {
      s.heading += Math.sin(time * s.turnFreq * Math.PI * 2 + s.phase) * s.turnAmp * dt;
      s.x += Math.cos(s.heading) * s.speed * dt;
      s.y += Math.sin(s.heading) * s.speed * dt;
      s.rot += s.spin * dt;
      // 反彈：形狀「中點」(x,y) 碰視窗邊界就反射 heading（不再 wrap）。撞左右牆 heading→π−heading
      // （翻 cos＝x 分量），撞上下牆 heading→−heading（翻 sin＝y 分量）；位置夾回界內，下一幀朝內移不卡牆。
      // 形狀比視窗大＝中點貼邊時半個形狀已滑出視窗（SVG 裁掉）再彈回 → 反彈感不明顯（user 要的）。
      if (s.x < 0)      { s.x = 0; s.heading = Math.PI - s.heading; }
      else if (s.x > W) { s.x = W; s.heading = Math.PI - s.heading; }
      if (s.y < 0)      { s.y = 0; s.heading = -s.heading; }
      else if (s.y > H) { s.y = H; s.heading = -s.heading; }
    });
    renderer.draw(shapes);   // 位移／旋轉／縮放（錨在形狀的一個角 ax,ay；k=1 時錨點無感）都在 renderer 的矩陣裡
  };
  // prioritize＝排在 GSAP tween 之前跑：updateGate 的位置讀取落在本幀所有寫入之前＝不強制 layout
  // （原本排在 tween 後，morph／形狀位移每幀都已 dirty → getClientRects 每幀逼一次 layout ~2.5ms，2026-11-01 量到）
  gsap.ticker.add(tick, false, true);
  // 換 mode：切換動畫（View Transition）期間 tick 是凍住的，新 mode 的畫面要趕在新快照之前畫好 → theme:changed 一來就補畫一幀
  const redraw = () => renderer.draw(shapes);
  window.addEventListener('theme:changed', redraw);
  // 視窗大小變（桌面拉視窗；手機工具列收放不會動到，見 createRenderer）＝重配畫布、當下補畫
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { renderer.resize(); redraw(); }) : null;
  ro?.observe(renderer.canvas);
  registerPageCleanup(() => {
    gsap.ticker.remove(tick);
    window.removeEventListener('theme:changed', redraw);
    ro?.disconnect();
    renderer.destroy();
  });

  // --- section / division tab 切換 morph：換形（含真圓）+ 縮放 + 移動方向隨機重擲 ---
  const initTs = performance.now();
  let lastId = null;
  let lastMorphTs = 0;
  const onAnchor = (/** @type {CustomEvent} */ e) => {
    const id = e.detail?.id;
    const isClick = !!e.detail?.click;
    const now = performance.now();
    // 只記錄不 morph 的情況：載入 600ms 內的自動 activation；隱藏中（hero）；首次 activation
    // 與 gate 進場後 1s 內——hero→vision 的第一發 spy activation 是「進場」不是「切換」，
    // 跟 gate 長出動畫疊起來會看到連續變形兩次（user 2026-08-10 回報）
    if (now - initTs < 600 || !gateShown || lastId === null || now - gateShownAt < 1000) { lastId = id; return; }
    if (!isClick && id === lastId) return;
    lastId = id;
    // 點擊每次都 morph（user：連點 section 第二次也要換）；scroll-spy 連環 activation
    // （快速捲過多個 section）1.2s 內只變形一次
    if (!isClick && now - lastMorphTs < 1200) return;
    lastMorphTs = now;
    morphShapes();
  };
  // 換形＝控制點直接漸變（1.0s；user：不要縮小再放大）。純多邊形間的線性漸變全程保直邊
  // （直邊控制點是端點的仿射組合，lerp 後仍在弦上）；只有圓參與的過渡會出現弧線——
  // 那是「正在變成圓」本身。大小同步單向 tween 到新目標，無縮放低谷
  const blend = (s) => {
    for (let j = 0; j < s.cur.length; j++) s.cur[j] = s.from[j] + (s.to[j] - s.from[j]) * s.m;
    s.dirty = true;
  };
  function morphShapes() {
    const nextSides = drawShapes();
    shapes.forEach((s, i) => {
      s.sides = nextSides[i];
      s.from = s.cur.slice();   // 從當下的樣子接著變（變到一半又觸發也不跳）
      s.to = genShape(nextSides[i], s.R);
      s.cur = s.from.slice();
      // 先砍舊的再開新的：overwrite:'auto' 要等新 tween 第一次 render 才砍舊的，那一拍舊 tween 先跑、
      // 把 m 寫回它的進度（例 0.54）→ 新 tween 從那裡起算＝連點時形狀直接跳到新形狀的半路
      gsap.killTweensOf(s, 'm,scale');
      s.m = 0;
      gsap.to(s, { m: 1, duration: DUR.reveal, ease: EASE.move, onUpdate: () => blend(s) });
      gsap.to(s, { scale: 0.7 + Math.random() * 0.7, duration: DUR.reveal, ease: EASE.move });
      s.heading = Math.random() * Math.PI * 2; // 方向隨機重擲（user 2026-08-10）
      s.speed = 18 + Math.random() * 14;
    });
  }
  document.addEventListener('anchornav:active', onAnchor);
  registerPageCleanup(() => document.removeEventListener('anchornav:active', onAnchor));

  // 外部觸發換形（about-structure tree→program 過場捲到 program 時 call）：形狀已顯示才換，
  // 且與內部 morph 共用 lastMorphTs 節流（點 tree chip 剛 morph 完 + 隨即捲進 program 不重複變形）。user 2026-09-08
  window.SCCD_morphAboutPolys = () => {
    const now = performance.now();
    if (!gateShown || now - lastMorphTs < 800) return;
    lastMorphTs = now;
    morphShapes();
  };

  // --- SPA 換頁：先播收起動畫再讓 router 換內容（user 2026-08-10）。
  // exiting 旗標擋住 updateGate（gateShown 翻 false 後深區判定會馬上又 show 回來）---
  registerPageExit(() => new Promise(resolve => {
    // 看實際 gate 值不看 gateShown：上行 scrub 中 gateShown 已 false 但形狀可能還半露
    if (!shapes.some(s => s.gate > 0.01)) { resolve(); return; }
    exiting = true;
    gateShown = false;
    // 離頁不走 hide()（0.9s+stagger ≈1.06s 比頁面元素退場 0.4~0.5s 慢一截，
    // user 2026-08-16「形狀比元素晚消失」）→ 專用快版：DUR.medium 無 stagger 跟元素齊步；
    // 頁內捲動的 gate 收展仍用 setGate 0.9s 鏡像
    if (gateTl) { gateTl.kill(); gateTl = null; }
    gsap.to(shapes, { gate: 0, duration: DUR.medium, ease: EASE.exit, onComplete: resolve });
  }));
}
