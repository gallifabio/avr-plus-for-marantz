import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isPrivateAddress, isValidCommand, resolveTarget } from '../src/net-guard.js';

test('private address detection', () => {
  for (const ip of ['192.168.178.73', '10.1.2.3', '172.16.0.1', '172.31.255.255', '127.0.0.1', '::1', 'fd00::1']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '1.1.1.1', '2001:4860::8888']) {
    assert.equal(isPrivateAddress(ip), false, ip);
  }
});

test('target validation', async () => {
  assert.equal(await resolveTarget('192.168.1.10', 23), '192.168.1.10');
  await assert.rejects(resolveTarget('8.8.8.8', 23), /local network/);
  await assert.rejects(resolveTarget('192.168.1.10', 0), /port/);
  await assert.rejects(resolveTarget('bad host!', 23), /host/);
});

test('command validation', () => {
  assert.equal(isValidCommand('MV50'), true);
  assert.equal(isValidCommand('PSCINEMA EQ.ON'), true);
  assert.equal(isValidCommand('MV50\rPWSTANDBY'), false);
  assert.equal(isValidCommand(''), false);
  assert.equal(isValidCommand('x'.repeat(65)), false);
});
