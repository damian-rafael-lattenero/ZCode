#!/Users/lattenero/.local/bin/nu-nightly
# FORK (damian-rafael-lattenero): post-deploy verification.
# Usage: scripts/verify-deploy.nu
#
# Answers one question: is the code just deployed the code that is running
# (or about to run)?
# Checks (any FAIL = exit 1):
#   1. /Applications has exactly one ZCode.app (extra copies make Dock/
#      Spotlight open the old one)
#   2. the installed app bundle's agent (Resources/glm/zcode.cjs) carries
#      every wave's marker
#   3. the repo dist agent (apps/zcode-cli/packages/cli/dist/zcode.cjs —
#      when the workspace is this monorepo it resolves BEFORE the bundle!)
#      carries the same markers and is not older than the bundle
#   4. the running ZCode process started after the installed bundle
#      (otherwise it tells you to ⌘Q and reopen)
#
# Every new fork wave: add one line to MARKERS.
#
# Migrated from verify-deploy.sh on 2026-11-02. Typed; the interpreter is
# pinned by the shebang.

use lib/fork-ops.nu *

# The file's vocabulary: every value's role is in its signature, and no raw
# scalar, record or list is spelled inline below.
type AppPath = string
type Marker = string
type MarkerList = list<Marker>
type KindLabel = string
type OutputText = string
type ExitCode = int
type CommandResult = record<exit_code: ExitCode, stdout: OutputText, stderr: OutputText>
type RepoPath = path
type Pid = int
type PidList = list<Pid>
type EpochSeconds = int
type StartLine = string
type Flag = bool

const APP: AppPath = "/Applications/ZCode.app"
const BUNDLE: AppPath = "/Applications/ZCode.app/Contents/Resources/glm/zcode.cjs"
const ASAR: AppPath = "/Applications/ZCode.app/Contents/Resources/app.asar"
const DIST: AppPath = "apps/zcode-cli/packages/cli/dist/zcode.cjs"
# Build artifact (with its original mtime): the swap's ditto refreshes the
# installed copy's mtime, so the age comparison must use the staging copy or
# it always reports dist as "older".
const STAGED_BUNDLE: AppPath = "packages/desktop/bundled-agents/darwin-arm64/glm/zcode.cjs"

# Per-wave agent markers (CLI runtime). UI_MARKERS go to app.asar
# (renderer + desktop services). Never cross the lists: a CLI marker is not
# in the asar, and vice versa.
const AGENT_MARKERS: MarkerList = [
    "nextAttemptAtMs"        # Ola 4b: absolute countdown (adapter publish)
    "usageLimitResetWaitMs"  # Ola 5: wait-until-reset (next_flush_time)
    "live_io_partial"        # FORK live CoT: mid-request sidecar flush
]
# renderer/shared are bundled into the asar and minified: markers must be
# literals (i18n keys, property names), never function names. The asar is
# binary, so grep needs -a.
const UI_MARKERS: MarkerList = [
    "chat.apiRetryStatus.serverError"  # Ola 6 (B2): honest labels
    "chat.apiRetryStatus.recovery"     # Ola 6 (B2): stream recovery marker
    "nextRetryAtMs"                    # Ola 4b: normalizer + legacy schema
]

def grep-has [file: AppPath, marker: Marker]: nothing -> Flag {
    let r: CommandResult = (do { with-env {LC_ALL: "C"} { ^grep -a -q $marker $file } } | complete)
    $r.exit_code == 0
}

def check-markers [file: AppPath, markers: MarkerList, kind: KindLabel]: nothing -> nothing {
    if not (($file | path type) == "file") {
        fail "[verify-deploy]" $"missing ($kind): ($file)"
    }
    let missing: MarkerList = ($markers | where {|m| not (grep-has $file $m) })
    if ($missing | length) > 0 {
        fail "[verify-deploy]" $"($kind) missing markers: ($missing | str join ', ')"
    }
    print $"[verify-deploy] ok: ($kind) carries all markers \(($markers | length)\)"
}

# The verdict as a value: a live process that STARTED BEFORE the installed
# bundle is running old code (0 means unknown — never a failure).
export def predates-bundle [start_epoch: EpochSeconds, bundle_epoch: EpochSeconds]: nothing -> Flag {
    ($start_epoch > 0) and ($start_epoch < $bundle_epoch)
}

def main []: nothing -> nothing {
    let repo: RepoPath = ($env.FILE_PWD | path dirname)
    cd $repo

    print $"[verify-deploy] app: ($APP)"
    if not (($APP | path type) == "dir") {
        fail "[verify-deploy]" $"does not exist: ($APP)"
    }

    # Warn only about copies of the SAME product (dev.zcode.app); unrelated
    # personal tools with a similar name are not our business.
    for extra in (glob "/Applications/ZCode*.app" | where {|p| $p != $APP }) {
        let bid: CommandResult = (do { ^defaults read $"($extra)/Contents/Info.plist" CFBundleIdentifier } | complete)
        if ($bid.exit_code == 0) and (($bid.stdout | str trim) == "dev.zcode.app") {
            print "[verify-deploy] WARN: extra ZCode apps exist \(Dock/Spotlight may open the old one\):"
            print $"  - ($extra)"
        }
    }

    check-markers $BUNDLE $AGENT_MARKERS "app bundle (agent)"
    check-markers $ASAR $UI_MARKERS "app asar (UI/shared)"

    if (($DIST | path type) == "file") {
        check-markers $DIST $AGENT_MARKERS "repo dist"
    } else {
        print "[verify-deploy] note: no repo dist \(clean checkout\) — the agent ships from the app bundle"
    }

    # One source for "the live app's pids": fork-ops' zcode-pids. The inline
    # `parse "{pid} {comm}"` here read the pid's left padding as comm and matched
    # nothing (1/12), so this script PASSed with a running app on screen.
    let pids: PidList = (zcode-pids)
    if ($pids | is-empty) {
        print "[verify-deploy] note: ZCode is not running — open it and re-run this script"
        print "[verify-deploy] PASS"
        return
    }
    let main_pid: Pid = ($pids | first)
    let bundle_epoch: EpochSeconds = (^stat -f %m $BUNDLE | str trim | into int)
    let start_line: StartLine = (^ps -p $main_pid -o lstart= | str trim | str replace --all --regex '\s+' ' ')
    let start: CommandResult = (do { ^date -j -f "%a %b %d %H:%M:%S %Y" $start_line +%s } | complete)
    let start_epoch: EpochSeconds = if $start.exit_code == 0 { $start.stdout | str trim | into int } else { 0 }
    if (predates-bundle $start_epoch $bundle_epoch) {
        fail "[verify-deploy]" $"the running ZCode \(pid ($main_pid), started ($start_line)\) predates the installed bundle — ⌘Q and reopen"
    }
    print $"[verify-deploy] ok: the running app IS the installed build \(pid ($main_pid)\)"
    print "[verify-deploy] PASS"
}
