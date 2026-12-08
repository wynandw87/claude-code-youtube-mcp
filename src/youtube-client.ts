import { Config, YOUTUBE_API_BASE } from './config.js';
import { bestThumbnail, decodeEntities, formatDuration, formatNumber, formatSeconds } from './utils.js';

export interface VideoStats {
  videoId: string;
  publishedAt?: string;
  duration?: string;
  durationSeconds?: number;
  viewCount: number;
  likeCount: number;
  commentCount: number;
  viewCountFormatted: string;
  engagementRate: string;
}

const toInt = (value: string | undefined) => parseInt(value || '0', 10);

export class YouTubeClient {
  private apiKey: string;
  private timeout: number;

  constructor(config: Config) {
    this.apiKey = config.apiKey;
    this.timeout = config.timeout;
  }

  private async request(endpoint: string, params: Record<string, string>): Promise<any> {
    const query = new URLSearchParams({ ...params, key: this.apiKey });
    const url = `${YOUTUBE_API_BASE}/${endpoint}?${query}`;

    let response: Response;
    try {
      response = await fetch(url, { signal: AbortSignal.timeout(this.timeout) });
    } catch (error: any) {
      if (error?.name === 'TimeoutError') throw new Error('YouTube API request timed out');
      throw error;
    }

    if (!response.ok) {
      const body = await response.text();
      throw this.handleApiError(endpoint, response.status, body);
    }

    return response.json();
  }

  private handleApiError(endpoint: string, status: number, body: string): Error {
    if (status === 401 || status === 403) {
      if (body.includes('quotaExceeded')) {
        // Since June 2026 search.list and videos:batchGetStats have their own quota buckets,
        // so running out on one endpoint doesn't necessarily block the others.
        return new Error(
          `YouTube API quota exceeded for ${endpoint}. Quota resets at midnight Pacific time. ` +
          'search, videos:batchGetStats, and all other endpoints have separate daily quotas, so tools that use a different endpoint may still work.'
        );
      }
      return new Error(`YouTube API auth error (${status}): ${body}`);
    }
    if (status === 404) {
      return new Error('Resource not found on YouTube.');
    }
    if (status === 429) {
      return new Error('YouTube API rate limit exceeded. Please wait and try again.');
    }
    return new Error(`YouTube API error (${status}): ${body}`);
  }

  async searchVideos(options: {
    query: string;
    maxResults?: number;
    order?: string;
    duration?: string;
    uploadDate?: string;
    type?: string;
    channelId?: string;
  }): Promise<any[]> {
    const type = options.type || 'video';
    if (options.duration && type !== 'video') {
      throw new Error('The duration filter only works when type is "video".');
    }

    const params: Record<string, string> = {
      part: 'snippet',
      q: options.query,
      maxResults: String(options.maxResults || 10),
      order: options.order || 'relevance',
      type
    };

    if (options.channelId) params.channelId = options.channelId;
    if (options.duration) params.videoDuration = options.duration;

    if (options.uploadDate) {
      const ageMs: Record<string, number> = {
        hour: 3_600_000,
        day: 86_400_000,
        week: 604_800_000,
        month: 2_592_000_000,
        year: 31_536_000_000
      };
      if (ageMs[options.uploadDate]) {
        params.publishedAfter = new Date(Date.now() - ageMs[options.uploadDate]).toISOString();
      }
    }

    const data = await this.request('search', params);

    // search.list returns HTML-escaped snippet text (e.g. "&amp;"), unlike videos.list.
    return data.items.map((item: any) => ({
      videoId: item.id?.videoId || item.id?.playlistId || item.id?.channelId,
      type: item.id?.kind?.split('#')[1] || 'video',
      title: decodeEntities(item.snippet.title),
      channelTitle: decodeEntities(item.snippet.channelTitle),
      channelId: item.snippet.channelId,
      publishedAt: item.snippet.publishedAt,
      description: decodeEntities(item.snippet.description),
      thumbnailUrl: bestThumbnail(item.snippet.thumbnails)
    }));
  }

