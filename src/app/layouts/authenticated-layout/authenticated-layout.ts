
import {
  Component,
  signal,
  inject,
  HostListener,
  DestroyRef,
  computed,
  effect,
  untracked
} from '@angular/core';

import {
  Router,
  RouterOutlet,
  RouterLink,
  RouterLinkActive,
  NavigationEnd
} from '@angular/router';

import { filter } from 'rxjs';

import {
  takeUntilDestroyed
} from '@angular/core/rxjs-interop';

import {
  ProspectsService
} from '../../core/services/prospects';

import {
  EmailsService
} from '../../core/services/emails';

import {
  AuthService
} from '../../core/services/auth';

@Component({
  selector: 'app-authenticated-layout',
  standalone: true,
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive
  ],
  styleUrl: './authenticated-layout.scss',
  templateUrl: './authenticated-layout.html'
})
export class AuthenticatedLayout {

  protected readonly title = signal('margeweb-crm');

  // ==========================================
  // SERVICES
  // ==========================================

  private readonly router = inject(Router);

  private readonly destroyRef = inject(DestroyRef);

  private readonly prospectsService =
    inject(ProspectsService);

  private readonly emailsService =
    inject(EmailsService);

  readonly auth = inject(AuthService);

  // ==========================================
  // UTILISATEUR CONNECTÉ
  // ==========================================

  readonly user = this.auth.user;

  readonly userName = this.auth.userName;

  readonly userEmail = this.auth.userEmail;

  readonly userInitials = this.auth.userInitials;

  readonly isAuthenticated =
    this.auth.isAuthenticated;

  readonly userRoleLabel = computed(() => {

    return this.user()?.role === 'admin'
      ? 'Administrateur'
      : 'Utilisateur';

  });

  // ==========================================
  // COMPTEURS
  // ==========================================

  readonly urgentFollowUpCount =
    this.prospectsService.urgentFollowUpCount;

  readonly unreadEmailCount =
    this.emailsService.unreadCount;

  // ==========================================
  // NAVIGATION RESPONSIVE
  // ==========================================

  readonly mobileMenuOpen = signal(false);

  private readonly mobileBreakpoint = 1024;

  // ==========================================
  // DÉCONNEXION
  // ==========================================

  readonly logoutConfirmationOpen = signal(false);

  readonly logoutLoading = signal(false);

  readonly logoutError = signal<string | null>(null);

  readonly canLogout = computed(() =>

    this.isAuthenticated() &&
    !this.logoutLoading() &&
    !this.auth.loading() &&
    !this.sessionRedirecting()

  );

  // ==========================================
  // GESTION DE LA SESSION
  // ==========================================

  readonly sessionRedirecting = signal(false);

  readonly sessionExpired = signal(false);

  readonly sessionRedirectError =
    signal<string | null>(null);

  private sessionWasAuthenticated =
    this.auth.isAuthenticated();

  private sessionRedirectTimer:
    ReturnType<typeof setTimeout> | null = null;

  readonly sessionTransitionMessage = computed(() => {

    if (this.sessionExpired()) {

      return 'Votre session a expiré. Redirection vers la connexion...';

    }

    if (this.sessionRedirecting()) {

      return 'Déconnexion en cours...';

    }

    return 'Vérification de votre session...';

  });

  // ==========================================
  // VÉRIFICATION AU RETOUR SUR LE CRM
  // ==========================================

  private readonly sessionCheckInterval = 30000;

  private lastSessionCheckAt = 0;

  private sessionCheckInProgress = false;

  private sessionCheckTimer:
    ReturnType<typeof setTimeout> | null = null;

  private destroyed = false;

  // ==========================================
  // CONSTRUCTEUR
  // ==========================================

