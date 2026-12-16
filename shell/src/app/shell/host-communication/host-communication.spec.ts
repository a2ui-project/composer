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

import {TestBed} from '@angular/core/testing';
import {DefaultTarget, HostCommunication, MessageEnvelope} from './host-communication';
import {CrossFrameValidator} from '../cross-frame-validator/cross-frame-validator';
import {StartupResolution} from '../startup-resolution/startup-resolution';
import {AppConfigProvider} from '../../settings/app-config-provider/app-config-provider';
import {PreviewBridgeMessageType, ThemePreference} from 'a2ui-bridge';
import {ErrorLogger} from '../../debug/error-logger.service';
import {McpClientManagerService} from '../../mcp/mcp-client-manager.service';
import {describe, it, expect, beforeEach, afterEach, vi, type Mock} from 'vitest';
import {effect, signal, WritableSignal} from '@angular/core';

describe('HostCommunication', () => {
  let service: HostCommunication;
  let startupResolutionMock: {getResolvedRendererUrl: ReturnType<typeof vi.fn>};
  let themePreferenceSignal: WritableSignal<ThemePreference>;
  let mockErrorLogger: {
    log: Mock<(entry: unknown) => void>;
    error: Mock<(entry: unknown) => void>;
    warn: Mock<(entry: unknown) => void>;
    info: Mock<(entry: unknown) => void>;
    withTag: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    themePreferenceSignal = signal<ThemePreference>(ThemePreference.LIGHT);
    startupResolutionMock = {
      getResolvedRendererUrl: vi.fn().mockReturnValue('http://localhost:3000/renderer'),
    };

    mockErrorLogger = {
      log: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      info: vi.fn(),
      withTag: vi.fn().mockImplementation((sourceTag: string) => ({
        error: (message: string, ...args: unknown[]) =>
          mockErrorLogger.error({
            message:
              args.length > 0
                ? `${message} ${args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`
                : message,
            sourceTag,
          }),
        warn: (message: string, ...args: unknown[]) =>
          mockErrorLogger.warn({
            message:
              args.length > 0
                ? `${message} ${args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`
                : message,
            sourceTag,
          }),
        info: (message: string, ...args: unknown[]) =>
          mockErrorLogger.info({
            message:
              args.length > 0
                ? `${message} ${args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`
                : message,
            sourceTag,
          }),
        log: (message: string, ...args: unknown[]) =>
          mockErrorLogger.log({
            message:
              args.length > 0
                ? `${message} ${args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`
                : message,
            sourceTag,
          }),
      })),
    };

    TestBed.configureTestingModule({
      providers: [
        {
          provide: StartupResolution,
          useValue: startupResolutionMock,
        },
        {
          provide: AppConfigProvider,
          useValue: {
            themePreference: themePreferenceSignal,
          },
        },
        {
          provide: ErrorLogger,
          useValue: mockErrorLogger,
        },
      ],
    });

    service = TestBed.inject(HostCommunication);
  });

  afterEach(() => {
    service.ngOnDestroy();
  });

  /**
   * Changes the theme preference and lets HostCommunication's broadcast effect
   * run, as a toggle in the app does.
   */
  function changeTheme(theme: ThemePreference): void {
    themePreferenceSignal.set(theme);
    TestBed.tick();
  }

  it('initializes successfully', () => {
    expect(service).toBeTruthy();
  });

  it('validates origin and emits envelope when source and origin match', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);

    const event = new MessageEvent('message', {
      source: mockIframeWindow,
      origin: 'http://localhost:3000',
      data: {type: PreviewBridgeMessageType.RENDERER_READY, payload: {status: 'ok'}},
    });

    window.dispatchEvent(event);

    expect(service.latestEnvelope()).toEqual({
      type: PreviewBridgeMessageType.RENDERER_READY,
      payload: {status: 'ok'},
      origin: 'http://localhost:3000',
      timestamp: expect.any(Number),
      sourceWindow: mockIframeWindow,
    });
  });

  describe('with a renderer URL relative to Composer', () => {
    let base: HTMLBaseElement;

    beforeEach(() => {
      base = document.createElement('base');
      base.href = 'https://composer.example/composer/pr/7/';
      document.head.appendChild(base);
      startupResolutionMock.getResolvedRendererUrl.mockReturnValue('samples/bundled-renderer/');
    });

    afterEach(() => {
      base.remove();
    });

    it('exchanges messages with the origin the preview frame resolves it to', () => {
      const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
      service.registerIframe(mockIframeWindow);

      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'https://composer.example',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG});

      expect(service.latestEnvelope()?.origin).toBe('https://composer.example');
      expect(mockIframeWindow.postMessage).toHaveBeenCalledWith(
        {type: PreviewBridgeMessageType.GET_CATALOG},
        'https://composer.example',
      );
    });
  });

  it('assigns undefined payload when incoming message omits payload field', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);

    const event = new MessageEvent('message', {
      source: mockIframeWindow,
      origin: 'http://localhost:3000',
      data: {type: PreviewBridgeMessageType.RENDERER_READY},
    });

    window.dispatchEvent(event);

    expect(service.latestEnvelope()).toEqual({
      type: PreviewBridgeMessageType.RENDERER_READY,
      payload: undefined,
      origin: 'http://localhost:3000',
      timestamp: expect.any(Number),
      sourceWindow: mockIframeWindow,
    });
  });

  it('rejects message and does not emit envelope when source does not match registered iframe', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    const unauthorizedWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);

    const event = new MessageEvent('message', {
      source: unauthorizedWindow,
      origin: 'http://localhost:3000',
      data: {type: PreviewBridgeMessageType.RENDERER_READY},
    });

    window.dispatchEvent(event);

    expect(service.latestEnvelope()).toBeNull();
  });

  it('rejects message when origin does not match resolved renderer URL', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);

    const event = new MessageEvent('message', {
      source: mockIframeWindow,
      origin: 'http://malicious-origin.com',
      data: {type: PreviewBridgeMessageType.RENDERER_READY},
    });

    window.dispatchEvent(event);

    expect(service.latestEnvelope()).toBeNull();
  });

  it('sends message back to registered iframe using resolved target origin', () => {
    const mockIframeWindow = {
      postMessage: vi.fn(),
    } as unknown as Window;
    service.registerIframe(mockIframeWindow);
    window.dispatchEvent(
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.RENDERER_READY},
      }),
    );

    service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG});

    expect(mockIframeWindow.postMessage).toHaveBeenCalledWith(
      {type: PreviewBridgeMessageType.GET_CATALOG},
      'http://localhost:3000',
    );
  });

  it('blocks sendMessage when payload is malformed', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);
    (mockIframeWindow.postMessage as ReturnType<typeof vi.fn>).mockClear();

    service.sendMessage({
      type: PreviewBridgeMessageType.RENDER_A2UI,
      payload: {invalid: 'not an array'},
    });

    expect(mockIframeWindow.postMessage).not.toHaveBeenCalled();
    expect(mockErrorLogger.error).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('Blocked dispatch of malformed message type...'),
        sourceTag: '[HostCommunication]',
      }),
    );
  });

  it('blocks sendRenderA2UI when array items lack version v0.9', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);
    (mockIframeWindow.postMessage as ReturnType<typeof vi.fn>).mockClear();

    service.sendRenderA2UI([{updateDataModel: {surfaceId: 's-1'}}]);

    expect(mockIframeWindow.postMessage).not.toHaveBeenCalled();
    expect(mockErrorLogger.error).toHaveBeenCalled();
  });

  it('successfully invokes postMessage when sendRenderA2UI is called with a valid payload', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);
    window.dispatchEvent(
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.RENDERER_READY},
      }),
    );

    const validPayload = [{version: 'v0.9', updateDataModel: {surfaceId: 's-1'}}];
    service.sendRenderA2UI(validPayload);

    expect(mockIframeWindow.postMessage).toHaveBeenCalledWith(
      {type: PreviewBridgeMessageType.RENDER_A2UI, payload: validPayload},
      'http://localhost:3000',
    );
  });

  it('validates origin and emits envelope when message is received from registered iframe element', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    const mockIFrameElement = {contentWindow: mockIframeWindow} as unknown as HTMLIFrameElement;
    service.registerIframe(mockIFrameElement);

    const event = new MessageEvent('message', {
      source: mockIframeWindow,
      origin: 'http://localhost:3000',
      data: {type: PreviewBridgeMessageType.RENDERER_READY, payload: {status: 'ok'}},
    });

    window.dispatchEvent(event);

    expect(service.latestEnvelope()).toEqual({
      type: PreviewBridgeMessageType.RENDERER_READY,
      payload: {status: 'ok'},
      origin: 'http://localhost:3000',
      timestamp: expect.any(Number),
      sourceWindow: mockIframeWindow,
    });
  });

  it('sends message back to registered iframe element', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    const mockIFrameElement = {contentWindow: mockIframeWindow} as unknown as HTMLIFrameElement;
    service.registerIframe(mockIFrameElement);
    window.dispatchEvent(
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.RENDERER_READY},
      }),
    );

    service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG});

    expect(mockIframeWindow.postMessage).toHaveBeenCalledWith(
      {type: PreviewBridgeMessageType.GET_CATALOG},
      'http://localhost:3000',
    );
  });

  it('ignores incoming message if event data is null, non-object, or missing type', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);

    const events = [
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: null,
      }),
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: 'string-data',
      }),
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {payload: {}},
      }),
    ];

    for (const event of events) {
      window.dispatchEvent(event);
      expect(service.latestEnvelope()).toBeNull();
    }
  });

  it('ignores incoming messages and blocks sendMessage when resolved renderer URL is null', () => {
    startupResolutionMock.getResolvedRendererUrl = vi.fn().mockReturnValue(null);
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);

    const event = new MessageEvent('message', {
      source: mockIframeWindow,
      origin: 'http://localhost:3000',
      data: {type: PreviewBridgeMessageType.RENDERER_READY},
    });

    window.dispatchEvent(event);
    expect(service.latestEnvelope()).toBeNull();

    service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG});
    expect(mockIframeWindow.postMessage).not.toHaveBeenCalled();
  });

  it('handles malformed resolved renderer URL gracefully in messageListener and sendMessage', () => {
    startupResolutionMock.getResolvedRendererUrl = vi.fn().mockReturnValue('http://[');
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);

    const event = new MessageEvent('message', {
      source: mockIframeWindow,
      origin: 'http://localhost:3000',
      data: {type: PreviewBridgeMessageType.RENDERER_READY},
    });

    window.dispatchEvent(event);
    expect(service.latestEnvelope()).toBeNull();

    expect(() => service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG})).not.toThrow();
    expect(mockIframeWindow.postMessage).not.toHaveBeenCalled();
  });

  it('excludes CONSOLE_LOG messages from the messageHistoryBuffer while keeping other control messages', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);

    // Send a non-console control message
    window.dispatchEvent(
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.RENDERER_READY},
      }),
    );

    // Send a console log message
    window.dispatchEvent(
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {
          type: PreviewBridgeMessageType.CONSOLE_LOG,
          payload: {level: 'log', message: 'info log'},
        },
      }),
    );

    const history = service.getEnvelopeHistory();
    expect(history.length).toBe(1);
    expect(history[0].type).toBe(PreviewBridgeMessageType.RENDERER_READY);
  });

  it('keeps SURFACE_RESIZE out of the capped history only, not the stream or latestEnvelope', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);

    const emitted: MessageEnvelope[] = [];
    const sub = service.messageStream$.subscribe(envelope => {
      emitted.push(envelope);
    });

    // Each kept message is followed by a resize, so resizes that took buffer
    // slots would evict kept messages well before the cap is reached.
    const keptCount = 150;
    for (let index = 0; index < keptCount; index++) {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: {
            type: PreviewBridgeMessageType.SEND_TO_SERVER,
            payload: {action: {name: 'item', context: {index}}},
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: {
            type: PreviewBridgeMessageType.SURFACE_RESIZE,
            payload: {height: 100 + index},
          },
        }),
      );
    }

    const history = service.getEnvelopeHistory();
    expect(history.length).toBe(100);
    expect(history.every(env => env.type === PreviewBridgeMessageType.SEND_TO_SERVER)).toBe(true);
    expect(history[0].payload).toEqual({action: {name: 'item', context: {index: keptCount - 100}}});
    expect(history[99].payload).toEqual({action: {name: 'item', context: {index: keptCount - 1}}});

    const emittedResizes = emitted.filter(
      env => env.type === PreviewBridgeMessageType.SURFACE_RESIZE,
    );
    expect(emitted.length).toBe(keptCount * 2);
    expect(emittedResizes.length).toBe(keptCount);
    expect(emittedResizes[keptCount - 1].payload).toEqual({height: 100 + keptCount - 1});

    const latest = service.latestEnvelope();
    expect(latest?.type).toBe(PreviewBridgeMessageType.SURFACE_RESIZE);
    expect(latest).toBe(emitted[emitted.length - 1]);

    sub.unsubscribe();
  });

  it('buffers early messages when no iframe is registered and replays them upon registration', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;

    const event = new MessageEvent('message', {
      source: mockIframeWindow,
      origin: 'http://localhost:3000',
      data: {type: PreviewBridgeMessageType.RENDERER_READY, payload: {status: 'early'}},
    });

    window.dispatchEvent(event);

    expect(service.latestEnvelope()).toBeNull();

    service.registerIframe(mockIframeWindow);

    expect(service.latestEnvelope()).toEqual({
      type: PreviewBridgeMessageType.RENDERER_READY,
      payload: {status: 'early'},
      origin: 'http://localhost:3000',
      timestamp: expect.any(Number),
      sourceWindow: mockIframeWindow,
    });
  });

  it('retains early CONSOLE_LOG messages in the buffer prior to target registration', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;

    const event = new MessageEvent('message', {
      source: mockIframeWindow,
      origin: 'http://localhost:3000',
      data: {
        type: PreviewBridgeMessageType.CONSOLE_LOG,
        payload: {level: 'log', message: 'Early crash data'},
      },
    });

    window.dispatchEvent(event);

    expect(service.latestEnvelope()).toBeNull();

    service.registerIframe(mockIframeWindow);

    expect(mockErrorLogger.log).toHaveBeenCalledWith({
      level: 'log',
      message: 'Early crash data',
      sourceTag: '[Preview]',
    });
  });

  it('drops early CONSOLE_LOG messages prior to target registration if origin does not match expected renderer origin', () => {
    startupResolutionMock.getResolvedRendererUrl.mockReturnValue('http://localhost:3000/renderer');

    const event = new MessageEvent('message', {
      origin: 'http://malicious-origin.com',
      data: {
        type: PreviewBridgeMessageType.CONSOLE_LOG,
        payload: {level: 'error', message: 'Spoofed error'},
      },
    });

    window.dispatchEvent(event);

    expect(mockErrorLogger.log).not.toHaveBeenCalled();
  });

  it('processes early CONSOLE_LOG messages prior to target registration when origin matches expected renderer origin', () => {
    startupResolutionMock.getResolvedRendererUrl.mockReturnValue('http://localhost:3000/renderer');

    const event = new MessageEvent('message', {
      origin: 'http://localhost:3000',
      data: {
        type: PreviewBridgeMessageType.CONSOLE_LOG,
        payload: {level: 'error', message: 'Legitimate early error'},
      },
    });

    window.dispatchEvent(event);

    expect(mockErrorLogger.log).toHaveBeenCalledWith({
      level: 'error',
      message: 'Legitimate early error',
      sourceTag: '[Preview]',
    });
  });

  it('drops early CONSOLE_LOG messages prior to target registration if expected renderer URL is missing or malformed', () => {
    startupResolutionMock.getResolvedRendererUrl.mockReturnValue(null);

    const event = new MessageEvent('message', {
      origin: 'http://localhost:3000',
      data: {
        type: PreviewBridgeMessageType.CONSOLE_LOG,
        payload: {level: 'error', message: 'Early error with null url'},
      },
    });

    window.dispatchEvent(event);

    expect(mockErrorLogger.log).not.toHaveBeenCalled();
  });

  it('buffers early messages when no iframe is registered and replays them upon element registration', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    const mockIFrameElement = {contentWindow: mockIframeWindow} as unknown as HTMLIFrameElement;

    const event = new MessageEvent('message', {
      source: mockIframeWindow,
      origin: 'http://localhost:3000',
      data: {type: PreviewBridgeMessageType.RENDERER_READY, payload: {status: 'early-element'}},
    });

    window.dispatchEvent(event);

    expect(service.latestEnvelope()).toBeNull();

    service.registerIframe(mockIFrameElement);

    expect(service.latestEnvelope()).toEqual({
      type: PreviewBridgeMessageType.RENDERER_READY,
      payload: {status: 'early-element'},
      origin: 'http://localhost:3000',
      timestamp: expect.any(Number),
      sourceWindow: mockIframeWindow,
    });
  });

  it('caps early message buffering strictly at 20 messages via sliding ring eviction', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;

    for (let i = 0; i < 25; i++) {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY, payload: {index: i}},
        }),
      );
    }

    expect(service.latestEnvelope()).toBeNull();

    service.registerIframe(mockIframeWindow);

    const history = service.getEnvelopeHistory();
    expect(history.length).toBe(20);
    expect(history[0].payload).toEqual({index: 5});
    expect(history[19].payload).toEqual({index: 24});
  });

  it('does not let pre-registration SURFACE_RESIZE messages evict RENDERER_READY from earlyMessageBuffer', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;

    window.dispatchEvent(
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.RENDERER_READY, payload: {status: 'ready'}},
      }),
    );

    for (let i = 0; i < 25; i++) {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: {
            type: PreviewBridgeMessageType.SURFACE_RESIZE,
            payload: {height: 100 + i, width: 320},
          },
        }),
      );
    }

    service.registerIframe(mockIframeWindow);

    expect(service.isRendererReady()).toBe(true);
    const history = service.getEnvelopeHistory();
    expect(history.length).toBe(1);
    expect(history[0].type).toBe(PreviewBridgeMessageType.RENDERER_READY);
  });

  it('broadcasts uncoalesced multi-message stream replay via messageStream$', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);

    const emitted: MessageEnvelope[] = [];
    const sub = service.messageStream$.subscribe(envelope => {
      emitted.push(envelope);
    });

    for (let i = 0; i < 3; i++) {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY, payload: {batchId: i}},
        }),
      );
    }

    expect(emitted.length).toBe(3);
    expect(emitted[0].payload).toEqual({batchId: 0});
    expect(emitted[1].payload).toEqual({batchId: 1});
    expect(emitted[2].payload).toEqual({batchId: 2});

    sub.unsubscribe();
  });

  it('purges early message buffer when iframe is unregistered', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    window.dispatchEvent(
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.RENDERER_READY, payload: {status: 'buffered'}},
      }),
    );

    service.registerIframe(null);

    service.registerIframe(mockIframeWindow);

    expect(service.latestEnvelope()).toBeNull();
  });

  it('purges early message buffer when service is destroyed', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    window.dispatchEvent(
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.RENDERER_READY, payload: {status: 'buffered'}},
      }),
    );

    service.ngOnDestroy();

    service.registerIframe(mockIframeWindow);

    expect(service.latestEnvelope()).toBeNull();
  });

  it('instantly relays the most recent envelope to late subscribers via messageStream$', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);

    window.dispatchEvent(
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.RENDERER_READY, payload: {index: 100}},
      }),
    );

    let lateEnvelope: MessageEnvelope | null = null;
    const sub = service.messageStream$.subscribe(envelope => {
      lateEnvelope = envelope;
    });

    expect(lateEnvelope).toBeDefined();
    expect(lateEnvelope!.payload).toEqual({index: 100});

    sub.unsubscribe();
  });

  it('cleans up global window event listeners and properties upon destruction', () => {
    const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener');

    service.ngOnDestroy();

    expect(removeEventListenerSpy).toHaveBeenCalledWith('message', expect.any(Function));

    removeEventListenerSpy.mockRestore();
  });

  it('caches the latest catalog envelope when receiving an A2UI_CATALOG message', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);

    const catalogPayload = {components: {}};
    const event = new MessageEvent('message', {
      source: mockIframeWindow,
      origin: 'http://localhost:3000',
      data: {
        type: PreviewBridgeMessageType.A2UI_CATALOG,
        payload: catalogPayload,
      },
    });

    window.dispatchEvent(event);

    const history = service.getEnvelopeHistory();
    expect(history.length).toBe(1);
    expect(history[0].type).toBe(PreviewBridgeMessageType.A2UI_CATALOG);
  });

  describe('malformed A2UI_CATALOG payloads', () => {
    let mockIframeWindow: Window;
    let emitted: MessageEnvelope[];

    beforeEach(() => {
      mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
      service.registerIframe(mockIframeWindow);
      emitted = [];
      service.messageStream$.subscribe(e => emitted.push(e));
    });

    function dispatchCatalog(payload: unknown): void {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.A2UI_CATALOG, payload},
        }),
      );
    }

    function forwardedCatalogEnvelopes(): MessageEnvelope[] {
      return emitted.filter(e => e.type === PreviewBridgeMessageType.A2UI_CATALOG);
    }

    it('replaces a prototype-polluted payload with a synthesized error envelope', () => {
      const polluted = JSON.parse('{"catalog": {"__proto__": {"polluted": true}}}') as unknown;
      dispatchCatalog(polluted);

      const forwarded = forwardedCatalogEnvelopes();
      expect(forwarded.length).toBe(1);
      expect(forwarded[0].payload).not.toBe(polluted);
      expect(forwarded[0].payload).toEqual({
        error: {message: expect.stringContaining('prototype pollution')},
      });
      expect(forwarded[0].sourceWindow).toBe(mockIframeWindow);
      expect(service.getEnvelopeHistory()[0].payload).toEqual(forwarded[0].payload);
    });

    it('replaces a non-object payload with a synthesized error envelope', () => {
      dispatchCatalog(['not', 'an', 'object']);

      const forwarded = forwardedCatalogEnvelopes();
      expect(forwarded.length).toBe(1);
      expect(forwarded[0].payload).toEqual({
        error: {message: expect.stringContaining('must be an object')},
      });
    });

    it('forwards a well-formed payload unchanged', () => {
      const catalogPayload = {catalog: {catalogId: 'cat-main', components: {}}};
      dispatchCatalog(catalogPayload);

      const forwarded = forwardedCatalogEnvelopes();
      expect(forwarded.length).toBe(1);
      expect(forwarded[0].payload).toBe(catalogPayload);
    });

    it('does not mutate incoming event.data or payload object in-place when synthesizing error envelope', () => {
      const validateSpy = vi.spyOn(CrossFrameValidator, 'validateIncomingMessage');
      const originalPayload = {catalog: 'not an object'};
      const eventData = {type: PreviewBridgeMessageType.A2UI_CATALOG, payload: originalPayload};
      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: eventData,
        }),
      );

      expect(eventData.payload).toBe(originalPayload);
      expect(originalPayload).toEqual({catalog: 'not an object'});
      const forwarded = forwardedCatalogEnvelopes();
      expect(forwarded.length).toBe(1);
      const validatedEnvelope = validateSpy.mock.calls[0][0] as MessageEnvelope;
      expect(validatedEnvelope.payload).toBe(originalPayload);
      expect(forwarded[0]).not.toBe(validatedEnvelope);
      expect(forwarded[0].payload).not.toBe(originalPayload);
      expect(forwarded[0].payload).toEqual({
        error: {message: expect.stringContaining('must be an object')},
      });
      validateSpy.mockRestore();
    });
  });

  it('caps the message history buffer at 100 entries strictly using FIFO eviction', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);

    for (let i = 0; i < 105; i++) {
      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: {
            type: PreviewBridgeMessageType.RENDERER_READY,
            payload: {index: i},
          },
        }),
      );
    }

    const history = service.getEnvelopeHistory();
    expect(history.length).toBe(100);
    expect(history[0].payload).toEqual({index: 5});
    expect(history[99].payload).toEqual({index: 104});
  });

  it('returns snapshot copy non-destructively on getEnvelopeHistory without clearing the buffer', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);

    window.dispatchEvent(
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {
          type: PreviewBridgeMessageType.RENDERER_READY,
          payload: {ready: true},
        },
      }),
    );

    const firstRead = service.getEnvelopeHistory();
    expect(firstRead.length).toBe(1);
    expect(firstRead[0].type).toBe(PreviewBridgeMessageType.RENDERER_READY);

    // Multiple consumers reading from the buffer must receive identical data without draining it
    const secondRead = service.getEnvelopeHistory();
    expect(secondRead.length).toBe(1);
    expect(secondRead).not.toBe(firstRead);
    expect(secondRead[0]).toEqual(firstRead[0]);

    // Explicit clearing works via clearHistoryBuffer
    service.clearHistoryBuffer();
    expect(service.getEnvelopeHistory().length).toBe(0);
  });

  it('broadcasts a theme preference change as SET_THEME to a ready frame', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);
    window.dispatchEvent(
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.RENDERER_READY},
      }),
    );

    changeTheme(ThemePreference.DARK);

    expect(mockIframeWindow.postMessage).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.SET_THEME,
        payload: {theme: ThemePreference.DARK},
      },
      'http://localhost:3000',
    );
  });

  it('broadcasts nothing until the preference changes', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);
    window.dispatchEvent(
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.RENDERER_READY},
      }),
    );
    vi.mocked(mockIframeWindow.postMessage).mockClear();

    // The frame already got the current theme in its URL and its handshake.
    TestBed.tick();

    expect(mockIframeWindow.postMessage).not.toHaveBeenCalled();
  });

  it('queues no theme while no frame is registered; a later frame gets it once from its handshake', () => {
    changeTheme(ThemePreference.DARK);
    expect(mockErrorLogger.info).not.toHaveBeenCalledWith(
      expect.objectContaining({message: expect.stringContaining('Queueing outbound message')}),
    );

    const frameWindow = {postMessage: vi.fn()} as unknown as Window;
    const frame = {contentWindow: frameWindow} as unknown as HTMLIFrameElement;
    service.registerIframe(frame, DefaultTarget.KEEP);
    window.dispatchEvent(
      new MessageEvent('message', {
        source: frameWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.RENDERER_READY},
      }),
    );

    const themes = vi
      .mocked(frameWindow.postMessage)
      .mock.calls.filter(
        call => (call[0] as {type?: string})?.type === PreviewBridgeMessageType.SET_THEME,
      );
    expect(themes).toEqual([
      [
        {type: PreviewBridgeMessageType.SET_THEME, payload: {theme: ThemePreference.DARK}},
        'http://localhost:3000',
      ],
    ]);
  });

  it('automatically re-sends current themePreference when RENDERER_READY is received', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    service.registerIframe(mockIframeWindow);
    themePreferenceSignal.set(ThemePreference.DARK);

    const event = new MessageEvent('message', {
      source: mockIframeWindow,
      origin: 'http://localhost:3000',
      data: {type: PreviewBridgeMessageType.RENDERER_READY},
    });

    window.dispatchEvent(event);

    expect(mockIframeWindow.postMessage).toHaveBeenCalledWith(
      {
        type: PreviewBridgeMessageType.SET_THEME,
        payload: {theme: ThemePreference.DARK},
      },
      'http://localhost:3000',
    );
  });

  it('suppresses automatic dispatch of current themePreference upon iframe registration', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
    themePreferenceSignal.set(ThemePreference.DARK);

    service.registerIframe(mockIframeWindow);

    expect(mockIframeWindow.postMessage).not.toHaveBeenCalled();
  });

  it('preserves early message buffer when registering an unattached iframe element with null contentWindow', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;

    window.dispatchEvent(
      new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.RENDERER_READY, payload: {status: 'early'}},
      }),
    );

    const unattachedIframe = {contentWindow: null} as unknown as HTMLIFrameElement;
    service.registerIframe(unattachedIframe);

    expect(service.latestEnvelope()).toBeNull();

    service.registerIframe(mockIframeWindow);

    expect(service.latestEnvelope()).toEqual({
      type: PreviewBridgeMessageType.RENDERER_READY,
      payload: {status: 'early'},
      origin: 'http://localhost:3000',
      timestamp: expect.any(Number),
      sourceWindow: mockIframeWindow,
    });
  });

  it('retains early CONSOLE_LOG messages in the buffer prior to target registration', () => {
    const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;

    const event = new MessageEvent('message', {
      source: mockIframeWindow,
      origin: 'http://localhost:3000',
      data: {
        type: PreviewBridgeMessageType.CONSOLE_LOG,
        payload: {level: 'log', message: 'Early crash data'},
      },
    });

    window.dispatchEvent(event);

    expect(service.latestEnvelope()).toBeNull();

    service.registerIframe(mockIframeWindow);

    expect(mockErrorLogger.log).toHaveBeenCalledWith({
      level: 'log',
      message: 'Early crash data',
      sourceTag: '[Preview]',
    });
  });

  describe('getIframeElement', () => {
    it('returns the registered iframe element or null when unregistered', () => {
      expect(service.getIframeElement()).toBeNull();

      const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
      const mockIFrameElement = {contentWindow: mockIframeWindow} as unknown as HTMLIFrameElement;

      service.registerIframe(mockIFrameElement);
      expect(service.getIframeElement()).toBe(mockIFrameElement);

      service.registerIframe(null);
      expect(service.getIframeElement()).toBeNull();
    });
  });

  describe('Renderer Readiness', () => {
    it('initializes renderer readiness signal to false', () => {
      expect(service.isRendererReady()).toBe(false);
    });

    it('resets renderer readiness to false when iframe target is re-registered or nulled', () => {
      // Simulate ready
      const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
      service.registerIframe(mockIframeWindow);
      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      expect(service.isRendererReady()).toBe(true);

      // Null it out
      service.registerIframe(null);
      expect(service.isRendererReady()).toBe(false);

      // Register again
      service.registerIframe(mockIframeWindow);
      expect(service.isRendererReady()).toBe(false);
    });

    it('transitions renderer readiness to true upon receiving RENDERER_READY message and triggers sendTheme', () => {
      const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
      service.registerIframe(mockIframeWindow);
      expect(service.isRendererReady()).toBe(false);

      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );

      expect(service.isRendererReady()).toBe(true);
      expect(mockIframeWindow.postMessage).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.SET_THEME,
          payload: {theme: ThemePreference.LIGHT},
        },
        'http://localhost:3000',
      );
    });

    it('queues outbound messages when renderer is not ready', () => {
      const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
      service.registerIframe(mockIframeWindow);
      expect(service.isRendererReady()).toBe(false);

      service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG});
      expect(mockIframeWindow.postMessage).not.toHaveBeenCalled();

      // Checking that outboundMessageBuffer buffered the message.
      // We can assert via internal state if possible, but the best way is to send RENDERER_READY and check if it's flushed.
      // But wait, the flush spec will cover flushing. To prove queueing, we can check mock postMessage count before and after RENDERER_READY.
    });

    it('flushes queued outbound messages in order when RENDERER_READY is received', () => {
      const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
      service.registerIframe(mockIframeWindow);

      service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG});
      service.sendMessage({type: PreviewBridgeMessageType.CONSOLE_LOG});
      expect(mockIframeWindow.postMessage).not.toHaveBeenCalled();

      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );

      // It should have sent SET_THEME plus the 2 queued messages
      expect(mockIframeWindow.postMessage).toHaveBeenNthCalledWith(
        1,
        {
          type: PreviewBridgeMessageType.SET_THEME,
          payload: {theme: ThemePreference.LIGHT},
        },
        'http://localhost:3000',
      );
      expect(mockIframeWindow.postMessage).toHaveBeenNthCalledWith(
        2,
        {type: PreviewBridgeMessageType.GET_CATALOG},
        'http://localhost:3000',
      );
      expect(mockIframeWindow.postMessage).toHaveBeenNthCalledWith(
        3,
        {type: PreviewBridgeMessageType.CONSOLE_LOG},
        'http://localhost:3000',
      );
      expect(mockIframeWindow.postMessage).toHaveBeenCalledTimes(3);
    });

    it('clears the outbound buffer on registerTarget, unregisterTarget, and ngOnDestroy', () => {
      const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;

      // Seed buffer
      service.registerIframe(mockIframeWindow);
      service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG});
      expect(service['outboundMessageBuffer'].length).toBe(1);

      // Clears on unregisterTarget (registerIframe(null))
      service.registerIframe(null);
      expect(service['outboundMessageBuffer'].length).toBe(0);

      // Seed buffer again
      service.registerIframe(mockIframeWindow);
      service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG});
      expect(service['outboundMessageBuffer'].length).toBe(1);

      // Clears on registerTarget (registerIframe with target)
      service.registerIframe(mockIframeWindow);
      expect(service['outboundMessageBuffer'].length).toBe(0);

      // Seed buffer again
      service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG});
      expect(service['outboundMessageBuffer'].length).toBe(1);

      // Clears on ngOnDestroy
      service.ngOnDestroy();
      expect(service['outboundMessageBuffer'].length).toBe(0);
    });
    it('allows outbound messages in sendMessage when renderer is ready', () => {
      const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
      service.registerIframe(mockIframeWindow);

      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );

      expect(service.isRendererReady()).toBe(true);

      service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG});
      expect(mockIframeWindow.postMessage).toHaveBeenCalledWith(
        {type: PreviewBridgeMessageType.GET_CATALOG},
        'http://localhost:3000',
      );
    });

    it('resets renderer readiness to false upon destruction (ngOnDestroy)', () => {
      const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
      service.registerIframe(mockIframeWindow);
      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      expect(service.isRendererReady()).toBe(true);

      service.ngOnDestroy();
      expect(service.isRendererReady()).toBe(false);
    });

    it('preserves readiness on repeated RENDERER_READY messages', () => {
      const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
      service.registerIframe(mockIframeWindow);

      const readyEvent = new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.RENDERER_READY},
      });

      window.dispatchEvent(readyEvent);
      expect(service.isRendererReady()).toBe(true);
      expect(mockIframeWindow.postMessage).toHaveBeenCalledTimes(1);

      // Send another one
      window.dispatchEvent(readyEvent);
      expect(service.isRendererReady()).toBe(true);
      // It should send SET_THEME again on each RENDERER_READY per standard behavior
      expect(mockIframeWindow.postMessage).toHaveBeenCalledTimes(2);
    });

    describe('consolidation with ErrorLogger', () => {
      it('pushes CONSOLE_LOG to ErrorLogger with [Preview] tag', () => {
        const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
        service.registerIframe(mockIframeWindow);

        window.dispatchEvent(
          new MessageEvent('message', {
            source: mockIframeWindow,
            origin: 'http://localhost:3000',
            data: {
              type: PreviewBridgeMessageType.CONSOLE_LOG,
              payload: {
                level: 'error',
                message: 'Cannot read properties {"line":5}',
              },
            },
          }),
        );

        expect(mockErrorLogger.log).toHaveBeenCalledWith({
          level: 'error',
          message: 'Cannot read properties {"line":5}',
          sourceTag: '[Preview]',
        });
      });

      it('forwards array validation errors in DATA_MODEL_CHANGE to ErrorLogger with [Validation] tag', () => {
        const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
        service.registerIframe(mockIframeWindow);

        window.dispatchEvent(
          new MessageEvent('message', {
            source: mockIframeWindow,
            origin: 'http://localhost:3000',
            data: {
              type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
              payload: {
                updateDataModel: {surfaceId: 'surf1'},
                validationErrors: ['field is required', {nested: 'error'}],
              },
            },
          }),
        );

        expect(mockErrorLogger.log).toHaveBeenCalledWith({
          level: 'error',
          message: 'field is required, {"nested":"error"}',
          sourceTag: '[Validation]',
        });
      });

      it('forwards object validation errors in DATA_MODEL_CHANGE to ErrorLogger with [Validation] tag', () => {
        const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
        service.registerIframe(mockIframeWindow);

        window.dispatchEvent(
          new MessageEvent('message', {
            source: mockIframeWindow,
            origin: 'http://localhost:3000',
            data: {
              type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
              payload: {
                updateDataModel: {surfaceId: 'surf1'},
                validationErrors: {field: 'invalid'},
              },
            },
          }),
        );

        expect(mockErrorLogger.log).toHaveBeenCalledWith({
          level: 'error',
          message: '{"field":"invalid"}',
          sourceTag: '[Validation]',
        });
      });

      it('forwards primitive validation errors in DATA_MODEL_CHANGE to ErrorLogger with [Validation] tag', () => {
        const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
        service.registerIframe(mockIframeWindow);

        window.dispatchEvent(
          new MessageEvent('message', {
            source: mockIframeWindow,
            origin: 'http://localhost:3000',
            data: {
              type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
              payload: {
                updateDataModel: {surfaceId: 'surf1'},
                validationErrors: 'Invalid schema',
              },
            },
          }),
        );

        expect(mockErrorLogger.log).toHaveBeenCalledWith({
          level: 'error',
          message: 'Invalid schema',
          sourceTag: '[Validation]',
        });
      });

      it('ignores empty or missing validationErrors in DATA_MODEL_CHANGE', () => {
        const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
        service.registerIframe(mockIframeWindow);

        window.dispatchEvent(
          new MessageEvent('message', {
            source: mockIframeWindow,
            origin: 'http://localhost:3000',
            data: {
              type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
              payload: {
                updateDataModel: {surfaceId: 'surf1'},
                validationErrors: [],
              },
            },
          }),
        );

        window.dispatchEvent(
          new MessageEvent('message', {
            source: mockIframeWindow,
            origin: 'http://localhost:3000',
            data: {
              type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
              payload: {
                updateDataModel: {surfaceId: 'surf1'},
                validationErrors: {},
              },
            },
          }),
        );

        window.dispatchEvent(
          new MessageEvent('message', {
            source: mockIframeWindow,
            origin: 'http://localhost:3000',
            data: {
              type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
              payload: {
                updateDataModel: {surfaceId: 'surf1'},
              },
            },
          }),
        );

        expect(mockErrorLogger.log).not.toHaveBeenCalled();
      });

      it('preserves DATA_MODEL_CHANGE envelopes in history buffer and updates latestEnvelope', () => {
        const mockIframeWindow = {postMessage: vi.fn()} as unknown as Window;
        service.registerIframe(mockIframeWindow);

        window.dispatchEvent(
          new MessageEvent('message', {
            source: mockIframeWindow,
            origin: 'http://localhost:3000',
            data: {
              type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
              payload: {
                updateDataModel: {surfaceId: 'surf1'},
                validationErrors: ['some error'],
              },
            },
          }),
        );

        const history = service.getEnvelopeHistory();
        expect(history.length).toBe(1);
        expect(history[0].type).toBe(PreviewBridgeMessageType.DATA_MODEL_CHANGE);
        expect(service.latestEnvelope()?.type).toBe(PreviewBridgeMessageType.DATA_MODEL_CHANGE);
      });

      it('dispatches CONSOLE_LOG to ErrorLogger when simulated via triggerMessageStreamForTesting', () => {
        service.TEST_ONLY.triggerMessageStreamForTesting({
          type: PreviewBridgeMessageType.CONSOLE_LOG,
          payload: {
            level: 'error',
            message: 'Simulated error log',
          },
          origin: 'http://localhost',
          timestamp: Date.now(),
        });

        expect(mockErrorLogger.log).toHaveBeenCalledWith({
          level: 'error',
          message: 'Simulated error log',
          sourceTag: '[Preview]',
        });
      });
    });
  });

  describe('multiple registered iframes', () => {
    it('accepts incoming messages from all concurrently registered iframes', () => {
      const canvasWindow = {postMessage: vi.fn()} as unknown as Window;
      const canvasIframe = {contentWindow: canvasWindow} as unknown as HTMLIFrameElement;

      const inlineWindow = {postMessage: vi.fn()} as unknown as Window;
      const inlineIframe = {contentWindow: inlineWindow} as unknown as HTMLIFrameElement;

      // Register canvas iframe first
      service.registerIframe(canvasIframe);

      // Register inline iframe subsequently (e.g. flight card rendered in chat)
      service.registerIframe(inlineIframe);

      // Verify message from the second (inline) iframe is accepted
      const inlineEvent = new MessageEvent('message', {
        source: inlineWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.SEND_TO_SERVER, payload: {action: 'flight_clicked'}},
      });
      window.dispatchEvent(inlineEvent);
      expect(service.latestEnvelope()?.payload).toEqual({action: 'flight_clicked'});

      // Verify future message from the first (canvas) iframe is STILL accepted
      const canvasEvent = new MessageEvent('message', {
        source: canvasWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.SEND_TO_SERVER, payload: {action: 'canvas_clicked'}},
      });
      window.dispatchEvent(canvasEvent);
      expect(service.latestEnvelope()?.payload).toEqual({action: 'canvas_clicked'});
    });

    it('unregisters an iframe correctly when unregisterIframe is called', () => {
      const canvasWindow = {postMessage: vi.fn()} as unknown as Window;
      const canvasIframe = {contentWindow: canvasWindow} as unknown as HTMLIFrameElement;

      service.registerIframe(canvasIframe);
      service.unregisterIframe(canvasIframe);

      const event = new MessageEvent('message', {
        source: canvasWindow,
        origin: 'http://localhost:3000',
        data: {type: PreviewBridgeMessageType.SEND_TO_SERVER, payload: {action: 'ignored'}},
      });
      window.dispatchEvent(event);
      expect(service.latestEnvelope()).toBeNull();
    });

    it('cross-falls back between registered iframes and registered windows on unregister', () => {
      const windowTarget = {postMessage: vi.fn()} as unknown as Window;
      const iframeWindow = {postMessage: vi.fn()} as unknown as Window;
      const iframeElement = {contentWindow: iframeWindow} as unknown as HTMLIFrameElement;

      service.registerIframe(iframeElement);
      service.registerIframe(windowTarget);

      service.unregisterIframe(windowTarget);

      window.dispatchEvent(
        new MessageEvent('message', {
          source: iframeWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      vi.mocked(iframeWindow.postMessage).mockClear();

      changeTheme(ThemePreference.DARK);
      expect(iframeWindow.postMessage).toHaveBeenCalled();

      vi.mocked(iframeWindow.postMessage).mockClear();
      service.unregisterIframe(iframeElement);

      changeTheme(ThemePreference.LIGHT);
      expect(iframeWindow.postMessage).not.toHaveBeenCalled();
    });

    it('dispatches sendRenderA2UI to the explicitly provided target iframe instead of the default registered frame', () => {
      const defaultWindow = {postMessage: vi.fn()} as unknown as Window;
      const defaultIframe = {contentWindow: defaultWindow} as unknown as HTMLIFrameElement;
      service.registerIframe(defaultIframe);
      window.dispatchEvent(
        new MessageEvent('message', {
          source: defaultWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      vi.mocked(defaultWindow.postMessage).mockClear();

      const specificWindow = {postMessage: vi.fn()} as unknown as Window;
      const specificIframe = {contentWindow: specificWindow} as unknown as HTMLIFrameElement;

      const payload = [{version: 'v0.9', createSurface: {surfaceId: 'test', catalogId: 'test'}}];
      service.sendRenderA2UI(payload, specificIframe);

      expect(specificWindow.postMessage).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.RENDER_A2UI,
          payload,
        },
        'http://localhost:3000',
      );
      expect(defaultWindow.postMessage).not.toHaveBeenCalled();
    });

    it('holds a message for a frame until that frame completes its own handshake and never reroutes it to the newest frame', () => {
      const canvasWindow = {postMessage: vi.fn()} as unknown as Window;
      const canvasIframe = {contentWindow: canvasWindow} as unknown as HTMLIFrameElement;

      const inlineWindow = {postMessage: vi.fn()} as unknown as Window;
      const inlineIframe = {contentWindow: inlineWindow} as unknown as HTMLIFrameElement;

      service.registerIframe(canvasIframe);
      // The handshake has not completed, so this is buffered rather than sent.
      const canvasPayload = [
        {version: 'v0.9', createSurface: {surfaceId: 'canvas', catalogId: 'c1'}},
      ];
      service.sendRenderA2UI(canvasPayload, canvasIframe);
      expect(canvasWindow.postMessage).not.toHaveBeenCalled();

      // The inline surface mounts last, making it the default dispatch target.
      // Mounting it must not drop the canvas message that is still waiting.
      service.registerIframe(inlineIframe);
      const inlinePayload = [
        {version: 'v0.9', createSurface: {surfaceId: 'inline', catalogId: 'c1'}},
      ];
      service.sendRenderA2UI(inlinePayload, inlineIframe);

      window.dispatchEvent(
        new MessageEvent('message', {
          source: inlineWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );

      // Only the inline frame is up, so only its message goes out. The canvas
      // renderer has not announced itself yet and would discard anything it
      // was sent now, so its message keeps waiting instead of being flushed.
      const canvasMessage = {type: PreviewBridgeMessageType.RENDER_A2UI, payload: canvasPayload};
      const inlineMessage = {type: PreviewBridgeMessageType.RENDER_A2UI, payload: inlinePayload};
      expect(inlineWindow.postMessage).toHaveBeenCalledWith(inlineMessage, 'http://localhost:3000');
      expect(inlineWindow.postMessage).not.toHaveBeenCalledWith(
        canvasMessage,
        'http://localhost:3000',
      );
      expect(canvasWindow.postMessage).not.toHaveBeenCalledWith(
        canvasMessage,
        'http://localhost:3000',
      );

      window.dispatchEvent(
        new MessageEvent('message', {
          source: canvasWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );

      expect(canvasWindow.postMessage).toHaveBeenCalledWith(canvasMessage, 'http://localhost:3000');
      expect(inlineWindow.postMessage).not.toHaveBeenCalledWith(
        canvasMessage,
        'http://localhost:3000',
      );
    });

    it('keeps a frame that is already up dispatching while a newly mounted frame is still handshaking', () => {
      const inlineWindow = {postMessage: vi.fn()} as unknown as Window;
      const inlineIframe = {contentWindow: inlineWindow} as unknown as HTMLIFrameElement;
      service.registerIframe(inlineIframe);
      window.dispatchEvent(
        new MessageEvent('message', {
          source: inlineWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      vi.mocked(inlineWindow.postMessage).mockClear();

      // Opening the side canvas mounts a second frame. That frame's handshake
      // is its own business: the inline frame stays ready and keeps receiving
      // messages immediately instead of having them queued and replayed later.
      const canvasWindow = {postMessage: vi.fn()} as unknown as Window;
      const canvasIframe = {contentWindow: canvasWindow} as unknown as HTMLIFrameElement;
      service.registerIframe(canvasIframe);
      expect(service.isRendererReady()).toBe(true);

      const inlinePayload = [
        {version: 'v0.9', createSurface: {surfaceId: 'inline', catalogId: 'c1'}},
      ];
      service.sendRenderA2UI(inlinePayload, inlineIframe);
      expect(inlineWindow.postMessage).toHaveBeenCalledWith(
        {type: PreviewBridgeMessageType.RENDER_A2UI, payload: inlinePayload},
        'http://localhost:3000',
      );

      const canvasPayload = [
        {version: 'v0.9', createSurface: {surfaceId: 'canvas', catalogId: 'c1'}},
      ];
      service.sendRenderA2UI(canvasPayload, canvasIframe);
      expect(canvasWindow.postMessage).not.toHaveBeenCalled();

      window.dispatchEvent(
        new MessageEvent('message', {
          source: canvasWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      expect(canvasWindow.postMessage).toHaveBeenCalledWith(
        {type: PreviewBridgeMessageType.RENDER_A2UI, payload: canvasPayload},
        'http://localhost:3000',
      );
      expect(inlineWindow.postMessage).not.toHaveBeenCalledWith(
        {type: PreviewBridgeMessageType.RENDER_A2UI, payload: canvasPayload},
        'http://localhost:3000',
      );
    });

    it('withdraws readiness for an iframe detached from the DOM before unregisterIframe', () => {
      const detachedWindow = {postMessage: vi.fn()} as unknown as Window;
      const detachedIframe: {contentWindow: Window | null} = {contentWindow: detachedWindow};

      service.registerIframe(detachedIframe as unknown as HTMLIFrameElement);
      window.dispatchEvent(
        new MessageEvent('message', {
          source: detachedWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      expect(service.isRendererReady()).toBe(true);

      // Removing the element from the DOM clears contentWindow before the
      // component's cleanup gets to call unregisterIframe.
      detachedIframe.contentWindow = null;
      service.unregisterIframe(detachedIframe as unknown as HTMLIFrameElement);

      expect(service.isRendererReady()).toBe(false);
    });

    it('emits the window on windowUnregistered$ once its iframe is unregistered', () => {
      const frameWindow = {postMessage: vi.fn()} as unknown as Window;
      const frame = {contentWindow: frameWindow} as unknown as HTMLIFrameElement;
      const emitted: Window[] = [];
      const registeredAtEmission: boolean[] = [];
      const subscription = service.windowUnregistered$.subscribe(unregistered => {
        emitted.push(unregistered);
        registeredAtEmission.push(service.isRegisteredWindow(unregistered));
      });

      service.registerIframe(frame);
      expect(emitted).toEqual([]);

      service.unregisterIframe(frame);

      expect(emitted).toEqual([frameWindow]);
      expect(registeredAtEmission).toEqual([false]);
      subscription.unsubscribe();
    });

    it('emits the remembered window for an iframe detached before unregisterIframe', () => {
      const detachedWindow = {postMessage: vi.fn()} as unknown as Window;
      const detachedIframe: {contentWindow: Window | null} = {contentWindow: detachedWindow};
      const emitted: Window[] = [];
      const subscription = service.windowUnregistered$.subscribe(unregistered => {
        emitted.push(unregistered);
      });

      service.registerIframe(detachedIframe as unknown as HTMLIFrameElement);
      window.dispatchEvent(
        new MessageEvent('message', {
          source: detachedWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      detachedIframe.contentWindow = null;
      service.unregisterIframe(detachedIframe as unknown as HTMLIFrameElement);

      expect(emitted).toEqual([detachedWindow]);
      subscription.unsubscribe();
    });

    it('does not emit on windowUnregistered$ while another registration holds the window', () => {
      const sharedWindow = {postMessage: vi.fn()} as unknown as Window;
      const frame = {contentWindow: sharedWindow} as unknown as HTMLIFrameElement;
      const emitted: Window[] = [];
      const subscription = service.windowUnregistered$.subscribe(unregistered => {
        emitted.push(unregistered);
      });

      service.registerIframe(frame);
      service.registerIframe(sharedWindow);

      service.unregisterIframe(sharedWindow);
      expect(emitted).toEqual([]);
      expect(service.isRegisteredWindow(sharedWindow)).toBe(true);

      service.unregisterIframe(frame);
      expect(emitted).toEqual([sharedWindow]);
      subscription.unsubscribe();
    });

    it('does not emit on windowUnregistered$ for an unknown or already removed target', () => {
      const unknownWindow = {postMessage: vi.fn()} as unknown as Window;
      const unknownFrame = {
        contentWindow: {postMessage: vi.fn()} as unknown as Window,
      } as unknown as HTMLIFrameElement;
      const frameWindow = {postMessage: vi.fn()} as unknown as Window;
      const frame = {contentWindow: frameWindow} as unknown as HTMLIFrameElement;
      const emitted: Window[] = [];
      const subscription = service.windowUnregistered$.subscribe(unregistered => {
        emitted.push(unregistered);
      });

      service.unregisterIframe(unknownWindow);
      service.unregisterIframe(unknownFrame);
      expect(emitted).toEqual([]);

      service.registerIframe(frame);
      service.unregisterIframe(frame);
      service.unregisterIframe(frame);

      expect(emitted).toEqual([frameWindow]);
      subscription.unsubscribe();
    });

    it('emits every registered window on windowUnregistered$ when registerIframe(null) clears the registry', () => {
      const frameWindow = {postMessage: vi.fn()} as unknown as Window;
      const frame = {contentWindow: frameWindow} as unknown as HTMLIFrameElement;
      const popoutWindow = {postMessage: vi.fn()} as unknown as Window;
      const emitted: Window[] = [];
      const registeredAtEmission: boolean[] = [];
      const subscription = service.windowUnregistered$.subscribe(unregistered => {
        emitted.push(unregistered);
        registeredAtEmission.push(service.isRegisteredWindow(unregistered));
      });

      service.registerIframe(frame);
      service.registerIframe(popoutWindow);
      service.registerIframe(null);

      expect(emitted).toHaveLength(2);
      expect(emitted).toEqual(expect.arrayContaining([frameWindow, popoutWindow]));
      expect(registeredAtEmission).toEqual([false, false]);

      service.registerIframe(null);
      expect(emitted).toHaveLength(2);
      subscription.unsubscribe();
    });

    it('queues an untargeted message while the default iframe is detached rather than dropping it', () => {
      const inlineWindow = {postMessage: vi.fn()} as unknown as Window;
      const inlineIframe = {contentWindow: inlineWindow} as unknown as HTMLIFrameElement;
      service.registerIframe(inlineIframe);
      window.dispatchEvent(
        new MessageEvent('message', {
          source: inlineWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );

      const canvasWindow = {postMessage: vi.fn()} as unknown as Window;
      const canvasIframe: {contentWindow: Window | null} = {contentWindow: canvasWindow};
      service.registerIframe(canvasIframe as unknown as HTMLIFrameElement);
      window.dispatchEvent(
        new MessageEvent('message', {
          source: canvasWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      vi.mocked(inlineWindow.postMessage).mockClear();
      vi.mocked(canvasWindow.postMessage).mockClear();

      // The default frame's element leaves the DOM while a sibling is still
      // ready, so the overall readiness flag alone would say "go ahead".
      canvasIframe.contentWindow = null;
      const payload = [{version: 'v0.9', createSurface: {surfaceId: 'canvas', catalogId: 'c1'}}];
      service.sendRenderA2UI(payload);
      expect(inlineWindow.postMessage).not.toHaveBeenCalled();
      expect(canvasWindow.postMessage).not.toHaveBeenCalled();

      // Once the element has a window again and its frame announces itself,
      // the message reaches that frame, exactly once.
      canvasIframe.contentWindow = canvasWindow;
      window.dispatchEvent(
        new MessageEvent('message', {
          source: canvasWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      const renderMessage = {type: PreviewBridgeMessageType.RENDER_A2UI, payload};
      expect(canvasWindow.postMessage).toHaveBeenCalledWith(renderMessage, 'http://localhost:3000');
      expect(
        vi
          .mocked(canvasWindow.postMessage)
          .mock.calls.filter(
            call => (call[0] as {type?: string})?.type === PreviewBridgeMessageType.RENDER_A2UI,
          ),
      ).toHaveLength(1);
      expect(inlineWindow.postMessage).not.toHaveBeenCalledWith(
        renderMessage,
        'http://localhost:3000',
      );
    });

    it('ignores a RENDERER_READY that carries no source window', () => {
      // A sibling that is up: if the sourceless handshake sent anything, this
      // is the only frame it could reach right away.
      const inlineWindow = {postMessage: vi.fn()} as unknown as Window;
      const inlineIframe = {contentWindow: inlineWindow} as unknown as HTMLIFrameElement;
      service.registerIframe(inlineIframe);
      window.dispatchEvent(
        new MessageEvent('message', {
          source: inlineWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      vi.mocked(inlineWindow.postMessage).mockClear();

      // The default frame is detached, which is what lets a sourceless event
      // past the source check (`null === null`).
      const canvasWindow = {postMessage: vi.fn()} as unknown as Window;
      const detachedIframe: {contentWindow: Window | null} = {contentWindow: null};
      service.registerIframe(detachedIframe as unknown as HTMLIFrameElement);
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );

      // Nothing is posted to the frame that is up, and the detached default
      // was not marked ready: an untargeted message still waits for it.
      expect(service.isRendererReady()).toBe(true);
      expect(inlineWindow.postMessage).not.toHaveBeenCalled();
      const payload = [{version: 'v0.9', createSurface: {surfaceId: 's', catalogId: 'c'}}];
      service.sendRenderA2UI(payload);
      expect(inlineWindow.postMessage).not.toHaveBeenCalled();

      // Nor did the sourceless event queue a theme for the default frame. When
      // that frame comes back and announces itself it gets the theme once, from
      // its own handshake, followed by the message that waited for it.
      detachedIframe.contentWindow = canvasWindow;
      window.dispatchEvent(
        new MessageEvent('message', {
          source: canvasWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      expect(vi.mocked(canvasWindow.postMessage).mock.calls.map(call => call[0])).toEqual([
        {type: PreviewBridgeMessageType.SET_THEME, payload: {theme: ThemePreference.LIGHT}},
        {type: PreviewBridgeMessageType.RENDER_A2UI, payload},
      ]);
    });

    it("keeps a sibling's queued message when another frame is unregistered and never delivers the unregistered frame's", () => {
      const canvasWindow = {postMessage: vi.fn()} as unknown as Window;
      const canvasIframe = {contentWindow: canvasWindow} as unknown as HTMLIFrameElement;
      const inlineWindow = {postMessage: vi.fn()} as unknown as Window;
      const inlineIframe = {contentWindow: inlineWindow} as unknown as HTMLIFrameElement;

      service.registerIframe(canvasIframe);
      service.registerIframe(inlineIframe);
      const canvasPayload = [
        {version: 'v0.9', createSurface: {surfaceId: 'canvas', catalogId: 'c1'}},
      ];
      const inlinePayload = [
        {version: 'v0.9', createSurface: {surfaceId: 'inline', catalogId: 'c1'}},
      ];
      service.sendRenderA2UI(canvasPayload, canvasIframe);
      service.sendRenderA2UI(inlinePayload, inlineIframe);

      service.unregisterIframe(canvasIframe);

      // The inline frame's message is unaffected by its sibling going away.
      window.dispatchEvent(
        new MessageEvent('message', {
          source: inlineWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      expect(inlineWindow.postMessage).toHaveBeenCalledWith(
        {type: PreviewBridgeMessageType.RENDER_A2UI, payload: inlinePayload},
        'http://localhost:3000',
      );
      expect(inlineWindow.postMessage).not.toHaveBeenCalledWith(
        {type: PreviewBridgeMessageType.RENDER_A2UI, payload: canvasPayload},
        'http://localhost:3000',
      );

      // A late handshake from the unregistered frame must not revive its
      // message either.
      window.dispatchEvent(
        new MessageEvent('message', {
          source: canvasWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      expect(canvasWindow.postMessage).not.toHaveBeenCalled();
    });

    it('omits the buffered target from the message posted to the guest frame', () => {
      const iframeWindow = {postMessage: vi.fn()} as unknown as Window;
      const iframeElement = {contentWindow: iframeWindow} as unknown as HTMLIFrameElement;
      service.registerIframe(iframeElement);

      const payload = [{version: 'v0.9', createSurface: {surfaceId: 's1', catalogId: 'c1'}}];
      service.sendRenderA2UI(payload, iframeElement);

      window.dispatchEvent(
        new MessageEvent('message', {
          source: iframeWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );

      // The browser cannot copy a DOM element across frames, so an iframe
      // reference left inside the message would make postMessage throw and the
      // payload would never arrive.
      const renderCall = vi
        .mocked(iframeWindow.postMessage)
        .mock.calls.find(
          call => (call[0] as {type?: string})?.type === PreviewBridgeMessageType.RENDER_A2UI,
        );
      expect(renderCall).toBeDefined();
      expect(renderCall?.[0]).toEqual({
        type: PreviewBridgeMessageType.RENDER_A2UI,
        payload,
      });
      expect(Object.keys(renderCall?.[0] as object)).not.toContain('target');
    });

    it('does not make an effect that sends through it depend on renderer readiness', () => {
      // Mirrors RawFrame's untargeted payload effect, which sends before any
      // frame is registered and therefore hits the overall-readiness fallback.
      // The effect must run for its own inputs only, never because a frame's
      // handshake flipped readiness; that re-run is what used to re-send
      // every frame's payload whenever another frame came up.
      const payload = signal([
        {version: 'v0.9', createSurface: {surfaceId: 'draft', catalogId: 'c1'}},
      ]);
      let runs = 0;
      TestBed.runInInjectionContext(() => {
        effect(() => {
          runs++;
          service.sendRenderA2UI(payload());
        });
      });
      TestBed.tick();
      expect(runs).toBe(1);

      const guestWindow = {postMessage: vi.fn()} as unknown as Window;
      const guestIframe = {contentWindow: guestWindow} as unknown as HTMLIFrameElement;
      service.registerIframe(guestIframe);
      window.dispatchEvent(
        new MessageEvent('message', {
          source: guestWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      expect(service.isRendererReady()).toBe(true);
      TestBed.tick();
      expect(runs).toBe(1);

      const nextPayload = [{version: 'v0.9', createSurface: {surfaceId: 'draft', catalogId: 'c2'}}];
      payload.set(nextPayload);
      TestBed.tick();
      expect(runs).toBe(2);
      expect(guestWindow.postMessage).toHaveBeenCalledWith(
        {type: PreviewBridgeMessageType.RENDER_A2UI, payload: nextPayload},
        'http://localhost:3000',
      );
    });

    it('sends the theme on RENDERER_READY only to the frame that announced itself', () => {
      const inlineWindow = {postMessage: vi.fn()} as unknown as Window;
      const inlineIframe = {contentWindow: inlineWindow} as unknown as HTMLIFrameElement;
      const canvasWindow = {postMessage: vi.fn()} as unknown as Window;
      const canvasIframe = {contentWindow: canvasWindow} as unknown as HTMLIFrameElement;
      service.registerIframe(inlineIframe);
      service.registerIframe(canvasIframe);
      const themeMessage = {
        type: PreviewBridgeMessageType.SET_THEME,
        payload: {theme: ThemePreference.LIGHT},
      };

      window.dispatchEvent(
        new MessageEvent('message', {
          source: inlineWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      expect(inlineWindow.postMessage).toHaveBeenCalledWith(themeMessage, 'http://localhost:3000');
      // The canvas frame has not announced itself: nothing is posted to it
      // now, and nothing is queued for it either.
      expect(canvasWindow.postMessage).not.toHaveBeenCalled();

      window.dispatchEvent(
        new MessageEvent('message', {
          source: canvasWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      expect(canvasWindow.postMessage).toHaveBeenCalledTimes(1);
      expect(canvasWindow.postMessage).toHaveBeenCalledWith(themeMessage, 'http://localhost:3000');
      // The inline frame already has the theme; its sibling's handshake must
      // not send it another copy.
      expect(inlineWindow.postMessage).toHaveBeenCalledTimes(1);
    });

    it('posts a theme change to the frames that are up and leaves a frame still handshaking to its own handshake', () => {
      const inlineWindow = {postMessage: vi.fn()} as unknown as Window;
      const inlineIframe = {contentWindow: inlineWindow} as unknown as HTMLIFrameElement;
      const canvasWindow = {postMessage: vi.fn()} as unknown as Window;
      const canvasIframe = {contentWindow: canvasWindow} as unknown as HTMLIFrameElement;
      service.registerIframe(inlineIframe);
      window.dispatchEvent(
        new MessageEvent('message', {
          source: inlineWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      service.registerIframe(canvasIframe);
      vi.mocked(inlineWindow.postMessage).mockClear();

      changeTheme(ThemePreference.DARK);
      expect(inlineWindow.postMessage).toHaveBeenCalledTimes(1);
      expect(inlineWindow.postMessage).toHaveBeenCalledWith(
        {type: PreviewBridgeMessageType.SET_THEME, payload: {theme: ThemePreference.DARK}},
        'http://localhost:3000',
      );
      expect(canvasWindow.postMessage).not.toHaveBeenCalled();

      // When the canvas frame comes up it gets the current preference once;
      // no copy of the earlier call trails behind it.
      themePreferenceSignal.set(ThemePreference.DARK);
      window.dispatchEvent(
        new MessageEvent('message', {
          source: canvasWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      expect(
        vi
          .mocked(canvasWindow.postMessage)
          .mock.calls.filter(
            call => (call[0] as {type?: string})?.type === PreviewBridgeMessageType.SET_THEME,
          ),
      ).toEqual([
        [
          {type: PreviewBridgeMessageType.SET_THEME, payload: {theme: ThemePreference.DARK}},
          'http://localhost:3000',
        ],
      ]);
    });

    it('flushes the messages queued for a frame when that frame sends an MCP_REQUEST', async () => {
      const guestWindow = {postMessage: vi.fn()} as unknown as Window;
      const guestIframe = {contentWindow: guestWindow} as unknown as HTMLIFrameElement;
      service.registerIframe(guestIframe);
      const payload = [{version: 'v0.9', createSurface: {surfaceId: 's1', catalogId: 'c1'}}];
      service.sendRenderA2UI(payload, guestIframe);
      expect(guestWindow.postMessage).not.toHaveBeenCalled();

      const mcpManager = (
        service as unknown as {
          mcpManager: {callTool: ReturnType<typeof vi.fn>};
        }
      ).mcpManager;
      vi.spyOn(mcpManager, 'callTool').mockResolvedValueOnce({content: []});

      // A frame that calls tools is up, whether or not its RENDERER_READY was
      // seen, so what was queued for it goes out now rather than on some
      // other frame's handshake.
      window.dispatchEvent(
        new MessageEvent('message', {
          source: guestWindow,
          origin: 'http://localhost:3000',
          data: {
            type: PreviewBridgeMessageType.MCP_REQUEST,
            payload: {requestId: 'req-flush', toolName: 'list_directory'},
          },
        }),
      );
      expect(guestWindow.postMessage).toHaveBeenCalledWith(
        {type: PreviewBridgeMessageType.RENDER_A2UI, payload},
        'http://localhost:3000',
      );
      await vi.waitFor(() => {
        expect(guestWindow.postMessage).toHaveBeenCalledWith(
          {
            type: PreviewBridgeMessageType.MCP_RESPONSE,
            payload: {requestId: 'req-flush', result: {content: []}},
          },
          'http://localhost:3000',
        );
      });
    });

    it('handles MCP_REQUEST by calling mcpManager.callTool with toolName and sending MCP_RESPONSE to a cross-origin WindowProxy', async () => {
      const postMessageSpy = vi.fn();
      const crossOriginWindowProxy = new Proxy(
        {postMessage: postMessageSpy},
        {
          has(target, prop) {
            if (prop === 'contentWindow') {
              throw new DOMException(
                'Blocked a frame from accessing a cross-origin frame.',
                'SecurityError',
              );
            }
            return prop in target;
          },
        },
      ) as unknown as Window;

      service.registerIframe(crossOriginWindowProxy);

      const mcpManager = (
        service as unknown as {
          mcpManager: {callTool: ReturnType<typeof vi.fn>};
        }
      ).mcpManager;
      const callToolSpy = vi
        .spyOn(mcpManager, 'callTool')
        .mockResolvedValueOnce({content: [{type: 'text', text: 'dir-list'}]});

      window.dispatchEvent(
        new MessageEvent('message', {
          source: crossOriginWindowProxy,
          origin: 'http://localhost:3000',
          data: {
            type: PreviewBridgeMessageType.MCP_REQUEST,
            payload: {
              requestId: 'req-123',
              toolName: 'list_directory',
            },
          },
        }),
      );

      await vi.waitFor(() => {
        expect(callToolSpy).toHaveBeenCalledWith('list_directory', {});
        expect(postMessageSpy).toHaveBeenCalledWith(
          {
            type: PreviewBridgeMessageType.MCP_RESPONSE,
            payload: {
              requestId: 'req-123',
              result: {content: [{type: 'text', text: 'dir-list'}]},
            },
          },
          'http://localhost:3000',
        );
        const successEnvelope = service
          .getEnvelopeHistory()
          .find(
            env =>
              env.type === PreviewBridgeMessageType.MCP_RESPONSE &&
              (env.payload as {requestId?: string})?.requestId === 'req-123',
          );
        expect(successEnvelope).toBeDefined();
        expect(successEnvelope?.payload).toEqual({
          requestId: 'req-123',
          result: {content: [{type: 'text', text: 'dir-list'}]},
        });
        expect(successEnvelope?.origin).toBe('http://localhost:3000');
      });

      callToolSpy.mockRejectedValueOnce(new Error('Tool failure'));
      window.dispatchEvent(
        new MessageEvent('message', {
          source: crossOriginWindowProxy,
          origin: 'http://localhost:3000',
          data: {
            type: PreviewBridgeMessageType.MCP_REQUEST,
            payload: {
              requestId: 'req-456',
              toolName: 'list_directory',
              args: {path: '/bad'},
            },
          },
        }),
      );

      await vi.waitFor(() => {
        expect(postMessageSpy).toHaveBeenCalledWith(
          {
            type: PreviewBridgeMessageType.MCP_RESPONSE,
            payload: {
              requestId: 'req-456',
              error: 'Tool failure',
            },
          },
          'http://localhost:3000',
        );
        expect(mockErrorLogger.log).toHaveBeenCalledWith({
          level: 'error',
          message: 'MCP tool execution failed for "list_directory": Tool failure',
          sourceTag: '[McpBridge]',
        });
        const errorEnvelope = service
          .getEnvelopeHistory()
          .find(
            env =>
              env.type === PreviewBridgeMessageType.MCP_RESPONSE &&
              (env.payload as {requestId?: string})?.requestId === 'req-456',
          );
        expect(errorEnvelope).toBeDefined();
        expect(errorEnvelope?.payload).toEqual({
          requestId: 'req-456',
          error: 'Tool failure',
        });
        expect(errorEnvelope?.origin).toBe('http://localhost:3000');
      });
    });
  });

  describe('registering a frame with DefaultTarget.KEEP', () => {
    const RENDERER_ORIGIN = 'http://localhost:3000';

    /** Dispatches a RENDERER_READY handshake from `source`, as a guest renderer does. */
    function announce(source: Window): void {
      window.dispatchEvent(
        new MessageEvent('message', {
          source,
          origin: RENDERER_ORIGIN,
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
    }

    /** Builds a fake iframe element with its own content window. */
    function createFrame(): {frame: HTMLIFrameElement; frameWindow: Window} {
      const frameWindow = {postMessage: vi.fn()} as unknown as Window;
      return {frame: {contentWindow: frameWindow} as unknown as HTMLIFrameElement, frameWindow};
    }

    it('becomes the initial default target when no default target is registered yet, and keeps it when later KEEP frames register', () => {
      const firstInline = createFrame();
      service.registerIframe(firstInline.frame, DefaultTarget.KEEP);
      expect(service.getIframeElement()).toBe(firstInline.frame);

      const secondInline = createFrame();
      service.registerIframe(secondInline.frame, DefaultTarget.KEEP);
      expect(service.getIframeElement()).toBe(firstInline.frame);

      announce(firstInline.frameWindow);
      announce(secondInline.frameWindow);
      service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG});

      const getCatalog = {type: PreviewBridgeMessageType.GET_CATALOG};
      expect(firstInline.frameWindow.postMessage).toHaveBeenCalledWith(getCatalog, RENDERER_ORIGIN);
      expect(secondInline.frameWindow.postMessage).not.toHaveBeenCalledWith(
        getCatalog,
        RENDERER_ORIGIN,
      );
    });

    it('leaves untargeted messages going to the frame that is already the default target', () => {
      const coordinator = createFrame();
      service.registerIframe(coordinator.frame);
      announce(coordinator.frameWindow);

      const card = createFrame();
      service.registerIframe(card.frame, DefaultTarget.KEEP);
      announce(card.frameWindow);

      expect(service.getIframeElement()).toBe(coordinator.frame);
      service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG});

      const getCatalog = {type: PreviewBridgeMessageType.GET_CATALOG};
      expect(coordinator.frameWindow.postMessage).toHaveBeenCalledWith(getCatalog, RENDERER_ORIGIN);
      expect(card.frameWindow.postMessage).not.toHaveBeenCalledWith(getCatalog, RENDERER_ORIGIN);
    });

    it('keeps an untargeted message queued for the default frame while other frames register', () => {
      const coordinator = createFrame();
      service.registerIframe(coordinator.frame);
      service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG});

      // Registering with DefaultTarget.REPLACE would drop this message, since it
      // was meant for the frame that was the default when it was sent.
      service.registerIframe(createFrame().frame, DefaultTarget.KEEP);
      service.registerIframe(createFrame().frame, DefaultTarget.KEEP);
      announce(coordinator.frameWindow);

      expect(coordinator.frameWindow.postMessage).toHaveBeenCalledWith(
        {type: PreviewBridgeMessageType.GET_CATALOG},
        RENDERER_ORIGIN,
      );
    });

    it('posts a message addressed to the frame once that frame announces itself, whatever the default frame is doing', () => {
      const coordinator = createFrame();
      service.registerIframe(coordinator.frame);
      const card = createFrame();
      service.registerIframe(card.frame, DefaultTarget.KEEP);

      const payload = [{version: 'v0.9', createSurface: {surfaceId: 'card', catalogId: 'c1'}}];
      const renderMessage = {type: PreviewBridgeMessageType.RENDER_A2UI, payload};
      service.sendRenderA2UI(payload, card.frame);
      expect(card.frameWindow.postMessage).not.toHaveBeenCalledWith(renderMessage, RENDERER_ORIGIN);

      // The coordinator is still handshaking; the card's own RENDERER_READY is
      // what releases the card's message.
      announce(card.frameWindow);
      expect(card.frameWindow.postMessage).toHaveBeenCalledWith(renderMessage, RENDERER_ORIGIN);
      expect(service.latestEnvelope()?.sourceWindow).toBe(card.frameWindow);

      // Once the card is up, a message addressed to it is posted straight away.
      vi.mocked(card.frameWindow.postMessage).mockClear();
      service.sendRenderA2UI(payload, card.frame);
      expect(card.frameWindow.postMessage).toHaveBeenCalledWith(renderMessage, RENDERER_ORIGIN);
      expect(coordinator.frameWindow.postMessage).not.toHaveBeenCalledWith(
        renderMessage,
        RENDERER_ORIGIN,
      );
    });

    it('ignores inbound messages from the frame after it is unregistered', () => {
      const coordinator = createFrame();
      service.registerIframe(coordinator.frame);
      const card = createFrame();
      service.registerIframe(card.frame, DefaultTarget.KEEP);
      service.unregisterIframe(card.frame);

      const envelopeBeforeDispatch = service.latestEnvelope();
      announce(card.frameWindow);

      expect(service.latestEnvelope()).toBe(envelopeBeforeDispatch);
    });

    it('never leaves the default target on a frame that has been unregistered', () => {
      const coordinator = createFrame();
      service.registerIframe(coordinator.frame);
      const card = createFrame();
      service.registerIframe(card.frame, DefaultTarget.KEEP);

      // Route teardown can unregister the coordinator before the cards; the
      // fallback then picks a card, which is unregistered right after.
      service.unregisterIframe(coordinator.frame);
      expect(service.getIframeElement()).toBe(card.frame);
      service.unregisterIframe(card.frame);

      expect(service.getIframeElement()).toBeNull();
    });

    it('sends one theme change once to each ready frame and queues nothing for the rest', () => {
      // The /demos page: a default-target coordinator plus KEEP cards, some of
      // which are still loading when the theme is toggled.
      const coordinator = createFrame();
      service.registerIframe(coordinator.frame);
      const cards = [createFrame(), createFrame(), createFrame(), createFrame()];
      for (const card of cards) service.registerIframe(card.frame, DefaultTarget.KEEP);
      const ready = [coordinator, cards[0], cards[2]];
      const loading = [cards[1], cards[3]];
      for (const frame of ready) announce(frame.frameWindow);
      const all = [coordinator, ...cards];
      for (const frame of all) vi.mocked(frame.frameWindow.postMessage).mockClear();
      const isTheme = (call: unknown[]) =>
        (call[0] as {type?: string})?.type === PreviewBridgeMessageType.SET_THEME;
      const themeCalls = (frame: {frameWindow: Window}) =>
        vi.mocked(frame.frameWindow.postMessage).mock.calls.filter(isTheme);
      const dark = {
        type: PreviewBridgeMessageType.SET_THEME,
        payload: {theme: ThemePreference.DARK},
      };

      changeTheme(ThemePreference.DARK);

      for (const frame of ready) expect(themeCalls(frame)).toEqual([[dark, RENDERER_ORIGIN]]);
      for (const frame of loading) expect(themeCalls(frame)).toEqual([]);

      // A frame that comes up later gets the theme from its own handshake, once;
      // no queued copy of the broadcast trails behind it.
      for (const frame of loading) announce(frame.frameWindow);
      for (const frame of all) expect(themeCalls(frame)).toEqual([[dark, RENDERER_ORIGIN]]);
    });

    it('promotes a ready DefaultTarget.KEEP frame when no explicit REPLACE target is registered and the first KEEP frame is not ready yet', () => {
      const firstKeep = createFrame();
      const secondKeep = createFrame();
      service.registerIframe(firstKeep.frame, DefaultTarget.KEEP);
      service.registerIframe(secondKeep.frame, DefaultTarget.KEEP);

      // Queued while neither KEEP frame is ready.
      service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG});
      expect(firstKeep.frameWindow.postMessage).not.toHaveBeenCalled();
      expect(secondKeep.frameWindow.postMessage).not.toHaveBeenCalled();

      // The second KEEP frame finishes handshaking before the first one.
      announce(secondKeep.frameWindow);
      expect(service.getIframeElement()).toBe(secondKeep.frame);

      const getCatalog = {type: PreviewBridgeMessageType.GET_CATALOG};
      expect(secondKeep.frameWindow.postMessage).toHaveBeenCalledWith(getCatalog, RENDERER_ORIGIN);
      expect(firstKeep.frameWindow.postMessage).not.toHaveBeenCalledWith(
        getCatalog,
        RENDERER_ORIGIN,
      );
    });

    it('prefers a ready fallback frame and flushes queued untargeted messages when the unready default target is unregistered', () => {
      const coordinator = createFrame();
      const unreadyCard = createFrame();
      const readyCard = createFrame();
      service.registerIframe(coordinator.frame, DefaultTarget.REPLACE);
      service.registerIframe(unreadyCard.frame, DefaultTarget.KEEP);
      service.registerIframe(readyCard.frame, DefaultTarget.KEEP);

      // readyCard is already up, while coordinator is still unready when GET_CATALOG is queued.
      announce(readyCard.frameWindow);
      vi.mocked(readyCard.frameWindow.postMessage).mockClear();
      service.sendMessage({type: PreviewBridgeMessageType.GET_CATALOG});
      expect(readyCard.frameWindow.postMessage).not.toHaveBeenCalled();

      // Unregistering the unready coordinator falls back to the ready card and flushes GET_CATALOG.
      service.unregisterIframe(coordinator.frame);
      expect(service.getIframeElement()).toBe(readyCard.frame);
      expect(readyCard.frameWindow.postMessage).toHaveBeenCalledWith(
        {type: PreviewBridgeMessageType.GET_CATALOG},
        RENDERER_ORIGIN,
      );
      expect(unreadyCard.frameWindow.postMessage).not.toHaveBeenCalled();
    });
  });

  describe('SEND_TO_SERVER and Multi-Catalog Routing', () => {
    let mockIframe: HTMLIFrameElement;
    let mockIframeWindow: Window;

    beforeEach(() => {
      mockIframeWindow = {
        postMessage: vi.fn(),
      } as unknown as Window;
      mockIframe = {
        contentWindow: mockIframeWindow,
      } as unknown as HTMLIFrameElement;
      service.registerIframe(mockIframe);
    });

    it('emits validated SEND_TO_SERVER messages on sendToServer$ with sourceWindow', () => {
      const emitted: unknown[] = [];
      service.sendToServer$.subscribe(e => emitted.push(e));

      const event = new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {
          type: PreviewBridgeMessageType.SEND_TO_SERVER,
          payload: {
            version: '1.0',
            action: {name: 'test_action'},
          },
        },
      });
      window.dispatchEvent(event);

      expect(emitted.length).toBe(1);
      expect(emitted[0]).toEqual(
        expect.objectContaining({
          payload: {
            version: '1.0',
            action: {name: 'test_action'},
          },
          sourceWindow: mockIframeWindow,
          origin: 'http://localhost:3000',
        }),
      );
    });

    it('routes callAgentFunction to callAgentFunction$ stream', () => {
      const emitted: unknown[] = [];
      service.callAgentFunction$.subscribe(e => emitted.push(e));

      const event = new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {
          type: PreviewBridgeMessageType.SEND_TO_SERVER,
          payload: {
            version: '1.0',
            callAgentFunction: {
              surfaceId: 'surf-1',
              functionCallId: 'fn-1',
              call: 'doSomething',
            },
          },
        },
      });
      window.dispatchEvent(event);

      expect(emitted.length).toBe(1);
      expect((emitted[0] as {sourceWindow: Window | null}).sourceWindow).toBe(mockIframeWindow);
      expect(
        (
          emitted[0] as {
            payload: {callAgentFunction: {call: string}};
          }
        ).payload.callAgentFunction.call,
      ).toBe('doSomething');
    });

    it('routes rendererFunctionResponse to rendererFunctionResponse$ stream', () => {
      const emitted: unknown[] = [];
      service.rendererFunctionResponse$.subscribe(e => emitted.push(e));

      const event = new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {
          type: PreviewBridgeMessageType.SEND_TO_SERVER,
          payload: {
            version: '1.0',
            rendererFunctionResponse: {
              functionCallId: 'fn-2',
              value: {success: true},
            },
          },
        },
      });
      window.dispatchEvent(event);

      expect(emitted.length).toBe(1);
      expect((emitted[0] as {sourceWindow: Window | null}).sourceWindow).toBe(mockIframeWindow);
      expect(
        (
          emitted[0] as {
            payload: {rendererFunctionResponse: {value: {success: boolean}}};
          }
        ).payload.rendererFunctionResponse.value,
      ).toEqual({success: true});
    });

    it('rejects malformed SEND_TO_SERVER and does not emit on sendToServer$, messageStream$, or recordEnvelope', () => {
      const emitted: unknown[] = [];
      const emittedMessages: MessageEnvelope[] = [];
      service.sendToServer$.subscribe(e => emitted.push(e));
      service.messageStream$.subscribe(e => emittedMessages.push(e));

      const malformedV1Event = new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {
          type: PreviewBridgeMessageType.SEND_TO_SERVER,
          payload: {
            version: 'v1.0',
            callAgentFunction: {
              // Missing surfaceId, functionCallId, and function name
            },
          },
        },
      });
      window.dispatchEvent(malformedV1Event);

      const v09CallAgentFunctionEvent = new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {
          type: PreviewBridgeMessageType.SEND_TO_SERVER,
          payload: {
            version: 'v0.9',
            callAgentFunction: {
              surfaceId: 'surf-1',
              functionCallId: 'fc-1',
              callFunction: {'@call': 'someFn'},
            },
          },
        },
      });
      window.dispatchEvent(v09CallAgentFunctionEvent);

      expect(emitted.length).toBe(0);
      expect(emittedMessages.length).toBe(0);
      expect(service.latestEnvelope()).toBeNull();
      expect(service.getEnvelopeHistory()).toEqual([]);
    });

    it('drops prototype-polluted SEND_TO_SERVER before recordEnvelope without emitting or buffering', () => {
      const emittedMessages: MessageEnvelope[] = [];
      const emittedSendToServer: unknown[] = [];
      service.messageStream$.subscribe(e => emittedMessages.push(e));
      service.sendToServer$.subscribe(e => emittedSendToServer.push(e));

      const pollutedPayload = JSON.parse(
        '{"version":"1.0","action":{"name":"x","__proto__":{"polluted":true}}}',
      ) as unknown;

      const event = new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {
          type: PreviewBridgeMessageType.SEND_TO_SERVER,
          payload: pollutedPayload,
        },
      });
      window.dispatchEvent(event);

      expect(emittedSendToServer.length).toBe(0);
      expect(emittedMessages.length).toBe(0);
      expect(service.getEnvelopeHistory().length).toBe(0);

      const validEvent = new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {
          type: PreviewBridgeMessageType.RENDERER_READY,
          payload: {index: 1},
        },
      });
      window.dispatchEvent(validEvent);
      expect(service.getEnvelopeHistory().length).toBe(1);
      expect(service.getEnvelopeHistory()[0].payload).toEqual({index: 1});
    });

    it('drops prototype-polluted MCP_REQUEST before invoking mcpManager.callTool or posting MCP_RESPONSE', () => {
      const postMessageSpy = vi.fn();
      const iframeWin = {postMessage: postMessageSpy} as unknown as Window;
      service.registerIframe(iframeWin);

      const callToolSpy = vi.spyOn(TestBed.inject(McpClientManagerService), 'callTool');

      const emittedMessages: MessageEnvelope[] = [];
      service.messageStream$.subscribe(e => emittedMessages.push(e));

      const pollutedMcpPayload = JSON.parse(
        '{"requestId":"req-evil","toolName":"list_directory","args":{"__proto__":{"polluted":true}}}',
      ) as unknown;

      window.dispatchEvent(
        new MessageEvent('message', {
          source: iframeWin,
          origin: 'http://localhost:3000',
          data: {
            type: PreviewBridgeMessageType.MCP_REQUEST,
            payload: pollutedMcpPayload,
          },
        }),
      );

      expect(callToolSpy).not.toHaveBeenCalled();
      expect(postMessageSpy).not.toHaveBeenCalled();
      expect(emittedMessages).toEqual([]);
      expect(service.getEnvelopeHistory()).toEqual([]);
    });

    it('drops null and primitive MCP_REQUEST payloads cleanly without throwing or invoking mcpManager.callTool', () => {
      const postMessageSpy = vi.fn();
      const iframeWin = {postMessage: postMessageSpy} as unknown as Window;
      service.registerIframe(iframeWin);

      const callToolSpy = vi.spyOn(TestBed.inject(McpClientManagerService), 'callTool');

      const emittedMessages: MessageEnvelope[] = [];
      service.messageStream$.subscribe(e => emittedMessages.push(e));

      for (const badPayload of [null, 'bad']) {
        expect(() => {
          window.dispatchEvent(
            new MessageEvent('message', {
              source: iframeWin,
              origin: 'http://localhost:3000',
              data: {
                type: PreviewBridgeMessageType.MCP_REQUEST,
                payload: badPayload,
              },
            }),
          );
        }).not.toThrow();
      }

      expect(callToolSpy).not.toHaveBeenCalled();
      expect(postMessageSpy).not.toHaveBeenCalled();
      expect(emittedMessages).toEqual([]);
      expect(service.getEnvelopeHistory()).toEqual([]);
    });

    it('forwards A2UI_CATALOG with multi-catalog array on messageStream$', () => {
      const emitted: MessageEnvelope[] = [];
      service.messageStream$.subscribe(e => emitted.push(e));

      const catalogPayload = {
        catalog: {catalogId: 'cat-main'},
        catalogs: [{catalogId: 'cat-1'}, {catalogId: 'cat-2'}],
      };
      const event = new MessageEvent('message', {
        source: mockIframeWindow,
        origin: 'http://localhost:3000',
        data: {
          type: PreviewBridgeMessageType.A2UI_CATALOG,
          payload: catalogPayload,
        },
      });
      window.dispatchEvent(event);

      const catalogEnvelope = emitted.find(e => e.type === PreviewBridgeMessageType.A2UI_CATALOG);
      expect(catalogEnvelope).toBeDefined();
      expect(catalogEnvelope?.payload).toEqual(catalogPayload);
      expect(catalogEnvelope?.sourceWindow).toBe(mockIframeWindow);
    });

    it('propagates renderId and supportsRenderId on MessageEnvelope and includes renderId in sendRenderA2UI', () => {
      const emitted: MessageEnvelope[] = [];
      service.messageStream$.subscribe(e => emitted.push(e));

      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: {
            type: PreviewBridgeMessageType.RENDERER_READY,
            supportsRenderId: true,
          },
        }),
      );

      const readyEnvelope = emitted.find(e => e.type === PreviewBridgeMessageType.RENDERER_READY);
      expect(readyEnvelope?.supportsRenderId).toBe(true);

      const postMessageSpy = vi.spyOn(mockIframeWindow, 'postMessage');
      const payload = [{version: 'v0.9', updateDataModel: {surfaceId: 's-1', value: {a: 1}}}];
      service.sendRenderA2UI(payload, mockIframeWindow, 'render-42');

      expect(postMessageSpy).toHaveBeenCalledWith(
        {
          type: PreviewBridgeMessageType.RENDER_A2UI,
          payload,
          renderId: 'render-42',
        },
        'http://localhost:3000',
      );

      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: {
            type: PreviewBridgeMessageType.RENDER_SUCCESS,
            renderId: 'render-42',
          },
        }),
      );

      const successEnvelope = emitted.find(e => e.type === PreviewBridgeMessageType.RENDER_SUCCESS);
      expect(successEnvelope?.renderId).toBe('render-42');
    });

    it('returns true when sendMessage/sendRenderA2UI posts or queues and false on validation or missing target failure', () => {
      const queued = service.sendRenderA2UI(
        [{version: 'v0.9', updateDataModel: {surfaceId: 's-1', value: {a: 1}}}],
        mockIframeWindow,
      );
      expect(queued).toBe(true);

      const invalid = service.sendMessage({type: '' as PreviewBridgeMessageType}, mockIframeWindow);
      expect(invalid).toBe(false);

      // Mark mockIframeWindow ready so isRendererReady() is true, then pass a detached unregistered iframe
      window.dispatchEvent(
        new MessageEvent('message', {
          source: mockIframeWindow,
          origin: 'http://localhost:3000',
          data: {type: PreviewBridgeMessageType.RENDERER_READY},
        }),
      );
      const detachedIframe = {contentWindow: null} as unknown as HTMLIFrameElement;
      const missingTarget = service.sendRenderA2UI(
        [{version: 'v0.9', updateDataModel: {surfaceId: 's-1', value: {a: 1}}}],
        detachedIframe,
      );
      expect(missingTarget).toBe(false);
    });

    it('reports whether a Window is currently registered via isRegisteredWindow', () => {
      const otherWin = {postMessage: vi.fn()} as unknown as Window;
      const frame = {contentWindow: otherWin} as unknown as HTMLIFrameElement;

      expect(service.isRegisteredWindow(otherWin)).toBe(false);
      service.registerIframe(frame, DefaultTarget.KEEP);
      expect(service.isRegisteredWindow(otherWin)).toBe(true);

      service.unregisterIframe(frame);
      expect(service.isRegisteredWindow(otherWin)).toBe(false);
    });
  });

  describe('highlightSession capability tracking', () => {
    const RENDERER_ORIGIN = 'http://localhost:3000';
    const HIGHLIGHT_ROOT = {
      type: PreviewBridgeMessageType.HIGHLIGHT_COMPONENT,
      payload: {surfaceId: 's1', componentId: 'root'},
    };

    function createMockIframe() {
      const contentWindow = {postMessage: vi.fn()} as unknown as Window;
      const frame = {contentWindow: contentWindow as Window | null};
      return {
        iframe: frame as unknown as HTMLIFrameElement,
        contentWindow,
        detach() {
          frame.contentWindow = null;
        },
      };
    }

    function dispatchReady(source: Window, supportsHighlight?: boolean): void {
      window.dispatchEvent(
        new MessageEvent('message', {
          source,
          origin: RENDERER_ORIGIN,
          data: {
            type: PreviewBridgeMessageType.RENDERER_READY,
            ...(supportsHighlight !== undefined ? {supportsHighlight} : {}),
          },
        }),
      );
    }

    it('stays null until the default frame advertises supportsHighlight: true and bumps on re-handshake', () => {
      const {iframe, contentWindow} = createMockIframe();
      service.registerIframe(iframe);
      expect(service.highlightSession()).toBeNull();

      // Older renderer omits supportsHighlight.
      dispatchReady(contentWindow);
      expect(service.isRendererReady()).toBe(true);
      expect(service.highlightSession()).toBeNull();

      // Renderer with updated bridge advertises supportsHighlight: true.
      dispatchReady(contentWindow, true);
      const firstSession = service.highlightSession();
      expect(firstSession).toEqual(expect.any(Number));

      // A subsequent capable handshake gets a distinct session id.
      dispatchReady(contentWindow, true);
      expect(service.highlightSession()).toEqual(expect.any(Number));
      expect(service.highlightSession()).not.toBe(firstSession);
    });

    it('resets highlightSession when switching to a renderer without highlight support', () => {
      const {iframe, contentWindow} = createMockIframe();
      service.registerIframe(iframe);
      dispatchReady(contentWindow, true);
      expect(service.highlightSession()).toEqual(expect.any(Number));

      // Reload / switch renderer in the same iframe.
      service.registerIframe(iframe);
      expect(service.highlightSession()).toBeNull();

      // New renderer does not advertise highlight support.
      dispatchReady(contentWindow);
      expect(service.isRendererReady()).toBe(true);
      expect(service.highlightSession()).toBeNull();
    });

    it('clears highlightSession when a legacy RENDERER_READY arrives on the same frame without re-registering', () => {
      const {iframe, contentWindow} = createMockIframe();
      service.registerIframe(iframe);
      dispatchReady(contentWindow, true);
      vi.mocked(contentWindow.postMessage).mockClear();
      const sessionBeforeDowngrade = service.highlightSession();

      dispatchReady(contentWindow);
      const sentAfterDowngrade = service.sendMessage(HIGHLIGHT_ROOT);

      expect(sessionBeforeDowngrade).toEqual(expect.any(Number));
      expect(service.highlightSession()).toBeNull();
      expect(sentAfterDowngrade).toBe(false);
      expect(contentWindow.postMessage).not.toHaveBeenCalledWith(HIGHLIGHT_ROOT, RENDERER_ORIGIN);
    });

    it('does not claim highlightSession or untargeted highlights for a KEEP frame registered before any REPLACE frame', () => {
      const keepFrame = createMockIframe();
      service.registerIframe(keepFrame.iframe, DefaultTarget.KEEP);
      dispatchReady(keepFrame.contentWindow, true);
      vi.mocked(keepFrame.contentWindow.postMessage).mockClear();

      const sent = service.sendMessage(HIGHLIGHT_ROOT);

      expect(service.highlightSession()).toBeNull();
      expect(sent).toBe(false);
      expect(keepFrame.contentWindow.postMessage).not.toHaveBeenCalled();
    });

    it('routes untargeted HIGHLIGHT_COMPONENT only to the ready REPLACE frame when KEEP frames are also ready', () => {
      const defaultFrame = createMockIframe();
      const keepFrame = createMockIframe();
      service.registerIframe(defaultFrame.iframe, DefaultTarget.REPLACE);
      service.registerIframe(keepFrame.iframe, DefaultTarget.KEEP);
      dispatchReady(keepFrame.contentWindow, true);
      const sessionBeforeDefaultReady = service.highlightSession();
      dispatchReady(defaultFrame.contentWindow, true);
      vi.mocked(defaultFrame.contentWindow.postMessage).mockClear();
      vi.mocked(keepFrame.contentWindow.postMessage).mockClear();

      const sent = service.sendMessage(HIGHLIGHT_ROOT);

      expect(sessionBeforeDefaultReady).toBeNull();
      expect(service.highlightSession()).toEqual(expect.any(Number));
      expect(sent).toBe(true);
      expect(defaultFrame.contentWindow.postMessage).toHaveBeenCalledWith(
        HIGHLIGHT_ROOT,
        RENDERER_ORIGIN,
      );
      expect(keepFrame.contentWindow.postMessage).not.toHaveBeenCalled();
    });

    it('clears highlightSession instead of falling back to a ready KEEP frame when the REPLACE frame unregisters', () => {
      const defaultFrame = createMockIframe();
      const keepFrame = createMockIframe();
      service.registerIframe(defaultFrame.iframe, DefaultTarget.REPLACE);
      service.registerIframe(keepFrame.iframe, DefaultTarget.KEEP);
      dispatchReady(defaultFrame.contentWindow, true);
      dispatchReady(keepFrame.contentWindow, true);
      vi.mocked(keepFrame.contentWindow.postMessage).mockClear();
      const sessionBeforeUnregister = service.highlightSession();

      service.unregisterIframe(defaultFrame.iframe);
      const sentAfterUnregister = service.sendMessage(HIGHLIGHT_ROOT);

      expect(sessionBeforeUnregister).toEqual(expect.any(Number));
      expect(service.highlightSession()).toBeNull();
      expect(sentAfterUnregister).toBe(false);
      expect(keepFrame.contentWindow.postMessage).not.toHaveBeenCalled();
    });

    it('posts explicitly targeted HIGHLIGHT_COMPONENT to a highlight-capable KEEP frame without a REPLACE frame', () => {
      const keepFrame = createMockIframe();
      service.registerIframe(keepFrame.iframe, DefaultTarget.KEEP);
      dispatchReady(keepFrame.contentWindow, true);
      vi.mocked(keepFrame.contentWindow.postMessage).mockClear();

      const sent = service.sendMessage(HIGHLIGHT_ROOT, keepFrame.iframe);

      expect(sent).toBe(true);
      expect(keepFrame.contentWindow.postMessage).toHaveBeenCalledWith(
        HIGHLIGHT_ROOT,
        RENDERER_ORIGIN,
      );
    });

    it('never queues or posts HIGHLIGHT_COMPONENT to an incompatible fallback frame after detach', () => {
      const defaultFrame = createMockIframe();
      const legacyKeepFrame = createMockIframe();
      const highlightRoot = {
        type: PreviewBridgeMessageType.HIGHLIGHT_COMPONENT,
        payload: {surfaceId: 's1', componentId: 'root'},
      };

      service.registerIframe(defaultFrame.iframe, DefaultTarget.REPLACE);
      service.registerIframe(legacyKeepFrame.iframe, DefaultTarget.KEEP);
      dispatchReady(defaultFrame.contentWindow, true);
      dispatchReady(legacyKeepFrame.contentWindow);
      vi.mocked(legacyKeepFrame.contentWindow.postMessage).mockClear();

      // Default iframe detaches from the DOM before unregisterIframe runs.
      defaultFrame.detach();

      // Untargeted highlight must not be buffered and flushed to the incompatible fallback frame.
      expect(service.sendMessage(highlightRoot)).toBe(false);
      service.unregisterIframe(defaultFrame.iframe);
      expect(service.highlightSession()).toBeNull();

      // Direct HIGHLIGHT_COMPONENT to the legacy fallback frame is also dropped.
      expect(service.sendMessage(highlightRoot)).toBe(false);

      expect(legacyKeepFrame.contentWindow.postMessage).not.toHaveBeenCalled();
    });

    it('propagates supportsHighlight on MessageEnvelope only when true', () => {
      const {iframe, contentWindow} = createMockIframe();
      const emitted: MessageEnvelope[] = [];
      service.registerIframe(iframe);
      service.messageStream$.subscribe(envelope => emitted.push(envelope));

      dispatchReady(contentWindow);
      dispatchReady(contentWindow, false);
      dispatchReady(contentWindow, true);

      expect(emitted.map(envelope => envelope.supportsHighlight)).toEqual([
        undefined,
        undefined,
        true,
      ]);
      expect(service.getEnvelopeHistory().at(-1)?.supportsHighlight).toBe(true);
    });
  });
});
