const { QueryTypes } = require('sequelize');

module.exports = {

  name: '007-contact-suppressions',

  async up({ sequelize, transaction }) {

    // ==========================================
    // VÉRIFICATION DE LA TABLE EXISTANTE
    // ==========================================

    const existingTables = await sequelize.query(`

      SELECT name

      FROM sqlite_master

      WHERE type = 'table'
        AND name = 'contact_suppressions';

    `, {
      type: QueryTypes.SELECT,
      transaction
    });

    const tableExists = existingTables.length > 0;

    // ==========================================
    // CONSERVATION DE LA TABLE EXISTANTE
    // ==========================================

    let previousCount = 0;

    if (tableExists) {

      console.log(
        'Migration 007 : registre existant détecté.'
      );

      const columns = await sequelize.query(

        'PRAGMA table_info(contact_suppressions);',

        {
          type: QueryTypes.SELECT,
          transaction
        }

      );

      const columnNames = columns.map(
        column => column.name
      );

      const requiredColumns = [
        'email',
        'reason',
        'createdAt'
      ];

      if (
        !requiredColumns.every(
          column => columnNames.includes(column)
        )
      ) {

        throw new Error(
          'Structure inattendue du registre des oppositions.'
        );

      }

      const [invalidRows] = await sequelize.query(`

        SELECT COUNT(*) AS count

        FROM contact_suppressions

        WHERE email IS NULL
          OR length(trim(email)) NOT BETWEEN 1 AND 254
          OR reason IS NULL
          OR createdAt IS NULL;

      `, {
        type: QueryTypes.SELECT,
        transaction
      });

      if (Number(invalidRows.count) !== 0) {

        throw new Error(
          'Le registre existant contient des données invalides.'
        );

      }

      const [count] = await sequelize.query(`

        SELECT COUNT(
          DISTINCT lower(trim(email))
        ) AS count

        FROM contact_suppressions;

      `, {
        type: QueryTypes.SELECT,
        transaction
      });

      previousCount = Number(count.count);

      await sequelize.query(`

        ALTER TABLE contact_suppressions

        RENAME TO contact_suppressions_legacy_007;

      `, { transaction });

    }

    // ==========================================
    // CRÉATION DU REGISTRE CONFORME
    // ==========================================

    await sequelize.query(`

      CREATE TABLE contact_suppressions (

        email VARCHAR(254)
          NOT NULL
          COLLATE NOCASE
          PRIMARY KEY,

        reason VARCHAR(255)
          NOT NULL
          DEFAULT 'Opposition à la prospection',

        createdAt DATETIME NOT NULL
          DEFAULT CURRENT_TIMESTAMP,

        CHECK (
          length(email) BETWEEN 1 AND 254
          AND email COLLATE BINARY = lower(trim(email))
        )

      );

    `, { transaction });

    // ==========================================
    // RESTAURATION DES OPPOSITIONS EXISTANTES
    // ==========================================

    if (tableExists) {

      await sequelize.query(`

        INSERT INTO contact_suppressions (
          email,
          reason,
          createdAt
        )

        SELECT
          lower(trim(email)),
          reason,
          createdAt

        FROM contact_suppressions_legacy_007

        WHERE 1 = 1

        ORDER BY createdAt ASC, email ASC

        ON CONFLICT(email) DO NOTHING;

      `, { transaction });

      const [restoredCount] = await sequelize.query(`

        SELECT COUNT(*) AS count

        FROM contact_suppressions;

      `, {
        type: QueryTypes.SELECT,
        transaction
      });

      if (
        Number(restoredCount.count) !== previousCount
      ) {

        throw new Error(
          'La restauration des oppositions existantes a échoué.'
        );

      }

      const [missingLegacy] = await sequelize.query(`

        SELECT COUNT(*) AS count

        FROM contact_suppressions_legacy_007 AS old

        WHERE NOT EXISTS (

          SELECT 1

          FROM contact_suppressions AS current

          WHERE current.email = lower(trim(old.email))

        );

      `, {
        type: QueryTypes.SELECT,
        transaction
      });

      if (Number(missingLegacy.count) !== 0) {

        throw new Error(
          'Certaines oppositions existantes sont manquantes.'
        );

      }

      await sequelize.query(`

        DROP TABLE contact_suppressions_legacy_007;

      `, { transaction });

      console.log(
        `Migration 007 : ${previousCount} opposition(s) restaurée(s).`
      );

    }

    // ==========================================
    // RÉCUPÉRATION DES OPPOSITIONS DES PROSPECTS
    // ==========================================

    await sequelize.query(`

      INSERT INTO contact_suppressions (
        email,
        reason,
        createdAt
      )

      SELECT DISTINCT
        lower(trim(email)),
        'Opposition à la prospection',
        CURRENT_TIMESTAMP

      FROM prospects

      WHERE doNotContact = 1
        AND email IS NOT NULL
        AND length(trim(email)) BETWEEN 1 AND 254

      ON CONFLICT(email) DO NOTHING;

    `, { transaction });

    // ==========================================
    // VÉRIFICATION DES OPPOSITIONS
    // ==========================================

    const [missingCount] = await sequelize.query(`

      SELECT COUNT(*) AS count

      FROM prospects AS p

      WHERE p.doNotContact = 1
        AND p.email IS NOT NULL
        AND trim(p.email) <> ''

        AND NOT EXISTS (

          SELECT 1

          FROM contact_suppressions AS s

          WHERE s.email = lower(trim(p.email))

        );

    `, {
      type: QueryTypes.SELECT,
      transaction
    });

    if (Number(missingCount.count) !== 0) {

      throw new Error(
        'Certaines oppositions n’ont pas pu être enregistrées.'
      );

    }

    // ==========================================
    // INTÉGRITÉ SQLITE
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
      'Migration 007 : registre des oppositions initialisé.'
    );

  }

};