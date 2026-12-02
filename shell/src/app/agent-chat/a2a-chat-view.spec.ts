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

import {signal, WritableSignal} from '@angular/core';
import {TestBed, ComponentFixture} from '@angular/core/testing';
import {TestbedHarnessEnvironment} from '@angular/cdk/testing/testbed';
import {MatDialog} from '@angular/material/dialog';
import {Subject} from 'rxjs';
import {PreviewBridgeMessageType, RenderA2uiItem, ThemePreference} from 'a2ui-bridge';
import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest';
import {StartupResolution} from '../shell/startup-resolution/startup-resolution';
import {
  HostCommunication,
  MessageEnvelope,
  SendToServerEnvelope,
} from '../shell/host-communication/host-communication';
import type {
  V10CallAgentFunctionPayload,
  V10RendererFunctionResponsePayload,
} from '../shell/cross-frame-validator/v1-0-wire-validator';
import {
  AppConfigProvider,
  A2aBackendMode,
} from '../settings/app-config-provider/app-config-provider';
import {ChatState} from '../chat/chat-state/chat-state';
import {A2A_TRANSPORT} from '../chat/a2a/a2a-transport.token';
import {A2aMessage, A2aTransport} from '../chat/a2a/a2a-types';
import {ErrorLogger} from '../debug/error-logger.service';
import {CatalogManagement} from '../storage/catalog-management/catalog-management';
import {createFakeCatalogManagement} from '../storage/catalog-management/testing/catalog-management-fake';
import {Catalog} from '../storage/models/catalog-storage.model';
import {A2aChatView} from './a2a-chat-view';
import {A2aChatViewHarness} from './test/a2a-chat-view.harness';
import {showGuestDocument} from '../preview/testing/guest-document';

