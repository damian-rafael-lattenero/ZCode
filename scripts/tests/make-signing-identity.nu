#!/opt/homebrew/bin/nu
# make-signing-identity.nu — the openssl.cnf as a value: the one-time request
# that makes every build share one code-signing identity.
# kind: unit
# aliases: strict
use std/assert
use ../make-signing-identity.nu [openssl-config]

type ConfigText = string

let config: ConfigText = (openssl-config "ZCode Local Signing")

# The identity names the CN: that is the certificate macOS lists and the
# keychain's Always Allow pins.
assert equal true ($config | str contains "CN = ZCode Local Signing") "the CN carries the identity name"
assert equal 1 ($config | lines | where {|l| $l | str starts-with "CN = "} | length) "exactly one CN line"

# The extensions that make it a code-signing LEAF: no CA, digitalSignature,
# and the codeSigning EKU (without it codesign refuses the identity).
assert equal true ($config | str contains "basicConstraints = critical,CA:FALSE") "a leaf, never a CA"
assert equal true ($config | str contains "keyUsage = critical,digitalSignature") "digital signature key usage"
assert equal true ($config | str contains "extendedKeyUsage = critical,codeSigning") "the codeSigning EKU"
assert equal false ($config | str contains "CA:TRUE") "never a CA certificate"

# Unattended: no prompt can block the one-time install.
assert equal true ($config | str contains "prompt = no") "no interactive prompt"
assert equal true ($config | str contains "distinguished_name = dn") "the dn section is named"
assert equal true ($config | str contains "x509_extensions = ext") "the ext section is applied"
assert equal true ($config | str contains "subjectKeyIdentifier = hash") "the subject key id is hashed"

# The renderer is parameterized: another identity replaces the CN whole.
assert equal true ((openssl-config "Other Identity") | str contains "CN = Other Identity") "another identity renders"
assert equal false ((openssl-config "Other Identity") | str contains "ZCode Local Signing") "no default identity leaks in"

print "make-signing-identity: 12 laws green"
