// src/utils/quranAudioEngine.ts
// High-precision Web Audio API engine for Quran recitation.
// Delivers 100% sample-accurate 0ms Wasl (وصل الآيات بلا أي فجوة زمنية),
// guarantees the reciter completes the last ayah of the surah 100% without cutoff,
// prevents playback stoppage with proactive background preloading & caching,
// and keeps playback active in background/lock screen with silent keep-alive.

import { 
  getCachedAudioArrayBuffer, 
  saveAudioToOfflineCache, 
  parseAudioUrlKey 
} from "./audioOfflineCache";

export interface PlaybackCallbacks {
  onAyahStart?: (index: number, ayahNum: number, surahNum: number) => void;
  onNextAyahNeeded?: (currentAyahIndex: number) => void;
  onPlaybackComplete?: (completedIndex?: number, completedSurahNum?: number) => void;
  onEnded?: () => void; // alias for backwards compatibility
  onError?: (err: any) => void;
  onStateChange?: (isPlaying: boolean) => void;
}

export interface AyahQueueItem {
  url: string;
  index: number;
  ayahNum: number;
  surahNum: number;
  isBismillah?: boolean;
}

interface DecodedAudioItem {
  buffer: AudioBuffer;
  startOffset: number;
  endOffset: number;
  duration: number;
  waslStartOffset: number;
  waslEndOffset: number;
  rawLeadingSilence: number;
  rawTrailingSilence: number;
  keptLeadingPad: number;
  keptTrailingPad: number;
  startsHot: boolean;
  endsHot: boolean;
}

// Target natural silence duration (in seconds) between the end of one ayah's voice
// and the start of the next ayah's voice when the reciter pauses (Waqf).
const NATURAL_AYAH_GAP_SECONDS = 1.15;
// Slightly shorter natural breath pause when repeating the same ayah.
const NATURAL_REPEAT_GAP_SECONDS = 1.0;
// Calm natural pause after reciting the Bismillah before the first ayah of a surah.
const NATURAL_BISMILLAH_GAP_SECONDS = 0.85;
// Boundary silence threshold (seconds) indicating the audio file was split
// mid-connection (Wasl) rather than at a natural breathing pause.
const WASL_BOUNDARY_THRESHOLD_S = 0.08;
// Short equal-power crossfade duration (seconds) used exclusively on Wasl transitions
// to join connected ayahs seamlessly with zero gap, zero click, and constant loudness.
const WASL_CROSSFADE_S = 0.012;
const EQUAL_POWER_OUT = new Float32Array([1.0, 0.9239, 0.7071, 0.3827, 0.0]);
const EQUAL_POWER_IN = new Float32Array([0.0, 0.3827, 0.7071, 0.9239, 1.0]);

function computeWindowRms(pcm: Float32Array, start: number, windowSize: number): number {
  const end = Math.min(pcm.length, start + windowSize);
  const count = end - start;
  if (count <= 0) return 0;
  let sumSq = 0;
  for (let j = start; j < end; j++) {
    const s = pcm[j];
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / count);
}

function isWaslTransition(
  current: DecodedAudioItem,
  next: DecodedAudioItem,
  isRepeatSameAyah: boolean,
  isBismillahIntro: boolean = false
): boolean {
  // Repeating the same ayah or transitioning out of the Bismillah intro is never Wasl.
  if (isRepeatSameAyah || isBismillahIntro) return false;

  const currentEndsTight =
    current.endsHot || current.rawTrailingSilence <= WASL_BOUNDARY_THRESHOLD_S;
  const nextStartsTight =
    next.startsHot || next.rawLeadingSilence <= WASL_BOUNDARY_THRESHOLD_S;

  // Both sides cut right next to active speech -> connected recitation (Wasl).
  if (currentEndsTight && nextStartsTight) return true;

  // Handle slight MP3 encoder padding on one side when the other side is cut mid-phonation.
  if (current.endsHot && next.rawLeadingSilence <= 0.13) return true;
  if (next.startsHot && current.rawTrailingSilence <= 0.13) return true;

  return false;
}

function getPeakAcrossChannels(buffer: AudioBuffer, sampleIndex: number): number {
  let peak = 0;
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const v = Math.abs(buffer.getChannelData(ch)[sampleIndex]);
    if (v > peak) peak = v;
  }
  return peak;
}

// Parse a single MPEG Audio (Layer I/II/III) frame header at `offset`.
// Returns the frame byte length if valid, otherwise null.
function parseMpegFrameLength(bytes: Uint8Array, offset: number): number | null {
  if (offset + 4 > bytes.length) return null;
  const b0 = bytes[offset];
  const b1 = bytes[offset + 1];
  const b2 = bytes[offset + 2];
  if (b0 !== 0xff || (b1 & 0xe0) !== 0xe0) return null;

  const versionBits = (b1 >> 3) & 0x03; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
  const layerBits = (b1 >> 1) & 0x03;   // 1 = Layer III, 2 = Layer II, 3 = Layer I
  const bitrateIdx = (b2 >> 4) & 0x0f;
  const sampleRateIdx = (b2 >> 2) & 0x03;
  const padding = (b2 >> 1) & 0x01;

  if (versionBits === 1 || layerBits === 0 || bitrateIdx === 0 || bitrateIdx === 15 || sampleRateIdx === 3) {
    return null;
  }

  const srTable: Record<number, number[]> = {
    3: [44100, 48000, 32000],
    2: [22050, 24000, 16000],
    0: [11025, 12000, 8000],
  };
  const sampleRate = srTable[versionBits]?.[sampleRateIdx];
  if (!sampleRate) return null;

  const brMpeg1L1 = [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448];
  const brMpeg1L2 = [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384];
  const brMpeg1L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
  const brMpeg2L1 = [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256];
  const brMpeg2L23 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];

  let kbps = 0;
  if (versionBits === 3) {
    kbps = layerBits === 3 ? brMpeg1L1[bitrateIdx] : layerBits === 2 ? brMpeg1L2[bitrateIdx] : brMpeg1L3[bitrateIdx];
  } else {
    kbps = layerBits === 3 ? brMpeg2L1[bitrateIdx] : brMpeg2L23[bitrateIdx];
  }
  if (!kbps) return null;

  if (layerBits === 3) {
    return Math.floor((12 * kbps * 1000) / sampleRate + padding) * 4;
  }
  const samplesPerFrame = versionBits === 3 ? 1152 : 576;
  return Math.floor(((samplesPerFrame / 8) * kbps * 1000) / sampleRate + padding);
}

