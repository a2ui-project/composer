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

import {Injectable, effect, inject, signal, Signal, OnDestroy, untracked} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {ReplaySubject, Subject, Observable} from 'rxjs';
import {filter} from 'rxjs/operators';
import {StartupResolution} from '../startup-resolution/startup-resolution';
import {EnvironmentContextService} from '../startup-resolution/state/environment-context.service';
import {AppConfigProvider} from '../../settings/app-config-provider/app-config-provider';
import {
  CrossFrameValidator,
  type CatalogHandshakeErrorPayload,
} from '../cross-frame-validator/cross-frame-validator';
import {
  PreviewBridgeMessageType,
  McpRequestPayload,
  SendToServerPayload,
  ThemePreference,
} from 'a2ui-bridge';
import type {
  V10CallAgentFunctionPayload,
  V10RendererFunctionResponsePayload,
} from '../cross-frame-validator/v1-0-wire-validator';
import {hasPrototypePollution} from '../cross-frame-validator/wire-version-validator';
import {ErrorLogger, ErrorLogLevel} from '../../debug/error-logger.service';
import {McpClientManagerService} from '../../mcp/mcp-client-manager.service';

/**
 * Schema representing a structured postMessage payload used to communicate
 * event data and lifecycle checks between the host and preview frame.
 */
export declare interface MessageEnvelope {
  /** Discriminator action type identifying the specific message intent */
  type: string;
  /** Optional payload attached to the message transaction */
  payload?: unknown;
  /** Optional render dispatch correlation ID echoed by PreviewBridge */
  renderId?: string;
  /** Capability flag announced on RENDERER_READY when PreviewBridge echoes renderId */
  supportsRenderId?: boolean;
  /** Capability flag announced on RENDERER_READY when PreviewBridge accepts HIGHLIGHT_COMPONENT */
  supportsHighlight?: boolean;
  /** Fully resolved origin URI string of the dispatching sender */
  origin: string;
  /** Epoch millisecond timestamp recording when the message was received */
  timestamp: number;
  /** Window source that dispatched this message */
  sourceWindow?: Window | null;
}

/**
 * Envelope for incoming SEND_TO_SERVER messages preserving the originating window source.
 */
export declare interface SendToServerEnvelope<T = SendToServerPayload> {
  payload: T;
  sourceWindow: Window | null;
  origin: string;
  timestamp: number;
}

export type {CatalogHandshakeErrorPayload} from '../cross-frame-validator/cross-frame-validator';

/**
 * What registering a frame does to the default target: the frame that
 * `sendMessage` posts to when it is called without a target.
 */
export enum DefaultTarget {
  /** The newly registered frame becomes the default target. */
  REPLACE = 'replace',
  /**
   * The default target stays as it is (or becomes this frame if none is
   * registered yet), and the frame otherwise receives only messages addressed
   * to it. `unregisterIframe` can also fall back to it if the default frame is
   * unregistered first.
   */
  KEEP = 'keep',
}

/** Maximum number of envelopes retained in the message history buffer. */
const MAX_HISTORY_BUFFER_SIZE = 100;

/**
 * Message types that are never retained in the history buffer.
 *
 * `SURFACE_RESIZE` is emitted by every inline surface on every layout change,
 * so buffering it evicts the entire history within seconds; it still updates
 * `latestEnvelope` and broadcasts on `messageStream$`. `CONSOLE_LOG` is
 * intercepted in `messageListener` before `recordEnvelope` (routing to the
 * error logger and `messageStream$` without updating `latestEnvelope`) and is
 * listed here as well for defense in depth and to keep pre-registration
 * traffic out of `earlyMessageBuffer`.
 */
const UNBUFFERED_MESSAGE_TYPES: ReadonlySet<string> = new Set([
  PreviewBridgeMessageType.SURFACE_RESIZE,
  PreviewBridgeMessageType.CONSOLE_LOG,
]);

/**
 * Core service managing cross-frame message passing and event dispatching
 * between the primary workspace shell and rendering client frames.
 */
