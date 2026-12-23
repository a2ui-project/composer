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

import {ComponentHarness} from '@angular/cdk/testing';

/**
 * Harness for interacting with {@link BubbleCommentsList} in unit tests.
 */
export class BubbleCommentsListHarness extends ComponentHarness {
  static hostSelector = 'a2ui-composer-bubble-comments-list';

  private readonly getListElement = this.locatorForOptional('ul.bubble-comments-list[role="list"]');
  private readonly getCardHarnesses = this.locatorForAll(BubbleCommentCardHarness);

  async getListAriaLabel(): Promise<string | null> {
    const list = await this.getListElement();
    return list ? list.getAttribute('aria-label') : null;
  }

  async getComments(): Promise<Array<{label: string; text: string}>> {
    const cards = await this.getCardHarnesses();
    return Promise.all(cards.map(card => card.getSummary()));
  }
}

class BubbleCommentCardHarness extends ComponentHarness {
  static hostSelector = 'li.bubble-comment-card';

  private readonly getTargetElement = this.locatorFor('.bubble-comment-target');
  private readonly getTextElement = this.locatorFor('.bubble-comment-text');

  async getSummary(): Promise<{label: string; text: string}> {
    const target = await this.getTargetElement();
    const text = await this.getTextElement();
    return {
      label: (await target.text({exclude: 'mat-icon'})).replace(/\s+/g, ' ').trim(),
      text: (await text.text()).trim(),
    };
  }
}
