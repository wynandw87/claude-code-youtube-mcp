import { Config, YOUTUBE_API_BASE } from './config.js';
import { bestThumbnail, decodeEntities, formatDuration, formatNumber, formatSeconds } from './utils.js';

export interface VideoStats {
  videoId: string;
  publishedAt?: string;
  duration?: string;
  durationSeconds?: number;
  viewCount: number | null;
  likeCount: number | null;
  commentCount: number | null;
  viewCountFormatted: string;
  likesHidden: boolean;
  commentsDisabled: boolean;
  engagementRate: string | null;
}

export interface ChannelRef {
  channelId?: string;
  handle?: string;
  username?: string;
  customName?: string;
}

export interface Page<T> {
  items: T[];
  nextPageToken?: string;
  totalResults?: number;
}

export class YouTubeApiError extends Error {
  constructor(message: string, readonly status: number, readonly reason?: string) {
    super(message);
  }
}

export const NO_API_KEY_MESSAGE =
  'This tool needs a YouTube Data API key. Set YOUTUBE_API_KEY in the MCP server config. ' +
  'Transcript, clean transcript, transcript search, most replayed, and URL parsing work without one.';

/** Missing counts mean hidden (likes) or disabled (comments), not zero. */
const optInt = (value: string | undefined): number | null =>
  value === undefined || value === null ? null : parseInt(value, 10);

const percent = (value: number | null) => (value === null ? null : `${value.toFixed(4)}%`);

function rates(views: number | null, likes: number | null, comments: number | null) {
  const usable = views !== null && views > 0;
  const likeRate = usable && likes !== null ? (likes / views) * 100 : null;
  const commentRate = usable && comments !== null ? (comments / views) * 100 : null;
  const engagementRate =
    usable && (likes !== null || comments !== null) ? (((likes ?? 0) + (comments ?? 0)) / views) * 100 : null;
  return { likeRate, commentRate, engagementRate };
}

function engagementNote(likes: number | null, comments: number | null): string | undefined {
  if (likes === null && comments === null) return 'Likes are hidden and comments are disabled, so engagement cannot be calculated.';
  if (likes === null) return 'Likes are hidden; engagement rate counts comments only.';
  if (comments === null) return 'Comments are disabled; engagement rate counts likes only.';
  return undefined;
}

// Which quota bucket each endpoint draws from (split since June 2026).
const QUOTA_HINTS: Record<string, string> = {
  search:
    'The daily search quota is used up (search_videos, search_within_channel, and get_channel_videos sorted by viewCount). ' +
    'Other tools still work.',
  'videos:batchGetStats':
    'The daily video-stats quota is used up (get_video_stats and include_stats). ' +
    'Other tools still work, and get_video_metadata also returns view/like/comment counts.',
  main:
    'The main daily quota is used up (metadata, channels, playlists, comments, trending, chapters, engagement). ' +
    'search_videos and get_video_stats use separate quotas and may still work; transcript tools need no quota.'
};

export class YouTubeClient {
  private apiKey?: string;
  private timeout: number;

  constructor(config: Config) {
    this.apiKey = config.apiKey;
    this.timeout = config.timeout;
  }

  get hasApiKey(): boolean {
    return !!this.apiKey;
  }

