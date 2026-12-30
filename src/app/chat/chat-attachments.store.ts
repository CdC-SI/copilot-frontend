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

/** Relecture des pièces jointes ajoutées par ZIA (`sync`) : nouvel essai après un échec ou pendant un envoi. */
export const ATTACHMENT_SYNC_RETRY_MS = 3_000;
const ATTACHMENT_SYNC_MAX_RETRIES = 5;

const attachmentPollIntervalMs = (_attempt: number, elapsedMs: number): number =>
	elapsedMs < ATTACHMENT_POLL_FAST_PHASE_MS ? ATTACHMENT_POLL_FAST_INTERVAL_MS : ATTACHMENT_POLL_SLOW_INTERVAL_MS;

/**
 * Pièces jointes de la conversation courante : envoi, nouvel essai, annulation, suppression, téléchargement et suivi
 * du traitement côté backend (interrogation périodique ; au-delà du nombre maximal de tentatives, rafraîchissement manuel).
 * Les pièces jointes ne sont jamais modifiées en place (fichier local ou `id` serveur pour les retrouver).
 *
 * Annulation : la pièce jointe reste affichée (`isCancelling`) jusqu'à ce que sa suppression côté serveur soit
 * confirmée, ce qui bloque l'envoi d'une question (`isUploading`). La requête d'envoi n'est pas interrompue (le
 * serveur a pu enregistrer le fichier) : sa réponse fournit l'`id` à supprimer. Les suppressions en cours sont suivies
 * par conversation, indépendamment de l'affichage : une conversation rechargée avant leur fin les affiche encore
 * en cours d'annulation (sinon une pièce jointe `PROCESSED` réactiverait l'envoi d'une question).
 */
@Injectable()
export class ChatAttachmentsStore implements OnDestroy {
	readonly attachments = computed(() => this.items());
	/** Pièces jointes du composer : pas encore envoyées avec une question, ou en cours d'annulation. */
	readonly pending = computed(() => this.items().filter(attachment => !attachment.sent || attachment.isCancelling));
	/** Pièces jointes envoyées avec une question ou ajoutées par ZIA : affichées dans le panneau « Contenu ». */
	readonly sent = computed(() => this.items().filter(attachment => attachment.sent && !attachment.isCancelling));
	/** Traitement toujours en cours après la dernière tentative : rafraîchissement manuel proposé. */
	readonly pollingTimedOut = computed(() => this.timedOut());
	/** Envoi, traitement ou annulation en cours d'une pièce jointe du composer : l'envoi d'une question reste bloqué. */
	readonly isUploading = computed(() => this.pending().some(attachment => attachment.isUploading || attachment.isCancelling));
	private readonly items = signal<Attachment[]>([]);
	private readonly timedOut = signal(false);
	private polling?: Subscription;
	private syncRetry?: ReturnType<typeof setTimeout>;
	/**
	 * Fichiers dont la requête d'envoi est en cours, et s'ils ont été annulés entre-temps. Conservé au changement
	 * de vue : la réponse tardive d'un envoi annulé doit encore supprimer la pièce jointe créée côté serveur.
	 */
	private readonly sendingFiles = new Map<File, {cancelled: boolean}>();
	/** Suppressions d'annulation en cours (`DELETE` non terminé), par conversation : identifiants des pièces jointes. */
	private readonly pendingDeletions = new Map<string, Set<number>>();
	/** Pièces jointes supprimées : une relecture (`sync`) partie avant leur suppression ne les réintroduit pas. */
	private readonly deletedIds = new Set<number>();
	/**
	 * Pièces jointes ajoutées par ZIA (`sync`) : restent envoyées quand la conversation est rechargée pendant leur
	 * traitement ou après un échec (jusqu'au rechargement de la page, faute de lien pièce jointe ↔ message côté backend).
	 */
	private readonly generatedIds = new Set<number>();
	/** Conversation dont les pièces jointes sont affichées. */
	private conversationId?: string;
	private readonly conversationService = inject(ConversationService);
	private readonly notif = inject(ObNotificationService);

	/**
	 * Page détruite : plus rien n'est affiché, les réponses tardives (envoi, suppression) ne relancent ni le suivi ni
	 * de notification. Les suppressions des envois annulés ont toujours lieu.
	 */
	ngOnDestroy(): void {
		this.reset();
	}

