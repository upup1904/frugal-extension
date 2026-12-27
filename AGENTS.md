# Frugal Book Deals — project instructions and current state

## Purpose

A cross-browser WebExtension for preparing and explicitly posting ebook deal links to Reddit `r/ebookdeals`. It resolves retailer URLs, extracts book metadata, lets the user review/edit the Reddit subject, verifies purchase prices on demand, and submits only after an explicit Post click.

## Current architecture (0.7.5)

- `manifest.json`: Chrome Manifest V3 service worker build.
- `manifest.firefox.json`: Firefox Manifest V3 background-scripts variant; rename it to `manifest.json` in the Firefox build folder.
- `background.js`: opens the full-page app, performs Reddit OAuth2 password-grant authentication, caches the access token/expiry, applies the configured User-Agent through DNR header rules, and submits Reddit link posts. It also exposes the optional config payload to the app.
- `app.html`, `app.css`, `app.js`: five-pane UI, credentials settings, queue state, URL resolution, price reverification, preview, posting, vendor links, and recent history.
- `amazon.js`: retailer content script that extracts title, creator candidates, price, retailer, and final URL.

There is no Python backend, localhost service, or TOML credential file. Do not reintroduce `frugal_server.py`, `requirements-server.txt`, or `frugal.example.toml`.

## Reddit authentication and submission

- Credentials are entered in Reddit account settings and stored under `frugalRedditCredentials` in extension-local storage.
- Required fields: `client_id`, `client_secret`, `username`, `password`, and `user_agent`.
- Background context requests a password-grant token from `https://www.reddit.com/api/v1/access_token` using HTTP Basic client authentication. It caches `{access_token, token_type, expires_at}` under `frugalRedditToken` and reuses it until within 60 seconds of expiry.
- Background context submits `kind=link`, `sr`, `title`, `url`, and `api_type=json` to `https://oauth.reddit.com/api/submit`.
- The configured User-Agent is applied to Reddit API hosts through DNR request-header rules. Host permissions include `www.reddit.com`, `reddit.com`, and `oauth.reddit.com`.
- Saving/clearing credentials invalidates the token. Never put real credentials or tokens in source, ZIPs, logs, or diagnostics. Extension storage is local but not encrypted by this project.
- Do not automatically retry a POST after an ambiguous network failure; Reddit may already have accepted it.

## Queue invariants — must preserve

- Storage key remains `frugalQueueV2`; preserve existing data and migrations.
- State includes `unresolved`, `resolved`, `preview` (one item or null), and `recent`.
- Keep the five panes: Paste URLs, Unresolved URLs, Resolved / unposted, Preview, Recently posted / discarded.
- URL resolution never submits a post or opens Preview automatically.
- Only explicit user click on Post may submit.
- A valid purchase price is mandatory before Post is enabled. Missing, ambiguous, or invalid prices remain non-postable.
- Preserve exact subject text after manual editing. Mark `subjectEdited`; never regenerate it when creator/price changes or an item is returned from Recent.
- Amazon subject format uses `Kindle`, not `Ebook`. Other labels are `Kobo`, `B&N`, `Google Play`, and `Apple`.
- Store Reddit submission ID and permalink in Recent after successful posting.
- Keep state transitions durable and render after persistence. Prevent duplicate Post clicks while submission is in flight.
- Keep original source URL and final retailer URL distinct where possible; post the final URL.

## Price verification

- **Reverify price** is available on resolved, preview, and recent posted/failed/discarded items.
- Clicking starts an immediate attempt and displays `Verifying... 0`. If it fails, increment the displayed retry counter to 1 and schedule the next attempt on the same one-minute interval as unresolved URL retries. Repeat for counter 2. After the third failed attempt, mark verification failed.
- Use `fetchOne` and the existing content-script extraction path. A result without a valid purchase price is a verification failure; never replace a known price with blank or ambiguous data.
- On success, update the price and `verifiedAt`, clear verification failure state, and show `price is $x.xx` near the item.
- Show `Price verified X minutes/hours ago` only when more than five minutes have elapsed. A successful reverification resets `verifiedAt`.
- Do not overwrite a manually edited subject during reverification.
- Verification retries are safe to retry; Reddit POSTs are not.

## Vendor and Reddit links

- Add a normal anchor to the final retailer URL for resolved, preview, and recent items. Label it `View on {vendor}`.
- Ordinary left click opens a separate smaller window (~75% of available screen dimensions). Preserve the anchor href and native context-menu behavior for copy-link/open-in-new-tab.
- Recent posted records include a Reddit post link formed from a template, replacing `{postid}`.
- Default template: `https://www.reddit.com/r/ebookdeals/comments/{postid}/`.
- `FRUGAL_GET_CONFIG` returns optional `frugalConfig` / `frugalConfigs` storage payload. If it contains `reddit_post_url_template`, `redditPostUrlTemplate`, or `post_url_template`, use that value; otherwise use the default. Do not hardcode the URL in multiple call sites.

## Recent history

- Retain up to 100 recent posted, failed, and discarded records.
- Display five initially. A control labeled `X more available` reveals remaining records.
- A free-form count input allows a requested display count. Invalid values do not change the display and show `Enter number between 1 and X`.
- Keep post ID, permalink, status, item/book data, and verification metadata when retaining history.

## Context-menu intake and URL cleanup

