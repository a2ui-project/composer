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
import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest';
import {StateSync} from './state-sync';
import {ChatState, LlmLogEntry, LlmLogType} from '../chat-state/chat-state';
import {LlmMessage} from '../llm-client/llm-client';
import {MessageRole} from '../llm-client/llm-client';
import {CAR_BOOKING, CAR_BOOKING_V1_0, BASIC_CATALOG_ID_V1_0} from '../chat-service/initial-draft';
import {CatalogManagement} from '../../storage/catalog-management/catalog-management';
import {Catalog} from '../../storage/models/catalog-storage.model';
import type {A2uiProtocolVersion} from 'a2ui-bridge';
import {StartupConfigStateService} from '../../shell/startup-resolution/state/startup-config-state.service';
import {formatJson} from '../../utils/json';
import {signal} from '@angular/core';
import {ErrorLogger} from '../../debug/error-logger.service';

class MockChatState {
  readonly isProgrammaticStreamActive = signal(false);
  private readonly _chatHistory: LlmMessage[] = [];
  readonly chatHistory = vi.fn(() => this._chatHistory);
  setChatHistory = vi.fn((history: LlmMessage[]) => {
    this._chatHistory.length = 0;
    this._chatHistory.push(...history);
  });
  updateChatHistory = vi.fn((updater: (history: LlmMessage[]) => LlmMessage[]) => {
    const updated = updater([...this._chatHistory]);
    this._chatHistory.length = 0;
    this._chatHistory.push(...updated);
  });

  private _latestLlmLog: LlmLogEntry | null = null;
  private _llmHistory: LlmLogEntry[] = [];
  readonly latestLlmLog = vi.fn(() => this._latestLlmLog);
  readonly llmHistory = vi.fn(() => this._llmHistory);
  addRawLlmLog = vi.fn((type: LlmLogType, payload: unknown) => {
    const entry = {type, timestamp: Date.now(), payload};
    this._latestLlmLog = entry;
    this._llmHistory.push(entry);
    if (this._llmHistory.length > 50) {
      this._llmHistory.shift();
    }
  });
  clearRawLlmHistory = vi.fn(() => {
    this._latestLlmLog = null;
    this._llmHistory.length = 0;
  });
}

class MockCatalogManagement {
  readonly activeCatalog = signal<Catalog | null>(null);
  readonly hasReceivedCatalogResponse = signal<boolean>(true);
  readonly activeProtocolVersion = signal<A2uiProtocolVersion>('v0.9');
}

class MockStartupConfigState {
  readonly activeRenderer = signal<{samplePayload?: string} | null>(null);
  readonly sharedA2uiPayload = signal<string | null>(null);
}

