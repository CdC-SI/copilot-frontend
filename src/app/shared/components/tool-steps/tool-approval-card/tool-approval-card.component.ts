import {ChangeDetectionStrategy, Component, DestroyRef, NgZone, computed, effect, inject, input, output, signal, untracked, viewChild} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {MatButton} from '@angular/material/button';
import {MatDialog} from '@angular/material/dialog';
import {MatIcon} from '@angular/material/icon';
import {TranslatePipe} from '@ngx-translate/core';
import {ObButtonDirective} from '@oblique/oblique';
import {SEND_EMAIL_TOOL, toMailDraft} from '../../../model/mail-draft';
import {ToolApprovalChoice, ToolApprovalDecision, ToolStep, formatToolArguments, isToolStepPending, toolLabelKey} from '../../../model/tool-step';
import {MailDraftsService} from '../../../services/mail-drafts.service';
import {UserMailService} from '../../../services/user-mail.service';
import {UserMailDialogComponent} from '../../user-mail-dialog/user-mail-dialog.component';
import {MailDraftEditorComponent} from '../mail-draft-editor/mail-draft-editor.component';

export type ToolApprovalState = 'pending' | 'sending' | 'approved' | 'drafted' | 'rejected' | 'expired' | 'unavailable' | 'cancelled';

let nextCardId = 0;

/**
 * Carte d'approbation d'un appel d'outil : arguments, compte à rebours, Autoriser (une fois ou pour la conversation) / Refuser, puis état final.
 * Approbation modifiable de `send_email` (F25c) : brouillon d'e-mail modifiable, Envoyer (avec le brouillon modifié) / Annuler.
 * F25d : « Ouvrir dans Outlook » par défaut, sans adresse validée ; Envoyer depuis ZIA exige une adresse validée (sinon,
 * lien vers « Mon adresse e-mail »).
 */
@Component({
	selector: 'zco-tool-approval-card',
	templateUrl: './tool-approval-card.component.html',
	styleUrl: './tool-approval-card.component.scss',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [MatButton, ObButtonDirective, MatIcon, TranslatePipe, MailDraftEditorComponent]
})
export class ToolApprovalCardComponent {
	readonly step = input.required<ToolStep>();
	readonly decided = output<ToolApprovalChoice>();
	readonly titleId = `tool-approval-title-${nextCardId++}`;
	readonly labelKey = computed(() => toolLabelKey(this.step().name));
	readonly nameParams = computed(() => ({name: this.step().name}));
	readonly args = computed(() => formatToolArguments(this.step().arguments));
	readonly secondsLeft = computed(() => Math.max(0, Math.ceil((Date.parse(this.step().approval?.expiresAt) - this.now()) / 1000)));
	readonly state = computed<ToolApprovalState>(() => {
		const step = this.step();
		const {status, approval} = step;
		// Le résultat final du serveur (`tool_result`) prime sur l'état local de la décision.
		if (status === 'expired' || status === 'cancelled' || status === 'rejected' || status === 'drafted') return status;
		if (!isToolStepPending(step)) return 'approved';
		// Après la demande, l'étape repasse à `running` quand le serveur exécute l'appel (approbation acceptée, y compris
		// ailleurs : rejeu à la réouverture de la conversation).
		if (status === 'running' && approval) return 'approved';
		if (approval?.sending) return 'sending';
		if (approval?.unavailable) return 'unavailable';
		if (approval?.decision === 'REJECT') return 'rejected';
		if (approval?.decision === 'DRAFT') return 'drafted';
		if (approval?.decision) return 'approved';
		return this.secondsLeft() > 0 ? 'pending' : 'expired';
	});
	readonly conversationGrantAllowed = computed(() => this.step().approval?.conversationGrantAllowed === true);
	readonly editable = computed(() => this.step().approval?.editable === true && this.step().name === SEND_EMAIL_TOOL);
	/** Brouillon recalculé seulement si les arguments changent : les autres mises à jour de l'étape ne réinitialisent pas l'éditeur. */
	readonly mailDraft = computed(() => toMailDraft(this.stepArguments()));
	/** Adresse validée de l'utilisateur, requise pour envoyer depuis ZIA (null : en cours de lecture). */
	readonly addressVerified = signal<boolean | null>(null);
	readonly outcomeKey = computed(() => {
		const state = this.state();
		const forConversation = state === 'approved' && this.step().approval?.decision === 'APPROVE_FOR_CONVERSATION';
		return `chat.tools.approval.outcome.${forConversation ? 'approved-for-conversation' : state}`;
	});
	protected readonly editor = viewChild(MailDraftEditorComponent);
	private readonly stepArguments = computed(() => this.step().arguments);
	private readonly now = signal(Date.now());
	private readonly userMail = inject(UserMailService);
	private readonly dialog = inject(MatDialog);

	constructor() {
		// Hors zone : le compte à rebours ne rafraîchit que cette carte (signal), pas toute l'application.
		const timer = inject(NgZone).runOutsideAngular(() => setInterval(() => this.now.set(Date.now()), 1000));
		inject(DestroyRef).onDestroy(() => clearInterval(timer));
		// Brouillon d'e-mail conservé (changement de conversation) jusqu'à ce que l'approbation soit tranchée.
		const drafts = inject(MailDraftsService);
		effect(() => {
			const approvalId = this.step().approval?.approvalId;
			const state = this.state();
			if (approvalId && state !== 'pending' && state !== 'sending') drafts.delete(approvalId);
		});
		effect(() => {
			if (this.editable() && untracked(() => this.state()) === 'pending') untracked(() => this.loadAddress());
		});
		this.userMail.statusChanges.pipe(takeUntilDestroyed()).subscribe(status => this.addressVerified.set(status?.verified === true));
	}

	decide(decision: ToolApprovalDecision): void {
		if (this.state() === 'pending') this.decided.emit({decision});
	}

	/** Envoi du brouillon modifié (approbation `editable`). */
	send(): void {
		const editor = this.editor();
		if (this.state() !== 'pending' || !editor) return;
		editor.commitPending();
		if (this.addressVerified() && editor.valid()) this.decided.emit({decision: 'APPROVE', arguments: {...editor.value()}});
	}

	/** Brouillon ouvert dans Outlook (F25d) : téléchargé en `.eml`, non envoyé par ZIA. */
	openInOutlook(): void {
		const editor = this.editor();
		if (this.state() !== 'pending' || !editor) return;
		editor.commitPending();
		if (editor.openable()) this.decided.emit({decision: 'DRAFT', arguments: {...editor.value()}});
	}

	/** « Mon adresse e-mail » : l'envoi depuis ZIA est proposé dès l'adresse validée (`statusChanges`). */
	validateAddress(): void {
		this.dialog.open(UserMailDialogComponent);
	}

	private loadAddress(): void {
		this.userMail.status().subscribe({
			next: status => this.addressVerified.set(status?.verified === true),
			error: () => this.addressVerified.set(false)
		});
	}
}
