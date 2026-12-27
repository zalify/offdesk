# Official managed connections (invitation beta)

Offdesk, the hosted service at [offdesk.so](https://offdesk.so), reaches a Hub through
Offdesk Relay at `https://<slug>.relay.offdesk.cloud` (your username by default), for
encrypted remote connections only.
`https://offdesk.so` is the control API. Hubs set up before the relay used
`https://<hub-id>.cloud.offdesk.dev` (a Cloudflare tunnel); running `install` again moves
them to the relay, and they pair again with its address. **Deployment and
invitation availability are separate from installing this client code.** This is
an invitation beta. The desktop app turns it on by itself for an account with access.

The client and its local forwarding policy are open source. The managed service's
account, provisioning, operator and future billing implementation is closed source.
You can continue to use your own tunnel or LAN without the managed service.

## Before enrollment

Standard Hubs on port 4317 also offer an encrypted-only listener at
`127.0.0.1:4318`. Custom Hub instances can set `OFFDESK_SECURE_LISTEN` or
`--secure-listen`. If the default loopback port is occupied, local access continues
and remote access verification fails until the conflict is resolved.

The relay connector is part of `offdesk-hub`: nothing else is downloaded or run. It
dials out to the relay over WebSockets (nothing has to reach the Mac) and joins each
phone's connection to the encrypted-only listener, passing Noise records it cannot
read.

An encrypted pairing trusts the existing Hub key. None of these commands resets
that key, replaces an existing personal tunnel, or reinstalls the Hub service.

## Desktop setup

On the computer that is the Hub, remote access turns on by itself once you are signed
in to your Offdesk account in the app and the account has access (an invitation, or a
Space someone with access invited you to):

1. The app registers this Hub with your account. It starts the same sign-in the CLI
   does (`cloud login`) and approves its code with the account already signed in, so
   there is no code to compare in a browser.
2. It moves the Hub to the relay and installs the connector (`cloud install`), then
   checks HTTPS, Hub identity and encrypted-only routing (`cloud check`). Only a check
   that passes advertises the address to phones.

**Settings → Device → Remote access** shows where this stands: on, turning on, off, or
why it isn't available (no access yet, or the account's Hub is another computer; an
account has one for now). **Turn off** stops the connector and disables the connection
(`cloud disable`); the app doesn't turn it on again until you choose **Turn on**. A
phone paired on the local network picks the remote address up from its saved connection
methods without another QR; a new pairing code carries it.

Without an Offdesk account, or on a private Cloud deployment, nothing here runs: local
network pairing and your own tunnel work as before. Signing in to the app never grants a
browser session access to local native commands. The app uses its Offdesk sign-in only
to approve the code; it is not handed to the Hub, which keeps its own credential.

## CLI connection

For browser sign-in from a terminal, use `offdesk-hub cloud login`, open the
printed verification URL, approve the displayed code, and run
`offdesk-hub cloud login-status`. The private Hub-scoped management credential is
persisted before the request, so interrupted requests are safe to retry.

The original invitation-based CLI remains available:

On the Hub machine:

```
offdesk-hub cloud enroll
```

Paste the invitation at the prompt and press Enter. For unattended use, pipe it
from your secret manager via stdin. Do not put the invitation in command-line
arguments or shared shell history. The client stores its own management credential
before enrollment, so a failed response can be retried with the same invitation.
The invitation itself is not saved by Offdesk.

```
offdesk-hub cloud status
offdesk-hub cloud install
offdesk-hub cloud check
```

`install` enables an independent `offdesk-cloud` user service. It requires a
working, identity-verified encrypted-only local listener first. It picks a home
relay region and a backup by measuring each region from this machine, directly
rather than through a proxy, and keeps a connection to those two. Your address
points at the home region. To see the measurements or choose:

```
offdesk-hub cloud regions
offdesk-hub cloud install --home hk --backup kr     # or --backup none, --home auto
```

