/**
 * Full page load. Used after sign-in, sign-up, sign-out and onboarding: the
 * client router may hold prefetched responses from before the session changed
 * (e.g. a redirect to /sign-in), so a soft navigation would replay them.
 */
export function hardNavigate(path: string) {
  window.location.assign(path);
}
