# Arduino Blocks Lab source checkpoints

These archives preserve earlier local work on the circuit editor, product integration and learner recovery. For the current code and web deployment, use the repository's **main** branch.

| Archive | Starting commit |
| --- | --- |
| `foundation-work.patch.gz` | `0236f4db3ff69627f1eefc3a5515b03fe4aed52f` |
| `integration-work.patch.gz` | `ee3e10ff3141968fea8892ebf8b2ba5cf008ec65` |
| `learner-recovery.patch.gz` | `ee3e10ff3141968fea8892ebf8b2ba5cf008ec65` |

To restore one checkpoint, clone the repository and create a branch at its starting commit. Decompress the desired patch with `gzip -dc`, pipe it into `git apply --check`, then apply it with `git apply`. The manifest records the SHA-256 checksums of the uncompressed patches. These are historical development snapshots. Use the current branch for production and dependency updates.

The source patches preserve project files, including original binary media checked into the circuit editor. Local dependencies, build caches, generated desktop bundles, and machine-specific test output are stored outside this archive. The learner recovery check imports Playwright by package name so it does not depend on a local absolute path.
