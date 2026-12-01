
const {
  sequelize,
  Client,
  Prospect,
  Interaction,
  Email,
  Draft,
  Subscription,
  Quote
} = require('../models');

const {
  Op,
  Transaction
} = require('sequelize');

const contactService = require(
  '../services/prospect-contact.service'
);

// ==========================================
// CONSTANTES
// ==========================================

const allowedFields = [
  'name',
  'legalName',
  'contactName',
  'email',
  'phone',
  'website',
  'address',
  'postalCode',
  'city',
  'country',
  'siret',
  'status',
  'clientSince',
  'notes',
  'doNotContact'
];

const editableStatuses = [
  'Actif',
  'Inactif'
];

const transactionOptions = {
  type: Transaction.TYPES.IMMEDIATE
};

// ==========================================
// VALIDATION DES DONNÉES
// ==========================================

function sanitizeData(body = {}) {

  const data = {};

  for (const field of allowedFields) {

    if (Object.hasOwn(body, field)) {

      data[field] =
        typeof body[field] === 'string'
          ? body[field].trim()
          : body[field];

    }

  }

  if (
    Object.hasOwn(data, 'email') &&
    typeof data.email === 'string'
  ) {

    data.email =
      contactService.normalizeEmail(data.email);

  }

  return data;

}

function isValidBody(body) {

  return (
    body !== null &&
    typeof body === 'object' &&
    !Array.isArray(body)
  );

}

function isValidName(name) {

  return (
    typeof name === 'string' &&
    name.trim().length > 0
  );

}

function isValidOptionalEmail(email) {

  if (typeof email !== 'string') {
    return false;
  }

  if (/[\x00-\x1F\x7F]/.test(email)) {
    return false;
  }

  return (
    email.trim() === '' ||
    contactService.isValidEmail(email)
  );

}

function validateBody(body) {

  if (!isValidBody(body)) {

    return {
      status: 400,
      message: 'Les données du client sont invalides.'
    };

  }

  if (
    Object.hasOwn(body, 'email') &&
    !isValidOptionalEmail(body.email)
  ) {

    return {
      status: 400,
      message: 'Adresse e-mail invalide.',
      code: 'INVALID_RECIPIENT'
    };

  }

  if (
    Object.hasOwn(body, 'doNotContact') &&
    typeof body.doNotContact !== 'boolean'
  ) {

    return {
      status: 400,
      message:
        'La valeur de l’opposition à la prospection est invalide.'
    };

  }

  return null;

}

// ==========================================
// GESTION DES ERREURS
// ==========================================

function handleError(error, res, next) {

  if (
    error.original?.code === 'SQLITE_BUSY' ||
    error.parent?.code === 'SQLITE_BUSY'
  ) {

    return res.status(503).json({
      message:
        'La base de données est occupée. Vérifiez les informations avant de réessayer.'
    });

  }

  if (
    error.status === 400 ||
    error.status === 409
  ) {

    return res.status(error.status).json({
      message: error.message,
      code: error.code
    });

  }

  return next(error);

}

function sendClientResult(res, result) {

  if (result.status >= 400) {

    return res.status(result.status).json({
      message: result.message,
      code: result.code
    });

  }

  return res.status(result.status).json(
    result.client
  );

}

// ==========================================
// PROTECTION DES ABONNEMENTS
// ==========================================

async function countActiveSubscriptions(
  clientId,
  transaction
) {

  return Subscription.count({
    where: {
      clientId,
      status: 'Actif'
    },
    transaction
  });

}

async function countOpenSubscriptions(
  clientId,
  transaction
) {

  return Subscription.count({
    where: {
      clientId,
      status: {
        [Op.in]: [
          'À venir',
          'Actif',
          'Suspendu'
        ]
      }
    },
    transaction
  });

}

// ==========================================
// PROTECTION DES DEVIS
// ==========================================

async function countConflictingQuotes(
  prospectId,
  transaction
) {

  return Quote.count({
    where: {
      prospectId,
      clientId: {
        [Op.ne]: null
      }
    },
    transaction
  });

}

// ==========================================
// HISTORIQUE DES OPPOSITIONS
// ==========================================

