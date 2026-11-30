
import {
  Component,
  inject,
  signal,
  computed
} from '@angular/core';

import {
  FormsModule
} from '@angular/forms';

import {
  ActivatedRoute,
  Router
} from '@angular/router';

import {
  AuthService
} from '../../core/services/auth';

// ==========================================
// COMPOSANT
// ==========================================

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [
    FormsModule
  ],
  templateUrl: './login.html',
  styleUrl: './login.scss'
})
export class Login {

  readonly auth = inject(AuthService);

  private readonly router = inject(Router);

  private readonly route = inject(ActivatedRoute);

  // ========================================
  // FORMULAIRE
  // ========================================

  readonly email = signal('');

  readonly password = signal('');

  readonly showPassword = signal(false);

  readonly submitted = signal(false);

  readonly localError = signal<string | null>(null);

  // ========================================
  // EXPIRATION DE SESSION
  // ========================================

  readonly sessionExpired = signal(

    this.route.snapshot.queryParamMap.get('expired') === '1'

  );

  dismissSessionExpired(): void {

    this.sessionExpired.set(false);

  }

  // ========================================
  // ÉTAT DE L'INTERFACE
  // ========================================

  readonly loading = this.auth.loading;

  readonly error = computed(() =>

    this.localError() ?? this.auth.error()

  );

  readonly passwordType = computed(() =>

    this.showPassword() ? 'text' : 'password'

  );

  readonly serverUnavailable = computed(() =>

    this.auth.status() === 'unavailable'

  );

  // ========================================
  // VALIDATION
  // ========================================

  readonly emailValid = computed(() => {

    const email = this.email().trim();

    return (

      email.length <= 254 &&

      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)

    );

  });

  readonly passwordValid = computed(() => {

    const password = this.password();

    return (

      password.length > 0 &&

      Array.from(password).length <= 128

    );

  });

  readonly formValid = computed(() =>

    this.emailValid() &&
    this.passwordValid()

  );

  readonly canSubmit = computed(() =>

    this.formValid() &&
    !this.loading()

  );

  // ========================================
  // MODIFICATION DES CHAMPS
  // ========================================

  updateEmail(value: string): void {

    this.email.set(value);

    this.clearErrors();

  }

  updatePassword(value: string): void {

    this.password.set(value);

    this.clearErrors();

  }

  togglePasswordVisibility(): void {

    this.showPassword.update(
      value => !value
    );

  }

  private clearErrors(): void {

    this.localError.set(null);

    this.auth.clearError();

  }

  // ========================================
  // CONNEXION
  // ========================================

  async submit(): Promise<void> {

    if (this.loading()) {

      return;

    }

    this.submitted.set(true);

    this.clearErrors();

    if (!this.emailValid()) {

      this.localError.set(
        'Veuillez renseigner une adresse e-mail valide.'
      );

      return;

    }

    if (!this.passwordValid()) {

      this.localError.set(
        'Veuillez renseigner votre mot de passe.'
      );

      return;

    }

    this.dismissSessionExpired();

    const authenticated = await this.auth.login({

      email: this.email().trim(),

      password: this.password()

    });

    this.password.set('');

    this.showPassword.set(false);

    this.submitted.set(false);

    if (
      !authenticated ||
      !this.auth.isAuthenticated()
    ) {

      return;

    }

    await this.redirectAfterLogin();

  }

  // ========================================
  // RESTAURATION DE SESSION
  // ========================================

  async retrySession(): Promise<void> {

    if (this.loading()) {

      return;

    }

    this.clearErrors();

    const authenticated =
      await this.auth.restoreSession();

    if (
      authenticated &&
      this.auth.isAuthenticated()
    ) {

      this.password.set('');

      this.showPassword.set(false);

      this.submitted.set(false);

      this.dismissSessionExpired();

      await this.redirectAfterLogin();

    }

  }

  // ========================================
  // REDIRECTION SÉCURISÉE
  // ========================================

  private getReturnUrl(): string {

    const returnUrl =
      this.route.snapshot.queryParamMap.get(
        'returnUrl'
      );

    if (
      !returnUrl ||

      !returnUrl.startsWith('/') ||

      returnUrl.startsWith('//') ||

      /[\\\u0000-\u0020\u007f]/.test(returnUrl)
    ) {

      return '/';

    }

    try {

      const decoded = decodeURIComponent(returnUrl);

      if (

        decoded.startsWith('//') ||

        /[\\\u0000-\u001f\u007f]/.test(decoded)

      ) {

        return '/';

      }

      const tree = this.router.parseUrl(returnUrl);

      const primary = tree.root.children['primary'];

      const firstSegment =
        primary?.segments[0]?.path ?? '';

      const allowedSections = new Set([

        '',

        'prospects',

        'pipeline',

        'follow-ups',

        'messaging',

        'clients',

        'subscriptions',

        'quotes'

      ]);

      if (!allowedSections.has(firstSegment)) {

        return '/';

      }

      return returnUrl;

    } catch {

      return '/';

    }

  }

  private async redirectAfterLogin(): Promise<void> {

    try {

      const navigated =
        await this.router.navigateByUrl(

          this.getReturnUrl(),

          {
            replaceUrl: true
          }

        );

      if (!navigated) {

        this.localError.set(
          'Connexion réussie, mais la navigation a échoué.'
        );

      }

    } catch {

      this.localError.set(
        'Connexion réussie, mais la navigation a échoué.'
      );

    }

  }

}
