#!/opt/homebrew/bin/nu
# verify-deploy.nu — the one boundary that decides whether the running app
# is the installed build: a process that STARTED BEFORE the bundle is old
# code; an unknown start (0) is never a failure.
# kind: unit
# aliases: strict
use std/assert
use ../verify-deploy.nu [predates-bundle]

# The failure: the process is older than the bundle on disk — ⌘Q and reopen.
assert equal true (predates-bundle 999 1000) "one second older → stale"
assert equal true (predates-bundle 100 1765000000) "a process from an old bundle → stale"

# The honest passes: a start at the bundle's exact mtime, and a process
# started after it.
assert equal false (predates-bundle 1000 1000) "starting at the bundle's mtime is fresh"
assert equal false (predates-bundle 1001 1000) "a newer process is fresh"

# Unknown is not failure: `date -j` failing leaves 0, and the script must
# not fail a PASS on a missing timestamp.
assert equal false (predates-bundle 0 1000) "an unknown start (0) never fails"
assert equal false (predates-bundle 0 0) "both zero → no claim"

# The boundary is strict: a bundle even one second newer than the process
# means the app started before the build landed — stale, not a coin flip.
assert equal true (predates-bundle 1000 1001) "a bundle one second newer marks the app stale"

print "verify-deploy: 7 laws green"