async function cancelProtectedFollowUps(
  email,
  transaction,
  prospectId = null,
  clientId = null
) {

  const address =
    contactService.normalizeEmail(email);

  if (
    !address &&
    prospectId == null &&
    clientId == null
  ) {
    return 0;
  }

  const matches =
    await contactService.findMatchingProspects({

      recipient: address,

      prospectId,

      clientId,

      transaction

    });

  let count = 0;

  for (const match of matches) {

    const prospect = await Prospect.findByPk(

      match.id,

      { transaction }

    );

    if (!prospect?.nextFollowUp) {
      continue;
    }

    const previousFollowUp =
      prospect.nextFollowUp;

    await prospect.update({

      nextFollowUp: null

    }, { transaction });

    const linkedClient = await Client.findOne({

      where: {
        prospectId: prospect.id
      },

      transaction

    });

    await Interaction.create({

      prospectId: prospect.id,

      clientId: linkedClient?.id ?? null,

      type: 'follow_up',

      subject: 'Relance annulée automatiquement',

      content:
        `La relance prévue le ${previousFollowUp} a été annulée en raison d’une opposition à la prospection.`

    }, { transaction });

    count++;

  }

  return count;

}

// ==========================================
// DÉTERMINER LA PROTECTION D'UN CLIENT
// ==========================================

async function resolveClientOpposition({

  client = null,

  nextEmail,

  requestedOpposition = false,

  transaction

}) {

  if (
    requestedOpposition === true ||
    client?.doNotContact === true
  ) {

    return true;

  }

  const previousBlocked =
    await contactService.isContactBlocked({

      recipient: client?.email || '',

      prospectId: client?.prospectId ?? null,

      clientId: client?.id ?? null,

      transaction

    });

  if (previousBlocked) {
    return true;
  }

  return contactService.isContactBlocked({

    recipient: nextEmail,

    prospectId: client?.prospectId ?? null,

    clientId: client?.id ?? null,

    transaction

  });

}

// ==========================================
// CONSERVATION DURABLE DES OPPOSITIONS
// ==========================================

async function persistClientOpposition({

  client,

  previousEmail = '',

  previousOpposition = false,

  transaction

}) {

  if (!client.doNotContact) {
    return false;
  }

  const oldAddress =
    contactService.normalizeEmail(previousEmail);

  const newAddress =
    contactService.normalizeEmail(client.email);

  const addresses = new Set([

    oldAddress,

    newAddress

  ]);

  // Conserver également l'opposition
  // sur le prospect directement associé.

  let linkedProspect = null;

  if (client.prospectId != null) {

    linkedProspect = await Prospect.findByPk(

      client.prospectId,

      { transaction }

    );

    if (linkedProspect) {

      addresses.add(
        contactService.normalizeEmail(
          linkedProspect.email
        )
      );

    }

  }

  addresses.delete('');

  // Enregistrer toutes les adresses avant
  // d'annuler les relances correspondantes.

  for (const email of addresses) {

    await contactService.registerSuppression({

      email,

      transaction

    });

  }

  for (const email of addresses) {

    await cancelProtectedFollowUps(

      email,

      transaction

    );

  }

  // Annuler également les relances associées
  // aux identifiants, même sans adresse email.

  await cancelProtectedFollowUps(

    '',

    transaction,

    client.prospectId,

    client.id

  );

  if (linkedProspect) {

    await linkedProspect.update({

      doNotContact: true,

      nextFollowUp: null

    }, { transaction });

  }

  // Historique de l'activation.

  if (!previousOpposition) {

    await Interaction.create({

      prospectId: client.prospectId ?? null,

      clientId: client.id,

      type: 'note',

      subject: 'Prospection bloquée',

      content:
        'Ce client possède une opposition à la prospection. Les envois commerciaux et les relances sont bloqués.'

    }, { transaction });

  }

  // Historique du changement d'adresse.

  if (
    previousOpposition &&
    oldAddress !== newAddress
  ) {

    await Interaction.create({

      prospectId: client.prospectId ?? null,

      clientId: client.id,

      type: 'note',

      subject:
        'Opposition à la prospection conservée',

      content: newAddress

        ? 'L’adresse e-mail a été modifiée. Les anciennes et nouvelles adresses restent protégées.'

        : 'L’adresse e-mail a été retirée. L’opposition reste active sur la fiche client et dans le registre.'

    }, { transaction });

  }

  return true;

}

