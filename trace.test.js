const test = require('node:test')
const assert = require('node:assert/strict')
const { valid, parse } = require('./trace')
test('targets', () => {
  for (const host of ['localhost', 'example.com', '127.0.0.1']) assert.ok(valid(host))
  for (const host of ['-h', '256.1.1.1', 'a;ls', 'https://example.com', '']) assert.ok(!valid(host))
})
test('Unix', () =>
  assert.deepEqual(parse(' 1  192.168.1.1  1.020 ms  *  2.2 ms'), {
    hop: '1',
    ips: ['192.168.1.1'],
    times: ['1.020', '*', '2.2'],
  }))
test('Windows', () =>
  assert.deepEqual(parse(' 2   <1 ms  1 ms  2 ms  10.0.0.1'), {
    hop: '2',
    ips: ['10.0.0.1'],
    times: ['<1', '1', '2'],
  }))
test('timeout', () => assert.deepEqual(parse(' 3 * * * 请求超时。').times, ['*', '*', '*']))
