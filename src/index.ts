#!/usr/bin/env node

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { loadConfig } from './config.js';
import { createYouTubeClient, YouTubeClient } from './youtube-client.js';
import {
  fetchTranscript,
  searchTranscript,
  concatenateTranscript,
  fetchSponsorBlockSegments,
  cleanTranscript,
  fetchMostReplayed
} from './transcript.js';
import {
  parseYouTubeUrl,
  extractVideoId,
  extractChaptersFromDescription,
  formatMs
} from './utils.js';

const VERSION = '1.1.0';

// ── Shared helpers ────────────────────────────────────────────────────


function json(data: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
}

function text(message: string): CallToolResult {
  return { content: [{ type: 'text', text: message }] };
}

function requireVideoId(url: string): string {
  const videoId = extractVideoId(url);
  if (!videoId) throw new Error('Could not extract video ID from the provided URL.');
  return videoId;
}

async function resolveChannelId(client: YouTubeClient, url: string): Promise<string> {
  const parsed = parseYouTubeUrl(url);
  if (parsed.channelId) return parsed.channelId;
  if (parsed.handle || url.startsWith('@')) return client.resolveChannelId(parsed.handle || url);
  if (url.startsWith('UC')) return url;
  throw new Error('Could not extract channel identifier from the provided URL. Use a channel URL, @handle, or channel ID.');
}

/** Wraps a handler so thrown errors become MCP tool errors instead of protocol errors. */
function handle<A>(fn: (args: A) => Promise<CallToolResult>) {
  return async (args: A): Promise<CallToolResult> => {
    try {
      return await fn(args);
    } catch (error: any) {
      return { content: [{ type: 'text', text: error?.message || 'An error occurred' }], isError: true };
    }
  };
}

// ── Shared schemas ────────────────────────────────────────────────────

const videoUrl = z.string().min(1).describe('YouTube video URL or video ID');
const channelUrl = z.string().min(1).describe('YouTube channel URL, @handle, or channel ID');
const lang = z.string().optional().describe('Language code for captions (default: "en")');
const includeStats = z.boolean().optional().describe(
  'Add view/like/comment counts and duration to each video (one extra API call from a separate, cheap quota). Default: false'
);
const maxResults = (max: number, def: number) =>
  z.number().int().min(1).max(max).optional().describe(`Number of results (1-${max}, default: ${def})`);

const readOnly = { readOnlyHint: true, openWorldHint: true } as const;

// ── Server ────────────────────────────────────────────────────────────

