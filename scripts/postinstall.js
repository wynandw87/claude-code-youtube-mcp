#!/usr/bin/env node

import { readFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const distPath = resolve(root, 'dist', 'index.js');

console.log(`
YouTube MCP Server v${version}

Setup:
  1. Get a YouTube Data API v3 key (optional for transcript-only use):
     https://console.cloud.google.com/apis/credentials

  2. Add to Claude Code:
     claude mcp add -s user youtube -e YOUTUBE_API_KEY=YOUR_KEY -- node "${distPath}"

  Or, with YOUTUBE_API_KEY exported in your shell:
     npm run install:claude
`);
