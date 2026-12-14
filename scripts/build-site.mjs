#!/usr/bin/env node
/**
 * One-click static site builder for Garden Arcade (GitHub Pages / any static host).
 * Builds all 6 games with `vite build --base=./` and assembles the pure-static hub
 * + games into `.site/` with `.nojekyll`.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const SITE_DIR = path.join(ROOT, '.site');

const GAMES = [
  'frostfall-3d',
  'multiplier-pinball',
  'bolt-pop',
  'frostfall-shelter',
  'slice-greed',
  'magnet-rush-3d',
];

function run(cmd, args, cwd) {
  console.log(`\n[build-site] (${path.relative(ROOT, cwd) || '.'}) $ ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { cwd, stdio: 'inherit' });
}

fs.rmSync(SITE_DIR, { recursive: true, force: true });
fs.mkdirSync(path.join(SITE_DIR, 'games'), { recursive: true });

// 1. Copy pure-static hub files to .site/
fs.cpSync(path.join(ROOT, 'hub'), SITE_DIR, { recursive: true });
fs.writeFileSync(path.join(SITE_DIR, '.nojekyll'), '');

// 2. Build all 6 games with relative base `./` and copy dist into .site/games/<slug>/
for (const slug of GAMES) {
  const gameDir = path.join(ROOT, 'games', slug);
  const nodeModulesDir = path.join(gameDir, 'node_modules');
  if (!fs.existsSync(nodeModulesDir)) {
    run('npm', ['ci'], gameDir);
  }
  run('npx', ['tsc', '--noEmit'], gameDir);
  run('npx', ['vite', 'build', '--base=./'], gameDir);

  const distDir = path.join(gameDir, 'dist');
  const outDir = path.join(SITE_DIR, 'games', slug);
  fs.cpSync(distDir, outDir, { recursive: true });
  console.log(`[build-site] Packed ./games/${slug}/`);
}

console.log(`\n[build-site] Done! Static site assembled at ${SITE_DIR}`);
