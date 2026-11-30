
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
// PROTECTION DES ROUTES PUBLIQUES
// ==========================================

export const guestGuard: CanActivateFn = async () => {

  const auth = inject(AuthService);

  const router = inject(Router);

  const authenticated =
    await auth.initialize();

  if (
    authenticated &&
    auth.isAuthenticated()
  ) {

    return router.createUrlTree(['/']);

  }

  return true;

};
