const { rateLimit } = require('express-rate-limit');

// ==========================================
// CONFIGURATION
// ==========================================

const LOGIN_WINDOW_MS = 15 * 60 * 1000;

const API_WINDOW_MS = 60 * 1000;

const MAX_CONCURRENT_LOGINS = 2;

let activeLogins = 0;

// ==========================================
// RÉPONSE STANDARD
// ==========================================

function rateLimitResponse(code, message) {

  return (req, res) => {

    res.set('Cache-Control', 'no-store');

    return res.status(429).json({

      success: false,

      code,

      message

    });

  };

}

// ==========================================
// LIMITATION GLOBALE DES REQUÊTES API
// ==========================================

const apiRateLimiter = rateLimit({

  windowMs: API_WINDOW_MS,

  limit: 600,

  standardHeaders: 'draft-8',

  legacyHeaders: false,

  handler: rateLimitResponse(

    'API_RATE_LIMIT',

    'Trop de requêtes. Veuillez patienter quelques instants.'

  )

});

// ==========================================
// LIMITATION DES CONNEXIONS PAR IP
// ==========================================

const loginRateLimiter = rateLimit({

  windowMs: LOGIN_WINDOW_MS,

  limit: 5,

  standardHeaders: 'draft-8',

  legacyHeaders: false,

  skipSuccessfulRequests: true,

  handler: rateLimitResponse(

    'LOGIN_RATE_LIMIT',

    'Trop de tentatives de connexion. Réessayez dans 15 minutes.'

  )

});

// ==========================================
// LIMITATION GLOBALE DES CONNEXIONS
// ==========================================

const globalLoginRateLimiter = rateLimit({

  windowMs: LOGIN_WINDOW_MS,

  limit: 20,

  standardHeaders: 'draft-8',

  legacyHeaders: false,

  keyGenerator: () => 'margeweb-login',

  handler: rateLimitResponse(

    'GLOBAL_LOGIN_RATE_LIMIT',

    'Trop de demandes de connexion. Veuillez réessayer ultérieurement.'

  )

});

// ==========================================
// PROTECTION DES RESSOURCES SERVEUR
// ==========================================

function limitConcurrentLogins(controller) {

  return async (req, res, next) => {

    if (activeLogins >= MAX_CONCURRENT_LOGINS) {

      res.set('Cache-Control', 'no-store');

      res.set('Retry-After', '5');

      return res.status(429).json({

        success: false,

        code: 'LOGIN_BUSY',

        message:
          'Connexion temporairement indisponible. Réessayez dans quelques secondes.'

      });

    }

    activeLogins += 1;

    try {

      await controller(req, res, next);

    } catch (error) {

      next(error);

    } finally {

      activeLogins -= 1;

    }

  };

}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {

  apiRateLimiter,

  loginRateLimiter,

  globalLoginRateLimiter,

  limitConcurrentLogins

};