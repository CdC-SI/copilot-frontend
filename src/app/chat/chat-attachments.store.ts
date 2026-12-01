import {Injectable, OnDestroy, computed, inject, signal} from '@angular/core';
import {HttpEventType} from '@angular/common/http';
import {ObNotificationService} from '@oblique/oblique';
import {Subscription} from 'rxjs';
import {Attachment, AttachmentDTO, AttachmentStatus, AttachmentUploadResponse, ChatTitle} from '../shared/model/chat-history';
import {ConversationService} from '../shared/services/conversation.service';
import {extractUploadErrorCode, uploadErrorNotification} from '../shared/utils/upload-error.utils';
import {PollTimeoutError, pollUntil} from '../shared/utils/poll-until';

/** Petits documents (1-3 pages, ~5s de traitement) : vérification rapprochée pour un retour quasi immédiat. */
const ATTACHMENT_POLL_FAST_INTERVAL_MS = 2_000;
/** Durée de la phase rapide avant ralentissement (ms, depuis le premier essai). */
const ATTACHMENT_POLL_FAST_PHASE_MS = 10_000;
/** Documents plus longs à traiter (ex. 24 pages) : intervalle plus espacé au-delà de la phase rapide. */
const ATTACHMENT_POLL_SLOW_INTERVAL_MS = 5_000;
/** ~1h au total (phase rapide puis intervalle lent). */
const ATTACHMENT_POLL_MAX_ATTEMPTS = 725;

const attachmentPollIntervalMs = (_attempt: number, elapsedMs: number): number =>
	elapsedMs < ATTACHMENT_POLL_FAST_PHASE_MS ? ATTACHMENT_POLL_FAST_INTERVAL_MS : ATTACHMENT_POLL_SLOW_INTERVAL_MS;

/**
 * Pièces jointes de la conversation courante : envoi, nouvel essai, suppression, téléchargement et suivi du
 * traitement côté backend (interrogation périodique ; au-delà du nombre maximal de tentatives, rafraîchissement manuel).
 * Les pièces jointes ne sont jamais modifiées en place (fichier local ou `id` serveur pour les retrouver).
 */
@Injectable()
export class ChatAttachmentsStore implements OnDestroy {
	readonly attachments = computed(() => this.items());
	/** Traitement toujours en cours après la dernière tentative : rafraîchissement manuel proposé. */
	readonly pollingTimedOut = computed(() => this.timedOut());
	readonly isUploading = computed(() => this.items().some(attachment => attachment.isUploading));
	private readonly items = signal<Attachment[]>([]);
	private readonly timedOut = signal(false);
	private polling?: Subscription;
	/** Envois HTTP en cours, par fichier local : permet d'annuler la requête tant qu'aucun `id` serveur n'est encore connu. */
	private readonly uploadSubscriptions = new Map<File, Subscription>();
	private readonly conversationService = inject(ConversationService);
	private readonly notif = inject(ObNotificationService);

	ngOnDestroy(): void {
		this.stopPolling();
		this.clearUploadSubscriptions();
	}

	/** Nouvelle conversation : plus aucune pièce jointe. */
	reset(): void {
		this.stopPolling();
		this.clearUploadSubscriptions();
		this.items.set([]);
		this.timedOut.set(false);
	}

	/** Changement de conversation : le suivi s'arrête en attendant les pièces jointes de la conversation choisie. */
	suspend(): void {
		this.stopPolling();
		this.timedOut.set(false);
	}

	load(conversationId: string, attachments: AttachmentDTO[]): void {
		this.items.set(
			attachments.map(attachment => ({
				id: attachment.id,
				fileName: attachment.filename,
				fileSize: attachment.fileSize,
				status: attachment.status,
				errorCode: attachment.errorCode,
				isUploading: attachment.status === 'PENDING'
			}))
		);
		if (this.hasPending()) this.startPolling(conversationId);
	}

