// Reddit OAuth and submission run in the extension background context.
const CREDENTIALS_KEY = "frugalRedditCredentials";
const TOKEN_KEY = "frugalRedditToken";
const TOKEN_URL = "https://www.reddit.com/api/v1/access_token";
const SUBMIT_URL = "https://oauth.reddit.com/api/submit";
const APP_URL = chrome.runtime.getURL("app.html");
const PENDING_LINK_PREFIX = "frugalPendingLink_";

const clean = value => String(value ?? "").trim();


// DNR sets User-Agent at the network layer; Fetch treats it as a restricted header.
async function syncUserAgentRule(userAgent) {
  if (!chrome.declarativeNetRequest?.updateDynamicRules) return;
  const removeRuleIds = [71, 72];
  const addRules = clean(userAgent) ? [
    { id: 71, priority: 1, action: { type: "modifyHeaders", requestHeaders: [{ header: "User-Agent", operation: "set", value: clean(userAgent) }] }, condition: { urlFilter: "||www.reddit.com/api/v1/access_token", resourceTypes: ["xmlhttprequest"] } },
    { id: 72, priority: 1, action: { type: "modifyHeaders", requestHeaders: [{ header: "User-Agent", operation: "set", value: clean(userAgent) }] }, condition: { urlFilter: "||oauth.reddit.com/api/submit", resourceTypes: ["xmlhttprequest"] } }
  ] : [];
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
}

async function getCredentials() {
  const stored = await chrome.storage.local.get(CREDENTIALS_KEY);
  const c = stored[CREDENTIALS_KEY] || {};
  const required = ["client_id", "client_secret", "username", "password", "user_agent"];
  const missing = required.filter(key => !clean(c[key]));
  if (missing.length) throw new Error(`Reddit credentials are incomplete: ${missing.join(", ")}`);
  return c;
}

async function getAccessToken(credentials) {
  const stored = await chrome.storage.local.get(TOKEN_KEY);
  const cached = stored[TOKEN_KEY];
  if (cached?.access_token && Number(cached.expires_at) > Date.now() + 60_000) {
    return cached.access_token;
  }

  const basic = btoa(`${credentials.client_id}:${credentials.client_secret}`);
  const body = new URLSearchParams({
    grant_type: "password",
    username: credentials.username,
    password: credentials.password
  });
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      "Authorization": `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    const reason = data.error_description || data.message || data.error || `HTTP ${response.status}`;
    throw new Error(`Reddit authentication failed: ${reason}`);
  }
  const token = {
    access_token: data.access_token,
    token_type: data.token_type || "bearer",
    expires_at: Date.now() + Math.max(0, Number(data.expires_in) || 3600) * 1000
  };
  await chrome.storage.local.set({ [TOKEN_KEY]: token });
  return token.access_token;
}

async function submitToReddit(payload) {
  const credentials = await getCredentials();
  const token = await getAccessToken(credentials);
  const form = new URLSearchParams({
    api_type: "json",
    kind: "link",
    sr: String(payload.subreddit).replace(/^r\//, ""),
    title: clean(payload.title),
    url: clean(payload.url)
  });
  const response = await fetch(SUBMIT_URL, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: form
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) await chrome.storage.local.remove(TOKEN_KEY);
    throw new Error(data.message || data.error || `Reddit submission failed (HTTP ${response.status})`);
  }
  const errors = data.json?.errors || [];
  if (errors.length) throw new Error(errors.map(e => e.join(": ")).join("; "));
  const post = data.json?.data?.name ? data.json.data : data.data;
  if (!post?.id && !post?.name) throw new Error("Reddit did not return a submission ID.");
  const postId = post.id || String(post.name).replace(/^t3_/, "");
  return {
    id: postId,
    subreddit: `r/${payload.subreddit.replace(/^r\//, "")}`,
    url: post.url || clean(payload.url),
    permalink: post.permalink ? new URL(post.permalink, "https://www.reddit.com").href : ""
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "FRUGAL_SAVE_CREDENTIALS") {
    chrome.storage.local.set({ [CREDENTIALS_KEY]: message.credentials || {} })
      .then(() => syncUserAgentRule(message.credentials?.user_agent || ""))
      .then(() => chrome.storage.local.remove(TOKEN_KEY))
      .then(() => sendResponse({ ok: true }))
      .catch(error => sendResponse({ ok: false, error: String(error.message || error) }));
    return true;
  }
  if (message?.type === "FRUGAL_CLEAR_CREDENTIALS") {
    chrome.storage.local.remove([CREDENTIALS_KEY, TOKEN_KEY])
      .then(() => syncUserAgentRule(""))
      .then(() => sendResponse({ ok: true }))
      .catch(error => sendResponse({ ok: false, error: String(error.message || error) }));
    return true;
  }
  if (message?.type === "FRUGAL_POST") {
    submitToReddit(message.payload || {})
      .then(result => sendResponse({ ok: true, ...result }))
      .catch(error => sendResponse({ ok: false, error: String(error.message || error) }));
    return true;
  }
  if (message?.type === "FRUGAL_GET_CONFIG") {
    chrome.storage.local.get(["frugalConfig", "frugalConfigs"]).then(stored => {
      sendResponse({ config: stored.frugalConfig || stored.frugalConfigs || {} });
    }).catch(() => sendResponse({ config: {} }));
    return true;
  }
  if (message?.type === "FRUGAL_CREDENTIAL_STATUS") {
    chrome.storage.local.get(CREDENTIALS_KEY).then(stored => {
      const c = stored[CREDENTIALS_KEY] || {};
      const configured = ["client_id", "client_secret", "username", "password", "user_agent"].every(k => clean(c[k]));
      syncUserAgentRule(c.user_agent || "").catch(() => {});
      sendResponse({ configured });
    }).catch(() => sendResponse({ configured: false }));
    return true;
  }
});

