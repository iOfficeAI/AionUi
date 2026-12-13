import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = 'agents/skills';
const start = '<!-- SKILLS-INDEX:START -->';
const end = '<!-- SKILLS-INDEX:END -->';
const pending = new Map();

// shortcut: flat YAML scalars and inline/block link lists only. Reject unsupported structures.
function metadata(file) {
  const block = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(readFileSync(file, 'utf8'));
  const invalid = () => { throw new Error('Invalid skill metadata in ' + file); };
  if (!block) invalid();
  function scalar(value) {
    value = value.trim();
    if (value.startsWith('"')) return JSON.parse(value);
    if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replaceAll("''", "'");
    if (/^['>|&*!]/.test(value)) invalid();
    return value;
  }
  const fields = new Map();
  let list;
  for (const line of block[1].split(/\r?\n/)) {
    if (/^\s*(#|$)/.test(line)) continue;
    const item = /^\s*-\s+(.+)$/.exec(line);
    if (item && list) {
      list.push(scalar(item[1]));
      continue;
    }
    const match = /^(name|when_to_use|links):\s*(.*)$/.exec(line);
    if (!match || fields.has(match[1])) invalid();
    const [, key, value] = match;
    list = undefined;
    if (key !== 'links') fields.set(key, scalar(value));
    else if (!value) fields.set(key, list = []);
    else {
      if (!value.startsWith('[') || !value.endsWith(']')) invalid();
      const items = value.slice(1, -1).trim();
      fields.set(key, items ? items.split(',').map(scalar) : []);
    }
  }
  const links = fields.get('links');
  if (!fields.get('name') || !fields.get('when_to_use') || !links || links.some(link => !link)) invalid();
  return { name: fields.get('name'), when: fields.get('when_to_use'), links };
}

const routes = ['| Area | Skills |', '| --- | --- |'];
for (const area of readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort()) {
  const dir = join(root, area);
  const rows = ['# ' + area, ''];
  const names = [];
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith('.md') || file === 'INDEX.md') continue;
    const { name, when, links } = metadata(join(dir, file));
    names.push(name);
    rows.push('- [' + name + '](' + encodeURIComponent(file) + ') — ' + when);
    for (const link of links) rows.push('  - [' + link + '](' + link + ')');
  }
  pending.set(join(dir, 'INDEX.md'), rows.join('\n') + '\n');
  routes.push('| [' + area + '](agents/skills/' + encodeURIComponent(area) + '/INDEX.md) | ' + names.join(', ') + ' |');
}

for (const file of ['AGENTS.md', 'RULES.md']) {
  if (file === 'RULES.md' && !existsSync(file)) continue;
  const source = readFileSync(file, 'utf8');
  if (file === 'RULES.md' && !source.includes(start) && !source.includes(end)) continue;
  const left = source.indexOf(start);
  const right = source.indexOf(end);
  if (left < 0 || right < left || left !== source.lastIndexOf(start) || right !== source.lastIndexOf(end)) {
    throw new Error('Expected one skill index block in ' + file);
  }
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  pending.set(file, source.slice(0, left + start.length) + ['', '', ...routes, '', ''].join(newline) + source.slice(right));
}

for (const [file, content] of pending) {
  if (!existsSync(file) || readFileSync(file, 'utf8') !== content) writeFileSync(file, content);
}
