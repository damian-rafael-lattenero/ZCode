#!/opt/homebrew/bin/nu
# bootstrap-diff-ask.nu — the source decision as a value: the local checkout
# wins only when marketplace.json is there, the default path is
# $HOME/Projects/zcode-diff-ask, and ZCODE_DIFF_ASK_REPO overrides it exactly
# as the old inline branch did (set — even empty — always wins; only an ABSENT
# variable falls back). The app's plugin CLI (zc) is the edge, not tested here.
# covers: /Users/lattenero/Projects/ZCode/scripts/bootstrap-diff-ask.nu
# kind: unit
# aliases: strict
use std/assert
use ../bootstrap-diff-ask.nu [local-repo, source-row]

type HomePath = string
type LocalRepoPath = string
type SourceRow = record<label: string, source: string>

const HOME: HomePath = "/Users/someone"
const LOCAL: LocalRepoPath = "/tmp/zcode-diff-ask"

# the default repo: absent override → $HOME/Projects/zcode-diff-ask.
assert equal "/Users/someone/Projects/zcode-diff-ask" (local-repo null $HOME) "an absent override resolves under \$HOME"
assert equal $LOCAL (local-repo $LOCAL $HOME) "a set override wins as-is"
assert equal "" (local-repo "" $HOME) "an EMPTY override stays empty (only absence falls back)"

# the source row: local when the manifest is there, GitHub otherwise, with the
# exact sentence the old branch printed.
assert equal {label: "local checkout /tmp/zcode-diff-ask", source: "/tmp/zcode-diff-ask"} (source-row $LOCAL true) "the local checkout row"
assert equal {label: "GitHub (damian-rafael-lattenero/zcode-diff-ask)", source: "damian-rafael-lattenero/zcode-diff-ask"} (source-row $LOCAL false) "the GitHub fallback row"

# the fallback never leaks the local path, whatever it was.
assert equal (source-row "/a" false | get source) (source-row "/b" false | get source) "the fallback ignores the local path"
assert equal (source-row "/a" false | get label) (source-row "/b" false | get label) "the fallback label ignores the local path"

print "bootstrap-diff-ask: 7 source laws green"
