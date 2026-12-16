/**
 * The "Catch your AI up" prompt on /updates. A reader pastes it into their AI
 * (Claude Code, Codex, Gemini, a Claude or ChatGPT chat). It reads
 * /updates.md, updates mdpubs, then looks at the reader's own files for work
 * mdpubs would save. That last part is a suggestion, never a sales pitch:
 * people keep old PDFs on purpose, and a prompt that nags gets ignored.
 */
export function catchUpPrompt(origin: string): string {
	return `Catch me up on mdpubs (${origin}) and check if it fits my work. Keep each step short.

1. What's new
If the mdpubs command exists, run mdpubs whatsnew --full: it shows what changed since I last looked and marks it seen. Otherwise read ${origin}/updates.md, and use the date in ~/.config/mdpubs/last-update (no file means never) to skip what I've seen. Tell me what changed, newest first, one or two lines each, and what it means for me.

2. Update
- Claude Code with the mdpubs plugin: tell me to run /plugin marketplace update mdpubs (you can't run slash commands).
- Codex with the plugin: run codex plugin marketplace upgrade.
- Gemini CLI: it updates itself.
- Otherwise, if the mdpubs command exists, run mdpubs update.
- If mdpubs isn't installed, point me to ${origin}/updates and stop here.
If you read updates.md yourself in step 1, save the newest update's date to ~/.config/mdpubs/last-update. In a chat with no files or terminal, skip this step and the next.

3. Look at how I work
Don't change anything yet. Look at this folder and its recent history: git log, and the names and dates of files from the last 90 days. Look for documents that go to someone else and come back for changes: proposals, quotes, contracts, reports. Signs of it: several PDF or DOCX copies of one document (v2, final, final-2), a script that renders PDFs, or notes about sending a document for comments or signature.

4. Suggest, gently
If one or two of those would be easier as an mdpubs page, say which and why, in plain words. For example: one link that stays current instead of a new PDF each round, comments beside the text instead of an email thread, a client signing on their phone, or a private draft shared with one person. Say what I'd stop doing, too.
Old PDF and DOCX files are records. Leave them where they are and don't suggest converting, moving or deleting them. Suggest mdpubs for the next version of a document, not the past ones. If nothing fits, say so in one line and stop. If you're unsure, ask me one question instead of guessing.

Don't publish, edit or delete anything until I say yes.`;
}
