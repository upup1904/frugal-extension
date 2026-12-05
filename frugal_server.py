#!/usr/bin/env python3
"""Local Frugal posting API. Listens on loopback only."""
from __future__ import annotations

import asyncio
import logging
import os
import tomllib
from pathlib import Path
from typing import Literal

import praw
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, HttpUrl

APP_DIR = Path.home() / ".config" / "frugal"
CREDS_FILE = APP_DIR / "creds" / "frugal.toml"
ALLOWED_SUBREDDITS = {"r/ebookdeals": "ebookdeals", "r/test": "test"}
EXTENSION_ORIGIN = "moz-extension://frugal-book-deals@example.local"

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("frugal")

app = FastAPI(title="Frugal local posting API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[EXTENSION_ORIGIN],
    allow_origin_regex=r"moz-extension://[a-f0-9-]+",
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)


class PostRequest(BaseModel):
    title: str = Field(min_length=1, max_length=300)
    url: HttpUrl
    # Values sent by Firefox deliberately include the r/ prefix.
    subreddit: Literal["r/ebookdeals", "r/test"]


def load_credentials() -> dict:
    if not CREDS_FILE.is_file():
        raise HTTPException(
            status_code=503,
            detail=f"Credentials file not found: {CREDS_FILE}. Create it from frugal.example.toml.",
        )
    try:
        with CREDS_FILE.open("rb") as f:
            config = tomllib.load(f)
    except (OSError, tomllib.TOMLDecodeError) as exc:
        log.exception("Could not read TOML credentials")
        raise HTTPException(status_code=500, detail=f"Could not read credentials TOML: {exc}") from exc

    reddit_cfg = config.get("reddit", {})
    required = ("client_id", "client_secret", "username", "password")
    missing = [key for key in required if not reddit_cfg.get(key)]
    if missing:
        raise HTTPException(status_code=503, detail="Missing [reddit] settings: " + ", ".join(missing))
    return reddit_cfg


def submit_to_reddit(title: str, url: str, subreddit_name: str) -> dict:
    cfg = load_credentials()
    reddit = praw.Reddit(
        user_agent=cfg.get("user_agent", "frugal_book_deal_poster/0.1"),
        client_id=cfg["client_id"],
        client_secret=cfg["client_secret"],
        username=cfg["username"],
        password=cfg["password"],
    )
    reddit.validate_on_submit = True
    submission = reddit.subreddit(subreddit_name).submit(title=title, url=url)
    return {
        "id": submission.id,
        "subreddit": f"r/{subreddit_name}",
        "url": submission.url,
        "permalink": f"https://www.reddit.com{submission.permalink}",
    }


@app.middleware("http")
async def restrict_browser_origins(request: Request, call_next):
    # Requests from the extension are accepted; other browser origins are not.
    # Requests without Origin (e.g. local command-line health checks) are allowed.
    origin = request.headers.get("origin")
    if origin and not (origin.startswith("moz-extension://") and len(origin) < 200):
        return await _forbidden_origin()
    return await call_next(request)


async def _forbidden_origin():
    from starlette.responses import JSONResponse
    return JSONResponse({"detail": "Browser origin not allowed"}, status_code=403)


@app.get("/status")
async def status():
    return {
        "ok": True,
        "credentials_file": str(CREDS_FILE),
        "credentials_configured": CREDS_FILE.is_file(),
        "subreddits": list(ALLOWED_SUBREDDITS.keys()),
        "default_subreddit": "r/ebookdeals",
    }


@app.post("/post")
async def post_book(payload: PostRequest):
    subreddit_name = ALLOWED_SUBREDDITS[payload.subreddit]
    try:
        result = await asyncio.to_thread(
            submit_to_reddit, payload.title.strip(), str(payload.url), subreddit_name
        )
    except HTTPException:
        raise
    except Exception as exc:
        # Keep secrets and credentials out of logs and API responses.
        log.exception("Reddit submission failed")
        raise HTTPException(status_code=502, detail=f"Reddit submission failed ({type(exc).__name__}). Check the server terminal for details.") from exc
    log.info("Submitted Reddit post %s to %s", result["id"], payload.subreddit)
    return {"ok": True, **result}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("frugal_server:app", host="127.0.0.1", port=8765, reload=False)
