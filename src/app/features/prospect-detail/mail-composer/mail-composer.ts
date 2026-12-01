import {
  Component,
  input,
  output,
  inject,
  signal,
  computed,
  OnInit,
  OnDestroy
} from '@angular/core';

import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';

import {
  Prospect,
  ProspectsService
} from '../../../core/services/prospects';

import {
  Client,
  ClientsService
} from '../../../core/services/clients';

import {
  MailService,
  MailInput,
  MailResponse
} from '../../../core/services/mail';

import { Email } from '../../../core/services/emails';

import {
  Draft,
  DraftInput,
  DraftMode,
  DraftsService
} from '../../../core/services/drafts';

export type MailMode = DraftMode;

type SaveState =
  'idle' |
  'pending' |
  'saving' |
  'saved' |
  'error';

@Component({
  selector: 'app-mail-composer',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './mail-composer.html',
  styleUrl: './mail-composer.scss'
})
export class MailComposer implements OnInit, OnDestroy {

  // ==========================================
  // SERVICES
  // ==========================================

  private readonly service = inject(MailService);
  private readonly draftsService = inject(DraftsService);
  private readonly clientsService = inject(ClientsService);
  private readonly prospectsService = inject(ProspectsService);

  // ==========================================
  // INPUTS ET OUTPUTS
  // ==========================================

  readonly mode = input<MailMode>('prospect');

  readonly prospect = input<Prospect | null>(null);
  readonly client = input<Client | null>(null);

  readonly originalEmail = input<Email | null>(null);
  readonly draft = input<Draft | null>(null);

  readonly closed = output<void>();
  readonly sent = output<string>();

  // ==========================================
  // ETATS
  // ==========================================

  readonly sending = signal(false);
  readonly closing = signal(false);
  readonly deleting = signal(false);

  readonly sendConfirmed = signal(false);

  readonly error = signal<string | null>(null);

  readonly protectionMessage = signal<string | null>(null);

  readonly contactBlocked = signal(false);
  readonly prospectLost = signal(false);

  readonly draftId = signal<number | null>(null);
  readonly saveState = signal<SaveState>('idle');
  readonly savedAt = signal<Date | null>(null);

  private saveTimer:
    ReturnType<typeof setTimeout> | null = null;

  private savePromise: Promise<boolean> | null = null;

  private revision = 0;
  private savedRevision = 0;
  private destroyed = false;

  recipient = '';
  subject = '';
  content = '';

  // ==========================================
  // MODE DE REDACTION
  // ==========================================

  readonly effectiveMode = computed<MailMode>(() => {

    const draft = this.draft();

    if (draft) {

      if (
        draft.mode === 'prospect' &&
        draft.clientId !== null &&
        draft.clientId !== undefined
      ) {
        return 'client';
      }

      if (
        draft.mode === 'prospect' &&
        !draft.prospect
      ) {
        return 'new';
      }

      if (
        draft.mode === 'reply' &&
        draft.originalEmail?.folder !== 'INBOX'
      ) {
        return 'new';
      }

      return draft.mode;

    }

    return this.mode();

  });

  // ==========================================
  // PROSPECT ASSOCIE
  // ==========================================

  readonly effectiveProspectId = computed(() => {

    const draft = this.draft();

    if (draft) {
      return draft.prospectId ?? null;
    }

    return (
      this.prospect()?.id ??
      this.client()?.prospectId ??
      this.originalEmail()?.prospectId ??
      null
    );

  });

  // ==========================================
  // CLIENT ASSOCIE
  // ==========================================

  readonly effectiveClientId = computed(() => {

    const draft = this.draft();

    if (draft) {
      return draft.clientId ?? null;
    }

    return (
      this.client()?.id ??
      this.originalEmail()?.clientId ??
      null
    );

  });

  // ==========================================
  // MESSAGE ORIGINAL
  // ==========================================

  readonly effectiveOriginalEmail = computed(() =>
    this.draft()
      ? this.draft()?.originalEmail ?? null
      : this.originalEmail()
  );

