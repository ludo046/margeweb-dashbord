const { DataTypes } = require('sequelize');

const sequelize = require('../config/database');

const User = sequelize.define('User', {

  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },

  name: {
    type: DataTypes.STRING(100),
    allowNull: false,
    validate: {
      notEmpty: true
    }
  },

  email: {
    type: DataTypes.STRING(254),
    allowNull: false,
    unique: true,

    set(value) {
      this.setDataValue(
        'email',
        typeof value === 'string'
          ? value.trim().toLowerCase()
          : value
      );
    },

    validate: {
      notEmpty: true,
      isEmail: true
    }
  },

  passwordHash: {
    type: DataTypes.STRING(255),
    allowNull: false,
    validate: {
      notEmpty: true
    }
  },

  role: {
    type: DataTypes.STRING(30),
    allowNull: false,
    defaultValue: 'admin',
    validate: {
      isIn: [['admin']]
    }
  },

  isActive: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true
  },

  lastLoginAt: {
    type: DataTypes.DATE,
    allowNull: true,
    defaultValue: null
  }

}, {

  tableName: 'users',

  timestamps: true,

  defaultScope: {
    attributes: {
      exclude: ['passwordHash']
    }
  },

  scopes: {
    withPassword: {
      attributes: {
        include: ['passwordHash']
      }
    }
  }

});

// Protection supplémentaire lors de la sérialisation JSON

User.prototype.toJSON = function () {

  const values = {
    ...this.get()
  };

  delete values.passwordHash;

  return values;

};

module.exports = User;