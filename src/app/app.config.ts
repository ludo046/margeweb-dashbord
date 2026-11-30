
import {
  ApplicationConfig,
  provideBrowserGlobalErrorListeners
} from '@angular/core';

import {
  provideRouter
} from '@angular/router';

import {
  provideHttpClient,
  withInterceptors
} from '@angular/common/http';

import {
  registerLocaleData
} from '@angular/common';

import localeFr from '@angular/common/locales/fr';

import {
  routes
} from './app.routes';

import {
  authInterceptor
} from './core/interceptors/auth-interceptor';

// ==========================================
// CONFIGURATION DE LA LANGUE
// ==========================================

registerLocaleData(localeFr);

// ==========================================
// CONFIGURATION DE L'APPLICATION
// ==========================================

export const appConfig: ApplicationConfig = {

  providers: [

    provideBrowserGlobalErrorListeners(),

    provideRouter(routes),

    provideHttpClient(

      withInterceptors([

        authInterceptor

      ])

    )

  ]

};
