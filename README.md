# YouTube MCP Server

MCP server that brings YouTube to Claude Code — video transcripts, search, metadata, channel info, playlists, comments, trending videos, engagement analytics, chapter extraction, SponsorBlock integration, and most-replayed heatmaps. Uses the YouTube Data API v3, YouTube's caption tracks, and SponsorBlock.

## Quick Start

### Step 1: Get Your API Key

1. Go to [Google Cloud Console](https://console.cloud.google.com/apis/credentials)
2. Create a project (or select an existing one)
3. Enable the **YouTube Data API v3**:
   - Go to [API Library](https://console.cloud.google.com/apis/library/youtube.googleapis.com)
   - Click **Enable**
4. Create an API key:
   - Go to [Credentials](https://console.cloud.google.com/apis/credentials)
   - Click **Create Credentials** > **API key**
5. Copy the key (you'll need it in Step 3)

> **No key?** The server still runs without one: transcripts, transcript search, clean transcripts, most-replayed heatmaps, and URL parsing work without an API key.

### Step 2: Install Prerequisites

- **Node.js 20+** - [Download here](https://nodejs.org/)
- **Claude Code CLI** - [Installation guide](https://docs.anthropic.com/claude-code)

### Step 3: Install the MCP Server

#### 3.1 Clone the repository

```text
git clone https://github.com/wynandw87/claude-code-youtube-mcp.git
cd claude-code-youtube-mcp
```

#### 3.2 Install dependencies

**macOS / Linux / Windows:**
```text
npm install
```

> **Note:** Dependencies are installed and the server is built automatically in one step.

#### 3.3 Register with Claude Code

Choose your install scope:

| Scope | Flag | Who can use it |
|-------|------|----------------|
| **User** (recommended) | `-s user` | You, in any project |
| **Project** | `-s project` | Anyone who clones this repo |
| **Local** | `-s local` | Only in current directory |

Replace `YOUR_API_KEY` with your actual YouTube Data API key, and use the full path to `dist/index.js`.

> **Tip:** To get the full path, run this from the cloned directory:
> - macOS/Linux: `echo "$(pwd)/dist/index.js"`
> - Windows: `echo %cd%\dist\index.js`

**macOS / Linux:**
```text
claude mcp add -s user youtube -e YOUTUBE_API_KEY=YOUR_API_KEY -- node /full/path/to/dist/index.js
```

**Windows (CMD):**
```text
claude mcp add -s user youtube -e "YOUTUBE_API_KEY=YOUR_API_KEY" -- node "C:\full\path\to\dist\index.js"
```

**Windows (PowerShell):**
```text
claude mcp add -s user youtube -e "YOUTUBE_API_KEY=YOUR_API_KEY" '--' node "C:\full\path\to\dist\index.js"
```

#### Alternative: Use the npm helper (registers with user scope; reads the API key from your environment)

```text
export YOUTUBE_API_KEY=YOUR_API_KEY
npm run install:claude
```

### Step 4: Restart Claude Code

Close and reopen Claude Code for the changes to take effect.

### Step 5: Verify Installation

```text
claude mcp list
```

You should see `youtube` listed with a Connected status.

---

## Features

### Transcripts & Captions (no API key needed)
- **Get Transcript** (`get_transcript`) - Timestamped transcript in any available language, paged for long videos
- **Search Transcript** (`search_transcript`) - Find where a word or phrase is said, with timestamps and context
- **Clean Transcript** (`get_clean_transcript`) - Transcript with sponsors, intros, outros, and filler removed via SponsorBlock
- **Most Replayed** (`get_most_replayed`) - The moments viewers rewatch most, from YouTube's heatmap

### Search & Discovery
- **Search Videos** (`search_videos`) - YouTube search with filters for date, duration, type, and sort order, plus optional view/like counts
- **Search Within Channel** (`search_within_channel`) - Search for videos from a specific creator
- **Get Trending Videos** (`get_trending_videos`) - YouTube's "most popular" chart by region and category
- **Get Channel Videos** (`get_channel_videos`) - A channel's uploads, newest first or by views

### Video & Channel Info
- **Video Metadata** (`get_video_metadata`) - Title, description, duration, views, likes, tags, and more
- **Extract Chapters** (`extract_chapters`) - Chapter list parsed from the video description
- **Channel Info** (`get_channel_info`) - Subscriber count, video count, description, country
- **Playlist Items** (`get_playlist_items`) - Videos in a playlist with positions and publish dates

### Analytics & Engagement
- **Video Stats** (`get_video_stats`) - Views, likes, comments, and engagement for up to 50 videos in one call
- **Calculate Engagement** (`calculate_engagement`) - Like rate, comment rate, and engagement rate from public stats
- **Video Comments** (`get_video_comments`) - Top comments with like counts and reply counts

### Utilities
- **Parse YouTube URL** (`parse_youtube_url`) - Extract video/channel/playlist IDs and timestamps from YouTube URLs

---

## Usage

Once installed, use trigger phrases to invoke YouTube tools:

| Trigger | Tool | Example |
|---------|------|---------|
| `youtube transcript` | Get Transcript | "get the youtube transcript for this video" |
| `youtube search` | Search Videos | "youtube search for React tutorials" |
| `youtube metadata` | Video Metadata | "get youtube metadata for this video" |
| `youtube channel` | Channel Info | "get youtube channel info for @ThePrimeagen" |
| `youtube playlist` | Playlist Items | "list the videos in this youtube playlist" |
| `youtube comments` | Video Comments | "get youtube comments for this video" |
| `youtube trending` | Trending Videos | "what's popular on youtube in the US?" |
| `youtube chapters` | Extract Chapters | "extract chapters from this youtube video" |
| `youtube stats` | Video Stats | "compare the views on these 5 youtube videos" |
| `youtube engagement` | Calculate Engagement | "calculate youtube engagement for this video" |
| `youtube most replayed` | Most Replayed | "show the most replayed parts of this youtube video" |
| `youtube clean transcript` | Clean Transcript | "get a clean youtube transcript without sponsors" |
| `youtube search transcript` | Search Transcript | "search the youtube transcript for 'authentication'" |

Or ask naturally:

- *"Get the transcript of this YouTube video and summarize it"*
- *"What are the most replayed parts of this video?"*
- *"Find recent videos about TypeScript on this channel"*
- *"How many views and likes does this video have?"*
- *"Get the comments on this video and summarize the sentiment"*
- *"Show me the chapters for this tutorial"*
- *"Get a clean transcript without the sponsor reads"*
- *"What's popular on YouTube in gaming right now?"*

---

## Tool Reference

List tools return one page at a time. When a response includes `nextPageToken`, pass it back as `page_token` to get the next page.

### parse_youtube_url

Parse a YouTube URL and extract identifiers. No API key needed.

**Parameters:**
- `url` (string, required) - Any YouTube URL or ID

**Supported formats:** `youtube.com/watch?v=`, `youtu.be/`, `/shorts/`, `/live/`, `/embed/`, `/v/`, `/playlist?list=`, `/channel/`, `/@handle`, `/c/`, `/user/`, `m.youtube.com`, `music.youtube.com`, URLs without `https://`, and bare video, channel, and playlist IDs and @handles. Timestamps are read from `t=`, `start=`, and `#t=`.

### get_transcript

Fetch a video's transcript as `[m:ss] text` lines. No API key needed.

**Parameters:**
- `url` (string, required) - YouTube video URL or video ID
- `lang` (string, optional) - Caption language code, e.g. `"de"` or `"pt-BR"`. `"de"` also matches `"de-DE"`, and human-made captions are preferred over auto-generated ones. Default: English if available, otherwise the video's main caption track. If the language isn't available, the error lists the ones that are.
- `timestamps` (boolean, optional) - Prefix lines with `[m:ss]` (default: `true`); `false` returns flowing text
- `start_seconds` / `end_seconds` (number, optional) - Only return captions in this time range
- `max_chars` (number, optional) - Maximum characters per response (default: `40000`, roughly 10k tokens)
- `offset` (number, optional) - Continue a long transcript: pass `nextOffset` from the previous response

**Returns:** The transcript text, the language used, whether it is auto-generated, the available languages, and `nextOffset` if the transcript was cut off.

### search_transcript

Search a video's transcript for a word or phrase. Matching is case-insensitive and works across line breaks. No API key needed.

**Parameters:**
- `url` (string, required) - YouTube video URL or video ID
- `query` (string, required) - Word or phrase to search for
- `lang` (string, optional) - Caption language code (see `get_transcript`)
- `max_matches` (number, optional) - Maximum results, 1-200 (default: `30`)

### get_clean_transcript

Fetch a transcript with sponsor reads, intros, outros, self-promotion, and filler removed via SponsorBlock. No API key needed.

**Parameters:** Same as `get_transcript`.

**Returns:** The cleaned transcript, which categories were removed, and whether SponsorBlock had data for the video.

### get_most_replayed

Get the moments viewers rewatch most. No API key needed.

**Parameters:**
- `url` (string, required) - YouTube video URL or video ID
- `include_heatmap` (boolean, optional) - Include all ~100 heatmap bins, not just the peaks (default: `true`)

**Returns:** Up to 5 distinct peaks as time ranges. The first bin is left out of the peaks because every viewer starts there.

> **Note:** YouTube only shows heatmap data on videos with enough views.

### extract_chapters

Extract chapters from a video's description using YouTube's own rules: the list starts at `0:00`, has at least 3 chapters, and times increase.

**Parameters:**
- `url` (string, required) - YouTube video URL or video ID

### search_videos

Search YouTube.

**Parameters:**
- `query` (string, required) - Search query
- `max_results` (number, optional) - Results per page, 1-50 (default: `10`)
- `order` (string, optional) - `"relevance"`, `"date"`, `"viewCount"`, `"rating"` (default: `"relevance"`)
- `duration` (string, optional) - `"short"` (<4min), `"medium"` (4-20min), `"long"` (>20min). Only with `type: "video"`
- `upload_date` (string, optional) - `"hour"`, `"day"`, `"week"`, `"month"`, `"year"`
- `type` (string, optional) - `"video"`, `"channel"`, `"playlist"` (default: `"video"`)
- `include_stats` (boolean, optional) - Add view/like/comment counts and duration to each video result (default: `false`)
- `page_token` (string, optional) - `nextPageToken` from a previous response

**Returns:** Each result has `type` and `id`. Video results also have `videoId`; playlist results have `playlistId`.

### get_video_metadata

Get detailed metadata for a YouTube video.

**Parameters:**
- `url` (string, required) - YouTube video URL or video ID

**Returns:** Title, description, channel, duration, view/like/comment counts, tags, category, thumbnails (highest resolution available), live status, AI/synthetic-media disclosure, and more. Hidden like counts and disabled comments are `null` (with `likesHidden` / `commentsDisabled` flags), not `0`.

### get_video_stats

Get statistics for many videos at once using `videos:batchGetStats`.

**Parameters:**
- `urls` (string[], required) - 1-50 YouTube video URLs or video IDs

**Returns:** For each public video: view/like/comment counts, duration, publish date, and engagement rate. Private, deleted, or unknown videos are listed under `notFound`, and inputs that aren't video URLs under `invalidUrls`.

### get_channel_info

Get YouTube channel information.

**Parameters:**
- `url` (string, required) - Channel URL, @handle, channel ID, or a legacy `/c/` or `/user/` URL

**Returns:** Title, description, subscriber/video/view counts, country, custom URL, and thumbnail. If the channel hides its subscriber count, `subscriberCount` is `null` and `subscriberCountHidden` is `true`.

> **Note:** Legacy `/c/` names usually match the channel's @handle or username, but not always. If one can't be resolved, use the channel's @handle or `/channel/UC...` URL.

### get_playlist_items

Get the videos in a YouTube playlist, one page at a time.

**Parameters:**
- `url` (string, required) - YouTube playlist URL or playlist ID
- `max_results` (number, optional) - Items per page, 1-50 (default: `25`)
- `page_token` (string, optional) - `nextPageToken` from a previous response

**Returns:** Playlist title and total `itemCount`, plus each video's position, title, channel, `publishedAt` (when the video was published), and `addedAt` (when it was added to the playlist).

### get_channel_videos

Get a channel's uploads.

**Parameters:**
- `url` (string, required) - Channel URL, @handle, or channel ID
- `max_results` (number, optional) - Videos per page, 1-50 (default: `25`)
- `order` (string, optional) - `"date"` (newest first) or `"viewCount"` (default: `"date"`). `viewCount` uses search, which costs 100 units.
- `include_stats` (boolean, optional) - Add view/like/comment counts and duration to each video (default: `false`)
- `page_token` (string, optional) - `nextPageToken` from a previous response

### get_trending_videos

Get YouTube's "most popular" chart (`chart=mostPopular`).

> **Note:** YouTube retired its general Trending page in July 2025. Since then this chart is built from the Trending Music, Movies, and Gaming charts, so results lean toward those categories.

**Parameters:**
- `region_code` (string, optional) - ISO 3166-1 alpha-2 country code (default: `"US"`)
- `category_id` (string, optional) - YouTube category ID (e.g., `"10"` for Music, `"20"` for Gaming, `"1"` for Film & Animation)
- `max_results` (number, optional) - Number of results, 1-50 (default: `10`)

### search_within_channel

Search for videos within a specific YouTube channel.

**Parameters:**
- `url` (string, required) - Channel URL, @handle, or channel ID
- `query` (string, required) - Search query
- `max_results` (number, optional) - Results per page, 1-50 (default: `10`)
- `include_stats` (boolean, optional) - Add view/like/comment counts and duration to each video (default: `false`)
- `page_token` (string, optional) - `nextPageToken` from a previous response

### get_video_comments

Fetch top-level comments from a YouTube video. Comments with an attached image or GIF include `imageUrl`.

**Parameters:**
- `url` (string, required) - YouTube video URL or video ID
- `max_results` (number, optional) - Comments per page, 1-100 (default: `20`)
- `order` (string, optional) - `"relevance"`, `"time"` (default: `"relevance"`)
- `page_token` (string, optional) - `nextPageToken` from a previous response

### calculate_engagement

Calculate engagement metrics for a YouTube video.

**Parameters:**
- `url` (string, required) - YouTube video URL or video ID

**Returns:** View, like, and comment counts, plus like rate, comment rate, and overall engagement rate. Rates are `null` when likes are hidden or comments are disabled, and a `note` explains what was left out.

---

## How It Works

This MCP server connects to Claude Code via stdio transport and provides 16 tools:

| Tool | Data Source | Needs API Key? |
|------|------------|----------------|
| `parse_youtube_url` | Local parsing | No |
| `get_transcript` | YouTube caption tracks (InnerTube) | No |
| `search_transcript` | YouTube caption tracks (InnerTube) | No |
| `get_clean_transcript` | YouTube caption tracks + SponsorBlock API | No |
| `get_most_replayed` | YouTube watch page | No |
| `extract_chapters` | YouTube Data API v3 | Yes |
| `search_videos` | YouTube Data API v3 | Yes |
| `get_video_metadata` | YouTube Data API v3 | Yes |
| `get_video_stats` | YouTube Data API v3 (`videos:batchGetStats`) | Yes |
| `get_channel_info` | YouTube Data API v3 | Yes |
| `get_playlist_items` | YouTube Data API v3 | Yes |
| `get_channel_videos` | YouTube Data API v3 | Yes |
| `get_trending_videos` | YouTube Data API v3 | Yes |
| `search_within_channel` | YouTube Data API v3 | Yes |
| `get_video_comments` | YouTube Data API v3 | Yes |
| `calculate_engagement` | YouTube Data API v3 | Yes |

> **Note:** The server starts without an API key. The 5 tools marked "No" work without one; the other 11 return an error asking for `YOUTUBE_API_KEY`.

The transcript and heatmap tools use YouTube's unofficial internal endpoints rather than the Data API, so they can break if YouTube changes those endpoints.

---

## Configuration

### Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `YOUTUBE_API_KEY` | No | — | YouTube Data API v3 key. Needed for 11 of the 16 tools. |
| `YOUTUBE_TIMEOUT` | No | `30000` | Request timeout in milliseconds (whole number, at least `1000`) |

### YouTube API Quota

Each API project gets a daily quota of **10,000 units**, reset at midnight Pacific time. Since June 2026 the quota is split into separate buckets, so running out in one doesn't block the others:

- **search:** `search_videos`, `search_within_channel`, and `get_channel_videos` with `order: "viewCount"`
- **video stats:** `get_video_stats` and every `include_stats: true`
- **main:** everything else

| Tool | Cost per call |
|------|--------------|
| `search_videos`, `search_within_channel` | 100 units (search quota) |
| `get_channel_videos` with `order: "viewCount"` | 100 units (search quota), +1 to resolve a handle |
| `get_video_stats`, `include_stats` | 1 unit (video-stats quota) |
| `get_channel_videos` with `order: "date"` | about 2 units, +1 to resolve a handle |
| `get_playlist_items` | 2 units per page |
| `get_video_metadata`, `extract_chapters`, `calculate_engagement` | 1 unit |
| `get_channel_info` | 1 unit (up to 2 for legacy `/c/` URLs) |
| `get_video_comments` | 1 unit per page |
| `get_trending_videos` | 1-2 units |

> **Tip:** Search is the most expensive. Use `get_channel_videos` with the default date order (about 2 units) instead of `search_within_channel` (100 units) when you just need recent uploads.

---

## Troubleshooting

### Fix API Key

If you entered the wrong API key, remove and reinstall:

```text
claude mcp remove youtube
```

Then reinstall using the command from Step 3.3 above (use the same scope you originally installed with).

### MCP Server Not Showing Up

Check if the server is installed:

```text
claude mcp list
```

If not listed, follow Step 3 to install it.

### Server Won't Start

A missing or wrong API key doesn't stop the server from starting; API tools report key problems when you call them. If the server won't start:

1. **Check Node.js version** (needs 20+):
   ```text
   node --version
   ```

2. **Ensure the server was built**: if `dist/index.js` is missing, run `npm install` again

3. **Check `YOUTUBE_TIMEOUT`**: if set, it must be a whole number of milliseconds, at least `1000`

### API Key Errors

If API tools say the key is invalid or the API is not enabled:
- Verify the key at [Google Cloud Console](https://console.cloud.google.com/apis/credentials)
- Make sure the **YouTube Data API v3** is enabled in the [API Library](https://console.cloud.google.com/apis/library/youtube.googleapis.com) for the key's project

### Connection Errors

1. **Check that `dist/index.js` exists**: if not, run `npm install`
2. **Verify the path is absolute** in your `claude mcp add` command
3. **Restart Claude Code** after any configuration changes

### Quota Exceeded

The error message says which quota ran out and which tools still work. Otherwise:
- Wait until midnight Pacific time (quotas reset daily)
- Use a different API key
- Prefer low-cost tools (`get_video_metadata` at 1 unit) over search tools (100 units)

### Transcript Not Available

The error message explains why: the video is unavailable, private, or age-restricted, it has no captions, or the requested language isn't available (the error lists the languages that are). If YouTube is rate-limiting your IP, wait a few minutes and try again.

### Timeout Errors

Increase the `YOUTUBE_TIMEOUT` environment variable for slow connections:
```text
claude mcp add -s user youtube -e YOUTUBE_API_KEY=YOUR_KEY -e YOUTUBE_TIMEOUT=60000 -- node /path/to/dist/index.js
```

### View Current Configuration

```text
claude mcp list
```

---

## Contributing

Pull requests welcome! Please keep it simple and beginner-friendly.

## License

MIT

---

Made for the Claude Code community