  // ==========================================
  // ETAT DU FORMULAIRE
  // ==========================================

  readonly busy = computed(() =>
    this.sending() ||
    this.closing() ||
    this.deleting()
  );

  readonly sendingBlocked = computed(() =>
    this.contactBlocked() ||
    this.clientArchived() ||
    (
      this.prospectLost() &&
      this.effectiveMode() !== 'reply'
    )
  );

  readonly lostReply = computed(() =>
    this.prospectLost() &&
    !this.contactBlocked() &&
    this.effectiveMode() === 'reply'
  );

  // ==========================================
  // TITRE DE LA FENETRE
  // ==========================================

  readonly title = computed(() => {

    switch (this.effectiveMode()) {

      case 'reply':
        return 'Répondre au message';

      case 'forward':
        return 'Transférer le message';

      case 'client':
        return this.draft()
          ? 'Modifier le brouillon client'
          : 'Nouveau message client';

      default:
        return this.draft()
          ? 'Modifier le brouillon'
          : 'Nouveau message';

    }

  });

  // ==========================================
  // VERROUILLAGE DU DESTINATAIRE
  // ==========================================

  readonly recipientLocked = computed(() =>
    this.effectiveMode() === 'prospect' ||
    this.effectiveMode() === 'client' ||
    this.effectiveMode() === 'reply'
  );

  readonly clientArchived = computed(() =>
    this.effectiveMode() === 'client' &&
    (
      this.draft()?.client?.status === 'Archivé' ||
      this.client()?.status === 'Archivé'
    )
  );

  // ==========================================
  // INDICATEUR DE SAUVEGARDE
  // ==========================================

  readonly saveLabel = computed(() => {

    switch (this.saveState()) {

      case 'pending':
        return 'Modifications non enregistrées';

      case 'saving':
        return 'Enregistrement en cours...';

      case 'saved': {

        const date = this.savedAt();

        return date
          ? `Brouillon enregistré à ${date.toLocaleTimeString(
              'fr-FR',
              {
                hour: '2-digit',
                minute: '2-digit'
              }
            )}`
          : 'Brouillon enregistré';

      }

      case 'error':
        return 'Échec de la sauvegarde';

      default:
        return 'Sauvegarde automatique activée';

    }

  });

  // ==========================================
  // NORMALISATION DES ADRESSES
  // ==========================================

  private normalizeEmail(
    value: string | null | undefined
  ): string {

    return (value ?? '').trim().toLowerCase();

  }

  // ==========================================
  // PROTECTIONS COMMERCIALES
  // ==========================================

  private refreshProtection(): void {

    const recipient = this.normalizeEmail(
      this.recipient
    );

    const mode = this.effectiveMode();

    const prospectId = this.effectiveProspectId();
    const clientId = this.effectiveClientId();

    const prospects = this.prospectsService.prospects();

    const clients = this.clientsService.clients();

    const associatedProspects = prospects.filter(
      prospect =>

        (
          this.recipientLocked() &&
          prospect.id === prospectId
        ) ||

        (
          !!recipient &&
          this.normalizeEmail(prospect.email) === recipient
        )

    );

    const associatedClients = clients.filter(
      client =>

        (
          this.recipientLocked() &&
          client.id === clientId
        ) ||

        (
          !!recipient &&
          this.normalizeEmail(client.email) === recipient
        ) ||

        associatedProspects.some(
          prospect => prospect.id === client.prospectId
        )

    );

    const directProspect = this.recipientLocked()
      ? this.prospect()
      : null;

    const directClient = this.recipientLocked()
      ? this.client()
      : null;

    const blocked =

      !!directProspect?.doNotContact ||

      !!directClient?.doNotContact ||

      associatedProspects.some(
        prospect =>

          prospect.doNotContact ||

          this.prospectsService.isContactBlocked(
            prospect.id
          )

      ) ||

      associatedClients.some(
        client => client.doNotContact
      );

    const lost =

      directProspect?.status === 'Perdu' ||

      associatedProspects.some(
        prospect => prospect.status === 'Perdu'
      ) ||

      prospects.some(
        prospect =>

          prospect.status === 'Perdu' &&

          associatedClients.some(
            client => client.prospectId === prospect.id
          )

      );

    this.contactBlocked.set(blocked);
    this.prospectLost.set(lost);

    if (blocked) {

      this.protectionMessage.set(
        'Ce destinataire est protégé contre la prospection. Aucun e-mail ne peut lui être envoyé depuis le CRM.'
      );

      return;

    }

    if (lost) {

      this.protectionMessage.set(
        mode === 'reply'

          ? 'Ce prospect est perdu. Seule une réponse manuelle non commerciale est autorisée après confirmation.'

          : 'Ce prospect est perdu. Les nouveaux messages commerciaux sont interdits.'
      );

      return;

    }

    this.protectionMessage.set(null);

  }

