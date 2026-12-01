# fork-ops.nu — the lib's pure pieces against measured fixtures.
# The regression this file pins: `ps -axo pid=,comm=` right-pads the pid, and
# `parse "{pid} {comm}"` read that padding as comm, matched nothing, and let a
# deploy swap the bundle under the still-running app (2026-12-01). The anchored
# regex is the fix; these rows are the receipt.
# covers: scripts/lib/fork-ops.nu [parse-zcode-pids]
use std/assert
use ../lib/fork-ops.nu [parse-zcode-pids]

# A real `ps -axo pid=,comm=` slice: padded pid, a Helper path, a zombie, and
# the one line that counts.
const PS_SAMPLE: string = "  575 /Applications/ZCode.app/Contents/Frameworks/ZCode Helper (Renderer).app/Contents/MacOS/ZCode Helper (Renderer)
 3277 ZCode
12345 <defunct>
 9999 /Applications/ZCode.app/Contents/MacOS/ZCode --flag"

assert equal [3277] (parse-zcode-pids $PS_SAMPLE) "the padded pid parses; Helpers, zombies and argv-bearing paths stay out"
assert equal [1] (parse-zcode-pids "1 ZCode") "an unpadded line parses"
assert equal [1, 2] (parse-zcode-pids "  1 ZCode
  2 ZCode") "every live instance is returned"
assert equal [] (parse-zcode-pids "") "empty input is an empty list, not an error"
assert equal [] (parse-zcode-pids "  575 ZCode Helper") "only the exact comm ZCode counts"

print "fork-ops parse ok"
