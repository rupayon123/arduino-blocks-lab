import { describe, expect, it } from "vitest";
import { isLocalConfirmationPost, isUploadConfirmationPath } from "./confirmationBoundary";

describe("local human confirmation boundary", () => {
  it("recognizes only confirmation routes", () => {
    expect(isUploadConfirmationPath("/confirm/abcdefghijklmnopqrstuvwx")).toBe(true);
    expect(isUploadConfirmationPath("/confirmation/abcdefghijklmnopqrstuvwx")).toBe(false);
    expect(isUploadConfirmationPath("/confirm/abcdefghijklmnopqrstuvwx/extra")).toBe(false);
  });

  it("accepts a same-origin local confirmation form", () => {
    expect(
      isLocalConfirmationPost(
        {
          origin: "http://127.0.0.1:47631",
          host: "127.0.0.1:47631",
          secFetchSite: "same-origin"
        },
        47631
      )
    ).toBe(true);
    expect(
      isLocalConfirmationPost(
        { origin: "http://localhost:47631", host: "localhost:47631", secFetchSite: undefined },
        47631
      )
    ).toBe(true);
  });

  it("rejects the allowlisted app, cross-site forms, rebinding hosts, and missing browser origin", () => {
    for (const headers of [
      { origin: "http://127.0.0.1:5173", host: "127.0.0.1:47631", secFetchSite: "same-site" },
      { origin: "https://rupayon123.github.io", host: "127.0.0.1:47631", secFetchSite: "cross-site" },
      { origin: "http://127.0.0.1:47631", host: "evil.example", secFetchSite: "same-origin" },
      { origin: undefined, host: "127.0.0.1:47631", secFetchSite: undefined }
    ]) {
      expect(isLocalConfirmationPost(headers, 47631)).toBe(false);
    }
  });
});
