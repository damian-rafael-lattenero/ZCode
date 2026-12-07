#!/Users/lattenero/.local/bin/nu-nightly
# FORK (damian-rafael-lattenero): bring upstream zai-org/ZCode changes into
# the fork's `damian` branch. See FORK.md for the full ritual and the
# version ledger.
# Usage: scripts/sync-upstream.nu
#
# Migrated from sync-upstream.sh on 2026-11-02.

use lib/fork-ops.nu *

# The file's vocabulary: every value's role is in its signature, and no raw
# scalar, record or list is spelled inline below.
type ToolPath = string
type LogPrefix = string
type StepLabel = string
type Work = closure
type ExitCode = int
type OutputText = string
type CommandResult = record<exit_code: ExitCode, stdout: OutputText, stderr: OutputText>
type RepoPath = path
type VersionText = string
type CommitCount = int
type BranchName = string
type DirtyStatus = string
type TagName = string
# boundary: package.json read from upstream/main is external repository data; parsed once into its typed version field.
type UpstreamPackage = record<version: VersionText>

const MISE: ToolPath = "/opt/homebrew/bin/mise"

# One gated step: nu does NOT raise on an external's non-zero exit, so a
# bare `^git fetch/merge` or a failing gate SILENTLY CONTINUES — a stale
# fetch false-passed "up to date" and a conflicted merge would run the test
# suite against a broken tree (the 22/11 audit finding). complete + the
# fork's fail voice (which announces LOUD) is the honest gate.
def gated [prefix: LogPrefix, what: StepLabel, steps: Work]: nothing -> nothing {
    let r: CommandResult = (do $steps | complete)
    if $r.exit_code != 0 {
        print -e ($r.stderr | str trim)
        fail $prefix $"($what) failed — exit ($r.exit_code)"
    }
}

# The release tag as a value: one format, one day, the upstream version.
type TagDate = string

export def tag-name [version: VersionText, day: TagDate]: nothing -> TagName {
    $"damian-v($version)-($day)"
}

def main []: nothing -> nothing {
    let repo: RepoPath = ($env.FILE_PWD | path dirname)
    cd $repo

    print "[fork] fetching upstream..."
    gated "[fork]" "git fetch upstream" {|| ^git fetch upstream main }

    let behind: CommitCount = (^git rev-list --count damian..upstream/main | str trim | into int)
    if $behind == 0 {
        print "[fork] damian is already up to date with upstream/main."
        return
    }
    let upstream_pkg: UpstreamPackage = (^git show upstream/main:package.json | from json)
    let upstream_version: VersionText = $upstream_pkg.version
    print $"[fork] ($behind) upstream commit\(s\) to merge. Upstream version:"
    print $"  upstream: ($upstream_version)"

    let branch: BranchName = (^git branch --show-current | str trim)
    if $branch != "damian" {
        fail "[fork]" $"not on branch damian \(on '($branch)'\). Aborting."
    }
    let dirty: DirtyStatus = (^git status --porcelain | str trim)
    if not ($dirty | is-empty) {
        fail "[fork]" "working tree is dirty. Commit or stash first."
    }

    print "[fork] merging upstream/main into damian..."
    gated "[fork]" "git merge upstream/main" {|| ^git merge upstream/main }

    print "[fork] gates: the fork test suite (vitest.fork.config.ts) + typecheck..."
    gated "[fork]" "the fork test suite" {|| ^$MISE exec -- pnpm exec vitest run -c vitest.fork.config.ts }
    gated "[fork]" "typecheck" {|| ^$MISE run typecheck }

    let merged_pkg: UpstreamPackage = (^git show upstream/main:package.json | from json)
    let merged_version: VersionText = $merged_pkg.version
    let tag: TagName = (tag-name $merged_version (date now | format date "%Y%m%d"))

    print ""
    print "[fork] merge complete. Next steps:"
    print "  1. Review the merge (conflicts, if any, should touch only the [fork] files)."
    print "  2. scripts/build-install.nu          # rebuild + swap /Applications/ZCode.app"
    print "  3. git push origin damian"
    print $"  4. git tag '($tag)' && git push origin '($tag)'"
    print "  5. Append the tag to FORK.md's ledger."
}