Later `install` runs keep the chosen regions unless told otherwise. Provisioning may
still be pending; `check` can be retried once `status` reports `active`.
`active` means provider resources exist; it does **not** prove the connector,
certificate or network is working. Only a successful `check` marks the URL
verified and advertises it to authenticated Apps without restarting the Hub.
A missing certificate, wrong Hub key, or reachable ordinary API fails the check.

Create an encrypted pairing code using that verified public URL:

```
OFFDESK_SECURE_BASE_URL=https://<slug>.relay.offdesk.cloud offdesk-hub pair --check
```

Use the `url` printed by `status`. The Hub also advertises its home and backup
regions' own addresses (`<slug>.<region>.relay.offdesk.cloud`) to paired Apps, as
other routes to the same Hub. Scan from an updated
Offdesk App. The App can discover local and remote routes after authenticating;
its terminals remain on the same Hub when switching networks. A public remote
address serves only encrypted WebSockets, so opening it as an ordinary web page
returns 404 by design. It is not a browser login link.

## Troubleshooting remote access

If the App shows **Remote connection → Unreachable** while LAN access still
works, run a fresh `offdesk-hub cloud check`. `cloud status` checks the current
encrypted connection before reporting `verified: true`; `active` alone still
refers to provisioning. The desktop panel refreshes while it is visible and
marks a failed refresh as unconfirmed.

On the relay, the connector redials a lost connection with backoff (1 second up
to a minute), at once after a relay restart, and every minute while Offdesk refuses
it (a disabled connection). The relay pings it every 20 seconds; a minute of
silence counts as lost.

On a Cloudflare tunnel (older setups), the local `offdesk-cloud` service probes every 30
seconds, after each previous probe finishes. Three consecutive failures with a reachable local Hub restart only
its connector, refreshing edge discovery. Repeated restarts back off from 15
seconds to 10 minutes; five minutes of healthy probes reset the delay. A stopped
local Hub does not trigger relay restart loops. Existing paired devices and the
saved address are retained so phones can reconnect after recovery.

Follow the [remote connection troubleshooting guide](troubleshooting/remote-connection.md)
to check local listeners, connector health, Cloudflare 1033, and stale Fake-IP
DNS addresses, then verify recovery from the phone.

## Stop remote access

```
offdesk-hub cloud disable
offdesk-hub cloud status
```

`disable` clears the advertised URL, disables local restarts and removes this
connector's user service, then requests provider resource deletion. It does not
stop the Hub, local terminals, or your personal tunnel. A network error requires
retrying `disable`; server-side `revoking` remains pending until resource cleanup
succeeds. Do not treat a local stop as proof that cloud credentials are revoked.
`install` can enable a revoked registration again with fresh tunnel credentials.

## Privacy boundary

The API receives a Hub public key, random management credentials, and lifecycle
requests. Hub private keys, device pairing secrets, terminal content and files
never enter management requests. The provider can observe network metadata and
ciphertext; this is not an anonymity service.

The relay connector sends only the Hub's management credential, only to
`<slug>.<region>.relay.offdesk.cloud` addresses it checks itself, and forwards each
relay stream only to the encrypted-only listener's `/ws/secure`. The relay serves
nothing else on a Hub's address (404). Phones still verify the pinned Hub key, so a
relay can neither read nor impersonate a Hub.

On a tunnel, the client constructs a **locally managed** cloudflared config with exactly one
route: the assigned hostname's `/ws/secure` to `http://127.0.0.1:4318`, followed by
a 404 rule. It rejects remote ingress configuration, unexpected config fields,
out-of-scope hostnames and redirects. The service cannot tell the client to
forward another port or run a command. `cloud check` verifies TLS, the pinned Hub
identity and sampled ordinary routes; this supplements the fixed policy.

Registration and tunnel credential files are user-only, beside the selected Hub
database in `<database-file>.cloud/`. Back up that folder privately if needed;
never include it in bug reports. A lost management credential needs operator
recovery, not deletion of the Hub's trusted encryption key.

The beta has one connector service per OS user. Do not install it for multiple
Hub databases under the same OS account. Windows, automatic cloudflared updates,
GUI enrollment, billing and region selection in the desktop app are outside this
milestone.
