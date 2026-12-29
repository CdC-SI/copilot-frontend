import {Injectable, OnDestroy, computed, inject, signal} from '@angular/core';
import {TranslateService} from '@ngx-translate/core';
import {ObNotificationService} from '@oblique/oblique';
import {HttpErrorResponse} from '@angular/common/http';
import {EMPTY, Observable, Subscription, merge, of, switchMap, tap, timeout, timer} from 'rxjs';
import {ChatHistoryMessage} from '../shared/model/chat-history';
import {ChatMessage, ChatMessageSource} from '../shared/model/chat-message';
import {ChatRequest} from '../shared/model/rag';
import {ChatStreamEvent} from '../shared/model/chat-stream-event';
import {TASK_TOOLS} from '../shared/model/task';
import {ARTIFACT_TOOLS, artifactFileName} from '../shared/model/artifact';
import {ToolApproval, ToolApprovalDecision, cancelPendingToolSteps} from '../shared/model/tool-step';
import {ConversationService} from '../shared/services/conversation.service';
import {RagService} from '../shared/services/rag.service';
import {StreamHttpError} from '../shared/services/sse-client.service';
import {TaskService} from '../shared/services/task.service';
import {FrameBatcher} from '../shared/utils/frame-batcher';
import {clearNullAndEmpty} from '../shared/utils/zco-utils';
import {downloadBlob} from '../shared/utils/file-download.utils';
import {ChatConversationManagerService, ChatStreamProcessorService, ChatSuggestionService} from './services';
import {ArtifactsStore} from './artifacts/artifacts.store';

/** Délai maximal entre la demande de Stop et `done` ; au-delà, la requête est abandonnée côté client. */
export const STOP_TIMEOUT_MS = 10_000;

/** Paire question/réponse alimentée par une requête de streaming (messages identifiés par `clientId`). */
export interface StreamingTarget {
	conversationId: string;
	questionId: string;
	answerId: string;
}

export interface StreamingCallbacks {
	/** Régénération refusée (409) : rétablit le tour tel qu'il était avant. */
	restore?: () => void;
	/** Fin du flux (il ne se termine qu'après la persistance de l'échange et la génération du titre). */
	closed?: () => void;
	/** Lot d'événements appliqué (au plus une fois par frame). */
	updated?: () => void;
}

/** Délais avant chaque nouvelle tentative de reprise du flux d'une génération en cours (T6), remis à zéro à chaque événement. */
export const RESUME_DELAYS_MS = [500, 2000, 5000];

interface ActiveStream {
	/** Requête en cours, attente avant une reprise ou relecture de la conversation. */
	subscription: Subscription;
	batcher: FrameBatcher<ChatStreamEvent>;
	/** Demande de Stop et attente de `done` (abandon de la requête au-delà de STOP_TIMEOUT_MS). */
	stop?: Subscription;
	/** Dernier événement reçu : la reprise rejoue les suivants. */
	lastEventId?: string;
	/** Tentatives de reprise consécutives, sans événement reçu. */
	attempts: number;
}

/**
 * Générations en cours (plusieurs peuvent coexister, une par paire question/réponse) : streaming, Stop,
 * abandon et erreurs. Les événements sont appliqués par lot (une frame), chaque lot remplaçant la réponse.
 */
@Injectable()
export class ChatGenerationStore implements OnDestroy {
	/** Une réponse est en cours de génération (avant `done` ou `error`). */
	readonly isGenerating = computed(() => this.targets().some(target => this.answerOf(target)?.isCompleted === false));
	/** Stop demandé, en attente de l'enregistrement de la réponse partielle. */
	readonly isStopping = computed(() => this.targets().some(target => !!this.answerOf(target)?.stopping));
	private readonly targets = signal<StreamingTarget[]>([]);
	private readonly streams = new Map<StreamingTarget, ActiveStream>();
	private readonly ragService = inject(RagService);
	private readonly conversationService = inject(ConversationService);
	private readonly manager = inject(ChatConversationManagerService);
	private readonly streamProcessor = inject(ChatStreamProcessorService);
	private readonly suggestionService = inject(ChatSuggestionService);
	private readonly translateService = inject(TranslateService);
	private readonly notif = inject(ObNotificationService);
	private readonly taskService = inject(TaskService);
	private readonly artifacts = inject(ArtifactsStore, {optional: true});

	ngOnDestroy(): void {
		this.cancelPending();
	}

