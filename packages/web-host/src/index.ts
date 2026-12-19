import type { WebHostOptions, WebHostHandle } from './types.js';

export type { AppMetadata, BackendBinaryResolver, WebHostOptions, WebHostHandle } from './types.js';
export { startStaticServer, stopStaticServer } from './static-server.js';
export type { StaticServerOptions, StaticServerHandle } from './static-server.js';

export {
  TerminalHost,
  TerminalHostError,
  resolveDefaultShell,
  TERMINAL_DEFAULT_COLS,
  TERMINAL_DEFAULT_ROWS,
} from './terminal-host.js';
export type {
  PtyModuleLike,
  PtyProcessLike,
  TerminalHostErrorCode,
  TerminalHostOptions,
  TerminalSessionInfo,
  TerminalSessionStatus,
  TerminalStreamEvent,
} from './terminal-host.js';
export { createBackendCookieValidator, createTerminalRequestHandler } from './terminal-http.js';
export type { TerminalHttpAuth, TerminalRequestHandler } from './terminal-http.js';

// Backend launcher exports (M4)
export {
  BackendStartupCancelledError,
  BackendLifecycleManager,
  buildSpawnArgs,
  buildSpawnEnv,
  findAvailablePort,
  startBackend,
  stopBackend,
} from './backend-launcher.js';
export type { BackendDirConfig, BackendLaunchOptions, BackendHandle, BackendStartOptions } from './backend-launcher.js';

/**
 * Start WebHost (main entry point).
 *
 * Orchestrates backend-launcher + static-server. web-host itself holds no
 * persistent configuration — callers (Electron main process, `bun run webui`
 * CLI) are responsible for resolving port / allowRemote from their own source
 * of truth (Electron ProcessConfig, CLI flags, env vars).
 */
export async function startWebHost(opts: WebHostOptions): Promise<WebHostHandle> {
  const { startBackend } = await import('./backend-launcher.js');
  const { startStaticServer } = await import('./static-server.js');
  const { TerminalHost } = await import('./terminal-host.js');
  const { createBackendCookieValidator, createTerminalRequestHandler } = await import('./terminal-http.js');

  // 1. Start backend (M4)
  let backendHandle;
  if (opts.backend.kind === 'ownBackend') {
    backendHandle = await startBackend({
      app: opts.app,
      resolveBackend: opts.backend.resolveBackend,
      dataDir: opts.dataDir,
      logDir: opts.logDir,
      dirs: opts.dirs,
    });
  } else {
    // useExistingBackend: create a fake handle
    backendHandle = {
      port: opts.backend.port,
      stop: async () => {
        // no-op: external backend
      },
    };
  }

  // Terminal host: shared with the desktop renderer when provided; otherwise
  // this web-host owns the PTY sessions for browser (WebUI/LAN) clients.
  const ownsTerminalHost = !opts.terminalHost;
  const terminalHost = opts.terminalHost ?? new TerminalHost();
  const terminalHandler =
    backendHandle.port > 0
      ? createTerminalRequestHandler(terminalHost, {
          validateRequest: createBackendCookieValidator(backendHandle.port),
        })
      : undefined;

  let staticHandle;
  try {
    // 2. Start static-server (M5)
    staticHandle = await startStaticServer({
      staticDir: opts.staticDir,
      backendPort: backendHandle.port,
      port: opts.port,
      allowRemote: opts.allowRemote ?? false,
      terminalHandler,
    });
  } catch (err) {
    // If static-server fails, clean up backend
    if (ownsTerminalHost) terminalHost.dispose();
    await backendHandle.stop();
    throw err;
  }

  // 3. Return combined handle
  return {
    port: staticHandle.port,
    backendPort: backendHandle.port,
    url: staticHandle.url,
    localUrl: staticHandle.localUrl,
    networkUrl: staticHandle.networkUrl,
    lanIP: staticHandle.lanIP,
    async stop() {
      await staticHandle.stop();
      if (ownsTerminalHost) terminalHost.dispose();
      await backendHandle.stop();
    },
  };
}