- Provide a browser link context-menu entry labeled **Send link to Frugal queue** in both Chrome and Firefox.
- Context-menu links enter the same `frugalQueueV2.unresolved` queue and resolution path as pasted URLs; do not create a separate queue implementation.
- Use per-link pending storage keys (`frugalPendingLink_...`) so a closed app can receive context-menu links when opened. The app consumes and removes each pending key, then enqueues the link.
- Keep the clicked source URL distinct from the cleaned/resolved destination where possible.
- Apply conservative URL cleanup before queueing and again after redirect resolution. Remove recognizable analytics and affiliate parameters, including Amazon `tag`/`linkCode`/`ref` tracking and common UTM, click-ID, and affiliate identifiers.
- For Amazon product URLs, extract the 10-character ASIN from `/dp/ASIN`, `/gp/product/ASIN`, or `/exec/obidos/ASIN/ASIN` paths and canonicalize to `https://www.amazon.<market>/dp/ASIN`. This deliberately discards all other Amazon path and query components, including search-session and referral data. For non-Amazon retailers, preserve unknown query parameters and path components because retailers may encode product identifiers there; never strip all query parameters indiscriminately.
- Post the cleaned final retailer URL. Do not retain affiliate tags because they are prohibited in the target subreddit.

## URL resolution and retailer extraction

- Resolution opens URLs in inactive tabs, waits for navigation, extracts through `amazon.js`, and closes tabs in a `finally` block.
- Navigation timeout defaults to five seconds. Unresolved entries retry every minute and support Retry now.
- Recognized retailers: Amazon, Kobo, Barnes & Noble, Google Play, Apple Books.
- Amazon price extraction is heuristic. Keep product-specific checks ahead of broad fallbacks; prefer false-negative (blank price requiring manual correction) over false-positive price.
- Never use Kindle Unlimited subscription/reward amounts as purchase prices. Prefer actual `to buy` amount. Exclude reward balances, sponsored items, recommendations, and carousel areas where possible.
- Use safe DOM APIs such as `textContent`; do not inject scraped HTML.

## Cross-browser implementation

- Shared source uses Promise-based `chrome.*` APIs.
- Chrome manifest: MV3 service worker. Firefox manifest: MV3 background scripts.
- Keep manifests aligned for permissions, host permissions, action, content scripts, and version.
- Reddit requests run in background context and require explicit Reddit host permissions.

## Testing and limitations

- No live integration test has been performed for OAuth credentials, CORS/host permissions, DNR User-Agent behavior, retailer markup, or real submission.
- Test Chrome and Firefox independently, including credentials, token refresh, DNR headers, and `r/test` submission.
- Test reverification success, missing/ambiguous price, retries 0/1/2, Recent items, timestamp visibility/reset, and manual-subject preservation.
- Test vendor anchor ordinary click and native context-menu actions.
- Test recent history at 5, 6, 100, and over 100 records; test invalid and valid display counts.
- Test default Reddit URL template and config override from `frugalConfig`/`frugalConfigs`.
- Test migration from populated v0.5/v0.6 storage, including unresolved URLs, resolved items, active preview, and Recent entries.
- Do not mark live browser or Reddit behavior as tested until it has actually been exercised.

## TOML credential import

- Reddit account settings retain the editable credential form for manual entry and review.
- An optional paste-based TOML importer accepts quoted string values in a `[reddit]` section for `client_id`, `client_secret`, `username`, `password`, and `user_agent`.
- Import only populates the existing form; the user must explicitly click Save credentials. TOML text is not persisted separately.


## Discard behavior

- Provide **Discard** on each item in both Unresolved URLs and Resolved / unposted.
- Discarding removes the item from its active queue and appends a Recent history record with status `DISCARDED`; do not silently delete it. Preserve book/URL details and existing Recent retention limits.
- Existing Preview discard behavior remains.

## Title suffix normalization

- Normalize extracted book titles by removing only an exact trailing `: A Novel` or `: Stories`, case-insensitively.
- Do not remove these phrases when additional title text follows (for example, `Foo: A Novel about Bar`).
- Apply normalization to the title field used in the UI and generated Reddit subject. Preserve manually edited subject text.

## Release packaging — one unified ZIP

- Produce exactly one versioned ZIP per release, containing shared source files, documentation, `manifest.json` (Chrome), and `manifest.firefox.json` (Firefox).
- Do not produce separate source and Firefox ZIPs.
- For Firefox installation, copy `manifest.firefox.json` over `manifest.json` in the extracted package. For Chrome, use `manifest.json` as-is.
- Keep both manifests aligned for version, permissions, host permissions, action, and content scripts.
- Include and maintain this release policy in `CLAUDE.md` as well as `AGENTS.md`.


## Targeted memory/performance refinements (0.7.5)

- Retailer extraction must never return or retain full-page HTML. Extraction returns only title, price, creator candidates, retailer, final URL, and checkpoint status.
- `app.js` removes legacy `html` properties recursively from the queue at startup and before every persistence operation; preserve all other fields and manual edits.
- Content scripts are matched only to supported retailer domains. Keep broad `host_permissions` for redirect/tab handling; redirects are resolved by injecting on the final retailer page.
- Creator discovery uses targeted contributor regions and bounded JSON-LD parsing; avoid document-wide `innerText` scans.
- Extension action and context-menu intake reuse one Frugal tab. Duplicate app tabs close themselves in favor of the oldest app tab.
- Preview text edits use debounced persistence; all writes are serialized from snapshots. Queue transitions remain immediate.
- Pending context-menu keys retain the per-link key format. Startup enumerates once; subsequent storage-change events read only the exact changed keys.
- Do not change the two existing 60-second retry intervals without evidence that they cause duplicate processing.
