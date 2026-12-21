/**
 * Security headers for every response (README section 12.1). Used by the
 * Vercel build output and by the local server, so tests see the same policy.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "media-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  // Trusted Types: the DOM refuses HTML or script URLs built from strings, which shuts
  // the door on DOM-based cross-site scripting. The one policy only allows the service worker.
  "require-trusted-types-for 'script'",
  "trusted-types hp-sw",
  "upgrade-insecure-requests",
].join("; ");

export const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": CONTENT_SECURITY_POLICY,
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy":
    "accelerometer=(), autoplay=(self), browsing-topics=(), camera=(), display-capture=(), encrypted-media=(), fullscreen=(self), geolocation=(), gyroscope=(), hid=(), identity-credentials-get=(), idle-detection=(), magnetometer=(), microphone=(), midi=(), payment=(), picture-in-picture=(), publickey-credentials-get=(), screen-wake-lock=(), serial=(), usb=(), web-share=(self), xr-spatial-tracking=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Origin-Agent-Cluster": "?1",
  "X-Permitted-Cross-Domain-Policies": "none",
  "X-DNS-Prefetch-Control": "off",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Frame-Options": "DENY",
};

/** Long-lived caching for hashed build assets; short for everything else static. */
export const ASSET_CACHE = "public, max-age=31536000, immutable";
export const PAGE_CACHE = "public, max-age=0, must-revalidate";
/**
 * Paths that get PAGE_CACHE, as a Vercel route pattern. When several Vercel routes
 * set the same header the last one wins, so this must not match the paths that have
 * their own rule (assets and the service worker), or it would undo their caching.
 */
export const PAGE_CACHE_PATHS = "^/(?!api/|assets/|sw\\.js$)(.*)$";
