import { afterEach, describe, expect, it, vi } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';

const {
  getAioncoreRepository,
  getActionsArtifactName,
  getActionsArtifactMissingMessage,
  prepareAioncore,
} = require('../../../packages/shared-scripts/src/prepare-aioncore');

const posixFakeToolchainIt = process.platform === 'win32' ? it.skip : it;

function writeFile(filePath: string, contents = 'x') {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, contents);
}

function writeExecutable(filePath: string, contents: string) {
  writeFile(filePath, contents);
  chmodSync(filePath, 0o755);
}

function createFakeToolchain(root: string, { curlFails = false } = {}) {
  const binDir = join(root, 'bin');
  mkdirSync(binDir, { recursive: true });

  writeExecutable(
    join(binDir, 'curl'),
    curlFails
      ? '#!/usr/bin/env bash\nexit 1\n'
      : `#!/usr/bin/env bash
set -euo pipefail
out=''
while [[ $# -gt 0 ]]; do
  if [[ "$1" == '-o' ]]; then
    shift
    out="$1"
  fi
  shift || true
done
if [[ -z "$out" ]]; then
  printf '{}'
  exit 0
fi
mkdir -p "$(dirname "$out")"
printf 'archive' > "$out"
`
  );
  writeExecutable(join(binDir, 'wget'), '#!/usr/bin/env bash\nexit 1\n');
  writeExecutable(
    join(binDir, 'gh'),
    `#!/usr/bin/env bash
if [[ -n "\${FAKE_GH_LOG:-}" ]]; then
  printf '%s\\n' "$*" >> "$FAKE_GH_LOG"
fi
cat <<'JSON'
{"artifacts":[{"id":123,"name":"aioncore-manual-linux-x64","archive_download_url":"https://example.invalid/artifact.zip"}]}
JSON
`
  );
  writeExecutable(
    join(binDir, 'unzip'),
    `#!/usr/bin/env bash
set -euo pipefail
out=''
while [[ $# -gt 0 ]]; do
  if [[ "$1" == '-d' ]]; then
    shift
    out="$1"
  fi
  shift || true
done
mkdir -p "$out"
printf 'archive' > "$out/aioncore-v0.1.46-x86_64-unknown-linux-gnu.tar.gz"
`
  );
  writeExecutable(
    join(binDir, 'tar'),
    `#!/usr/bin/env bash
set -euo pipefail
out=''
while [[ $# -gt 0 ]]; do
  if [[ "$1" == '-C' ]]; then
    shift
    out="$1"
  fi
  shift || true
done
mkdir -p "$out"
cat > "$out/aioncore" <<'SH'
#!/usr/bin/env bash
exit 0
SH
chmod +x "$out/aioncore"
`
  );

  return binDir;
}

afterEach(() => {
  delete process.env.AIONUI_BACKEND_RUN_ID;
  delete process.env.AIONUI_BACKEND_REPOSITORY;
  delete process.env.FAKE_GH_LOG;
  delete process.env.AIONUI_BACKEND_LOCAL_BINARY;
  rmSync(join(tmpdir(), 'aioncore-prepare', 'v0.1.46'), { recursive: true, force: true });
  rmSync(join(tmpdir(), 'aioncore-prepare-actions', '123'), { recursive: true, force: true });
});

