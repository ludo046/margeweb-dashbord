const {
  ValidationError,
  UniqueConstraintError,
  ForeignKeyConstraintError
} = require('sequelize');

// ==========================================
// JOURNALISATION SÉCURISÉE
// ==========================================

function logInternalError(error, req) {

  console.error('Erreur API :', {

    date: new Date().toISOString(),

    method: req.method,

    type: error.name || 'Error',

    status: error.status || error.statusCode || 500

  });

}

// ==========================================
// GESTION CENTRALISÉE DES ERREURS
// ==========================================

module.exports = (error, req, res, next) => {

  if (res.headersSent) {

    return next(error);

  }

  res.set('Cache-Control', 'no-store');

  // ========================================
  // JSON INVALIDE
  // ========================================

  if (error.type === 'entity.parse.failed') {

    return res.status(400).json({

      success: false,

      message: 'Le contenu de la requête est invalide.'

    });

  }

  // ========================================
  // REQUÊTE TROP VOLUMINEUSE
  // ========================================

  if (error.type === 'entity.too.large') {

    return res.status(413).json({

      success: false,

      message: 'Le contenu de la requête est trop volumineux.'

    });

  }

  // ========================================
  // CONTRAINTE D'UNICITÉ
  // ========================================

  if (error instanceof UniqueConstraintError) {

    return res.status(409).json({

      success: false,

      message: 'Cette donnée existe déjà.',

      errors: error.errors.map(item => ({

        field: item.path,

        message: 'Cette valeur existe déjà.'

      }))

    });

  }

  // ========================================
  // CONTRAINTE DE RELATION
  // ========================================

  if (error instanceof ForeignKeyConstraintError) {

    return res.status(409).json({

      success: false,

      message:
        'Cette opération est impossible en raison des données associées.'

    });

  }

  // ========================================
  // VALIDATION SEQUELIZE
  // ========================================

  if (error instanceof ValidationError) {

    return res.status(400).json({

      success: false,

      message: 'Données invalides.',

      errors: error.errors.map(item => ({

        field: item.path,

        message: 'Cette valeur est invalide.'

      }))

    });

  }

  // ========================================
  // ERREURS HTTP PERSONNALISÉES
  // ========================================

  const status = error.status || error.statusCode;

  if (
    Number.isInteger(status) &&
    status >= 400 &&
    status < 500
  ) {

    return res.status(status).json({

      success: false,

      message: error.message || 'Requête invalide.'

    });

  }

  // ========================================
  // SERVICE INDISPONIBLE
  // ========================================

  if (status === 503) {

    logInternalError(error, req);

    return res.status(503).json({

      success: false,

      message: 'Service temporairement indisponible.'

    });

  }

  // ========================================
  // ERREUR INTERNE INATTENDUE
  // ========================================

  logInternalError(error, req);

  return res.status(500).json({

    success: false,

    message: 'Une erreur interne est survenue.'

  });

};