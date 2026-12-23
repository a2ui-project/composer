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

import {computed, inject, Injectable, signal} from '@angular/core';
import {takeUntilDestroyed, toObservable} from '@angular/core/rxjs-interop';
import type {A2uiProtocolVersion} from 'a2ui-bridge';
import {skip} from 'rxjs/operators';
import {
  existingUiVersion,
  formatUnsupportedGenerationMessage,
  selectGenerationVersion,
} from '../generation-protocol/generation-protocol-selector';
import {AppConfigProvider} from '../../settings/app-config-provider/app-config-provider';
import {
  mergeCatalogs,
  selectCatalogsForVersion,
} from '../../storage/catalog-management/catalog-domain';
import {CatalogManagement} from '../../storage/catalog-management/catalog-management';
import {PromptTurnType, UsageTrackingService} from '../../usage-tracking/usage-tracking.service';
import {formatJson, tryParseJsonArray} from '../../utils/json';
import {isImageAttachment as isA2aImageAttachment} from '../a2a/a2a-attachments';
import {ChatState, LlmLogType} from '../chat-state/chat-state';
import {
  ComponentComment,
  ComponentComments,
  formatComponentCommentsPrompt,
} from '../component-comments/component-comments';
import {
  Attachment,
  CANCEL_ERROR_NAME,
  LlmClient,
  LlmMessage,
  LlmStreamResponse,
  LlmToolCall,
  MessageRole,
  STOPPED_RESPONSE_MESSAGE,
} from '../llm-client/llm-client';
import {PipelineStatus} from '../pipeline-status/pipeline-status';
import {StateSync} from '../state-sync/state-sync';
import {ChatCleaner} from '../chat-cleaner/chat-cleaner';
import {
  getPayloadStrategy,
  parseAndHealJsonLines,
} from '../a2ui-payload-parser/a2ui-payload-parser';
import {ChatPromptFactory} from '../chat-prompt-factory/chat-prompt-factory';
import {ChatErrorFormatterService} from '../chat-error-formatter/chat-error-formatter.service';
import {cleanErrorMessage, redactApiKey} from '../chat-service/error-utils';
import {RendererSelection} from '../renderer-selection/renderer-selection';
import {RendererTool} from '../renderer-selection/renderer-tool';
import {ErrorLogger} from '../../debug/error-logger.service';
import {EnvironmentContextService} from '../../shell/startup-resolution/state/environment-context.service';
import {getCatalogId} from '../../storage/models/catalog-storage.model';
import {resolveActiveSurfaceIds} from '../../agent-chat/converters/surface-partitioner';

/** Why a response was cancelled before it finished. */
enum CancelReason {
  /** The user pressed Stop or started a new session. */
  USER = 'user',
  /**
   * The renderer changed. The response was written for the old renderer's catalog, so
   * it's no longer wanted.
   */
  RENDERER_CHANGED = 'rendererChanged',
}

/**
 * The most model requests one prompt makes. The first may switch renderers with the
 * renderer tool; the second answers with the new catalog and can't switch again, so a
 * model can't keep cycling between renderers.
 */
const MAX_MODEL_REQUESTS_PER_PROMPT = 2;

/** Shown in place of a response cancelled because the renderer changed. */
const RENDERER_CHANGED_NOTE = '*This response was stopped because the renderer changed.*';

/** Optional metadata and targeted comments attached to a submitted prompt. */
export interface SubmitPromptOptions {
  readonly promptId?: string;
  readonly promptTurnIndex?: number;
  readonly retryOfPromptId?: string;
  readonly componentComments?: readonly ComponentComment[];
}

/** A prompt in progress, from when it's submitted until its response ends. */
interface PromptRun {
  /** The prompt the user sent, trimmed. */
  readonly prompt: string;
  readonly attachments: Attachment[];
  readonly componentComments: readonly ComponentComment[];
  /**
   * `ComponentComments.resetGeneration()` at submission time so async failures
   * do not resurrect comments after a session reset, external draft injection,
   * or explicit clear.
   */
  readonly commentResetGeneration: string;
  /** Identifies the prompt in telemetry and in the conversation. */
  readonly promptId: string;
  /**
   * The value of `activeRequestId` when the prompt was submitted. Once they differ,
   * the conversation was cleared or replaced and the prompt's response is dropped.
   */
  readonly requestId: number;
  /** Cancels a renderer switch the model asked for. */
  readonly toolSignal: AbortSignal;
  /** The messages the next model request sends. */
  context: LlmMessage[];
  /** The renderer the response is being written for. */
  rendererUrl: string;
  /** The ID of the catalog the response is being written for. */
  catalogId: string;
  /** The protocol version decided for this run's prompt and payload parsing. */
  protocolVersion: A2uiProtocolVersion;
  /** Whether this run replaces the existing draft rather than patching it. */
  replacesDraft: boolean;
  /** The stream of the latest model request, once it has been sent. */
  responseStream?: LlmStreamResponse;
}

/** A model request's finished response. */
interface ModelResponse {
  /** The response's complete text. */
  text: string;
  /** The model's thinking, if it shared any. */
  thinking: string;
  /** The tools the model called instead of answering. */
  toolCalls: LlmToolCall[];
}

/**
 * Dynamic chat panel coordinator managing system prompt generation using
 * dynamic component configurations. Manages LLM completions transport
 * streams, self-healing parsers, schemas typo corrections, and gateway
 * error fallbacks.
 */
