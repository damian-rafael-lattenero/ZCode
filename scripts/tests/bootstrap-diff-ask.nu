#!/opt/homebrew/bin/nu
# bootstrap-diff-ask.nu — the Kotlin source path as a value: the default is
# the Kotlin repo's staged local marketplace, and ZCODE_DIFF_ASK_REPO overrides
# it exactly (set — even empty — always wins; only an ABSENT variable falls
# back). The app's plugin CLI (zc) is the edge, not tested here.
# covers: /Users/lattenero/Projects/ZCode/scripts/bootstrap-diff-ask.nu
# kind: unit
# aliases: strict
use std/assert
use ../bootstrap-diff-ask.nu [local-repo]

type HomePath = string
type LocalRepoPath = string

const HOME: HomePath = "/Users/someone"
const LOCAL: LocalRepoPath = "/tmp/diff-ask-kotlin-marketplace"

# the default repo: absent override → the Kotlin staged marketplace.
assert equal "/Users/someone/Projects/diff-ask-kotlin/build/local-marketplace" (local-repo null $HOME) "an absent override resolves to the Kotlin staged marketplace"
assert equal $LOCAL (local-repo $LOCAL $HOME) "a set override wins as-is"
assert equal "" (local-repo "" $HOME) "an EMPTY override stays empty (only absence falls back)"

print "bootstrap-diff-ask: 3 source laws green"
