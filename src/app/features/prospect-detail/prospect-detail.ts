
import {
  Component,
  computed,
  inject,
  signal,
  OnInit
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';

import {
  Prospect,
  ProspectStatus,
  ProspectLostReason,
  PROSPECT_LOST_REASONS,
  CreateProspectData,
  UpdateProspectData,
  ProspectsService
} from '../../core/services/prospects';

import {
  ClientsService
} from '../../core/services/clients';

import { InteractionHistory } from './interaction-history/interaction-history';
import { MailComposer } from './mail-composer/mail-composer';

type ReactivationStatus = Exclude<
  ProspectStatus,
  'Client' | 'Perdu'
>;

@Component({
  selector: 'app-prospect-detail',
  standalone: true,
  imports: [
    FormsModule,
    RouterLink,
    InteractionHistory,
    MailComposer
  ],
  templateUrl: './prospect-detail.html',
  styleUrl: './prospect-detail.scss'
})
export class ProspectDetail implements OnInit {

  private readonly route = inject(ActivatedRoute);

  private readonly router = inject(Router);

  private readonly service = inject(ProspectsService);

  private readonly clientsService = inject(ClientsService);

  // ==========================================
  // INITIALISATION
  // ==========================================

  readonly isNew =
    this.route.snapshot.routeConfig?.path === 'prospects/new';

  private readonly id = Number(
    this.route.snapshot.paramMap.get('id')
  );

  readonly prospect = computed(() =>
    this.service.findById(this.id)
  );

  readonly loading = this.service.loading;

  readonly loadError = this.service.error;

  // ==========================================
  // MODIFICATION
  // ==========================================

  readonly saving = signal(false);

  readonly saveError = signal<string | null>(null);

  readonly editing = signal(this.isNew);

  draft: Prospect | null = this.isNew
    ? {
        id: 0,
        name: '',
        location: '',
        email: '',
        phone: '',
        website: '',
        status: 'À contacter',
        notes: '',
        nextFollowUp: '',
        lostReason: null,
        lostAt: null,
        doNotContact: false
      }
    : null;

  readonly statuses: ReactivationStatus[] = [
    'À contacter',
    'Contacté',
    'À relancer',
    'En discussion'
  ];

  // ==========================================
  // SUPPRESSION
  // ==========================================

  readonly deleting = signal(false);

  readonly confirmDelete = signal(false);

  // ==========================================
  // MESSAGERIE
  // ==========================================

  readonly mailOpen = signal(false);

  readonly mailMessage = signal<string | null>(null);

  readonly historyVersion = signal(0);

  // ==========================================
  // CONVERSION EN CLIENT
  // ==========================================

  readonly converting = signal(false);

  readonly confirmConvert = signal(false);

  readonly conversionError = signal<string | null>(null);

  readonly clientsLoading = this.clientsService.loading;

  readonly clientsError = this.clientsService.error;

  readonly linkedClient = computed(() =>

    this.clientsService.clients().find(

      client => client.prospectId === this.id

    )

  );

  readonly isConverted = computed(() =>

    !!this.linkedClient()

  );

  readonly isLegacyClient = computed(() =>

    !this.isNew &&

    this.prospect()?.status === 'Client' &&

    !this.isConverted() &&

    !this.clientsLoading() &&

    !this.clientsError()

  );

  readonly relationReady = computed(() =>

    !this.clientsLoading() &&

    !this.clientsError()

  );

  // ==========================================
  // PROSPECT PERDU
  // ==========================================

  readonly isLost = computed(() =>

    this.prospect()?.status === 'Perdu'

  );

  readonly lostReason = computed(() =>

    this.prospect()?.lostReason ?? null

  );

  readonly lostAt = computed(() =>

    this.prospect()?.lostAt ?? null

  );

  readonly lostReasons = PROSPECT_LOST_REASONS;

  readonly confirmLost = signal(false);

  readonly markingLost = signal(false);

  readonly selectedLostReason =
    signal<ProspectLostReason | ''>('');

  readonly lostDoNotContact = signal(false);

  readonly lostError = signal<string | null>(null);

  // ==========================================
  // RÉACTIVATION
  // ==========================================

  readonly confirmReactivate = signal(false);

  readonly reactivating = signal(false);

  readonly reactivationStatus =
    signal<ReactivationStatus>('À contacter');

  readonly reactivationError =
    signal<string | null>(null);

  // ==========================================
  // OPPOSITION À LA PROSPECTION
  // ==========================================

  readonly contactBlocked = computed(() => {

    const prospect = this.prospect();

    if (!prospect) {
      return false;
    }

    return (

      this.service.isContactBlocked(prospect.id) ||

      this.linkedClient()?.doNotContact === true

    );

  });

  readonly confirmBlockContact = signal(false);

  readonly blockingContact = signal(false);

  readonly blockContactError =
    signal<string | null>(null);

  // ==========================================
  // MESSAGES COMMERCIAUX
  // ==========================================

  readonly commercialMessage =
    signal<string | null>(null);

  readonly commercialWarning = computed(() => {

    if (this.contactBlocked()) {

      return 'Ce contact est protégé par une opposition à la prospection. Les emails commerciaux et les relances sont bloqués.';

    }

    if (this.isLost()) {

      return 'Ce prospect est perdu. Réactive-le avant de reprendre la prospection.';

    }

    return null;

  });

  // ==========================================
  // ACTIONS EN COURS
  // ==========================================

  readonly busy = computed(() =>

    this.saving() ||

    this.deleting() ||

    this.converting() ||

    this.markingLost() ||

    this.reactivating() ||

    this.blockingContact()

  );

  readonly commercialModalOpen = computed(() =>

    this.confirmLost() ||

    this.confirmReactivate() ||

    this.confirmBlockContact()

  );

  readonly modalOpen = computed(() =>

    this.commercialModalOpen() ||

    this.confirmDelete() ||

    this.confirmConvert()

  );

  // ==========================================
  // AUTORISATIONS
  // ==========================================

  readonly canEdit = computed(() =>

    !this.busy() &&

    !this.modalOpen() &&

    !this.mailOpen() &&

    (

      this.isNew ||

      (

        !!this.prospect() &&

        this.relationReady() &&

        !this.isConverted()

      )

    )

  );

  readonly canDelete = computed(() =>

    !this.isNew &&

    !!this.prospect() &&

    this.relationReady() &&

    !this.isConverted() &&

    !this.contactBlocked() &&

    !this.busy() &&

    !this.editing() &&

    !this.mailOpen() &&

    !this.commercialModalOpen() &&

    !this.confirmConvert()

  );

  readonly canConvert = computed(() =>

    !this.isNew &&

    !!this.prospect() &&

    this.relationReady() &&

    !this.isConverted() &&

    !this.isLost() &&

    !this.busy() &&

    !this.editing() &&

    !this.mailOpen() &&

    !this.commercialModalOpen() &&

    !this.confirmDelete()

  );

  readonly canSendMail = computed(() =>

    !this.isNew &&

    !!this.prospect()?.email?.trim() &&

    this.relationReady() &&

    !this.isConverted() &&

    !this.isLegacyClient() &&

    !this.isLost() &&

    !this.contactBlocked() &&

    !this.busy() &&

    !this.editing() &&

    !this.mailOpen() &&

    !this.modalOpen() &&

    this.service.canSendCommercialEmail(this.id)

  );

  readonly canScheduleFollowUp = computed(() =>

    !this.isNew &&

    !this.isConverted() &&

    !this.isLegacyClient() &&

    !this.isLost() &&

    !this.contactBlocked() &&

    this.service.canScheduleFollowUp(this.id)

  );

  readonly canMarkAsLost = computed(() =>

    !this.isNew &&

    !!this.prospect() &&

    this.relationReady() &&

    !this.isConverted() &&

    !this.isLegacyClient() &&

    !this.isLost() &&

    !this.busy() &&

    !this.editing() &&

    !this.mailOpen() &&

    !this.modalOpen()

  );

  readonly canReactivate = computed(() =>

    !this.isNew &&

    !!this.prospect() &&

    this.relationReady() &&

    !this.isConverted() &&

    this.isLost() &&

    !this.busy() &&

    !this.editing() &&

    !this.mailOpen() &&

    !this.modalOpen()

  );

  readonly canBlockContact = computed(() =>

    !this.isNew &&

    !!this.prospect() &&

    this.relationReady() &&

    !this.isConverted() &&

    !this.prospect()?.doNotContact &&

    !this.busy() &&

    !this.editing() &&

    !this.mailOpen() &&

    !this.modalOpen()

  );

  // ==========================================
  // HISTORIQUE
  // ==========================================

  readonly historyReadOnly = computed(() =>

    this.isConverted() ||

    this.isLegacyClient() ||

    !this.relationReady() ||

    this.busy() ||

    this.modalOpen()

  );

  // ==========================================
  // INITIALISATION DU COMPOSANT
  // ==========================================

  ngOnInit(): void {

    if (!this.isNew) {

      void this.service.loadCommercialData();

    }

  }

  refreshClients(): void {

    void this.service.loadCommercialData();

  }

  // ==========================================
  // GESTION DES ERREURS
  // ==========================================

  private getErrorMessage(

    error: unknown,

    fallback: string

  ): string {

    if (

      error instanceof HttpErrorResponse &&

      typeof error.error?.message === 'string'

    ) {

      return error.error.message;

    }

    if (

      error instanceof Error &&

      !(error instanceof HttpErrorResponse) &&

      error.message

    ) {

      return error.message;

    }

    return fallback;

  }

  private refreshHistory(): void {

    this.historyVersion.update(

      value => value + 1

    );

  }

  private clearMessages(): void {

    this.saveError.set(null);

    this.mailMessage.set(null);

    this.commercialMessage.set(null);

  }

  private async refreshAfterConflict(

    error: unknown

  ): Promise<void> {

    if (

      error instanceof HttpErrorResponse &&

      error.status === 409

    ) {

      await this.service.loadCommercialData();

    }

  }

  // ==========================================
  // FORMATAGE DES DATES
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

      month: 'long',

      year: 'numeric'

    }).format(date);

  }

  // ==========================================
  // OUVERTURE DU COMPOSITEUR
  // ==========================================

  openMail(): void {

    if (!this.canSendMail()) {
      return;
    }

    this.clearMessages();

    this.mailOpen.set(true);

  }

  closeMail(): void {

    this.mailOpen.set(false);

  }

  onMailSent(message: string): void {

    this.mailOpen.set(false);

    this.mailMessage.set(message);

    this.refreshHistory();

  }

  // ==========================================
  // MODIFICATION DU PROSPECT
  // ==========================================

  startEditing(): void {

    const current = this.prospect();

    if (!current || !this.canEdit()) {
      return;
    }

    this.draft = { ...current };

    this.clearMessages();

    this.editing.set(true);

  }

  cancelEditing(): void {

    if (this.saving()) {
      return;
    }

    if (this.isNew) {

      void this.router.navigate(['/prospects']);

      return;

    }

    this.draft = null;

    this.saveError.set(null);

    this.editing.set(false);

  }

  // ==========================================
  // CONSTRUCTION DES DONNÉES À ENREGISTRER
  // ==========================================

  private buildSaveData(

    draft: Prospect

  ): CreateProspectData {

    const current = this.prospect();

    const data: CreateProspectData = {

      name: draft.name.trim(),

      location: draft.location,

      email: draft.email,

      phone: draft.phone,

      website: draft.website,

      status: draft.status,

      notes: draft.notes,

      needs: draft.needs,

      creationQuote: draft.creationQuote,

      monthlySubscription: draft.monthlySubscription,

      firstContact: draft.firstContact || null,

      nextFollowUp: draft.nextFollowUp || null

    };

    // Le statut Perdu est conservé pendant
    // une modification classique de la fiche.

    if (current?.status === 'Perdu') {

      data.status = 'Perdu';

      data.lostReason = current.lostReason;

      data.nextFollowUp = null;

    }

    // Ne jamais lever implicitement une
    // opposition existante.

    if (draft.doNotContact === true) {

      data.doNotContact = true;

    }

    if (

      data.status === 'Client' ||

      data.status === 'Perdu' ||

      this.contactBlocked() ||

      data.doNotContact === true

    ) {

      data.nextFollowUp = null;

    }

    return data;

  }

  // ==========================================
  // ENREGISTREMENT
  // ==========================================

  async save(): Promise<void> {

    if (

      !this.draft ||

      !this.draft.name.trim() ||

      this.busy()

    ) {

      return;

    }

    if (!this.isNew && !this.canEdit()) {

      this.saveError.set(

        'Cette fiche prospect ne peut plus être modifiée.'

      );

      return;

    }

    const current = this.prospect();

    if (

      this.draft.status === 'Client' &&

      (

        this.isNew ||

        current?.status !== 'Client'

      )

    ) {

      this.saveError.set(

        'Utilise la conversion pour transformer ce prospect en client.'

      );

      return;

    }

    if (

      this.draft.status === 'Perdu' &&

      current?.status !== 'Perdu'

    ) {

      this.saveError.set(

        'Utilise l’action Marquer comme perdu pour renseigner le motif de perte.'

      );

      return;

    }

    this.saving.set(true);

    this.clearMessages();

    try {

      const data = this.buildSaveData(this.draft);

      if (this.isNew) {

        const created =
          await this.service.create(data);

        await this.router.navigate([

          '/prospects',

          created.id

        ]);

        return;

      }

      const changes: UpdateProspectData = {

        ...data

      };

      await this.service.update(

        this.id,

        changes

      );

      this.draft = null;

      this.editing.set(false);

      this.refreshHistory();

    } catch (error) {

      console.error(error);

      this.saveError.set(

        this.getErrorMessage(

          error,

          'Impossible d’enregistrer le prospect.'

        )

      );

      await this.refreshAfterConflict(error);

    } finally {

      this.saving.set(false);

    }

  }

  // ==========================================
  // MARQUER COMME PERDU
  // ==========================================

  openLost(): void {

    if (!this.canMarkAsLost()) {
      return;
    }

    this.clearMessages();

    this.selectedLostReason.set('');

    this.lostDoNotContact.set(
      this.contactBlocked()
    );

    this.lostError.set(null);

    this.confirmLost.set(true);

  }

  cancelLost(): void {

    if (this.markingLost()) {
      return;
    }

    this.confirmLost.set(false);

    this.selectedLostReason.set('');

    this.lostDoNotContact.set(false);

    this.lostError.set(null);

  }

  async markAsLost(): Promise<void> {

    const reason = this.selectedLostReason();

    if (

      !this.confirmLost() ||

      this.busy() ||

      this.isNew ||

      this.isConverted() ||

      this.isLegacyClient() ||

      this.isLost() ||

      !this.relationReady() ||

      !this.prospect() ||

      this.editing() ||

      this.mailOpen()

    ) {

      return;

    }

    if (

      !reason ||

      !this.lostReasons.includes(reason)

    ) {

      this.lostError.set(

        'Sélectionne un motif de perte.'

      );

      return;

    }

    this.markingLost.set(true);

    this.lostError.set(null);

    try {

      const prospect = await this.service.markAsLost(

        this.id,

        reason,

        this.lostDoNotContact() ||

        this.contactBlocked()

      );

      this.confirmLost.set(false);

      this.selectedLostReason.set('');

      this.lostDoNotContact.set(false);

      this.commercialMessage.set(

        prospect.doNotContact

          ? 'Le prospect a été marqué comme perdu. La prospection est également bloquée.'

          : 'Le prospect a été marqué comme perdu. Ses relances ont été retirées.'

      );

      this.refreshHistory();

    } catch (error) {

      console.error(error);

      this.lostError.set(

        this.getErrorMessage(

          error,

          'Impossible de marquer ce prospect comme perdu.'

        )

      );

      await this.refreshAfterConflict(error);

    } finally {

      this.markingLost.set(false);

    }

  }

  // ==========================================
  // RÉACTIVATION
  // ==========================================

  openReactivation(): void {

    if (!this.canReactivate()) {
      return;
    }

    this.clearMessages();

    this.reactivationStatus.set('À contacter');

    this.reactivationError.set(null);

    this.confirmReactivate.set(true);

  }

  cancelReactivation(): void {

    if (this.reactivating()) {
      return;
    }

    this.confirmReactivate.set(false);

    this.reactivationError.set(null);

  }

  async reactivateProspect(): Promise<void> {

    if (

      !this.confirmReactivate() ||

      this.busy() ||

      !this.isLost() ||

      this.isConverted() ||

      !this.relationReady() ||

      this.editing() ||

      this.mailOpen()

    ) {

      return;

    }

    const status = this.reactivationStatus();

    if (!this.statuses.includes(status)) {

      this.reactivationError.set(

        'Sélectionne un statut valide.'

      );

      return;

    }

    this.reactivating.set(true);

    this.reactivationError.set(null);

    try {

      await this.service.reactivate(

        this.id,

        status

      );

      this.confirmReactivate.set(false);

      this.commercialMessage.set(

        this.contactBlocked()

          ? 'Le prospect a été réactivé. Son opposition à la prospection reste active.'

          : 'Le prospect a été réactivé avec succès.'

      );

      this.refreshHistory();

    } catch (error) {

      console.error(error);

      this.reactivationError.set(

        this.getErrorMessage(

          error,

          'Impossible de réactiver ce prospect.'

        )

      );

      await this.refreshAfterConflict(error);

    } finally {

      this.reactivating.set(false);

    }

  }

  // ==========================================
  // OPPOSITION À LA PROSPECTION
  // ==========================================

  openBlockContact(): void {

    if (!this.canBlockContact()) {
      return;
    }

    this.clearMessages();

    this.blockContactError.set(null);

    this.confirmBlockContact.set(true);

  }

  cancelBlockContact(): void {

    if (this.blockingContact()) {
      return;
    }

    this.confirmBlockContact.set(false);

    this.blockContactError.set(null);

  }

  async blockContact(): Promise<void> {

    if (

      !this.confirmBlockContact() ||

      this.busy() ||

      !this.prospect() ||

      this.isConverted() ||

      this.prospect()?.doNotContact === true ||

      !this.relationReady() ||

      this.editing() ||

      this.mailOpen()

    ) {

      return;

    }

    this.blockingContact.set(true);

    this.blockContactError.set(null);

    try {

      await this.service.blockContact(this.id);

      this.confirmBlockContact.set(false);

      this.commercialMessage.set(

        'L’opposition à la prospection a été enregistrée. Les relances et les envois commerciaux sont bloqués.'

      );

      this.refreshHistory();

    } catch (error) {

      console.error(error);

      this.blockContactError.set(

        this.getErrorMessage(

          error,

          'Impossible d’enregistrer cette opposition.'

        )

      );

      await this.refreshAfterConflict(error);

    } finally {

      this.blockingContact.set(false);

    }

  }

  // ==========================================
  // SUPPRESSION
  // ==========================================

  async deleteProspect(): Promise<void> {

    if (!this.canDelete()) {
      return;
    }

    this.deleting.set(true);

    this.saveError.set(null);

    try {

      await this.service.remove(this.id);

      this.confirmDelete.set(false);

      await this.router.navigate(['/prospects']);

    } catch (error) {

      console.error(error);

      this.saveError.set(

        this.getErrorMessage(

          error,

          'Impossible de supprimer le prospect.'

        )

      );

      await this.refreshAfterConflict(error);

    } finally {

      this.deleting.set(false);

    }

  }

  // ==========================================
  // CONFIRMATION DE CONVERSION
  // ==========================================

  openConversion(): void {

    if (

      !this.canConvert() ||

      this.modalOpen()

    ) {

      return;

    }

    this.clearMessages();

    this.conversionError.set(null);

    this.confirmConvert.set(true);

  }

  cancelConversion(): void {

    if (this.converting()) {
      return;
    }

    this.confirmConvert.set(false);

    this.conversionError.set(null);

  }

  // ==========================================
  // CONVERSION EN CLIENT
  // ==========================================

  async convertToClient(): Promise<void> {

    if (!this.canConvert()) {
      return;
    }

    this.converting.set(true);

    this.conversionError.set(null);

    try {

      const client =
        await this.clientsService.convertProspect(

          this.id

        );

      this.confirmConvert.set(false);

      await this.service.load();

      await this.router.navigate([

        '/clients',

        client.id

      ]);

    } catch (error) {

      console.error(error);

      if (

        error instanceof HttpErrorResponse &&

        error.status === 409

      ) {

        await this.service.loadCommercialData();

        const existingClient = this.linkedClient();

        if (existingClient) {

          this.confirmConvert.set(false);

          await this.router.navigate([

            '/clients',

            existingClient.id

          ]);

          return;

        }

        this.conversionError.set(

          this.getErrorMessage(

            error,

            'Impossible de confirmer la conversion.'

          )

        );

      } else {

        this.conversionError.set(

          'Impossible de confirmer la conversion. Vérifie la liste des clients avant de réessayer.'

        );

        await this.service.loadCommercialData();

      }

    } finally {

      this.converting.set(false);

    }

  }

}
