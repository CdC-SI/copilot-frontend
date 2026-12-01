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
 * Suivi d'un envoi HTTP en cours, par fichier local : un même envoi groupé partage une unique `subscription`
 * entre tous ses fichiers (voir `trackUpload`). `cancelled` marque un fichier annulé avant qu'un `id` serveur
 * ne soit connu (voir `cancel`). `detached` marque un fichier dont la vue a été réinitialisée (nouvelle
 * conversation, destruction) avant que la réponse ne soit arrivée (voir `clearUploadSubscriptions`) : son
 * nettoyage serveur doit encore aboutir, mais sans plus affecter `items`, qui appartient désormais à une autre vue.
 */
interface PendingUpload {
	subscription: Subscription;
	cancelled: boolean;
	detached: boolean;
}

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
	 * Un envoi est en cours, ou une suppression différée reste à confirmer côté serveur (voir `pendingCleanups`) :
	 * tant que c'est le cas, l'envoi d'une question reste bloqué, pour qu'un fichier annulé ne puisse pas être
	 * utilisé par la question suivante avant que sa suppression ne soit confirmée.
	 */
	readonly isUploading = computed(() => this.items().some(attachment => attachment.isUploading) || this.pendingCleanups().size > 0);
	private readonly items = signal<Attachment[]>([]);
	private readonly timedOut = signal(false);
	/**
	 * Jetons (fichier local ou `id` serveur) dont le nettoyage côté serveur n'est pas encore confirmé (voir
	 * `isUploading`). Un ensemble plutôt qu'un compteur manuel : retirer un jeton déjà absent (ex. un fichier
	 * détaché par une réinitialisation de la vue puis dont la suppression finit par aboutir) est sans effet,
	 * au lieu de rendre un compteur négatif.
	 */
	private readonly pendingCleanups = signal(new Set<File | number>());
	private polling?: Subscription;
	/**
	 * Envois HTTP en cours, par fichier local : identifie, tant qu'aucun `id` serveur n'est encore connu, le
	 * fichier dont la réponse (ou l'échec) doit encore être traitée.
	 */
	private readonly pendingUploads = new Map<File, PendingUpload>();
	/**
	 * Identifiants serveur dont la suppression (voir `cancel`) est en cours : une réponse de l'interrogation
	 * ne doit pas écraser leur statut tant que la suppression n'a pas abouti (ou échoué), sous peine de les
	 * marquer à tort `PROCESSED` (ré-active l'envoi) ou `FAILED` (expose un nouvel essai) pendant la suppression.
	 */
	private readonly frozenAttachmentIds = new Set<number>();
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
				const entries = this.untrackUpload(files);
				const matched = this.matchUploadedAttachments(event.body, files);
				const cancelledFiles = files.filter(file => entries.get(file)?.cancelled);
				if (cancelledFiles.length) this.deleteCancelledAttachments(matched, cancelledFiles, entries, event.body.conversationAttachments.conversationId);
				const activeFiles = files.filter(file => !cancelledFiles.includes(file));
				// Réponse tardive : les fichiers ne sont plus affichés (changement de conversation), la conversation et le suivi courants sont conservés.
				if (!activeFiles.length || !this.isDisplayed(activeFiles)) return;
				const conversationId = resolveConversation(event.body.conversationAttachments.conversationId);
				this.applyUploadResponse(matched, activeFiles);
				this.followProcessing(conversationId, event.body.status);
			},
			error: err => {
				const entries = this.untrackUpload(files);
				const cancelledFiles = files.filter(file => entries.get(file)?.cancelled);
				// Tout annulé avant l'échec : rien à nettoyer (aucune pièce jointe créée), le jeton de blocage est
				// simplement libéré (sans effet s'il l'a déjà été par un détachement entre-temps, voir `pendingCleanups`).
				cancelledFiles.forEach(file => this.removePendingCleanup(file));
				const activeFiles = files.filter(file => !cancelledFiles.includes(file));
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
				const entries = this.untrackUpload([file]);
				const matched = this.matchUploadedAttachments(event.body, [file]);
				if (entries.get(file)?.cancelled) {
					this.deleteCancelledAttachments(matched, [file], entries, conversation.conversationId);
					return;
				}
				if (!this.isDisplayed([file])) return;
				this.applyUploadResponse(matched, [file]);
				this.followProcessing(conversation.conversationId, event.body.status);
			},
			error: err => {
				const entries = this.untrackUpload([file]);
				// Annulé avant l'échec : rien à nettoyer, le jeton de blocage est simplement libéré (sans effet s'il
				// l'a déjà été par un détachement entre-temps, voir `pendingCleanups`).
				if (entries.get(file)?.cancelled) {
					this.removePendingCleanup(file);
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
	 * (`pendingUploads`, `pendingCleanups`) : l'envoi d'une question reste bloqué (`isUploading`) jusqu'à
	 * ce que la réponse arrive (succès ou échec) et que la pièce jointe créée, si la réponse en confirme une,
	 * soit supprimée côté serveur, sans notification — sinon un fichier annulé pourrait être utilisé par la
	 * question suivante avant la confirmation de sa suppression. Les autres fichiers d'un même envoi groupé ne
	 * sont pas affectés : l'annulation est indépendante, par fichier.
	 * Une fois l'`id` serveur connu (traitement `PENDING` suivi par l'interrogation), la suppression est attendue
	 * avant de retirer la pièce jointe : en cas d'échec, elle reste affichée (toujours associée à la conversation)
	 * et peut être annulée à nouveau. Pendant la suppression, son statut est gelé (`frozenAttachmentIds`) :
	 * une réponse de l'interrogation, encore en cours tant que d'autres pièces jointes sont `PENDING`, ne doit
	 * pas la marquer `PROCESSED` (ré-activerait l'envoi avant la suppression) ni `FAILED` (exposerait un nouvel
	 * essai). Si plus aucune pièce jointe n'est `PENDING` après le retrait, le suivi est arrêté : `continueWhile`
	 * n'est vérifié qu'avant une nouvelle requête, pas pendant celle déjà en cours, qui afficherait sinon à tort
	 * une notification de traitement pour la pièce jointe annulée.
	 */
	cancel(attachment: Attachment): void {
		const file = attachment.file;
		const pendingUpload = file ? this.pendingUploads.get(file) : undefined;
		if (attachment.id === undefined || pendingUpload) {
			if (!file || !pendingUpload) return;
			pendingUpload.cancelled = true;
			this.addPendingCleanup(file);
			this.items.update(items => items.filter(a => a.file !== file));
			if (!this.hasPending()) this.stopPolling();
			return;
		}
		const id = attachment.id;
		this.frozenAttachmentIds.add(id);
		this.addPendingCleanup(id);
		this.conversationService.deleteAttachment(id).subscribe({
			next: () => {
				this.frozenAttachmentIds.delete(id);
				this.removePendingCleanup(id);
				this.items.update(items => items.filter(a => a.id !== id));
				if (!this.hasPending()) this.stopPolling();
			},
			error: () => {
				this.frozenAttachmentIds.delete(id);
				this.removePendingCleanup(id);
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
	 * Associe chaque fichier d'un même envoi au DTO serveur correspondant, en consommant chaque DTO au plus une
	 * fois, dans l'ordre des fichiers envoyés : en cas de noms identiques dans un même lot, le premier fichier
	 * de ce nom reçoit le premier DTO de ce nom, le second le second, etc., plutôt que de toujours apparier le
	 * même DTO à tous les fichiers homonymes. Partagée entre `applyUploadResponse` et `deleteCancelledAttachments`
	 * pour qu'une annulation et une application de réponse portant sur le même lot restent cohérentes entre elles.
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

	/**
	 * Supprime, si la réponse en confirme la création, la pièce jointe serveur des fichiers annulés pendant
	 * l'envoi, par le DTO qui leur a été attribué par `matchUploadedAttachments`. Le jeton de blocage (voir
	 * `pendingCleanups`, `isUploading`) n'est libéré, par fichier, qu'une fois la suppression confirmée (ou, en
	 * l'absence de pièce jointe créée, immédiatement) : le libérer dès l'envoi de la requête DELETE permettrait
	 * l'envoi d'une question avant que le nettoyage serveur ne soit réellement terminé. En cas d'échec de la
	 * suppression, la pièce jointe est réintégrée (visible, avec son `id` serveur) plutôt que silencieusement
	 * perdue : l'utilisateur peut alors l'annuler à nouveau via le parcours habituel (`cancel`, par `id`). Si elle
	 * est réintégrée encore `PENDING` (traitement serveur toujours en cours), le suivi (`conversationId`, celui
	 * auquel l'envoi a été rattaché) est repris : sans cela, plus aucune interrogation ne tournerait pour elle,
	 * bloquant l'envoi d'une question sans qu'un délai d'expiration ne propose jamais de rafraîchissement manuel.
	 * Si le fichier a été détaché (`entries`, voir `clearUploadSubscriptions`) par une réinitialisation de la vue
	 * entre-temps, son jeton de blocage a déjà été libéré à ce moment-là : seul le nettoyage serveur est encore
	 * effectué, sans toucher `items`, qui appartient désormais à une autre vue.
	 */
	private deleteCancelledAttachments(matched: Map<File, AttachmentDTO>, cancelledFiles: File[], entries: Map<File, PendingUpload>, conversationId: string): void {
		cancelledFiles.forEach(file => {
			const detached = entries.get(file)?.detached ?? false;
			const server = matched.get(file);
			if (!server) {
				this.removePendingCleanup(file);
				return;
			}
			if (detached) {
				this.conversationService.deleteAttachment(server.id).subscribe();
				return;
			}
			this.conversationService.deleteAttachment(server.id).subscribe({
				next: () => this.removePendingCleanup(file),
				error: () => {
					this.removePendingCleanup(file);
					const restored: Attachment = {id: server.id, fileName: server.filename, fileSize: server.fileSize, ...this.serverStatus(server)};
					this.items.update(items => [...items, restored]);
					if (restored.isUploading) this.startPolling(conversationId);
				}
			});
		});
	}

	private applyUploadResponse(matched: Map<File, AttachmentDTO>, files: File[]): void {
		this.items.update(items =>
			items.map(attachment => {
				const server = attachment.file && files.includes(attachment.file) ? matched.get(attachment.file) : undefined;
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

	private addPendingCleanup(token: File | number): void {
		this.pendingCleanups.update(tokens => new Set(tokens).add(token));
	}

	/** Sans effet si `token` est déjà absent (ex. un fichier détaché, voir `clearUploadSubscriptions`, dont la
	 * suppression aboutit ensuite) : un ensemble, contrairement à un compteur manuel, ne peut pas devenir négatif. */
	private removePendingCleanup(token: File | number): void {
		this.pendingCleanups.update(tokens => {
			if (!tokens.has(token)) return tokens;
			const next = new Set(tokens);
			next.delete(token);
			return next;
		});
	}

	private trackUpload(files: File[], subscription: Subscription): void {
		files.forEach(file => this.pendingUploads.set(file, {subscription, cancelled: false, detached: false}));
	}

	/** Retire les fichiers terminés de `pendingUploads` et renvoie leur état (`cancelled`, `detached`) au moment
	 * du retrait, pour que l'appelant puisse encore le consulter une fois l'entrée supprimée. */
	private untrackUpload(files: File[]): Map<File, PendingUpload> {
		const entries = new Map<File, PendingUpload>();
		files.forEach(file => {
			const entry = this.pendingUploads.get(file);
			if (entry) entries.set(file, entry);
			this.pendingUploads.delete(file);
		});
		return entries;
	}

	/**
	 * Arrête les envois encore en cours lors d'une réinitialisation de la vue (nouvelle conversation, destruction).
	 * Les fichiers d'un même envoi groupé partagent une unique requête HTTP (voir `trackUpload`) : la décision
	 * d'interrompre ou non se prend donc une fois par requête, pas par fichier, sous peine d'interrompre malgré
	 * tout celle d'un fichier annulé dès que la boucle atteint un autre fichier du même lot non annulé. Une
	 * requête dont au moins un fichier a été annulé entre-temps n'est **pas** interrompue : son corps peut déjà
	 * avoir été reçu côté serveur, et seule la réponse à venir permet de supprimer la pièce jointe orpheline
	 * qu'elle a pu créer (voir `deleteCancelledAttachments`) ; l'interrompre ici la laisserait associée à l'ancienne
	 * conversation sans possibilité de la nettoyer. Chacun de ses fichiers annulés est marqué `detached` (son
	 * entrée dans `pendingUploads` est conservée, pour que `deleteCancelledAttachments` la retrouve une fois la
	 * réponse différée arrivée) et son jeton de blocage libéré dès maintenant (`pendingCleanups`) : le nettoyage
	 * reste à faire, mais ne doit plus bloquer l'envoi d'une question dans la nouvelle vue.
	 */
	private clearUploadSubscriptions(): void {
		const filesBySubscription = new Map<Subscription, File[]>();
		this.pendingUploads.forEach((entry, file) => {
			const files = filesBySubscription.get(entry.subscription);
			if (files) files.push(file);
			else filesBySubscription.set(entry.subscription, [file]);
		});
		filesBySubscription.forEach((files, subscription) => {
			const cancelledFiles = files.filter(file => this.pendingUploads.get(file)?.cancelled);
			if (cancelledFiles.length) {
				cancelledFiles.forEach(file => {
					const entry = this.pendingUploads.get(file);
					if (entry) entry.detached = true;
					this.removePendingCleanup(file);
				});
				files.filter(file => !cancelledFiles.includes(file)).forEach(file => this.pendingUploads.delete(file));
			} else {
				subscription.unsubscribe();
				files.forEach(file => this.pendingUploads.delete(file));
			}
		});
		this.frozenAttachmentIds.clear();
	}

	private applyPolledStatus(response: AttachmentUploadResponse): void {
		const serverAttachments = response.conversationAttachments.attachments;
		this.items.update(items =>
			items.map(attachment => {
				// Suppression en cours (cancel) : le statut reste gelé jusqu'à la résolution de la suppression.
				if (this.frozenAttachmentIds.has(attachment.id)) return attachment;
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
