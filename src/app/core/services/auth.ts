
import {
  Injectable,
  inject,
  signal,
  computed,
  DestroyRef
} from '@angular/core';

import {
  HttpClient,
  HttpErrorResponse
} from '@angular/common/http';

import {
  firstValueFrom,
  timeout
} from 'rxjs';

import {
  environment
} from '../../../environments/environment';

// ==========================================
// TYPES
// ==========================================

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: 'admin';
  lastLoginAt: string | null;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface AuthResponse {
  success: boolean;
  message?: string;
  user: AuthUser;
  csrfToken: string;
}

export interface LogoutResponse {
  success: boolean;
  message?: string;
}

export type AuthStatus =
  | 'unknown'
  | 'authenticated'
  | 'unauthenticated'
  | 'unavailable';

type SessionEventType =
  | 'login'
  | 'logout'
  | 'expired';

interface SessionEvent {
  type: SessionEventType;
}

// ==========================================
// SERVICE
// ==========================================

@Injectable({
  providedIn: 'root'
})
export class AuthService {

  private readonly http = inject(HttpClient);

  private readonly destroyRef = inject(DestroyRef);

  private readonly apiUrl =
    `${environment.apiUrl}/auth`;

  // ========================================
  // CONFIGURATION
  // ========================================

  private readonly requestTimeout = 15000;

  private readonly sessionChannelName =
    'margeweb-crm-auth-v1';

  // ========================================
  // ÉTAT INTERNE
  // ========================================

  private readonly currentUser =
    signal<AuthUser | null>(null);

  private readonly currentCsrfToken =
    signal<string | null>(null);

  private readonly currentStatus =
    signal<AuthStatus>('unknown');

  private readonly currentLoading =
    signal(false);

  private readonly currentError =
    signal<string | null>(null);

  private pendingSessionCheck:
    Promise<boolean> | null = null;

  private sessionVersion = 0;

  // ========================================
  // SYNCHRONISATION ENTRE ONGLETS
  // ========================================

  private sessionChannel:
    BroadcastChannel | null = null;

  private pendingExternalCheck = false;

  private destroyed = false;

  // ========================================
  // SIGNAUX PUBLICS
  // ========================================

  readonly user =
    this.currentUser.asReadonly();

  readonly csrfToken =
    this.currentCsrfToken.asReadonly();

  readonly status =
    this.currentStatus.asReadonly();

  readonly loading =
    this.currentLoading.asReadonly();

  readonly error =
    this.currentError.asReadonly();

  readonly isAuthenticated = computed(() =>

    this.currentStatus() === 'authenticated' &&
    this.currentUser() !== null &&
    this.currentCsrfToken() !== null

  );

  readonly isInitialized = computed(() =>

    this.currentStatus() !== 'unknown'

  );

  readonly isAdmin = computed(() =>

    this.isAuthenticated() &&
    this.currentUser()?.role === 'admin'

  );

  readonly userName = computed(() =>

    this.currentUser()?.name ?? ''

  );

  readonly userEmail = computed(() =>

    this.currentUser()?.email ?? ''

  );

  readonly userInitials = computed(() => {

    const name = this.userName().trim();

    if (!name) {
      return '';
    }

    return name
      .split(/\s+/)
      .slice(0, 2)
      .map(part => part.charAt(0))
      .join('')
      .toUpperCase();

  });

  // ========================================
  // CONSTRUCTEUR
  // ========================================

  constructor() {

    this.initializeSessionChannel();

    this.destroyRef.onDestroy(() => {

      this.destroyed = true;

      this.pendingExternalCheck = false;

      if (this.sessionChannel) {

        this.sessionChannel.close();

        this.sessionChannel = null;

      }

    });

  }

  // ========================================
  // INITIALISATION DU CANAL
  // ========================================

  private initializeSessionChannel(): void {

    if (
      typeof window === 'undefined' ||
      typeof BroadcastChannel === 'undefined'
    ) {

      return;

    }

    try {

      this.sessionChannel =
        new BroadcastChannel(
          this.sessionChannelName
        );

      this.sessionChannel.onmessage = (
        event: MessageEvent
      ) => {

        this.handleSessionEvent(event.data);

      };

    } catch {

      // La synchronisation est facultative.
      // L'authentification reste fonctionnelle
      // si le navigateur bloque BroadcastChannel.

      this.sessionChannel = null;

    }

  }

  // ========================================
  // DIFFUSION D'UN CHANGEMENT DE SESSION
  // ========================================

  private broadcastSessionEvent(
    type: SessionEventType
  ): void {

    if (
      !this.sessionChannel ||
      this.destroyed
    ) {

      return;

    }

    try {

      const event: SessionEvent = {
        type
      };

      this.sessionChannel.postMessage(event);

    } catch {

      // Une erreur de communication entre onglets
      // ne doit pas bloquer l'authentification.

    }

  }

