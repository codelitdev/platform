import type { IncomingHttpHeaders } from "node:http";
import { type Request, type Response, Router } from "express";
import type { BetterAuthSessionApi } from "./better-auth";

export type HostedLoginMethod =
  | { type: "email-otp"; label?: string }
  | { type: "social"; providerId: string; label: string };

/** A bot check the email-OTP form completes before asking for a code. The
 * page sends its token in the `x-captcha-response` header, which Better
 * Auth's `captcha` plugin verifies with the provider's secret key. */
export type HostedLoginCaptcha = { provider: "cloudflare-turnstile"; siteKey: string };

/** The parts of the product's Better Auth instance the consent page reads. */
export interface HostedConsentAuth extends BetterAuthSessionApi {
  api: BetterAuthSessionApi["api"] & {
    /** From the OAuth provider plugin. */
    getOAuthClientPublic(input: {
      headers: Headers;
      query: { client_id: string };
    }): Promise<{ client_name?: string | null }>;
  };
}

/** Why the signed-in account can't connect an app, and where to fix it. */
export type HostedConsentProblem = {
  message: string;
  link?: { label: string; url: string };
};

export interface HostedConsentOptions {
  auth: HostedConsentAuth;
  /** Return a problem to show it in place of the Allow button, for example for
   * an account without a workspace. This only informs the person: the API must
   * still check every request, since an app that was allowed before can skip
   * the consent page. */
  accountProblem?: (account: {
    id: string;
    email: string;
  }) => Promise<HostedConsentProblem | undefined>;
}

export interface CreateOAuthPagesRouterOptions {
  appName: string;
  authBasePath: string;
  allowedRedirectOrigins: readonly string[];
  defaultRedirectUrl: string;
  loginMethods: readonly HostedLoginMethod[];
  legacyHostOnlySessionCookieNames?: readonly string[];
  logoUrl?: string;
  faviconUrl?: string;
  primaryColor?: string;
  captcha?: HostedLoginCaptcha;
  /** Words a failed social sign-in for the login pages, from Better Auth's
   * `error` code. Return undefined to use the kit's own message. */
  signInErrorMessage?: (code: string) => string | undefined;
  /** Terms of service and privacy policy pages. The sign-in pages also create
   * accounts, so they show a notice linking to whichever of these are set. */
  termsUrl?: string;
  privacyUrl?: string;
  /** Lets the consent page show the signed-in account, with a way to change it,
   * and the app's name. Without it the page shows only the client ID. */
  consent?: HostedConsentOptions;
}

type NormalizedOptions = Omit<
  CreateOAuthPagesRouterOptions,
  "authBasePath" | "allowedRedirectOrigins" | "defaultRedirectUrl"
> & {
  authBasePath: string;
  allowedRedirectOrigins: Set<string>;
  defaultRedirectUrl: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function scriptLiteral(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function frameProtection(response: Response) {
  response.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("X-Content-Type-Options", "nosniff");
}

function absoluteOrigin(value: string, field: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${field} must be an absolute URL`);
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error(`${field} must use http or https`);
  }
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
    throw new Error(`${field} must use https in production`);
  }
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new Error(`${field} must contain origins without paths`);
  }
  return url.origin;
}

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const OKLCH_COLOR = /^oklch\([0-9.%\s/,+-]+\)$/i;

function brandingColor(value: string | undefined, field: string): string | undefined {
  if (value === undefined) return undefined;
  const color = value.trim();
  if (HEX_COLOR.test(color) || OKLCH_COLOR.test(color)) return color;
  throw new Error(`${field} must be a hex or oklch() color`);
}

function brandingUrl(value: string | undefined, field: string): string | undefined {
  if (value === undefined) return undefined;
  const raw = value.trim();
  if (!raw) throw new Error(`${field} must be a URL`);
  if (raw.startsWith("/") && !raw.startsWith("//")) {
    if (/\s/.test(raw) || raw.includes("\\") || raw.includes("<")) {
      throw new Error(`${field} must be a safe URL`);
    }
    return raw;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${field} must be an absolute URL`);
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error(`${field} must use http or https`);
  }
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:") {
    throw new Error(`${field} must use https in production`);
  }
  if (url.username || url.password) {
    throw new Error(`${field} must not contain credentials`);
  }
  return url.toString();
}

