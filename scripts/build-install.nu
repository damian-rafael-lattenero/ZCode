#!/Users/lattenero/.local/bin/nu-nightly
# FORK (damian-rafael-lattenero): rebuild the fork and swap it into
# /Applications.
# Usage: scripts/build-install.nu [--keep-prev] [--yes] [--quit] [--when-quit] [--zip <path>]
#
# Ritual (see FORK.md):
#   1. bundle the desktop app from the CURRENT working tree (branch damian)
#   2. verify the produced .app launches from the build output dir (smoke,
#      manual — skipped with --yes: an unattended run pops no windows)
#   3. atomically swap /Applications/ZCode.app (previous build ->
#      ZCode.prev.app when --keep-prev, else discarded; the official app can
#      always be re-downloaded as rollback)
#
# Modes (27/10 lessons — the installer must ALWAYS work):
#   default        interactive: build → smoke → Enter → swap (app must be closed)
#   --yes          unattended: no smoke window, no prompt (CI, detached runs —
#                  a closed stdin used to kill the old script AT the read)
#   --quit         build, then CLOSE ZCode, swap and reopen in one arc. If the
#                  app refuses to quit (its quit handler cancels with -128
#                  while a turn runs), the swap is ARMED instead — the zip
#                  waits for the owner's ⌘Q. A force-kill here would destroy
#                  in-flight work; the deploy is delivered either way.
#   --when-quit    arm a DETACHED launchd job that installs the LAST built zip
#                  the moment the app quits, then reopens it and announces on
#                  Telegram. Damian's whole gesture becomes ⌘Q.
#   --zip <path>   install that zip instead of building (pair with --when-quit).
#
# The build is unsigned/ad-hoc on purpose: the Squirrel auto-updater only
# applies Z.ai-signed payloads, so updates arrive EXCLUSIVELY via
# scripts/sync-upstream.nu.
#
# Migrated from build-install.sh on 2026-11-02. The detach is a launchd
# job (`launchctl submit`), not Python's start_new_session: same guarantee
# (own session, survives the caller) with one less language.

use lib/fork-ops.nu *

const MISE: string = "/opt/homebrew/bin/mise"
const WAITER_LABEL: string = "com.zcode.fork-swap-waiter"

# The fast local path (`--fast`) skips prepare:runtime-assets while every
# agent input is older than the last successful build. The stamp lives OUTSIDE
# the repo: an untracked file in a shared working tree would ride every
# `git status` of every session.
const PREPARE_STAMP: string = "~/Library/Caches/zcode-fork/agent-prepare.stamp"

# The authoritative inputs of prepare:agent-bundle — the CLI bundle and the
# official plugin runtimes. Mirrors the build:desktop-agent inputs in
# apps/zcode-cli/turbo.json; keep the two lists in sync.
def agent-prepare-inputs []: nothing -> list<string> {
    [
        "apps/zcode-cli/packages"
        "apps/zcode-cli/scripts"
        "apps/zcode-cli/dependencies"
        "apps/zcode-cli/package.json"
        "apps/zcode-cli/pnpm-lock.yaml"
        "apps/zcode-cli/pnpm-workspace.yaml"
        "apps/zcode-cli/skills-lock.json"
        "packages/shared/src"
        "packages/provider/src"
        "packages/provider-node/src/zcode-builtin-release.ts"
        "packages/model-option-map/src"
        "config/provider"
        "scripts/builtin-provider-config.mjs"
        "scripts/build-desktop-agent-cli.mjs"
        "scripts/stage-dev-cua-plugin-runtime.mjs"
        "packages/desktop/scripts/prepare-runtime-assets.mjs"
        "packages/desktop/scripts/prepare-agent-node-bundle.mjs"
        "packages/desktop/scripts/stage-agent-bundle.mjs"
        "packages/desktop/scripts/sharp-package-assets.mjs"
        "packages/desktop/scripts/koffi-package-assets.mjs"
        "packages/desktop/scripts/bundled-npm-assets.mjs"
        "package.json"
        "pnpm-lock.yaml"
    ]
}

