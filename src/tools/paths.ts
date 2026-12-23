import fs from "node:fs";
import path from "node:path";

/** Resolve a model-given path against the work folder. */
export function resolvePath(cwd: string, p: string): string {
  return path.resolve(cwd, p);
}

/** Linux gives up after this many symlinks too. */
const MAX_LINKS = 40;

/**
 * The place a path leads to when every symlink is followed. Parts that do not exist yet stay as written,
 * and a dangling symlink counts as its target, because a write there creates the target.
 * Throws when the path cannot be followed (a symlink loop, a folder that may not be opened).
 */
export function realPath(p: string): string {
  const parts = (s: string) => s.split(path.sep).reverse();
  let at = path.parse(path.resolve(p)).root;
  const todo = parts(path.resolve(p).slice(at.length));
  let links = 0;
  while (todo.length) {
    const next = path.join(at, todo.pop()!);
    if (!fs.lstatSync(next, { throwIfNoEntry: false })?.isSymbolicLink()) {
      at = next;
      continue;
    }
    if (++links > MAX_LINKS) throw new Error(`too many symlinks: ${p}`);
    const target = fs.readlinkSync(next);
    const root = path.parse(target).root;
    if (root) at = root;
    todo.push(...parts(target.slice(root.length)));
  }
  return at;
}

/** True when p leads into root, symlinks followed on both sides. A path that cannot be followed is not inside. */
export function isInside(root: string, p: string): boolean {
  let rel: string;
  try {
    rel = path.relative(realPath(root), realPath(p));
  } catch {
    return false;
  }
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}
