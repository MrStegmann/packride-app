import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");

const sourceDir = join(repoRoot, "packages", "shared-types", "src");
const targetDir = join(
  repoRoot,
  "supabase",
  "functions",
  "_shared",
  "shared-types",
);

const checkOnly = process.argv.includes("--check");

function collectSourceFiles(dir, prefix = "") {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name === "__tests__") continue;
    const rel = prefix ? join(prefix, entry.name) : entry.name;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectSourceFiles(full, rel));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      files.push(rel);
    }
  }
  return files.sort();
}

const sourceFiles = collectSourceFiles(sourceDir);

if (checkOnly) {
  const drift = [];
  const existingFiles = existsSync(targetDir)
    ? collectSourceFiles(targetDir)
    : [];

  for (const rel of sourceFiles) {
    const srcContent = readFileSync(join(sourceDir, rel), "utf8");
    const dstPath = join(targetDir, rel);
    if (!existsSync(dstPath)) {
      drift.push(`missing: ${rel}`);
      continue;
    }
    const dstContent = readFileSync(dstPath, "utf8");
    if (srcContent !== dstContent) {
      drift.push(`modified: ${rel}`);
    }
  }

  for (const rel of existingFiles) {
    if (!sourceFiles.includes(rel)) {
      drift.push(`extra: ${rel}`);
    }
  }

  if (drift.length > 0) {
    console.error(
      "Edge shared-types copy is out of sync with packages/shared-types/src:",
    );
    for (const item of drift) {
      console.error(`  - ${item}`);
    }
    console.error("Run `pnpm sync:edge-shared` to update.");
    process.exit(1);
  }

  console.log("Edge shared-types copy is in sync.");
  process.exit(0);
}

rmSync(targetDir, { recursive: true, force: true });
mkdirSync(targetDir, { recursive: true });

for (const rel of sourceFiles) {
  const srcPath = join(sourceDir, rel);
  const dstPath = join(targetDir, rel);
  mkdirSync(dirname(dstPath), { recursive: true });
  writeFileSync(dstPath, readFileSync(srcPath));
}

console.log(
  `Synced ${sourceFiles.length} files from packages/shared-types/src to supabase/functions/_shared/shared-types.`,
);
