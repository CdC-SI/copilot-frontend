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
 * Pièces jointes de la conversation courante : envoi, nouvel essai, annulation, suppression, téléchargement et suivi
 * du traitement côté backend (interrogation périodique ; au-delà du nombre maximal de tentatives, rafraîchissement manuel).
 * Les pièces jointes ne sont jamais modifiées en place (fichier local ou `id` serveur pour les retrouver).
 *
 * Annulation : la pièce jointe reste affichée (`isCancelling`) jusqu'à ce que sa suppression côté serveur soit
 * confirmée, ce qui bloque l'envoi d'une question (`isUploading`) sans état parallèle. La requête d'envoi n'est pas
 * interrompue (le serveur a pu enregistrer le fichier) : sa réponse fournit l'`id` à supprimer.
 */
@Injectable()
export class ChatAttachmentsStore implements OnDestroy {
	readonly attachments = computed(() => this.items());
	/** Traitement toujours en cours après la dernière tentative : rafraîchissement manuel proposé. */
	readonly pollingTimedOut = computed(() => this.timedOut());
	/** Envoi, traitement ou annulation en cours : l'envoi d'une question reste bloqué. */
	readonly isUploading = computed(() => this.items().some(attachment => attachment.isUploading || attachment.isCancelling));
	private readonly items = signal<Attachment[]>([]);
	private readonly timedOut = signal(false);
	private polling?: Subscription;
	/**
	 * Fichiers dont la requête d'envoi est en cours, et s'ils ont été annulés entre-temps. Conservé au changement
	 * de vue : la réponse tardive d'un envoi annulé doit encore supprimer la pièce jointe créée côté serveur.
	 */
	private readonly sendingFiles = new Map<File, {cancelled: boolean}>();
	private readonly conversationService = inject(ConversationService);
	private readonly notif = inject(ObNotificationService);

	ngOnDestroy(): void {
		this.stopPolling();
	}

	/** Nouvelle conversation : plus aucune pièce jointe. */
	reset(): void {
		this.stopPolling();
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
		this.send(files, conversation, resolveConversation, (err, activeFiles) => {
			// Un fichier annulé n'a rien créé : il est retiré sans notification, comme un fichier refusé.
			this.items.update(items => items.filter(attachment => !files.includes(attachment.file)));
			if (activeFiles.length) this.notif.error(uploadErrorNotification(err, 'attachment.upload.error'));
		});
	}

	retry(attachment: Attachment, conversation: ChatTitle | null): void {
		const file = attachment.file;
		if (!file || !conversation) return;
		const previous: Partial<Attachment> = {status: attachment.status, errorCode: attachment.errorCode, isUploading: false, isCancelling: false};
		this.patchByFile(file, {status: 'PENDING', isUploading: true});
		this.send([file], conversation, () => conversation.conversationId, (err, activeFiles) => {
			if (activeFiles.length) {
				this.patchByFile(file, {status: 'FAILED', errorCode: extractUploadErrorCode(err), isUploading: false});
				this.notif.error(uploadErrorNotification(err, 'attachment.upload.error', attachment.fileName));
			} else {
				// Nouvel essai annulé puis en échec : rien de créé, la pièce jointe retrouve son état précédent.
				this.patchByFile(file, previous);
			}
		});
	}

	remove(id: number): void {
		this.conversationService.deleteAttachment(id).subscribe(() => {
			this.items.update(items => items.filter(attachment => attachment.id !== id));
			this.notif.success('attachment.delete.success');
		});
	}

