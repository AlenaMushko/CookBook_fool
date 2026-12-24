export type GoogleReturnCode =
  | "success"
  | "password_removed"
  | "cancelled"
  | "failed"
  | "email_unverified"
  | "identity_mismatch"
  | "rate_limited";

export type GoogleReturnOutcome =
  | { kind: "none" }
  | { kind: "enter"; to: string; noticeKey?: string }
  | { kind: "message"; messageKey: string };

export function parseGoogleReturnCode(
  value: unknown
): GoogleReturnCode | undefined {
  void value;
  throw new Error("NOT_IMPLEMENTED");
}

export function resolveGoogleReturn(input: {
  code?: GoogleReturnCode;
  redirect?: string;
  hasSession: boolean;
  origin?: string;
}): GoogleReturnOutcome {
  void input;
  throw new Error("NOT_IMPLEMENTED");
}

export function dropGoogleReturn(search: {
  google?: GoogleReturnCode;
  redirect?: string;
}): { redirect?: string } {
  void search;
  throw new Error("NOT_IMPLEMENTED");
}

export function buildGoogleStartUrl(input: {
  apiUrl: string;
  deviceId: string;
  redirect?: string;
}): string {
  void input;
  throw new Error("NOT_IMPLEMENTED");
}
