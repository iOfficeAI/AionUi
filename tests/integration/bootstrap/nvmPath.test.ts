import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { appendNvmBinPaths, supplementNvmProcessPath } from '@/process/startup/nvmPath';

const join = (...entries: string[]) => entries.join(path.delimiter);

describe('appendNvmBinPaths', () => {
  it('keeps the current PATH ahead of scanned nvm bins', () => {
    expect(appendNvmBinPaths(join('/home/me/.local/bin', '/usr/bin'), ['/nvm/v20.1.0/bin'])).toBe(
      join('/home/me/.local/bin', '/usr/bin', '/nvm/v20.1.0/bin')
    );
  });

  it('skips nvm bins that are already on PATH', () => {
    const currentPath = join('/nvm/v24.0.0/bin', '/usr/bin');

    expect(appendNvmBinPaths(currentPath, ['/nvm/v24.0.0/bin'])).toBe(currentPath);
    expect(appendNvmBinPaths(currentPath, ['/nvm/v24.0.0/bin', '/nvm/v20.1.0/bin'])).toBe(
      join('/nvm/v24.0.0/bin', '/usr/bin', '/nvm/v20.1.0/bin')
    );
  });

  it('does not add an empty entry when PATH is empty', () => {
    expect(appendNvmBinPaths('', ['/nvm/v20.1.0/bin'])).toBe('/nvm/v20.1.0/bin');
  });
});

describe('supplementNvmProcessPath', () => {
  it('appends installed nvm versions after PATH, newest first', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'aionui-nvm-path-'));
    const versionsDir = path.join(root, 'versions', 'node');
    const binOf = (version: string) => path.join(versionsDir, version, 'bin');

    try {
      for (const version of ['v9.11.2', 'v20.1.0', 'v24.11.0']) {
        mkdirSync(binOf(version), { recursive: true });
      }
      mkdirSync(path.join(versionsDir, 'v18.0.0'), { recursive: true });

      const env: NodeJS.ProcessEnv = { NVM_DIR: root, PATH: join('/usr/local/bin', binOf('v20.1.0'), '/usr/bin') };

      expect(supplementNvmProcessPath(env)).toBe(
        join('/usr/local/bin', binOf('v20.1.0'), '/usr/bin', binOf('v24.11.0'), binOf('v9.11.2'))
      );
      expect(env.PATH).toBe(supplementNvmProcessPath(env));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('leaves PATH unchanged when nvm is not installed', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'aionui-nvm-path-'));

    try {
      const env: NodeJS.ProcessEnv = { NVM_DIR: root, PATH: '/usr/bin' };

      expect(supplementNvmProcessPath(env)).toBe('/usr/bin');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
