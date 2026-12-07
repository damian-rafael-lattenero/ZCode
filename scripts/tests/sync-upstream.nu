#!/opt/homebrew/bin/nu
# sync-upstream.nu — the release tag as a value: one format for every merge,
# so the FORK.md ledger and `git tag` never disagree.
# kind: unit
# aliases: strict
use std/assert
use ../sync-upstream.nu [tag-name]

# The literal shape: damian-v<upstream version>-<YYYYMMDD>.
assert equal "damian-v3.18.2-20261206" (tag-name "3.18.2" "20261206") "a release tag"
assert equal "damian-v0.0.1-19700101" (tag-name "0.0.1" "19700101") "the smallest version"

# Invariants the ledger relies on: the fork prefix, the exact version, the
# day as the tail, no whitespace.
assert equal true ((tag-name "4.0.0" "20260101") | str starts-with "damian-v4.0.0-") "the prefix carries damian-v and the version"
assert equal true ((tag-name "4.0.0" "20260101") | str ends-with "20260101") "the day is the tail"
assert equal false ((tag-name "4.0.0" "20260101") | str contains " ") "a tag never carries whitespace"

# The parts are independent: the version is not re-parsed, the day is not
# reformatted — the caller passes the date already formatted.
assert equal "damian-v1.2.3-20260228" (tag-name "1.2.3" "20260228") "no hidden date math"
assert equal "damian-v9.9.9-20991231" (tag-name "9.9.9" "20991231") "a far-future day is passed through"

print "sync-upstream: 7 laws green"
