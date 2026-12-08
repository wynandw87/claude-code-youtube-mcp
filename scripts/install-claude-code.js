#!/usr/bin/env node

import { execFileSync } from 'child_process';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const distPath = resolve(__dirname, '..', 'dist', 'index.js');
const apiKey = process.env.YOUTUBE_API_KEY?.trim();

// Arguments are passed as an array (no shell), so spaces or special characters
// in the install path or API key can't split arguments or run commands.
const args = ['mcp', 'add', '-s', 'user', 'youtube'];
if (apiKey) {
  args.push('-e', `YOUTUBE_API_KEY=${apiKey}`);
} else {
  console.warn('YOUTUBE_API_KEY is not set: registering without it.');
  console.warn('Only transcript, SponsorBlock, heatmap, and URL parsing tools will work until you add a key.');
}
args.push('--', 'node', distPath);

try {
  console.log('Adding YouTube MCP server to Claude Code (user scope)...');
  execFileSync('claude', args, { stdio: 'inherit' });
  console.log('YouTube MCP server added. Restart Claude Code to load it.');
} catch (error) {
  console.error('Failed to add the MCP server. You can add it manually:');
  console.error(`  claude mcp add -s user youtube -e YOUTUBE_API_KEY=YOUR_KEY -- node "${distPath}"`);
  process.exit(1);
}
