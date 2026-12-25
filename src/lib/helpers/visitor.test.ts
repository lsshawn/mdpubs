import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Counter, networkOf } from './visitor.ts';

test('networkOf keeps IPv4 and cuts IPv6 to its /64', () => {
	assert.equal(networkOf('203.0.113.7'), '203.0.113.7');
	assert.equal(networkOf('::ffff:203.0.113.7'), '203.0.113.7');
	assert.equal(networkOf('2001:db8:1:2:3:4:5:6'), '2001:db8:1:2');
	assert.equal(networkOf('2001:0db8:0001:0002::9'), '2001:db8:1:2');
	assert.equal(networkOf('2001:db8::1'), '2001:db8:0:0');
	assert.notEqual(networkOf('2001:db8:1:2::1'), networkOf('2001:db8:1:3::1'));
});

test('Counter stops at the limit, per key, and opens again after the window', () => {
	const c = new Counter();
	const hits = Array.from({ length: 4 }, () => c.hit('a', 3, 60_000, 1000));
	assert.deepEqual(hits, [0, 0, 0, 60]);
	assert.equal(c.hit('b', 3, 60_000, 1000), 0);
	assert.equal(c.hit('a', 3, 60_000, 61_000), 0);
});
