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

import {describe, it, expect, vi, beforeEach, afterEach, type Mock} from 'vitest';
import {CrossFrameValidator, isCatalogHandshakeErrorPayload} from './cross-frame-validator';
import {PreviewBridgeMessageType, ThemePreference, stripPrototypePollutionKeys} from 'a2ui-bridge';

describe('CrossFrameValidator', () => {
  let mockLogger: {
    warn: Mock<(message: string, ...args: unknown[]) => void>;
    error: Mock<(message: string, ...args: unknown[]) => void>;
    info: Mock<(message: string, ...args: unknown[]) => void>;
    debug: Mock<(message: string, ...args: unknown[]) => void>;
  };

  beforeEach(() => {
    mockLogger = {
      warn: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('Envelope Validation', () => {
    it('rejects null message', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(null as never, undefined, mockLogger),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed message: message must be an object.',
      );
    });

    it('rejects non-object message', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage('message' as never, undefined, mockLogger),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed message: message must be an object.',
      );
    });

    it('rejects array message', () => {
      expect(CrossFrameValidator.validateOutgoingMessage([] as never, undefined, mockLogger)).toBe(
        false,
      );
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed message: message must be an object.',
      );
    });

    it('rejects missing type', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage({payload: {}} as never, undefined, mockLogger),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed message: type must be a non-empty string.',
      );
    });

    it('rejects non-string type', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage({type: 123} as never, undefined, mockLogger),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed message: type must be a non-empty string.',
      );
    });

    it('rejects empty string type', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage({type: '   '} as never, undefined, mockLogger),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed message: type must be a non-empty string.',
      );
    });
  });

  describe('GET_CATALOG', () => {
    it('accepts valid GET_CATALOG with no payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {type: PreviewBridgeMessageType.GET_CATALOG},
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts valid GET_CATALOG with undefined payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_CATALOG,
            payload: undefined,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts valid GET_CATALOG with null payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_CATALOG,
            payload: null,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts valid GET_CATALOG with object payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_CATALOG,
            payload: {},
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('rejects GET_CATALOG with primitive payload (string)', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_CATALOG,
            payload: 'invalid',
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for GET_CATALOG: must be an object, null, or undefined.',
      );
    });

    it('rejects GET_CATALOG with primitive payload (number)', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_CATALOG,
            payload: 123,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for GET_CATALOG: must be an object, null, or undefined.',
      );
    });

    it('rejects GET_CATALOG with array payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_CATALOG,
            payload: [],
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for GET_CATALOG: must be an object, null, or undefined.',
      );
    });
  });

  describe('GET_COMPONENT_USAGES', () => {
    it('accepts valid GET_COMPONENT_USAGES with no payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_COMPONENT_USAGES,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts valid GET_COMPONENT_USAGES with undefined payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_COMPONENT_USAGES,
            payload: undefined,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts valid GET_COMPONENT_USAGES with null payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_COMPONENT_USAGES,
            payload: null,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts valid GET_COMPONENT_USAGES with object payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_COMPONENT_USAGES,
            payload: {},
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('rejects GET_COMPONENT_USAGES with non-object payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_COMPONENT_USAGES,
            payload: 'invalid',
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for GET_COMPONENT_USAGES: must be an object, null, or undefined.',
      );
    });

    it('rejects GET_COMPONENT_USAGES with array payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_COMPONENT_USAGES,
            payload: [],
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for GET_COMPONENT_USAGES: must be an object, null, or undefined.',
      );
    });
  });

  describe('GET_DEMOS', () => {
    it('accepts valid GET_DEMOS with no payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_DEMOS,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts valid GET_DEMOS with undefined payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_DEMOS,
            payload: undefined,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts valid GET_DEMOS with null payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_DEMOS,
            payload: null,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts valid GET_DEMOS with object payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_DEMOS,
            payload: {},
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('rejects GET_DEMOS with non-object payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_DEMOS,
            payload: 'invalid',
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for GET_DEMOS: must be an object, null, or undefined.',
      );
    });

    it('rejects GET_DEMOS with array payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.GET_DEMOS,
            payload: [],
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for GET_DEMOS: must be an object, null, or undefined.',
      );
    });
  });

  describe('RENDER_A2UI', () => {
    it('rejects RENDER_A2UI with missing payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {type: PreviewBridgeMessageType.RENDER_A2UI},
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: must be an Array.',
      );
    });

    it('accepts RENDER_A2UI with empty array', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [],
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts RENDER_A2UI with valid createSurface', () => {
      const payload = [
        {
          version: 'v0.9',
          createSurface: {
            surfaceId: 'surface-1',
            catalogId: 'catalog-1',
            sendDataModel: true,
          },
        },
      ];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts RENDER_A2UI with valid updateComponents', () => {
      const payload = [
        {
          version: 'v0.9',
          updateComponents: {
            surfaceId: 'surface-1',
            components: [{component: 'button'}],
          },
        },
      ];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts RENDER_A2UI with valid updateDataModel', () => {
      const payload = [
        {
          version: 'v0.9',
          updateDataModel: {
            surfaceId: 'surface-1',
            path: 'user.name',
            value: 'Jetski',
          },
        },
      ];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts RENDER_A2UI with valid deleteSurface', () => {
      const payload = [
        {
          version: 'v0.9',
          deleteSurface: {
            surfaceId: 'surface-1',
          },
        },
      ];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts RENDER_A2UI with multiple valid items', () => {
      const payload = [
        {
          version: 'v0.9',
          createSurface: {
            surfaceId: 'surface-1',
            catalogId: 'cat-1',
          },
        },
        {
          version: 'v0.9',
          updateDataModel: {
            surfaceId: 'surface-2',
          },
        },
      ];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('rejects RENDER_A2UI with non-array payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: {},
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: must be an Array.',
      );
    });

    it('rejects RENDER_A2UI when an item is not an object', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: ['invalid'],
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: array items must be objects.',
      );
    });

    it('rejects RENDER_A2UI when an item is null', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [null],
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: array items must be objects.',
      );
    });

    it('rejects RENDER_A2UI when an item is an array', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [[]],
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: array items must be objects.',
      );
    });

    it('rejects RENDER_A2UI when an item lacks version v0.9 or 1.0', () => {
      const payload = [{updateComponents: {surfaceId: 's-1', components: []}}];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: array items must specify version "v0.9" or "1.0".',
      );
    });

    it('rejects RENDER_A2UI when an item specifies version "v1.0"', () => {
      const payload = [
        {
          version: 'v1.0',
          createSurface: {surfaceId: 's-1', catalogId: 'cat-1'},
        },
      ];
      const errors: string[] = [];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          errors,
          mockLogger,
        ),
      ).toBe(false);
      expect(errors).toContain(
        "Invalid wire message: A2UI v1.0 messages must specify version: '1.0' (got 'v1.0')",
      );
    });

    it('accepts RENDER_A2UI when an item specifies version "1.0"', () => {
      const payload = [
        {
          version: '1.0',
          createSurface: {surfaceId: 's-1', catalogId: 'cat-1'},
        },
      ];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
    });

    it('accepts GuestFrame NO_AGENT_CONNECTED rejection payload using agentFunctionResponse', () => {
      const payload = [
        {
          version: '1.0',
          agentFunctionResponse: {
            functionCallId: 'call-1',
            error: {
              code: 'NO_AGENT_CONNECTED',
              message: 'No agent is connected to handle agent function calls.',
            },
          },
        },
      ];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
    });

    it('rejects RENDER_A2UI when an item lacks any update property', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload: [{version: 'v0.9'}],
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: item must contain an update property (createSurface, updateComponents, updateDataModel, or deleteSurface).',
      );
    });

    it('rejects RENDER_A2UI when an item contains multiple update properties', () => {
      const payload = [
        {
          version: 'v0.9',
          createSurface: {
            surfaceId: 'surface-1',
            catalogId: 'cat-1',
          },
          deleteSurface: {
            surfaceId: 'surface-1',
          },
        },
      ];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: item must contain exactly one update property, but found: createSurface, deleteSurface.',
      );
    });

    it('rejects RENDER_A2UI when createSurface property is not an object', () => {
      const payload = [{version: 'v0.9', createSurface: 'invalid'}];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: createSurface property must be an object.',
      );
    });

    it('rejects RENDER_A2UI when createSurface lacks surfaceId', () => {
      const payload = [{version: 'v0.9', createSurface: {catalogId: 'cat-1'}}];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: createSurface must contain a valid surfaceId string.',
      );
    });

    it('rejects RENDER_A2UI when createSurface lacks catalogId', () => {
      const payload = [{version: 'v0.9', createSurface: {surfaceId: 's-1'}}];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: createSurface must contain a valid catalogId string.',
      );
    });

    it('rejects RENDER_A2UI when createSurface sendDataModel is not boolean', () => {
      const payload = [
        {
          version: 'v0.9',
          createSurface: {surfaceId: 's-1', catalogId: 'c-1', sendDataModel: 'true'},
        },
      ];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: createSurface sendDataModel must be a boolean if present.',
      );
    });

    it('rejects RENDER_A2UI when updateComponents lacks surfaceId', () => {
      const payload = [{version: 'v0.9', updateComponents: {components: []}}];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: updateComponents must contain a valid surfaceId string.',
      );
    });

    it('rejects RENDER_A2UI when updateComponents components is not an array', () => {
      const payload = [{version: 'v0.9', updateComponents: {surfaceId: 's-1', components: {}}}];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: updateComponents must contain a components Array.',
      );
    });

    it('rejects RENDER_A2UI when updateComponents components array items are not objects', () => {
      const payload = [
        {version: 'v0.9', updateComponents: {surfaceId: 's-1', components: ['invalid']}},
      ];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: updateComponents components array items must be objects.',
      );
    });

    it('rejects RENDER_A2UI when updateDataModel lacks surfaceId', () => {
      const payload = [{version: 'v0.9', updateDataModel: {path: 'user'}}];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: updateDataModel must contain a valid surfaceId string.',
      );
    });

    it('rejects RENDER_A2UI when updateDataModel path is not a string', () => {
      const payload = [{version: 'v0.9', updateDataModel: {surfaceId: 's-1', path: 123}}];
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.RENDER_A2UI,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: updateDataModel path must be a string if present.',
      );
    });
  });

  describe('SET_BLOCKING_STATE', () => {
    it('accepts valid SET_BLOCKING_STATE payload', () => {
      const payload = {blocked: true, message: 'Processing...'};
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.SET_BLOCKING_STATE,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts valid SET_BLOCKING_STATE payload without optional message', () => {
      const payload = {blocked: false};
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.SET_BLOCKING_STATE,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('rejects SET_BLOCKING_STATE with missing payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.SET_BLOCKING_STATE,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for SET_BLOCKING_STATE: must be an object.',
      );
    });

    it('rejects SET_BLOCKING_STATE with array payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.SET_BLOCKING_STATE,
            payload: [],
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for SET_BLOCKING_STATE: must be an object.',
      );
    });

    it('rejects SET_BLOCKING_STATE missing blocked', () => {
      const payload = {message: 'Processing...'};
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.SET_BLOCKING_STATE,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for SET_BLOCKING_STATE: must contain boolean property blocked.',
      );
    });

    it('rejects SET_BLOCKING_STATE with non-string message', () => {
      const payload = {blocked: true, message: 123};
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.SET_BLOCKING_STATE,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for SET_BLOCKING_STATE: message property must be a string if present.',
      );
    });
  });

  describe('SET_THEME', () => {
    it('accepts valid SET_THEME payload with theme light', () => {
      const payload = {theme: ThemePreference.LIGHT};
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.SET_THEME,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts valid SET_THEME payload with theme dark', () => {
      const payload = {theme: ThemePreference.DARK};
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.SET_THEME,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('rejects SET_THEME with missing payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.SET_THEME,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for SET_THEME: must be an object.',
      );
    });

    it('rejects SET_THEME with non-object payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.SET_THEME,
            payload: 'light',
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for SET_THEME: must be an object.',
      );
    });

    it('rejects SET_THEME with invalid theme value', () => {
      const payload = {theme: 'blue'};
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.SET_THEME,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith('Invalid theme preference mode: blue');
    });
  });

  describe('DATA_MODEL_CHANGE', () => {
    it('accepts valid DATA_MODEL_CHANGE payload', () => {
      const payload = {
        updateDataModel: {
          surfaceId: 'surface-1',
          path: 'user.name',
          value: 'Jetski',
        },
      };
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('rejects DATA_MODEL_CHANGE with missing payload', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for DATA_MODEL_CHANGE: must be an object.',
      );
    });

    it('rejects DATA_MODEL_CHANGE missing updateDataModel', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
            payload: {},
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for DATA_MODEL_CHANGE: must contain an updateDataModel object.',
      );
    });

    it('rejects DATA_MODEL_CHANGE with malformed updateDataModel', () => {
      const payload = {updateDataModel: {path: 'user'}};
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.DATA_MODEL_CHANGE,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for DATA_MODEL_CHANGE: updateDataModel must contain a valid surfaceId string.',
      );
    });
  });

  describe('SURFACE_RESIZE (Incoming)', () => {
    it('accepts valid SURFACE_RESIZE payload with height and width', () => {
      const payload = {height: 400, width: 600};
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.SURFACE_RESIZE,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts valid SURFACE_RESIZE payload without width', () => {
      const payload = {height: 350};
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.SURFACE_RESIZE,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('rejects SURFACE_RESIZE with missing payload', () => {
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.SURFACE_RESIZE,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for SURFACE_RESIZE: must be an object.',
      );
    });

    it('rejects SURFACE_RESIZE when payload is an array', () => {
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.SURFACE_RESIZE,
            payload: [],
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for SURFACE_RESIZE: must be an object.',
      );
    });

    it('rejects SURFACE_RESIZE when height is not a number', () => {
      const payload = {height: '400px'};
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.SURFACE_RESIZE,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for SURFACE_RESIZE: must contain number property height.',
      );
    });

    it('rejects SURFACE_RESIZE when height is NaN, Infinity, negative, or exceeds maximum', () => {
      for (const invalidVal of [NaN, Infinity, -1, 20001]) {
        expect(
          CrossFrameValidator.validateIncomingMessage(
            {
              type: PreviewBridgeMessageType.SURFACE_RESIZE,
              payload: {height: invalidVal},
            },
            undefined,
            mockLogger,
          ),
        ).toBe(false);
        expect(mockLogger.error).toHaveBeenCalledWith(
          'Malformed payload for SURFACE_RESIZE: must contain number property height.',
        );
      }
    });

    it('rejects a non-boolean content-ready marker', () => {
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.SURFACE_RESIZE,
            payload: {height: 200, contentReady: 'true'},
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
    });

    it('accepts either content-ready state', () => {
      for (const contentReady of [false, true]) {
        expect(
          CrossFrameValidator.validateIncomingMessage(
            {
              type: PreviewBridgeMessageType.SURFACE_RESIZE,
              payload: {height: 200, contentReady},
            },
            undefined,
            mockLogger,
          ),
        ).toBe(true);
      }
    });

    it('rejects SURFACE_RESIZE when width is not a number', () => {
      const payload = {height: 400, width: '100%'};
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.SURFACE_RESIZE,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for SURFACE_RESIZE: width property must be a number if present.',
      );
    });

    it('rejects SURFACE_RESIZE when width is NaN, Infinity, negative, or exceeds maximum', () => {
      for (const invalidVal of [NaN, Infinity, -1, 20001]) {
        expect(
          CrossFrameValidator.validateIncomingMessage(
            {
              type: PreviewBridgeMessageType.SURFACE_RESIZE,
              payload: {height: 400, width: invalidVal},
            },
            undefined,
            mockLogger,
          ),
        ).toBe(false);
        expect(mockLogger.error).toHaveBeenCalledWith(
          'Malformed payload for SURFACE_RESIZE: width property must be a number if present.',
        );
      }
    });
  });

  describe('Unrecognized Message Types', () => {
    it('logs warning and returns true for unrecognized message type', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {type: 'UNKNOWN_EVENT', payload: 123},
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.warn).toHaveBeenCalledWith('Unrecognized message type: UNKNOWN_EVENT');
      expect(mockLogger.error).not.toHaveBeenCalled();
    });
  });

  describe('Error Accumulator', () => {
    it('populates the errors array when provided upon validation failure', () => {
      const errors: string[] = [];
      const result = CrossFrameValidator.validateOutgoingMessage(
        {
          type: PreviewBridgeMessageType.RENDER_A2UI,
          payload: [{version: 'v0.8'}],
        },
        errors,
        mockLogger,
      );

      expect(result).toBe(false);
      expect(errors.length).toBe(1);
      expect(errors[0]).toBe(
        'Malformed payload for RENDER_A2UI: array items must specify version "v0.9" or "1.0".',
      );
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed payload for RENDER_A2UI: array items must specify version "v0.9" or "1.0".',
      );
    });

    it('leaves errors array empty when validation succeeds', () => {
      const errors: string[] = [];
      const result = CrossFrameValidator.validateOutgoingMessage(
        {
          type: PreviewBridgeMessageType.RENDER_A2UI,
          payload: [
            {
              version: 'v0.9',
              createSurface: {surfaceId: 'surface-1', catalogId: 'catalog-1'},
            },
          ],
        },
        errors,
        mockLogger,
      );

      expect(result).toBe(true);
      expect(errors).toEqual([]);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('validates MCP_REQUEST payloads and rejects malformed payloads', () => {
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.MCP_REQUEST,
            payload: {
              requestId: 'req-1',
              toolName: 'read_file',
            },
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);

      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.MCP_REQUEST,
            payload: null,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.MCP_REQUEST,
            payload: {
              requestId: '',
              toolName: 'read_file',
            },
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {
            type: PreviewBridgeMessageType.MCP_REQUEST,
            payload: {
              requestId: 'req-1',
              toolName: '   ',
            },
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
    });
  });

  describe('HIGHLIGHT_COMPONENT', () => {
    function validateHighlight(payload: unknown): boolean {
      return CrossFrameValidator.validateOutgoingMessage(
        {type: PreviewBridgeMessageType.HIGHLIGHT_COMPONENT, payload},
        undefined,
        mockLogger,
      );
    }

    it('accepts valid HIGHLIGHT_COMPONENT payloads with component and label', () => {
      expect(validateHighlight({surfaceId: 's1', componentId: 'root', label: 'Column #root'})).toBe(
        true,
      );
      expect(mockLogger.error).not.toHaveBeenCalled();
      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it('accepts valid HIGHLIGHT_COMPONENT clear payloads with null ids', () => {
      expect(validateHighlight({surfaceId: null, componentId: null})).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it.each<[string, unknown, string]>([
      ['null payload', null, 'Malformed payload for HIGHLIGHT_COMPONENT: must be an object.'],
      ['array payload', [], 'Malformed payload for HIGHLIGHT_COMPONENT: must be an object.'],
      [
        'non-string surfaceId',
        {surfaceId: 123, componentId: 'root'},
        'Malformed payload for HIGHLIGHT_COMPONENT: surfaceId must be a non-empty string or null.',
      ],
      [
        'empty surfaceId',
        {surfaceId: '', componentId: 'root'},
        'Malformed payload for HIGHLIGHT_COMPONENT: surfaceId must be a non-empty string or null.',
      ],
      [
        'whitespace-only surfaceId',
        {surfaceId: '   ', componentId: 'root'},
        'Malformed payload for HIGHLIGHT_COMPONENT: surfaceId must be a non-empty string or null.',
      ],
      [
        'undefined componentId',
        {surfaceId: 's1', componentId: undefined},
        'Malformed payload for HIGHLIGHT_COMPONENT: componentId must be a non-empty string or null.',
      ],
      [
        'empty componentId',
        {surfaceId: 's1', componentId: ''},
        'Malformed payload for HIGHLIGHT_COMPONENT: componentId must be a non-empty string or null.',
      ],
      [
        'whitespace-only componentId',
        {surfaceId: 's1', componentId: ' \t '},
        'Malformed payload for HIGHLIGHT_COMPONENT: componentId must be a non-empty string or null.',
      ],
      [
        'half-null componentId',
        {surfaceId: 's1', componentId: null},
        'Malformed payload for HIGHLIGHT_COMPONENT: surfaceId and componentId must both be non-empty strings or both be null.',
      ],
      [
        'half-null surfaceId',
        {surfaceId: null, componentId: 'root'},
        'Malformed payload for HIGHLIGHT_COMPONENT: surfaceId and componentId must both be non-empty strings or both be null.',
      ],
      [
        'non-string label',
        {surfaceId: 's1', componentId: 'root', label: 42},
        'Malformed payload for HIGHLIGHT_COMPONENT: label must be a string if present.',
      ],
    ])('rejects HIGHLIGHT_COMPONENT with %s', (_caseName, payload, expectedError) => {
      expect(validateHighlight(payload)).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(expectedError);
    });
  });

  describe('Custom Logger Integration', () => {
    it('routes error messages to custom logger when provided to validateOutgoingMessage', () => {
      const customLogger = {error: vi.fn(), warn: vi.fn()};
      expect(CrossFrameValidator.validateOutgoingMessage(null, undefined, customLogger)).toBe(
        false,
      );
      expect(customLogger.error).toHaveBeenCalledWith(
        'Malformed message: message must be an object.',
      );
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('routes warn messages to custom logger for unrecognized message type', () => {
      const customLogger = {error: vi.fn(), warn: vi.fn()};
      expect(
        CrossFrameValidator.validateOutgoingMessage(
          {type: 'UNRECOGNIZED_TYPE'},
          undefined,
          customLogger,
        ),
      ).toBe(true);
      expect(customLogger.warn).toHaveBeenCalledWith(
        'Unrecognized message type: UNRECOGNIZED_TYPE',
      );
      expect(mockLogger.warn).not.toHaveBeenCalled();
    });

    it('routes error messages to custom logger when provided to validateIncomingMessage', () => {
      const customLogger = {error: vi.fn(), warn: vi.fn()};
      expect(CrossFrameValidator.validateIncomingMessage(null, undefined, customLogger)).toBe(
        false,
      );
      expect(customLogger.error).toHaveBeenCalledWith(
        'Malformed message: message must be an object.',
      );
      expect(mockLogger.error).not.toHaveBeenCalled();
    });
  });

  describe('A2UI_CATALOG (Incoming)', () => {
    it('accepts valid flat catalog payload', () => {
      const payload = {
        catalogId: 'test-catalog',
        title: 'Test Catalog',
        components: {
          button: {component: 'button'},
        },
      };
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts valid handshake payload with catalog and catalogs array', () => {
      const payload = {
        catalog: {catalogId: 'primary-cat', components: {}},
        catalogs: [
          {catalogId: 'cat-1', components: {}},
          {catalogId: 'cat-2', components: {}},
        ],
      };
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
      expect(mockLogger.error).not.toHaveBeenCalled();
    });

    it('accepts empty or null settled catalog responses', () => {
      for (const payload of [null, undefined, {}, {catalog: null}, {catalog: {}}]) {
        expect(
          CrossFrameValidator.validateIncomingMessage(
            {
              type: PreviewBridgeMessageType.A2UI_CATALOG,
              payload,
            },
            undefined,
            mockLogger,
          ),
        ).toBe(true);
      }
    });

    it('accepts handshake error payload', () => {
      const payload = {
        error: {message: 'Catalog build failed'},
      };
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
    });

    it('rejects handshake error payload with non-string message', () => {
      const payload = {
        error: {message: null},
        catalogs: [null],
      };
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Malformed error in A2UI_CATALOG: must match { error: { message?: string } }.',
      );
    });

    it('rejects primitive non-object payload for A2UI_CATALOG', () => {
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload: 'invalid-string',
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalled();
    });

    it('rejects array payload for A2UI_CATALOG', () => {
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload: ['invalid'],
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
    });

    it('rejects catalogs property when it is not an array', () => {
      const payload = {
        catalog: {catalogId: 'cat-1'},
        catalogs: 'not-an-array',
      };
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
    });

    it('rejects catalogs entries that are not objects', () => {
      const payload = {
        catalogs: ['not-an-object'],
      };
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
    });

    it('rejects prototype pollution in catalog payloads', () => {
      const payload = JSON.parse('{"catalogId":"safe","__proto__":{"polluted":true}}');
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.A2UI_CATALOG,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
    });
  });

  describe('SEND_TO_SERVER (Incoming & Delegation)', () => {
    it('rejects v1.0 wire message with version "v1.0"', () => {
      const payload = {
        version: 'v1.0',
        action: {name: 'submit', userMessage: 'Submitting'},
      };
      const errors: string[] = [];
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.SEND_TO_SERVER,
            payload,
          },
          errors,
          mockLogger,
        ),
      ).toBe(false);
      expect(errors).toContain(
        "Invalid wire message: A2UI v1.0 messages must specify version: '1.0' (got 'v1.0')",
      );
    });

    it('delegates version "1.0" payload to V10WireValidator', () => {
      const payload = {
        version: '1.0',
        callAgentFunction: {
          surfaceId: 's1',
          functionCallId: 'fn-1',
          call: 'doSomething',
        },
      };
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.SEND_TO_SERVER,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
    });

    it('delegates v0.9 payload to V09WireValidator', () => {
      const payload = {
        version: 'v0.9',
        action: {name: 'click'},
      };
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.SEND_TO_SERVER,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
    });

    it('delegates omitted version to V09WireValidator by default', () => {
      const payload = {
        action: {name: 'click'},
      };
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.SEND_TO_SERVER,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);
    });

    it('rejects unsupported version strings', () => {
      const payload = {
        version: 'v9.9',
        action: {name: 'click'},
      };
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.SEND_TO_SERVER,
            payload,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
      expect(mockLogger.error).toHaveBeenCalledWith(expect.stringContaining('v9.9'));
    });

    it('rejects null or non-object SEND_TO_SERVER payload', () => {
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.SEND_TO_SERVER,
            payload: null,
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);

      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.SEND_TO_SERVER,
            payload: 'invalid',
          },
          undefined,
          mockLogger,
        ),
      ).toBe(false);
    });

    it('validates incoming MCP_REQUEST payloads and rejects null, primitive, and malformed payloads', () => {
      expect(
        CrossFrameValidator.validateIncomingMessage(
          {
            type: PreviewBridgeMessageType.MCP_REQUEST,
            payload: {requestId: 'req-1', toolName: 'read_file', args: {path: '/'}},
          },
          undefined,
          mockLogger,
        ),
      ).toBe(true);

      for (const badPayload of [
        null,
        'bad',
        {requestId: '', toolName: 'read_file'},
        {requestId: 'req-1', toolName: '   '},
        {requestId: 'req-1', toolName: 'read_file', args: 'not-an-object'},
      ]) {
        expect(
          CrossFrameValidator.validateIncomingMessage(
            {
              type: PreviewBridgeMessageType.MCP_REQUEST,
              payload: badPayload,
            },
            undefined,
            mockLogger,
          ),
        ).toBe(false);
      }
    });
  });

  describe('stripPrototypePollutionKeys', () => {
    it('strips prototype pollution keys beyond depth 20 up to default maxDepth 64 and returns empty containers at maxDepth <= 0', () => {
      // Build depth 25 object containing polluted key at leaf
      const deep: Record<string, unknown> = {};
      let cursor = deep;
      for (let i = 0; i < 25; i++) {
        const next: Record<string, unknown> = {};
        cursor[`level${i}`] = next;
        cursor = next;
      }
      Object.defineProperty(cursor, 'constructor', {
        value: {polluted: true},
        enumerable: true,
        configurable: true,
      });
      cursor['safe'] = 'ok';

      const sanitized = stripPrototypePollutionKeys(deep);
      let out: Record<string, unknown> = sanitized;
      for (let i = 0; i < 25; i++) {
        out = out[`level${i}`] as Record<string, unknown>;
      }
      expect(out['safe']).toBe('ok');
      expect(Object.prototype.hasOwnProperty.call(out, 'constructor')).toBe(false);

      // When maxDepth <= 0, containers are truncated to empty object/array instead of returning unsanitized input
      const pollutedObj = JSON.parse('{"__proto__": {"admin": true}, "a": 1}');
      expect(stripPrototypePollutionKeys(pollutedObj, 0)).toEqual({});
      expect(stripPrototypePollutionKeys([pollutedObj], 0)).toEqual([]);
    });

    it('fails closed on cyclic objects and arrays without throwing RangeError', () => {
      const cyclicObj: Record<string, unknown> = {safe: 'ok'};
      cyclicObj['self'] = cyclicObj;
      expect(stripPrototypePollutionKeys(cyclicObj)).toEqual({safe: 'ok', self: {}});

      const cyclicArr: unknown[] = ['ok'];
      cyclicArr.push(cyclicArr);
      expect(stripPrototypePollutionKeys(cyclicArr)).toEqual(['ok', []]);
    });

    it('sanitizes small legitimate shared-reference objects across all branches', () => {
      const shared = JSON.parse('{"ok": 1, "__proto__": {"polluted": true}}') as Record<
        string,
        unknown
      >;
      const sanitized = stripPrototypePollutionKeys({first: shared, second: shared});
      expect(sanitized).toEqual({first: {ok: 1}, second: {ok: 1}});
    });

    it('fails closed immediately on compact depth-40 binary DAG when node budget is exhausted', () => {
      let x: unknown = {ok: 1};
      for (let i = 0; i < 40; i++) {
        x = [x, x];
      }
      const sanitized = stripPrototypePollutionKeys(x);
      expect(Array.isArray(sanitized)).toBe(true);
    });
  });
});