@Injectable({
  providedIn: 'root',
})
export class HostCommunication implements OnDestroy {
  private readonly startupResolution = inject(StartupResolution);
  private readonly environmentContext = inject(EnvironmentContextService);
  private readonly configProvider = inject(AppConfigProvider);
  private readonly errorLogger = inject(ErrorLogger);
  private readonly logger = this.errorLogger.withTag('[HostCommunication]');
  private readonly mcpManager = inject(McpClientManagerService);
  private iframeWindow: Window | null = null;
  private iframeElement: HTMLIFrameElement | null = null;
  private readonly registeredIframes = new Set<HTMLIFrameElement>();
  private readonly registeredWindows = new Set<Window>();
  /**
   * Content window of each registered iframe element, captured while the
   * element is still attached. `contentWindow` turns null once the element
   * leaves the DOM, which can happen before `unregisterIframe` runs, and the
   * window is needed then to withdraw its readiness.
   */
  private readonly iframeWindows = new Map<HTMLIFrameElement, Window>();
  /**
   * Guest windows that have completed the RENDERER_READY handshake. Readiness
   * is tracked per window because several renderer frames can be open at the
   * same time (inline chat surfaces plus the side canvas) and each one
   * announces itself independently; one frame still loading must not stall
   * or reset the others.
   */
  private readonly readyWindows = new Set<Window>();
  /**
   * Guest windows whose `RENDERER_READY` handshake advertised
   * `supportsHighlight: true`, mapped to a monotonic handshake session id.
   */
  private readonly highlightCapableWindows = new Map<Window, number>();
  private nextHighlightSessionId = 1;
  private readonly latestEnvelopeSignal = signal<MessageEnvelope | null>(null);
  private readonly isRendererReadySignal = signal<boolean>(false);
  private readonly highlightSessionSignal = signal<number | null>(null);

  /** Readonly signal tracking the most recent message envelope */
  readonly latestEnvelope: Signal<MessageEnvelope | null> = this.latestEnvelopeSignal.asReadonly();

  /**
   * Whether at least one registered frame has completed its handshake. With
   * several frames open this says nothing about any particular frame; it is
   * the coarse signal for consumers such as the raw frame's watchdog message.
   */
  readonly isRendererReady = this.isRendererReadySignal.asReadonly();

  /**
   * Monotonic session id of the primary (`DefaultTarget.REPLACE`) preview
   * frame's active `HIGHLIGHT_COMPONENT`-capable `RENDERER_READY` handshake,
   * or `null` when no explicit primary frame is ready or it did not advertise
   * `supportsHighlight`. Never falls back to `DefaultTarget.KEEP` frames.
   */
  readonly highlightSession = this.highlightSessionSignal.asReadonly();

  private readonly messageStreamSubject = new ReplaySubject<MessageEnvelope>(1);
  /** Uncoalesced hot event stream broadcasting all incoming message envelopes */
  readonly messageStream$ = this.messageStreamSubject.asObservable();
  /** Readonly signal holding the latest incoming stream message */
  readonly messageStream = toSignal(this.messageStream$, {
    initialValue: null,
  });

  private readonly sendToServerSubject = new Subject<SendToServerEnvelope>();
  /** Stream broadcasting all validated incoming SEND_TO_SERVER messages */
  readonly sendToServer$: Observable<SendToServerEnvelope> =
    this.sendToServerSubject.asObservable();

  private readonly windowUnregisteredSubject = new Subject<Window>();
  /**
   * Emits a guest window when its last registration is removed, so that work
   * waiting on that frame can stop instead of timing out. By the time a
   * subscriber runs, `isRegisteredWindow` already returns false for it. A
   * window that stays registered through another target, a target that was
   * never registered and a repeated unregistration do not emit. Clearing the
   * registry with `registerIframe(null)` emits each window it held. Past
   * emissions are not replayed to late subscribers.
   *
   * A window that is dropped because its element was registered again, or
   * because the element's remembered window was replaced in place when a new
   * document announced itself, does not emit either: the element is still
   * registered. A handshake waiting on such a window is therefore not
   * cancelled. If the new document does not announce RENDERER_READY within
   * the watchdog period, the watchdog error is reported.
   */
  readonly windowUnregistered$: Observable<Window> = this.windowUnregisteredSubject.asObservable();

  /** Stream of incoming callAgentFunction invocations */
  readonly callAgentFunction$ = this.sendToServer$.pipe(
    filter(
      (
        env,
      ): env is SendToServerEnvelope & {
        payload: {callAgentFunction: V10CallAgentFunctionPayload};
      } =>
        !!env.payload &&
        typeof env.payload === 'object' &&
        'callAgentFunction' in env.payload &&
        !!(env.payload as Record<string, unknown>)['callAgentFunction'],
    ),
  );

  /** Stream of incoming rendererFunctionResponse results */
  readonly rendererFunctionResponse$ = this.sendToServer$.pipe(
    filter(
      (
        env,
      ): env is SendToServerEnvelope & {
        payload: {rendererFunctionResponse: V10RendererFunctionResponsePayload};
      } =>
        !!env.payload &&
        typeof env.payload === 'object' &&
        'rendererFunctionResponse' in env.payload &&
        !!(env.payload as Record<string, unknown>)['rendererFunctionResponse'],
    ),
  );

