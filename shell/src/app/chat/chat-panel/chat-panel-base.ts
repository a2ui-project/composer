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

import {
  afterNextRender,
  computed,
  DestroyRef,
  Directive,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {isImageAttachment} from '../a2a/a2a-attachments';
import {FileIngestionService, AttachedFile} from '../file-ingestion/file-ingestion.service';
import {MatDialog} from '@angular/material/dialog';
import {AppConfigProvider, AuthType} from '../../settings/app-config-provider/app-config-provider';
import {HostCommunication} from '../../shell/host-communication/host-communication';
import {ScreenshotCaptureService} from '../../shell/screenshot/screenshot-capture.service';
import {CatalogManagement} from '../../storage/catalog-management/catalog-management';
import {ChatCleaner} from '../chat-cleaner/chat-cleaner';
import {
  FailureParseResult,
  parseAndHealJsonLines,
} from '../a2ui-payload-parser/a2ui-payload-parser';
import {ComposerPanelId, OpenPanelEvent} from '../../shell/composer-workspace/composer-panel-id';
import {ChatCoordinator, SubmitPromptOptions} from '../chat-coordinator/chat-coordinator';
import {ChatState} from '../chat-state/chat-state';
import {
  ComponentComment,
  ComponentCommentsService,
} from '../component-comments/component-comments.service';
import {LlmMessage, MessageRole} from '../llm-client/llm-client';
import {PipelineStatus} from '../pipeline-status/pipeline-status';
import {StateSync} from '../state-sync/state-sync';
import {SystemInstructionsDialog} from '../system-instructions-dialog/system-instructions-dialog';
import {McpClientManagerService} from '../../mcp/mcp-client-manager.service';
import {ErrorLogger} from '../../debug/error-logger.service';
import {CustomInstructionsDialog} from '../custom-instructions-dialog/custom-instructions-dialog';
import {
  ChatPromptFactory,
  CustomInstructionsState,
} from '../chat-prompt-factory/chat-prompt-factory';

/**
 * Directive responsible for automatically scrolling a container to the bottom whenever its inputs change.
 */
@Directive({
  selector: '[a2uiComposerAutoScroll]',
  standalone: true,
})
export class AutoScroll {
  autoScroll = input<string | undefined>('', {alias: 'a2uiComposerAutoScroll'});
  private readonly el = inject(ElementRef);

  constructor() {
    effect(() => {
      this.autoScroll();
      requestAnimationFrame(() => {
        this.el.nativeElement.scrollTop = this.el.nativeElement.scrollHeight;
      });
    });
  }
}

/**
 * State and actions shared by every chat panel implementation. Subclasses
 * supply only the presentation, so the plain panel and the CopilotKit panel
 * submit, retry, and attach files the same way.
 *
 * This is main's ChatPanel logic, unchanged apart from the guards in
 * `submitPrompt`. The CopilotKit panel prepares its own view of the history.
 */
@Directive()
export abstract class ChatPanelBase {
  private readonly destroyRef = inject(DestroyRef);
  private readonly elementRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly chatCoordinator = inject(ChatCoordinator);
  protected readonly chatCleaner = inject(ChatCleaner);
  protected readonly chatState = inject(ChatState);
  private readonly componentComments = inject(ComponentCommentsService);
  private readonly stateSync = inject(StateSync);
  private readonly dialog = inject(MatDialog);
  private readonly catalogManagement = inject(CatalogManagement);
  private readonly configProvider = inject(AppConfigProvider);
  private readonly hostCommunication = inject(HostCommunication);
  private readonly fileIngestionService = inject(FileIngestionService);
  private readonly screenshotCaptureService = inject(ScreenshotCaptureService);
  private readonly promptFactory = inject(ChatPromptFactory);
  private readonly logger = inject(ErrorLogger).withTag('[ChatPanel]');
  protected readonly mcpManager = inject(McpClientManagerService);

  protected readonly includeScreenshot = linkedSignal({
    source: this.stateSync.sessionResetNonce,
    computation: () => false,
  });
  protected readonly isMcpSupported = computed(() => {
    const catalogs = this.catalogManagement.activeCatalogs();
    return this.mcpManager.doesCatalogSupportMcp(
      catalogs.length > 0 ? catalogs : this.catalogManagement.activeCatalog(),
    );
  });
  protected readonly activeMcpServerCount = computed(
    () => this.mcpManager.getActiveServersWithTools().length,
  );

  protected onIncludeScreenshotChange(checked: boolean): void {
    this.includeScreenshot.set(checked);
  }

  /**
   * Reactively computed dynamic system prompt instructions spec viewport
   * text.
   */
  protected readonly systemPrompt = computed(() => {
    const hasStagedImage =
      this.includeScreenshot() ||
      this.attachedFiles().some(f => isImageAttachment(f.mimeType, f.name));
    if (hasStagedImage) {
      return this.promptFactory.buildSystemPrompt({includeMultimodalGuidelines: true});
    }
    return this.chatCoordinator.systemPrompt();
  });
  protected readonly hasCustomInstructions = this.promptFactory.hasCustomInstructions;
  protected readonly activeCustomPreset = this.promptFactory.activePreset;
  protected readonly isHandshakeComplete = computed(
    () => this.catalogManagement.activeCatalog() !== null,
  );
  protected readonly isChatDisabled = computed(() => {
    const is3P = this.configProvider.authType() === AuthType.THIRD_PARTY;
    const hasNoKey = !this.configProvider.geminiApiKey();
    return is3P && hasNoKey;
  });

  /**
   * Exposes the active streaming pipeline execution status point
   * reactively.
   */
  protected readonly pipelineStatus = this.chatState.pipelineStatus;

  /**
   * Dynamic panel lockout indicators, preventing deadlocks during stream
   * completions.
   */
  protected readonly isLocked = this.chatState.isProgrammaticStreamActive;

  protected readonly isReadingFiles = linkedSignal({
    source: this.stateSync.sessionResetNonce,
    computation: () => false,
  });

  /** Backing mutable signal capturing prompts typed by researcher. */
  protected readonly userPrompt = linkedSignal({
    source: this.stateSync.sessionResetNonce,
    computation: () => '',
  });

  /** Backing mutable signal capturing uploaded files context. */
  protected readonly attachedFiles = linkedSignal<number, AttachedFile[]>({
    source: this.stateSync.sessionResetNonce,
    computation: () => [],
  });

  /** Pending component comments queued to be sent with the next user turn. */
  protected readonly pendingComments = this.componentComments.comments;

  /** Count of pending component comments queued for the next turn. */
  protected readonly pendingCommentCount = this.componentComments.count;

  /** Whether the pending component comments list above the prompt input is expanded. */
  protected readonly isCommentsExpanded = linkedSignal({
    source: this.stateSync.sessionResetNonce,
    computation: () => true,
  });

  /**
   * Reactively computed visible logs history turns log list excluding
   * system specs.
   */
  protected readonly visibleChatHistory = computed<
    Array<LlmMessage & {isSnapshot: boolean; isStreaming?: boolean; componentCount?: number | null}>
  >(() => {
    return this.chatState
      .chatHistory()
      .filter(
        m =>
          m.role !== MessageRole.SYSTEM &&
          (!!m.content?.trim() ||
            (m.attachments && m.attachments.length > 0) ||
            (m.componentComments && m.componentComments.length > 0) ||
            !!m.thinking ||
            m.role === MessageRole.ERROR),
      )
      .map(m => {
        const isStreaming =
          m.role === MessageRole.MODEL && this.chatState.isProgrammaticStreamActive();
        if (isStreaming) {
          return {
            ...m,
            isSnapshot: false,
            isStreaming: true,
            componentCount: null,
          };
        }
        if (
          m.role === MessageRole.ERROR ||
          m.isSnapshot === false ||
          (m.role === MessageRole.USER && !this.chatCleaner.isUserLayoutSnapshot(m)) ||
          (m.isSnapshot === true && m.componentCount != null)
        ) {
          return {
            ...m,
            isSnapshot: Boolean(m.isSnapshot),
            isStreaming: false,
            componentCount: m.componentCount ?? null,
          };
        }
        const cleaned = m.content ? this.chatCleaner.cleanPayload(m.content) : '';
        const parseResult = cleaned ? parseAndHealJsonLines(cleaned) : null;
        const isSnapshot =
          Boolean(m.isSnapshot) || Boolean(parseResult?.success && !parseResult.isConversational);
        if (isSnapshot && m.content) {
          return {
            ...m,
            isSnapshot: true,
            isStreaming: false,
            componentCount: parseResult?.success ? parseResult.count : 0,
          };
        }
        return {
          ...m,
          isSnapshot: false,
          isStreaming: false,
          componentCount: null,
        };
      });
  });

  /** Reactively resolved milestones overlay text badges maps. */
  protected readonly pipelineStatusText = computed<string>(() => {
    const status = this.pipelineStatus();
    switch (status) {
      case PipelineStatus.RECEIVING_STREAM:
        return 'Receiving A2UI JSON stream...';
      case PipelineStatus.RECEIVED_RAW:
        return 'Received A2UI JSON.';
      case PipelineStatus.VALIDATING:
        return 'Validating A2UI JSON catalog schemas...';
      case PipelineStatus.HEALING:
        return 'Fixing A2UI JSON (Self-repair loop active)...';
      case PipelineStatus.READY:
        return 'Raw A2UI JSON is ready.';
      case PipelineStatus.FAILED:
        return 'A2UI JSON validation failed.';
      default:
        return '';
    }
  });

  /**
   * Delegates plain instructions text queries to GenAI pipeline.
   */
  protected async submitPrompt(options?: SubmitPromptOptions): Promise<void> {
    const textVal = this.userPrompt().trim();
    const attachments = [...this.attachedFiles()];
    const {componentComments: explicitComments, ...forwardOptions} = options ?? {};
    const hasExplicitComments = explicitComments !== undefined;
    const comments = hasExplicitComments ? [...explicitComments] : [...this.pendingComments()];
    // Pressing Enter calls this directly, so it repeats the Send button's checks.
    if (
      (!textVal && attachments.length === 0 && comments.length === 0) ||
      this.isLocked() ||
      this.isReadingFiles() ||
      this.isChatDisabled() ||
      !this.isHandshakeComplete()
    ) {
      return;
    }

    const resetNonceBefore = this.stateSync.sessionResetNonce();
    const resetGenerationBefore = this.componentComments.resetGeneration();
    let screenshotSuccess = true;
    if (this.includeScreenshot()) {
      this.isReadingFiles.set(true);
      try {
        const screenshotDataUrl = await this.screenshotCaptureService.captureScreenshot(
          this.hostCommunication.getIframeElement(),
        );
        if (this.componentComments.resetGeneration() !== resetGenerationBefore) {
          return;
        }
        if (screenshotDataUrl) {
          const commaIndex = screenshotDataUrl.indexOf(',');
          const base64Data =
            commaIndex !== -1 ? screenshotDataUrl.substring(commaIndex + 1) : screenshotDataUrl;
          attachments.push({
            name: 'screenshot.png',
            mimeType: 'image/png',
            data: base64Data,
          });
        }
      } catch (err) {
        if (this.componentComments.resetGeneration() !== resetGenerationBefore) {
          return;
        }
        this.logger.error('Failed to capture screenshot context:', err);
        screenshotSuccess = false;
      } finally {
        if (this.stateSync.sessionResetNonce() === resetNonceBefore) {
          this.isReadingFiles.set(false);
        }
      }
    }

    if (
      !screenshotSuccess ||
      this.isLocked() ||
      this.isChatDisabled() ||
      !this.isHandshakeComplete()
    ) {
      return;
    }

    // Clear prompt textarea draft, attachments, and submitted pending comments only after successful capture
    this.userPrompt.set('');
    this.attachedFiles.set([]);
    if (!hasExplicitComments && comments.length > 0) {
      for (const comment of comments) {
        if (
          this.componentComments.getComment(comment.surfaceId, comment.componentId)?.text ===
          comment.text
        ) {
          this.componentComments.removeComment(comment.surfaceId, comment.componentId);
        }
      }
    }

    const submitOptions =
      comments.length > 0
        ? {...forwardOptions, componentComments: comments}
        : options
          ? forwardOptions
          : undefined;

    // Trigger vertex async pipeline stream completions
    await this.chatCoordinator.submitPrompt(textVal, attachments, submitOptions);
  }

  /**
   * Cancels the currently active prompt stream.
   */
  protected cancelPrompt(): void {
    this.chatCoordinator.cancelActiveStream();
  }

  /**
   * Keydown listener intercepting Enter triggers (without line breaks
   * submits) and preserving Shift+Enter.
   */
  protected onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void this.submitPrompt();
    }
  }

  /**
   * Classifies dialogue turn bubbles mapping semantic CSS layout classes.
   */
  protected getBubbleClass(message: LlmMessage): string {
    if (message.role === MessageRole.USER) {
      const isLayoutSnapshot = message.isSnapshot ?? this.chatCleaner.isUserLayoutSnapshot(message);
      return isLayoutSnapshot ? 'bubble-user bubble-layout' : 'bubble-user bubble-text';
    }
    if (message.role === MessageRole.MODEL) {
      return 'bubble-model';
    }
    if (message.role === MessageRole.ERROR) {
      return 'bubble-error';
    }
    return '';
  }

  /**
   * Type-safe helper to extract the parser syntax error message from the structured payload.
   */
  getParseErrorMessage(parseError?: FailureParseResult): string {
    return parseError?.error ?? 'Invalid JSON layout structure';
  }

  viewParseErrorDetails(): void {
    window.dispatchEvent(new OpenPanelEvent(ComposerPanelId.Errors));
  }

  /**
   * Opens the system instructions modal dialog.
   */
  protected showSystemInstructions(): void {
    this.dialog.open(SystemInstructionsDialog, {
      data: this.systemPrompt(),
      maxWidth: '90vw',
    });
  }

  /**
   * Opens the custom instructions configuration modal dialog.
   */
  protected showCustomInstructions(): void {
    const dialogRef = this.dialog.open(CustomInstructionsDialog, {
      data: this.promptFactory.customInstructionsState(),
      width: '600px',
      maxWidth: '90vw',
    });

    dialogRef
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((result: CustomInstructionsState | undefined) => {
        if (result) {
          this.promptFactory.setCustomInstructionsState(result);
        }
      });
  }

  /**
   * Resets status back to IDLE, dismissing active milestone overlays.
   */
  protected dismissOverlay(): void {
    this.chatState.setPipelineStatus(PipelineStatus.IDLE);
  }

  /**
   * Re-dispatches a failed dynamic Human prompt turn, bypassing standard
   * inputs validations.
   */
  protected async retryPrompt(
    prompt: string,
    attachments: AttachedFile[] = [],
    options?: {promptId?: string; componentComments?: readonly ComponentComment[]},
  ): Promise<void> {
    this.userPrompt.set(prompt);
    this.attachedFiles.set(attachments);
    await this.submitPrompt({
      retryOfPromptId: options?.promptId,
      componentComments: options?.componentComments ?? [],
    });
  }

  protected parseMessage(text: string | undefined): Array<{text: string; isRedacted: boolean}> {
    if (!text) return [];
    const delimiter = 'redacted for your protection';
    const parts = text.split(delimiter);
    const result: Array<{text: string; isRedacted: boolean}> = [];
    for (let i = 0; i < parts.length; i++) {
      if (parts[i]) {
        result.push({text: parts[i], isRedacted: false});
      }
      if (i < parts.length - 1) {
        result.push({text: delimiter, isRedacted: true});
      }
    }
    return result;
  }

  protected async onFilesSelected(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) {
      return;
    }

    try {
      await this.ingestFiles(Array.from(input.files));
    } finally {
      input.value = '';
    }
  }

  protected async onPaste(event: ClipboardEvent): Promise<void> {
    if (this.isLocked() || this.isReadingFiles()) {
      return;
    }

    const clipboardData = event.clipboardData;
    if (!clipboardData) {
      return;
    }

    const imageFiles: File[] = [];
    if (clipboardData.items && clipboardData.items.length > 0) {
      for (let i = 0; i < clipboardData.items.length; i++) {
        const item = clipboardData.items[i];
        if (item.kind === 'file' && this.isImage(item.type)) {
          const file = item.getAsFile();
          if (file) {
            imageFiles.push(this.ensureFileName(file));
          }
        }
      }
    }

    if (imageFiles.length === 0) {
      return;
    }

    event.preventDefault();
    await this.ingestFiles(imageFiles);
  }

  private ensureFileName(file: File): File {
    if (file.name) {
      return file;
    }
    const subtype = (file.type.split('/')[1] || 'png').split('+')[0];
    return new File([file], `pasted-image.${subtype}`, {type: file.type});
  }

  private async ingestFiles(files: File[]): Promise<void> {
    if (files.length === 0) {
      return;
    }

    const resetNonceBefore = this.stateSync.sessionResetNonce();
    this.isReadingFiles.set(true);
    try {
      const newFiles: AttachedFile[] = [];

      for (const file of files) {
        if (file.size > 10 * 1024 * 1024) {
          this.logger.warn(`File ${file.name} exceeds the 10MB size limit.`);
          continue;
        }

        try {
          const attached = await this.fileIngestionService.readFileAsAttachment(file);
          if (this.stateSync.sessionResetNonce() !== resetNonceBefore) {
            return;
          }
          newFiles.push(attached);
        } catch (err) {
          if (this.stateSync.sessionResetNonce() !== resetNonceBefore) {
            return;
          }
          this.logger.error(`Failed to read file ${file.name}:`, err);
        }
      }

      this.attachedFiles.update(current => [...current, ...newFiles]);
    } finally {
      if (this.stateSync.sessionResetNonce() === resetNonceBefore) {
        this.isReadingFiles.set(false);
      }
    }
  }

  protected removeAttachment(index: number): void {
    this.attachedFiles.update(current => current.filter((_, i) => i !== index));
  }

  protected toggleCommentsExpanded(): void {
    this.isCommentsExpanded.update(expanded => !expanded);
  }

  protected removePendingComment(comment: ComponentComment): void {
    if (this.isLocked() || this.isReadingFiles()) {
      return;
    }
    const removedIndex = this.pendingComments().findIndex(
      item => item.surfaceId === comment.surfaceId && item.componentId === comment.componentId,
    );
    if (removedIndex === -1) {
      return;
    }
    this.componentComments.removeComment(comment.surfaceId, comment.componentId);
    afterNextRender(
      () => {
        this.restoreFocusAfterCommentRemoval(removedIndex);
      },
      {injector: this.injector},
    );
  }

  protected clearPendingComments(): void {
    if (this.isLocked() || this.isReadingFiles()) {
      return;
    }
    const hadComments = this.pendingCommentCount() > 0;
    this.componentComments.clearComments();
    if (!hadComments) {
      return;
    }
    afterNextRender(
      () => {
        if (this.pendingCommentCount() === 0) {
          this.focusPromptTextarea();
        }
      },
      {injector: this.injector},
    );
  }

  private restoreFocusAfterCommentRemoval(removedIndex: number): void {
    if (this.pendingCommentCount() === 0) {
      this.focusPromptTextarea();
      return;
    }
    const removeButtons = this.elementRef.nativeElement.querySelectorAll<HTMLButtonElement>(
      'a2ui-composer-pending-comments-bar .remove-comment-button',
    );
    const targetButton = removeButtons[Math.min(removedIndex, removeButtons.length - 1)];
    if (targetButton && !targetButton.disabled) {
      targetButton.focus();
    }
  }

  private focusPromptTextarea(): void {
    const promptTextarea = this.elementRef.nativeElement.querySelector<HTMLTextAreaElement>(
      '.prompt-form-field textarea',
    );
    if (promptTextarea && !promptTextarea.disabled) {
      promptTextarea.focus();
    }
  }

  protected focusCommentedComponent(comment: ComponentComment): void {
    window.dispatchEvent(new OpenPanelEvent(ComposerPanelId.ComponentTree));
    this.componentComments.requestSelectComponent(comment.surfaceId, comment.componentId);
  }

  protected isImage(mimeType: string): boolean {
    return mimeType.startsWith('image/');
  }
}