  // ==========================================
  // CHARGEMENT DES PROTECTIONS
  // ==========================================

  private async loadProtection(): Promise<void> {

    try {

      await this.prospectsService.loadCommercialData();

      if (!this.destroyed) {

        this.refreshProtection();

      }

    } catch (error) {

      console.error(error);

    }

  }

  // ==========================================
  // INITIALISATION
  // ==========================================

  ngOnInit(): void {

    this.initializeForm();

    this.refreshProtection();

    void this.loadProtection();

  }

  private initializeForm(): void {

    const draft = this.draft();

    // Reouverture d'un brouillon existant

    if (draft) {

      this.draftId.set(draft.id);

      this.recipient = draft.toEmail;
      this.subject = draft.subject;
      this.content = draft.content;

      if (
        this.effectiveMode() === 'prospect' &&
        draft.prospect
      ) {

        this.recipient = draft.prospect.email || '';

      }

      if (
        this.effectiveMode() === 'client' &&
        draft.client
      ) {

        this.recipient = draft.client.email || '';

      }

      if (
        this.effectiveMode() === 'reply' &&
        draft.originalEmail
      ) {

        this.recipient = draft.originalEmail.fromEmail;

      }

      this.savedAt.set(new Date(draft.updatedAt));
      this.saveState.set('saved');

      if (this.clientArchived()) {

        this.error.set(
          'Ce client est archivé. Réactivez-le avant de lui envoyer un message.'
        );

      } else if (
        this.effectiveMode() === 'client' &&
        !draft.client
      ) {

        this.error.set(
          'Impossible de récupérer les informations du client.'
        );

      } else if (
        this.recipient !== draft.toEmail
      ) {

        this.error.set(
          'L’adresse du destinataire a changé depuis la création du brouillon. Vérifiez-la avant l’envoi.'
        );

      }

      if (
        this.recipient !== draft.toEmail ||
        this.effectiveMode() !== draft.mode
      ) {

        this.onFieldChange();

      }

      return;

    }

    const prospect = this.prospect();
    const client = this.client();
    const email = this.originalEmail();

    // Nouveau message depuis un prospect

    if (this.mode() === 'prospect' && prospect) {

      this.recipient = prospect.email || '';

    }

    // Nouveau message depuis un client

    if (this.mode() === 'client' && client) {

      this.recipient = client.email || '';

      if (client.status === 'Archivé') {

        this.error.set(
          'Ce client est archivé. Réactivez-le avant de lui envoyer un message.'
        );

      }

    }

    // Reponse a un message

    if (this.mode() === 'reply' && email) {

      this.recipient = email.fromEmail;

      this.subject = /^re:/i.test(email.subject)
        ? email.subject
        : `Re: ${email.subject}`;

      this.content =
        '\n\n' + this.quoteOriginal(email);

      this.revision++;

    }

    // Transfert d'un message

    if (this.mode() === 'forward' && email) {

      this.subject = /^tr:/i.test(email.subject)
        ? email.subject
        : `Tr: ${email.subject}`;

      this.content =
        '\n\n' + this.quoteOriginal(email);

      this.revision++;

    }

  }

  // ==========================================
  // CITATION DU MESSAGE ORIGINAL
  // ==========================================

