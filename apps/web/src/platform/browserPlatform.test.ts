import { describe, expect, it, vi } from "vitest";
import { createBrowserPlatform } from "./browserPlatform";

function createEnvironment() {
  const anchor = {
    href: "",
    download: "",
    style: { display: "" },
    click: vi.fn(),
    remove: vi.fn()
  };
  const storageValues = new Map<string, string>();
  const storage = {
    getItem: vi.fn((key: string) => storageValues.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => storageValues.set(key, value)),
    removeItem: vi.fn((key: string) => storageValues.delete(key))
  };
  const body = { append: vi.fn() };
  const documentRef = {
    body,
    visibilityState: "visible",
    createElement: vi.fn(() => anchor),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  };
  const history = { replaceState: vi.fn() };
  const windowRef = {
    localStorage: storage,
    location: { href: "https://example.test/lab/#workspace", hash: "#workspace", reload: vi.fn() },
    history,
    setTimeout: vi.fn((callback: () => void) => {
      callback();
      return 1;
    }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  };
  const clipboard = { writeText: vi.fn(async () => undefined) };
  const navigatorRef = { clipboard };
  const urlRef = {
    createObjectURL: vi.fn((_blob: Blob) => "blob:download"),
    revokeObjectURL: vi.fn()
  };

  const platform = createBrowserPlatform({
    window: windowRef as unknown as Window,
    document: documentRef as unknown as Document,
    navigator: navigatorRef as unknown as Navigator,
    url: urlRef as unknown as typeof URL
  });

  return { anchor, body, clipboard, documentRef, history, platform, storage, urlRef, windowRef };
}

describe("browser platform", () => {
  it("saves string content with its filename and MIME type", async () => {
    const environment = createEnvironment();

    await environment.platform.files.save({
      filename: "Blink.ino",
      contents: "void loop() {}",
      mimeType: "text/x-arduino"
    });

    expect(environment.urlRef.createObjectURL).toHaveBeenCalledTimes(1);
    const blob = environment.urlRef.createObjectURL.mock.calls[0]?.[0] as Blob;
    expect(blob.type).toBe("text/x-arduino");
    expect(await blob.text()).toBe("void loop() {}");
    expect(environment.anchor.download).toBe("Blink.ino");
    expect(environment.anchor.href).toBe("blob:download");
    expect(environment.body.append).toHaveBeenCalledTimes(1);
    expect(environment.anchor.click).toHaveBeenCalledTimes(1);
    expect(environment.anchor.remove).toHaveBeenCalledTimes(1);
    expect(environment.urlRef.revokeObjectURL).toHaveBeenCalledWith("blob:download");
  });

  it("preserves Blob downloads and reads imported text", async () => {
    const environment = createEnvironment();
    const source = new Blob(["project"], { type: "application/json" });

    await environment.platform.files.save({ filename: "project.ablk.json", contents: source, mimeType: "application/json" });

    expect(environment.urlRef.createObjectURL).toHaveBeenCalledWith(source);
    expect(await environment.platform.files.readText(source)).toBe("project");
  });

  it("routes clipboard, navigation, lifecycle, and storage operations", async () => {
    const environment = createEnvironment();

    await environment.platform.clipboard.writeText("share");
    environment.platform.navigation.replace("#test");
    environment.platform.navigation.reload();
    await environment.platform.storage.setItem("project", "saved");

    expect(environment.clipboard.writeText).toHaveBeenCalledWith("share");
    expect(environment.history.replaceState).toHaveBeenCalledWith(null, "", "#test");
    expect(environment.windowRef.location.reload).toHaveBeenCalledTimes(1);
    expect(await environment.platform.storage.getItem("project")).toBe("saved");
    expect(environment.platform.lifecycle.currentState()).toBe("active");
  });
});
