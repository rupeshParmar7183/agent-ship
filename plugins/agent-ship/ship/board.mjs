#!/usr/bin/env node
// Tiny local viewer for /ship progress. Zero dependencies, read-only, localhost only.
//   node .claude/tools/board.mjs [--port 4173]     then open http://localhost:4173
//   node .claude/tools/board.mjs --demo            open the page with sample data
// It serves exactly two things: the page, and work/status.json (written by status.mjs).
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
const args = process.argv.slice(2);
const port = Number(args[args.indexOf('--port') + 1]) || 4173;
const demo = args.includes('--demo');
const statusFile = path.join(root, 'work', 'status.json');

createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(readFileSync(path.join(here, 'board.html')));
  } else if (url === '/status.json') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(!demo && existsSync(statusFile) ? readFileSync(statusFile) : JSON.stringify({ empty: true }));
  } else {
    res.writeHead(404).end('not found');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`/ship board: http://localhost:${port}${demo ? '/?demo' : ''}   (Ctrl+C to stop)`);
});