function normalizeOptions(options: CreateOAuthPagesRouterOptions): NormalizedOptions {
  if (!options.appName.trim()) throw new Error("appName is required");
  if (!options.authBasePath.startsWith("/") || options.authBasePath.startsWith("//")) {
    throw new Error("authBasePath must be an absolute path");
  }
  const authBasePath =
    options.authBasePath === "/" ? "" : options.authBasePath.replace(/\/+$/, "");
  if (
    options.authBasePath.includes("?") ||
    options.authBasePath.includes("#") ||
    /\s/.test(options.authBasePath)
  ) {
    throw new Error("authBasePath must be an absolute path");
  }
  if (options.allowedRedirectOrigins.length === 0) {
    throw new Error("allowedRedirectOrigins must not be empty");
  }
  const allowedRedirectOrigins = new Set(
    options.allowedRedirectOrigins.map((origin) =>
      absoluteOrigin(origin, "allowedRedirectOrigins"),
    ),
  );
  let defaultRedirect: URL;
  try {
    defaultRedirect = new URL(options.defaultRedirectUrl);
  } catch {
    throw new Error("defaultRedirectUrl must be an absolute URL");
  }
  if (!allowedRedirectOrigins.has(defaultRedirect.origin)) {
    throw new Error("defaultRedirectUrl must use an allowed origin");
  }
  if (options.loginMethods.length === 0) {
    throw new Error("loginMethods must contain at least one method");
  }
  const methodIds = options.loginMethods.map((method) =>
    method.type === "email-otp" ? "email-otp" : `social:${method.providerId}`,
  );
  if (new Set(methodIds).size !== methodIds.length) {
    throw new Error("loginMethods must have unique method identifiers");
  }
  for (const method of options.loginMethods) {
    if (method.type === "social") {
      if (!method.providerId.trim() || !method.label.trim()) {
        throw new Error("social login methods require providerId and label");
      }
    }
  }
  if (options.captcha) {
    if (options.captcha.provider !== "cloudflare-turnstile") {
      throw new Error("captcha provider must be cloudflare-turnstile");
    }
    if (!/^[A-Za-z0-9_-]+$/.test(options.captcha.siteKey)) {
      throw new Error("captcha siteKey must be a Turnstile site key");
    }
  }
  for (const name of options.legacyHostOnlySessionCookieNames ?? []) {
    if (!/^[A-Za-z0-9._-]+$/.test(name)) {
      throw new Error("legacy cookie names contain invalid characters");
    }
  }
  return {
    ...options,
    appName: options.appName.trim(),
    authBasePath,
    allowedRedirectOrigins,
    defaultRedirectUrl: defaultRedirect.toString(),
    logoUrl: brandingUrl(options.logoUrl, "logoUrl"),
    faviconUrl: brandingUrl(options.faviconUrl, "faviconUrl"),
    primaryColor: brandingColor(options.primaryColor, "primaryColor"),
    termsUrl: brandingUrl(options.termsUrl, "termsUrl"),
    privacyUrl: brandingUrl(options.privacyUrl, "privacyUrl"),
  };
}