describe('StateSync Autosave Draft Integrations', () => {
  let service: StateSync;
  let chatStateMock: MockChatState;
  let catalogManagementMock: MockCatalogManagement;
  let startupConfigStateMock: MockStartupConfigState;

  beforeEach(() => {
    TestBed.resetTestingModule();
    vi.useFakeTimers();

    startupConfigStateMock = new MockStartupConfigState();

    TestBed.configureTestingModule({
      providers: [
        StateSync,
        {provide: ChatState, useClass: MockChatState},
        {provide: CatalogManagement, useClass: MockCatalogManagement},
        {provide: StartupConfigStateService, useValue: startupConfigStateMock},
      ],
    });

    service = TestBed.inject(StateSync);
    chatStateMock = TestBed.inject(ChatState) as unknown as MockChatState;
    catalogManagementMock = TestBed.inject(CatalogManagement) as unknown as MockCatalogManagement;

    // Initialize catalog mock with the basic catalog ID
    catalogManagementMock.activeCatalog.set({
      catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
    });

    // Eagerly flush Angular change detection effect bindings instantly upon
    // setup to prevent microtask leaks
    TestBed.tick();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('initializes activeDraft with CAR_BOOKING constant on startup when empty and sharedA2uiPayload is null', () => {
    expect(service.activeDraft()).toBe(CAR_BOOKING);
  });

  it('prepopulates activeDraft with sharedA2uiPayload when present on StartupResolution', () => {
    const customSharedJson = '[{"version":"v0.9","createSurface":{"surfaceId":"shared-surface"}}]';
    startupConfigStateMock.sharedA2uiPayload.set(customSharedJson);

    // Create fresh instance after setting shared payload
    const sharedService = TestBed.inject(StateSync);
    TestBed.tick();
    expect(sharedService.activeDraft()).toBe(customSharedJson);
  });

  it('updates activeDraft dynamically when sharedA2uiPayload signal emits a new value', () => {
    const newSharedJson = '[{"version":"v0.9","createSurface":{"surfaceId":"dynamic-hashchange"}}]';
    startupConfigStateMock.sharedA2uiPayload.set(newSharedJson);
    TestBed.tick();

    expect(service.activeDraft()).toBe(newSharedJson);
  });

  it('increments externalDraftNonce on injectExternalDraft without changing sessionResetNonce or incrementing on updateDraft', () => {
    const initialExternalNonce = service.externalDraftNonce();
    const initialSessionNonce = service.sessionResetNonce();

    service.updateDraft('[{"version":"v0.9","createSurface":{"surfaceId":"local-edit"}}]');
    expect(service.externalDraftNonce()).toBe(initialExternalNonce);

    service.injectExternalDraft('[{"version":"v0.9","createSurface":{"surfaceId":"injected"}}]');
    expect(service.externalDraftNonce()).toBe(initialExternalNonce + 1);
    expect(service.sessionResetNonce()).toBe(initialSessionNonce);
  });

  it('updates draft in-memory synchronously and ignores initial setup debouncer', () => {
    service.updateDraft('[{"version": "v0.9"}]');
    expect(service.hydrateActiveDraft()).toBe('[{"version": "v0.9"}]');
    expect(service.activeDraft()).toBe('[{"version": "v0.9"}]');

    // Debounce timer should NOT fire synchronization instantly
    expect(chatStateMock.setChatHistory).not.toHaveBeenCalled();
    expect(chatStateMock.updateChatHistory).not.toHaveBeenCalled();
  });

  it('resynchronizes a restored draft after the model changed the canvas', () => {
    const original = '[{"version":"v0.9","text":"original flight"}]';
    const generated = '[{"version":"v0.9","text":"changed flight"}]';
    service.injectExternalDraft(original);
    service.syncActiveDraftToHistory();
    service.commitLayoutFromLlm(generated);
    chatStateMock.updateChatHistory(history => [
      ...history,
      {role: MessageRole.MODEL, content: generated},
    ]);
    service.updateDraft(original);
    service.syncActiveDraftToHistory();
    expect(chatStateMock.chatHistory().at(-1)?.role).toBe(MessageRole.USER);
    expect(chatStateMock.chatHistory().at(-1)?.content).toContain('original flight');
  });

  it('syncs an injected draft before its initial observable emission', () => {
    const draft = '[{"version":"v0.9","text":"edited gallery draft","mockRules":[]} ]';
    service.injectExternalDraft(draft);

    service.syncActiveDraftToHistory();

    expect(chatStateMock.chatHistory()).toHaveLength(1);
    expect(chatStateMock.chatHistory()[0].content).toContain('edited gallery draft');
  });

  it('does not append a delayed draft snapshot after the prompt and model placeholder', () => {
    service.updateDraft('[{"version":"v0.9","text":"edited canvas"}]');
    TestBed.tick();
    service.syncActiveDraftToHistory();
    chatStateMock.updateChatHistory(history => [
      ...history,
      {role: MessageRole.USER, content: 'Make this blue'},
      {role: MessageRole.MODEL, content: ' ●●●'},
    ]);

    vi.advanceTimersByTime(300);

    expect(chatStateMock.chatHistory()).toHaveLength(3);
    expect(chatStateMock.chatHistory().at(-1)?.role).toBe(MessageRole.MODEL);
  });

  it('does not restore an older pending edit after a model commits a new canvas', () => {
    service.updateDraft('[{"version":"v0.9","text":"old canvas"}]');
    TestBed.tick();
    service.commitLayoutFromLlm('[{"version":"v0.9","text":"new canvas"}]');

    vi.advanceTimersByTime(300);

    expect(chatStateMock.chatHistory()).toEqual([]);
  });

  it('triggers history sync after 300ms debouncing, appending a new node', () => {
    service.updateDraft('[{"version": "v0.9"}]');
    TestBed.tick(); // Flush toObservable event boundaries instantly!

    vi.advanceTimersByTime(150);
    expect(chatStateMock.setChatHistory).not.toHaveBeenCalled();

    vi.advanceTimersByTime(150);
    expect(chatStateMock.setChatHistory).toHaveBeenCalledWith([
      {
        role: MessageRole.USER,
        content: '[{"version":"v0.9"}]',
        isSnapshot: true,
      },
    ]);
  });

  it('does not add a canvas reset to the conversation while a response is streaming', () => {
    service.syncActiveDraftToHistory();
    chatStateMock.updateChatHistory(history => [
      ...history,
      {role: MessageRole.USER, content: 'Create a Slack approval message'},
      {role: MessageRole.MODEL, content: ' ●●●'},
    ]);
    chatStateMock.isProgrammaticStreamActive.set(true);
    const slackSample = '[{"version":"v0.9","createSurface":{"surfaceId":"slack-sample"}}]';
    startupConfigStateMock.activeRenderer.set({samplePayload: slackSample});

    catalogManagementMock.activeCatalog.set({catalogId: 'slack-catalog'});
    TestBed.tick();
    service.flushDraft();
    vi.advanceTimersByTime(300);

    expect(service.activeDraft()).toBe(slackSample);
    expect(chatStateMock.chatHistory()).toHaveLength(3);
    expect(chatStateMock.chatHistory().at(-1)?.role).toBe(MessageRole.MODEL);

    chatStateMock.isProgrammaticStreamActive.set(false);
    service.syncActiveDraftToHistory();

    expect(chatStateMock.chatHistory().at(-1)?.content).toContain('slack-sample');
  });

  it('updates target layout node in-place if last message is also user layout snapshot', () => {
    // Prime the mock history with user snapshot
    chatStateMock.setChatHistory([
      {
        role: MessageRole.USER,
        content: '[{"version":"v0.9","orig":true}]',
      },
    ]);

    service.updateDraft('[{"version": "v0.9", "updated": true}]');
    TestBed.tick();

    vi.advanceTimersByTime(300);

    // Overwrite trailing snapshot turn in-place to avoid array inflation
    expect(chatStateMock.setChatHistory).toHaveBeenCalledWith([
      {
        role: MessageRole.USER,
        content: '[{"version":"v0.9","updated":true}]',
        isSnapshot: true,
      },
    ]);
    expect(chatStateMock.updateChatHistory).not.toHaveBeenCalled();
  });

  it('appends a new turn snapshot if last message is dynamic model explanation', () => {
    chatStateMock.setChatHistory([
      {
        role: MessageRole.USER,
        content: '[{"version":"v0.9"}]',
      },
      {
        role: MessageRole.MODEL,
        content: 'I have successfully processed your query.',
      },
    ]);

    service.updateDraft('[{"version": "v0.9", "post-turn": true}]');
    TestBed.tick();

    vi.advanceTimersByTime(300);

    // Append new turn since last message belongs to model
    expect(chatStateMock.updateChatHistory).toHaveBeenCalled();
    const updaterCallback = chatStateMock.updateChatHistory.mock.calls[0][0];
    const initialMockHistory = [
      {
        role: MessageRole.USER,
        content: '[{"version":"v0.9"}]',
      },
      {
        role: MessageRole.MODEL,
        content: 'I have successfully processed your query.',
      },
    ];
    const updated = updaterCallback(initialMockHistory);

    expect(updated).toHaveLength(3);
    expect(updated[2]).toEqual({
      role: MessageRole.USER,
      content: '[{"version":"v0.9","post-turn":true}]',
      isSnapshot: true,
    });
  });

  it('preserves plain human instructions, appending snapshots separately', () => {
    chatStateMock.setChatHistory([
      {
        role: MessageRole.USER,
        content: 'Can you render a textfield widget?',
      },
    ]);

    service.updateDraft('[{"version": "v0.9", "components": []}]');
    TestBed.tick();

    vi.advanceTimersByTime(300);

    // Assert human instruction preserved (appended instead of overwritten!)
    expect(chatStateMock.updateChatHistory).toHaveBeenCalled();
    const updaterCallback = chatStateMock.updateChatHistory.mock.calls[0][0];
    const initialMockHistory = [
      {
        role: MessageRole.USER,
        content: 'Can you render a textfield widget?',
      },
    ];
    const updated = updaterCallback(initialMockHistory);

    expect(updated).toHaveLength(2);
    expect(updated[0]).toEqual({
      role: MessageRole.USER,
      content: 'Can you render a textfield widget?',
    });
    expect(updated[1]).toEqual({
      role: MessageRole.USER,
      content: '[{"version":"v0.9","components":[]}]',
      isSnapshot: true,
    });
  });

  it('commits layouts from LLM synchronously, suppressing history syncs', () => {
    service.commitLayoutFromLlm('{"version": "v0.9", "from-llm": true}');
    TestBed.tick();

    expect(service.hydrateActiveDraft()).toBe('{"version": "v0.9", "from-llm": true}');

    // Debouncer timers should NOT be active
    vi.advanceTimersByTime(300);
    expect(chatStateMock.setChatHistory).not.toHaveBeenCalled();
    expect(chatStateMock.updateChatHistory).not.toHaveBeenCalled();
  });

  it('resets layout config to default CAR_BOOKING on flushDraft', () => {
    service.updateDraft('{"version": "dirty"}');
    expect(service.activeDraft()).toBe('{"version": "dirty"}');

    service.flushDraft();
    expect(service.activeDraft()).toBe(CAR_BOOKING);
  });

  describe('Autosave Draft Sanitizations & Mock Security Checks', () => {
    it('aggressively strips registerMockRules commands', () => {
      const dirtyLayout =
        '[\n' +
        '  {"version": "v0.9", "updateComponents": {"surfaceId": "s-1", "components": []}},\n' +
        '  {"registerMockRules": {"rule": "always-fail"}},\n' +
        '  {"mockRulesConfig": {"latency": 500}},\n' +
        '  {"version": "v0.9", "updateDataModel": {"surfaceId": "s-1", "path": "/p1", "value": ""}}\n' +
        ']';

      service.updateDraft(dirtyLayout);
      TestBed.tick();

      vi.advanceTimersByTime(300);

      const syncCall = chatStateMock.setChatHistory.mock.calls[0][0];
      const syncedContent = syncCall[0].content;

      // Rules commands should be excluded entirely
      expect(syncedContent).not.toContain('"registerMockRules"');
      expect(syncedContent).not.toContain('"mockRulesConfig"');

      // Valid layout payload components should remain intact
      expect(syncedContent).toContain('"updateComponents"');
      expect(syncedContent).toContain('"updateDataModel"');
    });

    it('recursively strips property keys matching /rules/ or prefix /^mock/i', () => {
      const dirtyLayout =
        '[{"version": "v0.9", "updateComponents": {"surfaceId": "s-1", "components": [' +
        '{"id": "c-1", "component": "TextField", "label": "L1", "value": {"path": "/p1"}, ' +
        '"rules": ["r1"], "mockProp": "m1"}' +
        ']}}]';

      service.updateDraft(dirtyLayout);
      TestBed.tick();

      vi.advanceTimersByTime(300);

      const syncCall = chatStateMock.setChatHistory.mock.calls[0][0];
      const syncedContent = syncCall[0].content;

      expect(syncedContent).toContain('"c-1"');
      expect(syncedContent).not.toContain('"rules"');
      expect(syncedContent).not.toContain('"mockProp"');
    });

    it('discards syntax-corrupt layout without syncing to history and outputs warning diagnostics', () => {
      const errorLogger = TestBed.inject(ErrorLogger);
      const warnSpy = vi.spyOn(errorLogger, 'warn');
      const badLayout = '[ {"version": "v0.9"}, corrupt... ]';

      service.updateDraft(badLayout);
      TestBed.tick();

      vi.advanceTimersByTime(300);

      expect(chatStateMock.setChatHistory).not.toHaveBeenCalled();
      expect(chatStateMock.updateChatHistory).not.toHaveBeenCalled();
      expect(warnSpy).toHaveBeenCalled();
    });

    it(
      'aggressively filters components with ID mock_rules_container and ' +
        'strips their children array reference markers from layout hierarchy',
      () => {
        const dirtyLayout =
          '[{"version": "v0.9", "updateComponents": {"surfaceId": "s-1", "components": [' +
          '{"id": "root", "component": "Column", "children": ["c-1", "mock_rules_container"]},' +
          '{"id": "c-1", "component": "TextField", "label": "L1"},' +
          '{"id": "mock_rules_container", "component": "Container", "children": ["m-1"]},' +
          '{"id": "m-1", "component": "Text", "text": "Mock rule visual element"}' +
          ']}}]';

        service.updateDraft(dirtyLayout);
        TestBed.tick();

        vi.advanceTimersByTime(300);

        const syncCall = chatStateMock.setChatHistory.mock.calls[0][0];
        const syncedContent = syncCall[0].content;

        // Verify component presence and layout structure integrity
        expect(syncedContent).toContain('"id":"root"');
        expect(syncedContent).toContain('"id":"c-1"');

        // Verify that 'mock_rules_container' component itself is stripped
        expect(syncedContent).not.toContain('"id":"mock_rules_container"');
        // Verify that reference to 'mock_rules_container' in root's children array is pruned
        expect(syncedContent).toContain('"c-1"');
        expect(syncedContent).not.toContain('mock_rules_container');
      },
    );

    it('handles non-object items in components list during sanitization', () => {
      const dirtyLayout =
        '[{"version": "v0.9", "updateComponents": {"surfaceId": "s-1", "components": [' +
        '{"id": "c-1", "component": "TextField", "label": "L1"},' +
        '"invalid-string-element"' +
        ']}}]';

      service.updateDraft(dirtyLayout);
      TestBed.tick();

      vi.advanceTimersByTime(300);

      const syncCall = chatStateMock.setChatHistory.mock.calls[0][0];
      const syncedContent = syncCall[0].content;

      expect(syncedContent).toContain('"id":"c-1"');
      expect(syncedContent).toContain('"invalid-string-element"');
    });

    it('handles component array properties containing primitive values during sanitization', () => {
      const dirtyLayout =
        '[{"version": "v0.9", "updateComponents": {"surfaceId": "s-1", "components": [' +
        '{"id": "c-1", "component": "ChoicePicker", "options": ["option-1", "option-2"]}' +
        ']}}]';

      service.updateDraft(dirtyLayout);
      TestBed.tick();

      vi.advanceTimersByTime(300);

      const syncCall = chatStateMock.setChatHistory.mock.calls[0][0];
      const syncedContent = syncCall[0].content;

      expect(syncedContent).toContain('"option-1"');
      expect(syncedContent).toContain('"option-2"');
    });

    it('handles JSON array format during sanitization', () => {
      const arrayLayout =
        '[{"version": "v0.9", "updateComponents": {"surfaceId": "s-1", "components": [' +
        '{"id": "c-1", "component": "TextField", "label": "L1"}' +
        ']}}]';

      service.updateDraft(arrayLayout);
      TestBed.tick();

      vi.advanceTimersByTime(300);

      const syncCall = chatStateMock.setChatHistory.mock.calls[0][0];
      const syncedContent = syncCall[0].content;

      expect(syncedContent).toContain('"id":"c-1"');
    });

    it('sanitizes objects inside component array properties', () => {
      const dirtyLayout =
        '[{"version": "v0.9", "updateComponents": {"surfaceId": "s-1", "components": [' +
        '{"id": "c-1", "component": "ChoicePicker", "options": [' +
        '{"label": "L1", "value": "V1", "mockProp": "strip-me"}' +
        ']}' +
        ']}}]';

      service.updateDraft(dirtyLayout);
      TestBed.tick();

      vi.advanceTimersByTime(300);

      const syncCall = chatStateMock.setChatHistory.mock.calls[0][0];
      const syncedContent = syncCall[0].content;

      expect(syncedContent).toContain('"label":"L1"');
      expect(syncedContent).not.toContain('mockProp');
    });

    it('discards empty or whitespace layout without syncing to history', () => {
      service.updateDraft('   ');
      TestBed.tick();

      vi.advanceTimersByTime(300);

      expect(chatStateMock.setChatHistory).not.toHaveBeenCalled();
      expect(chatStateMock.updateChatHistory).not.toHaveBeenCalled();
    });

    it('does not append an empty message to history when invalid JSON is entered after a model response', () => {
      chatStateMock.setChatHistory([
        {
          role: MessageRole.USER,
          content: 'create a contact card',
        },
        {
          role: MessageRole.MODEL,
          content: '[{"version": "v0.9", "updateComponents": {"components": []}}]',
        },
      ]);
      chatStateMock.setChatHistory.mockClear();
      chatStateMock.updateChatHistory.mockClear();

      service.updateDraft('[{"version": "v0.9", invalid_json');
      TestBed.tick();

      vi.advanceTimersByTime(300);

      expect(chatStateMock.setChatHistory).not.toHaveBeenCalled();
      expect(chatStateMock.updateChatHistory).not.toHaveBeenCalled();
    });

    it('does not overwrite existing user layout snapshot in history when invalid JSON is entered', () => {
      const initialSnapshot = [
        {
          role: MessageRole.USER,
          content: '[{"version":"v0.9"}]',
        },
      ];
      chatStateMock.setChatHistory(initialSnapshot);
      chatStateMock.setChatHistory.mockClear();
      chatStateMock.updateChatHistory.mockClear();

      service.updateDraft('corrupted json');
      TestBed.tick();

      vi.advanceTimersByTime(300);

      expect(chatStateMock.setChatHistory).not.toHaveBeenCalled();
      expect(chatStateMock.updateChatHistory).not.toHaveBeenCalled();
    });

    it('handles JSON array containing non-object primitive elements during sanitization', () => {
      const arrayWithPrimitive =
        '[{"version": "v0.9", "updateComponents": {"surfaceId": "s-1", "components": []}}, "primitive-element"]';

      service.updateDraft(arrayWithPrimitive);
      TestBed.tick();

      vi.advanceTimersByTime(300);

      const syncCall = chatStateMock.setChatHistory.mock.calls[0][0];
      const syncedContent = syncCall[0].content;

      expect(syncedContent).toContain('"updateComponents"');
      expect(syncedContent).toContain('"primitive-element"');
    });

    it('discards layout when all layout lines are sanitized to null without syncing empty array to history', () => {
      service.updateDraft('[{"registerMockRules": true}]');
      TestBed.tick();

      vi.advanceTimersByTime(300);

      expect(chatStateMock.setChatHistory).not.toHaveBeenCalled();
      expect(chatStateMock.updateChatHistory).not.toHaveBeenCalled();
    });

    it('discards empty JSON array [] without syncing to history', () => {
      service.updateDraft('[]');
      TestBed.tick();

      vi.advanceTimersByTime(300);

      expect(chatStateMock.setChatHistory).not.toHaveBeenCalled();
      expect(chatStateMock.updateChatHistory).not.toHaveBeenCalled();
    });

    it('compacts multi-line formatted JSON in chatHistory while preserving formatting in activeDraft', () => {
      const prettyDraft =
        '[\n  {\n    "version": "v0.9",\n    "createSurface": {\n      "surfaceId": "s1"\n    }\n  }\n]';
      service.updateDraft(prettyDraft);
      TestBed.tick();
      vi.advanceTimersByTime(300);

      expect(service.activeDraft()).toBe(prettyDraft);
      expect(service.activeDraft()).toContain('\n');

      const syncedContent = chatStateMock.chatHistory()[0].content;
      expect(syncedContent).toBe('[{"version":"v0.9","createSurface":{"surfaceId":"s1"}}]');
      expect(syncedContent).not.toContain('\n');
    });

    it('deduplicates whitespace-only editor changes via lastSynchronizedLayout', () => {
      service.updateDraft('[{"version":"v0.9","createSurface":{"surfaceId":"s1"}}]');
      TestBed.tick();
      vi.advanceTimersByTime(300);
      expect(chatStateMock.setChatHistory).toHaveBeenCalledTimes(1);

      chatStateMock.setChatHistory.mockClear();
      chatStateMock.updateChatHistory.mockClear();

      service.updateDraft(
        '[\n  {\n    "version": "v0.9",\n    "createSurface": {\n      "surfaceId": "s1"\n    }\n  }\n]',
      );
      TestBed.tick();
      vi.advanceTimersByTime(300);

      expect(chatStateMock.setChatHistory).not.toHaveBeenCalled();
      expect(chatStateMock.updateChatHistory).not.toHaveBeenCalled();
    });

    it('does not append a duplicate USER snapshot when syncActiveDraftToHistory runs after commitLayoutFromLlm without user edits', () => {
      const prettyLlmLayout = formatJson([
        {version: 'v0.9', createSurface: {surfaceId: 's1', catalogId: 'basic'}},
      ]);
      chatStateMock.setChatHistory([
        {role: MessageRole.USER, content: 'Create a surface', promptId: 'p1'},
        {
          role: MessageRole.MODEL,
          content: JSON.stringify([
            {version: 'v0.9', createSurface: {surfaceId: 's1', catalogId: 'basic'}},
          ]),
          isSnapshot: true,
        },
      ]);
      chatStateMock.setChatHistory.mockClear();
      chatStateMock.updateChatHistory.mockClear();

      service.commitLayoutFromLlm(prettyLlmLayout);
      service.syncActiveDraftToHistory();

      expect(chatStateMock.setChatHistory).not.toHaveBeenCalled();
      expect(chatStateMock.updateChatHistory).not.toHaveBeenCalled();
      expect(chatStateMock.chatHistory()).toHaveLength(2);
    });

    it('preserves user prompts starting with [ instead of overwriting them in-place', () => {
      chatStateMock.setChatHistory([
        {
          role: MessageRole.USER,
          content: '[WIP] please render a login card',
          promptId: 'p1',
        },
      ]);
      chatStateMock.setChatHistory.mockClear();
      chatStateMock.updateChatHistory.mockClear();

      service.updateDraft('[{"version": "v0.9", "createSurface": {"surfaceId": "s1"}}]');
      TestBed.tick();
      vi.advanceTimersByTime(300);

      expect(chatStateMock.setChatHistory).not.toHaveBeenCalled();
      expect(chatStateMock.updateChatHistory).toHaveBeenCalledTimes(1);
      expect(chatStateMock.chatHistory()).toEqual([
        {
          role: MessageRole.USER,
          content: '[WIP] please render a login card',
          promptId: 'p1',
        },
        {
          role: MessageRole.USER,
          content: '[{"version":"v0.9","createSurface":{"surfaceId":"s1"}}]',
          isSnapshot: true,
        },
      ]);
    });

    it('handles updateComponents without components array during sanitization', () => {
      const invalidComponents =
        '[{"version": "v0.9", "updateComponents": {"surfaceId": "s-1", "components": "not-an-array"}}]';

      service.updateDraft(invalidComponents);
      TestBed.tick();

      vi.advanceTimersByTime(300);

      const syncCall = chatStateMock.setChatHistory.mock.calls[0][0];
      const syncedContent = syncCall[0].content;

      expect(syncedContent).toContain('"components":"not-an-array"');
    });
  });

  describe('Dynamic Initial Draft Pre-population', () => {
    it('populates default template on initial handshake when unmodified', () => {
      // Upon startup (handled in beforeEach), activeDraft is initialized with basic catalog (CAR_BOOKING)
      expect(service.activeDraft()).toBe(CAR_BOOKING);
    });

    it('prepopulates with generic template when catalog does not support basic catalog', () => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          StateSync,
          {provide: ChatState, useClass: MockChatState},
          {provide: CatalogManagement, useClass: MockCatalogManagement},
        ],
      });
      const newCatalogMock = TestBed.inject(CatalogManagement) as unknown as MockCatalogManagement;
      newCatalogMock.activeCatalog.set({
        catalogId: 'https://a2ui.org/specification/v0_9/material_catalog.json',
      });
      const newService = TestBed.inject(StateSync);
      TestBed.tick();

      expect(newService.activeDraft()).toContain('material_catalog.json');
      expect(newService.activeDraft()).not.toContain('Book a Car');
    });

    it('seamlessly loads new default template on a pristine cross-catalog transition', () => {
      // Start with basic catalog
      catalogManagementMock.activeCatalog.set({
        catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
      });
      TestBed.tick();
      expect(service.activeDraft()).toBe(CAR_BOOKING);

      // Transition to material catalog while pristine
      catalogManagementMock.activeCatalog.set({
        catalogId: 'https://a2ui.org/specification/v0_9/material_catalog.json',
      });
      TestBed.tick();

      // Verify that the new template loaded seamlessly
      expect(service.activeDraft()).toContain('material_catalog.json');
      expect(service.activeDraft()).not.toContain('Book a Car');
    });

    it('preserves externally injected draft when subsequent activeCatalog handshake resolves', () => {
      // Injected draft
      const injectedPayload = '[{"version": "v0.9", "createSurface": {"surfaceId": "injected"}}]';
      service.injectExternalDraft(injectedPayload);
      TestBed.tick();

      // Handshake resolves with a new catalog
      catalogManagementMock.activeCatalog.set({
        catalogId: 'https://a2ui.org/specification/v0_9/material_catalog.json',
      });
      TestBed.tick();

      expect(service.activeDraft()).toBe(injectedPayload);
    });

    it('preserves user-edited draft when subsequent activeCatalog handshake resolves', () => {
      // User updates draft
      const editedPayload = '[{"version": "v0.9", "createSurface": {"surfaceId": "edited"}}]';
      service.updateDraft(editedPayload);
      TestBed.tick();

      // Handshake resolves with a new catalog
      catalogManagementMock.activeCatalog.set({
        catalogId: 'https://a2ui.org/specification/v0_9/material_catalog.json',
      });
      TestBed.tick();

      expect(service.activeDraft()).toBe(editedPayload);
    });

    it('preserves user-edited draft across same-catalog metadata refreshes and reconnects', () => {
      catalogManagementMock.activeCatalog.set({
        catalogId: 'https://a2ui.org/specification/v0_9/material_catalog.json',
      });
      TestBed.tick();

      const editedPayload = '[{"version": "v0.9", "createSurface": {"surfaceId": "edited"}}]';
      service.updateDraft(editedPayload);
      TestBed.tick();

      // Reconnect/metadata refresh with same catalog ID but additional fields
      catalogManagementMock.activeCatalog.set({
        catalogId: 'https://a2ui.org/specification/v0_9/material_catalog.json',
        title: 'Refreshed Catalog Name',
      });
      TestBed.tick();

      expect(service.activeDraft()).toBe(editedPayload);
    });

    /** Switches to a renderer with its own sample, as the renderer's catalog arrives. */
    function switchRenderer(samplePayload: string, catalogId: string): void {
      startupConfigStateMock.activeRenderer.set({samplePayload});
      TestBed.tick();
      catalogManagementMock.activeCatalog.set({catalogId});
      TestBed.tick();
    }

    const OTHER_SAMPLE = '[{"version": "v0.9", "otherRendererSample": true}]';
    const OTHER_CATALOG_ID = 'https://example.com/other_catalog.json';

    it("replaces an unedited sample with the new renderer's sample when the renderer changes", () => {
      expect(service.activeDraft()).toBe(CAR_BOOKING);
      expect(service.hasEditedDraft()).toBe(false);

      switchRenderer(OTHER_SAMPLE, OTHER_CATALOG_ID);

      expect(service.activeDraft()).toBe(OTHER_SAMPLE);
      expect(service.hasEditedDraft()).toBe(false);
    });

    it('keeps a canvas the user edited when the renderer changes', () => {
      const edited = '[{"version": "v0.9", "edited": true}]';
      service.updateDraft(edited);
      TestBed.tick();
      expect(service.hasEditedDraft()).toBe(true);

      switchRenderer(OTHER_SAMPLE, OTHER_CATALOG_ID);

      expect(service.activeDraft()).toBe(edited);
      expect(service.hasEditedDraft()).toBe(true);
    });

    it('keeps a canvas the assistant changed when the renderer changes', () => {
      const fromAssistant = '[{"version": "v0.9", "fromAssistant": true}]';
      service.commitLayoutFromLlm(fromAssistant);
      expect(service.hasEditedDraft()).toBe(true);

      switchRenderer(OTHER_SAMPLE, OTHER_CATALOG_ID);

      expect(service.activeDraft()).toBe(fromAssistant);
      expect(service.hasEditedDraft()).toBe(true);
    });

    it('resets draft to clean default template upon flushDraft() even when started from a shared payload', () => {
      const customSharedJson =
        '[{"version":"v0.9","createSurface":{"surfaceId":"shared-surface"}}]';
      startupConfigStateMock.sharedA2uiPayload.set(customSharedJson);

      // Re-instantiate StateSync to consume the shared payload on boot
      const sharedService = TestBed.inject(StateSync);
      TestBed.tick();

      expect(sharedService.activeDraft()).toBe(customSharedJson);

      // Perform flushDraft()
      sharedService.flushDraft();
      TestBed.tick();

      // Verify it resets to the default basic catalog template (since activeCatalog is basic catalog)
      expect(sharedService.activeDraft()).toBe(CAR_BOOKING);
    });

    it('supports custom renderers with empty catalogId and loads samplePayload', () => {
      // Configure custom renderer
      startupConfigStateMock.activeRenderer.set({
        samplePayload: '[{"version": "v0.9", "customSample": true}]',
      });
      catalogManagementMock.activeCatalog.set({
        catalogId: '',
      });
      TestBed.tick();

      expect(service.activeDraft()).toBe('[{"version": "v0.9", "customSample": true}]');
    });

    it('supports custom renderers with empty catalogId and loads empty string when no samplePayload exists', () => {
      startupConfigStateMock.activeRenderer.set(null);
      catalogManagementMock.activeCatalog.set({
        catalogId: '',
      });
      TestBed.tick();

      expect(service.activeDraft()).toBe('');
    });

    it('resets previousCatalogId allowing subsequent catalog emission to rehydrate activeDraft on flushDraft', () => {
      catalogManagementMock.activeCatalog.set({
        catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
      });
      TestBed.tick();
      expect(service.activeDraft()).toBe(CAR_BOOKING);

      service.updateDraft('[{"version": "v0.9", "custom": true}]');
      TestBed.tick();

      service.flushDraft();
      TestBed.tick();

      catalogManagementMock.activeCatalog.set({
        catalogId: 'https://a2ui.org/specification/v0_9/material_catalog.json',
      });
      TestBed.tick();

      expect(service.activeDraft()).toContain('material_catalog.json');
      expect(service.activeDraft()).not.toContain('Book a Car');
    });

    it('falls back to CAR_BOOKING when activeRenderer samplePayload is absent and catalogId is empty on flushDraft', () => {
      startupConfigStateMock.activeRenderer.set(null);
      catalogManagementMock.activeCatalog.set(null);
      TestBed.tick();

      service.flushDraft();
      TestBed.tick();

      expect(service.activeDraft()).toBe(CAR_BOOKING);
    });

    it('populates blank createSurface payload on resetToBlankDraft, synchronously syncs to chatHistory at 0ms, and increments sessionResetNonce', () => {
      const blankSurfaceItems = [
        {
          version: 'v0.9',
          createSurface: {
            surfaceId: 'sample-surface',
            catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
            sendDataModel: true,
          },
        },
      ];
      const expectedBlankSurface = formatJson(blankSurfaceItems);
      const expectedCompactBlankSurface = JSON.stringify(blankSurfaceItems);

      chatStateMock.setChatHistory.mockClear();
      expect(service.sessionResetNonce()).toBe(0);

      service.resetToBlankDraft();

      expect(service.sessionResetNonce()).toBe(1);
      expect(service.activeDraft()).toBe(expectedBlankSurface);
      expect(service.activeDraft()).not.toBe(CAR_BOOKING);
      // Synchronously synced at 0ms without waiting for 300ms timer
      expect(chatStateMock.setChatHistory).toHaveBeenCalledTimes(1);
      expect(chatStateMock.setChatHistory).toHaveBeenCalledWith([
        {
          role: MessageRole.USER,
          content: expectedCompactBlankSurface,
          isSnapshot: true,
        },
      ]);

      // Subsequent flushDraft restores CAR_BOOKING
      service.flushDraft();
      expect(service.activeDraft()).toBe(CAR_BOOKING);
    });

    it('ignores activeRenderer samplePayload and uses active catalogId or $id or BASIC_CATALOG_ID fallback on resetToBlankDraft', () => {
      startupConfigStateMock.activeRenderer.set({
        samplePayload: '[{"version": "v0.9", "customSample": true}]',
      });
      catalogManagementMock.activeCatalog.set({
        $id: 'https://a2ui.org/specification/v0_9/material_catalog.json',
      });
      TestBed.tick();

      service.resetToBlankDraft();

      const expectedMaterialBlank = formatJson([
        {
          version: 'v0.9',
          createSurface: {
            surfaceId: 'sample-surface',
            catalogId: 'https://a2ui.org/specification/v0_9/material_catalog.json',
            sendDataModel: true,
          },
        },
      ]);
      expect(service.activeDraft()).toBe(expectedMaterialBlank);

      // When activeCatalog has empty catalogId or is null, falls back to BASIC_CATALOG_ID
      catalogManagementMock.activeCatalog.set(null);
      service.resetToBlankDraft();

      const expectedBasicBlank = formatJson([
        {
          version: 'v0.9',
          createSurface: {
            surfaceId: 'sample-surface',
            catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
            sendDataModel: true,
          },
        },
      ]);
      expect(service.activeDraft()).toBe(expectedBasicBlank);
    });

    it('cancels pending <300ms updateDraft timer on resetToBlankDraft, flushDraft, and commitLayoutFromLlm, and does not emit duplicate layout bubble at 300ms', () => {
      const expectedCompactBlankSurface = JSON.stringify([
        {
          version: 'v0.9',
          createSurface: {
            surfaceId: 'sample-surface',
            catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
            sendDataModel: true,
          },
        },
      ]);

      // 1. Pending user edit cancelled by resetToBlankDraft + prompt submitted at 100ms
      chatStateMock.setChatHistory([]);
      chatStateMock.setChatHistory.mockClear();
      chatStateMock.updateChatHistory.mockClear();

      service.updateDraft('[{"version": "v0.9", "dirtyBeforeReset": true}]');
      vi.advanceTimersByTime(100);

      service.resetToBlankDraft();
      expect(chatStateMock.setChatHistory).toHaveBeenCalledTimes(1);
      expect(chatStateMock.chatHistory()).toEqual([
        {
          role: MessageRole.USER,
          content: expectedCompactBlankSurface,
          isSnapshot: true,
        },
      ]);

      // Simulate user submitting a prompt 100ms after reset (appending USER text + MODEL streaming placeholder)
      vi.advanceTimersByTime(100);
      chatStateMock.updateChatHistory(h => [
        ...h,
        {role: MessageRole.USER, content: 'Create a dashboard'},
        {role: MessageRole.MODEL, content: ' ●●●'},
      ]);
      chatStateMock.setChatHistory.mockClear();
      chatStateMock.updateChatHistory.mockClear();

      // Advance past 300ms mark: neither the cancelled dirty edit nor a duplicate blank sync should fire
      vi.advanceTimersByTime(300);
      expect(chatStateMock.setChatHistory).not.toHaveBeenCalled();
      expect(chatStateMock.updateChatHistory).not.toHaveBeenCalled();
      expect(chatStateMock.chatHistory()).toHaveLength(3);
      expect(chatStateMock.chatHistory()[2].role).toBe(MessageRole.MODEL);

      // 2. Pending user edit cancelled by commitLayoutFromLlm
      service.updateDraft('[{"version": "v0.9", "dirtyBeforeLlm": true}]');
      vi.advanceTimersByTime(100);
      service.commitLayoutFromLlm('[{"version": "v0.9", "fromLlm": true}]');
      vi.advanceTimersByTime(300);
      expect(chatStateMock.setChatHistory).not.toHaveBeenCalled();
      expect(chatStateMock.updateChatHistory).not.toHaveBeenCalled();

      // 3. Pending user edit cancelled by flushDraft, which queues initial draft (CAR_BOOKING) sync at 300ms
      chatStateMock.setChatHistory([]);
      chatStateMock.setChatHistory.mockClear();
      service.updateDraft('[{"version": "v0.9", "dirtyBeforeFlush": true}]');
      vi.advanceTimersByTime(100);
      service.flushDraft();
      vi.advanceTimersByTime(200);
      // At 200ms after flushDraft (300ms after dirtyBeforeFlush), dirty edit must not have fired
      expect(chatStateMock.setChatHistory).not.toHaveBeenCalled();
      vi.advanceTimersByTime(100);
      expect(chatStateMock.setChatHistory).toHaveBeenCalledTimes(1);
      expect(chatStateMock.chatHistory()[0].content).toContain('Book a Car');
      expect(chatStateMock.chatHistory()[0].content).not.toContain('dirtyBeforeFlush');
    });

    it('synchronously re-populates chatHistory across repeated consecutive resetToBlankDraft calls and after commitLayoutFromLlm', () => {
      const blankSurfaceItems = [
        {
          version: 'v0.9',
          createSurface: {
            surfaceId: 'sample-surface',
            catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
            sendDataModel: true,
          },
        },
      ];
      const expectedBlankSurface = formatJson(blankSurfaceItems);
      const expectedCompactBlankSurface = JSON.stringify(blankSurfaceItems);

      // First reset
      chatStateMock.setChatHistory([]);
      service.resetToBlankDraft();
      expect(service.sessionResetNonce()).toBe(1);
      expect(chatStateMock.chatHistory()).toEqual([
        {role: MessageRole.USER, content: expectedCompactBlankSurface, isSnapshot: true},
      ]);

      // Simulate ChatCoordinator clearing history and calling resetToBlankDraft a second time in a row
      chatStateMock.setChatHistory([]);
      service.resetToBlankDraft();
      expect(service.sessionResetNonce()).toBe(2);
      expect(chatStateMock.chatHistory()).toEqual([
        {role: MessageRole.USER, content: expectedCompactBlankSurface, isSnapshot: true},
      ]);

      // Simulate LLM committing layout, then clearing history and calling resetToBlankDraft again
      service.commitLayoutFromLlm('[{"version": "v0.9", "llmCommitted": true}]');
      chatStateMock.setChatHistory([]);
      service.resetToBlankDraft();
      expect(service.sessionResetNonce()).toBe(3);
      expect(service.activeDraft()).toBe(expectedBlankSurface);
      expect(chatStateMock.chatHistory()).toEqual([
        {role: MessageRole.USER, content: expectedCompactBlankSurface, isSnapshot: true},
      ]);
    });

    it('does not overwrite blank surface on subsequent same-catalog emissions (including pre-handshake reset), while auto-populating on a different catalog', () => {
      const expectedBasicBlank = formatJson([
        {
          version: 'v0.9',
          createSurface: {
            surfaceId: 'sample-surface',
            catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
            sendDataModel: true,
          },
        },
      ]);

      // 1. Pre-handshake reset: activeCatalog is null when resetToBlankDraft() is called
      catalogManagementMock.activeCatalog.set(null);
      service.resetToBlankDraft();
      expect(service.activeDraft()).toBe(expectedBasicBlank);

      // Initial basic_catalog handshake arrives -> must NOT overwrite blank surface with CAR_BOOKING
      catalogManagementMock.activeCatalog.set({
        catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
      });
      TestBed.tick();
      expect(service.activeDraft()).toBe(expectedBasicBlank);

      // Same-catalog metadata refresh -> must NOT overwrite blank surface with CAR_BOOKING
      catalogManagementMock.activeCatalog.set({
        catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
        title: 'Refreshed Basic Catalog',
      });
      TestBed.tick();
      expect(service.activeDraft()).toBe(expectedBasicBlank);

      // Switching to a different catalog -> auto-populates the new catalog's template
      catalogManagementMock.activeCatalog.set({
        catalogId: 'https://a2ui.org/specification/v0_9/material_catalog.json',
      });
      TestBed.tick();
      expect(service.activeDraft()).toContain('material_catalog.json');
    });
  });

  describe('Protocol Version Auto-Swap and Draft Preservation', () => {
    it('auto-swaps untouched CAR_BOOKING to CAR_BOOKING_V1_0 when activeProtocolVersion changes to v1.0 and catalog response is received', () => {
      expect(service.activeDraft()).toBe(CAR_BOOKING);
      expect(service.hasEditedDraft()).toBe(false);

      catalogManagementMock.activeProtocolVersion.set('v1.0');
      TestBed.tick();

      expect(service.activeDraft()).toBe(CAR_BOOKING_V1_0);
    });

    it('auto-swaps untouched v0.9 blank draft to v1.0 blank draft when activeProtocolVersion changes to v1.0', () => {
      service.resetToBlankDraft();
      expect(service.activeDraft()).toContain('v0.9');

      catalogManagementMock.activeProtocolVersion.set('v1.0');
      TestBed.tick();

      expect(service.activeDraft()).toContain('"version": "1.0"');
      expect(service.activeDraft()).toContain(BASIC_CATALOG_ID_V1_0);
    });

    it('strictly preserves user-edited draft when activeProtocolVersion changes to v1.0', () => {
      const userEditedDraft = '[{"version":"v0.9","custom":"user-work"}]';
      service.updateDraft(userEditedDraft);
      expect(service.hasEditedDraft()).toBe(true);

      catalogManagementMock.activeProtocolVersion.set('v1.0');
      TestBed.tick();

      expect(service.activeDraft()).toBe(userEditedDraft);
    });

    it('strictly preserves URL-bootstrapped sharedA2uiPayload draft when activeProtocolVersion changes to v1.0', () => {
      const bootstrappedDraft = '[{"version":"v0.9","bootstrapped":"from-url"}]';
      startupConfigStateMock.sharedA2uiPayload.set(bootstrappedDraft);
      TestBed.tick();
      expect(service.activeDraft()).toBe(bootstrappedDraft);
      expect(service.hasEditedDraft()).toBe(true);

      catalogManagementMock.activeProtocolVersion.set('v1.0');
      TestBed.tick();

      expect(service.activeDraft()).toBe(bootstrappedDraft);
    });

    it('auto-swaps untouched CAR_BOOKING_V1_0 back to CAR_BOOKING when activeProtocolVersion changes back to v0.9', () => {
      catalogManagementMock.activeProtocolVersion.set('v1.0');
      TestBed.tick();
      expect(service.activeDraft()).toBe(CAR_BOOKING_V1_0);

      catalogManagementMock.activeProtocolVersion.set('v0.9');
      TestBed.tick();
      expect(service.activeDraft()).toBe(CAR_BOOKING);
    });

    it('does not swap draft when hasReceivedCatalogResponse is false', () => {
      catalogManagementMock.hasReceivedCatalogResponse.set(false);
      catalogManagementMock.activeProtocolVersion.set('v1.0');
      TestBed.tick();

      expect(service.activeDraft()).toBe(CAR_BOOKING);
    });

    it('returns starter draft for alternate v0.9 basic catalog URI', () => {
      catalogManagementMock.activeCatalog.set({
        catalogId: 'https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json',
      });
      catalogManagementMock.activeProtocolVersion.set('v0.9');
      TestBed.tick();

      expect(service.activeDraft()).toBe(CAR_BOOKING);
    });

    it('does not misroute a v0.9 layout containing "1.0" in text property to v10 sanitizeLayout', () => {
      catalogManagementMock.activeProtocolVersion.set('v0.9');
      const v09LayoutWithVersionText = JSON.stringify([
        {
          createSurface: {
            surfaceId: 'main',
            catalogId: 'https://a2ui.org/specification/v0_9/basic_catalog.json',
          },
        },
        {
          updateComponents: {
            surfaceId: 'main',
            components: [
              {
                id: 'txt1',
                component: 'Text',
                text: 'Version 1.0 is officially released!',
              },
            ],
          },
        },
      ]);

      service.updateDraft(v09LayoutWithVersionText);
      vi.advanceTimersByTime(300);

      const history = chatStateMock.chatHistory();
      const lastMessage = history[history.length - 1];
      expect(lastMessage).toBeDefined();
      expect(lastMessage.content).toContain('Version 1.0 is officially released!');
      expect(lastMessage.content).toContain('"component":"Text"');
    });

    it('syncCatalogDraft() swaps an untouched samplePayload to CAR_BOOKING_V1_0 when switching from a v0.9 renderer with samplePayload to a v1.0 renderer without samplePayload', () => {
      const SLACK_SAMPLE = JSON.stringify([
        {
          version: 'v0.9',
          createSurface: {
            surfaceId: 'slack',
            catalogId: 'https://a2ui-project.github.io/composer/catalogs/slack/v1',
          },
        },
      ]);
      startupConfigStateMock.activeRenderer.set({samplePayload: SLACK_SAMPLE});
      catalogManagementMock.activeCatalog.set({
        catalogId: 'https://a2ui-project.github.io/composer/catalogs/slack/v1',
      });
      catalogManagementMock.activeProtocolVersion.set('v0.9');
      TestBed.tick();

      expect(service.activeDraft()).toBe(SLACK_SAMPLE);
      expect(service.hasEditedDraft()).toBe(false);

      // Now switch to Angular Basic (no samplePayload, v1.0 protocol)
      startupConfigStateMock.activeRenderer.set(null);
      catalogManagementMock.activeProtocolVersion.set('v1.0');
      catalogManagementMock.activeCatalog.set({catalogId: BASIC_CATALOG_ID_V1_0});

      // Calling syncCatalogDraft() synchronously reconciles the draft before microtasks/subscriptions run
      service.syncCatalogDraft();
      expect(service.activeDraft()).toBe(CAR_BOOKING_V1_0);
      expect(service.hasEditedDraft()).toBe(false);
    });

    it('syncCatalogDraft() reconciles protocol version even when activeCatalog is non-null and hasReceivedCatalogResponse is true', () => {
      catalogManagementMock.hasReceivedCatalogResponse.set(true);
      catalogManagementMock.activeProtocolVersion.set('v1.0');
      catalogManagementMock.activeCatalog.set({catalogId: BASIC_CATALOG_ID_V1_0});

      service.syncCatalogDraft();
      expect(service.activeDraft()).toBe(CAR_BOOKING_V1_0);
    });

    it('restores samplePayload when switching from Slack to an empty-catalog renderer and back to Slack', () => {
      const SLACK_SAMPLE = JSON.stringify([
        {
          version: 'v0.9',
          createSurface: {
            surfaceId: 'slack',
            catalogId: 'https://a2ui-project.github.io/composer/catalogs/slack/v1',
          },
        },
      ]);
      const slackRenderer = {samplePayload: SLACK_SAMPLE};
      const slackCatalog = {
        catalogId: 'https://a2ui-project.github.io/composer/catalogs/slack/v1',
      };

      // 1. Start on Slack renderer
      startupConfigStateMock.activeRenderer.set(slackRenderer);
      catalogManagementMock.activeProtocolVersion.set('v0.9');
      catalogManagementMock.hasReceivedCatalogResponse.set(true);
      catalogManagementMock.activeCatalog.set(slackCatalog);
      TestBed.tick();
      expect(service.activeDraft()).toBe(SLACK_SAMPLE);

      // 2. Switch to an empty-catalog renderer via real signal sequence:
      // activeCatalog clears while hasReceivedCatalogResponse is false, then response settles.
      startupConfigStateMock.activeRenderer.set(null);
      catalogManagementMock.hasReceivedCatalogResponse.set(false);
      catalogManagementMock.activeCatalog.set(null);
      catalogManagementMock.activeProtocolVersion.set('v1.0');
      TestBed.tick();
      catalogManagementMock.hasReceivedCatalogResponse.set(true);
      TestBed.tick();
      expect(service.activeDraft()).toBe('');

      // 3. Switch back to Slack renderer with the same catalogId
      startupConfigStateMock.activeRenderer.set(slackRenderer);
      catalogManagementMock.hasReceivedCatalogResponse.set(false);
      TestBed.tick();
      catalogManagementMock.activeProtocolVersion.set('v0.9');
      catalogManagementMock.activeCatalog.set(slackCatalog);
      catalogManagementMock.hasReceivedCatalogResponse.set(true);
      TestBed.tick();
      expect(service.activeDraft()).toBe(SLACK_SAMPLE);
    });

    it('loads samplePayload when switching from an empty-catalog renderer without samplePayload to another empty-catalog renderer with samplePayload', () => {
      const SLACK_SAMPLE = JSON.stringify([
        {
          version: 'v0.9',
          createSurface: {
            surfaceId: 'slack',
            catalogId: 'https://a2ui-project.github.io/composer/catalogs/slack/v1',
          },
        },
      ]);
      const EMPTY_SAMPLE = JSON.stringify([
        {version: '1.0', createSurface: {surfaceId: 'empty-sample', catalogId: 'custom'}},
      ]);

      // Start on a samplePayload renderer, then settle on an empty-catalog renderer without samplePayload
      startupConfigStateMock.activeRenderer.set({samplePayload: SLACK_SAMPLE});
      catalogManagementMock.activeProtocolVersion.set('v0.9');
      catalogManagementMock.activeCatalog.set({
        catalogId: 'https://a2ui-project.github.io/composer/catalogs/slack/v1',
      });
      TestBed.tick();
      expect(service.activeDraft()).toBe(SLACK_SAMPLE);

      // 1. Settle on an empty-catalog renderer without samplePayload (activeDraft === '')
      startupConfigStateMock.activeRenderer.set(null);
      catalogManagementMock.hasReceivedCatalogResponse.set(false);
      catalogManagementMock.activeCatalog.set(null);
      catalogManagementMock.activeProtocolVersion.set('v1.0');
      TestBed.tick();
      catalogManagementMock.hasReceivedCatalogResponse.set(true);
      TestBed.tick();
      expect(service.activeDraft()).toBe('');

      // 2. Switch to an empty-catalog renderer that defines samplePayload
      catalogManagementMock.hasReceivedCatalogResponse.set(false);
      TestBed.tick();
      startupConfigStateMock.activeRenderer.set({samplePayload: EMPTY_SAMPLE});
      catalogManagementMock.hasReceivedCatalogResponse.set(true);
      TestBed.tick();

      expect(service.activeDraft()).toBe(EMPTY_SAMPLE);
    });
  });
});