@Injectable({
  providedIn: 'root',
})
export class ChatCoordinator {
  private readonly catalogManagement = inject(CatalogManagement);
  private readonly configProvider = inject(AppConfigProvider);
  private readonly stateSync = inject(StateSync);
  private readonly chatState = inject(ChatState);
  private readonly componentComments = inject(ComponentComments);
  private readonly llmClient = inject(LlmClient);
  private readonly rendererTool = inject(RendererTool);
  private readonly rendererSelection = inject(RendererSelection);
  private readonly environmentContext = inject(EnvironmentContextService);
  private readonly errorLogger = inject(ErrorLogger);
  private readonly logger = inject(ErrorLogger).withTag('[ChatCoordinator]');
  private readonly chatCleaner = inject(ChatCleaner);
  private readonly usageTrackingService = inject(UsageTrackingService);
  private readonly promptFactory = inject(ChatPromptFactory);
  private readonly errorPresenter = inject(ChatErrorFormatterService);

  /** Reactively mapped rendering pipeline execution milestones. */
  readonly pipelineStatus = this.chatState.pipelineStatus;

  /**
   * Public programmatic lock signal protecting against typing deadlocks
   * during streams.
   */
  readonly isProgrammaticStreamActive = this.chatState.isProgrammaticStreamActive;

  /** Turn index counter for telemetry. */
  readonly currentTurnIndex = signal(0);

  private readonly conversationalMessages = computed<LlmMessage[]>(() =>
    this.getConversationalMessages(this.chatState.chatHistory()),
  );

  /**
   * A dynamic, reactive, computed signal property constructing conformed JSON
   * catalog schema specifications system instructions.
   */
  readonly systemPrompt = computed<string>(() => {
    const support = this.catalogManagement.protocolSupport();
    const decision = selectGenerationVersion({
      draft: this.stateSync.activeDraft(),
      requestText: '',
      support,
    });
    const protocolVersion =
      decision.kind === 'selected' ? decision.version : support.defaultVersion;
    const replacesDraft = decision.kind === 'selected' ? decision.replacesDraft : false;
    return this.buildSystemPromptFor(protocolVersion, replacesDraft);
  });

  private buildSystemPromptFor(
    protocolVersion: A2uiProtocolVersion,
    replacesDraft: boolean,
    rendererSelected = false,
  ): string {
    const hasImageAttachment = this.conversationalMessages().some(m =>
      m.attachments?.some(a => this.isImageAttachment(a)),
    );
    return this.promptFactory.buildSystemPrompt({
      protocolVersion,
      replacesDraft,
      rendererSelected,
      includeMultimodalGuidelines: hasImageAttachment,
    });
  }

  private readonly mergedActiveCatalog = this.catalogManagement.mergedActiveCatalog;

  private activePromptId: string | null = null;
  private activeRequestId = 0;
  private expectedToolRendererUrl: string | undefined;
  private toolAbortController?: AbortController;

  constructor() {
    // Reacts to renderer changes; see handleRendererChange.
    toObservable(this.configProvider.rendererUrl)
      // skip(1) ignores the renderer chosen at startup
      .pipe(skip(1), takeUntilDestroyed())
      .subscribe(url => {
        // The renderer tool's own switch is part of the request in flight, which
        // rebuilds the canvas for the new catalog itself.
        if (
          this.expectedToolRendererUrl !== undefined &&
          this.environmentContext.isSameRendererUrl(url, this.expectedToolRendererUrl)
        ) {
          this.expectedToolRendererUrl = undefined;
          return;
        }
        queueMicrotask(() => this.handleRendererChange());
      });
  }

  /**
   * Cancels any response still streaming, since it was written for the old renderer's
   * catalog. Then keeps an edited canvas, so it can be viewed in the new renderer, or
   * starts a new session from the new renderer's sample if the canvas is unedited.
   */
  private handleRendererChange(): void {
    this.cancelStream(CancelReason.RENDERER_CHANGED);
    // The conversation is kept only along with the canvas. It's the history of how an
    // edited canvas got its content, and the assistant needs it for follow-up prompts,
    // so it stays with an edited canvas. An unedited canvas is the old renderer's sample
    // and is replaced; nothing in the conversation changed it, and the conversation was
    // about the old renderer's catalog, so it's cleared with it.
    if (this.stateSync.hasEditedDraft()) {
      // The new renderer draws the kept canvas as is. If it has no catalog with the
      // canvas's createSurface catalogId, it can't draw the canvas and reports
      // `Catalog not found` as a render error; the canvas is left for the user to fix.
      return;
    }
    this.wipeEnvironmentCache();
  }

  private clearConversation(): void {
    // Invalidate any request still in flight. Its stream and renderer tool call were
    // cancelled by the cancel that precedes every clear.
    this.activeRequestId++;
    this.expectedToolRendererUrl = undefined;
    this.currentTurnIndex.set(0);
    this.activePromptId = null;
    this.activeStreamResponse = undefined;
    this.cancelReason = null;
    this.chatState.setChatHistory([]);
    this.componentComments.clearComments();
    this.finalizeStream(PipelineStatus.IDLE);
    this.chatState.clearRawLlmHistory();
  }

  /**
   * Resets turns logs history, overlays milestones, and locks indicators.
   */
  wipeEnvironmentCache(): void {
    this.clearConversation();
    this.stateSync.flushDraft();
  }

  /**
   * Starts a fresh user-initiated session, cancelling any active stream and
   * resetting the layout to a blank surface rather than the catalog sample template.
   */
  startNewSession(): void {
    this.cancelActiveStream();
    this.clearConversation();
    this.stateSync.resetToBlankDraft();
  }

  private finalizeStream(status: PipelineStatus = PipelineStatus.IDLE): void {
    this.chatState.setPipelineStatus(status);
    this.chatState.setProgrammaticStreamActive(false);
  }

  private isImageAttachment(attachment: Attachment): boolean {
    return isA2aImageAttachment(attachment.mimeType, attachment.name);
  }

