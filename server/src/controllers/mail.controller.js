
const {
  sequelize,
  Prospect,
  Client,
  Interaction,
  Email
} = require('../models');

const mailService = require('../services/mail.service');
const imapService = require('../services/imap.service');

const prospectContactService = require(
  '../services/prospect-contact.service'
);

// ==========================================
// VALIDATION
// ==========================================

function normalizeEmail(email) {

  return prospectContactService.normalizeEmail(email);

}

function isValidEmail(email) {

  return prospectContactService.isValidEmail(email);

}

function isValidContent(subject, content) {

  return (
    typeof subject === 'string' &&
    typeof content === 'string' &&
    subject.trim().length > 0 &&
    content.trim().length > 0 &&
    subject.length <= 255 &&
    !/[\x00-\x1F\x7F]/.test(subject)
  );

}

function invalidRecipient(res) {

  return res.status(400).json({

    message: 'Adresse e-mail invalide.',

    code: 'INVALID_RECIPIENT'

  });

}

// ==========================================
// RECHERCHE DES CORRESPONDANTS
// ==========================================

async function findContactByEmail(email) {

  const address = normalizeEmail(email);

  if (!address) {
    return null;
  }

  const ownAddresses = new Set([

    normalizeEmail(process.env.SMTP_USER),

    normalizeEmail(process.env.IMAP_USER)

  ]);

  if (ownAddresses.has(address)) {
    return null;
  }

  const [prospects, clients] = await Promise.all([

    Prospect.findAll(),

    Client.findAll()

  ]);

  const clientsByProspect = new Map();

  for (const client of clients) {

    if (client.prospectId != null) {

      clientsByProspect.set(

        client.prospectId,

        client

      );

    }

  }

  const matches = new Map();

  // Rechercher parmi les prospects.

  for (const prospect of prospects) {

    if (normalizeEmail(prospect.email) !== address) {
      continue;
    }

    const linkedClient =
      clientsByProspect.get(prospect.id);

    if (linkedClient) {

      matches.set(`client:${linkedClient.id}`, {

        prospectId: prospect.id,

        clientId: linkedClient.id

      });

    } else {

      matches.set(`prospect:${prospect.id}`, {

        prospectId: prospect.id,

        clientId: null

      });

    }

  }

  // Rechercher parmi les clients.

  for (const client of clients) {

    if (normalizeEmail(client.email) !== address) {
      continue;
    }

    matches.set(`client:${client.id}`, {

      prospectId: client.prospectId ?? null,

      clientId: client.id

    });

  }

  // Ne pas rattacher automatiquement
  // un message à un correspondant ambigu.

  return matches.size === 1
    ? [...matches.values()][0]
    : null;

}

// ==========================================
// ENVOI, HISTORIQUE ET COPIE IMAP
// ==========================================

