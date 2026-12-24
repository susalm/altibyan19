/**
 * Utility functions for Quran API calls with automatic fallbacks
 * for static web hosting (e.g. Hostinger, cPanel, Vercel static) where
 * Node.js server.ts API proxies are not running or return 404 / index.html.
 */

import { getCachedPageSvg, saveCachedPageSvg } from "./quranPageCache";
import { getOfflineMukhtasarTafsir, getOfflineMukhtasarTafsirFallback } from "./mukhtasarBook";
import { getOfflineAysarTafsir, getOfflineAysarTafsirFallback } from "./aysarBook";
import { getOfflineEnglishTranslation } from "./englishTranslation";
import { SURAH_HEADER_POSITIONS } from "./surahHeaderMap";
import { getAuthenticFrameSvg } from "./mushafFrameSvgData";
import { surahsList } from "../data/surahList";
import { ensureQbsmlLoaded } from "./qcf4Utils";

// Helper to check if text is HTML (e.g. SPA index.html fallback on 404)
function isHtmlResponse(text: string): boolean {
  const trimmed = text.trim().toLowerCase();
  return trimmed.startsWith("<!doctype") || trimmed.startsWith("<html") || trimmed.startsWith("<head");
}

/**
 * Fetch JSON with automatic fallback to direct external API
 */
export async function fetchAlquranCloud(endpoint: string): Promise<any> {
  const cleanEndpoint = endpoint.startsWith("/") ? endpoint.slice(1) : endpoint;
  const primaryUrl = `/api/alquran-cloud/${cleanEndpoint}`;
  const fallbackUrl = `https://api.alquran.cloud/${cleanEndpoint}`;

  try {
    const res = await fetch(primaryUrl);
    if (res.ok) {
      const text = await res.text();
      if (!isHtmlResponse(text)) {
        try {
          const json = JSON.parse(text);
          if (json && (json.code === 200 || json.data)) {
            return json;
          }
        } catch {
          // ignore, continue to fallback
        }
      }
    }
  } catch (err) {
    console.warn(`Local API proxy for ${cleanEndpoint} failed, using direct CDN/API fallback:`, err);
  }

  // Fallback direct call
  const fallbackRes = await fetch(fallbackUrl);
  if (!fallbackRes.ok) {
    throw new Error(`Failed to fetch ${cleanEndpoint} from Alquran Cloud API (${fallbackRes.status})`);
  }
  const fallbackText = await fallbackRes.text();
  if (isHtmlResponse(fallbackText)) {
    throw new Error("Invalid response from Alquran Cloud API");
  }
  return JSON.parse(fallbackText);
}

let localSvgProxyRateLimitedUntil = 0;
const inFlightSvgRequests = new Map<string, Promise<string>>();

/**
 * Fetch Quran SVG page with automatic direct CDN fallbacks for Hostinger and static servers
 */
