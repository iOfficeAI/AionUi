import { ipcBridge } from '@/common';
import { joinPath } from '@/common/chat/chatLib';
import { getAcpImageFileName } from '@/common/chat/acpToolCallOutput';
import { Button, Image, Message } from '@arco-design/web-react';
import { Download, LoadingTwo } from '@icon-park/react';
import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useConversationContextSafe } from '@renderer/hooks/context/ConversationContext';
import { iconColors } from '@/renderer/styles/colors';
import { downloadFileFromPath } from '@renderer/utils/file/download';

const LocalImageView: React.FC<{
  src: string;
  alt: string;
  className?: string;
  preview?: boolean;
}> = ({ src, alt, className, preview }) => {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState<string | null>();
  // Resolve relative image paths (e.g. ![](./chart.png)) against the conversation
  // workspace = the agent cwd, and pass it as the fs sandbox workspace. Outside a
  // conversation (settings markdown) there is no workspace, so the src is sent
  // through unchanged — matching the previous default root of ''.
  const root = useConversationContextSafe()?.workspace ?? '';

  const absolutePath = useMemo(() => {
    if (!root) return src;
    if (
      src.startsWith('http') ||
      src.startsWith('data:') ||
      src.startsWith('/') ||
      src.startsWith('file:') ||
      src.startsWith('\\') ||
      /^[A-Za-z]:/.test(src)
    ) {
      return src;
    }
    return joinPath(root, src);
  }, [src, root]);

  useEffect(() => {
    let cancelled = false;
    setUrl(undefined);
    setVisible(false);
    ipcBridge.fs.getImageBase64
      .invoke({ path: absolutePath, workspace: root || undefined })
      .then((base64) => {
        if (!cancelled) setUrl(base64);
      })
      .catch((error) => {
        if (cancelled) return;
        console.error('[LocalImageView] Failed to load image:', {
          path: absolutePath,
          error,
        });
        setUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [absolutePath, root]);
  if (url === undefined)
    return (
      <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
        <LoadingTwo
          className='loading'
          style={{ display: 'flex' }}
          theme='outline'
          size='14'
          fill={iconColors.primary}
          strokeWidth={2}
        />
        <span>{alt}</span>
      </span>
    );
  const image = <img src={url || src} alt={alt} className={className} />;
  if (!preview || !url) return image;
  const fileName = getAcpImageFileName(absolutePath);
  const download = () => {
    downloadFileFromPath(absolutePath, fileName, root || undefined).catch(() => {
      Message.error(t('acp.image.download_error'));
    });
  };
  return (
    <>
      <Button
        type='text'
        className='markdown-image-preview'
        aria-label={alt || t('preview.preview')}
        title={t('preview.preview')}
        onClick={() => setVisible(true)}
      >
        {image}
      </Button>
      {/* The message list's outer gallery tracks attachments, not inline Markdown images. */}
      {visible && (
        <Image.PreviewGroup
          srcList={[url]}
          visible
          onVisibleChange={setVisible}
          imgAttributes={{ alt: alt || fileName }}
          actions={[
            {
              key: 'download',
              name: t('acp.image.download_aria'),
              content: <Download size={16} />,
              onClick: download,
            },
          ]}
        />
      )}
    </>
  );
};

export default LocalImageView;