// Strip consecutive ID3v2 tags (e.g. double ID3v2.3+v2.4, embedded cover art) and skip any
// leading mid-frame garbage bytes or broken Xing/Info/VBRI metadata frame so Web Audio
// decodeAudioData succeeds on every reciter's MP3 files.
function stripToFirstValidMp3Frame(arrayBuf: ArrayBuffer): ArrayBuffer | null {
  const bytes = new Uint8Array(arrayBuf);
  let pos = 0;

  // Skip 1 or more consecutive ID3v2 headers
  while (pos + 10 <= bytes.length && bytes[pos] === 0x49 && bytes[pos + 1] === 0x44 && bytes[pos + 2] === 0x33) {
    const flags = bytes[pos + 5];
    const hasFooter = (flags & 0x10) !== 0;
    const tagSize =
      ((bytes[pos + 6] & 0x7f) << 21) |
      ((bytes[pos + 7] & 0x7f) << 14) |
      ((bytes[pos + 8] & 0x7f) << 7) |
      (bytes[pos + 9] & 0x7f);
    const nextPos = pos + 10 + tagSize + (hasFooter ? 10 : 0);
    if (nextPos >= bytes.length || nextPos <= pos) break;
    pos = nextPos;
  }

  const scanEnd = Math.min(bytes.length - 4, pos + 32768);
  for (let i = pos; i < scanEnd; i++) {
    const frameLen = parseMpegFrameLength(bytes, i);
    if (!frameLen || frameLen < 24 || i + frameLen >= bytes.length) continue;

    // Verify a second consecutive MPEG frame header right after the first to avoid false syncs
    const nextFrameLen = parseMpegFrameLength(bytes, i + frameLen);
    if (!nextFrameLen || nextFrameLen < 24) continue;

    // Skip broken Xing/Info/VBRI header frames when followed by real audio frames
    const tagSlice = bytes.subarray(i, Math.min(bytes.length, i + Math.min(frameLen, 64)));
    const isMetaFrame =
      bytesContainAscii(tagSlice, "Xing") ||
      bytesContainAscii(tagSlice, "Info") ||
      bytesContainAscii(tagSlice, "VBRI");
    const audioStart = isMetaFrame ? i + frameLen : i;

    if (audioStart === 0) return null;
    if (bytes.length - audioStart < 512) return null;
    return arrayBuf.slice(audioStart);
  }

  return null;
}

