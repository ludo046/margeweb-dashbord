
import {
  Component,
  computed,
  inject,
  signal
} from '@angular/core';

import { RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';

import {
  CdkDrag,
  CdkDragHandle,
  CdkDropList,
  CdkDropListGroup,
  CdkDragDrop
} from '@angular/cdk/drag-drop';

import {
  Prospect,
  ProspectStatus,
  ProspectsService
} from '../../core/services/prospects';

import {
  ClientsService
} from '../../core/services/clients';

@Component({
  selector: 'app-pipeline',
  standalone: true,
  imports: [
    RouterLink,
    CdkDrag,
    CdkDragHandle,
    CdkDropList,
    CdkDropListGroup
  ],
  templateUrl: './pipeline.html',
  styleUrl: './pipeline.scss'
})
export class Pipeline {

  // ==========================================
  // SERVICES
  // ==========================================

  private readonly service = inject(ProspectsService);

  private readonly clientsService = inject(ClientsService);

  // ==========================================
  // ETATS
  // ==========================================

  readonly loading = computed(() =>
    this.service.loading() ||
    this.clientsService.loading()
  );

  readonly loadError = computed(() =>
    this.service.error() ||
    this.clientsService.error()
  );

  readonly moving = signal(false);

  readonly movingProspectId = signal<number | null>(null);

  readonly error = signal<string | null>(null);

  // ==========================================
  // ETAPES COMMERCIALES
  // ==========================================

  readonly stages: {
    status: ProspectStatus;
    color: string;
  }[] = [
    {
      status: 'À contacter',
      color: '#94a3b8'
    },
    {
      status: 'Contacté',
      color: '#3b82f6'
    },
    {
      status: 'À relancer',
      color: '#f59e0b'
    },
    {
      status: 'En discussion',
      color: '#8b5cf6'
    }
  ];

  // ==========================================
  // EXCLUSION DES PROSPECTS CONVERTIS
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
  // OPPORTUNITES ACTIVES
  // ==========================================

  readonly activeProspects = computed(() =>
    this.prospects().filter(prospect =>

      this.isCommercialStatus(prospect.status) &&

      !this.isContactBlocked(prospect)

    )
  );

  // ==========================================
  // OPPORTUNITES PERDUES
  // ==========================================

  readonly lostProspects = computed(() =>
    this.prospects().filter(
      prospect => this.isLost(prospect)
    )
  );

  readonly lostProspectCount = computed(() =>
    this.lostProspects().length
  );

  // ==========================================
  // CONTACTS PROTEGES
  // ==========================================

  readonly blockedProspects = computed(() =>
    this.prospects().filter(
      prospect => this.isContactBlocked(prospect)
    )
  );

  readonly blockedProspectCount = computed(() =>
    this.blockedProspects().length
  );

  // Nombre unique de prospects perdus ou bloques.
  // Evite de compter deux fois un prospect concerne
  // par les deux situations.

  readonly excludedProspectCount = computed(() =>
    this.prospects().filter(prospect =>

      this.isLost(prospect) ||

      this.isContactBlocked(prospect)

    ).length
  );

  // ==========================================
  // CONVERSIONS A FINALISER
  // ==========================================

  readonly pendingConversions = computed(() =>
    this.prospects().filter(
      prospect => prospect.status === 'Client'
    )
  );

  // ==========================================
  // COLONNES DU PIPELINE
  // ==========================================

  readonly columns = computed(() =>
    this.stages.map(stage => ({
      ...stage,

      prospects: this.activeProspects().filter(
        prospect => prospect.status === stage.status
      )
    }))
  );

  readonly totalProspects = computed(() =>
    this.columns().reduce(
      (total, column) =>
        total + column.prospects.length,
      0
    )
  );

  // ==========================================
  // ESTIMATIONS FINANCIERES
  // ==========================================

  private normalizeAmount(value: unknown): number {

    if (
      typeof value !== 'number' &&
      typeof value !== 'string'
    ) {

      return 0;

    }

    const amount = Number(value);

    return Number.isFinite(amount) && amount >= 0
      ? amount
      : 0;

  }

  readonly potentialCreationRevenue = computed(() =>
    this.activeProspects().reduce(
      (total, prospect) =>

        total +
        this.normalizeAmount(
          prospect.creationQuote
        ),

      0
    )
  );

  readonly potentialMonthlyRevenue = computed(() =>
    this.activeProspects().reduce(
      (total, prospect) =>

        total +
        this.normalizeAmount(
          prospect.monthlySubscription
        ),

      0
    )
  );

  readonly potentialAnnualRevenue = computed(() =>
    this.potentialMonthlyRevenue() * 12
  );

  formatCurrency(amount: number): string {

    return new Intl.NumberFormat('fr-FR', {

      style: 'currency',

      currency: 'EUR',

      minimumFractionDigits: 0,

      maximumFractionDigits: 2

    }).format(amount);

  }

  // ==========================================
  // DISPONIBILITE DES ACTIONS
  // ==========================================

  readonly actionsDisabled = computed(() =>
    this.moving() ||
    this.loading() ||
    !!this.loadError()
  );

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
  // VALIDATION DES STATUTS
  // ==========================================

  private isCommercialStatus(
    status: string
  ): status is ProspectStatus {

    return this.stages.some(
      stage => stage.status === status
    );

  }

  // ==========================================
  // VERIFICATION DU DEPLACEMENT
  // ==========================================

  canMoveProspect(prospect: Prospect): boolean {

    if (this.actionsDisabled()) {

      return false;

    }

    const current = this.activeProspects().find(
      item => item.id === prospect.id
    );

    if (!current) {

      return false;

    }

    return (

      this.isCommercialStatus(current.status) &&

      !this.isLost(current) &&

      !this.isContactBlocked(current)

    );

  }

  // ==========================================
  // GLISSER-DEPOSER
  // ==========================================

  async drop(
    event: CdkDragDrop<Prospect[]>,
    status: ProspectStatus
  ): Promise<void> {

    if (

      this.actionsDisabled() ||

      event.previousContainer === event.container ||

      !event.isPointerOverContainer

    ) {

      return;

    }

    const prospect = event.item.data as Prospect;

    if (

      !prospect ||

      !this.canMoveProspect(prospect)

    ) {

      return;

    }

    await this.moveProspect(
      prospect.id,
      status
    );

  }

  // ==========================================
  // CHANGEMENT DE STATUT PAR SELECTEUR
  // ==========================================

  async changeStatus(
    prospect: Prospect,
    status: string
  ): Promise<void> {

    if (

      !this.isCommercialStatus(status) ||

      !this.canMoveProspect(prospect)

    ) {

      return;

    }

    await this.moveProspect(
      prospect.id,
      status
    );

  }

  // ==========================================
  // DEPLACEMENT CENTRALISE
  // ==========================================

  async moveProspect(
    prospectId: number,
    status: ProspectStatus
  ): Promise<void> {

    // Une seule modification a la fois.

    if (this.actionsDisabled()) {

      return;

    }

    // Verification du statut de destination.

    if (!this.isCommercialStatus(status)) {

      return;

    }

    // Recuperation du prospect actif.

    const prospect = this.activeProspects().find(
      item => item.id === prospectId
    );

    if (!prospect) {

      return;

    }

    // Verification des protections commerciales.

    if (!this.canMoveProspect(prospect)) {

      return;

    }

    // Aucun changement necessaire.

    if (prospect.status === status) {

      return;

    }

    // Debut de la modification.

    this.moving.set(true);

    this.movingProspectId.set(prospectId);

    this.error.set(null);

    try {

      await this.service.update(
        prospectId,
        { status }
      );

    } catch (error) {

      console.error(error);

      const message =

        error instanceof HttpErrorResponse &&

        typeof error.error?.message === 'string'

          ? error.error.message

          : 'Impossible de déplacer le prospect. Veuillez réessayer.';

      this.error.set(message);

      // Rechargement des donnees pour eviter
      // toute incoherence avec le serveur.

      await this.refresh();

    } finally {

      this.moving.set(false);

      this.movingProspectId.set(null);

    }

  }

  // ==========================================
  // INDICATEUR DE DEPLACEMENT
  // ==========================================

  isMovingProspect(prospectId: number): boolean {

    return this.movingProspectId() === prospectId;

  }

  // ==========================================
  // FERMETURE DU MESSAGE D'ERREUR
  // ==========================================

  dismissError(): void {

    this.error.set(null);

  }

}

