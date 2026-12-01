import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

import { environment } from '../../../environments/environment';
import { Interaction } from './interactions';

// ==========================================
// INTERFACES
// ==========================================

export interface MailInput {
  subject: string;
  content: string;
}

export interface NewMailInput extends MailInput {
  to: string;
}

export interface ReplyMailInput extends MailInput {
  confirmLostReply?: boolean;
}

export interface MailResponse {
  success: boolean;
  message?: string;
  warning?: string;
  messageId?: string;
  interaction?: Interaction | null;
}

// ==========================================
// SERVICE
// ==========================================

@Injectable({
  providedIn: 'root'
})
export class MailService {

  private readonly http = inject(HttpClient);

  private readonly apiUrl = environment.apiUrl;

  // ==========================================
  // ENVOI DEPUIS UNE FICHE PROSPECT
  // ==========================================

  sendToProspect(
    prospectId: number,
    data: MailInput
  ): Promise<MailResponse> {

    return firstValueFrom(
      this.http.post<MailResponse>(
        `${this.apiUrl}/prospects/${prospectId}/send-email`,
        data
      )
    );

  }

  // ==========================================
  // ENVOI DEPUIS UNE FICHE CLIENT
  // ==========================================

  sendToClient(
    clientId: number,
    data: MailInput
  ): Promise<MailResponse> {

    return firstValueFrom(
      this.http.post<MailResponse>(
        `${this.apiUrl}/clients/${clientId}/send-email`,
        data
      )
    );

  }

  // ==========================================
  // NOUVEAU MESSAGE LIBRE
  // ==========================================

  sendNew(
    data: NewMailInput
  ): Promise<MailResponse> {

    return firstValueFrom(
      this.http.post<MailResponse>(
        `${this.apiUrl}/emails/send`,
        data
      )
    );

  }

  // ==========================================
  // REPONSE A UN MESSAGE RECU
  // ==========================================

  reply(
    emailId: number,
    data: ReplyMailInput
  ): Promise<MailResponse> {

    return firstValueFrom(
      this.http.post<MailResponse>(
        `${this.apiUrl}/emails/${emailId}/reply`,
        {
          ...data,
          confirmLostReply:
            data.confirmLostReply === true
        }
      )
    );

  }

}