	start(target: StreamingTarget, request: ChatRequest, callbacks: StreamingCallbacks = {}): void {
		this.listen(target, this.ragService.process(clearNullAndEmpty(request)), callbacks);
	}

	/**
	 * Suit une génération toujours en cours côté backend (T6), par exemple à l'ouverture de sa conversation : le flux
	 * est rejoué depuis le début dans la réponse `target.answerId` (vide), identifiée par `messageId`.
	 */
	resume(target: StreamingTarget, messageId: string, callbacks: StreamingCallbacks = {}): void {
		this.listen(target, this.ragService.resume(target.conversationId, messageId), callbacks);
	}

	/**
	 * Stop : le backend arrête la génération, enregistre la réponse partielle puis termine le flux par
	 * `done {interrupted: true}` ; Régénérer n'est possible qu'après. Sans réponse du backend, la requête est abandonnée.
	 */
	stop(): void {
		this.streams.forEach((stream, target) => {
			const answer = this.answerOf(target);
			if (!answer || answer.isCompleted || answer.stopping) return;
			if (!answer.generationId) {
				this.abort(target);
				return;
			}
			this.manager.patchMessage(target.conversationId, target.answerId, {stopping: true});
			stream.stop = merge(
				this.conversationService.stopGeneration(target.conversationId, answer.generationId).pipe(
					timeout(STOP_TIMEOUT_MS),
					switchMap(() => EMPTY)
				),
				timer(STOP_TIMEOUT_MS)
			).subscribe({
				next: () => this.abort(target),
				error: () => this.abort(target)
			});
		});
	}

	/**
	 * Annule les générations dont la réponse n'est pas encore terminée (pas de `done`).
	 * Les flux déjà terminés côté réponse continuent : le backend y génère le titre.
	 */
	cancelPending(): void {
		this.streams.forEach(({batcher}, target) => {
			batcher.flush();
			// Réponse absente (conversation retirée du cache) : rien ne garantit qu'elle soit terminée.
			if (!this.answerOf(target)?.isCompleted) this.abort(target);
		});
	}

	/** Conversation supprimée : ses flux sont abandonnés, génération du titre comprise. */
	cancelConversation(conversationId: string): void {
		this.streams.forEach((stream, target) => {
			if (target.conversationId !== conversationId) return;
			stream.subscription.unsubscribe();
			this.removeStream(target);
		});
	}

	/**
	 * Décision de l'utilisateur sur un outil suspendu (`approval_required`). L'étape reste en attente jusqu'au
	 * `tool_result` ; un 404 signifie que la demande a expiré, a été annulée ou déjà tranchée. `args` : arguments
	 * modifiés par l'utilisateur (approbation `editable`). `DRAFT` (F25d) : le brouillon est d'abord téléchargé en `.eml`
	 * (ouvert dans Outlook), puis la demande est tranchée ; s'il ne peut être généré, la demande reste en attente.
	 */
	decideToolApproval(conversationId: string, answerId: string, stepId: string, decision: ToolApprovalDecision, args?: Record<string, unknown>): void {
		const approvalId = this.manager.find(conversationId, answerId)?.toolSteps?.find(step => step.id === stepId)?.approval?.approvalId;
		if (!approvalId) return;
		const patch = (changes: Partial<ToolApproval>) => this.patchApproval(conversationId, answerId, stepId, changes);
		patch({decision, sending: true});
		let drafted = decision !== 'DRAFT';
		const draft$ = drafted
			? of(null)
			: this.conversationService.mailDraft(conversationId, args ?? {}).pipe(
					tap(eml => {
						downloadBlob(eml, artifactFileName(typeof args?.['subject'] === 'string' ? args['subject'] : '', 'eml'));
						drafted = true;
					})
				);
		draft$.pipe(switchMap(() => this.conversationService.decideToolApproval(conversationId, approvalId, decision, args))).subscribe({
			next: () => patch({sending: false}),
			error: (err: unknown) => {
				if (!drafted) {
					patch({sending: false, decision: undefined});
					this.notif.error('chat.tools.mail.draft-error');
				} else if (err instanceof HttpErrorResponse && err.status === 404) {
					patch({sending: false, unavailable: true});
				} else {
					patch({sending: false, decision: undefined});
					this.notif.error('chat.tools.approval.error');
				}
			}
		});
	}

