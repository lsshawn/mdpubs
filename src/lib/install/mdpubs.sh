#!/bin/sh
# mdpubs CLI: publish markdown as a document your client can sign on a phone.
#
#   mdpubs login            connect this machine to your mdpubs account
#   mdpubs pull FILE.md     bring the live version into FILE.md, merging your edits
#   mdpubs publish FILE.md  publish or update; prints the link to send
#   mdpubs status FILE.md   who has signed (also takes a document id)
#   mdpubs comments FILE.md            comments on the document, as JSON
#   mdpubs reply FILE.md COMMENT_ID TEXT    answer a comment
#   mdpubs resolve FILE.md COMMENT_ID [--reopen]
#   mdpubs companies                   companies you belong to (their slugs)
#   mdpubs blocks COMPANY              the company's reusable blocks, as JSON
#   mdpubs blocks COMPANY NAME         one block's content
#   mdpubs blocks COMPANY NAME --save FILE [--describe TEXT]   create or update
#   mdpubs fonts COMPANY               the company's fonts, as JSON
#   mdpubs fonts COMPANY --add FILE.woff2   upload one; prints its @font-face
#   mdpubs update           get the latest CLI and skill
#   mdpubs whatsnew [--full|--all|--check]  mdpubs updates since you last looked
#   mdpubs logout           forget this machine's token
#
# The token lives in ~/.config/mdpubs/auth-header and is passed to curl with
# `-H @file`, so it never appears in a command line, in output, or in the
# transcript of the AI agent running this.
set -eu

ORIGIN="${MDPUBS_ORIGIN:-__ORIGIN__}"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/mdpubs"
AUTH="$CONFIG_DIR/auth-header"
PENDING="$CONFIG_DIR/pending-login"
# The copy each document had when it was last pulled or published, and its
# version: what `pull` merges from and what `publish` checks against.
SYNC_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/mdpubs/sync"
CMD="${1:-}"

# Which AI agent is running this. Sent with each call so mdpubs can see which
# agents its customers use; nothing else about the machine is sent.
if [ -n "${CLAUDECODE:-}" ]; then AGENT=claude-code
elif [ -n "${GEMINI_CLI:-}" ]; then AGENT=gemini
elif env | grep -q '^CODEX_'; then AGENT=codex
else AGENT=shell; fi

die() { echo "mdpubs: $*" >&2; exit 1; }

# Value of `key=value` on stdin.
field() { sed -n "s/^$1=//p"; }

# A top-level string field out of one-line JSON. Quotes inside JSON strings are
# escaped, so `"key":"` only ever matches a real key.
json_field() { sed -n "s/.*\"$1\":\"\([^\"]*\)\".*/\1/p"; }

# stdin as the inside of a JSON string: escapes \\ " tab, and joins lines with \\n.
json_escape() {
	awk 'BEGIN { ORS = "" } { gsub(/\\/, "\\\\"); gsub(/"/, "\\\""); gsub(/\t/, "\\t"); gsub(/\r/, ""); if (NR > 1) print "\\n"; print }'
}

open_url() {
	if command -v open >/dev/null 2>&1 && [ "$(uname)" = Darwin ]; then open "$1" >/dev/null 2>&1 && return 0; fi
	if command -v xdg-open >/dev/null 2>&1 && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
		xdg-open "$1" >/dev/null 2>&1 && return 0
	fi
	if command -v wslview >/dev/null 2>&1; then wslview "$1" >/dev/null 2>&1 && return 0; fi
	return 1
}

# Poll for approval for up to $1 seconds. 0 = connected, 1 = still waiting.
poll() {
	device=$(cat "$PENDING")
	tries=$(( $1 / 3 ))
	while [ "$tries" -gt 0 ]; do
		body=$(curl -sS -w '\n%{http_code}' -X POST --data-urlencode "device=$device" "$ORIGIN/api/cli/token") ||
			die "could not reach $ORIGIN"
		code=$(printf '%s\n' "$body" | tail -n 1)
		case "$code" in
			200)
				umask 077
				printf 'Authorization: Bearer %s\n' "$(printf '%s\n' "$body" | head -n 1)" > "$AUTH"
				rm -f "$PENDING"
				echo "Connected. Ask for a document and it will be published with mdpubs."
				return 0 ;;
			202) ;;
			403) rm -f "$PENDING"; die "login was cancelled in the browser." ;;
			*) rm -f "$PENDING"; die "that login link expired. Run \`mdpubs login\` again." ;;
		esac
		tries=$((tries - 1))
		sleep 3
	done
	return 1
}

