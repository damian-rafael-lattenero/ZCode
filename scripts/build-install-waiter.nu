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

# The file's vocabulary: every value's role is in its signature, and no raw
# scalar, record or list is spelled inline below.
type RepoPath = path
type ZipPath = string
type MaybeZip = oneof<string, nothing>
type InstallerPath = path
type ArgList = list<string>
type Flag = bool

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
    # The 2 s poll is a JUSTIFIED wait (the waiting law's probe exception):
    # it waits for an ABSENCE — a process exit has no file event to watch,
    # the job is launchd-owned (detached), and each pass is one cheap ps.
    while (zcode-running) {
        sleep 2sec
    }
    print "[waiter] app quit — swapping"
    let installer: InstallerPath = (installer-path $repo)
    let args: ArgList = (installer-args $zip $keep_prev)
    ^$installer ...$args
}
