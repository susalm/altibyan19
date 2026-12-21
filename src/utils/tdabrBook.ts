import lyadabbarooFullIndexRaw from "../data/lyadabbarooFullIndex.json";
import { getMushafPageForAyah } from "../data/quranAyahPageStarts";
import { surahsList } from "../data/surahList";

interface IndexedTdabrItem {
  t: string; // Title / Verse quote
  b: string; // Reflection body (التدبر)
  q: string; // Author / Scholar (القائل)
  p: number; // Printed page number in that volume
}

type IndexedVolumeMap = Record<string, IndexedTdabrItem[]>;
type IndexedAllVolumes = Record<string, IndexedVolumeMap>;

const lyadabbarooIndex = lyadabbarooFullIndexRaw as IndexedAllVolumes;

export interface TdabrInsight {
  title: string;
  ayahText?: string;
  tadabburText: string;
  author: string;
  source: string;
  surahNumber?: number;
  ayahNumber?: number;
  groupNum?: number;
}

export interface TadabburSection {
  title?: string;
  content: string;
  author?: string;
  source?: string;
  bookName?: string;
  groupNum?: number;
}

export interface TdabrGroupInfo {
  num: number;
  id: string;
  title: string;
  shortTitle: string;
}

export const TDABR_GROUPS: TdabrGroupInfo[] = [
  { num: 1, id: "book_tadabbur_1", title: "ليدبروا آياته - المجموعة الأولى", shortTitle: "المجموعة الأولى" },
  { num: 2, id: "book_tadabbur_2", title: "ليدبروا آياته - المجموعة الثانية", shortTitle: "المجموعة الثانية" },
  { num: 3, id: "book_tadabbur_3", title: "ليدبروا آياته - المجموعة الثالثة", shortTitle: "المجموعة الثالثة" },
  { num: 4, id: "book_tadabbur_4", title: "ليدبروا آياته - المجموعة الرابعة", shortTitle: "المجموعة الرابعة" },
  { num: 5, id: "book_tadabbur_5", title: "ليدبروا آياته - المجموعة الخامسة", shortTitle: "المجموعة الخامسة" },
];

const ARABIC_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];

export function toArabicDigitsStr(value: number | string): string {
  return String(value).replace(/\d/g, (d) => ARABIC_DIGITS[Number(d)]);
}

