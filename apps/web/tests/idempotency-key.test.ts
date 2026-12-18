import assert from 'node:assert/strict';
import test from 'node:test';
import { asciiIdemKey } from '../src/api.ts';

test('asciiIdemKey produces deterministic pure-ASCII keys <= 64 chars even for Chinese cardIds and long payloads', () => {
  const chineseCards = [
    '钻:康康:EDG-2027-冠军限定版',
    '金:球球:EDG-经典皮肤',
    '银:顺顺:BLG-常规赛卡',
    '铜:阿伟:FPX-基础卡',
    '钻:Aspas:MIBR-全球冠军赛',
  ];
  const raw = `season-1234567890-abcdef:s3:${chineseCards.join(',')}:${'很长的中文载荷'.repeat(30)}`;

  const key1 = asciiIdemKey('transfer', raw);
  const key2 = asciiIdemKey('transfer', raw);
  const keyDiff = asciiIdemKey('transfer', `${raw}:x`);

  assert.equal(key1, key2);
  assert.notEqual(key1, keyDiff);
  assert.ok(key1.length <= 64, `expected <= 64 chars, got ${key1.length}`);
  assert.match(key1, /^[\x20-\x7E]+$/, `expected pure ASCII, got ${key1}`);
  assert.ok(key1.startsWith('transfer-'));
});

test('asciiIdemKey sanitizes non-ASCII prefix characters', () => {
  const key = asciiIdemKey('转会/prep!@#', 'payload-中文');
  assert.match(key, /^[\x20-\x7E]+$/);
  assert.ok(key.length <= 64);
});