cmd_login() {
	mkdir -p "$CONFIG_DIR"
	chmod 700 "$CONFIG_DIR"

	# A second run picks up the login the first one started.
	if [ -f "$PENDING" ]; then
		poll 9 && return 0
		rm -f "$PENDING"
	fi

	reply=$(curl -fsS -X POST "$ORIGIN/api/cli/login") || die "could not reach $ORIGIN"
	printf '%s\n' "$reply" | field device > "$PENDING"
	chmod 600 "$PENDING"
	url=$(printf '%s\n' "$reply" | field url)
	code=$(printf '%s\n' "$reply" | field code)

	echo "Log in to mdpubs to finish setup:"
	echo
	echo "  $url"
	echo
	echo "  Code: $code"
	echo
	if open_url "$url"; then
		echo "Opened in your browser. Waiting for you to click Allow..."
		poll 90 && return 0
	fi
	echo "After clicking Allow, run \`mdpubs login\` again to finish."
	echo "(AI agent: show the user the link above, wait until they say they're done, then run \`mdpubs login\`.)"
}

require_auth() {
	[ -f "$AUTH" ] || die "not logged in. Run \`mdpubs login\` first."
}

# Print the body; exit non-zero with the server's error on a non-2xx reply.
request() {
	body=$(curl -sS -w '\n%{http_code}' -H @"$AUTH" -H "X-Mdpubs-Agent: $AGENT" -H "X-Mdpubs-Cmd: $CMD" "$@") ||
		die "could not reach $ORIGIN"
	code=$(printf '%s\n' "$body" | tail -n 1)
	body=$(printf '%s\n' "$body" | sed '$d')
	case "$code" in
		2??) printf '%s\n' "$body" ;;
		*) die "$(printf '%s' "$body" | json_field error || true) (HTTP $code)" ;;
	esac
}

# Frontmatter value of $1 in file $2, quotes stripped.
frontmatter() {
	awk -v key="$1" '
		NR == 1 && $0 != "---" { exit }
		NR > 1 && $0 == "---" { exit }
		NR > 1 && index($0, key ":") == 1 {
			v = substr($0, length(key) + 2)
			sub(/^[ \t]+/, "", v); sub(/[ \t]+$/, "", v)
			if (v ~ /^".*"$/ || v ~ /^\047.*\047$/) v = substr(v, 2, length(v) - 2)
			print v; exit
		}' "$2"
}

# Record the document id in the file, so the next publish updates it.
write_id() {
	tmp="$2.mdpubs.tmp"
	if [ "$(head -n 1 "$2")" = "---" ]; then
		awk -v id="$1" 'NR == 1 { print; print "mdpubs: " id; next } { print }' "$2" > "$tmp"
	else
		{ printf -- '---\nmdpubs: %s\n---\n\n' "$1"; cat "$2"; } > "$tmp"
	fi
	mv "$tmp" "$2"
}

sync_save() { mkdir -p "$SYNC_DIR" && cp "$2" "$SYNC_DIR/$1.md" && printf '%s\n' "$3" > "$SYNC_DIR/$1.v"; }
synced_version() { cat "$SYNC_DIR/$1.v" 2>/dev/null || true; }
# The note's version out of one-line JSON.
version_of() { sed -n 's/.*"version":\([0-9][0-9]*\).*/\1/p' | head -n 1; }
has_markers() { grep -q '^<<<<<<< ' "$1" && grep -q '^>>>>>>> ' "$1"; }

