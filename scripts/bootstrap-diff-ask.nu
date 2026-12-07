#!/Users/lattenero/.local/bin/nu-nightly
# FORK (damian-rafael-lattenero): ensure the Diff Ask plugin is installed.
#
# The fork's Changes button, /diff and the plugin-grid card all resolve the
# plugin at RUNTIME and degrade to stock behavior when it is missing, so
# this step is optional — but the fork is meant to ship with Diff Ask, and
# this script makes that a one-command setup on any machine.
#
# Source resolution:
#   1. local dev checkout (default ~/Projects/zcode-diff-ask, override with
#      ZCODE_DIFF_ASK_REPO) — instant iteration, dist/panel.html is committed
#   2. GitHub repo damian-rafael-lattenero/zcode-diff-ask — no checkout needed
#
# Both sources produce the SAME marketplace id (dev-zcode-diff-ask-5098ef5a,
# from marketplace.json "name"), so the plugin id the fork hardcodes
# (FORK_DIFF_ASK_PLUGIN_ID) stays stable regardless of source. `marketplace
# add` re-binds an existing marketplace to the new source — re-running this
# script just switches local↔GitHub.
#
# Requires the fork app installed at /Applications/ZCode.app (uses its
# bundled runtime). Run AFTER build-install.nu, BEFORE the first app launch.
#
# Migrated from bootstrap-diff-ask.sh on 2026-11-02.

# aliases: strict

use lib/fork-ops.nu *

# The file's vocabulary: every value's role is in its signature, and no raw
# scalar, record or list is spelled inline below.
type HelperPath = string
type RuntimePath = string
type MarketplaceId = string
type PluginId = string
type RepoOverride = oneof<string, nothing>
type LocalRepoPath = string
type HomePath = path
type Flag = bool
type LabelText = string
type MarketplaceSource = string
type SourceRow = record<label: LabelText, source: MarketplaceSource>
type ArgText = string

const HELPER: HelperPath = "/Applications/ZCode.app/Contents/Frameworks/ZCode Helper.app/Contents/MacOS/ZCode Helper"
const RUNTIME: RuntimePath = "/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs"
const MARKETPLACE_ID: MarketplaceId = "dev-zcode-diff-ask-5098ef5a"
const PLUGIN_ID: PluginId = "diff-ask@dev-zcode-diff-ask-5098ef5a"
const GITHUB_SLUG: MarketplaceSource = "damian-rafael-lattenero/zcode-diff-ask"

# pure: the local checkout to try first — ZCODE_DIFF_ASK_REPO when it is set
# (even empty, exactly as the old inline default behaved), else the owner's
# conventional path under $HOME.
export def local-repo [override: RepoOverride, home: HomePath]: nothing -> LocalRepoPath {
    if $override == null {
        $home | path join "Projects/zcode-diff-ask"
    } else {
        $override
    }
}

# pure: which marketplace source, and the sentence that says it. A local
# checkout wins only when marketplace.json is there; the GitHub repo otherwise.
export def source-row [localRepo: LocalRepoPath, hasManifest: Flag]: nothing -> SourceRow {
    if $hasManifest {
        {label: ('local checkout ' + $localRepo), source: $localRepo}
    } else {
        {label: ('GitHub (' + $GITHUB_SLUG + ')'), source: $GITHUB_SLUG}
    }
}

# The app's own runtime speaks the plugin CLI. ELECTRON_RUN_AS_NODE turns
# the Helper into a plain Node process (the fork's documented trick).
# effect: runs the app's bundled runtime
def zc [helper: HelperPath, runtime: RuntimePath, ...args: ArgText]: nothing -> nothing {
    with-env {ELECTRON_RUN_AS_NODE: "1"} {
        ^$helper $runtime plugins ...$args
    }
}

# effect: installs the plugin through the app's own CLI
def main []: nothing -> nothing {
    if not (is-exec $HELPER) {
        fail "[diff-ask]" $"($HELPER) missing — install the fork first \(scripts/build-install.nu\)"
    }
    if not (($RUNTIME | path type) == "file") {
        fail "[diff-ask]" $"($RUNTIME) missing — install the fork first \(scripts/build-install.nu\)"
    }

    let override: RepoOverride = $env.ZCODE_DIFF_ASK_REPO?
    let local_repo: LocalRepoPath = (local-repo $override $nu.home-dir)
    let hasManifest: Flag = (($local_repo | path join "marketplace.json") | path exists)
    let row: SourceRow = (source-row $local_repo $hasManifest)
    print $"[diff-ask] source: ($row.label)"

    print $"[diff-ask] marketplace add \(creates or re-binds ($MARKETPLACE_ID))..."
    zc $HELPER $RUNTIME marketplace add $row.source

    print "[diff-ask] marketplace refresh..."
    zc $HELPER $RUNTIME marketplace update $MARKETPLACE_ID

    # install is idempotent: fresh → installs, existing → reinstalls at
    # latest (a version rollback needs `plugins uninstall` first).
    print "[diff-ask] install..."
    zc $HELPER $RUNTIME install $PLUGIN_ID

    print $"[diff-ask] done — plugin ($PLUGIN_ID). Restart ZCode if it is running."
}
