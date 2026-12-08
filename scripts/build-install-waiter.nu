#!/Users/lattenero/.local/bin/nu-nightly
# The detached half of `build-install.nu --when-quit`.
#
# launchd owns this process (launchctl submit), so it survives the caller
# and the app: a bare & or nohup still dies with the caller's process
# group — start_new_session was the only interrupt-proof detach in bash;
# a submitted launchd job is the native equivalent and one less language.
#
# It waits for ZCode to quit, then installs the zip with --yes (which
# reopens the app and announces the swap).

# aliases: strict

use lib/fork-ops.nu *
# The logging law's primitive: the wait logs its start and never runs a silent
# minute.
use /Users/lattenero/Scripts/lib/log.nu [log-step]

# The file's vocabulary: every value's role is in its signature, and no raw
# scalar, record or list is spelled inline below.
type RepoPath = path
type ZipPath = string
type MaybeZip = oneof<string, nothing>
type InstallerPath = path
type ArgList = list<string>
type Flag = bool
type Seconds = int
type Count = int

# The wait's constants: a 2 s probe cadence (the shape the waiter always had),
# a day of attempts as the budget, and one log line per 30 attempts (60 s).
const WAIT_STEP: Seconds = 2
const WAIT_GAPS: Count = 43200
const LOG_EVERY: Count = 30

# pure: the installer this waiter swaps with.
export def installer-path [repo: RepoPath]: nothing -> InstallerPath {
    $repo | path join "scripts/build-install.nu"
}

# pure: the installer argv — --yes --zip <zip>, with --keep-prev appended LAST
# only when the caller asked for it.
export def installer-args [zip: ZipPath, keepPrev: Flag]: nothing -> ArgList {
    let base: ArgList = ["--yes" "--zip" $zip]
    if $keepPrev { $base | append "--keep-prev" } else { $base }
}

# pure: the waiter's one refusal — no zip means nothing to install.
export def zip-missing? [zip: MaybeZip]: nothing -> Flag {
    ($zip | is-empty)
}

# effect: waits on the app (zcode-running, fork-ops) and runs the installer
def main [
    --zip: MaybeZip     # the zip to install
    --keep-prev         # forward the previous-build flag
]: nothing -> nothing {
    let repo: RepoPath = ($env.FILE_PWD | path dirname)
    if (zip-missing? $zip) {
        fail "[waiter]" "--zip is required"
    }
    print $"[waiter] armed for ($zip | path basename) — waiting for ZCode to quit..."
    # The quit is a PULL signal — a foreign process exit has no file event — so
    # each `ps` probe IS the event. The cadence stays the old 2 s, the gap is a
    # mailbox deadline (`job recv --timeout` raises at it and the catch is the
    # quiet branch), the budget is a day of attempts, and a line every 60 s
    # keeps the wait from ever running silent.
    let quit: Flag = (0..<$WAIT_GAPS | enumerate | any {|row|
        if ($row.index mod $LOG_EVERY) == 0 {
            log-step $"waiter: ZCode still running, attempt ($row.index + 1) of ($WAIT_GAPS)"
        }
        try { job recv --timeout ($WAIT_STEP * 1sec) } catch { }
        not (zcode-running)
    })
    if not $quit {
        fail "[waiter]" $"ZCode did not quit within ($WAIT_GAPS * $WAIT_STEP / 3600) h — the zip stays at ($zip); install it by hand with scripts/build-install.nu --yes"
    }
    print "[waiter] app quit — swapping"
    let installer: InstallerPath = (installer-path $repo)
    let args: ArgList = (installer-args $zip $keep_prev)
    ^$installer ...$args
}
