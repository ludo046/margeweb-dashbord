const {
  randomBytes,
  scrypt,
  timingSafeEqual
} = require('node:crypto');

const { promisify } = require('node:util');

const scryptAsync = promisify(scrypt);

// ==========================================
// CONFIGURATION
// ==========================================

const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 128;
const PASSWORD_MAX_BYTES = 512;

const SALT_LENGTH = 32;
const KEY_LENGTH = 64;

const HASH_VERSION = 'v1';

const SCRYPT_OPTIONS = {

  N: 131072,

  r: 8,

  p: 1,

  maxmem: 256 * 1024 * 1024

};

// ==========================================
// VALIDATION DU MOT DE PASSE
// ==========================================

function validatePassword(password) {

  if (typeof password !== 'string') {

    throw new Error(
      'Le mot de passe doit être une chaîne de caractères.'
    );

  }

  const length = Array.from(password).length;

  if (length < PASSWORD_MIN_LENGTH) {

    throw new Error(
      `Le mot de passe doit contenir au moins ${PASSWORD_MIN_LENGTH} caractères.`
    );

  }

  if (
    length > PASSWORD_MAX_LENGTH ||
    Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES
  ) {

    throw new Error(
      'Le mot de passe est trop long.'
    );

  }

  if (!password.trim()) {

    throw new Error(
      'Le mot de passe ne peut pas être vide.'
    );

  }

  return true;

}

// ==========================================
// HACHAGE DU MOT DE PASSE
// ==========================================

async function hashPassword(password) {

  validatePassword(password);

  const salt = randomBytes(SALT_LENGTH);

  const derivedKey = await scryptAsync(

    password,

    salt,

    KEY_LENGTH,

    SCRYPT_OPTIONS

  );

  return [

    'scrypt',

    HASH_VERSION,

    salt.toString('hex'),

    derivedKey.toString('hex')

  ].join('$');

}

// ==========================================
// VÉRIFICATION DU MOT DE PASSE
// ==========================================

async function verifyPassword(password, storedHash) {

  if (
    typeof password !== 'string' ||
    typeof storedHash !== 'string'
  ) {

    return false;

  }

  if (
    Array.from(password).length > PASSWORD_MAX_LENGTH ||
    Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES
  ) {

    return false;

  }

  const parts = storedHash.split('$');

  if (parts.length !== 4) {

    return false;

  }

  const [
    algorithm,
    version,
    saltHex,
    hashHex
  ] = parts;

  if (
    algorithm !== 'scrypt' ||
    version !== HASH_VERSION
  ) {

    return false;

  }

  if (
    !/^[a-f0-9]{64}$/i.test(saltHex) ||
    !/^[a-f0-9]{128}$/i.test(hashHex)
  ) {

    return false;

  }

  const salt = Buffer.from(saltHex, 'hex');

  const expectedKey = Buffer.from(hashHex, 'hex');

  const derivedKey = await scryptAsync(

    password,

    salt,

    KEY_LENGTH,

    SCRYPT_OPTIONS

  );

  if (derivedKey.length !== expectedKey.length) {

    return false;

  }

  return timingSafeEqual(
    derivedKey,
    expectedKey
  );

}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {

  PASSWORD_MIN_LENGTH,

  PASSWORD_MAX_LENGTH,

  validatePassword,

  hashPassword,

  verifyPassword

};