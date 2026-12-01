const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

// ==========================================
// BASE DE DONNÉES
// ==========================================

const { sequelize } = require('./models');

const runMigrations = require('./migrations');

// ==========================================
// CONFIGURATION DES SESSIONS
// ==========================================

const {

  IS_PRODUCTION,

  sessionStore,

  sessionMiddleware,

  initializeSessionStore

} = require('./config/session');

// ==========================================
// MIDDLEWARES DE SÉCURITÉ
// ==========================================

const {

  requireAuth

} = require('./middlewares/auth.middleware');

const {

  ALLOWED_ORIGIN,

  requireTrustedOrigin,

  requireCsrfToken

} = require('./middlewares/csrf.middleware');

const {

  apiRateLimiter

} = require('./middlewares/rate-limit.middleware');

const errorMiddleware = require(
  './middlewares/error.middleware'
);

// ==========================================
// ROUTES
// ==========================================

const authRoutes = require('./routes/auth.routes');

const prospectRoutes = require('./routes/prospect.routes');

const interactionRoutes = require('./routes/interaction.routes');

const emailRoutes = require('./routes/email.routes');

const draftRoutes = require('./routes/draft.routes');

const clientRoutes = require('./routes/client.routes');

const subscriptionRoutes = require('./routes/subscription.routes');

const quoteRoutes = require('./routes/quote.routes');

// ==========================================
// APPLICATION EXPRESS
// ==========================================

const app = express();

const PORT = Number(process.env.PORT || 3000);

const HOST = '127.0.0.1';

let server = null;

let shuttingDown = false;

// ==========================================
// VALIDATION DE LA CONFIGURATION
// ==========================================

if (
  !Number.isInteger(PORT) ||
  PORT < 1 ||
  PORT > 65535
) {

  throw new Error('Port serveur invalide.');

}

if (
  IS_PRODUCTION &&
  (
    !process.env.FRONTEND_URL ||
    !ALLOWED_ORIGIN.startsWith('https://')
  )
) {

  throw new Error(
    'FRONTEND_URL doit utiliser HTTPS en production.'
  );

}

// ==========================================
// CONFIGURATION EXPRESS
// ==========================================

app.disable('x-powered-by');

// En production, seul le reverse proxy
// local est considéré comme fiable.

if (IS_PRODUCTION) {

  app.set('trust proxy', 'loopback');

}

// ==========================================
// EN-TÊTES DE SÉCURITÉ
// ==========================================

app.use(helmet({

  strictTransportSecurity: IS_PRODUCTION
    ? {

        maxAge: 31536000,

        includeSubDomains: false,

        preload: false

      }
    : false

}));

// ==========================================
// CONFIGURATION CORS
// ==========================================

app.use(cors({

  origin: ALLOWED_ORIGIN,

  credentials: true,

  methods: [

    'GET',

    'HEAD',

    'POST',

    'PUT',

    'PATCH',

    'DELETE',

    'OPTIONS'

  ],

  allowedHeaders: [

    'Content-Type',

    'X-CSRF-Token'

  ],

  maxAge: 600

}));

// ==========================================
// LIMITATION DES REQUÊTES
// ==========================================

app.use('/api', apiRateLimiter);

// ==========================================
// PROTECTION CONTRE LE CACHE
// ==========================================

app.use('/api', (req, res, next) => {

  res.set('Cache-Control', 'no-store');

  next();

});

// ==========================================
// VÉRIFICATION DE L'ORIGINE
// ==========================================

app.use('/api', requireTrustedOrigin);

// ==========================================
// LECTURE DES REQUÊTES JSON
// ==========================================

app.use(express.json({

  limit: '1mb'

}));

// ==========================================
// ROUTE PUBLIQUE DE VÉRIFICATION
// ==========================================

app.get('/api/health', (req, res) => {

  res.json({

    success: true,

    message: 'MargeWeb CRM API opérationnelle'

  });

});

// ==========================================
// SESSIONS PERSISTANTES
// ==========================================

