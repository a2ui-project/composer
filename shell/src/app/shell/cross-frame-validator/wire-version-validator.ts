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

import type {A2uiProtocolVersion} from 'a2ui-bridge';
import type {TaggedLogger} from '../../debug/error-logger.service';

type A2uiWireProtocolVersion = A2uiProtocolVersion;

/**
 * Common strategy contract for versioned cross-frame wire validators.
 */
export interface A2uiWireVersionValidator {
  readonly version: A2uiWireProtocolVersion;

  /**
   * Validates a SEND_TO_SERVER payload against this protocol version's specification.
   *
   * @param payload The SEND_TO_SERVER payload to validate.
   * @param errors An optional array to collect validation error messages.
   * @param logger A logger to record validation messages to.
   * @returns `true` if valid, `false` otherwise.
   */
  validateSendToServer(
    payload: unknown,
    errors: string[] | undefined,
    logger: Pick<TaggedLogger, 'error' | 'warn'>,
  ): boolean;

  /**
   * Validates a RENDER_A2UI item against this protocol version's specification.
   *
   * @param item The single RENDER_A2UI item to validate.
   * @param errors An optional array to collect validation error messages.
   * @param logger A logger to record validation messages to.
   * @returns `true` if valid, `false` otherwise.
   */
  validateRenderItem(
    item: unknown,
    errors: string[] | undefined,
    logger: Pick<TaggedLogger, 'error' | 'warn'>,
  ): boolean;
}

/**
 * Records a validation error message to the logger and errors collection.
 */
export function recordError(
  errorMsg: string,
  errors: string[] | undefined,
  logger: Pick<TaggedLogger, 'error' | 'warn'>,
): void {
  logger.error(errorMsg);
  if (errors) {
    errors.push(errorMsg);
  }
}
