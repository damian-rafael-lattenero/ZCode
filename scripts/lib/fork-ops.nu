# Shared helpers for the fork's own scripts.
#
# The fork's operational surface is typed Nushell (see FORK.md and
# docs/plan-compass.md §Nushell). The shebang pins the interpreter:
# ~/.local/bin/nu-nightly (0.116.2-nightly.28 at the time of the
# migration). `nu-check --debug` is the gate.

# The announce rung lives in nushell-fp (single source, audit wave 6): the
# 10/11 lesson (a null param is a PARSE error) and the silent-by-design law
# ride that module. Imported here so `announce` keeps the same call.
use /Users/lattenero/Scripts/nushell-fp/mods/telegram.nu send-telegram

# The file's vocabulary: every value's role is in its signature, and no raw
# scalar, record or list is spelled inline below.
type LogPrefix = string
type Message = string
type HtmlText = string
type ExecutablePath = string
type Flag = bool
type ExitCode = int
type OutputText = string
type CommandResult = record<exit_code: ExitCode, stdout: OutputText, stderr: OutputText>
type LiveRun = record<code: ExitCode>
type Work = closure
type Pid = int
type PidList = list<Pid>
type PsOutput = string
type CommandLine = string
type BundlePath = string
type TimeoutSecs = int
type VersionText = string

export def log [prefix: LogPrefix, msg: Message]: nothing -> nothing {
    print $"($prefix) ($msg)"
}

export def fail [prefix: LogPrefix, msg: Message]: nothing -> nothing {
    print -e $"($prefix) FAIL: ($msg)"
    # The owner's law (2026-11-11 incident): parens inside an interpolated
    # string are SUBEXPRESSIONS — `(...)` with prose ran external `el` and the
    # failure announce itself crashed. Plain words after the em-dash, no parens.
    announce-loud $"❌ <b>FORK DEPLOY FAILED</b> — ($msg) — check the script output"
    exit 1
}

export def is-exec [path: ExecutablePath]: nothing -> Flag {
    (do { ^test -x $path } | complete).exit_code == 0
}

# Runs a long external with its stdout/stderr INHERITED — every line reaches the
# caller (and, under deploy-all, its tee/awk) the moment the child writes it — and
# still answers the exit code. `complete` collects everything and prints at the end:
# that is why a six-minute build looked frozen (measured 1/12: the fork leg's log
# grew by 3.5k lines only when the bundle exited). `try` catches the raised non-zero
# exit (0.117) and $env.LAST_EXIT_CODE carries the code into the catch; a RAISED
# nu error (not an exit) must never read as success, so a 0 there maps to 1.
export def run-live [work: Work]: nothing -> LiveRun {
    try {
        do $work
        {code: 0}
    } catch {
        let code: ExitCode = ($env.LAST_EXIT_CODE | default 1 | into int)
        {code: (if $code == 0 { 1 } else { $code })}
    }
}

# ZOMBIE-PROOF (measured, 17:36 incident): nu's builtin `ps` reports the old
# name for a dead-but-unreaped process, so `name == ZCode` lied about a
# zombie. The EXTERNAL ps reports `<defunct>`, and the exact comm "ZCode"
# excludes every Helper. Only a live process counts.
#
# THE PADDING TRAP (measured 1/12 on 0.117.0, the reason the app stopped
# restarting): `ps -axo pid=,comm=` right-pads the pid with spaces, and
# `parse "{pid} {comm}"` puts that padding inside `comm` while leaving `pid`
# EMPTY — so `where comm == ZCode` matched nothing, the pid list was empty,
# `force-kill-pids []` answered true by contract, and the deploy swapped the
# bundle under the STILL-RUNNING app (`open -a` only re-activated it). An
# anchored regex is whitespace-proof; `zcode-running` derives from the same
# list so the two can never disagree again.
# The pure core of `zcode-pids`: parse EXTERNAL `ps -axo pid=,comm=` output.
# Exported so the padding trap has a test that does not depend on a live app.
export def parse-zcode-pids [ps_output: PsOutput]: nothing -> PidList {
    ($ps_output
        | lines
        | parse -r '^\s*(?<pid>\d+)\s+(?<comm>.+)$'
        | where comm == ZCode
        | get pid
        | into int)
}

