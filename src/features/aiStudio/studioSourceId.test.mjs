import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { studioSourceId } from './studioSourceId.ts';

test('HTTP fallback matches SHA-256 IDs including Unicode and block boundaries', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined });
  try {
    for (const input of ['', 'abc', '创作台：客厅', ...[55,56,63,64,65,200].map(n => 'a'.repeat(n)), 'studio-project:2ae86d5c-20c4-4431-bf44-3080c163e942:24ae1da3-85aa-4be4-86cd-c0a401754fc3']) {
      const bytes = createHash('sha256').update(input).digest().subarray(0,16);
      bytes[6] = (bytes[6] & 15) | 80; bytes[8] = (bytes[8] & 63) | 128;
      const hex=bytes.toString('hex');
      assert.equal(await studioSourceId(input),`${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`);
    }
  } finally { Object.defineProperty(globalThis,'crypto',original); }
});
