
const { QueryTypes } = require('sequelize');

module.exports = {

  name: '006-prospect-loss',

  async up({ sequelize, transaction }) {

    // ==========================================
    // VÉRIFICATION DES DONNÉES EXISTANTES
    // ==========================================

    const [initialCount] = await sequelize.query(
      'SELECT COUNT(*) AS count FROM prospects',
      {
        type: QueryTypes.SELECT,
        transaction
      }
    );

    // ==========================================
    // MOTIF DE PERTE
    // ==========================================

    await sequelize.query(`
      ALTER TABLE prospects
      ADD COLUMN lostReason VARCHAR(255)
      DEFAULT NULL
      CHECK (
        lostReason IS NULL
        OR lostReason IN (
          'Budget insuffisant',
          'Pas intéressé',
          'Prestataire existant',
          'Projet abandonné',
          'Absence de réponse',
          'Autre'
        )
      );
    `, { transaction });

    // ==========================================
    // DATE DE PERTE
    // ==========================================

    await sequelize.query(`
      ALTER TABLE prospects
      ADD COLUMN lostAt DATETIME
      DEFAULT NULL;
    `, { transaction });

    // ==========================================
    // OPPOSITION À LA PROSPECTION
    // ==========================================

    await sequelize.query(`
      ALTER TABLE prospects
      ADD COLUMN doNotContact BOOLEAN
      NOT NULL DEFAULT 0
      CHECK (doNotContact IN (0, 1));
    `, { transaction });

    // ==========================================
    // VÉRIFICATION DES PROSPECTS
    // ==========================================

    const [finalCount] = await sequelize.query(
      'SELECT COUNT(*) AS count FROM prospects',
      {
        type: QueryTypes.SELECT,
        transaction
      }
    );

    if (
      Number(initialCount.count) !==
      Number(finalCount.count)
    ) {
      throw new Error(
        'Le nombre de prospects a changé pendant la migration.'
      );
    }

    const [invalidCount] = await sequelize.query(`
      SELECT COUNT(*) AS count
      FROM prospects
      WHERE lostReason IS NOT NULL
         OR lostAt IS NOT NULL
         OR doNotContact IS NULL
         OR doNotContact <> 0;
    `, {
      type: QueryTypes.SELECT,
      transaction
    });

    if (Number(invalidCount.count) !== 0) {
      throw new Error(
        'Les nouvelles colonnes ont été mal initialisées.'
      );
    }

    // ==========================================
    // VÉRIFICATION DE L'INTÉGRITÉ SQLITE
    // ==========================================

    const integrity = await sequelize.query(
      'PRAGMA integrity_check;',
      {
        type: QueryTypes.SELECT,
        transaction
      }
    );

    if (
      integrity.length !== 1 ||
      Object.values(integrity[0])[0] !== 'ok'
    ) {
      throw new Error(
        'La vérification de l’intégrité SQLite a échoué.'
      );
    }

    console.log(
      'Migration 006 : gestion des prospects perdus initialisée.'
    );

  }

};