  async getVideoMetadata(videoId: string): Promise<any> {
    const data = await this.request('videos', {
      part: 'snippet,contentDetails,statistics,status',
      id: videoId
    });

    if (!data.items || data.items.length === 0) {
      throw new Error(`Video not found: ${videoId}`);
    }

    const item = data.items[0];
    const snippet = item.snippet;
    const stats = item.statistics;
    const details = item.contentDetails;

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
      viewCount: toInt(stats.viewCount),
      likeCount: toInt(stats.likeCount),
      commentCount: toInt(stats.commentCount),
      viewCountFormatted: formatNumber(toInt(stats.viewCount)),
      likeCountFormatted: formatNumber(toInt(stats.likeCount)),
      thumbnailUrl: bestThumbnail(snippet.thumbnails),
      thumbnails: snippet.thumbnails,
      isLive: snippet.liveBroadcastContent === 'live',
      madeForKids: item.status?.madeForKids || false,
      containsSyntheticMedia: item.status?.containsSyntheticMedia ?? null
    };
  }

  async getChannelInfo(channelIdOrHandle: string): Promise<any> {
    const part = 'snippet,statistics,brandingSettings';
    let params: Record<string, string>;

    if (channelIdOrHandle.startsWith('@')) {
      params = { part, forHandle: channelIdOrHandle };
    } else if (channelIdOrHandle.startsWith('UC')) {
      params = { part, id: channelIdOrHandle };
    } else {
      // Try as a legacy username
      params = { part, forUsername: channelIdOrHandle };
    }

    const data = await this.request('channels', params);

    if (!data.items || data.items.length === 0) {
      throw new Error(`Channel not found: ${channelIdOrHandle}`);
    }

    const item = data.items[0];
    const snippet = item.snippet;
    const stats = item.statistics;
    const subscribersHidden = stats.hiddenSubscriberCount === true;

    return {
      channelId: item.id,
      title: snippet.title,
      description: snippet.description,
      customUrl: snippet.customUrl,
      publishedAt: snippet.publishedAt,
      country: snippet.country,
      subscriberCount: subscribersHidden ? null : toInt(stats.subscriberCount),
      subscriberCountHidden: subscribersHidden,
      videoCount: toInt(stats.videoCount),
      viewCount: toInt(stats.viewCount),
      subscriberCountFormatted: subscribersHidden ? 'hidden' : formatNumber(toInt(stats.subscriberCount)),
      viewCountFormatted: formatNumber(toInt(stats.viewCount)),
      thumbnailUrl: bestThumbnail(snippet.thumbnails)
    };
  }

  async getPlaylistItems(playlistId: string, maxResults: number = 25): Promise<any> {
    const [playlistData, data] = await Promise.all([
      this.request('playlists', { part: 'snippet,contentDetails', id: playlistId }),
      this.request('playlistItems', {
        part: 'snippet,contentDetails',
        playlistId,
        maxResults: String(Math.min(maxResults, 50))
      })
    ]);

    const playlistMeta = playlistData.items?.[0];

    const items = data.items.map((item: any, index: number) => ({
      position: item.snippet.position ?? index,
      videoId: item.contentDetails.videoId,
      title: item.snippet.title,
      channelTitle: item.snippet.videoOwnerChannelTitle,
      publishedAt: item.snippet.publishedAt,
      thumbnailUrl: bestThumbnail(item.snippet.thumbnails)
    }));

    return {
      playlistId,
      title: playlistMeta?.snippet?.title || 'Unknown Playlist',
      description: playlistMeta?.snippet?.description || '',
      channelTitle: playlistMeta?.snippet?.channelTitle || '',
      itemCount: playlistMeta?.contentDetails?.itemCount || items.length,
      items
    };
  }

  async getChannelVideos(channelId: string, maxResults: number = 25, order: string = 'date'): Promise<any[]> {
    if (order === 'viewCount') {
      // The uploads playlist is always chronological, so use search for popularity order.
      return this.searchVideos({ query: '', channelId, maxResults, order: 'viewCount' });
    }

    const channelData = await this.request('channels', {
      part: 'contentDetails',
      id: channelId
    });

    if (!channelData.items || channelData.items.length === 0) {
      throw new Error(`Channel not found: ${channelId}`);
    }

    const uploadsPlaylistId = channelData.items[0].contentDetails.relatedPlaylists.uploads;

    // playlistItems is much cheaper on quota than search.
    const data = await this.request('playlistItems', {
      part: 'snippet,contentDetails',
      playlistId: uploadsPlaylistId,
      maxResults: String(Math.min(maxResults, 50))
    });

    return data.items.map((item: any) => ({
      videoId: item.contentDetails.videoId,
      title: item.snippet.title,
      channelTitle: item.snippet.channelTitle,
      publishedAt: item.snippet.publishedAt,
      description: item.snippet.description,
      thumbnailUrl: bestThumbnail(item.snippet.thumbnails)
    }));
  }

  async getTrendingVideos(regionCode: string = 'US', categoryId?: string, maxResults: number = 10): Promise<any[]> {
    const wanted = Math.min(maxResults, 50);
    const items: any[] = [];
    let pageToken: string | undefined;

    // chart=mostPopular often returns one item fewer than maxResults per page,
    // so ask for one extra and follow pages until we have enough.
    do {
      const params: Record<string, string> = {
        part: 'snippet,statistics,contentDetails',
        chart: 'mostPopular',
        regionCode,
        maxResults: String(Math.min(wanted - items.length + 1, 50))
      };
      if (categoryId) params.videoCategoryId = categoryId;
      if (pageToken) params.pageToken = pageToken;

      const data = await this.request('videos', params);
      items.push(...(data.items || []));
      pageToken = data.nextPageToken;
    } while (items.length < wanted && pageToken);

    return items.slice(0, wanted).map((item: any) => ({
      videoId: item.id,
      title: item.snippet.title,
      channelTitle: item.snippet.channelTitle,
      categoryId: item.snippet.categoryId,
      publishedAt: item.snippet.publishedAt,
      duration: formatDuration(item.contentDetails.duration),
      viewCount: toInt(item.statistics.viewCount),
      likeCount: toInt(item.statistics.likeCount),
      viewCountFormatted: formatNumber(toInt(item.statistics.viewCount)),
      thumbnailUrl: bestThumbnail(item.snippet.thumbnails)
    }));
  }

  async getVideoComments(videoId: string, maxResults: number = 20, order: string = 'relevance'): Promise<any[]> {
    const data = await this.request('commentThreads', {
      part: 'snippet',
      videoId,
      maxResults: String(Math.min(maxResults, 100)),
      order,
      textFormat: 'plainText'
    });

    return data.items.map((item: any) => {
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

    return (data.items || []).map((item: any) => {
      const views = toInt(item.statistics?.viewCount);
      const likes = toInt(item.statistics?.likeCount);
      const comments = toInt(item.statistics?.commentCount);
      // Duration comes back as e.g. "214s", not ISO 8601 like videos.list.
      const durationSeconds = item.contentDetails?.duration
        ? parseFloat(item.contentDetails.duration)
        : undefined;

      return {
        videoId: item.id,
        publishedAt: item.snippet?.publishTime,
        duration: durationSeconds !== undefined ? formatSeconds(durationSeconds) : undefined,
        durationSeconds,
        viewCount: views,
        likeCount: likes,
        commentCount: comments,
        viewCountFormatted: formatNumber(views),
        engagementRate: `${(views > 0 ? ((likes + comments) / views) * 100 : 0).toFixed(4)}%`
      };
    });
  }

  /** Adds view/like/comment counts to video list items via one batchGetStats call. */
  async attachStats<T extends { videoId?: string; type?: string }>(items: T[]): Promise<Array<T & Partial<VideoStats>>> {
    const ids = items
      .filter(i => i.videoId && (!i.type || i.type === 'video'))
      .map(i => i.videoId as string)
      .slice(0, 50);
    if (ids.length === 0) return items;

    const stats = await this.getVideoStats(ids);
    const byId = new Map(stats.map(s => [s.videoId, s]));

    return items.map(item => {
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
    });
  }

  async calculateEngagement(videoId: string): Promise<any> {
    const metadata = await this.getVideoMetadata(videoId);
    const views = metadata.viewCount;
    const likes = metadata.likeCount;
    const comments = metadata.commentCount;

    const likeRate = views > 0 ? (likes / views) * 100 : 0;
    const commentRate = views > 0 ? (comments / views) * 100 : 0;
    const engagementRate = views > 0 ? ((likes + comments) / views) * 100 : 0;

    return {
      videoId,
      title: metadata.title,
      viewCount: views,
      likeCount: likes,
      commentCount: comments,
      likeRate: `${likeRate.toFixed(4)}%`,
      commentRate: `${commentRate.toFixed(4)}%`,
      engagementRate: `${engagementRate.toFixed(4)}%`,
      likeRateNumeric: likeRate,
      commentRateNumeric: commentRate,
      engagementRateNumeric: engagementRate
    };
  }

  async resolveChannelId(handleOrId: string): Promise<string> {
    if (handleOrId.startsWith('UC')) return handleOrId;

    const info = await this.getChannelInfo(handleOrId);
    return info.channelId;
  }
}

export function createYouTubeClient(config: Config): YouTubeClient {
  return new YouTubeClient(config);
}
