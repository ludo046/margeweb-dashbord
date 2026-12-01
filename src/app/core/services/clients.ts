
import {
  Injectable,
  inject,
  signal,
  computed
} from '@angular/core';

import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import type { Prospect } from './prospects';

// ==========================================
// STATUTS CLIENTS
// ==========================================

export type ClientStatus =
  | 'Actif'
  | 'Inactif'
  | 'Archivé';

// ==========================================
// INTERFACE CLIENT
// ==========================================

export interface Client {

  id: number;
  prospectId?: number | null;

  name: string;
  legalName?: string;
  contactName?: string;

  email?: string;
  phone?: string;
  website?: string;

  address?: string;
  postalCode?: string;
  city?: string;
  country?: string;
  siret?: string;

  status: ClientStatus;
  clientSince?: string;
  notes?: string;

  doNotContact?: boolean;

  createdAt?: string;
  updatedAt?: string;

  prospect?: Prospect | null;

}

// ==========================================
// TYPES DE CRÉATION ET MODIFICATION
// ==========================================

export type CreateClientData = Omit<
  Client,
  | 'id'
  | 'prospectId'
  | 'prospect'
  | 'createdAt'
  | 'updatedAt'
>;

export type UpdateClientData =
  Partial<CreateClientData>;

// ==========================================
// RÉPONSE DE CONVERSION
// ==========================================

export interface ConversionResponse {

  status: number;

  client: Client;

  message?: string;

  contactBlocked?: boolean;

  transferred?: {

    emails: number;

    drafts: number;

    interactions: number;

    quotes: number;

  };

}

// ==========================================
// SERVICE CLIENTS
// ==========================================

@Injectable({
  providedIn: 'root'
})
export class ClientsService {

  private readonly http = inject(HttpClient);

  private readonly apiUrl =
    `${environment.apiUrl}/clients`;

  readonly clients = signal<Client[]>([]);

  readonly loading = signal(false);

  readonly error = signal<string | null>(null);

  private pendingLoad: Promise<void> | null = null;

  // ==========================================
  // CLIENTS ACTIFS
  // ==========================================

  readonly activeClients = computed(() =>

    this.clients().filter(

      client => client.status === 'Actif'

    )

  );

  // ==========================================
  // CLIENTS INACTIFS
  // ==========================================

  readonly inactiveClients = computed(() =>

    this.clients().filter(

      client => client.status === 'Inactif'

    )

  );

  // ==========================================
  // CLIENTS ARCHIVÉS
  // ==========================================

  readonly archivedClients = computed(() =>

    this.clients().filter(

      client => client.status === 'Archivé'

    )

  );

  // ==========================================
  // NOMBRE TOTAL DE CLIENTS
  // ==========================================

  readonly totalClients = computed(() =>

    this.clients().filter(

      client => client.status !== 'Archivé'

    ).length

  );

  // ==========================================
  // ADRESSES PROTÉGÉES
  // ==========================================

  readonly blockedEmailAddresses = computed(() => {

    const addresses = new Set<string>();

    for (const client of this.clients()) {

      if (

        client.doNotContact === true ||

        client.prospect?.doNotContact === true

      ) {

        const email = this.normalizeEmail(
          client.email
        );

        const prospectEmail = this.normalizeEmail(
          client.prospect?.email
        );

        if (email) {

          addresses.add(email);

        }

        if (prospectEmail) {

          addresses.add(prospectEmail);

        }

      }

    }

    return addresses;

  });

  // ==========================================
  // CLIENTS PROTÉGÉS
  // ==========================================

  readonly blockedClients = computed(() =>

    this.clients().filter(

      client => this.isClientContactBlocked(client)

    )

  );

  readonly blockedClientCount = computed(() =>

    this.blockedClients().length

  );

  // ==========================================
  // CLIENTS CONTACTABLES
  // ==========================================

  readonly contactableClients = computed(() =>

    this.clients().filter(

      client =>

        client.status !== 'Archivé' &&

        !!this.normalizeEmail(client.email) &&

        !this.isClientContactBlocked(client)

    )

  );

  // ==========================================
  // CHARGEMENT
  // ==========================================

  load(): Promise<void> {

    if (this.pendingLoad) {

      return this.pendingLoad;

    }

    this.pendingLoad = this.fetchClients()

      .finally(() => {

        this.pendingLoad = null;

      });

    return this.pendingLoad;

  }

