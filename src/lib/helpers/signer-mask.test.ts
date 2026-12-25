import { test } from 'node:test';
import assert from 'node:assert/strict';
import matter from 'gray-matter';
import { hideEmails, maskSigners, maskSignerText, maskSignState } from './signer-mask.ts';

const ANA = 'ana@acme.test';
const BEN = 'ben@acme.test';

test('frontmatter: names stay, addresses go, the rest of the note is left alone', () => {
	const src = `---\nmdpubs-sign: true\nmdpubs-signers:\n  - Ana Lee <${ANA}>\n  - ${BEN}\n  - "Cy Fox <${BEN}>"\ntitle: x\n---\n\nWrite to help@acme.test\n`;
	const out = maskSignerText(src);
	assert.ok(!out.includes(ANA) && !out.includes(BEN), out);
	assert.ok(out.includes('help@acme.test'));
	assert.deepEqual(matter(out).data['mdpubs-signers'], ['Ana Lee', 'b•••@acme.test', 'Cy Fox']);
	assert.equal(matter(out).data.title, 'x');
});

test('an inline list, a diff and a parsed value', () => {
	const inline = maskSignerText(`mdpubs-signers: ["Ana Lee <${ANA}>", ${BEN}]`);
	assert.equal(inline, 'mdpubs-signers: ["Ana Lee", b•••@acme.test]');
	assert.ok(
		!maskSignerText(`+mdpubs-signers:\n+  - Ana <${ANA}>\n-  - ${BEN}`).includes('acme.test>')
	);
	assert.deepEqual(maskSigners({ fm: { 'mdpubs-signers': [`Ana <${ANA}>`] } }), {
		fm: { 'mdpubs-signers': ['Ana'] }
	});
});

test('HTML pub comments, without touching the page under them', () => {
	const out = maskSignerText(
		`<!-- mdpubs-signer: Ana Lee <${ANA}> -->\n  <a href="mailto:help@acme.test">help@acme.test</a>`
	);
	assert.equal(
		out,
		'<!-- mdpubs-signer: Ana Lee -->\n  <a href="mailto:help@acme.test">help@acme.test</a>'
	);
});

test('signing state: only your own address is whole', () => {
	const state: {
		signers: { name: string; label?: string; email: string; emailHint?: string }[];
	} = {
		signers: [
			{ name: 'Ana', label: 'Ana', email: ANA },
			{ name: BEN, label: BEN, email: BEN },
			{ name: 'Open', email: '' }
		]
	};
	const anon = maskSignState(state, null);
	assert.ok(!JSON.stringify(anon).includes(ANA) && !JSON.stringify(anon).includes(BEN));
	assert.equal(anon.signers[0].emailHint, 'a•••@acme.test');
	assert.equal(anon.signers[2].emailHint, undefined);
	assert.equal(maskSignState(state, 'ANA@acme.test').signers[0].email, ANA);
	assert.equal(hideEmails(`${ANA} tried`), 'a•••@acme.test tried');
});
