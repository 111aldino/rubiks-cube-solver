import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { solveCube } from './solver.mjs';

const inputDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';

const FALLBACK_IDS = [
  'i001', 'i002', 'i003', 'i004', 'i005',
  'i006', 'i007', 'i008', 'i009', 'i010',
];

function discoverIds() {
  try {
    const found = readdirSync(inputDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^i\d+$/.test(e.name))
      .map((e) => e.name)
      .sort();
    if (found.length > 0) return found;
  } catch {
    // Fall through to the fixed list below.
  }
  return FALLBACK_IDS;
}

for (const id of discoverIds()) {
  const cubePath = join(inputDir, id, 'cube.txt');
  if (!existsSync(cubePath)) continue;
  const raw = readFileSync(cubePath, 'utf8');
  const moves = solveCube(raw);
  mkdirSync(join(outputDir, id), { recursive: true });
  writeFileSync(join(outputDir, id, 'solution.txt'), moves.join(' '), 'utf8');
}
