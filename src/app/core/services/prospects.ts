
import {
  Injectable,
  inject,
  signal,
  computed
} from '@angular/core';

import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ClientsService } from './clients';

// ==========================================
// STATUTS DES PROSPECTS
// ==========================================

export type ProspectStatus =
  | 'À contacter'
  | 'Contacté'
  | 'À relancer'
  | 'En discussion'
  | 'Client'
  | 'Perdu';

// ==========================================
// MOTIFS DE PERTE
// ==========================================

export type ProspectLostReason =
  | 'Budget insuffisant'
  | 'Pas intéressé'
  | 'Prestataire existant'
  | 'Projet abandonné'
  | 'Absence de réponse'
  | 'Autre';

export const PROSPECT_LOST_REASONS:
  readonly ProspectLostReason[] = [

    'Budget insuffisant',
    'Pas intéressé',
    'Prestataire existant',
    'Projet abandonné',
    'Absence de réponse',
    'Autre'

  ];

// ==========================================
// INTERFACE PROSPECT
// ==========================================

export interface Prospect {

  id: number;
  name: string;
  location: string;
  email: string;
  status: ProspectStatus;

  website?: string;
  phone?: string;
  notes?: string;
  needs?: string;

  creationQuote?: number | null;
  monthlySubscription?: number | null;

  firstContact?: string | null;
  nextFollowUp?: string | null;

  lostReason?: ProspectLostReason | null;
  lostAt?: string | null;
  doNotContact?: boolean;

  createdAt?: string;
  updatedAt?: string;

}

// ==========================================
// TYPES DE CRÉATION ET MODIFICATION
// ==========================================

export type CreateProspectData = Omit<
  Prospect,
  'id' | 'createdAt' | 'updatedAt' | 'lostAt'
>;

export type UpdateProspectData =
  Partial<CreateProspectData>;

// ==========================================
// SERVICE
// ==========================================

@Injectable({
  providedIn: 'root'
})
export class ProspectsService {

  private readonly http = inject(HttpClient);

  private readonly clientsService =
    inject(ClientsService);

  private readonly apiUrl =
    `${environment.apiUrl}/prospects`;

  readonly prospects = signal<Prospect[]>([]);

  readonly loading = signal(false);

  readonly error = signal<string | null>(null);

  private pendingLoad: Promise<void> | null = null;

  // ==========================================
  // CHARGEMENT DES DONNÉES COMMERCIALES
  // ==========================================

  readonly commercialLoading = computed(() =>

    this.loading() ||
    this.clientsService.loading()

  );

  readonly commercialError = computed(() =>

    this.error() ||
    this.clientsService.error()

  );

  // ==========================================
  // PROSPECTS CONVERTIS
  // ==========================================

  readonly convertedProspectIds = computed(() =>

    new Set(

      this.clientsService.clients()

        .map(client => client.prospectId)

        .filter((id): id is number =>
          typeof id === 'number'
        )

    )

  );

  // ==========================================
  // PROSPECTS NON CONVERTIS
  // ==========================================

  readonly activeProspects = computed(() =>

    this.prospects().filter(

      prospect =>

        !this.convertedProspectIds().has(
          prospect.id
        )

    )

  );

  // ==========================================
  // PROSPECTS PERDUS
  // ==========================================

  readonly lostProspects = computed(() =>

    this.activeProspects()

      .filter(
        prospect => prospect.status === 'Perdu'
      )

      .sort((a, b) =>

        (b.lostAt ?? '').localeCompare(
          a.lostAt ?? ''
        )

      )

  );

  readonly lostProspectCount = computed(() =>

    this.lostProspects().length

  );

  // ==========================================
  // PROSPECTS EN COURS DE PROSPECTION
  // ==========================================

  readonly commercialProspects = computed(() =>

    this.activeProspects().filter(

      prospect =>

        prospect.status !== 'Client' &&

        prospect.status !== 'Perdu'

    )

  );

  // ==========================================
  // ADRESSES PROTÉGÉES CONNUES
  // ==========================================

  readonly blockedEmailAddresses = computed(() => {

    const addresses = new Set<string>(
  this.clientsService.blockedEmailAddresses()
);

    for (const prospect of this.prospects()) {

      if (prospect.doNotContact === true) {

        const email = this.normalizeEmail(
          prospect.email
        );

        if (email) {
          addresses.add(email);
        }

      }

    }

    return addresses;

  });

  // ==========================================
  // PROSPECTS PROTÉGÉS
  // ==========================================

  readonly blockedProspects = computed(() =>

    this.activeProspects().filter(

      prospect =>
        this.isProspectContactBlocked(prospect)

    )

  );

