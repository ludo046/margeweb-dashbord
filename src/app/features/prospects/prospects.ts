
import {
  Component,
  computed,
  inject,
  signal
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';

import {
  Prospect,
  ProspectStatus,
  ProspectsService
} from '../../core/services/prospects';

import {
  ClientsService
} from '../../core/services/clients';

@Component({
  selector: 'app-prospects',
  standalone: true,
  imports: [
    FormsModule,
    RouterLink
  ],
  templateUrl: './prospects.html',
  styleUrl: './prospects.scss'
})
export class Prospects {

  private readonly service = inject(ProspectsService);

  private readonly clientsService = inject(ClientsService);

  // ==========================================
  // DONNÉES
  // ==========================================

  readonly prospects = computed(() => {

    const convertedIds = new Set(
      this.clientsService.clients()
        .map(client => client.prospectId)
    );

    return this.service.prospects().filter(
      prospect => !convertedIds.has(prospect.id)
    );

  });

  readonly loading = computed(() =>

    this.service.loading() ||

    this.clientsService.loading()

  );

  readonly error = computed(() =>

    this.service.error() ||

    this.clientsService.error()

  );

  // ==========================================
  // FILTRES
  // ==========================================

  readonly search = signal('');

  readonly statusFilter = signal('Actifs');

  readonly commercialStatuses: ProspectStatus[] = [

    'À contacter',

    'Contacté',

    'À relancer',

    'En discussion'

  ];

  readonly statuses = [

    'Actifs',

    'Tous',

    ...this.commercialStatuses,

    'Perdu',

    'Prospection bloquée'

  ];

  // ==========================================
  // PROTECTION DES CONTACTS
  // ==========================================

  isContactBlocked(prospect: Prospect): boolean {

    return this.service.isContactBlocked(
      prospect.id
    );

  }

  isLost(prospect: Prospect): boolean {

    return prospect.status === 'Perdu';

  }

  // ==========================================
  // COMPTEURS
  // ==========================================

  readonly totalProspects = computed(() =>

    this.prospects().length

  );

  readonly activeProspects = computed(() =>

    this.prospects().filter(prospect =>

      this.commercialStatuses.includes(
        prospect.status
      ) &&

      !this.isContactBlocked(prospect)

    )

  );

  readonly lostProspects = computed(() =>

    this.prospects().filter(prospect =>

      prospect.status === 'Perdu'

    )

  );

  readonly blockedProspects = computed(() =>

    this.prospects().filter(prospect =>

      this.isContactBlocked(prospect)

    )

  );

  readonly activeProspectCount = computed(() =>

    this.activeProspects().length

  );

  readonly lostProspectCount = computed(() =>

    this.lostProspects().length

  );

  readonly blockedProspectCount = computed(() =>

    this.blockedProspects().length

  );

  // ==========================================
  // MODIFICATIONS EN COURS
  // ==========================================

  readonly updatingIds = signal<Set<number>>(
    new Set()
  );

  readonly actionError = signal<string | null>(null);

  isUpdating(id: number): boolean {

    return this.updatingIds().has(id);

  }

  private setUpdating(

    id: number,

    updating: boolean

  ): void {

    this.updatingIds.update(current => {

      const ids = new Set(current);

      if (updating) {

        ids.add(id);

      } else {

        ids.delete(id);

      }

      return ids;

    });

  }

  // ==========================================
  // INITIALISATION
  // ==========================================

  constructor() {

    void this.refresh();

  }

  // ==========================================
  // ACTUALISATION
  // ==========================================

  async refresh(): Promise<void> {

    await Promise.all([

      this.service.load(),

      this.clientsService.load()

    ]);

  }

  // ==========================================
  // RECHERCHE
  // ==========================================

  private normalizeSearch(

    value: string | null | undefined

  ): string {

    return (value ?? '')

      .normalize('NFD')

      .replace(/[\u0300-\u036f]/g, '')

      .toLowerCase()

      .trim();

  }

  // ==========================================
  // FILTRAGE DES PROSPECTS
  // ==========================================

  readonly filteredProspects = computed(() => {

    if (this.loading() || this.error()) {

      return [];

    }

    const query = this.normalizeSearch(
      this.search()
    );

    const status = this.statusFilter();

    return this.prospects().filter(prospect => {

      const matchesSearch = [

        prospect.name,

        prospect.location,

        prospect.email,

        prospect.website,

        prospect.lostReason

      ].some(value =>

        this.normalizeSearch(value).includes(query)

      );

      if (!matchesSearch) {

        return false;

      }

      switch (status) {

        case 'Tous':

          return true;

        case 'Actifs':

          return (

            this.commercialStatuses.includes(
              prospect.status
            ) &&

            !this.isContactBlocked(prospect)

          );

        case 'Perdu':

          return prospect.status === 'Perdu';

        case 'Prospection bloquée':

          return this.isContactBlocked(prospect);

        default:

          return prospect.status === status;

      }

    });

  });

  readonly filteredProspectCount = computed(() =>

    this.filteredProspects().length

  );

  // ==========================================
  // GESTION DES FILTRES
  // ==========================================

  setFilter(status: string): void {

    if (!this.statuses.includes(status)) {

      return;

    }

    this.statusFilter.set(status);

  }

  resetFilters(): void {

    this.search.set('');

    this.statusFilter.set('Actifs');

  }

  readonly hasActiveFilters = computed(() =>

    !!this.search().trim() ||

    this.statusFilter() !== 'Actifs'

  );

  // ==========================================
  // AUTORISATION DE MODIFICATION RAPIDE
  // ==========================================

  canUpdateStatus(prospect: Prospect): boolean {

    return (

      !this.loading() &&

      !this.error() &&

      !this.isUpdating(prospect.id) &&

      !this.isLost(prospect) &&

      !this.isContactBlocked(prospect) &&

      this.commercialStatuses.includes(
        prospect.status
      )

    );

  }

  // ==========================================
  // MODIFICATION DU STATUT COMMERCIAL
  // ==========================================

  async updateStatus(

    id: number,

    status: ProspectStatus

  ): Promise<void> {

    const prospect = this.prospects().find(

      item => item.id === id

    );

    if (

      !prospect ||

      !this.commercialStatuses.includes(status) ||

      !this.canUpdateStatus(prospect) ||

      prospect.status === status

    ) {

      return;

    }

    this.setUpdating(id, true);

    this.actionError.set(null);

    try {

      await this.service.update(id, {

        status

      });

    } catch (error) {

      console.error(error);

      const message =

        error instanceof HttpErrorResponse &&

        typeof error.error?.message === 'string'

          ? error.error.message

          : 'Impossible de modifier le statut du prospect.';

      this.actionError.set(message);

      await this.refresh();

    } finally {

      this.setUpdating(id, false);

    }

  }

  // ==========================================
  // FORMATAGE DE LA DATE DE PERTE
  // ==========================================

  formatLostDate(

    value: string | null | undefined

  ): string {

    if (!value) {

      return 'Non renseignée';

    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {

      return 'Non renseignée';

    }

    return new Intl.DateTimeFormat('fr-FR', {

      day: 'numeric',

      month: 'short',

      year: 'numeric'

    }).format(date);

  }

}
