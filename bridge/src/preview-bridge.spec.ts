/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest';
import {
  PreviewBridge,
  a2uiBridge,
  SurfaceGroupLike,
  SurfaceInstance,
  RendererConfig,
  COMPONENT_ID_ATTRIBUTE,
  safeSerialize,
} from './index';
import {PreviewBridgeMessageType, ThemePreference} from './bridge-message';
import {createMcpFunctionsCatalog} from './mcp/v1-0-mcp-catalog';
import type {A2uiMessage} from '@a2ui/web_core/v0_9';

describe('PreviewBridge Core API Runtime', () => {
  let bridge: PreviewBridge;
  let errorSpy: ReturnType<typeof vi.spyOn>;
  let originalParent: Window;
  let originalLocation: Location;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    originalParent = window.parent;
    originalLocation = window.location;

    Object.defineProperty(window, 'parent', {
      configurable: true,
      value: {
        postMessage: vi.fn(),
      },
    });

    // Make window.location mutable for tests if needed
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {...originalLocation, search: ''},
      writable: true,
    });

    a2uiBridge.destroy(); // Cleanly disable and destroy module-level global instance
    bridge = new PreviewBridge();
    const existing = document.getElementById('a2ui-blocking-overlay');
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
  });

  afterEach(() => {
    if (errorSpy) errorSpy.mockRestore();
    vi.restoreAllMocks();
    bridge.destroy();

    const existing = document.getElementById('a2ui-blocking-overlay');
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }

    Object.defineProperty(window, 'parent', {
      configurable: true,
      value: originalParent,
    });

    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
      writable: true,
    });

    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('routes SET_BLOCKING_STATE events correctly and handles overlays', () => {
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {
          type: PreviewBridgeMessageType.SET_BLOCKING_STATE,
          payload: {blocked: true, message: 'Freezing UI'},
        },
      }),
    );

    const overlay = document.getElementById('a2ui-blocking-overlay');
    expect(overlay).not.toBeNull();
    expect(document.getElementById('a2ui-blocking-message')?.innerText).toBe('Freezing UI');
  });

  it('replaces the previous active renderer and warns when attachRenderer is invoked repeatedly', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mockGroup1 = {onSurfaceCreated: {subscribe: vi.fn()}};
    const mockGroup2 = {onSurfaceCreated: {subscribe: vi.fn()}};

    const processor1 = {processMessages: vi.fn()};
    const processor2 = {processMessages: vi.fn()};

    const conn1 = bridge.attachRenderer(processor1, {
      surfaceGroup: mockGroup1 as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
    });

    const conn2 = bridge.attachRenderer(processor2, {
      surfaceGroup: mockGroup2 as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
    });

    expect(warnSpy).toHaveBeenCalledWith(
      'PreviewBridge: A renderer is already attached. Replacing the previous renderer.',
    );
    expect(bridge['activeRenderer']?.processor).toBe(processor2);

    conn1.unsubscribe();
    conn2.unsubscribe();
  });

  it('clears the activeRenderer reference hook upon unsubscription', () => {
    const mockGroup = {
      onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
    };
    const processor = {processMessages: vi.fn()};

    const conn = bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
    });

    expect(bridge['activeRenderer']?.processor).toBe(processor);

    conn.unsubscribe();

    expect(bridge['activeRenderer']).toBeNull();
  });

  it('emits RENDERER_READY signal with supportsRenderId capability when attachRenderer is called', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');

    // Handshake should NOT be sent upon simple document load events anymore
    window.dispatchEvent(new Event('DOMContentLoaded'));
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(spy).not.toHaveBeenCalled();

    // Handshake should fire instantly upon attachRenderer() call
    const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
    const processor = {processMessages: vi.fn()};
    bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
    });

    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        type: PreviewBridgeMessageType.RENDERER_READY,
        supportsRenderId: true,
      }),
      window.location.origin,
    );
  });

  it('mounts full-viewport overlay DOM element dynamically upon SET_BLOCKING_STATE true', () => {
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {
          type: PreviewBridgeMessageType.SET_BLOCKING_STATE,
          payload: {blocked: true, message: 'Freezing UI'},
        },
      }),
    );

    const overlay = document.getElementById('a2ui-blocking-overlay');
    expect(overlay).not.toBeNull();
    expect(document.getElementById('a2ui-blocking-message')?.innerText).toBe('Freezing UI');

    const button = overlay?.querySelector('button');
    expect(button).not.toBeNull();

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.SET_BLOCKING_STATE, payload: {blocked: false}},
      }),
    );
    expect(document.getElementById('a2ui-blocking-overlay')).toBeNull();
  });

  it('emits FORCE_UNBLOCK signal upward to parent window when clicking Force Unblock button', () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.SET_BLOCKING_STATE, payload: {blocked: true}},
      }),
    );

    const button = document.querySelector('#a2ui-blocking-overlay button') as HTMLButtonElement;
    expect(button).not.toBeNull();
    button.click();

    expect(spy).toHaveBeenCalledWith(
      {type: PreviewBridgeMessageType.FORCE_UNBLOCK, payload: {}},
      window.location.origin,
    );
  });

  it('fetches catalog schema and transmits A2UI_CATALOG payload on GET_CATALOG message', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    const mockCatalog = {items: ['BasicColumn']};
    window.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify(mockCatalog),
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_CATALOG},
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(window.fetch).toHaveBeenCalledWith('catalog', expect.any(Object));
    expect(spy).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.A2UI_CATALOG,
        payload: mockCatalog,
      },
      window.location.origin,
    );
  });

  it('falls back to /catalog.json if /catalog returns HTML (SPA fallback scenario)', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    const mockCatalog = {items: ['BasicColumn']};

    window.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        text: async () => '<!doctype html><html>SPA Fallback</html>',
      })
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify(mockCatalog),
      });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_CATALOG},
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(window.fetch).toHaveBeenNthCalledWith(1, 'catalog', expect.any(Object));
    expect(window.fetch).toHaveBeenNthCalledWith(2, 'catalog.json', expect.any(Object));
    expect(spy).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.A2UI_CATALOG,
        payload: mockCatalog,
      },
      window.location.origin,
    );
  });

  it('emits A2UI_CATALOG error when both /catalog and /catalog.json return HTML', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');

    window.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        text: async () => '<!doctype html><html>SPA Fallback 1</html>',
      })
      .mockResolvedValueOnce({
        ok: true,
        text: async () => '<!doctype html><html>SPA Fallback 2</html>',
      });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_CATALOG},
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(window.fetch).toHaveBeenNthCalledWith(1, 'catalog', expect.any(Object));
    expect(window.fetch).toHaveBeenNthCalledWith(2, 'catalog.json', expect.any(Object));
    expect(spy).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.A2UI_CATALOG,
        payload: {
          error: {
            message:
              'Catalog fetch returned HTML (SPA fallback) for both catalog and catalog.json. Ensure the catalog JSON is correctly hosted and served.',
          },
        },
      },
      window.location.origin,
    );
  });

  it('falls back to /catalog.json if /catalog returns HTML with irregular doctype spacing', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    const mockCatalog = {items: ['IrregularSpacing']};

    window.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        text: async () => '<!doctype   html><html>SPA Fallback</html>',
      })
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify(mockCatalog),
      });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_CATALOG},
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(window.fetch).toHaveBeenNthCalledWith(1, 'catalog', expect.any(Object));
    expect(window.fetch).toHaveBeenNthCalledWith(2, 'catalog.json', expect.any(Object));
    expect(spy).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.A2UI_CATALOG,
        payload: mockCatalog,
      },
      window.location.origin,
    );
  });

  it('transmits A2UI_CATALOG error payload on failed GET_CATALOG fetch', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    window.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_CATALOG},
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(spy).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.A2UI_CATALOG,
        payload: {
          error: {message: 'Catalog fetch failed with status: 500'},
        },
      },
      window.location.origin,
    );
  });

  it('serves registered catalog from configuration setup in-memory, bypassing fetch', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    window.fetch = vi.fn();

    const mockCatalog = {items: ['InMemoryComponent']};
    const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
    const processor = {processMessages: vi.fn()};

    bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
      catalogJson: mockCatalog,
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_CATALOG},
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(window.fetch).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.A2UI_CATALOG,
        payload: mockCatalog,
      },
      window.location.origin,
    );
  });

  describe('catalog requests across renderer lifecycles', () => {
    it('does not start an HTML fallback after the renderer attaches its catalog', async () => {
      vi.useFakeTimers();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const postMessage = vi.spyOn(window.parent, 'postMessage');
      let completeText!: (text: string) => void;
      const pendingText = new Promise<string>(resolve => {
        completeText = resolve;
      });
      const response = new Response();
      vi.spyOn(response, 'text').mockReturnValue(pendingText);
      window.fetch = vi.fn<typeof window.fetch>().mockResolvedValue(response);
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {type: PreviewBridgeMessageType.GET_CATALOG},
        }),
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(response.text).toHaveBeenCalledOnce();

      bridge.attachRenderer(
        {processMessages: vi.fn()},
        {
          surfaceGroup: {onSurfaceCreated: {subscribe: () => ({unsubscribe: vi.fn()})}},
          onSurfaceReady: vi.fn(),
          catalogJson: {catalogId: 'inline-catalog'},
        },
      );
      completeText('<!doctype html><html>SPA fallback</html>');
      await vi.runAllTimersAsync();

      expect(window.fetch).toHaveBeenCalledExactlyOnceWith('catalog', expect.any(Object));
      // The host's request is still unanswered, so it gets the attached renderer's catalog.
      expect(
        postMessage.mock.calls.filter(
          ([message]) => message.type === PreviewBridgeMessageType.A2UI_CATALOG,
        ),
      ).toEqual([
        [
          {
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload: expect.objectContaining({catalogId: 'inline-catalog'}),
          },
          window.location.origin,
        ],
      ]);
    });

    it.each([
      {startAttached: false, responseStatus: 200},
      {startAttached: false, responseStatus: 404},
      {startAttached: true, responseStatus: 200},
      {startAttached: true, responseStatus: 404},
    ])(
      'ignores a stale $responseStatus response after attachment (previous renderer: $startAttached)',
      async ({startAttached, responseStatus}) => {
        vi.useFakeTimers();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const postMessage = vi.spyOn(window.parent, 'postMessage');
        const surfaceGroup: SurfaceGroupLike = {
          onSurfaceCreated: {subscribe: () => ({unsubscribe: vi.fn()})},
        };
        let completeFetch!: () => void;
        const pendingFetch = new Promise<void>(resolve => {
          completeFetch = resolve;
        });
        window.fetch = vi.fn<typeof window.fetch>().mockImplementation(async () => {
          await pendingFetch;
          return new Response(JSON.stringify({catalogId: 'stale-catalog'}), {
            status: responseStatus,
          });
        });
        const requestCatalog = () => {
          window.dispatchEvent(
            new MessageEvent('message', {
              source: window.parent,
              origin: window.location.origin,
              data: {type: PreviewBridgeMessageType.GET_CATALOG},
            }),
          );
        };
        if (startAttached) {
          bridge.attachRenderer(
            {processMessages: vi.fn()},
            {surfaceGroup, onSurfaceReady: vi.fn()},
          );
        }
        requestCatalog();
        expect(window.fetch).toHaveBeenCalledOnce();

        const catalog = {catalogId: 'current-catalog', components: {}};
        const onCatalogResolved = vi.fn();
        bridge.attachRenderer(
          {processMessages: vi.fn()},
          {surfaceGroup, onSurfaceReady: vi.fn(), catalogJson: catalog, onCatalogResolved},
        );
        requestCatalog();
        await vi.advanceTimersByTimeAsync(0);
        completeFetch();
        await vi.runAllTimersAsync();

        const catalogMessages = postMessage.mock.calls.filter(
          ([message]) => message.type === PreviewBridgeMessageType.A2UI_CATALOG,
        );
        expect(catalogMessages).toEqual([
          [
            {
              type: PreviewBridgeMessageType.A2UI_CATALOG,
              payload: expect.objectContaining({catalogId: 'current-catalog'}),
            },
            window.location.origin,
          ],
        ]);
        expect(onCatalogResolved).toHaveBeenCalledExactlyOnceWith('current-catalog');
      },
    );

    it("answers with the new renderer's catalog when the renderer changes mid-fetch", async () => {
      vi.useFakeTimers();
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const postMessage = vi.spyOn(window.parent, 'postMessage');
      const surfaceGroup: SurfaceGroupLike = {
        onSurfaceCreated: {subscribe: () => ({unsubscribe: vi.fn()})},
      };
      let completeFetch!: () => void;
      const pendingFetch = new Promise<void>(resolve => {
        completeFetch = resolve;
      });
      window.fetch = vi.fn<typeof window.fetch>().mockImplementation(async () => {
        await pendingFetch;
        return new Response(JSON.stringify({catalogId: 'stale-catalog'}));
      });
      bridge.attachRenderer({processMessages: vi.fn()}, {surfaceGroup, onSurfaceReady: vi.fn()});
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {type: PreviewBridgeMessageType.GET_CATALOG},
        }),
      );

      // The host still waits for the first reply, so it doesn't request again when
      // the replacement renderer announces itself.
      const catalog = {catalogId: 'current-catalog', components: {}};
      bridge.attachRenderer(
        {processMessages: vi.fn()},
        {surfaceGroup, onSurfaceReady: vi.fn(), catalogJson: catalog},
      );
      completeFetch();
      await vi.runAllTimersAsync();

      expect(
        postMessage.mock.calls.filter(
          ([message]) => message.type === PreviewBridgeMessageType.A2UI_CATALOG,
        ),
      ).toEqual([
        [
          {
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload: expect.objectContaining({catalogId: 'current-catalog'}),
          },
          window.location.origin,
        ],
      ]);
      expect(warn).toHaveBeenCalledWith(
        "PreviewBridge: The renderer changed while its catalog was loading. Requesting the new renderer's catalog.",
      );
    });

    it.each(['detach', 'destroy'] as const)(
      'does not publish an in-flight catalog after %s',
      async lifecycle => {
        vi.useFakeTimers();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const postMessage = vi.spyOn(window.parent, 'postMessage');
        const connection = bridge.attachRenderer(
          {processMessages: vi.fn()},
          {
            surfaceGroup: {onSurfaceCreated: {subscribe: () => ({unsubscribe: vi.fn()})}},
            onSurfaceReady: vi.fn(),
            catalogJson: {catalogId: 'detached-catalog'},
          },
        );
        window.dispatchEvent(
          new MessageEvent('message', {
            source: window.parent,
            origin: window.location.origin,
            data: {type: PreviewBridgeMessageType.GET_CATALOG},
          }),
        );
        if (lifecycle === 'detach') {
          connection.unsubscribe();
        } else {
          bridge.destroy();
        }
        await vi.runAllTimersAsync();

        expect(
          postMessage.mock.calls.filter(
            ([message]) => message.type === PreviewBridgeMessageType.A2UI_CATALOG,
          ),
        ).toEqual([]);
        // A detached renderer leaves the request for the next renderer to answer, so
        // it's reported. A destroyed bridge has stopped listening, so there's no one
        // to report to.
        const owed =
          'PreviewBridge: The renderer detached while its catalog was loading. The next renderer to attach will send its catalog.';
        if (lifecycle === 'detach') {
          expect(warn).toHaveBeenCalledWith(owed);
        } else {
          expect(warn).not.toHaveBeenCalledWith(owed);
        }
      },
    );

    it("answers with the next renderer's catalog when a renderer detaches mid-request", async () => {
      vi.useFakeTimers();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const postMessage = vi.spyOn(window.parent, 'postMessage');
      const surfaceGroup: SurfaceGroupLike = {
        onSurfaceCreated: {subscribe: () => ({unsubscribe: vi.fn()})},
      };
      const catalogMessages = () =>
        postMessage.mock.calls.filter(
          ([message]) => message.type === PreviewBridgeMessageType.A2UI_CATALOG,
        );
      // A React StrictMode double mount or a hot swap detaches the first renderer
      // before the second one attaches.
      const first = bridge.attachRenderer(
        {processMessages: vi.fn()},
        {surfaceGroup, onSurfaceReady: vi.fn(), catalogJson: {catalogId: 'first-catalog'}},
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {type: PreviewBridgeMessageType.GET_CATALOG},
        }),
      );
      first.unsubscribe();
      await vi.runAllTimersAsync();
      expect(catalogMessages()).toEqual([]);

      // The host ignores the second renderer's RENDERER_READY while it waits, so
      // it never asks again.
      const catalog = {catalogId: 'second-catalog', components: {}};
      bridge.attachRenderer(
        {processMessages: vi.fn()},
        {surfaceGroup, onSurfaceReady: vi.fn(), catalogJson: catalog},
      );
      await vi.runAllTimersAsync();
      expect(catalogMessages()).toEqual([
        [
          {
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload: expect.objectContaining({catalogId: 'second-catalog'}),
          },
          window.location.origin,
        ],
      ]);

      // Once answered, the request is not answered again.
      bridge.attachRenderer(
        {processMessages: vi.fn()},
        {surfaceGroup, onSurfaceReady: vi.fn(), catalogJson: {catalogId: 'third-catalog'}},
      );
      await vi.runAllTimersAsync();
      expect(catalogMessages()).toHaveLength(1);
    });
  });

  it('responds with COMPONENT_USAGES containing usages from getComponentUsages callback (async)', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    const mockUsages = {
      Button: {usage: [{id: 'target', component: 'Button', text: 'Click me'}]},
    };
    const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
    const processor = {processMessages: vi.fn()};

    bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
      getComponentUsages: async () => mockUsages,
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_COMPONENT_USAGES},
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(spy).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.COMPONENT_USAGES,
        payload: mockUsages,
      },
      window.location.origin,
    );
  });

  it('responds with COMPONENT_USAGES containing empty object if getComponentUsages is missing', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
    const processor = {processMessages: vi.fn()};

    bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_COMPONENT_USAGES},
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(spy).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.COMPONENT_USAGES,
        payload: {},
      },
      window.location.origin,
    );
  });

  it('responds with COMPONENT_USAGES containing empty object if getComponentUsages throws an error', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
    const processor = {processMessages: vi.fn()};

    bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
      getComponentUsages: () => {
        throw new Error('Callback failed');
      },
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_COMPONENT_USAGES},
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(spy).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.COMPONENT_USAGES,
        payload: {},
      },
      window.location.origin,
    );
    expect(errorSpy).toHaveBeenCalledWith(
      'PreviewBridge: Error invoking getComponentUsages:',
      expect.any(Error),
    );
    errorSpy.mockRestore();
  });

  it('responds with DEMOS containing demos from getDemos callback (async)', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    const mockDemos = [
      {
        id: 'flight-status',
        name: 'Flight Status',
        description: 'Example of flight status demonstrating date formatting.',
        a2ui: [{version: 'v0.9', createSurface: {surfaceId: 's', catalogId: 'c'}}],
      },
    ];
    const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
    const processor = {processMessages: vi.fn()};

    bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
      getDemos: async () => mockDemos,
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_DEMOS},
      }),
    );

    await vi.waitFor(() =>
      expect(spy).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.DEMOS,
          payload: mockDemos,
        },
        window.location.origin,
      ),
    );
  });

  it('responds with DEMOS containing an empty array if getDemos is missing', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
    const processor = {processMessages: vi.fn()};

    bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_DEMOS},
      }),
    );

    await vi.waitFor(() =>
      expect(spy).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.DEMOS,
          payload: [],
        },
        window.location.origin,
      ),
    );
  });

  it('responds with DEMOS containing an explicit failure if getDemos throws', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
    const processor = {processMessages: vi.fn()};

    bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
      getDemos: () => {
        throw new Error('Callback failed');
      },
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_DEMOS},
      }),
    );

    await vi.waitFor(() =>
      expect(spy).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.DEMOS,
          payload: {error: 'DEMOS_PROVIDER_FAILED'},
        },
        window.location.origin,
      ),
    );
    expect(errorSpy).toHaveBeenCalledWith(
      'PreviewBridge: Error invoking getDemos:',
      expect.any(Error),
    );
    errorSpy.mockRestore();
  });

  it('triggers onCatalogResolved callback when createSurface command contains catalogId', async () => {
    const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
    const processor = {processMessages: vi.fn()};
    const onCatalogResolved = vi.fn();

    bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
      onCatalogResolved,
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {
          type: PreviewBridgeMessageType.RENDER_A2UI,
          payload: [
            {
              version: 'v0.9',
              createSurface: {
                surfaceId: 'surface-123',
                catalogId: 'urn:a2ui:catalog:surface_dynamic_id',
              },
            },
          ],
        },
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(onCatalogResolved).toHaveBeenCalledWith('urn:a2ui:catalog:surface_dynamic_id');
  });

  it('triggers onCatalogResolved callback when GET_CATALOG resolves the catalogId', async () => {
    const mockCatalog = {catalogId: 'urn:a2ui:catalog:get_catalog_id', items: ['MyComponent']};
    const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
    const processor = {processMessages: vi.fn()};
    const onCatalogResolved = vi.fn();

    bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
      catalogJson: mockCatalog,
      onCatalogResolved,
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_CATALOG},
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(onCatalogResolved).toHaveBeenCalledWith('urn:a2ui:catalog:get_catalog_id');
  });

  it('strictly halts and transmits A2UI_CATALOG error envelope if in-memory catalog processing throws', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    window.fetch = vi.fn();

    const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
    const processor = {processMessages: vi.fn()};

    bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
      catalogJson: '{ invalid json ',
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_CATALOG},
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(window.fetch).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
    expect(spy).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.A2UI_CATALOG,
        payload: {
          error: {message: expect.any(String)},
        },
      },
      window.location.origin,
    );
  });

  it('falls back to standard HTTP network fetch if catalog is undefined in configuration', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    const mockCatalog = {items: ['HTTPComponent']};
    window.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => JSON.stringify(mockCatalog),
    });

    const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
    const processor = {processMessages: vi.fn()};

    bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
      catalogJson: undefined,
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_CATALOG},
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(window.fetch).toHaveBeenCalledWith('catalog', expect.any(Object));
    expect(spy).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.A2UI_CATALOG,
        payload: mockCatalog,
      },
      window.location.origin,
    );
  });

  it('falls back to /catalog.json if /catalog returns HTML with case-insensitive uppercase tags', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    const mockCatalog = {items: ['CaseInsensitiveComponent']};

    window.fetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        text: async () => '<!DOCTYPE HTML><html>SPA Fallback</html>',
      })
      .mockResolvedValueOnce({
        ok: true,
        text: async () => JSON.stringify(mockCatalog),
      });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_CATALOG},
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(window.fetch).toHaveBeenNthCalledWith(1, 'catalog', expect.any(Object));
    expect(window.fetch).toHaveBeenNthCalledWith(2, 'catalog.json', expect.any(Object));
    expect(spy).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.A2UI_CATALOG,
        payload: mockCatalog,
      },
      window.location.origin,
    );
  });

  it('serves registered legacy catalog from configuration setup in-memory, bypassing fetch', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    window.fetch = vi.fn();

    const mockCatalog = {items: ['LegacyComponent']};
    const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
    const processor = {processMessages: vi.fn()};

    bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
      catalog: mockCatalog,
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_CATALOG},
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(window.fetch).not.toHaveBeenCalled();
    expect(spy).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.A2UI_CATALOG,
        payload: mockCatalog,
      },
      window.location.origin,
    );
  });

  it('intercepts fetch abort error cleanly and posts standard catalog error envelope', async () => {
    const spy = vi.spyOn(window.parent, 'postMessage');
    window.fetch = vi
      .fn()
      .mockRejectedValue(new DOMException('The user aborted a request.', 'AbortError'));

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_CATALOG},
      }),
    );

    await new Promise(resolve => setTimeout(resolve, 10));

    expect(spy).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.A2UI_CATALOG,
        payload: {
          error: {message: expect.stringContaining('The user aborted a request.')},
        },
      },
      window.location.origin,
    );
  });

  it('aborts fetch signal and handles timeout cleanly after 3000ms using fake timers', async () => {
    vi.useFakeTimers();
    vi.spyOn(window.parent, 'postMessage');

    let abortSignal: AbortSignal | undefined;
    window.fetch = vi.fn().mockImplementation((url, options) => {
      abortSignal = options?.signal;
      return new Promise(() => {}); // Never resolves
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: PreviewBridgeMessageType.GET_CATALOG},
      }),
    );

    // Let event microtasks run to trigger handleGetCatalog
    await vi.advanceTimersByTimeAsync(0);

    expect(window.fetch).toHaveBeenCalled();
    expect(abortSignal).toBeDefined();
    expect(abortSignal?.aborted).toBe(false);

    // Advance by 2999ms (just before 3 seconds)
    await vi.advanceTimersByTimeAsync(2999);
    expect(abortSignal?.aborted).toBe(false);

    // Advance past the 3000ms timeout
    await vi.advanceTimersByTimeAsync(1);
    expect(abortSignal?.aborted).toBe(true);

    // Clean up fake timers
    vi.useRealTimers();
  });

  it('ignores sendMessage when window.parent is null or equal to window', () => {
    Object.defineProperty(window, 'parent', {
      configurable: true,
      value: window,
    });
    const spy = vi.spyOn(window, 'postMessage');
    bridge.sendMessage({type: PreviewBridgeMessageType.A2UI_CATALOG});
    expect(spy).not.toHaveBeenCalled();
  });

  it('targets expected ?origin= when sending messages', () => {
    window.location.search = '?origin=https://trusted-parent.com';
    const newBridge = new PreviewBridge();

    const spy = vi.spyOn(window.parent, 'postMessage');
    newBridge.sendMessage({type: PreviewBridgeMessageType.A2UI_CATALOG});
    expect(spy).toHaveBeenCalledWith(
      {type: PreviewBridgeMessageType.A2UI_CATALOG},
      'https://trusted-parent.com',
    );
    newBridge.destroy();
  });

  it('targets local origin fallback if ?origin= is absent', () => {
    window.location.search = '';
    const newBridge = new PreviewBridge();

    const spy = vi.spyOn(window.parent, 'postMessage');
    newBridge.sendMessage({type: PreviewBridgeMessageType.A2UI_CATALOG});
    expect(spy).toHaveBeenCalledWith(
      {type: PreviewBridgeMessageType.A2UI_CATALOG},
      window.location.origin,
    );
    newBridge.destroy();
  });

  it('catches and shields DOMExceptions during cross-origin postMessage', () => {
    const spy = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {
      throw new DOMException('Blocked a frame with origin from accessing a cross-origin frame.');
    });

    bridge.sendMessage({type: PreviewBridgeMessageType.A2UI_CATALOG});

    expect(errorSpy).toHaveBeenCalledWith(
      '[PreviewBridge] Blocked cross-origin postMessage:',
      expect.any(DOMException),
    );
    expect(spy).toHaveBeenCalled();
  });

  it('re-throws non-DOMExceptions during postMessage', () => {
    const spy = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => {
      throw new TypeError('Something else entirely');
    });

    expect(() => bridge.sendMessage({type: PreviewBridgeMessageType.A2UI_CATALOG})).toThrowError(
      TypeError,
    );
    expect(spy).toHaveBeenCalled();
  });

  it('ignores malformed incoming message payloads without throwing', () => {
    const mockGroup = {
      onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
    };
    const processor = {processMessages: vi.fn()};

    const conn = bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
    });

    expect(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: null,
        }),
      );

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: 'malformed string data',
        }),
      );
    }).not.toThrow();

    expect(processor.processMessages).not.toHaveBeenCalled();
    conn.unsubscribe();
  });

  it('catches and logs errors thrown by the attached dynamic renderer during RENDER_A2UI dispatching', () => {
    const mockGroup = {
      onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
    };

    const throwingProcessor = {
      processMessages: vi.fn().mockImplementation(() => {
        throw new Error('Dynamic renderer compilation error');
      }),
    };

    const conn = bridge.attachRenderer(throwingProcessor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
    });

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {
          type: PreviewBridgeMessageType.RENDER_A2UI,
          payload: [
            {
              version: 'v0.9',
              updateComponents: {surfaceId: 'surf-1', components: []},
            },
          ],
        },
      }),
    );

    expect(throwingProcessor.processMessages).toHaveBeenCalled();
    expect(window.parent.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: PreviewBridgeMessageType.RENDER_ERROR,
        error: expect.any(String),
      }),
      expect.anything(),
    );

    conn.unsubscribe();
  });

  describe('sendAction and connectSurfaceGroup APIs', () => {
    it('packages and transmits custom actions upward via sendAction', () => {
      const spy = vi.spyOn(window.parent, 'postMessage');
      bridge.sendAction({click: 'button'}, 'v0.9');
      expect(spy).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.SEND_TO_SERVER,
          payload: {version: 'v0.9', action: {click: 'button'}},
        },
        window.location.origin,
      );
    });

    it('encapsulates surface creation and data model change routing correctly', () => {
      const parentSpy = vi.spyOn(window.parent, 'postMessage');
      let surfaceCallback: (surface: SurfaceInstance) => void = () => {};
      const surfaceGroupMock: SurfaceGroupLike = {
        onSurfaceCreated: {
          subscribe: vi.fn().mockImplementation(cb => {
            surfaceCallback = cb;
            return {unsubscribe: vi.fn()};
          }),
        },
      };

      bridge['connectSurfaceGroup'](surfaceGroupMock);
      expect(surfaceGroupMock.onSurfaceCreated.subscribe).toHaveBeenCalled();

      let modelCallback: (val: unknown) => void = () => {};
      const surfaceMock: SurfaceInstance = {
        id: 'surf-1',
        dataModel: {
          subscribe: vi.fn().mockImplementation((path, cb) => {
            modelCallback = cb;
            return {unsubscribe: vi.fn()};
          }),
        },
      };

      surfaceCallback(surfaceMock);

      expect(surfaceMock.dataModel.subscribe).toHaveBeenCalledWith('', expect.any(Function));

      modelCallback('new-model-value');

      expect(parentSpy).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
          payload: {
            updateDataModel: {
              surfaceId: 'surf-1',
              value: 'new-model-value',
            },
          },
        },
        window.location.origin,
      );
    });

    it('unsubscribes group subscription and all surface subscriptions completely on disconnect', () => {
      const groupUnsubscribe = vi.fn();
      const surfaceUnsubscribe = vi.fn();

      let surfaceCallback: (surface: SurfaceInstance) => void = () => {};
      const surfaceGroupMock: SurfaceGroupLike = {
        onSurfaceCreated: {
          subscribe: vi.fn().mockImplementation(cb => {
            surfaceCallback = cb;
            return {unsubscribe: groupUnsubscribe};
          }),
        },
      };

      const connection = bridge['connectSurfaceGroup'](surfaceGroupMock);

      const surfaceMock: SurfaceInstance = {
        id: 'surf-1',
        dataModel: {
          subscribe: vi.fn().mockImplementation(() => {
            return {unsubscribe: surfaceUnsubscribe};
          }),
        },
      };

      surfaceCallback(surfaceMock);

      connection.unsubscribe();

      expect(groupUnsubscribe).toHaveBeenCalledTimes(1);
      expect(surfaceUnsubscribe).toHaveBeenCalledTimes(1);
    });

    it('unsubscribes older listeners when a surface with the same ID is re-registered', () => {
      const firstSurfaceUnsubscribe = vi.fn();
      const secondSurfaceUnsubscribe = vi.fn();

      let surfaceCallback: (surface: SurfaceInstance) => void = () => {};
      const surfaceGroupMock: SurfaceGroupLike = {
        onSurfaceCreated: {
          subscribe: vi.fn().mockImplementation(cb => {
            surfaceCallback = cb;
            return {unsubscribe: vi.fn()};
          }),
        },
      };

      bridge['connectSurfaceGroup'](surfaceGroupMock);

      const surfaceMock1: SurfaceInstance = {
        id: 'surf-duplicate',
        dataModel: {
          subscribe: vi.fn().mockImplementation(() => {
            return {unsubscribe: firstSurfaceUnsubscribe};
          }),
        },
      };

      const surfaceMock2: SurfaceInstance = {
        id: 'surf-duplicate',
        dataModel: {
          subscribe: vi.fn().mockImplementation(() => {
            return {unsubscribe: secondSurfaceUnsubscribe};
          }),
        },
      };

      surfaceCallback(surfaceMock1);
      surfaceCallback(surfaceMock2);

      expect(firstSurfaceUnsubscribe).toHaveBeenCalledTimes(1);
      expect(secondSurfaceUnsubscribe).not.toHaveBeenCalled();
    });

    it('handles defensive inputs and mock objects safely without throwing', () => {
      let surfaceCallback: (surface: SurfaceInstance) => void = () => {};
      const surfaceGroupMock: SurfaceGroupLike = {
        onSurfaceCreated: {
          subscribe: vi.fn().mockImplementation(cb => {
            surfaceCallback = cb;
            return {unsubscribe: vi.fn()};
          }),
        },
      };

      bridge['connectSurfaceGroup'](surfaceGroupMock);

      expect(() => {
        surfaceCallback(null as unknown as SurfaceInstance);
        surfaceCallback({} as unknown as SurfaceInstance);
        surfaceCallback({id: 'only-id'} as unknown as SurfaceInstance);
      }).not.toThrow();
    });
  });

  describe('Memory-safety and timeout cleanups on destroy', () => {
    it('clears deferred render layout timeout cleanly upon destroy()', () => {
      vi.useFakeTimers();

      const mockGroup = {
        onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
      };
      const processSpy = vi.fn();
      bridge.attachRenderer(
        {processMessages: processSpy},
        {
          surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
        },
      );

      // Pre-track an old active surface ID to verify reset dispatch dispatches
      bridge['activeRenderer']?.activeSurfaceIds.add('old-surface');

      // Dispatch layout setup message (which schedules deferred rendering)
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [
              {
                version: 'v0.9',
                createSurface: {surfaceId: 'surf-1'},
              },
            ],
          },
        }),
      );

      // Verify that the synchronous unmount reset (deleteSurface) was dispatched instantly
      expect(processSpy).toHaveBeenCalledWith([
        {
          version: 'v0.9',
          deleteSurface: {surfaceId: 'old-surface'},
        } as A2uiMessage,
      ]);

      // Clear/Destroy bridge (which cancels the deferred render timeout)
      bridge.destroy();

      vi.runAllTimers();

      // The deferred render payload MUST NOT be processed since the timeout was cleanly canceled!
      expect(processSpy).toHaveBeenCalledTimes(1); // Only the initial deleteSurface reset
      vi.useRealTimers();
    });

    it('unsubscribes and evicts all active surface group connections registered in the bridge when bridge.destroy() is called', () => {
      const groupUnsubscribe = vi.fn();
      const surfaceGroupMock: SurfaceGroupLike = {
        onSurfaceCreated: {
          subscribe: vi.fn().mockImplementation(() => {
            return {unsubscribe: groupUnsubscribe};
          }),
        },
      };

      bridge['connectSurfaceGroup'](surfaceGroupMock);
      bridge.destroy();

      expect(groupUnsubscribe).toHaveBeenCalledTimes(1);
    });
  });

  describe('Two-Step Dispatch and Lifecycle Routing', () => {
    it('intercepts RENDER_A2UI messages and performs a two-step dispatch when createSurface is present', async () => {
      vi.useFakeTimers();

      const mockGroup = {
        onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
      };
      const processMessagesSpy = vi.fn();
      const onSurfaceClearedSpy = vi.fn();

      const conn = bridge.attachRenderer(
        {processMessages: processMessagesSpy},
        {
          surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
          onSurfaceCleared: onSurfaceClearedSpy,
        },
      );

      // Pre-track an old active surface
      bridge['activeRenderer']?.activeSurfaceIds.add('old-surface');

      const payload = [
        {
          version: 'v0.9',
          createSurface: {surfaceId: 'sample-surface', catalogId: 'basic-catalog'},
        },
      ];

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {type: PreviewBridgeMessageType.RENDER_A2UI, payload},
        }),
      );

      // Step 1: Immediate dispatch of null to trigger unmounting/reset of old-surface
      expect(processMessagesSpy).toHaveBeenCalledTimes(1);
      expect(processMessagesSpy).toHaveBeenNthCalledWith(1, [
        {
          version: 'v0.9',
          deleteSurface: {surfaceId: 'old-surface'},
        } as A2uiMessage,
      ]);
      expect(onSurfaceClearedSpy).toHaveBeenCalledTimes(1);

      // Step 2: Advance timer tick to trigger deferred render payload. The incoming
      // surface is pre-deleted first so a recreate cannot collide with a stale instance.
      vi.advanceTimersByTime(0);

      expect(processMessagesSpy).toHaveBeenCalledTimes(3);
      expect(processMessagesSpy).toHaveBeenNthCalledWith(2, [
        {
          version: 'v0.9',
          deleteSurface: {surfaceId: 'sample-surface'},
        } as A2uiMessage,
      ]);
      expect(processMessagesSpy).toHaveBeenNthCalledWith(3, payload as A2uiMessage[]);

      conn.unsubscribe();
      vi.useRealTimers();
    });

    it('intercepts RENDER_A2UI messages and dispatches immediately without reset if createSurface is absent', () => {
      const mockGroup = {
        onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
      };
      const processMessagesSpy = vi.fn();

      const conn = bridge.attachRenderer(
        {processMessages: processMessagesSpy},
        {
          surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
        },
      );

      const payload = [
        {
          version: 'v0.9',
          updateComponents: {surfaceId: 'sample-surface', components: []},
        },
      ];

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {type: PreviewBridgeMessageType.RENDER_A2UI, payload},
        }),
      );

      // Standard updates bypass the two-step dispatch to prevent visual flicker
      expect(processMessagesSpy).toHaveBeenCalledTimes(1);
      expect(processMessagesSpy).toHaveBeenCalledWith(payload);

      conn.unsubscribe();
    });
  });

  describe('Coverage Edge Cases & Telemetry Guardrails', () => {
    it('logs error and returns empty subscription handle when attachRenderer is called without a surfaceGroup', () => {
      const processor = {processMessages: vi.fn()};

      const conn = bridge.attachRenderer(processor, {
        onSurfaceReady: vi.fn(),
      } as unknown as RendererConfig);

      expect(errorSpy).toHaveBeenCalledWith(
        'PreviewBridge: surfaceGroup parameter is required in RendererConfig.',
      );
      expect(conn).toBeDefined();
      expect(conn.unsubscribe).toBeTypeOf('function');
      conn.unsubscribe();
    });

    it('handles incoming DATA_MODEL_CHANGE messages and updates active rendering layout with standard data model updates', () => {
      const mockGroup = {
        onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
      };
      const processSpy = vi.fn();

      const conn = bridge.attachRenderer({processMessages: processSpy}, {
        surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
        onSurfaceReady: vi.fn(),
      } as unknown as RendererConfig);

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
            payload: {updateDataModel: {surfaceId: 'surf-1', value: 'dynamic-change'}},
          },
        }),
      );

      expect(processSpy).toHaveBeenCalledWith([
        {
          version: 'v0.9',
          updateDataModel: {surfaceId: 'surf-1', value: 'dynamic-change'},
        },
      ]);
      conn.unsubscribe();
    });

    it('logs warning when an unrecognized incoming message type is received', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: 'UNRECOGNIZED_TEST_MESSAGE_TYPE',
            payload: {},
          },
        }),
      );

      expect(warnSpy).toHaveBeenCalledWith(
        'PreviewBridge: Unrecognized incoming message type: UNRECOGNIZED_TEST_MESSAGE_TYPE',
      );
    });

    it('logs error when active renderer clear throws during RENDER_A2UI reset dispatching', () => {
      vi.useFakeTimers();
      const mockGroup = {
        onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
      };

      const throwingClearedMock = vi.fn().mockImplementation(() => {
        throw new Error('Callback failed');
      });

      const conn = bridge.attachRenderer(
        {processMessages: vi.fn()},
        {
          surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
          onSurfaceCleared: throwingClearedMock,
        },
      );

      // Track a surface to trigger the reset
      bridge['activeRenderer']?.activeSurfaceIds.add('surf-trigger');

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [
              {
                version: 'v0.9',
                createSurface: {surfaceId: 'new-surf'},
              },
            ],
          },
        }),
      );

      expect(errorSpy).toHaveBeenCalledWith(
        'PreviewBridge: Error during RENDER_A2UI null reset dispatch:',
        expect.any(Error),
      );

      vi.runAllTimers();
      conn.unsubscribe();
      vi.useRealTimers();
    });

    it('cancels pending deferred rendering timeout when a subsequent layout message arrives rapidly', () => {
      vi.useFakeTimers();
      const mockGroup = {
        onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
      };
      const processSpy = vi.fn();

      const conn = bridge.attachRenderer(
        {processMessages: processSpy},
        {
          surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
        },
      );

      // Dispatch 1st message triggering deferred mount
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [{version: 'v0.9', createSurface: {surfaceId: 'surf-1'}}],
          },
        }),
      );

      const firstTimerId = bridge['renderTimeoutId'];
      expect(firstTimerId).toBeDefined();

      // Dispatch 2nd message rapidly
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [{version: 'v0.9', createSurface: {surfaceId: 'surf-2'}}],
          },
        }),
      );

      const secondTimerId = bridge['renderTimeoutId'];
      expect(secondTimerId).toBeDefined();
      expect(firstTimerId).not.toBe(secondTimerId);

      vi.runAllTimers();

      // Ensure second payload is processed after clearing first. Only the surviving
      // payload runs, preceded by its defensive pre-delete dispatch.
      expect(processSpy).toHaveBeenLastCalledWith([
        {version: 'v0.9', createSurface: {surfaceId: 'surf-2'}},
      ]);
      expect(processSpy).toHaveBeenCalledTimes(2);
      expect(processSpy).toHaveBeenNthCalledWith(1, [
        {version: 'v0.9', deleteSurface: {surfaceId: 'surf-2'}} as A2uiMessage,
      ]);

      conn.unsubscribe();
      vi.useRealTimers();
    });

    it('logs error when deferred RENDER_A2UI layout processing throws in macro-task timer', () => {
      vi.useFakeTimers();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'debug').mockImplementation(() => {});
      const mockGroup = {
        onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
      };

      const throwingProcessor = {
        processMessages: vi.fn().mockImplementation(() => {
          throw new Error('Failed to render deferred payload');
        }),
      };

      const conn = bridge.attachRenderer(throwingProcessor, {
        surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
        onSurfaceReady: vi.fn(),
      });

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [{version: 'v0.9', createSurface: {surfaceId: 'surf-throw'}}],
          },
        }),
      );

      vi.runAllTimers();

      expect(window.parent.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: PreviewBridgeMessageType.RENDER_ERROR,
          error: expect.any(String),
        }),
        expect.anything(),
      );

      conn.unsubscribe();
      vi.useRealTimers();
    });

    it('logs warning when createSurface command is processed without surfaceId', () => {
      vi.useFakeTimers();
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const mockGroup = {
        onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
      };

      const conn = bridge.attachRenderer(
        {processMessages: vi.fn()},
        {
          surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
        },
      );

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [{version: 'v0.9', createSurface: {}}],
          },
        }),
      );

      vi.runAllTimers();

      expect(warnSpy).toHaveBeenCalledWith(
        'PreviewBridge: createSurface command found, but no surfaceId present.',
      );
      conn.unsubscribe();
      vi.useRealTimers();
    });

    it('logs warning when unexpected non-array RENDER_A2UI layout payload is received', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const mockGroup = {
        onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
      };

      const conn = bridge.attachRenderer(
        {processMessages: vi.fn()},
        {
          surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
        },
      );

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: {notAnArray: true},
          },
        }),
      );

      expect(warnSpy).toHaveBeenCalledWith(
        'PreviewBridge: Unexpected non-array RENDER_A2UI payload received:',
        expect.objectContaining({notAnArray: true}),
      );
      conn.unsubscribe();
    });

    it('logs warning when dynamic surface clearing fails during active renderer reset', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const mockGroup = {
        onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
      };

      const throwingProcessor = {
        processMessages: vi.fn().mockImplementation(payload => {
          if (Array.isArray(payload) && payload.some(p => 'deleteSurface' in p)) {
            throw new Error('Failed to delete surface');
          }
        }),
      };

      const conn = bridge.attachRenderer(throwingProcessor, {
        surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
        onSurfaceReady: vi.fn(),
        onSurfaceCleared: vi.fn(),
      });

      // Track an active surface
      bridge['activeRenderer']?.activeSurfaceIds.add('surf-to-clear');

      // Trigger reset by sending null payload
      bridge['handleRenderA2ui'](null);

      expect(warnSpy).toHaveBeenCalledWith(
        'PreviewBridge: Error clearing surface surf-to-clear during reset:',
        expect.any(Error),
      );
      conn.unsubscribe();
    });

    it('logs error when data model subscription fails for a dynamically registered surface', () => {
      let surfaceCallback: (surface: SurfaceInstance) => void = () => {};
      const surfaceGroupMock: SurfaceGroupLike = {
        onSurfaceCreated: {
          subscribe: vi.fn().mockImplementation(cb => {
            surfaceCallback = cb;
            return {unsubscribe: vi.fn()};
          }),
        },
      };

      bridge['connectSurfaceGroup'](surfaceGroupMock);

      const brokenSurfaceMock: SurfaceInstance = {
        id: 'surf-broken',
        dataModel: {
          subscribe: vi.fn().mockImplementation(() => {
            throw new Error('Subscription crashed');
          }),
        },
      };

      surfaceCallback(brokenSurfaceMock);

      expect(errorSpy).toHaveBeenCalledWith(
        'Error subscribing to data model for surface surf-broken:',
        expect.any(Error),
      );
    });

    it('updates blocking overlay message text dynamically upon receiving subsequent SET_BLOCKING_STATE messages', () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.SET_BLOCKING_STATE,
            payload: {blocked: true, message: 'Message One'},
          },
        }),
      );

      const overlay = document.getElementById('a2ui-blocking-overlay');
      expect(overlay).not.toBeNull();
      expect(document.getElementById('a2ui-blocking-message')?.innerText).toBe('Message One');

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.SET_BLOCKING_STATE,
            payload: {blocked: true, message: 'Message Two'},
          },
        }),
      );

      expect(document.getElementById('a2ui-blocking-message')?.innerText).toBe('Message Two');

      // Update blocking state again with omitted/falsy message to test default fallback path on update (line 551 branch)
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.SET_BLOCKING_STATE,
            payload: {blocked: true}, // message omitted!
          },
        }),
      );

      expect(document.getElementById('a2ui-blocking-message')?.innerText).toBe(
        'Processing framework layouts...',
      );
    });

    it('transmits A2UI_CATALOG error payload when catalog fetch returns HTML and subsequent fallback also fails', async () => {
      const spy = vi.spyOn(window.parent, 'postMessage');

      window.fetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          text: async () => '<!doctype html><html>SPA Fallback</html>',
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 404,
        });

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {type: PreviewBridgeMessageType.GET_CATALOG},
        }),
      );

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(window.fetch).toHaveBeenNthCalledWith(1, 'catalog', expect.any(Object));
      expect(window.fetch).toHaveBeenNthCalledWith(2, 'catalog.json', expect.any(Object));
      expect(spy).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.A2UI_CATALOG,
          payload: {
            error: {
              message:
                'Catalog fetch returned HTML and fallback to catalog.json failed with status: 404',
            },
          },
        },
        window.location.origin,
      );
    });

    it('logs warning when a postMessage is received but no active renderer is attached', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [{version: 'v0.9', createSurface: {surfaceId: 'surf-1'}}],
          },
        }),
      );

      expect(warnSpy).toHaveBeenCalledWith(
        'PreviewBridge: Received RENDER_A2UI but no active renderer is attached. Ignoring payload.',
      );
    });

    it('handles overlay updates gracefully if the message node is missing in the DOM', () => {
      // 1. Show the overlay
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.SET_BLOCKING_STATE,
            payload: {blocked: true, message: 'Initial Message'},
          },
        }),
      );

      const messageNode = document.getElementById('a2ui-blocking-message');
      expect(messageNode).not.toBeNull();

      // 2. Manually destroy/remove the message node to simulate outer DOM corruption/edge-case
      messageNode?.remove();

      // 3. Trigger another blocking state update (should not throw despite missing text container)
      expect(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            source: window.parent,
            origin: window.location.origin,
            data: {
              type: PreviewBridgeMessageType.SET_BLOCKING_STATE,
              payload: {blocked: true, message: 'Updated Message'},
            },
          }),
        );
      }).not.toThrow();

      // Message node was not updated (since it's gone), overlay remains connected
      expect(document.getElementById('a2ui-blocking-message')).toBeNull();
      expect(document.getElementById('a2ui-blocking-overlay')).not.toBeNull();
    });

    it('strips JSON vulnerability safety prefix successfully when present in the raw catalog text payload', async () => {
      const spy = vi.spyOn(window.parent, 'postMessage');
      const mockCatalog = {items: ['BasicColumn']};
      const rawTextWithPrefix = ")]}'\n" + JSON.stringify(mockCatalog);

      window.fetch = vi.fn().mockResolvedValue({
        ok: true,
        text: async () => rawTextWithPrefix,
      });

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {type: PreviewBridgeMessageType.GET_CATALOG},
        }),
      );

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(window.fetch).toHaveBeenCalledWith('catalog', expect.any(Object));
      expect(spy).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.A2UI_CATALOG,
          payload: mockCatalog,
        },
        window.location.origin,
      );
    });

    it('handles generic non-Error exception types thrown during catalog fetching processes', async () => {
      const spy = vi.spyOn(window.parent, 'postMessage');

      // We throw a plain string instead of an Error object
      window.fetch = vi.fn().mockImplementation(() => {
        throw 'Network target unreachable (generic)';
      });

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {type: PreviewBridgeMessageType.GET_CATALOG},
        }),
      );

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(spy).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.A2UI_CATALOG,
          payload: {
            error: {message: 'Network target unreachable (generic)'},
          },
        },
        window.location.origin,
      );
    });

    it('handles deferred layout execution gracefully if the active renderer is detached prior to macro-task execution', () => {
      vi.useFakeTimers();
      const mockGroup = {
        onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
      };
      const processSpy = vi.fn();

      const conn = bridge.attachRenderer(
        {processMessages: processSpy},
        {
          surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
        },
      );

      // 1. Dispatch layout (schedules macro-task)
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [{version: 'v0.9', createSurface: {surfaceId: 'surf-deferred'}}],
          },
        }),
      );

      // 2. Synchronously unsubscribe (detaches activeRenderer)
      conn.unsubscribe();
      expect(bridge['activeRenderer']).toBeNull();

      // 3. Advance timers so macro-task fires
      expect(() => {
        vi.runAllTimers();
      }).not.toThrow();

      // processMessages should NOT have been called with the mount payload since there was no active renderer!
      expect(processSpy).not.toHaveBeenCalledWith([
        {version: 'v0.9', createSurface: {surfaceId: 'surf-deferred'}},
      ]);

      vi.useRealTimers();
    });

    it('skips active renderer reset early-returning if no renderer is attached', () => {
      expect(bridge['activeRenderer']).toBeNull();

      expect(() => {
        bridge['resetActiveRendererState']();
      }).not.toThrow();
    });

    it('dispatches reset payload with explicit quoted keys for protocol properties during resetActiveRendererState', () => {
      const processSpy = vi.fn();
      const mockGroup = {
        onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
      };

      bridge.attachRenderer(
        {processMessages: processSpy},
        {
          surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
        },
      );

      bridge['activeRenderer']!.activeSurfaceIds.add('surf-1');

      bridge['resetActiveRendererState']();

      expect(processSpy).toHaveBeenCalledWith([
        {
          version: 'v0.9',
          deleteSurface: {surfaceId: 'surf-1'},
        },
      ]);
    });

    it('logs warning and falls back to entire message payload when RENDER_A2UI data payload field is omitted', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const mockGroup = {
        onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
      };

      const conn = bridge.attachRenderer(
        {processMessages: vi.fn()},
        {
          surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
        },
      );

      // Dispatch RENDER_A2UI but omitting the payload field
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            // payload: is missing!
          },
        }),
      );

      expect(warnSpy).toHaveBeenCalledWith(
        'PreviewBridge: Unexpected non-array RENDER_A2UI payload received:',
        expect.objectContaining({type: PreviewBridgeMessageType.RENDER_A2UI}),
      );
      conn.unsubscribe();
    });

    it('ignores DATA_MODEL_CHANGE messages when the payload is missing or updateDataModel field is absent', () => {
      const mockGroup = {
        onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
      };
      const processSpy = vi.fn();

      const conn = bridge.attachRenderer(
        {processMessages: processSpy},
        {
          surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
        },
      );

      // 1. Send DATA_MODEL_CHANGE but with undefined payload
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
            // payload is undefined
          },
        }),
      );

      // 2. Send DATA_MODEL_CHANGE but with empty payload object (missing updateDataModel)
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
            payload: {},
          },
        }),
      );

      expect(processSpy).not.toHaveBeenCalled();
      conn.unsubscribe();
    });

    it('ignores blocking overlay updates gracefully if the global document object is undefined', () => {
      // Stub global document to undefined
      vi.stubGlobal('document', undefined);

      expect(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            source: window.parent,
            origin: window.location.origin,
            data: {
              type: PreviewBridgeMessageType.SET_BLOCKING_STATE,
              payload: {blocked: true},
            },
          }),
        );
      }).not.toThrow();

      vi.unstubAllGlobals();
    });
  });

  it('resets overlayElement pointer reference to null upon unblocking even if DOM node is already detached independently', () => {
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: 'SET_BLOCKING_STATE', payload: {blocked: true}},
      }),
    );

    const overlay = document.getElementById('a2ui-blocking-overlay');
    expect(overlay).not.toBeNull();
    expect(bridge['overlayElement']).not.toBeNull();

    if (overlay && overlay.parentNode) {
      overlay.parentNode.removeChild(overlay);
    }

    expect(document.getElementById('a2ui-blocking-overlay')).toBeNull();
    expect(bridge['overlayElement']).not.toBeNull();

    window.dispatchEvent(
      new MessageEvent('message', {
        source: window.parent,
        origin: window.location.origin,
        data: {type: 'SET_BLOCKING_STATE', payload: {blocked: false}},
      }),
    );

    expect(bridge['overlayElement']).toBeNull();
  });

  it('logs error and returns empty handle when attachRenderer is called with null config', () => {
    const processor = {processMessages: vi.fn()};

    const handle = bridge.attachRenderer(processor, null as unknown as RendererConfig);

    expect(errorSpy).toHaveBeenCalledWith(
      'PreviewBridge: config parameter is required in RendererConfig.',
    );
    expect(handle).toBeDefined();
    expect(() => handle.unsubscribe()).not.toThrow();
  });

  it('logs error when connection.unsubscribe() throws during bridge.destroy()', () => {
    const processor = {processMessages: vi.fn()};

    const throwingGroup = {
      onSurfaceCreated: {
        subscribe: () => ({
          unsubscribe: () => {
            throw new Error('Unsubscribe failed');
          },
        }),
      },
    };

    bridge.attachRenderer(processor, {
      surfaceGroup: throwingGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
    });

    bridge.destroy();

    expect(errorSpy).toHaveBeenCalledWith(
      'PreviewBridge: Error during connection unsubscribe:',
      expect.any(Error),
    );
  });

  it('returns empty subscription handle when connectSurfaceGroup is called on a group missing onSurfaceCreated', () => {
    const handle = bridge['connectSurfaceGroup']({} as SurfaceGroupLike);
    expect(handle).toBeDefined();
    expect(() => handle.unsubscribe()).not.toThrow();
  });

  it('logs error when onCatalogResolved callback throws an unexpected exception', () => {
    const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
    const processor = {processMessages: vi.fn()};

    bridge.attachRenderer(processor, {
      surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
      onSurfaceReady: vi.fn(),
      onCatalogResolved: () => {
        throw new Error('Catalog callback crashed');
      },
    });

    bridge['notifyCatalogResolved']('urn:a2ui:catalog:test');

    expect(errorSpy).toHaveBeenCalledWith(
      'PreviewBridge: Error inside onCatalogResolved callback:',
      expect.any(Error),
    );
  });

  describe('Theme Synchronization', () => {
    it('applies initial theme from window.location.search on instantiation when theme=dark', () => {
      const originalLocation = window.location;
      delete (window as unknown as {location?: unknown}).location;
      window.location = new URL('http://localhost/?theme=dark') as unknown as Location;

      const themeBridge = new PreviewBridge();
      expect(document.documentElement.classList.contains('dark-theme')).toBe(true);
      expect(document.documentElement.style.colorScheme).toBe('dark');
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
      expect(document.body.classList.contains('dark-theme')).toBe(true);
      expect(document.body.style.colorScheme).toBe('dark');
      expect(document.body.getAttribute('data-theme')).toBe('dark');

      themeBridge.destroy();
      window.location = originalLocation;
    });

    it('applies initial theme from window.location.search on instantiation when theme=light', () => {
      document.documentElement.classList.add('dark-theme');
      document.body.classList.add('dark-theme');
      const originalLocation = window.location;
      delete (window as unknown as {location?: unknown}).location;
      window.location = new URL('http://localhost/?theme=light') as unknown as Location;

      const themeBridge = new PreviewBridge();
      expect(document.documentElement.classList.contains('dark-theme')).toBe(false);
      expect(document.documentElement.style.colorScheme).toBe('light');
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
      expect(document.body.classList.contains('dark-theme')).toBe(false);
      expect(document.body.style.colorScheme).toBe('light');
      expect(document.body.getAttribute('data-theme')).toBe('light');

      themeBridge.destroy();
      window.location = originalLocation;
    });

    it('handles SET_THEME message to apply theme and call onThemeChange', () => {
      const onThemeChange = vi.fn();
      const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
      const processor = {processMessages: vi.fn()};

      bridge.attachRenderer(processor, {
        surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
        onSurfaceReady: vi.fn(),
        onThemeChange,
      });

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.SET_THEME,
            payload: {theme: ThemePreference.DARK},
          },
        }),
      );

      expect(document.documentElement.classList.contains('dark-theme')).toBe(true);
      expect(document.documentElement.style.colorScheme).toBe('dark');
      expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
      expect(document.body.classList.contains('dark-theme')).toBe(true);
      expect(document.body.style.colorScheme).toBe('dark');
      expect(document.body.getAttribute('data-theme')).toBe('dark');
      expect(onThemeChange).toHaveBeenCalledWith(ThemePreference.DARK);

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.SET_THEME,
            payload: {theme: ThemePreference.LIGHT},
          },
        }),
      );

      expect(document.documentElement.classList.contains('dark-theme')).toBe(false);
      expect(document.documentElement.style.colorScheme).toBe('light');
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
      expect(document.body.classList.contains('dark-theme')).toBe(false);
      expect(document.body.style.colorScheme).toBe('light');
      expect(document.body.getAttribute('data-theme')).toBe('light');
      expect(onThemeChange).toHaveBeenCalledWith(ThemePreference.LIGHT);
    });

    it('synchronizes document.body theme styles when attachRenderer is called with active theme', () => {
      bridge.applyThemeToDom(ThemePreference.DARK);
      document.body.classList.remove('dark-theme');
      document.body.style.colorScheme = 'light';
      document.body.removeAttribute('data-theme');

      const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
      const processor = {processMessages: vi.fn()};

      bridge.attachRenderer(processor, {
        surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
        onSurfaceReady: vi.fn(),
      });

      expect(document.body.classList.contains('dark-theme')).toBe(true);
      expect(document.body.style.colorScheme).toBe('dark');
      expect(document.body.getAttribute('data-theme')).toBe('dark');
    });

    it('synchronizes document.body theme styles when attachRenderer is called with light theme', () => {
      bridge.applyThemeToDom(ThemePreference.LIGHT);
      document.body.classList.add('dark-theme');
      document.body.style.colorScheme = 'dark';
      document.body.setAttribute('data-theme', 'dark');

      const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
      const processor = {processMessages: vi.fn()};

      bridge.attachRenderer(processor, {
        surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
        onSurfaceReady: vi.fn(),
      });

      expect(document.body.classList.contains('dark-theme')).toBe(false);
      expect(document.body.style.colorScheme).toBe('light');
      expect(document.body.getAttribute('data-theme')).toBe('light');
    });

    it('logs warning if SET_THEME payload format is invalid', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.SET_THEME,
            payload: {theme: 'invalid-theme'},
          },
        }),
      );

      expect(warnSpy).toHaveBeenCalledWith('PreviewBridge: Malformed SET_THEME payload received:', {
        theme: 'invalid-theme',
      });
    });

    it('re-applies theme styles to document.documentElement and document.body cleanly on repeated calls', () => {
      bridge.applyThemeToDom(ThemePreference.DARK);
      expect(document.documentElement.classList.contains('dark-theme')).toBe(true);
      expect(document.body.classList.contains('dark-theme')).toBe(true);

      bridge.applyThemeToDom(ThemePreference.DARK);
      expect(document.documentElement.classList.contains('dark-theme')).toBe(true);
      expect(document.body.classList.contains('dark-theme')).toBe(true);
    });

    it('logs error if onThemeChange callback throws an exception', () => {
      const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
      const processor = {processMessages: vi.fn()};

      bridge.attachRenderer(processor, {
        surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
        onSurfaceReady: vi.fn(),
        onThemeChange: () => {
          throw new Error('Theme callback crashed');
        },
      });

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.SET_THEME,
            payload: {theme: ThemePreference.DARK},
          },
        }),
      );

      expect(errorSpy).toHaveBeenCalledWith(
        'PreviewBridge: Error inside onThemeChange callback:',
        expect.any(Error),
      );
    });

    it('immediately invokes onThemeChange with current applied theme when attachRenderer is called', () => {
      bridge.applyThemeToDom(ThemePreference.DARK);

      const onThemeChange = vi.fn();
      const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
      const processor = {processMessages: vi.fn()};

      bridge.attachRenderer(processor, {
        surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
        onSurfaceReady: vi.fn(),
        onThemeChange,
      });

      expect(onThemeChange).toHaveBeenCalledTimes(1);
      expect(onThemeChange).toHaveBeenCalledWith(ThemePreference.DARK);
    });

    it('logs error if onThemeChange callback throws an exception during attachRenderer', () => {
      bridge.applyThemeToDom(ThemePreference.DARK);

      const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
      const processor = {processMessages: vi.fn()};

      bridge.attachRenderer(processor, {
        surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
        onSurfaceReady: vi.fn(),
        onThemeChange: () => {
          throw new Error('Attachment theme callback crashed');
        },
      });

      expect(errorSpy).toHaveBeenCalledWith(
        'PreviewBridge: Error inside onThemeChange callback during attachment:',
        expect.any(Error),
      );
    });
  });

  describe('Surface Dimension & Dynamic Height Synchronization', () => {
    it('dispatches SURFACE_RESIZE with computed dimensions', () => {
      const spy = vi.spyOn(window.parent, 'postMessage');

      Object.defineProperty(document.body, 'scrollHeight', {value: 450, configurable: true});
      Object.defineProperty(document.body, 'scrollWidth', {value: 800, configurable: true});

      bridge.dispatchSurfaceResize();

      expect(spy).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.SURFACE_RESIZE,
          payload: {
            height: 450,
            width: 800,
          },
        },
        window.location.origin || '*',
      );
    });

    it('sends the first report of a burst at once and coalesces the rest into the latest', () => {
      vi.useFakeTimers();
      const spy = vi.spyOn(window.parent, 'postMessage');
      const resizeMessages = () =>
        spy.mock.calls
          .map(([message]) => message as {type: string; payload: {height: number}})
          .filter(message => message.type === PreviewBridgeMessageType.SURFACE_RESIZE);

      for (const height of [100, 120, 140]) {
        Object.defineProperty(document.body, 'scrollHeight', {value: height, configurable: true});
        bridge.dispatchSurfaceResize();
      }
      expect(resizeMessages().map(message => message.payload.height)).toEqual([100]);

      vi.advanceTimersByTime(16);
      expect(resizeMessages().map(message => message.payload.height)).toEqual([100, 140]);
      vi.useRealTimers();
    });

    it('drops a forced report that repeats the last one but sends a readiness change', () => {
      vi.useFakeTimers();
      const spy = vi.spyOn(window.parent, 'postMessage');
      const resizeMessages = () =>
        spy.mock.calls
          .map(([message]) => message as {type: string; payload: Record<string, unknown>})
          .filter(message => message.type === PreviewBridgeMessageType.SURFACE_RESIZE);
      Object.defineProperty(document.body, 'scrollHeight', {value: 300, configurable: true});

      bridge.dispatchSurfaceResize(true);
      vi.advanceTimersByTime(16);
      bridge.dispatchSurfaceResize(true);
      vi.advanceTimersByTime(16);
      expect(resizeMessages()).toHaveLength(1);

      bridge['contentReady'] = true;
      bridge.dispatchSurfaceResize(true);
      vi.advanceTimersByTime(16);
      expect(resizeMessages().map(message => message.payload['contentReady'])).toEqual([
        undefined,
        true,
      ]);
      vi.useRealTimers();
    });

    it('triggers dispatchSurfaceResize upon attachRenderer', () => {
      const resizeSpy = vi.spyOn(bridge, 'dispatchSurfaceResize');
      const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
      const processor = {processMessages: vi.fn()};

      bridge.attachRenderer(processor, {
        surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
        onSurfaceReady: vi.fn(),
      });

      expect(resizeSpy).toHaveBeenCalled();
    });

    it('cleans up resize observers and event listeners on destroy', () => {
      const destroySpy = vi.spyOn(bridge['surfaceResizeObserver'], 'destroy');
      bridge.destroy();
      expect(destroySpy).toHaveBeenCalled();
    });

    it('does not start waitForInitialContent when processMessages throws during a streaming render', async () => {
      vi.useFakeTimers();
      const onInitialRender = vi.fn().mockResolvedValue(undefined);
      const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
      const processor = {
        processMessages: vi.fn(() => {
          throw new Error('Partial stream error');
        }),
      };

      bridge.attachRenderer(processor, {
        surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
        onSurfaceReady: vi.fn(),
        onInitialRender,
      });

      Object.defineProperty(document.body, 'scrollHeight', {value: 300, configurable: true});
      Object.defineProperty(document.body, 'scrollWidth', {value: 600, configurable: true});

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            isStreaming: true,
            payload: [
              {version: 'v0.9', createSurface: {surfaceId: 's1'}},
              {
                version: 'v0.9',
                updateComponents: {surfaceId: 's1', components: [{id: 'root', component: 'Text'}]},
              },
            ],
          },
        }),
      );

      await vi.advanceTimersByTimeAsync(500);
      expect(onInitialRender).not.toHaveBeenCalled();
      expect(bridge['contentReady']).toBe(false);
      vi.useRealTimers();
    });

    it('keeps contentReady false when settle caps while unmeasurable and settles once measurable', async () => {
      vi.useFakeTimers();
      const spy = vi.spyOn(window.parent, 'postMessage');
      const resizePayloads = () =>
        spy.mock.calls
          .map(([message]) => message as {type: string; payload: Record<string, unknown>})
          .filter(message => message.type === PreviewBridgeMessageType.SURFACE_RESIZE)
          .map(message => message.payload);

      const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
      const processor = {processMessages: vi.fn()};

      // Start hidden (height 0 -> measure() returns null).
      Object.defineProperty(document.body, 'scrollHeight', {value: 0, configurable: true});
      Object.defineProperty(document.body, 'scrollWidth', {value: 0, configurable: true});

      bridge.attachRenderer(processor, {
        surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
        onSurfaceReady: vi.fn(),
        onInitialRender: () => Promise.resolve(),
      });
      spy.mockClear();

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [
              {version: 'v0.9', createSurface: {surfaceId: 's1'}},
              {
                version: 'v0.9',
                updateComponents: {surfaceId: 's1', components: [{id: 'root', component: 'Text'}]},
              },
            ],
          },
        }),
      );

      // Exceed CONTENT_SETTLE_MAX_MS (2000ms) while the iframe is still hidden (height 0).
      await vi.advanceTimersByTimeAsync(2100);
      expect(bridge['contentReady']).toBe(false);
      expect(resizePayloads()).toEqual([]);

      // The iframe becomes visible at an initial unconverged height (200px), then grows to 320px.
      Object.defineProperty(document.body, 'scrollHeight', {value: 200, configurable: true});
      Object.defineProperty(document.body, 'scrollWidth', {value: 500, configurable: true});
      bridge.dispatchSurfaceResize();
      await vi.advanceTimersByTimeAsync(50);

      expect(bridge['contentReady']).toBe(false);
      expect(resizePayloads()).toEqual([{height: 200, width: 500, contentReady: false}]);

      Object.defineProperty(document.body, 'scrollHeight', {value: 320, configurable: true});
      bridge.dispatchSurfaceResize();
      await vi.advanceTimersByTimeAsync(50);
      expect(bridge['contentReady']).toBe(false);

      // Once 320px stays quiet for CONTENT_QUIET_MS (150ms) and scheduleSurfaceResize(true) flushes,
      // contentReady flips to true.
      await vi.advanceTimersByTimeAsync(160);
      expect(bridge['contentReady']).toBe(true);
      expect(resizePayloads().at(-1)).toEqual({height: 320, width: 500, contentReady: true});
      vi.useRealTimers();
    });
  });
  describe('Error Propagation and Handshake', () => {
    let processMessagesMock: ReturnType<typeof vi.fn>;
    let onErrorMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      processMessagesMock = vi.fn();
      onErrorMock = vi.fn();
      const mockGroup = {onSurfaceCreated: {subscribe: vi.fn()}};
      bridge.attachRenderer(
        {processMessages: processMessagesMock},
        {
          surfaceGroup: mockGroup as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
          onError: onErrorMock,
        },
      );
      // clear the initial RENDERER_READY message
      (window.parent.postMessage as unknown as {mockClear: () => void}).mockClear();
    });

    it('suppresses onError callback when isStreaming is true despite processMessages throwing', async () => {
      processMessagesMock.mockImplementation(() => {
        throw new Error('Bad JSON');
      });

      const payload = {
        isStreaming: true,
        payload: [{version: 'v0.9', updateComponents: {surfaceId: 's1', components: []}}],
      };
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {type: PreviewBridgeMessageType.RENDER_A2UI, ...payload},
          source: window.parent,
          origin: window.location.origin,
        }),
      );

      // wait for setTimeout
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(onErrorMock).not.toHaveBeenCalled();
      expect(window.parent.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: PreviewBridgeMessageType.RENDER_ERROR,
          error: expect.any(String),
        }),
        expect.anything(),
      );
    });

    it('invokes onError callback when processMessages throws during non-streaming edits', async () => {
      const err = new Error('Syntax Error');
      processMessagesMock.mockImplementation(() => {
        throw err;
      });

      const payload = {
        payload: [{version: 'v0.9', updateComponents: {surfaceId: 's1', components: []}}],
      };
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {type: PreviewBridgeMessageType.RENDER_A2UI, ...payload},
          source: window.parent,
          origin: window.location.origin,
        }),
      );

      await new Promise(resolve => setTimeout(resolve, 0));
      expect(onErrorMock).toHaveBeenCalledWith(err);
      expect(window.parent.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: PreviewBridgeMessageType.RENDER_ERROR,
          error: expect.any(String),
        }),
        expect.anything(),
      );
    });

    it('emits RENDER_SUCCESS and RENDER_ERROR bridge messages to parent host window accordingly', async () => {
      const payload = {
        payload: [{version: 'v0.9', updateComponents: {surfaceId: 's1', components: []}}],
      };

      // Clean success
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {type: PreviewBridgeMessageType.RENDER_A2UI, ...payload},
          source: window.parent,
          origin: window.location.origin,
        }),
      );

      await new Promise(resolve => setTimeout(resolve, 0));
      expect(window.parent.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({type: PreviewBridgeMessageType.RENDER_SUCCESS}),
        expect.anything(),
      );
      expect(onErrorMock).toHaveBeenCalledWith(null);
    });

    it('clears active errors via onError(null) on successful render when isStreaming is true', async () => {
      const payload = {
        isStreaming: true,
        payload: [{version: 'v0.9', updateComponents: {surfaceId: 's1', components: []}}],
      };

      window.dispatchEvent(
        new MessageEvent('message', {
          data: {type: PreviewBridgeMessageType.RENDER_A2UI, ...payload},
          source: window.parent,
          origin: window.location.origin,
        }),
      );

      await new Promise(resolve => setTimeout(resolve, 0));
      expect(onErrorMock).toHaveBeenCalledWith(null);
      expect(window.parent.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({type: PreviewBridgeMessageType.RENDER_SUCCESS}),
        expect.anything(),
      );
    });

    it('echoes renderId on RENDER_SUCCESS and RENDER_ERROR when provided, and omits it when untagged', async () => {
      const postSpy = vi.mocked(window.parent.postMessage);
      postSpy.mockClear();

      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            renderId: 'render-tagged-1',
            payload: [{version: 'v0.9', updateComponents: {surfaceId: 's1', components: []}}],
          },
          source: window.parent,
          origin: window.location.origin,
        }),
      );

      expect(postSpy).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.RENDER_SUCCESS,
          renderId: 'render-tagged-1',
        },
        expect.anything(),
      );

      postSpy.mockClear();
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [{version: 'v0.9', updateComponents: {surfaceId: 's1', components: []}}],
          },
          source: window.parent,
          origin: window.location.origin,
        }),
      );

      const untaggedCall = postSpy.mock.calls.find(
        c => (c[0] as {type?: string})?.type === PreviewBridgeMessageType.RENDER_SUCCESS,
      );
      expect(untaggedCall?.[0]).toEqual({type: PreviewBridgeMessageType.RENDER_SUCCESS});

      postSpy.mockClear();
      processMessagesMock.mockImplementation(() => {
        throw new Error('Render failed');
      });
      window.dispatchEvent(
        new MessageEvent('message', {
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            renderId: 'render-err-1',
            payload: [{version: 'v0.9', updateComponents: {surfaceId: 's1', components: []}}],
          },
          source: window.parent,
          origin: window.location.origin,
        }),
      );

      expect(postSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: PreviewBridgeMessageType.RENDER_ERROR,
          renderId: 'render-err-1',
        }),
        expect.anything(),
      );
    });

    it('coalesces overlapping createSurface dispatches and echoes only the latest renderId without clobbering synchronous sends', async () => {
      vi.useFakeTimers();
      try {
        const postSpy = vi.mocked(window.parent.postMessage);
        postSpy.mockClear();

        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: PreviewBridgeMessageType.RENDER_A2UI,
              renderId: 'render-coalesced-1',
              payload: [{version: 'v0.9', createSurface: {surfaceId: 's1', catalogId: 'c1'}}],
            },
            source: window.parent,
            origin: window.location.origin,
          }),
        );

        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: PreviewBridgeMessageType.RENDER_A2UI,
              renderId: 'render-coalesced-2',
              payload: [{version: 'v0.9', createSurface: {surfaceId: 's1', catalogId: 'c1'}}],
            },
            source: window.parent,
            origin: window.location.origin,
          }),
        );

        // Non-createSurface message while a createSurface timer is pending queues behind it
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: PreviewBridgeMessageType.RENDER_A2UI,
              payload: [
                {
                  version: '1.0',
                  callRendererFunction: {
                    surfaceId: 's1',
                    functionCallId: 'fn-1',
                    callFunction: {'@call': 'ping'},
                  },
                },
              ],
            },
            source: window.parent,
            origin: window.location.origin,
          }),
        );

        expect(
          postSpy.mock.calls.filter(
            c => (c[0] as {type?: string})?.type === PreviewBridgeMessageType.RENDER_SUCCESS,
          ),
        ).toHaveLength(0);

        vi.runAllTimers();

        const deferredSuccess = postSpy.mock.calls
          .filter(c => (c[0] as {type?: string})?.type === PreviewBridgeMessageType.RENDER_SUCCESS)
          .map(c => c[0]);
        expect(deferredSuccess).toEqual([
          {type: PreviewBridgeMessageType.RENDER_SUCCESS, renderId: 'render-coalesced-2'},
          {type: PreviewBridgeMessageType.RENDER_SUCCESS},
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('executes deferred follow-up updates after a pending createSurface in FIFO order and discards them if superseded by a newer createSurface', () => {
      vi.useFakeTimers();
      try {
        const postSpy = vi.mocked(window.parent.postMessage);
        postSpy.mockClear();
        processMessagesMock.mockClear();

        // P1: createSurface (render-1) schedules deferred timer
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: PreviewBridgeMessageType.RENDER_A2UI,
              renderId: 'render-1',
              payload: [{version: 'v0.9', createSurface: {surfaceId: 's1', catalogId: 'c1'}}],
            },
            source: window.parent,
            origin: window.location.origin,
          }),
        );

        // P2: incremental update (render-2) arrives before P1's timer fires -> must run AFTER P1
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: PreviewBridgeMessageType.RENDER_A2UI,
              renderId: 'render-2',
              payload: [{version: 'v0.9', updateDataModel: {surfaceId: 's1', value: {step: 2}}}],
            },
            source: window.parent,
            origin: window.location.origin,
          }),
        );

        // Neither P1 nor P2 should have emitted RENDER_SUCCESS before timer flush
        expect(
          postSpy.mock.calls.filter(
            c => (c[0] as {type?: string})?.type === PreviewBridgeMessageType.RENDER_SUCCESS,
          ),
        ).toHaveLength(0);

        vi.runAllTimers();

        const successMsgs = postSpy.mock.calls
          .filter(c => (c[0] as {type?: string})?.type === PreviewBridgeMessageType.RENDER_SUCCESS)
          .map(c => c[0]);
        expect(successMsgs).toEqual([
          {type: PreviewBridgeMessageType.RENDER_SUCCESS, renderId: 'render-1'},
          {type: PreviewBridgeMessageType.RENDER_SUCCESS, renderId: 'render-2'},
        ]);

        // Verify execution order in processMessages: P1 createSurface ran before P2 updateDataModel
        const createIdx = processMessagesMock.mock.calls.findIndex(
          call =>
            Array.isArray(call[0]) &&
            call[0].some((item: Record<string, unknown>) => 'createSurface' in item),
        );
        const updateIdx = processMessagesMock.mock.calls.findIndex(
          call =>
            Array.isArray(call[0]) &&
            call[0].some((item: Record<string, unknown>) => 'updateDataModel' in item),
        );
        expect(createIdx).toBeGreaterThanOrEqual(0);
        expect(updateIdx).toBeGreaterThan(createIdx);

        // Now verify a newer createSurface discards a pending createSurface and its queued follow-ups
        postSpy.mockClear();
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: PreviewBridgeMessageType.RENDER_A2UI,
              renderId: 'render-old-1',
              payload: [{version: 'v0.9', createSurface: {surfaceId: 's1', catalogId: 'c1'}}],
            },
            source: window.parent,
            origin: window.location.origin,
          }),
        );
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: PreviewBridgeMessageType.RENDER_A2UI,
              renderId: 'render-old-2',
              payload: [{version: 'v0.9', updateDataModel: {surfaceId: 's1', value: {step: 99}}}],
            },
            source: window.parent,
            origin: window.location.origin,
          }),
        );
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: PreviewBridgeMessageType.RENDER_A2UI,
              renderId: 'render-new-3',
              payload: [{version: 'v0.9', createSurface: {surfaceId: 's1', catalogId: 'c1'}}],
            },
            source: window.parent,
            origin: window.location.origin,
          }),
        );

        vi.runAllTimers();

        const supersedingSuccess = postSpy.mock.calls
          .filter(c => (c[0] as {type?: string})?.type === PreviewBridgeMessageType.RENDER_SUCCESS)
          .map(c => c[0]);
        expect(supersedingSuccess).toEqual([
          {type: PreviewBridgeMessageType.RENDER_SUCCESS, renderId: 'render-new-3'},
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('preserves queued RPC envelopes and pendingRenderId across a superseding createSurface', () => {
      vi.useFakeTimers();
      try {
        const postSpy = vi.mocked(window.parent.postMessage);
        postSpy.mockClear();
        processMessagesMock.mockClear();

        // 1. Tagged createSurface schedules deferred render
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: PreviewBridgeMessageType.RENDER_A2UI,
              renderId: 'render-tagged-1',
              payload: [{version: '1.0', createSurface: {surfaceId: 's1', catalogId: 'c1'}}],
            },
            source: window.parent,
            origin: window.location.origin,
          }),
        );

        // 2. Queued mixed payload with superseded surface update + RPC envelopes
        const queuedRpcCall = {
          version: '1.0',
          callRendererFunction: {
            surfaceId: 's1',
            functionCallId: 'fn-queued-1',
            callFunction: {['@call']: 'focusInput'},
          },
        };
        const queuedAgentResp = {
          version: '1.0',
          agentFunctionResponse: {
            functionCallId: 'agent-fn-1',
            value: {ok: true},
          },
        };
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: PreviewBridgeMessageType.RENDER_A2UI,
              renderId: 'render-rpc-2',
              payload: [
                {version: '1.0', updateDataModel: {surfaceId: 's1', value: {stale: true}}},
                queuedRpcCall,
                queuedAgentResp,
              ],
            },
            source: window.parent,
            origin: window.location.origin,
          }),
        );

        // 3. Superseding untagged createSurface coalesces in the same tick
        const newSurfacePayload = [
          {version: '1.0', createSurface: {surfaceId: 's1', catalogId: 'c1'}},
        ];
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: PreviewBridgeMessageType.RENDER_A2UI,
              payload: newSurfacePayload,
            },
            source: window.parent,
            origin: window.location.origin,
          }),
        );

        vi.runAllTimers();

        // Superseded updateDataModel was dropped, while new createSurface (with pre-delete) + queued RPC envelopes ran in order
        const processedBatches = processMessagesMock.mock.calls.map(c => c[0]);
        expect(processedBatches).toEqual([
          [{version: '1.0', deleteSurface: {surfaceId: 's1'}}],
          newSurfacePayload,
          [queuedRpcCall, queuedAgentResp],
        ]);

        // Preserved renderId ('render-tagged-1' from superseded createSurface, and 'render-rpc-2' from RPC follow-up)
        const successMsgs = postSpy.mock.calls
          .filter(c => (c[0] as {type?: string})?.type === PreviewBridgeMessageType.RENDER_SUCCESS)
          .map(c => c[0]);
        expect(successMsgs).toEqual([
          {type: PreviewBridgeMessageType.RENDER_SUCCESS, renderId: 'render-tagged-1'},
          {type: PreviewBridgeMessageType.RENDER_SUCCESS, renderId: 'render-rpc-2'},
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('drops queued items whose RPC key is explicitly undefined when a superseding createSurface arrives', () => {
      vi.useFakeTimers();
      let unsubscribeHandle: {unsubscribe(): void} | undefined;
      try {
        const processMessagesMock = vi.fn();
        const surfaceGroupMock = {onSurfaceCreated: {subscribe: vi.fn()}};
        unsubscribeHandle = bridge.attachRenderer(
          {processMessages: processMessagesMock} as unknown as Parameters<
            typeof bridge.attachRenderer
          >[0],
          {
            surfaceGroup: surfaceGroupMock as unknown as Parameters<
              typeof bridge.attachRenderer
            >[1]['surfaceGroup'],
            onSurfaceReady: vi.fn(),
          },
        );

        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: PreviewBridgeMessageType.RENDER_A2UI,
              payload: [{version: '1.0', createSurface: {surfaceId: 's1', catalogId: 'c1'}}],
            },
            source: window.parent,
            origin: window.location.origin,
          }),
        );

        // Payload has an explicit `undefined` RPC key alongside a surface update
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: PreviewBridgeMessageType.RENDER_A2UI,
              payload: [
                {
                  version: '1.0',
                  updateDataModel: {surfaceId: 's1', value: {stale: true}},
                  callRendererFunction: undefined,
                },
              ],
            },
            source: window.parent,
            origin: window.location.origin,
          }),
        );

        const newSurfacePayload = [
          {version: '1.0', createSurface: {surfaceId: 's1', catalogId: 'c1'}},
        ];
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: PreviewBridgeMessageType.RENDER_A2UI,
              payload: newSurfacePayload,
            },
            source: window.parent,
            origin: window.location.origin,
          }),
        );

        vi.runAllTimers();

        const processedBatches = processMessagesMock.mock.calls.map(c => c[0]);
        expect(processedBatches).toEqual([
          [{version: '1.0', deleteSurface: {surfaceId: 's1'}}],
          newSurfacePayload,
        ]);
      } finally {
        unsubscribeHandle?.unsubscribe();
        vi.useRealTimers();
      }
    });
  });

  describe('Outbound RPC Channel and Processor Management', () => {
    it('sendOutboundMessage stamps canonical version 1.0 by default and dispatches SEND_TO_SERVER', () => {
      bridge.sendOutboundMessage({
        callAgentFunction: {
          surfaceId: 'surf-1',
          functionCallId: 'call-1',
          callFunction: {'@call': 'fetchData'},
        },
      });

      expect(window.parent.postMessage).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.SEND_TO_SERVER,
          payload: {
            version: '1.0',
            callAgentFunction: {
              surfaceId: 'surf-1',
              functionCallId: 'call-1',
              callFunction: {'@call': 'fetchData'},
            },
          },
        },
        window.location.origin,
      );
    });

    it('sendOutboundMessage preserves explicit version if already present', () => {
      bridge.sendOutboundMessage({
        version: 'v1.0',
        rendererFunctionResponse: {
          functionCallId: 'call-2',
          result: {status: 'ok'},
        },
      });

      expect(window.parent.postMessage).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.SEND_TO_SERVER,
          payload: {
            version: 'v1.0',
            rendererFunctionResponse: {
              functionCallId: 'call-2',
              result: {status: 'ok'},
            },
          },
        },
        window.location.origin,
      );
    });

    it('manages active processor via attachRenderer, getActiveProcessor, and destroy', () => {
      const mockProcessor = {processMessages: vi.fn()};
      expect(bridge.getActiveProcessor()).toBeUndefined();

      bridge.attachRenderer(mockProcessor, {
        surfaceGroup: {onSurfaceCreated: {subscribe: vi.fn()}} as unknown as SurfaceGroupLike,
        onSurfaceReady: vi.fn(),
      });
      expect(bridge.getActiveProcessor()).toBe(mockProcessor);

      bridge.destroy();
      expect(bridge.getActiveProcessor()).toBeUndefined();
    });
  });

  describe('Multi-Catalog Handshake Resolution', () => {
    it('resolves multiple catalogs, stamps protocolVersion and $id without mutating original objects, and dispatches {catalog, catalogs}', async () => {
      const cat1Schema = Object.freeze({
        catalogId: 'basic-cat',
        title: 'Basic Catalog',
        protocolVersion: '0.9',
        components: {Text: {}},
      });
      const cat2 = {
        id: 'mcp-cat',
        protocolVersion: '1.0',
        catalogSchema: Object.freeze({
          $id: 'mcp-cat',
          title: 'MCP Catalog',
          functions: {callTool: {}},
        }),
      };

      bridge.attachRenderer(
        {processMessages: vi.fn()},
        {
          surfaceGroup: {
            onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
          } as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
          catalogs: [cat1Schema, cat2],
        },
      );

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {type: PreviewBridgeMessageType.GET_CATALOG},
        }),
      );

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(window.parent.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: PreviewBridgeMessageType.A2UI_CATALOG,
          payload: expect.objectContaining({
            catalogId: 'basic-cat',
            $id: 'basic-cat',
            title: 'Basic Catalog',
            catalog: expect.objectContaining({
              catalogId: 'basic-cat',
              $id: 'basic-cat',
              protocolVersion: '0.9',
            }),
            catalogs: expect.arrayContaining([
              expect.objectContaining({
                catalogId: 'basic-cat',
                $id: 'basic-cat',
                protocolVersion: '0.9',
              }),
              expect.objectContaining({
                catalogId: 'mcp-cat',
                $id: 'mcp-cat',
                protocolVersion: '1.0',
              }),
            ]),
          }),
        }),
        window.location.origin,
      );
    });

    it('supports async factory function in catalogs configuration', async () => {
      const asyncCatalogFactory = async () => ({
        catalogId: 'async-cat',
        components: {CustomComp: {}},
      });

      bridge.attachRenderer(
        {processMessages: vi.fn()},
        {
          surfaceGroup: {
            onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
          } as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
          catalogs: [asyncCatalogFactory],
        },
      );

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {type: PreviewBridgeMessageType.GET_CATALOG},
        }),
      );

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(window.parent.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: PreviewBridgeMessageType.A2UI_CATALOG,
          payload: expect.objectContaining({
            catalogId: 'async-cat',
            $id: 'async-cat',
          }),
        }),
        window.location.origin,
      );
    });
  });

  describe('aliasSingleCatalogId', () => {
    it('stamps the resolved catalogId onto a single mutable catalog', () => {
      const catalog: {id?: string} = {};
      bridge.aliasSingleCatalogId('resolved-cat', [catalog]);
      expect(catalog.id).toBe('resolved-cat');
    });

    it('tolerates a frozen catalog object without throwing', () => {
      const frozenCatalog = Object.freeze({id: 'original-cat', components: {}});
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        expect(() => bridge.aliasSingleCatalogId('resolved-cat', frozenCatalog)).not.toThrow();
        expect(frozenCatalog.id).toBe('original-cat');
        expect(warnSpy).toHaveBeenCalledOnce();
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  describe('Multi-Surface Reset and v1.0 Initial Content', () => {
    it('resets all surface IDs in a multi-surface batch and notifies onSurfaceReady with firstSurfaceId', () => {
      vi.useFakeTimers();
      const processSpy = vi.fn();
      const readySpy = vi.fn();
      bridge.attachRenderer(
        {processMessages: processSpy},
        {
          surfaceGroup: {
            onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
          } as unknown as SurfaceGroupLike,
          onSurfaceReady: readySpy,
        },
      );

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [
              {version: 'v1.0', createSurface: {surfaceId: 'surf-x', catalogId: 'c1'}},
              {version: 'v1.0', createSurface: {surfaceId: 'surf-y', catalogId: 'c2'}},
            ],
          },
        }),
      );

      // Fast-forward step 2
      vi.runAllTimers();

      // Ensure pre-delete was called for both surfaces with strategy version 1.0
      expect(processSpy).toHaveBeenCalledWith([
        {version: '1.0', deleteSurface: {surfaceId: 'surf-x'}},
      ]);
      expect(processSpy).toHaveBeenCalledWith([
        {version: '1.0', deleteSurface: {surfaceId: 'surf-y'}},
      ]);
      expect(readySpy).toHaveBeenCalledWith('surf-x');
      vi.useRealTimers();
    });

    it('preserves active 1.0 protocol version across DATA_MODEL_CHANGE, null reset deleteSurface, and sendAction', () => {
      vi.useFakeTimers();
      const processSpy = vi.fn();
      const postMessageSpy = vi.spyOn(window.parent, 'postMessage');
      const conn = bridge.attachRenderer(
        {processMessages: processSpy},
        {
          surfaceGroup: {
            onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
          } as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
        },
      );

      // Render a v1.0 surface
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [{version: '1.0', createSurface: {surfaceId: 'surf-v10', catalogId: 'c1'}}],
          },
        }),
      );
      vi.runAllTimers();
      processSpy.mockClear();
      postMessageSpy.mockClear();

      // 1. DATA_MODEL_CHANGE must emit canonical version: '1.0'
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
            payload: {updateDataModel: {surfaceId: 'surf-v10', path: '/count', value: 5}},
          },
        }),
      );
      expect(processSpy).toHaveBeenCalledWith([
        {version: '1.0', updateDataModel: {surfaceId: 'surf-v10', path: '/count', value: 5}},
      ]);

      // 2. sendAction without explicit version uses negotiated/active '1.0'
      bridge.sendAction({name: 'submit'});
      expect(postMessageSpy).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.SEND_TO_SERVER,
          payload: {version: '1.0', action: {name: 'submit'}},
        },
        window.location.origin,
      );

      // 3. Explicit null reset dispatches deleteSurface with version: '1.0'
      processSpy.mockClear();
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: null,
          },
        }),
      );
      expect(processSpy).toHaveBeenCalledWith([
        {version: '1.0', deleteSurface: {surfaceId: 'surf-v10'}},
      ]);

      // 4. Detaching resets default sendAction version back to 'v0.9'
      conn.unsubscribe();
      postMessageSpy.mockClear();
      bridge.sendAction({name: 'legacyClick'});
      expect(postMessageSpy).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.SEND_TO_SERVER,
          payload: {version: 'v0.9', action: {name: 'legacyClick'}},
        },
        window.location.origin,
      );
      vi.useRealTimers();
    });

    it('does not corrupt activeProtocolVersion when RENDER_A2UI payload fails validation in processMessages', () => {
      vi.useFakeTimers();
      const processSpy = vi.fn();
      const postMessageSpy = vi.spyOn(window.parent, 'postMessage');
      const conn = bridge.attachRenderer(
        {processMessages: processSpy},
        {
          surfaceGroup: {
            onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
          } as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
        },
      );

      // Initially activeProtocolVersion is 'v0.9'
      bridge.sendAction({name: 'action0'});
      expect(postMessageSpy).toHaveBeenLastCalledWith(
        {
          type: PreviewBridgeMessageType.SEND_TO_SERVER,
          payload: {version: 'v0.9', action: {name: 'action0'}},
        },
        window.location.origin,
      );

      // Make processor throw when receiving invalid v1.0 payload
      processSpy.mockImplementation(() => {
        throw new Error('A2uiValidationError: invalid component');
      });

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [{version: '1.0', createSurface: {surfaceId: 'surf-fail', catalogId: 'c1'}}],
          },
        }),
      );
      vi.runAllTimers();

      // RENDER_ERROR should have been sent
      expect(postMessageSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: PreviewBridgeMessageType.RENDER_ERROR,
        }),
        window.location.origin,
      );

      // Crucially, activeProtocolVersion must NOT have flipped to '1.0'
      bridge.sendAction({name: 'actionAfterFail'});
      expect(postMessageSpy).toHaveBeenLastCalledWith(
        {
          type: PreviewBridgeMessageType.SEND_TO_SERVER,
          payload: {version: 'v0.9', action: {name: 'actionAfterFail'}},
        },
        window.location.origin,
      );

      conn.unsubscribe();
      vi.useRealTimers();
    });

    it('honors explicit catalogJson override over single-catalog catalogs extraction (MOD-1)', async () => {
      const overrideJson = {
        catalogId: 'https://custom.example.com/override_catalog.json',
        protocolVersion: '1.0',
        components: {CustomCard: {}},
      };
      const runtimeCatalog = {
        id: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
        protocolVersion: '1.0',
        catalogSchema: {
          $id: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
          components: {Text: {}},
        },
      };

      bridge.attachRenderer(
        {processMessages: vi.fn()},
        {
          surfaceGroup: {
            onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
          } as unknown as SurfaceGroupLike,
          onSurfaceReady: vi.fn(),
          catalogs: [runtimeCatalog],
          catalogJson: overrideJson,
        },
      );

      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {type: PreviewBridgeMessageType.GET_CATALOG},
        }),
      );

      await new Promise(resolve => setTimeout(resolve, 10));

      expect(window.parent.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: PreviewBridgeMessageType.A2UI_CATALOG,
          payload: expect.objectContaining({
            catalogId: 'https://custom.example.com/override_catalog.json',
          }),
        }),
        window.location.origin,
      );
    });

    describe('normalizeCatalogEntry title, description, and fallback metadata', () => {
      it('preserves explicit title and description from catalog object', async () => {
        const catalog = {
          $id: 'https://example.com/titled-catalog.json',
          catalogId: 'https://example.com/titled-catalog.json',
          title: 'Custom Title',
          description: 'Custom Description',
        };

        bridge.attachRenderer(
          {processMessages: vi.fn()},
          {
            surfaceGroup: {onSurfaceCreated: {subscribe: vi.fn()}} as unknown as SurfaceGroupLike,
            onSurfaceReady: vi.fn(),
            catalogs: [catalog],
          },
        );

        window.dispatchEvent(
          new MessageEvent('message', {
            source: window.parent,
            origin: window.location.origin,
            data: {type: PreviewBridgeMessageType.GET_CATALOG},
          }),
        );

        await new Promise(resolve => setTimeout(resolve, 10));

        expect(window.parent.postMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload: expect.objectContaining({
              title: 'Custom Title',
              description: 'Custom Description',
            }),
          }),
          window.location.origin,
        );
      });

      it('extracts title and description from toJson() when catalogSchema is not present', async () => {
        const catalog = {
          $id: 'https://example.com/tojson-catalog.json',
          catalogId: 'https://example.com/tojson-catalog.json',
          toJson: () => ({
            title: 'Title From ToJson',
            description: 'Description From ToJson',
          }),
        };

        bridge.attachRenderer(
          {processMessages: vi.fn()},
          {
            surfaceGroup: {onSurfaceCreated: {subscribe: vi.fn()}} as unknown as SurfaceGroupLike,
            onSurfaceReady: vi.fn(),
            catalogs: [catalog],
          },
        );

        window.dispatchEvent(
          new MessageEvent('message', {
            source: window.parent,
            origin: window.location.origin,
            data: {type: PreviewBridgeMessageType.GET_CATALOG},
          }),
        );

        await new Promise(resolve => setTimeout(resolve, 10));

        expect(window.parent.postMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload: expect.objectContaining({
              title: 'Title From ToJson',
              description: 'Description From ToJson',
            }),
          }),
          window.location.origin,
        );
      });

      it('extracts title from catalogSchema when title is omitted on root object', async () => {
        const catalog = {
          $id: 'https://example.com/schema-titled-catalog.json',
          catalogId: 'https://example.com/schema-titled-catalog.json',
          catalogSchema: {
            title: 'Schema Title',
          },
        };

        bridge.attachRenderer(
          {processMessages: vi.fn()},
          {
            surfaceGroup: {onSurfaceCreated: {subscribe: vi.fn()}} as unknown as SurfaceGroupLike,
            onSurfaceReady: vi.fn(),
            catalogs: [catalog],
          },
        );

        window.dispatchEvent(
          new MessageEvent('message', {
            source: window.parent,
            origin: window.location.origin,
            data: {type: PreviewBridgeMessageType.GET_CATALOG},
          }),
        );

        await new Promise(resolve => setTimeout(resolve, 10));

        expect(window.parent.postMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload: expect.objectContaining({
              title: 'Schema Title',
            }),
          }),
          window.location.origin,
        );
      });

      it('does not invoke toJson when catalogSchema is present even without title or description', async () => {
        const mcpCatalog = createMcpFunctionsCatalog();
        const mcpToJsonSpy =
          typeof (mcpCatalog as unknown as {toJson?: unknown}).toJson === 'function'
            ? vi.spyOn(mcpCatalog as unknown as {toJson: () => unknown}, 'toJson')
            : vi.fn(() => ({title: 'Unexpected'}));
        if (typeof (mcpCatalog as unknown as {toJson?: unknown}).toJson !== 'function') {
          (mcpCatalog as unknown as {toJson: () => unknown}).toJson = mcpToJsonSpy;
        }

        const catalogLikeToJson = vi.fn(() => ({
          title: 'Should Not Call',
          description: 'Should Not Call',
        }));
        const untitledCatalogLike = {
          id: 'https://example.com/untitled-schema-catalog.json',
          catalogSchema: {
            $id: 'https://example.com/untitled-schema-catalog.json',
            components: {Text: {}},
          },
          toJson: catalogLikeToJson,
        };

        bridge.attachRenderer(
          {processMessages: vi.fn()},
          {
            surfaceGroup: {onSurfaceCreated: {subscribe: vi.fn()}} as unknown as SurfaceGroupLike,
            onSurfaceReady: vi.fn(),
            catalogs: [mcpCatalog, untitledCatalogLike],
          },
        );

        window.dispatchEvent(
          new MessageEvent('message', {
            source: window.parent,
            origin: window.location.origin,
            data: {type: PreviewBridgeMessageType.GET_CATALOG},
          }),
        );

        await new Promise(resolve => setTimeout(resolve, 10));

        expect(mcpToJsonSpy).not.toHaveBeenCalled();
        expect(catalogLikeToJson).not.toHaveBeenCalled();
        expect(window.parent.postMessage).toHaveBeenCalledWith(
          expect.objectContaining({
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload: expect.objectContaining({
              catalogs: expect.arrayContaining([
                expect.objectContaining({$id: 'https://example.com/untitled-schema-catalog.json'}),
              ]),
            }),
          }),
          window.location.origin,
        );
      });
    });

    describe('resolveCatalog single non-v1.0 runtime catalog network resolution', () => {
      it('does not access catalogSchema or toJson when network fetch succeeds', async () => {
        const originalFetch = window.fetch;
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const catalogSchemaGetter = vi.fn(() => ({
          $id: 'https://example.com/runtime-cat.json',
          components: {},
        }));
        const toJsonSpy = vi.fn(() => ({$id: 'https://example.com/runtime-cat.json'}));
        const runtimeCatalog: Record<string, unknown> = {
          id: 'https://example.com/runtime-cat.json',
          components: new Map([['Text', {}]]),
          toJson: toJsonSpy,
        };
        Object.defineProperty(runtimeCatalog, 'catalogSchema', {
          get: catalogSchemaGetter,
          configurable: true,
        });

        const networkPayload = {catalogId: 'network-cat', components: {Button: {}}};
        window.fetch = vi.fn().mockResolvedValue({
          ok: true,
          text: async () => JSON.stringify(networkPayload),
        });

        try {
          bridge.attachRenderer(
            {processMessages: vi.fn()},
            {
              surfaceGroup: {onSurfaceCreated: {subscribe: vi.fn()}} as unknown as SurfaceGroupLike,
              onSurfaceReady: vi.fn(),
              catalogs: [runtimeCatalog],
            },
          );

          window.dispatchEvent(
            new MessageEvent('message', {
              source: window.parent,
              origin: window.location.origin,
              data: {type: PreviewBridgeMessageType.GET_CATALOG},
            }),
          );

          await new Promise(resolve => setTimeout(resolve, 10));

          expect(catalogSchemaGetter).not.toHaveBeenCalled();
          expect(toJsonSpy).not.toHaveBeenCalled();
          expect(warnSpy).not.toHaveBeenCalled();
          expect(window.parent.postMessage).toHaveBeenCalledWith(
            {
              type: PreviewBridgeMessageType.A2UI_CATALOG,
              payload: {...networkPayload, $id: 'network-cat'},
            },
            window.location.origin,
          );
        } finally {
          window.fetch = originalFetch;
          warnSpy.mockRestore();
        }
      });

      it('logs a warning and falls back to in-memory schema when network fetch fails', async () => {
        const originalFetch = window.fetch;
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const runtimeCatalog = {
          id: 'https://example.com/runtime-fallback.json',
          components: new Map([['Text', {}]]),
          catalogSchema: {
            $id: 'https://example.com/runtime-fallback.json',
            components: {Text: {}},
          },
        };

        window.fetch = vi.fn().mockResolvedValue({
          ok: false,
          status: 404,
          text: async () => 'Not Found',
        });

        try {
          bridge.attachRenderer(
            {processMessages: vi.fn()},
            {
              surfaceGroup: {onSurfaceCreated: {subscribe: vi.fn()}} as unknown as SurfaceGroupLike,
              onSurfaceReady: vi.fn(),
              catalogs: [runtimeCatalog],
            },
          );

          window.dispatchEvent(
            new MessageEvent('message', {
              source: window.parent,
              origin: window.location.origin,
              data: {type: PreviewBridgeMessageType.GET_CATALOG},
            }),
          );

          await new Promise(resolve => setTimeout(resolve, 10));

          expect(warnSpy).toHaveBeenCalledWith(
            'PreviewBridge: Network catalog fetch failed, falling back to in-memory catalog schema:',
            expect.any(Error),
          );
          expect(window.parent.postMessage).toHaveBeenCalledWith(
            expect.objectContaining({
              type: PreviewBridgeMessageType.A2UI_CATALOG,
              payload: expect.objectContaining({
                $id: 'https://example.com/runtime-fallback.json',
                catalogId: 'https://example.com/runtime-fallback.json',
              }),
            }),
            window.location.origin,
          );
        } finally {
          window.fetch = originalFetch;
          warnSpy.mockRestore();
        }
      });
    });

    describe('callAgentFunction', () => {
      it('delegates to active processor callAgentFunction when available', async () => {
        const mockCall = vi.fn().mockResolvedValue({orderId: '123'});
        bridge.attachRenderer(
          {
            processMessages: vi.fn(),
            callAgentFunction: mockCall,
          },
          {
            surfaceGroup: {onSurfaceCreated: {subscribe: vi.fn()}} as unknown as SurfaceGroupLike,
            onSurfaceReady: vi.fn(),
          },
        );

        const result = await bridge.callAgentFunction(
          'surface-1',
          {'@call': 'orderCoffee', args: {size: 'medium'}},
          {functionCallId: 'fn-1'},
        );

        expect(mockCall).toHaveBeenCalledWith(
          'surface-1',
          {'@call': 'orderCoffee', args: {size: 'medium'}},
          {functionCallId: 'fn-1'},
        );
        expect(result).toEqual({orderId: '123'});
      });

      it('rejects when active processor does not support callAgentFunction', async () => {
        bridge.attachRenderer(
          {processMessages: vi.fn()},
          {
            surfaceGroup: {onSurfaceCreated: {subscribe: vi.fn()}} as unknown as SurfaceGroupLike,
            onSurfaceReady: vi.fn(),
          },
        );

        await expect(
          bridge.callAgentFunction('surface-1', {'@call': 'orderCoffee'}),
        ).rejects.toThrow(/No active renderer processor with callAgentFunction/);
      });
    });
  });

  describe('HIGHLIGHT_COMPONENT Handling', () => {
    let hostElement: HTMLElement;
    let hostChild: HTMLElement;
    let activeConnection: {unsubscribe(): void} | null = null;

    function attachMockRenderer(processMessages = vi.fn(), onSurfaceReady = vi.fn()) {
      activeConnection = bridge.attachRenderer(
        {processMessages},
        {
          surfaceGroup: {
            onSurfaceCreated: {subscribe: vi.fn().mockReturnValue({unsubscribe: vi.fn()})},
          } as unknown as SurfaceGroupLike,
          onSurfaceReady,
        },
      );
      return activeConnection;
    }

    function dispatchParentMessage(type: PreviewBridgeMessageType, payload: unknown): void {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: window.parent,
          origin: window.location.origin,
          data: {type, payload},
        }),
      );
    }

    function createSurfacePayload(...surfaceIds: string[]) {
      return surfaceIds.map(surfaceId => ({
        version: 'v0.9',
        createSurface: {
          surfaceId,
          catalogId: 'basic',
          components: [{id: 'title', component: 'Text', text: 'Updated'}],
        },
      }));
    }

    function renderSurfaces(...surfaceIds: string[]): void {
      vi.useFakeTimers();
      dispatchParentMessage(
        PreviewBridgeMessageType.RENDER_A2UI,
        createSurfacePayload(...surfaceIds),
      );
      vi.runAllTimers();
    }

    function overlays(): HTMLElement[] {
      return Array.from(
        document.querySelectorAll<HTMLElement>('[data-a2ui-inspector-overlay] > div'),
      );
    }

    beforeEach(() => {
      hostElement = document.createElement('a2ui-v09-component-host');
      hostElement.setAttribute(COMPONENT_ID_ATTRIBUTE, 'title');
      hostChild = document.createElement('span');
      vi.spyOn(hostChild, 'getBoundingClientRect').mockReturnValue(new DOMRect(12, 24, 80, 20));
      hostElement.appendChild(hostChild);
      document.body.appendChild(hostElement);
    });

    afterEach(() => {
      activeConnection?.unsubscribe();
      activeConnection = null;
      vi.useRealTimers();
      hostElement.remove();
    });

    it('advertises supportsHighlight in the RENDERER_READY handshake', () => {
      const spy = vi.spyOn(window.parent, 'postMessage');

      attachMockRenderer();

      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: PreviewBridgeMessageType.RENDERER_READY,
          supportsHighlight: true,
        }),
        window.location.origin,
      );
    });

    it('outlines the matching component host with its label', () => {
      attachMockRenderer();
      renderSurfaces('s1');

      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
        label: 'Text #title',
      });

      expect(overlays()).toHaveLength(1);
      expect(overlays()[0].textContent).toBe('Text #title');
    });

    it('ignores a non-string label instead of stringifying it', () => {
      attachMockRenderer();
      renderSurfaces('s1');

      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
        label: {bad: true},
      });

      expect(overlays()).toHaveLength(1);
      expect(overlays()[0].textContent).toBe('');
    });

    it.each<[string, unknown]>([
      ['null componentId', {surfaceId: 's1', componentId: null}],
      ['non-string surfaceId', {surfaceId: 123, componentId: 'title'}],
      ['blank surfaceId', {surfaceId: '   ', componentId: 'title'}],
      ['blank componentId', {surfaceId: 's1', componentId: '   '}],
      ['null payload', null],
    ])('clears the active highlight on %s', (_caseName, clearPayload) => {
      attachMockRenderer();
      renderSurfaces('s1');
      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
      });

      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, clearPayload);

      expect(overlays()).toHaveLength(0);
    });

    it('ignores HIGHLIGHT_COMPONENT before a renderer attaches', () => {
      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
      });

      expect(document.querySelector('[data-a2ui-inspector-overlay]')).toBeNull();
    });

    it('ignores HIGHLIGHT_COMPONENT after the renderer detaches', () => {
      const conn = attachMockRenderer();
      renderSurfaces('s1');
      conn.unsubscribe();

      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
      });

      expect(document.querySelector('[data-a2ui-inspector-overlay]')).toBeNull();
    });

    it('waits to outline a requested highlight until its surface is rendered', () => {
      attachMockRenderer();

      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
        label: 'Text #title',
      });
      expect(overlays()).toHaveLength(0);

      renderSurfaces('s1');
      expect(overlays()).toHaveLength(1);
      expect(overlays()[0].textContent).toBe('Text #title');
    });

    it('matches only the rendered first surface in a multi-surface payload', () => {
      attachMockRenderer();
      renderSurfaces('s1', 's2');

      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
        label: 'Text #title',
      });
      expect(overlays()).toHaveLength(1);

      // s2 is in activeSurfaceIds, but only s1 was passed to onSurfaceReady and rendered.
      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's2',
        componentId: 'title',
        label: 'Text #title',
      });
      expect(overlays()).toHaveLength(0);
    });

    it('repositions active highlights when surface dimensions change via SurfaceResizeObserver', () => {
      attachMockRenderer();
      renderSurfaces('s1');
      let currentRect = new DOMRect(12, 24, 80, 20);
      vi.spyOn(hostChild, 'getBoundingClientRect').mockImplementation(() => currentRect);
      // Non-empty body so SurfaceResizeObserver reports dimensions.
      vi.spyOn(document.body, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
      });

      currentRect = new DOMRect(12, 88, 80, 20);
      bridge.dispatchSurfaceResize(true);
      vi.advanceTimersToNextFrame();

      expect(overlays()[0].style.top).toBe('88px');
    });

    it('clears the highlight overlay on RENDER_A2UI reset', () => {
      attachMockRenderer();
      renderSurfaces('s1');
      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
      });

      dispatchParentMessage(PreviewBridgeMessageType.RENDER_A2UI, null);
      vi.runAllTimers();

      expect(overlays()).toHaveLength(0);
    });

    it('clears the highlight when an incremental deleteSurface removes the rendered surface', () => {
      attachMockRenderer();
      renderSurfaces('s1');
      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
      });
      expect(overlays()).toHaveLength(1);

      dispatchParentMessage(PreviewBridgeMessageType.RENDER_A2UI, [
        {version: 'v0.9', deleteSurface: {surfaceId: 's1'}},
      ]);
      vi.runAllTimers();

      expect(overlays()).toHaveLength(0);
    });

    it.each<[string, number]>([
      ['s1', 0],
      ['s2', 1],
    ])(
      'resolves a create-delete-create batch to s2 (highlighting %s produces %i overlays)',
      (surfaceId, expectedOverlays) => {
        const onSurfaceReady = vi.fn();
        attachMockRenderer(vi.fn(), onSurfaceReady);
        vi.useFakeTimers();
        dispatchParentMessage(PreviewBridgeMessageType.RENDER_A2UI, [
          ...createSurfacePayload('s1'),
          {version: 'v0.9', deleteSurface: {surfaceId: 's1'}},
          ...createSurfacePayload('s2'),
        ]);
        vi.runAllTimers();

        dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
          surfaceId,
          componentId: 'title',
        });

        expect(onSurfaceReady).toHaveBeenCalledTimes(1);
        expect(onSurfaceReady).toHaveBeenCalledWith('s2');
        expect(overlays()).toHaveLength(expectedOverlays);
      },
    );

    it('does not re-delete surfaces already removed by incremental deleteSurface on reset', () => {
      const processMessages = vi.fn();
      attachMockRenderer(processMessages);
      renderSurfaces('s1');
      dispatchParentMessage(PreviewBridgeMessageType.RENDER_A2UI, [
        {version: 'v0.9', deleteSurface: {surfaceId: 's1'}},
      ]);
      vi.runAllTimers();
      processMessages.mockClear();

      dispatchParentMessage(PreviewBridgeMessageType.RENDER_A2UI, null);

      expect(processMessages).not.toHaveBeenCalled();
    });

    it('tracks only surviving surfaces for reset when a batch deletes and recreates surfaces', () => {
      const processMessages = vi.fn();
      attachMockRenderer(processMessages);
      vi.useFakeTimers();
      dispatchParentMessage(PreviewBridgeMessageType.RENDER_A2UI, [
        ...createSurfacePayload('s1'),
        {version: 'v0.9', deleteSurface: {surfaceId: 's1'}},
        ...createSurfacePayload('s1'),
        ...createSurfacePayload('s2'),
        {version: 'v0.9', deleteSurface: {surfaceId: 's2'}},
      ]);
      vi.runAllTimers();
      processMessages.mockClear();

      dispatchParentMessage(PreviewBridgeMessageType.RENDER_A2UI, null);

      expect(processMessages).toHaveBeenCalledTimes(1);
      expect(processMessages).toHaveBeenCalledWith([
        {version: 'v0.9', deleteSurface: {surfaceId: 's1'}},
      ]);
    });

    it('removes the highlight overlay container when the renderer detaches', () => {
      const conn = attachMockRenderer();
      renderSurfaces('s1');
      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
      });

      conn.unsubscribe();

      expect(document.querySelector('[data-a2ui-inspector-overlay]')).toBeNull();
    });

    it('restores the active highlight after a two-step createSurface remount of the same surface', () => {
      attachMockRenderer();
      renderSurfaces('s1');
      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
        label: 'Text #title',
      });

      dispatchParentMessage(PreviewBridgeMessageType.RENDER_A2UI, createSurfacePayload('s1'));

      // Step 1 reset hides the stale overlay before the remount runs.
      expect(overlays()).toHaveLength(0);

      // Step 2 mounts and schedules post-render resize + highlight refresh.
      vi.runAllTimers();
      expect(overlays()).toHaveLength(1);
      expect(overlays()[0].textContent).toBe('Text #title');
    });

    it('does not redraw overlays on resize before a two-step remount completes', () => {
      attachMockRenderer();
      renderSurfaces('s1');
      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
      });
      expect(overlays()).toHaveLength(1);
      // Run rAF synchronously to model an animation frame firing before Step 2's setTimeout(0).
      const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => {
        callback(0);
        return 1;
      });
      try {
        dispatchParentMessage(PreviewBridgeMessageType.RENDER_A2UI, createSurfacePayload('s1'));
        window.dispatchEvent(new Event('resize'));

        expect(overlays()).toHaveLength(0);
      } finally {
        rafSpy.mockRestore();
      }
      vi.runAllTimers();
      expect(overlays()).toHaveLength(1);
    });

    it('does not re-apply the previous surface highlight when a remount renders a different surface', () => {
      attachMockRenderer();
      renderSurfaces('s1');
      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
        label: 'Text #title',
      });

      dispatchParentMessage(PreviewBridgeMessageType.RENDER_A2UI, createSurfacePayload('s2'));
      vi.runAllTimers();

      expect(overlays()).toHaveLength(0);
    });

    it('does not resurrect a paused highlight when a two-step createSurface remount fails', () => {
      const processMessages = vi.fn();
      attachMockRenderer(processMessages);
      renderSurfaces('s1');
      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
      });
      processMessages.mockImplementation((messages: A2uiMessage[]) => {
        if (messages.some(message => 'createSurface' in message)) {
          throw new Error('broken surface');
        }
      });

      dispatchParentMessage(PreviewBridgeMessageType.RENDER_A2UI, createSurfacePayload('s1'));
      vi.runAllTimers();

      expect(overlays()).toHaveLength(0);
    });

    it('coalesces post-render surface resize and highlight refresh into one overlay update', () => {
      attachMockRenderer();
      renderSurfaces('s1');
      const rectSpy = vi.spyOn(hostChild, 'getBoundingClientRect');
      // Non-empty body so SurfaceResizeObserver fires onResize during scheduleSurfaceResize.
      vi.spyOn(document.body, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300));
      dispatchParentMessage(PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, {
        surfaceId: 's1',
        componentId: 'title',
      });
      rectSpy.mockClear();

      dispatchParentMessage(PreviewBridgeMessageType.RENDER_A2UI, createSurfacePayload('s1'));
      vi.runAllTimers();

      expect(rectSpy).toHaveBeenCalledTimes(1);
      expect(overlays()).toHaveLength(1);
    });
  });
});

