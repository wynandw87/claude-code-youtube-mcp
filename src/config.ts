export interface Config {
  /** YouTube Data API key. Optional: transcript, SponsorBlock and heatmap tools work without it. */
  apiKey?: string;
  timeout: number;
}

const DEFAULT_TIMEOUT_MS = 30000;
const MIN_TIMEOUT_MS = 1000;

/** Parses YOUTUBE_TIMEOUT (milliseconds). Throws on anything that isn't a whole number >= 1000. */
export function parseTimeout(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_TIMEOUT_MS;

  const value = raw.trim();
  if (!/^\d+$/.test(value) || Number(value) < MIN_TIMEOUT_MS) {
    throw new Error(
      `YOUTUBE_TIMEOUT must be a whole number of milliseconds >= ${MIN_TIMEOUT_MS} (got "${raw}").`
    );
  }
  return Number(value);
}

let cachedTimeout: number | undefined;

/** Request timeout shared by every outgoing fetch. */
export function getTimeoutMs(): number {
  cachedTimeout ??= parseTimeout(process.env.YOUTUBE_TIMEOUT);
  return cachedTimeout;
}

export function loadConfig(): Config {
  const apiKey = process.env.YOUTUBE_API_KEY?.trim() || undefined;
  return { apiKey, timeout: getTimeoutMs() };
}

export const YOUTUBE_API_BASE = 'https://www.googleapis.com/youtube/v3';
export const SPONSORBLOCK_API_BASE = 'https://sponsor.ajay.app/api';
