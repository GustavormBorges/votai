import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTrashed, decodeFields } from '../worker/votai-push.js';

// no REST do Firestore, null vem como { nullValue: null } (truthy em JS): a sala restaurada não pode contar como lixeira
test('worker: sala restaurada ({nullValue}) ou antiga (sem o campo) não está na lixeira', () => {
  assert.equal(isTrashed(decodeFields({ trashedAt: { nullValue: null } })), false);
  assert.equal(isTrashed(decodeFields({ status: { stringValue: 'voting' } })), false);
});
test('worker: timestampValue marca a sala como na lixeira', () => {
  assert.equal(isTrashed(decodeFields({ trashedAt: { timestampValue: '2026-12-20T10:00:00Z' } })), true);
});