	private listen(target: StreamingTarget, events$: Observable<ChatStreamEvent>, callbacks: StreamingCallbacks): void {
		const stream: ActiveStream = {
			subscription: Subscription.EMPTY,
			batcher: new FrameBatcher<ChatStreamEvent>(events => this.applyEvents(target, events, callbacks)),
			attempts: 0
		};
		this.streams.set(target, stream);
		this.targets.update(targets => [...targets, target]);
		this.connect(target, stream, events$, callbacks);
	}

	private connect(target: StreamingTarget, stream: ActiveStream, events$: Observable<ChatStreamEvent>, callbacks: StreamingCallbacks): void {
		// Les rappels peuvent remplacer `stream.subscription` (flux synchrone) : la requête est rattachée à ce conteneur.
		const holder = new Subscription();
		stream.subscription = holder;
		holder.add(
			events$.subscribe({
				next: event => {
					if (event.id !== undefined) stream.lastEventId = event.id;
					stream.attempts = 0;
					stream.batcher.push(event);
				},
				error: err => {
					stream.batcher.flush();
					if (err instanceof StreamHttpError && err.status === 404 && this.answerOf(target)?.generationId) {
						this.reloadAnswer(target, stream, callbacks);
					} else if (!this.scheduleResume(target, stream, err, callbacks)) {
						this.removeStream(target);
						this.handleStreamError(err, target, callbacks);
					}
				},
				complete: () => {
					stream.batcher.flush();
					if (!this.scheduleResume(target, stream, undefined, callbacks)) {
						this.removeStream(target);
						this.completeUnfinishedAnswer(target);
						callbacks.closed?.();
					}
				}
			})
		);
	}

	/**
	 * Coupure (réseau, proxy, erreur 5xx) avant `done` : la génération continue côté backend, son flux est repris après
	 * le dernier événement reçu. Retourne `false` si la reprise est impossible ou que les tentatives sont épuisées.
	 */
	private scheduleResume(target: StreamingTarget, stream: ActiveStream, err: unknown, callbacks: StreamingCallbacks): boolean {
		const answer = this.answerOf(target);
		const recoverable = !(err instanceof StreamHttpError) || err.status >= 500;
		if (!recoverable || !answer?.generationId || answer.isCompleted || stream.attempts >= RESUME_DELAYS_MS.length) return false;
		const {generationId} = answer;
		stream.subscription = timer(RESUME_DELAYS_MS[stream.attempts++]).subscribe(() =>
			this.connect(target, stream, this.ragService.resume(target.conversationId, generationId, stream.lastEventId), callbacks)
		);
		return true;
	}

	/** Génération terminée entre-temps (404) : la réponse enregistrée est relue dans la conversation. */
	private reloadAnswer(target: StreamingTarget, stream: ActiveStream, callbacks: StreamingCallbacks): void {
		const generationId = this.answerOf(target)?.generationId;
		const finish = (saved?: ChatHistoryMessage) => {
			this.removeStream(target);
			const answer = this.answerOf(target);
			if (answer && saved) {
				const restored = {...this.manager.historyMessageToChatMessage(saved), clientId: answer.clientId};
				this.manager.replaceMessage(target.conversationId, target.answerId, restored);
				this.suggestionService.setSpecificSuggestionsFromMessages([restored]);
				// Un outil de document a pu aboutir sans que son résultat soit reçu.
				this.artifacts?.refresh(target.conversationId);
			} else {
				this.markAnswerInError(target, 'chat.stream.error.incomplete');
			}
			callbacks.closed?.();
		};
		stream.subscription = this.conversationService.getConversation(target.conversationId).subscribe({
			next: conversation => finish(conversation.messages.find(message => message.messageId === generationId)),
			error: () => finish()
		});
	}

	private patchApproval(conversationId: string, answerId: string, stepId: string, changes: Partial<ToolApproval>): void {
		const answer = this.manager.find(conversationId, answerId);
		if (!answer?.toolSteps) return;
		const toolSteps = answer.toolSteps.map(step => (step.id === stepId && step.approval ? {...step, approval: {...step.approval, ...changes}} : step));
		this.manager.replaceMessage(conversationId, answerId, {...answer, toolSteps});
	}

	private answerOf(target: StreamingTarget): ChatMessage | undefined {
		return this.manager.find(target.conversationId, target.answerId);
	}

