/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WEBVIEW_CLICK_INTERCEPTOR_SCRIPT } from '@/renderer/components/media/webviewInterceptor';

describe('WEBVIEW_CLICK_INTERCEPTOR_SCRIPT', () => {
  let postMessageSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    delete (window as unknown as Record<string, unknown>).__webviewHostInjected;
    document.body.innerHTML = '';
    postMessageSpy = vi.spyOn(window, 'postMessage').mockImplementation(() => {});
    // Execute the injected script in the jsdom window
    window.eval(WEBVIEW_CLICK_INTERCEPTOR_SCRIPT);
  });

  afterEach(() => {
    postMessageSpy.mockRestore();
  });

  it('lets native POST forms submit without preventDefault or host navigation', () => {
    const form = document.createElement('form');
    form.setAttribute('method', 'post');
    form.setAttribute('action', 'http://192.168.2.1/cgi-bin/luci/');
    document.body.appendChild(form);

    const event = new Event('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(postMessageSpy).not.toHaveBeenCalled();
  });

  it('lets uppercase POST forms submit natively', () => {
    const form = document.createElement('form');
    form.setAttribute('method', 'POST');
    form.setAttribute('action', 'https://example.com/login');
    document.body.appendChild(form);

    const event = new Event('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(postMessageSpy).not.toHaveBeenCalled();
  });

  it('respects formmethod="post" on the submitter button', () => {
    const form = document.createElement('form');
    form.setAttribute('method', 'get');
    form.setAttribute('action', 'https://example.com/login');
    const button = document.createElement('button');
    button.setAttribute('formmethod', 'post');
    form.appendChild(button);
    document.body.appendChild(form);

    const event = new Event('submit', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'submitter', { value: button });
    form.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(postMessageSpy).not.toHaveBeenCalled();
  });

  it('handles POST forms with an input named "method" without shadowing', () => {
    const form = document.createElement('form');
    form.setAttribute('method', 'post');
    form.setAttribute('action', 'https://example.com/submit');
    const input = document.createElement('input');
    input.name = 'method';
    input.value = 'get';
    form.appendChild(input);
    document.body.appendChild(form);

    const event = new Event('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(postMessageSpy).not.toHaveBeenCalled();
  });

  it('still intercepts GET form submissions for host navigation', () => {
    const form = document.createElement('form');
    form.setAttribute('method', 'get');
    form.setAttribute('action', 'https://example.com/search');
    document.body.appendChild(form);

    const event = new Event('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(postMessageSpy).toHaveBeenCalledWith(
      { type: '__WEBVIEW_HOST_NAVIGATE__', url: 'https://example.com/search' },
      '*'
    );
  });

  it('still intercepts anchor clicks for host navigation', () => {
    const link = document.createElement('a');
    link.href = 'https://example.com/docs';
    document.body.appendChild(link);

    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(postMessageSpy).toHaveBeenCalledWith(
      { type: '__WEBVIEW_HOST_NAVIGATE__', url: 'https://example.com/docs' },
      '*'
    );
  });
});