function normalizeForMatch(text: string): string {
  return text
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآءٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ئ|ؤ/g, "ي")
    .replace(/صلوه/g, "صلاه")
    .replace(/زكوه/g, "زكاه")
    .replace(/حيوه/g, "حياه")
    .replace(/غدوه/g, "غداه")
    .replace(/نجوه/g, "نجاه")
    .replace(/مشكوه/g, "مشكاه")
    .replace(/سموت/g, "سماوات")
    .replace(/سموات/g, "سماوات")
    .replace(/علمين/g, "عالمين")
    .replace(/[^\u0621-\u064A\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function arDigitsToWestern(str: string): string {
  const map: Record<string, string> = {
    "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
    "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
    "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
    "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
  };
  return str.replace(/[٠-٩۰-۹]/g, (d) => map[d] || d);
}

function longestContiguousWordRun(wordsA: string[], wordsB: string[]): number {
  let bestRun = 0;
  for (let i = 0; i < wordsA.length; i++) {
    for (let j = 0; j < wordsB.length; j++) {
      if (wordsA[i] === wordsB[j]) {
        let run = 1;
        while (
          i + run < wordsA.length &&
          j + run < wordsB.length &&
          wordsA[i + run] === wordsB[j + run]
        ) {
          run++;
        }
        if (run > bestRun) bestRun = run;
      }
    }
  }
  return bestRun;
}

function formatIndexedEntry(groupTitle: string, item: IndexedTdabrItem): string {
  const safeBody = item.b.replace(/\n\s*---\s*\n/g, "\n").trim();
  const safeAuthor = (item.q || "مركز تدبر للدراسات والبحوث القرآنية").trim();
  const sourceLine = item.p
    ? `${groupTitle}، ص ${toArabicDigitsStr(item.p)}`
    : groupTitle;

  return `[${groupTitle}]\nالعنوان: ${item.t}\nالتدبر: ${safeBody}\nالقائل: ${safeAuthor}\nالمصدر: ${sourceLine}`;
}

/**
 * Retrieves strictly authentic recorded Tadabbur insights from local complete "ليدبروا آياته" books (volumes 1..5).
 * Never returns unrelated ayahs or synthetic filler.
 */
export function getOfflineTdabr(
  surahNumber: number,
  ayahNumber: number,
  surahName?: string,
  _ayahText?: string,
  mode?: string,
  allowFallback: boolean = false
): string {
  const key = `${surahNumber}:${ayahNumber}`;

  let targetGroup = 0;
  if (mode) {
    if (mode === "book_tadabbur_1" || mode.endsWith("_1")) targetGroup = 1;
    else if (mode === "book_tadabbur_2" || mode.endsWith("_2")) targetGroup = 2;
    else if (mode === "book_tadabbur_3" || mode.endsWith("_3")) targetGroup = 3;
    else if (mode === "book_tadabbur_4" || mode.endsWith("_4")) targetGroup = 4;
    else if (mode === "book_tadabbur_5" || mode.endsWith("_5")) targetGroup = 5;
  }

  // 1. Specific group requested (1..5)
  if (targetGroup >= 1 && targetGroup <= 5) {
    const grpInfo = TDABR_GROUPS.find((g) => g.num === targetGroup);
    const grpTitle = grpInfo?.title || `ليدبروا آياته - المجموعة ${targetGroup}`;
    const groupData = lyadabbarooIndex[String(targetGroup)]?.[key];

    if (groupData && groupData.length > 0) {
      return groupData.map((item) => formatIndexedEntry(grpTitle, item)).join("\n\n---\n\n");
    }

    if (allowFallback) {
      const otherGroupsWithData = TDABR_GROUPS.filter((g) => {
        if (g.num === targetGroup) return false;
        const d = lyadabbarooIndex[String(g.num)]?.[key];
        return Boolean(d && d.length > 0);
      });
      const sName =
        surahName ||
        surahsList.find((s) => s.number === surahNumber)?.name ||
        `السورة ${surahNumber}`;
      const notice =
        otherGroupsWithData.length > 0
          ? `لم ترد وقفة تدبرية مدونة لهذه الآية الكريمة من سورة ${sName} في (${grpTitle}).\n\nتوجد وقفات تدبرية لهذه الآية في: ${otherGroupsWithData.map((g) => g.shortTitle).join("، ")}.`
          : `لم ترد وقفة تدبرية مدونة لهذه الآية الكريمة من سورة ${sName} في (${grpTitle}).`;

      return `[${grpTitle}]\nالعنوان: توثيق مصادر التدبر\nالتدبر: ${notice}\nالقائل: مركز تدبر للدراسات والبحوث القرآنية\nالمصدر: ${grpTitle}`;
    }

    return "";
  }

  // 2. All groups combined (book_tadabbur or default)
  const formattedEntries: string[] = [];
  for (const grp of TDABR_GROUPS) {
    const groupData = lyadabbarooIndex[String(grp.num)]?.[key];
    if (groupData && groupData.length > 0) {
      for (const item of groupData) {
        formattedEntries.push(formatIndexedEntry(grp.title, item));
      }
    }
  }

  if (formattedEntries.length > 0) {
    return formattedEntries.join("\n\n---\n\n");
  }

  if (allowFallback) {
    return `[ليدبروا آياته]\nالعنوان: توثيق مصادر التدبر\nالتدبر: لم ترد وقفة تدبرية مدونة لهذه الآية الكريمة في كتب التدبر المتوفرة.\nالقائل: مركز تدبر للدراسات والبحوث القرآنية\nالمصدر: ليدبروا آياته`;
  }

  return "";
}

/**
 * Parses authentic "كتاب القرآن تدبر وعمل" (tadabbur-wa-amal) page response
 * and strictly extracts ONLY reflections matching the exact target ayah.
 * Never falls back to unrelated ayahs from the same page.
 */
export function parseTadabburWaAmalForAyah(
  rawPageText: string,
  surahNumber: number,
  ayahNumber: number,
  ayahText?: string
): string | null {
  if (!rawPageText || !rawPageText.trim()) return null;

  // Reject missing or placeholder ayahText to guarantee we never mismatch against other ayahs on the page
  if (!ayahText || !ayahText.trim() || ayahText.trim().startsWith("آية رقم")) {
    return null;
  }

  const normAyah = normalizeForMatch(ayahText);
  if (!normAyah || normAyah.length < 3) return null;

  const stopSectionMatch = rawPageText.match(
    /الوقفات التدبرية\s*([\s\S]*?)(?=\n\s*(?:التوجيهات|العمل بالآيات|معاني الكلمات)\s*(?:\n|$)|$)/
  );
  const stopSection = stopSectionMatch ? stopSectionMatch[1].trim() : rawPageText.trim();

  // Split into numbered items: ١- ... , ٢- ... , etc. (including Arabic-Indic and Persian digits)
  const rawItems = stopSection
    .split(/(?=(?:^|\n)\s*[٠-٩۰-۹0-9]+\s*[-–—]\s*)/g)
    .map((s) => s.trim())
    .filter((s) => /^[٠-٩۰-۹0-9]+\s*[-–—]/.test(s));

  if (rawItems.length === 0) return null;

  const mushafPage = getMushafPageForAyah(surahNumber, ayahNumber);
  const bookSourceStrict = mushafPage
    ? `القرآن تدبر وعمل، ص ${toArabicDigitsStr(mushafPage)}`
    : "القرآن تدبر وعمل";

  interface ParsedStop {
    quote: string;
    body: string;
    question: string;
    author: string;
    source: string;
    score: number;
  }

  const ayahWords = normAyah.split(/\s+/).filter(Boolean);

  const directMatches: ParsedStop[] = [];

  for (const item of rawItems) {
    const cleanItem = item.replace(/^[٠-٩۰-۹0-9]+\s*[-–—]\s*/, "").trim();

    // Extract first ﴿...﴾ quote as the verse reference title
    const firstQuoteMatch = cleanItem.match(/^﴿([^﴾]+?)﴾\s*([\s\S]*)$/);
    const quote = firstQuoteMatch ? firstQuoteMatch[1].replace(/[﴿﴾]/g, "").trim() : "";
    let rest = firstQuoteMatch ? firstQuoteMatch[2].replace(/^﴿\s*﴾\s*/, "").trim() : cleanItem;

    // Extract السؤال if present
    let question = "";
    const qMatch = rest.match(/\n\s*السؤال\s*[:：]\s*([\s\S]+)$/);
    if (qMatch) {
      question = qMatch[1].trim();
      rest = rest.slice(0, qMatch.index).trim();
    }

    // Extract scholar citation [المؤلف: الجزء/الصفحة] -> place in القائل, keep المصدر as book title + page ONLY
    let author = "علماء التفسير والتدبر";
    const citeMatch = rest.match(/\[([^\]]+)\]\s*[.،؛]?\s*$/);
    if (citeMatch) {
      const citeRaw = citeMatch[1].replace(/\.\s*$/, "").trim();
      rest = rest.slice(0, citeMatch.index).trim();
      const colonIdx = citeRaw.indexOf(":");
      if (colonIdx !== -1) {
        const scholar = citeRaw.slice(0, colonIdx).trim();
        const volRef = citeRaw.slice(colonIdx + 1).trim();
        author = volRef ? `${scholar} (${volRef})` : scholar;
      } else {
        author = citeRaw;
      }
    }

    if (!quote || !rest) continue;

    // Strict relevance verification against target ayah
    const explicitNumsInQuote = [...quote.matchAll(/\(([٠-٩۰-۹0-9]+)\)/g)].map((m) =>
      Number(arDigitsToWestern(m[1]))
    );
    const normQuote = normalizeForMatch(quote.replace(/\([٠-٩۰-۹0-9]+\)/g, " "));
    if (!normQuote) continue;

    const quoteWords = normQuote.split(/\s+/).filter(Boolean);
    let score = 0;

    if (normQuote.length >= 10 && normAyah.includes(normQuote)) {
      score = 120 + normQuote.length;
    } else if (normAyah.length >= 10 && normQuote.includes(normAyah)) {
      score = 110 + normAyah.length;
    } else if (ayahWords.length <= 3 && quoteWords.length <= 4 && normAyah === normQuote) {
      score = 100;
    } else {
      const run = longestContiguousWordRun(ayahWords, quoteWords);
      const minLen = Math.min(ayahWords.length, quoteWords.length);
      if (run >= 3 && (run >= Math.ceil(minLen * 0.6) || run >= 4)) {
        score = run * 25;
      }
    }

    // If quote lists explicit ayah markers (e.g. "(١٠٣)") and target ayah isn't among them, check whether it's an overlapping continuation or a different ayah
    if (score > 0 && explicitNumsInQuote.length > 0 && !explicitNumsInQuote.includes(ayahNumber)) {
      // Only keep if normAyah strictly contains normQuote or normQuote strictly contains normAyah (genuine multi-ayah span)
      const isDirectSpan =
        (normQuote.length >= 12 && normAyah.includes(normQuote)) ||
        (normAyah.length >= 12 && normQuote.includes(normAyah));
      if (!isDirectSpan) {
        score = 0;
      }
    }

    if (score >= 75) {
      if (explicitNumsInQuote.includes(ayahNumber)) {
        score += 25;
      }
      directMatches.push({
        quote,
        body: rest,
        question,
        author,
        source: bookSourceStrict,
        score,
      });
    }
  }

  // NEVER fall back to unrelated ayahs from the same Mushaf page
  if (directMatches.length === 0) return null;

  directMatches.sort((a, b) => b.score - a.score);

  return directMatches
    .map((s) => {
      const titleText = `﴿${s.quote}﴾`;
      const contentText = s.question ? `${s.body}\nالسؤال التدبري: ${s.question}` : s.body;
      return `[القرآن تدبر وعمل]\nالعنوان: ${titleText}\nالتدبر: ${contentText}\nالقائل: ${s.author}\nالمصدر: ${s.source}`;
    })
    .join("\n\n---\n\n");
}

export function parseTadabburSections(rawText: string): TadabburSection[] {
  if (!rawText) return [];

  const rawTrimmed = rawText.trim();
  const entries = rawTrimmed.split(/\n\s*---\s*\n|\n\s*===+\s*\n/g);

  const sections: TadabburSection[] = [];

  for (const e of entries) {
    const trimmed = e.trim();
    if (!trimmed) continue;

    let bookName = "";
    let groupNum = 0;
    const groupMatch = trimmed.match(
      /^\[(ليدبروا آياته(?:\s*-\s*المجموعة\s*[^\]]+)?|المجموعة\s*[^\]]+|(?:القرآن تدبر وعمل|التفسير والتدبر والعمل)[^\]]*)\]/m
    );
    if (groupMatch) {
      bookName = groupMatch[1].trim().replace(/التفسير والتدبر والعمل/g, "القرآن تدبر وعمل");
      if (bookName.includes("الأولى") || bookName.includes("١") || bookName.includes("1")) groupNum = 1;
      else if (bookName.includes("الثانية") || bookName.includes("٢") || bookName.includes("2")) groupNum = 2;
      else if (bookName.includes("الثالثة") || bookName.includes("٣") || bookName.includes("3")) groupNum = 3;
      else if (bookName.includes("الرابعة") || bookName.includes("٤") || bookName.includes("4")) groupNum = 4;
      else if (bookName.includes("الخامسة") || bookName.includes("٥") || bookName.includes("5")) groupNum = 5;
    }

    const titleMatch = trimmed.match(/^العنوان:\s*([^\n\r]+)/m);
    const authorExplicitMatch = trimmed.match(/^القائل:\s*([^\n\r]+)/m);
    const sourceExplicitMatch = trimmed.match(/^المصدر:\s*([^\n\r]+)/m);
    const contentMatch = trimmed.match(/^التدبر:\s*([\s\S]+?)(?=(?:\n(?:القائل|المصدر):|$))/m);

    let content = contentMatch ? contentMatch[1].trim() : trimmed;
    content = content
      .replace(/^\[(?:ليدبروا آياته|المجموعة|القرآن تدبر وعمل|التفسير والتدبر والعمل|تنبيه)[^\]]*\]\s*/gm, "")
      .replace(/^العنوان:[^\n]+\n*/gm, "")
      .replace(/^الآية:[^\n]+\n*/gm, "")
      .replace(/^القائل:[^\n]+\n*/gm, "")
      .replace(/^المصدر:[^\n]+\n*/gm, "")
      .trim();

    let author = authorExplicitMatch ? authorExplicitMatch[1].trim() : "";
    let source = sourceExplicitMatch
      ? sourceExplicitMatch[1].trim().replace(/التفسير والتدبر والعمل/g, "القرآن تدبر وعمل")
      : bookName || "ليدبروا آياته";

    if (!author && trimmed.includes("مركز تدبر")) {
      author = "مركز تدبر للدراسات والبحوث القرآنية";
    }
    if (!author) {
      author = "مركز تدبر للدراسات والبحوث القرآنية";
    }

    if (!source) {
      source = bookName || "ليدبروا آياته";
    }

    sections.push({
      title: titleMatch ? titleMatch[1].trim() : "وقفة تدبرية",
      content,
      author,
      source,
      bookName:
        bookName ||
        (groupNum ? `ليدبروا آياته - المجموعة ${groupNum}` : "القرآن تدبر وعمل"),
      groupNum,
    });
  }

  if (sections.length === 0 && rawTrimmed) {
    sections.push({
      title: "وقفة تدبرية",
      content: rawTrimmed,
      author: "مركز تدبر للدراسات والبحوث القرآنية",
      source: "ليدبروا آياته",
      bookName: "ليدبروا آياته",
    });
  }

  return sections;
}