  private quoteOriginal(email: Email): string {

    const date = new Date(
      email.receivedAt
    ).toLocaleString('fr-FR');

    return [
      '---------- Message original ----------',
      `De : ${email.fromName} <${email.fromEmail}>`,
      `Date : ${date}`,
      `À : ${email.toEmail}`,
      `Objet : ${email.subject}`,
      '',
      email.textContent || ''
    ].join('\n');

  }

  // ==========================================
  // DONNEES DU BROUILLON
  // ==========================================

  private getDraftData(): DraftInput {

    return {

      mode: this.effectiveMode(),

      toEmail: this.recipient,
      subject: this.subject,
      content: this.content,

      prospectId: this.effectiveProspectId(),
      clientId: this.effectiveClientId(),

      originalEmailId:
        this.effectiveOriginalEmail()?.id ?? null

    };

  }

  private hasContent(): boolean {

    return Boolean(
      this.recipient.trim() ||
      this.subject.trim() ||
      this.content.trim()
    );

  }

  // ==========================================
  // SAUVEGARDE AUTOMATIQUE
  // ==========================================

  private clearSaveTimer(): void {

    if (this.saveTimer !== null) {

      clearTimeout(this.saveTimer);
      this.saveTimer = null;

    }

  }

  onFieldChange(): void {

    if (
      this.busy() ||
      this.destroyed ||
      this.sendConfirmed()
    ) {
      return;
    }

    this.refreshProtection();

    this.revision++;

    this.saveState.set('pending');

    this.clearSaveTimer();

    this.saveTimer = setTimeout(() => {

      this.saveTimer = null;

      void this.saveDraft();

    }, 2000);

  }

  // ==========================================
  // UNE SEULE SAUVEGARDE SIMULTANEE
  // ==========================================

  async saveDraft(): Promise<boolean> {

    this.clearSaveTimer();

    if (this.sendConfirmed()) {
      return true;
    }

    if (this.savePromise) {

      const success = await this.savePromise;

      if (!success) return false;

      if (this.savedRevision === this.revision) {
        return true;
      }

      return this.saveDraft();

    }

    if (this.savedRevision === this.revision) {
      return true;
    }

    if (!this.draftId() && !this.hasContent()) {

      this.savedRevision = this.revision;
      this.saveState.set('idle');

      return true;

    }

    const currentRevision = this.revision;
    const data = this.getDraftData();

    const promise = this.persistDraft(
      data,
      currentRevision
    );

    this.savePromise = promise;

    try {

      return await promise;

    } finally {

      if (this.savePromise === promise) {

        this.savePromise = null;

      }

    }

  }

  // ==========================================
  // ENREGISTREMENT DU BROUILLON
  // ==========================================

  private async persistDraft(
    data: DraftInput,
    revision: number
  ): Promise<boolean> {

    this.saveState.set('saving');

    try {

      const id = this.draftId();

      const draft = id !== null

        ? await this.draftsService.update(id, data)

        : await this.draftsService.create(data);

      this.draftId.set(draft.id);

      this.savedRevision = revision;

      this.savedAt.set(new Date(draft.updatedAt));

      this.saveState.set(
        this.savedRevision === this.revision
          ? 'saved'
          : 'pending'
      );

      return true;

    } catch (error) {

      console.error(error);

      this.saveState.set('error');

      return false;

    }

  }

  // ==========================================
  // FERMETURE DU COMPOSITEUR
  // ==========================================

  async close(): Promise<void> {

    if (this.busy()) return;

    if (this.sendConfirmed()) {

      this.closed.emit();
      return;

    }

    this.closing.set(true);
    this.error.set(null);

    try {

      const success = await this.saveDraft();

      if (!success) {

        this.error.set(
          'Impossible de sauvegarder le brouillon. Le message reste ouvert.'
        );

        return;

      }

      this.closed.emit();

    } finally {

      this.closing.set(false);

    }

  }

  // ==========================================
  // SUPPRESSION DU BROUILLON
  // ==========================================

