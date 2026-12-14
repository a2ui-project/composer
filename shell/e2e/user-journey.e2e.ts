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

import {test, expect} from './fixtures';
import {
  CHAT_PANELS,
  getMonacoContent,
  setMonacoContent,
  useChatPanel,
  waitForMonacoEditor,
  waitForPreviewTab,
} from './helpers';
import {firstPreviewFrame} from '../src/app/preview/testing/preview-frame-locators';
import {ELECTRIC_CAR_CHARGING_UI, EV_CHARGE_CONTROL_A2UI} from './samples';

/**
 * Timeout in milliseconds waiting for dismissible snackbar notifications to clear.
 */
const SNACKBAR_DISMISSAL_TIMEOUT_MS = 5_000;

/**
 * Timeout in milliseconds waiting for recipient page or dynamically loaded preview surfaces
 * to parse and render complex remote A2UI payloads.
 */
const REMOTE_PAYLOAD_LOAD_TIMEOUT_MS = 10_000;

/**
 * Expected target width in pixels of the custom instructions modal dialog defined by design styling.
 */
const CUSTOM_INSTRUCTIONS_DIALOG_WIDTH_PX = 600;

test.beforeEach(async ({page}) => {
  page.on('pageerror', err => {
    console.error(`Unhandled page error: ${err.message}`);
  });

  await page.addInitScript(() => {
    try {
      if (window === window.top && !sessionStorage.getItem('__e2e_storage_cleared')) {
        sessionStorage.setItem('__e2e_storage_cleared', 'true');
        const selectedApiKey = localStorage.getItem('a2ui_composer_selected_api_key');
        localStorage.clear();
        if (selectedApiKey) {
          localStorage.setItem('a2ui_composer_selected_api_key', selectedApiKey);
        }
      }
    } catch (e: unknown) {
      // In sandboxed frames (e.g. preview iframe or about:blank with opaque origin),
      // accessing localStorage throws DOMException: SecurityError. Ignore only
      // this expected sandbox restriction and rethrow any unexpected errors.
      if (!(e instanceof DOMException && e.name === 'SecurityError')) {
        throw e;
      }
    }
  });
});