const STYLES = `
html{--brand-primary:#8c7a6b;color-scheme:light}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:#f4f4f5;color:#171717;font-family:system-ui,sans-serif}
.card{width:100%;max-width:400px;padding:32px;border:1px solid #e4e4e7;border-radius:14px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.04)}.logo{width:38px;height:38px;margin:0 auto 20px;display:grid;place-items:center;border-radius:50%;background:#171717;color:#fff;font-weight:700}.logo.has-image{background:transparent;border-radius:8px}.logo img{width:38px;height:38px;object-fit:contain;display:block}
h1{margin:0 0 24px;text-align:center;font-size:22px;font-weight:650}.sub{margin:-12px 0 24px;text-align:center;color:#71717a;font-size:13px;line-height:1.5}.error{display:none;margin-bottom:16px;padding:10px 12px;border-radius:8px;background:#fef2f2;color:#b42318;font-size:13px}
form{margin:0}.field{margin-bottom:14px}label{display:block;margin-bottom:6px;font-size:12px;color:#52525b}input{width:100%;padding:11px 13px;border:1px solid #d4d4d8;border-radius:8px;background:#fff;color:#171717;font-size:16px}input:focus{outline:2px solid var(--brand-primary);outline-offset:1px;border-color:transparent}
button{width:100%;margin-top:8px;padding:11px;border:1px solid #d4d4d8;border-radius:8px;background:#fafafa;color:#171717;font-size:14px;font-weight:550;cursor:pointer}button:focus-visible{outline:2px solid var(--brand-primary);outline-offset:2px}.primary{border-color:var(--brand-primary);background:var(--brand-primary);color:#fff}.secondary{color:#52525b;background:transparent}.social{display:inline-flex;align-items:center;justify-content:center;gap:10px;background:#fff;color:#1f1f1f;border-color:#dadce0;font-weight:500}.social:hover{background:#f7f8f8}.social svg{width:18px;height:18px;flex:0 0 18px}
.captcha{margin-bottom:6px;min-height:65px}.divider{display:flex;align-items:center;gap:10px;margin:18px 0;color:#a1a1aa;font-size:12px}.divider:before,.divider:after{content:"";flex:1;height:1px;background:#e4e4e7}
.legal{margin:18px 0 0;text-align:center;color:#52525b;font-size:13px;line-height:1.5}.legal a{color:inherit;text-decoration:underline}.legal a:focus-visible{outline:2px solid var(--brand-primary);outline-offset:2px}
button:disabled{opacity:.55;cursor:not-allowed}.client{margin:20px 0;padding:14px;border:1px solid #e4e4e7;border-radius:9px;background:#fafafa}.client-name{font-weight:600;word-break:break-all}.scopes{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}.scope{padding:4px 7px;border:1px solid #e4e4e7;border-radius:6px;color:#52525b;font-size:12px}.actions{display:flex;gap:8px}.actions button{margin:0}
.client-host{margin-top:4px;color:#52525b;font-size:13px;word-break:break-all}.account{margin:0 0 20px;text-align:center;color:#52525b;font-size:13px;line-height:1.6}.account strong{color:#171717;word-break:break-all}.account a,.problem a{color:inherit;text-decoration:underline}.account a:focus-visible,.problem a:focus-visible{outline:2px solid var(--brand-primary);outline-offset:2px}.problem{margin-bottom:16px;padding:12px 14px;border-radius:8px;background:#fffbeb;color:#78350f;font-size:14px;line-height:1.5}.problem p{margin:0}.problem p+p{margin-top:6px}
@media (max-width:420px){body{padding:16px}.card{padding:24px 18px}}@media (max-width:359px){body{padding:10px}.card{padding:20px 0;border:0;box-shadow:none;background:transparent}}
`;

function page(title: string, body: string, options: NormalizedOptions): string {
  const favicon = options.faviconUrl
    ? `<link rel="icon" href="${escapeHtml(options.faviconUrl)}">`
    : "";
  const brandColor = options.primaryColor
    ? `html{--brand-primary:${options.primaryColor}}`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>${favicon}<style>${STYLES}${brandColor}</style></head><body><main class="card">${body}</main></body></html>`;
}

function brandMark(options: NormalizedOptions): string {
  if (options.logoUrl) {
    return `<div class="logo has-image"><img src="${escapeHtml(options.logoUrl)}" alt="${escapeHtml(options.appName)}"></div>`;
  }
  return `<div class="logo">${escapeHtml(options.appName[0] ?? "?")}</div>`;
}

const SOCIAL_ICONS: Record<string, string> = {
  google:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>',
  github:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82A7.7 7.7 0 0 1 8 4.84c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8"/></svg>',
  microsoft:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 23 23" aria-hidden="true"><path fill="#f35325" d="M1 1h10v10H1z"/><path fill="#81bc06" d="M12 1h10v10H12z"/><path fill="#05a6f0" d="M1 12h10v10H1z"/><path fill="#ffba08" d="M12 12h10v10H12z"/></svg>',
};

function socialButton(method: Extract<HostedLoginMethod, { type: "social" }>): string {
  const icon = SOCIAL_ICONS[method.providerId] ?? "";
  return `<button type="button" class="social" data-provider="${escapeHtml(method.providerId)}">${icon}<span>${escapeHtml(method.label)}</span></button>`;
}

function clearLegacyCookies(response: Response, names: readonly string[] | undefined) {
  for (const name of names ?? []) {
    response.cookie(name, "", {
      path: "/",
      maxAge: 0,
      httpOnly: true,
      secure: true,
      sameSite: "lax",
    });
  }
}

/** People agree to the terms but only acknowledge the privacy policy, which is
 * a notice and not a request for consent. */
function legalNotice(options: NormalizedOptions): string {
  const link = (url: string, label: string) =>
    `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  const parts = [
    options.termsUrl && `agree to our ${link(options.termsUrl, "Terms of Service")}`,
    options.privacyUrl &&
      `acknowledge our ${link(options.privacyUrl, "Privacy Policy")}`,
  ].filter(Boolean);
  if (parts.length === 0) return "";
  return `<p class="legal">By continuing, you ${parts.join(" and ")}.</p>`;
}

