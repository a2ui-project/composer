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
  AfterRenderRef,
  Component,
  DOCUMENT,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {NgTemplateOutlet} from '@angular/common';
import {MatButtonModule} from '@angular/material/button';
import {MatDialog, MatDialogRef} from '@angular/material/dialog';
import {MatIconModule} from '@angular/material/icon';
import {MatTooltipModule} from '@angular/material/tooltip';
import {HighlightComponentPayload, PreviewBridgeMessageType} from 'a2ui-bridge';
import {ChatState} from '../../chat/chat-state/chat-state';
import {ComponentComments} from '../../chat/component-comments/component-comments';
import {StateSync} from '../../chat/state-sync/state-sync';
import {ComposerPanelId, OpenPanelEvent} from '../../shell/composer-workspace/composer-panel-id';
import {HostCommunication} from '../../shell/host-communication/host-communication';
import {CatalogManagement} from '../../storage/catalog-management/catalog-management';
import {JsonParseResult, formatJson, tryParseJsonArray} from '../../utils/json';
import {
  ComponentCommentDialog,
  ComponentCommentDialogAction,
  ComponentCommentDialogData,
  ComponentCommentDialogResult,
} from './component-comment-dialog/component-comment-dialog';
import {
  ComponentTreeNode,
  SurfaceComponentTree,
  buildComponentTrees,
  getSurfaceComponent,
  updateSurfaceComponent,
} from './component-tree-builder';

/**
 * Identifies a selected or focused occurrence in a surface's component tree so both the specific
 * tree row (`key`) and its underlying component definition (`surfaceId`, `id`) can be tracked.
 */
export interface TreeNodeRef {
  readonly surfaceId: string;
  readonly key: string;
  readonly id: string;
}

interface VisibleNodeEntry {
  readonly surfaceId: string;
  readonly node: ComponentTreeNode;
}

/**
 * Maximum animation frames to retry focusing a selected row after a panel switch.
 * Dockview's overlay renderer clears `visibility: hidden` inside `requestAnimationFrame`,
 * so an immediate `.focus()` during `afterNextRender` is ignored while the overlay is hidden.
 */
const MAX_FOCUS_RETRY_FRAMES = 2;

function surfaceRoots(tree: SurfaceComponentTree): readonly ComponentTreeNode[] {
  return tree.root ? [tree.root, ...tree.unreachable] : tree.unreachable;
}

function findNode(
  nodes: readonly ComponentTreeNode[],
  match: (node: ComponentTreeNode) => boolean,
  collapsed?: ReadonlySet<string>,
): ComponentTreeNode | null {
  for (const node of nodes) {
    if (match(node)) return node;
    if (!collapsed?.has(node.key)) {
      const found = findNode(node.children, match, collapsed);
      if (found) return found;
    }
  }
  return null;
}

/**
 * A workspace panel showing the component tree of the current A2UI document.
 *
 * The tree is derived from the document itself (the active draft) and the
 * catalog schema; see {@link buildComponentTrees}. Hovering or focusing a tree
 * node outlines its rendered instances in the preview via `HIGHLIGHT_COMPONENT`.
 */
@Component({
  selector: 'a2ui-composer-component-tree',
  standalone: true,
  imports: [NgTemplateOutlet, MatButtonModule, MatIconModule, MatTooltipModule],
  templateUrl: './component-tree.ng.html',
  styleUrl: './component-tree.scss',
})
export class ComponentTree {
  private readonly hostCommunication = inject(HostCommunication);
  private readonly stateSync = inject(StateSync);
  private readonly catalogManagement = inject(CatalogManagement);
  private readonly destroyRef = inject(DestroyRef);
  private readonly document = inject(DOCUMENT);
  private readonly elementRef = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly dialog = inject(MatDialog);
  private readonly chatState = inject(ChatState);
  private readonly componentComments = inject(ComponentComments);
  private readonly parsedDraft = computed<JsonParseResult<unknown[]>>(() => {
    const draft = this.stateSync.activeDraft();
    return draft.trim() ? tryParseJsonArray(draft) : {success: true, data: []};
  });

  private readonly _selected = linkedSignal<
    {trees: SurfaceComponentTree[] | null; resetNonce: number},
    TreeNodeRef | null
  >({
    source: () => ({
      trees: this.parsedDraft().success ? this.trees() : null,
      resetNonce: this.stateSync.sessionResetNonce(),
    }),
    computation: ({trees, resetNonce}, previous) => {
      if (!previous || resetNonce !== previous.source.resetNonce) return null;
      const current = previous.value;
      if (!current || !trees) return current;
      const tree = trees.find(tree => tree.surfaceId === current.surfaceId);
      if (!tree) return null;
      const roots = surfaceRoots(tree);
      if (findNode(roots, node => node.key === current.key)) return current;
      const fallback = findNode(roots, node => node.id === current.id);
      return fallback ? {surfaceId: tree.surfaceId, key: fallback.key, id: fallback.id} : null;
    },
  });