let openingAppTab = null;
async function focusOrOpenAppTab() {
  const tabs = await chrome.tabs.query({});
  const existing = tabs.filter(tab => typeof tab.url === "string" && tab.url.startsWith(APP_URL))
    .sort((a, b) => a.id - b.id)[0];
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    if (Number.isInteger(existing.windowId)) await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
    return existing;
  }
  if (!openingAppTab) {
    openingAppTab = chrome.tabs.create({ url: APP_URL }).finally(() => { openingAppTab = null; });
  }
  return openingAppTab;
}
chrome.action.onClicked.addListener(() => {
  focusOrOpenAppTab().catch(error => console.warn("Frugal could not open its app tab:", error));
});

async function queueContextLink(url) {
  if (!/^https?:\/\//i.test(String(url || ""))) return;
  const key = `${PENDING_LINK_PREFIX}${Date.now()}_${Math.random().toString(16).slice(2)}`;
  await chrome.storage.local.set({ [key]: { url: String(url), addedAt: new Date().toISOString() } });
  await focusOrOpenAppTab();
}

function installContextMenu() {
  if (!chrome.contextMenus?.create) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "frugal-send-link-to-queue",
      title: "Send link to Frugal queue",
      contexts: ["link"]
    });
  });
}

chrome.runtime.onInstalled.addListener(installContextMenu);
chrome.runtime.onStartup?.addListener(installContextMenu);
chrome.contextMenus?.onClicked.addListener((info) => {
  if (info.menuItemId === "frugal-send-link-to-queue" && info.linkUrl) {
    queueContextLink(info.linkUrl).catch(error => console.warn("Frugal could not queue context link:", error));
  }
});

// Reapply the stored User-Agent rule when the background context starts.
chrome.storage.local.get(CREDENTIALS_KEY).then(stored => syncUserAgentRule(stored[CREDENTIALS_KEY]?.user_agent || "")).catch(() => {});
