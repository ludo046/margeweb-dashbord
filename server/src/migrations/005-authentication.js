const { QueryTypes } = require('sequelize');

module.exports = {

  name: '005-authentication',

  async up({ sequelize, transaction }) {

    // ==========================================
    // PROTECTION DES DONNÉES EXISTANTES
    // ==========================================

    const protectedTables = [
      'prospects',
      'clients',
      'emails',
      'drafts',
      'interactions',
      'subscriptions',
      'quotes',
      'quote_items',
      'quote_sequences',
      'company_settings'
    ];

    const initialCounts = {};

    for (const table of protectedTables) {

      const [result] = await sequelize.query(
        `SELECT COUNT(*) AS count FROM "${table}"`,
        {
          type: QueryTypes.SELECT,
          transaction
        }
      );

      initialCounts[table] = Number(result.count);

    }

    // ==========================================
    // CRÉATION DE LA TABLE UTILISATEURS
    // ==========================================

    await sequelize.query(`

      CREATE TABLE users (

        id INTEGER PRIMARY KEY AUTOINCREMENT,

        name VARCHAR(100) NOT NULL
          CHECK (
            length(trim(name)) BETWEEN 1 AND 100
          ),

        email VARCHAR(254) NOT NULL
          COLLATE NOCASE UNIQUE
          CHECK (
            length(trim(email)) BETWEEN 1 AND 254
            AND email = lower(trim(email))
          ),

        passwordHash VARCHAR(255) NOT NULL
          CHECK (
            length(passwordHash) BETWEEN 1 AND 255
          ),

        role VARCHAR(30) NOT NULL
          DEFAULT 'admin'
          CHECK (role IN ('admin')),

        isActive BOOLEAN NOT NULL
          DEFAULT 1
          CHECK (isActive IN (0, 1)),

        lastLoginAt DATETIME
          DEFAULT NULL,

        createdAt DATETIME NOT NULL,

        updatedAt DATETIME NOT NULL

      );

    `, { transaction });

    // ==========================================
    // VÉRIFICATION DE LA TABLE UTILISATEURS
    // ==========================================

    const [usersCount] = await sequelize.query(

      'SELECT COUNT(*) AS count FROM users',

      {
        type: QueryTypes.SELECT,
        transaction
      }

    );

    if (Number(usersCount.count) !== 0) {

      throw new Error(
        'La table utilisateurs doit être vide après sa création.'
      );

    }

    // ==========================================
    // VÉRIFICATION DES DONNÉES EXISTANTES
    // ==========================================

    for (const table of protectedTables) {

      const [result] = await sequelize.query(
        `SELECT COUNT(*) AS count FROM "${table}"`,
        {
          type: QueryTypes.SELECT,
          transaction
        }
      );

      if (
        Number(result.count) !== initialCounts[table]
      ) {

        throw new Error(
          `Le nombre de données de "${table}" a changé pendant la migration.`
        );

      }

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

    const foreignKeyErrors = await sequelize.query(

      'PRAGMA foreign_key_check;',

      {
        type: QueryTypes.SELECT,
        transaction
      }

    );

    if (foreignKeyErrors.length > 0) {

      throw new Error(
        'Des incohérences de clés étrangères ont été détectées.'
      );

    }

    console.log(
      'Migration 005 : table utilisateurs initialisée.'
    );

  }

};