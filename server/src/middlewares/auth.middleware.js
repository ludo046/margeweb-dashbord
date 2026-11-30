const { User } = require('../models');

const {
  SESSION_ABSOLUTE_TIMEOUT,
  clearSessionCookie
} = require('../config/session');

// ==========================================
// DESTRUCTION D'UNE SESSION INVALIDE
// ==========================================

async function invalidateSession(req, res) {

  try {

    if (req.session) {

      await new Promise((resolve, reject) => {

        req.session.destroy(error => {

          if (error) {
            return reject(error);
          }

          resolve();

        });

      });

    }

  } finally {

    clearSessionCookie(res);

  }

}

// ==========================================
// RÉPONSE NON AUTHENTIFIÉE
// ==========================================

function unauthorized(res, message) {

  return res.status(401).json({

    success: false,

    message,

    code: 'UNAUTHENTICATED'

  });

}

// ==========================================
// AUTHENTIFICATION OBLIGATOIRE
// ==========================================

async function requireAuth(req, res, next) {

  try {

    res.set('Cache-Control', 'no-store');

    // ======================================
    // VÉRIFICATION DE LA SESSION
    // ======================================

    if (
      !req.session ||
      !Number.isSafeInteger(req.session.userId) ||
      req.session.userId <= 0
    ) {

      await invalidateSession(req, res);

      return unauthorized(
        res,
        'Authentification requise.'
      );

    }

    // ======================================
    // EXPIRATION ABSOLUE
    // ======================================

    const authenticatedAt =
      req.session.authenticatedAt;

    const now = Date.now();

    if (
      !Number.isSafeInteger(authenticatedAt) ||
      authenticatedAt <= 0 ||
      authenticatedAt > now ||
      now - authenticatedAt >= SESSION_ABSOLUTE_TIMEOUT
    ) {

      await invalidateSession(req, res);

      return unauthorized(
        res,
        'Votre session a expiré. Veuillez vous reconnecter.'
      );

    }

    // ======================================
    // VÉRIFICATION DU JETON CSRF
    // ======================================

    if (
      typeof req.session.csrfToken !== 'string' ||
      !/^[a-f0-9]{64}$/.test(req.session.csrfToken)
    ) {

      await invalidateSession(req, res);

      return unauthorized(
        res,
        'Session invalide. Veuillez vous reconnecter.'
      );

    }

    // ======================================
    // VÉRIFICATION DE L'UTILISATEUR
    // ======================================

    const user = await User.findByPk(
      req.session.userId
    );

    if (
      !user ||
      !user.isActive ||
      user.role !== 'admin'
    ) {

      await invalidateSession(req, res);

      return unauthorized(
        res,
        'Votre compte ne permet plus cet accès.'
      );

    }

    // ======================================
    // UTILISATEUR AUTHENTIFIÉ
    // ======================================

    req.user = user;

    next();

  } catch (error) {

    next(error);

  }

}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {

  requireAuth,

  invalidateSession

};