#!/Users/lattenero/.local/bin/nu-nightly
# One-time, idempotent: the STABLE local code-signing identity.
#
# Why: the fork installs ad-hoc signed (`codesign --sign -`), so the macOS
# Keychain sees every build as a DIFFERENT app and asks for the login
# password ("ZCode wants to use your confidential information stored in
# Chromium Safe Storage"). A self-signed certificate trusted for code
# signing gives every build the SAME designated requirement — one
# "Always Allow" and the prompt never comes back.
#
# Creates the key+cert with openssl, imports the identity into the login
# keychain pre-authorizing /usr/bin/codesign, and trusts the cert for
# codeSigning in the USER domain (no sudo, no admin password). Idempotent:
# an existing valid identity is left untouched.

# The file's vocabulary: every value's role is in its signature, and no raw
# scalar, record or list is spelled inline below.
type IdentityName = string
type KeychainPath = string
type WorkDirPath = string
type StepLabel = string
type PemPath = string
type P12Password = string
type Work = closure
type Flag = bool
type ExitCode = int
type OutputText = string
type CommandResult = record<exit_code: ExitCode, stdout: OutputText, stderr: OutputText>

const IDENTITY: IdentityName = "ZCode Local Signing"
const KEYCHAIN: KeychainPath = "/Users/lattenero/Library/Keychains/login.keychain-db"
const WORKDIR: WorkDirPath = "/tmp/zcode-signing"

def identity-exists []: nothing -> Flag {
    let r: CommandResult = (do { ^security find-identity -v -p codesigning } | complete)
    ($r.stdout | str contains $IDENTITY)
}

def checked [label: StepLabel, cmd: Work]: nothing -> nothing {
    let r: CommandResult = (do $cmd | complete)
    if $r.exit_code != 0 {
        rm -rf $WORKDIR
        error make {msg: $"($label) failed: ($r.stderr | str trim)"}
    }
}

# The openssl.cnf as a value: the one-time certificate request this script has
# always fed openssl — no prompt, the codeSigning extension that makes macOS
# trust the identity for codesign, and the identity's name as the CN.
type ConfigText = string

export def openssl-config [identity: IdentityName]: nothing -> ConfigText {
    [
        "[req]"
        "prompt = no"
        "distinguished_name = dn"
        "x509_extensions = ext"
        ""
        "[dn]"
        $"CN = ($identity)"
        ""
        "[ext]"
        "basicConstraints = critical,CA:FALSE"
        "keyUsage = critical,digitalSignature"
        "extendedKeyUsage = critical,codeSigning"
        "subjectKeyIdentifier = hash"
    ] | str join (char nl)
}

def main []: nothing -> nothing {
    if (identity-exists) {
        print $"[identity] ($IDENTITY) already present — nothing to do"
        print (^security find-identity -v -p codesigning | lines | str join (char nl))
        return
    }
    rm -rf $WORKDIR
    mkdir $WORKDIR
    let key: PemPath = ($WORKDIR | path join "key.pem")
    let cert: PemPath = ($WORKDIR | path join "cert.pem")
    let p12: PemPath = ($WORKDIR | path join "identity.p12")
    let cnf: PemPath = ($WORKDIR | path join "openssl.cnf")
    openssl-config $IDENTITY | save -f $cnf
    checked "openssl req" { ^openssl req -x509 -newkey rsa:2048 -sha256 -days 3650 -nodes -keyout $key -out $cert -config $cnf }
    # LEGACY P12 ALGORITHMS: `security import` rejects the modern MAC
    # ("MAC verification failed") — PBE-SHA1-3DES + SHA1 MAC are the shape
    # macOS accepts (the known LibreSSL/OpenSSL 3 interop fix).
    # EPHEMERAL p12 wrap password (fleet audit 17/11: credentials off argv):
    # generated per run, never stored, the p12 is destroyed at script end —
    # an argv observer in the ~100 ms import window gets a key to a p12 that
    # no longer exists. openssl reads it from a 0600 file (-passout file:).
    # `security import` has NO stdin/file option for the passphrase (verified
    # live: an empty-password p12 + import without -P = MAC verification
    # failed), so the ephemeral pass still rides -P argv — useless after the
    # run, unlike the old committed static "zcode-local".
    let p12_pass: P12Password = (random chars -l 32)
    let pass_file: PemPath = ($WORKDIR | path join "p12.pass")
    $p12_pass | save -f $pass_file
    ^chmod 600 $pass_file
    checked "openssl pkcs12" { ^openssl pkcs12 -export -out $p12 -inkey $key -in $cert -passout file:($pass_file) -name $IDENTITY -keypbe PBE-SHA1-3DES -certpbe PBE-SHA1-3DES -macalg sha1 }
    checked "security import" { ^security import $p12 -k $KEYCHAIN -P $p12_pass -T /usr/bin/codesign -T /usr/bin/security }
    checked "add-trusted-cert" { ^security add-trusted-cert -r trustRoot -p codeSign -k $KEYCHAIN $cert }
    rm -rf $WORKDIR
    if not (identity-exists) {
        error make {msg: "the identity is not listed as valid — inspect: security find-identity -v -p codesigning"}
    }
    print $"[identity] ($IDENTITY) created and valid:"
    print (^security find-identity -v -p codesigning | lines | str join (char nl))
    print "[identity] install-zip now signs with it — the next fork install stops the Keychain prompts"
}
