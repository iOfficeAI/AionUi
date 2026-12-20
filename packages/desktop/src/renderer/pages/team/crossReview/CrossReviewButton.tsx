import React from 'react';
import { Button, Tooltip } from '@arco-design/web-react';
import { FileSearch } from '@icon-park/react';
import { useTranslation } from 'react-i18next';

type Props = {
  disabled: boolean;
  onClick: () => void;
};

/** Fills the creation form with the cross-review recipe. */
const CrossReviewButton: React.FC<Props> = ({ disabled, onClick }) => {
  const { t } = useTranslation();
  return (
    <Tooltip
      content={t('team.crossReview.tooltip', {
        defaultValue:
          'One leader and two reviewers, read-only. Their instructions and scoring grid are written in the leader’s message box after creation.',
      })}
    >
      <Button
        type='outline'
        size='small'
        disabled={disabled}
        icon={<FileSearch theme='outline' size='14' fill='currentColor' />}
        data-testid='team-create-cross-review'
        className='!h-30px !rounded-999px !px-12px !text-13px'
        onClick={onClick}
      >
        {t('team.crossReview.name', { defaultValue: 'Cross-review' })}
      </Button>
    </Tooltip>
  );
};

export default CrossReviewButton;
