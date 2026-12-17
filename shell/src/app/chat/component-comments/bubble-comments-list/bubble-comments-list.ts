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

import {Component, computed, input} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {ComponentComment, hasMultipleCommentSurfaces} from '../component-comments.service';

/**
 * Renders sent component comments as compact cards inside a user chat bubble.
 */
@Component({
  selector: 'a2ui-composer-bubble-comments-list',
  standalone: true,
  imports: [MatIconModule],
  templateUrl: './bubble-comments-list.ng.html',
  styleUrl: './bubble-comments-list.scss',
})
export class BubbleCommentsList {
  /** Component comments attached to the rendered chat turn. */
  readonly comments = input.required<readonly ComponentComment[]>();

  protected readonly hasMultipleSurfaces = computed(() =>
    hasMultipleCommentSurfaces(this.comments()),
  );
}
