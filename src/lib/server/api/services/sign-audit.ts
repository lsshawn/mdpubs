/**
 * Turns raw signature_events rows into sentences a signer can read: who did
 * what, and why. The audit endpoint adds these to each event as `summary` and
 * `reason`; the stored rows are never changed.
 *
 * Names come from the `detail` text that SignService writes (its formats are
 * parsed below, so keep the two in step), then from the signatures table, then
 * from the void that later removed the signature.
 */

export type RawSignEvent = {
	action: string;
	signerEmail: string | null;
	contentHash: string | null;
	detail: string | null;
};

export type SignatureRow = { signerName: string; signerEmail: string; contentHash: string };

export type DescribedEvent = { summary: string; reason: string | null };

/** `signed` events written since names were recorded: "Signed by NAME". */
const SIGNED = /^Signed by (.+)$/;
/** SignService.reopen: "Signature by NAME[ <email>] (slot N) voided[ by ACTOR] — signing reopened.[ Reason: R]" */
const VOIDED =
	/^Signature by (.+?)(?: <[^>]*>)? \(slot \d+\) voided(?: by (.+?))? — signing reopened\.(?: Reason: ([\s\S]+))?$/;
/** SignService.signOnBehalf: "Signature for NAME[ <email>] (slot N) applied by ACTOR from an image … Provenance: P" */
const ON_BEHALF =
	/^Signature for (.+?)(?: <[^>]*>)? \(slot \d+\) applied by (.+?) from an image[\s\S]*?Provenance: ([\s\S]+)$/;

const key = (hash: string | null, email: string | null) =>
	`${hash || ''}|${(email || '').trim().toLowerCase()}`;

/** "ops@x.com (via admin key)" → "ops@x.com"; an email → the person's name. */
export function actorLabel(
	raw: string | undefined | null,
	names: Map<string, string>,
	isOwner: boolean
): string {
	const actor = (raw || '').replace(/ \(via admin key\)$/, '').trim();
	if (!actor) return 'The document owner';
	const named = names.get(actor.toLowerCase());
	if (named) return named;
	if (!actor.includes('@')) return actor;
	return isOwner ? actor : 'The document owner';
}

/** Every actor email mentioned in the events, so the caller can look up names. */
export function actorEmails(events: RawSignEvent[]): string[] {
	const out = new Set<string>();
	for (const e of events) {
		const by = VOIDED.exec(e.detail || '')?.[2] || ON_BEHALF.exec(e.detail || '')?.[2];
		const actor = (by || '')
			.replace(/ \(via admin key\)$/, '')
			.trim()
			.toLowerCase();
		if (actor.includes('@')) out.add(actor);
	}
	return [...out];
}

export function describeSignEvents(
	events: RawSignEvent[],
	signatures: SignatureRow[],
	actorNames: Map<string, string>,
	isOwner: boolean
): DescribedEvent[] {
	// Names of signatures that were later voided, in order, by hash + email: an
	// old `signed` event with no name takes the name from the void that followed.
	const voidedNames = new Map<string, string[]>();
	for (const e of events) {
		const m = e.action === 'signature_voided' ? VOIDED.exec(e.detail || '') : null;
		if (!m) continue;
		const k = key(e.contentHash, e.signerEmail);
		voidedNames.set(k, [...(voidedNames.get(k) || []), m[1]]);
	}
	const liveNames = new Map<string, string[]>();
	for (const s of signatures) {
		const k = key(s.contentHash, s.signerEmail);
		liveNames.set(k, [...(liveNames.get(k) || []), s.signerName]);
	}

	const signerName = (e: RawSignEvent): string | null => {
		const fromDetail = SIGNED.exec(e.detail || '')?.[1];
		const k = key(e.contentHash, e.signerEmail);
		const fromVoid = voidedNames.get(k)?.shift();
		if (fromDetail) return fromDetail;
		if (fromVoid) return fromVoid;
		const fromLive = liveNames.get(k)?.shift();
		if (fromLive) return fromLive;
		return e.signerEmail || null;
	};

	return events.map((e) => {
		switch (e.action) {
			case 'signed': {
				const who = signerName(e);
				return { summary: who ? `${who} signed` : 'A signer signed', reason: null };
			}
			case 'signed_on_behalf': {
				const m = ON_BEHALF.exec(e.detail || '');
				if (!m)
					return { summary: 'A signature was added from a copy the signer sent', reason: null };
				const by = actorLabel(m[2], actorNames, isOwner);
				return {
					summary: `${by} added ${m[1]}'s signature from a copy ${m[1]} sent`,
					reason: m[3].trim()
				};
			}
			case 'completed':
				return { summary: 'Everyone has signed. The document is complete.', reason: null };
			case 'signature_voided': {
				const m = VOIDED.exec(e.detail || '');
				if (!m) return { summary: 'A signature was removed', reason: null };
				return {
					summary: `${actorLabel(m[2], actorNames, isOwner)} removed ${m[1]}'s signature`,
					reason: m[3]?.trim() || null
				};
			}
			case 'request_voided':
				return {
					summary: 'Signing started over. The document can be changed and signed again.',
					reason: null
				};
			case 'edit_blocked': {
				const who = e.signerEmail || 'Someone';
				return {
					summary: `${who} tried to sign, but the document had changed since signing started. It wasn't signed.`,
					reason: null
				};
			}
			case 'request_created':
				return { summary: 'Signing started', reason: null };
			case 'viewed':
				return { summary: `${e.signerEmail || 'Someone'} opened the document`, reason: null };
			default:
				return { summary: e.action.replace(/_/g, ' '), reason: null };
		}
	});
}
