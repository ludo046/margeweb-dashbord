
const { Op } = require('sequelize');

const {
  Prospect,
  Client,
  ContactSuppression
} = require('../models');

const {
  normalizeEmail,
  isValidEmail
} = require('./mail.service');

// ==========================================
// ERREURS COMMERCIALES
// ==========================================

function createContactError(code, message) {

  const error = new Error(message);

  error.status = 409;
  error.code = code;

  return error;

}

function createInvalidEmailError() {

  const error = new Error(
    'Adresse e-mail invalide.'
  );

  error.status = 400;
  error.code = 'INVALID_RECIPIENT';

  return error;

}

// ==========================================
// REGISTRE DES OPPOSITIONS
// ==========================================

async function findSuppression(
  email,
  transaction
) {

  const address = normalizeEmail(email);

  if (!address) {
    return null;
  }

  return ContactSuppression.findByPk(

    address,

    { transaction }

  );

}

async function registerSuppression({

  email,

  reason = 'Opposition à la prospection',

  transaction

}) {

  const address = normalizeEmail(email);

  if (!address) {
    return null;
  }

  const [suppression] =
    await ContactSuppression.findOrCreate({

      where: {
        email: address
      },

      defaults: {

        email: address,

        reason,

        createdAt: new Date()

      },

      transaction

    });

  return suppression;

}

// ==========================================
// RECHERCHE DES CONTACTS CONCERNÉS
// ==========================================

async function findMatchingContacts({

  recipient,

  prospectId = null,

  clientId = null,

  transaction

}) {

  const address = normalizeEmail(recipient);

  if (
    !address &&
    prospectId == null &&
    clientId == null
  ) {

    return {
      prospects: [],
      clients: []
    };

  }

  const prospects = await Prospect.findAll({

    attributes: [

      'id',

      'name',

      'email',

      'status',

      'lostReason',

      'doNotContact'

    ],

    transaction

  });

  const clients = await Client.findAll({

    attributes: [

      'id',

      'name',

      'email',

      'prospectId',

      'status',

      'doNotContact'

    ],

    transaction

  });

  const prospectIds = new Set();

  const clientIds = new Set();

  if (prospectId != null) {

    prospectIds.add(String(prospectId));

  }

  if (clientId != null) {

    clientIds.add(String(clientId));

  }

  // ========================================
  // CORRESPONDANCES PAR ADRESSE
  // ========================================

  if (address) {

    for (const prospect of prospects) {

      if (
        normalizeEmail(prospect.email) === address
      ) {

        prospectIds.add(
          String(prospect.id)
        );

      }

    }

    for (const client of clients) {

      if (
        normalizeEmail(client.email) === address
      ) {

        clientIds.add(
          String(client.id)
        );

      }

    }

  }

  // ========================================
  // RELATIONS CLIENT → PROSPECT
  // ========================================

  for (const client of clients) {

    if (
      clientIds.has(String(client.id)) &&
      client.prospectId != null
    ) {

      prospectIds.add(
        String(client.prospectId)
      );

    }

  }

  // ========================================
  // RELATIONS PROSPECT → CLIENT
  // ========================================

  for (const client of clients) {

    if (
      client.prospectId != null &&
      prospectIds.has(
        String(client.prospectId)
      )
    ) {

      clientIds.add(
        String(client.id)
      );

    }

  }

  return {

    prospects: prospects.filter(
      prospect =>
        prospectIds.has(String(prospect.id))
    ),

    clients: clients.filter(
      client =>
        clientIds.has(String(client.id))
    )

  };

}

// ==========================================
// RECHERCHE DES PROSPECTS CONCERNÉS
// ==========================================

async function findMatchingProspects({

  recipient,

  prospectId = null,

  clientId = null,

  transaction

}) {

  const matches = await findMatchingContacts({

    recipient,

    prospectId,

    clientId,

    transaction

  });

  return matches.prospects;

}

// ==========================================
// RECHERCHE DES CLIENTS CONCERNÉS
// ==========================================

async function findMatchingClients({

  recipient,

  prospectId = null,

  clientId = null,

  transaction

}) {

  const matches = await findMatchingContacts({

    recipient,

    prospectId,

    clientId,

    transaction

  });

  return matches.clients;

}

// ==========================================
// VÉRIFICATION DES OPPOSITIONS
// ==========================================

async function getContactProtection({

  recipient,

  prospectId = null,

  clientId = null,

  transaction

}) {

  const address = normalizeEmail(recipient);

  const matches = await findMatchingContacts({

    recipient: address,

    prospectId,

    clientId,

    transaction

  });

  const addresses = new Set([address]);

  // Vérifier également les adresses des fiches
  // directement associées au contact.

  for (const prospect of matches.prospects) {

    addresses.add(
      normalizeEmail(prospect.email)
    );

  }

  for (const client of matches.clients) {

    addresses.add(
      normalizeEmail(client.email)
    );

  }

  addresses.delete('');

  let suppression = null;

  for (const email of addresses) {

    suppression = await findSuppression(

      email,

      transaction

    );

    if (suppression) {
      break;
    }

  }

  const blockedProspect =
    matches.prospects.find(
      prospect => prospect.doNotContact
    ) || null;

  const blockedClient =
    matches.clients.find(
      client => client.doNotContact
    ) || null;

  const lostProspect =
    matches.prospects.find(
      prospect => prospect.status === 'Perdu'
    ) || null;

  return {

    blocked: Boolean(

      suppression ||

      blockedProspect ||

      blockedClient

    ),

    suppression,

    blockedProspect,

    blockedClient,

    lostProspect,

    prospects: matches.prospects,

    clients: matches.clients

  };

}

