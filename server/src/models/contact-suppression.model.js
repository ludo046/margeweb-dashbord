
const { DataTypes } = require('sequelize');
const sequelize = require('../config/database');

const ContactSuppression = sequelize.define(
  'ContactSuppression',

  {

    email: {

      type: DataTypes.STRING(254),

      primaryKey: true,

      allowNull: false,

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

        isEmail: true,

        len: [1, 254]

      }

    },

    reason: {

      type: DataTypes.STRING(255),

      allowNull: false,

      defaultValue:
        'Opposition à la prospection',

      validate: {

        notEmpty: true,

        len: [1, 255]

      }

    },

    createdAt: {

      type: DataTypes.DATE,

      allowNull: false,

      defaultValue: DataTypes.NOW

    }

  },

  {

    tableName: 'contact_suppressions',

    timestamps: false

  }

);

module.exports = ContactSuppression;