/** The message for a social sign-in that came back to the page with an `error`.
 * Only the code is used: anyone can write a link with an `error_description`. */
function returnedError(code: unknown, options: NormalizedOptions): string {
  if (typeof code !== "string" || !code) return "";
  const message = options.signInErrorMessage?.(code);
  if (message) return message;
  switch (code) {
    case "access_denied":
      return "Sign-in was cancelled.";
    case "account_not_linked":
      return "This sign-in couldn't be linked to your existing account. Sign in another way.";
    default:
      return "Sign-in failed. Please try again.";
  }
}

function loginMarkup(options: NormalizedOptions, errorCode: unknown): string {
  const error = returnedError(errorCode, options);
  const emailMethod = options.loginMethods.find(
    (method) => method.type === "email-otp",
  );
  const socialMethods = options.loginMethods.filter(
    (method): method is Extract<HostedLoginMethod, { type: "social" }> =>
      method.type === "social",
  );
  const captcha =
    emailMethod && options.captcha
      ? // The email button stays disabled until Turnstile returns a token;
        // the callbacks are defined in loginScript.
        `<div class="captcha"><div class="cf-turnstile" data-sitekey="${escapeHtml(options.captcha.siteKey)}" data-theme="light" data-size="flexible" data-callback="oauthKitCaptchaSolved" data-expired-callback="oauthKitCaptchaCleared" data-error-callback="oauthKitCaptchaCleared" data-timeout-callback="oauthKitCaptchaCleared"></div></div><script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`
      : "";
  const email = emailMethod
    ? `<form id="email-form"><div class="field"><label for="email">Email address</label><input id="email" type="email" required autocomplete="email"></div>${captcha}<button class="primary" type="submit" id="email-submit"${captcha ? " disabled" : ""}>${escapeHtml(emailMethod.label ?? "Continue with email")}</button></form><form id="otp-form" hidden><div class="field"><label for="otp">Verification code</label><input id="otp" inputmode="numeric" required autocomplete="one-time-code"></div><button class="primary" type="submit">Sign in</button><button class="secondary" type="button" id="change-email">Use a different email</button></form>`
    : "";
  const social = socialMethods.map(socialButton).join("");
  const divider = email && social ? '<div class="divider">or</div>' : "";
  return `${brandMark(options)}<h1>Sign in to ${escapeHtml(options.appName)}</h1><div class="error" id="error" role="alert"${error ? ' style="display:block"' : ""}>${escapeHtml(error)}</div>${email}${divider}${social}${legalNotice(options)}`;
}

