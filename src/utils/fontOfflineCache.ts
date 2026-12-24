/**
 * Offline font caching and preloader utility.
 * Stores core fonts in IndexedDB and registers them in document.fonts
 * to ensure 100% offline availability without needing an internet connection.
 */

const DB_NAME = "quran_fonts_cache_v1";
const STORE_NAME = "font_binaries";

let dbInstance: Promise<IDBDatabase> | null = null;

function getFontDB(): Promise<IDBDatabase> {
  if (dbInstance) return dbInstance;
  dbInstance = new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      return reject(new Error("IndexedDB not supported"));
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = (e) => {
      const db = (e.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbInstance = null;
      reject(req.error);
    };
  });
  return dbInstance;
}

async function getCachedFont(fontKey: string): Promise<ArrayBuffer | null> {
  try {
    const db = await getFontDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(fontKey);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function saveFont(fontKey: string, buffer: ArrayBuffer): Promise<void> {
  try {
    const db = await getFontDB();
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    store.put(buffer, fontKey);
  } catch {
    // ignore
  }
}

export interface FontConfig {
  family: string;
  url: string;
  weight?: string;
  style?: string;
  unicodeRange?: string;
}

const AMIRI_ARABIC_UNICODE_RANGE =
  "U+0600-06FF, U+0750-077F, U+0870-089F, U+08A0-08FF, U+200C-200F, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FEFF";

const CORE_FONTS: FontConfig[] = [
  { family: "UthmanicHafs", url: "/fonts/uthman-tn1-ver10.woff2", weight: "400" },
  { family: "UthmanicHafs", url: "/fonts/uthman-tn1-b-ver10.woff2", weight: "700" },
  { family: "UthmanTaha", url: "/fonts/uthman-tn1-ver10.woff2", weight: "400" },
  { family: "UthmanTaha", url: "/fonts/uthman-tn1-b-ver10.woff2", weight: "700" },
  { family: "UthmanTaha", url: "/fonts/uthman-taha.woff2" },
  { family: "UthmanTahaNaskh", url: "/fonts/uthman-tn1-ver10.woff2", weight: "400" },
  { family: "UthmanTahaNaskh", url: "/fonts/uthman-tn1-b-ver10.woff2", weight: "700" },
  { family: "QCF4_QBSML", url: "/fonts/QCF4_QBSML.woff2" },
  { family: "QCF4_Hafs_01", url: "/fonts/QCF4_Hafs_01_W.woff2" },
  { family: "Amiri", url: "/fonts/amiri-regular.woff2", weight: "400", unicodeRange: AMIRI_ARABIC_UNICODE_RANGE },
  { family: "Amiri", url: "/fonts/amiri-bold.woff2", weight: "700", unicodeRange: AMIRI_ARABIC_UNICODE_RANGE },
  { family: "Cairo", url: "/fonts/cairo-arabic.woff2" },
  { family: "Cairo", url: "/fonts/cairo-variable.woff2" },
  { family: "Noto Naskh Arabic", url: "/fonts/noto-naskh-arabic-regular.woff2", weight: "400" },
  { family: "Noto Naskh Arabic", url: "/fonts/noto-naskh-arabic-bold.woff2", weight: "700" },
  { family: "Scheherazade New", url: "/fonts/scheherazade-new-regular.woff2", weight: "400" },
  { family: "Scheherazade New", url: "/fonts/scheherazade-new-bold.woff2", weight: "700" },
  { family: "Aref Ruqaa", url: "/fonts/aref-ruqaa-regular.ttf", weight: "400" },
  { family: "Aref Ruqaa", url: "/fonts/aref-ruqaa-bold.ttf", weight: "700" },
];

const urlBufferCache = new Map<string, ArrayBuffer>();
const inFlightUrlFetches = new Map<string, Promise<ArrayBuffer | null>>();
let fontSyncPromise: Promise<boolean> | null = null;
let fontsRateLimitedUntil = 0;
let fontsInstantPassDone = false;

function isFontRateLimited(): boolean {
  return Date.now() < fontsRateLimitedUntil;
}

async function fetchFontBufferByUrl(url: string): Promise<ArrayBuffer | null> {
  if (urlBufferCache.has(url)) {
    return urlBufferCache.get(url)!;
  }
  if (inFlightUrlFetches.has(url)) {
    return inFlightUrlFetches.get(url)!;
  }
  if (isFontRateLimited()) {
    return null;
  }

  const p = (async (): Promise<ArrayBuffer | null> => {
    try {
      const res = await fetch(url);
      if (res.status === 429) {
        fontsRateLimitedUntil = Date.now() + 60_000;
        return null;
      }
      if (!res.ok) return null;
      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      if (contentType.includes("text/html") || contentType.includes("text/plain")) {
        return null;
      }
      const buffer = await res.arrayBuffer();
      urlBufferCache.set(url, buffer);
      return buffer;
    } catch {
      return null;
    } finally {
      inFlightUrlFetches.delete(url);
    }
  })();

  inFlightUrlFetches.set(url, p);
  return p;
}

function getFontCacheKey(font: FontConfig): string {
  return `${font.family}_${font.weight || "normal"}_${font.url}`;
}

async function getCachedFontForConfig(font: FontConfig): Promise<ArrayBuffer | null> {
  if (urlBufferCache.has(font.url)) {
    return urlBufferCache.get(font.url)!;
  }
  const buffer = await getCachedFont(getFontCacheKey(font));
  if (buffer) {
    urlBufferCache.set(font.url, buffer);
  }
  return buffer;
}

/**
 * Pre-caches and loads core Arabic & Quranic fonts offline into document.fonts
 * Immediately registers existing IndexedDB cached fonts, then fetches any missing fonts once.
 */
export async function initOfflineFonts(): Promise<void> {
  if (typeof window === "undefined" || !("fonts" in document)) return;

  // 1. Instant pass (once): immediately register any fonts that are already stored in IndexedDB
  if (!fontsInstantPassDone) {
    fontsInstantPassDone = true;
    for (const font of CORE_FONTS) {
      try {
        const buffer = await getCachedFontForConfig(font);
        if (buffer && !document.fonts.check(`14px "${font.family}"`)) {
          const fontFace = new FontFace(font.family, buffer, {
            weight: font.weight || "normal",
            style: font.style || "normal",
            ...(font.unicodeRange ? { unicodeRange: font.unicodeRange } : {}),
          });
          await fontFace.load();
          document.fonts.add(fontFace);
        }
      } catch (_) {}
    }
  }

  // 2. Background sync (deduplicated single run): fetch and save any un-cached fonts
  if (fontSyncPromise) return;

  const scheduleSync = () => {
    ensureAllFontsOffline().catch(() => {});
  };

  if ("requestIdleCallback" in window) {
    (window as any).requestIdleCallback(scheduleSync, { timeout: 2000 });
  } else {
    setTimeout(scheduleSync, 1200);
  }
}

/**
 * Explicitly forces pre-caching of all core fonts for guaranteed offline usage
 * Deduplicates shared URLs and backs off cleanly on HTTP 429 rate limits.
 */
export async function ensureAllFontsOffline(onProgress?: (loaded: number, total: number) => void): Promise<boolean> {
  if (typeof window === "undefined") return true;
  if (fontSyncPromise) return fontSyncPromise;

  fontSyncPromise = (async () => {
    let loaded = 0;
    const total = CORE_FONTS.length;

    for (const font of CORE_FONTS) {
      try {
        const cacheKey = getFontCacheKey(font);
        let buffer = await getCachedFontForConfig(font);
        if (!buffer) {
          if (isFontRateLimited()) {
            break;
          }
          buffer = await fetchFontBufferByUrl(font.url);
          if (buffer) {
            await saveFont(cacheKey, buffer);
          }
        }
        if (buffer && typeof document !== "undefined" && "fonts" in document) {
          if (!document.fonts.check(`14px "${font.family}"`)) {
            const fontFace = new FontFace(font.family, buffer, {
              weight: font.weight || "normal",
              style: font.style || "normal",
              ...(font.unicodeRange ? { unicodeRange: font.unicodeRange } : {}),
            });
            await fontFace.load();
            document.fonts.add(fontFace);
          }
        }
        loaded++;
        if (onProgress) onProgress(loaded, total);
      } catch (_) {
        // Continue with remaining fonts
      }
    }

    return true;
  })().finally(() => {
    // Allow retry later if we were rate-limited; otherwise keep resolved state for this session
    if (isFontRateLimited()) {
      fontSyncPromise = null;
    }
  });

  return fontSyncPromise;
}