  async discard(): Promise<void> {

    if (this.busy()) return;

    if (!confirm(
      'Supprimer définitivement ce brouillon ?'
    )) {
      return;
    }

    this.deleting.set(true);
    this.error.set(null);

    this.clearSaveTimer();

    try {

      if (this.savePromise) {

        await this.savePromise;

      }

      const id = this.draftId();

      if (id !== null) {

        await this.draftsService.remove(id);

        this.draftId.set(null);

      }

      this.closed.emit();

    } catch (error) {

      console.error(error);

      this.error.set(
        'Impossible de supprimer le brouillon.'
      );

    } finally {

      this.deleting.set(false);

    }

  }

  // ==========================================
  // VERIFICATION DE L'ADRESSE
  // ==========================================

  private async verifyCurrentAddress(
    currentEmail: string | null | undefined,
    contactType: string
  ): Promise<boolean> {

    const email = currentEmail?.trim() || '';

    if (!email) {

      this.error.set(
        `Ce ${contactType} ne possède pas d’adresse e-mail.`
      );

      return false;

    }

    if (
      this.normalizeEmail(email) !==
      this.normalizeEmail(this.recipient)
    ) {

      this.recipient = email;

      this.revision++;

      this.refreshProtection();

      const saved = await this.saveDraft();

      this.error.set(

        saved

          ? 'L’adresse du destinataire a changé. Vérifiez-la avant de confirmer à nouveau l’envoi.'

          : 'L’adresse du destinataire a changé et le brouillon n’a pas pu être sauvegardé.'

      );

      return false;

    }

    return true;

  }

  // ==========================================
  // VERIFICATION DU PROSPECT
  // ==========================================

  private async verifyProspectRecipient(
    prospectId: number
  ): Promise<boolean> {

    const prospect = this.prospectsService.prospects()
      .find(item => item.id === prospectId);

    if (!prospect) {

      this.error.set(
        'Impossible de récupérer le prospect.'
      );

      return false;

    }

    if (
      prospect.doNotContact ||
      this.prospectsService.isContactBlocked(prospectId)
    ) {

      this.contactBlocked.set(true);

      this.protectionMessage.set(
        'Ce prospect est protégé contre la prospection.'
      );

      this.error.set(this.protectionMessage());

      return false;

    }

    if (prospect.status === 'Perdu') {

      this.prospectLost.set(true);

      this.protectionMessage.set(
        'Ce prospect est perdu. Les nouveaux messages commerciaux sont interdits.'
      );

      this.error.set(this.protectionMessage());

      return false;

    }

    if (prospect.status === 'Client') {

      this.error.set(
        'Ce prospect a été converti. Utilisez sa fiche client pour envoyer un message.'
      );

      return false;

    }

    return this.verifyCurrentAddress(
      prospect.email,
      'prospect'
    );

  }

  // ==========================================
  // VERIFICATION DU CLIENT
  // ==========================================

  private async verifyClientRecipient(
    clientId: number
  ): Promise<boolean> {

    const client = await this.clientsService.getById(
      clientId
    );

    if (client.status === 'Archivé') {

      this.error.set(
        'Ce client est archivé. Réactivez-le avant de lui envoyer un message.'
      );

      return false;

    }

    if (client.doNotContact) {

      this.contactBlocked.set(true);

      this.protectionMessage.set(
        'Ce client est protégé contre la prospection. L’envoi est interdit.'
      );

      this.error.set(this.protectionMessage());

      return false;

    }

    return this.verifyCurrentAddress(
      client.email,
      'client'
    );

  }

  // ==========================================
  // CONFIRMATION D'UNE REPONSE NON COMMERCIALE
  // ==========================================

  private confirmLostProspectReply(): boolean {

    return confirm(

      'Ce prospect a été marqué comme perdu.\n\n' +

      'Seule une réponse manuelle non commerciale est autorisée.\n\n' +

      'Confirmez-vous que ce message ne contient aucune relance commerciale ni nouvelle proposition de prestation ?'

    );

  }

  // ==========================================
  // ENVOI D'UNE REPONSE
  // ==========================================

