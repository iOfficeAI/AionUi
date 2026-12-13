import { Button, Collapse, Message } from '@arco-design/web-react';
import { Copy, Link } from '@icon-park/react';
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { IMcpServer } from '@/common/config/storage';
import McpServerHeader from './McpServerHeader';
import McpServerToolsList from './McpServerToolsList';
import type { McpOAuthStatus } from '@/renderer/hooks/mcp/useMcpOAuth';
import { openExternalUrl } from '@/renderer/utils/platform';
import { copyText } from '@/renderer/utils/ui/clipboard';

type McpServerItemProps = {
  server: IMcpServer;
  isCollapsed: boolean;
  isTestingConnection: boolean;
  oauthStatus?: McpOAuthStatus;
  isLoggingIn?: boolean;
  isLoggingOut?: boolean;
  /** Extension-contributed servers are read-only (no edit/delete/auth) */
  isReadOnly?: boolean;
  /** Enterprise managed-only policy: hide edit/delete while allowing auth and toggles */
  isManagedOnly?: boolean;
  onToggleCollapse: () => void;
  onTestConnection: (server: IMcpServer) => void;
  onEditServer: (server: IMcpServer) => void;
  onDeleteServer: (serverId: string) => void;
  onOAuthLogin?: (server: IMcpServer) => void;
  onOAuthLogout?: (server: IMcpServer) => void;
  onCancelOAuthLogin?: (serverId: string) => void;
  onToggleServer?: (serverId: string) => void;
};

const McpServerItem: React.FC<McpServerItemProps> = ({
  server,
  isCollapsed,
  isTestingConnection,
  oauthStatus,
  isLoggingIn,
  isLoggingOut,
  isReadOnly,
  isManagedOnly,
  onToggleCollapse,
  onTestConnection,
  onEditServer,
  onDeleteServer,
  onOAuthLogin,
  onOAuthLogout,
  onCancelOAuthLogin,
  onToggleServer,
}) => {
  const { t } = useTranslation();
  const pendingUrl = oauthStatus?.pendingAuthorizeUrl;

  const handleCopyPendingUrl = React.useCallback(async () => {
    if (!pendingUrl) return;
    try {
      await copyText(pendingUrl);
      Message.success(t('common.copySuccess'));
    } catch {
      Message.error(t('common.copyFailed'));
    }
  }, [pendingUrl, t]);

  return (
    <div className='mb-4'>
      <Collapse
        key={server.id}
        activeKey={isCollapsed ? ['1'] : []}
        onChange={onToggleCollapse}
        className='[&_div.arco-collapse-item-header-title]:flex-1'
      >
        <Collapse.Item
          header={
            <McpServerHeader
              server={server}
              isTestingConnection={isTestingConnection}
              oauthStatus={oauthStatus}
              isLoggingIn={isLoggingIn}
              isLoggingOut={isLoggingOut}
              isReadOnly={isReadOnly}
              isManagedOnly={isManagedOnly}
              onTestConnection={onTestConnection}
              onEditServer={onEditServer}
              onDeleteServer={onDeleteServer}
              onOAuthLogin={onOAuthLogin}
              onOAuthLogout={onOAuthLogout}
              onToggleServer={onToggleServer}
            />
          }
          name='1'
          className={'[&_div.arco-collapse-item-content-box]:py-3'}
        >
          <McpServerToolsList server={server} />
        </Collapse.Item>
      </Collapse>
      {pendingUrl && (
        <div
          className='mt-2 p-12px rd-8px bg-fill-2 border border-border-2 flex flex-col gap-8px text-12px'
          data-testid={`mcp-oauth-fallback-${server.id}`}
        >
          <div className='text-t-primary'>
            {oauthStatus?.popupBlocked ? t('settings.mcpOAuthPopupBlocked') : t('settings.mcpOAuthWaitingForCallback')}
          </div>
          <div className='font-mono text-12px text-t-secondary break-all select-all bg-1 px-8px py-6px rd-4px border border-border-2'>
            {pendingUrl}
          </div>
          <div className='flex items-center gap-8px flex-wrap'>
            <Button
              size='mini'
              type='primary'
              icon={<Link size='12' />}
              onClick={() => void openExternalUrl(pendingUrl)}
            >
              {t('settings.mcpOAuthOpenLink')}
            </Button>
            <Button size='mini' icon={<Copy size='12' />} onClick={() => void handleCopyPendingUrl()}>
              {t('common.copy')}
            </Button>
            {onCancelOAuthLogin && (
              <Button size='mini' type='text' onClick={() => onCancelOAuthLogin(server.id)}>
                {t('common.cancel')}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default McpServerItem;