export async function fetchQuranSvg(
  pageNum: number,
  provider: string = "quran-svg",
  signal?: AbortSignal
): Promise<string> {
  // Ensure QCF4_QBSML is loaded before calibrating injected Surah header text positions
  await ensureQbsmlLoaded().catch(() => {});

  // Check local offline database first
  const localCached = await getCachedPageSvg(pageNum);
  const isOpeningPage = pageNum === 1 || pageNum === 2;
  const cachedIsLegacyOpeningSvg =
    isOpeningPage &&
    !!localCached &&
    !localCached.includes('id="md-page"') &&
    !localCached.includes('id="Mushaf_Page_') &&
    !localCached.includes("ayahPolygon");
  if (localCached && (!cachedIsLegacyOpeningSvg || (typeof navigator !== "undefined" && !navigator.onLine))) {
    return processSvgAdjustments(localCached, pageNum);
  }

  const requestKey = `${pageNum}_${provider}`;
  if (!signal && inFlightSvgRequests.has(requestKey)) {
    return inFlightSvgRequests.get(requestKey)!;
  }

  const task = (async (): Promise<string> => {
    const pageStr3 = String(pageNum).padStart(3, "0");
    const primaryUrl = `/api/quran-svg/${pageNum}?provider=${encodeURIComponent(provider)}`;

    let finalSvg: string | null = null;
    let sawRateLimit = false;

    // First attempt: local proxy endpoint (skip briefly if recently rate-limited)
    if (Date.now() >= localSvgProxyRateLimitedUntil) {
      try {
        const res = await fetch(primaryUrl, { signal });
        if (res.status === 429) {
          localSvgProxyRateLimitedUntil = Date.now() + 60_000;
          sawRateLimit = true;
        } else if (res.ok) {
          const text = await res.text();
          if (text.toLowerCase().includes("rate exceeded")) {
            localSvgProxyRateLimitedUntil = Date.now() + 60_000;
            sawRateLimit = true;
          } else if (!isHtmlResponse(text) && (text.includes("<svg") || text.includes("<image"))) {
            finalSvg = processSvgAdjustments(text, pageNum);
          }
        }
      } catch (err: any) {
        if (err?.name === "AbortError") throw err;
        console.warn(`Local SVG proxy failed for page ${pageNum}, using direct GitHub CDN fallback...`);
      }
    }

    if (!finalSvg) {
      // Fallback URLs: always prefer MushafDatabase (which carries exact word-level data-surah/data-aya) for pages 1 & 2
      const urlsToTry = isOpeningPage
        ? [
            `https://cdn.jsdelivr.net/gh/mushafdatabase/MushafDatabase-Ligature-Based-SVG@main/SVG%20V1.01/${pageStr3}.svg`,
            `https://raw.githubusercontent.com/mushafdatabase/MushafDatabase-Ligature-Based-SVG/main/SVG%20V1.01/${pageStr3}.svg`,
            `https://cdn.jsdelivr.net/gh/ahmedmabdullatif/quran-hafs-svg@main/svg/${pageStr3}.svg`,
            `https://raw.githubusercontent.com/ahmedmabdullatif/quran-hafs-svg/main/svg/${pageStr3}.svg`,
          ]
        : [
            `https://cdn.jsdelivr.net/gh/ahmedmabdullatif/quran-hafs-svg@main/svg/${pageStr3}.svg`,
            `https://raw.githubusercontent.com/ahmedmabdullatif/quran-hafs-svg/main/svg/${pageStr3}.svg`,
            `https://cdn.jsdelivr.net/gh/mushafdatabase/MushafDatabase-Ligature-Based-SVG@main/SVG%20V1.01/${pageStr3}.svg`,
            `https://raw.githubusercontent.com/mushafdatabase/MushafDatabase-Ligature-Based-SVG/main/SVG%20V1.01/${pageStr3}.svg`,
          ];

      for (const url of urlsToTry) {
        try {
          const res = await fetch(url, { signal });
          if (res.status === 429) {
            sawRateLimit = true;
            continue;
          }
          if (res.ok) {
            const text = await res.text();
            if (!isHtmlResponse(text) && (text.includes("<svg") || text.includes("<image"))) {
              finalSvg = processSvgAdjustments(text, pageNum);
              break;
            }
          }
        } catch (err: any) {
          if (err?.name === "AbortError") throw err;
        }
      }
    }

    if (!finalSvg && localCached) {
      return processSvgAdjustments(localCached, pageNum);
    }

    if (!finalSvg) {
      const err: any = new Error(
        sawRateLimit
          ? `Rate exceeded (429) while loading page ${pageNum}`
          : `تعذر تحميل صفحة المصحف الشريف ${pageNum}`
      );
      if (sawRateLimit) err.status = 429;
      throw err;
    }

    // Save to IndexedDB asynchronously
    saveCachedPageSvg(pageNum, finalSvg).catch(() => {});

    return finalSvg;
  })();

  if (!signal) {
    inFlightSvgRequests.set(requestKey, task);
    task.finally(() => inFlightSvgRequests.delete(requestKey)).catch(() => {});
  }

  return task;
}

/**
 * Build authentic Uthman Taha Mushaf Surah header frame SVG markup matching traditional King Fahd Mushaf arabesque frame
 */
export function renderUthmanTahaFrame(
  id: string,
  yCenter: number,
  h: number = 35,
  isOpeningPage: boolean = false,
  surahNumber?: number,
  surahName?: string
): string {
  if (isOpeningPage) {
    // Opening pages (viewBox 0 0 235 235) - Width = 211
    const yTop = +(yCenter - h / 2).toFixed(1);
    const x0 = 12;
    const w = 211;
    return getAuthenticFrameSvg(id, x0, yTop, w, h, surahNumber, surahName);
  }

  // Standard pages (viewBox 0 0 345 550) - Width = 330 (centered: x: 7.5..337.5)
  // Height = 34 ensures authentic Uthman Taha Medina Mushaf proportions and never covers Bismillah
  const effectiveH = h || 34;
  const yTop = +(yCenter - effectiveH / 2).toFixed(1);
  const x0 = 7.5;
  const w = 330;
  return getAuthenticFrameSvg(id, x0, yTop, w, effectiveH, surahNumber, surahName);
}

/**
 * Post-processing adjustments for Quran SVG pages:
 * 1. Ensure overflow="visible" on root SVG and Surah header frames.
 * 2. Prevent page background rects from covering frames or text.
 * 3. Extract/move Surah header frame to the end before </svg> so it is in the foreground.
 * 4. Calibrate frame coordinates individually for each Surah header (centered vertically & horizontally, no overlap).
 */
