import {ChangeDetectionStrategy, Component, computed, effect, inject, input, linkedSignal} from '@angular/core';
import {COMMA, ENTER} from '@angular/cdk/keycodes';
import {MatChip, MatChipAvatar, MatChipGrid, MatChipInput, MatChipInputEvent, MatChipRemove, MatChipRow, MatChipSet} from '@angular/material/chips';
import {MatFormField, MatHint, MatLabel} from '@angular/material/form-field';
import {MatIcon} from '@angular/material/icon';
import {MatInput} from '@angular/material/input';
import {TranslatePipe} from '@ngx-translate/core';
import {ArtifactsStore} from '../../../../chat/artifacts/artifacts.store';
import {PRESENTATION, artifactFileName} from '../../../model/artifact';
import {MailAttachment, MailDraft} from '../../../model/mail-draft';
import {isEmailAddress} from '../../../model/user-email';
import {MailDraftState, MailDraftsService, RecipientField} from '../../../services/mail-drafts.service';

let nextEditorId = 0;

/**
 * Brouillon d'e-mail modifiable de l'approbation de `send_email` (F25c) : destinataires (À, Cc) en pastilles, objet,
 * corps en Markdown et pièces jointes (retrait seulement). La carte d'approbation lit `value`, `openable` et `valid`.
 */
@Component({
	selector: 'zco-mail-draft-editor',
	templateUrl: './mail-draft-editor.component.html',
	styleUrl: './mail-draft-editor.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [
		MatFormField,
		MatLabel,
		MatHint,
		MatInput,
		MatChipGrid,
		MatChipRow,
		MatChipInput,
		MatChipRemove,
		MatChipSet,
		MatChip,
		MatChipAvatar,
		MatIcon,
		TranslatePipe
	]
})
export class MailDraftEditorComponent {
	readonly draft = input.required<MailDraft>();
	/** Identifiant de l'approbation : les modifications sont conservées sous cette clé ({@link MailDraftsService}). */
	readonly draftKey = input<string>();
	readonly disabled = input(false);
	readonly to = linkedSignal(() => this.initial().to);
	readonly cc = linkedSignal(() => this.initial().cc);
	readonly subject = linkedSignal(() => this.initial().subject);
	readonly body = linkedSignal(() => this.initial().body);
	readonly attachments = linkedSignal(() => this.initial().attachments);
	/** Saisie refusée (format d'adresse invalide), par champ : le texte reste dans le champ pour être corrigé. */
	readonly rejected = linkedSignal<Record<RecipientField, string | null>>(() => this.stored()?.rejected ?? {to: null, cc: null});
	/** Texte en cours de saisie dans les champs de destinataires (pas encore ajouté en pastille). */
	readonly pending = linkedSignal<Record<RecipientField, string>>(() => this.stored()?.pending ?? {to: '', cc: ''});
	/** Adresses du brouillon au format invalide, par champ. */
	readonly invalid = computed<Record<RecipientField, string[]>>(() => ({
		to: this.to().filter(address => !isEmailAddress(address)),
		cc: this.cc().filter(address => !isEmailAddress(address))
	}));
	/** Pièces jointes non reconnues, à retirer avant l'envoi. */
	readonly invalidAttachments = computed(() => this.attachments().some(attachment => 'invalid' in attachment));
	/**
	 * Peut être ouvert dans Outlook (F25d) : aucune adresse invalide ni saisie refusée en attente de correction, objet,
	 * corps et aucune pièce jointe non reconnue ; les destinataires peuvent être complétés dans Outlook.
	 */
	readonly openable = computed(
		() =>
			!this.invalid().to.length &&
			!this.invalid().cc.length &&
			!this.rejected().to &&
			!this.rejected().cc &&
			!!this.subject().trim() &&
			!!this.body().trim() &&
			!this.invalidAttachments()
	);
	/** Peut être envoyé depuis ZIA : ouvrable et au moins un destinataire « À ». */
	readonly valid = computed(() => this.to().length > 0 && this.openable());
	readonly value = computed<MailDraft>(() => ({to: this.to(), cc: this.cc(), subject: this.subject(), body: this.body(), attachments: this.attachments()}));
	readonly recipientFields: RecipientField[] = ['to', 'cc'];
	readonly separators = [ENTER, COMMA];
	readonly idPrefix = `mail-draft-${nextEditorId++}`;
	readonly isEmailAddress = isEmailAddress;
	private readonly artifacts = inject(ArtifactsStore, {optional: true});
	private readonly drafts = inject(MailDraftsService);
	/** État conservé pour cette approbation (lu à l'ouverture de l'éditeur). */
	private readonly stored = computed(() => {
		const key = this.draftKey();
		return key ? this.drafts.get(key) : undefined;
	});
	/** Brouillon modifié conservé pour cette approbation, sinon celui de l'assistant. */
	private readonly initial = computed(() => this.stored()?.draft ?? this.draft());

