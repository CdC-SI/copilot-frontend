import {HttpErrorResponse} from '@angular/common/http';
import {TestBed} from '@angular/core/testing';
import {Subject, of, throwError} from 'rxjs';
import {ChatMessage, ChatMessageSource} from '../shared/model/chat-message';
import {ChatStreamEvent} from '../shared/model/chat-stream-event';
import {ConversationService} from '../shared/services/conversation.service';
import {DynamicFormService} from '../shared/services/dynamic-form.service';
import {RagService} from '../shared/services/rag.service';
import {StreamHttpError} from '../shared/services/sse-client.service';
import {TaskService} from '../shared/services/task.service';
import {NotificationMock, notificationMock, provideNotificationMock, provideTranslateStub} from '../../testing/angular';
import {streamEvents as ev} from '../../testing/stream-events';
import {ChatGenerationStore, RESUME_DELAYS_MS, STOP_TIMEOUT_MS, StreamingCallbacks, StreamingTarget} from './chat-generation.store';
import {ChatConversationManagerService, ChatSuggestionService} from './services';
import {ArtifactsStore} from './artifacts/artifacts.store';

describe('ChatGenerationStore', () => {
	let store: ChatGenerationStore;
	let manager: ChatConversationManagerService;
	let stream: Subject<ChatStreamEvent>;
	let ragService: {process: jest.Mock; resume: jest.Mock};
	let conversationService: {stopGeneration: jest.Mock; decideToolApproval: jest.Mock; getConversation: jest.Mock; mailDraft: jest.Mock};
	let notif: NotificationMock;
	let taskService: {launched: jest.Mock};
	let artifacts: {changed: jest.Mock; refresh: jest.Mock};

	const CONVERSATION = 'c1';
	const emit = (...events: ChatStreamEvent[]): void => {
		events.forEach(event => stream.next(event));
		jest.advanceTimersByTime(20);
	};

	/** Paire question/réponse vide dans la conversation, puis démarrage de la génération. */
	const start = (callbacks: StreamingCallbacks = {}): StreamingTarget => {
		const question = manager.addMessage(CONVERSATION, ChatMessageSource.USER, 'Question');
		const answer = manager.addMessage(CONVERSATION, ChatMessageSource.LLM, '', false, false);
		const target = {conversationId: CONVERSATION, questionId: question.clientId, answerId: answer.clientId};
		store.start(target, {query: 'Question', conversationId: CONVERSATION}, callbacks);
		return target;
	};
	const answerOf = (target: StreamingTarget): ChatMessage => manager.find(CONVERSATION, target.answerId);
	/** Le flux et chacune de ses reprises (T6) se terminent sans `done` : les tentatives sont épuisées. */
	const cutUntilGivingUp = (cut: () => void = () => stream.complete()): void => {
		cut();
		RESUME_DELAYS_MS.forEach(delay => {
			jest.advanceTimersByTime(delay);
			cut();
		});
	};

	beforeEach(() => {
		jest.useFakeTimers();
		const next = () => (stream = new Subject<ChatStreamEvent>());
		ragService = {process: jest.fn(next), resume: jest.fn(next)};
		conversationService = {
			stopGeneration: jest.fn(() => of(undefined)),
			decideToolApproval: jest.fn(() => of(undefined)),
			getConversation: jest.fn(),
			mailDraft: jest.fn(() => of(new Blob(['eml'])))
		};
		notif = notificationMock();
		taskService = {launched: jest.fn()};
		artifacts = {changed: jest.fn(), refresh: jest.fn()};
		TestBed.configureTestingModule({
			providers: [
				ChatGenerationStore,
				{provide: RagService, useValue: ragService},
				{provide: ConversationService, useValue: conversationService},
				{provide: TaskService, useValue: taskService},
				{provide: ArtifactsStore, useValue: artifacts},
				{provide: DynamicFormService, useValue: {}},
				provideTranslateStub(),
				provideNotificationMock(notif)
			]
		});
		store = TestBed.inject(ChatGenerationStore);
		manager = TestBed.inject(ChatConversationManagerService);
		manager.clearConversation(CONVERSATION);
	});

	afterEach(() => jest.useRealTimers());

	it('retire les paramètres vides de la requête', () => {
		manager.addMessage(CONVERSATION, ChatMessageSource.LLM, '', false, false);
		store.start(
			{conversationId: CONVERSATION, questionId: 'q', answerId: 'a'},
			{query: 'Q', conversationId: CONVERSATION, workspace: '', replaceMessageId: null}
		);

		expect(ragService.process).toHaveBeenCalledWith({query: 'Q', conversationId: CONVERSATION});
	});

	it('affiche le workspace utilisé sous la question et ajoute les suggestions de la réponse', () => {
		const updated = jest.fn();
		const target = start({updated});

		emit(ev.start('g1'), ev.workspace('AVS'), ev.suggestion('ii-salary'), ev.text('Réponse'));

		expect(manager.find(CONVERSATION, target.questionId).workspace).toBe('AVS');
		expect(TestBed.inject(ChatSuggestionService).getSpecificSuggestions()).toEqual([{text: 'action_suggestions.ii-salary', action: 'ii-salary'}]);
		expect(updated).toHaveBeenCalledTimes(1);
	});

	it('signale à « Mes tâches » chaque tâche lancée par un outil', () => {
		start();

		emit(
			ev.start('g1'),
			ev.toolResult('t1', 'translate_file'),
			ev.toolResult('t2', 'translate_file', 'error'),
			ev.toolResult('t3', 'translate_text'),
			ev.toolResult('t4', 'translate_file')
		);

		expect(taskService.launched).toHaveBeenCalledTimes(2);
	});

	it('rafraîchit le panneau des documents après un outil de document réussi (une fois par lot)', () => {
		start();

		emit(ev.start('g1'), ev.toolResult('d1', 'read_document'), ev.toolResult('d2', 'create_document', 'error'));
		expect(artifacts.changed).not.toHaveBeenCalled();

		emit(ev.toolResult('d3', 'create_document'), ev.toolResult('d4', 'edit_document'));
		expect(artifacts.changed).toHaveBeenCalledTimes(1);
		expect(artifacts.changed).toHaveBeenCalledWith(CONVERSATION);
	});

	it('met la réponse en erreur à la réception d’un événement `error`', () => {
		const target = start();

		emit(ev.start('g1'), ev.text('Début'), ev.error('LLM_UNAVAILABLE'));

		expect(answerOf(target)).toEqual(expect.objectContaining({message: 'chat.stream.error', inError: true, isCompleted: true, sources: []}));
		expect(store.isGenerating()).toBe(false);
	});

	it('ignore les événements d’une réponse retirée du cache', () => {
		const target = start();
		manager.clearConversation(CONVERSATION);

		emit(ev.text('Perdu'));

		expect(answerOf(target)).toBeUndefined();
		expect(store.isGenerating()).toBe(false);
	});

	it('n’enregistre pas un flux déjà terminé à l’abonnement', () => {
		ragService.process.mockReturnValue(of(ev.start('g1'), ev.text('Vite'), ev.done('a1')));
		const closed = jest.fn();

		const target = start({closed});

		expect(answerOf(target)).toEqual(expect.objectContaining({id: 'a1', message: 'Vite', isCompleted: true}));
		expect(closed).toHaveBeenCalled();
		expect(store.isGenerating()).toBe(false);
	});

	describe('fin du flux sans `done`, reprises épuisées', () => {
		it('conserve la réponse partielle comme interrompue, rejouable par son identifiant de génération', () => {
			const closed = jest.fn();
			const target = start({closed});
			emit(ev.start('g1'), ev.text('Partiel'));

			cutUntilGivingUp();

			expect(ragService.resume).toHaveBeenCalledTimes(RESUME_DELAYS_MS.length);

			expect(answerOf(target)).toEqual(expect.objectContaining({message: 'Partiel', isCompleted: true, interrupted: true, replaceableId: 'g1'}));
			expect(closed).toHaveBeenCalled();
		});

		it('met en erreur une réponse vide', () => {
			const target = start();
			emit(ev.start('g1'));

			cutUntilGivingUp();

			expect(answerOf(target)).toEqual(expect.objectContaining({message: 'chat.stream.error.incomplete', inError: true}));
		});

		it('met en erreur une réponse encore sur une étape de statut', () => {
			const target = start();
			emit(ev.start('g1'), ev.status('SEARCHING'));

			cutUntilGivingUp();

			expect(answerOf(target).inError).toBe(true);
		});
	});

	describe('erreurs HTTP du flux', () => {
		it('409 sans tour à rétablir : la réponse passe en erreur de conflit', () => {
			const target = start();

			stream.error(new StreamHttpError(409, 'Conflict', 'GENERATION_IN_PROGRESS'));

			expect(answerOf(target)).toEqual(expect.objectContaining({message: 'chat.stream.error.conflict', inError: true}));
			expect(notif.warning).not.toHaveBeenCalled();
		});

		it('409 avec tour à rétablir : rétablit et avertit', () => {
			const restore = jest.fn();
			start({restore});

			stream.error(new StreamHttpError(409, 'Conflict'));

			expect(restore).toHaveBeenCalled();
			expect(notif.warning).toHaveBeenCalledWith('chat.stream.error.conflict');
		});

		it('401 : session expirée', () => {
			const target = start();

			stream.error(new StreamHttpError(401, 'Unauthorized'));

			expect(answerOf(target).message).toBe('chat.stream.error.session');
		});

		it('erreur réseau persistante : la réponse partielle est conservée', () => {
			const target = start();
			emit(ev.start('g1'), ev.text('Partiel'));

			cutUntilGivingUp(() => stream.error(new Error('réseau')));

			expect(answerOf(target)).toEqual(expect.objectContaining({message: 'Partiel', interrupted: true}));
			expect(store.isGenerating()).toBe(false);
		});
	});

	describe('reprise du flux (T6)', () => {
		it('reprend après le dernier événement reçu, sans interrompre la génération', () => {
			const target = start();
			emit({...ev.start('g1'), id: '0'}, {...ev.text('Sal'), id: '1'});

			stream.error(new Error('réseau'));

			expect(store.isGenerating()).toBe(true);
			expect(ragService.resume).not.toHaveBeenCalled();
			jest.advanceTimersByTime(RESUME_DELAYS_MS[0]);
			expect(ragService.resume).toHaveBeenCalledWith(CONVERSATION, 'g1', '1');

			emit({...ev.text('ut'), id: '2'}, {...ev.done('g1'), id: '3'});

			expect(answerOf(target)).toEqual(expect.objectContaining({message: 'Salut', id: 'g1', isCompleted: true}));
			expect(store.isGenerating()).toBe(false);
		});

		it('réessaie après une erreur 5xx et repart de zéro après chaque événement reçu', () => {
			start();
			emit({...ev.start('g1'), id: '0'});

			stream.error(new StreamHttpError(502, 'Bad Gateway'));
			jest.advanceTimersByTime(RESUME_DELAYS_MS[0]);
			stream.error(new StreamHttpError(503, 'Unavailable'));
			jest.advanceTimersByTime(RESUME_DELAYS_MS[1]);
			emit({...ev.text('a'), id: '1'});
			stream.complete();
			jest.advanceTimersByTime(RESUME_DELAYS_MS[0]);

			expect(ragService.resume).toHaveBeenCalledTimes(3);
			expect(ragService.resume).toHaveBeenLastCalledWith(CONVERSATION, 'g1', '1');
		});

		it('ne reprend pas une génération dont l’identifiant est inconnu, ni une réponse terminée', () => {
			const target = start();
			stream.complete();

			expect(ragService.resume).not.toHaveBeenCalled();
			expect(answerOf(target).inError).toBe(true);

			const closed = jest.fn();
			start({closed});
			emit(ev.start('g2'), ev.done('a2'));
			stream.complete();

			expect(ragService.resume).not.toHaveBeenCalled();
			expect(closed).toHaveBeenCalled();
		});

		it('génération terminée entre-temps (404) : la réponse enregistrée est relue', () => {
			const closed = jest.fn();
			const target = start({closed});
			emit(ev.start('g1'), ev.text('Sal'));
			conversationService.getConversation.mockReturnValue(
				of({
					messages: [
						{
							messageId: 'g1',
							conversationId: CONVERSATION,
							message: 'Salut complet',
							role: 'assistant',
							timestamp: new Date(),
							language: 'fr',
							suggestions: ['ii-salary']
						}
					],
					attachments: []
				})
			);

			stream.error(new Error('réseau'));
			jest.advanceTimersByTime(RESUME_DELAYS_MS[0]);
			stream.error(new StreamHttpError(404, 'Not Found'));

			expect(conversationService.getConversation).toHaveBeenCalledWith(CONVERSATION);
			expect(answerOf(target)).toEqual(expect.objectContaining({id: 'g1', message: 'Salut complet', isCompleted: true}));
			expect(TestBed.inject(ChatSuggestionService).getSpecificSuggestions()).toEqual([{text: 'action_suggestions.ii-salary', action: 'ii-salary'}]);
			expect(store.isGenerating()).toBe(false);
			expect(closed).toHaveBeenCalled();
			expect(artifacts.refresh).toHaveBeenCalledWith(CONVERSATION);
		});

		it('404 sans réponse enregistrée : la réponse passe en erreur', () => {
			const target = start();
			emit(ev.start('g1'));
			conversationService.getConversation.mockReturnValue(throwError(() => new HttpErrorResponse({status: 500})));

			stream.error(new StreamHttpError(404, 'Not Found'));

			expect(answerOf(target)).toEqual(expect.objectContaining({message: 'chat.stream.error.incomplete', inError: true}));
		});

		it('abandon pendant l’attente d’une reprise : aucune reprise', () => {
			const target = start();
			emit(ev.start('g1'), ev.text('Sal'));
			stream.error(new Error('réseau'));

			store.cancelPending();
			jest.advanceTimersByTime(RESUME_DELAYS_MS[0]);

			expect(ragService.resume).not.toHaveBeenCalled();
			expect(answerOf(target).interrupted).toBe(true);
		});

		it('suit une génération en cours depuis le début de son flux', () => {
			const question = manager.addMessage(CONVERSATION, ChatMessageSource.USER, 'Question');
			const answer = manager.addMessage(CONVERSATION, ChatMessageSource.LLM, '', false, false);
			const target = {conversationId: CONVERSATION, questionId: question.clientId, answerId: answer.clientId};

			store.resume(target, 'g1');
			emit(ev.start('g1'), ev.text('Repris'), ev.done('g1'));

			expect(ragService.resume).toHaveBeenCalledWith(CONVERSATION, 'g1');
			expect(answerOf(target)).toEqual(expect.objectContaining({message: 'Repris', isCompleted: true}));
		});
	});

	describe('Stop', () => {
		it('abandonne immédiatement une génération pas encore annoncée par `start`', () => {
			const target = start();

			store.stop();

			expect(conversationService.stopGeneration).not.toHaveBeenCalled();
			expect(stream.observed).toBe(false);
			expect(answerOf(target)).toEqual(expect.objectContaining({isCompleted: true, interrupted: true}));
		});

		it('abandonne la requête si l’arrêt échoue côté backend', () => {
			conversationService.stopGeneration.mockReturnValue(throwError(() => new HttpErrorResponse({status: 404})));
			const target = start();
			emit(ev.start('g1'), ev.text('Sal'));

			store.stop();

			expect(stream.observed).toBe(false);
			expect(answerOf(target)).toEqual(expect.objectContaining({message: 'Sal', interrupted: true, replaceableId: 'g1'}));
			expect(store.isStopping()).toBe(false);
		});

		it('ne relance pas l’arrêt d’une génération déjà en cours d’arrêt ni terminée', () => {
			conversationService.stopGeneration.mockReturnValue(new Subject());
			start();
			emit(ev.start('g1'));

			store.stop();
			store.stop();

			expect(conversationService.stopGeneration).toHaveBeenCalledTimes(1);
			expect(store.isStopping()).toBe(true);

			emit(ev.done('a1', true));
			jest.advanceTimersByTime(STOP_TIMEOUT_MS);
			store.stop();

			expect(conversationService.stopGeneration).toHaveBeenCalledTimes(1);
			expect(stream.observed).toBe(true);
		});
	});

	describe('annulations', () => {
		it('cancelPending laisse se terminer un flux dont la réponse est complète (génération du titre)', () => {
			const closed = jest.fn();
			start({closed});
			emit(ev.start('g1'), ev.done('a1'));

			store.cancelPending();

			expect(stream.observed).toBe(true);
			stream.complete();
			expect(closed).toHaveBeenCalled();
		});

		it('cancelPending abandonne les réponses inachevées', () => {
			const target = start();
			emit(ev.start('g1'), ev.text('Sal'));

			store.cancelPending();

			expect(stream.observed).toBe(false);
			expect(answerOf(target).interrupted).toBe(true);
		});

		it('cancelConversation ne touche qu’aux flux de la conversation', () => {
			start();
			const first = stream;
			manager.addMessage('autre', ChatMessageSource.LLM, '', false, false);
			store.start({conversationId: 'autre', questionId: 'q', answerId: 'a'}, {query: 'Q'});

			store.cancelConversation('autre');

			expect(first.observed).toBe(true);
			expect(stream.observed).toBe(false);
			manager.clearConversation('autre');
		});
	});

	describe('approbation d’outil', () => {
		const awaitApproval = (): StreamingTarget => {
			const target = start();
			emit(ev.start('g1'), ev.toolCall('t1', 'get_attachment_content'), {
				type: 'approval_required',
				data: {id: 't1', approvalId: 'ap1', name: 'get_attachment_content', arguments: {}, expiresAt: '2030-01-01T00:00:00Z'}
			});
			return target;
		};

		it('ignore une étape sans demande d’approbation', () => {
			const target = awaitApproval();

			store.decideToolApproval(CONVERSATION, target.answerId, 'inconnue', 'APPROVE');

			expect(conversationService.decideToolApproval).not.toHaveBeenCalled();
		});

		it('annule la décision et notifie en cas d’erreur autre que 404', () => {
			conversationService.decideToolApproval.mockReturnValue(throwError(() => new HttpErrorResponse({status: 500})));
			const target = awaitApproval();

			store.decideToolApproval(CONVERSATION, target.answerId, 't1', 'APPROVE');

			expect(answerOf(target).toolSteps[0].approval).toEqual(expect.objectContaining({sending: false, decision: undefined}));
			expect(notif.error).toHaveBeenCalledWith('chat.tools.approval.error');
		});

		describe('brouillon ouvert dans Outlook (DRAFT)', () => {
			const draft = {to: [] as string[], subject: 'Rente : 2027', body: 'Bonjour'};
			let download: jest.SpyInstance;

			beforeEach(() => {
				download = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
				window.URL.createObjectURL = jest.fn(() => 'blob:eml');
				window.URL.revokeObjectURL = jest.fn();
			});

			afterEach(() => download.mockRestore());

			it('télécharge le .eml nommé d’après l’objet, puis tranche la demande', () => {
				const target = awaitApproval();

				store.decideToolApproval(CONVERSATION, target.answerId, 't1', 'DRAFT', draft);

				expect(conversationService.mailDraft).toHaveBeenCalledWith(CONVERSATION, draft);
				expect(download).toHaveBeenCalledTimes(1);
				expect((download.mock.contexts[0] as HTMLAnchorElement).download).toBe('Rente _ 2027.eml');
				expect(conversationService.decideToolApproval).toHaveBeenCalledWith(CONVERSATION, 'ap1', 'DRAFT', draft);
				expect(answerOf(target).toolSteps[0].approval).toEqual(expect.objectContaining({sending: false, decision: 'DRAFT'}));
			});

			it('brouillon impossible à générer : la demande reste en attente et l’utilisateur est prévenu', () => {
				conversationService.mailDraft.mockReturnValue(throwError(() => new HttpErrorResponse({status: 400})));
				const target = awaitApproval();

				store.decideToolApproval(CONVERSATION, target.answerId, 't1', 'DRAFT', draft);

				expect(download).not.toHaveBeenCalled();
				expect(conversationService.decideToolApproval).not.toHaveBeenCalled();
				expect(answerOf(target).toolSteps[0].approval).toEqual(expect.objectContaining({sending: false, decision: undefined}));
				expect(notif.error).toHaveBeenCalledWith('chat.tools.mail.draft-error');
			});

			it('demande expirée après le téléchargement (404) : indisponible', () => {
				conversationService.decideToolApproval.mockReturnValue(throwError(() => new HttpErrorResponse({status: 404})));
				const target = awaitApproval();

				store.decideToolApproval(CONVERSATION, target.answerId, 't1', 'DRAFT', draft);

				expect(download).toHaveBeenCalledTimes(1);
				expect(answerOf(target).toolSteps[0].approval).toEqual(expect.objectContaining({sending: false, unavailable: true}));
			});
		});
	});
});