export function processSvgAdjustments(text: string, pageNum: number): string {
  if (!text || !text.includes("<svg")) return text;
  let result = text;

  // 1. Ensure root <svg> element has overflow="visible" and class="mushaf_page_svg"
  result = result.replace(/<svg\b([^>]*)>/i, (match, attrs) => {
    let newAttrs = attrs;
    if (/\boverflow=["'][^"']*["']/i.test(newAttrs)) {
      newAttrs = newAttrs.replace(/\boverflow=["'][^"']*["']/i, 'overflow="visible"');
    } else {
      newAttrs = ` overflow="visible"${newAttrs}`;
    }
    if (!/\bclass=["']/i.test(newAttrs)) {
      newAttrs = ` class="mushaf_page_svg"${newAttrs}`;
    } else if (!newAttrs.includes("mushaf_page_svg")) {
      newAttrs = newAttrs.replace(/\bclass=["']([^"']*)["']/i, 'class="$1 mushaf_page_svg"');
    }
    return `<svg${newAttrs}>`;
  });

  // 2. Remove full-page/full-canvas background rect tags so the SVG page color is 100% transparent and matches background
  result = result.replace(/<rect\b(?![^>]*class=["'][^"']*surah)[^>]*(?:width=["'](?:100%|235|345|456|1024)["']|height=["'](?:100%|235|550|700)["']|fill=["'](?:#fff|white|#ffffff|#faf8f5|#fffdf5|#fafdfb|#fffefa)["'])[^>]*>/gi, "");

  // 3. Tag rosette groups (contains scale(...) in transform attribute) and digit groups
  result = result.replace(/<g\b([^>]*scale\([^>]*)>/gi, '<g$1 class="ayah_rosette_group">');
  result = result.replace(/<g\b([^>]*(?:ayah:[xy]|fill-rule|ayah_number|ayah_num)[^>]*)>/gi, '<g$1 class="ayah_digit_group">');

  // Tag paths inside rosette groups as ayah_rosette_path
  result = result.replace(/<g[^>]*class="[^"]*ayah_rosette_group[^"]*"[^>]*>[\s\S]*?<\/g>/gi, (block) => {
    return block.replace(/<path\b([^>]*)>/gi, (pMatch, pAttrs) => {
      if (/\bclass=["']/.test(pAttrs)) {
        return `<path${pAttrs.replace(/\bclass=["']([^"']*)["']/, 'class="$1 ayah_rosette_path"')}>`;
      } else {
        return `<path${pAttrs} class="ayah_rosette_path">`;
      }
    });
  });

  // Tag paths inside digit groups as ayah_digit_path
  result = result.replace(/<g[^>]*class="[^"]*ayah_digit_group[^"]*"[^>]*>[\s\S]*?<\/g>/gi, (block) => {
    return block.replace(/<path\b([^>]*)>/gi, (pMatch, pAttrs) => {
      if (/\bclass=["']/.test(pAttrs)) {
        return `<path${pAttrs.replace(/\bclass=["']([^"']*)["']/, 'class="$1 ayah_digit_path"')}>`;
      } else {
        return `<path${pAttrs} class="ayah_digit_path">`;
      }
    });
  });

  // Also tag any standalone <path> with ayah:x / ayah:y / ayah_number / ayah_num
  result = result.replace(/<path\b([^>]*(?:ayah:[xy]|ayah_number|ayah_num)[^>]*)>/gi, (match, attrs) => {
    if (/\bclass=["']/.test(attrs)) {
      return `<path${attrs.replace(/\bclass=["']([^"']*)["']/, 'class="$1 ayah_digit_path"')}>`;
    } else {
      return `<path${attrs} class="ayah_digit_path">`;
    }
  });

  // 4. Clean up any previously injected frame layers so cached SVGs remain pristine
  result = result.replace(/<g[^>]*id="surah-header-frame-layer"[\s\S]*?<\/g>\s*<\/svg>/gi, "</svg>");
  result = result.replace(/<(?:g|svg)[^>]*class="[^"]*mushaf_injected_surah_frame[^"]*"[\s\S]*?<\/(?:g|svg)>/gi, "");

  // 5. Inject authentic surah header frames for all surahs starting on this page (pages 3..604)
  const pageHeaders = (SURAH_HEADER_POSITIONS as any)[pageNum] || (SURAH_HEADER_POSITIONS as any)[String(pageNum)];
  if (pageNum >= 3 && pageHeaders && pageHeaders.length > 0) {
    const framesMarkup = pageHeaders.map((header: any, idx: number) => {
      const surahInfo = surahsList.find((s) => s.number === header.surah);
      const surahName = surahInfo ? surahInfo.name : "";
      return renderUthmanTahaFrame(
        `mushaf_surah_${pageNum}_${header.surah}_${idx}`,
        header.yCenter,
        header.height || 34,
        false,
        header.surah,
        surahName
      );
    }).join("\n");

    const lastSvgClose = result.lastIndexOf('</svg>');
    if (lastSvgClose !== -1) {
      result = `${result.slice(0, lastSvgClose)}<g id="surah-header-frame-layer" class="surah-header-frame-layer">${framesMarkup}</g></svg>`;
    }
  }

  // 6. Calibrate opening pages (1 and 2) to eliminate empty margins, center content, show all verses completely,
  // and inject interactive/highlightable <polygon class="ayahPolygon"> hitboxes directly into the SVG markup
  // so clicking, double-tapping, and highlighting work on the very first render frame (no useEffect timing race).
  if (pageNum === 1 || pageNum === 2) {
    const isMushafDatabaseSvg = result.includes('id="Mushaf_Page_') || result.includes('id="md-page"');
    if (isMushafDatabaseSvg) {
      // Hide duplicate text-only surah name line inside SVG since SurahHeaderFrame is rendered above
      result = result.replace(/<g\b([^>]*\bid=["']md-line-06["'][^>]*)>/i, '<g$1 style="display:none">');
      // MushafDatabase 001 & 002 verses span x=[99..284.3], y=[272.8..444.6] (center X = 191.5)
      result = result.replace(/viewBox=["'][^"']*["']/i, 'viewBox="90 264 203 190"');
    } else if (pageNum === 1) {
      result = result.replace(/viewBox=["'][^"']*["']/i, 'viewBox="10 18 215 190"');
    } else {
      // ahmedmabdullatif 002.svg verses span x=[11.5..228.5] (center 120.0), y=[19.3..216.2]
      result = result.replace(/viewBox=["'][^"']*["']/i, 'viewBox="10 18 220 200"');
    }

    // Remove any previous injected hitbox layer before regenerating
    result = result.replace(/<g[^>]*id="md-ayah-hitboxes-layer"[\s\S]*?<\/g>/gi, "");

    if (!result.includes('class="ayahPolygon"') && !result.includes("class='ayahPolygon'")) {
      const hitboxesLayer = isMushafDatabaseSvg
        ? buildMushafDatabaseHitboxesLayer(result, pageNum)
        : buildLegacyOpeningHitboxesLayer(pageNum);
      if (hitboxesLayer) {
        const lastSvgClose = result.lastIndexOf("</svg>");
        if (lastSvgClose !== -1) {
          result = `${result.slice(0, lastSvgClose)}${hitboxesLayer}</svg>`;
        }
      }
    }
  }

  return result;
}

interface SvgBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function expandBounds(b: SvgBounds | null, x: number, y: number): SvgBounds {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return b || { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  }
  if (!b) return { minX: x, minY: y, maxX: x, maxY: y };
  if (x < b.minX) b.minX = x;
  if (y < b.minY) b.minY = y;
  if (x > b.maxX) b.maxX = x;
  if (y > b.maxY) b.maxY = y;
  return b;
}

function computePathDataBounds(d: string, initial: SvgBounds | null): SvgBounds | null {
  const tokens = d.match(/[a-df-zA-DF-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return initial;
  let b = initial;
  let i = 0;
  let cmd = "";
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;

  const nextNum = () => (i < tokens.length ? parseFloat(tokens[i++]) : NaN);
  const hasNum = () => i < tokens.length && !/^[a-df-zA-DF-Z]$/.test(tokens[i]);

  while (i < tokens.length) {
    if (/^[a-df-zA-DF-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
    }
    if (!cmd) break;

    if (cmd === "Z" || cmd === "z") {
      cx = sx;
      cy = sy;
      cmd = "";
      continue;
    }

    switch (cmd) {
      case "M":
        if (!hasNum()) { cmd = ""; break; }
        cx = nextNum(); cy = nextNum(); sx = cx; sy = cy;
        b = expandBounds(b, cx, cy);
        cmd = "L";
        break;
      case "m":
        if (!hasNum()) { cmd = ""; break; }
        cx += nextNum(); cy += nextNum(); sx = cx; sy = cy;
        b = expandBounds(b, cx, cy);
        cmd = "l";
        break;
      case "L":
        if (!hasNum()) { cmd = ""; break; }
        cx = nextNum(); cy = nextNum();
        b = expandBounds(b, cx, cy);
        break;
      case "l":
        if (!hasNum()) { cmd = ""; break; }
        cx += nextNum(); cy += nextNum();
        b = expandBounds(b, cx, cy);
        break;
      case "H":
        if (!hasNum()) { cmd = ""; break; }
        cx = nextNum();
        b = expandBounds(b, cx, cy);
        break;
      case "h":
        if (!hasNum()) { cmd = ""; break; }
        cx += nextNum();
        b = expandBounds(b, cx, cy);
        break;
      case "V":
        if (!hasNum()) { cmd = ""; break; }
        cy = nextNum();
        b = expandBounds(b, cx, cy);
        break;
      case "v":
        if (!hasNum()) { cmd = ""; break; }
        cy += nextNum();
        b = expandBounds(b, cx, cy);
        break;
      case "C": {
        if (!hasNum()) { cmd = ""; break; }
        const x1 = nextNum(), y1 = nextNum(), x2 = nextNum(), y2 = nextNum(), x = nextNum(), y = nextNum();
        b = expandBounds(b, x1, y1); b = expandBounds(b, x2, y2); b = expandBounds(b, x, y);
        cx = x; cy = y;
        break;
      }
      case "c": {
        if (!hasNum()) { cmd = ""; break; }
        const x1 = cx + nextNum(), y1 = cy + nextNum(), x2 = cx + nextNum(), y2 = cy + nextNum(), x = cx + nextNum(), y = cy + nextNum();
        b = expandBounds(b, x1, y1); b = expandBounds(b, x2, y2); b = expandBounds(b, x, y);
        cx = x; cy = y;
        break;
      }
      case "S":
      case "Q": {
        if (!hasNum()) { cmd = ""; break; }
        const x1 = nextNum(), y1 = nextNum(), x = nextNum(), y = nextNum();
        b = expandBounds(b, x1, y1); b = expandBounds(b, x, y);
        cx = x; cy = y;
        break;
      }
      case "s":
      case "q": {
        if (!hasNum()) { cmd = ""; break; }
        const x1 = cx + nextNum(), y1 = cy + nextNum(), x = cx + nextNum(), y = cy + nextNum();
        b = expandBounds(b, x1, y1); b = expandBounds(b, x, y);
        cx = x; cy = y;
        break;
      }
      case "T":
        if (!hasNum()) { cmd = ""; break; }
        cx = nextNum(); cy = nextNum();
        b = expandBounds(b, cx, cy);
        break;
      case "t":
        if (!hasNum()) { cmd = ""; break; }
        cx += nextNum(); cy += nextNum();
        b = expandBounds(b, cx, cy);
        break;
      default:
        cmd = "";
        break;
    }
  }
  return b;
}

function extractBalancedGroupMarkup(svgText: string, openTagIndex: number): string {
  const tagRegex = /<\/?g\b[^>]*>/gi;
  tagRegex.lastIndex = openTagIndex;
  let depth = 0;
  let m: RegExpExecArray | null;
  while ((m = tagRegex.exec(svgText)) !== null) {
    const tag = m[0];
    if (tag.startsWith("</")) {
      depth -= 1;
      if (depth <= 0) {
        return svgText.slice(openTagIndex, m.index + tag.length);
      }
    } else if (!tag.endsWith("/>")) {
      depth += 1;
    } else if (depth === 0) {
      return svgText.slice(openTagIndex, m.index + tag.length);
    }
  }
  return "";
}

function getBoundsOfMarkup(markup: string): SvgBounds | null {
  let b: SvgBounds | null = null;
  const pathRegex = /\bd=["']([^"']+)["']/gi;
  let pm: RegExpExecArray | null;
  while ((pm = pathRegex.exec(markup)) !== null) {
    b = computePathDataBounds(pm[1], b);
  }
  if (!b || !Number.isFinite(b.minX) || !Number.isFinite(b.maxX) || b.maxX <= b.minX || b.maxY <= b.minY) {
    return null;
  }
  return b;
}

function toPolygonPoints(x1: number, y1: number, x2: number, y2: number): string {
  return `${x1.toFixed(2)},${y1.toFixed(2)} ${x2.toFixed(2)},${y1.toFixed(2)} ${x2.toFixed(2)},${y2.toFixed(2)} ${x1.toFixed(2)},${y2.toFixed(2)}`;
}

function buildMushafDatabaseHitboxesLayer(svgText: string, pageNum: number): string {
  const segMap = new Map<string, { surah: number; ayah: number; line: string; minX: number; minY: number; maxX: number; maxY: number }>();

  const wordGroupRegex = /<g\b[^>]*\bdata-surah=["'](\d+)["'][^>]*\bdata-aya=["'](\d+)["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = wordGroupRegex.exec(svgText)) !== null) {
    const openTag = m[0];
    const sNum = parseInt(m[1], 10);
    const aNum = parseInt(m[2], 10);
    if (!sNum || !aNum) continue;
    const lineMatch = openTag.match(/\bdata-line-number=["']([^"']+)["']/i);
    const lineStr = lineMatch ? lineMatch[1] : "0";
    if (lineStr === "06") continue;

    const groupMarkup = extractBalancedGroupMarkup(svgText, m.index);
    const bb = getBoundsOfMarkup(groupMarkup);
    if (!bb) continue;

    const key = `${sNum}:${aNum}:${lineStr}`;
    const existing = segMap.get(key);
    if (!existing) {
      segMap.set(key, {
        surah: sNum,
        ayah: aNum,
        line: lineStr,
        minX: bb.minX,
        minY: bb.minY,
        maxX: bb.maxX,
        maxY: bb.maxY,
      });
    } else {
      existing.minX = Math.min(existing.minX, bb.minX);
      existing.minY = Math.min(existing.minY, bb.minY);
      existing.maxX = Math.max(existing.maxX, bb.maxX);
      existing.maxY = Math.max(existing.maxY, bb.maxY);
    }
  }

  if (segMap.size === 0) return "";

  // Compute line vertical extents so adjacent lines meet smoothly at midpoints (no dead tap gaps)
  const lineExtents = new Map<string, { minY: number; maxY: number }>();
  for (const seg of segMap.values()) {
    const cur = lineExtents.get(seg.line);
    if (!cur) lineExtents.set(seg.line, { minY: seg.minY, maxY: seg.maxY });
    else {
      cur.minY = Math.min(cur.minY, seg.minY);
      cur.maxY = Math.max(cur.maxY, seg.maxY);
    }
  }

  const orderedLines = Array.from(lineExtents.entries()).sort((a, b) => a[1].minY - b[1].minY);
  const linePaddedY = new Map<string, { y1: number; y2: number }>();
  for (let idx = 0; idx < orderedLines.length; idx++) {
    const [ln, ext] = orderedLines[idx];
    const prev = idx > 0 ? orderedLines[idx - 1][1] : null;
    const next = idx < orderedLines.length - 1 ? orderedLines[idx + 1][1] : null;
    const y1 = prev ? Math.max(ext.minY - 3.5, (prev.maxY + ext.minY) / 2) : ext.minY - 3.5;
    const y2 = next ? Math.min(ext.maxY + 3.5, (ext.maxY + next.minY) / 2) : ext.maxY + 3.5;
    linePaddedY.set(ln, { y1, y2 });
  }

  const padX = 2.2;
  const polys: string[] = [];

  // Clamp adjacent segments on the same line at their exact horizontal midpoint (zero overlap)
  const lineGroups = new Map<string, Array<{ surah: number; ayah: number; line: string; minX: number; minY: number; maxX: number; maxY: number }>>();
  for (const seg of segMap.values()) {
    const arr = lineGroups.get(seg.line) || [];
    arr.push(seg);
    lineGroups.set(seg.line, arr);
  }
  const segClampedX = new Map<string, { x1: number; x2: number }>();
  for (const arr of lineGroups.values()) {
    arr.sort((a, b) => a.minX - b.minX);
    for (let idx = 0; idx < arr.length; idx++) {
      const s = arr[idx];
      const prev = idx > 0 ? arr[idx - 1] : null;
      const next = idx < arr.length - 1 ? arr[idx + 1] : null;
      const x1 = prev ? Math.max(s.minX - padX, (prev.maxX + s.minX) / 2) : s.minX - padX;
      const x2 = next ? Math.min(s.maxX + padX, (s.maxX + next.minX) / 2) : s.maxX + padX;
      segClampedX.set(`${s.surah}:${s.ayah}:${s.line}`, { x1, x2 });
    }
  }

  // Bismillah hitbox on Page 2 (maps to Surah 2, Ayah 1)
  const bismMatch = svgText.match(/<g\b[^>]*\bdata-type=["']bismillah["'][^>]*>/i);
  if (bismMatch && bismMatch.index !== undefined) {
    const bismMarkup = extractBalancedGroupMarkup(svgText, bismMatch.index);
    const bBox = getBoundsOfMarkup(bismMarkup);
    const firstSurah = Array.from(segMap.values())[0]?.surah || (pageNum === 2 ? 2 : 1);
    if (bBox && firstSurah > 1 && firstSurah !== 9) {
      const firstLineKey = orderedLines[0]?.[0];
      const firstLineY1 = firstLineKey ? linePaddedY.get(firstLineKey)?.y1 : undefined;
      const by1 = bBox.minY - 4.0;
      const by2 = firstLineY1 !== undefined ? Math.min(bBox.maxY + 4.0, firstLineY1) : bBox.maxY + 4.0;
      polys.push(
        `<polygon class="ayahBismillahHitbox" data-bismillah-surah="${firstSurah}" points="${toPolygonPoints(
          bBox.minX - 6,
          by1,
          bBox.maxX + 6,
          by2
        )}" fill="transparent" pointer-events="all" />`
      );
    }
  }

  const absOffset = pageNum === 2 ? 7 : 0;
  for (const seg of segMap.values()) {
    const ly = linePaddedY.get(seg.line);
    const lx = segClampedX.get(`${seg.surah}:${seg.ayah}:${seg.line}`);
    const x1 = lx ? lx.x1 : seg.minX - padX;
    const x2 = lx ? lx.x2 : seg.maxX + padX;
    const y1 = ly ? ly.y1 : seg.minY - 2.6;
    const y2 = ly ? ly.y2 : seg.maxY + 2.6;
    const absNum = seg.surah === 1 ? seg.ayah : seg.surah === 2 ? absOffset + seg.ayah : seg.ayah;
    polys.push(
      `<polygon id="verse-${absNum}" class="ayahPolygon" surah="${seg.surah}" ayah="${seg.ayah}" data-surah="${seg.surah}" data-aya="${seg.ayah}" points="${toPolygonPoints(
        x1,
        y1,
        x2,
        y2
      )}" fill="transparent" pointer-events="all" />`
    );
  }

  return `<g id="md-ayah-hitboxes-layer">${polys.join("")}</g>`;
}

function buildLegacyOpeningHitboxesLayer(pageNum: number): string {
  // Fallback hitboxes for legacy ahmedmabdullatif opening SVGs (viewBox calibrated above)
  if (pageNum === 1) {
    const items: Array<[number, number, number, number, number]> = [
      [1, 60, 22, 180, 48],
      [2, 42, 49, 198, 76],
      [3, 120, 77, 220, 103],
      [4, 20, 77, 119, 103],
      [5, 62, 104, 220, 130],
      [6, 22, 104, 61, 130],
      [6, 120, 131, 215, 157],
      [7, 26, 131, 119, 157],
      [7, 45, 158, 195, 182],
      [7, 78, 183, 162, 206],
    ];
    return `<g id="md-ayah-hitboxes-layer">${items
      .map(
        ([a, x1, y1, x2, y2]) =>
          `<polygon id="verse-${a}" class="ayahPolygon" surah="1" ayah="${a}" data-surah="1" data-aya="${a}" points="${toPolygonPoints(x1, y1, x2, y2)}" fill="transparent" pointer-events="all" />`
      )
      .join("")}</g>`;
  }
  const items: Array<[number, number, number, number, number]> = [
    [1, 168, 52, 205, 80],
    [2, 42, 52, 167, 80],
    [2, 174, 81, 220, 108],
    [3, 18, 81, 173, 108],
    [3, 118, 109, 220, 136],
    [4, 20, 109, 117, 136],
    [4, 22, 137, 216, 164],
    [5, 45, 165, 194, 191],
    [5, 76, 192, 164, 216],
  ];
  const bism = `<polygon class="ayahBismillahHitbox" data-bismillah-surah="2" points="${toPolygonPoints(62, 22, 178, 51)}" fill="transparent" pointer-events="all" />`;
  return `<g id="md-ayah-hitboxes-layer">${bism}${items
    .map(
      ([a, x1, y1, x2, y2]) =>
        `<polygon id="verse-${7 + a}" class="ayahPolygon" surah="2" ayah="${a}" data-surah="2" data-aya="${a}" points="${toPolygonPoints(x1, y1, x2, y2)}" fill="transparent" pointer-events="all" />`
    )
    .join("")}</g>`;
}

/**
 * Get EveryAyah Audio URL with fallback
 */
export function getAudioUrl(reciterId: string, surahNum: number, ayahNum: number): { primary: string; fallback: string } {
  const surahStr = String(surahNum).padStart(3, "0");
  const ayahStr = String(ayahNum).padStart(3, "0");
  const filename = `${surahStr}${ayahStr}.mp3`;
  return {
    primary: `/api/everyayah/${reciterId}/${filename}`,
    fallback: `https://everyayah.com/data/${reciterId}/${filename}`,
  };
}

/**
 * Fetch Tafsir with direct Alquran Cloud fallback if /api/tafsir is unavailable
 */
export async function fetchTafsirData(surahNumber: number, ayahNumber: number, mode: string = "tafsir-muyassar"): Promise<any> {
  if (mode === "tafsir_mukhtasar" || mode === "tafsir-mukhtasar") {
    const offlineMukhtasar = getOfflineMukhtasarTafsir(surahNumber, ayahNumber);
    if (offlineMukhtasar) {
      return {
        status: "success",
        text: offlineMukhtasar,
        result: offlineMukhtasar,
        source: "المختصر في تفسير القرآن الكريم (مركز تفسير للدراسات القرآنية)"
      };
    }

    try {
      const ghRes = await fetch(`https://raw.githubusercontent.com/spa5k/tafsir_api/main/tafsir/ar-tafsir-al-mukhtasar/${surahNumber}/${ayahNumber}.json`);
      if (ghRes.ok) {
        const data = await ghRes.json();
        const textVal = data.text || data.result || data.tafsir || data.content;
        if (textVal) {
          return {
            status: "success",
            text: textVal,
            result: textVal,
            source: "المختصر في تفسير القرآن الكريم (مركز تفسير للدراسات القرآنية)"
          };
        }
      }
    } catch (_) {}
  }

  if (mode === "tafsir_aysar" || mode === "tafsir-aysar") {
    const offlineAysar = getOfflineAysarTafsir(surahNumber, ayahNumber);
    if (offlineAysar) {
      return {
        status: "success",
        text: offlineAysar,
        result: offlineAysar,
        source: "أيسر التفاسير لكلام العلي الكبير (الشيخ أبو بكر الجزائري)"
      };
    }
  }

  try {
    const res = await fetch("/api/tafsir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ surahNumber, ayahNumber, mode, type: mode }),
    });
    if (res.ok) {
      const text = await res.text();
      if (!isHtmlResponse(text)) {
        const json = JSON.parse(text);
        if (json && (json.text || json.result)) {
          return {
            status: "success",
            text: json.text || json.result,
            result: json.result || json.text,
            source: json.source
          };
        }
      }
    }
  } catch (err) {
    console.warn("Local tafsir API failed, falling back to offline generator:", err);
  }

  if (mode === "tafsir_mukhtasar" || mode === "tafsir-mukhtasar") {
    const fallback = getOfflineMukhtasarTafsirFallback(surahNumber, ayahNumber);
    return {
      status: "success",
      text: fallback,
      result: fallback,
      source: "المختصر في تفسير القرآن الكريم (مركز تفسير للدراسات القرآنية)"
    };
  }

  if (mode === "tafsir_aysar" || mode === "tafsir-aysar") {
    const fallback = getOfflineAysarTafsirFallback(surahNumber, ayahNumber);
    return {
      status: "success",
      text: fallback,
      result: fallback,
      source: "أيسر التفاسير لكلام العلي الكبير (الشيخ أبو بكر الجزائري)"
    };
  }

  if (mode === "tafsir_waseet" || mode === "tafsir_waseet_tantawi") {
    try {
      const ghRes = await fetch(`https://raw.githubusercontent.com/spa5k/tafsir_api/main/tafsir/ar-tafsir-al-wasit-tantawi/${surahNumber}/${ayahNumber}.json`);
      if (ghRes.ok) {
        const ghData = await ghRes.json();
        if (ghData?.text) {
          return {
            status: "success",
            text: ghData.text,
            result: ghData.text,
            source: "التفسير الوسيط للقرآن الكريم (د. محمد سيد طنطاوي)"
          };
        }
      }
    } catch (e) {}

    try {
      const fbData = await fetchAlquranCloud(`v1/ayah/${surahNumber}:${ayahNumber}/ar.waseet`);
      if (fbData?.data?.text) {
        return {
          status: "success",
          text: fbData.data.text,
          result: fbData.data.text,
          source: "التفسير الوسيط للقرآن الكريم (د. محمد سيد طنطاوي)"
        };
      }
    } catch (e) {}
  }

  // Fallback for translations or tafsirs
  const isTranslation =
    mode === "english" ||
    mode === "translation" ||
    mode.startsWith("translation_") ||
    mode.startsWith("english_") ||
    mode.startsWith("french_") ||
    mode.startsWith("spanish_") ||
    mode.startsWith("german_") ||
    mode.startsWith("urdu_") ||
    mode.startsWith("turkish_") ||
    mode.startsWith("indonesian_") ||
    mode.startsWith("russian_") ||
    mode.includes("en.") ||
    mode.includes("fr.") ||
    mode.includes("ur.") ||
    mode.includes("id.") ||
    mode.includes("bn.");

  if (isTranslation) {
    try {
      const qencKey = mode.replace(/^translation_/, "");
      const qencRes = await fetch(`https://quranenc.com/api/v1/translation/aya/${encodeURIComponent(qencKey)}/${surahNumber}/${ayahNumber}`, {
        signal: AbortSignal.timeout(5000)
      });
      if (qencRes.ok) {
        const qencData = await qencRes.json();
        if (qencData?.result?.translation) {
          let text = qencData.result.translation;
          if (qencData.result.footnotes?.trim()) {
            text += `\n\n📌 **Footnotes / الحواشي:**\n${qencData.result.footnotes.trim()}`;
          }
          return {
            status: "success",
            text,
            result: text,
            source: "ترجمة معاني القرآن الكريم (QuranEnc)",
          };
        }
      }
    } catch (_) {}
  }

  const edition = isTranslation
    ? (mode === "translation_clear_quran" || mode === "translation_mukhtasar_en" ? "en.itani" :
       mode === "translation_french" || mode === "french_rashid" ? "fr.hamidullah" :
       mode === "translation_urdu" || mode === "urdu_junagarhi" ? "ur.jalandhry" :
       mode === "translation_indonesian" || mode === "indonesian_affairs" ? "id.indonesian" :
       mode === "translation_mukhtasar_bn" ? "bn.bengali" :
       mode === "translation_hilali_khan" || mode === "english_hilali_khan" ? "en.hilali" : "en.sahih")
    : "ar.muyassar";

  try {
    const fallbackJson = await fetchAlquranCloud(`v1/ayah/${surahNumber}:${ayahNumber}/${edition}`);
    if (fallbackJson?.data?.text) {
      return {
        status: "success",
        text: fallbackJson.data.text,
        result: fallbackJson.data.text,
        source: isTranslation ? "الترجمة المعتمدة" : "التفسير الميسر",
      };
    }
  } catch (e) {
    console.warn("fetchAlquranCloud failed, using offline fallback:", e);
  }

  if (isTranslation) {
    const offlineEn = getOfflineEnglishTranslation(surahNumber, ayahNumber);
    if (offlineEn) {
      return {
        status: "success",
        text: offlineEn,
        result: offlineEn,
        source: "الترجمة الإنجليزية المعتمدة (Sahih International - بدون إنترنت)",
      };
    }
    return {
      status: "success",
      text: "Translation temporarily unavailable offline.",
      result: "Translation temporarily unavailable offline.",
      source: "الترجمة",
    };
  }

  const offlineAny = getOfflineAysarTafsir(surahNumber, ayahNumber) || getOfflineMukhtasarTafsir(surahNumber, ayahNumber) || getOfflineAysarTafsirFallback(surahNumber, ayahNumber);
  return {
    status: "success",
    text: offlineAny,
    result: offlineAny,
    source: "التفسير المتاح بدون إنترنت",
  };
}
