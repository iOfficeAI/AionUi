/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Project view center column: the native AionUi chat (the route `<Outlet>`,
 * passed as children — never re-implemented, no extra planning box) framed by a
 * slim project header (name + settings trigger) and a model line under the
 * composer naming the coordinator's active agent/model.
 *
 * Layout keeps this wrapper mounted on every route (so the `<Outlet>` subtree is
 * never remounted when a project becomes active); with `projectId === null` —
 * normal chats, the start screen, mobile — it renders the children only.
 */

import { Button, Tooltip } from '@arco-design/web-react';
import { FolderOpen, Setting } from '@icon-park/react';
import React from 'react';
import { useTranslation } from 'react-i18next';

import { useCurrentConversation } from '@/renderer/pages/conversation/explorer/currentConversationStore';
import {
  conversationModelLabel,
  PROJECT_SETTINGS_EVENT,
  useProjectDetail,
  useProjectThreads,
} from './ProjectRightPanel';

export type ProjectWorkspaceViewProps = {
  projectId: string | null;
  children: React.ReactNode;
};

export const ProjectWorkspaceView: React.FC<ProjectWorkspaceViewProps> = ({ projectId, children }) => {
  const { t } = useTranslation();
  const { data: detail } = useProjectDetail(projectId);
  const { data: conversations } = useProjectThreads(projectId);
  const conversationId = useCurrentConversation();
  const coordinator = conversations?.find((conversation) => conversation.id === conversationId);
  const model = coordinator ? conversationModelLabel(coordinator) : undefined;
  const settingsLabel = t('project.workspace.settings', { defaultValue: 'Project settings' });
  const active = projectId !== null;

  return (
    <div className='flex flex-col flex-1 min-h-0 min-w-0' data-project-workspace-view={active ? projectId : undefined}>
      {active && (
        <div className='flex items-center gap-8px h-36px ps-16px pe-12px flex-shrink-0 border-b border-[var(--bg-3)]'>
          <FolderOpen size={16} className='flex text-t-secondary flex-shrink-0' />
          <span className='flex-1 min-w-0 truncate text-14px font-medium text-t-primary' data-project-name>
            {detail?.name ?? ''}
          </span>
          <Tooltip content={settingsLabel} mini position='br'>
            <Button
              type='text'
              size='small'
              aria-label={settingsLabel}
              className='flex-shrink-0 !text-t-secondary'
              icon={<Setting size={16} />}
              onClick={() => window.dispatchEvent(new CustomEvent(PROJECT_SETTINGS_EVENT, { detail: { projectId } }))}
            />
          </Tooltip>
        </div>
      )}

      {/* Native chat, untouched; stays at the same tree position either way. */}
      <div className='flex flex-col flex-1 min-h-0'>{children}</div>

      {active && model && (
        <div
          className='flex items-center justify-center h-26px pb-4px flex-shrink-0 text-12px text-t-secondary'
          data-active-model
        >
          <span className='truncate max-w-[80%]' title={model}>
            {model}
          </span>
        </div>
      )}
    </div>
  );
};

export default ProjectWorkspaceView;