describe('isCatalogHandshakeErrorPayload', () => {
  it('accepts valid handshake error payloads', () => {
    expect(isCatalogHandshakeErrorPayload({error: {message: 'catalog failed'}})).toBe(true);
    expect(isCatalogHandshakeErrorPayload({error: {}})).toBe(true);
    expect(isCatalogHandshakeErrorPayload({error: {message: undefined}})).toBe(true);
  });

  it('rejects invalid or non-matching error payloads', () => {
    expect(isCatalogHandshakeErrorPayload(null)).toBe(false);
    expect(isCatalogHandshakeErrorPayload(undefined)).toBe(false);
    expect(isCatalogHandshakeErrorPayload('string')).toBe(false);
    expect(isCatalogHandshakeErrorPayload(123)).toBe(false);
    expect(isCatalogHandshakeErrorPayload([])).toBe(false);
    expect(isCatalogHandshakeErrorPayload({})).toBe(false);
    expect(isCatalogHandshakeErrorPayload({error: null})).toBe(false);
    expect(isCatalogHandshakeErrorPayload({error: 'failed'})).toBe(false);
    expect(isCatalogHandshakeErrorPayload({error: []})).toBe(false);
    expect(isCatalogHandshakeErrorPayload({error: {message: 123}})).toBe(false);
  });

  it('rejects payloads with prototype pollution', () => {
    const polluted = JSON.parse('{"error": {}, "__proto__": {"polluted": true}}');
    expect(isCatalogHandshakeErrorPayload(polluted)).toBe(false);

    const pollutedChild = JSON.parse(
      '{"error":{"message":"bad","__proto__":{"polluted":true}}}',
    ) as unknown;
    expect(isCatalogHandshakeErrorPayload(pollutedChild)).toBe(false);
  });
});