  private isFailedOrCancelledOutcome(msg?: LlmMessage): boolean {
    if (!msg) {
      return false;
    }
    if (msg.role === MessageRole.ERROR) {
      return true;
    }
    if (msg.role === MessageRole.MODEL) {
      return (
        Boolean(msg.isCancelled) ||
        Boolean(msg.isRefusal) ||
        msg.content === STOPPED_RESPONSE_MESSAGE ||
        msg.content === RENDERER_CHANGED_NOTE ||
        Boolean(msg.parseError)
      );
    }
    return false;
  }

  /**
   * Pairs each USER prompt turn positionally with its immediately following
   * non-snapshot outcome message so that retries reusing an earlier turn's
   * `promptId` only exclude the specific attempt that failed or was cancelled,
   * without orphaning or dropping an earlier succeeded turn with the same ID.
   */
  private getConversationalMessages(history: LlmMessage[]): LlmMessage[] {
    const filtered = history.filter((m, idx) => {
      if (this.isFailedOrCancelledOutcome(m)) {
        return false;
      }
      if (m.role === MessageRole.USER && !this.chatCleaner.isUserLayoutSnapshot(m)) {
        let outcomeIdx = idx + 1;
        while (
          outcomeIdx < history.length &&
          this.chatCleaner.isUserLayoutSnapshot(history[outcomeIdx])
        ) {
          outcomeIdx++;
        }
        const outcomeMsg = history[outcomeIdx];
        if (
          this.isFailedOrCancelledOutcome(outcomeMsg) &&
          (!outcomeMsg?.promptId || !m.promptId || outcomeMsg.promptId === m.promptId)
        ) {
          return false;
        }
      }
      return true;
    });

    // Deduplicate adjacent layout snapshots left behind when an intervening failed/cancelled turn is stripped
    return filtered.filter(
      (m, idx, arr) =>
        !this.chatCleaner.isUserLayoutSnapshot(m) ||
        !this.chatCleaner.isUserLayoutSnapshot(arr[idx + 1]),
    );
  }

  /**
   * Searches backward from the end of `history` so the most recent MODEL
   * placeholder matching `promptId` is targeted even if a retry reuses an
   * earlier turn's `promptId` or a layout snapshot is appended mid-stream.
   */
  private findTargetModelMessageIndex(history: LlmMessage[], promptId?: string): number {
    if (promptId) {
      for (let i = history.length - 1; i >= 0; i--) {
        if (history[i].role === MessageRole.MODEL && history[i].promptId === promptId) {
          return i;
        }
      }
    }
    const lastIdx = history.length - 1;
    return lastIdx >= 0 &&
      history[lastIdx].role === MessageRole.MODEL &&
      (!promptId || !history[lastIdx].promptId)
      ? lastIdx
      : -1;
  }

  private updateTargetModelMessage(promptId: string | undefined, patch: Partial<LlmMessage>): void {
    this.chatState.updateChatHistory(history => {
      const updated = [...history];
      const targetIdx = this.findTargetModelMessageIndex(updated, promptId);
      if (targetIdx >= 0) {
        updated[targetIdx] = {
          ...updated[targetIdx],
          ...patch,
        };
      }
      return updated;
    });
  }

  /**
   * Constructs System instructions prepended message logs context.
   */
  getFullMessageContext(options?: {
    protocolVersion: A2uiProtocolVersion;
    replacesDraft?: boolean;
  }): LlmMessage[] {
    const systemContent = options
      ? this.buildSystemPromptFor(options.protocolVersion, options.replacesDraft ?? false)
      : this.systemPrompt();
    return [
      {
        role: MessageRole.SYSTEM,
        content: systemContent,
      },
      ...this.conversationalMessages().map(message =>
        message.llmContent !== undefined ? {...message, content: message.llmContent} : message,
      ),
    ];
  }

  private activeStreamResponse?: LlmStreamResponse;
  /** Why the active response was cancelled, or null if it wasn't. */
  private cancelReason: CancelReason | null = null;

  /**
   * Cancels the currently active streaming request, at the user's request, if there is
   * one.
   */
  cancelActiveStream(): void {
    this.cancelStream(CancelReason.USER);
  }

  /**
   * Cancels the active streaming request if there is one. Only a cancel the user asked
   * for is tracked as a chat cancel.
   */
  private cancelStream(reason: CancelReason): void {
    // A response is cancelled once, for the first reason.
    if (!this.activePromptId || this.cancelReason !== null) {
      return;
    }
    this.cancelReason = reason;
    this.toolAbortController?.abort(this.cancelError());
    if (reason === CancelReason.USER) {
      this.usageTrackingService.trackChatCancel({
        promptId: this.activePromptId,
        turnIndex: this.currentTurnIndex(),
        pipelineStatus: this.pipelineStatus(),
      });
    }
    if (this.activeStreamResponse && this.activeStreamResponse.cancel) {
      this.activeStreamResponse.cancel();
    }
  }

  private emitPromptTracking(
    prompt: string,
    attachments: Attachment[],
    options?: {promptId?: string; promptTurnIndex?: number; retryOfPromptId?: string},
  ): string {
    const isRetry = !!options?.retryOfPromptId;
    const promptTurnIndex = options?.promptTurnIndex ?? this.currentTurnIndex() + 1;
    this.currentTurnIndex.set(promptTurnIndex);

    const catalogId = this.getActiveCatalogId();

    const hasScreenshot = attachments.some(a => this.isImageAttachment(a));
    const nonScreenshotAttachments = attachments.filter(a => !this.isImageAttachment(a));

    if (isRetry) {
      return this.usageTrackingService.trackChatRetry({
        promptId: options?.promptId,
        catalogId,
        turnIndex: promptTurnIndex,
        attemptNumber: 2,
        retryOfPromptId: options?.retryOfPromptId,
      });
    } else {
      return this.usageTrackingService.trackChatPrompt({
        promptId: options?.promptId,
        catalogId,
        turnType: promptTurnIndex === 1 ? PromptTurnType.INITIAL : PromptTurnType.FOLLOWUP,
        turnIndex: promptTurnIndex,
        attemptNumber: 1,
        hasScreenshot,
        attachmentCount: nonScreenshotAttachments.length,
      });
    }
  }

