import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const scripts = fileURLToPath(new URL('../../scripts/', import.meta.url));

function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'skill-gate-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  function write(path, content) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), content);
  }
  return { cwd, write };
}

test('sync preserves rules and produces identical files on a second run', t => {
  const { cwd, write } = workspace(t);
  const files = ['AGENTS.md', 'RULES.md', 'agents/skills/docs/INDEX.md'];
  const before = 'Keep this.\r\n<!-- SKILLS-INDEX:START -->';
  const after = '<!-- SKILLS-INDEX:END -->\r\nKeep this too.  ';
  for (const file of files.slice(0, 2)) write(file, before + 'old' + after);
  write('agents/skills/docs/check.md', '---\nname: Review\nwhen_to_use: "Check: copy"\nlinks:\n  - notes.txt\n---\n');
  function sync() {
    execFileSync(process.execPath, [join(scripts, 'sync-skill-index.mjs')], { cwd });
    return files.map(file => readFileSync(join(cwd, file), 'utf8'));
  }
  const first = sync();
  for (const text of first.slice(0, 2)) {
    assert.ok(text.startsWith(before) && text.endsWith(after));
    assert.ok(text.includes(files[2]));
  }
  assert.match(first[2], /Review.*check\.md.*Check: copy\n.*notes\.txt/);
  assert.deepEqual(sync(), first);
});

function repo(t) {
  const { cwd, write } = workspace(t);
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  function commit(path, content) {
    write(path, content);
    git('add', path);
    git('commit', '-m', 'fixture');
  }
  git('init', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.org');
  git('config', 'commit.gpgsign', 'false');
  commit('copy.md', 'protocol\n');
  git('switch', '-c', 'topic');
  function gate(...args) {
    const result = spawnSync(process.execPath, [
      join(scripts, 'pre-merge-gate.mjs'), '--repo', cwd, '--profile', 'receptor-index', ...args,
    ], { encoding: 'utf8' });
    return result;
  }
  return { gate, commit, git, write };
}

test('clean branch passes when a forbidden term is removed', t => {
  const { gate, commit } = repo(t);
  commit('copy.md', 'Evidence is limited.');
  const result = gate();
  assert.equal(result.status, 0, result.stderr);
});

for (const path of ['scripts/lib/risk-safety.mjs', 'src/data/nested/item.json']) {
  test('requires exact approval for ' + path, t => {
    const { gate, commit } = repo(t);
    commit(path, '{}');
    const blocked = gate('--allow-path', path + '.other');
    assert.equal(blocked.status, 1);
    assert.match(blocked.stderr, /Protected path/);
    assert.equal(gate('--allow-path', path).status, 0);
  });
}

test('path approval never exempts forbidden additions', t => {
  const { gate, commit } = repo(t);
  for (const term of ['Protocol', 'shop', 'vendor', 'buy', '5 mg daily', 'twice a day', 'no risks', 'keine Risiken']) {
    commit('src/data/item', term);
    const result = gate('--allow-path', 'src/data/item');
    assert.equal(result.status, 1, term);
    assert.match(result.stderr, /Forbidden addition/);
  }
});

test('rejects dirty worktrees and stale branches', t => {
  const { gate, write, git, commit } = repo(t);
  write('new', 'draft');
  assert.match(gate().stderr, /Dirty/);
  commit('new', 'draft');
  git('switch', 'main');
  commit('other', 'change');
  git('switch', 'topic');
  assert.match(gate().stderr, /Rebase/);
});

test('runs selected package scripts and propagates failures', t => {
  const { gate, commit } = repo(t);
  commit('package.json', JSON.stringify({ scripts: { lint: 'node -v', test: 'node -e "process.exit(2)"' } }));
  assert.equal(gate('--checks', 'lint').status, 0);
  assert.equal(gate().status, 1);
  assert.match(gate('--checks', 'build').stderr, /Missing check/);
});
