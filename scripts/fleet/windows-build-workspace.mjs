import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

const fs = NodeFS;
const path = NodePath;
const exec = NodeUtil.promisify(NodeChildProcess.execFile);

function sourceLinks(source) {
  const links = [];
  for (const entry of fs.readdirSync(source, { recursive: true, withFileTypes: true })) {
    if (!entry.isSymbolicLink()) continue;
    const link = path.join(entry.parentPath, entry.name);
    const pointedPath = path.resolve(entry.parentPath, fs.readlinkSync(link));
    let referent = null;
    try {
      referent = fs.realpathSync(pointedPath);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const relative = path.relative(source, referent ?? pointedPath);
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new Error(`Source link points outside the extracted tree: ${link}`);
    }
    links.push({ link, referent: referent === null ? null : relative });
  }
  return links;
}

function copySourceLinks(source, workspace, links) {
  for (const { link, referent } of links) {
    const destination = path.join(workspace, path.relative(source, link));
    fs.rmSync(destination, { recursive: true, force: true });
    if (referent === null) continue;
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    const target = path.join(workspace, referent);
    if (fs.statSync(target).isDirectory()) {
      // Junctions work in a standard Windows session and stay inside the build workspace.
      fs.symlinkSync(target, destination, "junction");
    } else {
      fs.copyFileSync(target, destination);
    }
  }
}

function retainedDependencyPaths(workspace, source) {
  const retained = [];
  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isSymbolicLink() && entry.name !== "node_modules") {
        // Remove links left by earlier mirrors before copying source contents.
        fs.unlinkSync(target);
        continue;
      }
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (entry.name !== "node_modules") {
        visit(target);
        continue;
      }
      const origin = path.join(source, path.relative(workspace, directory));
      // A snapshot may contain committed fixtures inside a node_modules directory.
      if (fs.existsSync(path.join(origin, "node_modules"))) continue;
      if (fs.existsSync(path.join(origin, "package.json"))) retained.push(target);
      else fs.rmSync(target, { recursive: true, force: true });
    }
  }
  visit(workspace);
  return retained;
}

// pnpm's Windows links are tied to their installation path. Keep one mutable build
// workspace under the updater lock; source snapshots and installed releases stay separate.
export async function stageWindowsBuildWorkspace(root, snapshot) {
  const managedRoot = fs.realpathSync(root);
  const source = fs.realpathSync(snapshot);
  const sourceRoot = path.join(managedRoot, "sources");
  if (
    path.dirname(source).toLowerCase() !== sourceRoot.toLowerCase() ||
    !/^[a-f0-9]{40,64}$/i.test(path.basename(source))
  ) {
    throw new Error("Expected an extracted source tree under the managed sources directory.");
  }
  if (fs.existsSync(path.join(source, "node_modules", ".modules.yaml"))) {
    throw new Error("Restage the source from its archive before preparing the build workspace.");
  }

  const workspace = path.join(managedRoot, "build-workspace");
  fs.mkdirSync(workspace, { recursive: true });
  if (!fs.lstatSync(workspace).isDirectory() || fs.realpathSync(workspace) !== workspace) {
    throw new Error("Refusing to mirror into a linked build workspace.");
  }
  if (fs.existsSync(path.join(workspace, ".desktop-build.lock"))) {
    throw new Error("A desktop build lock still exists in the Windows build workspace.");
  }

  const robocopy = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "robocopy.exe");
  const links = sourceLinks(source);
  const linkPaths = links.map(({ link }) => link);
  const retained = retainedDependencyPaths(workspace, source);
  try {
    await exec(
      robocopy,
      [
        source,
        workspace,
        "/E",
        "/PURGE",
        // Git archives can stamp different same-sized files to the same second.
        "/IS",
        "/IT",
        "/XJ",
        // The scheduled task cannot traverse or recreate the archive's symlinks.
        ...(retained.length || linkPaths.length ? ["/XD", ...retained, ...linkPaths] : []),
        ...(linkPaths.length ? ["/XF", ...linkPaths] : []),
        "/R:2",
        "/W:1",
        "/NFL",
        "/NDL",
        "/NP",
        "/NJH",
      ],
      { windowsHide: true, timeout: 300_000, maxBuffer: 32 * 1024 * 1024 },
    );
  } catch (error) {
    // Robocopy returns 1–7 for successful copies and ordinary comparison results.
    if (!Number.isInteger(error.code) || error.code < 1 || error.code >= 8) {
      const details = error.stdout?.split(/\r?\n/).filter((line) => line.includes("ERROR "));
      throw new Error(details?.at(-1) || error.message, { cause: error });
    }
  }
  copySourceLinks(source, workspace, links);
  return workspace;
}
