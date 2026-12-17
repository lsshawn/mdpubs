import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanReply } from './email-reply.ts';

test('keeps what was typed and drops the quote', () => {
	const mail =
		'Sounds good, do it.\n\nOn Tue, 1 Dec 2026 at 10:00, Ana <ana@x.com> wrote:\n> Can you check this?\n> Thanks';
	assert.equal(cleanReply(mail), 'Sounds good, do it.');
});

test('handles a wrapped "wrote:" line', () => {
	const mail = 'Yes.\n\nOn Tue, 1 Dec 2026 at 10:00, Ana Lee\n<ana@x.com> wrote:\n> hi';
	assert.equal(cleanReply(mail), 'Yes.');
});

test('drops the signature and Outlook headers', () => {
	assert.equal(cleanReply('Fine.\n-- \nAna\nCEO'), 'Fine.');
	assert.equal(cleanReply('Fine.\n\nFrom: Ana\nSent: Tuesday\nTo: you\n\nold text'), 'Fine.');
});

test('inline quotes are removed but replies between them stay', () => {
	assert.equal(cleanReply('> old\nAnswer\n> more old'), 'Answer');
});

test('caps the length', () => {
	assert.equal(cleanReply('a'.repeat(5000)).length, 4000);
});