# Freshness is EVIDENCE, not a guess: the stamp is written only after a
# successful bundle, and one file newer than it (outside generated dirs)
# forces the phase to run again. A failed build leaves the old stamp, so the
# next attempt rebuilds instead of trusting half-staged assets.
def prepare-fresh [repo: string]: nothing -> bool {
    let stamp: path = ($PREPARE_STAMP | path expand)
    if not ($stamp | path exists) { return false }
    if (($stamp | path type) != "file") { return false }
    # Unchanged inputs are only half the contract: the staged bundle must still
    # be there (a clean/wipe invalidates freshness even when the clock agrees).
    let staged: path = ($repo | path join "packages/desktop/bundled-agents/darwin-arm64/glm/zcode.cjs")
    if not ($staged | path exists) { return false }
    let roots: list<string> = (agent-prepare-inputs | each {|rel| $repo | path join $rel } | where {|p| ($p | path exists) })
    if ($roots | is-empty) { return false }
    let env_files: list<string> = ([".env" ".env.production" ".env.development" ".env.development.local"]
        | each {|name| $repo | path join $name }
        | where {|p| ($p | path exists) })
    let all: list<string> = ($roots | append $env_files)
    let probe: record = (do {
        ^find ...$all "(" -name node_modules -o -name dist -o -name out -o -name .turbo -o -name coverage ")" -prune -o -type f -newer $stamp -print
    } | complete)
    if $probe.exit_code != 0 { return false }
    ($probe.stdout | str trim | is-empty)
}

# Stamp the build START, not its end: a source edited while the build ran must
# read as newer on the next deploy instead of being silently trusted.
def stamp-prepare [started: datetime]: nothing -> nothing {
    let stamp: path = ($PREPARE_STAMP | path expand)
    mkdir ($stamp | path dirname)
    let formatted: string = ($started | format date "%Y%m%d%H%M.%S")
    ^touch -t $formatted $stamp
}

