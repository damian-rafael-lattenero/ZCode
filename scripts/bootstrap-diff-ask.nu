#!/Users/lattenero/.local/bin/nu-nightly
# FORK (damian-rafael-lattenero): opt-in installer of the KOTLIN Diff Ask plugin.
#
# App reinstall MUST NEVER call this: build-install.nu leaves the user's plugin
# registry alone. This script exists only for an explicit plugin install from
# the Kotlin repo's staged local marketplace.
#
# Source resolution:
#   1. local staged marketplace: ~/Projects/diff-ask-kotlin/build/local-marketplace
#      (build it first with ./gradlew packagePlugin in that repo)
#   2. ZCODE_DIFF_ASK_REPO overrides the path (even empty, matching the old contract)
#
# The marketplace id is dev-zcode-diff-ask-5098ef5a (from marketplace.json
# "name"), the same id the fork UI hardcodes. If the staged marketplace is
# missing, this script refuses — it never falls back to the retired JS repo.
#
# Requires the fork app installed at /Applications/ZCode.app (uses its
# bundled runtime). Standalone only; restart ZCode after installing.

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
type ArgText = string

const HELPER: HelperPath = "/Applications/ZCode.app/Contents/Frameworks/ZCode Helper.app/Contents/MacOS/ZCode Helper"
const RUNTIME: RuntimePath = "/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs"
const MARKETPLACE_ID: MarketplaceId = "dev-zcode-diff-ask-5098ef5a"
const PLUGIN_ID: PluginId = "diff-ask@dev-zcode-diff-ask-5098ef5a"

# pure: the staged Kotlin marketplace to install — ZCODE_DIFF_ASK_REPO when it
# is set (even empty, matching the old contract), else the Kotlin repo's stage.
export def local-repo [override: RepoOverride, home: HomePath]: nothing -> LocalRepoPath {
    if $override == null {
        $home | path join "Projects/diff-ask-kotlin/build/local-marketplace"
    } else {
        $override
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

# effect: installs the Kotlin plugin through the app's own CLI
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
    if not $hasManifest {
        fail "[diff-ask]" $"Kotlin marketplace not staged at ($local_repo) — build it first: cd ~/Projects/diff-ask-kotlin && ./gradlew packagePlugin"
    }
    print $"[diff-ask] source: local Kotlin marketplace ($local_repo)"

    print $"[diff-ask] marketplace add \(creates or re-binds ($MARKETPLACE_ID))..."
    zc $HELPER $RUNTIME marketplace add $local_repo

    print "[diff-ask] marketplace refresh..."
    zc $HELPER $RUNTIME marketplace update $MARKETPLACE_ID

    # install is idempotent: fresh → installs, existing → reinstalls at
    # latest (a version rollback needs `plugins uninstall` first).
    print "[diff-ask] install..."
    zc $HELPER $RUNTIME install $PLUGIN_ID

    print $"[diff-ask] done — plugin ($PLUGIN_ID). Restart ZCode if it is running."
}
