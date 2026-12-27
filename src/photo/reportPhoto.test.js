import test from 'node:test';
import assert from 'node:assert/strict';
import { maxCompressedPhotoBytes, validateReportPhoto } from './reportPhoto.js';

test('accepts only JPEG and PNG photos within the raw browser limit', () => {
  assert.throws(() => validateReportPhoto({ type: 'image/gif', size: 100 }), /JPEG or PNG/);
  assert.throws(() => validateReportPhoto({ type: 'image/jpeg', size: 0 }), /1 byte and 15 MiB/);
  assert.throws(() => validateReportPhoto({ type: 'image/png', size: 16 * 1024 * 1024 }), /1 byte and 15 MiB/);
  const file = { type: 'image/jpeg', size: 1024 };
  assert.equal(validateReportPhoto(file), file);
  assert.equal(maxCompressedPhotoBytes, 1024 * 1024);
});
