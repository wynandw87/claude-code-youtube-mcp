export interface Config {
  apiKey: string;
  timeout: number;
  defaultRegionCode: string;
}

// Common ways a person names a country, mapped to ISO 3166-1 alpha-2.
// ponytail: three entries, not a country database — add one when someone actually asks for it.
const REGION_ALIASES: Record<string, string> = {
  USA: 'US',
  UNITEDSTATES: 'US',
  AUS: 'AU',
  AUSTRALIA: 'AU'
};

/** Normalize a user-supplied country name/code to an ISO 3166-1 alpha-2 code. */
export function normalizeRegionCode(input: string): string {
  const key = input.trim().toUpperCase().replace(/[^A-Z]/g, '');
  const code = REGION_ALIASES[key] ?? key;

  if (code.length !== 2) {
    throw new Error(
      `Invalid region code "${input}". Use an ISO 3166-1 alpha-2 country code such as "AU" or "US".`
    );
  }

  return code;
}

export function loadConfig(): Config {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    throw new Error(
      'YouTube API key not configured. Please set the YOUTUBE_API_KEY environment variable.'
    );
  }

  const timeoutStr = process.env.YOUTUBE_TIMEOUT;
  const timeout = timeoutStr ? parseInt(timeoutStr, 10) : 30000;

  if (timeout <= 0) {
    throw new Error('YOUTUBE_TIMEOUT must be a positive number');
  }

  const defaultRegionCode = normalizeRegionCode(process.env.YOUTUBE_DEFAULT_REGION || 'AU');

  return { apiKey, timeout, defaultRegionCode };
}

export const YOUTUBE_API_BASE = 'https://www.googleapis.com/youtube/v3';
export const SPONSORBLOCK_API_BASE = 'https://sponsor.ajay.app/api';
