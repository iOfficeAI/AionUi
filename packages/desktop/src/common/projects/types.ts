export type ProjectConfig = {
  id: string;
  name: string;
  icon: string;
  pinned: boolean;
  repoPath: string;
  instructions: string;
  coordinatorModel: string;
  threadModel: string;
  autoContinueOnReset: boolean;
  accountIds: string[];
};
export type ProjectAccount = {
  id: string;
  provider: 'claude' | 'codex' | 'gemini' | 'grok';
  label: string;
  status: 'ready' | 'rate_limited' | 'error';
  usagePercent?: number;
  resetAt?: string;
};
export type ProjectThread = {
  id: string;
  projectId: string;
  title: string;
  conversationId: string;
  provider: ProjectAccount['provider'];
  model: string;
  status: 'running' | 'waiting_input' | 'rate_limited' | 'done' | 'failed';
  startedAt: string;
  prNumber?: number;
  artifacts: string[];
  lastOutput?: string;
};
export type StartProjectThread = {
  projectId: string;
  title: string;
  goal?: string;
  provider?: ProjectAccount['provider'];
  accountId?: string;
};
export type SaveProjectAccount = Pick<ProjectAccount, 'id' | 'label' | 'provider'> & { secret?: string };
