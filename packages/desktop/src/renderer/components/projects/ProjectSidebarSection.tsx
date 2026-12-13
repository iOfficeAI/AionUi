/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { Button, Input, Message } from '@arco-design/web-react';
import { Down, FolderClose, Plus, Pushpin, Right, SettingTwo } from '@icon-park/react';
import React, { useCallback, useEffect, useState } from 'react';
import ProjectSettingsModal, { createProject, projectsApi, togglePin } from './ProjectSettingsModal';
import type { Project } from './ProjectSettingsModal';

const ProjectSidebarSection: React.FC = () => {
  const [expanded, setExpanded] = useState(true);
  const [projects, setProjects] = useState<Project[]>([]);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<Project | null>(null);

  const refresh = useCallback(
    () =>
      projectsApi
        .list()
        .then((list) => setProjects(list.filter((p) => !p.archived)))
        .catch(() => setProjects([])),
    []
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const submit = async () => {
    try {
      await createProject(projectsApi, draft);
      setDraft('');
      setCreating(false);
      await refresh();
    } catch {
      Message.error('Failed to create project');
    }
  };

  const sorted = [...projects].sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const Arrow = expanded ? Down : Right;
  return (
    <>
      <Button
        type='text'
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        className='w-full !h-34px !flex !justify-start gap-8px !ps-10px !pe-8px !rd-8px !text-t-primary hover:!bg-fill-3'
      >
        <FolderClose size={16} className='size-22px flex items-center justify-center' />
        <span className='text-14px font-[500]'>Projects</span>
        <Arrow className='ms-auto' />
      </Button>
      {expanded && (
        <div className='flex flex-col gap-2px mb-4px'>
          {sorted.map((p) => (
            <div key={p.id} className='group flex items-center gap-6px h-30px ps-14px pe-6px rd-8px hover:bg-fill-3'>
              <span className='shrink-0 text-14px'>{p.icon}</span>
              <span className='flex-1 truncate text-13px text-t-primary' title={p.name}>
                {p.name}
              </span>
              <Button
                type='text'
                size='mini'
                className='!text-t-secondary hover:!text-t-primary'
                aria-label='Pin project'
                onClick={() => void togglePin(projectsApi, p).then(refresh)}
                icon={<Pushpin size={14} theme={p.pinned ? 'filled' : 'outline'} />}
              />
              <Button
                type='text'
                size='mini'
                className='!text-t-secondary hover:!text-t-primary'
                aria-label='Project settings'
                onClick={() => setEditing(p)}
                icon={<SettingTwo size={14} />}
              />
            </div>
          ))}
          {creating ? (
            <Input
              autoFocus
              size='small'
              className='!ms-10px !w-auto'
              placeholder='Project name'
              value={draft}
              onChange={setDraft}
              onPressEnter={() => void submit()}
              onBlur={() => !draft && setCreating(false)}
            />
          ) : (
            <Button
              type='text'
              onClick={() => setCreating(true)}
              className='!h-30px !flex !justify-start gap-8px !ps-14px !rd-8px !text-t-secondary hover:!bg-fill-3'
            >
              <Plus size={14} />
              <span className='text-13px'>New Project</span>
            </Button>
          )}
        </div>
      )}
      <ProjectSettingsModal
        project={editing}
        visible={!!editing}
        onClose={() => setEditing(null)}
        onChange={(p) => {
          setEditing(p);
          void refresh();
        }}
      />
    </>
  );
};

export default ProjectSidebarSection;
