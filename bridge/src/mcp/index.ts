/*
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/**
 * TODO: Replace this module with `@a2ui/mcp-catalog/v0_9` once published to NPM.
 * See README.md in this directory for details and the migration plan.
 */

import type {FunctionImplementation} from '@a2ui/web_core/v0_9';
import {createFilteredMcpProcessor} from '../mcp-message-filter.js';
import {
  createCallMcpToolImplementation,
  type McpClientResolver,
  type McpMessageProcessor,
} from './functions/callMcpTool.js';
import {JmespathImplementation} from './functions/jmespath.js';
import {RegexCaptureImplementation} from './functions/regexCapture.js';
import {RegexReplaceImplementation} from './functions/regexReplace.js';
import {SplitImplementation} from './functions/split.js';
import {UpdateDataModelImplementation} from './functions/updateDataModel.js';

/** Identifier of the catalog these functions implement. */
export const MCP_CATALOG_ID = 'https://a2ui.org/specification/v0_9/catalogs/mcp/mcp_catalog.json';

/** Function implementations for the catalog's data transformation functions. */
export const DATA_FUNCTIONS: FunctionImplementation[] = [
  JmespathImplementation,
  SplitImplementation,
  RegexCaptureImplementation,
  RegexReplaceImplementation,
  UpdateDataModelImplementation,
];

/**
 * Creates all functions defined in the A2UI v0.9 MCP catalog, including `callMcpTool`
 * and the data transformation functions.
 * Always wraps `processor` with `createFilteredMcpProcessor` for v0.9 (`['v0.9', '0.9']`).
 * For A2UI v1.0, use `createMcpFunctionsCatalog` (which filters for `['1.0']`).
 * Supports both `(processor, getMcpClientForTool)` and `(getMcpClientForTool, processor)` parameter orders.
 */
export function createMcpCatalogFunctions(
  processor: McpMessageProcessor,
  getMcpClientForTool: McpClientResolver,
): FunctionImplementation[];
export function createMcpCatalogFunctions(
  getMcpClientForTool: McpClientResolver,
  processor: McpMessageProcessor,
): FunctionImplementation[];
export function createMcpCatalogFunctions(
  first: McpClientResolver | McpMessageProcessor,
  second: McpClientResolver | McpMessageProcessor,
): FunctionImplementation[] {
  // Overload signatures guarantee `(processor, resolver)` or `(resolver, processor)`.
  const [getMcpClientForTool, rawProcessor]: readonly [McpClientResolver, McpMessageProcessor] =
    typeof first === 'function'
      ? [first, second as McpMessageProcessor]
      : [second as McpClientResolver, first];
  const processor: McpMessageProcessor = createFilteredMcpProcessor(rawProcessor, {
    allowedVersions: ['v0.9', '0.9'],
    logTag: 'v0-9-mcp-catalog',
  });
  return [createCallMcpToolImplementation(getMcpClientForTool, processor), ...DATA_FUNCTIONS];
}

export {
  A2UI_MIME_TYPE,
  CallMcpToolApi,
  createCallMcpToolImplementation,
  extractA2uiMessages,
  parseA2uiMessages,
  readUiResourceUris,
  type McpClientResolver,
  type McpMessageProcessor,
  type McpToolClient,
} from './functions/callMcpTool.js';

export {JmespathApi, JmespathImplementation} from './functions/jmespath.js';
export {RegexCaptureApi, RegexCaptureImplementation} from './functions/regexCapture.js';
export {RegexReplaceApi, RegexReplaceImplementation} from './functions/regexReplace.js';
export {SplitApi, SplitImplementation} from './functions/split.js';
export {UpdateDataModelApi, UpdateDataModelImplementation} from './functions/updateDataModel.js';
export {isThenable} from './functions/common.js';

export * from './dynamic-value-strategy.js';
export {
  type V09DataBinding,
  type V09DynamicExpression,
  type V09FunctionCall,
  v09DynamicValueStrategy,
  V09DynamicValueStrategy,
} from './v0-9-dynamic-value-strategy.js';
export * from './v1-0-dynamic-value-strategy.js';
export * from './v1-0-mcp-catalog.js';
