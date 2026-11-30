// Token Radar, model radar-2: the entrypoint (Node 22, standard library only).
//
// Reads the sealed snapshot (default /input, or --input <file|dir>), scores
// every pre-token protocol with lib/model.ts, writes the ranked board to
// /output/board.json, writes the dashboard's data to /output/data.js (beside
// dashboard/, so the dossier's 65,536-byte text still shows the dashboard's
// own source whole), copies dashboard/ and screenshots/ to /output, and
// writes /output/dossier.json last with buildDossier from
// vendor/makefun-board.ts.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|dir>
//
// The program refuses a board the gate would refuse instead of writing it,
// and it is deterministic: the same snapshot always writes the same bytes.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps: the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const DASHBOARD_BUDGET_BYTES = 64_500;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

// The dashboard's own source must fit the dossier's text whole: warn while
// there is still time to shrink it, before a single byte is written.
let dashboardBytes = 0;
for (const name of readdirSync(join(here, 'dashboard'))) {
  const path = join(here, 'dashboard', name);
  if (statSync(path).isFile()) dashboardBytes += statSync(path).size;
}
if (dashboardBytes > DASHBOARD_BUDGET_BYTES) {
  process.stderr.write(`token radar: warning: dashboard/ source is ${dashboardBytes} bytes, over the ${DASHBOARD_BUDGET_BYTES} budget: the dossier will cut it\n`);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

const dashFiles = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
  if (statSync(join(out, 'screenshots', name)).size > SCREENSHOT_CAPS.max_bytes) {
    process.stderr.write(`token radar: screenshots/${name} is over the 512 KiB cap\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
const dossier = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } });
writeFileSync(join(out, 'dossier.json'), dossier);
// Self-check the gate's own row: rebuild the dossier from what was just
// written and refuse to report success unless the bytes agree.
const rebuilt = buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } });
if (!Buffer.from(rebuilt).equals(Buffer.from(dossier))) {
  process.stderr.write('token radar: the dossier does not rebuild to the same bytes\n');
  process.exit(1);
}
const dossierText = JSON.parse(Buffer.from(dossier).toString('utf8')).text as string;
if (dossierText.includes('[Cut at') || /[1-9][0-9]* files? and [1-9][0-9]* bytes left out/.test(dossierText)) {
  process.stderr.write('token radar: warning: the dossier cut the dashboard source: the judge reads a partial page\n');
}

const top = board.slice(0, 3).map((r) => `${r.name} $${Math.round(r.implied_value_usd / 1e6)}M`).join(', ');
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${board.length - snapshot.watchlist.length} beyond the watchlist, ${radar.live_size} live set aside)\n` +
    `token radar: top 3: ${top}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dashFiles.length} files, ${dashboardBytes} bytes), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')} (${dossier.length} bytes)\n`,
);