# Bring the live version into FILE, keeping your unpublished edits. Merges three
# ways: your file, the copy from the last pull or publish, and the live version.
# Lines you and someone else both changed are left between <<<<<<< and >>>>>>>.
#   --keep-mine  leave the file alone and take the live version as the new base
cmd_pull() {
	ref="${1:-}"
	[ -n "$ref" ] || die "usage: mdpubs pull FILE.md [--keep-mine]"
	keep=""
	for a in "$@"; do [ "$a" = --keep-mine ] && keep=1; done
	require_auth
	if [ -f "$ref" ]; then
		file="$ref"
		id=$(frontmatter mdpubs "$file")
		[ -n "$id" ] || die "that file has not been published yet, so there is nothing to pull."
	else
		id="$ref"; file="${2:-}"
		case "$file" in ''|--*) die "usage: mdpubs pull FILE.md   or   mdpubs pull ID FILE.md" ;; esac
	fi
	tmp=$(mktemp -d)
	trap 'rm -rf "$tmp"' EXIT
	code=$(curl -sS -H @"$AUTH" -H "X-Mdpubs-Agent: $AGENT" -H "X-Mdpubs-Cmd: $CMD" -D "$tmp/head" -o "$tmp/live" -w '%{http_code}' "$ORIGIN/api/notes/$id?raw=1") ||
		die "could not reach $ORIGIN"
	case "$code" in
		2??) ;;
		*) die "$(json_field error < "$tmp/live" || true) (HTTP $code)" ;;
	esac
	ver=$(sed -n 's/^[Xx]-[Nn]ote-[Vv]ersion: *\([0-9][0-9]*\).*/\1/p' "$tmp/head" | tail -n 1)
	[ -n "$ver" ] || die "the server did not say which version this is."

	if [ ! -f "$file" ]; then
		cp "$tmp/live" "$file"
		sync_save "$id" "$file" "$ver"
		echo "Pulled version $ver into $file."
		return 0
	fi
	if cmp -s "$file" "$tmp/live"; then
		sync_save "$id" "$file" "$ver"
		echo "Already up to date (version $ver)."
		return 0
	fi
	if [ -n "$keep" ]; then
		sync_save "$id" "$tmp/live" "$ver"
		echo "Kept $file as it is. Your next publish replaces version $ver."
		return 0
	fi
	base="$SYNC_DIR/$id.md"
	if [ ! -f "$base" ]; then
		cp "$tmp/live" "$file.live.md"
		die "there is no earlier copy to merge from, and $file differs from the live version. The live version is in $file.live.md. Fold what you need into $file, delete $file.live.md, then run: mdpubs pull $file --keep-mine"
	fi
	if cmp -s "$base" "$tmp/live"; then
		sync_save "$id" "$tmp/live" "$ver"
		echo "Nobody changed the live version (version $ver). Your edits are not published yet."
		return 0
	fi

	cp "$file" "$tmp/mine"
	if command -v git >/dev/null 2>&1; then
		if git merge-file -p -L "your file" -L "last pulled" -L "live version" "$tmp/mine" "$base" "$tmp/live" > "$tmp/merged"; then rc=0; else rc=$?; fi
		[ "$rc" -le 100 ] || die "could not merge."
	elif command -v diff3 >/dev/null 2>&1; then
		if diff3 -m -L "your file" -L "last pulled" -L "live version" "$tmp/mine" "$base" "$tmp/live" > "$tmp/merged"; then rc=0; else rc=$?; fi
		[ "$rc" -le 1 ] || die "could not merge."
	else
		die "merging needs git or diff3 on the PATH."
	fi
	cp "$tmp/merged" "$file"
	sync_save "$id" "$tmp/live" "$ver"
	if [ "$rc" -gt 0 ]; then
		echo "Merged with conflicts. Fix the lines between <<<<<<< and >>>>>>> in $file, then publish."
	else
		echo "Merged the live version (version $ver) into $file."
	fi
}

cmd_publish() {
	file="${1:-}"
	[ -n "$file" ] && [ -f "$file" ] || die "usage: mdpubs publish FILE.md"
	require_auth

	id=$(frontmatter mdpubs "$file")
	title=$(frontmatter title "$file")
	[ -n "$title" ] || title=$(basename "$file" | sed 's/\.[^.]*$//')

	# What the server gets, kept as the base for the next pull. A new document's id
	# is written into the file only after it is sent, so the live copy has no id line.
	sent=$(mktemp)
	trap 'rm -f "$sent"' EXIT
	cp "$file" "$sent"

	if [ -n "$id" ]; then
		has_markers "$file" && die "$file still has merge markers (<<<<<<<). Fix them, then publish."
		have=$(synced_version "$id")
		[ -n "$have" ] || die "pull first, so nothing saved on the web gets overwritten: mdpubs pull $file"
		res=$(request -X PUT --form-string "title=$title" -F "content=<$file" "$ORIGIN/api/notes/$id?base=$have")
	else
		res=$(request -X POST --form-string "title=$title" -F "content=<$file" -F "file_extension=md" "$ORIGIN/api/notes")
		id=$(printf '%s' "$res" | json_field publicId)
		[ -n "$id" ] && write_id "$id" "$file"
	fi
	new=$(printf '%s' "$res" | version_of)
	if [ -n "$id" ] && [ -n "$new" ]; then sync_save "$id" "$sent" "$new"; fi
	url=$(printf '%s' "$res" | json_field url)
	echo "Published: ${url:-$ORIGIN/$id}"
}

# A document id from a published file, or the id itself.
note_id() {
	ref="${1:-}"
	[ -n "$ref" ] || die "$2"
	if [ -f "$ref" ]; then
		ref=$(frontmatter mdpubs "$ref")
		[ -n "$ref" ] || die "that file has not been published yet."
	fi
	printf '%s' "$ref"
}