function loginScript(options: NormalizedOptions, oauth: boolean, redirect?: string) {
  const authBasePath = scriptLiteral(options.authBasePath);
  const redirectTarget = scriptLiteral(redirect ?? "");
  // Better Auth appends `error` (and `error_description`) to errorCallbackURL.
  // The page drops them from the end of its query: an authorization request is
  // signed as a whole, so it can't be resumed with anything added.
  return `<script>(function(){
var authBasePath=${authBasePath};var oauth=${oauth};var captcha=${Boolean(options.captcha)};var pageQuery=location.search.slice(1).replace(/(^|&)error=[^&]*(&error_description=[^&]*)?$/,"");var redirectTarget=${redirectTarget};var errorEl=document.getElementById("error");
function showError(message){errorEl.textContent=message||"Sign-in failed. Please try again.";errorEl.style.display="block"}function clearError(){errorEl.style.display="none"}
async function post(path,body,headers){var response=await fetch(authBasePath+path,{method:"POST",headers:{"content-type":"application/json",accept:"application/json",...headers},body:JSON.stringify(body)});var data={};try{data=await response.json()}catch{}if(!response.ok)throw new Error(typeof data.message==="string"&&data.message?data.message:"Sign-in failed. Please try again.");return data}
function follow(data){var target=data.url||data.redirect_uri||redirectTarget;if(!target)throw new Error("Sign-in failed. Please try again.");location.assign(target)}
var emailForm=document.getElementById("email-form"),otpForm=document.getElementById("otp-form"),email="";
if(emailForm){var emailSubmit=document.getElementById("email-submit");if(captcha){window.oauthKitCaptchaSolved=function(){emailSubmit.disabled=false};window.oauthKitCaptchaCleared=function(){emailSubmit.disabled=true}}emailForm.addEventListener("submit",async function(event){event.preventDefault();clearError();email=document.getElementById("email").value;var headers={};if(captcha){var token=emailForm.querySelector('input[name="cf-turnstile-response"]');if(!token||!token.value){showError("Complete the security check, then try again.");return}headers["x-captcha-response"]=token.value}emailSubmit.disabled=true;try{await post("/email-otp/send-verification-otp",{email:email,type:"sign-in",...(oauth?{oauth_query:pageQuery}:{})},headers);emailForm.hidden=true;otpForm.hidden=false}catch(error){showError(error.message)}finally{if(captcha&&typeof turnstile!=="undefined"){turnstile.reset()}else{emailSubmit.disabled=false}}});otpForm.addEventListener("submit",async function(event){event.preventDefault();clearError();try{var data=await post("/sign-in/email-otp",{email:email,otp:document.getElementById("otp").value,name:email.split("@")[0],...(oauth?{oauth_query:pageQuery}:{})});follow(data)}catch(error){showError(error.message)}});document.getElementById("change-email").addEventListener("click",function(){otpForm.hidden=true;emailForm.hidden=false;clearError()})}
document.querySelectorAll("button.social").forEach(function(button){button.addEventListener("click",async function(){clearError();button.disabled=true;try{var body={provider:button.dataset.provider,errorCallbackURL:location.origin+location.pathname+(pageQuery?"?"+pageQuery:""),...(oauth?{oauth_query:pageQuery}:{callbackURL:redirectTarget})};follow(await post("/sign-in/social",body))}catch(error){showError(error.message);button.disabled=false}})});
})();</script>`;
}

function allowedRedirect(requested: unknown, options: NormalizedOptions): string {
  if (typeof requested !== "string") return options.defaultRedirectUrl;
  try {
    const url = new URL(requested);
    return options.allowedRedirectOrigins.has(url.origin)
      ? url.toString()
      : options.defaultRedirectUrl;
  } catch {
    return options.defaultRedirectUrl;
  }
}

function webHeaders(source: IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(source)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item !== undefined) headers.append(name, item);
    }
  }
  return headers;
}

/** Where the app gets its answer. An app picks its own name, so this shows who
 * is really asking. */
function redirectHost(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    return url.host || url.protocol.replace(/:$/, "");
  } catch {
    return undefined;
  }
}

type ConsentView = {
  account?: { email: string; changeUrl: string };
  clientName?: string;
  problem?: HostedConsentProblem;
};

function consentMarkup(
  options: NormalizedOptions,
  query: Request["query"],
  view: ConsentView,
): string {
  const clientId =
    typeof query.client_id === "string" ? query.client_id : "OAuth client";
  const scope = typeof query.scope === "string" ? query.scope : "";
  const badges = scope
    .split(/\s+/)
    .filter(Boolean)
    .map((item) => `<span class="scope">${escapeHtml(item)}</span>`)
    .join("");
  const account = view.account
    ? `<p class="account">Signed in as <strong>${escapeHtml(view.account.email)}</strong><br><a href="${escapeHtml(view.account.changeUrl)}">Use a different account</a></p>`
    : "";
  const host = view.clientName ? redirectHost(query.redirect_uri) : undefined;
  const client = `<div class="client"><div class="client-name">${escapeHtml(view.clientName ?? clientId)}</div>${host ? `<div class="client-host">Returns to ${escapeHtml(host)}</div>` : ""}${badges ? `<div class="scopes">${badges}</div>` : ""}</div>`;
  const link = view.problem?.link;
  const problem = view.problem
    ? `<div class="problem" role="alert"><p>${escapeHtml(view.problem.message)}</p>${link ? `<p><a href="${escapeHtml(brandingUrl(link.url, "accountProblem link")!)}">${escapeHtml(link.label)}</a></p>` : ""}</div>`
    : "";
  const allow = view.problem
    ? ""
    : '<button class="primary" id="allow" type="button">Allow</button>';
  return `${brandMark(options)}<h1>Authorize ${escapeHtml(options.appName)} access</h1><p class="sub">Review the client and requested scopes.</p>${account}<div class="error" id="error" role="alert"></div>${client}${problem}<div class="actions">${allow}<button id="deny" type="button">${view.problem ? "Cancel" : "Deny"}</button></div>`;
}

