
const session = require('express-session');

const { Op } = require('sequelize');

const SequelizeStore = require(
  'connect-session-sequelize'
)(session.Store);

const sequelize = require('./database');

// ==========================================
// CONFIGURATION
// ==========================================

const IS_PRODUCTION =
  process.env.NODE_ENV === 'production';

const SESSION_COOKIE_NAME = 'margeweb.sid';

const SESSION_IDLE_TIMEOUT =
  24 * 60 * 60 * 1000;

const SESSION_ABSOLUTE_TIMEOUT =
  7 * 24 * 60 * 60 * 1000;

const SESSION_CLEANUP_INTERVAL =
  15 * 60 * 1000;

// ==========================================
// VÉRIFICATION DE LA CLÉ SECRÈTE
// ==========================================

const SESSION_SECRET = process.env.SESSION_SECRET;

if (
  typeof SESSION_SECRET !== 'string' ||
  !/^[a-f0-9]{128}$/i.test(SESSION_SECRET)
) {

  throw new Error(
    'SESSION_SECRET absente ou invalide dans le fichier .env.'
  );

}

// ==========================================
// STOCKAGE SÉCURISÉ DES SESSIONS
// ==========================================

class SecureSequelizeStore extends SequelizeStore {

  // ========================================
  // RÉCUPÉRATION D'UNE SESSION
  // ========================================

  get(sid, callback) {

    const operation = async () => {

      const storedSession =
        await this.sessionModel.findOne({

          where: {
            sid
          },

          useMaster: true

        });

      if (!storedSession) {

        return null;

      }

      const expiresAt = storedSession.expires
        ? new Date(storedSession.expires).getTime()
        : NaN;

      const now = Date.now();

      // Refus immédiat des sessions expirées
      // ou dont la date d'expiration est invalide.

      if (
        !Number.isFinite(expiresAt) ||
        expiresAt <= now
      ) {

        await this.sessionModel.destroy({

          where: {

            sid,

            expires: storedSession.expires

          }

        });

        return null;

      }

      // Lecture sécurisée des données.

      let sessionData;

      try {

        sessionData = JSON.parse(
          storedSession.data
        );

      } catch {

        await this.sessionModel.destroy({

          where: {

            sid,

            expires: storedSession.expires

          }

        });

        return null;

      }

      if (
        !sessionData ||
        typeof sessionData !== 'object' ||
        Array.isArray(sessionData)
      ) {

        await this.sessionModel.destroy({

          where: {

            sid,

            expires: storedSession.expires

          }

        });

        return null;

      }

      return sessionData;

    };

    const promise = operation();

    if (typeof callback === 'function') {

      promise.then(
        result => callback(null, result),
        error => callback(error)
      );

      return;

    }

    return promise;

  }

  // ========================================
  // RENOUVELLEMENT D'UNE SESSION
  // ========================================

  touch(sid, data, callback) {

    const operation = async () => {

      if (this.options.disableTouch) {

        return;

      }

      const now = Date.now();

      const expiresAt = new Date(
        now + SESSION_IDLE_TIMEOUT
      );

      // Une session déjà expirée ne peut
      // jamais être renouvelée par touch().

      await this.sessionModel.update(

        {
          expires: expiresAt
        },

        {

          where: {

            sid,

            expires: {

              [Op.gt]: new Date(now)

            }

          }

        }

      );

    };

    const promise = operation();

    if (typeof callback === 'function') {

      promise.then(
        () => callback(null),
        error => callback(error)
      );

      return;

    }

    return promise;

  }

}

// ==========================================
// STOCKAGE SQLITE DES SESSIONS
// ==========================================

const sessionStore = new SecureSequelizeStore({

  db: sequelize,

  tableName: 'sessions',

  checkExpirationInterval:
    SESSION_CLEANUP_INTERVAL,

  expiration:
    SESSION_IDLE_TIMEOUT

});

// ==========================================
// CONFIGURATION DU COOKIE
// ==========================================

const sessionCookieOptions = {

  httpOnly: true,

  secure: IS_PRODUCTION,

  sameSite: 'lax',

  path: '/',

  maxAge: SESSION_IDLE_TIMEOUT

};

// ==========================================
// MIDDLEWARE EXPRESS
// ==========================================

const sessionMiddleware = session({

  name: SESSION_COOKIE_NAME,

  secret: SESSION_SECRET,

  store: sessionStore,

  resave: false,

  saveUninitialized: false,

  rolling: true,

  unset: 'destroy',

  cookie: sessionCookieOptions

});

// ==========================================
// INITIALISATION DU STOCKAGE
// ==========================================

async function initializeSessionStore() {

  await sessionStore.sync();

  console.log(
    'Stockage SQLite sécurisé des sessions initialisé'
  );

}

// ==========================================
// SUPPRESSION DU COOKIE
// ==========================================

function clearSessionCookie(res) {

  res.clearCookie(SESSION_COOKIE_NAME, {

    httpOnly: true,

    secure: IS_PRODUCTION,

    sameSite: 'lax',

    path: '/'

  });

}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {

  IS_PRODUCTION,

  SESSION_COOKIE_NAME,

  SESSION_IDLE_TIMEOUT,

  SESSION_ABSOLUTE_TIMEOUT,

  sessionStore,

  sessionMiddleware,

  initializeSessionStore,

  clearSessionCookie

};
