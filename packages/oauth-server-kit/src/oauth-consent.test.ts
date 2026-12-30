import { describe, expect, it } from "bun:test";
import { oauthProvider } from "@better-auth/oauth-provider";
import { betterAuth } from "better-auth";
import { toNodeHandler } from "better-auth/node";
import { jwt } from "better-auth/plugins";
import express, { type NextFunction, type Request, type Response } from "express";
import { withHttpServer } from "../test/http";
import { createOAuthProviderOptions } from "./better-auth";
import { createOAuthPagesRouter, type HostedConsentOptions } from "./oauth-pages";

const session = {
  user: { id: "user-1", email: "owner+<b>@example.com" },
  session: { id: "session-1", expiresAt: new Date(), createdAt: new Date() },
};

function consentOptions(
  overrides: Partial<HostedConsentOptions["auth"]["api"]> = {},
  accountProblem?: HostedConsentOptions["accountProblem"],
): HostedConsentOptions {
  return {
    auth: {
      api: {
        getSession: async () => session,
        getOAuthClientPublic: async () => ({ client_name: "Claude <i>" }),
        ...overrides,
      },
    },
    accountProblem,
  };
}

function consentApp(consent?: HostedConsentOptions, mountPath = "/") {
  const app = express();
  app.use(
    mountPath,
    createOAuthPagesRouter({
      appName: "Example",
      authBasePath: "/api/auth",
      allowedRedirectOrigins: ["https://app.example.com"],
      defaultRedirectUrl: "https://app.example.com/",
      loginMethods: [{ type: "email-otp" }],
      consent,
    }),
  );
  app.use((error: Error, _: Request, response: Response, _next: NextFunction) => {
    response.status(500).send(error.message);
  });
  return app;
}

const query =
  "client_id=client-1&scope=data%3Aread&redirect_uri=https%3A%2F%2Fclaude.ai%2Fcallback&state=a+b&sig=x%2By";

