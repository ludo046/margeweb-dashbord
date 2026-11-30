const { timingSafeEqual } = require('node:crypto');

// ==========================================
// CONFIGURATION
// ==========================================

const FRONTEND_URL =
  process.env.FRONTEND_URL || 'http://localhost:4200';

const ALLOWED_ORIGIN = new URL(FRONTEND_URL).origin;

const SAFE_METHODS = new Set([
  'GET',
  'HEAD',
  'OPTIONS'
]);

const CSRF_HEADER = 'x-csrf-token';

// ==========================================
// RÉPONSE EN CAS DE REFUS
// ==========================================

function forbidden(res, message, code) {

  res.set('Cache-Control', 'no-store');

  return res.status(403).json({

    success: false,

    message,

    code

  });

}

// ==========================================
// VÉRIFICATION DE L'ORIGINE
// ==========================================

function requireTrustedOrigin(req, res, next) {

  if (SAFE_METHODS.has(req.method)) {

    return next();

  }

  const origin = req.get('origin');

  if (
    !origin ||
    origin !== ALLOWED_ORIGIN
  ) {

    return forbidden(

      res,

      'Origine de la requête non autorisée.',

      'INVALID_ORIGIN'

    );

  }

  const fetchSite = req.get('sec-fetch-site');

  if (fetchSite === 'cross-site') {

    return forbidden(

      res,

      'Requête externe non autorisée.',

      'CROSS_SITE_REQUEST'

    );

  }

  return next();

}

// ==========================================
// VÉRIFICATION DU JETON CSRF
// ==========================================

function requireCsrfToken(req, res, next) {

  if (SAFE_METHODS.has(req.method)) {

    return next();

  }

  const sessionToken = req.session?.csrfToken;

  const requestToken = req.get(CSRF_HEADER);

  if (
    typeof sessionToken !== 'string' ||
    typeof requestToken !== 'string' ||
    !/^[a-f0-9]{64}$/.test(sessionToken) ||
    !/^[a-f0-9]{64}$/.test(requestToken)
  ) {

    return forbidden(

      res,

      'Jeton de sécurité absent ou invalide.',

      'INVALID_CSRF_TOKEN'

    );

  }

  const expected = Buffer.from(
    sessionToken,
    'hex'
  );

  const received = Buffer.from(
    requestToken,
    'hex'
  );

  if (
    expected.length !== received.length ||
    !timingSafeEqual(expected, received)
  ) {

    return forbidden(

      res,

      'Jeton de sécurité invalide.',

      'INVALID_CSRF_TOKEN'

    );

  }

  return next();

}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {

  ALLOWED_ORIGIN,

  CSRF_HEADER,

  requireTrustedOrigin,

  requireCsrfToken

};
