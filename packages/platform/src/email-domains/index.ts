import { DISPOSABLE_DOMAINS } from "./disposable-domains.generated.js";

/** Free mailbox providers. People really sign up with these, so products
 * usually flag them rather than block them. */
const FREE_PROVIDERS: ReadonlySet<string> = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "hotmail.com",
  "hotmail.co.uk",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.co.uk",
  "yahoo.co.in",
  "ymail.com",
  "aol.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "gmx.com",
  "gmx.net",
  "gmx.de",
  "web.de",
  "mail.com",
  "zoho.com",
  "zohomail.com",
  "yandex.com",
  "yandex.ru",
  "mail.ru",
  "qq.com",
  "163.com",
  "126.com",
  "rediffmail.com",
  "fastmail.com",
  "tutanota.com",
  "hey.com",
]);

/** Shared mailboxes that rarely belong to one person who opted in. */
const ROLE_LOCAL_PARTS: ReadonlySet<string> = new Set([
  "abuse",
  "admin",
  "billing",
  "careers",
  "contact",
  "help",
  "hello",
  "hr",
  "info",
  "jobs",
  "marketing",
  "newsletter",
  "no-reply",
  "noreply",
  "office",
  "postmaster",
  "root",
  "sales",
  "security",
  "support",
  "team",
  "webmaster",
]);

let disposable: ReadonlySet<string> | null = null;

/** The disposable-email-domains blocklist (CC0), vendored in
 * `disposable-domains.generated.ts` and refreshed weekly. Built on first use. */
function disposableDomains(): ReadonlySet<string> {
  disposable ??= new Set(DISPOSABLE_DOMAINS);
  return disposable;
}

/** The lowercased part after the last `@`, or `""` when there is none. */
export function emailDomain(email: string): string {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  return at === -1 ? "" : trimmed.slice(at + 1);
}

/** Disposable/temporary mail domains, including their subdomains. */
export function isDisposableDomain(domain: string): boolean {
  const parts = domain.trim().toLowerCase().replace(/\.$/, "").split(".");
  for (let i = 0; i < parts.length - 1; i++) {
    if (disposableDomains().has(parts.slice(i).join("."))) return true;
  }
  return false;
}

/** Whether an email address is on a disposable/temporary mail domain. */
export function isDisposableEmail(email: string): boolean {
  return isDisposableDomain(emailDomain(email));
}

/** Free mailbox providers such as Gmail and Outlook. */
export function isFreeEmailDomain(domain: string): boolean {
  return FREE_PROVIDERS.has(domain.trim().toLowerCase());
}

/** Shared mailboxes such as `info@` or `support@`. */
export function isRoleAddress(email: string): boolean {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  return ROLE_LOCAL_PARTS.has(at === -1 ? trimmed : trimmed.slice(0, at));
}
