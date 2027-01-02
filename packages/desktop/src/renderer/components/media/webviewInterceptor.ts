/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Script injected into the in-app <webview> on dom-ready to forward link
 * clicks, window.open calls, and GET form navigations to the host.
 *
 * Non-GET forms (such as POST login forms) are intentionally left untouched so
 * the browser submits them natively with their request body intact.
 */
export const WEBVIEW_CLICK_INTERCEPTOR_SCRIPT = `
        (function() {
          if (window.__webviewHostInjected) return;
          window.__webviewHostInjected = true;

          document.addEventListener('click', function(e) {
            let target = e.target;
            while (target && target.tagName !== 'A') {
              target = target.parentElement;
            }
            if (target && target.tagName === 'A') {
              const href = target.href;
              if (href && /^https?:/i.test(href)) {
                e.preventDefault();
                e.stopPropagation();
                window.postMessage({ type: '__WEBVIEW_HOST_NAVIGATE__', url: href }, '*');
              }
            }
          }, true);

          const originalOpen = window.open;
          window.open = function(url) {
            if (url && /^https?:/i.test(url)) {
              window.postMessage({ type: '__WEBVIEW_HOST_NAVIGATE__', url: url }, '*');
              return null;
            }
            return originalOpen.apply(this, arguments);
          };

          document.addEventListener('submit', function(e) {
            const form = e.target;
            if (!form) return;
            const action =
              typeof form.action === 'string'
                ? form.action
                : form.getAttribute && form.getAttribute('action');
            if (!action || !/^https?:/i.test(action)) return;
            const submitter = e.submitter;
            const method = (
              (submitter && submitter.getAttribute && submitter.getAttribute('formmethod')) ||
              (form.getAttribute && form.getAttribute('method')) ||
              (typeof form.method === 'string' ? form.method : '') ||
              'get'
            ).toLowerCase();
            if (method !== 'get') return;
            e.preventDefault();
            window.postMessage({ type: '__WEBVIEW_HOST_NAVIGATE__', url: action }, '*');
          }, true);
        })();
        true;
      `;
