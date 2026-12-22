// The security headers every page and answer carries. An app adds sources to a directive, it never
// replaces one: securityHeaders({ 'img-src': ['blob:'] }).

const CSP = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  // Svelte writes style="" attributes; the shared elements use constructable stylesheets, which
  // 'self' already allows.
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:'],
  'font-src': ["'self'"],
  'connect-src': ["'self'"],
  'manifest-src': ["'self'"],
  'worker-src': ["'self'"],
  'frame-ancestors': ["'none'"],
  'base-uri': ["'none'"],
  'form-action': ["'self'"],
};

/** @param {Record<string, string[]>} [csp]  sources to add, by directive */
export function securityHeaders(csp = {}) {
  for (const name of Object.keys(csp)) if (!CSP[name]) throw new Error(`csp: unknown directive ${name}`);
  return {
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'cross-origin-opener-policy': 'same-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
    'content-security-policy': Object.entries(CSP)
      .map(([name, sources]) => [name, ...sources, ...(csp[name] ?? [])].join(' '))
      .join('; '),
  };
}