describe("consent page account", () => {
  it("shows only the client ID without the consent option", async () => {
    await withHttpServer(consentApp(), async (baseUrl) => {
      const html = await (await fetch(`${baseUrl}/oauth/consent?${query}`)).text();
      expect(html).toContain('<div class="client-name">client-1</div>');
      expect(html).not.toContain("Signed in as");
      expect(html).not.toContain("Returns to");
      expect(html).toContain('id="allow"');
    });
  });

  it("shows the account, the app's name and where it returns to", async () => {
    const seen: { headers?: Headers; clientId?: string } = {};
    const consent = consentOptions({
      getSession: async ({ headers }) => {
        seen.headers = headers;
        return session;
      },
      getOAuthClientPublic: async (input) => {
        seen.clientId = input.query.client_id;
        return { client_name: "Claude <i>" };
      },
    });
    await withHttpServer(consentApp(consent, "/hosted"), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/hosted/oauth/consent?${query}`, {
        headers: { cookie: "session=1" },
      });
      const html = await response.text();
      expect(html).toContain("<strong>owner+&lt;b&gt;@example.com</strong>");
      expect(html).toContain("Claude &lt;i&gt;");
      expect(html).toContain("Returns to claude.ai");
      // The signed query reaches the login page unchanged.
      expect(html).toContain(
        `href="/hosted/oauth/login?${query.replace(/&/g, "&amp;")}"`,
      );
      expect(html).toContain('id="allow"');
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      expect(seen.headers?.get("cookie")).toBe("session=1");
      expect(seen.clientId).toBe("client-1");
    });
  });

  it.each([
    ["http://127.0.0.1:4100/cb", "Returns to 127.0.0.1:4100"],
    ["cursor://anysphere.cursor/cb", "Returns to anysphere.cursor"],
    ["com.example.app:/cb", "Returns to com.example.app"],
  ])("names the return address of %s", async (redirectUri, expected) => {
    await withHttpServer(consentApp(consentOptions()), async (baseUrl) => {
      const search = new URLSearchParams({ client_id: "c", redirect_uri: redirectUri });
      const html = await (await fetch(`${baseUrl}/oauth/consent?${search}`)).text();
      expect(html).toContain(expected);
    });
  });

  it("falls back to the client ID when the client has no name or is unknown", async () => {
    for (const getOAuthClientPublic of [
      async () => ({ client_name: " " }),
      async () => Promise.reject(new Error("not_found")),
    ]) {
      const consent = consentOptions({ getOAuthClientPublic });
      await withHttpServer(consentApp(consent), async (baseUrl) => {
        const html = await (await fetch(`${baseUrl}/oauth/consent?${query}`)).text();
        expect(html).toContain('<div class="client-name">client-1</div>');
      });
    }
  });

  it("replaces Allow with the account's problem", async () => {
    const accounts: unknown[] = [];
    const consent = consentOptions({}, async (account) => {
      accounts.push(account);
      return {
        message: "No <workspace> yet.",
        link: { label: "Create one", url: "https://app.example.com/new?a=1&b=2" },
      };
    });
    await withHttpServer(consentApp(consent), async (baseUrl) => {
      const html = await (await fetch(`${baseUrl}/oauth/consent?${query}`)).text();
      expect(html).toContain("No &lt;workspace&gt; yet.");
      expect(html).toContain('href="https://app.example.com/new?a=1&amp;b=2"');
      expect(html).not.toContain('id="allow"');
      expect(html).toContain('id="deny" type="button">Cancel</button>');
      expect(html).toContain("Use a different account");
      expect(accounts).toEqual([{ id: "user-1", email: session.user.email }]);
    });
  });

  it("sends a signed-out person to sign in with the same request", async () => {
    const consent = consentOptions({ getSession: async () => null });
    await withHttpServer(consentApp(consent), async (baseUrl) => {
      const response = await fetch(`${baseUrl}/oauth/consent?${query}`, {
        redirect: "manual",
      });
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe(`/oauth/login?${query}`);
    });
  });

  it("reports a failed lookup or an unsafe link instead of offering Allow", async () => {
    for (const accountProblem of [
      async () => Promise.reject(new Error("database_down")),
      async () => ({ message: "x", link: { label: "x", url: "javascript:alert(1)" } }),
    ]) {
      const consent = consentOptions({}, accountProblem);
      await withHttpServer(consentApp(consent), async (baseUrl) => {
        const response = await fetch(`${baseUrl}/oauth/consent?${query}`);
        expect(response.status).toBe(500);
        expect(await response.text()).not.toContain('id="allow"');
      });
    }
  });

  it("switches accounts and finishes the same authorization request", async () => {
    const app = express();
    const handlers: {
      auth?: ReturnType<typeof toNodeHandler>;
      pages?: ReturnType<typeof createOAuthPagesRouter>;
    } = {};
    app.all("/api/auth/*", (request, response) => handlers.auth!(request, response));
    app.use((request, response, next) => handlers.pages!(request, response, next));
    await withHttpServer(app, async (baseUrl) => {
      const auth = betterAuth({
        baseURL: baseUrl,
        basePath: "/api/auth",
        secret: "test-secret-that-is-at-least-thirty-two-characters-long",
        emailAndPassword: { enabled: true },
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
      handlers.auth = toNodeHandler(auth);
      handlers.pages = createOAuthPagesRouter({
        appName: "Example",
        authBasePath: "/api/auth",
        allowedRedirectOrigins: ["https://app.example.com"],
        defaultRedirectUrl: "https://app.example.com/",
        loginMethods: [{ type: "email-otp" }],
        consent: {
          auth,
          accountProblem: async ({ email }) =>
            email === "learner@example.com" ? { message: "No workspace." } : undefined,
        },
      });
      const post = (path: string, body: unknown, cookie = "") =>
        fetch(`${baseUrl}/api/auth${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: baseUrl, cookie },
          body: JSON.stringify(body),
        });
      const cookieOf = (response: globalThis.Response) =>
        response.headers
          .getSetCookie()
          .map((item) => item.split(";", 1)[0])
          .join("; ");
      const password = "a-long-enough-password";
      const signUp = (email: string) =>
        post("/sign-up/email", { email, password, name: email });
      await signUp("owner@example.com");
      const learner = cookieOf(await signUp("learner@example.com"));

      const redirectUri = "https://client.example/callback";
      const client = (await (
        await post("/oauth2/register", {
          client_name: "Claude",
          redirect_uris: [redirectUri],
          token_endpoint_auth_method: "none",
        })
      ).json()) as { client_id: string };
      const request = new URLSearchParams({
        client_id: client.client_id,
        response_type: "code",
        redirect_uri: redirectUri,
        scope: "openid",
        state: "a state+with/odd=characters&more",
        code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
        code_challenge_method: "S256",
      });
      const authorization = await fetch(
        `${baseUrl}/api/auth/oauth2/authorize?${request}`,
        { headers: { accept: "text/html", cookie: learner }, redirect: "manual" },
      );
      const first = await (
        await fetch(authorization.headers.get("location")!, {
          headers: { cookie: learner },
        })
      ).text();
      expect(first).toContain("learner@example.com");
      expect(first).toContain('<div class="client-name">Claude</div>');
      expect(first).toContain("No workspace.");
      expect(first).not.toContain('id="allow"');

      const change = first
        .match(/<a href="([^"]+)">Use a different account/)![1]!
        .replace(/&amp;/g, "&");
      const loginUrl = new URL(change, baseUrl);
      expect((await fetch(loginUrl)).status).toBe(200);
      const signedIn = await post(
        "/sign-in/email",
        {
          email: "owner@example.com",
          password,
          oauth_query: loginUrl.search.slice(1),
        },
        learner,
      );
      const owner = cookieOf(signedIn);
      const consentUrl = ((await signedIn.json()) as { url: string }).url;
      expect(consentUrl).toStartWith(`${baseUrl}/oauth/consent?`);
      const second = await (
        await fetch(consentUrl, { headers: { cookie: owner } })
      ).text();
      expect(second).toContain("owner@example.com");
      expect(second).toContain('id="allow"');

      const allowed = await post(
        "/oauth2/consent",
        { accept: true, oauth_query: new URL(consentUrl).search.slice(1) },
        owner,
      );
      const callback = new URL(((await allowed.json()) as { url: string }).url);
      expect(callback.origin).toBe("https://client.example");
      expect(callback.searchParams.get("code")).toBeTruthy();
      expect(callback.searchParams.get("state")).toBe(request.get("state"));
    });
  });
});