app.use('/api', sessionMiddleware);

// ==========================================
// ROUTES D'AUTHENTIFICATION
// ==========================================

app.use('/api/auth', authRoutes);

// ==========================================
// VERROUILLAGE GLOBAL DE L'API
// ==========================================

// Toutes les routes API déclarées après
// ces middlewares nécessitent une session
// authentifiée et un jeton CSRF valide
// pour les opérations de modification.

app.use('/api', requireAuth);

app.use('/api', requireCsrfToken);

// ==========================================
// ROUTES COMMERCIALES PRIVÉES
// ==========================================

app.use('/api/prospects', prospectRoutes);

app.use(

  '/api/prospects/:prospectId/interactions',

  interactionRoutes

);

app.use(

  '/api/clients/:clientId/interactions',

  interactionRoutes

);

app.use('/api/emails', emailRoutes);

app.use('/api/drafts', draftRoutes);

app.use('/api/clients', clientRoutes);

app.use('/api/subscriptions', subscriptionRoutes);

app.use('/api/quotes', quoteRoutes);

// ==========================================
// ROUTE INTROUVABLE
// ==========================================

app.use((req, res) => {

  res.status(404).json({

    success: false,

    message: 'Route introuvable'

  });

});

// ==========================================
// GESTION CENTRALISÉE DES ERREURS
// ==========================================

app.use(errorMiddleware);

// ==========================================
// ARRÊT PROPRE DU SERVEUR
// ==========================================

async function shutdown(signal) {

  if (shuttingDown) {

    return;

  }

  shuttingDown = true;

  console.log(`Arrêt du serveur : ${signal}`);

  const forceExit = setTimeout(() => {

    console.error('Délai maximal d’arrêt dépassé.');

    process.exit(1);

  }, 15000);

  forceExit.unref();

  try {

    sessionStore.stopExpiringSessions();

    if (server) {

      await new Promise((resolve, reject) => {

        server.close(error => {

          if (error) {

            return reject(error);

          }

          resolve();

        });

      });

    }

    await sequelize.close();

    clearTimeout(forceExit);

    console.log('Serveur arrêté proprement.');

    process.exit(0);

  } catch (error) {

    console.error('Erreur pendant l’arrêt du serveur.', {

      type: error.name || 'Error'

    });

    process.exit(1);

  }

}

// ==========================================
// SIGNAUX SYSTÈME
// ==========================================

process.on('SIGINT', () => {

  shutdown('SIGINT');

});

process.on('SIGTERM', () => {

  shutdown('SIGTERM');

});

// ==========================================
// DÉMARRAGE DU SERVEUR
// ==========================================

async function startServer() {

  try {

    await sequelize.authenticate();

    console.log('Connexion SQLite réussie');

    await runMigrations();

    await sequelize.sync();

    console.log('Modèles Sequelize synchronisés');

    await initializeSessionStore();

    server = app.listen(PORT, HOST, () => {

      console.log(
        `API MargeWeb disponible sur http://${HOST}:${PORT}`
      );

      console.log(

        `Environnement : ${
          IS_PRODUCTION
            ? 'production'
            : 'développement'
        }`

      );

      console.log('Authentification activée');

      console.log('Protection CSRF activée');

      console.log('Rate limiting activé');

    });

    server.on('error', error => {

      console.error('Erreur du serveur HTTP.', {

        type: error.name || 'Error',

        code: error.code || 'UNKNOWN'

      });

      shutdown('HTTP_ERROR');

    });

  } catch (error) {

   console.error('Erreur de démarrage.', {

  type: error.name || 'Error',

  code: error.original?.code || error.code || 'UNKNOWN'

});

if (!IS_PRODUCTION) {

  console.error('Diagnostic SQLite :', {

    message: error.original?.message || error.message,

    sql: error.sql || error.original?.sql || null

  });

}

    sessionStore.stopExpiringSessions();

    try {

      await sequelize.close();

    } catch {

      // Fermeture impossible.

    }

    process.exit(1);

  }

}

startServer();