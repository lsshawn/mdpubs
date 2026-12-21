import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
	cleanEvents,
	cleanUrl,
	signature,
	signatureHeaders,
	verifySignature,
	wants
} from './webhook.ts';

test('no events, or "*", means every event', () => {
	assert.deepEqual(cleanEvents(undefined), ['*']);
	assert.deepEqual(cleanEvents([]), ['*']);
	assert.deepEqual(cleanEvents(['comment.created', '*']), ['*']);
});

test('an unknown event name is refused', () => {
	const r = cleanEvents(['comment.created', 'comment.liked']);
	assert.ok('error' in r && r.error.includes('comment.liked'));
});

test('only https, or http to localhost', () => {
	assert.equal(cleanUrl('https://hooks.example.com/x'), 'https://hooks.example.com/x');
	assert.equal(cleanUrl('http://localhost:8644/hook'), 'http://localhost:8644/hook');
	assert.ok(typeof cleanUrl('http://example.com/x') === 'object');
	assert.ok(typeof cleanUrl('ftp://x') === 'object');
});

test('a hook gets the events it named, on notes with its tag', () => {
	const hook = { events: ['comment.created'], tag: 'cgpt-json-aisr-7' };
	assert.equal(wants(hook, 'comment.created', ['CGPT-JSON-AISR-7']), true);
	assert.equal(wants(hook, 'comment.resolved', ['cgpt-json-aisr-7']), false);
	assert.equal(wants(hook, 'comment.created', ['other']), false);
	assert.equal(wants({ events: ['*'], tag: null }, 'note.updated', []), true);
});

test('a signature checks out, and fails when the body, secret or time is off', () => {
	const body = '{"event":"comment.created"}';
	const header = signature('s3cret', 1_000_000, body);
	assert.equal(verifySignature('s3cret', header, body, 1_000_010), true);
	assert.equal(verifySignature('s3cret', header, body + ' ', 1_000_010), false);
	assert.equal(verifySignature('other', header, body, 1_000_010), false);
	assert.equal(verifySignature('s3cret', header, body, 1_000_000 + 301), false);
	assert.equal(verifySignature('s3cret', null, body, 1_000_010), false);
});

test('the headers also carry the generic V2 pair, so a receiver such as Hermes checks them itself', () => {
	const body = '{"event":"comment.created"}';
	const h = signatureHeaders('s3cret', 1_000_000, body);
	assert.equal(h['x-mdpubs-signature'], signature('s3cret', 1_000_000, body));
	assert.equal(h['x-webhook-timestamp'], '1000000');
	// Hermes checks hex HMAC-SHA256 of "<timestamp>.<body>" against X-Webhook-Signature-V2.
	const want = createHmac('sha256', 's3cret').update(`1000000.${body}`).digest('hex');
	assert.equal(h['x-webhook-signature-v2'], want);
});