  private async request(endpoint: string, params: Record<string, string | undefined>): Promise<any> {
    if (!this.apiKey) throw new Error(NO_API_KEY_MESSAGE);

    const query = new URLSearchParams({ key: this.apiKey });
    for (const [name, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') query.set(name, value);
    }

    let response: Response;
    try {
      response = await fetch(`${YOUTUBE_API_BASE}/${endpoint}?${query}`, { signal: AbortSignal.timeout(this.timeout) });
    } catch (error: any) {
      // Deliberately not including the URL: it contains the API key.
      if (error?.name === 'TimeoutError') throw new Error('YouTube API request timed out.');
      throw new Error(`Could not reach the YouTube API: ${error?.message || 'network error'}`);
    }

    if (!response.ok) {
      throw this.apiError(endpoint, response.status, await response.text());
    }

    return response.json();
  }

  private apiError(endpoint: string, status: number, body: string): YouTubeApiError {
    let reason: string | undefined;
    let detail: string | undefined;
    try {
      const error = JSON.parse(body).error;
      reason = error?.errors?.[0]?.reason;
      detail = error?.message;
    } catch {
      detail = body.slice(0, 300);
    }

    const fail = (message: string) => new YouTubeApiError(message, status, reason);

    switch (reason) {
      case 'quotaExceeded': {
        const bucket = QUOTA_HINTS[endpoint] ? endpoint : 'main';
        return fail(`YouTube API quota exceeded. ${QUOTA_HINTS[bucket]} Quotas reset at midnight Pacific time.`);
      }
      case 'rateLimitExceeded':
      case 'userRateLimitExceeded':
        return fail('YouTube API rate limit exceeded. Wait a minute and try again.');
      case 'commentsDisabled':
        return fail('Comments are disabled for this video.');
      case 'keyInvalid':
        return fail('The YOUTUBE_API_KEY is invalid. Check it in Google Cloud Console > APIs & Services > Credentials.');
      case 'accessNotConfigured':
        return fail('The YouTube Data API v3 is not enabled for this API key\'s Google Cloud project. Enable it in the API Library.');
      case 'videoNotFound':
        return fail('Video not found. It may be private, deleted, or the ID may be wrong.');
      case 'playlistNotFound':
        return fail('Playlist not found. It may be private, deleted, or the ID may be wrong.');
      case 'channelNotFound':
        return fail('Channel not found.');
      case 'forbidden':
        return fail(`YouTube denied access to this resource${detail ? `: ${detail}` : '.'}`);
    }

    if (detail?.includes('API key not valid')) {
      return fail('The YOUTUBE_API_KEY is invalid. Check it in Google Cloud Console > APIs & Services > Credentials.');
    }
    if (status === 404) return fail('Resource not found on YouTube.');
    if (status === 429) return fail('YouTube API rate limit exceeded. Wait a minute and try again.');
    return fail(`YouTube API error (${status}${reason ? `, ${reason}` : ''}): ${detail || 'no details'}`);
  }

  async searchVideos(options: {
    query: string;
    maxResults?: number;
    order?: string;
    duration?: string;
    uploadDate?: string;
    type?: string;
    channelId?: string;
    pageToken?: string;
  }): Promise<Page<any>> {
    const type = options.type || 'video';
    if (options.duration && type !== 'video') {
      throw new Error('The duration filter only works when type is "video".');
    }

    const ageMs: Record<string, number> = {
      hour: 3_600_000,
      day: 86_400_000,
      week: 604_800_000,
      month: 2_592_000_000,
      year: 31_536_000_000
    };

    const data = await this.request('search', {
      part: 'snippet',
      q: options.query,
      maxResults: String(options.maxResults || 10),
      order: options.order || 'relevance',
      type,
      channelId: options.channelId,
      videoDuration: options.duration,
      pageToken: options.pageToken,
      publishedAfter: options.uploadDate && ageMs[options.uploadDate]
        ? new Date(Date.now() - ageMs[options.uploadDate]).toISOString()
        : undefined
    });

    // search.list returns HTML-escaped snippet text (e.g. "&amp;"), unlike videos.list.
    const items = data.items.map((item: any) => {
      const kind = item.id?.kind?.split('#')[1] || 'video';
      return {
        type: kind,
        id: item.id?.videoId || item.id?.playlistId || item.id?.channelId,
        ...(kind === 'video' ? { videoId: item.id.videoId } : {}),
        ...(kind === 'playlist' ? { playlistId: item.id.playlistId } : {}),
        title: decodeEntities(item.snippet.title),
        channelTitle: decodeEntities(item.snippet.channelTitle),
        channelId: item.snippet.channelId,
        publishedAt: item.snippet.publishedAt,
        description: decodeEntities(item.snippet.description),
        thumbnailUrl: bestThumbnail(item.snippet.thumbnails)
      };
    });

    return { items, nextPageToken: data.nextPageToken, totalResults: data.pageInfo?.totalResults };
  }

  async getVideoMetadata(videoId: string): Promise<any> {
    const data = await this.request('videos', {
      part: 'snippet,contentDetails,statistics,status',
      id: videoId
    });

    if (!data.items || data.items.length === 0) {
      throw new Error(`Video not found: ${videoId}. It may be private, deleted, or the ID may be wrong.`);
    }

    const item = data.items[0];
    const snippet = item.snippet;
    const stats = item.statistics || {};
    const details = item.contentDetails;
    const views = optInt(stats.viewCount);
    const likes = optInt(stats.likeCount);
    const comments = optInt(stats.commentCount);

    return {
      videoId,
      title: snippet.title,
      description: snippet.description,
      channelTitle: snippet.channelTitle,
      channelId: snippet.channelId,
      publishedAt: snippet.publishedAt,
      tags: snippet.tags || [],
      categoryId: snippet.categoryId,
      duration: formatDuration(details.duration),
      durationRaw: details.duration,
      definition: details.definition,
      viewCount: views,
      likeCount: likes,
      commentCount: comments,
      likesHidden: likes === null,
      commentsDisabled: comments === null,
      viewCountFormatted: views === null ? 'hidden' : formatNumber(views),
      likeCountFormatted: likes === null ? 'hidden' : formatNumber(likes),
      thumbnailUrl: bestThumbnail(snippet.thumbnails),
      thumbnails: snippet.thumbnails,
      liveBroadcastContent: snippet.liveBroadcastContent,
      isLive: snippet.liveBroadcastContent === 'live',
      madeForKids: item.status?.madeForKids || false,
      containsSyntheticMedia: item.status?.containsSyntheticMedia ?? null
    };
  }

  async getChannelInfo(ref: ChannelRef): Promise<any> {
    const part = 'snippet,statistics';
    const attempts: Array<Record<string, string>> = [];
    if (ref.channelId) attempts.push({ id: ref.channelId });
    if (ref.handle) attempts.push({ forHandle: ref.handle });
    if (ref.username) attempts.push({ forUsername: ref.username });
    if (ref.customName) {
      // Legacy /c/ names usually, but not always, match the channel's @handle or username.
      attempts.push({ forHandle: `@${ref.customName}` }, { forUsername: ref.customName });
    }
    if (attempts.length === 0) throw new Error('No channel identifier given.');

    let item: any;
    for (const params of attempts) {
      const data = await this.request('channels', { part, ...params });
      item = data.items?.[0];
      if (item) break;
    }

    if (!item) {
      const label = ref.channelId || ref.handle || ref.username || ref.customName;
      throw new Error(
        ref.customName || ref.username
          ? `Channel not found: "${label}". Legacy /c/ and /user/ names don't always match a channel; use the channel's @handle or /channel/UC... URL instead.`
          : `Channel not found: ${label}`
      );
    }

    const snippet = item.snippet;
    const stats = item.statistics || {};
    const subscribersHidden = stats.hiddenSubscriberCount === true;
    const subscribers = subscribersHidden ? null : optInt(stats.subscriberCount);
    const views = optInt(stats.viewCount) ?? 0;

    return {
      channelId: item.id,
      title: snippet.title,
      description: snippet.description,
      customUrl: snippet.customUrl,
      publishedAt: snippet.publishedAt,
      country: snippet.country,
      subscriberCount: subscribers,
      subscriberCountHidden: subscribersHidden,
      videoCount: optInt(stats.videoCount) ?? 0,
      viewCount: views,
      subscriberCountFormatted: subscribers === null ? 'hidden' : formatNumber(subscribers),
      viewCountFormatted: formatNumber(views),
      thumbnailUrl: bestThumbnail(snippet.thumbnails)
    };
  }

  async resolveChannelId(ref: ChannelRef): Promise<string> {
    if (ref.channelId) return ref.channelId;
    return (await this.getChannelInfo(ref)).channelId;
  }

  private mapPlaylistItem(item: any, index: number) {
    return {
      position: item.snippet.position ?? index,
      videoId: item.contentDetails.videoId,
      title: item.snippet.title,
      channelTitle: item.snippet.videoOwnerChannelTitle,
      // snippet.publishedAt is when the video was added to the playlist, not when it was published.
      publishedAt: item.contentDetails.videoPublishedAt,
      addedAt: item.snippet.publishedAt,
      description: item.snippet.description,
      thumbnailUrl: bestThumbnail(item.snippet.thumbnails)
    };
  }

  async getPlaylistItems(playlistId: string, maxResults: number = 25, pageToken?: string): Promise<any> {
    const [playlistData, data] = await Promise.all([
      this.request('playlists', { part: 'snippet,contentDetails', id: playlistId }),
      this.request('playlistItems', {
        part: 'snippet,contentDetails',
        playlistId,
        maxResults: String(Math.min(maxResults, 50)),
        pageToken
      })
    ]);

    const playlistMeta = playlistData.items?.[0];
    const items = data.items.map((item: any, index: number) => {
      const { description, ...rest } = this.mapPlaylistItem(item, index);
      return rest;
    });

    return {
      playlistId,
      title: playlistMeta?.snippet?.title || 'Unknown Playlist',
      description: playlistMeta?.snippet?.description || '',
      channelTitle: playlistMeta?.snippet?.channelTitle || '',
      itemCount: playlistMeta?.contentDetails?.itemCount ?? data.pageInfo?.totalResults ?? items.length,
      returnedCount: items.length,
      nextPageToken: data.nextPageToken,
      items
    };
  }

  async getChannelVideos(channelId: string, maxResults: number = 25, order: string = 'date', pageToken?: string): Promise<Page<any>> {
    if (order === 'viewCount') {
      // The uploads playlist is always chronological, so popularity order needs search (100 units).
      return this.searchVideos({ query: '', channelId, maxResults, order: 'viewCount', pageToken });
    }

    const channelData = await this.request('channels', {
      part: 'contentDetails,statistics',
      id: channelId
    });

    const channel = channelData.items?.[0];
    if (!channel) throw new Error(`Channel not found: ${channelId}`);

    const uploadsPlaylistId = channel.contentDetails?.relatedPlaylists?.uploads;
    if (!uploadsPlaylistId || channel.statistics?.videoCount === '0') return { items: [] };

    let data: any;
    try {
      data = await this.request('playlistItems', {
        part: 'snippet,contentDetails',
        playlistId: uploadsPlaylistId,
        maxResults: String(Math.min(maxResults, 50)),
        pageToken
      });
    } catch (error) {
      // Channels without public uploads have no uploads playlist.
      if (error instanceof YouTubeApiError && error.status === 404) return { items: [] };
      throw error;
    }

    return {
      items: data.items.map((item: any, index: number) => {
        const { position, addedAt, ...video } = this.mapPlaylistItem(item, index);
        return { ...video, channelTitle: item.snippet.channelTitle };
      }),
      nextPageToken: data.nextPageToken,
      totalResults: data.pageInfo?.totalResults
    };
  }

  async getTrendingVideos(regionCode: string = 'US', categoryId?: string, maxResults: number = 10): Promise<any[]> {
    const wanted = Math.min(maxResults, 50);
    const items: any[] = [];
    let pageToken: string | undefined;

    // chart=mostPopular often returns one item fewer than maxResults per page,
    // so ask for one extra and follow pages until we have enough.
    do {
      const data = await this.request('videos', {
        part: 'snippet,statistics,contentDetails',
        chart: 'mostPopular',
        regionCode,
        maxResults: String(Math.min(wanted - items.length + 1, 50)),
        videoCategoryId: categoryId,
        pageToken
      });
      items.push(...(data.items || []));
      pageToken = data.nextPageToken;
    } while (items.length < wanted && pageToken);

    return items.slice(0, wanted).map((item: any) => {
      const views = optInt(item.statistics?.viewCount);
      return {
        videoId: item.id,
        title: item.snippet.title,
        channelTitle: item.snippet.channelTitle,
        categoryId: item.snippet.categoryId,
        publishedAt: item.snippet.publishedAt,
        duration: formatDuration(item.contentDetails?.duration),
        viewCount: views,
        likeCount: optInt(item.statistics?.likeCount),
        viewCountFormatted: views === null ? 'hidden' : formatNumber(views),
        thumbnailUrl: bestThumbnail(item.snippet.thumbnails)
      };
    });
  }

  async getVideoComments(videoId: string, maxResults: number = 20, order: string = 'relevance', pageToken?: string): Promise<Page<any>> {
    const data = await this.request('commentThreads', {
      part: 'snippet',
      videoId,
      maxResults: String(Math.min(maxResults, 100)),
      order,
      textFormat: 'plainText',
      pageToken
    });

    const items = data.items.map((item: any) => {
      const comment = item.snippet.topLevelComment.snippet;
      return {
        author: comment.authorDisplayName,
        text: comment.textDisplay,
        // Image or GIF attached to the comment (added to the API in late 2026)
        ...(comment.imageUrl ? { imageUrl: comment.imageUrl } : {}),
        likeCount: comment.likeCount,
        replyCount: item.snippet.totalReplyCount,
        publishedAt: comment.publishedAt,
        updatedAt: comment.updatedAt
      };
    });

    return { items, nextPageToken: data.nextPageToken };
  }

  /**
   * Statistics for up to 50 public videos in one call via videos:batchGetStats
   * (added June 2026; 1 quota unit, in its own quota bucket).
   * Private, deleted or invalid IDs are silently omitted by the API.
   */
  async getVideoStats(videoIds: string[]): Promise<VideoStats[]> {
    if (videoIds.length === 0) return [];
    if (videoIds.length > 50) throw new Error('videos:batchGetStats accepts at most 50 video IDs.');

    const data = await this.request('videos:batchGetStats', {
      id: videoIds.join(','),
      part: 'snippet,statistics,contentDetails'
    });

    return (data.items || []).map((item: any): VideoStats => {
      const views = optInt(item.statistics?.viewCount);
      const likes = optInt(item.statistics?.likeCount);
      const comments = optInt(item.statistics?.commentCount);
      // Duration comes back as e.g. "214s", not ISO 8601 like videos.list.
      const durationSeconds = item.contentDetails?.duration ? parseFloat(item.contentDetails.duration) : undefined;

      return {
        videoId: item.id,
        publishedAt: item.snippet?.publishTime,
        duration: durationSeconds !== undefined ? formatSeconds(durationSeconds) : undefined,
        durationSeconds,
        viewCount: views,
        likeCount: likes,
        commentCount: comments,
        viewCountFormatted: views === null ? 'hidden' : formatNumber(views),
        likesHidden: likes === null,
        commentsDisabled: comments === null,
        engagementRate: percent(rates(views, likes, comments).engagementRate)
      };
    });
  }

  /**
   * Adds view/like/comment counts to video list items via one batchGetStats call.
   * Never throws: on failure the items come back unchanged with statsError set, so an
   * already-paid-for search isn't lost.
   */
  async attachStats<T extends { videoId?: string; type?: string }>(items: T[]): Promise<{ items: T[]; statsError?: string }> {
    const ids = items
      .filter(i => i.videoId && (!i.type || i.type === 'video'))
      .map(i => i.videoId as string)
      .slice(0, 50);
    if (ids.length === 0) return { items };

    let stats: VideoStats[];
    try {
      stats = await this.getVideoStats(ids);
    } catch (error: any) {
      return { items, statsError: `Could not add stats: ${error?.message || 'unknown error'}` };
    }

    const byId = new Map(stats.map(s => [s.videoId, s]));
    return {
      items: items.map(item => {
        const s = item.videoId ? byId.get(item.videoId) : undefined;
        if (!s) return item;
        return {
          ...item,
          duration: s.duration,
          viewCount: s.viewCount,
          likeCount: s.likeCount,
          commentCount: s.commentCount,
          viewCountFormatted: s.viewCountFormatted
        };
      })
    };
  }

  async calculateEngagement(videoId: string): Promise<any> {
    const metadata = await this.getVideoMetadata(videoId);
    const { viewCount: views, likeCount: likes, commentCount: comments } = metadata;
    const { likeRate, commentRate, engagementRate } = rates(views, likes, comments);
    const note = engagementNote(likes, comments);

    return {
      videoId,
      title: metadata.title,
      viewCount: views,
      likeCount: likes,
      commentCount: comments,
      likesHidden: metadata.likesHidden,
      commentsDisabled: metadata.commentsDisabled,
      likeRate: percent(likeRate),
      commentRate: percent(commentRate),
      engagementRate: percent(engagementRate),
      likeRateNumeric: likeRate,
      commentRateNumeric: commentRate,
      engagementRateNumeric: engagementRate,
      ...(note ? { note } : {})
    };
  }
}

export function createYouTubeClient(config: Config): YouTubeClient {
  return new YouTubeClient(config);
}