async function sendAndRecord({

  recipient,

  subject,

  content,

  contact,

  originalEmail = null,

  confirmLostReply = false,

  res

}) {

  // Valider l'adresse brute avant normalisation.

  if (!isValidEmail(recipient)) {

    return invalidRecipient(res);

  }

  if (!isValidContent(subject, content)) {

    return res.status(400).json({

      message:
        'Le sujet ou le contenu est invalide.'

    });

  }

  const address = normalizeEmail(recipient);

  const cleanSubject = subject.trim();

  const cleanContent = content.trim();

  // ========================================
  // VALIDATION COMMERCIALE
  // ========================================

  const contactPermission =
  await prospectContactService.assertCanSend({

    recipient: address,

    prospectId:
      contact?.prospectId ?? null,

    clientId:
      contact?.clientId ?? null,

    originalEmail,

    confirmLostReply:
      confirmLostReply === true

  });

  // Vérifier l'identifiant du message original.

  const messageId = originalEmail?.messageId;

  const validMessageId =

    typeof messageId === 'string' &&

    /^<[^<>\s\x00-\x1F\x7F]+>$/.test(messageId);

  // ========================================
  // 1. ENVOI SMTP
  // ========================================

  const result = await mailService.sendMail({

    to: address,

    subject: cleanSubject,

    text: cleanContent,

    inReplyTo: validMessageId
      ? messageId
      : undefined,

    references: validMessageId
      ? [messageId]
      : undefined

  });

  if (!result.accepted?.length) {

    return res.status(502).json({

      message:
        'Le serveur SMTP a refusé le destinataire.'

    });

  }

  // Le message a été accepté par SMTP.
  // Une erreur d'historique ou d'archivage
  // ne doit pas provoquer un nouvel envoi.

  let interaction = null;

  let sentSaved = false;

  const warnings = [];

  // ========================================
  // 2. HISTORIQUE COMMERCIAL
  // ========================================

  try {

    if (contact) {

      interaction = await sequelize.transaction(

        async transaction => {

          let prospectId =
            contact.prospectId ?? null;

          let clientId =
            contact.clientId ?? null;

          // Vérifier si le prospect a été converti
          // pendant l'envoi du message.

          if (
            prospectId != null &&
            clientId == null
          ) {

            const linkedClient =
              await Client.findOne({

                where: {
                  prospectId
                },

                transaction

              });

            if (linkedClient) {

              clientId = linkedClient.id;

            }

          }

          const occurredAt = new Date();

          const emailInteraction =
            await Interaction.create({

              prospectId,

              clientId,

              type: 'email_sent',

              subject: cleanSubject,

              content: cleanContent,

              occurredAt

            }, { transaction });

          // ====================================
          // TRAÇABILITÉ DES RÉPONSES AUX REFUS
          // ====================================

          if (contactPermission.lostReply) {

            await Interaction.create({

              prospectId,

              clientId,

              type: 'note',

              subject:
                'Réponse manuelle à un prospect perdu',

              content:
                'Une réponse à un message reçu a été envoyée après confirmation manuelle de son caractère non commercial.',

              occurredAt

            }, { transaction });

          }

          return emailInteraction;

        }

      );

    }

  } catch (historyError) {

    console.error(

      'Erreur d’enregistrement de l’historique :',

      historyError

    );

    warnings.push(

      'L’historique commercial n’a pas pu être enregistré.'

    );

  }

  // ========================================
  // 3. ENREGISTREMENT DANS ENVOYÉS
  // ========================================

  try {

    await imapService.appendSentMessage(

      result.raw

    );

    sentSaved = true;

  } catch (imapError) {

    console.error(

      'Erreur d’enregistrement dans Envoyés :',

      imapError

    );

    warnings.push(

      'La copie du message dans Envoyés n’a pas pu être confirmée.'

    );

  }

  // ========================================
  // 4. RETOURNER LE RÉSULTAT
  // ========================================

  if (warnings.length > 0) {

    return res.status(200).json({

      success: true,

      message:
        'E-mail accepté par le serveur SMTP.',

      warning:
        'E-mail accepté par SMTP. ' +
        warnings.join(' ') +
        ' Ne pas renvoyer ce message.',

      messageId: result.messageId,

      sentSaved,

      interaction

    });

  }

  return res.status(201).json({

    success: true,

    message:
      'E-mail envoyé et enregistré dans Envoyés.',

    messageId: result.messageId,

    sentSaved,

    interaction

  });

}

// ==========================================
// GESTION DES ERREURS
// ==========================================

function handleError(error, res, next) {

  const contactErrorCodes = [

    'CONTACT_BLOCKED',

    'PROSPECT_LOST',

    'LOST_REPLY_CONFIRMATION_REQUIRED'

  ];

  if (
    error.status === 409 &&
    contactErrorCodes.includes(error.code)
  ) {

    return res.status(409).json({

      message: error.message,

      code: error.code

    });

  }

  const recipientErrorCodes = [

    'INVALID_RECIPIENT',

    'RECIPIENT_MISMATCH'

  ];

  if (
    error.status === 400 &&
    recipientErrorCodes.includes(error.code)
  ) {

    return res.status(400).json({

      message: error.message,

      code: error.code

    });

  }

  if (error.status === 503) {

    return res.status(503).json({

      message: error.message,

      ...(error.code
        ? { code: error.code }
        : {})

    });

  }

  if (
    error.original?.code === 'SQLITE_BUSY' ||
    error.parent?.code === 'SQLITE_BUSY'
  ) {

    return res.status(503).json({

      message:
        'La base de données est occupée. Vérifie le dossier Envoyés avant de réessayer.'

    });

  }

  return next(error);

}