  private async sendReply(
    originalEmail: Email,
    data: MailInput
  ): Promise<MailResponse | null> {

    if (originalEmail.folder !== 'INBOX') {

      this.error.set(
        'Seuls les messages reçus peuvent faire l’objet d’une réponse.'
      );

      return null;

    }

    let confirmed = false;

    if (this.lostReply()) {

      confirmed = this.confirmLostProspectReply();

      if (!confirmed) {

        this.error.set(
          'Envoi annulé. Le brouillon est conservé.'
        );

        return null;

      }

    }

    try {

      return await this.service.reply(
        originalEmail.id,
        {
          ...data,
          confirmLostReply: confirmed
        }
      );

    } catch (error) {

      const requiresConfirmation =

        error instanceof HttpErrorResponse &&

        error.status === 409 &&

        error.error?.code ===
          'LOST_REPLY_CONFIRMATION_REQUIRED';

      if (
        !requiresConfirmation ||
        confirmed ||
        this.destroyed
      ) {

        throw error;

      }

      // Le serveur a refuse le premier envoi
      // avant transmission au serveur SMTP.

      this.prospectLost.set(true);

      this.protectionMessage.set(
        'Ce prospect est perdu. Seule une réponse non commerciale est autorisée.'
      );

      if (!this.confirmLostProspectReply()) {

        this.error.set(
          'Envoi annulé. Le brouillon est conservé.'
        );

        return null;

      }

      // Une seule nouvelle tentative, uniquement
      // apres confirmation explicite.

      return await this.service.reply(
        originalEmail.id,
        {
          ...data,
          confirmLostReply: true
        }
      );

    }

  }

  // ==========================================
  // GESTION DES ERREURS D'ENVOI
  // ==========================================

  private handleSendError(error: unknown): void {

    console.error(error);

    if (error instanceof HttpErrorResponse) {

      const code = error.error?.code;

      const message =
        typeof error.error?.message === 'string'
          ? error.error.message
          : null;

      if (
        error.status === 409 &&
        code === 'CONTACT_BLOCKED'
      ) {

        this.contactBlocked.set(true);

        this.protectionMessage.set(
          message ||
          'Ce destinataire est protégé contre la prospection.'
        );

        this.error.set(
          'Envoi interdit. Le brouillon est conservé.'
        );

        return;

      }

      if (
        error.status === 409 &&
        code === 'PROSPECT_LOST'
      ) {

        this.prospectLost.set(true);

        this.protectionMessage.set(
          message ||
          'Ce prospect est perdu. L’envoi commercial est interdit.'
        );

        this.error.set(
          'Envoi interdit. Le brouillon est conservé.'
        );

        return;

      }

      if (
        error.status === 409 &&
        code === 'LOST_REPLY_CONFIRMATION_REQUIRED'
      ) {

        this.prospectLost.set(true);

        this.protectionMessage.set(
          'Une confirmation spécifique est nécessaire pour répondre à ce prospect perdu.'
        );

        this.error.set(
          'Réponse non envoyée. Le brouillon est conservé.'
        );

        return;

      }

      if ([400, 404, 409].includes(error.status)) {

        this.error.set(
          message ||
          'Impossible d’envoyer le message.'
        );

        return;

      }

    }

    this.error.set(
      'Envoi non confirmé. Vérifiez avant de réessayer pour éviter un doublon.'
    );

  }

  // ==========================================
  // ENVOI DU MESSAGE
  // ==========================================