	constructor() {
		effect(() => {
			const key = this.draftKey();
			const state: MailDraftState = {draft: this.value(), pending: this.pending(), rejected: this.rejected()};
			if (key) this.drafts.set(key, state);
		});
	}

	/** Ajoute les adresses saisies (séparées par virgule, point-virgule ou espace) si toutes sont valides. */
	add(field: RecipientField, event: MatChipInputEvent): void {
		if (this.addText(field, event.value)) event.chipInput.clear();
	}

	/** Ajoute la saisie en cours des deux champs avant l'envoi (une saisie restaurée n'a pas le focus, donc pas d'ajout au blur). */
	commitPending(): void {
		for (const field of this.recipientFields) this.addText(field, this.pending()[field]);
	}

	/** Saisie en cours : conservée, et l'erreur d'une saisie refusée disparaît dès qu'elle est modifiée. */
	type(field: RecipientField, event: Event): void {
		const text = (event.target as HTMLInputElement).value;
		this.pending.update(pending => ({...pending, [field]: text}));
		if (this.rejected()[field]) this.rejected.update(rejected => ({...rejected, [field]: null}));
	}

	remove(field: RecipientField, index: number): void {
		this.recipients(field).update(list => list.filter((_, i) => i !== index));
	}

	removeAttachment(index: number): void {
		this.attachments.update(list => list.filter((_, i) => i !== index));
	}

	setSubject(event: Event): void {
		this.subject.set((event.target as HTMLInputElement).value);
	}

	setBody(event: Event): void {
		this.body.set((event.target as HTMLTextAreaElement).value);
	}

	/**
	 * Nom de la pièce jointe : document de la conversation (titre connu du panneau Documents, format par défaut du backend ;
	 * sinon identifiant), ou fichier de la conversation.
	 */
	attachmentLabel(attachment: MailAttachment): string {
		if ('invalid' in attachment) return attachment.invalid;
		if (!('artifactId' in attachment)) return attachment.filename;
		const artifact = this.artifacts?.artifacts().find(item => item.id === attachment.artifactId);
		if (artifact) return artifactFileName(artifact.title, attachment.format ?? (artifact.type === PRESENTATION ? 'pptx' : 'docx'));
		return attachment.format ? `${attachment.artifactId} (${attachment.format})` : attachment.artifactId;
	}

	private recipients(field: RecipientField) {
		return field === 'to' ? this.to : this.cc;
	}

	/** Ajoute les adresses du texte (séparées par virgule, point-virgule ou espace) si toutes sont valides ; sinon note le refus. */
	private addText(field: RecipientField, text: string): boolean {
		const values = text.split(/[,;\s]+/).filter(Boolean);
		if (!values.length) return false;
		const refused = values.filter(value => !isEmailAddress(value));
		this.rejected.update(rejected => ({...rejected, [field]: refused.length ? refused.join(', ') : null}));
		if (refused.length) return false;
		this.recipients(field).update(list => [...list, ...values.filter((value, index) => !list.includes(value) && values.indexOf(value) === index)]);
		this.pending.update(pending => ({...pending, [field]: ''}));
		return true;
	}
}