// ==========================================
// LISTE DES CLIENTS
// ==========================================

exports.findAll = async (req, res, next) => {

  try {

    const clients = await Client.findAll({

      order: [['name', 'ASC']]

    });

    return res.json(clients);

  } catch (error) {

    return next(error);

  }

};

// ==========================================
// CONSULTATION D'UN CLIENT
// ==========================================

exports.findOne = async (req, res, next) => {

  try {

    const client = await Client.findByPk(

      req.params.id,

      {
        include: [
          {
            model: Prospect,
            as: 'prospect'
          }
        ]
      }

    );

    if (!client) {

      return res.status(404).json({
        message: 'Client introuvable.'
      });

    }

    return res.json(client);

  } catch (error) {

    return next(error);

  }

};

// ==========================================
// CRÉATION MANUELLE D'UN CLIENT
// ==========================================

exports.create = async (req, res, next) => {

  try {

    const validationError =
      validateBody(req.body);

    if (validationError) {

      return sendClientResult(
        res,
        validationError
      );

    }

    const data = sanitizeData(req.body);

    if (!isValidName(data.name)) {

      return res.status(400).json({
        message: 'Le nom du client est obligatoire.'
      });

    }

    if (
      Object.hasOwn(data, 'status') &&
      !editableStatuses.includes(data.status)
    ) {

      return res.status(400).json({
        message:
          'Un nouveau client doit être actif ou inactif.'
      });

    }

    const client = await sequelize.transaction(

      transactionOptions,

      async transaction => {

        data.doNotContact =
          await resolveClientOpposition({

            nextEmail: data.email || '',

            requestedOpposition:
              data.doNotContact === true,

            transaction

          });

        const created = await Client.create(

          data,

          { transaction }

        );

        await persistClientOpposition({

          client: created,

          transaction

        });

        return created;

      }

    );

    return res.status(201).json(client);

  } catch (error) {

    return handleError(error, res, next);

  }

};

// ==========================================
// MODIFICATION OU RÉACTIVATION
// ==========================================

exports.update = async (req, res, next) => {

  try {

    const validationError =
      validateBody(req.body);

    if (validationError) {

      return sendClientResult(
        res,
        validationError
      );

    }

    const data = sanitizeData(req.body);

    const result = await sequelize.transaction(

      transactionOptions,

      async transaction => {

        const client = await Client.findByPk(

          req.params.id,

          { transaction }

        );

        if (!client) {

          return {
            status: 404,
            message: 'Client introuvable.'
          };

        }

        // ====================================
        // CLIENT ARCHIVÉ
        // ====================================

        if (client.status === 'Archivé') {

          const fields = Object.keys(req.body);

          const isReactivation =

            fields.length === 1 &&

            fields[0] === 'status' &&

            data.status === 'Actif';

          const isOppositionActivation =

            fields.length === 1 &&

            fields[0] === 'doNotContact' &&

            data.doNotContact === true;

          if (
            !isReactivation &&
            !isOppositionActivation
          ) {

            return {
              status: 409,
              message:
                'Ce client est archivé. Réactivez-le avant de modifier ses informations.'
            };

          }

        }

        if (Object.keys(data).length === 0) {

          return {
            status: 400,
            message:
              'Aucune information à modifier.'
          };

        }

        if (
          Object.hasOwn(data, 'name') &&
          !isValidName(data.name)
        ) {

          return {
            status: 400,
            message:
              'Le nom du client est obligatoire.'
          };

        }

        if (data.status === 'Archivé') {

          return {
            status: 409,
            message:
              'Utilisez la procédure d’archivage pour archiver ce client.'
          };

        }

        if (
          Object.hasOwn(data, 'status') &&
          !editableStatuses.includes(data.status)
        ) {

          return {
            status: 400,
            message:
              'Le statut du client est invalide.'
          };

        }

        // ====================================
        // PROTECTION DES ABONNEMENTS
        // ====================================

        if (data.status === 'Inactif') {

          const activeSubscriptions =
            await countActiveSubscriptions(

              client.id,

              transaction

            );

          if (activeSubscriptions > 0) {

            return {
              status: 409,
              message:
                `Ce client possède ${activeSubscriptions} abonnement(s) actif(s). Suspendez ou résiliez ses abonnements avant de le désactiver.`
            };

          }

        }

        // ====================================
        // CONSERVATION DES OPPOSITIONS
        // ====================================

        const previousEmail =
          client.email || '';

        const previousOpposition =
          Boolean(client.doNotContact);

        const nextEmail =
          Object.hasOwn(data, 'email')
            ? data.email
            : previousEmail;

        const effectiveOpposition =
          await resolveClientOpposition({

            client,

            nextEmail,

            requestedOpposition:
              data.doNotContact === true,

            transaction

          });

        // Interdire la levée d'une opposition
        // depuis un formulaire classique.

        if (
          data.doNotContact === false &&
          effectiveOpposition
        ) {

          return {

            status: 409,

            code: 'CONTACT_BLOCKED',

            message:
              'Une opposition à la prospection ne peut pas être levée depuis cette fiche.'

          };

        }

        data.doNotContact =
          effectiveOpposition;

        // Enregistrer la fiche puis conserver
        // toutes les protections dans la même
        // transaction.

        await client.update(

          data,

          { transaction }

        );

        await persistClientOpposition({

          client,

          previousEmail,

          previousOpposition,

          transaction

        });

        return {
          status: 200,
          client
        };

      }

    );

    return sendClientResult(res, result);

  } catch (error) {

    return handleError(error, res, next);

  }

};

