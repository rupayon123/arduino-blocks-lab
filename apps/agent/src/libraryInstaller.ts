export type LibraryInstallRunner<Result> = (
  args: string[],
  options: { timeout: number }
) => Promise<Result>;

export async function installExactLibraries<Result>(
  libraries: readonly string[],
  run: LibraryInstallRunner<Result>
): Promise<{ installed: string[]; results: Result[] }> {
  const installed = [...libraries];
  const results: Result[] = [];
  for (const spec of installed) {
    results.push(await run(["lib", "install", spec], { timeout: 120_000 }));
  }
  return { installed, results };
}