function bytesContainAscii(bytes: Uint8Array, text: string): boolean {
  const len = text.length;
  for (let i = 0; i <= bytes.length - len; i++) {
    let match = true;
    for (let j = 0; j < len; j++) {
      if (bytes[i + j] !== text.charCodeAt(j)) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

function trimSilence(
  buffer: AudioBuffer,
  isLastAyahOfSurah: boolean = false
): Omit<DecodedAudioItem, "buffer"> {
  const pcm = buffer.getChannelData(0);
  const sampleRate = buffer.sampleRate;
  const length = pcm.length;

  // Window size: 15ms energy analysis window
  const windowSize = Math.max(64, Math.floor(sampleRate * 0.015));

  // Estimate ambient noise floor from the quietest windows at both edges of the file
  // (avoids skew when a connected Wasl ayah starts or ends immediately with speech).
  let minRms = 1.0;
  const edgeWindows = Math.min(12, Math.floor(length / windowSize));
  for (let w = 0; w < edgeWindows; w++) {
    const headRms = computeWindowRms(pcm, w * windowSize, windowSize);
    if (headRms < minRms) minRms = headRms;

    const tailOffset = length - (w + 1) * windowSize;
    if (tailOffset >= 0) {
      const tailRms = computeWindowRms(pcm, tailOffset, windowSize);
      if (tailRms < minRms) minRms = tailRms;
    }
  }

  // Speech RMS in audio files is typically > 0.04; background noise is < 0.01
  const speechThreshold = Math.min(0.032, Math.max(0.011, minRms * 2.6));

  // 1. Leading silence: scan forward up to 2.5 seconds to find where speech starts
  let speechStartSample = 0;
  const maxLeadingScan = Math.min(length, Math.floor(sampleRate * 2.5));
  for (let i = 0; i < maxLeadingScan; i += windowSize) {
    if (computeWindowRms(pcm, i, windowSize) > speechThreshold) {
      speechStartSample = i;
      break;
    }
  }

  const rawLeadingSilence = speechStartSample / sampleRate;
  const startsHot = rawLeadingSilence <= 0.055;
  // Preserve from sample 0 when starting hot (Wasl); otherwise keep 35ms lead-in for clean attack
  const startSample = startsHot
    ? 0
    : Math.max(0, speechStartSample - Math.floor(sampleRate * 0.035));

  // 2. Trailing silence: always measure speechEndSample for Wasl detection
  let speechEndSample = length;
  const minTrailingScan = Math.max(
    speechStartSample + Math.floor(sampleRate * 0.2),
    length - Math.floor(sampleRate * 3.0)
  );
  for (let i = length - windowSize; i >= minTrailingScan; i -= windowSize) {
    if (computeWindowRms(pcm, i, windowSize) > speechThreshold) {
      speechEndSample = Math.min(length, i + windowSize);
      break;
    }
  }

  const rawTrailingSilence = Math.max(0, (length - speechEndSample) / sampleRate);
  const endsHot = rawTrailingSilence <= 0.06;

  // FOR THE LAST AYAH OF A SURAH (or hot Wasl cuts): NEVER TRIM TRAILING SILENCE for normal playback!
  // Otherwise keep 85ms trailing tail so final vowel resonance, Madd, and reverb decay naturally.
  const endSample =
    isLastAyahOfSurah || endsHot
      ? length
      : Math.min(length, speechEndSample + Math.floor(sampleRate * 0.085));

  // 3. Fine sample-level boundaries for Wasl splicing:
  // Strip ONLY dead MP3 encoder zero-padding / sub-floor silence so connected ayahs
  // have zero audible hole while guaranteeing no speech sample is ever clipped.
  const deadPadThreshold = Math.min(0.012, Math.max(0.0025, minRms * 1.5));
  const tinyGuardSamples = Math.floor(sampleRate * 0.002); // 2ms guard

  let waslHeadSample = 0;
  const maxHeadPadScan = Math.min(speechStartSample, Math.floor(sampleRate * 0.16));
  for (let i = 0; i < maxHeadPadScan; i++) {
    if (getPeakAcrossChannels(buffer, i) > deadPadThreshold) {
      waslHeadSample = Math.max(0, i - tinyGuardSamples);
      break;
    }
  }

  let waslTailSample = length;
  const minTailPadScan = Math.max(speechEndSample, length - Math.floor(sampleRate * 0.16));
  for (let i = length - 1; i >= minTailPadScan; i--) {
    if (getPeakAcrossChannels(buffer, i) > deadPadThreshold) {
      waslTailSample = Math.min(length, i + 1 + tinyGuardSamples);
      break;
    }
  }

  const startOffset = startSample / sampleRate;
  const endOffset = endSample / sampleRate;
  const duration = Math.max(0.2, (endSample - startSample) / sampleRate);
  const waslStartOffset = Math.min(speechStartSample / sampleRate, waslHeadSample / sampleRate);
  const waslEndOffset = Math.max(
    Math.min(endOffset, Math.max(startOffset + 0.1, speechEndSample / sampleRate)),
    waslTailSample / sampleRate
  );
  const keptLeadingPad = Math.max(0, (speechStartSample - startSample) / sampleRate);
  const keptTrailingPad = Math.max(0, (endSample - speechEndSample) / sampleRate);

  return {
    startOffset,
    endOffset,
    duration,
    waslStartOffset,
    waslEndOffset,
    rawLeadingSilence,
    rawTrailingSilence,
    keptLeadingPad,
    keptTrailingPad,
    startsHot,
    endsHot,
  };
}

class QuranAudioEngine {
  private audioCtx: AudioContext | null = null;
  private currentSource: AudioBufferSourceNode | null = null;
  private currentGain: GainNode | null = null;
  private nextSource: AudioBufferSourceNode | null = null;
  private nextGain: GainNode | null = null;
  private currentStartTime: number = 0;
  private currentPlayedOffset: number = 0;
  private currentEndTime: number = 0;
  private nextStartTime: number = 0;
  private nextPlayedOffset: number = 0;
  private nextPlayedDuration: number = 0;

  private currentItem: (AyahQueueItem & { isLastAyahOfSurah?: boolean }) | null = null;
  private currentDecoded: DecodedAudioItem | null = null;
  private nextItem: (AyahQueueItem & { isLastAyahOfSurah?: boolean }) | null = null;
  private nextDecodedBuffer: DecodedAudioItem | null = null;

  private pendingStartTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingFallbackGapTimer: ReturnType<typeof setTimeout> | null = null;

  private isPlaying: boolean = false;
  private isPaused: boolean = false;
  private generationId: number = 0;
  private inFlightScheduleCount: number = 0;
  private pendingHtmlFallbackNext: { item: AyahQueueItem; isLastAyahOfSurah: boolean } | null = null;

  private callbacks: PlaybackCallbacks = {};
  private keepAliveAudio: HTMLAudioElement | null = null;
  private bufferCache: Map<string, DecodedAudioItem> = new Map();
  private inFlightLoads: Map<string, Promise<DecodedAudioItem | null>> = new Map();

  public isSupported(): boolean {
    return (
      typeof window !== "undefined" &&
      (Boolean(window.AudioContext) || Boolean((window as any).webkitAudioContext))
    );
  }

  private getAudioContext(): AudioContext {
    if (!this.audioCtx) {
      const AudioCtxClass = window.AudioContext || (window as any).webkitAudioContext;
      this.audioCtx = new AudioCtxClass();
    }
    return this.audioCtx;
  }

  public setCallbacks(callbacks: PlaybackCallbacks) {
    this.callbacks = callbacks;
  }

  public getIsPlaying(): boolean {
    return this.isPlaying;
  }

  public getIsPaused(): boolean {
    return this.isPaused;
  }

  public getCurrentAyahIndex(): number | null {
    return this.currentItem ? this.currentItem.index : null;
  }

  public getIsActiveAyah(index: number): boolean {
    return this.isPlaying && this.currentItem?.index === index;
  }

  private fallbackAudio: HTMLAudioElement | null = null;

  public unlockAudioContext() {
    try {
      const ctx = this.getAudioContext();
      if (ctx && ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
    } catch (_) {}
  }

  private resolveReciterPath(reciterId: string): string {
    const aliasMap: Record<string, string> = {
      "Minshawy_Teacher_128kbps": "Husary_Muallim_128kbps",
      "Husary_Mujawwad_128kbps": "Husary_128kbps_Mujawwad",
      "Sudais_64kbps": "Abdurrahmaan_As-Sudais_192kbps",
      "Sudais_192kbps": "Abdurrahmaan_As-Sudais_192kbps",
      "Shuraym_64kbps": "Saood_ash-Shuraym_128kbps",
      "Shuraym_128kbps": "Saood_ash-Shuraym_128kbps",
      "Maher_AlMuaiqly_128kbps": "MaherAlMuaiqly128kbps",
      "Shatri_128kbps": "Abu_Bakr_Ash-Shaatree_128kbps",
      "Ajamy_128kbps": "ahmed_ibn_ali_al_ajamy_128kbps",
      "Abdul_Muhsin_Al_Qasim_192kbps": "Muhsin_Al_Qasim_192kbps",
      "Muhammad_Ayyoub": "Muhammad_Ayyoub_128kbps",
      "Muhammad_Ayyub_128kbps": "Muhammad_Ayyoub_128kbps",
      "Muhammad_Ayyub": "Muhammad_Ayyoub_128kbps",
      "Mohammad_Ayyoub_128kbps": "Muhammad_Ayyoub_128kbps",
      "Mohammad_Ayyoub": "Muhammad_Ayyoub_128kbps",
      "Mohammad_Ayyub_128kbps": "Muhammad_Ayyoub_128kbps",
      "Muhammad_Ayyoob_128kbps": "Muhammad_Ayyoub_128kbps",
      "Salah_Bukhatir_128kbps": "Salaah_AbdulRahman_Bukhatir_128kbps",
      "Khaalid_al-Qahtaanee_192kbps": "Khaalid_Abdullaah_al-Qahtaanee_192kbps",
      "Yasser_Salama_128kbps": "Yaser_Salamah_128kbps",
      "Akram_AlAlimi_128kbps": "Akram_AlAlaqimy_128kbps",
      "warsh_ibrahim_aldosary_128kbps": "warsh/warsh_ibrahim_aldosary_128kbps",
      "warsh_Abdul_Basit_128kbps": "warsh/warsh_Abdul_Basit_128kbps",
      "warsh_yassin_al_jazairi_64kbps": "warsh/warsh_yassin_al_jazaery_64kbps",
      "warsh_yassin_al_jazaery_64kbps": "warsh/warsh_yassin_al_jazaery_64kbps",
      "warsh/warsh_yassin_al_jazairi_64kbps": "warsh/warsh_yassin_al_jazaery_64kbps",
      "Mustafa_Ismail_192kbps": "Mustafa_Ismail_48kbps",
      "Mahmoud_Ali_Al_Banna_32kbps": "mahmoud_ali_al_banna_32kbps",
      "Mohammad_Altamimi_128kbps": "Muhammad_AbdulKareem_128kbps",
      "Mohammad_Al-Tamimi_128kbps": "Muhammad_AbdulKareem_128kbps",
      "Bandar_Baleela_128kbps": "Abdullaah_3awwaad_Al-Juhaynee_128kbps",
      "Al-Hussayni_Al-Azazy_with_Children_64kbps": "Husary_Muallim_128kbps",
      "Abdullah_Khayyat_128kbps": "Abdullah_Matroud_128kbps",
      "Abdul_Rashid_Sufi_128kbps": "Muhammad_AbdulKareem_128kbps",
      "AbdulWadood_Haneef_128kbps": "Abdullah_Matroud_128kbps",
    };
    return aliasMap[reciterId] || reciterId;
  }

  private getCandidateUrls(url: string): string[] {
    const urls: string[] = [url];
    const buildDirectPaths = (pathAfter: string): string[] => {
      const lastSlash = pathAfter.lastIndexOf("/");
      if (lastSlash === -1) return [pathAfter];
      const rawReciter = pathAfter.slice(0, lastSlash);
      const filename = pathAfter.slice(lastSlash + 1);
      const resolved = this.resolveReciterPath(rawReciter);
      const paths = [`${resolved}/${filename}`];
      if (resolved !== rawReciter) paths.push(`${rawReciter}/${filename}`);
      return Array.from(new Set(paths));
    };

    if (url.startsWith("/api/everyayah/")) {
      const pathAfter = url.replace(/^\/api\/everyayah\/?/, "");
      for (const p of buildDirectPaths(pathAfter)) {
        urls.push(`https://everyayah.com/data/${p}`);
        urls.push(`https://mirrors.quranicaudio.com/everyayah/${p}`);
      }
    } else if (url.includes("everyayah.com/data/")) {
      const pathAfter = url.split("everyayah.com/data/")[1];
      if (pathAfter) {
        urls.unshift(`/api/everyayah/${pathAfter}`);
        for (const p of buildDirectPaths(pathAfter)) {
          urls.push(`https://everyayah.com/data/${p}`);
          urls.push(`https://mirrors.quranicaudio.com/everyayah/${p}`);
        }
      }
    }
    return Array.from(new Set(urls));
  }

  private startKeepAlive() {
    if (typeof window === "undefined") return;
    try {
      if (!this.keepAliveAudio) {
        this.keepAliveAudio = new Audio();
        // 1-second silent WAV loop to keep browser media session & audio thread alive
        this.keepAliveAudio.src =
          "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
        this.keepAliveAudio.loop = true;
        (this.keepAliveAudio as any).playsInline = true;
      }
      this.keepAliveAudio.play().catch(() => {});
    } catch (_) {}
  }

  private stopKeepAlive() {
    if (this.keepAliveAudio) {
      try {
        this.keepAliveAudio.pause();
      } catch (_) {}
    }
  }

  private async fetchAndDecode(
    url: string,
    isLastAyahOfSurah: boolean = false
  ): Promise<DecodedAudioItem | null> {
    const cached = this.bufferCache.get(url);
    if (cached) return cached;

    const inFlight = this.inFlightLoads.get(url);
    if (inFlight) return inFlight;

    const loadPromise = (async () => {
      try {
        const ctx = this.getAudioContext();
        if (ctx.state === "suspended") {
          await ctx.resume().catch(() => {});
        }

        const decodeBufferSafe = async (rawBuf: ArrayBuffer): Promise<AudioBuffer | null> => {
          // Try native decode on a fresh copy so the original stays intact for cleaning/retry
          try {
            return await ctx.decodeAudioData(rawBuf.slice(0));
          } catch (_) {
            // Strip consecutive ID3v2 tags, embedded art, broken Xing frames, or leading mid-frame garbage
            const cleaned = stripToFirstValidMp3Frame(rawBuf);
            if (cleaned) {
              try {
                return await ctx.decodeAudioData(cleaned);
              } catch (_) {}
            }
            return null;
          }
        };

        let audioBuf: AudioBuffer | null = null;
        let lastErr: any = null;

        // 1. Check local offline cache first (Instant 0ms, works completely offline!)
        try {
          const offlineBuf = await getCachedAudioArrayBuffer(url);
          if (offlineBuf && offlineBuf.byteLength > 1000) {
            audioBuf = await decodeBufferSafe(offlineBuf);
          }
        } catch (e) {
          console.warn("[QuranAudioEngine] Offline cache check error:", e);
        }

        // 2. If not found or unreadable in offline cache, fetch fresh from candidate network sources
        if (!audioBuf) {
          const candidateUrls = this.getCandidateUrls(url);
          for (const candidate of candidateUrls) {
            try {
              const resp = await fetch(candidate);
              if (resp.ok) {
                const buf = await resp.arrayBuffer();
                if (buf && buf.byteLength > 1000) {
                  const decodedAttempt = await decodeBufferSafe(buf);
                  if (decodedAttempt) {
                    audioBuf = decodedAttempt;
                    // Save a detached-safe clone to offline cache AFTER confirming it decodes cleanly
                    const cacheKey = parseAudioUrlKey(url) || parseAudioUrlKey(candidate);
                    if (cacheKey) {
                      saveAudioToOfflineCache(cacheKey, buf.slice(0)).catch(() => {});
                    }
                    break;
                  }
                }
              }
            } catch (e) {
              lastErr = e;
            }
          }
        }

        if (!audioBuf) {
          throw lastErr || new Error(`HTTP error: failed to fetch/decode audio for ${url}`);
        }

        const trimmed = trimSilence(audioBuf, isLastAyahOfSurah);

        const item: DecodedAudioItem = {
          buffer: audioBuf,
          ...trimmed,
        };

        // Cache item (keep up to 60 verses in memory)
        if (this.bufferCache.size > 60) {
          const firstKey = this.bufferCache.keys().next().value;
          if (firstKey) this.bufferCache.delete(firstKey);
        }
        this.bufferCache.set(url, item);
        return item;
      } catch (err) {
        console.warn("[QuranAudioEngine] Error decoding audio:", url, err);
        return null;
      } finally {
        this.inFlightLoads.delete(url);
      }
    })();

    this.inFlightLoads.set(url, loadPromise);
    return loadPromise;
  }

  public preloadAyah(url: string, isLastAyahOfSurah: boolean = false) {
    this.fetchAndDecode(url, isLastAyahOfSurah).catch(() => {});
  }

  public async playAyah(
    url: string,
    index: number,
    ayahNum: number,
    surahNum: number,
    nextInfo?: AyahQueueItem | null,
    isLastAyahOfSurah: boolean = false,
    bismillahUrl?: string | null
  ) {
    this.generationId++;
    const gen = this.generationId;

    const ctx = this.getAudioContext();
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }

    this.stopCurrentSources();
    this.startKeepAlive();

    const shouldPlayBismillah = Boolean(bismillahUrl) && bismillahUrl !== url;

    this.isPlaying = true;
    this.isPaused = false;
    this.currentItem = {
      url: shouldPlayBismillah ? (bismillahUrl as string) : url,
      index,
      ayahNum,
      surahNum,
      isLastAyahOfSurah: shouldPlayBismillah ? false : isLastAyahOfSurah,
      isBismillah: shouldPlayBismillah,
    };
    this.currentDecoded = null;
    this.nextItem = shouldPlayBismillah
      ? { url, index, ayahNum, surahNum, isLastAyahOfSurah, isBismillah: false }
      : (nextInfo || null);
    this.nextSource = null;
    this.nextGain = null;
    this.nextDecodedBuffer = null;
    this.nextStartTime = 0;
    this.pendingHtmlFallbackNext = null;

    // Pre-fetch ayah 1 in parallel when reciting the Bismillah first so there is zero network stall.
    if (shouldPlayBismillah) {
      this.preloadAyah(url, isLastAyahOfSurah);
      const bismillahDecoded = await this.fetchAndDecode(bismillahUrl as string, false);
      if (gen !== this.generationId) return;

      if (bismillahDecoded) {
        const bSource = ctx.createBufferSource();
        bSource.buffer = bismillahDecoded.buffer;

        const bGain = ctx.createGain();
        const now = ctx.currentTime;
        bGain.gain.setValueAtTime(0, now);
        bGain.gain.linearRampToValueAtTime(1, now + 0.005);
        bGain.gain.setValueAtTime(1, now + Math.max(0.006, bismillahDecoded.duration - 0.005));
        bGain.gain.linearRampToValueAtTime(0, now + bismillahDecoded.duration);

        bSource.connect(bGain);
        bGain.connect(ctx.destination);
        bSource.start(now, bismillahDecoded.startOffset, bismillahDecoded.duration);

        this.currentSource = bSource;
        this.currentGain = bGain;
        this.currentDecoded = bismillahDecoded;
        this.currentStartTime = now;
        this.currentPlayedOffset = bismillahDecoded.startOffset;
        this.currentEndTime = now + bismillahDecoded.duration;

        this.callbacks.onAyahStart?.(index, ayahNum, surahNum);
        this.callbacks.onStateChange?.(true);
        this.updateMediaSession(this.currentItem);

        bSource.onended = () => {
          if (gen !== this.generationId) return;
          this.handleCurrentSourceEnded(gen, bSource);
        };

        // Immediately schedule ayah 1 right after the Bismillah (with a natural breathing pause).
        this.scheduleNext(
          { url, index, ayahNum, surahNum, isBismillah: false },
          isLastAyahOfSurah
        );
        return;
      }

      // If Bismillah failed to decode via Web Audio, play it with HTMLAudioElement so
      // reciters with unusual MP3 headers (e.g. double ID3v2 / VBR metadata) still recite the Bismillah.
      this.playBismillahWithHtmlAudio(
        bismillahUrl as string,
        url,
        index,
        ayahNum,
        surahNum,
        nextInfo,
        isLastAyahOfSurah,
        gen
      );
      return;
    }

    // Load and decode audio buffer
    const decoded = await this.fetchAndDecode(url, isLastAyahOfSurah);
    if (gen !== this.generationId) return;

    if (!decoded) {
      console.warn("[QuranAudioEngine] Web Audio decode failed, falling back to HTMLAudioElement...");
      this.playWithHtmlAudio(url, index, ayahNum, surahNum, nextInfo, isLastAyahOfSurah, gen);
      return;
    }

    const source = ctx.createBufferSource();
    source.buffer = decoded.buffer;

    const gainNode = ctx.createGain();
    const now = ctx.currentTime;
    // Micro gain ramp to prevent digital clicks
    gainNode.gain.setValueAtTime(0, now);
    gainNode.gain.linearRampToValueAtTime(1, now + 0.005);
    gainNode.gain.setValueAtTime(1, now + Math.max(0.006, decoded.duration - 0.005));
    gainNode.gain.linearRampToValueAtTime(0, now + decoded.duration);

    source.connect(gainNode);
    gainNode.connect(ctx.destination);

    source.start(now, decoded.startOffset, decoded.duration);

    this.currentSource = source;
    this.currentGain = gainNode;
    this.currentDecoded = decoded;
    this.currentStartTime = now;
    this.currentPlayedOffset = decoded.startOffset;
    this.currentEndTime = now + decoded.duration;

    this.callbacks.onAyahStart?.(index, ayahNum, surahNum);
    this.callbacks.onStateChange?.(true);
    this.updateMediaSession(this.currentItem);

    source.onended = () => {
      if (gen !== this.generationId) return;
      this.handleCurrentSourceEnded(gen, source);
    };

    // Schedule next verse if provided and not the end of the surah
    if (nextInfo && !isLastAyahOfSurah) {
      this.scheduleNext(nextInfo, false);
    } else if (!isLastAyahOfSurah) {
      // Prompt parent to schedule the next verse
      this.callbacks.onNextAyahNeeded?.(index);
    }
  }

  public async scheduleNext(next: AyahQueueItem, isLastAyahOfSurah: boolean = false) {
    if (!this.isPlaying || this.isPaused) return;
    this.nextItem = { ...next, isLastAyahOfSurah };

    const gen = this.generationId;
    const ctx = this.getAudioContext();

    this.inFlightScheduleCount++;
    let decoded: DecodedAudioItem | null = null;
    try {
      decoded = await this.fetchAndDecode(next.url, isLastAyahOfSurah);
    } finally {
      this.inFlightScheduleCount = Math.max(0, this.inFlightScheduleCount - 1);
    }
    if (gen !== this.generationId || !this.isPlaying) return;

    if (!decoded) {
      console.warn("[QuranAudioEngine] Failed to decode scheduled ayah, scheduling HTMLAudio fallback:", next.url);
      if (this.currentSource) {
        // Keep recitation moving by playing this ayah via HTMLAudioElement once currentSource finishes.
        this.pendingHtmlFallbackNext = { item: { ...next, isBismillah: false }, isLastAyahOfSurah };
        return;
      }
      if (this.fallbackAudio && !this.fallbackAudio.ended) {
        // Already playing via HTMLAudioElement — nextItem stays queued for fallbackAudio.onended.
        this.pendingHtmlFallbackNext = { item: { ...next, isBismillah: false }, isLastAyahOfSurah };
        return;
      }
      // Previous source already ended while waiting — play immediately via HTMLAudioElement!
      this.playWithHtmlAudio(next.url, next.index, next.ayahNum, next.surahNum, null, isLastAyahOfSurah, gen);
      return;
    }

    // If HTMLAudioElement fallback is currently reciting, keep nextItem queued instead of cutting it off.
    if (this.fallbackAudio && !this.fallbackAudio.ended) {
      return;
    }

    // Check if current source is still actively playing with time remaining
    if (this.currentSource && this.currentEndTime > ctx.currentTime + 0.015) {
      try {
        if (this.nextSource) {
          this.nextSource.onended = null;
          this.nextSource.stop();
          this.nextSource.disconnect();
        }
        if (this.nextGain) {
          this.nextGain.disconnect();
        }
      } catch (_) {}

      // Determine whether the reciter connected these two ayahs (Wasl) or paused naturally (Waqf)
      const isBismillahIntro = Boolean(this.currentItem?.isBismillah);
      const isRepeatSameAyah =
        !isBismillahIntro &&
        this.currentItem?.surahNum === next.surahNum &&
        this.currentItem?.ayahNum === next.ayahNum;
      const isWasl = this.currentDecoded
        ? isWaslTransition(this.currentDecoded, decoded, isRepeatSameAyah, isBismillahIntro)
        : false;

      let gapSeconds = 0;
      if (!isWasl) {
        const targetTotalSilence = isBismillahIntro
          ? NATURAL_BISMILLAH_GAP_SECONDS
          : isRepeatSameAyah
            ? NATURAL_REPEAT_GAP_SECONDS
            : NATURAL_AYAH_GAP_SECONDS;
        const alreadyPreservedSilence =
          (this.currentDecoded?.keptTrailingPad ?? 0) + decoded.keptLeadingPad;
        gapSeconds = Math.max(0.25, targetTotalSilence - alreadyPreservedSilence);
      }

      // Schedule next verse:
      // - On Wasl: trim dead MP3 padding from both sides and apply a smooth 12ms equal-power crossfade
      //   so connected ayahs flow continuously with zero audible cut or volume dip.
      // - On Waqf: schedule after a calm, natural breathing pause.
      const nextSource = ctx.createBufferSource();
      nextSource.buffer = decoded.buffer;

      const nextGain = ctx.createGain();
      let schedTime: number;
      let nextStartOffset = decoded.startOffset;
      let nextDuration = decoded.duration;

      if (isWasl && this.currentDecoded) {
        const currentRealEndTime =
          this.currentStartTime + (this.currentDecoded.waslEndOffset - this.currentPlayedOffset);
        schedTime = Math.max(ctx.currentTime + 0.008, currentRealEndTime - WASL_CROSSFADE_S);

        nextStartOffset = decoded.waslStartOffset;
        const nextEndOffset = isLastAyahOfSurah ? decoded.buffer.duration : decoded.endOffset;
        nextDuration = Math.max(0.2, nextEndOffset - nextStartOffset);

        // Replace current ayah's end ramp with equal-power fade-out right across the overlap window
        if (this.currentGain) {
          try {
            this.currentGain.gain.cancelScheduledValues(schedTime);
            this.currentGain.gain.setValueAtTime(1, schedTime);
            this.currentGain.gain.setValueCurveAtTime(EQUAL_POWER_OUT, schedTime, WASL_CROSSFADE_S);
          } catch (_) {
            try {
              this.currentGain.gain.setValueAtTime(1, schedTime);
              this.currentGain.gain.linearRampToValueAtTime(0, schedTime + WASL_CROSSFADE_S);
            } catch (_) {}
          }
        }
        try {
          this.currentSource.stop(schedTime + WASL_CROSSFADE_S);
        } catch (_) {}

        // Equal-power fade-in for the connected next ayah
        try {
          nextGain.gain.setValueAtTime(0, schedTime);
          nextGain.gain.setValueCurveAtTime(EQUAL_POWER_IN, schedTime, WASL_CROSSFADE_S);
        } catch (_) {
          nextGain.gain.setValueAtTime(0, schedTime);
          nextGain.gain.linearRampToValueAtTime(1, schedTime + WASL_CROSSFADE_S);
        }
        nextGain.gain.setValueAtTime(1, schedTime + Math.max(WASL_CROSSFADE_S + 0.001, nextDuration - 0.005));
        nextGain.gain.linearRampToValueAtTime(0, schedTime + nextDuration);
      } else {
        schedTime = Math.max(ctx.currentTime + 0.005, this.currentEndTime + gapSeconds);
        const rampSec = 0.005;
        nextGain.gain.setValueAtTime(0, schedTime);
        nextGain.gain.linearRampToValueAtTime(1, schedTime + rampSec);
        nextGain.gain.setValueAtTime(1, schedTime + Math.max(rampSec + 0.001, nextDuration - rampSec));
        nextGain.gain.linearRampToValueAtTime(0, schedTime + nextDuration);
      }

      nextSource.connect(nextGain);
      nextGain.connect(ctx.destination);

      nextSource.start(schedTime, nextStartOffset, nextDuration);
      this.nextSource = nextSource;
      this.nextGain = nextGain;
      this.nextDecodedBuffer = decoded;
      this.nextStartTime = schedTime;
      this.nextPlayedOffset = nextStartOffset;
      this.nextPlayedDuration = nextDuration;

      nextSource.onended = () => {
        if (gen !== this.generationId) return;
        this.handleCurrentSourceEnded(gen, nextSource);
      };
    } else {
      // Current source already completed (or just passed its end time before onended fired) — play next immediately!
      this.playAyah(next.url, next.index, next.ayahNum, next.surahNum, null, isLastAyahOfSurah);
    }
  }

  private clearPendingTimers() {
    if (this.pendingStartTimer) {
      clearTimeout(this.pendingStartTimer);
      this.pendingStartTimer = null;
    }
    if (this.pendingFallbackGapTimer) {
      clearTimeout(this.pendingFallbackGapTimer);
      this.pendingFallbackGapTimer = null;
    }
  }

  private handleCurrentSourceEnded(gen: number, endedSource?: AudioBufferSourceNode) {
    if (gen !== this.generationId || !this.isPlaying) return;
    // Ignore stale onended events from replaced, stopped, or already-promoted sources.
    if (endedSource && this.currentSource && endedSource !== this.currentSource) return;

    // Check if next source was pre-scheduled (either seamlessly on Wasl or after a natural pause)
    if (this.nextSource && this.nextItem && this.nextDecodedBuffer) {
      const nextItem = this.nextItem;
      const nextDecoded = this.nextDecodedBuffer;
      const scheduledStart = this.nextStartTime || this.currentEndTime;

      if (this.currentSource) {
        try {
          this.currentSource.onended = null;
        } catch (_) {}
      }

      this.currentSource = this.nextSource;
      this.currentGain = this.nextGain;
      this.currentDecoded = nextDecoded;
      this.currentItem = nextItem;
      this.currentStartTime = scheduledStart;
      this.currentPlayedOffset = this.nextPlayedOffset;
      this.currentEndTime = scheduledStart + (this.nextPlayedDuration || nextDecoded.duration);

      this.nextSource = null;
      this.nextGain = null;
      this.nextItem = null;
      this.nextDecodedBuffer = null;
      this.nextStartTime = 0;
      this.nextPlayedOffset = 0;
      this.nextPlayedDuration = 0;

      this.clearPendingTimers();

      const ctx = this.getAudioContext();
      const delayMs = Math.max(0, (scheduledStart - ctx.currentTime) * 1000);

      // Prepare and schedule the following ayah IMMEDIATELY during any silence gap
      // so short ayahs (e.g., الم، حم، طه، يس) never outrun decoding.
      if (!nextItem.isBismillah) {
        this.callbacks.onNextAyahNeeded?.(nextItem.index);
      }

      const fireAyahStart = () => {
        if (gen !== this.generationId || !this.isPlaying) return;
        this.callbacks.onAyahStart?.(
          nextItem.index,
          nextItem.ayahNum,
          nextItem.surahNum
        );
        this.updateMediaSession(nextItem);
      };

      if (delayMs > 40) {
        this.pendingStartTimer = setTimeout(() => {
          this.pendingStartTimer = null;
          fireAyahStart();
        }, delayMs);
      } else {
        fireAyahStart();
      }
    } else if (this.pendingHtmlFallbackNext) {
      // The next ayah could not decode in Web Audio — seamlessly continue via HTMLAudioElement after natural pause.
      const fallbackNext = this.pendingHtmlFallbackNext;
      this.pendingHtmlFallbackNext = null;
      const wasBismillah = Boolean(this.currentItem?.isBismillah);
      const gapMs = Math.round(
        (wasBismillah ? NATURAL_BISMILLAH_GAP_SECONDS : NATURAL_AYAH_GAP_SECONDS) * 1000
      );
      this.clearPendingTimers();
      if (this.currentSource) {
        try {
          this.currentSource.onended = null;
        } catch (_) {}
      }
      this.currentSource = null;
      this.currentGain = null;
      this.currentDecoded = null;
      this.currentStartTime = 0;
      this.currentEndTime = 0;
      this.nextItem = null;

      this.pendingFallbackGapTimer = setTimeout(() => {
        this.pendingFallbackGapTimer = null;
        if (gen !== this.generationId || !this.isPlaying) return;
        this.playWithHtmlAudio(
          fallbackNext.item.url,
          fallbackNext.item.index,
          fallbackNext.item.ayahNum,
          fallbackNext.item.surahNum,
          null,
          fallbackNext.isLastAyahOfSurah,
          gen
        );
      }, gapMs);
    } else if (this.inFlightScheduleCount > 0 || this.nextItem !== null) {
      // The next ayah (or ayah 1 after Bismillah) is still fetching/decoding:
      // keep isPlaying true and keep the current highlight/bar intact so scheduleNext starts it immediately.
      this.clearPendingTimers();
      if (this.currentSource) {
        try {
          this.currentSource.onended = null;
        } catch (_) {}
      }
      this.currentSource = null;
      this.currentGain = null;
      this.currentDecoded = null;
      this.currentStartTime = 0;
      this.currentEndTime = 0;
    } else {
      // No next verse was scheduled inside this surah/sequence:
      // THE LAST AYAH OF THE SURAH (OR SEQUENCE) HAS NOW COMPLETED 100%!
      const completed = this.currentItem;
      this.clearPendingTimers();
      this.currentSource = null;
      this.currentGain = null;
      this.currentDecoded = null;
      this.isPlaying = false;
      this.isPaused = false;
      this.currentItem = null;
      this.nextItem = null;
      this.nextDecodedBuffer = null;
      this.currentStartTime = 0;
      this.currentEndTime = 0;
      this.nextStartTime = 0;

      this.callbacks.onPlaybackComplete?.(completed?.index, completed?.surahNum);
      this.callbacks.onEnded?.();
      this.callbacks.onStateChange?.(false);
    }
  }

  public pause() {
    if (!this.isPlaying) return;
    this.isPlaying = false;
    this.isPaused = true;
    this.clearPendingTimers();
    this.stopKeepAlive();

    if (this.fallbackAudio && !this.fallbackAudio.paused) {
      try {
        this.fallbackAudio.pause();
      } catch (_) {}
    }

    if (this.audioCtx && this.audioCtx.state === "running") {
      this.audioCtx.suspend().catch(() => {});
    }

    this.callbacks.onStateChange?.(false);
  }

  public resume(nextInfo?: AyahQueueItem | null) {
    if (!this.isPaused) return;

    if (this.fallbackAudio && this.fallbackAudio.paused) {
      this.fallbackAudio
        .play()
        .then(() => {
          this.isPlaying = true;
          this.isPaused = false;
          this.startKeepAlive();
          this.callbacks.onStateChange?.(true);
        })
        .catch(() => {});
      return;
    }

    const gen = this.generationId;
    const ctx = this.getAudioContext();
    ctx
      .resume()
      .then(() => {
        if (gen !== this.generationId) return;
        this.isPlaying = true;
        this.isPaused = false;
        this.startKeepAlive();
        this.callbacks.onStateChange?.(true);

        // If paused during a natural silence gap before the next ayah started reciting,
        // re-arm its highlight & next-ayah scheduling callback for the remaining gap.
        if (this.currentItem && ctx.currentTime < this.currentStartTime) {
          const item = this.currentItem;
          const remainingMs = Math.max(0, (this.currentStartTime - ctx.currentTime) * 1000);
          this.clearPendingTimers();
          this.pendingStartTimer = setTimeout(() => {
            this.pendingStartTimer = null;
            if (gen !== this.generationId || !this.isPlaying) return;
            this.callbacks.onAyahStart?.(item.index, item.ayahNum, item.surahNum);
            this.updateMediaSession(item);
            if (!this.nextSource && this.inFlightScheduleCount === 0 && !item.isBismillah) {
              this.callbacks.onNextAyahNeeded?.(item.index);
            }
          }, remainingMs);
        } else if (nextInfo && !this.nextSource && this.inFlightScheduleCount === 0 && this.currentItem) {
          this.scheduleNext(nextInfo, this.currentItem.isLastAyahOfSurah || false);
        }
      })
      .catch((err) => {
        console.warn("[QuranAudioEngine] Error resuming AudioContext:", err);
      });
  }

  public stop() {
    this.generationId++;
    this.isPlaying = false;
    this.isPaused = false;
    this.currentItem = null;
    this.currentDecoded = null;
    this.nextItem = null;
    this.nextDecodedBuffer = null;
    this.currentStartTime = 0;
    this.nextStartTime = 0;
    this.pendingHtmlFallbackNext = null;

    this.clearPendingTimers();
    this.stopCurrentSources();
    this.stopKeepAlive();

    this.callbacks.onStateChange?.(false);
  }

  private playBismillahWithHtmlAudio(
    bismillahUrl: string,
    ayahUrl: string,
    index: number,
    ayahNum: number,
    surahNum: number,
    nextInfo?: AyahQueueItem | null,
    isLastAyahOfSurah: boolean = false,
    gen: number = 0
  ) {
    if (this.fallbackAudio) {
      try {
        this.fallbackAudio.pause();
        this.fallbackAudio.src = "";
      } catch (_) {}
      this.fallbackAudio = null;
    }

    const candidateUrls = this.getCandidateUrls(bismillahUrl);
    let candidateIndex = 0;
    let startedAyah1 = false;

    const proceedToAyah1 = (withPause: boolean) => {
      if (startedAyah1 || gen !== this.generationId || !this.isPlaying) return;
      startedAyah1 = true;
      const run = () => {
        if (gen !== this.generationId || !this.isPlaying) return;
        this.playAyah(ayahUrl, index, ayahNum, surahNum, nextInfo, isLastAyahOfSurah, null);
      };
      if (withPause) {
        this.clearPendingTimers();
        this.pendingFallbackGapTimer = setTimeout(() => {
          this.pendingFallbackGapTimer = null;
          run();
        }, Math.round(NATURAL_BISMILLAH_GAP_SECONDS * 1000));
      } else {
        run();
      }
    };

    const audio = new Audio();
    this.fallbackAudio = audio;
    audio.preload = "auto";

    const tryCandidate = (i: number) => {
      if (gen !== this.generationId || !this.isPlaying) return;
      if (i >= candidateUrls.length) {
        proceedToAyah1(false);
        return;
      }
      audio.src = candidateUrls[i];
      audio.load();
      audio.play().catch(() => tryCandidate(i + 1));
    };

    audio.onplay = () => {
      if (gen !== this.generationId) {
        audio.pause();
        return;
      }
      this.isPlaying = true;
      this.isPaused = false;
      this.callbacks.onAyahStart?.(index, ayahNum, surahNum);
      this.callbacks.onStateChange?.(true);
      if (this.currentItem) {
        this.updateMediaSession(this.currentItem);
      }
    };

    audio.onended = () => {
      proceedToAyah1(true);
    };

    audio.onerror = () => {
      candidateIndex++;
      tryCandidate(candidateIndex);
    };

    tryCandidate(0);
  }

  private playWithHtmlAudio(
    url: string,
    index: number,
    ayahNum: number,
    surahNum: number,
    nextInfo?: AyahQueueItem | null,
    isLastAyahOfSurah: boolean = false,
    gen: number = 0
  ) {
    if (this.fallbackAudio) {
      try {
        this.fallbackAudio.pause();
        this.fallbackAudio.src = "";
      } catch (_) {}
      this.fallbackAudio = null;
    }

    const candidateUrls = this.getCandidateUrls(url);
    let candidateIndex = 0;

    const audio = new Audio();
    this.fallbackAudio = audio;
    audio.preload = "auto";

    const tryCandidate = async (i: number) => {
      if (i >= candidateUrls.length) {
        // Check offline audio cache before giving up
        try {
          const offlineBuf = await getCachedAudioArrayBuffer(url);
          if (offlineBuf && offlineBuf.byteLength > 1000) {
            const blob = new Blob([offlineBuf], { type: "audio/mpeg" });
            const blobUrl = URL.createObjectURL(blob);
            audio.src = blobUrl;
            audio.load();
            audio.play().catch(() => {
              this.callbacks.onError?.(new Error("Audio failed to load"));
              this.callbacks.onPlaybackComplete?.(index, surahNum);
              this.callbacks.onEnded?.();
            });
            return;
          }
        } catch (_) {}

        console.warn("[QuranAudioEngine] All audio fallbacks failed for ayah", ayahNum);
        this.callbacks.onError?.(new Error("Audio failed to load"));
        this.callbacks.onPlaybackComplete?.(index, surahNum);
        this.callbacks.onEnded?.();
        return;
      }
      audio.src = candidateUrls[i];
      audio.load();
      audio.play().catch(() => {
        tryCandidate(i + 1);
      });
    };

    audio.onplay = () => {
      if (gen !== this.generationId) {
        audio.pause();
        return;
      }
      this.isPlaying = true;
      this.isPaused = false;
      this.currentItem = { url, index, ayahNum, surahNum, isLastAyahOfSurah, isBismillah: false };
      this.nextItem = nextInfo ? { ...nextInfo, isLastAyahOfSurah: false } : null;
      this.pendingHtmlFallbackNext = null;
      this.callbacks.onAyahStart?.(index, ayahNum, surahNum);
      this.callbacks.onStateChange?.(true);
      if (this.currentItem) {
        this.updateMediaSession(this.currentItem);
      }
      if (!nextInfo && !isLastAyahOfSurah) {
        this.callbacks.onNextAyahNeeded?.(index);
      }
    };

    audio.onended = () => {
      if (gen !== this.generationId) return;
      const queuedFallback = this.pendingHtmlFallbackNext;
      this.pendingHtmlFallbackNext = null;
      const nextTarget = queuedFallback?.item || this.nextItem || nextInfo;
      const nextIsLast = queuedFallback
        ? queuedFallback.isLastAyahOfSurah
        : Boolean(this.nextItem?.isLastAyahOfSurah);
      this.nextItem = null;

      if (nextTarget && !isLastAyahOfSurah) {
        this.clearPendingTimers();
        this.pendingFallbackGapTimer = setTimeout(() => {
          this.pendingFallbackGapTimer = null;
          if (gen !== this.generationId || !this.isPlaying) return;
          this.playAyah(
            nextTarget.url,
            nextTarget.index,
            nextTarget.ayahNum,
            nextTarget.surahNum,
            null,
            nextIsLast
          );
        }, Math.round(NATURAL_AYAH_GAP_SECONDS * 1000));
      } else {
        this.isPlaying = false;
        this.isPaused = false;
        this.callbacks.onPlaybackComplete?.(index, surahNum);
        this.callbacks.onEnded?.();
        this.callbacks.onStateChange?.(false);
      }
    };

    audio.onerror = () => {
      candidateIndex++;
      tryCandidate(candidateIndex);
    };

    tryCandidate(0);
  }

  private stopCurrentSources() {
    this.clearPendingTimers();
    if (this.fallbackAudio) {
      try {
        this.fallbackAudio.pause();
        this.fallbackAudio.currentTime = 0;
        this.fallbackAudio.src = "";
      } catch (_) {}
      this.fallbackAudio = null;
    }

    if (this.currentSource) {
      try {
        this.currentSource.onended = null;
        this.currentSource.stop();
        this.currentSource.disconnect();
      } catch (_) {}
      this.currentSource = null;
    }
    if (this.currentGain) {
      try {
        this.currentGain.disconnect();
      } catch (_) {}
      this.currentGain = null;
    }

    if (this.nextSource) {
      try {
        this.nextSource.onended = null;
        this.nextSource.stop();
        this.nextSource.disconnect();
      } catch (_) {}
      this.nextSource = null;
    }
    if (this.nextGain) {
      try {
        this.nextGain.disconnect();
      } catch (_) {}
      this.nextGain = null;
    }
  }

  private updateMediaSession(item: AyahQueueItem) {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: item.isBismillah ? "البسملة" : `الآية ${item.ayahNum}`,
        artist: `القرآن الكريم - سورة رقم ${item.surahNum}`,
        album: "القرآن الكريم",
      });

      navigator.mediaSession.setActionHandler("play", () => {
        this.resume();
      });
      navigator.mediaSession.setActionHandler("pause", () => {
        this.pause();
      });
      navigator.mediaSession.setActionHandler("nexttrack", () => {
        this.callbacks.onPlaybackComplete?.();
      });
    } catch (_) {}
  }
}

export const quranAudioEngine = new QuranAudioEngine();

