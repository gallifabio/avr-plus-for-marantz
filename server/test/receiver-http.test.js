import assert from 'node:assert/strict';
import { test } from 'node:test';
import { receiverCommandUrl } from '../src/receiver-http.js';

test('receiver HTTP command URL', () => {
  assert.equal(receiverCommandUrl('192.168.1.50', 'MVUP'), 'http://192.168.1.50:80/goform/formiPhoneAppDirect.xml?MVUP');
  assert.equal(
    receiverCommandUrl('192.168.1.50', 'PSCINEMA EQ.ON'),
    'http://192.168.1.50:80/goform/formiPhoneAppDirect.xml?PSCINEMA%20EQ.ON',
  );
  assert.equal(receiverCommandUrl('fd00::1', 'MV?'), 'http://[fd00::1]:80/goform/formiPhoneAppDirect.xml?MV%3F');
});