def build-bundle [repo: string, fast: bool]: nothing -> record<kind: string, path: string> {
    cd $repo
    print "[fork] node/pnpm via mise..."
    ^$MISE install
    # node_modules FRESH ALWAYS (2026-11-02: the v3.17.1 sync changed
    # pnpm-lock.yaml and the bundle compiled against node_modules from 2026-10-23
    # — the CLI resolved the hoisted zod v4 instead of the lockfile's v3 and tsc
    # exploded across 40 files). frozen-lockfile: if package.json and the lock
    # disagree, it screams — the right gate for a build.
    # THE MUTE STRETCHES ON THE PHONE (2026-11-04: the owner read 15 min of
    # silence during this stretch — announce on every long phase; the announce
    # never breaks the run).
    print "[fork] pnpm install --frozen-lockfile (node_modules against the lock)..."
    announce "🚀 Fork ZCode deploy — pnpm install --frozen-lockfile (seconds when warm)…"
    # STREAM, never collect (1/12): `| complete` buffers the whole phase and prints
    # it when the child exits — the wave's tee/awk then has nothing to relay and a
    # live build looks frozen. run-live inherits stdout/stderr and still answers the
    # exit code. append-only: pnpm prints resolution lines even off a TTY.
    let install: record = (run-live {
        ^$MISE exec -- node scripts/mise-run.mjs pnpm install --frozen-lockfile --reporter=append-only
    })
    if $install.code != 0 {
        fail "[fork]" $"pnpm install failed \(exit ($install.code)\)"
    }
    # FAST LOCAL PATH (2026-12-02): a full deploy measured 62 s building the
    # agent bundle TWICE (bundle.mjs ran prepare:runtime-assets, then pnpm build
    # ran it again — fixed at the source) and 180 s in electron-builder where
    # ~90 s were the 223 MB zip + 243 MB dmg the local install never reads.
    # --fast: prepare runs only when an agent input changed (stamp below), and
    # electron-builder builds the unpacked app that install-app copies directly.
    let skip_prepare: bool = ($fast and (prepare-fresh $repo))
    if $skip_prepare {
        print "[fork] prepare:runtime-assets SKIPPED — no agent input newer than the last successful build"
    }
    let mode: string = (if $fast { "fast: app dir only, no dmg/zip" } else { "full: dmg+zip" })
    print $"[fork] bundle:desktop — ($mode)..."
    announce $"🚀 Fork ZCode deploy — bundle:desktop \(($mode))…"
    let started: datetime = (date now)
    let extra_env: record = (if $fast {
        {
            ZCODE_BUNDLE_DIR: "1"
            ZCODE_SKIP_SOURCEMAP_CLEANUP: "1"
        }
    } else {
        {}
    } | merge (if $skip_prepare { { ZCODE_SKIP_PREPARE: "1" } } else { {} }))
    let bundle: record = (run-live {
        with-env ({
            ZCODE_ENV: "production"
            CSC_IDENTITY_AUTO_DISCOVERY: "false"
            ELECTRON_MIRROR: "https://artifacts.electronjs.org/"
            # Fork law: freeze the auto-updater OFF at build time (empty string reads
            # as disabled in scripts/build-time-config.mjs). Belt-and-suspenders for
            # the hard disable in packages/desktop/src/main/index.ts — a live updater
            # would self-swap the fork for the official build.
            ZCODE_AUTO_UPDATE: ""
        } | merge $extra_env) {
            ^$MISE exec -- node scripts/mise-run.mjs pnpm bundle:desktop
        }
    })
    if $bundle.code != 0 {
        fail "[fork]" $"bundle:desktop failed \(exit ($bundle.code)\)"
    }
    # Only a SUCCESSFUL bundle stamps freshness; a failure leaves the old stamp
    # so the next deploy re-runs prepare instead of trusting half-staged assets.
    stamp-prepare $started
    if $fast {
        let apps: list<string> = (glob ($repo | path join "packages/desktop/dist/mac-arm64/*.app"))
        if ($apps | is-empty) {
            fail "[fork]" "the build produced no dist/mac-arm64/*.app"
        }
        let app: string = ($apps | first)
        announce $"✅ Fork ZCode deploy — built \(($app | path basename)) \(fast\)"
        return ({ kind: "app", path: $app })
    }
    let zips: table = (ls ($repo | path join "packages/desktop/dist")
        | where name =~ 'ZCode-.*-mac-arm64\.zip$'
        | sort-by modified -r)
    if ($zips | is-empty) {
        fail "[fork]" "the build produced no ZCode-*-mac-arm64.zip"
    }
    announce $"✅ Fork ZCode deploy — built \(($zips | first).name | path basename\)"
    ({ kind: "zip", path: (($zips | first).name) })
}

# THE FORCE CLOSE (27/11, the owner's order after the 12:12 modal blocked a
# bot-launched deploy for ~40 minutes: "force quit always ZCode, even if it
# is running, from the Mac or from the bot"): the deploy never negotiates
# with the quit-confirmation dialog. The graceful osascript quit rode
# exactly the quit-event path where that dialog lives — measured today: it
# canceled with -128, the script armed the waiter, and the phone saw no
# notice for 40 minutes. Now: SIGTERM → ≤6 s → SIGKILL → ≤6 s. The sessions
# store persists continuously, so nothing durable is lost; returns false
# only for an unkillable process, which hands the decision to the armed
# waiter as before.
def quit-zcode []: nothing -> bool {
    if not (zcode-running) { return true }
    announce "🔒 force-closing ZCode for the swap — no dialogs, ≤12 s…"
    let pids: list<int> = (zcode-pids)
    # A live app with an empty pid list is the 1/12 defect: the pid parse lied,
    # the kill was a no-op and the swap landed under a running process. Refuse
    # the arc instead of reporting a success nobody can see.
    if ($pids | is-empty) {
        print -e "[fork] ERROR: ZCode is running but its pid did not resolve — swap refused"
        return false
    }
    force-kill-pids $pids | ignore
    # The EFFECT is the receipt: the process is gone, not that a helper answered.
    # A zombie is dead (its comm is `<defunct>`, so zcode-pids ignores it) even
    # while kill -0 still succeeds until launchd reaps it.
    not (zcode-running)
}