  private async fetchClients(): Promise<void> {

    this.loading.set(true);

    this.error.set(null);

    try {

      const clients = await firstValueFrom(

        this.http.get<Client[]>(this.apiUrl)

      );

      this.clients.set(clients);

    } catch (error) {

      console.error(error);

      this.error.set(
        'Impossible de récupérer les clients.'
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

  private isClientContactBlocked(
    client: Client
  ): boolean {

    if (

      client.doNotContact === true ||

      client.prospect?.doNotContact === true

    ) {

      return true;

    }

    const email = this.normalizeEmail(
      client.email
    );

    return (

      !!email &&

      this.blockedEmailAddresses().has(email)

    );

  }

  private upsertClient(client: Client): void {

    this.clients.update(items => {

      const exists = items.some(

        item => item.id === client.id

      );

      if (!exists) {

        return [

          ...items,

          client

        ];

      }

      return items.map(item =>

        item.id === client.id

          ? client

          : item

      );

    });

  }

  // ==========================================
  // RECHERCHE
  // ==========================================

  findById(id: number): Client | undefined {

    return this.clients().find(

      client => client.id === id

    );

  }

  async getById(id: number): Promise<Client> {

    const client = await firstValueFrom(

      this.http.get<Client>(

        `${this.apiUrl}/${id}`

      )

    );

    this.upsertClient(client);

    return client;

  }

  // ==========================================
  // PROTECTION DES CONTACTS
  // ==========================================

  isContactBlocked(id: number): boolean {

    const client = this.findById(id);

    if (!client) {

      return true;

    }

    return this.isClientContactBlocked(client);

  }

  isEmailBlocked(

    email: string | null | undefined

  ): boolean {

    const address = this.normalizeEmail(email);

    return (

      !!address &&

      this.blockedEmailAddresses().has(address)

    );

  }

  canSendCommercialEmail(id: number): boolean {

    if (

      this.loading() ||

      this.error()

    ) {

      return false;

    }

    const client = this.findById(id);

    if (!client) {

      return false;

    }

    return (

      client.status !== 'Archivé' &&

      !!this.normalizeEmail(client.email) &&

      !this.isClientContactBlocked(client)

    );

  }

  // ==========================================
  // CRÉATION
  // ==========================================

  async create(

    data: CreateClientData

  ): Promise<Client> {

    const client = await firstValueFrom(

      this.http.post<Client>(

        this.apiUrl,

        data

      )

    );

    this.upsertClient(client);

    if (client.doNotContact === true) {

      await this.load();

    }

    return client;

  }

  // ==========================================
  // MODIFICATION
  // ==========================================

  async update(

    id: number,

    changes: UpdateClientData

  ): Promise<Client> {

    const current = this.findById(id);

    if (

      changes.doNotContact === false &&

      current &&

      this.isClientContactBlocked(current)

    ) {

      throw new Error(

        'Une opposition à la prospection ne peut pas être levée depuis cette fiche.'

      );

    }

    const client = await firstValueFrom(

      this.http.patch<Client>(

        `${this.apiUrl}/${id}`,

        changes

      )

    );

    this.upsertClient(client);

    if (

      Object.hasOwn(changes, 'email') ||

      Object.hasOwn(changes, 'doNotContact') ||

      client.doNotContact === true

    ) {

      await this.load();

    }

    return client;

  }

  // ==========================================
  // BLOQUER LA PROSPECTION
  // ==========================================

  async blockContact(id: number): Promise<Client> {

    return this.update(id, {

      doNotContact: true

    });

  }

  // ==========================================
  // ARCHIVAGE
  // ==========================================

  async archive(id: number): Promise<Client> {

    const client = await firstValueFrom(

      this.http.patch<Client>(

        `${this.apiUrl}/${id}/archive`,

        {}

      )

    );

    this.upsertClient(client);

    if (client.doNotContact === true) {

      await this.load();

    }

    return client;

  }

  // ==========================================
  // RÉACTIVATION
  // ==========================================

  async reactivate(id: number): Promise<Client> {

    return this.update(id, {

      status: 'Actif'

    });

  }

  // ==========================================
  // CONVERSION D'UN PROSPECT
  // ==========================================

  async convertProspect(

    prospectId: number

  ): Promise<Client> {

    const response = await firstValueFrom(

      this.http.post<ConversionResponse>(

        `${this.apiUrl}/convert/${prospectId}`,

        {}

      )

    );

    this.upsertClient(response.client);

    if (

      response.contactBlocked === true ||

      response.client.doNotContact === true

    ) {

      await this.load();

    }

    return response.client;

  }

}
