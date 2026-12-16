# structural.nu — the fork's scripts (build-install, signing identity,
# upstream sync, diff-ask bootstrap, verify-deploy, fork-ops lib): effects on
# the app bundle. Generic proof: parse + shebang resolves + no stale import.
# covers: /Users/lattenero/Projects/ZCode/scripts/**/*.nu
# kind: unit
# kind: e2e
use std/assert
use /Users/lattenero/Scripts/lib/structural.nu *

export type SourceText = string
export type Flag = bool

let files: Files = (glob '/Users/lattenero/Projects/ZCode/scripts/**/*.nu')
assert greater ($files | length) 5 "the glob must see the family"

# The unit leg is the corpus contract: a production file here is a main-only
# entry point or the fork-ops library, so what each one owns is its shape — it
# parses, an entry exposes main, and none opts out of the strict alias law.
# The tests' own files are excluded.
let scripts: Files = ($files | where {|f| not ($f | str contains '/tests/')})
for file in $scripts {
    let src: SourceText = (open --raw $file)
    let entry: Flag = (not ($file | str contains '/scripts/lib/'))
    let hasMain: Flag = ($src =~ '(?m)^\s*(export\s+)?def\s+main')
    if $entry { assert $hasMain $"($file) must expose main" }
    let loose: Flag = ($src | lines | any {|l| ($l | str trim) == '# aliases: loose'})
    assert (not $loose) $"($file) must not opt out of the strict law"
}

let install_src: SourceText = (open --raw '/Users/lattenero/Projects/ZCode/scripts/build-install.nu')
let auto_bootstrap: Flag = ($install_src | str contains 'bootstrap')
assert (not $auto_bootstrap) "build-install.nu must never auto-install Diff Ask: app reinstalls leave the user's plugin registry unchanged"

let found: Findings = (findings $files)
assert equal $found [] ($found | to json)

print $"ZCode scripts structural ok — ($files | length) scripts"