function consentScript(options: NormalizedOptions): string {
  return `<script>(function(){var authBasePath=${scriptLiteral(options.authBasePath)},oauthQuery=location.search.slice(1),errorEl=document.getElementById("error"),allow=document.getElementById("allow"),deny=document.getElementById("deny"),buttons=allow?[allow,deny]:[deny];async function decide(accept){buttons.forEach(function(button){button.disabled=true});errorEl.style.display="none";try{var response=await fetch(authBasePath+"/oauth2/consent",{method:"POST",headers:{"content-type":"application/json",accept:"application/json"},body:JSON.stringify({accept:accept,oauth_query:oauthQuery})});var data={};try{data=await response.json()}catch{}var target=data.url||data.redirect_uri;if(!response.ok||!target)throw new Error();location.assign(target)}catch{errorEl.textContent="Could not complete authorization.";errorEl.style.display="block";buttons.forEach(function(button){button.disabled=false})}}if(allow)allow.addEventListener("click",function(){decide(true)});deny.addEventListener("click",function(){decide(false)})})();</script>`;
}

export function createOAuthPagesRouter(
  rawOptions: CreateOAuthPagesRouterOptions,
): Router {
  const options = normalizeOptions(rawOptions);
  const router = Router();

  router.get("/login", (request, response) => {
    frameProtection(response);
    clearLegacyCookies(response, options.legacyHostOnlySessionCookieNames);
    const redirect = allowedRedirect(request.query.redirect, options);
    response
      .type("html")
      .send(
        page(
          `Sign in to ${options.appName}`,
          loginMarkup(options, request.query.error) +
            loginScript(options, false, redirect),
          options,
        ),
      );
  });

  router.get("/oauth/login", (request, response) => {
    frameProtection(response);
    clearLegacyCookies(response, options.legacyHostOnlySessionCookieNames);
    response
      .type("html")
      .send(
        page(
          `Sign in to ${options.appName}`,
          loginMarkup(options, request.query.error) + loginScript(options, true),
          options,
        ),
      );
  });

  router.get("/oauth/consent", async (request, response, next) => {
    try {
      frameProtection(response);
      const view: ConsentView = {};
      if (options.consent) {
        const { auth, accountProblem } = options.consent;
        // The page names an account, so no cache may keep it.
        response.setHeader("Cache-Control", "no-store");
        const headers = webHeaders(request.headers);
        const session = await auth.api.getSession({ headers });
        // The login page takes this page's query as it is: both are signed the
        // same way, and signing in resumes the authorization request.
        const search = new URL(request.originalUrl, "http://localhost").search;
        const loginUrl = `${request.baseUrl}/oauth/login${search}`;
        if (!session) {
          response.redirect(302, loginUrl);
          return;
        }
        const { id, email } = session.user;
        view.account = { email, changeUrl: loginUrl };
        view.problem = await accountProblem?.({ id, email });
        if (typeof request.query.client_id === "string") {
          // An unknown client keeps its ID; the provider refuses it on Allow.
          const client = await auth.api
            .getOAuthClientPublic({
              headers,
              query: { client_id: request.query.client_id },
            })
            .catch(() => undefined);
          view.clientName = client?.client_name?.trim() || undefined;
        }
      }
      response
        .type("html")
        .send(
          page(
            `Authorize ${options.appName} access`,
            consentMarkup(options, request.query, view) + consentScript(options),
            options,
          ),
        );
    } catch (error) {
      next(error);
    }
  });

  return router;
}