	private applyEvents(target: StreamingTarget, events: ChatStreamEvent[], callbacks: StreamingCallbacks): void {
		const answer = this.answerOf(target);
		if (!answer) return;
		const result = this.streamProcessor.apply(answer, events);
		this.manager.replaceMessage(target.conversationId, target.answerId, result.failed ? this.inError(result.message, 'chat.stream.error') : result.message);
		// Le workspace utilisé pour répondre est affiché sous la question plutôt que dans la réponse.
		const workspace = result.message.workspace;
		if (workspace && this.manager.find(target.conversationId, target.questionId)?.workspace !== workspace) {
			this.manager.patchMessage(target.conversationId, target.questionId, {workspace});
		}
		result.newSuggestions.forEach(suggestion => this.suggestionService.addSpecificSuggestion(suggestion));
		events
			.filter(event => event.type === 'tool_result' && event.data.status === 'ok' && TASK_TOOLS.has(event.data.name))
			.forEach(() => this.taskService.launched());
		if (events.some(event => event.type === 'tool_result' && event.data.status === 'ok' && ARTIFACT_TOOLS.has(event.data.name))) {
			this.artifacts?.changed(target.conversationId);
		}
		if (result.completed) this.streams.get(target)?.stop?.unsubscribe();
		callbacks.updated?.();
	}

	private removeStream(target: StreamingTarget): void {
		this.streams.get(target)?.stop?.unsubscribe();
		this.streams.delete(target);
		this.targets.update(targets => targets.filter(t => t !== target));
	}

	/**
	 * Abandon de la requête (navigation, Stop sans réponse du backend) : la génération se poursuit côté backend (T6) et
	 * sa réponse est enregistrée sous `generationId`, qui devient la réponse à remplacer pour rejouer ce tour.
	 */
	private abort(target: StreamingTarget): void {
		const stream = this.streams.get(target);
		if (!stream) return;
		stream.batcher.flush();
		const answer = this.answerOf(target);
		if (answer?.isCompleted) return;
		stream.subscription.unsubscribe();
		this.removeStream(target);
		if (answer) this.manager.replaceMessage(target.conversationId, target.answerId, this.interruptedWithoutDone(answer));
	}

	/** Réponse arrêtée sans `done` : conservée comme interrompue, rejouable via l'identifiant annoncé par `start`. */
	private interruptedWithoutDone(answer: ChatMessage): ChatMessage {
		const interrupted = this.streamProcessor.interrupt(answer);
		return {...interrupted, replaceableId: interrupted.generationId ?? interrupted.replaceableId};
	}

	/**
	 * Flux fermé sans `done` ni `error` (coupure réseau, proxy) : rien ne garantit que l'échange a été enregistré.
	 * La réponse partielle est conservée comme interrompue, sinon la réponse passe en erreur.
	 */
	private completeUnfinishedAnswer(target: StreamingTarget): void {
		const answer = this.answerOf(target);
		if (!answer || answer.isCompleted) return;
		if (answer.message && !answer.status) {
			this.manager.replaceMessage(target.conversationId, target.answerId, this.interruptedWithoutDone(answer));
		} else {
			this.markAnswerInError(target, 'chat.stream.error.incomplete');
		}
	}

	private handleStreamError(err: unknown, target: StreamingTarget, {restore}: StreamingCallbacks): void {
		if (err instanceof StreamHttpError && err.status === 409) {
			const key = err.code === 'TURN_NOT_REPLACEABLE' ? 'chat.stream.error.not-replaceable' : 'chat.stream.error.conflict';
			if (restore) {
				restore();
				this.notif.warning(key);
			} else {
				this.markAnswerInError(target, key);
			}
		} else if (err instanceof StreamHttpError && err.status === 401) {
			this.markAnswerInError(target, 'chat.stream.error.session');
		} else {
			this.completeUnfinishedAnswer(target);
		}
	}

	private markAnswerInError(target: StreamingTarget, messageKey: string): void {
		const answer = this.answerOf(target);
		if (answer) this.manager.replaceMessage(target.conversationId, target.answerId, this.inError(answer, messageKey));
	}

	private inError(answer: ChatMessage, messageKey: string): ChatMessage {
		return {
			...answer,
			message: this.translateService.instant(messageKey),
			source: ChatMessageSource.LLM,
			timestamp: new Date(),
			isCompleted: true,
			inError: true,
			sources: [],
			toolSteps: cancelPendingToolSteps(answer.toolSteps)
		};
	}
}
