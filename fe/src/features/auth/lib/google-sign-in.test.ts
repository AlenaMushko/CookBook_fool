/// <reference types="node" />
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  buildGoogleStartUrl,
  dropGoogleReturn,
  parseGoogleReturnCode,
  resolveGoogleReturn,
  type GoogleReturnCode,
} from "./google-sign-in";

const origin = "https://cookbook.example";

const knownCodes: GoogleReturnCode[] = [
  "success",
  "password_removed",
  "cancelled",
  "failed",
  "email_unverified",
  "identity_mismatch",
  "rate_limited",
];

const successCodes: GoogleReturnCode[] = ["success", "password_removed"];

const messageKeys = [
  "auth.google.cancelled",
  "auth.google.failed",
  "auth.google.emailUnverified",
  "auth.google.identityMismatch",
  "auth.google.passwordRemoved",
  "error.rateLimited",
];

function readText(language: "en" | "uk", key: string): unknown {
  const file = new URL(
    `../../../../public/locales/${language}/translation.json`,
    import.meta.url
  );
  let node: unknown = JSON.parse(readFileSync(file, "utf8"));

  for (const part of key.split(".")) {
    node = (node as Record<string, unknown> | undefined)?.[part];
  }

  return node;
}

function enterTo(to: string) {
  return { kind: "enter", to };
}

describe("parseGoogleReturnCode", () => {
  it.each(knownCodes)("AC-9 AC-20 keeps the known code %s", (code) => {
    expect(parseGoogleReturnCode(code)).toBe(code);
  });

  it.each(["unknown", "SUCCESS", "access_denied"])(
    "AC-9 turns the unknown code %s into the general failure",
    (value) => {
      expect(parseGoogleReturnCode(value)).toBe("failed");
    }
  );

  it.each([undefined, null, "", 1, true, ["failed"], {}])(
    "AC-9 ignores the value %j, which is not a non-empty string",
    (value) => {
      expect(parseGoogleReturnCode(value)).toBeUndefined();
    }
  );
});

describe("resolveGoogleReturn", () => {
  it("asks for agreement before linking, without entering the app", () => {
    expect(
      resolveGoogleReturn({ code: "confirm_link", hasSession: false, origin })
    ).toEqual({ kind: "confirm_link" });
  });

  it("AC-7 does nothing without a return code", () => {
    expect(
      resolveGoogleReturn({ redirect: "/menus", hasSession: false, origin })
    ).toEqual({ kind: "none" });
    expect(resolveGoogleReturn({ hasSession: true, origin })).toEqual({
      kind: "none",
    });
  });

  it("AC-7 opens the same-origin redirect path with its query", () => {
    expect(
      resolveGoogleReturn({
        code: "success",
        redirect: "/menus?page=2",
        hasSession: true,
        origin,
      })
    ).toEqual(enterTo("/menus?page=2"));
  });

  it("AC-7 opens /recipes when there is no redirect", () => {
    expect(
      resolveGoogleReturn({ code: "success", hasSession: true, origin })
    ).toEqual(enterTo("/recipes"));
  });

  it.each([
    "https://evil.example/menus",
    "//evil.example/menus",
    "/\\evil.example",
    "javascript:alert(1)",
    "",
  ])("AC-7 opens /recipes instead of the redirect %j", (redirect) => {
    expect(
      resolveGoogleReturn({
        code: "success",
        redirect,
        hasSession: true,
        origin,
      })
    ).toEqual(enterTo("/recipes"));
  });

  it("AC-16 enters the app and tells that the password was removed", () => {
    expect(
      resolveGoogleReturn({
        code: "password_removed",
        redirect: "/menus",
        hasSession: true,
        origin,
      })
    ).toEqual({
      kind: "enter",
      to: "/menus",
      noticeKey: "auth.google.passwordRemoved",
    });
  });

  it("AC-16 opens /recipes after password removal with another origin", () => {
    expect(
      resolveGoogleReturn({
        code: "password_removed",
        redirect: "https://evil.example/menus",
        hasSession: true,
        origin,
      })
    ).toEqual({
      kind: "enter",
      to: "/recipes",
      noticeKey: "auth.google.passwordRemoved",
    });
  });

  it.each(successCodes)(
    "AC-9 shows the failure message for %s without a session",
    (code) => {
      expect(
        resolveGoogleReturn({
          code,
          redirect: "/menus",
          hasSession: false,
          origin,
        })
      ).toEqual({ kind: "message", messageKey: "auth.google.failed" });
    }
  );

  it.each([false, true])(
    "AC-8 shows the cancellation message (session: %s)",
    (hasSession) => {
      expect(
        resolveGoogleReturn({
          code: "cancelled",
          redirect: "/menus",
          hasSession,
          origin,
        })
      ).toEqual({ kind: "message", messageKey: "auth.google.cancelled" });
    }
  );

  it.each([false, true])(
    "AC-9 shows the general failure message (session: %s)",
    (hasSession) => {
      expect(
        resolveGoogleReturn({ code: "failed", hasSession, origin })
      ).toEqual({ kind: "message", messageKey: "auth.google.failed" });
    }
  );

  it.each([
    ["email_unverified", "auth.google.emailUnverified"],
    ["identity_mismatch", "auth.google.identityMismatch"],
    ["rate_limited", "error.rateLimited"],
  ] as const)("AC-20 names the reason of %s", (code, messageKey) => {
    expect(resolveGoogleReturn({ code, hasSession: false, origin })).toEqual({
      kind: "message",
      messageKey,
    });
  });
});