async function isContactBlocked({

  recipient,

  prospectId = null,

  clientId = null,

  transaction

}) {

  const protection =
    await getContactProtection({

      recipient,

      prospectId,

      clientId,

      transaction

    });

  return protection.blocked;

}

// ==========================================
// ANNULATION DES RELANCES ASSOCIÉES
// ==========================================

async function clearBlockedFollowUps({

  email,

  prospectId = null,

  clientId = null,

  transaction

}) {

  const address = normalizeEmail(email);

  if (
    !address &&
    prospectId == null &&
    clientId == null
  ) {

    return 0;

  }

  const prospects = await findMatchingProspects({

    recipient: address,

    prospectId,

    clientId,

    transaction

  });

  const prospectIds = prospects.map(
    prospect => prospect.id
  );

  if (prospectIds.length === 0) {
    return 0;
  }

  const [updatedCount] = await Prospect.update({

    nextFollowUp: null

  }, {

    where: {

      id: {
        [Op.in]: prospectIds
      },

      nextFollowUp: {
        [Op.ne]: null
      }

    },

    transaction

  });

  return updatedCount;

}

// ==========================================
// ENREGISTREMENT DURABLE D'UNE OPPOSITION
// ==========================================

async function blockAddress({

  email,

  reason = 'Opposition à la prospection',

  transaction

}) {

  if (!transaction) {

    throw new Error(
      'Une transaction est obligatoire pour enregistrer une opposition.'
    );

  }

  const suppression = await registerSuppression({

    email,

    reason,

    transaction

  });

  const clearedFollowUps =
    await clearBlockedFollowUps({

      email,

      transaction

    });

  return {

    suppression,

    clearedFollowUps

  };

}

// ==========================================
// VÉRIFICATION AVANT ENVOI
// ==========================================

async function assertCanSend({

  recipient,

  prospectId = null,

  clientId = null,

  originalEmail = null,

  confirmLostReply = false,

  transaction

}) {

  // Validation identique au service SMTP.

  if (!isValidEmail(recipient)) {

    throw createInvalidEmailError();

  }

  const address = normalizeEmail(recipient);

  const protection =
    await getContactProtection({

      recipient: address,

      prospectId,

      clientId,

      transaction

    });

  // ========================================
  // REGISTRE DES OPPOSITIONS
  // ========================================

  if (protection.suppression) {

    throw createContactError(

      'CONTACT_BLOCKED',

      'Cette adresse e-mail ou une fiche associée figure dans le registre des oppositions. L’envoi est bloqué.'

    );

  }

  // ========================================
  // OPPOSITION SUR UNE FICHE PROSPECT
  // ========================================

  if (protection.blockedProspect) {

    throw createContactError(

      'CONTACT_BLOCKED',

      'Cette adresse e-mail est associée à une opposition à la prospection. L’envoi est bloqué.'

    );

  }

  // ========================================
  // OPPOSITION SUR UNE FICHE CLIENT
  // ========================================

  if (protection.blockedClient) {

    throw createContactError(

      'CONTACT_BLOCKED',

      'Ce client ou un client associé à cette adresse e-mail possède une opposition à la prospection. L’envoi est bloqué.'

    );

  }

  // ========================================
  // PROSPECT PERDU
  // ========================================

  if (!protection.lostProspect) {

    return {

      allowed: true,

      lostReply: false

    };

  }

  // ========================================
  // RÉPONSE À UN MESSAGE REÇU
  // ========================================

  const isIncomingReply =

    originalEmail != null &&

    originalEmail.folder === 'INBOX' &&

    normalizeEmail(originalEmail.fromEmail) ===
      address;

  if (isIncomingReply) {

    if (confirmLostReply !== true) {

      throw createContactError(

        'LOST_REPLY_CONFIRMATION_REQUIRED',

        'Ce prospect est perdu. Confirme que cette réponse ne constitue pas une nouvelle relance commerciale.'

      );

    }

    return {

      allowed: true,

      lostReply: true

    };

  }

  throw createContactError(

    'PROSPECT_LOST',

    'Cette adresse e-mail est associée à un prospect perdu. Réactive le prospect avant tout nouvel envoi commercial.'

  );

}

// ==========================================
// VÉRIFICATION AVANT RELANCE
// ==========================================

async function assertCanFollowUp(

  prospect,

  transaction

) {

  if (!prospect) {

    const error = new Error(
      'Prospect introuvable.'
    );

    error.status = 404;

    throw error;

  }

  const protection =
    await getContactProtection({

      recipient: prospect.email,

      prospectId: prospect.id,

      transaction

    });

  if (protection.suppression) {

    throw createContactError(

      'CONTACT_BLOCKED',

      'Cette adresse e-mail ou une fiche associée figure dans le registre des oppositions.'

    );

  }

  if (
    prospect.doNotContact ||

    protection.blockedProspect ||

    protection.blockedClient
  ) {

    throw createContactError(

      'CONTACT_BLOCKED',

      'Une opposition à la prospection empêche cette relance.'

    );

  }

  if (
    prospect.status === 'Perdu' ||

    protection.lostProspect
  ) {

    throw createContactError(

      'PROSPECT_LOST',

      'Un prospect perdu est associé à cette fiche ou à cette adresse e-mail.'

    );

  }

  return true;

}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {

  normalizeEmail,

  isValidEmail,

  findSuppression,

  registerSuppression,

  findMatchingContacts,

  findMatchingProspects,

  findMatchingClients,

  getContactProtection,

  isContactBlocked,

  clearBlockedFollowUps,

  blockAddress,

  assertCanSend,

  assertCanFollowUp

};
