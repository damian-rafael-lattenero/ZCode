#!/Users/lattenero/.local/bin/nu-nightly
# upstream-sync-watch.nu — daily launchd one-shot: did zai-org/ZCode publish a
# source sync newer than v3.18.2 on upstream/main? When a "chore: sync ZCode
# source vX" commit lands, announce ONCE on Telegram — that is merge time for
# the fork (20/11 law: binaries ship first, the source mirror lags days).
#
# State: ~/.zcode/fork/upstream-watch.json {lastTip, announcedTip}.
# Honest doors: git/network failure -> log + exit 1 (no Telegram spam for a
# mere offline day); announce never breaks (fork-ops contract); one announce
# per tip. The fork's updater stays hard-disabled — this watcher is the ONLY
# upgrade signal.

use lib/fork-ops.nu [announce, log]

# The file's vocabulary: every value's role is in its signature, and no raw
# scalar, record or list is spelled inline below. The type aliases (the
# owner's 22/11 law): the shapes read once, the signatures spell the name.
type RepoPath = string
type StatePath = string
type TipSha = string
type SubjectLine = string
type SubjectLines = list<SubjectLine>
type LogPrefix = string
type ExitCode = int
type OutputText = string
type CommandResult = record<exit_code: ExitCode, stdout: OutputText, stderr: OutputText>
type Flag = bool
# boundary: the watcher's state file is on-disk JSON written by a prior run; parsed once into WatchState.
type WatchState = record<lastTip: TipSha, announcedTip: TipSha>

const REPO: RepoPath = "/Users/lattenero/Projects/ZCode"
const STATE_PATH: StatePath = "/Users/lattenero/.zcode/fork/upstream-watch.json"
# The tip at watcher birth: upstream/main == v3.18.2 (already merged into damian).
const SEED_TIP: TipSha = "fec975905a2abd4c07e35c40d51fa097a2258ec9"

def load-state []: nothing -> WatchState {
    try {
        open --raw $STATE_PATH | from json
    } catch {
        {lastTip: $SEED_TIP, announcedTip: ""}
    }
}

def save-state [st: WatchState]: nothing -> nothing {
    mkdir ($STATE_PATH | path dirname)
    $st | to json | save -f $STATE_PATH
}

def remote-tip []: nothing -> TipSha {
    let out: CommandResult = (do { ^git -C $REPO ls-remote upstream } | complete)
    if $out.exit_code != 0 {
        log "[watch]" $"ls-remote failed — ($out.stderr | str trim)"
        exit 1
    }
    $out.stdout
    | lines
    | split column "\t" sha ref
    | where ref == "refs/heads/main"
    | get sha.0
    | str trim
}

def new-subjects [old: TipSha, new: TipSha]: nothing -> SubjectLines {
    let fetched: CommandResult = (do { ^git -C $REPO fetch upstream } | complete)
    if $fetched.exit_code != 0 {
        log "[watch]" $"fetch failed — ($fetched.stderr | str trim)"
        exit 1
    }
    let out: CommandResult = (do { ^git -C $REPO log --format=%s $"($old)..($new)" } | complete)
    if $out.exit_code != 0 {
        log "[watch]" $"git log failed — ($out.stderr | str trim)"
        exit 1
    }
    $out.stdout | lines
}

# The announcement decision and the state it writes, as one value: announce
# once per tip that carries a source sync, and remember what was announced.
type WatchDecision = record<announce: Flag, state: WatchState, syncs: SubjectLines>

export def decide [state: WatchState, tip: TipSha, subjects: SubjectLines]: nothing -> WatchDecision {
    let syncs: SubjectLines = ($subjects | where {|s| ($s | str contains "sync ZCode source")})
    let due: Flag = ($tip != $state.lastTip) and ($syncs | is-not-empty) and ($state.announcedTip != $tip)
    let next: WatchState = {
        lastTip: $tip
        announcedTip: (if $due { $tip } else { $state.announcedTip })
    }
    {announce: $due, state: $next, syncs: $syncs}
}

def check []: nothing -> ExitCode {
    let st: WatchState = (load-state)
    let tip: TipSha = (remote-tip)
    if ($tip == $st.lastTip) {
        # Idempotent baseline write: the state file exists from the first run on.
        save-state $st
        log "[watch]" $"no change — upstream/main tip ($tip)"
        return 0
    }
    let subjects: SubjectLines = (new-subjects $st.lastTip $tip)
    let d: WatchDecision = (decide $st $tip $subjects)
    if $d.announce {
        announce $"🚨 ZCode upstream — source sync landed — ($d.syncs | str join ' | ') — time to merge and deploy the fork"
    } else {
        log "[watch]" $"tip moved without a source sync — ($subjects | str join ' | ')"
    }
    save-state $d.state
    0
}

def main []: nothing -> ExitCode {
    check
}