describe('safeSerialize', () => {
  it('serializes simple values accurately', () => {
    expect(safeSerialize('test')).toBe('"test"');
    expect(safeSerialize(123)).toBe('123');
    expect(safeSerialize(null)).toBe('null');
    expect(safeSerialize({a: 1})).toBe('{"a":1}');
  });

  it('handles circular references gracefully', () => {
    const obj: Record<string, unknown> = {a: 1};
    obj['self'] = obj;
    expect(safeSerialize(obj)).toBe('{"a":1,"self":"[Circular]"}');
  });

  it('serializes BigInt values', () => {
    expect(safeSerialize({big: BigInt(9007199254740991)})).toBe('{"big":"9007199254740991n"}');
  });

  it('serializes Error objects securely', () => {
    const err = new Error('Test error');
    const result = JSON.parse(safeSerialize(err));
    expect(result.name).toBe('Error');
    expect(result.message).toBe('Test error');
    expect(result.stack).toBeDefined();
  });

  it('sanitizes DOM elements', () => {
    const fakeElement = {
      nodeType: 1,
      nodeName: 'DIV',
      tagName: 'DIV',
      id: 'test-id',
      className: 'test-class',
      appendChild: () => {},
    };
    expect(safeSerialize(fakeElement)).toBe('"[Element: <div>]"');
  });

  it('returns [Unserializable] if JSON.stringify still throws', () => {
    const badObj = {
      get a() {
        throw new Error('Getter threw');
      },
    };
    expect(safeSerialize(badObj)).toBe('[Unserializable]');
  });
});