// ==========================================
// ENVOI DEPUIS UN PROSPECT
// ==========================================

exports.sendToProspect = async (req, res, next) => {

  try {

    const prospect = await Prospect.findByPk(

      req.params.id

    );

    if (!prospect) {

      return res.status(404).json({

        message: 'Prospect introuvable.'

      });

    }

    const linkedClient = await Client.findOne({

      where: {

        prospectId: prospect.id

      }

    });

    if (linkedClient) {

      return res.status(409).json({

        message:
          'Ce prospect est devenu client. Utilise sa fiche client pour envoyer un message.',

        clientId: linkedClient.id

      });

    }

    if (!normalizeEmail(prospect.email)) {

      return res.status(400).json({

        message:
          'Ce prospect ne possède pas d’adresse e-mail.',

        code: 'INVALID_RECIPIENT'

      });

    }

    const { subject, content } = req.body || {};

    return await sendAndRecord({

      // Conserver l'adresse brute pour validation.

      recipient: prospect.email,

      subject,

      content,

      contact: {

        prospectId: prospect.id,

        clientId: null

      },

      res

    });

  } catch (error) {

    return handleError(error, res, next);

  }

};

// ==========================================
// ENVOI DEPUIS UN CLIENT
// ==========================================

exports.sendToClient = async (req, res, next) => {

  try {

    const client = await Client.findByPk(

      req.params.id

    );

    if (!client) {

      return res.status(404).json({

        message: 'Client introuvable.'

      });

    }

    if (client.status === 'Archivé') {

      return res.status(409).json({

        message:
          'Ce client est archivé. Réactive-le avant de lui envoyer un message.'

      });

    }

    if (!normalizeEmail(client.email)) {

      return res.status(400).json({

        message:
          'Ce client ne possède pas d’adresse e-mail.',

        code: 'INVALID_RECIPIENT'

      });

    }

    const { subject, content } = req.body || {};

    return await sendAndRecord({

      recipient: client.email,

      subject,

      content,

      contact: {

        prospectId: client.prospectId ?? null,

        clientId: client.id

      },

      res

    });

  } catch (error) {

    return handleError(error, res, next);

  }

};

// ==========================================
// NOUVEAU MESSAGE OU TRANSFERT
// ==========================================

exports.sendNew = async (req, res, next) => {

  try {

    const {

      to,

      subject,

      content

    } = req.body || {};

    // Ne pas nettoyer l'adresse avant
    // d'avoir vérifié les caractères interdits.

    if (!isValidEmail(to)) {

      return invalidRecipient(res);

    }

    const contact = await findContactByEmail(to);

    return await sendAndRecord({

      recipient: to,

      subject,

      content,

      contact,

      res

    });

  } catch (error) {

    return handleError(error, res, next);

  }

};

// ==========================================
// RÉPONDRE À UN MESSAGE
// ==========================================

exports.reply = async (req, res, next) => {

  try {

    const email = await Email.findByPk(

      req.params.id

    );

    if (!email || email.folder !== 'INBOX') {

      return res.status(404).json({

        message: 'Message reçu introuvable.'

      });

    }

    const {

      subject,

      content,

      confirmLostReply = false

    } = req.body || {};

    if (typeof confirmLostReply !== 'boolean') {

      return res.status(400).json({

        message:
          'La confirmation de réponse est invalide.'

      });

    }

    const recipient = email.fromEmail;

    if (!isValidEmail(recipient)) {

      return invalidRecipient(res);

    }

    let contact = null;

    // Conserver en priorité les associations
    // du message d'origine.

    if (
      email.prospectId != null ||
      email.clientId != null
    ) {

      contact = {

        prospectId: email.prospectId ?? null,

        clientId: email.clientId ?? null

      };

    } else {

      contact = await findContactByEmail(

        recipient

      );

    }

    return await sendAndRecord({

      recipient,

      subject,

      content,

      contact,

      originalEmail: email,

      confirmLostReply,

      res

    });

  } catch (error) {

    return handleError(error, res, next);

  }

};
