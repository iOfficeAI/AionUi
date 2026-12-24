/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';

const readAppearance = (): 'light' | 'dark' =>
  document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';

/**
 * Track the document-level light/dark appearance.
 *
 * Safe outside `ThemeProvider` (unlike `useThemeContext`), which makes it
 * usable from leaf components such as the MCP App host.
 */
export const useDocumentAppearance = (): 'light' | 'dark' => {
  const [appearance, setAppearance] = useState<'light' | 'dark'>(readAppearance);

  useEffect(() => {
    const observer = new MutationObserver(() => setAppearance(readAppearance()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  return appearance;
};
