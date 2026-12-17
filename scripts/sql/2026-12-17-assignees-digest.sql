-- Thread assignees (from who the first comment tags) and the daily summary's last-sent time.
ALTER TABLE note_comments ADD COLUMN assignees text;
ALTER TABLE notify_prefs ADD COLUMN last_digest_at integer;
