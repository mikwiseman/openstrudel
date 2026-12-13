# Email access for the iPhone app

One email code can connect a phone to several independently hosted Homes.
Each Home keeps its own TLS identity and issues a separate, revocable device
credential. Existing QR codes and links still work. Deployment is opt-in.

## Trust boundary

The operator of a Home must explicitly trust the issuer's Ed25519 public key.
The corresponding private key can authorize an owner on every trusting Home.
Use one issuer per owner. Treat its host, mailbox and private key as privileged.
The issuer needs no Home API token or copy of a Home database.

A different address only receives a code if an owner granted that address
access on a participating Home. The issuer looks up the address hash over
pinned TLS. Signed reader grants are bound to an existing membership. A
reader may fetch their selected news feeds and project status. The server
keeps reader credentials separate from owner and legacy device credentials.
Removing a member invalidates all their credentials on that Home. Changing
the selection affects the next read. Earlier, broader device invitations are
independent and must be reviewed separately.

## Configure

1. Generate an Ed25519 key pair on the issuer host. Keep the private key in
   PKCS#8 PEM format. Set `OPENSTRUDEL_EMAIL_SIGNER` on participating Homes
   to the base64 encoding of the DER SubjectPublicKeyInfo. Set
   `OPENSTRUDEL_MEMBER_EMAIL=1` only on Homes that allow read-only sharing.
2. Prepare `sign-in.json` outside version control. The container runs as UID
   1000 and needs read access. Restrict the file to that account. The fields
   are `email` (lowercase owner address), `from` (verified sender), `resendKey`
   (domain-scoped sending key), `privateKey` and `homes`. Each Home entry has
   `name`, `host`, `port`, `pin` (SHA-256 of DER certificate), `keyPin`
   (SHA-256 of DER SubjectPublicKeyInfo), and optional `members` set to true
   for a sharing Home. Both hashes are lowercase hex. Obtain them through
   the trusted operator channel. Keep the service and the Homes in sync
   during certificate or key rotation.
3. Deploy the read-only container using the supplied Compose file on the
   reverse proxy network. Merge the Caddy fragment into the existing HTTPS
   site and validate before reloading. Preserve all existing routes including
   the isolated App Review deployment. The iOS client uses the HTTPS issuer
   in `MobileConnectionViews.swift`. Operators of other deployments must
   select their own trusted endpoint at build time.
4. Sign in on a test phone. Verify each Home independently and keep a paired
   administrator available for rollback. To test sharing, grant a dedicated
   test address a single project, sign in, check the selected content, then
   revoke and confirm the same device cannot refresh. Never log codes,
   invitation URLs, signed grants, API keys or device credentials.

Codes expire after ten minutes, have five guesses, and are bound to a single
challenge. Issuance is limited to once a minute and ten times per hour per
recipient. The next issued code replaces the previous one. An issuer restart
discards in-flight codes. After verification the phone has three minutes to
exchange each signed grant. Request a fresh code if a Home was offline.

The iPhone saves the pending request in its device-only Keychain while
you check your inbox. It never saves the six digits. Retrying an interrupted
request with the same address and attempt ID returns the same challenge,
without extending its lifetime or resetting its attempt limit. Asking for
another code starts a new request.

The same phone retries an interrupted verification with the original attempt
ID, challenge and code. The issuer returns the same one-use grants until the
earlier of their original expiry or the code expiry. A new code invalidates
that receipt. Older clients that omit the attempt ID on verification still
consume the code once. If iOS quits partway through connecting, reopen the app
and enter the same code within three minutes. The app skips connected Homes
and recovers a lost pairing reply without adding a second device.

## Rollback

Remove the issuer route and stop the issuer. Remove the signer and sharing
environment variables on affected Homes and restart them. Existing owner
credentials remain valid until revoked in device settings. Revoke unexpected
devices explicitly. Keep the Home database, TLS key and App Review deployment.
