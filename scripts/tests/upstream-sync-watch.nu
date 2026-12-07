#!/opt/homebrew/bin/nu
# upstream-sync-watch.nu — the announcement decision as a value: announce
# once per tip that carries a source sync, and remember exactly what was
# announced (the state file is the only memory across daily runs).
# kind: unit
# aliases: strict
use std/assert
use ../upstream-sync-watch.nu [decide]

# The same tip is never news, whatever the subjects say.
assert equal {announce: false, state: {lastTip: "aaa", announcedTip: ""}, syncs: []} (decide {lastTip: "aaa", announcedTip: ""} "aaa" ["chore: bump"]) "an unchanged tip never announces"

# A moved tip that carries a source sync is THE moment: announce it and
# record the tip as announced.
assert equal {announce: true, state: {lastTip: "bbb", announcedTip: "bbb"}, syncs: ["chore: sync ZCode source v3.19"]} (decide {lastTip: "aaa", announcedTip: ""} "bbb" ["chore: bump" "chore: sync ZCode source v3.19"]) "a source sync announces once"

# A moved tip without a source sync is just a tip: record it, say nothing.
assert equal {announce: false, state: {lastTip: "bbb", announcedTip: ""}, syncs: []} (decide {lastTip: "aaa", announcedTip: ""} "bbb" ["chore: bump" "fix: renderer"]) "no sync → no announcement"

# One announcement per tip: a re-run over an already-announced tip stays
# silent but still records the tip.
assert equal {announce: false, state: {lastTip: "bbb", announcedTip: "bbb"}, syncs: ["chore: sync ZCode source v3.19"]} (decide {lastTip: "aaa", announcedTip: "bbb"} "bbb" ["chore: sync ZCode source v3.19"]) "the same sync never announces twice"

# The phrase is literal: a subject that says "source" without "sync" is
# not the upstream mirror landing.
assert equal false (decide {lastTip: "aaa", announcedTip: ""} "bbb" ["merge ZCode source v3.19"] | get announce) "merge-only is not a sync"
assert equal false (decide {lastTip: "aaa", announcedTip: ""} "bbb" [] | get announce) "an empty log announces nothing"

# Every sync line rides the decision, in order: the announcement names them.
assert equal ["chore: sync ZCode source v3.18" "chore: sync ZCode source v3.19"] (decide {lastTip: "aaa", announcedTip: ""} "bbb" ["chore: sync ZCode source v3.18" "fix: x" "chore: sync ZCode source v3.19"] | get syncs) "the syncs keep their order"

# The state is total: both fields always present, so the next run's
# `tip == lastTip` door is exact.
assert equal 2 (decide {lastTip: "aaa", announcedTip: ""} "bbb" ["chore: sync ZCode source v3.19"] | get state | columns | length) "the state carries both fields"

print "upstream-sync-watch: 8 laws green"