describe('prepare-aioncore GitHub Actions artifact resolver', () => {
  it.each([
    ['win32', 'x64', 'aioncore-manual-windows-x64'],
    ['win32', 'arm64', 'aioncore-manual-windows-arm64'],
    ['darwin', 'x64', 'aioncore-manual-macos-x64'],
    ['darwin', 'arm64', 'aioncore-manual-macos-arm64'],
    ['linux', 'x64', 'aioncore-manual-linux-x64'],
    ['linux', 'arm64', 'aioncore-manual-linux-arm64'],
  ])('maps %s-%s to %s', (platform, arch, artifactName) => {
    expect(getActionsArtifactName(platform, arch)).toBe(artifactName);
  });

  it('downloads from iOfficeAI/AionCore unless AIONUI_BACKEND_REPOSITORY names another repository', () => {
    expect(getAioncoreRepository()).toBe('iOfficeAI/AionCore');

    process.env.AIONUI_BACKEND_REPOSITORY = '  someone/AionCore  ';
    expect(getAioncoreRepository()).toBe('someone/AionCore');

    process.env.AIONUI_BACKEND_REPOSITORY = '   ';
    expect(getAioncoreRepository()).toBe('iOfficeAI/AionCore');
  });

  it.each(['someone', 'someone/AionCore/extra', 'some one/AionCore', '../AionCore'])(
    'rejects the repository override %s',
    (value) => {
      process.env.AIONUI_BACKEND_REPOSITORY = value;
      expect(() => getAioncoreRepository()).toThrow(
        `Invalid AIONUI_BACKEND_REPOSITORY [ ${value} ]: expected owner/name.`
      );
    }
  );

  posixFakeToolchainIt('lists the Actions artifacts of the repository override', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'aionui-actions-repository-'));
    const fakeBin = createFakeToolchain(tmp);
    const previousPath = process.env.PATH;
    const ghLog = join(tmp, 'gh.log');
    process.env.PATH = `${fakeBin}${delimiter}${previousPath || ''}`;
    process.env.AIONUI_BACKEND_RUN_ID = '123';
    process.env.AIONUI_BACKEND_REPOSITORY = 'someone/AionCore';
    process.env.FAKE_GH_LOG = ghLog;

    try {
      // The fake artifact has no managed resources, so preparation stops after the download.
      expect(() =>
        prepareAioncore({
          projectRoot: join(tmp, 'project'),
          platform: 'linux',
          arch: 'x64',
          version: 'v0.1.46',
        })
      ).toThrow(/managed-resources\/manifest\.json/);
      const calls = readFileSync(ghLog, 'utf8');
      expect(calls).toContain('repos/someone/AionCore/actions/runs/123/artifacts');
      expect(calls).not.toContain('iOfficeAI');
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('hides the PowerShell 7 module path from Windows PowerShell when extracting', () => {
    const childProcess = require('child_process');
    const modulePath = require.resolve('../../../packages/shared-scripts/src/prepare-aioncore');
    const execFileSync = vi.spyOn(childProcess, 'execFileSync').mockReturnValue('');
    const tmp = mkdtempSync(join(tmpdir(), 'aionui-extract-'));
    vi.stubEnv('PSModulePath', 'C:\\Program Files\\PowerShell\\7\\Modules');
    // The module binds execFileSync when it loads, so load a copy that sees the spy.
    delete require.cache[modulePath];

    try {
      require(modulePath).extractArchive(join(tmp, 'a.zip'), join(tmp, 'out'), 'win32');

      expect(execFileSync).toHaveBeenCalledTimes(1);
      const [file, args, options] = execFileSync.mock.calls[0];
      expect(file).toBe('powershell');
      expect(args.at(-1)).toContain("$ErrorActionPreference='Stop'; Expand-Archive");
      expect(Object.keys(options.env).map((key) => key.toUpperCase())).not.toContain('PSMODULEPATH');
      expect(options.env.PATH ?? options.env.Path).toBeTruthy();
    } finally {
      vi.unstubAllEnvs();
      execFileSync.mockRestore();
      delete require.cache[modulePath];
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('explains which AionCore manual artifact is missing for the requested platform', () => {
    expect(
      getActionsArtifactMissingMessage({
        runId: '27319522909',
        platform: 'win32',
        arch: 'x64',
        expectedArtifactName: 'aioncore-manual-windows-x64',
        availableArtifactNames: ['aioncore-manual-macos-arm64', 'aioncore-manual-linux-x64'],
      })
    ).toBe(
      [
        'AionCore run 27319522909 does not contain artifact [ aioncore-manual-windows-x64 ] required for [ win32-x64 ].',
        'Available artifacts: aioncore-manual-macos-arm64, aioncore-manual-linux-x64.',
        'Re-run AionCore Manual Build with platform [ windows-x64 ] or all.',
      ].join(' ')
    );
  });

  // These cases execute a temporary POSIX shell-script aioncore binary. Windows
  // coverage for contract rejection lives in the verifier/local-bundle tests.
  posixFakeToolchainIt('hard fails Actions artifact input when prepared managed resources lack contract', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'aionui-actions-gate-'));
    const fakeBin = createFakeToolchain(tmp);
    const previousPath = process.env.PATH;
    process.env.PATH = `${fakeBin}${delimiter}${previousPath || ''}`;
    process.env.AIONUI_BACKEND_RUN_ID = '123';

    try {
      expect(() =>
        prepareAioncore({
          projectRoot: join(tmp, 'project'),
          platform: 'linux',
          arch: 'x64',
          version: 'v0.1.46',
        })
      ).toThrow(/managed-resources\/manifest\.json/);
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  posixFakeToolchainIt('hard fails GitHub release download input when prepared managed resources lack contract', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'aionui-download-gate-'));
    const fakeBin = createFakeToolchain(tmp);
    const previousPath = process.env.PATH;
    process.env.PATH = `${fakeBin}${delimiter}${previousPath || ''}`;

    try {
      expect(() =>
        prepareAioncore({
          projectRoot: join(tmp, 'project'),
          platform: 'linux',
          arch: 'x64',
          version: 'v0.1.46',
        })
      ).toThrow(/managed-resources\/manifest\.json/);
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  posixFakeToolchainIt('hard fails local binary fallback when prepared managed resources lack contract', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'aionui-local-binary-gate-'));
    const localBinary = join(tmp, 'aioncore');
    writeExecutable(localBinary, '#!/usr/bin/env bash\nexit 0\n');
    const fakeBin = createFakeToolchain(tmp, { curlFails: true });
    const previousPath = process.env.PATH;
    process.env.PATH = `${fakeBin}${delimiter}${previousPath || ''}`;
    process.env.AIONUI_BACKEND_LOCAL_BINARY = localBinary;

    try {
      expect(() =>
        prepareAioncore({
          projectRoot: join(tmp, 'project'),
          platform: 'linux',
          arch: 'x64',
          version: 'v0.1.46',
        })
      ).toThrow(/managed-resources\/manifest\.json/);
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
