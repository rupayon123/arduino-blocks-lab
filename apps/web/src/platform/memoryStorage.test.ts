import { describe, expect, it } from "vitest";
import { MemoryStorageGateway } from "./memoryStorage";

describe("MemoryStorageGateway", () => {
  it("provides the asynchronous storage contract used by web and native shells", async () => {
    const storage = new MemoryStorageGateway({ project: "saved" });

    expect(await storage.getItem("project")).toBe("saved");
    expect(await storage.getItem("missing")).toBeNull();

    await storage.setItem("project", "updated");
    expect(await storage.getItem("project")).toBe("updated");

    await storage.removeItem("project");
    expect(await storage.getItem("project")).toBeNull();
  });
});
