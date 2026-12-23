# wren-reels

Turns a shared reel link into candidate place names.

The app resolves those names itself, the way it already resolves names read off
a screenshot, and shows the same confirmation screen. Nothing here returns
media, coordinates or place ids, and nothing here stores what it was sent.

## State

The entitlement, quota and link layers are written and tested. **The vendor and
model layer is not**: `placesFromReel` throws `fetch_failed`, which is the code
the app already renders as "that did not work, try screenshots". That is
deliberate — a stub returning plausible place names would make the client look
finished and leave the first real reel as the first test of the pipeline.

Filling it in needs three accounts that do not exist yet, and their keys.

## Endpoints

    GET  /health    -> {"ok": true}
    POST /process   -> {url, auth}

`auth` is one of:

    {kind: "appstore", jws}                     StoreKit 2 signed transaction
    {kind: "play", purchaseToken, productId}    Play purchase token
    {kind: "comp", token}                       Ed25519 token from wren-codes

On success: `{candidates, regionHint?, caption?, quota}`.
On refusal, one of `unsupported_host`, `not_entitled`, `quota_exceeded`,
`busy`, `post_unavailable`, `fetch_failed`, `model_failed`. The app localises
on those strings, so they are an interface. Nothing else about a failure
reaches the client.

## Setting it up

    npx wrangler d1 create wren-reels        # paste the id into wrangler.toml
    npm run schema                           # see the note below
    npx wrangler secret put SCRAPECREATORS_API_KEY
    npx wrangler secret put APIFY_TOKEN
    npx wrangler secret put GEMINI_API_KEY
    npx wrangler secret put PLAY_SA_KEY
    npm run deploy

`wrangler secret put` takes the secret's **name**. The value goes at the
interactive prompt and nowhere else — passing it as the argument creates a
secret named after the credential, leaves the real one unset, and writes the
credential into the Wrangler logs, which record full command lines. Check
`wrangler secret list` afterwards: a name that looks like a credential is one.

`d1 execute --remote --file` cannot authenticate with the OAuth token on this
account and fails with code 10000. Export a real `CLOUDFLARE_API_TOKEN` first,
or run each statement in `schema.sql` with `--command`.

There is no global wrangler here. Use `npx wrangler`.

## Retention

A daily cron (`17 3 * * *` UTC, `[triggers]` in `wrangler.toml`) runs the
`scheduled` handler, which deletes in one D1 batch:

- `usage` rows older than thirty days, **except** `free:` identities. Thirty
  days is the longest window any check reads (`quotaState` for purchases and
  comp codes; `globalUsage` reads one day). Free rows are kept because the free
  allowance is a lifetime count: deleting one gives the sample back.
- `verifications` rows whose `verified_at` is older than thirty days. Nothing
  reads that table to grant access, so a deleted row only means the next paid
  read re-verifies and writes it again. No purchase is lost.

If a longer quota window is ever added, `RETENTION_SECONDS` in `src/index.js`
must grow with it, or the purge hands quota back.

**When this first deploys, update both privacy pages** (`web/privacy.html`,
`web/android-privacy.html` and all their translations) to state the thirty-day
retention for purchase usage records and that free-sample records are kept for
as long as the allowance needs them. Until it deploys, the pages must not claim
it.

## Tests

    npm test

Node's own runner, no Workers runtime needed: everything tested is either pure
or takes its database as an argument. The Apple path is deliberately untested —
it delegates to Apple's library over a real certificate chain, and a test that
stubbed the library would only assert that the stub works. It needs fixture
transactions from a sandbox purchase on a device.
