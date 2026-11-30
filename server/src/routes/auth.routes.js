const express = require('express');

const {
  login,
  logout,
  me
} = require('../controllers/auth.controller');

const {
  requireAuth
} = require('../middlewares/auth.middleware');

const {
  requireTrustedOrigin,
  requireCsrfToken
} = require('../middlewares/csrf.middleware');

const {
  loginRateLimiter,
  globalLoginRateLimiter,
  limitConcurrentLogins
} = require('../middlewares/rate-limit.middleware');

const router = express.Router();

// ==========================================
// CONNEXION
// POST /api/auth/login
// ==========================================

router.post(

  '/login',

  requireTrustedOrigin,

  loginRateLimiter,

  globalLoginRateLimiter,

  limitConcurrentLogins(login)

);

// ==========================================
// UTILISATEUR CONNECTÉ
// GET /api/auth/me
// ==========================================

router.get(

  '/me',

  requireAuth,

  me

);

// ==========================================
// DÉCONNEXION
// POST /api/auth/logout
// ==========================================

router.post(

  '/logout',

  requireTrustedOrigin,

  requireAuth,

  requireCsrfToken,

  logout

);

// ==========================================
// EXPORT
// ==========================================

module.exports = router;