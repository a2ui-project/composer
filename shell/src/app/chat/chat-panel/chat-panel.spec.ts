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

import {ComponentFixture, TestBed} from '@angular/core/testing';
import {ChatPanel} from './chat-panel';
import {TestbedHarnessEnvironment} from '@angular/cdk/testing/testbed';
import {ChatPanelHarness} from './test/chat-panel.harness';
import {describe, it, expect, beforeEach, afterEach, vi} from 'vitest';
import {ChatCoordinator, SubmitPromptOptions} from '../chat-coordinator/chat-coordinator';
import {ChatState, LlmLogEntry, LlmLogType} from '../chat-state/chat-state';
import {ComponentComment, ComponentComments} from '../component-comments/component-comments';
import {signal, inject} from '@angular/core';
import {LlmMessage, MessageRole, Attachment} from '../llm-client/llm-client';
import {PipelineStatus} from '../pipeline-status/pipeline-status';
import {provideRouter} from '@angular/router';
import {CatalogManagement} from '../../storage/catalog-management/catalog-management';
import {MatDialogHarness} from '@angular/material/dialog/testing';
import {AppConfigProvider, AuthType} from '../../settings/app-config-provider/app-config-provider';
import {MatInputHarness} from '@angular/material/input/testing';
import {Catalog, CatalogJson} from '../../storage/models/catalog-storage.model';
import {HostCommunication} from '../../shell/host-communication/host-communication';
import {ScreenshotCaptureService} from '../../shell/screenshot/screenshot-capture.service';
import {FailureParseResult} from '../a2ui-payload-parser/a2ui-payload-parser';
import {ComposerPanelId} from '../../shell/composer-workspace/composer-panel-id';
import {McpClientManagerService} from '../../mcp/mcp-client-manager.service';
import {
  ChatPromptFactory,
  CustomInstructionPreset,
  CustomInstructionsState,
} from '../chat-prompt-factory/chat-prompt-factory';
import {CustomInstructionsDialogHarness} from '../custom-instructions-dialog/test/custom-instructions-dialog.harness';
import {StateSync} from '../state-sync/state-sync';
import {FileIngestionService} from '../file-ingestion/file-ingestion.service';

class MockStateSync {
  readonly sessionResetNonce = signal(0);
  readonly externalDraftNonce = signal(0);
}

class MockChatState {
  readonly chatHistory = signal<LlmMessage[]>([]);
  readonly pipelineStatus = signal<PipelineStatus>(PipelineStatus.IDLE);
  readonly isProgrammaticStreamActive = signal<boolean>(false);
  readonly latestLlmLog = signal<LlmLogEntry | null>(null);
  readonly llmHistory = signal<LlmLogEntry[]>([]);

  setPipelineStatus(status: PipelineStatus): void {
    this.pipelineStatus.set(status);
  }

  setProgrammaticStreamActive(active: boolean): void {
    this.isProgrammaticStreamActive.set(active);
  }

  setChatHistory(history: LlmMessage[]): void {
    this.chatHistory.set(history);
  }

  updateChatHistory(updater: (h: LlmMessage[]) => LlmMessage[]): void {
    this.chatHistory.update(updater);
  }

  addRawLlmLog(type: LlmLogType, payload: unknown): void {
    const entry: LlmLogEntry = {type, timestamp: Date.now(), payload};
    this.latestLlmLog.set(entry);
    this.llmHistory.update(h => [...h, entry].slice(-50));
  }

  clearRawLlmHistory(): void {
    this.latestLlmLog.set(null);
    this.llmHistory.set([]);
  }
}

class MockChatCoordinator {
  private readonly chatState = inject(ChatState) as unknown as MockChatState;

  readonly systemPrompt = signal<string>('Initial system prompt instructions block');
  readonly currentTurnIndex = signal<number>(0);

  get pipelineStatus() {
    return this.chatState.pipelineStatus;
  }

  get isProgrammaticStreamActive() {
    return this.chatState.isProgrammaticStreamActive;
  }

  submitPrompt = vi.fn(
    async (
      prompt: string,
      attachments: Attachment[] = [],
      options?: SubmitPromptOptions,
    ): Promise<void> => {},
  );
  cancelActiveStream = vi.fn();
}

class MockChatPromptFactoryService {
  readonly systemPrompt = signal<string>('Initial system prompt instructions block');
  buildSystemPrompt = vi.fn((opts?: {includeMultimodalGuidelines?: boolean}) =>
    opts?.includeMultimodalGuidelines ? 'multimodal prompt' : this.systemPrompt(),
  );
  readonly customInstructionsState = signal<CustomInstructionsState>({
    presets: [],
    activePresetId: null,
  });
  readonly activePreset = signal<CustomInstructionPreset | null>(null);
  readonly hasCustomInstructions = signal<boolean>(false);
  setCustomInstructionsState = vi.fn((state: CustomInstructionsState) => {
    this.customInstructionsState.set(state);
    const preset = state.presets.find(p => p.id === state.activePresetId) ?? null;
    this.activePreset.set(preset);
    this.hasCustomInstructions.set(!!preset && preset.content.trim().length > 0);
  });
}

class MockCatalogManagement {
  readonly activeCatalog = signal<Catalog | null>({}); // non-null by default
  readonly activeCatalogs = signal<CatalogJson[]>([]);
}

class MockAppConfigProvider {
  authType = signal<AuthType>(AuthType.FIRST_PARTY);
  geminiApiKey = signal<string>('AIzaSyValidKey');
}

class MockHostCommunication {
  getIframeElement = vi.fn().mockReturnValue(null);
}

