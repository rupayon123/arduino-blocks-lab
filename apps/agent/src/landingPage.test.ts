import { describe, expect, it } from "vitest";
import { renderAgentLandingPage, renderUploadConfirmationPage, type AgentLandingStatus } from "./landingPage";

function status(overrides: Partial<AgentLandingStatus> = {}): AgentLandingStatus {
  return {
    port: 47631,
    cli: "arduino-cli",
    cliAvailable: true,
    cliDetail: "Version: 1.2.3",
    boardCount: 3,
    webAppUrl: "https://rupayon123.github.io/arduino-blocks-lab/",
    docsUrl: "https://github.com/rupayon123/arduino-blocks-lab/blob/main/docs/agent-setup.md",
    ...overrides
  };
}

describe("renderAgentLandingPage", () => {
  it("renders a friendly running status with app and health links", () => {
    const html = renderAgentLandingPage(status());

    expect(html).toContain("Agent is running");
    expect(html).toContain("Open Web App");
    expect(html).toContain("Health JSON");
    expect(html).toContain("Port 47631");
    expect(html).toContain("Ready");
  });

  it("shows Arduino CLI setup state when CLI is unavailable", () => {
    const html = renderAgentLandingPage(
      status({
        cliAvailable: false,
        cliDetail: "spawn arduino-cli ENOENT"
      })
    );

    expect(html).toContain("Needs setup");
    expect(html).toContain("spawn arduino-cli ENOENT");
  });

  it("escapes dynamic strings", () => {
    const html = renderAgentLandingPage(
      status({
        cli: "<script>alert(1)</script>",
        cliDetail: "bad <b>detail</b>",
        webAppUrl: "https://example.com/?x=<tag>",
        docsUrl: "https://example.com/docs?x=<tag>"
      })
    );

    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("bad <b>detail</b>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("bad &lt;b&gt;detail&lt;/b&gt;");
    expect(html).toContain("https://example.com/?x=&lt;tag&gt;");
  });

  it("shows pending local upload confirmations without exposing unescaped board data", () => {
    const html = renderAgentLandingPage(
      status({
        pendingConfirmations: [
          {
            id: "safe-id",
            state: "pending",
            sketchName: "<Blink>",
            board: "arduino:avr:uno",
            port: "<script>bad()</script>",
            expiresAt: Date.now() + 60_000
          }
        ]
      })
    );
    expect(html).toContain("Upload confirmation");
    expect(html).toContain("/confirm/safe-id");
    expect(html).toContain("&lt;Blink&gt;");
    expect(html).not.toContain("<script>bad()</script>");
  });
});

describe("renderUploadConfirmationPage", () => {
  it("requires an explicit one-upload decision and escapes action details", () => {
    const html = renderUploadConfirmationPage({
      id: "confirmation-id",
      state: "pending",
      sketchName: "Blink <unsafe>",
      board: "arduino:avr:uno",
      port: "/dev/cu.usbmodem101",
      reviewToken: "r".repeat(43),
      expiresAt: Date.now() + 60_000
    });
    expect(html).toContain("Approve one upload");
    expect(html).toContain('name="decision" value="deny"');
    expect(html).toContain(`name="reviewToken" value="${"r".repeat(43)}"`);
    expect(html).toContain("Blink &lt;unsafe&gt;");
    expect(html).not.toContain("Blink <unsafe>");
  });

  it("shows the exact firmware SHA bound to an artifact-upload approval", () => {
    const artifactHash = "a".repeat(64);
    const html = renderUploadConfirmationPage({
      id: "confirmation-id",
      state: "pending",
      sketchName: "compile-uno-blink-1",
      board: "arduino:avr:uno",
      port: "/dev/cu.usbmodem101",
      artifactHash,
      reviewToken: "r".repeat(43),
      expiresAt: Date.now() + 60_000
    });

    expect(html).toContain("Firmware SHA-256");
    expect(html).toContain(artifactHash);
    expect(html).toContain("exact firmware artifact");
  });
});
