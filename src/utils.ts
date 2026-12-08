export interface ParsedUrl {
  type: 'video' | 'channel' | 'playlist' | 'shorts' | 'unknown';
  videoId?: string;
  channelId?: string;
  playlistId?: string;
  /** Modern @handle, e.g. "@mkbhd" */
  handle?: string;
  /** Legacy username from /user/NAME URLs */
  username?: string;
  /** Legacy custom URL name from /c/NAME URLs */
  customName?: string;
  timestamp?: number;
}

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
const PLAYLIST_ID_RE = /^(?:PL|UU|LL|FL|RD|OL|UL|PU)[A-Za-z0-9_-]{8,}$/;
const HANDLE_RE = /^@[\p{L}\p{N}_.\-·]{1,100}$/u;

const YOUTUBE_HOSTS = new Set(['youtube.com', 'youtube-nocookie.com']);
const SHORT_HOST = 'youtu.be';
const HOST_PREFIX_RE = /^(?:www|m|music)\./;
const SCHEMELESS_RE = /^(?:(?:www|m|music)\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)(?:[/?#]|$)/i;

export function isValidVideoId(id: string | undefined | null): id is string {
  return !!id && VIDEO_ID_RE.test(id);
}

const validVideoId = (id: string | undefined | null) => (isValidVideoId(id) ? id : undefined);

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseYouTubeUrl(input: string): ParsedUrl {
  let trimmed = input.trim();

  // Bare identifiers
  if (VIDEO_ID_RE.test(trimmed)) return { type: 'video', videoId: trimmed };
  if (CHANNEL_ID_RE.test(trimmed)) return { type: 'channel', channelId: trimmed };
  if (HANDLE_RE.test(trimmed)) return { type: 'channel', handle: trimmed };
  if (PLAYLIST_ID_RE.test(trimmed)) return { type: 'playlist', playlistId: trimmed };

  // youtube.com/watch?v=... without a scheme
  if (SCHEMELESS_RE.test(trimmed)) trimmed = `https://${trimmed}`;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { type: 'unknown' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { type: 'unknown' };

  const hostname = url.hostname.toLowerCase().replace(HOST_PREFIX_RE, '');
  const segments = url.pathname.split('/').filter(Boolean);
  const params = url.searchParams;
  const list = params.get('list') || undefined;
  const hashT = new URLSearchParams(url.hash.replace(/^#/, '')).get('t');
  const timestamp = parseTimestamp(params.get('t') ?? params.get('start') ?? hashT);

  if (hostname === SHORT_HOST) {
    const videoId = validVideoId(segments[0]);
    if (!videoId && list) return { type: 'playlist', playlistId: list };
    return { type: videoId ? 'video' : 'unknown', videoId, playlistId: list, timestamp };
  }

  if (!YOUTUBE_HOSTS.has(hostname)) return { type: 'unknown' };

  const [first, second] = segments;

  if (first === 'watch') {
    const videoId = validVideoId(params.get('v'));
    if (!videoId && list) return { type: 'playlist', playlistId: list };
    return { type: videoId ? 'video' : 'unknown', videoId, playlistId: list, timestamp };
  }

  if (first === 'shorts') {
    const videoId = validVideoId(second);
    return { type: videoId ? 'shorts' : 'unknown', videoId };
  }

  if (first === 'embed' && second === 'videoseries' && list) {
    return { type: 'playlist', playlistId: list };
  }

  if (first === 'live' || first === 'embed' || first === 'v' || first === 'e') {
    const videoId = validVideoId(second);
    return { type: videoId ? 'video' : 'unknown', videoId, playlistId: list, timestamp };
  }

  if (first === 'playlist') {
    return list ? { type: 'playlist', playlistId: list } : { type: 'unknown' };
  }

  if (first === 'channel' && second) {
    return { type: 'channel', channelId: second };
  }

  if (first?.startsWith('@')) {
    return { type: 'channel', handle: safeDecode(first) };
  }

  if (first === 'user' && second) {
    return { type: 'channel', username: safeDecode(second) };
  }

  if (first === 'c' && second) {
    return { type: 'channel', customName: safeDecode(second) };
  }

  return { type: 'unknown' };
}

/**
 * Parses YouTube timestamps: "90", "90s", "1m30s", "1m30", "1h2m3s", "1:02:03".
 * Returns undefined for anything else.
 */
export function parseTimestamp(t: string | null | undefined): number | undefined {
  if (!t) return undefined;
  const value = t.trim().toLowerCase();

  if (/^\d+s?$/.test(value)) return parseInt(value, 10);

  const colon = value.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/);
  if (colon) {
    const [, h, m, s] = colon;
    if (Number(s) >= 60 || (h !== undefined && Number(m) >= 60)) return undefined;
    return Number(h || 0) * 3600 + Number(m) * 60 + Number(s);
  }

  const units = value.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  if (units && (units[1] || units[2] || units[3])) {
    return Number(units[1] || 0) * 3600 + Number(units[2] || 0) * 60 + Number(units[3] || 0);
  }

  return undefined;
}

/** Returns a validated 11-character video ID, or undefined. */
export function extractVideoId(input: string): string | undefined {
  return validVideoId(parseYouTubeUrl(input).videoId);
}

// ── Chapters ──────────────────────────────────────────────────────────

export interface Chapter {
  title: string;
  startSeconds: number;
  timestamp: string;
}

const MAX_CHAPTER_LINE = 300;
// Bounded, non-overlapping patterns: no catastrophic backtracking.
const LEADING_TS_RE = /^[[(]?(\d{1,2}(?::\d{2}){1,2})[\])]?(?!\d)/;
const TRAILING_TS_RE = /[[(]?(\d{1,2}(?::\d{2}){1,2})[\])]?$/;
const SEPARATORS = new Set([' ', '\t', '-', '–', '—', ':', '|', '•', '·', '~', '>', '»']);

function stripSeparators(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && SEPARATORS.has(text[start])) start++;
  while (end > start && SEPARATORS.has(text[end - 1])) end--;
  return text.slice(start, end);
}

/** "1:02:03" -> 3723, or undefined if a minutes/seconds field is >= 60. */
function chapterTimestampToSeconds(timestamp: string): number | undefined {
  const parts = timestamp.split(':').map(Number);
  if (parts.length === 3) {
    const [h, m, s] = parts;
    if (m >= 60 || s >= 60) return undefined;
    return h * 3600 + m * 60 + s;
  }
  const [m, s] = parts;
  if (s >= 60) return undefined;
  return m * 60 + s;
}

/** Strips leading bullets, dashes, emoji and other non-text characters. */
function stripLinePrefix(line: string): string {
  let i = 0;
  while (i < line.length && !/[\p{L}\p{N}[(]/u.test(line[i])) i++;
  return line.slice(i);
}

function parseChapterLine(rawLine: string): Chapter | undefined {
  const line = rawLine.trim();
  if (!line || line.length > MAX_CHAPTER_LINE || !line.includes(':')) return undefined;

  const body = stripLinePrefix(line);

  // "0:00 Intro", "[0:00] Intro", "0:00 - 1:30 Intro"
  const leading = body.match(LEADING_TS_RE);
  if (leading) {
    let rest = stripSeparators(body.slice(leading[0].length));
    const rangeEnd = rest.match(LEADING_TS_RE);
    if (rangeEnd) rest = stripSeparators(rest.slice(rangeEnd[0].length));
    const startSeconds = chapterTimestampToSeconds(leading[1]);
    if (rest && startSeconds !== undefined) return { title: rest, startSeconds, timestamp: leading[1] };
    return undefined;
  }

  // "Intro 0:00", "Intro - (0:00)"
  const trailing = body.match(TRAILING_TS_RE);
  if (trailing && trailing.index !== undefined && trailing.index > 0) {
    const title = stripSeparators(body.slice(0, trailing.index));
    const startSeconds = chapterTimestampToSeconds(trailing[1]);
    if (title && startSeconds !== undefined) return { title, startSeconds, timestamp: trailing[1] };
  }

  return undefined;
}

/**
 * Extracts chapters following YouTube's own rules: the list starts at 0:00, has at least
 * three entries, and timestamps strictly increase in description order.
 */
export function extractChaptersFromDescription(description: string): Chapter[] {
  const candidates = description
    .split(/\r?\n/)
    .map(parseChapterLine)
    .filter((c): c is Chapter => c !== undefined);

  let current: Chapter[] = [];
  for (const candidate of candidates) {
    if (candidate.startSeconds === 0) {
      if (current.length >= 3) return current;
      current = [candidate];
    } else if (current.length > 0 && candidate.startSeconds > current[current.length - 1].startSeconds) {
      current.push(candidate);
    } else {
      if (current.length >= 3) return current;
      current = [];
    }
  }

  return current.length >= 3 ? current : [];
}

// ── Formatting ────────────────────────────────────────────────────────

/** Formats ISO 8601 durations (PT1H2M3S, P1DT2H, P0D). Returns "live" for zero-length live/upcoming streams. */
export function formatDuration(isoDuration: string | undefined): string {
  if (!isoDuration) return 'unknown';
  const match = isoDuration.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!match) return isoDuration;

  const [, d, h, m, s] = match.map(v => parseInt(v || '0', 10));
  const total = d * 86400 + h * 3600 + m * 60 + s;
  if (total === 0) return 'live';
  return formatSeconds(total);
}

const compactNumber = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });

export function formatNumber(num: number): string {
  return compactNumber.format(num);
}

export function formatMs(ms: number): string {
  return formatSeconds(Math.floor(ms / 1000));
}

export function formatSeconds(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.floor(totalSeconds % 60);

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

// Largest first. fhd/qhd/uhd were added to the Data API in September 2026.
const THUMBNAIL_PREFERENCE = ['uhd', 'qhd', 'fhd', 'maxres', 'standard', 'high', 'medium', 'default'];

export function bestThumbnail(thumbnails: Record<string, { url: string }> | undefined): string | undefined {
  if (!thumbnails) return undefined;
  for (const key of THUMBNAIL_PREFERENCE) {
    if (thumbnails[key]?.url) return thumbnails[key].url;
  }
  return undefined;
}
