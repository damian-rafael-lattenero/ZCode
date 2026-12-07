#!/opt/homebrew/bin/nu
# build-install-waiter.nu — the waiter's argv and its one refusal, as values:
# the installer path is <repo>/scripts/build-install.nu, the argv is
# --yes --zip <zip> with --keep-prev appended LAST only when asked, and an
# empty or absent --zip is refused before anything is armed. The wait itself
# is fork-ops's zcode-running, pinned in tests/fork-ops.nu (one source, not a
# duplicate).
# covers: /Users/lattenero/Projects/ZCode/scripts/build-install-waiter.nu
# kind: unit
# aliases: strict
use std/assert
use ../build-install-waiter.nu [installer-args, installer-path, zip-missing?]

type RepoPath = string
type ZipPath = string
type ArgList = list<string>
type Flag = bool

const REPO: RepoPath = "/repo"
const ZIP: ZipPath = "/tmp/ZCode-1-mac-arm64.zip"

# the installer is the repo's own build-install.nu.
assert equal "/repo/scripts/build-install.nu" (installer-path $REPO) "the installer path"

# the argv is literal, and --keep-prev rides only when asked, always last.
assert equal ["--yes" "--zip" "/tmp/ZCode-1-mac-arm64.zip"] (installer-args $ZIP false) "the base argv"
assert equal ["--yes" "--zip" "/tmp/ZCode-1-mac-arm64.zip" "--keep-prev"] (installer-args $ZIP true) "--keep-prev is appended last"
assert equal 3 ((installer-args $ZIP false) | length) "three args without keep-prev"
assert equal 4 ((installer-args $ZIP true) | length) "four args with keep-prev"
assert equal "--yes" ((installer-args $ZIP false) | first) "the unattended flag leads"

# the one refusal: an empty or absent zip, and nothing else.
assert equal true (zip-missing? null) "an absent --zip is refused"
assert equal true (zip-missing? "") "an empty --zip is refused"
assert equal false (zip-missing? $ZIP) "a real zip is accepted"

print "build-install-waiter: 9 argv laws green"