	/**
	 * Envoie des fichiers. `resolveConversation` reçoit la conversation à laquelle le backend les a rattachés
	 * (créée si besoin) et renvoie la conversation courante, dont le traitement est ensuite suivi.
	 */
	upload(files: File[], conversation: ChatTitle | null, resolveConversation: (conversationId: string) => string): void {
		const pending: Attachment[] = files.map(file => ({fileName: file.name, fileSize: file.size, file, status: 'PENDING', isUploading: true}));
		this.items.update(items => [...items, ...pending]);
		const subscription = this.conversationService.uploadAttachments(conversation, ...files).subscribe({
			next: event => {
				if (event.type !== HttpEventType.Response) return;
				this.untrackUpload(files);
				// Réponse tardive : les fichiers ne sont plus affichés (changement de conversation), la conversation et le suivi courants sont conservés.
				if (!this.isDisplayed(files)) return;
				const conversationId = resolveConversation(event.body.conversationAttachments.conversationId);
				this.applyUploadResponse(event.body, files);
				this.followProcessing(conversationId, event.body.status);
			},
			error: err => {
				this.untrackUpload(files);
				this.items.update(items => items.filter(attachment => !files.includes(attachment.file)));
				this.notif.error(uploadErrorNotification(err, 'attachment.upload.error'));
			}
		});
		this.trackUpload(files, subscription);
	}

	retry(attachment: Attachment, conversation: ChatTitle | null): void {
		const file = attachment.file;
		if (!file || !conversation) return;
		this.patchByFile(file, {status: 'PENDING', isUploading: true});
		const subscription = this.conversationService.uploadAttachments(conversation, file).subscribe({
			next: event => {
				if (event.type !== HttpEventType.Response) return;
				this.untrackUpload([file]);
				if (!this.isDisplayed([file])) return;
				this.applyUploadResponse(event.body, [file]);
				this.followProcessing(conversation.conversationId, event.body.status);
			},
			error: err => {
				this.untrackUpload([file]);
				this.patchByFile(file, {status: 'FAILED', errorCode: extractUploadErrorCode(err), isUploading: false});
				this.notif.error(uploadErrorNotification(err, 'attachment.upload.error', attachment.fileName));
			}
		});
		this.trackUpload([file], subscription);
	}

	remove(id: number): void {
		this.conversationService.deleteAttachment(id).subscribe(() => {
			this.items.update(items => items.filter(attachment => attachment.id !== id));
			this.notif.success('attachment.delete.success');
		});
	}

	/**
	 * Annule une pièce jointe en cours : tant qu'un envoi HTTP est encore ouvert pour son fichier (premier envoi,
	 * ou nouvel essai réutilisant l'`id` serveur d'un échec précédent), celui-ci est désabonné (requête interrompue)
	 * et la pièce jointe disparaît aussitôt de la liste, sans notification. Une fois l'`id` connu (traitement
	 * `PENDING` suivi par l'interrogation), la suppression côté serveur est attendue avant de retirer la pièce
	 * jointe : en cas d'échec, elle reste affichée (toujours associée à la conversation) et peut être annulée à
	 * nouveau. Si plus aucune pièce jointe n'est `PENDING` après le retrait, le suivi est arrêté : `continueWhile`
	 * n'est vérifié qu'avant une nouvelle requête, pas pendant celle déjà en cours, qui afficherait sinon à tort
	 * une notification de traitement pour la pièce jointe annulée.
	 */
	cancel(attachment: Attachment): void {
		const file = attachment.file;
		if (attachment.id === undefined || (file && this.uploadSubscriptions.has(file))) {
			if (!file) return;
			const subscription = this.uploadSubscriptions.get(file);
			if (!subscription) return;
			const batchFiles = [...this.uploadSubscriptions.entries()].filter(([, sub]) => sub === subscription).map(([f]) => f);
			subscription.unsubscribe();
			this.untrackUpload(batchFiles);
			this.items.update(items => items.filter(a => !batchFiles.includes(a.file)));
			if (!this.hasPending()) this.stopPolling();
			return;
		}
		const id = attachment.id;
		this.conversationService.deleteAttachment(id).subscribe(() => {
			this.items.update(items => items.filter(a => a.id !== id));
			if (!this.hasPending()) this.stopPolling();
		});
	}

