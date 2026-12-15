import assert from "node:assert/strict";
import test from "node:test";
import {
  createGoogleTokenClientConfig,
  ensureGoogleGsiScript,
  getGoogleAuthPopupErrorMessage,
  getGoogleOAuth2,
  GOOGLE_ACCOUNT_PICKER_PROMPT,
  GOOGLE_GSI_CLIENT_SRC,
  GOOGLE_HOSTED_DOMAIN,
  GOOGLE_OAUTH_SCOPES,
  requestGoogleAccountSelection,
} from "../src/lib/googleAuth.ts";

test("token client config always enforces select_account and acity.edu.gh hosted domain", () => {
  const onTokenResponse = () => {};
  const onClientError = () => {};
  const config = createGoogleTokenClientConfig({
    clientId: "test-client-id.apps.googleusercontent.com",
    onTokenResponse,
    onClientError,
  });

  assert.equal(config.client_id, "test-client-id.apps.googleusercontent.com");
  assert.equal(config.scope, GOOGLE_OAUTH_SCOPES);
  assert.equal(config.hd, GOOGLE_HOSTED_DOMAIN);
  assert.equal(config.prompt, GOOGLE_ACCOUNT_PICKER_PROMPT);
  assert.equal(config.callback, onTokenResponse);
  assert.equal(config.error_callback, onClientError);
});

test("requestGoogleAccountSelection forces select_account prompt on every login request", () => {
  const calls = [];
  const client = {
    requestAccessToken(overrideConfig) {
      calls.push(overrideConfig);
    },
  };

  requestGoogleAccountSelection(client);

  assert.deepEqual(calls, [{ prompt: "select_account" }]);
});

test("getGoogleOAuth2 returns oauth2 namespace only when initTokenClient is available", () => {
  assert.equal(getGoogleOAuth2(undefined), null);
  assert.equal(getGoogleOAuth2({}), null);
  assert.equal(getGoogleOAuth2({ google: { accounts: { oauth2: {} } } }), null);

  const oauth2 = { initTokenClient: () => ({ requestAccessToken: () => {} }) };
  assert.equal(getGoogleOAuth2({ google: { accounts: { oauth2 } } }), oauth2);
});

test("getGoogleAuthPopupErrorMessage provides clear guidance for blocked and closed popups", () => {
  assert.match(
    getGoogleAuthPopupErrorMessage({ type: "popup_failed_to_open" }),
    /blocked.*popup/i,
  );
  assert.match(
    getGoogleAuthPopupErrorMessage({ type: "popup_closed" }),
    /closed before selecting an account/i,
  );
  assert.match(
    getGoogleAuthPopupErrorMessage({ type: "unknown" }),
    /could not be started/i,
  );
});

test("ensureGoogleGsiScript deduplicates script injection and allows retry after error", async () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;

  const appendedScripts = [];
  const mockHead = {
    appendChild(el) {
      appendedScripts.push(el);
    },
  };

  const makeMockScript = () => {
    const listeners = new Map();
    const script = {
      src: "",
      async: false,
      defer: false,
      dataset: {},
      onload: null,
      onerror: null,
      removed: false,
      addEventListener(type, fn) {
        listeners.set(type, fn);
      },
      remove() {
        script.removed = true;
      },
      triggerLoad() {
        script.onload?.();
        listeners.get("load")?.();
      },
      triggerError() {
        script.onerror?.();
        listeners.get("error")?.();
      },
    };
    return script;
  };

  globalThis.window = { google: undefined };
  globalThis.document = {
    head: mockHead,
    querySelector() {
      return appendedScripts.find((s) => !s.removed && s.src === GOOGLE_GSI_CLIENT_SRC) ?? null;
    },
    createElement() {
      return makeMockScript();
    },
  };

  try {
    // Concurrent calls while loading share a single script tag
    const p1 = ensureGoogleGsiScript();
    const p2 = ensureGoogleGsiScript();
    assert.equal(appendedScripts.length, 1);

    // Simulate network failure -> removes failed script so a subsequent retry creates a fresh one
    appendedScripts[0].triggerError();
    await assert.rejects(p1, /could not be loaded/i);
    await assert.rejects(p2, /could not be loaded/i);
    assert.equal(appendedScripts[0].removed, true);

    // Retry succeeds when window.google.accounts.oauth2 becomes available
    const p3 = ensureGoogleGsiScript();
    assert.equal(appendedScripts.length, 2);
    globalThis.window.google = {
      accounts: { oauth2: { initTokenClient: () => ({ requestAccessToken: () => {} }) } },
    };
    appendedScripts[1].triggerLoad();
    await p3;

    // Subsequent call resolves immediately without creating more scripts
    await ensureGoogleGsiScript();
    assert.equal(appendedScripts.length, 2);
  } finally {
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
  }
});