  /**
   * Dispatches a fresh text instruction, triggers GenAI completions
   * in-stream, buffers packets, runs auto-repair healing and schema
   * validation blocks.
   */
  async submitPrompt(
    prompt: string,
    attachments: Attachment[] = [],
    options?: SubmitPromptOptions,
  ): Promise<void> {
    if (this.chatState.isProgrammaticStreamActive()) {
      this.logger.warn('Blocked submitPrompt: programmatic stream is active.');
      return;
    }
    const trimmed = prompt.trim();
    const comments = (options?.componentComments ?? [])
      .map(comment => ({...comment, text: comment.text.trim()}))
      .filter(comment => comment.text.length > 0);
    if (!trimmed && attachments.length === 0 && comments.length === 0) return;

    // Include the latest canvas even before the debounced editor/history sync fires.
    this.stateSync.syncActiveDraftToHistory();

    const decision = selectGenerationVersion({
      draft: this.stateSync.activeDraft(),
      requestText: trimmed,
      support: this.catalogManagement.protocolSupport(),
    });
    if (decision.kind === 'unsupported-request') {
      const refusal = formatUnsupportedGenerationMessage(decision.requested, decision.supported);
      this.chatState.updateChatHistory(h => [
        ...h,
        {
          role: MessageRole.USER,
          content: trimmed,
          attachments: attachments.length > 0 ? attachments : undefined,
          ...(comments.length > 0 ? {componentComments: comments} : {}),
          isSnapshot: false,
          promptId: options?.promptId,
        },
        {
          role: MessageRole.MODEL,
          content: refusal,
          promptId: options?.promptId,
          isRefusal: true,
        },
      ]);
      this.componentComments.restoreComments(comments);
      return;
    }

    const promptId = this.emitPromptTracking(trimmed, attachments, options);
    const run = this.beginPrompt(
      trimmed,
      attachments,
      promptId,
      decision.version,
      decision.replacesDraft,
      comments,
    );
    try {
      await this.requestResponse(run);
    } catch (err: unknown) {
      this.handlePromptError(err, run);
    } finally {
      this.endPrompt(run);
    }
  }

  /**
   * Starts a prompt: makes it the active one, locks the chat controls, and adds the
   * user's turn followed by a placeholder model turn that the response streams into.
   */
  private beginPrompt(
    prompt: string,
    attachments: Attachment[],
    promptId: string,
    protocolVersion: A2uiProtocolVersion,
    replacesDraft: boolean,
    componentComments: readonly ComponentComment[] = [],
  ): PromptRun {
    this.activePromptId = promptId;
    const requestId = ++this.activeRequestId;
    const commentResetGeneration = this.componentComments.resetGeneration();
    const rendererUrl = this.configProvider.rendererUrl();
    const catalogId = this.getActiveCatalogId();

    // Lock UI controls and transition state indicators to receiving stream
    this.chatState.setProgrammaticStreamActive(true);
    this.chatState.setPipelineStatus(PipelineStatus.RECEIVING_STREAM);

    const activeDraft = this.stateSync.activeDraft();
    const commentCatalog =
      componentComments.length > 0
        ? (this.resolveVersionCatalogs(existingUiVersion(activeDraft) ?? protocolVersion).merged ??
          this.mergedActiveCatalog() ??
          this.catalogManagement.activeCatalog())
        : null;
    const llmContent =
      componentComments.length > 0
        ? formatComponentCommentsPrompt({
            prompt,
            comments: componentComments,
            draft: activeDraft,
            catalog: commentCatalog,
          })
        : undefined;

    this.chatState.updateChatHistory(h => [
      ...h,
      {
        role: MessageRole.USER,
        content: prompt,
        ...(llmContent !== undefined ? {llmContent} : {}),
        attachments: attachments.length > 0 ? attachments : undefined,
        ...(componentComments.length > 0 ? {componentComments} : {}),
        isSnapshot: false,
        promptId,
      },
    ]);

    // Construct system-prepended context matching conversational bounds
    const context = this.getFullMessageContext({protocolVersion, replacesDraft});

    this.chatState.addRawLlmLog(LlmLogType.REQUEST, context);

    // Push initial model turn placeholder with loading pulse indicator to history
    this.chatState.updateChatHistory(h => [
      ...h,
      {
        role: MessageRole.MODEL,
        content: this.chatCleaner.appendPulse(''),
        promptId,
      },
    ]);

    this.cancelReason = null;
    const toolAbortController = new AbortController();
    this.toolAbortController = toolAbortController;
    return {
      prompt,
      attachments,
      componentComments,
      commentResetGeneration,
      promptId,
      requestId,
      toolSignal: toolAbortController.signal,
      context,
      rendererUrl,
      catalogId,
      protocolVersion,
      replacesDraft,
    };
  }

