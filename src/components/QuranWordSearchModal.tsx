import React, { useState, useEffect, useRef, useMemo } from "react";
import { surahsList } from "../data/surahList";
import { quranThematicIndex } from "../data/quranThematicIndex";
import { getSurahStartPage, quranSvgPageMetadata } from "../data/quranSvgPageMetadata";
import { fetchAlquranCloud } from "../utils/quranApi";

interface QuranWordSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectVerse: (
    surahNum: number,
    surahName: string,
    ayahNum: number,
    pageNum: number,
    ayahText: string
  ) => void;
  isDark?: boolean;
  theme?: string;
  inDrawer?: boolean;
}

export interface SearchResultItem {
  id: string;
  surahNumber: number;
  surahName: string;
  ayahNumber: number;
  text: string;
  pageNumber: number;
  matchedPart?: string;
}

// Normalize Arabic text for search (remove diacritics, normalize alef/yaa/taa marbuta/hamza/digits)
function normalizeArabicText(text: string): string {
  if (!text) return "";
  return text
    .replace(/\uFEFF/g, "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u06DE]/g, "")
    .replace(/\u0640/g, "")
    .replace(/[إأآٱٲٳٵ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[،؛؟.,!:"'()\[\]{}«»\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}
function expandUthmaniAliases(norm: string): string {
  return (` ${norm} `)
    .replace(/ يايها /g, " يا ايها ")
    .replace(/ (و|ف|ب|ل|ك)?(ال)?صلوه(?=$| )/g, " $1$2صلاه")
    .replace(/ (و|ف|ب|ل|ك)?(ال)?زكوه(?=$| )/g, " $1$2زكاه")
    .replace(/ (و|ف|ب|ل|ك)?(ال)?حيوه(?=$| )/g, " $1$2حياه")
    .replace(/ (و|ف|ب|ل|ك)?(ال)?سموات(?=$| )/g, " $1$2سماوات")
    .replace(/ (و|ف|ب|ل|ك)?(ال)?علمين(?=$| )/g, " $1$2عالمين")
    .replace(/\s+/g, " ")
    .trim();
}

interface ClientQuranSearchRecord {
  s: number;
  sn: string;
  a: number;
  p: number;
  t: string;
  n: string;
}

let clientFullQuranCache: ClientQuranSearchRecord[] | null = null;
let clientFullQuranLoadPromise: Promise<ClientQuranSearchRecord[] | null> | null = null;

async function getClientPureQuranIndex(
  qcf4Pages?: Record<string, { page?: number }> | null
): Promise<ClientQuranSearchRecord[] | null> {
  if (clientFullQuranCache) return clientFullQuranCache;
  if (!clientFullQuranLoadPromise) {
    clientFullQuranLoadPromise = (async () => {
      try {
        const json = await fetchAlquranCloud("v1/quran/quran-simple-clean");
        const edition = json?.data?.edition;
        if (edition && (edition.type !== "quran" || edition.identifier !== "quran-simple-clean")) {
          return null;
        }
        const surahs = json?.data?.surahs;
        if (!Array.isArray(surahs) || surahs.length < 114) return null;

        const records: ClientQuranSearchRecord[] = [];
        for (const surah of surahs) {
          const sNum = Number(surah.number);
          const surahInfo = surahsList.find((s) => s.number === sNum);
          const cleanSurahName =
            surahInfo?.name ||
            String(surah.name || "").replace(/^سُورَةُ\s*/, "").trim();

          for (const ayah of surah.ayahs || []) {
            const aNum = Number(ayah.numberInSurah);
            let cleanText = String(ayah.text || "")
              .replace(/\uFEFF/g, "")
              .replace(/\s*\u06DE\s*/g, " ")
              .replace(/\s+/g, " ")
              .trim();
            if (sNum !== 1 && sNum !== 9 && aNum === 1 && cleanText.startsWith("بسم الله الرحمن الرحيم ")) {
              cleanText = cleanText.slice("بسم الله الرحمن الرحيم ".length).trim();
            }
            const pageNum = Number(qcf4Pages?.[`${sNum}:${aNum}`]?.page || ayah.page || 1);
            records.push({
              s: sNum,
              sn: cleanSurahName,
              a: aNum,
              p: pageNum,
              t: cleanText,
              n: normalizeArabicText(cleanText),
            });
          }
        }
        clientFullQuranCache = records;
        return records;
      } catch {
        clientFullQuranLoadPromise = null;
        return null;
      }
    })();
  }
  return clientFullQuranLoadPromise;
}
// Estimate fallback page number for surah + ayah when offline
function resolveFallbackPageNumber(
  surahNumber: number,
  ayahNumber: number,
  qcf4Pages?: Record<string, { page?: number }> | null
): number {
  const exactQcfPage = qcf4Pages?.[`${surahNumber}:${ayahNumber}`]?.page;
  if (exactQcfPage && exactQcfPage >= 1 && exactQcfPage <= 604) {
    return exactQcfPage;
  }
  const meta = quranSvgPageMetadata.find((p) => p.surahNumber === surahNumber);
  if (meta) {
    const startPage = getSurahStartPage(surahNumber);
    const nextStartPage = surahNumber < 114 ? getSurahStartPage(surahNumber + 1) : 604;
    const totalPages = Math.max(1, nextStartPage - startPage);
    const surahInfo = surahsList.find((s) => s.number === surahNumber);
    const totalAyahs = surahInfo ? surahInfo.numberOfAyahs : 1;
    const estimatedOffset = Math.floor(((ayahNumber - 1) / totalAyahs) * totalPages);
    return Math.min(604, Math.max(1, startPage + estimatedOffset));
  }
  return getSurahStartPage(surahNumber);
}

// Highlight matching words without breaking Arabic cursive ligatures
function renderHighlightedVerse(text: string, rawQuery: string, isDarkOrVelvet: boolean, theme: string) {
  const normQuery = normalizeArabicText(rawQuery);
  if (!normQuery || /^\d+[:\s-]+\d+$/.test(normQuery)) {
    return text;
  }

  const queryTokens = normQuery
    .split(" ")
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 || ["ص", "ق", "ن"].includes(t));

  if (queryTokens.length === 0) return text;

  const highlightClass =
    theme === "emerald-velvet"
      ? "bg-[#d1fae5] text-[#065f46] px-1 rounded-sm font-bold"
      : theme === "gold-velvet"
      ? "bg-[#c5a85c]/25 text-[#c5a85c] px-1 rounded-sm font-bold"
      : theme === "navy-velvet"
      ? "bg-[#3F63C6]/15 text-[#3F63C6] px-1 rounded-sm font-bold"
      : isDarkOrVelvet
      ? "bg-emerald-500/25 text-emerald-300 px-1 rounded-sm font-bold"
      : "bg-emerald-100 text-emerald-800 px-1 rounded-sm font-bold";

  const parts = text.split(/(\s+)/);
  return parts.map((part, idx) => {
    if (!part || /^\s+$/.test(part)) return part;
    const normWord = normalizeArabicText(part);
    if (!normWord) return part;
    const isMatch = queryTokens.some((tok) => normWord === tok || normWord.includes(tok));
    if (isMatch) {
      return (
        <mark key={idx} className={highlightClass}>
          {part}
        </mark>
      );
    }
    return part;
  });
}

export const QuranWordSearchModal: React.FC<QuranWordSearchModalProps> = ({
  isOpen,
  onClose,
  onSelectVerse,
  isDark = false,
  theme = "emerald",
  inDrawer = false,
}) => {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [totalMatches, setTotalMatches] = useState<number>(0);
  const [isSearching, setIsSearching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const qcf4VersesRef = useRef<Record<string, { page?: number }> | null>(null);

  // Focus input when opened
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => {
        inputRef.current?.focus();
      }, 100);
    }
  }, [isOpen]);

  // Pre-index thematic verses for offline fallback search
  const indexedVerses = useMemo(() => {
    const map = new Map<string, SearchResultItem>();
    quranThematicIndex.forEach((topic) => {
      topic.verses.forEach((v) => {
        const key = `${v.surahNumber}:${v.ayahNumber}`;
        if (!map.has(key)) {
          map.set(key, {
            id: key,
            surahNumber: v.surahNumber,
            surahName: v.surahName,
            ayahNumber: v.ayahNumber,
            text: v.text,
            pageNumber: resolveFallbackPageNumber(v.surahNumber, v.ayahNumber, qcf4VersesRef.current),
          });
        }
      });
    });
    return Array.from(map.values());
  }, []);

  // Handle Search Execution across the full Quran
  useEffect(() => {
    const trimmed = query.trim();
    const normalizedQuery = normalizeArabicText(trimmed);
    const isSingleMuqattaah = ["ص", "ق", "ن"].includes(normalizedQuery);

    if (!trimmed || (normalizedQuery.length < 2 && !isSingleMuqattaah)) {
      setResults([]);
      setTotalMatches(0);
      setIsSearching(false);
      return;
    }

    const abortController = new AbortController();
    const timer = setTimeout(async () => {
      setIsSearching(true);

      // 1. Primary Full-Quran Normalized Search via Backend (/api/quran-search)
      try {
        const res = await fetch(
          `/api/quran-search?q=${encodeURIComponent(trimmed)}&limit=80`,
          { signal: abortController.signal }
        );
        if (res.ok) {
          const data = await res.json();
          if (data?.success && Array.isArray(data.matches)) {
            if (!abortController.signal.aborted) {
              setResults(data.matches);
              setTotalMatches(typeof data.total === "number" ? data.total : data.matches.length);
              setIsSearching(false);
            }
            return;
          }
        }
      } catch (err: any) {
        if (err?.name === "AbortError") return;
      }

      // 2. Resilient Offline / Upstream Fallback (never searches tafsir editions)
      try {
        if (!qcf4VersesRef.current) {
          try {
            const vRes = await fetch("/api/qcf4/verses", { signal: abortController.signal });
            if (vRes.ok) {
              qcf4VersesRef.current = await vRes.json();
            }
          } catch {}
        }

        const asciiDigits = trimmed
          .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
          .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
          .trim();

        const surahAyahMatch = asciiDigits.match(/^(\d{1,3})\s*[:\/\s-]\s*(\d{1,3})$/);
        if (surahAyahMatch) {
          const sNum = parseInt(surahAyahMatch[1], 10);
          const aNum = parseInt(surahAyahMatch[2], 10);
          const surahObj = surahsList.find((s) => s.number === sNum);
          if (surahObj && aNum >= 1 && aNum <= surahObj.numberOfAyahs) {
            let verseText = `سورة ${surahObj.name} - الآية ${aNum}`;
            let exactPage = resolveFallbackPageNumber(sNum, aNum, qcf4VersesRef.current);
            try {
              const ayahData = await fetchAlquranCloud(`v1/ayah/${sNum}:${aNum}/quran-simple-clean`);
              if (ayahData?.data?.text) {
                verseText = ayahData.data.text;
                if (ayahData.data.page) exactPage = ayahData.data.page;
              }
            } catch {}
            if (!abortController.signal.aborted) {
              setResults([
                {
                  id: `${sNum}:${aNum}`,
                  surahNumber: sNum,
                  surahName: surahObj.name,
                  ayahNumber: aNum,
                  text: verseText,
                  pageNumber: exactPage,
                },
              ]);
              setTotalMatches(1);
              setIsSearching(false);
            }
            return;
          }
        }

        // Full-Quran client fallback strictly from pure Quran edition (never tafsirs)
        const expandedQuery = expandUthmaniAliases(normalizedQuery);
        const fullQuranRecords = await getClientPureQuranIndex(qcf4VersesRef.current);
        if (fullQuranRecords && fullQuranRecords.length >= 6236) {
          const words = expandedQuery.split(" ").filter(Boolean);
          const matched: SearchResultItem[] = [];
          for (const rec of fullQuranRecords) {
            if (rec.n.includes(expandedQuery) || (words.length > 1 && words.every((w) => rec.n.includes(w)))) {
              matched.push({
                id: `${rec.s}:${rec.a}`,
                surahNumber: rec.s,
                surahName: rec.sn,
                ayahNumber: rec.a,
                text: rec.t,
                pageNumber: resolveFallbackPageNumber(rec.s, rec.a, qcf4VersesRef.current),
              });
            }
          }
          if (!abortController.signal.aborted) {
            setResults(matched.slice(0, 80));
            setTotalMatches(matched.length);
            setIsSearching(false);
          }
          return;
        }

        // Fallback AlQuran Cloud search strictly filtered to pure Quran edition (never tafsirs)
        try {
          const apiData = await fetchAlquranCloud(
            `v1/search/${encodeURIComponent(expandedQuery)}/all/quran-simple-clean`
          );
          if (apiData?.data?.matches && Array.isArray(apiData.data.matches)) {
            const pureQuranMatches = apiData.data.matches.filter(
              (m: any) =>
                m?.edition?.type === "quran" &&
                (!m?.edition?.identifier || m.edition.identifier === "quran-simple-clean")
            );
            const apiMatches: SearchResultItem[] = pureQuranMatches.slice(0, 80).map((m: any) => {
              const sNumber = m.surah.number;
              const aNumber = m.numberInSurah;
              const surahInfo = surahsList.find((s) => s.number === sNumber);
              const sName = surahInfo?.name || String(m.surah.name || "").replace(/^سُورَةُ\s*/, "");
              let text = String(m.text || "").replace(/\uFEFF/g, "").trim();
              if (sNumber !== 1 && sNumber !== 9 && aNumber === 1 && text.startsWith("بسم الله الرحمن الرحيم ")) {
                text = text.slice("بسم الله الرحمن الرحيم ".length).trim();
              }
              return {
                id: `${sNumber}:${aNumber}`,
                surahNumber: sNumber,
                surahName: sName,
                ayahNumber: aNumber,
                text,
                pageNumber: resolveFallbackPageNumber(sNumber, aNumber, qcf4VersesRef.current),
              };
            });
            if (!abortController.signal.aborted) {
              setResults(apiMatches);
              setTotalMatches(pureQuranMatches.length);
              setIsSearching(false);
            }
            return;
          }
        } catch {}

        // Final offline fallback over local thematic verses
        const words = normalizedQuery.split(" ").filter(Boolean);
        const localMatches: SearchResultItem[] = [];
        for (const item of indexedVerses) {
          const normText = normalizeArabicText(item.text);
          if (normText.includes(normalizedQuery) || (words.length > 1 && words.every((w) => normText.includes(w)))) {
            localMatches.push({
              ...item,
              pageNumber: resolveFallbackPageNumber(item.surahNumber, item.ayahNumber, qcf4VersesRef.current),
            });
            if (localMatches.length >= 60) break;
          }
        }
        if (!abortController.signal.aborted) {
          setResults(localMatches);
          setTotalMatches(localMatches.length);
          setIsSearching(false);
        }
      } catch {
        if (!abortController.signal.aborted) {
          setResults([]);
          setTotalMatches(0);
          setIsSearching(false);
        }
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      abortController.abort();
    };
  }, [query, indexedVerses]);

  if (!isOpen) return null;

  // Theming
  const primaryBg =
    theme === "navy-velvet"
      ? "bg-[#3F63C6] hover:bg-[#3452a8]"
      : theme === "emerald-velvet"
      ? "bg-[#059669] hover:bg-[#047857] text-white"
      : theme === "gold-velvet"
      ? "bg-[#c5a85c] hover:bg-[#b3954a] text-[#011c14]"
      : "bg-emerald-600 hover:bg-emerald-700";

  const primaryText =
    theme === "navy-velvet"
      ? "text-[#3F63C6]"
      : theme === "gold-velvet"
      ? "text-[#8c6b23]"
      : theme === "emerald-velvet"
      ? "text-[#065f46]"
      : "text-emerald-600 dark:text-emerald-400";

  const containerSurface =
    theme === "emerald-velvet"
      ? "bg-[#F1FAF5] text-[#0f172a]"
      : theme === "gold-velvet"
      ? "bg-[#FFFDF5] text-[#011c14]"
      : theme === "navy-velvet"
      ? "bg-white text-slate-900"
      : isDark
      ? "bg-slate-900 text-slate-100"
      : "bg-white text-slate-900";

  const headerSurface =
    theme === "emerald-velvet"
      ? "bg-[#ecfbf5] border-[#a7f3d0] text-[#065f46]"
      : theme === "gold-velvet"
      ? "bg-[#FAF5E6] border-[#c5a85c]/25"
      : theme === "navy-velvet"
      ? "bg-slate-50 border-slate-200"
      : isDark
      ? "bg-slate-800/40 border-slate-800"
      : "bg-slate-50/70 border-slate-200";

  const inputClass =
    theme === "emerald-velvet"
      ? "bg-white border-[#a7f3d0] text-[#0f172a] placeholder-[#065f46]/45 focus:ring-[#059669]"
      : theme === "gold-velvet"
      ? "bg-[#FAF5E6] border-[#c5a85c]/35 text-[#011c14] placeholder-[#8c6b23]/55 focus:ring-[#c5a85c]"
      : theme === "navy-velvet"
      ? "bg-slate-100 border-slate-200 text-slate-900 placeholder-slate-400 focus:ring-[#3F63C6]"
      : isDark
      ? "bg-slate-800/80 border-slate-700 text-slate-100 placeholder-slate-400 focus:ring-emerald-500"
      : "bg-slate-100 border-slate-200 text-slate-900 placeholder-slate-400 focus:ring-emerald-500";

  const cardSurface =
    theme === "emerald-velvet"
      ? "border-[#a7f3d0] border-t-[3px] border-t-[#059669] bg-white hover:bg-[#fbfefd] hover:border-[#059669] text-[#0f172a] shadow-xs"
      : theme === "gold-velvet"
      ? "border-[#c5a85c]/30 bg-[#FAF5E6]/60 hover:bg-[#FAF5E6] hover:border-[#c5a85c]"
      : theme === "navy-velvet"
      ? "border-slate-200 bg-slate-50/60 hover:bg-slate-100 hover:border-[#3F63C6]/40"
      : isDark
      ? "border-slate-800 bg-slate-800/40 hover:bg-slate-800/80"
      : "border-slate-200/70 bg-slate-50/50 hover:bg-slate-100";

  const content = (
    <div
      dir="rtl"
      className={`flex flex-col h-full w-full select-none ${containerSurface} ${
        inDrawer ? "" : "max-w-3xl lg:max-w-4xl mx-auto rounded-2xl shadow-2xl overflow-hidden border border-slate-200 dark:border-slate-800"
      }`}
    >
      {/* Header */}
      <div className={`flex items-center justify-between px-4 sm:px-5 py-3.5 border-b ${headerSurface}`}>
        <div className="flex items-center gap-2.5">
          <div className={`w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center text-white ${primaryBg}`}>
            <svg className="w-4 h-4 sm:w-5 sm:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>
          <div>
            <h3 className="text-sm sm:text-base font-bold">البحث في ألفاظ القرآن الكريم</h3>
            <p className="text-[11px] sm:text-xs opacity-65">ابحث في ألفاظ المصحف الشريف فقط (دون التفاسير) بالكلمة أو الجملة أو رقم السورة والآية</p>
          </div>
        </div>
        {!inDrawer && (
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-200/50 dark:hover:bg-slate-700/50 transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>

      {/* Search Input Bar */}
      <div className={`p-3 border-b ${
        theme === "emerald-velvet"
          ? "border-[#a7f3d0] bg-white"
          : theme === "gold-velvet"
          ? "border-[#c5a85c]/20"
          : isDark
          ? "border-slate-800"
          : "border-slate-200/80"
      }`}>
        <div className="relative flex items-center">
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="اكتب لفظاً أو جملة من القرآن الكريم، أو (البقرة 255) أو (2:255)..."
            className={`w-full pl-9 pr-10 py-2.5 text-sm rounded-xl border focus:outline-none focus:ring-2 transition-all font-sans ${inputClass}`}
          />
          <div className="absolute right-3 opacity-60 pointer-events-none">
            {isSearching ? (
              <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
              </svg>
            ) : (
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
            )}
          </div>
          {query && (
            <button
              onClick={() => {
                setQuery("");
                setResults([]);
                setTotalMatches(0);
                inputRef.current?.focus();
              }}
              className="absolute left-3 opacity-60 hover:opacity-100 p-1 cursor-pointer"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>

        {/* Results Counter / Quick Tips */}
        <div className="mt-2 flex items-center justify-between text-xs opacity-70 px-1">
          <span>
            {query.trim().length >= 2 || ["ص", "ق", "ن"].includes(normalizeArabicText(query))
              ? totalMatches > results.length
                ? `النتائج (عرض ${results.length} من أصل ${totalMatches})`
                : `النتائج (${results.length})`
              : "اكتب حرفين على الأقل للبدء"}
          </span>
          <span className="text-[11px] sm:text-xs">
            نتائج البحث من ألفاظ القرآن فقط دون التفاسير
          </span>
        </div>
      </div>

      {/* Results List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {results.length > 0 ? (
          results.map((res) => (
            <button
              key={res.id}
              onClick={() => {
                onSelectVerse(
                  res.surahNumber,
                  res.surahName,
                  res.ayahNumber,
                  res.pageNumber,
                  res.text
                );
              }}
              className={`w-full text-right p-3 rounded-xl border transition-all cursor-pointer group flex flex-col gap-1.5 focus:outline-none focus:ring-2 focus:ring-emerald-500 ${cardSurface}`}
            >
              <div className="flex items-center justify-between text-xs font-bold">
                <span className={`px-2 py-0.5 rounded-md shadow-xs border ${
                  theme === "emerald-velvet"
                    ? "bg-[#ecfbf5] border-[#a7f3d0]"
                    : theme === "gold-velvet"
                    ? "bg-white border-[#c5a85c]/30"
                    : isDark
                    ? "bg-slate-800 border-slate-700/60"
                    : "bg-white border-slate-200/60"
                } ${primaryText}`}>
                  سورة {res.surahName} : {res.ayahNumber}
                </span>
                <span className="text-[11px] sm:text-xs opacity-65">
                  صفحة {res.pageNumber}
                </span>
              </div>
              <p className="text-sm font-amiri leading-relaxed transition-colors">
                {renderHighlightedVerse(res.text, query, isDark, theme)}
              </p>
            </button>
          ))
        ) : (query.trim().length >= 2 || ["ص", "ق", "ن"].includes(normalizeArabicText(query))) && !isSearching ? (
          <div className="flex flex-col items-center justify-center py-12 opacity-60 text-center">
            <svg className="w-12 h-12 mb-2 stroke-current opacity-40" fill="none" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5" d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <p className="text-sm font-medium">لم يتم العثور على نتائج تطابق &quot;{query}&quot;</p>
            <p className="text-xs mt-1 opacity-75">جرب البحث بكلمة قرآنية أخرى أو برقم السورة والآية (مثل 2:255)</p>
          </div>
        ) : (
          <div className="py-8 text-center text-xs opacity-70">
            <div className="grid grid-cols-2 gap-2 max-w-sm mx-auto text-right mt-2">
              <button
                type="button"
                onClick={() => setQuery("الله نور السماوات")}
                className={`p-2 rounded-lg text-xs transition-colors cursor-pointer ${
                  theme === "emerald-velvet"
                    ? "bg-white hover:bg-[#ecfbf5] border border-[#a7f3d0] text-[#065f46]"
                    : theme === "gold-velvet"
                    ? "bg-[#FAF5E6] hover:bg-[#f2e8cc] border border-[#c5a85c]/25"
                    : isDark
                    ? "bg-slate-800 hover:bg-slate-700 text-slate-300"
                    : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                }`}
              >
                ✨ آية النور
              </button>
              <button
                type="button"
                onClick={() => setQuery("الله لا إله إلا هو الحي القيوم")}
                className={`p-2 rounded-lg text-xs transition-colors cursor-pointer ${
                  theme === "emerald-velvet"
                    ? "bg-white hover:bg-[#ecfbf5] border border-[#a7f3d0] text-[#065f46]"
                    : theme === "gold-velvet"
                    ? "bg-[#FAF5E6] hover:bg-[#f2e8cc] border border-[#c5a85c]/25"
                    : isDark
                    ? "bg-slate-800 hover:bg-slate-700 text-slate-300"
                    : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                }`}
              >
                🛡️ آية الكرسي
              </button>
              <button
                type="button"
                onClick={() => setQuery("فإن مع العسر يسرا")}
                className={`p-2 rounded-lg text-xs transition-colors cursor-pointer ${
                  theme === "emerald-velvet"
                    ? "bg-white hover:bg-[#ecfbf5] border border-[#a7f3d0] text-[#065f46]"
                    : theme === "gold-velvet"
                    ? "bg-[#FAF5E6] hover:bg-[#f2e8cc] border border-[#c5a85c]/25"
                    : isDark
                    ? "bg-slate-800 hover:bg-slate-700 text-slate-300"
                    : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                }`}
              >
                🌿 اليسر بعد العسر
              </button>
              <button
                type="button"
                onClick={() => setQuery("ألا بذكر الله تطمئن القلوب")}
                className={`p-2 rounded-lg text-xs transition-colors cursor-pointer ${
                  theme === "emerald-velvet"
                    ? "bg-white hover:bg-[#ecfbf5] border border-[#a7f3d0] text-[#065f46]"
                    : theme === "gold-velvet"
                    ? "bg-[#FAF5E6] hover:bg-[#f2e8cc] border border-[#c5a85c]/25"
                    : isDark
                    ? "bg-slate-800 hover:bg-slate-700 text-slate-300"
                    : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                }`}
              >
                🤍 طمأنينة القلب
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  if (inDrawer) {
    return content;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div className="w-full max-w-xl max-h-[85vh] h-[600px] flex flex-col">
        {content}
      </div>
    </div>
  );
};

export default QuranWordSearchModal;
