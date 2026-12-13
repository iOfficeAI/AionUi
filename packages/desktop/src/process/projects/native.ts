import { once } from 'node:events';
import WebSocket from 'ws';
import { assistants, conversation } from '@/common/adapter/ipcBridge';
import type { ProjectConfig, ProjectThread } from '@/common/projects/types';
import type { AcpSessionConfigOption } from '@/common/types/platform/acpTypes';
import { accountAgent } from './accountAgent';

export type Update = Partial<Pick<ProjectThread, 'status' | 'model' | 'lastOutput' | 'conversationId'>>;
export type Run = {
  project: ProjectConfig;
  thread: ProjectThread;
  input: string;
  secret?: string;
  signal: AbortSignal;
  update: (change: Update) => void;
};
type EventData = {
  conversation_id?: string;
  session_id?: string;
  sessionId?: string;
  turn_id?: string;
  turnId?: string;
  type?: string;
  status?: string;
  state?: string;
  detail?: string;
  replace?: boolean;
  model?: { use_model?: string; useModel?: string };
  data?:
    | string
    | {
        content?: string;
        text?: string;
        current_model_id?: string;
        model?: string;
        config_options?: AcpSessionConfigOption[];
        message?: string;
      };
  scope?: { id: string };
  status_code?: number;
  message?: string;
};

/** Subscribe before dispatch so even a short turn cannot finish between calls. */
export async function runNative({ project, thread, input, secret, signal, update }: Run) {
  const port = (globalThis as typeof globalThis & { __backendPort?: number }).__backendPort;
  if (!port) throw new Error('Core unavailable');
  const cleanup: Array<() => Promise<void>> = [];
  try {
    const assistantId = secret
      ? await accountAgent(thread.provider, secret, cleanup)
      : (await assistants.list.invoke()).find(
          (a) =>
            a.enabled &&
            a.agent?.type === 'acp' &&
            a.agent.acp_backend === thread.provider &&
            a.agent.source === 'builtin'
        )?.id;
    if (!assistantId) throw new Error('Missing assistant');
    signal.throwIfAborted();
    const { id } = await conversation.create.invoke({
      name: thread.title,
      assistant: { id: assistantId, locale: 'en-US', conversation_overrides: { model: project.threadModel } },
      extra: { workspace: project.repoPath, custom_workspace: true },
    });
    update({ conversationId: id });
    const socket = new WebSocket('ws://127.0.0.1:' + port + '/ws', { handshakeTimeout: 10000 });
    socket.on('error', () => socket.terminate());
    cleanup.push(async () => socket.close());
    await once(socket, 'open', { signal });
    let turn: string | undefined;
    let output = '';
    let finish!: (error?: Error) => void;
    const completed = new Promise<Error | undefined>((resolve) => {
      finish = resolve;
    });
    socket.on('close', () => finish(new Error('Stream closed')));
    const abort = () => finish(new Error('Stopped'));
    signal.addEventListener('abort', abort, { once: true });
    cleanup.push(async () => signal.removeEventListener('abort', abort));
    socket.on('message', (raw) => {
      let frame: { name?: string; event?: string; data?: EventData; payload?: EventData };
      try {
        frame = JSON.parse(raw.toString());
      } catch {
        return;
      }
      const name = frame?.name ?? frame?.event;
      const e: EventData = frame?.data ?? frame?.payload;
      if (!e || (e.conversation_id ?? e.session_id ?? e.sessionId ?? e.scope?.id) !== id) return;
      const eventTurn = e.turn_id ?? e.turnId;
      if (turn && eventTurn && eventTurn !== turn) return;
      if (name === 'runtime.statusChanged' && e.status_code === 429) finish(new Error('429 ' + e.message));
      if (name === 'confirmation.remove') update({ status: 'running' });
      if (name === 'turn.completed') {
        const model = e.model?.use_model || e.model?.useModel;
        if (model) update({ model });
        if (e.state === 'error' || e.state === 'stopped' || e.status === 'failed')
          finish(new Error(e.detail || 'Turn failed'));
        else if (e.state === 'ai_waiting_confirmation') update({ status: 'waiting_input' });
        else if (e.status === 'finished') finish();
      }
      if (name !== 'message.stream') return;
      const data = e.data;
      const content = typeof data === 'string' ? data : (data?.content ?? data?.text ?? data?.message);
      if (e.type === 'error' || e.status === 'error') finish(new Error(JSON.stringify(data)));
      else if (e.type === 'finish') finish();
      else if (e.type === 'codex_model_info' && typeof data === 'object' && data?.model) update({ model: data.model });
      else if (e.type === 'acp_config_option' && typeof data === 'object') {
        const options: AcpSessionConfigOption[] | undefined = Array.isArray(data) ? data : data?.config_options;
        if (Array.isArray(options)) {
          const model = options.find((option) => option?.category === 'model' || option?.id === 'model')?.current_value;
          if (model) update({ model });
        }
      } else if (e.type === 'acp_model_info' && typeof data === 'object' && data?.current_model_id)
        update({ model: data.current_model_id });
      else if (e.type === 'permission' || e.type === 'acp_permission' || e.type === 'ask_user')
        update({ status: 'waiting_input' });
      else if ((e.type === 'content' || e.type === 'text') && typeof content === 'string') {
        output = ((e.replace ? '' : output) + content).slice(-4096);
        update({ lastOutput: output, status: 'running' });
      }
    });
    signal.throwIfAborted();
    const ack = await conversation.sendMessage.invoke({ conversation_id: id, input });
    turn = ack.turn_id;
    const error = await completed;
    if (error) {
      if (turn)
        await conversation.stop.invoke({ conversation_id: id, turn_id: turn }).catch((): undefined => undefined);
      throw error;
    }
  } finally {
    for (const dispose of cleanup.toReversed())
      await dispose().catch(() => console.warn('Project agent cleanup failed'));
  }
}
