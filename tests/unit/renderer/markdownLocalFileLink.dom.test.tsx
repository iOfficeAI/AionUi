/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MarkdownView from '@/renderer/components/Markdown';
import { openExternalUrl } from '@/renderer/utils/platform';
import { ConversationProvider } from '@/renderer/hooks/context/ConversationContext';
import { Image } from '@arco-design/web-react';
import '@arco-design/web-react/lib/_util/react-19-adapter';

const copyTextMock = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const readImage = vi.hoisted(() => vi.fn().mockResolvedValue('data:image/png;base64,YWJj'));
const downloadFileFromPath = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));

vi.mock('@/renderer/components/Markdown/ShadowView', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/renderer/components/Markdown/CodeBlock', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => <code>{children}</code>,
}));

vi.mock('@/common', () => ({
  ipcBridge: { fs: { getImageBase64: { invoke: readImage } } },
}));

vi.mock('@/renderer/utils/chat/latexDelimiters', () => ({
  convertLatexDelimiters: (text: string) => text,
}));

vi.mock('@/renderer/utils/platform', () => ({
  openExternalUrl: vi.fn(),
}));

vi.mock('@/renderer/utils/ui/clipboard', () => ({
  copyText: copyTextMock,
}));

vi.mock('@/renderer/utils/file/download', () => ({ downloadFileFromPath }));

vi.mock('@icon-park/react', () => ({
  Copy: () => <span data-testid='copy-icon' />,
  LoadingTwo: () => null,
  Download: () => <span data-testid='download-icon' />,
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key,
  }),
}));

