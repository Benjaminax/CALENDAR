export const GOOGLE_GSI_CLIENT_SRC = "https://accounts.google.com/gsi/client";
export const GOOGLE_HOSTED_DOMAIN = "acity.edu.gh";
export const GOOGLE_OAUTH_SCOPES = "openid email profile";
export const GOOGLE_ACCOUNT_PICKER_PROMPT = "select_account";

export interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
  error_description?: string;
}

export interface GoogleOAuthClientError {
  type?: string;
  message?: string;
}

export interface GoogleOverridableTokenClientConfig {
  prompt?: string;
}

export interface GoogleTokenClient {
  requestAccessToken: (overrideConfig?: GoogleOverridableTokenClientConfig) => void;
}

export interface GoogleTokenClientConfig {
  client_id: string;
  scope: string;
  hd?: string;
  prompt: string;
  callback: (resp: GoogleTokenResponse) => void;
  error_callback?: (err: GoogleOAuthClientError) => void;
}

export interface GoogleOAuth2Namespace {
  initTokenClient: (cfg: GoogleTokenClientConfig) => GoogleTokenClient;
}

export interface GoogleWindow {
  google?: {
    accounts?: {
      oauth2?: GoogleOAuth2Namespace;
    };
  };
}

let pendingScriptPromise: Promise<void> | null = null;

export function getGoogleOAuth2(
  win: unknown = typeof window !== "undefined" ? window : undefined,
): GoogleOAuth2Namespace | null {
  if (!win || typeof win !== "object") return null;
  const oauth2 = (win as GoogleWindow).google?.accounts?.oauth2;
  return oauth2 && typeof oauth2.initTokenClient === "function" ? oauth2 : null;
}

export function createGoogleTokenClientConfig({
  clientId,
  hostedDomain = GOOGLE_HOSTED_DOMAIN,
  onTokenResponse,
  onClientError,
}: {
  clientId: string;
  hostedDomain?: string;
  onTokenResponse: (resp: GoogleTokenResponse) => void;
  onClientError?: (err: GoogleOAuthClientError) => void;
}): GoogleTokenClientConfig {
  return {
    client_id: clientId,
    scope: GOOGLE_OAUTH_SCOPES,
    hd: hostedDomain,
    prompt: GOOGLE_ACCOUNT_PICKER_PROMPT,
    callback: onTokenResponse,
    ...(onClientError ? { error_callback: onClientError } : {}),
  };
}

export function requestGoogleAccountSelection(client: GoogleTokenClient): void {
  // Always override prompt on requestAccessToken so every browser opens the Google account picker first.
  client.requestAccessToken({ prompt: GOOGLE_ACCOUNT_PICKER_PROMPT });
}

export function getGoogleAuthPopupErrorMessage(err: GoogleOAuthClientError | undefined): string {
  if (err?.type === "popup_failed_to_open") {
    return "Your browser blocked the Google account picker popup. Allow popups for this site and click Sign in with Google again.";
  }
  if (err?.type === "popup_closed") {
    return "Google Sign-In was closed before selecting an account.";
  }
  return "Google Sign-In could not be started. Please try again.";
}

export function ensureGoogleGsiScript(): Promise<void> {
  if (getGoogleOAuth2()) {
    return Promise.resolve();
  }
  if (typeof document === "undefined") {
    return Promise.reject(new Error("Google Sign-In requires a browser environment."));
  }
  if (pendingScriptPromise) {
    return pendingScriptPromise;
  }

  pendingScriptPromise = new Promise<void>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${GOOGLE_GSI_CLIENT_SRC}"]`,
    );
    if (existingScript && existingScript.dataset.gsiState === "loading") {
      const handleLoad = () => {
        pendingScriptPromise = null;
        if (getGoogleOAuth2()) {
          resolve();
        } else {
          reject(new Error("Google Sign-In could not be initialized."));
        }
      };
      const handleError = () => {
        pendingScriptPromise = null;
        existingScript.remove();
        reject(new Error("Google Sign-In could not be loaded."));
      };
      existingScript.addEventListener("load", handleLoad, { once: true });
      existingScript.addEventListener("error", handleError, { once: true });
      return;
    }

    if (existingScript) {
      existingScript.remove();
    }

    const script = document.createElement("script");
    script.src = GOOGLE_GSI_CLIENT_SRC;
    script.async = true;
    script.defer = true;
    script.dataset.gsiState = "loading";
    script.onload = () => {
      script.dataset.gsiState = "loaded";
      pendingScriptPromise = null;
      if (getGoogleOAuth2()) {
        resolve();
      } else {
        reject(new Error("Google Sign-In could not be initialized."));
      }
    };
    script.onerror = () => {
      pendingScriptPromise = null;
      script.remove();
      reject(new Error("Google Sign-In could not be loaded."));
    };
    document.head.appendChild(script);
  });

  return pendingScriptPromise;
}