  /**
   * Requests the prompt's response and applies it to the canvas. A model that asks to
   * switch renderers instead of answering gets the switch, and is asked again with the
   * new catalog; see MAX_MODEL_REQUESTS_PER_PROMPT.
   *
   * @throws If the response is cancelled, the model asks for more than one switch, or
   *     a request or the switch fails.
   */
  private async requestResponse(run: PromptRun): Promise<void> {
    for (let request = 1; request <= MAX_MODEL_REQUESTS_PER_PROMPT; request++) {
      const isLastRequest = request === MAX_MODEL_REQUESTS_PER_PROMPT;
      const response = await this.streamModelResponse(run, isLastRequest);
      if (!response) {
        return;
      }

      if (!response.toolCalls.length) {
        await this.applyResponse(response, run);
        return;
      }

      if (isLastRequest || response.toolCalls.length !== 1) {
        throw new Error('The assistant must request one renderer change at a time.');
      }
      const nextContext = await this.switchRendererForToolCall(response.toolCalls[0], run);
      if (!nextContext) {
        return;
      }
      run.context = nextContext;
      run.rendererUrl = this.configProvider.rendererUrl();
      run.catalogId = this.getActiveCatalogId();
    }
  }

  /**
   * Sends one model request and streams its response into the prompt's model turn.
   * Every request but the last offers the model the renderer tool.
   *
   * @return The finished response, or null if the conversation was cleared first.
   * @throws If the response is cancelled, including because the renderer changed.
   */
  private async streamModelResponse(
    run: PromptRun,
    isLastRequest: boolean,
  ): Promise<ModelResponse | null> {
    // Trigger streaming GenAI completions call using client facade
    const tool = isLastRequest ? null : this.rendererTool.definition();
    const responseStream = await this.llmClient.chatStream(
      run.context,
      tool ? {tools: [tool]} : undefined,
    );
    run.responseStream = responseStream;

    // The conversation was cleared while the stream connection was establishing.
    if (run.requestId !== this.activeRequestId) {
      responseStream.cancel?.();
      return null;
    }

    // If a cancel was requested while the stream connection was establishing
    if (this.cancelReason !== null) {
      responseStream.cancel?.();
      throw this.cancelError();
    }

    this.activeStreamResponse = responseStream;
    this.throwIfRendererChanged(run.rendererUrl, run.catalogId);

    // Loop asynchronously over incoming stream packets to compile text
    const toolCalls: LlmToolCall[] = [];
    let accumulatedRawText = '';
    let accumulatedThinking = '';
    for await (const chunk of responseStream.contentStream) {
      if (run.requestId !== this.activeRequestId) {
        return null;
      }
      this.throwIfRendererChanged(run.rendererUrl, run.catalogId);
      if (chunk.toolCalls) {
        toolCalls.push(...chunk.toolCalls);
      }
      accumulatedRawText += chunk.content;
      if (chunk.thinking) {
        accumulatedThinking += chunk.thinking;
      }

      // Update history bubble in real-time with trailing pulse indicator
      this.updateTargetModelMessage(run.promptId, {
        role: MessageRole.MODEL,
        content: this.chatCleaner.appendPulse(accumulatedRawText),
        thinking: accumulatedThinking,
        promptId: run.promptId,
      });
    }

    // Stream exhausted, resolve final complete text
    const text = await responseStream.complete;
    if (run.requestId !== this.activeRequestId) {
      return null;
    }
    this.throwIfRendererChanged(run.rendererUrl, run.catalogId);
    return {text, thinking: accumulatedThinking, toolCalls};
  }

  /**
   * Shows a finished response in the prompt's model turn, without the loading
   * indicator, and applies it to the canvas.
   */
  private async applyResponse(response: ModelResponse, run: PromptRun): Promise<void> {
    // Log the raw LLM response telemetry
    this.chatState.addRawLlmLog(LlmLogType.RESPONSE, response.text);
    this.updateTargetModelMessage(run.promptId, {
      role: MessageRole.MODEL,
      content: response.text,
      thinking: response.thinking,
      promptId: run.promptId,
    });

    this.chatState.setPipelineStatus(PipelineStatus.RECEIVED_RAW);
    await this.processRawLlmPayload(response.text, run.promptId, {
      protocolVersion: run.protocolVersion,
      replacesDraft: run.replacesDraft,
      componentComments: run.componentComments,
      commentResetGeneration: run.commentResetGeneration,
    });
  }

  /**
   * Ends a prompt whose response failed. A cancelled response is replaced with a note
   * saying why it stopped; any other failure is shown as an error. A prompt whose
   * conversation was cleared is no longer shown, so it's left alone.
   */
  private handlePromptError(err: unknown, run: PromptRun): void {
    if (run.requestId !== this.activeRequestId) {
      return;
    }
    // If it was cancelled, don't show an error. Just leave what was generated or remove the bubble.
    // But we probably want to just reset the UI lock.
    if (err && typeof err === 'object' && 'name' in err && err.name === CANCEL_ERROR_NAME) {
      this.finalizeStream(PipelineStatus.IDLE);
      // Replace trailing pulse or partial JSON with stopped message, and force non-snapshot
      this.updateTargetModelMessage(run.promptId, {
        content:
          this.cancelReason === CancelReason.RENDERER_CHANGED
            ? RENDERER_CHANGED_NOTE
            : STOPPED_RESPONSE_MESSAGE,
        isCancelled: true,
        promptId: run.promptId,
      });
      this.componentComments.restoreComments(run.componentComments, run.commentResetGeneration);
    } else {
      this.handleConnectivityError(
        err,
        run.prompt,
        run.attachments,
        run.promptId,
        run.componentComments,
        run.commentResetGeneration,
      );
    }
  }

  /**
   * Lets go of the prompt's renderer-switch controller and stream, unless a newer
   * request has already replaced them.
   */
  private endPrompt(run: PromptRun): void {
    if (this.activeRequestId === run.requestId) {
      this.toolAbortController = undefined;
    }
    if (
      this.activeRequestId === run.requestId &&
      this.activeStreamResponse === run.responseStream
    ) {
      this.activeStreamResponse = undefined;
    }
  }

