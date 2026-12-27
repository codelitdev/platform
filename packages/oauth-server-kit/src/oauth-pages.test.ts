import { describe, expect, it } from "bun:test";
import { oauthProvider } from "@better-auth/oauth-provider";
import { betterAuth } from "better-auth";
import { toNodeHandler } from "better-auth/node";
import { jwt } from "better-auth/plugins";
import express from "express";
import { withHttpServer } from "../test/http";
import { createOAuthProviderOptions } from "./better-auth";
import {
  type CreateOAuthPagesRouterOptions,
  createOAuthPagesRouter,
} from "./oauth-pages";

const options: CreateOAuthPagesRouterOptions = {
  appName: "Test <Product>",
  authBasePath: "/custom/auth/",
  allowedRedirectOrigins: ["https://app.example.com"],
  defaultRedirectUrl: "https://app.example.com/home",
  loginMethods: [
    { type: "email-otp", label: "Email & code" },
    { type: "social", providerId: "github", label: "Continue with GitHub" },
  ],
  legacyHostOnlySessionCookieNames: [
    "__Secure-better-auth.session_token",
    "better-auth.session_data",
  ],
};

function pagesApp(overrides: Partial<CreateOAuthPagesRouterOptions> = {}) {
  const app = express();
  app.use(createOAuthPagesRouter({ ...options, ...overrides }));
  return app;
}

type FakeElement = {
  id: string;
  hidden: boolean;
  disabled: boolean;
  textContent: string;
  style: { display: string };
  value: string;
  addEventListener(type: string, listener: (event: unknown) => Promise<void>): void;
  querySelector(): { value: string } | null;
};

/** Runs the login page script against a fake DOM. Returns the elements, the
 * page's window (for Turnstile's callbacks) and a submit function. */
function loadLoginScript(
  html: string,
  response: Response,
  {
    captchaToken,
    fetchCalls = [],
    url = "https://auth.example.com/login",
  }: { captchaToken?: string; fetchCalls?: RequestInit[]; url?: string } = {},
) {
  const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  if (!script) throw new Error("login_script_missing");
  const listeners = new Map<string, (event: unknown) => Promise<void>>();
  const element = (id: string): FakeElement => ({
    id,
    hidden: false,
    disabled: html.includes(`id="${id}" disabled`),
    textContent: "",
    style: { display: "" },
    value: "person@example.com",
    addEventListener(type: string, listener: (event: unknown) => Promise<void>) {
      listeners.set(`${id}:${type}`, listener);
    },
    querySelector: () => (captchaToken === undefined ? null : { value: captchaToken }),
  });
  const elements = new Map(
    [
      "error",
      "email-form",
      "email",
      "email-submit",
      "otp-form",
      "otp",
      "change-email",
    ].map((id) => [id, element(id)]),
  );
  const document = {
    getElementById: (id: string) => elements.get(id) ?? null,
    querySelectorAll: () => [
      Object.assign(element("social"), { dataset: { provider: "google" } }),
    ],
  };
  const { search, href, origin, pathname } = new URL(url);
  const location = { search, href, origin, pathname, assign() {} };
  const window: Record<string, () => void> = {};
  const turnstile = { reset: () => window.oauthKitCaptchaCleared?.() };
  new Function("document", "location", "fetch", "window", "turnstile", script)(
    document,
    location,
    async (_url: string, init: RequestInit) => {
      fetchCalls.push(init);
      return response;
    },
    window,
    turnstile,
  );
  return {
    elements,
    window,
    submit: async () => {
      await listeners.get("email-form:submit")?.({ preventDefault() {} });
      return elements.get("error")?.textContent ?? "";
    },
    /** Presses the social button and returns what the page posted. */
    pressSocial: async () => {
      await listeners.get("social:click")?.({});
      return JSON.parse(String(fetchCalls.at(-1)?.body)) as Record<string, string>;
    },
  };
}