	/** Nouvelle conversation : plus aucune pièce jointe. */
	reset(): void {
		this.stopPolling();
		clearTimeout(this.syncRetry);
		this.conversationId = undefined;
		this.items.set([]);
		this.timedOut.set(false);
	}

	/** Changement de conversation : le suivi s'arrête en attendant les pièces jointes de la conversation choisie. */
	suspend(): void {
		this.stopPolling();
		this.timedOut.set(false);
	}

	/**
	 * Une pièce jointe dont l'annulation est encore en cours reste affichée en cours d'annulation, sans suivi. Les
	 * pièces jointes traitées ou ajoutées par ZIA sont considérées comme envoyées ; les autres (traitement en cours,
	 * échec) restent au composer.
	 */
	load(conversationId: string, attachments: AttachmentDTO[]): void {
		this.conversationId = conversationId;
		this.items.set(
			attachments.map(attachment => this.fromServer(conversationId, attachment, attachment.status === 'PROCESSED' || this.generatedIds.has(attachment.id)))
		);
		if (this.hasPending(true)) this.startPolling(conversationId);
	}

	/**
	 * Question envoyée : les pièces jointes traitées du composer passent dans le panneau « Contenu ».
	 * @returns leurs identifiants, pour les rendre au composer si la question est refusée (`restorePending`).
	 */
	markSent(): number[] {
		const ids = this.items()
			.filter(attachment => !attachment.sent && attachment.status === 'PROCESSED' && !attachment.isCancelling && attachment.id !== undefined)
			.map(attachment => attachment.id);
		this.items.update(items => items.map(attachment => (ids.includes(attachment.id) ? {...attachment, sent: true} : attachment)));
		return ids;
	}

	/** Question refusée : les pièces jointes marquées envoyées (`markSent`) reviennent au composer. */
	restorePending(ids: number[]): void {
		this.items.update(items =>
			items.map(attachment => (attachment.id !== undefined && ids.includes(attachment.id) ? {...attachment, sent: false} : attachment))
		);
	}

	/**
	 * Pièces jointes ajoutées par ZIA à la conversation affichée (fichier traduit, F7) : relues et ajoutées comme
	 * envoyées ; leur traitement est suivi. Nouvel essai (borné) après un échec ; attente, sans limite, tant qu'un envoi
	 * attend sa réponse : la pièce jointe en cours d'envoi serait sinon importée une seconde fois.
	 */
	sync(conversationId: string | undefined, attempt = 0): void {
		if (!conversationId || conversationId !== this.conversationId) return;
		clearTimeout(this.syncRetry);
		const retry = () => {
			if (attempt < ATTACHMENT_SYNC_MAX_RETRIES) this.syncRetry = setTimeout(() => this.sync(conversationId, attempt + 1), ATTACHMENT_SYNC_RETRY_MS);
		};
		const waitForUpload = () => (this.syncRetry = setTimeout(() => this.sync(conversationId, attempt), ATTACHMENT_SYNC_RETRY_MS));
		if (this.isSending()) {
			waitForUpload();
			return;
		}
		this.conversationService.getConversationAttachmentsStatus(conversationId).subscribe({
			next: response => {
				if (conversationId !== this.conversationId) return;
				if (this.isSending()) {
					waitForUpload();
					return;
				}
				const known = new Set(this.items().map(attachment => attachment.id));
				const added = response.conversationAttachments.attachments.filter(attachment => !known.has(attachment.id) && !this.deletedIds.has(attachment.id));
				if (!added.length) return;
				added.forEach(attachment => this.generatedIds.add(attachment.id));
				this.items.update(items => [...items, ...added.map(attachment => this.fromServer(conversationId, attachment, true))]);
				if ((!this.polling || this.polling.closed) && this.hasPending(true)) this.startPolling(conversationId);
			},
			error: retry
		});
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
		this.send(
			[file],
			conversation,
			() => conversation.conversationId,
			(err, activeFiles) => {
				if (activeFiles.length) {
					this.patchByFile(file, {status: 'FAILED', errorCode: extractUploadErrorCode(err), isUploading: false});
					this.notif.error(uploadErrorNotification(err, 'attachment.upload.error', attachment.fileName));
				} else {
					// Nouvel essai annulé puis en échec : rien de créé, la pièce jointe retrouve son état précédent.
					this.patchByFile(file, previous);
				}
			}
		);
	}

