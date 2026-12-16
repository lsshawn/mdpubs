import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { actorEmails, describeSignEvents, type RawSignEvent } from './sign-audit.ts';

const H = 'hash1';

describe('describeSignEvents', () => {
	it('names an old signer (no email, no name in detail) from the void that followed', () => {
		const events: RawSignEvent[] = [
			{ action: 'request_created', signerEmail: null, contentHash: H, detail: null },
			{ action: 'signed', signerEmail: '', contentHash: H, detail: null },
			{
				action: 'signature_voided',
				signerEmail: '',
				contentHash: H,
				detail:
					'Signature by Dr. Matthew Wong (slot 0) voided by owner@example.com — signing reopened. Reason: Passport number added.'
			},
			{
				action: 'request_voided',
				signerEmail: null,
				contentHash: H,
				detail: 'All signatures voided; the document is unlocked and open for signing again.'
			}
		];
		assert.deepEqual(actorEmails(events), ['owner@example.com']);
		const out = describeSignEvents(events, [], new Map([['owner@example.com', 'Shawn']]), false);
		assert.deepEqual(
			out.map((o) => o.summary),
			[
				'Signing started',
				'Dr. Matthew Wong signed',
				"Shawn removed Dr. Matthew Wong's signature",
				'Signing started over. The document can be changed and signed again.'
			]
		);
		assert.deepEqual(out[2].reason, 'Passport number added.');
	});

	it('uses the name in new signed events, and hides an unknown actor email from non-owners', () => {
		const events: RawSignEvent[] = [
			{ action: 'signed', signerEmail: '', contentHash: H, detail: 'Signed by Vo Van Hoa' },
			{
				action: 'signature_voided',
				signerEmail: 'rio@example.com',
				contentHash: H,
				detail:
					'Signature by Rio <rio@example.com> (slot 1) voided by x@example.com — signing reopened.'
			},
			{ action: 'completed', signerEmail: null, contentHash: H, detail: null }
		];
		const out = describeSignEvents(events, [], new Map(), false);
		assert.deepEqual(out[0].summary, 'Vo Van Hoa signed');
		assert.deepEqual(out[1], {
			summary: "The document owner removed Rio's signature",
			reason: null
		});
		assert.deepEqual(out[2].summary, 'Everyone has signed. The document is complete.');
		assert.deepEqual(
			describeSignEvents(events, [], new Map(), true)[1].summary,
			"x@example.com removed Rio's signature"
		);
	});

	it('describes an on-behalf signature with its provenance', () => {
		const events: RawSignEvent[] = [
			{
				action: 'signed_on_behalf',
				signerEmail: 'a@example.com',
				contentHash: H,
				detail:
					'Signature for Ana <a@example.com> (slot 0) applied by ops (via admin key) from an image supplied by the signer. Not drawn in-session; no signer IP/user-agent recorded. Provenance: Emailed scan, 3 Dec'
			}
		];
		assert.deepEqual(describeSignEvents(events, [], new Map(), false)[0], {
			summary: "ops added Ana's signature from a copy Ana sent",
			reason: 'Emailed scan, 3 Dec'
		});
	});
});