/** Submits the email form and returns the error banner text. */
async function submitEmail(
  html: string,
  response: Response,
  options: { captchaToken?: string; fetchCalls?: RequestInit[] } = {},
): Promise<string> {
  return await loadLoginScript(html, response, options).submit();
}

describe("createOAuthPagesRouter", () => {
  it("renders configured email and social login using the custom auth path", async () => {
    await withHttpServer(pagesApp(), async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/login?redirect=${encodeURIComponent("https://app.example.com/settings?tab=profile")}`,
        { redirect: "manual" },
      );
      const html = await response.text();
      expect(response.status).toBe(200);
      expect(response.headers.get("content-security-policy")).toBe(
        "frame-ancestors 'none'",
      );
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(html).toContain("Test &lt;Product&gt;");
      expect(html).toContain('<div class="logo">T</div>');
      expect(html).not.toContain("<img ");
      expect(html).not.toContain('rel="icon"');
      expect(html).toContain("Email &amp; code");
      expect(html).toContain("Email address");
      expect(html).toContain("Continue with GitHub");
      expect(html).toContain('data-provider="github"');
      expect(html).toContain('viewBox="0 0 16 16"');
      expect(html).not.toContain("Use one of the configured sign-in methods.");
      expect(html).toContain('var authBasePath="/custom/auth"');
      expect(html).toContain("https://app.example.com/settings?tab=profile");
      expect(html).toContain(
        "function follow(data){var target=data.url||data.redirect_uri||redirectTarget;",
      );
      expect(html).not.toContain(
        "var target=oauth?(data.url||data.redirect_uri):redirectTarget",
      );
      expect(response.headers.getSetCookie()).toHaveLength(2);
      expect(response.headers.getSetCookie().join("\n")).toContain("Max-Age=0");
    });
  });

  it("shows the auth API's error message, or a generic one without it", async () => {
    await withHttpServer(pagesApp(), async (baseUrl) => {
      const html = await (await fetch(`${baseUrl}/login`)).text();
      const refused = await submitEmail(
        html,
        Response.json(
          { code: "DISPOSABLE_EMAIL", message: "Use your work or personal email." },
          { status: 403 },
        ),
      );
      expect(refused).toBe("Use your work or personal email.");
      const broken = await submitEmail(
        html,
        new Response("<html>Bad gateway</html>", { status: 502 }),
      );
      expect(broken).toBe("Sign-in failed. Please try again.");
    });
  });

  it("falls back from a malicious or malformed ordinary-login redirect", async () => {
    for (const redirect of ["https://evil.example/phish", "not-a-url"]) {
      await withHttpServer(pagesApp(), async (baseUrl) => {
        const response = await fetch(
          `${baseUrl}/login?redirect=${encodeURIComponent(redirect)}`,
        );
        const html = await response.text();
        expect(html).toContain("https://app.example.com/home");
        expect(html).not.toContain("evil.example");
      });
    }
  });

  it("renders OAuth login without an ordinary redirect and clears legacy cookies", async () => {
    await withHttpServer(pagesApp(), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/oauth/login?client_id=client_1`);
      const html = await response.text();
      expect(html).toContain("var oauth=true");
      expect(html).toContain("oauth_query:pageQuery");
      expect(response.headers.getSetCookie()).toHaveLength(2);
    });
  });

  it("renders only explicitly configured methods", async () => {
    await withHttpServer(
      pagesApp({ loginMethods: [{ type: "email-otp" }] }),
      async (baseUrl) => {
        const html = await (await fetch(`${baseUrl}/login`)).text();
        expect(html).toContain("Continue with email");
        expect(html).not.toContain("Continue with GitHub");
        expect(html).not.toContain('class="divider"');
      },
    );
    await withHttpServer(
      pagesApp({
        loginMethods: [
          {
            type: "social",
            providerId: "google",
            label: "Google only",
          },
        ],
      }),
      async (baseUrl) => {
        const html = await (await fetch(`${baseUrl}/login`)).text();
        expect(html).toContain("Google only");
        expect(html).toContain('fill="#4285F4"');
        expect(html).toContain('data-provider="google"');
        expect(html).not.toContain('id="email-form"');
        expect(html).not.toContain("Use one of the configured sign-in methods.");
      },
    );
  });

  it("shows a legal notice for the configured links only", async () => {
    const termsUrl = "https://example.com/terms?a=1&b=2";
    const privacyUrl = "/privacy";
    const terms =
      '<a href="https://example.com/terms?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">Terms of Service</a>';
    const privacy =
      '<a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>';
    const cases: [Partial<CreateOAuthPagesRouterOptions>, string | null][] = [
      [
        { termsUrl, privacyUrl },
        `By continuing, you agree to our ${terms} and acknowledge our ${privacy}.`,
      ],
      [{ termsUrl }, `By continuing, you agree to our ${terms}.`],
      [{ privacyUrl }, `By continuing, you acknowledge our ${privacy}.`],
      [{}, null],
    ];
    for (const [overrides, notice] of cases) {
      await withHttpServer(pagesApp(overrides), async (baseUrl) => {
        for (const path of ["/login", "/oauth/login"]) {
          const html = await (await fetch(`${baseUrl}${path}`)).text();
          if (notice) expect(html).toContain(`<p class="legal">${notice}</p>`);
          else expect(html).not.toContain("By continuing");
        }
        const consent = await (await fetch(`${baseUrl}/oauth/consent`)).text();
        expect(consent).not.toContain("By continuing");
      });
    }
  });

  it("rejects unsafe legal links", () => {
    for (const field of ["termsUrl", "privacyUrl"] as const) {
      for (const url of ["", "javascript:alert(1)", "//evil.example", "terms"]) {
        expect(() => pagesApp({ [field]: url })).toThrow(field);
      }
    }
  });

  it("renders the Turnstile widget and sends its token with the code request", async () => {
    await withHttpServer(
      pagesApp({
        captcha: { provider: "cloudflare-turnstile", siteKey: "0x4AAAAAAAtest" },
      }),
      async (baseUrl) => {
        for (const path of ["/login", "/oauth/login"]) {
          const html = await (await fetch(`${baseUrl}${path}`)).text();
          expect(html).toContain('class="cf-turnstile" data-sitekey="0x4AAAAAAAtest"');
          expect(html).toContain(
            "https://challenges.cloudflare.com/turnstile/v0/api.js",
          );
          expect(html).toContain("var captcha=true");
        }
        const html = await (await fetch(`${baseUrl}/login`)).text();
        const fetchCalls: RequestInit[] = [];
        expect(
          await submitEmail(html, Response.json({}), { captchaToken: "", fetchCalls }),
        ).toBe("Complete the security check, then try again.");
        expect(fetchCalls).toHaveLength(0);
        await submitEmail(html, Response.json({}), {
          captchaToken: "token-1",
          fetchCalls,
        });
        expect(fetchCalls).toHaveLength(1);
        expect(fetchCalls[0]?.headers).toHaveProperty("x-captcha-response", "token-1");
      },
    );
  });

  it("keeps the email button disabled until Turnstile returns a token", async () => {
    await withHttpServer(
      pagesApp({
        captcha: { provider: "cloudflare-turnstile", siteKey: "0x4AAAAAAAtest" },
      }),
      async (baseUrl) => {
        const html = await (await fetch(`${baseUrl}/login`)).text();
        expect(html).toContain('id="email-submit" disabled');
        expect(html).toContain('data-callback="oauthKitCaptchaSolved"');
        expect(html).toContain('data-expired-callback="oauthKitCaptchaCleared"');
        const page = loadLoginScript(html, Response.json({}), {
          captchaToken: "token-1",
        });
        const button = page.elements.get("email-submit")!;
        expect(button.disabled).toBe(true);
        page.window.oauthKitCaptchaSolved();
        expect(button.disabled).toBe(false);
        page.window.oauthKitCaptchaCleared();
        expect(button.disabled).toBe(true);
        // A send resets the widget, so the button waits for a new token.
        page.window.oauthKitCaptchaSolved();
        await page.submit();
        expect(button.disabled).toBe(true);
      },
    );
  });

  it("fits phone screens: no zoom on input focus, and room for the widget", async () => {
    await withHttpServer(pagesApp(), async (baseUrl) => {
      const html = await (await fetch(`${baseUrl}/login`)).text();
      // iOS Safari zooms into inputs under 16px when they get focus.
      expect(html).toMatch(/input\{[^}]*font-size:16px/);
      // Turnstile's flexible widget needs 300px; the padding shrinks so it
      // fits on 375px screens, and the card frame goes on narrower ones.
      expect(html).toContain("@media (max-width:420px)");
      expect(html).toContain("@media (max-width:359px)");
    });
  });

  it("omits the captcha when none is configured", async () => {
    await withHttpServer(pagesApp(), async (baseUrl) => {
      const html = await (await fetch(`${baseUrl}/login`)).text();
      expect(html).not.toContain('class="cf-turnstile"');
      expect(html).toContain("var captcha=false");
      expect(html).not.toContain('id="email-submit" disabled');
      const fetchCalls: RequestInit[] = [];
      await submitEmail(html, Response.json({}), { fetchCalls });
      expect(fetchCalls[0]?.headers).not.toHaveProperty("x-captcha-response");
    });
  });

  it("escapes consent client and scope display values and posts both decisions", async () => {
    await withHttpServer(pagesApp(), async (baseUrl) => {
      const query = new URLSearchParams({
        client_id: '<script>alert("x")</script>',
        scope: 'read <img/src=x> "admin"',
      });
      const response = await fetch(`${baseUrl}/oauth/consent?${query}`);
      const html = await response.text();
      expect(html).not.toContain("<script>alert");
      expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
      expect(html).toContain("&lt;img/src=x&gt;");
      expect(html).toContain('authBasePath="/custom/auth"');
      expect(html).toContain("decide(true)");
      expect(html).toContain("decide(false)");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
    });
  });

  it.each([
    [{ appName: " " }, "appName is required"],
    [{ authBasePath: "api/auth" }, "authBasePath must be an absolute path"],
    [{ authBasePath: "//evil.example.com" }, "authBasePath must be an absolute path"],
    [{ authBasePath: "/api/auth?x=1" }, "authBasePath must be an absolute path"],
    [{ authBasePath: "/api/auth path" }, "authBasePath must be an absolute path"],
    [{ allowedRedirectOrigins: [] }, "allowedRedirectOrigins must not be empty"],
    [
      { allowedRedirectOrigins: ["relative"] },
      "allowedRedirectOrigins must be an absolute URL",
    ],
    [
      { allowedRedirectOrigins: ["file:///tmp"] },
      "allowedRedirectOrigins must use http or https",
    ],
    [
      { allowedRedirectOrigins: ["https://app.example.com/path"] },
      "allowedRedirectOrigins must contain origins without paths",
    ],
    [{ defaultRedirectUrl: "relative" }, "defaultRedirectUrl must be an absolute URL"],
    [
      { defaultRedirectUrl: "https://elsewhere.example.com" },
      "defaultRedirectUrl must use an allowed origin",
    ],
    [{ loginMethods: [] }, "loginMethods must contain at least one method"],
    [
      { captcha: { provider: "cloudflare-turnstile", siteKey: 'x" onload="1' } },
      "captcha siteKey must be a Turnstile site key",
    ],
    [
      { captcha: { provider: "recaptcha", siteKey: "key" } as never },
      "captcha provider must be cloudflare-turnstile",
    ],
    [
      { loginMethods: [{ type: "email-otp" }, { type: "email-otp" }] },
      "loginMethods must have unique method identifiers",
    ],
    [
      {
        loginMethods: [{ type: "social", providerId: "", label: "Provider" }],
      },
      "social login methods require providerId and label",
    ],
    [
      { legacyHostOnlySessionCookieNames: ["bad cookie"] },
      "legacy cookie names contain invalid characters",
    ],
    [{ logoUrl: "javascript:alert(1)" }, "logoUrl must use http or https"],
    [{ logoUrl: "data:image/svg+xml,<svg>" }, "logoUrl must use http or https"],
    [{ logoUrl: "relative.svg" }, "logoUrl must be an absolute URL"],
    [
      { faviconUrl: "https://user:pass@cdn.example.com/icon.png" },
      "faviconUrl must not contain credentials",
    ],
    [{ primaryColor: "red" }, "primaryColor must be a hex or oklch() color"],
    [
      { primaryColor: "#8c7a6b;background:url(x)" },
      "primaryColor must be a hex or oklch() color",
    ],
  ])("rejects unsafe hosted-page configuration", (override, message) => {
    expect(() => pagesApp(override as Partial<CreateOAuthPagesRouterOptions>)).toThrow(
      message,
    );
  });

  it("renders optional product branding on login and consent", async () => {
    await withHttpServer(
      pagesApp({
        logoUrl: "https://cdn.example.com/logo.svg",
        faviconUrl: "/icon.svg",
        primaryColor: "oklch(0.47 0.14 150)",
      }),
      async (baseUrl) => {
        const login = await (await fetch(`${baseUrl}/login`)).text();
        expect(login).toContain(
          '<div class="logo has-image"><img src="https://cdn.example.com/logo.svg" alt="Test &lt;Product&gt;"></div>',
        );
        expect(login).not.toContain('<div class="logo">T</div>');
        expect(login).toContain('<link rel="icon" href="/icon.svg">');
        expect(login).toContain("html{--brand-primary:oklch(0.47 0.14 150)}");
        const consent = await (await fetch(`${baseUrl}/oauth/consent`)).text();
        expect(consent).toContain('src="https://cdn.example.com/logo.svg"');
        expect(consent).toContain('rel="icon"');
      },
    );
  });

  it("supports Better Auth mounted at the origin root", async () => {
    await withHttpServer(pagesApp({ authBasePath: "/" }), async (baseUrl) => {
      const html = await (await fetch(`${baseUrl}/login`)).text();
      expect(html).toContain('var authBasePath=""');
      expect(html).toContain('post("/email-otp/send-verification-otp"');
    });
  });

  it("explains a failed social sign-in from its code alone", async () => {
    const app = pagesApp({
      signInErrorMessage: (code) =>
        code === "NOT_INVITED" ? "Ask <an admin> for an invitation." : undefined,
    });
    await withHttpServer(app, async (baseUrl) => {
      for (const path of ["/login", "/oauth/login"]) {
        const banner = async (query: string) => {
          const html = await (await fetch(`${baseUrl}${path}${query}`)).text();
          expect(html).not.toContain("pwned");
          return html.match(/<div class="error"[^>]*?( style="[^"]*")?>(.*?)<\/div>/)!;
        };
        expect((await banner(""))[1]).toBeUndefined();
        expect((await banner(""))[2]).toBe("");
        const cancelled = await banner("?error=access_denied&error_description=pwned");
        expect(cancelled[1]).toBe(' style="display:block"');
        expect(cancelled[2]).toBe("Sign-in was cancelled.");
        expect((await banner("?error=account_not_linked"))[2]).toContain("linked");
        expect((await banner("?error=%3Cb%3Epwned"))[2]).toBe(
          "Sign-in failed. Please try again.",
        );
        expect((await banner("?error=NOT_INVITED"))[2]).toBe(
          "Ask &lt;an admin&gt; for an invitation.",
        );
      }
    });
  });

  it("returns a failed ordinary sign-in to the same page without the old error", async () => {
    await withHttpServer(pagesApp(), async (baseUrl) => {
      const page = `${baseUrl}/login?redirect=https%3A%2F%2Fapp.example.com%2Fa`;
      for (const url of [
        page,
        `${page}&error=x`,
        `${page}&error=x&error_description=y`,
      ]) {
        const html = await (await fetch(url)).text();
        const body = await loadLoginScript(html, Response.json({ url: "/" }), {
          url,
        }).pressSocial();
        expect(body).toEqual({
          provider: "google",
          callbackURL: "https://app.example.com/a",
          errorCallbackURL: page,
        });
      }
      const url = `${baseUrl}/login?error=x`;
      const html = await (await fetch(url)).text();
      const body = await loadLoginScript(html, Response.json({ url: "/" }), {
        url,
      }).pressSocial();
      expect(body.errorCallbackURL).toBe(`${baseUrl}/login`);
    });
  });

  it("resumes the signed authorization request after a cancelled social sign-in", async () => {
    const app = express();
    const handlers: { auth?: ReturnType<typeof toNodeHandler> } = {};
    app.all("/api/auth/*", (request, response) => handlers.auth!(request, response));
    app.use(createOAuthPagesRouter({ ...options, authBasePath: "/api/auth" }));
    await withHttpServer(app, async (baseUrl) => {
      const auth = betterAuth({
        baseURL: baseUrl,
        basePath: "/api/auth",
        secret: "test-secret-that-is-at-least-thirty-two-characters-long",
        socialProviders: { google: { clientId: "id", clientSecret: "secret" } },
        plugins: [
          jwt(),
          oauthProvider(
            createOAuthProviderOptions({
              loginPage: `${baseUrl}/oauth/login`,
              consentPage: `${baseUrl}/oauth/consent`,
              scopes: ["openid"],
              validAudiences: [`${baseUrl}/mcp`],
              allowDynamicClientRegistration: true,
              allowUnauthenticatedDynamicClientRegistration: true,
              clientRegistrationDefaultScopes: ["openid"],
            }),
          ),
        ],
      });
      // Better Auth skips its origin checks under a test runner; keep them on.
      (await auth.$context).skipOriginCheck = false;
      handlers.auth = toNodeHandler(auth);
      const post = (path: string, body: unknown) =>
        fetch(`${baseUrl}/api/auth${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: baseUrl },
          body: JSON.stringify(body),
        });

      const redirectUri = "https://client.example/callback";
      const client = (await (
        await post("/oauth2/register", {
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "none",
        })
      ).json()) as { client_id: string };
      const query = new URLSearchParams({
        client_id: client.client_id,
        response_type: "code",
        redirect_uri: redirectUri,
        scope: "openid",
        state: "a state+with/odd=characters&more",
        code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
        code_challenge_method: "S256",
      });
      const authorization = await fetch(
        `${baseUrl}/api/auth/oauth2/authorize?${query}`,
        {
          headers: { accept: "text/html" },
          redirect: "manual",
        },
      );
      const loginUrl = authorization.headers.get("location")!;
      expect(loginUrl).toStartWith(`${baseUrl}/oauth/login?`);

      // Cancel twice: the second attempt starts from the page with the error.
      let url = loginUrl;
      for (let attempt = 0; attempt < 2; attempt++) {
        const html = await (await fetch(url)).text();
        const body = await loadLoginScript(html, Response.json({ url: "/" }), {
          url,
        }).pressSocial();
        expect(body.oauth_query).toBe(new URL(loginUrl).search.slice(1));
        const started = await post("/sign-in/social", body);
        expect(started.status).toBe(200);
        const google = new URL(((await started.json()) as { url: string }).url);
        const cookie = started.headers
          .getSetCookie()
          .map((item) => item.split(";", 1)[0])
          .join("; ");
        const cancelled = await fetch(
          `${baseUrl}/api/auth/callback/google?error=access_denied&error_description=No&state=${google.searchParams.get("state")}`,
          { headers: { cookie }, redirect: "manual" },
        );
        url = cancelled.headers.get("location")!;
        expect(url).toStartWith(`${loginUrl}&error=access_denied`);
        expect(await (await fetch(url)).text()).toContain("Sign-in was cancelled.");
      }
      // The signature really does cover the whole query.
      const altered = await post("/sign-in/social", {
        provider: "google",
        oauth_query: new URL(url).search.slice(1),
      });
      expect(altered.status).toBe(400);
    });
  });
});
