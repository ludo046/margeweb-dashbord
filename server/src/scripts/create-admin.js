const readline = require('node:readline/promises');
const { Writable } = require('node:stream');

const {
  sequelize,
  User
} = require('../models');

const {
  validatePassword,
  hashPassword
} = require('../services/auth.service');

// ==========================================
// SAISIE INTERACTIVE
// ==========================================

let muted = false;

const output = new Writable({

  write(chunk, encoding, callback) {

    if (!muted) {
      process.stdout.write(chunk, encoding);
    }

    callback();

  }

});

const rl = readline.createInterface({

  input: process.stdin,

  output,

  terminal: true,

  historySize: 0

});

async function askPassword(message) {

  process.stdout.write(message);

  muted = true;

  try {

    return await rl.question('');

  } finally {

    muted = false;

    process.stdout.write('\n');

  }

}

// ==========================================
// CRÉATION ADMINISTRATEUR
// ==========================================

async function createAdmin() {

  try {

    if (!process.stdin.isTTY || !process.stdout.isTTY) {

      throw new Error(
        'Ce script doit être exécuté dans un terminal interactif.'
      );

    }

    console.log('\n====================================');
    console.log(' MARGEWEB CRM — ADMINISTRATEUR');
    console.log('====================================\n');

    await sequelize.authenticate();

    console.log('Connexion SQLite réussie.');

    const existingUsers = await User.count();

    if (existingUsers > 0) {

      throw new Error(
        'Un compte utilisateur existe déjà. Création annulée.'
      );

    }

    // ======================================
    // INFORMATIONS UTILISATEUR
    // ======================================

    const name = (
      await rl.question('Nom complet : ')
    ).trim();

    if (!name || name.length > 100) {

      throw new Error(
        'Le nom doit contenir entre 1 et 100 caractères.'
      );

    }

    const email = (
      await rl.question('Adresse e-mail : ')
    ).trim().toLowerCase();

    if (
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {

      throw new Error(
        'Adresse e-mail invalide.'
      );

    }

    // ======================================
    // MOT DE PASSE
    // ======================================

    const password = await askPassword(
      'Mot de passe (12 caractères minimum) : '
    );

    validatePassword(password);

    const confirmation = await askPassword(
      'Confirmer le mot de passe : '
    );

    if (password !== confirmation) {

      throw new Error(
        'Les mots de passe ne correspondent pas.'
      );

    }

    console.log('\nCréation du compte en cours...');

    const passwordHash = await hashPassword(password);

    // ======================================
    // ENREGISTREMENT
    // ======================================

    const user = await sequelize.transaction({

      type: 'IMMEDIATE'

    }, async transaction => {

      const count = await User.count({
        transaction
      });

      if (count > 0) {

        throw new Error(
          'Un compte utilisateur existe déjà.'
        );

      }

      return User.create({

        name,

        email,

        passwordHash,

        role: 'admin',

        isActive: true,

        lastLoginAt: null

      }, {

        transaction

      });

    });

    console.log('\n====================================');
    console.log(' COMPTE ADMINISTRATEUR CRÉÉ');
    console.log('====================================');

    console.log(`ID : ${user.id}`);
    console.log(`Nom : ${user.name}`);
    console.log(`E-mail : ${user.email}`);
    console.log(`Rôle : ${user.role}`);
    console.log('Statut : Actif');

    console.log('\nCréation terminée avec succès.\n');

  } catch (error) {

    console.error(
      '\nErreur :',
      error.name?.startsWith('Sequelize')
        ? 'Impossible de créer le compte en base.'
        : error.message
    );

    process.exitCode = 1;

  } finally {

    rl.close();

    await sequelize.close();

  }

}

rl.on('SIGINT', () => {

  process.stdout.write('\nCréation annulée.\n');

  rl.close();

  process.exit(130);

});

createAdmin();