// ==========================================
// ARCHIVAGE D'UN CLIENT
// ==========================================

exports.archive = async (req, res, next) => {

  try {

    const result = await sequelize.transaction(

      transactionOptions,

      async transaction => {

        const client = await Client.findByPk(

          req.params.id,

          { transaction }

        );

        if (!client) {

          return {
            status: 404,
            message: 'Client introuvable.'
          };

        }

        if (client.status === 'Archivé') {

          return {
            status: 409,
            message:
              'Ce client est déjà archivé.'
          };

        }

        const openSubscriptions =
          await countOpenSubscriptions(

            client.id,

            transaction

          );

        if (openSubscriptions > 0) {

          return {
            status: 409,
            message:
              `Ce client possède ${openSubscriptions} abonnement(s) non résilié(s). Résiliez ses abonnements avant de l’archiver.`
          };

        }

        const previousOpposition =
          Boolean(client.doNotContact);

        const effectiveOpposition =
          await resolveClientOpposition({

            client,

            nextEmail: client.email,

            transaction

          });

        await client.update({

          status: 'Archivé',

          doNotContact: effectiveOpposition

        }, { transaction });

        await persistClientOpposition({

          client,

          previousEmail: client.email,

          previousOpposition,

          transaction

        });

        return {
          status: 200,
          client
        };

      }

    );

    return sendClientResult(res, result);

  } catch (error) {

    return handleError(error, res, next);

  }

};

// ==========================================
// CONVERSION D'UN PROSPECT EN CLIENT
// ==========================================

