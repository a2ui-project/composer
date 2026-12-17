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

import {Component, computed, inject, signal} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {MatButtonModule} from '@angular/material/button';
import {MAT_DIALOG_DATA, MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import {MatIconModule} from '@angular/material/icon';
import {
  MAX_COMPONENT_COMMENT_LENGTH,
  normalizeComponentCommentText,
} from '../../../chat/component-comments/component-comments.service';

/** Input payload passed to {@link ComponentCommentDialog}. */
export interface ComponentCommentDialogData {
  readonly componentId: string;
  readonly componentType: string | null;
  readonly existingComment: string | null;
}

/** Action emitted when {@link ComponentCommentDialog} closes with a result. */
export enum ComponentCommentDialogAction {
  SAVE = 'save',
  DELETE = 'delete',
}

/** Result emitted when {@link ComponentCommentDialog} closes with an action. */
export type ComponentCommentDialogResult =
  | {readonly action: ComponentCommentDialogAction.SAVE; readonly text: string}
  | {readonly action: ComponentCommentDialogAction.DELETE};

/**
 * Dialog allowing the user to add, edit, or remove a targeted comment on a
 * component node to be sent with the next Gemini message.
 */
@Component({
  selector: 'a2ui-composer-component-comment-dialog',
  standalone: true,
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatIconModule],
  templateUrl: './component-comment-dialog.ng.html',
  styleUrl: './component-comment-dialog.scss',
})
export class ComponentCommentDialog {
  private readonly dialogRef = inject(
    MatDialogRef<ComponentCommentDialog, ComponentCommentDialogResult>,
  );
  protected readonly data = inject<ComponentCommentDialogData>(MAT_DIALOG_DATA);
  protected readonly maxCommentLength = MAX_COMPONENT_COMMENT_LENGTH;

  protected readonly commentText = signal<string>(this.data.existingComment ?? '');
  protected readonly hasExistingComment = Boolean(this.data.existingComment?.trim());
  protected readonly isSaveDisabled = computed(() => this.commentText().trim().length === 0);

  protected onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      this.save();
    }
  }

  protected save(): void {
    const trimmed = normalizeComponentCommentText(this.commentText());
    if (!trimmed) {
      return;
    }
    this.dialogRef.close({action: ComponentCommentDialogAction.SAVE, text: trimmed});
  }

  protected remove(): void {
    this.dialogRef.close({action: ComponentCommentDialogAction.DELETE});
  }

  protected cancel(): void {
    this.dialogRef.close();
  }
}