test.describe('E2E Workspace User Journey', () => {
  test('verifies full workflow across settings connection status, forced 3P mode toggle, and raw editor invalid JSON gate', async ({
    page,
  }) => {
    await page.goto('/');
    await page.waitForLoadState('load');

    // 1. Launch Composer Workspace and verify static header and New Session button
    await expect(page.locator('.header-title')).toContainText('A2UI Composer');
    await expect(page.locator('.reset-session-button')).toBeVisible();

    // 2. Switch to Settings Page via Sidenav
    await page.getByRole('link', {name: 'Settings'}).click();
    await page.waitForURL('**/settings');

    // 3. Verify connection status badges
    await expect(page.locator('.bridge-badge')).toBeVisible();
    await expect(page.locator('.catalog-badge')).toBeVisible();

    // 4. Verify auth section is hidden and API key provisioning section appears when IS_1P_AUTH_ENABLED is false
    await expect(page.locator('.first-party-auth-section')).toBeHidden();
    await expect(page.getByText('Gemini API Provisioning')).toBeVisible();

    // 5. Provide API key to unlock workspace
    await page.getByRole('button', {name: 'Add Gemini API key'}).click();
    const apiKeyDialog = page.getByRole('dialog', {name: 'Add Gemini API Key'});
    await expect(apiKeyDialog).toBeVisible();
    await apiKeyDialog.getByLabel('Name', {exact: true}).fill('Test Key');
    await apiKeyDialog.getByLabel('API Key', {exact: true}).fill('test-api-key');
    await page.keyboard.press('Tab');
    await apiKeyDialog.getByRole('button', {name: 'Add', exact: true}).click();
    await expect(apiKeyDialog).toBeHidden();

    // 6. Navigate back to workspace
    await page.getByRole('link', {name: 'Composer Workspace'}).click();
    await page.waitForURL(url => url.pathname === '/');
    await page.waitForLoadState('load');

    // 7. Wait for Monaco to load and enter malformed JSON
    await waitForMonacoEditor(page);

    await setMonacoContent(page, 'invalid json {');

    // 8. Assert that snackbar appears and no empty text bubbles are created in chat panel
    const snackbarLocator = page.locator('.mat-mdc-snack-bar-label').first();
    await expect(snackbarLocator).toContainText(/Invalid JSON syntax detected|Schema error/);
    await expect(page.locator('.chat-history-log .bubble-text')).toHaveCount(0);

    // 9. Correct JSON and verify snackbar disappears
    await setMonacoContent(
      page,
      '{"version": "1.0", "createSurface": {"surfaceId": "test", "catalogId": "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"}}',
    );
    // With dismissal logic, it should disappear immediately
    await expect(page.locator('.mat-mdc-snack-bar-label')).toHaveCount(0, {
      timeout: SNACKBAR_DISMISSAL_TIMEOUT_MS,
    });
  });

  test('prevents empty chat bubbles when invalid JSON is entered in editor', async ({page}) => {
    await page.addInitScript(() => {
      try {
        if (window === window.top) {
          localStorage.setItem('a2ui_composer_selected_api_key', 'fake');
        }
      } catch (e: unknown) {
        // In sandboxed frames (e.g. preview iframe or about:blank with opaque origin),
        // accessing localStorage throws DOMException: SecurityError. Ignore only
        // this expected sandbox restriction and rethrow any unexpected errors.
        if (!(e instanceof DOMException && e.name === 'SecurityError')) {
          throw e;
        }
      }
    });
    await page.goto('/');
    await page.waitForLoadState('load');

    // Wait for Monaco to load
    await waitForMonacoEditor(page);

    // Wait for initial layout snapshot in chat history
    await expect(page.locator('.chat-history-log .bubble-layout')).toHaveCount(1);

    // Set invalid JSON
    await setMonacoContent(page, 'invalid json {');

    // Wait for debounce period by checking the visible snackbar error
    const snackbarLocator = page.locator('.mat-mdc-snack-bar-label').first();
    await expect(snackbarLocator).toContainText(/Invalid JSON syntax detected|Schema error/);

    // Verify no empty text bubbles are created and existing snapshot is preserved
    await expect(page.locator('.chat-history-log .bubble-text')).toHaveCount(0);
    await expect(page.locator('.chat-history-log .bubble-layout')).toHaveCount(1);
  });

  test('verifies sharing design URL copies a2ui in URL hash and loads payload on new page', async ({
    context,
    page,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto('/');
    await page.waitForLoadState('load');

    await expect(page.locator('.header-title')).toContainText('A2UI Composer');

    await setMonacoContent(page, EV_CHARGE_CONTROL_A2UI);

    await expect(page.locator('.header-title')).toContainText('A2UI Composer');
    const shareButton = page.getByRole('button', {name: 'Share design'});
    await expect(shareButton).toBeVisible();
    await shareButton.click();

    const snackbarLocator = page.locator('.mat-mdc-snack-bar-label').first();
    await expect(snackbarLocator).toContainText('Shareable link copied to clipboard');

    let shareUrl = '';
    await expect
      .poll(async () => {
        shareUrl = await page.evaluate(() => navigator.clipboard.readText());
        return shareUrl;
      })
      .toContain(ELECTRIC_CAR_CHARGING_UI);

    // Open recipient page with copied link
    const recipientPage = await context.newPage();
    await recipientPage.goto(shareUrl);
    await recipientPage.waitForLoadState('load');

    await waitForMonacoEditor(recipientPage);
    const editorLocator = recipientPage
      .locator('a2ui-composer-monaco-editor .monaco-editor')
      .first();
    await expect(editorLocator).toBeVisible();

    await waitForPreviewTab(recipientPage);
    const previewIframe = firstPreviewFrame(recipientPage);
    await expect(previewIframe.locator('body')).toBeVisible({
      timeout: REMOTE_PAYLOAD_LOAD_TIMEOUT_MS,
    });
    await expect(previewIframe.locator('a2ui-v09-surface, a2ui-surface').first()).toBeVisible({
      timeout: REMOTE_PAYLOAD_LOAD_TIMEOUT_MS,
    });
  });

  test('displays informative error snackbar when navigating with truncated or corrupted shared design URL', async ({
    page,
  }) => {
    await page.goto('/#a2ui=d1.corrupted_truncated_payload_data!!!');
    await page.waitForLoadState('load');

    const snackbarLocator = page.locator('.mat-mdc-snack-bar-label').first();
    await expect(snackbarLocator).toBeVisible({timeout: REMOTE_PAYLOAD_LOAD_TIMEOUT_MS});
    await expect(snackbarLocator).toContainText('Unable to load shared design');
    await expect(snackbarLocator).toContainText('truncated or corrupted');
  });

  test('updates active draft and renders preview when hash URL is navigated to on the same page', async ({
    page,
  }) => {
    await page.goto('/');
    await page.waitForLoadState('load');
    await expect(page.locator('.header-title')).toContainText('A2UI Composer');

    // Dynamically change the hash on the existing page (triggers hashchange event)
    await page.evaluate(payload => {
      window.location.hash = payload.startsWith('a2ui=') ? payload : `a2ui=${payload}`;
    }, ELECTRIC_CAR_CHARGING_UI);

    await waitForMonacoEditor(page);
    const editorLocator = page.locator('a2ui-composer-monaco-editor .monaco-editor').first();
    await expect(editorLocator).toBeVisible();

    // Verify Monaco editor received the payload
    await expect
      .poll(async () => getMonacoContent(page), {timeout: REMOTE_PAYLOAD_LOAD_TIMEOUT_MS})
      .toContain('ev_charging');

    await waitForPreviewTab(page);
    const previewIframe = firstPreviewFrame(page);
    await expect(previewIframe.locator('body')).toBeVisible({
      timeout: REMOTE_PAYLOAD_LOAD_TIMEOUT_MS,
    });
    await expect(previewIframe.locator('a2ui-v09-surface, a2ui-surface').first()).toBeVisible({
      timeout: REMOTE_PAYLOAD_LOAD_TIMEOUT_MS,
    });
  });

  for (const panel of CHAT_PANELS) {
    test(`should create, overwrite in-place, preview in system instructions, and disable custom instruction presets (${panel} panel)`, async ({
      page,
    }) => {
      await useChatPanel(page, panel);
      await page.addInitScript(() => {
        try {
          if (window === window.top) {
            localStorage.setItem('a2ui_composer_selected_api_key', 'fake');
          }
        } catch (e: unknown) {
          // In sandboxed frames (e.g. preview iframe or about:blank with opaque origin),
          // accessing localStorage throws DOMException: SecurityError. Ignore only
          // this expected sandbox restriction and rethrow any unexpected errors.
          if (!(e instanceof DOMException && e.name === 'SecurityError')) {
            throw e;
          }
        }
      });
      await page.goto('/');

      // The plain panel shows both instruction links under the prompt; the
      // CopilotKit panel keeps them in its Add (+) menu.
      const addMenuButton = page.getByRole('button', {name: 'Add to prompt', exact: true});
      const openFromAddMenu = async () => {
        if (panel === 'copilotkit') {
          await addMenuButton.click();
        }
      };
      const openCustomInstructions = async () => {
        await openFromAddMenu();
        await page.locator('.custom-instructions-link').click();
      };
      const openSystemInstructions = async () => {
        await openFromAddMenu();
        await page.locator('.system-instructions-link').click();
      };
      const expectCustomInstructionsLabel = async (label: string) => {
        await openFromAddMenu();
        // The menu item also contains its icon, so read the label inside it.
        const labelSelector =
          panel === 'copilotkit' ? '.custom-instructions-label' : '.custom-instructions-link';
        await expect(page.locator(labelSelector)).toHaveText(label);
        if (panel === 'copilotkit') {
          await page.keyboard.press('Escape');
          await expect(page.getByRole('menu')).toBeHidden();
        }
      };

      // 1. Open the Gemini chat panel and click "Custom Instructions"
      await expectCustomInstructionsLabel('Custom Instructions');
      await openCustomInstructions();

      const dialog = page.locator('a2ui-composer-custom-instructions-dialog');
      await expect(dialog).toBeVisible();
      await expect
        .poll(async () => (await dialog.boundingBox())?.width ?? 0)
        .toBeCloseTo(CUSTOM_INSTRUCTIONS_DIALOG_WIDTH_PX, 0);

      // 2. Create a named preset, click Save, and verify the menu label updates to "Custom Instructions: <Preset Name>"
      await dialog.locator('.preset-name-input').fill('Compact Theme');
      await dialog
        .locator('.instructions-textarea')
        .fill('Always use compact spacing and high-contrast cards.');
      await dialog.locator('.save-button').click();
      await expect(dialog).toBeHidden();

      await expectCustomInstructionsLabel('Custom Instructions: Compact Theme');

      // 3. Choose "Instructions" and verify "## Custom User Instructions" appears at the end of the system prompt
      await openSystemInstructions();
      const sysDialog = page.locator('a2ui-composer-system-instructions-dialog');
      await expect(sysDialog).toBeVisible();
      await expect(sysDialog.locator('.instructions-textarea')).toHaveValue(
        /## Custom User Instructions\s+<custom_instructions>\s+Always use compact spacing and high-contrast cards\.\s+<\/custom_instructions>/,
      );
      await sysDialog.getByRole('button', {name: 'Close'}).click();
      await expect(sysDialog).toBeHidden();

      // 4. Reopen "Custom Instructions", edit the existing preset in-place, click Save, and verify overwrite
      await openCustomInstructions();
      await expect(dialog).toBeVisible();
      await dialog.locator('.preset-name-input').fill('Compact Theme v2');
      await dialog
        .locator('.instructions-textarea')
        .fill('Updated: strictly use compact spacing and dark elevation.');
      await dialog.locator('.save-button').click();
      await expect(dialog).toBeHidden();

      await expectCustomInstructionsLabel('Custom Instructions: Compact Theme v2');

      // Verify the overwritten content in SystemInstructionsDialog and after page reload
      await page.reload();
      await expectCustomInstructionsLabel('Custom Instructions: Compact Theme v2');
      await openSystemInstructions();
      await expect(sysDialog.locator('.instructions-textarea')).toHaveValue(
        /## Custom User Instructions\s+<custom_instructions>\s+Updated: strictly use compact spacing and dark elevation\.\s+<\/custom_instructions>/,
      );
      await sysDialog.getByRole('button', {name: 'Close'}).click();

      // 5. Switch preset dropdown to "None (Off)" and click Save to disable custom instructions
      await openCustomInstructions();
      await dialog.locator('.preset-select').click();
      await page.locator('mat-option.preset-option-none').click();
      await dialog.locator('.save-button').click();
      await expect(dialog).toBeHidden();

      await expectCustomInstructionsLabel('Custom Instructions');
      await openSystemInstructions();
      await expect(sysDialog.locator('.instructions-textarea')).not.toHaveValue(
        /## Custom User Instructions/,
      );
      await sysDialog.getByRole('button', {name: 'Close'}).click();
    });
    test(`resets session state in-place, clears chat history and composer inputs, wipes rendered preview, and flushes Monaco undo history when New Session is clicked (${panel} panel)`, async ({
      page,
    }) => {
      await useChatPanel(page, panel);
      await page.addInitScript(() => {
        try {
          if (window === window.top) {
            localStorage.setItem('a2ui_composer_selected_api_key', 'fake');
          }
        } catch (e: unknown) {
          if (!(e instanceof DOMException && e.name === 'SecurityError')) {
            throw e;
          }
        }
      });

      await page.goto('/');
      await page.waitForLoadState('load');

      // Verify initial sample is loaded in chat history, preview, and Monaco editor
      await expect(page.locator('.chat-history-log .bubble-layout')).toHaveCount(1);

      await waitForPreviewTab(page);
      const previewIframe = firstPreviewFrame(page);
      await expect(previewIframe.locator('a2ui-v09-surface, a2ui-surface').first()).toBeVisible({
        timeout: REMOTE_PAYLOAD_LOAD_TIMEOUT_MS,
      });
      await expect(previewIframe.locator('h1').first()).toContainText('Book a Car', {
        timeout: REMOTE_PAYLOAD_LOAD_TIMEOUT_MS,
      });

      await waitForMonacoEditor(page);
      await expect.poll(async () => getMonacoContent(page)).toContain('Book a Car');

      const blankSnapshotText =
        panel === 'copilotkit' ? '0 components in this canvas' : 'Received 1 A2UI JSON Components';

      // Update Monaco with a second layout so Monaco has undo history
      await setMonacoContent(page, EV_CHARGE_CONTROL_A2UI);
      await expect(
        page.locator('.chat-history-log .bubble-layout .bubble-text-content'),
      ).not.toContainText(blankSnapshotText);

      // Populate unsent chat composer state
      const promptTextarea = page.getByLabel('Chat prompt');
      await promptTextarea.fill('Unsent draft prompt');
      const addMenuButton = page.getByRole('button', {name: 'Add to prompt', exact: true});
      const screenshotBtn = page.locator('.screenshot-toggle-button');
      if (panel === 'copilotkit') {
        await addMenuButton.click();
        await page.getByRole('menuitemcheckbox', {name: 'Include screenshot'}).click();
        await expect(addMenuButton).toHaveAttribute(
          'aria-description',
          /screenshot will be included/,
        );
      } else {
        await screenshotBtn.click();
        await expect(screenshotBtn).toHaveAttribute('aria-pressed', 'true');
      }

      // Track main frame navigation to verify New Session executes in-place without reload
      let mainFrameNavigated = false;
      page.on('framenavigated', frame => {
        if (frame === page.mainFrame()) {
          mainFrameNavigated = true;
        }
      });

      await page.locator('button.reset-session-button').click();

      expect(mainFrameNavigated).toBe(false);

      // Chat history should have only the single blank surface snapshot (1 createSurface item) and composer inputs should be reset
      await expect(page.locator('.chat-history-log .bubble-layout')).toHaveCount(1);
      await expect(
        page.locator('.chat-history-log .bubble-layout .bubble-text-content'),
      ).toContainText(blankSnapshotText);
      await expect(page.locator('.chat-history-log .bubble-text')).toHaveCount(0);
      await expect(promptTextarea).toHaveValue('');
      if (panel === 'copilotkit') {
        await expect(addMenuButton).not.toHaveAttribute('aria-description');
      } else {
        await expect(screenshotBtn).toHaveAttribute('aria-pressed', 'false');
      }

      // Monaco editor should contain only the blank createSurface draft
      const resetContent = await getMonacoContent(page);
      expect(resetContent).toContain('"createSurface"');
      expect(resetContent).toContain('"sample-surface"');
      expect(resetContent).not.toContain('Book a Car');
      expect(resetContent).not.toContain('ev_charging');
      expect(resetContent).not.toContain('updateComponents');

      // Pressing Ctrl+Z / Cmd+Z in Monaco editor must not undo back to previous session's JSON
      const editorLocator = page.locator('a2ui-composer-monaco-editor .monaco-editor').first();
      await editorLocator.click();
      await page.keyboard.press('Control+z');
      await page.keyboard.press('Meta+z');

      const contentAfterUndo = await getMonacoContent(page);
      expect(contentAfterUndo).toContain('"createSurface"');
      expect(contentAfterUndo).not.toContain('Book a Car');
      expect(contentAfterUndo).not.toContain('ev_charging');

      // Rendered preview should have 1 blank surface and 0 headings from the old sample
      await waitForPreviewTab(page);
      await expect(previewIframe.locator('a2ui-v09-surface, a2ui-surface')).toHaveCount(1);
      await expect(previewIframe.locator('h1')).toHaveCount(0);

      // Reloading the browser page cold-boots with the default Book a Car sample restored
      await page.reload();
      await page.waitForLoadState('load');
      await waitForPreviewTab(page);
      await expect(previewIframe.locator('a2ui-v09-surface, a2ui-surface').first()).toBeVisible({
        timeout: REMOTE_PAYLOAD_LOAD_TIMEOUT_MS,
      });
      await expect(previewIframe.locator('h1').first()).toContainText('Book a Car', {
        timeout: REMOTE_PAYLOAD_LOAD_TIMEOUT_MS,
      });
    });
  }
});