	remove(id: number): void {
		this.conversationService.deleteAttachment(id).subscribe(() => {
			this.deletedIds.add(id);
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
		} else if (id !== undefined && this.conversationId) {
			this.deleteCancelled(this.conversationId, id);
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
				const uploadConversationId = event.body.conversationAttachments.conversationId;
				// Réponse tardive : les fichiers ne sont plus affichés (changement de conversation), la conversation et le suivi courants sont conservés.
				const conversationId = displayed ? resolveConversation(uploadConversationId) : undefined;
				if (conversationId) this.conversationId = conversationId;
				cancelled.forEach(file => {
					const server = matched.get(file);
					if (server) this.deleteCancelled(uploadConversationId, server.id);
				});
				if (!conversationId) return;
				// Pas de suivi pour une pièce jointe en cours d'annulation : il ne reprend que si sa suppression échoue.
				if (this.hasPending(true)) this.startPolling(conversationId);
				else if (cancelled.length < files.length) this.notifyProcessed(event.body.status);
			},
			error: err => {
				const cancelled = this.finishSending(files);
				const activeFiles = files.filter(file => !cancelled.includes(file));
				onError(err, activeFiles);
			}
		});
	}

	/** Fin de la requête d'envoi : renvoie les fichiers annulés entre-temps. */
	private finishSending(files: File[]): File[] {
		const cancelled = files.filter(file => this.sendingFiles.get(file)?.cancelled);
		files.forEach(file => this.sendingFiles.delete(file));
		return cancelled;
	}

	/**
	 * Supprime une pièce jointe annulée de la conversation `conversationId`. La suppression est suivie jusqu'à sa fin,
	 * même si la vue change : la pièce jointe s'affiche en cours d'annulation dans toute vue qui la montre.
	 */
	private deleteCancelled(conversationId: string, id: number): void {
		const deletions = this.pendingDeletions.get(conversationId) ?? new Set<number>();
		this.pendingDeletions.set(conversationId, deletions.add(id));
		this.patchById(id, {isCancelling: true});
		const settle = () => {
			deletions.delete(id);
			if (!deletions.size) this.pendingDeletions.delete(conversationId);
		};
		this.conversationService.deleteAttachment(id).subscribe({
			next: () => {
				settle();
				this.deletedIds.add(id);
				this.items.update(items => items.filter(attachment => attachment.id !== id));
				if (!this.hasPending()) this.stopPolling();
			},
			error: () => {
				settle();
				// Vue changée entre-temps : la pièce jointe n'est plus affichée, rien à rétablir ni à signaler.
				if (!this.items().some(attachment => attachment.id === id)) return;
				this.patchById(id, {isCancelling: false});
				this.notif.error('attachment.cancel.error');
				// Pièce jointe affichée : sa conversation est la conversation courante, dont le suivi reprend si besoin.
				// Un suivi terminé (erreur réseau, délai dépassé) reste référencé mais n'est plus actif.
				if ((!this.polling || this.polling.closed) && this.hasPending()) this.startPolling(conversationId);
			}
		});
	}

	private fromServer(conversationId: string, attachment: AttachmentDTO, sent: boolean): Attachment {
		return {
			id: attachment.id,
			fileName: attachment.filename,
			fileSize: attachment.fileSize,
			status: attachment.status,
			errorCode: attachment.errorCode,
			isUploading: attachment.status === 'PENDING',
			isCancelling: this.isBeingDeleted(conversationId, attachment.id),
			sent
		};
	}

	private isBeingDeleted(conversationId: string, id: number): boolean {
		return !!this.pendingDeletions.get(conversationId)?.has(id);
	}

	/** Une pièce jointe affichée attend la réponse de son envoi (premier envoi, ou nouvel essai qui garde l'ancien `id`). */
	private isSending(): boolean {
		return this.items().some(attachment => !!attachment.file && this.sendingFiles.has(attachment.file));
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
