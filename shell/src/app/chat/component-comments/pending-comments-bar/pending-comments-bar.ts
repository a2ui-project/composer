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

import {Component, computed, input, output} from '@angular/core';
import {MatButtonModule} from '@angular/material/button';
import {MatIconModule} from '@angular/material/icon';
import {
  ComponentComment,
  componentCommentKey,
  hasMultipleCommentSurfaces,
} from '../component-comments.service';

let nextPendingCommentsListId = 0;

/**
 * Collapsible tray displayed above the chat prompt input showing pending
 * component comments queued for the next Gemini turn.
 */
@Component({
  selector: 'a2ui-composer-pending-comments-bar',
  standalone: true,
  imports: [MatButtonModule, MatIconModule],
  templateUrl: './pending-comments-bar.ng.html',
  styleUrl: './pending-comments-bar.scss',
})
export class PendingCommentsBar {
  /** Pending component comments queued for the next turn. */
  readonly comments = input.required<readonly ComponentComment[]>();

  /** Whether the pending comments list is expanded. */
  readonly expanded = input<boolean>(true);

  /** Whether mutating actions (remove and clear) are disabled. */
  readonly disabled = input<boolean>(false);

  /** Emits when the user toggles the pending comments tray open or closed. */
  readonly toggleExpanded = output<void>();

  /** Emits when the user clicks a pending comment to focus its component in the tree. */
  readonly selectComment = output<ComponentComment>();

  /** Emits when the user clicks the remove button on a pending comment. */
  readonly removeComment = output<ComponentComment>();

  /** Emits when the user clicks the Clear button. */
  readonly clearComments = output<void>();

  protected readonly listId = `pending-comments-list-${++nextPendingCommentsListId}`;

  protected readonly hasMultipleSurfaces = computed(() =>
    hasMultipleCommentSurfaces(this.comments()),
  );

  protected commentTrackKey(comment: ComponentComment): string {
    return componentCommentKey(comment.surfaceId, comment.componentId);
  }
}