	download(attachment: Attachment, conversationId: string | undefined): void {
		if (!attachment.id || attachment.isUploading || !conversationId) return;
		this.conversationService.downloadAttachment(conversationId, attachment.id).subscribe({
			next: blob => {
				const url = globalThis.URL.createObjectURL(blob);
				const link = document.createElement('a');
				link.href = url;
				link.download = attachment.fileName || 'attachment';
				link.click();
				globalThis.URL.revokeObjectURL(url);
			},
			error: () => this.notif.error('attachment.download.error')
		});
	}

	/** Relance manuelle du suivi après l'expiration du délai. */
	refresh(conversationId: string | undefined): void {
		if (!conversationId) return;
		this.startPolling(conversationId);
	}

	private isDisplayed(files: File[]): boolean {
		return this.items().some(attachment => !!attachment.file && files.includes(attachment.file));
	}

	private hasPending(): boolean {
		return this.items().some(attachment => attachment.status === 'PENDING');
	}

	private applyUploadResponse(response: AttachmentUploadResponse, files: File[]): void {
		const serverAttachments = response.conversationAttachments.attachments;
		this.items.update(items =>
			items.map(attachment => {
				const server = files.includes(attachment.file) && serverAttachments.find(s => s.filename === attachment.file.name);
				return server ? {...attachment, id: server.id, ...this.serverStatus(server)} : attachment;
			})
		);
	}

	private followProcessing(conversationId: string, aggregatedStatus: AttachmentStatus): void {
		if (this.hasPending()) {
			this.startPolling(conversationId);
		} else {
			this.notifyProcessed(aggregatedStatus);
		}
	}

	private startPolling(conversationId: string): void {
		this.stopPolling();
		this.timedOut.set(false);
		this.polling = pollUntil(() => this.conversationService.getConversationAttachmentsStatus(conversationId), {
			intervalMs: attachmentPollIntervalMs,
			maxAttempts: ATTACHMENT_POLL_MAX_ATTEMPTS,
			continueWhile: () => this.hasPending(),
			isDone: () => !this.hasPending()
		}).subscribe({
			next: response => {
				this.applyPolledStatus(response);
				if (!this.hasPending()) this.notifyProcessed(response.status);
			},
			error: err => {
				if (err instanceof PollTimeoutError) {
					this.timedOut.set(true);
					this.notif.warning('attachment.process.timeout');
				}
			}
		});
	}

	private stopPolling(): void {
		this.polling?.unsubscribe();
		this.polling = undefined;
	}

	private trackUpload(files: File[], subscription: Subscription): void {
		files.forEach(file => this.uploadSubscriptions.set(file, subscription));
	}

	private untrackUpload(files: File[]): void {
		files.forEach(file => this.uploadSubscriptions.delete(file));
	}

	private clearUploadSubscriptions(): void {
		new Set(this.uploadSubscriptions.values()).forEach(subscription => subscription.unsubscribe());
		this.uploadSubscriptions.clear();
	}

	private applyPolledStatus(response: AttachmentUploadResponse): void {
		const serverAttachments = response.conversationAttachments.attachments;
		this.items.update(items =>
			items.map(attachment => {
				const server = serverAttachments.find(s => s.id === attachment.id);
				return server ? {...attachment, ...this.serverStatus(server)} : attachment;
			})
		);
	}

	private serverStatus(server: AttachmentDTO): Partial<Attachment> {
		return {status: server.status, errorCode: server.errorCode, isUploading: server.status === 'PENDING'};
	}

	private patchByFile(file: File, changes: Partial<Attachment>): void {
		this.items.update(items => items.map(attachment => (attachment.file === file ? {...attachment, ...changes} : attachment)));
	}

	private notifyProcessed(aggregatedStatus: AttachmentStatus): void {
		if (aggregatedStatus === 'PROCESSED') {
			this.notif.success('attachment.process.success');
		} else if (aggregatedStatus === 'FAILED') {
			this.notif.error('attachment.process.error');
		}
	}
}
