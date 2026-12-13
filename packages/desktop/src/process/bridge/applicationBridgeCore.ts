/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Platform-agnostic application bridge handlers.
 * Safe to use in both Electron and WebUI server mode.
 * Electron-only handlers (restart, devtools, zoom, CDP) remain in applicationBridge.ts.
 */
import fs from 'node:fs/promises';
import os from 'os';
import path from 'path';
import { ipcBridge } from '@/common';
import { createSkillFileService } from '@process/services/skills';
import { getSystemDir, ProcessEnv } from '@process/utils/initStorage';
import { copyDirectoryRecursively, getConfigPath, getDataPath, resolveCliSafePath } from '@process/utils';

// Pin the launch repository in the main process. IPC callers never supply a root.
export function projectSkills(root: string) {
  const checked = async (relative: string, directory: boolean) => {
    if (
      relative.includes('\0') ||
      /[\\:]/.test(relative) ||
      relative.split('/').some((part) => !part || part === '.' || part === '..')
    ) {
      throw new Error('Invalid path');
    }
    const target = path.join(await fs.realpath(root), relative);
    if ((await fs.realpath(target)) !== target) throw new Error('Symlink not allowed');
    const stat = await fs.lstat(target);
    if (directory ? !stat.isDirectory() : !stat.isFile()) throw new Error('Invalid file type');
    return target;
  };

  async function list(dir = 'agents/skills'): Promise<ipcBridge.SkillFileNode[]> {
    const nodes: ipcBridge.SkillFileNode[] = [];
    const entries = await fs.readdir(await checked(dir, true), { withFileTypes: true });
    for (const entry of entries) {
      const relativePath = dir + '/' + entry.name;
      if (entry.isDirectory()) {
        const children = await list(relativePath);
        if (children.length) nodes.push({ name: entry.name, relativePath, type: 'directory', children });
      } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        nodes.push({ name: entry.name, relativePath, type: 'file' });
      }
    }
    return nodes;
  }

  return {
    list: () =>
      list().catch((error): ipcBridge.SkillFileNode[] => {
        if (error.code === 'ENOENT') return [];
        throw error;
      }),
    async read(relative: string) {
      if (typeof relative !== 'string' || !/\.md$/i.test(relative)) throw new Error('Expected Markdown');
      return fs.readFile(await checked(relative, false), 'utf8');
    },
  };
}

export function initApplicationBridgeCore(): void {
  const project = projectSkills(process.cwd());
  ipcBridge.fs.listProjectSkills.provider(project.list);
  ipcBridge.fs.readProjectMarkdown.provider(project.read);
  const skillFiles = createSkillFileService();
  ipcBridge.fs.listSkillFiles.provider(({ skill_location }) => skillFiles.list(skill_location));
  ipcBridge.fs.readSkillFile.provider(({ skill_location, relative_path }) =>
    skillFiles.read(skill_location, relative_path)
  );

  // application.systemInfo is served by the backend via HTTP; updateSystemInfo
  // and getPath below remain buildProvider (true IPC) because they need
  // main-process-only APIs (copyDirectoryRecursively, os.homedir()).
  ipcBridge.application.updateSystemInfo.provider(async ({ cacheDir, workDir, logDir }) => {
    const oldDir = getSystemDir();
    const safeCacheDir = resolveCliSafePath(cacheDir, getConfigPath());
    const safeWorkDir = resolveCliSafePath(workDir, getDataPath());
    const safeLogDir = logDir ? resolveCliSafePath(logDir, oldDir.logDir) : oldDir.logDir;

    if (oldDir.cacheDir !== safeCacheDir) {
      await copyDirectoryRecursively(oldDir.cacheDir, safeCacheDir);
    }
    await ProcessEnv.set('aionui.dir', { cacheDir: safeCacheDir, workDir: safeWorkDir, logDir: safeLogDir });
  });

  ipcBridge.application.getPath.provider(({ name }) => {
    // Resolve common paths without Electron
    const home = os.homedir();
    const map: Record<string, string> = {
      home,
      desktop: path.join(home, 'Desktop'),
      downloads: path.join(home, 'Downloads'),
    };
    return Promise.resolve(map[name] ?? home);
  });
}
