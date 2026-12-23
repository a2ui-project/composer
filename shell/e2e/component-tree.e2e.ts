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

import {type Page} from '@playwright/test';
import {expect, test} from './fixtures';
import {previewFrame} from '../src/app/preview/testing/preview-frame-locators';
import {RENDERER_URLS} from '../src/app/preview/testing/renderer-urls';
import {
  LOCAL_RENDERERS_PAYLOAD,
  getMonacoContent,
  resetStorageOnce,
  waitForPreviewTab,
} from './helpers';
import {
  FAKE_GEMINI_API_KEY,
  getCapturedGeminiRequests,
  installGeminiFixture,
  setGeminiScenarios,
  splitTextIntoGeminiChunks,
} from './helpers/gemini-fixture';

async function dockComponentTreeRight(page: Page): Promise<void> {
  const tab = page.getByRole('tab', {name: 'Component Tree'});
  await tab.click();
  const panel = page.locator('a2ui-composer-component-tree');
  await expect(panel).toBeVisible();
  const box = await panel.boundingBox();
  if (!box) {
    throw new Error('Could not measure Component Tree panel');
  }
  await tab.dragTo(panel, {
    targetPosition: {x: Math.round(box.width * 0.9), y: Math.round(box.height * 0.5)},
  });
  await waitForPreviewTab(page);
}

test.beforeEach(async ({page}) => {
  await resetStorageOnce(page, {
    a2ui_composer_force_1p: 'true',
  });
});