# One swap for both build products: the zip path stages an extracted .app, the
# fast path passes dist/mac-arm64/<Product>.app directly. Same guard, same
# replacement.
def swap-app [app: string, keep_prev: bool]: nothing -> nothing {
    if not (($app | path type) == "dir") {
        fail "[fork]" $"app bundle does not exist: ($app)"
    }
    # THE SWAP NEEDS A CLOSED APP (1/12 incident): swapping under a live process
    # leaves the OLD app running from the replaced bundle while `open -a` only
    # re-activates it — the deploy looks green and nothing restarted. The --quit
    # arc closes the app first; every path refuses here rather than half-swapping.
    if (zcode-running) {
        fail "[fork]" "ZCode is still running — the swap refused; quit it (⌘Q) or use --when-quit."
    }
    if $keep_prev and (("/Applications/ZCode.app" | path type) == "dir") {
        rm -rf "/Applications/ZCode.prev.app"
        ^mv "/Applications/ZCode.app" "/Applications/ZCode.prev.app"
        print "[fork] previous build kept at /Applications/ZCode.prev.app"
    } else {
        rm -rf "/Applications/ZCode.app"
    }
    ^ditto $app "/Applications/ZCode.app"
}

# Sign, seed and relaunch the swapped bundle. Shared by both install paths so
# a fast deploy cannot skip a step the full one performs.
def finalize-install [repo: string]: nothing -> nothing {
    # THE KEYCHAIN LAW (12/11, CORRECTED by the web — hermes-agent #91115):
    # macOS adjudicates keychain access by the item's PARTITION LIST, which
    # accumulates the requesting binaries' CDSHASH — not the designated
    # requirement. Every deploy changes the cdhash → one login-password
    # prompt per deploy EVEN with a stable identity (three machines and a
    # controlled relaunch-vs-update experiment confirm it; the official
    # Z.ai app never prompted because its Developer-ID teamid matched the
    # partition). The stable identity is still worth signing with: it
    # preserves TCC grants and keeps one coherent identity. The REAL
    # silence path is the ITEM: recreate it ACL-less via /usr/bin/security
    # (the Claude-Code pattern) — runbook, one interactive password.
    # Prefer the APPLE-ISSUED identity when present: its signature carries
    # a real TeamIdentifier, so the ONE keychain Always Allow registers
    # teamid:<TEAM> in the item's partition list and every later build
    # matches — the per-deploy prompt DIES (the local self-signed identity
    # cannot: securityd matches it by cdhash). Matched by NAME PREFIX so a
    # certificate renewal keeps working; the local identity stays as the
    # fallback for machines without the (free) Apple ID cert.
    let apple_id: string = (do { ^security find-identity -v -p codesigning } | complete | get stdout
        | lines | where {|l| $l =~ '"Apple Development:' } | first | default ""
        | parse -r '\d\) [0-9A-F]+ "(?<n>[^"]+)"' | get 0.n? | default "")
    let sign_id: string = (if ($apple_id | is-not-empty) { $apple_id } else { "ZCode Local Signing" })
    print $"[fork] signing with ($sign_id)"
    let has_id: bool = (do { ^security find-identity -v -p codesigning } | complete | get stdout | str contains $sign_id)
    if $has_id {
        let signed: record = (do { ^codesign --force --deep --sign $sign_id "/Applications/ZCode.app" } | complete)
        if $signed.exit_code != 0 {
            print -e $"[fork] WARN: stable signing failed — TCC grants lost, rebuild the identity: ($signed.stderr | str trim)"
            do -i { ^codesign --force --deep --sign - "/Applications/ZCode.app" | ignore }
        } else {
            # THE DR GUARD: an install silently degrading to ad-hoc (the
            # 12/11 finding) loses TCC grants — verify the requirement
            # anchors to a real identity before declaring victory.
            let dr: string = (do { ^codesign -d -r- "/Applications/ZCode.app" } | complete | get stdout)
            let anchored: string = (if ($dr | str contains "anchor apple generic") {
                "apple teamid"
            } else if ($dr | str contains 'certificate leaf = H"') {
                "local identity"
            } else {
                "AD-HOC"
            })
            if $anchored == "AD-HOC" {
                print -e "[fork] WARN: the installed app is AD-HOC signed — TCC grants lost, keychain prompts every launch"
            } else {
                print $"[fork] signed with ($anchored) — DR verified"
            }
        }
    } else {
        print -e "[fork] WARN: no stable signing identity — run scripts/make-signing-identity.nu once to stop the Keychain prompts"
        do -i { ^codesign --force --deep --sign - "/Applications/ZCode.app" | ignore }
    }
    let version: string = (app-version)
    print $"[fork] installed: ($version) at /Applications/ZCode.app"
    # FORK CHANGE (damian): ship with Diff Ask — ensure its marketplace +
    # install (runtime-resolved, optional: the fork degrades to stock git
    # review without it).
    print "[fork] ensuring the Diff Ask plugin..."
    let bootstrap: path = ($repo | path join "scripts/bootstrap-diff-ask.nu")
    let r: record = (do { ^$bootstrap } | complete)
    if $r.exit_code != 0 {
        print -e "[fork] WARN: Diff Ask bootstrap failed — install it manually (Plugins → Personal)"
    }
    ^open -a ZCode
    # `open`'s zero is not proof of a launch: LaunchServices bounces into an
    # already-running app that shares the bundle id and still exits 0. The
    # receipt is a LIVE pid whose text segment is THIS bundle — the swap
    # refused above guarantees any hit is the new instance.
    let launched: int = (await-launch "/Applications/ZCode.app" 30)
    if $launched == 0 {
        announce-loud $"❌ <b>FORK ZCODE DEPLOY FAILED</b> — version ($version) installed but the app did not launch; open it by hand"
        fail "[fork]" "the new build is installed but no live process from /Applications/ZCode.app appeared in 30 s"
    }
    announce-loud $"🔥 <b>FORK ZCODE DEPLOY COMPLETE</b> — version ($version) installed and the app reopened \(pid ($launched)\); check the 📡 channel"
    print $"[fork] done — running pid ($launched); verify: New tab → App plugins grid shows Diff Ask; bot turn works; /diff works."
}

