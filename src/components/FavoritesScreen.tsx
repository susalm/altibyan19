import React, { useState } from "react";
import { Bookmark } from "../types";
import { surahsList } from "../data/surahList";
import { motion, AnimatePresence } from "motion/react";
import { Bookmark as BookmarkIcon, Trash2, BookOpen, Clock, Sparkles } from "lucide-react";

interface FavoritesScreenProps {
  bookmarks: Bookmark[];
  onSelectSurah: (surahNumber: number, startAyah?: number) => void;
  onClearAll?: () => void;
  onRemoveBookmark?: (surahNumber: number, ayahNumber?: number) => void;
  isDark: boolean;
  theme?: "light" | "dark" | "gold-velvet" | "navy-velvet" | "emerald-velvet";
}

export default function FavoritesScreen({
  bookmarks,
  onSelectSurah,
  onClearAll,
  onRemoveBookmark,
  isDark,
  theme = "gold-velvet"
}: FavoritesScreenProps) {
  const [showConfirmClear, setShowConfirmClear] = useState(false);

  return (
    <div id="favorites-screen-root" className="w-full max-w-full min-h-full flex flex-col px-3 sm:px-6 py-4 space-y-6 text-right font-sans">
      {/* Title Header */}
      <div id="favorites-header" className={`flex items-center justify-between border-b pb-4 ${
        theme === "emerald-velvet"
          ? "border-[#a7f3d0]"
          : isDark ? "border-slate-800" : "border-slate-100"
      }`}>
        <div className="flex items-center gap-3 flex-row-reverse">
          <div className={`h-10 w-10 rounded-xl flex items-center justify-center ${
            theme === "emerald-velvet"
              ? "bg-[#ecfbf5] text-[#059669] border border-[#a7f3d0]"
              : theme === "navy-velvet"
                ? "bg-[#3F63C6]/10 text-[#3F63C6]"
                : theme === "gold-velvet"
                  ? "bg-[#c5a85c]/15 text-[#c5a85c]"
                  : "bg-emerald-500/10 dark:bg-emerald-500/20 text-emerald-500"
          }`}>
            <BookmarkIcon size={22} className={
              theme === "emerald-velvet"
                ? "fill-[#059669]/20 text-[#059669]"
                : theme === "navy-velvet"
                  ? "fill-[#3F63C6]/20 text-[#3F63C6]"
                  : theme === "gold-velvet"
                    ? "fill-[#c5a85c]/20 text-[#c5a85c]"
                    : "fill-emerald-500/20 text-emerald-500"
            } />
          </div>
          <div>
            <h2 className={`text-md font-bold ${
              theme === "emerald-velvet"
                ? "text-[#065f46]"
                : isDark ? "text-slate-100" : "text-slate-900"
            }`}>علاماتي المرجعية</h2>
          </div>
        </div>

        {bookmarks.length > 0 && onClearAll && (
          <div className="relative">
            {!showConfirmClear ? (
              <button
                type="button"
                onClick={() => setShowConfirmClear(true)}
                className={`p-2 rounded-xl text-xxs font-bold flex items-center gap-1.5 transition-all cursor-pointer border ${
                  theme === "emerald-velvet"
                    ? "bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100"
                    : isDark
                      ? "bg-rose-950/20 border-rose-900/30 text-rose-400 hover:bg-rose-950/40"
                      : "bg-rose-50 border-rose-100 text-rose-700 hover:bg-rose-100"
                }`}
              >
                <Trash2 size={13} />
                <span>حذف جميع العلامات</span>
              </button>
            ) : (
              <div className={`flex items-center gap-2 border p-1.5 rounded-xl text-xxs font-bold animate-pulse ${
                theme === "emerald-velvet"
                  ? "bg-white border-[#a7f3d0] text-rose-600"
                  : isDark ? "bg-slate-900 border-slate-800 text-rose-400" : "bg-white border-slate-200"
              }`}>
                <span className="text-rose-400 px-1">حذف الكل؟</span>
                <button
                  type="button"
                  onClick={() => {
                    onClearAll();
                    setShowConfirmClear(false);
                  }}
                  className="px-2 py-1 bg-rose-600 text-white rounded-lg cursor-pointer"
                >
                  نعم
                </button>
                <button
                  type="button"
                  onClick={() => setShowConfirmClear(false)}
                  className={`px-2 py-1 rounded-lg cursor-pointer ${
                    theme === "emerald-velvet" ? "bg-[#ecfbf5] text-[#065f46]" : "bg-slate-800 text-slate-300"
                  }`}
                >
                  لا
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bookmarks List Container */}
      <div
        id="favorites-list-container"
        className={
          bookmarks.length === 0
            ? "flex-1 w-full flex items-center justify-center py-6"
            : bookmarks.length === 1
              ? "w-full max-w-lg mx-auto grid grid-cols-1 gap-3.5"
              : bookmarks.length === 2
                ? "w-full max-w-4xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-3.5"
                : bookmarks.length === 3
                  ? "w-full max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5"
                  : "w-full grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5"
        }
      >
        {bookmarks.length > 0 ? (
          <AnimatePresence mode="popLayout">
            {bookmarks.map((b) => {
              const matchingSurah = surahsList.find(s => s.number === b.surahNumber);
              
              // Color helper for categories
              const getCategoryInfo = (cat?: string) => {
                switch (cat) {
                  case "reading":
                    return {
                      label: "تلاوة",
                      bg: "bg-red-500/10 border-red-500/25 text-red-500 dark:text-red-400",
                      iconClass: "fill-red-500 text-red-500 dark:fill-red-400 dark:text-red-400",
                      badge: "bg-red-500/10 text-red-500 dark:text-red-400 border border-red-500/20"
                    };
                  case "memorization":
                    return {
                      label: "حفظ",
                      bg: "bg-sky-500/10 border-sky-400/25 text-sky-400",
                      iconClass: "fill-sky-400 text-sky-400",
                      badge: "bg-sky-400/10 text-sky-400 border border-sky-400/20"
                    };
                  case "revision":
                    return {
                      label: "مراجعة",
                      bg: "bg-emerald-500/10 border-emerald-400/25 text-emerald-400",
                      iconClass: "fill-emerald-400 text-emerald-400",
                      badge: "bg-emerald-400/10 text-emerald-400 border border-emerald-400/20"
                    };
                  case "contemplation":
                    return {
                      label: "تدبر",
                      bg: "bg-purple-500/10 border-purple-400/25 text-purple-500 dark:text-purple-400",
                      iconClass: "fill-purple-500 text-purple-500 dark:fill-purple-400 dark:text-purple-400",
                      badge: "bg-purple-500/10 text-purple-500 dark:text-purple-400 border border-purple-500/20"
                    };
                  default:
                    return {
                      label: "تلاوة",
                      bg: "bg-red-500/10 border-red-500/25 text-red-500 dark:text-red-400",
                      iconClass: "fill-red-500 text-red-500 dark:fill-red-400 dark:text-red-400",
                      badge: "bg-red-500/10 text-red-500 dark:text-red-400 border border-red-500/20"
                    };
                }
              };

              const catInfo = getCategoryInfo(b.category);

              return (
                <motion.div
                  id={`bookmark-card-main-${b.id}`}
                  key={b.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  transition={{ duration: 0.15 }}
                  className={`group relative flex items-center justify-between p-4 border rounded-2xl cursor-pointer transition-all ${
                    theme === "emerald-velvet"
                      ? "bg-white border-[#a7f3d0] text-[#0f172a] hover:bg-[#ecfbf5]/60 shadow-xs"
                      : theme === "gold-velvet"
                        ? "bg-white hover:bg-slate-50 border-[#c5a85c]/30 text-[#012c1e]"
                        : theme === "navy-velvet"
                          ? "bg-white hover:bg-slate-50 border-slate-200 text-slate-800 shadow-sm"
                          : isDark 
                            ? "bg-emerald-950/10 hover:bg-emerald-950/20 border-emerald-900/20 text-slate-100" 
                            : "bg-emerald-50/10 hover:bg-emerald-50/30 border-emerald-100/60 text-slate-800"
                  }`}
                  onClick={() => onSelectSurah(b.surahNumber, b.ayahNumber)}
                >
                  {/* Content (Name & Ayah details) */}
                  <div className="flex items-center gap-3.5">
                    <div className={`h-10 w-10 rounded-xl flex items-center justify-center border transition-all ${catInfo.bg}`}>
                      <BookmarkIcon size={18} className={catInfo.iconClass} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className={`text-[11px] sm:text-xs px-2 py-0.5 rounded-md font-bold ${catInfo.badge}`}>
                          {catInfo.label}
                        </span>
                        <h3 className={`text-sm sm:text-base font-bold ${
                          theme === "emerald-velvet"
                            ? "text-[#0f172a]"
                            : isDark ? "text-slate-100" : "text-slate-850"
                        }`}>
                          سورة {matchingSurah?.name || b.surahName}
                        </h3>
                      </div>
                      <p className={`text-xs font-semibold mt-1 flex items-center gap-1 ${
                        theme === "emerald-velvet"
                          ? "text-[#065f46]"
                          : isDark ? "text-slate-400" : "text-slate-500"
                      }`}>
                        <BookOpen size={12} className={
                          theme === "emerald-velvet"
                            ? "text-[#059669]"
                            : theme === "navy-velvet"
                              ? "text-[#3F63C6]"
                              : theme === "gold-velvet"
                                ? "text-[#c5a85c]"
                                : "text-amber-500"
                        } />
                        <span>{b.ayahNumber ? `الآية الكريمة رقم ${b.ayahNumber}` : "بداية السورة المباركة"}</span>
                      </p>
                    </div>
                  </div>

                  {/* Actions / Timestamp */}
                  <div className="flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
                    <div className="text-left space-y-0.5">
                      <p className="text-[11px] sm:text-xs text-slate-400 font-bold flex items-center gap-1 justify-end">
                        <Clock size={12} />
                        <span>{b.timestamp}</span>
                      </p>
                    </div>
                    
                    {onRemoveBookmark && (
                      <button
                        type="button"
                        onClick={() => onRemoveBookmark(b.surahNumber, b.ayahNumber)}
                        className={`p-2 rounded-lg border opacity-70 hover:opacity-100 transition-all cursor-pointer ${
                          theme === "emerald-velvet"
                            ? "bg-white border-[#a7f3d0] text-rose-500 hover:text-rose-600 hover:bg-rose-50"
                            : theme === "gold-velvet"
                              ? "bg-emerald-950/20 border-[#c5a85c]/30 text-rose-600 hover:text-rose-500"
                              : theme === "navy-velvet"
                                ? "bg-slate-100 border-slate-200 text-rose-500 hover:text-rose-600"
                                : isDark 
                                  ? "bg-slate-950/80 border-slate-800 text-slate-400 hover:text-emerald-400" 
                                  : "bg-white border-slate-200 text-slate-500 hover:text-emerald-600 hover:border-emerald-100"
                        }`}
                        title="إزالة العلامة"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        ) : (
          <div className={`w-full max-w-lg mx-auto text-center py-16 sm:py-20 px-6 rounded-3xl border flex flex-col items-center justify-center ${
            theme === "emerald-velvet"
              ? "bg-white border-[#a7f3d0] text-[#065f46] shadow-xs"
              : isDark ? "bg-slate-900 border-slate-850" : "bg-white border-slate-100 shadow-xs"
          }`}>
            <BookmarkIcon id="fav-placeholder-bookmark" className={`mx-auto mb-4 animate-bounce ${
              theme === "emerald-velvet"
                ? "text-[#059669]/50"
                : theme === "navy-velvet"
                  ? "text-[#3F63C6]/40"
                  : theme === "gold-velvet"
                    ? "text-[#c5a85c]/40"
                    : "text-emerald-500/40"
            }`} size={44} />
            <p className={`font-bold ${
              theme === "emerald-velvet"
                ? "text-[#065f46]"
                : isDark ? "text-slate-300" : "text-slate-700"
            }`}>قائمة علاماتك فارغة حالياً</p>
          </div>
        )}
      </div>
    </div>
  );
}