  /**
   * Recent envelopes retained to seed the debug panels (raw messages, events,
   * data model) when they open.
   *
   * Capped at `MAX_HISTORY_BUFFER_SIZE`, so a high-frequency type would evict
   * everything else within seconds. Those types are listed in
   * `UNBUFFERED_MESSAGE_TYPES` and skipped here: `SURFACE_RESIZE` still updates
   * `latestEnvelope` and is broadcast on `messageStream$`, while `CONSOLE_LOG`
   * is intercepted before envelope dispatch.
   */
  private readonly messageHistoryBuffer: MessageEnvelope[] = [];
  private readonly earlyMessageBuffer: MessageEvent[] = [];
  /**
   * Messages we tried to send before the guest renderer was ready to receive
   * them. They are replayed once it announces itself with RENDERER_READY.
   *
   * Each entry also records which frame the message was meant for, because
   * several renderer iframes can be open at once (for example an inline
   * surface in the chat plus the side canvas), and a replayed message must
   * still reach the frame it was originally addressed to.
   *
   * The frame is stored next to the message instead of as a property on it:
   * `sendMessage` hands the message object straight to `postMessage`, and the
   * browser cannot copy a DOM element across frames, so an iframe reference
   * inside the message would make the send throw.
   */
  private readonly outboundMessageBuffer: Array<{
    message: {type: PreviewBridgeMessageType; payload?: unknown; renderId?: string};
    target?: HTMLIFrameElement | Window | null;
  }> = [];

  /**
   * Returns a snapshot copy of the recent message history buffer. Non-destructive: several debug panels hydrate from this same buffer during construction. Use `clearHistoryBuffer()` for a genuine reset.
   * @return Array of stored message envelopes
   */
  getEnvelopeHistory(): readonly MessageEnvelope[] {
    return [...this.messageHistoryBuffer];
  }

  /**
   * Clears the historical message buffer and resets the tracked catalog state.
   */
  clearHistoryBuffer(): void {
    this.messageHistoryBuffer.length = 0;
  }

  private handleConsoleLog(payload: unknown): void {
    const payloadObj = payload as {level?: string; message?: string; stack?: string} | undefined;
    const levelStr = payloadObj?.level || 'log';
    const msg = payloadObj?.message || '';
    const stackStr = payloadObj?.stack;
    let level: ErrorLogLevel = 'log';
    if (levelStr === 'error') level = 'error';
    else if (levelStr === 'warn') level = 'warn';
    else if (levelStr === 'info') level = 'info';

    this.errorLogger.log({
      level,
      message: msg,
      sourceTag: '[Preview]',
      ...(stackStr !== undefined ? {stack: stackStr} : {}),
    });
  }

  /**
   * Triggers a message stream envelope update. Primarily exposed for testing specifications
   * to safely simulate incoming guest frame postMessages without unsafe casting bypasses.
   */
  private triggerMessageStreamForTesting(envelope: MessageEnvelope): void {
    if (envelope.type === PreviewBridgeMessageType.CONSOLE_LOG) {
      this.handleConsoleLog(envelope.payload);
    }
    this.messageStreamSubject.next(envelope);
  }

  /** Test-only hooks to simulate incoming stream messages */
  readonly TEST_ONLY = {
    triggerMessageStreamForTesting: (envelope: MessageEnvelope) =>
      this.triggerMessageStreamForTesting(envelope),
  };

  private hasRegisteredTarget(): boolean {
    return (
      this.iframeElement !== null ||
      this.iframeWindow !== null ||
      this.registeredIframes.size > 0 ||
      this.registeredWindows.size > 0
    );
  }

  private isAllowedExpectedOrigin(origin: string): boolean {
    const expectedUrl = this.startupResolution.getResolvedRendererUrl();
    if (!expectedUrl) {
      return false;
    }
    try {
      const expectedOrigin = this.environmentContext.resolveRendererUrl(expectedUrl).origin;
      return origin === expectedOrigin;
    } catch {
      return false;
    }
  }

  private dropIfPrototypePolluted(type: string, payload: unknown): boolean {
    if (payload && typeof payload === 'object' && hasPrototypePollution(payload)) {
      this.logger.warn(`Dropped prototype-polluted ${type} envelope`);
      return true;
    }
    return false;
  }

