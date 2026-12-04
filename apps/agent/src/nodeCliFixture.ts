import { chmod, writeFile } from "node:fs/promises";

export function shellQuote(value: string): string {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

export async function writeNodeCliFixture(executable: string, source: string): Promise<void> {
  const script = `${executable}.mjs`;
  await writeFile(script, source, { encoding: "utf8", mode: 0o600 });
  // A shebang cannot carry a Node executable path containing spaces.
  const launcher = `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(script)} "$@"\n`;
  await writeFile(executable, launcher, { encoding: "utf8", mode: 0o700 });
  await chmod(executable, 0o700);
}
