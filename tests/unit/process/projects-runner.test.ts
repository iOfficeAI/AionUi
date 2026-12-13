import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { writeFileSync } from 'node:fs';
import { WebSocketServer } from 'ws';
import { ProjectStore, testAccount } from '@process/projects/store';
import { ProjectRunner } from '@process/projects/runner';
import { initProjectsBridge } from '@process/projects';
import { bridge } from '@/common/platform/bridge';
import type { ProjectThread } from '@/common/projects/types';

const vault = vi.hoisted(() => ({
  getPath: vi.fn(),
  isEncryptionAvailable: vi.fn(() => true),
  getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptString: vi.fn((s: string) => Buffer.from(s.split('').toReversed().join(''))),
  decryptString: vi.fn((b: Buffer) => b.toString().split('').toReversed().join('')),
}));
vi.mock('electron', () => ({ app: vault, safeStorage: vault }));
const project = {
  id: 'p',
  name: 'Project',
  icon: '',
  pinned: false,
  repoPath: tmpdir(),
  instructions: 'Use TypeScript',
  threadModel: 'chosen',
  coordinatorModel: 'other',
  accountIds: ['a', 'b'],
  autoContinueOnReset: true,
};
const account = { id: 'a', provider: 'claude' as const, label: 'First', secret: 'first-key' };
let store: ProjectStore;
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'projects-test-'));
  vault.getPath.mockReturnValue(dir);
  store = new ProjectStore();
  store.save({ ...project, repoPath: dir });
});
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe('Project IPC and vault', () => {
  it('persists edits, deletes and replies to invalid requests', async () => {
    let receive = (_name: string, _data: unknown): unknown => false;
    bridge.adapter({
      on: (emitter) => {
        receive = emitter.emit.bind(emitter);
      },
      emit: (name, data) => receive(name, data),
    });
    initProjectsBridge();
    await bridge.invoke('projects:save', { ...project, name: 'Renamed' });
    expect(new ProjectStore().projects()).toEqual([{ ...project, name: 'Renamed' }]);
    expect(await bridge.invoke('projects:save', { id: 'bad' })).toMatchObject({ ok: false });
    await bridge.invoke('projects:delete', { id: 'p' });
    expect(await bridge.invoke('projects:list')).toEqual([]);
  });
  it('keeps keys encrypted across label edits and tests the actual saved key', async () => {
    store.saveAccount(account);
    store.saveAccount({ id: 'a', provider: 'claude', label: 'Edited' });
    expect(readFileSync(join(dir, 'projects.json'), 'utf8')).not.toContain(account.secret);
    expect(store.accounts()).toEqual([{ id: 'a', label: 'Edited', provider: 'claude', status: 'ready' }]);
    const probe = vi.fn(async () => new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', probe);
    expect(await testAccount(store, 'a')).toMatchObject({ status: 'error' });
    expect(probe).toHaveBeenCalledWith(
      'https://api.anthropic.com/v1/models',
      expect.objectContaining({ headers: expect.objectContaining({ 'x-api-key': account.secret }) })
    );
    expect(vault.decryptString).toHaveBeenCalledWith(vault.encryptString.mock.results[0].value);
  });
  it('fails closed without keyring encryption', () => {
    vault.isEncryptionAvailable.mockReturnValueOnce(false);
    expect(() => store.saveAccount(account)).toThrow('Keyring');
    expect(store.accounts()).toEqual([]);
  });
});

describe('native ACP dispatch', () => {
  async function backend(limited: boolean) {
    const inputs: string[] = [];
    const creates: unknown[] = [];
    const keys: string[] = [];
    const cancels: unknown[] = [];
    let count = 0;
    const server = createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      const body = raw ? JSON.parse(raw) : {};
      const reply = (data: unknown, status = 200) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data }));
      };
      if (req.method === 'DELETE') return reply({});
      if (req.url === '/api/agents/management')
        return reply([
          {
            backend: 'claude',
            enabled: true,
            agent_source: 'builtin',
            agent_type: 'acp',
            command: process.execPath,
            args: ['-p', 'process.env.ANTHROPIC_API_KEY'],
          },
        ]);
      if (req.url === '/api/agents/custom') {
        // Exercise the generated launcher with a harmless child instead of a paid CLI.

        const result = await promisify(execFile)(body.command, body.args);
        keys.push(result.stdout.trim());
        return reply({ id: 'agent' });
      }
      if (req.url === '/api/assistants')
        return reply([
          {
            id: 'assistant',
            agent_id: 'agent',
            enabled: true,
            agent: { type: 'acp', source: 'builtin', acp_backend: 'codex' },
          },
        ]);
      if (req.url === '/api/conversations') {
        creates.push(body);
        return reply({ id: 'c' + ++count });
      }
      if (req.url?.endsWith('/messages')) {
        inputs.push(body.content);
        if (limited && count === 1) return reply({}, 429);
        return reply({ turn_id: 't' });
      }
      if (req.url?.endsWith('/cancel')) {
        cancels.push(body);
        return reply({});
      }
      return reply({}, 404);
    });
    const ws = new WebSocketServer({ server });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing port');
    vi.stubGlobal('__backendPort', address.port);
    const send = (name: string, data: unknown) => {
      for (const socket of ws.clients) socket.send(JSON.stringify({ name, data }));
    };
    return {
      send,
      inputs,
      creates,
      keys,
      cancels,
      close: () => {
        for (const socket of ws.clients) socket.terminate();
        ws.close();
        server.close();
        server.closeAllConnections();
      },
    };
  }
  it('dispatches, rotates only to the same provider and attributes live output and model', async () => {
    execFileSync('git', ['init', '-q', dir]);
    const file = join(dir, 'work.txt');
    writeFileSync(file, 'original');
    execFileSync('git', ['add', 'work.txt'], { cwd: dir });
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '-qm',
        'Initial',
      ],
      { cwd: dir }
    );
    writeFileSync(file, 'change');
    store.saveAccount(account);
    store.saveAccount({ ...account, id: 'b', secret: 'second-key' });
    const core = await backend(true);
    const updates: ProjectThread[] = [];
    const runner = new ProjectRunner(store, (t) => updates.push(t));
    const thread = runner.start({ projectId: 'p', title: 'Fix', goal: 'Fix imports' });
    try {
      await vi.waitFor(() => expect(core.inputs).toHaveLength(2), { timeout: 5000 });
      expect(core.keys).toEqual(['first-key', 'second-key']);
      expect(core.creates[0]).toMatchObject({
        assistant: { id: 'assistant', conversation_overrides: { model: 'chosen' } },
        extra: { workspace: dir },
      });
      expect(core.inputs[0]).toBe('Use TypeScript\n\nFix imports');
      expect(core.inputs[1]).toContain('Continue the original goal');
      expect(core.inputs[1]).toContain('work.txt');
      expect(store.accounts()[0].status).toBe('rate_limited');
      core.send('message.stream', { conversation_id: 'c1', type: 'text', data: 'stale' });
      core.send('message.stream', {
        conversation_id: 'c2',
        type: 'acp_model_info',
        data: { current_model_id: 'actual' },
      });
      core.send('message.stream', { conversation_id: 'c2', type: 'text', data: 'fixed' });
      core.send('turn.completed', { session_id: 'c2', turn_id: 't', status: 'finished' });
      await vi.waitFor(() =>
        expect(runner.list()[0]).toMatchObject({
          status: 'done',
          provider: 'claude',
          model: 'actual',
          lastOutput: 'fixed',
          conversationId: 'c2',
        })
      );
      expect(updates.some((t) => t.status === 'running' && t.lastOutput === 'fixed')).toBe(true);
    } finally {
      runner.stop(thread.id);
      core.close();
    }
  });
  it('resumes a limited account at reset and consumes ACP config snapshots', async () => {
    store.save({ ...project, accountIds: ['a'] });
    store.saveAccount(account);
    const core = await backend(false);
    const runner = new ProjectRunner(store, () => {});
    const thread = runner.start({ projectId: 'p', title: 'Resume' });
    try {
      await vi.waitFor(() => expect(core.inputs).toHaveLength(1), { timeout: 3000 });
      core.send('message.stream', {
        conversation_id: 'c1',
        type: 'error',
        data: { message: 'usage limit', retry_after: 1 },
      });
      await vi.waitFor(() => expect(runner.list()[0].status).toBe('rate_limited'));
      await vi.waitFor(() => expect(core.inputs).toHaveLength(2), { timeout: 4000 });
      core.send('message.stream', {
        conversation_id: 'c2',
        type: 'acp_config_option',
        data: { config_options: [{ category: 'model', current_value: 'confirmed' }] },
      });
      core.send('message.stream', { conversation_id: 'c2', type: 'finish' });
      await vi.waitFor(() => expect(runner.list()[0]).toMatchObject({ status: 'done', model: 'confirmed' }));
      expect(store.accounts()[0].status).toBe('ready');
    } finally {
      runner.stop(thread.id);
      core.close();
    }
  });
  it('only waits on a real permission request and stops the acknowledged turn', async () => {
    store.save({ ...project, accountIds: [] });
    const core = await backend(false);
    const runner = new ProjectRunner(store, () => {});
    const thread = runner.start({ projectId: 'p', title: 'Fix', provider: 'codex' });
    try {
      await vi.waitFor(() => expect(core.inputs).toHaveLength(1));
      core.send('message.stream', { conversation_id: 'c1', type: 'codex_model_info', data: { model: 'codex-live' } });
      core.send('message.stream', { conversation_id: 'c1', type: 'permission' });
      await vi.waitFor(() => expect(runner.list()[0].status).toBe('waiting_input'));
      expect(runner.list()[0].model).toBe('codex-live');
      runner.stop(thread.id);
      await vi.waitFor(() => expect(core.cancels).toEqual([{ turn_id: 't' }]));
    } finally {
      runner.stop(thread.id);
      core.close();
    }
  });
});