  // ========================================
  // RÉCEPTION D'UN ÉVÉNEMENT EXTERNE
  // ========================================

  private handleSessionEvent(
    data: unknown
  ): void {

    if (
      this.destroyed ||
      typeof data !== 'object' ||
      data === null
    ) {

      return;

    }

    const event =
      data as Partial<SessionEvent>;

    if (
      event.type !== 'login' &&
      event.type !== 'logout' &&
      event.type !== 'expired'
    ) {

      return;

    }

    // Un message provenant d'un autre onglet
    // n'est jamais une preuve d'authentification.
    // Le serveur reste la seule source de vérité.

    // On ne reconnecte pas automatiquement
    // un formulaire de connexion déjà ouvert.

    if (
      !this.isAuthenticated() &&
      !this.currentLoading()
    ) {

      return;

    }

    this.pendingExternalCheck = true;

    this.processPendingExternalCheck();

  }

  // ========================================
  // VÉRIFICATION EXTERNE EN ATTENTE
  // ========================================

  private processPendingExternalCheck(): void {

    if (
      this.destroyed ||
      !this.pendingExternalCheck ||
      this.currentLoading() ||
      this.pendingSessionCheck
    ) {

      return;

    }

    this.pendingExternalCheck = false;

    if (!this.isAuthenticated()) {

      return;

    }

    void this.restoreSession();

  }

  // ========================================
  // CONNEXION
  // ========================================

  async login(
    credentials: LoginCredentials
  ): Promise<boolean> {

    if (this.currentLoading()) {

      return false;

    }

    const version = ++this.sessionVersion;

    this.currentLoading.set(true);

    this.currentError.set(null);

    try {

      const response = await firstValueFrom(

        this.http.post<AuthResponse>(

          `${this.apiUrl}/login`,

          {
            email: credentials.email
              .trim()
              .toLowerCase(),

            password: credentials.password
          },

          {
            withCredentials: true
          }

        ).pipe(
          timeout(this.requestTimeout)
        )

      );

      if (version !== this.sessionVersion) {

        return false;

      }

      this.applySession(response);

      this.broadcastSessionEvent('login');

      return true;

    } catch (error) {

      if (version !== this.sessionVersion) {

        return false;

      }

      this.resetSession();

      this.currentError.set(

        this.getErrorMessage(
          error,
          'Impossible de vous connecter.'
        )

      );

      return false;

    } finally {

      this.currentLoading.set(false);

      this.processPendingExternalCheck();

    }

  }

  // ========================================
  // INITIALISATION DE LA SESSION
  // ========================================

  initialize(): Promise<boolean> {

    if (
      this.currentStatus() === 'authenticated'
    ) {

      return Promise.resolve(
        this.isAuthenticated()
      );

    }

    if (
      this.currentStatus() === 'unauthenticated'
    ) {

      return Promise.resolve(false);

    }

    return this.restoreSession();

  }

  // ========================================
  // RESTAURATION DE LA SESSION
  // ========================================

  restoreSession(): Promise<boolean> {

    if (this.pendingSessionCheck) {

      return this.pendingSessionCheck;

    }

    if (this.currentLoading()) {

      return Promise.resolve(
        this.isAuthenticated()
      );

    }

    this.pendingSessionCheck =
      this.checkSession().finally(() => {

        this.pendingSessionCheck = null;

        this.processPendingExternalCheck();

      });

    return this.pendingSessionCheck;

  }

  // ========================================
  // VÉRIFICATION AUPRÈS DU SERVEUR
  // ========================================

  private async checkSession(): Promise<boolean> {

    const version = ++this.sessionVersion;

    const wasAuthenticated =
      this.isAuthenticated();

    const previousUserId =
      this.currentUser()?.id;

    const previousToken =
      this.currentCsrfToken();

    this.currentLoading.set(true);

    this.currentError.set(null);

    try {

      const response = await firstValueFrom(

        this.http.get<AuthResponse>(

          `${this.apiUrl}/me`,

          {
            withCredentials: true
          }

        ).pipe(
          timeout(this.requestTimeout)
        )

      );

      if (version !== this.sessionVersion) {

        return false;

      }

      this.validateSession(response);

      // Si un autre onglet a remplacé la session,
      // on ne conserve pas les anciennes données
      // commerciales dans les services Angular.

      if (
        wasAuthenticated &&
        (
          response.user.id !== previousUserId ||
          response.csrfToken !== previousToken
        )
      ) {

        this.invalidateLocalSession();

        return false;

      }

      this.applySession(response);

      return true;

    } catch (error) {

      if (version !== this.sessionVersion) {

        return false;

      }

      if (
        error instanceof HttpErrorResponse &&
        error.status === 401
      ) {

        if (wasAuthenticated) {

          this.invalidateLocalSession();

        } else {

          this.resetSession();

        }

        return false;

      }

      this.resetSession();

      this.currentStatus.set('unavailable');

      this.currentError.set(

        this.getErrorMessage(
          error,
          'Impossible de vérifier votre session.'
        )

      );

      return false;

    } finally {

      this.currentLoading.set(false);

    }

  }