  /**
   * Switches to the renderer the model asked for with the renderer tool, instead of
   * answering, and returns the request to send next: the same conversation, told to
   * use the newly selected catalog. The switch is the request's own, so it isn't
   * handled as a renderer change (see the constructor); the next response rebuilds the
   * canvas for the new catalog.
   *
   * The canvas changes as it does when the user picks another renderer, except that the
   * conversation is kept. An edited canvas stays, so a next request that fails or is
   * stopped doesn't lose it, and the next request rebuilds it for the new catalog. An
   * unedited canvas is the previous renderer's sample: it's replaced with the new
   * renderer's sample, and the next request is sent without it.
   *
   * @return The next request's messages, or null if the conversation was cleared
   *     during the switch.
   * @throws If the call is invalid, the switch fails, or the response is cancelled.
   */
  private async switchRendererForToolCall(
    call: LlmToolCall,
    run: PromptRun,
  ): Promise<LlmMessage[] | null> {
    if (this.cancelReason !== null) {
      throw this.cancelError();
    }
    const renderer = this.rendererTool.rendererFor(call);
    const hadEditedDraft = this.stateSync.hasEditedDraft();
    const changedRenderer = !this.environmentContext.isSameRendererUrl(
      renderer.rendererUrl,
      run.rendererUrl,
    );
    const replacesSample = changedRenderer && !hadEditedDraft;
    this.expectedToolRendererUrl = changedRenderer ? renderer.rendererUrl : undefined;
    let strippedCommentContent: ReadonlyMap<string, string> = new Map();
    try {
      await this.rendererSelection.selectRenderer(renderer.id, run.toolSignal);
    } finally {
      // The constructor's subscriber clears the expected URL once it sees the preview
      // switch to it. It runs on Angular's next change detection, which can come after
      // this, for example when the switch is cancelled right after Settings commits it.
      // So the URL is cleared here only if the preview never switched to it.
      if (run.requestId === this.activeRequestId) {
        const switchedToTarget = this.environmentContext.isSameRendererUrl(
          this.configProvider.rendererUrl(),
          renderer.rendererUrl,
        );
        if (switchedToTarget) {
          if (replacesSample) {
            this.componentComments.clearComments();
            strippedCommentContent = this.stripCommentContextFromHistory();
          }
        } else {
          this.expectedToolRendererUrl = undefined;
        }
      }
    }
    if (run.requestId !== this.activeRequestId) {
      return null;
    }
    if (this.cancelReason !== null) {
      throw this.cancelError();
    }
    if (replacesSample) {
      this.stateSync.flushDraft();
    }
    const decision = selectGenerationVersion({
      draft: this.stateSync.activeDraft(),
      requestText: run.prompt,
      support: this.catalogManagement.protocolSupport(),
    });
    if (decision.kind === 'unsupported-request') {
      this.updateTargetModelMessage(run.promptId, {
        role: MessageRole.MODEL,
        content: formatUnsupportedGenerationMessage(decision.requested, decision.supported),
        thinking: '',
        promptId: run.promptId,
        isRefusal: true,
      });
      this.componentComments.restoreComments(run.componentComments, run.commentResetGeneration);
      this.finalizeStream(PipelineStatus.IDLE);
      return null;
    }
    run.protocolVersion = decision.version;
    run.replacesDraft = decision.replacesDraft;
    const dropLayoutSnapshots = replacesSample;

    // Clear what the first request streamed before it asked to switch, so a next request
    // that fails doesn't leave it showing.
    this.updateTargetModelMessage(run.promptId, {
      role: MessageRole.MODEL,
      content: this.chatCleaner.appendPulse(''),
      thinking: '',
      promptId: run.promptId,
    });
    // Retain the user's intent and attachments. Earlier layouts remain reference
    // material, unless they show the previous renderer's sample, while only the newly
    // selected catalog is allowed.
    const nextContext: LlmMessage[] = [
      {
        role: MessageRole.SYSTEM,
        content: this.buildSystemPromptFor(run.protocolVersion, run.replacesDraft, true),
      },
      ...run.context
        .filter(
          message =>
            message.role !== MessageRole.SYSTEM &&
            (!dropLayoutSnapshots || !this.chatCleaner.isUserLayoutSnapshot(message)),
        )
        .map(message => {
          if (message.role === MessageRole.USER && message.llmContent !== undefined) {
            const strippedContent = strippedCommentContent.get(message.llmContent);
            if (strippedContent !== undefined) {
              return {...message, content: strippedContent, llmContent: strippedContent};
            }
          }
          return message;
        }),
    ];
    this.chatState.addRawLlmLog(LlmLogType.REQUEST, nextContext);
    return nextContext;
  }

  /**
   * Rebuilds `llmContent` on commented user turns without serialized component JSON
   * when a renderer switch replaces an unedited sample, preventing old-catalog JSON
   * from leaking into the follow-up request or subsequent turns while keeping visible
   * chat history intact.
   */
  private stripCommentContextFromHistory(): ReadonlyMap<string, string> {
    const strippedByPreviousContent = new Map<string, string>();
    const hasCommentedTurn = this.chatState
      .chatHistory()
      .some(
        message =>
          message.role === MessageRole.USER &&
          Boolean(message.componentComments?.length) &&
          message.llmContent !== undefined,
      );
    if (!hasCommentedTurn) {
      return strippedByPreviousContent;
    }
    this.chatState.updateChatHistory(history => {
      let changed = false;
      const updated = history.map(message => {
        if (
          message.role !== MessageRole.USER ||
          !message.componentComments?.length ||
          message.llmContent === undefined
        ) {
          return message;
        }
        const strippedLlmContent = formatComponentCommentsPrompt({
          prompt: message.content,
          comments: message.componentComments,
          draft: '',
          catalog: null,
        });
        if (strippedLlmContent === message.llmContent) {
          return message;
        }
        changed = true;
        strippedByPreviousContent.set(message.llmContent, strippedLlmContent);
        return {...message, llmContent: strippedLlmContent};
      });
      return changed ? updated : history;
    });
    return strippedByPreviousContent;
  }

