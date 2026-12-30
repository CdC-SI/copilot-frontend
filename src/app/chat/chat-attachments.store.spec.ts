import {TestBed} from '@angular/core/testing';
import {HttpErrorResponse, HttpEventType} from '@angular/common/http';
import {Subject, of, throwError} from 'rxjs';
import {AttachmentDTO, AttachmentStatus, AttachmentUploadResponse} from '../shared/model/chat-history';
import {ConversationService} from '../shared/services/conversation.service';
import {NotificationMock, notificationMock, provideNotificationMock} from '../../testing/angular';
import {aChatTitle} from '../../testing/fixtures';
import {ATTACHMENT_SYNC_RETRY_MS, ChatAttachmentsStore} from './chat-attachments.store';

// Interrogation du statut des pièces jointes (voir chat-attachments.store.ts) : phase rapide (2s pendant 10s)
// puis intervalle plus espacé (5s), jusqu'à MAX_ATTEMPTS tentatives.
const FAST_POLL_MS = 2_000;
const FAST_PHASE_MS = 10_000;
const SLOW_POLL_MS = 5_000;
const MAX_ATTEMPTS = 725;
const FAST_INTERVALS = FAST_PHASE_MS / FAST_POLL_MS;
const SLOW_INTERVALS = MAX_ATTEMPTS - 1 - FAST_INTERVALS;
// Temps total écoulé avant que la dernière tentative (MAX_ATTEMPTS) ne soit lancée.
const TIMEOUT_MS = FAST_INTERVALS * FAST_POLL_MS + SLOW_INTERVALS * SLOW_POLL_MS;

const dto = (id: number, filename: string, status: AttachmentStatus = 'PENDING', errorCode?: string): AttachmentDTO =>
	({id, filename, fileSize: 1, status, errorCode}) as AttachmentDTO;

const response = (conversationId: string, status: AttachmentStatus, attachments: AttachmentDTO[]): AttachmentUploadResponse =>
	({status, conversationAttachments: {conversationId, attachments}}) as AttachmentUploadResponse;

const uploaded = (body: AttachmentUploadResponse) => ({type: HttpEventType.Response, body});

