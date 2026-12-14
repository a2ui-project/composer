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
 * TODO: Replace this file with imports from `@a2ui/mcp-catalog/v0_9` once published to NPM.
 */

import {
  A2uiExpressionError,
  createFunctionImplementation,
  type FunctionImplementation,
} from '@a2ui/web_core/v0_9';
import {z} from 'zod/v3';

import {isPrototypePollutionKey} from '../../prototype-pollution.js';
import {type DynamicValueStrategy, resolveDynamicValueDeep} from '../dynamic-value-strategy.js';
import {asyncable, type FunctionApiDefinition, withSettledArgs} from './common.js';

/** Function API definition for `updateDataModel`. */
export const UpdateDataModelApi: FunctionApiDefinition = {
  name: 'updateDataModel',
  returnType: 'any',
  // Computed keys keep argument names stable under Closure Compiler property renaming (payloads
  // and `validateFunctionArgs` refer to them by their literal string names) without needing
  // `prettier-ignore` to stop the formatter from unquoting them.
  schema: z.object({
    ['updates']: asyncable(z.any()).describe(
      'An object mapping data model paths to the values to write (e.g., {"/entries": [...], "/title": "Home"}). Paths starting with "/" are absolute; relative paths resolve against the current data context.',
    ),
  }) as unknown as FunctionApiDefinition['schema'],
};

/**
 * Writes multiple path-value pairs to the surface data model.
 *
 * Ignores `null` or `undefined` updates without throwing an error.
 *
 * @throws A2uiExpressionError if `updates` is not a plain object, `null`, or `undefined`.
 */
/**
 * Creates an updateDataModel function implementation optionally bound to a specific DynamicValueStrategy.
 */
export function createUpdateDataModelImplementation(
  strategy?: DynamicValueStrategy,
): FunctionImplementation {
  return createFunctionImplementation(
    UpdateDataModelApi as Parameters<typeof createFunctionImplementation>[0],
    (args, context) => {
      const requested = resolveDynamicValueDeep<unknown>(args['updates'], context, 0, strategy);
      // Computed keys keep these argument names stable under Closure Compiler property renaming.
      const unsettled = {['updates']: requested};
      return withSettledArgs(unsettled, settled => {
        const updates = settled['updates'];
        if (updates === null || updates === undefined) {
          return;
        }
        if (typeof updates !== 'object' || Array.isArray(updates)) {
          const kind = Array.isArray(updates) ? 'an array' : `a ${typeof updates}`;
          throw new A2uiExpressionError(
            `updateDataModel expects an object of data model paths, got ${kind}.`,
            'updateDataModel',
          );
        }
        for (const [path, value] of Object.entries(updates as Record<string, unknown>)) {
          if (
            isPrototypePollutionKey(path) ||
            path.split('/').some(segment => isPrototypePollutionKey(segment))
          ) {
            throw new A2uiExpressionError(
              `updateDataModel forbids prototype pollution key in path "${path}".`,
              'updateDataModel',
            );
          }
          // Clone objects and arrays to prevent mutations from affecting cached tool results.
          context.set(
            path,
            typeof value === 'object' && value !== null ? structuredClone(value) : value,
          );
        }
      });
    },
  );
}

export const UpdateDataModelImplementation: FunctionImplementation =
  createUpdateDataModelImplementation();
