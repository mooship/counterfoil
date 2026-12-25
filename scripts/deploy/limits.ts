/**
 * The longest that each part of a deployment may take, in minutes. A test adds them up,
 * because GitHub must never end the job between going live and going back.
 */
export const limits = {
  /** Before the script starts. GitHub's own steps are not stopped by this. */
  install: 5,
  build: 5,
  liveInstall: 5,
  liveTests: 15,
  /** After this, nothing in production is changed any more. */
  beforeChanging: 35,
  migrate: 5,
  upload: 5,
  site: 5,
  /** A new address needs a certificate first. */
  newSite: 15,
  rollBack: 3,
  /** Everything else that Cloudflare is asked from the first change on, if it is slow each time. */
  cloudflare: 12,
} as const;
