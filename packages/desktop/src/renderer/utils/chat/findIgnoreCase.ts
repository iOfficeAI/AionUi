/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Returns the position in `text` of the first case-insensitive match of `keyword`, or -1.
 *
 * Lowercasing can make a text longer (`İ` becomes two code units), so a position in the
 * lowercase text can't be used in the original text directly.
 */
export const findIgnoreCase = (text: string, keyword: string): number => {
  const lowerText = text.toLowerCase();
  const matchIndex = lowerText.indexOf(keyword.toLowerCase());
  if (matchIndex <= 0 || lowerText.length === text.length) return matchIndex;

  let index = 0;
  let lowerEnd = text[0].toLowerCase().length;
  while (lowerEnd <= matchIndex) {
    index += 1;
    lowerEnd += text[index].toLowerCase().length;
  }
  return index;
};
