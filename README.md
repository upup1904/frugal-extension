# Frugal Book Deals 0.7.5

Cross-browser WebExtension for collecting ebook URLs, resolving book details, reviewing Reddit link posts, and explicitly submitting them to Reddit. Reddit OAuth and submission run in the extension background context. There is no Python service and no local TOML credentials file.

## Unified browser package

There is one authoritative ZIP per release, containing the shared source plus both browser manifests. Only the manifest differs:

- **Chrome:** use `manifest.json` (Manifest V3 service worker).
- **Firefox:** copy `manifest.firefox.json` over `manifest.json` in the extracted folder (Manifest V3 background scripts).

Do not create separate source and Firefox ZIPs. Keep both manifests in sync for permissions, host permissions, action, content scripts, and version; increment both versions together.

For Chrome, open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select the folder containing `manifest.json`.

For Firefox, open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select the Firefox build's `manifest.json`.

## Reddit credentials

Open Frugal, expand **Reddit account settings**, and enter the Reddit script application's client ID, client secret, username, password, and descriptive User-Agent. Credentials are stored in `chrome.storage.local`; extension storage is not encrypted by this app. The background context obtains and caches an OAuth2 password-grant token and submits link posts through Reddit's OAuth API. Saving or clearing credentials invalidates the cached token. Reddit controls whether password-grant authentication is available to an app/account; test with `r/test` first.

## Workflow and safeguards

- Paste URLs into **Paste URLs**. Resolution runs in background tabs and does not post or automatically open Preview.
- Resolved books enter **Resolved / unposted**. Choose **Preview post** to move one item into the single-item Preview pane. **Discard** is available for resolved books and unresolved URLs; discarded entries are retained in Recent with `DISCARDED` status.
- A title ending exactly in `: A Novel` or `: Stories` (case-insensitive) has that suffix removed. Longer title endings such as `: A Novel about Bar` are unchanged.
- Posting requires a valid purchase price and an explicit **Post to Reddit** click. A network failure after Reddit accepts a submission can be ambiguous; the extension does not automatically retry posts.
- Amazon titles use `Kindle`; other recognized retailer labels are `Kobo`, `B&N`, `Google Play`, and `Apple`.
- Manual subject edits remain exact and are not regenerated when price or creator values change or when an item is restored.

## Price verification and links

- **Reverify price** is available for resolved, preview, and Recent items.
- Verification starts immediately and displays `Verifying... 0`. Failed attempts are retried on the same one-minute cycle as URL resolution, displaying retry counts 1 and 2. After the third failed attempt, verification is marked failed. A successful verification updates the price and its `verifiedAt` timestamp without overwriting a manually edited subject.
- Items show `Price verified X minutes/hours ago` only after the timestamp is more than five minutes old. Reverification restarts the clock.
- Vendor links are ordinary anchors. A normal left click opens a smaller window (approximately 75% of the available browser screen); browser link context-menu actions such as copying the link or opening in a tab remain available.
- Recent items include **View Reddit post**. The URL is formed from the `reddit_post_url_template` configuration value, replacing `{postid}`. The default is `https://www.reddit.com/r/ebookdeals/comments/{postid}/`. `FRUGAL_GET_CONFIG` reads the optional `frugalConfig` / `frugalConfigs` payload from extension storage; if a template is supplied there, it overrides the default. No template is currently supplied by default.

## Recent history

Up to 100 recent posted, failed, and discarded records are retained. The UI initially displays five. **X more available** reveals the remaining records; the free-form count field can set the number displayed and reports `Enter number between 1 and X` for invalid values.

## Storage and migration

The queue remains under `frugalQueueV2`, including `unresolved`, `resolved`, `preview`, and `recent`. Existing v0.5/v0.6 queue data is retained and normalized; the old `previews` array migration remains. New book records include `verifiedAt`, `verificationStatus`, and `verificationAttempts`. Recent history is capped at 100. Subreddit choice remains under `frugalSubreddit`; credentials and OAuth token remain under `frugalRedditCredentials` and `frugalRedditToken`.

## Testing status

Static syntax and manifest checks are performed for this release. Live browser installation, real OAuth authentication, actual User-Agent delivery, current retailer markup, and real Reddit submissions still require testing in Chrome and Firefox. Use `r/test` before posting to `r/ebookdeals`.


### Browser context menu

Right-click any link in Chrome or Firefox and choose **Send link to Frugal queue**. Frugal adds it to the same unresolved queue used by pasted URLs. Recognized analytics and affiliate query parameters are removed. Amazon product URLs are reduced to `https://www.amazon.../dp/ASIN`, removing search-session paths, referral paths, and all query parameters. Other retailers retain unknown query parameters to avoid removing book identifiers.


## Memory/performance refinements in 0.7.5

- Retailer extraction no longer serializes full-page HTML. Existing queue records are cleaned of legacy `html` fields without removing book metadata or manual edits.
- Content scripts run only on supported retailer domains; broad host permissions remain for redirect resolution.
- Creator discovery avoids document-wide text scans and bounds JSON-LD traversal.
- Toolbar and context-menu actions reuse the existing Frugal tab.
- Preview text edits are persisted after a short debounce; writes are serialized, while queue transitions remain immediate.
- Pending context-menu processing reads exact changed keys after the initial startup enumeration.