	/**
	 * Annule une pièce jointe en cours d'envoi ou de traitement. Elle reste affichée (`isCancelling`) jusqu'à la
	 * confirmation de sa suppression côté serveur ; en cas d'échec, elle retrouve son état et une erreur est notifiée.
	 * Pendant l'envoi, l'`id` serveur n'est pas encore connu : la suppression a lieu à la réponse (voir `send`).
	 */
	cancel(attachment: Attachment): void {
		const {file, id} = attachment;
		// État courant plutôt que l'instantané reçu : un double clic ne lance qu'une annulation.
		const current = this.items().find(item => (file ? item.file === file : item.id === id));
		if (!current || current.isCancelling) return;
		const sending = file ? this.sendingFiles.get(file) : undefined;
		if (file && sending) {
			sending.cancelled = true;
			this.patchByFile(file, {isCancelling: true});
		} else if (id !== undefined) {
			this.patchById(id, {isCancelling: true});
			this.deleteCancelled(id);
		}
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

	/**
	 * Envoie les fichiers et applique la réponse. Les fichiers annulés entre-temps reçoivent leur `id` serveur puis
	 * sont supprimés ; leur suppression a lieu même si la vue a changé (réponse tardive), seul l'affichage est ignoré.
	 */
	private send(
		files: File[],
		conversation: ChatTitle | null,
		resolveConversation: (conversationId: string) => string,
		onError: (err: unknown, activeFiles: File[]) => void
	): void {
		files.forEach(file => this.sendingFiles.set(file, {cancelled: false}));
		this.conversationService.uploadAttachments(conversation, ...files).subscribe({
			next: event => {
				if (event.type !== HttpEventType.Response) return;
				const cancelled = this.finishSending(files);
				const displayed = this.isDisplayed(files);
				const matched = this.matchUploadedAttachments(event.body, files);
				this.applyUploadResponse(matched, files, cancelled);
				// Réponse tardive : les fichiers ne sont plus affichés (changement de conversation), la conversation et le suivi courants sont conservés.
				const conversationId = displayed ? resolveConversation(event.body.conversationAttachments.conversationId) : undefined;
				cancelled.forEach(file => {
					const server = matched.get(file);
					if (server) this.deleteCancelled(server.id, conversationId);
				});
				if (!conversationId) return;
				// Pas de suivi pour une pièce jointe en cours d'annulation : il ne reprend que si sa suppression échoue.
				if (this.hasPending(true)) this.startPolling(conversationId);
				else if (cancelled.length < files.length) this.notifyProcessed(event.body.status);
			},
			error: err => {
				const cancelled = this.finishSending(files);
				onError(err, files.filter(file => !cancelled.includes(file)));
			}
		});
	}

	/** Fin de la requête d'envoi : renvoie les fichiers annulés entre-temps. */
	private finishSending(files: File[]): File[] {
		const cancelled = files.filter(file => this.sendingFiles.get(file)?.cancelled);
		files.forEach(file => this.sendingFiles.delete(file));
		return cancelled;
	}

	/** `conversationId` : conversation à suivre si la suppression échoue alors que le traitement est encore en cours. */
	private deleteCancelled(id: number, conversationId?: string): void {
		this.conversationService.deleteAttachment(id).subscribe({
			next: () => {
				this.items.update(items => items.filter(attachment => attachment.id !== id));
				if (!this.hasPending()) this.stopPolling();
			},
			error: () => {
				// Vue changée entre-temps : la pièce jointe n'est plus affichée, rien à rétablir ni à signaler.
				if (!this.items().some(attachment => attachment.id === id)) return;
				this.patchById(id, {isCancelling: false});
				this.notif.error('attachment.cancel.error');
				if (conversationId && !this.polling && this.hasPending()) this.startPolling(conversationId);
			}
		});
	}

	private isDisplayed(files: File[]): boolean {
		return this.items().some(attachment => !!attachment.file && files.includes(attachment.file));
	}

	private hasPending(ignoreCancelling = false): boolean {
		return this.items().some(attachment => attachment.status === 'PENDING' && !(ignoreCancelling && attachment.isCancelling));
	}

	/**
	 * Associe chaque fichier d'un même envoi au DTO serveur de même nom, en consommant chaque DTO au plus une fois
	 * (plusieurs fichiers homonymes dans un même lot reçoivent chacun le leur, dans l'ordre).
	 */
	private matchUploadedAttachments(response: AttachmentUploadResponse, files: File[]): Map<File, AttachmentDTO> {
		const available = [...response.conversationAttachments.attachments];
		const matched = new Map<File, AttachmentDTO>();
		files.forEach(file => {
			const index = available.findIndex(server => server.filename === file.name);
			if (index === -1) return;
			matched.set(file, available[index]);
			available.splice(index, 1);
		});
		return matched;
	}

	/** Un fichier annulé sans pièce jointe créée côté serveur est retiré : il n'y a rien à supprimer. */
	private applyUploadResponse(matched: Map<File, AttachmentDTO>, files: File[], cancelled: File[]): void {
		this.items.update(items =>
			items.flatMap(attachment => {
				if (!attachment.file || !files.includes(attachment.file)) return [attachment];
				const server = matched.get(attachment.file);
				if (server) return [{...attachment, id: server.id, ...this.serverStatus(server)}];
				return cancelled.includes(attachment.file) ? [] : [attachment];
			})
		);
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

	/**
	 * Une pièce jointe en cours d'annulation garde son statut : marquée `PROCESSED` ou `FAILED` pendant la
	 * suppression, elle réactiverait l'envoi d'une question ou proposerait un nouvel essai.
	 */
	private applyPolledStatus(response: AttachmentUploadResponse): void {
		const serverAttachments = response.conversationAttachments.attachments;
		this.items.update(items =>
			items.map(attachment => {
				if (attachment.isCancelling) return attachment;
				const server = serverAttachments.find(s => s.id === attachment.id);
				return server ? {...attachment, ...this.serverStatus(server)} : attachment;
			})
		);
	}

	private serverStatus(server: AttachmentDTO): Partial<Attachment> {
		return {status: server.status, errorCode: server.errorCode, isUploading: server.status === 'PENDING'};
	}

	private patchById(id: number, changes: Partial<Attachment>): void {
		this.items.update(items => items.map(attachment => (attachment.id === id ? {...attachment, ...changes} : attachment)));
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
