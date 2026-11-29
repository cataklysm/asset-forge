import { expect, it } from 'vitest';
import { ApiError } from '../../src/renderer/src/api';
import { isGoneError } from '../../src/renderer/src/trash-request';

it('counts not_found and the trashed-project refusal as gone', () => {
  expect(isGoneError(new ApiError('not_found', 'The project does not exist'))).toBe(true);
  expect(isGoneError(new ApiError('invalid_operation', 'The project is in the trash'))).toBe(true);
});

it('does not count another refusal or a plain error as gone', () => {
  expect(isGoneError(new ApiError('invalid_operation', 'The asset is busy'))).toBe(false);
  expect(isGoneError(new ApiError('internal_error', 'The project is in the trash'))).toBe(false);
  expect(isGoneError(new Error('The project is in the trash'))).toBe(false);
});
