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

import type {A2uiMessage} from '@a2ui/web_core/v0_9';

import {A2UI_UPDATE_KEYS} from './bridge-message.js';
import {hasPrototypePollution} from './prototype-pollution.js';

/** Minimal processor interface compatible with both v0.9 and v1.0 MCP catalogs. */
export interface FilterableMcpMessageProcessor<TModel = undefined> {
  processMessages(messages: A2uiMessage[]): void;
  readonly model?: TModel;
}

/** Configuration for filtering MCP-returned A2UI messages. */
export interface McpMessageFilterOptions {
  /**
   * Allowed values for the optional top-level `version` field (for example
   * `['1.0']` or `['v0.9', '0.9']`). Messages without a `version` field (or
   * with `version: undefined`) are still permitted.
   */
  allowedVersions: readonly string[];
  /** Prefix used when logging dropped messages. Defaults to `'mcp-message-filter'`. */
  logTag?: string;
}

const SAFE_VERSION_LOG_PATTERN =
  /^[vV]?\d{1,3}(?:\.\d{1,3}){1,2}(?:-(?:alpha|beta|rc)(?:\.\d{1,3})?)?$/;

type McpMessageRejectionReason =
  | 'not_a_plain_object'
  | 'prototype_pollution'
  | 'disallowed_version'
  | 'missing_update_operation'
  | 'multiple_update_operations'
  | 'invalid_operation_payload'
  | 'unexpected_top_level_key';

interface RejectedMcpMessageMetadata {
  readonly reason: McpMessageRejectionReason;
  readonly version?: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatDisallowedVersion(rawVersion: unknown): string {
  if (typeof rawVersion !== 'string') {
    return `<non-string:${rawVersion === null ? 'null' : typeof rawVersion}>`;
  }
  return SAFE_VERSION_LOG_PATTERN.test(rawVersion) ? rawVersion : '<redacted>';
}

function getMcpMessageRejection(
  msg: unknown,
  allowedVersions: readonly string[],
): RejectedMcpMessageMetadata | null {
  if (!isPlainRecord(msg)) {
    return {reason: 'not_a_plain_object'};
  }
  if (hasPrototypePollution(msg)) {
    return {reason: 'prototype_pollution'};
  }
  const rawVersion = Object.hasOwn(msg, 'version') ? msg['version'] : undefined;
  if (rawVersion !== undefined) {
    if (typeof rawVersion !== 'string' || !allowedVersions.includes(rawVersion)) {
      return {reason: 'disallowed_version', version: formatDisallowedVersion(rawVersion)};
    }
  }
  const reject = (reason: McpMessageRejectionReason): RejectedMcpMessageMetadata =>
    rawVersion !== undefined ? {reason, version: rawVersion} : {reason};
  const opKeys = A2UI_UPDATE_KEYS.filter(key => Object.hasOwn(msg, key) && msg[key] !== undefined);
  if (opKeys.length === 0) {
    return reject('missing_update_operation');
  }
  if (opKeys.length > 1) {
    return reject('multiple_update_operations');
  }
  const opKey = opKeys[0];
  if (!isPlainRecord(msg[opKey])) {
    return reject('invalid_operation_payload');
  }
  for (const key of Object.keys(msg)) {
    if (key !== 'version' && key !== opKey && msg[key] !== undefined) {
      return reject('unexpected_top_level_key');
    }
  }
  return null;
}

/**
 * Validates that an incoming MCP tool response message is a safe surface-update
 * message (`createSurface`, `updateComponents`, `updateDataModel`, or `deleteSurface`)
 * matching `allowedVersions`, free of prototype pollution and unexpected top-level keys
 * (such as RPC operations).
 */
export function isAllowedMcpMessage(
  msg: unknown,
  allowedVersions: readonly string[],
): msg is A2uiMessage {
  return getMcpMessageRejection(msg, allowedVersions) === null;
}

/**
 * Filters an array of MCP-returned A2UI messages, dropping disallowed or polluted entries
 * with a warning containing only structural rejection metadata.
 */
export function filterAllowedMcpMessages(
  messages: unknown[],
  options: McpMessageFilterOptions,
): A2uiMessage[] {
  const logTag = options.logTag ?? 'mcp-message-filter';
  const allowed: A2uiMessage[] = [];
  for (const msg of messages) {
    const rejection = getMcpMessageRejection(msg, options.allowedVersions);
    if (rejection === null) {
      // Safe: `getMcpMessageRejection` enforces the exact same checks as `isAllowedMcpMessage`.
      allowed.push(msg as A2uiMessage);
    } else {
      console.warn(`[${logTag}] Dropped disallowed or malformed MCP A2UI message.`, rejection);
    }
  }
  return allowed;
}

/**
 * Wraps an MCP message processor so only validated surface-update messages matching
 * `options.allowedVersions` are forwarded to `rawProcessor.processMessages`.
 */
export function createFilteredMcpProcessor<TModel = undefined>(
  rawProcessor: FilterableMcpMessageProcessor<TModel>,
  options: McpMessageFilterOptions,
): FilterableMcpMessageProcessor<TModel> {
  return {
    processMessages(messages) {
      const allowed = filterAllowedMcpMessages(messages, options);
      if (allowed.length > 0) {
        rawProcessor.processMessages(allowed);
      }
    },
    get model(): TModel | undefined {
      return rawProcessor.model;
    },
  };
}