def install-zip [repo: string, zip: string, keep_prev: bool]: nothing -> nothing {
    if not (($zip | path type) == "file") {
        fail "[fork]" $"zip does not exist: ($zip)"
    }
    let stage: path = ((mktemp -d) | path join "stage")
    mkdir $stage
    ^ditto -x -k $zip $stage
    let apps: list<string> = (glob $"($stage)/ZCode*.app")
    if ($apps | is-empty) {
        fail "[fork]" $"no .app inside ($zip)"
    }
    swap-app ($apps | first) $keep_prev
    finalize-install $repo
}

# The fast install: dist/mac-arm64/<Product>.app is the same bundle the zip
# would carry, without 223 MB of compression on either side.
def install-app [repo: string, app: string, keep_prev: bool]: nothing -> nothing {
    swap-app $app $keep_prev
    finalize-install $repo
}

# The build result is an ADT by tag: `app` (--fast, unpacked) or `zip` (full).
def install-built [repo: string, built: record<kind: string, path: string>, keep_prev: bool]: nothing -> nothing {
    if $built.kind == "app" {
        install-app $repo $built.path $keep_prev
    } else {
        install-zip $repo $built.path $keep_prev
    }
}

def arm-waiter [repo: string, zip: string, keep_prev: bool]: nothing -> nothing {
    let waiter: path = ($repo | path join "scripts/build-install-waiter.nu")
    do { ^launchctl remove $WAITER_LABEL } | complete | ignore
    let base: list<string> = ["submit" "-l" $WAITER_LABEL "--" $waiter "--zip" $zip]
    let args: list<string> = if $keep_prev { $base | append "--keep-prev" } else { $base }
    ^launchctl ...$args
    print $"[fork] armed: swapping ($zip | path basename) the moment the app quits \(⌘Q — the rest is automatic; log: /tmp/fork_install.log\)"
}