function registerTools(server: McpServer, client: YouTubeClient) {
  server.registerTool('parse_youtube_url', {
    description: 'Parse any YouTube URL format and extract video ID, channel ID, playlist ID, handle, and timestamp. Supports youtube.com/watch, youtu.be, /shorts/, /embed/, /playlist, /channel/, /@handle, and bare video IDs.',
    inputSchema: { url: z.string().min(1).describe('Any YouTube URL or video ID') },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }, handle(async ({ url }) => json(parseYouTubeUrl(url))));

  server.registerTool('get_transcript', {
    description: 'Fetch the full transcript/captions of a YouTube video with timestamps. Returns both individual segments with timing and the full concatenated text. No API key needed.',
    inputSchema: { url: videoUrl, lang },
    annotations: readOnly
  }, handle(async ({ url, lang }) => {
    const videoId = requireVideoId(url);
    const segments = await fetchTranscript(videoId, lang);

    return json({
      videoId,
      language: lang || 'en',
      segmentCount: segments.length,
      segments: segments.map(s => ({
        text: s.text,
        timestamp: formatMs(s.offset),
        offsetMs: s.offset,
        durationMs: s.duration
      })),
      fullText: concatenateTranscript(segments)
    });
  }));

  server.registerTool('search_transcript', {
    description: 'Search within a YouTube video\'s transcript for a keyword or phrase. Returns matching segments with timestamps and surrounding context.',
    inputSchema: {
      url: videoUrl,
      query: z.string().min(1).describe('Keyword or phrase to search for in the transcript'),
      lang
    },
    annotations: readOnly
  }, handle(async ({ url, query, lang }) => {
    const videoId = requireVideoId(url);
    const segments = await fetchTranscript(videoId, lang);
    const matches = searchTranscript(segments, query);
    return json({ videoId, query, matchCount: matches.length, matches });
  }));

  server.registerTool('extract_chapters', {
    description: 'Extract chapter timestamps from a YouTube video\'s description. Returns structured chapter list with titles and start times.',
    inputSchema: { url: videoUrl },
    annotations: readOnly
  }, handle(async ({ url }) => {
    const videoId = requireVideoId(url);
    const metadata = await client.getVideoMetadata(videoId);
    const chapters = extractChaptersFromDescription(metadata.description);

    if (chapters.length === 0) {
      return text(`No chapters found in the description of "${metadata.title}".`);
    }

    return json({ videoId, title: metadata.title, chapterCount: chapters.length, chapters });
  }));

  server.registerTool('get_clean_transcript', {
    description: 'Fetch a YouTube video transcript with sponsor reads, intros, outros, self-promotion, and filler removed using SponsorBlock data. Ideal for summarization.',
    inputSchema: { url: videoUrl, lang },
    annotations: readOnly
  }, handle(async ({ url, lang }) => {
    const videoId = requireVideoId(url);
    const [segments, sponsorSegments] = await Promise.all([
      fetchTranscript(videoId, lang),
      fetchSponsorBlockSegments(videoId)
    ]);

    const { cleanSegments, removedCategories } = cleanTranscript(segments, sponsorSegments);

    return json({
      videoId,
      language: lang || 'en',
      originalSegmentCount: segments.length,
      cleanSegmentCount: cleanSegments.length,
      removedSegmentCount: segments.length - cleanSegments.length,
      removedCategories,
      sponsorBlockSegments: sponsorSegments.length,
      fullText: concatenateTranscript(cleanSegments)
    });
  }));

  server.registerTool('get_most_replayed', {
    description: 'Get the "most replayed" heatmap data for a YouTube video, showing which parts viewers rewatch most. Returns intensity scores and top peaks with timestamps. Only available on videos with enough views.',
    inputSchema: { url: videoUrl },
    annotations: readOnly
  }, handle(async ({ url }) => {
    const videoId = requireVideoId(url);
    const data = await fetchMostReplayed(videoId);

    if (!data) {
      return text('No heatmap data available for this video. YouTube only shows "most replayed" data on videos with enough views.');
    }

    return json({ videoId, totalSegments: data.heatmap.length, peaks: data.peaks, heatmap: data.heatmap });
  }));

  server.registerTool('search_videos', {
    description: 'Search YouTube for videos, channels, or playlists with filters for upload date, duration, and sort order. Set include_stats to also get view/like/comment counts.',
    inputSchema: {
      query: z.string().min(1).describe('Search query'),
      max_results: maxResults(50, 10),
      order: z.enum(['relevance', 'date', 'viewCount', 'rating']).optional().describe('Sort order (default: relevance)'),
      duration: z.enum(['short', 'medium', 'long']).optional().describe('Filter by duration: short (<4min), medium (4-20min), long (>20min). Only works with type "video".'),
      upload_date: z.enum(['hour', 'day', 'week', 'month', 'year']).optional().describe('Only include results uploaded within this period'),
      type: z.enum(['video', 'channel', 'playlist']).optional().describe('Result type (default: video)'),
      include_stats: includeStats
    },
    annotations: readOnly
  }, handle(async (input) => {
    let results = await client.searchVideos({
      query: input.query,
      maxResults: input.max_results,
      order: input.order,
      duration: input.duration,
      uploadDate: input.upload_date,
      type: input.type
    });
    if (input.include_stats) results = await client.attachStats(results);

    return json({ query: input.query, resultCount: results.length, results });
  }));

  server.registerTool('get_video_metadata', {
    description: 'Get detailed metadata for a YouTube video: title, description, channel, duration, view/like/comment counts, tags, category, thumbnails, AI/synthetic-media disclosure, and more.',
    inputSchema: { url: videoUrl },
    annotations: readOnly
  }, handle(async ({ url }) => json(await client.getVideoMetadata(requireVideoId(url)))));

  server.registerTool('get_video_stats', {
    description: 'Get view, like, and comment counts, duration, publish date, and engagement rate for up to 50 videos in a single cheap API call. Best for comparing several videos. Private or deleted videos are listed under notFound.',
    inputSchema: {
      urls: z.array(z.string().min(1)).min(1).max(50).describe('YouTube video URLs or video IDs (1-50)')
    },
    annotations: readOnly
  }, handle(async ({ urls }) => {
    const invalid: string[] = [];
    const ids: string[] = [];
    for (const url of urls) {
      const id = extractVideoId(url);
      if (!id) invalid.push(url);
      else if (!ids.includes(id)) ids.push(id);
    }
    if (ids.length === 0) throw new Error('Could not extract a video ID from any of the provided URLs.');

    const videos = await client.getVideoStats(ids);
    const found = new Set(videos.map(v => v.videoId));
    const notFound = ids.filter(id => !found.has(id));

    return json({
      videoCount: videos.length,
      videos,
      ...(notFound.length ? { notFound } : {}),
      ...(invalid.length ? { invalidUrls: invalid } : {})
    });
  }));

  server.registerTool('get_channel_info', {
    description: 'Get YouTube channel information: title, description, subscriber/video/view counts, country, and thumbnail. Accepts channel URL, @handle, or channel ID.',
    inputSchema: { url: channelUrl },
    annotations: readOnly
  }, handle(async ({ url }) => {
    const parsed = parseYouTubeUrl(url);
    let channelIdOrHandle: string;
    if (parsed.channelId) channelIdOrHandle = parsed.channelId;
    else if (parsed.handle) channelIdOrHandle = parsed.handle;
    else if (url.startsWith('@') || url.startsWith('UC')) channelIdOrHandle = url;
    else throw new Error('Could not extract channel identifier from the provided URL. Use a channel URL, @handle, or channel ID.');

    return json(await client.getChannelInfo(channelIdOrHandle));
  }));

  server.registerTool('get_playlist_items', {
    description: 'Get the videos in a YouTube playlist with metadata. Returns playlist info and video list with titles, channels, and positions.',
    inputSchema: {
      url: z.string().min(1).describe('YouTube playlist URL or playlist ID'),
      max_results: maxResults(50, 25)
    },
    annotations: readOnly
  }, handle(async ({ url, max_results }) => {
    const playlistId = parseYouTubeUrl(url).playlistId || url.trim();
    if (playlistId.length < 2 || playlistId.includes('/')) {
      throw new Error('Could not extract playlist ID from the provided URL.');
    }
    return json(await client.getPlaylistItems(playlistId, max_results));
  }));

  server.registerTool('get_channel_videos', {
    description: 'Get recent videos from a YouTube channel. Supports sorting by date or view count. Set include_stats to also get view/like/comment counts.',
    inputSchema: {
      url: channelUrl,
      max_results: maxResults(50, 25),
      order: z.enum(['date', 'viewCount']).optional().describe('Sort order (default: date)'),
      include_stats: includeStats
    },
    annotations: readOnly
  }, handle(async ({ url, max_results, order, include_stats }) => {
    const channelId = await resolveChannelId(client, url);
    let videos = await client.getChannelVideos(channelId, max_results, order);
    if (include_stats) videos = await client.attachStats(videos);

    return json({ channelId, videoCount: videos.length, videos });
  }));

  server.registerTool('get_trending_videos', {
    description: 'Get YouTube\'s "most popular" chart for a region and optional category. Note: since July 2025 YouTube has no general Trending page; this chart is built from the Trending Music, Movies, and Gaming charts, so it leans toward those categories.',
    inputSchema: {
      region_code: z.string().length(2).optional().describe('ISO 3166-1 alpha-2 country code (default: "US")'),
      category_id: z.string().optional().describe('YouTube video category ID (e.g., "10" for Music, "20" for Gaming, "1" for Film & Animation)'),
      max_results: maxResults(50, 10)
    },
    annotations: readOnly
  }, handle(async ({ region_code, category_id, max_results }) => {
    const regionCode = (region_code || 'US').toUpperCase();
    const videos = await client.getTrendingVideos(regionCode, category_id, max_results);
    return json({ regionCode, videoCount: videos.length, videos });
  }));

  server.registerTool('search_within_channel', {
    description: 'Search for videos within a specific YouTube channel. Set include_stats to also get view/like/comment counts.',
    inputSchema: {
      url: channelUrl,
      query: z.string().min(1).describe('Search query'),
      max_results: maxResults(50, 10),
      include_stats: includeStats
    },
    annotations: readOnly
  }, handle(async ({ url, query, max_results, include_stats }) => {
    const channelId = await resolveChannelId(client, url);
    let results = await client.searchVideos({ query, channelId, maxResults: max_results });
    if (include_stats) results = await client.attachStats(results);

    return json({ channelId, query, resultCount: results.length, results });
  }));

  server.registerTool('get_video_comments', {
    description: 'Fetch top-level comments from a YouTube video. Returns author, text, attached image (if any), like count, reply count, and publish date.',
    inputSchema: {
      url: videoUrl,
      max_results: maxResults(100, 20),
      order: z.enum(['relevance', 'time']).optional().describe('Sort order (default: relevance)')
    },
    annotations: readOnly
  }, handle(async ({ url, max_results, order }) => {
    const videoId = requireVideoId(url);
    const comments = await client.getVideoComments(videoId, max_results, order);
    return json({ videoId, commentCount: comments.length, comments });
  }));

  server.registerTool('calculate_engagement', {
    description: 'Calculate engagement metrics for a YouTube video: like rate, comment rate, and overall engagement rate based on view count. For several videos at once, use get_video_stats.',
    inputSchema: { url: videoUrl },
    annotations: readOnly
  }, handle(async ({ url }) => json(await client.calculateEngagement(requireVideoId(url)))));
}

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (error: any) {
    console.error('Failed to start YouTube MCP Server:', error.message);
    process.exit(1);
  }

  const server = new McpServer({ name: 'youtube-mcp-server', version: VERSION });
  registerTools(server, createYouTubeClient(config));

  await server.connect(new StdioServerTransport());
  console.error(`YouTube MCP Server v${VERSION} running`);

  const shutdown = async () => {
    console.error('Shutting down YouTube MCP Server...');
    await server.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch(error => {
  console.error('Failed to start YouTube MCP Server:', error?.message || error);
  process.exit(1);
});
