import React, { useEffect, useRef } from "react";
import { juzList } from "../data/juzList";

const toArabicNumerals = (num: number): string => {
  const digits = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];
  return String(num)
    .split("")
    .map((char) => {
      const parsed = parseInt(char, 10);
      return isNaN(parsed) ? char : digits[parsed];
    })
    .join("");
};

interface QuickJuzStripProps {
  selectedJuz: number;
  onSelectJuz: (juzNumber: number) => void;
  isDark: boolean;
  theme?: "light" | "dark" | "gold-velvet" | "navy-velvet" | "emerald-velvet";
  idPrefix?: string;
  className?: string;
}

export function QuickJuzStrip({
  selectedJuz,
  onSelectJuz,
  isDark,
  theme = "light",
  idPrefix = "quick-juz",
  className = ""
}: QuickJuzStripProps) {
  const stripRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const strip = stripRef.current;
    if (!strip) return;
    const btn = document.getElementById(`${idPrefix}-btn-${selectedJuz}`);
    if (!btn) return;
    const stripRect = strip.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const delta = (btnRect.left + btnRect.width / 2) - (stripRect.left + stripRect.width / 2);
    if (Math.abs(delta) > 4) {
      strip.scrollBy({ left: delta, behavior: "smooth" });
    }
  }, [selectedJuz, idPrefix]);

  return (
    <div
      ref={stripRef}
      id={`${idPrefix}-strip`}
      dir="rtl"
      aria-label="الانتقال السريع إلى الأجزاء"
      className={`flex items-center gap-1.5 sm:gap-2 overflow-x-auto scrollbar-none py-1 px-0.5 flex-nowrap w-full ${className}`}
    >
      {juzList.map((juz) => {
        const isActive = juz.number === selectedJuz;
        return (
          <button
            key={juz.number}
            id={`${idPrefix}-btn-${juz.number}`}
            type="button"
            onClick={() => onSelectJuz(juz.number)}
            title={juz.nameAr}
            aria-label={juz.nameAr}
            aria-pressed={isActive}
            className={`w-9 h-9 sm:w-10 sm:h-10 lg:w-11 lg:h-11 rounded-xl shrink-0 flex items-center justify-center font-amiri text-sm sm:text-base lg:text-lg font-bold border transition-all duration-150 cursor-pointer select-none active:scale-95 ${
              isActive
                ? theme === "emerald-velvet"
                  ? "bg-[#059669] text-white border-[#047857] shadow-md shadow-[#059669]/25 scale-[1.04]"
                  : theme === "navy-velvet"
                    ? "bg-[#3F63C6] text-white border-[#2563EB] shadow-md shadow-[#3F63C6]/25 scale-[1.04]"
                    : theme === "gold-velvet"
                      ? "bg-[#c5a85c] text-[#011c14] border-[#b2934a] shadow-md shadow-[#c5a85c]/30 font-black scale-[1.04]"
                      : isDark
                        ? "bg-emerald-500 text-slate-950 border-emerald-400 shadow-md shadow-emerald-500/25 font-black scale-[1.04]"
                        : "bg-emerald-700 text-white border-emerald-800 shadow-md shadow-emerald-700/20 scale-[1.04]"
                : theme === "emerald-velvet"
                  ? "bg-white text-[#065f46] border-[#a7f3d0] hover:bg-[#ecfbf5] hover:border-[#059669]/60 shadow-2xs"
                  : theme === "navy-velvet"
                    ? "bg-[#F8FAFC] text-[#3F63C6] border-[#3F63C6]/25 hover:bg-[#EFF6FF] hover:border-[#3F63C6]/60"
                    : theme === "gold-velvet"
                      ? "bg-[#FAF5E6] text-[#8c6b23] border-[#c5a85c]/35 hover:bg-[#f2e8cd] hover:border-[#c5a85c]"
                      : isDark
                        ? "bg-slate-900 text-slate-200 border-slate-800 hover:bg-slate-800 hover:border-emerald-500/50 hover:text-emerald-300"
                        : "bg-white text-emerald-900 border-slate-200 hover:bg-emerald-50 hover:border-emerald-500/60 hover:text-emerald-800 shadow-2xs"
            }`}
          >
            {toArabicNumerals(juz.number)}
          </button>
        );
      })}
    </div>
  );
}
