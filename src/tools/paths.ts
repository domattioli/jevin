import path from "node:path";

/** Resolve a model-given path against the work folder. */
export function resolvePath(cwd: string, p: string): string {
  return path.resolve(cwd, p);
}

export function isInside(root: string, p: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(p));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}
