import {Injectable} from '@angular/core';
import {MailDraft} from '../model/mail-draft';

/**
 * Brouillons d'e-mail en cours de relecture, par approbation (F25c) : l'éditeur est détruit quand l'utilisateur change de
 * conversation, ses modifications sont retrouvées au retour. Un brouillon est oublié une fois l'approbation tranchée.
 */
@Injectable({providedIn: 'root'})
export class MailDraftsService {
	private readonly drafts = new Map<string, MailDraft>();

	get(approvalId: string): MailDraft | undefined {
		return this.drafts.get(approvalId);
	}

	set(approvalId: string, draft: MailDraft): void {
		this.drafts.set(approvalId, draft);
	}

	delete(approvalId: string): void {
		this.drafts.delete(approvalId);
	}
}
