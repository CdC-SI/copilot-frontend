import {Injectable} from '@angular/core';
import {MailDraft} from '../model/mail-draft';

export type RecipientField = 'to' | 'cc';

/** État de l'éditeur : brouillon, saisie en cours des destinataires et saisie refusée (à corriger). */
export interface MailDraftState {
	draft: MailDraft;
	pending: Record<RecipientField, string>;
	rejected: Record<RecipientField, string | null>;
}

/**
 * Brouillons d'e-mail en cours de relecture, par approbation (F25c) : l'éditeur est détruit quand l'utilisateur change de
 * conversation, ses modifications (saisies en cours comprises) sont retrouvées au retour. Un brouillon est oublié une
 * fois l'approbation tranchée.
 */
@Injectable({providedIn: 'root'})
export class MailDraftsService {
	private readonly drafts = new Map<string, MailDraftState>();

	get(approvalId: string): MailDraftState | undefined {
		return this.drafts.get(approvalId);
	}

	set(approvalId: string, state: MailDraftState): void {
		this.drafts.set(approvalId, state);
	}

	delete(approvalId: string): void {
		this.drafts.delete(approvalId);
	}
}
