/**
 * SCCDHelpers 與全域 CDN script 的型別定義
 * 這是 ambient（全域）module，不能有 export/import
 */

// ===== SCCDHelpers API =====
interface SCCDHelpersAPI {
  // 版型判斷（gate 同 landscape.css）
  LANDSCAPE_GATE: string;
  LANDSCAPE_PHONE: string;
  isLandscapeGate(): boolean;
  isMobileLayout(): boolean;
  isDesktopLayout(): boolean;
  usesMobileHeader(): boolean;
  isLandscapePhone(): boolean;
  isPortraitPhone(): boolean;
  isBottomBarLayout(): boolean;
  // 輸入判斷（版型看寬度、互動看輸入；CLAUDE.md 規範 7）
  canHover(): boolean;
  isCoarsePointer(): boolean;
  // 實機效能診斷開關（?perf=nologo,nomq…，同分頁有效）
  perf: Set<string>;
  // 狀態報讀（#sr-status，role=status）：畫面有變、焦點沒動的操作用它告訴報讀軟體
  announce(msg: string): void;
  // 全站暫停動畫（同分頁有效）；切換當下 window 會發 'motion:paused'
  motionPaused: boolean;
  setMotionPaused(on: boolean): void;

  // DOM 操作
  scrollToElement(target: HTMLElement | string, offset?: number, behavior?: ScrollBehavior): void;
  setActive(activeElement: HTMLElement, siblings: NodeList | HTMLElement[], activeClass?: string): void;
  filterElements(
    elements: NodeList | HTMLElement[],
    filterValue: string,
    displayStyle?: string,
    dataAttribute?: string
  ): void;

  // 三原色 / 隨機樣式
  ACCENT_COLORS: readonly string[];
  getRandomAccentColor(avoid?: string): string;
  getRandomRotation(): number;
  rerollAngle<T extends number | string>(gen: () => T, prev: number | string | undefined): T;
  headerGeom(): { logoTop: number; mid: number; btnTop: number; btnBottom: number };
  shuffle<T>(arr: T[]): T[];
  holdHover(el: HTMLElement | null | undefined): void;
  releaseHover(el: HTMLElement | null | undefined): void;
  // inline 底色的鏡像標記 .has-inline-bg（themes 認它，取代 [style*="background"] 選擇器）
  syncInlineBg(el: Element | null | undefined): void;
  setInlineBg(el: HTMLElement, value: string): void;

  // 站台路徑
  siteBase: string;
  sitePath(path: string): string;
  refreshCursorVars(): void;
}

// ===== 全域變數 =====
declare var SCCDHelpers: SCCDHelpersAPI;

interface Window {
  SCCDHelpers: SCCDHelpersAPI;
  __sccdNavigateToItem?: (section: string, itemId: string) => void;
  __sccdResetFooterHide?: () => void;
  _pressMarqueeInit?: () => void;
  _filesMarqueeInit?: () => void;
  _albumMarqueeInit?: () => void;
  SCCD_classSlideshow?: any;
  // site-assets.js 填的後台 icon/cursor 覆蓋（localPath → CDN URL），sitePath 消費
  __SCCD_ASSET_OVERRIDES?: Record<string, string>;
}

// ===== DOM 擴充（散在多處 element 上掛 callback / cached state）=====
interface HTMLElement {
  __closeSpotlight?: () => void;
  __pauseLayoutInterval?: () => void;
  __resumeLayoutInterval?: () => void;
  __fadeOutWatch?: (opts?: any) => void | Promise<void>;
  __fadeInWatch?: (opts?: any) => void | Promise<void>;
  __resetWatchAlpha?: () => void;
  _baseRot?: number;
  _hoverHold?: () => void;
}

// ===== CDN 全域 library（type: any 避免過度約束）=====
declare var gsap: any;
declare var ScrollTrigger: any;
declare var ScrollToPlugin: any;
declare var CustomEase: any;
declare var lottie: any;
declare var pdfjsLib: any;
declare var p5: any;
