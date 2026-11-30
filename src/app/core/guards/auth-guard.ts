
import {
  inject
} from '@angular/core';

import {
  CanActivateFn,
  Router
} from '@angular/router';

import {
  AuthService
} from '../services/auth';

// ==========================================
// PROTECTION DES ROUTES PRIVÉES
// ==========================================

export const authGuard: CanActivateFn = async (
  route,
  state
) => {

  const auth = inject(AuthService);

  const router = inject(Router);

  const authenticated =
    await auth.initialize();

  if (
    authenticated &&
    auth.isAuthenticated()
  ) {

    return true;

  }

  return router.createUrlTree(

    ['/login'],

    {
      queryParams: {
        returnUrl: state.url
      }
    }

  );

};
