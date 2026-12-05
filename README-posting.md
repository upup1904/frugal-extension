# Frugal local Reddit posting service

This bundle adds a local FastAPI service and a Firefox posting panel to the Frugal extension.

## Reddit credentials TOML

Create the credentials directory and copy the example file:

```bash
mkdir -p ~/.config/frugal/creds
cp frugal.example.toml ~/.config/frugal/creds/frugal.toml
chmod 700 ~/.config/frugal ~/.config/frugal/creds
chmod 600 ~/.config/frugal/creds/frugal.toml
```

Edit `~/.config/frugal/creds/frugal.toml` and fill in your Reddit app credentials and Reddit username/password. The expected TOML format is:

```toml
[reddit]
client_id = "..."
client_secret = "..."
username = "..."
password = "..."
user_agent = "frugal_book_deal_poster/0.1 by u/yourname"
```

Only secrets and Reddit authentication settings go in `creds/frugal.toml`. The separate `~/.config/frugal/config.toml` path is reserved for future non-secret settings; this initial service does not read it yet.

## Install and run the API

Use Python 3.11 or newer (the service uses the standard-library TOML reader):

```bash
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\Activate.ps1
# macOS/Linux:
source .venv/bin/activate

python -m pip install -r requirements-server.txt
python frugal_server.py
```

The service listens only on `127.0.0.1:8765`, not on your LAN. Keep this terminal running while posting. Visit `http://127.0.0.1:8765/status` to check whether the service sees the credentials file.

## Install/update the Firefox extension

1. Open `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on…** and select `manifest.json` inside the `frugal_extension` folder.
3. Open Frugal from the toolbar.
4. Choose **/r/ebookdeals** or **/r/test**. Firefox saves the last choice in `browser.storage.local`; it survives Firefox restarts. If no saved value exists, the extension defaults to `/r/ebookdeals`.
5. Review the generated title and retailer URL, then click **Post to selected subreddit**.

The extension sends this JSON payload to `POST http://127.0.0.1:8765/post`:

```json
{
  "title": "Book title; Author; (Kindle; $1.99)",
  "url": "https://www.amazon.com/dp/XXXXXXXXXX",
  "subreddit": "r/ebookdeals"
}
```

`subreddit` is strictly limited to `r/ebookdeals` and `r/test`. The service maps those values to PRAW subreddit names and rejects other destinations.

## Notes

- The Reddit credentials remain on the machine running FastAPI; they are not stored in Firefox.
- This version reuses the username/password PRAW authentication method from the original script. Reddit API access policies and app approval requirements can change; ensure your Reddit app is authorized for your intended use.
- Do not expose port 8765 to the network or configure the server to listen on `0.0.0.0`.
- The posting action is explicit; fetching book details never submits anything automatically.
