/**
 * @license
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

import {ThemePreference, type A2uiProtocolVersion} from 'a2ui-bridge';
import {TestBed} from '@angular/core/testing';
import {
  createEnvironmentInjector,
  EnvironmentInjector,
  signal,
  type WritableSignal,
} from '@angular/core';
import {describe, it, expect, beforeEach, vi} from 'vitest';
import {RendererSelection} from '../renderer-selection/renderer-selection';
import {RendererTool} from '../renderer-selection/renderer-tool';
import {ChatCoordinator} from './chat-coordinator';
import {ChatErrorFormatterService} from '../chat-error-formatter/chat-error-formatter.service';
import {CatalogManagement} from '../../storage/catalog-management/catalog-management';
import {
  createFakeCatalogManagement,
  type FakeCatalogManagement,
} from '../../storage/catalog-management/testing/catalog-management-fake';
import {CAR_BOOKING} from '../chat-service/initial-draft';
import {Catalog, CatalogJson} from '../../storage/models/catalog-storage.model';
import {ChatState, LlmLogEntry, LlmLogType} from '../chat-state/chat-state';
import {ComponentComment, ComponentComments} from '../component-comments/component-comments';
import {
  AppConfigProvider,
  EnvMode,
  AuthType,
} from '../../settings/app-config-provider/app-config-provider';
import {StateSync} from '../state-sync/state-sync';
import {
  LlmClient,
  LlmMessage,
  LlmResponse,
  LlmRequestOptions,
  LlmStreamResponse,
  LlmToolDefinition,
  MessageRole,
  CANCEL_ERROR_NAME,
} from '../llm-client/llm-client';
import {PipelineStatus} from '../pipeline-status/pipeline-status';
import {PromptTurnType, UsageTrackingService} from '../../usage-tracking/usage-tracking.service';
import {NoopUsageTrackingService} from '../../usage-tracking/noop-usage-tracking.service';

class MockAppConfigProvider {
  readonly rendererUrl = signal<string>('http://localhost:4200/preview');
  readonly geminiApiKey = signal<string>('sample-api-key');
  readonly envMode = signal(EnvMode.STANDALONE);
  readonly authType = signal(AuthType.THIRD_PARTY);
  readonly themePreference = signal<ThemePreference>(ThemePreference.LIGHT);
  setRendererUrl = vi.fn((url: string) => {
    this.rendererUrl.set(url);
  });
  setGeminiApiKey = vi.fn((key: string) => {
    this.geminiApiKey.set(key);
  });
  setForcedAuthMode = vi.fn();
  setThemePreference = vi.fn((theme: ThemePreference) => {
    this.themePreference.set(theme);
  });
  flushConfig = vi.fn();
}

class MockChatState {
  readonly chatHistory = signal<LlmMessage[]>([]);
  readonly pipelineStatus = signal<PipelineStatus>(PipelineStatus.IDLE);
  readonly isProgrammaticStreamActive = signal<boolean>(false);
  readonly latestLlmLog = signal<LlmLogEntry | null>(null);
  readonly llmHistory = signal<LlmLogEntry[]>([]);

  setChatHistory(history: LlmMessage[]) {
    this.chatHistory.set(history);
  }
  updateChatHistory(updater: (history: LlmMessage[]) => LlmMessage[]) {
    this.chatHistory.update(updater);
  }
  setPipelineStatus(status: PipelineStatus) {
    this.pipelineStatus.set(status);
  }
  setProgrammaticStreamActive(active: boolean) {
    this.isProgrammaticStreamActive.set(active);
  }
  pushAppError = vi.fn();
  addRawLlmLog(type: LlmLogType, payload: unknown): void {
    const entry: LlmLogEntry = {type, timestamp: Date.now(), payload};
    this.latestLlmLog.set(entry);
    this.llmHistory.update(history => [...history, entry].slice(-50));
  }
  clearRawLlmHistory(): void {
    this.latestLlmLog.set(null);
    this.llmHistory.set([]);
  }
}

class MockStateSync {
  readonly activeDraftSignal = signal<string>('Initial draft text');
  readonly activeDraft = this.activeDraftSignal.asReadonly();
  readonly sessionResetNonce = signal(0);
  readonly externalDraftNonce = signal(0);
  syncActiveDraftToHistory = vi.fn();
  commitLayoutFromLlm = vi.fn((val: string) => {
    this.activeDraftSignal.set(val);
  });
  flushDraft = vi.fn(() => {
    this.activeDraftSignal.set('Initial draft text');
  });
  resetToBlankDraft = vi.fn(() => {
    this.activeDraftSignal.set(
      '[{"version":"v0.9","createSurface":{"surfaceId":"sample-surface","catalogId":"basic"}}]',
    );
    this.sessionResetNonce.update(n => n + 1);
  });
  hydrateActiveDraft = vi.fn(() => this.activeDraftSignal());
  hasEditedDraft = vi.fn(() => false);
}

async function* createMockStream(chunks: string[]): AsyncIterable<LlmResponse> {
  for (const content of chunks) {
    yield {content};
  }
}

/**
 * A response that streams nothing until it's cancelled, then fails the way the real client
 * does: its content stream and `complete` both reject with an error named
 * CANCEL_ERROR_NAME.
 */
function createStreamAwaitingCancel() {
  let markStarted!: () => void;
  const started = new Promise<void>(resolve => {
    markStarted = resolve;
  });
  let rejectCancelled!: (err: Error) => void;
  const cancelled = new Promise<never>((_, reject) => {
    rejectCancelled = reject;
  });
  // As in the real client: once the content stream fails, nobody awaits `complete`.
  cancelled.catch(() => {});
  const cancel = vi.fn(() => {
    const err = new Error('Cancelled');
    err.name = CANCEL_ERROR_NAME;
    rejectCancelled(err);
  });
  const response: LlmStreamResponse = {
    contentStream: {
      async *[Symbol.asyncIterator]() {
        markStarted();
        await cancelled;
      },
    },
    complete: cancelled,
    cancel,
  };
  return {response, started, cancel};
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T | PromiseLike<T>): void;
  reject(reason?: unknown): void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return {promise, resolve, reject};
}

function createControlledStream() {
  const queued: LlmResponse[] = [];
  let waiting:
    | {
        resolve(result: IteratorResult<LlmResponse>): void;
        reject(reason?: unknown): void;
      }
    | undefined;
  let finished = false;

  const contentStream: AsyncIterable<LlmResponse> = {
    [Symbol.asyncIterator]() {
      return {
        next(): Promise<IteratorResult<LlmResponse>> {
          if (queued.length > 0) {
            return Promise.resolve({value: queued.shift()!, done: false});
          }
          if (finished) {
            return Promise.resolve({value: undefined, done: true});
          }
          return new Promise<IteratorResult<LlmResponse>>((resolve, reject) => {
            waiting = {resolve, reject};
          });
        },
      };
    },
  };

  return {
    contentStream,
    push(content: string) {
      if (waiting) {
        const waiter = waiting;
        waiting = undefined;
        waiter.resolve({value: {content}, done: false});
      } else {
        queued.push({content});
      }
    },
    fail(reason: unknown) {
      if (waiting) {
        const waiter = waiting;
        waiting = undefined;
        waiter.reject(reason);
      }
    },
    finish() {
      finished = true;
      if (waiting) {
        const waiter = waiting;
        waiting = undefined;
        waiter.resolve({value: undefined, done: true});
      }
    },
  };
}

class MockLlmClient {
  chat = vi.fn();
  chatStream = vi.fn(
    async (messages: LlmMessage[], options?: LlmRequestOptions): Promise<LlmStreamResponse> => {
      const contentStream = createMockStream([
        '{"version": "v0.9", "createSurface": {"surfaceId": "s1", ' + '"catalogId": "basic"}}\n',
      ]);
      const complete = Promise.resolve(
        '{"version": "v0.9", "createSurface": {"surfaceId": "s1", ' + '"catalogId": "basic"}}\n',
      );
      return {contentStream, complete};
    },
  );
}