def main [
    --keep-prev        # keep the previous build at /Applications/ZCode.prev.app
    --yes              # unattended: no smoke window and no prompt
    --quit             # build then CLOSE ZCode and swap and reopen — the full automatic arc
    --when-quit        # arm a launchd waiter that swaps when the app quits
    --fast             # local: skip the unchanged agent prepare and build the .app only
    --zip: string      # install this zip instead of building (pair with --when-quit)
]: nothing -> nothing {
    let repo: path = ($env.FILE_PWD | path dirname)
    cd $repo

    if not ($zip | is-empty) and not (($zip | path type) == "file") {
        fail "[fork]" $"zip does not exist: ($zip)"
    }

    # The waiter installs a ZIP; --when-quit keeps the full artifact even when
    # --fast was typed, so an armed swap never points at an unpacked dir.
    let fast_build: bool = ($fast and not $when_quit)

    if $when_quit {
        let built: string = if ($zip | is-empty) { (build-bundle $repo false).path } else { $zip }
        arm-waiter $repo $built $keep_prev
        return
    }

    if not ($zip | is-empty) {
        if (zcode-running) {
            fail "[fork]" "ZCode is running — quit it first (or use --when-quit)."
        }
        install-zip $repo $zip $keep_prev
        return
    }

    let built: record<kind: string, path: string> = (build-bundle $repo $fast_build)
    print $"[fork] built: ($built.path)"

    if $quit {
        # THE AUTOMATIC ARC (4/11): the build ran with the app ALIVE (the
        # owner's session kept working the whole build); only now does it
        # close — the swap is seconds and install-built reopens and announces.
        # Since 27/11 the close is FORCE (quit-zcode): no quit dialog can
        # block the arc, from the Mac or from the bot. The waiter is now the
        # near-unreachable fallback for an unkillable process only.
        if not (quit-zcode) {
            if $built.kind == "zip" {
                arm-waiter $repo $built.path $keep_prev
                announce-loud "⏳ <b>FORK BUILD READY</b> — ZCode could not be killed; the swap is ARMED — quit the app once and it installs + reopens automatically"
                print "[fork] force close failed (unkillable process) — swap armed; quit the app once and it installs + reopens"
            } else {
                announce-loud $"⏳ <b>FORK BUILD READY</b> — ZCode could not be killed; the app dir waits at ($built.path) — quit the app and run --fast --yes"
                print $"[fork] force close failed \(unkillable process\) — app dir ready at ($built.path); quit the app and rerun with --fast --yes"
            }
            return
        }
        install-built $repo $built $keep_prev
        return
    }

    if $yes {
        if (zcode-running) {
            fail "[fork]" "ZCode is running — quit it first (or use --when-quit)."
        }
        install-built $repo $built $keep_prev
        return
    }

    # Interactive smoke: an app build launches in place; a zip build is staged
    # and extracted first (same bundle, one compression round).
    if $built.kind == "app" {
        print "[fork] smoke: launching the built app (close it manually when satisfied)..."
        ^open $built.path
    } else {
        let stage: path = ((mktemp -d) | path join "stage")
        mkdir $stage
        ^ditto -x -k $built.path $stage
        let apps: list<string> = (glob $"($stage)/ZCode*.app")
        if ($apps | is-empty) {
            fail "[fork]" $"no .app inside ($built.path)"
        }
        print "[fork] smoke: launching the built app from staging (close it manually when satisfied)..."
        ^open ($apps | first)
    }

    if not ((do { ^test -t 0 } | complete).exit_code == 0) {
        fail "[fork]" "stdin closed (unattended?) — rerun with --yes, or --when-quit to arm the swap on quit"
    }
    try {
        input "[fork] app looks good? press Enter to swap /Applications/ZCode.app (Ctrl-C to abort) " | ignore
    } catch {|_e|
        fail "[fork]" "stdin closed (unattended?) — rerun with --yes, or --when-quit to arm the swap on quit"
    }

    if (zcode-running) {
        fail "[fork]" "ZCode is running — quit it first (the bot relaunches over the same path)."
    }
    install-built $repo $built $keep_prev
}