  /** Reference to the currently selected tree node, re-resolved when the tree changes. */
  readonly selected = this._selected.asReadonly();

  /** The component definition for the currently selected tree node, if defined. */
  readonly selectedComponent = computed<Record<string, unknown> | null>(() => {
    const selected = this.selected();
    if (!selected) return null;
    const result = this.parsedDraft();
    if (!result.success) return null;
    return getSurfaceComponent(result.data, selected.surfaceId, selected.id);
  });

  /** Keys of collapsed nodes (nodes are expanded by default). */
  protected readonly collapsed = signal<ReadonlySet<string>>(new Set());

  /** Reference to the currently focused tree node for roving tabindex. */
  protected readonly focused = signal<TreeNodeRef | null>(null);

  /** Whether commenting actions are locked while a chat stream is in flight. */
  protected readonly isLocked = this.chatState.isProgrammaticStreamActive;

  /** Parse error message when the active draft is not valid A2UI JSON, or null. */
  readonly parseError = computed(() => {
    const result = this.parsedDraft();
    return result.success ? null : result.error.message;
  });

  protected readonly trees = computed<SurfaceComponentTree[]>(() => {
    const result = this.parsedDraft();
    if (!result.success) return [];
    const catalog =
      this.catalogManagement.mergedActiveCatalog() ?? this.catalogManagement.activeCatalog();
    return buildComponentTrees(result.data, catalog);
  });

  protected readonly rowMetaBySurface = computed<
    ReadonlyMap<string, ReadonlyMap<string, NodeRowMeta>>
  >(() => {
    const commentTextBySurface = new Map<string, Map<string, string>>();
    for (const comment of this.componentComments.comments()) {
      let surfaceComments = commentTextBySurface.get(comment.surfaceId);
      if (!surfaceComments) {
        surfaceComments = new Map<string, string>();
        commentTextBySurface.set(comment.surfaceId, surfaceComments);
      }
      surfaceComments.set(comment.componentId, comment.text);
    }

    const metaBySurface = new Map<string, ReadonlyMap<string, NodeRowMeta>>();
    for (const tree of this.trees()) {
      const surfaceComments = commentTextBySurface.get(tree.surfaceId);
      const metaByKey = new Map<string, NodeRowMeta>();
      const visit = (node: ComponentTreeNode): void => {
        const commentText = surfaceComments?.get(node.id) ?? null;
        metaByKey.set(node.key, {
          hasComment: commentText !== null,
          tooltip: formatNodeTooltip(node, commentText),
        });
        for (const child of node.children) {
          visit(child);
        }
      };
      for (const node of surfaceRoots(tree)) {
        visit(node);
      }
      metaBySurface.set(tree.surfaceId, metaByKey);
    }
    return metaBySurface;
  });

  /** Currently hovered tree row, cleared if it leaves the visible tree. */
  private readonly hovered = this.createVisibleNodeSignal();

  /** Currently focused tree row while focus is inside the tree, cleared if hidden or removed. */
  private readonly activeFocused = this.createVisibleNodeSignal();

  private readonly highlightedPayload = computed<HighlightComponentPayload | null>(() => {
    const entry = this.hovered() ?? this.activeFocused();
    if (!entry || entry.node.status !== 'ok') return null;
    const {surfaceId, node} = entry;
    if (!surfaceId.trim() || !node.id.trim()) return null;
    return {
      surfaceId,
      componentId: node.id,
      ...(node.type ? {label: `${node.type} #${node.id}`} : {}),
    };
  });

  private readonly hasHighlight = computed(
    () => this.hostCommunication.highlightSession() !== null && this.highlightedPayload() !== null,
  );

  private lastSentHighlight: {session: number; key: string} | null = null;
  private lastPointer: {readonly x: number; readonly y: number} | null = null;
  private pendingFocusRenderRef: AfterRenderRef | null = null;
  private pendingFocusFrameId: number | null = null;
  private activeCommentDialogRef: MatDialogRef<
    ComponentCommentDialog,
    ComponentCommentDialogResult
  > | null = null;

