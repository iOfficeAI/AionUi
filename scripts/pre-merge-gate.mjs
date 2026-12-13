import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    repo: { type: 'string', default: '.' },
    profile: { type: 'string', default: 'default' },
    'allow-path': { type: 'string', multiple: true, default: [] },
    checks: { type: 'string' },
  },
});

const cwd = resolve(values.repo);
const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const forbidden = [
  /\b(?:protocols?|protokoll(?:e)?|vendors?|shops?|shopping|buy(?:ing)?|purchase|order now|kaufen|bestellen|anbieter|händler|bezugsquelle)\b/iu,
  /\b(?:no\s+risks?|keine?\s+risik(?:en|o)|risk[- ]?free|risikofrei)\b/i,
  /\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|[µμu]g|g|ml|iu|ie)\b/i,
  /\b(?:once|twice|\d+\s*(?:times|x|×|mal))\s*(?:a |per |pro )?(?:day|daily|week|weekly|tag|woche|täglich)\b/i,
  /\b(?:every|alle)\s+\d+\s*(?:hours?|days?|weeks?|stunden|tage|wochen)\b/i,
];

function guard(base, head) {
  const diff = (...options) => git('diff', '--no-ext-diff', '--no-textconv', '--no-renames', ...options, base, head, '--');
  for (const path of diff('--name-only', '-z').split('\0')) {
    if ((path === 'scripts/lib/risk-safety.mjs' || path.startsWith('src/data/')) &&
        !values['allow-path'].includes(path)) throw new Error('Protected path: ' + path);
  }
  for (const line of diff('--unified=0', '--no-color', '--output-indicator-new=>', '--text').split('\n')) {
    if (!line.startsWith('>')) continue;
    const match = forbidden.map(pattern => pattern.exec(line.slice(1))).find(Boolean);
    if (match) throw new Error('Forbidden addition: ' + match[0]);
  }
}

function ensureClean() {
  if (git('status', '--porcelain', '--untracked-files=all')) throw new Error('Dirty working tree');
  for (const state of ['MERGE_HEAD', 'rebase-apply', 'rebase-merge']) {
    if (existsSync(resolve(cwd, git('rev-parse', '--git-path', state).trim()))) {
      throw new Error('Merge or rebase in progress');
    }
  }
}

function run() {
  if (!['default', 'receptor-index'].includes(values.profile)) throw new Error('Unknown profile');
  ensureClean();
  const base = git('rev-parse', '--verify', 'refs/heads/main').trim();
  const head = git('rev-parse', '--verify', 'HEAD').trim();
  if (git('merge-base', base, head).trim() !== base) throw new Error('Rebase onto main first');
  if (values.profile === 'receptor-index') guard(base, head);

  const manifest = resolve(cwd, 'package.json');
  const scripts = existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')).scripts ?? {} : {};
  for (const name of (values.checks ?? 'typecheck,lint,test,build').split(',')) {
    if (!/^[\w][\w:.-]*$/.test(name)) throw new Error('Invalid check name');
    if (!Object.hasOwn(scripts, name)) {
      if (values.checks !== undefined) {
        throw new Error('Missing check: ' + name);
      }
      continue;
    }
    execFileSync('npm', ['run', name], { cwd, stdio: 'inherit' });
  }
  ensureClean();
  if (git('rev-parse', 'HEAD').trim() !== head || git('rev-parse', 'refs/heads/main').trim() !== base) {
    throw new Error('Git revisions changed during checks');
  }
}

try {
  run();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