describe("dropGoogleReturn", () => {
  it("AC-14 removes the return code and keeps the redirect", () => {
    const search = dropGoogleReturn({
      google: "cancelled",
      redirect: "/menus",
    });

    expect(search).toEqual({ redirect: "/menus" });
    expect(search).not.toHaveProperty("google");
  });

  it("AC-14 leaves no return code when there is no redirect", () => {
    const search = dropGoogleReturn({ google: "failed" });

    expect(search).toEqual({});
    expect(search).not.toHaveProperty("google");
  });

  it("AC-14 shows no message again for the cleaned address", () => {
    const search: { google?: unknown; redirect?: string } = dropGoogleReturn({
      google: "failed",
      redirect: "/menus",
    });

    expect(
      resolveGoogleReturn({
        code: parseGoogleReturnCode(search.google),
        redirect: search.redirect,
        hasSession: false,
        origin,
      })
    ).toEqual({ kind: "none" });
  });
});

describe("buildGoogleStartUrl", () => {
  it("marks the start address after the person agreed to link", () => {
    expect(
      buildGoogleStartUrl({
        apiUrl: "/api",
        deviceId: "device-1",
        linkConfirmed: true,
      })
    ).toBe("/api/v1/auth/google/start?deviceId=device-1&linkConfirmed=1");
  });

  it("AC-7 sends the device and the redirect to the start address", () => {
    const url = new URL(
      buildGoogleStartUrl({
        apiUrl: "https://api.cookbook.example",
        deviceId: "device 1&x=2",
        redirect: "/menus?page=2&q=soup",
      })
    );

    expect(url.origin).toBe("https://api.cookbook.example");
    expect(url.pathname).toBe("/v1/auth/google/start");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      deviceId: "device 1&x=2",
      redirect: "/menus?page=2&q=soup",
    });
  });

  it("AC-7 adds no redirect to the start address when there is none", () => {
    const result = buildGoogleStartUrl({
      apiUrl: "/api",
      deviceId: "device-1",
    });

    expect(result).toBe("/api/v1/auth/google/start?deviceId=device-1");
  });
});

describe.each(["en", "uk"] as const)("%s texts", (language) => {
  it("AC-8 AC-9 AC-16 AC-20 has a text for every message key", () => {
    const missing = messageKeys.filter((key) => {
      const text = readText(language, key);
      return typeof text !== "string" || !text.trim();
    });

    expect(missing).toEqual([]);
  });
});

describe("Google button texts", () => {
  it.each([
    ["en", "Log in with Google", "or"],
    ["uk", "Увійти через Google", "або"],
  ] as const)(
    "AC-1 %s has the button text and the separator",
    (language, button, separator) => {
      expect(readText(language, "auth.google.continue")).toBe(button);
      expect(readText(language, "auth.google.or")).toBe(separator);
    }
  );
});