exports.convertProspect = async (req, res, next) => {

  try {

    const result = await sequelize.transaction(

      transactionOptions,

      async transaction => {

        // 1. Récupérer le prospect.

        const prospect = await Prospect.findByPk(

          req.params.prospectId,

          { transaction }

        );

        if (!prospect) {

          return {
            status: 404,
            message: 'Prospect introuvable.'
          };

        }

        // 2. Vérifier la conversion existante.

        const existingClient = await Client.findOne({

          where: {
            prospectId: prospect.id
          },

          transaction

        });

        if (existingClient) {

          return {
            status: 409,
            message:
              'Ce prospect est déjà un client.',
            client: existingClient
          };

        }

        // 3. Protection des prospects perdus.

        if (prospect.status === 'Perdu') {

          return {
            status: 409,
            code: 'PROSPECT_LOST',
            message:
              'Ce prospect est perdu. Réactive-le avant de le convertir en client.'
          };

        }

        // 4. Vérifier les devis existants.

        const conflictingQuotes =
          await countConflictingQuotes(

            prospect.id,

            transaction

          );

        if (conflictingQuotes > 0) {

          return {
            status: 409,
            message:
              `Impossible de convertir ce prospect : ${conflictingQuotes} devis sont déjà associés à un autre client.`
          };

        }

        // 5. Récupérer les oppositions.

        const contactBlocked =

          Boolean(prospect.doNotContact) ||

          await contactService.isContactBlocked({

            recipient: prospect.email,

            prospectId: prospect.id,

            transaction

          });

        // 6. Créer la fiche client.

        const client = await Client.create({

          prospectId: prospect.id,

          name: prospect.name,

          email: prospect.email || '',

          phone: prospect.phone || '',

          website: prospect.website || '',

          city: prospect.location || '',

          notes: prospect.notes || '',

          status: 'Actif',

          doNotContact: contactBlocked

        }, { transaction });

        // 7. Rattacher les emails.

        const [emailsCount] = await Email.update({

          clientId: client.id

        }, {

          where: {
            prospectId: prospect.id,
            clientId: null
          },

          silent: true,

          transaction

        });

        // 8. Rattacher les brouillons.

        const [draftsCount] = await Draft.update({

          clientId: client.id

        }, {

          where: {
            prospectId: prospect.id,
            clientId: null
          },

          silent: true,

          transaction

        });

        await Draft.update({

          mode: 'client'

        }, {

          where: {
            prospectId: prospect.id,
            clientId: client.id,
            mode: 'prospect'
          },

          silent: true,

          transaction

        });

        // 9. Rattacher les interactions.

        const [interactionsCount] =
          await Interaction.update({

            clientId: client.id

          }, {

            where: {
              prospectId: prospect.id,
              clientId: null
            },

            silent: true,

            transaction

          });

        // 10. Rattacher les devis.

        const [quotesCount] = await Quote.update({

          clientId: client.id

        }, {

          where: {
            prospectId: prospect.id,
            clientId: null
          },

          fields: ['clientId'],

          silent: true,

          transaction

        });

        // 11. Mettre à jour le prospect.

        const previousStatus =
          prospect.status;

        const previousFollowUp =
          prospect.nextFollowUp;

        await prospect.update({

          status: 'Client',

          nextFollowUp: null,

          lostReason: null,

          lostAt: null,

          doNotContact:
            prospect.doNotContact || contactBlocked

        }, { transaction });

        // 12. Enregistrer la conversion.

        await Interaction.create({

          prospectId: prospect.id,

          clientId: client.id,

          type: 'note',

          subject: 'Conversion en client',

          content:
            'Le prospect a été converti en client.'

        }, { transaction });

        // 13. Enregistrer le changement de statut.

        if (previousStatus !== 'Client') {

          await Interaction.create({

            prospectId: prospect.id,

            clientId: client.id,

            type: 'status_change',

            subject: 'Changement de statut',

            content:
              `${previousStatus} → Client`

          }, { transaction });

        }

        // 14. Enregistrer la fin des relances.

        if (previousFollowUp) {

          await Interaction.create({

            prospectId: prospect.id,

            clientId: client.id,

            type: 'follow_up',

            subject: 'Relance retirée',

            content:
              `La relance prévue le ${previousFollowUp} a été retirée suite à la conversion en client.`

          }, { transaction });

        }

        // 15. Conserver les oppositions.

        if (contactBlocked) {

          await persistClientOpposition({

            client,

            previousEmail: prospect.email,

            previousOpposition: true,

            transaction

          });

          await Interaction.create({

            prospectId: prospect.id,

            clientId: client.id,

            type: 'note',

            subject:
              'Opposition à la prospection conservée',

            content:
              'La conversion en client ne lève pas l’opposition à la prospection. Les protections de contact restent actives.'

          }, { transaction });

        }

        // 16. Retourner le résultat.

        return {

          status: 201,

          client,

          contactBlocked,

          transferred: {

            emails: emailsCount,

            drafts: draftsCount,

            interactions: interactionsCount,

            quotes: quotesCount

          }

        };

      }

    );

    return res.status(result.status).json(result);

  } catch (error) {

    if (
      error.name ===
      'SequelizeUniqueConstraintError'
    ) {

      return res.status(409).json({

        message:
          'Un conflit de données empêche la conversion du prospect.'

      });

    }

    return handleError(error, res, next);

  }

};
