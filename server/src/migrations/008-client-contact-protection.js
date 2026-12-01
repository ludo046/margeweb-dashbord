
const { QueryTypes } = require('sequelize');

module.exports = {

  name: '008-client-contact-protection',

  async up({ sequelize, transaction }) {

    // ==========================================
    // VÉRIFICATION AVANT MIGRATION
    // ==========================================

    const [before] = await sequelize.query(

      'SELECT COUNT(*) AS total FROM clients',

      {
        type: QueryTypes.SELECT,
        transaction
      }

    );

    // ==========================================
    // AJOUT DE LA COLONNE
    // ==========================================

    await sequelize.query(`

      ALTER TABLE clients

      ADD COLUMN doNotContact BOOLEAN

      NOT NULL DEFAULT 0

      CHECK (doNotContact IN (0, 1))

    `, { transaction });

    // ==========================================
    // RÉCUPÉRATION DES OPPOSITIONS
    // ==========================================

    const clients = await sequelize.query(`

      SELECT
        id,
        email,
        prospectId
      FROM clients

    `, {
      type: QueryTypes.SELECT,
      transaction
    });

    const prospects = await sequelize.query(`

      SELECT
        id,
        email,
        doNotContact
      FROM prospects

    `, {
      type: QueryTypes.SELECT,
      transaction
    });

    const suppressions = await sequelize.query(`

      SELECT email
      FROM contact_suppressions

    `, {
      type: QueryTypes.SELECT,
      transaction
    });

    function normalizeEmail(email) {

      return typeof email === 'string'
        ? email.trim().toLowerCase()
        : '';

    }

    const blockedAddresses = new Set(

      suppressions
        .map(row => normalizeEmail(row.email))
        .filter(Boolean)

    );

    const blockedProspectIds = new Set();

    for (const prospect of prospects) {

      if (Number(prospect.doNotContact) === 1) {

        blockedProspectIds.add(prospect.id);

        const email = normalizeEmail(prospect.email);

        if (email) {
          blockedAddresses.add(email);
        }

      }

    }

    // ==========================================
    // PROPAGATION DES OPPOSITIONS
    // ==========================================

    // Récupérer les nouvelles adresses des clients
    // liés à des prospects déjà opposés.

    for (const client of clients) {

      if (blockedProspectIds.has(client.prospectId)) {

        const email = normalizeEmail(client.email);

        if (email) {
          blockedAddresses.add(email);
        }

      }

    }

    // ==========================================
    // MISE À JOUR DES CLIENTS
    // ==========================================

    let protectedClients = 0;

    for (const client of clients) {

      const email = normalizeEmail(client.email);

      const isBlocked =

        blockedProspectIds.has(client.prospectId) ||

        (
          email !== '' &&
          blockedAddresses.has(email)
        );

      if (!isBlocked) {
        continue;
      }

      await sequelize.query(`

        UPDATE clients

        SET doNotContact = 1

        WHERE id = :id

      `, {
        replacements: {
          id: client.id
        },
        transaction
      });

      protectedClients++;

    }

    // ==========================================
    // CONSERVATION DURABLE DES ADRESSES
    // ==========================================

    for (const email of blockedAddresses) {

      if (email.length > 254) {

        throw new Error(
          'Une adresse bloquée dépasse la longueur autorisée.'
        );

      }

      await sequelize.query(`

        INSERT INTO contact_suppressions (

          email,
          reason,
          createdAt

        )

        VALUES (

          :email,
          :reason,
          CURRENT_TIMESTAMP

        )

        ON CONFLICT(email) DO NOTHING

      `, {
        replacements: {

          email,

          reason: 'Opposition à la prospection'

        },
        transaction
      });

    }

    // ==========================================
    // ANNULATION DES RELANCES BLOQUÉES
    // ==========================================

    for (const prospect of prospects) {

      const email = normalizeEmail(prospect.email);

      const isBlocked =

        blockedProspectIds.has(prospect.id) ||

        (
          email !== '' &&
          blockedAddresses.has(email)
        );

      if (!isBlocked) {
        continue;
      }

      await sequelize.query(`

        UPDATE prospects

        SET nextFollowUp = NULL

        WHERE id = :id

        AND nextFollowUp IS NOT NULL

      `, {
        replacements: {
          id: prospect.id
        },
        transaction
      });

    }

    // ==========================================
    // VÉRIFICATIONS FINALES
    // ==========================================

    const [after] = await sequelize.query(

      'SELECT COUNT(*) AS total FROM clients',

      {
        type: QueryTypes.SELECT,
        transaction
      }

    );

    if (Number(before.total) !== Number(after.total)) {

      throw new Error(
        'Le nombre de clients a changé pendant la migration.'
      );

    }

    const [invalid] = await sequelize.query(`

      SELECT COUNT(*) AS total

      FROM clients

      WHERE doNotContact IS NULL

      OR doNotContact NOT IN (0, 1)

    `, {
      type: QueryTypes.SELECT,
      transaction
    });

    if (Number(invalid.total) !== 0) {

      throw new Error(
        'Des valeurs doNotContact invalides ont été détectées.'
      );

    }

    const [protectedCount] = await sequelize.query(`

      SELECT COUNT(*) AS total

      FROM clients

      WHERE doNotContact = 1

    `, {
      type: QueryTypes.SELECT,
      transaction
    });

    if (Number(protectedCount.total) !== protectedClients) {

      throw new Error(
        'Le nombre de clients protégés est incohérent.'
      );

    }

    const integrity = await sequelize.query(

      'PRAGMA integrity_check',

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
        'La vérification d’intégrité SQLite a échoué.'
      );

    }

    console.log(
      `Clients conservés : ${after.total}`
    );

    console.log(
      `Clients protégés : ${protectedClients}`
    );

    console.log(
      'Protection des clients initialisée.'
    );

  }

};
