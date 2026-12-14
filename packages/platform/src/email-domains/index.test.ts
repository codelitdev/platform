import { describe, expect, it } from "bun:test";
import {
  emailDomain,
  isDisposableDomain,
  isDisposableEmail,
  isFreeEmailDomain,
  isRoleAddress,
} from "./index.js";

describe("emailDomain", () => {
  it("returns the lowercased domain after the last @", () => {
    expect(emailDomain(" Jane@Example.COM ")).toBe("example.com");
    expect(emailDomain('"a@b"@example.com')).toBe("example.com");
    expect(emailDomain("no-at-sign")).toBe("");
  });
});

describe("isDisposableDomain", () => {
  it("matches listed domains and their subdomains, case-insensitively", () => {
    expect(isDisposableDomain("mailinator.com")).toBe(true);
    expect(isDisposableDomain("Mailinator.COM")).toBe(true);
    expect(isDisposableDomain("inbox.mailinator.com")).toBe(true);
    expect(isDisposableDomain("mailinator.com.")).toBe(true);
  });

  it("leaves real providers and unlisted domains alone", () => {
    for (const domain of ["gmail.com", "outlook.com", "acme.example", "com", ""]) {
      expect(isDisposableDomain(domain)).toBe(false);
    }
    // A listed domain's suffix match must not leak to look-alikes.
    expect(isDisposableDomain("acme-mailinator.com")).toBe(false);
  });
});

describe("isDisposableEmail", () => {
  it("checks the address's domain", () => {
    expect(isDisposableEmail("someone@Mailinator.com")).toBe(true);
    expect(isDisposableEmail("someone@gmail.com")).toBe(false);
    expect(isDisposableEmail("not-an-email")).toBe(false);
  });
});

describe("isFreeEmailDomain", () => {
  it("knows the big free providers and none of them is listed as disposable", () => {
    expect(isFreeEmailDomain("Gmail.com")).toBe(true);
    expect(isFreeEmailDomain("acme.example")).toBe(false);
    for (const domain of ["gmail.com", "outlook.com", "yahoo.com", "proton.me"]) {
      expect(isDisposableDomain(domain)).toBe(false);
    }
  });
});

describe("isRoleAddress", () => {
  it("flags shared mailboxes only", () => {
    expect(isRoleAddress("Info@acme.example")).toBe(true);
    expect(isRoleAddress("jane@acme.example")).toBe(false);
  });
});