describe('ChatAttachmentsStore', () => {
	let store: ChatAttachmentsStore;
	let upload: Subject<unknown>;
	let conversationService: {
		uploadAttachments: jest.Mock;
		getConversationAttachmentsStatus: jest.Mock;
		deleteAttachment: jest.Mock;
		downloadAttachment: jest.Mock;
	};
	let notif: NotificationMock;
	const conversation = aChatTitle({conversationId: 'c1'});
	const states = () => store.attachments().map(a => [a.fileName, a.status, a.isUploading]);

	beforeEach(() => {
		jest.useFakeTimers();
		upload = new Subject();
		notif = notificationMock();
		conversationService = {
			uploadAttachments: jest.fn(() => upload),
			getConversationAttachmentsStatus: jest.fn(),
			deleteAttachment: jest.fn(() => of(undefined)),
			downloadAttachment: jest.fn()
		};
		TestBed.configureTestingModule({
			providers: [ChatAttachmentsStore, {provide: ConversationService, useValue: conversationService}, provideNotificationMock(notif)]
		});
		store = TestBed.inject(ChatAttachmentsStore);
	});

	afterEach(() => {
		store.ngOnDestroy();
		jest.useRealTimers();
	});

	it('ignore une réponse d’envoi tardive sans changer la conversation courante', () => {
		const resolveConversation = jest.fn((conversationId: string) => conversationId);
		store.upload([new File(['x'], 'a.txt')], null, resolveConversation);

		store.reset();
		upload.next(uploaded(response('old', 'PENDING', [])));

		expect(resolveConversation).not.toHaveBeenCalled();
		expect(store.attachments()).toEqual([]);
	});

	describe('envoi', () => {
		it('affiche les fichiers en cours d’envoi, ignore la progression puis applique la réponse', () => {
			const resolveConversation = jest.fn(() => 'c1');
			const file = new File(['x'], 'a.pdf');

			store.upload([file], null, resolveConversation);
			expect(store.isUploading()).toBe(true);
			expect(conversationService.uploadAttachments).toHaveBeenCalledWith(null, file);

			upload.next({type: HttpEventType.UploadProgress, loaded: 1});
			expect(resolveConversation).not.toHaveBeenCalled();

			upload.next(uploaded(response('srv', 'PROCESSED', [dto(7, 'a.pdf', 'PROCESSED')])));

			expect(resolveConversation).toHaveBeenCalledWith('srv');
			expect(store.attachments()[0]).toEqual(expect.objectContaining({id: 7, status: 'PROCESSED', isUploading: false}));
			expect(notif.success).toHaveBeenCalledWith('attachment.process.success');
		});

		it('notifie un traitement en échec', () => {
			store.upload([new File(['x'], 'a.pdf')], null, () => 'c1');

			upload.next(uploaded(response('c1', 'FAILED', [dto(7, 'a.pdf', 'FAILED', 'UNSUPPORTED')])));

			expect(store.attachments()[0]).toEqual(expect.objectContaining({status: 'FAILED', errorCode: 'UNSUPPORTED'}));
			expect(notif.error).toHaveBeenCalledWith('attachment.process.error');
		});

		it('retire les fichiers refusés et notifie l’erreur', () => {
			store.upload([new File(['x'], 'a.pdf')], null, () => 'c1');

			upload.error(new HttpErrorResponse({status: 413}));

			expect(store.attachments()).toEqual([]);
			expect(notif.error).toHaveBeenCalled();
		});

		it('associe la conversation créée par l’envoi même si tous les fichiers ont été annulés dans la même vue', () => {
			const resolveConversation = jest.fn(() => 'c1');
			store.upload([new File(['x'], 'a.pdf')], null, resolveConversation);
			store.cancel(store.attachments()[0]);

			// La vue n'a pas changé : la conversation créée par le backend devient la conversation courante, pour
			// que la pièce jointe, si sa suppression échoue, reste associée à la bonne conversation.
			upload.next(uploaded(response('srv', 'PROCESSED', [dto(1, 'a.pdf', 'PROCESSED')])));

			expect(resolveConversation).toHaveBeenCalledWith('srv');
		});

		it('n’associe pas la conversation créée par l’envoi si la vue a changé avant la réponse, tous les fichiers étant annulés', () => {
			const resolveConversation = jest.fn(() => 'c1');
			store.upload([new File(['x'], 'a.pdf')], null, resolveConversation);
			store.cancel(store.attachments()[0]);

			store.reset();
			upload.next(uploaded(response('srv', 'PROCESSED', [dto(1, 'a.pdf', 'PROCESSED')])));

			expect(resolveConversation).not.toHaveBeenCalled();
		});
	});

	describe('suivi du traitement', () => {
		it('interroge le backend jusqu’à la fin du traitement', () => {
			const status = new Subject<AttachmentUploadResponse>();
			conversationService.getConversationAttachmentsStatus.mockReturnValue(status);
			store.upload([new File(['x'], 'a.pdf'), new File(['y'], 'b.pdf')], aChatTitle({conversationId: 'c1'}), id => id);

			upload.next(uploaded(response('c1', 'PENDING', [dto(1, 'a.pdf'), dto(2, 'b.pdf')])));
			jest.advanceTimersByTime(0); // déclenche la première interrogation (immédiate)
			status.next(response('c1', 'PENDING', [dto(1, 'a.pdf', 'PROCESSED'), dto(2, 'b.pdf')]));

			expect(conversationService.getConversationAttachmentsStatus).toHaveBeenCalledWith('c1');
			expect(states()).toEqual([
				['a.pdf', 'PROCESSED', false],
				['b.pdf', 'PENDING', true]
			]);
			expect(notif.success).not.toHaveBeenCalled();

			status.next(response('c1', 'PROCESSED', [dto(1, 'a.pdf', 'PROCESSED'), dto(2, 'b.pdf', 'PROCESSED')]));

			expect(store.isUploading()).toBe(false);
			expect(notif.success).toHaveBeenCalledWith('attachment.process.success');
		});

		it('reprend le suivi des pièces jointes en attente d’une conversation chargée', () => {
			conversationService.getConversationAttachmentsStatus.mockReturnValue(of(response('c1', 'PROCESSED', [dto(1, 'a.pdf', 'PROCESSED')])));

			store.load('c1', [dto(1, 'a.pdf'), dto(2, 'b.pdf', 'PROCESSED')]);
			expect(store.isUploading()).toBe(true);
			jest.advanceTimersByTime(0); // déclenche la première interrogation (immédiate)

			expect(states()).toEqual([
				['a.pdf', 'PROCESSED', false],
				['b.pdf', 'PROCESSED', false]
			]);
		});

		it('ne suit pas une conversation sans traitement en cours', () => {
			store.load('c1', [dto(1, 'a.pdf', 'PROCESSED')]);
			jest.advanceTimersByTime(SLOW_POLL_MS * 2);

			expect(conversationService.getConversationAttachmentsStatus).not.toHaveBeenCalled();
		});

		it('propose un rafraîchissement manuel après la dernière tentative', () => {
			conversationService.getConversationAttachmentsStatus.mockImplementation(() => of(response('c1', 'PENDING', [dto(1, 'a.pdf')])));
			store.load('c1', [dto(1, 'a.pdf')]);

			jest.advanceTimersByTime(TIMEOUT_MS);

			expect(store.pollingTimedOut()).toBe(true);
			expect(notif.warning).toHaveBeenCalledWith('attachment.process.timeout');

			store.refresh('c1');
			expect(store.pollingTimedOut()).toBe(false);
		});

		it('suspend le suivi au changement de conversation', () => {
			store.load('c1', [dto(1, 'a.pdf')]);

			store.suspend();
			jest.advanceTimersByTime(SLOW_POLL_MS * 2);

			expect(conversationService.getConversationAttachmentsStatus).not.toHaveBeenCalled();
			expect(store.attachments()).toHaveLength(1);
		});

		it('ne relance pas le suivi sans conversation', () => {
			store.refresh(undefined);
			jest.advanceTimersByTime(FAST_POLL_MS);

			expect(conversationService.getConversationAttachmentsStatus).not.toHaveBeenCalled();
		});
	});

	describe('pièces jointes envoyées (panneau Contenu)', () => {
		const sent = () => store.sent().map(a => a.id);
		const pending = () => store.pending().map(a => a.id);

		it('laisse au composer les pièces jointes rechargées en cours de traitement ou en échec', () => {
			store.load('c1', [dto(1, 'a.pdf', 'PROCESSED'), dto(2, 'b.pdf'), dto(3, 'c.pdf', 'FAILED')]);

			expect(sent()).toEqual([1]);
			expect(pending()).toEqual([2, 3]);
		});

		it('marque envoyées à la question les pièces jointes traitées du composer seulement', () => {
			store.load('c1', [dto(1, 'a.pdf', 'PROCESSED')]);
			store.upload([new File(['x'], 'b.pdf'), new File(['y'], 'c.pdf')], conversation, id => id);
			upload.next(uploaded(response('c1', 'FAILED', [dto(2, 'b.pdf', 'PROCESSED'), dto(3, 'c.pdf', 'FAILED')])));

			expect(store.markSent()).toEqual([2]);

			expect(sent()).toEqual([1, 2]);
			expect(pending()).toEqual([3]);

			store.restorePending([2]);
			expect(sent()).toEqual([1]);
			expect(pending()).toEqual([2, 3]);
		});

		it('garde envoyées les pièces jointes ajoutées par ZIA quand la conversation est rechargée', () => {
			conversationService.getConversationAttachmentsStatus.mockReturnValue(of(response('c1', 'PENDING', [dto(1, 'a.pdf', 'PROCESSED'), dto(2, 'a_de.pdf')])));
			store.load('c1', [dto(1, 'a.pdf', 'PROCESSED')]);
			store.sync('c1');

			store.load('c2', []);
			store.load('c1', [dto(1, 'a.pdf', 'PROCESSED'), dto(2, 'a_de.pdf', 'FAILED')]);

			expect(sent()).toEqual([1, 2]);
		});

		it('ne réintroduit pas une pièce jointe supprimée pendant une relecture', () => {
			const status = new Subject<AttachmentUploadResponse>();
			conversationService.getConversationAttachmentsStatus.mockReturnValue(status);
			store.load('c1', [dto(1, 'a.pdf', 'PROCESSED')]);
			store.sync('c1');

			store.remove(1);
			status.next(response('c1', 'PROCESSED', [dto(1, 'a.pdf', 'PROCESSED'), dto(2, 'a_de.pdf', 'PROCESSED')]));

			expect(store.attachments().map(attachment => attachment.id)).toEqual([2]);
		});

		it('n’empêche pas l’envoi d’une question pendant le traitement d’une pièce jointe ajoutée par ZIA', () => {
			conversationService.getConversationAttachmentsStatus.mockReturnValue(of(response('c1', 'PENDING', [dto(1, 'a.pdf', 'PROCESSED'), dto(2, 'a_de.pdf')])));
			store.load('c1', [dto(1, 'a.pdf', 'PROCESSED')]);

			store.sync('c1');

			expect(sent()).toEqual([1, 2]);
			expect(store.isUploading()).toBe(false);
			conversationService.getConversationAttachmentsStatus.mockReturnValue(
				of(response('c1', 'PROCESSED', [dto(1, 'a.pdf', 'PROCESSED'), dto(2, 'a_de.pdf', 'PROCESSED')]))
			);
			jest.advanceTimersByTime(0);
			expect(store.sent()[1]).toEqual(expect.objectContaining({status: 'PROCESSED', isUploading: false}));
		});

		it('ajoute seulement les pièces jointes inconnues de la conversation affichée', () => {
			conversationService.getConversationAttachmentsStatus.mockReturnValue(of(response('c1', 'PROCESSED', [dto(1, 'a.pdf', 'PROCESSED')])));
			store.load('c1', [dto(1, 'a.pdf', 'PROCESSED')]);

			store.sync('c1');
			store.sync('c2');
			store.sync(undefined);

			expect(conversationService.getConversationAttachmentsStatus).toHaveBeenCalledTimes(1);
			expect(sent()).toEqual([1]);
			jest.advanceTimersByTime(SLOW_POLL_MS * 2);
			expect(conversationService.getConversationAttachmentsStatus).toHaveBeenCalledTimes(1);
		});

		it('ignore une relecture tardive ou en échec', () => {
			const status = new Subject<AttachmentUploadResponse>();
			conversationService.getConversationAttachmentsStatus.mockReturnValue(status);
			store.load('c1', []);
			store.sync('c1');
			store.load('c2', []);

			status.next(response('c1', 'PROCESSED', [dto(1, 'a_de.pdf', 'PROCESSED')]));
			expect(store.attachments()).toEqual([]);

			conversationService.getConversationAttachmentsStatus.mockReturnValue(throwError(() => new HttpErrorResponse({status: 500})));
			store.sync('c2');
			expect(store.attachments()).toEqual([]);
		});

		it('relit à nouveau après un échec, un nombre limité de fois', () => {
			conversationService.getConversationAttachmentsStatus.mockReturnValue(throwError(() => new HttpErrorResponse({status: 500})));
			store.load('c1', []);

			store.sync('c1');
			jest.advanceTimersByTime(ATTACHMENT_SYNC_RETRY_MS);
			expect(conversationService.getConversationAttachmentsStatus).toHaveBeenCalledTimes(2);

			conversationService.getConversationAttachmentsStatus.mockReturnValue(of(response('c1', 'PROCESSED', [dto(1, 'a_de.pdf', 'PROCESSED')])));
			jest.advanceTimersByTime(ATTACHMENT_SYNC_RETRY_MS);
			expect(sent()).toEqual([1]);

			conversationService.getConversationAttachmentsStatus.mockClear();
			conversationService.getConversationAttachmentsStatus.mockReturnValue(throwError(() => new HttpErrorResponse({status: 500})));
			store.sync('c1');
			jest.advanceTimersByTime(ATTACHMENT_SYNC_RETRY_MS * 10);
			expect(conversationService.getConversationAttachmentsStatus).toHaveBeenCalledTimes(6);
		});

		it('attend la fin d’un envoi en cours pour ne pas importer deux fois la pièce jointe envoyée', () => {
			store.load('c1', []);
			store.upload([new File(['x'], 'a.pdf')], conversation, () => 'c1');

			store.sync('c1');
			jest.advanceTimersByTime(ATTACHMENT_SYNC_RETRY_MS * 10);
			expect(conversationService.getConversationAttachmentsStatus).not.toHaveBeenCalled();

			upload.next(uploaded(response('c1', 'PROCESSED', [dto(7, 'a.pdf', 'PROCESSED')])));
			conversationService.getConversationAttachmentsStatus.mockReturnValue(
				of(response('c1', 'PROCESSED', [dto(7, 'a.pdf', 'PROCESSED'), dto(8, 'a_de.pdf', 'PROCESSED')]))
			);
			jest.advanceTimersByTime(ATTACHMENT_SYNC_RETRY_MS);

			expect(store.attachments().map(attachment => attachment.id)).toEqual([7, 8]);
		});

		it('abandonne la relecture prévue au changement de conversation', () => {
			conversationService.getConversationAttachmentsStatus.mockReturnValue(throwError(() => new HttpErrorResponse({status: 500})));
			store.load('c1', []);
			store.sync('c1');

			store.reset();
			jest.advanceTimersByTime(ATTACHMENT_SYNC_RETRY_MS * 10);

			expect(conversationService.getConversationAttachmentsStatus).toHaveBeenCalledTimes(1);
		});
	});

	describe('nouvel essai', () => {
		const failed = () => {
			const file = new File(['x'], 'a.pdf');
			store.upload([file], conversation, () => 'c1');
			upload.next(uploaded(response('c1', 'FAILED', [dto(1, 'a.pdf', 'FAILED')])));
			return store.attachments()[0];
		};

		it('renvoie le fichier et applique le nouveau statut', () => {
			const attachment = failed();
			const retry = new Subject<unknown>();
			conversationService.uploadAttachments.mockReturnValue(retry);

			store.retry(attachment, conversation);
			expect(states()).toEqual([['a.pdf', 'PENDING', true]]);

			retry.next(uploaded(response('c1', 'PROCESSED', [dto(2, 'a.pdf', 'PROCESSED')])));
			expect(store.attachments()[0]).toEqual(expect.objectContaining({id: 2, status: 'PROCESSED'}));
		});

		it('repasse en échec avec le code d’erreur', () => {
			const attachment = failed();
			conversationService.uploadAttachments.mockReturnValue(throwError(() => new HttpErrorResponse({status: 400, error: {code: 'TOO_LARGE'}})));

			store.retry(attachment, conversation);

			expect(store.attachments()[0]).toEqual(expect.objectContaining({status: 'FAILED', isUploading: false}));
			expect(notif.error).toHaveBeenCalledTimes(2);
		});

		it('retarde la relecture des pièces jointes ajoutées par ZIA jusqu’à la réponse du nouvel essai', () => {
			const attachment = failed();
			const retry = new Subject<unknown>();
			conversationService.uploadAttachments.mockReturnValue(retry);
			store.retry(attachment, conversation);

			store.sync('c1');
			jest.advanceTimersByTime(ATTACHMENT_SYNC_RETRY_MS);
			expect(conversationService.getConversationAttachmentsStatus).not.toHaveBeenCalled();

			retry.next(uploaded(response('c1', 'PROCESSED', [dto(2, 'a.pdf', 'PROCESSED')])));
			conversationService.getConversationAttachmentsStatus.mockReturnValue(of(response('c1', 'PROCESSED', [dto(2, 'a.pdf', 'PROCESSED')])));
			jest.advanceTimersByTime(ATTACHMENT_SYNC_RETRY_MS);
			expect(store.attachments().map(item => item.id)).toEqual([2]);
		});

		it('exige le fichier local et une conversation', () => {
			store.retry({fileName: 'a.pdf', status: 'FAILED'}, conversation);
			store.retry(failed(), null);

			expect(conversationService.uploadAttachments).toHaveBeenCalledTimes(1);
		});
	});

	describe('annulation pendant l’envoi', () => {
		it('garde la pièce jointe affichée sans interrompre la requête, puis supprime celle créée par le serveur', () => {
			store.upload([new File(['x'], 'a.pdf')], conversation, () => 'c1');

			store.cancel(store.attachments()[0]);

			// La requête n'est pas interrompue : le serveur a pu enregistrer le fichier.
			expect(upload.observed).toBe(true);
			expect(store.attachments()).toEqual([expect.objectContaining({fileName: 'a.pdf', isCancelling: true})]);
			expect(conversationService.deleteAttachment).not.toHaveBeenCalled();
			expect(store.isUploading()).toBe(true);

			upload.next(uploaded(response('c1', 'PROCESSED', [dto(1, 'a.pdf', 'PROCESSED')])));

			expect(conversationService.deleteAttachment).toHaveBeenCalledWith(1);
			expect(store.attachments()).toEqual([]);
			expect(store.isUploading()).toBe(false);
			expect(notif.success).not.toHaveBeenCalled();
			expect(notif.error).not.toHaveBeenCalled();
		});

		it('bloque l’envoi d’une question jusqu’à la confirmation de la suppression', () => {
			const deletion = new Subject<void>();
			conversationService.deleteAttachment.mockReturnValue(deletion);
			store.upload([new File(['x'], 'a.pdf')], conversation, () => 'c1');
			store.cancel(store.attachments()[0]);

			upload.next(uploaded(response('c1', 'PROCESSED', [dto(1, 'a.pdf', 'PROCESSED')])));

			// Statut PROCESSED reçu, mais l'annulation n'est pas confirmée.
			expect(store.attachments()).toEqual([expect.objectContaining({id: 1, isCancelling: true})]);
			expect(store.isUploading()).toBe(true);

			deletion.next();
			expect(store.attachments()).toEqual([]);
			expect(store.isUploading()).toBe(false);
		});

		it('ne suit pas le traitement d’une pièce jointe en cours d’annulation, mais le reprend si sa suppression échoue', () => {
			const deletion = new Subject<void>();
			conversationService.deleteAttachment.mockReturnValue(deletion);
			conversationService.getConversationAttachmentsStatus.mockReturnValue(of(response('c1', 'PENDING', [dto(7, 'a.pdf')])));
			store.upload([new File(['x'], 'a.pdf')], conversation, () => 'c1');
			store.cancel(store.attachments()[0]);

			upload.next(uploaded(response('c1', 'PENDING', [dto(7, 'a.pdf')])));
			jest.advanceTimersByTime(FAST_POLL_MS * 2);
			expect(conversationService.getConversationAttachmentsStatus).not.toHaveBeenCalled();

			deletion.error(new HttpErrorResponse({status: 500}));
			jest.advanceTimersByTime(0);
			expect(conversationService.getConversationAttachmentsStatus).toHaveBeenCalledWith('c1');
		});

		it('retire sans notification la pièce jointe annulée dont l’envoi échoue', () => {
			store.upload([new File(['x'], 'a.pdf')], conversation, () => 'c1');
			store.cancel(store.attachments()[0]);

			upload.error(new HttpErrorResponse({status: 500}));

			expect(conversationService.deleteAttachment).not.toHaveBeenCalled();
			expect(store.attachments()).toEqual([]);
			expect(store.isUploading()).toBe(false);
			expect(notif.error).not.toHaveBeenCalled();
		});

		it('retire la pièce jointe annulée que le serveur n’a pas créée', () => {
			store.upload([new File(['x'], 'a.pdf')], conversation, () => 'c1');
			store.cancel(store.attachments()[0]);

			upload.next(uploaded(response('c1', 'PROCESSED', [])));

			expect(conversationService.deleteAttachment).not.toHaveBeenCalled();
			expect(store.attachments()).toEqual([]);
			expect(store.isUploading()).toBe(false);
		});

		it('n’annule que le fichier concerné dans un envoi groupé', () => {
			const fileA = new File(['x'], 'a.pdf');
			const fileB = new File(['y'], 'b.pdf');
			store.upload([fileA, fileB], conversation, () => 'c1');

			store.cancel(store.attachments().find(a => a.fileName === 'a.pdf'));
			upload.next(uploaded(response('c1', 'PROCESSED', [dto(1, 'a.pdf', 'PROCESSED'), dto(2, 'b.pdf', 'PROCESSED')])));

			expect(conversationService.deleteAttachment).toHaveBeenCalledTimes(1);
			expect(conversationService.deleteAttachment).toHaveBeenCalledWith(1);
			expect(store.attachments()).toEqual([expect.objectContaining({fileName: 'b.pdf', id: 2, status: 'PROCESSED'})]);
			expect(notif.success).toHaveBeenCalledWith('attachment.process.success');
		});

		it('ne confond pas l’envoi annulé avec un nouvel envoi du même nom de fichier', () => {
			store.upload([new File(['x'], 'a.pdf')], conversation, () => 'c1');
			store.cancel(store.attachments()[0]);
			const upload2 = new Subject<unknown>();
			conversationService.uploadAttachments.mockReturnValueOnce(upload2);
			store.upload([new File(['y'], 'a.pdf')], conversation, () => 'c1');

			upload2.next(uploaded(response('c1', 'PROCESSED', [dto(2, 'a.pdf', 'PROCESSED')])));
			upload.next(uploaded(response('c1', 'PROCESSED', [dto(1, 'a.pdf', 'PROCESSED')])));

			expect(conversationService.deleteAttachment).toHaveBeenCalledTimes(1);
			expect(conversationService.deleteAttachment).toHaveBeenCalledWith(1);
			expect(store.attachments()).toEqual([expect.objectContaining({fileName: 'a.pdf', id: 2, status: 'PROCESSED'})]);
			expect(store.attachments()[0].isCancelling).toBeFalsy();
		});

		it('rétablit la pièce jointe et poursuit son suivi si sa suppression échoue', () => {
			conversationService.deleteAttachment.mockReturnValue(throwError(() => new HttpErrorResponse({status: 500})));
			conversationService.getConversationAttachmentsStatus.mockReturnValue(of(response('c1', 'PENDING', [dto(7, 'a.pdf')])));
			store.upload([new File(['x'], 'a.pdf')], conversation, () => 'c1');
			store.cancel(store.attachments()[0]);

			upload.next(uploaded(response('c1', 'PENDING', [dto(7, 'a.pdf')])));

			expect(notif.error).toHaveBeenCalledWith('attachment.cancel.error');
			expect(store.attachments()).toEqual([expect.objectContaining({id: 7, status: 'PENDING', isUploading: true, isCancelling: false})]);
			jest.advanceTimersByTime(0);
			expect(conversationService.getConversationAttachmentsStatus).toHaveBeenCalledWith('c1');
		});

		it('ignore un second clic', () => {
			store.upload([new File(['x'], 'a.pdf')], conversation, () => 'c1');
			const attachment = store.attachments()[0];

			store.cancel(attachment);
			store.cancel(attachment);
			upload.next(uploaded(response('c1', 'PROCESSED', [dto(1, 'a.pdf', 'PROCESSED')])));

			expect(conversationService.deleteAttachment).toHaveBeenCalledTimes(1);
		});
	});

	describe('annulation pendant le traitement côté serveur', () => {
		const processing = () => {
			store.upload([new File(['x'], 'a.pdf')], conversation, () => 'c1');
			upload.next(uploaded(response('c1', 'PENDING', [dto(7, 'a.pdf')])));
			return store.attachments()[0];
		};

		it('supprime la pièce jointe, la retire une fois la suppression confirmée et arrête le suivi', () => {
			const deletion = new Subject<void>();
			conversationService.deleteAttachment.mockReturnValue(deletion);
			conversationService.getConversationAttachmentsStatus.mockReturnValue(of(response('c1', 'PENDING', [dto(7, 'a.pdf')])));

			store.cancel(processing());

			expect(conversationService.deleteAttachment).toHaveBeenCalledWith(7);
			expect(store.attachments()).toEqual([expect.objectContaining({id: 7, isCancelling: true})]);
			expect(store.isUploading()).toBe(true);

			deletion.next();
			expect(store.attachments()).toEqual([]);
			expect(store.isUploading()).toBe(false);

			conversationService.getConversationAttachmentsStatus.mockClear();
			jest.advanceTimersByTime(FAST_POLL_MS * 2);
			expect(conversationService.getConversationAttachmentsStatus).not.toHaveBeenCalled();
		});

		it('ignore la réponse tardive d’une interrogation déjà en cours', () => {
			const status = new Subject<AttachmentUploadResponse>();
			conversationService.getConversationAttachmentsStatus.mockReturnValue(status);
			const attachment = processing();
			jest.advanceTimersByTime(FAST_POLL_MS);

			store.cancel(attachment);
			status.next(response('c1', 'PROCESSED', [dto(7, 'a.pdf', 'PROCESSED')]));

			expect(notif.success).not.toHaveBeenCalled();
			expect(store.attachments()).toEqual([]);
		});

		it('garde son statut pendant la suppression : une interrogation ne réactive ni l’envoi ni le nouvel essai', () => {
			const deletion = new Subject<void>();
			conversationService.deleteAttachment.mockReturnValue(deletion);
			const status = new Subject<AttachmentUploadResponse>();
			conversationService.getConversationAttachmentsStatus.mockReturnValue(status);
			const attachment = processing();
			jest.advanceTimersByTime(FAST_POLL_MS);

			store.cancel(attachment);
			status.next(response('c1', 'FAILED', [dto(7, 'a.pdf', 'FAILED')]));

			expect(store.attachments()).toEqual([expect.objectContaining({id: 7, status: 'PENDING', isCancelling: true})]);
			expect(store.isUploading()).toBe(true);
		});

		it('notifie l’échec de la suppression, rétablit la pièce jointe et ignore un second clic', () => {
			const deletion = new Subject<void>();
			conversationService.deleteAttachment.mockReturnValue(deletion);
			store.load('c1', [dto(7, 'a.pdf', 'PROCESSED')]);
			const attachment = store.attachments()[0];

			store.cancel(attachment);
			store.cancel(attachment);
			expect(conversationService.deleteAttachment).toHaveBeenCalledTimes(1);

			deletion.error(new HttpErrorResponse({status: 500}));

			expect(notif.error).toHaveBeenCalledWith('attachment.cancel.error');
			expect(store.attachments()).toEqual([expect.objectContaining({id: 7, isCancelling: false})]);
			expect(store.isUploading()).toBe(false);
		});
	});

	describe('annulation d’un nouvel essai', () => {
		const retrying = () => {
			store.upload([new File(['x'], 'a.pdf')], conversation, () => 'c1');
			upload.next(uploaded(response('c1', 'FAILED', [dto(7, 'a.pdf', 'FAILED', 'EMBEDDING_TIMEOUT')])));
			const retry = new Subject<unknown>();
			conversationService.uploadAttachments.mockReturnValue(retry);
			store.retry(store.attachments()[0], conversation);
			notif.error.mockClear();
			return retry;
		};

		it('supprime l’enregistrement créé par le nouvel essai', () => {
			const retry = retrying();

			store.cancel(store.attachments()[0]);
			expect(conversationService.deleteAttachment).not.toHaveBeenCalled();

			retry.next(uploaded(response('c1', 'PROCESSED', [dto(8, 'a.pdf', 'PROCESSED')])));

			expect(conversationService.deleteAttachment).toHaveBeenCalledWith(8);
			expect(store.attachments()).toEqual([]);
			expect(store.isUploading()).toBe(false);
		});

		it('rétablit l’échec précédent, sans notification, si le nouvel essai échoue', () => {
			const retry = retrying();
			store.cancel(store.attachments()[0]);

			retry.error(new HttpErrorResponse({status: 500}));

			expect(conversationService.deleteAttachment).not.toHaveBeenCalled();
			expect(notif.error).not.toHaveBeenCalled();
			expect(store.attachments()).toEqual([
				expect.objectContaining({id: 7, status: 'FAILED', errorCode: 'EMBEDDING_TIMEOUT', isUploading: false, isCancelling: false})
			]);
			expect(store.isUploading()).toBe(false);
		});
	});

	describe('changement de vue pendant une annulation', () => {
		it('nouvelle conversation : ne bloque plus l’envoi, mais supprime encore la pièce jointe à la réponse tardive', () => {
			const resolveConversation = jest.fn(() => 'c1');
			store.upload([new File(['x'], 'a.pdf')], null, resolveConversation);
			store.cancel(store.attachments()[0]);

			store.reset();
			expect(store.isUploading()).toBe(false);
			expect(upload.observed).toBe(true);

			upload.next(uploaded(response('srv', 'PROCESSED', [dto(1, 'a.pdf', 'PROCESSED')])));

			expect(conversationService.deleteAttachment).toHaveBeenCalledWith(1);
			expect(resolveConversation).not.toHaveBeenCalled();
			expect(store.attachments()).toEqual([]);
		});

		it('conversation sélectionnée : un échec tardif de la suppression ne touche pas la nouvelle vue', () => {
			conversationService.deleteAttachment.mockReturnValue(throwError(() => new HttpErrorResponse({status: 500})));
			conversationService.getConversationAttachmentsStatus.mockReturnValue(of(response('c1', 'PENDING', [dto(7, 'a.pdf')])));
			const resolveConversation = jest.fn(() => 'c1');
			store.upload([new File(['x'], 'a.pdf')], null, resolveConversation);
			store.cancel(store.attachments()[0]);

			store.suspend();
			store.load('c2', [dto(9, 'b.pdf', 'PROCESSED')]);
			expect(store.isUploading()).toBe(false);

			upload.next(uploaded(response('c1', 'PENDING', [dto(7, 'a.pdf')])));
			jest.advanceTimersByTime(FAST_POLL_MS * 2);

			expect(conversationService.deleteAttachment).toHaveBeenCalledWith(7);
			expect(resolveConversation).not.toHaveBeenCalled();
			expect(notif.error).not.toHaveBeenCalled();
			expect(store.attachments()).toEqual([expect.objectContaining({id: 9, fileName: 'b.pdf'})]);
			expect(conversationService.getConversationAttachmentsStatus).not.toHaveBeenCalled();
		});

		it('suppression par identifiant en cours : un échec après le changement de vue n’est pas signalé', () => {
			const deletion = new Subject<void>();
			conversationService.deleteAttachment.mockReturnValue(deletion);
			store.load('c1', [dto(7, 'a.pdf', 'PROCESSED')]);
			store.cancel(store.attachments()[0]);

			store.reset();
			expect(store.isUploading()).toBe(false);
			deletion.error(new HttpErrorResponse({status: 500}));

			expect(notif.error).not.toHaveBeenCalled();
			expect(store.attachments()).toEqual([]);
		});
	});

	describe('conversation rechargée pendant une annulation', () => {
		let deletion: Subject<void>;

		beforeEach(() => {
			deletion = new Subject<void>();
			conversationService.deleteAttachment.mockReturnValue(deletion);
			conversationService.getConversationAttachmentsStatus.mockReturnValue(of(response('c1', 'PENDING', [dto(7, 'a.pdf')])));
		});

		const cancelThenReload = (reloaded: AttachmentDTO[]) => {
			store.load('c1', [dto(7, 'a.pdf')]);
			store.cancel(store.attachments()[0]);
			store.suspend();
			store.load('c2', []);
			store.suspend();
			conversationService.getConversationAttachmentsStatus.mockClear();
			store.load('c1', reloaded);
		};

		it('rétablit l’annulation, même traitée côté serveur, et bloque l’envoi jusqu’à la fin de la suppression', () => {
			cancelThenReload([dto(7, 'a.pdf', 'PROCESSED'), dto(8, 'b.pdf', 'PROCESSED')]);

			expect(store.attachments()).toEqual([
				expect.objectContaining({id: 7, status: 'PROCESSED', isCancelling: true}),
				expect.objectContaining({id: 8, isCancelling: false})
			]);
			expect(store.isUploading()).toBe(true);

			deletion.next();

			expect(store.attachments().map(a => a.id)).toEqual([8]);
			expect(store.isUploading()).toBe(false);
		});

		it('ne suit pas le traitement d’une pièce jointe rechargée en cours d’annulation', () => {
			cancelThenReload([dto(7, 'a.pdf')]);
			jest.advanceTimersByTime(FAST_POLL_MS * 2);

			expect(conversationService.getConversationAttachmentsStatus).not.toHaveBeenCalled();
		});

		it('rétablit la pièce jointe rechargée et reprend son suivi si la suppression échoue', () => {
			cancelThenReload([dto(7, 'a.pdf')]);

			deletion.error(new HttpErrorResponse({status: 500}));

			expect(notif.error).toHaveBeenCalledWith('attachment.cancel.error');
			expect(store.attachments()).toEqual([expect.objectContaining({id: 7, isCancelling: false})]);
			jest.advanceTimersByTime(FAST_POLL_MS);
			expect(conversationService.getConversationAttachmentsStatus).toHaveBeenCalledWith('c1');
		});

		it('reprend le suivi si la suppression échoue après une erreur du suivi d’une autre pièce jointe', () => {
			conversationService.getConversationAttachmentsStatus.mockReturnValue(throwError(() => new HttpErrorResponse({status: 503})));
			store.load('c1', [dto(7, 'a.pdf'), dto(8, 'b.pdf')]);
			store.cancel(store.attachments()[0]);
			jest.advanceTimersByTime(FAST_POLL_MS);
			expect(conversationService.getConversationAttachmentsStatus).toHaveBeenCalledTimes(1);

			conversationService.getConversationAttachmentsStatus.mockReset();
			conversationService.getConversationAttachmentsStatus.mockReturnValue(of(response('c1', 'PENDING', [dto(7, 'a.pdf'), dto(8, 'b.pdf')])));
			deletion.error(new HttpErrorResponse({status: 500}));
			jest.advanceTimersByTime(FAST_POLL_MS);

			expect(store.attachments()).toEqual([expect.objectContaining({id: 7, isCancelling: false}), expect.objectContaining({id: 8})]);
			expect(conversationService.getConversationAttachmentsStatus).toHaveBeenCalledWith('c1');
		});

		it('n’affiche plus d’annulation une fois la suppression terminée', () => {
			store.load('c1', [dto(7, 'a.pdf', 'PROCESSED')]);
			store.cancel(store.attachments()[0]);
			deletion.error(new HttpErrorResponse({status: 500}));

			store.load('c1', [dto(7, 'a.pdf', 'PROCESSED')]);

			expect(store.attachments()).toEqual([expect.objectContaining({id: 7, isCancelling: false})]);
			expect(store.isUploading()).toBe(false);
		});

		it('ne marque pas une pièce jointe de même identifiant dans une autre conversation', () => {
			cancelThenReload([]);
			store.load('c2', [dto(7, 'a.pdf', 'PROCESSED')]);

			expect(store.attachments()).toEqual([expect.objectContaining({id: 7, isCancelling: false})]);
		});

		it('annulée pendant l’envoi : la réponse tardive marque la pièce jointe rechargée en cours d’annulation', () => {
			store.load('c1', []);
			store.upload([new File(['x'], 'a.pdf')], conversation, () => 'c1');
			store.cancel(store.attachments()[0]);
			store.suspend();
			store.load('c1', [dto(7, 'a.pdf', 'PROCESSED')]);

			upload.next(uploaded(response('c1', 'PROCESSED', [dto(7, 'a.pdf', 'PROCESSED')])));

			expect(conversationService.deleteAttachment).toHaveBeenCalledWith(7);
			expect(store.attachments()).toEqual([expect.objectContaining({id: 7, isCancelling: true})]);
			expect(store.isUploading()).toBe(true);

			deletion.next();
			expect(store.attachments()).toEqual([]);
		});
	});

	describe('page détruite', () => {
		it('envoi en cours : la réponse tardive ne change pas la conversation et ne relance ni suivi ni notification', () => {
			conversationService.getConversationAttachmentsStatus.mockReturnValue(of(response('c1', 'PROCESSED', [dto(1, 'a.pdf', 'PROCESSED')])));
			const resolveConversation = jest.fn(() => 'c1');
			store.upload([new File(['x'], 'a.pdf')], conversation, resolveConversation);

			store.ngOnDestroy();
			upload.next(uploaded(response('c1', 'PENDING', [dto(1, 'a.pdf')])));
			jest.advanceTimersByTime(FAST_POLL_MS * 2);

			expect(resolveConversation).not.toHaveBeenCalled();
			expect(conversationService.getConversationAttachmentsStatus).not.toHaveBeenCalled();
			expect(notif.success).not.toHaveBeenCalled();
		});

		it('envoi annulé : la pièce jointe créée par le serveur est encore supprimée', () => {
			store.upload([new File(['x'], 'a.pdf')], conversation, () => 'c1');
			store.cancel(store.attachments()[0]);

			store.ngOnDestroy();
			upload.next(uploaded(response('c1', 'PENDING', [dto(1, 'a.pdf')])));

			expect(conversationService.deleteAttachment).toHaveBeenCalledWith(1);
		});

		it('suppression en cours : un échec tardif ne notifie pas et ne relance pas le suivi', () => {
			const deletion = new Subject<void>();
			conversationService.deleteAttachment.mockReturnValue(deletion);
			conversationService.getConversationAttachmentsStatus.mockReturnValue(of(response('c1', 'PENDING', [dto(7, 'a.pdf'), dto(8, 'b.pdf')])));
			store.load('c1', [dto(7, 'a.pdf'), dto(8, 'b.pdf')]);
			store.cancel(store.attachments()[0]);

			store.ngOnDestroy();
			conversationService.getConversationAttachmentsStatus.mockClear();
			deletion.error(new HttpErrorResponse({status: 500}));
			jest.advanceTimersByTime(FAST_POLL_MS * 2);

			expect(notif.error).not.toHaveBeenCalled();
			expect(conversationService.getConversationAttachmentsStatus).not.toHaveBeenCalled();
		});
	});

	it('supprime une pièce jointe', () => {
		store.load('c1', [dto(1, 'a.pdf', 'PROCESSED'), dto(2, 'b.pdf', 'PROCESSED')]);

		store.remove(1);

		expect(conversationService.deleteAttachment).toHaveBeenCalledWith(1);
		expect(store.attachments().map(a => a.id)).toEqual([2]);
		expect(notif.success).toHaveBeenCalledWith('attachment.delete.success');
	});

	describe('téléchargement', () => {
		let click: jest.SpyInstance;

		beforeEach(() => {
			globalThis.URL.createObjectURL = jest.fn(() => 'blob:x');
			globalThis.URL.revokeObjectURL = jest.fn();
			click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
		});

		afterEach(() => click.mockRestore());

		it('enregistre le fichier sous son nom', () => {
			conversationService.downloadAttachment.mockReturnValue(of(new Blob(['x'])));

			store.download({id: 1, fileName: 'a.pdf', status: 'PROCESSED'}, 'c1');

			expect(conversationService.downloadAttachment).toHaveBeenCalledWith('c1', 1);
			expect(click).toHaveBeenCalled();
			expect(globalThis.URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');
		});

		it('notifie un échec', () => {
			conversationService.downloadAttachment.mockReturnValue(throwError(() => new Error('KO')));

			store.download({id: 1, fileName: 'a.pdf', status: 'PROCESSED'}, 'c1');

			expect(notif.error).toHaveBeenCalledWith('attachment.download.error');
		});

		it.each([
			['sans identifiant', {fileName: 'a.pdf', status: 'PENDING' as const}, 'c1'],
			['en cours d’envoi', {id: 1, fileName: 'a.pdf', status: 'PENDING' as const, isUploading: true}, 'c1'],
			['sans conversation', {id: 1, fileName: 'a.pdf', status: 'PROCESSED' as const}, undefined]
		])('ne télécharge rien %s', (_, attachment, conversationId) => {
			store.download(attachment, conversationId);

			expect(conversationService.downloadAttachment).not.toHaveBeenCalled();
		});
	});
});