  // ========================================
  // DÉCONNEXION
  // ========================================

  async logout(): Promise<boolean> {

    if (this.currentLoading()) {

      return false;

    }

    const token =
      this.currentCsrfToken();

    if (!token) {

      this.currentError.set(
        'Impossible de confirmer la déconnexion.'
      );

      return false;

    }

    const version = ++this.sessionVersion;

    this.currentLoading.set(true);

    this.currentError.set(null);

    try {

      const response = await firstValueFrom(

        this.http.post<LogoutResponse>(

          `${this.apiUrl}/logout`,

          {},

          {
            withCredentials: true,

            headers: {
              'X-CSRF-Token': token
            }
          }

        ).pipe(
          timeout(this.requestTimeout)
        )

      );

      if (version !== this.sessionVersion) {

        return false;

      }

      if (!response.success) {

        throw new Error(
          'La déconnexion a échoué.'
        );

      }

      this.resetSession();

      this.broadcastSessionEvent('logout');

      return true;

    } catch (error) {

      if (version !== this.sessionVersion) {

        return false;

      }

      if (
        error instanceof HttpErrorResponse &&
        error.status === 401
      ) {

        this.resetSession();

        this.broadcastSessionEvent('logout');

        return true;

      }

      this.currentError.set(

        this.getErrorMessage(
          error,
          'Impossible de vous déconnecter. Réessayez.'
        )

      );

      return false;

    } finally {

      this.currentLoading.set(false);

      this.processPendingExternalCheck();

    }

  }

  // ========================================
  // VALIDATION D'UNE SESSION
  // ========================================

  private validateSession(
    response: AuthResponse
  ): void {

    if (

      response?.success !== true ||

      !response.user ||

      !Number.isSafeInteger(
        response.user.id
      ) ||

      response.user.id <= 0 ||

      typeof response.user.name !== 'string' ||

      typeof response.user.email !== 'string' ||

      response.user.role !== 'admin' ||

      typeof response.csrfToken !== 'string' ||

      !/^[a-f0-9]{64}$/.test(
        response.csrfToken
      )

    ) {

      throw new Error(
        'Réponse d’authentification invalide.'
      );

    }

  }

  // ========================================
  // APPLICATION D'UNE SESSION
  // ========================================

  private applySession(
    response: AuthResponse
  ): void {

    this.validateSession(response);

    this.currentUser.set(
      response.user
    );

    this.currentCsrfToken.set(
      response.csrfToken
    );

    this.currentStatus.set(
      'authenticated'
    );

    this.currentError.set(null);

  }

  // ========================================
  // EXPIRATION DE SESSION
  // ========================================

  expireSession(): void {

    const wasAuthenticated =
      this.isAuthenticated();

    this.invalidateLocalSession();

    if (wasAuthenticated) {

      this.broadcastSessionEvent('expired');

    }

  }

  // ========================================
  // INVALIDATION LOCALE
  // ========================================

  private invalidateLocalSession(): void {

    this.sessionVersion++;

    this.resetSession();

    this.currentError.set(
      'Votre session a expiré. Veuillez vous reconnecter.'
    );

  }

  // ========================================
  // RÉINITIALISATION LOCALE
  // ========================================

  private resetSession(): void {

    this.currentUser.set(null);

    this.currentCsrfToken.set(null);

    this.currentStatus.set(
      'unauthenticated'
    );

  }

  // ========================================
  // GESTION DES ERREURS
  // ========================================

  clearError(): void {

    this.currentError.set(null);

  }

  getErrorMessage(
    error: unknown,
    fallback = 'Une erreur est survenue.'
  ): string {

    if (
      error instanceof Error &&
      error.name === 'TimeoutError'
    ) {

      return 'Le serveur met trop de temps à répondre. Veuillez réessayer.';

    }

    if (error instanceof HttpErrorResponse) {

      if (error.status === 0) {

        return 'Impossible de joindre le serveur MargeWeb.';

      }

      if (error.status === 429) {

        return 'Trop de tentatives. Veuillez patienter avant de réessayer.';

      }

      if (error.status >= 500) {

        return 'Le serveur est temporairement indisponible.';

      }

      if (

        typeof error.error?.message === 'string' &&

        error.error.message.trim()

      ) {

        return error.error.message;

      }

      if (error.status === 401) {

        return 'Authentification requise.';

      }

      if (error.status === 403) {

        return 'La requête a été refusée pour des raisons de sécurité.';

      }

    }

    return fallback;

  }

}