  private cancelError(): Error {
    const error = new Error('Cancelled');
    error.name = CANCEL_ERROR_NAME;
    return error;
  }

  /**
   * Post-processes, extracts, syntax heals, and validates raw JSON lines.
   */
  private async processRawLlmPayload(
    rawText: string,
    promptId: string | undefined,
    options: {
      protocolVersion: A2uiProtocolVersion;
      replacesDraft?: boolean;
      componentComments?: readonly ComponentComment[];
      commentResetGeneration?: string;
    },
  ): Promise<void> {
    if (promptId && this.activePromptId !== promptId) return;
    const {protocolVersion} = options;
    const strategy = getPayloadStrategy(protocolVersion);

    // Stage 1: Parse and Syntax Healing
    let parsedBlocks: unknown[] = [];
    let componentCount = 0;
    try {
      if (this.chatCleaner.extractCodeFences(rawText).hasFences) {
        this.chatState.setPipelineStatus(PipelineStatus.HEALING);
      }
      const cleanedText = this.chatCleaner.cleanPayload(rawText);
      const parseResult = parseAndHealJsonLines(cleanedText, strategy);

      if (parseResult.success && parseResult.isConversational) {
        this.finalizeStream(PipelineStatus.IDLE);
        return;
      }

      if (!parseResult.success) {
        const errorPrefix = promptId ? `[prompt:${promptId}] ` : '';
        this.errorLogger.error({
          sourceTag: '[ChatParser]',
          message: `${errorPrefix}${parseResult.error}`,
          line: parseResult.line,
          column: parseResult.column,
          snippet: parseResult.snippet,
        });

        this.updateTargetModelMessage(promptId, {parseError: parseResult});
        this.componentComments.restoreComments(
          options.componentComments ?? [],
          options.commentResetGeneration,
        );
        this.finalizeStream(PipelineStatus.IDLE);
        return;
      }

      parsedBlocks = parseResult.blocks;
      componentCount = parseResult.count;
    } catch (err: unknown) {
      this.finalizeStream(PipelineStatus.FAILED);
      throw err;
    }

    // Stage 2: Schema Validation & Healing
    this.chatState.setPipelineStatus(PipelineStatus.VALIDATING);
    try {
      // Step A: Catalog Component Schema Check & Name Typos / catalogId Healing
      const {catalogs: versionCatalogs, merged: versionMergedCatalog} =
        this.resolveVersionCatalogs(protocolVersion);
      const wasHealed = strategy.runCatalogComponentSchemaCheck(
        parsedBlocks,
        versionMergedCatalog ?? undefined,
        undefined,
        [...versionCatalogs],
      );
      if (wasHealed) {
        this.chatState.setPipelineStatus(PipelineStatus.HEALING);
      }

      // Step B: Outgoing message envelope validation
      const validationErrors: string[] = [];
      const isValidEnvelope = strategy.validateOutgoingBlocks(
        parsedBlocks,
        validationErrors,
        this.logger,
      );

      if (!isValidEnvelope) {
        throw new Error(
          `Outgoing message envelope validation failed:\n${validationErrors.join('\n')}`,
        );
      }

      // Validate surface references before replacing the editor. A delta must
      // retain the creation and component messages needed to replay the draft.
      parsedBlocks = this.resolveLayoutUpdate(parsedBlocks, options?.replacesDraft ?? false);
      this.chatState.setPipelineStatus(PipelineStatus.READY);

      // Serialize compact JSON for LLM chat history context while keeping
      // formatted JSON for the Monaco editor draft.
      const compactLayoutText = JSON.stringify(parsedBlocks);
      const finalLayoutText = formatJson(parsedBlocks);

      // Update latest MODEL turn message in history to compact JSON string
      this.updateTargetModelMessage(promptId, {
        content: compactLayoutText,
        isSnapshot: true,
        componentCount,
      });

      // Commit layout synchronously to editor viewport before releasing
      // lockout
      this.stateSync.commitLayoutFromLlm(finalLayoutText);

      // Release panel textareas lockout synchronously to avoid race
      // condition escapes
      this.chatState.setProgrammaticStreamActive(false);
    } catch (err: unknown) {
      this.finalizeStream(PipelineStatus.FAILED);
      throw err;
    }
  }

  private getActiveCatalogId(): string {
    const catalog = this.catalogManagement.activeCatalog();
    return (catalog && getCatalogId(catalog)) || '';
  }

  private resolveVersionCatalogs(protocolVersion: A2uiProtocolVersion) {
    const {primary, catalogs} = selectCatalogsForVersion(
      this.catalogManagement.protocolSupport(),
      protocolVersion,
      this.catalogManagement.activeCatalog(),
      this.catalogManagement.activeCatalogs(),
    );
    return {
      catalogs,
      merged: mergeCatalogs(primary, catalogs),
    };
  }

  /**
   * Cancels the response once the renderer, or its catalog, is no longer the one it's
   * being written for, so it's never applied to the new one. handleRendererChange
   * cancels it too, but only once the renderer URL change has been observed, and the
   * response can arrive before then.
   */
  private throwIfRendererChanged(rendererUrlAtSubmit: string, catalogIdAtSubmit: string): void {
    if (
      this.configProvider.rendererUrl() === rendererUrlAtSubmit &&
      this.getActiveCatalogId() === catalogIdAtSubmit
    ) {
      return;
    }
    this.cancelStream(CancelReason.RENDERER_CHANGED);
    throw this.cancelError();
  }