export def zcode-pids []: nothing -> PidList {
    parse-zcode-pids (^ps -axo pid=,comm=)
}

export def zcode-running []: nothing -> Flag {
    not ((zcode-pids) | is-empty)
}

# The truthful "which bundle is this process from" source (measured 27/11,
# nushell-kb nu-traps-2026-11-27): argv[0] and comm lie (bare "ZCode"), and
# `pgrep -x ZCode` finds nothing though the process exists. The process's own
# text segment names the real executable inside the bundle.
export def bundle-root-of [pid: Pid]: nothing -> BundlePath {
    let r: CommandResult = (do { ^lsof -p $pid -a -d txt -Fn } | complete)
    if $r.exit_code != 0 { return "" }
    let line: CommandLine = ($r.stdout | lines | where {|l| $l | str starts-with "n"} | first | default "")
    if ($line | is-empty) { return "" }
    ($line | str substring 1.. | path dirname | path dirname | path dirname)
}

# A bounded wait on the LAUNCH event — a live process whose text segment is
# THIS bundle — with a deadline and a 0 sentinel the caller must branch on.
# `open`'s zero is not proof of a launch: LaunchServices bounces into an
# already-running app that shares the bundle id and still exits 0 (measured
# 27/11), so the pid is the only honest receipt.
export def await-launch [bundle: BundlePath, timeout_secs: TimeoutSecs]: nothing -> Pid {
    for _ in 1..$timeout_secs {
        for pid in (zcode-pids) {
            if (bundle-root-of $pid) == $bundle { return $pid }
        }
        sleep 1sec
    }
    0
}

# THE FORCE-QUIT LAW (27/11, the owner's order after the 12:12 modal — a
# quit-confirmation popup blocked a bot-launched deploy for 40 minutes:
# "I want to force quit always ZCode, even if it is running, from the Mac
# or from the bot"): a confirm dialog is a refusal, and a deploy never
# negotiates with a modal. The ladder never touches the quit-event path the
# dialog lives on: SIGTERM (the clean flush chance; sessions persist
# continuously so nothing durable is lost) → ≤6 s → SIGKILL (the kernel
# ends it; no dialog survives it) → ≤6 s. Generic by design — pids in,
# dead-or-false out — so a dummy process can prove it live. False only for
# an unkillable process, which hands the decision to the armed waiter.
export def force-kill-pids [pids: PidList]: nothing -> Flag {
    if ($pids | is-empty) { return true }
    mut alive: PidList = $pids
    for p in $pids {
        do -i { ^kill -TERM $p }
    }
    for _ in 1..6 {
        sleep 1sec
        $alive = ($pids | where {|p| (do { ^kill -0 $p } | complete).exit_code == 0 })
        if ($alive | is-empty) { return true }
    }
    for p in $pids {
        do -i { ^kill -9 $p }
    }
    for _ in 1..6 {
        sleep 1sec
        $alive = ($pids | where {|p| (do { ^kill -0 $p } | complete).exit_code == 0 })
        if ($alive | is-empty) { return true }
    }
    false
}

export def app-version []: nothing -> VersionText {
    (^defaults read /Applications/ZCode.app/Contents/Info.plist CFBundleShortVersionString | str trim)
}

# One-shot Telegram announce, independent of the app and of the bot's
# transport: token/chat come from the config the poller itself reads. The
# announcement NEVER breaks the caller (do -i + catch).
export def announce [text: Message]: nothing -> nothing {
    send-telegram $text
}

# THE LOUD VOICE (the owner's order, 10/11: "a loud notice when each script
# ends"): HTML bold for the END of a deploy and for every
# failure — the phone cannot skim past them. Same never-breaks contract.
export def announce-loud [html: HtmlText]: nothing -> nothing {
    send-telegram --html $html
}