describe('ChatCoordinator Pipeline & State Integration', () => {
  let service: ChatCoordinator;
  let chatStateMock: MockChatState;
  let activeCatalogSignal: WritableSignal<Catalog | null>;
  let activeCatalogsSignal: WritableSignal<CatalogJson[]>;
  let activeProtocolVersionSignal: WritableSignal<A2uiProtocolVersion>;
  let catalogManagementMock: FakeCatalogManagement;
  let configProviderMock: MockAppConfigProvider;
  let stateSyncMock: MockStateSync;
  let llmClientMock: MockLlmClient;
  const rendererTool = {
    definition: vi.fn<() => LlmToolDefinition | null>(() => ({
      name: 'switchRenderer',
      description: 'Switch renderer',
      parametersJsonSchema: {type: 'object'},
    })),
    rendererFor: vi.fn(),
  };
  const rendererSelection = {
    selectRenderer: vi.fn<(id: string, signal: AbortSignal) => Promise<void>>(),
  };

  beforeEach(() => {
    TestBed.resetTestingModule();
    rendererSelection.selectRenderer.mockReset();
    rendererTool.rendererFor.mockReset().mockReturnValue({
      id: 'slack',
      name: 'Slack',
      rendererUrl: 'samples/react-slack-catalog/',
      readOnly: true,
    });
    activeCatalogSignal = signal<Catalog | null>(null);
    activeCatalogsSignal = signal<CatalogJson[]>([]);
    activeProtocolVersionSignal = signal<A2uiProtocolVersion>('v0.9');
    catalogManagementMock = createFakeCatalogManagement({
      activeCatalog: activeCatalogSignal,
      activeCatalogs: activeCatalogsSignal,
      activeProtocolVersion: activeProtocolVersionSignal,
    });
    TestBed.configureTestingModule({
      providers: [
        ChatCoordinator,
        {provide: RendererTool, useValue: rendererTool},
        {provide: RendererSelection, useValue: rendererSelection},
        {provide: ChatState, useClass: MockChatState},
        {
          provide: CatalogManagement,
          useValue: catalogManagementMock,
        },
        {provide: AppConfigProvider, useClass: MockAppConfigProvider},
        {provide: StateSync, useClass: MockStateSync},
        {provide: LlmClient, useClass: MockLlmClient},
        {provide: UsageTrackingService, useClass: NoopUsageTrackingService},
      ],
    });

    service = TestBed.inject(ChatCoordinator);
    chatStateMock = TestBed.inject(ChatState) as unknown as MockChatState;
    configProviderMock = TestBed.inject(AppConfigProvider) as unknown as MockAppConfigProvider;
    stateSyncMock = TestBed.inject(StateSync) as unknown as MockStateSync;
    llmClientMock = TestBed.inject(LlmClient) as unknown as MockLlmClient;

    // Eagerly execute initial constructor tracking effects skips
    TestBed.tick();
  });

  function toolStream(): LlmStreamResponse {
    return {
      contentStream: (async function* () {
        yield {content: '', toolCalls: [{name: 'switchRenderer', args: {rendererId: 'slack'}}]};
      })(),
      complete: Promise.resolve(''),
    };
  }

  it('switches renderers for a tool call and regenerates the same request with the new catalog', async () => {
    activeCatalogSignal.set({
      catalogId: 'basic',
      components: {Text: {type: 'object'}},
    });
    const changed = createDeferred<void>();
    const ready = createDeferred<void>();
    rendererSelection.selectRenderer.mockImplementation(async () => {
      configProviderMock.rendererUrl.set('samples/react-slack-catalog/');
      TestBed.tick();
      changed.resolve();
      await ready.promise;
      activeCatalogSignal.set({
        catalogId: 'slack-catalog',
        components: {Text: {type: 'object'}},
      });
    });
    llmClientMock.chatStream.mockResolvedValueOnce(toolStream());
    const submission = service.submitPrompt('Create a Slack approval message', [
      {name: 'notes.txt', mimeType: 'text/plain', data: 'bm90ZXM='},
    ]);
    await changed.promise;
    expect(chatStateMock.isProgrammaticStreamActive()).toBe(true);
    expect(llmClientMock.chatStream).toHaveBeenCalledTimes(1);
    ready.resolve();
    await submission;
    expect(rendererSelection.selectRenderer).toHaveBeenCalledOnce();
    expect(llmClientMock.chatStream).toHaveBeenCalledTimes(2);
    const [messages, options] = llmClientMock.chatStream.mock.calls[1];
    expect(messages[0].content).toContain('slack-catalog');
    expect(
      messages.some(
        m =>
          m.content === 'Create a Slack approval message' &&
          m.attachments?.[0].name === 'notes.txt',
      ),
    ).toBe(true);
    expect(options).toBeUndefined();
    expect(stateSyncMock.flushDraft).toHaveBeenCalledOnce();
    expect(stateSyncMock.commitLayoutFromLlm).toHaveBeenCalledOnce();
    expect(chatStateMock.isProgrammaticStreamActive()).toBe(false);
  });

  it('does not generate after cancellation during a renderer handshake', async () => {
    const started = createDeferred<void>();
    rendererSelection.selectRenderer.mockImplementation(async (_id, signal) => {
      started.resolve();
      await new Promise<void>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), {once: true}),
      );
    });
    llmClientMock.chatStream.mockResolvedValueOnce(toolStream());
    const submission = service.submitPrompt('Create a Slack message');
    await started.promise;
    service.cancelActiveStream();
    await submission;
    expect(llmClientMock.chatStream).toHaveBeenCalledTimes(1);
    expect(stateSyncMock.commitLayoutFromLlm).not.toHaveBeenCalled();
    expect(chatStateMock.isProgrammaticStreamActive()).toBe(false);
  });

  it('reports a failed renderer switch without generating against the previous catalog', async () => {
    rendererSelection.selectRenderer.mockRejectedValue(new Error('Slack renderer did not load'));
    llmClientMock.chatStream.mockResolvedValueOnce(toolStream());
    await service.submitPrompt('Create a Slack message');
    expect(llmClientMock.chatStream).toHaveBeenCalledTimes(1);
    expect(stateSyncMock.commitLayoutFromLlm).not.toHaveBeenCalled();
    expect(chatStateMock.chatHistory().some(m => m.role === MessageRole.ERROR)).toBe(true);
    expect(chatStateMock.isProgrammaticStreamActive()).toBe(false);
  });

  it('an unrelated renderer change still cancels a pending tool turn', async () => {
    const started = createDeferred<void>();
    rendererSelection.selectRenderer.mockImplementation(async (_id, signal) => {
      started.resolve();
      await new Promise<void>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), {once: true}),
      );
    });
    llmClientMock.chatStream.mockResolvedValueOnce(toolStream());
    const submission = service.submitPrompt('Create a Slack message');
    await started.promise;
    configProviderMock.rendererUrl.set('https://other-renderer.example/');
    TestBed.tick();
    await submission;
    expect(llmClientMock.chatStream).toHaveBeenCalledTimes(1);
    expect(chatStateMock.chatHistory()).toEqual([]);
    expect(chatStateMock.isProgrammaticStreamActive()).toBe(false);
  });

  /* Pre-existing baseline specs mapped to dynamic settings mocks */
  it('keeps an edited canvas, and its layouts in the next request, when the model switches renderers', async () => {
    stateSyncMock.hasEditedDraft.mockReturnValue(true);
    chatStateMock.setChatHistory([
      {role: MessageRole.USER, content: '[{"version":"v0.9","edited":true}]', isSnapshot: true},
    ]);
    rendererSelection.selectRenderer.mockImplementation(async () => {
      configProviderMock.rendererUrl.set('samples/react-slack-catalog/');
    });
    llmClientMock.chatStream.mockResolvedValueOnce(toolStream());

    await service.submitPrompt('Convert this form to Slack');

    expect(stateSyncMock.flushDraft).not.toHaveBeenCalled();
    const [messages] = llmClientMock.chatStream.mock.calls[1];
    expect(messages.some(m => m.content === '[{"version":"v0.9","edited":true}]')).toBe(true);
  });

  it("leaves the previous renderer's unedited sample out of the request after a switch", async () => {
    chatStateMock.setChatHistory([
      {role: MessageRole.USER, content: '[{"version":"v0.9","sample":true}]', isSnapshot: true},
    ]);
    rendererSelection.selectRenderer.mockImplementation(async () => {
      configProviderMock.rendererUrl.set('samples/react-slack-catalog/');
    });
    llmClientMock.chatStream.mockResolvedValueOnce(toolStream());

    await service.submitPrompt('Create a Slack approval message');

    expect(stateSyncMock.flushDraft).toHaveBeenCalledOnce();
    const [firstMessages] = llmClientMock.chatStream.mock.calls[0];
    const [nextMessages] = llmClientMock.chatStream.mock.calls[1];
    expect(firstMessages.some(m => m.content === '[{"version":"v0.9","sample":true}]')).toBe(true);
    expect(nextMessages.some(m => m.content === '[{"version":"v0.9","sample":true}]')).toBe(false);
    expect(nextMessages.some(m => m.content === 'Create a Slack approval message')).toBe(true);
  });

  it('keeps the canvas when the model switches to the renderer the preview already shows', async () => {
    // A `?renderer=` link stores the resolved URL; the app config has the relative one.
    configProviderMock.rendererUrl.set(
      new URL('samples/react-slack-catalog/', document.baseURI).href,
    );
    TestBed.tick();
    await Promise.resolve();
    stateSyncMock.flushDraft.mockClear();
    chatStateMock.setChatHistory([
      {role: MessageRole.USER, content: '[{"version":"v0.9","sample":true}]', isSnapshot: true},
    ]);
    rendererSelection.selectRenderer.mockResolvedValue();
    llmClientMock.chatStream.mockResolvedValueOnce(toolStream());

    await service.submitPrompt('Create a Slack approval message');

    expect(stateSyncMock.flushDraft).not.toHaveBeenCalled();
    expect(llmClientMock.chatStream).toHaveBeenCalledTimes(2);
    const [nextMessages] = llmClientMock.chatStream.mock.calls[1];
    expect(nextMessages.some(m => m.content === '[{"version":"v0.9","sample":true}]')).toBe(true);
  });

  it('keeps the conversation when a switch is stopped after the preview changed renderers', async () => {
    const started = createDeferred<void>();
    rendererSelection.selectRenderer.mockImplementation(async (_id, signal) => {
      // Settings commits the selection before the new renderer's catalog arrives.
      configProviderMock.rendererUrl.set('samples/react-slack-catalog/');
      started.resolve();
      await new Promise<void>((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), {once: true}),
      );
    });
    llmClientMock.chatStream.mockResolvedValueOnce(toolStream());
    const submission = service.submitPrompt('Create a Slack message');
    await started.promise;

    service.cancelActiveStream();
    await submission;
    TestBed.tick();
    await Promise.resolve();

    expect(stateSyncMock.flushDraft).not.toHaveBeenCalled();
    expect(chatStateMock.chatHistory().some(m => m.content === 'Create a Slack message')).toBe(
      true,
    );
  });

  it("clears the first request's text from the model turn once the renderer switch is done", async () => {
    rendererSelection.selectRenderer.mockResolvedValue();
    llmClientMock.chatStream.mockResolvedValueOnce({
      contentStream: (async function* () {
        yield {
          content: 'Switching to Slack.',
          thinking: 'The user wants Slack.',
          toolCalls: [{name: 'switchRenderer', args: {rendererId: 'slack'}}],
        };
      })(),
      complete: Promise.resolve('Switching to Slack.'),
    });
    const nextStream = createControlledStream();
    const nextRequested = createDeferred<void>();
    llmClientMock.chatStream.mockImplementationOnce(async () => {
      nextRequested.resolve();
      return {contentStream: nextStream.contentStream, complete: new Promise<string>(() => {})};
    });

    const submission = service.submitPrompt('Create a Slack message');
    await nextRequested.promise;

    const modelTurn = chatStateMock.chatHistory().find(m => m.role === MessageRole.MODEL);
    expect(modelTurn?.content).not.toContain('Switching to Slack.');
    expect(modelTurn?.thinking).toBe('');
    service.cancelActiveStream();
    nextStream.fail(Object.assign(new Error('Cancelled'), {name: CANCEL_ERROR_NAME}));
    await submission;
  });

  it('offers the model no tool when there is no other renderer to switch to', async () => {
    rendererTool.definition.mockReturnValueOnce(null);

    await service.submitPrompt('Create a card');

    expect(llmClientMock.chatStream.mock.calls[0][1]).toBeUndefined();
  });

  it('initializes successfully with dynamic computed signal properties', () => {
    expect(service).toBeTruthy();
    expect(service.systemPrompt).toBeDefined();
  });

  it('returns default instructions fallback prompt on empty catalog', () => {
    activeCatalogSignal.set(null);
    const prompt = service.systemPrompt();

    expect(prompt).toContain(
      'You are an expert A2UI generation assistant. Your role is to translate user',
    );
  });

  it('injects dynamic catalog title and registered component schemas', () => {
    const customCatalog: Catalog = {
      catalogId: 'test-catalog-123',
      title: 'Mock Catalog Custom',
      description: 'Provides mock interface components.',
      components: {
        CustomButton: {
          properties: {
            label: {type: 'string'},
          },
        },
      },
    };

    activeCatalogSignal.set(customCatalog);
    const prompt = service.systemPrompt();

    expect(prompt).toContain('A2UI Generation Expert');
    expect(prompt).toContain('test-catalog-123');
    expect(prompt).toContain('"Mock Catalog Custom"');
    expect(prompt).toContain('"Provides mock interface components."');
    expect(prompt).toContain('"CustomButton"');
    expect(prompt).toContain('"label"');
  });

  it('stringifies dynamic catalog even with empty components lists', () => {
    const emptyCatalog: Catalog = {
      catalogId: 'empty-catalog',
      title: 'Empty Catalog',
      description: 'Zero custom elements.',
      components: {},
    };

    activeCatalogSignal.set(emptyCatalog);
    const prompt = service.systemPrompt();

    expect(prompt).toContain('"Empty Catalog"');
    expect(prompt).toContain('"components":{}');
  });

  describe('Multimodal Guidelines Conditional Injection', () => {
    beforeEach(() => {
      activeCatalogSignal.set({
        catalogId: 'basic',
        components: {Text: {}},
      });
    });

    it('omits Multimodal & Image-to-UI Guidelines on text-only turns', async () => {
      await service.submitPrompt('Build a login card');
      const messages = llmClientMock.chatStream.mock.calls[0][0];
      expect(messages[0].role).toBe(MessageRole.SYSTEM);
      expect(messages[0].content).not.toContain('## Multimodal & Image-to-UI Guidelines');
      expect(service.systemPrompt()).not.toContain('## Multimodal & Image-to-UI Guidelines');
    });

    it('omits Multimodal & Image-to-UI Guidelines when only non-image attachments (e.g., application/json) are present', async () => {
      await service.submitPrompt('Import this data', [
        {name: 'data.json', mimeType: 'application/json', data: 'e30='},
      ]);
      const messages = llmClientMock.chatStream.mock.calls[0][0];
      expect(messages[0].role).toBe(MessageRole.SYSTEM);
      expect(messages[0].content).not.toContain('## Multimodal & Image-to-UI Guidelines');
    });

    it('omits Multimodal & Image-to-UI Guidelines when image attachments exist only on MessageRole.ERROR messages', () => {
      chatStateMock.setChatHistory([
        {
          role: MessageRole.ERROR,
          content: 'Failed turn',
          attachments: [{name: 'screenshot.png', mimeType: 'image/png', data: 'base64'}],
        },
      ]);
      const context = service.getFullMessageContext();
      expect(context[0].content).not.toContain('## Multimodal & Image-to-UI Guidelines');
      expect(service.systemPrompt()).not.toContain('## Multimodal & Image-to-UI Guidelines');
    });

    it('includes Multimodal & Image-to-UI Guidelines when an image attachment is present and updates systemPrompt() reactively', async () => {
      await service.submitPrompt('Match this mockup', [
        {name: 'mockup.png', mimeType: 'image/png', data: 'base64'},
      ]);
      const messages = llmClientMock.chatStream.mock.calls[0][0];
      expect(messages[0].role).toBe(MessageRole.SYSTEM);
      expect(messages[0].content).toContain('## Multimodal & Image-to-UI Guidelines');
      expect(service.systemPrompt()).toContain('## Multimodal & Image-to-UI Guidelines');
    });

    it('includes Multimodal & Image-to-UI Guidelines for screenshot.png, uppercase MIME types, and extension-inferred image files', async () => {
      await service.submitPrompt('Fix spacing', [
        {name: 'screenshot.png', mimeType: '', data: 'base64'},
      ]);
      expect(llmClientMock.chatStream.mock.calls[0][0][0].content).toContain(
        '## Multimodal & Image-to-UI Guidelines',
      );

      service.startNewSession();
      await service.submitPrompt('Check uppercase MIME', [
        {name: 'upload', mimeType: 'IMAGE/PNG', data: 'base64'},
      ]);
      expect(llmClientMock.chatStream.mock.calls[1][0][0].content).toContain(
        '## Multimodal & Image-to-UI Guidelines',
      );

      service.startNewSession();
      await service.submitPrompt('Check extension fallback', [
        {name: 'wireframe.webp', mimeType: 'application/octet-stream', data: 'base64'},
      ]);
      expect(llmClientMock.chatStream.mock.calls[2][0][0].content).toContain(
        '## Multimodal & Image-to-UI Guidelines',
      );
    });
  });

  describe('editing an imported demo', () => {
    const flight = [
      {version: 'v0.9', createSurface: {surfaceId: 'showcase-01-flight', catalogId: 'basic'}},
      {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 'showcase-01-flight',
          components: [{id: 'root', component: 'Text', text: 'JFK'}],
        },
      },
    ];
    function respondWith(blocks: unknown[]) {
      const text = blocks.map(block => JSON.stringify(block)).join('\n');
      llmClientMock.chatStream.mockResolvedValue({
        contentStream: createMockStream([text]),
        complete: Promise.resolve(text),
      });
    }
    it('sends the current imported draft even before history synchronization', async () => {
      stateSyncMock.activeDraftSignal.set(JSON.stringify(flight));
      stateSyncMock.syncActiveDraftToHistory.mockImplementation(() => {
        chatStateMock.setChatHistory([
          {role: MessageRole.USER, content: stateSyncMock.activeDraft()},
        ]);
      });
      await service.submitPrompt('Change the destination to SF');
      const messages = llmClientMock.chatStream.mock.calls[0][0];
      expect(
        messages.some(
          message =>
            message.role === MessageRole.USER &&
            message.content.includes('showcase-01-flight') &&
            message.content.includes('JFK'),
        ),
      ).toBe(true);
      expect(messages.at(-1)?.content).toBe('Change the destination to SF');
    });
    it('rejects an unknown surface without replacing the draft', async () => {
      const original = JSON.stringify(flight);
      stateSyncMock.activeDraftSignal.set(original);
      respondWith([
        {
          version: 'v0.9',
          updateDataModel: {surfaceId: 'vacation_booking', path: '/destination_value', value: 'SF'},
        },
      ]);
      await service.submitPrompt('Change the destination to SF');
      expect(stateSyncMock.commitLayoutFromLlm).not.toHaveBeenCalled();
      expect(stateSyncMock.activeDraft()).toBe(original);
      expect(service.pipelineStatus()).toBe(PipelineStatus.FAILED);
      expect(chatStateMock.chatHistory().at(-1)?.errorTitle).toBe('Validation Failure');
      expect(chatStateMock.chatHistory().at(-1)?.errorDetails).toContain('vacation_booking');
    });
    it('retains the imported surface when applying a valid component edit', async () => {
      stateSyncMock.activeDraftSignal.set(JSON.stringify(flight));
      const update = {
        version: 'v0.9',
        updateComponents: {
          surfaceId: 'showcase-01-flight',
          components: [{id: 'root', component: 'Text', text: 'SFO'}],
        },
      };
      respondWith([update]);
      await service.submitPrompt('Change the destination to SF');
      expect(JSON.parse(stateSyncMock.activeDraft())).toEqual([...flight, update]);
      expect(service.pipelineStatus()).toBe(PipelineStatus.READY);
    });
  });

  /* Pipeline submit and Lockout assertions */
  it('ignores submitPrompt when programmatic stream is actively locked', async () => {
    chatStateMock.setProgrammaticStreamActive(true);
    await service.submitPrompt('Test locked');
    expect(llmClientMock.chatStream).not.toHaveBeenCalled();
    expect(chatStateMock.chatHistory().length).toBe(0);
  });

  it('includes the current canvas before the user instruction in the request', async () => {
    stateSyncMock.syncActiveDraftToHistory.mockImplementation(() => {
      chatStateMock.setChatHistory([
        {role: MessageRole.USER, content: '[{"text":"edited gallery draft"}]'},
      ]);
    });

    await service.submitPrompt('Make this blue');

    const request = llmClientMock.chatStream.mock.calls[0][0];
    expect(request.slice(1)).toEqual([
      {role: MessageRole.USER, content: '[{"text":"edited gallery draft"}]'},
      expect.objectContaining({role: MessageRole.USER, content: 'Make this blue'}),
    ]);
  });

  it('triggers prompt stream turns locking panel and commits', async () => {
    expect(service.pipelineStatus()).toBe(PipelineStatus.IDLE);
    expect(service.isProgrammaticStreamActive()).toBe(false);

    const promptPromise = service.submitPrompt('Create checkout form');

    // Instantly enters receiving stream state and locks panels
    expect(service.pipelineStatus()).toBe(PipelineStatus.RECEIVING_STREAM);
    expect(service.isProgrammaticStreamActive()).toBe(true);

    const history = chatStateMock.chatHistory();
    // USER text turn AND MODEL empty placeholder turn
    expect(history.length).toBe(2);
    expect(history[0].role).toBe(MessageRole.USER);
    expect(history[0].content).toBe('Create checkout form');
    expect(history[1].role).toBe(MessageRole.MODEL);
    // pulse dots initial overlay during packets buffering
    expect(history[1].content).toBe(' ●●●');

    // Wait completion
    await promptPromise;

    // Releases locks, transitions to READY status
    expect(service.pipelineStatus()).toBe(PipelineStatus.READY);
    expect(service.isProgrammaticStreamActive()).toBe(false);

    // Verify compact JSON content stored in model's turn log
    const updatedHistory = chatStateMock.chatHistory();
    expect(updatedHistory[1].role).toBe(MessageRole.MODEL);
    expect(updatedHistory[1].content).toBe(
      '[{"version":"v0.9","createSurface":{"surfaceId":"s1","catalogId":"basic"}}]',
    );
    expect(updatedHistory[1].content).not.toContain('\n');
    expect(updatedHistory[1].content).not.toContain('●●●');

    // Verify layout committed back in a single commit transaction
    expect(stateSyncMock.commitLayoutFromLlm).toHaveBeenCalledTimes(1);
    expect(stateSyncMock.commitLayoutFromLlm).toHaveBeenCalledWith(
      JSON.stringify(
        [
          {
            version: 'v0.9',
            createSurface: {
              surfaceId: 's1',
              catalogId: 'basic',
            },
          },
        ],
        null,
        2,
      ),
    );
  });

  it('does not commit stale output after renderer changes while a stream is in flight', async () => {
    const response =
      '{"version": "v0.9", "createSurface": {"surfaceId": "old", "catalogId": "test"}}';
    llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
      const contentStream = createMockStream([response]);
      return {
        contentStream,
        complete: Promise.resolve().then(() => {
          configProviderMock.rendererUrl.set('http://localhost:4200/slack-new');
          return response;
        }),
      };
    });

    await service.submitPrompt('Generate stale output');
    TestBed.tick();
    await Promise.resolve();
    await new Promise<void>(resolve => queueMicrotask(() => resolve()));

    expect(stateSyncMock.commitLayoutFromLlm).not.toHaveBeenCalled();
    expect(service.pipelineStatus()).toBe(PipelineStatus.IDLE);
    expect(chatStateMock.chatHistory()).toEqual([]);
  });

  it('stops a response that completes before the renderer change is handled, keeping an edited canvas', async () => {
    stateSyncMock.hasEditedDraft.mockReturnValue(true);
    const response =
      '{"version": "v0.9", "createSurface": {"surfaceId": "old", "catalogId": "test"}}';
    llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => ({
      contentStream: createMockStream([response]),
      complete: Promise.resolve().then(() => {
        configProviderMock.rendererUrl.set('http://localhost:4200/slack-new');
        return response;
      }),
    }));

    await service.submitPrompt('Generate stale output', [], {promptId: 'prompt-1'});
    TestBed.tick();
    await new Promise<void>(resolve => queueMicrotask(() => resolve()));

    expect(stateSyncMock.commitLayoutFromLlm).not.toHaveBeenCalled();
    expect(chatStateMock.chatHistory().at(-1)?.content).toBe(
      '*This response was stopped because the renderer changed.*',
    );
    expect(service.isProgrammaticStreamActive()).toBe(false);
    expect(stateSyncMock.flushDraft).not.toHaveBeenCalled();
  });

  it('ignores stale chunks and cleanup after renderer changes and a new prompt starts', async () => {
    const oldStream = createControlledStream();
    const newStream = createControlledStream();
    const oldComplete = createDeferred<string>();
    const newComplete = createDeferred<string>();
    oldComplete.promise.catch(() => {});
    newComplete.promise.catch(() => {});

    const oldCancel = vi.fn();
    const newCancel = vi.fn(() => {
      const err = new Error('Cancelled');
      err.name = CANCEL_ERROR_NAME;
      newStream.fail(err);
      newComplete.reject(err);
    });

    llmClientMock.chatStream = vi
      .fn()
      .mockResolvedValueOnce({
        contentStream: oldStream.contentStream,
        complete: oldComplete.promise,
        cancel: oldCancel,
      })
      .mockResolvedValueOnce({
        contentStream: newStream.contentStream,
        complete: newComplete.promise,
        cancel: newCancel,
      });

    const oldPromptPromise = service.submitPrompt('Generate old renderer output');
    await Promise.resolve();

    configProviderMock.rendererUrl.set('http://localhost:4200/slack-new');
    TestBed.tick();
    await Promise.resolve();
    await new Promise<void>(resolve => queueMicrotask(() => resolve()));

    const newPromptPromise = service.submitPrompt('Generate new renderer output');
    await Promise.resolve();
    newStream.push('new renderer chunk');
    await Promise.resolve();

    oldStream.push('stale renderer chunk');
    await Promise.resolve();

    oldStream.fail(new Error('stale stream failed'));
    await oldPromptPromise;

    expect(service.isProgrammaticStreamActive()).toBe(true);
    expect(service.pipelineStatus()).toBe(PipelineStatus.RECEIVING_STREAM);
    expect(chatStateMock.chatHistory().at(-1)).toEqual(
      expect.objectContaining({
        role: MessageRole.MODEL,
        content: expect.stringContaining('new renderer chunk'),
      }),
    );
    expect(chatStateMock.chatHistory().at(-1)?.content).not.toContain('stale renderer chunk');
    expect(chatStateMock.chatHistory().some(message => message.role === MessageRole.ERROR)).toBe(
      false,
    );

    service.cancelActiveStream();
    await newPromptPromise;

    expect(newCancel).toHaveBeenCalledTimes(1);
    expect(service.isProgrammaticStreamActive()).toBe(false);
  });

  it('extracts layouts markdown and heals unmatched curly braces', async () => {
    // Return a corrupted Markdown wrap payload
    const corruptedRawOutput =
      'Conversational filler text preceding block...\n' +
      '```json\n' +
      '{"version": "v0.9", "createSurface": {"surfaceId": "s1", "catalogId": "basic"}}\n' +
      '{"version": "v0.9", "updateComponents": {"surfaceId": "s1", "components": [{"id": "c1", "component": "Text", "rules": [1, 2],}\n' +
      '```\n' +
      'Filler text following block...';

    llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
      const contentStream = createMockStream([corruptedRawOutput]);
      return {contentStream, complete: Promise.resolve(corruptedRawOutput)};
    });

    // We also mock dynamic components so that 'Text' passes catalog validation
    activeCatalogSignal.set({
      catalogId: 'basic',
      components: {
        Text: {name: 'Text'},
      },
    });

    await service.submitPrompt('Create broken screen');

    // Assert that the committed layout is fully healed and sanitized:
    // - Markdown stripped
    // - missing bracket appended to array
    // - trailing comma removed
    const committedOutput = stateSyncMock.commitLayoutFromLlm.mock.calls[0][0];
    const parsed = JSON.parse(committedOutput);
    expect(parsed.length).toBe(2);

    expect(parsed[0].createSurface.surfaceId).toBe('s1');

    expect(parsed[1].updateComponents.components[0].id).toBe('c1');
  });

  /* Legacy Widget Fallback healing check */
  it('heals elements with legacy "name" properties mapping to type', async () => {
    const legacyRawOutput =
      '{"version": "v0.9", "createSurface": {"surfaceId": "s2", "catalogId": "test"}}\n' +
      '{"version": "v0.9", "updateComponents": {"surfaceId": "s2", "components": [{"id": "c1", "name": "TextField"}]}}';

    llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
      const contentStream = createMockStream([legacyRawOutput]);
      return {contentStream, complete: Promise.resolve(legacyRawOutput)};
    });

    activeCatalogSignal.set({
      catalogId: 'test',
      components: {
        TextField: {},
      },
    });

    await service.submitPrompt('Legacy widget prompt');

    // Verify committed element has mapped corrected component field
    const committedOutput = stateSyncMock.commitLayoutFromLlm.mock.calls[0][0];
    const parsed = JSON.parse(committedOutput);
    const comp = parsed[1].updateComponents.components[0];

    expect(comp.component).toBe('TextField');
    expect(service.pipelineStatus()).toBe(PipelineStatus.READY);
  });

  /* Typo Component healing assertions */
  it('corrects common widget naming typo slips mapping components', async () => {
    // Return layout with typos: 'textbox', 'checkbox', 'datepicker'
    const typosRawOutput =
      '{"version": "v0.9", "createSurface": {"surfaceId": "s2", ' +
      '"catalogId": "test"}}\n' +
      '{"version": "v0.9", "updateComponents": {"surfaceId": "s2", ' +
      '"components": [' +
      '  {"id": "c1", "component": "textbox"},' +
      '  {"id": "c2", "component": "checkbox"},' +
      '  {"id": "c3", "component": "datepicker"},' +
      '  {"id": "c4", "component": "ButtonVariantGroup"}' + // matches Button!
      ']}}\n';

    llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
      const contentStream = createMockStream([typosRawOutput]);
      return {contentStream, complete: Promise.resolve(typosRawOutput)};
    });

    // Active catalog registers standard element mapping targets
    activeCatalogSignal.set({
      catalogId: 'test',
      components: {
        TextField: {},
        CheckBox: {},
        DateTimeInput: {},
        Button: {},
      },
    });

    await service.submitPrompt('Typos prompt');

    // Verify committed output elements have been mapped correct elements!
    const committedOutput = stateSyncMock.commitLayoutFromLlm.mock.calls[0][0];
    const parsed = JSON.parse(committedOutput);
    const components = parsed[1].updateComponents.components;

    expect(components[0].component).toBe('TextField');
    expect(components[1].component).toBe('CheckBox');
    expect(components[2].component).toBe('DateTimeInput');
    expect(components[3].component).toBe('Button'); // fuzzy match success!
  });

  it('bubbles connectivity and gateway timeout exceptions to error log', async () => {
    const networkError = new Error('HTTP 504: Gateway Timeout connecting to Vertex AI Endpoint.');
    llmClientMock.chatStream = vi.fn(async () => {
      throw networkError;
    });

    // Act
    await service.submitPrompt('Generate widgets list');

    // Instantly dismisses overlay block lockouts under proxy timeout exception
    expect(service.pipelineStatus()).toBe(PipelineStatus.IDLE);
    expect(service.isProgrammaticStreamActive()).toBe(false);

    // Verify prompt turn is preserved and a diagnostic turn appended below
    const history = chatStateMock.chatHistory();
    expect(history.length).toBe(2);
    expect(history[0].role).toBe(MessageRole.USER);
    expect(history[0].content).toBe('Generate widgets list');

    expect(history[1].role).toBe(MessageRole.ERROR);
    expect(history[1].errorTitle).toBe('REST Gateway Timeout');
    expect(history[1].errorMessage).toBe('Remote generation service did not respond.');
    expect(history[1].errorDetails).toContain('Details: HTTP 504: Gateway Timeout');
    expect(history[1].content).toBe(history[1].errorMessage);
  });

  it('bubbles service unavailable errors to error log without technical details', async () => {
    const error = new Error('HTTP 503 Service Unavailable');
    llmClientMock.chatStream = vi.fn(async () => {
      throw error;
    });

    await service.submitPrompt('Generate widgets list');

    const history = chatStateMock.chatHistory();
    expect(history.length).toBe(2);
    expect(history[1].role).toBe(MessageRole.ERROR);
    expect(history[1].errorTitle).toBe('Service Unavailable');
    expect(history[1].errorMessage).toBe(
      'The generative service is temporarily unavailable. Please try again later.',
    );
  });

  it('bubbles model high demand errors to error log without technical details', async () => {
    const error = new Error('Model is experiencing high demand');
    llmClientMock.chatStream = vi.fn(async () => {
      throw error;
    });

    await service.submitPrompt('Generate widgets list');

    const history = chatStateMock.chatHistory();
    expect(history.length).toBe(2);
    expect(history[1].role).toBe(MessageRole.ERROR);
    expect(history[1].errorTitle).toBe('Model High Demand');
    expect(history[1].errorMessage).toBe(
      'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.',
    );
  });

  it('bubbles invalid API key errors to error log with custom error message and specific tip', async () => {
    const error = new Error('API_KEY_INVALID: API key expired');
    llmClientMock.chatStream = vi.fn(async () => {
      throw error;
    });

    await service.submitPrompt('Generate widgets list');

    const history = chatStateMock.chatHistory();
    expect(history.length).toBe(2);
    expect(history[1].role).toBe(MessageRole.ERROR);
    expect(history[1].errorTitle).toBe('Invalid API Key');
    expect(history[1].errorMessage).toBe('The provided Gemini API key is invalid or missing.');
    expect(history[1].errorDetails).toContain('Details: API key expired');
    expect(history[1].errorTip).toBe(
      'Tip: Please update your third-party Gemini developer API key on the settings page to restore connections.',
    );
    expect(history[1].errorDetails).toBeDefined();
  });

  it('bubbles authentication failure errors to error log', async () => {
    const error = new Error('AuthError: 401 Unauthorized');
    llmClientMock.chatStream = vi.fn(async () => {
      throw error;
    });

    await service.submitPrompt('Generate widgets list');

    const history = chatStateMock.chatHistory();
    expect(history.length).toBe(2);
    expect(history[1].role).toBe(MessageRole.ERROR);
    expect(history[1].errorTitle).toBe('Authentication Refused');
    expect(history[1].errorMessage).toBe(
      'Authentication failed. Please verify your credentials in Settings.',
    );
    expect(history[1].errorDetails).toContain('Details: 401 Unauthorized');
    expect(history[1].errorTip).toContain(
      'Please check your network proxy configurations or verify your settings',
    );
    expect(history[1].errorDetails).toBeDefined();
  });

  it('redacts Gemini API keys from error messages and details', async () => {
    const error = new Error(
      'API_KEY_INVALID: Invalid API key: AIzaSyDUMMY_KEY_123. Please check key.',
    );
    llmClientMock.chatStream = vi.fn(async () => {
      throw error;
    });

    await service.submitPrompt('Generate widgets list');

    const history = chatStateMock.chatHistory();
    expect(history.length).toBe(2);
    expect(history[1].role).toBe(MessageRole.ERROR);
    expect(history[1].errorMessage).toBe('The provided Gemini API key is invalid or missing.');
    expect(history[1].errorDetails).toContain('Invalid API key: redacted for your protection');
    expect(history[1].errorDetails).not.toContain('AIzaSyDUMMY_KEY_123');
  });

  it('redacts generic API key patterns even if not matching AIzaSy', async () => {
    const error = new Error('ConnectivityError: Invalid API key: dummy_key_here');
    llmClientMock.chatStream = vi.fn(async () => {
      throw error;
    });

    await service.submitPrompt('Generate widgets list');

    const history = chatStateMock.chatHistory();
    expect(history.length).toBe(2);
    expect(history[1].role).toBe(MessageRole.ERROR);
    expect(history[1].errorTitle).toBe('Invalid API Key');
    expect(history[1].errorMessage).toBe('The provided Gemini API key is invalid or missing.');
    expect(history[1].errorDetails).toContain('Invalid API key: redacted for your protection');
    expect(history[1].errorDetails).not.toContain('dummy_key_here');
  });

  /** Changes the renderer and waits for ChatCoordinator to handle the change. */
  async function changeRenderer(): Promise<void> {
    configProviderMock.rendererUrl.set('http://localhost:9999/other-renderer');
    TestBed.tick();
    await new Promise<void>(resolve => queueMicrotask(() => resolve()));
  }

  it('starts a new session when the renderer changes while the canvas is unedited', async () => {
    chatStateMock.chatHistory.set([
      {role: MessageRole.USER, content: 'What can you build?'},
      {role: MessageRole.MODEL, content: 'Forms, lists and cards.'},
    ]);
    chatStateMock.pipelineStatus.set(PipelineStatus.READY);

    await changeRenderer();

    expect(chatStateMock.chatHistory()).toEqual([]);
    expect(service.pipelineStatus()).toBe(PipelineStatus.IDLE);
    expect(service.isProgrammaticStreamActive()).toBe(false);
    expect(stateSyncMock.flushDraft).toHaveBeenCalledTimes(1);
  });

  it('keeps the conversation and canvas when the renderer changes after an edit', async () => {
    stateSyncMock.hasEditedDraft.mockReturnValue(true);
    const history = [
      {role: MessageRole.USER, content: 'Make a card'},
      {role: MessageRole.MODEL, content: 'Here it is'},
    ];
    chatStateMock.chatHistory.set(history);
    stateSyncMock.activeDraftSignal.set('Edited canvas');

    await changeRenderer();

    expect(chatStateMock.chatHistory()).toEqual(history);
    expect(stateSyncMock.flushDraft).not.toHaveBeenCalled();
    expect(stateSyncMock.hydrateActiveDraft()).toBe('Edited canvas');
  });

  it('cancels a streaming response, without tracking a user cancel, when the renderer changes after an edit', async () => {
    stateSyncMock.hasEditedDraft.mockReturnValue(true);
    const trackChatCancel = vi.spyOn(TestBed.inject(UsageTrackingService), 'trackChatCancel');
    const stream = createStreamAwaitingCancel();
    llmClientMock.chatStream = vi.fn(async () => stream.response);
    const submission = service.submitPrompt('Make a card', [], {promptId: 'prompt-1'});
    await stream.started;

    await changeRenderer();
    await submission;

    expect(stream.cancel).toHaveBeenCalledTimes(1);
    expect(trackChatCancel).not.toHaveBeenCalled();
    expect(chatStateMock.chatHistory()).toEqual([
      {role: MessageRole.USER, content: 'Make a card', isSnapshot: false, promptId: 'prompt-1'},
      {
        role: MessageRole.MODEL,
        content: '*This response was stopped because the renderer changed.*',
        isCancelled: true,
        promptId: 'prompt-1',
      },
    ]);
    expect(service.pipelineStatus()).toBe(PipelineStatus.IDLE);
    expect(service.isProgrammaticStreamActive()).toBe(false);
    expect(stateSyncMock.flushDraft).not.toHaveBeenCalled();
  });

  it('cancels a streaming response, without tracking a user cancel, when the renderer changes while the canvas is unedited', async () => {
    const trackChatCancel = vi.spyOn(TestBed.inject(UsageTrackingService), 'trackChatCancel');
    const stream = createStreamAwaitingCancel();
    llmClientMock.chatStream = vi.fn(async () => stream.response);
    const submission = service.submitPrompt('Make a card', [], {promptId: 'prompt-1'});
    await stream.started;

    await changeRenderer();
    await submission;

    expect(stream.cancel).toHaveBeenCalledTimes(1);
    expect(trackChatCancel).not.toHaveBeenCalled();
    expect(chatStateMock.chatHistory()).toEqual([]);
    expect(service.pipelineStatus()).toBe(PipelineStatus.IDLE);
    expect(service.isProgrammaticStreamActive()).toBe(false);
    expect(stateSyncMock.flushDraft).toHaveBeenCalledTimes(1);
  });

  it('unsubscribes from rendererUrl changes upon destruction', async () => {
    const parentInjector = TestBed.inject(EnvironmentInjector);
    const childInjector = createEnvironmentInjector([ChatCoordinator], parentInjector);
    const childService = childInjector.get(ChatCoordinator);
    const wipeSpy = vi.spyOn(childService, 'wipeEnvironmentCache');

    // Drain initial signal emission from constructor
    TestBed.tick();

    // Trigger mutation while active
    configProviderMock.rendererUrl.set('http://localhost:9999/preview-active');
    TestBed.tick();
    await Promise.resolve();
    await new Promise<void>(resolve => queueMicrotask(() => resolve()));
    expect(wipeSpy).toHaveBeenCalledTimes(1);

    wipeSpy.mockClear();

    // Destroy child injector
    childInjector.destroy();

    // Trigger mutation after destruction
    configProviderMock.rendererUrl.set('http://localhost:9999/preview-destroyed');
    TestBed.tick();
    await Promise.resolve();
    await new Promise<void>(resolve => queueMicrotask(() => resolve()));

    expect(wipeSpy).not.toHaveBeenCalled();
  });

  it('handles active stream cancellation cleanly', async () => {
    let cancelCalled = false;
    let rejectCompletePromise!: (err: unknown) => void;
    const completePromise = new Promise<string>((_, reject) => {
      rejectCompletePromise = reject;
    });
    completePromise.catch(() => {});

    const mockCancel = vi.fn(() => {
      cancelCalled = true;
      const err = new Error('Cancelled');
      err.name = CANCEL_ERROR_NAME;
      rejectCompletePromise(err);
    });

    const contentStream: AsyncIterable<LlmResponse> = {
      [Symbol.asyncIterator]() {
        return {
          async next(): Promise<IteratorResult<LlmResponse>> {
            if (cancelCalled) {
              const err = new Error('Cancelled');
              err.name = CANCEL_ERROR_NAME;
              throw err;
            }
            // Hang or wait until cancel is called
            await new Promise<void>((resolve, reject) => {
              const check = setInterval(() => {
                if (cancelCalled) {
                  clearInterval(check);
                  const err = new Error('Cancelled');
                  err.name = CANCEL_ERROR_NAME;
                  reject(err);
                }
              }, 10);
            });
            return {value: undefined, done: true};
          },
        };
      },
    };

    llmClientMock.chatStream.mockResolvedValue({
      contentStream,
      complete: completePromise,
      cancel: mockCancel,
    });

    const promptPromise = service.submitPrompt('Cancel me');

    // Wait a tiny bit for stream turn setup to run
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(service.pipelineStatus()).toBe(PipelineStatus.RECEIVING_STREAM);
    expect(service.isProgrammaticStreamActive()).toBe(true);

    // Trigger cancel
    service.cancelActiveStream();

    try {
      await promptPromise;
    } catch (e) {
      // expected
    }

    expect(mockCancel).toHaveBeenCalled();
    expect(service.pipelineStatus()).toBe(PipelineStatus.IDLE);
    expect(service.isProgrammaticStreamActive()).toBe(false);

    const history = chatStateMock.chatHistory();
    expect(history[history.length - 1].content).toBe('*You stopped this response.*');
  });

  it('handles schema validation failures with detailed error messages', async () => {
    const invalidEnvelopeJsonl =
      '{"version": "v0.8", "createSurface": {"surfaceId": "s1", "catalogId": "test"}}';

    llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
      const contentStream = createMockStream([invalidEnvelopeJsonl]);
      return {contentStream, complete: Promise.resolve(invalidEnvelopeJsonl)};
    });

    activeCatalogSignal.set({
      catalogId: 'test',
      components: {},
    });

    await service.submitPrompt('Invalid version envelope prompt');

    expect(service.pipelineStatus()).toBe(PipelineStatus.FAILED);
    expect(service.isProgrammaticStreamActive()).toBe(false);

    const history = chatStateMock.chatHistory();
    expect(history.length).toBe(2);
    expect(history[1].role).toBe(MessageRole.ERROR);
    expect(history[1].errorTitle).toBe('Validation Failure');
    expect(history[1].errorDetails).toContain('Outgoing message envelope validation failed');
    expect(history[1].errorDetails).toContain(
      'Malformed payload for RENDER_A2UI: array items must specify version "v0.9" or "1.0".',
    );
  });

  describe('Parsing and Cleanup', () => {
    it('cleans raw LLM text (markdown fences, thought tags) and sets HEALING status', async () => {
      activeCatalogSignal.set({catalogId: 'test', components: {TextField: {}}});

      const rawText = `
<thinking>
I should generate a text field.
</thinking>
\`\`\`jsonlines
{"version": "v0.9", "createSurface": {"surfaceId": "s1", "catalogId": "test"}}
{"version": "v0.9", "updateComponents": {"surfaceId": "s1", "components": [{"component": "TextField", "name": "input1"}]}}
\`\`\`
      `;

      llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
        const contentStream = createMockStream([rawText]);
        return {contentStream, complete: Promise.resolve(rawText), cancel: vi.fn()};
      });

      // Spy on pipeline status updates to verify HEALING is set
      const pipelineSpy = vi.spyOn(chatStateMock, 'setPipelineStatus');

      await service.submitPrompt('Build a layout');

      // Check that HEALING status was correctly set due to markdown code fences
      expect(pipelineSpy).toHaveBeenCalledWith(PipelineStatus.HEALING);

      // Verify the final pipeline status is READY
      expect(service.pipelineStatus()).toBe(PipelineStatus.READY);
      expect(service.isProgrammaticStreamActive()).toBe(false);

      const history = chatStateMock.chatHistory();
      const lastMessage = history[history.length - 1];

      // Extract the updated content - it should be cleanly parsed compact JSON text structure
      // that is successfully parsed from the payload.
      expect(lastMessage.content).toContain('"version":"v0.9"');
      expect(lastMessage.content).toContain('"createSurface"');
      expect(lastMessage.content).toContain('"TextField"');

      // The `<thinking>` tags should have been stripped out from the layout output
      expect(lastMessage.content).not.toContain('<thinking>');
      expect(lastMessage.content).not.toContain('```jsonlines');

      expect(stateSyncMock.commitLayoutFromLlm).toHaveBeenCalled();
    });

    it('handles empty LLM response as conversational and aborts layout commit', async () => {
      activeCatalogSignal.set({catalogId: 'test', components: {}});
      const rawText = `
<thinking>
I have no idea what to do, I'll output nothing.
</thinking>
      `;

      llmClientMock.chatStream = vi.fn(async () => {
        const contentStream = (async function* () {
          yield {content: rawText};
        })();
        return {contentStream, complete: Promise.resolve(rawText), cancel: vi.fn()};
      });

      const commitSpy = vi.spyOn(stateSyncMock, 'commitLayoutFromLlm');
      const pipelineSpy = vi.spyOn(chatStateMock, 'setPipelineStatus');

      await service.submitPrompt('Do nothing');

      expect(commitSpy).not.toHaveBeenCalled();
      expect(pipelineSpy).toHaveBeenCalledWith(PipelineStatus.IDLE);
    });

    it('detects unparseable layout outputs, sets IDLE status, and records diagnostic error', async () => {
      activeCatalogSignal.set({catalogId: 'test', components: {}});
      const rawText = `
<thinking>
I'll output bad JSON.
</thinking>
{ "version": "v
      `;

      llmClientMock.chatStream = vi.fn(async () => {
        const contentStream = (async function* () {
          yield {content: rawText};
        })();
        return {contentStream, complete: Promise.resolve(rawText), cancel: vi.fn()};
      });

      const commitSpy = vi.spyOn(stateSyncMock, 'commitLayoutFromLlm');
      const pipelineSpy = vi.spyOn(chatStateMock, 'setPipelineStatus');
      const updateHistorySpy = vi.spyOn(chatStateMock, 'updateChatHistory');

      await service.submitPrompt('Do nothing');

      expect(commitSpy).not.toHaveBeenCalled();
      expect(pipelineSpy).toHaveBeenCalledWith(PipelineStatus.IDLE);

      const historyUpdateArg =
        updateHistorySpy.mock.calls[updateHistorySpy.mock.calls.length - 1][0];
      const resultHistory = historyUpdateArg([
        {role: MessageRole.MODEL, content: ''} as unknown as LlmMessage,
      ]);
      const lastMsg = resultHistory[resultHistory.length - 1];

      expect(lastMsg.role).toBe(MessageRole.MODEL);
      expect(lastMsg.parseError?.success).toBe(false);
    });
  });
  describe('Telemetry Tracking', () => {
    it('tracks prompt turns upon submitPrompt', async () => {
      const trackingService = TestBed.inject(UsageTrackingService);
      const promptSpy = vi.spyOn(trackingService, 'trackChatPrompt');

      await service.submitPrompt('Build a landing page', [
        {name: 'screenshot.png', mimeType: 'image/png', data: 'data'},
        {name: 'data.json', mimeType: 'application/json', data: 'json'},
      ]);

      expect(promptSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          turnIndex: 1,
          turnType: PromptTurnType.INITIAL,
          hasScreenshot: true,
          attachmentCount: 1,
        }),
      );
      expect(service.currentTurnIndex()).toBe(1);
    });

    it('tracks prompt turn as retry when retryOfPromptId is specified', async () => {
      const trackingService = TestBed.inject(UsageTrackingService);
      const retrySpy = vi.spyOn(trackingService, 'trackChatRetry');

      await service.submitPrompt('Try again', [], {
        promptId: 'custom-retry-id',
        promptTurnIndex: 5,
        retryOfPromptId: 'parent-prompt-id',
      });

      expect(retrySpy).toHaveBeenCalledWith(
        expect.objectContaining({
          promptId: 'custom-retry-id',
          turnIndex: 5,
          attemptNumber: 2,
          retryOfPromptId: 'parent-prompt-id',
        }),
      );
      expect(service.currentTurnIndex()).toBe(5);
    });

    it('tracks cancelled prompt when cancelActiveStream is triggered', async () => {
      const trackingService = TestBed.inject(UsageTrackingService);
      const cancelSpy = vi.spyOn(trackingService, 'trackChatCancel');

      let cancelCalled = false;
      const completePromise = new Promise<string>((_, reject) => {
        const check = setInterval(() => {
          if (cancelCalled) {
            clearInterval(check);
            const err = new Error('Cancelled');
            err.name = CANCEL_ERROR_NAME;
            reject(err);
          }
        }, 10);
      });
      completePromise.catch(() => {});

      llmClientMock.chatStream = vi.fn(async () => {
        const contentStream: AsyncIterable<LlmResponse> = {
          [Symbol.asyncIterator]() {
            return {
              async next(): Promise<IteratorResult<LlmResponse>> {
                if (cancelCalled) {
                  const err = new Error('Cancelled');
                  err.name = CANCEL_ERROR_NAME;
                  throw err;
                }
                await new Promise((_, reject) => {
                  const check = setInterval(() => {
                    if (cancelCalled) {
                      clearInterval(check);
                      const err = new Error('Cancelled');
                      err.name = CANCEL_ERROR_NAME;
                      reject(err);
                    }
                  }, 10);
                });
                return {value: undefined, done: true};
              },
            };
          },
        };
        return {
          contentStream,
          complete: completePromise,
          cancel: () => {
            cancelCalled = true;
          },
        };
      });

      const submitPromise = service.submitPrompt('Long running prompt');
      service.cancelActiveStream();
      await submitPromise;

      expect(cancelSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          promptId: expect.any(String),
          turnIndex: 1,
        }),
      );
    });
  });

  describe('startNewSession vs wipeEnvironmentCache & In-Flight Stream Cancellation', () => {
    it('resets currentTurnIndex, clears chat and raw LLM history, sets IDLE status, and calls stateSync.resetToBlankDraft on startNewSession', async () => {
      await service.submitPrompt('Turn 1');
      chatStateMock.addRawLlmLog(LlmLogType.REQUEST, {test: true});
      expect(service.currentTurnIndex()).toBe(1);
      expect(chatStateMock.chatHistory().length).toBeGreaterThan(0);
      expect(chatStateMock.llmHistory().length).toBeGreaterThan(0);

      stateSyncMock.flushDraft.mockClear();
      stateSyncMock.resetToBlankDraft.mockClear();

      service.startNewSession();

      expect(service.currentTurnIndex()).toBe(0);
      expect(chatStateMock.chatHistory()).toEqual([]);
      expect(chatStateMock.llmHistory()).toEqual([]);
      expect(chatStateMock.latestLlmLog()).toBeNull();
      expect(service.pipelineStatus()).toBe(PipelineStatus.IDLE);
      expect(service.isProgrammaticStreamActive()).toBe(false);
      expect(stateSyncMock.resetToBlankDraft).toHaveBeenCalledTimes(1);
      expect(stateSyncMock.flushDraft).not.toHaveBeenCalled();
    });

    it('resets currentTurnIndex, clears chat and raw LLM history, sets IDLE status, and calls stateSync.flushDraft on wipeEnvironmentCache', async () => {
      await service.submitPrompt('Turn 1');
      chatStateMock.addRawLlmLog(LlmLogType.REQUEST, {test: true});
      expect(service.currentTurnIndex()).toBe(1);

      stateSyncMock.flushDraft.mockClear();
      stateSyncMock.resetToBlankDraft.mockClear();

      service.wipeEnvironmentCache();

      expect(service.currentTurnIndex()).toBe(0);
      expect(chatStateMock.chatHistory()).toEqual([]);
      expect(chatStateMock.llmHistory()).toEqual([]);
      expect(chatStateMock.latestLlmLog()).toBeNull();
      expect(service.pipelineStatus()).toBe(PipelineStatus.IDLE);
      expect(service.isProgrammaticStreamActive()).toBe(false);
      expect(stateSyncMock.flushDraft).toHaveBeenCalledTimes(1);
      expect(stateSyncMock.resetToBlankDraft).not.toHaveBeenCalled();
    });

    it('cancels stream if startNewSession is called before chatStream resolves and prevents stale mutations', async () => {
      let resolveChatStream!: (resp: LlmStreamResponse) => void;
      const mockCancel = vi.fn();

      llmClientMock.chatStream = vi.fn(
        () =>
          new Promise<LlmStreamResponse>(resolve => {
            resolveChatStream = resolve;
          }),
      );

      const submitPromise = service.submitPrompt('Slow start prompt');
      expect(service.isProgrammaticStreamActive()).toBe(true);

      // Call startNewSession before chatStream resolves
      service.startNewSession();
      expect(service.currentTurnIndex()).toBe(0);
      expect(service.isProgrammaticStreamActive()).toBe(false);
      expect(chatStateMock.chatHistory()).toEqual([]);

      stateSyncMock.commitLayoutFromLlm.mockClear();

      // Now resolve chatStream with a stream that would yield valid A2UI
      const rawText =
        '{"version": "v0.9", "createSurface": {"surfaceId": "s1", "catalogId": "basic"}}\n';
      resolveChatStream({
        contentStream: createMockStream([rawText]),
        complete: Promise.resolve(rawText),
        cancel: mockCancel,
      });

      await submitPromise;

      expect(mockCancel).toHaveBeenCalledTimes(1);
      expect(stateSyncMock.commitLayoutFromLlm).not.toHaveBeenCalled();
      expect(chatStateMock.chatHistory()).toEqual([]);
      expect(service.pipelineStatus()).toBe(PipelineStatus.IDLE);
    });

    it('cancels active stream mid-iteration on startNewSession and ignores late chunks or non-rejecting complete promise', async () => {
      let emitNextChunk!: () => void;
      const mockCancel = vi.fn();
      const rawText =
        '{"version": "v0.9", "createSurface": {"surfaceId": "s1", "catalogId": "basic"}}\n';

      llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
        const contentStream: AsyncIterable<LlmResponse> = {
          [Symbol.asyncIterator]() {
            let step = 0;
            return {
              async next(): Promise<IteratorResult<LlmResponse>> {
                step++;
                if (step === 1) {
                  return {value: {content: '{"version": "v0.9"'}, done: false};
                }
                if (step === 2) {
                  await new Promise<void>(resolve => {
                    emitNextChunk = resolve;
                  });
                  return {
                    value: {
                      content: ', "createSurface": {"surfaceId": "s1", "catalogId": "basic"}}\n',
                    },
                    done: false,
                  };
                }
                return {value: undefined, done: true};
              },
            };
          },
        };
        return {
          contentStream,
          complete: Promise.resolve(rawText),
          cancel: mockCancel,
        };
      });

      const submitPromise = service.submitPrompt('Mid-stream reset');
      await new Promise(resolve => setTimeout(resolve, 10));

      // Trigger startNewSession while stream is paused on chunk 2
      service.startNewSession();
      expect(mockCancel).toHaveBeenCalledTimes(1);
      expect(chatStateMock.chatHistory()).toEqual([]);
      expect(service.currentTurnIndex()).toBe(0);

      stateSyncMock.commitLayoutFromLlm.mockClear();

      // Resume stream chunk 2 without throwing CANCEL_ERROR_NAME
      emitNextChunk();
      await submitPromise;

      expect(stateSyncMock.commitLayoutFromLlm).not.toHaveBeenCalled();
      expect(chatStateMock.chatHistory()).toEqual([]);
      expect(service.pipelineStatus()).toBe(PipelineStatus.IDLE);
    });

    it('ignores late responseStream.complete resolution and late errors after startNewSession', async () => {
      let resolveComplete!: (val: string) => void;
      const rawText =
        '{"version": "v0.9", "createSurface": {"surfaceId": "s1", "catalogId": "basic"}}\n';

      llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
        return {
          contentStream: createMockStream([rawText]),
          complete: new Promise<string>(resolve => {
            resolveComplete = resolve;
          }),
          cancel: vi.fn(),
        };
      });

      const submitPromise = service.submitPrompt('Pending complete');
      await new Promise(resolve => setTimeout(resolve, 10));

      service.startNewSession();
      stateSyncMock.commitLayoutFromLlm.mockClear();

      resolveComplete(rawText);
      await submitPromise;

      expect(stateSyncMock.commitLayoutFromLlm).not.toHaveBeenCalled();
      expect(chatStateMock.chatHistory()).toEqual([]);
      expect(service.pipelineStatus()).toBe(PipelineStatus.IDLE);
    });

    it('does not append error or cancelled message to new session when cancelled stream rejects after startNewSession, and preserves new stream reference', async () => {
      let rejectFirstStream!: (err: unknown) => void;
      const firstCancel = vi.fn();

      llmClientMock.chatStream = vi
        .fn()
        .mockImplementationOnce(async (): Promise<LlmStreamResponse> => {
          const complete = new Promise<string>((_, reject) => {
            rejectFirstStream = reject;
          });
          complete.catch(() => {});
          const contentStream: AsyncIterable<LlmResponse> = {
            [Symbol.asyncIterator]() {
              return {
                async next() {
                  await complete;
                  return {value: undefined, done: true};
                },
              };
            },
          };
          return {contentStream, complete, cancel: firstCancel};
        });

      const firstPromise = service.submitPrompt('First prompt');
      await new Promise(resolve => setTimeout(resolve, 10));

      // Reset session while first prompt is in-flight
      service.startNewSession();
      expect(firstCancel).toHaveBeenCalledTimes(1);

      // Start a second prompt in the new session before firstPromise settles
      let rejectSecondStream!: (err: unknown) => void;
      const secondCancel = vi.fn(() => {
        const err = new Error('Cancelled');
        err.name = CANCEL_ERROR_NAME;
        rejectSecondStream(err);
      });
      llmClientMock.chatStream.mockImplementationOnce(async (): Promise<LlmStreamResponse> => {
        const complete = new Promise<string>((_, reject) => {
          rejectSecondStream = reject;
        });
        complete.catch(() => {});
        const contentStream: AsyncIterable<LlmResponse> = {
          [Symbol.asyncIterator]() {
            return {
              async next() {
                await complete;
                return {value: undefined, done: true};
              },
            };
          },
        };
        return {contentStream, complete, cancel: secondCancel};
      });

      const secondPromise = service.submitPrompt('Second prompt');
      await new Promise(resolve => setTimeout(resolve, 10));

      // Now reject the first stream with an error; its catch & finally must NOT clobber the second stream
      rejectFirstStream(new Error('Network failure from old session'));
      await firstPromise;

      expect(chatStateMock.chatHistory().some(msg => msg.role === MessageRole.ERROR)).toBe(false);
      expect(service.isProgrammaticStreamActive()).toBe(true);

      // Second stream should still be cancellable via cancelActiveStream()
      service.cancelActiveStream();
      await secondPromise;
      expect(secondCancel).toHaveBeenCalledTimes(1);
    });
  });

  describe('Failed Turn Context Exclusion', () => {
    it('excludes failed user prompt turns and their attachments from LLM context on retry while preserving them in chatHistory', async () => {
      const screenshotAttachment = {
        name: 'screenshot.png',
        mimeType: 'image/png',
        data: 'base64-image-data',
      };
      llmClientMock.chatStream.mockRejectedValueOnce(new Error('HTTP 503 Service Unavailable'));

      await service.submitPrompt('Build this complex dashboard', [screenshotAttachment]);

      const historyAfterFailure = chatStateMock.chatHistory();
      expect(historyAfterFailure).toHaveLength(2);
      expect(historyAfterFailure[0].role).toBe(MessageRole.USER);
      expect(historyAfterFailure[1].role).toBe(MessageRole.ERROR);
      const failedPromptId = historyAfterFailure[0].promptId;
      expect(failedPromptId).toBeDefined();

      // Restore working stream for retry
      const validResponse =
        '{"version": "v0.9", "createSurface": {"surfaceId": "s1", "catalogId": "basic"}}\n';
      llmClientMock.chatStream.mockResolvedValueOnce({
        contentStream: createMockStream([validResponse]),
        complete: Promise.resolve(validResponse),
      });

      await service.submitPrompt('Build this complex dashboard', [screenshotAttachment], {
        retryOfPromptId: failedPromptId,
      });

      const retryMessages = llmClientMock.chatStream.mock.calls[1][0];
      const userMessagesSentToLlm = retryMessages.filter(m => m.role === MessageRole.USER);
      expect(userMessagesSentToLlm).toHaveLength(1);
      expect(userMessagesSentToLlm[0].content).toBe('Build this complex dashboard');
      expect(userMessagesSentToLlm[0].promptId).not.toBe(failedPromptId);

      // UI chatHistory still retains the failed user turn and error message
      expect(chatStateMock.chatHistory().some(m => m.role === MessageRole.ERROR)).toBe(true);
      expect(
        chatStateMock
          .chatHistory()
          .filter(m => m.role === MessageRole.USER && m.content === 'Build this complex dashboard'),
      ).toHaveLength(2);
    });

    it('preserves a succeeded retry that reuses promptId in getFullMessageContext() on subsequent follow-up turns', async () => {
      llmClientMock.chatStream.mockRejectedValueOnce(new Error('HTTP 503 Service Unavailable'));
      await service.submitPrompt('Build a profile card', [], {promptId: 'reused-prompt-id'});

      const validResponse =
        '{"version": "v0.9", "createSurface": {"surfaceId": "s1", "catalogId": "basic"}}\n';
      llmClientMock.chatStream.mockResolvedValue({
        contentStream: createMockStream([validResponse]),
        complete: Promise.resolve(validResponse),
      });

      // Retry reusing the same promptId and succeed
      await service.submitPrompt('Build a profile card', [], {
        promptId: 'reused-prompt-id',
        retryOfPromptId: 'reused-prompt-id',
      });

      // Submit a subsequent follow-up turn
      await service.submitPrompt('Now add an avatar', [], {promptId: 'followup-prompt-id'});

      const followupMessages = llmClientMock.chatStream.mock.calls[2][0];
      const userMessages = followupMessages.filter(m => m.role === MessageRole.USER);
      expect(userMessages.map(m => m.content)).toEqual([
        'Build a profile card',
        'Now add an avatar',
      ]);
    });

    it('excludes cancelled turns (*You stopped this response.*) and their preceding user messages/attachments from subsequent LLM requests', async () => {
      activeCatalogSignal.set({
        catalogId: 'basic',
        components: {Text: {}},
      });
      chatStateMock.setChatHistory([
        {
          role: MessageRole.USER,
          content: '[{"version":"v0.9","createSurface":{"surfaceId":"s1","catalogId":"basic"}}]',
        },
        {
          role: MessageRole.USER,
          content: 'Cancelled image prompt',
          promptId: 'cancelled-id',
          attachments: [{name: 'screenshot.png', mimeType: 'image/png', data: 'base64'}],
        },
        {role: MessageRole.MODEL, content: '*You stopped this response.*'},
      ]);

      await service.submitPrompt('Text-only follow-up after cancel');

      const sentMessages = llmClientMock.chatStream.mock.calls[0][0];
      expect(sentMessages[0].role).toBe(MessageRole.SYSTEM);
      // Since the cancelled turn with the image attachment was excluded, multimodal guidelines should be omitted
      expect(sentMessages[0].content).not.toContain('## Multimodal & Image-to-UI Guidelines');
      expect(sentMessages.some(m => m.content === '*You stopped this response.*')).toBe(false);
      expect(sentMessages.some(m => m.content === 'Cancelled image prompt')).toBe(false);
      expect(sentMessages.filter(m => m.role === MessageRole.USER).map(m => m.content)).toEqual([
        '[{"version":"v0.9","createSurface":{"surfaceId":"s1","catalogId":"basic"}}]',
        'Text-only follow-up after cancel',
      ]);
    });

    it('excludes un-tagged failed user messages immediately preceding an error while preserving layout snapshots', () => {
      chatStateMock.setChatHistory([
        {
          role: MessageRole.USER,
          content: '[{"version":"v0.9","createSurface":{"surfaceId":"s1","catalogId":"basic"}}]',
          isSnapshot: true,
        },
        {role: MessageRole.USER, content: 'Failed prompt without promptId'},
        {role: MessageRole.ERROR, content: 'Service unavailable'},
        {role: MessageRole.USER, content: 'Successful followup', promptId: 'valid-id'},
      ]);

      const context = service.getFullMessageContext();
      const userContents = context.filter(m => m.role === MessageRole.USER).map(m => m.content);
      expect(userContents).toEqual([
        '[{"version":"v0.9","createSurface":{"surfaceId":"s1","catalogId":"basic"}}]',
        'Successful followup',
      ]);
    });

    it('preserves an earlier succeeded turn when a later retry reusing the same promptId fails', async () => {
      const validResponse =
        '{"version": "v0.9", "createSurface": {"surfaceId": "s1", "catalogId": "basic"}}\n';
      llmClientMock.chatStream.mockResolvedValueOnce({
        contentStream: createMockStream([validResponse]),
        complete: Promise.resolve(validResponse),
      });

      // Turn 1 succeeds with promptId 'p1'
      await service.submitPrompt('Initial succeeded prompt', [], {promptId: 'p1'});

      // Turn 2 reuses promptId 'p1' and fails
      llmClientMock.chatStream.mockRejectedValueOnce(new Error('HTTP 503 Service Unavailable'));
      await service.submitPrompt('Retried prompt that fails', [], {
        promptId: 'p1',
        retryOfPromptId: 'p1',
      });

      const context = service.getFullMessageContext();
      const nonSystem = context.filter(m => m.role !== MessageRole.SYSTEM);
      expect(nonSystem.map(m => ({role: m.role, content: m.content}))).toEqual([
        {role: MessageRole.USER, content: 'Initial succeeded prompt'},
        {
          role: MessageRole.MODEL,
          content: '[{"version":"v0.9","createSurface":{"surfaceId":"s1","catalogId":"basic"}}]',
        },
      ]);
    });

    it('excludes MODEL turns with parseError and their preceding USER prompt and image attachments from context and systemPrompt()', async () => {
      activeCatalogSignal.set({
        catalogId: 'basic',
        components: {Text: {}},
      });
      const unparseableRawText = '<thinking>bad</thinking>\n{"version": "v';
      llmClientMock.chatStream.mockResolvedValueOnce({
        contentStream: createMockStream([unparseableRawText]),
        complete: Promise.resolve(unparseableRawText),
      });

      await service.submitPrompt('Broken image prompt', [
        {name: 'screenshot.png', mimeType: 'image/png', data: 'base64'},
      ]);

      const context = service.getFullMessageContext();
      expect(context).toHaveLength(1);
      expect(context[0].role).toBe(MessageRole.SYSTEM);
      expect(context[0].content).not.toContain('## Multimodal & Image-to-UI Guidelines');
      expect(service.systemPrompt()).not.toContain('## Multimodal & Image-to-UI Guidelines');
    });

    it('excludes a cancelled user prompt even when the prompt text contains an A2UI JSON snippet', () => {
      chatStateMock.setChatHistory([
        {
          role: MessageRole.USER,
          content:
            'Please fix this layout:\n```json\n[{"version":"v0.9","createSurface":{"surfaceId":"s1","catalogId":"basic"}}]\n```',
          promptId: 'cancelled-json-prompt',
        },
        {
          role: MessageRole.MODEL,
          content: '*You stopped this response.*',
          isCancelled: true,
          promptId: 'cancelled-json-prompt',
        },
        {
          role: MessageRole.USER,
          content: 'Fresh prompt',
          promptId: 'fresh-prompt',
        },
      ]);

      const context = service.getFullMessageContext();
      const userMessages = context.filter(m => m.role === MessageRole.USER);
      expect(userMessages.map(m => m.content)).toEqual(['Fresh prompt']);
    });

    it('deduplicates consecutive layout snapshots left adjacent after stripping an intervening failed turn', () => {
      chatStateMock.setChatHistory([
        {
          role: MessageRole.USER,
          content: '[{"version":"v0.9","createSurface":{"surfaceId":"s1","catalogId":"basic"}}]',
          isSnapshot: true,
        },
        {
          role: MessageRole.USER,
          content: 'Failed prompt between snapshots',
          promptId: 'failed-p1',
        },
        {
          role: MessageRole.ERROR,
          content: '503 Service Unavailable',
          promptId: 'failed-p1',
        },
        {
          role: MessageRole.USER,
          content: '[{"version":"v0.9","createSurface":{"surfaceId":"s2","catalogId":"basic"}}]',
          isSnapshot: true,
        },
        {
          role: MessageRole.USER,
          content: 'Follow-up prompt',
          promptId: 'valid-p2',
        },
      ]);

      const context = service.getFullMessageContext();
      const userMessages = context.filter(m => m.role === MessageRole.USER);
      expect(userMessages.map(m => m.content)).toEqual([
        '[{"version":"v0.9","createSurface":{"surfaceId":"s2","catalogId":"basic"}}]',
        'Follow-up prompt',
      ]);
    });

    it('updates the matching MODEL placeholder by promptId when a USER layout snapshot is appended mid-stream', async () => {
      let resolveStream!: (val: string) => void;
      const streamPromise = new Promise<string>(resolve => {
        resolveStream = resolve;
      });
      async function* delayedGenerator() {
        const chunk = await streamPromise;
        yield {content: chunk};
      }
      llmClientMock.chatStream.mockResolvedValueOnce({
        contentStream: delayedGenerator(),
        complete: streamPromise,
      });

      const submitPromise = service.submitPrompt('Prompt with mid-stream snapshot', [], {
        promptId: 'turn-mid-snap',
      });

      const historyDuringStream = chatStateMock.chatHistory();
      expect(historyDuringStream[0]).toEqual(
        expect.objectContaining({
          role: MessageRole.USER,
          content: 'Prompt with mid-stream snapshot',
          isSnapshot: false,
          promptId: 'turn-mid-snap',
        }),
      );

      // Simulate a USER layout snapshot appended after the MODEL placeholder while stream is active
      chatStateMock.updateChatHistory(h => [
        ...h,
        {
          role: MessageRole.USER,
          content:
            '[{"version":"v0.9","createSurface":{"surfaceId":"interleaved","catalogId":"basic"}}]',
          isSnapshot: true,
        },
      ]);

      const validResponse =
        '{"version":"v0.9","createSurface":{"surfaceId":"s1","catalogId":"basic"}}';
      resolveStream(validResponse);
      await submitPromise;

      const historyAfterComplete = chatStateMock.chatHistory();
      const modelTurn = historyAfterComplete.find(
        m => m.role === MessageRole.MODEL && m.promptId === 'turn-mid-snap',
      );
      expect(modelTurn?.content).toBe(`[${validResponse}]`);
    });

    it('excludes a failed or cancelled USER prompt while preserving an interleaved USER layout snapshot', () => {
      chatStateMock.setChatHistory([
        {
          role: MessageRole.USER,
          content: 'Failed prompt before snapshot',
          isSnapshot: false,
          promptId: 'p-failed',
        },
        {
          role: MessageRole.USER,
          content:
            '[{"version":"v0.9","createSurface":{"surfaceId":"kept-snap","catalogId":"basic"}}]',
          isSnapshot: true,
        },
        {
          role: MessageRole.ERROR,
          content: '503 Service Unavailable',
          promptId: 'p-failed',
        },
        {
          role: MessageRole.USER,
          content: 'Cancelled prompt before snapshot',
          isSnapshot: false,
          promptId: 'p-cancelled',
        },
        {
          role: MessageRole.USER,
          content:
            '[{"version":"v0.9","createSurface":{"surfaceId":"kept-snap-2","catalogId":"basic"}}]',
          isSnapshot: true,
        },
        {
          role: MessageRole.MODEL,
          content: '*You stopped this response.*',
          isCancelled: true,
          promptId: 'p-cancelled',
        },
        {
          role: MessageRole.USER,
          content: 'Active prompt',
          isSnapshot: false,
          promptId: 'p-active',
        },
      ]);

      const context = service.getFullMessageContext();
      const userMessages = context.filter(m => m.role === MessageRole.USER);
      expect(userMessages.map(m => m.content)).toEqual([
        '[{"version":"v0.9","createSurface":{"surfaceId":"kept-snap-2","catalogId":"basic"}}]',
        'Active prompt',
      ]);
    });

    it('appends a new ERROR bubble instead of overwriting an earlier completed MODEL turn with a different promptId when no matching MODEL placeholder exists', async () => {
      chatStateMock.setChatHistory([
        {
          role: MessageRole.USER,
          content: 'Earlier succeeded prompt',
          isSnapshot: false,
          promptId: 'earlier-turn',
        },
        {
          role: MessageRole.MODEL,
          content: '[{"version":"v0.9","createSurface":{"surfaceId":"s1","catalogId":"basic"}}]',
          promptId: 'earlier-turn',
        },
      ]);

      llmClientMock.chatStream.mockImplementationOnce(async () => {
        // Remove the newly appended 'later-turn' MODEL placeholder (and USER prompt) so the last
        // entry in chatHistory is the earlier completed MODEL turn with promptId 'earlier-turn'
        chatStateMock.updateChatHistory(h => h.filter(m => m.promptId !== 'later-turn'));
        throw new Error('HTTP 503 Service Unavailable');
      });

      await service.submitPrompt('Later failed prompt', [], {promptId: 'later-turn'});

      const history = chatStateMock.chatHistory();
      expect(history).toHaveLength(3);
      expect(history[1]).toEqual({
        role: MessageRole.MODEL,
        content: '[{"version":"v0.9","createSurface":{"surfaceId":"s1","catalogId":"basic"}}]',
        promptId: 'earlier-turn',
      });
      expect(history[2]).toEqual(
        expect.objectContaining({
          role: MessageRole.ERROR,
          promptId: 'later-turn',
          originalPrompt: 'Later failed prompt',
        }),
      );
    });
  });

  describe('Multi-Catalog & v1.0 Validation', () => {
    const getMerged = () =>
      (service as unknown as {mergedActiveCatalog: () => Catalog | null}).mergedActiveCatalog();

    it('merges component schemas and function schemas across activeCatalogs falling back to activeCatalog', () => {
      activeCatalogSignal.set({
        catalogId: 'primary-cat',
        components: {PrimaryWidget: {type: 'object'}},
        functions: {primaryFn: {description: 'primary'}},
      });

      activeCatalogsSignal.set([
        {
          catalogId: 'primary-cat',
          components: {PrimaryWidget: {type: 'object'}},
          functions: {primaryFn: {description: 'primary'}},
        },
        {
          catalogId: 'secondary-mcp',
          components: {SecondaryWidget: {type: 'object'}},
          functions: {searchTool: {description: 'search tool'}},
        },
      ]);

      const merged = getMerged();
      expect(merged).not.toBeNull();
      expect(merged?.catalogId).toBe('primary-cat');
      expect(merged?.components).toHaveProperty('PrimaryWidget');
      expect(merged?.components).toHaveProperty('SecondaryWidget');
      expect(merged?.functions).toHaveProperty('primaryFn');
      expect(merged?.functions).toHaveProperty('searchTool');
    });

    it('falls back cleanly to activeCatalog when activeCatalogs is empty', () => {
      activeCatalogsSignal.set([]);
      activeCatalogSignal.set({
        catalogId: 'fallback-cat',
        components: {FallbackWidget: {}},
        functions: {},
      });

      const merged = getMerged();
      expect(merged).not.toBeNull();
      expect(merged?.catalogId).toBe('fallback-cat');
      expect(merged?.components).toHaveProperty('FallbackWidget');
    });

    it('heals and validates components registered only in secondary catalog', async () => {
      activeProtocolVersionSignal.set('v1.0');
      activeCatalogsSignal.set([
        {catalogId: 'main-cat', components: {Text: {}}, functions: {}},
        {catalogId: 'mcp-cat', components: {ToolResultViewer: {}}, functions: {search: {}}},
      ]);

      const v10Response =
        '{"version": "1.0", "createSurface": {"surfaceId": "tool-surf", "components": [{"name": "toolresultviewer", "id": "tr1"}]}}';

      llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
        const contentStream = createMockStream([v10Response]);
        return {contentStream, complete: Promise.resolve(v10Response)};
      });

      await service.submitPrompt('Render secondary catalog widget');

      expect(service.pipelineStatus()).toBe(PipelineStatus.READY);
      const history = chatStateMock.chatHistory();
      const lastMsg = history[history.length - 1];
      expect(lastMsg.role).toBe(MessageRole.MODEL);
      expect(lastMsg.componentCount).toBe(1);
      expect(lastMsg.content).toContain('"component":"ToolResultViewer"');
    });

    it('recognizes single-message createSurface with inline components as creating and populating surfaceId in v1.0', async () => {
      activeProtocolVersionSignal.set('v1.0');
      activeCatalogSignal.set({
        catalogId: 'test-cat',
        components: {Text: {}, Button: {}},
      });

      const v10InlinePayload =
        '{"version": "1.0", "createSurface": {"surfaceId": "v1-card", "components": [{"component": "Text", "id": "t1"}, {"component": "Button", "id": "b1"}]}}';

      llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
        const contentStream = createMockStream([v10InlinePayload]);
        return {contentStream, complete: Promise.resolve(v10InlinePayload)};
      });

      await service.submitPrompt('Create v1.0 card');

      expect(service.pipelineStatus()).toBe(PipelineStatus.READY);
      const history = chatStateMock.chatHistory();
      const lastMsg = history[history.length - 1];
      expect(lastMsg.role).toBe(MessageRole.MODEL);
      expect(lastMsg.componentCount).toBe(2);
      expect(stateSyncMock.commitLayoutFromLlm).toHaveBeenCalled();
    });

    it('validates callRendererFunction surfaceId and rejects unknown surfaceId', async () => {
      activeProtocolVersionSignal.set('v1.0');
      activeCatalogSignal.set({catalogId: 'test-cat', components: {}});

      stateSyncMock.activeDraftSignal.set(
        JSON.stringify([{version: '1.0', createSurface: {surfaceId: 'known-surface'}}]),
      );

      const invalidCrfPayload =
        '{"version": "1.0", "callRendererFunction": {"surfaceId": "nonexistent-surface", "functionCallId": "c1", "callFunction": {"catalogId": "test", "call": "fn"}}}';

      llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
        const contentStream = createMockStream([invalidCrfPayload]);
        return {contentStream, complete: Promise.resolve(invalidCrfPayload)};
      });

      await service.submitPrompt('Execute invalid function call');

      expect(service.pipelineStatus()).toBe(PipelineStatus.FAILED);
      const history = chatStateMock.chatHistory();
      const errorMsg = history[history.length - 1];
      expect(errorMsg.role).toBe(MessageRole.ERROR);
      expect(errorMsg.errorDetails).toContain('Surface validation failed');
      expect(errorMsg.errorDetails).toContain('nonexistent-surface');
    });

    it('accepts callRendererFunction targeting an active surface or with omitted surfaceId', async () => {
      activeProtocolVersionSignal.set('v1.0');
      activeCatalogSignal.set({catalogId: 'test-cat', components: {}});

      stateSyncMock.activeDraftSignal.set(
        JSON.stringify([{version: '1.0', createSurface: {surfaceId: 'known-surface'}}]),
      );

      const validCrfPayload =
        '{"version": "1.0", "callRendererFunction": {"surfaceId": "known-surface", "functionCallId": "c1", "callFunction": {"catalogId": "test", "call": "fn"}}}\n' +
        '{"version": "1.0", "callRendererFunction": {"surfaceId": "known-surface", "functionCallId": "c2", "callFunction": {"catalogId": "test", "call": "rootFn"}}}';

      llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
        const contentStream = createMockStream([validCrfPayload]);
        return {contentStream, complete: Promise.resolve(validCrfPayload)};
      });

      await service.submitPrompt('Execute valid function calls');

      expect(service.pipelineStatus()).toBe(PipelineStatus.READY);
      const history = chatStateMock.chatHistory();
      const lastMsg = history[history.length - 1];
      expect(lastMsg.role).toBe(MessageRole.MODEL);
    });

    it('heals missing createSurface.catalogId from mergedActiveCatalog() in v1.0', async () => {
      activeProtocolVersionSignal.set('v1.0');
      activeCatalogSignal.set({
        catalogId: 'auto.healed.catalog',
        components: {Card: {}},
      });

      const payload =
        '{"version": "1.0", "createSurface": {"surfaceId": "card-surf", "components": [{"component": "Card", "id": "c1"}]}}';

      llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
        const contentStream = createMockStream([payload]);
        return {contentStream, complete: Promise.resolve(payload)};
      });

      await service.submitPrompt('Create card without catalogId');

      expect(service.pipelineStatus()).toBe(PipelineStatus.READY);
      expect(stateSyncMock.commitLayoutFromLlm).toHaveBeenCalled();
      const committedText = vi.mocked(stateSyncMock.commitLayoutFromLlm).mock.calls[0][0];
      expect(committedText).toContain('"catalogId": "auto.healed.catalog"');
    });

    it('fails outgoing validation when createSurface has invalid empty catalogId', async () => {
      activeProtocolVersionSignal.set('v1.0');
      activeCatalogSignal.set(null);
      activeCatalogsSignal.set([]);

      const payload =
        '{"version": "1.0", "createSurface": {"surfaceId": "orphan-surf", "catalogId": "", "components": [{"component": "Card", "id": "c1"}]}}';

      llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
        const contentStream = createMockStream([payload]);
        return {contentStream, complete: Promise.resolve(payload)};
      });

      await service.submitPrompt('Create orphan surface');

      expect(service.pipelineStatus()).toBe(PipelineStatus.FAILED);
      const history = chatStateMock.chatHistory();
      const errorMsg = history[history.length - 1];
      expect(errorMsg.role).toBe(MessageRole.ERROR);
      expect(errorMsg.errorDetails).toContain('catalogId must be a non-empty string when provided');
    });

    it('normalizes shorthand callRendererFunction with { call, args } into canonical callFunction', async () => {
      activeProtocolVersionSignal.set('v1.0');
      activeCatalogSignal.set({
        catalogId: 'tools.catalog',
        components: {},
      });

      stateSyncMock.activeDraftSignal.set(
        JSON.stringify([
          {
            version: '1.0',
            createSurface: {surfaceId: 'tools-surface', catalogId: 'tools.catalog'},
          },
        ]),
      );

      const payload =
        '{"version": "1.0", "callRendererFunction": {"surfaceId": "tools-surface", "functionCallId": "call-42", "call": "exportReport", "args": {"format": "pdf"}}}';

      llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
        const contentStream = createMockStream([payload]);
        return {contentStream, complete: Promise.resolve(payload)};
      });

      await service.submitPrompt('Run shorthand exportReport');

      expect(service.pipelineStatus()).toBe(PipelineStatus.READY);
      expect(stateSyncMock.commitLayoutFromLlm).toHaveBeenCalled();
      const committedText = vi.mocked(stateSyncMock.commitLayoutFromLlm).mock.calls[0][0];
      expect(committedText).toContain('"@call": "exportReport"');
      expect(committedText).toContain('"catalogId": "tools.catalog"');
      expect(committedText).not.toContain('"call": "exportReport"');
    });

    it('rejects callRendererFunction targeting a surface that was deleted in the same payload batch', async () => {
      activeProtocolVersionSignal.set('v1.0');
      activeCatalogSignal.set({catalogId: 'test-cat', components: {}});

      stateSyncMock.activeDraftSignal.set(
        JSON.stringify([
          {
            version: '1.0',
            createSurface: {surfaceId: 'surf-to-delete', catalogId: 'test-cat'},
          },
        ]),
      );

      const deleteThenCallPayload =
        '{"version": "1.0", "deleteSurface": {"surfaceId": "surf-to-delete"}}\n' +
        '{"version": "1.0", "callRendererFunction": {"surfaceId": "surf-to-delete", "functionCallId": "c1", "callFunction": {"catalogId": "test-cat", "@call": "refresh"}}}';

      llmClientMock.chatStream = vi.fn(async (): Promise<LlmStreamResponse> => {
        const contentStream = createMockStream([deleteThenCallPayload]);
        return {contentStream, complete: Promise.resolve(deleteThenCallPayload)};
      });

      await service.submitPrompt('Delete surface then call function on it');

      expect(service.pipelineStatus()).toBe(PipelineStatus.FAILED);
      const history = chatStateMock.chatHistory();
      const errorMsg = history[history.length - 1];
      expect(errorMsg.role).toBe(MessageRole.ERROR);
      expect(errorMsg.errorDetails).toContain('Surface validation failed');
      expect(errorMsg.errorDetails).toContain('surf-to-delete');
    });
  });

  describe('per-turn protocol version decision', () => {
    const v10Catalog: CatalogJson = {
      $id: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
      protocolVersion: '1.0',
      components: {Text: {type: 'object'}},
    };
    const v09Catalog: CatalogJson = {
      catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
      protocolVersion: '0.9',
      components: {Text: {type: 'object'}},
    };

    function configureDualRenderer() {
      activeCatalogSignal.set(v10Catalog);
      activeCatalogsSignal.set([v10Catalog, v09Catalog]);
      activeProtocolVersionSignal.set('v1.0');
    }

    function configureV10OnlyRenderer() {
      activeCatalogSignal.set(v10Catalog);
      activeCatalogsSignal.set([v10Catalog]);
      activeProtocolVersionSignal.set('v1.0');
    }

    it('defaults from-scratch prompts on a dual renderer to v1.0', async () => {
      configureDualRenderer();
      stateSyncMock.activeDraftSignal.set(
        JSON.stringify([{createSurface: {surfaceId: 'main', catalogId: v09Catalog.catalogId}}]),
      );
      const v10Response =
        '{"version":"1.0","createSurface":{"surfaceId":"main","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json","components":[{"id":"root","component":"Text","text":"Hi"}]}}';
      llmClientMock.chatStream = vi.fn(async () => ({
        contentStream: createMockStream([v10Response]),
        complete: Promise.resolve(v10Response),
      }));

      await service.submitPrompt('Build a login form');

      const [messages] = llmClientMock.chatStream.mock.calls[0];
      expect(messages[0].content).toContain(v10Catalog['$id']);
      expect(messages[0].content).not.toContain(v09Catalog.catalogId);
      expect(service.pipelineStatus()).toBe(PipelineStatus.READY);
    });

    it('honors an explicit v0.9 ask from scratch on a dual renderer', async () => {
      configureDualRenderer();
      stateSyncMock.activeDraftSignal.set(
        JSON.stringify([{createSurface: {surfaceId: 'main', catalogId: v09Catalog.catalogId}}]),
      );
      const v09Response =
        '{"createSurface":{"surfaceId":"main","catalogId":"https://a2ui.org/specification/v0_9/basic_catalog.json"}}\n' +
        '{"updateComponents":{"surfaceId":"main","components":[{"id":"root","component":"Text","text":"v0.9"}]}}';
      llmClientMock.chatStream = vi.fn(async () => ({
        contentStream: createMockStream([v09Response]),
        complete: Promise.resolve(v09Response),
      }));

      await service.submitPrompt('Build a v0.9 login form');

      const [messages] = llmClientMock.chatStream.mock.calls[0];
      expect(messages[0].content).toContain(v09Catalog.catalogId);
      expect(messages[0].content).not.toContain(v10Catalog['$id']);
      expect(stateSyncMock.commitLayoutFromLlm).toHaveBeenCalledOnce();
      expect(stateSyncMock.activeDraft()).toContain('"v0.9"');
    });

    it('keeps v0.9 when editing an existing v0.9 draft on a dual renderer', async () => {
      configureDualRenderer();
      stateSyncMock.activeDraftSignal.set(CAR_BOOKING);
      const v09Patch =
        '{"updateComponents":{"surfaceId":"booking-card","components":[{"id":"title","component":"Text","text":"Updated"}]}}';
      llmClientMock.chatStream = vi.fn(async () => ({
        contentStream: createMockStream([v09Patch]),
        complete: Promise.resolve(v09Patch),
      }));

      await service.submitPrompt('Update the card heading');

      const [messages] = llmClientMock.chatStream.mock.calls[0];
      expect(messages[0].content).toContain(v09Catalog.catalogId);
      expect(messages[0].content).not.toContain(v10Catalog['$id']);
    });

    it('replaces the draft when the user explicitly requests a different supported version (A2)', async () => {
      configureDualRenderer();
      stateSyncMock.activeDraftSignal.set(
        JSON.stringify([
          {
            version: '1.0',
            createSurface: {
              surfaceId: 'main',
              catalogId: v10Catalog['$id'],
              components: [
                {id: 'old-only', component: 'Text', text: 'Old v1.0'},
                {id: 'root', component: 'Text', text: 'Keep'},
              ],
            },
          },
        ]),
      );
      const v09Replacement =
        '{"createSurface":{"surfaceId":"main","catalogId":"https://a2ui.org/specification/v0_9/basic_catalog.json"}}\n' +
        '{"updateComponents":{"surfaceId":"main","components":[{"id":"root","component":"Text","text":"New v0.9"}]}}';
      llmClientMock.chatStream = vi.fn(async () => ({
        contentStream: createMockStream([v09Replacement]),
        complete: Promise.resolve(v09Replacement),
      }));

      await service.submitPrompt('Rebuild this in v0.9');

      const [messages] = llmClientMock.chatStream.mock.calls[0];
      expect(messages[0].content).toContain(v09Catalog.catalogId);
      expect(stateSyncMock.activeDraft()).not.toContain('old-only');
      expect(stateSyncMock.activeDraft()).toContain('New v0.9');
    });

    it('silently falls back to renderer default and replaces when draft version is unsupported (A3)', async () => {
      configureV10OnlyRenderer();
      stateSyncMock.activeDraftSignal.set(CAR_BOOKING);
      const v10Replacement =
        '{"version":"1.0","createSurface":{"surfaceId":"main","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json","components":[{"id":"root","component":"Text","text":"Replaced in v1.0"}]}}';
      llmClientMock.chatStream = vi.fn(async () => ({
        contentStream: createMockStream([v10Replacement]),
        complete: Promise.resolve(v10Replacement),
      }));

      await service.submitPrompt('Add a submit button');

      const [messages] = llmClientMock.chatStream.mock.calls[0];
      expect(messages[0].content).toContain(v10Catalog['$id']);
      expect(stateSyncMock.activeDraft()).toContain('Replaced in v1.0');
      expect(stateSyncMock.activeDraft()).not.toContain('Car Rental');
      const modelMessages = chatStateMock.chatHistory().filter(m => m.role === MessageRole.MODEL);
      expect(modelMessages.some(m => m.content.includes('supports A2UI'))).toBe(false);
    });

    it('refuses an explicit unsupported version request without calling the LLM', async () => {
      configureV10OnlyRenderer();
      llmClientMock.chatStream.mockClear();

      await service.submitPrompt('Build a v0.9 form');

      expect(llmClientMock.chatStream).not.toHaveBeenCalled();
      expect(service.pipelineStatus()).toBe(PipelineStatus.IDLE);
      const history = chatStateMock.chatHistory();
      expect(history[history.length - 1]).toMatchObject({
        role: MessageRole.MODEL,
        content:
          "The selected renderer supports A2UI v1.0 only, so I can't generate v0.9 for it. Ask again without a version, or select a renderer that supports v0.9.",
      });
    });

    it('re-decides generation version after a switchRenderer tool call changes protocol support', async () => {
      configureDualRenderer();
      stateSyncMock.activeDraftSignal.set(CAR_BOOKING);
      const slackV10Catalog: CatalogJson = {
        $id: 'slack-v10-catalog',
        protocolVersion: '1.0',
        components: {SlackSection: {type: 'object'}},
      };
      rendererSelection.selectRenderer.mockImplementation(async () => {
        activeCatalogSignal.set(slackV10Catalog);
        activeCatalogsSignal.set([slackV10Catalog]);
        activeProtocolVersionSignal.set('v1.0');
      });
      const v10SlackPayload =
        '{"version":"1.0","createSurface":{"surfaceId":"main","catalogId":"slack-v10-catalog","components":[{"id":"root","component":"SlackSection"}]}}';
      llmClientMock.chatStream = vi
        .fn()
        .mockResolvedValueOnce(toolStream())
        .mockResolvedValueOnce({
          contentStream: createMockStream([v10SlackPayload]),
          complete: Promise.resolve(v10SlackPayload),
        });

      await service.submitPrompt('Send this to Slack');

      expect(llmClientMock.chatStream).toHaveBeenCalledTimes(2);
      const [secondCallMessages] = llmClientMock.chatStream.mock.calls[1];
      expect(secondCallMessages[0].content).toContain('slack-v10-catalog');
      expect(secondCallMessages[0].content).toContain(
        'emit a single complete createSurface message with inline components and dataModel',
      );
      expect(secondCallMessages[0].content).not.toContain(
        'createSurface/updateComponents/updateDataModel',
      );
      expect(secondCallMessages[0].content).not.toContain('IMPORTANT: Replace the current UI');
      expect(stateSyncMock.activeDraft()).toContain('SlackSection');
      expect(stateSyncMock.activeDraft()).not.toContain('Car Rental');
    });

    it('keeps edited v1.0 layout snapshot and uses v0.9 switch suffix when switching to a v0.9-only renderer (T5, T10)', async () => {
      configureDualRenderer();
      const editedV10Draft = JSON.stringify([
        {
          version: '1.0',
          createSurface: {
            surfaceId: 'edited-v10',
            catalogId: v10Catalog['$id'],
            components: [{id: 'root', component: 'Text', text: 'User Edited v1.0'}],
          },
        },
      ]);
      stateSyncMock.activeDraftSignal.set(editedV10Draft);
      stateSyncMock.hasEditedDraft.mockReturnValue(true);
      chatStateMock.setChatHistory([
        {role: MessageRole.USER, content: editedV10Draft, isSnapshot: true},
      ]);

      const slackV09Catalog: CatalogJson = {
        catalogId: 'slack-v09-catalog',
        protocolVersion: '0.9',
        components: {SlackSection: {type: 'object'}},
      };
      rendererSelection.selectRenderer.mockImplementation(async () => {
        activeCatalogSignal.set(slackV09Catalog);
        activeCatalogsSignal.set([slackV09Catalog]);
        activeProtocolVersionSignal.set('v0.9');
        configProviderMock.rendererUrl.set('samples/react-slack-catalog/');
      });
      const v09SlackPayload =
        '{"version":"v0.9","createSurface":{"surfaceId":"main","catalogId":"slack-v09-catalog"}}\n' +
        '{"version":"v0.9","updateComponents":{"surfaceId":"main","components":[{"id":"root","component":"SlackSection"}]}}';
      llmClientMock.chatStream = vi
        .fn()
        .mockResolvedValueOnce(toolStream())
        .mockResolvedValueOnce({
          contentStream: createMockStream([v09SlackPayload]),
          complete: Promise.resolve(v09SlackPayload),
        });

      await service.submitPrompt('Send this to Slack');

      expect(llmClientMock.chatStream).toHaveBeenCalledTimes(2);
      const [secondCallMessages] = llmClientMock.chatStream.mock.calls[1];
      expect(secondCallMessages[0].content).toContain('slack-v09-catalog');
      expect(secondCallMessages[0].content).toContain(
        'emit a complete createSurface/updateComponents/updateDataModel sequence',
      );
      expect(secondCallMessages[0].content).not.toContain('IMPORTANT: Replace the current UI');
      expect(secondCallMessages.some(m => m.content === editedV10Draft)).toBe(true);
    });

    it('keeps local unsupported-version refusals visible in chatHistory while excluding them from later LLM requests', async () => {
      configureV10OnlyRenderer();
      await service.submitPrompt('Build a v0.9 form');

      const v10Response =
        '{"version":"1.0","createSurface":{"surfaceId":"main","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json","components":[{"id":"root","component":"Text","text":"Hi"}]}}';
      llmClientMock.chatStream = vi.fn(async () => ({
        contentStream: createMockStream([v10Response]),
        complete: Promise.resolve(v10Response),
      }));

      await service.submitPrompt('Build a login form');

      expect(llmClientMock.chatStream).toHaveBeenCalledTimes(1);
      const [nextMessages] = llmClientMock.chatStream.mock.calls[0];
      expect(nextMessages.some(m => m.content === 'Build a v0.9 form')).toBe(false);
      expect(nextMessages.some(m => m.content.includes('supports A2UI v1.0 only'))).toBe(false);
      expect(nextMessages.some(m => m.content === 'Build a login form')).toBe(true);

      const history = chatStateMock.chatHistory();
      expect(history.some(m => m.content === 'Build a v0.9 form')).toBe(true);
      expect(history.some(m => m.content.includes('supports A2UI v1.0 only'))).toBe(true);
    });

    it('excludes switchRenderer unsupported-version refusal pairs from later LLM requests while keeping them in chatHistory', async () => {
      configureDualRenderer();
      rendererSelection.selectRenderer.mockImplementation(async () => {
        activeCatalogSignal.set(v10Catalog);
        activeCatalogsSignal.set([v10Catalog]);
        activeProtocolVersionSignal.set('v1.0');
        configProviderMock.rendererUrl.set('samples/react-slack-catalog/');
      });
      const v10Response =
        '{"version":"1.0","createSurface":{"surfaceId":"main","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json","components":[{"id":"root","component":"Text","text":"Hi"}]}}';
      llmClientMock.chatStream = vi
        .fn()
        .mockResolvedValueOnce(toolStream())
        .mockResolvedValueOnce({
          contentStream: createMockStream([v10Response]),
          complete: Promise.resolve(v10Response),
        });

      await service.submitPrompt('Make a v0.9 card on the target renderer');
      expect(llmClientMock.chatStream).toHaveBeenCalledTimes(1);
      expect(
        chatStateMock.chatHistory().some(m => m.content.includes('supports A2UI v1.0 only')),
      ).toBe(true);

      await service.submitPrompt('Build a login form');

      expect(llmClientMock.chatStream).toHaveBeenCalledTimes(2);
      const [followUpMessages] = llmClientMock.chatStream.mock.calls[1];
      expect(
        followUpMessages.some(m => m.content === 'Make a v0.9 card on the target renderer'),
      ).toBe(false);
      expect(followUpMessages.some(m => m.content.includes('supports A2UI v1.0 only'))).toBe(false);
      expect(followUpMessages.some(m => m.content === 'Build a login form')).toBe(true);

      const history = chatStateMock.chatHistory();
      expect(history.some(m => m.content === 'Make a v0.9 card on the target renderer')).toBe(true);
      expect(history.some(m => m.content.includes('supports A2UI v1.0 only'))).toBe(true);
    });

    it('validates and heals non-default v0.9 LLM output against v0.9 catalogs instead of default v1.0 catalogs (I3)', async () => {
      const v10TextOnly: CatalogJson = {
        $id: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
        protocolVersion: '1.0',
        components: {Text: {type: 'object', properties: {text: {type: 'string'}}}},
      };
      const v09WithLegacyCard: CatalogJson = {
        catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
        protocolVersion: '0.9',
        components: {
          LegacyCard: {type: 'object', properties: {title: {type: 'string'}}},
        },
      };
      activeCatalogSignal.set(v10TextOnly);
      activeCatalogsSignal.set([v10TextOnly, v09WithLegacyCard]);
      activeProtocolVersionSignal.set('v1.0');
      stateSyncMock.activeDraftSignal.set('');

      const v09LegacyPayload =
        '{"version":"v0.9","createSurface":{"surfaceId":"main","catalogId":"https://a2ui.org/specification/v0_9/basic_catalog.json"}}\n' +
        '{"version":"v0.9","updateComponents":{"surfaceId":"main","components":[{"id":"root","component":"legacycard","title":"Hello"}]}}';
      llmClientMock.chatStream = vi.fn(async () => ({
        contentStream: createMockStream([v09LegacyPayload]),
        complete: Promise.resolve(v09LegacyPayload),
      }));

      await service.submitPrompt('Build a v0.9 legacy card');

      expect(service.pipelineStatus()).toBe(PipelineStatus.READY);
      expect(stateSyncMock.activeDraft()).toContain('"LegacyCard"');
    });

    it('validates and heals non-default v1.0 LLM output against v1.0 catalogs on a v0.9-default renderer (I3)', async () => {
      const v09TextOnly: CatalogJson = {
        catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
        protocolVersion: '0.9',
        components: {Text: {type: 'object', properties: {text: {type: 'string'}}}},
      };
      const v10WithBadge: CatalogJson = {
        $id: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
        protocolVersion: '1.0',
        components: {
          V10Badge: {type: 'object', properties: {label: {type: 'string'}}},
        },
      };
      activeCatalogSignal.set(v09TextOnly);
      activeCatalogsSignal.set([v09TextOnly, v10WithBadge]);
      activeProtocolVersionSignal.set('v0.9');
      stateSyncMock.activeDraftSignal.set('');

      const v10BadgePayload =
        '{"version":"1.0","createSurface":{"surfaceId":"main","components":[{"id":"root","component":"V10Badge","label":"New"}]}}';
      llmClientMock.chatStream = vi.fn(async () => ({
        contentStream: createMockStream([v10BadgePayload]),
        complete: Promise.resolve(v10BadgePayload),
      }));

      await service.submitPrompt('Build a v1.0 badge');

      expect(service.pipelineStatus()).toBe(PipelineStatus.READY);
      expect(stateSyncMock.activeDraft()).toContain('V10Badge');
      expect(stateSyncMock.activeDraft()).toContain(v10WithBadge['$id']);
    });
  });

  describe('Component Comments Context', () => {
    const sampleCatalog: Catalog = {
      catalogId: 'basic',
      components: {
        Column: {
          properties: {
            children: {
              $ref: 'https://a2ui.org/specification/v0_9/common_types.json#/$defs/ChildList',
            },
          },
        },
        Button: {
          properties: {
            child: {
              $ref: 'https://a2ui.org/specification/v0_9/common_types.json#/$defs/ComponentId',
            },
          },
        },
        Text: {properties: {text: {type: 'string'}}},
      },
    };

    function v09Draft(
      components: ReadonlyArray<Record<string, unknown>>,
      surfaceId = 's1',
    ): string {
      return JSON.stringify([
        {version: 'v0.9', createSurface: {surfaceId, catalogId: 'basic'}},
        {version: 'v0.9', updateComponents: {surfaceId, components}},
      ]);
    }

    beforeEach(() => {
      activeCatalogSignal.set(sampleCatalog);
      activeCatalogsSignal.set([sampleCatalog]);
    });

    it('sends targeted component and descendant context to the LLM while keeping clean user history', async () => {
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Change the label to Book Now',
      };
      stateSyncMock.activeDraftSignal.set(
        v09Draft([
          {id: 'root', component: 'Column', children: ['cta_btn']},
          {id: 'cta_btn', component: 'Button', child: 'cta_label'},
          {id: 'cta_label', component: 'Text', text: 'Search Cars'},
        ]),
      );

      await service.submitPrompt('Apply my feedback', [], {
        componentComments: [comment],
      });

      const userTurn = chatStateMock.chatHistory()[0];
      const sentUserMessage = llmClientMock.chatStream.mock.calls[0][0].at(-1);
      expect(userTurn).toEqual(
        expect.objectContaining({
          role: MessageRole.USER,
          content: 'Apply my feedback',
          componentComments: [comment],
        }),
      );
      expect(sentUserMessage?.content).toContain('Apply my feedback');
      expect(sentUserMessage?.content).toContain('## Component Comments');
      expect(sentUserMessage?.content).toContain('Surface "s1", Component "cta_btn" ("Button")');
      expect(sentUserMessage?.content).toContain('Comment: Change the label to Book Now');
      expect(sentUserMessage?.content).toContain(
        'Current component: {"id":"cta_btn","component":"Button","child":"cta_label"}',
      );
      expect(sentUserMessage?.content).toContain(
        '"cta_label" ("Text"): {"id":"cta_label","component":"Text","text":"Search Cars"}',
      );
    });

    it('allows submitting component comments with an empty prompt string', async () => {
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Change the label to Book Now',
      };
      stateSyncMock.activeDraftSignal.set(
        v09Draft([{id: 'cta_btn', component: 'Button', child: 'cta_label'}]),
      );

      await service.submitPrompt('', [], {
        componentComments: [comment],
      });

      expect(llmClientMock.chatStream).toHaveBeenCalledTimes(1);
      const sentUserMessage = llmClientMock.chatStream.mock.calls[0][0].at(-1);
      expect(sentUserMessage?.content.startsWith('## Component Comments')).toBe(true);
      expect(sentUserMessage?.content).toContain('Comment: Change the label to Book Now');
    });

    it('ignores submissions with an empty prompt and whitespace-only comments', async () => {
      await service.submitPrompt('   ', [], {
        componentComments: [
          {
            surfaceId: 's1',
            componentId: 'cta_btn',
            componentType: 'Button',
            text: '   \n\t  ',
          },
        ],
      });

      expect(llmClientMock.chatStream).not.toHaveBeenCalled();
      expect(chatStateMock.chatHistory()).toEqual([]);
    });

    it('preserves componentComments on retryable error bubbles even when prompt text is empty', async () => {
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Change the label to Book Now',
      };
      stateSyncMock.activeDraftSignal.set(
        v09Draft([{id: 'cta_btn', component: 'Button', child: 'cta_label'}]),
      );
      llmClientMock.chatStream.mockRejectedValueOnce(new Error('HTTP 504 Gateway Timeout'));

      await service.submitPrompt('', [], {
        promptId: 'comment-only-1',
        componentComments: [comment],
      });

      const errorTurn = chatStateMock.chatHistory().at(-1);
      expect(errorTurn).toEqual(
        expect.objectContaining({
          role: MessageRole.ERROR,
          isRetryable: true,
          originalPrompt: '',
          componentComments: [comment],
          promptId: 'comment-only-1',
        }),
      );
      expect(TestBed.inject(ComponentComments).comments()).toEqual([]);
    });

    it('omits componentComments on non-retryable error bubbles and restores them to pending comments', async () => {
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Change the label to Book Now',
      };
      vi.spyOn(TestBed.inject(ChatErrorFormatterService), 'parseError').mockReturnValueOnce({
        errorTitle: 'Fatal Failure',
        errorMessage: 'Request cannot be retried.',
        errorTip: '',
        isRetryable: false,
        showDetails: false,
        isConnectivityFailure: false,
      });
      llmClientMock.chatStream.mockRejectedValueOnce(new Error('Fatal error'));

      await service.submitPrompt('', [], {
        promptId: 'comment-non-retryable-1',
        componentComments: [comment],
      });

      const errorTurn = chatStateMock.chatHistory().at(-1);
      expect(errorTurn?.role).toBe(MessageRole.ERROR);
      expect(errorTurn?.isRetryable).toBeUndefined();
      expect(errorTurn?.componentComments).toBeUndefined();
      expect(TestBed.inject(ComponentComments).comments()).toEqual([comment]);
    });

    it('clears pending component comments when starting a new session', () => {
      const componentComments = TestBed.inject(ComponentComments);
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Change the label to Book Now',
      });

      service.startNewSession();

      expect(componentComments.count()).toBe(0);
    });

    it('clears pending component comments when wiping environment cache', () => {
      const componentComments = TestBed.inject(ComponentComments);
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Change the label to Book Now',
      });

      service.wipeEnvironmentCache();

      expect(componentComments.count()).toBe(0);
    });

    it('clears pending component comments when the renderer changes with an unedited canvas', async () => {
      const componentComments = TestBed.inject(ComponentComments);
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Change the label to Book Now',
      });

      await changeRenderer();

      expect(componentComments.count()).toBe(0);
    });

    it('keeps pending component comments when the renderer changes after an edit', async () => {
      stateSyncMock.hasEditedDraft.mockReturnValue(true);
      const componentComments = TestBed.inject(ComponentComments);
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Change the label to Book Now',
      };
      componentComments.setComment(comment);

      await changeRenderer();

      expect(componentComments.comments()).toEqual([comment]);
    });

    it('resolves commented descendants using the draft protocol version catalog even when the prompt switches to v1.0', async () => {
      const v10Catalog: CatalogJson = {
        $id: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
        protocolVersion: '1.0',
        components: {
          Text: {type: 'object', properties: {text: {type: 'string'}}},
        },
      };
      const v09Catalog: CatalogJson = {
        catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
        protocolVersion: '0.9',
        components: {
          Modal: {
            properties: {
              trigger: {
                $ref: 'https://a2ui.org/specification/v0_9/common_types.json#/$defs/ComponentId',
              },
            },
          },
          Text: {type: 'object', properties: {text: {type: 'string'}}},
        },
      };
      activeCatalogSignal.set(v10Catalog);
      activeCatalogsSignal.set([v10Catalog, v09Catalog]);
      activeProtocolVersionSignal.set('v1.0');
      stateSyncMock.activeDraftSignal.set(
        JSON.stringify([
          {
            version: 'v0.9',
            createSurface: {
              surfaceId: 'legacy-surface',
              catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
            },
          },
          {
            version: 'v0.9',
            updateComponents: {
              surfaceId: 'legacy-surface',
              components: [
                {id: 'root', component: 'Modal', trigger: 'open_btn'},
                {id: 'open_btn', component: 'Text', text: 'Open'},
              ],
            },
          },
        ]),
      );

      await service.submitPrompt('Rewrite the modal in A2UI v1.0', [], {
        componentComments: [
          {
            surfaceId: 'legacy-surface',
            componentId: 'root',
            componentType: 'Modal',
            text: 'Rename trigger text',
          },
        ],
      });

      const sentUserMessage = llmClientMock.chatStream.mock.calls[0][0].at(-1);
      expect(sentUserMessage?.role).toBe(MessageRole.USER);
      expect(sentUserMessage?.content).toContain(
        '"open_btn" ("Text"): {"id":"open_btn","component":"Text","text":"Open"}',
      );
    });

    it('falls back to mergedActiveCatalog when the draft protocol version has no announced catalogs', async () => {
      const primaryV10Catalog: CatalogJson = {
        $id: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
        protocolVersion: '1.0',
        components: {
          Text: {type: 'object', properties: {text: {type: 'string'}}},
        },
      };
      const secondaryV10Catalog: CatalogJson = {
        $id: 'https://example.com/custom-v10-catalog.json',
        protocolVersion: '1.0',
        components: {
          CustomWrapper: {
            properties: {
              inner: {
                $ref: 'https://a2ui.org/specification/v1_0/common_types.json#/$defs/ComponentId',
              },
            },
          },
        },
      };
      activeCatalogSignal.set(primaryV10Catalog);
      activeCatalogsSignal.set([primaryV10Catalog, secondaryV10Catalog]);
      activeProtocolVersionSignal.set('v1.0');
      stateSyncMock.activeDraftSignal.set(
        JSON.stringify([
          {
            version: 'v0.9',
            createSurface: {
              surfaceId: 'legacy-surface',
              catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
            },
          },
          {
            version: 'v0.9',
            updateComponents: {
              surfaceId: 'legacy-surface',
              components: [
                {id: 'wrap', component: 'CustomWrapper', inner: 'leaf'},
                {id: 'leaf', component: 'Text', text: 'Nested'},
              ],
            },
          },
        ]),
      );

      await service.submitPrompt('Update wrapper', [], {
        componentComments: [
          {
            surfaceId: 'legacy-surface',
            componentId: 'wrap',
            componentType: 'CustomWrapper',
            text: 'Adjust padding',
          },
        ],
      });

      const sentUserMessage = llmClientMock.chatStream.mock.calls[0][0].at(-1);
      expect(sentUserMessage?.role).toBe(MessageRole.USER);
      expect(sentUserMessage?.content).toContain(
        '"leaf" ("Text"): {"id":"leaf","component":"Text","text":"Nested"}',
      );
    });

    it('replays expanded llmContent for a previous comment-only turn on follow-up turns', async () => {
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Change the label to Book Now',
      };
      stateSyncMock.activeDraftSignal.set(
        v09Draft([
          {id: 'root', component: 'Column', children: ['cta_btn']},
          {id: 'cta_btn', component: 'Button', child: 'cta_label'},
          {id: 'cta_label', component: 'Text', text: 'Search Cars'},
        ]),
      );

      await service.submitPrompt('', [], {
        componentComments: [comment],
      });
      await service.submitPrompt('Also make the button full width');

      expect(llmClientMock.chatStream).toHaveBeenCalledTimes(2);
      const firstHistoryTurn = chatStateMock.chatHistory()[0];
      expect(firstHistoryTurn).toEqual(
        expect.objectContaining({
          role: MessageRole.USER,
          content: '',
          componentComments: [comment],
        }),
      );
      const secondTurnMessages = llmClientMock.chatStream.mock.calls[1][0];
      const replayedFirstUserTurn = secondTurnMessages.find(
        m => m.role === MessageRole.USER && m.content.includes('## Component Comments'),
      );
      expect(replayedFirstUserTurn?.content).toContain('Comment: Change the label to Book Now');
      expect(replayedFirstUserTurn?.content).toContain(
        'Current component: {"id":"cta_btn","component":"Button","child":"cta_label"}',
      );
      expect(secondTurnMessages.at(-1)?.content).toBe('Also make the button full width');
    });

    it('excludes failed and cancelled commented turns from subsequent LLM requests', async () => {
      const failedComment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Failed comment note',
      };
      const cancelledComment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Cancelled comment note',
      };
      stateSyncMock.activeDraftSignal.set(
        v09Draft([{id: 'cta_btn', component: 'Button', child: 'cta_label'}]),
      );

      llmClientMock.chatStream.mockRejectedValueOnce(new Error('HTTP 504 Gateway Timeout'));
      await service.submitPrompt('', [], {
        componentComments: [failedComment],
      });

      const cancellable = createStreamAwaitingCancel();
      llmClientMock.chatStream.mockResolvedValueOnce(cancellable.response);
      const cancelledSubmission = service.submitPrompt('Refine cancelled button', [], {
        componentComments: [cancelledComment],
      });
      await cancellable.started;
      service.cancelActiveStream();
      await cancelledSubmission;

      await service.submitPrompt('Add a subtitle');

      expect(llmClientMock.chatStream).toHaveBeenCalledTimes(3);
      const followUpMessages = llmClientMock.chatStream.mock.calls[2][0];
      expect(followUpMessages.some(m => m.content.includes('Failed comment note'))).toBe(false);
      expect(followUpMessages.some(m => m.content.includes('Cancelled comment note'))).toBe(false);
      expect(followUpMessages.some(m => m.content.includes('Refine cancelled button'))).toBe(false);
      expect(followUpMessages.at(-1)?.content).toBe('Add a subtitle');
    });

    it('preserves componentComments on visible unsupported-request refusals while omitting them from later LLM requests', async () => {
      const v10OnlyCatalog: CatalogJson = {
        $id: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
        protocolVersion: '1.0',
        components: {Text: {type: 'object'}},
      };
      activeCatalogSignal.set(v10OnlyCatalog);
      activeCatalogsSignal.set([v10OnlyCatalog]);
      activeProtocolVersionSignal.set('v1.0');
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Use v0.9 button style',
      };

      await service.submitPrompt('Build a v0.9 form', [], {
        componentComments: [comment],
      });

      expect(llmClientMock.chatStream).not.toHaveBeenCalled();
      const historyAfterRefusal = chatStateMock.chatHistory();
      expect(historyAfterRefusal[0]).toEqual(
        expect.objectContaining({
          role: MessageRole.USER,
          content: 'Build a v0.9 form',
          componentComments: [comment],
        }),
      );
      expect(historyAfterRefusal[1]).toEqual(
        expect.objectContaining({
          role: MessageRole.MODEL,
          isRefusal: true,
        }),
      );
      expect(TestBed.inject(ComponentComments).comments()).toEqual([comment]);

      const v10Response =
        '{"version":"1.0","createSurface":{"surfaceId":"main","catalogId":"https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json","components":[{"id":"root","component":"Text","text":"Hi"}]}}';
      llmClientMock.chatStream = vi.fn(async () => ({
        contentStream: createMockStream([v10Response]),
        complete: Promise.resolve(v10Response),
      }));

      await service.submitPrompt('Build a login form');

      expect(llmClientMock.chatStream).toHaveBeenCalledTimes(1);
      const [nextMessages] = llmClientMock.chatStream.mock.calls[0];
      expect(nextMessages.some(m => m.content.includes('Build a v0.9 form'))).toBe(false);
      expect(nextMessages.some(m => m.content.includes('Use v0.9 button style'))).toBe(false);
      expect(nextMessages.some(m => m.content === 'Build a login form')).toBe(true);
    });

    it('restores submitted comments when the user cancels an active stream without overwriting newer live comments', async () => {
      const componentComments = TestBed.inject(ComponentComments);
      const firstComment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Make primary',
      };
      const secondComment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_label',
        componentType: 'Text',
        text: 'Rename to Reserve',
      };
      const newerLiveComment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Use secondary instead',
      };
      componentComments.setComment(newerLiveComment);

      const cancellable = createStreamAwaitingCancel();
      llmClientMock.chatStream.mockResolvedValueOnce(cancellable.response);
      const submission = service.submitPrompt('Apply feedback', [], {
        componentComments: [firstComment, secondComment],
      });
      await cancellable.started;
      service.cancelActiveStream();
      await submission;

      expect(componentComments.comments()).toEqual([newerLiveComment, secondComment]);
    });

    it('restores submitted comments when a renderer change cancels an active stream on an edited draft', async () => {
      stateSyncMock.hasEditedDraft.mockReturnValue(true);
      const componentComments = TestBed.inject(ComponentComments);
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Keep on edited draft',
      };

      const cancellable = createStreamAwaitingCancel();
      llmClientMock.chatStream.mockResolvedValueOnce(cancellable.response);
      const submission = service.submitPrompt('Update button', [], {
        componentComments: [comment],
      });
      await cancellable.started;
      await changeRenderer();
      await submission;

      expect(componentComments.comments()).toEqual([comment]);
    });

    it('does not restore submitted comments when startNewSession resets the session mid-stream', async () => {
      const componentComments = TestBed.inject(ComponentComments);
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Should not leak into new session',
      };

      const cancellable = createStreamAwaitingCancel();
      llmClientMock.chatStream.mockResolvedValueOnce(cancellable.response);
      const submission = service.submitPrompt('Reset me', [], {
        componentComments: [comment],
      });
      await cancellable.started;
      service.startNewSession();
      await submission;

      expect(componentComments.comments()).toEqual([]);
    });

    it('does not restore submitted comments when an unedited renderer change resets the session mid-stream', async () => {
      stateSyncMock.hasEditedDraft.mockReturnValue(false);
      const componentComments = TestBed.inject(ComponentComments);
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Should not leak into new renderer sample',
      };

      const cancellable = createStreamAwaitingCancel();
      llmClientMock.chatStream.mockResolvedValueOnce(cancellable.response);
      const submission = service.submitPrompt('Switch renderer on sample', [], {
        componentComments: [comment],
      });
      await cancellable.started;
      await changeRenderer();
      await submission;

      expect(componentComments.comments()).toEqual([]);
    });

    function setupUnsupportedRendererToolSwitch(): void {
      const v10Catalog: CatalogJson = {
        $id: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
        protocolVersion: '1.0',
        components: {Text: {type: 'object'}},
      };
      const v09Catalog: CatalogJson = {
        catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
        protocolVersion: '0.9',
        components: {Text: {type: 'object'}},
      };
      activeCatalogSignal.set(v10Catalog);
      activeCatalogsSignal.set([v10Catalog, v09Catalog]);
      activeProtocolVersionSignal.set('v1.0');
      rendererSelection.selectRenderer.mockImplementation(async () => {
        activeCatalogSignal.set(v10Catalog);
        activeCatalogsSignal.set([v10Catalog]);
        activeProtocolVersionSignal.set('v1.0');
        configProviderMock.rendererUrl.set('samples/react-slack-catalog/');
      });
      llmClientMock.chatStream.mockResolvedValueOnce(toolStream());
    }

    it('restores submitted comments when a renderer tool switch keeps an edited draft and ends in an unsupported-request refusal', async () => {
      stateSyncMock.hasEditedDraft.mockReturnValue(true);
      setupUnsupportedRendererToolSwitch();
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Preserve across tool refusal',
      };

      await service.submitPrompt('Make a v0.9 card on the target renderer', [], {
        componentComments: [comment],
      });

      expect(chatStateMock.chatHistory().at(-1)?.isRefusal).toBe(true);
      expect(TestBed.inject(ComponentComments).comments()).toEqual([comment]);
    });

    it('does not restore submitted comments when a renderer tool switch replaces an unedited sample and ends in an unsupported-request refusal', async () => {
      stateSyncMock.hasEditedDraft.mockReturnValue(false);
      setupUnsupportedRendererToolSwitch();
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Drop when sample is replaced',
      };

      await service.submitPrompt('Make a v0.9 card on the target renderer', [], {
        componentComments: [comment],
      });

      expect(chatStateMock.chatHistory().at(-1)?.isRefusal).toBe(true);
      expect(stateSyncMock.flushDraft).toHaveBeenCalledOnce();
      expect(TestBed.inject(ComponentComments).comments()).toEqual([]);
    });

    function setupRendererToolSwitch(): void {
      rendererSelection.selectRenderer.mockImplementation(async () => {
        configProviderMock.rendererUrl.set('samples/react-slack-catalog/');
        activeCatalogSignal.set({
          catalogId: 'slack-catalog',
          components: {Text: {type: 'object'}},
        });
      });
      llmClientMock.chatStream.mockResolvedValueOnce(toolStream());
    }

    it('strips old-sample component JSON from comment turns on a sample-replacing renderer tool switch and subsequent turns', async () => {
      stateSyncMock.hasEditedDraft.mockReturnValue(false);
      stateSyncMock.activeDraftSignal.set(
        v09Draft([
          {id: 'cta_btn', component: 'Button', child: 'cta_label'},
          {id: 'cta_label', component: 'Text', text: 'Old Sample Label'},
        ]),
      );
      setupRendererToolSwitch();
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Make this a Slack approval action',
      };

      await service.submitPrompt('Switch to Slack', [], {
        componentComments: [comment],
      });
      await service.submitPrompt('Now add a timestamp');

      expect(llmClientMock.chatStream).toHaveBeenCalledTimes(3);
      const [firstMessages] = llmClientMock.chatStream.mock.calls[0];
      const [postSwitchMessages] = llmClientMock.chatStream.mock.calls[1];
      const [followUpMessages] = llmClientMock.chatStream.mock.calls[2];
      const firstUser = firstMessages.find(m => m.role === MessageRole.USER);
      const postSwitchUser = postSwitchMessages.find(m => m.role === MessageRole.USER);
      const replayedUser = followUpMessages.find(m => m.role === MessageRole.USER);

      expect(firstUser?.content).toContain('Current component:');
      expect(firstUser?.content).toContain('Old Sample Label');
      expect(postSwitchUser?.content).toContain('Switch to Slack');
      expect(postSwitchUser?.content).toContain('Make this a Slack approval action');
      expect(postSwitchUser?.content).not.toContain('Current component:');
      expect(postSwitchUser?.content).not.toContain('Old Sample Label');
      expect(replayedUser?.content).toContain('Make this a Slack approval action');
      expect(replayedUser?.content).not.toContain('Current component:');
      expect(replayedUser?.content).not.toContain('Old Sample Label');

      const visibleUserTurn = chatStateMock
        .chatHistory()
        .find(m => m.role === MessageRole.USER && m.content === 'Switch to Slack');
      expect(visibleUserTurn?.componentComments).toEqual([comment]);
    });

    it('keeps edited-draft component JSON on comment turns when a renderer tool switch preserves an edited draft', async () => {
      stateSyncMock.hasEditedDraft.mockReturnValue(true);
      stateSyncMock.activeDraftSignal.set(
        v09Draft([
          {id: 'cta_btn', component: 'Button', child: 'cta_label'},
          {id: 'cta_label', component: 'Text', text: 'Edited Label'},
        ]),
      );
      setupRendererToolSwitch();
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Keep this button style',
      };

      await service.submitPrompt('Convert this to Slack', [], {
        componentComments: [comment],
      });

      expect(llmClientMock.chatStream).toHaveBeenCalledTimes(2);
      const [postSwitchMessages] = llmClientMock.chatStream.mock.calls[1];
      const postSwitchUser = postSwitchMessages.find(m => m.role === MessageRole.USER);
      expect(postSwitchUser?.content).toContain('Current component:');
      expect(postSwitchUser?.content).toContain('Edited Label');
      expect(postSwitchUser?.content).toContain('Keep this button style');
    });

    it('omits replaced-sample comments from retryable error bubbles after a sample-replacing renderer tool switch', async () => {
      stateSyncMock.hasEditedDraft.mockReturnValue(false);
      setupRendererToolSwitch();
      llmClientMock.chatStream.mockRejectedValueOnce(new Error('HTTP 503 Service Unavailable'));
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Drop before retryable error',
      };

      await service.submitPrompt('Switch to Slack', [], {
        componentComments: [comment],
      });

      const errorTurn = chatStateMock.chatHistory().at(-1);
      expect(errorTurn?.role).toBe(MessageRole.ERROR);
      expect(errorTurn?.isRetryable).toBe(true);
      expect(errorTurn?.originalPrompt).toBe('Switch to Slack');
      expect(errorTurn?.componentComments).toBeUndefined();
      expect(TestBed.inject(ComponentComments).comments()).toEqual([]);
    });

    it('disables retry on 503 errors when a sample-replacing renderer tool switch invalidates a comment-only prompt', async () => {
      stateSyncMock.hasEditedDraft.mockReturnValue(false);
      setupRendererToolSwitch();
      llmClientMock.chatStream.mockRejectedValueOnce(new Error('HTTP 503 Service Unavailable'));
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Comment-only prompt on replaced sample',
      };

      await service.submitPrompt('', [], {
        componentComments: [comment],
      });

      const errorTurn = chatStateMock.chatHistory().at(-1);
      expect(errorTurn?.role).toBe(MessageRole.ERROR);
      expect(errorTurn?.isRetryable).toBeUndefined();
      expect(errorTurn?.componentComments).toBeUndefined();
      expect(TestBed.inject(ComponentComments).comments()).toEqual([]);
    });

    it('does not restore submitted comments when a sample-replacing tool switch is cancelled after the preview changes renderers', async () => {
      stateSyncMock.hasEditedDraft.mockReturnValue(false);
      const started = createDeferred<void>();
      rendererSelection.selectRenderer.mockImplementation(async (_id, signal) => {
        configProviderMock.rendererUrl.set('samples/react-slack-catalog/');
        started.resolve();
        await new Promise<void>((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason), {once: true}),
        );
      });
      llmClientMock.chatStream.mockResolvedValueOnce(toolStream());
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Drop after preview switches',
      };

      const submission = service.submitPrompt('Switch to Slack', [], {
        componentComments: [comment],
      });
      await started.promise;
      service.cancelActiveStream();
      await submission;
      TestBed.tick();
      await Promise.resolve();

      expect(stateSyncMock.flushDraft).not.toHaveBeenCalled();
      expect(TestBed.inject(ComponentComments).comments()).toEqual([]);
    });

    it('omits replaced-sample comments from retryable error bubbles when a sample-replacing tool switch fails after the preview changes renderers', async () => {
      stateSyncMock.hasEditedDraft.mockReturnValue(false);
      rendererSelection.selectRenderer.mockImplementation(async () => {
        configProviderMock.rendererUrl.set('samples/react-slack-catalog/');
        throw new Error('HTTP 504 Gateway Timeout');
      });
      llmClientMock.chatStream.mockResolvedValueOnce(toolStream());
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Drop after failed preview switch',
      };

      await service.submitPrompt('Switch to Slack', [], {
        componentComments: [comment],
      });
      TestBed.tick();
      await Promise.resolve();

      const errorTurn = chatStateMock.chatHistory().at(-1);
      expect(errorTurn?.role).toBe(MessageRole.ERROR);
      expect(errorTurn?.isRetryable).toBe(true);
      expect(errorTurn?.originalPrompt).toBe('Switch to Slack');
      expect(errorTurn?.componentComments).toBeUndefined();
      expect(TestBed.inject(ComponentComments).comments()).toEqual([]);
    });

    it('restores submitted comments when the model response fails JSON parsing', async () => {
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Keep after malformed JSON',
      };
      const malformedResponse = '{"version": "v';
      llmClientMock.chatStream.mockResolvedValueOnce({
        contentStream: createMockStream([malformedResponse]),
        complete: Promise.resolve(malformedResponse),
      });

      await service.submitPrompt('Fix button', [], {
        componentComments: [comment],
      });

      expect(chatStateMock.chatHistory().at(-1)?.parseError?.success).toBe(false);
      expect(TestBed.inject(ComponentComments).comments()).toEqual([comment]);
    });

    it('does not restore submitted comments when externalDraftNonce increments mid-stream before cancellation', async () => {
      stateSyncMock.hasEditedDraft.mockReturnValue(true);
      const componentComments = TestBed.inject(ComponentComments);
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Prior draft comment',
      };

      const cancellable = createStreamAwaitingCancel();
      llmClientMock.chatStream.mockResolvedValueOnce(cancellable.response);
      const submission = service.submitPrompt('Update button', [], {
        componentComments: [comment],
      });
      await cancellable.started;
      stateSyncMock.externalDraftNonce.update(n => n + 1);
      await changeRenderer();
      await submission;

      expect(componentComments.comments()).toEqual([]);
    });

    it('does not restore submitted comments when externalDraftNonce increments mid-stream before a non-retryable error', async () => {
      const componentComments = TestBed.inject(ComponentComments);
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Prior draft comment',
      };
      vi.spyOn(TestBed.inject(ChatErrorFormatterService), 'parseError').mockReturnValueOnce({
        errorTitle: 'Fatal Failure',
        errorMessage: 'Request cannot be retried.',
        errorTip: '',
        isRetryable: false,
        showDetails: false,
        isConnectivityFailure: false,
      });

      let rejectStream!: (err: Error) => void;
      llmClientMock.chatStream.mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectStream = reject;
          }),
      );
      const submission = service.submitPrompt('Update button', [], {
        componentComments: [comment],
      });
      stateSyncMock.externalDraftNonce.update(n => n + 1);
      rejectStream(new Error('Fatal error'));
      await submission;

      expect(componentComments.comments()).toEqual([]);
    });

    it('omits stale comments from retryable error bubbles when externalDraftNonce increments mid-stream', async () => {
      const componentComments = TestBed.inject(ComponentComments);
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'cta_btn',
        componentType: 'Button',
        text: 'Prior draft comment',
      };
      const streamRequest = createDeferred<LlmStreamResponse>();
      llmClientMock.chatStream.mockReturnValueOnce(streamRequest.promise);

      const submission = service.submitPrompt('Update button', [], {
        componentComments: [comment],
      });
      stateSyncMock.externalDraftNonce.update(n => n + 1);
      streamRequest.reject(new Error('HTTP 504 Gateway Timeout'));
      await submission;

      const errorTurn = chatStateMock.chatHistory().at(-1);
      expect(errorTurn?.role).toBe(MessageRole.ERROR);
      expect(errorTurn?.isRetryable).toBe(true);
      expect(errorTurn?.componentComments).toBeUndefined();
      expect(componentComments.comments()).toEqual([]);
    });
  });
});
