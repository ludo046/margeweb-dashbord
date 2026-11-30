const { randomBytes } = require('node:crypto');

const { User } = require('../models');

const {
  verifyPassword,
  PASSWORD_MAX_LENGTH
} = require('../services/auth.service');

const {
  clearSessionCookie
} = require('../config/session');

// ==========================================
// PROTECTION CONTRE L'ÉNUMÉRATION DES COMPTES
// ==========================================

const DUMMY_HASH = [
  'scrypt',
  'v1',
  randomBytes(32).toString('hex'),
  randomBytes(64).toString('hex')
].join('$');

// ==========================================
// OUTILS DE SESSION
// ==========================================

function regenerateSession(req) {

  return new Promise((resolve, reject) => {

    req.session.regenerate(error => {

      if (error) {
        return reject(error);
      }

      resolve();

    });

  });

}

function saveSession(req) {

  return new Promise((resolve, reject) => {

    req.session.save(error => {

      if (error) {
        return reject(error);
      }

      resolve();

    });

  });

}

function destroySession(req) {

  return new Promise((resolve, reject) => {

    if (!req.session) {
      return resolve();
    }

    req.session.destroy(error => {

      if (error) {
        return reject(error);
      }

      resolve();

    });

  });

}

// ==========================================
// SÉRIALISATION UTILISATEUR
// ==========================================

function serializeUser(user) {

  return {

    id: user.id,

    name: user.name,

    email: user.email,

    role: user.role,

    lastLoginAt: user.lastLoginAt

  };

}

// ==========================================
// CONNEXION
// ==========================================

async function login(req, res, next) {

  try {

    res.set('Cache-Control', 'no-store');

    const {
      email,
      password
    } = req.body || {};

    if (
      typeof email !== 'string' ||
      typeof password !== 'string'
    ) {

      return res.status(400).json({

        success: false,

        message:
          'Adresse e-mail et mot de passe obligatoires.'

      });

    }

    const normalizedEmail =
      email.trim().toLowerCase();

    if (
      !normalizedEmail ||
      normalizedEmail.length > 254 ||
      !password ||
      Array.from(password).length > PASSWORD_MAX_LENGTH ||
      Buffer.byteLength(password, 'utf8') > 512
    ) {

      return res.status(400).json({

        success: false,

        message: 'Identifiants invalides.'

      });

    }

    // Recherche avec accès au hash

    const user = await User.scope(
      'withPassword'
    ).findOne({

      where: {
        email: normalizedEmail
      }

    });

    // Calcul également effectué si le compte
    // n'existe pas, pour limiter les différences
    // de temps de réponse.

    const passwordIsValid = await verifyPassword(

      password,

      user?.passwordHash || DUMMY_HASH

    );

    if (
      !user ||
      !passwordIsValid ||
      !user.isActive ||
      user.role !== 'admin'
    ) {

      return res.status(401).json({

        success: false,

        message:
          'Adresse e-mail ou mot de passe incorrect.'

      });

    }

    // Protection contre la fixation de session

    await regenerateSession(req);

    const now = new Date();

    req.session.userId = user.id;

    req.session.authenticatedAt = now.getTime();

    req.session.csrfToken =
      randomBytes(32).toString('hex');

    try {

      await user.update({

        lastLoginAt: now

      });

      await saveSession(req);

    } catch (error) {

      try {

        await destroySession(req);

      } finally {

        clearSessionCookie(res);

      }

      throw error;

    }

    return res.status(200).json({

      success: true,

      message: 'Connexion réussie.',

      user: serializeUser(user),

      csrfToken: req.session.csrfToken

    });

  } catch (error) {

    next(error);

  }

}

// ==========================================
// DÉCONNEXION
// ==========================================

async function logout(req, res, next) {

  try {

    res.set('Cache-Control', 'no-store');

    await destroySession(req);

    clearSessionCookie(res);

    return res.status(200).json({

      success: true,

      message: 'Déconnexion réussie.'

    });

  } catch (error) {

    next(error);

  }

}

// ==========================================
// UTILISATEUR CONNECTÉ
// ==========================================

async function me(req, res, next) {

  try {

    res.set('Cache-Control', 'no-store');

    if (!req.user || !req.session) {

      return res.status(401).json({

        success: false,

        message: 'Authentification requise.'

      });

    }

    return res.status(200).json({

      success: true,

      user: serializeUser(req.user),

      csrfToken: req.session.csrfToken

    });

  } catch (error) {

    next(error);

  }

}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {

  login,

  logout,

  me

};