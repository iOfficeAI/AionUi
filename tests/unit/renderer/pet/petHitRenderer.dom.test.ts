/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * petHitRenderer is a script-style module: it grabs `#hit` and `window.petHitAPI`
 * at evaluation time and keeps mutable click state in module scope. Each test
 * re-imports a fresh copy (vi.resetModules) after installing its own DOM and
 * API mocks, so click counters from one test never leak into the next.
 */
const petHitAPIMock = {
  click: vi.fn(),
  dragStart: vi.fn(),
  dragEnd: vi.fn(),
  contextMenu: vi.fn(),
  setIgnoreMouseEvents: vi.fn(),
  onHitReset: vi.fn(),
};

type PetHitRendererModule = typeof import('@/renderer/pet/petHitRenderer');

async function importHitRenderer(): Promise<PetHitRendererModule> {
  vi.resetModules();
  document.body.innerHTML = '<div id="hit"></div>';
  window.petHitAPI = petHitAPIMock;
  return import('@/renderer/pet/petHitRenderer');
}

function hitEl(): HTMLElement {
  const el = document.getElementById('hit');
  if (!el) throw new Error('#hit element missing');
  return el;
}

const STARTUP_DELAY = 500;

function pointerDown(x: number, y: number): void {
  hitEl().dispatchEvent(new MouseEvent('pointerdown', { button: 0, clientX: x, clientY: y, bubbles: true }));
}

function pointerMove(x: number, y: number): void {
  document.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true }));
}

function pointerUp(x: number, y: number): void {
  document.dispatchEvent(new MouseEvent('pointerup', { button: 0, clientX: x, clientY: y, bubbles: true }));
}

describe('petHitRenderer click dispatch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('forwards every click immediately with an escalating count', async () => {
    await importHitRenderer();
    vi.advanceTimersByTime(STARTUP_DELAY);

    // Three clicks inside one CLICK_WINDOW — each must be dispatched the
    // moment the pointer is released, with the running count, BEFORE the
    // click-window timer classifies the burst. Waiting for the timer is
    // exactly the latency this optimisation removes.
    pointerDown(100, 100);
    pointerUp(100, 100);
    expect(petHitAPIMock.click).toHaveBeenCalledWith({ side: 'left', count: 1 });

    pointerDown(100, 100);
    pointerUp(100, 100);
    expect(petHitAPIMock.click).toHaveBeenCalledWith({ side: 'left', count: 2 });

    pointerDown(100, 100);
    pointerUp(100, 100);
    expect(petHitAPIMock.click).toHaveBeenCalledWith({ side: 'left', count: 3 });
    expect(petHitAPIMock.click).toHaveBeenCalledTimes(3);
  });

  it('classifies the clicked side from the pointer position', async () => {
    await importHitRenderer();
    vi.advanceTimersByTime(STARTUP_DELAY);

    pointerDown(100, 100);
    pointerUp(100, 100);
    expect(petHitAPIMock.click).toHaveBeenCalledWith({ side: 'left', count: 1 });

    pointerDown(900, 100);
    pointerUp(900, 100);
    expect(petHitAPIMock.click).toHaveBeenCalledWith({ side: 'right', count: 2 });
  });

  it('reports a drag instead of a click when the pointer moves past the threshold', async () => {
    await importHitRenderer();
    vi.advanceTimersByTime(STARTUP_DELAY);

    pointerDown(100, 100);
    pointerMove(130, 100);
    pointerUp(130, 100);

    expect(petHitAPIMock.dragStart).toHaveBeenCalledTimes(1);
    expect(petHitAPIMock.dragEnd).toHaveBeenCalledTimes(1);
    expect(petHitAPIMock.click).not.toHaveBeenCalled();
  });

  it('ignores clicks during the startup grace window', async () => {
    await importHitRenderer();
    // No time advanced: the startup delay is still running, so spurious
    // pointer events during window creation must not reach the main process.
    pointerDown(100, 100);
    pointerUp(100, 100);

    expect(petHitAPIMock.click).not.toHaveBeenCalled();
  });
});