  readonly blockedProspectCount = computed(() =>

    this.blockedProspects().length

  );

  // ==========================================
  // PROSPECTS CONTACTABLES
  // ==========================================

  readonly contactableProspects = computed(() =>

    this.commercialProspects().filter(

      prospect =>
        !this.isProspectContactBlocked(prospect)

    )

  );

  // ==========================================
  // RELANCES PROGRAMMÉES
  // ==========================================

  readonly scheduledFollowUps = computed(() => {

    if (
      this.commercialLoading() ||
      this.commercialError()
    ) {
      return [];
    }

    return this.contactableProspects()

      .filter(
        prospect => !!prospect.nextFollowUp
      )

      .sort((a, b) =>

        a.nextFollowUp!.localeCompare(
          b.nextFollowUp!
        )

      );

  });

  // ==========================================
  // RELANCES URGENTES
  // ==========================================

  readonly urgentFollowUps = computed(() => {

    const now = new Date();

    const today = [

      now.getFullYear(),

      String(
        now.getMonth() + 1
      ).padStart(2, '0'),

      String(
        now.getDate()
      ).padStart(2, '0')

    ].join('-');

    return this.scheduledFollowUps().filter(

      prospect =>
        prospect.nextFollowUp! <= today

    );

  });

  readonly urgentFollowUpCount = computed(() =>

    this.urgentFollowUps().length

  );

  // ==========================================
  // INITIALISATION
  // ==========================================

  constructor() {

    void this.loadCommercialData();

  }

  // ==========================================
  // CHARGEMENT GLOBAL
  // ==========================================

  async loadCommercialData(): Promise<void> {

    await Promise.all([

      this.load(),

      this.clientsService.load()

    ]);

  }

  // ==========================================
  // CHARGEMENT DES PROSPECTS
  // ==========================================

  load(): Promise<void> {

    if (this.pendingLoad) {

      return this.pendingLoad;

    }

    this.pendingLoad = this.fetchProspects()

      .finally(() => {

        this.pendingLoad = null;

      });

    return this.pendingLoad;

  }

  private async fetchProspects(): Promise<void> {

    this.loading.set(true);

    this.error.set(null);

    try {

      const data = await firstValueFrom(

        this.http.get<Prospect[]>(
          this.apiUrl
        )

      );

      this.prospects.set(data);

    } catch (error) {

      console.error(error);

      this.error.set(
        'Impossible de récupérer les prospects.'
      );

    } finally {

      this.loading.set(false);

    }

  }

  // ==========================================
  // UTILITAIRES
  // ==========================================

  private normalizeEmail(
    email: string | null | undefined
  ): string {

    return typeof email === 'string'

      ? email.trim().toLowerCase()

      : '';

  }

  private isProspectContactBlocked(
    prospect: Prospect
  ): boolean {

    if (prospect.doNotContact === true) {

      return true;

    }

    const email = this.normalizeEmail(
      prospect.email
    );

    return (

      !!email &&

      this.blockedEmailAddresses().has(email)

    );

  }

  // ==========================================
  // RECHERCHE
  // ==========================================

  findById(id: number): Prospect | undefined {

    return this.prospects().find(

      prospect => prospect.id === id

    );

  }

  isConverted(id: number): boolean {

    return this.convertedProspectIds().has(id);

  }

  isLost(id: number): boolean {

    return this.findById(id)?.status === 'Perdu';

  }

  isContactBlocked(id: number): boolean {

    const prospect = this.findById(id);

    if (!prospect) {

      return true;

    }

    return this.isProspectContactBlocked(
      prospect
    );

  }

  // ==========================================
  // AUTORISATION DES RELANCES
  // ==========================================

  canScheduleFollowUp(id: number): boolean {

    if (
      this.commercialLoading() ||
      this.commercialError()
    ) {

      return false;

    }

    return this.contactableProspects().some(

      prospect => prospect.id === id

    );

  }

  // ==========================================
  // AUTORISATION DES EMAILS COMMERCIAUX
  // ==========================================

  canSendCommercialEmail(id: number): boolean {

    if (!this.canScheduleFollowUp(id)) {

      return false;

    }

    const prospect = this.findById(id);

    return !!this.normalizeEmail(
      prospect?.email
    );

  }

  // ==========================================
  // AUTORISATION DE LA CONVERSION
  // ==========================================

  canConvert(id: number): boolean {

    if (
      this.commercialLoading() ||
      this.commercialError()
    ) {

      return false;

    }

    const prospect = this.findById(id);

    return (

      !!prospect &&

      !this.isConverted(id) &&

      prospect.status !== 'Client' &&

      prospect.status !== 'Perdu'

    );

  }

  // ==========================================
  // CRÉATION
  // ==========================================

