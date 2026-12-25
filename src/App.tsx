import React, { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { Bookmark, QuranSettings } from "./types";
import IndexScreen from "./components/IndexScreen";
import ReadingScreen from "./components/ReadingScreen";
import { BookOpen, Heart, Settings, Sparkles, Compass, Moon, Sun, Calendar, Library, BookOpenCheck, Bookmark as BookmarkIcon, List, Zap, Play, Pause, ChevronsUp, Headphones, Download, HardDrive, X, Share2 } from "lucide-react";
import { motion, AnimatePresence, useDragControls } from "motion/react";
import { translations } from "./data/translations";
import { startAutoQuranDownload, getCachedPagesCount } from "./utils/quranPageCache";
import { startAppBackgroundDownloads } from "./utils/backgroundDownloadManager";
import { initOfflineFonts } from "./utils/fontOfflineCache";
import { fetchQuranSvg } from "./utils/quranApi";
import { quranSvgPageMetadata, getSurahStartPage } from "./data/quranSvgPageMetadata";
import { getAyahsForPage } from "./data/quranPageAyahsMap";
import { quartersList } from "./data/quartersData";
import { surahsList } from "./data/surahList";
import { SURAH_HEADER_POSITIONS } from "./utils/surahHeaderMap";
import RecitationScreen from "./components/RecitationScreen";
import SettingsScreen from "./components/SettingsScreen";
import KhatmahScreen from "./components/KhatmahScreen";
import FavoritesScreen from "./components/FavoritesScreen";
import StorageManagerScreen from "./components/StorageManagerScreen";
import { ShareAyahData } from "./components/ShareAyahModal";
import { ShareAyahPage } from "./components/ShareAyahPage";
import { AppLogo } from "./components/AppLogo";
import { initCapacitorNativeHandlers } from "./utils/capacitorInit";
import { applyAppIconToDocument } from "./utils/appIcon";
import { quranAudioEngine } from "./utils/quranAudioEngine";

// Standard Quran settings initialization
const LOCAL_SETTINGS_KEY = "quran_settings_tebyan";
const LOCAL_BOOKMARKS_KEY = "quran_bookmarks_tebyan";

const defaultSettings: QuranSettings = {
  fontSize: "sm",
  showTranslation: true,
  reciterId: "Minshawy_Murattal_128kbps",
  colorTajweed: true,
  pageMode: "mushaf-svg",
  autoAdvance: true,
  autoScrollSpeed: 3,
  autoScrollActive: false,
  quranFont: "uthmanic",
  mushafProvider: "quran-svg",
  language: "ar",
  stretchMushaf: false,
  hideMushafFrame: true,
  scrollDirection: "horizontal",
  appIcon: "alt"
};

const toArabicNumerals = (num: number): string => {
  return String(num).replace(/[0-9]/g, (d) => "٠١٢٣٤٥٦٧٨٩"[parseInt(d)]);
};

export default function App() {
  const appSheetDragControls = useDragControls();
  const [activeTab, setActiveTab] = useState<"home" | "recitation" | "settings" | "khatmah" | "favorites" | "storage" | "share">("home");
  
  // Quran reader active navigation
  const [indexTab, setIndexTab] = useState<"surahs" | "quarters" | "go">("surahs");
  const [activeSurahNumber, setActiveSurahNumber] = useState<number | null>(() => {
    try {
      const savedSurah = localStorage.getItem("quran_last_opened_surah");
      const savedPage = localStorage.getItem("quran_last_opened_page");
      if (savedSurah) return Number(savedSurah);
      if (savedPage) {
        const pageMeta = quranSvgPageMetadata.find(p => p.page === Number(savedPage));
        if (pageMeta) return pageMeta.surahNumber;
      }
      return 1;
    } catch {
      return 1;
    }
  });
  const [initialAyahNumber, setInitialAyahNumber] = useState<number | undefined>(() => {
    try {
      const saved = localStorage.getItem("quran_last_opened_ayah");
      return saved && saved !== "undefined" ? Number(saved) : undefined;
    } catch {
      return undefined;
    }
  });

  const [initialPageNumber, setInitialPageNumber] = useState<number | undefined>(() => {
    try {
      const saved = localStorage.getItem("quran_last_opened_page");
      return saved ? Number(saved) : undefined;
    } catch {
      return undefined;
    }
  });

  const [lastOpenedSurah, setLastOpenedSurah] = useState<number>(() => {
    try {
      const saved = localStorage.getItem("quran_last_opened_surah");
      return saved ? Number(saved) : 1;
    } catch {
      return 1;
    }
  });
  const [lastOpenedAyah, setLastOpenedAyah] = useState<number | undefined>(() => {
    try {
      const saved = localStorage.getItem("quran_last_opened_ayah");
      return saved && saved !== "undefined" ? Number(saved) : undefined;
    } catch {
      return undefined;
    }
  });

  // Share Ayah Modal State
  const [shareAyahData, setShareAyahData] = useState<ShareAyahData | null>(null);

  const handleOpenShareAyah = (customData?: Partial<ShareAyahData>) => {
    triggerShowBars(5000);

    if (activeSurahNumber === null) {
      setActiveSurahNumber(lastOpenedSurah || 1);
    }

    if (customData && customData.ayah) {
      const sNum = customData.surahNumber || activeSurahNumber || lastOpenedSurah || 1;
      const sObj = surahsList.find((s) => s.number === sNum) || surahsList[0];
      setShareAyahData({
        mode: customData.mode || "single",
        surahNumber: sNum,
        surahName: customData.surahName || sObj.name,
        ayah: customData.ayah,
        ayahTo: customData.ayahTo,
        pageNumber: customData.pageNumber || customData.ayah.page || initialPageNumber || 1,
        isNavDefaultOpen: false,
      });
      setActiveTab("share");
      return;
    }

    let targetSurahNum = 14;
    let targetAyahNum = 40;
    let targetMode: "single" | "range" | "page" = "range";
    let targetRangeTo = 41;
    let targetPageNum = 260;

    try {
      const savedAyahRaw = localStorage.getItem("quran_share_default_ayah_v6");
      if (savedAyahRaw) {
        const parsed = JSON.parse(savedAyahRaw);
        if (parsed.surahNumber) targetSurahNum = Number(parsed.surahNumber);
        const ayahStart = parsed.ayahNumber ?? parsed.ayahFrom;
        if (ayahStart) targetAyahNum = Number(ayahStart);
        const savedMode = parsed.mode ?? parsed.scope;
        if (savedMode) targetMode = savedMode;
        const ayahEnd = parsed.rangeTo ?? parsed.ayahTo;
        if (ayahEnd) {
          targetRangeTo = targetMode === "single" ? targetAyahNum : Math.max(targetAyahNum, Number(ayahEnd));
        } else {
          targetRangeTo = targetAyahNum;
        }
        if (parsed.pageNumber) targetPageNum = Number(parsed.pageNumber);
      } else {
        const customDefaultRaw = localStorage.getItem("quran_share_custom_default_card_v6");
        if (customDefaultRaw) {
          const parsed = JSON.parse(customDefaultRaw);
          if (parsed.surahNumber) targetSurahNum = Number(parsed.surahNumber);
          const ayahStart = parsed.ayahFrom ?? parsed.ayahNumber;
          if (ayahStart) targetAyahNum = Number(ayahStart);
          const savedMode = parsed.scope ?? parsed.mode;
          if (savedMode) targetMode = savedMode;
          const ayahEnd = parsed.ayahTo ?? parsed.rangeTo;
          if (ayahEnd) {
            targetRangeTo = targetMode === "single" ? targetAyahNum : Math.max(targetAyahNum, Number(ayahEnd));
          } else {
            targetRangeTo = targetAyahNum;
          }
          if (parsed.pageNumber) targetPageNum = Number(parsed.pageNumber);
        }
      }
    } catch {
      targetSurahNum = 14;
      targetAyahNum = 40;
      targetMode = "range";
      targetRangeTo = 41;
      targetPageNum = 260;
    }

    const currentSurah =
      surahsList.find((s) => s.number === targetSurahNum) ||
      surahsList.find((s) => s.number === 14) ||
      surahsList[0];

    setShareAyahData({
      mode: targetMode,
      surahNumber: currentSurah.number,
      surahName: currentSurah.name,
      ayah: {
        numberInSurah: targetAyahNum,
        text: "",
        page: targetPageNum,
      },
      ayahTo: targetRangeTo,
      pageNumber: targetPageNum,
      isNavDefaultOpen: true,
    });
    setActiveTab("share");
  };

  // Auto-track last opened surah & ayah
  useEffect(() => {
    if (activeSurahNumber !== null) {
      setLastOpenedSurah(activeSurahNumber);
      localStorage.setItem("quran_last_opened_surah", String(activeSurahNumber));
      if (initialAyahNumber !== undefined) {
        setLastOpenedAyah(initialAyahNumber);
        localStorage.setItem("quran_last_opened_ayah", String(initialAyahNumber));
      } else {
        setLastOpenedAyah(undefined);
        localStorage.removeItem("quran_last_opened_ayah");
      }
    }
  }, [activeSurahNumber, initialAyahNumber]);

  // Top header and bottom menu visibility state
  const [showBars, setShowBars] = useState<boolean>(true);
  const autoHideBarsTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Keep top & bottom headers permanently visible on all pages EXCEPT Mushaf & Ayah-by-Ayah reading pages
  const isReadingPage = activeTab === "home" && activeSurahNumber !== null;
  const keepBarsAlwaysVisible = !isReadingPage;
  const effectiveShowBars = keepBarsAlwaysVisible || showBars;
  const keepBarsAlwaysVisibleRef = useRef<boolean>(keepBarsAlwaysVisible);
  keepBarsAlwaysVisibleRef.current = keepBarsAlwaysVisible;

  const clearAutoHideTimer = useCallback(() => {
    if (autoHideBarsTimerRef.current) {
      clearTimeout(autoHideBarsTimerRef.current);
      autoHideBarsTimerRef.current = null;
    }
  }, []);

  // Trigger showing bars for 5 seconds then auto-hide when neither is clicked (only on reading pages)
  const triggerShowBars = useCallback((duration = 5000) => {
    const hasActiveModalNow = () =>
      typeof document !== "undefined" &&
      !!document.querySelector(
        "#unified-service-drawer, #service-drawer-container, #ayah-bottom-sheet, #app-sheet-wrapper, .share-modal-container, [role='dialog']"
      );

    setShowBars((prev) => (prev ? prev : true));
    clearAutoHideTimer();
    if (keepBarsAlwaysVisibleRef.current || hasActiveModalNow()) {
      return;
    }
    autoHideBarsTimerRef.current = setTimeout(() => {
      if (keepBarsAlwaysVisibleRef.current || hasActiveModalNow()) return;
      setShowBars(false);
    }, duration);
  }, [clearAutoHideTimer]);

  const handleToggleBars = useCallback(() => {
    triggerShowBars(5000);
  }, [triggerShowBars]);

  const handleShowBarsChange = useCallback((show: boolean) => {
    if (show) {
      triggerShowBars(5000);
    } else if (!keepBarsAlwaysVisibleRef.current) {
      clearAutoHideTimer();
      setShowBars(false);
    }
  }, [triggerShowBars, clearAutoHideTimer]);

  // When switching pages/tabs: keep bars permanently shown outside reading pages; auto-hide normally on reading pages
  useEffect(() => {
    if (keepBarsAlwaysVisible) {
      clearAutoHideTimer();
      setShowBars((prev) => (prev ? prev : true));
    } else {
      triggerShowBars(5000);
    }
  }, [activeTab, keepBarsAlwaysVisible, triggerShowBars, clearAutoHideTimer]);

  // Global click/tap listener across all pages (only refreshes timer when interacting with chrome/controls)
  useEffect(() => {
    const handleGlobalClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      // Do not show/refresh top or bottom headers when toggling or adjusting the auto-scroll capsule or interacting with the guided tour
      if (target.closest("#scroll-capsule, #scroll-capsule-toggle-btn, #app-tour-overlay")) {
        return;
      }

      // Only force-show / refresh timer for headers, nav bars, drawers, modals, and interactive controls.
      // Empty-space page clicks are handled by handlePageClick / ReadingScreen without double-toggling.
      if (
        target.closest(
          "#global-nav-header, #reading-header, #floating-bottom-menu, #sheet-top-header, #unified-service-drawer, #service-drawer-container, #ayah-bottom-sheet, button, a, input, select, textarea, [role='button']"
        )
      ) {
        triggerShowBars(5000);
      }
    };

    window.addEventListener("click", handleGlobalClick, { capture: true, passive: true });

    // Initial load: show for 5 seconds then auto-hide
    triggerShowBars(5000);

    return () => {
      window.removeEventListener("click", handleGlobalClick, { capture: true });
      clearAutoHideTimer();
    };
  }, [triggerShowBars, clearAutoHideTimer]);

  const [scrollCapsuleToggleTrigger, setScrollCapsuleToggleTrigger] = useState<number>(0);
  const [mushafClickTrigger, setMushafClickTrigger] = useState<number>(0);
  const [isRecitationActive, setIsRecitationActive] = useState<boolean>(false);

  // AudioContext unlock on first user interaction to ensure recitation plays immediately
  useEffect(() => {
    const handleFirstInteraction = () => {
      quranAudioEngine.unlockAudioContext();
      window.removeEventListener("click", handleFirstInteraction);
      window.removeEventListener("touchstart", handleFirstInteraction);
      window.removeEventListener("keydown", handleFirstInteraction);
    };
    window.addEventListener("click", handleFirstInteraction, { passive: true });
    window.addEventListener("touchstart", handleFirstInteraction, { passive: true });
    window.addEventListener("keydown", handleFirstInteraction, { passive: true });
    return () => {
      window.removeEventListener("click", handleFirstInteraction);
      window.removeEventListener("touchstart", handleFirstInteraction);
      window.removeEventListener("keydown", handleFirstInteraction);
    };
  }, []);

  // Synchronized persistent resources
  const [theme, setTheme] = useState<"light" | "dark" | "gold-velvet" | "navy-velvet" | "emerald-velvet">(() => {
    try {
      const migrated = localStorage.getItem("quran_default_theme_gold_v1");
      if (!migrated) {
        localStorage.setItem("quran_default_theme_gold_v1", "1");
        localStorage.setItem("quran_theme", "gold-velvet");
        localStorage.setItem("quran_preferred_light_theme", "gold-velvet");
        localStorage.setItem("quran_dark_mode_tebyan", "false");
        return "gold-velvet";
      }
      const saved = localStorage.getItem("quran_theme");
      if (saved && ["light", "dark", "gold-velvet", "navy-velvet", "emerald-velvet"].includes(saved)) {
        return saved as any;
      }
    } catch {}
    return "gold-velvet"; // Default to gold-velvet day mode
  });
  const isDark = theme === "dark";
  const [preferredLightTheme, setPreferredLightTheme] = useState<"light" | "gold-velvet" | "navy-velvet" | "emerald-velvet">("gold-velvet");
  const [settings, setSettings] = useState<QuranSettings>(() => {
    try {
      const savedSettings = localStorage.getItem(LOCAL_SETTINGS_KEY);
      if (savedSettings) {
        const parsed = JSON.parse(savedSettings);
        if (parsed && typeof parsed === "object") {
          return { ...defaultSettings, ...parsed, pageMode: parsed.pageMode || "mushaf-svg" };
        }
      }
    } catch {}
    return defaultSettings;
  });
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [playbackSync, setPlaybackSync] = useState<any>(null);
  const [activePlan, setActivePlan] = useState<any | null>(null);

  const loadKhatmahPlan = () => {
    try {
      const saved = localStorage.getItem("quran_khatmah_tebyan_plan");
      if (saved) {
        setActivePlan(JSON.parse(saved));
      } else {
        setActivePlan(null);
      }
    } catch {
      setActivePlan(null);
    }
  };

  useEffect(() => {
    initOfflineFonts().catch(console.warn);
  }, []);

  useEffect(() => {
    // Handle back button / back gesture safely without exiting the app
    const handleBackNavigation = () => {
      if (activeTab !== "home") {
        setActiveTab("home");
        return true;
      }
      if (shareAyahData !== null) {
        setShareAyahData(null);
        return true;
      }
      return true; // Keep user inside the app on back gesture
    };

    initCapacitorNativeHandlers(handleBackNavigation);
    loadKhatmahPlan();
    const handleUpdate = () => {
      loadKhatmahPlan();
    };
    window.addEventListener("khatmah_updated", handleUpdate);
    return () => {
      window.removeEventListener("khatmah_updated", handleUpdate);
    };
  }, [shareAyahData, activeTab]);

  // Prevent browser & PWA exiting when swiping right and left from screen edges
  useEffect(() => {
    // 1. Maintain a history entry to trap back navigation gestures
    try {
      window.history.pushState({ app: "tebyan_quran" }, "");
    } catch {}

    const handlePopState = () => {
      try {
        window.history.pushState({ app: "tebyan_quran" }, "");
      } catch {}

      if (activeTab !== "home") {
        setActiveTab("home");
        return;
      }
      if (shareAyahData !== null) {
        setShareAyahData(null);
        return;
      }
    };
    window.addEventListener("popstate", handlePopState);

    // 2. Intercept horizontal edge swipe gestures (within 28px of left/right screen boundary)
    let touchStartX = 0;
    let touchStartY = 0;
    let isEdgeSwipe = false;

    const onTouchMove = (e: TouchEvent) => {
      if (isEdgeSwipe && e.touches && e.touches.length === 1) {
        const currentX = e.touches[0].clientX;
        const currentY = e.touches[0].clientY;
        const deltaX = Math.abs(currentX - touchStartX);
        const deltaY = Math.abs(currentY - touchStartY);

        // Cancel horizontal swipe from edge before browser can trigger history navigation/exit
        if (deltaX > 4 && deltaX > deltaY) {
          if (e.cancelable) {
            e.preventDefault();
          }
        }
      }
    };

    const detachEdgeTouchMove = () => {
      if (isEdgeSwipe) {
        isEdgeSwipe = false;
        window.removeEventListener("touchmove", onTouchMove);
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      detachEdgeTouchMove();
      if (e.touches && e.touches.length === 1) {
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
        const edgeThreshold = 28;
        isEdgeSwipe = touchStartX <= edgeThreshold || touchStartX >= (window.innerWidth - edgeThreshold);
        if (isEdgeSwipe) {
          window.addEventListener("touchmove", onTouchMove, { passive: false });
        }
      }
    };

    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchend", detachEdgeTouchMove, { passive: true });
    window.addEventListener("touchcancel", detachEdgeTouchMove, { passive: true });

    return () => {
      window.removeEventListener("popstate", handlePopState);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", detachEdgeTouchMove);
      window.removeEventListener("touchcancel", detachEdgeTouchMove);
    };
  }, [shareAyahData, activeTab]);

  // Offline pages count & background downloader state
  const [offlinePagesCount, setOfflinePagesCount] = useState<number>(0);
  const [isAutoDownloadingPages, setIsAutoDownloadingPages] = useState<boolean>(false);

  // Background download on app mount: Quran pages, library books, and verse services silently
  useEffect(() => {
    const cleanupDownloads = startAppBackgroundDownloads((downloaded, total, isComplete) => {
      setOfflinePagesCount((prev) => (prev === downloaded ? prev : downloaded));
      setIsAutoDownloadingPages((prev) => (prev === !isComplete ? prev : !isComplete));
    });

    return () => {
      cleanupDownloads();
    };
  }, []);

  useEffect(() => {
    getCachedPagesCount()
      .then((count) => setOfflinePagesCount(count))
      .catch(() => {});
  }, [settings.mushafProvider]);

  // Apply active app icon to browser tab favicon & apple touch icon
  useEffect(() => {
    applyAppIconToDocument(settings.appIcon || "alt", settings.customAltIconUrl);
  }, [settings.appIcon, settings.customAltIconUrl]);

  // Local storage binding with defensive parsing
  useEffect(() => {
    try {
      const savedSettings = localStorage.getItem(LOCAL_SETTINGS_KEY);
      if (savedSettings) {
        try {
          const parsed = JSON.parse(savedSettings);
          if (parsed && typeof parsed === "object") {
            if (!parsed.pageMode) parsed.pageMode = "mushaf-svg";
            if (!parsed.mushafProvider) parsed.mushafProvider = "quran-svg";
            if (!parsed.quranFont) parsed.quranFont = "uthmanic";
            if (!parsed.language) parsed.language = "ar";
            if (parsed.hideMushafFrame === undefined) parsed.hideMushafFrame = true;
            setSettings({ ...defaultSettings, ...parsed });
          }
        } catch {
          setSettings(defaultSettings);
        }
      }

      const savedBookmarks = localStorage.getItem(LOCAL_BOOKMARKS_KEY);
      if (savedBookmarks) {
        try {
          const parsedB = JSON.parse(savedBookmarks);
          if (Array.isArray(parsedB)) {
            setBookmarks(parsedB);
          } else {
            setBookmarks([]);
          }
        } catch {
          setBookmarks([]);
        }
      }

      const savedPreferred = localStorage.getItem("quran_preferred_light_theme");
      if (savedPreferred && ["light", "gold-velvet", "navy-velvet", "emerald-velvet"].includes(savedPreferred)) {
        setPreferredLightTheme(savedPreferred as any);
      } else {
        setPreferredLightTheme("gold-velvet");
        localStorage.setItem("quran_preferred_light_theme", "gold-velvet");
      }

      // Set to saved theme or default to "gold-velvet" day mode
      const savedTheme = localStorage.getItem("quran_theme");
      if (savedTheme && ["light", "dark", "gold-velvet", "navy-velvet", "emerald-velvet"].includes(savedTheme)) {
        setTheme(savedTheme as any);
      } else {
        setTheme("gold-velvet");
        localStorage.setItem("quran_theme", "gold-velvet");
        localStorage.setItem("quran_dark_mode_tebyan", "false");
      }

      const savedLastSurah = localStorage.getItem("quran_last_opened_surah");
      if (savedLastSurah) {
        setLastOpenedSurah(Number(savedLastSurah));
      }

      const savedLastAyah = localStorage.getItem("quran_last_opened_ayah");
      if (savedLastAyah && savedLastAyah !== "undefined") {
        setLastOpenedAyah(Number(savedLastAyah));
      }
    } catch (e) {
      console.warn("Could not load local resources:", e);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== "home" && activeSurahNumber === null) {
      setActiveSurahNumber(lastOpenedSurah || 1);
    }
  }, [activeTab, activeSurahNumber, lastOpenedSurah]);

  const handleToggleDarkMode = () => {
    setTheme((prev) => {
      const next = prev === "dark" ? preferredLightTheme : "dark";
      localStorage.setItem("quran_theme", next);
      localStorage.setItem("quran_dark_mode_tebyan", String(next === "dark"));
      return next;
    });
  };

  const handleChangeTheme = (newTheme: "light" | "dark" | "gold-velvet" | "navy-velvet" | "emerald-velvet") => {
    setTheme(newTheme);
    localStorage.setItem("quran_theme", newTheme);
    localStorage.setItem("quran_dark_mode_tebyan", String(newTheme === "dark"));
    if (newTheme !== "dark") {
      setPreferredLightTheme(newTheme);
      localStorage.setItem("quran_preferred_light_theme", newTheme);
    }
  };

  const handleUpdateSettings = useCallback((newSettings: Partial<QuranSettings>) => {
    if (newSettings.autoScrollActive === true) {
      setShowBars(false);
    } else if (newSettings.autoScrollActive === false) {
      setShowBars(true);
    }
    setSettings((prev) => {
      const updated = { ...prev, ...newSettings };
      localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(updated));
      return updated;
    });
  }, []);

  const handleToggleBookmark = useCallback((surahNumber: number, surahName: string, ayahNumber?: number, category?: "reading" | "revision" | "memorization" | "contemplation") => {
    setBookmarks((prev) => {
      const list = Array.isArray(prev) ? prev : [];
      // Look for match
      const matchingIndex = list.findIndex(
        (b) => b.surahNumber === surahNumber && b.ayahNumber === ayahNumber
      );

      let updated: Bookmark[] = [];
      if (matchingIndex !== -1 && !category) {
        // Remove it
        updated = list.filter((_, i) => i !== matchingIndex);
      } else if (matchingIndex !== -1 && category) {
        // Just update category of existing bookmark
        updated = list.map((b, i) => i === matchingIndex ? { ...b, category } : b);
      } else {
        // Add new bookmark
        const options: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };
        const timeStr = new Date().toLocaleTimeString("ar-EG", options);
        const newBookmark: Bookmark = {
          id: `${surahNumber}-${ayahNumber || "start"}-${Date.now()}`,
          surahNumber,
          surahName,
          ayahNumber,
          timestamp: timeStr,
          category: category || "reading"
         };
        updated = [newBookmark, ...list];
      }

      localStorage.setItem(LOCAL_BOOKMARKS_KEY, JSON.stringify(updated));
      return updated;
    });
  }, []);

  const handleSelectSurahIndex = useCallback((surahNum: number, startAyah?: number, pageNumber?: number) => {
    let targetPage = pageNumber;
    if (!targetPage && surahNum) {
      if (startAyah) {
        const q = quartersList.find(q => q.surahNumber === surahNum && q.ayahNumber === startAyah);
        if (q && q.page) {
          targetPage = q.page;
        } else {
          targetPage = getSurahStartPage(surahNum);
        }
      } else {
        targetPage = getSurahStartPage(surahNum);
      }
    }

    setInitialAyahNumber(startAyah);
    setInitialPageNumber(targetPage);
    setActiveSurahNumber(surahNum);
    setLastOpenedSurah(surahNum);

    if (targetPage) {
      try {
        localStorage.setItem("quran_last_opened_page", String(targetPage));
        localStorage.removeItem("quran_scroll_position");
      } catch {}
    }
    try {
      localStorage.setItem("quran_last_opened_surah", String(surahNum));
      localStorage.removeItem("quran_scroll_position");
      if (startAyah !== undefined) {
        localStorage.setItem("quran_last_opened_ayah", String(startAyah));
      } else {
        localStorage.removeItem("quran_last_opened_ayah");
      }
    } catch {}

    // Ensure we are showing the home/reader tab
    setActiveTab("home");
  }, []);

  const handleChangeSurah = useCallback((surahNum: number, startAyah?: number, pageNum?: number) => {
    let targetPage = pageNum;
    if (!targetPage && surahNum) {
      if (startAyah) {
        const q = quartersList.find(q => q.surahNumber === surahNum && q.ayahNumber === startAyah);
        if (q && q.page) {
          targetPage = q.page;
        } else {
          targetPage = getSurahStartPage(surahNum);
        }
      } else {
        targetPage = getSurahStartPage(surahNum);
      }
    }

    setActiveSurahNumber(surahNum);
    setLastOpenedSurah(surahNum);
    setInitialAyahNumber(startAyah);
    if (targetPage) {
      setInitialPageNumber(targetPage);
      try {
        localStorage.setItem("quran_last_opened_page", String(targetPage));
        localStorage.removeItem("quran_scroll_position");
      } catch {}
    }
    if (surahNum) {
      try {
        localStorage.setItem("quran_last_opened_surah", String(surahNum));
        localStorage.removeItem("quran_scroll_position");
      } catch {}
    }
  }, []);

  const handleBackToCatalog = useCallback(() => {
    setActiveTab("home");
    setActiveSurahNumber(null);
    setInitialAyahNumber(undefined);
  }, []);

  // Synchronize current page, surah, and verse from ReadingScreen
  const handlePageChange = useCallback((page: number, surah: number, startAyah: number, selectedAyahNumber?: number) => {
    setLastOpenedSurah((prev) => (prev === surah ? prev : surah));
    const targetAyah = selectedAyahNumber || startAyah;
    setLastOpenedAyah((prev) => (prev === targetAyah ? prev : targetAyah));
    try {
      localStorage.setItem("quran_last_opened_page", String(page));
      localStorage.setItem("quran_last_opened_surah", String(surah));
      if (targetAyah) {
        localStorage.setItem("quran_last_opened_ayah", String(targetAyah));
      }
    } catch {}
  }, []);

  // Open the Library (Tafsir & Study) on the exact verses open on the Mushaf page
  const handleOpenLibrary = useCallback(() => {
    if (shareAyahData !== null) setShareAyahData(null);

    // 1. Determine currently active page in Mushaf
    let curPage = initialPageNumber;
    try {
      const saved = localStorage.getItem("quran_last_opened_page");
      if (saved) {
        const p = Number(saved);
        if (!isNaN(p) && p >= 1 && p <= 604) curPage = p;
      }
    } catch {}
    if (!curPage || isNaN(curPage)) curPage = 1;

    // 2. Lookup verses on that page
    const pageRange = getAyahsForPage(curPage);

    let targetSurah = lastOpenedSurah || (pageRange ? pageRange.surahNumber : 1);
    let targetAyah = lastOpenedAyah || (pageRange ? pageRange.startAyah : 1);

    try {
      const savedAyah = localStorage.getItem("quran_last_opened_ayah");
      const savedSurah = localStorage.getItem("quran_last_opened_surah");
      if (savedSurah) {
        const s = Number(savedSurah);
        if (!isNaN(s) && s >= 1 && s <= 114) targetSurah = s;
      }
      if (savedAyah) {
        const a = Number(savedAyah);
        if (!isNaN(a) && a >= 1) targetAyah = a;
      }
    } catch {}

    // Verify targetAyah belongs to the open page
    if (pageRange) {
      const surahsOnPage: number[] = [pageRange.surahNumber];
      const headers = SURAH_HEADER_POSITIONS[curPage] || [];
      headers.forEach((h) => {
        if (h && typeof h.surah === "number" && !surahsOnPage.includes(h.surah)) {
          surahsOnPage.push(h.surah);
        }
      });

      const isSurahOnPage = surahsOnPage.includes(targetSurah);
      if (!isSurahOnPage) {
        targetSurah = pageRange.surahNumber;
        targetAyah = pageRange.startAyah;
      } else if (targetSurah === pageRange.surahNumber) {
        if (targetAyah < pageRange.startAyah || targetAyah > pageRange.endAyah) {
          targetAyah = pageRange.startAyah;
        }
      }
    }

    if (!targetSurah || isNaN(targetSurah)) targetSurah = 1;
    if (!targetAyah || isNaN(targetAyah)) targetAyah = 1;

    setSettings((prev) => {
      const next = { ...prev, pageMode: "continuous" as const };
      try {
        localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });

    setActiveTab("home");
    setActiveSurahNumber(targetSurah);
    setInitialAyahNumber(targetAyah);
    setInitialPageNumber(curPage);
    setLastOpenedSurah(targetSurah);
    setLastOpenedAyah(targetAyah);
    setMushafClickTrigger((prev) => prev + 1);
  }, [initialPageNumber, lastOpenedSurah, lastOpenedAyah, shareAyahData]);

  // Return to the standard Mushaf page
  const handleOpenMushaf = useCallback(() => {
    if (shareAyahData !== null) setShareAyahData(null);

    let curPage = initialPageNumber;
    try {
      const saved = localStorage.getItem("quran_last_opened_page");
      if (saved) curPage = Number(saved);
    } catch {}
    if (!curPage || isNaN(curPage)) curPage = 1;

    setSettings((prev) => {
      const next = { ...prev, pageMode: "mushaf-svg" as const };
      try {
        localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });

    setActiveTab("home");
    setActiveSurahNumber(lastOpenedSurah || 1);
    setInitialAyahNumber(lastOpenedAyah);
    setInitialPageNumber(curPage);
    setMushafClickTrigger((prev) => prev + 1);
  }, [initialPageNumber, lastOpenedSurah, lastOpenedAyah, shareAyahData]);

  // Toggle bars visibility on single click, ignoring clicks on interactive components or actual verses/actions
  const handlePageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    
    // Ignore if target is inside a button, select, input, textarea, links, or specific interactive components
    if (target.closest('button, select, input, textarea, a, [role="button"], [class*="option-tray"], .ignore-bar-toggle, .cursor-pointer')) {
      return;
    }
    
    // Ignore if target is part of specific non-mushaf widgets like the rosary buttons
    if (target.closest('.sebha-circle, .tasbih-btn')) {
      return;
    }

    if (keepBarsAlwaysVisible) {
      return;
    }

    const toggleBarsClean = () => {
      if (showBars) {
        clearAutoHideTimer();
        setShowBars(false);
      } else {
        triggerShowBars(5000);
      }
    };

    if (settings.autoScrollActive && activeSurahNumber !== null && activeTab === "home") {
      toggleBarsClean();
      setScrollCapsuleToggleTrigger(prev => prev + 1);
    } else {
      toggleBarsClean();
    }
  };

  const t = translations[settings.language || "ar"];
  const isRtl = (settings.language || "ar") === "ar";

  return (
    <div 
      id="app-wrapper-frame" 
      onClick={handlePageClick}
      dir={isRtl ? "rtl" : "ltr"}
      className={`min-h-screen flex flex-col justify-between font-sans transition-colors duration-200 ${
        theme === "emerald-velvet"
          ? "bg-[#F1FAF5] text-black"
          : theme === "gold-velvet"
            ? "bg-[#FAF8F5] text-black" 
          : theme === "navy-velvet" 
            ? "bg-[#FFFFFF] text-slate-900" 
            : isDark 
              ? "bg-[#0b1219] text-slate-100" 
              : "bg-white text-slate-800"
      }`}
    >
      
      {/* Dynamic top banner branding (Only shown when not reading full-screen) */}
      {(activeSurahNumber === null || activeTab === "settings") && (
        <header 
          id="global-nav-header" 
          data-top-header="true"
          className={`fixed top-0 left-0 right-0 w-full z-[200] shadow-md select-none transition-[transform,opacity] duration-200 ease-out will-change-transform ${
            effectiveShowBars ? "translate-y-0 opacity-100" : "-translate-y-full opacity-0 pointer-events-none"
          } ${
            theme === "emerald-velvet"
              ? "bg-gradient-to-l from-[#064e3b] via-[#065f46] to-[#064e3b] border-b border-[#047857]/60 text-white"
              : theme === "gold-velvet"
                ? "bg-[#FAF8F5] border-b border-[#c5a85c]/30 text-[#011c14]"
                : theme === "navy-velvet"
                  ? "bg-[#1b3168] border-b border-[#3F63C6]/30 text-white"
                  : isDark
                    ? "bg-[#061e16] border-b border-emerald-500/30 text-white"
                    : "bg-gradient-to-l from-emerald-900 to-emerald-800 text-white"
          }`}
        >
          <div className="w-full max-w-6xl xl:max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-full flex items-center justify-between flex-row relative gap-2">
            {/* Right side: Index button */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                id="header-index-btn"
                onClick={() => {
                  setActiveTab("home");
                  setIndexTab("surahs");
                  setActiveSurahNumber(null);
                }}
                className={`py-1.5 sm:py-2 px-2.5 sm:px-3.5 lg:px-4 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 sm:gap-2 text-xs sm:text-sm lg:text-[15px] font-bold whitespace-nowrap shrink-0 ${
                  activeTab === "home" && activeSurahNumber === null
                    ? (theme === "emerald-velvet"
                        ? "bg-[#059669] text-white border border-[#34d399]/60 shadow-sm"
                        : theme === "navy-velvet" 
                          ? "bg-[#3F63C6] text-white border border-white/20" 
                          : theme === "gold-velvet" 
                            ? "bg-[#c5a85c] text-[#011c14] shadow-sm font-black border border-[#c5a85c]" 
                            : isDark
                              ? "bg-emerald-500 text-[#011a12] font-black border border-emerald-400"
                              : "bg-white/20 text-white")
                    : (theme === "emerald-velvet"
                        ? "bg-white/10 hover:bg-white/20 text-white border border-white/20"
                        : theme === "navy-velvet"
                          ? "bg-[#3F63C6]/15 hover:bg-[#3F63C6]/30 text-white hover:text-white/90 border border-[#3F63C6]/20"
                          : theme === "gold-velvet"
                            ? "bg-[#c5a85c]/10 hover:bg-[#c5a85c]/20 text-[#8c6b23] hover:text-[#011c14] border border-[#c5a85c]/25"
                            : isDark
                              ? "bg-[#022c22]/60 hover:bg-[#022c22] text-emerald-300 border border-emerald-500/30"
                              : "bg-emerald-950/30 hover:bg-emerald-950/50 text-emerald-100 hover:text-white")
                }`}
                title={t.index}
              >
                <List size={20} className={`w-4 h-4 sm:w-5 sm:h-5 lg:w-6 lg:h-6 shrink-0 ${activeTab === "home" && activeSurahNumber === null ? (theme === "gold-velvet" ? "text-[#011c14]" : theme === "emerald-velvet" ? "text-white" : theme === "navy-velvet" ? "text-white" : isDark ? "text-[#011a12]" : "text-white") : (theme === "navy-velvet" ? "text-white" : theme === "gold-velvet" ? "text-[#8c6b23]" : isDark ? "text-emerald-300" : theme === "emerald-velvet" ? "text-emerald-100" : "")}`} />
                <span>{t.index}</span>
              </button>
            </div>

            {/* Center space */}
            <div className="flex-1" />

            {/* Left side: Library, Download, Theme toggle and Settings */}
            <div className="flex items-center gap-1.5 sm:gap-2.5 lg:gap-3 shrink-0" dir={isRtl ? "rtl" : "ltr"}>
              <button
                id="header-library-btn"
                onClick={handleOpenLibrary}
                className={`py-1.5 sm:py-2 px-2.5 sm:px-3.5 lg:px-4 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 sm:gap-2 text-xs sm:text-sm lg:text-[15px] font-bold whitespace-nowrap shrink-0 ${
                  activeTab === "home" && settings.pageMode === "continuous"
                    ? (theme === "emerald-velvet" ? "bg-[#059669] text-white border border-[#34d399]/60 shadow-sm" : theme === "navy-velvet" ? "bg-[#3F63C6] text-white border border-white/20" : theme === "gold-velvet" ? "bg-[#c5a85c] text-[#011c14] shadow-sm font-black border border-[#c5a85c]" : isDark ? "bg-emerald-500 text-[#011a12] font-black border border-emerald-400" : "bg-white/20 text-white")
                    : (theme === "emerald-velvet"
                        ? "bg-white/10 hover:bg-white/20 text-white border border-white/20"
                        : theme === "navy-velvet"
                          ? "bg-[#3F63C6]/15 hover:bg-[#3F63C6]/30 text-white hover:text-white/90 border border-[#3F63C6]/20"
                          : theme === "gold-velvet"
                            ? "bg-[#c5a85c]/10 hover:bg-[#c5a85c]/20 text-[#8c6b23] hover:text-[#011c14] border border-[#c5a85c]/25"
                            : isDark
                              ? "bg-[#022c22]/60 hover:bg-[#022c22] text-emerald-300 border border-emerald-500/30"
                              : "bg-emerald-950/30 hover:bg-emerald-950/50 text-emerald-200 hover:text-white")
                }`}
                title={t.library}
              >
                <BookOpenCheck size={20} className={`w-4 h-4 sm:w-5 sm:h-5 lg:w-6 lg:h-6 shrink-0 ${activeTab === "home" && settings.pageMode === "continuous" ? (theme === "gold-velvet" ? "text-[#011c14]" : theme === "emerald-velvet" ? "text-white" : theme === "navy-velvet" ? "text-white" : isDark ? "text-[#011a12]" : "text-white") : (theme === "navy-velvet" ? "text-white" : theme === "gold-velvet" ? "text-[#8c6b23]" : isDark ? "text-emerald-300" : theme === "emerald-velvet" ? "text-emerald-100" : "")}`} />
                <span>{t.library}</span>
              </button>

              <button
                id="toggle-dark-mode-header-btn"
                onClick={handleToggleDarkMode}
                className={`p-2 sm:p-2.5 rounded-xl transition-all cursor-pointer flex items-center justify-center shrink-0 ${
                  theme === "emerald-velvet"
                    ? "bg-white/10 hover:bg-white/20 text-white border border-white/20"
                    : theme === "navy-velvet"
                      ? "bg-[#3F63C6]/15 hover:bg-[#3F63C6]/30 text-white hover:text-white/90 border border-[#3F63C6]/20"
                      : theme === "gold-velvet"
                        ? "bg-[#c5a85c]/10 hover:bg-[#c5a85c]/20 text-[#8c6b23] hover:text-[#011c14] border border-[#c5a85c]/25"
                        : isDark
                          ? "bg-[#022c22]/60 hover:bg-[#022c22] text-emerald-300 border border-emerald-500/30"
                          : "bg-emerald-950/30 hover:bg-emerald-950/50 text-emerald-200 hover:text-white"
                }`}
                title={isDark ? (isRtl ? "تفعيل الوضع المضيء" : "Enable Light Mode") : (isRtl ? "تفعيل الوضع الليلي" : "Enable Dark Mode")}
              >
                {isDark ? <Sun size={20} className="w-4 h-4 sm:w-5 sm:h-5 lg:w-6 lg:h-6 text-emerald-300" /> : <Moon size={20} className={`w-4 h-4 sm:w-5 sm:h-5 lg:w-6 lg:h-6 ${theme === "gold-velvet" ? "text-[#8c6b23]" : ""}`} />}
              </button>

              {/* Download / Storage Page Icon - Right of Settings */}
              <button
                id="header-storage-btn"
                onClick={() => {
                  if (activeTab === "storage") {
                    setActiveTab("home");
                  } else {
                    setActiveTab("storage");
                  }
                }}
                className={`py-1.5 sm:py-2 px-2 sm:px-3.5 lg:px-4 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 sm:gap-2 text-xs sm:text-sm lg:text-[15px] font-bold whitespace-nowrap shrink-0 ${
                  activeTab === "storage"
                    ? (theme === "emerald-velvet" ? "bg-[#059669] text-white border border-[#34d399]/60 shadow-sm" : theme === "navy-velvet" ? "bg-[#3F63C6] text-white border border-white/20" : theme === "gold-velvet" ? "bg-[#c5a85c] text-[#011c14] shadow-sm font-black border border-[#c5a85c]" : isDark ? "bg-emerald-500 text-[#011a12] font-black border border-emerald-400" : "bg-emerald-500 text-slate-950 font-bold")
                    : (theme === "emerald-velvet"
                        ? "bg-white/10 hover:bg-white/20 text-white border border-white/20"
                        : theme === "navy-velvet"
                          ? "bg-[#3F63C6]/15 hover:bg-[#3F63C6]/30 text-white hover:text-white/90 border border-[#3F63C6]/20"
                          : theme === "gold-velvet"
                            ? "bg-[#c5a85c]/10 hover:bg-[#c5a85c]/20 text-[#8c6b23] hover:text-[#011c14] border border-[#c5a85c]/25"
                            : isDark
                              ? "bg-[#022c22]/60 hover:bg-[#022c22] text-emerald-300 border border-emerald-500/30"
                              : "bg-emerald-950/30 hover:bg-emerald-950/50 text-emerald-200 hover:text-white")
                }`}
                title="إدارة التحميلات والتخزين"
              >
                <Download size={20} className={`w-4 h-4 sm:w-5 sm:h-5 lg:w-6 lg:h-6 shrink-0 ${activeTab === "storage" ? (theme === "emerald-velvet" ? "text-white" : theme === "gold-velvet" ? "text-[#011c14]" : isDark ? "text-[#011a12]" : "text-slate-950") : (theme === "navy-velvet" ? "text-white" : theme === "gold-velvet" ? "text-[#8c6b23]" : isDark ? "text-emerald-300" : theme === "emerald-velvet" ? "text-emerald-100" : "text-emerald-300")}`} />
                <span className="hidden sm:inline">التحميلات</span>
              </button>

              <button
                id="header-settings-btn"
                onClick={() => {
                  if (activeTab === "settings") {
                    setActiveTab("home");
                    if (activeSurahNumber === null) {
                      setActiveSurahNumber(lastOpenedSurah || 1);
                    }
                  } else {
                    setActiveTab("settings");
                    if (activeSurahNumber === null) {
                      setActiveSurahNumber(lastOpenedSurah || 1);
                    }
                  }
                }}
                className={`py-1.5 sm:py-2 px-2.5 sm:px-3.5 lg:px-4 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 sm:gap-2 text-xs sm:text-sm lg:text-[15px] font-bold whitespace-nowrap shrink-0 ${
                  activeTab === "settings"
                    ? (theme === "emerald-velvet" ? "bg-[#059669] text-white border border-[#34d399]/60 shadow-sm" : theme === "navy-velvet" ? "bg-[#3F63C6] text-white border border-white/20" : theme === "gold-velvet" ? "bg-[#c5a85c] text-[#011c14] shadow-sm font-black border border-[#c5a85c]" : isDark ? "bg-emerald-500 text-[#011a12] font-black border border-emerald-400" : "bg-emerald-500 text-slate-950 font-bold")
                    : (theme === "emerald-velvet"
                        ? "bg-white/10 hover:bg-white/20 text-white border border-white/20"
                        : theme === "navy-velvet"
                          ? "bg-[#3F63C6]/15 hover:bg-[#3F63C6]/30 text-white hover:text-white/90 border border-[#3F63C6]/20"
                          : theme === "gold-velvet"
                            ? "bg-[#c5a85c]/10 hover:bg-[#c5a85c]/20 text-[#8c6b23] hover:text-[#011c14] border border-[#c5a85c]/25"
                            : isDark
                              ? "bg-[#022c22]/60 hover:bg-[#022c22] text-emerald-300 border border-emerald-500/30"
                              : "bg-emerald-950/30 hover:bg-emerald-950/50 text-emerald-200 hover:text-white")
                }`}
                title={t.settings}
              >
                <Settings size={20} className={`w-4 h-4 sm:w-5 sm:h-5 lg:w-6 lg:h-6 shrink-0 ${activeTab === "settings" ? (theme === "emerald-velvet" ? "text-white" : theme === "gold-velvet" ? "text-[#011c14]" : isDark ? "text-[#011a12]" : "text-slate-950") : (theme === "navy-velvet" ? "text-white" : theme === "gold-velvet" ? "text-[#8c6b23]" : isDark ? "text-emerald-300" : theme === "emerald-velvet" ? "text-emerald-100" : "text-emerald-300")}`} />
                <span>{t.settings}</span>
              </button>
            </div>
          </div>
        </header>
      )}

      {/* Main Container Core Body */}
      <main 
        id="app-viewport" 
        className={`flex-1 w-full mx-auto ${
          activeTab === "home"
            ? "max-w-none px-0"
            : "max-w-6xl xl:max-w-7xl px-2 sm:px-5 lg:px-8"
        } ${
          activeTab !== "home" ? "pb-16 md:pb-20 xl:pb-24" : "pb-2"
        } ${
          activeSurahNumber === null 
            ? "pt-[62px] md:pt-[74px] xl:pt-[82px]"
            : (activeTab !== "home" ? "pt-6 md:pt-8" : "")
        }`}
      >
        <AnimatePresence mode="wait">
          <motion.div
            id="tab-view-home"
            key="home"
            initial={false}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
            className="relative"
          >
              <ReadingScreen
                surahNumber={activeSurahNumber !== null ? activeSurahNumber : (lastOpenedSurah || 1)}
                initialAyahNumber={activeSurahNumber !== null ? initialAyahNumber : lastOpenedAyah}
                initialPageNumber={initialPageNumber}
                onBack={handleBackToCatalog}
                bookmarks={bookmarks}
                onToggleBookmark={handleToggleBookmark}
                settings={settings}
                onChangeSettings={handleUpdateSettings}
                isDark={isDark}
                theme={theme}
                onChangeTheme={handleChangeTheme}
                onToggleDarkMode={handleToggleDarkMode}
                showBars={showBars}
                onToggleBars={handleToggleBars}
                scrollCapsuleToggleTrigger={scrollCapsuleToggleTrigger}
                mushafClickTrigger={mushafClickTrigger}
                activeTab={activeTab}
                isIndexOpen={activeSurahNumber === null}
                onCloseIndex={() => setActiveSurahNumber(lastOpenedSurah || 1)}
                onOpenIndex={(tab = "surahs") => {
                  setIndexTab(tab);
                  setActiveSurahNumber(null);
                }}
                onChangeSurah={handleChangeSurah}
                onPageChange={handlePageChange}
                onRecitationStateChange={setIsRecitationActive}
                onShowBarsChange={handleShowBarsChange}
                onActiveTabChange={setActiveTab}
                onSyncPlaybackStates={setPlaybackSync}
                onOpenShareAyah={handleOpenShareAyah}
              />

              <AnimatePresence>
                {activeSurahNumber === null && (
                  <motion.div 
                    initial={false}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0 }}
                    className="fixed inset-0 z-[140] flex items-end justify-center cursor-default bg-black/45 backdrop-blur-[1px]"
                    onClick={(e) => {
                      if (e.target === e.currentTarget) {
                        handleSelectSurahIndex(lastOpenedSurah || 1);
                      }
                    }}
                  >
                    <IndexScreen
                      onSelectSurah={handleSelectSurahIndex}
                      bookmarks={bookmarks}
                      isDark={isDark}
                      theme={theme}
                      language={settings.language || "ar"}
                      initialTab={indexTab}
                      currentSurahNumber={lastOpenedSurah || 1}
                      currentAyahNumber={lastOpenedAyah || 1}
                      currentPageNumber={initialPageNumber}
                    />
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Full Screen Popups for Khatmah, Bookmarks, Recitation, Storage, and Settings */}
              {createPortal(
                <AnimatePresence>
                  {(activeTab === "khatmah" || activeTab === "favorites" || activeTab === "recitation" || activeTab === "settings" || activeTab === "storage" || activeTab === "share") && (
                    <React.Fragment key="app-sheet-fragment">
                      {/* Backdrop */}
                      <motion.div
                        key="app-sheet-backdrop"
                        initial={false}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0 }}
                        style={
                          activeTab === "favorites" || activeTab === "khatmah" || activeTab === "recitation"
                            ? { top: "calc(var(--header-height) + env(safe-area-inset-top, 0px))" }
                            : undefined
                        }
                        className={`fixed left-0 right-0 bottom-0 bg-black/50 backdrop-blur-xs cursor-pointer ${
                          activeTab === "favorites" || activeTab === "khatmah" || activeTab === "recitation" ? "z-[300]" : "top-0 z-[480]"
                        }`}
                        onClick={() => setActiveTab("home")}
                      />

                      {/* 100% Full Screen Sheet Wrapper */}
                      <motion.div
                        id="app-sheet-wrapper"
                        key="app-sheet-wrapper"
                        initial={false}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0 }}
                        onClick={(e) => e.stopPropagation()}
                        style={
                          activeTab === "favorites" || activeTab === "khatmah" || activeTab === "recitation"
                            ? {
                                top: "calc(var(--header-height) + env(safe-area-inset-top, 0px))",
                                height: "calc(100dvh - var(--header-height) - env(safe-area-inset-top, 0px))",
                              }
                            : undefined
                        }
                        className={`fixed left-0 right-0 bottom-0 w-full shadow-2xl flex flex-col overflow-hidden ${
                          activeTab === "favorites" || activeTab === "khatmah" || activeTab === "recitation" ? "z-[310]" : "top-0 h-full z-[490]"
                        } ${
                          theme === "emerald-velvet"
                            ? "bg-[#F1FAF5] text-[#0f172a]"
                            : theme === "gold-velvet"
                            ? "bg-[#FAF8F5] text-slate-800"
                            : theme === "navy-velvet"
                            ? "bg-white text-slate-800"
                            : isDark 
                            ? "bg-[#09121a] text-slate-100" 
                            : "bg-white text-slate-800"
                        }`}
                      >
                        {/* Top Header Bar inside Full Screen Overlay */}
                        <div 
                          id="sheet-top-header"
                          data-top-header="true"
                          className={`app-sheet-top-header px-4 sm:px-6 lg:px-8 py-2.5 sm:py-3.5 border-b flex items-center justify-between gap-2 sm:gap-4 shrink-0 transition-[transform,opacity] duration-200 ease-out will-change-transform ${
                            effectiveShowBars || activeTab === "favorites" || activeTab === "khatmah" || activeTab === "recitation" || activeTab === "share" ? "translate-y-0 opacity-100 max-h-20" : "-translate-y-full opacity-0 max-h-0 py-0 overflow-hidden pointer-events-none border-transparent"
                          } ${
                          theme === "emerald-velvet"
                            ? "bg-gradient-to-l from-[#064e3b] via-[#065f46] to-[#064e3b] border-[#047857]/60 text-white"
                            : theme === "navy-velvet"
                            ? "bg-slate-900 border-slate-800 text-white"
                            : theme === "gold-velvet"
                            ? "bg-[#FAF8F5] border-[#c5a85c]/30 text-[#011c14]"
                            : isDark
                            ? "bg-[#061e16] border-b border-emerald-500/30 text-white"
                            : "bg-emerald-900 border-emerald-800 text-white"
                        }`}>
                          {/* Title & Icon */}
                          <div className="flex items-center gap-2 sm:gap-2.5 font-bold text-sm sm:text-base lg:text-lg whitespace-nowrap shrink-0">
                            {activeTab === "recitation" && <Headphones size={20} className={`w-5 h-5 lg:w-6 lg:h-6 shrink-0 ${theme === "emerald-velvet" ? "text-[#6ee7b7]" : theme === "gold-velvet" ? "text-[#c5a85c]" : isDark ? "text-emerald-300" : "text-emerald-400"}`} />}
                            {activeTab === "khatmah" && <Calendar size={20} className={`w-5 h-5 lg:w-6 lg:h-6 shrink-0 ${theme === "emerald-velvet" ? "text-[#6ee7b7]" : theme === "gold-velvet" ? "text-[#c5a85c]" : isDark ? "text-emerald-300" : "text-amber-400"}`} />}
                            {activeTab === "favorites" && <BookmarkIcon size={20} className={`w-5 h-5 lg:w-6 lg:h-6 shrink-0 ${theme === "emerald-velvet" ? "text-[#6ee7b7]" : theme === "gold-velvet" ? "text-[#c5a85c]" : isDark ? "text-emerald-300" : "text-emerald-400"}`} />}
                            {activeTab === "storage" && <Download size={20} className={`w-5 h-5 lg:w-6 lg:h-6 shrink-0 ${theme === "emerald-velvet" ? "text-[#6ee7b7]" : theme === "gold-velvet" ? "text-[#c5a85c]" : isDark ? "text-emerald-300" : "text-[#34d399]"}`} />}
                            {activeTab === "settings" && <Settings size={20} className={`w-5 h-5 lg:w-6 lg:h-6 shrink-0 ${theme === "emerald-velvet" ? "text-[#6ee7b7]" : theme === "gold-velvet" ? "text-[#c5a85c]" : isDark ? "text-emerald-300" : "text-emerald-400"}`} />}
                            {activeTab === "share" && <Share2 size={20} className={`w-5 h-5 lg:w-6 lg:h-6 shrink-0 ${theme === "emerald-velvet" ? "text-[#6ee7b7]" : theme === "gold-velvet" ? "text-[#c5a85c]" : isDark ? "text-emerald-300" : "text-emerald-400"}`} />}
                            <span className="truncate">
                              {activeTab === "recitation" && "التلاوة"}
                              {activeTab === "khatmah" && "الختمة"}
                              {activeTab === "favorites" && "علاماتي"}
                              {activeTab === "storage" && "التحميلات"}
                              {activeTab === "settings" && "الإعدادات"}
                              {activeTab === "share" && "مشاركة الآيات"}
                            </span>
                          </div>

                          {/* Navigation Pills inside Full Screen View */}
                          <div className={`hidden sm:flex items-center gap-1 lg:gap-1.5 p-1 lg:p-1.5 rounded-xl text-xs sm:text-sm lg:text-[15px] whitespace-nowrap ${
                            theme === "emerald-velvet"
                              ? "bg-white/10 border border-white/20 text-white"
                              : isDark
                              ? "bg-[#022c22]/70 border border-emerald-500/30 text-emerald-100"
                              : "bg-black/10 dark:bg-white/10"
                          }`}>
                            <button
                              onClick={() => setActiveTab("recitation")}
                              className={`px-2.5 lg:px-3.5 py-1 lg:py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap shrink-0 ${
                                activeTab === "recitation"
                                  ? (theme === "emerald-velvet" ? "bg-[#059669] text-white font-bold shadow-sm" : "bg-emerald-600 text-white font-bold")
                                  : "opacity-80 hover:opacity-100"
                              }`}
                            >
                              التلاوة
                            </button>
                            <button
                              onClick={() => setActiveTab("khatmah")}
                              className={`px-2.5 lg:px-3.5 py-1 lg:py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap shrink-0 ${
                                activeTab === "khatmah"
                                  ? (theme === "emerald-velvet" ? "bg-[#059669] text-white font-bold shadow-sm" : "bg-emerald-600 text-white font-bold")
                                  : "opacity-80 hover:opacity-100"
                              }`}
                            >
                              الختمة
                            </button>
                            <button
                              onClick={() => setActiveTab("favorites")}
                              className={`px-2.5 lg:px-3.5 py-1 lg:py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap shrink-0 ${
                                activeTab === "favorites"
                                  ? (theme === "emerald-velvet" ? "bg-[#059669] text-white font-bold shadow-sm" : "bg-emerald-600 text-white font-bold")
                                  : "opacity-80 hover:opacity-100"
                              }`}
                            >
                              علاماتي
                            </button>
                            <button
                              onClick={() => setActiveTab("storage")}
                              className={`px-2.5 lg:px-3.5 py-1 lg:py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap shrink-0 ${
                                activeTab === "storage"
                                  ? (theme === "emerald-velvet" ? "bg-[#059669] text-white font-bold shadow-sm" : "bg-emerald-600 text-white font-bold")
                                  : "opacity-80 hover:opacity-100"
                              }`}
                            >
                              التحميلات
                            </button>
                            <button
                              onClick={() => handleOpenShareAyah()}
                              className={`px-2.5 lg:px-3.5 py-1 lg:py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap shrink-0 ${
                                activeTab === "share"
                                  ? (theme === "emerald-velvet" ? "bg-[#059669] text-white font-bold shadow-sm" : "bg-emerald-600 text-white font-bold")
                                  : "opacity-80 hover:opacity-100"
                              }`}
                            >
                              مشاركة الآيات
                            </button>
                            <button
                              onClick={() => setActiveTab("settings")}
                              className={`px-2.5 lg:px-3.5 py-1 lg:py-1.5 rounded-lg transition cursor-pointer whitespace-nowrap shrink-0 ${
                                activeTab === "settings"
                                  ? (theme === "emerald-velvet" ? "bg-[#059669] text-white font-bold shadow-sm" : "bg-emerald-600 text-white font-bold")
                                  : "opacity-80 hover:opacity-100"
                              }`}
                            >
                              الإعدادات
                            </button>
                          </div>

                          {/* Close Button */}
                          <button
                            onClick={() => setActiveTab("home")}
                            className="p-2 rounded-xl transition cursor-pointer bg-red-500/10 hover:bg-red-500/20 border border-red-500/25 text-red-500 dark:text-red-400 flex items-center justify-center hover:scale-105 active:scale-95 shrink-0"
                            title="إغلاق و العودة للمصحف"
                          >
                            <X size={20} className="w-5 h-5 lg:w-6 lg:h-6 text-red-500 dark:text-red-400 stroke-[2.5px]" />
                          </button>
                        </div>

                        {/* Full Screen Content Body - Stretches responsively to full width on large displays and landscape */}
                        <div className="flex-1 overflow-y-auto custom-scrollbar [scrollbar-gutter:stable] p-3 sm:p-6 md:p-8 pb-28 w-full max-w-none">
                          {activeTab === "storage" && (
                            <StorageManagerScreen
                              isDark={isDark}
                              theme={theme}
                              onClose={() => setActiveTab("home")}
                            />
                          )}
                          {activeTab === "settings" && (
                            <SettingsScreen
                              settings={settings}
                              onChangeSettings={handleUpdateSettings}
                              isDark={isDark}
                              onToggleDarkMode={handleToggleDarkMode}
                              theme={theme}
                              onChangeTheme={handleChangeTheme}
                              inDrawer={true}
                              onClose={() => setActiveTab("home")}
                            />
                          )}
                          {activeTab === "khatmah" && (
                            <KhatmahScreen
                              isDark={isDark}
                              theme={theme}
                              onSelectSurah={(surahNum) => {
                                handleSelectSurahIndex(surahNum);
                                setActiveTab("home");
                              }}
                            />
                          )}
                          {activeTab === "recitation" && (
                            <RecitationScreen
                              settings={settings}
                              onChangeSettings={handleUpdateSettings}
                              isDark={isDark}
                              theme={theme}
                              playback={playbackSync}
                              activeSurahNumber={activeSurahNumber || 1}
                              onChangeSurahNumber={(num) => handleChangeSurah(num, 1)}
                            />
                          )}
                          {activeTab === "favorites" && (
                            <FavoritesScreen
                              bookmarks={bookmarks}
                              onSelectSurah={(surahNum, startAyah) => {
                                handleSelectSurahIndex(surahNum, startAyah);
                                setActiveTab("home");
                              }}
                              onClearAll={() => {
                                setBookmarks([]);
                                localStorage.setItem("quran_bookmarks_tebyan", JSON.stringify([]));
                              }}
                              onRemoveBookmark={(surahNum, ayahNum) => {
                                handleToggleBookmark(surahNum, "", ayahNum);
                              }}
                              isDark={isDark}
                              theme={theme}
                            />
                          )}
                          {activeTab === "share" && (
                            <ShareAyahPage
                              initialData={shareAyahData}
                              theme={theme}
                              isDark={isDark}
                              onClose={() => setActiveTab("home")}
                            />
                          )}
                        </div>
                      </motion.div>
                    </React.Fragment>
                  )}
                </AnimatePresence>,
                document.body
              )}
            </motion.div>
        </AnimatePresence>
      </main>



      {/* Floating Bottom Navigation Tab Bar */}
      <nav 
        id="floating-bottom-menu" 
        data-bottom-bar="true"
        className={`fixed bottom-0 left-0 right-0 w-full z-[500] border-t shadow-[0_-4px_20px_rgba(0,0,0,0.1)] rounded-t-2xl ${
          keepBarsAlwaysVisible
            ? "translate-y-0 opacity-100 pointer-events-auto"
            : `transition-[transform,opacity] duration-200 ease-out will-change-transform ${
                effectiveShowBars ? "translate-y-0 opacity-100 pointer-events-auto" : "translate-y-full opacity-0 pointer-events-none"
              }`
        } ${
          theme === "emerald-velvet"
            ? "bg-white/95 border-[#a7f3d0] text-[#065f46]"
            : theme === "gold-velvet"
              ? "bg-[#FAF8F5] border-[#c5a85c]/35 text-black"
              : theme === "navy-velvet"
                ? "bg-white/95 border-slate-200 text-slate-800"
                : isDark
                  ? "bg-[#061e16]/98 border-emerald-500/30 text-white"
                  : "bg-white/95 border-slate-200 text-slate-800"
        }`}
      >
        <div className="w-full max-w-5xl xl:max-w-6xl mx-auto flex items-center justify-around text-center select-none text-[10.5px] sm:text-xs md:text-sm lg:text-[15px] font-bold px-2 sm:px-6 lg:px-8 py-1.5 sm:py-2">
          {/* 1. home (Catalog/Reading) */}
          <button
            id="nav-tab-home"
            onClick={handleOpenMushaf}
            className={`flex-1 flex flex-col items-center gap-0.5 sm:gap-1 py-0.5 sm:py-1 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === "home" && settings.pageMode !== "continuous" && activeSurahNumber !== null
                ? (theme === "emerald-velvet" ? "text-[#059669] font-black" : theme === "navy-velvet" ? "text-[#3F63C6] font-black" : theme === "gold-velvet" ? "text-[#c5a85c] font-black" : isDark ? "text-emerald-300 font-black" : "text-emerald-500 font-bold")
                : (theme === "emerald-velvet" ? "text-[#065f46]/55 hover:text-[#065f46]" : isDark ? "text-slate-400 hover:text-emerald-300" : "text-slate-400 hover:text-slate-600")
            }`}
          >
            <BookOpen size={18} className={`w-[18px] h-[18px] sm:w-5 sm:h-5 md:w-6 md:h-6 lg:w-[26px] lg:h-[26px] ${activeTab === "home" && settings.pageMode !== "continuous" && activeSurahNumber !== null ? "stroke-[2.5px]" : "stroke-[1.8px]"}`} />
            <span>{t.mushaf}</span>
          </button>

          {/* 2. Verse by Verse (Continuous Mushaf / آية آية) مباشرة بعد المصحف */}
          <button
            id="nav-tab-tafsir"
            onClick={handleOpenLibrary}
            className={`flex-1 flex flex-col items-center gap-0.5 sm:gap-1 py-0.5 sm:py-1 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === "home" && settings.pageMode === "continuous"
                ? (theme === "emerald-velvet" ? "text-[#059669] font-black" : theme === "navy-velvet" ? "text-[#3F63C6] font-black" : theme === "gold-velvet" ? "text-[#c5a85c] font-black" : isDark ? "text-emerald-300 font-black" : "text-emerald-500 font-bold")
                : (theme === "emerald-velvet" ? "text-[#065f46]/55 hover:text-[#065f46]" : isDark ? "text-slate-400 hover:text-emerald-300" : "text-slate-400 hover:text-slate-600")
            }`}
          >
            <Library size={18} className={`w-[18px] h-[18px] sm:w-5 sm:h-5 md:w-6 md:h-6 lg:w-[26px] lg:h-[26px] ${activeTab === "home" && settings.pageMode === "continuous" ? "stroke-[2.5px]" : "stroke-[1.8px]"}`} />
            <span>{t.tafsirs}</span>
          </button>

          {/* 3. Recitation Tab */}
          <button
            id="nav-tab-recitation"
            onClick={() => {
              if (activeTab === "recitation") {
                setActiveTab("home");
              } else {
                setActiveTab("recitation");
              }
            }}
            className={`flex-1 flex flex-col items-center gap-0.5 sm:gap-1 py-0.5 sm:py-1 transition-colors cursor-pointer relative whitespace-nowrap ${
              activeTab === "recitation"
                ? (theme === "emerald-velvet" ? "text-[#059669] font-black" : theme === "navy-velvet" ? "text-[#3F63C6] font-black" : theme === "gold-velvet" ? "text-[#c5a85c] font-black" : isDark ? "text-emerald-300 font-black" : "text-emerald-500 font-bold")
                : (theme === "emerald-velvet" ? "text-[#065f46]/55 hover:text-[#065f46]" : isDark ? "text-slate-400 hover:text-emerald-300" : "text-slate-400 hover:text-slate-600")
            }`}
          >
            <div className="relative flex items-center justify-center">
              <Headphones 
                size={18} 
                className={`w-[18px] h-[18px] sm:w-5 sm:h-5 md:w-6 md:h-6 lg:w-[26px] lg:h-[26px] ${activeTab === "recitation" ? "stroke-[2.5px]" : "stroke-[1.8px]"}`} 
              />
              {playbackSync?.isPlaying && (
                <span className="absolute -top-1 -right-1 flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                </span>
              )}
            </div>
            <span>{t.recitation}</span>
          </button>

          {/* 4. Khatmah Organizer */}
          <button
            id="nav-tab-khatmah"
            onClick={() => {
              if (activeTab === "khatmah") {
                setActiveTab("home");
              } else {
                setActiveTab("khatmah");
              }
            }}
            className={`flex-1 flex flex-col items-center gap-0.5 sm:gap-1 py-0.5 sm:py-1 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === "khatmah"
                ? (theme === "emerald-velvet" ? "text-[#059669] font-black" : theme === "navy-velvet" ? "text-[#3F63C6] font-black" : theme === "gold-velvet" ? "text-[#c5a85c] font-black" : isDark ? "text-emerald-300 font-black" : "text-emerald-500 font-bold")
                : (theme === "emerald-velvet" ? "text-[#065f46]/55 hover:text-[#065f46]" : isDark ? "text-slate-400 hover:text-emerald-300" : "text-slate-400 hover:text-slate-600")
            }`}
          >
            <Calendar size={18} className={`w-[18px] h-[18px] sm:w-5 sm:h-5 md:w-6 md:h-6 lg:w-[26px] lg:h-[26px] ${activeTab === "khatmah" ? "stroke-[2.5px]" : "stroke-[1.8px]"}`} />
            <span>{t.khatmah}</span>
          </button>

          {/* 5. Favorites / Bookmarks */}
          <button
            id="nav-tab-favorites"
            onClick={() => {
              if (activeTab === "favorites") {
                setActiveTab("home");
              } else {
                setActiveTab("favorites");
              }
            }}
            className={`flex-1 flex flex-col items-center gap-0.5 sm:gap-1 py-0.5 sm:py-1 transition-colors cursor-pointer relative whitespace-nowrap ${
              activeTab === "favorites"
                ? (theme === "emerald-velvet" ? "text-[#059669] font-black" : theme === "navy-velvet" ? "text-[#3F63C6] font-black" : theme === "gold-velvet" ? "text-[#c5a85c] font-black" : isDark ? "text-emerald-300 font-black" : "text-emerald-500 font-bold")
                : (theme === "emerald-velvet" ? "text-[#065f46]/55 hover:text-[#065f46]" : isDark ? "text-slate-400 hover:text-emerald-300" : "text-slate-400 hover:text-slate-600")
            }`}
          >
            <BookmarkIcon 
              size={18} 
              className={`w-[18px] h-[18px] sm:w-5 sm:h-5 md:w-6 md:h-6 lg:w-[26px] lg:h-[26px] ${
                activeTab === "favorites"
                  ? (theme === "emerald-velvet" ? "stroke-[2.5px] text-[#059669]" : theme === "navy-velvet" ? "stroke-[2.5px] text-[#3F63C6]" : theme === "gold-velvet" ? "stroke-[2.5px] text-[#c5a85c]" : isDark ? "stroke-[2.5px] text-emerald-300" : "stroke-[2.5px] fill-emerald-500/20 text-emerald-500")
                  : "stroke-[1.8px]"
              } ${bookmarks.length > 0 ? (theme === "emerald-velvet" ? "text-[#059669] fill-[#059669]/20" : theme === "navy-velvet" ? "text-[#3F63C6] fill-[#3F63C6]/20" : theme === "gold-velvet" ? "text-[#c5a85c] fill-[#c5a85c]/20" : isDark ? "text-emerald-300 fill-emerald-500/20" : "text-emerald-500 fill-emerald-500") : ""}`} 
            />
            <span>{t.bookmarks}</span>
            {bookmarks.length > 0 && (
              <span className={`absolute top-0.5 right-1 md:right-3 lg:right-5 flex h-3.5 w-3.5 sm:h-4 sm:w-4 rounded-full text-[8px] sm:text-[10px] items-center justify-center font-bold shadow-xs ${
                theme === "emerald-velvet" ? "bg-[#059669] text-white" : isDark ? "bg-emerald-500 text-[#011a12]" : "bg-emerald-500 text-white"
              }`}>
                {bookmarks.length}
              </span>
            )}
          </button>

          {/* 6. Share Ayah Page Tab */}
          <button
            id="nav-tab-share-ayah"
            onClick={(e) => {
              e.stopPropagation();
              if (activeTab === "share") {
                setActiveTab("home");
              } else {
                handleOpenShareAyah();
              }
            }}
            title={t.shareAyah}
            className={`flex-1 flex flex-col items-center gap-0.5 sm:gap-1 py-0.5 sm:py-1 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === "share"
                ? (theme === "emerald-velvet" ? "text-[#059669] font-black" : theme === "navy-velvet" ? "text-[#3F63C6] font-black" : theme === "gold-velvet" ? "text-[#c5a85c] font-black" : isDark ? "text-emerald-300 font-black" : "text-emerald-500 font-bold")
                : (theme === "emerald-velvet" ? "text-[#065f46]/55 hover:text-[#065f46]" : isDark ? "text-slate-400 hover:text-emerald-300" : "text-slate-400 hover:text-slate-600")
            }`}
          >
            <Share2 size={18} className={`w-[18px] h-[18px] sm:w-5 sm:h-5 md:w-6 md:h-6 lg:w-[26px] lg:h-[26px] ${activeTab === "share" ? "stroke-[2.5px]" : "stroke-[1.8px]"}`} />
            <span>{t.shareAyah}</span>
          </button>
        </div>
      </nav>

    </div>
  );
}
