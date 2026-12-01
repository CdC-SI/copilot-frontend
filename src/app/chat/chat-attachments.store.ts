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
	/**
	 * Un envoi est en cours, ou une annulation reste à nettoyer côté serveur (voir `cancel` et `pendingCancellations`) :
	 * tant que c'est le cas, l'envoi d'une question reste bloqué, pour qu'un fichier annulé ne puisse pas être
	 * utilisé par la question suivante avant que sa suppression ne soit confirmée.
	 */
	readonly isUploading = computed(() => this.items().some(attachment => attachment.isUploading) || this.pendingCancellations() > 0);
	private readonly items = signal<Attachment[]>([]);
	private readonly timedOut = signal(false);
	/** Annulations dont le nettoyage côté serveur (voir `cancelledUploads`) n'est pas encore confirmé. */
	private readonly pendingCancellations = signal(0);
	private polling?: Subscription;
	/**
	 * Envois HTTP en cours, par fichier local : identifie, tant qu'aucun `id` serveur n'est encore connu, le
	 * fichier dont la réponse (ou l'échec) doit encore être traitée.
	 */
	private readonly uploadSubscriptions = new Map<File, Subscription>();
	/**
	 * Fichiers annulés pendant qu'un envoi était encore en cours : la requête HTTP n'est pas interrompue (son
	 * corps peut déjà être arrivé côté serveur), mais la pièce jointe créée, si la réponse en confirme une, est
	 * supprimée dès qu'elle arrive (voir `cancel`).
	 */
	private readonly cancelledUploads = new Set<File>();
	/**
	 * Identifiants serveur dont la suppression (voir `cancel`) est en cours : une réponse de l'interrogation
	 * ne doit pas écraser leur statut tant que la suppression n'a pas abouti (ou échoué), sous peine de les
	 * marquer à tort `PROCESSED` (ré-active l'envoi) ou `FAILED` (expose un nouvel essai) pendant la suppression.
	 */
	private readonly cancellingAttachmentIds = new Set<number>();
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
				const cancelledFiles = files.filter(file => this.cancelledUploads.delete(file));
				if (cancelledFiles.length) {
					this.deleteCancelledAttachments(event.body, cancelledFiles);
					this.pendingCancellations.update(n => n - cancelledFiles.length);
				}
				const activeFiles = files.filter(file => !cancelledFiles.includes(file));
				// Réponse tardive : les fichiers ne sont plus affichés (changement de conversation), la conversation et le suivi courants sont conservés.
				if (!activeFiles.length || !this.isDisplayed(activeFiles)) return;
				const conversationId = resolveConversation(event.body.conversationAttachments.conversationId);
				this.applyUploadResponse(event.body, activeFiles);
				this.followProcessing(conversationId, event.body.status);
			},
			error: err => {
				this.untrackUpload(files);
				const activeFiles = files.filter(file => !this.cancelledUploads.delete(file));
				const cancelledCount = files.length - activeFiles.length;
				if (cancelledCount) this.pendingCancellations.update(n => n - cancelledCount);
				// Tout annulé avant l'échec : rien à nettoyer (aucune pièce jointe créée), rien à signaler.
				if (!activeFiles.length) return;
				this.items.update(items => items.filter(attachment => !activeFiles.includes(attachment.file)));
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
				if (this.cancelledUploads.delete(file)) {
					this.deleteCancelledAttachments(event.body, [file]);
					this.pendingCancellations.update(n => n - 1);
					return;
				}
				if (!this.isDisplayed([file])) return;
				this.applyUploadResponse(event.body, [file]);
				this.followProcessing(conversation.conversationId, event.body.status);
			},
			error: err => {
				this.untrackUpload([file]);
				// Annulé avant l'échec : rien à nettoyer, rien à signaler.
				if (this.cancelledUploads.delete(file)) {
					this.pendingCancellations.update(n => n - 1);
					return;
				}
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
	 * ou nouvel essai réutilisant l'`id` serveur d'un échec précédent), la requête n'est **pas** interrompue — son
	 * corps peut déjà avoir été reçu et persisté côté serveur avant qu'un abandon côté client ne puisse l'en
	 * empêcher. La pièce jointe disparaît aussitôt de la liste, et le fichier est marqué comme annulé
	 * (`cancelledUploads`, `pendingCancellations`) : l'envoi d'une question reste bloqué (`isUploading`) jusqu'à
	 * ce que la réponse arrive (succès ou échec) et que la pièce jointe créée, si la réponse en confirme une,
	 * soit supprimée côté serveur, sans notification — sinon un fichier annulé pourrait être utilisé par la
	 * question suivante avant la confirmation de sa suppression. Les autres fichiers d'un même envoi groupé ne
	 * sont pas affectés : l'annulation est indépendante, par fichier.
	 * Une fois l'`id` serveur connu (traitement `PENDING` suivi par l'interrogation), la suppression est attendue
	 * avant de retirer la pièce jointe : en cas d'échec, elle reste affichée (toujours associée à la conversation)
	 * et peut être annulée à nouveau. Pendant la suppression, son statut est gelé (`cancellingAttachmentIds`) :
	 * une réponse de l'interrogation, encore en cours tant que d'autres pièces jointes sont `PENDING`, ne doit
	 * pas la marquer `PROCESSED` (ré-activerait l'envoi avant la suppression) ni `FAILED` (exposerait un nouvel
	 * essai). Si plus aucune pièce jointe n'est `PENDING` après le retrait, le suivi est arrêté : `continueWhile`
	 * n'est vérifié qu'avant une nouvelle requête, pas pendant celle déjà en cours, qui afficherait sinon à tort
	 * une notification de traitement pour la pièce jointe annulée.
	 */
	cancel(attachment: Attachment): void {
		const file = attachment.file;
		if (attachment.id === undefined || (file && this.uploadSubscriptions.has(file))) {
			if (!file || !this.uploadSubscriptions.has(file)) return;
			this.cancelledUploads.add(file);
			this.pendingCancellations.update(n => n + 1);
			this.items.update(items => items.filter(a => a.file !== file));
			if (!this.hasPending()) this.stopPolling();
			return;
		}
		const id = attachment.id;
		this.cancellingAttachmentIds.add(id);
		this.pendingCancellations.update(n => n + 1);
		this.conversationService.deleteAttachment(id).subscribe({
			next: () => {
				this.cancellingAttachmentIds.delete(id);
				this.pendingCancellations.update(n => n - 1);
				this.items.update(items => items.filter(a => a.id !== id));
				if (!this.hasPending()) this.stopPolling();
			},
			error: () => {
				this.cancellingAttachmentIds.delete(id);
				this.pendingCancellations.update(n => n - 1);
			}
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

	/**
	 * Supprime, si la réponse en confirme la création, la pièce jointe serveur des fichiers annulés pendant
	 * l'envoi : appariement par nom de fichier, comme `applyUploadResponse` (même limite en cas de doublon de
	 * nom dans un même envoi groupé).
	 */
	private deleteCancelledAttachments(response: AttachmentUploadResponse, cancelledFiles: File[]): void {
		const serverAttachments = response.conversationAttachments.attachments;
		cancelledFiles.forEach(file => {
			const server = serverAttachments.find(s => s.filename === file.name);
			if (server) this.conversationService.deleteAttachment(server.id).subscribe();
		});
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
		this.cancelledUploads.clear();
		this.cancellingAttachmentIds.clear();
		this.pendingCancellations.set(0);
	}

	private applyPolledStatus(response: AttachmentUploadResponse): void {
		const serverAttachments = response.conversationAttachments.attachments;
		this.items.update(items =>
			items.map(attachment => {
				// Suppression en cours (cancel) : le statut reste gelé jusqu'à la résolution de la suppression.
				if (this.cancellingAttachmentIds.has(attachment.id)) return attachment;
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
