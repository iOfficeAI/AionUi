/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 *
 * Locks the MODEL_PLATFORMS presentation order: the array order is what the
 * add-platform picker renders, so partner placement is part of the contract.
 */

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_PLATFORM_VALUE,
  getPlatformByValue,
  getPresetProviders,
  getProviderLogo,
  isCustomOption,
  MODEL_PLATFORMS,
  searchPlatformsByName,
} from '@renderer/utils/model/modelPlatforms';

describe('MODEL_PLATFORMS ordering', () => {
  it('keeps Custom first and pins both Moonshot entries right after it', () => {
    const values = MODEL_PLATFORMS.map((p) => p.value);
    expect(values[0]).toBe('custom');
    expect(values[1]).toBe('Moonshot');
    expect(values[2]).toBe('Moonshot-Global');
  });

  it('defaults the add-model modal platform to the first list entry', () => {
    expect(DEFAULT_PLATFORM_VALUE).toBe(MODEL_PLATFORMS[0].value);
    expect(DEFAULT_PLATFORM_VALUE).toBe('custom');
  });

  it('defines each Moonshot entry exactly once', () => {
    const moonshotEntries = MODEL_PLATFORMS.filter((p) => p.value.startsWith('Moonshot'));
    expect(moonshotEntries.map((p) => p.value)).toEqual(['Moonshot', 'Moonshot-Global']);
    expect(moonshotEntries.map((p) => p.base_url)).toEqual([
      'https://api.moonshot.cn/v1',
      'https://api.moonshot.ai/v1',
    ]);
  });
});

describe('Protoface preset discovery', () => {
  it('finds the preset by name and uses the OpenAI-compatible platform', () => {
    expect(searchPlatformsByName('pRoToFaCe')).toEqual([getPlatformByValue('Protoface')]);
    expect(getPlatformByValue('Protoface')).toMatchObject({
      name: 'Protoface',
      platform: 'custom',
      base_url: 'https://llm.protoface.com/v1',
    });
    expect(isCustomOption('Protoface')).toBe(false);
  });

  it('includes the preset in provider discovery with a bundled logo', () => {
    const preset = getPlatformByValue('Protoface');
    expect(getPresetProviders()).toContain(preset);
    expect(preset?.logo).toBeTruthy();
    expect(getProviderLogo({ base_url: 'https://llm.protoface.com/v1' })).toBe(preset?.logo);
  });

  it('does not match an unknown provider', () => {
    expect(searchPlatformsByName('not-a-provider')).toEqual([]);
    expect(getPlatformByValue('not-a-provider')).toBeUndefined();
  });
});
