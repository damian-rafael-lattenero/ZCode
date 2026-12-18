#!/Users/lattenero/.local/bin/nu-nightly
# FORK (damian-rafael-lattenero): rebuild the fork and swap it into
# /Applications.
# Usage: scripts/build-install.nu [--keep-prev] [--yes] [--quit] [--when-quit] [--complete] [--zip <path>] [--reinstall]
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
#   default        fast local build (the unpacked .app only, no dmg/zip; skips
#                  prepare:runtime-assets when no agent input changed), then
#                  interactive: build → smoke → Enter → swap (app must be closed)
#   --complete     the COMPLETE build: full prepare + dmg/zip artifacts (slow)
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
#   --reinstall    no build: force-close ZCode and reinstall the LAST built
#                  dist/mac-arm64 app — sign it and reopen. The fast repair
#                  after an official update overwrote /Applications (fleet
#                  zcode-fork calls this).
#
# The build is unsigned/ad-hoc on purpose: the Squirrel auto-updater only
# applies Z.ai-signed payloads, so updates arrive EXCLUSIVELY via
# scripts/sync-upstream.nu.
#
# Migrated from build-install.sh on 2026-11-02. The detach is a launchd
# job (`launchctl submit`), not Python's start_new_session: same guarantee
# (own session, survives the caller) with one less language.

use lib/fork-ops.nu *
# THE ONE HARD RESTART (the owner's 10/12): the fleet verb `restart-zcode`
# owns the kill/open ladder — this deploy imports its close and open legs
# instead of carrying a second copy of the macOS truths.
use /Users/lattenero/Scripts/scripts/restart-zcode.nu [close-all open-app CloseOutcome]

# The file's vocabulary: every value's role is in its signature, and no raw
# scalar, record or list is spelled inline below.
type ToolPath = string
type Label = string
type PathText = string
type StampPath = path
type RepoPath = path
type FullInput = path
type FullInputs = list<FullInput>
type InputRel = string
type InputRels = list<InputRel>
type Flag = bool
type OutputText = string
type ExitCode = int
type CommandResult = record<exit_code: ExitCode, stdout: OutputText, stderr: OutputText>
type LiveRun = record<code: ExitCode>
type FormattedDate = string
type StartTime = datetime
type ProductKind = string
type BundlePath = string
type BuildProduct = record<kind: ProductKind, path: BundlePath>
type ModeLabel = string
type Pid = int
type PidList = list<Pid>
type AppPath = string
type AppPaths = list<AppPath>
type ZipName = string
type ZipRow = record<name: ZipName>
type ZipRows = list<ZipRow>
type SourceZip = string
type StagePath = path
type SigningIdentity = string
type RequirementText = string
type AnchorKind = string
type VersionText = string
type ScriptPath = string
type LaunchArg = string
type LaunchArgs = list<LaunchArg>

const MISE: ToolPath = "/opt/homebrew/bin/mise"
const WAITER_LABEL: Label = "com.zcode.fork-swap-waiter"

# The fast local path (the default since 2026-12-16) skips
# prepare:runtime-assets while every agent input is older than the last
# successful build. The stamp lives OUTSIDE the repo: an untracked file in a
# shared working tree would ride every `git status` of every session.
const PREPARE_STAMP: PathText = "~/Library/Caches/zcode-fork/agent-prepare.stamp"