  constructor() {
    const hostElement = this.elementRef.nativeElement;
    const onMouseMove = (event: MouseEvent) => {
      this.lastPointer = {x: event.clientX, y: event.clientY};
    };
    const onMouseLeave = () => {
      this.lastPointer = null;
    };
    hostElement.addEventListener('mousemove', onMouseMove, {passive: true});
    hostElement.addEventListener('mouseleave', onMouseLeave, {passive: true});

    effect(onCleanup => {
      if (!this.hasHighlight()) return;
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          this.clearHighlight();
        }
      };
      this.document.addEventListener('keydown', onKeyDown);
      onCleanup(() => this.document.removeEventListener('keydown', onKeyDown));
    });

    effect(() => {
      const session = this.hostCommunication.highlightSession();
      if (session === null) {
        this.lastSentHighlight = null;
        return;
      }
      if (this.lastSentHighlight && this.lastSentHighlight.session !== session) {
        this.lastSentHighlight = null;
      }
      const payload = this.highlightedPayload();
      const nextKey = payload
        ? `${payload.surfaceId}\0${payload.componentId}\0${payload.label ?? ''}`
        : null;
      if (nextKey === (this.lastSentHighlight?.key ?? null)) return;
      const sent = untracked(() => this.sendHighlight(payload));
      if (sent || nextKey === null) {
        this.lastSentHighlight = nextKey ? {session, key: nextKey} : null;
      }
    });

    this.destroyRef.onDestroy(() => {
      hostElement.removeEventListener('mousemove', onMouseMove);
      hostElement.removeEventListener('mouseleave', onMouseLeave);
      if (
        this.lastSentHighlight &&
        untracked(() => this.hostCommunication.highlightSession()) ===
          this.lastSentHighlight.session
      ) {
        this.sendHighlight(null);
      }
      this.cancelPendingFocus();
      this.activeCommentDialogRef?.close();
      this.activeCommentDialogRef = null;
    });

    this.componentComments.selectionRequests$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(request => {
        this.selectComponentById(request.surfaceId, request.componentId);
      });
  }

  private createVisibleNodeSignal() {
    return linkedSignal<
      {trees: SurfaceComponentTree[]; collapsed: ReadonlySet<string>},
      VisibleNodeEntry | null
    >({
      source: () => ({trees: this.trees(), collapsed: this.collapsed()}),
      computation: ({trees, collapsed}, previous) => {
        const current = previous?.value;
        if (!current) return null;
        const tree = trees.find(t => t.surfaceId === current.surfaceId);
        if (!tree) return null;
        const node = findNode(
          surfaceRoots(tree),
          candidate => candidate.key === current.node.key,
          collapsed,
        );
        return node ? {surfaceId: current.surfaceId, node} : null;
      },
    });
  }

  private sendHighlight(payload: HighlightComponentPayload | null): boolean {
    return this.hostCommunication.sendMessage({
      type: PreviewBridgeMessageType.HIGHLIGHT_COMPONENT,
      payload:
        payload ?? ({surfaceId: null, componentId: null} satisfies HighlightComponentPayload),
    });
  }

  protected isExpanded(node: ComponentTreeNode): boolean {
    return !this.collapsed().has(node.key);
  }

  protected isSelected(surfaceId: string, node: ComponentTreeNode): boolean {
    const selected = this.selected();
    return selected?.surfaceId === surfaceId && selected.key === node.key;
  }

  protected readonly tabStopKeys = computed<ReadonlySet<string>>(() => {
    const focused = this.focused();
    const hasNode = (node: ComponentTreeNode): boolean =>
      node.key === focused?.key || (this.isExpanded(node) && node.children.some(hasNode));
    const keys = new Set<string>();
    const addStop = (surfaceId: string, roots: readonly ComponentTreeNode[]) => {
      const key =
        focused?.surfaceId === surfaceId && roots.some(hasNode) ? focused.key : roots[0]?.key;
      if (key) keys.add(`${surfaceId}\0${key}`);
    };
    for (const tree of this.trees()) {
      if (tree.root) addStop(tree.surfaceId, [tree.root]);
      addStop(tree.surfaceId, tree.unreachable);
    }
    return keys;
  });

  protected tabIndexFor(surfaceId: string, node: ComponentTreeNode): number {
    return this.tabStopKeys().has(`${surfaceId}\0${node.key}`) ? 0 : -1;
  }

  protected onHover(surfaceId: string, node: ComponentTreeNode, event: MouseEvent): void {
    if (
      this.activeFocused() !== null &&
      this.lastPointer?.x === event.clientX &&
      this.lastPointer.y === event.clientY
    ) {
      return;
    }
    this.hovered.set({surfaceId, node});
  }

  protected onHoverEnd(surfaceId: string, node: ComponentTreeNode): void {
    const current = this.hovered();
    if (current?.surfaceId === surfaceId && current.node.key === node.key) {
      this.hovered.set(null);
    }
  }

  protected onFocus(surfaceId: string, node: ComponentTreeNode): void {
    this.focused.set({surfaceId, key: node.key, id: node.id});
    this.activeFocused.set({surfaceId, node});
    this.hovered.set(null);
  }

  protected onBlur(surfaceId: string, node: ComponentTreeNode, event?: FocusEvent): void {
    const currentRow = event?.currentTarget;
    const nextFocused = event?.relatedTarget;
    if (
      currentRow instanceof HTMLElement &&
      nextFocused instanceof Node &&
      currentRow.contains(nextFocused)
    ) {
      return;
    }
    const current = this.activeFocused();
    if (current?.surfaceId === surfaceId && current.node.key === node.key) {
      this.activeFocused.set(null);
    }
  }

  /** Clears any active hover or focus preview highlight. */
  clearHighlight(): void {
    this.hovered.set(null);
    this.activeFocused.set(null);
  }

  selectNode(surfaceId: string, node: ComponentTreeNode, event?: Event): void {
    event?.preventDefault();
    this.cancelPendingFocus();
    const ref: TreeNodeRef = {surfaceId, key: node.key, id: node.id};
    this.focused.set(ref);
    this._selected.set(ref);
    window.dispatchEvent(new OpenPanelEvent(ComposerPanelId.PropertyEditor));
  }

  updateSelectedComponent(updatedComponent: Record<string, unknown>): void {
    const selected = this.selected();
    if (!selected) return;
    const result = this.parsedDraft();
    if (!result.success) return;
    const updatedMessages = updateSurfaceComponent(
      result.data,
      selected.surfaceId,
      selected.id,
      updatedComponent,
    );
    if (updatedMessages === result.data) return;
    this.stateSync.updateDraft(formatJson(updatedMessages));
  }

  protected focusNextNode(event: Event): void {
    this.moveTreeFocus(event, (rows, currentIndex) => rows[currentIndex + 1]);
  }

  protected focusPreviousNode(event: Event): void {
    this.moveTreeFocus(event, (rows, currentIndex) => rows[currentIndex - 1]);
  }

  protected focusFirstNode(event: Event): void {
    this.moveTreeFocus(event, rows => rows[0]);
  }

  protected focusLastNode(event: Event): void {
    this.moveTreeFocus(event, rows => rows.at(-1));
  }

  private moveTreeFocus(
    event: Event,
    selectTarget: (rows: readonly HTMLElement[], currentIndex: number) => HTMLElement | undefined,
  ) {
    event.preventDefault();
    const currentRow = event.currentTarget;
    if (!(currentRow instanceof HTMLElement)) return;
    const tree = currentRow.closest<HTMLElement>('[role="treegrid"]');
    if (!tree) return;
    const rows = Array.from(tree.querySelectorAll<HTMLElement>('.tree-row'));
    const currentIndex = rows.indexOf(currentRow);
    if (currentIndex === -1) return;
    selectTarget(rows, currentIndex)?.focus();
  }

  protected toggle(node: ComponentTreeNode, event?: Event): void {
    event?.stopPropagation();
    const next = new Set(this.collapsed());
    if (next.has(node.key)) {
      next.delete(node.key);
    } else {
      next.add(node.key);
    }
    this.collapsed.set(next);
  }

  protected expandNode(node: ComponentTreeNode, event: Event): void {
    event.preventDefault();
    if (node.children.length === 0) return;
    if (!this.isExpanded(node)) {
      this.toggle(node);
    } else {
      this.focusNextNode(event);
    }
  }

  protected collapseNode(
    node: ComponentTreeNode,
    parentRow: HTMLElement | undefined,
    event: Event,
  ): void {
    event.preventDefault();
    if (node.children.length > 0 && this.isExpanded(node)) {
      this.toggle(node);
    } else {
      parentRow?.focus();
    }
  }

  protected openCommentDialog(surfaceId: string, node: ComponentTreeNode, event?: Event): void {
    event?.stopPropagation();
    if (this.isLocked() || this.activeCommentDialogRef) return;
    const existing = this.componentComments.getComment(surfaceId, node.id);
    const resetGenerationBefore = this.componentComments.resetGeneration();
    const componentType = node.type;

    const dialogRef = this.dialog.open<
      ComponentCommentDialog,
      ComponentCommentDialogData,
      ComponentCommentDialogResult
    >(ComponentCommentDialog, {
      data: {
        componentId: node.id,
        componentType,
        existingComment: existing?.text ?? null,
      },
      width: '480px',
      maxWidth: '90vw',
    });
    this.activeCommentDialogRef = dialogRef;

    dialogRef
      .afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(result => {
        if (this.activeCommentDialogRef === dialogRef) {
          this.activeCommentDialogRef = null;
        }
        if (
          !result ||
          this.componentComments.resetGeneration() !== resetGenerationBefore ||
          this.isLocked()
        ) {
          return;
        }
        if (result.action === ComponentCommentDialogAction.DELETE) {
          this.componentComments.removeComment(surfaceId, node.id);
        } else if (result.action === ComponentCommentDialogAction.SAVE) {
          this.componentComments.setComment({
            surfaceId,
            componentId: node.id,
            componentType,
            text: result.text,
          });
        }
      });
  }

  private selectComponentById(surfaceId: string, componentId: string): void {
    const tree = this.trees().find(item => item.surfaceId === surfaceId);
    if (!tree) return;
    const roots = tree.root ? [tree.root, ...tree.unreachable] : tree.unreachable;
    const findPath = (
      nodes: readonly ComponentTreeNode[],
      ancestors: readonly string[],
    ): {node: ComponentTreeNode; ancestors: readonly string[]} | null => {
      for (const node of nodes) {
        if (node.id === componentId) {
          return {node, ancestors};
        }
        const nested = findPath(node.children, [...ancestors, node.key]);
        if (nested) return nested;
      }
      return null;
    };
    const match = findPath(roots, []);
    if (!match) return;
    if (match.ancestors.some(key => this.collapsed().has(key))) {
      const nextCollapsed = new Set(this.collapsed());
      for (const ancestorKey of match.ancestors) {
        nextCollapsed.delete(ancestorKey);
      }
      this.collapsed.set(nextCollapsed);
    }
    this.cancelPendingFocus();
    const ref: TreeNodeRef = {surfaceId, key: match.node.key, id: match.node.id};
    this.focused.set(ref);
    this._selected.set(ref);
    const focusSelectedRow = (remainingFrames: number): void => {
      const current = this.selected();
      if (!current || current.surfaceId !== ref.surfaceId || current.key !== ref.key) {
        return;
      }
      const selectedRow =
        this.elementRef.nativeElement.querySelector<HTMLElement>('.tree-row.selected');
      if (!selectedRow) return;
      selectedRow.focus({preventScroll: true});
      if (this.document.activeElement === selectedRow) {
        selectedRow.scrollIntoView?.({block: 'nearest'});
        return;
      }
      const view = this.document.defaultView;
      if (remainingFrames > 0 && view?.requestAnimationFrame) {
        this.pendingFocusFrameId = view.requestAnimationFrame(() => {
          this.pendingFocusFrameId = null;
          focusSelectedRow(remainingFrames - 1);
        });
        return;
      }
      selectedRow.scrollIntoView?.({block: 'nearest'});
    };
    this.pendingFocusRenderRef = afterNextRender(
      () => {
        this.pendingFocusRenderRef = null;
        focusSelectedRow(MAX_FOCUS_RETRY_FRAMES);
      },
      {injector: this.injector},
    );
  }

  private cancelPendingFocus(): void {
    this.pendingFocusRenderRef?.destroy();
    this.pendingFocusRenderRef = null;
    if (this.pendingFocusFrameId !== null) {
      this.document.defaultView?.cancelAnimationFrame?.(this.pendingFocusFrameId);
      this.pendingFocusFrameId = null;
    }
  }
}

interface NodeRowMeta {
  readonly hasComment: boolean;
  readonly tooltip: string;
}

function formatNodeTooltip(node: ComponentTreeNode, commentText: string | null): string {
  const lines: string[] = [];
  if (node.status === 'missing') {
    lines.push(`Component "${node.id}" is not defined in this surface.`);
  } else if (node.status === 'cycle') {
    lines.push(
      `Reference cycle: "${node.id}" is one of its own ancestors, so it is not expanded again.`,
    );
  } else {
    if (node.template !== null) {
      lines.push(`Rendered once per item of ${node.template || 'the data list'}.`);
    }
    if (node.shared) {
      lines.push(`"${node.id}" is referenced from more than one place.`);
    }
  }
  if (commentText !== null) {
    lines.push(`Comment: ${commentText}`);
  }
  return lines.join('\n');
}