  constructor() {

    this.router.events
      .pipe(
        filter(event => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(() => {

        this.closeMobileMenu();

        if (!this.logoutLoading()) {

          this.closeLogoutConfirmation();

        }

      });

    // ========================================
    // SURVEILLANCE DE LA SESSION
    // ========================================

    effect(() => {

      const authenticated =
        this.auth.isAuthenticated();

      const status =
        this.auth.status();

      const loggingOut =
        this.logoutLoading();

      const redirecting =
        this.sessionRedirecting();

      if (authenticated) {

        this.sessionWasAuthenticated = true;

        return;

      }

      if (
        status !== 'unauthenticated' &&
        status !== 'unavailable'
      ) {

        return;

      }

      if (
        !this.sessionWasAuthenticated ||
        loggingOut ||
        redirecting
      ) {

        return;

      }

      untracked(() => {

        this.redirectToLogin(
          status === 'unauthenticated'
        );

      });

    });

    // ========================================
    // NETTOYAGE
    // ========================================

    this.destroyRef.onDestroy(() => {

      this.destroyed = true;

      this.clearSessionRedirectTimer();

      this.clearSessionCheckTimer();

    });

  }

  // ==========================================
  // GESTION DU MENU MOBILE
  // ==========================================

  toggleMobileMenu(): void {

    this.mobileMenuOpen.update(open => !open);

  }

  openMobileMenu(): void {

    this.mobileMenuOpen.set(true);

  }

  closeMobileMenu(): void {

    this.mobileMenuOpen.set(false);

  }

  // ==========================================
  // CONFIRMATION DE DÉCONNEXION
  // ==========================================

  openLogoutConfirmation(): void {

    if (!this.canLogout()) {

      return;

    }

    this.logoutError.set(null);

    this.auth.clearError();

    this.closeMobileMenu();

    this.logoutConfirmationOpen.set(true);

  }

  closeLogoutConfirmation(): void {

    if (this.logoutLoading()) {

      return;

    }

    this.logoutConfirmationOpen.set(false);

    this.logoutError.set(null);

  }

  // ==========================================
  // DÉCONNEXION SÉCURISÉE
  // ==========================================

  async confirmLogout(): Promise<void> {

    if (
      !this.logoutConfirmationOpen() ||
      !this.canLogout()
    ) {

      return;

    }

    this.logoutLoading.set(true);

    this.logoutError.set(null);

    this.clearSessionCheckTimer();

    try {

      const success = await this.auth.logout();

      if (success) {

        this.redirectToLogin(false);

        return;

      }

      if (!this.auth.isAuthenticated()) {

        this.redirectToLogin(
          this.auth.status() === 'unauthenticated'
        );

        return;

      }

      this.logoutError.set(

        this.auth.error() ??
        'Impossible de confirmer la déconnexion. Réessayez.'

      );

    } catch (error) {

      if (!this.auth.isAuthenticated()) {

        this.redirectToLogin(
          this.auth.status() === 'unauthenticated'
        );

        return;

      }

      this.logoutError.set(

        this.auth.getErrorMessage(
          error,
          'Une erreur est survenue pendant la déconnexion.'
        )

      );

    } finally {

      this.logoutLoading.set(false);

    }

  }

  // ==========================================
  // REDIRECTION VERS LA CONNEXION
  // ==========================================

  private redirectToLogin(
    expired: boolean
  ): void {

    if (
      this.destroyed ||
      this.sessionRedirecting()
    ) {

      return;

    }

    this.clearSessionCheckTimer();

    this.sessionRedirecting.set(true);

    this.sessionExpired.set(expired);

    this.sessionRedirectError.set(null);

    this.logoutConfirmationOpen.set(false);

    this.logoutError.set(null);

    this.closeMobileMenu();

    this.navigateToLogin();

  }

  // ==========================================
  // RECHARGEMENT COMPLET
  // ==========================================

  private navigateToLogin(): void {

    this.clearSessionRedirectTimer();

    this.sessionRedirectError.set(null);

    const loginUrl = this.sessionExpired()
      ? '/login?expired=1'
      : '/login';

    // Si la navigation est annulée ou bloquée,
    // une action manuelle sera proposée.

    this.sessionRedirectTimer = setTimeout(() => {

      this.sessionRedirectError.set(
        'La redirection automatique n’a pas abouti. Veuillez retourner à la page de connexion.'
      );

      this.sessionRedirectTimer = null;

    }, 4000);

    try {

      window.location.replace(loginUrl);

    } catch {

      this.clearSessionRedirectTimer();

      this.sessionRedirectError.set(
        'Impossible de retourner automatiquement à la page de connexion.'
      );

    }

  }

  // ==========================================
  // REDIRECTION MANUELLE DE SECOURS
  // ==========================================

  retryLoginRedirect(): void {

    if (this.auth.isAuthenticated()) {

      return;

    }

    this.sessionRedirecting.set(true);

    this.navigateToLogin();

  }

  // ==========================================
  // NETTOYAGE DU TEMPORISATEUR
  // ==========================================

  private clearSessionRedirectTimer(): void {

    if (this.sessionRedirectTimer !== null) {

      clearTimeout(this.sessionRedirectTimer);

      this.sessionRedirectTimer = null;

    }

  }

  // ==========================================
  // PLANIFICATION D'UNE VÉRIFICATION
  // ==========================================

  private scheduleSessionCheck(): void {

    if (
      this.destroyed ||
      !this.isAuthenticated() ||
      this.sessionRedirecting() ||
      this.logoutLoading() ||
      this.logoutConfirmationOpen() ||
      document.visibilityState !== 'visible'
    ) {

      return;

    }

    if (this.sessionCheckTimer !== null) {

      return;

    }

    // Regroupe les événements focus et
    // visibilitychange lorsqu'ils se suivent.

    this.sessionCheckTimer = setTimeout(() => {

      this.sessionCheckTimer = null;

      void this.checkSessionOnResume();

    }, 250);

  }

  // ==========================================
  // VÉRIFICATION AUPRÈS DU SERVEUR
  // ==========================================

  private async checkSessionOnResume(): Promise<void> {

    if (
      this.destroyed ||
      !this.isAuthenticated() ||
      this.sessionRedirecting() ||
      this.logoutLoading() ||
      this.logoutConfirmationOpen() ||
      this.sessionCheckInProgress ||
      this.auth.loading() ||
      document.visibilityState !== 'visible'
    ) {

      return;

    }

    const now = Date.now();

    const elapsed =
      now - this.lastSessionCheckAt;

    if (
      elapsed >= 0 &&
      elapsed < this.sessionCheckInterval
    ) {

      return;

    }

    this.sessionCheckInProgress = true;

    this.lastSessionCheckAt = now;

    try {

      await this.auth.restoreSession();

    } finally {

      this.sessionCheckInProgress = false;

    }

  }

  // ==========================================
  // NETTOYAGE DE LA VÉRIFICATION
  // ==========================================

  private clearSessionCheckTimer(): void {

    if (this.sessionCheckTimer !== null) {

      clearTimeout(this.sessionCheckTimer);

      this.sessionCheckTimer = null;

    }

  }

  // ==========================================
  // VISIBILITÉ DE L'ONGLET
  // ==========================================

  @HostListener('document:visibilitychange')
  onVisibilityChange(): void {

    if (document.visibilityState === 'visible') {

      this.scheduleSessionCheck();

    } else {

      this.clearSessionCheckTimer();

    }

  }

  // ==========================================
  // RETOUR SUR LA FENÊTRE
  // ==========================================

  @HostListener('window:focus')
  onWindowFocus(): void {

    this.scheduleSessionCheck();

  }

  // ==========================================
  // RESTAURATION DEPUIS LE CACHE NAVIGATEUR
  // ==========================================

  @HostListener('window:pageshow', ['$event'])
  onPageShow(event: PageTransitionEvent): void {

    if (event.persisted) {

      // Une page restaurée depuis le BFCache
      // peut contenir un ancien état Angular.
      // On recharge pour repartir d'une session
      // vérifiée par les guards.

      this.clearSessionCheckTimer();

      window.location.reload();

      return;

    }

    this.scheduleSessionCheck();

  }

  // ==========================================
  // RACCOURCIS CLAVIER
  // ==========================================

  @HostListener('document:keydown.escape')
  onEscape(): void {

    if (this.logoutConfirmationOpen()) {

      this.closeLogoutConfirmation();

      return;

    }

    this.closeMobileMenu();

  }

  // ==========================================
  // REDIMENSIONNEMENT DE LA FENÊTRE
  // ==========================================

  @HostListener('window:resize')
  onWindowResize(): void {

    if (window.innerWidth > this.mobileBreakpoint) {

      this.closeMobileMenu();

    }

  }

}