# The authoritative inputs of prepare:agent-bundle — the CLI bundle and the
# official plugin runtimes. Mirrors the build:desktop-agent inputs in
# apps/zcode-cli/turbo.json; keep the two lists in sync.
def agent-prepare-inputs []: nothing -> InputRels {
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
def prepare-fresh [repo: RepoPath]: nothing -> Flag {
    let stamp: StampPath = ($PREPARE_STAMP | path expand)
    if not ($stamp | path exists) { return false }
    if (($stamp | path type) != "file") { return false }
    # Unchanged inputs are only half the contract: the staged bundle must still
    # be there (a clean/wipe invalidates freshness even when the clock agrees).
    let staged: StagePath = ($repo | path join "packages/desktop/bundled-agents/darwin-arm64/glm/zcode.cjs")
    if not ($staged | path exists) { return false }
    let roots: FullInputs = (agent-prepare-inputs | each {|rel| $repo | path join $rel } | where {|p| ($p | path exists) })
    if ($roots | is-empty) { return false }
    let env_files: FullInputs = ([".env" ".env.production" ".env.development" ".env.development.local"]
        | each {|name| $repo | path join $name }
        | where {|p| ($p | path exists) })
    let all: FullInputs = ($roots | append $env_files)
    let probe: CommandResult = (do {
        ^find ...$all "(" -name node_modules -o -name dist -o -name out -o -name .turbo -o -name coverage ")" -prune -o -type f -newer $stamp -print
    } | complete)
    if $probe.exit_code != 0 { return false }
    ($probe.stdout | str trim | is-empty)
}

# Stamp the build START, not its end: a source edited while the build ran must
# read as newer on the next deploy instead of being silently trusted.
def stamp-prepare [started: StartTime]: nothing -> nothing {
    let stamp: StampPath = ($PREPARE_STAMP | path expand)
    mkdir ($stamp | path dirname)
    let formatted: FormattedDate = ($started | format date "%Y%m%d%H%M.%S")
    ^touch -t $formatted $stamp
}

# The fast build product: dist/mac-arm64/<Product>.app, the same bundle the zip
# would carry, without 223 MB of compression on either side.
def fast-product [repo: RepoPath]: nothing -> BuildProduct {
    let apps: AppPaths = (glob ($repo | path join "packages/desktop/dist/mac-arm64/*.app"))
    if ($apps | is-empty) {
        fail "[fork]" "the build produced no dist/mac-arm64/*.app"
    }
    let app: AppPath = ($apps | first)
    announce $"✅ Fork ZCode deploy — built \(($app | path basename)) \(fast\)"
    { kind: "app", path: $app }
}

# The last fast build product without building: --reinstall's input. The
# build itself is NOT re-run, so a fast repair after an official update
# only copies and signs the bundle that is already on disk.
def last-built [repo: RepoPath]: nothing -> BuildProduct {
    let apps: AppPaths = (glob ($repo | path join "packages/desktop/dist/mac-arm64/*.app"))
    if ($apps | is-empty) {
        fail "[fork]" "no built fork app at packages/desktop/dist/mac-arm64/*.app — run build-install.nu --quit (or fleet deploy-fork) to build one"
    }
    { kind: "app", path: ($apps | first) }
}

def build-bundle [repo: RepoPath, fast: Flag]: nothing -> BuildProduct {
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
    let install: LiveRun = (run-live {
        ^$MISE exec -- node scripts/mise-run.mjs pnpm install --frozen-lockfile --reporter=append-only
    })
    if $install.code != 0 {
        fail "[fork]" $"pnpm install failed \(exit ($install.code)\)"
    }
    # FAST LOCAL PATH (2026-12-02): a full deploy measured 62 s building the
    # agent bundle TWICE (bundle.mjs ran prepare:runtime-assets, then pnpm build
    # ran it again — fixed at the source) and 180 s in electron-builder where
    # ~90 s were the 223 MB zip + 243 MB dmg the local install never reads.
    # Default (fast): prepare runs only when an agent input changed (stamp
    # below), and electron-builder builds the unpacked app that install-app
    # copies directly. --complete forces the full dmg+zip build.
    let skip_prepare: Flag = ($fast and (prepare-fresh $repo))
    if $skip_prepare {
        print "[fork] prepare:runtime-assets SKIPPED — no agent input newer than the last successful build"
    }
    let mode: ModeLabel = (if $fast { "fast: app dir only, no dmg/zip" } else { "complete: dmg+zip" })
    print $"[fork] bundle:desktop — ($mode)..."
    announce $"🚀 Fork ZCode deploy — bundle:desktop \(($mode))…"
    let started: StartTime = (date now)
    let bundle: LiveRun = (run-live {
        with-env ({
            ZCODE_ENV: "production"
            CSC_IDENTITY_AUTO_DISCOVERY: "false"
            ELECTRON_MIRROR: "https://artifacts.electronjs.org/"
            # Fork law: freeze the auto-updater OFF at build time (empty string reads
            # as disabled in scripts/build-time-config.mjs). Belt-and-suspenders for
            # the hard disable in packages/desktop/src/main/index.ts — a live updater
            # would self-swap the fork for the official build.
            ZCODE_AUTO_UPDATE: ""
        } | merge (if $fast { { ZCODE_BUNDLE_DIR: "1", ZCODE_SKIP_SOURCEMAP_CLEANUP: "1" } } else { {} }) | merge (if $skip_prepare { { ZCODE_SKIP_PREPARE: "1" } } else { {} })) {
            ^$MISE exec -- node scripts/mise-run.mjs pnpm bundle:desktop
        }
    })
    if $bundle.code != 0 {
        fail "[fork]" $"bundle:desktop failed \(exit ($bundle.code)\)"
    }
    # Only a SUCCESSFUL bundle stamps freshness; a failure leaves the old stamp
    # so the next deploy re-runs prepare instead of trusting half-staged assets.
    stamp-prepare $started
    if $fast { return (fast-product $repo) }
    let zips: ZipRows = (ls ($repo | path join "packages/desktop/dist")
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
# with the quit-confirmation dialog. The kill lives in the fleet verb
# `restart-zcode` now (the owner's 10/12: ONE hard restart for every
# caller): `close-all` SIGKILLs the main, every helper and every CLI runner
# in two bounded passes, no wait invented. The sessions store persists
# continuously, so nothing durable is lost; false hands the decision to the
# armed waiter as before.
def quit-zcode []: nothing -> Flag {
    if not (zcode-running) { return true }
    announce "🔒 force-closing ZCode for the swap — the hard way (no dialogs)…"
    let closed: CloseOutcome = (close-all)
    for line in $closed.lines { print $"[fork] ($line)" }
    if not $closed.ok { return false }
    # The EFFECT is the receipt: the process is gone, not that a helper answered.
    # A zombie is dead (its comm is `<defunct>`, so zcode-pids ignores it) even
    # while kill -0 still succeeds until launchd reaps it.
    not (zcode-running)
}

# One swap for both build products: the zip path stages an extracted .app, the
# fast path passes dist/mac-arm64/<Product>.app directly. Same guard, same
# replacement.
def swap-app [app: AppPath, keep_prev: Flag]: nothing -> nothing {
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

# The designated-requirement anchor of an installed bundle: a real teamid or
# the local identity is a stable signature; anything else is AD-HOC.
export def dr-anchor [dr: RequirementText]: nothing -> AnchorKind {
    if ($dr | str contains "anchor apple generic") { return "apple teamid" }
    if ($dr | str contains 'certificate leaf = H"') { return "local identity" }
    "AD-HOC"
}

# Sign with the stable identity and prove the result anchors to a real
# identity — an install silently degrading to ad-hoc loses TCC grants.
def sign-app [sign_id: SigningIdentity]: nothing -> nothing {
    let signed: CommandResult = (do { ^codesign --force --deep --sign $sign_id "/Applications/ZCode.app" } | complete)
    if $signed.exit_code != 0 {
        print -e $"[fork] WARN: stable signing failed — TCC grants lost, rebuild the identity: ($signed.stderr | str trim)"
        do -i { ^codesign --force --deep --sign - "/Applications/ZCode.app" | ignore }
        return
    }
    # THE DR GUARD: an install silently degrading to ad-hoc (the
    # 12/11 finding) loses TCC grants — verify the requirement
    # anchors to a real identity before declaring victory.
    let dr: RequirementText = (do { ^codesign -d -r- "/Applications/ZCode.app" } | complete | get stdout)
    let anchored: AnchorKind = (dr-anchor $dr)
    if $anchored == "AD-HOC" {
        print -e "[fork] WARN: the installed app is AD-HOC signed — TCC grants lost, keychain prompts every launch"
        return
    }
    print $"[fork] signed with ($anchored) — DR verified"
}

# Sign, seed and relaunch the swapped bundle. Shared by both install paths so
# a fast deploy cannot skip a step the full one performs.
def finalize-install [repo: RepoPath]: nothing -> nothing {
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
    let apple_id: SigningIdentity = (do { ^security find-identity -v -p codesigning } | complete | get stdout
        | lines | where {|l| $l =~ '"Apple Development:' } | first | default ""
        | parse -r '\d\) [0-9A-F]+ "(?<n>[^"]+)"' | get 0.n? | default "")
    let sign_id: SigningIdentity = (if ($apple_id | is-not-empty) { $apple_id } else { "ZCode Local Signing" })
    print $"[fork] signing with ($sign_id)"
    let has_id: Flag = (do { ^security find-identity -v -p codesigning } | complete | get stdout | str contains $sign_id)
    if $has_id {
        sign-app $sign_id
    } else {
        print -e "[fork] WARN: no stable signing identity — run scripts/make-signing-identity.nu once to stop the Keychain prompts"
        do -i { ^codesign --force --deep --sign - "/Applications/ZCode.app" | ignore }
    }
    let version: VersionText = (app-version)
    print $"[fork] installed: ($version) at /Applications/ZCode.app"
    # Diff Ask remains user-owned plugin state: an app reinstall never installs,
    # refreshes or rebinds its marketplace (the retired installer pointed at
    # the old JS checkout and kept restoring 0.27.2 after every reinstall).
    # The reopen is the SAME leg `fleet restart-zcode` and the phone use.
    if not (open-app) {
        fail "[fork]" "open -a ZCode failed — the new build is installed but not launched"
    }
    # `open`'s zero is not proof of a launch: LaunchServices bounces into an
    # already-running app that shares the bundle id and still exits 0. The
    # receipt is a LIVE pid whose text segment is THIS bundle — the swap
    # refused above guarantees any hit is the new instance.
    let launched: Pid = (await-launch "/Applications/ZCode.app" 30)
    if $launched == 0 {
        announce-loud $"❌ <b>FORK ZCODE DEPLOY FAILED</b> — version ($version) installed but the app did not launch; open it by hand"
        fail "[fork]" "the new build is installed but no live process from /Applications/ZCode.app appeared in 30 s"
    }
    announce-loud $"🔥 <b>FORK ZCODE DEPLOY COMPLETE</b> — version ($version) installed and the app reopened \(pid ($launched)\); check the 📡 channel"
    print $"[fork] done — running pid ($launched); verify: New tab → App plugins grid shows Diff Ask; bot turn works; /diff works."
}

def install-zip [repo: RepoPath, zip: SourceZip, keep_prev: Flag]: nothing -> nothing {
    if not (($zip | path type) == "file") {
        fail "[fork]" $"zip does not exist: ($zip)"
    }
    let stage: StagePath = ((mktemp -d) | path join "stage")
    mkdir $stage
    ^ditto -x -k $zip $stage
    let apps: AppPaths = (glob $"($stage)/ZCode*.app")
    if ($apps | is-empty) {
        fail "[fork]" $"no .app inside ($zip)"
    }
    swap-app ($apps | first) $keep_prev
    finalize-install $repo
}

# The fast install: dist/mac-arm64/<Product>.app is the same bundle the zip
# would carry, without 223 MB of compression on either side.
def install-app [repo: RepoPath, app: AppPath, keep_prev: Flag]: nothing -> nothing {
    swap-app $app $keep_prev
    finalize-install $repo
}

# The build result is an ADT by tag: `app` (fast default, unpacked) or `zip`
# (--complete, full).
def install-built [repo: RepoPath, built: BuildProduct, keep_prev: Flag]: nothing -> nothing {
    if $built.kind == "app" {
        install-app $repo $built.path $keep_prev
    } else {
        install-zip $repo $built.path $keep_prev
    }
}

# The launchd submit argv as a value: `--` ends launchctl's own flags, then
# the waiter's own `--zip`/optional `--keep-prev`. Exported so the arm's
# contract is a test, not an eyewitness.
export def waiter-args [waiter: ScriptPath, zip: SourceZip, keep_prev: Flag]: nothing -> LaunchArgs {
    let base: LaunchArgs = ["submit" "-l" $WAITER_LABEL "--" $waiter "--zip" $zip]
    if $keep_prev { $base | append "--keep-prev" } else { $base }
}

def arm-waiter [repo: RepoPath, zip: SourceZip, keep_prev: Flag]: nothing -> nothing {
    let waiter: ScriptPath = ($repo | path join "scripts/build-install-waiter.nu")
    do { ^launchctl remove $WAITER_LABEL } | complete | ignore
    let args: LaunchArgs = (waiter-args $waiter $zip $keep_prev)
    ^launchctl ...$args
    print $"[fork] armed: swapping ($zip | path basename) the moment the app quits \(⌘Q — the rest is automatic; log: /tmp/fork_install.log\)"
}

# The --when-quit source: an explicit --zip wins, otherwise the full build runs
# (the waiter installs a ZIP, so this path never takes the fast app-dir shape).
def zip-or-build [repo: RepoPath, zip: SourceZip]: nothing -> SourceZip {
    if not ($zip | is-empty) { return $zip }
    (build-bundle $repo false).path
}

# The interactive smoke for a zip build: stage, extract, launch the staged app.
def smoke-zip [built: BuildProduct]: nothing -> nothing {
    let stage: StagePath = ((mktemp -d) | path join "stage")
    mkdir $stage
    ^ditto -x -k $built.path $stage
    let apps: AppPaths = (glob $"($stage)/ZCode*.app")
    if ($apps | is-empty) {
        fail "[fork]" $"no .app inside ($built.path)"
    }
    print "[fork] smoke: launching the built app from staging (close it manually when satisfied)..."
    ^open ($apps | first)
}

# THE AUTOMATIC ARC's fallback: the app refused to die, so the swap is armed
# for the owner's next ⌘Q (a zip) or the app dir waits for a plain --yes run
# (fast is the default).
def handle-unclosable [repo: RepoPath, built: BuildProduct, keep_prev: Flag]: nothing -> nothing {
    if $built.kind == "zip" {
        arm-waiter $repo $built.path $keep_prev
        announce-loud "⏳ <b>FORK BUILD READY</b> — ZCode could not be killed; the swap is ARMED — quit the app once and it installs + reopens automatically"
        print "[fork] force close failed (unkillable process) — swap armed; quit the app once and it installs + reopens"
    } else {
        announce-loud $"⏳ <b>FORK BUILD READY</b> — ZCode could not be killed; the app dir waits at ($built.path) — quit the app and run --yes"
        print $"[fork] force close failed \(unkillable process\) — app dir ready at ($built.path); quit the app and rerun with --yes"
    }
}

# The build-mode law: fast is the DEFAULT; --complete asks for the full
# dmg/zip build, and --when-quit needs a ZIP for the waiter so it is always
# complete. One pure decision, so the default is a tested value.
export def fast-build [complete: Flag, when_quit: Flag]: nothing -> Flag {
    (not $complete) and (not $when_quit)
}

# THE --reinstall ARC: repair from the build already on disk. It shares the
# --quit arc (force-close, swap, sign, reopen, verify) but skips every build
# phase. The hub verb zcode-fork calls it after an official update replaced
# /Applications/ZCode.app.
def reinstall-last [repo: RepoPath, keep_prev: Flag]: nothing -> nothing {
    let built: BuildProduct = (last-built $repo)
    print $"[fork] reinstall: installing the last built app at ($built.path) without rebuilding"
    if not (quit-zcode) {
        handle-unclosable $repo $built $keep_prev
        return
    }
    install-built $repo $built $keep_prev
}

def main [
    --keep-prev        # keep the previous build at /Applications/ZCode.prev.app
    --yes              # unattended: no smoke window and no prompt
    --quit             # build then CLOSE ZCode and swap and reopen — the full automatic arc
    --when-quit        # arm a launchd waiter that swaps when the app quits
    --complete         # the COMPLETE build: full prepare + dmg/zip (default is fast: app dir only)
    --zip: SourceZip   # install this zip instead of building (pair with --when-quit)
    --reinstall        # no build: reinstall the last built dist app and reopen
]: nothing -> nothing {
    let repo: RepoPath = ($env.FILE_PWD | path dirname)
    cd $repo

    if (not ($zip | is-empty)) and (not (($zip | path type) == "file")) {
        fail "[fork]" $"zip does not exist: ($zip)"
    }
    if $reinstall and not ($zip | is-empty) {
        fail "[fork]" "--reinstall and --zip are alternatives — pass one"
    }
    if $reinstall {
        reinstall-last $repo $keep_prev
        return
    }

    # The waiter installs a ZIP; --when-quit keeps the full artifact even when
    # the fast default is on, so an armed swap never points at an unpacked dir.
    let fast_build: Flag = (fast-build $complete $when_quit)

    if $when_quit {
        let built: SourceZip = (zip-or-build $repo $zip)
        arm-waiter $repo $built $keep_prev
        return
    }

    if (not ($zip | is-empty)) and (zcode-running) {
        fail "[fork]" "ZCode is running — quit it first (or use --when-quit)."
    }
    if not ($zip | is-empty) {
        install-zip $repo $zip $keep_prev
        return
    }

    let built: BuildProduct = (build-bundle $repo $fast_build)
    print $"[fork] built: ($built.path)"

    # THE AUTOMATIC ARC (4/11): the build ran with the app ALIVE (the
    # owner's session kept working the whole build); only now does it
    # close — the swap is seconds and install-built reopens and announces.
    # Since 27/11 the close is FORCE (quit-zcode): no quit dialog can
    # block the arc, from the Mac or from the bot. The waiter is now the
    # near-unreachable fallback for an unkillable process only.
    if $quit and (quit-zcode) {
        install-built $repo $built $keep_prev
        return
    }
    if $quit {
        handle-unclosable $repo $built $keep_prev
        return
    }

    if $yes and (zcode-running) {
        fail "[fork]" "ZCode is running — quit it first (or use --when-quit)."
    }
    if $yes {
        install-built $repo $built $keep_prev
        return
    }

    # Interactive smoke: an app build launches in place; a zip build is staged
    # and extracted first (same bundle, one compression round).
    if $built.kind == "app" {
        print "[fork] smoke: launching the built app (close it manually when satisfied)..."
        ^open $built.path
    } else {
        smoke-zip $built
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
