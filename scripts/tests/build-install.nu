#!/opt/homebrew/bin/nu
# build-install.nu — the pure values that decide the build mode (fast by
# default, --complete for the full dmg+zip), whether an install is
# stable-signed (the DR anchor) and how the swap is armed for the owner's
# next ⌘Q (the launchctl submit argv).
# kind: unit
# aliases: strict
use std/assert
use ../build-install.nu [dr-anchor, fast-build, waiter-args]

# A Developer-ID signature carries the Apple anchor: the only anchor that
# gives the keychain's Always Allow a teamid to match for every later build.
assert equal "apple teamid" (dr-anchor 'designated => identifier "dev.zcode.app" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[subject.OU] = TEAM123456') "anchor apple generic → apple teamid"

# The local self-signed identity signs with its leaf certificate's hash.
assert equal "local identity" (dr-anchor 'designated => identifier "dev.zcode.app" and certificate leaf = H"0123456789abcdef0123456789abcdef01234567"') "a leaf hash → local identity"

# Anything else (cdhash-only, a bare identifier, empty) is ad-hoc: the
# install silently lost its TCC grants, and the script must warn.
assert equal "AD-HOC" (dr-anchor 'designated => cdhash H"deadbeefdeadbeefdeadbeefdeadbeefdeadbeef"') "cdhash-only → AD-HOC"
assert equal "AD-HOC" (dr-anchor 'designated => identifier "dev.zcode.app"') "a bare identifier → AD-HOC"
assert equal "AD-HOC" (dr-anchor "") "empty requirement → AD-HOC"

# Precedence: the Apple anchor wins when both patterns appear (a real
# teamid is the stronger claim and the one securityd matches).
assert equal "apple teamid" (dr-anchor 'anchor apple generic and certificate leaf = H"abc"') "the Apple anchor outranks the leaf hash"

# The submit argv is literal: `submit -l <label> -- <waiter> --zip <zip>`,
# and `--keep-prev` rides only when asked, always last.
assert equal ["submit" "-l" "com.zcode.fork-swap-waiter" "--" "/repo/scripts/build-install-waiter.nu" "--zip" "/tmp/ZCode-1-mac-arm64.zip"] (waiter-args "/repo/scripts/build-install-waiter.nu" "/tmp/ZCode-1-mac-arm64.zip" false) "the launchctl submit argv"
assert equal ["submit" "-l" "com.zcode.fork-swap-waiter" "--" "/w.nu" "--zip" "/z.zip" "--keep-prev"] (waiter-args "/w.nu" "/z.zip" true) "--keep-prev is appended last"
assert equal 7 ((waiter-args "/w.nu" "/z.zip" false) | length) "seven args without keep-prev"
assert equal 8 ((waiter-args "/w.nu" "/z.zip" true) | length) "eight args with keep-prev"
# The `--` boundary: launchctl's own flag parsing must stop before the
# waiter, or `--zip` would be read as a launchctl flag.
assert equal 3 ((waiter-args "/w.nu" "/z.zip" false) | enumerate | where item == "--" | get 0.index) "the -- boundary sits before the waiter"

# The build-mode law: fast is the DEFAULT; only --complete (or --when-quit,
# which needs a ZIP for the waiter) selects the full dmg+zip build.
assert equal true (fast-build false false) "the default build is fast"
assert equal false (fast-build true false) "--complete turns on the full build"
assert equal false (fast-build false true) "--when-quit needs a ZIP, so it is never fast"
assert equal false (fast-build true true) "--complete + --when-quit is still the full build"

print "build-install: 15 laws green"
