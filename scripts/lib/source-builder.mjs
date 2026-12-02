import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { canonicalizeArchive } from "./artifacts.mjs"
import { isNonEmptyString } from "./rules.mjs"

function run(cmd, args, cwd) {
  execFileSync(cmd, args, {
    cwd,
    stdio: "inherit",
    env: {
      ...process.env,
      COREPACK_ENABLE_STRICT: "0",
    },
  })
}

/**
 * Clone `<repository>` at pinned `<sourceRef>`, install dependencies, run
 * `@orahako/cli` pack on `<sourcePath>`, and return the canonicalized ZIP bytes.
 */
export function buildPluginArchiveFromSource({ repository, sourceRef, sourcePath, label }) {
  if (!isNonEmptyString(repository) || !isNonEmptyString(sourceRef)) {
    throw new Error(`${label ?? "source"}: repository and sourceRef are required for source builds`)
  }
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "orahako-src-"))
  const repoDir = path.join(tmpRoot, "repo")
  const outZip = path.join(tmpRoot, "out.zip")

  try {
    const repoUrl = `https://github.com/${repository}.git`
    fs.mkdirSync(repoDir, { recursive: true })
    run("git", ["init"], repoDir)
    run("git", ["remote", "add", "origin", repoUrl], repoDir)
    run("git", ["fetch", "--depth", "1", "origin", sourceRef], repoDir)
    run("git", ["checkout", "--detach", "FETCH_HEAD"], repoDir)

    const targetDir = isNonEmptyString(sourcePath) ? path.join(repoDir, sourcePath) : repoDir
    if (!fs.existsSync(targetDir)) {
      throw new Error(`${label ?? repository}: sourcePath "${sourcePath}" not found in ${repository}@${sourceRef}`)
    }

    // Install workspace/package dependencies using whichever lockfile exists.
    if (fs.existsSync(path.join(repoDir, "pnpm-lock.yaml"))) {
      run("pnpm", ["install", "--frozen-lockfile"], repoDir)
    } else if (fs.existsSync(path.join(targetDir, "pnpm-lock.yaml"))) {
      run("pnpm", ["install", "--frozen-lockfile"], targetDir)
    } else if (fs.existsSync(path.join(repoDir, "package-lock.json"))) {
      run("npm", ["ci"], repoDir)
    } else if (fs.existsSync(path.join(targetDir, "package.json"))) {
      run("pnpm", ["install"], targetDir)
    }

    // Prefer local @orahako/cli if installed in the plugin repo, otherwise invoke latest via pnpm dlx.
    const localCli = path.join(repoDir, "node_modules", ".bin", "orahako")
    const targetCli = path.join(targetDir, "node_modules", ".bin", "orahako")
    if (fs.existsSync(targetCli)) {
      run(targetCli, ["pack", targetDir, outZip], targetDir)
    } else if (fs.existsSync(localCli)) {
      run(localCli, ["pack", targetDir, outZip], repoDir)
    } else {
      run("pnpm", ["dlx", "@orahako/cli", "pack", targetDir, outZip], repoDir)
    }

    const rawBytes = new Uint8Array(fs.readFileSync(outZip))
    return canonicalizeArchive(rawBytes, label ?? `${repository}@${sourceRef}`)
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  }
}

/** Download raw bytes from an HTTPS URL (follows redirects). */
export async function downloadArchiveBytes(url, label = url) {
  const response = await fetch(url, {
    redirect: "follow",
    headers: { "User-Agent": "Orahako-Plugin-Registry/1.0" },
    signal: AbortSignal.timeout(60_000),
  })
  if (!response.ok) {
    throw new Error(`${label}: HTTP ${response.status} downloading ${url}`)
  }
  return new Uint8Array(await response.arrayBuffer())
}
