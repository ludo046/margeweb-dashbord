
import {
  inject
} from '@angular/core';

import {
  HttpInterceptorFn,
  HttpErrorResponse
} from '@angular/common/http';

import {
  catchError,
  throwError
} from 'rxjs';

import {
  AuthService
} from '../services/auth';

// ==========================================
// MÉTHODES HTTP SANS MODIFICATION
// ==========================================

const SAFE_METHODS = new Set([

  'GET',

  'HEAD',

  'OPTIONS'

]);

// ==========================================
// INTERCEPTEUR D'AUTHENTIFICATION
// ==========================================

export const authInterceptor: HttpInterceptorFn = (
  request,
  next
) => {

  // ========================================
  // UNIQUEMENT LES REQUÊTES API INTERNES
  // ========================================

  const isApiRequest =

    request.url === '/api' ||

    request.url.startsWith('/api/');

  if (!isApiRequest) {

    return next(request);

  }

  const auth = inject(AuthService);

  const requestPath =
    request.url.split('?')[0];

  const isAuthEndpoint =

    requestPath === '/api/auth/login' ||

    requestPath === '/api/auth/me' ||

    requestPath === '/api/auth/logout';

  const isLoginRequest =
    requestPath === '/api/auth/login';

  const isSafeMethod =
    SAFE_METHODS.has(
      request.method.toUpperCase()
    );

  const csrfToken = auth.csrfToken();

  const wasAuthenticated =
    auth.isAuthenticated();

  // ========================================
  // TRANSMISSION DU COOKIE
  // ========================================

  let securedRequest = request.clone({

    withCredentials: true

  });

  // ========================================
  // PROTECTION CSRF
  // ========================================

  if (
    !isSafeMethod &&
    !isLoginRequest &&
    csrfToken
  ) {

    securedRequest = securedRequest.clone({

      setHeaders: {

        'X-CSRF-Token': csrfToken

      }

    });

  }

  // ========================================
  // EXÉCUTION ET GESTION DES ERREURS
  // ========================================

  return next(securedRequest).pipe(

    catchError((error: unknown) => {

      if (
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        !isAuthEndpoint &&
        wasAuthenticated &&
        auth.isAuthenticated() &&
        auth.csrfToken() === csrfToken
      ) {

        auth.expireSession();

      }

      return throwError(() => error);

    })

  );

};