cmd_status() {
	id=$(note_id "${1:-}" "usage: mdpubs status FILE.md|ID")
	require_auth
	request "$ORIGIN/api/notes/$id/sign"
}

cmd_comments() {
	id=$(note_id "${1:-}" "usage: mdpubs comments FILE.md|ID")
	require_auth
	request "$ORIGIN/api/notes/$id/comments"
}

cmd_reply() {
	usage="usage: mdpubs reply FILE.md|ID COMMENT_ID TEXT"
	id=$(note_id "${1:-}" "$usage")
	[ -n "${2:-}" ] && [ -n "${3:-}" ] || die "$usage"
	require_auth
	json="{\"parentId\":\"$(printf '%s' "$2" | json_escape)\",\"body\":\"$(printf '%s' "$3" | json_escape)\"}"
	request -X POST -H 'content-type: application/json' -d "$json" "$ORIGIN/api/notes/$id/comments" >/dev/null
	echo "Replied."
}

cmd_resolve() {
	usage="usage: mdpubs resolve FILE.md|ID COMMENT_ID [--reopen]"
	id=$(note_id "${1:-}" "$usage")
	[ -n "${2:-}" ] || die "$usage"
	state=true; done_msg="Resolved."
	[ "${3:-}" = "--reopen" ] && { state=false; done_msg="Reopened."; }
	require_auth
	request -X PATCH -H 'content-type: application/json' -d "{\"resolved\":$state}" \
		"$ORIGIN/api/notes/$id/comments/$2" >/dev/null
	echo "$done_msg"
}

# Company blocks: markdown/HTML that notes filed under the company pull in
# with a `<!-- mdpubs-block: NAME -->` line. Each save is a new version.
cmd_blocks() {
	usage="usage: mdpubs blocks COMPANY [NAME [--save FILE [--describe TEXT]]]"
	company="${1:-}"
	[ -n "$company" ] || die "$usage"
	require_auth
	if [ -z "${2:-}" ]; then
		request "$ORIGIN/api/orgs/$company/blocks"
		return
	fi
	name="$2"
	if [ -z "${3:-}" ]; then
		request "$ORIGIN/api/orgs/$company/blocks/$name?format=raw"
		return
	fi
	[ "$3" = --save ] && [ -n "${4:-}" ] && [ -f "$4" ] || die "$usage"
	json="{\"content\":\"$(json_escape < "$4")\""
	if [ "${5:-}" = --describe ]; then
		[ -n "${6:-}" ] || die "$usage"
		json="$json,\"description\":\"$(printf '%s' "$6" | json_escape)\""
	fi
	res=$(printf '%s}' "$json" | request -X PUT -H 'content-type: application/json' --data-binary @- \
		"$ORIGIN/api/orgs/$company/blocks/$name")
	version=$(printf '%s' "$res" | sed -n 's/.*"version":\([0-9]*\).*/\1/p')
	case "$name" in
	*-css)
		echo "Saved stylesheet $name (version $version). Use it in the frontmatter with: mdpubs-style: ${name%-css}"
		case "$res" in *'"dropped":[]'*) ;; *'"dropped":'*)
			echo "These parts won't apply:"
			printf '%s\n' "$res" | sed 's/.*"dropped":\[\(.*\)\].*/\1/; s/","/"\
"/g' | sed 's/^"/  /; s/"$//; s/\\"/"/g' ;;
		esac ;;
	*) echo "Saved block $name (version $version). Use it with: <!-- mdpubs-block: $name -->" ;;
	esac
}

# Company fonts, for the company's stylesheets.
cmd_fonts() {
	usage="usage: mdpubs fonts COMPANY [--add FILE.woff2]"
	[ -n "${1:-}" ] || die "$usage"
	require_auth
	if [ -z "${2:-}" ]; then
		request "$ORIGIN/api/orgs/$1/fonts"
		return
	fi
	[ "$2" = --add ] && [ -n "${3:-}" ] && [ -f "$3" ] || die "$usage"
	request -X POST -F "file=@\"$3\"" "$ORIGIN/api/orgs/$1/fonts?format=css"
}