describe('ChatPanel Gemini Dialogue Panel Integration', () => {
  let fixture: ComponentFixture<ChatPanel>;
  let harness: ChatPanelHarness;
  let chatServiceMock: MockChatCoordinator;
  let chatStateMock: MockChatState;
  let catalogManagementServiceMock: MockCatalogManagement;
  let configProviderMock: MockAppConfigProvider;
  let hostCommunicationMock: MockHostCommunication;
  let screenshotServiceMock: ScreenshotCaptureService;
  let promptFactoryMock: MockChatPromptFactoryService;
  let stateSyncMock: MockStateSync;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ChatPanel],
      providers: [
        {
          provide: ScreenshotCaptureService,
          useValue: {
            captureScreenshot: vi.fn().mockResolvedValue('data:image/png;base64,mockScreenshot'),
          },
        },
        provideRouter([]),
        {provide: ChatCoordinator, useClass: MockChatCoordinator},
        {provide: ChatPromptFactory, useClass: MockChatPromptFactoryService},
        {provide: ChatState, useClass: MockChatState},
        {provide: CatalogManagement, useClass: MockCatalogManagement},
        {provide: AppConfigProvider, useClass: MockAppConfigProvider},
        {provide: HostCommunication, useClass: MockHostCommunication},
        {provide: StateSync, useClass: MockStateSync},
      ],
    }).compileComponents();

    chatServiceMock = TestBed.inject(ChatCoordinator) as unknown as MockChatCoordinator;
    promptFactoryMock = TestBed.inject(
      ChatPromptFactory,
    ) as unknown as MockChatPromptFactoryService;
    chatStateMock = TestBed.inject(ChatState) as unknown as MockChatState;
    catalogManagementServiceMock = TestBed.inject(
      CatalogManagement,
    ) as unknown as MockCatalogManagement;
    configProviderMock = TestBed.inject(AppConfigProvider) as unknown as MockAppConfigProvider;
    hostCommunicationMock = TestBed.inject(HostCommunication) as unknown as MockHostCommunication;
    screenshotServiceMock = TestBed.inject(ScreenshotCaptureService);
    stateSyncMock = TestBed.inject(StateSync) as unknown as MockStateSync;
    fixture = TestBed.createComponent(ChatPanel);
    fixture.detectChanges();
    harness = await TestbedHarnessEnvironment.harnessForFixture(fixture, ChatPanelHarness);
  });

  afterEach(() => {
    if (fixture) {
      fixture.destroy();
    }
    vi.restoreAllMocks();
  });

  it(
    'renders the chat panel shell along with empty history welcome ' + 'text correctly',
    async () => {
      expect(harness).toBeTruthy();

      // Verify welcome card renders on empty histories
      const bubbles = await harness.getBubblesText();
      expect(bubbles.length).toBe(0);

      expect(await harness.hasWelcomeNotice()).toBe(true);
      expect(await harness.getWelcomeNoticeText()).toContain('Ask Gemini to shape your layout');
    },
  );

  it(
    'renders conversational turns bubbles log correctly ' +
      'distinguishing plain user text from JSON layout snapshots and ' +
      'counts component nodes',
    async () => {
      const historyMocks: LlmMessage[] = [
        {
          role: MessageRole.USER,
          content: 'please append a basic search form widget',
        },
        {
          role: MessageRole.USER,
          content:
            '[{"version":"v0.9","updateComponents":{"surfaceId":"s1",' +
            '"components":[{"id":"b1","component":"Button"}]}}]',
          isSnapshot: true,
        },
        {
          role: MessageRole.MODEL,
          content: 'I have successfully updated the layout configurations.',
        },
      ];

      chatStateMock.chatHistory.set(historyMocks);
      fixture.detectChanges();

      const bubbles = await harness.getBubblesText();
      const bubbleTypes = await harness.getBubbleTypes();
      const bubbleHeaders = await harness.getBubbleHeaders();

      expect(bubbles.length).toBe(3);

      // Bubble 1: Human text turn
      expect(bubbleHeaders[0]).toBe('You');
      expect(bubbles[0]).toBe('please append a basic search form widget');
      expect(bubbleTypes[0]).toBe('human-text');

      // Bubble 2: Layout snapshot block stamped with isSnapshot: true and no pre-populated componentCount
      expect(bubbleHeaders[1]).toBe('Canvas Revision Snapshot');
      expect(bubbles[1]).toBe('Received 1 A2UI JSON Components');
      expect(bubbleTypes[1]).toBe('layout-snapshot');

      // Bubble 3: Model response turn
      expect(bubbleHeaders[2]).toBe('Gemini AI');
      expect(bubbles[2]).toBe('I have successfully updated the layout configurations.');
      expect(bubbleTypes[2]).toBe('model-response');
    },
  );

  it('classifies model turns wrapped in ```jsonl code blocks as layout snapshots and calculates component counts', async () => {
    const historyMocks: LlmMessage[] = [
      {
        role: MessageRole.MODEL,
        content:
          '```jsonl\n{"version": "v0.9", "updateComponents": {"surfaceId": "s1", "components": [{"id":"b1","component":"Button"}, {"id":"b2","component":"Button"}]}}\n```',
      },
    ];

    chatStateMock.chatHistory.set(historyMocks);
    fixture.detectChanges();

    const bubbles = await harness.getBubblesText();
    const bubbleTypes = await harness.getBubbleTypes();

    expect(bubbles.length).toBe(1);
    expect(bubbleTypes[0]).toBe('model-response');
    expect(bubbles[0]).toBe('Received 2 A2UI JSON Components');
  });

  it('classifies model turns containing preamble text and ```jsonl code blocks as layout snapshots', async () => {
    const historyMocks: LlmMessage[] = [
      {
        role: MessageRole.MODEL,
        content:
          'Here is your layout:\n```jsonl\n{"version": "v0.9", "updateComponents": {"surfaceId": "s1", "components": [{"id":"b1","component":"Button"}]}}\n```',
      },
    ];

    chatStateMock.chatHistory.set(historyMocks);
    fixture.detectChanges();

    const bubbles = await harness.getBubblesText();
    const bubbleTypes = await harness.getBubbleTypes();

    expect(bubbles.length).toBe(1);
    expect(bubbleTypes[0]).toBe('model-response');
    expect(bubbles[0]).toBe('Received 1 A2UI JSON Components');
  });

  it('renders user prompts containing fenced A2UI JSON snippets as conversational user messages rather than layout snapshots', async () => {
    const promptWithFencedA2ui =
      'Please fix this button:\n```jsonl\n{"version": "v0.9", "updateComponents": {"surfaceId": "s1", "components": [{"id":"b1","component":"Button"}]}}\n```';
    const fencedOnlyPrompt =
      '```jsonl\n{"version": "v0.9", "updateComponents": {"surfaceId": "s1", "components": [{"id":"b1","component":"Button"}]}}\n```';
    const historyMocks: LlmMessage[] = [
      {
        role: MessageRole.USER,
        content: promptWithFencedA2ui,
        isSnapshot: false,
        promptId: 'prompt-1',
      },
      {
        // Legacy user prompt without explicit isSnapshot or promptId
        role: MessageRole.USER,
        content: fencedOnlyPrompt,
      },
    ];

    chatStateMock.chatHistory.set(historyMocks);
    fixture.detectChanges();

    const bubbles = await harness.getBubblesText();
    const bubbleTypes = await harness.getBubbleTypes();
    const bubbleHeaders = await harness.getBubbleHeaders();

    expect(bubbles.length).toBe(2);
    expect(bubbleHeaders).toEqual(['You', 'You']);
    expect(bubbleTypes).toEqual(['human-text', 'human-text']);
    expect(bubbles[0]).toContain('Please fix this button:');
    expect(bubbles[1]).toContain('"updateComponents"');
  });

  it('does not classify plain text messages mentioning "version" as layout snapshots', async () => {
    const historyMocks: LlmMessage[] = [
      {
        role: MessageRole.USER,
        content: 'what version of python are you using?',
      },
    ];

    chatStateMock.chatHistory.set(historyMocks);
    fixture.detectChanges();

    const bubbles = await harness.getBubblesText();
    const bubbleTypes = await harness.getBubbleTypes();

    expect(bubbles.length).toBe(1);
    expect(bubbleTypes[0]).toBe('human-text');
    expect(bubbles[0]).toBe('what version of python are you using?');
  });

  it('does not classify non-JSON bracketed prose as layout snapshots', async () => {
    const historyMocks: LlmMessage[] = [
      {
        role: MessageRole.USER,
        content: 'user note [draft]',
      },
    ];

    chatStateMock.chatHistory.set(historyMocks);
    fixture.detectChanges();

    const bubbles = await harness.getBubblesText();
    const bubbleTypes = await harness.getBubbleTypes();

    expect(bubbles.length).toBe(1);
    expect(bubbleTypes[0]).toBe('human-text');
    expect(bubbles[0]).toBe('user note [draft]');
  });

  it('ignores empty or whitespace-only messages without rendering empty bubbles', async () => {
    const historyMocks: LlmMessage[] = [
      {
        role: MessageRole.USER,
        content: 'valid instruction',
      },
      {
        role: MessageRole.USER,
        content: '',
      },
      {
        role: MessageRole.USER,
        content: '   ',
      },
      {
        role: MessageRole.MODEL,
        content: '',
      },
    ];

    chatStateMock.chatHistory.set(historyMocks);
    fixture.detectChanges();

    const bubbles = await harness.getBubblesText();
    expect(bubbles.length).toBe(1);
    expect(bubbles[0]).toBe('valid instruction');
  });

  it('handles messages with undefined or missing content gracefully without throwing runtime errors', async () => {
    const historyMocks: LlmMessage[] = [
      {
        role: MessageRole.USER,
        content: undefined as unknown as string,
        attachments: [
          {name: 'photo.png', mimeType: 'image/png', data: 'data:image/png;base64,...'},
        ],
      },
      {
        role: MessageRole.USER,
        content: undefined as unknown as string,
      },
      {
        role: MessageRole.MODEL,
        content: undefined as unknown as string,
        thinking: 'thought process',
      },
    ];

    chatStateMock.chatHistory.set(historyMocks);
    expect(() => fixture.detectChanges()).not.toThrow();

    const bubbles = await harness.getBubblesText();
    expect(bubbles.length).toBe(2);
  });

  it('classifies formatted multi-line JSON arrays as layout snapshots and calculates component counts', async () => {
    const formattedArray = JSON.stringify(
      [
        {version: 'v0.9', createSurface: {surfaceId: 's1', catalogId: 'test'}},
        {
          version: 'v0.9',
          updateComponents: {
            surfaceId: 's1',
            components: [
              {id: 'c1', component: 'Button'},
              {id: 'c2', component: 'Input'},
            ],
          },
        },
      ],
      null,
      2,
    );

    const historyMocks: LlmMessage[] = [
      {
        role: MessageRole.USER,
        content: formattedArray,
      },
    ];

    chatStateMock.chatHistory.set(historyMocks);
    fixture.detectChanges();

    const bubbles = await harness.getBubblesText();
    const bubbleTypes = await harness.getBubbleTypes();

    expect(bubbles.length).toBe(1);
    expect(bubbleTypes[0]).toBe('layout-snapshot');
    expect(bubbles[0]).toBe('Received 3 A2UI JSON Components');
  });

  it('renders snapshot badges instead of text bubbles for streaming partial JSON arrays during streaming', async () => {
    chatStateMock.isProgrammaticStreamActive.set(true);
    const partialArray = '[\n  {\n    "version": "v0.9",\n    "createSurface": {"surfaceId": "s1"}';
    const historyMocks: LlmMessage[] = [
      {
        role: MessageRole.USER,
        content: partialArray,
      },
    ];

    chatStateMock.chatHistory.set(historyMocks);
    fixture.detectChanges();

    const bubbles = await harness.getBubblesText();
    const bubbleTypes = await harness.getBubbleTypes();

    expect(bubbles.length).toBe(1);
    expect(bubbleTypes[0]).toBe('layout-snapshot');
    expect(bubbles[0]).toContain('Received');
    expect(bubbles[0]).toContain('A2UI JSON Components');
    expect(bubbles[0]).not.toContain(partialArray);
  });

  it('strips XML/HTML thinking tags and streaming pulse indicators when classifying layout snapshots', async () => {
    const historyMocks: LlmMessage[] = [
      {
        role: MessageRole.MODEL,
        content: `<thought>Thinking process...</thought>\n{"version": "v0.9", "updateComponents": {"surfaceId": "s1", "components": [{"id":"b1","component":"Button"}]}} ●●●`,
      },
    ];

    chatStateMock.chatHistory.set(historyMocks);
    fixture.detectChanges();

    const bubbles = await harness.getBubblesText();
    const bubbleTypes = await harness.getBubbleTypes();

    expect(bubbles.length).toBe(1);
    expect(bubbleTypes[0]).toBe('model-response');
    expect(bubbles[0]).toBe('Received 1 A2UI JSON Components');
  });

  it('ignores prose text brackets when extracting JSON content for snapshot classification', async () => {
    const historyMocks: LlmMessage[] = [
      {
        role: MessageRole.MODEL,
        content:
          'Here is the layout [note]: {"version": "v0.9", "updateComponents": {"surfaceId": "s1", "components": [{"id":"b1","component":"Button"}]}}',
      },
    ];

    chatStateMock.chatHistory.set(historyMocks);
    fixture.detectChanges();

    const bubbles = await harness.getBubblesText();
    const bubbleTypes = await harness.getBubbleTypes();

    expect(bubbles.length).toBe(1);
    expect(bubbleTypes[0]).toBe('model-response');
    expect(bubbles[0]).toBe('Received 1 A2UI JSON Components');
  });

  it(
    'bubbles and renders connection gateway diagnostic errors inside ' +
      'standard dialogue alerts log',
    async () => {
      const errorLog =
        '[REST Gateway Timeout or Connectivity Exception]\n' +
        '-------------------------------------------------\n' +
        'Failed to compile generative turn. Diagnostic stack details:\n' +
        'Exception: Internal Server Error';

      const historyMocks: LlmMessage[] = [
        {role: MessageRole.USER, content: 'create column'},
        {role: MessageRole.ERROR, content: errorLog},
      ];

      chatStateMock.chatHistory.set(historyMocks);
      fixture.detectChanges();

      const bubbles = await harness.getBubblesText();
      const bubbleTypes = await harness.getBubbleTypes();

      expect(bubbles.length).toBe(2);

      const bubbleHeaders = await harness.getBubbleHeaders();
      expect(bubbleHeaders.length).toBe(1);
      expect(bubbleHeaders[0]).toBe('You');
      expect(bubbles[1]).toContain('Exception: Internal Server Error');
      expect(bubbleTypes[1]).toBe('diagnostic-error');
    },
  );

  it('renders Retry Request action buttons below eligible error bubbles and triggers submitPrompt when clicked', async () => {
    const submitSpy = chatServiceMock.submitPrompt;
    const errorLog = '⚠️ Connectivity Failure. Remote gateway communication drop.';

    const historyMocks: LlmMessage[] = [
      {role: MessageRole.USER, content: 'create standard button'},
      {
        role: MessageRole.ERROR,
        content: errorLog,
        isRetryable: true,
        originalPrompt: 'create standard button',
      },
    ];

    chatStateMock.chatHistory.set(historyMocks);
    fixture.detectChanges();

    expect(await harness.getRetryButtonsCount()).toBe(1);

    await harness.clickRetryButtonAt(0);
    fixture.detectChanges();

    expect(submitSpy).toHaveBeenCalledWith('create standard button', [], {
      retryOfPromptId: undefined,
    });
  });

  it(
    'triggers prompt submissions when submit action button is clicked, ' +
      'clearing textarea afterwards',
    async () => {
      const submitSpy = chatServiceMock.submitPrompt;
      // Empty prompt disables Send button
      expect(await harness.isSubmitDisabled()).toBe(true);

      await harness.setPromptText('  Make a pretty dashboard layout   ');
      fixture.detectChanges();

      expect(await harness.isSubmitDisabled()).toBe(false);
      expect(await harness.getPromptText()).toBe('  Make a pretty dashboard layout   ');

      await harness.clickSubmit();
      fixture.detectChanges();

      // Verify submit service call made with sanitized, trimmed inputs
      expect(submitSpy).toHaveBeenCalledWith('Make a pretty dashboard layout', [], undefined);

      // Verify textbox cleared out instantly
      expect(await harness.getPromptText()).toBe('');
    },
  );

  it(
    'triggers prompt submissions when keyboard Enter key is pressed ' + 'without Shift modifier',
    async () => {
      const submitSpy = chatServiceMock.submitPrompt;
      await harness.setPromptText('Add Column');
      fixture.detectChanges();

      await harness.pressKeyOnPrompt('Enter', {shiftKey: false});
      fixture.detectChanges();

      expect(submitSpy).toHaveBeenCalledWith('Add Column', [], undefined);
      expect(await harness.getPromptText()).toBe('');
    },
  );

  it(
    'preserves newline line-breaks inside prompt textbox when Enter is ' +
      'pressed along with Shift modifier',
    async () => {
      const submitSpy = chatServiceMock.submitPrompt;
      await harness.setPromptText('Line 1');
      fixture.detectChanges();

      await harness.pressKeyOnPrompt('Enter', {shiftKey: true});
      fixture.detectChanges();

      // Submit NOT triggered
      expect(submitSpy).not.toHaveBeenCalled();
    },
  );

  it(
    'forcefully locks out textareas inputs and submit actions during active ' +
      'streams, releasing afterwards',
    async () => {
      await harness.setPromptText('Hello Gemini');
      fixture.detectChanges();

      expect(await harness.isPromptDisabled()).toBe(false);
      expect(await harness.isSubmitDisabled()).toBe(false);

      // Lock panel
      chatStateMock.isProgrammaticStreamActive.set(true);
      fixture.detectChanges();

      expect(await harness.isPromptDisabled()).toBe(true);
      expect(await harness.isSubmitDisabled()).toBe(true);

      // Release lock
      chatStateMock.isProgrammaticStreamActive.set(false);
      fixture.detectChanges();

      expect(await harness.isPromptDisabled()).toBe(false);
      expect(await harness.isSubmitDisabled()).toBe(false);
    },
  );

  it('displays stop button during active stream and triggers cancellation on click', async () => {
    expect(await harness.hasStopButton()).toBe(false);

    // Lock panel simulating active stream
    chatStateMock.isProgrammaticStreamActive.set(true);
    fixture.detectChanges();

    expect(await harness.hasStopButton()).toBe(true);

    const cancelSpy = vi.spyOn(chatServiceMock, 'cancelActiveStream');

    await harness.clickStop();
    fixture.detectChanges();

    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  it(
    'transitions progress badge overlays reactively matching pipeline ' +
      'milestones and supports click dismiss manual resets',
    async () => {
      expect(await harness.hasLoadingOverlay()).toBe(false);

      // Milestone 1: Receiving LLM stream packets
      chatStateMock.pipelineStatus.set(PipelineStatus.RECEIVING_STREAM);
      fixture.detectChanges();
      expect(await harness.hasLoadingOverlay()).toBe(false);

      // Milestone 2: Received Raw
      chatStateMock.pipelineStatus.set(PipelineStatus.RECEIVED_RAW);
      fixture.detectChanges();
      expect(await harness.getLoadingOverlayText()).toBe('Received A2UI JSON.');

      // Milestone 3: Validation checks running
      chatStateMock.pipelineStatus.set(PipelineStatus.VALIDATING);
      fixture.detectChanges();
      expect(await harness.getLoadingOverlayText()).toBe('Validating A2UI JSON catalog schemas...');

      // Milestone 4: Self-repair auto-healing active
      chatStateMock.pipelineStatus.set(PipelineStatus.HEALING);
      fixture.detectChanges();
      expect(await harness.getLoadingOverlayText()).toBe(
        'Fixing A2UI JSON (Self-repair loop active)...',
      );

      // Milestone 5: Layout Ready (overlay is hidden, inputs are active)
      chatStateMock.pipelineStatus.set(PipelineStatus.READY);
      fixture.detectChanges();
      expect(await harness.hasLoadingOverlay()).toBe(false);

      // Milestone 6: Aborted/Failed turns (overlay is hidden on failure)
      chatStateMock.pipelineStatus.set(PipelineStatus.FAILED);
      fixture.detectChanges();
      expect(await harness.hasLoadingOverlay()).toBe(false);
    },
  );

  it('opens the system instructions dialog when the link is clicked', async () => {
    expect(await harness.hasSystemInstructionsLink()).toBe(true);
    const documentRootLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);

    await harness.clickSystemInstructionsLink();
    fixture.detectChanges();

    const dialogs = await documentRootLoader.getAllHarnesses(MatDialogHarness);
    expect(dialogs.length).toBe(1);

    const dialog = dialogs[0];
    expect(await dialog.getTitleText()).toBe('System Instructions');
  });

  it('builds multimodal system instructions when includeScreenshot is enabled or an image attachment is staged', async () => {
    const component = fixture.componentInstance;
    expect(component['systemPrompt']()).toBe('Initial system prompt instructions block');

    // Enabling includeScreenshot switches systemPrompt() to multimodal
    await harness.toggleScreenshot();
    fixture.detectChanges();
    expect(component['systemPrompt']()).toBe('multimodal prompt');
    expect(promptFactoryMock.buildSystemPrompt).toHaveBeenCalledWith({
      includeMultimodalGuidelines: true,
    });

    // Disabling includeScreenshot switches systemPrompt() back to text-only
    await harness.toggleScreenshot();
    fixture.detectChanges();
    expect(component['systemPrompt']()).toBe('Initial system prompt instructions block');

    // Staging a non-image attachment keeps systemPrompt() text-only
    component['attachedFiles'].set([
      {
        name: 'data.json',
        mimeType: 'application/json',
        data: 'e30=',
      },
    ]);
    fixture.detectChanges();
    expect(component['systemPrompt']()).toBe('Initial system prompt instructions block');

    // Staging an image attachment switches systemPrompt() to multimodal
    promptFactoryMock.buildSystemPrompt.mockClear();
    component['attachedFiles'].set([
      {
        name: 'mockup.webp',
        mimeType: 'image/webp',
        data: 'base64data',
        previewUrl: 'data:image/webp;base64,base64data',
      },
    ]);
    fixture.detectChanges();

    await harness.clickSystemInstructionsLink();
    fixture.detectChanges();

    expect(promptFactoryMock.buildSystemPrompt).toHaveBeenCalledWith({
      includeMultimodalGuidelines: true,
    });
  });

  it('renders custom instructions link and updates text based on active custom preset', async () => {
    expect(await harness.hasCustomInstructionsLink()).toBe(true);
    expect(await harness.getCustomInstructionsLinkText()).toBe('Custom Instructions');

    promptFactoryMock.setCustomInstructionsState({
      presets: [{id: 'preset-1', name: 'Concise Mode', content: 'Be concise'}],
      activePresetId: 'preset-1',
    });
    fixture.detectChanges();

    expect(await harness.getCustomInstructionsLinkText()).toBe('Custom Instructions: Concise Mode');
  });

  it('opens the custom instructions dialog when the custom instructions link is clicked', async () => {
    expect(await harness.hasCustomInstructionsLink()).toBe(true);
    const documentRootLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);

    await harness.clickCustomInstructionsLink();
    fixture.detectChanges();

    const dialogs = await documentRootLoader.getAllHarnesses(MatDialogHarness);
    expect(dialogs.length).toBe(1);

    const dialog = dialogs[0];
    expect(await dialog.getTitleText()).toBe('Custom Instructions');
  });

  it('saves updated custom instructions state to prompt factory when dialog saves', async () => {
    const documentRootLoader = TestbedHarnessEnvironment.documentRootLoader(fixture);
    await harness.clickCustomInstructionsLink();
    fixture.detectChanges();

    const customDialog = await documentRootLoader.getHarness(CustomInstructionsDialogHarness);
    await customDialog.setPresetName('Dark Theme');
    await customDialog.setInstructions('Always generate dark theme.');
    await customDialog.clickSave();
    fixture.detectChanges();

    expect(promptFactoryMock.setCustomInstructionsState).toHaveBeenCalledWith(
      expect.objectContaining({
        presets: [
          expect.objectContaining({
            name: 'Dark Theme',
            content: 'Always generate dark theme.',
          }),
        ],
        activePresetId: expect.any(String),
      }),
    );
  });

  it('disables the Send button when the catalog handshake is pending, and enables it when complete', async () => {
    // Set activeCatalog to null (handshake pending)
    catalogManagementServiceMock.activeCatalog.set(null);
    await harness.setPromptText('Test prompt');
    fixture.detectChanges();

    // Send button must be disabled
    expect(await harness.isSubmitDisabled()).toBe(true);

    // Set activeCatalog to non-null (handshake resolved)
    catalogManagementServiceMock.activeCatalog.set({});
    fixture.detectChanges();

    // Send button must now be enabled
    expect(await harness.isSubmitDisabled()).toBe(false);
  });

  it('applies the accessible name "Chat prompt" to the prompt textarea', async () => {
    const loader = TestbedHarnessEnvironment.loader(fixture);
    const input = await loader.getHarness(MatInputHarness);
    const host = await input.host();
    expect(await host.getAttribute('aria-label')).toBe('Chat prompt');
  });

  it('attaches structural accessibility attributes (role, tabindex, aria-label) to the pipeline dismiss overlay', async () => {
    chatStateMock.pipelineStatus.set(PipelineStatus.VALIDATING);
    fixture.detectChanges();

    const attrs = await harness.getPipelineOverlayAttributes();
    expect(attrs.role).toBe('button');
    expect(attrs.tabindex).toBe('0');
    expect(attrs.ariaLabel).toBe('Dismiss status overlay');
  });

  it('applies aria-hidden attribute to purely decorative MatIcon elements across the chat panel', async () => {
    const historyMocks: LlmMessage[] = [
      {
        role: MessageRole.ERROR,
        content: 'error',
        isRetryable: true,
        originalPrompt: 'prompt',
      },
    ];
    chatStateMock.chatHistory.set(historyMocks);
    fixture.detectChanges();

    const hiddenAttrs = await harness.getIconsAriaHidden();
    expect(hiddenAttrs.length).toBeGreaterThan(0);
    hiddenAttrs.forEach(attr => {
      expect(attr).toBe('true');
    });
  });

  it('disables the chat panel when in 3P auth mode and the API key is empty', async () => {
    configProviderMock.authType.set(AuthType.THIRD_PARTY);
    configProviderMock.geminiApiKey.set('');
    fixture.detectChanges();

    expect(await harness.isDisabled()).toBe(true);
    expect(await harness.getDisabledNoticeText()).toContain(
      'This feature is only available with a valid Gemini API key.',
    );
    expect(await harness.hasAddKeyButton()).toBe(true);
  });

  it('keeps the chat panel active in 1P auth mode even if API key is empty', async () => {
    configProviderMock.authType.set(AuthType.FIRST_PARTY);
    configProviderMock.geminiApiKey.set('');
    fixture.detectChanges();

    expect(await harness.isDisabled()).toBe(false);
  });

  it('keeps the chat panel active in 3P auth mode if API key is supplied', async () => {
    configProviderMock.authType.set(AuthType.THIRD_PARTY);
    configProviderMock.geminiApiKey.set('AIzaSyValidKey');
    fixture.detectChanges();

    expect(await harness.isDisabled()).toBe(false);
  });

  it('bubbles and renders connection gateway diagnostic errors with collapsible technical details', async () => {
    const errorBubble: LlmMessage = {
      role: MessageRole.ERROR,
      content: 'API key is missing.',
      errorTitle: 'Authentication Refused',
      errorMessage:
        'Please verify your 3P API credentials in Settings. Details: API key is missing.',
      errorDetails: 'Exception: API key is missing.\\nStack: None',
      errorTip: 'Tip: Please check your network proxy configurations...',
    };

    const historyMocks: LlmMessage[] = [
      {role: MessageRole.USER, content: 'create column'},
      errorBubble,
    ];

    chatStateMock.chatHistory.set(historyMocks);
    fixture.detectChanges();

    const bubbles = await harness.getBubblesText();

    expect(bubbles.length).toBe(2);

    expect(await harness.hasErrorDetailsAt(1)).toBe(true);
    expect(await harness.getErrorDetailsTextAt(1)).toContain('Exception: API key is missing.');
  });

  it('renders API key redaction in italics in the error bubble', async () => {
    const errorBubble: LlmMessage = {
      role: MessageRole.ERROR,
      content: 'Error with API key: redacted for your protection',
      errorTitle: 'Invalid API Key',
      errorMessage: 'The key redacted for your protection is invalid.',
      errorTip: 'Tip: redacted for your protection is the message.',
      errorDetails: 'Details: redacted for your protection',
    };

    const historyMocks: LlmMessage[] = [{role: MessageRole.USER, content: 'test'}, errorBubble];
    chatStateMock.chatHistory.set(historyMocks);
    fixture.detectChanges();
    expect(await harness.isRedactedTextItalicizedAt(1)).toBe(true);
  });

  it('supports selecting files and displays attachment previews', async () => {
    const component = fixture.componentInstance;

    // Simulate selecting a file
    const file = new File(['dummy content'], 'test-image.png', {type: 'image/png'});
    const event = {
      target: {
        files: [file],
        value: '',
      },
    } as unknown as Event;

    await component['onFilesSelected'](event);
    fixture.detectChanges();

    // Verify files were added to component signal
    expect(component['attachedFiles']().length).toBe(1);
    expect(component['attachedFiles']()[0].name).toBe('test-image.png');
    expect(component['attachedFiles']()[0].mimeType).toBe('image/png');

    // Verify previews are rendered using harness
    expect(await harness.hasAttachmentPreviews()).toBe(true);
    const attachmentNames = await harness.getAttachmentNames();
    expect(attachmentNames).toContain('test-image.png');

    // Remove the attachment using harness
    await harness.clickRemoveAttachmentAt(0);
    fixture.detectChanges();

    expect(component['attachedFiles']().length).toBe(0);
    expect(await harness.hasAttachmentPreviews()).toBe(false);
  });

  it('stages clipboard images when pasted into the prompt input and displays attachment previews', async () => {
    const component = fixture.componentInstance;
    const file = new File(['dummy image bytes'], 'clipboard-image.png', {type: 'image/png'});
    const preventDefault = vi.fn();
    const pasteEvent = {
      clipboardData: {
        items: [
          {
            kind: 'file',
            type: 'image/png',
            getAsFile: () => file,
          },
        ],
        files: [file],
      },
      preventDefault,
    } as unknown as ClipboardEvent;

    await component['onPaste'](pasteEvent);
    fixture.detectChanges();

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(component['attachedFiles']().length).toBe(1);
    expect(component['attachedFiles']()[0].name).toBe('clipboard-image.png');
    expect(component['attachedFiles']()[0].mimeType).toBe('image/png');
    expect(await harness.hasAttachmentPreviews()).toBe(true);
    expect(await harness.getAttachmentNames()).toContain('clipboard-image.png');
  });

  it('does not prevent default or stage attachments when pasting plain text without images', async () => {
    const component = fixture.componentInstance;
    const preventDefault = vi.fn();
    const pasteEvent = {
      clipboardData: {
        items: [
          {
            kind: 'string',
            type: 'text/plain',
            getAsFile: () => null,
          },
        ],
        files: [],
      },
      preventDefault,
    } as unknown as ClipboardEvent;

    await component['onPaste'](pasteEvent);
    fixture.detectChanges();

    expect(preventDefault).not.toHaveBeenCalled();
    expect(component['attachedFiles']().length).toBe(0);
  });

  it('submits prompts with attached files successfully', async () => {
    const component = fixture.componentInstance;
    const submitSpy = chatServiceMock.submitPrompt;

    // Simulate attached files
    component['attachedFiles'].set([
      {
        name: 'test-image.png',
        mimeType: 'image/png',
        data: 'base64data...',
        previewUrl: 'data:image/png;base64,base64data...',
      },
    ]);
    component['userPrompt'].set('Analyze this image');
    fixture.detectChanges();

    await harness.clickSubmit();
    fixture.detectChanges();

    expect(submitSpy).toHaveBeenCalledWith(
      'Analyze this image',
      [
        {
          name: 'test-image.png',
          mimeType: 'image/png',
          data: 'base64data...',
          previewUrl: 'data:image/png;base64,base64data...',
        },
      ],
      undefined,
    );
    expect(component['attachedFiles']().length).toBe(0);
    expect(component['userPrompt']()).toBe('');
  });

  describe('Screenshot Integration', () => {
    it('renders the screenshot checkbox toggle in the action bar', async () => {
      expect(await harness.hasScreenshotCheckbox()).toBe(true);
      expect(await harness.isScreenshotChecked()).toBe(false);
    });

    it('toggles setting when checkbox is clicked', async () => {
      const component = fixture.componentInstance;
      expect(await harness.isScreenshotChecked()).toBe(false);
      expect(component['includeScreenshot']()).toBe(false);

      await harness.toggleScreenshot();
      fixture.detectChanges();

      expect(component['includeScreenshot']()).toBe(true);
      expect(await harness.isScreenshotChecked()).toBe(true);
    });

    it('captures screenshot and attaches it when sending prompt with includeScreenshot enabled', async () => {
      const component = fixture.componentInstance;
      const submitSpy = chatServiceMock.submitPrompt;
      const captureSpy = vi.spyOn(screenshotServiceMock, 'captureScreenshot');

      component['includeScreenshot'].set(true);
      component['userPrompt'].set('Add button');
      fixture.detectChanges();

      await harness.clickSubmit();
      fixture.detectChanges();

      expect(captureSpy).toHaveBeenCalledWith(hostCommunicationMock.getIframeElement());
      expect(submitSpy).toHaveBeenCalledWith(
        'Add button',
        [
          {
            name: 'screenshot.png',
            mimeType: 'image/png',
            data: 'mockScreenshot',
          },
        ],
        undefined,
      );
    });

    it('does not capture or attach screenshot when sending prompt with includeScreenshot disabled', async () => {
      const component = fixture.componentInstance;
      const submitSpy = chatServiceMock.submitPrompt;
      const captureSpy = vi.spyOn(screenshotServiceMock, 'captureScreenshot');

      component['includeScreenshot'].set(false);
      component['userPrompt'].set('Add button');
      fixture.detectChanges();

      await harness.clickSubmit();
      fixture.detectChanges();

      expect(captureSpy).not.toHaveBeenCalled();
      expect(submitSpy).toHaveBeenCalledWith('Add button', [], undefined);
    });

    it('correlates retryPrompt telemetry options with parent promptId', async () => {
      const submitSpy = chatServiceMock.submitPrompt;
      chatServiceMock.currentTurnIndex.set(2);

      const historyMocks: LlmMessage[] = [
        {
          role: MessageRole.ERROR,
          content: 'error',
          isRetryable: true,
          originalPrompt: 'Build table',
          promptId: 'prompt-123-abc',
        },
      ];
      chatStateMock.chatHistory.set(historyMocks);
      fixture.detectChanges();

      await harness.clickRetryButtonAt(0);
      fixture.detectChanges();

      expect(submitSpy).toHaveBeenCalledWith('Build table', [], {
        retryOfPromptId: 'prompt-123-abc',
      });
    });
  });

  describe('parse error card', () => {
    it('renders parse error card when message has parseError and is not streaming', async () => {
      const historyMocks: LlmMessage[] = [
        {
          role: MessageRole.MODEL,
          content: '{"bad json"',
          parseError: {
            success: false,
            error: 'Unexpected end of JSON input',
            line: 1,
            column: 11,
          },
        },
      ];
      chatStateMock.setChatHistory(historyMocks);
      chatStateMock.setProgrammaticStreamActive(false);
      fixture.detectChanges();

      expect(await harness.hasParseErrorCard()).toBe(true);
      const attributes = await harness.getParseErrorCardAttributes();
      expect(attributes.role).toBe('alert');
      expect(attributes.ariaLive).toBe('assertive');
      expect(await harness.getParseErrorText()).toContain('Unexpected end of JSON input');
    });

    it('dispatches OpenPanelEvent for Errors tab when clicking view error details button', async () => {
      const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
      const historyMocks: LlmMessage[] = [
        {
          role: MessageRole.MODEL,
          content: '{"bad json"',
          parseError: {
            success: false,
            error: 'Unexpected token',
          },
        },
      ];
      chatStateMock.setChatHistory(historyMocks);
      chatStateMock.setProgrammaticStreamActive(false);
      fixture.detectChanges();

      await harness.clickParseErrorDetailsButton();

      expect(dispatchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'a2ui-open-panel',
          detail: {panelId: ComposerPanelId.Errors},
        }),
      );
    });

    describe('getParseErrorMessage', () => {
      it('extracts error description when FailureParseResult is provided', () => {
        const failure: FailureParseResult = {
          success: false,
          error: 'Unexpected token at line 2',
          line: 2,
          column: 4,
        };
        const component = fixture.componentInstance;

        expect(component.getParseErrorMessage(failure)).toBe('Unexpected token at line 2');
      });

      it('returns fallback message when parseError is undefined or omitted', () => {
        const component = fixture.componentInstance;

        expect(component.getParseErrorMessage(undefined)).toBe('Invalid JSON layout structure');
        expect(component.getParseErrorMessage()).toBe('Invalid JSON layout structure');
      });
    });
  });

  describe('MCP catalog status indicator', () => {
    it('shows "Instructions" when callMcpTool is not in activeCatalog and "Instructions (includes X MCP Servers)" when it is', async () => {
      expect(await harness.getSystemInstructionsLinkText()).toBe('Instructions');

      catalogManagementServiceMock.activeCatalog.set({
        title: 'Basic with MCP',
        components: {},
        functions: {callMcpTool: {type: 'object'}},
      });
      fixture.detectChanges();

      expect(await harness.getSystemInstructionsLinkText()).toBe(
        'Instructions (includes 0 MCP Servers)',
      );

      const mcpManager = TestBed.inject(McpClientManagerService);
      mcpManager.servers.set([
        {
          id: 'server-1',
          url: 'http://localhost:3001/mcp',
          enabled: true,
          status: 'connected',
          tools: [{name: 'sample_tool', inputSchema: {}}],
        },
      ]);
      fixture.detectChanges();

      expect(await harness.getSystemInstructionsLinkText()).toBe(
        'Instructions (includes 1 MCP Server)',
      );

      mcpManager.servers.set([
        {
          id: 'server-1',
          url: 'http://localhost:3001/mcp',
          enabled: true,
          status: 'connected',
          tools: [{name: 'sample_tool_1', inputSchema: {}}],
        },
        {
          id: 'server-2',
          url: 'http://localhost:3002/mcp',
          enabled: true,
          status: 'connected',
          tools: [{name: 'sample_tool_2', inputSchema: {}}],
        },
      ]);
      fixture.detectChanges();

      expect(await harness.getSystemInstructionsLinkText()).toBe(
        'Instructions (includes 2 MCP Servers)',
      );
    });

    it('shows "Instructions (includes X MCP Servers)" when callMcpTool is provided via multi-catalog activeCatalogs', async () => {
      catalogManagementServiceMock.activeCatalog.set({
        title: 'Basic Catalog',
        components: {},
      });
      catalogManagementServiceMock.activeCatalogs.set([
        {
          ['$id']: 'https://a2ui.org/catalogs/basic.json',
          components: {},
        },
        {
          ['$id']: 'https://a2ui.org/catalogs/mcp.json',
          functions: {callMcpTool: {type: 'object'}},
        },
      ]);
      fixture.detectChanges();

      expect(await harness.getSystemInstructionsLinkText()).toBe(
        'Instructions (includes 0 MCP Servers)',
      );
    });
  });

  describe('Session Reset via sessionResetNonce', () => {
    it('clears unsent userPrompt, attachedFiles, includeScreenshot, and isReadingFiles when sessionResetNonce increments', async () => {
      await harness.setPromptText('Unsent draft prompt');
      await harness.toggleScreenshot();

      const file = new File(['dummy content'], 'draft.png', {type: 'image/png'});
      const event = {
        target: {files: [file], value: ''},
      } as unknown as Event;
      await (
        fixture.componentInstance as unknown as {onFilesSelected: (e: Event) => Promise<void>}
      ).onFilesSelected(event);
      fixture.detectChanges();

      expect(await harness.getPromptText()).toBe('Unsent draft prompt');
      expect(await harness.isScreenshotChecked()).toBe(true);
      expect(await harness.hasAttachmentPreviews()).toBe(true);

      // Increment sessionResetNonce
      stateSyncMock.sessionResetNonce.update(n => n + 1);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(await harness.getPromptText()).toBe('');
      expect(await harness.isScreenshotChecked()).toBe(false);
      expect(await harness.hasAttachmentPreviews()).toBe(false);
    });

    it('aborts in-flight submitPrompt if sessionResetNonce increments while awaiting captureScreenshot', async () => {
      let resolveScreenshot!: (val: string) => void;
      vi.spyOn(screenshotServiceMock, 'captureScreenshot').mockReturnValue(
        new Promise<string>(resolve => {
          resolveScreenshot = resolve;
        }),
      );

      await harness.setPromptText('Prompt with slow screenshot');
      await harness.toggleScreenshot();
      fixture.detectChanges();

      const clickPromise = harness.clickSubmit();

      // Increment sessionResetNonce while captureScreenshot is pending
      stateSyncMock.sessionResetNonce.update(n => n + 1);
      fixture.detectChanges();

      resolveScreenshot('data:image/png;base64,lateScreenshot');
      await clickPromise;
      fixture.detectChanges();

      expect(chatServiceMock.submitPrompt).not.toHaveBeenCalled();
      expect(await harness.getPromptText()).toBe('');
    });

    it('discards in-flight file attachments if sessionResetNonce increments while awaiting readFileAsAttachment', async () => {
      const fileIngestion = TestBed.inject(FileIngestionService);
      let resolveFileRead!: (val: {
        name: string;
        mimeType: string;
        data: string;
        previewUrl: string;
      }) => void;
      vi.spyOn(fileIngestion, 'readFileAsAttachment').mockReturnValue(
        new Promise(resolve => {
          resolveFileRead = resolve;
        }),
      );

      const file = new File(['dummy content'], 'slow-image.png', {type: 'image/png'});
      const event = {
        target: {files: [file], value: ''},
      } as unknown as Event;

      const selectPromise = (
        fixture.componentInstance as unknown as {onFilesSelected: (e: Event) => Promise<void>}
      ).onFilesSelected(event);

      // Increment sessionResetNonce while file ingestion is pending
      stateSyncMock.sessionResetNonce.update(n => n + 1);
      fixture.detectChanges();

      resolveFileRead({
        name: 'slow-image.png',
        mimeType: 'image/png',
        data: 'base64',
        previewUrl: 'data:image/png;base64,base64',
      });
      await selectPromise;
      fixture.detectChanges();

      expect(await harness.hasAttachmentPreviews()).toBe(false);
    });
  });

  describe('Pending Component Comments', () => {
    let componentComments: ComponentComments;

    beforeEach(() => {
      componentComments = TestBed.inject(ComponentComments);
    });

    it('hides the pending comments bar when no comments are queued', async () => {
      expect(await harness.hasPendingCommentsBar()).toBe(false);
    });

    it('renders a queued comment expanded by default with a singular summary', async () => {
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Make this button primary',
      });
      fixture.detectChanges();

      expect(await harness.hasPendingCommentsBar()).toBe(true);
      expect(await harness.getPendingCommentsSummary()).toBe('1 comment to send');
      expect(await harness.isPendingCommentsExpanded()).toBe(true);
      expect(await harness.getPendingCommentItems()).toEqual([
        {label: 'Button #book_btn', preview: 'Make this button primary'},
      ]);
    });

    it('pluralizes the pending comments summary when multiple comments are queued', async () => {
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Make this button primary',
      });
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'title',
        componentType: 'Text',
        text: 'Increase heading size',
      });
      fixture.detectChanges();

      expect(await harness.getPendingCommentsSummary()).toBe('2 comments to send');
      expect(await harness.getPendingCommentItems()).toEqual([
        {label: 'Button #book_btn', preview: 'Make this button primary'},
        {label: 'Text #title', preview: 'Increase heading size'},
      ]);
      expect(await harness.getRemovePendingCommentAriaLabelAt(0)).toBe(
        'Remove comment on #book_btn',
      );
      expect(await harness.getRemovePendingCommentAriaLabelAt(1)).toBe('Remove comment on #title');
    });

    it('disambiguates pending comment labels and remove button aria-labels across multiple surfaces', async () => {
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Make this button primary',
      });
      componentComments.setComment({
        surfaceId: 's2',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Use secondary style',
      });
      fixture.detectChanges();

      expect(await harness.getPendingCommentItems()).toEqual([
        {label: 's1 · Button #book_btn', preview: 'Make this button primary'},
        {label: 's2 · Button #book_btn', preview: 'Use secondary style'},
      ]);
      expect(await harness.getRemovePendingCommentAriaLabelAt(0)).toBe(
        'Remove comment on s1 #book_btn',
      );
      expect(await harness.getRemovePendingCommentAriaLabelAt(1)).toBe(
        'Remove comment on s2 #book_btn',
      );
    });

    it('collapses and re-expands the pending comments list when toggling the header', async () => {
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Make this button primary',
      });
      fixture.detectChanges();

      await harness.togglePendingCommentsExpanded();
      fixture.detectChanges();
      expect(await harness.isPendingCommentsExpanded()).toBe(false);

      await harness.togglePendingCommentsExpanded();
      fixture.detectChanges();
      expect(await harness.isPendingCommentsExpanded()).toBe(true);
    });

    it('keeps the pending comments tray collapsed when another comment is added', async () => {
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Make this button primary',
      });
      fixture.detectChanges();
      await harness.togglePendingCommentsExpanded();
      fixture.detectChanges();

      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'title',
        componentType: 'Text',
        text: 'Increase heading size',
      });
      fixture.detectChanges();

      expect(await harness.isPendingCommentsExpanded()).toBe(false);
    });

    it('reopens the pending comments tray when a new comment is added after the tray empties', async () => {
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Make this button primary',
      });
      fixture.detectChanges();
      await harness.togglePendingCommentsExpanded();
      fixture.detectChanges();

      await harness.clickClearPendingComments();
      fixture.detectChanges();
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'subtitle',
        componentType: 'Text',
        text: 'Add a short subtitle',
      });
      fixture.detectChanges();

      expect(await harness.isPendingCommentsExpanded()).toBe(true);
    });

    it('removes an individual pending comment when its remove button is clicked', async () => {
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Make this button primary',
      });
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'title',
        componentType: 'Text',
        text: 'Increase heading size',
      });
      fixture.detectChanges();

      await harness.clickRemovePendingCommentAt(0);
      fixture.detectChanges();

      expect(await harness.getPendingCommentsSummary()).toBe('1 comment to send');
      expect(await harness.getPendingCommentItems()).toEqual([
        {label: 'Text #title', preview: 'Increase heading size'},
      ]);
    });

    it('clears all pending comments when Clear is clicked', async () => {
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Make this button primary',
      });
      fixture.detectChanges();

      await harness.clickClearPendingComments();
      fixture.detectChanges();

      expect(await harness.hasPendingCommentsBar()).toBe(false);
      expect(document.activeElement).toBe(
        fixture.nativeElement.querySelector('.prompt-form-field textarea'),
      );
    });

    it('focuses the next remove button when a non-last pending comment is removed', async () => {
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'first',
        componentType: 'Button',
        text: 'First comment',
      });
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'second',
        componentType: 'Text',
        text: 'Second comment',
      });
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'third',
        componentType: 'Card',
        text: 'Third comment',
      });
      fixture.detectChanges();

      await harness.clickRemovePendingCommentAt(1);
      fixture.detectChanges();

      expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove comment on #third');
    });

    it('focuses the previous remove button when the last pending comment is removed', async () => {
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'first',
        componentType: 'Button',
        text: 'First comment',
      });
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'second',
        componentType: 'Text',
        text: 'Second comment',
      });
      fixture.detectChanges();

      await harness.clickRemovePendingCommentAt(1);
      fixture.detectChanges();

      expect(document.activeElement?.getAttribute('aria-label')).toBe('Remove comment on #first');
    });

    it('focuses the prompt textarea when the final pending comment is removed', async () => {
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'only',
        componentType: 'Button',
        text: 'Only comment',
      });
      fixture.detectChanges();

      await harness.clickRemovePendingCommentAt(0);
      fixture.detectChanges();

      expect(await harness.hasPendingCommentsBar()).toBe(false);
      expect(document.activeElement).toBe(
        fixture.nativeElement.querySelector('.prompt-form-field textarea'),
      );
    });

    it('enables Send when pending comments are queued even if the prompt is empty', async () => {
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Rename to Reserve',
      });
      fixture.detectChanges();

      expect(await harness.isSubmitDisabled()).toBe(false);
    });

    it('submits pending comments with an empty prompt and clears them afterwards', async () => {
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Rename to Reserve',
      };
      componentComments.setComment(comment);
      fixture.detectChanges();

      await harness.clickSubmit();
      fixture.detectChanges();

      expect(chatServiceMock.submitPrompt).toHaveBeenCalledWith('', [], {
        componentComments: [comment],
      });
      expect(componentComments.count()).toBe(0);
      expect(await harness.hasPendingCommentsBar()).toBe(false);
      expect(await harness.isSubmitDisabled()).toBe(true);
    });

    it('submits pending comments when pressing Enter with an empty prompt', async () => {
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Rename to Reserve',
      };
      componentComments.setComment(comment);
      fixture.detectChanges();

      await harness.pressKeyOnPrompt('Enter', {shiftKey: false});
      fixture.detectChanges();

      expect(chatServiceMock.submitPrompt).toHaveBeenCalledWith('', [], {
        componentComments: [comment],
      });
      expect(componentComments.count()).toBe(0);
    });

    it('preserves a pending comment modified during async screenshot capture', async () => {
      let markScreenshotStarted!: () => void;
      const screenshotStarted = new Promise<void>(resolve => {
        markScreenshotStarted = resolve;
      });
      let resolveScreenshot!: (value: string) => void;
      vi.spyOn(screenshotServiceMock, 'captureScreenshot').mockImplementationOnce(() => {
        markScreenshotStarted();
        return new Promise<string>(resolve => {
          resolveScreenshot = resolve;
        });
      });
      const originalComment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Original note',
      };
      const editedComment: ComponentComment = {
        ...originalComment,
        text: 'Edited while capturing',
      };
      componentComments.setComment(originalComment);
      await harness.toggleScreenshot();
      fixture.detectChanges();

      const submitPromise = harness.clickSubmit();
      await screenshotStarted;
      componentComments.setComment(editedComment);
      resolveScreenshot('data:image/png;base64,captured');
      await submitPromise;
      await fixture.whenStable();
      fixture.detectChanges();

      expect(chatServiceMock.submitPrompt).toHaveBeenCalledWith(
        '',
        [{name: 'screenshot.png', mimeType: 'image/png', data: 'captured'}],
        {componentComments: [originalComment]},
      );
      expect(componentComments.comments()).toEqual([editedComment]);
    });

    it('disables clearing and removing pending comments while screenshot capture is in flight', async () => {
      let resolveScreenshot!: (value: string) => void;
      let markScreenshotStarted!: () => void;
      const screenshotStarted = new Promise<void>(resolve => {
        markScreenshotStarted = resolve;
      });
      vi.spyOn(screenshotServiceMock, 'captureScreenshot').mockImplementationOnce(() => {
        markScreenshotStarted();
        return new Promise<string>(resolve => {
          resolveScreenshot = resolve;
        });
      });
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Make primary',
      };
      componentComments.setComment(comment);
      await harness.toggleScreenshot();
      fixture.detectChanges();

      const submitPromise = harness.clickSubmit();
      await screenshotStarted;
      fixture.detectChanges();
      const clearDisabled = await harness.isClearPendingCommentsDisabled();
      const removeDisabled = await harness.isRemovePendingCommentDisabledAt(0);
      resolveScreenshot('data:image/png;base64,captured');
      await submitPromise;
      await fixture.whenStable();
      fixture.detectChanges();

      expect(clearDisabled).toBe(true);
      expect(removeDisabled).toBe(true);
      expect(chatServiceMock.submitPrompt).toHaveBeenCalledWith(
        '',
        [{name: 'screenshot.png', mimeType: 'image/png', data: 'captured'}],
        {componentComments: [comment]},
      );
      expect(componentComments.count()).toBe(0);
    });

    it('disables clearing and removing pending comments while a programmatic stream is active', async () => {
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Make primary',
      });
      chatStateMock.setProgrammaticStreamActive(true);
      fixture.detectChanges();

      expect(await harness.isClearPendingCommentsDisabled()).toBe(true);
      expect(await harness.isRemovePendingCommentDisabledAt(0)).toBe(true);
    });

    it('aborts screenshot submission and clears reading state if comments are wiped during capture', async () => {
      let resolveScreenshot!: (value: string) => void;
      let markScreenshotStarted!: () => void;
      const screenshotStarted = new Promise<void>(resolve => {
        markScreenshotStarted = resolve;
      });
      vi.spyOn(screenshotServiceMock, 'captureScreenshot').mockImplementationOnce(() => {
        markScreenshotStarted();
        return new Promise<string>(resolve => {
          resolveScreenshot = resolve;
        });
      });
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Old renderer comment',
      });
      await harness.toggleScreenshot();
      fixture.detectChanges();

      const submitPromise = harness.clickSubmit();
      await screenshotStarted;
      componentComments.clearComments();
      resolveScreenshot('data:image/png;base64,captured');
      await submitPromise;
      await fixture.whenStable();
      await harness.setPromptText('Fresh prompt');
      fixture.detectChanges();

      expect(chatServiceMock.submitPrompt).not.toHaveBeenCalled();
      expect(await harness.isSubmitDisabled()).toBe(false);
    });

    it('preserves pending comments if the panel locks during async screenshot capture', async () => {
      let resolveScreenshot!: (value: string) => void;
      let markScreenshotStarted!: () => void;
      const screenshotStarted = new Promise<void>(resolve => {
        markScreenshotStarted = resolve;
      });
      vi.spyOn(screenshotServiceMock, 'captureScreenshot').mockImplementationOnce(() => {
        markScreenshotStarted();
        return new Promise<string>(resolve => {
          resolveScreenshot = resolve;
        });
      });
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Preserve me on lock',
      };
      componentComments.setComment(comment);
      await harness.toggleScreenshot();
      fixture.detectChanges();

      const submitPromise = harness.clickSubmit();
      await screenshotStarted;
      chatStateMock.setProgrammaticStreamActive(true);
      resolveScreenshot('data:image/png;base64,captured');
      await submitPromise;
      await fixture.whenStable();
      fixture.detectChanges();

      expect(chatServiceMock.submitPrompt).not.toHaveBeenCalled();
      expect(componentComments.comments()).toEqual([comment]);
    });

    it('submits pending comments alongside a typed chat prompt and clears them afterwards', async () => {
      const comment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'title',
        componentType: 'Text',
        text: 'Use h1 variant',
      };
      componentComments.setComment(comment);
      await harness.setPromptText('Apply this update');
      fixture.detectChanges();

      await harness.clickSubmit();
      fixture.detectChanges();

      expect(chatServiceMock.submitPrompt).toHaveBeenCalledWith('Apply this update', [], {
        componentComments: [comment],
      });
      expect(componentComments.count()).toBe(0);
    });

    it('preserves pending comments without submitting when screenshot capture fails', async () => {
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'title',
        componentType: 'Text',
        text: 'Use h1 variant',
      });
      await harness.setPromptText('Apply this update');
      await harness.toggleScreenshot();
      vi.spyOn(screenshotServiceMock, 'captureScreenshot').mockRejectedValueOnce(
        new Error('Capture failed'),
      );
      fixture.detectChanges();

      await harness.clickSubmit();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(chatServiceMock.submitPrompt).not.toHaveBeenCalled();
      expect(componentComments.count()).toBe(1);
      expect(await harness.isSubmitDisabled()).toBe(false);
    });

    it('dispatches OpenPanelEvent for ComponentTree and requests component selection when clicking a pending comment', async () => {
      const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
      const selectionRequests: Array<{surfaceId: string; componentId: string}> = [];
      const subscription = componentComments.selectionRequests$.subscribe(request => {
        selectionRequests.push(request);
      });
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Highlight this button',
      });
      fixture.detectChanges();

      try {
        await harness.clickPendingCommentAt(0);
        fixture.detectChanges();
      } finally {
        subscription.unsubscribe();
      }

      expect(selectionRequests).toEqual([{surfaceId: 's1', componentId: 'book_btn'}]);
      expect(dispatchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'a2ui-open-panel',
          detail: {panelId: ComposerPanelId.ComponentTree},
        }),
      );
    });

    it('renders sent component comments in user chat bubbles', async () => {
      chatStateMock.setChatHistory([
        {
          role: MessageRole.USER,
          content: '',
          componentComments: [
            {
              surfaceId: 's1',
              componentId: 'book_btn',
              componentType: 'Button',
              text: 'Make primary',
            },
          ],
          isSnapshot: false,
          promptId: 'prompt-c1',
        },
      ]);
      fixture.detectChanges();

      expect(await harness.getBubbleComments()).toEqual([
        {label: 'Button #book_btn', text: 'Make primary'},
      ]);
    });

    it('prefixes bubble comment labels with surface IDs when a sent turn spans multiple surfaces', async () => {
      chatStateMock.setChatHistory([
        {
          role: MessageRole.USER,
          content: '',
          componentComments: [
            {
              surfaceId: 's1',
              componentId: 'book_btn',
              componentType: 'Button',
              text: 'Make primary',
            },
            {
              surfaceId: 's2',
              componentId: 'title',
              componentType: 'Text',
              text: 'Use h1',
            },
          ],
          isSnapshot: false,
          promptId: 'prompt-c2',
        },
      ]);
      fixture.detectChanges();

      expect(await harness.getBubbleComments()).toEqual([
        {label: 's1 · Button #book_btn', text: 'Make primary'},
        {label: 's2 · Text #title', text: 'Use h1'},
      ]);
    });

    it('retries failed turns with their original comments without rendering cards on the error bubble or clearing an identical live pending comment', async () => {
      const failedComment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Make primary',
      };
      componentComments.setComment(failedComment);
      chatStateMock.setChatHistory([
        {
          role: MessageRole.ERROR,
          content: 'Timeout',
          isRetryable: true,
          originalPrompt: '',
          componentComments: [failedComment],
          promptId: 'prompt-c1',
        },
      ]);
      fixture.detectChanges();

      const errorBubbleComments = await harness.getBubbleComments();
      await harness.clickRetryButtonAt(0);
      fixture.detectChanges();

      expect(errorBubbleComments).toEqual([]);
      expect(chatServiceMock.submitPrompt).toHaveBeenCalledWith('', [], {
        retryOfPromptId: 'prompt-c1',
        componentComments: [failedComment],
      });
      expect(componentComments.comments()).toEqual([failedComment]);
    });

    it('retries plain failed turns without attaching or clearing live pending comments', async () => {
      const liveComment: ComponentComment = {
        surfaceId: 's1',
        componentId: 'title',
        componentType: 'Text',
        text: 'Queued for the next turn',
      };
      componentComments.setComment(liveComment);
      chatStateMock.setChatHistory([
        {
          role: MessageRole.ERROR,
          content: 'Timeout',
          isRetryable: true,
          originalPrompt: 'Add a footer',
          promptId: 'prompt-plain-1',
        },
      ]);
      fixture.detectChanges();

      await harness.clickRetryButtonAt(0);
      fixture.detectChanges();

      expect(chatServiceMock.submitPrompt).toHaveBeenCalledWith('Add a footer', [], {
        retryOfPromptId: 'prompt-plain-1',
      });
      expect(componentComments.comments()).toEqual([liveComment]);
    });

    it('clears pending comments when sessionResetNonce increments', async () => {
      componentComments.setComment({
        surfaceId: 's1',
        componentId: 'book_btn',
        componentType: 'Button',
        text: 'Will be reset',
      });
      fixture.detectChanges();

      stateSyncMock.sessionResetNonce.update(n => n + 1);
      fixture.detectChanges();

      expect(await harness.hasPendingCommentsBar()).toBe(false);
    });
  });
});
