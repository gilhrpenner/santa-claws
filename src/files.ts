/** Set by lastingFiles in vite.config.ts. Missing in dev, and where Node loads this without Vite. */
declare const PUBLIC_VERSIONS: Record<string, string> | undefined;
const versions = typeof PUBLIC_VERSIONS === "undefined" ? {} : PUBLIC_VERSIONS;

/**
 * A file in public/, at an address that changes with its contents. Browsers keep it (see
 * public/_headers) and still get a new one right after a deploy.
 */
export function publicFile(path: string) {
  const version = versions[path];
  return version ? `${path}?v=${version}` : path;
}
