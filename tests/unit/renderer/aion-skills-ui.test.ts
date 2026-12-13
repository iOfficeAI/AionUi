import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { resolveSkillLink, skillBreadcrumbs } from '@/common/adapter/ipcBridge';
import { projectSkills } from '@process/bridge/applicationBridgeCore';

vi.mock('@process/utils/initStorage', () => ({}));
vi.mock('@process/utils', () => ({}));
vi.mock('@process/services/skills', () => ({}));

describe('project skills', () => {
  const skill = 'agents/skills/area/skill.md';

  it('lists live Markdown only and rejects traversal and symlink escapes', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'aion-skills-'));
    const root = join(temp, 'project');
    const api = projectSkills(root);
    try {
      expect(await api.list()).toEqual([]);
      await mkdir(join(root, 'agents/skills/area'), { recursive: true });
      await writeFile(join(root, skill), 'hello');
      await writeFile(join(root, 'agents/skills/other.txt'), 'ignored');
      await writeFile(join(temp, 'outside.md'), 'private');
      await symlink(join(temp, 'outside.md'), join(root, 'agents/skills/leak.md'));
      await symlink(temp, join(root, 'agents/skills/link'));
      expect(await api.list()).toMatchObject([{ name: 'area', children: [{ relativePath: skill }] }]);
      expect(await api.read(skill)).toBe('hello');
      for (const path of [
        '../outside.md',
        'agents/../AGENTS.md',
        '/outside.md',
        '..\\outside.md',
        'agents/skills/other.txt',
        'agents/skills/leak.md',
        'agents/skills/link/outside.md',
      ]) {
        await expect(api.read(path)).rejects.toThrow();
      }
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  });

  it('resolves sibling links and refuses escapes after decoding', () => {
    expect(resolveSkillLink(skill, './next%20file.md#here')).toBe('agents/skills/area/next file.md');
    expect(resolveSkillLink(skill, '../../../AGENTS.md')).toBe('AGENTS.md');
    for (const link of [
      '../../../../outside.md',
      '%2e%2e%2f../../../outside.md',
      '/root.md',
      'file:///root.md',
      '%ZZ.md',
      'a.js',
    ]) {
      expect(resolveSkillLink(skill, link)).toBeNull();
    }
  });

  it('goes back through area index to the repository guide', () => {
    const crumbs = skillBreadcrumbs(skill);
    expect(crumbs.map((c) => c.title)).toEqual(['AGENTS.md', 'area', 'skill.md']);
    expect(crumbs[1].path).toBe('agents/skills/area/INDEX.md');
    expect(skillBreadcrumbs(crumbs[1].path)).toEqual(crumbs.slice(0, 2));
    expect(skillBreadcrumbs(crumbs[0].path)).toEqual(crumbs.slice(0, 1));
  });
});
