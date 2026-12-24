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

import {afterEach, describe, it, expect, vi} from 'vitest';
import type {A2uiMessage} from '@a2ui/web_core/v0_9';
import {
  createFilteredMcpProcessor,
  filterAllowedMcpMessages,
  isAllowedMcpMessage,
} from './mcp-message-filter.js';

describe('mcp-message-filter', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates v0.9 and v1.0 surface-update messages according to allowedVersions', () => {
    const v09Msg = {version: 'v0.9', updateDataModel: {surfaceId: 's1', value: {a: 1}}};
    const v09ShortMsg = {version: '0.9', updateComponents: {surfaceId: 's1', components: []}};
    const v10Msg = {version: '1.0', updateDataModel: {surfaceId: 's1', value: {a: 1}}};
    const unversionedMsg = {deleteSurface: {surfaceId: 's1'}};
    const undefinedVersionMsg = {version: undefined, createSurface: {surfaceId: 's1'}};

    expect(isAllowedMcpMessage(v09Msg, ['v0.9', '0.9'])).toBe(true);
    expect(isAllowedMcpMessage(v09ShortMsg, ['v0.9', '0.9'])).toBe(true);
    expect(isAllowedMcpMessage(v10Msg, ['v0.9', '0.9'])).toBe(false);
    expect(isAllowedMcpMessage(unversionedMsg, ['v0.9', '0.9'])).toBe(true);
    expect(isAllowedMcpMessage(undefinedVersionMsg, ['v0.9', '0.9'])).toBe(true);

    expect(isAllowedMcpMessage(v10Msg, ['1.0'])).toBe(true);
    expect(isAllowedMcpMessage(v09Msg, ['1.0'])).toBe(false);
    expect(isAllowedMcpMessage(unversionedMsg, ['1.0'])).toBe(true);
  });

  it('rejects prototype pollution, RPC payloads, extra keys, and multi-op messages', () => {
    const polluted = JSON.parse(
      '{"version":"v0.9","updateDataModel":{"surfaceId":"s1","value":{"__proto__":{"polluted":true}}}}',
    );
    expect(isAllowedMcpMessage(polluted, ['v0.9', '0.9'])).toBe(false);
    expect(
      isAllowedMcpMessage({version: 'v0.9', callRendererFunction: {name: 'evil'}}, ['v0.9', '0.9']),
    ).toBe(false);
    expect(
      isAllowedMcpMessage({version: 'v0.9', updateDataModel: {surfaceId: 's1'}, extraKey: true}, [
        'v0.9',
        '0.9',
      ]),
    ).toBe(false);
    expect(
      isAllowedMcpMessage(
        {
          version: 'v0.9',
          updateDataModel: {surfaceId: 's1'},
          deleteSurface: {surfaceId: 's1'},
        },
        ['v0.9', '0.9'],
      ),
    ).toBe(false);
    expect(isAllowedMcpMessage(null, ['v0.9', '0.9'])).toBe(false);
    expect(isAllowedMcpMessage([], ['v0.9', '0.9'])).toBe(false);
  });

  it('filters messages in createFilteredMcpProcessor and forwards model getter', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const processMessages = vi.fn();
    const model = {getSurface: vi.fn()};
    const wrapped = createFilteredMcpProcessor(
      {processMessages, model},
      {allowedVersions: ['v0.9', '0.9'], logTag: 'test-filter'},
    );

    const valid = {
      version: 'v0.9',
      updateDataModel: {surfaceId: 's1', value: {ok: true}},
    } as unknown as A2uiMessage;
    const disallowed = {
      version: '1.0',
      updateDataModel: {surfaceId: 's1', value: {ok: false}},
    } as unknown as A2uiMessage;

    wrapped.processMessages([valid, disallowed]);
    expect(processMessages).toHaveBeenCalledTimes(1);
    expect(processMessages).toHaveBeenCalledWith([valid]);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      '[test-filter] Dropped disallowed or malformed MCP A2UI message.',
      {reason: 'disallowed_version', version: '1.0'},
    );
    expect(wrapped.model).toBe(model);

    // When all messages are dropped, rawProcessor.processMessages is not called.
    processMessages.mockClear();
    wrapped.processMessages([disallowed]);
    expect(processMessages).not.toHaveBeenCalled();

    expect(filterAllowedMcpMessages([valid, disallowed], {allowedVersions: ['v0.9']})).toEqual([
      valid,
    ]);
  });

  it('logs rejection reason and sanitized version without raw message payloads', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const polluted = JSON.parse(
      '{"version":"v0.9","updateDataModel":{"surfaceId":"s1","value":{"__proto__":{"secret":"leak"}}}}',
    );
    const messages: unknown[] = [
      null,
      polluted,
      {version: '1.0', updateDataModel: {surfaceId: 's1', value: {token: 'secret-token'}}},
      {version: '2.0-rc.1', updateDataModel: {surfaceId: 's1'}},
      {version: 'Bearer secret-token', updateDataModel: {surfaceId: 's1'}},
      {version: 'secret-token', updateDataModel: {surfaceId: 's1'}},
      {version: 'sk_live_1234567890abcdef', updateDataModel: {surfaceId: 's1'}},
      {version: '123-45-6789', updateDataModel: {surfaceId: 's1'}},
      {version: '1.0.0+secret', updateDataModel: {surfaceId: 's1'}},
      {version: null, updateDataModel: {surfaceId: 's1'}},
      {version: {nested: 'secret'}, updateDataModel: {surfaceId: 's1'}},
      {callRendererFunction: {name: 'evil'}},
      {version: 'v0.9', callRendererFunction: {name: 'evil'}},
      {version: 'v0.9', updateDataModel: {surfaceId: 's1'}, deleteSurface: {surfaceId: 's1'}},
      {version: 'v0.9', updateDataModel: 'not-an-object'},
      {version: 'v0.9', updateDataModel: {surfaceId: 's1'}, extraKey: 'secret-extra'},
    ];

    const allowed = filterAllowedMcpMessages(messages, {
      allowedVersions: ['v0.9', '0.9'],
      logTag: 'privacy-test',
    });

    const expectedWarning = '[privacy-test] Dropped disallowed or malformed MCP A2UI message.';
    expect(allowed).toEqual([]);
    expect(warnSpy.mock.calls).toEqual([
      [expectedWarning, {reason: 'not_a_plain_object'}],
      [expectedWarning, {reason: 'prototype_pollution'}],
      [expectedWarning, {reason: 'disallowed_version', version: '1.0'}],
      [expectedWarning, {reason: 'disallowed_version', version: '2.0-rc.1'}],
      [expectedWarning, {reason: 'disallowed_version', version: '<redacted>'}],
      [expectedWarning, {reason: 'disallowed_version', version: '<redacted>'}],
      [expectedWarning, {reason: 'disallowed_version', version: '<redacted>'}],
      [expectedWarning, {reason: 'disallowed_version', version: '<redacted>'}],
      [expectedWarning, {reason: 'disallowed_version', version: '<redacted>'}],
      [expectedWarning, {reason: 'disallowed_version', version: '<non-string:null>'}],
      [expectedWarning, {reason: 'disallowed_version', version: '<non-string:object>'}],
      [expectedWarning, {reason: 'missing_update_operation'}],
      [expectedWarning, {reason: 'missing_update_operation', version: 'v0.9'}],
      [expectedWarning, {reason: 'multiple_update_operations', version: 'v0.9'}],
      [expectedWarning, {reason: 'invalid_operation_payload', version: 'v0.9'}],
      [expectedWarning, {reason: 'unexpected_top_level_key', version: 'v0.9'}],
    ]);
  });
});