  private readonly messageListener = (event: MessageEvent) => {
    if (!this.hasRegisteredTarget()) {
      const isBridgeMessage =
        event.data &&
        typeof event.data === 'object' &&
        Object.values(PreviewBridgeMessageType).includes(event.data.type);

      if (event.data?.type === PreviewBridgeMessageType.CONSOLE_LOG) {
        if (!this.isAllowedExpectedOrigin(event.origin)) {
          return;
        }

        const envelope: MessageEnvelope = {
          type: event.data.type,
          payload: event.data.payload,
          origin: event.origin,
          timestamp: Date.now(),
          sourceWindow: (event.source as Window) ?? null,
        };
        if (this.dropIfPrototypePolluted(envelope.type, envelope.payload)) {
          return;
        }
        this.handleConsoleLog(event.data.payload);
        this.messageStreamSubject.next(envelope);
        return;
      }

      if (!isBridgeMessage || UNBUFFERED_MESSAGE_TYPES.has(event.data.type)) {
        return;
      }
      this.earlyMessageBuffer.push(event);
      if (this.earlyMessageBuffer.length > 20) {
        this.earlyMessageBuffer.shift();
      }
      return;
    }

    const matchesSource =
      (this.iframeElement && this.iframeElement.contentWindow === event.source) ||
      (this.iframeWindow && this.iframeWindow === event.source) ||
      this.registeredWindows.has(event.source as Window) ||
      Array.from(this.registeredIframes).some(iframe => iframe.contentWindow === event.source);

    if (!matchesSource) {
      return;
    }

    if (!this.isAllowedExpectedOrigin(event.origin)) {
      return;
    }

    const data = event.data;
    if (data && typeof data === 'object' && data.type) {
      const type = data.type as string;
      let envelope: MessageEnvelope = {
        type,
        payload: data.payload,
        ...(typeof data.renderId === 'string' && data.renderId ? {renderId: data.renderId} : {}),
        ...(data.supportsRenderId === true ? {supportsRenderId: true} : {}),
        ...(data.supportsHighlight === true ? {supportsHighlight: true} : {}),
        origin: event.origin,
        timestamp: Date.now(),
        sourceWindow: (event.source as Window) ?? null,
      };
      // Allow A2UI_CATALOG through to CrossFrameValidator below so polluted/malformed
      // catalog frames synthesize a CatalogHandshakeErrorPayload instead of stalling
      // the handshake until the 5s catalog watchdog fires.
      if (
        type !== PreviewBridgeMessageType.A2UI_CATALOG &&
        this.dropIfPrototypePolluted(type, envelope.payload)
      ) {
        return;
      }
      const sourceWindow = envelope.sourceWindow ?? null;
      if (type === PreviewBridgeMessageType.RENDERER_READY && sourceWindow) {
        if (envelope.supportsHighlight) {
          this.highlightCapableWindows.set(sourceWindow, this.nextHighlightSessionId++);
        } else {
          this.highlightCapableWindows.delete(sourceWindow);
        }
        this.markWindowReady(sourceWindow);
        // Only the frame that just announced itself needs the theme. Frames
        // that are already up received it on their own handshake, and frames
        // still loading will get it on theirs.
        this.sendMessage(this.themeMessage(this.configProvider.themePreference()), sourceWindow);
        this.flushOutboundMessages();
      }
      if (type === PreviewBridgeMessageType.CONSOLE_LOG) {
        this.handleConsoleLog(data.payload);
        this.messageStreamSubject.next(envelope);
        return;
      }

      if (type === PreviewBridgeMessageType.MCP_REQUEST) {
        if (!CrossFrameValidator.validateIncomingMessage(envelope, undefined, this.logger)) {
          return;
        }
        // A frame that calls tools is evidently up, even if its RENDERER_READY
        // was missed; treat it exactly like a handshake so anything queued for
        // it does not wait for some other frame's RENDERER_READY.
        this.markWindowReady(sourceWindow);
        this.flushOutboundMessages();
        const req = data.payload as McpRequestPayload;
        const sourceTarget =
          Array.from(this.registeredIframes).find(f => f.contentWindow === event.source) ??
          (event.source as Window) ??
          null;
        void this.mcpManager
          .callTool(req.toolName, req.args ?? {})
          .then(result => {
            this.sendMessage(
              {
                type: PreviewBridgeMessageType.MCP_RESPONSE,
                payload: {requestId: req.requestId, result},
              },
              sourceTarget,
            );
          })
          .catch((err: unknown) => {
            const errorMessage = err instanceof Error ? err.message : String(err);
            this.errorLogger.log({
              level: 'error',
              message: `MCP tool execution failed for "${req.toolName}": ${errorMessage}`,
              sourceTag: '[McpBridge]',
            });
            this.sendMessage(
              {
                type: PreviewBridgeMessageType.MCP_RESPONSE,
                payload: {
                  requestId: req.requestId,
                  error: errorMessage,
                },
              },
              sourceTarget,
            );
          });
      }

      if (type === PreviewBridgeMessageType.DATA_MODEL_CHANGE) {
        const payload = data.payload as {validationErrors?: unknown} | undefined;
        if (payload?.validationErrors) {
          const validationErrors = payload.validationErrors;
          const hasErrors = Array.isArray(validationErrors)
            ? validationErrors.length > 0
            : typeof validationErrors === 'object' && validationErrors !== null
              ? Object.keys(validationErrors).length > 0
              : !!validationErrors;

          if (hasErrors) {
            let msg = '';
            if (Array.isArray(validationErrors)) {
              msg = validationErrors
                .map(e => (typeof e === 'string' ? e : JSON.stringify(e)))
                .join(', ');
            } else if (typeof validationErrors === 'object') {
              msg = JSON.stringify(validationErrors);
            } else {
              msg = String(validationErrors);
            }

            this.errorLogger.log({
              level: 'error',
              message: msg,
              sourceTag: '[Validation]',
            });
          }
        }
      }

      if (type === PreviewBridgeMessageType.A2UI_CATALOG) {
        const errors: string[] = [];
        if (!CrossFrameValidator.validateIncomingMessage(envelope, errors, this.logger)) {
          // Never hand a malformed (possibly prototype-polluted) catalog to
          // downstream consumers. Substituting an error payload lets
          // CatalogManagement fail the handshake immediately with the
          // validator's reason instead of waiting for the catalog watchdog.
          const errorPayload: CatalogHandshakeErrorPayload = {
            error: {message: errors[0] ?? 'Malformed A2UI_CATALOG payload.'},
          };
          envelope = {...envelope, payload: errorPayload};
        }
      }

      if (type === PreviewBridgeMessageType.SEND_TO_SERVER) {
        if (CrossFrameValidator.validateIncomingMessage(envelope, undefined, this.logger)) {
          this.sendToServerSubject.next({
            payload: data.payload as SendToServerPayload,
            sourceWindow: (event.source as Window) ?? null,
            origin: event.origin,
            timestamp: Date.now(),
          });
        }
      }

      this.recordEnvelope(envelope);
    }
  };

