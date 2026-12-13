import { createServer } from 'node:net';
import { once } from 'node:events';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { acpConversation, assistants } from '@/common/adapter/ipcBridge';
import type { ProjectAccount } from '@/common/projects/types';

const variables = {
  claude: 'ANTHROPIC_API_KEY',
  gemini: 'GEMINI_API_KEY',
  codex: 'OPENAI_API_KEY',
  grok: 'XAI_API_KEY',
};

// Agent metadata is persisted by Core. Only register a temporary script path.
// The private pipe carries the credential directly to the ACP child at launch.
const launcher = String.raw`
const {spawn}=require('node:child_process');
const socket=require('node:net').connect(PIPE);
socket.on('connect',()=>socket.write(PROOF));
let payload='';
socket.setEncoding('utf8');
socket.on('data',chunk=>payload+=chunk);
socket.on('end',()=>{
 const {command,args,env}=JSON.parse(payload);
 payload='';
 const child=spawn(command,args,{stdio:'inherit',env:{...process.env,...env,ELECTRON_RUN_AS_NODE:undefined}});
 for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>child.kill(signal));
 child.on('exit',code=>process.exit(code??1));
});
`;

/** Bind a credential to one ACP agent without changing global overrides. */
export async function accountAgent(
  provider: ProjectAccount['provider'],
  secret: string,
  cleanup: Array<() => Promise<void>>
) {
  const agents = await acpConversation.getManagedAgents.invoke();
  const base = agents.find(
    (a) => a.agent_source === 'builtin' && a.agent_type === 'acp' && a.backend === provider && a.enabled
  );
  if (!base?.command) throw new Error('Missing ACP command');
  const dir = mkdtempSync(join(tmpdir(), 'aion-'));
  const script = join(dir, 'agent.cjs');
  const pipe = process.platform === 'win32' ? '\\\\.\\pipe\\' + randomUUID() : join(dir, 'agent.sock');
  const env: Record<string, string> = Object.fromEntries((base.env ?? []).map((e) => [e.name, e.value]));
  env[variables[provider]] = secret;
  if (provider === 'codex') env.CODEX_API_KEY = secret;
  const proof = randomUUID();
  const server = createServer((socket) => {
    socket.on('error', () => socket.destroy());
    socket.setTimeout(5000, () => socket.destroy());
    let received = '';
    socket.on('data', (chunk) => {
      received += chunk.toString();
      if (!proof.startsWith(received)) socket.destroy();
      else if (received === proof) socket.end(JSON.stringify({ command: base.command, args: base.args ?? [], env }));
    });
  });
  cleanup.push(async () => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  server.listen(pipe);
  await once(server, 'listening');
  writeFileSync(
    script,
    launcher.replace('PROOF', JSON.stringify(proof)).replace('PIPE', () => JSON.stringify(pipe)),
    { mode: 0o600 }
  );
  const name = 'Project ' + randomUUID();
  const agent = await acpConversation.createCustomAgent.invoke({
    name,
    command: process.execPath,
    args: [script],
    env: [{ name: 'ELECTRON_RUN_AS_NODE', value: '1' }],
  });
  cleanup.push(async () => {
    await acpConversation.deleteCustomAgent.invoke({ id: agent.id });
  });
  const generated = (await assistants.list.invoke()).find((a) => a.agent_id === agent.id);
  if (generated) return generated.id;
  const assistant = await assistants.create.invoke({ name, agent_id: agent.id });
  cleanup.push(async () => {
    await assistants.delete.invoke({ id: assistant.id });
  });
  return assistant.id;
}