  async create(
    data: CreateProspectData
  ): Promise<Prospect> {

    const prospect = await firstValueFrom(

      this.http.post<Prospect>(

        this.apiUrl,

        data

      )

    );

    this.prospects.update(items => [

      ...items,

      prospect

    ]);

    // Une création peut entraîner l'annulation
    // de relances sur d'autres fiches.

    if (
      prospect.doNotContact === true ||
      prospect.status === 'Perdu'
    ) {

      await this.loadCommercialData();

    }

    return prospect;

  }

  // ==========================================
  // MODIFICATION
  // ==========================================

  async update(

    id: number,

    changes: UpdateProspectData

  ): Promise<Prospect> {

    const current = this.findById(id);

    // Contrôler l'état final du prospect,
    // notamment lors d'une réactivation.

    if (changes.nextFollowUp) {

      if (
        this.commercialLoading() ||
        this.commercialError() ||
        !current ||
        this.isConverted(id)
      ) {

        throw new Error(
          'Impossible de programmer une relance pour ce prospect.'
        );

      }

      const nextState: Prospect = {

        ...current,

        ...changes

      };

      if (

        nextState.status === 'Client' ||

        nextState.status === 'Perdu' ||

        this.isProspectContactBlocked(
          nextState
        )

      ) {

        throw new Error(
          'Impossible de programmer une relance pour ce prospect.'
        );

      }

    }

    const prospect = await firstValueFrom(

      this.http.patch<Prospect>(

        `${this.apiUrl}/${id}`,

        changes

      )

    );

    this.prospects.update(items =>

      items.map(item =>

        item.id === id

          ? prospect

          : item

      )

    );

    // Recharger les données commerciales
    // lorsque d'autres fiches peuvent avoir
    // été modifiées par le backend.

    if (

      Object.hasOwn(changes, 'email') ||

      Object.hasOwn(changes, 'doNotContact') ||

      prospect.doNotContact === true ||

      prospect.status === 'Perdu' ||

      current?.status === 'Perdu'

    ) {

      await this.loadCommercialData();

    }

    return prospect;

  }

  // ==========================================
  // MARQUER COMME PERDU
  // ==========================================

  async markAsLost(

    id: number,

    reason: ProspectLostReason,

    doNotContact = false

  ): Promise<Prospect> {

    const changes: UpdateProspectData = {

      status: 'Perdu',

      lostReason: reason,

      nextFollowUp: null

    };

    // Ne jamais envoyer false implicitement
    // pour une opposition existante.

    if (doNotContact) {

      changes.doNotContact = true;

    }

    return this.update(id, changes);

  }

  // ==========================================
  // RÉACTIVER UN PROSPECT PERDU
  // ==========================================

  async reactivate(

    id: number,

    status: Exclude<
      ProspectStatus,
      'Client' | 'Perdu'
    > = 'À contacter'

  ): Promise<Prospect> {

    const prospect = this.findById(id);

    if (!prospect || prospect.status !== 'Perdu') {

      throw new Error(
        'Ce prospect ne peut pas être réactivé.'
      );

    }

    return this.update(id, {

      status,

      lostReason: null,

      nextFollowUp: null

    });

  }

  // ==========================================
  // BLOQUER LA PROSPECTION
  // ==========================================

  async blockContact(
    id: number
  ): Promise<Prospect> {

    return this.update(id, {

      doNotContact: true,

      nextFollowUp: null

    });

  }

  // ==========================================
  // SUPPRESSION
  // ==========================================

  async remove(id: number): Promise<void> {

    if (this.isConverted(id)) {

      throw new Error(
        'Impossible de supprimer un prospect converti.'
      );

    }

    if (this.isContactBlocked(id)) {

      throw new Error(
        'Impossible de supprimer un prospect protégé par une opposition à la prospection.'
      );

    }

    await firstValueFrom(

      this.http.delete<void>(

        `${this.apiUrl}/${id}`

      )

    );

    this.prospects.update(items =>

      items.filter(
        prospect => prospect.id !== id
      )

    );

  }

  // ==========================================
  // RELANCE EFFECTUÉE
  // ==========================================

  async completeFollowUp(
    id: number
  ): Promise<Prospect> {

    if (!this.canScheduleFollowUp(id)) {

      throw new Error(
        'Cette relance commerciale ne peut plus être traitée.'
      );

    }

    const prospect = await firstValueFrom(

      this.http.post<Prospect>(

        `${this.apiUrl}/${id}/complete-follow-up`,

        {}

      )

    );

    this.prospects.update(items =>

      items.map(item =>

        item.id === id

          ? prospect

          : item

      )

    );

    return prospect;

  }

}