test.describe('Component Tree Panel', () => {
  test('opens Component Tree tab and renders collapsible surface hierarchy', async ({page}) => {
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));

    await page.goto(`/?renderer=${RENDERER_URLS.angular}`);
    await expect(previewFrame(page).getByRole('button', {name: 'Search Cars'})).toBeVisible();

    await page.locator('.dv-tab', {hasText: /^Component Tree/}).click();

    const treeContainer = page.locator('a2ui-composer-component-tree .component-tree-container');
    await expect(treeContainer).toBeVisible();
    await expect(treeContainer.locator('.surface-header')).toContainText('sample-surface');
    await expect(treeContainer.locator('.surface-header')).toContainText('7 components');

    const rowIds = treeContainer.locator('.tree-row .id');
    await expect(rowIds).toHaveText([
      '#root',
      '#title',
      '#location_input',
      '#pickup_input',
      '#dropoff_input',
      '#book_button',
      '#book_button_text',
    ]);

    const bookButtonToggle = treeContainer
      .locator('.tree-row', {hasText: '#book_button'})
      .first()
      .locator('.toggle');
    await bookButtonToggle.click();
    await expect(rowIds).toHaveText([
      '#root',
      '#title',
      '#location_input',
      '#pickup_input',
      '#dropoff_input',
      '#book_button',
    ]);

    await bookButtonToggle.click();
    await expect(rowIds).toHaveText([
      '#root',
      '#title',
      '#location_input',
      '#pickup_input',
      '#dropoff_input',
      '#book_button',
      '#book_button_text',
    ]);
    expect(pageErrors).toEqual([]);
  });

  test('selects a component from the tree, edits its property, and updates the preview and draft', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(`/?renderer=${RENDERER_URLS.angular}`);
    await expect(previewFrame(page).getByRole('button', {name: 'Search Cars'})).toBeVisible();

    await page.getByRole('tab', {name: 'Component Tree'}).click();
    await page.getByRole('row', {name: /#book_button_text/}).click();

    await expect(page.getByRole('tab', {name: 'Property Editor', selected: true})).toBeVisible();
    const propertyEditor = page.locator('a2ui-composer-property-editor');
    await expect(propertyEditor.locator('[data-property-header]')).toContainText(
      'Text #book_button_text',
    );
    const textInput = propertyEditor.getByRole('textbox', {name: 'text', exact: true});
    await expect(textInput).toHaveValue('Search Cars');

    await textInput.fill('Book Now');

    await page.getByRole('tab', {name: 'Rendered A2UI Preview'}).click();
    await expect(previewFrame(page).getByRole('button', {name: 'Book Now'})).toBeVisible();
    await expect
      .poll(async () => {
        const draft: unknown = JSON.parse(await getMonacoContent(page));
        return draft;
      })
      .toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            createSurface: expect.objectContaining({
              components: expect.arrayContaining([
                {
                  id: 'book_button_text',
                  component: 'Text',
                  text: 'Book Now',
                },
              ]),
            }),
          }),
        ]),
      );
    expect(pageErrors).toEqual([]);
  });

  test('highlights the preview component on hover and focus and clears on unhover, blur, or Escape', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(`/?renderer=${RENDERER_URLS.angular}`);

    const preview = previewFrame(page);
    const searchButton = preview.getByRole('button', {name: 'Search Cars'});
    await expect(searchButton).toBeVisible();

    // Dock Component Tree beside Rendered A2UI Preview so both panels stay visible together.
    await dockComponentTreeRight(page);
    await expect(searchButton).toBeVisible();

    // TODO(https://github.com/a2ui-project/a2ui/pull/4445, https://github.com/a2ui-project/a2ui/pull/4449):
    // Remove this fallback and expand highlight E2E coverage to Lit, React Basic, and v0.9
    // once updated renderer packages stamp data-a2ui-id on rendered components.
    await searchButton.evaluate(button => {
      let node: Node | null = button;
      while (node) {
        if (node instanceof Element && node.getAttribute('data-a2ui-id') === 'book_button') {
          return;
        }
        node = node instanceof ShadowRoot ? node.host : node.parentNode;
      }
      button.setAttribute('data-a2ui-id', 'book_button');
    });

    const bookButtonRow = page.getByRole('row', {name: /#book_button\b/});
    const overlays = preview.locator('[data-a2ui-inspector-overlay] > div');

    await bookButtonRow.hover();
    await expect(overlays).toHaveCount(1);
    await expect(overlays.first()).toBeVisible();
    await expect(overlays.first()).toContainText('Button #book_button');

    await expect
      .poll(async () => {
        const [buttonBox, overlayBox] = await Promise.all([
          searchButton.boundingBox(),
          overlays.first().boundingBox(),
        ]);
        if (!buttonBox || !overlayBox) return Number.POSITIVE_INFINITY;
        return Math.max(
          Math.abs(overlayBox.x - buttonBox.x),
          Math.abs(overlayBox.y - buttonBox.y),
          Math.abs(overlayBox.width - buttonBox.width),
          Math.abs(overlayBox.height - buttonBox.height),
        );
      })
      .toBeLessThanOrEqual(4);

    await page.getByRole('tab', {name: 'Component Tree'}).hover();
    await expect(overlays).toHaveCount(0);

    await bookButtonRow.focus();
    await expect(overlays).toHaveCount(1);
    await expect(overlays.first()).toBeVisible();
    await expect(overlays.first()).toContainText('Button #book_button');

    await bookButtonRow.blur();
    await expect(overlays).toHaveCount(0);

    await bookButtonRow.focus();
    await expect(overlays).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(overlays).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('adds, edits, and removes a component comment via the dialog and reflects it in Gemini Chat', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.route('**/config.json', route =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          ...LOCAL_RENDERERS_PAYLOAD,
          apiKeys: {
            default: {
              displayName: 'E2E fake Gemini key',
              apiKey: FAKE_GEMINI_API_KEY,
            },
          },
        }),
      }),
    );

    const bookButtonRow = page.getByRole('row', {name: /#book_button\b/});
    const commentDialog = page.locator('a2ui-composer-component-comment-dialog');
    const commentInput = commentDialog.getByRole('textbox', {
      name: 'Comment for #book_button',
      exact: true,
    });
    const addCommentButton = page.getByRole('button', {
      name: 'Add comment on #book_button',
      exact: true,
    });
    const editCommentButton = page.getByRole('button', {
      name: 'Edit comment on #book_button',
      exact: true,
    });
    const chatPanel = page.locator('a2ui-composer-chat-panel');
    const pendingBar = chatPanel.getByRole('region', {name: 'Pending component comments'});
    const pendingCommentButton = pendingBar.getByRole('button', {name: /^Button #book_button/});

    await test.step('open Component Tree without opening comment dialog on row selection', async () => {
      await page.goto(`/?renderer=${RENDERER_URLS.angular}`);
      await expect(previewFrame(page).getByRole('button', {name: 'Search Cars'})).toBeVisible();

      await page.getByRole('tab', {name: 'Component Tree'}).click();
      await bookButtonRow.click();
      await expect(commentDialog).toHaveCount(0);
    });

    await test.step('add a comment via the dialog and verify pending state in Gemini Chat', async () => {
      await addCommentButton.click();
      await expect(commentDialog).toBeVisible();
      await expect(commentDialog).toContainText('Comment on Button #book_button');

      await commentInput.fill('Make this button primary and rename to Reserve');
      await commentDialog.getByRole('button', {name: 'Add comment', exact: true}).click();
      await expect(commentDialog).toBeHidden();

      await expect(editCommentButton).toHaveCSS('opacity', '1');
      await expect(editCommentButton.locator('mat-icon')).toHaveText('comment');
      await expect(pendingBar).toBeVisible();
      await expect(pendingBar.getByRole('button', {name: '1 comment to send'})).toBeVisible();
      await expect(pendingCommentButton).toContainText(
        'Make this button primary and rename to Reserve',
      );
      await expect(chatPanel.getByRole('button', {name: 'Send prompt'})).toBeEnabled();
    });

    await test.step('edit the comment and verify the updated preview in Gemini Chat', async () => {
      await editCommentButton.click();
      await expect(commentDialog).toBeVisible();
      await commentInput.fill('Use outlined style');
      await commentDialog.getByRole('button', {name: 'Save', exact: true}).click();
      await expect(commentDialog).toBeHidden();
      await expect(pendingCommentButton).toContainText('Use outlined style');
    });

    await test.step('jump back to the Component Tree and select the commented row when clicking the pending comment', async () => {
      const titleRow = page.getByRole('row', {name: /#title\b/});
      await titleRow.click();
      await expect(titleRow).toHaveAttribute('aria-selected', 'true');
      await expect(bookButtonRow).toHaveAttribute('aria-selected', 'false');

      await page.getByRole('tab', {name: 'Rendered A2UI Preview'}).click();
      await pendingCommentButton.click();
      await expect(page.getByRole('tab', {name: 'Component Tree', selected: true})).toBeVisible();
      await expect(bookButtonRow).toHaveAttribute('aria-selected', 'true');
      await expect(bookButtonRow).toBeFocused();
      await expect(commentDialog).toHaveCount(0);
    });

    await test.step('remove the comment and verify both tree indicator and pending bar clear', async () => {
      await editCommentButton.click();
      await expect(commentDialog).toBeVisible();
      await commentDialog.getByRole('button', {name: 'Remove', exact: true}).click();
      await expect(commentDialog).toBeHidden();
      await expect(pendingBar).toBeHidden();
      await expect(addCommentButton.locator('mat-icon')).toHaveText('edit');
      await expect(addCommentButton).toHaveCSS('opacity', '0');
      await expect(chatPanel.getByRole('button', {name: 'Send prompt'})).toBeDisabled();
    });

    expect(pageErrors).toEqual([]);
  });

  test('submits a component comment to Gemini Chat, renders a bubble card, and sends component context', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await installGeminiFixture(page);
    await page.addInitScript(() => {
      if (window.top !== window) {
        return;
      }
      localStorage.setItem('a2ui_composer_force_3p', 'true');
      localStorage.removeItem('a2ui_composer_force_1p');
    });
    await page.route('**/config.json', route =>
      route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          ...LOCAL_RENDERERS_PAYLOAD,
          apiKeys: {
            default: {
              displayName: 'E2E fake Gemini key',
              apiKey: FAKE_GEMINI_API_KEY,
            },
          },
        }),
      }),
    );

    await page.goto(`/?renderer=${RENDERER_URLS.angular}`);
    await expect(previewFrame(page).getByRole('button', {name: 'Search Cars'})).toBeVisible();

    const updatedSurface = JSON.stringify({
      version: '1.0',
      createSurface: {
        surfaceId: 'sample-surface',
        catalogId: 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
        components: [
          {id: 'root', component: 'Column', children: ['book_button']},
          {
            id: 'book_button',
            component: 'Button',
            child: 'book_button_text',
            variant: 'primary',
            action: {event: {name: 'searchCars'}},
          },
          {id: 'book_button_text', component: 'Text', text: 'Reserve Now'},
        ],
      },
    });
    await setGeminiScenarios(page, [{chunks: splitTextIntoGeminiChunks(updatedSurface)}]);

    const bookButtonRow = page.getByRole('row', {name: /#book_button\b/});
    const addCommentButton = page.getByRole('button', {
      name: 'Add comment on #book_button',
      exact: true,
    });
    const commentDialog = page.locator('a2ui-composer-component-comment-dialog');
    const chatPanel = page.locator('a2ui-composer-chat-panel');
    const pendingBar = chatPanel.getByRole('region', {name: 'Pending component comments'});

    await page.getByRole('tab', {name: 'Component Tree'}).click();
    await bookButtonRow.hover();
    await addCommentButton.click();
    await expect(commentDialog).toBeVisible();
    await commentDialog
      .getByRole('textbox', {name: 'Comment for #book_button', exact: true})
      .fill('Rename button to Reserve Now');
    await commentDialog.getByRole('button', {name: 'Add comment', exact: true}).click();
    await expect(commentDialog).toBeHidden();
    await expect(pendingBar).toBeVisible();

    await chatPanel.getByRole('button', {name: 'Send prompt'}).click();

    await expect(pendingBar).toBeHidden();
    await expect(addCommentButton.locator('mat-icon')).toHaveText('edit');
    await expect(addCommentButton).toHaveCSS('opacity', '0');
    const bubbleCommentCard = chatPanel.locator('.bubble-comment-card');
    await expect(bubbleCommentCard).toBeVisible();
    await expect(bubbleCommentCard).toContainText('Button #book_button');
    await expect(bubbleCommentCard).toContainText('Rename button to Reserve Now');

    await expect.poll(async () => (await getCapturedGeminiRequests(page)).length).toBe(1);
    const [capturedRequest] = await getCapturedGeminiRequests(page);
    const body = capturedRequest.body as {
      contents?: Array<{role?: string; parts?: Array<{text?: string}>}>;
    };
    const lastUserTurn = body.contents?.filter(content => content.role === 'user').at(-1);
    const commentPromptText =
      (lastUserTurn?.parts ?? [])
        .map(part => part.text)
        .filter((text): text is string => typeof text === 'string')
        .at(-1) ?? '';
    expect(commentPromptText).toMatch(/^## Component Comments/);
    expect(commentPromptText).toContain('Rename button to Reserve Now');
    expect(commentPromptText).toContain('Current component: {"id":"book_button"');
    expect(commentPromptText).toContain('Descendant components:');
    expect(commentPromptText).toContain('- "book_button_text" ("Text"):');

    await page.getByRole('tab', {name: 'Rendered A2UI Preview'}).click();
    await expect(previewFrame(page).getByRole('button', {name: 'Reserve Now'})).toBeVisible({
      timeout: 20_000,
    });
    expect(pageErrors).toEqual([]);
  });
});