describe('MarkdownView local file links', () => {
  beforeEach(() => {
    copyTextMock.mockClear();
    readImage.mockClear();
    downloadFileFromPath.mockClear();
  });

  it.each([
    [
      String.raw`C:\Users\tester\AionUi-Dev\aionui\media-chick.png`,
      String.raw`C:\Users\tester\AionUi-Dev\aionui\media-chick.png`,
    ],
    ['C:/art%20work/media-chick.png', 'C:/art work/media-chick.png'],
    ['file:///D:/art/media-chick.png', 'D:/art/media-chick.png'],
    ['./media-chick.png', './media-chick.png'],
  ])('passes the local chat image path %s to the workspace reader', async (path, expected) => {
    render(<MarkdownView>{`![chick](${path})`}</MarkdownView>);
    await screen.findByRole('img', { name: 'chick' });
    expect(readImage).toHaveBeenCalledWith({ path: expected, workspace: undefined });
  });

  it('opens the clicked image in the lightbox without opening the sidebar or an attachment', async () => {
    const onLocalFileLink = vi.fn();
    render(
      <Image.PreviewGroup srcList={['attachment.png']}>
        <MarkdownView onLocalFileLink={onLocalFileLink}>{'![chick](C:/images/chick.png)'}</MarkdownView>
      </Image.PreviewGroup>
    );
    fireEvent.click(await screen.findByRole('img', { name: 'chick' }));
    await waitFor(() => expect(screen.getAllByAltText('chick')).toHaveLength(2));
    expect(screen.getAllByAltText('chick')[1]).toHaveAttribute('src', 'data:image/png;base64,YWJj');
    expect(onLocalFileLink).not.toHaveBeenCalled();
  });

  it('downloads the original workspace image from the lightbox toolbar', async () => {
    render(
      <ConversationProvider value={{ conversation_id: 'conv', type: 'acp', workspace: '/workspace/demo' }}>
        <MarkdownView>{'![](./assets/chart.png)'}</MarkdownView>
      </ConversationProvider>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'preview.preview' }));
    fireEvent.load(await screen.findByAltText('chart.png'));
    fireEvent.click(await screen.findByTestId('download-icon'));
    expect(downloadFileFromPath).toHaveBeenCalledWith(
      '/workspace/demo/assets/chart.png',
      'chart.png',
      '/workspace/demo'
    );
  });

  it('reports a download failure when the original file is no longer available', async () => {
    downloadFileFromPath.mockRejectedValueOnce(new Error('File not found'));
    render(<MarkdownView>{'![](C:/images/chart.png)'}</MarkdownView>);
    fireEvent.click(await screen.findByRole('button', { name: 'preview.preview' }));
    fireEvent.load(await screen.findByAltText('chart.png'));
    fireEvent.click(await screen.findByTestId('download-icon'));
    expect(await screen.findByText('acp.image.download_error')).toBeInTheDocument();
  });

  it('follows an external link instead of previewing its image', async () => {
    vi.mocked(openExternalUrl).mockResolvedValueOnce(undefined);
    render(<MarkdownView>{'[![cover](./cover.png)](https://example.com/docs)'}</MarkdownView>);
    fireEvent.click(await screen.findByRole('img', { name: 'cover' }));
    expect(openExternalUrl).toHaveBeenCalledWith('https://example.com/docs');
    expect(screen.queryByRole('button', { name: 'cover' })).toBeNull();
  });

  it('preserves the original destination of a linked image', async () => {
    const onLocalFileLink = vi.fn();
    render(<MarkdownView onLocalFileLink={onLocalFileLink}>{'[![cover](./cover.png)](/tmp/report.pdf)'}</MarkdownView>);
    fireEvent.click(await screen.findByRole('img', { name: 'cover' }));
    expect(onLocalFileLink).toHaveBeenCalledTimes(1);
    expect(onLocalFileLink).toHaveBeenCalledWith('/tmp/report.pdf', expect.anything());
  });

  it('does not add a preview button for a failed image read', async () => {
    readImage.mockResolvedValueOnce(null);
    render(<MarkdownView onLocalFileLink={vi.fn()}>{'![missing](./missing.png)'}</MarkdownView>);
    await screen.findByRole('img', { name: 'missing' });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each(['javascript:alert%281%29', 'x:unsafe', 'c:relative.png'])('rejects non-file image schemes (%s)', (url) => {
    render(<MarkdownView>{`![blocked](${url})`}</MarkdownView>);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('blocked')).toBeVisible();
  });

  it('renders local file links as app controls instead of browser anchors', () => {
    const onLocalFileLink = vi.fn();

    render(
      <MarkdownView onLocalFileLink={onLocalFileLink}>
        {'[report.xlsx](/C:/Users/Administrator/AppData/Roaming/AionUi/report.xlsx)'}
      </MarkdownView>
    );

    expect(screen.queryByRole('link')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'report.xlsx' }));
    expect(onLocalFileLink).toHaveBeenCalledWith(
      'C:/Users/Administrator/AppData/Roaming/AionUi/report.xlsx',
      expect.objectContaining({
        filePath: 'C:/Users/Administrator/AppData/Roaming/AionUi/report.xlsx',
      })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(copyTextMock).toHaveBeenCalledWith('C:/Users/Administrator/AppData/Roaming/AionUi/report.xlsx');
  });

  it('renders line references as file chips and copies the full reference', () => {
    const onLocalFileLink = vi.fn();

    render(
      <MarkdownView onLocalFileLink={onLocalFileLink}>
        {'[2026-06-19.log](C:/Users/Administrator/AppData/Roaming/AionUi/logs/2026-06-19.log:1421)'}
      </MarkdownView>
    );

    const fileButton = screen.getByRole('button', { name: /2026-06-19\.log\s+L1421/ });
    fireEvent.click(fileButton);

    expect(onLocalFileLink).toHaveBeenCalledWith(
      'C:/Users/Administrator/AppData/Roaming/AionUi/logs/2026-06-19.log',
      expect.objectContaining({
        filePath: 'C:/Users/Administrator/AppData/Roaming/AionUi/logs/2026-06-19.log',
        rawReference: 'C:/Users/Administrator/AppData/Roaming/AionUi/logs/2026-06-19.log:1421',
        line: 1421,
      })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(copyTextMock).toHaveBeenCalledWith('C:/Users/Administrator/AppData/Roaming/AionUi/logs/2026-06-19.log:1421');
  });

  it('renders line and column references as file chips and copies the full reference', () => {
    const onLocalFileLink = vi.fn();

    render(
      <MarkdownView onLocalFileLink={onLocalFileLink}>
        {'[app.log](C:/Users/Administrator/AppData/Roaming/AionUi/logs/app.log:1421:7)'}
      </MarkdownView>
    );

    const fileButton = screen.getByRole('button', { name: /app\.log\s+L1421:7/ });
    fireEvent.click(fileButton);

    expect(onLocalFileLink).toHaveBeenCalledWith(
      'C:/Users/Administrator/AppData/Roaming/AionUi/logs/app.log',
      expect.objectContaining({
        filePath: 'C:/Users/Administrator/AppData/Roaming/AionUi/logs/app.log',
        rawReference: 'C:/Users/Administrator/AppData/Roaming/AionUi/logs/app.log:1421:7',
        line: 1421,
        column: 7,
      })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(copyTextMock).toHaveBeenCalledWith('C:/Users/Administrator/AppData/Roaming/AionUi/logs/app.log:1421:7');
  });

  it('renders hash range references as file chips and copies normalized local references', () => {
    const onLocalFileLink = vi.fn();

    render(
      <MarkdownView onLocalFileLink={onLocalFileLink}>
        {'[user.js 1-260行](/Users/demo/project/user.js#L1-L260)'}
      </MarkdownView>
    );

    expect(screen.queryByRole('link', { name: /user\.js/ })).not.toBeInTheDocument();

    const fileButton = screen.getByRole('button', { name: /user\.js 1-260行\s+L1-L260/ });
    fireEvent.click(fileButton);

    expect(onLocalFileLink).toHaveBeenCalledWith(
      '/Users/demo/project/user.js',
      expect.objectContaining({
        filePath: '/Users/demo/project/user.js',
        rawReference: '/Users/demo/project/user.js#L1-L260',
        line: 1,
        endLine: 260,
      })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(copyTextMock).toHaveBeenCalledWith('/Users/demo/project/user.js#L1-L260');
  });

  it('does not render a no-op open button when no local file handler is provided', () => {
    render(<MarkdownView>{'[report.xlsx](/C:/Users/Administrator/AppData/Roaming/AionUi/report.xlsx)'}</MarkdownView>);

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'report.xlsx' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(copyTextMock).toHaveBeenCalledWith('C:/Users/Administrator/AppData/Roaming/AionUi/report.xlsx');
  });

  it('keeps ordinary http links as browser anchors', () => {
    render(<MarkdownView>{'[docs](https://aionui.com/docs)'}</MarkdownView>);

    const link = screen.getByRole('link', { name: 'docs' });
    expect(link).toHaveAttribute('href', 'https://aionui.com/docs');
  });

  it('keeps http hash links as browser anchors', () => {
    render(<MarkdownView>{'[docs](https://aionui.com/docs#L10)'}</MarkdownView>);

    const link = screen.getByRole('link', { name: 'docs' });
    expect(link).toHaveAttribute('href', 'https://aionui.com/docs#L10');
  });

  it('adds empty alt text to external raw HTML images without alt text', () => {
    const { container } = render(
      <MarkdownView allowHtml>{'<img src="https://example.com/generated.png" />'}</MarkdownView>
    );

    const image = container.querySelector('img');
    expect(image).toHaveAttribute('src', 'https://example.com/generated.png');
    expect(image).toHaveAttribute('alt', '');
  });
});
