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

const MAX_NODE_VISITS = 10_000;

interface VisitBudget {
  remaining: number;
}

/**
 * Checks whether an object property key is a prototype pollution vector.
 */
export function isPrototypePollutionKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

/**
 * Checks whether a value or any of its nested structures contains prototype
 * pollution keys ('__proto__', 'constructor', 'prototype'), non-plain object prototypes,
 * or nesting exceeding `maxDepth`.
 *
 * @param val The value to inspect.
 * @param maxDepth Maximum recursion depth to guard against circular or deeply nested structures.
 * @returns `true` if prototype pollution or excessive depth is detected, `false` otherwise.
 */
export function hasPrototypePollution(val: unknown, maxDepth = 64): boolean {
  return hasPrototypePollutionInternal(val, maxDepth, new WeakSet<object>(), {
    remaining: MAX_NODE_VISITS,
  });
}

function hasPrototypePollutionInternal(
  val: unknown,
  maxDepth: number,
  visited: WeakSet<object>,
  budget: VisitBudget,
): boolean {
  if (!val || typeof val !== 'object') {
    return false;
  }
  if (maxDepth <= 0 || budget.remaining <= 0 || visited.has(val)) {
    return true;
  }
  budget.remaining--;
  const expectedProto = Array.isArray(val) ? Array.prototype : Object.prototype;
  const proto = Object.getPrototypeOf(val);
  if (proto !== expectedProto && proto !== null) {
    return true;
  }
  visited.add(val);
  try {
    const record = val as Record<string, unknown>;
    for (const prop of Object.getOwnPropertyNames(val)) {
      if (isPrototypePollutionKey(prop)) {
        return true;
      }
      const child = record[prop];
      if (
        child &&
        typeof child === 'object' &&
        hasPrototypePollutionInternal(child, maxDepth - 1, visited, budget)
      ) {
        return true;
      }
    }
    return false;
  } finally {
    visited.delete(val);
  }
}

/**
 * Recursively creates a sanitized deep clone of an object or array, omitting any
 * prototype pollution keys ('__proto__', 'constructor', 'prototype').
 *
 * @param value The value to sanitize.
 * @param maxDepth Maximum recursion depth to guard against circular references.
 * @returns A sanitized copy of the input value.
 */
export function stripPrototypePollutionKeys<T>(value: T, maxDepth = 64): T {
  return stripPrototypePollutionKeysInternal(value, maxDepth, new WeakSet<object>(), {
    remaining: MAX_NODE_VISITS,
  });
}

function stripPrototypePollutionKeysInternal<T>(
  value: T,
  maxDepth: number,
  visited: WeakSet<object>,
  budget: VisitBudget,
): T {
  if (!value || typeof value !== 'object') {
    return value;
  }
  if (maxDepth <= 0 || budget.remaining <= 0 || visited.has(value)) {
    return (Array.isArray(value) ? [] : {}) as unknown as T;
  }
  budget.remaining--;
  visited.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map(item =>
        stripPrototypePollutionKeysInternal(item, maxDepth - 1, visited, budget),
      ) as unknown as T;
    }
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (isPrototypePollutionKey(key)) {
        continue;
      }
      result[key] = stripPrototypePollutionKeysInternal(val, maxDepth - 1, visited, budget);
    }
    return result as T;
  } finally {
    visited.delete(value);
  }
}
