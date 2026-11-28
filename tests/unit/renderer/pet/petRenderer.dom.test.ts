/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const INTERACTION_STATES = ['attention', 'poke-left', 'poke-right', 'juggling', 'happy'];
const FADE_MS = 150;
const LOAD_TIMEOUT = 3000;

let stateChangeHandler: ((state: string) => void) | undefined;

type PetRendererModule = typeof import('@/renderer/pet/petRenderer');

/**
 * petRenderer is a script-style module: it reads `window.petAPI` and starts
 * preloading interaction SVGs at evaluation time. Each test re-imports a
 * fresh copy (vi.resetModules) with its own mocks, so the SVG content cache
 * never leaks between tests.
 */
async function importPetRenderer(): Promise<PetRendererModule> {
  vi.resetModules();
  stateChangeHandler = undefined;
  document.body.innerHTML = '';
  const petAPIMock = {
    onStateChange: vi.fn((cb: (state: string) => void) => {
      stateChangeHandler = cb;
    }),
    onEyeMove: vi.fn(),
    onResize: vi.fn(),
  };
  (window as unknown as { petAPI: typeof petAPIMock }).petAPI = petAPIMock;
  return import('@/renderer/pet/petRenderer');
}

function objectElements(): HTMLObjectElement[] {
  return [...document.body.querySelectorAll('object')];
}

/** jsdom never loads object data, so give the element a fake SVG document. */
function giveSvgContent(obj: HTMLObjectElement, svg: string): void {
  Object.defineProperty(obj, 'contentDocument', {
    configurable: true,
    get: () => ({ documentElement: { outerHTML: svg } }),
  });
}

function fireLoad(obj: HTMLObjectElement): void {
  obj.dispatchEvent(new Event('load'));
}

describe('petRenderer instant reaction rendering', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('preloads every interaction state at startup and drops the probes once loaded', async () => {
    const mod = await importPetRenderer();

    const probes = objectElements();
    expect(probes.map((p) => p.getAttribute('data'))).toEqual(
      INTERACTION_STATES.map((state) => `${mod.PET_STATES_BASE_PATH}/${state}.svg`)
    );

    // A probe without contentDocument (jsdom cannot parse it) must still be
    // removed after load — the cache just stays cold for that state.
    giveSvgContent(probes[0], '<svg>attention</svg>');
    fireLoad(probes[0]);
    fireLoad(probes[1]);

    expect(objectElements()).toHaveLength(probes.length - 2);
  });

  it('renders a preloaded interaction state from memory with no cross-fade', async () => {
    const mod = await importPetRenderer();

    // Warm the cache through the startup probe for poke-left.
    const probe = objectElements().find(
      (p) => p.getAttribute('data') === `${mod.PET_STATES_BASE_PATH}/poke-left.svg`
    );
    if (!probe) throw new Error('poke-left probe missing');
    giveSvgContent(probe, '<svg>poke-left</svg>');
    fireLoad(probe);

    stateChangeHandler?.('poke-left');

    const pet = document.getElementById('pet') as HTMLObjectElement;
    expect(pet).not.toBeNull();
    // Straight from the in-memory cache — not a path URL that hits disk.
    expect(pet.getAttribute('data')).toBe(`data:image/svg+xml;utf8,${encodeURIComponent('<svg>poke-left</svg>')}`);
    // No fade on the reaction path — the swap must be instant.
    expect(pet.style.transition).toBe('none');
  });

  it('replaces the previous object immediately on a repeated interaction state', async () => {
    const mod = await importPetRenderer();

    const probe = objectElements().find(
      (p) => p.getAttribute('data') === `${mod.PET_STATES_BASE_PATH}/poke-left.svg`
    );
    if (!probe) throw new Error('poke-left probe missing');
    giveSvgContent(probe, '<svg>poke-left</svg>');
    fireLoad(probe);

    stateChangeHandler?.('poke-left');
    // The new object is the last one appended (it shares the #pet id with the
    // outgoing object until the swap completes).
    const first = objectElements().at(-1) as HTMLObjectElement;
    giveSvgContent(first, '<svg>poke-left</svg>');
    fireLoad(first);

    // Same state again — the animation must replay from a fresh object.
    stateChangeHandler?.('poke-left');
    const second = objectElements().at(-1) as HTMLObjectElement;
    expect(second).not.toBe(first);
    giveSvgContent(second, '<svg>poke-left</svg>');
    fireLoad(second);

    // Interaction swaps remove the old object at 0ms, not after the fade.
    vi.advanceTimersByTime(1);
    expect(first.isConnected).toBe(false);
    expect(second.isConnected).toBe(true);
  });

  it('keeps the cross-fade and disk path for non-interaction states', async () => {
    const mod = await importPetRenderer();

    stateChangeHandler?.('done');
    const pet = objectElements().at(-1) as HTMLObjectElement;
    expect(pet.getAttribute('data')).toBe(`${mod.PET_STATES_BASE_PATH}/done.svg`);
    expect(pet.style.transition).toBe(`opacity ${FADE_MS}ms ease-out`);

    giveSvgContent(pet, '<svg>done</svg>');
    fireLoad(pet);

    // The previous state object is only removed once the fade completed.
    stateChangeHandler?.('idle');
    const next = objectElements().at(-1) as HTMLObjectElement;
    giveSvgContent(next, '<svg>idle</svg>');
    fireLoad(next);

    vi.advanceTimersByTime(FADE_MS - 1);
    expect(pet.isConnected).toBe(true);
    vi.advanceTimersByTime(1);
    expect(pet.isConnected).toBe(false);
  });

  it('bails out silently when a state SVG never loads', async () => {
    await importPetRenderer();

    stateChangeHandler?.('thinking');
    const pet = document.getElementById('pet') as HTMLObjectElement;
    expect(pet).not.toBeNull();

    // No load event ever fires — after LOAD_TIMEOUT the pending object is
    // dropped without touching the previous state.
    vi.advanceTimersByTime(LOAD_TIMEOUT);
    expect(pet.isConnected).toBe(false);
  });
});
