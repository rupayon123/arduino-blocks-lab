import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("ships every installed Blockly media file unmodified with its license", async () => {
  const require = createRequire(import.meta.url);
  const upstream = join(dirname(require.resolve("blockly")), "media");
  const local = fileURLToPath(new URL("../public/blockly-media/", import.meta.url));
  const names = await readdir(upstream);
  expect((await readdir(local)).sort()).toEqual([...names, "LICENSE"].sort());
  await Promise.all(names.map(async (name) => {
    expect(await readFile(join(local, name)), name).toEqual(await readFile(join(upstream, name)));
  }));
  const license = new URL("../../desktop/licenses/blockly-12.5.1-LICENSE", import.meta.url);
  expect(await readFile(join(local, "LICENSE"))).toEqual(await readFile(license));
});
