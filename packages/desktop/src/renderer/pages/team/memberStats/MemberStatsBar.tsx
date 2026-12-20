import React from 'react';
import { Tooltip } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { MemberStats } from './useTeamMemberStats';

type Props = {
  stats?: MemberStats;
};

/** One line under a member's header: how long it worked and how much it looked at. */
const MemberStatsBar: React.FC<Props> = ({ stats }) => {
  const { t } = useTranslation();
  if (!stats || stats.actions === 0) return null;

  const minutes = Math.round(stats.workedMs / 60_000);
  // Commands may have read files too, and nothing says which: no number beats a misleading zero.
  const filesRead = stats.filesRead === 0 && stats.commands > 0 ? '?' : stats.filesRead;
  return (
    <Tooltip
      content={t('team.stats.tooltip', {
        defaultValue:
          'Working time is estimated from the member’s activity. Files read through commands are not counted, which is how Codex reads them.',
      })}
    >
      <div
        data-testid='team-member-stats'
        className='flex h-26px shrink-0 items-center gap-12px overflow-hidden whitespace-nowrap border-b border-solid border-[color:var(--border-base)] px-12px text-12px text-t-secondary'
      >
        <span>
          {minutes < 1
            ? t('team.stats.underOneMinute', { defaultValue: 'Under 1 min' })
            : t('team.stats.minutes', { value: minutes, defaultValue: '≈ {{value}} min' })}
        </span>
        <span>{t('team.stats.actions', { value: stats.actions, defaultValue: 'Actions: {{value}}' })}</span>
        <span>{t('team.stats.filesRead', { value: filesRead, defaultValue: 'Files read: {{value}}' })}</span>
        {stats.commands > 0 && (
          <span className='truncate'>
            {t('team.stats.commands', { value: stats.commands, defaultValue: 'Commands: {{value}}' })}
          </span>
        )}
      </div>
    </Tooltip>
  );
};

export default MemberStatsBar;
