# Frugal Book Deals 0.5 — focused preview workflow

This is a clean rewrite of the Firefox extension UI and queue logic. The local Python posting server and Reddit credential handling are carried forward unchanged from the supplied working version.

## Install / update

1. Keep the existing Python server running as before (`python frugal_server.py`).
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Choose **Load Temporary Add-on…** and select `manifest.json` from this folder. For an existing temporary install, remove the old add-on first if Firefox reports a duplicate ID.
4. Open Frugal from the toolbar.

The extension uses the existing local API, defaulting to `http://localhost:8765/status` and `POST /post`. It does not modify the Python server or credentials. The disabled server indicator turns red and reads `Posting service not running on port: 8765` when the health check fails. The extension accepts optional `server_address` (or `address`/`host`) and `port` values in a future `/status` config response, and remembers them locally. It also accepts an optional timeout value; otherwise page navigation uses five seconds.

## Workflow

- Paste one or more URLs. URLs are added to the persistent unresolved queue with an attempt count of zero.
- The extension opens each URL in a background tab, follows redirects, extracts the destination details, and closes the tab.
- Successful books appear only in **Resolved / unposted**. Click **Preview post** to move one book into the single-item Preview workspace. **Back to resolved** returns it to the holding queue; the preview is never populated automatically.
- Failed URLs remain in **Unresolved URLs** and are retried on the next queue cycle (once per minute), or with **Retry now**.
- Posting requires a title, creator, URL, and price. Amazon subjects use `Kindle`; other recognized retailers use `Kobo`, `B&N`, `Google Play`, or `Apple`.
- Posted and discarded items are moved to the recent list. The last five are retained. Successful posts retain Reddit's submission ID and permalink. Failed posts are visibly marked `FAILED`. Failed and discarded items have **Return to preview**; items saved by older builds are re-resolved from their URL when returned.

## Amazon extraction

The content script retains the older `kindlePriceLabel` and `displayedPrice` approaches and adds selectors for the current selected Kindle format. When Kindle Unlimited is shown with a separate purchase offer, it prefers the amount followed by **to buy** (for example `$2.99`) over the subscription amount (for example `$0.00`). It avoids reward-balance and sponsored/recommendation areas.

## Timeout note

Page navigation has a five-second timeout. The extension cannot read the local TOML credentials file. It accepts a timeout setting if the server status/config response supplies one; the current unchanged server does not supply it, so this build uses five seconds.

## Storage

The unresolved, resolved, preview, recent, and subreddit-choice data are saved with `browser.storage.local` and survive closing/reopening Firefox. This is a browser-local queue, not a server-side database.