  async send(): Promise<void> {

    if (
      this.busy() ||
      this.sendConfirmed() ||
      !this.subject.trim() ||
      !this.content.trim()
    ) {
      return;
    }

    const mode = this.effectiveMode();

    const prospectId = this.effectiveProspectId();
    const clientId = this.effectiveClientId();

    const originalEmail = this.effectiveOriginalEmail();

    if (mode === 'prospect' && prospectId === null) {

      this.error.set('Prospect introuvable.');
      return;

    }

    if (mode === 'client' && clientId === null) {

      this.error.set('Client introuvable.');
      return;

    }

    if (
      mode === 'reply' &&
      (
        !originalEmail ||
        originalEmail.folder !== 'INBOX'
      )
    ) {

      this.error.set(
        'Message reçu original introuvable.'
      );

      return;

    }

    if (!this.recipient.trim()) {

      this.error.set(
        'Aucune adresse e-mail renseignée.'
      );

      return;

    }

    this.sending.set(true);
    this.error.set(null);

    try {

      // Actualisation des donnees commerciales

      await this.prospectsService.loadCommercialData();

      if (
        this.prospectsService.commercialError() ||
        this.prospectsService.commercialLoading()
      ) {

        this.error.set(
          'Impossible de vérifier les protections commerciales. Aucun envoi effectué.'
        );

        return;

      }

      if (this.destroyed) return;

      this.refreshProtection();

      // Blocage local

      if (this.sendingBlocked()) {

        this.error.set(
          this.protectionMessage() ||
          'Ce destinataire ne peut pas recevoir de message.'
        );

        return;

      }

      // Verification du prospect

      if (
        mode === 'prospect' &&
        prospectId !== null
      ) {

        const valid = await this.verifyProspectRecipient(
          prospectId
        );

        if (!valid) return;

      }

      // Verification du client

      if (
        mode === 'client' &&
        clientId !== null
      ) {

        const valid = await this.verifyClientRecipient(
          clientId
        );

        if (!valid) return;

      }

      // Verification du destinataire d'une reponse

      if (mode === 'reply' && originalEmail) {

        if (
          this.normalizeEmail(this.recipient) !==
          this.normalizeEmail(originalEmail.fromEmail)
        ) {

          this.error.set(
            'Le destinataire ne correspond pas à l’expéditeur du message original.'
          );

          return;

        }

      }

      if (this.destroyed) return;

      // Confirmation avant envoi

      if (!confirm(
        `Envoyer cet e-mail à ${this.recipient} ?`
      )) {

        return;

      }

      // Sauvegarder avant toute tentative d'envoi

      const saved = await this.saveDraft();

      if (!saved) {

        this.error.set(
          'Impossible de sauvegarder le brouillon avant envoi.'
        );

        return;

      }

      if (this.destroyed) return;

      const data: MailInput = {

        subject: this.subject.trim(),
        content: this.content.trim()

      };

      let result: MailResponse | null;

      // Envoi depuis un prospect

      if (
        mode === 'prospect' &&
        prospectId !== null
      ) {

        result = await this.service.sendToProspect(
          prospectId,
          data
        );

      // Envoi depuis un client

      } else if (
        mode === 'client' &&
        clientId !== null
      ) {

        result = await this.service.sendToClient(
          clientId,
          data
        );

      // Reponse a un message recu

      } else if (
        mode === 'reply' &&
        originalEmail
      ) {

        result = await this.sendReply(
          originalEmail,
          data
        );

      // Nouveau message ou transfert

      } else {

        result = await this.service.sendNew({

          to: this.recipient.trim(),

          ...data

        });

      }

      // Confirmation annulee

      if (result === null) {

        return;

      }

      // Envoi non confirme

      if (!result.success) {

        this.error.set(
          result.message ||
          'Le serveur n’a pas confirmé l’envoi.'
        );

        return;

      }

      // Envoi confirme

      this.sendConfirmed.set(true);

      this.clearSaveTimer();

      let message =
        result.warning ||
        result.message ||
        'E-mail accepté par le serveur SMTP.';

      // Suppression du brouillon apres envoi

      const id = this.draftId();

      if (id !== null) {

        try {

          await this.draftsService.remove(id);

          this.draftId.set(null);

        } catch (error) {

          console.error(error);

          message +=
            ' Attention : le brouillon n’a pas pu être supprimé. Ne renvoyez pas ce message.';

        }

      }

      this.sent.emit(message);

    } catch (error) {

      this.handleSendError(error);

    } finally {

      this.sending.set(false);

    }

  }

  // ==========================================
  // NETTOYAGE DU COMPOSANT
  // ==========================================

  ngOnDestroy(): void {

    this.destroyed = true;

    this.clearSaveTimer();

  }

}