  /**
   * Turns a model response into the complete message list for the editor.
   *
   * The model can answer an edit in two ways:
   * - A full replacement: the response starts a surface with `createSurface`.
   *   It replaces the draft, so it is returned unchanged.
   * - An incremental edit: the response only sends `updateComponents`,
   *   `updateDataModel`, or `deleteSurface` for surfaces the draft already has.
   *   Written to the editor on its own, it would erase the draft, because the
   *   editor replays the whole message list to render the preview. So the
   *   edit is appended to the current draft instead.
   *
   * Before appending, every surface an update targets is checked against the
   * surfaces the draft and the response create (minus the ones they delete).
   * If the model invents a surface ID, for example by copying one from the
   * prompt's examples, this throws. The caller reports it like any other
   * validation failure, and the draft in the editor is left unchanged.
   */
  private resolveLayoutUpdate(updates: unknown[], forceReplace = false): unknown[] {
    // Reads `item[command].surfaceId` when `item` is that kind of A2UI message.
    const surfaceId = (item: unknown, command: string): string | undefined => {
      if (!item || typeof item !== 'object' || !(command in item)) {
        return undefined;
      }
      const payload: unknown = Reflect.get(item, command);
      return payload &&
        typeof payload === 'object' &&
        'surfaceId' in payload &&
        typeof payload.surfaceId === 'string'
        ? payload.surfaceId
        : undefined;
    };

    // A response that creates a surface (or replaces a draft across protocol versions)
    // is a full replacement; otherwise it builds on the current draft, when the draft parses.
    const replacesDraft =
      forceReplace || updates.some(item => surfaceId(item, 'createSurface') !== undefined);
    const current = tryParseJsonArray(this.stateSync.activeDraft());
    const base = !replacesDraft && current.success ? current.data : [];

    // Surfaces that exist once the base draft has been replayed.
    const activeSurfaces = resolveActiveSurfaceIds(base, {requireCreateSurface: true});

    // Replay the response in order, so an update may target a surface created
    // earlier in the same response but not one deleted before it.
    for (const item of updates) {
      const created = surfaceId(item, 'createSurface');
      if (created !== undefined) {
        activeSurfaces.add(created);
      }
      for (const command of ['updateComponents', 'updateDataModel', 'deleteSurface']) {
        const id = surfaceId(item, command);
        if (id === undefined) {
          continue;
        }
        if (!activeSurfaces.has(id)) {
          throw new Error(
            `Surface validation failed: cannot apply ${command}: surface "${id}" does not exist in the current draft. The draft was preserved.`,
          );
        }
        if (command === 'deleteSurface') {
          activeSurfaces.delete(id);
        }
      }

      const crfId = surfaceId(item, 'callRendererFunction');
      if (crfId !== undefined && !activeSurfaces.has(crfId)) {
        throw new Error(
          `Surface validation failed: cannot apply callRendererFunction: surface "${crfId}" does not exist in the current draft. The draft was preserved.`,
        );
      }
    }
    return [...base, ...updates];
  }

  private handleConnectivityError(
    err: unknown,
    originalPrompt?: string,
    attachments: Attachment[] = [],
    promptId?: string,
    componentComments: readonly ComponentComment[] = [],
    commentResetGeneration?: string,
  ): void {
    const rawError = err instanceof Error ? err.message : String(err);
    const lowerMsg = rawError.toLowerCase();
    const cleanMsg = cleanErrorMessage(rawError);

    if (this.errorPresenter.isConnectivityError(lowerMsg)) {
      this.finalizeStream(PipelineStatus.IDLE);
    } else {
      this.finalizeStream(PipelineStatus.FAILED);
    }

    const validComments =
      commentResetGeneration === undefined ||
      this.componentComments.resetGeneration() === commentResetGeneration
        ? componentComments
        : [];
    const hasRetryPayload = Boolean(
      originalPrompt || attachments.length > 0 || validComments.length > 0,
    );
    const parsed = this.errorPresenter.parseError(lowerMsg, cleanMsg, hasRetryPayload);
    const isRetryable = parsed.isRetryable && hasRetryPayload;

    let exceptionDetails = '';
    if (err instanceof Error) {
      exceptionDetails = 'Exception: ' + err.message + '\nStack: ' + (err.stack || 'None');
    } else {
      exceptionDetails = 'Unknown Exception: ' + JSON.stringify(err);
    }

    let combinedDetails = '';
    if (parsed.errorDetails) {
      combinedDetails += parsed.errorDetails + '\n\n';
    }
    combinedDetails += exceptionDetails;

    // Apply API key redaction
    const redactedErrorMessage = redactApiKey(parsed.errorMessage);
    const redactedErrorDetails = parsed.showDetails ? redactApiKey(combinedDetails) : undefined;
    const redactedErrorTip = parsed.showDetails ? redactApiKey(parsed.errorTip) : undefined;

    this.logger.error('Gemini chat execution failed:', err);

    this.chatState.updateChatHistory(history => {
      const updated = [...history];
      const targetIdx = this.findTargetModelMessageIndex(updated, promptId);
      const errorBubble = {
        role: MessageRole.ERROR,
        content: redactedErrorMessage,
        errorTitle: parsed.errorTitle,
        errorMessage: redactedErrorMessage,
        errorDetails: redactedErrorDetails,
        errorTip: redactedErrorTip,
        promptId,
        ...(isRetryable
          ? {
              isRetryable: true,
              originalPrompt,
              attachments,
              ...(validComments.length > 0 ? {componentComments: validComments} : {}),
            }
          : {}),
      };
      if (targetIdx >= 0) {
        updated[targetIdx] = errorBubble;
        return updated;
      }
      updated.push(errorBubble);
      return updated;
    });
    // Retryable errors keep comments on the error bubble for the Retry button.
    if (!isRetryable) {
      this.componentComments.restoreComments(validComments, commentResetGeneration);
    }
  }
}