  private recordEnvelope(envelope: MessageEnvelope): void {
    if (!UNBUFFERED_MESSAGE_TYPES.has(envelope.type)) {
      this.messageHistoryBuffer.push(envelope);
      if (this.messageHistoryBuffer.length > MAX_HISTORY_BUFFER_SIZE) {
        this.messageHistoryBuffer.shift();
      }
    }

    this.latestEnvelopeSignal.set(envelope);
    this.messageStreamSubject.next(envelope);
  }

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('message', this.messageListener);
    }

    // The one owner of the theme broadcast, so every page's frames get each
    // change once, whichever components are mounted. Only a change is
    // broadcast: a frame already has the current theme, from its URL and
    // from its RENDERER_READY handshake.
    let broadcastTheme = untracked(() => this.configProvider.themePreference());
    effect(() => {
      const theme = this.configProvider.themePreference();
      if (theme === broadcastTheme) return;
      broadcastTheme = theme;
      untracked(() => this.sendTheme(theme));
    });
  }

  private flushEarlyMessages(): void {
    if (this.hasRegisteredTarget() && this.earlyMessageBuffer.length > 0) {
      const messages = [...this.earlyMessageBuffer];
      this.earlyMessageBuffer.length = 0;
      for (const msg of messages) {
        this.messageListener(msg);
      }
    }
  }

  private isIframeElement(target: HTMLIFrameElement | Window): target is HTMLIFrameElement {
    if (typeof HTMLIFrameElement !== 'undefined' && target instanceof HTMLIFrameElement) {
      return true;
    }
    try {
      return (
        'contentWindow' in target && typeof (target as unknown as Window).postMessage !== 'function'
      );
    } catch {
      return false;
    }
  }

  /**
   * Resolves the window a message for `target` is posted to. An omitted target
   * means the current default frame (`iframeElement` / `iframeWindow`): the
   * last one registered, or whichever frame `unregisterIframe` fell back to.
   */
  private resolveTargetWindow(target?: HTMLIFrameElement | Window | null): Window | null {
    if (target) {
      return this.isIframeElement(target) ? target.contentWindow : target;
    }
    return this.iframeElement ? this.iframeElement.contentWindow : this.iframeWindow;
  }

  /**
   * Returns whether `targetWindow` is currently registered as a live guest
   * frame or window target in this service.
   */
  isRegisteredWindow(targetWindow: Window): boolean {
    if (this.registeredWindows.has(targetWindow)) {
      return true;
    }
    for (const iframe of this.registeredIframes) {
      if (
        iframe.contentWindow === targetWindow ||
        this.iframeWindows.get(iframe) === targetWindow
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * Whether a message for `target` can be posted right away. A registered frame
   * has to have completed its own handshake. A target the service does not
   * know about cannot announce itself, so it falls back to the overall
   * readiness flag, which keeps the single-frame behaviour for such callers.
   */
  private isTargetReady(target?: HTMLIFrameElement | Window | null): boolean {
    // An omitted target means the default frame. Resolve it up front so a
    // registered default whose element is currently detached is handled like
    // an explicit target: the message waits for the frame instead of falling
    // through to the overall flag and being dropped for lack of a window.
    const resolvedTarget = target ?? this.iframeElement ?? this.iframeWindow;
    const targetWindow = this.resolveTargetWindow(resolvedTarget);
    if (targetWindow) {
      if (this.readyWindows.has(targetWindow)) {
        return true;
      }
      if (this.isRegisteredWindow(targetWindow)) {
        return false;
      }
    } else if (
      resolvedTarget &&
      this.isIframeElement(resolvedTarget) &&
      this.registeredIframes.has(resolvedTarget)
    ) {
      // A registered element without a window yet is simply not attached; its
      // frame will announce itself once it is, so the message waits for it.
      return false;
    }
    return this.isRendererReady();
  }

  /**
   * Records that `sourceWindow` completed its handshake. The window is also
   * remembered against its iframe element so the readiness can be withdrawn
   * later even if the element has left the DOM by then.
   */
  private markWindowReady(sourceWindow: Window | null): void {
    if (!sourceWindow) {
      // Nothing can be waited for without a window to post to. A real guest
      // frame always has one; only synthetic events lack it.
      return;
    }
    this.readyWindows.add(sourceWindow);
    for (const iframe of this.registeredIframes) {
      if (iframe.contentWindow === sourceWindow) {
        this.iframeWindows.set(iframe, sourceWindow);
      }
    }
    if (!this.hasExplicitDefaultTarget && !this.isTargetReady(undefined)) {
      this.iframeElement =
        Array.from(this.registeredIframes).find(f => f.contentWindow === sourceWindow) ?? null;
      this.iframeWindow = sourceWindow;
    }
    this.isRendererReadySignal.set(true);
    this.updateDefaultHighlightSession();
  }

  private updateDefaultHighlightSession(): void {
    const defaultWindow = this.hasExplicitDefaultTarget
      ? this.resolveTargetWindow(undefined)
      : null;
    const session =
      defaultWindow !== null ? (this.highlightCapableWindows.get(defaultWindow) ?? null) : null;
    this.highlightSessionSignal.set(session);
  }

  /**
   * Posts every queued message whose target is ready now, in the order they
   * were queued. Messages for frames that are still handshaking stay queued
   * and wait for their own RENDERER_READY.
   */
  private flushOutboundMessages(): void {
    const pending = [...this.outboundMessageBuffer];
    this.outboundMessageBuffer.length = 0;
    for (const pendingMessage of pending) {
      if (this.isTargetReady(pendingMessage.target)) {
        this.sendMessage(pendingMessage.message, pendingMessage.target);
      } else {
        this.outboundMessageBuffer.push(pendingMessage);
      }
    }
  }

  /**
   * Whether a queued message's target refers to `target`, either by the same
   * element or window reference, or by resolving to the same window.
   */
  private addressesTarget(
    queuedTarget: HTMLIFrameElement | Window | null | undefined,
    target: HTMLIFrameElement | Window,
    targetWindow: Window | null,
  ): boolean {
    if (!queuedTarget) {
      return false;
    }
    if (queuedTarget === target) {
      return true;
    }
    return targetWindow !== null && this.resolveTargetWindow(queuedTarget) === targetWindow;
  }

  private dropQueuedMessages(
    shouldDrop: (queuedTarget: HTMLIFrameElement | Window | null | undefined) => boolean,
  ): void {
    for (let i = this.outboundMessageBuffer.length - 1; i >= 0; i--) {
      if (shouldDrop(this.outboundMessageBuffer[i].target)) {
        this.outboundMessageBuffer.splice(i, 1);
      }
    }
  }

  private hasExplicitDefaultTarget = false;

  /**
   * Registers an active iframe DOM element or content window target and flushes
   * any buffered early messages. Supports multiple concurrent iframes.
   *
   * Registering a frame starts a fresh handshake for that frame only: its own
   * queued messages and previous readiness are discarded, while frames that
   * are already up keep their readiness and their queued messages.
   *
   * Services such as CatalogManagement send without a target, so their
   * requests go to the default target. A page that mounts many frames next to
   * the one that should answer those requests registers the others with
   * {@link DefaultTarget.KEEP}.
   * @param target Target iframe element, window reference, or null to unregister all
   * @param defaultTarget Whether the frame becomes the default target. Ignored
   *     when `target` is null.
   */
  registerIframe(
    target: HTMLIFrameElement | Window | null,
    defaultTarget = DefaultTarget.REPLACE,
  ): void {
    if (!target) {
      const unregisteredWindows = new Set<Window>(this.registeredWindows);
      for (const iframe of this.registeredIframes) {
        const iframeWindow = this.iframeWindows.get(iframe) ?? iframe.contentWindow;
        if (iframeWindow) {
          unregisteredWindows.add(iframeWindow);
        }
      }
      this.outboundMessageBuffer.length = 0;
      this.iframeElement = null;
      this.iframeWindow = null;
      this.hasExplicitDefaultTarget = false;
      this.registeredIframes.clear();
      this.registeredWindows.clear();
      this.iframeWindows.clear();
      this.readyWindows.clear();
      this.highlightCapableWindows.clear();
      this.earlyMessageBuffer.length = 0;
      this.isRendererReadySignal.set(false);
      this.highlightSessionSignal.set(null);
      for (const unregisteredWindow of unregisteredWindows) {
        this.windowUnregisteredSubject.next(unregisteredWindow);
      }
      return;
    }

    let windowTarget: Window | null = null;
    if (this.isIframeElement(target)) {
      const previousWindow = this.iframeWindows.get(target);
      if (previousWindow) {
        this.readyWindows.delete(previousWindow);
        this.highlightCapableWindows.delete(previousWindow);
      }
      this.registeredIframes.add(target);
      windowTarget = target.contentWindow;
      if (windowTarget) {
        this.iframeWindows.set(target, windowTarget);
      } else {
        this.iframeWindows.delete(target);
      }
    } else {
      this.registeredWindows.add(target);
      windowTarget = target;
    }

    if (windowTarget) {
      this.readyWindows.delete(windowTarget);
      this.highlightCapableWindows.delete(windowTarget);
    }
    this.dropQueuedMessages(queuedTarget =>
      this.addressesTarget(queuedTarget, target, windowTarget),
    );
    if (defaultTarget === DefaultTarget.REPLACE) {
      this.iframeElement = this.isIframeElement(target) ? target : null;
      this.iframeWindow = windowTarget;
      this.hasExplicitDefaultTarget = true;
      // Untargeted messages were meant for the previous default frame. This
      // frame is now the default, so replaying them would misroute them here;
      // drop them. Messages addressed to other frames stay queued.
      this.dropQueuedMessages(queuedTarget => !queuedTarget);
    } else if (this.iframeElement === null && this.iframeWindow === null) {
      this.iframeElement = this.isIframeElement(target) ? target : null;
      this.iframeWindow = windowTarget;
    }
    this.isRendererReadySignal.set(this.readyWindows.size > 0);
    this.updateDefaultHighlightSession();
    if (windowTarget) {
      this.flushEarlyMessages();
    }
  }

  /**
   * Unregisters a previously registered iframe element or window target.
   * Handles both HTMLIFrameElement and raw Window targets, ensuring that if
   * the active communication target is removed, the service gracefully falls
   * back to any remaining iframe or window rather than breaking the channel.
   *
   * @param target Target iframe element or window reference to unregister
   */
  unregisterIframe(target: HTMLIFrameElement | Window): void {
    if (!target) return;
    let targetWindow: Window | null = null;
    let wasDefaultTarget = false;
    let wasRegistered = false;
    if (this.isIframeElement(target)) {
      targetWindow = this.iframeWindows.get(target) ?? target.contentWindow;
      wasRegistered = targetWindow !== null && this.isRegisteredWindow(targetWindow);
      this.iframeWindows.delete(target);
      this.registeredIframes.delete(target);
      if (this.iframeElement === target) {
        wasDefaultTarget = true;
        const readyIframe = Array.from(this.registeredIframes).find(
          f => f.contentWindow !== null && this.readyWindows.has(f.contentWindow),
        );
        this.iframeElement = readyIframe ?? this.registeredIframes.values().next().value ?? null;
        this.iframeWindow = this.iframeElement
          ? this.iframeElement.contentWindow
          : (this.registeredWindows.values().next().value ?? null);
      }
    } else {
      // Target is a direct Window reference (e.g. external popout or window-only test target).
      targetWindow = target;
      wasRegistered = this.isRegisteredWindow(target);
      this.registeredWindows.delete(target);
      if (this.iframeWindow === target) {
        wasDefaultTarget = true;
        const nextWindow = this.registeredWindows.values().next().value ?? null;
        if (nextWindow) {
          this.iframeWindow = nextWindow;
        } else {
          // If no windows remain, fall back to any active iframe element in registeredIframes
          // to prevent leaving the active communication channel disconnected when mixing targets.
          this.iframeElement = this.registeredIframes.values().next().value ?? null;
          this.iframeWindow = this.iframeElement ? this.iframeElement.contentWindow : null;
        }
      }
    }
    if (targetWindow) {
      this.readyWindows.delete(targetWindow);
      this.highlightCapableWindows.delete(targetWindow);
    }
    this.dropQueuedMessages(queuedTarget =>
      this.addressesTarget(queuedTarget, target, targetWindow),
    );
    if (this.registeredIframes.size === 0 && this.registeredWindows.size === 0) {
      // Nothing is registered any more, so no readiness can be current.
      this.readyWindows.clear();
      this.highlightCapableWindows.clear();
    }
    this.isRendererReadySignal.set(this.readyWindows.size > 0);
    if (wasDefaultTarget) {
      this.hasExplicitDefaultTarget = false;
    }
    this.updateDefaultHighlightSession();
    if (wasDefaultTarget && this.isTargetReady(undefined)) {
      this.flushOutboundMessages();
    }
    // Last, so that subscribers observe the registry in its final state.
    if (targetWindow && wasRegistered && !this.isRegisteredWindow(targetWindow)) {
      this.windowUnregisteredSubject.next(targetWindow);
    }
  }

  /**
   * Validates and dispatches a structured postMessage payload to the registered guest frame.
   * @param message Structured message payload
   * @param target Optional explicit target iframe element or window reference
   * @returns `true` if posted or queued in the outbound buffer; `false` if rejected or undeliverable
   */
  sendMessage(
    message: {type: PreviewBridgeMessageType; payload?: unknown; renderId?: string},
    target?: HTMLIFrameElement | Window | null,
  ): boolean {
    if (!CrossFrameValidator.validateOutgoingMessage(message, undefined, this.logger)) {
      this.logger.error('Blocked dispatch of malformed message type...', message);
      return false;
    }

    const targetWindow = this.resolveTargetWindow(target);
    if (message.type === PreviewBridgeMessageType.HIGHLIGHT_COMPONENT) {
      // Ephemeral highlight updates are never queued, never fall back to
      // DefaultTarget.KEEP frames when untargeted, and only go to frames that
      // completed RENDERER_READY with supportsHighlight (a subset of readyWindows).
      if (
        (!target && !this.hasExplicitDefaultTarget) ||
        !targetWindow ||
        !this.highlightCapableWindows.has(targetWindow)
      ) {
        return false;
      }
    } else if (!untracked(() => this.isTargetReady(target))) {
      // Callers can run inside effects (GuestFrame's payload effect, this
      // service's theme effect). Readiness must not become a dependency of
      // those effects, or every frame's handshake would re-run them and re-send
      // their messages. Only the fallback branch of isTargetReady reads a signal
      // today; the untracked read keeps that from changing by accident.
      this.logger.info('Queueing outbound message; renderer is not yet ready.', message);
      this.outboundMessageBuffer.push({message, target});
      return true;
    }

    if (!targetWindow) return false;

    const expectedUrl = this.startupResolution.getResolvedRendererUrl();
    if (!expectedUrl) return false;

    try {
      const targetOrigin = this.environmentContext.resolveRendererUrl(expectedUrl).origin;
      targetWindow.postMessage(message, targetOrigin);
      if (message.type === PreviewBridgeMessageType.MCP_RESPONSE) {
        this.recordEnvelope({
          type: message.type,
          payload: message.payload,
          origin: targetOrigin,
          timestamp: Date.now(),
          sourceWindow: targetWindow,
        });
      }
      return true;
    } catch (err) {
      // Ignore malformed URL
      return false;
    }
  }

  private themeMessage(theme: ThemePreference): {
    type: PreviewBridgeMessageType;
    payload: {theme: ThemePreference};
  } {
    return {type: PreviewBridgeMessageType.SET_THEME, payload: {theme}};
  }

  /**
   * Posts a SET_THEME message to every registered frame that is up. Nothing is
   * ever queued: a frame that has not completed its handshake, or that is not
   * registered yet, gets the current theme in its URL and again on its own
   * RENDERER_READY, so a queued copy would only arrive as a duplicate.
   * @param theme Target theme option
   */
  private sendTheme(theme: ThemePreference): void {
    const message = this.themeMessage(theme);
    const targets: Array<HTMLIFrameElement | Window> = [
      ...this.registeredIframes,
      ...this.registeredWindows,
    ];
    const postedWindows = new Set<Window>();
    for (const target of targets) {
      const targetWindow = this.resolveTargetWindow(target);
      if (
        !targetWindow ||
        postedWindows.has(targetWindow) ||
        !this.readyWindows.has(targetWindow)
      ) {
        continue;
      }
      postedWindows.add(targetWindow);
      this.sendMessage(message, target);
    }
  }

  /**
   * Helper utility dispatching a RENDER_A2UI layout array to the preview renderer.
   * @param payload Array of layout nodes or configuration objects
   * @param target Optional explicit target iframe element or window reference
   * @param renderId Optional dispatch ID echoed by PreviewBridge on render completion
   * @returns `true` if posted or queued; `false` if rejected or undeliverable
   */
  sendRenderA2UI(
    payload: unknown[],
    target?: HTMLIFrameElement | Window | null,
    renderId?: string,
  ): boolean {
    return this.sendMessage(
      {
        type: PreviewBridgeMessageType.RENDER_A2UI,
        payload: payload,
        ...(renderId !== undefined ? {renderId} : {}),
      },
      target,
    );
  }

  /**
   * Retrieves the currently registered iframe element, if any.
   * @return HTMLIFrameElement or null
   */
  getIframeElement(): HTMLIFrameElement | null {
    return this.iframeElement;
  }

  ngOnDestroy(): void {
    this.outboundMessageBuffer.length = 0;
    this.isRendererReadySignal.set(false);
    this.highlightSessionSignal.set(null);
    this.earlyMessageBuffer.length = 0;
    this.registeredIframes.clear();
    this.registeredWindows.clear();
    this.iframeWindows.clear();
    this.readyWindows.clear();
    this.highlightCapableWindows.clear();
    this.iframeElement = null;
    this.iframeWindow = null;
    this.hasExplicitDefaultTarget = false;
    this.messageStreamSubject.complete();
    this.sendToServerSubject.complete();
    this.windowUnregisteredSubject.complete();
    if (typeof window !== 'undefined') {
      window.removeEventListener('message', this.messageListener);
    }
  }
}