describe('A2aChatView', () => {
  let fixture: ComponentFixture<A2aChatView>;
  let harness: A2aChatViewHarness;
  let mockA2aTransport: Partial<A2aTransport>;
  let mockAgentUrlSignal: WritableSignal<string>;
  let mockResolvedUrlSignal: WritableSignal<string | null>;
  let mockActiveCatalogSignal: WritableSignal<Catalog | null>;
  let mockActiveProtocolVersionSignal: WritableSignal<'v0.9' | 'v1.0'>;
  let mockConfigProvider: Partial<AppConfigProvider>;
  let mockMessageStream$: Subject<MessageEnvelope | null>;
  let mockSendToServer$: Subject<SendToServerEnvelope>;
  let mockCallAgentFunction$: Subject<
    SendToServerEnvelope & {payload: {callAgentFunction: V10CallAgentFunctionPayload}}
  >;
  let mockRendererFunctionResponse$: Subject<
    SendToServerEnvelope & {payload: {rendererFunctionResponse: V10RendererFunctionResponsePayload}}
  >;
  let mockHostCommunication: Record<string, unknown> & {
    sendRenderA2UI: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    mockAgentUrlSignal = signal('http://localhost:8000');
    mockResolvedUrlSignal = signal<string | null>('http://localhost:3000/renderer');
    mockActiveCatalogSignal = signal<Catalog | null>(null);
    mockActiveProtocolVersionSignal = signal<'v0.9' | 'v1.0'>('v0.9');
    mockMessageStream$ = new Subject<MessageEnvelope | null>();
    mockSendToServer$ = new Subject<SendToServerEnvelope>();
    mockCallAgentFunction$ = new Subject();
    mockRendererFunctionResponse$ = new Subject();
    mockMessageStream$.subscribe(envelope => {
      if (envelope?.type === PreviewBridgeMessageType.SEND_TO_SERVER) {
        mockSendToServer$.next({
          payload: envelope.payload as SendToServerEnvelope['payload'],
          sourceWindow: envelope.sourceWindow ?? null,
          origin: envelope.origin ?? 'http://localhost:3000',
          timestamp: envelope.timestamp ?? Date.now(),
        });
      }
    });
    mockA2aTransport = {
      getAgentCard: vi.fn().mockResolvedValue({
        name: 'Mock Test Agent',
        description: 'Agent for unit testing',
        version: '1.0.0',
        skills: [{id: 's1', name: 'Mock Skill'}],
      }),
      sendMessageStream: vi.fn().mockImplementation(async function* () {
        yield {
          taskId: 't-123',
          contextId: 'c-456',
          message: {
            role: 'agent',
            parts: [{text: 'Hello from mock streaming!'}],
          },
          final: true,
        };
      }),
    };

    mockConfigProvider = {
      a2aAgentUrl: mockAgentUrlSignal,
      a2aTenantId: signal(''),
      a2aBackendMode: signal(A2aBackendMode.HTTP_JSONRPC),
      themePreference: signal(ThemePreference.LIGHT),
      setA2aAgentUrl: vi.fn(),
      setA2aTenantId: vi.fn(),
      setA2aBackendMode: vi.fn(),
      flushConfig: vi.fn(),
    };

    mockHostCommunication = {
      registerIframe: vi.fn(),
      unregisterIframe: vi.fn(),
      sendTheme: vi.fn(),
      sendRenderA2UI: vi.fn(),
      messageStream: signal(null),
      messageStream$: mockMessageStream$.asObservable(),
      sendToServer$: mockSendToServer$.asObservable(),
      callAgentFunction$: mockCallAgentFunction$.asObservable(),
      rendererFunctionResponse$: mockRendererFunctionResponse$.asObservable(),
    };

    await TestBed.configureTestingModule({
      imports: [A2aChatView],
      providers: [
        {provide: A2A_TRANSPORT, useValue: mockA2aTransport},
        {provide: AppConfigProvider, useValue: mockConfigProvider},
        {
          provide: CatalogManagement,
          useValue: createFakeCatalogManagement({
            activeCatalog: mockActiveCatalogSignal,
            activeProtocolVersion: mockActiveProtocolVersionSignal,
          }),
        },
        {
          provide: StartupResolution,
          useValue: {resolvedUrl: mockResolvedUrlSignal},
        },
        {
          provide: HostCommunication,
          useValue: mockHostCommunication,
        },
        {
          provide: ChatState,
          useValue: {isProgrammaticStreamActive: signal(false)},
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(A2aChatView);
    fixture.detectChanges();
    harness = await TestbedHarnessEnvironment.harnessForFixture(fixture, A2aChatViewHarness);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fixture?.destroy();
    harness?.cleanupAttachedIframes();
    document.querySelectorAll('iframe').forEach(el => el.remove());
  });

  function waitForAbort(signal?: AbortSignal): Promise<void> {
    if (!signal || signal.aborted) return Promise.resolve();
    return new Promise<void>(resolve =>
      signal.addEventListener('abort', () => resolve(), {once: true}),
    );
  }

  it('auto-connects when stored URL is present', async () => {
    expect(mockA2aTransport.getAgentCard).toHaveBeenCalledWith('http://localhost:8000');
    expect(await harness.isConfigPanelOpen()).toBe(false);
    const header = await harness.getHeader();
    expect(await header.getTitleText()).toBe('Mock Test Agent');
  });

  it('opens config panel as non-dialog when no stored URL is configured', async () => {
    mockAgentUrlSignal.set('');
    const newFixture = TestBed.createComponent(A2aChatView);
    try {
      newFixture.detectChanges();
      const newHarness = await TestbedHarnessEnvironment.harnessForFixture(
        newFixture,
        A2aChatViewHarness,
      );

      expect(await newHarness.isConfigPanelOpen()).toBe(true);
      expect(await newHarness.isConfigDialogOpen()).toBe(false);
      const panel = await newHarness.getConfigPanel();
      expect(panel).not.toBeNull();
      expect(await panel!.hasCancelButton()).toBe(false);
    } finally {
      newFixture.destroy();
    }
  });

  it('allows dismissing config dialog after clearing address and shows disconnected state', async () => {
    const header = await harness.getHeader();
    await header.clickSettings();

    const dialog = await harness.getConfigDialog();
    const panel = await harness.getConfigPanel();
    expect(dialog).not.toBeNull();
    expect(panel).not.toBeNull();

    await panel!.clickClear();
    expect(await panel!.hasCancelButton()).toBe(true);

    await dialog!.close();

    expect(await harness.isConfigDialogOpen()).toBe(false);
    const history = await harness.getHistory();
    expect(await history.getShowcaseTitleText()).toBe('No A2A agent connected');
    expect(await history.getCapabilityCount()).toBe(0);

    const inputArea = await harness.getInputArea();
    expect(await inputArea.isDisabled()).toBe(true);
  });

  it('reopens config dialog from header after dismissing without a connected agent', async () => {
    const header = await harness.getHeader();
    await header.clickSettings();

    const dialog = await harness.getConfigDialog();
    const panel = await harness.getConfigPanel();
    expect(dialog).not.toBeNull();
    expect(panel).not.toBeNull();
    await panel!.clickClear();
    await dialog!.close();
    expect(await harness.isConfigDialogOpen()).toBe(false);

    await header.clickSettings();

    expect(await harness.isConfigDialogOpen()).toBe(true);
  });

  it('dismisses failed initial auto-connect dialog via Escape and shows disconnected state', async () => {
    mockA2aTransport.getAgentCard = vi.fn().mockRejectedValue(new Error('Agent unreachable'));
    const failedFixture = TestBed.createComponent(A2aChatView);
    try {
      failedFixture.detectChanges();
      const failedHarness = await TestbedHarnessEnvironment.harnessForFixture(
        failedFixture,
        A2aChatViewHarness,
      );

      expect(await failedHarness.isConfigDialogOpen()).toBe(true);
      const panel = await failedHarness.getConfigPanel();
      const dialog = await failedHarness.getConfigDialog();
      expect(panel).not.toBeNull();
      expect(dialog).not.toBeNull();
      expect(await panel!.getErrorMessage()).toContain('Agent unreachable');
      expect(await panel!.hasCancelButton()).toBe(true);

      await dialog!.close();

      expect(await failedHarness.isConfigDialogOpen()).toBe(false);
      const history = await failedHarness.getHistory();
      expect(await history.getShowcaseTitleText()).toBe('No A2A agent connected');
      expect(await history.getCapabilityCount()).toBe(0);
      const inputArea = await failedHarness.getInputArea();
      expect(await inputArea.isDisabled()).toBe(true);
    } finally {
      failedFixture.destroy();
    }
  });

  it('dismisses failed initial auto-connect dialog via Cancel button', async () => {
    mockA2aTransport.getAgentCard = vi.fn().mockRejectedValue(new Error('Agent unreachable'));
    const failedFixture = TestBed.createComponent(A2aChatView);
    try {
      failedFixture.detectChanges();
      const failedHarness = await TestbedHarnessEnvironment.harnessForFixture(
        failedFixture,
        A2aChatViewHarness,
      );

      const panel = await failedHarness.getConfigPanel();
      expect(panel).not.toBeNull();

      await panel!.clickCancel();

      expect(await failedHarness.isConfigDialogOpen()).toBe(false);
      const history = await failedHarness.getHistory();
      expect(await history.getShowcaseTitleText()).toBe('No A2A agent connected');
      const inputArea = await failedHarness.getInputArea();
      expect(await inputArea.isDisabled()).toBe(true);
    } finally {
      failedFixture.destroy();
    }
  });

  it('clears connection error banner when clearing address in config dialog', async () => {
    mockA2aTransport.getAgentCard = vi.fn().mockRejectedValue(new Error('Agent unreachable'));
    const failedFixture = TestBed.createComponent(A2aChatView);
    try {
      failedFixture.detectChanges();
      const failedHarness = await TestbedHarnessEnvironment.harnessForFixture(
        failedFixture,
        A2aChatViewHarness,
      );

      const panel = await failedHarness.getConfigPanel();
      expect(panel).not.toBeNull();
      expect(await panel!.getErrorMessage()).toContain('Agent unreachable');

      await panel!.clickClear();

      expect(await panel!.getErrorMessage()).toBeNull();
    } finally {
      failedFixture.destroy();
    }
  });

  it('does not open config dialog if connection fails after destroy', async () => {
    let rejectConnect!: (reason?: unknown) => void;
    mockA2aTransport.getAgentCard = vi.fn().mockReturnValue(
      new Promise((_, reject) => {
        rejectConnect = reject;
      }),
    );

    const connectPromise = fixture.componentInstance.connectToAgent('http://localhost:9999');
    expect(mockA2aTransport.getAgentCard).toHaveBeenCalledWith('http://localhost:9999');
    fixture.destroy();

    rejectConnect(new Error('Agent unreachable'));
    await connectPromise;

    expect(TestBed.inject(MatDialog).openDialogs).toHaveLength(0);
  });

  it('does not persist agent URL if connection resolves after destroy', async () => {
    let resolveConnect!: (value: unknown) => void;
    mockA2aTransport.getAgentCard = vi.fn().mockReturnValue(
      new Promise(resolve => {
        resolveConnect = resolve;
      }),
    );
    vi.mocked(mockConfigProvider.setA2aAgentUrl!).mockClear();

    const connectPromise = fixture.componentInstance.connectToAgent('http://localhost:9999');
    expect(mockA2aTransport.getAgentCard).toHaveBeenCalledWith('http://localhost:9999');
    fixture.destroy();

    resolveConnect({name: 'Late Agent'});
    await connectPromise;

    expect(mockConfigProvider.setA2aAgentUrl).not.toHaveBeenCalled();
  });

  it('dismisses config dialog on close when agent is connected', async () => {
    const header = await harness.getHeader();
    await header.clickSettings();
    expect(await harness.isConfigDialogOpen()).toBe(true);

    const dialog = await harness.getConfigDialog();
    await dialog?.close();

    expect(await harness.isConfigDialogOpen()).toBe(false);
  });

  it('does not dismiss config dialog on close when isConnecting is true', async () => {
    let resolveConnect!: (value: unknown) => void;
    mockA2aTransport.getAgentCard = vi.fn().mockReturnValue(
      new Promise(resolve => {
        resolveConnect = resolve;
      }),
    );

    const header = await harness.getHeader();
    await header.clickSettings();
    const panel = await harness.getConfigPanel();
    await panel?.clickSave();
    expect(fixture.componentInstance['isConnecting']()).toBe(true);

    const dialog = await harness.getConfigDialog();
    await dialog?.close();

    expect(await harness.isConfigDialogOpen()).toBe(true);

    resolveConnect({name: 'Mock Test Agent'});
    await fixture.whenStable();
  });

  it('handles user message streaming turn', async () => {
    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('Hello agent');
    await inputArea.sendEnter();

    expect(mockA2aTransport.sendMessageStream).toHaveBeenCalled();
    const history = await harness.getHistory();
    expect(await history.getMessageCount()).toBe(2);
  });

  it('toggles message inspector side drawer', async () => {
    expect(await harness.isMessageInspectorOpen()).toBe(false);

    const header = await harness.getHeader();
    await header.clickMessageInspector();
    expect(await harness.isMessageInspectorOpen()).toBe(true);

    await header.clickMessageInspector();
    expect(await harness.isMessageInspectorOpen()).toBe(false);
  });

  it('handles streaming errors gracefully', async () => {
    mockA2aTransport.sendMessageStream = vi.fn().mockImplementation(async function* () {
      throw new Error('Stream failed');
    });

    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('Trigger error');
    await inputArea.sendEnter();

    const history = await harness.getHistory();
    expect(await history.getMessageCount()).toBe(2);
    expect(fixture.componentInstance['messages']()[1].sender).toBe('error');
  });

  it('manages canvas lifecycle', async () => {
    expect(await harness.hasSideCanvas()).toBe(false);

    fixture.componentInstance['openCanvasSurface']([
      {version: 'v0.9', createSurface: {surfaceId: 's1', catalogId: 'c1'}},
    ]);
    fixture.detectChanges();

    expect(await harness.hasSideCanvas()).toBe(true);

    fixture.componentInstance['closeCanvasSurface']();
    fixture.detectChanges();

    expect(await harness.hasSideCanvas()).toBe(false);
  });

  it('renders the side canvas frame at panel height rather than content height', async () => {
    expect(await harness.getSideCanvasFrame()).toBeNull();

    fixture.componentInstance['openCanvasSurface']([
      {version: 'v0.9', createSurface: {surfaceId: 's1', catalogId: 'c1'}},
    ]);
    fixture.detectChanges();

    // The side canvas is a fixed viewport whose content scrolls, so its frame
    // fills the panel instead of following the guest's SURFACE_RESIZE reports.
    const frame = await harness.getSideCanvasFrame();
    expect(frame).not.toBeNull();
    expect(await frame!.getSizing()).toBe('fill');
    expect(await frame!.getAppliedHeightPx()).toBeNull();
  });

  it('resets session and clears messages', async () => {
    fixture.componentInstance['messages'].set([
      {id: '1', sender: 'user', text: 'hi', timestamp: Date.now()},
    ]);
    fixture.detectChanges();

    const header = await harness.getHeader();
    await header.clickReset();

    expect(fixture.componentInstance['messages']().length).toBe(0);
  });

  it('handles sample prompt click and sends message', () => {
    const sendSpy = vi.spyOn(
      fixture.componentInstance as unknown as {sendUserMessage: (msg: unknown) => void},
      'sendUserMessage',
    );
    fixture.componentInstance['submitSamplePrompt']('Try sample query');
    expect(sendSpy).toHaveBeenCalledWith({text: 'Try sample query', images: []});
  });

  it('saves config and clears config properly', async () => {
    fixture.componentInstance['saveAgentConfiguration']({
      endpoint: 'http://localhost:9999',
      tenantId: 't-new',
      backendMode: A2aBackendMode.HTTP_JSONRPC,
    });
    await fixture.whenStable();
    expect(mockConfigProvider.setA2aAgentUrl).toHaveBeenCalledWith('http://localhost:9999');
    expect(mockConfigProvider.setA2aTenantId).toHaveBeenCalledWith('t-new');
    expect(mockConfigProvider.setA2aBackendMode).toHaveBeenCalledWith(A2aBackendMode.HTTP_JSONRPC);

    fixture.componentInstance['clearAgentConfiguration']();
    expect(mockConfigProvider.flushConfig).not.toHaveBeenCalled();
    expect(mockConfigProvider.setA2aAgentUrl).toHaveBeenCalledWith('');
    expect(mockConfigProvider.setA2aTenantId).toHaveBeenCalledWith('');
    expect(fixture.componentInstance['agentCard']()).toBeNull();
  });

  it('clears inspector events and opens settings', async () => {
    fixture.componentInstance['clearInspectorEvents']();
    expect(fixture.componentInstance['inspectorEvents']()).toEqual([]);

    fixture.componentInstance['openConfigPanel']();
    expect(await harness.isConfigDialogOpen()).toBe(true);

    fixture.componentInstance['cancelActiveGeneration']();
    expect(fixture.componentInstance['isStreaming']()).toBe(false);
  });

  it('sends message with attached images and updates user message model', () => {
    fixture.componentInstance['sendUserMessage']({
      text: 'Analyze screenshot',
      images: [
        {
          name: 'screen.png',
          mimeType: 'image/png',
          data: 'base64imagedata',
          previewUrl: 'data:image/png;base64,base64imagedata',
        },
      ],
    });

    expect(mockA2aTransport.sendMessageStream).toHaveBeenCalled();
    const sentMsg = vi.mocked(mockA2aTransport.sendMessageStream!).mock.calls[0][1];
    expect(sentMsg.parts?.[1].kind).toBe('file');
    expect(sentMsg.parts?.[1].raw).toBe('base64imagedata');
    expect(sentMsg.parts?.[1].mediaType).toBe('image/png');
    expect(sentMsg.parts?.[1].file).toEqual({
      bytes: 'base64imagedata',
      mimeType: 'image/png',
      name: 'screen.png',
    });

    const messages = fixture.componentInstance['messages']();
    expect(messages.length).toBe(2);
    expect(messages[0].images?.length).toBe(1);
    expect(messages[0].images?.[0].name).toBe('screen.png');
  });

  it('safely handles undefined or empty text when sending image-only messages or empty submissions', () => {
    const initialCount = fixture.componentInstance['messages']().length;
    // Empty submission should be a no-op
    fixture.componentInstance['sendUserMessage']({text: '   ', images: []});
    expect(fixture.componentInstance['messages']().length).toBe(initialCount);

    // Submission with undefined text but valid image
    fixture.componentInstance['sendUserMessage']({
      text: undefined as unknown as string,
      images: [
        {
          name: 'only-image.png',
          mimeType: 'image/png',
          data: 'base64data',
          previewUrl: 'data:image/png;base64,base64data',
        },
      ],
    });
    expect(fixture.componentInstance['messages']().length).toBe(initialCount + 2);
  });

  it('parses incoming A2UI payload into agent response message', async () => {
    mockA2aTransport.sendMessageStream = vi.fn().mockImplementation(async function* () {
      yield {
        taskId: 't-a2ui',
        contextId: 'c-a2ui',
        message: {
          role: 'agent',
          parts: [
            {text: 'Here is your UI:'},
            {
              data: {
                mimeType: 'application/json+a2ui',
                data: JSON.stringify([
                  {
                    version: 'v0.9',
                    createSurface: {surfaceId: 's1', catalogId: 'c1', component: 'Canvas'},
                  },
                ]),
              },
            },
          ],
        },
        final: true,
      };
    });

    fixture.componentInstance['sendUserMessage']({text: 'Show UI', images: []});
    await fixture.whenStable();

    const messages = fixture.componentInstance['messages']();
    const agentMsg = messages[1];
    expect(agentMsg.a2uiPayload?.length).toBe(1);
    expect(agentMsg.hasCanvas).toBe(true);
  });

  it('sets hasCanvas to false for standard inline component surfaces', async () => {
    mockA2aTransport.sendMessageStream = vi.fn().mockImplementation(async function* () {
      yield {
        taskId: 't-inline',
        contextId: 'c-inline',
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                mimeType: 'application/json+a2ui',
                data: JSON.stringify([
                  {
                    version: 'v0.9',
                    updateComponents: {
                      surfaceId: 's1',
                      components: [{id: 'c1', component: 'Card'}],
                    },
                  },
                ]),
              },
            },
          ],
        },
        final: true,
      };
    });

    fixture.componentInstance['sendUserMessage']({text: 'Show inline card', images: []});
    await fixture.whenStable();

    const messages = fixture.componentInstance['messages']();
    const agentMsg = messages[1];
    expect(agentMsg.a2uiPayload?.length).toBe(1);
    expect(agentMsg.hasCanvas).toBe(false);
  });

  it('keeps an inline surface above the text when the agent sent it first', async () => {
    const header = {
      data: {
        mimeType: 'application/json+a2ui',
        data: JSON.stringify([
          {
            version: 'v0.9',
            updateComponents: {
              surfaceId: 'persona-header',
              components: [{id: 'root', component: 'Row'}],
            },
          },
        ]),
      },
    };
    mockA2aTransport.sendMessageStream = vi.fn().mockImplementation(async function* () {
      yield {
        taskId: 't-order',
        contextId: 'c-order',
        message: {role: 'agent', parts: [header, {text: 'I manage marketing strategy.'}]},
      };
      // Later streamed prose must not demote a header that already rendered above it.
      yield {
        taskId: 't-order',
        contextId: 'c-order',
        message: {role: 'agent', parts: [{text: ' What should I look at today?'}]},
        final: true,
      };
    });

    fixture.componentInstance['sendUserMessage']({text: 'Introduce yourself', images: []});
    await fixture.whenStable();

    const agentMsg = fixture.componentInstance['messages']()[1];
    expect(agentMsg.inlineA2uiPayload?.length).toBe(1);
    expect(agentMsg.inlineSurfaceLeadsText).toBe(true);
  });

  it('keeps an inline surface below the text when the agent sent the text first', async () => {
    mockA2aTransport.sendMessageStream = vi.fn().mockImplementation(async function* () {
      yield {
        taskId: 't-order-2',
        contextId: 'c-order-2',
        message: {
          role: 'agent',
          parts: [
            {text: 'Here is the form:'},
            {
              data: {
                mimeType: 'application/json+a2ui',
                data: JSON.stringify([
                  {
                    version: 'v0.9',
                    updateComponents: {
                      surfaceId: 'form',
                      components: [{id: 'root', component: 'Card'}],
                    },
                  },
                ]),
              },
            },
          ],
        },
        final: true,
      };
    });

    fixture.componentInstance['sendUserMessage']({text: 'Show the form', images: []});
    await fixture.whenStable();

    const agentMsg = fixture.componentInstance['messages']()[1];
    expect(agentMsg.inlineA2uiPayload?.length).toBe(1);
    expect(agentMsg.inlineSurfaceLeadsText).toBe(false);
  });

  it('correctly partitions and renders mixed surface with List (9 non-Canvas cards) and 1 Canvas form', async () => {
    const mixedPayload = [
      {
        version: 'v0.9',
        createSurface: {surfaceId: 'surface-1', catalogId: 'cat-1'},
      },
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 'surface-1',
          components: [
            {
              id: 'root-list',
              component: {
                List: {
                  children: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'canvas-item'],
                },
              },
            },
            {id: 'c1', component: {Card: {title: 'Item 1'}}},
            {id: 'c2', component: {Card: {title: 'Item 2'}}},
            {id: 'c3', component: {Card: {title: 'Item 3'}}},
            {id: 'c4', component: {Card: {title: 'Item 4'}}},
            {id: 'c5', component: {Card: {title: 'Item 5'}}},
            {id: 'c6', component: {Card: {title: 'Item 6'}}},
            {id: 'c7', component: {Card: {title: 'Item 7'}}},
            {id: 'c8', component: {Card: {title: 'Item 8'}}},
            {id: 'c9', component: {Card: {title: 'Item 9'}}},
            {
              id: 'canvas-item',
              component: {
                Canvas: {
                  children: ['form-root'],
                  cardTitle: 'Reservation Form',
                  cardDescription: 'Complete your booking',
                  cardIcon: 'assignment',
                  autoOpen: false,
                },
              },
            },
            {
              id: 'form-root',
              component: {Form: {children: ['input-1']}},
            },
            {id: 'input-1', component: {TextField: {label: 'Passenger Name'}}},
          ],
        },
      },
    ];

    mockA2aTransport.sendMessageStream = vi.fn().mockImplementation(async function* () {
      yield {
        taskId: 't-mixed',
        contextId: 'c-mixed',
        message: {
          role: 'agent',
          parts: [
            {text: 'Here are the available items and your reservation form:'},
            {
              data: {
                mimeType: 'application/json+a2ui',
                data: JSON.stringify(mixedPayload),
              },
            },
          ],
        },
        final: true,
      };
    });

    fixture.componentInstance['sendUserMessage']({text: 'Book a trip', images: []});
    await fixture.whenStable();

    const messages = fixture.componentInstance['messages']();
    const agentMsg = messages[1];

    expect(agentMsg.hasCanvas).toBe(true);
    expect(agentMsg.canvasArtifacts?.length).toBe(1);
    expect(agentMsg.canvasArtifacts?.[0].cardTitle).toBe('Reservation Form');
    expect(agentMsg.canvasArtifacts?.[0].cardDescription).toBe('Complete your booking');
    expect(agentMsg.canvasArtifacts?.[0].cardIcon).toBe('assignment');
    expect(agentMsg.canvasArtifacts?.[0].autoOpen).toBe(false);

    // Inline payload has List + 9 cards
    expect(agentMsg.inlineA2uiPayload).toBeDefined();
    const inlineComps =
      (agentMsg.inlineA2uiPayload?.[1]?.updateComponents?.components as Array<
        Record<string, unknown>
      >) || [];
    expect(inlineComps.length).toBe(10);
    expect(inlineComps.some(c => c['id'] === 'canvas-item')).toBe(false);

    // Canvas payload has Form + TextField
    const canvasPayload = agentMsg.canvasArtifacts?.[0].payload;
    expect(canvasPayload).toBeDefined();
    const canvasComps =
      (canvasPayload?.[1]?.updateComponents?.components as Array<Record<string, unknown>>) || [];
    expect(canvasComps.length).toBe(2);
    expect(canvasComps.map(c => c['id'])).toEqual(['root', 'input-1']);

    // Opening canvas sets activeCanvasPayload to canvasPayload
    fixture.componentInstance['openCanvasSurface'](canvasPayload!);
    expect(fixture.componentInstance['isCanvasOpen']()).toBe(true);
    expect(fixture.componentInstance['activeCanvasPayload']()).toEqual(canvasPayload);
  });

  it('resizes inspector drawer using keyboard arrow keys', () => {
    fixture.componentInstance['inspectorWidth'].set(380);

    fixture.componentInstance['handleInspectorResizeKey'](
      new KeyboardEvent('keydown', {key: 'ArrowLeft'}),
    );
    expect(fixture.componentInstance['inspectorWidth']()).toBe(404);

    fixture.componentInstance['handleInspectorResizeKey'](
      new KeyboardEvent('keydown', {key: 'ArrowRight'}),
    );
    expect(fixture.componentInstance['inspectorWidth']()).toBe(380);
  });

  it('resizes inspector drawer on pointer drag and captures pointer', () => {
    fixture.componentInstance['inspectorWidth'].set(380);
    fixture.componentInstance['isMessageInspectorOpen'].set(true);
    fixture.detectChanges();

    const handle: HTMLElement = fixture.nativeElement.querySelector('.inspector-resize-handle');
    const setPointerCaptureSpy = vi.fn();
    const hasPointerCaptureSpy = vi.fn().mockReturnValue(true);
    const releasePointerCaptureSpy = vi.fn();
    Object.assign(handle, {
      setPointerCapture: setPointerCaptureSpy,
      hasPointerCapture: hasPointerCaptureSpy,
      releasePointerCapture: releasePointerCaptureSpy,
    });

    // Non-primary or right-click pointerdown should be ignored
    handle.dispatchEvent(
      new PointerEvent('pointerdown', {clientX: 800, pointerId: 1, button: 2, isPrimary: true}),
    );
    expect(fixture.componentInstance['isResizingInspector']()).toBe(false);

    const pointerDownEvent = new PointerEvent('pointerdown', {
      clientX: 800,
      pointerId: 1,
      button: 0,
      isPrimary: true,
    });
    handle.dispatchEvent(pointerDownEvent);

    expect(fixture.componentInstance['isResizingInspector']()).toBe(true);
    expect(setPointerCaptureSpy).toHaveBeenCalledWith(1);

    const pointerMoveEvent = new PointerEvent('pointermove', {
      clientX: 750,
      pointerId: 1,
      isPrimary: true,
    });
    window.dispatchEvent(pointerMoveEvent);

    expect(fixture.componentInstance['inspectorWidth']()).toBe(430);

    const pointerUpEvent = new PointerEvent('pointerup', {pointerId: 1, isPrimary: true});
    window.dispatchEvent(pointerUpEvent);

    expect(fixture.componentInstance['isResizingInspector']()).toBe(false);
    expect(hasPointerCaptureSpy).toHaveBeenCalledWith(1);
    expect(releasePointerCaptureSpy).toHaveBeenCalledWith(1);
  });

  it('starts inspector keyboard resize from rendered column width', async () => {
    const header = await harness.getHeader();
    await header.clickMessageInspector();
    const inspectorColumn: HTMLElement = fixture.nativeElement.querySelector('.inspector-column');
    const handle: HTMLElement = fixture.nativeElement.querySelector('.inspector-resize-handle');
    Object.defineProperty(inspectorColumn, 'clientWidth', {value: 420, configurable: true});

    handle.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight'}));
    fixture.detectChanges();

    expect(inspectorColumn.style.width).toBe('396px');
  });

  it('starts inspector pointer resize from rendered column width', async () => {
    const header = await harness.getHeader();
    await header.clickMessageInspector();
    const inspectorColumn: HTMLElement = fixture.nativeElement.querySelector('.inspector-column');
    const handle: HTMLElement = fixture.nativeElement.querySelector('.inspector-resize-handle');
    Object.defineProperty(inspectorColumn, 'clientWidth', {value: 420, configurable: true});

    handle.dispatchEvent(
      new PointerEvent('pointerdown', {clientX: 500, pointerId: 1, button: 0, isPrimary: true}),
    );
    window.dispatchEvent(
      new PointerEvent('pointermove', {clientX: 550, pointerId: 1, isPrimary: true}),
    );
    window.dispatchEvent(new PointerEvent('pointerup', {pointerId: 1, isPrimary: true}));
    fixture.detectChanges();

    expect(inspectorColumn.style.width).toBe('370px');
  });

  it('aborts active generation when cancelActiveGeneration is called', () => {
    fixture.componentInstance['sendUserMessage']({text: 'Long prompt', images: []});
    expect(fixture.componentInstance['isStreaming']()).toBe(true);

    fixture.componentInstance['cancelActiveGeneration']();
    expect(fixture.componentInstance['isStreaming']()).toBe(false);
  });

  it('handles agent connection failure and sets connection error', async () => {
    mockA2aTransport.getAgentCard = vi.fn().mockRejectedValue(new Error('Connection refused'));
    fixture.componentInstance['openConfigPanel']();

    await fixture.componentInstance['connectToAgent']('http://localhost:9999');

    expect(fixture.componentInstance['connectionError']()).toBe('Connection refused');
    expect(await harness.isConfigDialogOpen()).toBe(true);
  });

  it('handles non-Error rejection in agent connection', async () => {
    mockA2aTransport.getAgentCard = vi.fn().mockRejectedValue('String error');

    await fixture.componentInstance['connectToAgent']('http://localhost:9999');

    expect(fixture.componentInstance['connectionError']()).toBe(
      'Failed to connect to agent endpoint.',
    );
  });

  it('does not persist agent URL if agent connection fails while applying initial config', async () => {
    vi.clearAllMocks();
    mockA2aTransport.getAgentCard = vi.fn().mockRejectedValue(new Error('Connection failed'));

    await fixture.componentInstance['connectToAgent'](
      'http://localhost:9999',
      'test-tenant',
      A2aBackendMode.HTTP_JSONRPC,
    );

    expect(mockConfigProvider.setA2aBackendMode).toHaveBeenCalledWith(A2aBackendMode.HTTP_JSONRPC);
    expect(mockConfigProvider.setA2aTenantId).toHaveBeenCalledWith('test-tenant');
    expect(mockConfigProvider.setA2aAgentUrl).not.toHaveBeenCalled();
  });

  it('persists backendMode and configuration when agent connection succeeds', async () => {
    vi.clearAllMocks();
    mockA2aTransport.getAgentCard = vi.fn().mockResolvedValue({name: 'Test Agent'});

    await fixture.componentInstance['connectToAgent'](
      'http://localhost:9999',
      'test-tenant',
      A2aBackendMode.HTTP_JSONRPC,
    );

    expect(mockConfigProvider.setA2aAgentUrl).toHaveBeenCalledWith('http://localhost:9999');
    expect(mockConfigProvider.setA2aTenantId).toHaveBeenCalledWith('test-tenant');
    expect(mockConfigProvider.setA2aBackendMode).toHaveBeenCalledWith(A2aBackendMode.HTTP_JSONRPC);
  });

  it('displays fallback message when agent response generates no content', async () => {
    mockA2aTransport.sendMessageStream = vi.fn().mockImplementation(async function* () {
      yield {
        taskId: 't-empty',
        contextId: 'c-empty',
        message: {
          role: 'agent',
          parts: [],
        },
        final: true,
      };
    });

    fixture.componentInstance['sendUserMessage']({text: 'Empty result', images: []});
    await fixture.whenStable();

    const messages = fixture.componentInstance['messages']();
    expect(messages[1].text).toContain('Agent finished without generating content');
  });

  it('streams thought chunks into thinking state and updates active canvas payload when open', async () => {
    fixture.componentInstance['openCanvasSurface']([]);
    expect(fixture.componentInstance['isCanvasOpen']()).toBe(true);

    mockA2aTransport.sendMessageStream = vi.fn().mockImplementation(async function* () {
      yield {
        taskId: 't-thought',
        contextId: 'c-thought',
        message: {
          role: 'agent',
          parts: [
            {thought: 'Reasoning step 1... '},
            {
              data: {
                mimeType: 'application/json+a2ui',
                data: JSON.stringify([
                  {
                    version: 'v0.9',
                    createSurface: {
                      surfaceId: 'surf-live',
                      catalogId: 'cat-live',
                      component: 'Canvas',
                    },
                  },
                ]),
              },
            },
          ],
        },
        final: true,
      };
    });

    fixture.componentInstance['sendUserMessage']({text: 'Deep thinking query', images: []});
    await fixture.whenStable();

    const messages = fixture.componentInstance['messages']();
    expect(messages[1].thinking).toContain('Reasoning step 1...');
    expect(fixture.componentInstance['activeCanvasPayload']()?.length).toBe(1);
  });

  it('handles non-Error exception in sendMessageStream', async () => {
    mockA2aTransport.sendMessageStream = vi.fn().mockImplementation(async function* () {
      throw 'Raw string failure';
    });

    fixture.componentInstance['sendUserMessage']({text: 'Fail', images: []});
    await fixture.whenStable();

    const messages = fixture.componentInstance['messages']();
    expect(messages[1].sender).toBe('error');
    expect(messages[1].text).toContain('Unknown communication error');
  });

  it('sets error message when agent URL is empty / unconfigured during message sending', async () => {
    mockAgentUrlSignal.set('');
    fixture.componentInstance['sendUserMessage']({text: 'Send with no URL', images: []});
    await fixture.whenStable();

    const messages = fixture.componentInstance['messages']();
    expect(messages.length).toBe(2);
    expect(messages[1].sender).toBe('error');
    expect(messages[1].text).toBe('Error: Agent URL is not configured.');
    expect(fixture.componentInstance['isStreaming']()).toBe(false);
    expect(mockA2aTransport.sendMessageStream).not.toHaveBeenCalled();
  });

  it('triggers user action message and sends action to agent when SEND_TO_SERVER arrives from hostCommunication', async () => {
    const actionPayload = {
      name: 'select_demo',
      context: {demoId: 'material_gallery'},
    };

    mockMessageStream$.next({
      type: PreviewBridgeMessageType.SEND_TO_SERVER,
      payload: {
        version: 'v0.9',
        action: actionPayload,
      },
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
    });

    await fixture.whenStable();

    const messages = fixture.componentInstance['messages']();
    expect(messages.length).toBe(2);

    // User turn
    const userMsg = messages[0];
    expect(userMsg.sender).toBe('user');
    expect(userMsg.text).toBe('User action triggered.');

    // Transport call verification
    expect(mockA2aTransport.sendMessageStream).toHaveBeenCalledWith(
      'http://localhost:8000',
      expect.objectContaining({
        role: 'user',
        parts: expect.arrayContaining([
          {text: 'User action triggered.'},
          expect.objectContaining({
            // The v0.9 schema permits exactly `version` and `action`.
            data: {
              version: 'v0.9',
              action: actionPayload,
            },
            metadata: {
              mimeType: 'application/a2ui+json',
              type: 'a2ui_action',
            },
          }),
        ]),
      }),
      expect.any(Object),
    );

    // Agent response streamed in
    const agentMsg = messages[1];
    expect(agentMsg.sender).toBe('agent');
    expect(agentMsg.text).toBe('Hello from mock streaming!');
  });

  it('shows context.prompt as the user turn when the action supplies one', async () => {
    mockMessageStream$.next({
      type: PreviewBridgeMessageType.SEND_TO_SERVER,
      payload: {
        version: 'v0.9',
        action: {
          name: 'select_demo',
          context: {prompt: '  Select Material Demo  ', demoId: 'material_gallery'},
        },
      },
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
    });

    await fixture.whenStable();

    const messages = fixture.componentInstance['messages']();
    const userMsg = messages[messages.length - 2];
    expect(userMsg.sender).toBe('user');
    expect(userMsg.text).toBe('Select Material Demo');

    expect(mockA2aTransport.sendMessageStream).toHaveBeenCalledWith(
      'http://localhost:8000',
      expect.objectContaining({
        role: 'user',
        parts: expect.arrayContaining([{text: 'Select Material Demo'}]),
      }),
      expect.any(Object),
    );
  });

  it('reads context.prompt from an action nested under event', async () => {
    mockMessageStream$.next({
      type: PreviewBridgeMessageType.SEND_TO_SERVER,
      payload: {
        version: 'v0.9',
        action: {event: {name: 'submit', context: {prompt: 'Review my contract'}}},
      },
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
    });

    await fixture.whenStable();

    const messages = fixture.componentInstance['messages']();
    expect(messages[messages.length - 2].text).toBe('Review my contract');
  });

  it('falls back to generic action text for blank or non-string prompts', async () => {
    for (const context of [{prompt: '   '}, {prompt: 42}, {}]) {
      mockMessageStream$.next({
        type: PreviewBridgeMessageType.SEND_TO_SERVER,
        payload: {version: 'v0.9', action: {name: 'submit', context}},
        origin: 'http://localhost:3000',
        timestamp: Date.now(),
      });

      await fixture.whenStable();

      const messages = fixture.componentInstance['messages']();
      expect(messages[messages.length - 2].text).toBe('User action triggered.');
    }
  });

  it('falls back to generic action text when the action is not an object', async () => {
    fixture.componentInstance['handleSendToServerAction']('not an action object');

    await fixture.whenStable();

    const messages = fixture.componentInstance['messages']();
    expect(messages[messages.length - 2].text).toBe('User action triggered.');
  });

  it('handles falsy actions like boolean false or number 0 in handleSendToServerAction without dropping them', async () => {
    // null or undefined should be ignored
    const initialCount = fixture.componentInstance['messages']().length;
    fixture.componentInstance['handleSendToServerAction'](null);
    fixture.componentInstance['handleSendToServerAction'](undefined);
    expect(fixture.componentInstance['messages']().length).toBe(initialCount);

    // false should be dispatched
    fixture.componentInstance['handleSendToServerAction'](false);
    await fixture.whenStable();

    expect(mockA2aTransport.sendMessageStream).toHaveBeenCalledWith(
      'http://localhost:8000',
      expect.objectContaining({
        parts: expect.arrayContaining([
          expect.objectContaining({
            data: expect.objectContaining({action: false}),
          }),
        ]),
      }),
      expect.any(Object),
    );
  });

  it('cleans up resize event listeners on window pointerup or component destroy', () => {
    const abortSpy = vi.spyOn(AbortController.prototype, 'abort');
    const addEventListenerSpy = vi.spyOn(window, 'addEventListener');

    const pointerdownEvent = new PointerEvent('pointerdown', {
      clientX: 400,
      pointerId: 1,
      button: 0,
      isPrimary: true,
    });
    fixture.componentInstance['startInspectorResize'](pointerdownEvent);

    expect(fixture.componentInstance['isResizingInspector']()).toBe(true);
    expect(addEventListenerSpy).toHaveBeenCalledWith(
      'pointermove',
      expect.any(Function),
      expect.any(Object),
    );
    expect(addEventListenerSpy).toHaveBeenCalledWith(
      'pointerup',
      expect.any(Function),
      expect.any(Object),
    );
    expect(addEventListenerSpy).toHaveBeenCalledWith(
      'pointercancel',
      expect.any(Function),
      expect.any(Object),
    );

    // Trigger pointerup on window
    const pointerupEvent = new PointerEvent('pointerup', {pointerId: 1, isPrimary: true});
    window.dispatchEvent(pointerupEvent);

    expect(fixture.componentInstance['isResizingInspector']()).toBe(false);
    expect(abortSpy).toHaveBeenCalled();
  });

  it('does not overwrite active canvas payload when a new turn contains an inline-only surface', async () => {
    const canvasPayload = [
      {
        version: 'v0.9',
        createSurface: {
          surfaceId: 'canvas-demo',
          catalogId: 'cat-1',
          component: 'Canvas',
        },
      },
    ];

    // 1. User opens Canvas with an artifact from chat
    fixture.componentInstance['openCanvasSurface'](canvasPayload);
    expect(fixture.componentInstance['isCanvasOpen']()).toBe(true);
    expect(fixture.componentInstance['activeCanvasPayload']()).toEqual(canvasPayload);

    // 2. Subsequent turn arrives with an inline-only surface (e.g. flight card with no Canvas component)
    const inlineOnlyPayload = [
      {
        version: 'v0.9',
        createSurface: {
          surfaceId: 'flight-card-surface',
          catalogId: 'cat-1',
        },
        updateComponents: {
          surfaceId: 'flight-card-surface',
          components: [{id: 'flight-card', component: {Card: {title: 'OS 87 · Vienna to NY'}}}],
        },
      },
    ];

    mockA2aTransport.sendMessageStream = vi.fn().mockImplementation(async function* () {
      yield {
        taskId: 't-inline-turn',
        contextId: 'c-inline-turn',
        message: {
          role: 'agent',
          parts: [
            {text: 'Here is the flight status card:'},
            {
              data: {
                mimeType: 'application/json+a2ui',
                data: JSON.stringify(inlineOnlyPayload),
              },
            },
          ],
        },
        final: true,
      };
    });

    fixture.componentInstance['sendUserMessage']({text: 'Show flight', images: []});
    await fixture.whenStable();

    const messages = fixture.componentInstance['messages']();
    const newAgentMsg = messages[1];
    expect(newAgentMsg.hasCanvas).toBe(false);
    expect(newAgentMsg.inlineA2uiPayload).toBeDefined();

    // Canvas remains open with the original canvas payload and was NOT overwritten by the flight card
    expect(fixture.componentInstance['isCanvasOpen']()).toBe(true);
    expect(fixture.componentInstance['activeCanvasPayload']()).toEqual(canvasPayload);
  });

  describe('canvas payload dispatch', () => {
    /** The side canvas's guest iframe, as the element the host posts to. */
    async function canvasIframe(): Promise<HTMLIFrameElement> {
      const frame = await harness.getSideCanvasFrame();
      expect(frame).not.toBeNull();
      const iframe = await frame!.getIframe();
      expect(iframe).not.toBeNull();
      return TestbedHarnessEnvironment.getNativeElement(iframe!) as HTMLIFrameElement;
    }

    const renderCalls = () => {
      const hostComm = TestBed.inject(HostCommunication);
      return vi.mocked(hostComm.sendRenderA2UI).mock.calls;
    };

    /** Delivers the canvas guest's RENDERER_READY, after which its frame sends. */
    function announce(iframe: HTMLIFrameElement): void {
      mockMessageStream$.next({
        type: PreviewBridgeMessageType.RENDERER_READY,
        payload: {},
        origin: 'http://localhost:3000',
        timestamp: Date.now(),
        sourceWindow: iframe.contentWindow,
      });
      fixture.detectChanges();
    }

    it('dispatches the canvas payload to the side-canvas iframe, not to an inline frame', async () => {
      const payload: RenderA2uiItem[] = [
        {version: 'v0.9', createSurface: {surfaceId: 's1', catalogId: 'c1'}},
      ];
      fixture.componentInstance['openCanvasSurface'](payload);
      fixture.detectChanges();

      const iframe = await canvasIframe();
      expect(iframe).toBeInstanceOf(HTMLIFrameElement);
      announce(iframe);
      expect(renderCalls()).toContainEqual([payload, iframe, expect.any(String)]);
    });

    it('never sends a canvas payload without a target', async () => {
      // An untargeted send goes to the default frame, which is whichever
      // RenderedFrame registered last; with an inline surface on screen that
      // is the inline frame, and the canvas content ends up drawn in the chat.
      const first: RenderA2uiItem[] = [
        {version: 'v0.9', createSurface: {surfaceId: 'canvas-1', catalogId: 'c1'}},
      ];
      const second: RenderA2uiItem[] = [
        {version: 'v0.9', createSurface: {surfaceId: 'canvas-2', catalogId: 'c1'}},
      ];
      fixture.componentInstance['openCanvasSurface'](first);
      fixture.detectChanges();
      const iframe = await canvasIframe();
      announce(iframe);
      // Replacing the active payload while the canvas is open takes the same
      // path a later turn does.
      fixture.componentInstance['openCanvasSurface'](second);
      fixture.detectChanges();

      const calls = renderCalls();
      expect(calls.map(call => call[0])).toEqual(expect.arrayContaining([first, second]));
      for (const call of calls) {
        expect(call[1]).toBe(iframe);
      }
    });
  });

  it('opens inspector and filters events to the inspected message', async () => {
    fixture.componentInstance['sendUserMessage']({text: 'First prompt', images: []});
    await fixture.whenStable();

    mockA2aTransport.sendMessageStream = vi.fn().mockImplementation(async function* () {
      throw new Error('Second turn failed');
    });
    fixture.componentInstance['sendUserMessage']({text: 'Second prompt', images: []});
    await fixture.whenStable();
    fixture.detectChanges();

    const messages = fixture.componentInstance['messages']();
    const firstAgentMessage = messages[1];
    const secondErrorMessage = messages[3];
    expect(firstAgentMessage.sender).toBe('agent');
    expect(secondErrorMessage.sender).toBe('error');
    expect(await harness.isMessageInspectorOpen()).toBe(false);

    // Inspecting a received agent message filters by its message id.
    fixture.componentInstance['inspectMessage'](firstAgentMessage.id);
    fixture.detectChanges();

    expect(await harness.isMessageInspectorOpen()).toBe(true);
    expect(fixture.componentInstance['inspectorSearchQuery']()).toBe(firstAgentMessage.id);

    const inspector = await harness.getMessageInspector();
    expect(inspector).not.toBeNull();
    expect(await inspector!.getPanelCount()).toBe(1);

    // Inspecting an error message filters by its message id.
    fixture.componentInstance['inspectMessage'](secondErrorMessage.id);
    fixture.detectChanges();

    expect(fixture.componentInstance['inspectorSearchQuery']()).toBe(secondErrorMessage.id);
    expect(await inspector!.getPanelCount()).toBe(1);

    // Closing the message inspector drawer closes the drawer.
    fixture.componentInstance['toggleMessageInspector']();
    expect(fixture.componentInstance['isMessageInspectorOpen']()).toBe(false);
  });

  it('re-partitions canvas surfaces and updates activeCanvasPayload when activeCatalog resolves with Canvas', async () => {
    const canvasSurfacePayload = [
      {
        version: 'v0.9',
        createSurface: {
          surfaceId: 'canvas-surface-1',
          catalogId: 'cat-1',
        },
      },
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 'canvas-surface-1',
          components: [
            {
              id: 'canvas-root',
              component: {
                Canvas: {
                  children: ['card-1', 'card-2'],
                  cardTitle: 'Experiment Brief',
                },
              },
            },
            {id: 'card-1', component: 'Card'},
            {id: 'card-2', component: 'Card'},
          ],
        },
      },
    ];

    mockA2aTransport.sendMessageStream = vi.fn().mockImplementation(async function* () {
      yield {
        taskId: 't-canvas',
        contextId: 'c-canvas',
        message: {
          role: 'agent',
          parts: [
            {text: 'Drafted brief:'},
            {
              data: {
                mimeType: 'application/json+a2ui',
                data: JSON.stringify(canvasSurfacePayload),
              },
            },
          ],
        },
        final: true,
      };
    });

    fixture.componentInstance['sendUserMessage']({text: 'Create brief', images: []});
    await fixture.whenStable();

    const initialComponents =
      (fixture.componentInstance['activeCanvasPayload']()?.[1]?.updateComponents
        ?.components as Array<Record<string, unknown>>) || [];
    expect(initialComponents[0]?.['component']).toBe('Column');

    mockActiveCatalogSignal.set({
      components: {
        Canvas: {},
        Card: {},
      },
    });
    fixture.detectChanges();
    await fixture.whenStable();

    const updatedComponents =
      (fixture.componentInstance['activeCanvasPayload']()?.[1]?.updateComponents
        ?.components as Array<Record<string, unknown>>) || [];
    expect(updatedComponents[0]?.['id']).toBe('root');
    expect(updatedComponents[0]?.['component']).toBe('Canvas');
    expect(updatedComponents[0]?.['children']).toEqual(['card-1', 'card-2']);
  });

  it('leaves partitioned payloads untouched when the catalog is re-resolved with the same Canvas support', async () => {
    // Every frame's handshake re-resolves the catalog as a new object. A new
    // object with the same answer must not hand the frames new payloads, or each
    // handshake would make every RenderedFrame re-render unchanged content.
    const surfacePayload = [
      {version: 'v0.9', createSurface: {surfaceId: 'canvas-surface-1', catalogId: 'cat-1'}},
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 'canvas-surface-1',
          components: [
            {id: 'root', component: 'Column', children: ['intro', 'canvas-root']},
            {id: 'intro', component: 'Text', text: 'Brief'},
            {
              id: 'canvas-root',
              component: {Canvas: {children: ['card-1', 'card-2'], cardTitle: 'Experiment Brief'}},
            },
            {id: 'card-1', component: 'Card'},
            {id: 'card-2', component: 'Card'},
          ],
        },
      },
    ];
    mockA2aTransport.sendMessageStream = vi.fn().mockImplementation(async function* () {
      yield {
        taskId: 't-canvas',
        contextId: 'c-canvas',
        message: {
          role: 'agent',
          parts: [
            {data: {mimeType: 'application/json+a2ui', data: JSON.stringify(surfacePayload)}},
          ],
        },
        final: true,
      };
    });
    fixture.componentInstance['sendUserMessage']({text: 'Create brief', images: []});
    await fixture.whenStable();

    mockActiveCatalogSignal.set({components: {Canvas: {}, Card: {}, Column: {}, Text: {}}});
    fixture.detectChanges();
    await fixture.whenStable();
    const agentMessage = () =>
      fixture.componentInstance['messages']().find(m => m.sender === 'agent');
    const inlinePayload = agentMessage()?.inlineA2uiPayload;
    const canvasPayload = fixture.componentInstance['activeCanvasPayload']();
    expect(inlinePayload).toBeDefined();
    expect(canvasPayload).not.toBeNull();

    mockActiveCatalogSignal.set({components: {Canvas: {}, Card: {}, Column: {}, Text: {}}});
    fixture.detectChanges();
    await fixture.whenStable();
    expect(agentMessage()?.inlineA2uiPayload).toBe(inlinePayload);
    expect(fixture.componentInstance['activeCanvasPayload']()).toBe(canvasPayload);

    // A catalog that answers differently does re-partition.
    mockActiveCatalogSignal.set({components: {Card: {}, Column: {}, Text: {}}});
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.componentInstance['activeCanvasPayload']()).not.toBe(canvasPayload);
    const components =
      (fixture.componentInstance['activeCanvasPayload']()?.[1]?.updateComponents
        ?.components as Array<Record<string, unknown>>) || [];
    expect(components[0]?.['component']).toBe('Column');
  });

  it('updates open side panel when a later turn updates an existing surface without createSurface', async () => {
    const turn1CanvasSurface = [
      {version: 'v0.9', createSurface: {surfaceId: 'canvas-surface-1', catalogId: 'cat-1'}},
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 'canvas-surface-1',
          components: [
            {
              id: 'root',
              component: 'Canvas',
              cardTitle: 'Experiment Brief',
              cardDescription: 'Initial brief',
              children: ['card-1', 'card-2'],
            },
            {id: 'card-1', component: 'Card'},
            {id: 'card-2', component: 'Card'},
          ],
        },
      },
    ];

    const turn2InlineSurface = [
      {version: 'v0.9', createSurface: {surfaceId: 'inline-surface-1', catalogId: 'cat-1'}},
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 'inline-surface-1',
          components: [{id: 'root', component: 'Card'}],
        },
      },
    ];

    const turn3CanvasDelta = [
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 'canvas-surface-1',
          components: [
            {
              id: 'root',
              component: 'Canvas',
              cardDescription: 'Updated brief',
              children: ['card-1', 'card-3'],
            },
            {id: 'card-3', component: 'Card'},
          ],
        },
      },
      {
        version: 'v0.9',
        updateDataModel: {
          surfaceId: 'canvas-surface-1',
          value: {count: 1},
        },
      },
    ];

    let turn = 0;
    mockA2aTransport.sendMessageStream = vi.fn().mockImplementation(async function* () {
      turn++;
      const payload =
        turn === 1 ? turn1CanvasSurface : turn === 2 ? turn2InlineSurface : turn3CanvasDelta;
      yield {
        taskId: `t-${turn}`,
        contextId: 'c-canvas',
        message: {
          role: 'agent',
          parts: [
            {text: `Turn ${turn}`},
            {data: {mimeType: 'application/a2ui+json', data: payload}},
          ],
        },
        final: true,
      };
    });

    // Turn 1: creates and opens canvas-surface-1
    fixture.componentInstance['sendUserMessage']({text: 'Create brief', images: []});
    await fixture.whenStable();
    expect(fixture.componentInstance['isCanvasOpen']()).toBe(true);
    const turn1Active = fixture.componentInstance['activeCanvasPayload']();
    expect(turn1Active?.[0]?.createSurface?.surfaceId).toBe('canvas-surface-1');

    // Turn 2: unrelated inline surface; side panel stays open on canvas-surface-1
    fixture.componentInstance['sendUserMessage']({text: 'Show status', images: []});
    await fixture.whenStable();
    expect(fixture.componentInstance['isCanvasOpen']()).toBe(true);
    expect(fixture.componentInstance['activeCanvasPayload']()).toBe(turn1Active);

    // Turn 3: updates canvas-surface-1 with updateComponents + updateDataModel (no createSurface)
    fixture.componentInstance['sendUserMessage']({text: 'Update brief', images: []});
    await fixture.whenStable();

    const agentMessages = fixture.componentInstance['messages']().filter(
      message => message.sender === 'agent',
    );
    const turn3Message = agentMessages[2];
    expect(turn3Message.inlineA2uiPayload).toBeUndefined();
    expect(turn3Message.canvasArtifacts?.length).toBe(1);
    expect(turn3Message.canvasArtifacts?.[0].cardTitle).toBe('Experiment Brief');
    expect(turn3Message.canvasArtifacts?.[0].cardDescription).toBe('Updated brief');

    const turn3Active = fixture.componentInstance['activeCanvasPayload']();
    expect(turn3Active).not.toBe(turn1Active);
    expect(turn3Active).toBe(turn3Message.canvasArtifacts?.[0].payload);
    expect(turn3Active?.[0]?.createSurface?.surfaceId).toBe('canvas-surface-1');
    expect(turn3Active?.[1]?.updateDataModel?.surfaceId).toBe('canvas-surface-1');
    expect(turn3Active?.[1]?.updateDataModel?.value).toEqual({count: 1});
    const turn3Components =
      (turn3Active?.[2]?.updateComponents?.components as Array<Record<string, unknown>>) || [];
    expect(turn3Components.map(component => component['id'])).toEqual(['root', 'card-1', 'card-3']);
  });

  it('toggles errors inspector mutually exclusively with message inspector', async () => {
    const header = await harness.getHeader();

    await header.clickErrorsInspector();
    expect(await harness.isErrorsInspectorOpen()).toBe(true);
    expect(await harness.isMessageInspectorOpen()).toBe(false);

    await header.clickMessageInspector();
    expect(await harness.isMessageInspectorOpen()).toBe(true);
    expect(await harness.isErrorsInspectorOpen()).toBe(false);

    await header.clickErrorsInspector();
    expect(await harness.isErrorsInspectorOpen()).toBe(true);
    expect(await harness.isMessageInspectorOpen()).toBe(false);

    fixture.componentInstance['inspectMessage']('msg-123');
    fixture.detectChanges();
    expect(await harness.isMessageInspectorOpen()).toBe(true);
    expect(await harness.isErrorsInspectorOpen()).toBe(false);

    await header.clickErrorsInspector();
    const errorsInspector = await harness.getErrorsInspector();
    await errorsInspector!.clickClose();
    expect(await harness.isErrorsInspectorOpen()).toBe(false);
  });

  it('tracks unread warn/error count while errors inspector is closed and seeds from history', async () => {
    const errorLogger = TestBed.inject(ErrorLogger);
    errorLogger.clear();

    const header = await harness.getHeader();
    expect(await header.getErrorsCountText()).toBeNull();

    errorLogger.error({message: 'A2UI validation failed', sourceTag: '[Validation]'});
    errorLogger.warn({message: 'Deprecated property', sourceTag: '[Validation]'});
    errorLogger.info({message: 'Ignored info log', sourceTag: '[Validation]'});
    fixture.detectChanges();
    expect(await header.getErrorsCountText()).toBe('2');

    // Opening the Errors Inspector clears unreadErrorsCount and ignores logs while open.
    await header.clickErrorsInspector();
    expect(await header.getErrorsCountText()).toBeNull();

    errorLogger.error({message: 'Error while open', sourceTag: '[Validation]'});
    fixture.detectChanges();
    expect(await header.getErrorsCountText()).toBeNull();

    // A newly created A2aChatView seeds unreadErrorsCount from existing warn/error history.
    const freshFixture = TestBed.createComponent(A2aChatView);
    freshFixture.detectChanges();
    const freshHarness = await TestbedHarnessEnvironment.harnessForFixture(
      freshFixture,
      A2aChatViewHarness,
    );
    const freshHeader = await freshHarness.getHeader();
    expect(await freshHeader.getErrorsCountText()).toBe('3');
  });

  it('renders userMessage as user turn text and includes userMessage and metadata in outbound message when action carries userMessage', async () => {
    const capturedMessages: A2aMessage[] = [];
    (mockA2aTransport.sendMessageStream as ReturnType<typeof vi.fn>).mockImplementation(
      async function* (_url: string, msg: A2aMessage) {
        capturedMessages.push(msg);
        yield {
          taskId: 't-user-msg',
          message: {role: 'agent', parts: [{text: 'Order received'}]},
          final: true,
        };
      },
    );

    fixture.componentInstance['handleSendToServerAction']({
      version: '1.0',
      action: {name: 'bookCar'},
      userMessage: 'Book standard sedan for tomorrow',
      metadata: {correlationId: 'req-42'},
    });
    fixture.detectChanges();

    const history = await harness.getHistory();
    expect(await history.getMessageCount()).toBe(2);
    expect(fixture.componentInstance['messages']()[0].text).toBe(
      'Book standard sedan for tomorrow',
    );
    expect(capturedMessages.length).toBe(1);
    const dataPart = capturedMessages[0].parts[1]?.data;
    expect(dataPart?.['version']).toBe('1.0');
    const action = dataPart?.['action'] as Record<string, unknown>;
    expect(action?.['userMessage']).toBe('Book standard sedan for tomorrow');
    expect(action?.['metadata']).toEqual({correlationId: 'req-42'});
  });

  it('handles concurrent callAgentFunction RPCs and delivers agentFunctionResponse strictly to originating sourceWindow', async () => {
    const {iframe: iframeA, contentWindow: mockWindowA} = await harness.attachChildIframe();
    const {iframe: iframeB, contentWindow: mockWindowB} = await harness.attachChildIframe();

    (mockA2aTransport.sendMessageStream as ReturnType<typeof vi.fn>).mockImplementation(
      async function* (_url: string, msg: A2aMessage) {
        const call = msg.parts[0]?.data?.['callAgentFunction'] as
          {functionCallId?: string} | undefined;
        if (call?.functionCallId === 'call-a') {
          yield {
            taskId: 't-rpc-a',
            message: {
              role: 'agent',
              parts: [
                {
                  data: {
                    version: '1.0',
                    agentFunctionResponse: {
                      functionCallId: 'call-a',
                      value: {resultA: 100},
                    },
                  },
                },
              ],
            },
            final: true,
          };
        } else if (call?.functionCallId === 'call-b') {
          yield {
            taskId: 't-rpc-b',
            message: {
              role: 'agent',
              parts: [
                {
                  data: {
                    version: '1.0',
                    agentFunctionResponse: {
                      functionCallId: 'call-b',
                      value: {resultB: 200},
                    },
                  },
                },
              ],
            },
            final: true,
          };
        }
      },
    );

    mockCallAgentFunction$.next({
      sourceWindow: mockWindowA,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {
        version: '1.0',
        callAgentFunction: {
          surfaceId: 'surf-a',
          functionCallId: 'call-a',
          callFunction: {['@call']: 'funcA'},
        },
      },
    });

    mockCallAgentFunction$.next({
      sourceWindow: mockWindowB,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {
        version: '1.0',
        callAgentFunction: {
          surfaceId: 'surf-b',
          functionCallId: 'call-b',
          callFunction: {['@call']: 'funcB'},
        },
      },
    });

    await vi.waitFor(() => {
      expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalled();
    });

    expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          version: '1.0',
          agentFunctionResponse: expect.objectContaining({functionCallId: 'call-a'}),
        }),
      ],
      mockWindowA,
    );

    expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          version: '1.0',
          agentFunctionResponse: expect.objectContaining({functionCallId: 'call-b'}),
        }),
      ],
      mockWindowB,
    );

    iframeA.remove();
    iframeB.remove();
  });

  it('synthesizes AGENT_FUNCTION_ERROR response when agent function SSE stream fails', async () => {
    const {iframe, contentWindow: mockWindow} = await harness.attachChildIframe();

    (mockA2aTransport.sendMessageStream as ReturnType<typeof vi.fn>).mockImplementation(
      async function* () {
        throw new Error('Connection reset');
      },
    );

    mockCallAgentFunction$.next({
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {
        version: '1.0',
        callAgentFunction: {
          surfaceId: 'surf-err',
          functionCallId: 'call-err',
          callFunction: {['@call']: 'failFunc'},
        },
      },
    });

    await vi.waitFor(() => {
      expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalled();
    });

    expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalledWith(
      [
        {
          version: '1.0',
          agentFunctionResponse: {
            functionCallId: 'call-err',
            error: {
              code: 'AGENT_FUNCTION_ERROR',
              message: 'Connection reset',
            },
          },
        },
      ],
      mockWindow,
    );

    iframe.remove();
  });

  it('aborts all pending function calls when cancelActiveGeneration is called', async () => {
    const {iframe, contentWindow: mockWindow} = await harness.attachChildIframe();
    let capturedSignal: AbortSignal | undefined;

    (mockA2aTransport.sendMessageStream as ReturnType<typeof vi.fn>).mockImplementation(
      async function* (_url: string, _msg: A2aMessage, opts?: {abortSignal?: AbortSignal}) {
        capturedSignal = opts?.abortSignal;
        await waitForAbort(opts?.abortSignal);
      },
    );

    mockCallAgentFunction$.next({
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {
        version: '1.0',
        callAgentFunction: {
          surfaceId: 'surf-abort',
          functionCallId: 'call-abort',
          callFunction: {['@call']: 'longFunc'},
        },
      },
    });

    await vi.waitFor(() => {
      expect(capturedSignal).toBeDefined();
    });
    expect(capturedSignal?.aborted).toBe(false);

    fixture.componentInstance['cancelActiveGeneration']();
    expect(capturedSignal?.aborted).toBe(true);
    expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalledWith(
      [
        {
          version: '1.0',
          agentFunctionResponse: {
            functionCallId: 'call-abort',
            error: {
              code: 'CANCELLED',
              message: 'Agent function call cancelled',
            },
          },
        },
      ],
      mockWindow,
    );

    iframe.remove();
  });

  it('forwards rendererFunctionResponse to agent and routes received callRendererFunction back to sourceWindow', async () => {
    const {iframe, contentWindow: mockWindow} = await harness.attachChildIframe();
    const capturedMessages: A2aMessage[] = [];

    (mockA2aTransport.sendMessageStream as ReturnType<typeof vi.fn>).mockImplementation(
      async function* (_url: string, msg: A2aMessage) {
        capturedMessages.push(msg);
        yield {
          taskId: 't-resp',
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  callRendererFunction: {
                    callId: 'call-next',
                    functionName: 'notifyUser',
                    args: {text: 'Done!'},
                  },
                },
              },
            ],
          },
          final: true,
        };
      },
    );

    mockRendererFunctionResponse$.next({
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {
        version: '1.0',
        rendererFunctionResponse: {
          functionCallId: 'call-prev',
          result: {success: true},
        },
      },
    });

    await vi.waitFor(() => {
      expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalled();
    });

    expect(capturedMessages.length).toBe(1);
    const part = capturedMessages[0].parts[0]?.data;
    expect(part?.['version']).toBe('1.0');
    expect(part?.['rendererFunctionResponse']).toEqual({
      functionCallId: 'call-prev',
      result: {success: true},
    });
    expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalledWith(
      [
        {
          version: '1.0',
          callRendererFunction: {
            callId: 'call-next',
            functionName: 'notifyUser',
            args: {text: 'Done!'},
          },
        },
      ],
      mockWindow,
    );

    iframe.remove();
  });

  it('stamps canonical version 1.0 on outbound user actions when activeProtocolVersion settles to v1.0 even if activeCatalog is null', async () => {
    mockActiveCatalogSignal.set(null);
    mockActiveProtocolVersionSignal.set('v1.0');
    const capturedMessages: A2aMessage[] = [];
    (mockA2aTransport.sendMessageStream as ReturnType<typeof vi.fn>).mockImplementation(
      async function* (_url: string, msg: A2aMessage) {
        capturedMessages.push(msg);
        yield {
          taskId: 't-empty-cat',
          message: {role: 'agent', parts: [{text: 'Confirmed'}]},
          final: true,
        };
      },
    );

    fixture.componentInstance['handleSendToServerAction']({
      action: {name: 'confirmBooking'},
    });
    fixture.detectChanges();
    await vi.waitFor(() => {
      expect(capturedMessages.length).toBe(1);
    });

    expect(capturedMessages.length).toBe(1);
    const dataPart = capturedMessages[0].parts[1]?.data;
    expect(dataPart?.['version']).toBe('1.0');
  });

  it('aborts prior controller when duplicate functionCallId arrives', async () => {
    const {iframe, contentWindow: mockWindow} = await harness.attachChildIframe();
    const signals: AbortSignal[] = [];

    (mockA2aTransport.sendMessageStream as ReturnType<typeof vi.fn>).mockImplementation(
      async function* (_url: string, _msg: A2aMessage, opts?: {abortSignal?: AbortSignal}) {
        if (opts?.abortSignal) {
          signals.push(opts.abortSignal);
        }
        await waitForAbort(opts?.abortSignal);
      },
    );

    mockCallAgentFunction$.next({
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {
        version: '1.0',
        callAgentFunction: {
          surfaceId: 'surf-dup',
          functionCallId: 'call-dup',
          callFunction: {['@call']: 'firstCall'},
        },
      },
    });

    await vi.waitFor(() => {
      expect(signals.length).toBe(1);
    });
    expect(signals[0].aborted).toBe(false);

    // Second call with same functionCallId
    mockCallAgentFunction$.next({
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {
        version: '1.0',
        callAgentFunction: {
          surfaceId: 'surf-dup',
          functionCallId: 'call-dup',
          callFunction: {['@call']: 'secondCall'},
        },
      },
    });

    await vi.waitFor(() => {
      expect(signals.length).toBe(2);
    });
    expect(signals.length).toBe(2);
    expect(signals[0].aborted).toBe(true);
    expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalledWith(
      [
        {
          version: '1.0',
          agentFunctionResponse: {
            functionCallId: 'call-dup',
            error: {
              code: 'CANCELLED',
              message: 'Duplicate functionCallId replaced',
            },
          },
        },
      ],
      mockWindow,
    );
    expect(signals[1].aborted).toBe(false);

    fixture.componentInstance['cancelActiveGeneration']();
    expect(signals[1].aborted).toBe(true);

    iframe.remove();
  });

  it('ignores valid v1.0 updateDataModel and error SEND_TO_SERVER envelopes from an owned iframe', async () => {
    const {iframe, contentWindow: mockWindow} = await harness.attachChildIframe();
    (mockA2aTransport.sendMessageStream as ReturnType<typeof vi.fn>).mockClear();

    const initialMessagesCount = fixture.componentInstance['messages']().length;

    // 1. updateDataModel with path
    mockMessageStream$.next({
      type: PreviewBridgeMessageType.SEND_TO_SERVER,
      payload: {
        version: '1.0',
        updateDataModel: {surfaceId: 'surf-1', path: '/name', value: 'Ada'},
      },
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
    });

    // 2. updateDataModel without path (root replacement)
    mockMessageStream$.next({
      type: PreviewBridgeMessageType.SEND_TO_SERVER,
      payload: {
        version: '1.0',
        updateDataModel: {surfaceId: 'surf-1', value: {user: {name: 'Ada'}}},
      },
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
    });

    // 3. error payload
    mockMessageStream$.next({
      type: PreviewBridgeMessageType.SEND_TO_SERVER,
      payload: {
        version: '1.0',
        error: {message: 'Render failed'},
      },
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
    });

    await fixture.whenStable();

    const messages = fixture.componentInstance['messages']();
    expect(messages.length).toBe(initialMessagesCount);
    expect(mockA2aTransport.sendMessageStream).not.toHaveBeenCalled();

    iframe.remove();
  });

  it('rejects malformed and prototype-polluted v1.0 SEND_TO_SERVER payloads from an owned iframe', async () => {
    const {iframe, contentWindow: mockWindow} = await harness.attachChildIframe();
    (mockA2aTransport.sendMessageStream as ReturnType<typeof vi.fn>).mockClear();

    const initialMessagesCount = fixture.componentInstance['messages']().length;

    // 1. Empty action name
    mockMessageStream$.next({
      type: PreviewBridgeMessageType.SEND_TO_SERVER,
      payload: {
        version: '1.0',
        action: {name: '   '},
      },
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
    });

    // 2. Prototype-polluted payload
    const pollutedPayload = JSON.parse(
      '{"version":"1.0","action":{"name":"submit","__proto__":{"polluted":true}}}',
    );
    mockMessageStream$.next({
      type: PreviewBridgeMessageType.SEND_TO_SERVER,
      payload: pollutedPayload,
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
    });

    await fixture.whenStable();

    const messages = fixture.componentInstance['messages']();
    expect(messages.length).toBe(initialMessagesCount);
    expect(mockA2aTransport.sendMessageStream).not.toHaveBeenCalled();

    iframe.remove();
  });

  it('classifies action as v0.9 when activeProtocolVersion is v0.9 even if action carries userMessage', async () => {
    mockActiveProtocolVersionSignal.set('v0.9');
    const capturedMessages: A2aMessage[] = [];
    (mockA2aTransport.sendMessageStream as ReturnType<typeof vi.fn>).mockImplementation(
      async function* (_url: string, msg: A2aMessage) {
        capturedMessages.push(msg);
        yield {
          taskId: 't-v09-msg',
          message: {role: 'agent', parts: [{text: 'V0.9 response'}]},
          final: true,
        };
      },
    );

    fixture.componentInstance['handleSendToServerAction']({
      action: {name: 'submitV09'},
      userMessage: 'Proceed with order',
      metadata: {v09Tag: 'test'},
    });
    fixture.detectChanges();

    await vi.waitFor(() => {
      expect(capturedMessages.length).toBe(1);
    });

    const dataPart = capturedMessages[0].parts[1]?.data;
    expect(dataPart?.['version']).toBe('v0.9');
    expect(dataPart?.['action']).toEqual({name: 'submitV09'});
  });

  it('forwards UI updates and updates contextId/taskId in handleCallAgentFunction', async () => {
    const {iframe, contentWindow: mockWindow} = await harness.attachChildIframe();

    (mockA2aTransport.sendMessageStream as ReturnType<typeof vi.fn>).mockImplementation(
      async function* () {
        yield {
          contextId: 'ctx-new-123',
          taskId: 'task-new-456',
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  createSurface: {surfaceId: 'surf-rpc', catalogId: 'cat-1'},
                },
              },
              {
                data: {
                  version: '1.0',
                  updateDataModel: {surfaceId: 'surf-rpc', value: {progress: 50}},
                },
              },
              {
                data: {
                  version: '1.0',
                  agentFunctionResponse: {
                    functionCallId: 'call-with-ui',
                    value: {status: 'ok'},
                  },
                },
              },
            ],
          },
          final: true,
        };
      },
    );

    mockCallAgentFunction$.next({
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {
        version: '1.0',
        callAgentFunction: {
          surfaceId: 'surf-main',
          functionCallId: 'call-with-ui',
          callFunction: {['@call']: 'runProcess'},
        },
      },
    });

    await vi.waitFor(() => {
      expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalled();
    });

    expect(fixture.componentInstance['activeContextId']()).toBe('ctx-new-123');
    expect(fixture.componentInstance['activeTaskId']()).toBe('task-new-456');

    expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalledWith(
      [
        {
          version: '1.0',
          createSurface: {surfaceId: 'surf-rpc', catalogId: 'cat-1'},
        },
      ],
      mockWindow,
    );
    expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalledWith(
      [
        {
          version: '1.0',
          updateDataModel: {surfaceId: 'surf-rpc', value: {progress: 50}},
        },
      ],
      mockWindow,
    );
    expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalledWith(
      [
        {
          version: '1.0',
          agentFunctionResponse: {
            functionCallId: 'call-with-ui',
            value: {status: 'ok'},
          },
        },
      ],
      mockWindow,
    );

    iframe.remove();
  });

  it('tracks _activeRpcCount and forwards UI updates in handleRendererFunctionResponse', async () => {
    const {iframe, contentWindow: mockWindow} = await harness.attachChildIframe();
    let streamActive = false;

    (mockA2aTransport.sendMessageStream as ReturnType<typeof vi.fn>).mockImplementation(
      async function* () {
        streamActive = true;
        yield {
          contextId: 'ctx-rf-789',
          taskId: 'task-rf-012',
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  createSurface: {surfaceId: 'surf-rf', catalogId: 'cat-rf'},
                },
              },
            ],
          },
          final: true,
        };
      },
    );

    mockRendererFunctionResponse$.next({
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {
        version: '1.0',
        rendererFunctionResponse: {
          functionCallId: 'call-rf-done',
          value: {completed: true},
        },
      },
    });

    await vi.waitFor(() => {
      expect(streamActive).toBe(true);
      expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalled();
    });

    expect(fixture.componentInstance['activeContextId']()).toBe('ctx-rf-789');
    expect(fixture.componentInstance['activeTaskId']()).toBe('task-rf-012');
    expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalledWith(
      [
        {
          version: '1.0',
          createSurface: {surfaceId: 'surf-rf', catalogId: 'cat-rf'},
        },
      ],
      mockWindow,
    );

    iframe.remove();
  });

  it('omits taskId and forwards contextId in handleCallAgentFunction and handleRendererFunctionResponse', async () => {
    const {iframe, contentWindow: mockWindow} = await harness.attachChildIframe();
    fixture.componentInstance['activeContextId'].set('ctx-live');
    fixture.componentInstance['activeTaskId'].set('task-terminal');

    const streamSpy = vi
      .mocked(mockA2aTransport.sendMessageStream!)
      .mockImplementation(async function* (_url, msg) {
        if (msg.parts.some(p => p.data?.['callAgentFunction'])) {
          yield {
            final: true,
            message: {
              role: 'agent',
              parts: [
                {
                  data: {
                    version: '1.0',
                    agentFunctionResponse: {functionCallId: 'call-no-task', value: {ok: true}},
                  },
                },
              ],
            },
          };
        }
      });

    mockCallAgentFunction$.next({
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {
        version: '1.0',
        callAgentFunction: {
          surfaceId: 's1',
          functionCallId: 'call-no-task',
          callFunction: {['@call']: 'ping'},
        },
      },
    });

    await vi.waitFor(() => expect(streamSpy).toHaveBeenCalledTimes(1));
    const [callUrl, callMsg, callOpts] = streamSpy.mock.calls[0];
    expect(callUrl).toBe('http://localhost:8000');
    expect(callMsg.contextId).toBe('ctx-live');
    expect(callMsg.taskId).toBeUndefined();
    expect(callOpts?.contextId).toBe('ctx-live');
    expect(callOpts?.taskId).toBeUndefined();

    mockRendererFunctionResponse$.next({
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {
        version: '1.0',
        rendererFunctionResponse: {
          functionCallId: 'rf-no-task',
          value: {done: true},
        },
      },
    });

    await vi.waitFor(() => expect(streamSpy).toHaveBeenCalledTimes(2));
    const [, respMsg, respOpts] = streamSpy.mock.calls[1];
    expect(respMsg.contextId).toBe('ctx-live');
    expect(respMsg.taskId).toBeUndefined();
    expect(respOpts?.contextId).toBe('ctx-live');
    expect(respOpts?.taskId).toBeUndefined();

    iframe.remove();
  });

  it('sendA2uiAction aborts active generation stream without cancelling pending RPCs', async () => {
    const {iframe, contentWindow: mockWindow} = await harness.attachChildIframe();
    let chatAborted = false;
    let rpcAborted = false;
    let releaseRpc!: () => void;
    const rpcBarrier = new Promise<void>(resolve => {
      releaseRpc = resolve;
    });

    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(
      async function* (_url, msg, opts) {
        if (msg.parts.some(p => p.data?.['callAgentFunction'])) {
          opts?.abortSignal?.addEventListener('abort', () => {
            rpcAborted = true;
          });
          await rpcBarrier;
          yield {
            final: true,
            message: {
              role: 'agent',
              parts: [
                {
                  data: {
                    version: '1.0',
                    agentFunctionResponse: {functionCallId: 'rpc-keep-alive', value: {kept: true}},
                  },
                },
              ],
            },
          };
          return;
        }
        if (msg.parts.some(p => p.text === 'first prompt')) {
          opts?.abortSignal?.addEventListener('abort', () => {
            chatAborted = true;
          });
          await waitForAbort(opts?.abortSignal);
          return;
        }
        yield {
          final: true,
          message: {role: 'agent', parts: [{text: 'Action handled'}]},
        };
      },
    );

    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('first prompt');
    await inputArea.clickSend();
    await vi.waitFor(() => expect(fixture.componentInstance['_isStreaming']()).toBe(true));

    mockCallAgentFunction$.next({
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {
        version: '1.0',
        callAgentFunction: {
          surfaceId: 's1',
          functionCallId: 'rpc-keep-alive',
          callFunction: {['@call']: 'slowRpc'},
        },
      },
    });

    await vi.waitFor(() =>
      expect(vi.mocked(mockA2aTransport.sendMessageStream!)).toHaveBeenCalledTimes(2),
    );

    mockSendToServer$.next({
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {version: '1.0', action: {name: 'clickBtn'}},
    });

    await vi.waitFor(() => expect(chatAborted).toBe(true));
    expect(rpcAborted).toBe(false);

    releaseRpc();
    await vi.waitFor(() =>
      expect(mockHostCommunication['sendRenderA2UI']).toHaveBeenCalledWith(
        [
          {
            version: '1.0',
            agentFunctionResponse: {functionCallId: 'rpc-keep-alive', value: {kept: true}},
          },
        ],
        mockWindow,
      ),
    );

    iframe.remove();
  });

  it('keeps _activeRpcCount accurate when Stop cancels an RPC and a new RPC starts immediately', async () => {
    const {iframe, contentWindow: mockWindow} = await harness.attachChildIframe();
    let resolveFirstRpc!: () => void;
    let resolveSecondRpc!: () => void;
    let callIndex = 0;

    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* () {
      callIndex++;
      if (callIndex === 1) {
        await new Promise<void>(resolve => {
          resolveFirstRpc = resolve;
        });
      } else {
        await new Promise<void>(resolve => {
          resolveSecondRpc = resolve;
        });
      }
      yield {final: true, message: {role: 'agent', parts: []}};
    });

    mockRendererFunctionResponse$.next({
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {
        version: '1.0',
        rendererFunctionResponse: {functionCallId: 'rf-1', value: {step: 1}},
      },
    });
    await vi.waitFor(() => expect(fixture.componentInstance['_activeRpcCount']()).toBe(1));

    // Stop generation and immediately start a second rendererFunctionResponse before first finishes
    fixture.componentInstance['cancelActiveGeneration']();
    expect(fixture.componentInstance['_activeRpcCount']()).toBe(0);

    mockRendererFunctionResponse$.next({
      sourceWindow: mockWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {
        version: '1.0',
        rendererFunctionResponse: {functionCallId: 'rf-2', value: {step: 2}},
      },
    });
    await vi.waitFor(() => expect(fixture.componentInstance['_activeRpcCount']()).toBe(1));

    // Resolve the aborted first RPC first; its finally block must NOT decrement the second RPC's count
    resolveFirstRpc();
    await Promise.resolve();
    await Promise.resolve();
    expect(fixture.componentInstance['_activeRpcCount']()).toBe(1);

    resolveSecondRpc();
    await vi.waitFor(() => expect(fixture.componentInstance['_activeRpcCount']()).toBe(0));

    iframe.remove();
  });

  function emitBridgeLifecycle(win: Window, types: readonly PreviewBridgeMessageType[]): void {
    for (const type of types) {
      mockMessageStream$.next({
        type,
        payload: {},
        origin: 'http://localhost:3000',
        timestamp: Date.now(),
        sourceWindow: win,
      });
    }
    fixture.detectChanges();
  }

  async function getInlineIframeAt(offsetFromEnd = 1): Promise<HTMLIFrameElement> {
    const history = await harness.getHistory();
    const msgCount = await history.getMessageCount();
    const msgHarness = await history.getMessage(msgCount - offsetFromEnd);
    const inlineFrameHarness = await msgHarness?.getInlineFrame();
    expect(inlineFrameHarness).toBeTruthy();
    const iframeTestEl = await inlineFrameHarness!.getIframe();
    expect(iframeTestEl).toBeTruthy();
    return TestbedHarnessEnvironment.getNativeElement(iframeTestEl!) as HTMLIFrameElement;
  }

  async function getSideCanvasIframe(): Promise<HTMLIFrameElement> {
    const canvasFrameHarness = await harness.getSideCanvasFrame();
    expect(canvasFrameHarness).toBeTruthy();
    const canvasIframeTestEl = await canvasFrameHarness!.getIframe();
    expect(canvasIframeTestEl).toBeTruthy();
    return TestbedHarnessEnvironment.getNativeElement(canvasIframeTestEl!) as HTMLIFrameElement;
  }

  function findRendererFunctionDispatches(functionCallId: string) {
    const sendSpy = vi.mocked(mockHostCommunication['sendRenderA2UI'] as ReturnType<typeof vi.fn>);
    return sendSpy.mock.calls.filter(
      c =>
        Array.isArray(c[0]) &&
        c[0].some(
          i => (i as RenderA2uiItem).callRendererFunction?.functionCallId === functionCallId,
        ),
    );
  }

  it('strips streamed callRendererFunction from inline/canvas payloads, dedupes by functionCallId, and flushes once after GuestFrame mounts and dispatches its surface', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* (_url, msg) {
      const text = msg.parts.find(p => p.text)?.text;
      if (text === 'inline turn') {
        // Cumulative chunks repeating the same callRendererFunction fn-inline-1
        yield {
          final: false,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  createSurface: {
                    surfaceId: 'inline-rpc-surf',
                    catalogId: 'cat-1',
                    components: [{id: 'root', component: 'Text', text: 'Inline'}],
                  },
                },
              },
              {
                data: {
                  version: '1.0',
                  callRendererFunction: {
                    surfaceId: 'inline-rpc-surf',
                    functionCallId: 'fn-inline-1',
                    callFunction: {['@call']: 'focusInput'},
                  },
                },
              },
            ],
          },
        };
        yield {
          final: true,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  callRendererFunction: {
                    surfaceId: 'inline-rpc-surf',
                    functionCallId: 'fn-inline-1',
                    callFunction: {['@call']: 'focusInput'},
                  },
                },
              },
            ],
          },
        };
        return;
      }

      if (text === 'canvas turn') {
        yield {
          final: true,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  createSurface: {
                    surfaceId: 'canvas-rpc-surf',
                    catalogId: 'cat-1',
                    components: [
                      {
                        id: 'root',
                        component: 'Canvas',
                        cardTitle: 'RPC Canvas',
                        children: ['t1'],
                      },
                      {id: 't1', component: 'Text', text: 'Canvas Body'},
                    ],
                  },
                },
              },
              {
                data: {
                  version: '1.0',
                  callRendererFunction: {
                    surfaceId: 'canvas-rpc-surf',
                    functionCallId: 'fn-canvas-1',
                    callFunction: {['@call']: 'animateCanvas'},
                  },
                },
              },
            ],
          },
        };
        return;
      }

      // Follow-up turn updating canvas-rpc-surf without new RPCs
      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                version: '1.0',
                updateDataModel: {surfaceId: 'canvas-rpc-surf', value: {tick: 2}},
              },
            },
          ],
        },
      };
    });

    // 1. Inline turn (no Canvas)
    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('inline turn');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(2);
      expect(await inputArea.isStreaming()).toBe(false);
      expect(await (await history.getMessage(1))?.hasInlineSurface()).toBe(true);
    });
    fixture.detectChanges();

    // Before GuestFrame announces RENDERER_READY, callRendererFunction must still be queued
    const sendSpy = vi.mocked(mockHostCommunication['sendRenderA2UI'] as ReturnType<typeof vi.fn>);
    expect(findRendererFunctionDispatches('fn-inline-1')).toHaveLength(0);

    const inlineIframe = await getInlineIframeAt(1);
    emitBridgeLifecycle(inlineIframe.contentWindow!, [PreviewBridgeMessageType.RENDERER_READY]);

    // Surface RENDER_A2UI is sent on RENDERER_READY (with callRendererFunction stripped),
    // and callRendererFunction must wait for RENDER_SUCCESS.
    expect(
      sendSpy.mock.calls.some(
        c =>
          Array.isArray(c[0]) &&
          c[0].some(i => (i as RenderA2uiItem).createSurface?.surfaceId === 'inline-rpc-surf'),
      ),
    ).toBe(true);
    expect(
      sendSpy.mock.calls.some(
        c => Array.isArray(c[0]) && c[0].some(i => 'callRendererFunction' in (i as object)),
      ),
    ).toBe(false);
    expect(findRendererFunctionDispatches('fn-inline-1')).toHaveLength(0);

    emitBridgeLifecycle(inlineIframe.contentWindow!, [PreviewBridgeMessageType.RENDER_SUCCESS]);

    const inlineRpcCalls = findRendererFunctionDispatches('fn-inline-1');
    expect(inlineRpcCalls).toHaveLength(1);
    expect(inlineRpcCalls[0][1]).toBe(inlineIframe.contentWindow);

    // Verify surface RENDER_A2UI was sent BEFORE callRendererFunction
    const surfaceDispatchIdx = sendSpy.mock.calls.findIndex(
      c =>
        Array.isArray(c[0]) &&
        c[0].some(i => (i as RenderA2uiItem).createSurface?.surfaceId === 'inline-rpc-surf'),
    );
    const rpcDispatchIdx = sendSpy.mock.calls.indexOf(inlineRpcCalls[0]);
    expect(surfaceDispatchIdx).toBeGreaterThanOrEqual(0);
    expect(rpcDispatchIdx).toBeGreaterThan(surfaceDispatchIdx);

    // 2. Canvas turn
    sendSpy.mockClear();
    await inputArea.setInputValue('canvas turn');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await harness.hasSideCanvas()).toBe(true);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    fixture.detectChanges();

    const canvasIframe = await getSideCanvasIframe();
    emitBridgeLifecycle(canvasIframe.contentWindow!, [PreviewBridgeMessageType.RENDERER_READY]);
    expect(
      sendSpy.mock.calls.some(
        c =>
          Array.isArray(c[0]) &&
          c[0].some(i => (i as RenderA2uiItem).createSurface?.surfaceId === 'canvas-rpc-surf'),
      ),
    ).toBe(true);
    expect(
      sendSpy.mock.calls.some(
        c => Array.isArray(c[0]) && c[0].some(i => 'callRendererFunction' in (i as object)),
      ),
    ).toBe(false);
    expect(findRendererFunctionDispatches('fn-canvas-1')).toHaveLength(0);

    emitBridgeLifecycle(canvasIframe.contentWindow!, [PreviewBridgeMessageType.RENDER_SUCCESS]);
    const canvasRpcCalls = findRendererFunctionDispatches('fn-canvas-1');
    expect(canvasRpcCalls).toHaveLength(1);
    expect(canvasRpcCalls[0][1]).toBe(canvasIframe.contentWindow);

    // 3. Subsequent turn updating canvas-rpc-surf must NOT re-run fn-canvas-1
    sendSpy.mockClear();
    await inputArea.setInputValue('follow-up update');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(6);
      expect(await inputArea.isStreaming()).toBe(false);
      expect(
        sendSpy.mock.calls.some(
          c => Array.isArray(c[0]) && c[0].some(i => 'updateDataModel' in (i as object)),
        ),
      ).toBe(true);
    });
    fixture.detectChanges();

    expect(findRendererFunctionDispatches('fn-canvas-1')).toHaveLength(0);
  });

  it('drops queued streamed callRendererFunction calls when cancelActiveGeneration is invoked before RENDERER_READY', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    let releaseStream!: () => void;
    const streamGate = new Promise<void>(resolve => {
      releaseStream = resolve;
    });

    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(
      async function* (_url, _msg, opts) {
        yield {
          final: false,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  createSurface: {
                    surfaceId: 'cancelled-rpc-surf',
                    catalogId: 'cat-1',
                    components: [{id: 'root', component: 'Text', text: 'Pending cancel'}],
                  },
                },
              },
              {
                data: {
                  version: '1.0',
                  callRendererFunction: {
                    surfaceId: 'cancelled-rpc-surf',
                    functionCallId: 'fn-cancelled-before-ready',
                    callFunction: {['@call']: 'shouldNotRun'},
                  },
                },
              },
            ],
          },
        };
        opts?.abortSignal?.addEventListener('abort', () => releaseStream(), {once: true});
        await streamGate;
      },
    );

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('queue then stop');
    await inputArea.clickSend();

    await vi.waitFor(async () => {
      expect(await (await history.getMessage(1))?.hasInlineSurface()).toBe(true);
    });
    fixture.detectChanges();

    // Stop generation via Stop button before RENDERER_READY arrives
    await inputArea.clickStop();
    fixture.detectChanges();

    const inlineIframe = await getInlineIframeAt(1);
    const sendSpy = vi.mocked(mockHostCommunication['sendRenderA2UI'] as ReturnType<typeof vi.fn>);
    sendSpy.mockClear();

    emitBridgeLifecycle(inlineIframe.contentWindow!, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    expect(findRendererFunctionDispatches('fn-cancelled-before-ready')).toHaveLength(0);
  });

  it('dispatches callRendererFunction immediately when a chunk touches an inline surface without changing its rendered payload', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    let emitSecondChunk!: () => void;
    const secondChunkGate = new Promise<void>(resolve => {
      emitSecondChunk = resolve;
    });

    const repeatedCreateSurface = {
      version: '1.0',
      createSurface: {
        surfaceId: 'unchanged-inline-surf',
        catalogId: 'cat-1',
        components: [{id: 'root', component: 'Text', text: 'Same Inline'}],
      },
    };

    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* () {
      yield {
        final: false,
        message: {
          role: 'agent',
          parts: [{data: repeatedCreateSurface}],
        },
      };
      await secondChunkGate;
      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {data: repeatedCreateSurface},
            {
              data: {
                version: '1.0',
                callRendererFunction: {
                  surfaceId: 'unchanged-inline-surf',
                  functionCallId: 'fn-unchanged-inline',
                  callFunction: {['@call']: 'focusInput'},
                },
              },
            },
          ],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('unchanged inline chunk');
    await inputArea.clickSend();

    await vi.waitFor(async () => {
      expect(await (await history.getMessage(1))?.hasInlineSurface()).toBe(true);
    });
    fixture.detectChanges();

    const inlineIframe = await getInlineIframeAt(1);
    emitBridgeLifecycle(inlineIframe.contentWindow!, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    const sendSpy = vi.mocked(mockHostCommunication['sendRenderA2UI'] as ReturnType<typeof vi.fn>);
    sendSpy.mockClear();

    emitSecondChunk();
    await vi.waitFor(async () => expect(await inputArea.isStreaming()).toBe(false));
    fixture.detectChanges();

    const immediateCalls = findRendererFunctionDispatches('fn-unchanged-inline');
    expect(immediateCalls).toHaveLength(1);
    expect(immediateCalls[0][1]).toBe(inlineIframe.contentWindow);
  });

  it('defers callRendererFunction until RENDER_SUCCESS when a follow-up chunk mutates an already-rendered surface payload', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    let emitSecondChunk!: () => void;
    const secondChunkGate = new Promise<void>(resolve => {
      emitSecondChunk = resolve;
    });

    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* () {
      yield {
        final: false,
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                version: '1.0',
                createSurface: {
                  surfaceId: 'mutated-inline-surf',
                  catalogId: 'cat-1',
                  components: [{id: 'root', component: 'Text', text: 'Initial'}],
                },
              },
            },
          ],
        },
      };
      await secondChunkGate;
      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                version: '1.0',
                updateDataModel: {surfaceId: 'mutated-inline-surf', value: {step: 2}},
              },
            },
            {
              data: {
                version: '1.0',
                callRendererFunction: {
                  surfaceId: 'mutated-inline-surf',
                  functionCallId: 'fn-after-mutation',
                  callFunction: {['@call']: 'focusInput'},
                },
              },
            },
          ],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('mutated inline chunk');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await (await history.getMessage(1))?.hasInlineSurface()).toBe(true);
    });
    fixture.detectChanges();

    const inlineIframe = await getInlineIframeAt(1);
    emitBridgeLifecycle(inlineIframe.contentWindow!, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    const sendSpy = vi.mocked(mockHostCommunication['sendRenderA2UI'] as ReturnType<typeof vi.fn>);
    sendSpy.mockClear();

    emitSecondChunk();
    await vi.waitFor(async () => {
      expect(await inputArea.isStreaming()).toBe(false);
      expect(
        sendSpy.mock.calls.some(
          c => Array.isArray(c[0]) && c[0].some(i => 'updateDataModel' in (i as object)),
        ),
      ).toBe(true);
    });
    fixture.detectChanges();

    // GuestFrame sent the updated surface payload, so fn-after-mutation must wait for the new RENDER_SUCCESS
    expect(findRendererFunctionDispatches('fn-after-mutation')).toHaveLength(0);

    emitBridgeLifecycle(inlineIframe.contentWindow!, [PreviewBridgeMessageType.RENDER_SUCCESS]);
    const flushedCalls = findRendererFunctionDispatches('fn-after-mutation');
    expect(flushedCalls).toHaveLength(1);
    expect(flushedCalls[0][1]).toBe(inlineIframe.contentWindow);
  });

  it('dispatches callRendererFunction immediately when a follow-up turn touches an open Canvas whose rendered payload stays equal', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    const repeatedCanvasCreateSurface = {
      version: '1.0',
      createSurface: {
        surfaceId: 'unchanged-canvas-surf',
        catalogId: 'cat-1',
        components: [
          {id: 'root', component: 'Canvas', cardTitle: 'Same Canvas', children: ['c-text']},
          {id: 'c-text', component: 'Text', text: 'Same Canvas Body'},
        ],
      },
    };

    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* (_url, msg) {
      const text = msg.parts.find(p => p.text)?.text;
      if (text === 'open canvas') {
        yield {
          final: true,
          message: {role: 'agent', parts: [{data: repeatedCanvasCreateSurface}]},
        };
        return;
      }

      // Follow-up turn repeats the identical Canvas createSurface and invokes an RPC on it.
      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {data: repeatedCanvasCreateSurface},
            {
              data: {
                version: '1.0',
                callRendererFunction: {
                  surfaceId: 'unchanged-canvas-surf',
                  functionCallId: 'fn-unchanged-canvas',
                  callFunction: {['@call']: 'refreshCanvas'},
                },
              },
            },
          ],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('open canvas');
    await inputArea.clickSend();
    await vi.waitFor(async () => expect(await harness.hasSideCanvas()).toBe(true));
    fixture.detectChanges();

    const canvasIframe = await getSideCanvasIframe();
    emitBridgeLifecycle(canvasIframe.contentWindow!, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    const sendSpy = vi.mocked(mockHostCommunication['sendRenderA2UI'] as ReturnType<typeof vi.fn>);
    sendSpy.mockClear();

    await inputArea.setInputValue('repeat canvas');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(4);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    fixture.detectChanges();

    const immediateCalls = findRendererFunctionDispatches('fn-unchanged-canvas');
    expect(immediateCalls).toHaveLength(1);
    expect(immediateCalls[0][1]).toBe(canvasIframe.contentWindow);
  });

  it('defers canvas-A RPC when Canvas has switched to canvas-B and flushes once canvas-A is re-opened and rendered', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* (_url, msg) {
      const text = msg.parts.find(p => p.text)?.text;
      if (text === 'open canvas A') {
        yield {
          final: true,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  createSurface: {
                    surfaceId: 'canvas-A',
                    catalogId: 'cat-1',
                    components: [
                      {id: 'root', component: 'Canvas', cardTitle: 'Canvas A', children: ['ta']},
                      {id: 'ta', component: 'Text', text: 'Alpha'},
                    ],
                  },
                },
              },
            ],
          },
        };
        return;
      }
      if (text === 'open canvas B') {
        yield {
          final: true,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  createSurface: {
                    surfaceId: 'canvas-B',
                    catalogId: 'cat-1',
                    components: [
                      {id: 'root', component: 'Canvas', cardTitle: 'Canvas B', children: ['tb']},
                      {id: 'tb', component: 'Text', text: 'Beta'},
                    ],
                  },
                },
              },
            ],
          },
        };
        return;
      }

      // Turn 3 targets canvas-A while canvas-B is currently open
      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                version: '1.0',
                callRendererFunction: {
                  surfaceId: 'canvas-A',
                  functionCallId: 'fn-canvas-A',
                  callFunction: {['@call']: 'focusAlpha'},
                },
              },
            },
          ],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('open canvas A');
    await inputArea.clickSend();
    await vi.waitFor(async () => expect(await harness.hasSideCanvas()).toBe(true));
    fixture.detectChanges();

    const canvasIframe = await getSideCanvasIframe();
    emitBridgeLifecycle(canvasIframe.contentWindow!, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    await inputArea.setInputValue('open canvas B');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(4);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    fixture.detectChanges();
    emitBridgeLifecycle(canvasIframe.contentWindow!, [PreviewBridgeMessageType.RENDER_SUCCESS]);

    const sendSpy = vi.mocked(mockHostCommunication['sendRenderA2UI'] as ReturnType<typeof vi.fn>);
    sendSpy.mockClear();

    await inputArea.setInputValue('rpc for A');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(6);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    fixture.detectChanges();

    // canvas-B is currently displayed in Canvas, so fn-canvas-A must NOT fire yet
    expect(findRendererFunctionDispatches('fn-canvas-A')).toHaveLength(0);

    // Re-open canvas-A from Turn 1's message card and let Canvas finish rendering
    const msgA = await history.getMessage(1);
    await msgA!.clickOpenCanvas();
    fixture.detectChanges();
    emitBridgeLifecycle(canvasIframe.contentWindow!, [PreviewBridgeMessageType.RENDER_SUCCESS]);

    const flushedCalls = findRendererFunctionDispatches('fn-canvas-A');
    expect(flushedCalls).toHaveLength(1);
    expect(flushedCalls[0][1]).toBe(canvasIframe.contentWindow);
  });

  it('evicts the Canvas frame synchronously in closeCanvasSurface so subsequent RPCs wait for Canvas to re-open', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* (_url, msg) {
      const text = msg.parts.find(p => p.text)?.text;
      if (text === 'open canvas') {
        yield {
          final: true,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  createSurface: {
                    surfaceId: 'closable-canvas',
                    catalogId: 'cat-1',
                    components: [
                      {id: 'root', component: 'Canvas', cardTitle: 'Closable', children: ['tc']},
                      {id: 'tc', component: 'Text', text: 'Closable body'},
                    ],
                  },
                },
              },
            ],
          },
        };
        return;
      }

      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                version: '1.0',
                callRendererFunction: {
                  surfaceId: 'closable-canvas',
                  functionCallId: 'fn-after-close',
                  callFunction: {['@call']: 'notify'},
                },
              },
            },
          ],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('open canvas');
    await inputArea.clickSend();
    await vi.waitFor(async () => expect(await harness.hasSideCanvas()).toBe(true));
    fixture.detectChanges();

    const firstCanvasIframe = await getSideCanvasIframe();
    emitBridgeLifecycle(firstCanvasIframe.contentWindow!, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    await harness.closeSideCanvas();
    expect(await harness.hasSideCanvas()).toBe(false);

    const sendSpy = vi.mocked(mockHostCommunication['sendRenderA2UI'] as ReturnType<typeof vi.fn>);
    sendSpy.mockClear();

    await inputArea.setInputValue('rpc while closed');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(4);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    fixture.detectChanges();

    expect(findRendererFunctionDispatches('fn-after-close')).toHaveLength(0);

    // Re-open Canvas and render: queued RPC flushes to the new Canvas frame
    const msg = await history.getMessage(1);
    await msg!.clickOpenCanvas();
    fixture.detectChanges();

    const reopenedCanvasIframe = await getSideCanvasIframe();
    emitBridgeLifecycle(reopenedCanvasIframe.contentWindow!, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    const flushedCalls = findRendererFunctionDispatches('fn-after-close');
    expect(flushedCalls).toHaveLength(1);
    expect(flushedCalls[0][1]).toBe(reopenedCanvasIframe.contentWindow);
  });

  it('drops superseded turn pendingSurfaceRpcs when handleSendToServerAction aborts a prior active turn', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    let turnCount = 0;

    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(
      async function* (_url, _msg, opts) {
        const currentTurn = ++turnCount;
        if (currentTurn <= 2) {
          const surfaceId = `superseded-surf-${currentTurn}`;
          const functionCallId = `fn-superseded-${currentTurn}`;
          yield {
            final: false,
            message: {
              role: 'agent',
              parts: [
                {
                  data: {
                    version: '1.0',
                    createSurface: {
                      surfaceId,
                      catalogId: 'cat-1',
                      components: [{id: 'root', component: 'Text', text: `Turn ${currentTurn}`}],
                    },
                  },
                },
                {
                  data: {
                    version: '1.0',
                    callRendererFunction: {
                      surfaceId,
                      functionCallId,
                      callFunction: {['@call']: 'shouldBeDropped'},
                    },
                  },
                },
              ],
            },
          };
          await new Promise<void>(resolve => {
            if (opts?.abortSignal?.aborted) {
              resolve();
              return;
            }
            opts?.abortSignal?.addEventListener('abort', () => resolve(), {once: true});
          });
          return;
        }

        yield {
          final: true,
          message: {
            role: 'agent',
            parts: [{text: 'Final turn complete.'}],
          },
        };
      },
    );

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('turn 1');
    await inputArea.clickSend();

    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(2);
      expect(await (await history.getMessage(1))?.hasInlineSurface()).toBe(true);
    });
    fixture.detectChanges();

    const iframe1 = await getInlineIframeAt(1);

    // Supersede Turn 1 via handleSendToServerAction before iframe1 finishes rendering
    mockSendToServer$.next({
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      sourceWindow: iframe1.contentWindow!,
      payload: {
        version: '1.0',
        action: {name: 'supersedeAction1'},
      },
    });
    fixture.detectChanges();

    // Wait for Turn 2 (started by handleSendToServerAction) to queue its own surface + RPC
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(4);
      expect(await (await history.getMessage(3))?.hasInlineSurface()).toBe(true);
    });
    fixture.detectChanges();

    const iframe2 = await getInlineIframeAt(1);

    // Supersede Turn 2 via handleSendToServerAction before iframe2 finishes rendering
    mockSendToServer$.next({
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      sourceWindow: iframe2.contentWindow!,
      payload: {
        version: '1.0',
        action: {name: 'supersedeAction2'},
      },
    });
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(6);
      expect(await inputArea.isStreaming()).toBe(false);
      expect(await (await history.getMessage(5))?.getMessageContent()).toContain(
        'Final turn complete.',
      );
    });
    fixture.detectChanges();

    const sendSpy = vi.mocked(mockHostCommunication['sendRenderA2UI'] as ReturnType<typeof vi.fn>);
    sendSpy.mockClear();

    for (const win of [iframe1.contentWindow!, iframe2.contentWindow!]) {
      emitBridgeLifecycle(win, [
        PreviewBridgeMessageType.RENDERER_READY,
        PreviewBridgeMessageType.RENDER_SUCCESS,
      ]);
    }

    expect(findRendererFunctionDispatches('fn-superseded-1')).toHaveLength(0);
    expect(findRendererFunctionDispatches('fn-superseded-2')).toHaveLength(0);
  });

  it('does not flush callRendererFunction on pipelined P1 RENDER_SUCCESS when P2 is still awaiting render', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    let releaseSecondChunk!: () => void;
    const secondChunkGate = new Promise<void>(resolve => {
      releaseSecondChunk = resolve;
    });

    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* () {
      yield {
        final: false,
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                version: '1.0',
                createSurface: {
                  surfaceId: 'pipelined-surf',
                  catalogId: 'cat-1',
                  components: [{id: 'root', component: 'Text', text: 'Step 1'}],
                },
              },
            },
          ],
        },
      };
      await secondChunkGate;
      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                version: '1.0',
                updateDataModel: {surfaceId: 'pipelined-surf', value: {step: 2}},
              },
            },
            {
              data: {
                version: '1.0',
                callRendererFunction: {
                  surfaceId: 'pipelined-surf',
                  functionCallId: 'fn-pipelined-2',
                  callFunction: {['@call']: 'afterP2'},
                },
              },
            },
          ],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('pipelined test');
    await inputArea.clickSend();

    await vi.waitFor(async () => {
      expect(await (await history.getMessage(1))?.hasInlineSurface()).toBe(true);
    });
    fixture.detectChanges();

    const inlineIframe = await getInlineIframeAt(1);
    const sendSpy = vi.mocked(mockHostCommunication['sendRenderA2UI'] as ReturnType<typeof vi.fn>);

    // P1 is dispatched on RENDERER_READY, with no RENDER_SUCCESS yet
    emitBridgeLifecycle(inlineIframe.contentWindow!, [PreviewBridgeMessageType.RENDERER_READY]);

    // P2 + callRendererFunction arrive while P1 is still in-flight (pipelined P1 -> P2)
    releaseSecondChunk();
    await vi.waitFor(async () => {
      expect(await inputArea.isStreaming()).toBe(false);
      expect(
        sendSpy.mock.calls.some(
          c => Array.isArray(c[0]) && c[0].some(i => 'updateDataModel' in (i as object)),
        ),
      ).toBe(true);
    });
    fixture.detectChanges();

    expect(findRendererFunctionDispatches('fn-pipelined-2')).toHaveLength(0);

    // P1 settles first: fn-pipelined-2 MUST remain queued until P2 settles
    emitBridgeLifecycle(inlineIframe.contentWindow!, [PreviewBridgeMessageType.RENDER_SUCCESS]);
    expect(findRendererFunctionDispatches('fn-pipelined-2')).toHaveLength(0);

    // P2 settles: fn-pipelined-2 now flushes to inlineIframe
    emitBridgeLifecycle(inlineIframe.contentWindow!, [PreviewBridgeMessageType.RENDER_SUCCESS]);
    const flushedCalls = findRendererFunctionDispatches('fn-pipelined-2');
    expect(flushedCalls).toHaveLength(1);
    expect(flushedCalls[0][1]).toBe(inlineIframe.contentWindow);
  });

  it('shows pending loading indicator on the new agent message while awaiting the first stream chunk', async () => {
    let releaseResponse!: () => void;
    const responseGate = new Promise<void>(resolve => {
      releaseResponse = resolve;
    });

    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* () {
      await responseGate;
      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [{text: 'Response ready.'}],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('wait for pending indicator');
    await inputArea.clickSend();

    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(2);
      const agentMsg = await history.getMessage(1);
      expect(await agentMsg?.hasPendingIndicator()).toBe(true);
    });

    releaseResponse();
    await vi.waitFor(async () => {
      expect(await inputArea.isStreaming()).toBe(false);
      expect(await (await history.getMessage(1))?.hasPendingIndicator()).toBe(false);
    });
  });

  it('queues a scoped callRendererFunction for a surface moved from inline to Canvas instead of running on the stale inline frame', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* (_url, msg) {
      const text = msg.parts.find(p => p.text)?.text;
      if (text === 'turn 1 inline') {
        yield {
          final: true,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  createSurface: {
                    surfaceId: 'shared-surf',
                    catalogId: 'cat-1',
                    components: [{id: 'root', component: 'Text', text: 'Inline v1'}],
                  },
                },
              },
            ],
          },
        };
        return;
      }

      // Turn 2 reuses shared-surf with a Canvas root (autoOpen: false) and streams a scoped RPC
      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                version: '1.0',
                createSurface: {
                  surfaceId: 'shared-surf',
                  catalogId: 'cat-1',
                  components: [
                    {
                      id: 'root',
                      component: 'Canvas',
                      cardTitle: 'Moved Canvas',
                      autoOpen: false,
                      children: ['c-body'],
                    },
                    {id: 'c-body', component: 'Text', text: 'Canvas v2'},
                  ],
                },
              },
            },
            {
              data: {
                version: '1.0',
                callRendererFunction: {
                  surfaceId: 'shared-surf',
                  functionCallId: 'fn-moved-canvas',
                  callFunction: {['@call']: 'refreshMovedSurface'},
                },
              },
            },
          ],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('turn 1 inline');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await (await history.getMessage(1))?.hasInlineSurface()).toBe(true);
    });
    fixture.detectChanges();

    const inlineIframe = await getInlineIframeAt(1);
    emitBridgeLifecycle(inlineIframe.contentWindow!, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    const sendSpy = mockHostCommunication.sendRenderA2UI;
    sendSpy.mockClear();

    await inputArea.setInputValue('turn 2 canvas');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(4);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    fixture.detectChanges();

    // Canvas is still closed; must NOT run on Turn 1's mounted inline frame
    expect(findRendererFunctionDispatches('fn-moved-canvas')).toHaveLength(0);

    // Open Canvas from Turn 2's card and let it render
    const turn2Msg = await history.getMessage(3);
    await turn2Msg!.clickOpenCanvas();
    fixture.detectChanges();
    expect(await harness.hasSideCanvas()).toBe(true);

    const canvasIframe = await getSideCanvasIframe();
    emitBridgeLifecycle(canvasIframe.contentWindow!, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    const flushed = findRendererFunctionDispatches('fn-moved-canvas');
    expect(flushed).toHaveLength(1);
    expect(flushed[0][1]).toBe(canvasIframe.contentWindow);
  });

  it('clears trackedFrames on renderer URL switch and same-URL reload so RPCs wait for the new document to render', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* (_url, msg) {
      const text = msg.parts.find(p => p.text)?.text;
      if (text === 'initial inline') {
        yield {
          final: true,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  createSurface: {
                    surfaceId: 'reload-surf',
                    catalogId: 'cat-1',
                    components: [{id: 'root', component: 'Text', text: 'Initial'}],
                  },
                },
              },
            ],
          },
        };
        return;
      }

      if (text === 'rpc after switch') {
        yield {
          final: true,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  callRendererFunction: {
                    surfaceId: 'reload-surf',
                    functionCallId: 'fn-after-switch',
                    callFunction: {['@call']: 'pingAfterSwitch'},
                  },
                },
              },
            ],
          },
        };
        return;
      }

      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                version: '1.0',
                callRendererFunction: {
                  surfaceId: 'reload-surf',
                  functionCallId: 'fn-after-reload',
                  callFunction: {['@call']: 'pingAfterReload'},
                },
              },
            },
          ],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('initial inline');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await (await history.getMessage(1))?.hasInlineSurface()).toBe(true);
    });
    fixture.detectChanges();

    const msgHarness = await history.getMessage(1);
    const inlineFrameHarness = await msgHarness!.getInlineFrame();
    const iframeTestEl = await inlineFrameHarness!.getIframe();
    const inlineIframe = TestbedHarnessEnvironment.getNativeElement(
      iframeTestEl!,
    ) as HTMLIFrameElement;
    const guestWindow = inlineIframe.contentWindow!;
    // Real browsers keep the same WindowProxy identity across navigations/reloads
    vi.spyOn(inlineIframe, 'contentWindow', 'get').mockReturnValue(guestWindow);
    showGuestDocument(inlineIframe, 'renderer');

    await iframeTestEl!.dispatchEvent('load');
    emitBridgeLifecycle(guestWindow, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    // 1. Renderer URL switch on the same WindowProxy
    const sendSpy = mockHostCommunication.sendRenderA2UI;
    sendSpy.mockClear();

    mockResolvedUrlSignal.set('http://localhost:4200/other-renderer');
    fixture.detectChanges();

    await inputArea.setInputValue('rpc after switch');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(4);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    fixture.detectChanges();

    // Must NOT send the RPC before the new document renders createSurface
    expect(findRendererFunctionDispatches('fn-after-switch').length).toBe(0);

    await iframeTestEl!.dispatchEvent('load');
    emitBridgeLifecycle(guestWindow, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    const afterSwitchCalls = findRendererFunctionDispatches('fn-after-switch');
    expect(afterSwitchCalls.length).toBe(1);
    expect(afterSwitchCalls[0][1] === guestWindow).toBe(true);

    // 2. Same-URL reload on the same WindowProxy
    sendSpy.mockClear();
    await iframeTestEl!.dispatchEvent('load');
    fixture.detectChanges();

    await inputArea.setInputValue('rpc after reload');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(6);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    fixture.detectChanges();

    expect(findRendererFunctionDispatches('fn-after-reload').length).toBe(0);

    emitBridgeLifecycle(guestWindow, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    const afterReloadCalls = findRendererFunctionDispatches('fn-after-reload');
    expect(afterReloadCalls.length).toBe(1);
    expect(afterReloadCalls[0][1] === guestWindow).toBe(true);
  });

  it('queues scoped and unscoped Canvas RPCs for turn 2 instead of running on turn 1 open Canvas snapshot', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* (_url, msg) {
      const text = msg.parts.find(p => p.text)?.text;
      if (text === 'turn 1 canvas') {
        yield {
          final: true,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  createSurface: {
                    surfaceId: 'surf-canvas',
                    catalogId: 'cat-1',
                    components: [
                      {
                        id: 'root',
                        component: 'Canvas',
                        cardTitle: 'Canvas v1',
                        autoOpen: true,
                        children: ['t1'],
                      },
                      {id: 't1', component: 'Text', text: 'Snapshot v1'},
                    ],
                  },
                },
              },
            ],
          },
        };
        return;
      }

      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                version: '1.0',
                createSurface: {
                  surfaceId: 'surf-canvas',
                  catalogId: 'cat-1',
                  components: [
                    {
                      id: 'root',
                      component: 'Canvas',
                      cardTitle: 'Canvas v2',
                      autoOpen: false,
                      children: ['t2'],
                    },
                    {id: 't2', component: 'Text', text: 'Snapshot v2'},
                  ],
                },
              },
            },
            {
              data: {
                version: '1.0',
                callRendererFunction: {
                  surfaceId: 'surf-canvas',
                  functionCallId: 'fn-canvas-scoped-v2',
                  callFunction: {['@call']: 'updateChart'},
                },
              },
            },
            {
              data: {
                version: '1.0',
                callRendererFunction: {
                  functionCallId: 'fn-canvas-unscoped-v2',
                  callFunction: {['@call']: 'pingCanvas'},
                },
              },
            },
          ],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();

    // Turn 1 opens and renders Canvas v1
    await inputArea.setInputValue('turn 1 canvas');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await harness.hasSideCanvas()).toBe(true);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    fixture.detectChanges();

    const canvasIframe = await getSideCanvasIframe();
    emitBridgeLifecycle(canvasIframe.contentWindow!, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    const sendSpy = mockHostCommunication.sendRenderA2UI;
    sendSpy.mockClear();

    // Turn 2 updates surf-canvas (autoOpen: false) and streams scoped + unscoped RPCs while Turn 1 Canvas is open
    await inputArea.setInputValue('turn 2 canvas');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(4);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    fixture.detectChanges();

    // Neither RPC may run against Turn 1's older open Canvas snapshot
    expect(findRendererFunctionDispatches('fn-canvas-scoped-v2')).toHaveLength(0);
    expect(findRendererFunctionDispatches('fn-canvas-unscoped-v2')).toHaveLength(0);

    // User opens Turn 2's Canvas card and it finishes rendering -> both RPCs flush
    const turn2Msg = await history.getMessage(3);
    await turn2Msg!.clickOpenCanvas();
    fixture.detectChanges();

    emitBridgeLifecycle(canvasIframe.contentWindow!, [PreviewBridgeMessageType.RENDER_SUCCESS]);

    expect(findRendererFunctionDispatches('fn-canvas-scoped-v2')).toHaveLength(1);
    expect(findRendererFunctionDispatches('fn-canvas-unscoped-v2')).toHaveLength(1);
  });

  it('flushes queued unscoped RPC for a surface-less turn 2 once reloading turn 1 inline frame renders', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* (_url, msg) {
      const text = msg.parts.find(p => p.text)?.text;
      if (text === 'turn 1 inline') {
        yield {
          final: true,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  createSurface: {
                    surfaceId: 'surf-reload-unscoped',
                    catalogId: 'cat-1',
                    components: [{id: 'root', component: 'Text', text: 'Turn 1'}],
                  },
                },
              },
            ],
          },
        };
        return;
      }

      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {text: 'Calling existing surface...'},
            {
              data: {
                version: '1.0',
                callRendererFunction: {
                  functionCallId: 'fn-turn2-unscoped',
                  callFunction: {['@call']: 'focusExisting'},
                },
              },
            },
          ],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();

    await inputArea.setInputValue('turn 1 inline');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await (await history.getMessage(1))?.hasInlineSurface()).toBe(true);
    });
    fixture.detectChanges();

    const msgHarness = await history.getMessage(1);
    const inlineFrameHarness = await msgHarness!.getInlineFrame();
    const iframeTestEl = await inlineFrameHarness!.getIframe();
    const inlineIframe = TestbedHarnessEnvironment.getNativeElement(
      iframeTestEl!,
    ) as HTMLIFrameElement;
    const guestWindow = inlineIframe.contentWindow!;
    vi.spyOn(inlineIframe, 'contentWindow', 'get').mockReturnValue(guestWindow);
    showGuestDocument(inlineIframe, 'renderer');

    await iframeTestEl!.dispatchEvent('load');
    emitBridgeLifecycle(guestWindow, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    // Trigger same-URL reload on Turn 1's inline frame so it becomes unready
    const sendSpy = mockHostCommunication.sendRenderA2UI;
    sendSpy.mockClear();
    await iframeTestEl!.dispatchEvent('load');
    fixture.detectChanges();

    // Turn 2 has no surface of its own and emits an unscoped callRendererFunction while Turn 1 reloads
    await inputArea.setInputValue('turn 2 unscoped');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(4);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    fixture.detectChanges();

    expect(findRendererFunctionDispatches('fn-turn2-unscoped')).toHaveLength(0);

    // Turn 1's inline frame finishes reloading -> Turn 2's unscoped RPC flushes to Turn 1's window
    emitBridgeLifecycle(guestWindow, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    const flushed = findRendererFunctionDispatches('fn-turn2-unscoped');
    expect(flushed).toHaveLength(1);
    expect(flushed[0][1] === guestWindow).toBe(true);
  });

  it('does not flush an inline message unscoped RPC to an unrelated canvas window before the inline surface dispatches', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* (_url, msg) {
      const text = msg.parts.find(p => p.text)?.text;
      if (text === 'canvas turn') {
        yield {
          final: true,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  createSurface: {
                    surfaceId: 'canvas-surf-0',
                    catalogId: 'cat-1',
                    components: [
                      {
                        id: 'root',
                        component: 'Canvas',
                        cardTitle: 'Canvas 0',
                        children: ['c0-text'],
                      },
                      {id: 'c0-text', component: 'Text', text: 'Canvas Zero'},
                    ],
                  },
                },
              },
            ],
          },
        };
        return;
      }

      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                version: '1.0',
                createSurface: {
                  surfaceId: 'inline-surf-1',
                  catalogId: 'cat-1',
                  components: [{id: 'root', component: 'Text', text: 'Inline One'}],
                },
              },
            },
            {
              data: {
                version: '1.0',
                callRendererFunction: {
                  functionCallId: 'fn-unscoped-inline-1',
                  callFunction: {['@call']: 'focusInput'},
                },
              },
            },
          ],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('canvas turn');
    await inputArea.clickSend();
    await vi.waitFor(async () => expect(await harness.hasSideCanvas()).toBe(true));
    fixture.detectChanges();

    await inputArea.setInputValue('inline turn with unscoped rpc');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(4);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    fixture.detectChanges();

    mockHostCommunication.sendRenderA2UI.mockClear();

    const canvasIframe = await getSideCanvasIframe();

    // Canvas dispatches and renders before the second message's inline GuestFrame renders
    emitBridgeLifecycle(canvasIframe.contentWindow!, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    expect(findRendererFunctionDispatches('fn-unscoped-inline-1')).toHaveLength(0);

    // Once the inline frame announces RENDERER_READY and completes rendering (RENDER_SUCCESS), the queued RPC flushes to it
    const inlineIframe = await getInlineIframeAt();

    emitBridgeLifecycle(inlineIframe.contentWindow!, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    const flushedCalls = findRendererFunctionDispatches('fn-unscoped-inline-1');
    expect(flushedCalls).toHaveLength(1);
    expect(flushedCalls[0][1]).toBe(inlineIframe.contentWindow);
  });

  it('does not dispatch an unscoped RPC for a non-auto-opened canvas-B artifact to an already-open canvas-A frame', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* (_url, msg) {
      const text = msg.parts.find(p => p.text)?.text;
      if (text === 'open canvas A') {
        yield {
          final: true,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  createSurface: {
                    surfaceId: 'canvas-A',
                    catalogId: 'cat-1',
                    components: [
                      {id: 'root', component: 'Canvas', cardTitle: 'Canvas A', children: ['ta']},
                      {id: 'ta', component: 'Text', text: 'Alpha'},
                    ],
                  },
                },
              },
            ],
          },
        };
        return;
      }

      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                version: '1.0',
                createSurface: {
                  surfaceId: 'canvas-B',
                  catalogId: 'cat-1',
                  components: [
                    {
                      id: 'root',
                      component: 'Canvas',
                      cardTitle: 'Canvas B',
                      autoOpen: false,
                      children: ['tb'],
                    },
                    {id: 'tb', component: 'Text', text: 'Beta'},
                  ],
                },
              },
            },
            {
              data: {
                version: '1.0',
                callRendererFunction: {
                  functionCallId: 'fn-unscoped-canvas-b',
                  callFunction: {['@call']: 'focusBeta'},
                },
              },
            },
          ],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();
    await inputArea.setInputValue('open canvas A');
    await inputArea.clickSend();
    await vi.waitFor(async () => expect(await harness.hasSideCanvas()).toBe(true));
    fixture.detectChanges();

    const canvasIframe = await getSideCanvasIframe();
    emitBridgeLifecycle(canvasIframe.contentWindow!, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    mockHostCommunication.sendRenderA2UI.mockClear();

    await inputArea.setInputValue('non-auto-open canvas B with unscoped rpc');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(4);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    fixture.detectChanges();

    // canvas-B did not auto-open so canvas-A is still rendered; fn-unscoped-canvas-b must NOT fire to canvas-A
    expect(findRendererFunctionDispatches('fn-unscoped-canvas-b')).toHaveLength(0);

    // Opening canvas-B from Turn 2's card and rendering it flushes fn-unscoped-canvas-b
    const msgB = await history.getMessage(3);
    await msgB!.clickOpenCanvas();
    fixture.detectChanges();
    emitBridgeLifecycle(canvasIframe.contentWindow!, [PreviewBridgeMessageType.RENDER_SUCCESS]);

    const flushedCalls = findRendererFunctionDispatches('fn-unscoped-canvas-b');
    expect(flushedCalls).toHaveLength(1);
    expect(flushedCalls[0][1]).toBe(canvasIframe.contentWindow);
  });

  it('keeps an open Turn 1 Canvas intact when Turn 2 arrives with autoOpen false and the same Canvas id on a different surface', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* (_url, msg) {
      const text = msg.parts.find(p => p.text)?.text;
      const turn = text === 'turn one' ? 1 : 2;
      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                version: '1.0',
                createSurface: {
                  surfaceId: `turn-${turn}`,
                  catalogId: 'cat-1',
                  components: [
                    {id: 'root', component: 'Column', children: ['inline_text', 'canvas']},
                    {id: 'inline_text', component: 'Text', text: `Inline ${turn}`},
                    {
                      id: 'canvas',
                      component: 'Canvas',
                      cardTitle: `Turn ${turn} details`,
                      autoOpen: false,
                      children: ['canvas_text'],
                    },
                    {id: 'canvas_text', component: 'Text', text: `Canvas ${turn}`},
                  ],
                },
              },
            },
          ],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();

    await inputArea.setInputValue('turn one');
    await inputArea.clickSend();
    await vi.waitFor(async () => expect(await history.getMessageCount()).toBe(2));
    fixture.detectChanges();

    const turn1Msg = await history.getMessage(1);
    await turn1Msg!.clickOpenCanvas();
    fixture.detectChanges();

    const canvasIframe = await getSideCanvasIframe();
    emitBridgeLifecycle(canvasIframe.contentWindow!, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);
    mockHostCommunication.sendRenderA2UI.mockClear();

    await inputArea.setInputValue('turn two');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(4);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    fixture.detectChanges();

    const dispatchesToCanvasAfterTurn2 = mockHostCommunication.sendRenderA2UI.mock.calls.filter(
      call => call[1] === canvasIframe || call[1] === canvasIframe.contentWindow,
    );
    expect(dispatchesToCanvasAfterTurn2).toHaveLength(0);

    const turn2Msg = await history.getMessage(3);
    await turn2Msg!.clickOpenCanvas();
    fixture.detectChanges();

    const dispatchesToCanvasAfterClick = mockHostCommunication.sendRenderA2UI.mock.calls.filter(
      call => call[1] === canvasIframe || call[1] === canvasIframe.contentWindow,
    );
    expect(dispatchesToCanvasAfterClick).toHaveLength(1);
    expect(
      (dispatchesToCanvasAfterClick[0][0] as Array<{createSurface?: {surfaceId?: string}}>)[0]
        ?.createSurface?.surfaceId,
    ).toBe('turn-2');
  });

  it('keeps the open Turn 2 Canvas pinned during repartitioning when two turns share the same Canvas id and surfaceId', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* (_url, msg) {
      const text = msg.parts.find(p => p.text)?.text;
      const turn = text === 'turn one' ? 1 : 2;
      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                version: '1.0',
                createSurface: {
                  surfaceId: 'surf-shared',
                  catalogId: 'cat-1',
                  components: [
                    {id: 'root', component: 'Column', children: ['canvas']},
                    {
                      id: 'canvas',
                      component: 'Canvas',
                      cardTitle: `Turn ${turn} canvas`,
                      autoOpen: false,
                      children: ['canvas_text'],
                    },
                    {id: 'canvas_text', component: 'Text', text: `Canvas ${turn}`},
                  ],
                },
              },
            },
          ],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();

    await inputArea.setInputValue('turn one');
    await inputArea.clickSend();
    await vi.waitFor(async () => expect(await history.getMessageCount()).toBe(2));

    await inputArea.setInputValue('turn two');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(4);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    fixture.detectChanges();

    // Open Turn 2's Canvas artifact
    const turn2Msg = await history.getMessage(3);
    await turn2Msg!.clickOpenCanvas();
    fixture.detectChanges();
    mockHostCommunication.sendRenderA2UI.mockClear();

    // Trigger catalog re-partitioning -> Turn 2 Canvas must remain active, not revert to Turn 1
    mockActiveCatalogSignal.set({
      catalogId: 'cat-1',
      name: 'Cat 1',
      components: {
        Canvas: {type: 'object'},
        Column: {type: 'object'},
        Text: {type: 'object'},
      },
    } as unknown as Catalog);
    fixture.detectChanges();

    expect(await (await history.getMessage(1))!.isCanvasActive()).toBe(false);
    expect(await (await history.getMessage(3))!.isCanvasActive()).toBe(true);
  });

  it('ignores deleted surfaceIds in Canvas matching and keeps live callAgentFunction across same-document RENDER_ERROR', async () => {
    mockActiveProtocolVersionSignal.set('v1.0');
    let releaseRpc!: () => void;
    const rpcGate = new Promise<void>(resolve => {
      releaseRpc = resolve;
    });
    let rpcAborted = false;

    vi.mocked(mockA2aTransport.sendMessageStream!).mockImplementation(async function* (
      _url,
      msg,
      opts?: {abortSignal?: AbortSignal},
    ) {
      const hasRpc = msg.parts.some(p => p.data && 'callAgentFunction' in p.data);
      if (hasRpc) {
        opts?.abortSignal?.addEventListener('abort', () => {
          rpcAborted = true;
        });
        await rpcGate;
        yield {
          final: true,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  agentFunctionResponse: {
                    functionCallId: 'fn-survive-render-err',
                    value: {survived: true},
                  },
                },
              },
            ],
          },
        };
        return;
      }

      const text = msg.parts.find(p => p.text)?.text;
      if (text === 'turn one') {
        yield {
          final: true,
          message: {
            role: 'agent',
            parts: [
              {
                data: {
                  version: '1.0',
                  createSurface: {
                    surfaceId: 'surf-old',
                    catalogId: 'cat-1',
                    components: [
                      {
                        id: 'root',
                        component: 'Canvas',
                        cardTitle: 'Old Canvas',
                        autoOpen: true,
                        children: ['t1'],
                      },
                      {id: 't1', component: 'Text', text: 'Old Surface'},
                    ],
                  },
                },
              },
            ],
          },
        };
        return;
      }

      // Turn 2 creates and deletes surf-old, leaving only surf-live active
      yield {
        final: true,
        message: {
          role: 'agent',
          parts: [
            {
              data: {
                version: '1.0',
                createSurface: {
                  surfaceId: 'surf-old',
                  catalogId: 'cat-1',
                  components: [
                    {
                      id: 'root',
                      component: 'Canvas',
                      cardTitle: 'Turn 2',
                      autoOpen: false,
                      children: ['t2'],
                    },
                    {id: 't2', component: 'Text', text: 'Deleted'},
                  ],
                },
              },
            },
            {data: {version: '1.0', deleteSurface: {surfaceId: 'surf-old'}}},
            {
              data: {
                version: '1.0',
                createSurface: {
                  surfaceId: 'surf-live',
                  catalogId: 'cat-1',
                  components: [
                    {
                      id: 'root-live',
                      component: 'Canvas',
                      cardTitle: 'Live',
                      autoOpen: false,
                      children: ['t3'],
                    },
                    {id: 't3', component: 'Text', text: 'Live Surface'},
                  ],
                },
              },
            },
          ],
        },
      };
    });

    const history = await harness.getHistory();
    const inputArea = await harness.getInputArea();

    await inputArea.setInputValue('turn one');
    await inputArea.clickSend();
    await vi.waitFor(async () => expect(await harness.hasSideCanvas()).toBe(true));
    fixture.detectChanges();

    const canvasIframe = await getSideCanvasIframe();
    const canvasWindow = canvasIframe.contentWindow!;
    emitBridgeLifecycle(canvasWindow, [
      PreviewBridgeMessageType.RENDERER_READY,
      PreviewBridgeMessageType.RENDER_SUCCESS,
    ]);

    // Turn 2 streams -> Turn 1 open Canvas stays intact (surf-old was deleted in Turn 2)
    mockHostCommunication.sendRenderA2UI.mockClear();
    await inputArea.setInputValue('turn two');
    await inputArea.clickSend();
    await vi.waitFor(async () => {
      expect(await history.getMessageCount()).toBe(4);
      expect(await inputArea.isStreaming()).toBe(false);
    });
    expect(await (await history.getMessage(1))!.isCanvasActive()).toBe(true);
    expect(await (await history.getMessage(3))!.isCanvasActive()).toBe(false);
    expect(
      mockHostCommunication.sendRenderA2UI.mock.calls.filter(
        call => call[1] === canvasIframe || call[1] === canvasWindow,
      ),
    ).toHaveLength(0);

    // Start in-flight callAgentFunction from canvasWindow, then emit same-document RENDER_ERROR
    mockCallAgentFunction$.next({
      sourceWindow: canvasWindow,
      origin: 'http://localhost:3000',
      timestamp: Date.now(),
      payload: {
        version: '1.0',
        callAgentFunction: {
          surfaceId: 'surf-old',
          functionCallId: 'fn-survive-render-err',
          callFunction: {['@call']: 'slowOp'},
        },
      },
    });
    await vi.waitFor(() =>
      expect(vi.mocked(mockA2aTransport.sendMessageStream!)).toHaveBeenCalledTimes(3),
    );

    emitBridgeLifecycle(canvasWindow, [PreviewBridgeMessageType.RENDER_ERROR]);
    fixture.detectChanges();
    expect(rpcAborted).toBe(false);

    releaseRpc();
    await vi.waitFor(() =>
      expect(mockHostCommunication.sendRenderA2UI).toHaveBeenCalledWith(
        [
          {
            version: '1.0',
            agentFunctionResponse: {
              functionCallId: 'fn-survive-render-err',
              value: {survived: true},
            },
          },
        ],
        canvasWindow,
      ),
    );
  });
});
