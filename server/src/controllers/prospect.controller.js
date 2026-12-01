
const {
  sequelize,
  Prospect,
  Interaction,
  Client
} = require('../models');

const { Transaction } = require('sequelize');

const contactService = require(
  '../services/prospect-contact.service'
);

// ==========================================
// CONSTANTES
// ==========================================

const allowedFields = [
  'name',
  'location',
  'email',
  'phone',
  'website',
  'status',
  'notes',
  'needs',
  'creationQuote',
  'monthlySubscription',
  'firstContact',
  'nextFollowUp',
  'lostReason',
  'doNotContact'
];

const allowedStatuses = [
  'À contacter',
  'Contacté',
  'À relancer',
  'En discussion',
  'Client',
  'Perdu'
];

const allowedLostReasons = [
  'Budget insuffisant',
  'Pas intéressé',
  'Prestataire existant',
  'Projet abandonné',
  'Absence de réponse',
  'Autre'
];

const transactionOptions = {
  type: Transaction.TYPES.IMMEDIATE
};

// ==========================================
// VALIDATION ET NETTOYAGE
// ==========================================

function isValidBody(body) {

  return (
    body !== null &&
    typeof body === 'object' &&
    !Array.isArray(body)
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

function sanitizeData(body) {

  const data = {};

  for (const field of allowedFields) {

    if (Object.hasOwn(body, field)) {
      data[field] = body[field];
    }

  }

  for (const field of [
    'firstContact',
    'nextFollowUp',
    'creationQuote',
    'monthlySubscription',
    'lostReason'
  ]) {

    if (data[field] === '') {
      data[field] = null;
    }

  }

  if (typeof data.name === 'string') {
    data.name = data.name.trim();
  }

  if (typeof data.email === 'string') {

    data.email =
      contactService.normalizeEmail(data.email);

  }

  if (typeof data.lostReason === 'string') {

    data.lostReason =
      data.lostReason.trim() || null;

  }

  return data;

}

// ==========================================
// GESTION DES RÉSULTATS ET ERREURS
// ==========================================

function failure(status, message, extra = {}) {

  return {
    status,
    message,
    ...extra
  };

}

function sendResult(res, result) {

  if (result.status === 204) {
    return res.status(204).send();
  }

  if (result.status >= 400) {

    return res.status(result.status).json({

      message: result.message,

      ...(result.code
        ? { code: result.code }
        : {}),

      ...(result.clientId != null
        ? { clientId: result.clientId }
        : {})

    });

  }

  return res.status(result.status).json(
    result.prospect
  );

}

function handleError(error, res, next) {

  if (
    error.status === 409 &&
    [
      'CONTACT_BLOCKED',
      'PROSPECT_LOST'
    ].includes(error.code)
  ) {

    return res.status(409).json({
      message: error.message,
      code: error.code
    });

  }

  if (
    error.status === 400 &&
    error.code === 'INVALID_RECIPIENT'
  ) {

    return res.status(400).json({
      message: error.message,
      code: error.code
    });

  }

  if (
    error.original?.code === 'SQLITE_BUSY' ||
    error.parent?.code === 'SQLITE_BUSY'
  ) {

    return res.status(503).json({
      message:
        'La base de données est occupée. Réessaie dans quelques instants.'
    });

  }

  return next(error);

}

// ==========================================
// RÈGLES MÉTIER
// ==========================================

function applyCommercialRules(
  data,
  prospect = null
) {

  const previousStatus =
    prospect?.status ?? null;

  const nextStatus =
    Object.hasOwn(data, 'status')
      ? data.status
      : prospect?.status ?? 'À contacter';

  if (!allowedStatuses.includes(nextStatus)) {

    return failure(
      400,
      'Le statut commercial est invalide.'
    );

  }

  // Validation centralisée des adresses.

  if (
    Object.hasOwn(data, 'email') &&
    !isValidOptionalEmail(data.email)
  ) {

    return failure(
      400,
      'L’adresse e-mail est invalide.',
      { code: 'INVALID_RECIPIENT' }
    );

  }

  // L'opposition doit être un booléen strict.

  if (
    Object.hasOwn(data, 'doNotContact') &&
    typeof data.doNotContact !== 'boolean'
  ) {

    return failure(
      400,
      'La valeur de l’opposition à la prospection est invalide.'
    );

  }

  // Une opposition ne peut pas être levée
  // depuis un formulaire classique.

  if (
    prospect?.doNotContact &&
    data.doNotContact === false
  ) {

    return failure(
      409,
      'Une opposition à la prospection ne peut pas être levée depuis cette fiche.',
      { code: 'CONTACT_BLOCKED' }
    );

  }

  if (
    Object.hasOwn(data, 'lostReason') &&
    data.lostReason !== null &&
    !allowedLostReasons.includes(data.lostReason)
  ) {

    return failure(
      400,
      'Le motif de perte est invalide.'
    );

  }

  const doNotContact =
    Object.hasOwn(data, 'doNotContact')
      ? data.doNotContact
      : prospect?.doNotContact ?? false;

  // ==========================================
  // PROSPECT PERDU
  // ==========================================

  if (nextStatus === 'Perdu') {

    const lostReason =
      Object.hasOwn(data, 'lostReason')
        ? data.lostReason
        : prospect?.lostReason ?? null;

    if (!allowedLostReasons.includes(lostReason)) {

      return failure(
        400,
        'Un motif de perte est obligatoire.'
      );

    }

    data.lostReason = lostReason;

    data.lostAt =
      previousStatus === 'Perdu' && prospect?.lostAt
        ? prospect.lostAt
        : new Date();

    data.nextFollowUp = null;

  } else {

    // ========================================
    // RÉACTIVATION
    // ========================================

    if (
      Object.hasOwn(data, 'lostReason') &&
      data.lostReason !== null
    ) {

      return failure(
        400,
        'Un motif de perte ne peut être renseigné que pour un prospect perdu.'
      );

    }

    data.lostReason = null;
    data.lostAt = null;

  }

  if (doNotContact) {
    data.nextFollowUp = null;
  }

  return null;

}

// ==========================================
// HISTORIQUE COMMERCIAL
// ==========================================

async function addHistory(
  prospectId,
  type,
  subject,
  content,
  transaction
) {

  return Interaction.create({

    prospectId,
    type,
    subject,
    content

  }, { transaction });

}

async function recordChanges(
  previous,
  prospect,
  transaction
) {

  // Changement de statut.

  if (previous.status !== prospect.status) {

    let content =
      'Statut commercial mis à jour.';

    if (prospect.status === 'Perdu') {

      content =
        `Prospect perdu. Motif : ${prospect.lostReason}.`;

    } else if (previous.status === 'Perdu') {

      content =
        'Prospect réactivé manuellement.' +
        ` Ancien motif de perte : ${previous.lostReason || 'Non renseigné'}.`;

    }

    await addHistory(

      prospect.id,

      'status_change',

      `${previous.status} → ${prospect.status}`,

      content,

      transaction

    );

  }

  // Modification du motif de perte.

  if (
    previous.status === 'Perdu' &&
    prospect.status === 'Perdu' &&
    previous.lostReason !== prospect.lostReason
  ) {

    await addHistory(

      prospect.id,

      'note',

      'Motif de perte modifié',

      `${previous.lostReason || 'Non renseigné'} → ${prospect.lostReason}`,

      transaction

    );

  }

  // Opposition à la prospection.

  if (
    !previous.doNotContact &&
    prospect.doNotContact
  ) {

    await addHistory(

      prospect.id,

      'note',

      'Prospection bloquée',

      'Ce prospect ne doit plus être contacté à des fins commerciales.',

      transaction

    );

  }

  // Modification de la date de relance.

  const previousFollowUp =
    previous.nextFollowUp || null;

  const currentFollowUp =
    prospect.nextFollowUp || null;

  if (previousFollowUp !== currentFollowUp) {

    let subject;
    let content;

    if (!previousFollowUp && currentFollowUp) {

      subject = 'Relance programmée';

      content =
        `Nouvelle relance prévue le ${currentFollowUp}.`;

    } else if (
      previousFollowUp &&
      currentFollowUp
    ) {

      subject = 'Relance reportée';

      content =
        `Date modifiée : ${previousFollowUp} → ${currentFollowUp}.`;

    } else {

      subject = 'Relance retirée';

      content =
        `La relance prévue le ${previousFollowUp} a été retirée.`;

      if (prospect.status === 'Perdu') {

        content +=
          ' Motif : prospect perdu.';

      } else if (prospect.doNotContact) {

        content +=
          ' Motif : opposition à la prospection.';

      }

    }

    await addHistory(

      prospect.id,

      'follow_up',

      subject,

      content,

      transaction

    );

  }

}

// ==========================================
// ANNULATION DES RELANCES DES DOUBLONS
// ==========================================

async function clearDuplicateFollowUps({

  email,

  excludedProspectId,

  reason,

  transaction

}) {

  const address =
    contactService.normalizeEmail(email);

  if (!address) {
    return;
  }

  const matches =
    await contactService.findMatchingProspects({

      recipient: address,

      transaction

    });

  for (const match of matches) {

    if (match.id === excludedProspectId) {
      continue;
    }

    const duplicate = await Prospect.findByPk(

      match.id,

      { transaction }

    );

    if (!duplicate?.nextFollowUp) {
      continue;
    }

    const previousDate =
      duplicate.nextFollowUp;

    await duplicate.update({

      nextFollowUp: null

    }, { transaction });

    await addHistory(

      duplicate.id,

      'follow_up',

      'Relance annulée automatiquement',

      `La relance prévue le ${previousDate} a été annulée. Motif : ${reason}.`,

      transaction

    );

  }

}

// ==========================================
// ENREGISTREMENT DURABLE DES OPPOSITIONS
// ==========================================

async function persistSuppression({

  prospect,

  previousEmail = null,

  transaction

}) {

  if (!prospect.doNotContact) {
    return;
  }

  const addresses = new Set([

    contactService.normalizeEmail(previousEmail),

    contactService.normalizeEmail(prospect.email)

  ]);

  addresses.delete('');

  for (const email of addresses) {

    await contactService.registerSuppression({

      email,

      transaction

    });

    await clearDuplicateFollowUps({

      email,

      excludedProspectId: prospect.id,

      reason:
        'Opposition à la prospection sur cette adresse e-mail',

      transaction

    });

  }

}

// ==========================================
// PROTECTION DES RELANCES
// ==========================================

async function enforceFollowUpProtection(
  prospect,
  transaction
) {

  if (!prospect.nextFollowUp) {
    return;
  }

  await contactService.assertCanFollowUp(

    prospect,

    transaction

  );

}

// ==========================================
// PROTECTION DES DOUBLONS PERDUS
// ==========================================

async function clearLostDuplicates(
  prospect,
  transaction
) {

  if (prospect.status !== 'Perdu') {
    return;
  }

  await clearDuplicateFollowUps({

    email: prospect.email,

    excludedProspectId: prospect.id,

    reason:
      'Un prospect perdu partage cette adresse e-mail',

    transaction

  });

}

// ==========================================
// RÉCUPÉRER TOUS LES PROSPECTS
// ==========================================

exports.findAll = async (req, res, next) => {

  try {

    const prospects = await Prospect.findAll({

      order: [['name', 'ASC']]

    });

    return res.json(prospects);

  } catch (error) {

    return handleError(error, res, next);

  }

};

// ==========================================
// RÉCUPÉRER UN PROSPECT
// ==========================================

exports.findOne = async (req, res, next) => {

  try {

    const prospect = await Prospect.findByPk(
      req.params.id
    );

    if (!prospect) {

      return res.status(404).json({
        message: 'Prospect introuvable.'
      });

    }

    return res.json(prospect);

  } catch (error) {

    return handleError(error, res, next);

  }

};

// ==========================================
// CRÉER UN PROSPECT
// ==========================================

exports.create = async (req, res, next) => {

  try {

    if (!isValidBody(req.body)) {

      return res.status(400).json({
        message:
          'Les données du prospect sont invalides.'
      });

    }

    // Vérifier l'adresse brute avant nettoyage.

    if (
      Object.hasOwn(req.body, 'email') &&
      !isValidOptionalEmail(req.body.email)
    ) {

      return res.status(400).json({
        message: 'L’adresse e-mail est invalide.',
        code: 'INVALID_RECIPIENT'
      });

    }

    const data = sanitizeData(req.body);

    if (
      typeof data.name !== 'string' ||
      !data.name.trim()
    ) {

      return res.status(400).json({
        message:
          'Le nom du prospect est obligatoire.'
      });

    }

    if (data.status === 'Client') {

      return res.status(409).json({
        message:
          'Un prospect doit être converti pour devenir client.'
      });

    }

    const validationError =
      applyCommercialRules(data);

    if (validationError) {

      return sendResult(res, validationError);

    }

    const prospect = await sequelize.transaction(

      transactionOptions,

      async transaction => {

        const created = await Prospect.create(

          data,

          { transaction }

        );

        await persistSuppression({

          prospect: created,

          transaction

        });

        await enforceFollowUpProtection(

          created,

          transaction

        );

        await clearLostDuplicates(

          created,

          transaction

        );

        if (created.status === 'Perdu') {

          await addHistory(

            created.id,

            'status_change',

            'Prospect créé au statut Perdu',

            `Motif : ${created.lostReason}.`,

            transaction

          );

        }

        if (created.doNotContact) {

          await addHistory(

            created.id,

            'note',

            'Prospection bloquée',

            'Ce prospect ne doit pas être contacté à des fins commerciales.',

            transaction

          );

        }

        return created;

      }

    );

    return res.status(201).json(prospect);

  } catch (error) {

    return handleError(error, res, next);

  }

};

// ==========================================
// MODIFIER UN PROSPECT
// ==========================================

exports.update = async (req, res, next) => {

  try {

    if (!isValidBody(req.body)) {

      return res.status(400).json({
        message:
          'Les données du prospect sont invalides.'
      });

    }

    // Vérifier l'adresse brute avant nettoyage.

    if (
      Object.hasOwn(req.body, 'email') &&
      !isValidOptionalEmail(req.body.email)
    ) {

      return res.status(400).json({
        message: 'L’adresse e-mail est invalide.',
        code: 'INVALID_RECIPIENT'
      });

    }

    const result = await sequelize.transaction(

      transactionOptions,

      async transaction => {

        const prospect = await Prospect.findByPk(

          req.params.id,

          { transaction }

        );

        if (!prospect) {

          return failure(
            404,
            'Prospect introuvable.'
          );

        }

        const linkedClient = await Client.findOne({

          where: {
            prospectId: prospect.id
          },

          transaction

        });

        if (linkedClient) {

          return failure(

            409,

            'Ce prospect a été converti en client. Sa fiche est désormais en lecture seule. Utilise la fiche client pour modifier ses informations.',

            { clientId: linkedClient.id }

          );

        }

        const changes = sanitizeData(req.body);

        if (Object.keys(changes).length === 0) {

          return failure(

            400,

            'Aucune information modifiable n’a été fournie.'

          );

        }

        if (
          Object.hasOwn(changes, 'name') &&
          (
            typeof changes.name !== 'string' ||
            !changes.name.trim()
          )
        ) {

          return failure(

            400,

            'Le nom du prospect est obligatoire.'

          );

        }

        if (
          changes.status === 'Client' &&
          prospect.status !== 'Client'
        ) {

          return failure(

            409,

            'Utilise la conversion en client pour modifier ce statut.'

          );

        }

        const previous = {

          email: prospect.email,

          status: prospect.status,

          nextFollowUp: prospect.nextFollowUp,

          lostReason: prospect.lostReason,

          lostAt: prospect.lostAt,

          doNotContact: prospect.doNotContact

        };

        const validationError =
          applyCommercialRules(

            changes,

            prospect

          );

        if (validationError) {
          return validationError;
        }

        await prospect.update(

          changes,

          { transaction }

        );

        // Conserver l'ancienne adresse même
        // lorsque l'opposition vient d'être activée.

        await persistSuppression({

          prospect,

          previousEmail: prospect.doNotContact
            ? previous.email
            : null,

          transaction

        });

        await enforceFollowUpProtection(

          prospect,

          transaction

        );

        await clearLostDuplicates(

          prospect,

          transaction

        );

        await recordChanges(

          previous,

          prospect,

          transaction

        );

        return {

          status: 200,

          prospect

        };

      }

    );

    return sendResult(res, result);

  } catch (error) {

    return handleError(error, res, next);

  }

};

// ==========================================
// TERMINER UNE RELANCE
// ==========================================

exports.completeFollowUp = async (
  req,
  res,
  next
) => {

  try {

    const result = await sequelize.transaction(

      transactionOptions,

      async transaction => {

        const prospect = await Prospect.findByPk(

          req.params.id,

          { transaction }

        );

        if (!prospect) {

          return failure(

            404,

            'Prospect introuvable.'

          );

        }

        const linkedClient = await Client.findOne({

          where: {
            prospectId: prospect.id
          },

          transaction

        });

        if (linkedClient) {

          return failure(

            409,

            'Ce prospect a été converti en client. Les relances de prospection ne sont plus disponibles.',

            { clientId: linkedClient.id }

          );

        }

        await contactService.assertCanFollowUp(

          prospect,

          transaction

        );

        if (!prospect.nextFollowUp) {

          return failure(

            409,

            'Aucune relance programmée.'

          );

        }

        const previousStatus =
          prospect.status;

        const previousDate =
          prospect.nextFollowUp;

        const newStatus = [

          'À contacter',

          'À relancer'

        ].includes(previousStatus)

          ? 'Contacté'

          : previousStatus;

        await prospect.update({

          nextFollowUp: null,

          status: newStatus

        }, { transaction });

        await addHistory(

          prospect.id,

          'follow_up',

          'Relance effectuée',

          `Relance initialement prévue le ${previousDate}.`,

          transaction

        );

        if (previousStatus !== newStatus) {

          await addHistory(

            prospect.id,

            'status_change',

            `${previousStatus} → ${newStatus}`,

            'Statut mis à jour après une relance.',

            transaction

          );

        }

        return {

          status: 200,

          prospect

        };

      }

    );

    return sendResult(res, result);

  } catch (error) {

    return handleError(error, res, next);

  }

};

// ==========================================
// SUPPRIMER UN PROSPECT
// ==========================================

exports.remove = async (req, res, next) => {

  try {

    const result = await sequelize.transaction(

      transactionOptions,

      async transaction => {

        const prospect = await Prospect.findByPk(

          req.params.id,

          { transaction }

        );

        if (!prospect) {

          return failure(

            404,

            'Prospect introuvable.'

          );

        }

        const linkedClient = await Client.findOne({

          where: {
            prospectId: prospect.id
          },

          transaction

        });

        if (linkedClient) {

          return failure(

            409,

            'Impossible de supprimer ce prospect : il a été converti en client. Son historique commercial doit être conservé.',

            { clientId: linkedClient.id }

          );

        }

        if (prospect.doNotContact) {

          return failure(

            409,

            'Ce prospect possède une opposition à la prospection. Sa suppression est bloquée afin de conserver cette information.',

            { code: 'CONTACT_BLOCKED' }

          );

        }

        await prospect.destroy({

          transaction

        });

        return {

          status: 204

        };

      }

    );

    return sendResult(res, result);

  } catch (error) {

    return handleError(error, res, next);

  }

};