# Same files the installer fetches, without logging in again.
cmd_update() {
	self=$(command -v mdpubs 2>/dev/null || echo "$HOME/.local/bin/mdpubs")
	tmp="$self.new"
	curl -fsSL "$ORIGIN/install/cli?agent=$AGENT&kind=update" -o "$tmp" || die "could not reach $ORIGIN"
	chmod +x "$tmp" && mv "$tmp" "$self"
	for home in "$HOME/.claude" "$HOME/.codex" "$HOME/.agents"; do
		[ -f "$home/skills/mdpubs/SKILL.md" ] || continue
		curl -fsSL "$ORIGIN/install/skill" -o "$home/skills/mdpubs/SKILL.md" && echo "Updated the skill in $home/skills/mdpubs"
	done
	echo "Updated the CLI at $self"
}

# What changed on mdpubs since this machine last looked. Reads $ORIGIN/updates.md,
# whose items start `## YYYY-MM-DD: Title`. The date last seen is kept in
# $CONFIG_DIR/last-update (the /updates copy-paste prompt uses the same file).
#   (none)   list the new ones, then mark them seen
#   --full   the same, with each update's whole text (for an AI to read)
#   --all    every update, seen or not; marks nothing
#   --check  one line if there is anything new, else nothing; marks nothing.
#            For hooks: quiet on any error, and the first run only records
#            today's newest so a new install doesn't get the whole backlog.
cmd_whatsnew() {
	mode="${1:-list}"
	seen_file="$CONFIG_DIR/last-update"
	seen=$(cat "$seen_file" 2>/dev/null || true)
	if [ "$mode" = --check ]; then
		feed=$(curl -fsS --max-time 4 "$ORIGIN/updates.md" 2>/dev/null) || exit 0
	else
		feed=$(curl -fsS "$ORIGIN/updates.md") || die "could not reach $ORIGIN"
	fi
	newest=$(printf '%s\n' "$feed" | sed -n 's/^## \([0-9-]\{10\}\): .*/\1/p' | sort -r | head -n 1)
	[ -n "$newest" ] || { [ "$mode" = --check ] && exit 0; die "no updates found at $ORIGIN/updates.md"; }
	[ "$mode" = --all ] && seen=""

	if [ "$mode" = --check ]; then
		if [ -z "$seen" ]; then
			mkdir -p "$CONFIG_DIR" && printf '%s\n' "$newest" > "$seen_file"
			exit 0
		fi
		n=$(printf '%s\n' "$feed" | awk -v seen="$seen" '/^## [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]: / { if (substr($2, 1, 10) > seen) n++ } END { print n + 0 }')
		[ "$n" -gt 0 ] || exit 0
		[ "$n" = 1 ] && what="1 mdpubs update" || what="$n mdpubs updates"
		echo "$what since you last looked. Run \`mdpubs whatsnew\` to read them."
		exit 0
	fi

	out=$(printf '%s\n' "$feed" | awk -v seen="$seen" -v full="$([ "$mode" = --full ] && echo 1)" '
		/^## [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]: / {
			on = substr($2, 1, 10) > seen; para = 0
			if (on) { n++; if (full) print; else { sub(/^## /, ""); print "" ; print } }
			next
		}
		!on { next }
		full { print; next }
		/^On the web: / { sub(/^On the web: /, "  "); print; next }
		/^$/ { next }
		!para { print "  " $0; para = 1 }
	')
	if [ -z "$(printf '%s' "$out" | tr -d '[:space:]')" ]; then
		echo "Nothing new since ${seen}. All updates: $ORIGIN/updates"
	else
		[ -n "$seen" ] && echo "New on mdpubs since ${seen}:" || echo "Everything on mdpubs so far:"
		printf '%s\n' "$out"
		[ "$mode" = --full ] || echo; [ "$mode" = --full ] || echo "Whole text: mdpubs whatsnew --full"
	fi
	if [ "$mode" != --all ]; then
		mkdir -p "$CONFIG_DIR" && printf '%s\n' "$newest" > "$seen_file"
	fi
}

case "${1:-}" in
	login) cmd_login ;;
	logout) rm -f "$AUTH" "$PENDING"; echo "Logged out. Revoke the token at $ORIGIN/account too if this machine is gone." ;;
	pull) shift; cmd_pull "$@" ;;
	publish) shift; cmd_publish "$@" ;;
	status) shift; cmd_status "$@" ;;
	comments) shift; cmd_comments "$@" ;;
	reply) shift; cmd_reply "$@" ;;
	resolve) shift; cmd_resolve "$@" ;;
	companies) require_auth; request "$ORIGIN/api/orgs" ;;
	blocks) shift; cmd_blocks "$@" ;;
	fonts) shift; cmd_fonts "$@" ;;
	update) cmd_update ;;
	whatsnew) shift; cmd_whatsnew "$@" ;;
	*) sed -n '2,20s/^# \{0,1\}//p' "$0"; exit 1 ;;
esac
