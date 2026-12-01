
const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 465),
  secure: process.env.SMTP_SECURE === 'true',

  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASSWORD
  },

  connectionTimeout: 10000,
  greetingTimeout: 10000,
  socketTimeout: 30000
});

// Génération du message MIME

const mimeTransporter = nodemailer.createTransport({
  streamTransport: true,
  buffer: true,
  newline: 'windows'
});

// Création d'une erreur de messagerie

function createMailError(message, status, code) {

  const error = new Error(message);

  error.status = status;
  error.code = code;

  return error;

}

// Normalisation d'une adresse email

function normalizeEmail(value) {

  if (typeof value !== 'string') {
    return '';
  }

  return value.trim().toLowerCase();

}

// Validation stricte d'une adresse unique

function isValidEmail(value) {

  if (typeof value !== 'string') {
    return false;
  }

  // Refuser les caractères de contrôle

  if (/[\x00-\x1F\x7F]/.test(value)) {
    return false;
  }

  const email = normalizeEmail(value);

  if (!email || email.length > 254) {
    return false;
  }

  const parts = email.split('@');

  if (parts.length !== 2) {
    return false;
  }

  const [localPart, domain] = parts;

  if (
    !localPart ||
    localPart.length > 64 ||
    !domain ||
    domain.length > 253
  ) {
    return false;
  }

  // Partie locale : format dot-atom ASCII

  const localPattern =
    /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;

  if (!localPattern.test(localPart)) {
    return false;
  }

  // Domaine : au moins deux labels DNS valides

  const labels = domain.split('.');

  if (labels.length < 2) {
    return false;
  }

  const domainPattern =
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

  if (
    !labels.every(label =>
      domainPattern.test(label)
    )
  ) {
    return false;
  }

  return true;

}

// Vérification SMTP

async function verifyConnection() {

  await transporter.verify();

  return true;

}

// Envoi d'un message

async function sendMail({
  to,
  subject,
  text,
  html,
  inReplyTo,
  references
}) {

  // Vérifier la configuration SMTP

  if (
    !process.env.SMTP_USER ||
    !process.env.SMTP_PASSWORD
  ) {

    throw createMailError(
      'Messagerie SMTP non configurée.',
      503,
      'SMTP_NOT_CONFIGURED'
    );

  }

  // Vérifier le destinataire avant génération MIME

  if (!isValidEmail(to)) {

    throw createMailError(
      'Adresse email du destinataire invalide.',
      400,
      'INVALID_RECIPIENT'
    );

  }

  const recipient = normalizeEmail(to);

  // Générer le message MIME une seule fois

  const generated = await mimeTransporter.sendMail({

    from: {
      name: process.env.SMTP_FROM_NAME || 'MargeWeb',
      address: process.env.SMTP_USER
    },

    to: {
      address: recipient
    },

    subject,
    text,
    html,
    inReplyTo,
    references

  });

  // Vérifier le destinataire réellement interprété
  // par Nodemailer avant tout envoi SMTP

  const envelopeRecipients = generated.envelope?.to;

  if (
    !Array.isArray(envelopeRecipients) ||
    envelopeRecipients.length !== 1 ||
    !isValidEmail(envelopeRecipients[0]) ||
    normalizeEmail(envelopeRecipients[0]) !== recipient
  ) {

    throw createMailError(
      'Le destinataire SMTP ne correspond pas au destinataire attendu.',
      400,
      'RECIPIENT_MISMATCH'
    );

  }

  // Envoyer le message MIME via SMTP

  const result = await transporter.sendMail({

    envelope: generated.envelope,

    raw: generated.message

  });

  // Retourner également le message original
  // pour son enregistrement dans Envoyés

  return {

    ...result,

    messageId: generated.messageId,

    raw: generated.message

  };

}

module.exports = {
  verifyConnection,
  sendMail,
  normalizeEmail,
  isValidEmail
};
