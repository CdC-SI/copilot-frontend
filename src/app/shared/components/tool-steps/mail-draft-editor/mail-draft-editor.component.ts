import {ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal} from '@angular/core';
import {COMMA, ENTER} from '@angular/cdk/keycodes';
import {MatChip, MatChipAvatar, MatChipGrid, MatChipInput, MatChipInputEvent, MatChipRemove, MatChipRow, MatChipSet} from '@angular/material/chips';
import {MatFormField, MatHint, MatLabel} from '@angular/material/form-field';
import {MatIcon} from '@angular/material/icon';
import {MatInput} from '@angular/material/input';
import {TranslatePipe} from '@ngx-translate/core';
import {ArtifactsStore} from '../../../../chat/artifacts/artifacts.store';
import {artifactFileName} from '../../../model/artifact';
import {MailAttachment, MailDraft} from '../../../model/mail-draft';
import {isEmailAddress} from '../../../model/user-email';

type RecipientField = 'to' | 'cc';

let nextEditorId = 0;

/**
 * Brouillon d'e-mail modifiable de l'approbation de `send_email` (F25c) : destinataires (À, Cc) en pastilles, objet,
 * corps en Markdown et pièces jointes (retrait seulement). La carte d'approbation lit `value` et `valid`.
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
	readonly disabled = input(false);
	readonly to = linkedSignal(() => this.draft().to);
	readonly cc = linkedSignal(() => this.draft().cc);
	readonly subject = linkedSignal(() => this.draft().subject);
	readonly body = linkedSignal(() => this.draft().body);
	readonly attachments = linkedSignal(() => this.draft().attachments);
	/** Saisie refusée (format d'adresse invalide), par champ : le texte reste dans le champ pour être corrigé. */
	readonly rejected = signal<Record<RecipientField, string | null>>({to: null, cc: null});
	/** Adresses du brouillon au format invalide, par champ. */
	readonly invalid = computed<Record<RecipientField, string[]>>(() => ({
		to: this.to().filter(address => !isEmailAddress(address)),
		cc: this.cc().filter(address => !isEmailAddress(address))
	}));
	readonly valid = computed(
		() => this.to().length > 0 && !this.invalid().to.length && !this.invalid().cc.length && !!this.subject().trim() && !!this.body().trim()
	);
	readonly value = computed<MailDraft>(() => ({to: this.to(), cc: this.cc(), subject: this.subject(), body: this.body(), attachments: this.attachments()}));
	readonly recipientFields: RecipientField[] = ['to', 'cc'];
	readonly separators = [ENTER, COMMA];
	readonly idPrefix = `mail-draft-${nextEditorId++}`;
	readonly isEmailAddress = isEmailAddress;
	private readonly artifacts = inject(ArtifactsStore, {optional: true});

	/** Ajoute les adresses saisies (séparées par virgule, point-virgule ou espace) si toutes sont valides. */
	add(field: RecipientField, event: MatChipInputEvent): void {
		const values = event.value.split(/[,;\s]+/).filter(Boolean);
		if (!values.length) return;
		const refused = values.filter(value => !isEmailAddress(value));
		this.rejected.update(rejected => ({...rejected, [field]: refused.length ? refused.join(', ') : null}));
		if (refused.length) return;
		this.recipients(field).update(list => [...list, ...values.filter((value, index) => !list.includes(value) && values.indexOf(value) === index)]);
		event.chipInput.clear();
	}

	clearRejected(field: RecipientField): void {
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

	/** Nom de la pièce jointe : fichier de la conversation, ou document exporté (titre connu du panneau Documents, sinon identifiant). */
	attachmentLabel(attachment: MailAttachment): string {
		if ('filename' in attachment) return attachment.filename;
		const artifact = this.artifacts?.artifacts().find(item => item.id === attachment.artifactId);
		return artifact ? artifactFileName(artifact.title, attachment.format) : `${attachment.artifactId} (${attachment.format})`;
	}

	private recipients(field: RecipientField) {
		return field === 'to' ? this.to : this.cc;
	}
}
